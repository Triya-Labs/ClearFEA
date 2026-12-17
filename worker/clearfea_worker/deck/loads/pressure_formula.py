# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pressure by formula: a pressure that varies with the position, as consistent nodal loads
(*CLOAD; SPEC 9.1, M21.3, ADR-296).

Physics-critical. The pressure at a point x of a face is the formula p(x, y, z) (deck/formula.py,
the grammar of M21.14's temperature field), evaluated at the undeformed position in global axes,
in the formula's length unit, and converted from its pressure unit. A positive pressure pushes
on the face towards the body and a negative one pulls, as a uniform pressure does (ADR-026 item
4): the traction is p times the inward normal.

Its consistent nodal loads are integrated over each element face as a hydrostatic pressure's
are (loads/varying.py), the face split where the formula changes sign or falls to zero on part
of it, so that max(0, rho g (h - z)) gives the loads of a hydrostatic pressure with its free
surface at h. Unlike a uniform pressure, written as *DLOAD, these are nodal loads, so the result
reader takes the part on held nodes out of the reactions (applied.py).
"""

from ...meshing.volume import VolumeMesh
from ...spec.simulation_schema import PressureFormulaLoad
from ...units import UnitError, from_si, to_si
from ..common import DeckError
from ..formula import Formula, FormulaError, read
from ..linalg import Vector
from .varying import varying_nodal_loads


def _unit(unit: str, kind: str, what: str) -> None:
    try:
        to_si(0.0, unit, kind)
    except UnitError as error:
        raise DeckError(f"{what}: {error}") from None


def formula_of(load: PressureFormulaLoad) -> Formula:
    """The load's formula, read; DeckError when it is empty, cannot be read or a unit is not of
    its kind."""
    what = f'Pressure by formula "{load.name}"'
    entered = load.formula
    if entered.expression.strip(" \t\n\r") == "":
        raise DeckError(f"{what}: the formula is empty. Enter the pressure as a formula.")
    _unit(entered.length_unit, "length", f"{what}: the length unit of the formula")
    _unit(entered.unit, "pressure", f"{what}: the unit of the formula")
    try:
        return read(entered.expression)
    except FormulaError as error:
        raise DeckError(f"{what}: the formula cannot be read. {error} Correct it.") from None


class _Pressure:
    """The formula's pressure (Pa) at a position (m); DeckError where it gives no number."""

    def __init__(self, load: PressureFormulaLoad) -> None:
        self.load = load
        self.formula = formula_of(load)
        self.length, self.unit = load.formula.length_unit, load.formula.unit

    def __call__(self, x: Vector) -> float:
        a, b, c = (from_si(x[i], self.length, "length") for i in range(3))
        try:
            value = self.formula(a, b, c)
        except FormulaError as error:
            raise DeckError(
                f'Pressure by formula "{self.load.name}" gives no pressure at (x, y, z) = '
                f"({a:.6g}, {b:.6g}, {c:.6g}) {self.length}: {error} Change the formula so that "
                "it gives one at every point of its faces."
            ) from None
        return to_si(value, self.unit, "pressure")


def pressure_formula_nodal_loads(mesh: VolumeMesh, load: PressureFormulaLoad) -> dict[int, Vector]:
    """Nodal forces (N) of ``load`` on its faces, 0-based node -> force; faces must exist.

    DeckError when the formula cannot be read or gives no number at a point of the faces, and
    when it is zero everywhere on them, since the load would then do nothing."""
    pressure = _Pressure(load)

    def traction(x: Vector, inward: Vector) -> Vector:
        p = pressure(x)
        return (p * inward[0], p * inward[1], p * inward[2])

    loads = varying_nodal_loads(mesh, load.faces, pressure, traction)
    if not any(c != 0.0 for f in loads.values() for c in f):
        raise DeckError(
            f'Pressure by formula "{load.name}" is zero everywhere on its faces, so it presses '
            "nowhere. Check the formula, its length unit and the faces."
        )
    return loads
