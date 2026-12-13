# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bonds as ties: each node of one face follows the other face where it lies on it (M4.3).

Physics-critical. Each body is meshed on its own (ADR-058), so the two faces of a bond have
their own nodes. Bodies of a share-topology group (M20.6b, SPEC 3.3, 7.1) are meshed with common
nodes on the faces they share and have no faces to bond between them: no bond is written inside
a group, and a bond between two bodies that share nodes is refused (`sharing_bodies`). For
every bond the user has not removed (ADR-059), the nodes of one face, the slave, are tied to the
element faces of the other, the master: a slave node's
displacement equals the master surface's displacement at the point closest to it, the
master nodes' shape functions there times their displacements. The deck writes these as
*EQUATION lines rather than CalculiX's *TIE, so that the coefficients are known here: CalculiX
prints a held node's raw nodal force, which leaves out the share of the tie forces a master
node on a support carries, and the result reader adds that share back (ADR-060).

Either face may belong to a body of 20-node hexahedra (M20.6a, ADR-219; SPEC 4.10 item 3, 7.1):
its element faces are then 8-node quadrilaterals, the closest point is found on the
quadrilateral's own shape and the weights are its serendipity shape functions (deck/faces.py),
beside the triangles of tetrahedra. A swept hexahedral body joins a tetrahedral one through this
same mechanism. The slave side is the one the mesh file's table of interfaces names finer
(``finer_side``), unless the setup names the pair's slave face itself (``Bond.slave``: the user
swapped the pair's sides, SPEC 7.1 UX items 2 and 3, M20.27, ADR-255), which is then tied to the
other face whatever the two meshes are; a face the setup names as the slave of two bonds is
refused (``chosen_slaves``; the API refuses it before the job). A node's place in the flat
element list is found by its body's block (deck.elements.Cells), whatever the bodies before it
hold.

A slave node's equations are written in its own deck directions (deck.constraints.Frame), one
for every direction no support holds; a master node's terms are in its own directions too, so
nodes with a *TRANSFORM take part correctly. No node depends on another dependent node:
a slave node already tied, or already used as a master node, is not tied again, and a slave
node whose closest master element face has a tied node is left untied. That only happens
where three bodies meet, and the deck comment counts such nodes.

Bonds carry heat too (M5.6): in a steady-state thermal or thermal stress analysis each slave
node's temperature equals the master surface's temperature at the same closest point, one
equation on degree of freedom 11 per node, with the same shape-function weights. A slave node a
fixed temperature holds is not tied (its temperature is given). CalculiX's nodal heat flow
(RFL) at a master node with a fixed temperature leaves out the heat that reaches it through
the ties, as its nodal force leaves out the tie forces, and the result reader adds it back
(tie_heat). Temperature ties are a family of their own: a node tied for its displacement may
be a master node for its temperature, since the two never meet in one equation.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass

from ...meshing.volume import VolumeMesh, finer_face, finer_mesh
from ...spec.simulation_schema import Bond, SimulationSpec
from ...units import UnitError, to_si
from ..common import DeckError
from ..constraints import FREE, Frame
from ..elements import Cells
from ..faces import quad_nodes, quad_shape
from ..linalg import Vector, dot
from .force import _triangle_nodes, _triangle_shape

#: A slave node is tied when it lies within this fraction of the longest edge of the master
#: element face closest to it, or within the setup's detection tolerance when that is more
#: (``detection_tolerance``, SPEC 7.1, M20.13a): the faces of a bond lie within that tolerance
#: of each other, and a tenth of the edge allows for a first-order element face's chord across
#: a curved face (h^2 / 8R, a twelfth of the edge when the edge is two thirds of the radius).
#: A slave node farther than both is unmatched: CalculiX's *TIE lists such nodes in
#: WarnNodeMissMasterIntersect.nam, and the run reports their count (Tie.off).
TIE_TOLERANCE = 0.1

#: Coefficients smaller than this are rounding (a shape function at a node of the face) and
#: are left out of the equation.
ROUNDING = 1e-12

#: Gauss-Newton steps to find the closest point on a curved six-node element face.
_STEPS = 8


#: Term.direction of a temperature: CalculiX's degree of freedom 11, less one.
TEMPERATURE = 10


@dataclass(frozen=True)
class Term:
    """``coefficient`` times the displacement of ``node`` along its deck direction
    ``direction`` (0-based, deck.constraints.Frame), or times its temperature when
    ``direction`` is TEMPERATURE."""

    node: int
    direction: int
    coefficient: float


#: One linear equation, sum of terms = 0. The first term is the dependent one: a slave node's
#: free direction, coefficient 1.
Equation = tuple[Term, ...]


@dataclass(frozen=True)
class Tie:
    """The ties of one bond: ``slave`` face's nodes follow ``master`` face."""

    bond: tuple[int, int]
    slave: int
    master: int
    slave_body: int
    master_body: int
    #: Nodes of the slave face.
    nodes: int
    equations: tuple[Equation, ...]
    #: Slave nodes with at least one equation.
    tied: int
    #: Slave nodes held in every direction by supports (by a fixed temperature, for a
    #: temperature tie), so nothing is left to tie.
    held: int
    #: Slave nodes farther from the master face than the tolerance (an overhang, or a gap wider
    #: than the detection tolerance): unmatched, reported with the run (M20.13a).
    off: int
    #: Slave nodes left untied because they, or the master nodes they would follow, are tied
    #: by another bond already (where three bodies meet).
    shared: int
    #: True when the setup named the slave face (``Bond.slave``, M20.27); False when the
    #: finer-side rule picked it.
    chosen: bool = False
    #: The face the finer-side rule names for the pair (``finer_side``), whichever follows.
    finer: int | None = None
    #: For a bond whose side the setup chose: the face whose mesh is finer by the rule's own
    #: margin (``finer_mesh``), or None where the two faces are meshed alike and the rule names
    #: its face by area or tag. The coarser face followed only where this is the master.
    finer_by_mesh: int | None = None


def detection_tolerance(spec: SimulationSpec) -> float:
    """The setup's detection tolerance in metres (BondDetection, M20.13a), or 0 for a setup
    without one (a run made before M20.13a, a test's spec), whose nodes are tied within a tenth
    of the master element's edge only, exactly as before."""
    found = spec.bond_detection
    if found is None:
        return 0.0
    try:
        tolerance = to_si(found.tolerance.value, found.tolerance.unit, "length")
    except UnitError as error:
        raise DeckError(f"The bonds' detection tolerance: {error}") from None
    if not math.isfinite(tolerance) or tolerance <= 0:
        raise DeckError("The bonds' detection tolerance must be greater than zero.")
    return tolerance


def tied_bonds(spec: SimulationSpec) -> list[Bond]:
    """The bonds the deck ties: every bond of the spec that the user has not removed. A spec
    without a bond list has none; the API writes the list into every run's spec."""
    return [b for b in spec.bonds or [] if b.status != "removed"]


def chosen_slave(bond: Bond) -> int | None:
    """The face the setup names as the bond's slave (``Bond.slave``: the user swapped the pair's
    sides, M20.27), or None for a bond that leaves it to the finer-side rule, as every bond
    saved before M20.27 does. DeckError when it is neither of the bond's faces."""
    if bond.slave is None:
        return None
    if bond.slave not in bond.faces:
        raise DeckError(
            f"The bond between faces {bond.faces[0]} and {bond.faces[1]} names face {bond.slave} "
            "as the face that follows, which is neither of its faces. Swap the bond's sides "
            "again under Connections."
        )
    return bond.slave


def chosen_slaves(bonds: Sequence[Bond]) -> dict[int, Bond]:
    """Each face the setup names as a slave, with its bond. DeckError when one face is named
    by two bonds (SPEC 7.1 UX item 3: a face used as slave twice is an error): a node can follow
    one face only, so where the two other faces meet the second bond would tie nothing. The
    API's pre-run check refuses such a setup before a job; this is the deck's own refusal. A
    face the finer-side rule makes follow twice is not refused: the rule is the mesh's, the
    second bond leaves the nodes the first tied (``Tie.shared``) and the run reports it."""
    out: dict[int, Bond] = {}
    for bond in bonds:
        slave = chosen_slave(bond)
        if slave is None:
            continue
        first = out.get(slave)
        if first is not None:
            raise DeckError(
                f"Face {slave} is set to follow the other face in two bonds (faces "
                f"{first.faces[0]} and {first.faces[1]}, and faces {bond.faces[0]} and "
                f"{bond.faces[1]}). A face may follow one face only: under Connections, swap "
                "the sides of one of the two bonds, set it back to automatic, or remove it."
            )
        out[slave] = bond
    return out


def _body_of_face(mesh: VolumeMesh, tag: int) -> int:
    ranges = sorted((first, first + count, body) for body, (first, count) in mesh.bodies.items())
    bodies = set()
    for element, _ in mesh.faces[tag]:
        for first, end, body in ranges:
            if first <= element < end:
                bodies.add(body)
                break
    if len(bodies) != 1:
        raise DeckError(
            f"Face {tag} of a bond does not belong to exactly one body of the mesh. Mesh the "
            "simulation again."
        )
    return bodies.pop()


@dataclass(frozen=True)
class _Patch:
    """An element face: its nodes and positions. A tetrahedron's face is a triangle: corners,
    then mid-edge nodes for order 2. A hexahedron's is an 8-node quadrilateral (M20.6a): four
    corners going round it, then the mid-edge nodes between corners 1-2, 2-3, 3-4 and 4-1
    (deck/faces.py)."""

    nodes: tuple[int, ...]
    points: tuple[Vector, ...]
    quadrilateral: bool = False

    @property
    def longest(self) -> float:
        if self.quadrilateral:
            a, b, c, d = self.points[:4]
            return max(math.dist(a, b), math.dist(b, c), math.dist(c, d), math.dist(d, a))
        a, b, c = self.points[:3]
        return max(math.dist(a, b), math.dist(b, c), math.dist(c, a))


def _patches(mesh: VolumeMesh, tag: int, cells: Cells | None = None) -> list[_Patch]:
    cells = cells or Cells(mesh)
    p = mesh.positions
    out = []
    for element, local in mesh.faces[tag]:
        quadrilateral = cells.mapping(element).quadrilateral
        if quadrilateral:
            ids = tuple(quad_nodes(cells, element, local))
        else:
            start = cells.start(element)
            ids = tuple(mesh.elements[start + k] for k in _triangle_nodes(mesh.order, local))
        out.append(
            _Patch(ids, tuple((p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in ids), quadrilateral)
        )
    return out


def _clamp(l1: float, l2: float) -> tuple[float, float]:
    """The nearest point of the reference triangle l1, l2 >= 0, l1 + l2 <= 1 (in l1, l2)."""
    l1, l2 = max(l1, 0.0), max(l2, 0.0)
    excess = l1 + l2 - 1.0
    if excess > 0.0:
        l1, l2 = l1 - excess / 2, l2 - excess / 2
        if l1 < 0.0:
            l1, l2 = 0.0, 1.0
        elif l2 < 0.0:
            l1, l2 = 1.0, 0.0
    return l1, l2


def _clamp_square(xi: float, eta: float) -> tuple[float, float]:
    """The nearest point of the reference square -1 <= xi, eta <= 1 (in xi, eta)."""
    return min(max(xi, -1.0), 1.0), min(max(eta, -1.0), 1.0)


def _shape(
    order: int, patch: _Patch, l1: float, l2: float
) -> tuple[list[float], list[tuple[float, float]]]:
    """Shape functions of the element face's nodes at (l1, l2) and their derivatives: the
    triangle's at its area coordinates, or the 8-node quadrilateral's at (xi, eta) = (l1, l2)."""
    if patch.quadrilateral:
        return quad_shape(l1, l2)
    return _triangle_shape(order, l1, l2)


def _point(order: int, patch: _Patch, l1: float, l2: float) -> tuple[Vector, Vector, Vector]:
    """Position on the element face at (l1, l2) and its derivatives along l1 and l2."""
    n, d = _shape(order, patch, l1, l2)
    x = [sum(n[k] * patch.points[k][i] for k in range(len(n))) for i in range(3)]
    t1 = [sum(d[k][0] * patch.points[k][i] for k in range(len(n))) for i in range(3)]
    t2 = [sum(d[k][1] * patch.points[k][i] for k in range(len(n))) for i in range(3)]
    return (x[0], x[1], x[2]), (t1[0], t1[1], t1[2]), (t2[0], t2[1], t2[2])


def closest_point(order: int, patch: _Patch, q: Vector) -> tuple[float, float, float]:
    """(l1, l2, distance) of the point of the element face closest to ``q``: area coordinates
    on a triangle, (xi, eta) on a quadrilateral.

    Gauss-Newton on the face's own shape (exact in one step for a flat triangle or a flat
    parallelogram), each step kept inside the triangle or the square, started from the
    triangle's centroid or the square's centre. A quadrilateral face is always quadratic
    (hexahedra are 20-node elements), so it takes the steps of a curved face."""
    quadrilateral = patch.quadrilateral
    l1, l2 = (0.0, 0.0) if quadrilateral else (1 / 3, 1 / 3)
    clamp = _clamp_square if quadrilateral else _clamp
    steps = 2 if order == 1 and not quadrilateral else _STEPS
    for _ in range(steps):
        x, t1, t2 = _point(order, patch, l1, l2)
        r = [q[i] - x[i] for i in range(3)]
        a11, a12, a22 = dot(t1, t1), dot(t1, t2), dot(t2, t2)
        b1, b2 = dot(t1, r), dot(t2, r)
        det = a11 * a22 - a12 * a12
        if det <= 0.0:
            break
        d1 = (a22 * b1 - a12 * b2) / det
        d2 = (a11 * b2 - a12 * b1) / det
        n1, n2 = clamp(l1 + d1, l2 + d2)
        if n1 == l1 and n2 == l2:
            break
        l1, l2 = n1, n2
    x, _, _ = _point(order, patch, l1, l2)
    return l1, l2, math.dist(x, q)


class _Grid:
    """Element faces binned by their boxes, grown by the tie tolerance (``reach`` where that is
    more: the detection tolerance), on a uniform grid."""

    def __init__(self, patches: Sequence[_Patch], reach: float = 0.0) -> None:
        self.patches = patches
        # A cell at least as wide as the reach, so a face's grown box spans at most three cells
        # each way whatever the tolerance (a reach of many cells binned each face into millions
        # of them and hung the generator: second read of M20.13a).
        self.cell = max(max(p.longest for p in patches), reach)
        self.bins: dict[tuple[int, int, int], list[int]] = {}
        for k, patch in enumerate(patches):
            grow = max(TIE_TOLERANCE * patch.longest, reach)
            lo = [min(x[i] for x in patch.points) - grow for i in range(3)]
            hi = [max(x[i] for x in patch.points) + grow for i in range(3)]
            a, b = self._key(lo), self._key(hi)
            for i in range(a[0], b[0] + 1):
                for j in range(a[1], b[1] + 1):
                    for m in range(a[2], b[2] + 1):
                        self.bins.setdefault((i, j, m), []).append(k)

    def _key(self, x: Sequence[float]) -> tuple[int, int, int]:
        return (
            math.floor(x[0] / self.cell),
            math.floor(x[1] / self.cell),
            math.floor(x[2] / self.cell),
        )

    def near(self, q: Vector) -> list[int]:
        return self.bins.get(self._key(q), [])


def finer_side(mesh: VolumeMesh, a: int, b: int) -> int:
    """The face of a bond whose nodes follow the other: the finer side the mesh file lists for
    the pair in its table of interfaces (version 3, ADR-212), where the mesher measured it with
    ``finer_face``; for a pair the table does not list (a version 1 or 2 file, which holds
    tetrahedra only, or a pair the mesher was not given) the same rule measured here."""
    pair = (min(a, b), max(a, b))
    for interface in mesh.interfaces:
        if interface.faces == pair:
            return interface.finer
    return finer_face(mesh, a, b)


def _slave_and_master(
    mesh: VolumeMesh, bond: Bond, cells: Cells | None = None
) -> tuple[int, int, list[_Patch], list[_Patch]]:
    """The bond's slave face and master face with their element faces. The slave is the face
    the setup names (``chosen_slave``, M20.27), else the face with the finer mesh (the smaller
    mean element face); when the two are within a quarter of each other, the face with the
    smaller area, then the larger tag (``finer_side``). Either face may be a tetrahedral body's
    triangles or a hexahedral body's quadrilaterals (M20.6a)."""
    cells = cells or Cells(mesh)
    a, b = bond.faces
    pa, pb = _patches(mesh, a, cells), _patches(mesh, b, cells)
    slave = chosen_slave(bond)
    if slave is None:
        slave = finer_side(mesh, a, b)
    return (a, b, pa, pb) if slave == a else (b, a, pb, pa)


def ties(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    frames: dict[int, Frame],
    *,
    temperature: set[int] | None = None,
) -> list[Tie]:
    """The ties of every bond not removed, in spec order. ``frames`` holds each held node's
    deck directions (deck.constraints.node_frames). With ``temperature``, the nodes fixed
    temperatures hold, the ties are of the temperature instead (M5.6) and ``frames`` is not
    used. A slave node is tied within a tenth of its master element face's edge, or within the
    setup's detection tolerance where that is more (M20.13a). The slave of a bond is the face the
    setup names, else the finer side (M20.27). DeckError when a bond does not fit the mesh, or
    when the setup names one face as the slave of two bonds."""
    reach = detection_tolerance(spec)
    chosen_slaves(tied_bonds(spec))
    out: list[Tie] = []
    dependent: set[int] = set()
    masters: set[int] = set()
    p = mesh.positions
    cells = Cells(mesh)
    sharing: set[frozenset[int]] | None = None
    for bond in tied_bonds(spec):
        unknown = [f for f in bond.faces if not mesh.faces.get(f)]
        if unknown:
            raise DeckError(
                f"The bond between faces {bond.faces[0]} and {bond.faces[1]} uses faces "
                f"{unknown}, which the mesh does not have. Mesh the simulation again."
            )
        slave, master, slave_patches, master_patches = _slave_and_master(mesh, bond, cells)
        slave_body, master_body = _body_of_face(mesh, slave), _body_of_face(mesh, master)
        if slave_body == master_body:
            raise DeckError(
                f"The bond between faces {bond.faces[0]} and {bond.faces[1]} joins body "
                f"{slave_body} to itself. Bonds join different bodies; mesh the simulation "
                "again."
            )
        if sharing is None:
            sharing = sharing_bodies(mesh, cells)
        if frozenset((slave_body, master_body)) in sharing:
            raise DeckError(
                f"The bond between faces {bond.faces[0]} and {bond.faces[1]} joins bodies "
                f"{min(slave_body, master_body)} and {max(slave_body, master_body)}, which share "
                "faces and nodes in the mesh (share topology): no bond is written between bodies "
                "of one group. Remove the bond under Bonds, or mesh the simulation again."
            )
        grid = _Grid(master_patches, reach)
        nodes = sorted({n for patch in slave_patches for n in patch.nodes})
        equations: list[Equation] = []
        tied = held = off = shared = 0
        for s in nodes:
            frame = frames.get(s, FREE)
            if temperature is not None:
                free = [] if s in temperature else [TEMPERATURE]
            else:
                free = [j for j in range(3) if j not in frame.held]
            if not free:
                held += 1
                continue
            if s in dependent or s in masters:
                shared += 1
                continue
            q = (p[3 * s], p[3 * s + 1], p[3 * s + 2])
            best: tuple[float, int, float, float] | None = None
            for k in grid.near(q):
                l1, l2, distance = closest_point(mesh.order, master_patches[k], q)
                if best is None or (distance, k) < (best[0], best[1]):
                    best = (distance, k, l1, l2)
            limit = max(TIE_TOLERANCE * master_patches[best[1]].longest, reach) if best else 0
            if best is None or best[0] > limit:
                off += 1
                continue
            _, k, l1, l2 = best
            patch = master_patches[k]
            if any(n in dependent for n in patch.nodes):
                shared += 1
                continue
            shape, _ = _shape(mesh.order, patch, l1, l2)
            if temperature is not None:
                terms = [Term(s, TEMPERATURE, 1.0)]
                terms.extend(
                    Term(n, TEMPERATURE, -weight)
                    for n, weight in zip(patch.nodes, shape, strict=True)
                    if abs(weight) > ROUNDING
                )
                equations.append(tuple(terms))
            else:
                for j in free:
                    e = frame.axes[j]
                    terms = [Term(s, j, 1.0)]
                    for n, weight in zip(patch.nodes, shape, strict=True):
                        axes = frames.get(n, FREE).axes
                        for m in range(3):
                            c = -weight * dot(e, axes[m])
                            if abs(c) > ROUNDING:
                                terms.append(Term(n, m, c))
                    equations.append(tuple(terms))
            tied += 1
            dependent.add(s)
            masters.update(patch.nodes)
        chosen = chosen_slave(bond) is not None
        out.append(
            Tie(
                (bond.faces[0], bond.faces[1]),
                slave,
                master,
                slave_body,
                master_body,
                len(nodes),
                tuple(equations),
                tied,
                held,
                off,
                shared,
                chosen,
                finer_side(mesh, bond.faces[0], bond.faces[1]),
                finer_mesh(mesh, bond.faces[0], bond.faces[1]) if chosen else None,
            )
        )
    return out


def tie_forces(
    ties_: Sequence[Tie], frames: dict[int, Frame], residual: dict[int, Vector]
) -> dict[int, Vector]:
    """The force each node receives through the ties, from the solver's ``residual`` at every
    tied slave node (its nodal force less the load applied there, global axes).

    CalculiX eliminates each equation's dependent direction and passes the force there, lambda,
    to the other terms' directions, each times minus its coefficient; its printed nodal force
    leaves this out. Added to a held master node's printed force, it gives the node's true
    reaction (ADR-060)."""
    out: dict[int, list[float]] = {}
    for tie in ties_:
        for equation in tie.equations:
            first = equation[0]
            r = residual[first.node]
            lam = dot(r, frames.get(first.node, FREE).axes[first.direction]) / first.coefficient
            for term in equation[1:]:
                axis = frames.get(term.node, FREE).axes[term.direction]
                f = out.setdefault(term.node, [0.0, 0.0, 0.0])
                for i in range(3):
                    f[i] -= term.coefficient * lam * axis[i]
    return {n: (f[0], f[1], f[2]) for n, f in sorted(out.items())}


def tie_heat(ties_: Sequence[Tie], residual: dict[int, float]) -> dict[int, float]:
    """The heat (W) each node receives through temperature ties, from the solver's
    ``residual`` at every tied slave node (its nodal heat flow less the heat loads apply
    there): as tie_forces, for the one degree of freedom of the temperature (M5.6)."""
    out: dict[int, float] = {}
    for tie in ties_:
        for equation in tie.equations:
            first = equation[0]
            lam = residual[first.node] / first.coefficient
            for term in equation[1:]:
                out[term.node] = out.get(term.node, 0.0) - term.coefficient * lam
    return dict(sorted(out.items()))


def sharing_bodies(mesh: VolumeMesh, cells: Cells | None = None) -> set[frozenset[int]]:
    """The pairs of bodies whose elements use a node in common: the bodies of a share-topology
    group, meshed with common nodes on the faces they share (M20.6b, SPEC 3.3, 7.1)."""
    cells = cells or Cells(mesh)
    owners: dict[int, set[int]] = {}
    for tag in sorted(mesh.bodies):
        for node in cells.body_nodes(tag):
            owners.setdefault(node, set()).add(tag)
    # Every pair at a node, not only the first body's: three bodies meet at a node on an edge.
    return {
        frozenset((a, b)) for at in owners.values() if len(at) > 1 for a in at for b in at if a < b
    }


def body_groups(mesh: VolumeMesh, ties_: Sequence[Tie]) -> list[list[int]]:
    """The bodies (tags) joined into one piece, each group sorted, groups in order of their
    smallest tag (M4.4). The ties join bodies: a bond joins its two bodies only when at least
    one of its nodes is tied by an equation, so one whose slave nodes are all held by supports
    joins nothing. Bodies that share nodes are joined too; Gmsh meshes the bodies of an assembly
    apart (ADR-058), but a mesh may share them."""
    parent = {tag: tag for tag in mesh.bodies}

    def root(tag: int) -> int:
        while parent[tag] != tag:
            parent[tag] = parent[parent[tag]]
            tag = parent[tag]
        return tag

    def join(a: int, b: int) -> None:
        a, b = root(a), root(b)
        if a != b:
            parent[max(a, b)] = min(a, b)

    cells = Cells(mesh)
    owner: dict[int, int] = {}
    for tag in mesh.bodies:
        for node in cells.body_nodes(tag):
            if owner.setdefault(node, tag) != tag:
                join(owner[node], tag)
    for tie in ties_:
        if tie.equations:
            join(tie.slave_body, tie.master_body)
    groups: dict[int, list[int]] = {}
    for tag in sorted(mesh.bodies):
        groups.setdefault(root(tag), []).append(tag)
    return sorted(groups.values())
