# SPDX-License-Identifier: AGPL-3.0-or-later
"""Gravity, acceleration and centrifugal load: body forces on every element (*DLOAD GRAV and
CENTRIF, M2.3; acceleration M21.9, ADR-312).

CalculiX turns a body load into nodal forces itself. Its reaction output (RF) at a held node
is the reaction plus the load applied at that node (manual section 6.11.5), so the result
reader needs the same nodal forces to take the load back out. This module computes them the
way CalculiX does: the body force density rho * a(x) times each shape function, integrated
with the element's own rule (C3D4: one point; C3D10: four points; C3D20R: 2 x 2 x 2 Gauss
points; C3D20: 3 x 3 x 3, as e_c3d.f's mint3d, M20.5a). worker/spikes/load_check checks the
result node by node against CalculiX's own on curved tetrahedral meshes, and
worker/spikes/hex_check on hexahedra.

The acceleration field is a(x) = g + omega^2 * r(x), with r(x) the distance vector from the
rotation axis to x, at right angles to the axis. An acceleration of the bodies' frame (M21.9,
ADR-312) loads them by their inertia, -rho * a: it is written as gravity of -a, added to the
setup's gravity in g.
"""

import math
from collections.abc import Collection, Iterable
from dataclasses import dataclass

from ...meshing.volume import NODES_PER_ELEMENT, VolumeMesh
from ...spec.simulation_schema import (
    AccelerationLoad,
    CentrifugalLoad,
    GravityLoad,
    SimulationSpec,
)
from ..common import DeckError, si
from ..coordinates import Axes, item_axes, to_global
from ..elements import CCX_NODE_ORDER, HEX_CCX_EDGES, MAPPINGS, Cells
from ..linalg import Vector, norm

#: CalculiX's integration rule for each element order: (r, s, t, weight). The four-point rule
#: for C3D10 has a = (5 + 3 sqrt 5) / 20 and b = (5 - sqrt 5) / 20.
_A = 0.5854101966249685
_B = 0.1381966011250105
RULES: dict[int, tuple[tuple[float, float, float, float], ...]] = {
    1: ((0.25, 0.25, 0.25, 1.0 / 6.0),),
    2: (
        (_B, _B, _B, 1.0 / 24.0),
        (_A, _B, _B, 1.0 / 24.0),
        (_B, _A, _B, 1.0 / 24.0),
        (_B, _B, _A, 1.0 / 24.0),
    ),
}


def shape(order: int, r: float, s: float, t: float) -> tuple[list[float], list[Vector]]:
    """Shape functions and their (r, s, t) derivatives in CalculiX's node order (manual
    section 6.2.6 and 6.2.7): corners 1-4 at the origin, r = 1, s = 1, t = 1, then mid-edge
    nodes on edges 1-2, 2-3, 3-1, 1-4, 2-4, 3-4."""
    u = 1.0 - r - s - t
    if order == 1:
        return [u, r, s, t], [(-1.0, -1.0, -1.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]
    n = [
        u * (2 * u - 1),
        r * (2 * r - 1),
        s * (2 * s - 1),
        t * (2 * t - 1),
        4 * u * r,
        4 * r * s,
        4 * s * u,
        4 * u * t,
        4 * r * t,
        4 * s * t,
    ]
    du = 1 - 4 * u  # d(u(2u - 1))/du times du/dr = -1
    d = [
        (du, du, du),
        (4 * r - 1, 0.0, 0.0),
        (0.0, 4 * s - 1, 0.0),
        (0.0, 0.0, 4 * t - 1),
        (4 * (u - r), -4 * r, -4 * r),
        (4 * s, 4 * r, 0.0),
        (-4 * s, 4 * (u - s), -4 * s),
        (-4 * t, -4 * t, 4 * (u - t)),
        (4 * t, 0.0, 4 * r),
        (0.0, 4 * t, 4 * s),
    ]
    return n, d


#: The corners of a 20-node hexahedron on the reference cube, in CalculiX's numbering: 1 to 4
#: round the bottom (zeta = -1) from (-1, -1), 5 to 8 above them.
_HEX_CORNERS = (
    (-1, -1, -1),
    (1, -1, -1),
    (1, 1, -1),
    (-1, 1, -1),
    (-1, -1, 1),
    (1, -1, 1),
    (1, 1, 1),
    (-1, 1, 1),
)

#: Reference positions of the 20 nodes, corners then the mid-edge nodes of HEX_CCX_EDGES.
_HEX_NODES = _HEX_CORNERS + tuple(
    tuple((_HEX_CORNERS[a][i] + _HEX_CORNERS[b][i]) // 2 for i in range(3))
    for a, b in HEX_CCX_EDGES
)

_G = 1.0 / math.sqrt(3.0)
_H = math.sqrt(0.6)

#: Gauss rules on the reference cube, (xi, eta, zeta, weight): 2 x 2 x 2 for C3D20R and
#: 3 x 3 x 3 for C3D20. Their weights add up to its volume, 8.
HEX_RULES: dict[bool, tuple[tuple[float, float, float, float], ...]] = {
    False: tuple((a, b, c, 1.0) for a in (-_G, _G) for b in (-_G, _G) for c in (-_G, _G)),
    True: tuple(
        (a, b, c, wa * wb * wc)
        for a, wa in ((-_H, 5 / 9), (0.0, 8 / 9), (_H, 5 / 9))
        for b, wb in ((-_H, 5 / 9), (0.0, 8 / 9), (_H, 5 / 9))
        for c, wc in ((-_H, 5 / 9), (0.0, 8 / 9), (_H, 5 / 9))
    ),
}


def hex_shape(xi: float, eta: float, zeta: float) -> tuple[list[float], list[Vector]]:
    """Shape functions of the 20-node hexahedron (serendipity) and their (xi, eta, zeta)
    derivatives, in CalculiX's node order."""
    n: list[float] = []
    d: list[Vector] = []
    for a, b, c in _HEX_NODES:
        x, y, z = 1 + xi * a, 1 + eta * b, 1 + zeta * c
        if a and b and c:
            s = xi * a + eta * b + zeta * c - 2
            n.append(x * y * z * s / 8)
            d.append(
                (
                    a * y * z * (s + x) / 8,
                    b * x * z * (s + y) / 8,
                    c * x * y * (s + z) / 8,
                )
            )
        elif a == 0:
            n.append((1 - xi * xi) * y * z / 4)
            d.append((-2 * xi * y * z / 4, b * (1 - xi * xi) * z / 4, c * (1 - xi * xi) * y / 4))
        elif b == 0:
            n.append(x * (1 - eta * eta) * z / 4)
            d.append(
                (a * (1 - eta * eta) * z / 4, -2 * eta * x * z / 4, c * x * (1 - eta * eta) / 4)
            )
        else:
            n.append(x * y * (1 - zeta * zeta) / 4)
            d.append(
                (
                    a * y * (1 - zeta * zeta) / 4,
                    b * x * (1 - zeta * zeta) / 4,
                    -2 * zeta * x * y / 4,
                )
            )
    return n, d


def _element_rules(
    mesh: VolumeMesh, full: Collection[int]
) -> dict[int, tuple[int, tuple[int, ...], list[tuple[float, list[float], list[Vector]]]]]:
    """For each body: nodes per element, the CalculiX node order and the rule (weight, shape
    functions, derivatives) CalculiX integrates its elements with."""
    tet = [(w, *shape(mesh.order, r, s, t)) for r, s, t, w in RULES[mesh.order]]
    hexes = {
        f: [(w, *hex_shape(xi, eta, zeta)) for xi, eta, zeta, w in HEX_RULES[f]]
        for f in (False, True)
    }
    out = {}
    for body in mesh.bodies:
        kind = mesh.element_type(body)
        if kind.shape == "tetrahedron":
            out[body] = (NODES_PER_ELEMENT[mesh.order], CCX_NODE_ORDER[mesh.order], tet)
        else:
            out[body] = (kind.nodes, MAPPINGS[kind.code].node_order, hexes[body in full])
    return out


@dataclass(frozen=True)
class BodyLoad:
    """The acceleration field of all gravity and centrifugal loads of a setup, in SI.

    ``gravity`` in m/s^2; ``omega2`` the square of the angular velocity in rad^2/s^2 (0 when
    there is no centrifugal load), about the axis through ``point`` (m) along unit ``axis``.
    """

    gravity: Vector
    omega2: float = 0.0
    point: Vector = (0.0, 0.0, 0.0)
    axis: Vector = (0.0, 0.0, 1.0)

    def acceleration(self, x: Vector) -> Vector:
        g = self.gravity
        if self.omega2 == 0.0:
            return g
        d = [x[i] - self.point[i] for i in range(3)]
        along = sum(d[i] * self.axis[i] for i in range(3))
        return (
            g[0] + self.omega2 * (d[0] - along * self.axis[0]),
            g[1] + self.omega2 * (d[1] - along * self.axis[1]),
            g[2] + self.omega2 * (d[2] - along * self.axis[2]),
        )


def gravity_vector(load: GravityLoad | AccelerationLoad, axes: Axes) -> Vector:
    """The load's acceleration in m/s^2, in global components, its entered components being
    along ``axes`` (coordinates.item_axes, M16.1); DeckError when a component is missing. For
    an acceleration of the frame (M21.9) that is the frame's acceleration, as entered: the
    gravity it loads the bodies with is its opposite (body_loads)."""
    kind = "Gravity" if isinstance(load, GravityLoad) else "Acceleration"
    what = f'{kind} "{load.name}"'
    x, y, z = (
        si(component, "acceleration", f"{what}: {axis} component")
        for axis, component in zip("xyz", (load.x, load.y, load.z), strict=True)
    )
    return to_global(axes, (x, y, z))


@dataclass(frozen=True)
class Rotation:
    """A centrifugal load in SI: angular velocity (rad/s), a point on the axis (m) and the
    axis's unit direction."""

    omega: float
    point: Vector
    axis: Vector


def rotation(load: CentrifugalLoad) -> Rotation:
    """The load in SI; DeckError when a value is missing or the direction is zero."""
    what = f'Centrifugal load "{load.name}"'
    omega = si(load.angular_velocity, "angularVelocity", f"{what}: angular velocity")
    p = load.axis_point
    point = tuple(
        si(c, "length", f"{what}: {axis} coordinate of the point on the axis")
        for axis, c in zip("xyz", (p.x, p.y, p.z), strict=True)
    )
    d = load.axis_direction
    direction = (d.x, d.y, d.z)
    for axis, c in zip("xyz", direction, strict=True):
        if c is None:
            raise DeckError(f"{what}: the {axis} component of the axis direction has no value.")
    length = norm([c for c in direction if c is not None])
    if not (length > 0.0 and math.isfinite(length)):
        raise DeckError(f"{what}: the axis direction is zero. Give the axis a direction.")
    unit = tuple(c / length for c in direction if c is not None)
    return Rotation(omega, (point[0], point[1], point[2]), (unit[0], unit[1], unit[2]))


def body_loads(spec: SimulationSpec) -> tuple[Vector | None, Rotation | None]:
    """The setup's gravity loads and the opposite of its accelerations (M21.9, ADR-312) added
    up (None without any) and its centrifugal load (None without one). DeckError for a second
    centrifugal load: CalculiX allows one per element set."""
    gravity: list[float] | None = None
    spin: Rotation | None = None
    for load in spec.loads:
        if isinstance(load, (GravityLoad, AccelerationLoad)):
            g = gravity_vector(load, item_axes(spec, load))
            sign = 1.0 if isinstance(load, GravityLoad) else -1.0
            gravity = [(gravity or [0.0] * 3)[i] + sign * g[i] for i in range(3)]
        elif isinstance(load, CentrifugalLoad):
            if spin is not None:
                raise DeckError(
                    f'Centrifugal load "{load.name}" is a second one. A setup can have one '
                    "centrifugal load; delete the other."
                )
            spin = rotation(load)
    return (None if gravity is None else (gravity[0], gravity[1], gravity[2])), spin


def densities(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    need: str = "Gravity, acceleration and centrifugal loads need it",
) -> dict[int, float]:
    """Density (kg/m^3) of every body of the mesh; DeckError for a material without one,
    saying what ``need``s it."""
    material = {m.id: m for m in spec.materials}
    assigned = {b.tag: b.material for b in spec.bodies}
    out = {}
    for tag in sorted(mesh.bodies):
        m = material.get(assigned.get(tag) or "")
        if m is None:
            raise DeckError(f"Body {tag} has no material. Assign a material to it.")
        what = f'Material "{m.name}"'
        if m.density is None:
            raise DeckError(f"{what} has no density. {need}; enter it.")
        value = si(m.density, "density", f"{what}: density")
        if not value > 0.0:
            raise DeckError(f"{what}: the density must be greater than zero.")
        out[tag] = value
    return out


def body_load(spec: SimulationSpec) -> BodyLoad | None:
    """The acceleration field of all body loads of the setup, or None when it has none."""
    gravity, spin = body_loads(spec)
    if gravity is None and spin is None:
        return None
    g = gravity or (0.0, 0.0, 0.0)
    if spin is None:
        return BodyLoad(g)
    return BodyLoad(g, spin.omega**2, spin.point, spin.axis)


def body_nodal_forces(
    mesh: VolumeMesh,
    density: dict[int, float],
    load: BodyLoad,
    nodes: Iterable[int] | None = None,
    full: Collection[int] = frozenset(),
) -> dict[int, Vector]:
    """Nodal forces (N) of ``load`` on bodies of density ``density`` (body tag -> kg/m^3).

    With ``nodes``, only those nodes' forces are computed (from the elements that use them),
    which is all the result reader needs and much less work on a large mesh. ``full`` names
    the hexahedral bodies written as C3D20 rather than C3D20R (elements.full_integration).
    """
    cells = Cells(mesh)
    rules = _element_rules(mesh, full)
    wanted = None if nodes is None else set(nodes)
    p = mesh.positions
    out: dict[int, list[float]] = {}
    for tag, (first, count) in sorted(mesh.bodies.items()):
        rho = density.get(tag, 0.0)
        if rho == 0.0:
            continue
        npe, order, rule = rules[tag]
        for e in range(first, first + count):
            base = cells.start(e)
            ids = [mesh.elements[base + k] for k in order]
            if wanted is not None and wanted.isdisjoint(ids):
                continue
            xyz = [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in ids]
            for weight, n, d in rule:
                j = [
                    [sum(d[k][c] * xyz[k][row] for k in range(npe)) for c in range(3)]
                    for row in range(3)
                ]
                det = (
                    j[0][0] * (j[1][1] * j[2][2] - j[1][2] * j[2][1])
                    - j[0][1] * (j[1][0] * j[2][2] - j[1][2] * j[2][0])
                    + j[0][2] * (j[1][0] * j[2][1] - j[1][1] * j[2][0])
                )
                x = tuple(sum(n[k] * xyz[k][i] for k in range(npe)) for i in range(3))
                a = load.acceleration((x[0], x[1], x[2]))
                scale = rho * weight * abs(det)
                for k, node in enumerate(ids):
                    if wanted is not None and node not in wanted:
                        continue
                    f = out.setdefault(node, [0.0, 0.0, 0.0])
                    for i in range(3):
                        f[i] += n[k] * scale * a[i]
    return {node: (f[0], f[1], f[2]) for node, f in sorted(out.items())}


def body_load_resultant(
    mesh: VolumeMesh,
    density: dict[int, float],
    load: BodyLoad,
    full: Collection[int] = frozenset(),
) -> tuple[Vector, Vector, float]:
    """Total force (N) and its moment about the origin (N·m) of ``load``: the sum of
    body_nodal_forces and of their moments, integrated directly (the shape functions add up
    to one and interpolate the position, so the two are the same, with less work); and its
    gross size, the sum of the sizes of the integration points' forces (N)."""
    cells = Cells(mesh)
    rules = _element_rules(mesh, full)
    p = mesh.positions
    force = [0.0, 0.0, 0.0]
    moment = [0.0, 0.0, 0.0]
    gross = 0.0
    for tag, (first, count) in sorted(mesh.bodies.items()):
        rho = density.get(tag, 0.0)
        if rho == 0.0:
            continue
        npe, order, rule = rules[tag]
        for e in range(first, first + count):
            base = cells.start(e)
            ids = [mesh.elements[base + k] for k in order]
            xyz = [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in ids]
            for weight, n, d in rule:
                j = [
                    [sum(d[k][c] * xyz[k][row] for k in range(npe)) for c in range(3)]
                    for row in range(3)
                ]
                det = (
                    j[0][0] * (j[1][1] * j[2][2] - j[1][2] * j[2][1])
                    - j[0][1] * (j[1][0] * j[2][2] - j[1][2] * j[2][0])
                    + j[0][2] * (j[1][0] * j[2][1] - j[1][1] * j[2][0])
                )
                x = tuple(sum(n[k] * xyz[k][i] for k in range(npe)) for i in range(3))
                a = load.acceleration((x[0], x[1], x[2]))
                scale = rho * weight * abs(det)
                f = (scale * a[0], scale * a[1], scale * a[2])
                gross += norm(f)
                for i in range(3):
                    force[i] += f[i]
                moment[0] += x[1] * f[2] - x[2] * f[1]
                moment[1] += x[2] * f[0] - x[0] * f[2]
                moment[2] += x[0] * f[1] - x[1] * f[0]
    return (force[0], force[1], force[2]), (moment[0], moment[1], moment[2]), gross
