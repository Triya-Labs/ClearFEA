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
