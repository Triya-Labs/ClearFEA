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

The import of an assembly runs the same three children with a recipe of no steps (M20.26,
ADR-253): the first child imprints the bodies that touch (`apply.imprint_base`), and where that
cut a face the import's files are written from that model as a preparation's are. A prepare job
on a geometry whose import imprinted it asks the first child for the same imprint, so its steps
act on the model as imported.
"""

import json
import math
import shutil
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..spec.geometry_schema import HealingOptions, Topology
from ..spec.prep_recipe_schema import PrepareResult
from . import allow, child, handover, importing
from .apply import APPLIED, APPLY_INPUT, MODEL
from .finish import CLEARFEA_INPUT
from .recipe import (
    RecipeRefused,
    check_available,
    first_recipe,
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
class Imprint:
    """The reading's own imprint of touching bodies (SPEC 3.3, 7.1; M20.26, ADR-253): asked by an
    import, and by every later reading of the file of a geometry whose import imprinted it."""

    #: Metres. None: the model's default detection tolerance (an import). Otherwise the
    #: tolerance its import asked, from the geometry's topology.json.
    tolerance: float | None = None
    #: The healing options of the import whose imprint is repeated. A reading with the same
    #: options that does not come out imprinted again is a fault in ClearFEA.
    repeats: HealingOptions | None = None


def imprint_of(imported: Topology) -> Imprint | None:
    """The imprint a later reading of a geometry's file repeats, from the topology.json of its
    import: None for a geometry whose import imprinted nothing (one imported before M20.26
    among them), whose file is read as it was then."""
    if imported.imprint is None or imported.imprint.status != "imprinted":
        return None
    return Imprint(
        tolerance=imported.imprint.tolerance,
        repeats=imported.healing.options if imported.healing is not None else None,
    )


@dataclass(frozen=True)
class PrepareOutput:
    result: PrepareResult
    #: The preparation's files; None in a preview, which writes none.
    topology_path: Path | None
    display_path: Path | None
    model_path: Path | None
    #: What the reading did about touching bodies (ImportImprint); None where it was not asked.
    imprint: dict[str, Any] | None = None
    #: The second child's summary (bodies, faces, triangles, size, bbox); None without files.
    summary: dict[str, Any] | None = None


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
    (M20.13a), a step's interfaces, its count of loose faces left out (ADR-243), and the features
    and deviation of a defeature, merge faces or collapse edges step (ADR-294), a defeature's
    volumes body by body and feature by feature (M20.53, ADR-298), and the overlaps a fix of
    interferences found (M22.13, ADR-333) are left out where there are none, the other empty
    values are null."""
    data = result.model_dump(mode="json", by_alias=True)
    for optional in ("displayTriangles", "bondTolerance", "bonds"):
        if data.get(optional) is None:
            data.pop(optional, None)
    for step in data["steps"]:
        for optional in (
            "interfaces",
            "leftOut",
            "features",
            "removedFeatures",
            "keptFeatures",
            "deviation",
            "bodyVolumes",
            "overlaps",
        ):
            if step.get(optional) is None:
                step.pop(optional, None)
        for feature in step.get("features") or []:
            for optional in ("body", "volumeChange"):
                if feature.get(optional) is None:
                    feature.pop(optional, None)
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
    imprint: Imprint | None = None,
    as_read: dict[str, Any] | None = None,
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

    ``imprint``: the reading imprints the bodies that touch before any step (M20.26). ``as_read``
    is given by the import alone, which runs its recipe of no steps here to make its own model:
    the engine's report of the file as read. The job then stops, with no file written, unless the
    reading imprinted the model and the imprinted model checks no worse than the file as read;
    and the file's NS_ names are kept on the faces they became.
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
                "imprint": None if imprint is None else {"tolerance": imprint.tolerance},
            }
        ),
        encoding="utf-8",
    )
    run_apply(job_dir, on_event, stopped)
    applied = json.loads((job_dir / APPLIED).read_text())
    record: dict[str, Any] | None = applied.get("imprint")
    if (
        imprint is not None
        and imprint.repeats is not None
        and imprint.repeats == options
        and (record or {}).get("status") != "imprinted"
    ):
        raise importing.PlatformFault(
            "imprint_not_repeated",
            "The geometry was imported with its touching bodies imprinted, and reading its file "
            "again did not give the same model "
            f"(the imprint came out as {(record or {}).get('status')}). This is a fault in "
            "ClearFEA, not in your file or your recipe. Try again later.",
        )
    if preview and bond_tolerance is None:
        return PrepareOutput(
            _result(applied, True, scaling, None), None, None, None, imprint=record
        )
    if as_read is not None and (record or {}).get("status") != "imprinted":
        return PrepareOutput(
            _result(applied, preview, scaling, None), None, None, None, imprint=record
        )

    # The engine's report of the prepared model, and the hand-over between the two.
    document = {
        "source_path": str(job_dir / MODEL),
        "filename": MODEL,
        "healing": prepared_healing(),
        "out_dir": str(job_dir / "out"),
        "threads": 1,
        "operations": [],
        "display": importing.ENGINE_DISPLAY,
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
    if as_read is not None and invalid_shapes(report) > invalid_shapes(as_read):
        # The import keeps the file as read rather than a cut model the kernel faults.
        assert record is not None
        left = {
            "tolerance": record["tolerance"],
            "status": "left",
            "interfaces": 0,
            "leftFor": "invalid",
        }
        return PrepareOutput(
            _result(applied, preview, scaling, None), None, None, None, imprint=left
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
                    # What its defeature steps changed (M20.10i), for topology.json.
                    "changes": applied.get("changes"),
                    # The import's own model: the file's NS_ names, on the faces they became.
                    "named_selections": applied.get("named_selections")
                    if as_read is not None
                    else None,
                },
                "bond_tolerance": bond_tolerance,
                "imprint": record,
                # The import's own model: the file is held to every solid it declares (M20.33).
                "import": as_read is not None,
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
        imprint=record,
        summary=summary,
    )


def imported_model(
    step: Path,
    job_dir: Path,
    confirmed: tuple[Any, float, Any],
    options: HealingOptions,
    tolerance: float,
    *,
    on_event: Events = _quiet,
    stopped: Callable[[], bool] = lambda: False,
) -> Path:
    """The model of a first preparation whose import imprinted it (M20.26, ADR-253), made again
    from the geometry's STEP file for the mesh job: the first child alone, with a recipe of no
    steps and the import's own imprint. ``confirmed`` is the file's unit as its import took it
    (the detection, the scaling and the unit reading). Returns the BREP file, which the mesh job
    then checks against the preparation's topology.json as it checks any preparation's model.
    Raises importing.PlatformFault when the file does not come out imprinted again."""
    detection, scaling, unit = confirmed
    job_dir.mkdir(parents=True, exist_ok=True)
    source = job_dir / "model.step"
    if step.resolve() != source.resolve():
        shutil.copyfile(step, source)
    recipe = first_recipe(options)
    (job_dir / ENGINE_RECIPE).write_text(json.dumps(to_engine(recipe)), encoding="utf-8")
    (job_dir / APPLY_INPUT).write_text(
        json.dumps(
            {
                "source_path": str(source),
                "healing": importing.healing(importing.engine_scale(detection, scaling), options),
                "prepared_healing": prepared_healing(),
                "recipe": recipe.model_dump(mode="json", by_alias=True),
                "engine_recipe": ENGINE_RECIPE,
                "preview": False,
                "unit": unit.model_dump(mode="json", by_alias=True),
                "scaling": scaling,
                "imprint": {"tolerance": tolerance},
            }
        ),
        encoding="utf-8",
    )
    run_apply(job_dir, on_event, stopped)
    applied = json.loads((job_dir / APPLIED).read_text())
    status = (applied.get("imprint") or {}).get("status")
    if status != "imprinted":
        raise importing.PlatformFault(
            "imprint_not_repeated",
            "The geometry was imported with its touching bodies imprinted, and reading its file "
            f"again did not give the same model (the imprint came out as {status}). This is a "
            "fault in ClearFEA, not in your file or your setup; no solver time is used. Try "
            "again later.",
        )
    return job_dir / MODEL


def invalid_shapes(report: dict[str, Any]) -> int:
    """How many bodies the kernel's validity check faults in the engine's report of a model."""
    check = (report.get("kernel") or {}).get("check") or {}
    return len(check.get("invalid") or [])
