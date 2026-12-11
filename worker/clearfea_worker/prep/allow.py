# SPDX-License-Identifier: AGPL-3.0-or-later
"""The allow-list of SPEC 4.12: what of the engine the workbench may reach (M20.2a, ADR-215).

The engine can do more than the workbench offers at launch. Every job folder the adapter writes
is checked here before the engine starts, and anything held back is refused with the block it
arrives with. A held-back capability is switched on by changing this file, together with its
verification cases and its rows in docs/VERIFICATION.md, never by a setting (SPEC 4.12).

Pure: no Gmsh, no engine import.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import PurePath
from typing import Any

#: File types the engine may read for the workbench: STEP only (SPEC 3.1).
INPUT_FORMATS = frozenset({".step", ".stp"})


@dataclass(frozen=True)
class HeldBack:
    """A capability of the engine the workbench does not offer yet (SPEC 4.12)."""

    name: str
    arrives_with: str


#: The rows of SPEC 4.12, by the key the adapter refuses them under.
HELD_BACK: dict[str, HeldBack] = {
    "faceted": HeldBack("STL and OBJ input, and wrap and mesh", "Phase 2"),
    "iges_brep": HeldBack("IGES and BREP input", "Phase 1"),
    "inflation": HeldBack("Inflation layers (prisms)", "Phase 1"),
    "shell": HeldBack("Shell meshes and mid-surface extraction", "Block A"),
    "fasteners": HeldBack("The fastener manager", "the nonlinear block, with bolt pretension"),
    "instancing": HeldBack("Large-assembly instancing", "Phase 2"),
}

_FORMAT_HELD = {
    ".stl": "faceted",
    ".obj": "faceted",
    ".iges": "iges_brep",
    ".igs": "iges_brep",
    ".brep": "iges_brep",
    ".brp": "iges_brep",
}

#: Recipe step kinds of the engine that belong to held-back capabilities (SPEC 4.12; ADR-210
#: reading 6: the workbench's recipe refuses them as 4.12 says).
STEP_HELD = {
    "wrap": "faceted",
    "midsurface": "shell",
    "inflation": "inflation",
    "connections": "fasteners",
    "fasteners": "fasteners",
    "instancing": "instancing",
}

#: The one BREP file the engine reads for the workbench: the model a prepare job's own child wrote
#: (M20.3b, ADR-221), never a file a user sent.
PREPARED_MODEL = "model.brep"

#: The engine's geometry job (worker/geometry_worker.py) reads these keys of input.json.
_GEOMETRY_KEYS = frozenset(
    {"source_path", "filename", "healing", "out_dir", "threads", "operations", "stage_fallback"}
)


class Refused(Exception):
    """The job asks the engine for something the workbench does not offer."""

    def __init__(self, message: str, held: HeldBack | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.held = held


def refusal(key: str, what: str) -> Refused:
    held = HELD_BACK[key]
    return Refused(
        f"{what}: {held.name} is not available in the workbench yet (it arrives with "
        f"{held.arrives_with}).",
        held,
    )


def check_geometry_job(document: Mapping[str, Any], *, prepared: bool = False) -> None:
    """Refuses a geometry job folder that reaches past the allow-list.

    Allowed: a STEP file read by the engine's kernel (``healing.kernel`` "ocp") with large-assembly
    mode off, so the instanced path is never taken; no recipe steps (a prepare job applies them
    in its own child, M20.3b). ``prepared``: the job reads the model a prepare job wrote, the one
    BREP file allowed, under its own name.
    """
    unknown = sorted(set(document) - _GEOMETRY_KEYS)
    if unknown:
        raise Refused(f"The engine's geometry job does not take {', '.join(unknown)}.")
    filename = str(document.get("filename", ""))
    suffix = PurePath(filename).suffix.lower()
    if prepared and filename == PREPARED_MODEL:
        suffix = ".step"  # read by the kernel like a STEP file; the rest is checked as for one
    if suffix in _FORMAT_HELD:
        raise refusal(_FORMAT_HELD[suffix], f"A {suffix} file")
    if suffix not in INPUT_FORMATS:
        raise Refused(
            f"The workbench reads STEP files only, not {suffix or 'a file without a type'}."
        )
    healing = document.get("healing") or {}
    if healing.get("kernel") != "ocp":
        raise Refused("The workbench reads STEP files through the engine's kernel only.")
    if healing.get("large_assembly") != "off":
        raise refusal("instancing", "Large-assembly mode")
    if healing.get("body_groups"):
        raise Refused("Share-topology groups are not available in the workbench yet (M20.6b).")
    for step in document.get("operations") or []:
        kind = str(step.get("kind", "split"))
        if kind in STEP_HELD:
            raise refusal(STEP_HELD[kind], f"The recipe step {kind}")
        raise Refused(
            f"The engine's geometry job takes no recipe steps; {kind} is the prepare job's."
        )
