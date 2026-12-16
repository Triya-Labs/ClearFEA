# SPDX-License-Identifier: AGPL-3.0-or-later
"""Whether a STEP file holds every entity it names (ISO 10303-21 text; M20.33, ADR-262).

A file that was cut short, or that lost a line when it was saved or sent, names entities it does
not hold: an edge loop naming ``#52`` where no ``#52 = ...`` stands in the file. OpenCASCADE reads
such a file as far as it can and says nothing a job can act on: a solid whose vertex is missing
is left out and the other solids are handed over, a representation or a solid that is missing
takes its body with it, a missing placement or direction is replaced by a default one. The model
that comes back can be a body short or a different shape, with nothing wrong to see in it. So the
import reads the text itself, as it does for the unit line (`step_units.py`), and refuses a file
that names an entity it does not hold (`prep/importing.py`).

Pure: text in, findings out. The whole file is read in a few passes of regular expressions (a
second or two for 40 MB); the entity that names a missing one is looked for only when one is
missing.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass

#: A string ('it''s #12') or a comment (/* #12 */): text in which a ``#12`` names nothing.
#: Written so that any text is read in one pass and in little memory: a string with a doubled
#: apostrophe is skipped as the two strings side by side it looks like ('it' and 's'), with no
#: group to repeat, and a comment that never closes runs to the end of the text, as the unit
#: reading takes it (`step_units.py`), so that a later ``/*`` is not searched from again.
_SKIPPED = re.compile(r"'[^']*'|/\*.*?(?:\*/|\Z)", re.S)
_DEFINED = re.compile(r"#(\d+)\s*=")
_NAMED = re.compile(r"#(\d+)")
_STATEMENT = re.compile(r"\s*#(\d+)\s*=\s*\(?\s*([A-Za-z_][A-Za-z0-9_]*)?")
#: The ways a solid is written. An entity of several kinds, ``( BREP_WITH_VOIDS(...)
#: MANIFOLD_SOLID_BREP(...) ... )``, names MANIFOLD_SOLID_BREP once; written under one name,
#: a solid with voids is ``= BREP_WITH_VOIDS(``. FACETED_BREP_SHAPE_REPRESENTATION is not one.
_SOLIDS = (
    re.compile(r"(?<![A-Za-z0-9_])MANIFOLD_SOLID_BREP\s*\("),
    re.compile(r"(?<![A-Za-z0-9_])FACETED_BREP\s*\("),
    re.compile(r"=\s*BREP_WITH_VOIDS\s*\("),
)
#: A surface model and the list of the shells (or face sets) it is made of, in text whose strings
#: are set aside: ``SHELL_BASED_SURFACE_MODEL( ,(#12,#13))``.
_SHEETS = re.compile(r"(?<![A-Za-z0-9_])(?:SHELL|FACE)_BASED_SURFACE_MODEL\s*\([^()]*\(([^()]*)\)")
#: About how many characters are read at a time, so that the ids of a large file are never all
#: held as text.
_CHUNK = 1 << 22
#: The entities of a file's product structure that place a body, and the parameters that name
#: the placement: an ITEM_DEFINED_TRANSFORMATION's two items (the placements it maps from and
#: to) and a MAPPED_ITEM's target (M20.44, ADR-277).
_PLACING = re.compile(r"(?<![A-Za-z0-9_])(?:ITEM_DEFINED_TRANSFORMATION|MAPPED_ITEM)\s*\(", re.I)
#: The kinds a placement may be: what OpenCASCADE's reader places a body by.
_PLACEMENTS = ("AXIS2_PLACEMENT_3D", "CARTESIAN_TRANSFORMATION_OPERATOR_3D")
#: An entity's kinds: one name, or the names of an entity written as several kinds.
_KINDS = re.compile(r"(?<![A-Za-z0-9_'])([A-Za-z_][A-Za-z0-9_]*)\s*\(")


@dataclass(frozen=True)
class Missing:
    """An entity the file names and does not hold."""

    #: The id the file names (``#52``) and defines nowhere.
    entity: int
    #: The first entity that names it: its id and its kind (``EDGE_LOOP``; empty if unreadable).
    named_by: int
    kind: str


def _ids(pattern: re.Pattern[str], text: str) -> set[int]:
    """Every id ``pattern`` finds in ``text``, which holds no string and no comment. The text is
    read from one end of a statement to the end of a later one, so nothing is cut in two."""
    found: set[int] = set()
    start = 0
    while start < len(text):
        end = text.find(";", start + _CHUNK)
        end = len(text) if end < 0 else end + 1
        found.update(map(int, pattern.findall(text, start, end)))
        start = end
    return found


def missing_entities(text: str) -> list[Missing]:
    """The entities a STEP file names and does not hold, in the order of their ids; one finding
    per missing entity, with the first entity of the file that names it.

    A ``#12`` inside a string or a comment is text, not a reference. Text that is not a STEP
    file names no entity (it holds no ``#12 = ...``), so nothing is found in it.
    """
    lexed = _SKIPPED.sub(" ", text)
    defined = _ids(_DEFINED, lexed)
    if not defined:
        return []
    absent = _ids(_NAMED, lexed) - defined
    if not absent:
        return []
    found: dict[int, Missing] = {}
    for statement in lexed.split(";"):
        if len(found) == len(absent):
            break
        head = _STATEMENT.match(statement)
        if head is None:
            continue
        for match in _NAMED.finditer(statement, head.end(1)):
            named = int(match.group(1))
            if named in absent and named not in found:
                found[named] = Missing(named, int(head.group(1)), (head.group(2) or "").upper())
    return [found[entity] for entity in sorted(found)]


def declared_solids(text: str) -> int:
    """How many solids a STEP file declares: its MANIFOLD_SOLID_BREP entities (a BREP_WITH_VOIDS
    is one, written under its own name or as an entity of several kinds) and its FACETED_BREP
    entities. Each is counted once however many times the file places it."""
    lexed = _SKIPPED.sub(" ", text)
    return sum(len(kind.findall(lexed)) for kind in _SOLIDS)


def declared_sheets(text: str) -> int:
    """How many shells a STEP file declares outside every solid: those its surface models
    (SHELL_BASED_SURFACE_MODEL, FACE_BASED_SURFACE_MODEL) are made of. The kernel hands each over
    as a shell in no solid, as it does a solid whose shell came out open, so the count of the
    solids read sets these aside (`prep/kernel_facts.py`)."""
    lexed = _SKIPPED.sub(" ", text)
    return sum(len(_NAMED.findall(shells)) for shells in _SHEETS.findall(lexed))


@dataclass(frozen=True)
class WrongKind:
    """A reference in a STEP file to an entity of a kind that cannot stand there (M20.44,
    ADR-277): the file holds every entity it names, and one of them is not what the entity
    that names it needs."""

    #: The entity that holds the reference: its id and its kind (``BREP_WITH_VOIDS``).
    entity: int
    kind: str
    #: What belongs there, in words (``oriented closed shell``; empty if not known).
    expected: str
    #: The entity named instead, and its kind, where the file's text tells (else 0 and "").
    named: int = 0
    named_kind: str = ""


@dataclass(frozen=True)
class Parts:
    """What the bodies of a STEP file are made of and placed by (`parts_of_bodies`)."""

    #: The id of every entity of the file, in the order the file holds them: OpenCASCADE numbers
    #: the entities it loads in this order, from 1.
    order: list[int]
    #: Every entity a solid of the file is made of, the solid itself included, through and
    #: through (shells, faces, loops, edges, vertices, their curves, surfaces, points and
    #: placements), and the placements the product structure places a body by, each with its
    #: kind (the first, for an entity written as several kinds).
    kinds: dict[int, str]


def _statements(lexed: str) -> Iterator[tuple[int, str, str]]:
    """Each entity of a text whose strings and comments are set aside, in the text's order: its
    id, its kind (the first, for one written as several) and the text after its id."""
    for statement in lexed.split(";"):
        head = _STATEMENT.match(statement)
        if head is not None:
            yield int(head.group(1)), (head.group(2) or "").upper(), statement[head.end(1) :]


def _kinds_of(kind: str, rest: str) -> set[str]:
    """Every kind of an entity: its one kind, or each kind of one written as several."""
    if re.match(r"\s*=\s*\(", rest):
        return {name.upper() for name in _KINDS.findall(rest)}
    return {kind}


#: The kinds a solid of the file is written as (`declared_solids`).
_SOLID_KINDS = frozenset({"MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP"})


def _placed_by(kinds: set[str], named: list[int]) -> list[int]:
    """The entities an entity of the product structure places a body by: both items of an
    ITEM_DEFINED_TRANSFORMATION, the target of a MAPPED_ITEM (``named``: the ids it names, in
    order, its strings set aside)."""
    if "ITEM_DEFINED_TRANSFORMATION" in kinds:
        return named[:2]
    if "MAPPED_ITEM" in kinds:
        return named[1:2]
    return []


def parts_of_bodies(text: str) -> Parts:
    """The entities of a STEP file in their order, and those its bodies are made of and placed
    by (M20.44, ADR-277).

    A reference of the wrong kind matters where it is part of a body: there OpenCASCADE's reader
    quietly reads something else (a hollow block as a filled one, a block as its own cavity, a
    body at the origin). Elsewhere in a file, in its presentation, annotations, units or
    properties, such references are common in good files and change no body. Read only for a
    file the kernel found such a reference in: every entity of the file is read.
    """
    order: list[int] = []
    named: dict[int, list[int]] = {}
    kinds: dict[int, str] = {}
    roots: list[int] = []
    for entity, kind, rest in _statements(_SKIPPED.sub(" ", text)):
        order.append(entity)
        refs = [int(ref) for ref in _NAMED.findall(rest)]
        named[entity] = refs
        kinds[entity] = kind
        every = _kinds_of(kind, rest)
        if every & _SOLID_KINDS:
            roots.append(entity)
        roots.extend(_placed_by(every, refs))
    seen: dict[int, str] = {}
    stack = [root for root in roots if root in kinds]
    while stack:
        entity = stack.pop()
        if entity in seen:
            continue
        seen[entity] = kinds[entity]
        stack.extend(ref for ref in named[entity] if ref in kinds and ref not in seen)
    return Parts(order, seen)


def misplaced(text: str) -> list[WrongKind]:
    """The entities of a STEP file's product structure that place a body by an entity that is no
    placement (M20.44, ADR-277): an ITEM_DEFINED_TRANSFORMATION item or a MAPPED_ITEM target
    that is not an AXIS2_PLACEMENT_3D or a CARTESIAN_TRANSFORMATION_OPERATOR_3D.

    The STEP schema types these parameters only as representation items, so OpenCASCADE's own
    check of the file lets any item through; its reader then cannot place the body and leaves
    it where it was modelled, which in an assembly puts it at the origin, with nothing said. An
    entity named and not held is `missing_entities`'s to find. In the order of the file.
    """
    lexed = _SKIPPED.sub(" ", text)
    if not _PLACING.search(lexed):
        return []
    kinds: dict[int, set[str]] = {}
    placing: list[tuple[int, str, int]] = []
    for entity, kind, rest in _statements(lexed):
        every = _kinds_of(kind, rest)
        kinds[entity] = every
        places = every & {"ITEM_DEFINED_TRANSFORMATION", "MAPPED_ITEM"}
        if places:
            refs = [int(ref) for ref in _NAMED.findall(rest)]
            placing.extend((entity, min(places), held) for held in _placed_by(every, refs))
    found: list[WrongKind] = []
    for entity, kind, placement in placing:
        held = kinds.get(placement)
        if held is None or held & set(_PLACEMENTS):
            continue
        found.append(WrongKind(entity, kind, "placement", placement, min(held)))
    return found


def _one(found: WrongKind) -> str:
    where = f"where its {found.expected} belongs" if found.expected else "where it needs another"
    if found.expected == "placement":
        what = f"{found.named_kind} #{found.named}" if found.named else "an entity"
        return f"{found.kind} #{found.entity}, which places a body, names {what} {where}"
    return (
        f"{found.kind} #{found.entity}, part of a body's shape or placement, names an entity of "
        f"another kind {where}"
    )


def wrong_kind_words(found: list[WrongKind]) -> str:
    """What an import says of a file that names entities of the wrong kind (M20.44, ADR-277):
    the first, how many, what a model read from it could be, and what to do."""
    more = len(found) - 1
    also = f" ({more} more reference{'s' if more > 1 else ''} of the same kind)" if more else ""
    return (
        f"The file is damaged: {_one(found[0])}{also}. A model read from it could lack a cavity, "
        "be a body short, have a body moved or have another shape than the part, with nothing "
        "to show for it, so ClearFEA does not import it. The file may have been damaged when it "
        "was saved or sent; export it again from your CAD system."
    )


def incomplete_words(missing: list[Missing]) -> str:
    """One sentence, for the user, that says the file names entities it does not hold."""
    first = missing[0]
    by = f"{first.kind} #{first.named_by}" if first.kind else f"#{first.named_by}"
    if len(missing) == 1:
        return f"The file names an entity it does not hold (#{first.entity}, named by {by})."
    return (
        f"The file names {len(missing)} entities it does not hold "
        f"(the first is #{first.entity}, named by {by})."
    )
