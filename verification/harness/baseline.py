# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine corpus tier's baseline (SPEC 19.5, 20.5; ADR-210 reading 4; M20.1b, ADR-241).

    cd verification && uv run --project ../worker --locked python -m harness.baseline \
        [--light DIR] [--summary FILE] [--write --run URL] RESULTS_DIR ...

Each RESULTS_DIR holds the `results.json` of one run: `harness.corpus` through the adapter (the
committed corpus, or the pilot models with --pilot) or `harness.pilot engine` (the pilot figure
with the engine alone). --light DIR is the same corpus run inside the light lane's limits (one CPU,
4 GB, no swap), which records which parts do not finish there (SPEC 21.1 item 6, for M23.1's
slot table).

Without --write, every row is held to `verification/corpus/baseline.json`, and the exit status is
1 when any is worse than its baseline (the rules are RULES below): the tier "fails on a
regression". A row that is better fails too, until the baseline is written again, on purpose,
from a run that shows it: a better row left unrecorded would let the same part fall back to its
old failure without a finding. Only the engine-alone figure, which is threaded, may rise without
failing (it is listed). With
--write, the sections of the runs given are written into the baseline file (the others are kept)
with the run's address, and `baseline.md`, the table, beside it.

It prints the table with every finding, and with --summary appends it to that file (the CI job's
summary page).
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from harness import corpus, pilot

BASELINE = corpus.CORPUS / "baseline.json"
TABLE = corpus.CORPUS / "baseline.md"
#: A mesh's element count may move this much (the mesh is deterministic on one machine; a
#: different processor may round differently) before the row is a change.
ELEMENTS_BAND = 0.10
#: A row is slower than its baseline when it takes more than this many times as long, plus the
#: allowance (a runner's speed varies from run to run).
TIME_FACTOR = 3.0
TIME_ALLOWANCE_S = 60.0
#: A deck's solve that reaches CalculiX's time limit on one side is only listed when the other side
#: took at least this share of the limit (writing the deck and CalculiX together): the families'
#: rule for a part at its time limit (ADR-263, `robustness.NEAR_LIMIT`), on the pilot share.
SOLVE_NEAR_LIMIT = 2 / 3
#: The engine alone meshes on several threads, so its figure moves a little from run to run (47
#: and 48 of 62 on two machines, the engine's own record): it fails only below this many fewer.
FIGURE_ALLOWANCE = 2
RULES = [
    "an import, preparation or mesh that was ok and no longer is, or that fails for another cause",
    "a body, face or edge count at import that changed",
    f"a mesh's element count more than {ELEMENTS_BAND:.0%} away from its baseline",
    "a quality verdict worse than its baseline (pass, warn, fail)",
    f"a row that takes more than {TIME_FACTOR:g} times its baseline time plus "
    f"{TIME_ALLOWANCE_S:.0f} s",
    "a corpus part that finished inside the light lane and no longer does",
    f"a pilot figure (engine alone) more than {FIGURE_ALLOWANCE} models below its baseline",
    "a pilot model whose deck from ClearFEA's generator CalculiX solved and no longer does, or "
    "that ends otherwise for another cause (a deck that reaches CalculiX's time limit on one side "
    f"and took {SOLVE_NEAR_LIMIT:.0%} of it or more on the other is listed, not held: the "
    "runner's clock), or whose mesh is made and whose deck this run did not solve",
    "a row that is not in the baseline, or a baseline row a full run no longer has",
    "a row better than its baseline, until the baseline is written again from a run that shows it",
]


def stage_record(stage: corpus.Stage | None) -> str | None:
    return None if stage is None else stage.outcome


def record(row: corpus.Row) -> dict[str, Any]:
    """What the baseline keeps of a row; a pilot row also its deck's solve (M20.12)."""
    kept = {
        "part": row.part,
        "import": row.imported.outcome,
        "bodies": row.bodies,
        "faces": row.faces,
        "edges": row.edges,
        "preparation": stage_record(row.prepared),
        "mesh": stage_record(row.meshed),
        "elements": row.elements,
        "verdict": row.verdict or None,
        "seconds": row.seconds,
    }
    if row.solved is not None:
        kept["solve"] = row.solved.outcome
        kept["solveSeconds"] = row.solved.seconds
    return kept


def at_the_clock(was: dict[str, Any], now: dict[str, Any]) -> bool:
    """A solve that changed between ending and CalculiX's time limit, where the side that ended
    took SOLVE_NEAR_LIMIT of the limit or more: the runner's speed, listed and not held, as the
    families hold their parts at a time limit (ADR-263). A quick solve that now reaches the limit
    is held."""
    a, b = was.get("solve"), now.get("solve")
    if a == b or {a, b} != {"ok", "time limit"}:
        return False
    ended = was if a == "ok" else now
    return (ended.get("solveSeconds") or 0.0) >= SOLVE_NEAR_LIMIT * corpus.SOLVE_LIMIT_S


def light_cell(full: corpus.Row, light: corpus.Row | None) -> str:
    """Whether a part finishes inside the light lane: every job ends as it ends without the
    limits."""
    if light is None:
        return "not run"
    for name, a, b in (
        ("import", full.imported, light.imported),
        ("preparation", full.prepared, light.prepared),
        ("mesh", full.meshed, light.meshed),
    ):
        if (a and a.outcome) != (b and b.outcome):
            return f"no: {name} {b.outcome if b else 'not run'}"
    return f"yes, {light.seconds:.0f} s"


def compare_row(key: str, now: dict[str, Any], was: dict[str, Any] | None) -> tuple[list, list]:
    """(worse, better) findings of one row against its baseline record."""
    worse: list[str] = []
    better: list[str] = []
    if was is None:
        return [f"{key}: not in the baseline"], []
    for stage in ("import", "preparation", "mesh"):
        a, b = was.get(stage), now.get(stage)
        if a == b:
            continue
        if a is None or b is None:
            # A stage that did not run because an earlier one ended otherwise: said there.
            continue
        if a == "ok":
            worse.append(f"{key}: {stage} {b}, was ok")
        elif b == "ok":
            better.append(f"{key}: {stage} ok, was {a}")
        else:
            worse.append(f"{key}: {stage} {b}, was {a}")
    a, b = was.get("solve"), now.get("solve")
    if a is not None and b is None and now.get("mesh") == "ok":
        # The mesh is made and its deck was not solved: a run without the stage (--no-solve, a
        # workflow that leaves it out) would otherwise drop the whole share without a finding.
        worse.append(f"{key}: deck not solved in this run, was {a}")
    if a is not None and b is not None and a != b and not at_the_clock(was, now):
        if a == "ok":
            worse.append(f"{key}: deck {b}, was solved")
        elif b == "ok":
            better.append(f"{key}: deck solved, was {a}")
        else:
            worse.append(f"{key}: deck {b}, was {a}")
    if now.get("import") == "ok" and was.get("import") == "ok":
        counts = [(n, was.get(n), now.get(n)) for n in ("bodies", "faces", "edges")]
        changed = [f"{n} {b} (was {a})" for n, a, b in counts if a != b]
        if changed:
            worse.append(f"{key}: at import " + ", ".join(changed))
    if now.get("mesh") == "ok" and was.get("mesh") == "ok":
        a, b = was.get("elements") or 0, now.get("elements") or 0
        if a and abs(b - a) > ELEMENTS_BAND * a:
            worse.append(f"{key}: {b:,} elements, was {a:,}")
        va, vb = was.get("verdict"), now.get("verdict")
        if va in corpus.VERDICTS and vb in corpus.VERDICTS and va != vb:
            if corpus.VERDICTS.index(vb) > corpus.VERDICTS.index(va):
                worse.append(f"{key}: verdict {vb}, was {va}")
            else:
                better.append(f"{key}: verdict {vb}, was {va}")
    a, b = was.get("seconds") or 0.0, now.get("seconds") or 0.0
    if b > TIME_FACTOR * a + TIME_ALLOWANCE_S:
        worse.append(f"{key}: {b:.0f} s, was {a:.0f} s")
    light_was, light_now = was.get("light"), now.get("light")
    if light_was and light_now and light_now != "not run":
        if light_was.startswith("yes") and not light_now.startswith("yes"):
            worse.append(f"{key}: in the light lane {light_now}, finished there before")
        elif not light_was.startswith("yes") and light_now.startswith("yes"):
            better.append(f"{key}: finishes inside the light lane now")
    return worse, better


def compare_section(
    records: dict[str, dict[str, Any]], section: dict[str, Any] | None, whole: bool
) -> tuple[list, list]:
    worse: list[str] = []
    better: list[str] = []
    section = section or {}
    for key, now in records.items():
        w, b = compare_row(key, now, section.get(key))
        worse += w
        better += b
    if whole:
        gone = [key for key in section if key not in records]
        worse += [f"{key}: in the baseline, not in this run" for key in gone]
    return worse, better


def solve_notes(records: dict[str, dict[str, Any]], section: dict[str, Any] | None) -> list[str]:
    """The pilot rows whose deck's solve changed only at CalculiX's time limit (listed)."""
    notes = []
    for key, now in records.items():
        was = (section or {}).get(key) or {}
        if at_the_clock(was, now):
            notes.append(
                f"{key}: deck {now.get('solve')} this run, {was.get('solve')} in the baseline"
            )
    return notes


def compare_figure(now: dict[str, Any], was: dict[str, Any] | None) -> tuple[list, list, list]:
    """(worse, better, notes) of the engine-alone pilot figure; per model only notes."""
    if not was:
        return ["the pilot figure: not in the baseline"], [], []
    a, b = was["figure"]["solvable"], now["figure"]["solvable"]
    worse, better = [], []
    if b < a - FIGURE_ALLOWANCE:
        worse.append(f"pilot figure (engine alone): {b} solvable, was {a}")
    notes = []
    if b > a:
        # Threaded: a rise is listed, never held (a fall past the allowance is).
        notes.append(f"pilot figure (engine alone): {b} solvable, was {a}")
    for model, row in now["models"].items():
        old = was["models"].get(model)
        if old is not None and old["solvable"] != row["solvable"]:
            state = "solvable" if row["solvable"] else f"not solvable ({row['why']})"
            notes.append(f"{model}: {state} this run, the other way in the baseline")
    return worse, better, notes


def load(results_dir: Path) -> dict[str, Any]:
    return json.loads((results_dir / "results.json").read_text())


def stopped(document: dict[str, Any], what: str) -> str | None:
    """Why a run left only part of its rows, or None when it finished: a pass stopped by a
    limit (the light lane's memory, the job's time) holds every row worse than it should."""
    if document.get("finished", True):
        return None
    return (
        f"{what} stopped after {len(document['rows'])} of {document.get('files', '?')} files: "
        "the rest were not run"
    )


def adapter_records(
    document: dict[str, Any], light: dict[str, Any] | None
) -> tuple[list[corpus.Row], dict[str, dict[str, Any]], dict[str, str] | None]:
    rows = [corpus.row_from(r) for r in document["rows"]]
    records = {r.key: record(r) for r in rows}
    cells = None
    if light is not None:
        by_key = {r.key: r for r in (corpus.row_from(x) for x in light["rows"])}
        cells = {r.key: light_cell(r, by_key.get(r.key)) for r in rows}
        for key, value in cells.items():
            records[key]["light"] = value
    return rows, records, cells


def engine_records(document: dict[str, Any]) -> dict[str, Any]:
    return {
        "figure": document["figure"],
        "models": {
            r["id"]: {"solvable": r["solvable"], "verdict": r["verdict"] or None, "why": r["why"]}
            for r in document["rows"]
        },
    }


def markdown(sections: list[tuple[str, str]]) -> str:
    return "\n\n".join(f"## {title}\n\n{body}" for title, body in sections) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="harness.baseline", description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("results", nargs="+", type=Path, help="folders holding results.json")
    parser.add_argument("--light", type=Path, help="the corpus run inside the light lane")
    parser.add_argument("--baseline", type=Path, default=BASELINE)
    parser.add_argument("--summary", type=Path, help="append the table and findings here")
    parser.add_argument("--write", action="store_true", help="write these sections as the baseline")
    parser.add_argument("--run", default="", help="with --write: the address of the run")
    args = parser.parse_intermixed_args(argv)  # folders before and after --light

    baseline = json.loads(args.baseline.read_text()) if args.baseline.exists() else {}
    light = None
    unfinished: list[str] = []
    if args.light:
        if (args.light / "results.json").exists():
            light = load(args.light)
        else:
            light = {"rows": [], "finished": False, "files": "?"}
        if why := stopped(light, "the corpus inside the light lane"):
            unfinished.append(why)
    sections: list[tuple[str, str]] = []
    worse: list[str] = []
    better: list[str] = []
    notes: list[str] = []
    written: dict[str, Any] = {}
    for folder in args.results:
        document = load(folder)
        if why := stopped(document, str(folder)):
            unfinished.append(why)
        if document["kind"] == "engine-pilot":
            records = engine_records(document)
            written["pilot_engine"] = records
            w, b, n = compare_figure(records, baseline.get("pilot_engine"))
            sections.append(
                (
                    "Pilot models, the engine alone (its own deck, CalculiX)",
                    f"{pilot.summary_line(document['figure'])}\n\n"
                    + pilot.engine_table([pilot.EngineModel(**r) for r in document["rows"]]),
                )
            )
        elif document["kind"] == "adapter":
            name = document["set"]
            with_light = light if name == "corpus" else None
            rows, records, cells = adapter_records(document, with_light)
            written[name] = records
            whole = not document.get("narrowed")
            w, b = compare_section(records, baseline.get(name), whole)
            n = solve_notes(records, baseline.get(name))
            title = "Engine corpus" if name == "corpus" else "Pilot models"
            sections.append(
                (
                    f"{title}, through the adapter",
                    f"{corpus.totals(rows)}\n\n{corpus.table(rows, cells)}",
                )
            )
        else:
            parser.error(f"{folder}: not a run of the corpus tier ({document['kind']})")
        worse += w
        better += b
        notes += n

    worse = unfinished + worse
    if args.write:
        if unfinished:
            print("Not written: " + "; ".join(unfinished), file=sys.stderr)
            return 2
        recorded = {**baseline}
        recorded.update(written)
        recorded["comment"] = (
            "The engine corpus tier's baseline (SPEC 19.5, ADR-210 reading 4, ADR-241), written by "
            "`python -m harness.baseline --write` from the phase-end run named in `run`. A change "
            "that makes a row better is recorded by writing it again from a run that shows it."
        )
        recorded["run"] = args.run or baseline.get("run", "")
        recorded["rules"] = RULES
        ordered = {k: recorded[k] for k in ("comment", "run", "rules") if k in recorded}
        ordered.update({k: v for k, v in recorded.items() if k not in ordered})
        args.baseline.write_text(json.dumps(ordered, indent=1) + "\n")
        text = markdown(sections)
        heading = f"# Engine corpus tier: the baseline\n\nRecorded from {ordered['run']}.\n\n"
        args.baseline.with_suffix(".md").write_text(heading + text)
        print(f"Wrote {args.baseline} and {args.baseline.with_suffix('.md')}")
        return 0

    findings = []
    if worse:
        findings.append(("Worse than the baseline", "\n".join(f"- {x}" for x in worse)))
    if better:
        listed = "\n".join(f"- {x}" for x in better)
        findings.append(("Better than the baseline (write it again to record)", listed))
    if notes:
        listed = "\n".join(f"- {x}" for x in notes)
        findings.append(
            ("Notes (the engine alone, and solves at the time limit: not held)", listed)
        )
    if worse:
        verdict = f"{len(worse)} rows worse than the baseline"
    elif better:
        verdict = f"{len(better)} rows better than the baseline: write it again to record them"
    else:
        verdict = "No row changed from the baseline"
    if worse and better:
        verdict += f", and {len(better)} better (write it again to record them)"
    text = f"{verdict}.\n\n" + markdown(findings + sections)
    print(text)
    if args.summary:
        with args.summary.open("a") as summary:
            summary.write(text)
    return 1 if worse or better else 0


if __name__ == "__main__":
    sys.exit(main())
