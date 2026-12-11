# SPDX-License-Identifier: AGPL-3.0-or-later
"""Frictionless support: each flat face held along its own normal, free in its plane (M2.2).

The normal comes from the mesh, so it is the plane the solver sees: the sum of the element
faces' area vectors, each turned away from its element's opposite corner. Every node of the
face, corner and mid-edge, must lie in that plane (DECISIONS.md: planar faces only). A normal
within NORMAL_SNAP of a global axis is taken as that axis, so the common case of a symmetry
plane on x, y or z needs no local coordinate system in the deck.
"""

from ...meshing.volume import TET_FACES, VolumeMesh
from ..common import DeckError
from ..elements import Cells
from ..faces import centre as element_centre
from ..faces import outward, quad_nodes
from ..faces import points as positions_of
from ..linalg import Vector, cross, dot, norm

#: Largest distance of a face node from the face's plane, as a fraction of the face's size.
FLATNESS = 1e-6
#: A unit normal whose other components are all below this is snapped to the axis.
NORMAL_SNAP = 1e-9


def _point(mesh: VolumeMesh, node: int) -> Vector:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def face_normal(mesh: VolumeMesh, tag: int, what: str) -> Vector:
    """The unit outward normal of flat face ``tag``; DeckError if the face is not flat. A
    hexahedron's quadrilateral face adds the cross product of its diagonals, twice its area
    times its normal when it is flat, as a triangle adds twice its own."""
    cells = Cells(mesh)
    total = [0.0, 0.0, 0.0]
    nodes: set[int] = set()
    for element, local in mesh.faces[tag]:
        mapping = cells.mapping(element)
        if mapping.quadrilateral:
            ids = quad_nodes(cells, element, local)
            q = positions_of(mesh, ids)
            n = cross([q[2][i] - q[0][i] for i in range(3)], [q[3][i] - q[1][i] for i in range(3)])
            sign = outward(q, element_centre(mesh, cells, element))
            for i in range(3):
                total[i] += sign * n[i]
            nodes.update(ids)
            continue
        rows = mapping.face_nodes
        base = cells.start(element)
        corners = TET_FACES[local]
        (opposite,) = {0, 1, 2, 3} - set(corners)
        a, b, c = (_point(mesh, mesh.elements[base + k]) for k in corners)
        o = _point(mesh, mesh.elements[base + opposite])
        n = cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
        sign = -1.0 if dot(n, [o[i] - a[i] for i in range(3)]) > 0 else 1.0
        for i in range(3):
            total[i] += sign * n[i]
        nodes.update(mesh.elements[base + k] for k in rows[local])
    length = norm(total)
    if length == 0.0:
        raise DeckError(f"{what}: face {tag} has no area in the mesh. Mesh the simulation again.")
    normal = [x / length for x in total]
    points = [_point(mesh, n) for n in sorted(nodes)]
    centre = [sum(p[i] for p in points) / len(points) for i in range(3)]
    size = max(norm([p[i] - centre[i] for i in range(3)]) for p in points)
    off = max(abs(dot(normal, [p[i] - centre[i] for i in range(3)])) for p in points)
    if off > FLATNESS * size:
        raise DeckError(
            f"{what}: face {tag} is not flat. A frictionless support holds flat faces only; "
            "use a fixed support or a prescribed displacement on a curved face."
        )
    axis = max(range(3), key=lambda i: abs(normal[i]))
    if all(abs(normal[i]) < NORMAL_SNAP for i in range(3) if i != axis):
        snapped = [0.0, 0.0, 0.0]
        snapped[axis] = 1.0 if normal[axis] > 0 else -1.0
        normal = snapped
    return (normal[0], normal[1], normal[2])
