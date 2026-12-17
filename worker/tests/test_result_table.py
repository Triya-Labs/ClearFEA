# SPDX-License-Identifier: AGPL-3.0-or-later
"""The run's result summary table (SPEC 11.7; M21.11, ADR-307). Physics-critical.

Every quantity the run keeps a field of, in the result view's menu order, with its smallest and
largest value and where they are (results/table.py). Checked on CalculiX 2.21's files for the
hex-mixed fixture, whose two bodies are in uniform tension (tests/test_results_hex.py works each
node's values by hand), and against the summary's own extremes on the others.
"""

import json
from array import array
from pathlib import Path

import pytest

from clearfea_worker.results import read_results
from clearfea_worker.results.fields import NodalFields
from clearfea_worker.results.table import extremes, quantities
from clearfea_worker.spec.simulation_schema import SimulationSpec

from . import test_results_hex as hexes
from .deck_meshes import bonded_tets, two_tets
from .test_deck import fixture_spec, heat_loads_spec, modal_spec, thermal_stress_spec

FIXTURES = Path(__file__).resolve().parent / "fixtures"
#: The web app's quantities in their menu order (apps/web/src/viewer/resultFields.ts).
WEB = Path(__file__).resolve().parents[2] / "apps" / "web" / "src" / "viewer" / "resultFields.ts"
#: CalculiX's nodal stresses carry about 5e-5 of the stress in noise under a uniform stress.
NOISE = 1e-4

STRUCTURAL = [
    "displacement",
    "displacementX",
    "displacementY",
    "displacementZ",
    "vonMises",
    "tresca",
    "maxShear",
    "principal1",
    "principal2",
    "principal3",
    *(f"stress{c}" for c in ("XX", "YY", "ZZ", "XY", "YZ", "ZX")),
    *(f"strain{c}" for c in ("XX", "YY", "ZZ", "XY", "YZ", "ZX")),
    "equivalentStrain",
]


def web_order() -> list[str]:
    """The keys of QUANTITIES, in order, from the web app's source."""
    text = WEB.read_text()
    body = text[text.index("export const QUANTITIES") :]
    body = body[: body.index("\n};")]
    return [
        line.strip().split(":")[0]
        for line in body.splitlines()[1:]
        if line.startswith("  ") and not line.strip().startswith("//") and ":" in line
    ]


def rows_of(result) -> dict[str, dict]:  # type: ignore[no-untyped-def]
    assert result.extremes is not None
    return {r.quantity: r.model_dump(by_alias=True) for r in result.extremes}


def test_the_hex_mixed_runs_table_is_its_hand_worked_tension() -> None:
    mesh, _, result = hexes.read()
    rows = rows_of(result)
    # Every structural quantity, then the safety factor (both materials have a yield strength),
    # in the menu's order; the error estimate, whose field the run keeps, is left out (ADR-303).
    assert list(rows) == [*STRUCTURAL, "safetyFactor"]
    assert result.stress_error is not None
    block, cube = hexes.BLOCK, hexes.CUBE
    # The block pulls by 50 MPa, the cube by 20 MPa.
    assert rows["vonMises"]["max"]["value"] == pytest.approx(block[0], rel=NOISE)
    assert rows["vonMises"]["min"]["value"] == pytest.approx(cube[0], rel=NOISE)
    assert rows["stressXX"]["max"]["value"] == pytest.approx(block[0], rel=NOISE)
    # The block's free end moves 50 MPa / 200 GPa · 20 mm = 5 µm, the most of any node; its held
    # end and the cube's do not move along x.
    assert rows["displacementX"]["max"]["value"] == pytest.approx(5e-6, rel=1e-5)
    assert rows["displacementX"]["max"]["position"][0] == pytest.approx(0.02)
    assert rows["displacementX"]["min"]["value"] == pytest.approx(0.0, abs=1e-12)
    # The strains: the cube's 20 MPa / 70 GPa is the larger.
    assert rows["strainXX"]["max"]["value"] == pytest.approx(cube[0] / cube[1], rel=NOISE)
    assert rows["strainXX"]["min"]["value"] == pytest.approx(block[0] / block[1], rel=NOISE)
    # Each row's node is where its value is, and its position is that node's.
    for row in rows.values():
        for end in ("min", "max"):
            node = row[end]["node"]
            assert row[end]["position"] == list(mesh.positions[3 * node : 3 * node + 3])
    # The safety factor: the block's 250 MPa / 50 MPa against the cube's 160 / 20.
    assert rows["safetyFactor"]["min"]["value"] == pytest.approx(5.0, rel=NOISE)
    assert rows["safetyFactor"]["max"]["value"] == pytest.approx(8.0, rel=NOISE)


def test_the_table_agrees_with_the_summarys_own_extremes_exactly() -> None:
    _, fields, result = hexes.read()
    rows = rows_of(result)
    summary = result.model_dump(by_alias=True)
    for name in ("vonMises",):
        assert rows[name]["max"] == summary[name]["max"]
        assert rows[name]["min"] == summary[name]["min"]
    assert rows["tresca"]["max"] == summary["tresca"]["max"]
    assert rows["safetyFactor"]["min"] == summary["safetyFactor"]["min"]
    assert rows["equivalentStrain"]["max"] == summary["equivalentStrain"]["max"]


def test_a_static_run_on_a_varying_stress_matches_its_summary() -> None:
    spec = SimulationSpec.model_validate(fixture_spec())
    mesh = two_tets(order=2)
    _, result = read_results(
        spec, mesh, FIXTURES / "solve" / "job.frd", FIXTURES / "solve" / "job.dat", "2.21"
    )
    rows = rows_of(result)
    summary = result.model_dump(by_alias=True)
    assert rows["vonMises"]["max"] == summary["vonMises"]["max"]
    assert rows["displacement"]["max"] == summary["displacement"]["max"]
    assert list(rows) == STRUCTURAL


def test_a_thermal_run_has_its_temperatures_and_heat_fluxes() -> None:
    spec = SimulationSpec.model_validate(heat_loads_spec())
    heat = FIXTURES / "heat"
    frd, dat = heat / "heat-loads-c3d10.frd", heat / "heat-loads-c3d10.dat"
    _, result = read_results(spec, two_tets(order=2), frd, dat, "2.21")
    rows = rows_of(result)
    assert list(rows) == ["temperature", "heatFlux", "heatFluxX", "heatFluxY", "heatFluxZ"]
    summary = result.model_dump(by_alias=True)
    assert rows["temperature"]["min"] == summary["temperature"]["min"]
    assert rows["temperature"]["max"] == summary["temperature"]["max"]
    assert rows["heatFlux"]["max"]["value"] == summary["heatFlux"]["max"]["value"]


def test_a_thermal_stress_run_has_the_temperatures_after_the_stresses() -> None:
    spec = SimulationSpec.model_validate(thermal_stress_spec())
    heat = FIXTURES / "heat"
    _, result = read_results(
        spec,
        two_tets(order=2),
        heat / "thermal-stress-c3d10.frd",
        heat / "thermal-stress-c3d10.dat",
        "2.21",
    )
    names = list(rows_of(result))
    parts = ("XX", "YY", "ZZ", "XY", "YZ", "ZX")
    strains = [f"{k}Strain{c}" for k in ("mechanical", "thermal") for c in parts]
    assert names[: len(STRUCTURAL)] == STRUCTURAL
    assert names[len(STRUCTURAL) : len(STRUCTURAL) + 12] == strains
    assert names[-5:] == ["temperature", "heatFlux", "heatFluxX", "heatFluxY", "heatFluxZ"]
    summary = result.model_dump(by_alias=True)
    assert rows_of(result)["temperature"]["max"] == summary["temperature"]["max"]


def test_a_modal_run_has_no_table() -> None:
    spec = SimulationSpec.model_validate(modal_spec())
    modal = FIXTURES / "modal"
    _, result = read_results(
        spec, two_tets(order=2), modal / "modal-c3d10.frd", modal / "modal-c3d10.dat", "2.21"
    )
    assert result.extremes is None
    assert result.bodies is not None and len(result.bodies) == 1


def test_every_quantity_is_one_the_web_app_knows_in_its_order() -> None:
    order = web_order()
    assert "vonMises" in order and "heatFluxZ" in order
    _, fields, _ = hexes.read()
    names = [name for name, _ in quantities(fields)]
    assert names == sorted(names, key=order.index)
    # A thermal stress run's: the strains of both kinds, then the temperatures.
    heat = FIXTURES / "heat"
    both, _ = read_results(
        SimulationSpec.model_validate(thermal_stress_spec()),
        two_tets(order=2),
        heat / "thermal-stress-c3d10.frd",
        heat / "thermal-stress-c3d10.dat",
        "2.21",
    )
    names = [name for name, _ in quantities(both)]
    assert names == sorted(names, key=order.index)


def test_the_first_node_holding_a_value_is_named() -> None:
    mesh = bonded_tets(1)
    count = mesh.node_count
    displacement = array("d", [0.0] * (3 * count))
    stress = array("d", [1.0, 0.0, 0.0, 0.0, 0.0, 0.0] * count)
    fields = NodalFields(count, displacement, stress, array("d", [0.0] * (6 * count)))
    rows = {r["quantity"]: r for r in extremes(mesh, fields)}
    assert rows["vonMises"]["max"]["node"] == 0 and rows["vonMises"]["min"]["node"] == 0
    assert rows["vonMises"]["max"]["value"] == pytest.approx(1.0)
    assert rows["tresca"]["max"]["value"] == pytest.approx(1.0)
    assert rows["maxShear"]["max"]["value"] == pytest.approx(0.5)
    json.dumps(rows)  # Plain numbers and lists only.


def test_refuses_a_field_that_is_not_one_value_a_node() -> None:
    mesh = bonded_tets(1)
    count = mesh.node_count
    fields = NodalFields(
        count - 1,
        array("d", [0.0] * (3 * (count - 1))),
        array("d", [0.0] * (6 * (count - 1))),
        array("d", [0.0] * (6 * (count - 1))),
    )
    with pytest.raises(ValueError, match="values for 8 nodes"):
        extremes(mesh, fields)
