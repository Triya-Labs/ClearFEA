# SPDX-License-Identifier: AGPL-3.0-or-later
"""Read the length unit a STEP file declares (ISO 10303-21 text, AP203/AP214/AP242).

Gmsh converts STEP coordinates to the unit set in ``Geometry.OCCTargetUnit`` but does not
report the unit the file declared, so the import job reads it here (ADR-023). Only the unit's
name is taken from the file; factors come from packages/spec/units.json, except that a
conversion-based unit (inch, foot) carries its own factor, which is cross-checked against the
table.

The detection also says how OpenCASCADE itself reads the file's coordinates (the reading
factor, metres per file coordinate), so a unit the user chooses can be applied by re-importing
with ``Geometry.OCCScaling`` (ADR-024). Where that cannot be known, the factor is None and the
file cannot be used.

Names (M20.48, ADR-287): a conversion-based unit is known by the names exporters give the units
of the table, the millimetre, centimetre and metre among them ('MILLIMETRE', 'MM', 'METER'),
in any case; its factor in the file is still held to the table's.

Contexts (M20.48, ADR-287): OpenCASCADE reads each representation's items in the length unit of
that representation's own context, so where the file's contexts declare different units, the
unit read is that of the contexts the bodies' representations use (`_units_that_matter`); a
context no body uses (one that nothing names, or one of a representation holding only a
placement) does not make the file's unit unclear. A file whose contexts all declare one unit is
read exactly as before.

Measures (M20.48, ADR-287): `declared_measures` reads the area and volume measures a file
declares as validation properties with the unit each is written in, so that a value OpenCASCADE
takes over without converting it (one written in an AREA_UNIT or VOLUME_UNIT of the inch, which
its reader of validation properties does not convert) is compared in the model's unit.
"""

import math
import re
from dataclasses import dataclass
from typing import Protocol

from clearfea_worker.units import UnitError, to_si

#: SI prefixes on METRE that the units table defines a symbol for. Others are reported as
#: unsupported rather than guessed.
_SI_PREFIX_SYMBOL = {None: "m", "CENTI": "cm", "MILLI": "mm"}
#: Names CAD systems write in CONVERSION_BASED_UNIT for a length, upper case, by the symbol of
#: the units table they name (M20.48, ADR-287: six of the NIST files write 'MILLIMETRE').
_NAMES: dict[str, tuple[str, ...]] = {
    "m": ("METRE", "METRES", "METER", "METERS", "M"),
    "cm": ("CENTIMETRE", "CENTIMETRES", "CENTIMETER", "CENTIMETERS", "CM"),
    "mm": ("MILLIMETRE", "MILLIMETRES", "MILLIMETER", "MILLIMETERS", "MM"),
    "in": ("INCH", "INCHES", "IN"),
    "ft": ("FOOT", "FEET", "FT"),
}
_NAMED_SYMBOL = {name: symbol for symbol, names in _NAMES.items() for name in names}
#: The representation items that are a file's bodies, whose context's unit OpenCASCADE reads
#: them in (`_units_that_matter`): solids and surface models.
_BODY_ITEMS = frozenset(
    {
        "MANIFOLD_SOLID_BREP",
        "BREP_WITH_VOIDS",
        "FACETED_BREP",
        "SHELL_BASED_SURFACE_MODEL",
        "FACE_BASED_SURFACE_MODEL",
    }
)
_CONTEXT_UNITS = re.compile(r"GLOBAL_UNIT_ASSIGNED_CONTEXT\s*\(\s*\(([^)]*)\)\s*\)")
_KIND = re.compile(r"\s*\(?\s*([A-Za-z_][A-Za-z0-9_]*)")
#: A representation context (a body's representation names one), but not a curve's parameter space.
_A_CONTEXT = re.compile(r"(?<![A-Za-z0-9_])(?:GEOMETRIC_)?REPRESENTATION_CONTEXT\s*\(")
_STRING = re.compile(r"'(?:[^']|'')*'")
#: OpenCASCADE takes the coordinates of a file that declares no length unit as already being
#: in its target unit, which the import job sets to metres (checked by experiment with
#: Gmsh 4.15.2 and OpenCASCADE 7.8.1, ADR-024; tests/test_geometry_import.py keeps it true).
NO_UNIT_READING_FACTOR = 1.0


@dataclass(frozen=True)
class LengthUnit:
    symbol: str | None  # a key of the length kind in units.json, or None when unsupported
    declared: str  # what the file says, for the user and the log
    factor_in_file: float | None = None  # metres per unit, when the file states a factor


@dataclass(frozen=True)
class Detection:
    unit: LengthUnit | None  # None when the file declares no unit or several different ones
    found: tuple[LengthUnit, ...]
    problem: str | None = None
    #: Metres per file coordinate as OpenCASCADE reads the file; None when that is unknown.
    reading_factor: float | None = None

    @property
    def declared(self) -> str | None:
        """The declared unit as written, or a list when the file declares several."""
        if not self.found:
            return None
        return ", ".join(u.declared for u in self.found)


class StepFormatError(ValueError):
    """The text is not an ISO 10303-21 (STEP) file."""


def _instances(text: str) -> dict[int, str]:
    """Map each entity id in the DATA section to its right-hand side, with strings kept."""
    start = text.find("DATA;")
    if not text.lstrip("\ufeff \t\r\n").startswith("ISO-10303-21") or start < 0:
        raise StepFormatError("Not a STEP file: no ISO-10303-21 header and DATA section.")
    body = text[start + len("DATA;") :]
    out: dict[int, str] = {}
    buf: list[str] = []
    in_string = False
    i = 0
    while i < len(body):
        ch = body[i]
        if in_string:
            buf.append(ch)
            if ch == "'":
                if i + 1 < len(body) and body[i + 1] == "'":
                    buf.append("'")
                    i += 1
                else:
                    in_string = False
        elif ch == "'":
            in_string = True
            buf.append(ch)
        elif ch == "/" and body.startswith("/*", i):
            end = body.find("*/", i + 2)
            i = len(body) if end < 0 else end + 2
            continue
        elif ch == ";":
            stmt = "".join(buf).strip()
            buf = []
            if stmt == "ENDSEC":
                break
            m = re.match(r"#(\d+)\s*=\s*(.*)\Z", stmt, re.S)
            if m:
                out[int(m.group(1))] = re.sub(r"\s+", " ", m.group(2))
        else:
            buf.append(ch)
        i += 1
    return out


def _refs(s: str) -> list[int]:
    return [int(n) for n in re.findall(r"#(\d+)", s)]


def _named(rhs: str) -> list[int]:
    """The entities ``rhs`` names, outside its strings ('Context #1' names none)."""
    return _refs(_STRING.sub("''", rhs))


def _length_unit(ref: int, inst: "_Entities", depth: int = 0) -> LengthUnit | None:
    """The length unit entity at ``ref``, or None if the entity is not a length unit. ``inst``
    is the file's entities (`_instances`), or a `_Lookup` of them."""
    rhs = inst.get(ref, "")
    if "LENGTH_UNIT" not in rhs or depth > 4:
        return None
    si = re.search(r"SI_UNIT\s*\(\s*(\$|\.(\w+)\.)\s*,\s*\.METRE\.\s*\)", rhs)
    if si:
        prefix = si.group(2)
        declared = f"SI_UNIT({si.group(1)},.METRE.)"
        return LengthUnit(_SI_PREFIX_SYMBOL.get(prefix), declared)
    conv = re.search(r"CONVERSION_BASED_UNIT\s*\(\s*'([^']*)'\s*,\s*#(\d+)\s*\)", rhs)
    if conv:
        name = conv.group(1)
        factor = None
        measure = inst.get(int(conv.group(2)), "")
        m = re.search(r"LENGTH_MEASURE\s*\(\s*([-+0-9.Ee]+)\s*\)\s*,\s*#(\d+)", measure)
        if m:
            base = _length_unit(int(m.group(2)), inst, depth + 1)
            # OpenCASCADE reads a conversion-based unit's factor only from an SI unit (its
            # STEPConstruct_UnitContext::ComputeFactors gives up on any other, and the context's
            # length is then read in its default unit): a unit defined by another named unit has
            # no factor here either.
            if base and base.symbol and base.declared.startswith("SI_UNIT("):
                factor = to_si(float(m.group(1)), base.symbol, "length")
        # A name is trusted only with the factor that OpenCASCADE applies read and held to the
        # table's (`detect_length_unit`); one whose factor cannot be read is not supported.
        symbol = _NAMED_SYMBOL.get(name.strip().upper()) if factor is not None else None
        return LengthUnit(symbol, f"'{name}'", factor)
    # A length unit written in a form this reader does not know. Report it rather than
    # treating the file as if it declared no unit.
    return LengthUnit(None, rhs[:120])


def _distinct(units: list[LengthUnit]) -> list[LengthUnit]:
    out: list[LengthUnit] = []
    for unit in units:
        if unit not in out:
            out.append(unit)
    return out


def _metres(unit: LengthUnit) -> float | None:
    """Metres per unit as OpenCASCADE reads it: the file's factor where it states one."""
    if unit.factor_in_file is not None:
        return unit.factor_in_file
    return to_si(1.0, unit.symbol, "length") if unit.symbol else None


def _same(a: LengthUnit, b: LengthUnit) -> bool:
    if (a.symbol or a.declared) != (b.symbol or b.declared):
        return False
    ma, mb = _metres(a), _metres(b)
    if ma is None or mb is None:
        return ma is None and mb is None
    return math.isclose(ma, mb, rel_tol=1e-9)


def _disagree(units: list[LengthUnit]) -> bool:
    """Whether the units differ by name or by the factor OpenCASCADE reads them at (a
    'MILLIMETRE' of 25.4 mm beside an SI millimetre is two units)."""
    return any(not _same(units[0], u) for u in units[1:])


def _units_that_matter(
    inst: dict[int, str], contexts: dict[int, list[LengthUnit]]
) -> tuple[list[LengthUnit], bool]:
    """The length units of the contexts that decide how OpenCASCADE reads the file's bodies, and
    whether they are the bodies' own: the contexts of the representations that hold a body
    (`_BODY_ITEMS`); where no such representation names a context with a length unit, the
    contexts any entity names. Empty where no entity names any of them.

    OpenCASCADE reads each representation's items in its own context's unit (checked with
    OpenCASCADE 8.0.1 on a block written for it, ADR-287: a body in a representation in
    millimetres is read in millimetres beside an unused context in inches, and beside a top
    representation in inches that holds only a placement; the same body's representation put in
    inches is read in inches)."""
    bodies = {ref for ref, rhs in inst.items() if (m := _KIND.match(rhs)) and m[1] in _BODY_ITEMS}
    # Contexts that declare no length unit: OpenCASCADE reads what a representation in one holds
    # in a unit of its own choosing (the engine's in millimetres, Gmsh's in metres), so no other
    # context tells the unit of what such a representation holds.
    unitless = {
        ref
        for ref, rhs in inst.items()
        if ref not in contexts
        and _A_CONTEXT.search(_STRING.sub("''", rhs))
        and "PARAMETRIC_REPRESENTATION_CONTEXT" not in rhs
    }
    named: list[int] = []
    of_bodies: list[int] = []
    blind = body_blind = False
    for ref, rhs in inst.items():
        if ref in contexts or ref in unitless:
            continue
        refs = _named(rhs)
        used = [r for r in refs if r in contexts]
        in_unitless = any(r in unitless for r in refs)
        if not used and not in_unitless:
            continue
        named += used
        blind |= in_unitless
        if any(r in bodies for r in refs):
            of_bodies += used
            body_blind |= in_unitless
    if body_blind or (not of_bodies and blind):
        return [], False
    for chosen, own in ((of_bodies, True), (named, False)):
        if chosen:
            order = sorted(set(chosen))
            return _distinct([u for c in order for u in contexts[c]]), own
    return [], False


def detect_length_unit(text: str) -> Detection:
    """Return the length unit declared by the file's geometric contexts."""
    inst = _instances(text)
    contexts: dict[int, list[LengthUnit]] = {}
    for ref, rhs in inst.items():
        m = _CONTEXT_UNITS.search(rhs)
        if not m:
            continue
        units = [u for r in _refs(m.group(1)) if (u := _length_unit(r, inst)) is not None]
        if units:
            contexts[ref] = units
    found = _distinct([u for units in contexts.values() for u in units])
    if not found:
        return Detection(
            None, (), "The file does not declare a length unit.", NO_UNIT_READING_FACTOR
        )
    bodies = False
    if _disagree(found):
        matter, bodies = _units_that_matter(inst, contexts)
        if matter:
            found = matter
    if _disagree(found):
        names = ", ".join(u.declared for u in found)
        where = "Its bodies are written in" if bodies else "The file declares"
        return Detection(None, tuple(found), f"{where} more than one length unit: {names}.")
    unit = found[0]
    if unit.symbol is None:
        # OpenCASCADE applies a conversion-based unit's own factor, so a unit the user
        # chooses can still be applied; an unknown SI prefix cannot, because the units
        # table has no factor for it, and neither can a factor this reader cannot read.
        known = unit.declared.strip("'").strip().upper() in _NAMED_SYMBOL
        why = "is defined by a factor ClearFEA cannot read" if known else "is not supported"
        return Detection(
            None,
            tuple(found),
            f"The file's length unit {unit.declared} {why}.",
            unit.factor_in_file,
        )
    try:
        table = to_si(1.0, unit.symbol, "length")
    except UnitError as err:
        return Detection(None, tuple(found), str(err))
    if unit.factor_in_file is not None:
        if abs(unit.factor_in_file - table) > 1e-9 * table:
            return Detection(
                None,
                tuple(found),
                f"The file defines {unit.declared} as {unit.factor_in_file} m, "
                f"but the units table says {table} m.",
                unit.factor_in_file,
            )
        return Detection(unit, tuple(found), None, unit.factor_in_file)
    return Detection(unit, tuple(found), None, table)


# ---- area and volume measures (M20.48, ADR-287) ----------------------------------------------

_MEASURE_ITEM = re.compile(
    r"MEASURE_REPRESENTATION_ITEM\s*\(\s*'(?:[^']|'')*'\s*,\s*(AREA|VOLUME)_MEASURE\s*\(\s*"
    r"([-+0-9.EeDd]+)\s*\)\s*,\s*#(\d+)\s*\)"
)
#: A derived unit's list of elements: DERIVED_UNIT, or its subtypes AREA_UNIT and VOLUME_UNIT
#: written as an entity of their own.
_ELEMENTS = re.compile(r"(?:DERIVED_UNIT|AREA_UNIT|VOLUME_UNIT)\s*\(\s*\(([^)]*)\)\s*\)")
_ELEMENT = re.compile(r"DERIVED_UNIT_ELEMENT\s*\(\s*#(\d+)\s*,\s*([-+0-9.EeDd]+)\s*\)")
#: How many lengths an area and a volume are the product of.
POWER = {"area": 2, "volume": 3}


@dataclass(frozen=True)
class Measure:
    """An area or a volume a file declares (a MEASURE_REPRESENTATION_ITEM), as it is written."""

    quantity: str  # "area" or "volume"
    value: float
    #: Square or cubic metres per unit of ``value``, from the lengths its unit is made of; None
    #: when the unit is not one of lengths this reader knows.
    si_factor: float | None


class _Entities(Protocol):
    def get(self, ref: int, default: str = "", /) -> str: ...


class _Lookup:
    """The right-hand side of an entity of ``text`` by its id, found when asked for (a file's
    few unit entities, without reading every entity of a large file)."""

    _DEFINED = re.compile(r"\s*=\s*([^;]*);")

    def __init__(self, text: str) -> None:
        self.text = text
        self.found: dict[int, str | None] = {}

    def get(self, ref: int, default: str = "", /) -> str:
        if ref not in self.found:
            self.found[ref] = self._find(ref)
        rhs = self.found[ref]
        return default if rhs is None else rhs

    def _find(self, ref: int) -> str | None:
        """The entity's right-hand side: the first ``#ref =`` not part of a longer number. A
        search for the text '#ref' (a regular expression that starts with a look-behind tries
        every position of the file, which took 0.7 s a lookup in a file of 21 MB)."""
        key, text = f"#{ref}", self.text
        at = text.find(key)
        while at >= 0:
            end = at + len(key)
            if not (at > 0 and text[at - 1].isdigit()) and not text[end : end + 1].isdigit():
                defined = self._DEFINED.match(text, end)
                if defined:
                    return re.sub(r"\s+", " ", defined.group(1))
            at = text.find(key, end)
        return None


def _real(text: str) -> float:
    return float(text.replace("D", "E").replace("d", "e"))


def _si_factor(ref: int, quantity: str, entities: _Entities) -> float | None:
    """Square or cubic metres per unit of the derived unit ``#ref``: each of its elements a
    length unit to a power, the powers adding up to the quantity's."""
    listed = _ELEMENTS.search(entities.get(ref, ""))
    if listed is None:
        return None
    factor, power = 1.0, 0.0
    for element in _refs(listed.group(1)):
        found = _ELEMENT.search(entities.get(element, ""))
        if found is None:
            return None
        unit = _length_unit(int(found.group(1)), entities)
        if unit is None:
            return None
        metres = to_si(1.0, unit.symbol, "length") if unit.symbol else unit.factor_in_file
        if metres is None:
            return None
        exponent = _real(found.group(2))
        factor *= metres**exponent
        power += exponent
    return factor if power == POWER[quantity] else None


def declared_measures(text: str) -> list[Measure]:
    """Every area and volume measure the STEP text declares, as written, with its unit's factor."""
    entities = _Lookup(text)
    out = []
    for found in _MEASURE_ITEM.finditer(text):
        quantity = found.group(1).lower()
        out.append(
            Measure(
                quantity,
                _real(found.group(2)),
                _si_factor(int(found.group(3)), quantity, entities),
            )
        )
    return out
