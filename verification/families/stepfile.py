# SPDX-License-Identifier: AGPL-3.0-or-later
"""The text of a generated STEP file: a header that does not depend on the clock, and the length
unit written each way exporters write it.

OpenCASCADE writes the coordinates as they were built and one length unit entity,
``( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )``. A part "in inches" is built with
its numbers in inches and that entity is written again as an inch, as the corpus does (D02).
Factors come from the units table (packages/spec/units.json), never from here.
"""

import json
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

UNITS_TABLE = Path(__file__).resolve().parents[2] / "packages" / "spec" / "units.json"
FIXED_STAMP = "2000-01-01T00:00:00"

_STAMP = re.compile(r"(FILE_NAME\('[^']*',')[^']*'")
_PRODUCT = re.compile(r"PRODUCT\('[^']*',\s*'[^']*'")
_OCCURRENCE = re.compile(r"NEXT_ASSEMBLY_USAGE_OCCURRENCE\('[^']*'")
_LENGTH_UNIT = re.compile(
    r"#(\d+) = \( LENGTH_UNIT\(\) NAMED_UNIT\(\*\) SI_UNIT\(\.MILLI\.,\.METRE\.\) \);"
)
_END = "ENDSEC;\nEND-ISO-10303-21;"
#: A conversion-based unit's dimensions: a length.
_LENGTH_DIMENSIONS = "DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.)"


@cache
def factor(unit: str) -> float:
    """Metres per ``unit``, from the units table."""
    table = json.loads(UNITS_TABLE.read_text(encoding="utf-8"))
    return float(table["kinds"]["length"]["units"][unit]["factor"])


def real(value: float) -> str:
    """A STEP real: twelve figures, always with its decimal point."""
    text = f"{value:.12g}"
    if "e" in text:
        mantissa, exponent = text.split("e")
        mantissa += "" if "." in mantissa else "."
        return f"{mantissa}E{int(exponent)}"
    return text if "." in text else text + "."


@dataclass(frozen=True)
class UnitLine:
    """One way of writing the file's length unit.

    ``unit`` is the units table's symbol of the unit the coordinates are in, None when the form
    is one the import must refuse as a unit it cannot read. ``si`` is the SI_UNIT entity, with
    ``{prefix}`` for a unit written as a prefix of the metre; ``named`` and ``base`` make it a
    unit by conversion instead: the name in quotes, and the unit its factor is written in.
    """

    unit: str | None
    si: str = "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT({prefix},.METRE.) )"
    prefix: str = ""
    named: str = ""
    base: str = "mm"
    about: str = ""

    def entities(self, ref: int, free: int) -> tuple[str, list[str]]:
        """The length unit entity ``#ref`` and the entities it adds from ``#free`` on."""
        if not self.named:
            return self.si.format(prefix=self.prefix), []
        assert self.unit is not None
        measure = real(factor(self.unit) / factor(self.base))
        return (
            f"( CONVERSION_BASED_UNIT('{self.named}',#{free}) LENGTH_UNIT() "
            f"NAMED_UNIT(#{free + 2}) )",
            [
                f"#{free} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE({measure}),#{free + 1});",
                f"#{free + 1} = ( LENGTH_UNIT() NAMED_UNIT(*) "
                f"SI_UNIT({_PREFIX[self.base]},.METRE.) );",
                f"#{free + 2} = {_LENGTH_DIMENSIONS};",
            ],
        )


_PREFIX = {"m": "$", "cm": ".CENTI.", "mm": ".MILLI."}

#: Every way a family writes a length unit. The first five are the units the import reads, each
#: in the form met most often; the others are the same units as other exporters write them.
UNIT_LINES: dict[str, UnitLine] = {
    "mm": UnitLine("mm", prefix=".MILLI.", about="as OpenCASCADE writes it"),
    "m": UnitLine("m", prefix="$", about="the metre, its prefix written as $"),
    "cm": UnitLine("cm", prefix=".CENTI."),
    "in": UnitLine("in", named="INCH", about="a unit by conversion, 25.4 mm"),
    "ft": UnitLine("ft", named="FOOT", about="a unit by conversion, 304.8 mm"),
    "mm-spaced": UnitLine(
        "mm",
        si="( LENGTH_UNIT ( ) NAMED_UNIT ( * ) SI_UNIT ( {prefix}, .METRE. ) )",
        prefix=".MILLI.",
        about="a space before every bracket and after the comma",
    ),
    "mm-compact": UnitLine(
        "mm",
        si="(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT({prefix},.METRE.))",
        prefix=".MILLI.",
        about="no space at all",
    ),
    "mm-lines": UnitLine(
        "mm",
        si="(\n  LENGTH_UNIT()\n  NAMED_UNIT(*)\n  SI_UNIT({prefix},\n    .METRE.)\n)",
        prefix=".MILLI.",
        about="one line for each part of the entity",
    ),
    "m-spaced": UnitLine(
        "m",
        si="( LENGTH_UNIT ( ) NAMED_UNIT ( * ) SI_UNIT ( {prefix}, .METRE. ) )",
        prefix="$",
        about="the metre with spaces",
    ),
    "inch-lower-case": UnitLine("in", named="inch", about="the name in lower case"),
    "inch-plural": UnitLine("in", named="INCHES"),
    "inch-by-the-metre": UnitLine("in", named="INCH", base="m", about="0.0254 of a metre"),
    "foot-lower-case": UnitLine("ft", named="foot", base="m", about="0.3048 of a metre"),
    "mm-by-conversion": UnitLine(
        "mm", named="MILLIMETRE", base="m", about="the millimetre as a unit by conversion"
    ),
    "micrometre": UnitLine(
        None, prefix=".MICRO.", about="a prefix the units table has no unit for: refused"
    ),
}


def normalise(text: str, name: str, unit_line: str) -> str:
    """The file as it is kept: a fixed time stamp, the part's id as the product's name (the
    writer numbers its products, so the name would depend on what was written before), and the
    length unit written as ``unit_line`` says.

    A file of several bodies is an assembly: a product for the whole and one for each body, each
    with a length unit entity of its own. The whole keeps the part's id, the bodies take it with
    their place (``<id>-1``, ``<id>-2``), each body's use in the whole is numbered from 1 (the
    writer numbers them on from the files before), and every length unit entity is written the
    same way.
    """
    text, stamps = _STAMP.subn(r"\g<1>" + FIXED_STAMP + "'", text, count=1)
    place = iter(range(10**6))

    def named(_: re.Match[str]) -> str:
        n = next(place)
        product = name if n == 0 else f"{name}-{n}"
        return f"PRODUCT('{product}','{product}'"

    text, products = _PRODUCT.subn(named, text)
    use = iter(range(1, 10**6))
    text = _OCCURRENCE.sub(lambda _: f"NEXT_ASSEMBLY_USAGE_OCCURRENCE('{next(use)}'", text)
    if stamps != 1 or products < 1:
        raise RuntimeError(f"{name}: the STEP header or product was not found")
    form = UNIT_LINES[unit_line]
    found = _LENGTH_UNIT.findall(text)
    if not found or len(found) not in (1, products):
        raise RuntimeError(
            f"{name}: {len(found)} length unit entities for {products} products, expected one each"
        )
    free = max(int(n) for n in re.findall(r"^#(\d+) =", text, re.M)) + 1
    added: list[str] = []
    entities = {}
    for ref in found:
        entities[ref], more = form.entities(int(ref), free + len(added))
        added += more
    text = _LENGTH_UNIT.sub(lambda m: f"#{m.group(1)} = {entities[m.group(1)]};", text)
    if added:
        if _END not in text:
            raise RuntimeError(f"{name}: the end of the DATA section was not found")
        text = text.replace(_END, "\n".join(added) + "\n" + _END)
    return text
