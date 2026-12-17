# SPDX-License-Identifier: AGPL-3.0-or-later
"""Cylindrical support: cylindrical faces held radially, tangentially or axially (M21.2, ADR-291).

Physics-critical. SPEC 8.1 holds a cylindrical face in the directions of its own cylinder:
radial (away from the axis, through the node), tangential (round the axis, axial × radial) and
axial (along the axis), each fixed or free. Each face's axis comes from the mesh, the cylinder
the solver sees, as a frictionless support's normal does (ADR-039 item 2): the face's corner
nodes, which the mesher puts on the CAD surface, are fitted with a cylinder by least squares,
and a face whose corners are not on one to ROUNDNESS of its radius (or of its size, if that is
smaller) is refused. Mid-side nodes
are left out of the fit, since the curving rule may move one off the surface (SPEC 4.11), and
each is held along the directions at its own position.

The fit minimises the distances of the corners from the cylinder over its axis direction, a
point on the axis and the radius (Gauss-Newton with Levenberg's damping), started from each of
the directions a face could run along: the principal directions of the element faces' normals
(at right angles to the axis on a cylinder) and of the corners' spread (along it on a long
cylinder, across it on a short ring). The start that ends nearest the corners wins. The result
is put in one form, so the same mesh always gives the same deck: the axis has its largest
component positive (the first of equal ones), and the point is the one on the axis nearest the
centroid of the corners.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass

from ...meshing.volume import VolumeMesh
from ...spec.simulation_schema import CylindricalSupport
from ..common import DeckError
from ..elements import Cells
from ..faces import centre as element_centre
from ..faces import outward, quad_nodes
from ..faces import points as positions_of
from ..linalg import Vector, cross, dot, norm, solve, symmetric_eigen
from .frictionless import NORMAL_SNAP

#: Largest distance of a face's corner node from the fitted cylinder, as a fraction of its radius
#: or of the face's size, whichever is smaller (a nearly flat cylinder sags little across a face).
ROUNDNESS = 1e-6
#: A fitted radius larger than this many times the face's size is a flat face, not a cylinder.
FLAT = 1e4
#: Seen along the axis, the corners must stand at three places or more round it, apart by more
#: than this fraction of the radius or of the face's size, whichever is smaller (a long thin pin
#: is measured round its radius, a nearly flat cylinder across its face): corners in two straight
#: rows along a strip one element wide lie on every cylinder through the two rows, so they do not
#: fix one.
APART = 1e-3
#: Two cylinders fitted to one face's corners are one when their axes differ by at most this
#: angle (radians), and their axis lines and radii by at most this fraction of the radius; two
#: that differ by more and both pass ROUNDNESS leave the face's axis unknown.
DISTINCT = 1e-3
#: A second cylinder leaves the axis unknown when the corners lie on it as nearly as on the
#: first: within AS_NEAR times the first's largest distance, or than this fraction of the
#: smaller of its radius and the face's size if that is more (both are then rounding).
ROUND_OFF = 1e-12
#: How much farther the corners may be from a second cylinder for it still to be as near.
AS_NEAR = 100.0
#: The fit starts from up to this many corners, evenly taken, and then uses them all.
SAMPLE = 400
#: Iterations of one fit; a converged fit stops long before.
ITERATIONS = 200

#: The three directions in spec order and the words for them.
DIRECTIONS = ("radial", "tangential", "axial")


@dataclass(frozen=True)
class Cylinder:
    """A face's cylinder: a point on its axis (m), the unit axis, the radius (m) and the largest
    distance of a corner node from it (m)."""

    point: Vector
    axis: Vector
    radius: float
    off: float

    def directions(self, position: Sequence[float]) -> tuple[Vector, Vector, Vector]:
        """The unit radial, tangential and axial directions at ``position``, which must not lie
        on the axis. Tangential is axial × radial, so (r, θ, z) is right-handed (ADR-139).
        Each is snapped to a global axis it is within NORMAL_SNAP of, as a frictionless face's
        normal is, so a node held along the axes needs no *TRANSFORM."""
        d = [position[i] - self.point[i] for i in range(3)]
        h = dot(d, self.axis)
        q = [d[i] - h * self.axis[i] for i in range(3)]
        rho = norm(q)
        radial = (q[0] / rho, q[1] / rho, q[2] / rho)
        return _snapped(radial), _snapped(cross(self.axis, radial)), _snapped(self.axis)


def _snapped(v: Vector) -> Vector:
    """``v`` (unit), or the global axis it lies along to NORMAL_SNAP."""
    axis = max(range(3), key=lambda i: abs(v[i]))
    if all(abs(v[i]) < NORMAL_SNAP for i in range(3) if i != axis):
        snapped = [0.0, 0.0, 0.0]
        snapped[axis] = 1.0 if v[axis] > 0 else -1.0
        return (snapped[0], snapped[1], snapped[2])
    return v


def held_directions(support: CylindricalSupport) -> list[int]:
    """The indices into DIRECTIONS of the directions ``support`` fixes, in that order."""
    components = (support.radial, support.tangential, support.axial)
    return [k for k, c in enumerate(components) if c == "fixed"]


def check_held_directions(support: CylindricalSupport) -> list[int]:
    """held_directions, or DeckError when the support fixes none."""
    held = held_directions(support)
    if not held:
        raise DeckError(
            f'Cylindrical support "{support.name}" leaves the radial, tangential and axial '
            "directions free, so it holds nothing. Fix at least one of them."
        )
    return held


def _point(mesh: VolumeMesh, node: int) -> Vector:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def _face(mesh: VolumeMesh, tag: int) -> tuple[list[int], list[Vector]]:
    """The corner nodes of face ``tag`` (sorted) and each element face's area vector, outward
    (twice its area along its normal, for a triangle; the cross product of a quadrilateral's
    diagonals). Only their directions are used, to start the fit."""
    cells = Cells(mesh)
    corners: set[int] = set()
    areas: list[Vector] = []
    for element, local in mesh.faces[tag]:
        mapping = cells.mapping(element)
        if mapping.quadrilateral:
            ids = quad_nodes(cells, element, local)
            q = positions_of(mesh, ids)
            n = cross([q[2][i] - q[0][i] for i in range(3)], [q[3][i] - q[1][i] for i in range(3)])
            sign = outward(q, element_centre(mesh, cells, element))
            areas.append((sign * n[0], sign * n[1], sign * n[2]))
            corners.update(ids[:4])
            continue
        base = cells.start(element)
        ids = [mesh.elements[base + k] for k in mapping.face_nodes[local][:3]]
        a, b, c = (_point(mesh, n) for n in ids)
        areas.append(cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]))
        corners.update(ids)
    return sorted(corners), areas


def _perpendicular(a: Sequence[float]) -> Vector:
    axis = min(range(3), key=lambda i: (abs(a[i]), i))
    v = [(1.0 if i == axis else 0.0) - a[axis] * a[i] for i in range(3)]
    length = norm(v)
    return (v[0] / length, v[1] / length, v[2] / length)


def _unit(v: Sequence[float]) -> Vector:
    length = norm(v)
    return (v[0] / length, v[1] / length, v[2] / length)


@dataclass(frozen=True)
class _Fit:
    axis: Vector
    point: Vector
    radius: float
    cost: float


def _cost(points: Sequence[Vector], axis: Vector, point: Vector, radius: float) -> float:
    total = 0.0
    for p in points:
        d = (p[0] - point[0], p[1] - point[1], p[2] - point[2])
        h = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]
        rho = math.sqrt(max(d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - h * h, 0.0))
        total += (rho - radius) ** 2
    return total


def _normal_matrix(
    points: Sequence[Vector], axis: Vector, point: Vector, radius: float
) -> tuple[list[list[float]], list[float]]:
    """JᵀJ and Jᵀr of the distances from the cylinder, over (two turns of the axis, two moves
    of the point at right angles to it, the radius)."""
    e1 = _perpendicular(axis)
    e2 = cross(axis, e1)
    jtj = [[0.0] * 5 for _ in range(5)]
    jtr = [0.0] * 5
    for p in points:
        d = [p[i] - point[i] for i in range(3)]
        h = dot(d, axis)
        q = [d[i] - h * axis[i] for i in range(3)]
        rho = norm(q)
        if rho == 0.0:
            continue
        u1 = dot(q, e1) / rho
        u2 = dot(q, e2) / rho
        row = (-h * u1, -h * u2, -u1, -u2, -1.0)
        r = rho - radius
        for i in range(5):
            jtr[i] += row[i] * r
            for j in range(i, 5):
                jtj[i][j] += row[i] * row[j]
    for i in range(5):
        for j in range(i):
            jtj[i][j] = jtj[j][i]
    return jtj, jtr


def _centred(axis: Vector, point: Sequence[float]) -> Vector:
    """The point of the axis through ``point`` nearest the origin (the corners' centroid)."""
    h = dot(point, axis)
    return (point[0] - h * axis[0], point[1] - h * axis[1], point[2] - h * axis[2])


def _refine(points: Sequence[Vector], start: _Fit) -> _Fit | None:
    """Least-squares cylinder through ``points`` from ``start``; None if it runs away (a flat
    face, whose best cylinder has no finite radius)."""
    fit = start
    damping = 1e-3
    for _ in range(ITERATIONS):
        jtj, jtr = _normal_matrix(points, fit.axis, fit.point, fit.radius)
        e1 = _perpendicular(fit.axis)
        e2 = cross(fit.axis, e1)
        floor = 1e-12 * sum(jtj[i][i] for i in range(5)) / 5.0
        improved = False
        for _ in range(30):
            a = [
                [jtj[i][j] + (damping * (jtj[i][i] + floor) if i == j else 0.0) for j in range(5)]
                for i in range(5)
            ]
            try:
                step = solve(a, [-x for x in jtr])
            except ZeroDivisionError:
                return None
            if not all(math.isfinite(x) for x in step):
                return None
            axis = _unit([fit.axis[i] + step[0] * e1[i] + step[1] * e2[i] for i in range(3)])
            moved = [fit.point[i] + step[2] * e1[i] + step[3] * e2[i] for i in range(3)]
            trial = _Fit(axis, _centred(axis, moved), fit.radius + step[4], 0.0)
            if not 0.0 < trial.radius < FLAT:
                return None
            cost = _cost(points, trial.axis, trial.point, trial.radius)
            if cost <= fit.cost:
                small = max(abs(x) for x in step) < 1e-13
                fit = _Fit(trial.axis, trial.point, trial.radius, cost)
                damping = max(damping / 10.0, 1e-12)
                improved = not small
                break
            damping *= 10.0
        if not improved:
            return fit
    return fit


def _start(points: Sequence[Vector], axis: Vector) -> _Fit | None:
    """A first cylinder along ``axis``: the circle through the points seen along it (Kåsa's
    algebraic fit, linear), through the origin's level; None when they show no circle."""
    e1 = _perpendicular(axis)
    e2 = cross(axis, e1)
    m = [[0.0] * 3 for _ in range(3)]
    rhs = [0.0] * 3
    for p in points:
        x, y = dot(p, e1), dot(p, e2)
        row = (x, y, 1.0)
        s = x * x + y * y
        for i in range(3):
            rhs[i] -= row[i] * s
            for j in range(3):
                m[i][j] += row[i] * row[j]
    values, _ = symmetric_eigen(m)
    if values[0] <= 1e-12 * values[-1]:
        return None
    d, e, f = solve(m, rhs)
    cx, cy = -d / 2.0, -e / 2.0
    squared = cx * cx + cy * cy - f
    if not 0.0 < squared < FLAT * FLAT:
        return None
    point = (cx * e1[0] + cy * e2[0], cx * e1[1] + cy * e2[1], cx * e1[2] + cy * e2[2])
    radius = math.sqrt(squared)
    return _Fit(axis, point, radius, _cost(points, axis, point, radius))


def fit_cylinder(points: Sequence[Vector], normals: Sequence[Vector] = ()) -> Cylinder | None:
    """The least-squares cylinder through ``points`` (m), or None when no cylinder of finite
    radius fits. ``normals`` (any length) add starting directions: on a cylinder they lie at
    right angles to its axis."""
    fits = fit_cylinders(points, normals)
    return fits[0] if fits else None


def _same(a: Cylinder, b: Cylinder) -> bool:
    """Whether ``a`` and ``b`` are one cylinder to DISTINCT: their axes, their axis lines and
    their radii."""
    if norm(cross(a.axis, b.axis)) > DISTINCT or abs(a.radius - b.radius) > DISTINCT * a.radius:
        return False
    d = [b.point[i] - a.point[i] for i in range(3)]
    h = dot(d, a.axis)
    return norm([d[i] - h * a.axis[i] for i in range(3)]) <= DISTINCT * a.radius


def fit_cylinders(points: Sequence[Vector], normals: Sequence[Vector] = ()) -> list[Cylinder]:
    """Each cylinder the fit ends on from its starts, in its one form and measured on all of
    ``points``: first the one nearest the points (fit_cylinder's), then the others that are not
    the same to DISTINCT, the nearer first. Corners in few rows can lie exactly on more than one
    cylinder (a strip one element along its axis with four rows round it also lies on a cylinder
    whose axis is at right angles to its own), so a caller that finds a second one as near as the
    first cannot tell which is the face's (face_cylinder refuses it). Empty when no cylinder of
    finite radius fits."""
    n = len(points)
    if n < 6:
        return []
    centroid = [sum(p[i] for p in points) / n for i in range(3)]
    scale = math.sqrt(sum(sum((p[i] - centroid[i]) ** 2 for i in range(3)) for p in points) / n)
    if scale == 0.0:
        return []
    scaled: list[Vector] = [
        ((p[0] - centroid[0]) / scale, (p[1] - centroid[1]) / scale, (p[2] - centroid[2]) / scale)
        for p in points
    ]
    starts: list[Vector] = []
    spread = [[sum(p[i] * p[j] for p in scaled) for j in range(3)] for i in range(3)]
    starts.extend(_unit(v) for v in symmetric_eigen(spread)[1])
    if normals:
        units = [_unit(v) for v in normals if norm(v) > 0.0]
        turned = [[sum(v[i] * v[j] for v in units) for j in range(3)] for i in range(3)]
        starts[:0] = [_unit(v) for v in symmetric_eigen(turned)[1]]
    step = max(1, n // SAMPLE)
    sample = scaled[::step]
    fits: list[_Fit] = []
    for axis in starts:
        first = _start(sample, axis)
        if first is None:
            continue
        fit = _refine(sample, first)
        if fit is not None:
            fits.append(fit)
    # The nearest first; of equal ones the earliest start, as the fit always chose. Starts that
    # end on one cylinder count once, so a face with many corners is refined on all once.
    fits.sort(key=lambda f: f.cost)
    distinct: list[_Fit] = []
    for fit in fits:
        here = Cylinder(fit.point, fit.axis, fit.radius, 0.0)
        if not any(_same(Cylinder(f.point, f.axis, f.radius, 0.0), here) for f in distinct):
            distinct.append(fit)
    out: list[Cylinder] = []
    for i, fit in enumerate(distinct):
        if step > 1 and i == 0:
            # The nearest is refined on every corner, as the fit always did; another is measured
            # on them all as the sample left it. (Corners in so few rows that a second cylinder
            # fits them are seldom more than the sample; refining every one on all corners made
            # a refused face of 10,000 corners three times slower.)
            cost = _cost(scaled, fit.axis, fit.point, fit.radius)
            refined = _refine(scaled, _Fit(fit.axis, fit.point, fit.radius, cost))
            if refined is None:
                return []
            fit = refined
        cylinder = _in_form(fit, points, centroid, scale)
        if not any(_same(c, cylinder) for c in out):
            out.append(cylinder)
    return out


def _in_form(
    fit: _Fit, points: Sequence[Vector], centroid: Sequence[float], scale: float
) -> Cylinder:
    """``fit`` (in the points' scaled coordinates) as a Cylinder in metres, in its one form, with
    the largest distance of ``points`` from it."""
    axis = fit.axis
    big = max(range(3), key=lambda i: (abs(axis[i]), -i))
    if axis[big] < 0.0:
        axis = (-axis[0], -axis[1], -axis[2])
    axis = _snapped(axis)
    point = tuple(centroid[i] + scale * fit.point[i] for i in range(3))
    radius = scale * fit.radius
    off = 0.0
    for p in points:
        d = [p[i] - point[i] for i in range(3)]
        h = dot(d, axis)
        rho = math.sqrt(max(dot(d, d) - h * h, 0.0))
        off = max(off, abs(rho - radius))
    return Cylinder((point[0], point[1], point[2]), axis, radius, off)


def places_round(points: Sequence[Vector], cylinder: Cylinder, apart: float) -> int:
    """How many places round ``cylinder``'s axis ``points`` stand at, seen along it: runs of
    points whose arcs between neighbours are all at most ``apart`` (m) count as one."""
    e1 = _perpendicular(cylinder.axis)
    e2 = cross(cylinder.axis, e1)
    angles = sorted(
        math.atan2(
            dot([p[i] - cylinder.point[i] for i in range(3)], e2),
            dot([p[i] - cylinder.point[i] for i in range(3)], e1),
        )
        for p in points
    )
    step = apart / cylinder.radius
    gaps = [b - a for a, b in zip(angles, angles[1:], strict=False)]
    gaps.append(angles[0] + 2 * math.pi - angles[-1])
    return max(1, sum(1 for g in gaps if g > step))


def flatness(points: Sequence[Sequence[float]], centroid: Sequence[float]) -> float:
    """The largest distance of ``points`` from their best plane (through ``centroid``, normal to
    the direction they spread least along)."""
    spread = [
        [sum((p[i] - centroid[i]) * (p[j] - centroid[j]) for p in points) for j in range(3)]
        for i in range(3)
    ]
    normal = symmetric_eigen(spread)[1][0]
    return max(abs(dot([p[i] - centroid[i] for i in range(3)], normal)) for p in points)


#: What a refused face's message says the item takes and what to use instead: a cylindrical
#: support's words, and a bearing load's (M21.3, ADR-296).
_ONLY = {
    "support": (
        "A cylindrical support holds cylindrical faces only: hold a flat face with a frictionless "
        "support, and leave out a sliver too narrow to mesh so.",
        "A cylindrical support holds cylindrical faces only; use a fixed support or a prescribed "
        "displacement on other curved faces.",
    ),
    "bearing": (
        "A bearing load acts on cylindrical faces only: put a force or a pressure on a flat face, "
        "and leave out a sliver too narrow to mesh so.",
        "A bearing load acts on cylindrical faces only; put a force or a pressure on other curved "
        "faces.",
    ),
}


def face_corners(mesh: VolumeMesh, tag: int) -> tuple[list[Vector], list[Vector]]:
    """The positions (m) of face ``tag``'s corner nodes and its element faces' outward area
    vectors, as the fit of a cylinder reads them."""
    corners, areas = _face(mesh, tag)
    return [_point(mesh, n) for n in corners], areas


def round_enough(cylinder: Cylinder, size: float) -> bool:
    """Whether ``cylinder`` is a cylinder of the corners of a face of ``size`` (m): not flat, and
    the corners within ROUNDNESS of it."""
    return cylinder.radius <= FLAT * size and cylinder.off <= ROUNDNESS * min(cylinder.radius, size)


def face_cylinder(mesh: VolumeMesh, tag: int, what: str, item: str = "support") -> Cylinder:
    """The cylinder of face ``tag`` as the mesh holds it; DeckError when the face is not one.
    ``item`` names whose words a refusal ends with: "support" or "bearing"."""
    flat_only, curved_only = _ONLY[item]
    corners, areas = _face(mesh, tag)
    points = [_point(mesh, n) for n in corners]
    if len(points) < 6:
        raise DeckError(
            f"{what}: face {tag} has only {len(points)} corner nodes in the mesh, too few to find "
            "its axis. Make the mesh finer on it (a face size), or mesh the simulation again."
        )
    centroid = [sum(p[i] for p in points) / len(points) for i in range(3)]
    size = max(norm([p[i] - centroid[i] for i in range(3)]) for p in points)
    if flatness(points, centroid) <= ROUNDNESS * size:
        # A flat face; a cylindrical face one element across, whose corners stand in two
        # straight rows; or a sliver too narrow for its curve to show. No axis in any of them.
        raise DeckError(
            f"{what}: face {tag} is flat in the mesh (its corner nodes lie on a plane), so no "
            "axis can be found from it. On a cylindrical face one element across, make the mesh "
            f"finer on it (a face size) so that at least two elements span it. {flat_only}"
        )
    fits = fit_cylinders(points, areas)

    if not fits or not round_enough(fits[0], size):
        raise DeckError(
            f"{what}: face {tag} is not cylindrical: its nodes do not lie on one cylinder. "
            f"{curved_only}"
        )
    cylinder = fits[0]
    # Corners in two rows lie on a plane and are refused above; this guards the fit itself.
    if places_round(points, cylinder, APART * min(cylinder.radius, size)) < 3:
        raise DeckError(
            f"{what}: face {tag} has too few elements across it for its axis to be found from "
            "the mesh: its nodes lie on more than one cylinder. Make the mesh finer on it (a face "
            "size), so that at least two elements span it."
        )
    # Corners at two levels along the axis and four places round it or fewer (a bolt hole's
    # half through a plate one element thick) also lie exactly on a cylinder whose axis is at
    # right angles to the face's own; the fit cannot tell which is meant. (A nearly flat face's
    # corners lie near other cylinders too, but much nearer its own.)
    near = AS_NEAR * max(cylinder.off, ROUND_OFF * min(cylinder.radius, size))
    if any(round_enough(other, size) and other.off <= near for other in fits[1:]):
        raise DeckError(
            f"{what}: face {tag} has too few elements along or round it for its axis to be found "
            "from the mesh: its corner nodes lie on more than one cylinder. Make the mesh finer "
            "on it (a face size), so that more elements span it."
        )
    return cylinder
