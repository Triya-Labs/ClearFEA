# SPDX-License-Identifier: AGPL-3.0-or-later
"""Small hand-made volume meshes for the deck generator tests (no Gmsh needed).

Two tetrahedra share a face: A B C D and B C D E, both positively oriented, with corners
at the origin and on the axes of a 10 mm cube. Face tags: 1 is A C D (x = 0), 2 is A B C
(z = 0), 3 is the two faces B C E and B D E, 4 is A B D (y = 0) and C D E. Edge tags (ADR-105):
1 is A B (on the x axis), 2 is A C (on the y axis), 3 is D E.
"""

import math
from collections.abc import Callable
from itertools import permutations

from clearfea_worker.deck.elements import GMSH_EDGES, HEX_GMSH_EDGES
from clearfea_worker.meshing.volume import C3D20, TET_FACES, VolumeMesh

__all__ = [
    "GMSH_EDGES",
    "HEX_SIDES",
    "bonded_tets",
    "hex_and_tets",
    "hex_beside_tet_cube",
    "hex_bonded_to_tet_cube",
    "hex_block",
    "ring_place",
    "tet_cube",
    "tet_ring",
    "two_tets",
]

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


def tet_cube(origin: Point = (0.0, 0.0, 0.0), size: float = 0.01) -> VolumeMesh:
    """A cube of side ``size`` (m) at ``origin`` cut into six 10-node tetrahedra round its
    diagonal from ``origin`` to the far corner (each runs from the near corner to the far one
    along the cube's edges, one axis at a time), every one positively oriented, body 1, made by
    hand. Face tags are the cube's sides as in HEX_SIDES: 1 is x at its smallest, 2 x at its
    largest, 3 and 4 the same for y, 5 and 6 for z; each holds two triangles."""
    corners = [tuple(origin[i] + size * ((k >> i) & 1) for i in range(3)) for k in range(8)]
    tets = []
    for axes in permutations(range(3)):
        path = [0]
        for axis in axes:
            path.append(path[-1] | (1 << axis))
        a, b, c, d = (corners[k] for k in path)
        u, v, w = ([q[i] - a[i] for i in range(3)] for q in (b, c, d))
        volume = (
            u[0] * (v[1] * w[2] - v[2] * w[1])
            - u[1] * (v[0] * w[2] - v[2] * w[0])
            + u[2] * (v[0] * w[1] - v[1] * w[0])
        )
        tets.append(tuple(path) if volume > 0 else (path[0], path[2], path[1], path[3]))
    positions, elements = _with_mid_nodes(2, corners, tets)
    faces: dict[int, list[tuple[int, int]]] = {tag: [] for tag in HEX_SIDES}
    for e, tet in enumerate(tets):
        for local, face in enumerate(TET_FACES):
            ids = [tet[k] for k in face]
            for tag, (axis, high, _) in HEX_SIDES.items():
                if all((corner >> axis) & 1 == high for corner in ids):
                    faces[tag].append((e, local))
    return VolumeMesh(2, positions, elements, {1: (0, len(tets))}, faces)


def hex_beside_tet_cube() -> VolumeMesh:
    """Body 1 a block of two 20-node hexahedra, 20 x 10 x 10 mm from the origin (hex_block),
    body 2 a 10 mm cube of six 10-node tetrahedra (tet_cube) from (30, 0, 0) mm, with nodes of
    their own: two bodies that touch nowhere. Faces 1 to 6 are the block's sides and 11 to 16
    the cube's, both in HEX_SIDES' order; edges as in hex_block."""
    block = hex_block()
    cube = tet_cube((0.03, 0.0, 0.0))
    offset = block.node_count
    first = block.element_count
    faces = dict(block.faces)
    for tag, pairs in cube.faces.items():
        faces[10 + tag] = [(first + e, local) for e, local in pairs]
    return VolumeMesh(
        2,
        [*block.positions, *cube.positions],
        [*block.elements, *(n + offset for n in cube.elements)],
        {1: (0, first), 2: (first, cube.element_count)},
        faces,
        dict(block.edges),
        types={1: C3D20.code},
    )


def hex_bonded_to_tet_cube(
    divisions: tuple[int, int, int] = (2, 1, 1),
    *,
    tets_first: bool = False,
    place: Callable[[Point], Point] | None = None,
) -> VolumeMesh:
    """A block of 20-node hexahedra, 20 x 10 x 10 mm from the origin (hex_block with
    ``divisions``), and a 10 mm cube of six 10-node tetrahedra (tet_cube) from (20, 0, 0) mm,
    each with nodes of its own: the block's side x = 20 mm (face 2) touches the cube's side
    x = 20 mm (face 11), as two bodies of an assembly meshed apart do (ADR-058). Faces 1 to 6
    are the block's sides and 11 to 16 the cube's, both in HEX_SIDES' order; edges as in
    hex_block. The block is body 1 and the cube body 2; with ``tets_first`` the cube is body 1
    and comes first in the lists and the block is body 2, so that a hexahedral block is tried
    both before and after a tetrahedral one in the flat element list. ``place`` moves the
    cube's and the block's nodes alike (it must map the shared side onto itself to keep the
    two faces touching)."""
    block = hex_block(divisions, place=place)
    cube = tet_cube((0.02, 0.0, 0.0))
    if place is not None:
        moved = []
        for n in range(cube.node_count):
            moved.extend(place(tuple(cube.positions[3 * n : 3 * n + 3])))  # type: ignore[arg-type]
        cube = VolumeMesh(2, moved, cube.elements, cube.bodies, cube.faces)
    first, second = (cube, block) if tets_first else (block, cube)
    offset = first.node_count
    start = first.element_count
    shifted = {
        tag: [(start + e, local) for e, local in pairs] for tag, pairs in second.faces.items()
    }
    first_faces = {tag: list(pairs) for tag, pairs in first.faces.items()}
    block_faces, cube_faces = (shifted, first_faces) if tets_first else (first_faces, shifted)
    faces = dict(block_faces)
    for tag, pairs in cube_faces.items():
        faces[10 + tag] = pairs
    block_range = (start, block.element_count) if tets_first else (0, block.element_count)
    cube_range = (0, cube.element_count) if tets_first else (start, cube.element_count)
    block_shift = offset if tets_first else 0
    edges = {tag: [n + block_shift for n in nodes] for tag, nodes in block.edges.items()}
    return VolumeMesh(
        2,
        [*first.positions, *second.positions],
        [*first.elements, *(n + offset for n in second.elements)],
        {1: cube_range, 2: block_range} if tets_first else {1: block_range, 2: cube_range},
        faces,
        edges,
        types={2 if tets_first else 1: C3D20.code},
    )


def ring_place(
    inner: float = 0.04,
    outer: float = 0.06,
    arc: float = math.pi,
    length: float = 0.02,
    turn: Callable[[Point], Point] | None = None,
) -> Callable[[Point], Point]:
    """Where a point of the unit box goes on a ring (M21.2): x runs from the ``inner`` radius
    to the ``outer``, y round the axis from 0 to ``arc`` (radians), z along it over ``length``
    (m); ``turn`` then moves it, so that the ring's axis need not be z. The map has a positive
    Jacobian, so it keeps each element's orientation."""
    move = turn or (lambda p: p)

    def place(p: Point) -> Point:
        r = inner + (outer - inner) * p[0]
        t = arc * p[1]
        return move((r * math.cos(t), r * math.sin(t), length * p[2]))

    return place


def tet_ring(
    divisions: tuple[int, int, int] = (1, 4, 1),
    place: Callable[[Point], Point] | None = None,
    order: int = 2,
) -> VolumeMesh:
    """A ring of 10-node (``order`` 2) or 4-node (1) tetrahedra, body 1, made by hand (M21.2):
    the unit box cut into ``divisions`` cells along x, y and z, each cell cut into six
    tetrahedra round its diagonal as tet_cube's, every node, corner and mid-edge, put where
    ``place`` (default ring_place()) takes it. So the corners and mid-edge nodes of the curved
    sides lie on their cylinders, as a mesher puts them, and every element face on them has
    its corners at two places round the axis or at two heights, so it runs along the axis. Face
    tags are the box's sides as in HEX_SIDES: 1 the bore (x smallest), 2 the outside, 3 and 4
    the cut faces at the start and the end of the arc, 5 the base and 6 the top."""
    nx, ny, nz = divisions
    move = place or ring_place()
    positions: list[float] = []
    index: dict[tuple[int, int, int], int] = {}

    def node(key: tuple[int, int, int]) -> int:
        """The node at half-steps ``key`` of the grid."""
        if key not in index:
            index[key] = len(positions) // 3
            positions.extend(move((key[0] / (2 * nx), key[1] / (2 * ny), key[2] / (2 * nz))))
        return index[key]

    elements: list[int] = []
    faces: dict[int, list[tuple[int, int]]] = {tag: [] for tag in HEX_SIDES}
    last = (2 * nx, 2 * ny, 2 * nz)
    e = 0
    for i in range(nx):
        for j in range(ny):
            for k in range(nz):
                cell = [
                    (2 * i + 2 * (c & 1), 2 * j + (c & 2), 2 * k + (c >> 1 & 2)) for c in range(8)
                ]
                for axes in permutations(range(3)):
                    path = [0]
                    for axis in axes:
                        path.append(path[-1] | (1 << axis))
                    keys = [cell[c] for c in path]
                    a, b, c, d = ([keys[q][n] / last[n] for n in range(3)] for q in range(4))
                    u, v, w = ([q[n] - a[n] for n in range(3)] for q in (b, c, d))
                    volume = (
                        u[0] * (v[1] * w[2] - v[2] * w[1])
                        - u[1] * (v[0] * w[2] - v[2] * w[0])
                        + u[2] * (v[0] * w[1] - v[1] * w[0])
                    )
                    if volume < 0:
                        keys = [keys[0], keys[2], keys[1], keys[3]]
                    elements.extend(node(key) for key in keys)
                    for q, r in GMSH_EDGES if order == 2 else ():
                        elements.append(
                            node(tuple((keys[q][n] + keys[r][n]) // 2 for n in range(3)))
                        )
                    for local, face in enumerate(TET_FACES):
                        corners = [keys[m] for m in face]
                        for tag, (axis, high, _) in HEX_SIDES.items():
                            side = last[axis] if high else 0
                            if all(corner[axis] == side for corner in corners):
                                faces[tag].append((e, local))
                    e += 1
    return VolumeMesh(order, positions, elements, {1: (0, e)}, faces)
