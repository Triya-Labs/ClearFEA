# SPDX-License-Identifier: AGPL-3.0-or-later
"""Curved quadratic tetrahedra and SPEC 4.11's curving rule (M20.9a, ADR-232). Physics-critical.

The engine makes quadratic elements by raising the order of the linear mesh, which puts every
mid-side node of the boundary on the CAD, and then gives straight edges to every curved element
Gmsh's scaled Jacobian finds below 0.1, however far that moves a boundary node off the CAD
(`high_order.straighten_invalid`). SPEC 4.11 asks for less and for a limit: an element that would
*fail* the gate only because it is curved gets straight edges again, and a mid-side node on the
boundary moves at most 0.5 percent of its body's diagonal (ADR-283; ADR-232 also held it to a fifth
of its edge, which stopped every element across a fillet, hole or tip smaller than the elements:
such an edge spans more than 87 degrees of its face); the count is reported.

`straighten_failing` is that rule. ClearFEA's mesh child (`mesh_engine.py`) puts it in the place
of the engine's function for the quadratic step of a tetrahedral volume mesh; every other caller
(a swept body's hexahedra, M20.8a) keeps the engine's. An element is straightened when its curved
Jacobian ratio (`quality.py`) is below the gate's fail line, or could not be measured, while its
straight-sided tetrahedron has a positive volume. A shared mid-side node changes its neighbours,
so the elements around every node it moved are measured again, until nothing moves. An element
that needs a boundary node moved farther than the limit keeps its curved edges and fails the gate,
which says so, unless the move the limit allows, each such node moved that far towards its edge's
midpoint, lifts it over the fail line (M20.46, ADR-283): it keeps that move. What it did goes to
``curving.json`` in the job folder, which `mesh_finish.py` puts in the mesh's quality summary.

First of all, a mid-side node of the boundary that raising the order put on the wrong part of its
face, farther than half its edge from the edge's midpoint, is put back halfway between its
corners' parameters (`put_back`, M20.46): on some faces made from splines Gmsh's search for the
closest point fails just off the face and answers a corner of the face's parameters.

Before any element gets straight edges, the mid-side nodes the model does not hold where they are
are bent with the wall (M20.41, ADR-271, `follow_the_wall`). A quadratic tetrahedron in a wall
thinner than its bend fails curved because only its faces on the model are curved: its edges
through the wall stay straight, so a face bulging by about half the wall's thickness turns the
element inside out. Straightening it pulls its boundary mid-side nodes off the faces by that bulge,
a move the limit allows wherever the wall is thinner than 0.5 percent of the diagonal (and, before
ADR-283, a fifth of the edge), and a wall of such elements no longer holds its volume (the thin
tubes and the pilot ducts that ADR-269's check refuses). So each failing element's mid-side nodes
inside the body, and those on a flat face of one body, are first put where the bend of the faces
around them carries an edge of their span. No node the model holds moves, so no body's volume
changes; a patch of moves is kept only if it leaves fewer elements failing and fewer failing or
warned (4.11's never-worse rule, and better than only lifting an element into the warn band, which
straight edges would clear), and what still fails is straightened as before.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from .quality import JACOBIAN_FAIL

#: SPEC 4.11 (ADR-283): a boundary mid-side node moves at most this fraction of its body's
#: diagonal.
DIAGONAL_FRACTION = 0.005
#: A mid-side node off its edge's midpoint by more than this fraction of the edge is curved.
CURVED = 1e-8
#: Rounds of straightening and measuring the neighbours again, at most.
MAX_ROUNDS = 12
#: The file ClearFEA's mesh child writes for `mesh_finish.py`.
RECORD = "curving.json"
#: Bending with the wall (`follow_the_wall`, M20.41). A face is flat when every node of its mesh
#: is within this share of its extent of one plane.
FLAT = 1e-9
#: The faces' bends around a node are one bend when they lie along one line (the faces' normal
#: there) for at least this share of their lengths added up.
ONE_NORMAL = 0.5
#: A mid-side node is put no farther from its edge's midpoint than this share of the edge (the
#: engine's own limit for a mid-side node, ``high_order.MAX_OFFSET``).
FARTHEST = 0.5
#: A corner is read on its curve or face, and a curve or face closes on itself, when the points
#: are within this share of the edge (`put_back`); a failed search is many edges away.
ON_ENTITY = 0.01
#: Gmsh's quadratic tetrahedron and triangle; the mid-side nodes 4 to 9 of a tetrahedron sit on
#: these corner pairs.
TET10, TRIANGLE6 = 11, 9
TET10_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))


def allowed_move(diagonal: np.ndarray) -> np.ndarray:
    """How far a boundary mid-side node in a body of ``diagonal`` may move (SPEC 4.11, ADR-283)."""
    return DIAGONAL_FRACTION * diagonal


def empty_record() -> dict[str, Any]:
    """The record of a mesh in which nothing was curved (a linear mesh, or straight edges)."""
    return {"curved": 0, "straightened": 0, "overLimit": 0, "largestBoundaryMove": 0.0}


def flat_faces(gmsh: Any, lookup: np.ndarray, count: int) -> tuple[np.ndarray, np.ndarray]:
    """The nodes inside a flat face of one body, which may move within the face's plane without
    leaving the model or changing a body's volume: (a point of each node's plane, its normal),
    NaN for every other node. A face between bodies, or of none, keeps its nodes where they are
    (SPEC 4.11: faces between bodies are not moved)."""
    point = np.full((count, 3), np.nan)
    normal = np.full((count, 3), np.nan)
    for _, face in gmsh.model.getEntities(2):
        up, _ = gmsh.model.getAdjacencies(2, face)
        if len(up) != 1:
            continue
        inside, _, _ = gmsh.model.mesh.getNodes(2, face, includeBoundary=False)
        if len(inside) == 0:
            continue
        _, coords, _ = gmsh.model.mesh.getNodes(2, face, includeBoundary=True)
        p = np.asarray(coords, dtype=np.float64).reshape(-1, 3)
        centre = p.mean(axis=0)
        _, spread, axes = np.linalg.svd(p - centre, full_matrices=False)
        if len(spread) < 3 or spread[0] == 0:
            continue
        off = np.abs((p - centre) @ axes[2])
        if off.max() > FLAT * float(np.ptp(p, axis=0).max()):
            continue
        rows = lookup[np.asarray(inside, dtype=np.int64)]
        rows = rows[rows >= 0]
        point[rows] = centre
        normal[rows] = axes[2]
    return point, normal


def bend_of(chord: np.ndarray, bends: np.ndarray, edges: np.ndarray) -> np.ndarray | None:
    """Where the faces' bend carries the mid-side node of an edge ``chord`` (its corners' vector):
    its displacement from the edge's midpoint, or None where the faces around do not bend along
    one normal.

    ``bends`` are the displacements of the mid-side nodes the model holds around it (from their
    edges' midpoints) and ``edges`` their edges' vectors. A face bent with curvature K moves the
    midpoint of an edge d across it by d.K.d / 8 along its normal (the sagitta of a short arc), so
    the faces' K in the plane across their common bend is fitted to theirs and gives this edge's."""
    size = float(np.linalg.norm(bends, axis=1).sum())
    if size == 0.0:
        return None
    # The line the bends lie along: a saddle bends its edges both ways along one normal.
    _, axes = np.linalg.eigh(bends.T @ bends)
    n = axes[:, -1]
    if float(np.abs(bends @ n).sum()) < ONE_NORMAL * size:
        return None
    first = np.cross(n, (1.0, 0.0, 0.0))
    if np.linalg.norm(first) < 0.5:
        first = np.cross(n, (0.0, 1.0, 0.0))
    first /= np.linalg.norm(first)
    second = np.cross(n, first)
    a, b = edges @ first, edges @ second
    terms = np.stack([a * a, 2.0 * a * b, b * b], axis=1) / 8.0
    k, *_ = np.linalg.lstsq(terms, bends @ n, rcond=None)
    a, b = float(chord @ first), float(chord @ second)
    sag = (k[0] * a * a + 2.0 * k[1] * a * b + k[2] * b * b) / 8.0
    if not np.isfinite(sag) or abs(sag) > FARTHEST * float(np.linalg.norm(chord)):
        return None
    return sag * n


def periods(gmsh: Any, dim: int, tag: int, size: float) -> list[float]:
    """For each parameter of a curve or face, the length of its range when the entity closes on
    itself across it (a circle, a face turned about an axis: the two ends of the range are one
    place), else 0."""
    low, high = (
        np.asarray(x, dtype=np.float64) for x in gmsh.model.getParametrizationBounds(dim, tag)
    )
    out = []
    for k in range(dim):
        ends = []
        for end in (low[k], high[k]):
            point = 0.5 * (low + high)
            point[k] = end
            ends.append(np.asarray(gmsh.model.getValue(dim, tag, point.tolist()), dtype=np.float64))
        closed = float(np.linalg.norm(ends[0] - ends[1])) <= ON_ENTITY * size
        out.append(float(high[k] - low[k]) if closed else 0.0)
    return out


def parameters_of(
    gmsh: Any, dim: int, tag: int, node: int, end: np.ndarray, length: float
) -> np.ndarray | None:
    """The parameters on the curve or face ``tag`` of the corner node ``node`` at ``end``, read
    back within `ON_ENTITY` of the edge ``length``: its own, where the mesh keeps them on that
    entity; on a face, the reading onto it of the curve or point the corner lies on; then the
    search for the entity's closest point, which fails on some faces just as it did for the
    mid-side node; None where none reads back."""
    _, own, on_dim, on_tag = gmsh.model.mesh.getNode(int(node))
    tries: list[Callable[[], Any]] = []
    if (on_dim, on_tag) == (dim, tag) and len(own) == dim:
        tries.append(lambda: own)
    elif dim == 2 and on_dim in (0, 1):
        tries.append(lambda: gmsh.model.reparametrizeOnSurface(on_dim, on_tag, own, tag))
    tries.append(lambda: gmsh.model.getParametrization(dim, tag, end.tolist()))
    for attempt in tries:
        try:
            p = np.asarray(attempt(), dtype=np.float64)[:dim]
            back = np.asarray(gmsh.model.getValue(dim, tag, p.tolist()), dtype=np.float64)
        except Exception:  # noqa: BLE001 - this reading is not offered: try the next
            continue
        if len(p) == dim and float(np.linalg.norm(back - end)) <= ON_ENTITY * length:
            return p
    return None


def crossing(
    gmsh: Any, dim: int, tag: int, par: list[np.ndarray], middle: np.ndarray, length: float
) -> tuple[np.ndarray, list[float]] | None:
    """Where an edge whose corners have the parameters ``par`` on the curve or face ``tag``
    crosses it: the point of the entity halfway between them, or halfway across the seam where
    the entity closes on itself if that is nearer the edge's midpoint ``middle`` (point,
    parameters); None where no such point is within half the edge of the midpoint."""
    shifts = [
        [0.0] if period == 0 else [-period, 0.0, period]
        for period in periods(gmsh, dim, tag, length)
    ]
    best = None
    for shift in np.array(np.meshgrid(*shifts, indexing="ij")).reshape(dim, -1).T:
        p = 0.5 * (par[0] + par[1] + shift)
        point = np.asarray(gmsh.model.getValue(dim, tag, p.tolist()), dtype=np.float64)
        distance = float(np.linalg.norm(point - middle))
        if best is None or distance < best[0]:
            best = (distance, point, p.tolist())
    if best is None or best[0] > FARTHEST * length:
        return None
    return best[1], best[2]


def put_back(
    gmsh: Any,
    xyz: np.ndarray,
    ntags: np.ndarray,
    conn: np.ndarray,
    boundary: np.ndarray,
    rows: np.ndarray,
) -> int:
    """Mid-side nodes of the boundary that Gmsh put on the wrong part of their face or curve, put
    back where their edge crosses it (M20.46, ADR-283). Raising the order puts a mid-side node at
    the point of its entity closest to its edge's midpoint; on some faces made from splines that
    search fails for a point just off the face and answers a corner of the face's parameters
    instead, many edges away, and every element on the edge is inside out. No edge of an arc under
    180 degrees has its mid-side node farther than half the edge from its midpoint (`FARTHEST`),
    so the mid-side nodes of the elements ``rows`` that are farther than that are put at the point
    halfway between their corners' parameters (`parameters_of`, `crossing`), where that point is
    within half the edge of the midpoint; any other node is left where it is. A node put back
    stays on the model. Moves nodes in the model and in ``xyz``; returns how many it moved."""
    a = np.array([e[0] for e in TET10_EDGES])
    b = np.array([e[1] for e in TET10_EDGES])
    ends_a, ends_b = xyz[conn[rows][:, a]], xyz[conn[rows][:, b]]
    middle = 0.5 * (ends_a + ends_b)
    length = np.linalg.norm(ends_a - ends_b, axis=2)
    away = np.linalg.norm(xyz[conn[rows, 4:]] - middle, axis=2)
    far = boundary[conn[rows, 4:]] & (away > FARTHEST * length)
    moved = 0
    seen: set[int] = set()
    for k, j in zip(*np.nonzero(far), strict=True):
        node = int(conn[rows[k], 4 + j])
        if node in seen:
            continue
        seen.add(node)
        _, _, dim, tag = gmsh.model.mesh.getNode(int(ntags[node]))
        if dim not in (1, 2):
            continue
        row, edge = conn[rows[k]], float(length[k, j])
        try:
            par = [
                parameters_of(gmsh, int(dim), int(tag), int(ntags[row[c]]), end, edge)
                for c, end in ((a[j], ends_a[k, j]), (b[j], ends_b[k, j]))
            ]
            found = (
                None
                if par[0] is None or par[1] is None
                else crossing(gmsh, int(dim), int(tag), par, middle[k, j], edge)
            )
        except Exception:  # noqa: BLE001 - the entity has no parameters to read: the node stays
            found = None
        if found is None:
            continue
        point, parameters = found
        xyz[node] = point
        gmsh.model.mesh.setNode(int(ntags[node]), point.tolist(), parameters)
        moved += 1
    return moved


def kept_patches(before: np.ndarray, after: np.ndarray, patch: np.ndarray) -> np.ndarray:
    """Which patches of moves to keep, by SPEC 4.11's never-worse rule on the Jacobian ratio:
    those that leave fewer of their elements failing and fewer failing or warned. A patch that
    only brings a failing element under the warn line is put back: straight edges, the rule of
    before, would clear that element within the move limit. ``before``
    and ``after`` are each element's ratio, ``patch`` its patch (0 to the number of patches - 1);
    an element the ratio of which could not be measured counts as failing."""
    from .quality import JACOBIAN_WARN

    groups = int(patch.max()) + 1 if len(patch) else 0

    def below(ratio: np.ndarray, line: float) -> np.ndarray:
        return np.bincount(patch, weights=~(ratio >= line), minlength=groups)

    return (below(after, JACOBIAN_FAIL) < below(before, JACOBIAN_FAIL)) & (
        below(after, JACOBIAN_WARN) < below(before, JACOBIAN_WARN)
    )


def follow_the_wall(
    gmsh: Any,
    xyz: np.ndarray,
    ntags: np.ndarray,
    tags: np.ndarray,
    conn: np.ndarray,
    held: np.ndarray,
    plane: tuple[np.ndarray, np.ndarray],
    failing: np.ndarray,
) -> int:
    """Bends the failing quadratic tetrahedra (rows of ``conn``) with the wall they are in: every
    mid-side node of theirs and of the elements beside them that the model does not hold (``held``
    is False: inside the body, or inside a flat face of one body, ``plane``) is put where the bend
    of the held mid-side nodes around it carries an edge of its span (`bend_of`), within its face's
    plane for one on a flat face. Moves nodes in ``xyz`` and in the model; returns how many of the
    failing elements no longer fail.

    The moves are judged in patches, the elements joined through moved nodes: a patch is kept
    only if it leaves fewer of its elements failing and fewer failing or warned (SPEC 4.11's
    never-worse rule, on the Jacobian ratio, the one measure here a mid-side node changes,
    `kept_patches`); every other patch is put back as it was."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    from .quality import _jacobian_ratio

    count = len(xyz)
    mids = conn[:, 4:]
    a = np.array([e[0] for e in TET10_EDGES])
    b = np.array([e[1] for e in TET10_EDGES])
    # The failing elements and those that share a mid-side node with one.
    near = np.zeros(count, dtype=bool)
    near[mids[failing].ravel()] = True
    region = np.nonzero(near[mids].any(axis=1))[0]
    free = np.zeros(count, dtype=bool)
    free[mids[region].ravel()] = True
    free &= ~held
    # Each free node, its edge's corners and the elements around it, grouped by node.
    users = np.nonzero(free[mids].any(axis=1))[0]
    slot_rows, slot_cols = np.nonzero(free[mids[users]])
    node_of = mids[users][slot_rows, slot_cols]
    if len(node_of) == 0:
        return 0
    order = np.argsort(node_of, kind="stable")
    node_of, row_of, col_of = node_of[order], users[slot_rows][order], slot_cols[order]
    starts = np.flatnonzero(np.r_[True, node_of[1:] != node_of[:-1]])
    bounds = np.r_[starts, len(node_of)]
    first_a = conn[row_of[starts], a[col_of[starts]]]
    first_b = conn[row_of[starts], b[col_of[starts]]]
    targets: dict[int, np.ndarray] = {}
    for k, start in enumerate(starts.tolist()):
        node = int(node_of[start])
        rows = row_of[start : bounds[k + 1]]
        ring = mids[rows]
        known = held[ring]
        if not known.any():
            continue
        corner_a, corner_b = conn[rows][:, a][known], conn[rows][:, b][known]
        middle = 0.5 * (xyz[corner_a] + xyz[corner_b])
        p, q = xyz[first_a[k]], xyz[first_b[k]]
        moved = bend_of(q - p, xyz[ring[known]] - middle, xyz[corner_b] - xyz[corner_a])
        if moved is None:
            continue
        target = 0.5 * (p + q) + moved
        if not np.isnan(plane[1][node, 0]):
            target -= ((target - plane[0][node]) @ plane[1][node]) * plane[1][node]
        targets[node] = target
    if not targets:
        return 0
    nodes = np.fromiter(targets.keys(), dtype=np.int64)
    moved_mask = np.zeros(count, dtype=bool)
    moved_mask[nodes] = True
    touched = np.nonzero(moved_mask[mids].any(axis=1))[0]
    before = _jacobian_ratio(gmsh, tags[touched])
    old = xyz[nodes].copy()

    def place(which: np.ndarray, points: np.ndarray) -> None:
        for node, point in zip(which.tolist(), points, strict=True):
            xyz[node] = point
            gmsh.model.mesh.setNode(int(ntags[node]), point.tolist(), [])

    place(nodes, np.array([targets[int(n)] for n in nodes]))
    after = _jacobian_ratio(gmsh, tags[touched])
    # Patches: the touched elements joined through the nodes moved.
    index = np.full(count, -1, dtype=np.int64)
    index[nodes] = np.arange(len(nodes))
    links = index[mids[touched]]
    element, slot = np.nonzero(links >= 0)
    graph = coo_matrix(
        (np.ones(len(element)), (element, len(touched) + links[element, slot])),
        shape=(len(touched) + len(nodes),) * 2,
    )
    _, patch = connected_components(graph, directed=False)
    of_element, of_node = patch[: len(touched)], patch[len(touched) :]
    kept = kept_patches(before, after, of_element)
    back = ~kept[of_node]
    if back.any():
        place(nodes[back], old[back])
    was = np.zeros(len(conn), dtype=bool)
    was[failing] = True
    fixed = was[touched] & kept[of_element] & (after >= JACOBIAN_FAIL)
    return int(fixed.sum())


def straighten_failing(gmsh: Any) -> tuple[dict[str, Any], int]:
    """SPEC 4.11's curving rule on the quadratic tetrahedra of the Gmsh model: see the module.
    Moves nodes in the model and returns the record (`empty_record`'s keys) and the number of
    quadratic tetrahedra; the number bent with the wall (`follow_the_wall`) is ``record["bent"]``,
    which the log reads and the mesh's summary does not keep."""
    from mesh0_mesher.repair.metrics import tet_volume

    from .quality import _jacobian_ratio

    record = empty_record()
    ntags, coords, _ = gmsh.model.mesh.getNodes()
    ntags = np.asarray(ntags, dtype=np.int64)
    if len(ntags) == 0:
        return record, 0
    lookup = np.full(int(ntags.max()) + 1, -1, dtype=np.int64)
    lookup[ntags] = np.arange(len(ntags))
    xyz = np.asarray(coords, dtype=np.float64).reshape(-1, 3).copy()
    tags_of, conn_of, diagonal_of = [], [], []
    for _, volume in sorted(gmsh.model.getEntities(3)):
        tags, nodes = gmsh.model.mesh.getElementsByType(TET10, volume)
        if len(tags):
            box = gmsh.model.getBoundingBox(3, volume)
            tags_of.append(np.asarray(tags, dtype=np.int64))
            conn_of.append(lookup[np.asarray(nodes, dtype=np.int64).reshape(-1, 10)])
            diagonal = float(np.linalg.norm(np.subtract(box[3:], box[:3])))
            diagonal_of.append(np.full(len(tags), diagonal))
    if not tags_of:
        return record, 0
    tags, conn, diagonal = (
        np.concatenate(tags_of),
        np.concatenate(conn_of),
        np.concatenate(diagonal_of),
    )
    boundary = np.zeros(len(xyz), dtype=bool)
    _, triangle_nodes = gmsh.model.mesh.getElementsByType(TRIANGLE6)
    if len(triangle_nodes):
        boundary[lookup[np.asarray(triangle_nodes, dtype=np.int64)]] = True
    a = np.array([e[0] for e in TET10_EDGES])
    b = np.array([e[1] for e in TET10_EDGES])

    def offsets(rows: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """(midpoints, distance of each mid-side node from its midpoint, edge lengths)."""
        ends_a, ends_b = xyz[conn[rows][:, a]], xyz[conn[rows][:, b]]
        middle = 0.5 * (ends_a + ends_b)
        return (
            middle,
            np.linalg.norm(xyz[conn[rows, 4:]] - middle, axis=2),
            np.linalg.norm(ends_a - ends_b, axis=2),
        )

    def curved(rows: np.ndarray) -> np.ndarray:
        _, away, length = offsets(rows)
        return (away > CURVED * length).any(axis=1)

    def failing(rows: np.ndarray, ratio: np.ndarray) -> np.ndarray:
        straight_ok = tet_volume(xyz, conn[rows, :4]) > 0
        return ~(ratio >= JACOBIAN_FAIL) & straight_ok & curved(rows)

    everything = np.arange(len(tags))
    rows = everything[curved(everything)]
    record["curved"] = int(len(rows))
    record["bent"] = 0
    record["putBack"] = 0
    within = np.zeros(len(xyz), dtype=bool)
    ratio = _jacobian_ratio(gmsh, tags[rows]) if len(rows) else np.zeros(0)
    first = rows[failing(rows, ratio)] if len(rows) else rows
    # First, the mid-side nodes Gmsh put on the wrong part of their face, back where their edge
    # crosses it (M20.46): every node stays on the model.
    if len(first):
        record["putBack"] = put_back(gmsh, xyz, ntags, conn, boundary, first)
        if record["putBack"]:
            ratio = _jacobian_ratio(gmsh, tags[rows])
            first = rows[failing(rows, ratio)]
    # Then bend the failing elements with their wall (M20.41): nothing the model holds moves.
    if len(first):
        plane = flat_faces(gmsh, lookup, len(xyz))
        within = ~np.isnan(plane[1][:, 0])
        record["bent"] = follow_the_wall(
            gmsh, xyz, ntags, tags, conn, boundary & ~within, plane, first
        )
        rows = everything[curved(everything)]
        ratio = None
    # A node inside a flat face of one body moves within it, never off the model.
    limited = boundary & ~within
    origin: dict[int, np.ndarray] = {}
    straightened = np.zeros(len(tags), dtype=bool)
    partly = np.zeros(len(tags), dtype=bool)
    blocked = np.zeros(len(tags), dtype=bool)
    # Where each node was before anything was straightened: a node moved part of the way by one
    # element and the rest by another is held to the limit for the whole of its move.
    start = xyz.copy()
    # A node of a face shared by bodies of a group (M20.6b) is held to the smallest of their
    # limits, whichever body's element moves it.
    node_limit = np.full(len(xyz), np.inf)
    np.minimum.at(node_limit, conn[:, 4:].ravel(), np.repeat(allowed_move(diagonal), 6))

    def reach(row: np.ndarray, middle: np.ndarray) -> np.ndarray:
        """How far straight edges move the mid-side nodes of the elements ``row`` in all, from
        where they were before anything was straightened to their edges' midpoints ``middle``."""
        return np.linalg.norm(middle - start[conn[row, 4:]], axis=2)

    def within_the_limit(row: int) -> dict[int, np.ndarray] | None:
        """Move the curved mid-side nodes of the element ``row`` towards their edges' midpoints, a
        node of the boundary no farther than its limit (`node_limit`) from where it was before
        anything was straightened; keep the moves if the element then passes the fail line (the
        nodes moved, with where they were), else put them back (None)."""
        middle, away, _ = offsets(np.array([row]))
        whole = reach(np.array([row]), middle)
        before: dict[int, np.ndarray] = {}
        for j in range(6):
            if away[0, j] == 0:
                continue
            node = int(conn[row, 4 + j])
            point = middle[0, j]
            limit = node_limit[node]
            if limited[node] and whole[0, j] > limit:
                point = start[node] + (middle[0, j] - start[node]) * (limit / whole[0, j])
            before[node] = xyz[node].copy()
            xyz[node] = point
            gmsh.model.mesh.setNode(int(ntags[node]), xyz[node].tolist(), [])
        if _jacobian_ratio(gmsh, tags[[row]])[0] >= JACOBIAN_FAIL:
            return before
        for node, point in before.items():
            xyz[node] = point
            gmsh.model.mesh.setNode(int(ntags[node]), point.tolist(), [])
        return None

    for _ in range(MAX_ROUNDS):
        if len(rows) == 0:
            break
        if ratio is None:
            ratio = _jacobian_ratio(gmsh, tags[rows])
        candidates = rows[failing(rows, ratio) & ~blocked[rows]]
        ratio = None
        if len(candidates) == 0:
            break
        middle, away, _ = offsets(candidates)
        limit = node_limit[conn[candidates, 4:]]
        over = (
            limited[conn[candidates, 4:]] & (away > 0) & (reach(candidates, middle) > limit)
        ).any(axis=1)
        moved: dict[int, np.ndarray] = {}
        for k in np.nonzero(~over)[0]:
            row = int(candidates[k])
            straightened[row] = True
            for j in range(6):
                if away[k, j] > 0:
                    moved[int(conn[row, 4 + j])] = middle[k, j]
        for node, point in moved.items():
            origin.setdefault(node, xyz[node].copy())
            xyz[node] = point
            gmsh.model.mesh.setNode(int(ntags[node]), point.tolist(), [])
        # An element the limit stops has its edges made as straight as the limit allows, and keeps
        # that only if it then passes the fail line (M20.46, ADR-283); else it keeps its edges.
        for row in candidates[over].tolist():
            before = within_the_limit(row)
            if before is None:
                blocked[row] = True
                continue
            straightened[row] = partly[row] = True
            for node, point in before.items():
                origin.setdefault(node, point)
                moved[node] = xyz[node]
        if not moved:
            break
        touched = np.zeros(len(xyz), dtype=bool)
        touched[np.fromiter(moved.keys(), dtype=np.int64)] = True
        rows = np.nonzero(touched[conn].any(axis=1))[0]
    record["straightened"] = int(straightened.sum())
    record["partly"] = int(partly.sum())
    record["overLimit"] = int((blocked & ~straightened).sum())
    if origin:
        nodes = np.fromiter(origin.keys(), dtype=np.int64)
        distance = np.linalg.norm(xyz[nodes] - np.array([origin[int(n)] for n in nodes]), axis=1)
        on_boundary = limited[nodes]
        record["largestBoundaryMove"] = (
            float(distance[on_boundary].max()) if on_boundary.any() else 0.0
        )
    return record, len(tags)


def in_place_of(
    original: Callable[..., dict[str, Any]], job_dir: Path
) -> Callable[..., dict[str, Any]]:
    """The engine's ``straighten_invalid`` with SPEC 4.11's rule for a tetrahedral volume mesh;
    any other call (a surface, or the given volumes of a swept body) goes to the engine's. The
    record is written to ``job_dir / RECORD`` and the engine is answered in its own words."""

    def straighten_invalid(
        dim: int, log: Callable[[str], None] | None = None, *args: Any, **kwargs: Any
    ) -> dict[str, Any]:
        if dim != 3 or kwargs.get("volumes") is not None or len(args) >= 4:
            return original(dim, log, *args, **kwargs)
        import gmsh

        started = time.time()

        record, total = straighten_failing(gmsh)
        bent = record.pop("bent", 0)
        put = record.pop("putBack", 0)
        partly = record.pop("partly", 0)
        (job_dir / RECORD).write_text(json.dumps(record))
        if log:
            log(
                f"Curving (SPEC 4.11): {record['curved']:,} curved quadratic tetrahedra, "
                f"{put:,} mid-side nodes put back on their face, "
                f"{bent:,} bent with their wall, "
                f"{record['straightened']:,} given straight edges "
                f"({partly:,} of them as straight as the allowed boundary move lets them), "
                f"{record['overLimit']:,} kept curved over the allowed boundary move"
            )
        return {
            "straightened": record["straightened"],
            "rounds": 0,
            "invalid_left": record["overLimit"],
            "elements": total,
            "seconds": round(time.time() - started, 3),
        }

    return straighten_invalid
