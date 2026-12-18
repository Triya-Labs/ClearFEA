# SPDX-License-Identifier: AGPL-3.0-or-later
"""Three faults that stopped real files at the hand-over between the two readers (M20.57, ADR-316),
each on a model written for the test.

1. Loose pieces of two kinds in the order the file holds them. Gmsh tags the entities of a shape
   by walking it once for its solids, then once for every face, edge and vertex it has not bound
   yet; the kernel numbers the lines of every loose wire before any loose line, and the faces of
   every loose shell before any loose face. Where a file holds a loose line before a loose wire
   (a sketch beside the part), the hand-over paired the wire's first line with the loose line and
   stopped the import as a fault of ClearFEA's. Each kernel index now takes the tag of its place
   in Gmsh's order, and the comparison of sizes and centres and the links of every pair prove it.
2. A body given as triangles only (a tessellated solid, which STEP AP242 allows). OpenCASCADE reads
   it as faces without a surface; Gmsh gives them neither area nor volume, so the hand-over
   stopped as a mismatch, or the engine's process ended. Such a file is now refused as the file's,
   with what to export instead.
3. A solid that Gmsh's own STEP reader returns as its shell. The mesh job's second, independent
   read compares each body's solid with topology.json (ADR-244); Gmsh's OpenCASCADE turns a solid
   into its shell where it finds the shell open by an edge of 87 nm, and the read had no solid to
   compare. The faces it left in no solid are now measured as the solid they make, on the same
   four measures.
"""

import json
import math
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import ImportFailure, gmsh_session, import_options, topology
from clearfea_worker.prep import importing, mesh_engine, references
from mesh0_mesher.geometry_kernel import _ocp as K
from mesh0_mesher.geometry_kernel import handoff, shapes

MM = 1e-3


def _write_step(shape: Any, path: Path, tessellated: bool = False) -> Path:
    from OCP.Interface import Interface_Static
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer

    Interface_Static.SetIVal_s("write.step.tessellated", 1 if tessellated else 0)
    try:
        writer = STEPControl_Writer()
        writer.Transfer(shape, STEPControl_AsIs)
        writer.Write(str(path))
    finally:
        Interface_Static.SetIVal_s("write.step.tessellated", 1)
    return path


def _block(x: float = 0.0) -> Any:
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt

    return BRepPrimAPI_MakeBox(gp_Pnt(x, 0.0, 0.0), 50.0, 20.0, 20.0).Shape()


def _compound(*pieces: Any) -> Any:
    from OCP.BRep import BRep_Builder
    from OCP.TopoDS import TopoDS_Compound

    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    for piece in pieces:
        builder.Add(compound, piece)
    return compound


# ---- 1. loose pieces of two kinds --------------------------------------------------------------


def _line(a: tuple[float, ...], b: tuple[float, ...]) -> Any:
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge
    from OCP.gp import gp_Pnt

    return BRepBuilderAPI_MakeEdge(gp_Pnt(*a), gp_Pnt(*b)).Edge()


def _wire() -> Any:
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeWire

    return BRepBuilderAPI_MakeWire(
        _line((100, 0, 0), (110, 5, 0)), _line((110, 5, 0), (125, 0, 9))
    ).Wire()


def _sheet(x: float, width: float) -> Any:
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.gp import gp_Dir, gp_Pln, gp_Pnt

    return BRepBuilderAPI_MakeFace(
        gp_Pln(gp_Pnt(x, 0, 40), gp_Dir(0, 0, 1)), 0, width, 0, 30
    ).Face()


def _shell() -> Any:
    """Two faces of a box, 10 x 30 x 15 mm, sewn into a loose shell."""
    from OCP.BRep import BRep_Builder
    from OCP.TopoDS import TopoDS_Shell

    faces = shapes.subshapes(_box_at(300.0), "face")[:2]
    builder, shell = BRep_Builder(), TopoDS_Shell()
    builder.MakeShell(shell)
    for face in faces:
        builder.Add(shell, face)
    return shell


def _box_at(x: float) -> Any:
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt

    return BRepPrimAPI_MakeBox(gp_Pnt(x, 0, 60), 10.0, 30.0, 15.0).Shape()


def _point(x: float) -> Any:
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.gp import gp_Pnt

    return BRepBuilderAPI_MakeVertex(gp_Pnt(x, -5, -5)).Vertex()


#: Shapes whose loose pieces of two kinds are interleaved: the kernel's numbering and Gmsh's
#: differ for the kinds named.
INTERLEAVED = {
    "line, wire, line": (
        lambda: _compound(
            _block(), _line((70, 0, 0), (73, 0, 0)), _wire(), _line((80, 0, 0), (90, 30, 0))
        ),
        ("edge", "vertex"),
    ),
    "face, shell, face": (
        lambda: _compound(_block(), _sheet(0, 40), _shell(), _sheet(100, 70)),
        ("face", "edge", "vertex"),
    ),
    "everything, twice": (
        lambda: _compound(
            _point(-10),
            _line((70, 0, 0), (73, 0, 0)),
            _sheet(0, 40),
            _block(),
            _wire(),
            _shell(),
            _point(-20),
            _sheet(100, 70),
            _line((80, 0, 0), (90, 30, 0)),
        ),
        ("face", "edge", "vertex"),
    ),
}


def _gmsh() -> Any:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    gmsh.option.setNumber("General.Terminal", 0)
    gmsh.model.add("hand-over")
    return gmsh


def _measured_alike(gmsh: Any, shape: Any, tags: dict[str, list[int]]) -> None:
    """Each kernel entity and the Gmsh entity it is paired with, measured here independently of
    the hand-over's own loop: the same centre, and the same size where it has one."""
    box = shapes.bbox(shape)
    diagonal = math.dist(box[:3], box[3:])
    for kind, dim in handoff.DIMS.items():
        for sub, tag in zip(shapes.subshapes(shape, kind), tags[kind], strict=True):
            if dim == 0:
                p = K.BRep_Tool.Pnt_s(K.as_vertex(sub))
                assert math.dist((p.X(), p.Y(), p.Z()), gmsh.model.getValue(0, tag, [])) <= (
                    1e-9 * diagonal
                ), (kind, tag)
                continue
            kernel = shapes.mass_properties(sub, dim)
            assert gmsh.model.occ.getMass(dim, tag) == pytest.approx(kernel["mass"], rel=1e-9)
            assert math.dist(kernel["centroid"], gmsh.model.occ.getCenterOfMass(dim, tag)) <= (
                1e-9 * diagonal
            ), (kind, tag)


@pytest.mark.parametrize("name", list(INTERLEAVED))
def test_interleaved_loose_pieces_hand_over_entity_for_entity(name: str) -> None:
    make, differ = INTERLEAVED[name]
    shape = make()
    gmsh = _gmsh()
    try:
        out = handoff.to_gmsh(shape)
        gmsh.model.occ.synchronize()
        _measured_alike(gmsh, shape, out["tags"])
    finally:
        gmsh.finalize()
    # The kinds whose numbering differs are paired out of the order of the tags: the pairing of
    # every kernel index with the next tag, which stopped such files, would have been wrong.
    for kind in handoff.DIMS:
        assert (out["tags"][kind] != sorted(out["tags"][kind])) == (kind in differ), kind


def test_solids_and_one_kind_of_loose_piece_keep_the_order_of_the_tags() -> None:
    shape = _compound(_point(-10), _sheet(0, 40), _block(), _sheet(100, 70), _block(200.0))
    gmsh = _gmsh()
    try:
        out = handoff.to_gmsh(shape)
    finally:
        gmsh.finalize()
    for kind in handoff.DIMS:
        assert out["tags"][kind] == sorted(out["tags"][kind]), kind


def test_a_wrong_reading_of_gmsh_s_order_is_still_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    shape = INTERLEAVED["line, wire, line"][0]()
    real = handoff._bound_order

    def swapped(model: Any, kind: str) -> Any:
        found = real(model, kind)
        if kind != "edge":
            return found
        listed = [found.FindKey(i) for i in range(1, found.Extent() + 1)]
        listed[-1], listed[-2] = listed[-2], listed[-1]
        out = K.shape_map()
        for entity in listed:
            out.Add(entity)
        return out

    monkeypatch.setattr(handoff, "_bound_order", swapped)
    gmsh = _gmsh()
    try:
        with pytest.raises(handoff.HandoffError, match="edge 1[0-9] of the kernel is not gmsh"):
            handoff.to_gmsh(shape)
    finally:
        gmsh.finalize()


@pytest.mark.parametrize("kind", ["face", "edge", "vertex"])
def test_a_wrong_order_between_two_entities_at_one_place_is_refused_by_their_links(
    monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    """A loose copy of one of the block's faces, edges or points beside the block: the copy and the
    block's own entity have one size and one centre, so a reading of Gmsh's order that swaps the two
    passes the comparison of size and centre. Their links differ (the block's face bounds the block
    and is bounded by its edges; the copy bounds nothing), and the hand-over refuses the swap."""
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Copy

    block = _block()
    own = shapes.subshapes(block, kind)[2]
    copy = BRepBuilderAPI_Copy(own).Shape()
    shape = _compound(block, copy)
    real = handoff._bound_order

    def swapped(model: Any, k: str) -> Any:
        found = real(model, k)
        if k != kind:
            return found
        listed = [found.FindKey(i) for i in range(1, found.Extent() + 1)]
        i = next(n for n, e in enumerate(listed) if e.IsSame(own))
        j = next(n for n, e in enumerate(listed) if e.IsSame(copy))
        listed[i], listed[j] = listed[j], listed[i]
        out = K.shape_map()
        for entity in listed:
            out.Add(entity)
        return out

    gmsh = _gmsh()
    try:
        handoff.to_gmsh(shape)  # the right order: every pair and every link agrees
    finally:
        gmsh.finalize()
    monkeypatch.setattr(handoff, "_bound_order", swapped)
    gmsh = _gmsh()
    try:
        with pytest.raises(handoff.HandoffError, match="is bounded by"):
            handoff.to_gmsh(shape)
    finally:
        gmsh.finalize()


def _trimmed_line(n: int, a: tuple[float, ...], b: tuple[float, ...]) -> list[str]:
    """STEP statements #n to #n+5: a line from a to b, in millimetres."""
    d = [b[i] - a[i] for i in range(3)]
    length = math.dist(a, b)

    def point(p: tuple[float, ...]) -> str:
        return "(" + ",".join(f"{x:.1f}" for x in p) + ")"

    return [
        f"#{n} = TRIMMED_CURVE('',#{n + 1},(#{n + 2}),(#{n + 3}),.T.,.CARTESIAN.);",
        f"#{n + 1} = LINE('',#{n + 2},#{n + 4});",
        f"#{n + 2} = CARTESIAN_POINT('',{point(a)});",
        f"#{n + 3} = CARTESIAN_POINT('',{point(b)});",
        f"#{n + 4} = VECTOR('',#{n + 5},{length:.6f});",
        f"#{n + 5} = DIRECTION('',({','.join(f'{x / length:.12f}' for x in d)}));",
    ]


def _block_and_sketch(path: Path, line_first: bool) -> Path:
    """A 50 x 20 x 20 mm block written by OpenCASCADE, with a sketch beside it as a CAD system
    writes one (a wireframe representation of the part: a set of curves), here a line of 3 mm, a
    composite curve of two lines (read as a wire) and a line of 31.6 mm, the first line before or
    after the composite curve."""
    text = _write_step(_block(), path).read_text()
    representation = text.split("= ADVANCED_BREP_SHAPE_REPRESENTATION(")[0].rsplit("#", 1)[1]
    context = text.split("( GEOMETRIC_REPRESENTATION_CONTEXT(3)")[0].rsplit("#", 1)[1]
    curves = "#9010,#9020,#9050" if line_first else "#9020,#9010,#9050"
    extra = [
        f"#9001 = GEOMETRICALLY_BOUNDED_WIREFRAME_SHAPE_REPRESENTATION('',(#9002),"
        f"#{context.strip(' =')});",
        f"#9002 = GEOMETRIC_CURVE_SET('sketch',({curves}));",
        f"#9003 = SHAPE_REPRESENTATION_RELATIONSHIP('','',#{representation.strip(' =')},#9001);",
        *_trimmed_line(9010, (70, 0, 0), (73, 0, 0)),
        "#9020 = COMPOSITE_CURVE('',(#9021,#9022),.F.);",
        "#9021 = COMPOSITE_CURVE_SEGMENT(.CONTINUOUS.,.T.,#9030);",
        "#9022 = COMPOSITE_CURVE_SEGMENT(.CONTINUOUS.,.T.,#9040);",
        *_trimmed_line(9030, (100, 0, 0), (110, 5, 0)),
        *_trimmed_line(9040, (110, 5, 0), (125, 0, 9)),
        *_trimmed_line(9050, (80, 0, 0), (90, 30, 0)),
    ]
    path.write_text(text.replace("ENDSEC;\nEND-ISO", "\n".join(extra) + "\nENDSEC;\nEND-ISO"))
    return path


def _imported(step: Path, out: Path) -> dict[str, Any]:
    importing.import_geometry(step, out, None)
    return json.loads((out / "topology.json").read_text())


def test_a_loose_line_before_a_loose_wire_imports_as_the_file_with_the_wire_first(
    tmp_path: Path,
) -> None:
    """The fault of two NIST test parts (ctc-04 AP242 e1, ftc-07 AP242 e2) on a file written for
    the test: on the code before M20.57 the import stopped as a fault in ClearFEA."""
    first = _imported(_block_and_sketch(tmp_path / "first.step", True), tmp_path / "a")
    after = _imported(_block_and_sketch(tmp_path / "after.step", False), tmp_path / "b")
    for topology_ in (first, after):
        assert {k: len(topology_[k]) for k in ("bodies", "faces", "edges")} == {
            "bodies": 1,
            "faces": 6,
            "edges": 12,
        }
        assert not topology_["check"]["blocked"]
    assert first["bodies"][0]["volume"] == pytest.approx(50 * 20 * 20 * MM**3, rel=1e-9)
    for kind, measure in (("faces", "area"), ("edges", "length")):
        assert [(e["tag"], e["bbox"]) for e in first[kind]] == [
            (e["tag"], e["bbox"]) for e in after[kind]
        ]
        assert [e[measure] for e in first[kind]] == pytest.approx(
            [e[measure] for e in after[kind]], rel=1e-12
        )


# ---- 2. a body of triangles only -----------------------------------------------------------------


def _triangles_only(shape: Any) -> Any:
    """The solid of ``shape``'s faces, each made of its triangles only: no surface under it."""
    from OCP.BRep import BRep_Builder, BRep_Tool
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS_Face, TopoDS_Shell, TopoDS_Solid

    BRepMesh_IncrementalMesh(shape, 1.0)
    builder, shell = BRep_Builder(), TopoDS_Shell()
    builder.MakeShell(shell)
    for face in shapes.subshapes(shape, "face"):
        triangles = BRep_Tool.Triangulation_s(K.as_face(face), TopLoc_Location())
        bare = TopoDS_Face()
        builder.MakeFace(bare, triangles)
        bare.Orientation(face.Orientation())
        builder.Add(shell, bare)
    solid = TopoDS_Solid()
    builder.MakeSolid(solid)
    builder.Add(solid, shell)
    return solid


def test_the_words_of_a_faceted_file() -> None:
    every = references.faceted_words(273, 273)
    assert every.startswith("All 273 faces in the file are given as triangles only")
    assert "holds the part as a tessellated (faceted) model" in every
    assert "Export the part again from your CAD system as STEP with its exact geometry" in every
    assert references.faceted_words(6, 12).startswith("6 of the 12 faces in the file are")
    assert "holds part of the model as" in references.faceted_words(6, 12)
    assert references.faceted_words(1, 7).startswith("1 of the 7 faces in the file is given")
    assert references.faceted_words(1, 1).startswith("The one face in the file is given")


@pytest.mark.parametrize("exact_beside", [False, True])
def test_a_body_of_triangles_only_is_refused_as_the_file_s(
    tmp_path: Path, exact_beside: bool
) -> None:
    """The NIST test part ftc-08 AP242 e1-tg holds its part as a tessellated solid alone; on the
    code before M20.57 its import stopped as a mismatch at the hand-over, and this block's ended
    the engine's process. A faceted block beside an exact one is refused too."""
    faceted = _triangles_only(_block())
    shape = _compound(_block(100.0), faceted) if exact_beside else faceted
    step = _write_step(shape, tmp_path / "faceted.step", tessellated=True)
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(step, tmp_path / "out", None)
    assert refused.value.cause == references.FACETED_CAUSE == "faceted_body"
    words = str(refused.value)
    assert words == references.faceted_words(6, 12 if exact_beside else 6)
    assert not (tmp_path / "out" / "topology.json").exists()


def test_an_exact_part_is_never_counted_as_faceted(tmp_path: Path) -> None:
    from OCP.STEPControl import STEPControl_Reader

    step = _write_step(_block(), tmp_path / "block.step", tessellated=True)
    reader = STEPControl_Reader()
    reader.ReadFile(str(step))
    assert references.surfaceless(reader) == (0, 6)


# ---- 3. a solid that Gmsh's reader returns as its shell ------------------------------------------


def _shell_of(shape: Any, keep: int | None = None) -> Any:
    """The faces of ``shape`` in one shell and no solid, or the first ``keep`` of them."""
    from OCP.BRep import BRep_Builder
    from OCP.TopoDS import TopoDS_Shell

    builder, shell = BRep_Builder(), TopoDS_Shell()
    builder.MakeShell(shell)
    for face in shapes.subshapes(shape, "face")[:keep]:
        builder.Add(shell, face)
    return shell


def _reference(step: Path) -> Any:
    """topology.json as an import of the solid writes it, for the independent read to hold to."""
    with gmsh_session() as gmsh:
        import_options(gmsh, 1.0)
        gmsh.model.occ.importShapes(str(step))
        gmsh.model.occ.synchronize()
        from clearfea_worker.spec.geometry_schema import UnitReading

        unit = UnitReading(
            declared="SI_UNIT(.MILLI.,.METRE.)",
            detected_unit="mm",
            problem=None,
            reading_factor=1e-3,
        )
        return topology(gmsh, unit, 1.0)


def test_a_solid_read_as_its_shell_is_measured_as_the_solid_it_makes(tmp_path: Path) -> None:
    """The NIST test part ctc-02 AP203: the kernel read one solid of 487 faces, Gmsh's reader its
    shell alone, and on the code before M20.57 the mesh job stopped as a fault in ClearFEA."""
    solid = _write_step(_block(), tmp_path / "solid.step")
    shell = _write_step(_shell_of(_block()), tmp_path / "shell.step")
    reference = _reference(solid)
    assert len(reference.bodies) == 1 and reference.bodies[0].volume == pytest.approx(2e-5)
    assert mesh_engine.independent_read(shell, 1.0, reference) == ("bodies", [])
    assert mesh_engine.independent_read(solid, 1.0, reference) == ("bodies", [])


def test_a_shell_short_of_a_face_or_another_size_is_still_refused(tmp_path: Path) -> None:
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox

    reference = _reference(_write_step(_block(), tmp_path / "solid.step"))
    short = _write_step(_shell_of(_block(), keep=5), tmp_path / "short.step")
    assert mesh_engine.independent_read(short, 1.0, reference) == ("bodies", [1])
    other = _write_step(
        _shell_of(BRepPrimAPI_MakeBox(50.0, 20.0, 20.2).Shape()), tmp_path / "o.stp"
    )
    assert mesh_engine.independent_read(other, 1.0, reference) == ("bodies", [1])


def test_nothing_is_made_where_the_read_has_a_solid_for_every_body(tmp_path: Path) -> None:
    step = _write_step(_block(), tmp_path / "block.step")
    with gmsh_session() as gmsh:
        import_options(gmsh, 1.0)
        gmsh.model.occ.importShapes(str(step))
        gmsh.model.occ.synchronize()
        assert mesh_engine.shells_measured(gmsh, 1) == 0
        assert len(gmsh.model.getEntities(3)) == 1 and len(gmsh.model.getEntities(2)) == 6


def test_a_read_that_holds_a_solid_and_lost_another_is_refused_as_before(tmp_path: Path) -> None:
    """Gmsh's reader keeps the highest dimension it read, so a shell beside a solid is not in the
    read at all: the read is a body short and refused, as on the code before M20.57."""
    reference = _reference(_write_step(_compound(_block(), _block(100.0)), tmp_path / "two.step"))
    mixed = _write_step(_compound(_block(), _shell_of(_block(100.0))), tmp_path / "mixed.step")
    assert mesh_engine.independent_read(mixed, 1.0, reference) == ("bodies", [2])
    shells = _write_step(
        _compound(_shell_of(_block()), _shell_of(_block(100.0))), tmp_path / "shells.step"
    )
    assert mesh_engine.independent_read(shells, 1.0, reference) == ("bodies", [])


def test_each_shell_is_made_a_solid_of_its_own_in_the_order_of_its_faces(tmp_path: Path) -> None:
    step = _write_step(
        _compound(_shell_of(_block(200.0)), _shell_of(_block(100.0))), tmp_path / "shells.step"
    )
    with gmsh_session() as gmsh:
        import_options(gmsh, 1.0)
        gmsh.model.occ.importShapes(str(step))
        gmsh.model.occ.synchronize()
        assert len(gmsh.model.getEntities(3)) == 0 and len(gmsh.model.getEntities(2)) == 12
        assert mesh_engine.shells_measured(gmsh, 2) == 2
        bodies = gmsh.model.getEntities(3)
        assert [t for _, t in bodies] == [1, 2]
        centres = [gmsh.model.occ.getCenterOfMass(3, t)[0] for _, t in bodies]
        assert centres == pytest.approx([0.225, 0.125])
        assert [gmsh.model.occ.getMass(3, t) for _, t in bodies] == pytest.approx([2e-5] * 2)
        assert gmsh.option.getNumber("Geometry.OCCAutoFix") == 1
