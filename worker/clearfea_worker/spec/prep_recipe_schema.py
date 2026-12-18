# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type PrepRecipes = Annotated[Any, Field(title="PrepRecipes")]
"""
The prep recipe, version 1 (SPEC 3.8, ADR-210 reading 6, ADR-221): the steps that turn a geometry into a preparation, the prepare job's parameters and its result. A recipe is applied to the geometry's STEP file at its confirmed unit, step by step in order. Every length is in metres. Each step names its targets by fingerprint, with the tag of the preparation it was chosen on only as a hint. A recipe of another version, a step of an unknown kind and an unknown field are refused, so a recipe is never half-understood. Each message is a definition under $defs.
"""


type RecipeVector = Annotated[list[float], Field(max_length=3, min_length=3)]
"""
x, y, z in metres, or a direction.
"""


class RecipeFingerprint(BaseModel):
    """
    What the entity looks like, as topology.json's fingerprint gives it (SPEC 4.9 Identity): its centre in metres, its size (volume, area or length in cubic, square or plain metres) and its type (solid for a body; Gmsh's surface or curve type for a face or an edge). The neighbours of topology.json's fingerprint may ride along and are not read.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    centre: RecipeVector
    size: Annotated[float, Field(ge=0.0)]
    type: Annotated[str, Field(min_length=1)]
    neighbours: list[int] | None = None


class RecipeTarget(BaseModel):
    """
    A body, face or edge a step acts on: its fingerprint, which finds it, and its tag in the preparation it was chosen on, which is only a hint.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: Annotated[int, Field(ge=1)]
    fingerprint: RecipeFingerprint


type StepId = Annotated[str, Field(max_length=64, min_length=1)]
"""
The step's own id, unique in its recipe; a step keeps it from one preparation to the next.
"""


type PrepStepKind = Literal[
    "heal",
    "split",
    "imprint",
    "share_topology",
    "defeature",
    "merge_faces",
    "collapse_edges",
    "suppress_body",
    "face_split",
    "scale",
    "leave_loose_faces",
    "fix_interferences",
]
"""
The twelve kinds of version 1: the geometry-changing steps of SPEC 3.8 rule 2 and the plane face split and scale of 3.3 (ADR-210 reading 6), leaving the file's loose faces out (3.2, ADR-243) and fixing interferences (3.2, M22.13, ADR-333). Mesh settings are never recipe steps.
"""


class HealStep(BaseModel):
    """
    The healing options of SPEC 3.1 (ADR-218), applied as the file is read. At most one, and first: the recipe of a geometry's first preparation is one heal step with the options its import took, or no step when it took none.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["heal"]
    fix_degenerated: Annotated[bool, Field(alias="fixDegenerated")]
    fix_small_edges: Annotated[bool, Field(alias="fixSmallEdges")]
    fix_small_faces: Annotated[bool, Field(alias="fixSmallFaces")]
    sew_faces: Annotated[bool, Field(alias="sewFaces")]
    make_solids: Annotated[bool, Field(alias="makeSolids")]


class SplitStep(BaseModel):
    """
    Split a body by the plane through point with normal (SPEC 3.3). keep: both sides, or only the side the normal points to (positive) or the other (negative). Each side is a body with its own faces; two sides that are kept touch at the cut and are bonded as touching bodies are.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["split"]
    body: RecipeTarget
    point: RecipeVector
    normal: RecipeVector
    keep: Literal["both", "positive", "negative"]


class ImprintStep(BaseModel):
    """
    Imprint touching bodies on each other (SPEC 3.3): where two bodies touch within tolerance (metres; 0.1 mm is 0.0001), the faces of each are split so that the touching part is a face of its own on both sides. The bodies keep their own faces and are bonded as before. bodies: the bodies to imprint, every body when empty.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["imprint"]
    bodies: list[RecipeTarget]
    tolerance: Annotated[float, Field(gt=0.0)]


type Group = Annotated[list[RecipeTarget], Field(min_length=2)]


class ShareTopologyStep(BaseModel):
    """
    Share topology within each group of bodies (SPEC 3.3, 7.1): a group is meshed with common nodes on its shared faces and no bond is written inside it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["share_topology"]
    groups: Annotated[list[Group], Field(min_length=1)]


type MaxSize = Annotated[float, Field(gt=0.0)]


class DefeatureStep(BaseModel):
    """
    Remove features before meshing through the engine's defeaturing (SPEC 3.3; M20.10i, ADR-294). feature holes, fillets or chamfers: every hole, fillet or chamfer the engine recognises in the bodies listed (every body when bodies is empty) whose size is at most maxSize (metres: a hole's largest diameter, a fillet's radius, a chamfer's width), except one that holds a face listed in faces, which is kept. feature faces: exactly the faces listed, each connected group of them on one body removed as one feature; maxSize null and bodies empty. Each feature is removed on its own and kept only where its body is still one closed, valid solid (and, for a feature the engine recognised, its volume changed by no more than the feature accounts for); one that cannot be removed is left as it is and its reason said.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["defeature"]
    feature: Literal["holes", "fillets", "chamfers", "faces"]
    max_size: Annotated[MaxSize | None, Field(alias="maxSize")]
    bodies: list[RecipeTarget]
    faces: list[RecipeTarget]


class MergeFacesStep(BaseModel):
    """
    Virtual topology (SPEC 3.3; M20.10i, ADR-294): every strip face narrower than maxWidth (metres), a face at least four times longer than it is wide, is taken out of the model's topology, and the faces beside it meet at one of its long edges. No surface changes, so the CAD shape stays: the mesh leaves the surfaces by at most the width bridged, at those edges only (the outcome's deviation).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["merge_faces"]
    max_width: Annotated[float, Field(alias="maxWidth", gt=0.0)]


class CollapseEdgesStep(BaseModel):
    """
    Virtual topology (SPEC 3.3; M20.10i, ADR-294): every edge shorter than maxLength (metres) is taken out of the model's topology and its two ends become one vertex. No surface changes: the mesh leaves the model by at most the length bridged, at those vertices only (the outcome's deviation).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["collapse_edges"]
    max_length: Annotated[float, Field(alias="maxLength", gt=0.0)]


class SuppressBodyStep(BaseModel):
    """
    Suppress bodies (SPEC 3.3): they leave the preparation's model, so no mesh, bond or run holds them; the step itself records them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["suppress_body"]
    bodies: Annotated[list[RecipeTarget], Field(min_length=1)]


class FaceSplitStep(BaseModel):
    """
    Split faces by the plane through point with normal, for load patches (SPEC 3.3, ADR-210 reading 10); the bodies stay whole.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["face_split"]
    faces: Annotated[list[RecipeTarget], Field(min_length=1)]
    point: RecipeVector
    normal: RecipeVector


class ScaleStep(BaseModel):
    """
    Scale the model about the origin by factor (SPEC 3.1's Scale on the units banner, 3.3; ADR-210 reading 10).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["scale"]
    factor: Annotated[float, Field(gt=0.0)]


class LeaveLooseFacesStep(BaseModel):
    """
    Leave the file's loose faces out (SPEC 3.2, ADR-243): the faces of the file that belong to no solid, which the model as imported already lacks, are left out by the user's choice, so the geometry check's open sheet no longer blocks on them. The model is unchanged; a body whose own shell is open still blocks. At most one; it names no target, since the faces it leaves out are in no body of the model.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["leave_loose_faces"]


class FixInterferencesStep(BaseModel):
    """
    Fix interferences (SPEC 3.2, M22.13, ADR-333): where two of the bodies overlap, by more than the geometry check's interference line, the smaller (by volume) is subtracted from the larger on the engine's kernel, so the larger keeps only the space the smaller does not fill; the two are then imprinted on each other and bonded where they meet, as touching bodies are. A larger body overlapped by several smaller ones loses the space of each; the smaller keep their faces and volumes. bodies: the bodies to take part, every body when empty; a pair is fixed when both of its bodies are listed. The step fails when no two of them overlap, when a cut would leave a body in pieces or nothing of it, or when one of them shares faces with another body.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["fix_interferences"]
    bodies: list[RecipeTarget]


type PrepStep = (
    HealStep
    | SplitStep
    | ImprintStep
    | ShareTopologyStep
    | DefeatureStep
    | MergeFacesStep
    | CollapseEdgesStep
    | SuppressBodyStep
    | FaceSplitStep
    | ScaleStep
    | LeaveLooseFacesStep
    | FixInterferencesStep
)


class PrepRecipe(BaseModel):
    """
    A prep recipe, version 1: its steps, applied in order to the file as uploaded.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Literal[1]
    steps: list[PrepStep]


type ConfirmedUnit = Annotated[str, Field(max_length=20, min_length=1)]


class PrepareSource(BaseModel):
    """
    A preparation a new preparation is mapped from (M20.3d): its id, and its folder below the geometry's files, null for a first preparation, whose files are the geometry's own. Only the API reads the folder.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    preparation_id: Annotated[str, Field(alias="preparationId", max_length=100, min_length=1)]
    folder: str | None


type MatchStatus = Literal["matched", "ambiguous", "unmatched"]
"""
SPEC 3.4 rule 3: matched, the entity is found in the new preparation (as one entity, or as the pieces it was cut into, or as the one it was merged into); ambiguous, more than one entity fits and the user chooses; unmatched, none fits.
"""


type MatchedBy = Literal["name", "tag", "fingerprint", "pieces", "merged"]
"""
How a matched entity was found (SPEC 3.8 rule 6, in this order): name, by the body's name from the file where one body has it in both; tag, the same tag where the step left the entity as it was; fingerprint, one entity with its type, centre and size; pieces, the entities it was cut into, of its type, inside its box, whose sizes add up to its size about its centre; merged, the one entity it and others of its type were joined into.
"""


class EntityMatch(BaseModel):
    """
    Where one body, face or edge of the preparation mapped from is in the new one. tags: the new preparation's entities it became (one, or the pieces), empty unless matched. candidates: for an ambiguous one, the entities that fit, smallest tag first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    status: MatchStatus
    by: MatchedBy | None
    tags: list[int]
    candidates: list[int]


class PreparationMapping(BaseModel):
    """
    The matcher's mapping from one preparation to a newer one of the same geometry (SPEC 3.4 rules 1 and 2, 3.8 rule 6; M20.3d, ADR-228): a row for every body, face and edge of the preparation mapped from, in its order. Written by the prepare job as the file mapping-n.json beside the new preparation's files; every simulation set up on that preparation is re-mapped from it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Literal[1]
    from_preparation_id: Annotated[str, Field(alias="fromPreparationId")]
    bodies: list[EntityMatch]
    faces: list[EntityMatch]
    edges: list[EntityMatch]


class MatchCounts(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    matched: Annotated[int, Field(ge=0)]
    ambiguous: Annotated[int, Field(ge=0)]
    unmatched: Annotated[int, Field(ge=0)]


class MappingSummary(BaseModel):
    """
    A prepare job's mapping from one source preparation, counted: its bodies, faces and edges by status.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    from_preparation_id: Annotated[str, Field(alias="fromPreparationId")]
    bodies: MatchCounts
    faces: MatchCounts
    edges: MatchCounts


class PrepCounts(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    bodies: Annotated[int, Field(ge=0)]
    faces: Annotated[int, Field(ge=0)]
    edges: Annotated[int, Field(ge=0)]


class PrepRemoved(BaseModel):
    """
    The entities of the model before the step that the step takes away or replaces, by their tags there (the tags of the preparation the steps before it make).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    bodies: list[int]
    faces: list[int]
    edges: list[int]


class PrepBodyVolume(BaseModel):
    """
    A body a defeature step changed (M20.53, ADR-298), or a body of a pair a fix of interferences fixed (M22.13, ADR-333): its tag in the model before the step (a defeature keeps the bodies' numbers; a fix of interferences numbers the bodies of its pairs after the others, as an imprint of some of the bodies does), and its volume before and after the step in cubic metres, as the engine's kernel measures it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    body: Annotated[int, Field(ge=1)]
    volume_before: Annotated[float, Field(alias="volumeBefore", ge=0.0)]
    volume_after: Annotated[float, Field(alias="volumeAfter", ge=0.0)]


class PrepOverlap(BaseModel):
    """
    Two bodies a fix of interferences found overlapping (M22.13, ADR-333): the larger, which lost the space they shared, and the smaller, by their tags in the model before the step (after it, the bodies of the pairs come after the others), and the volume they shared in cubic metres, as the engine's kernel measures it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    larger: Annotated[int, Field(ge=1)]
    smaller: Annotated[int, Field(ge=1)]
    volume: Annotated[float, Field(ge=0.0)]


class PrepFeature(BaseModel):
    """
    A feature a defeature, merge faces or collapse edges step found (M20.10i, ADR-294): a hole, fillet or chamfer the engine recognised, a group of faces listed, a strip face or a short edge. size in metres: a hole's largest diameter, a fillet's radius, a chamfer's or a strip's width, an edge's length, the square root of a group of faces' area. faces and edges: its faces and edges in the model before the step, by their tags there. status: removed, or kept, with the reason. body and volumeChange: for a feature of a defeature step, the body it is on, by its tag in the model before the step, and how much removing it changed that body's volume, in cubic metres (more than 0 where the body grew, as when a hole is filled; 0 for a feature kept); the changes of a body's features add up to its own (M20.53, ADR-298).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    kind: Literal["hole", "fillet", "chamfer", "faces", "strip", "edge"]
    size: Annotated[float, Field(ge=0.0)]
    faces: list[int]
    edges: list[int]
    status: Literal["removed", "kept"]
    reason: str
    body: Annotated[int | None, Field(ge=1)] = None
    volume_change: Annotated[float | None, Field(alias="volumeChange")] = None


class FoundBond(BaseModel):
    """
    A candidate bond Re-detect found (M20.13a): its two faces (smaller tag first), their bodies, the area in square metres over which they lie within the tolerance, and the largest gap and overlap over it in metres. topology.json's TopologyBond, repeated for the job's answer.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    faces: Annotated[list[int], Field(max_length=2, min_length=2)]
    bodies: Annotated[list[int], Field(max_length=2, min_length=2)]
    area: Annotated[float, Field(ge=0.0)]
    gap: Annotated[float, Field(ge=0.0)]
    overlap: Annotated[float, Field(ge=0.0)]


class PrepareRequest(BaseModel):
    """
    Body of POST /api/geometries/{id}/preparations (apply) and /preparations/preview (M20.3c): the whole recipe of the new preparation, applied to the geometry's file as uploaded. Without a heal step it takes the geometry's import's healing options as its first step, so a file healed at import is healed the same way.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    recipe: PrepRecipe


class MakeCurrentRequest(BaseModel):
    """
    Body of PUT /api/geometries/{id}/preparations/current (SPEC 3.8 rule 8): the preparation of the geometry to make its current one. No simulation moves, and a new simulation is still set up on the first preparation (ADR-224 item 8).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    preparation_id: Annotated[str, Field(alias="preparationId", max_length=100, min_length=1)]


class NamePreparationRequest(BaseModel):
    """
    Body of PUT /api/geometries/{id}/preparations/{preparationId}/name (M20.10b, ADR-210 reading 2, ADR-233): the name to call the preparation by, or null to call it by its number and last step again. Answered with the PreparationListResponse.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Annotated[str | None, Field(max_length=100, min_length=1)]


type Bbox = Annotated[list[float], Field(max_length=6, min_length=6)]


class PreparationView(BaseModel):
    """
    A preparation of a geometry as its owner sees it (SPEC 3.8 rule 8). recipe: its steps, as applied; null for a first preparation, whose recipe is its import's own (its healing options, no other step). jobId: the job that made it, the import's for a first one; null for a copy. current: whether it is the geometry's current preparation. Counts, size (the box's diagonal, metres) and box (metres) are its result's. name: the name its user gave it (M20.10b, ADR-233); absent or null where it has none, and it is called by its number and last step ("Preparation 2 · Split by plane").
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    geometry_id: Annotated[str, Field(alias="geometryId")]
    number: Annotated[int, Field(ge=1)]
    recipe: PrepRecipe | None
    job_id: Annotated[str | None, Field(alias="jobId")]
    current: bool
    body_count: Annotated[int | None, Field(alias="bodyCount")]
    face_count: Annotated[int | None, Field(alias="faceCount")]
    size: float | None
    bbox: Bbox | None
    created_at: Annotated[str, Field(alias="createdAt")]
    name: Annotated[str | None, Field(max_length=100, min_length=1)] = None


class PreparationListResponse(BaseModel):
    """
    Answer to GET /api/geometries/{id}/preparations and PUT /api/geometries/{id}/preparations/current: the geometry's preparations, first to last, and the id of its current one.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    preparations: list[PreparationView]
    current_preparation_id: Annotated[str | None, Field(alias="currentPreparationId")]


class PrepareParams(BaseModel):
    """
    Parameters of a prepare job (SPEC 3.8 rule 4, 17.4): the geometry's confirmed unit, as its import took it (null when the file is read as it is), the recipe, and whether the job only previews it (nothing stored, no file written).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    confirmed_unit: Annotated[ConfirmedUnit | None, Field(alias="confirmedUnit")]
    recipe: PrepRecipe
    preview: bool
    bond_tolerance: Annotated[float | None, Field(alias="bondTolerance", gt=0.0)] = None
    """
    Metres: Re-detect (SPEC 7.1, M20.13a). The preview runs the whole recipe as an applied one would, finds the bonds of the preparation it makes at this detection tolerance and answers them (PrepareResult bonds); nothing is stored. Only with preview.
    """
    sources: Annotated[list[PrepareSource] | None, Field(max_length=100)] = None
    """
    For an applied recipe (M20.3d, ADR-228): the geometry's preparations the new one is mapped from, the ones its simulations are set up on when the job is queued. The job reads the topology of the nth as source-n.json and writes its mapping to the new preparation as mapping-n.json. Absent for a preview and in jobs queued before M20.3d, which map nothing.
    """


class PrepStepOutcome(BaseModel):
    """
    What a step did, or would do in a preview. status: applied; failed, with the reason in message (a prepare job that is not a preview fails on it); not_reached, after a step that failed. before and after count the model's bodies, faces and edges; volume is the model's total in cubic metres. interfaces: for an imprint and a fix of interferences, the faces of one body made to match a face of another. leftOut: for leave loose faces, the faces of the file in no solid that it leaves out (the model's own counts do not change). features, removedFeatures and keptFeatures: for defeature, merge faces and collapse edges, what the step found and whether each went (M20.10i, ADR-294). deviation: for merge faces and collapse edges, how far the mesh may leave the CAD shape at what they took out, in metres. bodyVolumes: for defeature, each body the step changed and its volume before and after (M20.53, ADR-298); for a fix of interferences, each body of a pair it fixed, the smaller ones unchanged (M22.13, ADR-333). overlaps: for a fix of interferences, each pair it fixed and the volume they shared.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: PrepStepKind
    status: Literal["applied", "failed", "not_reached"]
    message: str
    before: PrepCounts | None
    after: PrepCounts | None
    removed: PrepRemoved
    volume_before: Annotated[float | None, Field(alias="volumeBefore")]
    volume_after: Annotated[float | None, Field(alias="volumeAfter")]
    interfaces: Annotated[int | None, Field(ge=0)] = None
    left_out: Annotated[int | None, Field(alias="leftOut", ge=0)] = None
    features: Annotated[list[PrepFeature] | None, Field(max_length=200)] = None
    """
    At most 200 of them, those kept first.
    """
    removed_features: Annotated[int | None, Field(alias="removedFeatures", ge=0)] = None
    kept_features: Annotated[int | None, Field(alias="keptFeatures", ge=0)] = None
    deviation: Annotated[float | None, Field(ge=0.0)] = None
    body_volumes: Annotated[list[PrepBodyVolume] | None, Field(alias="bodyVolumes")] = None
    overlaps: list[PrepOverlap] | None = None


class PrepareResult(BaseModel):
    """
    Result summary of a prepare job: the model the recipe makes (its counts, size and box; the display mesh's triangles when it was stored, not in a preview) and each step's outcome. A preview's counts are the counts of the preparation the same recipe makes.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    preview: bool
    scaling: Annotated[float, Field(gt=0.0)]
    bodies: Annotated[int, Field(ge=0)]
    faces: Annotated[int, Field(ge=0)]
    edges: Annotated[int, Field(ge=0)]
    size: float
    bbox: Annotated[list[float], Field(max_length=6, min_length=6)]
    display_triangles: Annotated[int | None, Field(alias="displayTriangles", ge=1)] = None
    steps: list[PrepStepOutcome]
    mappings: list[MappingSummary] | None = None
    """
    For an applied recipe given sources (M20.3d): the mapping from each, counted, in the order of the sources.
    """
    bond_tolerance: Annotated[float | None, Field(alias="bondTolerance", gt=0.0)] = None
    """
    For Re-detect (M20.13a): the detection tolerance asked, in metres.
    """
    bonds: list[FoundBond] | None = None
    """
    For Re-detect (M20.13a): the candidate bonds of the preparation found at bondTolerance, as topology.json's bonds (geometry.schema.json TopologyBond), sorted by face tags.
    """
