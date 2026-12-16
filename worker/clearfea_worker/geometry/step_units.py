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


def _bodies_and_unitless(
    inst: dict[int, str], contexts: dict[int, list[LengthUnit]]
) -> tuple[set[int], set[int]]:
    """The file's body items (`_BODY_ITEMS`), and its 3D representation contexts that declare no
    length unit: OpenCASCADE reads what a representation in one holds in a unit of its own
    choosing (the engine's in millimetres, Gmsh's in metres), so no other context tells the unit
    of what such a representation holds."""
    bodies = {ref for ref, rhs in inst.items() if (m := _KIND.match(rhs)) and m[1] in _BODY_ITEMS}
    unitless = {
        ref
        for ref, rhs in inst.items()
        if ref not in contexts
        and _A_CONTEXT.search(_STRING.sub("''", rhs))
        and "PARAMETRIC_REPRESENTATION_CONTEXT" not in rhs
    }
    return bodies, unitless


def _contexts(inst: dict[int, str]) -> dict[int, list[LengthUnit]]:
    """The file's representation contexts that declare a length unit, with their units."""
    contexts: dict[int, list[LengthUnit]] = {}
    for ref, rhs in inst.items():
        m = _CONTEXT_UNITS.search(rhs)
        if not m:
            continue
        units = [u for r in _refs(m.group(1)) if (u := _length_unit(r, inst)) is not None]
        if units:
            contexts[ref] = units
    return contexts


def _bodies_without_unit(inst: dict[int, str], contexts: dict[int, list[LengthUnit]]) -> bool:
    """Whether a representation that holds a body names a context of no length unit (M20.49,
    ADR-290). Both kernels read such a body in their own unit, whatever unit the file's other
    contexts declare: a block of 100 written so beside a context in inches is read as 100 mm by
    the engine and as 100 m by Gmsh, where the file's unit says 100 inches."""
    bodies, unitless = _bodies_and_unitless(inst, contexts)
    if not unitless:
        return False
    for ref, rhs in inst.items():
        if ref in contexts or ref in unitless:
            continue
        refs = _named(rhs)
        if any(r in unitless for r in refs) and any(r in bodies for r in refs):
            return True
    return False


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
    bodies, unitless = _bodies_and_unitless(inst, contexts)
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
    return _detection(_instances(text))


def read_units(text: str) -> tuple[Detection, str | None]:
    """`detect_length_unit` and `bodies_without_unit` of one reading of the text (an import's:
    a reading of every entity takes seconds in a file of tens of megabytes)."""
    inst = _instances(text)
    return _detection(inst), _without_unit(inst)


def _detection(inst: dict[int, str]) -> Detection:
    contexts = _contexts(inst)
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


def bodies_without_unit(text: str) -> str | None:
    """Why the file's bodies are not read in the unit the file declares, where a body's
    representation names a context that declares no length unit beside one that declares a unit
    (M20.49, ADR-290); None otherwise. Both kernels read such a body in their own unit (the
    engine's millimetre, Gmsh's metre), whatever unit the file's other contexts declare, where
    `detect_length_unit` reads the file in the declared one: a block written so beside a context
    in inches was stored with the inch recorded and the engine's millimetre reading, and Gmsh,
    reading metres, refused every mesh of it. An import refuses such a file
    (`importing._read_unit`); a stored geometry's file is read as its import read it."""
    return _without_unit(_instances(text))


def _without_unit(inst: dict[int, str]) -> str | None:
    contexts = _contexts(inst)
    found = _distinct([u for units in contexts.values() for u in units])
    if not found or not _bodies_without_unit(inst, contexts):
        return None
    names = ", ".join(u.declared for u in found)
    units, apply = ("the unit", "does") if len(found) == 1 else ("the units", "do")
    return (
        "Its bodies are written in a context that declares no length unit; "
        f"{units} the file declares elsewhere ({names}) {apply} not apply to them."
    )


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
    few unit entities, without reading every entity of a large file). Past `SEARCHES` look-ups
    (a file's validation properties, M20.49, one group of several look-ups per part) the file's
    definitions are indexed in one pass, so a look-up no longer reads the file from its start."""

    _DEFINED = re.compile(r"\s*=\s*([^;]*);")
    _START = re.compile(r"#(\d+)\s*=")
    #: Look-ups by search before the definitions are indexed: one search reads the file up to the
    #: definition (0.1 s in 36 MB), one index the whole file once (about 1 s).
    SEARCHES = 16

    def __init__(self, text: str) -> None:
        self.text = text
        self.found: dict[int, str | None] = {}
        self.searches = 0
        self.index: dict[int, int] | None = None

    def get(self, ref: int, default: str = "", /) -> str:
        if ref not in self.found:
            self.found[ref] = self._find(ref)
        rhs = self.found[ref]
        return default if rhs is None else rhs

    def _indexed(self) -> dict[int, int]:
        """Where each ``#id =`` first ends, an id not part of a longer number."""
        if self.index is None:
            text, index = self.text, {}
            for m in self._START.finditer(text):
                at = m.start()
                if at > 0 and text[at - 1].isdigit():
                    continue
                index.setdefault(int(m.group(1)), m.end(1))
            self.index = index
        return self.index

    def _find(self, ref: int) -> str | None:
        """The entity's right-hand side: the first ``#ref =`` not part of a longer number. A
        search for the text '#ref' (a regular expression that starts with a look-behind tries
        every position of the file, which took 0.7 s a lookup in a file of 21 MB)."""
        key, text = f"#{ref}", self.text
        self.searches += 1
        if self.searches > self.SEARCHES:
            end = self._indexed().get(ref)
            defined = None if end is None else self._DEFINED.match(text, end)
            return None if defined is None else re.sub(r"\s+", " ", defined.group(1))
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


# ---- validation properties, item by item (M20.49, ADR-290) -----------------------------------

#: What a geometric validation property's item says of the shape it is declared for, by the name
#: CAx-IF's recommended practices for geometric validation properties give it: the volume of the
#: shape's solids, the area of its faces, the area of its independent (loose) surfaces, the centre
#: of its solids (of its surfaces where it has no solid) and the centre of its loose surfaces.
VOLUME = "volume"
AREA = "area"
SURFACE_AREA = "surface area"
CENTRE = "centre"
SURFACE_CENTRE = "surface centre"
#: Names of items that describe what a model of solids does not hold: the centre and length of a
#: shape's independent curves and points, the corners of its bounding box and its tessellated
#: faces. OpenCASCADE's reader still takes any CARTESIAN_POINT of a validation property as the
#: shape's centroid and any area as its area, the last one written winning, whatever its name.
_ASIDE = ("curve", "independent points", "bounding box", "tessellated", "number of")
_VALIDATION_PDR = re.compile(
    r"PROPERTY_DEFINITION_REPRESENTATION\s*\(\s*#(\d+)\s*,\s*#(\d+)\s*\)", re.IGNORECASE
)
#: A property definition's name, its description (text, which may hold '#', or $) and its target.
_PROPERTY = re.compile(
    r"PROPERTY_DEFINITION\s*\(\s*'((?:[^']|'')*)'\s*,\s*(?:'(?:[^']|'')*'|\$)\s*,\s*#(\d+)\s*\)"
)
_REPRESENTATION = re.compile(r"REPRESENTATION\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^)]*)\)\s*,\s*#(\d+)")
_MEASURE = re.compile(
    r"^\s*MEASURE_REPRESENTATION_ITEM\s*\(\s*'((?:[^']|'')*)'\s*,\s*(AREA|VOLUME)_MEASURE\s*\(\s*"
    r"([-+0-9.EeDd]+)\s*\)\s*,\s*#(\d+)\s*\)\s*$"
)
_POINT = re.compile(
    r"^\s*CARTESIAN_POINT\s*\(\s*'((?:[^']|'')*)'\s*,\s*\(\s*([-+0-9.EeDd]+)\s*,\s*"
    r"([-+0-9.EeDd]+)\s*,\s*([-+0-9.EeDd]+)\s*\)\s*\)\s*$"
)

type Point = tuple[float, float, float]


@dataclass(frozen=True)
class Item:
    """One area, volume or point of a geometric validation property, as the file writes it."""

    #: "area", "volume" or "point": how OpenCASCADE's reader takes it (an AREA_MEASURE or a
    #: VOLUME_MEASURE as the shape's area or volume, any point of three coordinates as its
    #: centroid; `STEPConstruct_ValidationProps::GetPropReal` and `GetPropPnt`).
    kind: str
    #: Its name, in lower case with single spaces.
    name: str
    #: What it says of the shape (`VOLUME` ... `SURFACE_CENTRE`), or None for what a model of
    #: solids does not hold (`_ASIDE`).
    meaning: str | None
    #: The value as written.
    written: float | Point
    #: The value in SI units (square or cubic metres, a point in metres): from the lengths its
    #: unit is made of, for a point from its representation's context; None where that unit is not
    #: one this reader knows, or, for a point, where the context declares no length unit.
    si: float | Point | None


@dataclass(frozen=True)
class Group:
    """The geometric validation properties of one shape: every property definition of the same
    entity (a product's shape or a shape aspect), which OpenCASCADE's reader sets on one label."""

    target: int
    #: Their items in the order the reader sets them: the representations in the order the file
    #: writes them, each one's items in its list's order.
    items: tuple[Item, ...]


def _words(name: str) -> str:
    return " ".join(name.replace("''", "'").replace("_", " ").lower().split())


def _meaning(kind: str, name: str) -> str | None:
    if any(word in name for word in _ASIDE):
        return None
    if kind == "volume":
        return VOLUME
    if kind == "area":
        return SURFACE_AREA if "independent" in name else AREA
    return SURFACE_CENTRE if name.startswith("surface") else CENTRE


def _context_metres(ref: int, entities: _Entities) -> float | None:
    """Metres per length unit of the representation context ``#ref``, as OpenCASCADE scales a
    validation property's point by it; None where it declares no length unit that can be read."""
    listed = _CONTEXT_UNITS.search(entities.get(ref, ""))
    if listed is None:
        return None
    units = [u for r in _refs(listed.group(1)) if (u := _length_unit(r, entities)) is not None]
    metres = {_metres(u) for u in units}
    return metres.pop() if len(metres) == 1 else None


def _item(ref: int, context: float | None, entities: _Entities) -> Item | None:
    rhs = entities.get(ref, "")
    measure = _MEASURE.match(rhs)
    if measure:
        kind = measure.group(2).lower()
        name = _words(measure.group(1))
        written = _real(measure.group(3))
        factor = _si_factor(int(measure.group(4)), kind, entities)
        si = written * factor if factor is not None else None
        return Item(kind, name, _meaning(kind, name), written, si)
    point = _POINT.match(rhs)
    if point:
        name = _words(point.group(1))
        xyz = (_real(point.group(2)), _real(point.group(3)), _real(point.group(4)))
        at = None if context is None else (xyz[0] * context, xyz[1] * context, xyz[2] * context)
        return Item("point", name, _meaning("point", name), xyz, at)
    return None


def validation_groups(text: str) -> list[Group]:
    """The geometric validation properties the STEP text declares, by the shape they are of.

    A property definition is read where OpenCASCADE's reader reads one
    (`STEPConstruct_ValidationProps::LoadProps`): named 'geometric validation property', with
    underscores read as spaces and in any case. Items this reader does not know (a measure written
    in a complex entity, a length or a count) are left out of the group."""
    entities = _Lookup(text)
    groups: dict[int, list[Item]] = {}
    for found in _VALIDATION_PDR.finditer(text):
        definition = _PROPERTY.match(entities.get(int(found.group(1)), ""))
        if definition is None or _words(definition.group(1)) != "geometric validation property":
            continue
        representation = _REPRESENTATION.search(entities.get(int(found.group(2)), ""))
        if representation is None:
            continue
        context = _context_metres(int(representation.group(2)), entities)
        items = groups.setdefault(int(definition.group(2)), [])
        for ref in _refs(representation.group(1)):
            item = _item(ref, context, entities)
            if item is not None:
                items.append(item)
    return [Group(target, tuple(items)) for target, items in groups.items() if items]
