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

A file can also hold a part as triangles only (M20.57): STEP AP242 lets a file give a body as a
tessellated solid, faces that are meshes of triangles with no surface under them. OpenCASCADE
reads such a body, but Gmsh's OpenCASCADE gives it neither volume nor area, so the engine's
hand-over stopped on it as a mismatch, a fault of ClearFEA's. Where the engine's child fails on
a file and no reference is of the wrong kind, this child reads the file's shapes and counts the
faces without a surface (`surfaceless`); a file with one is refused with what to do
(`faceted_words`).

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

from ..geometry.step_entities import Parts, WrongKind, parts_of_bodies, wrong_kind_words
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
    order of the file (from 1) and the reader's words.

    A record the reader cannot hand over is passed by: OpenCASCADE raises Standard_OutOfRange,
    which OCP does not give Python as a Standard_Failure, for a record on an entity written as
    several kinds it does not know (old CATIA V4 files hold such entities; second reading of
    ADR-277). Such an entity is no body's.
    """
    from OCP.StepGeom import StepGeom_GeometricRepresentationItem
    from OCP.StepShape import StepShape_TopologicalRepresentationItem

    kinds = (
        StepGeom_GeometricRepresentationItem.get_type_descriptor_s(),
        StepShape_TopologicalRepresentationItem.get_type_descriptor_s(),
    )
    failed = reader.WS().ModelCheckList(True)
    found: dict[int, str] = {}
    while failed.More():
        try:
            number, words = _record(failed, kinds)
        except Exception:  # noqa: BLE001 - a record that cannot be read is no body's
            number, words = 0, ""
        if number > 0 and words:
            found.setdefault(number, words)
        try:
            failed.Next()
        except Exception:  # noqa: BLE001 - nothing more can be read of the list
            break
    return found


def _record(failed: Any, kinds: tuple[Any, ...]) -> tuple[int, str]:
    """The number of the entity a record of the check list is on, and its words about a
    reference of the wrong kind, where the entity is geometric or topological; else 0 and ""."""
    check = failed.Value()
    entity = check.Entity()
    if entity is None or not any(entity.IsKind(kind) for kind in kinds):
        return 0, ""
    for index in range(1, check.NbFails() + 1):
        words = str(check.CFail(index, True))
        if any(mark in words.lower() for mark in REFERENCE_WORDS):
            return int(failed.Number()), words
    return 0, ""


def _text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


#: How far from its place in the text an entity's number is looked for, where statements the
#: reader dropped moved every number after them: one place for each. Each look is a lookup of
#: the reader's (about 0.09 s on a file of 36 MB), so the search is kept short.
NEAR = 8


def _entity_of(reader: Any, number: int, parts: Parts) -> int | None:
    """The id of the body's entity the reader numbered ``number``, or None where that entity is
    none of the bodies'. The text's order gives it; where that lands on a body's entity, the
    reader's own lookup of the id confirms it, since the reader drops a statement it cannot read
    (``#8001 = ;``) and every number after it then runs one behind the text's (second reading of
    ADR-277); where it does not confirm, the entity is looked for near that place."""
    place = number - 1
    if not 0 <= place < len(parts.order) or parts.order[place] not in parts.kinds:
        return None
    lookup = reader.WS().NumberFromLabel
    for shift in range(NEAR + 1):
        for at in sorted({place - shift, place + shift}):
            if 0 <= at < len(parts.order) and lookup(f"#{parts.order[at]}") == number:
                entity = parts.order[at]
                return entity if entity in parts.kinds else None
    return None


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
        entity = _entity_of(reader, number, parts)
        if entity is not None:
            wrong.append(WrongKind(entity, parts.kinds[entity], _expected(words)))
    return wrong


def surfaceless(reader: Any) -> tuple[int, int]:
    """How many faces of the shapes a loaded ``reader`` (an STEPControl_Reader after ReadFile)
    translates have no surface, only triangles (a tessellated body, M20.57), and how many faces
    it translates in all."""
    from OCP.BRep import BRep_Tool
    from OCP.TopAbs import TopAbs_FACE
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopoDS import TopoDS

    reader.TransferRoots()
    faces = bare = 0
    explorer = TopExp_Explorer(reader.OneShape(), TopAbs_FACE)
    while explorer.More():
        faces += 1
        if not BRep_Tool.IsGeometric_s(TopoDS.Face(explorer.Current())):
            bare += 1
        explorer.Next()
    return bare, faces


#: The cause of the refusal of a file whose bodies are triangles only (M20.57).
FACETED_CAUSE = "faceted_body"


def faceted_words(bare: int, faces: int) -> str:
    """The refusal of a file in which ``bare`` of its ``faces`` faces are triangles only."""
    every = bare == faces
    which = (
        "The one face in the file is"
        if every and faces == 1
        else f"All {faces:,} faces in the file are"
        if every
        else f"{bare:,} of the {faces:,} faces in the file {'is' if bare == 1 else 'are'}"
    )
    return (
        f"{which} given as triangles only, with no exact surface: the file holds "
        f"{'the part' if every else 'part of the model'} as a tessellated (faceted) model, as "
        "STEP AP242 allows. ClearFEA needs the exact geometry of a part to mesh it and to place "
        "supports and loads on its faces, so it cannot import this file. Export the part again "
        "from your CAD system as STEP with its exact geometry (solid bodies), with tessellated or "
        "faceted output turned off."
    )


def main(argv: list[str]) -> int:
    """The child an import runs when the engine's own child failed on its file: the file the
    engine was given (its ``input.json``), and the words of a refusal if it is at fault: a
    reference of the wrong kind (``found``, ``words``) or faces of triangles only (``faceted``,
    ``facetedWords``)."""
    job_dir = Path(argv[1])
    try:
        from OCP.IFSelect import IFSelect_RetDone
        from OCP.STEPControl import STEPControl_Reader

        source = Path(json.loads((job_dir / "input.json").read_text())["source_path"])
        reader = STEPControl_Reader()
        loaded = reader.ReadFile(str(source)) == IFSelect_RetDone
        found = wrong_kinds(source, reader) if loaded else []
        bare, faces = surfaceless(reader) if loaded and not found else (0, 0)
    except Exception as error:  # reported to the parent, which keeps the engine's own failure
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2
    emit(
        "result",
        found=len(found),
        words=wrong_kind_words(found) if found else "",
        faceted=bare,
        facetedWords=faceted_words(bare, faces) if bare else "",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
