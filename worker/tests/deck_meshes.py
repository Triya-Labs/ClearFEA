# SPDX-License-Identifier: AGPL-3.0-or-later
"""Small hand-made volume meshes for the deck generator tests (no Gmsh needed).

Two tetrahedra share a face: A B C D and B C D E, both positively oriented, with corners
at the origin and on the axes of a 10 mm cube. Face tags: 1 is A C D (x = 0), 2 is A B C
(z = 0), 3 is the two faces B C E and B D E, 4 is A B D (y = 0) and C D E. Edge tags (ADR-105):
1 is A B (on the x axis), 2 is A C (on the y axis), 3 is D E.
"""

from collections.abc import Callable

from clearfea_worker.deck.elements import GMSH_EDGES, HEX_GMSH_EDGES
from clearfea_worker.meshing.volume import C3D20, VolumeMesh

__all__ = ["GMSH_EDGES", "HEX_SIDES", "bonded_tets", "hex_and_tets", "hex_block", "two_tets"]

Point = tuple[float, float, float]

_CORNERS = [
    (0.0, 0.0, 0.0),
    (0.01, 0.0, 0.0),
    (0.0, 0.01, 0.0),
    (0.0, 0.0, 0.01),
    (0.01, 0.01, 0.01),
]
_TETS = [(0, 1, 2, 3), (1, 2, 3, 4)]
#: face tag -> (element, Gmsh local face) pairs; local faces as in TET_FACES.
_FACES = {1: [(0, 2)], 2: [(0, 0)], 3: [(1, 1), (1, 2)], 4: [(0, 1), (1, 3)]}
#: edge tag -> its corner nodes, one mesh segment each.
_EDGES = {1: (0, 1), 2: (0, 2), 3: (3, 4)}


def _with_mid_nodes(
    order: int, corners: list[tuple[float, float, float]], tets: list[tuple[int, ...]]
):
    positions = [c for corner in corners for c in corner]
    elements: list[int] = []
    mids: dict[frozenset[int], int] = {}
    for tet in tets:
        elements.extend(tet)
        if order == 2:
            for a, b in GMSH_EDGES:
                key = frozenset((tet[a], tet[b]))
                if key not in mids:
                    mids[key] = len(positions) // 3
                    positions.extend(
                        (positions[3 * tet[a] + i] + positions[3 * tet[b] + i]) / 2
                        for i in range(3)
                    )
                elements.append(mids[key])
    return positions, elements


#: Two bodies of one tetrahedron each, touching at z = 0 with nodes of their own (M4.3). Body 1
#: lies below: A C B D with A, B, C on the axes' 10 mm marks and D at z = -10 mm. Body 2 stands
#: on a smaller triangle E F G inside A B C, apex H. Face tags: 1 is A C B (z = 0), 2 the other
#: three faces of body 1, 3 is E F G (z = 0), 4 is E F H, 5 is E G H and 6 is F G H.
_BONDED = [
    (0.0, 0.0, 0.0),
    (0.01, 0.0, 0.0),
    (0.0, 0.01, 0.0),
    (0.0, 0.0, -0.01),
    (0.002, 0.001, 0.0),
    (0.006, 0.001, 0.0),
    (0.002, 0.005, 0.0),
    (0.003, 0.002, 0.01),
]


def bonded_tets(order: int) -> VolumeMesh:
    """The two-body mesh above; its bond is faces 1 and 3."""
    positions, elements = _with_mid_nodes(order, _BONDED, [(0, 2, 1, 3), (4, 5, 6, 7)])
    faces = {
        1: [(0, 0)],
        2: [(0, 1), (0, 2), (0, 3)],
        3: [(1, 0)],
        4: [(1, 1)],
        5: [(1, 2)],
        6: [(1, 3)],
    }
    return VolumeMesh(order, positions, elements, {1: (0, 1), 2: (1, 1)}, faces)


def two_tets(order: int, bodies: int = 1) -> VolumeMesh:
    """The two-element mesh, as one body (tag 1) or as two (tags 1 and 2, one element each)."""
    positions = [c for corner in _CORNERS for c in corner]
    elements: list[int] = []
    mids: dict[frozenset[int], int] = {}
    for tet in _TETS:
        elements.extend(tet)
        if order == 2:
            for a, b in GMSH_EDGES:
                key = frozenset((tet[a], tet[b]))
                if key not in mids:
                    mids[key] = len(positions) // 3
                    positions.extend(
                        (positions[3 * tet[a] + i] + positions[3 * tet[b] + i]) / 2
                        for i in range(3)
                    )
                elements.append(mids[key])
    body_map = {1: (0, 2)} if bodies == 1 else {1: (0, 1), 2: (1, 1)}
    edges = {
        tag: [a, b] + ([mids[frozenset((a, b))]] if order == 2 else [])
        for tag, (a, b) in _EDGES.items()
    }
    faces = {k: list(v) for k, v in _FACES.items()}
    return VolumeMesh(order, positions, elements, body_map, faces, edges)


#: The six sides of a hexahedral block by face tag: 1 is x = 0, 2 is x = Lx, 3 is y = 0, 4 is
#: y = Ly, 5 is z = 0, 6 is z = Lz. Each holds the local face of its elements given here
#: (HEX_FACES): local face 2 is an element's x = min side, 3 its x = max, 1 its y = min, 4 its
#: y = max, 0 its z = min and 5 its z = max.
HEX_SIDES = {1: (0, 0, 2), 2: (0, 1, 3), 3: (1, 0, 1), 4: (1, 1, 4), 5: (2, 0, 0), 6: (2, 1, 5)}


def hex_block(
    divisions: tuple[int, int, int] = (2, 1, 1),
    size: Point = (0.02, 0.01, 0.01),
    place: Callable[[Point], Point] | None = None,
) -> VolumeMesh:
    """A box of 20-node hexahedra in Gmsh's numbering, body 1, made by hand (no mesher makes
    hexahedra before M20.8a). ``divisions`` elements along x, y and z over ``size`` (m); every
    node, corner and mid-edge, is put where ``place`` takes its position in the straight box,
    so a ``place`` that is not affine curves the element edges and faces. Face tags are the
    sides of HEX_SIDES; edge tags 1, 2 and 3 are the box's edges along x, y and z through the
    origin, and 4 its edge along x at the far top (y and z at their largest), each a run of
    3-node segments."""
    nx, ny, nz = divisions
    move = place or (lambda x: x)
    positions: list[float] = []
    index: dict[tuple[int, int, int], int] = {}

    def node(i2: int, j2: int, k2: int) -> int:
        """The node at half-steps (i2, j2, k2) of the grid."""
        key = (i2, j2, k2)
        if key not in index:
            index[key] = len(positions) // 3
            x = (i2 * size[0] / (2 * nx), j2 * size[1] / (2 * ny), k2 * size[2] / (2 * nz))
            positions.extend(move(x))
        return index[key]

    elements: list[int] = []
    faces: dict[int, list[tuple[int, int]]] = {tag: [] for tag in HEX_SIDES}
    e = 0
    for i in range(nx):
        for j in range(ny):
            for k in range(nz):
                corners = [
                    (2 * i, 2 * j, 2 * k),
                    (2 * i + 2, 2 * j, 2 * k),
                    (2 * i + 2, 2 * j + 2, 2 * k),
                    (2 * i, 2 * j + 2, 2 * k),
                    (2 * i, 2 * j, 2 * k + 2),
                    (2 * i + 2, 2 * j, 2 * k + 2),
                    (2 * i + 2, 2 * j + 2, 2 * k + 2),
                    (2 * i, 2 * j + 2, 2 * k + 2),
                ]
                ids = [node(*c) for c in corners]
                for a, b in HEX_GMSH_EDGES:
                    m = tuple((corners[a][n] + corners[b][n]) // 2 for n in range(3))
                    ids.append(node(*m))
                elements.extend(ids)
                cell = (i, j, k)
                last = (nx - 1, ny - 1, nz - 1)
                for tag, (axis, high, local) in HEX_SIDES.items():
                    if cell[axis] == (last[axis] if high else 0):
                        faces[tag].append((e, local))
                e += 1
    edges = {
        1: [
            n
            for i in range(nx)
            for n in (node(2 * i, 0, 0), node(2 * i + 2, 0, 0), node(2 * i + 1, 0, 0))
        ],
        2: [
            n
            for j in range(ny)
            for n in (node(0, 2 * j, 0), node(0, 2 * j + 2, 0), node(0, 2 * j + 1, 0))
        ],
        3: [
            n
            for k in range(nz)
            for n in (node(0, 0, 2 * k), node(0, 0, 2 * k + 2), node(0, 0, 2 * k + 1))
        ],
        4: [
            n
            for i in range(nx)
            for n in (
                node(2 * i, 2 * ny, 2 * nz),
                node(2 * i + 2, 2 * ny, 2 * nz),
                node(2 * i + 1, 2 * ny, 2 * nz),
            )
        ],
    }
    return VolumeMesh(2, positions, elements, {1: (0, e)}, faces, edges, types={1: C3D20.code})


def hex_and_tets() -> VolumeMesh:
    """Body 1 a block of two 20-node hexahedra (hex_block), body 2 the two 10-node tetrahedra
    of two_tets moved 30 mm along x, with nodes of their own: two bodies that touch nowhere.
    Faces 1 to 6 are the block's sides; faces 11 to 14 are two_tets' faces 1 to 4."""
    block = hex_block()
    tets = two_tets(order=2)
    offset = block.node_count
    positions = list(block.positions)
    for n in range(tets.node_count):
        x, y, z = tets.positions[3 * n : 3 * n + 3]
        positions.extend((x + 0.03, y, z))
    first = block.element_count
    faces = dict(block.faces)
    for tag, pairs in tets.faces.items():
        faces[10 + tag] = [(first + e, local) for e, local in pairs]
    return VolumeMesh(
        2,
        positions,
        [*block.elements, *(n + offset for n in tets.elements)],
        {1: (0, first), 2: (first, tets.element_count)},
        faces,
        dict(block.edges),
        types={1: C3D20.code},
    )
