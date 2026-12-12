# SPDX-License-Identifier: AGPL-3.0-or-later
"""One-to-one sweeps and the method per body (SPEC 4.1, 4.2, 4.10; M20.8a, ADR-234).
Physics-critical.

The engine sweeps: a body whose two plane end faces have the same shape, with walls along the axis
that nothing divides, is meshed by carrying a quad mesh of its source face along the axis, layer by
layer, as 20-node hexahedra (`mesh0_mesher.worker.hex_sweep`). This module decides what ClearFEA
asks of it and holds it to SPEC 4.10's rules where the engine does less:

- *The method per body* (`Methods`). Automatic sweeps every body a built method can sweep and
  gives every other body tetrahedra; a body's own method keeps it to tetrahedra or asks for a sweep.
  Linear elements are tetrahedra throughout at launch (ADR-210 reading 1): no body is asked to be
  swept, and each that asked says why (`linear_rows`).
- *Only one-to-one sweeps* (ADR-210 reading 9). A body the analysis finds stacked, revolve or
  blocks gets tetrahedra with the reason that its method is not available yet; the engine's
  grouping of touching sweepable bodies into one conformal mesh is not used either (each body
  keeps its own nodes and is joined to its neighbours by the setup's bonds, SPEC 4.10's "In
  assemblies").
- *A body that shares faces keeps tetrahedra* (M20.6b, SPEC 3.3, 7.1): bodies of a preparation's
  share-topology group are meshed with common nodes on their shared faces, which hexahedra and
  tetrahedra cannot have. Automatic gives such a body tetrahedra with the reason (`shared_rows`);
  a setup that asks for it to be swept is refused (`swept_but_shared`).
- *Source and target* (SPEC 4.2): a picked face must be one of the two ends the analysis found;
  picking the other end turns the sweep round (`turned`), anything else keeps tetrahedra.
- *Elements through the thickness* (SPEC 4.10, default 2): never fewer layers than that, and the
  source never coarser than the width of its end face over that many, the width read as the
  diameter of the largest circle inside the face (`at_least`, `thickness_size`, `inscribed_width`).
  That reaches a uniform wall, ring or strip; a thin flange beside a thicker part of the same end
  face is not refined by it (an L section's 2 mm flange beside a 20 mm block gets one element
  across at a 10 mm size). A rule by the narrowest local width is a parked idea (ADR-234).
- *Checks before a swept body is kept* (SPEC 4.10): the engine measures every boundary node
  against its CAD entity and refuses an inverted element; ClearFEA adds the body's volume against
  the CAD body's (`VOLUME_TOLERANCE`) and the quality gate's Jacobian ratio (`jacobian_ratio`,
  SPEC 4.3's fail line) on the elements as built with straight edges, which no straightening can
  improve. A body that fails gets tetrahedra with the reason.
- *Determinism* (SPEC 4.10): the source ladder runs in the engine's deterministic mode, which
  never uses the one rung that is not repeatable (Gmsh's algorithm 11).

What each body got is written to ``sweep.json`` in the job folder (`RECORD`), which ClearFEA's
finish child reads into the mesh's summary. The functions that wrap the engine's run in its own
process (`install`) touch only that process.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from .quality import JACOBIAN_FAIL

#: ClearFEA's record of each body's method, written by the engine's child for the finish child.
RECORD = "sweep.json"
#: Elements through the thickness of a swept body, at least, when the setup gives none.
DEFAULT_THROUGH_THICKNESS = 2
#: The sweep classes the engine finds that no built method meshes yet (ADR-210 reading 9).
NOT_YET = ("stacked", "revolve", "blocks")
#: A swept body's volume may differ from the CAD body's by this fraction at most (SPEC 4.10's
#: "reproduce the body's volume"). A quadratic hexahedron follows a circular arc within about
#: (h / R)^4 / 2000 of its area, far below this for any mesh the quality gate passes.
VOLUME_TOLERANCE = 1e-4
#: Points of the face's own parameters, per direction, sampled for its inscribed width.
THICKNESS_SAMPLES = 41
#: Points per boundary edge for the same.
EDGE_SAMPLES = 200

#: ClearFEA's own reasons, beside the engine's (hex_sweep.REASON_TEXT).
REASONS = {
    "linear": "Hexahedra are quadratic: with linear elements every body is meshed with tetrahedra",
    "not_available": "Its sweep class is {cls}, and that sweep method is not available yet",
    "source_not_end": "The face picked as its {end} ({face}) is not an end face of the sweep the "
    "analysis found, whose end faces are {ends}",
    "volume": "The swept mesh's volume differs from the body's by {error:.2g} %, more than the "
    "{limit:g} % a swept mesh may",
    "gate": "{count:,} swept elements would fail the mesh quality limits even with straight edges "
    "(Jacobian ratio below {limit:g})",
    "shared": "It shares faces with {others} (share topology), and a body that shares faces is "
    "meshed with tetrahedra: hexahedra and tetrahedra cannot share nodes",
}


@dataclass(frozen=True)
class BodyChoice:
    """A per-body method of the setup (SPEC 4.2), with a picked source and target, in metres-free
    tags: the bodies, and for a sweep of one body its end faces."""

    tags: tuple[int, ...]
    method: str  # "tetrahedra" or "swept"
    source: int | None = None
    target: int | None = None


@dataclass(frozen=True)
class Methods:
    """The method set of a mesh (M20.8a): automatic or not, the per-body choices in setup order
    (the later wins), and the elements through the thickness."""

    automatic: bool = False
    bodies: tuple[BodyChoice, ...] = ()
    through_thickness: int = DEFAULT_THROUGH_THICKNESS

    def asked(self, tags: Iterable[int]) -> dict[int, str]:
        """Each body's method: "automatic", "swept" or "tetrahedra" (pure)."""
        out = {t: "automatic" if self.automatic else "tetrahedra" for t in tags}
        for choice in self.bodies:
            for t in choice.tags:
                if t in out:
                    out[t] = choice.method
        return out

    def ends(self) -> dict[int, tuple[int | None, int | None]]:
        """The picked source and target of each body whose sweep picks one (pure)."""
        out: dict[int, tuple[int | None, int | None]] = {}
        for choice in self.bodies:
            if len(choice.tags) == 1 and choice.method == "swept":
                if choice.source is not None or choice.target is not None:
                    out[choice.tags[0]] = (choice.source, choice.target)
                else:
                    out.pop(choice.tags[0], None)
            else:
                for t in choice.tags:
                    out.pop(t, None)
        return out

    def sweeps_any(self, tags: Iterable[int]) -> bool:
        return any(m != "tetrahedra" for m in self.asked(tags).values())

    def with_tetrahedra(self, tags: Iterable[int]) -> Methods:
        """The same set with ``tags`` kept to tetrahedra, whatever they asked (pure)."""
        tags = tuple(sorted(tags))
        if not tags:
            return self
        return Methods(
            self.automatic,
            (*self.bodies, BodyChoice(tags, "tetrahedra")),
            self.through_thickness,
        )

    def config(self) -> dict[str, Any]:
        """What the engine's child reads (`install`), in JSON."""
        return {
            "throughThickness": self.through_thickness,
            "ends": {str(b): list(e) for b, e in self.ends().items()},
        }


def engine_methods(methods: Methods, tags: Iterable[int]) -> list[dict[str, Any]]:
    """The engine's ``hex_methods`` for a job that asks for hexahedra: the bodies that keep
    tetrahedra (pure). Every other body is swept where it can be."""
    keep = sorted(t for t, m in methods.asked(tags).items() if m == "tetrahedra")
    if not keep:
        return []
    return [
        {
            "name": "Tetrahedra chosen",
            "method": "tet",
            "bodies": [{"dim": 3, "tag": t} for t in keep],
        }
    ]


def sharing(faces: Iterable[Any]) -> dict[int, tuple[int, ...]]:
    """Each body that shares a face with another (share topology, M20.6b, SPEC 3.3), with the
    bodies it shares faces with; ``faces`` are the topology's faces (``bodies``). Pure."""
    out: dict[int, set[int]] = {}
    for face in faces:
        owners = sorted({int(b) for b in face.bodies})
        for b in owners:
            for other in owners:
                if other != b:
                    out.setdefault(b, set()).add(other)
    return {b: tuple(sorted(o)) for b, o in sorted(out.items())}


def _bodies_words(tags: Iterable[int]) -> str:
    tags = list(tags)
    if len(tags) == 1:
        return f"body {tags[0]}"
    return "bodies " + ", ".join(str(t) for t in tags[:-1]) + f" and {tags[-1]}"


def swept_but_shared(
    methods: Methods, tags: Iterable[int], shared: dict[int, tuple[int, ...]]
) -> str | None:
    """The refusal of a mesh whose setup asks a body that shares faces to be swept, in words, or
    None (pure): hexahedra and tetrahedra cannot share nodes (SPEC 7.1), and a swept body is swept
    on its own."""
    asked = methods.asked(tags)
    refused = sorted(t for t, m in asked.items() if m == "swept" and t in shared)
    if not refused:
        return None
    body = refused[0]
    return (
        f"Body {body} is set to be swept with hexahedra, but it shares faces with "
        f"{_bodies_words(shared[body])} (share topology): hexahedra and tetrahedra cannot share "
        "nodes, so a body that shares faces is meshed with tetrahedra. Set its method to "
        "Tetrahedra or Automatic, or mesh a preparation in which it does not share faces."
    )


def shared_rows(
    methods: Methods, tags: Iterable[int], shared: dict[int, tuple[int, ...]]
) -> list[dict[str, Any]]:
    """The rows of the bodies that may be swept but share faces: each keeps tetrahedra, and says
    why (pure)."""
    asked = methods.asked(tags)
    return [
        {"tag": t, "method": "tet", "reason": reason("shared", others=_bodies_words(shared[t]))}
        for t in sorted(asked)
        if asked[t] != "tetrahedra" and t in shared
    ]


def reason(code: str, **values: Any) -> dict[str, str]:
    text = REASONS[code].format(**values)
    return {"code": code, "text": text + "."}


def linear_rows(methods: Methods, tags: Iterable[int]) -> list[dict[str, Any]]:
    """The rows of a linear mesh: each body that asked for hexahedra keeps tetrahedra, and says why
    (ADR-210 reading 1). Pure."""
    asked = methods.asked(tags)
    return [
        {"tag": t, "method": "tet", "reason": reason("linear")}
        for t in sorted(asked)
        if asked[t] != "tetrahedra"
    ]


def at_least(layer_count: Callable[..., tuple[int, str | None]], least: int) -> Callable[..., Any]:
    """The engine's layer count, never below ``least`` unless edge divisions on a linking edge
    set it (SPEC 4.10's elements through the thickness)."""

    def counted(length: float, rule: dict[str, Any], *args: Any, **kwargs: Any) -> Any:
        n, why = layer_count(length, rule, *args, **kwargs)
        if rule.get("divisions") or n >= least:
            return n, why
        return least, why or "thickness"

    return counted


def thickness_size(size: float, width: float, least: int) -> float:
    """The source's element size, no larger than the end face's inscribed width over the
    elements it must have across it (pure)."""
    if width <= 0:
        return size
    return min(size, width / least)


def inscribed_width(face: int, skip_edges: set[int]) -> float:
    """The diameter of the largest circle inside a plane face, about: twice the greatest
    distance from a point of the face to its boundary, sampled on a grid of its parameters and
    along its boundary edges (a ring's width, a strip's width, a square's side). Edges in
    ``skip_edges`` (between two source faces) are not boundary. This is the face's widest part, not
    its narrowest: a thin flange of a thicker section reads as the thicker part. Needs the Gmsh
    model."""
    import gmsh

    lo, hi = gmsh.model.getParametrizationBounds(2, face)
    n = THICKNESS_SAMPLES
    us = np.linspace(lo[0], hi[0], n)
    vs = np.linspace(lo[1], hi[1], n)
    grid = [(float(u), float(v)) for u in us for v in vs]
    # Gmsh answers how many of the points given are inside, so one point at a time.
    kept = [uv for uv in grid if gmsh.model.isInside(2, face, list(uv), parametric=True) > 0]
    if not kept:
        return 0.0
    flat = [c for uv in kept for c in uv]
    points = np.asarray(gmsh.model.getValue(2, face, flat), dtype=float).reshape(-1, 3)
    boundary = []
    for _, edge in gmsh.model.getBoundary([(2, face)], combined=False, oriented=False):
        edge = abs(int(edge))
        if edge in skip_edges:
            continue
        a, b = gmsh.model.getParametrizationBounds(1, edge)
        ts = np.linspace(a[0], b[0], EDGE_SAMPLES).tolist()
        boundary.append(np.asarray(gmsh.model.getValue(1, edge, ts), dtype=float).reshape(-1, 3))
    if not boundary:
        return 0.0
    edge_points = np.concatenate(boundary)
    deepest = 0.0
    for chunk in np.array_split(points, max(1, len(points) // 256)):
        d = np.linalg.norm(chunk[:, None, :] - edge_points[None, :, :], axis=2).min(axis=1)
        deepest = max(deepest, float(d.max()))
    return 2.0 * deepest


def jacobian_ratio(xyz: np.ndarray, hexes: np.ndarray) -> np.ndarray:
    """Each 20-node hexahedron's smallest over largest det J on the 27 points of a 3 x 3 x 3
    lattice, with straight edges (every mid-side node at its edge's middle): what no straightening
    can raise. Gmsh's node order. Pure."""
    from mesh0_mesher.worker.hex_sweep import _dn20

    corners = xyz[hexes[:, :8]]
    edges = (
        (0, 1),
        (0, 3),
        (0, 4),
        (1, 2),
        (1, 5),
        (2, 3),
        (2, 6),
        (3, 7),
        (4, 5),
        (4, 7),
        (5, 6),
        (6, 7),
    )
    mids = np.stack([0.5 * (corners[:, a] + corners[:, b]) for a, b in edges], axis=1)
    x = np.concatenate([corners, mids], axis=1)
    low = np.full(len(hexes), np.inf)
    high = np.full(len(hexes), -np.inf)
    for a in (-1.0, 0.0, 1.0):
        for b in (-1.0, 0.0, 1.0):
            for c in (-1.0, 0.0, 1.0):
                det = np.linalg.det(np.einsum("na,enb->eab", _dn20(a, b, c), x))
                low = np.minimum(low, det)
                high = np.maximum(high, det)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(high > 0, low / high, -1.0)


@dataclass
class Kept:
    """What the wrappers saw of the engine's run: the plan of the swept bodies."""

    plan: Any = None
    extra: list[dict[str, Any]] = field(default_factory=list)


def install(hex_sweep: Any, config: dict[str, Any], job_dir: Path) -> Kept:
    """Holds the engine's sweep, in its own process, to the rules of this module (see there)."""
    kept = Kept(extra=list(config.get("kept") or []))
    least = int(config.get("throughThickness", DEFAULT_THROUGH_THICKNESS))
    ends = {int(b): (e[0], e[1]) for b, e in (config.get("ends") or {}).items()}
    refused_ends: dict[int, dict[str, str]] = {}

    # Touching sweepable bodies are each swept on their own: no conformal groups of hexahedra
    # (M20.8c); bodies that share faces are kept to tetrahedra before the engine runs (M20.6b).
    hex_sweep._touching_groups = lambda *args, **kwargs: []

    topology = hex_sweep.topology

    def turned(body: int, entry: dict[str, Any], *args: Any, **kwargs: Any) -> Any:
        picked = ends.get(int(body))
        if picked is not None:
            source, target = picked
            src, tgt = list(entry["source_faces"]), list(entry["target_faces"])
            names = " and ".join(str(f) for f in src + tgt)
            if (source is not None and source in tgt) or (target is not None and target in src):
                entry = {**entry, "source_faces": tgt, "target_faces": src}
            for end, face, own in (
                ("source", source, "source_faces"),
                ("target", target, "target_faces"),
            ):
                if face is not None and face not in entry[own]:
                    refused_ends[int(body)] = reason(
                        "source_not_end", end=end, face=f"face {face}", ends=f"faces {names}"
                    )
                    raise hex_sweep.Refused("not_analysed")
        return topology(body, entry, *args, **kwargs)

    hex_sweep.topology = turned

    decide = hex_sweep.decide

    def decided(entries: dict[int, dict[str, Any]], *args: Any, **kwargs: Any) -> Any:
        plan, cands = decide(entries, *args, **kwargs)
        kept.plan = plan
        for body, row in list(plan.rows.items()):
            if body in refused_ends:
                plan.rows[body] = {**row, "reason": refused_ends[body]}
        left = []
        for cand in cands:
            body = getattr(cand, "body", None)
            cls = (entries.get(body) or {}).get("class") if body is not None else None
            if body is None or cls in NOT_YET:
                bodies = [body] if body is not None else list(getattr(cand, "bodies", []))
                for b in bodies:
                    shown = str((entries.get(b) or {}).get("class") or "blocks")
                    plan.rows[int(b)] = {
                        "tag": int(b),
                        "method": "tet",
                        "hex_fraction": 0.0,
                        "class": shown,
                        "reason": reason("not_available", cls=shown),
                    }
                continue
            left.append(cand)
        return plan, left

    hex_sweep.decide = decided
    hex_sweep.layer_count = at_least(hex_sweep.layer_count, least)

    body_sizes = hex_sweep.body_sizes

    def sized(settings: Any, topo: Any, *args: Any, **kwargs: Any) -> Any:
        sizes, rule, notes = body_sizes(settings, topo, *args, **kwargs)
        inner = (
            {e for e, wall in topo.side_of_edge.items() if not wall}
            if hasattr(topo, "side_of_edge")
            else set()
        )
        across = min((inscribed_width(f, inner) for f in topo.source_faces), default=0.0)
        sizes.h = thickness_size(sizes.h, across, least)
        return sizes, rule, notes

    hex_sweep.body_sizes = sized

    mesh_sources = hex_sweep.mesh_sources

    def sourced(
        plan: Any,
        cands: Any,
        settings: Any,
        inp: Any,
        diag: float,
        hmax: float,
        hmin: float,
        deterministic: bool,
        *args: Any,
        **kwargs: Any,
    ) -> Any:
        # Deterministic always: no step of the source ladder that is not repeatable (SPEC 4.10).
        out = mesh_sources(plan, cands, settings, inp, diag, hmax, hmin, True, *args, **kwargs)
        for body in sorted(plan.swept):
            sw = plan.swept[body]
            if not hasattr(sw, "hexes"):
                continue  # counted only, not built (an estimate, or over the cap: the job stops)
            error = sw.report.get("volume_error")
            row: dict[str, str] | None = None
            if error is not None and abs(error) > VOLUME_TOLERANCE:
                row = reason("volume", error=100 * abs(error), limit=100 * VOLUME_TOLERANCE)
            elif sw.order == 2:
                ratio = jacobian_ratio(sw.xyz, sw.hexes)
                failing = int((ratio < JACOBIAN_FAIL).sum())
                sw.report["jacobian_ratio_min"] = float(ratio.min()) if len(ratio) else 1.0
                if failing:
                    row = reason("gate", count=failing, limit=JACOBIAN_FAIL)
            if row is not None:
                del plan.swept[body]
                plan.rows[body] = {**sw.report, "method": "tet", "hex_fraction": 0.0, "reason": row}
        return out

    hex_sweep.mesh_sources = sourced
    return kept


def record(kept: Kept, job_dir: Path) -> None:
    """Writes `RECORD`: every body's row from the engine's plan, in ClearFEA's words."""
    rows = list(kept.extra)
    told = {int(r["tag"]) for r in rows}
    plan = kept.plan
    if plan is not None:
        for body in sorted(plan.rows):
            if int(body) in told:
                continue  # kept to tetrahedra by ClearFEA, with its own reason (a shared face)
            row = plan.rows[body]
            out: dict[str, Any] = {
                "tag": int(body),
                "method": "sweep" if row.get("method") == "sweep" else "tet",
            }
            if out["method"] == "sweep":
                scaled = row.get("source_scaled_jacobian") or {}
                out["sweep"] = {
                    "sourceFaces": [int(f) for f in row.get("source_faces", [])],
                    "targetFaces": [int(f) for f in row.get("target_faces", [])],
                    "layers": int(row.get("layers", 0)),
                    "sourceQuads": int(row.get("source_quads", 0)),
                    "sourceMethod": _rung_words(str(row.get("source_rung", ""))),
                    "sourceJacobianMin": float(scaled.get("min", 0.0)),
                    "sourceJacobianMedian": float(scaled.get("median", 0.0)),
                    "volumeError": float(row.get("volume_error") or 0.0),
                    "straightened": int(row.get("straightened", 0)),
                }
            else:
                why = row.get("reason") or {}
                out["reason"] = {"code": str(why.get("code", "")), "text": str(why.get("text", ""))}
            rows.append(out)
    (job_dir / RECORD).write_text(json.dumps({"bodies": rows}))


def _rung_words(rung: str) -> str:
    from mesh0_mesher.worker.quad_source import RUNG_WORDS

    return str(RUNG_WORDS.get(rung, rung))


#: Reasons that are a choice, not a fallback (the engine's own codes).
CHOSEN = ("chosen", "not_asked")


def read_record(job_dir: Path) -> dict[int, dict[str, Any]]:
    """`RECORD`'s rows by body, or nothing when no body was asked to be swept."""
    path = job_dir / RECORD
    if not path.exists():
        return {}
    return {int(r["tag"]): r for r in json.loads(path.read_text())["bodies"]}


def body_rows(mesh: Any, rows: dict[int, dict[str, Any]]) -> list[dict[str, Any]]:
    """The mesh summary's row per body (MeshBody): its element type and count, and what the sweep
    did or why it was not swept (pure)."""
    out = []
    for body, (_, count) in sorted(mesh.bodies.items()):
        kind = mesh.element_type(body)
        entry: dict[str, Any] = {"tag": int(body), "element": kind.name, "elements": int(count)}
        row = rows.get(body)
        if row is not None:
            if kind.shape == "hexahedron" and "sweep" in row:
                entry["sweep"] = row["sweep"]
            elif kind.shape == "tetrahedron" and "reason" in row:
                if row["reason"]["code"] in CHOSEN:
                    entry["chosen"] = True
                else:
                    entry["reason"] = row["reason"]
        out.append(entry)
    return out


def summary_line(entries: list[dict[str, Any]]) -> str | None:
    """The job log's line for the methods: the swept bodies and each fallback's reason, or None
    when every body is tetrahedra as asked."""
    swept = [e for e in entries if "sweep" in e]
    fell = [e for e in entries if "reason" in e]
    if not swept and not fell:
        return None
    parts = []
    if swept:
        parts.append(
            "swept with hexahedra: "
            + ", ".join(
                f"body {e['tag']} ({e['elements']:,}, {e['sweep']['layers']} layers)" for e in swept
            )
        )
    for e in fell:
        parts.append(f"body {e['tag']} meshed with tetrahedra: {e['reason']['text']}")
    return "Mesh method: " + "; ".join(parts)
