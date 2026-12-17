# SPDX-License-Identifier: AGPL-3.0-or-later
"""A traction that varies over faces, integrated into consistent nodal loads (M21.3, ADR-296).

Physics-critical. A pressure by formula and a bearing load both put on each point x of a face a
traction that the load works out from x and the face's inward normal there: p(x) times the
inward normal for a formula, p0 cos θ along the cylinder's radius for a bearing load. Its
consistent nodal loads are the integral of each node's shape function times the traction over
the element faces, with the seven-point rule of a force on faces on a triangle (force.py) and
3 x 3 Gauss points on the quadrilateral face of a hexahedron (deck/faces.py), as a hydrostatic
pressure's are (hydrostatic.py).

Where the load's value changes sign inside an element face, or falls to zero on part of it (a
free surface written as max(0, ...), the edge of a bearing's loaded half), the traction has a
kink that one rule cannot follow. Such a face is split into four (a triangle at its edges'
midpoints, a square into four squares), and each piece whose value still changes sign is split
again, down to SPLITS levels, as a hydrostatic pressure's pieces are where its free surface
crosses them; every other piece takes the rule. A piece's value is sampled at its corners, its
edges' midpoints and, on a square, its centre, and it changes sign where those samples are not
all positive, all zero or all negative: a piece that only touches the zero line at a corner or
along an edge is split too, which changes nothing but the work, since the rule is exact on each
of its pieces where it was on the whole.

The samples do not see a kink where the value keeps its sign (abs(x - 1) + 2, or a gas pressure
above a liquid's, p_gas + max(0, rho g (h - z))), nor a load that changes faster than the rule
follows (a bump, a step or a wave narrower than an element face). So each element face whose
value keeps one sign is also integrated by the rule on its four quarters, and where the two
differ by more than AGREE of the larger of the face's largest nodal load and FLOOR of the
largest nodal load of any element face, the quarters are taken and each is held to its own
quarters in turn, down to SPLITS levels. Where they agree the whole face's rule is kept, so a
load the rule integrates exactly (a polynomial on a flat face) is written as without the check.
A load narrower than the distance between the quarters' rule points can still pass between them
unseen: the mesh has to be fine enough to see it.
"""

from collections.abc import Callable, Iterator

from ...meshing.volume import TET_FACES, VolumeMesh
from ..elements import Cells
from ..faces import QUAD_RULE, centre, outward, points, quad_nodes, quad_shape
from ..linalg import Vector, cross, dot
from .force import _TRIANGLE_RULE, _triangle_nodes, _triangle_shape

#: How many times a piece whose value changes sign is split into four, at most.
SPLITS = 6
#: A whole element face's rule is kept when the rule on its quarters gives every nodal load
#: within this fraction of the larger of the face's largest nodal load and FLOOR of the largest
#: of any element face; else the face is cut in four (to SPLITS levels).
AGREE = 1e-3
#: Below this fraction of the largest nodal load of the whole load, a face's own loads are too
#: small for a disagreement on it to matter: a narrow bump's tails are not cut again.
FLOOR = 1e-3

#: The load's value at a point (m): its sign decides where a face is split.
Value = Callable[[Vector], float]
#: The traction at a point (m) times the area it stands for, from the inward area vector there
#: (normal to the face, into the body, as long as the area): a force (N).
Traction = Callable[[Vector, Vector], Vector]

#: A piece of the reference triangle: the (L1, L2) of its three corners.
_Piece = tuple[tuple[float, float], tuple[float, float], tuple[float, float]]
_WHOLE: _Piece = ((1.0, 0.0), (0.0, 1.0), (0.0, 0.0))
#: A piece of the reference square: its lower and upper (xi, eta) corners.
_Square = tuple[tuple[float, float], tuple[float, float]]
_WHOLE_SQUARE: _Square = ((-1.0, -1.0), (1.0, 1.0))


def _agree(whole: list[list[float]], quarters: list[list[list[float]]], floor: float) -> bool:
    """Whether the nodal loads of a piece by the rule (``whole``) are those of the rule on its
    quarters, added up, to AGREE of the largest of either or of ``floor``."""
    finer = [[sum(q[k][i] for q in quarters) for i in range(3)] for k in range(len(whole))]
    largest = max(
        floor,
        max(abs(c) for row in whole for c in row),
        max(abs(c) for row in finer for c in row),
    )
    worst = max(
        abs(a - b)
        for row, other in zip(whole, finer, strict=True)
        for a, b in zip(row, other, strict=True)
    )
    return worst <= AGREE * largest


def _sign(v: float) -> int:
    return (v > 0.0) - (v < 0.0)


def _one_sign(values: list[float]) -> bool:
    """Whether ``values`` are all positive, all zero or all negative."""
    return len({_sign(v) for v in values}) == 1


class _Face:
    """One element face: its nodes, the shape functions and the load, and the nodal loads of the
    pieces integrated so far."""

    def __init__(self, xyz: list[Vector], sign: float, value: Value, traction: Traction) -> None:
        self.xyz, self.sign = xyz, sign
        self.value, self.traction = value, traction
        self.loads: list[list[float]] = [[0.0, 0.0, 0.0] for _ in xyz]

    def shape(self, a: float, b: float) -> tuple[list[float], list[tuple[float, float]]]:
        raise NotImplementedError

    def at(self, a: float, b: float) -> tuple[list[float], Vector, list[float]]:
        """Shape functions, position and inward area vector per unit parameter area at (a, b)."""
        n, d = self.shape(a, b)
        xyz, m = self.xyz, len(self.xyz)
        x = tuple(sum(n[k] * xyz[k][i] for k in range(m)) for i in range(3))
        t1 = [sum(d[k][0] * xyz[k][i] for k in range(m)) for i in range(3)]
        t2 = [sum(d[k][1] * xyz[k][i] for k in range(m)) for i in range(3)]
        return n, (x[0], x[1], x[2]), [self.sign * v for v in cross(t1, t2)]

    def rule(self, piece: object) -> list[list[float]]:
        raise NotImplementedError

    def samples(self, piece: object) -> list[float]:
        raise NotImplementedError

    def split(self, piece: object) -> list[object]:
        raise NotImplementedError

    def point_loads(self, weighted: list[tuple[float, float, float]]) -> list[list[float]]:
        """The nodal loads of the traction at the points (a, b, weight times parameter area)."""
        out = [[0.0, 0.0, 0.0] for _ in self.xyz]
        for a, b, w in weighted:
            n, x, area = self.at(a, b)
            f = self.traction(x, (w * area[0], w * area[1], w * area[2]))
            for k, row in enumerate(out):
                for i in range(3):
                    row[i] += n[k] * f[i]
        return out

    def add(self, loads: list[list[float]]) -> None:
        for row, f in zip(self.loads, loads, strict=True):
            for i in range(3):
                row[i] += f[i]

    def integrate(self, whole: object, loads: list[list[float]], floor: float) -> None:
        """Adds the nodal loads of the whole face (``loads``, the rule's on it), split where its
        value changes sign and where the rule on a piece's quarters does not agree with the rule
        on the piece to AGREE of the larger of its largest nodal load and ``floor`` (N)."""
        # (piece, level, its loads by the rule if known, whether to hold it to its quarters)
        pieces: list[tuple[object, int, list[list[float]] | None, bool]] = [(whole, 0, loads, True)]
        while pieces:
            piece, level, known, check = pieces.pop()
            if level < SPLITS and not _one_sign(self.samples(piece)):
                pieces.extend((part, level + 1, None, False) for part in self.split(piece))
                continue
            found = self.rule(piece) if known is None else known
            if check and level < SPLITS:
                parts = [(part, self.rule(part)) for part in self.split(piece)]
                if not _agree(found, [quarter for _, quarter in parts], floor):
                    pieces.extend((part, level + 1, quarter, True) for part, quarter in parts)
                    continue
            self.add(found)


class _Triangle(_Face):
    def __init__(
        self, order: int, xyz: list[Vector], sign: float, value: Value, traction: Traction
    ) -> None:
        super().__init__(xyz, sign, value, traction)
        self.order = order

    def shape(self, a: float, b: float) -> tuple[list[float], list[tuple[float, float]]]:
        return _triangle_shape(self.order, a, b)

    def rule(self, piece: object) -> list[list[float]]:
        (a1, a2), (b1, b2), (c1, c2) = piece  # type: ignore[misc]
        # The piece's share of the reference triangle, whose area is 1/2.
        scale = 0.5 * abs((a1 - c1) * (b2 - c2) - (b1 - c1) * (a2 - c2))
        weighted = []
        for w1, w2, w in _TRIANGLE_RULE:
            w3 = 1.0 - w1 - w2
            weighted.append((w1 * a1 + w2 * b1 + w3 * c1, w1 * a2 + w2 * b2 + w3 * c2, w * scale))
        return self.point_loads(weighted)

    def samples(self, piece: object) -> list[float]:
        (a1, a2), (b1, b2), (c1, c2) = piece  # type: ignore[misc]
        places = [
            (a1, a2),
            (b1, b2),
            (c1, c2),
            ((a1 + b1) / 2, (a2 + b2) / 2),
            ((b1 + c1) / 2, (b2 + c2) / 2),
            ((c1 + a1) / 2, (c2 + a2) / 2),
        ]
        return [self.value(self.at(l1, l2)[1]) for l1, l2 in places]

    def split(self, piece: object) -> list[object]:
        a, b, c = piece  # type: ignore[misc]
        ab = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        bc = ((b[0] + c[0]) / 2, (b[1] + c[1]) / 2)
        ca = ((c[0] + a[0]) / 2, (c[1] + a[1]) / 2)
        return [(a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)]


class _Quadrilateral(_Face):
    def shape(self, a: float, b: float) -> tuple[list[float], list[tuple[float, float]]]:
        return quad_shape(a, b)

    def rule(self, piece: object) -> list[list[float]]:
        (x0, e0), (x1, e1) = piece  # type: ignore[misc]
        hx, he = (x1 - x0) / 2, (e1 - e0) / 2
        weighted = [(x0 + hx * (1 + a), e0 + he * (1 + b), w * hx * he) for a, b, w in QUAD_RULE]
        return self.point_loads(weighted)

    def samples(self, piece: object) -> list[float]:
        (x0, e0), (x1, e1) = piece  # type: ignore[misc]
        xm, em = (x0 + x1) / 2, (e0 + e1) / 2
        return [self.value(self.at(a, b)[1]) for a in (x0, xm, x1) for b in (e0, em, e1)]

    def split(self, piece: object) -> list[object]:
        (x0, e0), (x1, e1) = piece  # type: ignore[misc]
        xm, em = (x0 + x1) / 2, (e0 + e1) / 2
        halves = (((x0, xm), (xm, x1)), ((e0, em), (em, e1)))
        return [((a0, b0), (a1, b1)) for a0, a1 in halves[0] for b0, b1 in halves[1]]


def _faces(
    mesh: VolumeMesh, faces: list[int], value: Value, traction: Traction
) -> Iterator[tuple[list[int], _Face, object]]:
    """Each element face of ``faces``: its nodes, the face and its whole piece."""
    cells = Cells(mesh)
    p = mesh.positions
    for tag in faces:
        for element, local in mesh.faces[tag]:
            if cells.mapping(element).quadrilateral:
                ids = quad_nodes(cells, element, local)
                xyz = points(mesh, ids)
                # Into the element: against the outward turn of the face's corners.
                sign = -outward(xyz, centre(mesh, cells, element))
                yield ids, _Quadrilateral(xyz, sign, value, traction), _WHOLE_SQUARE
                continue
            base = cells.start(element)
            ids = [mesh.elements[base + k] for k in _triangle_nodes(mesh.order, local)]
            xyz = [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in ids]
            (opposite,) = set(range(4)) - set(TET_FACES[local])
            o = mesh.elements[base + opposite]
            inside = [p[3 * o + i] - xyz[0][i] for i in range(3)]
            # cross(dx/dL1, dx/dL2) turns the way cross(b - a, c - a) does; point it into the
            # element, on the side of the corner opposite the face.
            corners = cross(
                [xyz[1][i] - xyz[0][i] for i in range(3)],
                [xyz[2][i] - xyz[0][i] for i in range(3)],
            )
            sign = 1.0 if dot(corners, inside) > 0.0 else -1.0
            yield ids, _Triangle(mesh.order, xyz, sign, value, traction), _WHOLE


def face_inward_normals(mesh: VolumeMesh, faces: list[int]) -> list[tuple[Vector, Vector]]:
    """The centre (m) of each element face of ``faces`` and its inward area vector there, into
    the body; the faces must exist."""
    out = []
    for _, face, whole in _faces(mesh, faces, _no_value, _no_traction):
        a, b = (1 / 3, 1 / 3) if whole is _WHOLE else (0.0, 0.0)
        _, x, area = face.at(a, b)
        out.append((x, (area[0], area[1], area[2])))
    return out


def _no_value(_: Vector) -> float:
    return 0.0


def _no_traction(_: Vector, __: Vector) -> Vector:
    return (0.0, 0.0, 0.0)


def varying_nodal_loads(
    mesh: VolumeMesh, faces: list[int], value: Value, traction: Traction
) -> dict[int, Vector]:
    """Nodal forces (N) of ``traction`` over ``faces``, 0-based node -> force, in node order;
    the faces must exist. ``value`` is the load's value at a point, whose sign decides where an
    element face is split."""
    every = list(_faces(mesh, faces, value, traction))
    # The rule on each whole element face first: its largest nodal load anywhere is what a
    # disagreement on a face whose own loads are small is measured against.
    wholes = [face.rule(whole) for _, face, whole in every]
    largest = max((abs(c) for rows in wholes for row in rows for c in row), default=0.0)
    loads: dict[int, list[float]] = {}
    for (ids, face, whole), rule in zip(every, wholes, strict=True):
        face.integrate(whole, rule, FLOOR * largest)
        for node, f in zip(ids, face.loads, strict=True):
            t = loads.setdefault(node, [0.0, 0.0, 0.0])
            for i in range(3):
                t[i] += f[i]
    return {node: (f[0], f[1], f[2]) for node, f in sorted(loads.items())}
