# SPDX-License-Identifier: AGPL-3.0-or-later
"""The faces the display mesh cannot hold at its smallest triangle, drawn from the kernel's own
triangles instead (M20.34, ADR-264).

The display mesh is a surface mesh by Gmsh with a smallest triangle edge, the floor (ADR-229).
Gmsh's triangles are as long as they are wide, so a curved face far narrower than the floor
is beyond them, in two ways that were measured:

- a face closed on itself round its axis (the side of a hole or a pin, a cone, a torus) whose
  way round is under about three floors, over a stretch of some length: the triangles at
  the floor reach round it and meet themselves, Gmsh falls back on another algorithm, and
  that one does not end. A hole narrower than a 6500th of the model, a solid cone of
  3 degrees or less and a horn torus stopped an import there;
- a strip (a small fillet along an edge): Gmsh fills it with triangles at the floor along its
  whole length, each of them a sliver, at seconds to a minute a face, and the long edges it
  shares carry that spacing into the flat faces beside it. A block with every edge rounded
  under a millimetre took minutes.

OpenCASCADE's own triangulation (BRepMesh, which Gmsh holds for every face of the model as its
"STL representation") follows a face's shape, not a size: a thin cylinder is a few long
triangles. So a face found narrow by `narrow_faces` is drawn from that, and left out of Gmsh's
surface mesh.

The faces of a body must still meet at the same points along the edges they share: the web
app reads which faces meet, at what angle, and whether a body's drawn surface is closed (its
moments of inertia) from triangle sides that two faces both have. So the kernel's points
along the edges of a narrow face are given to Gmsh as those edges' own nodes, and Gmsh meshes
the faces beside it from them (`joined_patches`): one mesh without a gap, as it was when Gmsh
drew every face. Two things are added to the kernel's triangles on the way, since the kernel
holds them to a distance from the face and not to an angle: a side inside the face across
which the face turns by more than a sixteenth of a turn is halved, and a side along a curved
edge is split at the point of the edge under the third corner of the triangle on it where it
passes that point by more than a tenth of the corner's height, so that the angle between two
faces read from their triangles at an edge is the angle there.

Where the kernel's triangles cannot be joined to the edges (its points on an edge are not
those of the face on the other side, or an edge cannot be measured), the narrow faces are
drawn from the kernel's triangles as they are (`kernel_patches`) and the edges they bound are
given the nodes their neighbours ask for without them (`ease_edges`): the faces then do not
share their points, which the web app reports as a surface that is not closed. Every other
face is meshed by Gmsh exactly as before, and a model without a narrow face takes none of
this: its display mesh is the one it had. A face that cannot be measured, and a face the
kernel gives no triangles for, also go the way they went before.

Nothing here touches the analysis mesh. The candidate bonds are measured on the display mesh
(``bonds.py``): a narrow face's triangles are the kernel's, with their corners on the face.
"""

import math
from collections import defaultdict
from types import ModuleType

from .display import FacePatch

#: A curved face whose width (its area over its longest edge) is under this many floors is
#: narrow. At 2.5 floors a fillet's strip took Gmsh 2 to 21 s a face, at 6.5 floors a block
#: with twelve of them gave 264,000 triangles; the narrowest curved face of the committed
#: models that is not a strip made on purpose is 18 floors wide (the corpus's B03).
STRIP_WIDTH_FLOORS = 8.0
#: A face closed round its axis is narrow where the way round it is under this many floors...
ROUND_FLOORS = 3.0
#: ...over a stretch along the axis longer than this many floors. A sphere's pole is such a
#: stretch of half a floor, and a cone's tip one of 0.48 / sin(half angle) floors: 1.4 at 20
#: degrees, which Gmsh meshes, 5.5 at 5 degrees, where it takes half a minute, and 9 at 3
#: degrees, where it does not end.
STRETCH_FLOORS = 2.0
#: Points round a closed face and rings along it that the measure samples; a ring between two
#: samples where the way round crosses ROUND_FLOORS is then found by halving.
RING_POINTS = 16
RINGS = 16
HALVINGS = 24
#: Two points this close, as a fraction of the model's size, are one (a face closed on itself).
CLOSED = 1e-7
#: The angle between neighbouring sides of the kernel's triangles (BRepMesh's angular
#: deflection): a sixteenth of a turn, as the display mesh asks of Gmsh.
KERNEL_ANGLE = 2 * math.pi / 16
#: The fewest segments of an eased edge that closes on itself (a hole's rim).
CLOSED_EDGE_SEGMENTS = 3
#: Points of an edge at which the curvature of the faces beside it is read.
EDGE_SAMPLES = 9
#: A side of the kernel's triangles shorter than this many floors is not halved (the kernel's
#: own smallest side is a tenth of its deflection).
SHORTEST_SIDE_FLOORS = 0.1
#: A side along a curved edge may pass the point of the edge under a triangle's third corner
#: by this share of the triangle's height there: the angle between two faces read from such
#: a triangle is then off by under 6 degrees.
SAG_SHARE = 0.1
#: Two of the kernel's points this close, as a fraction of the model's size, are one node. The
#: web app tells two points of a body apart on a grid of a ten-millionth of the body's size,
#: after reading them as 32-bit numbers: two nodes further apart than this stay two there
#: (a cell of the grid is 1.7 ten-millionths across, and the rounding moves each point by
#: half a ten-millionth at most on a part no further from the origin than its own size).
SAME_POINT = 3e-7
#: Halving the sides across which a face turns must not take the area drawn further from the
#: face's own area than it was by more than this share of it (see `joined_patches`). Sound
#: triangles stay well inside it (the kernel's own of a small cylinder were up to 3.4 % over
#: the face's area, and halving took a spline fillet's from 1.3 % under to 2.8 % over);
#: triangles on points that are not on the face covered it 1.8 and 2.6 times.
AREA_SLACK = 0.05
#: A boundary side of a narrow face lies on the edge both its ends are this close to, in floors.
ON_EDGE_FLOORS = 0.25
#: Gmsh element types: a 3-node triangle, a 2-node line, a point.
_TRIANGLE = 2
_LINE = 1
_POINT = 15

Point = tuple[float, float, float]


class NotJoined(Exception):
    """The kernel's triangles of the narrow faces could not be joined to the model's edges."""


def _points(gmsh: ModuleType, tag: int, uv: list[float]) -> list[tuple[float, float, float]]:
    xyz = [float(c) for c in gmsh.model.getValue(2, tag, uv)]
    return [(xyz[i], xyz[i + 1], xyz[i + 2]) for i in range(0, len(xyz), 3)]


def _edges(gmsh: ModuleType, tag: int) -> list[int]:
    """The edges of a face, its seam among them (the boundary Gmsh gives of a face closed on
    itself leaves the seam out: it is passed twice, once each way)."""
    return sorted({abs(int(edge)) for edge in gmsh.model.getAdjacencies(2, tag)[1]})


def _closed(
    gmsh: ModuleType, tag: int, lo: list[float], hi: list[float], axis: int, size: float
) -> bool:
    """True when the face meets itself across its parameter ``axis`` (0: u, 1: v)."""
    other = 1 - axis
    uv: list[float] = []
    for fraction in (0.25, 0.5, 0.75):
        at = lo[other] + fraction * (hi[other] - lo[other])
        for end in (lo[axis], hi[axis]):
            pair = [0.0, 0.0]
            pair[axis], pair[other] = end, at
            uv += pair
    points = _points(gmsh, tag, uv)
    return all(
        math.dist(points[i], points[i + 1]) <= CLOSED * size for i in range(0, len(points), 2)
    )


def _narrow_stretch(
    gmsh: ModuleType, tag: int, lo: list[float], hi: list[float], axis: int, floor: float
) -> float:
    """The length along the face, across its closed parameter ``axis``, over which the way
    round it is under ROUND_FLOORS floors."""
    other = 1 - axis
    limit = ROUND_FLOORS * floor

    def ring(at: float) -> tuple[float, tuple[float, float, float]]:
        """The way round the face at ``at`` of the other parameter, and a point of the ring."""
        uv: list[float] = []
        for i in range(RING_POINTS + 1):
            pair = [0.0, 0.0]
            pair[axis] = lo[axis] + i / RING_POINTS * (hi[axis] - lo[axis])
            pair[other] = at
            uv += pair
        points = _points(gmsh, tag, uv)
        return sum(math.dist(a, b) for a, b in zip(points, points[1:], strict=False)), points[0]

    def crossing(below: float, above: float) -> float:
        """Where between a ring under the limit and one over it the way round is the limit."""
        for _ in range(HALVINGS):
            middle = (below + above) / 2
            if ring(middle)[0] < limit:
                below = middle
            else:
                above = middle
        return below

    stations = [lo[other] + j / RINGS * (hi[other] - lo[other]) for j in range(RINGS + 1)]
    rings = [ring(at) for at in stations]
    length = 0.0
    for j in range(RINGS):
        (round_a, point_a), (round_b, point_b) = rings[j], rings[j + 1]
        if round_a >= limit and round_b >= limit:
            continue
        start, end = point_a, point_b
        if round_a >= limit:
            start = ring(crossing(stations[j + 1], stations[j]))[1]
        elif round_b >= limit:
            end = ring(crossing(stations[j], stations[j + 1]))[1]
        length += math.dist(start, end)
    return length


def narrow_faces(gmsh: ModuleType, size: float, floor: float) -> list[int]:
    """The curved faces of the model in the Gmsh session that the display mesh cannot hold at
    its ``floor`` (its smallest triangle edge; ``size`` is the model's diagonal): a strip under
    STRIP_WIDTH_FLOORS floors wide, or a face closed round its axis that is under ROUND_FLOORS
    floors round over more than STRETCH_FLOORS floors of its length. Flat faces are never
    narrow: Gmsh meshes a flat sliver between its edges' nodes.
    """
    found = []
    for _, tag in gmsh.model.getEntities(2):
        try:
            narrow = _narrow(gmsh, tag, size, floor)
        except Exception:
            # A face Gmsh cannot measure (no area, no point at a parameter) is left to Gmsh's
            # surface mesh, which says what is wrong with it, as before.
            narrow = False
        if narrow:
            found.append(tag)
    return found


def _narrow(gmsh: ModuleType, tag: int, size: float, floor: float) -> bool:
    model = gmsh.model
    kind = model.getType(2, tag)
    if kind == "Plane":
        return False
    area = float(model.occ.getMass(2, tag))
    lengths = [float(model.occ.getMass(1, edge)) for edge in _edges(gmsh, tag)]
    longest = max(lengths, default=0.0)
    if longest > 0 and area / longest < STRIP_WIDTH_FLOORS * floor:
        return True
    if kind == "Cylinder":
        # As far round at every height: a narrow one is a strip by the rule above.
        return False
    bounds = model.getParametrizationBounds(2, tag)
    lo, hi = [float(c) for c in bounds[0]], [float(c) for c in bounds[1]]
    return any(
        _closed(gmsh, tag, lo, hi, axis, size)
        and _narrow_stretch(gmsh, tag, lo, hi, axis, floor) > STRETCH_FLOORS * floor
        for axis in (0, 1)
    )


def _kernel(
    gmsh: ModuleType, tags: list[int], floor: float
) -> tuple[dict[int, Point], dict[int, list[int]]]:
    """The kernel's triangles of the faces ``tags``: the points by node, and for each face its
    triangles' corners, three nodes a triangle (none for a face the kernel gave no triangles).
    The mesh of the session is empty afterwards, and its options are as they were.

    The triangles stay within one ``floor`` of the face (BRepMesh's linear deflection, as a
    length), their sides along an edge turn by at most a sixteenth of a turn from one to the
    next where they can be a tenth of a floor or longer (BRepMesh's smallest side is a tenth
    of its deflection), and their corners lie on the face.
    """
    model = gmsh.model
    asked = {
        "Mesh.StlLinearDeflectionRelative": 0,
        "Mesh.StlLinearDeflection": floor,
        "Mesh.StlAngularDeflection": KERNEL_ANGLE,
    }
    before = {name: gmsh.option.getNumber(name) for name in asked}
    try:
        for name, value in asked.items():
            gmsh.option.setNumber(name, value)
        model.mesh.importStl()
        node_tags, coords, _ = model.mesh.getNodes()
        xyz = {
            int(t): (float(coords[3 * i]), float(coords[3 * i + 1]), float(coords[3 * i + 2]))
            for i, t in enumerate(node_tags)
        }
        corners: dict[int, list[int]] = {}
        for tag in tags:
            types, _, nodes = model.mesh.getElements(2, tag)
            corners[tag] = [
                int(node)
                for kind, conn in zip(types, nodes, strict=True)
                if int(kind) == _TRIANGLE
                for node in conn
            ]
    finally:
        model.mesh.clear()
        for name, value in before.items():
            gmsh.option.setNumber(name, value)
    return xyz, corners


def kernel_patches(gmsh: ModuleType, tags: list[int], floor: float) -> dict[int, FacePatch]:
    """The kernel's own triangles of the faces ``tags``, as the kernel gives them; a face it
    gave none is left out (Gmsh then meshes it, as before). The mesh of the session is empty
    afterwards. The faces drawn this way do not share their points with the faces beside
    them: this is the way taken when `joined_patches` cannot join them.
    """
    if not tags:
        return {}
    try:
        xyz, corners = _kernel(gmsh, tags, floor)
    except Exception:
        # The kernel could not triangulate the model: Gmsh meshes every face, as before.
        return {}
    patches = {}
    for tag in tags:
        local: dict[int, int] = {}
        positions: list[float] = []
        triangles: list[int] = []
        for node in corners[tag]:
            if node not in local:
                local[node] = len(local)
                positions.extend(xyz[node])
            triangles.append(local[node])
        if triangles:
            patches[tag] = FacePatch(tag, positions, triangles)
    return patches


Triangle = tuple[int, int, int]


def _side(a: int, b: int) -> tuple[int, int]:
    return (a, b) if a < b else (b, a)


def joined_patches(
    gmsh: ModuleType, tags: list[int], size: float, floor: float
) -> dict[int, FacePatch]:
    """The kernel's triangles of the faces ``tags``, joined to the model's edges: the session's
    mesh holds, afterwards, the kernel's points along every edge of those faces as that edge's
    nodes, so that a surface mesh made with ``Mesh.MeshOnlyEmpty`` starts the other faces from
    them and every face meets its neighbours at the same points.

    Raises NotJoined, or whatever Gmsh raises, when that cannot be done; the session's mesh
    is then to be cleared by the caller.
    """
    model = gmsh.model
    xyz, corners = _kernel(gmsh, tags, floor)
    # One node for one point: the kernel repeats a face's points along its seam and at a pole,
    # and gives two faces the same points along the edge between them. Points closer than
    # SAME_POINT of the model are one too: where a face closes in a point (a horn torus) the
    # kernel's points crowd closer than the web app tells points apart, and triangles
    # between them would be sides shared by more than two.
    # That holds among faces that meet: two bodies' faces that lie on each other (a pin in
    # its hole) have the same points and keep their own nodes, as in a mesh by Gmsh.
    reach = SAME_POINT * size
    meeting = _meeting(gmsh, tags)
    points: list[Point] = []
    known: dict[tuple[int, Point], int] = {}
    cells: dict[tuple[int, int, int, int], list[int]] = defaultdict(list)

    def node_at(group: int, point: Point) -> int:
        if (group, point) in known:
            return known[(group, point)]
        x, y, z = (math.floor(c / reach) for c in point)
        near = [
            n
            for i in (x - 1, x, x + 1)
            for j in (y - 1, y, y + 1)
            for k in (z - 1, z, z + 1)
            for n in cells.get((group, i, j, k), ())
            if math.dist(points[n], point) <= reach
        ]
        if near:
            known[(group, point)] = min(near)
        else:
            known[(group, point)] = len(points)
            cells[(group, x, y, z)].append(len(points))
            points.append(point)
        return known[(group, point)]

    faces: dict[int, list[Triangle]] = {}
    for tag in tags:
        triangles: list[Triangle] = []
        raw = corners[tag]
        for i in range(0, len(raw), 3):
            a, b, c = (node_at(meeting[tag], xyz[n]) for n in raw[i : i + 3])
            if a != b and b != c and c != a:
                triangles.append((a, b, c))
        if not triangles:
            raise NotJoined(f"The kernel gave no triangles for face {tag}.")
        faces[tag] = triangles
        # Halving brings the triangles nearer the face, and so their area nearer its area.
        # Where it does not, the kernel could not place a point on the face (a hole a tenth
        # of a micrometre wide is at the kernel's own precision in metres, and the points it
        # answers are anywhere near): its triangles are kept as they came.
        true = float(model.occ.getMass(2, tag))
        halved = _turned(gmsh, tag, triangles, points, floor)
        if true > 0 and (
            abs(_area(halved, points) / true - 1)
            <= abs(_area(triangles, points) / true - 1) + AREA_SLACK
        ):
            faces[tag] = halved
    chains = _chains(gmsh, faces, points, floor)
    _held_to_edges(gmsh, faces, chains, points)

    node = {n: n + 1 for n in range(len(points))}
    vertices: dict[int, int] = {}
    for chain in chains.values():
        for vertex, n in chain.ends:
            if vertices.setdefault(vertex, n) != n:
                raise NotJoined(f"Vertex {vertex} has two of the kernel's points.")
    if len(set(vertices.values())) != len(vertices):
        raise NotJoined("Two vertices share one of the kernel's points.")
    for vertex, n in sorted(vertices.items()):
        model.mesh.addNodes(0, vertex, [node[n]], list(points[n]))
        model.mesh.addElementsByType(vertex, _POINT, [], [node[n]])
    for edge, chain in sorted(chains.items()):
        inner = chain.nodes[1:-1]
        if inner:
            model.mesh.addNodes(
                1,
                edge,
                [node[n] for n in inner],
                [c for n in inner for c in points[n]],
                chain.at[1:-1],
            )
        model.mesh.addElementsByType(
            edge,
            _LINE,
            [],
            [node[n] for pair in zip(chain.nodes, chain.nodes[1:], strict=False) for n in pair],
        )
    patches = {}
    for tag in tags:
        local: dict[int, int] = {}
        positions: list[float] = []
        indices: list[int] = []
        for triangle in faces[tag]:
            for n in triangle:
                if n not in local:
                    local[n] = len(local)
                    positions.extend(points[n])
                indices.append(local[n])
        patches[tag] = FacePatch(tag, positions, indices)
    return patches


def _meeting(gmsh: ModuleType, tags: list[int]) -> dict[int, int]:
    """For each of the faces ``tags`` a number, the same for faces that meet at a vertex, or
    that meet faces that do, and so on."""
    model = gmsh.model
    group = {tag: tag for tag in tags}

    def first(tag: int) -> int:
        while group[tag] != tag:
            tag = group[tag]
        return tag

    at: dict[int, int] = {}
    for tag in tags:
        for edge in _edges(gmsh, tag):
            for vertex in model.getAdjacencies(1, edge)[1]:
                other = at.setdefault(int(vertex), tag)
                one, two = first(tag), first(other)
                group[max(one, two)] = min(one, two)
    return {tag: first(tag) for tag in tags}


def _normals(gmsh: ModuleType, tag: int, at: list[Point]) -> list[Point | None]:
    """The face's unit normal at each of the points ``at``; None where it has none (a pole)."""
    model = gmsh.model

    def read(some: list[Point]) -> list[Point | None]:
        uv = model.getParametrization(2, tag, [c for point in some for c in point])
        flat = [float(c) for c in model.getNormal(tag, uv)]
        found: list[Point | None] = []
        for i in range(0, len(flat), 3):
            length = math.sqrt(sum(c * c for c in flat[i : i + 3]))
            found.append(
                (flat[i] / length, flat[i + 1] / length, flat[i + 2] / length)
                if length > 0 and math.isfinite(length)
                else None
            )
        return found

    if not at:
        return []
    try:
        return read(at)
    except Exception:
        found = []
        for point in at:
            try:
                found.extend(read([point]))
            except Exception:
                found.append(None)
        return found


def _turned(
    gmsh: ModuleType, tag: int, triangles: list[Triangle], points: list[Point], floor: float
) -> list[Triangle]:
    """``triangles`` of the face ``tag`` with every side inside the face halved, at the face,
    across which the face turns by more than KERNEL_ANGLE; new points are added to ``points``.

    The kernel holds its triangles within a distance of the face. On a small fillet that is
    one triangle across a quarter turn, and the web app, which reads the angle between two
    faces from their triangles at the edge, would find a tangent fillet 45 degrees off.
    A side along an edge of the face is never halved here, and none shorter than
    SHORTEST_SIDE_FLOORS floors.
    """
    model = gmsh.model
    normal: dict[int, Point | None] = {}

    def learn(nodes: list[int]) -> None:
        fresh = [n for n in nodes if n not in normal]
        normal.update(zip(fresh, _normals(gmsh, tag, [points[n] for n in fresh]), strict=True))

    def turn(a: int, b: int) -> float:
        one, other = normal[a], normal[b]
        if one is None or other is None:
            return 0.0
        return math.acos(max(-1.0, min(1.0, sum(x * y for x, y in zip(one, other, strict=True)))))

    learn(sorted({n for triangle in triangles for n in triangle}))
    most = 64 * len(triangles) + 1024
    refused: set[tuple[int, int]] = set()
    while len(triangles) < most:
        users: dict[tuple[int, int], list[int]] = defaultdict(list)
        for i, triangle in enumerate(triangles):
            for k in range(3):
                users[_side(triangle[k], triangle[(k + 1) % 3])].append(i)
        wide = sorted(
            (-turn(a, b), a, b)
            for (a, b), on in users.items()
            if len(on) == 2
            and (a, b) not in refused
            and math.dist(points[a], points[b]) > SHORTEST_SIDE_FLOORS * floor
            and turn(a, b) > KERNEL_ANGLE
        )
        taken: set[int] = set()
        halved: dict[int, list[Triangle]] = {}
        for _, a, b in wide:
            on = users[(a, b)]
            if taken.intersection(on):
                continue
            middle = [(x + y) / 2 for x, y in zip(points[a], points[b], strict=True)]
            half = math.dist(points[a], points[b]) / 2
            try:
                uv = model.getParametrization(2, tag, middle)
                x, y, z = (float(c) for c in model.getValue(2, tag, uv))
            except Exception:
                refused.add((a, b))
                continue
            new = (x, y, z)
            # A point of the face between the two ends: within the ball on the side, and not
            # at an end (a projection that lands elsewhere on the face is not taken).
            if (
                math.dist(new, middle) > half
                or min(math.dist(new, points[a]), math.dist(new, points[b])) < 0.25 * half
            ):
                refused.add((a, b))
                continue
            points.append(new)
            m = len(points) - 1
            taken.update(on)
            for i in on:
                triangle = triangles[i]
                k = next(k for k in range(3) if _side(triangle[k], triangle[(k + 1) % 3]) == (a, b))
                p, q, r = triangle[k], triangle[(k + 1) % 3], triangle[(k + 2) % 3]
                halved[i] = [(p, m, r), (m, q, r)]
        if not halved:
            break
        learn([two[0][1] for two in halved.values()])
        triangles = [new for i, old in enumerate(triangles) for new in halved.get(i, [old])]
    return triangles


class _Chain:
    """The kernel's points along one edge, from its start to its end: the nodes, the edge's
    parameter at each, and the edge's vertices with the nodes at them."""

    def __init__(self, nodes: list[int], at: list[float], ends: list[tuple[int, int]]) -> None:
        self.nodes = nodes
        self.at = at
        self.ends = ends


def _chains(
    gmsh: ModuleType, faces: dict[int, list[Triangle]], points: list[Point], floor: float
) -> dict[int, _Chain]:
    """For every edge of the faces that carries a side of their triangles, those sides in order
    along it. Raises NotJoined when the sides on an edge are not one run from its start to
    its end, or an edge with another face beside it carries none."""
    model = gmsh.model
    reach = ON_EDGE_FLOORS * floor
    sides: dict[int, set[tuple[int, int]]] = defaultdict(set)
    parameter: dict[int, dict[int, float]] = defaultdict(dict)
    for tag, triangles in sorted(faces.items()):
        count: dict[tuple[int, int], int] = defaultdict(int)
        for a, b, c in triangles:
            for side in (_side(a, b), _side(b, c), _side(c, a)):
                count[side] += 1
        if max(count.values()) > 2:
            raise NotJoined(f"More than two triangles of face {tag} share a side.")
        boundary = sorted(side for side, n in count.items() if n == 1)
        nodes = sorted({n for side in boundary for n in side})
        flat = [c for n in nodes for c in points[n]]
        off: dict[int, dict[int, tuple[float, float]]] = {}
        for edge in _edges(gmsh, tag):
            try:
                if float(model.occ.getMass(1, edge)) <= 0:
                    continue
                found = [float(t) for t in model.getParametrization(1, edge, flat)]
                at = _on_edge(gmsh, edge, found)
                there = [float(c) for c in model.getValue(1, edge, at)]
            except Exception:
                # A seam's end at a pole and other edges without a curve carry no side.
                continue
            off[edge] = {
                n: (math.dist(points[n], there[3 * i : 3 * i + 3]), at[i])
                for i, n in enumerate(nodes)
            }
        for a, b in boundary:
            near = sorted((max(of[a][0], of[b][0]), edge) for edge, of in off.items())
            if not near or near[0][0] > reach:
                raise NotJoined(f"A side on the boundary of face {tag} lies on none of its edges.")
            best = [edge for far, edge in near if far <= near[0][0] + 1e-3 * reach]
            edge = best[0] if len(best) == 1 else _nearest(gmsh, best, points[a], points[b])
            sides[edge].add((a, b))
            parameter[edge][a] = off[edge][a][1]
            parameter[edge][b] = off[edge][b][1]
        for edge in off:
            if edge not in sides and len({int(f) for f in model.getAdjacencies(1, edge)[0]}) > 1:
                raise NotJoined(f"Edge {edge} of face {tag} carries none of its triangles' sides.")
    return {
        edge: _chain(gmsh, edge, sides[edge], parameter[edge], points, reach)
        for edge in sorted(sides)
    }


def _on_edge(gmsh: ModuleType, edge: int, at: list[float]) -> list[float]:
    """Parameters ``at`` of a circle or an ellipse brought inside the edge's own range (the
    kernel answers a point of a full turn's curve within one turn from zero)."""
    model = gmsh.model
    if model.getType(1, edge) not in ("Circle", "Ellipse"):
        return at
    bounds = model.getParametrizationBounds(1, edge)
    lo, hi = float(bounds[0][0]), float(bounds[1][0])
    turn = 2 * math.pi
    margin = 1e-9 * turn
    moved = []
    for t in at:
        while t < lo - margin:
            t += turn
        while t > hi + margin:
            t -= turn
        moved.append(t)
    return moved


def _nearest(gmsh: ModuleType, edges: list[int], a: Point, b: Point) -> int:
    """Of ``edges``, which both pass through ``a`` and ``b``, the one nearest the middle of
    the side between them (two edges between the same two vertices)."""
    model = gmsh.model
    middle = [(x + y) / 2 for x, y in zip(a, b, strict=True)]

    def far(edge: int) -> float:
        at = model.getParametrization(1, edge, middle)
        return math.dist(middle, [float(c) for c in model.getValue(1, edge, at)])

    return min(edges, key=lambda edge: (far(edge), edge))


def _chain(
    gmsh: ModuleType,
    edge: int,
    sides: set[tuple[int, int]],
    parameter: dict[int, float],
    points: list[Point],
    reach: float,
) -> _Chain:
    model = gmsh.model
    beside: dict[int, list[int]] = defaultdict(list)
    for a, b in sorted(sides):
        beside[a].append(b)
        beside[b].append(a)
    if any(len(others) > 2 for others in beside.values()):
        raise NotJoined(f"The kernel's points along edge {edge} differ between its faces.")
    bounds = model.getParametrizationBounds(1, edge)
    lo, hi = float(bounds[0][0]), float(bounds[1][0])
    vertices = [int(v) for v in model.getAdjacencies(1, edge)[1]]
    if not vertices:
        raise NotJoined(f"Edge {edge} has no vertex.")
    start = tuple(float(c) for c in model.getValue(1, edge, [lo]))
    place = {v: tuple(float(c) for c in model.getValue(0, v, [])) for v in set(vertices)}
    first = min(set(vertices), key=lambda v: (math.dist(place[v], start), v))
    last = first if len(set(vertices)) == 1 else next(v for v in vertices if v != first)
    tips = sorted(n for n, others in beside.items() if len(others) == 1)
    if first == last:
        # The edge closes on itself: one ring, walked from its vertex as the parameter rises.
        if tips:
            raise NotJoined(f"The kernel's points round edge {edge} do not close.")
        begin = min(beside, key=lambda n: (math.dist(points[n], place[first]), n))
        rising = [n for n in beside[begin] if parameter[n] > lo]
        if not rising:
            raise NotJoined(f"Edge {edge}: no point after its start.")
        nodes = [begin, min(rising, key=lambda n: (parameter[n], n))]
    else:
        if len(tips) != 2:
            raise NotJoined(f"The kernel's points along edge {edge} are not one run.")
        begin = min(tips, key=lambda n: (math.dist(points[n], place[first]), n))
        nodes = [begin, beside[begin][0]]
    while nodes[-1] != begin and len(beside[nodes[-1]]) == 2:
        if len(nodes) > len(beside):
            raise NotJoined(f"The kernel's points along edge {edge} are not one run.")
        nodes.append(next(n for n in beside[nodes[-1]] if n != nodes[-2]))
    if len(nodes) != len(beside) + (1 if first == last else 0):
        raise NotJoined(f"The kernel's points along edge {edge} are more than one run.")
    if (
        math.dist(points[nodes[0]], place[first]) > reach
        or math.dist(points[nodes[-1]], place[last]) > reach
    ):
        raise NotJoined(f"The kernel's points along edge {edge} do not end at its vertices.")
    at = [lo, *(parameter[n] for n in nodes[1:-1]), hi]
    if any(later <= earlier for earlier, later in zip(at, at[1:], strict=False)):
        raise NotJoined(f"The kernel's points along edge {edge} are out of order.")
    return _Chain(nodes, at, [(first, nodes[0]), (last, nodes[-1])])


def _held_to_edges(
    gmsh: ModuleType,
    faces: dict[int, list[Triangle]],
    chains: dict[int, _Chain],
    points: list[Point],
) -> None:
    """Splits a side along a curved edge at the point of the edge nearest the third corner of
    the triangle on it, in ``chains`` and in the triangles of ``faces``, where the side
    passes that corner by more than SAG_SHARE of the triangle's height.

    A side of the kernel's cuts the curve of a rim short. A triangle of a narrow face that
    stands one floor high over the middle of a side lying half a floor inside the rim's
    circle leans 27 degrees off the face, and so would the angle the web app reads there.
    With the side split under the corner, both halves lead away from the edge as the face does.
    """
    model = gmsh.model
    on: dict[tuple[int, int], list[tuple[int, int]]] = defaultdict(list)
    for tag, triangles in sorted(faces.items()):
        for i, triangle in enumerate(triangles):
            for k in range(3):
                on[_side(triangle[k], triangle[(k + 1) % 3])].append((tag, i))
    split: dict[tuple[int, int], list[int]] = {}
    for edge, chain in sorted(chains.items()):
        asked: list[tuple[int, int, int]] = []
        for i in range(len(chain.nodes) - 1):
            a, b = chain.nodes[i], chain.nodes[i + 1]
            for tag, index in on.get(_side(a, b), []):
                asked.append((i, next(n for n in faces[tag][index] if n not in (a, b)), index))
        if not asked:
            continue
        corners = [c for _, corner, _ in asked for c in points[corner]]
        try:
            feet = _on_edge(
                gmsh, edge, [float(t) for t in model.getParametrization(1, edge, corners)]
            )
            there = [float(c) for c in model.getValue(1, edge, feet)]
        except Exception:
            continue
        new: dict[int, list[tuple[float, Point]]] = defaultdict(list)
        for k, (i, corner, _) in enumerate(asked):
            a, b = chain.nodes[i], chain.nodes[i + 1]
            lo, hi = chain.at[i], chain.at[i + 1]
            margin = 0.05 * (hi - lo)
            if not lo + margin < feet[k] < hi - margin:
                continue
            foot = (there[3 * k], there[3 * k + 1], there[3 * k + 2])
            # How far the side passes the foot, against how high the corner stands over it.
            if _off_line(foot, points[a], points[b]) <= SAG_SHARE * math.dist(foot, points[corner]):
                continue
            new[i].append((feet[k], foot))
        for i in sorted(new, reverse=True):
            a, b = chain.nodes[i], chain.nodes[i + 1]
            span = chain.at[i + 1] - chain.at[i]
            kept: list[tuple[float, Point]] = []
            for t, foot in sorted(new[i]):
                if not kept or t - kept[-1][0] > 0.05 * span:
                    kept.append((t, foot))
            added = list(range(len(points), len(points) + len(kept)))
            points.extend(foot for _, foot in kept)
            chain.nodes[i + 1 : i + 1] = added
            chain.at[i + 1 : i + 1] = [t for t, _ in kept]
            split[(a, b)] = added
    if not split:
        return
    for tag, triangles in faces.items():
        out: list[Triangle] = []
        for triangle in triangles:
            for k in range(3):
                p, q, r = triangle[k], triangle[(k + 1) % 3], triangle[(k + 2) % 3]
                between = split.get((p, q))
                if between is None and (q, p) in split:
                    between = split[(q, p)][::-1]
                if between:
                    run = [p, *between, q]
                    out.extend((x, y, r) for x, y in zip(run, run[1:], strict=False))
                    break
            else:
                out.append(triangle)
        faces[tag] = out


def _area(triangles: list[Triangle], points: list[Point]) -> float:
    total = 0.0
    for a, b, c in triangles:
        u = [q - p for p, q in zip(points[a], points[b], strict=True)]
        v = [q - p for p, q in zip(points[a], points[c], strict=True)]
        total += 0.5 * math.sqrt(
            (u[1] * v[2] - u[2] * v[1]) ** 2
            + (u[2] * v[0] - u[0] * v[2]) ** 2
            + (u[0] * v[1] - u[1] * v[0]) ** 2
        )
    return total


def _off_line(point: Point, a: Point, b: Point) -> float:
    """How far ``point`` lies from the straight line through ``a`` and ``b``."""
    along = [y - x for x, y in zip(a, b, strict=True)]
    to = [y - x for x, y in zip(a, point, strict=True)]
    length = sum(x * x for x in along)
    if length <= 0:
        return math.dist(point, a)
    share = sum(x * y for x, y in zip(along, to, strict=True)) / length
    return math.sqrt(sum((t - share * x) ** 2 for x, t in zip(along, to, strict=True)))


def ease_edges(
    gmsh: ModuleType, drawn: set[int], floor: float, largest: float, per_turn: int
) -> None:
    """Gives each edge of a face in ``drawn`` (the faces drawn by the kernel) the nodes the
    display mesh would ask for without that face.

    Gmsh sizes an edge by the curvature of every face beside it. A fillet 0.05 mm in radius
    thus sets a node every floor along a 100 mm edge, and the flat face on the edge's other
    side, which Gmsh still meshes, starts from those 3,300 nodes. With the fillet drawn by the
    kernel nothing needs them: the edge gets the spacing its own curvature and the other
    faces' ask, between the floor and the largest size, as a fixed number of segments.
    """
    edges: set[int] = set()
    for tag in drawn:
        edges.update(_edges(gmsh, tag))
    for edge in sorted(edges):
        try:
            _ease(gmsh, edge, drawn, floor, largest, per_turn)
        except Exception:
            # An edge Gmsh cannot measure keeps the nodes Gmsh gives it: more of them, no harm.
            continue


def _ease(
    gmsh: ModuleType, edge: int, drawn: set[int], floor: float, largest: float, per_turn: int
) -> None:
    model = gmsh.model
    length = float(model.occ.getMass(1, edge))
    if length <= 0:
        return
    faces, ends = model.getAdjacencies(1, edge)
    bounds = model.getParametrizationBounds(1, edge)
    lo, hi = float(bounds[0][0]), float(bounds[1][0])
    at = [lo + k / (EDGE_SAMPLES - 1) * (hi - lo) for k in range(EDGE_SAMPLES)]
    curvature = max((abs(float(c)) for c in model.getCurvature(1, edge, at)), default=0.0)
    points = [float(c) for c in model.getValue(1, edge, at)]
    for face in (int(f) for f in faces):
        if face in drawn:
            continue
        uv = model.getParametrization(2, face, points)
        curvature = max(
            curvature,
            max((abs(float(c)) for c in model.getCurvature(2, face, uv)), default=0.0),
        )
    spacing = largest
    if curvature > 0 and math.isfinite(curvature):
        spacing = min(largest, max(floor, 2 * math.pi / (per_turn * curvature)))
    # The edge's own bend: no segment cuts its curve short by more than about half a floor,
    # so the faces on its two sides, drawn apart, stay within a floor and a half of each other.
    own = max((abs(float(c)) for c in model.getCurvature(1, edge, at)), default=0.0)
    if own > 0 and math.isfinite(own):
        spacing = min(spacing, max(floor, 2 * math.sqrt(floor / own)))
    segments = max(1, math.ceil(length / spacing))
    if len(ends) < 2 or int(ends[0]) == int(ends[1]):
        segments = max(segments, CLOSED_EDGE_SEGMENTS)
    model.mesh.setTransfiniteCurve(edge, segments + 1)
