# SPDX-License-Identifier: AGPL-3.0-or-later
"""Runs the engine's part corpus through the engine alone (M20.1a, ADR-213; SPEC 19.5).

    cd verification && uv run --project ../worker --locked python -m harness.corpus \
        [--out DIR] [A01 H03 ...]

Every CAD file of `verification/corpus/manifest.json` (the engine's committed corpus, folded in
at the same commit as the engine) goes through the engine's own two jobs, each a child process
started as the engine expects (`python -m mesh0_mesher.worker.<name> <job folder>`, one process
per job because Gmsh keeps global state): the geometry job, with the engine's default healing,
and, when it found bodies, the mesh job, with the engine's default mesh settings. Nothing of
ClearFEA's worker, deck generator or result reader takes part: this is the engine alone, before
the adapter of M20.2a connects it. The engine's job manager is not folded in (ADR-210 reading 5),
so a stage that fails here is not retried as the engine's web service would have retried it.

It prints a table (part, file, import, bodies, mesh, element types, elements, nodes, quality
verdict, seconds) and writes it as `results.md` and, with every figure, `results.json` to --out
(default: a new temporary folder, named on exit). Exit status 0 whatever the rows say: the corpus
tier compares the rows with a baseline (M20.1b), and a refused import is the expected row for a
corrupt file.
"""

import argparse
import json
import os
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


@dataclass
class Row:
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


def first_line(text: str) -> str:
    """The first line of an engine message, with this checkout's corpus folder taken out."""
    text = (text or "").replace(f"{CORPUS}/", "").strip()
    return text.splitlines()[0][:160] if text else ""


def run_part(part: str, key: str, path: Path, work: Path, limit_s: int) -> Row:
    from mesh0_mesher.models import HealingSettings, MeshSettings

    row = Row(part=part, file=str(path.relative_to(CORPUS)))
    job = work / f"{part}-{key}"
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
        return row
    row.imported = True
    stats = result.get("stats") or {}
    row.bodies, row.faces = stats.get("bodies"), stats.get("faces")
    if not row.bodies:
        return row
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
        return row
    summary = result.get("summary") or {}
    row.meshed = True
    row.element_counts = summary.get("element_counts") or {}
    row.elements, row.nodes = summary.get("num_elements"), summary.get("num_nodes")
    row.verdict = (summary.get("gates") or {}).get("verdict", "")
    return row


def cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return f"{value:.1f}"
    return str(value)


def table(rows: list[Row]) -> str:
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


def totals(rows: list[Row]) -> str:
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("parts", nargs="*", help="part ids such as A01 H03 (default: all)")
    parser.add_argument("--out", type=Path, help="folder for results.md and results.json")
    parser.add_argument("--time-limit", type=int, default=TIME_LIMIT_S, help="seconds per job")
    args = parser.parse_args(argv)
    out = args.out or Path(tempfile.mkdtemp(prefix="clearfea-corpus-"))
    out.mkdir(parents=True, exist_ok=True)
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
    summary = totals(rows)
    md = f"# Engine corpus, the engine alone\n\n{summary}\n\n{table(rows)}\n"
    (out / "results.md").write_text(md)
    (out / "results.json").write_text(
        json.dumps({"summary": summary, "rows": [asdict(r) for r in rows]}, indent=2) + "\n"
    )
    print()
    print(md)
    print(f"Results in {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
