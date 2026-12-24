# SPDX-License-Identifier: AGPL-3.0-or-later
"""ClearFEA's child that applies a prep recipe (SPEC 3.8 rules 4 and 5; M20.3b, ADR-221).

Usage: ``python -m clearfea_worker.prep.apply <job_dir>``, after the adapter (`preparing.py`) has
written ``prepare.json`` into the job folder. The geometry's STEP file is read the way the import
reads it (the engine's kernel, handed to Gmsh with its verified tag map, in metres, with the heal
step's options), and then each step is applied in order:

- split: the engine's own split (a plane through a point, cut with the body), then each side
  given faces of its own, so two sides that are kept touch at the cut and are bonded as touching
  bodies are (ADR-059);
- imprint: the bodies are cut by each other within the step's tolerance (OpenCASCADE's general
  fuse, through Gmsh), so the part two bodies share is a face of its own on both sides, and then
  each body is given its own faces again; bodies that overlap are refused;
- share topology: the bodies of each group are cut by each other with no tolerance (the general
  fuse again), so the faces where they meet exactly become faces both bodies own, meshed once
  with common nodes and never bonded (SPEC 3.3, 7.1; M20.6b, ADR-238); a group refuses bodies
  that overlap, that lie on each other within the bond tolerance where they do not meet exactly,
  that touch no other body of the group, and a body in two groups;
- suppress body: the bodies leave the model;
- face split (M20.14, ADR-306): the faces listed cut along a plane on the engine's kernel, each
  body alone, so each face becomes its pieces on either side and the bodies stay whole;
- scale (M20.14, ADR-306): the model scaled about the origin by the kernel's similarity transform,
  every entity keeping its tag;
- leave loose faces (M20.22, ADR-243): the faces of the file in no solid, which the model as read
  already lacks, are left out by the user's choice; the model is unchanged, and the step fails
  when the file has no such face. The check of the preparation then blocks on them no more;
- fix interferences (M22.13, ADR-333): where two bodies overlap, the smaller subtracted from the
  larger on the engine's kernel, then the two imprinted on each other as the Imprint step does,
  so they meet face to face and are bonded; the check of the preparation finds no interference.

Before the steps, a geometry imported since M20.26 has its touching bodies imprinted (SPEC 3.3,
7.1; ADR-253): `imprint_base` cuts the bodies as read by each other within the import's detection
tolerance, as the imprint step does, and keeps the cut only where it changes no body. The import
runs this child with a recipe of no steps to make its own model, and every later reading of the
file (a prepare job, the mesh job of a first preparation) repeats it, so the model the steps act
on is the model as imported.

After every step the model is written as a BREP file and read again by the engine's own route,
which numbers its entities in order and verifies the hand-over: the model a step acts on is
always the model the steps before it make as a preparation, with that preparation's tags. So a
step's target tags are hints in the preparation it was chosen on, and what a step removes is
named by those tags. Reading a BREP back this way keeps every tag of an imported model (measured
on every example and corpus part, ADR-221), so a recipe of no steps is the import.

Writes ``applied.json``: each step's outcome, the model's counts, the body names, the rows of the
last model (for the hand-over check against the engine's report of it), and, unless the job is a
preview, ``model.brep``, the preparation's model. Events go to stdout as JSON lines (`child.py`).
"""

import json
import math
import os
import sys
import tempfile
import traceback
from collections.abc import Iterable, Iterator, Mapping, Sequence
from pathlib import Path
from typing import Any

from ..geometry.bonds import ON_FACE_FRACTION, bond_tolerance
from ..geometry.importer import GAP_ROUND_OFF, body_name, topology
from ..geometry.importer import _bbox as bounding_box
from ..spec.geometry_schema import UnitReading
from ..spec.prep_recipe_schema import (
    CollapseEdgesStep,
    DefeatureStep,
    FaceSplitStep,
    FixInterferencesStep,
    HealStep,
    ImprintStep,
    LeaveLooseFacesStep,
    MergeFacesStep,
    PrepRecipe,
    RecipeTarget,
    ScaleStep,
    ShareTopologyStep,
    SplitStep,
    SuppressBodyStep,
)
from . import kernel_facts
from .child import emit
from .handover import RTOL
from .recipe import WORDS, find
from .report import left_out

#: The adapter's input to this child, in the job folder.
APPLY_INPUT = "prepare.json"
#: What this child writes, in the job folder.
APPLIED = "applied.json"
#: The preparation's model, in the job folder.
MODEL = "model.brep"
#: An imprint's tolerance is refused from this fraction of the model's diagonal: a tolerance that
#: large would merge features of the bodies themselves, or, larger still, imprint nothing.
IMPRINT_TOLERANCE_LIMIT = 0.01
#: A cut of bodies by each other (the import's imprint, M20.26, ADR-253; the Imprint and Share
#: steps since M20.54, ADR-300) changes no body's volume by more than this fraction of it, or it
#: has gone wrong: a body lost a piece, or came out inside out. A gap closed by moving a face is
#: found by measuring where the faces two bodies share lie (`_moved`), not by the volume: the
#: kernel's volume of a curved body differs by up to 2.3e-5 of it between one cut and another
#: that moves nothing (the nozzle of acceptance case A cut by a plane), so the 1e-6 the steps held
#: bodies to until M20.54 (ADR-221) refused assemblies that meet exactly, case A among them. The
#: net is tighter than the 0.5 % of the mesh's own volume check (`volumes.VOLUME_LIMIT`), which
#: compares a mesh with the body after the cut and so cannot see a cut that changed the body.
IMPORT_VOLUME_RTOL = 1e-3
#: The Gmsh option that sets the fuzzy value of OpenCASCADE's boolean operations.
BOOLEAN_TOLERANCE = "Geometry.ToleranceBoolean"
#: The preparation's model before any step, where the reading of the file imprinted it (M20.26).
BASE_MODEL = "base.brep"
#: Points tried in each direction of a face's parameters to find one on the face (`_point_on`).
FACE_SAMPLES = 7


class StepFailed(Exception):
    """A step that cannot be applied to this model; the message says why, for the user. ``found``:
    what the step's outcome lists of it, a defeature's features that all stayed (M24.41)."""

    def __init__(self, message: str, found: Mapping[str, Any] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.found = dict(found or {})


class Failure(Exception):
    def __init__(self, category: str, cause: str, message: str) -> None:
        super().__init__(message)
        self.category = category
        self.cause = cause
        self.message = message


def _quiet(text: str, level: str = "info") -> None:
    return None


# ---- the model ---------------------------------------------------------------------------------


def _diagonal(gmsh: Any) -> float:
    box = gmsh.model.getBoundingBox(-1, -1)
    return math.dist(box[:3], box[3:]) or 1.0


def found_rows(rows: Mapping[str, Sequence[Mapping[str, Any]]]) -> dict[str, list[dict[str, Any]]]:
    """The model's bodies, faces and edges as a target's fingerprint is compared with them."""

    owners: dict[str, dict[int, set[int]]] = {"faces": {}, "edges": {}}
    for body in rows["bodies"]:
        for kind, key in (("faces", "face_tags"), ("edges", "edge_tags")):
            for tag in body.get(key) or []:
                owners[kind].setdefault(int(tag), set()).add(int(body["tag"]))

    def of(kind: str, size: str, type_: str | None) -> list[dict[str, Any]]:
        return [
            {
                "tag": int(r["tag"]),
                "type": type_ or str(r["type"]),
                "size": float(r[size]),
                "centre": [float(c) for c in r["centroid"]],
                # The bodies the entity belongs to: two bodies' coincident faces and edges are
                # told apart by them.
                "bodies": sorted(
                    {int(r["tag"])} if kind == "bodies" else owners[kind].get(int(r["tag"]), set())
                ),
            }
            for r in rows[kind]
        ]

    return {
        "bodies": of("bodies", "volume", "solid"),
        "faces": of("faces", "area", None),
        "edges": of("edges", "length", None),
    }


def counts(
    rows: Mapping[str, Sequence[Mapping[str, Any]]], size: float = math.inf
) -> dict[str, int]:
    """Bodies, faces and edges as topology.json counts them (`geometry.importer.edges`): an edge
    of no length is not one of its edges, and in a model of ``size`` neither is an edge with which
    the STEP reader closed a gap (M20.45, ADR-281). A step's counts give the size, so that they
    are those of the model the panel shows beside them (M24.41)."""
    return {
        "bodies": len(rows["bodies"]),
        "faces": len(rows["faces"]),
        "edges": sum(
            1
            for e in rows["edges"]
            if float(e["length"]) > 0
            and not (e["type"] == "Unknown" and float(e["length"]) > GAP_ROUND_OFF * size)
        ),
    }


def volume(rows: Mapping[str, Sequence[Mapping[str, Any]]]) -> float:
    return math.fsum(float(b["volume"]) for b in rows["bodies"])


def _same(a: Mapping[str, Any], b: Mapping[str, Any], diagonal: float) -> bool:
    """The same entity, to the hand-over's 1e-9: what a step left as it was."""
    if a["type"] != b["type"]:
        return False
    sa, sb = a["size"], b["size"]
    if abs(sa - sb) > RTOL * max(abs(sa), abs(sb), 1e-300):
        return False
    return math.dist(a["centre"], b["centre"]) <= RTOL * diagonal


def removed(
    before: dict[str, list[dict[str, Any]]],
    after: dict[str, list[dict[str, Any]]],
    diagonal: float,
    origin: Mapping[int, int | None],
) -> dict[str, list[int]]:
    """The entities of ``before`` that ``after`` does not hold as they were, by their tags.

    ``origin`` gives each body of ``after`` the body of ``before`` it comes from (None for none).
    An entity is held as it was when an entity of ``after`` is the same to the hand-over's 1e-9
    and belongs to the bodies that came from the ones it belonged to. So where bodies touch, the
    face or edge of each is its own: a body suppressed beside another takes its own coincident
    edges away, never its neighbour's. Paired one to one, the same tag first.
    """
    gone: dict[str, list[int]] = {}
    for kind in ("bodies", "faces", "edges"):
        left = list(before[kind])
        for b in sorted(after[kind], key=lambda r: int(r["tag"])):
            from_bodies = sorted({origin.get(t) for t in b["bodies"]}, key=lambda t: (t is None, t))
            twins = [a for a in left if _same(a, b, diagonal) and list(a["bodies"]) == from_bodies]
            if twins:
                twin = next((a for a in twins if int(a["tag"]) == int(b["tag"])), twins[0])
                left.remove(twin)
        gone[kind] = sorted(int(a["tag"]) for a in left)
    return gone


def _resolve(target: RecipeTarget, rows: list[dict[str, Any]], diagonal: float, what: str) -> int:
    found = find(target, rows, diagonal)
    if found.status == "found":
        assert found.tag is not None
        return found.tag
    if found.status == "ambiguous":
        raise StepFailed(
            f"More than one {what} looks like the one this step names "
            f"({', '.join(str(t) for t in found.candidates)}); choose it again."
        )
    raise StepFailed(
        f"The {what} this step names was not found in the model (it was {what} {target.tag} "
        "where the step was made); choose it again."
    )


def separate(gmsh: Any, bodies: Sequence[int]) -> list[int]:
    """Each body given faces of its own, in order: a face two of them shared becomes one face of
    each. Copied one at a time, since a copy of several keeps what they share."""
    occ = gmsh.model.occ
    copies = [occ.copy([(3, tag)])[0][1] for tag in bodies]
    occ.remove([(3, tag) for tag in bodies], recursive=True)
    occ.synchronize()
    return copies


def _not_shared(gmsh: Any, bodies: Sequence[int], what: str) -> None:
    """Refuses a step that would give ``bodies`` faces of their own again where an earlier
    share-topology step made a face of two bodies (M20.6b): the group would silently be bonded
    instead."""
    inside = set(bodies)
    for _, face in gmsh.model.getEntities(2):
        owners = sorted({int(b) for b in gmsh.model.getAdjacencies(2, face)[0]})
        if len(owners) > 1 and inside & set(owners):
            body = min(inside & set(owners))
            other = next(b for b in owners if b != body)
            raise StepFailed(
                f"Body {body} shares a face with body {other} (share topology, an earlier step). "
                f"{what} would give it faces of its own again, so the two would be bonded "
                "instead of sharing the face. Put this step before the share-topology step."
            )


# ---- the steps ---------------------------------------------------------------------------------


def split(
    gmsh: Any, step: SplitStep, rows: dict[str, list[dict[str, Any]]], diagonal: float, engine: Any
) -> tuple[dict[int, int], dict[str, Any]]:
    """The engine's split of one body, as the engine's recipe has it (``engine``, its step of the
    same id), on the body the workbench found by the target's fingerprint; then the sides that
    are kept, each with faces of its own."""
    from mesh0_mesher.worker.operations import split_body

    tag = _resolve(step.body, rows["bodies"], diagonal, "body")
    _not_shared(gmsh, [tag], "A split")
    operation = {
        "id": engine.id,
        "kind": "split",
        "body": {"tag": tag},
        "point": list(engine.point),
        "normal": list(engine.normal),
        "keep": engine.keep,
    }
    result = split_body(operation, 1.0)
    if result["status"] == "missed":
        raise StepFailed(f"The plane does not cut body {tag}.")
    if result["status"] != "applied":
        raise StepFailed(result.get("message") or f"The split of body {tag} failed.")
    pieces = [int(p) for p in result["pieces"]]
    if len(pieces) > 1:
        pieces = separate(gmsh, pieces)
    return {piece: tag for piece in pieces}, {}


def imprint(
    gmsh: Any,
    step: ImprintStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """The bodies cut by each other where they meet, then each with its own faces again. Bodies
    within the tolerance of each other must meet exactly: the step fails where two overlap, or
    where closing a gap between them would move a face (`_moved`, as the import measures it)."""
    occ = gmsh.model.occ
    if step.bodies:
        targets = list(
            dict.fromkeys(_resolve(t, rows["bodies"], diagonal, "body") for t in step.bodies)
        )
    else:
        targets = [int(b["tag"]) for b in rows["bodies"]]
    if len(targets) < 2:
        raise StepFailed("Imprint needs at least two bodies.")
    _not_shared(gmsh, targets, "An imprint")
    if step.tolerance >= IMPRINT_TOLERANCE_LIMIT * diagonal:
        raise StepFailed(
            f"The imprint tolerance is too large for this model: it must be under "
            f"{IMPRINT_TOLERANCE_LIMIT:.0%} of the model's size (the diagonal of its box). "
            "Imprint is for bodies that touch; lower the tolerance."
        )
    # Cut as the import cuts (M20.54, ADR-300): copies of the bodies cut at the tolerance are only
    # looked at, to see whether two bodies within it overlap or stand a gap apart that the cut
    # would close by moving a face; the cut that is kept is made with no tolerance, which joins
    # what coincides and moves nothing. A body's volume is held only to the net of a cut gone
    # wrong (IMPORT_VOLUME_RTOL).
    # Where a face the cut shares lies against the bodies as read is measured as the import
    # measures it, never more finely than a thousandth of the bonds' tolerance: the cut kept, with
    # no tolerance, joins faces the kernel's own precision apart (up to about 0.2 micrometres)
    # whatever the step's tolerance, so a finer measure would refuse bodies that meet as well as
    # the kernel can tell, and lowering the tolerance, as the refusal says, would never help.
    measure = max(float(step.tolerance), bond_tolerance(diagonal))
    before = {int(t) for _, t in gmsh.model.getEntities(3)}
    try:
        _cut_copies(gmsh, targets, float(step.tolerance), measure)
    except _NotCut as not_cut:
        raise StepFailed(_IMPRINT_REFUSED[not_cut.why]) from None
    finally:
        occ.synchronize()
        made = [(3, t) for _, t in gmsh.model.getEntities(3) if int(t) not in before]
        if made:
            occ.remove(made, recursive=True)
        occ.synchronize()
    try:
        images, shared = _cut_copies(gmsh, targets, 0.0, measure)
    except _NotCut as not_cut:
        raise StepFailed(_IMPRINT_REFUSED[not_cut.why]) from None
    occ.remove([(3, t) for t in targets], recursive=True)
    occ.synchronize()
    copies = separate(gmsh, images)
    return dict(zip(copies, targets, strict=True)), {"interfaces": shared}


#: Why the Imprint step refuses, by the reason of `_cut_copies`.
_IMPRINT_REFUSED = {
    "overlap": (
        "Two of the bodies overlap, so they cannot be imprinted: imprint is for bodies that "
        "touch. Remove the overlap first."
    ),
    "gap": (
        "Imprinting at this tolerance would close a gap between bodies that do not touch, and "
        "move their faces to do it. Lower the tolerance below the gap, or close the gap in your "
        "CAD system."
    ),
    "failed": (
        "The bodies could not be cut by each other without changing one of them. Check the "
        "geometry (Check geometry), or imprint fewer bodies at a time."
    ),
}


def suppress(
    gmsh: Any,
    step: SuppressBodyStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """The bodies leave the model."""
    tags = list(dict.fromkeys(_resolve(t, rows["bodies"], diagonal, "body") for t in step.bodies))
    if len(tags) >= len(rows["bodies"]):
        raise StepFailed(
            "A preparation needs at least one body: this step would suppress every body."
        )
    gmsh.model.occ.remove([(3, t) for t in tags], recursive=True)
    gmsh.model.occ.synchronize()
    return {}, {}


def _shared_faces(gmsh: Any, bodies: Sequence[int]) -> dict[int, list[int]]:
    """Each face that two of ``bodies`` share, with the two bodies."""
    inside = set(bodies)
    shared: dict[int, list[int]] = {}
    for _, face in gmsh.model.getEntities(2):
        owners = sorted(set(int(b) for b in gmsh.model.getAdjacencies(2, face)[0]) & inside)
        if len(owners) == 2:
            shared[int(face)] = owners
    return shared


def share(
    gmsh: Any,
    step: ShareTopologyStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """Each group's bodies cut by each other with no tolerance (OpenCASCADE's general fuse,
    through Gmsh), so where two of them touch they have one face between them, which the mesh
    job then meshes once: the group is meshed with common nodes there and no bond joins its
    bodies (SPEC 3.3, 7.1). Bodies of different groups, and bodies in no group, keep faces of
    their own and stay bonded."""
    from mesh0_mesher.worker.groups import contact_faces

    from ..geometry.bonds import bond_tolerance

    occ = gmsh.model.occ
    groups: list[list[int]] = []
    owner: dict[int, int] = {}
    for number, group in enumerate(step.groups, start=1):
        tags = list(dict.fromkeys(_resolve(t, rows["bodies"], diagonal, "body") for t in group))
        if len(tags) < 2:
            raise StepFailed(f"Group {number} names one body only; a group needs two or more.")
        for tag in tags:
            if tag in owner:
                raise StepFailed(
                    f"Body {tag} is in groups {owner[tag]} and {number}; a body shares "
                    "topology with one group only."
                )
            owner[tag] = number
        groups.append(tags)

    origin: dict[int, int] = {}
    interfaces = 0
    # Where two bodies of a group touch is measured as the import measures it (M20.54, ADR-300):
    # a face the cut makes of two bodies lies on both as read within ON_FACE_FRACTION of the
    # bonds' tolerance, or the kernel closed a gap by moving a face (it joins faces up to about
    # 0.2 micrometres apart). A body's volume is held only to the net of a cut gone wrong.
    touch = bond_tolerance(diagonal)
    for number, tags in enumerate(groups, start=1):
        before = {int(t) for _, t in gmsh.model.getEntities(3)}
        try:
            # Looked at on copies, then dropped: the cut kept is made on the bodies themselves
            # below, the same cut, so that every body keeps its number.
            _cut_copies(gmsh, tags, 0.0, touch)
        except _NotCut as not_cut:
            raise StepFailed(
                (
                    f"A body of group {number} overlaps another, so they cannot share "
                    "topology: sharing is for bodies that touch. Remove the overlap first."
                )
                if not_cut.why == "overlap"
                else (
                    f"The bodies of group {number} do not meet exactly: sharing topology would "
                    "close a gap too small to see by moving a face, or the bodies could not be "
                    "cut by each other. Make them meet exactly in your CAD system, or leave one "
                    "of them out of the group, where it stays bonded."
                )
            ) from None
        finally:
            occ.synchronize()
            made = [(3, t) for _, t in gmsh.model.getEntities(3) if int(t) not in before]
            if made:
                occ.remove(made, recursive=True)
            occ.synchronize()
        tolerance = gmsh.option.getNumber(BOOLEAN_TOLERANCE)
        gmsh.option.setNumber(BOOLEAN_TOLERANCE, 0.0)
        try:
            _, mapped = occ.fragment([(3, tags[0])], [(3, t) for t in tags[1:]])
            occ.synchronize()
        finally:
            gmsh.option.setNumber(BOOLEAN_TOLERANCE, tolerance)
        images: list[int] = []
        for tag, pieces in zip(tags, mapped[: len(tags)], strict=True):
            solids = [t for d, t in pieces if d == 3]
            if len(solids) != 1:
                raise StepFailed(
                    f"Body {tag} overlaps another body of group {number}, so they cannot share "
                    "topology: sharing is for bodies that touch. Remove the overlap first."
                )
            images.append(solids[0])
        shared = _shared_faces(gmsh, images)
        # Faces of two bodies of the group that lie on each other but were not made one face:
        # they touch as a bond would find them, without meeting exactly.
        # Measured with the bonds' tolerance as the boolean's fuzzy value, which finds the common
        # part of two faces that lie that close (the model itself is not changed by it).
        for i, a in enumerate(images):
            for b in images[i + 1 :]:
                tolerance = gmsh.option.getNumber(BOOLEAN_TOLERANCE)
                gmsh.option.setNumber(BOOLEAN_TOLERANCE, touch)
                try:
                    faces_a, faces_b, _ = contact_faces(a, b, touch, 1e-10 * diagonal * diagonal)
                finally:
                    gmsh.option.setNumber(BOOLEAN_TOLERANCE, tolerance)
                occ.synchronize()
                apart_a = [f for f in faces_a if f not in shared]
                apart_b = [f for f in faces_b if f not in shared]
                if apart_a or apart_b:
                    raise StepFailed(
                        f"Bodies {tags[images.index(a)]} and {tags[images.index(b)]} of group "
                        f"{number} lie on each other where they do not meet exactly, so they "
                        "cannot share a face there. Close the gap in your CAD system, or leave "
                        "one of them out of the group, where it stays bonded."
                    )
        # The group must hang together through the faces it shares.
        joined = {images[0]}
        grew = True
        while grew:
            grew = False
            for a, b in shared.values():
                if (a in joined) != (b in joined):
                    joined.update((a, b))
                    grew = True
        apart = [tag for tag, image in zip(tags, images, strict=True) if image not in joined]
        if apart:
            raise StepFailed(
                f"Body {apart[0]} of group {number} touches no other body of the group over a "
                "face, so there is no face for it to share. Leave it out of the group."
            )
        interfaces += len(shared)
        origin.update(zip(images, tags, strict=True))
    return origin, {"interfaces": interfaces}


# ---- defeature and virtual topology, through the engine's kernel (M20.10i, ADR-294) ------------

#: A merge-faces width or a collapse-edges length is refused from this fraction of the model's
#: diagonal: virtual topology takes out features far smaller than any element of the mesh, where
#: the deviation it leaves does not matter; a larger feature is Defeature's (ADR-294). It is the
#: mesh job's own check of a mesh against the preparation's topology (``mesh_finish``'s
#: BOX_TOLERANCE): the nodes of a merged edge lie off it by up to the deviation, and a mesh whose
#: nodes lie farther outside their entity's box than that is refused, so a larger limit would make
#: a preparation that no mesh can be made of (second read of M20.10i).
VIRTUAL_LIMIT = 0.001
#: The most features a step's outcome lists, those kept first (the schema's maxItems).
MAX_FEATURES = 200
#: The engine's limit on a defeature step's total volume change, in percent of the model's volume,
#: set out of the way: the user names what goes, and the preview states the volume before and
#: after. Each feature the engine recognises is still held to the volume it accounts for, and
#: every body to one closed, valid solid (ADR-294).
DEFEATURE_VOLUME_PERCENT = 100.0
#: The engine's time budget for one defeature step, in seconds: a feature not reached within it is
#: kept and said so.
DEFEATURE_BUDGET = 300.0
#: The engine's kinds of feature, as a feature of the outcome is named.
FEATURE_KIND = {"holes": "hole", "fillets": "fillet", "chamfers": "chamfer", "faces": "faces"}
#: Why a feature stays, in words for the user (M24.41, ADR-420): the engine names its own two
#: kernels and their steps, which the job's log keeps.
KEPT_WORDS = {
    "excluded": "a face of it is listed to keep",
    "skipped": f"not reached in the {DEFEATURE_BUDGET / 60:g} minutes a step may take",
    "gone": "one of its faces went with another feature",
    "volume": "closing the gap would fill or cut more than the feature itself",
    "limit": "the volume would change by more than the whole model has",
    "solid": "the body would no longer be one closed solid",
    "gap": "the neighbouring faces cannot be extended to close the gap",
}
#: The failed feature's word of KEPT_WORDS by what the engine's reason holds, the first that fits
#: (one reason may join both kernels'); any other is a gap the neighbouring faces do not close.
REASONS = (
    ("already removed with another feature", "gone"),
    ("more than this feature accounts for", "volume"),
    ("volume change would pass its limit", "limit"),
    ("no longer closed", "solid"),
    ("validity check", "solid"),
    ("solids instead of one", "solid"),
)
#: A defeature step that makes a body overlap another by more than this share of the smaller
#: one's volume, beyond what they overlapped before, is refused: a hole filled round a pin, or a
#: fillet filled against a neighbour, puts two bodies in one place, which the mesh meshes twice
#: and no bond joins (second read of M20.10i).
OVERLAP_RTOL = 1e-6


def _kernel_model(gmsh: Any) -> Any:
    """The model as the engine's kernel reads it: written as a BREP file in metres and read back,
    entity for entity in the order of the model's tags (ADR-221 item 6, measured again here)."""
    from mesh0_mesher.geometry_kernel import shapes

    fd, path = tempfile.mkstemp(suffix=".brep", prefix="clearfea_step_")
    os.close(fd)
    try:
        gmsh.write(path)
        return shapes.read_brep(path)
    finally:
        os.unlink(path)


def _from_kernel(gmsh: Any, shape: Any) -> None:
    """The kernel's model handed to Gmsh as the model the step made: the engine's own hand-over,
    which verifies every entity, with no healing after it (a healing pass would put back what
    virtual topology took out)."""
    from mesh0_mesher.geometry_kernel import handoff

    gmsh.clear()
    gmsh.model.add("prepared")
    handoff.to_gmsh(shape)
    gmsh.model.occ.synchronize()


def _untrimmed(shape: Any) -> int:
    """Every edge whose curve, and every face whose surface, the kernel's defeaturing left as a
    trimmed piece of another curve or surface, given that curve or surface itself: the same
    geometry, its parameters the same, so the edges' ranges and the faces' curves on them stand.
    Gmsh names an entity by the class of its geometry, so a line the defeaturing extended would
    otherwise be read as a "TrimmedCurve" and a plane as "Unknown", and neither would be matched
    with what it was or picked as what it is. Returns how many were given."""
    from OCP.BRep import BRep_Builder, BRep_Tool
    from OCP.TopAbs import TopAbs_FORWARD, TopAbs_REVERSED
    from OCP.TopLoc import TopLoc_Location

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    builder = BRep_Builder()
    given = 0
    for sub in shapes.subshapes(shape, "edge"):
        edge = K.as_edge(sub)
        if BRep_Tool.Degenerated_s(edge):
            continue
        place = TopLoc_Location()
        curve = BRep_Tool.Curve_s(edge, place, 0.0, 0.0)
        if curve is not None and curve.DynamicType().Name() == "Geom_TrimmedCurve":
            builder.UpdateEdge(edge, curve.BasisCurve(), place, BRep_Tool.Tolerance_s(edge))
            given += 1
    for sub in shapes.subshapes(shape, "face"):
        face = K.as_face(sub)
        place = TopLoc_Location()
        surface = BRep_Tool.Surface_s(face, place)
        if surface is None or surface.DynamicType().Name() != "Geom_RectangularTrimmedSurface":
            continue
        basis = surface.BasisSurface()
        # An edge's curve on a face is kept against the face's surface itself, so each one is
        # given to the basis too (the same parameters): otherwise every edge of a face that is not
        # a plane would lose it, and the face would no longer be valid (OpenCASCADE makes a
        # plane's on the fly). A seam has two, one for each side: read on the face as it lies on
        # its surface, since on a face turned over the kernel answers with the other side's, and
        # the face would come out inside out (M24.41, ADR-420).
        lying = K.as_face(face.Oriented(TopAbs_FORWARD))
        curves = []
        for e in shapes.subshapes(face, "edge"):
            edge = K.as_edge(e)
            sides = (
                tuple(K.as_edge(edge.Oriented(o)) for o in (TopAbs_FORWARD, TopAbs_REVERSED))
                if BRep_Tool.IsClosed_s(edge, lying)
                else (edge,)
            )
            pair = tuple(BRep_Tool.CurveOnSurface_s(side, lying, 0.0, 0.0) for side in sides)
            if any(c is None for c in pair):
                raise RuntimeError("An edge of a face the defeaturing extended has no curve on it.")
            first, last = BRep_Tool.Range_s(edge, face)
            curves.append((edge, pair, first, last, BRep_Tool.Tolerance_s(edge)))
        builder.UpdateFace(face, basis, place, BRep_Tool.Tolerance_s(face))
        for edge, pair, first, last, tolerance in curves:
            builder.UpdateEdge(edge, *pair, basis, place, tolerance)
            builder.Range(edge, basis, place, first, last)
        given += 1
    return given


def _kernel_entities(shape: Any, kind: str, rows: Sequence[Mapping[str, Any]]) -> list[Any]:
    """The kernel's faces or bodies of the model, in the order of the rows' tags; a count or a
    size that differs is a platform fault (the kernel's order is the tags', ADR-221)."""
    from mesh0_mesher.geometry_kernel import shapes

    found = shapes.subshapes(shape, kind)
    tags = sorted(int(r["tag"]) for r in rows)
    if tags != list(range(1, len(found) + 1)):
        raise RuntimeError(
            f"The kernel reads {len(found)} {kind}s where the model has tags {tags[:5]}..."
        )
    return found


def _kernel_fingerprint(kind: str, entity: Any, row: Mapping[str, Any]) -> dict[str, Any]:
    """The engine's fingerprint of one entity, held to the model's row of it."""
    from mesh0_mesher.geometry_kernel import defeature as kernel

    print_ = kernel.fingerprint(kind, entity)
    size, own = float(print_["size"]), float(row["size"])
    if abs(size - own) > 1e-6 * max(abs(size), abs(own), 1e-300):
        raise RuntimeError(
            f"The kernel's {kind} {row['tag']} is not the model's ({size} for {own})."
        )
    return print_


def _listed(features: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int, int]:
    """The features an outcome lists (those kept first, at most MAX_FEATURES), and how many of
    them went and how many stayed."""
    kept = [f for f in features if f["status"] == "kept"]
    went = [f for f in features if f["status"] == "removed"]
    return (kept + went)[:MAX_FEATURES], len(went), len(kept)


def _kept_words(status: str, reason: str) -> str:
    """Why a feature of the engine's report stays, for the user."""
    if status == "failed":
        status = next((word for part, word in REASONS if part in reason), "gap")
    return KEPT_WORDS[status]


def _unpicked_words(unpicked: int, faces: int) -> str:
    return f"{unpicked} of its {faces} faces {'was' if unpicked == 1 else 'were'} not picked"


def _whole_feature(gmsh: Any, picked: Sequence[int]) -> list[int]:
    """The faces of the hole, pocket or raised part that the picked faces, which touch each other,
    are part of: what hangs together with them once one face around them is taken away, where that
    is at most half of the body's faces (else it is the rest of the body); the smallest, over the
    faces around. None where no one face surrounds them (a through hole's wall lies between two),
    or where what hangs together is as wide as the body in two directions or more: that is the
    body's own outside, which a plate with many pockets has fewer faces of than half.
    """
    beside: dict[int, set[int]] = {}

    def neighbours(face: int) -> set[int]:
        if face not in beside:
            edges = gmsh.model.getAdjacencies(2, face)[1]
            beside[face] = {int(f) for e in edges for f in gmsh.model.getAdjacencies(1, int(e))[0]}
        return beside[face]

    bodies = gmsh.model.getAdjacencies(2, picked[0])[0]
    if len(bodies) != 1:
        return []  # a face in no solid, or one that two share: no body to be a part of
    own = [int(f) for f in gmsh.model.getAdjacencies(3, int(bodies[0]))[1]]
    most = len(own) // 2

    def widths(faces: Iterable[int]) -> list[float]:
        boxes = [gmsh.model.getBoundingBox(2, f) for f in faces]
        return [max(b[i + 3] for b in boxes) - min(b[i] for b in boxes) for i in range(3)]

    across = widths(own)
    whole: set[int] = set()
    for around in sorted({n for f in picked for n in neighbours(f)} - set(picked)):
        found, todo = set(picked), list(picked)
        while todo and len(found) <= most:
            new = neighbours(todo.pop()) - found - {around}
            found |= new
            todo += new
        if len(found) > most or (whole and len(found) >= len(whole)):
            continue
        if sum(w >= 0.99 * b for w, b in zip(widths(found), across, strict=True)) < 2:
            whole = found
    return sorted(whole)


def _nothing_removed(feature: str, kept: Sequence[Mapping[str, Any]], unpicked: int) -> str:
    """What a defeature that removes nothing says: that the model is as it was, why, and what to
    try (M24.41). ``unpicked``: the faces of the picked features that were not picked."""
    why = "; ".join(dict.fromkeys(str(f["reason"]) for f in kept))
    if why == KEPT_WORDS["limit"]:
        return (
            f"Nothing was removed, and the model is unchanged: {why}. What was found gives the "
            "part its shape. If it is to go, change the part in your CAD system and upload the "
            "file again."
        )
    if feature == "faces":
        if unpicked:
            return (
                "The faces picked could not be removed, and the model is unchanged: they are part "
                f"of a hole, pocket or raised part of which {unpicked} "
                f"{'face was' if unpicked == 1 else 'faces were'} not picked. Pick all of its "
                "faces, the walls and the bottom; a box selection takes only the faces in view. "
                "In the preview, press Group of faces 1 in the list to select all of them, then "
                "Use the selected faces."
            )
        return (
            f"The faces picked could not be removed, and the model is unchanged: {why}. Pick "
            "every face of one hole, pocket, raised part or round, and none of the faces around "
            "it. Where a round or a chamfer runs along its rim, remove that first, in a step of "
            "its own. If it still stays, remove it in your CAD system and upload the file again."
        )
    noun, many, _ = FEATURE_SIZE_WORDS[feature]
    n = len(kept)
    if all(f["reason"] == KEPT_WORDS["excluded"] for f in kept):
        return (
            f"Nothing would be removed: {f'the {noun}' if n == 1 else f'each of the {n} {many}'} "
            f"found up to that size has a face listed to keep. Take the face out of Faces to "
            "keep, or enter a larger size."
        )
    return (
        f"The {noun if n == 1 else f'{n} {many}'} found up to that size could not be removed, and "
        f"the model is unchanged: {why}. Choose The faces picked and select every face of one "
        f"{noun}, with any round or chamfer along its rim, or remove it in your CAD system and "
        "upload the file again."
    )


def _grown_into(before: Any, after: Any) -> tuple[int, int] | None:
    """The first body a defeature changed that now overlaps another body more than it did before,
    and that body, by their tags (the kernel keeps the bodies' order); None when there is none."""
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    old, new = shapes.subshapes(before, "body"), shapes.subshapes(after, "body")

    def common(a: Any, b: Any) -> float:
        box_a, box_b = shapes.bbox(a), shapes.bbox(b)
        if any(box_a[i] > box_b[i + 3] or box_b[i] > box_a[i + 3] for i in range(3)):
            return 0.0
        found = K.BRepAlgoAPI_Common(a, b).Shape()
        if not shapes.count(found, "body"):
            return 0.0
        return float(shapes.mass_properties(found, 3)["mass"])

    for i, (was, now) in enumerate(zip(old, new, strict=True)):
        if now.IsSame(was):
            continue
        size = float(shapes.mass_properties(now, 3)["mass"])
        for j, other in enumerate(new):
            if j == i:
                continue
            grown = common(now, other) - common(was, old[j])
            if grown > OVERLAP_RTOL * min(size, float(shapes.mass_properties(other, 3)["mass"])):
                return i + 1, j + 1
    return None


def defeature(
    gmsh: Any,
    step: DefeatureStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """The engine's defeaturing (SPEC 3.3): each hole, fillet or chamfer up to the size, or each
    group of the faces listed, removed from its body on its own, and kept only where the body is
    still one closed, valid solid. The bodies keep their order, so each is the body it was."""
    from mesh0_mesher.geometry_kernel import defeature as kernel

    faces = list(dict.fromkeys(_resolve(t, rows["faces"], diagonal, "face") for t in step.faces))
    bodies = list(dict.fromkeys(_resolve(t, rows["bodies"], diagonal, "body") for t in step.bodies))
    acting = bodies or [int(b["tag"]) for b in rows["bodies"]]
    if step.feature == "faces":
        acting = sorted({b for f in rows["faces"] if int(f["tag"]) in faces for b in f["bodies"]})
    _not_shared(gmsh, acting, "Defeaturing")
    shape = _kernel_model(gmsh)
    kernel_faces = _kernel_entities(shape, "face", rows["faces"])
    kernel_bodies = _kernel_entities(shape, "body", rows["bodies"])
    by_tag = {int(r["tag"]): r for r in rows["faces"]}
    body_rows = {int(r["tag"]): r for r in rows["bodies"]}
    asked = {
        "id": step.id,
        "feature": step.feature,
        "max_size": step.max_size,
        "faces": [_kernel_fingerprint("face", kernel_faces[t - 1], by_tag[t]) for t in faces],
        "bodies": [_kernel_fingerprint("body", kernel_bodies[t - 1], body_rows[t]) for t in bodies],
        "engine": "auto",
        "max_volume_change_percent": DEFEATURE_VOLUME_PERCENT,
    }
    model = shape
    shape, report = kernel.defeature(shape, [asked], scale=1.0, budget_s=DEFEATURE_BUDGET)
    features = [
        {
            "kind": FEATURE_KIND.get(str(row["kind"]), "faces"),
            "size": float(row["size"]),
            "faces": sorted(int(i) for i in row["face_indices"]),
            "edges": [],
            "status": "removed" if row["status"] == "removed" else "kept",
            "reason": ""
            if row["status"] == "removed"
            else _kept_words(str(row["status"]), str(row["reason"])),
            # The body it is on (the kernel's bodies are the model's tags, in order) and what
            # removing it changed that body's volume by, as the engine measured it (M20.53).
            "body": int(row["body"]),
            "volumeChange": float(row["volume_delta"]) if row["status"] == "removed" else 0.0,
        }
        for row in report["features"]
    ]
    chosen = {t for f in features for t in f["faces"]}
    unpicked: set[int] = set()
    for feature, row in zip(features, report["features"], strict=True):
        if row["status"] != "failed":
            continue
        text = f"Kept {feature['kind']}, faces {feature['faces'][:20]}: {row['reason']}"
        emit("log", level="info", text=text)
        if feature["kind"] != "faces":
            continue
        # Faces of a feature of which some were not picked: the outcome lists the whole of it, for
        # the panel to show and the user to pick.
        whole = _whole_feature(gmsh, feature["faces"])
        missing = set(whole) - chosen
        if missing:
            unpicked |= missing
            feature["faces"] = whole
            feature["size"] = math.sqrt(math.fsum(float(by_tag[t]["size"]) for t in whole))
            feature["reason"] = _unpicked_words(len(missing), len(whole))
    [summary] = report["steps"]
    if step.feature == "faces":
        lost = [
            t for t, ref in zip(faces, summary["refs"], strict=True) if ref["signature"] is None
        ]
        if lost:
            raise StepFailed(f"Face {lost[0]} could not be found in the model; select it again.")
    if not features:
        what = FEATURE_SIZE_WORDS.get(step.feature)
        raise StepFailed(
            f"No {what[0]} of that size or smaller was found"
            f"{' in the bodies chosen' if bodies else ''}, and the model is unchanged. {what[2]} "
            f"Enter a larger size, or choose The faces picked and select the {what[0]}'s faces."
            if what is not None
            else "The faces picked could not be found on one body; select them again."
        )
    went = [f for f in features if f["status"] == "removed"]
    if not went:
        message = _nothing_removed(step.feature, features, len(unpicked))
        if unpicked:
            # One row to show and pick them all by, whatever number of features they are.
            tags = sorted({t for f in features for t in f["faces"]})
            features = [
                {
                    "kind": "faces",
                    "size": math.sqrt(math.fsum(float(by_tag[t]["size"]) for t in tags)),
                    "faces": tags,
                    "edges": [],
                    "status": "kept",
                    "reason": _unpicked_words(len(unpicked), len(tags)),
                }
            ]
        listed, removed_n, kept_n = _listed(features)
        raise StepFailed(
            message,
            {"features": listed, "removedFeatures": removed_n, "keptFeatures": kept_n},
        )
    if not report["changed"]:
        raise RuntimeError("The engine reports features removed and a model that did not change.")
    if not report["valid"]:
        raise RuntimeError("The engine's defeatured bodies are not valid solids.")
    if (pair := _grown_into(model, shape)) is not None:
        raise StepFailed(
            f"Removing the features would make body {pair[0]} overlap body {pair[1]}: a hole "
            f"filled round a pin or a bolt, or a feature filled against another body, puts two "
            f"bodies in one place, and no bond would join them. Leave body {pair[0]} out of the "
            "step, or keep the faces that touch the other body."
        )
    _untrimmed(shape)
    _from_kernel(gmsh, shape)
    listed, removed_n, kept_n = _listed(features)
    return {}, {
        "features": listed,
        "removedFeatures": removed_n,
        "keptFeatures": kept_n,
        # Each body the step changed, with its volume before and after it, so that the preview
        # can say by how much of its volume each body changes (M20.53, ADR-298).
        "bodyVolumes": [
            {
                "body": int(row["index"]),
                "volumeBefore": float(row["volume_before"]),
                "volumeAfter": float(row["volume_after"]),
            }
            for row in report["bodies"]
        ],
        CHANGES: {"step": step.id, **_changes(report["history"])},
    }


#: The key of a step's extra outcome that is the preparation's record of what it changed, not a
#: field of the step's outcome (topology.json's ``changes``).
CHANGES = "changes"


def _changes(history: Mapping[str, Sequence[Mapping[str, Any]]]) -> dict[str, list[Any]]:
    """The kernel's history of a defeature step (every body, face and edge of the bodies it
    changed that did not stay as it was) as topology.json records it (StepChanges)."""

    def entity(kind: str, print_: Mapping[str, Any]) -> dict[str, Any]:
        return {
            "type": "solid" if kind == "body" else str(print_["type"]),
            "centre": [float(c) for c in print_["centroid"]],
            "size": float(print_["size"]),
            "bbox": [float(v) for v in print_["bbox"]],
        }

    return {
        plural: [
            {
                "was": entity(kind, row["old_fp"]),
                "became": [entity(kind, p) for p in row["new_fp"] or []],
            }
            for row in history.get(kind) or []
        ]
        for kind, plural in (("body", "bodies"), ("face", "faces"), ("edge", "edges"))
    }


#: What a defeature step finds, in words: one, many, and what is found as one.
FEATURE_SIZE_WORDS = {
    "holes": (
        "hole",
        "holes",
        "A hole is found where cylinder or cone faces close a full ring about one axis, through "
        "the body or with a bottom, flat or drilled; one that another feature cuts into is not.",
    ),
    "fillets": (
        "fillet",
        "fillets",
        "A fillet is found where a round of one radius runs tangent to the faces on both sides.",
    ),
    "chamfers": (
        "chamfer",
        "chamfers",
        "A chamfer is found where a narrow flat or conical band leans between two faces.",
    ),
}


def _before_tag(
    entry: Mapping[str, Any], key: str, rows: Sequence[Mapping[str, Any]], diagonal: float
) -> int | None:
    """The tag in the model before the step of a strip face or a short edge the kernel names by
    its index in the model of its pass: the index itself in the first pass; later, the entity of
    the same size at the same place, which a pass before left as it was."""
    if int(entry.get("pass", 1)) == 1:
        return int(entry[key])
    size = float(entry["size"])
    for row in rows:
        if (
            abs(float(row["size"]) - size) <= RTOL * max(size, 1e-300) * 1e3
            and math.dist(row["centre"], entry["centroid"]) <= 1e-6 * diagonal
        ):
            return int(row["tag"])
    return None


def _virtual(
    gmsh: Any,
    kind: str,
    limit: float,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
) -> tuple[dict[int, int], dict[str, Any]]:
    """The engine's virtual topology (SPEC 3.3): strip faces narrower than ``limit`` or edges
    shorter than it taken out of the model's topology, with the deviation that leaves."""
    from mesh0_mesher.geometry_kernel import virtual_topology as kernel

    faces = kind == "merge_faces"
    what = "width" if faces else "length"
    if limit >= VIRTUAL_LIMIT * diagonal:
        raise StepFailed(
            f"The {what} is too large for this model: it must be under {VIRTUAL_LIMIT:.1%} of "
            "the model's size (the diagonal of its box). Merging faces and collapsing edges are "
            "for features far smaller than the mesh; remove a larger feature with Defeature."
        )
    shape = _kernel_model(gmsh)
    _kernel_entities(shape, "face", rows["faces"])
    shape, report = kernel.collapse(
        shape, max_width=limit if faces else None, max_length=None if faces else limit
    )
    entries = [(e, "removed") for e in report["collapsed"]] + [
        (e, "kept") for e in report["skipped"]
    ]
    features: list[dict[str, Any]] = []
    for entry, status in entries:
        strip = entry["kind"] == "strip_face"
        tag = _before_tag(
            entry, "face" if strip else "edge", rows["faces"] if strip else rows["edges"], diagonal
        )
        features.append(
            {
                "kind": "strip" if strip else "edge",
                "size": float(entry["width"] if strip else entry["length"]),
                "faces": [tag] if strip and tag is not None else [],
                "edges": [tag] if not strip and tag is not None else [],
                "status": status,
                "reason": "" if status == "removed" else str(entry.get("reason") or ""),
            }
        )
    if not report["collapsed"]:
        found = "strip face narrower" if faces else "edge shorter"
        if not features:
            raise StepFailed(
                f"The model has no {found} than the {what} asked, so there is nothing to "
                f"{'merge' if faces else 'collapse'}."
            )
        reasons = sorted({f["reason"] for f in features if f["reason"]})
        raise StepFailed(
            f"No {found} than the {what} asked could be taken out: {'; '.join(reasons[:3])}."
        )
    _from_kernel(gmsh, shape)
    listed, removed_n, kept_n = _listed(features)
    return {}, {
        "features": listed,
        "removedFeatures": removed_n,
        "keptFeatures": kept_n,
        "deviation": float(report["max_deviation"]),
    }


def merge_faces(
    gmsh: Any,
    step: MergeFacesStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """Every strip face narrower than the step's width taken out (the engine's merge_faces)."""
    return _virtual(gmsh, "merge_faces", step.max_width, rows, diagonal)


def collapse_edges(
    gmsh: Any,
    step: CollapseEdgesStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """Every edge shorter than the step's length collapsed (the engine's collapse_edges)."""
    return _virtual(gmsh, "collapse_edges", step.max_length, rows, diagonal)


# ---- face split and scale (M20.14, ADR-306) ------------------------------------------------------


def _solid_of(shape: Any) -> Any:
    """The one solid a body's split gives (the kernel returns it alone or in a compound)."""
    from mesh0_mesher.geometry_kernel import shapes

    found = shapes.subshapes(shape, "body")
    if len(found) != 1:
        raise RuntimeError(f"The face split of one body gave {len(found)} bodies.")
    return found[0]


def face_split(
    gmsh: Any,
    step: FaceSplitStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """Each face listed split along the plane through the step's point with its normal (SPEC 3.3's
    plane face split, for load patches): the plane's section of the face is cut into it, so the
    face becomes its pieces on either side, while its body stays whole and every other face stays
    as it was (an edge the section ends on is divided where it meets it).

    The section is the kernel's own of the face and the plane, and it is cut into each body alone,
    so the faces of bodies that touch stay each body's own. A face the plane does not cut in two
    (it misses it, touches it, or runs along its edge or in its plane) fails the step, by its tag;
    so does a face an earlier share-topology step made a face of two bodies, which a cut into one
    of them would part."""
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Section
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.BRepTools import BRepTools_ReShape
    from OCP.gp import gp_Dir, gp_Pln, gp_Pnt

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    faces = list(dict.fromkeys(_resolve(t, rows["faces"], diagonal, "face") for t in step.faces))
    face_rows = {int(r["tag"]): r for r in rows["faces"]}
    by_body: dict[int, list[int]] = {}
    for face in faces:
        owners = [int(b) for b in face_rows[face]["bodies"]]
        if len(owners) != 1:
            raise StepFailed(
                f"Face {face} is a face of bodies {owners[0]} and {owners[1]} (share topology, an "
                "earlier step), so it cannot be split for one of them. Split it before the "
                "share-topology step."
            )
        by_body.setdefault(owners[0], []).append(face)
    for body, listed in by_body.items():
        for other in rows["faces"]:
            if body in other["bodies"] and len(other["bodies"]) > 1:
                partner = next(int(b) for b in other["bodies"] if int(b) != body)
                raise StepFailed(
                    f"Body {body} shares a face with body {partner} (share topology, an earlier "
                    f"step), and splitting face {listed[0]} of it would divide the edges of what "
                    "they share. Split its faces before the share-topology step."
                )
    shape = _kernel_model(gmsh)
    kernel_faces = _kernel_entities(shape, "face", rows["faces"])
    kernel_bodies = _kernel_entities(shape, "body", rows["bodies"])
    for face in faces:
        _kernel_fingerprint("face", kernel_faces[face - 1], face_rows[face])
    plane = gp_Pln(gp_Pnt(*step.point), gp_Dir(*step.normal))
    missed = (
        "The plane does not cut face {face} in two: it misses the face, only touches it, or runs "
        "along its edge or in its plane. Move the plane, or leave the face out of the step."
    )
    reshape = BRepTools_ReShape()
    for body, listed in sorted(by_body.items()):
        solid = kernel_bodies[body - 1]
        tools = K.List_TopoDS_Shape()
        for face in listed:
            section = BRepAlgoAPI_Section(kernel_faces[face - 1], plane, False)
            section.ComputePCurveOn1(True)
            section.Build()
            if not section.IsDone():
                raise RuntimeError(f"The kernel could not cut face {face} with the plane.")
            edges = shapes.subshapes(section.Shape(), "edge")
            if not edges:
                raise StepFailed(missed.format(face=face))
            for edge in edges:
                tools.Append(edge)
        arguments = K.List_TopoDS_Shape()
        arguments.Append(solid)
        splitter = K.BRepAlgoAPI_Splitter()
        splitter.SetArguments(arguments)
        splitter.SetTools(tools)
        splitter.SetRunParallel(False)
        splitter.Build()
        if not splitter.IsDone():
            raise RuntimeError(f"The kernel could not split the faces of body {body}.")
        for face in listed:
            if splitter.Modified(kernel_faces[face - 1]).Size() < 2:
                raise StepFailed(missed.format(face=face))
        cut = _solid_of(splitter.Shape())
        if not BRepCheck_Analyzer(cut).IsValid():
            raise RuntimeError(f"Body {body} is not a valid solid after its faces were split.")
        was = float(shapes.mass_properties(solid, 3)["mass"])
        now = float(shapes.mass_properties(cut, 3)["mass"])
        if abs(now - was) > IMPORT_VOLUME_RTOL * abs(was):
            raise RuntimeError(f"Splitting faces of body {body} changed its volume.")
        reshape.Replace(solid, cut)
    shape = reshape.Apply(shape)
    _untrimmed(shape)
    _from_kernel(gmsh, shape)
    return {}, {}


#: A scale is refused beyond this factor either way. The scale is SPEC 3.1's way out of a unit the
#: file was read in wrongly, and the largest ratio of two length units of the units table is a
#: thousand (a metre and a millimetre); a model made a million times smaller would be smaller than
#: the kernel's own precision.
SCALE_LIMIT = 1000.0

#: The key of a scale step's extra outcome that is its factor, not a field of the step's outcome.
SCALED = "scaled"


def scale(
    gmsh: Any,
    step: ScaleStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """The model scaled by the step's factor about the origin (SPEC 3.3's Transform: scale, and
    3.1's Scale on the units line): the kernel's similarity transform, so planes, cylinders, cones,
    spheres and tori stay what they are and every entity keeps its tag; every length is the factor
    times what it was, every area its square and every volume its cube. What the setup gives in
    lengths (sizes, positions, displacements) is not scaled with it. Every entity is where no
    fingerprint of the model before it is, so the step records its factor in topology.json's
    changes, which the matcher between preparations follows (ScaleChange)."""
    from mesh0_mesher.geometry_kernel import shapes

    factor = float(step.factor)
    if factor == 1.0:
        raise StepFailed(
            "A scale of 1 changes nothing: enter the factor the model is to be scaled by."
        )
    if not 1.0 / SCALE_LIMIT <= factor <= SCALE_LIMIT:
        raise StepFailed(
            f"A scale of {factor:g} is out of range: the factor is between 1/{SCALE_LIMIT:g} and "
            f"{SCALE_LIMIT:g}, as far apart as a metre and a millimetre. Check the factor, or "
            "upload the file again in the right unit."
        )
    shape = shapes.scaled(_kernel_model(gmsh), factor)
    _from_kernel(gmsh, shape)
    return {}, {SCALED: factor, CHANGES: {"step": step.id, "factor": factor}}


def scaled_rows(rows: Mapping[str, Sequence[Mapping[str, Any]]], factor: float) -> dict[str, Any]:
    """``found_rows`` of a model as they are after a scale by ``factor`` about the origin: what a
    scale leaves as it was, every entity, is told apart from what it removes, none."""
    power = {"bodies": 3, "faces": 2, "edges": 1}
    return {
        kind: [
            {
                **row,
                "size": float(row["size"]) * factor ** power[kind],
                "centre": [float(c) * factor for c in row["centre"]],
            }
            for row in rows[kind]
        ]
        for kind in power
    }


# ---- fix interferences, through the engine's kernel (M22.13, ADR-333) ---------------------------

#: Two bodies overlap where the volume they share is over this line, the geometry check's own (the
#: engine's interference detection, `geometry_io.detect_interference`): this fraction of the cube
#: of the model's diagonal, or of the smaller body's volume, whichever is larger. So the step fixes
#: exactly the pairs the check's interference row lists, an interference fit within the bond
#: tolerance among them (SPEC 3.2's "any overlap"), and finds the same row empty after it.
OVERLAP_OF_DIAGONAL = 1e-12
OVERLAP_OF_BODY = 1e-6


def _overlap_line(diagonal: float, a: float, b: float) -> float:
    return max(OVERLAP_OF_DIAGONAL * diagonal**3, OVERLAP_OF_BODY * min(a, b))


def _boolean(kind: str, body: Any, tools: Sequence[Any]) -> Any:
    """The kernel's cut of ``body`` by ``tools`` together, or its common part with them (the
    general fuse's Boolean, its arguments kept): built, or a platform fault."""
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut

    from mesh0_mesher.geometry_kernel import _ocp as K

    operation = BRepAlgoAPI_Cut() if kind == "cut" else BRepAlgoAPI_Common()
    arguments, others = K.List_TopoDS_Shape(), K.List_TopoDS_Shape()
    arguments.Append(body)
    for tool in tools:
        others.Append(tool)
    operation.SetArguments(arguments)
    operation.SetTools(others)
    operation.SetRunParallel(False)
    operation.Build()
    if not operation.IsDone():
        raise StepFailed(
            "The kernel could not subtract the overlapping bodies from each other. Check the "
            "geometry (Check geometry), or remove the overlap in your CAD system."
        )
    return operation


def _shared_volume(a: Any, b: Any) -> float:
    """The volume two of the kernel's bodies share, 0 where their boxes are apart."""
    from mesh0_mesher.geometry_kernel import shapes

    box_a, box_b = shapes.bbox(a), shapes.bbox(b)
    if any(box_a[i] >= box_b[i + 3] or box_b[i] >= box_a[i + 3] for i in range(3)):
        return 0.0
    common = _boolean("common", a, [b]).Shape()
    if not shapes.count(common, "body"):
        return 0.0
    return float(shapes.mass_properties(common, 3)["mass"])


def _listed_bodies(tags: Sequence[int]) -> str:
    named = [str(t) for t in tags]
    if len(named) == 1:
        return f"body {named[0]}"
    return f"bodies {', '.join(named[:-1])} and {named[-1]}"


def _cut_changes(body: Any, cut: Any, solid: Any) -> dict[str, list[Any]]:
    """What subtracting the smaller bodies changed of one larger body, from the kernel's history
    of the cut (StepChanges): the body itself, and each of its faces and edges that the cut
    trimmed (one entity), divided (several) or took away (none). Those of the smaller bodies are
    not the larger's and are not listed: they stay as they were. An entity that came out with
    the same geometry, to 1e-9, is left out, as a defeature's record leaves it (ADR-294)."""
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import defeature as kernel
    from mesh0_mesher.geometry_kernel import shapes

    def entity(kind: str, sub: Any) -> dict[str, Any]:
        print_ = kernel.fingerprint(kind, sub)
        return {
            "type": "solid" if kind == "body" else str(print_["type"]),
            "centre": [float(c) for c in print_["centroid"]],
            "size": float(print_["size"]),
            "bbox": [float(v) for v in print_["bbox"]],
        }

    record: dict[str, list[Any]] = {
        "bodies": [{"was": entity("body", body), "became": [entity("body", solid)]}],
        "faces": [],
        "edges": [],
    }
    for kind, plural in (("face", "faces"), ("edge", "edges")):
        present = K.shape_map()
        K.TopExp.MapShapes_s(solid, shapes.KINDS[kind], present)
        for sub in shapes.subshapes(body, kind):
            if present.Contains(sub):
                continue
            seen = K.shape_map()
            now = []
            for image in cut.Modified(sub):
                if present.Contains(image) and not seen.Contains(image):
                    seen.Add(image)
                    now.append(image)
            was = entity(kind, sub)
            became = [entity(kind, s) for s in now]
            if len(became) == 1:
                c = became[0]
                if (
                    c["type"] == was["type"]
                    and math.dist(c["centre"], was["centre"]) <= 1e-9 * max(1.0, abs(was["size"]))
                    and abs(c["size"] - was["size"]) <= 1e-9 * max(abs(was["size"]), 1e-300)
                ):
                    continue
            record[plural].append({"was": was, "became": became})
    return record


def fix_interferences(
    gmsh: Any,
    step: FixInterferencesStep,
    rows: dict[str, list[dict[str, Any]]],
    diagonal: float,
    engine: Any = None,
) -> tuple[dict[int, int], dict[str, Any]]:
    """Where two of the bodies overlap, the smaller subtracted from the larger (SPEC 3.2), on the
    engine's kernel: each larger body is cut by every smaller body it overlaps at once, the
    smaller as they were, so the bodies fill the space they filled, each part of it once. The
    larger by volume; of two the same to the hand-over's 1e-9, the one of the lower tag. Then the
    bodies of the pairs are cut by each other with no tolerance, as the Imprint step cuts them,
    so where they now meet each has a face of its own matching the other's, and the mesh job
    bonds them as touching bodies (ADR-059). The bodies of the pairs come after the others once
    the step is done, as an imprint of some of the bodies leaves them; the smaller keep their
    volumes, their faces cut only where the imprint divides them; the larger keep every face the
    cut did not reach, and the step records what it trimmed or divided of them in topology.json's
    changes, which the matcher between preparations follows.

    Fails where no two of the bodies overlap, where a body would be left in pieces or emptied,
    and where a body of a pair shares a face with another (share topology, an earlier step)."""
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Copy
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.BRepTools import BRepTools_ReShape

    from mesh0_mesher.geometry_kernel import shapes

    occ = gmsh.model.occ
    if step.bodies:
        targets = sorted(
            dict.fromkeys(_resolve(t, rows["bodies"], diagonal, "body") for t in step.bodies)
        )
        if len(targets) < 2:
            raise StepFailed(
                "Fix interferences needs two bodies or more: choose the bodies that overlap each "
                "other, or none to fix every body."
            )
    else:
        targets = sorted(int(b["tag"]) for b in rows["bodies"])
        if len(targets) < 2:
            raise StepFailed("The model has one body: there is no other body for it to overlap.")
    shape = _kernel_model(gmsh)
    kernel_bodies = _kernel_entities(shape, "body", rows["bodies"])
    body_rows = {int(r["tag"]): r for r in rows["bodies"]}
    for tag in targets:
        _kernel_fingerprint("body", kernel_bodies[tag - 1], body_rows[tag])
    sizes = {t: float(shapes.mass_properties(kernel_bodies[t - 1], 3)["mass"]) for t in targets}

    def larger_first(a: int, b: int) -> tuple[int, int]:
        if abs(sizes[a] - sizes[b]) <= RTOL * max(sizes[a], sizes[b]):
            return (a, b) if a < b else (b, a)
        return (a, b) if sizes[a] > sizes[b] else (b, a)

    overlaps: list[dict[str, Any]] = []
    for i, a in enumerate(targets):
        for b in targets[i + 1 :]:
            shared = _shared_volume(kernel_bodies[a - 1], kernel_bodies[b - 1])
            if shared > _overlap_line(diagonal, sizes[a], sizes[b]):
                larger, smaller = larger_first(a, b)
                overlaps.append({"larger": larger, "smaller": smaller, "volume": shared})
    if not overlaps:
        raise StepFailed(
            f"No two of the bodies{' chosen' if step.bodies else ''} overlap, so there is nothing "
            "to fix: bodies that only touch are bonded where they touch."
        )
    overlaps.sort(key=lambda o: (o["larger"], o["smaller"]))
    involved = sorted({o[k] for o in overlaps for k in ("larger", "smaller")})
    _not_shared(gmsh, involved, "Fixing interferences")

    tools: dict[int, list[int]] = {}
    for o in overlaps:
        tools.setdefault(o["larger"], []).append(o["smaller"])
    reshape = BRepTools_ReShape()
    after = dict(sizes)
    changes: dict[str, list[Any]] = {"bodies": [], "faces": [], "edges": []}
    for larger, smaller in sorted(tools.items()):
        body = kernel_bodies[larger - 1]
        others = [kernel_bodies[t - 1] for t in smaller]
        cut = _boolean("cut", body, others)
        pieces = shapes.subshapes(cut.Shape(), "body")
        if not pieces:
            raise StepFailed(
                f"Nothing of body {larger} would be left: it lies wholly inside "
                f"{_listed_bodies(smaller)}. Suppress one of them instead (Suppress body)."
            )
        if len(pieces) > 1:
            raise StepFailed(
                f"Subtracting {_listed_bodies(smaller)} from body {larger} would cut body "
                f"{larger} into {len(pieces)} pieces. Split body {larger} first (Split by "
                "plane), so that each piece is a body of its own, or suppress one of them."
            )
        [solid] = pieces
        if not BRepCheck_Analyzer(solid).IsValid():
            raise StepFailed(
                f"Body {larger} is not a valid solid once {_listed_bodies(smaller)} "
                f"{'is' if len(smaller) == 1 else 'are'} subtracted from it. Check the geometry "
                "(Check geometry), or remove the overlap in your CAD system."
            )
        # The net of a cut gone wrong: the body is what it keeps and what it gives up, to the
        # cuts' own net (IMPORT_VOLUME_RTOL), and it overlaps none of them any more.
        kept = float(shapes.mass_properties(solid, 3)["mass"])
        given = float(shapes.mass_properties(_boolean("common", body, others).Shape(), 3)["mass"])
        if abs(kept + given - sizes[larger]) > IMPORT_VOLUME_RTOL * sizes[larger]:
            raise RuntimeError(
                f"Body {larger} cut by {smaller} holds {kept} m^3 and gave up {given} m^3 of its "
                f"{sizes[larger]} m^3."
            )
        for tag, other in zip(smaller, others, strict=True):
            if _shared_volume(solid, other) > _overlap_line(diagonal, kept, sizes[tag]):
                raise RuntimeError(f"Body {larger} still overlaps body {tag} after the cut.")
        record = _cut_changes(body, cut, solid)
        for plural in changes:
            changes[plural].extend(record[plural])
        # A copy of its own: the cut gives the larger a face of a smaller where it lies wholly
        # inside it (the pocket's floor), and the two bodies would otherwise share that face.
        reshape.Replace(body, BRepBuilderAPI_Copy(solid).Shape())
        after[larger] = kept
    shape = reshape.Apply(shape)
    _untrimmed(shape)
    _from_kernel(gmsh, shape)

    # Imprinted as the Imprint step imprints touching bodies (M20.54, ADR-300): copies of the
    # bodies of the pairs cut by each other with no tolerance, each with faces of its own after.
    interfaces = 0
    origin: dict[int, int] = {}
    before = {int(t) for _, t in gmsh.model.getEntities(3)}
    try:
        images, interfaces = _cut_copies(gmsh, involved, 0.0, bond_tolerance(diagonal))
    except _NotCut as not_cut:
        occ.synchronize()
        made = [(3, t) for _, t in gmsh.model.getEntities(3) if int(t) not in before]
        if made:
            occ.remove(made, recursive=True)
        occ.synchronize()
        if not_cut.why == "overlap":
            raise RuntimeError("The bodies still overlap after the cut.") from None
        # Left as cut: the bodies touch, and the mesh job bonds them where they touch.
        interfaces = 0
        emit(
            "log",
            level="warning",
            text=f"The bodies of the pairs were cut but not imprinted ({not_cut.why}); they are "
            "bonded where they touch",
        )
    else:
        occ.remove([(3, t) for t in involved], recursive=True)
        occ.synchronize()
        copies = separate(gmsh, images)
        origin = dict(zip(copies, involved, strict=True))
    return origin, {
        "interfaces": interfaces,
        "overlaps": overlaps,
        # Each body of a pair with its volume before and after the step, the smaller ones
        # unchanged, as a defeature's outcome states them (ADR-298).
        "bodyVolumes": [
            {"body": t, "volumeBefore": sizes[t], "volumeAfter": after[t]} for t in involved
        ],
        CHANGES: {"step": step.id, **changes},
    }


APPLY = {
    "split": split,
    "imprint": imprint,
    "suppress_body": suppress,
    "share_topology": share,
    "defeature": defeature,
    "merge_faces": merge_faces,
    "collapse_edges": collapse_edges,
    "face_split": face_split,
    "scale": scale,
    "fix_interferences": fix_interferences,
}


# ---- the import's own imprint (M20.26, ADR-253) --------------------------------------------------


class _NotCut(Exception):
    """The bodies cannot be cut by each other without changing one; ``why`` is ImportImprint's
    ``leftFor``."""

    def __init__(self, why: str) -> None:
        super().__init__(why)
        self.why = why


def _entities(gmsh: Any) -> list[tuple[int, int]]:
    return [(int(d), int(t)) for d, t in gmsh.model.getEntities()]


def _faces(gmsh: Any, body: int) -> int:
    """How many faces bound a body."""
    faces = gmsh.model.getBoundary([(3, body)], combined=False, oriented=False, recursive=False)
    return len({abs(t) for _, t in faces})


def _cut_copies(
    gmsh: Any, bodies: Sequence[int], fuzzy: float, asked: float
) -> tuple[list[int], int]:
    """Copies of ``bodies`` cut by each other with the boolean tolerance ``fuzzy`` (OpenCASCADE's
    general fuse, as the imprint step runs it), the bodies themselves left as they are. Returns
    each body's cut copy, in order, and the number of faces two of them share. Raises _NotCut
    where the cut is not an imprint: a body that overlaps another, a face two copies share that
    does not lie on both bodies as read (a gap closed by moving a face; ``asked`` is the
    detection tolerance its measure is a fraction of), a volume that changed."""
    occ = gmsh.model.occ
    volumes = [float(occ.getMass(3, t)) for t in bodies]
    # Copied one at a time, since a copy of several keeps what they share.
    copies = [occ.copy([(3, t)])[0][1] for t in bodies]
    tolerance = gmsh.option.getNumber(BOOLEAN_TOLERANCE)
    gmsh.option.setNumber(BOOLEAN_TOLERANCE, float(fuzzy))
    try:
        _, mapped = occ.fragment([(3, copies[0])], [(3, t) for t in copies[1:]])
        occ.synchronize()
    except Exception:
        raise _NotCut("failed") from None
    finally:
        gmsh.option.setNumber(BOOLEAN_TOLERANCE, tolerance)
    images = []
    for pieces in mapped[: len(copies)]:
        solids = [t for d, t in pieces if d == 3]
        if len(solids) != 1:
            raise _NotCut("overlap")
        images.append(int(solids[0]))
    if len(set(images)) != len(images):
        raise _NotCut("overlap")
    shared = _shared_faces(gmsh, images)
    if _moved(gmsh, shared, dict(zip(images, bodies, strict=True)), asked):
        raise _NotCut("gap")
    for before, image in zip(volumes, images, strict=True):
        after = float(occ.getMass(3, image))
        change = abs(after - before) / before if before > 0 else abs(after)
        if change > IMPORT_VOLUME_RTOL:
            raise _NotCut("failed")
    return images, len(shared)


def _grid_points(gmsh: Any, face: int, samples: int) -> Iterator[list[float]]:
    """Points of the face itself, not of a hole in it or of the surface beyond its edges: those
    of a grid over its parameters that lie on it, from the middle outwards."""
    lo, hi = gmsh.model.getParametrizationBounds(2, face)
    steps = [(k + 0.5) / samples for k in range(samples)]
    # The middle of a plain face is on it.
    steps.sort(key=lambda f: abs(f - 0.5))
    for fu in steps:
        for fv in steps:
            uv = [
                float(lo[0]) + fu * (float(hi[0]) - float(lo[0])),
                float(lo[1]) + fv * (float(hi[1]) - float(lo[1])),
            ]
            point = [float(c) for c in gmsh.model.getValue(2, face, uv)]
            if gmsh.model.isInside(2, face, point) > 0:
                yield point


def _edge_points(gmsh: Any, face: int) -> list[list[float]]:
    """The middle of each edge of the face."""
    points = []
    for _, edge in gmsh.model.getBoundary([(2, face)], combined=False, oriented=False):
        lo, hi = gmsh.model.getParametrizationBounds(1, abs(int(edge)))
        middle = [0.5 * (float(lo[0]) + float(hi[0]))]
        points.append([float(c) for c in gmsh.model.getValue(1, abs(int(edge)), middle)])
    return points


def _boxed_faces(gmsh: Any, body: int) -> list[tuple[int, list[float]]]:
    """A body's faces, each with its bounding box."""
    boundary = gmsh.model.getBoundary([(3, body)], combined=False, oriented=False)
    faces = sorted({abs(int(t)) for _, t in boundary})
    return [(face, [float(c) for c in gmsh.model.getBoundingBox(2, face)]) for face in faces]


def _off(
    gmsh: Any,
    faces: Sequence[tuple[int, Sequence[float]]],
    point: Sequence[float],
    reach: float,
    trimmed: bool,
) -> float:
    """How far ``point`` lies from the nearest of a body's ``faces``: infinite where none of them
    has it within ``reach`` of its box. With ``trimmed`` only a face whose own closest point lies
    on the face itself counts, not one on the surface beyond its edges."""
    best = math.inf
    for face, box in faces:
        if any(point[k] < box[k] - reach or point[k] > box[k + 3] + reach for k in range(3)):
            continue
        closest = [float(c) for c in gmsh.model.getClosestPoint(2, face, list(point))[0]]
        distance = math.dist(point, closest)
        if distance < best and (not trimmed or gmsh.model.isInside(2, face, closest) > 0):
            best = distance
    return best


def _moved(
    gmsh: Any, shared: Mapping[int, Sequence[int]], as_read: Mapping[int, int], asked: float
) -> bool:
    """True when a face that two cut copies share does not lie on both bodies as read: the
    boolean tolerance joined faces that stand apart, by moving one of them onto the other.

    ``shared`` is each shared face with the two copies it bounds, ``as_read`` each copy's body as
    read, which is still in the model. Points over the shared face (a grid over its parameters;
    for a face too narrow for any, the middles of its edges) are measured to the faces of each
    body as read, and are on it within ON_FACE_FRACTION of the detection tolerance ``asked``,
    the measure by which a bond's faces touch without a gap (`geometry/bonds.py`)."""
    on_face = ON_FACE_FRACTION * asked
    boxed: dict[int, list[tuple[int, list[float]]]] = {}
    for face, owners in shared.items():
        points = list(_grid_points(gmsh, face, FACE_SAMPLES))
        points = points or list(_grid_points(gmsh, face, 3 * FACE_SAMPLES))
        trimmed = bool(points)
        points = points or _edge_points(gmsh, face)
        for owner in owners:
            body = as_read[owner]
            if body not in boxed:
                boxed[body] = _boxed_faces(gmsh, body)
            if any(_off(gmsh, boxed[body], p, asked, trimmed) > on_face for p in points):
                return True
    return False


def _point_on(gmsh: Any, face: int) -> list[float] | None:
    """A point of the face itself: the first of a grid over its parameters that lies on it."""
    return next(_grid_points(gmsh, face, FACE_SAMPLES), None)


def _face_row(gmsh: Any, face: int) -> dict[str, Any]:
    return {
        "type": str(gmsh.model.getType(2, face)),
        "size": float(gmsh.model.occ.getMass(2, face)),
        "centre": [float(c) for c in gmsh.model.occ.getCenterOfMass(2, face)],
    }


def _pieces_of(
    gmsh: Any, faces: Sequence[int], body: int, piece_body: int, diagonal: float
) -> dict[int, list[dict[str, Any]]]:
    """For each of ``faces`` (faces of ``body`` as read), the faces of its cut copy ``piece_body``
    that lie on it, as rows to find them by once the model is read again: a face the cut left
    whole is one piece, a face it cut is every part of it."""
    wanted = set(faces)
    found: dict[int, list[dict[str, Any]]] = {face: [] for face in faces}
    olds = {face: _face_row(gmsh, face) for face in faces}
    boundary = gmsh.model.getBoundary([(3, piece_body)], combined=False, oriented=False)
    for _, tag in boundary:
        piece = abs(int(tag))
        row = _face_row(gmsh, piece)
        whole = next((f for f in wanted if _same(olds[f], row, diagonal)), None)
        if whole is not None:
            found[whole].append(row)
            continue
        point = _point_on(gmsh, piece)
        if point is None:
            continue
        for face in wanted:
            if olds[face]["type"] != row["type"]:
                continue
            closest, _ = gmsh.model.getClosestPoint(2, face, point)
            if math.dist(point, [float(c) for c in closest]) > RTOL * diagonal:
                continue
            if gmsh.model.isInside(2, face, [float(c) for c in closest]) > 0:
                found[face].append(row)
                break
    return found


def imprint_base(
    gmsh: Any, asked: float, diagonal: float, named_faces: Mapping[int, Sequence[int]]
) -> tuple[dict[str, Any], dict[int, int], dict[int, list[dict[str, Any]]]]:
    """Imprints the bodies of the model as read on each other (SPEC 3.3 "automatic on import",
    7.1 item 1; M20.26, ADR-253), and returns the record (ImportImprint), each new body's body as
    read, and, for the faces of ``named_faces`` (body as read -> its faces the file names), the
    rows of the faces they became.

    The bodies are cut by each other with no tolerance, which joins what coincides and nothing
    else, so the bodies that meet exactly are imprinted and no body is moved: bodies that stand a
    gap apart inside ``asked``, the import's detection tolerance, stay as the file has them,
    bonded across their gap. A second cut, at ``asked``, is only looked at and always dropped: it
    says what lies within the tolerance (the count of interfaces of a model where nothing is cut,
    and ``gap`` as the reason where bodies within it do not meet exactly). Bodies that overlap
    are left as the file has them. Every cut is tried on copies, so a model that is not imprinted
    is the model as read, entity for entity: where the cut gives no body a face more (bodies
    apart, or meeting over whole faces of both) or the bodies share no face (they meet along an
    edge or a line only, which the cut would divide), the copies are dropped and nothing is
    renumbered.
    """
    record: dict[str, Any] = {"tolerance": asked, "status": "none", "interfaces": 0}
    bodies = [int(t) for _, t in gmsh.model.getEntities(3)]
    if len(bodies) < 2:
        return record, {}, {}
    occ = gmsh.model.occ
    as_read = _entities(gmsh)

    def drop() -> None:
        """Takes away everything the cut made. Raises when the model is not as read again."""
        made = [(3, t) for _, t in gmsh.model.getEntities(3) if t not in bodies]
        if made:
            occ.remove(made, recursive=True)
        occ.synchronize()
        if _entities(gmsh) != as_read:
            raise RuntimeError("the model was not as read again after an imprint was undone")

    # What lies within the tolerance: looked at, never kept. A cut made at the tolerance also
    # joins an edge or a corner of one body to another body's that lies within it, and moves it
    # there (a block whose side stands 0.05 mm inside a plate's edge: the plate's face under it
    # ends at the block's side, and the plate is that much smaller); `_moved` measures the faces
    # two bodies share, not their edges. So the model is only ever cut with no tolerance, which
    # joins what coincides and nothing else (second reading of M20.26).
    why: str | None = None
    near = 0
    try:
        _, near = _cut_copies(gmsh, bodies, asked, asked)
    except _NotCut as not_cut:
        # Kept unless the exact cut has a reason of its own: bodies a little into each other
        # read as a gap closed at the tolerance, and as the overlap they are with none.
        why = not_cut.why
    occ.synchronize()
    drop()
    try:
        images, interfaces = _cut_copies(gmsh, bodies, 0.0, asked)
    except _NotCut as not_cut:
        occ.synchronize()
        drop()
        return {**record, "status": "left", "leftFor": not_cut.why}, {}, {}
    faces = [_faces(gmsh, t) for t in bodies]
    copies = separate(gmsh, images)
    # Kept only where two bodies share a part of a face and one of them gains a face by it. With
    # no face shared, a face the cut divided was divided along a line the bodies meet on (a
    # cylinder lying on a plate, a block standing on an edge): nothing to bond, left as read.
    if interfaces == 0 or [_faces(gmsh, t) for t in copies] == faces:
        drop()
        if why is not None:
            # Bodies the tolerance would have joined do not meet exactly: left as they are.
            return {**record, "status": "left", "leftFor": why}, {}, {}
        return {**record, "interfaces": near}, {}, {}
    pieces: dict[int, list[dict[str, Any]]] = {}
    for body, copy in zip(bodies, copies, strict=True):
        if named_faces.get(body):
            pieces.update(_pieces_of(gmsh, named_faces[body], body, copy, diagonal))
    occ.remove([(3, t) for t in bodies], recursive=True)
    occ.synchronize()
    record = {**record, "status": "imprinted", "interfaces": interfaces}
    return record, dict(zip(copies, bodies, strict=True)), pieces


def imprint_words(record: Mapping[str, Any], bodies: int) -> str:
    """The import's log line about its imprint."""
    tolerance = f"{float(record['tolerance']) * 1e3:g} mm"
    n = int(record["interfaces"])
    count = f"{n} interface{'' if n == 1 else 's'} found"
    found = f"{count} within {tolerance}"
    if record["status"] == "imprinted":
        return (
            f"Imprint: {count} where the bodies meet exactly; the part two bodies share is now "
            "a face of its own on each"
        )
    if record["status"] == "none":
        if bodies < 2:
            return "Imprint: one body, nothing to imprint"
        if n:
            return f"Imprint: {found}, each a whole face of both bodies; no face was cut"
        return "Imprint: no bodies meet over a part of a face; no face was cut"
    why = {
        "overlap": "bodies overlap",
        "gap": f"cutting bodies that lie within {tolerance} of each other would close the gap "
        "between them and move a face",
        "failed": "the cut failed",
        "invalid": "the cut model did not pass the validity check",
    }[str(record.get("leftFor") or "failed")]
    return (
        f"Imprint: the bodies are left as the file has them ({why}); touching faces are "
        "still bonded"
    )


# ---- the child ---------------------------------------------------------------------------------


def _healing(document: Mapping[str, Any]) -> Any:
    from mesh0_mesher.models import HealingSettings

    return HealingSettings.model_validate(document)


def _read(gmsh: Any, path: Path, healing: Mapping[str, Any]) -> dict[str, Any]:
    from mesh0_mesher.worker.geometry_io import load_geometry

    gmsh.model.add("prepared")
    return load_geometry(str(path), _healing(healing), log=_quiet, threads=1)


def _bodies_at(gmsh: Any) -> dict[int, tuple[float, list[float]]]:
    occ = gmsh.model.occ
    return {
        t: (float(occ.getMass(3, t)), [float(c) for c in occ.getCenterOfMass(3, t)])
        for _, t in gmsh.model.getEntities(3)
    }


def _base_names(
    gmsh: Any, notes: Mapping[str, Any], rows: Mapping[str, Any]
) -> tuple[dict[int, str], list[dict[str, Any]]]:
    """The names the STEP file gives the bodies, found again on the model as the import finds
    them (by volume and centre), "" for a body the file does not name; and the file's NS_ names
    as the engine's report of the import lists them (its ``cad_named_selections``)."""
    from mesh0_mesher.worker.geometry_worker import apply_kernel_labels, cad_named_selections

    bodies = [{**b, "name": ""} for b in rows["bodies"]]
    faces = [dict(f) for f in rows["faces"]]
    labels = (notes.get("kernel") or {}).get("labels")
    if labels:
        apply_kernel_labels(bodies, faces, labels, _diagonal(gmsh))
    return (
        {int(b["tag"]): str(b.get("name") or "") for b in bodies},
        cad_named_selections(bodies, faces),
    )


def _read_again(
    gmsh: Any,
    brep: Path,
    origin: Mapping[int, int],
    names: Mapping[int, str],
    healing: Mapping[str, Any],
    diagonal: float,
) -> tuple[dict[str, Any], dict[int, str], dict[int, int | None]]:
    """Writes the model as a BREP file and reads it again by the engine's own route, as a
    preparation is read: its rows, each body's name, and the body each came from. ``origin``
    gives a body of the model as it stands the body it was made from, where a step made it."""
    from mesh0_mesher.worker.geometry_worker import gmsh_rows

    at = _bodies_at(gmsh)
    named = {tag: names.get(origin.get(tag, tag), "") for tag in at}
    gmsh.write(str(brep))
    gmsh.clear()
    rows = gmsh_rows(_read(gmsh, brep, healing))
    after: dict[int, str] = {}
    came_from: dict[int, int | None] = {}
    for body in rows["bodies"]:
        tag = int(body["tag"])
        twin = next(
            (
                t
                for t, (size, centre) in at.items()
                if abs(size - float(body["volume"])) <= RTOL * max(abs(size), 1e-300)
                and math.dist(centre, body["centroid"]) <= RTOL * diagonal
            ),
            None,
        )
        after[tag] = named.get(twin, "") if twin is not None else ""
        came_from[tag] = origin.get(twin, twin) if twin is not None else None
    return rows, after, came_from


def _named_faces(
    selections: Sequence[Mapping[str, Any]], rows: Mapping[str, Any]
) -> dict[int, list[int]]:
    """The faces the file's NS_ names name, by the body each belongs to."""
    named = {int(t) for s in selections if int(s.get("dim", 3)) == 2 for t in s["tags"]}
    by_body: dict[int, list[int]] = {}
    for body in rows["bodies"]:
        own = sorted(named & {int(t) for t in body.get("face_tags") or []})
        if own:
            by_body[int(body["tag"])] = own
    return by_body


def moved_selections(
    selections: Sequence[Mapping[str, Any]],
    before: Mapping[str, Any],
    after: Mapping[str, Any],
    came_from: Mapping[int, int | None],
    pieces: Mapping[int, Sequence[Mapping[str, Any]]],
    diagonal: float,
) -> list[dict[str, Any]]:
    """The file's NS_ names on the imprinted model: a body by the body it came from, a face by
    the faces it became (``pieces``, found again by size and place among its body's faces)."""
    body_of = {int(t): int(b["tag"]) for b in before["bodies"] for t in b.get("face_tags") or []}
    new = found_rows(after)
    out = []
    for selection in selections:
        dim = int(selection.get("dim", 3))
        tags: set[int] = set()
        for tag in (int(t) for t in selection["tags"]):
            if dim == 3:
                tags.update(t for t, old in came_from.items() if old == tag)
                continue
            owners = {t for t, old in came_from.items() if old == body_of.get(tag)}
            for piece in pieces.get(tag, ()):
                tags.update(
                    int(row["tag"])
                    for row in new["faces"]
                    if owners & set(row["bodies"]) and _same(piece, row, diagonal)
                )
        if tags:
            out.append({"name": selection["name"], "dim": dim, "tags": sorted(tags)})
    return out


def final_names(names: Mapping[int, str]) -> dict[int, str | None]:
    """Each body's name as topology.json holds it: a name the file repeats is numbered (" (2)",
    as the import numbers repeated part names), and a body the file does not name has none."""
    from mesh0_mesher.worker.geometry_worker import unique_body_names

    named = [{"tag": t, "name": n} for t, n in sorted(names.items()) if n]
    unique_body_names(named)
    by_tag = {int(b["tag"]): str(b["name"]) for b in named}
    return {t: body_name(by_tag[t]) if t in by_tag else None for t in sorted(names)}


def _outcome(step: Any, status: str, **fields: Any) -> dict[str, Any]:
    outcome: dict[str, Any] = {
        "id": step.id,
        "kind": step.kind,
        "status": status,
        "message": "",
        "before": None,
        "after": None,
        "removed": {"bodies": [], "faces": [], "edges": []},
        "volumeBefore": None,
        "volumeAfter": None,
    }
    outcome.update(fields)
    return outcome


def apply(job_dir: Path) -> dict[str, Any]:
    import gmsh

    from mesh0_mesher.geometry_kernel.shapes import KernelError
    from mesh0_mesher.worker.geometry_io import init_gmsh
    from mesh0_mesher.worker.geometry_worker import gmsh_rows

    document = json.loads((job_dir / APPLY_INPUT).read_text())
    recipe = PrepRecipe.model_validate(document["recipe"])
    preview = bool(document["preview"])
    unit = UnitReading.model_validate(document["unit"])
    scaling = float(document["scaling"])
    # The engine's recipe of the steps it has a kind for, as the adapter translated it.
    from mesh0_mesher.geometry_kernel.recipe import parse_recipe

    engine = {
        s.id: s for s in parse_recipe((job_dir / document["engine_recipe"]).read_text()).steps
    }
    work = job_dir / "steps"
    work.mkdir(exist_ok=True)

    init_gmsh(threads=1)
    try:
        emit("progress", progress=0, phase="import", message="Reading the geometry")
        try:
            notes = _read(gmsh, Path(document["source_path"]), document["healing"])
        except KernelError:
            raise Failure(
                "user_fault",
                "step_unreadable",
                "The file could not be read as a STEP model. Check that the file is complete, "
                "then export it again from your CAD system.",
            ) from None
        rows = gmsh_rows(notes)
        if not rows["bodies"]:
            raise Failure("user_fault", "no_solids", "The geometry holds no solid body.")
        handoff = ((notes.get("kernel") or {}).get("handoff") or {}).get("counts")
        healing = {
            "before": {k: int(handoff[k]) for k in ("bodies", "faces", "edges")}
            if handoff
            else counts(rows),
            "after": counts(rows),
        }
        names, selections = _base_names(gmsh, notes, rows)
        facts_scale = float(notes.get("scale", 1.0))
        prepared_healing = document["prepared_healing"]

        # The reading's own imprint of touching bodies (M20.26, ADR-253), before any step.
        imprinted: dict[str, Any] | None = None
        ask = document.get("imprint")
        if ask is not None:
            emit("progress", progress=5, phase="imprint", message="Imprinting touching bodies")
            box = bounding_box(gmsh, -1, -1)
            asked = (
                float(ask["tolerance"])
                if ask.get("tolerance") is not None
                else bond_tolerance(math.dist(box[:3], box[3:]))
            )
            diagonal = _diagonal(gmsh)
            try:
                imprinted, origin, pieces = imprint_base(
                    gmsh, asked, diagonal, _named_faces(selections, rows)
                )
            except Exception as error:
                # Never the import's failure: the model is read again and stays as the file has it.
                emit(
                    "log",
                    level="warning",
                    text=f"The bodies could not be imprinted ({type(error).__name__}: {error}); "
                    "the model stays as the file has it",
                )
                gmsh.clear()
                notes = _read(gmsh, Path(document["source_path"]), document["healing"])
                rows = gmsh_rows(notes)
                imprinted = {
                    "tolerance": asked,
                    "status": "left",
                    "interfaces": 0,
                    "leftFor": "failed",
                }
            if imprinted["status"] == "imprinted":
                as_read = rows
                rows, names, came_from = _read_again(
                    gmsh, work / BASE_MODEL, origin, names, prepared_healing, diagonal
                )
                selections = moved_selections(
                    selections, as_read, rows, came_from, pieces, diagonal
                )
            emit("log", level="info", text=imprint_words(imprinted, len(rows["bodies"])))

        outcomes: list[dict[str, Any]] = []
        # What the defeature, scale and fix-interferences steps changed, for the matcher between
        # preparations (M20.10i, M20.14, M22.13), in the recipe's order.
        changes: list[dict[str, Any]] = []
        failed: StepFailed | None = None
        steps = [s for s in recipe.steps if not isinstance(s, HealStep)]
        for index, step in enumerate(steps):
            if failed is not None:
                outcomes.append(_outcome(step, "not_reached"))
                continue
            emit(
                "progress",
                progress=10 + 80 * index / max(len(steps), 1),
                phase="prepare",
                message=f"Step {index + 1} of {len(steps)}: {WORDS[step.kind]}",
            )
            diagonal = _diagonal(gmsh)
            before = found_rows(rows)
            start = {"before": counts(rows, diagonal), "volumeBefore": volume(rows)}
            if isinstance(step, LeaveLooseFacesStep):
                # The model already lacks them: the step records the choice and changes nothing.
                n = left_out(
                    kernel_facts.loose_faces(Path(document["source_path"])),
                    healing["before"]["bodies"],
                    healing["before"]["faces"],
                    healing["after"]["faces"],
                )
                if n == 0:
                    failed = StepFailed(
                        "every face of the file belongs to a solid, so there are no loose faces "
                        "to leave out."
                    )
                    outcomes.append(_outcome(step, "failed", message=failed.message, **start))
                    continue
                outcomes.append(
                    _outcome(
                        step,
                        "applied",
                        after=counts(rows, diagonal),
                        volumeAfter=volume(rows),
                        leftOut=n,
                        **start,
                    )
                )
                continue
            try:
                origin, extra = APPLY[step.kind](gmsh, step, before, diagonal, engine.get(step.id))
                if CHANGES in extra:
                    changes.append(extra.pop(CHANGES))
                factor = float(extra.pop(SCALED, 1.0))
                if factor != 1.0:
                    # Every entity is where the scale put it: none of them is removed.
                    before = scaled_rows(before, factor)
            except StepFailed as error:
                failed = error
                outcomes.append(
                    _outcome(step, "failed", message=error.message, **start, **error.found)
                )
                continue
            # The model as the preparation of the steps so far: written and read again.
            rows, names, came_from = _read_again(
                gmsh, work / f"step-{index + 1}.brep", origin, names, prepared_healing, diagonal
            )
            outcomes.append(
                _outcome(
                    step,
                    "applied",
                    after=counts(rows, _diagonal(gmsh)),
                    removed=removed(
                        before, found_rows(rows), max(diagonal, _diagonal(gmsh)), came_from
                    ),
                    volumeAfter=volume(rows),
                    **start,
                    **extra,
                )
            )

        if failed is not None and not preview:
            index = next(i for i, o in enumerate(outcomes) if o["status"] == "failed")
            raise Failure(
                "user_fault",
                "step_failed",
                f"Step {index + 1} ({WORDS[steps[index].kind]}, '{steps[index].id}') of the "
                f"recipe cannot be applied: {failed.message}",
            )
        emit("progress", progress=90, phase="prepare", message="Writing the prepared model")
        topo = topology(gmsh, unit, scaling)
        summary = {
            "bodies": len(topo.bodies),
            "faces": len(topo.faces),
            "edges": len(topo.edges or []),
            "size": topo.size,
            "bbox": topo.bbox,
        }
        if not preview:
            gmsh.write(str(job_dir / MODEL))
    finally:
        gmsh.finalize()

    record = {
        "steps": outcomes,
        "summary": summary,
        "names": {str(t): n for t, n in final_names(names).items()},
        "healing": healing,
        "facts_scale": facts_scale,
        "rows": rows,
        # Leaving loose faces out changes nothing in the model (ADR-243).
        "changed": any(not isinstance(s, LeaveLooseFacesStep) for s in steps),
        # What the reading did about touching bodies (M20.26): None where it was not asked.
        "imprint": imprinted,
        # The file's NS_ names on the model before the steps, where the reading imprinted it.
        "named_selections": selections
        if imprinted is not None and imprinted["status"] == "imprinted"
        else None,
        # What the defeature, scale and fix-interferences steps changed (topology.json's
        # changes): None where none ran.
        "changes": changes or None,
    }
    (job_dir / APPLIED).write_text(json.dumps(record), encoding="utf-8")
    return {"steps": len(outcomes), **summary}


def main(argv: list[str]) -> int:
    job_dir = Path(argv[1])
    try:
        summary = apply(job_dir)
    except Failure as failure:
        emit("error", error=failure.message, category=failure.category, cause=failure.cause)
        return 3
    except Exception as error:  # reported to the parent, which fails the job as a platform fault
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2
    emit("result", **summary)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
