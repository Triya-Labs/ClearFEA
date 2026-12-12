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
- leave loose faces (M20.22, ADR-243): the faces of the file in no solid, which the model as read
  already lacks, are left out by the user's choice; the model is unchanged, and the step fails
  when the file has no such face. The check of the preparation then blocks on them no more.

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
import sys
import traceback
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from ..geometry.importer import body_name, topology
from ..spec.geometry_schema import UnitReading
from ..spec.prep_recipe_schema import (
    HealStep,
    ImprintStep,
    LeaveLooseFacesStep,
    PrepRecipe,
    RecipeTarget,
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
#: An imprint leaves every body's volume as it was, to this fraction: bodies that touch are only
#: cut. A body whose volume changes more had a gap the tolerance closed (ADR-221).
IMPRINT_VOLUME_RTOL = 1e-6
#: The Gmsh option that sets the fuzzy value of OpenCASCADE's boolean operations.
BOOLEAN_TOLERANCE = "Geometry.ToleranceBoolean"


class StepFailed(Exception):
    """A step that cannot be applied to this model; the message says why, for the user."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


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


def counts(rows: Mapping[str, Sequence[Mapping[str, Any]]]) -> dict[str, int]:
    """Bodies, faces and edges as topology.json counts them: an edge of no length (the apex of a
    cone) is not one of its edges."""
    return {
        "bodies": len(rows["bodies"]),
        "faces": len(rows["faces"]),
        "edges": sum(1 for e in rows["edges"] if float(e["length"]) > 0),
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
    """The bodies cut by each other within the tolerance, then each with its own faces again."""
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
    volumes = {t: float(occ.getMass(3, t)) for t in targets}
    tolerance = gmsh.option.getNumber(BOOLEAN_TOLERANCE)
    gmsh.option.setNumber(BOOLEAN_TOLERANCE, float(step.tolerance))
    try:
        _, mapped = occ.fragment([(3, targets[0])], [(3, t) for t in targets[1:]])
        occ.synchronize()
    finally:
        gmsh.option.setNumber(BOOLEAN_TOLERANCE, tolerance)
    images = []
    for tag, pieces in zip(targets, mapped[: len(targets)], strict=True):
        solids = [t for d, t in pieces if d == 3]
        if len(solids) != 1:
            raise StepFailed(
                f"Body {tag} overlaps another body, so they cannot be imprinted: imprint is for "
                "bodies that touch. Remove the overlap first."
            )
        images.append(solids[0])
    for tag, image in zip(targets, images, strict=True):
        after = float(occ.getMass(3, image))
        change = abs(after - volumes[tag]) / volumes[tag] if volumes[tag] > 0 else abs(after)
        if change > IMPRINT_VOLUME_RTOL:
            raise StepFailed(
                f"Imprinting would change the volume of body {tag} by {change:.2g} of it: the "
                "tolerance closes a gap between bodies that do not touch, and moves their faces "
                "to do it. Lower the tolerance below the gap, or close the gap in your CAD system."
            )
    shared = sum(
        1
        for _, face in gmsh.model.getEntities(2)
        if len(set(gmsh.model.getAdjacencies(2, face)[0]) & set(images)) == 2
    )
    copies = separate(gmsh, images)
    return dict(zip(copies, targets, strict=True)), {"interfaces": shared}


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
    for number, tags in enumerate(groups, start=1):
        volumes = {t: float(occ.getMass(3, t)) for t in tags}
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
        for tag, image in zip(tags, images, strict=True):
            after = float(occ.getMass(3, image))
            change = abs(after - volumes[tag]) / volumes[tag] if volumes[tag] > 0 else abs(after)
            if change > IMPRINT_VOLUME_RTOL:
                raise StepFailed(
                    f"Sharing topology would change the volume of body {tag} by {change:.2g} of "
                    f"it, so the bodies of group {number} do not meet exactly: they overlap, or "
                    "leave a gap too small to see. Make them meet exactly in your CAD system, or "
                    "leave one of them out of the group, where it stays bonded."
                )
        shared = _shared_faces(gmsh, images)
        # Faces of two bodies of the group that lie on each other but were not made one face:
        # they touch as a bond would find them, without meeting exactly.
        # Measured with the bonds' tolerance as the boolean's fuzzy value, which finds the common
        # part of two faces that lie that close (the model itself is not changed by it).
        touch = bond_tolerance(diagonal)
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


APPLY = {"split": split, "imprint": imprint, "suppress_body": suppress, "share_topology": share}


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


def _base_names(gmsh: Any, notes: Mapping[str, Any], rows: Mapping[str, Any]) -> dict[int, str]:
    """The names the STEP file gives the bodies, found again on the model as the import finds
    them (by volume and centre); "" for a body the file does not name."""
    from mesh0_mesher.worker.geometry_worker import apply_kernel_labels

    bodies = [{**b, "name": ""} for b in rows["bodies"]]
    faces = [dict(f) for f in rows["faces"]]
    labels = (notes.get("kernel") or {}).get("labels")
    if labels:
        apply_kernel_labels(bodies, faces, labels, _diagonal(gmsh))
    return {int(b["tag"]): str(b.get("name") or "") for b in bodies}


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
        names = _base_names(gmsh, notes, rows)
        facts_scale = float(notes.get("scale", 1.0))
        prepared_healing = document["prepared_healing"]

        outcomes: list[dict[str, Any]] = []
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
            start = {"before": counts(rows), "volumeBefore": volume(rows)}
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
                        after=counts(rows),
                        volumeAfter=volume(rows),
                        leftOut=n,
                        **start,
                    )
                )
                continue
            try:
                origin, extra = APPLY[step.kind](gmsh, step, before, diagonal, engine.get(step.id))
            except StepFailed as error:
                failed = error
                outcomes.append(_outcome(step, "failed", message=error.message, **start))
                continue
            at = _bodies_at(gmsh)
            named = {tag: names.get(origin.get(tag, tag), "") for tag in at}
            # The model as the preparation of the steps so far: written and read again.
            brep = work / f"step-{index + 1}.brep"
            gmsh.write(str(brep))
            gmsh.clear()
            notes = _read(gmsh, brep, prepared_healing)
            rows = gmsh_rows(notes)
            names = {}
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
                names[tag] = named.get(twin, "") if twin is not None else ""
                came_from[tag] = origin.get(twin, twin) if twin is not None else None
            outcomes.append(
                _outcome(
                    step,
                    "applied",
                    after=counts(rows),
                    removed=removed(before, found_rows(rows), diagonal, came_from),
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
