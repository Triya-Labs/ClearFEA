# SPDX-License-Identifier: AGPL-3.0-or-later
"""A thermal stress analysis's temperatures given by a formula (M21.14, ADR-293): the deck, the
refusals, the result reader and the report (no solver runs; the solver's own files are
tests/fixtures/heat/thermal-stress-formula-c3d10.*, written by CalculiX 2.21 from the snapshot
deck thermal-stress-formula-c3d10)."""

import copy
import math
import re
from pathlib import Path

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.loads.thermal import by_formula, field_temperatures
from clearfea_worker.results import node_fields, read_results
from clearfea_worker.spec.simulation_schema import SimulationSpec

from .deck_meshes import hex_block, two_tets
from .test_deck import tables_spec, thermal_stress_formula_spec, thermal_stress_spec

HEAT = Path(__file__).resolve().parent / "fixtures" / "heat"


def deck(spec: dict, mesh) -> str:  # type: ignore[no-untyped-def]
    return generate_deck(SimulationSpec.model_validate(spec), mesh)


def fahrenheit_kelvin(value: float) -> float:
    """°F to K by its definition, not by the units table."""
    return (value + 459.67) * 5 / 9


def step(lines: list[str]) -> list[str]:
    return lines[lines.index("*STEP") :]


def test_one_static_step_on_the_formulas_temperature_at_every_node() -> None:
    mesh = two_tets(order=2)
    lines = deck(thermal_stress_formula_spec(), mesh).splitlines()
    assert lines.count("*STEP") == 1
    assert not any(x.startswith("*HEAT TRANSFER") for x in lines)
    # No conductivity: nothing solves heat conduction.
    assert "*CONDUCTIVITY" not in lines
    start = lines.index("*INITIAL CONDITIONS, TYPE=TEMPERATURE ")
    assert lines[start + 1] == f"NALL, {fahrenheit_kelvin(68)!r}"
    assert start < lines.index("*STEP")
    # A linear static step, as the linear static analysis writes it: no increment line.
    static = step(lines)
    assert static[1] == "*STATIC, SOLVER=PASTIX" and static[2] == "*BOUNDARY"
    first = static.index("*TEMPERATURE") + 1
    rows = static[first : first + mesh.node_count]
    assert static[first + mesh.node_count] == "*NODE FILE"
    for n, row in enumerate(rows):
        node, value = row.split(", ")
        x, y, z = (1000 * c for c in mesh.positions[3 * n : 3 * n + 3])
        expected = fahrenheit_kelvin(68 + 0.2 * math.sqrt(x * x + y * y) + 0.1 * z)
        assert int(node) == n + 1
        assert float(value) == pytest.approx(expected, rel=1e-15)
    # The step writes the temperatures it took, for the run's temperature field.
    assert static[static.index("*NODE FILE") + 1] == "U, NT"


def test_the_static_step_is_the_thermal_steps_one_with_its_temperatures() -> None:
    """Apart from where its temperatures come from, the step is the one after a thermal step:
    the same supports, loads and output, without the increment line a thermal step needs."""
    mesh = two_tets(order=2)
    formula = step(deck(thermal_stress_formula_spec(), mesh).splitlines())
    solved = deck(thermal_stress_spec(), mesh).splitlines()
    after_heat = solved[[k for k, x in enumerate(solved) if x == "*STEP"][1] :]
    first = formula.index("*TEMPERATURE")
    rest = formula[:first] + formula[first + mesh.node_count + 1 :]
    rest[rest.index("U, NT")] = "U"
    assert rest == after_heat[:2] + after_heat[3:]
    assert after_heat[2] == "1.0, 1.0, 1.0, 1.0"


def test_tables_are_read_at_the_formulas_temperatures() -> None:
    """A property given against temperature is written as in a thermal stress analysis, since
    the temperatures are known (ADR-068); the conductivity table is not needed."""
    spec = tables_spec()
    spec["loads"] = spec["loads"][3:]
    spec["temperatureField"] = thermal_stress_formula_spec()["temperatureField"]
    lines = deck(spec, two_tets(order=2)).splitlines()
    solved = deck(tables_spec(), two_tets(order=2)).splitlines()
    assert "*EXPANSION, ZERO=293.15000000000003" in lines
    material = lines[
        lines.index("*MATERIAL, NAME=M2") : lines.index("*SOLID SECTION, ELSET=B1, MATERIAL=M2")
    ]
    heated = solved[
        solved.index("*MATERIAL, NAME=M2") : solved.index("*SOLID SECTION, ELSET=B1, MATERIAL=M2")
    ]
    # The conductivity's comment line, its keyword and its rows are the only difference.
    conductivity = heated.index("*CONDUCTIVITY")
    end = next(k for k in range(conductivity + 1, len(heated)) if heated[k].startswith("*"))
    assert heated[conductivity - 1].startswith("** Thermal conductivity against temperature")
    assert material == heated[: conductivity - 1] + heated[end:]
    assert "*CONDUCTIVITY" not in lines


def test_hexahedra_take_the_formula_at_every_node_mid_side_ones_too() -> None:
    mesh = hex_block((2, 1, 1))
    spec = thermal_stress_formula_spec()
    spec["supports"] = [{"id": "fixed-1", "type": "fixed", "name": "End", "faces": [1]}]
    spec["loads"] = []
    spec["temperatureField"]["formula"] = {"expression": "100 * x", "lengthUnit": "m", "unit": "°C"}
    lines = deck(spec, mesh).splitlines()
    static = step(lines)
    first = static.index("*TEMPERATURE") + 1
    values = [float(row.split(", ")[1]) for row in static[first : first + mesh.node_count]]
    assert values == [100 * mesh.positions[3 * n] + 273.15 for n in range(mesh.node_count)]
    assert any(x.startswith("*ELEMENT, TYPE=C3D20R") for x in lines)


def test_a_linear_static_analysis_reads_no_temperature_field() -> None:
    """The field belongs to a thermal stress analysis; a setup switched to linear static keeps
    it, unread, and writes the deck it wrote before."""
    spec = thermal_stress_formula_spec()
    spec["analysis"] = "linear_static"
    without = copy.deepcopy(spec)
    del without["temperatureField"]
    assert not by_formula(SimulationSpec.model_validate(spec))
    assert deck(spec, two_tets(order=2)) == deck(without, two_tets(order=2))


def test_the_field_in_kelvin_with_its_extremes() -> None:
    spec = thermal_stress_formula_spec()
    spec["temperatureField"]["formula"] = {
        "expression": "20 + 1000 * z",
        "lengthUnit": "m",
        "unit": "°C",
    }
    field = field_temperatures(SimulationSpec.model_validate(spec), two_tets(order=2))
    assert field.lowest == pytest.approx(293.15) and field.highest == pytest.approx(303.15)
    assert len(field.kelvin) == 14


def formula(expression: str, length: str = "mm", unit: str = "°F"):  # type: ignore[no-untyped-def]
    def change(spec: dict) -> None:
        spec["temperatureField"]["formula"] = {
            "expression": expression,
            "lengthUnit": length,
            "unit": unit,
        }

    return change


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (formula(""), "The temperature formula is empty. Enter it under Analysis."),
        (formula(" \t"), "The temperature formula is empty."),
        (
            formula("68 + 2x"),
            'The temperature formula cannot be read. Expected an operator before "x" at '
            "character 7. Write * for a product. Correct it.",
        ),
        (
            formula("x", length="kg"),
            "The length unit of the temperature formula: 'kg' is not a length unit.",
        ),
        (
            formula("x", unit="K/m"),
            "The unit of the temperature formula: 'K/m' is not a temperature unit.",
        ),
        (
            formula("ln(x)"),
            "The temperature formula gives no temperature at node 1, (x, y, z) = (0, 0, 0) mm: "
            "ln gives no finite number there.",
        ),
        (
            formula("1 / (x - 10)"),
            'at node 2, (x, y, z) = (10, 0, 0) mm: "/" gives no finite number there.',
        ),
        (
            formula("-500 + z"),
            "The temperature formula gives -500 °F, at or below absolute zero, at node 1",
        ),
        (lambda s: s.update(stressFreeTemperature=None), "no stress-free temperature"),
        (
            lambda s: s["materials"][1].update(thermalExpansion=None),
            "has no thermal expansion. A thermal stress analysis needs it",
        ),
        (
            lambda s: s["loads"].append(thermal_stress_spec()["loads"][0]),
            'Fixed temperature "Hot side" has no effect while the temperatures are given by a '
            "formula, which replaces the thermal step.",
        ),
        (
            lambda s: s["loads"].append(
                {
                    "id": "dt",
                    "type": "temperature",
                    "name": "Warm",
                    "change": {"value": 9, "unit": "K"},
                }
            ),
            'Temperature change "Warm" has no effect in a thermal stress analysis, whose '
            "temperatures come from a formula.",
        ),
    ],
)
def test_refusals(change, message: str) -> None:  # type: ignore[no-untyped-def]
    spec = thermal_stress_formula_spec()
    change(spec)
    with pytest.raises(DeckError, match=re.escape(message)):
        deck(spec, two_tets(order=2))


def test_a_long_formula_is_wrapped_into_comment_lines() -> None:
    """CalculiX reads 132 characters of a line: the formula's comment is wrapped, and no line
    of the deck is longer."""
    spec = thermal_stress_formula_spec()
    long = "68" + " + 0.001 * x" * 40
    spec["temperatureField"]["formula"]["expression"] = long
    text = deck(spec, two_tets(order=2))
    assert max(len(line) for line in text.splitlines()) <= 132
    comment = [x for x in text.splitlines() if x.startswith("** ")]
    joined = " ".join(x[3:] for x in comment)
    assert long in joined


# --- The result reader (CalculiX 2.21's files for the snapshot deck) ---


def test_the_run_has_the_static_steps_results_and_the_temperatures_it_took() -> None:
    spec = SimulationSpec.model_validate(thermal_stress_formula_spec())
    mesh = two_tets(order=2)
    fields, result = read_results(
        spec,
        mesh,
        HEAT / "thermal-stress-formula-c3d10.frd",
        HEAT / "thermal-stress-formula-c3d10.dat",
        "2.21",
    )
    assert fields.thermal is not None and fields.thermal.heat_flux is None
    # The temperatures the step took, as CalculiX wrote them (five digits): the formula's.
    expected = field_temperatures(spec, mesh).kelvin
    assert list(fields.thermal.temperature) == pytest.approx(expected, rel=1e-5)
    assert result.temperature is not None
    assert result.temperature.min.value == pytest.approx(min(expected), rel=1e-5)
    assert result.temperature.max.value == pytest.approx(max(expected), rel=1e-5)
    assert result.temperature.max.position == pytest.approx([0.01, 0.01, 0.01])
    # No thermal step: no heat flux, heat flows or heat balance.
    assert result.heat_flux is None and result.heat_flows is None and result.heat_balance is None
    assert [x.load_id for x in result.loads or []] == ["p-1", "g-1"]
    assert result.balance is not None and result.balance.force_ratio < 1e-4
    names = [f.name for f in node_fields(fields)]
    assert names == [
        "displacement",
        "vonMises",
        "stress",
        "principalStress",
        "strain",
        "tresca",
        "maxShear",
        "equivalentStrain",
        "stressError",
        "mechanicalStrain",
        "thermalStrain",
        "temperature",
    ]
