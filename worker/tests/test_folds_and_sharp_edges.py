# SPDX-License-Identifier: AGPL-3.0-or-later
"""Folds are refused in seconds, and knife edges and notches are named where the mesher stops at
them (M20.51, ADR-295).

A body two of whose faces lie on each other along the edge they share (a face doubled back onto
its neighbour, a part of the body with no thickness) cannot be meshed at any size: the mesher
stopped on one such pilot part after 37 seconds, and told the user to try a smaller size. The
import's check now blocks on it, naming the faces and edges, whatever the self-intersection check
finds in its time, and the mesh job refuses such a body before it meshes anything. Knife edges,
notches and cusps (a curved face tangent to a plane) mostly mesh, and are not refused; where the
mesher stops at two faces that meet at one, the refusal says how they meet and what to change.

The models are drawn here with Gmsh's OpenCASCADE: a block; a wedge whose edge is 5 degrees; a
block with a notch 5 degrees wide cut into it; a block with an arc tangent to its floor (a cusp);
a block with a filleted edge; and a block with a pocket of no depth in its top face, whose top,
ceiling and floor lie in one plane (the corpus's part I02 drawn again), which folds.
"""

import math
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, mesh_engine, meshing, sharp_edges
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

#: The wedge's and the notch's angle, degrees.
NARROW = 5.0
DEPTH = 10.0


def _prism(gmsh: Any, outline: list[tuple[float, float]], arc: int | None = None) -> None:
    """The ``outline`` (x, y in mm) drawn as one face and pulled `DEPTH` along z; with ``arc``,
    the side from that point to the next is an arc about the point after it, which is then
    the centre and not a corner."""
    occ = gmsh.model.occ
    points = [occ.addPoint(x, y, 0.0) for x, y in outline]
    sides = []
    i = 0
    while i < len(points):
        if arc is not None and i == arc:
            sides.append(occ.addCircleArc(points[i], points[i + 1], points[(i + 2) % len(points)]))
            i += 2
            continue
        sides.append(occ.addLine(points[i], points[(i + 1) % len(points)]))
        i += 1
    face = occ.addPlaneSurface([occ.addCurveLoop(sides)])
    occ.extrude([(2, face)], 0.0, 0.0, DEPTH)
    occ.synchronize()


def _block(gmsh: Any) -> None:
    gmsh.model.occ.addBox(0, 0, 0, 30, 20, 10)
    gmsh.model.occ.synchronize()


def _wedge(gmsh: Any) -> None:
    """A wedge whose edge along z at the origin is `NARROW` degrees."""
    _prism(gmsh, [(0.0, 0.0), (40.0, 0.0), (40.0, 40.0 * math.tan(math.radians(NARROW)))])


def _notch(gmsh: Any) -> None:
    """A 40 x 20 block with a notch `NARROW` degrees wide cut 15 mm deep into its top."""
    half = 15.0 * math.tan(math.radians(NARROW / 2))
    _prism(
        gmsh,
        [(0, 0), (40, 0), (40, 20), (20 + half, 20), (20, 5), (20 - half, 20), (0, 20)],
    )


def _cusp(gmsh: Any) -> None:
    """A block whose floor an arc of 20 mm meets tangentially at the origin: the arc runs from
    (20, 20) round the centre (0, 20) to the origin."""
    _prism(gmsh, [(0, 0), (40, 0), (40, 20), (20, 20), (0, 20)], arc=3)


def _ledge(gmsh: Any) -> None:
    """An arc of 100 mm tangent at the origin to a ledge only 0.02 mm wide, which then steps down
    5 mm: a cusp beside a face so narrow that a step into it is a few hundredths of a millimetre,
    at which the round parts from the ledge's plane by less than `FOLD_GAP` of the step."""
    x, radius = 30.0, 100.0
    y = radius - math.sqrt(radius * radius - x * x)
    occ = gmsh.model.occ
    outline = [
        (0.0, 0.0),
        (0.02, 0.0),
        (0.02, -5.0),
        (40.0, -5.0),
        (40.0, y + 5),
        (x, y + 5),
        (x, y),
    ]
    points = [occ.addPoint(px, py, 0.0) for px, py in outline]
    sides = [occ.addLine(points[i], points[i + 1]) for i in range(len(points) - 1)]
    sides.append(occ.addCircleArc(points[-1], occ.addPoint(0.0, radius, 0.0), points[0]))
    face = occ.addPlaneSurface([occ.addCurveLoop(sides)])
    occ.extrude([(2, face)], 0.0, 0.0, DEPTH)
    occ.synchronize()


def _at(value: float, target: float) -> bool:
    """Gmsh's boxes are widened by the entities' tolerances."""
    return abs(value - target) < 1e-5


def _fillet(gmsh: Any) -> None:
    """A block with one edge rounded, whose round runs on from the faces beside it."""
    occ = gmsh.model.occ
    box = occ.addBox(0, 0, 0, 30, 20, 10)
    occ.synchronize()
    boxes = {e: gmsh.model.getBoundingBox(1, e) for _, e in gmsh.model.getEntities(1)}
    edge = next(
        e
        for e, box in boxes.items()
        if _at(box[2], 10.0) and _at(box[5], 10.0) and _at(box[1], 0.0) and _at(box[4], 0.0)
    )
    occ.fillet([box], [edge], [3.0])
    occ.synchronize()


def _folded(gmsh: Any) -> None:
    """A 30 x 20 x 10 block with a pocket of no depth in its top face, wider below than its
    opening: the top face around the opening, the pocket's ceiling and its floor all lie in
    z = 10 (the corpus's I02)."""
    occ = gmsh.model.occ
    corners = [(0, 0, 0), (30, 0, 0), (30, 20, 0), (0, 20, 0)]
    corners += [(x, y, 10) for x, y, _ in corners]
    b = [occ.addPoint(*c) for c in corners]

    def line(i: int, j: int) -> int:
        return occ.addLine(b[i], b[j])

    def ring(points: list[tuple[float, float, float]]) -> int:
        p = [occ.addPoint(*c) for c in points]
        return occ.addCurveLoop([occ.addLine(p[i], p[(i + 1) % len(p)]) for i in range(len(p))])

    bottom = [line(0, 1), line(1, 2), line(2, 3), line(3, 0)]
    top = [line(4, 5), line(5, 6), line(6, 7), line(7, 4)]
    up = [line(0, 4), line(1, 5), line(2, 6), line(3, 7)]
    faces = [occ.addPlaneSurface([occ.addCurveLoop(bottom)])]
    faces += [
        occ.addPlaneSurface([occ.addCurveLoop([bottom[k], up[(k + 1) % 4], top[k], up[k]])])
        for k in range(4)
    ]
    opening = ring([(14, 5, 10), (16, 5, 10), (16, 15, 10), (14, 15, 10)])
    floor = ring([(12, 3, 10), (18, 3, 10), (18, 17, 10), (12, 17, 10)])
    faces += [
        occ.addPlaneSurface([occ.addCurveLoop(top), opening]),
        occ.addPlaneSurface([floor, opening]),
        occ.addPlaneSurface([floor]),
    ]
    occ.addVolume([occ.addSurfaceLoop(faces)])
    occ.synchronize()


@pytest.fixture
def gmsh() -> Iterator[Any]:
    import gmsh as module

    module.initialize()
    module.option.setNumber("General.Terminal", 0)
    try:
        yield module
    finally:
        module.finalize()


def _read(gmsh: Any, draw: Any, limit: float = sharp_edges.SHARP) -> list[sharp_edges.SharpEdge]:
    draw(gmsh)
    reading = sharp_edges.sharp_edges(gmsh, sharp_edges.model_size(gmsh), limit=limit)
    assert reading.complete
    return reading.edges


def _faces_in(gmsh: Any, z: float) -> set[int]:
    boxes = {f: gmsh.model.getBoundingBox(2, f) for _, f in gmsh.model.getEntities(2)}
    return {f for f, box in boxes.items() if _at(box[2], z) and _at(box[5], z)}


def test_a_block_and_a_rounded_block_have_no_sharp_edge(gmsh: Any) -> None:
    """Faces at right angles, and a round that runs on from the faces beside it (tangent, at
    180 degrees), are not sharp, even read as widely as a mesh job reads."""
    assert _read(gmsh, _block, sharp_edges.NAMED) == []
    gmsh.clear()
    assert _read(gmsh, _fillet, sharp_edges.NAMED) == []


def test_a_knife_edge_is_read_with_its_angle(gmsh: Any) -> None:
    (edge,) = _read(gmsh, _wedge)
    assert edge.angle == pytest.approx(NARROW, abs=0.01)
    assert not edge.folded
    assert edge.at[0] == pytest.approx(0.0, abs=1e-9)
    assert edge.at[1] == pytest.approx(0.0, abs=1e-9)


def test_a_notch_is_read_with_its_angle_inside_the_body(gmsh: Any) -> None:
    """The notch's walls meet 5 degrees apart, with the body's material round the other 355."""
    (edge,) = _read(gmsh, _notch)
    assert edge.angle == pytest.approx(360.0 - NARROW, abs=0.01)
    assert edge.sharpness == pytest.approx(NARROW, abs=0.01)
    assert not edge.folded
    assert edge.at[:2] == pytest.approx((20.0, 5.0), abs=1e-9)


def test_a_cusp_meets_at_no_angle_but_is_not_a_fold(gmsh: Any) -> None:
    """The arc leaves the floor at 0 degrees and then parts from it: sharp, never folded."""
    (edge,) = _read(gmsh, _cusp)
    assert edge.sharpness == pytest.approx(0.0, abs=0.01)
    assert not edge.folded
    assert sharp_edges.folds([edge]) == []


def test_a_cusp_beside_a_narrow_face_is_not_a_fold(gmsh: Any) -> None:
    """The step into the 0.02 mm ledge is cut to fit it; at the round's own step the two part by
    the round's sag, so they do not lie on each other (this part meshes)."""
    (edge,) = _read(gmsh, _ledge, sharp_edges.FOLDS_ONLY)
    assert edge.sharpness == pytest.approx(0.0, abs=0.01)
    assert not edge.folded


def test_faces_that_lie_on_each_other_are_a_fold(gmsh: Any) -> None:
    """The pocket's ceiling lies on the top face and on the floor along the eight edges of the
    opening and of the floor; the reading an import makes finds every one of them."""
    found = _read(gmsh, _folded, sharp_edges.FOLDS_ONLY)
    plane = _faces_in(gmsh, 10.0)
    assert len(plane) == 3
    assert len(found) == 8
    assert all(edge.folded and set(edge.faces) <= plane for edge in found)
    folds = sharp_edges.folds(found)
    assert len(folds) == 2
    assert all(len(fold.edges) == 4 and fold.body == 1 for fold in folds)
    words = sharp_edges.refusal(folds)
    assert words.startswith("The part cannot be meshed: in body 1, faces ")
    assert "lie on each other along edges " in words
    assert "no mesh can fill that at any mesh size" in words
    assert words.endswith(sharp_edges.FOLD_REMEDY)


def test_a_fold_in_an_assembly_names_suppress_body() -> None:
    """A part with other bodies can be simulated without the folded one: the words say how
    (the duct's body 4 of 4 meshes the other three once suppressed in Prepare)."""
    from clearfea_worker.prep import report

    fold = sharp_edges.Fold(body=4, faces=(47, 48), edges=(105, 106, 107))
    words = sharp_edges.refusal([fold], bodies=4)
    assert words.endswith(
        sharp_edges.FOLD_REMEDY
        + " If the analysis does not need body 4, Suppress body in Prepare leaves it out."
    )
    assert sharp_edges.refusal([fold], bodies=1).endswith(sharp_edges.FOLD_REMEDY)
    (item,) = report._folded([fold], bodies=4)
    assert item.text.endswith("Suppress body in Prepare leaves it out.")
    (alone,) = report._folded([fold], bodies=1)
    assert alone.text.endswith(sharp_edges.FOLD_REMEDY)


def test_a_fold_names_only_the_edges_it_may(gmsh: Any) -> None:
    """Edges the model's topology does not hold are not named; a fold left with none is said
    to be where the faces meet."""
    found = _read(gmsh, _folded, sharp_edges.FOLDS_ONLY)
    (first, *_) = sharp_edges.folds(found, edges=set())
    assert first.edges == ()
    assert first.words().endswith("lie on each other where they meet")


def test_a_reading_out_of_time_says_so(gmsh: Any) -> None:
    _folded(gmsh)
    reading = sharp_edges.sharp_edges(gmsh, sharp_edges.model_size(gmsh), seconds=0.0)
    assert not reading.complete


def test_the_faces_nearest_a_point_are_named_nearest_first(gmsh: Any) -> None:
    """Where elements come out flat, the faces beside the point, by their distance from it:
    the bottom (0.01 mm away), then the two sides 0.1 mm and 0.2 mm off; the faces farther than a
    hundredth of the model's size (0.37 mm) are not named."""
    _block(gmsh)
    size = sharp_edges.model_size(gmsh)
    near = mesh_engine.faces_near(gmsh, 1, [0.1, 0.2, 0.01], size)
    names = {}
    for _, f in gmsh.model.getEntities(2):
        box = gmsh.model.getBoundingBox(2, f)
        if _at(box[2], 0.0) and _at(box[5], 0.0):
            names["bottom"] = f
        elif _at(box[0], 0.0) and _at(box[3], 0.0):
            names["x0"] = f
        elif _at(box[1], 0.0) and _at(box[4], 0.0):
            names["y0"] = f
    assert near == [names["bottom"], names["x0"], names["y0"]]
    assert mesh_engine.faces_near(gmsh, 1, [15.0, 10.0, 5.0], size) == []


# ---- through the import and the mesh job ------------------------------------------------------


def _written(draw: Any, path: Path) -> Path:
    import gmsh as module

    module.initialize()
    module.option.setNumber("General.Terminal", 0)
    # OpenCASCADE keeps the unit of an earlier import in the same process; without this a
    # model written after an import in metres is declared in metres with millimetre
    # coordinates (as `step_models._write`).
    module.option.setString("Geometry.OCCTargetUnit", "MM")
    try:
        draw(module)
        module.write(str(path))
    finally:
        module.finalize()
    return path


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("folds")


@pytest.fixture(scope="module")
def folded(folder: Path) -> tuple[Path, Topology]:
    step = _written(_folded, folder / "folded.step")
    importing.import_geometry(step, folder / "folded", None)
    return step, Topology.model_validate_json((folder / "folded" / "topology.json").read_bytes())


def test_the_import_blocks_on_a_fold_and_names_it(folded: tuple[Path, Topology]) -> None:
    """The invalid-shape row has one item for each pair of faces that lie on each other, with
    the body, the two faces and the edges they share, and blocks."""
    _, topology = folded
    assert topology.check is not None
    assert topology.check.blocked
    rows = {row.check: row for row in topology.check.checks}
    items = [i for i in rows["invalid_shape"].items if "folds back on itself" in i.text]
    assert len(items) == 2
    plane = {
        f.tag
        for f in topology.faces
        if abs(f.bbox[2] - 0.01) < 1e-6 and abs(f.bbox[5] - 0.01) < 1e-6
    }
    assert len(plane) == 3
    edges = {e.tag: e for e in topology.edges or []}
    for item in items:
        assert item.bodies == [1]
        assert set(item.faces) <= plane and len(item.faces) == 2
        assert len(item.edges) == 4
        assert all(set(item.faces) <= set(edges[e].faces) for e in item.edges)
        assert item.text.startswith(f"Body 1 folds back on itself: faces {item.faces[0]} and ")
        assert item.text.endswith(sharp_edges.FOLD_REMEDY)


def test_the_mesh_job_refuses_a_fold_before_it_meshes(
    folded: tuple[Path, Topology], folder: Path
) -> None:
    """The mesh job stops at its first read of the model, as the user's fault, with the fold's
    words, and writes no mesh."""
    step, topology = folded
    with pytest.raises(meshing.MeshFailure) as refused:
        meshing.mesh_preparation(
            step,
            topology,
            folder / "folded-mesh",
            scaling=topology.scaling,
            unit="mm",
            size=None,
            order=2,
            sizing=Sizing(),
        )
    assert refused.value.category == "user_fault"
    assert refused.value.cause == meshing.FOLDED_CAUSE
    assert str(refused.value.message).startswith("The part cannot be meshed: in body 1, faces ")
    assert not (folder / "folded-mesh" / "mesh.bin").exists()
    assert not (folder / "folded-mesh" / "engine" / "out" / "mesh.msh").exists()


def test_a_knife_edge_is_imported_and_meshed_and_nothing_more_is_read(folder: Path) -> None:
    """A wedge imports without a block and meshes; a mesh that is made pays only the reading of
    folds, and leaves no reading of its sharp edges behind."""
    step = _written(_wedge, folder / "wedge.step")
    importing.import_geometry(step, folder / "wedge", None)
    topology = Topology.model_validate_json((folder / "wedge" / "topology.json").read_bytes())
    assert topology.check is not None and not topology.check.blocked
    job = folder / "wedge-mesh"
    meshing.mesh_preparation(
        step,
        topology,
        job,
        scaling=topology.scaling,
        unit="mm",
        size=None,
        order=2,
        sizing=Sizing(),
    )
    assert (job / "mesh.bin").exists()
    assert not (job / "engine" / mesh_engine.SHARP_EDGES).exists()


def test_the_place_of_a_failure_is_read_while_the_model_is_held(gmsh: Any, tmp_path: Path) -> None:
    """Where the engine reports that the surface meshes of two faces overlap, how the two meet is
    written for the refusal; where elements came out flat, the faces beside them are added to
    the report; any other failure is reported as the engine wrote it."""
    import json

    (notch,) = _read(gmsh, _notch)
    reported: list[tuple[str, dict[str, Any]]] = []
    told = mesh_engine.place_told(
        lambda text, **payload: reported.append((text, payload)), tmp_path
    )
    a, b = notch.faces
    told(
        f"Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface {b} "
        f"surface {a}"
    )
    (row,) = json.loads((tmp_path / mesh_engine.SHARP_EDGES).read_text())
    assert row["edge"] == notch.edge and sorted(row["faces"]) == sorted(notch.faces)
    assert row["angle"] == pytest.approx(360.0 - NARROW, abs=0.01)
    assert reported[-1][1] == {}
    (tmp_path / mesh_engine.SHARP_EDGES).unlink()
    gmsh.clear()
    _block(gmsh)
    told(FLAT.replace("(-0.09234, 0.02083, -0.03768)", "(0.1, 0.2, 0.01)"))
    assert len(reported[-1][1]["nearFaces"]) == 3
    told("PreparationMismatch: face 3 is not where the preparation has it", category="x")
    assert reported[-1][1] == {"category": "x"}
    assert not (tmp_path / mesh_engine.SHARP_EDGES).exists()


# ---- the refusal's words -----------------------------------------------------------------------


def _topology(like: Topology, edges: list[tuple[int, list[int]]]) -> Topology:
    """A topology of one body with faces 8, 15, 16, 58, 68 and 154 and the ``edges`` given,
    as the words need it, on the folded block's own units."""
    document = like.model_dump(by_alias=True)
    face = document["faces"][0]
    document["bodies"] = [{**document["bodies"][0], "faces": [8, 15, 16, 58, 68, 154]}]
    document["faces"] = [{**face, "tag": f} for f in (8, 15, 16, 58, 68, 154)]
    document["edges"] = [{**document["edges"][0], "tag": t, "faces": f} for t, f in edges]
    return Topology.model_validate(document)


OVERLAP = (
    "Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 8 surface 15"
)
FLAT = (
    "1 tetrahedron has zero volume (degenerate flat element 77 in volume 1 at "
    "(-0.09234, 0.02083, -0.03768))"
)


def test_faces_that_overlap_at_a_notch_are_said_to_meet_there(
    folded: tuple[Path, Topology],
) -> None:
    topology = _topology(folded[1], [(36, [8, 15]), (38, [8, 16])])
    sharp = [
        {"edge": 36, "body": 1, "faces": [8, 15], "angle": 342.4, "folded": False},
        {"edge": 99, "body": 1, "faces": [8, 16], "angle": 3.0, "folded": False},
    ]
    place = meshing.failed_place(OVERLAP, topology, "mm", sharp=sharp)
    assert place == (
        "the surface meshes of faces 8 and 15 overlap where they meet, along edge 36, "
        "a notch 18 degrees wide in body 1"
    )
    advice = meshing.place_advice(OVERLAP, topology, sharp)
    assert advice.startswith("Faces that meet this sharply are hard to mesh at any mesh size: ")
    assert "widen the notch or fill it" in advice
    knife = [{"edge": 36, "body": 1, "faces": [15, 8], "angle": 3.04, "folded": False}]
    assert meshing.failed_place(OVERLAP, topology, "mm", sharp=knife).endswith(
        "along edge 36, a knife edge of 3 degrees in body 1"
    )
    assert "round the knife edge or blunt it" in meshing.place_advice(OVERLAP, topology, knife)
    # Without a sharp edge between them, as before M20.51.
    assert meshing.failed_place(OVERLAP, topology, "mm") == (
        "the surface meshes of faces 8 and 15 overlap where they meet"
    )
    assert meshing.place_advice(OVERLAP, topology, []) == meshing.SMALLER_SIZE


def test_flat_elements_are_placed_beside_the_faces_nearest_them(
    folded: tuple[Path, Topology],
) -> None:
    topology = _topology(folded[1], [])
    place = meshing.failed_place(FLAT, topology, "mm", near=[68, 154, 58, 16])
    assert place == (
        "1 element comes out flat, with no volume, in body 1 near (-92.34, 20.83, -37.68) mm, "
        "beside faces 68, 154 and 58"
    )
    assert meshing.failed_place(FLAT, topology, "mm", near=[68]).endswith("beside face 68")
    # A face the topology does not hold is not named; none left, none said.
    assert meshing.failed_place(FLAT, topology, "mm", near=[7]).endswith("-37.68) mm")
    assert meshing.place_advice(FLAT, topology, []) == meshing.FLAT_ADVICE
