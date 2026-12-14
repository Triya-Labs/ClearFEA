# SPDX-License-Identifier: AGPL-3.0-or-later
"""The recipes of the family of damaged files (M20.18b, ADR-239 item 1, family 10).

A part of the other families whose file is damaged after it is written, each kind of damage on
a part of flat faces, a part with a curved face and a part of two bodies: one face left out,
turned over or listed twice, the file cut short, and an entity missing. The truth of each is
the refusal and its cause, or, where the file still says without doubt which solid it means
(a face listed twice, a face turned over), the part itself, or, where a file of two bodies
still holds one of them whole beside an open shell and names nothing it does not hold (a face
left out), that body and the check that must block.

The damage is done to the text of the file as the generator wrote it, by rule (the first shell,
its last face, the first entity of a kind), so the same recipe writes the same damaged file.
"""

import re
from collections.abc import Callable
from dataclasses import replace

from .parts import CURVED, FLAT, Built, Expect, Part, refused
from .prepared import holed_block, plate
from .recipes import GOOD, Builder, mp, sweep
from .together import AT, BASE, UPPER, solid, touching

_SHELL = re.compile(r"#(\d+) = CLOSED_SHELL\('',\(([^)]*)\)\);")
_DATA_END = "ENDSEC;\nEND-ISO-10303-21;"


class DamageError(RuntimeError):
    """The file does not hold what the damage is done to."""


def _shell(text: str) -> tuple[re.Match[str], list[str]]:
    found = _SHELL.search(text)
    if found is None:
        raise DamageError("the file has no closed shell")
    return found, [ref.strip() for ref in found.group(2).split(",")]


def _with_faces(text: str, shell: re.Match[str], faces: list[str]) -> str:
    return text.replace(
        shell.group(0), f"#{shell.group(1)} = CLOSED_SHELL('',({','.join(faces)}));"
    )


def _face(text: str, ref: str) -> re.Match[str]:
    found = re.search(rf"^{ref} = ADVANCED_FACE\('',\(([^)]*)\),(#\d+),(\.[TF]\.)\);", text, re.M)
    if found is None:
        raise DamageError(f"the file has no face {ref}")
    return found


def face_left_out(text: str) -> str:
    """The first shell without its last face: a solid no longer closed."""
    shell, faces = _shell(text)
    return _with_faces(text, shell, faces[:-1])


def face_twice(text: str) -> str:
    """The first shell with its last face listed a second time."""
    shell, faces = _shell(text)
    return _with_faces(text, shell, [*faces, faces[-1]])


def face_turned_over(text: str) -> str:
    """The last face of the first shell with its sense turned: its material on the other side."""
    _, faces = _shell(text)
    face = _face(text, faces[-1])
    turned = ".F." if face.group(3) == ".T." else ".T."
    return text.replace(face.group(0), face.group(0)[: -len(".T.);")] + turned + ");")


def cut_short(text: str) -> str:
    """The first half of the file: a download that did not finish."""
    return text[: len(text) // 2]


def end_missing(text: str) -> str:
    """Every entity, without the two lines that end the file."""
    if _DATA_END not in text:
        raise DamageError("the end of the DATA section was not found")
    return text.replace(_DATA_END, "")


def _without(text: str, pattern: str, what: str) -> str:
    found = re.search(pattern, text, re.M | re.S)
    if found is None:
        raise DamageError(f"the file has no {what}")
    return text.replace(found.group(0), "", 1)


def surface_missing(text: str) -> str:
    """Without the surface of the first shell's last face, which the face still names."""
    _, faces = _shell(text)
    surface = _face(text, faces[-1]).group(2)
    return _without(text, rf"^{surface} = [^;]*;\n", f"entity {surface}")


def edge_missing(text: str) -> str:
    """Without the file's first edge, which two faces still name."""
    return _without(text, r"^#\d+ = EDGE_CURVE\([^;]*;\n", "edge")


def vertex_missing(text: str) -> str:
    """Without the file's first vertex, which its edges still name."""
    return _without(text, r"^#\d+ = VERTEX_POINT\([^;]*;\n", "vertex")


#: Each kind of damage: what it does to the file's text, and what the import must then do.
#: A file with a face twice or turned over still says which solid it means, and the reader
#: takes it as that solid; every other kind is refused with its cause. A file that names an
#: entity it no longer holds (a surface, an edge or a vertex missing, a file cut short) is
#: refused as unreadable whatever the reader could still make of it (M20.33, ADR-262): before
#: that, a missing surface was expected to leave an open sheet.
DAMAGE: dict[str, tuple[Callable[[str], str], Expect]] = {
    "face-left-out": (face_left_out, refused("import", "open_sheet")),
    "face-twice": (face_twice, GOOD),
    "face-turned-over": (face_turned_over, GOOD),
    "cut-short": (cut_short, refused("import", "step_unreadable")),
    "end-missing": (end_missing, refused("import", "step_unreadable")),
    "surface-missing": (surface_missing, refused("import", "step_unreadable")),
    "edge-missing": (edge_missing, refused("import", "step_unreadable")),
    "vertex-missing": (vertex_missing, refused("import", "step_unreadable")),
}

#: The parts damaged: flat faces only, a curved face, and two bodies.
DAMAGED: dict[str, tuple[Builder, float]] = {
    "plate": (plate, FLAT),
    "holed-block": (holed_block, CURVED),
    "two-blocks": (touching("part-of-a-face"), FLAT),
}


def _upper_alone() -> Built:
    """The upper of the two blocks, which a damage to the first shell of the file leaves
    whole: the first shell is the lower block's."""
    x, y, z = UPPER
    block = mp.box(*AT, BASE[2], x, y, z)
    cx, cy, cz = block.centroid
    return Built(block.volume, (cx, cy, cz), 1, 6, 12, solids=(solid(block),))


#: Where a damaged file still holds a whole body beside the damaged one: what remains, and
#: the row of the import's check that must block the model. A body whose shell is open is a
#: sheet beside a solid: the import keeps the solid, leaves the sheet out and says so
#: (SPEC 3.2, an open sheet blocks until its faces are left out or the file is mended).
REMAINS: dict[tuple[str, str], tuple[Callable[[], Built], tuple[str, ...]]] = {
    ("two-blocks", "face-left-out"): (_upper_alone, ("open_sheet",)),
}

QUICK = {
    "plate": ("face-left-out", "face-twice"),
    "holed-block": ("face-turned-over", "cut-short"),
    "two-blocks": ("face-left-out", "edge-missing"),
}


def damage(text: str, kind: str) -> str:
    """The file's text with the damage ``kind`` done to it."""
    change, _ = DAMAGE[kind]
    damaged = change(text)
    if damaged == text:
        raise DamageError(f"the damage {kind} changed nothing")
    return damaged


def damaged() -> list[Part]:
    out: list[Part] = []
    for name, (build, tolerance) in DAMAGED.items():
        listed = sweep(
            "damaged",
            name,
            [(kind, build) for kind in DAMAGE],
            tolerance=tolerance,
            quick=QUICK[name],
        )
        for part in listed:
            part = replace(part, damage=part.step, expect=DAMAGE[part.step][1])
            if (name, part.step) in REMAINS:
                remains, blocked = REMAINS[(name, part.step)]
                part = replace(part, expect=GOOD, remains=remains(), blocked=blocked)
            out.append(part)
    return out
