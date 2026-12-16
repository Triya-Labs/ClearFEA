# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit names, files whose contexts declare more than one length unit, and the unit of the areas
and volumes a file declares (M20.48, ADR-287), on texts and models written for these tests."""

import math
import re
from pathlib import Path

import pytest

from clearfea_worker.geometry.step_units import (
    Measure,
    bodies_without_unit,
    declared_measures,
    detect_length_unit,
)
from clearfea_worker.prep import importing, kernel_facts
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.units import to_si

from .step_models import block_with_hole
from .step_text import context, conversion, si_length, step
from .test_geometry_check import validation_box

IN = 0.0254
#: The block with a hole of `step_models`, in cubic millimetres: 100 x 50 x 20 less the hole.
BLOCK = 100 * 50 * 20 - math.pi * 10**2 * 20

# ---- names (fault 1: six of the NIST files write 'MILLIMETRE') ---------------------------------


@pytest.mark.parametrize(
    ("name", "factor", "base", "symbol"),
    [
        # As the six NIST files write it: a millimetre defined as 0.001 of a metre.
        ("MILLIMETRE", 0.001, "$", "mm"),
        ("MILLIMETRE", 1.0, ".MILLI.", "mm"),
        ("millimeter", 1.0, ".MILLI.", "mm"),
        ("MM", 1.0, ".MILLI.", "mm"),
        ("CENTIMETRE", 10.0, ".MILLI.", "cm"),
        ("CM", 0.01, "$", "cm"),
        ("METRE", 1000.0, ".MILLI.", "m"),
        ("METER", 1.0, "$", "m"),
        ("M", 1.0, "$", "m"),
        ("INCHES", 2.54, ".CENTI.", "in"),
        ("FT", 0.3048, "$", "ft"),
    ],
)
def test_reads_the_names_exporters_give_the_units(
    name: str, factor: float, base: str, symbol: str
) -> None:
    detection = detect_length_unit(step(context("#11", "#12") + conversion(name, factor, base)))
    assert detection.unit is not None and detection.unit.symbol == symbol
    assert detection.problem is None
    assert detection.reading_factor == pytest.approx(to_si(1.0, symbol, "length"), rel=1e-12)


def test_a_name_whose_factor_is_not_the_tables_is_refused_but_readable() -> None:
    """The name says millimetres, the factor two: the file's factor is what OpenCASCADE applies,
    so the unit is not trusted."""
    detection = detect_length_unit(step(context("#11", "#12") + conversion("MILLIMETRE", 2.0)))
    assert detection.unit is None
    assert detection.problem is not None and "units table" in detection.problem
    assert detection.reading_factor == pytest.approx(0.002, rel=1e-12)


# ---- contexts (fault 2: a file whose contexts declare two length units) ------------------------

#: A second context, #15, in inches (its unit #16, defined by #20 to #22).
INCH_CONTEXT = (
    "#15 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#16,#12)) "
    "REPRESENTATION_CONTEXT('Context #2','3D') );\n" + conversion("INCH", 25.4, ref=16)
)
#: Context #10 in millimetres, the inch context #15, a solid #40, a placement #60.
TWO_CONTEXTS = (
    context("#11", "#12")
    + si_length(".MILLI.")
    + INCH_CONTEXT
    + "#40 = MANIFOLD_SOLID_BREP('',#41);\n#60 = AXIS2_PLACEMENT_3D('',#61,$,$);\n"
)


def rep(ref: int, kind: str, items: str, of: str) -> str:
    return f"#{ref} = {kind}('',({items}),{of});\n"


def test_a_context_that_nothing_uses_does_not_make_the_unit_unclear() -> None:
    # A product's name that reads like a reference names nothing.
    text = step(
        TWO_CONTEXTS
        + "#1 = PRODUCT('part #15','',$,(#2));\n"
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40,#60", "#10")
    )
    detection = detect_length_unit(text)
    assert detection.unit is not None and detection.unit.symbol == "mm"
    assert detection.problem is None
    assert detection.reading_factor == 0.001


def test_the_bodies_unit_decides_beside_a_placement_in_another() -> None:
    """A top representation in inches holding only a placement, the body's in millimetres:
    OpenCASCADE reads the body in millimetres (checked on the block below)."""
    text = step(
        TWO_CONTEXTS
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40,#60", "#10")
        + rep(70, "SHAPE_REPRESENTATION", "#60", "#15")
    )
    detection = detect_length_unit(text)
    assert detection.unit is not None and detection.unit.symbol == "mm"
    assert detection.problem is None


def test_a_body_in_inches_is_read_in_inches_beside_a_placement_in_millimetres() -> None:
    text = step(
        TWO_CONTEXTS
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40,#60", "#15")
        + rep(70, "SHAPE_REPRESENTATION", "#60", "#10")
    )
    detection = detect_length_unit(text)
    assert detection.unit is not None and detection.unit.symbol == "in"
    assert detection.reading_factor == pytest.approx(IN, rel=1e-12)


def test_without_a_body_the_unit_of_the_context_in_use_decides() -> None:
    text = step(TWO_CONTEXTS + rep(70, "SHAPE_REPRESENTATION", "#60", "#15"))
    detection = detect_length_unit(text)
    assert detection.unit is not None and detection.unit.symbol == "in"


def test_bodies_in_two_units_are_refused() -> None:
    """A file whose bodies are written in two units (an assembly of parts drawn in each) is still
    refused: it has no one unit to confirm."""
    text = step(
        TWO_CONTEXTS
        + "#41 = BREP_WITH_VOIDS('',#42,(#43));\n"
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40,#60", "#10")
        + rep(51, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#41,#60", "#15")
    )
    detection = detect_length_unit(text)
    assert detection.unit is None
    assert detection.reading_factor is None
    assert detection.problem is not None
    assert detection.problem.startswith("Its bodies are written in more than one length unit")


def test_contexts_that_agree_are_read_as_before() -> None:
    text = step(
        context("#11", "#12")
        + si_length(".MILLI.")
        + "#15 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#11,#12)) "
        "REPRESENTATION_CONTEXT('b','3D') );\n"
        + "#40 = MANIFOLD_SOLID_BREP('',#41);\n"
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40", "#15")
    )
    detection = detect_length_unit(text)
    assert detection.unit is not None and detection.unit.symbol == "mm"
    assert [u.symbol for u in detection.found] == ["mm"]


# ---- the same on a model OpenCASCADE reads -----------------------------------------------------


@pytest.fixture(scope="module")
def block(tmp_path_factory: pytest.TempPathFactory) -> str:
    return block_with_hole(tmp_path_factory.mktemp("models") / "block.step").read_text()


_END = "ENDSEC;\nEND-ISO-10303-21;"


def with_inch_context(text: str, how: str) -> str:
    """The millimetre block with a context in inches: ``unused``; ``top``, a top representation in
    inches holding the placement, the body's still in millimetres; ``body``, the body's
    representation in inches under a top one in millimetres."""
    last = max(int(n) for n in re.findall(r"^#(\d+)\s*=", text, re.M))
    a = last + 1
    inch = (
        f"#{a} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#{a + 1});\n"
        f"#{a + 1} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
        f"#{a + 2} = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n"
        f"#{a + 3} = ( CONVERSION_BASED_UNIT('INCH',#{a}) LENGTH_UNIT() NAMED_UNIT(#{a + 2}) );\n"
        f"#{a + 4} = ( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );\n"
        f"#{a + 5} = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) "
        f"GLOBAL_UNIT_ASSIGNED_CONTEXT((#{a + 3},#{a + 4})) REPRESENTATION_CONTEXT('in','3D') );\n"
    )
    found = re.search(
        r"#10 = ADVANCED_BREP_SHAPE_REPRESENTATION\('',\((#\d+),(#\d+)\),(#\d+)\);", text
    )
    assert found is not None
    axis, _solid, mm = found.groups()
    sdr = "#3 = SHAPE_DEFINITION_REPRESENTATION(#4,#10);"
    assert sdr in text
    if how == "unused":
        return text.replace(_END, inch + _END)
    if how == "top":
        top, of = f"#{a + 5}", "#10"
    else:
        assert how == "body"
        text = text.replace(found.group(0), found.group(0).replace(f",{mm});", f",#{a + 5});"))
        top, of = mm, "#10"
    extra = (
        f"#{a + 6} = SHAPE_REPRESENTATION('',({axis}),{top});\n"
        f"#{a + 7} = SHAPE_REPRESENTATION_RELATIONSHIP('','',{of},#{a + 6});\n"
    )
    text = text.replace(sdr, f"#3 = SHAPE_DEFINITION_REPRESENTATION(#4,#{a + 6});")
    return text.replace(_END, inch + extra + _END)


@pytest.mark.parametrize(
    ("how", "symbol", "cubic_mm"),
    [("unused", "mm", BLOCK), ("top", "mm", BLOCK), ("body", "in", BLOCK * 25.4**3)],
)
def test_the_import_reads_the_unit_of_the_bodies_context(
    block: str, tmp_path: Path, how: str, symbol: str, cubic_mm: float
) -> None:
    """The file's two contexts no longer refuse it: the unit detected is the one OpenCASCADE reads
    the body in, so the volume is the block's in that unit."""
    path = tmp_path / f"{how}.step"
    path.write_text(with_inch_context(block, how))
    importing.import_geometry(path, tmp_path / "out", None)
    topology = Topology.model_validate_json((tmp_path / "out" / "topology.json").read_bytes())
    detected = topology.unit.detected_unit
    assert str(getattr(detected, "value", detected)) == symbol
    assert topology.scaling == 1.0
    assert topology.bodies[0].volume == pytest.approx(cubic_mm * 1e-9, rel=1e-6)


def test_a_millimetre_written_as_a_name_imports_in_millimetres(block: str, tmp_path: Path) -> None:
    mm = "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )"
    assert block.count(mm) == 1
    last = max(int(n) for n in re.findall(r"^#(\d+)\s*=", block, re.M))
    a = last + 1
    named = f"( CONVERSION_BASED_UNIT('MILLIMETRE',#{a}) LENGTH_UNIT() NAMED_UNIT(#{a + 2}) )"
    extra = (
        f"#{a} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-03),#{a + 1});\n"
        f"#{a + 1} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) );\n"
        f"#{a + 2} = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n"
    )
    path = tmp_path / "named.step"
    path.write_text(block.replace(mm, named).replace(_END, extra + _END))
    importing.import_geometry(path, tmp_path / "out", None)
    topology = Topology.model_validate_json((tmp_path / "out" / "topology.json").read_bytes())
    detected = topology.unit.detected_unit
    assert str(getattr(detected, "value", detected)) == "mm"
    assert topology.unit.problem is None
    assert topology.bodies[0].volume == pytest.approx(BLOCK * 1e-9, rel=1e-6)


# ---- measures (fault 3: validation properties in square and cubic inches) ---------------------


def measures_text(unit_kind: str, length: str) -> str:
    """An area and a volume measure, each in ``unit_kind`` (DERIVED_UNIT, or AREA_UNIT and
    VOLUME_UNIT) of the length unit entity ``length`` (#80)."""
    area, volume = (
        ("DERIVED_UNIT", "DERIVED_UNIT")
        if unit_kind == "derived"
        else (
            "AREA_UNIT",
            "VOLUME_UNIT",
        )
    )
    return step(
        f"#80 = {length};\n"
        "#81 = DERIVED_UNIT_ELEMENT(#80,2.E0);\n"
        f"#82 = {area}((#81));\n"
        "#83 = MEASURE_REPRESENTATION_ITEM('surface area measure',AREA_MEASURE(\n  2.5E0),#82);\n"
        "#84 = DERIVED_UNIT_ELEMENT(#80,3.E0);\n"
        f"#85 = {volume}((#84));\n"
        "#86 = MEASURE_REPRESENTATION_ITEM('volume measure',VOLUME_MEASURE(1.25E-1),#85);\n"
        + conversion("INCH", 25.4)
    )


@pytest.mark.parametrize("kind", ["derived", "named"])
def test_reads_each_measure_with_its_units_factor(kind: str) -> None:
    inch = measures_text(
        kind, "( CONVERSION_BASED_UNIT('INCH',#20) LENGTH_UNIT() NAMED_UNIT(#22) )"
    )
    (area, volume) = declared_measures(inch)
    assert (area.quantity, area.value, volume.quantity, volume.value) == (
        "area",
        2.5,
        "volume",
        0.125,
    )
    assert [area.si_factor, volume.si_factor] == pytest.approx([IN**2, IN**3], rel=1e-12)
    mm = measures_text(kind, "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )")
    assert [m.si_factor for m in declared_measures(mm)] == pytest.approx([1e-6, 1e-9], rel=1e-12)


def test_a_measure_in_a_unit_that_is_not_of_lengths_has_no_factor() -> None:
    text = step(
        "#80 = ( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );\n"
        "#81 = DERIVED_UNIT_ELEMENT(#80,3.E0);\n#85 = VOLUME_UNIT((#81));\n"
        "#86 = MEASURE_REPRESENTATION_ITEM('volume measure',VOLUME_MEASURE(1.),#85);\n"
    )
    assert declared_measures(text) == [Measure("volume", 1.0, None)]


def test_a_measure_whose_powers_are_not_its_quantitys_has_no_factor() -> None:
    text = step(
        "#80 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
        "#81 = DERIVED_UNIT_ELEMENT(#80,2.E0);\n#85 = VOLUME_UNIT((#81));\n"
        "#86 = MEASURE_REPRESENTATION_ITEM('volume measure',VOLUME_MEASURE(1.),#85);\n"
    )
    assert declared_measures(text) == [Measure("volume", 1.0, None)]


def test_a_value_taken_over_as_written_is_converted() -> None:
    declared = [("part", "volume", 0.125, None, None), ("part", "area", 2.5, None, None)]
    measures = [Measure("volume", 0.125, IN**3), Measure("area", 2.5, IN**2)]
    (volume, area) = kernel_facts.as_written(declared, measures)
    assert volume[2] == pytest.approx(0.125 * 25.4**3, rel=1e-12)
    assert area[2] == pytest.approx(2.5 * 25.4**2, rel=1e-12)


def test_a_value_the_reader_converted_is_kept() -> None:
    """A DERIVED_UNIT in inches: OpenCASCADE gave cubic millimetres, which no measure equals."""
    declared = [("part", "volume", 0.125 * 25.4**3, None, None)]
    assert kernel_facts.as_written(declared, [Measure("volume", 0.125, IN**3)]) == declared


def test_a_value_in_millimetres_is_unchanged() -> None:
    declared = [("part", "volume", 6000.0, None, None)]
    (volume,) = kernel_facts.as_written(declared, [Measure("volume", 6000.0, 1e-9)])
    assert volume[2] == pytest.approx(6000.0, rel=1e-12)


def test_a_value_whose_unit_cannot_be_told_is_not_compared() -> None:
    declared = [("a", "area", 2.5, None, None), ("a", "centroid", (1.0, 2.0, 3.0), None, None)]
    two_units = [Measure("area", 2.5, IN**2), Measure("area", 2.5, 1e-6)]
    assert kernel_facts.as_written(declared, two_units) == declared[1:]
    unknown = [Measure("area", 2.5, IN**2), Measure("area", 2.5, None)]
    assert kernel_facts.as_written(declared, unknown) == declared[1:]
    assert kernel_facts.as_written(declared, [Measure("area", 2.5, None)]) == declared


# ---- the check report on a file that declares them in inches -----------------------------------


_MEASURE = re.compile(r"((AREA|VOLUME)_MEASURE\(\s*)([-+0-9.E]+)(\s*\),(#\d+)\);)")


def in_inches(text: str, derived: bool) -> str:
    """The box's declared area and volume written again in square and cubic inches: each in a
    DERIVED_UNIT (which OpenCASCADE converts), or in an AREA_UNIT and a VOLUME_UNIT (which it
    takes over as written, as two of the NIST files declare them)."""
    last = max(int(n) for n in re.findall(r"^#(\d+)\s*=", text, re.M))
    inch = last + 1
    unit = (
        f"#{inch} = ( CONVERSION_BASED_UNIT('INCH',#{inch + 1}) LENGTH_UNIT() "
        f"NAMED_UNIT(#{inch + 3}) );\n"
        f"#{inch + 1} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#{inch + 2});\n"
        f"#{inch + 2} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
        f"#{inch + 3} = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n"
    )
    text = text.replace(_END, unit + _END)
    for found in list(_MEASURE.finditer(text)):
        quantity, unit = found.group(2), found.group(5)
        power = 2 if quantity == "AREA" else 3
        value = float(found.group(3)) / 25.4**power
        text = text.replace(found.group(0), f"{found.group(1)}{value!r}{found.group(4)}")
        listing = re.search(rf"^{unit} = DERIVED_UNIT\(\((#\d+)\)\);", text, re.M)
        assert listing is not None
        if not derived:
            kind = f"{quantity}_UNIT"
            text = text.replace(listing.group(0), f"{unit} = {kind}(({listing.group(1)}));")
        element = re.search(rf"^{listing.group(1)} = DERIVED_UNIT_ELEMENT\((#\d+),", text, re.M)
        assert element is not None
        text = text.replace(
            element.group(0), element.group(0).replace(element.group(1), f"#{inch}")
        )
    return text


@pytest.mark.parametrize("derived", [True, False])
def test_validation_properties_in_inches_agree_with_the_millimetre_model(
    tmp_path: Path, derived: bool
) -> None:
    """Before M20.48 the box's square and cubic inches, written in an AREA_UNIT and a VOLUME_UNIT,
    were compared as square and cubic millimetres: 645 and 16,386 times off."""
    path = validation_box(tmp_path / "box.step", 6000.0)
    inch = tmp_path / "inch.step"
    inch.write_text(in_inches(path.read_text(), derived))
    assert len(declared_measures(inch.read_text())) == 2
    facts = kernel_facts.read(inch, 0.001)
    assert facts.validation_compared == 3
    assert facts.validation == ()


# ---- second read (M20.48): a unit is trusted only as OpenCASCADE reads it ----------------------


def test_a_name_whose_factor_is_not_read_from_an_si_unit_is_not_trusted() -> None:
    """OpenCASCADE reads a conversion-based unit's factor only from an SI unit; an inch defined by
    a named millimetre it reads in its default unit (the engine's millimetre, Gmsh's metre)."""
    nested = step(
        context("#11", "#12")
        + "#11 = ( CONVERSION_BASED_UNIT('INCH',#30) LENGTH_UNIT() NAMED_UNIT(#22) );\n"
        "#30 = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#31);\n"
        + conversion("MILLIMETRE", 0.001, "$", ref=31)
    )
    detection = detect_length_unit(nested)
    assert detection.unit is None and detection.reading_factor is None
    assert detection.problem is not None and "cannot read" in detection.problem
    # A millimetre of 25,400 micrometres (an inch under the millimetre's name): the table has no
    # micrometre, so the factor is not read and the name is not trusted.
    micro = step(context("#11", "#12") + conversion("MILLIMETRE", 25400.0, ".MICRO."))
    detection = detect_length_unit(micro)
    assert detection.unit is None and detection.reading_factor is None


def test_a_named_unit_of_another_factor_beside_the_si_one_is_two_units() -> None:
    """A context in an SI millimetre, unused and first in the file, beside the body's 'MILLIMETRE'
    of 25.4 mm: the body's unit decides, and it is not the table's millimetre."""
    text = step(
        "#5 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#6,#12)) "
        "REPRESENTATION_CONTEXT('si','3D') );\n"
        + si_length(".MILLI.", ref=6)
        + context("#11", "#12")
        + conversion("MILLIMETRE", 25.4)
        + "#40 = MANIFOLD_SOLID_BREP('',#41);\n"
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40", "#10")
    )
    detection = detect_length_unit(text)
    assert detection.unit is None
    assert detection.problem is not None and "units table" in detection.problem
    assert detection.reading_factor == pytest.approx(IN, rel=1e-12)


@pytest.mark.parametrize(
    "unitless",
    [
        "( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#12)) "
        "REPRESENTATION_CONTEXT('no length','3D') )",
        "( GEOMETRIC_REPRESENTATION_CONTEXT(3) REPRESENTATION_CONTEXT('no units','3D') )",
    ],
)
def test_a_body_in_a_context_of_no_length_unit_is_not_given_anothers(unitless: str) -> None:
    """OpenCASCADE reads such a body in a unit of its own (the engine's millimetre, Gmsh's metre),
    so a top representation in inches does not tell its unit: refused as before, and since M20.49
    (ADR-290) by the import in words that say so."""
    text = step(
        TWO_CONTEXTS
        + f"#30 = {unitless};\n"
        + rep(50, "ADVANCED_BREP_SHAPE_REPRESENTATION", "#40,#60", "#30")
        + rep(70, "SHAPE_REPRESENTATION", "#60", "#15")
    )
    detection = detect_length_unit(text)
    assert detection.unit is None and detection.reading_factor is None
    assert detection.problem is not None
    assert detection.problem.startswith("The file declares more than one length unit")
    assert (bodies_without_unit(text) or "").startswith(
        "Its bodies are written in a context that declares no length unit; the units the file "
        "declares elsewhere ("
    )


def test_the_measures_units_are_found_once_in_a_large_file() -> None:
    """Every measure names the same few unit entities, written at the end of a large file."""
    import time

    units = (
        "#80 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n"
        "#81 = DERIVED_UNIT_ELEMENT(#80,3.E0);\n#85 = DERIVED_UNIT((#81));\n"
    )
    filler = "".join(f"#{1000 + i} = CARTESIAN_POINT('',(1.25,2.5,#80));\n" for i in range(100_000))
    items = "".join(
        f"#{900_000 + i} = MEASURE_REPRESENTATION_ITEM('v',VOLUME_MEASURE({i}.),#85);\n"
        for i in range(500)
    )
    text = step(filler + items + units)
    start = time.perf_counter()
    found = declared_measures(text)
    assert time.perf_counter() - start < 5.0
    assert len(found) == 500
    assert [m.si_factor for m in found] == pytest.approx([1e-9] * 500, rel=1e-12)


def test_a_lying_millimetre_imports_at_its_factor_and_asks_for_a_unit(
    block: str, tmp_path: Path
) -> None:
    """The block's body in a 'MILLIMETRE' of 25.4 mm beside an unused SI millimetre: OpenCASCADE
    reads it at 25.4 mm, and the import asks for the unit with that reading factor."""
    mm = "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )"
    last = max(int(n) for n in re.findall(r"^#(\d+)\s*=", block, re.M))
    a = last + 1
    named = f"( CONVERSION_BASED_UNIT('MILLIMETRE',#{a}) LENGTH_UNIT() NAMED_UNIT(#{a + 2}) )"
    extra = (
        f"#{a} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#{a + 1});\n"
        f"#{a + 1} = {mm};\n"
        f"#{a + 2} = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n"
    )
    unused = (
        f"#{a + 3} = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) "
        f"GLOBAL_UNIT_ASSIGNED_CONTEXT((#{a + 4})) REPRESENTATION_CONTEXT('si','3D') );\n"
        f"#{a + 4} = {mm};\n"
    )
    text = block.replace(mm, named, 1).replace("DATA;\n", "DATA;\n" + unused, 1)
    path = tmp_path / "lying.step"
    path.write_text(text.replace(_END, extra + _END))
    importing.import_geometry(path, tmp_path / "out", None)
    topology = Topology.model_validate_json((tmp_path / "out" / "topology.json").read_bytes())
    assert topology.unit.detected_unit is None
    assert topology.unit.problem is not None and "units table" in topology.unit.problem
    assert topology.unit.reading_factor == pytest.approx(IN, rel=1e-12)
    assert topology.bodies[0].volume == pytest.approx(BLOCK * 25.4**3 * 1e-9, rel=1e-6)
