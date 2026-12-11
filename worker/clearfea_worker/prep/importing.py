# SPDX-License-Identifier: AGPL-3.0-or-later
"""The import job through the engine (SPEC 3.1, 3.6, 4.9; M20.2a, ADR-215).

ClearFEA still decides what the file's numbers mean (the declared unit and the scaling the user
confirmed, ADR-023 and ADR-024); the engine reads the file through its kernel, hands it to Gmsh
with a verified tag map, reports its topology and tessellates it for display; ClearFEA's child
(`finish.py`) verifies that report against the model and writes ClearFEA's files.

Units: the engine imports in metres, asked for with its target unit "m", as the import asked Gmsh
for metres before (``Geometry.OCCTargetUnit``). The one factor the adapter works out itself is
for a file that declares no length unit: the kernel reads it in millimetres where Gmsh read it in
metres (ADR-024), so the scale given to the engine makes up the difference, from the units table.
"""

import json
import math
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..geometry.importer import ImportFailure, ImportOutput, scaling_for
from ..geometry.step_units import Detection, StepFormatError, detect_length_unit
from ..spec.geometry_schema import ImportResult, UnitReading
from ..units import to_si
from . import allow, child
from .finish import CLEARFEA_INPUT

#: The engine's geometry worker, started as `python -m` in a child process (SPEC 4.9 item 1).
GEOMETRY_WORKER = "mesh0_mesher.worker.geometry_worker"
#: ClearFEA's child that checks the hand-over and writes ClearFEA's files.
FINISH = "clearfea_worker.prep.finish"
#: The engine's default distance for reporting two bodies as having a gap, in millimetres
#: (its HealingSettings.gap_tolerance, in its default unit); kept at that size in metres.
ENGINE_GAP_MM = 0.1
#: The unit the kernel reads a STEP file in when the file declares none (OpenCASCADE's
#: xstep.cascade.unit, which the engine leaves at its default).
KERNEL_UNDECLARED_UNIT = "mm"


class PlatformFault(Exception):
    """The import failed for a reason that is ClearFEA's, not the file's."""

    def __init__(self, cause: str, message: str) -> None:
        super().__init__(message)
        self.cause = cause
        self.message = message


Events = Callable[[dict[str, Any]], None]


def engine_scale(detection: Detection, scaling: float) -> float:
    """The engine's scale_factor that gives the model in metres, as ``Geometry.OCCScaling``
    ``scaling`` with ``Geometry.OCCTargetUnit`` "M" gave it before the engine.

    The kernel reads a file that declares a unit in that unit, as Gmsh did; a file that declares
    none it reads in millimetres, where Gmsh read it in metres.
    """
    assert detection.reading_factor is not None
    kernel_reading = (
        detection.reading_factor
        if detection.found
        else to_si(1.0, KERNEL_UNDECLARED_UNIT, "length")
    )
    return scaling * detection.reading_factor / kernel_reading


def healing(scale_factor: float) -> dict[str, Any]:
    """The engine's import settings for the workbench (its HealingSettings).

    Every healing option of SPEC 3.1 is off until M20.2b makes them a choice per import; bodies
    are never merged or fragmented (touching bodies are bonded, M4.2); the file is read by the
    engine's kernel, and large-assembly mode, which would take the instanced path, is off (4.12).
    """
    return {
        "enabled": False,
        "fix_degenerated": False,
        "fix_small_edges": False,
        "fix_small_faces": False,
        "sew_faces": False,
        "make_solids": False,
        "remove_duplicates": False,
        "conformal_assembly": False,
        "source_unit": "auto",
        "target_unit": "m",
        "scale_factor": scale_factor,
        "gap_tolerance": to_si(ENGINE_GAP_MM, "mm", "length"),
        "large_assembly": "off",
        "kernel": "ocp",
    }


def _read_unit(step: Path, confirmed_unit: str | None) -> tuple[Detection, float, UnitReading]:
    text = step.read_text(encoding="utf-8", errors="replace")
    try:
        detection = detect_length_unit(text)
    except StepFormatError:
        raise ImportFailure(
            "not_step",
            "The file is not a STEP file: it does not start with ISO-10303-21 or has no DATA "
            "section. Export the part from your CAD system as STEP (.step or .stp).",
        ) from None
    scaling = scaling_for(detection, confirmed_unit)
    unit = UnitReading(
        declared=detection.declared,
        detected_unit=detection.unit.symbol if detection.unit else None,
        problem=detection.problem,
        reading_factor=detection.reading_factor,
    )
    return detection, scaling, unit


def write_job(step: Path, job_dir: Path, out_dir: Path, scale_factor: float) -> dict[str, Any]:
    """The engine's job folder: the model and its ``input.json``, checked by the allow-list."""
    job_dir.mkdir(parents=True, exist_ok=True)
    source = job_dir / "model.step"
    if step.resolve() != source.resolve():
        shutil.copyfile(step, source)
    document = {
        "source_path": str(source),
        "filename": "model.step",
        "healing": healing(scale_factor),
        "out_dir": str(job_dir / "out"),
        # One thread: the same input gives the same tessellation (ADR-023).
        "threads": 1,
        "operations": [],
    }
    allow.check_geometry_job(document)
    (job_dir / "input.json").write_text(json.dumps(document), encoding="utf-8")
    return document


def _engine_failure(outcome: child.Outcome) -> Exception:
    """What a failed run of the engine's geometry worker means for the job."""
    error = outcome.error or {}
    text = str(error.get("error") or "")
    if text.startswith("HandoffError"):
        return PlatformFault(
            "handover_mismatch",
            "The engine's kernel and Gmsh did not agree on the model's entities "
            f"({text}). This is a fault in ClearFEA, not in your file. Try the upload again later.",
        )
    if text.startswith("KernelError"):
        # The kernel reads the file first; its error says the file gave it nothing to read.
        return ImportFailure(
            "step_unreadable",
            "The file could not be read as a STEP model. Check that the file is complete, then "
            "export it again from your CAD system.",
        )
    if not text:
        return PlatformFault(
            "engine_crashed",
            f"The meshing engine stopped without a result (exit code {outcome.returncode}). "
            "This is a fault in ClearFEA; try the upload again later.",
        )
    return PlatformFault("engine_error", f"The meshing engine failed: {text}")


def _finish_failure(outcome: child.Outcome) -> Exception:
    error = outcome.error or {}
    category = error.get("category")
    message = str(error.get("error") or "")
    if category == "user_fault":
        return ImportFailure(str(error.get("cause")), message)
    if category == "platform_fault":
        return PlatformFault(str(error.get("cause")), message)
    return PlatformFault(
        "adapter_error",
        f"ClearFEA could not finish the import: {message or f'exit code {outcome.returncode}'}",
    )


def _quiet(event: dict[str, Any]) -> None:
    return None


def run_engine(job_dir: Path, on_event: Events = _quiet, stopped=lambda: False) -> dict[str, Any]:
    """Runs the engine's geometry worker on a written job folder; returns its result event."""
    outcome = child.run(GEOMETRY_WORKER, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _engine_failure(outcome)
    assert outcome.result is not None
    return outcome.result


def run_finish(job_dir: Path, on_event: Events = _quiet, stopped=lambda: False) -> dict[str, Any]:
    """Runs ClearFEA's child on a job folder the engine has finished; returns its summary."""
    outcome = child.run(FINISH, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _finish_failure(outcome)
    assert outcome.result is not None
    return outcome.result


def import_geometry(
    step: Path,
    out_dir: Path,
    confirmed_unit: str | None,
    *,
    on_event: Events = _quiet,
    stopped: Callable[[], bool] = lambda: False,
    job_dir: Path | None = None,
) -> ImportOutput:
    """Imports ``step`` through the engine; writes topology.json and display.bin into ``out_dir``.

    ``confirmed_unit`` is the unit the user says the file is in, or None to read the file as it
    is. Raises ImportFailure when the file is the problem, PlatformFault when ClearFEA is,
    allow.Refused when the job asks for a held-back capability, and child.Stopped when
    ``stopped`` answers True while a child runs. ``on_event`` receives every event of both
    children. The engine's job folder is ``job_dir`` (``out_dir / "engine"`` by default).
    """
    detection, scaling, unit = _read_unit(step, confirmed_unit)
    job_dir = job_dir or out_dir / "engine"
    write_job(step, job_dir, out_dir, engine_scale(detection, scaling))
    (job_dir / CLEARFEA_INPUT).write_text(
        json.dumps(
            {
                "out_dir": str(out_dir),
                "unit": unit.model_dump(mode="json", by_alias=True),
                "scaling": scaling,
            }
        ),
        encoding="utf-8",
    )
    result = run_engine(job_dir, on_event, stopped)
    stats = result.get("stats") or {}
    if not stats.get("bodies"):
        raise ImportFailure(
            "no_solids",
            "The file contains no solid bodies. ClearFEA analyses solids only; export "
            "the part as a solid body, not as surfaces.",
        )
    summary = run_finish(job_dir, on_event, stopped)
    size = float(summary["size"])
    if not math.isfinite(size) or size <= 0:
        raise PlatformFault("adapter_error", f"The imported model has no size ({size}).")
    return ImportOutput(
        ImportResult(
            unit=unit,
            scaling=scaling,
            bodies=int(summary["bodies"]),
            faces=int(summary["faces"]),
            size=size,
            bbox=summary["bbox"],
            display_triangles=int(summary["triangles"]),
        ),
        out_dir / "topology.json",
        out_dir / "display.bin",
    )
