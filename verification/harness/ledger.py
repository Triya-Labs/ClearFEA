# SPDX-License-Identifier: AGPL-3.0-or-later
"""The ledger check over the whole suite: the harness user's solver time reconciles exactly.

Pure: takes the Usage page (GET /api/usage/jobs) and the usage each run the suite made recorded,
and says which of the reconciliation checks hold. Usage is whole seconds of solver time (M18.4,
ADR-168, ADR-169), so every comparison is exact. Everything comes through the API: a second
process reading the API's local SQLite file locks it, and the API then fails with SQLITE_BUSY.
"""

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Reconciliation:
    check: str
    expected: str
    found: str
    ok: bool


#: Why a finished job may count nothing (usage.schema.json, UsageJob.notCounted).
NOT_COUNTED = {"platform_fault", "cancelled_before_start", "returned", "zero", "not_measured"}


def jobs_for_run(usage: dict[str, Any], run_id: str) -> list[dict[str, Any]]:
    """The Usage page's jobs that solved one run."""
    return [j for j in usage["jobs"] if j["run"] is not None and j["run"]["id"] == run_id]


def reconcile(usage: dict[str, Any], runs: dict[str, dict[str, Any]]) -> list[Reconciliation]:
    """`usage`: GET /api/usage/jobs's usage (usedSeconds, jobs newest first).
    `runs`: run id -> the run's recorded usage (seconds, counted), for every run the suite
    made."""
    jobs = usage["jobs"]
    out: list[Reconciliation] = []

    # The total is the jobs' counted seconds: use less return, nothing else on the ledger.
    total = sum(j["seconds"] for j in jobs)
    out.append(
        Reconciliation(
            "Solver time used equals the sum of the jobs' counted seconds",
            f"{total} s over {len(jobs)} jobs",
            f"{usage['usedSeconds']} s",
            usage["usedSeconds"] == total,
        )
    )

    # Every job has ended, and counts its measured seconds or nothing, with a reason.
    wrong = []
    for j in jobs:
        if j["notCounted"] is None:
            if j["seconds"] < 1 or j["seconds"] != j["measuredSeconds"]:
                wrong.append(f"{j['id']}: {j['seconds']} s of {j['measuredSeconds']} s measured")
        elif j["notCounted"] not in NOT_COUNTED or j["seconds"] != 0:
            wrong.append(f"{j['id']}: {j['seconds']} s, not counted: {j['notCounted']}")
    out.append(
        Reconciliation(
            "Each job counts its measured seconds, or none with a reason",
            f"{len(jobs)} jobs ended",
            "; ".join(wrong[:3]) or f"{len(jobs)} jobs matched",
            not wrong,
        )
    )

    # Every run the suite made is listed once, with exactly the seconds its record shows.
    wrong = []
    for rid, used in runs.items():
        listed = [j["seconds"] for j in jobs_for_run(usage, rid)]
        if listed != [used["seconds"] if used["counted"] else 0]:
            wrong.append(f"run {rid}: record {used['seconds']} s, usage {listed or 'none'}")
    counted = sum(u["seconds"] for u in runs.values() if u["counted"])
    out.append(
        Reconciliation(
            "Each run is listed once with exactly its recorded solve time",
            f"{len(runs)} runs, {counted} s",
            "; ".join(wrong[:3]) or f"{len(runs)} runs matched",
            not wrong,
        )
    )
    return out
