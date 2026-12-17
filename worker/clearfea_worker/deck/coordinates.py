# SPDX-License-Identifier: AGPL-3.0-or-later
"""Local Cartesian coordinate systems (M16.1, ADR-116, ADR-138). Physics-critical.

A force, a remote load's force and moment, gravity and a prescribed displacement may give
their components in the axes of one of the spec's coordinate systems instead of the global
axes. A system's x axis points along its xDirection; its y axis is the part of its
xyDirection at right angles to x; its z axis is x × y. The three are unit vectors in global
axes, so a vector with local components (a, b, c) is a x + b y + c z in global ones.

Forces, moments and accelerations are turned into global components here, before anything
else reads them. A prescribed displacement keeps its local axes as the directions its nodes
are held in (constraints.py), which the deck writes with a *TRANSFORM where they are off the
global axes.
"""

import math

from ..spec.simulation_schema import (
    AxisDirection,
    BearingLoad,
    CoordinateSystem,
    ForceLoad,
    GravityLoad,
    LineLoad,
    PrescribedDisplacement,
    RemoteLoad,
    SimulationSpec,
)
from .common import DeckError
from .linalg import Vector, cross, dot, norm

#: The unit vectors of a system's x, y and z axes, in global axes.
type Axes = tuple[Vector, Vector, Vector]

GLOBAL: Axes = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))

#: The x direction and the x-y plane direction must be further from parallel than this sine
#: of the angle between them (about 0.06 degrees), so the y axis is well defined.
PARALLEL = 1e-3


def _direction(d: AxisDirection, what: str) -> Vector:
    values = (d.x, d.y, d.z)
    for axis, value in zip("xyz", values, strict=True):
        if value is None:
            raise DeckError(f"{what}: its {axis} component has no value. Enter one.")
    v = (float(d.x or 0.0), float(d.y or 0.0), float(d.z or 0.0))
    length = norm(v)
    if not (length > 0.0 and math.isfinite(length)):
        raise DeckError(f"{what} is zero. Give it a direction, for example 1, 0, 0.")
    return (v[0] / length, v[1] / length, v[2] / length)


def system_axes(system: CoordinateSystem) -> Axes:
    """The unit vectors of the system's x, y and z axes; DeckError when its directions are
    missing, zero or parallel."""
    what = f'Coordinate system "{system.name}"'
    x = _direction(system.x_direction, f"{what}: the x direction")
    xy = _direction(system.xy_direction, f"{what}: the direction in the x-y plane")
    along = dot(xy, x)
    rest = [xy[i] - along * x[i] for i in range(3)]
    length = norm(rest)
    if length < PARALLEL:
        raise DeckError(
            f"{what}: the direction in the x-y plane is along the x direction, so it gives no "
            "y axis. Enter a direction at an angle to x, for example 0, 1, 0 for x along 1, 0, 0."
        )
    y = (rest[0] / length, rest[1] / length, rest[2] / length)
    return (x, y, cross(x, y))


def item_axes(
    spec: SimulationSpec,
    item: ForceLoad | GravityLoad | RemoteLoad | PrescribedDisplacement | BearingLoad | LineLoad,
) -> Axes:
    """The axes ``item``'s components are given in: its coordinate system's, or GLOBAL."""
    ref = item.coordinate_system
    if ref is None:
        return GLOBAL
    for system in spec.coordinate_systems or []:
        if system.id == ref:
            return system_axes(system)
    raise DeckError(
        f'"{item.name}" is given in coordinate system "{ref}", which the setup does not have. '
        "Pick one of its coordinate systems, or the global axes."
    )


def to_global(axes: Axes, local: Vector) -> Vector:
    """A vector with components ``local`` along ``axes``, in global components."""
    if axes is GLOBAL:
        return local
    return (
        sum(local[k] * axes[k][0] for k in range(3)),
        sum(local[k] * axes[k][1] for k in range(3)),
        sum(local[k] * axes[k][2] for k in range(3)),
    )
