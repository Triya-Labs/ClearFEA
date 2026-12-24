# SPDX-License-Identifier: AGPL-3.0-or-later
"""Validity report of a shape, body by body (KERNEL_API 1). Imports OCP: worker processes only.

Two independent checks:

* BRepCheck_Analyzer: is the B-Rep well formed (closed shells, consistent orientation, edges on their surfaces,
  wires that do not cross themselves)? Cheap.
* Self-interference (BOPAlgo, through BRepAlgoAPI_Check): do faces of one body pass through each other? BRepCheck
  does not see that (corpus part F01 passes BRepCheck). It intersects face pairs, so it runs body by body under a
  wall-clock budget; bodies it did not reach are counted in "self_intersection_skipped", never reported as clean.
  One body can take minutes (the blades of the pilot impeller: over 150 s for 114 faces) and the check cannot be
  interrupted, so where the platform can fork it runs in a child process that is stopped when the budget is spent.
  Two edges or two vertices that touch within their own tolerances are an interference too, one that names no face,
  so what is found is also given as places, each with its faces, its edges and a point.

Faces of different bodies that touch or overlap are not a defect of either body; that is the interface check's job.
"""
from __future__ import annotations

import json
import os
import select
import signal
import time
import warnings
from typing import Any

from . import _ocp as K
from . import shapes

# a body with more faces than this is not checked for self-interference (face-pair intersections grow fast)
SELF_INTERSECTION_MAX_FACES = 2000
MAX_LISTED = 20


def _invalid_parts(analyzer: Any, body: Any, face_index: Any) -> dict[str, Any]:
    """What BRepCheck objects to in one body: counts per entity kind, the kernel indices of the invalid faces and
    the status of shells that are open or badly oriented."""
    out: dict[str, Any] = {"counts": {}, "faces": [], "shells": []}
    for kind in ("shell", "face", "wire", "edge", "vertex"):
        bad = [s for s in shapes.subshapes(body, kind) if not analyzer.IsValid(s)]
        if bad:
            out["counts"][kind] = len(bad)
        if kind == "face":
            out["faces"] = sorted(face_index.FindIndex(f) for f in bad)[:MAX_LISTED]
    for sh in shapes.subshapes(body, "shell"):
        chk = K.BRepCheck_Shell(K.as_shell(sh))
        for status in (chk.Closed(False), chk.Orientation(False)):
            name = K.enum_name(status)
            if name != "BRepCheck_NoError" and name not in out["shells"]:
                out["shells"].append(name)
    return out


def _self_intersections(body: Any, face_index: Any) -> tuple[list[int], list[list[Any]]]:
    """The self-interferences of a body: the kernel indices of the faces that take part in one, and the faulty shapes
    (faces, edges and vertices) of each. Both are empty when none was found; the faces are [0] for a body that is
    reported invalid without naming a face."""
    chk = K.BRepAlgoAPI_Check(body, False, True)   # no small-edge test, self-interference test
    if chk.IsValid():
        return [], []
    found = [list(res.GetFaultyShapes1()) + list(res.GetFaultyShapes2()) for res in chk.Result()]
    faces = {face_index.FindIndex(s) for faulty in found for s in faulty
             if s.ShapeType() == K.TopAbs_FACE and face_index.Contains(s)}
    return sorted(faces) or [0], found


def _index_of(shape: Any) -> tuple[dict[str, Any], dict[int, list[int]]]:
    """The kernel index maps of a shape's faces, edges and vertices, and the edges that end at each vertex."""
    index: dict[str, Any] = {}
    for kind in ("face", "edge", "vertex"):
        index[kind] = K.shape_map()
        for s in shapes.subshapes(shape, kind):
            index[kind].Add(s)
    ends: dict[int, list[int]] = {}
    for n, edge in enumerate(shapes.subshapes(shape, "edge"), start=1):
        for v in shapes.subshapes(edge, "vertex"):
            ends.setdefault(index["vertex"].FindIndex(v), []).append(n)
    return index, ends


def _places(found: list[list[Any]], index: dict[str, Any], ends: dict[int, list[int]]) -> list[list[dict[Any, Any]]]:
    """The interferences of a body gathered into places: two that share a face, an edge or a vertex are one place, and
    so are a vertex and a faulty edge that ends there. Each interference is {(kind, kernel index): shape}."""
    kinds = {K.TopAbs_FACE: "face", K.TopAbs_EDGE: "edge", K.TopAbs_VERTEX: "vertex"}
    pairs = []
    for faulty in found:
        named = [(kinds[s.ShapeType()], s) for s in faulty if s.ShapeType() in kinds]
        pairs.append({(kind, index[kind].FindIndex(s)): s for kind, s in named if index[kind].Contains(s)})
    pairs = [p for p in pairs if p]
    faulty_edges = {n for p in pairs for kind, n in p if kind == "edge"}
    out: list[tuple[set[Any], list[dict[Any, Any]]]] = []
    for p in pairs:
        keys = set(p) | {("edge", e) for kind, n in p if kind == "vertex" for e in ends.get(n, []) if e in faulty_edges}
        met = [place for place in out if place[0] & keys]
        out = [place for place in out if not place[0] & keys]
        out.append((keys.union(*(k for k, _ in met)), [q for _, qs in met for q in qs] + [p]))
    return [ps for _, ps in out]


def _place_point(place: list[dict[Any, Any]]) -> list[float] | None:
    """A point of a place: a faulty vertex, or else where the two shapes of an interference come closest, edges before
    faces. None when the kernel gives none."""
    for p in place:
        for (kind, _), s in p.items():
            if kind == "vertex":
                q = K.BRep_Tool.Pnt_s(K.as_vertex(s))
                return [q.X(), q.Y(), q.Z()]
    for p in sorted(place, key=lambda p: sum(kind == "face" for kind, _ in p)):
        if len(p) == 2:
            d = K.BRepExtrema_DistShapeShape(*p.values())
            if d.IsDone() and d.NbSolution() > 0:
                q = d.PointOnShape1(1)
                return [q.X(), q.Y(), q.Z()]
    return None


def _described(place: list[dict[Any, Any]], ends: dict[int, list[int]]) -> dict[str, Any]:
    """{"faces", "edges" (kernel indices), "point"} of a place. A faulty vertex is named by the edges that end there,
    unless one of them is faulty itself."""
    keys = {key for p in place for key in p}
    edges = {n for kind, n in keys if kind == "edge"}
    corners = [ends.get(n, []) for kind, n in keys if kind == "vertex"]
    named = edges | {e for around in corners if not edges.intersection(around) for e in around}
    return {"faces": sorted(n for kind, n in keys if kind == "face")[:MAX_LISTED], "edges": sorted(named)[:MAX_LISTED],
            "point": _place_point(place)}


def _self_intersections_in(shape: Any, parts: list[tuple[int, Any]], face_index: Any, stop: Any = None) -> Any:
    """What the check finds, as it finds it: (body index, faces as _self_intersections returns them) for each body the
    checker finished, then (body index, number of its places, place) for each place, up to MAX_LISTED for a body. The
    places come last, so that a budget spent on them loses no body's finding. stop() true ends it between bodies."""
    hits = []
    for index, body in parts:
        if stop is not None and stop():
            return
        try:
            faces, found = _self_intersections(body, face_index)
        except Exception:  # pragma: no cover - the checker itself failed on this body: not checked
            continue
        yield index, faces
        if found:
            hits.append((index, found))
    if not hits:
        return
    try:
        maps, ends = _index_of(shape)
        for index, found in hits:
            places = _places(found, maps, ends)
            for place in places[:MAX_LISTED]:
                yield index, len(places), _described(place, ends)
    except Exception:  # pragma: no cover - the findings stand without their places
        return


def _self_intersections_within(shape: Any, parts: list[tuple[int, Any]], face_index: Any,
                               budget_s: float) -> dict[int, dict[str, Any]]:
    """Self-interference of the given (index, body) pairs of a shape under one wall-clock budget: {index: {"faces": as
    _self_intersections returns them, "places": how many, "at": the places as _described gives them}} for every body
    that was finished in time. A body that is missing from the result was not checked (out of budget, or the checker
    failed on it)."""
    out: dict[int, dict[str, Any]] = {}
    if not parts or budget_s <= 0:
        return out
    t0 = time.monotonic()

    def take(row: Any) -> None:
        if len(row) == 2:
            out[row[0]] = {"faces": row[1], "places": 0, "at": []}
        else:
            out[row[0]]["places"] = row[1]
            out[row[0]]["at"].append(row[2])

    if not hasattr(os, "fork"):   # no fork: in this process, the budget is only seen between bodies
        for row in _self_intersections_in(shape, parts, face_index, stop=lambda: time.monotonic() - t0 > budget_s):
            take(row)
        return out
    r, w = os.pipe()
    with warnings.catch_warnings():
        # Python warns that a fork of a threaded process can deadlock in the child (gmsh keeps idle OpenMP threads).
        # The child runs single-threaded OpenCASCADE code only; if it ever did block, the parent stops it at the
        # budget and the bodies count as not checked, which is the safe answer.
        warnings.simplefilter("ignore", DeprecationWarning)
        pid = os.fork()
    if pid == 0:   # the child: one line per finding, nothing else (it must not touch the parent's stdout)
        try:
            os.close(r)
            for row in _self_intersections_in(shape, parts, face_index):
                os.write(w, (json.dumps(row) + "\n").encode())
        finally:
            os._exit(0)
    os.close(w)
    data = b""
    try:
        while True:
            left = budget_s - (time.monotonic() - t0)
            if left <= 0 or not select.select([r], [], [], left)[0]:
                break
            chunk = os.read(r, 65536)
            if not chunk:
                break
            data += chunk
    finally:
        os.close(r)
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:  # pragma: no cover - already gone
            pass
        os.waitpid(pid, 0)
    for line in data.decode().split("\n")[:-1]:   # what follows the last line end is a line cut short, or nothing
        take(json.loads(line))
    return out


def check_shape(shape: Any, self_intersection: bool = True, budget_s: float = 20.0) -> dict[str, Any]:
    """Check every body of the shape (the shape itself as one part when it has no bodies).

    Returns {"valid": every checked body passed both checks, "bodies": number of bodies, "checked": bodies checked
    with BRepCheck (all of them), "invalid": [{"index" (kernel body index, 0 for a shape without bodies),
    "brepcheck": bool, "problems": {"counts": {kind: n}, "faces": [kernel face indices], "shells": [status names]},
    "self_intersecting": bool | None (None: not checked), "self_intersecting_faces": [kernel face indices],
    "self_intersecting_places": how many places, "self_intersecting_at": [{"faces": [...], "edges": [...] (kernel
    indices), "point": [x, y, z] | None}] (the first MAX_LISTED; both only when places were found)}],
    "self_intersection_checked", "self_intersection_skipped" (over the face limit or out of budget), "seconds"}.
    """
    t0 = time.monotonic()
    face_index = K.shape_map()
    for f in shapes.subshapes(shape, "face"):
        face_index.Add(f)
    bodies = shapes.subshapes(shape, "body")
    parts = list(enumerate(bodies, start=1)) or [(0, shape)]
    entries: list[dict[str, Any]] = []
    wanted: list[tuple[int, Any]] = []
    si_checked = si_skipped = 0
    for index, body in parts:
        analyzer = K.BRepCheck_Analyzer(body)
        ok = bool(analyzer.IsValid())
        entry: dict[str, Any] = {"index": index, "brepcheck": ok, "problems": {"counts": {}, "faces": [], "shells": []},
                                 "self_intersecting": None, "self_intersecting_faces": []}
        if not ok:
            entry["problems"] = _invalid_parts(analyzer, body, face_index)
        if self_intersection and index > 0:
            if shapes.count(body, "face") > SELF_INTERSECTION_MAX_FACES:
                si_skipped += 1
            else:
                wanted.append((index, body))
        entries.append(entry)
    hits = _self_intersections_within(shape, wanted, face_index, budget_s - (time.monotonic() - t0))
    si_checked, si_skipped = len(hits), si_skipped + len(wanted) - len(hits)
    for entry in entries:
        hit = hits.get(entry["index"])
        if hit is not None:
            entry["self_intersecting"] = bool(hit["faces"])
            entry["self_intersecting_faces"] = [f for f in hit["faces"] if f > 0][:MAX_LISTED]
            if hit["at"]:
                entry["self_intersecting_places"], entry["self_intersecting_at"] = hit["places"], hit["at"]
    invalid = [e for e in entries if not e["brepcheck"] or e["self_intersecting"]]
    return {"valid": not invalid, "bodies": len(bodies), "checked": len(parts), "invalid": invalid,
            "self_intersection_checked": si_checked, "self_intersection_skipped": si_skipped,
            "seconds": round(time.monotonic() - t0, 3)}


def check_warnings(report: dict[str, Any], names: list[str] | None = None) -> list[str]:
    """User-facing warnings for a check_shape report: one line per invalid body (the first ten, then a count), and
    one line when the self-interference check did not reach every body. names[k - 1] is the name of body k. Face
    numbers stay in the report (they are kernel indices, which later import steps can renumber)."""
    out: list[str] = []

    def label(index: int) -> str:
        # "of the file": the kernel's body index, counted on the shape as read. Healing, duplicate removal and
        # fragmenting can renumber bodies afterwards.
        if index == 0:
            return "The geometry"
        name = names[index - 1] if names and index <= len(names) else ""
        return f"Body {index} of the file" + (f" ({name})" if name else "")

    for e in report["invalid"][:10]:
        why = []
        if not e["brepcheck"]:
            counts = e["problems"]["counts"]
            detail = ", ".join(f"{n} {kind}{'' if n == 1 else ('es' if kind == 'vertex' else 's')}".replace("vertexes", "vertices")
                               for kind, n in counts.items())
            shells = ", ".join(s.replace("BRepCheck_", "") for s in e["problems"]["shells"])
            why.append("fails OpenCASCADE's validity check (BRepCheck"
                       + (f": invalid {detail}" if detail else "") + (f"; shell status {shells}" if shells else "") + ")")
        if e["self_intersecting"]:
            why.append("intersects itself")
        out.append(f"{label(e['index'])} {' and '.join(why)}. Meshing it may fail or give a wrong volume.")
    if len(report["invalid"]) > 10:
        out.append(f"{len(report['invalid']) - 10} more bodies fail the geometry check.")
    if report["self_intersection_skipped"]:
        n = report["self_intersection_skipped"]
        out.append(f"The self-intersection check did not cover {n} of {report['bodies']} "
                   f"{'body' if report['bodies'] == 1 else 'bodies'} (time budget or more than "
                   f"{SELF_INTERSECTION_MAX_FACES:,} faces); {'it is' if n == 1 else 'they are'} not known to be clean.")
    return out
