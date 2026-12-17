# SPDX-License-Identifier: AGPL-3.0-or-later
"""Uniform temperature change (M2.7, ADR-044): every node starts at 0 K and ends at the change.

CalculiX's thermal strain is alpha * (T - T_initial) for a constant expansion coefficient
(manual, *EXPANSION), so writing *INITIAL CONDITIONS, TYPE=TEMPERATURE at 0 and *TEMPERATURE
at the change in the step gives exactly alpha * change, whatever the absolute temperature was.
No nodal loads are applied, so reactions need no correction (deck/applied.py).

A thermal stress analysis's temperatures given by a formula (M21.14, ADR-293): each node's
temperature is the formula's value at the node's position, written node by node under
*TEMPERATURE in the static step, which then has no thermal step before it.
"""

import math
from dataclasses import dataclass

from ...meshing.volume import VolumeMesh
from ...spec.simulation_schema import SimulationSpec, TemperatureLoad
from ...units import UnitError, from_si, to_si
from ..common import DeckError, si
from ..formula import FormulaError, read
from ..materials import Property, expansion_reference, table


def temperature_change(spec: SimulationSpec) -> tuple[TemperatureLoad, float] | None:
    """The setup's temperature change and its value in kelvin, or None without one.

    DeckError for a second one: a setup has one uniform temperature field.
    """
    found: tuple[TemperatureLoad, float] | None = None
    for load in spec.loads:
        if not isinstance(load, TemperatureLoad):
            continue
        if found is not None:
            raise DeckError(
                f'Temperature change "{load.name}" is a second one. A setup can have one '
                "temperature change; delete the other."
            )
        found = (load, si(load.change, "temperatureDifference", f"{load.name}: temperature change"))
    return found


def expansions(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    needed_by: str = "A temperature change",
    *,
    tables: bool = False,
) -> dict[str, Property]:
    """Thermal expansion coefficient (1/K) of every material a body of the mesh uses, by
    material id; DeckError for a material without one, saying what ``needed_by`` it. With
    ``tables`` (a thermal stress analysis, M5.5, ADR-068), a material's table of mean
    coefficients, with the temperature they are measured from, replaces its one value."""
    material = {m.id: m for m in spec.materials}
    assigned = {b.tag: b.material for b in spec.bodies}
    out: dict[str, Property] = {}
    for tag in sorted(mesh.bodies):
        m = material.get(assigned.get(tag) or "")
        if m is None:
            raise DeckError(f"Body {tag} has no material. Assign a material to it.")
        if m.id in out:
            continue
        what = f'Material "{m.name}"'
        if tables and m.thermal_expansion_table is not None:
            out[m.id] = table(
                m.thermal_expansion_table, "thermalExpansion", f"{what}: thermal expansion table"
            )
            expansion_reference(m.thermal_expansion_table, f"{what}: thermal expansion table")
            continue
        if m.thermal_expansion is None:
            raise DeckError(f"{what} has no thermal expansion. {needed_by} needs it; enter it.")
        out[m.id] = si(m.thermal_expansion, "thermalExpansion", f"{what}: thermal expansion")
    return out


def stress_free_temperature(spec: SimulationSpec) -> float:
    """The stress-free temperature of a thermal stress analysis in kelvin (M5.4, ADR-067): the
    temperature at which the bodies have no thermal strain. DeckError when it is missing or at
    or below absolute zero."""
    entered = spec.stress_free_temperature
    if entered is None:
        raise DeckError(
            "The setup has no stress-free temperature, the temperature at which the bodies have "
            "no thermal strain. Enter it under Analysis."
        )
    kelvin = si(entered, "temperature", "Stress-free temperature")
    if kelvin <= 0.0:
        raise DeckError(
            "The stress-free temperature is at or below absolute zero. Enter a temperature "
            "above 0 K."
        )
    return kelvin


def by_formula(spec: SimulationSpec) -> bool:
    """True when the static step of a thermal stress analysis takes its temperatures from a
    formula instead of a thermal step (M21.14, ADR-293). Another analysis does not read the
    field."""
    return spec.analysis == "thermal_stress" and spec.temperature_field is not None


def static_temperatures(spec: SimulationSpec) -> bool:
    """True when the static step has temperatures, so that CalculiX writes the mechanical
    strain beside the total (M21.7, ADR-303): a thermal stress analysis, from its thermal step
    or a formula, or a linear static one with a temperature change. The deck generator asks
    for it and the result reader reads it by this one rule."""
    if spec.analysis == "thermal_stress":
        return True
    return spec.analysis == "linear_static" and any(
        isinstance(load, TemperatureLoad) for load in spec.loads
    )


@dataclass(frozen=True)
class FieldTemperatures:
    """Each node's temperature from the formula (``kelvin[n]`` for node index n), with the
    formula as entered and the lowest and highest values for the deck's comment lines."""

    expression: str
    length_unit: str
    unit: str
    kelvin: list[float]

    @property
    def lowest(self) -> float:
        return min(self.kelvin)

    @property
    def highest(self) -> float:
        return max(self.kelvin)


def _unit(unit: str, kind: str, what: str) -> None:
    try:
        to_si(0.0, unit, kind)
    except UnitError as error:
        raise DeckError(f"{what}: {error}") from None


def field_temperatures(spec: SimulationSpec, mesh: VolumeMesh) -> FieldTemperatures:
    """The temperature of every node of ``mesh``, in kelvin, from the setup's temperature field
    (M21.14, ADR-293): the formula evaluated at the node's undeformed position, in global axes,
    converted to the formula's length unit, and its value converted from the formula's
    temperature unit. DeckError when the formula cannot be read, a unit is not of its kind, or
    at any node the formula gives no finite number or a temperature at or below absolute zero,
    naming the node and its position."""
    field = spec.temperature_field
    if field is None:
        raise DeckError("The setup gives no temperature formula.")
    entered = field.formula
    where = "Enter it under Analysis."
    if entered.expression.strip(" \t\n\r") == "":
        raise DeckError(f"The temperature formula is empty. {where}")
    _unit(entered.length_unit, "length", "The length unit of the temperature formula")
    _unit(entered.unit, "temperature", "The unit of the temperature formula")
    try:
        formula = read(entered.expression)
    except FormulaError as error:
        raise DeckError(f"The temperature formula cannot be read. {error} Correct it.") from None
    p = mesh.positions
    unit = entered.length_unit
    kelvin: list[float] = []
    for n in range(mesh.node_count):
        x, y, z = (from_si(p[3 * n + i], unit, "length") for i in range(3))
        place = f"node {n + 1}, (x, y, z) = ({x:.6g}, {y:.6g}, {z:.6g}) {unit}"
        try:
            value = formula(x, y, z)
        except FormulaError as error:
            raise DeckError(
                f"The temperature formula gives no temperature at {place}: {error} Change the "
                "formula so that it gives one at every point of the model."
            ) from None
        t = to_si(value, entered.unit, "temperature")
        if not math.isfinite(t) or t <= 0.0:
            raise DeckError(
                f"The temperature formula gives {value:.6g} {entered.unit}, at or below absolute "
                f"zero, at {place}. Check the formula and its units."
            )
        kelvin.append(t)
    return FieldTemperatures(entered.expression, unit, entered.unit, kelvin)
