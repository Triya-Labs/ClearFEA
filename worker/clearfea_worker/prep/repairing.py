# SPDX-License-Identifier: AGPL-3.0-or-later
"""Automatic repair of a mesh (SPEC 4.11, 4.2; M20.9b, ADR-236). Physics-critical.

The engine's repair loop (`mesh0_mesher.worker.repair_stage`, `mesh0_mesher.repair`) runs on
the linear tetrahedra, between the linear mesh and the quadratic step, on the patches around the
elements at or below the repair contract's target only: local surgery first (collapse a short
boundary edge, snap a node onto the opposite edge, peel a flat element off a face), then a
re-mesh of a patch with its surface frozen (MMG, in a child process under a time budget), then
one re-mesh of the model with a finer size around what is left. A patch's result is kept only
when it has fewer elements at or below the target and no more elements that the quality gate
fails or warns about. The engine's own rule for that count is SPEC 4.3's on straight-sided
tetrahedra (`tet_flagged`; `test_mesh_repair.py` holds the two equal).

ClearFEA keeps three things of its own here, installed in the mesh job's first child (`install`):

1. *No face or edge of the preparation goes.* The engine's collapse may empty a face narrower
   than the elements around it (a strip a few microns wide) and the edges along it, which it
   reports as "absorbed", like faces removed by defeaturing. ClearFEA's ``topology.json`` is
   the reference for which face is which (SPEC 4.9) and a load or support may name any face,
   so a face never leaves the mesh here: when a pass of the loop empties a face or an edge, the
   faces concerned are locked and the pass runs again from the same mesh. Merging narrow faces
   is a preparation step (virtual topology), which the user asks for and sees.
2. *Faces between bodies are not moved* (SPEC 4.11, Scope): every face of a body that touches
   a face of another body (the candidate bonds, and any face whose box meets another body's)
   is locked, besides the faces the engine locks itself (faces two bodies share).
3. *The curving is SPEC 4.11's own* (`curving.py`): with repair on, the engine would also run
   its "curve guard" after the quadratic step, a second straightening by another measure; it is
   not run, so the quadratic step is the same with repair on or off.

What the stage did is written to ``repair.json`` in the job folder (`record`), which
`mesh_finish.py` puts in the mesh's quality summary as ClearFEA's own record. The adapter
(`meshing.py`) then holds the whole mesh to the never-worse rule against the mesh made without
repair (`never_worse`), counted by the quality gate on the finished mesh, curved edges included.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import numpy as np

#: The file ClearFEA's mesh child writes for `mesh_finish.py`.
RECORD = "repair.json"
#: SPEC 4.11's default target: the engine contract's own, a straight-sided SICN at or below the
#: fail line of the engine's gate (a tetrahedron that flat fails once it is curved).
TARGET_SICN = 0.01
#: The farthest the engine's edge-ratio target may be set (its gate's hard limit).
TARGET_EDGE_RATIO_MAX = 30.0
#: Passes of the loop with more faces locked, at most, before the repair keeps nothing.
LOCK_PASSES = 8
#: Two faces of different bodies whose boxes come this close, against the model's diagonal, are
#: taken to touch (OpenCASCADE's boxes are wider than the face by its tolerance, about 1e-7 m).
TOUCH_TOLERANCE = 1e-4
#: The operators of the engine's loop, in the words of the record (SPEC 4.11's Repair row).
OPERATORS = {
    "collapse": "collapse",
    "snap": "snap",
    "peel": "peel",
    "mmg": "patch_remesh",
    "local_size": "finer_remesh",
}
#: The engine's stage of the finer re-mesh, and the fallback that relaunches without it.
REMESH_STAGE = "repair_remesh"
WITHOUT_REMESH = "without_local_remesh"


@dataclass(frozen=True)
class Repair:
    """A mesh's repair setting (SPEC 4.2): Automatic, with the contract's target (L3), or off."""

    automatic: bool = True
    target_sicn: float = TARGET_SICN
    target_edge_ratio: float | None = None

    def engine(self) -> dict[str, Any]:
        """The engine's global settings for it (pure)."""
        if not self.automatic:
            return {"repair": "off"}
        contract: dict[str, Any] = {"min_sicn": self.target_sicn}
        if self.target_edge_ratio is not None:
            contract["max_edge_ratio"] = self.target_edge_ratio
        return {"repair": "auto", "repair_contract": contract}

    def config(self) -> dict[str, Any]:
        return {
            "automatic": self.automatic,
            "targetSicn": self.target_sicn,
            "targetEdgeRatio": self.target_edge_ratio,
        }


OFF = Repair(automatic=False)


def touching_faces(faces: Iterable[Any], size: float, bonds: Iterable[Any] | None) -> list[int]:
    """The faces a repair may not change (SPEC 4.11, Scope): every face of a candidate bond, and
    every face whose box meets the box of a face of another body on an area (pure). ``faces``
    are the topology's faces (``tag``, ``bodies``, ``bbox``), ``size`` its diagonal."""
    rows = [f for f in faces if f.bodies]
    locked = {int(t) for bond in bonds or [] for t in bond.faces}
    locked |= {int(f.tag) for f in rows if len(set(f.bodies)) > 1}
    if len({b for f in rows for b in f.bodies}) < 2:
        return sorted(locked)
    boxes = np.asarray([f.bbox for f in rows], dtype=np.float64).reshape(-1, 6)
    pad = TOUCH_TOLERANCE * size
    owners = [frozenset(f.bodies) for f in rows]
    for i in range(len(rows)):
        # The boxes meet on an area, not only along a line (a face beside the contact face
        # shares an edge with it): the overlap is wider than the tolerance in two directions.
        overlap = np.minimum(boxes[:, 3:], boxes[i, 3:]) - np.maximum(boxes[:, :3], boxes[i, :3])
        meets = np.all(overlap >= -pad, axis=1) & ((overlap > pad).sum(axis=1) >= 2)
        for j in np.nonzero(meets)[0]:
            if owners[j] != owners[i] and not owners[j] & owners[i]:
                locked.add(int(rows[i].tag))
                break
    return sorted(locked)


def faces_of_curves(mesh: Any, curves: Iterable[int]) -> set[int]:
    """The CAD faces whose triangles hold a segment of one of the curves (pure, on the engine's
    TetMesh): what is locked when a pass would empty those curves."""
    wanted = np.isin(mesh.edge_curve, np.fromiter(curves, dtype=np.int64))
    if not wanted.any() or len(mesh.tris) == 0:
        return set()
    pairs = {tuple(sorted(e)) for e in mesh.edges[wanted].tolist()}
    out: set[int] = set()
    for tri, face in zip(mesh.tris.tolist(), mesh.tri_face.tolist(), strict=True):
        a, b, c = tri
        if {tuple(sorted((a, b))), tuple(sorted((b, c))), tuple(sorted((a, c)))} & pairs:
            out.add(int(face))
    return out


#: The model's boundary triangles per face and segments per curve, for the mesh the loop works
#: on now (set by `keeping_faces`, read by `refusing_to_empty`).
_COUNTS: dict[str, dict[int, int]] = {"faces": {}, "curves": {}}
EMPTIED = "a face or an edge of the model would be emptied"


def _tally(values: Iterable[int]) -> dict[int, int]:
    out: dict[int, int] = {}
    for v in values:
        out[int(v)] = out.get(int(v), 0) + 1
    return out


def refusing_to_empty(surgery: type) -> None:
    """The engine's surgery on a patch (`mesh0_mesher.repair.collapse.Surgery`), with every step
    that would take the last triangle of a face of the model, or the last segment of one of its
    edges, refused like a step the engine refuses itself (see the module, item 1). What lies
    outside the patch is counted from the whole mesh the loop works on (`_COUNTS`)."""
    from mesh0_mesher.repair.patch import INTERFACE

    init, apply = surgery.__init__, surgery._apply

    def __init__(self: Any, patch: Any, *args: Any, **kwargs: Any) -> None:
        init(self, patch, *args, **kwargs)
        here = _tally(f for f in patch.skin_face.tolist() if f != INTERFACE)
        along = _tally(patch.edge_curve.tolist())
        self.outside_faces = {f: _COUNTS["faces"].get(f, n) - n for f, n in here.items()}
        self.outside_curves = {c: _COUNTS["curves"].get(c, n) - n for c, n in along.items()}

    def _apply(
        self: Any,
        name: str,
        gone: list[int],
        new: list[tuple[int, ...]],
        tri_del: list[tuple[int, ...]],
        tri_add: list[tuple[tuple[int, ...], int]],
        edge_del: list[tuple[int, ...]],
        edge_add: list[tuple[tuple[int, ...], int]],
        *args: Any,
        **kwargs: Any,
    ) -> str | None:
        faces = {self.tri[k][1] for k in tri_del if k in self.tri} - {INTERFACE}
        if faces:
            left = _tally(v[1] for v in self.tri.values() if v[1] in faces)
            for k in tri_del:
                if k in self.tri and self.tri[k][1] in faces:
                    left[self.tri[k][1]] -= 1
            for _, f in tri_add:
                if f in faces:
                    left[f] = left.get(f, 0) + 1
            if any(left.get(f, 0) + self.outside_faces.get(f, 0) <= 0 for f in faces):
                return EMPTIED
        curves = {c for k in edge_del if k in self.edge for c in self.edge[k]}
        if curves:
            left = _tally(c for v in self.edge.values() for c in v if c in curves)
            for k in edge_del:
                for c in self.edge.get(k, {}):
                    if c in curves:
                        left[c] -= 1
            for _, c in edge_add:
                if c in curves:
                    left[c] = left.get(c, 0) + 1
            if any(left.get(c, 0) + self.outside_curves.get(c, 0) <= 0 for c in curves):
                return EMPTIED
        return apply(self, name, gone, new, tri_del, tri_add, edge_del, edge_add, *args, **kwargs)

    surgery.__init__ = __init__  # type: ignore[method-assign]
    surgery._apply = _apply  # type: ignore[attr-defined]


def keeping_faces(run: Callable[..., Any], log: Callable[[str], None]) -> Callable[..., Any]:
    """``run`` (the engine's repair loop), so that no pass empties a face or an edge of the
    model. A single step that would is refused (`refusing_to_empty`); should the steps of several
    patches together still empty one, the pass is dropped, the faces it would empty (and those
    along the edges it would empty) are locked, and the loop runs again from the same mesh. See
    the module, item 1."""

    def run_keeping_faces(mesh: Any, spec: Any, *args: Any, **kwargs: Any) -> Any:
        _COUNTS["faces"] = _tally(mesh.tri_face.tolist())
        _COUNTS["curves"] = _tally(mesh.edge_curve.tolist())
        locked = set(mesh.locked_faces)
        added: set[int] = set()
        for _ in range(LOCK_PASSES):
            tried = replace(mesh, locked_faces=frozenset(locked))
            result = run(tried, spec, *args, **kwargs)
            gone = set(result.absorbed_faces) | faces_of_curves(mesh, result.absorbed_curves)
            if not result.changed or (not result.absorbed_faces and not result.absorbed_curves):
                if added:
                    result.notes.append(
                        f"{len(added)} face(s) narrower than the elements around them kept as they "
                        "are: a repair would have emptied them; merge them in Prepare to repair "
                        "the elements on them"
                    )
                    log(
                        f"Repair: faces {sorted(added)} locked, since the repair would have "
                        "emptied them or their edges"
                    )
                return result
            new = gone - locked
            if not new:
                break
            locked |= new
            added |= new
        # Every pass would empty a face: nothing is kept, and the loop's answer says so.
        from mesh0_mesher.repair.loop import LoopResult

        log("Repair: every pass would have emptied a face of the model; nothing was kept")
        return LoopResult(
            mesh=mesh,
            changed=False,
            before=result.before,
            after=result.before,
            volume_before=result.volume_before,
            volume_after=result.volume_before,
            patches=result.patches,
            notes=[
                "every repair of these elements would have emptied a face narrower than the "
                "elements around it; merge such faces in Prepare to repair them"
            ],
        )

    return run_keeping_faces


def record(report: dict[str, Any] | None, locked: int, notes: Iterable[str] = ()) -> dict[str, Any]:
    """ClearFEA's record of the engine's repair report (pure): what ran, on how many elements,
    with what result (SPEC 4.11, Record). ``locked``: the faces held fixed besides the engine's."""
    if report is None:
        return {"mode": "off", "outcome": "off", "notes": list(notes)}
    contract = report.get("contract") or {}
    before = report.get("before") or {}
    after = report.get("after") or {}
    status = report.get("status")
    outcome = {
        "off": "off",
        "no_tetrahedra": "no_tetrahedra",
        "clean": "nothing_to_repair",
        "measured": "unchanged",
        "repaired": "repaired",
        "improved": "improved",
        "unchanged": "unchanged",
    }[str(status)]
    volume_before = report.get("volume_before")
    volume_after = report.get("volume_after")
    change = (
        (float(volume_after) - float(volume_before)) / float(volume_before) * 100.0
        if volume_before and volume_after is not None
        else 0.0
    )
    out: dict[str, Any] = {
        "mode": "automatic" if report.get("mode") == "auto" else "off",
        "outcome": outcome,
        "target": {
            "minSicn": float(contract.get("min_sicn", TARGET_SICN)),
            **(
                {}
                if contract.get("max_edge_ratio") is None
                else {"maxEdgeRatio": float(contract["max_edge_ratio"])}
            ),
        },
        "tetrahedra": int(before.get("tetrahedra") or 0),
        "before": int(before.get("failing") or 0),
        "after": int(after.get("failing") or 0),
        "operators": [
            {
                "name": OPERATORS[str(row["name"])],
                "elements": int(row.get("elements_touched") or 0),
                "before": int(row.get("failing_before") or 0),
                "after": int(row.get("failing_after") or 0),
                "steps": int(row.get("steps") or 0),
                "kept": bool(row.get("kept")),
            }
            for row in report.get("operators") or []
            if str(row.get("name")) in OPERATORS
        ],
        "largestNodeMove": float(report.get("largest_node_move") or 0.0),
        "volumeChangePercent": float(change),
        "lockedFaces": int(locked),
        "notes": list(notes),
    }
    return out


def changed(entry: dict[str, Any]) -> bool:
    """True when the repair kept a change of the mesh."""
    return entry.get("outcome") in ("repaired", "improved")


def add_note(job_dir: Path, note: str) -> None:
    """Adds a note to the record a child wrote."""
    entry = read_record(job_dir)
    if entry is not None:
        entry["notes"] = [*entry.get("notes", []), note]
        (job_dir / RECORD).write_text(json.dumps(entry))


def read_record(job_dir: Path) -> dict[str, Any] | None:
    path = job_dir / RECORD
    return json.loads(path.read_text()) if path.exists() else None


def install(job_dir: Path, config: dict[str, Any]) -> None:
    """Child 1 of a mesh job with repair on: see the module, items 1 to 3. ``config``:
    ``lockedFaces``, the faces between bodies (`touching_faces`)."""
    from mesh0_mesher.repair import loop
    from mesh0_mesher.worker import high_order, repair_stage

    from .child import emit

    def log(text: str) -> None:
        emit("log", level="info", text=text)

    from mesh0_mesher.repair import collapse

    between = frozenset(int(f) for f in config.get("lockedFaces") or [])
    refusing_to_empty(collapse.Surgery)
    loop.run = keeping_faces(loop.run, log)
    original = repair_stage.run

    def run(mode: str, spec: Any, *args: Any, **kwargs: Any) -> dict[str, Any]:
        kwargs["locked_faces"] = frozenset(kwargs.get("locked_faces") or ()) | between
        report = original(mode, spec, *args, **kwargs)
        notes = [n for n in _notes(report)]
        (job_dir / RECORD).write_text(json.dumps(record(report, len(between), notes)))
        return report

    repair_stage.run = run
    high_order.recurve_repaired = straightening_far(high_order.recurve_repaired, log)
    # SPEC 4.11's curving rule is ClearFEA's own (`curving.py`); the engine's curve guard is not
    # run.
    high_order.curve_guard = lambda line, *args, **kwargs: high_order.empty_guard(line)


def straightening_far(original: Any, log: Any) -> Any:
    """The engine's `recurve_repaired`, then each mid-side node of a repaired boundary edge that it
    left farther than MAX_OFFSET x the edge from the edge's midpoint put on that midpoint. gmsh's
    setOrder(2) can place the mid-side node of an edge a repair wrote on the far side of its curve
    (it reads a corner's parameter from before the repair); the engine leaves such a node for its
    curve guard, which ClearFEA does not run, and the hand-over check would refuse the mesh. A
    straight edge between two nodes of the model's curve or face is what the mesh without the
    curve has there; ClearFEA's curving rule then sees it like every other edge."""
    import gmsh
    import numpy as np

    from mesh0_mesher.worker import high_order

    def recurve(repaired_points: Any, *args: Any, **kwargs: Any) -> dict[str, Any]:
        res = original(repaired_points, *args, **kwargs)
        points = np.asarray(
            repaired_points if repaired_points is not None else [], dtype=np.float64
        ).reshape(-1, 3)
        res["straightened"] = 0
        if not len(points):
            return res
        ntags, lut, xyz = high_order._nodes()
        mark = high_order.same_points(xyz, points)
        lines = ((1, 8, 3, ((0, 1, 2),)), (2, 9, 6, ((0, 1, 3), (1, 2, 4), (2, 0, 5))))
        done: set[int] = set()
        for dim, etype, per, edges in lines:
            for _, ent in gmsh.model.getEntities(dim):
                _, nd = gmsh.model.mesh.getElementsByType(etype, ent)
                if not len(nd):
                    continue
                c = lut[np.asarray(nd, dtype=np.int64).reshape(-1, per)]
                for a, b, m in edges:
                    for row in c[mark[c[:, a]] & mark[c[:, b]]]:
                        n = int(row[m])
                        if n in done:
                            continue
                        done.add(n)
                        mid = 0.5 * (xyz[row[a]] + xyz[row[b]])
                        length = float(np.linalg.norm(xyz[row[a]] - xyz[row[b]]))
                        if np.linalg.norm(xyz[n] - mid) > high_order.MAX_OFFSET * length:
                            xyz[n] = mid
                            gmsh.model.mesh.setNode(int(ntags[n]), mid.tolist(), [])
                            res["straightened"] += 1
        if res["straightened"]:
            log(
                f"Repaired edges: {res['straightened']:,} mid-side nodes farther than "
                f"{high_order.MAX_OFFSET:g} x their edge from its midpoint put on it (edges left "
                "straight)"
            )
        return res

    return recurve


def _notes(report: dict[str, Any]) -> list[str]:
    """The engine's notes on what it kept and why not, from its message (one sentence each)."""
    message = str(report.get("message") or "")
    return [message] if message else []


# What a gate verdict means, in words about the mesh (CLAUDE.md: no verdict word in what a user
# reads).
VERDICT_WORDS = {
    "pass": "within the mesh quality limits",
    "warn": "outside the warning limits",
    "fail": "outside the limits that block a run",
}


def never_worse(
    without: dict[str, Any], automatic: dict[str, Any], remesh_kept: bool
) -> tuple[bool, str]:
    """SPEC 4.11's never-worse rule on the finished mesh (pure): the repaired mesh is kept only
    when it has no more elements that the quality gate fails, no more that it fails or warns
    about, and a verdict no worse than the mesh made without repair, each gate given as
    ``{"failedElements", "warnedElements", "verdict"}``. The one exception is the last operator,
    the re-mesh with a finer size (``remesh_kept``), which may trade more warned elements for
    taking the mesh from FAIL to not FAIL. Since M20.39 (ADR-269) a gate may also carry
    ``volumeOff``, whether a body's volume is off its geometry's by more than the limit, which
    refuses the mesh: where only one of the two is off, the other is kept, ahead of every
    other rule. Returns (kept, why not)."""
    order = ("pass", "warn", "fail")
    if bool(automatic.get("volumeOff")) != bool(without.get("volumeOff")):
        # One of the two is refused whatever its elements: the other is the mesh to keep.
        if automatic.get("volumeOff"):
            return False, (
                "a body's volume differs from the geometry's by more than the limit, where the "
                "mesh without repair holds it"
            )
        return True, ""
    f0, w0 = int(without["failedElements"]), int(without["warnedElements"])
    f1, w1 = int(automatic["failedElements"]), int(automatic["warnedElements"])
    v0, v1 = order.index(str(without["verdict"])), order.index(str(automatic["verdict"]))
    if f1 > f0:
        return False, f"it has {f1:,} failed elements where the mesh without repair has {f0:,}"
    if v1 > v0:
        return False, (
            f"it would be {VERDICT_WORDS[order[v1]]} where the mesh without repair is "
            f"{VERDICT_WORDS[order[v0]]}"
        )
    if f1 + w1 > f0 + w0 and not (remesh_kept and v0 == 2 and v1 < 2):
        return False, (
            f"it has {f1 + w1:,} elements outside the limits where the mesh without repair has "
            f"{f0 + w0:,}"
        )
    return True, ""
