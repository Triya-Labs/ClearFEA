# SPDX-License-Identifier: AGPL-3.0-or-later
"""Line load: a force per unit length along edges, as consistent nodal loads (*CLOAD; SPEC 9.1's
line pressure, M21.3, ADR-296).

Physics-critical. The load q, a force per unit length in the global axes or a coordinate
system's, is the same at every point of the edges. Its consistent nodal loads are q times the
integral of each node's shape function along the edges' mesh segments (volume.py: two ends, then
the middle node of a second-order segment), with three Gauss points. On a straight segment the
rule is exact: on a second-order one each end gets a sixth of the segment's force and the middle
node two thirds, on a first-order one each end a half. On a curved second-order segment (a round
edge) the length element is no polynomial, and the rule gives the segment's length closely, the
more closely the less it bends. Each node's share is the same fraction of every component, so
the loads add up to q times the length the shares add up to, which the deck states.

A line load concentrates a force on a line of nodes: the stresses right next to the edges are
not meaningful (they grow without limit as the mesh is made finer), and on a body of C3D20R
elements reduced integration can let it deform in hourglass patterns (elements.py).
"""

import math

from ...meshing.volume import NODES_PER_SEGMENT, VolumeMesh
from ...spec.simulation_schema import LineLoad
from ..common import DeckError, si
from ..coordinates import Axes, to_global
from ..linalg import Vector

#: Three Gauss points on [-1, 1]: (xi, weight).
_GAUSS: tuple[tuple[float, float], ...] = (
    (-math.sqrt(0.6), 5 / 9),
    (0.0, 8 / 9),
    (math.sqrt(0.6), 5 / 9),
)


def _segment_shape(order: int, xi: float) -> tuple[list[float], list[float]]:
    """Shape functions of a segment's nodes (ends, then middle) and their derivatives along xi."""
    if order == 1:
        return [(1 - xi) / 2, (1 + xi) / 2], [-0.5, 0.5]
    return (
        [xi * (xi - 1) / 2, xi * (xi + 1) / 2, 1 - xi * xi],
        [xi - 0.5, xi + 0.5, -2 * xi],
    )


def edge_node_weights(mesh: VolumeMesh, edges: list[int]) -> dict[int, float]:
    """The integral of each node's shape function along ``edges`` (m), 0-based node -> weight;
    the weights add up to the edges' meshed length. Every tag must be in the mesh."""
    per = NODES_PER_SEGMENT[mesh.order]
    p = mesh.positions
    rule = [(w, *_segment_shape(mesh.order, xi)) for xi, w in _GAUSS]
    weights: dict[int, float] = {}
    for tag in edges:
        flat = mesh.edges[tag]
        for k in range(0, len(flat), per):
            ids = flat[k : k + per]
            xyz = [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in ids]
            for w, n, d in rule:
                t = [sum(d[j] * xyz[j][i] for j in range(per)) for i in range(3)]
                dl = w * math.sqrt(t[0] ** 2 + t[1] ** 2 + t[2] ** 2)
                for j, node in enumerate(ids):
                    weights[node] = weights.get(node, 0.0) + n[j] * dl
    return weights


def line_vector(load: LineLoad, axes: Axes) -> Vector:
    """The load's force per unit length in N/m, in global components, its entered components
    being along ``axes``; DeckError when a component is missing."""
    what = f'Line load "{load.name}"'
    x, y, z = (
        si(component, "forcePerLength", f"{what}: {axis} component")
        for axis, component in zip("xyz", (load.x, load.y, load.z), strict=True)
    )
    return to_global(axes, (x, y, z))


def line_nodal_loads(mesh: VolumeMesh, load: LineLoad, axes: Axes) -> dict[int, Vector]:
    """Nodal forces (N) of ``load`` along its edges, 0-based node -> force, its components being
    along ``axes``; edges must exist."""
    q = line_vector(load, axes)
    weights = edge_node_weights(mesh, load.edges)
    if not sum(weights.values()) > 0.0:
        raise DeckError(
            f'Line load "{load.name}": its edges have no length in the mesh. Mesh the simulation '
            "again."
        )
    return {node: (q[0] * w, q[1] * w, q[2] * w) for node, w in sorted(weights.items())}
