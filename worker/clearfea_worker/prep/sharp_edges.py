# SPDX-License-Identifier: AGPL-3.0-or-later
"""The sharp edges and the folds of a model's bodies, read from the model loaded in Gmsh
(M20.51, ADR-295).

Along every edge that two faces of one body share, the angle at which they meet inside the body is
read at `SAMPLES` points of the edge: from the direction in which each face leaves the edge (in the
face's tangent plane, square to the edge, on the side of the edge a step in the face lands inside
it) and from which side of the two the body's material is on (the solid's own classifier at a point
between them). Faces that meet at under `SHARP` degrees inside the body make a knife edge; at over
360 - `SHARP`, a narrow notch cut into the body.

A fold is an edge at which the two faces leave in the same direction (under `FOLD` degrees apart)
and stay on each other: the point a step into each lands on lies on the other, within `FOLD_GAP`
of the step. The body there has no thickness at all, a face doubled back onto its neighbour, and no
mesh can fill it at any size. A curved face tangent to a plane, which meets it at 0 degrees too and
then parts from it (a cusp), is not a fold: a step into it lands its own sag away from the plane,
far more than `FOLD_GAP` of the step on any face curved enough to tell from a plane at that step.

Gmsh's own calls only (`getNormal`, `getClosestPoint`, `isInside`), on the model the job has
loaded, so that the edges and faces named are the model's own tags; points are in Gmsh's unit.
Only edges whose faces are tangent to within the angle asked are read in full (their normals
parallel or opposed there), and an edge whose faces are tangent all along it, such as a fillet's,
is read at its middle point alone when they run on from each other there.
"""

import math
import time
from collections import defaultdict
from dataclasses import dataclass
from types import ModuleType

#: Degrees: faces meeting inside the body at less than this are a knife edge, at more than 360
#: minus this a notch.
SHARP = 10.0
#: Degrees: faces leaving an edge at less than this apart, and lying on each other, are a fold.
FOLD = 1.0
#: How near the point a step into each face lands on must be to the other, against the step,
#: for the two to lie on each other. The pilot's fold lies within 1.5e-5 of the step; a curved
#: face tangent to a plane parts from it by half the step over its radius (a 20 mm round, at a
#: step of 0.5 mm, by 0.0125); on a large assembly, faces 5 micrometres wide tangent to a plane
#: part by 9e-4 of a step that small.
FOLD_GAP = 1e-4
#: Where along an edge (of its parameter range) the angle is read.
SAMPLES = (0.1, 0.3, 0.5, 0.7, 0.9)
#: The first step into a face, against the model's size; a step is quartered until it lands in
#: the face, down to `FLOOR` of the size.
STEP = 1e-2
FLOOR = 1e-6
#: Where between the two faces, against the shorter step, the body's side is asked.
PROBE = 0.1
#: Degrees: what an import reads, only the edges that may fold.
FOLDS_ONLY = 2 * FOLD
#: Degrees: what a mesh job reads, every edge whose faces meet at a narrower angle than this or
#: wider than 360 minus this, to say how two faces meet where the mesher stops (M20.51). On the
#: pilot parts the mesher stopped at faces meeting in a notch of 18 degrees (chess_bishop).
NAMED = 30.0
#: The seconds a reading may take; the bodies it has not read by then are left out.
SECONDS = 60.0

Point = tuple[float, float, float]


@dataclass(frozen=True)
class SharpEdge:
    """An edge at which two faces of a body meet at a sharp angle inside it: `angle`, in degrees
    inside the body at the sharpest point read (`at`, in Gmsh's unit), under 180 for a knife edge
    and over 180 for a notch; `folded` where the faces lie on each other there."""

    edge: int
    body: int
    faces: tuple[int, int]
    angle: float
    folded: bool
    at: Point

    @property
    def sharpness(self) -> float:
        """How far the faces are from lying on each other, in degrees."""
        return min(self.angle, 360.0 - self.angle)


@dataclass(frozen=True)
class Reading:
    """The sharp edges read (`sharp_edges`), and whether every body was read before the time
    given ran out."""

    edges: list[SharpEdge]
    complete: bool = True


def _unit(v: list[float] | Point) -> Point | None:
    n = math.sqrt(sum(c * c for c in v))
    if n <= 0.0 or not math.isfinite(n):
        return None
    return (v[0] / n, v[1] / n, v[2] / n)


def _cross(a: Point, b: Point) -> Point:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dot(a: Point, b: Point) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _plus(p: Point, d: Point, s: float) -> Point:
    return (p[0] + s * d[0], p[1] + s * d[1], p[2] + s * d[2])


def _degrees(cosine: float) -> float:
    return math.degrees(math.acos(max(-1.0, min(1.0, cosine))))


def _sharpness(angle: float) -> float:
    return min(angle, 360.0 - angle)


@dataclass(frozen=True)
class _Leaving:
    """How a face leaves an edge at a point: its direction there (in its tangent plane, square
    to the edge), the point a step into it lands on, and the step's length."""

    direction: Point
    landed: Point
    step: float


def _leaving(
    gmsh: ModuleType, face: int, p: Point, normal: Point, tangent: Point, size: float
) -> _Leaving | None:
    """How ``face`` leaves the edge at ``p``: of the two directions in its tangent plane square
    to the edge, the one a step in which lands inside the face. None where neither or both do at
    every step down to `FLOOR` of the size (a pole, a face narrower than that)."""
    model = gmsh.model
    across = _unit(_cross(normal, tangent))
    if across is None:
        return None
    step = STEP * size
    while step >= FLOOR * size:
        found = []
        for sign in (1.0, -1.0):
            target = _plus(p, across, sign * step)
            try:
                closest, uv = model.getClosestPoint(2, face, list(target))
                inside = bool(model.isInside(2, face, list(uv), parametric=True))
            except Exception:  # noqa: BLE001 - a point Gmsh cannot place on the face
                inside = False
            if inside:
                c = (float(closest[0]), float(closest[1]), float(closest[2]))
                if math.dist(c, target) < 0.5 * step:
                    found.append((sign, c))
        if len(found) == 1:
            sign, landed = found[0]
            direction = (sign * across[0], sign * across[1], sign * across[2])
            return _Leaving(direction, landed, step)
        if len(found) == 2:
            return None
        step /= 4.0
    return None


def _lies_on(gmsh: ModuleType, face: int, point: Point, within: float) -> bool:
    """Whether ``point`` lies on ``face``, within ``within``."""
    try:
        closest, uv = gmsh.model.getClosestPoint(2, face, list(point))
        if not gmsh.model.isInside(2, face, list(uv), parametric=True):
            return False
    except Exception:  # noqa: BLE001 - see `_leaving`
        return False
    return math.dist((float(closest[0]), float(closest[1]), float(closest[2])), point) <= within


def _shared_edges(gmsh: ModuleType, body: int) -> dict[int, tuple[int, int]]:
    """The edges two faces of ``body`` share, each with its two faces."""
    model = gmsh.model
    faces_of: dict[int, set[int]] = defaultdict(set)
    for face in model.getAdjacencies(3, body)[1]:
        for edge in model.getAdjacencies(2, int(face))[1]:
            faces_of[int(edge)].add(int(face))
    return {edge: (min(faces), max(faces)) for edge, faces in faces_of.items() if len(faces) == 2}


def _points(gmsh: ModuleType, edge: int) -> list[tuple[Point, Point]]:
    """The edge's points at `SAMPLES` with its unit tangent at each; none where it has none (a
    degenerated edge) or Gmsh cannot read it."""
    model = gmsh.model
    try:
        low, high = model.getParametrizationBounds(1, edge)
        at = [float(low[0]) + f * (float(high[0]) - float(low[0])) for f in SAMPLES]
        xyz = [float(c) for c in model.getValue(1, edge, at)]
        derivative = [float(c) for c in model.getDerivative(1, edge, at)]
    except Exception:  # noqa: BLE001 - an edge without a curve
        return []
    found = []
    for i in range(len(at)):
        tangent = _unit(derivative[3 * i : 3 * i + 3])
        if tangent is not None and len(xyz) >= 3 * i + 3:
            found.append(((xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]), tangent))
    return found


def _normals(gmsh: ModuleType, face: int, points: list[Point]) -> list[Point | None]:
    """The face's unit normal at each of ``points`` (projected onto it), in one call if it can."""
    model = gmsh.model

    def read(some: list[Point]) -> list[Point | None]:
        uv = model.getParametrization(2, face, [c for p in some for c in p])
        flat = [float(c) for c in model.getNormal(face, uv)]
        return [_unit(flat[i : i + 3]) for i in range(0, len(flat), 3)]

    if not points:
        return []
    try:
        found = read(points)
        if len(found) == len(points):
            return found
    except Exception:  # noqa: BLE001 - one point at a time below
        pass
    found = []
    for p in points:
        try:
            one = read([p])
        except Exception:  # noqa: BLE001 - None where Gmsh cannot
            one = [None]
        found.append(one[0] if one else None)
    return found


def _angle(
    gmsh: ModuleType,
    body: int,
    faces: tuple[int, int],
    p: Point,
    tangent: Point,
    normals: tuple[Point, Point],
    size: float,
    limit: float,
) -> tuple[float, bool] | None:
    """The angle inside ``body`` between ``faces`` at ``p`` (degrees, 0 to 360; the angle apart
    alone, at most 180, where that is more than ``limit``) and whether they lie on each other
    there; None where it cannot be read."""
    first, second = faces
    one = _leaving(gmsh, first, p, normals[0], tangent, size)
    two = _leaving(gmsh, second, p, normals[1], tangent, size)
    if one is None or two is None:
        return None
    apart = _degrees(_dot(one.direction, two.direction))
    if apart > limit:
        # Not sharp whichever side the body is on (a notch of 360 - apart is no narrower).
        return (apart, False)
    middle = _unit([one.direction[i] + two.direction[i] for i in range(3)])
    if middle is None:
        return None
    probe = _plus(p, middle, PROBE * min(one.step, two.step))
    try:
        inside = bool(gmsh.model.isInside(3, body, list(probe)))
    except Exception:  # noqa: BLE001 - a body Gmsh cannot classify a point in
        return None
    angle = apart if inside else 360.0 - apart
    return (angle, apart < FOLD and _on_each_other(gmsh, faces, p, one, two))


def _landed(gmsh: ModuleType, face: int, p: Point, leaving: _Leaving, step: float) -> Point | None:
    """The point of ``face`` a step of ``step`` from ``p`` its way lands on."""
    if step == leaving.step:
        return leaving.landed
    try:
        closest, _ = gmsh.model.getClosestPoint(2, face, list(_plus(p, leaving.direction, step)))
    except Exception:  # noqa: BLE001 - see `_leaving`
        return None
    return (float(closest[0]), float(closest[1]), float(closest[2]))


def _on_each_other(
    gmsh: ModuleType, faces: tuple[int, int], p: Point, one: _Leaving, two: _Leaving
) -> bool:
    """Whether the two faces lie on each other beside ``p``: a step of the same length into
    each, as far as the narrower face allows, lands on the other within `FOLD_GAP` of the step.
    Both ways: a small face tangent to a large one (a cusp a few micrometres wide) lands on the
    large one, while a step into the large one leaves the small one behind."""
    step = min(one.step, two.step)
    first = _landed(gmsh, faces[0], p, one, step)
    second = _landed(gmsh, faces[1], p, two, step)
    if not (
        first is not None
        and second is not None
        and _lies_on(gmsh, faces[1], first, FOLD_GAP * step)
        and _lies_on(gmsh, faces[0], second, FOLD_GAP * step)
    ):
        return False
    # A step cut short to fit a narrow face measures a curved face tangent to it by its sag at
    # that short step, which falls under `FOLD_GAP` of it on a face a few hundred steps in radius
    # (a 0.02 mm ledge beside a round of 100 mm). A fold also lies on the narrow face's surface
    # at the wider face's own step; a cusp parts from it there by its sag at that step.
    if one.step == two.step:
        return True
    wide, narrow = (one, faces[1]) if one.step > two.step else (two, faces[0])
    return _on_surface(gmsh, narrow, wide.landed, FOLD_GAP * wide.step)


def _on_surface(gmsh: ModuleType, face: int, point: Point, within: float) -> bool:
    """Whether ``point`` lies on the surface ``face`` is cut from, within ``within``, beyond the
    face's own boundary too (Gmsh projects onto the whole surface)."""
    try:
        closest, _ = gmsh.model.getClosestPoint(2, face, list(point))
    except Exception:  # noqa: BLE001 - see `_leaving`
        return False
    return math.dist((float(closest[0]), float(closest[1]), float(closest[2])), point) <= within


def _body(
    gmsh: ModuleType, body: int, size: float, limit: float, deadline: float | None
) -> tuple[list[SharpEdge], bool]:
    """The sharp edges of ``body``, and whether it was read before ``deadline`` (monotonic)."""
    shared = _shared_edges(gmsh, body)
    points = {edge: _points(gmsh, edge) for edge in shared}
    # The faces' normals at the edges' points, a face at a time: faces that meet at a sharp
    # angle, or at a fold, are tangent there (their normals parallel or opposed).
    asked: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for edge, (a, b) in shared.items():
        for i in range(len(points[edge])):
            asked[a].append((edge, i))
            asked[b].append((edge, i))
    normal: dict[tuple[int, int, int], Point | None] = {}
    for face, where in asked.items():
        read = _normals(gmsh, face, [points[edge][i][0] for edge, i in where])
        for (edge, i), n in zip(where, read, strict=True):
            normal[(face, edge, i)] = n
    tangent_cos = math.cos(math.radians(limit))
    found = []
    for count, (edge, (a, b)) in enumerate(shared.items()):
        if deadline is not None and count % 64 == 0 and time.monotonic() > deadline:
            return found, False
        samples = points[edge]
        tangent_at = []
        for i in range(len(samples)):
            na, nb = normal[(a, edge, i)], normal[(b, edge, i)]
            if na is not None and nb is not None and abs(_dot(na, nb)) >= tangent_cos:
                tangent_at.append(i)
        if not tangent_at:
            continue

        def read(
            i: int, faces: tuple[int, int] = (a, b), edge: int = edge
        ) -> tuple[float, bool] | None:
            p, tangent = points[edge][i]
            return _angle(
                gmsh,
                body,
                faces,
                p,
                tangent,
                (normal[(faces[0], edge, i)], normal[(faces[1], edge, i)]),  # type: ignore[arg-type]
                size,
                limit,
            )

        # The angle between the faces changes along the edge without a jump: where they are
        # tangent all along it, the middle point says whether they leave it together (sharp)
        # or run on from each other (180 degrees, a tangent face such as a fillet's).
        if len(tangent_at) == len(samples):
            middle = read(tangent_at[len(tangent_at) // 2])
            if middle is not None and _sharpness(middle[0]) > limit:
                continue
        sharpest: tuple[float, Point] | None = None
        folded = False
        for i in tangent_at:
            angle_read = read(i)
            if angle_read is None:
                continue
            angle, fold = angle_read
            folded = folded or fold
            if sharpest is None or _sharpness(angle) < _sharpness(sharpest[0]):
                sharpest = (angle, samples[i][0])
        if sharpest is None or _sharpness(sharpest[0]) > limit:
            continue
        found.append(
            SharpEdge(
                edge=edge,
                body=body,
                faces=(a, b),
                angle=round(sharpest[0], 3),
                folded=folded,
                at=sharpest[1],
            )
        )
    return found, True


def sharp_edges(
    gmsh: ModuleType,
    size: float,
    *,
    bodies: list[int] | None = None,
    limit: float = SHARP,
    seconds: float | None = None,
) -> Reading:
    """Every edge of ``bodies`` (every body when None) at which two faces of the body meet inside
    it at less than ``limit`` degrees or more than 360 - ``limit`` (`SharpEdge`), by edge; an edge
    of two bodies once, at its sharper. ``size``: the model's size (the diagonal of its box) in
    Gmsh's unit, which the steps into the faces are measured against. ``seconds``: the time the
    reading may take; the bodies it has not read then are left out (`Reading.complete`)."""
    tags = [int(t) for _, t in gmsh.model.getEntities(3)] if bodies is None else list(bodies)
    deadline = None if seconds is None else time.monotonic() + seconds
    found: dict[int, SharpEdge] = {}
    complete = True
    for body in tags:
        edges, done = _body(gmsh, body, size, limit, deadline)
        for edge in edges:
            if edge.edge not in found or edge.sharpness < found[edge.edge].sharpness:
                found[edge.edge] = edge
        if not done:
            complete = False
            break
    return Reading([found[edge] for edge in sorted(found)], complete)


def model_size(gmsh: ModuleType) -> float:
    """The diagonal of the box of the model loaded in Gmsh, in Gmsh's unit."""
    box = gmsh.model.getBoundingBox(-1, -1)
    return math.dist(box[:3], box[3:])


def _listed(tags: list[int]) -> str:
    words = [str(t) for t in tags]
    return words[0] if len(words) == 1 else f"{', '.join(words[:-1])} and {words[-1]}"


@dataclass(frozen=True)
class Fold:
    """Two faces of a body that lie on each other along the edges they share (M20.51)."""

    body: int
    faces: tuple[int, int]
    edges: tuple[int, ...]

    def words(self) -> str:
        """Where the body folds, as a clause: 'faces 47 and 48 lie on each other along edges
        105 and 106'."""
        edges = list(self.edges)
        where = (
            f"along {'edge' if len(edges) == 1 else 'edges'} {_listed(edges)}"
            if edges
            else "where they meet"
        )
        return f"faces {self.faces[0]} and {self.faces[1]} lie on each other {where}"


#: What the user can do about a fold.
FOLD_REMEDY = (
    "Remove the face that doubles back, or give that part of the body a thickness, in your CAD "
    "system, then upload the file again."
)


def other_bodies(found: list["Fold"]) -> str:
    """What a user of a part with other bodies can do meanwhile: leave the folded ones out (the
    Prepare step Suppress body), as a sentence. Pure."""
    bodies = sorted({fold.body for fold in found})
    one = len(bodies) == 1
    return (
        (
            f"If the analysis does not need body {_listed(bodies)}"
            if one
            else f"If the analysis does not need bodies {_listed(bodies)}"
        )
        + ", Suppress body in Prepare leaves "
        + ("it" if one else "them")
        + " out."
    )


def folds(found: list[SharpEdge], edges: set[int] | None = None) -> list[Fold]:
    """The folds among ``found``, one for each body and pair of faces, by body and faces;
    ``edges``: the edges that may be named (those the model's topology holds), every one when
    None. Pure."""
    groups: dict[tuple[int, tuple[int, int]], list[int]] = defaultdict(list)
    for edge in found:
        if edge.folded:
            groups[(edge.body, edge.faces)].append(edge.edge)
    return [
        Fold(
            body=body,
            faces=faces,
            edges=tuple(sorted(e for e in tags if edges is None or e in edges)),
        )
        for (body, faces), tags in sorted(groups.items())
    ]


def refusal(found: list[Fold], bodies: int = 1) -> str:
    """The words of a mesh job's refusal of bodies that fold back on themselves; ``bodies``: how
    many the model has (with more than the folded ones, Suppress body is named). Pure."""
    places = "; ".join(f"in body {fold.body}, {fold.words()}" for fold in found[:3]) + (
        "; and more" if len(found) > 3 else ""
    )
    folded = {fold.body for fold in found}
    return (
        f"The part cannot be meshed: {places}. There the body folds back on itself, with no "
        "thickness, and no mesh can fill that at any mesh size. "
        + FOLD_REMEDY
        + (" " + other_bodies(found) if bodies > len(folded) else "")
    )
