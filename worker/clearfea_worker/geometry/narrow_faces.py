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
triangles. So a face found narrow by `narrow_faces` is drawn from that (`kernel_patches`),
left out of Gmsh's surface mesh, and the edges it bounds are given the nodes its neighbours
ask for without it (`ease_edges`). Every other face is meshed by Gmsh exactly as before, and
a model without a narrow face takes none of this: its display mesh is the one it had. A face
or an edge that cannot be measured, and a face the kernel gives no triangles for, also go the
way they went before.

Nothing here touches the analysis mesh. The candidate bonds are measured on the display mesh
(``bonds.py``): a narrow face's triangles are the kernel's, with their corners on the face.
"""

import math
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
#: Gmsh element type of a 3-node triangle.
_TRIANGLE = 2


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


def kernel_patches(gmsh: ModuleType, tags: list[int], floor: float) -> dict[int, FacePatch]:
    """The kernel's own triangles of the faces ``tags``; a face it gave none is left out (Gmsh
    then meshes it, as before). The mesh of the session is empty afterwards.

    The triangles stay within one ``floor`` of the face (BRepMesh's linear deflection, as a
    length), turn by at most a sixteenth of a turn from one to the next where their sides can
    be a tenth of a floor or longer (BRepMesh's smallest side is a tenth of its deflection),
    and their corners lie on the face.
    """
    if not tags:
        return {}
    model = gmsh.model
    gmsh.option.setNumber("Mesh.StlLinearDeflectionRelative", 0)
    gmsh.option.setNumber("Mesh.StlLinearDeflection", floor)
    gmsh.option.setNumber("Mesh.StlAngularDeflection", KERNEL_ANGLE)
    try:
        model.mesh.importStl()
    except Exception:
        # The kernel could not triangulate the model: Gmsh meshes every face, as before.
        model.mesh.clear()
        return {}
    node_tags, coords, _ = model.mesh.getNodes()
    xyz = {
        int(t): (float(coords[3 * i]), float(coords[3 * i + 1]), float(coords[3 * i + 2]))
        for i, t in enumerate(node_tags)
    }
    patches = {}
    for tag in tags:
        types, _, nodes = model.mesh.getElements(2, tag)
        local: dict[int, int] = {}
        positions: list[float] = []
        triangles: list[int] = []
        for kind, conn in zip(types, nodes, strict=True):
            if int(kind) != _TRIANGLE:
                continue
            for node in conn:
                node = int(node)
                if node not in local:
                    local[node] = len(local)
                    positions.extend(xyz[node])
                triangles.append(local[node])
        if triangles:
            patches[tag] = FacePatch(tag, positions, triangles)
    model.mesh.clear()
    return patches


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
    segments = max(1, math.ceil(length / spacing))
    if len(ends) < 2 or int(ends[0]) == int(ends[1]):
        segments = max(segments, CLOSED_EDGE_SEGMENTS)
    model.mesh.setTransfiniteCurve(edge, segments + 1)
