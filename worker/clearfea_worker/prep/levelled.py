# SPDX-License-Identifier: AGPL-3.0-or-later
"""Sections with levels that hold no cap face, for a body whose side another body meets over a
part of it (M20.54, ADR-300).

The engine sweeps a stacked body through the levels of its cap faces, and a body meshed beside its
neighbours along an axis on whose cap levels every vertex of it lies (``decompose.block_report``).
Where another body meets a body over a part of a side face, the import's imprint (M20.26, ADR-253)
cuts that face along the lines where the two meet, and the body then has vertices between its cap
levels: the ends of those lines. No section through cap levels alone holds them, so the engine's
sweep of such a body fails (its edge across the sweep is off every station, or its line along the
sweep is on no edge of the section), and the body keeps tetrahedra.

Here such a body is given, along the axis with the fewest such vertices, a level at each of them
that holds no cap face, and its section's edges are divided where those vertices lie over them, so
that every line of the cut lies at a level or along the sweep. Nothing else of the section changes:
the cap faces, the frame, the classification of every entity at every station
(``arrangement._classify``), and every check the engine's sweep makes after it.

Runs where the engine analyses the model (its OCP child, or the mesh job's own process when there
is none): ``patch`` is called there before the analysis, by ``sweeping.install``'s wrapper of
``sweep_report.analyse_brep``, and changes the engine's ``decompose.block_report`` and
``arrangement.stacked`` there alone. ``block_report`` is asked only for the bodies the adapter
names (``sweeping.divided_bodies``), so no other body's section changes.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

#: A vertex lies at a level when it is this many of the engine's length tolerances
#: (``sweep.LENGTH_TOL`` of the body's diagonal) from it: the engine's own reading
#: (``decompose._axis_report``).
AT_LEVEL = 10.0
#: A projected vertex is a vertex of the section already within this many tolerances: the
#: engine's reading of an edge's end (``arrangement._plane_data``).
AT_VERTEX = 100.0
#: A projected vertex lies over an edge of the section within this many tolerances.
ON_EDGE = 10.0
#: The divided section keeps every face and its area within this fraction.
AREA_RTOL = 1e-9

_PATCHED: dict[str, Any] = {}


def off_levels(positions: np.ndarray, levels: np.ndarray, tol: float) -> list[float]:
    """The positions along an axis (pure) that are farther than ``AT_LEVEL`` tolerances from every
    level, as one value per cluster (each run of positions within that distance of the one
    before), in ascending order."""
    pos = np.asarray(positions, dtype=float).reshape(-1)
    lv = np.asarray(levels, dtype=float).reshape(-1)
    if not len(pos):
        return []
    near = AT_LEVEL * tol
    off = sorted(float(p) for p in pos if not len(lv) or float(np.abs(lv - p).min()) > near)
    out: list[list[float]] = []
    for p in off:
        if out and p - out[-1][-1] <= near:
            out[-1].append(p)
        else:
            out.append([p])
    return [float(np.mean(run)) for run in out]


def with_levels(report: dict[str, Any], extra: list[float]) -> dict[str, Any]:
    """The engine's sweep report with a level of no cap face at each of ``extra`` (pure): its cap
    levels in ascending order, and ``levelled`` naming the positions added."""
    rows = [dict(r) for r in report["cap_levels"]]
    rows += [{"position": float(p), "faces_down": [], "faces_up": []} for p in extra]
    rows.sort(key=lambda r: float(r["position"]))
    return {**report, "cap_levels": rows, "levelled": [float(p) for p in extra]}


def levelled_report(solid: Any, block_report: Any) -> dict[str, Any] | None:
    """The engine's block report of the body, or, where it has none (no axis on whose cap levels
    every vertex lies), its report along the axis with the fewest positions of vertices off the cap
    levels, each made a level (``with_levels``). None: the body has no sweep axis at all."""
    found = block_report(solid)
    if found is not None:
        return found
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes, sweep
    from mesh0_mesher.geometry_kernel.arrangement import _xyz

    box = shapes.bbox(solid)
    diag = math.dist(box[:3], box[3:])
    tol = sweep.LENGTH_TOL * diag
    xyz = np.array(
        [_xyz(K.BRep_Tool.Pnt_s(K.as_vertex(v))) for v in shapes.subshapes(solid, "vertex")]
    ).reshape(-1, 3)
    best: tuple[int, dict[str, Any], list[float]] | None = None
    for report in sweep.sweeps(solid):
        levels = np.array([float(r["position"]) for r in report["cap_levels"]], dtype=float)
        extra = off_levels(xyz @ np.asarray(report["axis"], dtype=float), levels, tol)
        if best is None or len(extra) < best[0]:
            best = (len(extra), report, extra)
    if best is None:
        return None
    return with_levels(best[1], best[2])


def _divided(result: Any, points: list[np.ndarray], tol: float) -> Any:
    """The planar arrangement ``result`` with its edges divided at each point that lies over one of
    them and at none of its vertices: a compound of its faces alone, every face and its area kept.
    A point over no edge (inside a face, or outside the section) cannot be honoured by a sweep
    through this section: SectionError."""
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes
    from mesh0_mesher.geometry_kernel.arrangement import SectionError, _xyz

    corners = np.array(
        [_xyz(K.BRep_Tool.Pnt_s(K.as_vertex(v))) for v in shapes.subshapes(result, "vertex")]
    ).reshape(-1, 3)
    edges = [K.as_edge(e) for e in shapes.subshapes(result, "edge")]
    faces = [K.as_face(f) for f in shapes.subshapes(result, "face")]
    taken: list[np.ndarray] = []
    vertices = []
    for p in points:
        if len(corners) and float(np.linalg.norm(corners - p, axis=1).min()) <= AT_VERTEX * tol:
            continue
        if any(float(np.linalg.norm(q - p)) <= AT_VERTEX * tol for q in taken):
            continue
        vertex = K.BRepBuilderAPI_MakeVertex(K.gp_Pnt(*(float(x) for x in p))).Vertex()
        on = False
        for e in edges:
            d = K.BRepExtrema_DistShapeShape(vertex, e)
            if d.IsDone() and d.NbSolution() > 0 and d.Value() <= ON_EDGE * tol:
                on = True
                break
        if not on:
            raise SectionError(
                "a vertex of the body between its cap levels lies over no edge of its section"
            )
        taken.append(p)
        vertices.append(vertex)
    if not vertices:
        return result
    builder = K.BOPAlgo_Builder()
    builder.SetRunParallel(False)
    builder.SetFuzzyValue(ON_EDGE * tol)
    builder.AddArgument(result)
    for v in vertices:
        builder.AddArgument(v)
    builder.Perform()
    if builder.HasErrors():
        raise SectionError("the section's edges could not be divided at the body's vertices")
    out = [K.as_face(f) for f in shapes.subshapes(builder.Shape(), "face")]
    area = sum(shapes.mass_properties(f, 2)["mass"] for f in faces)
    got = sum(shapes.mass_properties(f, 2)["mass"] for f in out)
    if len(out) != len(faces) or abs(got - area) > AREA_RTOL * max(area, 1e-300):
        raise SectionError("dividing the section's edges changed its faces")
    compound = K.TopoDS_Compound()
    make = K.BRep_Builder()
    make.MakeCompound(compound)
    for f in out:
        make.Add(compound, f)
    if len(shapes.subshapes(compound, "edge")) < len(edges) + len(vertices):
        raise SectionError("the section's edges were not divided at the body's vertices")
    return compound


def levelled_stacked(solid: Any, report: dict[str, Any]) -> dict[str, Any]:
    """``arrangement.stacked`` of a report with levels of no cap face (``with_levels``): the same
    arrangement of the cap faces, its edges divided over every vertex of the body between its cap
    levels (``_divided``), then the same plane data and classification at every station."""
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes
    from mesh0_mesher.geometry_kernel.arrangement import (
        SectionError,
        _brep_bytes,
        _classify,
        _frame,
        _Locator,
        _plane_data,
        _xyz,
    )
    from mesh0_mesher.geometry_kernel.sweep import LENGTH_TOL

    en = np.asarray(report["axis"], dtype=float)
    en = en / np.linalg.norm(en)
    rows = report["cap_levels"]
    if len(rows) < 2:
        raise SectionError("the body has fewer than two cap levels")
    box = shapes.bbox(solid)
    diag = float(np.linalg.norm(np.array(box[3:]) - np.array(box[:3])))
    tol = LENGTH_TOL * diag
    faces = shapes.subshapes(solid, "face")
    base = float(rows[0]["position"])
    builder = K.BOPAlgo_Builder()
    builder.SetRunParallel(False)
    n = 0
    first = None
    for row in rows:
        shift = -(float(row["position"]) - base) * en
        for j in list(row["faces_down"]) + list(row["faces_up"]):
            t = K.gp_Trsf()
            t.SetTranslation(K.gp_Vec(float(shift[0]), float(shift[1]), float(shift[2])))
            moved = K.BRepBuilderAPI_Transform(faces[j - 1], t, True).Shape()
            builder.AddArgument(moved)
            first = first if first is not None else moved
            n += 1
    if n == 0:
        raise SectionError("the body has no cap face")
    if n == 1:
        result = first
    else:
        builder.Perform()
        if builder.HasErrors():
            raise SectionError("the cap faces could not be intersected into one arrangement")
        result = builder.Shape()
    if result is None or result.IsNull():
        raise SectionError("the cap arrangement is empty")
    v0 = shapes.subshapes(result, "vertex")
    if not v0:
        raise SectionError("the cap arrangement has no vertex")
    origin = _xyz(K.BRep_Tool.Pnt_s(K.as_vertex(v0[0])))
    levels = [float(r["position"]) - base for r in rows]
    caps = np.array([float(r["position"]) for r in rows if r["faces_down"] or r["faces_up"]])
    between = []
    for v in shapes.subshapes(solid, "vertex"):
        p = _xyz(K.BRep_Tool.Pnt_s(K.as_vertex(v)))
        if float(np.abs(caps - float(p @ en)).min()) > AT_LEVEL * tol:
            between.append(p - float((p - origin) @ en) * en)
    result = _divided(result, between, tol)
    eu, ev = _frame(en)
    data = _plane_data(result, origin, eu, ev, tol, diag)
    stations = 2 * len(levels) - 1

    def place(uv: np.ndarray, s: int) -> np.ndarray:
        z = levels[s // 2] if s % 2 == 0 else 0.5 * (levels[s // 2] + levels[s // 2 + 1])
        return origin + uv[0] * eu + uv[1] * ev + z * en

    _classify(data, place, stations, _Locator(solid, tol))
    data.update(
        kind="stacked",
        origin=origin.tolist(),
        eu=eu.tolist(),
        ev=ev.tolist(),
        en=en.tolist(),
        levels=levels,
        stations=stations,
        diag=diag,
        brep=_brep_bytes(result),
        levelled=[float(p) - base for p in report["levelled"]],
    )
    return data


def patch() -> None:
    """Gives the engine's ``decompose.block_report`` and ``arrangement.stacked`` the levels of
    this module, in this process, once."""
    if _PATCHED:
        return
    from mesh0_mesher.geometry_kernel import arrangement, decompose

    block_report = decompose.block_report
    stacked = arrangement.stacked

    def block_or_levelled(solid: Any) -> dict[str, Any] | None:
        return levelled_report(solid, block_report)

    def stacked_or_levelled(solid: Any, report: dict[str, Any]) -> dict[str, Any]:
        if report.get("levelled"):
            return levelled_stacked(solid, report)
        return stacked(solid, report)

    decompose.block_report = block_or_levelled
    arrangement.stacked = stacked_or_levelled
    _PATCHED.update(block_report=block_report, stacked=stacked)
