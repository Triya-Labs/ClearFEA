# SPDX-License-Identifier: AGPL-3.0-or-later
"""Damaged STEP files: an import reads the whole file or refuses it (M20.33, ADR-262).

Each file is written by OpenCASCADE in the test and then damaged in its text, by rule, as the
family of damaged files is (`verification/families/damaged.py`): a vertex, an edge, a surface or
a solid taken out while the entities that name it stay, a face left out of a shell, a reference
pointed at an entity of another kind, the line that places a body in the assembly taken out.

1. *A file that names an entity it does not hold* is refused before anything is read from it,
   naming the entity. OpenCASCADE reads such a file as far as it can: with a vertex of one block
   missing, a file of two blocks was imported as the other block alone, its check clean; with an
   edge missing, Gmsh could not bind the model and the import stopped as a fault of the engine.
2. *A file that declares a solid the kernel does not read* is refused, where every entity is
   there: the reader recorded a failure on the solid, or handed over fewer different solids
   than the file declares.
3. *An open shell beside a whole body* (right since M20.32, held here): the whole body is
   imported, the open one's faces are left out and the check blocks on the open sheet (ADR-243).
"""

import json
import re
import time
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import ImportFailure
from clearfea_worker.geometry.step_entities import (
    Missing,
    declared_sheets,
    declared_solids,
    incomplete_words,
    missing_entities,
)
from clearfea_worker.prep import importing, kernel_facts, preparing

MM = 1e-3

# ---- the files -----------------------------------------------------------------------------------


def _placed(path: Path) -> Path:
    """Two different blocks as two parts of an assembly, each placed by the file's product
    structure, written by OpenCASCADE's XDE writer."""
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.TopLoc import TopLoc_Location
    from OCP.XCAFDoc import XCAFDoc_DocumentTool

    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    assembly = tool.NewShape()
    for corner, sides in ((gp_Pnt(0, 0, 0), (40.0, 30.0, 10.0)), (gp_Pnt(100, 0, 0), (10.0,) * 3)):
        part = tool.AddShape(BRepPrimAPI_MakeBox(corner, *sides).Shape(), False)
        tool.AddComponent(assembly, part, TopLoc_Location())
    tool.UpdateAssemblies()
    writer = STEPCAFControl_Writer()
    assert writer.Transfer(document, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def _blocks(path: Path, count: int) -> Path:
    """``count`` blocks in one file: a 40 x 30 x 10 mm base, a 20 x 20 x 10 mm block standing on
    a part of its top face, and a 10 mm cube 100 mm away. The first solid of the file is the
    base, which the damage is done to."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    from OCP.TopoDS import TopoDS_Compound

    boxes = [
        BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), 40.0, 30.0, 10.0),
        BRepPrimAPI_MakeBox(gp_Pnt(10, 5, 10), 20.0, 20.0, 10.0),
        BRepPrimAPI_MakeBox(gp_Pnt(100, 0, 0), 10.0, 10.0, 10.0),
    ]
    order = {1: [0], 2: [0, 1], 3: [0, 1, 2], -3: [2, 0, 1]}[count]
    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    for index in order:
        builder.Add(compound, boxes[index].Shape())
    writer = STEPControl_Writer()
    writer.Transfer(compound, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def _two_with_properties(path: Path) -> Path:
    """Two blocks whose file declares each one's volume as a validation property, so that the
    file's facts are read through OpenCASCADE's XDE reader (`kernel_facts._validation`)."""
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_Volume

    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    for corner, sides in ((gp_Pnt(0, 0, 0), (40.0, 30.0, 10.0)), (gp_Pnt(100, 0, 0), (10.0,) * 3)):
        label = tool.AddShape(BRepPrimAPI_MakeBox(corner, *sides).Shape(), False)
        XCAFDoc_Volume.Set_s(label, sides[0] * sides[1] * sides[2])
    writer = STEPCAFControl_Writer()
    writer.SetPropsMode(True)
    assert writer.Transfer(document, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def _without(text: str, pattern: str) -> str:
    found = re.search(pattern, text, re.M | re.S)
    assert found is not None, pattern
    return text.replace(found.group(0), "", 1)


def _first_shell(text: str) -> tuple[re.Match[str], list[str]]:
    shell = re.search(r"#(\d+) = CLOSED_SHELL\('',\(([^)]*)\)\);", text)
    assert shell is not None
    return shell, [ref.strip() for ref in shell.group(2).split(",")]


def vertex_missing(text: str) -> str:
    """Without the file's first vertex, which its edges still name."""
    return _without(text, r"^#\d+ = VERTEX_POINT\([^;]*;\n")


def edge_missing(text: str) -> str:
    """Without the file's first edge, which two faces still name."""
    return _without(text, r"^#\d+ = EDGE_CURVE\([^;]*;\n")


def face_left_out(text: str) -> str:
    """The first shell without its last face: a solid no longer closed."""
    shell, faces = _first_shell(text)
    return text.replace(
        shell.group(0), f"#{shell.group(1)} = CLOSED_SHELL('',({','.join(faces[:-1])}));"
    )


def surface_missing(text: str) -> str:
    """Without the surface of the first shell's last face, which the face still names."""
    _, faces = _first_shell(text)
    face = re.search(rf"^{faces[-1]} = ADVANCED_FACE\('',\([^)]*\),(#\d+),", text, re.M)
    assert face is not None
    return _without(text, rf"^{face.group(1)} = [^;]*;\n")


def solid_missing(text: str) -> str:
    """Without the file's first solid, which its representation still names."""
    return _without(text, r"^#\d+ = MANIFOLD_SOLID_BREP\([^;]*;\n")


def placement_missing(text: str) -> str:
    """Without the placement of the plane of the first shell's first face: OpenCASCADE then
    takes the default placement for the plane."""
    _, faces = _first_shell(text)
    face = re.search(rf"^{faces[0]} = ADVANCED_FACE\('',\([^)]*\),(#\d+),", text, re.M)
    assert face is not None
    plane = re.search(rf"^{face.group(1)} = PLANE\('',(#\d+)\);", text, re.M)
    assert plane is not None
    return _without(text, rf"^{plane.group(1)} = [^;]*;\n")


def cut_short(text: str) -> str:
    """The first half of the file: a download that did not finish."""
    return text[: len(text) // 2]


def _entity(text: str, kind: str) -> re.Match[str]:
    found = re.search(rf"^(#\d+) = {kind}\('',([^;]*)\);\n", text, re.M | re.S)
    assert found is not None, kind
    return found


def vertex_of_another_kind(text: str) -> str:
    """The first vertex naming a direction where its point belongs: every entity is there, and
    the solid cannot be built."""
    vertex, direction = _entity(text, "VERTEX_POINT"), _entity(text, "DIRECTION")
    return text.replace(
        vertex.group(0), f"{vertex.group(1)} = VERTEX_POINT('',{direction.group(1)});\n"
    )


def shell_of_no_face(text: str) -> str:
    """The first shell naming a point where its faces belong: the reader makes nothing of the
    solid and records no failure on it."""
    shell, _ = _first_shell(text)
    point = _entity(text, "CARTESIAN_POINT")
    return text.replace(shell.group(0), f"#{shell.group(1)} = CLOSED_SHELL('',({point.group(1)}));")


def body_not_placed(text: str) -> str:
    """Without the first line that ties a body's shape to its place in the assembly. No entity
    the file names is missing: the reader no longer reaches that body and passes it over."""
    return _without(text, r"^#\d+ = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION\([^;]*;\n")


def shell_of_nothing(text: str) -> str:
    """The first shell with no face at all: every entity is there and of its kind, and the
    reader makes nothing of the solid."""
    shell, _ = _first_shell(text)
    return text.replace(shell.group(0), f"#{shell.group(1)} = CLOSED_SHELL('',());")


def _pointed(text: str, kind: str, index: int, at: str, nth: int = 0) -> str:
    """The ``nth`` entity of ``kind`` with its reference number ``index`` (from 0) pointed at the
    first entity of the kind ``at``: every entity is there, one of them of the wrong kind
    (M20.44, ADR-277)."""
    found = list(re.finditer(rf"^(#\d+) = {kind}\(([^;]*)\);\n", text, re.M | re.S))[nth]
    target = _entity(text, at).group(1)
    refs = list(re.finditer(r"#\d+", found.group(2)))
    ref = refs[index]
    args = found.group(2)[: ref.start()] + target + found.group(2)[ref.end() :]
    return text.replace(found.group(0), f"{found.group(1)} = {kind}({args});\n", 1)


def cavity_of_another_kind(text: str) -> str:
    """A solid's list of cavities naming a point where its oriented closed shell belongs: the
    reader reads the hollow solid as a filled one, and records no failure on it."""
    return _pointed(text, "BREP_WITH_VOIDS", 1, "CARTESIAN_POINT")


def cavity_not_oriented(text: str) -> str:
    """A solid's list of cavities naming the cavity's closed shell itself, where the schema asks
    for an oriented one: read as a filled solid, as above."""
    voids = re.search(r"^#\d+ = ORIENTED_CLOSED_SHELL\('',\*,(#\d+),", text, re.M)
    assert voids is not None
    found = _entity(text, "BREP_WITH_VOIDS")
    refs = re.findall(r"#\d+", found.group(2))
    return text.replace(
        found.group(0), f"{found.group(1)} = BREP_WITH_VOIDS('',{refs[0]},({voids.group(1)}));\n"
    )


def cavity_turned(text: str) -> str:
    """A cavity's shell turned the other way: of the right kind, and read as a cavity still."""
    found = re.search(r"^(#\d+ = ORIENTED_CLOSED_SHELL\('',\*,#\d+,)\.F\.\);", text, re.M)
    assert found is not None
    return text.replace(found.group(0), f"{found.group(1)}.T.);")


def outer_of_another_kind(text: str) -> str:
    """A hollow solid's outer shell named as a point: the engine's process ended (-11)."""
    return _pointed(text, "BREP_WITH_VOIDS", 0, "CARTESIAN_POINT")


def solid_of_another_kind(text: str) -> str:
    """A solid's shell named as a point: the engine's process ended (-11)."""
    return _pointed(text, "MANIFOLD_SOLID_BREP", 0, "CARTESIAN_POINT")


def face_of_another_kind(text: str) -> str:
    """A shell naming a point where its first face belongs."""
    return _pointed(text, "CLOSED_SHELL", 0, "CARTESIAN_POINT")


def surface_of_another_kind(text: str) -> str:
    """A face naming a point where its surface belongs."""
    found = _entity(text, "ADVANCED_FACE")
    return _pointed(
        text, "ADVANCED_FACE", len(re.findall(r"#\d+", found.group(2))) - 1, "CARTESIAN_POINT"
    )


def curve_of_another_kind(text: str) -> str:
    """An edge naming a point where its curve belongs."""
    return _pointed(text, "EDGE_CURVE", 2, "CARTESIAN_POINT")


def edge_of_another_kind(text: str) -> str:
    """An oriented edge naming a vertex where its edge belongs: "Could not fix wire"."""
    return _pointed(text, "ORIENTED_EDGE", 0, "VERTEX_POINT")


def location_of_another_kind(text: str) -> str:
    """A plane's placement naming a direction where its location belongs."""
    plane = _entity(text, "PLANE")
    placement = re.findall(r"#\d+", plane.group(2))[0]
    nth = [m.group(1) for m in re.finditer(r"^(#\d+) = AXIS2_PLACEMENT_3D\(", text, re.M)].index(
        placement
    )
    return _pointed(text, "AXIS2_PLACEMENT_3D", 0, "DIRECTION", nth)


def placed_by_a_point(text: str) -> str:
    """The second body's place in the assembly (the second item of its
    ITEM_DEFINED_TRANSFORMATION) named as a point: the reader leaves the body where it was
    modelled, and OpenCASCADE's own check of the file sees nothing wrong."""
    return _pointed(text, "ITEM_DEFINED_TRANSFORMATION", 1, "CARTESIAN_POINT", nth=1)


DAMAGE = {
    "vertex": vertex_missing,
    "edge": edge_missing,
    "face": face_left_out,
    "surface": surface_missing,
    "solid": solid_missing,
    "placement": placement_missing,
    "half": cut_short,
    "vertex-kind": vertex_of_another_kind,
    "shell-kind": shell_of_no_face,
    "place": body_not_placed,
    "shell-empty": shell_of_nothing,
    # A reference of the wrong kind in what a body is made of or placed by (M20.44, ADR-277).
    "cavity-kind": cavity_of_another_kind,
    "cavity-unoriented": cavity_not_oriented,
    "cavity-turned": cavity_turned,
    "outer-kind": outer_of_another_kind,
    "solid-kind": solid_of_another_kind,
    "face-kind": face_of_another_kind,
    "surface-kind": surface_of_another_kind,
    "curve-kind": curve_of_another_kind,
    "edge-kind": edge_of_another_kind,
    "location-kind": location_of_another_kind,
    "placed-kind": placed_by_a_point,
}


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("damaged")


@pytest.fixture(scope="module")
def whole(folder: Path) -> dict[int, Path]:
    """The files before any damage, by their number of blocks (-3: the far cube first)."""
    return {count: _blocks(folder / f"blocks{count}.step", count) for count in (1, 2, 3, -3)}


@pytest.fixture(scope="module")
def placed(folder: Path) -> Path:
    return _placed(folder / "placed.step")


def damaged(source: Path, kind: str) -> Path:
    path = source.with_name(f"{source.stem}-damaged-{kind}.step")
    if not path.exists():
        text = source.read_text()
        changed = DAMAGE[kind](text)
        assert changed != text
        path.write_text(changed)
    return path


def _events() -> tuple[list[dict[str, Any]], Any]:
    events: list[dict[str, Any]] = []
    return events, events.append


def _refused(step: Path, out: Path, **kwargs: Any) -> ImportFailure:
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(step, out, None, **kwargs)
    assert not (out / "topology.json").exists()
    assert not (out / "display.bin").exists()
    return refused.value


# ---- the text: entities named and not held -------------------------------------------------------

HEAD = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n"
TAIL = "ENDSEC;\nEND-ISO-10303-21;\n"


def test_a_whole_file_names_nothing_it_does_not_hold(whole: dict[int, Path]) -> None:
    for step in whole.values():
        assert missing_entities(step.read_text()) == []


def test_names_each_missing_entity_once_with_the_first_entity_that_names_it() -> None:
    text = (
        HEAD
        + "#1 = CARTESIAN_POINT('',(0.,0.,0.));\n"
        + "#2 = VERTEX_POINT('',#1);\n"
        + "#4 = EDGE_CURVE('',#2,#3,#9,.T.);\n"
        + "#5 = ORIENTED_EDGE('',*,*,#4,.T.);\n"
        + "#6 = ORIENTED_EDGE('',*,*,#7,.F.);\n"
        + "#8 = EDGE_LOOP('',(#5,#6,#7));\n"
        + TAIL
    )
    assert missing_entities(text) == [
        Missing(3, 4, "EDGE_CURVE"),
        Missing(7, 6, "ORIENTED_EDGE"),
        Missing(9, 4, "EDGE_CURVE"),
    ]


def test_a_number_inside_a_string_or_a_comment_is_not_a_reference() -> None:
    text = (
        HEAD
        + "#1 = PRODUCT('see #77','it''s #78','',(#2));\n"
        + "/* #79 was here */\n"
        + "#2 = PRODUCT_CONTEXT('',#1,'mechanical');\n"
        + TAIL
    )
    assert missing_entities(text) == []


def test_reads_an_entity_written_as_several_kinds_and_over_several_lines() -> None:
    text = (
        HEAD
        + "#1 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3)\n"
        + "GLOBAL_UNIT_ASSIGNED_CONTEXT((#2,\n#3)) REPRESENTATION_CONTEXT('','') );\n"
        + "#2 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
        + TAIL
    )
    assert missing_entities(text) == [Missing(3, 1, "GEOMETRIC_REPRESENTATION_CONTEXT")]


def test_reads_any_text_in_one_pass() -> None:
    """Second reading of M20.33. A file of comment openers that never close took 11 s at
    100 kB and four times that for each doubling, in the worker's own process; a string of
    60 MB took 7 GB. Both are read in one pass now: the comment runs to the end of the text, as
    the unit reading takes it, and a doubled apostrophe is two strings side by side."""
    lines = "#1 = A(#2);\n#2 = B('x');\n"
    started = time.monotonic()
    assert missing_entities(HEAD + lines + "/* " * 2_000_000 + TAIL) == []
    long = "#3 = C('" + "it''s #9 /* " * 500_000 + "');\n"
    assert missing_entities(HEAD + lines + long + TAIL) == []
    assert time.monotonic() - started < 30
    # What follows a comment that never closes is not in the file.
    cut = missing_entities(HEAD + "#1 = A(#2);\n/* #2 = B();\n" + TAIL)
    assert [found.entity for found in cut] == [2]
    quoted = "#1 = A('it''s', #2, '''#7''');\n#2 = B('/*', #1);\n"
    assert missing_entities(HEAD + quoted + TAIL) == []


def test_text_that_is_not_a_step_file_names_nothing() -> None:
    assert missing_entities("solid of #3 and #4\n") == []
    assert missing_entities("") == []


def test_says_what_is_missing_in_one_sentence() -> None:
    one = [Missing(52, 88, "ORIENTED_EDGE")]
    assert incomplete_words(one) == (
        "The file names an entity it does not hold (#52, named by ORIENTED_EDGE #88)."
    )
    assert incomplete_words([*one, Missing(60, 59, "")]) == (
        "The file names 2 entities it does not hold (the first is #52, named by ORIENTED_EDGE #88)."
    )


@pytest.mark.parametrize(
    ("kind", "names"),
    [
        ("vertex", "EDGE_CURVE"),
        ("edge", "ORIENTED_EDGE"),
        ("surface", "PCURVE"),
        ("solid", "ADVANCED_BREP_SHAPE_REPRESENTATION"),
        ("placement", "PLANE"),
    ],
)
def test_finds_the_entity_each_damage_took_out(
    whole: dict[int, Path], kind: str, names: str
) -> None:
    (missing,) = missing_entities(damaged(whole[2], kind).read_text())
    assert missing.kind == names
    assert f"#{missing.entity} = " not in damaged(whole[2], kind).read_text()
    assert f"#{missing.entity} = " in whole[2].read_text()


@pytest.mark.parametrize("kind", ["face", "vertex-kind", "shell-kind", "shell-empty"])
def test_these_damages_leave_no_entity_missing(whole: dict[int, Path], kind: str) -> None:
    assert missing_entities(damaged(whole[2], kind).read_text()) == []


def test_reads_a_large_file_in_parts_without_cutting_an_id(whole: dict[int, Path]) -> None:
    """The same findings whatever the size of the parts the text is read in."""
    from clearfea_worker.geometry import step_entities

    text = damaged(whole[3], "half").read_text()
    expected = missing_entities(text)
    assert len(expected) > 1
    size = step_entities._CHUNK
    try:
        for step_entities._CHUNK in (1, 7, 64, 1000):
            assert missing_entities(text) == expected
            assert missing_entities(whole[3].read_text()) == []
    finally:
        step_entities._CHUNK = size


# ---- the text: solids declared -------------------------------------------------------------------


def test_counts_the_solids_a_file_declares(whole: dict[int, Path], placed: Path) -> None:
    assert [declared_solids(whole[count].read_text()) for count in (1, 2, 3)] == [1, 2, 3]
    assert declared_solids(placed.read_text()) == 2
    assert declared_solids(damaged(whole[2], "solid").read_text()) == 1
    # A face left out or a vertex missing leaves the solid declared.
    assert declared_solids(damaged(whole[2], "face").read_text()) == 2
    assert declared_solids(damaged(whole[2], "vertex").read_text()) == 2


def test_counts_a_solid_however_it_is_written() -> None:
    text = (
        HEAD
        + "#1 = MANIFOLD_SOLID_BREP('',#2);\n"
        + "#3=MANIFOLD_SOLID_BREP ( 'MANIFOLD_SOLID_BREP(', #4 ) ;\n"
        + "#5 = BREP_WITH_VOIDS('',#6,(#7));\n"
        + "#8 = ( BREP_WITH_VOIDS((#9)) GEOMETRIC_REPRESENTATION_ITEM()\n"
        + "MANIFOLD_SOLID_BREP(#10) REPRESENTATION_ITEM('') SOLID_MODEL() );\n"
        + "#11 = FACETED_BREP('',#12);\n"
        + "/* #13 = MANIFOLD_SOLID_BREP('',#14); */\n"
        + "#15 = FACETED_BREP_SHAPE_REPRESENTATION('',(#11),#16);\n"
        + "#17 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#1),#16);\n"
        + TAIL
    )
    assert declared_solids(text) == 5


# ---- the kernel: solids not read -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("count", "kind", "declared", "unread"),
    [
        (2, None, 2, 0),
        (3, None, 3, 0),
        (2, "vertex", 2, 1),
        (-3, "vertex", 3, 1),
        (2, "vertex-kind", 2, 1),
        # No failure on the solid in the reader's record: the count finds it.
        (2, "shell-kind", 2, 1),
        # An open shell is read, as faces of no solid: the check's open sheet row holds it.
        (2, "face", 2, 0),
        (2, "surface", 2, 0),
        # Every solid is read, one with a face that lacks an edge.
        (2, "edge", 2, 0),
        # The solid that is gone is no longer declared: only the text shows that it was there.
        (2, "solid", 1, 0),
    ],
)
def test_counts_the_solids_the_file_declares_and_those_the_kernel_did_not_read(
    whole: dict[int, Path], count: int, kind: str | None, declared: int, unread: int
) -> None:
    step = whole[count] if kind is None else damaged(whole[count], kind)
    facts = kernel_facts.read(step, MM, whole=True)
    assert (facts.solids_declared, facts.solids_unread) == (declared, unread)
    # A reading that is not an import's does not count them.
    assert kernel_facts.read(step, MM).solids_unread == 0


def _blocks_and_a_sheet(path: Path) -> Path:
    """Two blocks apart and, beside them, one square face as a shell of its own: a surface
    model beside the solids, as a third of the commercial files of M20.19 hold."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    from OCP.TopoDS import TopoDS_Compound, TopoDS_Shell

    builder, compound, shell = BRep_Builder(), TopoDS_Compound(), TopoDS_Shell()
    builder.MakeCompound(compound)
    builder.MakeShell(shell)
    plane = gp_Pln(gp_Pnt(200, 0, 0), gp_Dir(1, 0, 0))
    builder.Add(shell, BRepBuilderAPI_MakeFace(plane, 0.0, 10.0, 0.0, 10.0).Face())
    for corner, sides in ((gp_Pnt(0, 0, 0), (40.0, 30.0, 10.0)), (gp_Pnt(100, 0, 0), (10.0,) * 3)):
        builder.Add(compound, BRepPrimAPI_MakeBox(corner, *sides).Shape())
    builder.Add(compound, shell)
    writer = STEPControl_Writer()
    writer.Transfer(compound, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def test_counts_the_sheets_a_file_declares() -> None:
    text = (
        HEAD
        + "#1 = SHELL_BASED_SURFACE_MODEL('two (2) sheets',(#2,\n #3));\n"
        + "#4=FACE_BASED_SURFACE_MODEL('',(#5));\n"
        + "#6 = PRODUCT('SHELL_BASED_SURFACE_MODEL('''',(#7,#8))','','',(#9));\n"
        + "/* SHELL_BASED_SURFACE_MODEL('',(#7,#8)); */\n"
        + TAIL
    )
    assert declared_sheets(text) == 3
    assert declared_sheets(HEAD + TAIL) == 0


def test_a_loose_sheet_does_not_stand_in_for_a_solid_that_was_not_read(
    folder: Path, tmp_path: Path
) -> None:
    """Second reading of M20.33. The kernel hands a file's surface model over as a shell in no
    solid, which the count took for a solid whose shell came out open: with one sheet beside
    two blocks, a block the reader made nothing of was not missed, the file imported as the
    other block alone, and leaving the loose faces out (ADR-243) then left a clean check."""
    whole_file = _blocks_and_a_sheet(folder / "blocks-and-a-sheet.step")
    assert declared_solids(whole_file.read_text()) == 2
    assert declared_sheets(whole_file.read_text()) == 1
    shape, reader = kernel_facts._read_step(whole_file)
    assert kernel_facts.unread_solids(whole_file, shape, reader) == (2, 0)
    made = importing.import_geometry(whole_file, tmp_path / "whole", None)
    assert made.result.bodies == 2

    for kind in ("shell-kind", "shell-empty"):
        broken = damaged(whole_file, kind)
        assert missing_entities(broken.read_text()) == []
        shape, reader = kernel_facts._read_step(broken)
        assert kernel_facts.unread_solids(broken, shape, reader) == (2, 1)
    # The shell that names a point is refused first for that (M20.44); the empty one by the count.
    refused = _refused(broken, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith("One of the 2 solid bodies the file declares")


def test_a_solid_placed_several_times_is_one_solid_read(folder: Path) -> None:
    """Three places of one block: one solid declared, one different solid read, three bodies."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Trsf, gp_Vec
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS_Compound

    block = BRepPrimAPI_MakeBox(10.0, 10.0, 10.0).Shape()
    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    for index in range(3):
        move = gp_Trsf()
        move.SetTranslation(gp_Vec(30.0 * index, 0.0, 0.0))
        builder.Add(compound, block.Moved(TopLoc_Location(move)))
    writer = STEPControl_Writer()
    writer.Transfer(compound, STEPControl_AsIs)
    step = folder / "places.step"
    writer.Write(str(step))
    shape, _ = kernel_facts._read_step(step)
    facts = kernel_facts.read(step, MM, whole=True)
    assert declared_solids(step.read_text()) == facts.solids_declared
    assert kernel_facts._solids_read(shape) == facts.solids_declared
    assert facts.solids_unread == 0


def test_counts_them_through_the_reader_of_validation_properties(folder: Path) -> None:
    step = _two_with_properties(folder / "properties.step")
    facts = kernel_facts.read(step, MM, whole=True)
    assert facts.validation_compared == 2
    assert (facts.solids_declared, facts.solids_unread) == (2, 0)
    facts = kernel_facts.read(damaged(step, "vertex-kind"), MM, whole=True)
    assert (facts.solids_declared, facts.solids_unread) == (2, 1)


def test_the_placed_bodies_are_both_read_and_one_no_longer_placed_is_not(placed: Path) -> None:
    facts = kernel_facts.read(placed, MM, whole=True)
    assert (facts.solids_declared, facts.solids_unread) == (2, 0)
    facts = kernel_facts.read(damaged(placed, "place"), MM, whole=True)
    assert (facts.solids_declared, facts.solids_unread) == (2, 1)


# ---- 1. a file that names an entity it does not hold ---------------------------------------------

#: What each such file did before M20.33.
BEFORE = {
    "vertex": "imported as the other block alone, its check clean",
    "solid": "imported as the other block alone, its check clean",
    "edge": "stopped as a fault of the engine: Could not fix wire in surface 1",
    "surface": "imported as the other block, blocked on the open sheet",
    "placement": "imported as the other block, blocked on the open sheet",
    "half": "refused as unreadable by the kernel",
}


@pytest.mark.parametrize("kind", list(BEFORE))
def test_a_file_that_names_an_entity_it_does_not_hold_is_refused(
    whole: dict[int, Path], tmp_path: Path, kind: str
) -> None:
    step = damaged(whole[2], kind)
    missing = missing_entities(step.read_text())
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message == (
        f"The file is incomplete. {incomplete_words(missing)} A model read from it could be a "
        "body short or have another shape than the part, so ClearFEA does not import it. The "
        "file may have been cut short or damaged when it was saved or sent; export it again "
        "from your CAD system."
    )
    assert "fault in ClearFEA" not in refused.message
    # Refused before anything is read: no child ran.
    assert not (tmp_path / "out" / "engine" / "input.json").exists()


def test_the_refusal_names_the_entity(whole: dict[int, Path], tmp_path: Path) -> None:
    step = damaged(whole[1], "edge")
    (missing,) = missing_entities(step.read_text())
    refused = _refused(step, tmp_path / "out")
    assert (
        f"The file names an entity it does not hold (#{missing.entity}, named by "
        f"ORIENTED_EDGE #{missing.named_by})." in refused.message
    )


def test_a_file_that_is_not_a_step_file_is_still_refused_as_that(tmp_path: Path) -> None:
    step = tmp_path / "not.step"
    step.write_text("solid of #3 and #4, where #5 = nothing\n")
    assert _refused(step, tmp_path / "out").cause == "not_step"


def test_what_the_kernel_makes_of_such_a_file_is_another_shape(whole: dict[int, Path]) -> None:
    """Why the file is refused whole: with one placement missing OpenCASCADE reads two bodies
    again, one of them another shape, and its validity check passes them."""
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    def volume(step: Path) -> tuple[float, bool]:
        shape, _ = kernel_facts._read_step(step)
        properties = GProp_GProps()
        BRepGProp.VolumeProperties_s(shape, properties)
        return properties.Mass(), BRepCheck_Analyzer(shape).IsValid()

    assert volume(whole[2]) == (pytest.approx(40 * 30 * 10 + 20 * 20 * 10), True)
    changed, valid = volume(damaged(whole[2], "placement"))
    assert valid
    assert changed != pytest.approx(40 * 30 * 10 + 20 * 20 * 10, rel=0.01)


def test_a_stored_geometry_is_read_as_it_was(whole: dict[int, Path], tmp_path: Path) -> None:
    """The refusals are the import's. A prepare job reads the file of a geometry that was
    imported before M20.33 as its import read it (here with one body of two), so that what a
    stored geometry does is not changed under its setups (ADR-262 item 6)."""
    made = preparing.prepare_geometry(
        damaged(whole[2], "vertex"), tmp_path / "out", None, {"version": 1, "steps": []}
    )
    assert made.result.bodies == 1


# ---- 2. a file that declares a solid the kernel does not read ------------------------------------


def test_a_file_of_two_bodies_with_one_unreadable_is_refused(
    whole: dict[int, Path], tmp_path: Path
) -> None:
    """A shell of no face: imported as the other block alone, its check clean, before M20.33.
    (A vertex or a shell that names an entity of the wrong kind was refused by the count too;
    since M20.44 the kind of the reference refuses it first, naming the entity:
    `test_wrong_kinds.py`.)"""
    step = damaged(whole[2], "shell-empty")
    assert missing_entities(step.read_text()) == []
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith(
        "One of the 2 solid bodies the file declares could not be read"
    )
    assert "ClearFEA does not import a model with a body left out" in refused.message
    assert "fault in ClearFEA" not in refused.message


def test_a_body_the_file_no_longer_places_is_not_left_out_without_a_word(
    placed: Path, tmp_path: Path
) -> None:
    """Before M20.33: imported as the other part alone, its check clean."""
    made = importing.import_geometry(placed, tmp_path / "whole", None)
    assert made.result.bodies == 2
    step = damaged(placed, "place")
    assert missing_entities(step.read_text()) == []
    refused = _refused(step, tmp_path / "out")
    assert refused.message.startswith(
        "One of the 2 solid bodies the file declares could not be read"
    )


def test_it_is_refused_where_the_bodies_that_are_read_touch_and_are_imprinted(
    whole: dict[int, Path], tmp_path: Path
) -> None:
    """Three blocks, the far cube unreadable: the two that are read touch on a part of a face, so
    the import's model is the imprinted one, made by the prepare job's children. The refusal is
    the file's and is not taken for a failed imprint, which would leave the model as read."""
    events, on_event = _events()
    refused = _refused(damaged(whole[-3], "shell-empty"), tmp_path / "out", on_event=on_event)
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith(
        "One of the 3 solid bodies the file declares could not be read"
    )
    assert not any("could not be imprinted" in str(e.get("text")) for e in events)
    assert not (tmp_path / "out" / "model.brep").exists()


def test_an_imprint_that_cannot_read_its_own_cut_model_still_leaves_the_model_as_read(
    whole: dict[int, Path], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Second reading of M20.33. The refusal passed on from the imprint's children is the one
    of ClearFEA's own child. The engine's "could not be read" of the cut model has the same
    cause and is the imprint's own failure: the import goes on with the model as read, as before
    M20.33 (ADR-253, an import never fails for its imprint)."""

    def unreadable(*_: Any, **__: Any) -> dict[str, Any]:
        raise ImportFailure("step_unreadable", "The file could not be read as a STEP model.")

    monkeypatch.setattr(preparing, "run_engine", unreadable)
    events, on_event = _events()
    out = tmp_path / "out"
    made = importing.import_geometry(whole[2], out, None, on_event=on_event)
    assert made.result.bodies == 2
    assert any("could not be imprinted" in str(e.get("text")) for e in events)
    assert json.loads((out / "topology.json").read_text())["imprint"]["leftFor"] == "failed"


def test_it_is_refused_where_the_file_declares_validation_properties(
    folder: Path, tmp_path: Path
) -> None:
    """The count through OpenCASCADE's reader of validation properties is
    `test_counts_them_through_the_reader_of_validation_properties`'s; the import of such a file
    whose vertex names a direction is refused first by the kind of that reference (M20.44)."""
    step = damaged(_two_with_properties(folder / "declared.step"), "vertex-kind")
    refused = _refused(step, tmp_path / "out")
    assert refused.cause == "step_unreadable"
    assert refused.message.startswith("The file is damaged: VERTEX_POINT #")


def test_the_whole_files_import_with_every_body(whole: dict[int, Path], tmp_path: Path) -> None:
    for count, bodies in ((2, 2), (-3, 3)):
        out = tmp_path / str(count)
        made = importing.import_geometry(whole[count], out, None)
        assert made.result.bodies == bodies
        topology = json.loads((out / "topology.json").read_text())
        assert topology["imprint"]["status"] == "imprinted"
        assert not topology["check"]["blocked"]


# ---- 3. an open shell beside a whole body --------------------------------------------------------


def test_an_open_shell_beside_a_whole_body_blocks_on_the_open_sheet(
    whole: dict[int, Path], tmp_path: Path
) -> None:
    """A face left out of the first block's shell, every entity there. Before M20.32 (ADR-259):
    `handover_mismatch`, "a fault in ClearFEA, not in your file"."""
    out = tmp_path / "out"
    made = importing.import_geometry(damaged(whole[2], "face"), out, None)
    assert (made.result.bodies, made.result.faces) == (1, 6)
    topology = json.loads((out / "topology.json").read_text())
    assert topology["bodies"][0]["volume"] == pytest.approx(20 * 20 * 10 * MM**3, rel=1e-9)
    rows = {row["check"]: row for row in topology["check"]["checks"]}
    assert topology["check"]["blocked"]
    assert rows["open_sheet"]["blocks"] and rows["open_sheet"]["count"] == 1
    assert "5 faces of the file belong to no solid" in rows["open_sheet"]["items"][0]["text"]
    # They may be the first block, so they are not left out at import (M20.38, ADR-268).
    words = rows["open_sheet"]["items"][0]["text"]
    assert "A solid the file declares came out with its shell open" in words
    assert not rows["invalid_shape"]["blocks"]
