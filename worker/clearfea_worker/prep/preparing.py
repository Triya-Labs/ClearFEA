# SPDX-License-Identifier: AGPL-3.0-or-later
"""The prepare job through the engine (SPEC 3.8 rules 2 to 5, 4.9; M20.3b, ADR-221).

A prepare job applies a prep recipe to a geometry's STEP file and writes the new preparation's
files as the import writes a geometry's: ``topology.json`` (fingerprints, check report, sweep
classes, small features, healing, bonds), ``display.bin`` and, in addition, ``model.brep``, the
kernel's model of the preparation. A preview applies the recipe the same way and writes nothing
but its answer: each step's outcome and the counts of the preparation it would make.

Three children, each given the job folder (``out_dir / "engine"`` by default):

1. ClearFEA's `apply.py` reads the STEP file as the import reads it (with the heal step's
   options), applies the other steps in order and writes the model as a BREP file, read again
   after every step by the engine's own route so that every step acts on a preparation's tags;
2. the engine's geometry worker reports on ``model.brep`` as it reports on an upload (topology,
   validity, sweep classes, small features, gaps), with healing off: the BREP holds the model
   as the recipe made it, in metres. Its report is checked against the model the first child
   wrote, entity by entity within 1e-9 (the hand-over, SPEC 3.6);
3. ClearFEA's `finish.py` reads ``model.brep`` again, verifies the engine's report against it,
   and writes ClearFEA's files, with the names and healing record of the first child and the
   facts the kernel reads from the STEP file.
"""

import json
import math
import shutil
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..spec.prep_recipe_schema import PrepareResult
from . import allow, child, handover, importing
from .apply import APPLIED, APPLY_INPUT, MODEL
from .finish import CLEARFEA_INPUT
from .recipe import (
    RecipeRefused,
    check_available,
    heal_options,
    leaves_loose_faces,
    read_recipe,
    to_engine,
)

#: ClearFEA's child that applies a recipe's steps.
APPLY = "clearfea_worker.prep.apply"
#: The engine's recipe for the steps it has a kind for, as the job translated it (a record).
ENGINE_RECIPE = "recipe.json"

Events = importing.Events


class PrepareFailure(Exception):
    """A prepare job that fails: ``category`` user_fault (a step cannot be applied to this
    geometry) or platform_fault (the recipe is one the workbench should not have sent)."""

    def __init__(self, category: str, cause: str, message: str) -> None:
        super().__init__(message)
        self.category = category
        self.cause = cause
        self.message = message


@dataclass(frozen=True)
class PrepareOutput:
    result: PrepareResult
    #: The preparation's files; None in a preview, which writes none.
    topology_path: Path | None
    display_path: Path | None
    model_path: Path | None


def prepared_healing() -> dict[str, Any]:
    """The engine's settings for reading a prepared model: its BREP file holds the model in
    metres as the recipe made it, healed or not, so nothing is healed or scaled again."""
    settings = importing.healing(1.0)
    settings["source_unit"] = "m"
    return settings


def _quiet(event: dict[str, Any]) -> None:
    return None


def _apply_failure(outcome: child.Outcome) -> Exception:
    error = outcome.error or {}
    category = error.get("category")
    message = str(error.get("error") or "")
    if category in ("user_fault", "platform_fault"):
        return PrepareFailure(str(category), str(error.get("cause")), message)
    return importing.PlatformFault(
        "adapter_error",
        f"ClearFEA could not apply the recipe: {message or f'exit code {outcome.returncode}'}",
    )


def run_apply(job_dir: Path, on_event: Events = _quiet, stopped=lambda: False) -> dict[str, Any]:
    """Runs ClearFEA's child that applies the recipe; returns its summary."""
    outcome = child.run(APPLY, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _apply_failure(outcome)
    assert outcome.result is not None
    return outcome.result


def run_engine(job_dir: Path, on_event: Events = _quiet, stopped=lambda: False) -> dict[str, Any]:
    """Runs the engine's geometry worker on the prepared model; returns its result event."""
    return importing.run_engine(job_dir, on_event, stopped)


def _result(
    applied: dict[str, Any], preview: bool, scaling: float, triangles: int | None
) -> PrepareResult:
    summary = applied["summary"]
    document = {
        "preview": preview,
        "scaling": scaling,
        "bodies": int(summary["bodies"]),
        "faces": int(summary["faces"]),
        "edges": int(summary["edges"]),
        "size": float(summary["size"]),
        "bbox": summary["bbox"],
        "steps": applied["steps"],
    }
    if triangles is not None:
        document["displayTriangles"] = triangles
    return PrepareResult.model_validate(document)


def document(result: PrepareResult) -> dict[str, Any]:
    """The job's result as the schema holds it: the display's triangles, Re-detect's bonds
    (M20.13a), a step's interfaces and its count of loose faces left out (ADR-243) are left out
    where there are none, the other
    empty values are null."""
    data = result.model_dump(mode="json", by_alias=True)
    for optional in ("displayTriangles", "bondTolerance", "bonds"):
        if data.get(optional) is None:
            data.pop(optional, None)
    for step in data["steps"]:
        for optional in ("interfaces", "leftOut"):
            if step.get(optional) is None:
                step.pop(optional, None)
    return data


def prepare_geometry(
    step: Path,
    out_dir: Path,
    confirmed_unit: str | None,
    recipe_data: Any,
    *,
    preview: bool = False,
    on_event: Events = _quiet,
    stopped: Callable[[], bool] = lambda: False,
    job_dir: Path | None = None,
    bond_tolerance: float | None = None,
) -> PrepareOutput:
    """Applies the recipe ``recipe_data`` to the geometry's STEP file ``step``.

    ``confirmed_unit`` is the unit the geometry's import took (None: the file as it is). Unless
    ``preview``, writes topology.json, display.bin and model.brep into ``out_dir``. Raises
    PrepareFailure for a refused recipe (before anything runs) and for a step that cannot be
    applied (not in a preview, whose answer says so step by step), ImportFailure when the file
    cannot be read, importing.PlatformFault when ClearFEA is at fault (a hand-over that does not
    verify among them), and child.Stopped when ``stopped`` answers True while a child runs.

    ``bond_tolerance`` (metres) is Re-detect's (SPEC 7.1, M20.13a): the bonds are found at it
    instead of the default. A preview given one runs the whole recipe as an applied one, since the
    bonds are found on the finished model, and writes its files into ``out_dir`` for the caller to
    read; its answer is still a preview's.
    """
    try:
        recipe = read_recipe(recipe_data)
        check_available(recipe)
    except RecipeRefused as refused:
        raise PrepareFailure("platform_fault", "recipe_refused", refused.message) from None
    options = heal_options(recipe)
    detection, scaling, unit = importing._read_unit(step, confirmed_unit)
    job_dir = job_dir or out_dir / "engine"
    job_dir.mkdir(parents=True, exist_ok=True)
    source = job_dir / "model.step"
    if step.resolve() != source.resolve():
        shutil.copyfile(step, source)
    engine_recipe = to_engine(recipe)
    (job_dir / ENGINE_RECIPE).write_text(json.dumps(engine_recipe), encoding="utf-8")
    (job_dir / APPLY_INPUT).write_text(
        json.dumps(
            {
                "source_path": str(source),
                "healing": importing.healing(importing.engine_scale(detection, scaling), options),
                "prepared_healing": prepared_healing(),
                "recipe": recipe.model_dump(mode="json", by_alias=True),
                "engine_recipe": ENGINE_RECIPE,
                "preview": preview and bond_tolerance is None,
                "unit": unit.model_dump(mode="json", by_alias=True),
                "scaling": scaling,
            }
        ),
        encoding="utf-8",
    )
    run_apply(job_dir, on_event, stopped)
    if preview and bond_tolerance is None:
        applied = json.loads((job_dir / APPLIED).read_text())
        return PrepareOutput(_result(applied, True, scaling, None), None, None, None)

    # The engine's report of the prepared model, and the hand-over between the two.
    document = {
        "source_path": str(job_dir / MODEL),
        "filename": MODEL,
        "healing": prepared_healing(),
        "out_dir": str(job_dir / "out"),
        "threads": 1,
        "operations": [],
    }
    allow.check_geometry_job(document, prepared=True)
    (job_dir / "input.json").write_text(json.dumps(document), encoding="utf-8")
    run_engine(job_dir, on_event, stopped)
    applied = json.loads((job_dir / APPLIED).read_text())
    report = json.loads((job_dir / "out" / "topology.json").read_text())
    problems = handover.mismatches(report, applied["rows"], float(report["diagonal"]))
    if problems:
        raise importing.PlatformFault(
            "handover_mismatch",
            "The engine's report of the prepared model does not describe the model the recipe "
            f"made ({len(problems)} differences, first: {problems[0]}). This is a fault in "
            "ClearFEA, not in your file or your recipe. Try again later.",
        )

    (job_dir / CLEARFEA_INPUT).write_text(
        json.dumps(
            {
                "out_dir": str(out_dir),
                "unit": unit.model_dump(mode="json", by_alias=True),
                "scaling": scaling,
                "healing": options.model_dump(mode="json", by_alias=True),
                "prepared": {
                    "names": applied["names"],
                    "healing": applied["healing"],
                    "facts_path": str(source),
                    "facts_scale": applied["facts_scale"],
                    "changed": applied["changed"],
                    "loose_left_out": leaves_loose_faces(recipe),
                },
                "bond_tolerance": bond_tolerance,
            }
        ),
        encoding="utf-8",
    )
    summary = importing.run_finish(job_dir, on_event, stopped)
    size = float(summary["size"])
    if not math.isfinite(size) or size <= 0:
        raise importing.PlatformFault("adapter_error", f"The prepared model has no size ({size}).")
    model = out_dir / MODEL
    shutil.copyfile(job_dir / MODEL, model)
    return PrepareOutput(
        _result(applied, preview, scaling, None if preview else int(summary["triangles"])),
        out_dir / "topology.json",
        out_dir / "display.bin",
        model,
    )
