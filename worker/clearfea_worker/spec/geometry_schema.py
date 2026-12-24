# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Geometry = Annotated[Any, Field(title="Geometry")]
"""
Uploaded STEP geometry: the topology file the import job writes, the import job's parameters and result, and the wire shapes of /api/geometries (docs/ARCHITECTURE.md sections 3 and 4, ADR-023, ADR-024). Lengths are in metres. Each message is a definition under $defs.
"""


type LengthUnit = Annotated[str, Field(max_length=20, min_length=1)]
"""
A length unit symbol from packages/spec/units.json.
"""


type Vector3 = Annotated[list[float], Field(max_length=3, min_length=3)]


type BoundingBox = Annotated[list[float], Field(max_length=6, min_length=6)]
"""
xmin, ymin, zmin, xmax, ymax, zmax in metres.
"""


type FaceType = Literal["plane", "cylinder", "other"]


class UnitReading(BaseModel):
    """
    What the import job read about the file's length unit. Factors are metres per file unit.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    declared: str | None
    """
    The unit as the file writes it, for example SI_UNIT(.MILLI.,.METRE.) or 'INCH'; null when it declares none.
    """
    detected_unit: Annotated[LengthUnit | None, Field(alias="detectedUnit")]
    """
    The declared unit as a units.json symbol; null when the file declares none, several, an unsupported one, or one whose factor disagrees with the table. The user must then choose one.
    """
    problem: str | None
    """
    Why there is no detected unit, in plain language; null when there is one.
    """
    reading_factor: Annotated[float, Field(alias="readingFactor", gt=0.0)]
    """
    Metres per file coordinate that OpenCASCADE applies when importing the file as it is (ADR-024).
    """


class Fingerprint(BaseModel):
    """
    An entity's fingerprint from the engine's report of the import (SPEC 4.9 Identity, M20.2a): its centre, its size, its type and its neighbours, in metres. Stored beside the tag and used only to verify a hand-over, to re-map after a change of preparation (SPEC 3.8) and to replay a recipe on revised CAD; the tag stays the reference for which entity is which.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    centre: Vector3
    """
    Centre of mass of the body, face or edge, in metres.
    """
    size: Annotated[float, Field(ge=0.0)]
    """
    Volume of a body (cubic metres), area of a face (square metres) or length of an edge (metres).
    """
    type: Annotated[str, Field(min_length=1)]
    """
    solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names (Plane, Cylinder, Torus, BSpline surface; Line, Circle, BSpline curve).
    """
    neighbours: list[int]
    """
    Tags of the entities of the same kind next to it: for a body, the bodies it touches or overlaps; for a face, the faces that share an edge with it; for an edge, the edges that share a vertex with it. Sorted.
    """


class TopologyFace(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    type: FaceType
    gmsh_type: Annotated[str, Field(alias="gmshType")]
    """
    Gmsh's own surface type name, for example Plane or BSpline surface.
    """
    area: float
    """
    Square metres.
    """
    centroid: Vector3
    bbox: BoundingBox
    bodies: list[int]
    radius: Annotated[float | None, Field(gt=0.0)] = None
    """
    Metres: the radius of a cylinder or a sphere, and the tube radius of a torus (the radius of a fillet that runs round a curved edge). Absent for every other surface type and for geometries imported before the engine (M20.2a).
    """
    bend_radius: Annotated[float | None, Field(alias="bendRadius", gt=0.0)] = None
    """
    Metres, for a curved face that is no cylinder, sphere or torus: the radius whose elements by curvature would be as many as the face's own, one over the root mean square, over its area, of its larger principal curvature (M24.39, ADR-412). For the estimate of a mesh alone. Absent on a flat face, on one that has a radius, and for geometries imported before M24.39.
    """
    gap: Annotated[float | None, Field(gt=0.0)] = None
    """
    Metres: the narrowest gap between this face and another of the same body that faces it, through the body (a thin wall) or across an opening (a slot), as the mesh job's proximity capture finds it, which makes the elements on both faces about as small as the gap (M24.39, ADR-412). Absent where there is none under the topology's gapReach.
    """
    fingerprint: Fingerprint | None = None
    """
    Absent for geometries imported before the engine (M20.2a).
    """


class TopologyEdge(BaseModel):
    """
    An edge (CAD curve) of the geometry (M2.8). points is a polyline along it, from the display tessellation, for drawing and picking it in the viewer; it is not part of the edge's identity.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    length: float
    """
    Metres.
    """
    bbox: BoundingBox
    faces: list[int]
    """
    The faces the edge bounds.
    """
    points: Annotated[list[float], Field(min_length=6)]
    """
    x, y, z of each polyline point in turn, in metres; a closed edge repeats its first point at the end.
    """
    fingerprint: Fingerprint | None = None
    """
    Absent for geometries imported before the engine (M20.2a).
    """


class TopologyNamedSelection(BaseModel):
    """
    An NS_ name of the CAD file (SPEC 3.1; M20.10d, ADR-231): the name after NS_, and the bodies or the faces that carry it. A face name that a body name also has is called "<x> (faces)".
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Annotated[str, Field(min_length=1)]
    entity: Literal["bodies", "faces"]
    tags: Annotated[list[int], Field(min_length=1)]


class TopologyBond(BaseModel):
    """
    Two faces of different bodies that touch over an area (M4.2): a candidate bond, which M4.3 ties unless the user removes it. Found by the import job within the topology's bondTolerance.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    faces: Annotated[list[int], Field(max_length=2, min_length=2)]
    """
    The two face tags, smaller first.
    """
    bodies: Annotated[list[int], Field(max_length=2, min_length=2)]
    """
    The body of each face, in the order of faces.
    """
    area: float
    """
    Square metres over which the faces lie within the tolerance of each other.
    """
    gap: float
    """
    Largest distance between the faces over that area, in metres; at most bondTolerance. Since M20.13a only where a point of one face stands off the other face's body; before, wherever.
    """
    overlap: Annotated[float | None, Field(ge=0.0)] = None
    """
    Largest depth, in metres, at which a point of one face lies inside the other face's body over that area: a penetration (SPEC 7.1, M20.13a). 0 where the faces do not cross; absent in topologies written before M20.13a.
    """


type SweepClass = Literal["one_to_one", "stacked", "revolve", "blocks", "none"]
"""
How a body can be swept into hexahedra (SPEC 4.10): one-to-one (flat parallel end faces of one shape), stacked (plane caps at three or more levels along one axis), revolve (a solid of revolution whose section stays off the axis), blocks (plane cuts at straight concave edges leave sweepable blocks), or none.
"""


class SweepReason(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    code: Annotated[str, Field(min_length=1)]
    """
    The engine's reason: round_imprint_on_wall, round_face_across, inclined_face, section_changes, freeform_face, unsampled_face, open_along_axis, revolve_touches_axis, no_axis, or, for a body not analysed, budget or error.
    """
    text: Annotated[str, Field(min_length=1)]
    """
    The sentence shown to the user.
    """
    faces: list[int]
    """
    Tags of the faces in the way, sorted; empty when the reason names none.
    """


class HealingOptions(BaseModel):
    """
    The healing options of an import (SPEC 3.1), OpenCASCADE's healing as Gmsh names it (OCCFixDegenerated, OCCFixSmallEdges, OCCFixSmallFaces, OCCSewFaces, OCCMakeSolids), all off by default. Sewing and making solids act only on a file without solids, so touching solid bodies are never merged.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    fix_degenerated: Annotated[bool, Field(alias="fixDegenerated")]
    fix_small_edges: Annotated[bool, Field(alias="fixSmallEdges")]
    fix_small_faces: Annotated[bool, Field(alias="fixSmallFaces")]
    sew_faces: Annotated[bool, Field(alias="sewFaces")]
    make_solids: Annotated[bool, Field(alias="makeSolids")]


class EntityCounts(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    bodies: Annotated[int, Field(ge=0)]
    faces: Annotated[int, Field(ge=0)]
    edges: Annotated[int, Field(ge=0)]


class Healing(BaseModel):
    """
    The healing an import applied (SPEC 3.1, 3.2: every fix shows before and after counts): the options, the model's counts as read from the file and as imported.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    options: HealingOptions
    before: EntityCounts
    """
    The model as the kernel read it, loose faces included.
    """
    after: EntityCounts
    """
    The model as imported.
    """


type CheckKind = Literal[
    "invalid_shape",
    "open_sheet",
    "small_edges",
    "small_faces",
    "tolerance",
    "interferences",
    "gaps",
    "validation_properties",
]
"""
The eight checks of the geometry check panel (SPEC 3.2).
"""


class CheckItem(BaseModel):
    """
    One finding of a check: the bodies, faces and edges it names (by tag, empty when it names none of the model as imported), a number where the check measures one, and a sentence.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    bodies: list[int]
    faces: list[int]
    edges: list[int]
    value: float | None
    """
    In SI units: a length (metres), an area (square metres), a volume (cubic metres), or a ratio; null when the finding has no number.
    """
    text: Annotated[str, Field(min_length=1)]
    point: Annotated[list[float] | None, Field(max_length=3, min_length=3)] = None
    """
    Metres: where the finding is on the model, for a body that intersects itself (M22.38, ADR-423). Absent where the check gives no point, for every other finding, and for geometries imported before M22.38.
    """


type Note = Annotated[str, Field(min_length=1)]


class CheckRow(BaseModel):
    """
    One check of the geometry check panel (SPEC 3.2) with its severity and the threshold it used (the engine's where it differs from the specification's starting value).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    check: CheckKind
    severity: Literal["error", "warning", "info"]
    """
    error for invalid_shape and open_sheet, info for gaps, warning for every other check; since M22.38 also warning for an invalid_shape whose findings are all bodies that intersect themselves (asks).
    """
    status: Literal["checked", "partial", "not_applicable"]
    """
    checked: the whole model was checked; partial: some bodies were not (the note says which and why); not_applicable: there was nothing to check (a file that declares no validation properties).
    """
    threshold: float | None
    """
    In SI units: the small-edge length and the small-face area in metres and square metres, the gap distance in metres, the validation-property difference as a fraction; null where any finding counts.
    """
    count: Annotated[int, Field(ge=0)]
    """
    Findings, as many as items.
    """
    blocks: bool
    """
    True for an error with a finding: the geometry cannot be used for a simulation until it is fixed.
    """
    asks: bool | None = None
    """
    True for a warning a person accepts before a new simulation is set up on the geometry: bodies that intersect themselves and have no other fault of shape (M22.38, ADR-423). Absent otherwise, and for geometries imported before M22.38, whose row says error and blocks.
    """
    value: float | None
    """
    The model tolerance (metres), the largest OpenCASCADE tolerance stored in the model; null for every other check.
    """
    note: Note | None
    items: list[CheckItem]


class CheckReport(BaseModel):
    """
    The geometry check (SPEC 3.2, M20.2b): one row per check, in the order of the specification's table.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    blocked: bool
    """
    True when any row blocks.
    """
    checks: Annotated[list[CheckRow], Field(max_length=8, min_length=8)]


class SmallFeature(BaseModel):
    """
    A small feature of the geometry (SPEC 4.5), as the engine flags it with its threshold: a short edge (metres), a small face (square metres), a sliver face (area over perimeter squared) or a tiny body (cubic metres).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    kind: Literal["short_edge", "small_face", "sliver_face", "tiny_body"]
    tag: int
    """
    The edge's, face's or body's tag.
    """
    value: float
    threshold: float
    hint: Annotated[str, Field(min_length=1)]


class Kernel(BaseModel):
    """
    The engine's geometry kernel that read the file and handed it to Gmsh (M20.2a): its OCP bindings and the OpenCASCADE they wrap. Absent for geometries imported before the engine.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    ocp: str
    occt: str


class Software(BaseModel):
    """
    Versions that produced the tags. Tags are only stable for the same file and the same versions.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    gmsh: str
    occt: str
    """
    The OpenCASCADE Gmsh is built with.
    """
    kernel: Kernel | None = None
    """
    The engine's geometry kernel that read the file and handed it to Gmsh (M20.2a): its OCP bindings and the OpenCASCADE they wrap. Absent for geometries imported before the engine.
    """


class ScaleChange(BaseModel):
    """
    One scale step's record (M20.14, ADR-306): every length of the model before it multiplied by the factor about the origin, every area by its square and every volume by its cube, each entity keeping its tag.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    step: Annotated[str, Field(min_length=1)]
    """
    The step's id in the recipe.
    """
    factor: Annotated[float, Field(gt=0.0)]
    """
    The factor every length was multiplied by.
    """


class ChangedEntity(BaseModel):
    """
    An entity as the kernel measured it, in metres: the fingerprint the matcher compares with a topology's.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    type: Annotated[str, Field(min_length=1)]
    """
    solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names.
    """
    centre: Vector3
    size: Annotated[float, Field(ge=0.0)]
    """
    Volume, area or length.
    """
    bbox: BoundingBox


class ImportImprint(BaseModel):
    """
    What the reading of the file did about bodies that touch (SPEC 3.3, 7.1; M20.26, ADR-253). The bodies are cut by each other where they meet exactly, with no tolerance, so the part two bodies share is a face of its own on each and no body is moved; the detection tolerance only says what lies near. imprinted: the model's faces are the cut ones. none: there was nothing to cut (one body, bodies apart, bodies that meet along an edge or a line only, or bodies that meet over whole faces of both), and the model is as the file has it. left: the bodies could not be cut without changing them (leftFor: they overlap, cutting would close a gap between them, the cut failed, or the cut model did not pass the validity check), and the model is as the file has it. A prepare job and the mesh job of a first preparation read the file the same way again.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tolerance: Annotated[float, Field(gt=0.0)]
    """
    Metres: the tolerance asked, the model's default detection tolerance (bondTolerance).
    """
    status: Literal["imprinted", "none", "left"]
    interfaces: Annotated[int, Field(ge=0)]
    """
    Pairs of bodies' parts found lying on each other: when imprinted, by the cut, each a face of both until every body is given its own faces again; when none, within the tolerance, each a whole face of both bodies; 0 when left.
    """
    left_for: Annotated[
        Literal["overlap", "gap", "failed", "invalid"] | None, Field(alias="leftFor")
    ] = None
    """
    When left: why.
    """


class ImportParams(BaseModel):
    """
    Parameters of an import job. confirmedUnit is null on the first import, which reads the file as it is. healing is absent when every healing option is off.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    confirmed_unit: Annotated[LengthUnit | None, Field(alias="confirmedUnit")]
    healing: HealingOptions | None = None


class ImportResult(BaseModel):
    """
    Result summary of a succeeded import job.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    unit: UnitReading
    scaling: Annotated[float, Field(gt=0.0)]
    bodies: Annotated[int, Field(ge=1)]
    faces: Annotated[int, Field(ge=1)]
    size: float
    bbox: BoundingBox
    display_triangles: Annotated[int, Field(alias="displayTriangles", ge=1)]


type GeometryStatus = Literal[
    "importing", "needs_unit", "unconfirmed", "ready", "failed", "cancelled"
]
"""
importing: an import job is queued or running. needs_unit: the file declares no usable unit and the user must choose one. unconfirmed: a unit was detected and awaits the user's confirmation. ready: the unit is confirmed and topology.json is at that scale. failed: the import failed; problem says why. cancelled: its owner cancelled the import, and no earlier import of the file is kept (M24.36, ADR-404); problem says so.
"""


class GeometryView(BaseModel):
    """
    A geometry as its owner sees it. Lengths in metres; the browser converts for display.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: str
    """
    The uploaded file's name.
    """
    size_bytes: Annotated[int, Field(alias="sizeBytes")]
    status: GeometryStatus
    problem: str | None
    """
    Why the import failed, in plain language.
    """
    declared_unit: Annotated[str | None, Field(alias="declaredUnit")]
    detected_unit: Annotated[LengthUnit | None, Field(alias="detectedUnit")]
    unit_problem: Annotated[str | None, Field(alias="unitProblem")]
    reading_factor: Annotated[float | None, Field(alias="readingFactor")]
    """
    Metres per file coordinate as the file is read; with scaling it turns sizes back into the file's own numbers.
    """
    scaling: float | None
    """
    Geometry.OCCScaling of the current topology.
    """
    confirmed_unit: Annotated[LengthUnit | None, Field(alias="confirmedUnit")]
    unit_locked: Annotated[bool, Field(alias="unitLocked")]
    """
    True once a simulation uses the geometry: its face tags and sizes are then fixed, so the unit can no longer be changed (ADR-026).
    """
    body_count: Annotated[int | None, Field(alias="bodyCount")]
    face_count: Annotated[int | None, Field(alias="faceCount")]
    size: float | None
    """
    Bounding box diagonal in metres at the current scale.
    """
    bbox: BoundingBox | None
    created_at: Annotated[str, Field(alias="createdAt")]


class GeometryResponse(BaseModel):
    """
    Answer to POST /api/geometries (HTTP 201), GET /api/geometries/{id}, POST /api/geometries/{id}/unit and POST /api/geometries/{id}/cancel (M24.36).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    geometry: GeometryView
    wait: dict[str, Any] | None = None
    """
    While the import job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112; on the POSTs since M24.36).
    """


class GeometryListResponse(BaseModel):
    """
    Answer to GET /api/geometries[?projectId=]: the signed-in user's geometries, newest first, those of one project when it is named.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    geometries: list[GeometryView]


class ConfirmUnitRequest(BaseModel):
    """
    Body of POST /api/geometries/{id}/unit: the length unit the file is really in.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    unit: LengthUnit


class BodySweep(BaseModel):
    """
    A body's sweep class, the engine's geometric verdict on the body as imported (SPEC 4.10, M20.2b). Whether a source face meshes well enough is the mesh job's second verdict.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    class_: Annotated[SweepClass, Field(alias="class")]
    analysed: bool
    """
    False when the body was not analysed (the analysis ran out of time or failed); its class is then none and the reason says why.
    """
    summary: Annotated[str, Field(min_length=1)]
    """
    One line, for example "one-to-one along Z", "stacked along X, 4 cap levels", "revolve about Z", "2 blocks, 1 cut" or "not sweepable".
    """
    axis: Vector3 | None
    """
    The sweep direction or the axis of revolution, a unit vector; null for blocks and none.
    """
    reason: SweepReason | None
    """
    Why a body of class none cannot be swept, with the faces in the way; null for every other class.
    """


class EntityChange(BaseModel):
    """
    An entity of the model before the step and what it became after it: none where the step removed it, one where it changed (a face a hole was cut from, filled in, or a body or face another body was subtracted from), more where the step cut it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    was: ChangedEntity
    became: list[ChangedEntity]


class TopologyBody(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    name: Annotated[str | None, Field(min_length=1)] = None
    """
    The body's name from the STEP file (its part's name), when the file gives one (M4.1, ADR-058). Absent for geometries imported before M4.1 and for unnamed bodies.
    """
    volume: float
    """
    Cubic metres.
    """
    faces: list[int]
    fingerprint: Fingerprint | None = None
    """
    Absent for geometries imported before the engine (M20.2a).
    """
    sweep: BodySweep | None = None
    """
    Absent for geometries imported before M20.2b.
    """


class StepChanges(BaseModel):
    """
    One defeature or fix-interferences step's record of the model before it and after it: every body, face and edge it removed or changed, as the engine's kernel tracked it. An entity not listed was left exactly as it was.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    step: Annotated[str, Field(min_length=1)]
    """
    The step's id in the recipe.
    """
    bodies: list[EntityChange]
    faces: list[EntityChange]
    edges: list[EntityChange]


class Topology(BaseModel):
    """
    topology.json: the reference for face identity (ARCHITECTURE.md section 3). Written by the import job in metres, at the geometry's confirmed scale once the unit is confirmed.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Literal[1]
    size: float
    """
    Diagonal of the model's bounding box, in metres.
    """
    bbox: BoundingBox
    unit: UnitReading
    scaling: Annotated[float, Field(gt=0.0)]
    """
    Geometry.OCCScaling the file was imported with: 1, or the confirmed unit's factor divided by the reading factor.
    """
    software: Software
    """
    Versions that produced the tags. Tags are only stable for the same file and the same versions.
    """
    bodies: list[TopologyBody]
    faces: list[TopologyFace]
    bond_tolerance: Annotated[float | None, Field(alias="bondTolerance", gt=0.0)] = None
    """
    Metres: faces of different bodies closer than this over an area are candidate bonds (M4.2). SPEC 7.1's detection tolerance: 0.1 mm, or half a percent of the model's size when that is less, since M20.13a (1e-4 of the size before). Absent for geometries imported before M4.2.
    """
    bonds: list[TopologyBond] | None = None
    """
    Candidate bonds between touching faces of different bodies (M4.2), sorted by face tags. Absent for geometries imported before M4.2, whose bonds cannot be detected until the file is uploaded again.
    """
    edges: list[TopologyEdge] | None = None
    """
    Every edge of the geometry (M2.8). Absent for geometries imported before M2.8, whose edges cannot be picked until the file is uploaded again.
    """
    gap_reach: Annotated[float | None, Field(alias="gapReach", ge=0.0)] = None
    """
    Metres: every face whose narrowest gap (TopologyFace.gap) is under this has it recorded; a wider gap may not be. Zero when the search ran out of its time before it had finished with the narrowest. Absent for geometries imported before M24.39, whose gaps were not looked for, and where the search ran out of its time before it found one.
    """
    healing: Healing | None = None
    """
    Absent for geometries imported before M20.2b.
    """
    check: CheckReport | None = None
    """
    Absent for geometries imported before M20.2b.
    """
    small_features: Annotated[list[SmallFeature] | None, Field(alias="smallFeatures")] = None
    """
    Absent for geometries imported before M20.2b.
    """
    named_selections: Annotated[
        list[TopologyNamedSelection] | None, Field(alias="namedSelections")
    ] = None
    """
    The NS_ names of the CAD file (SPEC 3.1; M20.10d, ADR-231), as the engine reads them: each body whose part is named NS_<x>, and each face the file names NS_<x>, grouped under <x>. Absent for geometries imported before M20.10d and for a recipe's preparation, whose model file holds no names; empty when the file has none.
    """
    imprint: ImportImprint | None = None
    """
    Absent for geometries imported before M20.26, whose bodies are as the file has them and are read so again by every later job.
    """
    changes: list[StepChanges | ScaleChange] | None = None
    """
    What the defeature, scale and fix-interferences steps of a preparation's recipe changed (SPEC 3.3, 3.8 rule 6; M20.10i, ADR-294; M20.14, ADR-306; M22.13, ADR-333), one entry per such step in the recipe's order. The matcher between preparations follows it, back through the steps of the preparation mapped from and forward through the new one's, so that a face a removed hole was cut from, and its body, keep what was assigned to them, and every entity of a scaled model is found again. Absent for an import's preparation and for a recipe without a defeature, scale or fix-interferences step.
    """
