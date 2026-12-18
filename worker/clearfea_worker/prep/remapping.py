# SPDX-License-Identifier: AGPL-3.0-or-later
"""The matcher between two preparations of one geometry (SPEC 3.4 rules 1 and 2, 3.8 rule 6;
M20.3d, ADR-228).

A new preparation runs this for every preparation its geometry's simulations are set up on: each
body, face and edge of the preparation mapped from is looked for in the new one, in the order of
SPEC 3.8 rule 6:

1. ``name``: a body whose name from the file only it has, on both sides, and whose volume is
   within the engine's size tolerance (a body cut in two keeps its name on one piece and is not
   matched by it);
2. ``tag``: the same tag, where the step left the entity as it was (its fingerprint still fits);
3. ``fingerprint``: the one entity of its type whose centre and size fit;
4. ``pieces``: the entities it was cut into (a split), of its type and radius, each inside its
   box, whose sizes add up to its size about its centre;
5. ``merged``: the one entity it and others of its type were joined into, the same test the other
   way round.

Before them, what the defeature steps of either preparation changed is followed (M20.10i,
ADR-294): each entity is walked back through its own preparation's records (topology.json's
``changes``) and forward through the new one's, so that a face a removed hole was cut from is
looked for as the face filled in, and a face of the hole is unmatched, never taken for a
look-alike. Only a record that names one entity alone is followed; a preparation without records
is matched exactly as before.

Rules 2 and 3 are the engine's re-mapping rules and tolerances (``mesh0_mesher.remap``: the centre
within 0.1 % of the model's diagonal and the size within 1 %, types compared without their
spelling differences, and of several look-alikes the one at the very same place). Every entity is
compared, not only those a step changed: a step's model is read again after it, so an imprint of
some bodies renumbers the bodies it did not touch. More than one fitting entity is ambiguous and
left to the user; none is unmatched. A preparation of a geometry imported before the engine has
no fingerprints for its bodies and edges: those keep their tag only while the counts are the same
(SPEC 3.4 rule 2b), else they are unmatched.

Pure: no Gmsh, no kernel. The topologies are ``topology.json`` documents, in metres.
"""

import json
import math
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from itertools import combinations
from typing import Any

from mesh0_mesher import remap as engine

#: The kinds of entity mapped, as topology.json lists them.
KINDS = ("bodies", "faces", "edges")

#: The engine's tolerances (``mesh0_mesher.remap``), used for every comparison here.
CENTRE_TOL = engine.CENTROID_TOL
SIZE_TOL = engine.SIZE_TOL

#: Pieces of one entity add up to it to the kernel's precision (its volumes of curved bodies agree
#: to about 1e-5), not to the 1 % a fingerprint is allowed to drift by: their sizes and their centre
#: are held to this, relative to the size and to the model's diagonal.
PIECES_TOL = 1e-4

#: At most this many entities inside an entity's box are tried as its pieces (every set of two or
#: more of them); with more, it is unmatched rather than guessed.
MAX_PIECE_CANDIDATES = 12

#: Two radii are the same surface's to this, relative.
RADIUS_TOL = 1e-6


@dataclass(frozen=True)
class Entity:
    """What the matcher knows of one body, face or edge."""

    tag: int
    #: The type without its spelling differences; "" where the topology records none.
    type: str
    #: Its centre in metres; None where the topology records no fingerprint for it.
    centre: tuple[float, float, float] | None
    size: float
    #: min x, y, z, max x, y, z in metres; None where the topology records none.
    box: tuple[float, float, float, float, float, float] | None
    name: str | None = None
    radius: float | None = None
    #: The bodies a face is on, the faces an edge bounds: entities of the kind mapped before it.
    owners: frozenset[int] = frozenset()

    def fingerprint(self) -> dict[str, Any]:
        """The engine's form of the fingerprint."""
        return {"type": self.type, "centroid": list(self.centre or ()), "size": self.size}


def _box(values: Sequence[float] | None) -> tuple[float, float, float, float, float, float] | None:
    if values is None or len(values) != 6:
        return None
    x0, y0, z0, x1, y1, z1 = (float(v) for v in values)
    return (x0, y0, z0, x1, y1, z1)


def _union(
    boxes: Iterable[tuple[float, ...] | None],
) -> tuple[float, float, float, float, float, float] | None:
    found = [b for b in boxes if b is not None]
    if not found:
        return None
    return (
        min(b[0] for b in found),
        min(b[1] for b in found),
        min(b[2] for b in found),
        max(b[3] for b in found),
        max(b[4] for b in found),
        max(b[5] for b in found),
    )


def _centre(values: Sequence[float] | None) -> tuple[float, float, float] | None:
    if values is None or len(values) != 3:
        return None
    x, y, z = (float(v) for v in values)
    return (x, y, z)


def entities(topology: Mapping[str, Any]) -> dict[str, dict[int, Entity]]:
    """The bodies, faces and edges of a topology.json by tag, with what the matcher compares.

    A face of a geometry imported before the engine (no fingerprint) is fingerprinted from its
    centroid, area and Gmsh type, which the topology has always recorded; a body or an edge of one
    has no centre and is matched by tag only.
    """
    faces: dict[int, Entity] = {}
    for face in topology.get("faces") or []:
        fp = face.get("fingerprint")
        faces[int(face["tag"])] = Entity(
            tag=int(face["tag"]),
            type=engine._loose_type(fp["type"] if fp else face.get("gmshType")),
            centre=_centre(fp["centre"] if fp else face.get("centroid")),
            size=float(fp["size"] if fp else face.get("area") or 0.0),
            box=_box(face.get("bbox")),
            radius=float(face["radius"]) if face.get("radius") is not None else None,
            owners=frozenset(int(b) for b in face.get("bodies") or []),
        )
    edges: dict[int, Entity] = {}
    for edge in topology.get("edges") or []:
        fp = edge.get("fingerprint")
        edges[int(edge["tag"])] = Entity(
            tag=int(edge["tag"]),
            type=engine._loose_type(fp["type"]) if fp else "",
            centre=_centre(fp["centre"]) if fp else None,
            size=float(fp["size"] if fp else edge.get("length") or 0.0),
            box=_box(edge.get("bbox")),
            owners=frozenset(int(f) for f in edge.get("faces") or []),
        )
    bodies: dict[int, Entity] = {}
    for body in topology.get("bodies") or []:
        fp = body.get("fingerprint")
        bodies[int(body["tag"])] = Entity(
            tag=int(body["tag"]),
            type=engine._loose_type(fp["type"]) if fp else "",
            centre=_centre(fp["centre"]) if fp else None,
            size=float(fp["size"] if fp else body.get("volume") or 0.0),
            box=_union(faces[t].box if t in faces else None for t in body.get("faces") or []),
            name=body.get("name") or None,
        )
    return {"bodies": bodies, "faces": faces, "edges": edges}


class _Grid:
    """The entities of one kind by where their centre is, in cells as wide as the centre tolerance,
    so a fingerprint is compared with its neighbours only (the engine compares it with all, which
    is minutes for a model of tens of thousands of faces)."""

    def __init__(self, items: Iterable[Entity], cell: float) -> None:
        self.cell = cell
        self.cells: dict[tuple[int, int, int], list[Entity]] = defaultdict(list)
        for item in items:
            if item.centre is not None:
                self.cells[self._key(item.centre)].append(item)

    def _key(self, point: Sequence[float]) -> tuple[int, int, int]:
        return (
            math.floor(point[0] / self.cell),
            math.floor(point[1] / self.cell),
            math.floor(point[2] / self.cell),
        )

    def near(self, point: Sequence[float]) -> list[Entity]:
        i, j, k = self._key(point)
        return [
            item
            for di in (-1, 0, 1)
            for dj in (-1, 0, 1)
            for dk in (-1, 0, 1)
            for item in self.cells.get((i + di, j + dj, k + dk), ())
        ]


def _same(a: Entity, b: Entity, diagonal: float) -> bool:
    """The engine's test: the same type, the centre within its tolerance, the size within 1 %."""
    if a.centre is None or b.centre is None:
        return False
    return engine.same_entity(a.fingerprint(), b.fingerprint(), diagonal)


def _inside(inner: Entity, outer: Entity, slack: float) -> bool:
    if inner.box is None or outer.box is None:
        return False
    return all(inner.box[i] >= outer.box[i] - slack for i in range(3)) and all(
        inner.box[i] <= outer.box[i] + slack for i in range(3, 6)
    )


def _same_radius(a: Entity, b: Entity) -> bool:
    if a.radius is None and b.radius is None:
        return True
    if a.radius is None or b.radius is None:
        return False
    return abs(a.radius - b.radius) <= RADIUS_TOL * max(a.radius, b.radius)


def _make_up(whole: Entity, parts: Sequence[Entity], diagonal: float) -> bool:
    """Whether parts, two or more, are the whole cut up: their sizes add up to its size and their
    centre (weighted by size) is its centre, to the kernel's precision."""
    if len(parts) < 2 or whole.centre is None or any(p.centre is None for p in parts):
        return False
    total = sum(p.size for p in parts)
    if total <= 0 or abs(total - whole.size) > PIECES_TOL * max(whole.size, total):
        return False
    centre = [sum(p.size * p.centre[i] for p in parts if p.centre) / total for i in range(3)]
    return math.dist(centre, whole.centre) <= PIECES_TOL * diagonal


def _pieces(whole: Entity, inside: Sequence[Entity], diagonal: float) -> list[Entity] | None:
    """The one set of two or more of ``inside`` that makes up ``whole``; None when there is none, or
    more than one, or too many entities to try."""
    if _make_up(whole, inside, diagonal):
        return list(inside)
    if len(inside) > MAX_PIECE_CANDIDATES:
        return None
    found: list[list[Entity]] = []
    for count in range(2, len(inside)):
        found += [list(c) for c in combinations(inside, count) if _make_up(whole, c, diagonal)]
        if len(found) > 1:
            return None
    return found[0] if found else None


def _row(
    tag: int, status: str, by: str | None, tags: Iterable[int] = (), candidates: Iterable[int] = ()
) -> dict[str, Any]:
    return {
        "tag": tag,
        "status": status,
        "by": by,
        "tags": sorted(tags),
        "candidates": sorted(candidates),
    }


def _unique_names(items: Iterable[Entity]) -> dict[str, Entity]:
    seen: dict[str, list[Entity]] = defaultdict(list)
    for item in items:
        if item.name:
            seen[item.name].append(item)
    return {name: found[0] for name, found in seen.items() if len(found) == 1}


#: For an entity of the preparation mapped from, the entities of the kind mapped before it that its
#: counterpart may be on (a face's bodies, an edge's faces), or None where that is not known.
Owners = Callable[[Entity], frozenset[int] | None]


def _no_owners(_: Entity) -> None:
    return None


def owners_from(rows: Sequence[Mapping[str, Any]]) -> Owners:
    """Where the entities on what ``rows`` mapped may be: on the images of all their owners, when
    every owner was matched; anywhere when one was not."""
    image = {
        int(r["tag"]): frozenset(int(t) for t in r["tags"])
        for r in rows
        if r["status"] == "matched"
    }

    def allowed(item: Entity) -> frozenset[int] | None:
        if not item.owners or any(o not in image for o in item.owners):
            return None
        return frozenset().union(*(image[o] for o in item.owners))

    return allowed


def _exact(a: Entity, b: Entity, diagonal: float) -> bool:
    """The same entity, not a look-alike near it: at the very same place (the engine's
    ``_coincides``, 1e-6 of the diagonal) and of the same size to the kernel's precision. An entity
    no step touched is read again exactly so; one a step cut a sliver off, or imprinted a small face
    on, is not, though it still fits within the engine's tolerances."""
    return (
        a.centre is not None
        and b.centre is not None
        and engine._coincides(a.fingerprint(), b.fingerprint(), diagonal)
        and abs(a.size - b.size) <= PIECES_TOL * max(a.size, b.size)
    )


# ---- what defeature steps changed (M20.10i, ADR-294) --------------------------------------------


def _recorded(item: Entity, recorded: Mapping[str, Any], diagonal: float) -> bool:
    """Whether a step's record (topology.json's ChangedEntity) is this entity: the same kernel's
    measures of the same shape, so held to the kernel's precision, not to the 1 % a fingerprint may
    drift by."""
    if item.centre is None or engine._loose_type(recorded["type"]) != item.type:
        return False
    size = float(recorded["size"])
    return math.dist(item.centre, recorded["centre"]) <= PIECES_TOL * diagonal and abs(
        item.size - size
    ) <= PIECES_TOL * max(item.size, size)


def _as_recorded(item: Entity, recorded: Mapping[str, Any]) -> Entity:
    return replace(
        item,
        centre=_centre(recorded["centre"]),
        size=float(recorded["size"]),
        box=_box(recorded["bbox"]),
    )


def _one_to_one(
    states: Mapping[int, Entity],
    records: Sequence[Mapping[str, Any]],
    side: str,
    diagonal: float,
) -> dict[int, Mapping[str, Any]]:
    """The records of one step that name one entity of ``states`` alone, by their ``side`` ("was",
    or any of "became"), and that entity is named by no other record of the step: two coincident
    faces of two bodies, which the record cannot tell apart, follow nothing."""
    grid = _Grid(states.values(), max(PIECES_TOL * diagonal, 1e-300))
    named: dict[int, list[Mapping[str, Any]]] = defaultdict(list)
    for record in records:
        sides = [record["was"]] if side == "was" else list(record["became"])
        found = {
            item.tag
            for print_ in sides
            for item in grid.near(print_["centre"])
            if _recorded(item, print_, diagonal)
        }
        if len(found) == 1:
            named[found.pop()].append(record)
    return {tag: found[0] for tag, found in named.items() if len(found) == 1}


#: The power of a scale step's factor each kind's size goes by (M20.14, ADR-306): a body's size
#: is its volume, a face's its area, an edge's its length.
SIZE_POWER = {"bodies": 3, "faces": 2, "edges": 1}


def _scaled(item: Entity, factor: float, power: int) -> Entity:
    """The entity where a scale about the origin by ``factor`` puts it: its centre, box and radius
    times the factor, its size times the factor to ``power``."""
    return replace(
        item,
        centre=_centre([c * factor for c in item.centre]) if item.centre is not None else None,
        size=item.size * factor**power,
        box=_box([v * factor for v in item.box]) if item.box is not None else None,
        radius=item.radius * factor if item.radius is not None else None,
    )


def _scale_of(changes: Sequence[Mapping[str, Any]]) -> float:
    """The factor the scale records of ``changes`` multiply every length by, 1 for none."""
    return math.prod(float(step["factor"]) for step in changes if "factor" in step)


def follow_changes(
    old: Mapping[int, Entity],
    kind: str,
    back: Sequence[Mapping[str, Any]],
    forward: Sequence[Mapping[str, Any]],
    diagonal: float,
) -> tuple[dict[int, Entity], frozenset[int]]:
    """Each entity of ``old`` (one kind) as the new preparation should hold it, and the tags of
    those the new preparation's steps removed.

    Both preparations are of one geometry, so both recipes start from the same model. An entity is
    walked back through what the defeature steps of its own preparation changed (``back``, the
    StepChanges of its topology), to what it was before them, then forward through the new
    preparation's (``forward``): a face a hole was cut from is the face filled in, and a face of
    the hole is removed. A step's record is followed only where it names the entity alone (an
    entity joined from several stays as it is, for the matcher's merges); going forward, an entity
    the step cut into pieces becomes what its pieces make up together, which the matcher's pieces
    find, and going back stays as it is. An entity no record names is as it was, so a preparation
    without changes is matched exactly as before. A scale step's record (M20.14, ADR-306) is its
    factor alone: every entity is scaled back by it, or on by it, about the origin.
    """
    states = dict(old)
    removed: set[int] = set()
    for step in reversed(back):
        if "factor" in step:
            back_by = 1.0 / float(step["factor"])
            states = {t: _scaled(e, back_by, SIZE_POWER[kind]) for t, e in states.items()}
            continue
        for tag, record in _one_to_one(states, step[kind], "became", diagonal).items():
            if len(record["became"]) == 1:
                states[tag] = _as_recorded(states[tag], record["was"])
    for step in forward:
        if "factor" in step:
            on_by = float(step["factor"])
            states = {t: _scaled(e, on_by, SIZE_POWER[kind]) for t, e in states.items()}
            continue
        live = {t: e for t, e in states.items() if t not in removed}
        named = _one_to_one(live, step[kind], "was", diagonal)
        # Entities the step joined into one (the kernel records each as changed into the same
        # entity, measured once) are left for the matcher's merges.
        into = Counter(_key(r["became"][0]) for r in named.values() if len(r["became"]) == 1)
        for tag, record in named.items():
            if not record["became"]:
                removed.add(tag)
            elif len(record["became"]) == 1 and into[_key(record["became"][0])] == 1:
                states[tag] = _as_recorded(states[tag], record["became"][0])
            elif len(record["became"]) > 1:
                # Cut into pieces that need not add up to it: a face a fix of interferences both
                # trimmed and divided (a bar sunk across a plate's top, a bolt's head imprinted on
                # it), whose pieces the matcher then finds as the pieces of what the record says
                # they make up together. A defeature's pieces that add up to the face are the
                # face again, so they are matched as before.
                states[tag] = _as_recorded(states[tag], _together(record["became"]))
    return states, frozenset(removed)


def _together(pieces: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Recorded entities taken as one: their sizes added, their centre weighted by size, their
    boxes joined (ChangedEntity's shape)."""
    total = math.fsum(float(p["size"]) for p in pieces)
    weight = total if total > 0 else 1.0
    return {
        "type": pieces[0]["type"],
        "size": total,
        "centre": [
            math.fsum(float(p["size"]) * p["centre"][i] for p in pieces) / weight for i in range(3)
        ],
        "bbox": [
            min(float(p["bbox"][i]) for p in pieces)
            if i < 3
            else max(float(p["bbox"][i]) for p in pieces)
            for i in range(6)
        ],
    }


def _key(recorded: Mapping[str, Any]) -> str:
    """One recorded entity, as the kernel measured it: the same entity twice is the same text."""
    return json.dumps(recorded, sort_keys=True)


def match_kind(
    old: Mapping[int, Entity],
    new: Mapping[int, Entity],
    diagonal: float,
    *,
    by_name: bool = False,
    owners: Owners = _no_owners,
    removed: frozenset[int] = frozenset(),
) -> list[dict[str, Any]]:
    """The rows for every entity of ``old`` (one kind), in its order (EntityMatch). An entity whose
    owners are known is looked for only among the entities on one of their images: a face of one
    body is never taken for the face of another body it lies against.

    In four passes, so that a loose fit never takes what is more surely another's:

    1. exact: the entity at the very same place and of the same size (its own tag first);
    2. pieces: of the rest, an entity the new entities make up exactly, which wins over a loose
       one-to-one fit (a body cut 0.3 mm from its end still fits its large piece within 1 %);
    3. merged: one new entity that several of the rest make up exactly;
    4. loose: what still fits within the engine's tolerances and nothing took; one fit is matched
       (by tag when it has the tag), several are ambiguous.

    Last, two entities matched one-to-one onto the same new entity are both ambiguous: neither is
    sure. An entity in ``removed``, which a step of the new preparation removed, is unmatched and
    never taken for a look-alike.
    """
    rows: dict[int, dict[str, Any]] = {t: _row(t, "unmatched", None) for t in old if t in removed}
    claimed: set[int] = set()
    grid = _Grid(new.values(), CENTRE_TOL * diagonal)

    def on_owners(item: Entity, candidate: Entity) -> bool:
        allowed = owners(item)
        return allowed is None or not candidate.owners.isdisjoint(allowed)

    if by_name:
        new_names = _unique_names(new.values())
        for name, item in _unique_names(old.values()).items():
            found = new_names.get(name)
            if (
                item.tag not in rows
                and found is not None
                and found.type == item.type
                and abs(found.size - item.size) <= SIZE_TOL * max(found.size, item.size)
            ):
                rows[item.tag] = _row(item.tag, "matched", "name", [found.tag])
                claimed.add(found.tag)
    same_count = len(old) == len(new)
    # Pass 1: exact. What is left keeps its loose fits for pass 4.
    loose: dict[int, list[Entity]] = {}
    for item in old.values():
        if item.tag in rows:
            continue
        if item.centre is None:
            # Before the engine: no fingerprint, so the tag holds only where nothing was added or
            # taken away (SPEC 3.4 rule 2b).
            if same_count and item.tag in new:
                rows[item.tag] = _row(item.tag, "matched", "tag", [item.tag])
                claimed.add(item.tag)
            else:
                rows[item.tag] = _row(item.tag, "unmatched", None)
            continue
        fits = [
            c for c in grid.near(item.centre) if _same(item, c, diagonal) and on_owners(item, c)
        ]
        exact = [c for c in fits if _exact(item, c, diagonal)]
        here = new.get(item.tag)
        if here is not None and here in exact:
            rows[item.tag] = _row(item.tag, "matched", "tag", [item.tag])
            claimed.add(item.tag)
        elif len(exact) == 1:
            rows[item.tag] = _row(item.tag, "matched", "fingerprint", [exact[0].tag])
            claimed.add(exact[0].tag)
        elif exact:
            # Two at the very same place, such as concentric cylinders of one size.
            rows[item.tag] = _row(item.tag, "ambiguous", None, candidates=[c.tag for c in exact])
            claimed.update(c.tag for c in exact)
        else:
            loose[item.tag] = fits
    slack = CENTRE_TOL * diagonal
    # Pass 2: the pieces an entity was cut into. None of them is the whole any more, so none was
    # taken in pass 1; a loose fit is tried among them, as the large piece it is.
    left = [c for c in new.values() if c.tag not in claimed and c.centre is not None]
    unfound: list[Entity] = []
    for tag in loose:
        item = old[tag]
        inside = [
            c
            for c in left
            if c.tag not in claimed
            and c.type == item.type
            and _same_radius(c, item)
            and _inside(c, item, slack)
            and on_owners(item, c)
        ]
        parts = _pieces(item, inside, diagonal)
        if parts is not None:
            rows[item.tag] = _row(item.tag, "matched", "pieces", [c.tag for c in parts])
            claimed.update(c.tag for c in parts)
        else:
            unfound.append(item)
    # Pass 3: the one entity several were joined into.
    for whole in left:
        if whole.tag in claimed:
            continue
        inside = [
            item
            for item in unfound
            if item.tag not in rows
            and item.type == whole.type
            and _same_radius(item, whole)
            and _inside(item, whole, slack)
            and on_owners(item, whole)
        ]
        parts = _pieces(whole, inside, diagonal)
        if parts is not None:
            for item in parts:
                rows[item.tag] = _row(item.tag, "matched", "merged", [whole.tag])
            claimed.add(whole.tag)
    # Pass 4: loose fits that nothing above took.
    for item in unfound:
        if item.tag in rows:
            continue
        fits = [c for c in loose[item.tag] if c.tag not in claimed]
        if len(fits) == 1:
            by = "tag" if fits[0].tag == item.tag else "fingerprint"
            rows[item.tag] = _row(item.tag, "matched", by, [fits[0].tag])
        elif fits:
            rows[item.tag] = _row(item.tag, "ambiguous", None, candidates=[c.tag for c in fits])
        else:
            rows[item.tag] = _row(item.tag, "unmatched", None)
    # Two entities on one: neither is sure, so both are the user's to choose.
    onto: dict[int, list[int]] = defaultdict(list)
    for row in rows.values():
        if row["status"] == "matched" and row["by"] in ("name", "tag", "fingerprint"):
            onto[row["tags"][0]].append(row["tag"])
    for target, sources in onto.items():
        if len(sources) > 1:
            for tag in sources:
                rows[tag] = _row(tag, "ambiguous", None, candidates=[target])
    return [rows[tag] for tag in old]


def map_preparations(
    old: Mapping[str, Any], new: Mapping[str, Any], from_preparation_id: str
) -> dict[str, Any]:
    """The mapping from preparation ``old`` to ``new`` (PreparationMapping), both topology.json:
    bodies first, then faces on the bodies' images, then edges on the faces' images."""
    # What defeature steps changed, followed first (M20.10i), and what scale steps scaled (M20.14):
    # back through the old preparation's, forward through the new one's.
    back, forward = old.get("changes") or [], new.get("changes") or []
    # Entities are compared where the new preparation has them, so the old preparation's size is
    # taken there too, through the scale records: a model scaled by 0.001 is compared at a
    # thousandth of its old size, not at a tolerance a thousand times its own (second read of
    # M20.14: a face cut after a scale down was left unmatched).
    ratio = _scale_of(forward) / _scale_of(back)
    diagonal = max(float(old.get("size") or 0.0) * ratio, float(new.get("size") or 0.0)) or 1.0
    before, after = entities(old), entities(new)
    # An entity as the old preparation holds it, for the second look below, put where the new
    # preparation's scale has it: unscaled, a model scaled down is a speck at the origin whose
    # faces add nothing to an area, and were taken for pieces of a face they never were.
    as_stored = {
        kind: {t: _scaled(e, ratio, SIZE_POWER[kind]) for t, e in before[kind].items()}
        if ratio != 1.0
        else dict(before[kind])
        for kind in KINDS
    }
    gone: dict[str, frozenset[int]] = {kind: frozenset() for kind in KINDS}
    if back or forward:
        for kind in KINDS:
            before[kind], gone[kind] = follow_changes(before[kind], kind, back, forward, diagonal)

    def matched(kind: str, **options: Any) -> list[dict[str, Any]]:
        rows = match_kind(before[kind], after[kind], diagonal, removed=gone[kind], **options)
        # An entity the records moved to a shape the new preparation does not hold is looked for
        # again as the old preparation holds it: two recipes that make the same model with their
        # steps in another order (a split before a defeature, or after it) record different
        # models between their steps, so following one's records back leaves an entity where the
        # other's never go (second read of M20.10i).
        again = {
            int(r["tag"])
            for r in rows
            if r["status"] == "unmatched"
            and int(r["tag"]) not in gone[kind]
            and before[kind][int(r["tag"])] != as_stored[kind][int(r["tag"])]
        }
        if not again:
            return rows
        states = {t: as_stored[kind][t] if t in again else e for t, e in before[kind].items()}
        return match_kind(states, after[kind], diagonal, removed=gone[kind], **options)

    bodies = matched("bodies", by_name=True)
    faces = matched("faces", owners=owners_from(bodies))
    edges = matched("edges", owners=owners_from(faces))
    return {
        "version": 1,
        "fromPreparationId": from_preparation_id,
        "bodies": bodies,
        "faces": faces,
        "edges": edges,
    }


def counted(mapping: Mapping[str, Any]) -> dict[str, Any]:
    """The mapping's rows by status, per kind (MappingSummary)."""
    out: dict[str, Any] = {"fromPreparationId": mapping["fromPreparationId"]}
    for kind in KINDS:
        counts = {"matched": 0, "ambiguous": 0, "unmatched": 0}
        for row in mapping[kind]:
            counts[row["status"]] += 1
        out[kind] = counts
    return out
