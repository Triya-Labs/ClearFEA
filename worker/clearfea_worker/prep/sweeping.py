# SPDX-License-Identifier: AGPL-3.0-or-later
"""Swept hexahedra and the method per body (SPEC 4.1, 4.2, 4.10; M20.8a, ADR-234; M20.8b,
ADR-289; M20.8c, ADR-309). Physics-critical.

The engine sweeps. A one-to-one body, whose two plane end faces have the same shape and whose
walls along the axis nothing divides, is meshed by carrying a quad mesh of its source face along
the axis, layer by layer, as 20-node hexahedra (`mesh0_mesher.worker.hex_sweep`). A stacked body,
with plane caps at three or more levels along one axis (a stepped shaft, a flange with a hub, a
pocketed plate), and a revolved body, a solid of revolution whose section stays off the axis (a
ring, a tube with a chamfered end), are meshed from one quad mesh of their plane section: moved
along the axis through every level, with a hexahedron wherever the body is solid, or turned about
the axis (`mesh0_mesher.worker.hex_stacked`, M20.8b). A body with no sweep direction that the
analysis cut by plane cuts at straight concave edges into sweepable blocks (an L-bracket, a
T-bracket) is meshed in those blocks, each swept along an axis of its own from a rectilinear
section on one lattice the blocks share, so that they meet node to node; the model is not cut
(`mesh0_mesher.worker.hex_blocks`, M20.8c). This module decides what ClearFEA asks of the engine
and holds it to SPEC 4.10's rules where the engine does less:

- *The method per body* (`Methods`). Automatic sweeps every body a built method can sweep and
  gives every other body tetrahedra; a body's own method keeps it to tetrahedra or asks for a sweep.
  Linear elements are tetrahedra throughout at launch (ADR-210 reading 1): no body is asked to be
  swept, and each that asked says why (`linear_rows`).
- *Every kind the analysis finds* (`KINDS`): one-to-one, stacked, revolved and, since M20.8c,
  blocks, which the mesh-wide Blocks setting turns off (`Methods.blocks`; a body of that class
  then keeps tetrahedra with the reason). A body meshed in blocks has no end faces, so a picked
  source or target keeps it to tetrahedra (`blocks_ends`). The engine's grouping of touching
  sweepable bodies into one conformal mesh is not used (each body keeps its own nodes and is
  joined to its neighbours by the setup's bonds, SPEC 4.10's "In assemblies").
- *Blocks as SPEC 4.10 holds sweeps* (M20.8c): each interval of a block along its axis gets at
  least the elements through the thickness (`spans_at_least`, on the lattice's own spans, so the
  blocks that share a line keep the same count); a round hole in a block's section gets rings
  deep enough for the divisions the lattice gives its circle (`hole_rings`); and a body in blocks
  goes through the same fallbacks as every other sweep: thin walls, the part's limit and four
  times the tetrahedra (`thin_walls`, reasons ``thin_section`` and ``dense_blocks``), then the
  closed-mesh, volume and Jacobian checks.
- *A body that shares faces keeps tetrahedra* (M20.6b, SPEC 3.3, 7.1): bodies of a preparation's
  share-topology group are meshed with common nodes on their shared faces, which hexahedra and
  tetrahedra cannot have. Automatic gives such a body tetrahedra with the reason (`shared_rows`);
  a setup that asks for it to be swept is refused (`swept_but_shared`).
- *Source and target* (SPEC 4.2): a picked face must be one of the end faces the analysis found:
  a one-to-one body's two ends, a stacked body's caps that face against or along its axis, a
  partial turn's two plane ends. Picking a face of the other end turns the sweep round (`turned`),
  anything else keeps tetrahedra; a full turn has no end face to pick (`picked_ends`).
- *Elements through the thickness* (SPEC 4.10, default 2): never fewer layers than that (in each
  interval between two cap levels of a stacked body), and the source never coarser than the width
  across it over that many, the width read as the diameter of the largest circle inside it: a
  one-to-one body's end face (`at_least`, `thickness_size`, `inscribed_width`), and a stacked or
  revolved body's section, where each face of the section is held to the width of the solid region
  it belongs to between two levels (`section_widths`). That reaches a uniform wall, ring or strip;
  a thin flange beside a thicker part of the same face or region is not refined by it (an L
  section's 2 mm flange beside a 20 mm block gets one element across at a 10 mm size). A rule by
  the narrowest local width is a parked idea (ADR-234). The engine's quad meshers built by rule
  (grid, mapped, rings) take a section's sizes face by face; Gmsh's quad meshers, the later rungs
  of its ladder, take the mesh size alone. So a section is held to its widths only where a rule
  meshed it: a stacked or revolved body whose section's quads lie fewer across a held width than
  asked is swept still, and its record says how many it has and how many were asked
  (`elements_across`, the sweep's ``across``), as ADR-234 keeps a one-to-one body whose flange has
  fewer; its tetrahedra, refined less across thin walls, would be no better. A smaller mesh size
  gives it more.
- *Thin walls that would not pay* (ADR-289): a stacked or revolved body whose section those widths
  held keeps tetrahedra when its sweep is over the part's element limit, or has four or more times
  the tetrahedra the job would make, refined across its walls where the sizing set captures
  proximity (`thin_walls`, `tetrahedra_size`). Elements against elements, not nodes (M20.52,
  ADR-297): the tetrahedra are the engine's rough estimate, and four times its elements tells a
  sweep with four times the nodes of the tetrahedra the job really makes far better than four
  times its nodes does. A stacked body's thinnest interval between two levels (a floor, a flange
  or a web across its axis) counts as a wall too, since the job's tetrahedra are refined across
  it as across any other. A one-to-one body is swept as ADR-234 says.
- *Checks before a swept body is kept* (SPEC 4.10): the engine measures every boundary node
  against its CAD entity, checks that a stacked or revolved mesh covers every face and edge of the
  body, and refuses an inverted element; ClearFEA adds that the mesh is closed (`open_faces`: no
  face of a hexahedron open inside the body, M20.52), the body's volume against the CAD body's,
  held to the limit every finished mesh is held to (`VOLUME_LIMIT`, ADR-269; M20.52, ADR-297), and
  the quality gate's Jacobian ratio (`jacobian_ratio`, SPEC 4.3's fail line) on the elements as
  built with straight edges, which no straightening can improve. A body that fails gets
  tetrahedra with the reason, where the finished mesh's check would refuse the whole mesh.
- *Determinism* (SPEC 4.10): the source ladder runs in the engine's deterministic mode, which
  never uses the one rung that is not repeatable (Gmsh's algorithm 11).

What each body got is written to ``sweep.json`` in the job folder (`RECORD`), which ClearFEA's
finish child reads into the mesh's summary. The functions that wrap the engine's run in its own
process (`install`) touch only that process.
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from .quality import ASPECT_WARN, JACOBIAN_FAIL
from .volumes import VOLUME_LIMIT

#: ClearFEA's record of each body's method, written by the engine's child for the finish child.
RECORD = "sweep.json"
#: Elements through the thickness of a swept body, at least, when the setup gives none.
DEFAULT_THROUGH_THICKNESS = 2
#: The engine's sweep classes in ClearFEA's words, as the mesh summary records a sweep's kind:
#: one-to-one (M20.8a), stacked and revolved (M20.8b, ADR-289) and blocks (M20.8c, ADR-309).
KINDS = ("one_to_one", "stacked", "revolve", "blocks")
#: A swept body's volume may differ from the CAD body's by the share any finished mesh may
#: (SPEC 4.10's "reproduce the body's volume"; ADR-269's `VOLUME_LIMIT`, M20.52, ADR-297). A swept
#: body's error is that of its quadratic edges on round faces, which grows as the fourth power of
#: the angle an element spans: a pin, a ring or a torus a few millimetres round, meshed coarse,
#: misses by 0.016 to 0.024 percent, and its tetrahedra by 0.003 to 0.079. Until ADR-297 the line
#: was 1e-4, which gave such bodies tetrahedra. A sweep wrong in kind is far past either line
#: (inside out, -200 percent; one level of three missing, about -33) and is refused by the
#: engine's own checks before this one (nodes off their faces, a face or edge not covered, an
#: inverted element).
VOLUME_TOLERANCE = VOLUME_LIMIT
#: The engine's reasons a one-to-one body keeps tetrahedra where a face of it is divided along
#: a line no sweep from one end face to the other makes (M20.54, ADR-300): its ends differ, a
#: wall is split, a wall carries an edge across or inside it. The import's imprint (M20.26,
#: ADR-253) gives a body those where another body meets it over a part of a face.
DIVIDED = ("ends_differ", "wall_split", "wall_imprint")
#: Two faces of a body that meet at an edge are one surface divided when their normals there are
#: parallel to this (the engine's own reading of a plane divided by a contact,
#: ``hex_sweep.Owners.dividing_contact``) ...
COPLANAR = 1.0 - 1e-9
#: ... and their principal curvatures there the same to this fraction.
SAME_CURVATURE = 1e-6
#: Points of the face's own parameters, per direction, sampled for its inscribed width.
THICKNESS_SAMPLES = 41
#: Points per boundary edge for the same.
EDGE_SAMPLES = 200

#: ClearFEA's own reasons, beside the engine's (hex_sweep.REASON_TEXT).
REASONS = {
    "linear": "Hexahedra are quadratic: with linear elements every body is meshed with tetrahedra",
    "blocks_off": "It has no sweep direction, and plane cuts would leave it in sweepable blocks, "
    "but Blocks is off for this mesh",
    "blocks_ends": "The face picked as its {end} ({face}) cannot be an end face: the body is "
    "meshed in blocks, each swept along an axis of its own, which have no end faces to pick",
    "warned_sweep": "Swept by the Automatic method, {warned:,} of its {elements:,} hexahedra "
    "were warned by the quality gate, and meshed with tetrahedra it has none warned, so it keeps "
    "the tetrahedra (a swept method for the body keeps the hexahedra)",
    "source_not_end": "The face picked as its {end} ({face}) is not an end face of the sweep the "
    "analysis found, whose end faces are {ends}",
    "no_ends": "The face picked as its {end} ({face}) cannot be an end face: the sweep the "
    "analysis found turns the body a full turn about its axis, which has no end faces",
    "open": "The swept mesh is not closed: {count:,} faces of its hexahedra are open inside the "
    "body or are not where its boundary is",
    "volume": "The swept mesh's volume differs from the body's by {error:.2g} %, more than the "
    "{limit:g} % any mesh may",
    "gate": "{count:,} swept elements would fail the mesh quality limits even with straight edges "
    "(Jacobian ratio below {limit:g})",
    "thin_section": "Parts of it are thinner than {through} elements of the mesh size: {through} "
    "hexahedra across them would make {hexes:,} hexahedra, {many:g} or more times the tetrahedra "
    "estimated for it at these sizes",
    "thin_section_cap": "Parts of it are thinner than {through} elements of the mesh size: "
    "{through} hexahedra across them would make {hexes:,} hexahedra with {nodes:,} nodes, more "
    "than the {limit} a part may have",
    "dense_section": "Swept through a section that holds every line dividing its faces, which "
    "every layer repeats, it would have {hexes:,} hexahedra, {many:g} or more times the "
    "tetrahedra estimated for it at these sizes",
    "dense_section_cap": "Swept through a section that holds every line dividing its faces, "
    "which every layer repeats, it would have {hexes:,} hexahedra with {nodes:,} nodes, more than "
    "the {limit} a part may have",
    "dense_blocks": "Cut into {count} blocks that share one set of lines, each line running "
    "through every block it meets, it would have {hexes:,} hexahedra, {many:g} or more times the "
    "tetrahedra estimated for it at these sizes",
    "dense_blocks_cap": "Cut into {count} blocks that share one set of lines, each line running "
    "through every block it meets, it would have {hexes:,} hexahedra with {nodes:,} nodes, more "
    "than the {limit} a part may have",
    "blocks_aspect": "Cut into {count} blocks that share one set of lines, each line running "
    "through every block it meets, {long:,} of its {hexes:,} hexahedra would be more than "
    "{limit:g} times as long as they are wide, which the quality gate warns of",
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
    #: Whether a body with no sweep direction may be cut into sweepable blocks (SPEC 4.2's
    #: Blocks; M20.8c, ADR-309): on unless the setup turns it off.
    blocks: bool = True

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
            self.blocks,
        )

    def config(self) -> dict[str, Any]:
        """What the engine's child reads (`install`), in JSON."""
        return {
            "throughThickness": self.through_thickness,
            "ends": {str(b): list(e) for b, e in self.ends().items()},
            "blocks": self.blocks,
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


#: What the Automatic method keeps of a body it swept whose hexahedra the quality gate warns of
#: where the body's tetrahedra come out clean (ADR-309; the maintainer's to decide, so one
#: switch): "hexahedra" keeps the sweep, and a run asks for the warning's tick as SPEC 4.3 says,
#: as every sweep has since M20.8a; "cleaner" has the mesh job mesh again with those bodies on
#: tetrahedra and keep each that comes out with no element warned so, with the reason
#: (`warned_sweeps`, `cleaner`, meshing's `_cleaner`). A body's own swept method keeps its
#: hexahedra either way.
AUTOMATIC_KEEPS = "hexahedra"


def warned_sweeps(methods: Methods, rows: list[dict[str, Any]]) -> list[int]:
    """The bodies the Automatic method swept (not a body's own swept method) with an element the
    quality gate warns of (pure). ``rows``: the mesh summary's body rows, as JSON."""
    asked = methods.asked(int(r["tag"]) for r in rows)
    return sorted(
        int(r["tag"])
        for r in rows
        if asked.get(int(r["tag"])) == "automatic"
        and r.get("element") == "C3D20"
        and int(r.get("warnedElements") or 0) > 0
    )


def cleaner(
    swept: list[dict[str, Any]], tetrahedra: list[dict[str, Any]], tags: Iterable[int]
) -> dict[int, dict[str, str]]:
    """Of ``tags``, swept with warned hexahedra in the mesh whose rows are ``swept``, each whose
    tetrahedra, in the mesh whose rows are ``tetrahedra``, have no element warned, with the reason
    it keeps them (pure)."""
    hexes = {int(r["tag"]): r for r in swept}
    tets = {int(r["tag"]): r for r in tetrahedra}
    out: dict[int, dict[str, str]] = {}
    for tag in sorted(tags):
        was, now = hexes.get(tag), tets.get(tag)
        if was is None or now is None or now.get("element") == "C3D20":
            continue
        if now.get("warnedElements") == 0:
            warned, elements = int(was.get("warnedElements") or 0), int(was["elements"])
            out[tag] = reason("warned_sweep", warned=warned, elements=elements)
    return out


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


def spans_at_least(
    spans: list[tuple[float, float, int]], levels: list[float], tol: float, least: int
) -> list[tuple[float, float, int]]:
    """A block's layers along its axis with at least ``least`` in each interval between two of its
    levels (pure; SPEC 4.10's elements through the thickness, M20.8c). ``spans``: (from, to,
    divisions) of every lattice interval along the block, as the engine gives them; ``levels``:
    the block's levels along its axis, in the same coordinate. An interval with fewer has each of
    its spans given at least its share of ``least`` by length, rounded up, so the spans of the
    lattice keep their lines and the blocks that share them get the same counts."""
    out = list(spans)
    for lo, hi in zip(levels[:-1], levels[1:], strict=True):
        inside = [k for k, (a, b, _) in enumerate(out) if a >= lo - tol and b <= hi + tol]
        if not inside or sum(out[k][2] for k in inside) >= least or hi - lo <= 0:
            continue
        for k in inside:
            a, b, n = out[k]
            out[k] = (a, b, max(n, math.ceil(least * (b - a) / (hi - lo) - 1e-9)))
    return out


def shortest_edge(xy: np.ndarray, quads: np.ndarray) -> float:
    """The shortest edge of a quad mesh of a plane section (pure): ``xy`` (N, 2) corner points,
    ``quads`` (Q, 4) corners in order round each quad; 0 when there is none."""
    if not len(quads):
        return 0.0
    p = np.asarray(xy, dtype=float)[np.asarray(quads, dtype=np.int64)[:, :4]]
    return float(np.linalg.norm(p - np.roll(p, -1, axis=1), axis=-1).min())


def spans_for_shortest(
    spans: list[tuple[float, float, int]], shortest: float, h: float, aspect: float, growth: int
) -> list[tuple[float, float, int]]:
    """A block's layers along its axis held to its section's shortest edge as every other sweep's
    are (pure; the engine's `hex_sweep.layer_count`, M20.8c): each span's layers no higher than
    ``aspect`` times ``shortest``, as far as ``growth`` times the layers the element size ``h``
    gives the span allows (a section refined round a small hole must not multiply the whole block
    without bound). The bound is the span's own count at ``h``, not the count the lattice holds,
    which this rule raised in an earlier round: rounds never compound. A span keeps its lines, so
    the blocks that share it get the same count."""
    if shortest <= 0:
        return list(spans)
    out = []
    for a, b, n in spans:
        want = math.ceil((b - a) / (aspect * shortest) - 1e-9)
        bound = growth * max(1, round((b - a) / h)) if h > 0 else n
        out.append((a, b, max(n, min(want, bound))))
    return out


#: In a block's source, the rings between a round hole and the border of the cells around it are
#: at most this many times as deep as the hole's elements are long round it (M20.8c, ADR-309).
#: The border of a hole's cells takes the divisions of the lattice the blocks share, which can be
#: far finer than the mesh size, and the circle takes as many: with the engine's rings, as many as
#: the mesh size fits between circle and border, the elements beside the hole came out ten times
#: as deep as they were long round it (corpus H03 and H04, aspect ratio above SPEC 4.3's 10).
RING_ASPECT = 5.0


def hole_rings(rings: int, radius: float, centre: Any, around: list[Any]) -> int:
    """The rings of a hole's cells in a block's source (pure): the engine's, or more, so that no
    ring is more than ``RING_ASPECT`` times as deep as the circle's element there is long.
    ``around``: the corners of the elements on the border of the hole's cells, in order round it.
    Each is joined to the circle by a straight line towards the centre, so its element on the
    circle is as long as the radius times the angle to its neighbours, which is smallest towards
    the cells' corners, where the rings are deepest."""
    n = len(around)
    if n < 3 or radius <= 0:
        return rings
    cx, cy = float(centre[0]), float(centre[1])
    angles = [math.atan2(float(p[1]) - cy, float(p[0]) - cx) for p in around]
    two_pi = 2.0 * math.pi
    least = rings
    for k, p in enumerate(around):
        gaps = [
            abs((angles[(k + d) % n] - angles[k] + math.pi) % two_pi - math.pi) for d in (-1, 1)
        ]
        arc = radius * min(gaps)
        depth = math.hypot(float(p[0]) - cx, float(p[1]) - cy) - radius
        if arc > 0 and depth > 0:
            least = max(least, math.ceil(depth / (RING_ASPECT * arc) - 1e-9))
    return least


def thickness_size(size: float, width: float, least: int) -> float:
    """The source's element size, no larger than the end face's inscribed width over the
    elements it must have across it (pure)."""
    if width <= 0:
        return size
    return min(size, width / least)


def volume_off(error: float | None) -> dict[str, str] | None:
    """The reason a swept body whose volume misses its CAD body's by ``error``, a signed share of
    it, keeps tetrahedra, or None where it is within `VOLUME_TOLERANCE` or was not measured
    (pure)."""
    if error is None or abs(error) <= VOLUME_TOLERANCE:
        return None
    return reason("volume", error=100 * abs(error), limit=100 * VOLUME_TOLERANCE)


#: The six faces of a hexahedron by its corners, Gmsh's node order.
HEX_FACES = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))


def open_faces(hexes: np.ndarray, quads: np.ndarray) -> int:
    """How many faces leave a swept body's mesh open (pure): faces of its hexahedra that one
    hexahedron alone has and that are not among ``quads``, the corners of the quadrilaterals on
    the body's own faces; quadrilaterals that are not the face of exactly one hexahedron; and faces
    that three hexahedra or more have. 0 for a closed, conformal mesh, whatever its volume: a
    hexahedron missing inside the body, or a layer or a column of them missing, is not (M20.52's
    second reading: a missing hexahedron inside a body is seen by no other check, and misses the
    volume by less than the volume line on any body of more than 200 elements)."""
    if not len(hexes):
        return len(quads)

    def rows(faces: np.ndarray) -> np.ndarray:
        faces = np.ascontiguousarray(np.sort(faces.astype(np.int64), axis=1))
        return faces.view(np.dtype((np.void, faces.dtype.itemsize * 4))).ravel()

    faces, counts = np.unique(
        rows(hexes[:, :8][:, np.asarray(HEX_FACES)].reshape(-1, 4)), return_counts=True
    )
    walls, times = np.unique(rows(np.asarray(quads)[:, :4]), return_counts=True)
    _, seen = np.unique(np.concatenate([faces[counts == 1], walls]), return_counts=True)
    return int((counts > 2).sum() + (times > 1).sum() + (seen == 1).sum())


def body_quads(sw: Any) -> np.ndarray:
    """The corners of every quadrilateral the engine put on a face of a swept body."""
    quads = [conn[:, :4] for dim, _, _, conn in sw.elements_by_entity if dim == 2 and len(conn)]
    return np.concatenate(quads) if quads else np.zeros((0, 4), dtype=np.int64)


def tetrahedra_size(size: float, width: float, cells_across: int | None, floor: float) -> float:
    """The size the job's tetrahedra would have across a wall ``width`` wide (pure): the mesh
    size, or, where the sizing set captures proximity, no larger than the width over the cells it
    asks across a gap, and never below the smallest element anything automatic may make."""
    if not cells_across or width <= 0:
        return size
    return max(floor, min(size, width / cells_across))


def elements_across(
    xyz: np.ndarray, quads: np.ndarray, quad_face: np.ndarray, widths: dict[int, float]
) -> float | None:
    """About how many quads lie across the narrowest of the widths a section was held to (pure):
    for each face of ``widths``, its width over the median of its quads' shorter sides, each side
    the mean of a quad's two opposite edges; the least of those. ``xyz`` (N, 3), ``quads`` (Q, 4)
    corner nodes in order round the quad, ``quad_face`` (Q,) the face each quad is on. None where
    no quad lies on those faces."""
    if not len(quads) or not widths:
        return None
    p = np.asarray(xyz, dtype=float)[np.asarray(quads, dtype=np.int64)]
    edges = np.linalg.norm(p - np.roll(p, -1, axis=1), axis=2)
    short = np.minimum(0.5 * (edges[:, 0] + edges[:, 2]), 0.5 * (edges[:, 1] + edges[:, 3]))
    on = np.asarray(quad_face, dtype=np.int64)
    least: float | None = None
    for face, width in widths.items():
        sides = short[on == int(face)]
        if not len(sides) or width <= 0:
            continue
        n = float(width) / max(float(np.median(sides)), 1e-300)
        least = n if least is None else min(least, n)
    return least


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


def _faces_words(faces: Iterable[int]) -> str:
    named = [str(f) for f in faces]
    if len(named) == 1:
        return f"face {named[0]}"
    return "faces " + ", ".join(named[:-1]) + f" and {named[-1]}"


def picked_ends(
    picked: tuple[int | None, int | None], sources: list[int], targets: list[int]
) -> tuple[bool, dict[str, str] | None]:
    """Whether a picked source and target turn a sweep round, and the reason the body keeps
    tetrahedra when a picked face is not one of its end faces, or None (pure). ``sources`` and
    ``targets``: the end faces the analysis found, a one-to-one body's two ends, a stacked body's
    caps that face against and along its axis, a partial turn's two plane ends; both empty for a
    full turn, which has none."""
    source, target = picked
    turn = (source is not None and source in targets) or (target is not None and target in sources)
    own = {"source": targets if turn else sources, "target": sources if turn else targets}
    for end, face in (("source", source), ("target", target)):
        if face is None or face in own[end]:
            continue
        if not sources and not targets:
            return turn, reason("no_ends", end=end, face=f"face {face}")
        ends = _faces_words([*sources, *targets])
        return turn, reason("source_not_end", end=end, face=f"face {face}", ends=ends)
    return turn, None


def divided_bodies(bodies: Iterable[int]) -> set[int]:
    """The bodies with a face that goes on across one of its edges, on the same surface, in
    another face of the same body: a face divided along a line, which is what the import's
    imprint leaves where another body meets this one over a part of a face (M20.26), and a file's
    own split of a face. Two faces go on into each other where, at the middle of the edge they
    share, their normals are parallel (`COPLANAR`) and their principal curvatures the same
    (`SAME_CURVATURE`): a plane divided, or a cylinder, a cone or a sphere, but not a fillet
    running into a plane. Each is given its section along an axis on whose ends every line of it
    lies (`from_section`). Needs the Gmsh model."""
    import gmsh

    out: set[int] = set()
    for body in bodies:
        faces = {
            abs(int(t))
            for _, t in gmsh.model.getBoundary(
                [(3, int(body))], combined=False, oriented=False, recursive=False
            )
        }
        if any(_goes_on(gmsh, f, faces) for f in sorted(faces)):
            out.add(int(body))
    return out


def _goes_on(gmsh: Any, face: int, faces: set[int]) -> bool:
    """Whether ``face`` goes on, across one of its edges, in another of ``faces`` on its surface."""
    for _, e in gmsh.model.getBoundary(
        [(2, face)], combined=False, oriented=False, recursive=False
    ):
        edge = abs(int(e))
        beside = {int(g) for g in gmsh.model.getAdjacencies(1, edge)[0]} & faces
        for other in sorted(beside - {face}):
            if other > face and _one_surface(gmsh, face, other, edge):
                return True
    return False


def _one_surface(gmsh: Any, a: int, b: int, edge: int) -> bool:
    """Whether faces ``a`` and ``b`` meet at ``edge`` as one surface: at the middle of the edge
    their normals are parallel and their principal curvatures the same."""
    try:
        lo, hi = gmsh.model.getParametrizationBounds(1, edge)
        point = gmsh.model.getValue(1, edge, [0.5 * (float(lo[0]) + float(hi[0]))])
        rows = []
        for face in (a, b):
            uv = gmsh.model.getParametrization(2, face, list(point))
            normal = np.asarray(gmsh.model.getNormal(face, uv), dtype=float)[:3]
            k1, k2, _, _ = gmsh.model.getPrincipalCurvatures(face, uv)
            rows.append((normal, sorted((abs(float(k1[0])), abs(float(k2[0]))))))
    except Exception:  # an edge or face Gmsh cannot evaluate: not taken as divided
        return False
    (na, ka), (nb, kb) = rows
    size = float(np.linalg.norm(na)) * float(np.linalg.norm(nb))
    if size <= 0 or abs(float(na @ nb)) < COPLANAR * size:
        return False
    return all(
        abs(x - y) <= SAME_CURVATURE * max(abs(x), abs(y), 1e-300)
        for x, y in zip(ka, kb, strict=True)
    )


def section_ends(tables: list[tuple[np.ndarray, np.ndarray]]) -> tuple[list[int], list[int]]:
    """The faces of a body at the first and at the last station of its section (pure):
    ``tables`` is a stacked candidate's classification table (``hex_stacked.Candidate.tables``),
    whose third holds, for each face of the section and each station, the dimension and tag of
    the body's entity it lies on there."""
    dims, tags = tables[2]
    first = sorted({int(t) for d, t in zip(dims[:, 0], tags[:, 0], strict=True) if d == 2})
    last = sorted({int(t) for d, t in zip(dims[:, -1], tags[:, -1], strict=True) if d == 2})
    return first, last


def _inside(points: np.ndarray, loops: list[np.ndarray]) -> np.ndarray:
    """Which of the points (N, 2) lie inside the closed polygons ``loops`` by the even-odd rule:
    inside the outer loop and in no hole (pure)."""
    inside = np.zeros(len(points), dtype=bool)
    x, y = points[:, 0][:, None], points[:, 1][:, None]
    for loop in loops:
        a, b = loop, np.roll(loop, -1, axis=0)
        ya, yb = a[:, 1][None, :], b[:, 1][None, :]
        crosses = (ya > y) != (yb > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            at = a[:, 0][None, :] + (y - ya) * (b[:, 0] - a[:, 0])[None, :] / (yb - ya)
        inside ^= (crosses & (x < at)).sum(axis=1) % 2 == 1
    return inside


def section_widths(geo: Any, solid: np.ndarray) -> dict[int, float]:
    """Each face of a stacked or revolved body's plane section with the width of the solid it
    belongs to (pure): between two levels of a stacked body (two angles of a revolved one) the body
    fills some faces of the section, and each connected region of those has a width, the diameter
    of the largest circle inside it; a face's width is the least of those it belongs to. The
    regions' boundaries are the section's edges with the region on one side only. ``geo``: the
    section (``quad_source.PlaneGeometry``: faces, edges, ``loops``, ``loop_points``,
    ``edge_faces``); ``solid``: [face, interval], whether the body fills the face there. A face no
    sample point falls inside adds no width of its own."""
    samples: dict[int, np.ndarray] = {}
    for f in geo.faces:
        loops = [np.asarray(geo.loop_points(loop), dtype=float) for loop in geo.loops(f)]
        if not loops or len(loops[0]) < 3:
            samples[f] = np.zeros((0, 2))
            continue
        lo, hi = loops[0].min(axis=0), loops[0].max(axis=0)
        n = THICKNESS_SAMPLES
        u, v = np.meshgrid(np.linspace(lo[0], hi[0], n), np.linspace(lo[1], hi[1], n))
        grid = np.stack([u.ravel(), v.ravel()], axis=1)
        samples[f] = grid[_inside(grid, loops)]
    along = np.linspace(0.0, 1.0, EDGE_SAMPLES)
    edge_points = {e: np.asarray(geo.edges[e].fractions(along), dtype=float) for e in geo.edges}
    widths: dict[int, float] = {}
    for k in range(solid.shape[1]):
        filled = {f for f in geo.faces if solid[f - 1, k]}
        seen: set[int] = set()
        for first in sorted(filled):
            if first in seen:
                continue
            region, stack = set(), [first]
            seen.add(first)
            while stack:
                f = stack.pop()
                region.add(f)
                for e in geo.face_edges[f]:
                    for g in geo.edge_faces.get(e, []):
                        if g in filled and g not in seen:
                            seen.add(g)
                            stack.append(g)
            rim = [
                edge_points[e]
                for e in geo.edges
                if sum(1 for g in geo.edge_faces.get(e, []) if g in region) == 1
            ]
            inner = [samples[f] for f in region if len(samples[f])]
            if not rim or not inner:
                continue
            boundary = np.concatenate(rim)
            points = np.concatenate(inner)
            deepest = 0.0
            for chunk in np.array_split(points, max(1, len(points) // 256)):
                d = np.linalg.norm(chunk[:, None, :] - boundary[None, :, :], axis=2).min(axis=1)
                deepest = max(deepest, float(d.max()))
            for f in region:
                widths[f] = min(widths.get(f, math.inf), 2.0 * deepest)
    return widths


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


#: A hexahedron's edges between its corners, in Gmsh's node order.
HEX_EDGES = (
    (0, 1),
    (1, 2),
    (2, 3),
    (3, 0),
    (4, 5),
    (5, 6),
    (6, 7),
    (7, 4),
    (0, 4),
    (1, 5),
    (2, 6),
    (3, 7),
)


def long_hexahedra(xyz: np.ndarray, hexes: np.ndarray, limit: float) -> int:
    """How many hexahedra have their longest edge between corners more than ``limit`` times their
    shortest: the quality gate's aspect ratio (Gmsh's maxEdge over minEdge). Pure."""
    if not len(hexes):
        return 0
    corners = np.asarray(xyz, dtype=float)[np.asarray(hexes, dtype=np.int64)[:, :8]]
    first = [a for a, _ in HEX_EDGES]
    second = [b for _, b in HEX_EDGES]
    lengths = np.linalg.norm(corners[:, first] - corners[:, second], axis=-1)
    return int((lengths.max(axis=1) > limit * lengths.min(axis=1)).sum())


@dataclass
class Kept:
    """What the wrappers saw of the engine's run: the plan of the swept bodies."""

    plan: Any = None
    extra: list[dict[str, Any]] = field(default_factory=list)


def install(hex_sweep: Any, config: dict[str, Any], job_dir: Path) -> Kept:
    """Holds the engine's sweep, in its own process, to the rules of this module (see there)."""
    kept = Kept(extra=list(config.get("kept") or []))
    least = int(config.get("throughThickness", DEFAULT_THROUGH_THICKNESS))
    blocks_on = bool(config.get("blocks", True))
    ends = {int(b): (e[0], e[1]) for b, e in (config.get("ends") or {}).items()}
    refused_ends: dict[int, dict[str, str]] = {}

    # Touching sweepable bodies are each swept on their own: no conformal groups of hexahedra
    # (SPEC 4.10's "In assemblies": each body is decided on its own and joined to its neighbours
    # by the setup's bonds; M20.8c, ADR-309); bodies that share faces are kept to tetrahedra
    # before the engine runs (M20.6b). The blocks of one body are one conformal mesh.
    hex_sweep._touching_groups = lambda *args, **kwargs: []

    # A body with a plane face divided along a line (the import's imprint, M20.26) is analysed
    # also as the engine analyses a block beside its neighbours: along an axis on whose ends every
    # vertex of it lies, with the plane section that holds every line of both ends (M20.54).
    from mesh0_mesher.worker import hex_stacked, sweep_report

    analysed = sweep_report.GmshModelJob

    class WithSections(analysed):  # type: ignore[misc, valid-type]
        def __init__(
            self, rows: dict[str, Any], *args: Any, block_for: Any = None, **kwargs: Any
        ) -> None:
            bodies = [int(b["tag"]) for b in rows.get("bodies") or []]
            more = sorted(set(block_for or []) | divided_bodies(bodies))
            super().__init__(rows, *args, block_for=more or None, **kwargs)

    sweep_report.GmshModelJob = WithSections
    # Where no axis has every vertex of such a body at a cap level (another body meets it over a
    # part of a side face), the block's section is given levels that hold no cap face at those
    # vertices (`levelled`), in the process that analyses the model: the OCP child is forked
    # after this, and calls the module's own name.
    analyse_brep = sweep_report.analyse_brep

    def analysed_levelled(*args: Any, **kwargs: Any) -> Any:
        from clearfea_worker.prep import levelled

        levelled.patch()
        return analyse_brep(*args, **kwargs)

    sweep_report.analyse_brep = analysed_levelled
    #: The one-to-one bodies swept from their section (M20.54): each with its class.
    sectioned: dict[int, str] = {}
    #: The stacked bodies swept through their levelled section (M20.54).
    levelled_bodies: set[int] = set()

    def from_section(body: int, entry: dict[str, Any], diag: float) -> Any:
        """The body as a stacked candidate swept through the levels of its section, with its two
        ends, or None where it has no such section or the section does not sweep."""
        block = entry.get("block")
        if not block or block.get("class") not in KINDS:
            return None
        try:
            cand = hex_stacked.Candidate(
                body,
                {"class": block["class"], "axis": block["axis"], "section": block["section"]},
                diag,
            )
        except hex_sweep.Refused:
            return None
        source, target = section_ends(cand.tables)
        cand.entry = {**cand.entry, "source_faces": source, "target_faces": target}
        return cand

    topology = hex_sweep.topology

    def turned(body: int, entry: dict[str, Any], diag: float, *args: Any, **kwargs: Any) -> Any:
        picked = ends.get(int(body))
        if picked is not None:
            src, tgt = list(entry["source_faces"]), list(entry["target_faces"])
            turn, refusal = picked_ends(picked, src, tgt)
            if refusal is not None:
                refused_ends[int(body)] = refusal
                raise hex_sweep.Refused("not_analysed")
            if turn:
                entry = {**entry, "source_faces": tgt, "target_faces": src}
        try:
            return topology(body, entry, diag, *args, **kwargs)
        except hex_sweep.Refused as refused:
            # A face divided where another body meets this one (the import's imprint): swept
            # from the section along the axis on whose ends the dividing lines lie, where one
            # is, as the engine sweeps a block beside its neighbours (M20.54, ADR-300).
            cand = from_section(body, entry, diag) if refused.code in DIVIDED else None
            if cand is None or picked is not None:
                raise
            sectioned[int(body)] = str(entry.get("class") or "one_to_one")
            return cand

    hex_sweep.topology = turned

    decide = hex_sweep.decide

    def decided(entries: dict[int, dict[str, Any]], *args: Any, **kwargs: Any) -> Any:
        # A stacked body with a vertex between its cap levels along every axis (another body
        # meets it over a part of a side face) is swept through its levelled section: the
        # section through its cap levels alone holds no line of that vertex (M20.54).
        levelled = {
            int(b): e
            for b, e in entries.items()
            if e.get("class") == "stacked"
            and ((e.get("block") or {}).get("section") or {}).get("levelled")
        }
        entries = {
            b: (
                {**e, "axis": e["block"]["axis"], "section": e["block"]["section"]}
                if int(b) in levelled
                else e
            )
            for b, e in entries.items()
        }
        levelled_bodies.update(levelled)
        plan, cands = decide(entries, *args, **kwargs)
        for cand in cands:
            body = getattr(cand, "body", None)
            if body is not None and int(body) in levelled and hasattr(cand, "tables"):
                source, target = section_ends(cand.tables)
                cand.entry = {**cand.entry, "source_faces": source, "target_faces": target}
        kept.plan = plan
        for body, row in list(plan.rows.items()):
            if body in refused_ends:
                plan.rows[body] = {**row, "reason": refused_ends[body]}
        left = []
        for cand in cands:
            body = int(cand.body)
            cls = (entries.get(body) or {}).get("class")
            picked = ends.get(body)
            if cls == "blocks" and (not blocks_on or picked is not None):
                # Blocks off keeps a body of the blocks class on tetrahedra; a body meshed in
                # blocks has no end faces to pick (M20.8c, ADR-309).
                end = "source" if picked is not None and picked[0] is not None else "target"
                face = None if picked is None else (picked[0] if end == "source" else picked[1])
                why = (
                    reason("blocks_off")
                    if not blocks_on
                    else reason("blocks_ends", end=end, face=f"face {face}")
                )
                plan.rows[body] = {
                    "tag": body,
                    "method": "tet",
                    "hex_fraction": 0.0,
                    "class": cls,
                    "reason": why,
                }
                continue
            if cls in ("stacked", "revolve") and picked is not None:
                # A stacked or revolved body is swept from its section, the same mesh either way
                # round: a picked end is held to the analysis's ends and turns the record round.
                src = [int(f) for f in cand.entry.get("source_faces") or []]
                tgt = [int(f) for f in cand.entry.get("target_faces") or []]
                turn, refusal = picked_ends(picked, src, tgt)
                if refusal is not None:
                    plan.rows[int(body)] = {
                        "tag": int(body),
                        "method": "tet",
                        "hex_fraction": 0.0,
                        "class": cls,
                        "reason": refusal,
                    }
                    continue
                if turn:
                    cand.entry = {**cand.entry, "source_faces": tgt, "target_faces": src}
            left.append(cand)
        return plan, left

    hex_sweep.decide = decided
    hex_sweep.layer_count = at_least(hex_sweep.layer_count, least)

    # The blocks of a body take their layers from the lattice they share, not from the engine's
    # layer count: each interval of a block along its axis gets at least the elements through
    # the thickness all the same (M20.8c, ADR-309).
    from mesh0_mesher.worker import hex_blocks

    spans_of = hex_blocks.BlockSet._layer_spans
    #: Each block's shortest section edge, from its source of the lattice's round (`block_source`):
    #: a block's layers are held to it as a one-to-one sweep's are (`spans_for_shortest`).
    shortest: dict[int, float] = {}

    def block_layer_spans(lat: Any, blk: Any, h: float) -> list[tuple[float, float, int]]:
        base = float(blk.geo.origin @ blk.axis)
        levels = [base + float(x) for x in blk.levels]
        spans = spans_at_least(spans_of(lat, blk, h), levels, float(lat.tol), least)
        return spans_for_shortest(
            spans,
            shortest.get(id(blk), 0.0),
            float(h),
            hex_sweep.MAX_ASPECT,
            hex_sweep.MAX_LAYER_GROWTH,
        )

    hex_blocks.BlockSet._layer_spans = staticmethod(block_layer_spans)

    # A round hole in a block's source sits in cells whose border takes the lattice's lines, and
    # its circle as many divisions: its rings are made deep enough for those (hole_rings). Only
    # inside a block's source, so every other sweep's source is the engine's as before.
    from mesh0_mesher.worker import quad_source

    source_of = hex_blocks.BlockSet._source
    in_block = [0]

    def block_source(blk: Any, sizes: Any, notes: list[str]) -> Any:
        in_block[0] += 1
        try:
            out = source_of(blk, sizes, notes)
        finally:
            in_block[0] -= 1
        (xy, quads, *_), _rule = out
        shortest[id(blk)] = shortest_edge(xy, quads)
        return out

    hex_blocks.BlockSet._source = staticmethod(block_source)
    hole_block, hole_ring = quad_source._hole_block, quad_source._hole_ring

    def deep_hole_block(b: Any, at: Any, k: int, face: int, c: Any, r: float, *rest: Any) -> Any:
        seam, box, rings, X, Y, *others = rest
        if in_block[0]:
            # The border's stations as the engine walks it, on the fine lattice: every second one
            # is a corner of an element.
            i0, i1, j0, j1 = box
            outer = (
                [(i, j0) for i in range(i0, i1)]
                + [(i1, j) for j in range(j0, j1)]
                + [(i, j1) for i in range(i1, i0, -1)]
                + [(i0, j) for j in range(j1, j0, -1)]
            )
            around = [(float(X[i]), float(Y[j])) for i, j in outer[::2]]
            rings = hole_rings(rings, r, c, around)
        return hole_block(b, at, k, face, c, r, seam, box, rings, X, Y, *others)

    def deep_hole_ring(b: Any, key: Any, face: int, c: Any, r: float, *rest: Any) -> Any:
        seam, stations, corners, rings = rest
        if in_block[0]:
            rings = hole_rings(rings, r, c, [p for _, p in stations][::2])
        return hole_ring(b, key, face, c, r, seam, stations, corners, rings)

    quad_source._hole_block = deep_hole_block
    quad_source._hole_ring = deep_hole_ring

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

    # A stacked or revolved body's section (M20.8b): each face no coarser than the width of the
    # solid it belongs to over the elements through the thickness.
    sizes_for = hex_stacked.sizes_for
    #: Each body whose section the widths held: the faces held, each with the width it was held to.
    capped: dict[int, dict[int, float]] = {}
    #: Each stacked body's thinnest interval between two cap levels: a floor, a flange or a web
    #: across the axis is a wall too, and the job's tetrahedra are refined across it as across
    #: any other where the sizing set captures proximity.
    thinnest_level: dict[int, float] = {}

    #: Each body meshed in blocks with the narrowest width its blocks' sections were held to,
    #: and its thinnest block along the block's own axis (M20.8c, ADR-309).
    block_widths: dict[int, float] = {}
    block_spans: dict[int, float] = {}

    def section_sized(settings: Any, cand: Any, *args: Any, **kwargs: Any) -> Any:
        sizes, rules, notes = sizes_for(settings, cand, *args, **kwargs)
        body = int(cand.body)
        is_block = isinstance(cand, hex_blocks.Block)
        if is_block and len(cand.spans):
            block_spans[body] = min(block_spans.get(body, math.inf), float(min(cand.spans)))
        elif cand.kind == "stacked" and len(cand.spans):
            thinnest_level[body] = float(min(cand.spans))
        held_faces: dict[int, float] = {}
        for face, width in section_widths(cand.geo, cand.solid()).items():
            asked = sizes.face_size(cand.geo, face)
            held = thickness_size(asked, width, least)
            if held < asked:
                sizes.face[face] = held
                held_faces[int(face)] = float(width)
        if is_block:
            # A body's blocks are sized one after another: the narrowest of all of them counts.
            if held_faces:
                block_widths[body] = min(block_widths.get(body, math.inf), *held_faces.values())
        elif held_faces:
            capped[body] = held_faces
        else:
            capped.pop(body, None)
        return sizes, rules, notes

    hex_stacked.sizes_for = section_sized

    mesh_sources = hex_sweep.mesh_sources
    from mesh0_mesher.worker import part_cap

    def thin_walls(
        sw: Any,
        body: int,
        width: float,
        cells: int | None,
        sizes: tuple[float, float],
        cap: Any,
        why: str = "thin_section",
    ) -> dict[str, str] | None:
        """The reason a body whose section its walls' widths held, or that is swept through a
        block's section (``why`` "dense_section"), or meshed in blocks (``why`` "thin_section" or
        "dense_blocks", M20.8c), keeps tetrahedra, or None. ``sizes``: the mesh size and the
        smallest element anything automatic may make."""
        size, floor = sizes
        hexes = int(sw.elements)
        count = len(getattr(sw, "blocks", None) or [])
        if hex_sweep.over_cap(sw, cap):
            nodes = int(sw.nodes)
            limit = f"{int(cap):,} elements"
            if hexes <= int(cap):
                held = part_cap.node_cap(int(cap), sw.order, "tetrahedral")
                limit = f"{held:,} nodes"
            return reason(
                f"{why}_cap", through=least, hexes=hexes, nodes=nodes, limit=limit, count=count
            )
        asked = float((sw.report.get("tet_estimate") or {}).get("size") or size)
        tets = hex_sweep.tet_estimate(body, tetrahedra_size(asked, width, cells, floor))
        # Elements against elements (M20.52, ADR-297). The estimate is the body's bulk at that
        # size, with no refinement round its features: on 54 thin-walled bodies measured, the
        # tetrahedra the job really made came to between a quarter of it and 21 times it. Four
        # times its elements kept tetrahedra just where the sweep had four or more times their
        # real nodes on 52 of the 54 (the other two just past that, under 9,000 nodes); four times
        # its nodes (1.45 to a tetrahedron, as the part limit counts them) gave tetrahedra to 19
        # bodies whose sweep had 0.4 to 3.8 times their real nodes.
        if hexes < hex_sweep.MANY_TIMES * max(1, tets):
            return None
        return reason(why, through=least, hexes=hexes, many=hex_sweep.MANY_TIMES, count=count)

    def short_across(sw: Any, body: int) -> dict[str, int] | None:
        """The elements asked through the thickness and about how many lie across the narrowest
        width a section was held to, where fewer (a section Gmsh's quad meshers made, which take
        the mesh size alone), or None."""
        source = getattr(sw, "source", None)
        if source is None:
            return None
        got = elements_across(source.xyz, source.quads, source.quad_face, capped[body])
        if got is None or round(got) >= least:
            return None
        return {"asked": least, "got": max(1, round(got))}

    def forget_notes(plan: Any, body: int) -> None:
        """Takes out the engine's notes on the swept mesh of a body that keeps tetrahedra."""
        note = f"Body {body}: the swept mesh has"
        plan.warnings[:] = [w for w in plan.warnings if not w.startswith(note)]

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
        cap = kwargs.get("cap_tets", args[3] if len(args) > 3 else None)
        gs = settings.global_settings
        cells = int(gs.proximity_cells_across) if gs.capture_proximity else None
        for body in sorted(plan.swept):
            sw = plan.swept[body]
            # Thin walls across a stacked or revolved section are what the source above was held
            # to. Where that makes the sweep more than a part may have, or many times the
            # tetrahedra the job would make (refined across the walls as its sizing set asks),
            # the body keeps tetrahedra, and the engine's own note on it goes.
            if body in sectioned:
                # A one-to-one body swept from its section is recorded as one-to-one still; its
                # section was held to its walls as a stacked one's is, so it keeps tetrahedra
                # where that makes its sweep too large, as a stacked one does (M20.54).
                sw.report["class"] = sectioned[body]
            # A body swept through a block's section (M20.54) carries every line that divides its
            # faces through every layer: many small parts met over one face put their outlines
            # into the whole section, so it is held to the same line as a thin-walled one.
            from_block = body in sectioned or body in levelled_bodies
            if isinstance(sw, hex_blocks.BlockSet):
                # A body meshed in blocks (M20.8c, ADR-309): every line of the lattice its blocks
                # share runs through each block it meets, and thin blocks or thin walls of their
                # sections are held to the elements through the thickness: it is held to the
                # same line as a thin-walled or a block-sectioned sweep.
                held = block_widths.get(body, math.inf)
                width = min(held, block_spans.get(body, math.inf))
                words = "thin_section" if held < math.inf else "dense_blocks"
                why = thin_walls(sw, body, width, cells, (hmax, hmin), cap, words)
                if why is not None:
                    del plan.swept[body]
                    plan.rows[body] = {
                        **sw.report,
                        "method": "tet",
                        "hex_fraction": 0.0,
                        "reason": why,
                    }
                    forget_notes(plan, body)
                    continue
            elif body in capped or from_block:
                held = min(capped[body].values()) if body in capped else math.inf
                width = min(held, thinnest_level.get(body, math.inf))
                words = "thin_section" if body in capped else "dense_section"
                why = thin_walls(sw, body, width, cells, (hmax, hmin), cap, words)
                if why is None and body in capped and (short := short_across(sw, body)):
                    sw.report["across"] = short
                if why is not None:
                    del plan.swept[body]
                    plan.rows[body] = {
                        **sw.report,
                        "method": "tet",
                        "hex_fraction": 0.0,
                        "reason": why,
                    }
                    forget_notes(plan, body)
                    continue
            if getattr(sw, "xyz", None) is None or getattr(sw, "hexes", None) is None:
                continue  # counted only, not built (an estimate, or over the cap: the job stops)
            row: dict[str, str] | None = None
            if count := open_faces(sw.hexes, body_quads(sw)):
                row = reason("open", count=count)
            if row is None:
                row = volume_off(sw.report.get("volume_error"))
            if row is None and sw.order == 2:
                ratio = jacobian_ratio(sw.xyz, sw.hexes)
                failing = int((ratio < JACOBIAN_FAIL).sum())
                sw.report["jacobian_ratio_min"] = float(ratio.min()) if len(ratio) else 1.0
                if failing:
                    row = reason("gate", count=failing, limit=JACOBIAN_FAIL)
            if row is None and isinstance(sw, hex_blocks.BlockSet):
                # A body in blocks is held to the gate's aspect line (second read of M20.8c): the
                # lines a small feature puts into one block's section run through every block it
                # meets, as thin strips the same body's tetrahedra never have.
                if long := long_hexahedra(sw.xyz, sw.hexes, ASPECT_WARN):
                    row = reason(
                        "blocks_aspect",
                        count=len(sw.blocks),
                        long=long,
                        hexes=int(len(sw.hexes)),
                        limit=ASPECT_WARN,
                    )
            if row is not None:
                del plan.swept[body]
                plan.rows[body] = {**sw.report, "method": "tet", "hex_fraction": 0.0, "reason": row}
                if isinstance(sw, hex_blocks.BlockSet):
                    forget_notes(plan, body)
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
                    "sourceFaces": [int(f) for f in row.get("source_faces") or []],
                    "targetFaces": [int(f) for f in row.get("target_faces") or []],
                    "layers": layers_of(row),
                    "sourceQuads": int(row.get("source_quads", 0)),
                    "sourceMethod": _rung_words(str(row.get("source_rung", ""))),
                    "sourceJacobianMin": float(scaled.get("min", 0.0)),
                    "sourceJacobianMedian": float(scaled.get("median", 0.0)),
                    "volumeError": float(row.get("volume_error") or 0.0),
                    "straightened": int(row.get("straightened", 0)),
                }
                kind = str(row.get("class") or "one_to_one")
                out["sweep"]["kind"] = kind if kind in KINDS else "one_to_one"
                if kind == "revolve" and row.get("angle") is not None:
                    out["sweep"]["turn"] = float(row["angle"])
                if row.get("across"):
                    out["sweep"]["across"] = {k: int(v) for k, v in row["across"].items()}
                if kind == "blocks":
                    out["sweep"]["blocks"] = blocks_of(row)
            else:
                why = row.get("reason") or {}
                out["reason"] = {"code": str(why.get("code", "")), "text": str(why.get("text", ""))}
            rows.append(out)
    (job_dir / RECORD).write_text(json.dumps({"bodies": rows}))


def layers_of(row: dict[str, Any]) -> int:
    """A swept body's layers as its record gives them (pure): the engine's count for one sweep,
    and for a body meshed in blocks, each block swept along its own axis, the most layers of any
    of its blocks."""
    if row.get("layers") is not None:
        return int(row["layers"])
    return max((int(b.get("layers") or 0) for b in row.get("blocks") or []), default=0)


def blocks_of(row: dict[str, Any]) -> dict[str, Any]:
    """What a body meshed in blocks records of them (pure): how many blocks and cuts, and each
    block's axis, layers and quads of its section, in the engine's order."""
    blocks = list(row.get("blocks") or [])
    cuts = ((row.get("partition") or {}).get("cuts")) or []
    return {
        "count": len(blocks),
        "cuts": len(cuts),
        "each": [
            {
                "axis": [float(x) for x in b.get("axis") or []],
                "layers": int(b.get("layers") or 0),
                "sourceQuads": int(b.get("source_quads") or 0),
            }
            for b in blocks
        ],
    }


def _rung_words(rung: str) -> str:
    from mesh0_mesher.worker.quad_source import RUNG_WORDS

    return str(RUNG_WORDS.get(rung, rung))


#: A sweep's kind in the job log's words.
KIND_WORDS = {
    "one_to_one": "one-to-one",
    "stacked": "stacked",
    "revolve": "revolved",
    "blocks": "in blocks",
}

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


def _across_words(sweep: dict[str, Any]) -> str:
    across = sweep.get("across")
    if not across:
        return ""
    return f", about {across['got']} across its narrowest walls where {across['asked']} asked"


def _layers_words(sweep: dict[str, Any]) -> str:
    blocks = sweep.get("blocks")
    if blocks:
        cuts = int(blocks["cuts"])
        return (
            f"{blocks['count']} blocks, {cuts} cut{'' if cuts == 1 else 's'}, "
            f"up to {sweep['layers']} layers"
        )
    return f"{sweep['layers']} layers"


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
                f"body {e['tag']} ({KIND_WORDS[e['sweep'].get('kind', 'one_to_one')]}, "
                f"{e['elements']:,}, {_layers_words(e['sweep'])}{_across_words(e['sweep'])})"
                for e in swept
            )
        )
    for e in fell:
        parts.append(f"body {e['tag']} meshed with tetrahedra: {e['reason']['text']}")
    return "Mesh method: " + "; ".join(parts)
