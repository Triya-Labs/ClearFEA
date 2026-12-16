# SPDX-License-Identifier: AGPL-3.0-or-later
"""A hollow body is read hollow, and a file whose bodies name an entity of the wrong kind is
refused as the file's (M20.44, ADR-277).

A solid with a cavity is written as a BREP_WITH_VOIDS: its outer shell and a list of the shells
of its cavities. Written so, it is imported and meshed with its cavity (40 x 40 x 40 mm less
20 x 20 x 20 mm: 56,000 mm³). M20.33's second reading found the one way it was not: a damaged
file whose list of cavities names a point. Every entity is there, so nothing is missing; the solid
is read, so the count of solids is right; and OpenCASCADE's reader passes over the reference it
cannot use and reads the block filled (64,000 mm³), with a clean check. The same kind of damage
elsewhere in what a body is made of gave other wrong models with nothing said (a block read as
its own cavity, a body placed at the origin) or stopped the import as a fault of ClearFEA.

The files are written by OpenCASCADE in the test and damaged by the rules of
`test_damaged_files.DAMAGE`.
"""

import json
import re
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import ImportFailure
from clearfea_worker.geometry.step_entities import (
    WrongKind,
    misplaced,
    missing_entities,
    parts_of_bodies,
    wrong_kind_words,
)
from clearfea_worker.prep import importing, kernel_facts, meshing, references
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

from .test_damaged_files import HEAD, TAIL, _blocks, _refused, damaged

MM3 = 1e-9
#: The hollow block, by hand: a 40 mm cube less its 20 mm cubic cavity, in mm³.
HOLLOW = 40**3 - 20**3
CUBE = 10**3


def _hollow_shapes() -> tuple[Any, Any]:
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt

    outer = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), 40.0, 40.0, 40.0).Shape()
    cavity = BRepPrimAPI_MakeBox(gp_Pnt(10, 10, 10), 20.0, 20.0, 20.0).Shape()
    cube = BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), 10.0, 10.0, 10.0).Shape()
    return BRepAlgoAPI_Cut(outer, cavity).Shape(), cube


def _hollow(path: Path) -> Path:
    """A 40 mm block with a 20 mm cubic cavity in its middle, and a 10 mm cube 100 mm away, in
    one file: the block is the file's BREP_WITH_VOIDS, the cube its MANIFOLD_SOLID_BREP."""
    from OCP.BRep import BRep_Builder
    from OCP.gp import gp_Trsf, gp_Vec
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS_Compound

    block, cube = _hollow_shapes()
    move = gp_Trsf()
    move.SetTranslation(gp_Vec(100.0, 0.0, 0.0))
    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    builder.Add(compound, block)
    builder.Add(compound, cube.Moved(TopLoc_Location(move)))
    writer = STEPControl_Writer()
    writer.Transfer(compound, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def _hollow_placed(path: Path) -> Path:
    """The same two bodies as parts of an assembly: the cube modelled at the origin and placed
    100 mm along x by the file's product structure."""
    from OCP.gp import gp_Trsf, gp_Vec
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.TopLoc import TopLoc_Location
    from OCP.XCAFDoc import XCAFDoc_DocumentTool

    block, cube = _hollow_shapes()
    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    assembly = tool.NewShape()
    move = gp_Trsf()
    move.SetTranslation(gp_Vec(100.0, 0.0, 0.0))
    tool.AddComponent(assembly, tool.AddShape(block, False), TopLoc_Location())
    tool.AddComponent(assembly, tool.AddShape(cube, False), TopLoc_Location(move))
    tool.UpdateAssemblies()
    writer = STEPCAFControl_Writer()
    assert writer.Transfer(document, STEPControl_AsIs)
    writer.Write(str(path))
    return path


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("wrong-kinds")


@pytest.fixture(scope="module")
def hollow(folder: Path) -> Path:
    return _hollow(folder / "hollow.step")


@pytest.fixture(scope="module")
def hollow_placed(folder: Path) -> Path:
    return _hollow_placed(folder / "hollow-placed.step")


def _volumes(out: Path) -> list[float]:
    topology = json.loads((out / "topology.json").read_text())
    return [body["volume"] / MM3 for body in topology["bodies"]]


def _kernel(step: Path) -> tuple[float, bool, tuple[float, ...]]:
    """OpenCASCADE's own reading of a file, as the engine reads it: its volume in mm³, whether
    its validity check passes it, and its box."""
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    shape, _ = kernel_facts._read_step(step)
    properties = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, properties)
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box, False)
    lo, hi = box.CornerMin(), box.CornerMax()
    corners = (lo.X(), lo.Y(), lo.Z(), hi.X(), hi.Y(), hi.Z())
    return properties.Mass(), BRepCheck_Analyzer(shape).IsValid(), corners


# ---- a hollow body written whole -----------------------------------------------------------------


def test_a_hollow_body_is_imported_and_meshed_with_its_cavity(hollow: Path, tmp_path: Path) -> None:
    """The hand check: 40³ - 20³ = 56,000 mm³ for the block, 1,000 mm³ for the cube, read and
    meshed so."""
    out = tmp_path / "import"
    made = importing.import_geometry(hollow, out, None)
    # The block's six outer faces and its cavity's six, and the cube's six.
    assert (made.result.bodies, made.result.faces) == (2, 18)
    assert _volumes(out) == [pytest.approx(HOLLOW, rel=1e-9), pytest.approx(CUBE, rel=1e-9)]
    assert not json.loads((out / "topology.json").read_text())["check"]["blocked"]
    topology = Topology.model_validate_json((out / "topology.json").read_bytes())
    mesh = meshing.mesh_preparation(
        hollow,
        topology,
        tmp_path / "mesh",
        scaling=1.0,
        unit="mm",
        size=None,
        order=2,
        sizing=Sizing(proximity=False),
    )
    rows = mesh.result.quality.bodies
    assert [row.tag for row in rows] == [1, 2]
    # Each body's meshed volume against its own geometry's (M20.39): the cavity is not filled.
    assert all(row.volume_error is not None and abs(row.volume_error) < 1e-9 for row in rows)


def test_a_hollow_body_placed_by_an_assembly_is_read_where_it_is_placed(
    hollow_placed: Path, tmp_path: Path
) -> None:
    out = tmp_path / "import"
    made = importing.import_geometry(hollow_placed, out, None)
    assert made.result.bodies == 2
    assert _volumes(out) == [pytest.approx(HOLLOW, rel=1e-9), pytest.approx(CUBE, rel=1e-9)]
    assert made.result.bbox == pytest.approx([0, 0, 0, 0.110, 0.040, 0.040], abs=1e-6)


# ---- a reference of the wrong kind in what a body is made of or placed by ------------------------

#: Each damage of a file of a hollow block and a cube, and what its import did before M20.44.
BEFORE = {
    "cavity-kind": "imported with the block filled (64,000 mm³ for 56,000), its check clean",
    "cavity-unoriented": "imported with the block filled (64,000 mm³ for 56,000), its check clean",
    "outer-kind": "stopped as a fault of ClearFEA: the engine's process ended (-11)",
    "solid-kind": "stopped as a fault of ClearFEA: the engine's process ended (-11)",
    "face-kind": "imported with the block read as its own cavity (8,000 mm³), its check clean",
    "surface-kind": "imported with the block read as its own cavity (8,000 mm³), its check clean",
    "curve-kind": "imported with the block read as its own cavity, blocked on the open sheet",
    "edge-kind": "stopped as a fault of ClearFEA: Could not fix wire in surface 13",
    "location-kind": "imported with the block read as its own cavity (8,000 mm³), its check clean",
}


@pytest.mark.parametrize("kind", list(BEFORE))
def test_a_body_that_names_an_entity_of_the_wrong_kind_is_refused(
    hollow: Path, tmp_path: Path, kind: str
) -> None:
    step = damaged(hollow, kind)
    assert missing_entities(step.read_text()) == []
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith("The file is damaged: ")
    assert ", part of a body's shape or placement, names an entity of another kind" in (
        refused.message
    )
    assert "so ClearFEA does not import it" in refused.message
    assert "fault in ClearFEA" not in refused.message


@pytest.mark.parametrize("kind", ["vertex-kind", "shell-kind"])
def test_the_two_wrong_kinds_m20_33_refused_by_the_count_now_name_the_entity(
    tmp_path: Path, kind: str
) -> None:
    """A vertex that names a direction and a shell that names a point were refused by the count
    of solids (ADR-262), as "one of the 2 solid bodies could not be read". The kind of the
    reference refuses them first now, and says which entity."""
    step = damaged(_blocks(tmp_path / "blocks.step", 2), kind)
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    named = "VERTEX_POINT" if kind == "vertex-kind" else "CLOSED_SHELL"
    assert refused.message.startswith(f"The file is damaged: {named} #")


def test_the_cavity_s_damage_is_named_with_what_belongs_there(hollow: Path, tmp_path: Path) -> None:
    step = damaged(hollow, "cavity-kind")
    solid = re.search(r"^#(\d+) = BREP_WITH_VOIDS\(", step.read_text(), re.M)
    assert solid is not None
    refused = _refused(step, tmp_path / "out")
    assert refused.message == (
        f"The file is damaged: BREP_WITH_VOIDS #{solid.group(1)}, part of a body's shape or "
        "placement, names an entity of another kind where its oriented closed shell belongs. A "
        "model read from it could lack a cavity, be a body short, have a body moved or have "
        "another shape than the part, with nothing to show for it, so ClearFEA does not import "
        "it. The file may have been damaged when it was saved or sent; export it again from your "
        "CAD system."
    )


def _shells(step: Path) -> list[int]:
    """How many shells each solid of OpenCASCADE's reading of a file has."""
    from mesh0_mesher.geometry_kernel import shapes

    shape, _ = kernel_facts._read_step(step)
    return [len(shapes.subshapes(solid, "shell")) for solid in shapes.subshapes(shape, "body")]


def test_what_the_kernel_makes_of_such_files_is_another_model(
    hollow: Path, hollow_placed: Path
) -> None:
    """Why such a file is refused: OpenCASCADE reads it without a failure on any solid and its
    validity check passes what it read, yet the block has lost a shell (its cavity, or its outer
    shell) and the placed cube is at the origin, in the block's wall."""
    volume, valid, _ = _kernel(hollow)
    assert (volume, valid) == (pytest.approx(HOLLOW + CUBE), True)
    assert _shells(hollow) == [2, 1]
    for kind in ("cavity-kind", "cavity-unoriented", "surface-kind", "location-kind"):
        step = damaged(hollow, kind)
        volume, valid, _ = _kernel(step)
        assert valid, kind
        assert _shells(step) == [1, 1], kind
        assert volume != pytest.approx(HOLLOW + CUBE, rel=0.01), kind
    _, valid, box = _kernel(damaged(hollow_placed, "placed-kind"))
    assert valid
    assert box == pytest.approx((0, 0, 0, 40, 40, 40), abs=1e-6)
    _, _, box = _kernel(hollow_placed)
    assert box == pytest.approx((0, 0, 0, 110, 40, 40), abs=1e-6)


def test_a_body_placed_by_an_entity_that_is_no_placement_is_refused_before_anything_is_read(
    hollow_placed: Path, tmp_path: Path
) -> None:
    """Before M20.44: imported with the cube at the origin, in the hollow block's wall, its
    check clean. OpenCASCADE's check of the file sees nothing wrong (the schema allows any
    item there), so the text is read for it, as for an entity that is missing."""
    step = damaged(hollow_placed, "placed-kind")
    assert missing_entities(step.read_text()) == []
    (found,) = misplaced(step.read_text())
    assert (found.kind, found.expected, found.named_kind) == (
        "ITEM_DEFINED_TRANSFORMATION",
        "placement",
        "CARTESIAN_POINT",
    )
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith(
        f"The file is damaged: ITEM_DEFINED_TRANSFORMATION #{found.entity}, which places a body, "
        f"names CARTESIAN_POINT #{found.named} where its placement belongs."
    )
    assert not (tmp_path / "out" / "engine" / "input.json").exists()


@pytest.mark.parametrize("kind", ["outer-kind", "edge-kind"])
def test_a_file_the_engine_fails_on_is_refused_as_the_file_s(
    hollow: Path, tmp_path: Path, kind: str
) -> None:
    """The engine's child ends or stops on these before ClearFEA's own child runs; the file is
    then looked at in a child of its own, and is the file's fault."""
    out = tmp_path / "out"
    refused = _refused(damaged(hollow, kind), out)
    assert refused.message.startswith("The file is damaged: ")
    assert (out / "engine" / "references.stderr").exists()
    assert not (out / "engine" / "finish.stderr").exists()


def test_a_failure_of_the_engine_on_a_good_file_is_still_a_fault_of_clearfea(
    hollow: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def crashed(*_: Any, **__: Any) -> dict[str, Any]:
        raise importing.PlatformFault("engine_crashed", "The meshing engine stopped.")

    monkeypatch.setattr(importing, "run_engine", crashed)
    with pytest.raises(importing.PlatformFault) as fault:
        importing.import_geometry(hollow, tmp_path / "out", None)
    assert fault.value.cause == "engine_crashed"


def test_it_is_refused_where_the_bodies_that_are_read_touch_and_are_imprinted(
    tmp_path: Path,
) -> None:
    """Three blocks, the far cube's shell naming a point where a face belongs: the two others
    touch, so the import's model is made by the prepare job's children (M20.26); the refusal
    is the file's."""
    step = damaged(_blocks(tmp_path / "blocks.step", -3), "face-kind")
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith("The file is damaged: CLOSED_SHELL #")
    assert not (tmp_path / "out" / "model.brep").exists()


def test_the_entity_is_found_however_the_file_numbers_its_entities(
    hollow: Path, tmp_path: Path
) -> None:
    """OpenCASCADE numbers what it loads in the file's order, whatever the ids: the same damage
    in a file whose ids run backwards and apart names the same entity by the file's own id."""
    text = damaged(hollow, "cavity-kind").read_text()
    renumbered = re.sub(r"#(\d+)", lambda m: f"#{90000 - 7 * int(m.group(1))}", text)
    step = tmp_path / "renumbered.step"
    step.write_text(renumbered)
    solid = re.search(r"^#(\d+) = BREP_WITH_VOIDS\(", renumbered, re.M)
    assert solid is not None
    (found,) = references.wrong_kinds(step)
    assert (found.entity, found.kind) == (int(solid.group(1)), "BREP_WITH_VOIDS")


# ---- what is not refused -------------------------------------------------------------------------


def test_a_cavity_turned_the_other_way_is_still_read_as_a_cavity(
    hollow: Path, tmp_path: Path
) -> None:
    """Of the right kind, so not refused: OpenCASCADE reads the cavity whichever way its shell
    is turned."""
    out = tmp_path / "out"
    importing.import_geometry(damaged(hollow, "cavity-turned"), out, None)
    assert _volumes(out) == [pytest.approx(HOLLOW, rel=1e-9), pytest.approx(CUBE, rel=1e-9)]


def _changed(text: str, pattern: str, replace: str) -> str:
    changed, count = re.subn(pattern, replace, text, count=1, flags=re.M)
    assert count == 1, pattern
    return changed


def test_what_good_files_carry_by_the_hundred_is_not_refused(hollow: Path, tmp_path: Path) -> None:
    """Of 372 real and committed files, 35 carry records of OpenCASCADE's check, 8,737 in all,
    none on anything a body is made of or placed by: a reference of the wrong kind in a
    property, a presentation or a product category, a name not written as a string. Two of
    those kinds, in the hollow file: the import is as before."""
    text = hollow.read_text()
    point = re.search(r"^(#\d+) = CARTESIAN_POINT", text, re.M)
    assert point is not None
    # A product category naming a point where its products belong.
    category = _changed(
        text,
        r"^(#\d+ = PRODUCT_RELATED_PRODUCT_CATEGORY\('[^']*',[^,]*,\()#\d+",
        rf"\g<1>{point.group(1)}",
    )
    # A point of the block whose name is not a string.
    unnamed = _changed(text, r"^(#\d+) = CARTESIAN_POINT\(''", r"\1 = CARTESIAN_POINT($")
    for index, changed in enumerate((category, unnamed)):
        step = tmp_path / f"good-{index}.step"
        step.write_text(changed)
        assert references.wrong_kinds(step) == []
        out = tmp_path / f"out-{index}"
        importing.import_geometry(step, out, None)
        assert _volumes(out) == [pytest.approx(HOLLOW, rel=1e-9), pytest.approx(CUBE, rel=1e-9)]


# ---- the text, pure ------------------------------------------------------------------------------


def test_the_parts_of_the_bodies_are_what_their_solids_name_through_and_through() -> None:
    text = (
        HEAD
        + "#1 = BREP_WITH_VOIDS('',#2,(#3));\n"
        + "#2 = CLOSED_SHELL('',(#4));\n"
        + "#3 = ORIENTED_CLOSED_SHELL('',*,#5,.F.);\n"
        + "#4 = ADVANCED_FACE('',(#6),#7,.T.);\n"
        + "#5 = CLOSED_SHELL('',(#4));\n"
        + "#6 = FACE_OUTER_BOUND('',#8,.T.);\n"
        + "#7 = PLANE('',#9);\n"
        + "#8 = EDGE_LOOP('',());\n"
        + "#9 = AXIS2_PLACEMENT_3D('',#10,$,$);\n"
        + "#10 = CARTESIAN_POINT('#11',(0.,0.,0.));\n"
        + "#20 = ( GEOMETRIC_REPRESENTATION_ITEM() MANIFOLD_SOLID_BREP(#21)\n"
        + "REPRESENTATION_ITEM('') SOLID_MODEL() );\n"
        + "#21 = CLOSED_SHELL('',());\n"
        + "#30 = ITEM_DEFINED_TRANSFORMATION('','',#31,#32);\n"
        + "#31 = AXIS2_PLACEMENT_3D('',#10,$,$);\n"
        + "#32 = AXIS2_PLACEMENT_3D('',#33,$,$);\n"
        + "#33 = CARTESIAN_POINT('',(100.,0.,0.));\n"
        + "#40 = STYLED_ITEM('',(#41),#1);\n"
        + "#41 = PRESENTATION_STYLE_ASSIGNMENT(());\n"
        + "#42 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#1,#20),#43);\n"
        + "#43 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
        + TAIL
    )
    parts = parts_of_bodies(text)
    assert parts.order == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21, 30, 31, 32, 33, 40, 41, 42, 43]
    assert sorted(parts.kinds) == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21, 31, 32, 33]
    assert parts.kinds[1] == "BREP_WITH_VOIDS"
    assert parts.kinds[20] == "GEOMETRIC_REPRESENTATION_ITEM"


def test_a_placement_that_is_no_placement_is_found_in_the_text() -> None:
    text = (
        HEAD
        + "#1 = ITEM_DEFINED_TRANSFORMATION('','',#2,#3);\n"
        + "#2 = AXIS2_PLACEMENT_3D('',#5,$,$);\n"
        + "#3 = DIRECTION('',(1.,0.,0.));\n"
        + "#4 = MAPPED_ITEM('',#6,#5);\n"
        + "#5 = CARTESIAN_POINT('',(0.,0.,0.));\n"
        + "#6 = REPRESENTATION_MAP(#2,#7);\n"
        + "#8 = MAPPED_ITEM('ITEM_DEFINED_TRANSFORMATION(#5,#5)',#6,#9);\n"
        + "#9 = CARTESIAN_TRANSFORMATION_OPERATOR_3D('',$,#5,1.,$,$);\n"
        + "#10 = ITEM_DEFINED_TRANSFORMATION('','',#2,#11);\n"
        + "#11 = ( AXIS2_PLACEMENT_3D('',#5,$,$) GEOMETRIC_REPRESENTATION_ITEM() );\n"
        + "#12 = ITEM_DEFINED_TRANSFORMATION('','',#2,#99);\n"
        + TAIL
    )
    assert misplaced(text) == [
        WrongKind(1, "ITEM_DEFINED_TRANSFORMATION", "placement", 3, "DIRECTION"),
        WrongKind(4, "MAPPED_ITEM", "placement", 5, "CARTESIAN_POINT"),
    ]
    assert misplaced(HEAD + "#1 = CARTESIAN_POINT('MAPPED_ITEM(',(0.,0.,0.));\n" + TAIL) == []


def test_says_what_is_wrong_in_one_sentence() -> None:
    cavity = WrongKind(37, "BREP_WITH_VOIDS", "oriented closed shell")
    placed = WrongKind(704, "ITEM_DEFINED_TRANSFORMATION", "placement", 12, "CARTESIAN_POINT")
    assert wrong_kind_words([cavity]).startswith(
        "The file is damaged: BREP_WITH_VOIDS #37, part of a body's shape or placement, names an "
        "entity of another kind where its oriented closed shell belongs. A model"
    )
    assert wrong_kind_words([placed, cavity]).startswith(
        "The file is damaged: ITEM_DEFINED_TRANSFORMATION #704, which places a body, names "
        "CARTESIAN_POINT #12 where its placement belongs (1 more reference of the same kind)."
    )
    assert "(2 more references of the same kind)" in wrong_kind_words([cavity] * 3)


def test_what_belongs_there_is_read_from_the_kernel_s_words() -> None:
    expected = references._expected
    words = "Parameter n0.1 (oriented_closed_shell) : Entity has illegal type"
    assert expected(words) == "oriented closed shell"
    assert expected("Parameter n0.2 (pnt) : Entity has illegal type") == "point"
    assert expected("Parameter n0.2 (outer) : Entity has illegal type") == "outer shell"
    assert expected("Parameter n0.2 (edge_start) : Entity has illegal type") == "start vertex"
    assert expected("Parameter n0.3 (property_definition.name) not an Entity") == "name"
    assert expected("Entity has illegal type") == ""


def test_an_unreadable_file_holds_no_reference_of_the_wrong_kind(tmp_path: Path) -> None:
    step = tmp_path / "not.step"
    step.write_text("solid of #3\n")
    assert references.wrong_kinds(step) == []


def test_import_failure_is_the_user_s(hollow: Path, tmp_path: Path) -> None:
    """The cause is `step_unreadable`, a user fault, as for any damaged file (ADR-262 item 7)."""
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(damaged(hollow, "cavity-kind"), tmp_path / "out", None)
    assert refused.value.cause == "step_unreadable"
