# SPDX-License-Identifier: AGPL-3.0-or-later
"""The validation properties a file declares, each compared with what it describes (M20.49,
ADR-290), on texts and on models written for these tests.

OpenCASCADE's reader sets on a shape the last area, volume and point its validation properties
write, whatever their names say: the centre of the file's curves or points and the area of its
loose surfaces stood for the part's own in seven of the NIST files. A loose sheet beside a solid
has no volume, and a surface's centre is not the origin. Each test that removes a false warning
has a twin that holds a true one."""

import math
import re
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry import step_units as su
from clearfea_worker.geometry.importer import ImportFailure
from clearfea_worker.geometry.step_units import (
    Group,
    Item,
    bodies_without_unit,
    detect_length_unit,
    validation_groups,
)
from clearfea_worker.prep import importing, kernel_facts, report
from clearfea_worker.prep.kernel_facts import Declared, Property, Readings, by_name, explains, judge
from clearfea_worker.prep.report import ValidationFinding

from .step_models import block_with_hole
from .step_text import context, conversion, si_length, step
from .test_geometry_check import validation_box

_END = "ENDSEC;\nEND-ISO-10303-21;"

# ---- the file's text: each item by its name ---------------------------------------------------

#: Context #10 in millimetres; #50 a cubic and #51 a square millimetre.
MM = (
    context("#11", "#12")
    + si_length(".MILLI.")
    + "#50 = DERIVED_UNIT((#52));\n#52 = DERIVED_UNIT_ELEMENT(#11,3.);\n"
    + "#51 = DERIVED_UNIT((#53));\n#53 = DERIVED_UNIT_ELEMENT(#11,2.);\n"
)


def prop(
    ref: int, target: int, items: list[str], name: str = "geometric validation property"
) -> str:
    """A property definition of ``name`` for ``#target`` whose representation, in context #10,
    holds ``items`` (entity texts, numbered from ``ref + 3``)."""
    first = ref + 3
    refs = ",".join(f"#{first + i}" for i in range(len(items)))
    return (
        f"#{ref} = PROPERTY_DEFINITION('{name}','',#{target});\n"
        f"#{ref + 1} = PROPERTY_DEFINITION_REPRESENTATION(#{ref},#{ref + 2});\n"
        f"#{ref + 2} = REPRESENTATION('',({refs}),#10);\n"
        + "".join(f"#{first + i} = {item};\n" for i, item in enumerate(items))
    )


def volume(name: str, value: float) -> str:
    return f"MEASURE_REPRESENTATION_ITEM('{name}',VOLUME_MEASURE({value!r}),#50)"


def area(name: str, value: float) -> str:
    return f"MEASURE_REPRESENTATION_ITEM('{name}',AREA_MEASURE({value!r}),#51)"


def point(name: str, x: float, y: float, z: float) -> str:
    return f"CARTESIAN_POINT('{name}',({x!r},{y!r},{z!r}))"


def test_reads_each_item_by_what_its_name_says_it_describes() -> None:
    """The names CAx-IF's recommended practices give: the solids' volume, area and centre, the
    loose surfaces' area and centre, and the curves', points' and bounding box's, set aside."""
    text = step(
        MM
        + prop(
            100,
            4,
            [
                volume("volume measure", 6000.0),
                area("surface area measure", 2200.0),
                area("independent surface area measure", 100.0),
                point("centre point", 5.0, 10.0, 15.0),
                point("surface centre point", 5.0, 5.0, 50.0),
                point("curve centre point", 1.0, 2.0, 3.0),
                point("independent points centre point", 4.0, 5.0, 6.0),
                point("bounding box corner point", 0.0, 0.0, 0.0),
                "MEASURE_REPRESENTATION_ITEM('curve length measure',LENGTH_MEASURE(12.),#11)",
            ],
        )
    )
    (group,) = validation_groups(text)
    assert group.target == 4
    assert [i.meaning for i in group.items] == [
        su.VOLUME,
        su.AREA,
        su.SURFACE_AREA,
        su.CENTRE,
        su.SURFACE_CENTRE,
        None,
        None,
        None,
    ]
    assert group.items[0].si == pytest.approx(6000e-9, rel=1e-12)
    assert group.items[1].si == pytest.approx(2200e-6, rel=1e-12)
    assert group.items[3].si == pytest.approx((0.005, 0.01, 0.015), rel=1e-12)


def test_reads_a_property_where_opencascade_reads_one() -> None:
    """By its definition's name, with underscores as spaces and in any case; each shape's
    properties in a group of their own, in the file's order."""
    text = step(
        MM
        + prop(100, 4, [volume("volume measure", 1.0)], "GEOMETRIC_VALIDATION_PROPERTY")
        + prop(110, 4, [point("centre point", 1.0, 2.0, 3.0)])
        + prop(120, 8, [area("surface area measure", 2.0)])
        + prop(130, 8, [area("surface area measure", 3.0)], "pmi validation property")
        + prop(140, 9, ["MEASURE_REPRESENTATION_ITEM('n',COUNT_MEASURE(4.),#11)"])
    )
    groups = validation_groups(text)
    assert [(g.target, [i.kind for i in g.items]) for g in groups] == [
        (4, ["volume", "point"]),
        (8, ["area"]),
    ]


def test_a_description_that_holds_a_hash_does_not_hide_its_property() -> None:
    """A property definition's description is free text (CATIA writes 'volume of <part name>',
    and a part may be named 'Part #1'): the target is read after it, not at its first '#'."""
    text = step(
        MM
        + prop(100, 4, [volume("volume measure", 1.0)]).replace(
            "('geometric validation property','',#4)",
            "('geometric validation property','of Part #1',#4)",
        )
        + prop(110, 8, [volume("volume measure", 2.0)]).replace(
            "('geometric validation property','',#8)", "('geometric validation property',$,#8)"
        )
    )
    assert [(g.target, len(g.items)) for g in validation_groups(text)] == [(4, 1), (8, 1)]


def test_a_point_is_scaled_by_its_representations_unit() -> None:
    inch = step(
        context("#11", "#12")
        + conversion("INCH", 25.4)
        + prop(100, 4, [point("centre point", 1.0, 2.0, 3.0)])
    )
    (group,) = validation_groups(inch)
    assert group.items[0].si == pytest.approx((0.0254, 0.0508, 0.0762), rel=1e-12)
    unitless = step(
        "#10 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) REPRESENTATION_CONTEXT('','3D') );\n"
        + prop(100, 4, [point("centre point", 1.0, 2.0, 3.0)])
    )
    (group,) = validation_groups(unitless)
    assert group.items[0].si is None


# ---- which of a shape's properties the reader's values are (by_name) ---------------------------


def item(kind: str, name: str, value: Any) -> Item:
    """An item in millimetres."""
    if kind == "point":
        si: Any = tuple(v * 0.001 for v in value)
    else:
        si = value * 0.001 ** (2 if kind == "area" else 3)
    meaning = su._meaning(kind, name)
    return Item(kind, name, meaning, value, si)


def declared(**values: Any) -> Declared:
    return Declared("part", None, values)


def test_the_parts_centre_is_compared_and_the_curves_set_aside() -> None:
    """The reader gives the curves' centre, written last; the part's own is compared."""
    group = Group(
        4,
        (
            item("point", "centre point", (5.0, 10.0, 15.0)),
            item("point", "curve centre point", (1.0, 2.0, 3.0)),
        ),
    )
    label = declared(centroid=(1.0, 2.0, 3.0))
    assert explains(group, label)
    named = by_name(label, [group], [])
    assert named.properties == (Property(su.CENTRE, (5.0, 10.0, 15.0)),)
    assert named.aside == 1


def test_a_group_of_other_values_does_not_explain_the_label() -> None:
    group = Group(4, (item("volume", "volume measure", 6000.0),))
    assert not explains(group, declared(volume=7000.0))
    assert not explains(group, declared(volume=6000.0, area=2200.0))


def test_where_shapes_disagree_the_readers_value_is_compared_by_its_items_name() -> None:
    """Two shapes' properties both give the label's volume, one of them with a second volume: the
    reader's value is compared, as the volume the items that give it say it is."""
    one = Group(4, (item("volume", "volume measure", 6000.0),))
    two = Group(
        8,
        (item("volume", "volume measure", 7000.0), item("volume", "volume measure", 6000.0)),
    )
    named = by_name(declared(volume=6000.0), [one, two], [])
    assert named.properties == (Property(su.VOLUME, 6000.0),)


def test_a_value_no_item_gives_is_compared_as_before() -> None:
    """Properties the text reader does not see (a measure in a complex entity, say) keep their
    meaning of before M20.49."""
    named = by_name(declared(volume=6000.0, centroid=(1.0, 2.0, 3.0)), [], [])
    assert named.properties == (
        Property(su.VOLUME, 6000.0),
        Property(su.CENTRE, (1.0, 2.0, 3.0)),
    )


def test_a_value_items_of_two_meanings_give_is_not_compared() -> None:
    a = Group(4, (item("volume", "volume measure", 1.0), item("point", "centre point", (1, 2, 3))))
    b = Group(8, (item("area", "a", 1.0), item("point", "curve centre point", (1, 2, 3))))
    named = by_name(declared(centroid=(1.0, 2.0, 3.0)), [a, b], [])
    assert named.properties == ()
    assert named.unmatched == ((su.CENTRE, "ClearFEA cannot tell which of its properties it is"),)


def test_two_values_of_one_meaning_are_not_compared() -> None:
    group = Group(
        4,
        (item("volume", "volume measure", 7000.0), item("volume", "volume measure", 6000.0)),
    )
    named = by_name(declared(volume=6000.0), [group], [])
    assert named.properties == ()
    assert named.unmatched == ((su.VOLUME, "the file declares more than one for it"),)


# ---- against what was read (judge) -------------------------------------------------------------

#: A 10 x 20 x 30 box and a 10 x 10 sheet beside it.
BOX_AND_SHEET = Readings(
    faces=7,
    solids=1,
    loose=1,
    volume=6000.0,
    solids_area=2200.0,
    area=2300.0,
    loose_area=100.0,
    centre=(5.0, 10.0, 15.0),
    loose_centre=(5.0, 5.0, 50.0),
    diagonal=math.dist((0, 0, 0), (10, 20, 50)),
)


def finding(meaning: str, value: Any, read: Readings = BOX_AND_SHEET) -> ValidationFinding:
    verdict = judge("part", Property(meaning, value), read, (1,))
    assert isinstance(verdict, ValidationFinding)
    return verdict


def test_a_volume_is_the_solids_alone() -> None:
    assert finding(su.VOLUME, 6000.0).difference == 0.0
    assert finding(su.VOLUME, 6000.0 * 1.02).difference == pytest.approx(0.02 / 1.02)


def test_an_area_is_the_solids_or_every_faces() -> None:
    assert finding(su.AREA, 2200.0).difference == 0.0
    assert finding(su.AREA, 2300.0).difference == 0.0
    assert finding(su.AREA, 2400.0).difference == pytest.approx(100 / 2400)
    off = finding(su.SURFACE_AREA, 150.0)
    assert (off.quantity, off.difference) == ("area of its loose surfaces", pytest.approx(50 / 150))


def test_an_area_declared_beside_its_loose_surfaces_area_is_the_solids_alone() -> None:
    """A group that declares its loose surfaces' area apart (NIST `ctc_02` `ap242-e2`, `stc_08`)
    declares its solids' area in its own: compared with every face's area too, a solids' area
    written too large by the loose surfaces' area passed (second reading of M20.49)."""
    group = Group(
        4,
        (
            item("area", "wetted area measure", 2300.0),
            item("area", "independent surface area measure", 100.0),
        ),
    )
    named = by_name(declared(area=100.0), [group], [])
    assert Property(su.AREA, 2300.0, solids_only=True) in named.properties
    verdict = judge("part", Property(su.AREA, 2300.0, solids_only=True), BOX_AND_SHEET, (1,))
    assert isinstance(verdict, ValidationFinding)
    assert verdict.difference == pytest.approx(100 / 2300)
    # Alone, an area may total the loose surfaces in (the `rc` and `rd` exports): either reading.
    alone = by_name(
        declared(area=2300.0), [Group(4, (item("area", "surface area measure", 2300.0),))], []
    )
    assert alone.properties == (Property(su.AREA, 2300.0),)
    assert finding(su.AREA, 2300.0).difference == 0.0


def test_many_lookups_index_the_file_once() -> None:
    """A file's validation properties are looked up one entity at a time: past a few searches
    the definitions are indexed, and every look-up gives what a search gives."""
    text = step(
        MM + "".join(prop(100 + 10 * k, 4, [volume("volume measure", float(k))]) for k in range(40))
    )
    lookup = su._Lookup(text)
    searched = su._Lookup(text)
    searched.SEARCHES = 10**9
    for ref in [*range(100, 500), 10, 11, 50, 52, 999999]:
        assert lookup.get(ref) == searched.get(ref)
    assert lookup.index is not None and searched.index is None
    (group,) = validation_groups(text)
    assert [i.written for i in group.items] == [float(k) for k in range(40)]


def test_an_import_reads_the_units_of_its_file_once() -> None:
    """`read_units` gives what `detect_length_unit` and `bodies_without_unit` give."""
    block = step(MM + prop(100, 4, [volume("volume measure", 1.0)]))
    assert su.read_units(block) == (detect_length_unit(block), bodies_without_unit(block))


def test_a_centre_is_measured_against_the_box_diagonal() -> None:
    assert finding(su.CENTRE, (5.0, 10.0, 15.0)).difference == 0.0
    off = finding(su.SURFACE_CENTRE, (5.0, 5.0, 51.0))
    assert off.difference == pytest.approx(1 / BOX_AND_SHEET.diagonal)


def test_a_surfaces_centre_is_its_areas() -> None:
    sheet = Readings(1, 0, 1, 0.0, 0.0, 100.0, 100.0, (5.0, 5.0, 50.0), (5.0, 5.0, 50.0), 14.1)
    assert finding(su.CENTRE, (5.0, 5.0, 50.0), sheet).difference == 0.0


def test_what_cannot_be_compared_says_why() -> None:
    empty = Readings(0, 0, 0, 0.0, 0.0, 0.0, 0.0, None, None, 0.0)
    assert judge("p", Property(su.AREA, 1.0), empty, ()) == "what was read for it has no faces"
    solid = Readings(6, 1, 0, 6000.0, 2200.0, 2200.0, 0.0, (5.0, 10.0, 15.0), None, 37.4)
    assert judge("p", Property(su.SURFACE_AREA, 1.0), solid, ()) == (
        "no loose surface was read for it"
    )


# ---- on models OpenCASCADE reads ---------------------------------------------------------------


def box_and_sheet(path: Path, top: dict[str, Any], sheet: dict[str, Any]) -> Path:
    """A 10 x 20 x 30 mm box and a 10 x 10 mm sheet at z = 50 in one part, written by
    OpenCASCADE's own XDE writer: the part declares ``top``'s and the sheet ``sheet``'s
    properties (``volume``, ``area``, ``centroid``), as a NIST part declares its shells'."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.TopoDS import TopoDS_Compound
    from OCP.XCAFDoc import XCAFDoc_Area, XCAFDoc_Centroid, XCAFDoc_DocumentTool, XCAFDoc_Volume

    box = BRepPrimAPI_MakeBox(10.0, 20.0, 30.0).Shape()
    face = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(0, 0, 50), gp_Dir(0, 0, 1)), 0, 10, 0, 10).Face()
    builder = BRep_Builder()
    part = TopoDS_Compound()
    builder.MakeCompound(part)
    builder.Add(part, box)
    builder.Add(part, face)
    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    label = tool.AddShape(part, False)
    for where, values in ((label, top), (tool.AddSubShape(label, face), sheet)):
        if "volume" in values:
            XCAFDoc_Volume.Set_s(where, values["volume"])
        if "area" in values:
            XCAFDoc_Area.Set_s(where, values["area"])
        if "centroid" in values:
            XCAFDoc_Centroid.Set_s(where, gp_Pnt(*values["centroid"]))
    writer = STEPCAFControl_Writer()
    writer.SetPropsMode(True)
    assert writer.Transfer(document, STEPControl_AsIs)
    writer.Write(str(path))
    return path


TOP = {"volume": 6000.0, "area": 2200.0, "centroid": (5.0, 10.0, 15.0)}
SHEET = {"area": 100.0, "centroid": (5.0, 5.0, 50.0)}


def row(path: Path) -> Any:
    return report._validation(kernel_facts.read(path, 0.001))


def test_a_loose_sheet_is_not_counted_in_its_parts_volume(tmp_path: Path) -> None:
    """Before M20.49 the sheet's volume integral put 16.7 % into the part's volume, its area
    4.55 % into the part's, its centre 7.25 % off the part's, and the sheet's centre was the
    origin, 357 % off: four warnings, none true."""
    clean = row(box_and_sheet(tmp_path / "part.step", TOP, SHEET))
    assert (clean.status, clean.count) == ("checked", 0)
    assert clean.note == "5 declared properties compared."


@pytest.mark.parametrize(
    ("top", "sheet", "words", "value"),
    [
        ({**TOP, "volume": 6000.0 * 1.02}, SHEET, "Body 1: the volume", 0.02 / 1.02),
        ({**TOP, "centroid": (5.0, 10.0, 16.0)}, SHEET, "Body 1: the centroid", None),
        (TOP, {**SHEET, "area": 150.0}, "Part SHELL: the area", 50 / 150),
        (TOP, {**SHEET, "centroid": (5.0, 5.0, 51.0)}, "Part SHELL: the centroid", None),
    ],
)
def test_a_true_difference_beside_a_loose_sheet_is_still_found(
    tmp_path: Path, top: dict[str, Any], sheet: dict[str, Any], words: str, value: float | None
) -> None:
    off = row(box_and_sheet(tmp_path / "part.step", top, sheet))
    assert (off.status, off.count) == ("checked", 1)
    (found,) = off.items
    assert found.text.startswith(words)
    if value is not None:
        assert found.value == pytest.approx(value, rel=1e-6)


def with_items(text: str, representation: str, *items: str) -> str:
    """``text`` with ``items`` written after those of the representation named
    ``representation`` (the XDE writer names each property's representation after it)."""
    found = re.search(rf"REPRESENTATION\('{representation}',\((#\d+)\),(#\d+)\);", text)
    assert found is not None
    last = max(int(n) for n in re.findall(r"^#(\d+)\s*=", text, re.M))
    refs = [f"#{last + 1 + i}" for i in range(len(items))]
    unit = re.search(
        rf"^{found.group(1)} = MEASURE_REPRESENTATION_ITEM\([^#]*(#\d+)\);", text, re.M
    )
    lines = "".join(
        f"{ref} = {entry.replace('#UNIT', unit.group(1) if unit else '#0')};\n"
        for ref, entry in zip(refs, items, strict=True)
    )
    listed = found.group(0).replace(
        f"({found.group(1)})", "(" + ",".join([found.group(1), *refs]) + ")"
    )
    return text.replace(found.group(0), listed).replace(_END, lines + _END)


def box(tmp_path: Path, name: str, *edits: tuple[str, tuple[str, ...]], centre: Any = None) -> Path:
    """The validation box of `test_geometry_check` with ``edits`` (a representation's name and
    the items written after its own); ``centre`` its 'centre point' written again."""
    path = validation_box(tmp_path / f"{name}-box.step", 6000.0)
    # One entity to a line, as the edits below find them.
    text = re.sub(r"\n[ \t]+", "", path.read_text())
    if centre is not None:
        text = text.replace(
            "CARTESIAN_POINT('centre point',(5.,10.,15.))", point("centre point", *centre)
        )
    for representation, items in edits:
        text = with_items(text, representation, *items)
    out = tmp_path / f"{name}.step"
    out.write_text(text)
    return out


def test_the_centre_of_the_files_curves_is_not_the_parts(tmp_path: Path) -> None:
    """The curves' centre written after the part's (NIST ctc_03, ftc_06, stc_08): the reader
    gives it as the part's centroid, and before M20.49 the part was warned 2.67 % off."""
    path = box(tmp_path, "curve", ("centroid", (point("curve centre point", 6.0, 10.0, 15.0),)))
    clean = row(path)
    assert (clean.status, clean.count) == ("checked", 0)
    assert clean.note == (
        "3 declared properties compared. Not compared: 1 property of the file's curves, points, "
        "bounding boxes or tessellations, which the model does not hold."
    )


def test_a_wrong_centre_hidden_behind_a_curves_is_found(tmp_path: Path) -> None:
    """The part's centre 1 mm off and a curves' centre on the true one written after it: the
    reader gives the true one, which hid the part's wrong centre before M20.49."""
    path = box(
        tmp_path,
        "hidden",
        ("centroid", (point("curve centre point", 5.0, 10.0, 15.0),)),
        centre=(5.0, 10.0, 16.0),
    )
    off = row(path)
    assert (off.status, off.count) == ("checked", 1)
    (found,) = off.items
    assert found.text.startswith("Body 1: the centroid the file declares differs")
    assert found.value == pytest.approx(1 / math.sqrt(1400), rel=1e-6)


@pytest.mark.parametrize(("own", "count"), [(2200.0, 0), (2200.0 * 1.05, 1)])
def test_the_area_of_loose_surfaces_is_not_the_parts(
    tmp_path: Path, own: float, count: int
) -> None:
    """An independent surface area written after the part's area (NIST ctc_02, stc_08): the
    reader gives it as the part's, and the box has no loose surface to compare it with, so it is
    said on the note; the part's own area is still compared, here true and then 5 % off."""
    area_item = area("independent surface area measure", 100.0).replace("#51", "#UNIT")
    path = box(tmp_path, f"loose-{count}", ("surface area", (area_item,)))
    text = path.read_text().replace("AREA_MEASURE(2.2E+03)", f"AREA_MEASURE({own!r})")
    path.write_text(text)
    result = row(path)
    assert (result.status, result.count) == ("checked", count)
    assert result.note == (
        "3 declared properties compared. Not compared: the area of its loose surfaces the file "
        "declares for body 1, since no loose surface was read for it."
    )


# ---- the report's words --------------------------------------------------------------------------


def test_a_file_whose_properties_cannot_be_compared_says_so_without_a_warning() -> None:
    facts = report.KernelFacts(
        tolerance=1e-10,
        loose_faces=0,
        validation=(),
        validation_compared=0,
        validation_unmatched=(
            report.Unmatched("area", "what was read for it has no faces", (), "COMPOUND"),
        ),
        validation_aside=2,
    )
    validation = report._validation(facts)
    assert (validation.status, validation.count) == ("not_applicable", 0)
    assert validation.note == (
        "The file declares validation properties, but none that can be compared with the model. "
        "Not compared: 2 properties of the file's curves, points, bounding boxes or "
        "tessellations, which the model does not hold. Not compared: the area the file declares "
        "for part COMPOUND, since what was read for it has no faces."
    )


# ---- a body in a context of no length unit (the second read of M20.48, A4) ---------------------


def test_a_body_in_a_context_of_no_length_unit_beside_one_in_inches_is_refused() -> None:
    """Both kernels read the body in their own unit (the engine's millimetre, Gmsh's metre), not
    in the inches the file's other context declares: before M20.49 it was imported as inches."""
    text = step(
        "#30 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) REPRESENTATION_CONTEXT('none','3D') );\n"
        + context("#11", "#12")
        + conversion("INCH", 25.4)
        + "#40 = MANIFOLD_SOLID_BREP('',#41);\n#60 = AXIS2_PLACEMENT_3D('',#61,$,$);\n"
        + "#50 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#30);\n"
        + "#70 = SHAPE_REPRESENTATION('',(#60),#10);\n"
    )
    assert bodies_without_unit(text) == (
        "Its bodies are written in a context that declares no length unit; the unit the file "
        "declares elsewhere ('INCH') does not apply to them."
    )
    # A stored geometry's file is read as its import read it.
    detection = detect_length_unit(text)
    assert detection.unit is not None and detection.unit.symbol == "in"
    # The body's own context in inches, or no context declaring a unit at all: read as before.
    assert (
        bodies_without_unit(
            text.replace(
                "#50 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#30)",
                "#50 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#10)",
            )
        )
        is None
    )
    assert (
        bodies_without_unit(
            text.replace(
                "GLOBAL_UNIT_ASSIGNED_CONTEXT((#11,#12))", "GLOBAL_UNIT_ASSIGNED_CONTEXT((#12))"
            )
        )
        is None
    )


def test_the_import_refuses_a_body_of_no_length_unit_beside_one_in_inches(tmp_path: Path) -> None:
    """The block's own context without its millimetre, and a top representation in inches: read
    as inches before M20.49, where the kernels read it in millimetres and in metres."""
    from .test_unit_names_and_contexts import with_inch_context

    block = block_with_hole(tmp_path / "block.step").read_text()
    text = with_inch_context(block, "top")
    found = re.search(r"GLOBAL_UNIT_ASSIGNED_CONTEXT\s*\(\((#\d+),", text)
    assert found is not None
    text = text.replace(found.group(0), found.group(0).replace(f"(({found.group(1)},", "(("), 1)
    path = tmp_path / "unitless.step"
    path.write_text(text)
    with pytest.raises(ImportFailure) as failure:
        importing.import_geometry(path, tmp_path / "out", None)
    assert failure.value.cause == "unit_unreadable"
    assert "declares no length unit" in failure.value.message
