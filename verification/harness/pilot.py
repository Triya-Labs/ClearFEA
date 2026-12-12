# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine's pilot models (SPEC 19.5 and 21.1 item 7; ADR-210 readings 3 and 4; M20.1b, ADR-241).

    cd verification && uv run --project ../worker --locked python -m harness.pilot fetch \
        --out DIR [--only ID,ID]
    cd verification && uv run --project ../worker --locked python -m harness.pilot engine \
        --models DIR [--out DIR] [--time-limit S] [--ccx-limit S] [ID ...]

`fetch` downloads the 62 models of `verification/corpus/pilot.json` from their own repositories
at their pinned commits: it checks each repository's licence text at that commit, each file's
SHA-256 (and its archive's, for a model inside one), its STEP header and the FreeCAD library's
originating-system rule, and writes `SOURCES.md` beside the files with the attribution CC-BY 3.0
asks for. A file that fails a check is not written and the exit status is 1: nothing is ever
substituted, and nothing fetched is committed (CLAUDE.md, "Test models must be ones created for
this project").

`engine` is the pilot figure with the engine alone (ADR-210 reading 4): every model through the
engine's geometry job and mesh job at its default settings (as `harness.corpus --engine-alone`),
the deck its own writer exports checked by the engine's deck validator, and a quick CalculiX run
of it (steel on every element, the nodes in the lowest 2 % of the height held, gravity along -z;
a smoke check of the deck, not of accuracy), as the engine's own pilot benchmark counted it. A
model is *solvable* when it imports, meshes, its deck passes the validator and CalculiX solves it.
It needs `ccx` on the path (the CI job installs Ubuntu's `calculix-ccx`, as the engine's did).
The engine meshes on several threads, so its meshes differ a little from run to run.

The adapter's rows of the same models are `python -m harness.corpus --pilot DIR`.
"""

import argparse
import csv
import hashlib
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from harness import corpus

FETCH_LIST = corpus.CORPUS / "pilot.json"
RAW = "https://raw.githubusercontent.com"
MEDIA = "https://media.githubusercontent.com/media"
#: The suite rule's size limit for one download or archive member.
MAX_BYTES = 64 * 1024 * 1024
#: The engine pilot's quick CalculiX check: time per solver, the node cap, the direct solver's
#: memory rule (run_pilot.py at the engine's commit).
CCX_LIMIT_S = 300
CCX_MAX_NODES = 400_000
DIRECT_MEMORY_LIMIT_GB = 12
DIRECT_MEMORY_FIT = (1.25, 1.14, 0.77)
TET_TYPES = frozenset({"C3D4", "C3D10"})

MIT_GRANT = "Permission is hereby granted, free of charge, to any person obtaining a copy"
MIT_WARRANTY = 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND'
BSD3_MARKS = (
    "Redistribution and use in source and binary forms",
    "Neither the name of the copyright holder",
    'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"',
)


@dataclass(frozen=True)
class Model:
    id: str
    repo: str
    path: str
    sha256: str
    size: int
    category: str
    why: str
    lfs: bool = False
    zip_member: str | None = None
    zip_sha256: str | None = None
    step_parts_id: str | None = None


def fetch_list() -> dict[str, Any]:
    return json.loads(FETCH_LIST.read_text())


def models() -> list[Model]:
    return [Model(**m) for m in fetch_list()["models"]]


# ---- fetch -----------------------------------------------------------------------------------


class CheckFailed(Exception):
    pass


def url_for(repo: dict[str, Any], path: str, lfs: bool = False) -> str:
    return f"{MEDIA if lfs else RAW}/{repo['name']}/{repo['sha']}/{urllib.parse.quote(path)}"


def get(url: str, limit: int = MAX_BYTES, tries: int = 4) -> bytes:
    last: Exception | None = None
    for attempt in range(tries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "clearfea-pilot-fetch"})
            with urllib.request.urlopen(request, timeout=120) as answer:  # noqa: S310 - https only
                data = answer.read(limit + 1)
            if len(data) > limit:
                raise CheckFailed(f"{url}: larger than {limit} bytes")
            return data
        except CheckFailed:
            raise
        except Exception as exc:  # noqa: BLE001 - the network: try again with a pause
            last = exc
            time.sleep(2**attempt)
    raise CheckFailed(f"download failed: {url}: {last}")


def licence_problem(name: str, text: str, kind: str) -> str | None:
    """None when ``text`` is the licence ``kind`` names, else why not."""
    flat = " ".join(text.split())
    if kind == "Apache-2.0":
        ok = "Apache License" in text and "Version 2.0, January 2004" in text
    elif kind == "BSD-3-Clause":
        ok = all(mark in flat for mark in BSD3_MARKS)
    elif kind == "CC-BY-3.0":
        found = re.search(
            r"licensed under the (Creative Commons [^()]*?) license \(SPDX identifier: "
            r"([A-Za-z0-9.-]+)\)",
            flat,
        )
        ok = bool(
            found
            and found.group(1) == "Creative Commons Attribution 3.0 Unported"
            and found.group(2) == "CC-BY-3.0"
            and not any(x in found.group(0) for x in ("ShareAlike", "NonCommercial", "NoDerivs"))
        )
    elif kind == "MIT":
        ok = MIT_GRANT in text and MIT_WARRANTY in text.upper()
    else:
        return f"{name}: unknown licence kind {kind}"
    return None if ok else f"{name} is not the {kind} text"


def check_repo(repo: dict[str, Any], seen: dict[str, str | None]) -> str | None:
    """Why the repository's licence at its pinned commit does not allow this use (None: it does)."""
    if repo["name"] not in seen:
        problems = []
        for name, kind in repo["license_files"]:
            try:
                text = get(url_for(repo, name), limit=1 << 20).decode("utf-8", "replace")
            except CheckFailed as failed:
                problems.append(str(failed))
                continue
            problem = licence_problem(name, text, kind)
            if problem:
                problems.append(problem)
        seen[repo["name"]] = "; ".join(problems) or None
    return seen[repo["name"]]


def step_parts_problem(model: Model, repo: dict[str, Any], data: bytes, cache: dict) -> str | None:
    """step.parts is MIT for the project's own parts only: the catalogue entry names no outside
    source and is not listed as derived, and the file carries no other project's marker."""
    if "catalogue" not in cache:
        parts = json.loads(get(url_for(repo, "catalog/parts.json")))
        by_id = {p["id"]: p for p in parts if isinstance(p, dict) and "id" in p}
        review = get(url_for(repo, "catalog/new-parts-review.csv")).decode("utf-8", "replace")
        derived = {row["id"] for row in csv.DictReader(io.StringIO(review)) if row.get("id")}
        cache["catalogue"] = (by_id, derived)
    by_id, derived = cache["catalogue"]
    entry = by_id.get(model.step_parts_id)
    if entry is None:
        return f"{model.step_parts_id} is not in the catalogue"
    if entry.get("stepSource") or entry.get("productPage"):
        return "the catalogue names an outside source"
    if model.step_parts_id in derived:
        return "listed as derived from a third party"
    if re.search(rb"SPDX-License-Identifier|KiCad|FreeCAD", header(data), re.I):
        return "the STEP header carries another project's marker"
    return None


def header(data: bytes) -> bytes:
    end = data.find(b"ENDSEC;")
    return data[: end if 0 < end < 1 << 20 else 1 << 16]


def fetch_model(model: Model, repo: dict[str, Any], out: Path, cache: dict) -> dict[str, Any]:
    row = {"id": model.id, "file": f"{model.id}.step", "status": "ok", "reason": ""}
    dest = out / row["file"]
    try:
        problem = check_repo(repo, cache.setdefault("licences", {}))
        if problem:
            raise CheckFailed(problem)
        data = None
        if dest.exists() and dest.stat().st_size == model.size:
            cached = dest.read_bytes()
            if hashlib.sha256(cached).hexdigest() == model.sha256:
                data, row["cached"] = cached, True
        if data is None:
            blob = get(url_for(repo, model.path, model.lfs))
            if model.lfs and blob.startswith(b"version https://git-lfs"):
                raise CheckFailed("got a Git LFS pointer, not the file")
            if model.zip_member:
                found = hashlib.sha256(blob).hexdigest()
                if found != model.zip_sha256:
                    raise CheckFailed(f"archive sha256 {found}, pinned {model.zip_sha256}")
                with zipfile.ZipFile(io.BytesIO(blob)) as archive:
                    info = archive.getinfo(model.zip_member)  # this name only
                    if info.file_size > MAX_BYTES:
                        raise CheckFailed(f"archive member of {info.file_size} bytes")
                    data = archive.read(info)
            else:
                data = blob
            found = hashlib.sha256(data).hexdigest()
            if found != model.sha256:
                raise CheckFailed(f"sha256 {found}, pinned {model.sha256}")
        if not data.lstrip(b"\xef\xbb\xbf").startswith(b"ISO-10303-21;"):
            raise CheckFailed("not a STEP file")
        if repo["tier"] == 2:
            name = re.search(rb"FILE_NAME\s*\((.*?)\)\s*;", header(data), re.S)
            if not name or b"'FreeCAD'" not in name.group(1):
                raise CheckFailed("the STEP header does not name FreeCAD as the originating system")
        if model.step_parts_id:
            problem = step_parts_problem(model, repo, data, cache)
            if problem:
                raise CheckFailed(f"not the project's own part: {problem}")
        if not row.get("cached"):
            out.mkdir(parents=True, exist_ok=True)
            part = dest.with_suffix(".part")
            part.write_bytes(data)
            os.replace(part, dest)
        row["size"] = len(data)
    except (CheckFailed, KeyError, zipfile.BadZipFile, ValueError) as failed:
        row["status"], row["reason"] = "not fetched", str(failed)
        dest.unlink(missing_ok=True)
    return row


def sources_md(rows: list[dict[str, Any]], listed: dict[str, Any]) -> str:
    repos = {r["name"]: r for r in listed["repos"]}
    by_id = {m.id: m for m in models()}
    lines = [
        "# Pilot models: sources",
        "",
        "Fetched by `python -m harness.pilot fetch` (ClearFEA, `verification/harness/pilot.py`)",
        "from the list `verification/corpus/pilot.json`. Each repository's licence text was",
        "checked at the pinned commit and each file against its pinned SHA-256. Do not commit",
        "these files.",
        "",
        "| File | Repository | Path | Commit | Licence | Status |",
        "|---|---|---|---|---|---|",
    ]
    for row in rows:
        model = by_id[row["id"]]
        repo = repos[model.repo]
        path = model.path + (f" -> {model.zip_member}" if model.zip_member else "")
        status = row["status"] + (f": {row['reason']}" if row["reason"] else "")
        lines.append(
            f"| `{row['file']}` | [{repo['name']}](https://github.com/{repo['name']}/tree/"
            f"{repo['sha']}) | `{path}` | `{repo['sha'][:12]}` | {repo['license']} | {status} |"
        )
    attributed = [r for r in rows if repos[by_id[r["id"]].repo]["tier"] == 2]
    if attributed:
        lines += [
            "",
            "## Attribution (CC-BY 3.0)",
            "",
            "These files are parts of the [FreeCAD parts library](https://github.com/FreeCAD/"
            "FreeCAD-library), licensed under [Creative Commons Attribution 3.0 Unported]"
            "(https://creativecommons.org/licenses/by/3.0/). Each part is the work of its own "
            "author, named in the history linked beside it. The files are used unchanged.",
            "",
        ]
        for row in attributed:
            model = by_id[row["id"]]
            repo = repos[model.repo]
            history = (
                f"https://github.com/{repo['name']}/commits/{repo['sha']}/"
                f"{urllib.parse.quote(model.path)}"
            )
            lines.append(f"- `{row['file']}`: `{model.path}`, [authors]({history})")
    return "\n".join(lines) + "\n"


def fetch(out: Path, only: set[str]) -> int:
    listed = fetch_list()
    repos = {r["name"]: r for r in listed["repos"]}
    chosen = [m for m in models() if not only or m.id in only]
    unknown = only - {m.id for m in models()}
    if unknown:
        print(f"Unknown model ids: {', '.join(sorted(unknown))}", file=sys.stderr)
        return 2
    cache: dict[str, Any] = {}
    rows = []
    for model in chosen:
        row = fetch_model(model, repos[model.repo], out, cache)
        rows.append(row)
        size = f"{row.get('size', 0) / 1e6:.2f} MB" if row.get("size") else ""
        print(f"{model.id:<36} {row['status']:<12} {size:>9}  {row['reason']}", flush=True)
    out.mkdir(parents=True, exist_ok=True)
    (out / "SOURCES.md").write_text(sources_md(rows, listed))
    missing = [r for r in rows if r["status"] != "ok"]
    print(f"{len(rows) - len(missing)} of {len(rows)} models fetched into {out}")
    return 1 if missing else 0


# ---- the engine alone, its own deck and CalculiX ----------------------------------------------


@dataclass
class EngineModel:
    id: str
    category: str
    imported: bool = False
    meshed: bool = False
    verdict: str = ""
    elements: int | None = None
    nodes: int | None = None
    deck_valid: bool = False
    solved: bool = False
    solvable: bool = False
    why: str = ""
    solver: str = ""
    seconds: float = 0.0


def direct_memory_gb(nodes: int, tetrahedra: float) -> float:
    """The engine pilot's estimate of CalculiX's direct solver's peak memory on a deck of
    quadratic tetrahedra (fitted on 13 of its decks; run_pilot.py at the engine's commit)."""
    a, p, q = DIRECT_MEMORY_FIT
    nodes, tetrahedra = max(float(nodes), 1.0), max(float(tetrahedra), 1.0)
    skin = max(nodes - 1.36 * tetrahedra, 0.04 * nodes)
    return a * (nodes / 1e5) ** p * (tetrahedra / skin) ** q


def solver_plan(nodes: int, counts: dict[str, int]) -> list[str | None]:
    """The solvers of the quick check in order (None: CalculiX's default direct solver): a deck of
    tetrahedra takes the direct one first while its estimate is under the limit, any other deck
    up to 150,000 nodes; the other solver runs only when the first gives no answer."""
    if counts and set(counts) <= TET_TYPES:
        tets = counts.get("C3D10", 0) + counts.get("C3D4", 0) / 8.0
        first = None if direct_memory_gb(nodes, tets) < DIRECT_MEMORY_LIMIT_GB else "ITERATIVE"
    else:
        first = "ITERATIVE" if nodes > 150_000 else None
    return [first, None if first else "ITERATIVE"]


def no_answer(attempt: dict[str, Any]) -> bool:
    """An attempt that says nothing of the deck: the time limit, or the solver ending without one
    `*ERROR` of CalculiX (a signal, out of memory)."""
    return attempt["status"] == "timeout" or (
        attempt["exit"] not in (0, None) and not attempt["errors"]
    )


def ccx_quick(deck: Path, work: Path, limit_s: float) -> tuple[bool, str, str]:
    """The engine pilot's quick CalculiX run of ``deck``: (solved, why not, the solver that
    answered)."""
    from tests.mesh0.oracles.ccx_check import find_ccx, parse_frd_disp
    from tests.mesh0.oracles.common import ELEMENTS
    from tests.mesh0.oracles.inp_parse import parse

    ccx = find_ccx()
    if not ccx:
        return False, "ccx is not installed", ""
    parsed = parse(str(deck))
    if not parsed.blocks or any(ELEMENTS[b.type][3] != 3 for b in parsed.blocks):
        return False, "not a solid deck", ""
    nodes = len(parsed.node_ids)
    if nodes > CCX_MAX_NODES:
        return False, f"{nodes} nodes, over the quick check's {CCX_MAX_NODES}", ""
    z = parsed.coords[:, 2]
    low = z <= float(z.min()) + 0.02 * max(float(z.max() - z.min()), 1e-12)
    held = parsed.node_ids[low]
    diagonal = float(math.dist(parsed.coords.min(axis=0), parsed.coords.max(axis=0)))
    counts: dict[str, int] = {}
    for block in parsed.blocks:
        counts[block.type.upper()] = counts.get(block.type.upper(), 0) + len(block.conn)
    work.mkdir(parents=True, exist_ok=True)
    ids = [int(v) for v in held]
    text = deck.read_text().rstrip() + "\n*NSET, NSET=PILOT_FIX\n"
    text += "\n".join(", ".join(map(str, ids[i : i + 16])) for i in range(0, len(ids), 16))
    text += (
        "\n*MATERIAL, NAME=PILOT_STEEL\n*ELASTIC\n210000., 0.3\n*DENSITY\n7.85e-9\n"
        "*SOLID SECTION, ELSET=EALL, MATERIAL=PILOT_STEEL\n*BOUNDARY\nPILOT_FIX, 1, 3, 0.\n"
    )
    env = {**os.environ, "OMP_NUM_THREADS": "2", "CCX_NPROC_EQUATION_SOLVER": "2"}
    attempt: dict[str, Any] = {}
    log = ""
    for solver in solver_plan(nodes, counts):
        step = "*STEP\n*STATIC" + (", SOLVER=ITERATIVE CHOLESKY" if solver else "")
        step += "\n*DLOAD\nEALL, GRAV, 9810., 0., 0., -1.\n*NODE FILE\nU\n*END STEP\n"
        (work / "job.inp").write_text(text + step)
        for stale in ("job.frd", "job.dat"):
            (work / stale).unlink(missing_ok=True)

        def held_to(gb: float = DIRECT_MEMORY_LIMIT_GB) -> None:
            import resource

            resource.setrlimit(resource.RLIMIT_AS, (int(gb * 2**30),) * 2)

        attempt = {"solver": solver or "direct", "status": "ran", "exit": None, "errors": []}
        try:
            proc = subprocess.run(
                [ccx, "-i", "job"],
                cwd=work,
                capture_output=True,
                text=True,
                timeout=limit_s,
                env=env,
                preexec_fn=None if solver else held_to,  # noqa: PLW1509 - a limit, no lock
            )
            log = proc.stdout + proc.stderr
            attempt["exit"] = proc.returncode
            attempt["errors"] = sorted({ln.strip() for ln in log.splitlines() if "*ERROR" in ln})
        except subprocess.TimeoutExpired:
            attempt["status"] = "timeout"
        if not no_answer(attempt):
            break
    if attempt["status"] == "timeout":
        return False, f"CalculiX did not finish in {limit_s:.0f} s", attempt["solver"]
    findings = list(attempt["errors"][:2])
    lowered = log.lower()
    if "negative jacobian" in lowered or "nonpositive jacobian" in lowered:
        findings.append("negative Jacobian")
    if "zero pivot" in lowered or "singular" in lowered or "rigid body" in lowered:
        findings.append("singular stiffness")
    if no_answer(attempt):
        findings.append(f"the solver ended with exit code {attempt['exit']} and no error")
    if attempt["exit"] == 0 and not attempt["errors"]:
        shown = parse_frd_disp(work / "job.frd") if (work / "job.frd").exists() else {}
        if shown:
            largest = max(math.sqrt(sum(c * c for c in v)) for v in shown.values())
            if not math.isfinite(largest):
                findings.append("non-finite displacement")
            elif attempt["solver"] != "direct" and largest > 10 * diagonal:
                findings.append("displacement over ten model diagonals")
    if attempt["exit"] or findings:
        return False, "CalculiX: " + "; ".join(findings or [f"exit {attempt['exit']}"]), ""
    return True, "", attempt["solver"]


def run_model(model: Model, path: Path, work: Path, limit_s: int, ccx_s: float) -> EngineModel:
    from tests.mesh0.oracles import inp_validate

    row = EngineModel(id=model.id, category=model.category)
    t0 = time.monotonic()
    job = work / model.id
    engine, summary = corpus.run_engine(model.id, path.name, path, job, limit_s)
    row.imported = engine.imported
    row.meshed = bool(engine.meshed)
    row.verdict, row.elements, row.nodes = engine.verdict, engine.elements, engine.nodes
    if not engine.imported:
        row.why = f"import: {engine.import_error}"
    elif not engine.meshed:
        row.why = f"mesh: {engine.mesh_error or 'no bodies'}"
    else:
        deck = job / "mesh" / "mesh.inp"
        if not deck.exists():
            row.why = "the engine wrote no deck"
        else:
            try:
                summary = str(job / "mesh" / "summary.json")
                report = inp_validate.validate(
                    {"inp": str(deck), "summary": summary, "quality": False}
                )
                failed = [c["name"] for c in report.checks if c["status"] == "fail"]
                row.deck_valid = report.status == "pass"
                if not row.deck_valid:
                    row.why = "deck: " + (", ".join(failed[:4]) or report.status)
            except Exception as exc:  # noqa: BLE001 - the validator breaking is a finding
                row.why = f"deck: the validator broke ({type(exc).__name__})"
            if row.deck_valid:
                row.solved, why, row.solver = ccx_quick(deck, job / "ccx", ccx_s)
                row.why = why
    row.solvable = row.deck_valid and row.solved
    row.seconds = round(time.monotonic() - t0, 1)
    shutil.rmtree(job, ignore_errors=True)
    return row


def figure(rows: list[EngineModel]) -> dict[str, Any]:
    """The pilot figure: how many models are solvable, in all and by category."""
    categories: dict[str, list[int]] = {}
    for r in rows:
        tally = categories.setdefault(r.category, [0, 0])
        tally[0] += r.solvable
        tally[1] += 1
    return {
        "solvable": sum(r.solvable for r in rows),
        "models": len(rows),
        "imported": sum(r.imported for r in rows),
        "meshed": sum(r.meshed for r in rows),
        "deck_valid": sum(r.deck_valid for r in rows),
        "verdicts": {v: sum(r.verdict == v for r in rows) for v in corpus.VERDICTS},
        "by_category": {k: f"{s} of {n}" for k, (s, n) in sorted(categories.items())},
    }


def engine_table(rows: list[EngineModel]) -> str:
    lines = [
        "| Model | Category | Import | Mesh | Verdict | Elements | Deck | CalculiX | Solvable "
        "| Time s | Why not |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    yes = {True: "yes", False: "no"}
    for r in rows:
        cells = [r.id, r.category, yes[r.imported], yes[r.meshed], r.verdict]
        cells += [f"{r.elements:,}" if r.elements else "", yes[r.deck_valid], yes[r.solved]]
        cells += [yes[r.solvable], r.seconds, r.why]
        lines.append("| " + " | ".join(corpus.cell(c).replace("|", "/") for c in cells) + " |")
    return "\n".join(lines)


def summary_line(fig: dict[str, Any]) -> str:
    n = fig["models"]
    percent = 100.0 * fig["solvable"] / n if n else 0.0
    return (
        f"{fig['solvable']} of {n} models solvable ({percent:.1f} %): {fig['imported']} imported, "
        f"{fig['meshed']} meshed, {fig['deck_valid']} decks valid"
    )


def run_engine_pilot(args: argparse.Namespace) -> int:
    chosen = [m for m in models() if not args.ids or m.id in args.ids]
    out = args.out or Path(tempfile.mkdtemp(prefix="clearfea-pilot-"))
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="clearfea-pilot-jobs-") as work:
        for n, model in enumerate(chosen, 1):
            path = args.models / f"{model.id}.step"
            if not path.exists():
                row = EngineModel(id=model.id, category=model.category, why="not fetched")
            else:
                row = run_model(model, path, Path(work), args.time_limit, args.ccx_limit)
            rows.append(row)
            state = "solvable" if row.solvable else row.why
            print(f"[{n}/{len(chosen)}] {model.id}: {state} ({row.seconds:.1f} s)", flush=True)
    fig = figure(rows)
    md = (
        "# Pilot models, the engine alone (its own deck, CalculiX)\n\n"
        f"{summary_line(fig)}\n\n{engine_table(rows)}\n"
    )
    (out / "results.md").write_text(md)
    document = {
        "kind": "engine-pilot",
        "set": "pilot",
        "figure": fig,
        "summary": summary_line(fig),
        "cpus": os.cpu_count(),
        "wall_s": round(time.monotonic() - started, 1),
        "rows": [asdict(r) for r in rows],
    }
    (out / "results.json").write_text(json.dumps(document, indent=1) + "\n")
    print()
    print(md)
    print(f"Results in {out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="harness.pilot", description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    get_them = commands.add_parser("fetch", help="download and check the pilot models")
    get_them.add_argument("--out", type=Path, required=True)
    get_them.add_argument("--only", default="", help="comma-separated model ids")
    engine = commands.add_parser("engine", help="the pilot figure with the engine alone")
    engine.add_argument("ids", nargs="*", help="model ids (default: all)")
    engine.add_argument("--models", type=Path, required=True, help="the folder fetched into")
    engine.add_argument("--out", type=Path)
    engine.add_argument("--time-limit", type=int, default=corpus.TIME_LIMIT_S)
    engine.add_argument("--ccx-limit", type=float, default=CCX_LIMIT_S)
    args = parser.parse_args(argv)
    if args.command == "fetch":
        return fetch(args.out, {s.strip() for s in args.only.split(",") if s.strip()})
    args.ids = set(args.ids)
    return run_engine_pilot(args)


if __name__ == "__main__":
    raise SystemExit(main())
