# SPDX-License-Identifier: AGPL-3.0-or-later
"""Writes the checks of every verification case as the web app reads them (M21.6, ADR-320).

    cd verification && uv run --project ../worker --locked python -m harness.case_checks [--check]

SPEC 19.6's comparison panel shows, after a user's own run of a copied case, each check's
reference value, the run's value and the difference. The web app works the run's value out from
the run's result files by the rules this harness reads a check by (`cases.evaluate`,
`evaluate_inside`, `reaction`, `frequency_error`, `heat_flow`), so it needs each check as the
harness holds it after reading `case.yaml`: the reference in SI units with the unit it was
entered in, a box in metres, a coordinate system's axes and origin, and each named face's box in
metres with the slack a face's box is matched to. The web app has no YAML reader, so this module
writes them, for every case and both acceptance cases, into `verification/case-checks.json`,
which the web app bundles (`apps/web/src/home/caseChecks.ts`) as it bundles each case's
`reference.md`. `--check` exits 1 when the committed file is not what the cases give, and
`harness/tests/test_case_checks.py` in `make test` fails the same way, so a change to a case's
checks writes the file again in the same pull request.
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from clearfea_worker.units import to_si

from .__main__ import ACCEPTANCE, CASES
from .cases import BOX_SLACK, FACE_MATCH, QUANTITIES, Box, Case, Check, load_case

ROOT = Path(__file__).resolve().parents[2]
PATH = ROOT / "verification" / "case-checks.json"
#: Changes when what the file holds changes shape; the web app refuses another.
VERSION = 1


def case_folders() -> list[Path]:
    """Every verification case and both acceptance cases, as the examples loader takes them."""
    return sorted(
        p for root in (CASES, ACCEPTANCE) for p in root.iterdir() if (p / "case.yaml").exists()
    )


def _box(box: Box) -> dict[str, list[float]]:
    return {"min": list(box.lo), "max": list(box.hi)}


def _check(check: Check) -> dict[str, Any]:
    """One check as the harness holds it: SI units, metres, ids of the case's setup."""
    entry: dict[str, Any] = {
        "name": check.name,
        "quantity": check.quantity,
        "kind": QUANTITIES[check.quantity],
        "reference": check.reference,
        "unit": check.unit,
    }
    if check.face is not None:
        entry["face"] = check.face
    if check.box is not None:
        entry["box"] = _box(check.box)
    if check.inside:
        entry["inside"] = True
    if check.support is not None:
        entry["support"] = check.support
    if check.load is not None:
        entry["load"] = check.load
    if check.mode is not None:
        entry["mode"] = check.mode
    if check.relative_to is not None:
        entry["relativeTo"] = check.relative_to
    if check.result_set is not None:
        entry["set"] = check.result_set
    if check.components is not None:
        entry["components"] = {
            "kind": check.components.kind,
            "axes": [list(axis) for axis in check.components.axes],
            "origin": list(check.components.origin),
        }
    return entry


def case_entry(case: Case) -> dict[str, Any]:
    """A case's checks, and the box of each face they name, which names that face on the
    geometry (`cases.name_faces`) within ``faceSlack`` metres."""
    named = sorted({c.face for c in case.checks if c.face is not None})
    return {
        "title": case.title,
        "faceSlack": to_si(FACE_MATCH, case.unit, "length"),
        "faces": {name: _box(case.faces[name]) for name in named},
        "checks": [_check(c) for c in case.checks],
    }


def build() -> str:
    """The file's text: every case by its id, in the order of their folders."""
    cases = [load_case(folder) for folder in case_folders()]
    document = {
        "about": (
            "Written by `cd verification && uv run --project ../worker --locked python -m "
            "harness.case_checks` from each case's case.yaml (ADR-320). Never edited by hand."
        ),
        "version": VERSION,
        "boxSlack": BOX_SLACK,
        # Every quantity the harness reads a check by, which the web app must read the same way
        # (apps/web/test/caseComparison.test.ts holds its list equal to this one).
        "quantities": sorted(QUANTITIES),
        "cases": {case.id: case_entry(case) for case in cases},
    }
    return _written(document)


def _one_line(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(", ", ": "))


def _written(document: dict[str, Any]) -> str:
    """The document as JSON with one line per face list and per check, so that a change to a
    case's checks is a change to its own lines."""
    head = [f" {_one_line(k)}: {_one_line(v)}," for k, v in document.items() if k != "cases"]
    blocks = []
    for case_id, entry in document["cases"].items():
        checks = ",\n".join(f"    {_one_line(c)}" for c in entry["checks"])
        blocks.append(
            f"  {_one_line(case_id)}: {{\n"
            f'   "title": {_one_line(entry["title"])},\n'
            f'   "faceSlack": {_one_line(entry["faceSlack"])},\n'
            f'   "faces": {_one_line(entry["faces"])},\n'
            f'   "checks": [\n{checks}\n   ]\n'
            "  }"
        )
    text = "{\n" + "\n".join(head) + '\n "cases": {\n' + ",\n".join(blocks) + "\n }\n}\n"
    if json.loads(text) != document:
        raise AssertionError("The written file does not read back as the document.")
    return text


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="fail if the file is out of date")
    args = parser.parse_args()
    text = build()
    if args.check:
        if not PATH.exists() or PATH.read_text() != text:
            print(
                f"{PATH.relative_to(ROOT)} is not what the cases give. Run `cd verification && "
                "uv run --project ../worker --locked python -m harness.case_checks`.",
                file=sys.stderr,
            )
            return 1
        return 0
    PATH.write_text(text)
    print(f"Wrote {PATH.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
