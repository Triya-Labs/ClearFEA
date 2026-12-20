# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the element-limit runs (M9.1): the cases cover every limit, and each setup is
one the platform accepts. No API, worker or solver: those run in `python -m harness.limits`."""

import json

import pytest
from clearfea_worker.spec.simulation_schema import SimulationSpec

from harness.limits import ESTIMATOR, LIMIT_CASES, lane_elements, lane_size, limit_of, spec_for


def test_there_is_one_case_for_every_solver_and_order_with_a_limit() -> None:
    estimator = json.loads(ESTIMATOR.read_text())
    limits = {
        (analysis, solver, int(order.removeprefix("order")))
        for analysis, tables in estimator["analyses"].items()
        for solver, table in tables.items()
        for order in table.get("maxElements", {})
    }
    cases = [(c.analysis, c.solver, c.order) for c in LIMIT_CASES]
    assert sorted(cases) == sorted(limits)
    assert len({c.key for c in LIMIT_CASES}) == len(LIMIT_CASES)
    assert all(limit_of(estimator, c) > 0 for c in LIMIT_CASES)


def test_every_case_builds_a_valid_spec() -> None:
    for case in LIMIT_CASES:
        spec = SimulationSpec.model_validate(spec_for(case, "g1", fixed=1, loaded=2))
        assert spec.model_dump(mode="json")["solver"] == case.solver
        assert spec.model_dump(mode="json")["analysis"] == case.analysis
        assert (spec.modes == 100) == (case.analysis == "modal")


def test_a_mesh_over_the_standard_lane_is_made_again_under_the_lane() -> None:
    """M23.2a, ADR-368: each solver runs at the smaller of its limit and the standard lane's."""
    limits = [
        {
            "lane": "quick",
            "admitSeconds": 60,
            "stopSeconds": 120,
            "memoryBytes": 1,
            "elements": 40_000,
        },
        {
            "lane": "standard",
            "admitSeconds": 300,
            "stopSeconds": 450,
            "memoryBytes": 1,
            "elements": 90_000,
        },
    ]
    over = {
        "estimate": {},
        "lanes": {"lane": None, "refusal": "…", "expectedStartSeconds": None, "limits": limits},
    }
    inside = {
        "estimate": {},
        "lanes": {"lane": "standard", "refusal": None, "expectedStartSeconds": 0, "limits": limits},
    }
    assert lane_elements(over) == 90_000
    assert lane_elements(inside) is None
    assert lane_elements({"estimate": {}}) is None
    # From 145,000 elements at 2.51 mm, a size whose mesh has about 95 % of 90,000 elements.
    size = lane_size(2.51, 145_000, 90_000)
    assert 145_000 * (2.51 / size) ** 3 == pytest.approx(0.95 * 90_000, rel=1e-3)
