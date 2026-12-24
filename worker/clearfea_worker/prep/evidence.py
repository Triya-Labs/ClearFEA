# SPDX-License-Identifier: AGPL-3.0-or-later
"""What stopped a mesh job, by entity (SPEC 4.5; M20.9d, ADR-304).

A mesh job that cannot finish says why in words (its failure message) and, beside them, which
body, face or edge stopped it and what to try: its evidence, which the job's completion carries
(`FailureEvidence` in jobs.schema.json) and the workbench turns into a Messages entry that names
and highlights the entities, saves them as a selection and opens each action's panel.

The evidence is read from what the job already knows when it fails, never measured again: the
engine's error (its per-body limit's rows, the faces whose surface meshes overlap, the body and
point where elements came out flat), the files ClearFEA's engine child wrote beside it (thin walls,
narrow gaps, crossed faces), the refusal's own rows (a body whose mesh does not hold its volume),
the preparation's topology (which body a face is on, the small features of the geometry check)
and the steps the engine announced before it stopped. A failure with nothing to name keeps its
words alone, with the situation and what to try where its cause says. Bodies that cross each
other stop no mesh job (ADR-304): the workbench warns about them from the topology, and the
situation's name is here only as the schema's.

Pure, but for `of_engine` reading the job folder's files.
"""

import json
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from ..spec.geometry_schema import Topology

#: The files ClearFEA's engine child writes into the job folder (`mesh_engine`'s names, which a
#: test holds these to; read here by name, since the child's module imports `volumes`, which
#: imports this one): the thin walls it sized, the narrow gaps proximity capture found, and the
#: faces whose surface meshes crossed when the volume mesh failed.
THIN_WALLS = "thin_walls.json"
PROXIMITY = "proximity.json"
CROSSINGS = "crossings.json"

#: SPEC 4.5's situations (jobs.schema.json `FailureSituation`), and a body whose faces lie on each
#: other, which no mesh size meshes (M20.51).
SIZE = "size"
SWEEP = "sweep"
SMALL_FEATURES = "small_features"
CROSSING = "crossing"
CRASH = "crash"
VOLUME = "volume"
SETTINGS = "settings"
FOLDED = "folded"

#: What a failed mesh job offers (jobs.schema.json `FailureAction`).
MESH_SIZE = "mesh_size"
CURVATURE = "curvature"
ORDER = "order"
ALGORITHM = "algorithm"
LOCAL_SIZE = "local_size"
REGION = "region"
MERGE_FACES = "merge_faces"
COLLAPSE_EDGES = "collapse_edges"
DEFEATURE = "defeature"
SPLIT = "split"
SUPPRESS = "suppress"
TETRAHEDRA = "tetrahedra"
SOURCE = "source"
FIX_INTERFERENCES = "fix_interferences"
RETRY = "retry"
REPORT = "report"

#: Where a fold's refusal names its body, faces and edges (`sharp_edges.refusal`, M20.51): "in
#: body 2, faces 7 and 9 lie on each other along edges 12 and 13".
FOLD_PLACE = re.compile(
    r"in body (\d+), faces (\d+) and (\d+) lie on each other"
    r"(?: along edges? (\d+(?:(?:, | and )\d+)*))?"
)

#: The engine's crash-guarded steps (its `announce`), and ClearFEA's children's phases, in words.
STEPS = {
    "wrap": "wrapping the model",
    "mesh_2d": "meshing the faces",
    "mesh_3d": "meshing the volume",
    "inflation": "growing layers",
    "repair_remesh": "repair's re-mesh with a finer size",
    "import": "reading the model",
    "imprint": "reading the model",
    "prepare": "reading the model",
    "check": "checking the model",
    "shell": "making the shell mesh",
    "sweep": "sweeping hexahedra",
    "meshing": "meshing",
    "surface": "meshing the faces",
    "repair": "repairing failing elements",
    "high_order": "making the elements quadratic",
    "instances": "copying meshes onto repeated bodies",
    "quality": "measuring the mesh's quality",
    "handover": "checking the engine's mesh",
}

#: Gmsh's words as it starts on an entity, and as it starts a volume mesh of several at once.
MESHING = re.compile(r"Meshing (curve|surface|volume) (\d+)")
VOLUMES = re.compile(r"3D Meshing (\d+) volumes? with")
DIMENSIONS = {"curve": 1, "surface": 2, "volume": 3}

#: Causes that are faults in ClearFEA rather than in the model or its settings: the job stopped
#: inside a step, which the evidence names.
CRASHES = frozenset(
    {
        "engine_crashed",
        "engine_error",
        "adapter_error",
        "handover_mismatch",
        "topology_mismatch",
        "volume_unmeasured",
    }
)
#: The crash no mesh setting changes: the model read for meshing is not the one its import read.
#: Every other crash comes from the mesh asked for, so the same settings are likely to stop at the
#: same place on the same machine (M24.39, ADR-412).
WRONG_MODEL = "topology_mismatch"
#: What such a crash's message says to do.
ANOTHER_MESH = (
    "The same settings are likely to stop there again; another fineness or method may not."
)
#: Causes that name a control of the mesh that does not fit the model.
SETTINGS_CAUSES = frozenset({"sizing_refused", "local_size_too_large", "unknown_tags"})
#: The cause of a body whose faces lie on each other (`meshing.FOLDED_CAUSE`, which a test holds
#: this to).
FOLDED_CAUSE = "folded_faces"


@dataclass(frozen=True)
class Evidence:
    """What stopped a mesh job (`FailureEvidence`): tags are the mesh's preparation's; ``point``
    is in metres."""

    situation: str
    bodies: tuple[int, ...] = ()
    faces: tuple[int, ...] = ()
    edges: tuple[int, ...] = ()
    actions: tuple[str, ...] = ()
    point: tuple[float, float, float] | None = None
    step: str | None = None

    def as_json(self) -> dict[str, Any]:
        """The evidence as the completion sends it (camel case, optional fields left out)."""
        out: dict[str, Any] = {
            "situation": self.situation,
            "bodies": sorted(set(self.bodies)),
            "faces": sorted(set(self.faces)),
            "edges": sorted(set(self.edges)),
            "actions": list(dict.fromkeys(self.actions)),
        }
        if self.point is not None:
            out["point"] = [float(v) for v in self.point]
        if self.step:
            out["step"] = self.step
        return out


def attach(failure: Exception, evidence: Evidence | None) -> Exception:
    """``failure`` with ``evidence``, unless it holds some already; returns it, for `raise`."""
    if evidence is not None and getattr(failure, "evidence", None) is None:
        failure.evidence = evidence  # type: ignore[attr-defined]
    return failure


def safely(read: Callable[..., Evidence | None], *args: Any) -> Evidence | None:
    """The evidence ``read(*args)`` finds, or None where reading it fails: the evidence is read
    after the job has failed, from files and words that may be cut short, and a fault in reading
    it must never take the place of the failure it is about, whose cause and words the job
    reports whatever the evidence."""
    try:
        return read(*args)
    except Exception:  # noqa: BLE001 - any fault here costs the evidence only, never the failure
        return None


@dataclass
class Steps:
    """Watches a job's events for the last step it entered: the engine's crash-guarded stages
    (`stage` events) and the progress phases of every child. A crash is reported in the step it
    was in (SPEC 4.5)."""

    on_event: Callable[[dict[str, Any]], None]
    stage: str | None = None
    phase: str | None = None
    message: str | None = None
    entered: list[str] = field(default_factory=list)
    #: The entity the mesher said last it was meshing in the step open (Gmsh's "Meshing surface
    #: 12"), as (dimension, tag): the body or face a crash was on.
    entity: tuple[int, int] | None = None
    #: The volumes the step open meshes together (Gmsh's "3D Meshing 1 volume"), when it said.
    volumes: int | None = None

    def __call__(self, event: dict[str, Any]) -> None:
        kind = event.get("event")
        if kind == "stage":
            stage = event.get("stage")
            if stage:
                self.stage = str(stage)
                self.entered.append(self.stage)
            else:
                self.stage = None
            self.entity, self.volumes = None, None
        elif kind == "progress":
            self.phase = str(event.get("phase") or "") or None
            self.message = str(event.get("message") or "") or None
            self.entity, self.volumes = None, None
        elif kind == "log":
            text = str(event.get("text") or "")
            if found := MESHING.search(text):
                self.entity = (DIMENSIONS[found.group(1)], int(found.group(2)))
            elif found := VOLUMES.search(text):
                self.volumes = int(found.group(1))
        self.on_event(event)

    def where(
        self, reference: Topology | None
    ) -> tuple[tuple[int, ...], tuple[int, ...], tuple[int, ...]]:
        """The bodies, faces and edges the step open was on, as far as the mesher said: the face
        or edge it was meshing and its bodies, the volume, or the model's one body when it meshed
        every volume at once and there is one."""
        if reference is None:
            return (), (), ()
        bodies = {b.tag for b in reference.bodies}
        if self.entity is not None:
            dim, tag = self.entity
            if dim == 3 and tag in bodies:
                return (tag,), (), ()
            if dim == 2 and tag in {f.tag for f in reference.faces}:
                return tuple(bodies_of(reference, [tag])), (tag,), ()
            if dim == 1 and tag in {e.tag for e in reference.edges or []}:
                return tuple(bodies_of(reference, edges=[tag])), (), (tag,)
        if self.volumes == 1 and len(bodies) == 1:
            return tuple(bodies), (), ()
        return (), (), ()

    def words(self) -> str | None:
        """The step the job was in, in words: a crash-guarded stage still open, else the last
        progress phase."""
        for name in (self.stage, self.phase):
            if name:
                return STEPS.get(name, name.replace("_", " "))
        return self.message


def bodies_of(
    reference: Topology, faces: Iterable[int] = (), edges: Iterable[int] = ()
) -> list[int]:
    """The bodies the faces, and the faces of the edges, are on, in tag order."""
    face_set = set(faces)
    edge_set = set(edges)
    for edge in reference.edges or []:
        if edge.tag in edge_set:
            face_set.update(edge.faces)
    return sorted({b for f in reference.faces if f.tag in face_set for b in f.bodies})


def small_features(
    reference: Topology, faces: Iterable[int] = (), edges: Iterable[int] = ()
) -> dict[str, set[int]]:
    """Which of ``faces`` and ``edges`` the geometry check lists as small features: the faces
    (small or sliver) and the edges (short)."""
    face_set, edge_set = set(faces), set(edges)
    found: dict[str, set[int]] = {"faces": set(), "edges": set()}
    for s in reference.small_features or []:
        if s.kind in ("small_face", "sliver_face") and s.tag in face_set:
            found["faces"].add(s.tag)
        elif s.kind == "short_edge" and s.tag in edge_set:
            found["edges"].add(s.tag)
    return found


def small_features_on(reference: Topology, bodies: Iterable[int]) -> dict[str, set[int]]:
    """The geometry check's small features on ``bodies``: small and sliver faces, short edges."""
    wanted = set(bodies)
    faces = {f.tag for f in reference.faces if wanted & set(f.bodies)}
    edges = {e.tag for e in reference.edges or [] if set(e.faces) & faces}
    return small_features(reference, faces, edges)


def _feature_actions(features: dict[str, set[int]]) -> tuple[str, ...]:
    """What small features offer (SPEC 4.5's third row): merge the faces, collapse the edges,
    defeature."""
    actions: list[str] = []
    if features["faces"]:
        actions += [MERGE_FACES, DEFEATURE]
    if features["edges"]:
        actions.append(COLLAPSE_EDGES)
    return tuple(actions)


def faces_in_the_way(
    reference: Topology, faces: Iterable[int], *, base: tuple[str, ...]
) -> Evidence:
    """Faces a body could not be meshed at: a small-features situation when the geometry check
    lists any of them, with its actions first, else a size situation with ``base``."""
    tags = sorted(set(faces))
    features = small_features(reference, tags)
    bodies = tuple(bodies_of(reference, tags))
    if features["faces"]:
        return Evidence(
            SMALL_FEATURES, bodies, tuple(tags), actions=(*_feature_actions(features), *base)
        )
    return Evidence(SIZE, bodies, tuple(tags), actions=base)


def _read(job_dir: Path | None, name: str) -> Any:
    if job_dir is None:
        return None
    try:
        return json.loads((job_dir / name).read_text())
    except (OSError, ValueError):
        return None


def _rows(value: Any) -> list[dict[str, Any]]:
    return [r for r in value if isinstance(r, dict)] if isinstance(value, list) else []


def _faces_of_body(reference: Topology, body: int) -> set[int]:
    return {f.tag for f in reference.faces if body in f.bodies}


def too_large(error: dict[str, Any], reference: Topology, job_dir: Path | None) -> Evidence:
    """A body over the per-body limit (SPEC 4.5's first row): the body with the most elements, and
    what made it so many where the job knows: the faces of its thin walls the job sized, else the
    two sides of its narrow gaps proximity capture found (a wall thinner than its elements, kept
    or left out), with a local size on them first; else the small features of the geometry check
    on it, with merging and defeaturing them after a coarser size (the row's "merge the small
    faces; defeature")."""
    rows = _rows(error.get("part_cap"))
    worst = max(rows, key=lambda row: float(row.get("elements") or 0), default={})
    try:
        body = int(worst.get("body"))
    except (TypeError, ValueError):
        return Evidence(SIZE, actions=(MESH_SIZE,))
    mine = _faces_of_body(reference, body)
    faces: set[int] = set()
    for wall in _rows(_read(job_dir, THIN_WALLS)):
        pair = {int(f) for f in wall.get("faces") or []}
        if pair & mine:
            faces |= pair
    if not faces:
        for gap in _rows(_read(job_dir, PROXIMITY)):
            pair = {int(f) for f in gap.get("faces") or []}
            if pair <= mine:
                faces |= pair
    if faces:
        return faces_in_the_way(reference, faces, base=(LOCAL_SIZE, MESH_SIZE))
    features = small_features_on(reference, [body])
    return Evidence(
        SIZE,
        (body,),
        tuple(sorted(features["faces"])),
        tuple(sorted(features["edges"])),
        actions=(MESH_SIZE, *_feature_actions(features)),
    )


def crossed_wall(reference: Topology, job_dir: Path | None) -> Evidence | None:
    """The two sides of a thin wall whose surface meshes crossed (M20.47), as `meshing.crossed_wall`
    finds them: the thinnest such wall's faces."""
    crossed = _rows(_read(job_dir, CROSSINGS))
    left = {
        tuple(sorted(int(f) for f in p.get("faces") or [])): float(p.get("gap") or 0.0)
        for p in _rows(_read(job_dir, PROXIMITY))
        if not p.get("kept", True)
    }
    walls = [tuple(sorted(int(f) for f in row.get("faces") or [])) for row in crossed]
    walls = [w for w in walls if w in left]
    if not walls:
        return None
    wall = min(walls, key=lambda w: left[w])
    return Evidence(SIZE, tuple(bodies_of(reference, wall)), wall, actions=(LOCAL_SIZE, MESH_SIZE))


def place(
    text: str,
    reference: Topology,
    near: Iterable[int] = (),
    sharp: Iterable[dict[str, Any]] = (),
) -> Evidence | None:
    """Where the mesher stopped, when its words say (`meshing.failed_place`): the faces whose
    surface meshes overlap, with the edge they meet at where it is a knife edge or a notch
    (``sharp``, the edges the engine's child read, M20.51), or the body and the point where
    elements came out flat, with the faces nearest it when the engine's child read them
    (``near``)."""
    from .meshing import BOUNDARY_FACES, FLAT_ELEMENTS, _sharp_between

    known = {f.tag for f in reference.faces}
    if found := BOUNDARY_FACES.search(text):
        faces = sorted({int(n) for n in re.findall(r"\d+", found.group(1))})
        if faces and set(faces) <= known:
            edge = _sharp_between(faces, list(sharp)) if len(faces) == 2 else None
            if edge is not None:
                # A knife edge or a notch: no size or algorithm meshes it, the CAD system's
                # change does (`meshing.place_advice`); the faces and the edge are shown.
                return Evidence(
                    SIZE, tuple(bodies_of(reference, faces)), tuple(faces), (int(edge["edge"]),)
                )
            return faces_in_the_way(reference, faces, base=(LOCAL_SIZE, MESH_SIZE, ALGORITHM))
    if found := FLAT_ELEMENTS.search(text):
        body = int(found.group(2))
        try:
            point = tuple(float(v) for v in found.group(3).split(","))
        except ValueError:
            point = ()
        if body in {b.tag for b in reference.bodies} and len(point) == 3:
            beside = tuple(f for f in near if f in known)[:3]
            return Evidence(
                SIZE,
                (body,),
                beside,
                actions=(REGION, MESH_SIZE, ALGORITHM),
                point=(point[0], point[1], point[2]),
            )
    return None


def folded(text: str, reference: Topology) -> Evidence:
    """The bodies, faces and edges a fold's refusal names (M20.51, ADR-295): no mesh size fills
    them; with other bodies in the model, Suppress body leaves the folded ones out, where the
    refusal's words say so (they name three folds at most, and leave Suppress body out when every
    body folds, a body named or not)."""
    bodies: set[int] = set()
    faces: set[int] = set()
    edges: set[int] = set()
    for found in FOLD_PLACE.finditer(text):
        bodies.add(int(found.group(1)))
        faces.update((int(found.group(2)), int(found.group(3))))
        edges.update(int(n) for n in re.findall(r"\d+", found.group(4) or ""))
    others = len({b.tag for b in reference.bodies} - bodies) > 0
    return Evidence(
        FOLDED,
        tuple(sorted(bodies)),
        tuple(sorted(faces)),
        tuple(sorted(edges)),
        actions=(SUPPRESS,) if bodies and others and "Suppress body" in text else (),
    )


def sharp_tip(face: int, reference: Topology) -> Evidence:
    """The face whose sharp tip the mesher cannot fill: nothing in the workbench removes a cone's
    tip, so only the face is named."""
    return Evidence(SIZE, tuple(bodies_of(reference, [face])), (face,))


def of_engine(
    failure: Exception,
    outcome_error: dict[str, Any] | None,
    reference: Topology,
    job_dir: Path | None,
) -> Evidence | None:
    """The evidence of a failure the engine's child reported (``outcome_error``, its error
    event), by the failure's cause and the engine's words."""
    error = outcome_error or {}
    cause = str(getattr(failure, "cause", "") or "")
    text = str(error.get("error") or "")
    if cause == "mesh_too_large" and error.get("part_cap"):
        return too_large(error, reference, job_dir)
    if cause == "sharp_tip":
        faces = [f for f in re.findall(r"face (\d+)", str(failure)) if f.isdigit()]
        return sharp_tip(int(faces[0]), reference) if faces else Evidence(SIZE)
    if cause == FOLDED_CAUSE:
        return folded(str(failure), reference)
    if cause == "mesher_failed":
        from .meshing import _sharp_edges

        found = crossed_wall(reference, job_dir) or place(
            text,
            reference,
            [int(f) for f in error.get("nearFaces") or []],
            _sharp_edges(job_dir),
        )
        return found or Evidence(SIZE, actions=(MESH_SIZE, ALGORITHM))
    return None


def of_cause(
    failure: Exception, steps: Steps | None = None, reference: Topology | None = None
) -> Evidence | None:
    """The evidence of a failure that names no entity, by its cause: a crash in the step the job
    was in, on the body, face or edge the mesher said it was on, a control of the mesh that does
    not fit, a mesh too large as a whole. A crash offers another size or volume algorithm, never
    the same mesh again."""
    cause = str(getattr(failure, "cause", "") or "")
    if cause in CRASHES:
        actions = (REPORT,) if cause == WRONG_MODEL else (MESH_SIZE, ALGORITHM, REPORT)
        if steps is None:
            return Evidence(CRASH, actions=actions)
        bodies, faces, edges = steps.where(reference)
        return Evidence(CRASH, bodies, faces, edges, actions=actions, step=steps.words())
    if cause in SETTINGS_CAUSES:
        return Evidence(SETTINGS, actions=(MESH_SIZE,))
    if cause == "mesh_too_large":
        return Evidence(SIZE, actions=(MESH_SIZE,))
    if cause == "mesher_failed":
        return Evidence(SIZE, actions=(MESH_SIZE, ALGORITHM))
    return None


def volume_off(bodies: Iterable[int], order: int) -> Evidence:
    """Bodies whose mesh does not hold their volume (SPEC 4.5's last row, ADR-269): a local size
    of about a thin wall's thickness, a smaller size or curvature angle, quadratic elements."""
    actions = (LOCAL_SIZE, MESH_SIZE, CURVATURE, *((ORDER,) if order == 1 else ()))
    return Evidence(VOLUME, tuple(sorted(set(bodies))), actions=actions)


def with_step(evidence: Evidence, steps: Steps | None) -> Evidence:
    """``evidence`` with the step the job was in, for a crash that has none yet."""
    if evidence.situation != CRASH or evidence.step or steps is None:
        return evidence
    return replace(evidence, step=steps.words())
