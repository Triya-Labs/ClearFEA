# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bond detection: faces of different bodies that touch over an area (M4.2, ADR-059).

Bodies of an assembly are imported apart (ADR-058), so two parts that touch have two faces on
the same patch of space. A pair of faces is a candidate bond when, over at least
``MIN_AREA_FRACTION`` of the smaller face, the faces lie within the tolerance of each other.

The area is measured on the display tessellations: a triangle of one face takes part when its
vertices and its centroid (moved onto its own face, so a curved face is sampled on the surface,
not on the chord) are all within the tolerance of the other face's surface, and of it counts the
part that the other face's triangles cover, clipped exactly in its plane (ADR-215). Both faces
are measured and the larger area kept. Faces that meet only along an edge, a line or at a point
have no triangle wholly within the tolerance and are not bonds.

The tolerance is SPEC 7.1's detection tolerance, 0.1 mm unless the user re-detects with another
(M20.13a, ADR-249). Each pair says how its faces lie: the largest gap where one face stands off
the other's body, and the largest overlap where it lies inside it (a penetration), each measured
at the points of the area found, classified by the other body's own solid.
"""

import math
from collections.abc import Sequence
from types import ModuleType

from ..spec.geometry_schema import TopologyBond, TopologyFace
from .display import FacePatch

#: SPEC 7.1's detection tolerance, in metres: 0.1 mm, SpaceClaim's and Ansys's default, well
#: above the 1e-7 m to which CAD systems place mated faces (M20.13a, ADR-249). Before M20.13a it
#: was 1e-4 of the model's diagonal (0.03 mm on a 300 mm model).
DEFAULT_TOLERANCE = 1e-4
#: A model under 20 mm across gets this fraction of its diagonal instead, so the default stays
#: well under TOLERANCE_LIMIT on the smallest parts.
SMALL_MODEL_FRACTION = 0.005
#: A detection tolerance from this fraction of the model's diagonal on is refused: it would take
#: faces of the bodies' own features for bonds. The same limit as an imprint's tolerance.
TOLERANCE_LIMIT = 0.01
#: A point of a face this close to the other face, as a fraction of the tolerance, is on it: it
#: counts as neither a gap nor an overlap.
ON_FACE_FRACTION = 1e-3
#: Points classified inside or outside the other body per pair, the farthest first.
SIDE_SAMPLES = 64
#: A pair touching over less than this fraction of the smaller face is a line or point contact
#: (a cylinder lying on a plane), not a bond.
MIN_AREA_FRACTION = 0.01


def bond_tolerance(size: float) -> float:
    """The default detection tolerance in metres for a model whose bounding box diagonal is
    ``size``: 0.1 mm, less on a model under 20 mm across."""
    return min(DEFAULT_TOLERANCE, size * SMALL_MODEL_FRACTION)


def tolerance_problem(tolerance: float, size: float) -> str | None:
    """Why a detection tolerance (metres) cannot be used on a model ``size`` across, or None."""
    if not math.isfinite(tolerance) or tolerance <= 0:
        return "The detection tolerance must be greater than zero."
    if tolerance >= TOLERANCE_LIMIT * size:
        return (
            f"The detection tolerance is too large for this model: it must be under "
            f"{TOLERANCE_LIMIT:.0%} of the model's size (the diagonal of its box), or faces of "
            "the bodies' own features would be taken for bonds. Lower it."
        )
    return None


def boxes_meet(a: Sequence[float], b: Sequence[float], tolerance: float) -> bool:
    """True when two boxes (xmin, ymin, zmin, xmax, ymax, zmax) are within ``tolerance``."""
    return all(a[i] <= b[i + 3] + tolerance and b[i] <= a[i + 3] + tolerance for i in range(3))


def candidate_pairs(faces: Sequence[TopologyFace], tolerance: float) -> list[tuple[int, int]]:
    """Pairs of faces of different bodies whose boxes are within ``tolerance``, smaller tag first.

    A face of two bodies (a shared face of a fused model) already joins them and is left out.
    """
    single = sorted((f for f in faces if len(f.bodies) == 1), key=lambda f: f.tag)
    pairs = []
    for i, a in enumerate(single):
        for b in single[i + 1 :]:
            if a.bodies[0] != b.bodies[0] and boxes_meet(a.bbox, b.bbox, tolerance):
                pairs.append((a.tag, b.tag))
    return pairs


def triangle_areas(patch: FacePatch) -> list[float]:
    """Area of each triangle of a face's tessellation."""
    p = patch.positions
    t = patch.triangles
    areas = []
    for k in range(0, len(t), 3):
        a, b, c = (p[3 * t[k + j] : 3 * t[k + j] + 3] for j in range(3))
        u = [b[i] - a[i] for i in range(3)]
        v = [c[i] - a[i] for i in range(3)]
        cross = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
        areas.append(0.5 * math.hypot(*cross))
    return areas


def triangle_centroids(patch: FacePatch) -> list[float]:
    """x, y, z of each triangle's centroid in turn (on the chord, not yet on the face)."""
    p = patch.positions
    t = patch.triangles
    centroids: list[float] = []
    for k in range(0, len(t), 3):
        for i in range(3):
            centroids.append(sum(p[3 * t[k + j] + i] for j in range(3)) / 3)
    return centroids


def _distances(gmsh: ModuleType, face: int, points: list[float]) -> tuple[list[float], list[float]]:
    """Distance of each point to the (untrimmed) surface of ``face``, and the projected points."""
    if not points:
        return [], []
    projected, _ = gmsh.model.getClosestPoint(2, face, points)
    projected = [float(c) for c in projected]
    return [
        math.dist(points[3 * k : 3 * k + 3], projected[3 * k : 3 * k + 3])
        for k in range(len(points) // 3)
    ], projected


def _sub(a: Sequence[float], b: Sequence[float]) -> list[float]:
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]


def _dot(a: Sequence[float], b: Sequence[float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a: Sequence[float], b: Sequence[float]) -> list[float]:
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def _unit(a: Sequence[float]) -> list[float] | None:
    length = math.hypot(*a)
    return None if length == 0 else [c / length for c in a]


def _corners(patch: FacePatch) -> list[list[list[float]]]:
    p = patch.positions
    t = patch.triangles
    return [
        [[float(c) for c in p[3 * t[k + j] : 3 * t[k + j] + 3]] for j in range(3)]
        for k in range(0, len(t), 3)
    ]


def _polygon_area(points: Sequence[tuple[float, float]]) -> float:
    twice = 0.0
    for i, (x0, y0) in enumerate(points):
        x1, y1 = points[(i + 1) % len(points)]
        twice += x0 * y1 - x1 * y0
    return 0.5 * twice


def clipped_area(
    subject: Sequence[tuple[float, float]], clip: Sequence[tuple[float, float]]
) -> float:
    """Area of the part of the convex polygon ``subject`` inside the convex polygon ``clip``,
    both in one plane's coordinates (Sutherland and Hodgman's clipping)."""
    if _polygon_area(clip) < 0:
        clip = list(reversed(clip))
    out = list(subject)
    for i, (ax, ay) in enumerate(clip):
        bx, by = clip[(i + 1) % len(clip)]
        if not out:
            return 0.0
        given, out = out, []

        def side(x: float, y: float) -> float:
            return (bx - ax) * (y - ay) - (by - ay) * (x - ax)  # noqa: B023

        for j, (px, py) in enumerate(given):
            qx, qy = given[(j + 1) % len(given)]
            sp, sq = side(px, py), side(qx, qy)
            if sp >= 0:
                out.append((px, py))
            if (sp >= 0) != (sq >= 0):
                f = sp / (sp - sq)
                out.append((px + f * (qx - px), py + f * (qy - py)))
    return abs(_polygon_area(out)) if len(out) >= 3 else 0.0


class _Grid:
    """The triangles of a face, found by box: each in every cell its box meets."""

    def __init__(self, corners: list[list[list[float]]]) -> None:
        self.boxes = [
            [min(c[i] for c in tri) for i in range(3)] + [max(c[i] for c in tri) for i in range(3)]
            for tri in corners
        ]
        sizes = sorted(max(b[i + 3] - b[i] for i in range(3)) for b in self.boxes)
        self.cell = max(sizes[len(sizes) // 2] if sizes else 0.0, 1e-12)
        self.cells: dict[tuple[int, int, int], list[int]] = {}
        for j, box in enumerate(self.boxes):
            for key in self._keys(box, 0.0):
                self.cells.setdefault(key, []).append(j)

    def _keys(self, box: Sequence[float], reach: float) -> list[tuple[int, int, int]]:
        lo = [math.floor((box[i] - reach) / self.cell) for i in range(3)]
        hi = [math.floor((box[i + 3] + reach) / self.cell) for i in range(3)]
        return [
            (x, y, z)
            for x in range(lo[0], hi[0] + 1)
            for y in range(lo[1], hi[1] + 1)
            for z in range(lo[2], hi[2] + 1)
        ]

    def near(self, box: Sequence[float], reach: float) -> list[int]:
        found: set[int] = set()
        for key in self._keys(box, reach):
            found.update(self.cells.get(key, ()))
        return [j for j in sorted(found) if boxes_meet(box, self.boxes[j], reach)]


#: Two triangles further from parallel than this lie on different surfaces, not on one patch.
_PARALLEL = math.cos(math.radians(45))


def _contact(
    gmsh: ModuleType,
    face: int,
    other: int,
    patch: FacePatch,
    other_patch: FacePatch,
    area: float,
    tolerance: float,
) -> tuple[float, float, list[tuple[float, list[float]]]]:
    """Area of ``face`` within ``tolerance`` of ``other``, the largest distance over it, and the
    points that distance was measured at (each with its distance to ``other``).

    A triangle of the face takes part when its three vertices (which lie on the face) and its
    centroid (moved onto the face) are all within the tolerance of the other face's surface;
    requiring every vertex near keeps out triangles that only cross the other face along a line,
    as at an edge or a line contact. Of such a triangle, the part that the other face's own
    triangles cover counts: each of them that lies on the same patch of surface is projected
    into the triangle's plane and clipped against it, exactly, so a bond's area is the overlap
    of the two faces however the tessellations fall, and an overlap narrower than a triangle is
    still found (M20.2a, ADR-215). Before, a triangle counted whole or not at all by where its
    centroid landed.
    """
    areas = triangle_areas(patch)
    total = sum(areas)
    if total <= 0 or not other_patch.triangles:
        return 0.0, 0.0, []
    near, _ = _distances(gmsh, other, [float(c) for c in patch.positions])
    chord = [float(c) for c in triangle_centroids(patch)]
    on_face, _ = gmsh.model.getClosestPoint(2, face, chord)
    on_face = [float(c) for c in on_face]
    middle, _ = _distances(gmsh, other, on_face)
    # How far each triangle's chord leaves its own face: how far two triangles on one patch of a
    # curved surface can lie apart.
    sag = [
        math.dist(chord[3 * k : 3 * k + 3], on_face[3 * k : 3 * k + 3]) for k in range(len(areas))
    ]
    others = _corners(other_patch)
    other_chord = [float(c) for c in triangle_centroids(other_patch)]
    other_sag, _ = _distances(gmsh, other, other_chord)
    grid = _Grid(others)
    deepest = max(other_sag, default=0.0)
    t = patch.triangles
    mine = _corners(patch)
    touching = 0.0
    gap = 0.0
    points: dict[int, tuple[float, list[float]]] = {}
    positions = [float(c) for c in patch.positions]
    for k, weight in enumerate(areas):
        worst = max(*(near[t[3 * k + j]] for j in range(3)), middle[k])
        if worst > tolerance or weight <= 0:
            continue
        a, b, c = mine[k]
        normal = _unit(_cross(_sub(b, a), _sub(c, a)))
        e1 = _unit(_sub(b, a))
        if normal is None or e1 is None:
            continue
        e2 = _cross(normal, e1)

        def flat(point: Sequence[float]) -> tuple[float, float]:
            d = _sub(point, a)  # noqa: B023
            return (_dot(d, e1), _dot(d, e2))  # noqa: B023

        clip = [flat(a), flat(b), flat(c)]
        centre = chord[3 * k : 3 * k + 3]
        box = [min(p[i] for p in mine[k]) for i in range(3)] + [
            max(p[i] for p in mine[k]) for i in range(3)
        ]
        covered = 0.0
        for j in grid.near(box, tolerance + 2 * (sag[k] + deepest)):
            tri = others[j]
            theirs = _unit(_cross(_sub(tri[1], tri[0]), _sub(tri[2], tri[0])))
            if theirs is None or abs(_dot(theirs, normal)) < _PARALLEL:
                continue
            # Over this triangle the other one's plane must pass within the tolerance and the
            # two chords' sag: the far side of a curved face lies far off.
            if abs(_dot(_sub(centre, tri[0]), theirs)) > tolerance + 2 * (sag[k] + other_sag[j]):
                continue
            covered += clipped_area([flat(p) for p in tri], clip)
        if covered > 0:
            touching += min(covered, weight)
            gap = max(gap, worst)
            for j in range(3):
                v = t[3 * k + j]
                points[v] = (near[v], positions[3 * v : 3 * v + 3])
            points[-1 - k] = (middle[k], on_face[3 * k : 3 * k + 3])
    # Scale from the flat triangles to the face's own area.
    return touching * area / total, gap, list(points.values())


def sides(
    gmsh: ModuleType,
    body: int,
    points: Sequence[tuple[float, Sequence[float]]],
    tolerance: float,
    face: int | None = None,
) -> tuple[float, float]:
    """The largest gap and the largest overlap of ``points`` (each with its distance to a face of
    ``body``) against ``body``: a point inside the body's solid lies that deep in it (a
    penetration), one outside stands that far off. Points within ON_FACE_FRACTION of the tolerance
    are on the face; of the others the SIDE_SAMPLES farthest are classified, which is where the
    largest of each lies unless the faces both cross and stand apart over many points."""
    on_face = ON_FACE_FRACTION * tolerance
    off = sorted((p for p in points if p[0] > on_face), key=lambda p: -p[0])
    gap = overlap = 0.0
    classified = 0
    for distance, point in off:
        if (gap > 0 and overlap > 0) or classified == SIDE_SAMPLES:
            break
        # Only points over the other face itself: a point past its edge is measured to the
        # surface the face lies on, not to the face, and stands outside the other body whether
        # the faces stand apart or cross (a false gap beside every penetration; second read).
        if face is not None and not _over(gmsh, face, point):
            continue
        classified += 1
        inside = gmsh.model.isInside(3, body, [float(c) for c in point]) > 0
        if inside and overlap == 0:
            overlap = distance
        elif not inside and gap == 0:
            gap = distance
    return gap, overlap


def _over(gmsh: ModuleType, face: int, point: Sequence[float]) -> bool:
    """True when ``point``'s closest point on the surface of ``face`` lies on the face itself."""
    closest, _ = gmsh.model.getClosestPoint(2, face, [float(c) for c in point])
    return gmsh.model.isInside(2, face, [float(c) for c in closest]) > 0


def detect_bonds(
    gmsh: ModuleType,
    faces: Sequence[TopologyFace],
    patches: Sequence[FacePatch],
    tolerance: float,
) -> list[TopologyBond]:
    """Candidate bonds of the model in the Gmsh session, sorted by face tags.

    ``faces`` are the topology's faces and ``patches`` their display tessellation.
    """
    by_tag = {f.tag: f for f in faces}
    patch = {p.tag: p for p in patches}

    bonds = []
    for a, b in candidate_pairs(faces, tolerance):
        if gmsh.model.occ.getDistance(2, a, 2, b)[0] > tolerance:
            continue
        fa, fb = by_tag[a], by_tag[b]
        area_ab, _, points_ab = _contact(gmsh, a, b, patch[a], patch[b], fa.area, tolerance)
        area_ba, _, points_ba = _contact(gmsh, b, a, patch[b], patch[a], fb.area, tolerance)
        # The larger sample, never more than the smaller face (chords make a curved face's
        # triangles a little smaller than the face).
        area = min(max(area_ab, area_ba), fa.area, fb.area)
        if area <= 0 or area < MIN_AREA_FRACTION * min(fa.area, fb.area):
            continue
        # Each face's points against the other face's body: a point of one face inside the
        # other body is a penetration, one outside a gap.
        gap_ab, overlap_ab = sides(gmsh, fb.bodies[0], points_ab, tolerance, b)
        gap_ba, overlap_ba = sides(gmsh, fa.bodies[0], points_ba, tolerance, a)
        bonds.append(
            TopologyBond(
                faces=[a, b],
                bodies=[fa.bodies[0], fb.bodies[0]],
                area=area,
                gap=max(gap_ab, gap_ba),
                overlap=max(overlap_ab, overlap_ba),
            )
        )
    return bonds
