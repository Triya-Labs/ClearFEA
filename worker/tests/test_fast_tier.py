# SPDX-License-Identifier: AGPL-3.0-or-later
"""The fast tier's workflow (M20.31, ADR-257): the check that main requires, the job named
"make test", passes only when every other job of the workflow passed."""

from pathlib import Path
from typing import Any

import yaml

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "fast.yml"
REQUIRED = "make test"


def _jobs() -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    jobs: dict[str, dict[str, Any]] = yaml.safe_load(WORKFLOW.read_text())["jobs"]
    [key] = [key for key, job in jobs.items() if job.get("name") == REQUIRED]
    return jobs[key], {name: job for name, job in jobs.items() if name != key}


def test_the_required_check_waits_for_every_other_job_and_runs_whatever_became_of_them() -> None:
    required, halves = _jobs()
    assert len(halves) >= 2
    assert sorted(required["needs"]) == sorted(halves)
    # Not "!cancelled()" and not left out: a job that is skipped counts as a passed check.
    assert required["if"] == "always()"
    assert "continue-on-error" not in required


def test_the_required_check_fails_unless_each_job_it_waits_for_passed() -> None:
    required, halves = _jobs()
    [step] = required["steps"]
    results = {value: name for name, value in step["env"].items()}
    for half in halves:
        name = results[f"${{{{ needs.{half}.result }}}}"]
        assert f'[ "${name}" != "success" ]' in step["run"]
    assert "exit 1" in step["run"]
    assert "continue-on-error" not in step and "if" not in step


def test_no_other_job_can_be_skipped_or_pass_while_failing() -> None:
    _, halves = _jobs()
    for job in halves.values():
        assert "if" not in job and "continue-on-error" not in job and "needs" not in job
        assert 0 < job["timeout-minutes"] <= 20
        for step in job["steps"]:
            assert "continue-on-error" not in step and "if" not in step
