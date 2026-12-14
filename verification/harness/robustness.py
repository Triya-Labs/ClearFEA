# SPDX-License-Identifier: AGPL-3.0-or-later
"""The baselines of the generated part families and of the files from outside the project
(SPEC 19.5, 20.5; ADR-239 item 4; M20.20, ADR-263).

    cd verification && uv run --project ../worker --locked python -m harness.robustness \
        [--summary FILE] [--write [--run URL]] RESULTS_DIR ...

Each RESULTS_DIR holds the `results.json` of one run of `harness.families`: a set of the
generated families, held to `verification/families/baseline.json`, or the files from outside
the project (`--external`), held to `verification/external/outcomes.json`. Each baseline is the
record of what every part did in the run it was written from, failures included: a part that
fails today is a row that must not get worse, not a row left out.

Without --write every row of the run is held to its baseline row, and the exit status is 1 when
a row fails (the rules are RULES below). What fails is a row that is worse; a row that is
better fails too, until its row is written again from a run that shows it, as in the corpus
tier (ADR-241): a part that was fixed and not recorded could fall back to its old failure
without a finding. Two things are listed and never fail. A known limit that does better than
its limit: a known limit fails only when it gets worse. And a part that ended at a time limit
in the run or in the baseline and within a third of that limit in the other: the limits are
on the clock, and such a part ends either way with the machine's load. What its import left
before a later job's clock started, the counts and the check's blocking rows, is still held.
A folder without a results.json that can be read is a run that left no results, and fails.

With --write the rows of the runs given are written into their baseline files. A whole,
finished run of the baseline's set replaces the file, with the run's address. A narrowed run
(some families, sweeps, parts or files) or a smaller set replaces only the rows it ran and
leaves the others, so that a change which makes a few parts better records those few:

    python -m harness.families --set standard --jobs 4 --out DIR damaged units-unit-line
    python -m harness.robustness DIR --write

It prints what changed against the baseline as it was, for the pull request to say. A row is
never written from a run that stopped part way. The tables beside each baseline
(`baseline.md`, `outcomes.md`) are written from the baseline's rows alone, so they follow
every write.

It prints the findings and the run's own tables, and with --summary appends them to that file
(the CI job's summary page).
"""

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

from harness import families

HERE = Path(__file__).resolve().parents[1]
FAMILIES = HERE / "families" / "baseline.json"
OUTSIDE = HERE / "external" / "outcomes.json"
#: The set of the generated families that the phase-end run holds (ADR-239 item 3).
SET = "standard"
#: A part is slower than its baseline when it takes more than this many times as long, plus
#: the allowance: a part of a second or two doubles with nothing wrong.
TIME_FACTOR = 2.0
TIME_ALLOWANCE_S = 30.0
#: A job that ends within this share of its time limit may end past it on another run of the
#: same code: GitHub's runners are not one machine, and one of this task's runs took 1.4 times
#: another's time, job for job (ADR-263 item 7).
NEAR_LIMIT = 1 / 3
#: A mesh's element count this far from its baseline is listed (not held: the time is).
ELEMENTS_BAND = 0.10
TIME_LIMIT = "time limit"
RULES = [
    "a part that met its expectation and no longer does (as expected, then says why or a known "
    "limit, then NOT as expected: any step down)",
    "a part that ends another way than its baseline and is judged the same: a refusal or a "
    "fault whose cause changed, a job that was ok and no longer is",
    "a row of the import's check that blocks the model and did not before",
    "a body, face or edge count at import that changed",
    f"a part that takes more than {TIME_FACTOR:g} times its baseline time plus "
    f"{TIME_ALLOWANCE_S:.0f} s",
    "a known limit that gets worse; one that does better than its limit is listed, not failed",
    "a part that is not in the baseline, a baseline part that a whole run no longer has, or a "
    "part whose file is not the file the baseline ran",
    "a run that stopped part way",
    "a part that does better than its baseline, until its row is written again from a run "
    "that shows it",
    "not held, listed: a part at a time limit on one side and within a third of that "
    "limit on the other (what its import left, the counts and the check's blocking rows, is "
    "still held); a verdict that moved between pass and warn; an element count more "
    f"than {ELEMENTS_BAND:.0%} away",
]
#: How well a row did, by its judgement: lower is better. A known limit that meshes well does
#: as well as any part; a file that says why stands where a known limit does.
RANK = {
    families.AS_EXPECTED: 0,
    families.BETTER: 0,
    families.KNOWN_LIMIT: 1,
    families.SAYS_WHY: 1,
    families.NOT: 2,
}
STAGES = ("import", "prepare", "mesh", "repair")
_MESHED_WELL = re.compile(r"^meshed, (pass|warn)")


# ---- a row's record ------------------------------------------------------------------------------


def record(row: families.Row, place: dict[str, Any] | None = None) -> dict[str, Any]:
    """What a baseline keeps of a row; ``place`` is an outside file's source and path. A job
    that did not run and a figure the part does not have are left out."""
    repaired = row.repaired
    again = None
    if repaired is not None:
        # The second mesh, with repair Automatic: "ok", or what stopped it.
        again = "ok" if repaired["automatic"] is not None else repaired["why"].split(": ", 1)[-1]
    kept: dict[str, Any] = {
        "id": row.id,
        **(place or {"family": row.family, "sweep": row.sweep}),
        "sha256": row.sha256,
        "expected": None if place else row.expected,
        "outcome": row.did,
        "judged": row.judged,
        "import": row.imported.outcome,
        "prepare": row.prepared.outcome if row.prepared is not None else None,
        "mesh": row.meshed.outcome if row.meshed is not None else None,
        "repair": again,
        "blocked": row.blocked or None,
        "bodies": row.bodies,
        "faces": row.faces,
        "edges": row.edges,
        "elements": row.elements,
        "verdict": row.verdict or None,
        "failed_elements": row.failed_elements,
        "warned_elements": row.warned_elements,
        "import_seconds": row.imported.seconds,
        "prepare_seconds": row.prepared.seconds if row.prepared is not None else None,
        "mesh_seconds": row.meshed.seconds if row.meshed is not None else None,
        "repair_seconds": repaired["seconds"] if repaired is not None else None,
        "seconds": row.seconds,
    }
    return {name: value for name, value in kept.items() if value is not None}


def records(folder: Path, document: dict[str, Any]) -> list[dict[str, Any]]:
    """The records of a run's rows, in the run's order."""
    places: dict[str, dict[str, Any]] = {}
    if document["kind"] == "external":
        listed = json.loads((folder / "outcomes.json").read_text())["files"]
        places = {f["id"]: {"source": f["source"], "path": f["path"]} for f in listed}
    return [
        record(row, places[row.id] if places else None)
        for row in (families.row_from(r) for r in document["rows"])
    ]


def end(kept: dict[str, Any]) -> str:
    """How a row ended, with the two verdicts that meet an expectation taken as one."""
    return _MESHED_WELL.sub("meshed", kept["outcome"])


# ---- a row against its baseline ------------------------------------------------------------------


def either_side(now: dict[str, Any], was: dict[str, Any], limits: dict[str, float]) -> str | None:
    """The job that ended at its time limit on one side and within NEAR_LIMIT of it on the
    other, if there is one: such a row ends either way with the machine's load."""
    for stage in STAGES:
        a, b = was.get(stage), now.get(stage)
        if (a == TIME_LIMIT) == (b == TIME_LIMIT):
            continue
        other = was if b == TIME_LIMIT else now
        if (other.get(f"{stage}_seconds") or 0.0) >= (1 - NEAR_LIMIT) * limits[stage]:
            return stage
    return None


def counts_changed(now: dict[str, Any], was: dict[str, Any]) -> list[str]:
    """A count of bodies, faces or edges that changed, where both runs imported the part."""
    if now["import"] != "ok" or was["import"] != "ok":
        return []
    counts = [(n, was.get(n), now.get(n)) for n in ("bodies", "faces", "edges")]
    changed = [f"{n} {y} (was {x})" for n, x, y in counts if x != y]
    return [f"{now['id']}: at import " + ", ".join(changed)] if changed else []


def at_import(now: dict[str, Any], was: dict[str, Any]) -> list[str]:
    """What is worse in what the import left of a part whose later job is on either side of
    its time limit: a count that changed, a row of the check that blocks and did not."""
    worse = counts_changed(now, was)
    newly = set(now.get("blocked") or []) - set(was.get("blocked") or [])
    if newly and now["import"] == "ok" and was["import"] == "ok":
        names = ", ".join(sorted(newly))
        worse.append(f"{now['id']}: the import's check blocks the model on {names}, and did not")
    return worse


def _said(kept: dict[str, Any]) -> str:
    return f"{kept['outcome']} ({kept['judged']})"


def compare_row(
    now: dict[str, Any], was: dict[str, Any] | None, limits: dict[str, float]
) -> tuple[list[str], list[str], list[str]]:
    """(worse, better, notes) of one row against its baseline row."""
    key = now["id"]
    if was is None:
        return [f"{key}: not in the baseline"], [], []
    if now["sha256"] != was["sha256"]:
        return [f"{key}: its file is not the file the baseline ran; write its row again"], [], []
    stage = either_side(now, was, limits)
    if stage is not None:
        note = (
            f"{key}: {now['outcome']}, was {was['outcome']}: the {stage} is at its time limit "
            f"on one side and within a third of it on the other"
        )
        # What the import left is on no later job's clock, and is still held.
        return at_import(now, was), [], [note]
    worse: list[str] = []
    better: list[str] = []
    notes: list[str] = []
    a, b = RANK[was["judged"]], RANK[now["judged"]]
    blocked_was, blocked_now = set(was.get("blocked") or []), set(now.get("blocked") or [])
    if b > a:
        worse.append(f"{key}: {_said(now)}, was {_said(was)}")
    elif b < a:
        text = f"{key}: {_said(now)}, was {_said(was)}"
        if was["judged"] == families.KNOWN_LIMIT:
            notes.append(f"{text}: better than its known limit, not held until written again")
        else:
            better.append(text)
    elif end(now) != end(was):
        worse.append(f"{key}: ends another way: {now['outcome']}, was {was['outcome']}")
    else:
        if blocked_now - blocked_was:
            names = ", ".join(sorted(blocked_now - blocked_was))
            worse.append(f"{key}: the import's check blocks the model on {names}, and did not")
        elif blocked_was - blocked_now:
            names = ", ".join(sorted(blocked_was - blocked_now))
            better.append(f"{key}: the import's check no longer blocks the model on {names}")
        if now.get("verdict") != was.get("verdict"):
            notes.append(f"{key}: verdict {now.get('verdict')}, was {was.get('verdict')}")
    worse += counts_changed(now, was)
    x, y = was.get("seconds") or 0.0, now.get("seconds") or 0.0
    if y > TIME_FACTOR * x + TIME_ALLOWANCE_S:
        worse.append(f"{key}: {y:.0f} s, was {x:.0f} s")
    x, y = was.get("elements") or 0, now.get("elements") or 0
    if x and y and abs(y - x) > ELEMENTS_BAND * x:
        notes.append(f"{key}: {y:,} elements, was {x:,}")
    return worse, better, notes


def limits_of(document: dict[str, Any]) -> dict[str, float]:
    """Each job's time limit in a run or a baseline: a run of the prepare job has the
    import's, and the second mesh of the repair family the mesh's."""
    first, second = float(document["import_limit_s"]), float(document["mesh_limit_s"])
    return {"import": first, "prepare": first, "mesh": second, "repair": second}


def compare(
    now: list[dict[str, Any]], baseline: dict[str, Any], whole: bool, limits: dict[str, float]
) -> tuple[list[str], list[str], list[str]]:
    """(worse, better, notes) of a run's records against a baseline document. ``whole`` says
    the run is of every part the baseline holds, so a part it lacks is gone."""
    worse: list[str] = []
    better: list[str] = []
    notes: list[str] = []
    held = {r["id"]: r for r in baseline.get("parts", [])}
    for kept in now:
        w, b, n = compare_row(kept, held.get(kept["id"]), limits)
        worse += w
        better += b
        notes += n
    if whole:
        ran = {r["id"] for r in now}
        worse += [f"{key}: in the baseline, not in this run" for key in held if key not in ran]
    return worse, better, notes


# ---- the baseline files --------------------------------------------------------------------------


def dump(document: dict[str, Any]) -> str:
    """The baseline file's text: its head, then one part to a line, so that a row written
    again is one changed line. The rows of the outside files are named `files`, as the record
    of M20.19 named them."""
    head = {name: value for name, value in document.items() if name != "parts"}
    text = json.dumps(head, indent=1, ensure_ascii=False)
    rows = ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in document["parts"])
    name = "files" if document["kind"] == "external" else "parts"
    return f'{text[:-2]},\n "{name}": [\n{rows}\n ]\n}}\n'


def counts(rows: list[dict[str, Any]]) -> str:
    """The totals of a baseline's rows, as `harness.families` words a run's."""
    imported = sum(r["import"] == "ok" for r in rows)
    meshed = sum(r.get("mesh") == "ok" for r in rows)
    verdicts = {v: sum(r.get("verdict") == v for r in rows) for v in ("pass", "warn", "fail")}
    by_verdict = ", ".join(f"{v} {n}" for v, n in verdicts.items() if n)
    judged = {j: sum(r["judged"] == j for r in rows) for j in families.JUDGEMENTS}
    by_judgement = ", ".join(f"{n} {j}" for j, n in judged.items() if n)
    return (
        f"{len(rows)} parts: {imported} imported, {meshed} meshed"
        f" (verdicts: {by_verdict or 'none'}); {by_judgement or 'none judged'};"
        f" {sum(r.get('seconds') or 0.0 for r in rows):.0f} s in the jobs"
    )


def _group(kept: dict[str, Any]) -> tuple[str, str]:
    if "source" not in kept:
        return kept["family"], kept["sweep"]
    from external import measure

    return kept["source"], measure.group(kept["source"], kept["path"])


def _mark(judged: str) -> str:
    return f"**{judged}**" if judged == families.NOT else judged


def _cell(value: Any) -> str:
    return "" if value is None else str(value).replace("|", "/")


def by_group(rows: list[dict[str, Any]], outside: bool) -> str:
    """Each sweep of the families, or each group of a source's files: how many import, mesh
    and pass the quality limits, and how its rows were judged."""
    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for kept in rows:
        groups.setdefault(_group(kept), []).append(kept)
    names = ["Source", "Group"] if outside else ["Family", "Sweep"]
    judgements = [j for j in families.JUDGEMENTS if any(r["judged"] == j for r in rows)]
    columns = [*names, "Parts", "Imported", "Meshed", "pass / warn / fail", *judgements]
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for (first, second), members in [*groups.items(), (("all", ""), rows)]:
        verdicts = [sum(r.get("verdict") == v for r in members) for v in ("pass", "warn", "fail")]
        cells: list[Any] = [first, second, len(members), sum(r["import"] == "ok" for r in members)]
        cells += [sum(r.get("mesh") == "ok" for r in members), " / ".join(map(str, verdicts))]
        cells += [sum(r["judged"] == j for r in members) for j in judgements]
        lines.append("| " + " | ".join(map(str, cells)) + " |")
    return "\n".join(lines)


def by_end(rows: list[dict[str, Any]]) -> str:
    """What the parts that did not simply do as expected did, each end once with its parts:
    the failures and limits the baseline holds as they are today."""
    ends: dict[tuple[str, str, str], list[str]] = {}
    for kept in rows:
        if kept["judged"] != families.AS_EXPECTED:
            ends.setdefault((kept["judged"], _group(kept)[0], kept["outcome"]), []).append(
                kept["id"]
            )
    if not ends:
        return "Every part did as expected."
    order = {j: n for n, j in enumerate(reversed(families.JUDGEMENTS))}
    lines = ["| Judged | Of | What the part did | Parts | Which |", "|---|---|---|---|---|"]
    for (judged, of, did), ids in sorted(
        ends.items(), key=lambda item: (order[item[0][0]], item[0][1], -len(item[1]), item[0][2])
    ):
        which = ", ".join(ids[:6]) + (f" and {len(ids) - 6} more" if len(ids) > 6 else "")
        lines.append(f"| {_mark(judged)} | {of} | {_cell(did)} | {len(ids)} | {which} |")
    return "\n".join(lines)


def every(rows: list[dict[str, Any]]) -> str:
    columns = ["Part", "Expected", "Did", "Bodies / faces / edges", "Elements"]
    columns += ["Verdict (failed / warned)", "The check blocks on", "Import s", "Steps s"]
    columns += ["Mesh s", "Repair s", "Judged"]
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for r in rows:
        shape = f"{r['bodies']} / {r['faces']} / {r['edges']}" if "bodies" in r else ""
        verdict = ""
        if r.get("verdict"):
            verdict = f"{r['verdict']} ({r.get('failed_elements')} / {r.get('warned_elements')})"
        elements = f"{r['elements']:,}" if r.get("elements") else ""
        cells = [r["id"], r.get("expected", "as any file"), r["outcome"], shape, elements, verdict]
        cells += [", ".join(r.get("blocked") or [])]
        cells += [r.get(f"{stage}_seconds") for stage in STAGES]
        cells.append(_mark(r["judged"]))
        lines.append("| " + " | ".join(_cell(c) for c in cells) + " |")
    return "\n".join(lines)


def markdown(document: dict[str, Any]) -> str:
    """The baseline as tables, from its rows alone."""
    rows = document["parts"]
    outside = document["kind"] == "external"
    title = (
        "Files from outside the project: the record of each file's outcome"
        if outside
        else f"Generated part families: the baseline of the {document['set']} set"
    )
    source = f"Recorded from {document['run']}" if document.get("run") else "Recorded"
    command = "python -m harness.families" + (" --external DIR" if outside else " --set standard")
    text = (
        f"# {title}\n\n{source}, on a machine of {document['cpus']} processors, "
        f"{document['jobs']} parts side by side (`{command}`), the import stopped at "
        f"{document['import_limit_s']:g} s and the mesh at {document['mesh_limit_s']:g} s. "
        "Rows written again since, one by one, are as their own pull requests ran them. "
        f"`{FAMILIES.name if not outside else OUTSIDE.name}` beside this file holds the same "
        "rows for the machine, and `python -m harness.robustness` holds a run to them "
        '(`docs/VERIFICATION.md`, "The baselines of the families and the outside files").'
    )
    if outside:
        text += (
            " The files themselves are never committed: `python -m external` fetches them by"
            " the list `sources.json`."
        )
    text += f"\n\n{counts(rows)}\n\n"
    text += f"## By {'source' if outside else 'sweep'}\n\n{by_group(rows, outside)}\n\n"
    text += f"## What is held as it is today\n\n{by_end(rows)}\n\n"
    text += f"## Every {'file' if outside else 'part'}\n\n{every(rows)}\n"
    return text


def table_of(path: Path) -> Path:
    """The table beside a baseline file: `baseline.md`, `outcomes.md`."""
    return path.with_suffix(".md")


def written(
    baseline: dict[str, Any], document: dict[str, Any], now: list[dict[str, Any]], run: str
) -> dict[str, Any]:
    """The baseline with the run's rows in it: all of them for a whole run of the baseline's
    set, else the run's rows over the baseline's own, a new part after them."""
    outside = document["kind"] == "external"
    whole = is_whole(document, baseline)
    if whole or not baseline.get("parts"):
        parts = now
    else:
        fresh = {r["id"]: r for r in now}
        parts = [fresh.pop(r["id"], r) for r in baseline["parts"]] + list(fresh.values())
    head = baseline if not whole and baseline.get("parts") else document
    return {
        "version": 2,
        "comment": (
            "The baseline of "
            + ("the files from outside the project" if outside else "the generated part families")
            + " (SPEC 19.5; ADR-239 item 4; M20.20, ADR-263), written by `python -m "
            "harness.robustness --write`: what every part did in the phase-end run named in "
            "`run`, failures included, one part to a line. A change that makes a part better, "
            "or changes one on purpose, writes that part's row again from a run that shows it."
        ),
        "kind": document["kind"],
        "set": baseline.get("set") or document["set"],
        "run": run if whole and run else baseline.get("run", run),
        "import_limit_s": head["import_limit_s"],
        "mesh_limit_s": head["mesh_limit_s"],
        "jobs": head["jobs"],
        "cpus": head["cpus"],
        "rules": RULES,
        "summary": counts(parts),
        "parts": parts,
    }


def is_whole(document: dict[str, Any], baseline: dict[str, Any]) -> bool:
    """Whether a run is of every part its baseline holds: not narrowed, and of the set the
    baseline is of (the standard set, for a baseline not written yet)."""
    if document.get("narrowed"):
        return False
    return document["kind"] == "external" or document["set"] == (baseline.get("set") or SET)


def load(path: Path) -> dict[str, Any]:
    """A baseline file, or an empty one. The record of M20.19 named its rows `files`."""
    if not path.exists():
        return {}
    document = json.loads(path.read_text())
    if "parts" not in document:
        document["parts"] = document.pop("files", [])
    return document


# ---- the run -------------------------------------------------------------------------------------


def _section(title: str, lines: list[str]) -> str:
    return f"### {title}\n\n" + "\n".join(f"- {line}" for line in lines) + "\n\n"


def held(
    folder: Path, document: dict[str, Any], baseline: dict[str, Any]
) -> tuple[list[str], list[str], list[str], list[dict[str, Any]]]:
    """(worse, better, notes, records) of the run in ``folder`` against its baseline."""
    now = records(folder, document)
    limits = limits_of(document)
    worse: list[str] = []
    if not document.get("finished", True):
        worse.append(
            f"the run stopped after {len(document['rows'])} of {document['parts']} parts: "
            "the rest were not run"
        )
    if "import_limit_s" in baseline and limits != limits_of(baseline):
        worse.append(
            "the run's time limits are not the baseline's "
            f"({baseline['import_limit_s']:g} s and {baseline['mesh_limit_s']:g} s)"
        )
    whole = is_whole(document, baseline) and document.get("finished", True)
    w, better, notes = compare(now, baseline, whole, limits)
    if not whole and document["kind"] == "families" and document["set"] != baseline.get("set", SET):
        # A larger set's own steps are not in the baseline: said once, not a row each.
        extra = [x for x in w if x.endswith(": not in the baseline")]
        if extra:
            w = [x for x in w if x not in extra]
            notes.append(
                f"{len(extra)} parts of the {document['set']} set are not in the baseline, "
                f"which is of the {baseline.get('set', SET)} set"
            )
    return worse + w, better, notes, now


def results_of(folder: Path) -> dict[str, Any] | None:
    """The run's ``results.json``, or None where the run left none that can be read: the job
    did not reach its first part, or was stopped while the file was being written."""
    try:
        document = json.loads((folder / "results.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return document if isinstance(document, dict) and "rows" in document else None


NO_RESULTS = (
    "The run left no results: `results.json` is missing or cut short. The job stopped before "
    "its first part (see the steps before this one) or while it was writing, so nothing was "
    "held to a baseline, and that fails."
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="harness.robustness",
        description=__doc__,
        formatter_class=argparse.RawTextHelpFormatter,
    )
    parser.add_argument("results", nargs="+", type=Path, help="folders holding results.json")
    parser.add_argument("--families", type=Path, default=FAMILIES, help="the families' baseline")
    parser.add_argument("--outside", type=Path, default=OUTSIDE, help="the outside files' record")
    parser.add_argument("--summary", type=Path, help="append the findings and the tables here")
    parser.add_argument("--write", action="store_true", help="write these rows as the baseline")
    parser.add_argument("--run", default="", help="with --write: the address of the run")
    args = parser.parse_args(argv)

    text = ""
    failed = False
    for folder in args.results:
        document = results_of(folder)
        if document is None:
            if args.write:
                print(f"Not written: {folder} holds no results that can be read", file=sys.stderr)
                return 2
            failed = True
            text += f"## No results in `{folder.name}`\n\n{NO_RESULTS}\n\n"
            continue
        if document.get("kind") not in ("families", "external"):
            parser.error(f"{folder}: not a run of harness.families ({document.get('kind')})")
        outside = document["kind"] == "external"
        path = args.outside if outside else args.families
        baseline = load(path)
        worse, better, notes, now = held(folder, document, baseline)
        what = "Files from outside the project" if outside else "Generated part families"
        what += f", {'the run' if outside else f'the {document["set"]} set'}"
        if args.write:
            if not document.get("finished", True):
                print(f"Not written: {worse[0]}", file=sys.stderr)
                return 2
            recorded = written(baseline, document, now, args.run)
            path.write_text(dump(recorded), encoding="utf-8")
            table_of(path).write_text(markdown(recorded), encoding="utf-8")
            print(f"Wrote {len(now)} rows into {path} and {table_of(path)}")
            changed = [x for x in worse + better if not x.startswith("the run")]
            if baseline.get("parts") and changed:
                print("Changed against the baseline as it was:")
                print("\n".join(f"- {x}" for x in changed))
            if baseline.get("parts") and notes:
                # Written too, and from now on the row the run is held to.
                print("Written as well, though a run only lists them (say these too):")
                print("\n".join(f"- {x}" for x in notes))
            continue
        if worse:
            verdict = f"{len(worse)} findings worse than the baseline"
            if better:
                verdict += f", and {len(better)} rows better (write them again to record them)"
        elif better:
            verdict = f"{len(better)} rows better than the baseline: write them again to record"
        else:
            verdict = "No row is worse or better than its baseline"
        failed = failed or bool(worse or better)
        text += f"## {what}: held to `{path.parent.name}/{path.name}`\n\n{verdict}.\n\n"
        if worse:
            text += _section("Worse than the baseline", worse)
        if better:
            text += _section("Better than the baseline (write the rows again to record)", better)
        if notes:
            text += _section("Listed, not held", notes)
        results = folder / "results.md"
        if results.exists():
            # The run's own tables, a level down.
            text += re.sub(r"(?m)^#", "###", results.read_text()) + "\n"
    if args.write:
        return 0
    print(text)
    if args.summary:
        with args.summary.open("a") as summary:
            summary.write(text)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
