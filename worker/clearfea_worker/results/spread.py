# SPDX-License-Identifier: AGPL-3.0-or-later
"""How far the elements round the largest nodal von Mises stress disagree there (M21.15,
ADR-315). Physics-critical; pure.

CalculiX writes a node's stress as the mean, over the elements that share the node, of each
element's own stress there, which it extrapolates from the element's integration points
(results.fields): a 10-node tetrahedron (C3D10) by the linear field through its 4 points, a
20-node hexahedron with reduced integration (C3D20R) by the trilinear field through its 8, one
with full integration (C3D20) by the triquadratic field through its 27, a 4-node tetrahedron
(C3D4) by its one point's value; a mid-edge node of the first two takes the mean of its edge's
corners, of a C3D20 the triquadratic field's value there (checked with ccx 2.21: averaging the
tensors these give reproduces the result file's nodal stresses to the ``.dat`` file's seven
digits, tests/test_peak_spread.py).

The largest nodal value and the largest at the points (results.integration) are not at the same
place: the nodes lie on the elements' faces, the points inside. A hexahedron's points lie deep,
a fifth of an element from each face for C3D20R, so where the stress changes evenly through a
few elements, as in bending through a swept wall, the two differ by a quarter or more on a
result that is exact (the second reading of M21.7). Like is compared with like here instead:
each element's own stress at a node against the averaged stress there, both at the node and
both from the same points. Where the elements reproduce the field they agree, whatever its
gradient; where the mesh is too coarse for the stress, or the stress is singular, they do not.
At a peak that lies on a plane of symmetry of the mesh the elements on either side agree at the
peak node by symmetry, so every node of the elements that hold the peak node is looked at.

``spread``: at each node of the elements that hold the peak node, the von Mises stress of the
difference between each element's own stress tensor there and the averaged one, as a fraction
of the averaged von Mises stress there, or of half the peak where that is less (a node of little
stress is weighed against the peak's region, not against itself); the largest over every such
node and element.
"""

from collections.abc import Mapping

import numpy as np

from ..meshing.volume import VolumeMesh

#: A node whose averaged von Mises stress is below this share of the peak has its spread
#: measured against this share of the peak instead of its own stress.
PEAK_SHARE = 0.5

#: CalculiX's 4 points of a C3D10 in the element's natural coordinates (ξ, η, ζ), corners 1 to
#: 4 at (0, 0, 0), (1, 0, 0), (0, 1, 0) and (0, 0, 1): point k lies nearest corner k.
_A, _B = 0.585410196624968, 0.138196601125011
TET_POINTS = np.array([[_B, _B, _B], [_A, _B, _B], [_B, _A, _B], [_B, _B, _A]])

#: Gmsh's corner numbering of a hexahedron in natural coordinates; CalculiX numbers the corners
#: alike (deck.elements).
HEX_CORNERS = np.array(
    [
        [-1, -1, -1],
        [1, -1, -1],
        [1, 1, -1],
        [-1, 1, -1],
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
    ],
    dtype=float,
)

#: Mid-edge nodes in Gmsh's order (deck.elements: GMSH_EDGES, HEX_GMSH_EDGES).
TET_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))
HEX_EDGES = (
    (0, 1),
    (0, 3),
    (0, 4),
    (1, 2),
    (1, 5),
    (2, 3),
    (2, 6),
    (3, 7),
    (4, 5),
    (4, 7),
    (5, 6),
    (6, 7),
)


def _hex_points(per_axis: tuple[float, ...]) -> np.ndarray:
    """CalculiX's points of a hexahedron: ξ fastest, then η, then ζ."""
    return np.array([[x, y, z] for z in per_axis for y in per_axis for x in per_axis])


def _trilinear(p: np.ndarray) -> np.ndarray:
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    return np.column_stack([np.ones(len(p)), x, y, z, x * y, y * z, z * x, x * y * z])


def _triquadratic(p: np.ndarray) -> np.ndarray:
    powers = [(i, j, k) for i in range(3) for j in range(3) for k in range(3)]
    return np.column_stack([p[:, 0] ** i * p[:, 1] ** j * p[:, 2] ** k for i, j, k in powers])


def _linear(p: np.ndarray) -> np.ndarray:
    return np.column_stack([np.ones(len(p)), p])


def extrapolation(nodes: int, points: int) -> np.ndarray:
    """The (nodes × points) matrix that takes an element's stresses at its integration points to
    its own stresses at its nodes, in Gmsh's node order, as CalculiX extrapolates them: for a
    C3D4 (4 nodes, 1 point), C3D10 (10, 4), C3D20R (20, 8) and C3D20 (20, 27). ValueError for
    any other pair."""
    if nodes == 4 and points == 1:
        corners = np.ones((4, 1))
        edges: tuple[tuple[int, int], ...] = ()
    elif nodes == 10 and points == 4:
        tet = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=float)
        corners = _linear(tet) @ np.linalg.inv(_linear(TET_POINTS))
        edges = TET_EDGES
    elif nodes == 20 and points == 8:
        g = 1.0 / np.sqrt(3.0)
        corners = _trilinear(HEX_CORNERS) @ np.linalg.inv(_trilinear(_hex_points((-g, g))))
        edges = HEX_EDGES
    elif nodes == 20 and points == 27:
        g = np.sqrt(0.6)
        middles = np.array([(HEX_CORNERS[a] + HEX_CORNERS[b]) / 2 for a, b in HEX_EDGES])
        at = np.vstack([HEX_CORNERS, middles])
        return _triquadratic(at) @ np.linalg.inv(_triquadratic(_hex_points((-g, 0.0, g))))
    else:
        raise ValueError(f"No extrapolation of {points} integration points to {nodes} nodes.")
    rows = [*corners, *((corners[a] + corners[b]) / 2 for a, b in edges)]
    return np.array(rows)


def von_mises(tensors: np.ndarray) -> np.ndarray:
    """Von Mises stress of (..., 6) tensors in the result file's order xx, yy, zz, xy, yz, zx."""
    xx, yy, zz, xy, yz, zx = (tensors[..., k] for k in range(6))
    return np.sqrt(
        0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3.0 * (xy**2 + yz**2 + zx**2)
    )


def _blocks(mesh: VolumeMesh) -> list[tuple[int, int, int, int, np.ndarray]]:
    """Each body's run: tag, first element, count, nodes per element and its (count × nodes)
    node indices."""
    out = []
    offset = 0
    elements = mesh.elements
    for tag, (first, count) in sorted(mesh.bodies.items(), key=lambda b: b[1][0]):
        npe = mesh.element_type(tag).nodes
        conn = np.asarray(elements[offset : offset + count * npe], dtype=np.int64)
        out.append((tag, first, count, npe, conn.reshape(count, npe)))
        offset += count * npe
    return out


def peak_patch(mesh: VolumeMesh, peak: int) -> tuple[np.ndarray, np.ndarray]:
    """The nodes looked at round node ``peak`` (every node of the elements that hold it) and
    the elements whose own stresses there are needed (every element with a node among them),
    as boolean masks over the mesh's nodes and elements."""
    blocks = _blocks(mesh)
    nodes = np.zeros(mesh.node_count, dtype=bool)
    for _, _, _, _, conn in blocks:
        holds = (conn == peak).any(axis=1)
        nodes[conn[holds].ravel()] = True
    elements = np.zeros(mesh.element_count, dtype=bool)
    for _, first, count, _, conn in blocks:
        elements[first : first + count] = nodes[conn].any(axis=1)
    return nodes, elements


def peak_spread(
    mesh: VolumeMesh,
    stress: np.ndarray,
    peak: int,
    own: Mapping[int, np.ndarray],
    points: Mapping[int, int],
) -> float:
    """The spread round node ``peak`` (the module's text): ``stress`` is the averaged nodal
    stress, (nodes × 6) in the result file's order; ``own`` maps each element of peak_patch's
    elements to its stresses at its integration points, (points × 6) in the same order and in
    CalculiX's order of the points; ``points`` maps each body's tag to its elements' number of
    points. KeyError when an element the patch needs is missing from ``own``."""
    nodes, wanted = peak_patch(mesh, peak)
    top = float(von_mises(stress[peak]))
    if top <= 0.0:
        return 0.0
    largest = 0.0
    for tag, first, count, npe, conn in _blocks(mesh):
        chosen = np.flatnonzero(wanted[first : first + count])
        if not len(chosen):
            continue
        matrix = extrapolation(npe, points[tag])
        at_points = np.stack([own[first + int(k)] for k in chosen])
        at_nodes = np.einsum("np,epk->enk", matrix, at_points)
        held = conn[chosen]
        averaged = stress[held]
        share = von_mises(at_nodes - averaged) / np.maximum(von_mises(averaged), PEAK_SHARE * top)
        share[~nodes[held]] = 0.0
        largest = max(largest, float(share.max()))
    return largest
