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

from ..geometry.importer import ImportFailure, ImportOutput, scaling_for, supported_units
from ..geometry.step_entities import (
    Missing,
    incomplete_words,
    misplaced,
    missing_entities,
    wrong_kind_words,
)
from ..geometry.step_units import (
    Detection,
    StepFormatError,
    detect_length_unit,
    read_units,
)
from ..spec.geometry_schema import HealingOptions, ImportResult, UnitReading
from ..units import to_si
from . import allow, child
from .finish import CLEARFEA_INPUT
from .recipe import first_recipe
from .references import FACETED_CAUSE
from .report import NO_HEALING, options_on

#: The engine's geometry worker, started as `python -m` in a child process (SPEC 4.9 item 1).
GEOMETRY_WORKER = "mesh0_mesher.worker.geometry_worker"
#: ClearFEA's child that checks the hand-over and writes ClearFEA's files.
FINISH = "clearfea_worker.prep.finish"
#: ClearFEA's child that looks, when the engine's child failed on a file at import, for a
#: reference of the wrong kind in its bodies (M20.44, ADR-277).
REFERENCES = "clearfea_worker.prep.references"
#: Whether the engine's geometry job makes its own display mesh (``tess.m0b``). ClearFEA draws the
#: model itself, in its own child, and never read that file; making it was most of an import's
#: time on a part with small rounds and all of it on some that never finished (M20.34, ADR-264).
ENGINE_DISPLAY = False
#: The engine's default distance for reporting two bodies as having a gap, in millimetres
#: (its HealingSettings.gap_tolerance, in its default unit); kept at that size in metres.
ENGINE_GAP_MM = 0.1
#: The unit the kernel reads a STEP file in when the file declares none (OpenCASCADE's
#: xstep.cascade.unit, which the engine leaves at its default).
KERNEL_UNDECLARED_UNIT = "mm"


class PlatformFault(Exception):
    """The import failed for a reason that is ClearFEA's, not the file's. A mesh job's carries
    its ``evidence`` (`evidence.Evidence`): the step it stopped in (SPEC 4.5, M20.9d)."""

    def __init__(self, cause: str, message: str, evidence: Any = None) -> None:
        super().__init__(message)
        self.cause = cause
        self.message = message
        self.evidence = evidence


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


def healing(scale_factor: float, options: HealingOptions = NO_HEALING) -> dict[str, Any]:
    """The engine's import settings for the workbench (its HealingSettings).

    The five healing options of SPEC 3.1 are the user's choice per import, all off by default
    (M20.2b); the engine's healing pass runs only when one is on, so an import with them all off
    is the model as the kernel read it, as before. Its tolerance stays the engine's (1e-8, here in
    metres, Gmsh's own default for a model in metres). Sewing and making solids act only on a file
    without solids (the engine's rule), so touching bodies are never merged. Bodies are never
    merged or fragmented otherwise (touching bodies are bonded, M4.2); the file is read by the
    engine's kernel, and large-assembly mode, which would take the instanced path, is off (4.12).
    """
    return {
        "enabled": options_on(options),
        "fix_degenerated": options.fix_degenerated,
        "fix_small_edges": options.fix_small_edges,
        "fix_small_faces": options.fix_small_faces,
        "sew_faces": options.sew_faces,
        "make_solids": options.make_solids,
        "remove_duplicates": False,
        "conformal_assembly": False,
        "source_unit": "auto",
        "target_unit": "m",
        "scale_factor": scale_factor,
        "gap_tolerance": to_si(ENGINE_GAP_MM, "mm", "length"),
        "large_assembly": "off",
        "kernel": "ocp",
    }


def incomplete(missing: list[Missing]) -> ImportFailure:
    """The refusal of a file that names entities it does not hold (M20.33, ADR-262).

    OpenCASCADE reads such a file as far as it can, and what comes back can be the model with a
    body left out or with another shape, and a clean check: the entity that is missing may have
    been a solid, the representation a solid stands in, a vertex without which the whole solid is
    left out, or a placement that is then taken as the default one. What the file meant cannot be
    known from it, so an import does not read it at all.
    """
    return ImportFailure(
        "step_unreadable",
        f"The file is incomplete. {incomplete_words(missing)} A model read from it could be a "
        "body short or have another shape than the part, so ClearFEA does not import it. The "
        "file may have been cut short or damaged when it was saved or sent; export it again "
        "from your CAD system.",
    )


def _read_unit(
    step: Path, confirmed_unit: str | None, *, whole: bool = False
) -> tuple[Detection, float, UnitReading]:
    """The file's length unit and the scaling that follows from it. ``whole`` is the import's:
    a STEP file that names entities it does not hold is refused (`incomplete`), and one whose
    bodies are written in a context of no length unit beside a declared one (M20.49, ADR-290,
    `step_units.bodies_without_unit`), before its unit is asked about. Later readings of a stored
    geometry's file read it as its import did."""
    text = step.read_text(encoding="utf-8", errors="replace")
    try:
        detection, unitless = read_units(text) if whole else (detect_length_unit(text), None)
    except StepFormatError:
        raise ImportFailure(
            "not_step",
            "The file is not a STEP file: it does not start with ISO-10303-21 or has no DATA "
            "section. Export the part from your CAD system as STEP (.step or .stp).",
        ) from None
    if whole:
        missing = missing_entities(text)
        if missing:
            raise incomplete(missing)
        wrong = misplaced(text)
        if wrong:
            raise ImportFailure("step_unreadable", wrong_kind_words(wrong))
        if unitless:
            raise ImportFailure(
                "unit_unreadable",
                f"{unitless} ClearFEA cannot tell how the coordinates are scaled. "
                f"Export the file again in one of these units: {supported_units()}.",
            )
    scaling = scaling_for(detection, confirmed_unit)
    unit = UnitReading(
        declared=detection.declared,
        detected_unit=detection.unit.symbol if detection.unit else None,
        problem=detection.problem,
        reading_factor=detection.reading_factor,
    )
    return detection, scaling, unit


def write_job(
    step: Path,
    job_dir: Path,
    out_dir: Path,
    scale_factor: float,
    options: HealingOptions = NO_HEALING,
) -> dict[str, Any]:
    """The engine's job folder: the model and its ``input.json``, checked by the allow-list."""
    job_dir.mkdir(parents=True, exist_ok=True)
    source = job_dir / "model.step"
    if step.resolve() != source.resolve():
        shutil.copyfile(step, source)
    document = {
        "source_path": str(source),
        "filename": "model.step",
        "healing": healing(scale_factor, options),
        "out_dir": str(job_dir / "out"),
        # One thread: the same input gives the same model (ADR-023).
        "threads": 1,
        "operations": [],
        "display": ENGINE_DISPLAY,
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


def no_solids(options: HealingOptions, faces: int) -> ImportFailure:
    """A file without a solid: an open sheet, which blocks (SPEC 3.2), or nothing at all."""
    if not faces:
        return ImportFailure(
            "no_solids",
            "The file contains no solid bodies. ClearFEA analyses solids only; export "
            "the part as a solid body, not as surfaces.",
        )
    if options.sew_faces and options.make_solids:
        return ImportFailure(
            "open_sheet",
            "The file holds surfaces but no solid body, and sewing did not close them into a "
            "solid: they leave an opening (an open sheet). ClearFEA analyses solids only; close "
            "the surfaces in your CAD system, or export the part as a solid body.",
        )
    return ImportFailure(
        "open_sheet",
        "The file holds surfaces but no solid body (an open sheet). ClearFEA analyses solids only. "
        "Upload it again with sewing and making solids among the healing options to try to close "
        "the surfaces into a solid, or export the part as a solid body.",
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


def file_at_fault(
    job_dir: Path, fault: Exception, on_event: Events = _quiet, stopped=lambda: False
) -> Exception:
    """What a failed run of the engine's geometry worker at an import means, or a run that read
    no solid, once ClearFEA's own child has looked at the file (M20.44, ADR-277): the file's
    fault where a reference in what its bodies are made of or placed by is of the wrong kind,
    which can end the engine's process, stop it with Gmsh's words, or leave a single body's file
    with surfaces alone; and where faces of the file are triangles only, with no surface (a
    tessellated body, M20.57), on which the hand-over to Gmsh stops; else ``fault`` as it was. A
    failure of that child keeps ``fault``."""
    outcome = child.run(REFERENCES, job_dir, on_event=on_event, stopped=stopped)
    if outcome.succeeded and outcome.result is not None:
        if outcome.result.get("found"):
            return ImportFailure("step_unreadable", str(outcome.result["words"]))
        if outcome.result.get("faceted"):
            return ImportFailure(FACETED_CAUSE, str(outcome.result["facetedWords"]))
    return fault


def run_finish(job_dir: Path, on_event: Events = _quiet, stopped=lambda: False) -> dict[str, Any]:
    """Runs ClearFEA's child on a job folder the engine has finished; returns its summary."""
    outcome = child.run(FINISH, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _finish_failure(outcome)
    assert outcome.result is not None
    return outcome.result


#: The causes with which ClearFEA's own child refuses an import for the file's own fault, which
#: an imprint passes on (`_imprinted`): a solid not read (M20.33), faces that do not close
#: (M20.45; `finish.GAP_CAUSE`).
FILE_FAULTS = ("step_unreadable", "faces_do_not_close")

#: The folder, in the import's job folder, of the children that imprint an assembly (M20.26).
IMPRINT_FOLDER = "imprint"
#: An import's record of an imprint that was not tried or did not finish (ImportImprint; the
#: tolerance is the second child's to give).
NOTHING_TO_IMPRINT = {"status": "none", "interfaces": 0}
IMPRINT_FAILED = {"status": "left", "interfaces": 0, "leftFor": "failed"}


def _imprinted(
    source: Path,
    out_dir: Path,
    confirmed_unit: str | None,
    options: HealingOptions,
    job_dir: Path,
    as_read: dict[str, Any],
    on_event: Events,
    stopped: Callable[[], bool],
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Imprints the touching bodies of an assembly (SPEC 3.3 "automatic on import", 7.1 item 1;
    M20.26, ADR-253): the file is read again and its bodies cut by each other within the
    detection tolerance (`apply.imprint_base`), and where that cut a face the import's files are
    written from the imprinted model, as a preparation's are from its recipe's (`preparing.py`,
    with a recipe of no steps). Returns what was done (ImportImprint, without its tolerance where
    the children did not get that far) and the second child's summary, or None where the model
    stays as the file has it and the import goes on as before.

    An import never fails for its imprint: whatever goes wrong here leaves the model as read.
    The failures passed on are the file's own (`FILE_FAULTS`): a solid of it that could not be
    read, faces of it that do not close.
    """
    # Here, not at the top: preparing.py is built on this module.
    from . import preparing

    try:
        made = preparing.prepare_geometry(
            source,
            out_dir,
            confirmed_unit,
            first_recipe(options).model_dump(mode="json", by_alias=True),
            on_event=on_event,
            stopped=stopped,
            job_dir=job_dir,
            imprint=preparing.Imprint(),
            as_read=as_read,
        )
    except child.Stopped:
        raise
    except Exception as error:  # noqa: BLE001 - an import never fails for its imprint
        if (
            isinstance(error, ImportFailure)
            and error.cause in FILE_FAULTS
            and (job_dir / CLEARFEA_INPUT).exists()
        ):
            # Not the imprint's failure but the file's: a solid of it could not be read
            # (`finish.unread_words`, M20.33) or its faces leave a gap wider than an import
            # closes (`finish.gap_words`, M20.45), and the model as read would be refused the same.
            # Only ClearFEA's own child says so, and its input is written just before it runs:
            # the engine's "could not be read" of the cut model, earlier, is the imprint's own
            # failure and leaves the model as read, like any other.
            raise
        on_event(
            {
                "event": "log",
                "level": "warning",
                "text": "The bodies could not be imprinted "
                f"({getattr(error, 'message', error)}); the model stays as the file has it",
            }
        )
        return dict(IMPRINT_FAILED), None
    if made.summary is None:
        if (made.imprint or {}).get("leftFor") == "invalid":
            on_event(
                {
                    "event": "log",
                    "level": "warning",
                    "text": "Imprint: the imprinted model did not pass the validity check the "
                    "file as read passes; the model stays as the file has it",
                }
            )
        return made.imprint or dict(IMPRINT_FAILED), None
    if made.imprint is None:
        return dict(IMPRINT_FAILED), None
    return made.imprint, made.summary


def import_geometry(
    step: Path,
    out_dir: Path,
    confirmed_unit: str | None,
    *,
    on_event: Events = _quiet,
    stopped: Callable[[], bool] = lambda: False,
    job_dir: Path | None = None,
    options: HealingOptions | None = None,
    imprint: bool = True,
) -> ImportOutput:
    """Imports ``step`` through the engine; writes topology.json and display.bin into ``out_dir``.

    ``confirmed_unit`` is the unit the user says the file is in, or None to read the file as it
    is. Raises ImportFailure when the file is the problem, PlatformFault when ClearFEA is,
    allow.Refused when the job asks for a held-back capability, and child.Stopped when
    ``stopped`` answers True while a child runs. ``on_event`` receives every event of both
    children. The engine's job folder is ``job_dir`` (``out_dir / "engine"`` by default).
    ``options`` are the healing options of SPEC 3.1, every one off when None.

    The bodies of an assembly that touch are imprinted on each other (M20.26, `_imprinted`),
    unless ``imprint`` is False, which reads the file as an import before M20.26 did and writes
    no record of an imprint (for the tests of what such a geometry still does).

    A file is imported whole or not at all (M20.33, ADR-262): one that names entities it does
    not hold is refused before anything is read from it (`incomplete`), and one of whose solids
    the kernel could not read is refused rather than made without that body
    (`finish.unread_words`). So is one in which a reference that a body is made of or placed by
    is of the wrong kind (M20.44, ADR-277): a placement by its text, before anything is read
    (`step_entities.misplaced`); anything else by OpenCASCADE's check of the file in ClearFEA's
    finish, or, where the engine's child fails on the file or reads no solid, in a child of its
    own (`file_at_fault`).
    """
    options = options or NO_HEALING
    detection, scaling, unit = _read_unit(step, confirmed_unit, whole=True)
    job_dir = job_dir or out_dir / "engine"
    write_job(step, job_dir, out_dir, engine_scale(detection, scaling), options)
    (job_dir / CLEARFEA_INPUT).write_text(
        json.dumps(
            {
                "out_dir": str(out_dir),
                "unit": unit.model_dump(mode="json", by_alias=True),
                "scaling": scaling,
                "healing": options.model_dump(mode="json", by_alias=True),
                # An import holds the file to every solid it declares (M20.33).
                "import": True,
            }
        ),
        encoding="utf-8",
    )
    clearfea_input = (job_dir / CLEARFEA_INPUT).read_text(encoding="utf-8")
    try:
        result = run_engine(job_dir, on_event, stopped)
    except PlatformFault as fault:
        raise file_at_fault(job_dir, fault, on_event, stopped) from fault
    stats = result.get("stats") or {}
    if not stats.get("bodies"):
        # A damaged reference can leave the file's one solid unread: the file's damage is named
        # where it is one, not an open sheet (second reading of ADR-277).
        raise file_at_fault(
            job_dir, no_solids(options, faces=int(stats.get("faces") or 0)), on_event, stopped
        )
    summary = None
    if imprint:
        record = dict(NOTHING_TO_IMPRINT)
        if int(stats["bodies"]) >= 2:
            as_read = json.loads((job_dir / "out" / "topology.json").read_text())
            record, summary = _imprinted(
                job_dir / "model.step",
                out_dir,
                confirmed_unit,
                options,
                job_dir / IMPRINT_FOLDER,
                as_read,
                on_event,
                stopped,
            )
        if summary is None:
            (job_dir / CLEARFEA_INPUT).write_text(
                json.dumps({**json.loads(clearfea_input), "imprint": record}), encoding="utf-8"
            )
    if summary is None:
        # A model left as the file has it: nothing of a cut model stays among its files.
        (out_dir / "model.brep").unlink(missing_ok=True)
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
