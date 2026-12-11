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
]
"""
The ten kinds of version 1: the geometry-changing steps of SPEC 3.8 rule 2 and the plane face split and scale of 3.3 (ADR-210 reading 6). Mesh settings are never recipe steps.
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
    Remove fillets, chamfers or holes up to maxSize (metres), or the faces listed (feature faces, maxSize null) (SPEC 3.3). bodies: the bodies it looks in, every body when empty.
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
    Virtual topology (SPEC 3.3): each group of faces is one face for meshing, without changing the CAD shape.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["merge_faces"]
    groups: Annotated[list[Group], Field(min_length=1)]


type MaxLength = Annotated[float, Field(gt=0.0)]


class CollapseEdgesStep(BaseModel):
    """
    Virtual topology (SPEC 3.3): the edges listed, and every edge shorter than maxLength (metres) when it is given, are collapsed for meshing.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: StepId
    kind: Literal["collapse_edges"]
    edges: list[RecipeTarget]
    max_length: Annotated[MaxLength | None, Field(alias="maxLength")]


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


class PrepStepOutcome(BaseModel):
    """
    What a step did, or would do in a preview. status: applied; failed, with the reason in message (a prepare job that is not a preview fails on it); not_reached, after a step that failed. before and after count the model's bodies, faces and edges; volume is the model's total in cubic metres. interfaces: for an imprint, the faces of one body made to match a face of another.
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


type Bbox = Annotated[list[float], Field(max_length=6, min_length=6)]


class PreparationView(BaseModel):
    """
    A preparation of a geometry as its owner sees it (SPEC 3.8 rule 8). recipe: its steps, as applied; null for a first preparation, whose recipe is its import's own (its healing options, no other step). jobId: the job that made it, the import's for a first one; null for a copy. current: whether it is the geometry's current preparation. Counts, size (the box's diagonal, metres) and box (metres) are its result's.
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
