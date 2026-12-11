# SPDX-License-Identifier: AGPL-3.0-or-later
"""The quadrilateral faces of hexahedra, for the loads and supports written on faces (M20.5a,
ADR-214).

Physics-critical. A 20-node hexahedron's face is an 8-node quadrilateral: four corners going
round it, counter-clockwise seen from outside (``elements.HEX_FACE_NODES``), then the
mid-edge nodes between corners 1-2, 2-3, 3-4 and 4-1. On the reference square the corners
sit at (xi, eta) = (-1, -1), (1, -1), (1, 1), (-1, 1) and the mid-edge nodes at (0, -1),
(1, 0), (0, 1), (-1, 0). Its shape functions are the serendipity ones:

    corner i:           N = (1 + xi xi_i)(1 + eta eta_i)(xi xi_i + eta eta_i - 1) / 4
    mid-edge, xi_i = 0: N = (1 - xi²)(1 + eta eta_i) / 2
    mid-edge, eta_i = 0: N = (1 + xi xi_i)(1 - eta²) / 2

Under a uniform traction on a flat parallelogram face each corner gets -1/12 of the face's
force and each mid-edge node 1/3 (SPEC 4.10 item 2): the corners pull the other way.

Triangular faces of tetrahedra keep their own code in each load (loads/force.py), unchanged,
so a tetrahedral deck is the same byte for byte; a hexahedron's faces take the branch here.
"""

import math
from collections.abc import Sequence

from ..meshing.volume import VolumeMesh
from .elements import Cells
from .linalg import Vector

_G = 1.0 / math.sqrt(3.0)
_H = math.sqrt(0.6)

#: Gauss rule of 3 x 3 points on the reference square: (xi, eta, weight), the weights adding up
#: to its area, 4. Exact to degree 5 in each direction, like the seven-point rule of a
#: triangle; the rule for the loads ClearFEA integrates itself (force, remote, hydrostatic,
#: elastic support).
QUAD_RULE: tuple[tuple[float, float, float], ...] = tuple(
    (a, b, wa * wb)
    for a, wa in ((-_H, 5 / 9), (0.0, 8 / 9), (_H, 5 / 9))
    for b, wb in ((-_H, 5 / 9), (0.0, 8 / 9), (_H, 5 / 9))
)

#: Gauss rule of 2 x 2 points, each of weight 1.
QUAD_RULE_2: tuple[tuple[float, float, float], ...] = tuple(
    (a, b, 1.0) for a in (-_G, _G) for b in (-_G, _G)
)

#: Reference positions of the eight nodes of a quadrilateral face, in face order.
_NODES = ((-1, -1), (1, -1), (1, 1), (-1, 1), (0, -1), (1, 0), (0, 1), (-1, 0))


def quad_shape(xi: float, eta: float) -> tuple[list[float], list[tuple[float, float]]]:
    """Shape functions of an 8-node quadrilateral's nodes at (xi, eta) and their derivatives
    along xi and eta."""
    n: list[float] = []
    d: list[tuple[float, float]] = []
    for a, b in _NODES:
        if a and b:
            n.append((1 + xi * a) * (1 + eta * b) * (xi * a + eta * b - 1) / 4)
            d.append(
                (
                    a * (1 + eta * b) * (2 * xi * a + eta * b) / 4,
                    b * (1 + xi * a) * (xi * a + 2 * eta * b) / 4,
                )
            )
        elif a == 0:
            n.append((1 - xi * xi) * (1 + eta * b) / 2)
            d.append((-xi * (1 + eta * b), b * (1 - xi * xi) / 2))
        else:
            n.append((1 + xi * a) * (1 - eta * eta) / 2)
            d.append((a * (1 - eta * eta) / 2, -eta * (1 + xi * a)))
    return n, d


def quad_nodes(cells: Cells, element: int, local: int) -> list[int]:
    """The mesh nodes (0-based) of a hexahedron's local face, in face order."""
    start = cells.start(element)
    elements = cells.mesh.elements
    return [elements[start + k] for k in cells.mapping(element).face_nodes[local]]


def points(mesh: VolumeMesh, nodes: Sequence[int]) -> list[Vector]:
    """The positions (m) of ``nodes``."""
    p = mesh.positions
    return [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in nodes]


def centre(mesh: VolumeMesh, cells: Cells, element: int) -> Vector:
    """The mean of a hexahedron's eight corners: a point inside it, which tells the outward
    side of each of its faces."""
    corners = points(mesh, cells.nodes(element)[:8])
    return (
        sum(c[0] for c in corners) / 8,
        sum(c[1] for c in corners) / 8,
        sum(c[2] for c in corners) / 8,
    )


def outward(xyz: Sequence[Vector], inside: Vector) -> float:
    """1.0 when the quadrilateral's corner turn (cross product of its diagonals) points away
    from ``inside``, else -1.0."""
    a, b, c, d = xyz[:4]
    p = [c[i] - a[i] for i in range(3)]
    q = [d[i] - b[i] for i in range(3)]
    n = (p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0])
    mid = [sum(x[i] for x in xyz[:4]) / 4 for i in range(3)]
    return -1.0 if sum(n[i] * (inside[i] - mid[i]) for i in range(3)) > 0.0 else 1.0
