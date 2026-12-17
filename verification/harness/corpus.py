# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine corpus tier (SPEC 19.5; M20.1a, ADR-213; M20.1b, ADR-241).

    cd verification && uv run --project ../worker --locked python -m harness.corpus \
        [--out DIR] [--pilot DIR [--no-solve] [--ccx-limit S]] [--engine-alone] [--time-limit S] \
        [A01 H03 ...]

Every STEP file of the engine's committed corpus (`verification/corpus/manifest.json`), or with
--pilot every model of the pilot suite fetched into DIR (`python -m harness.pilot fetch`), goes
through ClearFEA's own adapter, as a user's file does (SPEC 4.9). The adapter's functions are
called directly, not through the worker's job handlers (`jobs.py`), whose parameters, controls and
result schema this tier does not test:

- *import*: the import job's two children and their hand-over check, with no healing option on
  (the import's default), which makes the geometry's first preparation;
- *preparation*: a prepare job applying that preparation's recipe again (version 1, no step), its
  three children and their hand-over check; its bodies, faces and edges must be the import's;
- *mesh*: the mesh job's two children on the first preparation, at SPEC 4.1's defaults (fineness
  5, Mechanical, quadratic tetrahedra, no repair, one thread and the engine's deterministic mode,
  so the same commit gives the same mesh), with its quality verdict of SPEC 4.3;
- *solve*, for the pilot models only (SPEC 19.5's pilot share, 21.1 item 7; M20.12): the mesh
  set up as the engine's pilot check sets up its own (steel on every body, the faces in the
  lowest 2 % of the height held, the model's own weight along -z, the import's bonds tied), its
  deck written by ClearFEA's deck generator (`deck.generate_deck`, as a solve job writes it) and
  solved by CalculiX as the platform runs it (one thread, `solver.solver_environment`), with the
  iterative Cholesky solver a user may choose for a large model, under the pilot check's node cap
  and time limit (`harness.pilot`). --no-solve leaves this stage out.

Each job is stopped at --time-limit seconds (the engine's own job limit by default) and the row
says "time limit". A refusal, a fault and a crash are rows too, with the cause the job names.

With --engine-alone the committed corpus goes through the engine alone instead (M20.1a's run:
the engine's geometry and mesh jobs as child processes, its default settings, every CAD file of
the manifest), which is what the engine's own figures were measured with.

It prints the table and writes it as `results.md` and, with every figure, `results.json` to --out
(default: a new temporary folder, named on exit). Exit status 0 whatever the rows say: the tier
holds the rows to the baseline with `python -m harness.baseline`, and a refused import is the
expected row for a corrupt file.
"""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
WORKER = ROOT / "worker"
CORPUS = ROOT / "verification" / "corpus"
MANIFEST = CORPUS / "manifest.json"
#: Manifest file keys that are not CAD input.
NOT_CAD = {"settings"}
#: The engine's own job time limit (its setting `job_timeout_s`).
TIME_LIMIT_S = 1800
#: The files the workbench takes (SPEC 3.1): the adapter rows hold these only.
STEP_SUFFIXES = {".step", ".stp"}
#: The prep recipe of a first preparation taken without healing (prep-recipe.schema.json).
FIRST_RECIPE = {"version": 1, "steps": []}
#: The order of SPEC 4.3's verdicts, best first.
VERDICTS = ("pass", "warn", "fail")


def corpus_files(only: set[str] | None = None) -> list[tuple[str, str, Path]]:
    """(part id, file key, path) of every CAD file in the manifest, in the manifest's order."""
    manifest = json.loads(MANIFEST.read_text())
    out = []
    for geom in manifest["geometries"]:
        if only and geom["id"] not in only:
            continue
        for key, entry in geom["files"].items():
            if key not in NOT_CAD:
                out.append((geom["id"], key, CORPUS / entry["path"]))
    return out


def first_line(text: str) -> str:
    """The first line of a message, with this checkout's corpus folder taken out."""
    text = (text or "").replace(f"{CORPUS}/", "").strip()
    return text.splitlines()[0][:160] if text else ""


def cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return f"{value:.1f}"
    return str(value)


# ---- through the adapter (M20.1b) ----------------------------------------------------------------


@dataclass
class Stage:
    """One job of a row: ``outcome`` is ``ok``, ``refused: <cause>`` (the file or setup is the
    reason), ``fault: <cause>`` (ClearFEA is), ``time limit``, ``differs from the import`` (a
    preparation whose counts are not the import's) or ``error: <exception>``."""

    outcome: str = ""
    message: str = ""
    seconds: float | None = None

    @property
    def ok(self) -> bool:
        return self.outcome == "ok"


@dataclass
class Row:
    set: str
    part: str
    file: str
    sha256: str = ""
    imported: Stage = field(default_factory=Stage)
    bodies: int | None = None
    faces: int | None = None
    edges: int | None = None
    prepared: Stage | None = None
    prepared_counts: list[int] | None = None
    meshed: Stage | None = None
    elements: int | None = None
    nodes: int | None = None
    verdict: str = ""
    failed_elements: int | None = None
    warned_elements: int | None = None
    #: A pilot model's deck from ClearFEA's generator, solved by CalculiX (M20.12): None when the
    #: stage was not run (the committed corpus, --no-solve, a model that did not mesh).
    solved: Stage | None = None

    @property
    def key(self) -> str:
        return self.file

    @property
    def seconds(self) -> float:
        """The jobs' time: import, preparation and mesh. A pilot row's deck and its solve keep
        their own time in the solve stage, so the baseline's time rule holds the jobs alone."""
        stages = (self.imported, self.prepared, self.meshed)
        return round(sum(s.seconds or 0.0 for s in stages if s is not None), 1)


def outcome_of(exc: BaseException) -> Stage:
    """The stage a job's exception makes, with the cause the job names."""
    from clearfea_worker.prep import allow, child

    message = first_line(str(getattr(exc, "message", "") or exc))
    if isinstance(exc, child.Stopped):
        return Stage("time limit", "")
    if isinstance(exc, allow.Refused):
        return Stage("fault: held_back", message)
    cause = getattr(exc, "cause", None)
    if cause is None:
        return Stage(f"error: {type(exc).__name__}", message)
    category = getattr(exc, "category", None)
    fault = category == "platform_fault" or type(exc).__name__ == "PlatformFault"
    return Stage(f"{'fault' if fault else 'refused'}: {cause}", message)


def _timed(limit_s: float):
    """A deadline ``limit_s`` seconds from now, as a job's ``stopped`` question."""
    deadline = time.monotonic() + limit_s
    return lambda: time.monotonic() > deadline


def _counts(topology: Path) -> tuple[int, int, int]:
    data = json.loads(topology.read_text())
    return len(data["bodies"]), len(data["faces"]), len(data.get("edges") or [])


def run_adapter(
    row: Row,
    path: Path,
    work: Path,
    limit_s: float,
    decks: Path | None = None,
) -> Row:
    """Import, prepare and mesh ``path`` through ClearFEA's adapter; fills ``row``. With
    ``decks``, a mesh that is made is also set up and written by ClearFEA's deck generator into a
    folder of its own there (``write_check_deck``), for ``solve_decks`` to solve once every model
    is meshed."""
    from clearfea_worker.prep import importing, meshing, preparing
    from clearfea_worker.prep.sizing import Sizing
    from clearfea_worker.spec.geometry_schema import Topology

    folder = work / hashlib.sha256(row.key.encode()).hexdigest()[:16]
    shutil.rmtree(folder, ignore_errors=True)
    t0 = time.monotonic()
    try:
        importing.import_geometry(path, folder / "import", None, stopped=_timed(limit_s))
        row.imported = Stage("ok")
    except Exception as exc:  # noqa: BLE001 - every refusal is a row
        row.imported = outcome_of(exc)
    row.imported.seconds = round(time.monotonic() - t0, 1)
    if not row.imported.ok:
        shutil.rmtree(folder, ignore_errors=True)
        return row
    topology = folder / "import" / "topology.json"
    row.bodies, row.faces, row.edges = _counts(topology)

    t0 = time.monotonic()
    try:
        # As the prepare job reads the file: with the imprint its import made (M20.26).
        preparing.prepare_geometry(
            path,
            folder / "prepare",
            None,
            FIRST_RECIPE,
            stopped=_timed(limit_s),
            imprint=preparing.imprint_of(Topology.model_validate_json(topology.read_bytes())),
        )
        counts = list(_counts(folder / "prepare" / "topology.json"))
        row.prepared_counts = counts
        if counts != [row.bodies, row.faces, row.edges]:
            row.prepared = Stage(
                "differs from the import",
                f"bodies, faces, edges {counts}, the import {[row.bodies, row.faces, row.edges]}",
            )
        else:
            row.prepared = Stage("ok")
    except Exception as exc:  # noqa: BLE001
        row.prepared = outcome_of(exc)
    row.prepared.seconds = round(time.monotonic() - t0, 1)
    shutil.rmtree(folder / "prepare", ignore_errors=True)

    reference = Topology.model_validate_json(topology.read_bytes())
    # The unit of the job's messages only: the file's own, or millimetres when it declares none.
    detected = reference.unit.detected_unit
    unit = str(getattr(detected, "value", detected) or "mm")
    t0 = time.monotonic()
    try:
        made = meshing.mesh_preparation(
            path,
            reference,
            folder / "mesh",
            scaling=reference.scaling,
            size=None,
            unit=unit,
            order=2,
            sizing=Sizing(),
            stopped=_timed(limit_s),
        )
        gate = made.result.quality.gate
        row.meshed = Stage("ok")
        row.elements, row.nodes = made.result.elements, made.result.nodes
        row.verdict = str(getattr(gate.verdict, "value", gate.verdict))
        row.failed_elements, row.warned_elements = gate.failed_elements, gate.warned_elements
    except Exception as exc:  # noqa: BLE001
        row.meshed = outcome_of(exc)
    row.meshed.seconds = round(time.monotonic() - t0, 1)
    if decks is not None and row.meshed.ok:
        t0 = time.monotonic()
        try:
            row.solved = write_check_deck(
                folder / "mesh" / "mesh.bin",
                json.loads(topology.read_text()),
                decks / folder.name,
            )
        except Exception as exc:  # noqa: BLE001 - the harness breaking is a row, not a stop
            row.solved = Stage(f"error: {type(exc).__name__}", first_line(str(exc)))
        row.solved.seconds = round(time.monotonic() - t0, 1)
    shutil.rmtree(folder, ignore_errors=True)
    return row


# ---- the pilot share through ClearFEA's deck generator (M20.12) ----------------------------------

#: The share of the height whose faces the check holds: the engine pilot's quick check holds the
#: nodes in the lowest 2 % of the height (harness.pilot.ccx_quick); a setup holds faces, so it
#: holds every face lying wholly in that band, or, where none does, every face reaching into it.
LOWEST_SHARE = 0.02
#: The equation solver: the iterative Cholesky solver a user may choose for a large model, whose
#: element limit on the standard machine (packages/spec/estimator.json, 640,617 nodes of
#: quadratic tetrahedra) is above the quick check's node cap; the direct solvers' limits
#: (210,624 and 239,700) would leave a third of the meshed models out before CalculiX starts.
SOLVER = "iterative_cholesky"
#: Seconds CalculiX may take on one deck: the engine pilot's quick check's time per solver.
SOLVE_LIMIT_S = 300.0


def check_setup(topology: dict[str, Any]) -> dict[str, Any]:
    """The pilot check's setup of a model, as a SimulationSpec: steel (the quick check's E, nu
    and density) on every body, a fixed support on the lowest faces, the model's own weight along
    -z, the import's bonds tied at its detection tolerance, and the iterative solver. Pure."""
    faces = topology["faces"]
    low = min(f["bbox"][2] for f in faces)
    high = max(f["bbox"][5] for f in faces)
    band = low + LOWEST_SHARE * max(high - low, 1e-12)
    held = [f["tag"] for f in faces if f["bbox"][5] <= band]
    if not held:
        held = [f["tag"] for f in faces if f["bbox"][2] <= band]
    zero = {"value": 0, "unit": "g"}
    spec: dict[str, Any] = {
        "version": 1,
        "analysis": "linear_static",
        "geometryId": "pilot-check",
        "bodies": [{"tag": b["tag"], "material": "steel"} for b in topology["bodies"]],
        "materials": [
            {
                "id": "steel",
                "name": "Steel (the pilot check)",
                "model": "isotropic_elastic",
                "youngsModulus": {"value": 210, "unit": "GPa"},
                "poissonsRatio": 0.3,
                "density": {"value": 7850, "unit": "kg/m³"},
            }
        ],
        "supports": [{"id": "held", "type": "fixed", "name": "Lowest faces", "faces": held}],
        "loads": [
            {
                "id": "weight",
                "type": "gravity",
                "name": "Own weight",
                "x": zero,
                "y": zero,
                "z": {"value": -1, "unit": "g"},
            }
        ],
        "mesh": {"size": {"value": 5, "unit": "mm"}},
        "solver": SOLVER,
    }
    bonds = topology.get("bonds") or []
    if bonds:
        spec["bonds"] = [{"faces": sorted(b["faces"]), "status": "detected"} for b in bonds]
        tolerance = topology.get("bondTolerance")
        if tolerance:
            spec["bondDetection"] = {
                "tolerance": {"value": tolerance, "unit": "m"},
                "preparationId": "first",
                "redetected": False,
            }
    return spec


def ccx_answer(work: Path, log: str, exit_code: int | None, diagonal: float) -> str:
    """What a finished CalculiX run says of the deck: "" when it solved (exit 0, no *ERROR, a
    finite displacement field no larger than ten model diagonals), otherwise why not."""
    from tests.mesh0.oracles.ccx_check import parse_frd_disp

    errors = sorted({ln.strip() for ln in log.splitlines() if "*ERROR" in ln})
    findings = list(errors[:2])
    lowered = log.lower()
    if "negative jacobian" in lowered or "nonpositive jacobian" in lowered:
        findings.append("negative Jacobian")
    if "zero pivot" in lowered or "singular" in lowered or "rigid body" in lowered:
        findings.append("singular stiffness")
    if exit_code not in (0, None) and not errors:
        findings.append(f"exit code {exit_code} and no error")
    if not findings:
        shown = parse_frd_disp(work / "job.frd")
        if not shown:
            findings.append("no displacements in the results file")
        else:
            largest = max(sum(c * c for c in v) ** 0.5 for v in shown.values())
            if largest != largest or largest in (float("inf"), float("-inf")):
                findings.append("non-finite displacement")
            elif largest > 10 * diagonal:
                findings.append("displacement over ten model diagonals")
    return "; ".join(findings)


#: The stage of a pilot row whose deck is written and waits for CalculiX (``solve_decks``).
WRITTEN = "deck written"
#: CalculiX runs this many decks side by side once every model is meshed, each on one thread as
#: the platform runs it; with the runner's four processors, one is left for the rest.
SOLVERS_SIDE_BY_SIDE = 3
#: The direct solver is tried first only while the engine pilot's estimate of its memory
#: (harness.pilot.direct_memory_gb) leaves room for the other two decks beside it.
DIRECT_MEMORY_GB = 4.0


def write_check_deck(mesh_bin: Path, topology: dict[str, Any], folder: Path) -> Stage:
    """One pilot model's deck from ClearFEA's generator, written into ``folder`` (``job.inp``, with
    ``check.json``: its nodes, the model's diagonal, the solvers in the order they are tried and
    the setup; and the mesh, for the other solver's deck) for ``solve_decks``: ``deck written``,
    ``refused: over the node cap`` (the quick check's, before anything is written) or
    ``refused: setup_invalid`` (the generator refuses the setup, as a solve job does)."""
    from clearfea_worker.deck import DeckError, generate_deck
    from clearfea_worker.deck.generator import SOLVER_NAMES
    from clearfea_worker.meshing.volume import UnsupportedElements, read_volume_mesh
    from clearfea_worker.spec.simulation_schema import SimulationSpec

    from harness import pilot

    mesh = read_volume_mesh(mesh_bin)
    nodes = mesh.node_count
    if nodes > pilot.CCX_MAX_NODES:
        return Stage(
            "refused: over the node cap",
            f"{nodes:,} nodes, over the quick check's {pilot.CCX_MAX_NODES:,}",
        )
    counts: dict[str, int] = {}
    for body in mesh.bodies:
        name = mesh.element_type(body).name.upper()
        counts[name] = counts.get(name, 0) + mesh.bodies[body][1]
    tets = counts.get("C3D10", 0) + counts.get("C3D4", 0) / 8.0
    direct = set(counts) <= pilot.TET_TYPES and pilot.direct_memory_gb(nodes, tets) < (
        DIRECT_MEMORY_GB
    )
    solvers = ["spooles", SOLVER] if direct else [SOLVER, "spooles"]
    setup = check_setup(topology)
    spec = SimulationSpec.model_validate({**setup, "solver": solvers[0]})
    try:
        deck = generate_deck(spec, mesh)
    except (DeckError, UnsupportedElements) as error:
        return Stage("refused: setup_invalid", first_line(str(error)))
    xyz = mesh.positions
    lows = [min(xyz[i::3]) for i in range(3)]
    highs = [max(xyz[i::3]) for i in range(3)]
    diagonal = sum((b - a) ** 2 for a, b in zip(lows, highs, strict=True)) ** 0.5
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "job.inp").write_text(deck, encoding="utf-8")
    shutil.copyfile(mesh_bin, folder / "mesh.bin")
    facts = {
        "nodes": nodes,
        "diagonal": diagonal,
        "solvers": solvers,
        "names": [SOLVER_NAMES[s] for s in solvers],
        "setup": setup,
    }
    (folder / "check.json").write_text(json.dumps(facts))
    return Stage(WRITTEN, f"{nodes:,} nodes")


def solve_check_deck(folder: Path, limit_s: float) -> Stage:
    """CalculiX on the deck ``write_check_deck`` wrote into ``folder``, one thread, each solver
    stopped at ``limit_s``: the first solver, then the other only when the first gave no answer
    (its time limit, or an end without one *ERROR of CalculiX), as the engine pilot's quick check
    does. The other solver's deck is written by ``generate_deck`` too, from the same setup and
    mesh: no deck is edited here. ``ok``, ``time limit`` (every solver reached ``limit_s``) or
    ``fault: calculix`` with CalculiX's words (a crash on one solver among them)."""
    from clearfea_worker.deck import generate_deck
    from clearfea_worker.meshing.volume import read_volume_mesh
    from clearfea_worker.solver import solver_command, solver_environment
    from clearfea_worker.spec.simulation_schema import SimulationSpec

    facts = json.loads((folder / "check.json").read_text())
    deck = folder / "job.inp"
    why, timed, ended = "", [], []
    for n, (key, solver) in enumerate(zip(facts["solvers"], facts["names"], strict=True)):
        if n:
            spec = SimulationSpec.model_validate({**facts["setup"], "solver": key})
            mesh = read_volume_mesh(folder / "mesh.bin")
            deck.write_text(generate_deck(spec, mesh), encoding="utf-8")
        for stale in ("job.frd", "job.dat"):
            (folder / stale).unlink(missing_ok=True)
        try:
            proc = subprocess.run(
                solver_command(deck, find_ccx()),
                cwd=folder,
                capture_output=True,
                text=True,
                errors="replace",
                timeout=limit_s,
                env=solver_environment(dict(os.environ)),
            )
        except subprocess.TimeoutExpired:
            timed.append(solver)
            why = f"CalculiX did not finish in {limit_s:.0f} s with {' or '.join(timed)}"
            continue
        log = proc.stdout + proc.stderr
        found = ccx_answer(folder, log, proc.returncode, facts["diagonal"])
        if not found:
            return Stage("ok", f"{facts['nodes']:,} nodes, {solver}")
        answered = "*ERROR" in log or proc.returncode == 0
        why = f"{solver}: {found}"
        if answered:
            return Stage("fault: calculix", why)
        ended.append(why)
    if len(timed) == len(facts["solvers"]):
        # Every solver reached the limit: the deck may solve on a faster machine.
        return Stage("time limit", f"{why} ({facts['nodes']:,} nodes)")
    # A solver that ended without an answer (a crash) is the deck's fault even where the other
    # then reached the limit: never a time limit, which the baseline may only list.
    late = f"CalculiX did not finish in {limit_s:.0f} s with {' or '.join(timed)}"
    return Stage("fault: calculix", "; ".join([*ended, *([late] if timed else [])]))


def solve_decks(rows: list[Row], decks: Path, limit_s: float, then: Any = None) -> None:
    """Solves the deck of every row whose deck was written, SOLVERS_SIDE_BY_SIDE at a time, and
    fills each row's solve stage (its seconds: the deck's writing and CalculiX's). ``then`` is
    called after each, for the results to be written as they come."""
    from concurrent.futures import ThreadPoolExecutor, as_completed

    waiting = [r for r in rows if r.solved is not None and r.solved.outcome == WRITTEN]
    folder_of = {id(r): decks / hashlib.sha256(r.key.encode()).hexdigest()[:16] for r in waiting}

    def solve(row: Row) -> tuple[Row, Stage, float]:
        t0 = time.monotonic()
        try:
            stage = solve_check_deck(folder_of[id(row)], limit_s)
        except Exception as exc:  # noqa: BLE001 - the harness breaking is a row, not a stop
            stage = Stage(f"error: {type(exc).__name__}", first_line(str(exc)))
        shutil.rmtree(folder_of[id(row)], ignore_errors=True)
        return row, stage, time.monotonic() - t0

    with ThreadPoolExecutor(SOLVERS_SIDE_BY_SIDE) as pool:
        for done in as_completed([pool.submit(solve, r) for r in waiting]):
            row, stage, seconds = done.result()
            stage.seconds = round((row.solved.seconds or 0.0) + seconds, 1)
            row.solved = stage
            print(f"[solve] {row.file}: {stage.outcome} ({stage.seconds:.1f} s)", flush=True)
            if then is not None:
                then()


def find_ccx() -> str:
    """CalculiX on the path (the CI job installs Ubuntu's `calculix-ccx`)."""
    from tests.mesh0.oracles.ccx_check import find_ccx as found

    ccx = found()
    if ccx is None:
        raise FileNotFoundError("ccx is not installed: the pilot's solve stage needs CalculiX")
    return ccx


def adapter_files(pilot: Path | None, only: set[str] | None) -> list[tuple[str, str, str, Path]]:
    """(set, part, file, path) of every file the adapter rows take: the corpus's STEP files, or
    the fetched pilot models in the fetch list's order."""
    if pilot is None:
        return [
            ("corpus", part, str(path.relative_to(CORPUS)), path)
            for part, _, path in corpus_files(only)
            if path.suffix.lower() in STEP_SUFFIXES
        ]
    from harness import pilot as pilots

    return [
        ("pilot", model.id, f"{model.id}.step", pilot / f"{model.id}.step")
        for model in pilots.models()
        if not only or model.id in only
    ]


def table(rows: list[Row], light: dict[str, str] | None = None) -> str:
    """The corpus table of M20.1b's exit: part, import, preparation, mesh, verdict, time, and the
    light lane when ``light`` (key to its cell) is given."""
    columns = ["Part", "File", "Import", "Bodies / faces", "Preparation", "Mesh", "Elements"]
    solved = any(r.solved is not None for r in rows)
    columns += ["Verdict (failed / warned)"]
    if solved:
        columns.append("Deck solved")
    columns.append("Time s")
    if light is not None:
        columns.append("Light lane")
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for r in rows:
        counts = f"{r.bodies} / {r.faces}" if r.bodies is not None else ""
        verdict = r.verdict and f"{r.verdict} ({r.failed_elements} / {r.warned_elements})"
        cells = [r.part, r.file, r.imported.outcome, counts]
        cells += [r.prepared.outcome if r.prepared else "", r.meshed.outcome if r.meshed else ""]
        cells += [f"{r.elements:,}" if r.elements else "", verdict]
        if solved:
            cells.append(solve_cell(r.solved))
        cells.append(r.seconds)
        if light is not None:
            cells.append(light.get(r.key, ""))
        lines.append("| " + " | ".join(cell(c).replace("|", "/") for c in cells) + " |")
    return "\n".join(lines)


def totals(rows: list[Row]) -> str:
    imported = sum(r.imported.ok for r in rows)
    prepared = sum(bool(r.prepared and r.prepared.ok) for r in rows)
    meshed = sum(bool(r.meshed and r.meshed.ok) for r in rows)
    verdicts = {v: sum(r.verdict == v for r in rows) for v in VERDICTS}
    by_verdict = ", ".join(f"{v} {n}" for v, n in verdicts.items() if n)
    seconds = sum(r.seconds for r in rows)
    share = ""
    if any(r.solved is not None for r in rows):
        solved = sum(bool(r.solved and r.solved.ok) for r in rows)
        share = f"; {solved} solved by CalculiX from ClearFEA's deck generator"
    return (
        f"{len(rows)} files: {imported} imported, {prepared} prepared, {meshed} meshed"
        f" (verdicts: {by_verdict or 'none'}){share}; {seconds:.0f} s in the jobs"
    )


def solve_cell(stage: Stage | None) -> str:
    """The table's cell of a pilot row's solve stage: the outcome, its time (the deck's writing
    and CalculiX's), and for a refusal or a fault the first words of why."""
    if stage is None:
        return ""
    took = f", {stage.seconds:.0f} s" if stage.seconds is not None else ""
    if stage.ok or not stage.message:
        return f"{stage.outcome}{took}"
    return f"{stage.outcome}{took} ({stage.message[:80]})"


def row_from(data: dict[str, Any]) -> Row:
    """A Row from its results.json form."""
    data = dict(data)
    for name in ("imported", "prepared", "meshed", "solved"):
        if data.get(name) is not None:
            data[name] = Stage(**data[name])
    return Row(**data)


def read_rows(results: Path) -> list[Row]:
    return [row_from(r) for r in json.loads(results.read_text())["rows"]]


def run_through_adapter(args: argparse.Namespace, out: Path) -> int:
    files = adapter_files(args.pilot, set(args.parts) or None)
    if not files:
        print("No file matches.", file=sys.stderr)
        return 2
    rows: list[Row] = []
    started = time.monotonic()
    title = "Pilot models" if args.pilot else "Engine corpus"

    def write(finished: bool) -> str:
        """The results so far, written after every part, so a pass that is stopped (the light
        lane's memory limit, the job's time limit) still leaves what it did and says so."""
        summary = totals(rows)
        md = f"# {title}, through the adapter\n\n{summary}\n\n{table(rows)}\n"
        if not finished:
            md += f"\nStopped after {len(rows)} of {len(files)} files.\n"
        (out / "results.md").write_text(md)
        document = {
            "kind": "adapter",
            "set": "pilot" if args.pilot else "corpus",
            "narrowed": bool(args.parts),
            "finished": finished,
            "files": len(files),
            "summary": summary,
            "time_limit_s": args.time_limit,
            "cpus": os.cpu_count(),
            "wall_s": round(time.monotonic() - started, 1),
            "rows": [asdict(r) for r in rows],
        }
        (out / "results.json").write_text(json.dumps(document, indent=1) + "\n")
        return md

    write(finished=False)
    solve = bool(args.pilot) and not args.no_solve
    with tempfile.TemporaryDirectory(prefix="clearfea-corpus-jobs-") as work:
        decks = Path(work) / "decks" if solve else None
        for n, (kind, part, name, path) in enumerate(files, 1):
            row = Row(set=kind, part=part, file=name)
            if not path.exists():
                row.imported = Stage("missing", "the file was not fetched")
            else:
                row.sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
                run_adapter(row, path, Path(work), args.time_limit, decks)
            rows.append(row)
            stages = [row.imported, row.prepared, row.meshed]
            state = row.verdict or next((s.outcome for s in stages if s and not s.ok), "")
            if row.solved is not None:
                state += f", {row.solved.outcome}"
            print(f"[{n}/{len(files)}] {name}: {state} ({row.seconds:.1f} s)", flush=True)
            write(finished=n == len(files) and decks is None)
        if decks is not None:
            # Every model meshed; CalculiX now solves the decks written, a few side by side, so
            # that no mesh shares the processors with a solve and the job keeps its hours.
            solve_decks(rows, decks, args.ccx_limit, then=lambda: write(finished=False))
    md = write(finished=True)
    print()
    print(md)
    print(f"Results in {out}")
    return 0


# ---- the engine alone (M20.1a) -------------------------------------------------------------------


@dataclass
class EngineRow:
    part: str
    file: str
    imported: bool = False
    import_error: str = ""
    bodies: int | None = None
    faces: int | None = None
    import_s: float | None = None
    meshed: bool | None = None
    mesh_error: str = ""
    element_counts: dict[str, int] = field(default_factory=dict)
    elements: int | None = None
    nodes: int | None = None
    verdict: str = ""
    mesh_s: float | None = None


def run_job(
    module: str, job_dir: Path, payload: dict[str, Any], limit_s: int
) -> tuple[dict, float]:
    """One engine job as a child process; its last result or error event and its wall time."""
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "input.json").write_text(json.dumps(payload))
    env = {**os.environ, "PYTHONUNBUFFERED": "1"}
    t0 = time.monotonic()
    try:
        proc = subprocess.run(
            [sys.executable, "-m", f"mesh0_mesher.worker.{module}", str(job_dir)],
            cwd=WORKER,
            capture_output=True,
            text=True,
            env=env,
            timeout=limit_s,
        )
    except subprocess.TimeoutExpired:
        return {"event": "error", "error": f"over the time limit of {limit_s} s"}, limit_s
    seconds = time.monotonic() - t0
    final: dict = {}
    for line in proc.stdout.splitlines():
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if event.get("event") in ("result", "error"):
            final = event
    if not final:
        tail = proc.stderr.strip().splitlines()[-1:] or [f"exit code {proc.returncode}"]
        final = {"event": "error", "error": f"no result (exit code {proc.returncode}): {tail[0]}"}
    return final, seconds


def run_engine(
    part: str, name: str, path: Path, job: Path, limit_s: int
) -> tuple[EngineRow, dict[str, Any]]:
    """``path`` through the engine's geometry job and, when it found bodies, its mesh job, with
    the engine's default settings; the row and the mesh job's result summary."""
    from mesh0_mesher.models import HealingSettings, MeshSettings

    row = EngineRow(part=part, file=name)
    geo_out = job / "geometry"
    result, row.import_s = run_job(
        "geometry_worker",
        job / "geometry-job",
        {
            "source_path": str(path),
            "filename": path.name,
            "healing": HealingSettings().model_dump(),
            "operations": [],
            "out_dir": str(geo_out),
            "threads": 2,
        },
        limit_s,
    )
    if result.get("event") != "result":
        row.import_error = first_line(result.get("error", ""))
        return row, {}
    row.imported = True
    stats = result.get("stats") or {}
    row.bodies, row.faces = stats.get("bodies"), stats.get("faces")
    if not row.bodies:
        return row, {}
    topo = json.loads((geo_out / "topology.json").read_text())
    result, row.mesh_s = run_job(
        "mesh_worker",
        job / "mesh-job",
        {
            "source_path": str(path),
            "filename": path.name,
            "settings": MeshSettings().model_dump(),
            "out_dir": str(job / "mesh"),
            "mode": "mesh",
            "body_names": {str(b["tag"]): b["name"] for b in topo.get("bodies", [])},
            "mesh_name": "corpus",
            "units": topo.get("units", "mm"),
            "route": topo.get("kernel"),
            "prepared_dir": str(geo_out),
        },
        limit_s,
    )
    if result.get("event") != "result":
        row.meshed = False
        row.mesh_error = first_line(result.get("error", ""))
        return row, {}
    summary = result.get("summary") or {}
    row.meshed = True
    row.element_counts = summary.get("element_counts") or {}
    row.elements, row.nodes = summary.get("num_elements"), summary.get("num_nodes")
    row.verdict = (summary.get("gates") or {}).get("verdict", "")
    return row, summary


def run_part(part: str, key: str, path: Path, work: Path, limit_s: int) -> EngineRow:
    row, _ = run_engine(part, str(path.relative_to(CORPUS)), path, work / f"{part}-{key}", limit_s)
    return row


def engine_table(rows: list[EngineRow]) -> str:
    columns = ["Part", "File", "Import", "Bodies", "Mesh", "Element types", "Elements", "Nodes"]
    columns += ["Verdict", "Import s", "Mesh s"]
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for r in rows:
        imported = "ok" if r.imported else f"refused: {r.import_error}"
        if r.meshed is None:
            meshed = ""
        else:
            meshed = "ok" if r.meshed else f"failed: {r.mesh_error}"
        types = ", ".join(f"{k} {v}" for k, v in sorted(r.element_counts.items()))
        cells = [r.part, r.file, imported, r.bodies, meshed, types, r.elements, r.nodes]
        cells += [r.verdict, r.import_s, r.mesh_s]
        lines.append("| " + " | ".join(cell(c).replace("|", "/") for c in cells) + " |")
    return "\n".join(lines)


def engine_totals(rows: list[EngineRow]) -> str:
    imported = sum(r.imported for r in rows)
    meshed = sum(bool(r.meshed) for r in rows)
    tried = sum(r.meshed is not None for r in rows)
    verdicts: dict[str, int] = {}
    for r in rows:
        if r.verdict:
            verdicts[r.verdict] = verdicts.get(r.verdict, 0) + 1
    by_verdict = ", ".join(f"{k} {v}" for k, v in sorted(verdicts.items()))
    seconds = sum((r.import_s or 0) + (r.mesh_s or 0) for r in rows)
    return (
        f"{len(rows)} files: {imported} imported, {meshed} of {tried} meshed"
        f" (verdicts: {by_verdict or 'none'}); {seconds:.0f} s in the engine's jobs"
    )


def run_engine_alone(args: argparse.Namespace, out: Path) -> int:
    files = corpus_files(set(args.parts) or None)
    if not files:
        print("No corpus file matches.", file=sys.stderr)
        return 2
    rows = []
    with tempfile.TemporaryDirectory(prefix="clearfea-corpus-jobs-") as work:
        for n, (part, key, path) in enumerate(files, 1):
            row = run_part(part, key, path, Path(work), args.time_limit)
            rows.append(row)
            took = (row.import_s or 0) + (row.mesh_s or 0)
            state = row.verdict or (
                "refused" if not row.imported else row.mesh_error or "no bodies"
            )
            print(f"[{n}/{len(files)}] {row.file}: {state} ({took:.1f} s)", flush=True)
    summary = engine_totals(rows)
    md = f"# Engine corpus, the engine alone\n\n{summary}\n\n{engine_table(rows)}\n"
    (out / "results.md").write_text(md)
    (out / "results.json").write_text(
        json.dumps(
            {"kind": "engine", "summary": summary, "rows": [asdict(r) for r in rows]}, indent=2
        )
        + "\n"
    )
    print()
    print(md)
    print(f"Results in {out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("parts", nargs="*", help="part or model ids such as A01 H03 (default: all)")
    parser.add_argument("--out", type=Path, help="folder for results.md and results.json")
    parser.add_argument("--pilot", type=Path, help="the folder the pilot models were fetched to")
    parser.add_argument(
        "--engine-alone", action="store_true", help="the committed corpus through the engine alone"
    )
    parser.add_argument("--time-limit", type=int, default=TIME_LIMIT_S, help="seconds per job")
    parser.add_argument(
        "--no-solve", action="store_true", help="the pilot models without the solve stage"
    )
    parser.add_argument(
        "--ccx-limit", type=float, default=SOLVE_LIMIT_S, help="seconds CalculiX may take on a deck"
    )
    args = parser.parse_args(argv)
    if args.engine_alone and args.pilot:
        parser.error("--engine-alone runs the committed corpus; the pilot's is harness.pilot")
    out = args.out or Path(tempfile.mkdtemp(prefix="clearfea-corpus-"))
    out.mkdir(parents=True, exist_ok=True)
    if args.engine_alone:
        return run_engine_alone(args, out)
    return run_through_adapter(args, out)


if __name__ == "__main__":
    raise SystemExit(main())
