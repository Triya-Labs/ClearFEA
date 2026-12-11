# SPDX-License-Identifier: AGPL-3.0-or-later
"""The mesh job through the engine (SPEC 4.9, 3.8 rule 5, 4.8; M20.4b, ADR-223).

The engine meshes; ClearFEA decides what it is asked and checks what it hands back. Two children,
each given the job folder (``out_dir / "engine"`` by default):

1. `mesh_engine.py` reads the preparation's model, checks it against the preparation's
   ``topology.json`` (Gmsh's own read, then the engine's own read before it meshes) and runs
   the engine's mesh worker on it;
2. `mesh_finish.py` reads the engine's ``mesh.msh``, checks the hand-over and writes ClearFEA's
   ``mesh.bin`` and ``display.bin`` with the quality summary.

The model is the preparation's: for a first preparation the STEP file, read as its import read
it (the same scale, the same healing options, through the engine's kernel); for a preparation a
recipe made (M20.3b) its ``model.brep``, read as the prepare job's own check read it.

Today's mesh settings pass to the engine as they are (ADR-210, M20.4b): the global size as the
largest element, the element order and the local sizes on bodies, faces and edges, growing away
from the entity as before; a local size on bodies is set inside the bodies only, by ClearFEA's
child beside the engine's fields, since the engine's own body control grades out into the bodies
around (`mesh_engine.inside_bodies`). Nothing else of the engine's sizing is switched on (curvature,
proximity and the size floor wait for the sizing set, M20.4c); tetrahedra only; no repair stage
(M20.9b); one thread and Delaunay, so the same job gives the same mesh. The engine's per-body
cap stays its own ceiling (1,000,000 tetrahedra), under ClearFEA's own limit for the whole mesh.
"""

import json
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..geometry.step_units import StepFormatError, detect_length_unit
from ..meshing.mesher import (
    LocalSize,
    MeshFailure,
    MeshOutput,
    check_local,
    check_size,
)
from ..spec.geometry_schema import Topology
from ..spec.simulation_schema import MeshResult
from ..units import from_si
from . import allow, child, importing
from .finish import document
from .mesh_engine import MESH_INPUT, MISMATCH
from .preparing import prepared_healing
from .report import NO_HEALING, options_on

#: ClearFEA's child that checks the model and runs the engine's mesh worker on it.
ENGINE = "clearfea_worker.prep.mesh_engine"
#: ClearFEA's child that checks the engine's mesh and writes ClearFEA's files.
FINISH = "clearfea_worker.prep.mesh_finish"
#: The engine's per-body cap of tetrahedra, at the ceiling it allows (its part_cap module).
ENGINE_TETS_PER_BODY = 1_000_000
#: Gmsh's own ratio between neighbouring element sizes, which the mesher before the engine used;
#: the growth setting of SPEC 4.2 arrives with the sizing set (M20.4c).
GLOBAL_GROWTH = 1.8
#: The ratio that gives a local size's zone the extent the mesher before the engine gave it:
#: the size grows from the local size to the global size over (global - local) / 0.2 (ADR-045),
#: and the engine's zone is (global - local) / (growth - 1).
LOCAL_GROWTH = 1.2
#: What the message says when a geometry imported before the engine does not read the same
#: (ADR-210 reading 7).
IMPORTED_BEFORE = (
    "This geometry was imported by an earlier version of the workbench; upload the file again."
)
#: The engine's errors that are faults in code, never in a geometry or its settings.
_CODE_ERRORS = (
    "AssertionError",
    "AttributeError",
    "ImportError",
    "IndexError",
    "KeyError",
    "ModuleNotFoundError",
    "NameError",
    "TypeError",
    "UnboundLocalError",
    "ValidationError",
)

Events = Callable[[dict[str, Any]], None]
SCOPES = {"bodies": ("body", 3), "faces": ("face", 2), "edges": ("edge", 1)}


def _length(value: float, unit: str) -> str:
    return f"{from_si(value, unit, 'length'):.3g} {unit}"


def engine_settings(
    size: float, order: int, local: tuple[LocalSize, ...], healing: dict[str, Any]
) -> dict[str, Any]:
    """The engine's MeshSettings for today's mesh settings, sizes in metres (pure)."""
    sizes = [item.size for item in local if item.tags]
    return {
        "global_settings": {
            "element_type": "tetrahedral",
            "element_order": order,
            "size_mode": "manual",
            "max_size": size,
            # Only below the smallest local size, so that no local size is held up by it.
            "min_size": min(sizes) if sizes else None,
            "growth_rate": GLOBAL_GROWTH,
            "capture_curvature": False,
            "capture_proximity": False,
            "size_floor_from_defeature": False,
            "algorithm_2d": "frontal_delaunay",
            "algorithm_3d": "delaunay",
            "high_order_optimize": "none",
            "deterministic": True,
            "threads": 1,
            "repair": "off",
            "wrap": False,
        },
        "healing": healing,
        "sizing_controls": [
            {
                "name": item.text,
                "kind": SCOPES[item.scope][0],
                "entities": [{"dim": SCOPES[item.scope][1], "tag": tag} for tag in item.tags],
                "element_size": item.size,
                "growth_rate": LOCAL_GROWTH,
            }
            for item in local
            # A local size on bodies is ClearFEA's own field (body_sizes).
            if item.tags and item.scope != "bodies"
        ],
    }


def body_sizes(local: tuple[LocalSize, ...]) -> list[dict[str, Any]]:
    """The local sizes on bodies, which ClearFEA's child adds beside the engine's fields (pure).

    The engine's body control grades its size out into whatever touches the body; a local size
    on bodies has always meant that size inside the bodies and on their faces only (ADR-045), so
    `mesh_engine.inside_bodies` sets it as the mesher before the engine did."""
    return [
        {"bodies": list(item.tags), "size": item.size}
        for item in local
        if item.tags and item.scope == "bodies"
    ]


def _engine_failure(outcome: child.Outcome, reference: Topology, size_text: str) -> Exception:
    error = outcome.error or {}
    text = str(error.get("error") or "")
    if error.get("category") in ("user_fault", "platform_fault"):
        return MeshFailure(str(error["category"]), str(error.get("cause")), text)
    if text.startswith(MISMATCH):
        if reference.software.kernel is None:
            return MeshFailure("platform_fault", "imported_before_engine", IMPORTED_BEFORE)
        return MeshFailure(
            "platform_fault",
            "topology_mismatch",
            f"The model read for meshing differs from the geometry's topology ({text}). This is "
            "a fault in ClearFEA, not in your geometry; the mesh uses no solver time.",
        )
    if error.get("part_cap"):
        rows = error["part_cap"]
        worst = max(rows, key=lambda row: float(row.get("estimate") or row.get("count") or 0))
        name = worst.get("name") or worst.get("label") or "one body"
        return MeshFailure(
            "user_fault",
            "mesh_too_large",
            f"With a mesh size of {size_text}, {name} would get more than the "
            f"{ENGINE_TETS_PER_BODY:,} elements ClearFEA meshes in one body. Make the mesh "
            "sizes larger.",
        )
    if not text:
        return importing.PlatformFault(
            "engine_crashed",
            f"The meshing engine stopped without a result (exit code {outcome.returncode}). "
            "This is a fault in ClearFEA; the mesh uses no solver time. Try again later.",
        )
    if text.split(":", 1)[0] in _CODE_ERRORS:
        return importing.PlatformFault("engine_error", f"The meshing engine failed: {text}")
    return MeshFailure(
        "user_fault",
        "mesher_failed",
        f"The part could not be meshed with a mesh size of {size_text}. Try a smaller mesh size; "
        "if that fails too, the geometry may have faces that are broken or very small, which "
        "you can repair in your CAD system.",
    )


def _finish_failure(outcome: child.Outcome) -> Exception:
    error = outcome.error or {}
    category = error.get("category")
    message = str(error.get("error") or "")
    if category in ("user_fault", "platform_fault"):
        return MeshFailure(str(category), str(error.get("cause")), message)
    reason = message or f"exit code {outcome.returncode}"
    return importing.PlatformFault(
        "adapter_error", f"ClearFEA could not read the engine's mesh: {reason}"
    )


def _quiet(event: dict[str, Any]) -> None:
    return None


def write_job(
    model: Path,
    reference: Topology,
    job_dir: Path,
    out_dir: Path,
    *,
    prepared: bool,
    scaling: float,
    size: float,
    unit: str,
    order: int,
    local: tuple[LocalSize, ...],
) -> dict[str, Any]:
    """The mesh job folder: the model, the topology, the engine's input.json (checked by the
    allow-list) and ClearFEA's clearfea-mesh.json."""
    job_dir.mkdir(parents=True, exist_ok=True)
    name = allow.PREPARED_MODEL if prepared else "model.step"
    source = job_dir / name
    if model.resolve() != source.resolve():
        shutil.copyfile(model, source)
    options = reference.healing.options if reference.healing is not None else NO_HEALING
    if prepared:
        healing = prepared_healing()
    else:
        try:
            detection = detect_length_unit(source.read_text(encoding="utf-8", errors="replace"))
        except StepFormatError:
            raise MeshFailure(
                "platform_fault", "not_step", "The geometry's stored file is not a STEP file."
            ) from None
        healing = importing.healing(importing.engine_scale(detection, scaling), options)
    topology_path = job_dir / "topology.json"
    topology_path.write_text(json.dumps(document(reference)), encoding="utf-8")
    engine_input = {
        "source_path": str(source),
        "filename": name,
        "settings": engine_settings(size, order, local, healing),
        "out_dir": str(job_dir / "out"),
        "mode": "mesh",
        "body_names": {str(b.tag): b.name or f"body {b.tag}" for b in reference.bodies},
        "mesh_name": "mesh",
        # The route the import's report took: the engine's kernel, one body per solid.
        "route": {"path": "ocp", "instanced": False},
        "max_tets_per_part": ENGINE_TETS_PER_BODY,
    }
    allow.check_mesh_job(engine_input, prepared=prepared)
    (job_dir / "input.json").write_text(json.dumps(engine_input), encoding="utf-8")
    ours = {
        "topology": str(topology_path),
        "scaling": reference.scaling,
        # Gmsh reads the model on its own unless the import healed it (`mesh_engine.py`).
        "independent": prepared or not options_on(options),
        "independentScaling": 1.0 if prepared else scaling,
        "order": order,
        "sizeText": _length(size, unit),
        "out_dir": str(out_dir),
        "bodySizes": body_sizes(local),
    }
    (job_dir / MESH_INPUT).write_text(json.dumps(ours), encoding="utf-8")
    return engine_input


def mesh_preparation(
    model: Path,
    reference: Topology,
    out_dir: Path,
    *,
    prepared: bool = False,
    scaling: float,
    size: float,
    unit: str,
    order: int,
    local: tuple[LocalSize, ...] = (),
    on_event: Events = _quiet,
    stopped: Callable[[], bool] = lambda: False,
    job_dir: Path | None = None,
) -> MeshOutput:
    """Meshes the preparation whose model is ``model`` and whose topology is ``reference``.

    ``prepared``: ``model`` is a prepare job's ``model.brep``; otherwise it is the geometry's
    STEP file, read at ``scaling`` with the healing options in ``reference``. ``size`` and the
    ``local`` sizes are in metres; ``unit`` is the unit the user entered the size in, for
    messages. Writes mesh.bin and display.bin into ``out_dir``. Raises MeshFailure when the mesh
    cannot be made or a check fails, importing.PlatformFault when the engine or ClearFEA's child
    fails for no reason of the user's, allow.Refused for a held-back capability, and
    child.Stopped when ``stopped`` answers True while a child runs.
    """
    check_local(reference, size, unit, local)
    check_size(reference, size, unit, local)
    job_dir = job_dir or out_dir / "engine"
    write_job(
        model,
        reference,
        job_dir,
        out_dir,
        prepared=prepared,
        scaling=scaling,
        size=size,
        unit=unit,
        order=order,
        local=local,
    )
    outcome = child.run(ENGINE, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _engine_failure(outcome, reference, _length(size, unit))
    # The engine's own solver deck is written by its worker and never read (SPEC 4.9): the deck
    # is the deck generator's alone.
    (job_dir / "out" / "mesh.inp").unlink(missing_ok=True)
    outcome = child.run(FINISH, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _finish_failure(outcome)
    assert outcome.result is not None
    return MeshOutput(
        MeshResult.model_validate(outcome.result["mesh"]),
        out_dir / "mesh.bin",
        out_dir / "display.bin",
    )
