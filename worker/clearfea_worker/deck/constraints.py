# SPDX-License-Identifier: AGPL-3.0-or-later
"""Supports as constraints on nodes (M2.2). Physics-critical.

Every support says, at each node of its faces, that the displacement u along some unit
direction d has a given value: a fixed support u·x = u·y = u·z = 0, a prescribed
displacement u·axis = value for each component that is not free, a frictionless support
u·n = 0 with n the face's normal, a cylindrical support (M21.2, ADR-291) u·d = 0 along each
of the radial, tangential and axial directions it fixes, at that node of its face's cylinder.
A node on the faces of several supports collects all of
their constraints. This module turns each node's constraints into the directions it is held
in and the displacement along each (a Hold), refuses supports that disagree, finds rigid-body
motions the supports leave free, and shares a node's reaction force between the supports
holding it. The deck generator writes the Holds; the result reader uses the sharing.
"""

import math
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass

from ..meshing.volume import VolumeMesh
from ..spec.simulation_schema import (
    CylindricalSupport,
    ElasticSupport,
    FixedSupport,
    FrictionlessSupport,
    PrescribedDisplacement,
    SimulationSpec,
    SymmetrySupport,
)
from .common import DeckError
from .coordinates import item_axes
from .elements import Cells
from .linalg import Vector, cross, dot, norm, solve, symmetric_eigen
from .loads import Spring, face_normal, fixed_support_nodes, prescribed_components, support_nodes
from .loads.cylindrical import Cylinder, check_held_directions, face_cylinder

AXES: tuple[Vector, Vector, Vector] = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))

#: A constraint direction counts as new at a node when it differs from the span of the ones
#: before it by more than this (a sine of about 1e-6 rad).
INDEPENDENT = 1e-6
#: Constraints at one node agree when they are met to this fraction of the largest value.
AGREE = 1e-6
#: The supports hold the part when every rigid-body motion is resisted: the smallest
#: eigenvalue of the normalised 6x6 matrix below is at least this fraction of the largest.
RIGID = 1e-10


@dataclass(frozen=True)
class Constraint:
    """u·direction = value at a node, from spec.supports[support]; value in metres."""

    support: int
    direction: Vector
    value: float


@dataclass(frozen=True)
class Hold:
    """The orthonormal directions a node is held in and its displacement along each."""

    basis: tuple[Vector, ...]
    values: tuple[float, ...]
    #: Every constraint at the node lies along a global axis.
    on_axes: bool

    def displacement(self) -> Vector:
        u = [0.0, 0.0, 0.0]
        for q, v in zip(self.basis, self.values, strict=True):
            for i in range(3):
                u[i] += v * q[i]
        return (u[0], u[1], u[2])


@dataclass(frozen=True)
class Frame:
    """The directions 1 to 3 of a node's degrees of freedom in the deck (global unit vectors)
    and which of them supports hold (0-based). A held node off the global axes gets its own
    directions through a *TRANSFORM (``transformed``); every other node uses x, y and z."""

    axes: tuple[Vector, Vector, Vector]
    held: frozenset[int]
    transformed: bool


#: The frame of a node no support holds.
FREE = Frame(AXES, frozenset(), False)


def perpendicular(a: Vector) -> Vector:
    """A unit vector at right angles to unit vector ``a``, the same for the same ``a``."""
    axis = min(range(3), key=lambda i: (abs(a[i]), i))
    e = AXES[axis]
    d = sum(a[i] * e[i] for i in range(3))
    v = [e[i] - d * a[i] for i in range(3)]
    length = sum(x * x for x in v) ** 0.5
    return (v[0] / length, v[1] / length, v[2] / length)


def hold_frame(h: "Hold") -> Frame:
    """How the deck writes ``h``: in global axes when every constraint lies along an axis or
    the node is held in all three directions, otherwise in the node's own directions (a
    *TRANSFORM, TYPE=R through its first held direction and a second one at right angles,
    the third their cross product), holding the first len(basis) of them."""
    if h.on_axes or len(h.basis) == 3:
        held = {0, 1, 2}
        if len(h.basis) < 3:
            held = {max(range(3), key=lambda i: abs(q[i])) for q in h.basis}
        return Frame(AXES, frozenset(held), False)
    a = h.basis[0]
    b = h.basis[1] if len(h.basis) == 2 else perpendicular(a)
    return Frame((a, b, cross(a, b)), frozenset(range(len(h.basis))), True)


def node_frames(held: dict[int, "Hold"]) -> dict[int, Frame]:
    """The Frame of every held node; nodes left out are FREE."""
    return {n: hold_frame(h) for n, h in held.items()}


def support_kind(
    support: FixedSupport
    | PrescribedDisplacement
    | FrictionlessSupport
    | SymmetrySupport
    | ElasticSupport
    | CylindricalSupport,
) -> str:
    """The support's type as the deck comments and messages name it."""
    return {
        "fixed": "Fixed support",
        "displacement": "Prescribed displacement",
        "frictionless": "Frictionless support",
        "elastic": "Elastic support",
        "cylindrical": "Cylindrical support",
        "symmetry": "Symmetry",
    }[support.type]


def node_constraints(
    spec: SimulationSpec, mesh: VolumeMesh, axes: Mapping[int, Cylinder] | None = None
) -> dict[int, list[Constraint]]:
    """The constraints at every supported node (0-based), in spec order. Faces and edges must
    exist. ``axes`` is cylinders(spec, mesh) where the caller has it, so that a face's cylinder
    is fitted once a job; None fits each.

    Elastic supports hold nothing; their springs are separate elements (loads/elastic.py)."""
    out: dict[int, list[Constraint]] = {}

    def add(nodes: Sequence[int], constraint: Constraint) -> None:
        for n in nodes:
            out.setdefault(n, []).append(constraint)

    for k, support in enumerate(spec.supports):
        if isinstance(support, FixedSupport):
            nodes = support_nodes(mesh, support)
            for axis in AXES:
                add(nodes, Constraint(k, axis, 0.0))
        elif isinstance(support, PrescribedDisplacement):
            nodes = support_nodes(mesh, support)
            # The components are along the support's coordinate system's axes (M16.1).
            axes = item_axes(spec, support)
            for axis, value in prescribed_components(support):
                add(nodes, Constraint(k, axes[axis], value))
        elif isinstance(support, (FrictionlessSupport, SymmetrySupport)):
            # A plane of symmetry is held exactly as a frictionless support (M21.9, ADR-312).
            what = f'{support_kind(support)} "{support.name}"'
            for tag in support.faces:
                normal = face_normal(mesh, tag, what)
                add(fixed_support_nodes(mesh, [tag]), Constraint(k, normal, 0.0))
        elif isinstance(support, CylindricalSupport):
            held = check_held_directions(support)
            what = f'Cylindrical support "{support.name}"'
            for tag in support.faces:
                cylinder = axes[tag] if axes is not None else face_cylinder(mesh, tag, what)
                for n in fixed_support_nodes(mesh, [tag]):
                    directions = cylinder.directions(_position(mesh, n))
                    for j in held:
                        out.setdefault(n, []).append(Constraint(k, directions[j], 0.0))
    return dict(sorted(out.items()))


def frictionless_normals(spec: SimulationSpec, mesh: VolumeMesh) -> dict[int, Vector]:
    """Face tag -> unit normal of every face of a frictionless support or a plane of symmetry
    (M21.9, ADR-312), for the deck comments."""
    normals = {}
    for support in spec.supports:
        if isinstance(support, (FrictionlessSupport, SymmetrySupport)):
            what = f'{support_kind(support)} "{support.name}"'
            for tag in support.faces:
                normals[tag] = face_normal(mesh, tag, what)
    return normals


def cylinders(spec: SimulationSpec, mesh: VolumeMesh) -> dict[int, Cylinder]:
    """Face tag -> cylinder of every face of a cylindrical support (ADR-291), fitted once for
    the constraints, the rigid-body check, the deck comments and the reactions. DeckError, as
    node_constraints gives, for a support that holds nothing or a face with no cylinder."""
    out = {}
    for support in spec.supports:
        if isinstance(support, CylindricalSupport):
            check_held_directions(support)
            what = f'Cylindrical support "{support.name}"'
            for tag in support.faces:
                out[tag] = face_cylinder(mesh, tag, what)
    return out


def _basis(directions: Sequence[Vector]) -> list[Vector]:
    """An orthonormal basis of the span of ``directions``, by Gram-Schmidt in their order."""
    basis: list[Vector] = []
    for d in directions:
        v = list(d)
        for q in basis:
            p = dot(v, q)
            v = [v[i] - p * q[i] for i in range(3)]
        length = norm(v)
        if length > INDEPENDENT:
            basis.append((v[0] / length, v[1] / length, v[2] / length))
    return basis


def _position(mesh: VolumeMesh, node: int) -> Vector:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def hold(
    spec: SimulationSpec, mesh: VolumeMesh, node: int, constraints: Sequence[Constraint]
) -> Hold:
    """What ``constraints`` at ``node`` hold; DeckError when they ask for different motions."""
    basis = _basis([c.direction for c in constraints])
    rows = [[dot(c.direction, q) for q in basis] for c in constraints]
    rhs = [c.value for c in constraints]
    r = len(basis)
    normal = [[sum(row[i] * row[j] for row in rows) for j in range(r)] for i in range(r)]
    values = solve(
        normal, [sum(row[i] * b for row, b in zip(rows, rhs, strict=True)) for i in range(r)]
    )
    scale = max(abs(b) for b in rhs)
    miss = max(abs(dot(row, values) - b) for row, b in zip(rows, rhs, strict=True))
    if miss > AGREE * scale:
        names = []
        for c in constraints:
            support = spec.supports[c.support]
            label = f'{support_kind(support).lower()} "{support.name}"'
            if label not in names:
                names.append(label)
        x, y, z = _position(mesh, node)
        raise DeckError(
            f"The {' and the '.join(names)} meet at the node at ({x:.6g}, {y:.6g}, {z:.6g}) m "
            "and ask it to move in different ways. Change them so that they agree where "
            "their faces touch."
        )
    on_axes = all(sorted(abs(x) for x in c.direction) == [0.0, 0.0, 1.0] for c in constraints)
    return Hold(tuple(basis), tuple(values), on_axes)


def holds(
    spec: SimulationSpec, mesh: VolumeMesh, axes: Mapping[int, Cylinder] | None = None
) -> dict[int, Hold]:
    """The Hold of every supported node (0-based), in node order (``axes`` as for
    node_constraints)."""
    return {n: hold(spec, mesh, n, cs) for n, cs in node_constraints(spec, mesh, axes).items()}


_MOTIONS = (
    "slide along x",
    "slide along y",
    "slide along z",
    "turn about the x axis",
    "turn about the y axis",
    "turn about the z axis",
)


def _free_space(
    mesh: VolumeMesh,
    held: dict[int, Hold],
    springs: Sequence[Spring],
    nodes: Collection[int] | None,
) -> tuple[list[list[float]], list[float], float]:
    """The free_motions of the part as a basis of the free space in (t, R·w), with the centre c
    and the radius R they are measured by (see free_motions)."""
    p = mesh.positions
    if nodes is None:
        lo = [min(p[i::3]) for i in range(3)]
        hi = [max(p[i::3]) for i in range(3)]
    else:
        lo = [min(p[3 * n + i] for n in nodes) for i in range(3)]
        hi = [max(p[3 * n + i] for n in nodes) for i in range(3)]
    centre = [(lo[i] + hi[i]) / 2 for i in range(3)]
    radius = norm([hi[i] - lo[i] for i in range(3)]) / 2 or 1.0
    matrix = [[0.0] * 6 for _ in range(6)]
    rows = [(node, q) for node, h in held.items() for q in h.basis]
    rows.extend((s.node, s.direction) for s in springs)
    if nodes is not None:
        rows = [(node, q) for node, q in rows if node in nodes]
    for node, q in rows:
        x = _position(mesh, node)
        arm = [(x[i] - centre[i]) / radius for i in range(3)]
        row = (*q, *cross(arm, q))
        for i in range(6):
            for j in range(6):
                matrix[i][j] += row[i] * row[j]
    values, vectors = symmetric_eigen(matrix)
    largest = values[-1]
    if largest <= 0.0:
        return [[1.0 if i == k else 0.0 for i in range(6)] for k in range(6)], centre, radius
    free = [v for value, v in zip(values, vectors, strict=True) if value < RIGID * largest]
    return free, centre, radius


def free_motions(
    mesh: VolumeMesh,
    held: dict[int, Hold],
    springs: Sequence[Spring] = (),
    nodes: Collection[int] | None = None,
    axes: Mapping[int, Cylinder] | None = None,
) -> list[str]:
    """Rigid-body motions of the part that no support resists, in words; empty when held.

    A rigid-body motion u(p) = t + w × (p - c) is resisted at a node held along q when
    q·u = t·q + w·((p - c) × q) is not zero. Summing the outer products of the rows
    (q, (p - c) × q / R) over every held direction gives a 6x6 matrix whose eigenvectors with
    a (relative) zero eigenvalue are the free motions. c is the centre of the bounding box of
    the nodes and R half its diagonal, so the translation and rotation parts are comparable. A
    grounded spring of an elastic support resists motion along its direction like a hold.
    ``nodes`` limits the check to the nodes of some bodies (one group of bonded bodies, M4.4);
    None looks at the whole mesh. ``axes`` are the cylinders of cylindrical supports' faces (face
    tag -> cylinder): a free motion that is no basic one but a slide along or a turn about one
    of them is named so (M21.2, ADR-291), since such a support alone leaves exactly those free.
    """
    free, centre, radius = _free_space(mesh, held, springs, nodes)
    if len(free) == 6:
        return list(_MOTIONS)
    if not free:
        return []
    # Name each of the six basic motions that lies (almost) wholly in the free space, then each
    # slide along and turn about a cylinder's axis that does and is not a sum of those named.
    candidates: list[tuple[str, list[float]]] = [
        (name, [1.0 if i == k else 0.0 for i in range(6)]) for k, name in enumerate(_MOTIONS)
    ]
    for tag, cylinder in sorted((axes or {}).items()):
        if nodes is not None and not any(n in nodes for n in fixed_support_nodes(mesh, [tag])):
            continue
        a = cylinder.axis
        # u(x) = a × (x - point) = a × (c - point) + a × (x - c): t = a × (c - point), w = a,
        # in the coordinates (t, R·w) of the rows above.
        t = cross(a, [centre[i] - cylinder.point[i] for i in range(3)])
        turn = [*t, *(radius * a[i] for i in range(3))]
        length = norm(turn[:3]) ** 2 + norm(turn[3:]) ** 2
        candidates.append((f"slide along the axis of face {tag}", [*a, 0.0, 0.0, 0.0]))
        candidates.append(
            (f"turn about the axis of face {tag}", [x / math.sqrt(length) for x in turn])
        )
    named: list[str] = []
    spanned: list[list[float]] = []
    for name, g in candidates:
        if math.sqrt(sum(sum(v[i] * g[i] for i in range(6)) ** 2 for v in free)) <= 1 - 1e-6:
            continue
        rest = list(g)
        for q in spanned:
            c = sum(rest[i] * q[i] for i in range(6))
            rest = [rest[i] - c * q[i] for i in range(6)]
        size = math.sqrt(sum(x * x for x in rest))
        if size > 1e-3:
            named.append(name)
            spanned.append([x / size for x in rest])
    if len(named) < len(free):
        others = len(free) - len(named)
        named.append(f"move in {others} other way{'s' if others > 1 else ''}")
    return named


def _listed(words: Sequence[str]) -> str:
    """ "a", "a and b", "a, b and c"."""
    return ", ".join(words[:-1]) + (" and " if len(words) > 1 else "") + words[-1]


def body_nodes(mesh: VolumeMesh, bodies: Collection[int]) -> set[int]:
    """The nodes of the elements of ``bodies`` (tags)."""
    cells = Cells(mesh)
    out: set[int] = set()
    for tag in bodies:
        out.update(cells.body_nodes(tag))
    return out


def check_held(
    mesh: VolumeMesh,
    held: dict[int, Hold],
    springs: Sequence[Spring] = (),
    groups: Sequence[Sequence[int]] | None = None,
    axes: Mapping[int, Cylinder] | None = None,
) -> None:
    """DeckError when the supports leave the part free to move as a rigid body.

    ``groups`` lists the bodies (tags) that bonds join into one piece (M4.4, deck.loads.tie
    .body_groups). Bodies of an assembly are meshed apart and share no nodes (ADR-058), so
    with more than one group each must be held on its own: supports that hold one body say
    nothing about a body no bond joins to it. None, or one group, checks the whole model.
    ``axes`` name the motions about cylinders' axes (free_motions).
    """
    if groups is None or len(groups) < 2:
        motions = free_motions(mesh, held, springs, axes=axes)
        if motions:
            cylindrical = (
                ", and a cylindrical support only in the directions it fixes: Tangential stops "
                "a turn about its axis, Axial a slide along it"
                if axes
                else ""
            )
            raise DeckError(
                f"The supports do not hold the part in place: it can still {_listed(motions)}. "
                "CalculiX would solve this without a warning and give meaningless "
                "displacements. Add supports that stop these motions, for example a fixed "
                "support or frictionless supports on faces facing other directions (an elastic "
                f"support only resists motion along its faces' normals{cylindrical})."
            )
        return
    problems = []
    for group in groups:
        nodes = body_nodes(mesh, group)
        motions = free_motions(mesh, held, springs, nodes, axes)
        if not motions:
            continue
        tags = sorted(group)
        if len(tags) == 1:
            what = f"body {tags[0]}"
        else:
            what = f"bodies {_listed([str(t) for t in tags])} (bonded to each other)"
        if len(motions) == len(_MOTIONS):
            problems.append(
                f"No support holds {what} and no bond joins "
                f"{'it' if len(tags) == 1 else 'them'} to a held body, so "
                f"{'it is' if len(tags) == 1 else 'they are'} free to move."
            )
        else:
            problems.append(
                f"The supports do not hold {what} in place: it can still {_listed(motions)}."
            )
    if problems:
        raise DeckError(
            " ".join(problems)
            + " Bodies are joined only by the bonds listed under Bonds. CalculiX would solve "
            "this without a warning and give meaningless displacements. Add supports on each "
            "free body, or keep a bond that joins it to a held body."
        )


def rigid_body_modes(
    mesh: VolumeMesh,
    held: dict[int, Hold],
    springs: Sequence[Spring] = (),
    groups: Sequence[Sequence[int]] | None = None,
) -> int:
    """How many rigid-body modes a modal analysis of the model has (SPEC 2.2.2; M21.8,
    ADR-310): the motions the supports leave free, counted as check_held finds them, in each
    group of bodies joined into one piece (six for a group nothing holds)."""
    # The dimension of the free space, not the number of motions free_motions names: it names
    # the motions that are no basic one and no cylinder's together ("move in 2 other ways").
    if groups is None or len(groups) < 2:
        return len(_free_space(mesh, held, springs, None)[0])
    return sum(len(_free_space(mesh, held, springs, body_nodes(mesh, g))[0]) for g in groups)


def share_reaction(
    spec: SimulationSpec, constraints: Sequence[Constraint], force: Vector
) -> dict[int, Vector]:
    """A node's reaction force shared between the supports holding it (support index -> force).

    CalculiX's RF at a node is the whole nodal force K·u, which along a direction no support
    holds is the applied load there, not a reaction (a pulled end's corner on a symmetry
    plane). So only the part of the force in the span of the node's constraint directions is
    a reaction. That part is written as a sum of forces along the directions with the smallest
    coefficients (least squares), and each support takes the part along its own directions:
    supports holding different directions (a symmetry plane and an end face) get exactly
    their own components, and where two hold the same direction they share it equally.
    """
    supports = sorted({c.support for c in constraints})
    # Coefficients lambda = D^T (D D^T)^+ f, with D the 3 x m matrix of directions.
    dd = [
        [sum(c.direction[i] * c.direction[j] for c in constraints) for j in range(3)]
        for i in range(3)
    ]
    values, vectors = symmetric_eigen(dd)
    top = values[-1]
    g = [0.0, 0.0, 0.0]  # (D D^T)^+ f
    for value, v in zip(values, vectors, strict=True):
        if value > INDEPENDENT * top:
            p = dot(v, force) / value
            for i in range(3):
                g[i] += p * v[i]
    shares: dict[int, list[float]] = {k: [0.0, 0.0, 0.0] for k in supports}
    for c in constraints:
        coefficient = dot(c.direction, g)
        for i in range(3):
            shares[c.support][i] += coefficient * c.direction[i]
    return {k: (v[0], v[1], v[2]) for k, v in shares.items()}


def support_node_reactions(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    forces: dict[int, Vector],
    axes: Mapping[int, Cylinder] | None = None,
) -> list[dict[int, Vector]]:
    """Each support's reaction at each of its held nodes (0-based node -> newtons), in spec
    order, from the reaction force at each held node (``axes`` as for node_constraints).
    ValueError if a held node has no force."""
    out: list[dict[int, Vector]] = [{} for _ in spec.supports]
    for node, constraints in node_constraints(spec, mesh, axes).items():
        if node not in forces:
            raise ValueError(f"The solver gave no reaction force for node {node + 1}.")
        for k, share in share_reaction(spec, constraints, forces[node]).items():
            out[k][node] = share
    return out


def support_reactions(
    spec: SimulationSpec, mesh: VolumeMesh, forces: dict[int, Vector]
) -> list[Vector]:
    """Total reaction of each support, in spec order, from the reaction force at each held
    node (0-based node -> newtons). ValueError if a held node has no force."""
    totals = []
    for shares in support_node_reactions(spec, mesh, forces):
        t = [sum(f[i] for f in shares.values()) for i in range(3)]
        totals.append((t[0], t[1], t[2]))
    return totals
