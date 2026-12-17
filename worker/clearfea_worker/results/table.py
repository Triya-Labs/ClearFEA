# SPDX-License-Identifier: AGPL-3.0-or-later
"""The run's result summary table (SPEC 11.7; M21.11, ADR-307). Physics-critical.

One row per quantity the run keeps a field of, in the result view's menu order
(apps/web/src/viewer/resultFields.ts, QUANTITIES), each with its smallest and largest value over
every node of the mesh and the node and position where it occurs: the first node holding it,
as the summary's other extremes (results.summary). The values are those of the run's own nodal
fields in float64, before they are written as float32 for the viewer, so a row agrees with the
summary's von Mises, Tresca and safety factor extremes exactly. A vector's magnitude and each of
its components, each tensor component in the global axes (as the fields are kept), and the
derived scalars (von Mises, Tresca, maximum shear, principal stresses, equivalent strain). The
error estimate is left out, as the report's table of extremes leaves it out (ADR-303): its
largest is where the stress is small or changes sign, whatever the mesh, so a smallest and a
largest of it say nothing; the summary keeps its value at the largest von Mises stress
(``stressError.atPeak``). A modal run has none: its mode shapes are scaled to 1 (its table is
the frequency table). A run has one load case today, so the table has one set of rows.
"""

from array import array
from collections.abc import Iterator

import numpy as np

from ..meshing.volume import VolumeMesh
from .fields import (
    NodalFields,
    ThermalFields,
    equivalent_strain_field,
    principal_field,
    thermal_strain_field,
    von_mises_field,
)

#: The tensor components' names in the order the fields keep them.
_TENSOR = ("XX", "YY", "ZZ", "XY", "YZ", "ZX")
_VECTOR = ("X", "Y", "Z")


def _matrix(values: array, width: int) -> np.ndarray:
    return np.frombuffer(values, dtype=np.float64).reshape(-1, width)


def _vector(name: str, values: array) -> Iterator[tuple[str, np.ndarray]]:
    v = _matrix(values, 3)
    yield name, np.sqrt((v**2).sum(axis=1))
    for c, axis in enumerate(_VECTOR):
        yield f"{name}{axis}", v[:, c]


def _tensor(name: str, values: array) -> Iterator[tuple[str, np.ndarray]]:
    t = _matrix(values, 6)
    for c, part in enumerate(_TENSOR):
        yield f"{name}{part}", t[:, c]


def _thermal(fields: ThermalFields) -> Iterator[tuple[str, np.ndarray]]:
    yield "temperature", np.frombuffer(fields.temperature, dtype=np.float64)
    if fields.heat_flux is not None:
        yield from _vector("heatFlux", fields.heat_flux)


def quantities(fields: NodalFields | ThermalFields) -> Iterator[tuple[str, np.ndarray]]:
    """(quantity, its value at every node) for every quantity of the run, in menu order."""
    if isinstance(fields, ThermalFields):
        yield from _thermal(fields)
        return
    yield from _vector("displacement", fields.displacement)
    # The stress and the strain only where the output requests asked for them (M21.9).
    if fields.stress is not None:
        principal = _matrix(principal_field(fields), 3)
        yield "vonMises", np.frombuffer(von_mises_field(fields), dtype=np.float64)
        yield "tresca", principal[:, 0] - principal[:, 2]
        yield "maxShear", 0.5 * (principal[:, 0] - principal[:, 2])
        for c in range(3):
            yield f"principal{c + 1}", principal[:, c]
        yield from _tensor("stress", fields.stress)
    if fields.strain is not None:
        yield from _tensor("strain", fields.strain)
        equivalent = equivalent_strain_field(fields.strain)
        yield "equivalentStrain", np.frombuffer(equivalent, dtype=np.float64)
    if fields.mechanical_strain is not None:
        yield from _tensor("mechanicalStrain", fields.mechanical_strain)
        yield from _tensor("thermalStrain", thermal_strain_field(fields))
    if fields.safety_factor is not None:
        yield "safetyFactor", np.frombuffer(fields.safety_factor, dtype=np.float64)
    # Not the error estimate (stress_error): see the module's docstring.
    if fields.thermal is not None:
        yield from _thermal(fields.thermal)


def _at(mesh: VolumeMesh, values: np.ndarray, node: int) -> dict[str, object]:
    return {
        "value": float(values[node]),
        "node": node,
        "position": list(mesh.positions[3 * node : 3 * node + 3]),
    }


def extremes(mesh: VolumeMesh, fields: NodalFields | ThermalFields) -> list[dict[str, object]]:
    """The summary's ``extremes``: per quantity, its smallest and largest value with the node
    (the first holding it) and its undeformed position."""
    rows = []
    for name, values in quantities(fields):
        if len(values) != mesh.node_count:
            raise ValueError(f"{name} has {len(values)} values for {mesh.node_count} nodes.")
        rows.append(
            {
                "quantity": name,
                "min": _at(mesh, values, int(np.argmin(values))),
                "max": _at(mesh, values, int(np.argmax(values))),
            }
        )
    return rows
