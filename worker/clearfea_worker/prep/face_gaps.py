# SPDX-License-Identifier: AGPL-3.0-or-later
"""The narrowest gap beside each face of a model (M24.39, ADR-412), for the estimate of a mesh
before it is made.

The mesh job's proximity capture sizes both whole faces of a thin wall or a slot at the gap between
them, so one narrow slot can hold most of a mesh's elements. This is the engine's own search
(`mesh0_mesher.worker.sizing.find_proximity`): the same pairs of faces are asked about (faces of
one body with no edge in common, the `PROXIMITY_MAX_PAIRS` whose boxes are closest), each measured
with the kernel's own distance and kept by the same rule (both faces' normals and the gap parallel
at the closest points). It gives for each face the narrowest gap the engine would find, which is
what the engine sizes a face by; `worker/tests/test_face_gaps.py` holds it to the engine's answer.

Only the narrowest gap of a face is wanted, so most of the engine's pairs need no distance:
`_least` gives a distance two faces cannot be nearer than, from their boxes and, for planes and
cylinders, from their surfaces; the pairs are taken by it, nearest first, and one that cannot be
nearer than what both its faces already have is passed over. On a large model the distances left
still take long, so the search ends after `SECONDS`; every gap narrower than the `reach` it gives
was found.
"""

import math
import time
from dataclasses import dataclass, field
from types import ModuleType

import numpy as np

#: The widest gap looked for, against the model's size: a gap matters to a mesh only where it is
#: under the largest element times the elements across, 0.066 of the size at the coarsest fineness
#: with one across, and 0.093 at fineness 5 with three.
WIDEST = 0.1
#: The seconds a search may take.
SECONDS = 8.0

Vector = tuple[float, float, float]
Box = list[float]


@dataclass
class FaceGaps:
    """The narrowest gap of each face that has one narrower than `WIDEST` of the model's size, by
    the face's tag, and the ``reach``: every gap narrower than it was found."""

    gaps: dict[int, float] = field(default_factory=dict)
    reach: float = 0.0


@dataclass(frozen=True)
class _Surface:
    """A plane (its normal and a point on it) or a cylinder (its axis, a point on the axis and its
    radius)."""

    direction: Vector
    point: Vector
    radius: float | None = None


def _dot(a: Vector, b: Vector) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _from(a: Vector, b: Vector) -> Vector:
    return (b[0] - a[0], b[1] - a[1], b[2] - a[2])


def _along(a: Vector, d: Vector, s: float) -> Vector:
    return (a[0] + s * d[0], a[1] + s * d[1], a[2] + s * d[2])


def _vector(v: list[float]) -> Vector:
    return (float(v[0]), float(v[1]), float(v[2]))


def _unit(v: Vector) -> Vector | None:
    n = math.sqrt(_dot(v, v))
    return (v[0] / n, v[1] / n, v[2] / n) if n > 0 and math.isfinite(n) else None


def _surface(gmsh: ModuleType, tag: int) -> _Surface | None:
    """The face's plane or cylinder; None for any other surface, or where it cannot be read."""
    kind = gmsh.model.getType(2, tag)
    if kind not in ("Plane", "Cylinder"):
        return None
    low, high = gmsh.model.getParametrizationBounds(2, tag)
    middle = (float(low[1]) + float(high[1])) / 2
    # Two points round the face, a third of the way in from either side.
    params = [[low[0] + (high[0] - low[0]) * share, middle] for share in (1 / 3, 2 / 3)]
    points = [_vector(gmsh.model.getValue(2, tag, uv)) for uv in params]
    normals = [_unit(_vector(gmsh.model.getNormal(tag, uv))) for uv in params]
    if normals[0] is None or normals[1] is None:
        return None
    if kind == "Plane":
        return _Surface(normals[0], points[0])
    # A cylinder's second parameter runs along its axis, and its radius is its one curvature's.
    axis = _unit(_vector(gmsh.model.getDerivative(2, tag, params[0])[3:6]))
    k_max, k_min, _, _ = gmsh.model.getPrincipalCurvatures(tag, params[0])
    curvature = max(abs(float(k_max[0])), abs(float(k_min[0])))
    if axis is None or not curvature > 0:
        return None
    radius = 1.0 / curvature
    # The axis is a radius from the face along its normal, on the side both points agree on.
    for side in (radius, -radius):
        centres = [_along(p, n, side) for p, n in zip(points, normals, strict=True) if n]
        if math.dist(centres[0], centres[1]) <= 1e-6 * radius:
            return _Surface(axis, centres[0], radius)
    return None


def _beyond(surface: _Surface | None, box: Box) -> float:
    """How far ``box`` is from the plane ``surface``; 0 for a box the plane cuts and for any other
    surface."""
    if surface is None or surface.radius is not None:
        return 0.0
    n = surface.direction
    middle = ((box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2)
    half = sum(abs(n[k]) * (box[k + 3] - box[k]) / 2 for k in range(3))
    return max(0.0, abs(_dot(n, _from(surface.point, middle))) - half)


def _least(
    a: _Surface | None, b: _Surface | None, box_a: Box, box_b: Box, boxes: float, parallel: float
) -> float | None:
    """A distance the two faces cannot be nearer than, ``boxes`` being their boxes' own; None
    where they cannot be a gap: planes whose normals are not within the engine's angle of each
    other or that are one plane, and a cylinder whose axis is too near a plane's normal."""
    least = max(boxes, _beyond(a, box_b), _beyond(b, box_a))
    if a is None or b is None:
        return least
    cosine = abs(_dot(a.direction, b.direction))
    if a.radius is None and b.radius is None:
        if cosine <= parallel - 1e-6:
            return None
        if cosine > 1 - 1e-9:
            # Between parallel planes the gap is along the normal only so far as the planes'
            # own distance is more than ``parallel`` of it.
            apart = abs(_dot(a.direction, _from(a.point, b.point)))
            return max(least, apart) if apart > 0 else None
        return least
    if a.radius is None or b.radius is None:
        # The cylinder's normals are square to its axis: the nearest to the plane's normal.
        return None if math.sqrt(max(0.0, 1 - cosine**2)) <= parallel - 1e-6 else least
    if cosine > 1 - 1e-9:
        across = _from(a.point, b.point)
        across = _along(across, a.direction, -_dot(across, a.direction))
        axes = math.sqrt(_dot(across, across))
        return max(least, axes - a.radius - b.radius, abs(a.radius - b.radius) - axes)
    return least


def _candidates(
    faces: list[int],
    bodies: dict[int, set[int]],
    edges: dict[int, set[int]],
    boxes: dict[int, Box],
    limit: float,
    most: int,
) -> list[tuple[float, int, int]]:
    """The engine's own candidates, in its order and as many as it takes: the ``most`` pairs of
    faces of one body with no edge in common whose boxes are closest, under ``limit``, each with
    its boxes' distance (`sizing._bbox_gap`). A row of faces at a time, since the pairs of a part of
    some thousands of faces are ten million."""
    if len(faces) < 2:
        return []
    box = np.array([boxes[face] for face in faces])
    low, high = box[:, :3], box[:, 3:]
    # A face bounds two bodies at most; a number of its own where it bounds fewer.
    of = np.array([[*sorted(bodies[f]), -1 - 2 * k, -2 - 2 * k][:2] for k, f in enumerate(faces)])
    apart, ones, others = [], [], []
    for i in range(len(faces) - 1):
        d = np.maximum(0.0, np.maximum(low[i + 1 :] - high[i], low[i] - high[i + 1 :]))
        row = np.sqrt(d[:, 0] * d[:, 0] + d[:, 1] * d[:, 1] + d[:, 2] * d[:, 2])
        shared = ((of[i + 1 :, :, None] == of[i]).any(axis=(1, 2))) & (row < limit)
        near = np.flatnonzero(shared)
        apart.append(row[near])
        ones.append(np.full(len(near), i))
        others.append(near + i + 1)
    gaps, first, second = np.concatenate(apart), np.concatenate(ones), np.concatenate(others)
    found: list[tuple[float, int, int]] = []
    for n in np.lexsort((second, first, gaps)):
        a, b = faces[first[n]], faces[second[n]]
        if not edges[a] & edges[b]:
            found.append((float(gaps[n]), a, b))
            if len(found) == most:
                break
    return found


def face_gaps(
    gmsh: ModuleType, size: float, *, widest: float | None = None, seconds: float = SECONDS
) -> FaceGaps:
    """The narrowest gap beside each face of the model loaded in Gmsh, of ``size`` (its diagonal),
    in the model's unit: gaps under ``widest`` (`WIDEST` of the size when None), within
    ``seconds``."""
    from mesh0_mesher.worker import sizing

    limit = WIDEST * size if widest is None else widest
    stop = time.monotonic() + seconds
    parallel = sizing.PROXIMITY_PARALLEL
    faces = sorted(int(tag) for _, tag in gmsh.model.getEntities(2))
    bodies: dict[int, set[int]] = {}
    edges: dict[int, set[int]] = {}
    boxes: dict[int, Box] = {}
    surfaces: dict[int, _Surface | None] = {}
    for face in faces:
        up, down = gmsh.model.getAdjacencies(2, face)
        bodies[face] = {int(v) for v in up}
        edges[face] = {abs(int(c)) for c in down}
        boxes[face] = [float(v) for v in gmsh.model.getBoundingBox(2, face)]
        surfaces[face] = _surface(gmsh, face)
    candidates = _candidates(faces, bodies, edges, boxes, limit, sizing.PROXIMITY_MAX_PAIRS)
    nearest = []
    for apart, a, b in candidates:
        least = _least(surfaces[a], surfaces[b], boxes[a], boxes[b], apart, parallel)
        if least is not None and least < limit:
            # A little less, so that round-off in a surface never passes over a pair.
            nearest.append((max(0.0, least * (1 - 1e-6) - 1e-9 * size), a, b))
    found = FaceGaps(reach=limit)
    for least, a, b in sorted(nearest):
        if least >= max(found.gaps.get(a, limit), found.gaps.get(b, limit)):
            continue
        if time.monotonic() > stop:
            found.reach = least
            break
        gap = _gap(gmsh, a, b, size, limit, parallel)
        if gap is not None:
            for face in (a, b):
                found.gaps[face] = min(gap, found.gaps.get(face, limit))
    return found


def _gap(
    gmsh: ModuleType, a: int, b: int, size: float, limit: float, parallel: float
) -> float | None:
    """The distance between the faces ``a`` and ``b`` where they face each other across it by the
    engine's rule, and it is under ``limit``; None where not."""
    from mesh0_mesher.worker import sizing

    try:
        apart, *points = gmsh.model.occ.getDistance(2, a, 2, b)
    except Exception:  # as the engine: a pair the kernel cannot measure is no gap
        return None
    if not size * 1e-6 < apart < limit:
        return None
    on_a, on_b = [float(v) for v in points[:3]], [float(v) for v in points[3:6]]
    normals = sizing._face_normal(a, on_a), sizing._face_normal(b, on_b)
    if normals[0] is None or normals[1] is None:
        return None
    normal_a, normal_b = _vector(normals[0]), _vector(normals[1])
    step = _from(_vector(on_a), _vector(on_b))
    across = (step[0] / apart, step[1] / apart, step[2] / apart)
    facing = min(
        abs(_dot(normal_a, normal_b)), abs(_dot(normal_a, across)), abs(_dot(normal_b, across))
    )
    return float(apart) if facing > parallel else None
