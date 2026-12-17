# SPDX-License-Identifier: AGPL-3.0-or-later
"""Convergence tables of verification cases (M21.13, SPEC 19.1 Tier B and 19.6): each case run
through the platform on every mesh of its table, coarsest first, and a table of nodes, elements,
each check's result and its difference from the reference. A published benchmark's meshes are the
ones its case.yaml lists under ``convergence``; every other case's are its two tiers, coarse then
full (M21.6, ADR-301): the mesh its stored run is on and the finer one.

    cd verification && uv run --project ../worker --locked python -m harness.convergence \
        --api http://127.0.0.1:8788 [--out DIR] [--write] V-40 [V-23 A ...]

Not part of `make verify`: it runs a case several times, the finest meshes for minutes. It talks
to any running API and worker, as `make verify`'s harness does; with a fresh one from
`infra/stack.sh`, or `make dev`'s on :8787. Prints each table in Markdown and writes them, with
the figures as JSON, to --out (convergence.md, convergence.json). A case's reference.md carries
its table with the run's versions, which is what the case's page shows (SPEC 19.6): --write puts
each table whose meshes all ran there, in place of the one it had.
"""

import argparse
import dataclasses
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from clearfea_worker.units import from_si

from .__main__ import ACCEPTANCE, CASES, LOGIN, PASSWORD, Outcome, run_case
from .cases import QUANTITIES, Case, CaseError, Check, load_case
from .client import ApiError, Client

#: run_case reads a tier's sizes and tolerances; every mesh of a table is run as the full tier.
TIER = "full"


def at_mesh(case: Case, step: dict[str, Any]) -> Case:
    """The case with both tiers' sizes set to one mesh of its convergence list: the global size,
    and each local size and region the mesh names; the others keep spec.json's own size."""
    mesh = {k: v for k, v in case.mesh.items() if k not in ("coarse", "full", "local", "regions")}
    for tier in ("coarse", "full"):
        mesh[tier] = dict(step["size"])
    for key in ("local", "regions"):
        mesh[key] = {k: {"coarse": dict(v), "full": dict(v)} for k, v in step[key].items()}
    return dataclasses.replace(case, mesh=mesh)


def tier_mesh(case: Case, tier: str) -> dict[str, Any]:
    """One of the case's tiers as a mesh of its table: the tier's global size and its sizes of the
    spec's local sizes and regions."""
    return {
        "size": dict(case.mesh[tier]),
        "local": {k: dict(v[tier]) for k, v in case.mesh.get("local", {}).items()},
        "regions": {k: dict(v[tier]) for k, v in case.mesh.get("regions", {}).items()},
    }


def meshes(case: Case) -> list[dict[str, Any]]:
    """The meshes of the case's table, coarsest first: a published benchmark's convergence list,
    else its two tiers, coarse (the mesh of its stored run, SPEC 19.6) and full (ADR-301)."""
    return case.convergence or [tier_mesh(case, "coarse"), tier_mesh(case, "full")]


def label(step: dict[str, Any]) -> str:
    """A mesh of the list in words: its global size, then each local size and region by id."""
    parts = [f"{step['size']['value']:g} {step['size']['unit']}"]
    for key in ("local", "regions"):
        parts += [f"{k} {v['value']:g} {v['unit']}" for k, v in step[key].items()]
    return ", ".join(parts)


def shown(value: float, check: Check) -> str:
    """A check's value in the unit its reference was entered in."""
    return f"{from_si(value, check.unit, QUANTITIES[check.quantity]):.5g} {check.unit}"


def difference(check: Check, value: float, relative: float) -> str:
    """The difference from the reference as a table shows it: a temperature as a difference in
    its own unit (a share of an absolute temperature says little); a rigid-body frequency, whose
    reference is zero, as a share of the mode it is measured against; anything else in percent."""
    if check.quantity == "temperature":
        unit = check.unit
        delta = from_si(value, unit, "temperature") - from_si(check.reference, unit, "temperature")
        return f"{_signed(delta, 3)} {unit}"
    against = "" if check.relative_to is None else f" of mode {check.relative_to}"
    return f"{_signed(100 * relative, 2)} %{against}"


def _signed(number: float, digits: int) -> str:
    """The number with its sign, or with none where it rounds to zero (never "-0.00")."""
    if round(number, digits) == 0:
        return f"{0:.{digits}f}"
    return f"{number:+.{digits}f}"


def table(case: Case, outcomes: list[Outcome]) -> str:
    """One case's convergence table in Markdown: a column per mesh, coarsest first; rows for the
    sizes, nodes and elements, each check (its result and difference), and the case's other
    rows (the automatic checks) passed or not. A bar in a cell, as in a check named for |σ|, is
    written ``\\|``, so that it stays in its cell."""
    head = ["", *[f"Mesh {n}" for n in range(1, len(outcomes) + 1)]]
    rows = [
        ["Sizes", *[label(step) for step in meshes(case)]],
        ["Nodes", *[str(o.nodes) if o.nodes is not None else "" for o in outcomes]],
        ["Elements", *[str(o.elements) if o.elements is not None else "" for o in outcomes]],
    ]
    for check in case.checks:
        cells = []
        for o in outcomes:
            row = next((r for r in o.rows if r.check == check.name), None)
            if o.problem is not None or row is None or row.value is None:
                cells.append(o.problem or "not read")
            else:
                assert row.relative is not None
                cells.append(
                    f"{shown(row.value, check)} ({difference(check, row.value, row.relative)})"
                )
        rows.append([f"{check.name}; reference {shown(check.reference, check)}", *cells])
    names = {check.name for check in case.checks}
    others = []
    for o in outcomes:
        failed = [r.check for r in o.rows if r.check not in names and not r.ok]
        others.append("failed: " + "; ".join(failed) if failed else "pass")
    rows.append(["Other rows of the case", *others])
    lines = [f"#### {case.id} {case.title}", ""]
    lines.append("| " + " | ".join(head) + " |")
    lines.append("| " + " | ".join("---" for _ in head) + " |")
    lines += ["| " + " | ".join(cell.replace("|", "\\|") for cell in row) + " |" for row in rows]
    versions = next((o.software for o in outcomes if o.software), {})
    if versions:
        lines += ["", "Versions: " + ", ".join(f"{k} {v}" for k, v in versions.items() if v)]
    return "\n".join(lines)


def figures(case: Case, outcomes: list[Outcome]) -> dict[str, Any]:
    """One case's table as JSON, with values in the checks' entered units."""
    columns = []
    for step, o in zip(meshes(case), outcomes, strict=True):
        checks = []
        for check in case.checks:
            row = next((r for r in o.rows if r.check == check.name), None)
            value = None if row is None or row.value is None else row.value
            checks.append(
                {
                    "check": check.name,
                    "reference": from_si(check.reference, check.unit, QUANTITIES[check.quantity]),
                    "value": None
                    if value is None
                    else from_si(value, check.unit, QUANTITIES[check.quantity]),
                    "unit": check.unit,
                    "relative": None if row is None else row.relative,
                }
            )
        columns.append(
            {
                "sizes": label(step),
                "nodes": o.nodes,
                "elements": o.elements,
                "problem": o.problem,
                "checks": checks,
                "otherRowsPass": all(r.ok for r in o.rows if r.value is None),
                "software": o.software,
            }
        )
    return {"case": case.id, "title": case.title, "meshes": columns}


#: What a table written into a reference.md for the first time stands under (``--write``); a
#: published benchmark's section, written with its case, says more.
SECTION = (
    "## Convergence\n\n"
    "The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on "
    "the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the "
    "platform, upload to report, written here by `python -m harness.convergence {id} --write` "
    '(`docs/VERIFICATION.md`, "Convergence tables").\n'
)


def written(text: str, case: Case, markdown: str) -> str:
    """A reference.md with the case's table in place of the one it had (from its ``####`` heading
    through its versions line), or, where it had none, in a Convergence section of its own before
    its Sources, else at its end."""
    lines = text.splitlines()
    head = f"#### {case.id} "
    start = next((n for n, line in enumerate(lines) if line.startswith(head)), None)
    if start is not None:
        end = start + 1
        while end < len(lines) and not lines[end].startswith(("Versions:", "## ")):
            end += 1
        if end < len(lines) and lines[end].startswith("Versions:"):
            end += 1
        else:  # a table without its versions line ends at its last row
            while end > start + 1 and not lines[end - 1].startswith("|"):
                end -= 1
        return "\n".join([*lines[:start], *markdown.splitlines(), *lines[end:]]) + "\n"
    if any(line == "## Convergence" for line in lines):
        raise CaseError(f"{case.id}: reference.md has a Convergence section without its table.")
    section = [*SECTION.format(id=case.id).splitlines(), "", *markdown.splitlines(), ""]
    at = next((n for n, line in enumerate(lines) if line == "## Sources"), len(lines))
    while at > 0 and lines[at - 1] == "":
        at -= 1
    return "\n".join([*lines[:at], "", *section, *lines[at:]]).rstrip("\n") + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("cases", nargs="+", help="case ids, for example V-40")
    parser.add_argument("--api", required=True, help="API base URL")
    parser.add_argument("--timeout", type=float, default=7200.0, help="seconds per mesh or solve")
    parser.add_argument("--out", type=Path, default=None, help="folder for the tables")
    parser.add_argument(
        "--write",
        action="store_true",
        help="put each table whose meshes all ran into its case's reference.md",
    )
    args = parser.parse_args()
    roots = [CASES, ACCEPTANCE]
    folders = [
        p
        for root in roots
        for p in sorted(root.iterdir())
        if (p / "case.yaml").exists() and p.name.startswith(tuple(f"{c}-" for c in args.cases))
    ]
    cases = [load_case(p) for p in folders]
    if not cases:
        print(f"No case matches {args.cases}.", file=sys.stderr)
        return 2
    out = args.out or Path(tempfile.mkdtemp(prefix="convergence-"))
    out.mkdir(parents=True, exist_ok=True)

    api = Client(args.api)
    api.sign_in(LOGIN, PASSWORD)
    tables, document = [], []
    for folder, case in zip(folders, cases, strict=True):
        outcomes = []
        for n, step in enumerate(meshes(case), 1):
            print(f"[convergence] {case.id} mesh {n}: {label(step)}", flush=True)
            work = out / case.id / f"mesh-{n}"
            work.mkdir(parents=True, exist_ok=True)
            try:
                outcome = run_case(api, at_mesh(case, step), TIER, work, args.timeout)
            except (ApiError, CaseError, subprocess.CalledProcessError) as error:
                outcome = Outcome(case, problem=str(error).replace("\n", " "))
            outcomes.append(outcome)
        tables.append(table(case, outcomes))
        document.append(figures(case, outcomes))
        if args.write and all(o.problem is None for o in outcomes):
            page = folder / "reference.md"
            page.write_text(written(page.read_text(), case, tables[-1]))
            print(f"[convergence] {case.id}: table written into {page}", flush=True)
        elif args.write:
            print(f"[convergence] {case.id}: a mesh did not run; reference.md left as it was")
    text = "\n\n".join(tables)
    print("\n" + text)
    (out / "convergence.md").write_text(text + "\n")
    (out / "convergence.json").write_text(json.dumps(document, indent=2) + "\n")
    print(f"\nTables in {out}")
    return 0 if all(m["problem"] is None for d in document for m in d["meshes"]) else 1


if __name__ == "__main__":
    sys.exit(main())
