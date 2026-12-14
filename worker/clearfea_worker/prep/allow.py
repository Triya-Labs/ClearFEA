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
    {
        "source_path",
        "filename",
        "healing",
        "out_dir",
        "threads",
        "operations",
        "stage_fallback",
        "display",
    }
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
        # ClearFEA shares topology in its own prepare step (prep/apply.py, M20.6b), never through
        # the engine's body groups.
        raise Refused("The engine's own body groups are not used by the workbench.")
    for step in document.get("operations") or []:
        kind = str(step.get("kind", "split"))
        if kind in STEP_HELD:
            raise refusal(STEP_HELD[kind], f"The recipe step {kind}")
        raise Refused(
            f"The engine's geometry job takes no recipe steps; {kind} is the prepare job's."
        )


#: The engine's mesh job (worker/mesh_worker.py) reads these keys of input.json for the workbench.
_MESH_KEYS = frozenset(
    {
        "source_path",
        "filename",
        "settings",
        "out_dir",
        "mode",
        "body_names",
        "mesh_name",
        "route",
        "max_tets_per_part",
        "stage_fallbacks",
    }
)
#: The parts of the engine's mesh settings the workbench sends (M20.4b): the global settings,
#: the model's reading and local sizes, and the bodies that keep tetrahedra in a mesh that sweeps
#: (M20.8a). Inflation, shells, connections, instancing, recorded block cuts, virtual topology
#: and recipe steps are never sent.
_MESH_SETTINGS = frozenset(
    {"global_settings", "healing", "sizing_controls", "refinement_regions", "hex_methods"}
)


def check_mesh_job(document: Mapping[str, Any], *, prepared: bool = False) -> None:
    """Refuses a mesh job folder that reaches past the allow-list (M20.4b, ADR-223).

    Allowed: the geometry's STEP file, or a prepare job's ``model.brep`` (``prepared``), read as
    a geometry job reads it; tetrahedra, and quadratic hexahedra swept by the engine's automatic
    method with bodies kept to tetrahedra by name (M20.8a); sizes on bodies, faces and edges,
    divisions on edges, regions of influence and the global settings of the sizing set (M20.4c);
    nothing else of the engine's mesh settings. A capability of SPEC 4.12 is refused with the
    block it arrives with.
    """
    unknown = sorted(set(document) - _MESH_KEYS)
    if unknown:
        raise Refused(f"The engine's mesh job does not take {', '.join(unknown)}.")
    if document.get("mode") != "mesh":
        raise Refused("The workbench asks the engine for meshes only.")
    settings = document.get("settings") or {}
    healing = settings.get("healing") or {}
    check_geometry_job(
        {"filename": document.get("filename"), "healing": healing}, prepared=prepared
    )
    extra = sorted(set(settings) - _MESH_SETTINGS)
    if extra:
        raise Refused(f"The workbench sends the engine no {', '.join(extra)} with a mesh.")
    global_settings = settings.get("global_settings") or {}
    if global_settings.get("wrap"):
        raise refusal("faceted", "Wrap and mesh")
    element_type = global_settings.get("element_type")
    if element_type in ("surface_tri", "surface_quad"):
        raise refusal("shell", "A surface mesh")
    if element_type == "hexahedral":
        # One-to-one sweeps of quadratic hexahedra (M20.8a, ADR-210 readings 1 and 9); the
        # engine's subdivision of tetrahedra is never asked for (SPEC 4.10).
        if global_settings.get("hex_method") != "auto":
            raise Refused("The workbench's hexahedra are swept, never subdivided tetrahedra.")
        if global_settings.get("element_order") != 2:
            raise Refused("The workbench's hexahedra are quadratic (ADR-210 reading 1).")
        if global_settings.get("serendipity") is not True:
            raise Refused("The workbench's hexahedra have 20 nodes.")
    elif element_type != "tetrahedral":
        raise Refused(f"The workbench makes no {element_type} mesh.")
    for choice in settings.get("hex_methods") or []:
        if choice.get("method") != "tet" or element_type != "hexahedral":
            raise Refused(
                "A body's own method may only keep it to tetrahedra in a mesh that sweeps."
            )
    for fallback in document.get("stage_fallbacks") or []:
        # The one relaunch the workbench asks for: automatic repair without its re-mesh with a
        # finer size, after that operator crashed or overran (M20.9b).
        if (fallback.get("stage"), fallback.get("fallback")) != (
            "repair_remesh",
            "without_local_remesh",
        ):
            raise Refused("The workbench relaunches a mesh job only without the repair's re-mesh.")
    repair = global_settings.get("repair", "off")
    if repair not in ("auto", "off"):
        raise Refused(f"The workbench's repair is automatic or off, not {repair}.")
    contract = global_settings.get("repair_contract") or {}
    if set(contract) - {"min_sicn", "max_edge_ratio"}:
        raise Refused("The workbench sets the repair's target only (SPEC 4.2).")
    route = document.get("route") or {}
    if route.get("instanced"):
        raise refusal("instancing", "Instanced meshing")
    for control in settings.get("sizing_controls") or []:
        if control.get("kind") not in ("body", "face", "edge"):
            # Sizes on vertices are ClearFEA's own fields (`mesh_engine.py`).
            raise Refused(f"The workbench sets no local size on a {control.get('kind')}.")
        if control.get("named_selection"):
            raise Refused("Saved selections are not available in the workbench yet (M20.10d).")
        if control.get("num_divisions") and control.get("kind") != "edge":
            raise Refused("Divisions are set on edges only.")
