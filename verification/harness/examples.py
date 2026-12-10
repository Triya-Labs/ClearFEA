# SPDX-License-Identifier: AGPL-3.0-or-later
"""Loads the examples into a server's system space (SPEC 13.4, M19.6a, ADR-181).

    cd verification && CLEARFEA_VERIFY_TOKEN=... uv run --project ../worker --locked \\
        python -m harness.examples --api http://127.0.0.1:8787 [--out DIR] [ID ...]

Each definition of packages/spec/samples/manifest.json (and each verification case named, such as
V-01, for M19.6d) is run through the full platform path, as the system account, the one writer of
the system space: upload, import, mesh, solve, its checks, its saved view. When every check is met
the run becomes the definition's stored run; when one is not, the server keeps the stored run it
had and the failure beside it. A definition whose fingerprint equals the stored one is not loaded
again (nothing is uploaded and no job starts), unless --force says so.

The loader signs in with the server's verification token (CLEARFEA_VERIFY_TOKEN), asking for the
system account by name. It prints a table and writes it, with the figures as JSON, to --out. Exit
status 1 if any definition was not loaded or kept its earlier stored run.
"""

import argparse
import hashlib
import json
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import yaml
from clearfea_worker.spec.examples_schema import ExampleManifest

from .__main__ import ACCEPTANCE, CASES, Outcome, Row, run_case, table
from .cases import TIERS, Case, CaseError, load_case, parse_case
from .client import ApiError, Client

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / "packages" / "spec" / "samples"
MANIFEST = SAMPLES / "manifest.json"
#: SPEC 10.4: the quick lane takes a run whose estimated solve time is at most 60 s, and every
#: example is sized for it (13.4). The lanes and their settings are M23's; until then the figure
#: is the specification's starting value.
QUICK_LANE_SECONDS = 60
#: The name of the saved view an example's picture is drawn from (M19.6b).
VIEW_NAME = "Example"
#: Verification cases are stored on their coarse mesh (M19.6d); an example has one mesh.
TIER = "coarse"
#: The longest strings the server takes in a check's row (examples.schema.json).
LIMITS = {"name": 200, "expected": 200, "found": 300, "error": 200, "tolerance": 100}


@dataclass(frozen=True)
class Definition:
    id: str
    kind: str  # "example" or "verification"
    title: str
    summary: str
    case: Case
    fingerprint: str
    view: dict[str, Any] | None  # ViewSettings of view.schema.json; None for a verification case


@dataclass
class Result:
    definition: Definition
    #: loaded (the run is the stored run), unchanged (nothing done), kept (a check was not met:
    #: the earlier stored run stays), failed (no run to report: nothing changed on the server),
    #: changed (only with --expect-unchanged: the definition differs from the stored one).
    status: str
    example: dict[str, Any] | None = None
    outcome: Outcome | None = None
    problem: str | None = None
    rows: list[Row] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return self.status in ("loaded", "unchanged")


def _canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def fingerprint(parts: list[tuple[str, bytes]]) -> str:
    """The SHA-256 of a definition's parts, each named, in order; any change to one changes it."""
    digest = hashlib.sha256()
    for name, data in parts:
        digest.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    return digest.hexdigest()


def example_case(entry: dict[str, Any], folder: Path) -> Case:
    """An example's definition as a verification case of one mesh: its checks are read as a case's
    are, with the same tolerance on either tier."""
    spec = json.loads((folder / "spec.json").read_text())
    size = spec["mesh"]["size"]
    checks = []
    for check in entry["checks"]:
        item = {k: v for k, v in check.items() if k not in ("why", "tolerance")}
        item["tolerance"] = {tier: check["tolerance"] for tier in TIERS}
        checks.append(item)
    raw = {
        "id": entry["id"],
        "title": entry["title"],
        "geometry": {"unit": entry["unit"]},
        "faces": entry["faces"],
        "edges": entry.get("edges") or {},
        "mesh": {tier: dict(size) for tier in TIERS},
        "checks": checks,
    }
    return replace(parse_case(raw, spec, folder), step=folder / entry["step"])


def read_manifest(path: Path = MANIFEST) -> list[Definition]:
    """The manifest's examples, checked against examples.schema.json and against their folders."""
    raw = json.loads(path.read_text())
    ExampleManifest.model_validate(raw)
    definitions = []
    seen: set[str] = set()
    for entry in raw["examples"]:
        if entry["id"] in seen:
            raise CaseError(f"{path.name}: the id {entry['id']} is used twice.")
        seen.add(entry["id"])
        folder = path.parent / entry["folder"]
        case = example_case(entry, folder)
        assert case.step is not None
        spec = json.loads((folder / "spec.json").read_text())
        parts = [
            ("definition", _canonical(entry)),
            ("spec.json", _canonical(spec)),
            ("step", case.step.read_bytes()),
        ]
        definitions.append(
            Definition(
                entry["id"],
                "example",
                entry["title"],
                entry["summary"],
                case,
                fingerprint(parts),
                entry["view"],
            )
        )
    return definitions


def case_definition(folder: Path) -> Definition:
    """A verification case as a definition of the system space (M19.6d), on its coarse mesh."""
    case = load_case(folder)
    raw = yaml.safe_load((folder / "case.yaml").read_text())
    features = raw.get("features") or []
    summary = f"Checks {', '.join(features)} against reference values." if features else case.title
    names = ("case.yaml", "spec.json", "geometry.py")
    parts = [(name, (folder / name).read_bytes()) for name in names]
    parts.append(("tier", TIER.encode()))
    stamp = fingerprint(parts)
    return Definition(case.id, "verification", case.title, summary[:200], case, stamp, None)


def case_folders(ids: list[str]) -> list[Path]:
    """The folders of the verification and acceptance cases named, such as V-01 or A."""
    roots = (CASES, ACCEPTANCE)
    folders = sorted(p for root in roots for p in root.iterdir() if (p / "case.yaml").exists())
    return [p for p in folders if p.name.startswith(tuple(f"{c}-" for c in ids))]


def check_rows(rows: list[Row]) -> list[dict[str, Any]]:
    """A run's result table as the server keeps it."""
    return [
        {
            "name": row.check[: LIMITS["name"]],
            "expected": row.reference[: LIMITS["expected"]],
            "found": row.computed[: LIMITS["found"]],
            "error": row.error[: LIMITS["error"]],
            "tolerance": row.tolerance[: LIMITS["tolerance"]],
            "ok": row.ok,
        }
        for row in rows
    ]


def quick_lane_row(outcome: Outcome) -> Row:
    seconds = outcome.estimated_seconds
    return Row(
        "Estimated solve time fits the quick lane",
        f"at most {QUICK_LANE_SECONDS} s",
        "no estimate" if seconds is None else f"{seconds} s",
        "",
        f"at most {QUICK_LANE_SECONDS} s",
        seconds is not None and seconds <= QUICK_LANE_SECONDS,
    )


def load(
    api: Client,
    definition: Definition,
    held: dict[str, Any] | None,
    work: Path,
    timeout: float,
) -> Result:
    """Runs one definition through the platform into its project of the system space, and
    reports the run and its checks to the server, which decides whether it becomes the stored
    run."""
    try:
        if held is not None:
            project_id = held["projectId"]
        else:
            made = api.json("POST", "/api/projects", {"name": definition.title})
            project_id = made["project"]["id"]
        outcome = run_case(api, definition.case, TIER, work, timeout, project_id)
    except (ApiError, CaseError, subprocess.CalledProcessError) as error:
        problem = str(error).replace("\n", " ")
        return Result(definition, "failed", held, problem=problem)
    if definition.kind == "example":
        outcome.rows.append(quick_lane_row(outcome))
    if definition.view is not None and outcome.simulation_id is not None:
        view = {"name": VIEW_NAME, "settings": definition.view}
        try:
            api.json("POST", f"/api/simulations/{outcome.simulation_id}/views", view)
            outcome.rows.append(Row("The saved view is kept", VIEW_NAME, VIEW_NAME, "", "", True))
        except ApiError as error:
            outcome.rows.append(Row("The saved view is kept", VIEW_NAME, str(error), "", "", False))
    if outcome.run_id is None:
        return Result(definition, "failed", held, outcome, "The run made no record of its own.")
    report = {
        "kind": definition.kind,
        "title": definition.title,
        "summary": definition.summary,
        "fingerprint": definition.fingerprint,
        "runId": outcome.run_id,
        "checks": check_rows(outcome.rows),
    }
    try:
        answer = api.json("POST", f"/api/examples/{definition.id}/loads", report)
    except ApiError as error:
        return Result(definition, "failed", held, outcome, str(error).replace("\n", " "))
    status = "loaded" if answer["stored"] else "kept"
    return Result(definition, status, answer["example"], outcome)


def decide(
    definition: Definition, held: dict[str, Any] | None, force: bool, expect_unchanged: bool
) -> Result | None:
    """What to do without the platform: nothing for an unchanged definition, a refusal under
    --expect-unchanged for a changed one, and None when it is to be loaded."""
    if held is not None and held["fingerprint"] == definition.fingerprint and not force:
        return Result(definition, "unchanged", held)
    if expect_unchanged:
        why = "nothing stored" if held is None else "its definition differs from the stored one"
        return Result(definition, "changed", held, problem=f"Not loaded: {why}.")
    return None


def listed_rows(results: list[Result], held: dict[str, dict[str, Any]]) -> None:
    """After loading: the list route names each loaded or unchanged definition with its stored
    run and fingerprint (the exit test's check)."""
    for result in results:
        if not result.ok:
            continue
        entry = held.get(result.definition.id)
        wanted = result.example["runId"] if result.example else None
        found = entry is not None and entry["fingerprint"] == result.definition.fingerprint
        found = found and entry is not None and entry["runId"] == wanted
        result.rows.append(
            Row(
                "The list of the system space names it with its stored run",
                f"run {wanted}",
                "not listed" if entry is None else f"run {entry['runId']}",
                "",
                "equal",
                found,
            )
        )
        if not found:
            result.status = "failed"
            result.problem = "The list of the system space does not name its stored run."


def summary(results: list[Result]) -> str:
    lines = [
        "| Definition | Kind | Outcome | Stored run | Estimated | Used | Problem |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in results:
        e = r.example or {}
        estimated, used = e.get("estimatedSeconds"), e.get("usedSeconds")
        estimated = "" if estimated is None else f"{estimated} s"
        used = "" if used is None else f"{used} s"
        lines.append(
            f"| {r.definition.id} | {r.definition.kind} | {r.status} | {e.get('runId', '')} "
            f"| {estimated} | {used} | {r.problem or ''} |"
        )
    loaded = sum(1 for r in results if r.ok)
    lines += ["", f"{loaded} of {len(results)} definitions hold a stored run of this definition."]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "ids",
        nargs="*",
        help="example ids of the manifest, or verification case ids such as V-01; "
        "default every example",
    )
    parser.add_argument("--api", required=True, help="API base URL")
    parser.add_argument("--timeout", type=float, default=900.0, help="seconds per mesh or solve")
    parser.add_argument("--out", type=Path, default=None, help="folder for results.md and .json")
    parser.add_argument("--force", action="store_true", help="load unchanged definitions again")
    parser.add_argument(
        "--expect-unchanged",
        action="store_true",
        help="load nothing; fail if any definition differs from what the system space holds",
    )
    args = parser.parse_args()

    examples = read_manifest()
    if args.ids:
        known = {d.id for d in examples}
        definitions = [d for d in examples if d.id in args.ids]
        rest = [i for i in args.ids if i not in known]
        folders = case_folders(rest)
        definitions += [case_definition(folder) for folder in folders]
        missing = [i for i in rest if not any(f.name.startswith(f"{i}-") for f in folders)]
        if missing:
            print(f"No example or case matches {missing}.", file=sys.stderr)
            return 2
    else:
        definitions = examples
    out = args.out or Path(tempfile.mkdtemp(prefix="examples-"))
    out.mkdir(parents=True, exist_ok=True)

    api = Client(args.api)
    api.sign_in_system()
    held = {e["id"]: e for e in api.json("GET", "/api/examples")["examples"]}
    results = []
    for definition in definitions:
        entry = held.get(definition.id)
        result = decide(definition, entry, args.force, args.expect_unchanged)
        if result is None:
            print(f"[examples] {definition.id}: loading", flush=True)
            work = out / definition.id
            work.mkdir(exist_ok=True)
            result = load(api, definition, entry, work, args.timeout)
        print(f"[examples] {definition.id}: {result.status}", flush=True)
        results.append(result)
    listed_rows(results, {e["id"]: e for e in api.json("GET", "/api/examples")["examples"]})

    ran = [r.outcome for r in results if r.outcome is not None]
    for r in results:
        if r.outcome is not None:
            r.outcome.rows.extend(r.rows)
    text = summary(results)
    if ran:
        text += "\n\n" + table(ran, TIER)
    print("\n" + text)
    (out / "results.md").write_text(text + "\n")
    (out / "results.json").write_text(
        json.dumps(
            [
                {
                    "id": r.definition.id,
                    "kind": r.definition.kind,
                    "status": r.status,
                    "problem": r.problem,
                    "fingerprint": r.definition.fingerprint,
                    "example": r.example,
                    "rows": [row.__dict__ for row in (r.outcome.rows if r.outcome else r.rows)],
                }
                for r in results
            ],
            indent=2,
        )
    )
    print(f"\nResults in {out}")
    return 0 if all(r.ok for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
