// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/prep-recipe.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/prep-recipe.schema.json";
import { validator } from "../validate";

/**
 * x, y, z in metres, or a direction.
 *
 * @minItems 3
 * @maxItems 3
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "RecipeVector".
 */
export type RecipeVector = [number, number, number];
/**
 * The step's own id, unique in its recipe; a step keeps it from one preparation to the next.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "StepId".
 */
export type StepId = string;
/**
 * The twelve kinds of version 1: the geometry-changing steps of SPEC 3.8 rule 2 and the plane face split and scale of 3.3 (ADR-210 reading 6), leaving the file's loose faces out (3.2, ADR-243) and fixing interferences (3.2, M22.13, ADR-333). Mesh settings are never recipe steps.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepStepKind".
 */
export type PrepStepKind =
  | "heal"
  | "split"
  | "imprint"
  | "share_topology"
  | "defeature"
  | "merge_faces"
  | "collapse_edges"
  | "suppress_body"
  | "face_split"
  | "scale"
  | "leave_loose_faces"
  | "fix_interferences";
/**
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepStep".
 */
export type PrepStep =
  | HealStep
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
  | FixInterferencesStep;
/**
 * SPEC 3.4 rule 3: matched, the entity is found in the new preparation (as one entity, or as the pieces it was cut into, or as the one it was merged into); ambiguous, more than one entity fits and the user chooses; unmatched, none fits.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "MatchStatus".
 */
export type MatchStatus = "matched" | "ambiguous" | "unmatched";
/**
 * How a matched entity was found (SPEC 3.8 rule 6, in this order): name, by the body's name from the file where one body has it in both; tag, the same tag where the step left the entity as it was; fingerprint, one entity with its type, centre and size; pieces, the entities it was cut into, of its type, inside its box, whose sizes add up to its size about its centre; merged, the one entity it and others of its type were joined into.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "MatchedBy".
 */
export type MatchedBy = "name" | "tag" | "fingerprint" | "pieces" | "merged";

/**
 * The prep recipe, version 1 (SPEC 3.8, ADR-210 reading 6, ADR-221): the steps that turn a geometry into a preparation, the prepare job's parameters and its result. A recipe is applied to the geometry's STEP file at its confirmed unit, step by step in order. Every length is in metres. Each step names its targets by fingerprint, with the tag of the preparation it was chosen on only as a hint. A recipe of another version, a step of an unknown kind and an unknown field are refused, so a recipe is never half-understood. Each message is a definition under $defs.
 */
export interface PrepRecipes {
  [k: string]: unknown;
}
/**
 * What the entity looks like, as topology.json's fingerprint gives it (SPEC 4.9 Identity): its centre in metres, its size (volume, area or length in cubic, square or plain metres) and its type (solid for a body; Gmsh's surface or curve type for a face or an edge). The neighbours of topology.json's fingerprint may ride along and are not read.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "RecipeFingerprint".
 */
export interface RecipeFingerprint {
  centre: RecipeVector;
  size: number;
  type: string;
  neighbours?: number[];
}
/**
 * A body, face or edge a step acts on: its fingerprint, which finds it, and its tag in the preparation it was chosen on, which is only a hint.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "RecipeTarget".
 */
export interface RecipeTarget {
  tag: number;
  fingerprint: RecipeFingerprint;
}
/**
 * The healing options of SPEC 3.1 (ADR-218), applied as the file is read. At most one, and first: the recipe of a geometry's first preparation is one heal step with the options its import took, or no step when it took none.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "HealStep".
 */
export interface HealStep {
  id: StepId;
  kind: "heal";
  fixDegenerated: boolean;
  fixSmallEdges: boolean;
  fixSmallFaces: boolean;
  sewFaces: boolean;
  makeSolids: boolean;
}
/**
 * Split a body by the plane through point with normal (SPEC 3.3). keep: both sides, or only the side the normal points to (positive) or the other (negative). Each side is a body with its own faces; two sides that are kept touch at the cut and are bonded as touching bodies are.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "SplitStep".
 */
export interface SplitStep {
  id: StepId;
  kind: "split";
  body: RecipeTarget;
  point: RecipeVector;
  normal: RecipeVector;
  keep: "both" | "positive" | "negative";
}
/**
 * Imprint touching bodies on each other (SPEC 3.3): where two bodies touch within tolerance (metres; 0.1 mm is 0.0001), the faces of each are split so that the touching part is a face of its own on both sides. The bodies keep their own faces and are bonded as before. bodies: the bodies to imprint, every body when empty.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "ImprintStep".
 */
export interface ImprintStep {
  id: StepId;
  kind: "imprint";
  bodies: RecipeTarget[];
  tolerance: number;
}
/**
 * Share topology within each group of bodies (SPEC 3.3, 7.1): a group is meshed with common nodes on its shared faces and no bond is written inside it.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "ShareTopologyStep".
 */
export interface ShareTopologyStep {
  id: StepId;
  kind: "share_topology";
  /**
   * @minItems 1
   */
  groups: [[RecipeTarget, RecipeTarget, ...RecipeTarget[]], ...[RecipeTarget, RecipeTarget, ...RecipeTarget[]][]];
}
/**
 * Remove features before meshing through the engine's defeaturing (SPEC 3.3; M20.10i, ADR-294). feature holes, fillets or chamfers: every hole, fillet or chamfer the engine recognises in the bodies listed (every body when bodies is empty) whose size is at most maxSize (metres: a hole's largest diameter, a fillet's radius, a chamfer's width), except one that holds a face listed in faces, which is kept. feature faces: exactly the faces listed, each connected group of them on one body removed as one feature; maxSize null and bodies empty. Each feature is removed on its own and kept only where its body is still one closed, valid solid (and, for a feature the engine recognised, its volume changed by no more than the feature accounts for); one that cannot be removed is left as it is and its reason said.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "DefeatureStep".
 */
export interface DefeatureStep {
  id: StepId;
  kind: "defeature";
  feature: "holes" | "fillets" | "chamfers" | "faces";
  maxSize: number | null;
  bodies: RecipeTarget[];
  faces: RecipeTarget[];
}
/**
 * Virtual topology (SPEC 3.3; M20.10i, ADR-294): every strip face narrower than maxWidth (metres), a face at least four times longer than it is wide, is taken out of the model's topology, and the faces beside it meet at one of its long edges. No surface changes, so the CAD shape stays: the mesh leaves the surfaces by at most the width bridged, at those edges only (the outcome's deviation).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "MergeFacesStep".
 */
export interface MergeFacesStep {
  id: StepId;
  kind: "merge_faces";
  maxWidth: number;
}
/**
 * Virtual topology (SPEC 3.3; M20.10i, ADR-294): every edge shorter than maxLength (metres) is taken out of the model's topology and its two ends become one vertex. No surface changes: the mesh leaves the model by at most the length bridged, at those vertices only (the outcome's deviation).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "CollapseEdgesStep".
 */
export interface CollapseEdgesStep {
  id: StepId;
  kind: "collapse_edges";
  maxLength: number;
}
/**
 * Suppress bodies (SPEC 3.3): they leave the preparation's model, so no mesh, bond or run holds them; the step itself records them.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "SuppressBodyStep".
 */
export interface SuppressBodyStep {
  id: StepId;
  kind: "suppress_body";
  /**
   * @minItems 1
   */
  bodies: [RecipeTarget, ...RecipeTarget[]];
}
/**
 * Split faces by the plane through point with normal, for load patches (SPEC 3.3, ADR-210 reading 10); the bodies stay whole.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "FaceSplitStep".
 */
export interface FaceSplitStep {
  id: StepId;
  kind: "face_split";
  /**
   * @minItems 1
   */
  faces: [RecipeTarget, ...RecipeTarget[]];
  point: RecipeVector;
  normal: RecipeVector;
}
/**
 * Scale the model about the origin by factor (SPEC 3.1's Scale on the units banner, 3.3; ADR-210 reading 10).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "ScaleStep".
 */
export interface ScaleStep {
  id: StepId;
  kind: "scale";
  factor: number;
}
/**
 * Leave the file's loose faces out (SPEC 3.2, ADR-243): the faces of the file that belong to no solid, which the model as imported already lacks, are left out by the user's choice, so the geometry check's open sheet no longer blocks on them. The model is unchanged; a body whose own shell is open still blocks. At most one; it names no target, since the faces it leaves out are in no body of the model.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "LeaveLooseFacesStep".
 */
export interface LeaveLooseFacesStep {
  id: StepId;
  kind: "leave_loose_faces";
}
/**
 * Fix interferences (SPEC 3.2, M22.13, ADR-333): where two of the bodies overlap, by more than the geometry check's interference line, the smaller (by volume) is subtracted from the larger on the engine's kernel, so the larger keeps only the space the smaller does not fill; the two are then imprinted on each other and bonded where they meet, as touching bodies are. A larger body overlapped by several smaller ones loses the space of each; the smaller keep their faces and volumes. bodies: the bodies to take part, every body when empty; a pair is fixed when both of its bodies are listed. The step fails when no two of them overlap, when a cut would leave a body in pieces or nothing of it, or when one of them shares faces with another body.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "FixInterferencesStep".
 */
export interface FixInterferencesStep {
  id: StepId;
  kind: "fix_interferences";
  bodies: RecipeTarget[];
}
/**
 * A prep recipe, version 1: its steps, applied in order to the file as uploaded.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepRecipe".
 */
export interface PrepRecipe {
  version: 1;
  steps: PrepStep[];
}
/**
 * Parameters of a prepare job (SPEC 3.8 rule 4, 17.4): the geometry's confirmed unit, as its import took it (null when the file is read as it is), the recipe, and whether the job only previews it (nothing stored, no file written).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepareParams".
 */
export interface PrepareParams {
  confirmedUnit: string | null;
  recipe: PrepRecipe;
  preview: boolean;
  /**
   * Metres: Re-detect (SPEC 7.1, M20.13a). The preview runs the whole recipe as an applied one would, finds the bonds of the preparation it makes at this detection tolerance and answers them (PrepareResult bonds); nothing is stored. Only with preview.
   */
  bondTolerance?: number;
  /**
   * For an applied recipe (M20.3d, ADR-228): the geometry's preparations the new one is mapped from, the ones its simulations are set up on when the job is queued. The job reads the topology of the nth as source-n.json and writes its mapping to the new preparation as mapping-n.json. Absent for a preview and in jobs queued before M20.3d, which map nothing.
   *
   * @maxItems 100
   */
  sources?: PrepareSource[];
}
/**
 * A preparation a new preparation is mapped from (M20.3d): its id, and its folder below the geometry's files, null for a first preparation, whose files are the geometry's own. Only the API reads the folder.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepareSource".
 */
export interface PrepareSource {
  preparationId: string;
  folder: string | null;
}
/**
 * Where one body, face or edge of the preparation mapped from is in the new one. tags: the new preparation's entities it became (one, or the pieces), empty unless matched. candidates: for an ambiguous one, the entities that fit, smallest tag first.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "EntityMatch".
 */
export interface EntityMatch {
  tag: number;
  status: MatchStatus;
  by: MatchedBy | null;
  tags: number[];
  candidates: number[];
}
/**
 * The matcher's mapping from one preparation to a newer one of the same geometry (SPEC 3.4 rules 1 and 2, 3.8 rule 6; M20.3d, ADR-228): a row for every body, face and edge of the preparation mapped from, in its order. Written by the prepare job as the file mapping-n.json beside the new preparation's files; every simulation set up on that preparation is re-mapped from it.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PreparationMapping".
 */
export interface PreparationMapping {
  version: 1;
  fromPreparationId: string;
  bodies: EntityMatch[];
  faces: EntityMatch[];
  edges: EntityMatch[];
}
/**
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "MatchCounts".
 */
export interface MatchCounts {
  matched: number;
  ambiguous: number;
  unmatched: number;
}
/**
 * A prepare job's mapping from one source preparation, counted: its bodies, faces and edges by status.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "MappingSummary".
 */
export interface MappingSummary {
  fromPreparationId: string;
  bodies: MatchCounts;
  faces: MatchCounts;
  edges: MatchCounts;
}
/**
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepCounts".
 */
export interface PrepCounts {
  bodies: number;
  faces: number;
  edges: number;
}
/**
 * The entities of the model before the step that the step takes away or replaces, by their tags there (the tags of the preparation the steps before it make).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepRemoved".
 */
export interface PrepRemoved {
  bodies: number[];
  faces: number[];
  edges: number[];
}
/**
 * What a step did, or would do in a preview. status: applied; failed, with the reason in message (a prepare job that is not a preview fails on it); not_reached, after a step that failed. before and after count the model's bodies, faces and edges; volume is the model's total in cubic metres. interfaces: for an imprint and a fix of interferences, the faces of one body made to match a face of another. leftOut: for leave loose faces, the faces of the file in no solid that it leaves out (the model's own counts do not change). features, removedFeatures and keptFeatures: for defeature, merge faces and collapse edges, what the step found and whether each went (M20.10i, ADR-294). deviation: for merge faces and collapse edges, how far the mesh may leave the CAD shape at what they took out, in metres. bodyVolumes: for defeature, each body the step changed and its volume before and after (M20.53, ADR-298); for a fix of interferences, each body of a pair it fixed, the smaller ones unchanged (M22.13, ADR-333). overlaps: for a fix of interferences, each pair it fixed and the volume they shared.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepStepOutcome".
 */
export interface PrepStepOutcome {
  id: StepId;
  kind: PrepStepKind;
  status: "applied" | "failed" | "not_reached";
  message: string;
  before: PrepCounts | null;
  after: PrepCounts | null;
  removed: PrepRemoved;
  volumeBefore: number | null;
  volumeAfter: number | null;
  interfaces?: number;
  leftOut?: number;
  /**
   * At most 200 of them, those kept first.
   *
   * @maxItems 200
   */
  features?: PrepFeature[];
  removedFeatures?: number;
  keptFeatures?: number;
  deviation?: number;
  bodyVolumes?: PrepBodyVolume[];
  overlaps?: PrepOverlap[];
}
/**
 * A feature a defeature, merge faces or collapse edges step found (M20.10i, ADR-294): a hole, fillet or chamfer the engine recognised, a group of faces listed, a strip face or a short edge. size in metres: a hole's largest diameter, a fillet's radius, a chamfer's or a strip's width, an edge's length, the square root of a group of faces' area. faces and edges: its faces and edges in the model before the step, by their tags there. status: removed, or kept, with the reason. body and volumeChange: for a feature of a defeature step, the body it is on, by its tag in the model before the step, and how much removing it changed that body's volume, in cubic metres (more than 0 where the body grew, as when a hole is filled; 0 for a feature kept); the changes of a body's features add up to its own (M20.53, ADR-298).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepFeature".
 */
export interface PrepFeature {
  kind: "hole" | "fillet" | "chamfer" | "faces" | "strip" | "edge";
  size: number;
  faces: number[];
  edges: number[];
  status: "removed" | "kept";
  reason: string;
  body?: number;
  volumeChange?: number;
}
/**
 * A body a defeature step changed (M20.53, ADR-298), or a body of a pair a fix of interferences fixed (M22.13, ADR-333): its tag in the model before the step (a defeature keeps the bodies' numbers; a fix of interferences numbers the bodies of its pairs after the others, as an imprint of some of the bodies does), and its volume before and after the step in cubic metres, as the engine's kernel measures it.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepBodyVolume".
 */
export interface PrepBodyVolume {
  body: number;
  volumeBefore: number;
  volumeAfter: number;
}
/**
 * Two bodies a fix of interferences found overlapping (M22.13, ADR-333): the larger, which lost the space they shared, and the smaller, by their tags in the model before the step (after it, the bodies of the pairs come after the others), and the volume they shared in cubic metres, as the engine's kernel measures it.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepOverlap".
 */
export interface PrepOverlap {
  larger: number;
  smaller: number;
  volume: number;
}
/**
 * Result summary of a prepare job: the model the recipe makes (its counts, size and box; the display mesh's triangles when it was stored, not in a preview) and each step's outcome. A preview's counts are the counts of the preparation the same recipe makes.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepareResult".
 */
export interface PrepareResult {
  preview: boolean;
  scaling: number;
  bodies: number;
  faces: number;
  edges: number;
  size: number;
  /**
   * @minItems 6
   * @maxItems 6
   */
  bbox: [number, number, number, number, number, number];
  displayTriangles?: number;
  steps: PrepStepOutcome[];
  /**
   * For an applied recipe given sources (M20.3d): the mapping from each, counted, in the order of the sources.
   */
  mappings?: MappingSummary[];
  /**
   * For Re-detect (M20.13a): the detection tolerance asked, in metres.
   */
  bondTolerance?: number;
  /**
   * For Re-detect (M20.13a): the candidate bonds of the preparation found at bondTolerance, as topology.json's bonds (geometry.schema.json TopologyBond), sorted by face tags.
   */
  bonds?: FoundBond[];
}
/**
 * A candidate bond Re-detect found (M20.13a): its two faces (smaller tag first), their bodies, the area in square metres over which they lie within the tolerance, and the largest gap and overlap over it in metres. topology.json's TopologyBond, repeated for the job's answer.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "FoundBond".
 */
export interface FoundBond {
  /**
   * @minItems 2
   * @maxItems 2
   */
  faces: [number, number];
  /**
   * @minItems 2
   * @maxItems 2
   */
  bodies: [number, number];
  area: number;
  gap: number;
  overlap: number;
}
/**
 * Body of POST /api/geometries/{id}/preparations (apply) and /preparations/preview (M20.3c): the whole recipe of the new preparation, applied to the geometry's file as uploaded. Without a heal step it takes the geometry's import's healing options as its first step, so a file healed at import is healed the same way.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PrepareRequest".
 */
export interface PrepareRequest {
  recipe: PrepRecipe;
}
/**
 * Body of PUT /api/geometries/{id}/preparations/current (SPEC 3.8 rule 8): the preparation of the geometry to make its current one. No simulation moves, and a new simulation is still set up on the first preparation (ADR-224 item 8).
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "MakeCurrentRequest".
 */
export interface MakeCurrentRequest {
  preparationId: string;
}
/**
 * Body of PUT /api/geometries/{id}/preparations/{preparationId}/name (M20.10b, ADR-210 reading 2, ADR-233): the name to call the preparation by, or null to call it by its number and last step again. Answered with the PreparationListResponse.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "NamePreparationRequest".
 */
export interface NamePreparationRequest {
  name: string | null;
}
/**
 * A preparation of a geometry as its owner sees it (SPEC 3.8 rule 8). recipe: its steps, as applied; null for a first preparation, whose recipe is its import's own (its healing options, no other step). jobId: the job that made it, the import's for a first one; null for a copy. current: whether it is the geometry's current preparation. Counts, size (the box's diagonal, metres) and box (metres) are its result's. name: the name its user gave it (M20.10b, ADR-233); absent or null where it has none, and it is called by its number and last step ("Preparation 2 · Split by plane").
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PreparationView".
 */
export interface PreparationView {
  id: string;
  geometryId: string;
  number: number;
  recipe: PrepRecipe | null;
  jobId: string | null;
  current: boolean;
  bodyCount: number | null;
  faceCount: number | null;
  size: number | null;
  bbox: [number, number, number, number, number, number] | null;
  createdAt: string;
  name?: string | null;
}
/**
 * Answer to GET /api/geometries/{id}/preparations and PUT /api/geometries/{id}/preparations/current: the geometry's preparations, first to last, and the id of its current one.
 *
 * This interface was referenced by `PrepRecipes`'s JSON-Schema
 * via the `definition` "PreparationListResponse".
 */
export interface PreparationListResponse {
  preparations: PreparationView[];
  currentPreparationId: string | null;
}

export const validateRecipeVector = validator<RecipeVector>(schema, "RecipeVector");
export const validateRecipeFingerprint = validator<RecipeFingerprint>(schema, "RecipeFingerprint");
export const validateRecipeTarget = validator<RecipeTarget>(schema, "RecipeTarget");
export const validateStepId = validator<StepId>(schema, "StepId");
export const PrepStepKindValues = ["heal", "split", "imprint", "share_topology", "defeature", "merge_faces", "collapse_edges", "suppress_body", "face_split", "scale", "leave_loose_faces", "fix_interferences"] as const satisfies readonly PrepStepKind[];
export const validatePrepStepKind = validator<PrepStepKind>(schema, "PrepStepKind");
export const validateHealStep = validator<HealStep>(schema, "HealStep");
export const validateSplitStep = validator<SplitStep>(schema, "SplitStep");
export const validateImprintStep = validator<ImprintStep>(schema, "ImprintStep");
export const validateShareTopologyStep = validator<ShareTopologyStep>(schema, "ShareTopologyStep");
export const validateDefeatureStep = validator<DefeatureStep>(schema, "DefeatureStep");
export const validateMergeFacesStep = validator<MergeFacesStep>(schema, "MergeFacesStep");
export const validateCollapseEdgesStep = validator<CollapseEdgesStep>(schema, "CollapseEdgesStep");
export const validateSuppressBodyStep = validator<SuppressBodyStep>(schema, "SuppressBodyStep");
export const validateFaceSplitStep = validator<FaceSplitStep>(schema, "FaceSplitStep");
export const validateScaleStep = validator<ScaleStep>(schema, "ScaleStep");
export const validateLeaveLooseFacesStep = validator<LeaveLooseFacesStep>(schema, "LeaveLooseFacesStep");
export const validateFixInterferencesStep = validator<FixInterferencesStep>(schema, "FixInterferencesStep");
export const validatePrepStep = validator<PrepStep>(schema, "PrepStep");
export const validatePrepRecipe = validator<PrepRecipe>(schema, "PrepRecipe");
export const validatePrepareParams = validator<PrepareParams>(schema, "PrepareParams");
export const validatePrepareSource = validator<PrepareSource>(schema, "PrepareSource");
export const MatchStatusValues = ["matched", "ambiguous", "unmatched"] as const satisfies readonly MatchStatus[];
export const validateMatchStatus = validator<MatchStatus>(schema, "MatchStatus");
export const MatchedByValues = ["name", "tag", "fingerprint", "pieces", "merged"] as const satisfies readonly MatchedBy[];
export const validateMatchedBy = validator<MatchedBy>(schema, "MatchedBy");
export const validateEntityMatch = validator<EntityMatch>(schema, "EntityMatch");
export const validatePreparationMapping = validator<PreparationMapping>(schema, "PreparationMapping");
export const validateMatchCounts = validator<MatchCounts>(schema, "MatchCounts");
export const validateMappingSummary = validator<MappingSummary>(schema, "MappingSummary");
export const validatePrepCounts = validator<PrepCounts>(schema, "PrepCounts");
export const validatePrepRemoved = validator<PrepRemoved>(schema, "PrepRemoved");
export const validatePrepStepOutcome = validator<PrepStepOutcome>(schema, "PrepStepOutcome");
export const validatePrepBodyVolume = validator<PrepBodyVolume>(schema, "PrepBodyVolume");
export const validatePrepOverlap = validator<PrepOverlap>(schema, "PrepOverlap");
export const validatePrepFeature = validator<PrepFeature>(schema, "PrepFeature");
export const validatePrepareResult = validator<PrepareResult>(schema, "PrepareResult");
export const validateFoundBond = validator<FoundBond>(schema, "FoundBond");
export const validatePrepareRequest = validator<PrepareRequest>(schema, "PrepareRequest");
export const validateMakeCurrentRequest = validator<MakeCurrentRequest>(schema, "MakeCurrentRequest");
export const validateNamePreparationRequest = validator<NamePreparationRequest>(schema, "NamePreparationRequest");
export const validatePreparationView = validator<PreparationView>(schema, "PreparationView");
export const validatePreparationListResponse = validator<PreparationListResponse>(schema, "PreparationListResponse");
