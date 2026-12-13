# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine corpus tier (SPEC 19.5; M20.1a, ADR-213; M20.1b, ADR-241).

    cd verification && uv run --project ../worker --locked python -m harness.corpus \
        [--out DIR] [--pilot DIR] [--engine-alone] [--time-limit S] [A01 H03 ...]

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
  so the same commit gives the same mesh), with its quality verdict of SPEC 4.3.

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

    @property
    def key(self) -> str:
        return self.file

    @property
    def seconds(self) -> float:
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


def run_adapter(row: Row, path: Path, work: Path, limit_s: float) -> Row:
    """Import, prepare and mesh ``path`` through ClearFEA's adapter; fills ``row``."""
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
    shutil.rmtree(folder, ignore_errors=True)
    return row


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
    columns += ["Verdict (failed / warned)", "Time s"]
    if light is not None:
        columns.append("Light lane")
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for r in rows:
        counts = f"{r.bodies} / {r.faces}" if r.bodies is not None else ""
        verdict = r.verdict and f"{r.verdict} ({r.failed_elements} / {r.warned_elements})"
        cells = [r.part, r.file, r.imported.outcome, counts]
        cells += [r.prepared.outcome if r.prepared else "", r.meshed.outcome if r.meshed else ""]
        cells += [f"{r.elements:,}" if r.elements else "", verdict, r.seconds]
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
    return (
        f"{len(rows)} files: {imported} imported, {prepared} prepared, {meshed} meshed"
        f" (verdicts: {by_verdict or 'none'}); {seconds:.0f} s in the jobs"
    )


def row_from(data: dict[str, Any]) -> Row:
    """A Row from its results.json form."""
    data = dict(data)
    for name in ("imported", "prepared", "meshed"):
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
    with tempfile.TemporaryDirectory(prefix="clearfea-corpus-jobs-") as work:
        for n, (kind, part, name, path) in enumerate(files, 1):
            row = Row(set=kind, part=part, file=name)
            if not path.exists():
                row.imported = Stage("missing", "the file was not fetched")
            else:
                row.sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
                run_adapter(row, path, Path(work), args.time_limit)
            rows.append(row)
            stages = [row.imported, row.prepared, row.meshed]
            state = row.verdict or next((s.outcome for s in stages if s and not s.ok), "")
            print(f"[{n}/{len(files)}] {name}: {state} ({row.seconds:.1f} s)", flush=True)
            write(finished=n == len(files))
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
