// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/geometry.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/geometry.schema.json";
import { validator } from "../validate";

/**
 * A length unit symbol from packages/spec/units.json.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "LengthUnit".
 */
export type LengthUnit = string;
/**
 * @minItems 3
 * @maxItems 3
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "Vector3".
 */
export type Vector3 = [number, number, number];
/**
 * xmin, ymin, zmin, xmax, ymax, zmax in metres.
 *
 * @minItems 6
 * @maxItems 6
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "BoundingBox".
 */
export type BoundingBox = [number, number, number, number, number, number];
/**
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "FaceType".
 */
export type FaceType = "plane" | "cylinder" | "other";
/**
 * Centre of mass of the body, face or edge, in metres.
 *
 * @minItems 3
 * @maxItems 3
 */
export type Vector31 = [number, number, number];
/**
 * How a body can be swept into hexahedra (SPEC 4.10): one-to-one (flat parallel end faces of one shape), stacked (plane caps at three or more levels along one axis), revolve (a solid of revolution whose section stays off the axis), blocks (plane cuts at straight concave edges leave sweepable blocks), or none.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "SweepClass".
 */
export type SweepClass = "one_to_one" | "stacked" | "revolve" | "blocks" | "none";
/**
 * The eight checks of the geometry check panel (SPEC 3.2).
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "CheckKind".
 */
export type CheckKind =
  | "invalid_shape"
  | "open_sheet"
  | "small_edges"
  | "small_faces"
  | "tolerance"
  | "interferences"
  | "gaps"
  | "validation_properties";
/**
 * importing: an import job is queued or running. needs_unit: the file declares no usable unit and the user must choose one. unconfirmed: a unit was detected and awaits the user's confirmation. ready: the unit is confirmed and topology.json is at that scale. failed: the import failed; problem says why. cancelled: its owner cancelled the import, and no earlier import of the file is kept (M24.36, ADR-404); problem says so.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "GeometryStatus".
 */
export type GeometryStatus = "importing" | "needs_unit" | "unconfirmed" | "ready" | "failed" | "cancelled";

/**
 * Uploaded STEP geometry: the topology file the import job writes, the import job's parameters and result, and the wire shapes of /api/geometries (docs/ARCHITECTURE.md sections 3 and 4, ADR-023, ADR-024). Lengths are in metres. Each message is a definition under $defs.
 */
export interface Geometry {
  [k: string]: unknown;
}
/**
 * What the import job read about the file's length unit. Factors are metres per file unit.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "UnitReading".
 */
export interface UnitReading {
  /**
   * The unit as the file writes it, for example SI_UNIT(.MILLI.,.METRE.) or 'INCH'; null when it declares none.
   */
  declared: string | null;
  /**
   * The declared unit as a units.json symbol; null when the file declares none, several, an unsupported one, or one whose factor disagrees with the table. The user must then choose one.
   */
  detectedUnit: LengthUnit | null;
  /**
   * Why there is no detected unit, in plain language; null when there is one.
   */
  problem: string | null;
  /**
   * Metres per file coordinate that OpenCASCADE applies when importing the file as it is (ADR-024).
   */
  readingFactor: number;
}
/**
 * An entity's fingerprint from the engine's report of the import (SPEC 4.9 Identity, M20.2a): its centre, its size, its type and its neighbours, in metres. Stored beside the tag and used only to verify a hand-over, to re-map after a change of preparation (SPEC 3.8) and to replay a recipe on revised CAD; the tag stays the reference for which entity is which.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "Fingerprint".
 */
export interface Fingerprint {
  centre: Vector31;
  /**
   * Volume of a body (cubic metres), area of a face (square metres) or length of an edge (metres).
   */
  size: number;
  /**
   * solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names (Plane, Cylinder, Torus, BSpline surface; Line, Circle, BSpline curve).
   */
  type: string;
  /**
   * Tags of the entities of the same kind next to it: for a body, the bodies it touches or overlaps; for a face, the faces that share an edge with it; for an edge, the edges that share a vertex with it. Sorted.
   */
  neighbours: number[];
}
/**
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "TopologyBody".
 */
export interface TopologyBody {
  tag: number;
  /**
   * The body's name from the STEP file (its part's name), when the file gives one (M4.1, ADR-058). Absent for geometries imported before M4.1 and for unnamed bodies.
   */
  name?: string;
  /**
   * Cubic metres.
   */
  volume: number;
  faces: number[];
  fingerprint?: Fingerprint1;
  sweep?: BodySweep;
}
/**
 * Absent for geometries imported before the engine (M20.2a).
 */
export interface Fingerprint1 {
  centre: Vector31;
  /**
   * Volume of a body (cubic metres), area of a face (square metres) or length of an edge (metres).
   */
  size: number;
  /**
   * solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names (Plane, Cylinder, Torus, BSpline surface; Line, Circle, BSpline curve).
   */
  type: string;
  /**
   * Tags of the entities of the same kind next to it: for a body, the bodies it touches or overlaps; for a face, the faces that share an edge with it; for an edge, the edges that share a vertex with it. Sorted.
   */
  neighbours: number[];
}
/**
 * Absent for geometries imported before M20.2b.
 */
export interface BodySweep {
  class: SweepClass;
  /**
   * False when the body was not analysed (the analysis ran out of time or failed); its class is then none and the reason says why.
   */
  analysed: boolean;
  /**
   * One line, for example "one-to-one along Z", "stacked along X, 4 cap levels", "revolve about Z", "2 blocks, 1 cut" or "not sweepable".
   */
  summary: string;
  /**
   * The sweep direction or the axis of revolution, a unit vector; null for blocks and none.
   */
  axis: Vector3 | null;
  /**
   * Why a body of class none cannot be swept, with the faces in the way; null for every other class.
   */
  reason: SweepReason | null;
}
/**
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "SweepReason".
 */
export interface SweepReason {
  /**
   * The engine's reason: round_imprint_on_wall, round_face_across, inclined_face, section_changes, freeform_face, unsampled_face, open_along_axis, revolve_touches_axis, no_axis, or, for a body not analysed, budget or error.
   */
  code: string;
  /**
   * The sentence shown to the user.
   */
  text: string;
  /**
   * Tags of the faces in the way, sorted; empty when the reason names none.
   */
  faces: number[];
}
/**
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "TopologyFace".
 */
export interface TopologyFace {
  tag: number;
  type: FaceType;
  /**
   * Gmsh's own surface type name, for example Plane or BSpline surface.
   */
  gmshType: string;
  /**
   * Square metres.
   */
  area: number;
  centroid: Vector3;
  bbox: BoundingBox;
  bodies: number[];
  /**
   * Metres: the radius of a cylinder or a sphere, and the tube radius of a torus (the radius of a fillet that runs round a curved edge). Absent for every other surface type and for geometries imported before the engine (M20.2a).
   */
  radius?: number;
  /**
   * Metres, for a curved face that is no cylinder, sphere or torus: the radius whose elements by curvature would be as many as the face's own, one over the root mean square, over its area, of its larger principal curvature (M24.39, ADR-412). For the estimate of a mesh alone. Absent on a flat face, on one that has a radius, and for geometries imported before M24.39.
   */
  bendRadius?: number;
  /**
   * Metres: the narrowest gap between this face and another of the same body that faces it, through the body (a thin wall) or across an opening (a slot), as the mesh job's proximity capture finds it, which makes the elements on both faces about as small as the gap (M24.39, ADR-412). Absent where there is none under the topology's gapReach.
   */
  gap?: number;
  fingerprint?: Fingerprint2;
}
/**
 * Absent for geometries imported before the engine (M20.2a).
 */
export interface Fingerprint2 {
  centre: Vector31;
  /**
   * Volume of a body (cubic metres), area of a face (square metres) or length of an edge (metres).
   */
  size: number;
  /**
   * solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names (Plane, Cylinder, Torus, BSpline surface; Line, Circle, BSpline curve).
   */
  type: string;
  /**
   * Tags of the entities of the same kind next to it: for a body, the bodies it touches or overlaps; for a face, the faces that share an edge with it; for an edge, the edges that share a vertex with it. Sorted.
   */
  neighbours: number[];
}
/**
 * An edge (CAD curve) of the geometry (M2.8). points is a polyline along it, from the display tessellation, for drawing and picking it in the viewer; it is not part of the edge's identity.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "TopologyEdge".
 */
export interface TopologyEdge {
  tag: number;
  /**
   * Metres.
   */
  length: number;
  bbox: BoundingBox;
  /**
   * The faces the edge bounds.
   */
  faces: number[];
  /**
   * x, y, z of each polyline point in turn, in metres; a closed edge repeats its first point at the end.
   *
   * @minItems 6
   */
  points: [number, number, number, number, number, number, ...number[]];
  fingerprint?: Fingerprint3;
}
/**
 * Absent for geometries imported before the engine (M20.2a).
 */
export interface Fingerprint3 {
  centre: Vector31;
  /**
   * Volume of a body (cubic metres), area of a face (square metres) or length of an edge (metres).
   */
  size: number;
  /**
   * solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names (Plane, Cylinder, Torus, BSpline surface; Line, Circle, BSpline curve).
   */
  type: string;
  /**
   * Tags of the entities of the same kind next to it: for a body, the bodies it touches or overlaps; for a face, the faces that share an edge with it; for an edge, the edges that share a vertex with it. Sorted.
   */
  neighbours: number[];
}
/**
 * An NS_ name of the CAD file (SPEC 3.1; M20.10d, ADR-231): the name after NS_, and the bodies or the faces that carry it. A face name that a body name also has is called "<x> (faces)".
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "TopologyNamedSelection".
 */
export interface TopologyNamedSelection {
  name: string;
  entity: "bodies" | "faces";
  /**
   * @minItems 1
   */
  tags: [number, ...number[]];
}
/**
 * Two faces of different bodies that touch over an area (M4.2): a candidate bond, which M4.3 ties unless the user removes it. Found by the import job within the topology's bondTolerance.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "TopologyBond".
 */
export interface TopologyBond {
  /**
   * The two face tags, smaller first.
   *
   * @minItems 2
   * @maxItems 2
   */
  faces: [number, number];
  /**
   * The body of each face, in the order of faces.
   *
   * @minItems 2
   * @maxItems 2
   */
  bodies: [number, number];
  /**
   * Square metres over which the faces lie within the tolerance of each other.
   */
  area: number;
  /**
   * Largest distance between the faces over that area, in metres; at most bondTolerance. Since M20.13a only where a point of one face stands off the other face's body; before, wherever.
   */
  gap: number;
  /**
   * Largest depth, in metres, at which a point of one face lies inside the other face's body over that area: a penetration (SPEC 7.1, M20.13a). 0 where the faces do not cross; absent in topologies written before M20.13a.
   */
  overlap?: number;
}
/**
 * A body's sweep class, the engine's geometric verdict on the body as imported (SPEC 4.10, M20.2b). Whether a source face meshes well enough is the mesh job's second verdict.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "BodySweep".
 */
export interface BodySweep1 {
  class: SweepClass;
  /**
   * False when the body was not analysed (the analysis ran out of time or failed); its class is then none and the reason says why.
   */
  analysed: boolean;
  /**
   * One line, for example "one-to-one along Z", "stacked along X, 4 cap levels", "revolve about Z", "2 blocks, 1 cut" or "not sweepable".
   */
  summary: string;
  /**
   * The sweep direction or the axis of revolution, a unit vector; null for blocks and none.
   */
  axis: Vector3 | null;
  /**
   * Why a body of class none cannot be swept, with the faces in the way; null for every other class.
   */
  reason: SweepReason | null;
}
/**
 * The healing options of an import (SPEC 3.1), OpenCASCADE's healing as Gmsh names it (OCCFixDegenerated, OCCFixSmallEdges, OCCFixSmallFaces, OCCSewFaces, OCCMakeSolids), all off by default. Sewing and making solids act only on a file without solids, so touching solid bodies are never merged.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "HealingOptions".
 */
export interface HealingOptions {
  fixDegenerated: boolean;
  fixSmallEdges: boolean;
  fixSmallFaces: boolean;
  sewFaces: boolean;
  makeSolids: boolean;
}
/**
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "EntityCounts".
 */
export interface EntityCounts {
  bodies: number;
  faces: number;
  edges: number;
}
/**
 * The healing an import applied (SPEC 3.1, 3.2: every fix shows before and after counts): the options, the model's counts as read from the file and as imported.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "Healing".
 */
export interface Healing {
  options: HealingOptions;
  before: EntityCounts1;
  after: EntityCounts2;
}
/**
 * The model as the kernel read it, loose faces included.
 */
export interface EntityCounts1 {
  bodies: number;
  faces: number;
  edges: number;
}
/**
 * The model as imported.
 */
export interface EntityCounts2 {
  bodies: number;
  faces: number;
  edges: number;
}
/**
 * One finding of a check: the bodies, faces and edges it names (by tag, empty when it names none of the model as imported), a number where the check measures one, and a sentence.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "CheckItem".
 */
export interface CheckItem {
  bodies: number[];
  faces: number[];
  edges: number[];
  /**
   * In SI units: a length (metres), an area (square metres), a volume (cubic metres), or a ratio; null when the finding has no number.
   */
  value: number | null;
  text: string;
  /**
   * Metres: where the finding is on the model, for a body that intersects itself (M22.38, ADR-423). Absent where the check gives no point, for every other finding, and for geometries imported before M22.38.
   *
   * @minItems 3
   * @maxItems 3
   */
  point?: [number, number, number];
}
/**
 * One check of the geometry check panel (SPEC 3.2) with its severity and the threshold it used (the engine's where it differs from the specification's starting value).
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "CheckRow".
 */
export interface CheckRow {
  check: CheckKind;
  /**
   * error for invalid_shape and open_sheet, info for gaps, warning for every other check; since M22.38 also warning for an invalid_shape whose findings are all bodies that intersect themselves (asks).
   */
  severity: "error" | "warning" | "info";
  /**
   * checked: the whole model was checked; partial: some bodies were not (the note says which and why); not_applicable: there was nothing to check (a file that declares no validation properties).
   */
  status: "checked" | "partial" | "not_applicable";
  /**
   * In SI units: the small-edge length and the small-face area in metres and square metres, the gap distance in metres, the validation-property difference as a fraction; null where any finding counts.
   */
  threshold: number | null;
  /**
   * Findings, as many as items.
   */
  count: number;
  /**
   * True for an error with a finding: the geometry cannot be used for a simulation until it is fixed.
   */
  blocks: boolean;
  /**
   * True for a warning a person accepts before a new simulation is set up on the geometry: bodies that intersect themselves and have no other fault of shape (M22.38, ADR-423). Absent otherwise, and for geometries imported before M22.38, whose row says error and blocks.
   */
  asks?: boolean;
  /**
   * The model tolerance (metres), the largest OpenCASCADE tolerance stored in the model; null for every other check.
   */
  value: number | null;
  note: string | null;
  items: CheckItem[];
}
/**
 * The geometry check (SPEC 3.2, M20.2b): one row per check, in the order of the specification's table.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "CheckReport".
 */
export interface CheckReport {
  /**
   * True when any row blocks.
   */
  blocked: boolean;
  /**
   * @minItems 8
   * @maxItems 8
   */
  checks: [CheckRow, CheckRow, CheckRow, CheckRow, CheckRow, CheckRow, CheckRow, CheckRow];
}
/**
 * A small feature of the geometry (SPEC 4.5), as the engine flags it with its threshold: a short edge (metres), a small face (square metres), a sliver face (area over perimeter squared) or a tiny body (cubic metres).
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "SmallFeature".
 */
export interface SmallFeature {
  kind: "short_edge" | "small_face" | "sliver_face" | "tiny_body";
  /**
   * The edge's, face's or body's tag.
   */
  tag: number;
  value: number;
  threshold: number;
  hint: string;
}
/**
 * topology.json: the reference for face identity (ARCHITECTURE.md section 3). Written by the import job in metres, at the geometry's confirmed scale once the unit is confirmed.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "Topology".
 */
export interface Topology {
  version: 1;
  /**
   * Diagonal of the model's bounding box, in metres.
   */
  size: number;
  bbox: BoundingBox;
  unit: UnitReading;
  /**
   * Geometry.OCCScaling the file was imported with: 1, or the confirmed unit's factor divided by the reading factor.
   */
  scaling: number;
  /**
   * Versions that produced the tags. Tags are only stable for the same file and the same versions.
   */
  software: {
    gmsh: string;
    /**
     * The OpenCASCADE Gmsh is built with.
     */
    occt: string;
    /**
     * The engine's geometry kernel that read the file and handed it to Gmsh (M20.2a): its OCP bindings and the OpenCASCADE they wrap. Absent for geometries imported before the engine.
     */
    kernel?: {
      ocp: string;
      occt: string;
    };
  };
  bodies: TopologyBody[];
  faces: TopologyFace[];
  /**
   * Metres: faces of different bodies closer than this over an area are candidate bonds (M4.2). SPEC 7.1's detection tolerance: 0.1 mm, or half a percent of the model's size when that is less, since M20.13a (1e-4 of the size before). Absent for geometries imported before M4.2.
   */
  bondTolerance?: number;
  /**
   * Candidate bonds between touching faces of different bodies (M4.2), sorted by face tags. Absent for geometries imported before M4.2, whose bonds cannot be detected until the file is uploaded again.
   */
  bonds?: TopologyBond[];
  /**
   * Every edge of the geometry (M2.8). Absent for geometries imported before M2.8, whose edges cannot be picked until the file is uploaded again.
   */
  edges?: TopologyEdge[];
  /**
   * Metres: every face whose narrowest gap (TopologyFace.gap) is under this has it recorded; a wider gap may not be. Zero when the search ran out of its time before it had finished with the narrowest. Absent for geometries imported before M24.39, whose gaps were not looked for, and where the search ran out of its time before it found one.
   */
  gapReach?: number;
  healing?: Healing1;
  check?: CheckReport1;
  /**
   * Absent for geometries imported before M20.2b.
   */
  smallFeatures?: SmallFeature[];
  /**
   * The NS_ names of the CAD file (SPEC 3.1; M20.10d, ADR-231), as the engine reads them: each body whose part is named NS_<x>, and each face the file names NS_<x>, grouped under <x>. Absent for geometries imported before M20.10d and for a recipe's preparation, whose model file holds no names; empty when the file has none.
   */
  namedSelections?: TopologyNamedSelection[];
  imprint?: ImportImprint;
  /**
   * What the defeature, scale and fix-interferences steps of a preparation's recipe changed (SPEC 3.3, 3.8 rule 6; M20.10i, ADR-294; M20.14, ADR-306; M22.13, ADR-333), one entry per such step in the recipe's order. The matcher between preparations follows it, back through the steps of the preparation mapped from and forward through the new one's, so that a face a removed hole was cut from, and its body, keep what was assigned to them, and every entity of a scaled model is found again. Absent for an import's preparation and for a recipe without a defeature, scale or fix-interferences step.
   */
  changes?: (StepChanges | ScaleChange)[];
}
/**
 * Absent for geometries imported before M20.2b.
 */
export interface Healing1 {
  options: HealingOptions;
  before: EntityCounts1;
  after: EntityCounts2;
}
/**
 * Absent for geometries imported before M20.2b.
 */
export interface CheckReport1 {
  /**
   * True when any row blocks.
   */
  blocked: boolean;
  /**
   * @minItems 8
   * @maxItems 8
   */
  checks: [CheckRow, CheckRow, CheckRow, CheckRow, CheckRow, CheckRow, CheckRow, CheckRow];
}
/**
 * Absent for geometries imported before M20.26, whose bodies are as the file has them and are read so again by every later job.
 */
export interface ImportImprint {
  /**
   * Metres: the tolerance asked, the model's default detection tolerance (bondTolerance).
   */
  tolerance: number;
  status: "imprinted" | "none" | "left";
  /**
   * Pairs of bodies' parts found lying on each other: when imprinted, by the cut, each a face of both until every body is given its own faces again; when none, within the tolerance, each a whole face of both bodies; 0 when left.
   */
  interfaces: number;
  /**
   * When left: why.
   */
  leftFor?: "overlap" | "gap" | "failed" | "invalid";
}
/**
 * One defeature or fix-interferences step's record of the model before it and after it: every body, face and edge it removed or changed, as the engine's kernel tracked it. An entity not listed was left exactly as it was.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "StepChanges".
 */
export interface StepChanges {
  /**
   * The step's id in the recipe.
   */
  step: string;
  bodies: EntityChange[];
  faces: EntityChange[];
  edges: EntityChange[];
}
/**
 * An entity of the model before the step and what it became after it: none where the step removed it, one where it changed (a face a hole was cut from, filled in, or a body or face another body was subtracted from), more where the step cut it.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "EntityChange".
 */
export interface EntityChange {
  was: ChangedEntity;
  became: ChangedEntity[];
}
/**
 * An entity as the kernel measured it, in metres: the fingerprint the matcher compares with a topology's.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "ChangedEntity".
 */
export interface ChangedEntity {
  /**
   * solid for a body; for a face its surface type and for an edge its curve type, in Gmsh's names.
   */
  type: string;
  centre: Vector3;
  /**
   * Volume, area or length.
   */
  size: number;
  bbox: BoundingBox;
}
/**
 * One scale step's record (M20.14, ADR-306): every length of the model before it multiplied by the factor about the origin, every area by its square and every volume by its cube, each entity keeping its tag.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "ScaleChange".
 */
export interface ScaleChange {
  /**
   * The step's id in the recipe.
   */
  step: string;
  /**
   * The factor every length was multiplied by.
   */
  factor: number;
}
/**
 * What the reading of the file did about bodies that touch (SPEC 3.3, 7.1; M20.26, ADR-253). The bodies are cut by each other where they meet exactly, with no tolerance, so the part two bodies share is a face of its own on each and no body is moved; the detection tolerance only says what lies near. imprinted: the model's faces are the cut ones. none: there was nothing to cut (one body, bodies apart, bodies that meet along an edge or a line only, or bodies that meet over whole faces of both), and the model is as the file has it. left: the bodies could not be cut without changing them (leftFor: they overlap, cutting would close a gap between them, the cut failed, or the cut model did not pass the validity check), and the model is as the file has it. A prepare job and the mesh job of a first preparation read the file the same way again.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "ImportImprint".
 */
export interface ImportImprint1 {
  /**
   * Metres: the tolerance asked, the model's default detection tolerance (bondTolerance).
   */
  tolerance: number;
  status: "imprinted" | "none" | "left";
  /**
   * Pairs of bodies' parts found lying on each other: when imprinted, by the cut, each a face of both until every body is given its own faces again; when none, within the tolerance, each a whole face of both bodies; 0 when left.
   */
  interfaces: number;
  /**
   * When left: why.
   */
  leftFor?: "overlap" | "gap" | "failed" | "invalid";
}
/**
 * Parameters of an import job. confirmedUnit is null on the first import, which reads the file as it is. healing is absent when every healing option is off.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "ImportParams".
 */
export interface ImportParams {
  confirmedUnit: LengthUnit | null;
  healing?: HealingOptions;
}
/**
 * Result summary of a succeeded import job.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "ImportResult".
 */
export interface ImportResult {
  unit: UnitReading;
  scaling: number;
  bodies: number;
  faces: number;
  size: number;
  bbox: BoundingBox;
  displayTriangles: number;
}
/**
 * A geometry as its owner sees it. Lengths in metres; the browser converts for display.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "GeometryView".
 */
export interface GeometryView {
  id: string;
  /**
   * The uploaded file's name.
   */
  name: string;
  sizeBytes: number;
  status: GeometryStatus;
  /**
   * Why the import failed, in plain language.
   */
  problem: string | null;
  declaredUnit: string | null;
  detectedUnit: LengthUnit | null;
  unitProblem: string | null;
  /**
   * Metres per file coordinate as the file is read; with scaling it turns sizes back into the file's own numbers.
   */
  readingFactor: number | null;
  /**
   * Geometry.OCCScaling of the current topology.
   */
  scaling: number | null;
  confirmedUnit: LengthUnit | null;
  /**
   * True once a simulation uses the geometry: its face tags and sizes are then fixed, so the unit can no longer be changed (ADR-026).
   */
  unitLocked: boolean;
  bodyCount: number | null;
  faceCount: number | null;
  /**
   * Bounding box diagonal in metres at the current scale.
   */
  size: number | null;
  bbox: BoundingBox | null;
  createdAt: string;
}
/**
 * Answer to POST /api/geometries (HTTP 201), GET /api/geometries/{id}, POST /api/geometries/{id}/unit and POST /api/geometries/{id}/cancel (M24.36).
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "GeometryResponse".
 */
export interface GeometryResponse {
  geometry: GeometryView;
  /**
   * While the import job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112; on the POSTs since M24.36).
   */
  wait?: {};
}
/**
 * Answer to GET /api/geometries[?projectId=]: the signed-in user's geometries, newest first, those of one project when it is named.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "GeometryListResponse".
 */
export interface GeometryListResponse {
  geometries: GeometryView[];
}
/**
 * Body of POST /api/geometries/{id}/unit: the length unit the file is really in.
 *
 * This interface was referenced by `Geometry`'s JSON-Schema
 * via the `definition` "ConfirmUnitRequest".
 */
export interface ConfirmUnitRequest {
  unit: LengthUnit;
}

export const validateLengthUnit = validator<LengthUnit>(schema, "LengthUnit");
export const validateVector3 = validator<Vector3>(schema, "Vector3");
export const validateBoundingBox = validator<BoundingBox>(schema, "BoundingBox");
export const FaceTypeValues = ["plane", "cylinder", "other"] as const satisfies readonly FaceType[];
export const validateFaceType = validator<FaceType>(schema, "FaceType");
export const validateUnitReading = validator<UnitReading>(schema, "UnitReading");
export const validateFingerprint = validator<Fingerprint>(schema, "Fingerprint");
export const validateTopologyBody = validator<TopologyBody>(schema, "TopologyBody");
export const validateTopologyFace = validator<TopologyFace>(schema, "TopologyFace");
export const validateTopologyEdge = validator<TopologyEdge>(schema, "TopologyEdge");
export const validateTopologyNamedSelection = validator<TopologyNamedSelection>(schema, "TopologyNamedSelection");
export const validateTopologyBond = validator<TopologyBond>(schema, "TopologyBond");
export const SweepClassValues = ["one_to_one", "stacked", "revolve", "blocks", "none"] as const satisfies readonly SweepClass[];
export const validateSweepClass = validator<SweepClass>(schema, "SweepClass");
export const validateBodySweep = validator<BodySweep>(schema, "BodySweep");
export const validateSweepReason = validator<SweepReason>(schema, "SweepReason");
export const validateHealingOptions = validator<HealingOptions>(schema, "HealingOptions");
export const validateEntityCounts = validator<EntityCounts>(schema, "EntityCounts");
export const validateHealing = validator<Healing>(schema, "Healing");
export const CheckKindValues = ["invalid_shape", "open_sheet", "small_edges", "small_faces", "tolerance", "interferences", "gaps", "validation_properties"] as const satisfies readonly CheckKind[];
export const validateCheckKind = validator<CheckKind>(schema, "CheckKind");
export const validateCheckItem = validator<CheckItem>(schema, "CheckItem");
export const validateCheckRow = validator<CheckRow>(schema, "CheckRow");
export const validateCheckReport = validator<CheckReport>(schema, "CheckReport");
export const validateSmallFeature = validator<SmallFeature>(schema, "SmallFeature");
export const validateTopology = validator<Topology>(schema, "Topology");
export const validateStepChanges = validator<StepChanges>(schema, "StepChanges");
export const validateScaleChange = validator<ScaleChange>(schema, "ScaleChange");
export const validateEntityChange = validator<EntityChange>(schema, "EntityChange");
export const validateChangedEntity = validator<ChangedEntity>(schema, "ChangedEntity");
export const validateImportImprint = validator<ImportImprint>(schema, "ImportImprint");
export const validateImportParams = validator<ImportParams>(schema, "ImportParams");
export const validateImportResult = validator<ImportResult>(schema, "ImportResult");
export const GeometryStatusValues = ["importing", "needs_unit", "unconfirmed", "ready", "failed", "cancelled"] as const satisfies readonly GeometryStatus[];
export const validateGeometryStatus = validator<GeometryStatus>(schema, "GeometryStatus");
export const validateGeometryView = validator<GeometryView>(schema, "GeometryView");
export const validateGeometryResponse = validator<GeometryResponse>(schema, "GeometryResponse");
export const validateGeometryListResponse = validator<GeometryListResponse>(schema, "GeometryListResponse");
export const validateConfirmUnitRequest = validator<ConfirmUnitRequest>(schema, "ConfirmUnitRequest");
