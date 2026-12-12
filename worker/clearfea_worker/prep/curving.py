# SPDX-License-Identifier: AGPL-3.0-or-later
"""Curved quadratic tetrahedra and SPEC 4.11's curving rule (M20.9a, ADR-232). Physics-critical.

The engine makes quadratic elements by raising the order of the linear mesh, which puts every
mid-side node of the boundary on the CAD, and then gives straight edges to every curved element
Gmsh's scaled Jacobian finds below 0.1, however far that moves a boundary node off the CAD
(`high_order.straighten_invalid`). SPEC 4.11 asks for less and for a limit: an element that would
*fail* the gate only because it is curved gets straight edges again, and a mid-side node on the
boundary moves at most a fifth of its edge and at most 0.5 percent of its body's diagonal,
whichever is smaller (the engine's own repair contract reads the two limits so); the count is
reported.

`straighten_failing` is that rule. ClearFEA's mesh child (`mesh_engine.py`) puts it in the place
of the engine's function for the quadratic step of a tetrahedral volume mesh; every other caller
(a swept body's hexahedra, M20.8a) keeps the engine's. An element is straightened when its curved
Jacobian ratio (`quality.py`) is below the gate's fail line, or could not be measured, while its
straight-sided tetrahedron has a positive volume. A shared mid-side node changes its neighbours,
so the elements around every node it moved are measured again, until nothing moves. An element
that needs a boundary node moved farther than the limit keeps its curved edges and fails the gate,
which says so. What it did goes to ``curving.json`` in the job folder, which `mesh_finish.py`
puts in the mesh's quality summary.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from .quality import JACOBIAN_FAIL

#: SPEC 4.11: a boundary mid-side node moves at most this fraction of its edge, and at most this
#: fraction of its body's diagonal.
EDGE_FRACTION = 0.2
DIAGONAL_FRACTION = 0.005
#: A mid-side node off its edge's midpoint by more than this fraction of the edge is curved.
CURVED = 1e-8
#: Rounds of straightening and measuring the neighbours again, at most.
MAX_ROUNDS = 12
#: The file ClearFEA's mesh child writes for `mesh_finish.py`.
RECORD = "curving.json"
#: Gmsh's quadratic tetrahedron and triangle; the mid-side nodes 4 to 9 of a tetrahedron sit on
#: these corner pairs.
TET10, TRIANGLE6 = 11, 9
TET10_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))


def allowed_move(edge: np.ndarray, diagonal: np.ndarray) -> np.ndarray:
    """How far a boundary mid-side node of an edge of length ``edge`` in a body of ``diagonal``
    may move: the smaller of the two limits of SPEC 4.11."""
    return np.minimum(EDGE_FRACTION * edge, DIAGONAL_FRACTION * diagonal)


def empty_record() -> dict[str, Any]:
    """The record of a mesh in which nothing was curved (a linear mesh, or straight edges)."""
    return {"curved": 0, "straightened": 0, "overLimit": 0, "largestBoundaryMove": 0.0}


def straighten_failing(gmsh: Any) -> tuple[dict[str, Any], int]:
    """SPEC 4.11's curving rule on the quadratic tetrahedra of the Gmsh model: see the module.
    Moves nodes in the model and returns the record (`empty_record`'s keys) and the number of
    quadratic tetrahedra."""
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

    everything = np.arange(len(tags))
    rows = everything[curved(everything)]
    record["curved"] = int(len(rows))
    origin: dict[int, np.ndarray] = {}
    straightened = np.zeros(len(tags), dtype=bool)
    blocked = np.zeros(len(tags), dtype=bool)
    for _ in range(MAX_ROUNDS):
        if len(rows) == 0:
            break
        ratio = _jacobian_ratio(gmsh, tags[rows])
        straight_ok = tet_volume(xyz, conn[rows, :4]) > 0
        failing = ~(ratio >= JACOBIAN_FAIL) & straight_ok & curved(rows) & ~blocked[rows]
        candidates = rows[failing]
        if len(candidates) == 0:
            break
        middle, away, length = offsets(candidates)
        limit = allowed_move(length, diagonal[candidates][:, None])
        over = (boundary[conn[candidates, 4:]] & (away > limit)).any(axis=1)
        blocked[candidates[over]] = True
        moved: dict[int, np.ndarray] = {}
        for k in np.nonzero(~over)[0]:
            row = int(candidates[k])
            straightened[row] = True
            for j in range(6):
                if away[k, j] > 0:
                    moved[int(conn[row, 4 + j])] = middle[k, j]
        if not moved:
            break
        for node, point in moved.items():
            origin.setdefault(node, xyz[node].copy())
            xyz[node] = point
            gmsh.model.mesh.setNode(int(ntags[node]), point.tolist(), [])
        touched = np.zeros(len(xyz), dtype=bool)
        touched[np.fromiter(moved.keys(), dtype=np.int64)] = True
        rows = np.nonzero(touched[conn].any(axis=1))[0]
    record["straightened"] = int(straightened.sum())
    record["overLimit"] = int((blocked & ~straightened).sum())
    if origin:
        nodes = np.fromiter(origin.keys(), dtype=np.int64)
        distance = np.linalg.norm(xyz[nodes] - np.array([origin[int(n)] for n in nodes]), axis=1)
        on_boundary = boundary[nodes]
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
        (job_dir / RECORD).write_text(json.dumps(record))
        if log:
            log(
                f"Curving (SPEC 4.11): {record['curved']:,} curved quadratic tetrahedra, "
                f"{record['straightened']:,} given straight edges, "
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
