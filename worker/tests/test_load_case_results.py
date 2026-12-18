# SPDX-License-Identifier: AGPL-3.0-or-later
"""The results of a run of load cases (SPEC 9.1; M21.4, ADR-317): each step of the solved deck of
load cases read as the run of its loads alone, and each combination the sum of its cases' times
their factors.

The files in fixtures/load-cases are the deck snapshot load-cases-c3d10's setup (setup.json) on
two tetrahedra, solved with ccx 2.21 in the worker image, and each of its load cases alone, so
solved: `cd worker && uv run python spikes/load_case_check/check.py --fixtures DIR` in the image
with that folder mounted as DIR writes them again. On so small a mesh each step's result file
holds the very digits of the run of its loads alone.
"""

import json
from array import array
from pathlib import Path

import numpy as np
import pytest

from clearfea_worker.results import read_results
from clearfea_worker.results.cases import (
    _Sum,
    combine_point_stresses,
    read_result_sets,
    split_step,
)
from clearfea_worker.results.dat import DatError
from clearfea_worker.results.fields import NodalFields
from clearfea_worker.results.frd import FrdError
from clearfea_worker.spec.simulation_schema import SimulationSpec

from .deck_meshes import two_tets
from .test_deck import load_cases_spec

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "load-cases"


def setup(**change: object) -> dict:
    return {**json.loads((FIXTURES / "setup.json").read_text()), **change}


def alone(spec: dict, loads: list[str]) -> SimulationSpec:
    return SimulationSpec.model_validate(
        {
            **{k: v for k, v in spec.items() if k not in ("loadCases", "combinations")},
            "loads": [load for load in spec["loads"] if load["id"] in loads],
        }
    )


def values(a: array | None) -> np.ndarray:
    assert a is not None
    return np.frombuffer(a, dtype=np.float64)


def test_the_fixtures_are_the_deck_snapshots_setup() -> None:
    assert setup() == load_cases_spec()


@pytest.mark.parametrize("step", [1, 2, 3])
def test_a_step_split_out_reads_as_the_run_of_its_loads_alone(step: int, tmp_path: Path) -> None:
    spec = setup()
    case = spec["loadCases"][step - 1]
    frd, dat = split_step(FIXTURES / "cases.frd", FIXTURES / "cases.dat", step, tmp_path)
    mesh = two_tets(order=2)
    mine = read_results(alone(spec, case["loads"]), mesh, frd, dat, "test")
    own = read_results(
        alone(spec, case["loads"]),
        mesh,
        FIXTURES / f"{case['id']}.frd",
        FIXTURES / f"{case['id']}.dat",
        "test",
    )
    assert mine[1] == own[1]
    for name in ("displacement", "stress", "strain"):
        assert getattr(mine[0], name) == getattr(own[0], name)


def test_a_split_step_keeps_the_result_files_head_and_end(tmp_path: Path) -> None:
    frd, dat = split_step(FIXTURES / "cases.frd", FIXTURES / "cases.dat", 2, tmp_path)
    whole = (FIXTURES / "cases.frd").read_bytes().splitlines(keepends=True)
    part = frd.read_bytes().splitlines(keepends=True)
    head = next(k for k, line in enumerate(whole) if line.startswith(b"    1PSTEP"))
    assert part[:head] == whole[:head]
    assert part[-1] == whole[-1] == b" 9999\n"
    steps = {int(line.split()[3]) for line in part if line.startswith(b"    1PSTEP")}
    assert steps == {2}
    text = dat.read_text()
    assert text.lstrip().startswith("S T E P       2")
    assert "S T E P       1" not in text and "S T E P       3" not in text


@pytest.mark.parametrize(("frd", "dat"), [("cases", "lc-1"), ("lc-1", "cases")])
def test_split_step_refuses_a_step_the_files_do_not_hold(
    frd: str, dat: str, tmp_path: Path
) -> None:
    with pytest.raises((FrdError, DatError), match="step 2"):
        split_step(FIXTURES / f"{frd}.frd", FIXTURES / f"{dat}.dat", 2, tmp_path)


def result_sets(spec: dict, folder: Path) -> list:  # type: ignore[type-arg]
    return list(
        read_result_sets(
            SimulationSpec.model_validate(spec),
            two_tets(order=2),
            FIXTURES / "cases.frd",
            FIXTURES / "cases.dat",
            "test",
            folder,
        )
    )


def test_each_load_case_and_combination_is_a_result_set(tmp_path: Path) -> None:
    spec = setup()
    sets = result_sets(spec, tmp_path / "sets")
    assert [(s.number, s.kind, s.id, s.name) for s in sets] == [
        (1, "loadCase", "lc-1", "Pressure"),
        (2, "loadCase", "lc-2", "Bolt and spin"),
        (3, "loadCase", "lc-3", "Weight"),
        (4, "combination", "co-1", "Ultimate"),
        (5, "combination", "co-2", "Lift"),
    ]
    mesh = two_tets(order=2)
    for s, case in zip(sets[:3], spec["loadCases"], strict=True):
        own = alone(spec, case["loads"])
        fields, result = read_results(
            own, mesh, FIXTURES / f"{case['id']}.frd", FIXTURES / f"{case['id']}.dat", "test"
        )
        assert s.result == result
        assert s.fields.displacement == fields.displacement
    # The steps' files are gone once read.
    assert list((tmp_path / "sets").iterdir()) == []


def test_a_combination_is_its_cases_times_their_factors(tmp_path: Path) -> None:
    spec = setup()
    one, _, three, ultimate, _ = result_sets(spec, tmp_path)
    for name in ("displacement", "stress", "strain"):
        expected = 1.35 * values(getattr(one.fields, name)) + 1.5 * values(
            getattr(three.fields, name)
        )
        assert values(getattr(ultimate.fields, name)) == pytest.approx(expected, rel=1e-12)
    # No error estimate: it does not add up.
    assert one.fields.stress_error is not None and ultimate.fields.stress_error is None
    assert ultimate.result.stress_error is None
    # The reactions and the loads add up, the balance is of the sums.
    [r1], [r3], [rc] = (s.result.reactions for s in (one, three, ultimate))
    assert rc.force == pytest.approx(
        [1.35 * a + 1.5 * b for a, b in zip(r1.force, r3.force, strict=True)]
    )
    assert rc.moment == pytest.approx(
        [1.35 * a + 1.5 * b for a, b in zip(r1.moment, r3.moment, strict=True)]
    )
    loads = {x.load_id: x.force for x in ultimate.result.loads}
    assert list(loads) == ["pressure-1", "gravity-1", "gravity-2"]
    assert loads["pressure-1"] == pytest.approx([1.35 * f for f in one.result.loads[0].force])
    weight = {x.load_id: x.force for x in three.result.loads}
    assert loads["gravity-2"] == pytest.approx([1.5 * f for f in weight["gravity-2"]])
    assert ultimate.result.balance is not None
    assert ultimate.result.balance.force_ratio < 1e-5
    # The von Mises stress is worked out from the summed stress, not summed.
    assert ultimate.result.von_mises.max.value < (
        1.35 * one.result.von_mises.max.value + 1.5 * three.result.von_mises.max.value
    )
    assert ultimate.result.nodes == one.result.nodes
    assert ultimate.result.bodies == one.result.bodies


def test_a_combination_sums_the_stresses_at_the_integration_points(tmp_path: Path) -> None:
    """Lift is -1 times load case 2: the same von Mises and Tresca stresses at every point, and
    its largest principal stress the case's smallest, turned round."""
    two, lift = (s for s in result_sets(setup(), tmp_path) if s.id in ("lc-2", "co-2"))
    mine, theirs = lift.result.integration_points, two.result.integration_points
    assert mine is not None and theirs is not None
    assert mine.points == theirs.points == 8
    assert mine.von_mises.value == pytest.approx(theirs.von_mises.value, rel=1e-9)
    assert mine.tresca.value == pytest.approx(theirs.tresca.value, rel=1e-9)
    assert mine.principal1.value == pytest.approx(-theirs.principal3.value, rel=1e-9)
    assert (mine.principal1.element, mine.principal1.point) == (
        theirs.principal3.element,
        theirs.principal3.point,
    )
    assert values(lift.fields.displacement) == pytest.approx(-values(two.fields.displacement))
    # The spread round the nodal peak (M21.15) is measured round the combination's own peak from
    # its summed points: turned round, the same as the case's.
    assert mine.spread is not None and theirs.spread is not None
    assert mine.spread == pytest.approx(theirs.spread, rel=1e-9)
    assert mine.warned == theirs.warned


def test_a_combination_measures_the_spread_round_its_own_peak(tmp_path: Path) -> None:
    """Ultimate (1.35 times load case 1 and 1.5 times load case 3) has a spread of its own, and
    warns by the 10 % line and the spread together, as a run of its loads would."""
    one, _, three, ultimate, _ = result_sets(setup(), tmp_path)
    mine = ultimate.result.integration_points
    assert mine is not None and mine.spread is not None
    assert one.result.integration_points is not None
    assert three.result.integration_points is not None
    assert mine.spread not in (
        one.result.integration_points.spread,
        three.result.integration_points.spread,
    )
    assert mine.warned == (abs(mine.difference) > 0.10 and mine.spread > 0.05)


def test_a_combination_has_a_safety_factor_from_its_summed_stress(tmp_path: Path) -> None:
    spec = setup()
    spec["materials"][0]["yieldStrength"] = {"value": 10, "unit": "MPa"}
    one, _, three, ultimate, _ = result_sets(spec, tmp_path)
    assert ultimate.result.safety_factor is not None
    assert ultimate.result.safety_factor.min.value == pytest.approx(
        10e6 / ultimate.result.von_mises.max.value, rel=1e-6
    )


def fields(strain: float, mechanical: float | None) -> NodalFields:
    return NodalFields(
        1,
        array("d", [1.0, 0.0, 0.0]),
        array("d", [0.0] * 6),
        array("d", [strain] * 6),
        mechanical_strain=None if mechanical is None else array("d", [mechanical] * 6),
    )


def test_a_combination_has_a_mechanical_strain_where_a_case_of_it_has_temperatures() -> None:
    """A case without a temperature change reads no mechanical strain: its total is."""
    spec = SimulationSpec.model_validate(setup())
    mesh = two_tets(order=1)
    mesh = type(mesh)(mesh.order, mesh.positions[:3], mesh.elements[:0], {}, ())
    heated = _Sum(temperatures=True)
    heated.add(2.0, fields(1.0, None), None, [])
    heated.add(-1.0, fields(3.0, 0.5), None, [])
    out = heated.fields(spec, mesh)
    assert list(values(out.strain)) == [-1.0] * 6
    assert list(values(out.mechanical_strain)) == [1.5] * 6
    cold = _Sum(temperatures=True)
    cold.add(2.0, fields(1.0, None), None, [])
    assert cold.fields(spec, mesh).mechanical_strain is None


def test_combined_point_stresses_must_be_at_the_same_points(tmp_path: Path) -> None:
    first = (FIXTURES / "lc-1.dat").read_text()
    moved = tmp_path / "moved.dat"
    moved.write_text(first.replace("         2   1 ", "         1   1 ", 1))
    with pytest.raises(DatError, match="same integration points"):
        combine_point_stresses(
            [FIXTURES / "lc-1.dat", moved], [1.0, 1.0], ["B1"], 2, tmp_path / "sum.dat"
        )
