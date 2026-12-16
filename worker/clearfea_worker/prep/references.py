# SPDX-License-Identifier: AGPL-3.0-or-later
"""References of the wrong kind in the bodies of a STEP file (M20.44, ADR-277).

A file can hold every entity it names (`step_entities.missing_entities` finds none) and still be
damaged: one reference points at an entity of a kind that cannot stand there, a solid's list of
cavities at a point, a face's surface at a point, a placement's location at a direction.
OpenCASCADE's reader passes over such a reference and reads what is left, and says nothing a job
can act on: a hollow block came back as a filled one, a block with its outer shell broken as its
own cavity, each with a clean check; other such files end the engine's process or stop it with
Gmsh's words.

OpenCASCADE checks the kind of every parameter when it loads a file, before it translates
anything (``WS().ModelCheckList``), and records "Entity has illegal type" where a reference is
of the wrong kind. Good files carry such records too, by the hundred, on their presentation,
annotations, units and properties: none of 372 real and committed files carries one on anything
its bodies are made of or placed by. So a record counts only where it is on a geometric or
topological entity that a solid of the file is made of, or that places a body
(`step_entities.parts_of_bodies`), and only where it says a reference is of the wrong kind
(not, say, that a name is not a quoted string).

Loads OpenCASCADE through OCP: run in ClearFEA's own children only, never in the worker's
process. An import runs it in its finish (`finish.py`), before the hand-over check, and, when
the engine's own child fails on a file, in a child of its own (``python -P -m`` this module),
so that a file at fault is refused as the file's and not reported as a fault of ClearFEA.
"""

import json
import sys
import traceback
from pathlib import Path
from typing import Any

from ..geometry.step_entities import WrongKind, parts_of_bodies, wrong_kind_words
from .child import emit

#: OpenCASCADE's words, in a record of the file's load, for a parameter that names an entity of
#: a kind that cannot stand there, something that is no entity at all, or an entity the file
#: does not hold (lower case).
REFERENCE_WORDS = ("illegal type", "not an entity", "unresolved reference")
#: The schema's short names of parameters, in words.
SHORT_NAMES = {
    "pnt": "point",
    "dir": "direction",
    "pcurve": "parameter curve",
    "outer": "outer shell",
    "edge_start": "start vertex",
    "edge_end": "end vertex",
}


def _expected(words: str) -> str:
    """What belongs where the reference stands, from OpenCASCADE's record: "Parameter n0.1
    (oriented_closed_shell) : Entity has illegal type" -> "oriented closed shell"."""
    start, end = words.find("("), words.find(")")
    if start < 0 or end < start:
        return ""
    name = words[start + 1 : end].rsplit(".", 1)[-1].strip()
    return SHORT_NAMES.get(name, name.replace("_", " "))


def suspects(reader: Any) -> dict[int, str]:
    """The entities of the file a loaded ``reader`` (an STEPControl_Reader after ReadFile) found
    a reference of the wrong kind in, that are geometric or topological: their number in the
    order of the file (from 1) and the reader's words."""
    from OCP.StepGeom import StepGeom_GeometricRepresentationItem
    from OCP.StepShape import StepShape_TopologicalRepresentationItem

    kinds = (
        StepGeom_GeometricRepresentationItem.get_type_descriptor_s(),
        StepShape_TopologicalRepresentationItem.get_type_descriptor_s(),
    )
    failed = reader.WS().ModelCheckList(True)
    found: dict[int, str] = {}
    while failed.More():
        check = failed.Value()
        entity = check.Entity()
        if entity is not None and any(entity.IsKind(kind) for kind in kinds):
            for index in range(1, check.NbFails() + 1):
                words = str(check.CFail(index, True))
                if any(mark in words.lower() for mark in REFERENCE_WORDS):
                    found.setdefault(int(failed.Number()), words)
                    break
        failed.Next()
    return found


def _text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def wrong_kinds(path: Path, reader: Any = None, text: str | None = None) -> list[WrongKind]:
    """The references of the wrong kind in what the bodies of the STEP file at ``path`` are made
    of or placed by, in the order of the file. ``reader``: an STEPControl_Reader that has loaded
    the file already; ``text``: the file's text, where it has been read already.

    A file the reader cannot load holds none: the engine's own reading says what is wrong with
    it. The file's text is read only when the reader found a suspect, which no good file of the
    372 tried gives.
    """
    if reader is None:
        from OCP.IFSelect import IFSelect_RetDone
        from OCP.STEPControl import STEPControl_Reader

        reader = STEPControl_Reader()
        if reader.ReadFile(str(path)) != IFSelect_RetDone:
            return []
    found = suspects(reader)
    if not found:
        return []
    parts = parts_of_bodies(_text(path) if text is None else text)
    wrong: list[WrongKind] = []
    for number, words in sorted(found.items()):
        if not 0 < number <= len(parts.order):
            continue
        entity = parts.order[number - 1]
        kind = parts.kinds.get(entity)
        if kind is not None:
            wrong.append(WrongKind(entity, kind, _expected(words)))
    return wrong


def main(argv: list[str]) -> int:
    """The child an import runs when the engine's own child failed on its file: the file the
    engine was given (its ``input.json``), and the words of a refusal if it is at fault."""
    job_dir = Path(argv[1])
    try:
        source = Path(json.loads((job_dir / "input.json").read_text())["source_path"])
        found = wrong_kinds(source)
    except Exception as error:  # reported to the parent, which keeps the engine's own failure
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2
    emit("result", found=len(found), words=wrong_kind_words(found) if found else "")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
