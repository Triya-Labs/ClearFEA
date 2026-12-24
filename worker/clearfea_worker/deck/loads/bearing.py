# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bearing load: a force on cylindrical faces carried as a bearing's pressure (*CLOAD; SPEC 9.1,
M21.3, ADR-296).

Physics-critical. SPEC 9.1 spreads a bearing load F over a cylindrical face as a pressure
p(θ) = p0 cos θ on its compressive half and nothing on the other half, p0 such that the pressure
adds up to F, with no axial component. Here:

- The axis is the faces' cylinder as the mesh holds it, fitted to their corner nodes as a
  cylindrical support's is (loads/cylindrical.py, ADR-291), with the same refusals; several faces
  (a bore is often two half faces) must lie on one cylinder, which is fitted to all their
  corners together.
- The force must be at right angles to that axis. A part along it larger than AXIAL of the
  force is refused, since a bearing carries no axial force; a smaller one, the round-off of
  components typed for an axis that is not a global one, is left out and said in the deck.
- At a point x of the faces, r is the unit radial direction from the axis through x and s says
  where the body is: +1 on a bore (the body outside the cylinder: the pressure pushes away from
  the axis), -1 on a shaft (towards it), from the element faces' inward normals, which must
  agree. With d the force's direction, cos θ = s r . d, and the traction is
  p0 max(0, cos θ) s r: along the cylinder's own radius, so it has no axial part at all, and
  zero on the half the force pulls away from. The faces are split where cos θ changes sign
  (loads/varying.py).
- p0 is the force's size over the integral of max(0, cos θ) cos θ dA, so the nodal loads add up
  to the force along d exactly. Across d they add up to what the faces leave unbalanced: nothing
  on a whole bore or shaft, up to the mesh's round-off; a load that pushes across d by more than
  SIDEWAYS of its force is refused, since the faces then do not wrap round the half the force
  pushes on (one half of a bore split in two, with the force across the split).
"""

from dataclasses import dataclass

from ...meshing.volume import VolumeMesh
from ...spec.simulation_schema import BearingLoad
from ..common import DeckError, si
from ..coordinates import Axes, to_global
from ..linalg import Vector, dot, norm
from .cylindrical import (
    Cylinder,
    face_corners,
    face_cylinder,
    fit_cylinder,
    round_enough,
)
from .varying import face_inward_normals, varying_nodal_loads

#: A part of the force along the axis up to this fraction of its size is round-off, left out.
AXIAL = 1e-3
#: The nodal loads may push across the force's direction by at most this fraction of it.
SIDEWAYS = 0.01


def bearing_force(load: BearingLoad, axes: Axes) -> Vector:
    """The load's force in newtons, in global components, its entered components being along
    ``axes``; DeckError when a component is missing."""
    what = f'Bearing load "{load.name}"'
    x, y, z = (
        si(component, "force", f"{what}: {axis} component")
        for axis, component in zip("xyz", (load.x, load.y, load.z), strict=True)
    )
    return to_global(axes, (x, y, z))


def bearing_cylinder(mesh: VolumeMesh, load: BearingLoad) -> Cylinder:
    """The one cylinder of the load's faces as the mesh holds them; DeckError when a face is not
    cylindrical (as a cylindrical support's) or the faces are not on one cylinder."""
    what = f'Bearing load "{load.name}"'
    cylinders = [face_cylinder(mesh, tag, what, "bearing") for tag in load.faces]
    if len(cylinders) == 1:
        return cylinders[0]
    points: list[Vector] = []
    areas: list[Vector] = []
    for tag in load.faces:
        corners, normals = face_corners(mesh, tag)
        points.extend(corners)
        areas.extend(normals)
    centroid = [sum(p[i] for p in points) / len(points) for i in range(3)]
    size = max(norm([p[i] - centroid[i] for i in range(3)]) for p in points)
    together = fit_cylinder(points, areas)
    if together is None or not round_enough(together, size):
        faces = ", ".join(str(t) for t in load.faces[:-1]) + f" and {load.faces[-1]}"
        raise DeckError(
            f"{what}: faces {faces} do not lie on one cylinder, so they have no one axis for a "
            "bearing. Put a bearing load on the faces of one bore or shaft only, and a load of "
            "its own on each other one."
        )
    return together


def _radial(cylinder: Cylinder, x: Vector) -> Vector | None:
    """The unit direction from the axis through ``x``, or None on the axis."""
    a, c = cylinder.axis, cylinder.point
    d = [x[i] - c[i] for i in range(3)]
    h = dot(d, a)
    q = [d[i] - h * a[i] for i in range(3)]
    length = norm(q)
    if length == 0.0:
        return None
    return (q[0] / length, q[1] / length, q[2] / length)


@dataclass(frozen=True)
class Bearing:
    """A bearing load as the deck writes it: its nodal forces (N), the cylinder, whether the body
    lies outside it (a bore) or inside (a shaft), the force carried (N, at right angles to the
    axis), the axial part left out (N), the peak pressure p0 (Pa) and the part of the nodal
    loads across the force's direction (N)."""

    loads: dict[int, Vector]
    cylinder: Cylinder
    bore: bool
    force: Vector
    axial: float
    peak: float
    sideways: float


def bearing_nodal_loads(mesh: VolumeMesh, load: BearingLoad, axes: Axes) -> Bearing:
    """The load's nodal forces and what the deck says of them; faces must exist. DeckError when
    a component is missing or the force is zero, when the faces are not on one cylinder, when
    the force has a part along the axis, when the faces are bores and shafts at once, when the
    force pushes on none of them and when the faces do not wrap round the half it pushes on."""
    what = f'Bearing load "{load.name}"'
    entered = bearing_force(load, axes)
    size = norm(entered)
    if size == 0.0:
        raise DeckError(f"{what} is zero. Enter the force the bearing carries.")
    cylinder = bearing_cylinder(mesh, load)
    a = cylinder.axis
    axial = dot(entered, a)
    if abs(axial) > AXIAL * size:
        raise DeckError(
            f"{what} has a part of {abs(axial):.6g} N along the axis of its faces, "
            f"({a[0]:.6g}, {a[1]:.6g}, {a[2]:.6g}), and a bearing carries no axial force. Enter "
            "the force at right angles to the axis, and the axial part as a Force on the same "
            "faces or on the shoulder that takes it."
        )
    force = (entered[0] - axial * a[0], entered[1] - axial * a[1], entered[2] - axial * a[2])
    magnitude = norm(force)
    d = (force[0] / magnitude, force[1] / magnitude, force[2] / magnitude)
    # A bore when every element face's inward normal points away from the axis, a shaft when
    # every one points towards it.
    sides = set()
    for x, inward in face_inward_normals(mesh, load.faces):
        r = _radial(cylinder, x)
        if r is not None:
            sides.add(dot(inward, r) > 0.0)
    if len(sides) != 1:
        raise DeckError(
            f"{what}: its faces are a bore in places and a shaft in others: the body lies "
            "outside the cylinder at some of them and inside it at others. Put a bearing load on "
            "the faces of one bore or one shaft."
        )
    s = 1.0 if sides.pop() else -1.0

    def cosine(x: Vector) -> float:
        r = _radial(cylinder, x)
        return 0.0 if r is None else s * dot(r, d)

    def traction(x: Vector, inward: Vector) -> Vector:
        r = _radial(cylinder, x)
        if r is None:
            return (0.0, 0.0, 0.0)
        c = s * dot(r, d)
        if c <= 0.0:
            return (0.0, 0.0, 0.0)
        weight = c * norm(inward) * s
        return (weight * r[0], weight * r[1], weight * r[2])

    unit = varying_nodal_loads(mesh, load.faces, cosine, traction)
    total = [sum(f[i] for f in unit.values()) for i in range(3)]
    along = dot(total, d)
    if not along > 0.0:
        raise DeckError(
            f"{what} pushes on none of its faces: on a bore the force points away from all of "
            "them, on a shaft towards them. Check the force's direction and the faces."
        )
    peak = magnitude / along
    loads = {node: (peak * f[0], peak * f[1], peak * f[2]) for node, f in unit.items()}
    across = [peak * (total[i] - along * d[i]) for i in range(3)]
    sideways = norm(across)
    if sideways > SIDEWAYS * magnitude:
        raise DeckError(
            f"{what}: its faces do not wrap evenly round the half the force pushes on, so its "
            f"pressure would also push across the force by {sideways:.6g} N, "
            f"{100 * sideways / magnitude:.3g} percent of it. Select every face of the bore or "
            "shaft (a round face is often two halves), or check the force's direction. Where a "
            "notch, a slot or a hole cuts the faces, use a Force on them instead; where nothing "
            "does, the mesh is too coarse there, so set a smaller Face size on them."
        )
    return Bearing(loads, cylinder, s > 0.0, force, axial, peak, sideways)
