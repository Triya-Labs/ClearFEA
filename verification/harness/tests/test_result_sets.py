# SPDX-License-Identifier: AGPL-3.0-or-later
"""The harness's reading of a run of load cases (M21.4, ADR-317): each check reads the result set
it names, each set's balance is its own, sameResults holds two sets to each other, and V-55's
references are bending and tension by superposition."""

import json
from pathlib import Path
from typing import Any

import pytest

from harness.__main__ import Outcome, balance_rows, same_results_row, set_label
from harness.binfiles import read_surface
from harness.cases import CaseError, load_case, result_set_ids, set_terms

ROOT = Path(__file__).resolve().parents[3]
FIXTURES = ROOT / "packages" / "spec" / "fixtures"
CASES = ROOT / "verification" / "cases"


def force(load_id: str, x: float, y: float) -> dict[str, Any]:
    zero = {"value": 0, "unit": "N"}
    return {
        "id": load_id,
        "type": "force",
        "faces": [],
        "x": {"value": x, "unit": "N"},
        "y": {"value": y, "unit": "N"},
        "z": zero,
    }


SPEC: dict[str, Any] = {
    "analysis": "linear_static",
    "supports": [{"id": "clamp", "type": "fixed", "faces": []}],
    "loads": [force("down", 0, -10), force("along", 4, 0)],
    "loadCases": [
        {"id": "a", "name": "Down", "loads": ["down"]},
        {"id": "b", "name": "Along", "loads": ["along"]},
    ],
    "combinations": [
        {
            "id": "c",
            "name": "Both",
            "terms": [{"loadCase": "a", "factor": 1.5}, {"loadCase": "b", "factor": -2}],
        },
    ],
}

CASE = (
    "id: V-99\ntitle: x\nanalysis: linear_static\ngeometry: {unit: mm}\nfaces: {}\n"
    "mesh: {coarse: {value: 1, unit: mm}, full: {value: 1, unit: mm}}\n"
    "checks:\n  - {name: r, quantity: reaction.y, support: clamp, SET"
    " reference: {value: 1, unit: N}, tolerance: {coarse: 0.1, full: 0.1}}\n"
)


def write_case(folder: Path, spec: dict[str, Any], case: str) -> Path:
    folder.mkdir(exist_ok=True)
    (folder / "spec.json").write_text(json.dumps(spec))
    (folder / "case.yaml").write_text(case)
    return folder


def test_the_result_sets_are_a_linear_static_setups_load_cases_and_combinations() -> None:
    assert result_set_ids(SPEC) == {"a", "b", "c"}
    assert result_set_ids({**SPEC, "analysis": "thermal_stress"}) == set()
    assert result_set_ids({**SPEC, "loadCases": []}) == set()


def test_a_check_of_a_run_of_load_cases_names_its_result_set(tmp_path: Path) -> None:
    folder = tmp_path / "V-99-x"
    write_case(folder, SPEC, CASE.replace("SET", ""))
    with pytest.raises(CaseError, match="must name the load case or combination it reads"):
        load_case(folder)
    write_case(folder, SPEC, CASE.replace("SET", "set: d,"))
    with pytest.raises(CaseError, match="must name the load case or combination it reads"):
        load_case(folder)
    write_case(folder, SPEC, CASE.replace("SET", "set: c,"))
    assert load_case(folder).checks[0].result_set == "c"
    # A case without load cases names none.
    plain = {k: v for k, v in SPEC.items() if k not in ("loadCases", "combinations")}
    write_case(folder, plain, CASE.replace("SET", "set: c,"))
    with pytest.raises(CaseError, match="spec.json has no load cases"):
        load_case(folder)
    write_case(folder, plain, CASE.replace("SET", ""))
    assert load_case(folder).checks[0].result_set is None


def test_same_results_name_two_result_sets_and_a_tolerance(tmp_path: Path) -> None:
    folder = tmp_path / "V-99-x"
    case = CASE.replace("SET", "set: a,")
    for bad in (
        "{set: a, as: a, tolerance: 1.0e-4}",
        "{set: a, as: d, tolerance: 1.0e-4}",
        "{set: a, as: c, tolerance: 0}",
        "{set: a, as: c}",
    ):
        write_case(folder, SPEC, case + f"sameResults:\n  - {bad}\n")
        with pytest.raises(CaseError, match="sameResults lists set, as"):
            load_case(folder)
    write_case(folder, SPEC, case + "sameResults:\n  - {set: c, as: a, tolerance: 1.0e-4}\n")
    assert load_case(folder).same_results == [{"set": "c", "as": "a", "tolerance": 1e-4}]


def test_set_terms_are_a_load_cases_loads_or_a_combinations_load_cases_with_factors() -> None:
    [(alone, factor)] = set_terms(SPEC, "b")
    assert [x["id"] for x in alone["loads"]] == ["along"] and factor == 1.0
    terms = set_terms(SPEC, "c")
    assert [([x["id"] for x in s["loads"]], f) for s, f in terms] == [
        (["down"], 1.5),
        (["along"], -2.0),
    ]


def result(force: list[float], moment: list[float], scale: float = 100.0) -> dict[str, Any]:
    return {
        "reactions": [{"supportId": "clamp", "force": force, "moment": moment}],
        "balance": {"forceScale": scale, "momentScale": scale, "forceRatio": 0.0,
                    "momentRatio": 0.0},
    }  # fmt: skip


def test_each_result_sets_balance_is_against_its_own_applied_load() -> None:
    s = read_surface((FIXTURES / "display-two-faces.bin").read_bytes())
    down, along = result([0, 10, 0], [0, 0, 0]), result([-4, 0, 0], [0, 0, 0])
    # 1.5 × 10 N down and −2 × 4 N along x: the clamp pushes 15 N up and 8 N along x.
    both = result([8, 15, 0], [0, 0, 0])
    sets = [
        {"set": 1, "kind": "loadCase", "id": "a", "name": "Down", "result": down},
        {"set": 2, "kind": "loadCase", "id": "b", "name": "Along", "result": along},
        {"set": 3, "kind": "combination", "id": "c", "name": "Both", "result": both},
    ]
    outcome = Outcome(load_case(CASES / "V-55-load-case-combinations"))
    for one in sets:
        balance_rows(outcome, SPEC, s, {"result": sets[0]["result"]}, None, one)
    rows = {row.check: row for row in outcome.rows}
    assert rows['Reactions balance the applied load, combination "Both"'].ok
    assert rows['Reactions balance the applied load, combination "Both"'].reference == (
        "applied -8, -15, 0 N"
    )
    assert all(row.ok for row in outcome.rows) and len(outcome.rows) == 6
    # A combination read as if its factors were 1 is out of balance.
    wrong = {**sets[2], "result": result([-4, 10, 0], [0, 0, 0])}
    balance_rows(outcome, SPEC, s, {"result": sets[0]["result"]}, None, wrong)
    assert not outcome.rows[-2].ok


def test_same_results_measure_every_field_and_reaction_against_the_other_sets_largest() -> None:
    sets = {
        "c": {"kind": "combination", "name": "Both", "result": result([8, 15, 0], [1, 0, 0])},
        "a": {"kind": "loadCase", "name": "Down", "result": result([8, 15.001, 0], [1, 0, 0])},
    }
    near = {"displacement": [(1.0, 0.0, 0.0), (0.0, 2.0, 0.0)], "vonMises": [(5.0,), (10.0,)]}
    far = {"displacement": [(1.0, 0.0, 0.0), (0.0, 2.0002, 0.0)], "vonMises": [(5.0,), (10.0,)]}
    row = same_results_row({"set": "c", "as": "a", "tolerance": 1e-4}, sets, {"c": far, "a": near})
    assert row.check == 'Combination "Both" holds the results of load case "Down"'
    # 0.0002 of the largest displacement component, 2, and 0.001 N of the clamp's 100 N scale.
    assert "displacement 1.0e-04" in row.computed and "reaction force 1.0e-05" in row.computed
    assert row.error.endswith("(displacement)")
    row = same_results_row({"set": "c", "as": "a", "tolerance": 2e-4}, sets, {"c": far, "a": near})
    assert row.ok
    # A field one set lacks is a difference without bound.
    row = same_results_row(
        {"set": "c", "as": "a", "tolerance": 1.0},
        sets,
        {"c": {"vonMises": near["vonMises"]}, "a": near},
    )
    assert not row.ok and "displacement inf" in row.computed


def test_a_combination_of_zero_factors_is_balanced_and_compared_without_dividing_by_zero() -> None:
    s = read_surface((FIXTURES / "display-two-faces.bin").read_bytes())
    spec = {
        **SPEC,
        "combinations": [
            {
                "id": "z",
                "name": "Nothing",
                "terms": [{"loadCase": "a", "factor": 0}, {"loadCase": "b", "factor": 0}],
            },
        ],
    }
    # No load, no reaction and the balance check's scales 0: nothing is out of balance.
    nothing = result([0, 0, 0], [0, 0, 0], scale=0.0)
    zero = {"set": 3, "kind": "combination", "id": "z", "name": "Nothing", "result": nothing}
    outcome = Outcome(load_case(CASES / "V-55-load-case-combinations"))
    balance_rows(outcome, spec, s, {"result": nothing}, None, zero)
    assert all(row.ok for row in outcome.rows) and len(outcome.rows) == 2
    sets = {
        "z": {"kind": "combination", "name": "Nothing", "result": nothing},
        "y": {"kind": "combination", "name": "Also nothing", "result": nothing},
    }
    still = {"displacement": [(0.0, 0.0, 0.0)], "vonMises": [(0.0,)]}
    row = same_results_row(
        {"set": "z", "as": "y", "tolerance": 1e-4}, sets, {"z": still, "y": still}
    )
    assert row.ok and "reaction force 0.0e+00" in row.computed


def test_set_labels_are_the_run_panels() -> None:
    assert set_label({"kind": "loadCase", "name": "Wind"}) == 'load case "Wind"'
    assert set_label({"kind": "combination", "name": "Ultimate"}) == 'combination "Ultimate"'


def test_v55_references_are_bending_and_tension_by_superposition() -> None:
    case = load_case(CASES / "V-55-load-case-combinations")
    length, side, tip, pull = 0.2, 0.02, 1000.0, 4000.0
    bending = tip * (length / 2) / (side**3 / 6)  # 75 MPa at mid-length
    tension = pull / side**2  # 10 MPa
    factors = {"bending": (1, 0), "tension": (0, 1), "both": (1, 1), "sum": (1, 1),
               "factored": (1.35, 1.5), "reversed": (-1, 0.5)}  # fmt: skip
    for check in case.checks:
        assert check.result_set is not None
        a, b = factors[check.result_set]
        if check.quantity == "stress.xx":
            on_top = check.face == "top"
            expected = (a if on_top else -a) * bending + b * tension
        elif check.quantity == "vonMises":
            assert check.face == "bottom"
            expected = abs(-a * bending + b * tension)
        elif check.quantity == "reaction.y":
            expected = a * tip
        else:
            assert check.quantity == "reaction.x"
            expected = -b * pull
        assert check.reference == pytest.approx(expected), check.name
    # The combination of the two load cases and the load case of both loads are the same loads.
    [same] = case.same_results
    spec = case.spec
    terms = next(c for c in spec["combinations"] if c["id"] == same["set"])["terms"]
    assert {t["loadCase"]: t["factor"] for t in terms} == {"bending": 1, "tension": 1}
    both = next(c for c in spec["loadCases"] if c["id"] == same["as"])["loads"]
    loads = {c["id"]: c["loads"] for c in spec["loadCases"]}
    assert sorted(both) == sorted(loads["bending"] + loads["tension"])
