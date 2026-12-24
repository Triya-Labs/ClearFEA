// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/simulation.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/simulation.schema.json";
import { validator } from "../validate";

/**
 * A Quantity, or null until the user has entered it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "OptionalQuantity".
 */
export type OptionalQuantity = Quantity | null;
/**
 * Identifier of a material, support or load, chosen by the client and unique within the spec.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ItemId".
 */
export type ItemId = string;
/**
 * The name shown in the simulation tree and the report.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ItemName".
 */
export type ItemName = string;
/**
 * Face tags from the geometry's topology.json (ARCHITECTURE.md section 3). Empty while the user has not picked any.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "FaceTags".
 */
export type FaceTags = number[];
/**
 * Edge tags from the geometry's topology.json (M2.8). A fixed support or a prescribed displacement may hold edges as well as faces, or instead of them (ADR-105); absent or empty when it holds none.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "EdgeTags".
 */
export type EdgeTags = number[];
/**
 * linear_static: small-displacement linear elastic static analysis, one load step, or one static step per load case when the spec has loadCases (M21.4, ADR-317). steady_thermal: steady-state heat conduction, one step (M5.1, ADR-064), with convection and radiation from faces (M5.2); it solves temperatures only, so it uses thermal loads and no supports. thermal_stress: a steady-state thermal step followed by a linear static step on the temperatures it solved, in one deck (M5.4, ADR-067); it uses supports, the structural loads other than a uniform temperature change, and the thermal loads, and needs the spec's stressFreeTemperature. With the spec's temperatureField (M21.14, ADR-293) its static step takes the temperatures that field gives instead, there is no thermal step, and it takes no thermal load. modal: the natural frequencies of the bodies as they are held, one *FREQUENCY step (M6.1, ADR-070); it uses supports and no loads, and needs the spec's modes; bodies no support holds have rigid-body modes at or near zero.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "AnalysisType".
 */
export type AnalysisType = "linear_static" | "steady_thermal" | "thermal_stress" | "modal";
/**
 * detected: found by bond detection and not yet reviewed; it is tied. accepted: the user reviewed it and keeps it; it is tied. removed: the user removed it; it is not tied, and stays listed so it can be restored.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BondStatus".
 */
export type BondStatus = "detected" | "accepted" | "removed";
/**
 * How a classification line is linearised (SPEC 11.4; M21.1, ADR-286). asme: ASME VIII-2 Annex 5-A, bending only for the local hoop (y) and meridional (z) normal stresses, the through-thickness normal stress and the three shears membrane only, equivalent stress von Mises. en: EN 13445-3 Annex C, bending for all six components, equivalent stress Tresca.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LinearisationMethod".
 */
export type LinearisationMethod = "asme" | "en";
/**
 * What a saved selection holds: bodies, faces or edges of the preparation, by their topology.json tags (M20.10d, ADR-231); or elements of one mesh, by their index in its mesh.bin (M20.9c, ADR-245), which scope nothing.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SelectionEntity".
 */
export type SelectionEntity = "bodies" | "faces" | "edges" | "elements";
/**
 * Identifier of a material, support or load, chosen by the client and unique within the spec.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SelectionRef".
 */
export type SelectionRef = string;
/**
 * True when the item is left out of the solve as if it were deleted, and kept in the setup with the Suppressed mark (SPEC 8.2, 9.2; M21.9, ADR-312): the solver input, the pre-run checks and the run's results leave it out. Absent or false: the item is solved, as every item saved before M21.9.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Suppressed".
 */
export type Suppressed = boolean;
/**
 * One component of a prescribed displacement, along a global axis or an axis of the support's coordinate system: a length quantity (zero holds it, any other value moves the faces by that much), "free" when the component is not prescribed, or null until the user has chosen.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "DisplacementComponent".
 */
export type DisplacementComponent = Quantity | "free" | null;
/**
 * Id of an entry in the spec's coordinateSystems whose axes the item's components are given in (M16.1); absent or null for the global axes.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CoordinateSystemRef".
 */
export type CoordinateSystemRef = ItemId | null;
/**
 * One direction of a cylindrical support: "fixed" holds the faces in it, "free" leaves it to the solution.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CylindricalComponent".
 */
export type CylindricalComponent = "fixed" | "free";
/**
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Support".
 */
export type Support =
  FixedSupport | PrescribedDisplacement | FrictionlessSupport | SymmetrySupport | ElasticSupport | CylindricalSupport;
/**
 * Edge tags from the geometry's topology.json (M2.8). A fixed support or a prescribed displacement may hold edges as well as faces, or instead of them (ADR-105); absent or empty when it holds none.
 */
export type EdgeTags1 = number[];
/**
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Load".
 */
export type Load =
  | PressureLoad
  | ForceLoad
  | RemoteLoad
  | HydrostaticLoad
  | PressureFormulaLoad
  | BearingLoad
  | LineLoad
  | GravityLoad
  | AccelerationLoad
  | CentrifugalLoad
  | TemperatureLoad
  | FixedTemperatureLoad
  | HeatFluxLoad
  | HeatFlowLoad
  | ConvectionLoad
  | RadiationLoad
  | HeatGenerationLoad
  | InsulatedLoad;
/**
 * What a local mesh size applies to: faces, edges or bodies of the geometry, by their topology.json tags, or vertices of the geometry, by where they are (M20.4c, ADR-226; topology.json lists no vertices).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LocalMeshScope".
 */
export type LocalMeshScope = "faces" | "edges" | "bodies" | "vertices";
/**
 * How a local size holds (SPEC 4.2, M20.4c, ADR-226). soft: the size is the largest an element on the entity may have, and curvature and proximity capture may make it finer there. hard: the entity's own mesh has that size and nothing automatic changes it; a finer local size on the same entity still wins. Both grow to the global size away from the entity, and neither is held up by the global minimum.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LocalSizeBehaviour".
 */
export type LocalSizeBehaviour = "soft" | "hard";
/**
 * What sets the curvature angle, the growth and the minimum size together (SPEC 4.1, M20.4c, ADR-226). mechanical: the default. nonlinear: a growth of 1.2, half the curvature angle and half the minimum size. custom: mechanical's values, with any of minSize, curvatureAngle and growth set by hand.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshPreset".
 */
export type MeshPreset = "mechanical" | "nonlinear" | "custom";
/**
 * The volume mesher (SPEC 4.2, an L3 setting). automatic: Delaunay on one thread, so the same settings give the same mesh. delaunay: the same. frontal: Gmsh's frontal mesher, on one thread. hxt: Gmsh's HXT, on one thread; its mesh may differ between two runs of the same settings.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshAlgorithm".
 */
export type MeshAlgorithm = "automatic" | "delaunay" | "frontal" | "hxt";
/**
 * sphere: a ball around centre of radius. box: a box along the global axes around centre, extents long in x, y and z.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRegionShape".
 */
export type MeshRegionShape = "sphere" | "box";
/**
 * How the bodies of a mesh are meshed (SPEC 4.1, 4.10; M20.8a, ADR-234). automatic: every body that a built sweep method can mesh gets 20-node hexahedra, swept along an axis or turned about one, and every other body gets tetrahedra, with the reason per body in the mesh's summary; one-to-one, stacked and revolved sweeps are built (M20.8b, ADR-289), and since M20.8c (ADR-309) a body with no sweep direction that plane cuts leave in sweepable blocks is meshed in those blocks, unless the mesh's blocks setting is false. tetrahedra: every body gets tetrahedra, as every mesh did before M20.8a. Hexahedra are quadratic only: with linear elements every body gets tetrahedra, with that reason (ADR-210 reading 1).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshMethod".
 */
export type MeshMethod = "automatic" | "tetrahedra";
/**
 * The mesh method chosen for some bodies (SPEC 4.2, 4.10's per-body override; M20.8a). tetrahedra keeps them out of the sweep; swept asks for swept hexahedra whatever the mesh's method, and a body that cannot be swept gets tetrahedra with the reason, as a warning. A body named by two items takes the later one.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BodyMethod".
 */
export type BodyMethod = "tetrahedra" | "swept";
/**
 * The integration scheme of 20-node hexahedra in the solver input (SPEC 4.2, L3; M20.8a): reduced writes C3D20R, the default (SPEC 5); full writes C3D20. Tetrahedra are not changed by it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HexIntegration".
 */
export type HexIntegration = "reduced" | "full";
/**
 * Automatic repair of a mesh (SPEC 4.2, 4.11; M20.9b): automatic, the default, repairs the linear tetrahedra at or below the repair's target before the quadratic step and keeps a repair only when the finished mesh is never worse by the quality gate; off delivers the mesh as the mesher made it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairMode".
 */
export type MeshRepairMode = "automatic" | "off";
/**
 * CalculiX's equation solver for a run (ADR-063). pastix, the default but for a modal analysis, which uses spooles (ADR-072), and spooles are direct solvers, verified to the 0.1 percent checks. iterative_cholesky and iterative_scaling need far less memory but stop at CalculiX 2.21's fixed relative residual of 1e-4, which left verification results up to about 0.5 percent off.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Solver".
 */
export type Solver = "pastix" | "spooles" | "iterative_cholesky" | "iterative_scaling";
/**
 * 1: four-node tetrahedra (CalculiX C3D4), allowed for a steady-state thermal analysis only: a structural run on them is refused before it is queued (SPEC 4.1, 5, 10.5 row 10; M20.13a). 2: ten-node tetrahedra with curved edges on curved faces (C3D10), the default (ADR-028, ADR-045).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ElementOrder".
 */
export type ElementOrder = 1 | 2;
/**
 * The verdict of SPEC 4.3's gate on a mesh: about the mesh, never the design. fail blocks a run; warn allows it, and a run waits for its user to acknowledge the warned rows, which the run records, only when more than 0.2 percent of the mesh's elements are warned (M20.35), or more than 5 percent of one body's (M20.36).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshVerdict".
 */
export type MeshVerdict = "pass" | "warn" | "fail";
/**
 * A row of SPEC 4.3's gate table.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshGateRuleId".
 */
export type MeshGateRuleId =
  | "jacobian_fail"
  | "volume_fail"
  | "duplicate_nodes"
  | "free_nodes"
  | "jacobian_warn"
  | "aspect_warn"
  | "aspect_hard"
  | "min_angle_warn"
  | "max_angle_warn"
  | "shape_factor_warn"
  | "skewness_warn";
/**
 * A quality metric (SPEC 4.3, 4.11): the Jacobian ratio (smallest over largest determinant), the scaled Jacobian, the volume in m3, Ansys's element quality, Gmsh's SICN and gamma, the aspect ratio (longest over shortest edge), the equivolume skewness, the smallest and largest angle in degrees (dihedral for a tetrahedron, face corner for a hexahedron) and Abaqus's tet shape factor.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshMetricName".
 */
export type MeshMetricName =
  | "jacobian"
  | "scaled_jacobian"
  | "volume"
  | "element_quality"
  | "sicn"
  | "gamma"
  | "aspect"
  | "skewness"
  | "min_angle"
  | "max_angle"
  | "shape_factor";
/**
 * What automatic repair came to (M20.9b). off: repair was off. no_tetrahedra: the mesh has no tetrahedra to repair. nothing_to_repair: no element was at or below the target; the mesh is the one made without repair. repaired: every such element was repaired. improved: some were, the rest are left (after says how many). unchanged: no repair step was kept. not_kept: the repair changed the linear mesh, but the finished mesh would have been worse by the quality gate than the one made without repair, which is delivered (without gives its gate).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairOutcome".
 */
export type MeshRepairOutcome =
  "off" | "no_tetrahedra" | "nothing_to_repair" | "repaired" | "improved" | "unchanged" | "not_kept";
/**
 * meshing: the mesh job is queued or running. ready: the mesh and its display file exist. failed: problem says why. cancelled: its owner cancelled it before it was made (M24.36, ADR-404); problem says so, with the time that counts.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshStatus".
 */
export type MeshStatus = "meshing" | "ready" | "failed" | "cancelled";
/**
 * x, y and z components.
 *
 * @minItems 3
 * @maxItems 3
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "XYZ".
 */
export type XYZ = [number, number, number];
/**
 * x, y and z components.
 *
 * @minItems 3
 * @maxItems 3
 */
export type XYZ1 = [number, number, number];
/**
 * x, y and z components.
 *
 * @minItems 3
 * @maxItems 3
 */
export type XYZ2 = [number, number, number];
/**
 * x, y and z components.
 *
 * @minItems 3
 * @maxItems 3
 */
export type XYZ3 = [number, number, number];
/**
 * solving while the solve job is queued or running; succeeded, failed, cancelled (by its owner, M8.2) or stopped (at its stop limit, M8.3) once it ends.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunStatus".
 */
export type RunStatus = "solving" | "succeeded" | "failed" | "cancelled" | "stopped";
/**
 * A file a solve job stores for its run. deck.inp and solver.log can be viewed and downloaded through GET /api/runs/{id}/files/{name}; results.frd and results.dat, the raw solver output, can be downloaded there while they are kept (M8.6, ADR-086).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunFileName".
 */
export type RunFileName =
  ("deck.inp" | "solver.log" | "results.frd" | "results.dat" | "surface.bin" | "fields.bin" | "nodes.bin") | string;
/**
 * open: waiting for the user, who accepts it (the simulation moves to the new preparation) or keeps the simulation where it is (SPEC 3.4 rule 5); accepted; kept; superseded: the simulation moved by another report, so this one no longer applies.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MappingReportStatus".
 */
export type MappingReportStatus = "open" | "accepted" | "kept" | "superseded";

/**
 * The SimulationSpec, the one document that describes a simulation's setup (docs/ARCHITECTURE.md section 4, ADR-006, ADR-026), and the wire shapes of /api/simulations. Physical quantities are stored as the user typed them, { value, unit }, and converted to SI only by the deck generator. A spec may be incomplete (null values, items without faces) so the setup can be saved as it is built; pre-run validation (M1.12) lists what is missing. Each message is a definition under $defs.
 */
export interface Simulation {
  [k: string]: unknown;
}
/**
 * A physical value exactly as the user entered it. unit is a symbol from packages/spec/units.json of the kind the field names; a unit of the wrong kind is refused when the spec is saved.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Quantity".
 */
export interface Quantity {
  value: number;
  unit: string;
}
/**
 * A body of the geometry and the material it is made of. Every body of the geometry appears exactly once.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BodyAssignment".
 */
export interface BodyAssignment {
  /**
   * Body (volume) tag from topology.json.
   */
  tag: number;
  /**
   * Id of an entry in materials; null until one is assigned.
   */
  material: ItemId | null;
  /**
   * The name the user gave the body (M20.10e, ADR-222), shown wherever the body is named instead of its part name from the STEP file. Absent while the body keeps the file's name, and in specs saved before M20.10e.
   */
  name?: string;
  /**
   * The colour the viewer draws the body in on the geometry and the mesh (M20.10e, ADR-222), as #rrggbb. Absent for the viewer's own grey, and in specs saved before M20.10e. Nothing but the viewer reads it.
   */
  colour?: string;
}
/**
 * A candidate bond of the geometry (topology.json bonds, M4.2) and what the user decided about it: its review and, once swapped, which face follows (M20.27). A bond is identified by its two faces.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Bond".
 */
export interface Bond {
  /**
   * The two face tags of a candidate bond, smaller first.
   *
   * @minItems 2
   * @maxItems 2
   */
  faces: [number, number];
  status: BondStatus;
  /**
   * Square metres over which the faces lie within the detection tolerance, as Re-detect found it (M20.13a). Absent for a bond of the preparation's own candidates, whose topology.json holds it.
   */
  area?: number;
  /**
   * Largest distance, in metres, at which a point of one face stands off the other face's body over that area, as Re-detect found it (M20.13a, SPEC 7.1). 0 where the faces touch.
   */
  gap?: number;
  /**
   * Largest depth, in metres, at which a point of one face lies inside the other face's body over that area (a penetration), as Re-detect found it (M20.13a, SPEC 7.1). 0 where the faces do not cross.
   */
  overlap?: number;
  /**
   * The face of the pair whose nodes follow the other face (the slave of SPEC 7.1), as the user chose it with Swap sides (M20.27, ADR-255): one of faces. The deck ties this face's nodes to the other face, whatever the two meshes are. Absent, as in every setup saved before M20.27 and every pair the user has not swapped: the deck picks the face with the finer mesh (ADR-219).
   */
  slave?: number;
}
/**
 * How the bonds of a setup were found (SPEC 7.1, M20.13a, ADR-249): the detection tolerance, a length quantity greater than zero, and the preparation they were found on. redetected: true when the user found them again with Re-detect, so bonds lists exactly the candidates found then, each with its area, gap and overlap; false when they are the preparation's own candidates (topology.json, found at its bondTolerance). Absent in a setup whose bonds follow its preparation; a run's frozen spec always has it (runs made before M20.13a excepted). The deck ties a slave node within the tolerance of its master face, never less than a tenth of the master element's edge.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BondDetection".
 */
export interface BondDetection {
  tolerance: Quantity;
  preparationId: string;
  redetected: boolean;
}
/**
 * How the nodes of one bond were tied in a run (SPEC 7.1, M20.13a): the bond's faces, the slave face whose nodes follow the other, its node count, the nodes tied, those held in every direction by supports (or at a fixed temperature, for a thermal run) with nothing left to tie, those left untied because another bond ties them already where three bodies meet, and the unmatched ones: farther from the master face than the detection tolerance (CalculiX's WarnNodeMissMasterIntersect), shown as a Warning.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BondNodes".
 */
export interface BondNodes {
  /**
   * @minItems 2
   * @maxItems 2
   */
  faces: [number, number];
  slave: number;
  nodes: number;
  tied: number;
  held: number;
  shared: number;
  unmatched: number;
  /**
   * The face of the bond whose mesh is finer on the run's mesh by the finer-side rule's margin (its mean element face under three quarters of the other's, ADR-219), given only when the setup chose the bond's slave (Bond.slave, M20.27, ADR-255) and the two meshes differ by that margin: where it is not the slave, the coarser face followed by the user's choice, which the bonds panel and the report say. Absent for a bond left to the rule, for one whose two faces are meshed alike (the rule then names a face by its area or tag, and either side is as accurate), and for runs solved before M20.27.
   */
  finer?: number;
}
/**
 * Body of POST /api/simulations/{id}/bonds/detect (SPEC 7.1 Re-detect, M20.13a): the detection tolerance, a length quantity greater than zero and under 1 % of the model's size. Answered with the prepare job that finds the bonds on the simulation's preparation (JobStatusResponse, 202); PUT /api/simulations/{id}/bonds/detection with its id writes them into the setup.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "DetectBondsRequest".
 */
export interface DetectBondsRequest {
  tolerance: Quantity;
}
/**
 * Body of PUT /api/simulations/{id}/bonds/detection (M20.13a): the succeeded Re-detect job whose bonds become the setup's. The review of a pair found again is kept; a pair found for the first time is detected; a pair no longer found leaves the list. Answered with the SimulationResponse.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ApplyBondDetectionRequest".
 */
export interface ApplyBondDetectionRequest {
  jobId: string;
}
/**
 * A linear elastic isotropic material. The spec holds its own copy of the values, so a run made from it never changes when a library material does.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "IsotropicMaterial".
 */
export interface IsotropicMaterial {
  id: ItemId;
  name: ItemName;
  model: "isotropic_elastic";
  /**
   * Young's modulus, a pressure quantity greater than zero; null until entered.
   */
  youngsModulus: Quantity | null;
  /**
   * Poisson's ratio, dimensionless, between -1 and 0.5 exclusive; null until entered.
   */
  poissonsRatio: number | null;
  /**
   * Mass density, a density quantity greater than zero (M2.3). Needed only by gravity and centrifugal loads; absent or null until entered.
   */
  density?: Quantity | null;
  /**
   * Coefficient of linear thermal expansion, a thermalExpansion quantity (M2.7); zero and negative values are allowed. Needed only by a temperature change and a thermal stress analysis; absent or null until entered.
   */
  thermalExpansion?: Quantity | null;
  /**
   * Thermal conductivity, a thermalConductivity quantity greater than zero (M5.1, ADR-064). Needed only by a steady-state thermal and a thermal stress analysis; absent or null until entered.
   */
  thermalConductivity?: Quantity | null;
  /**
   * Young's modulus against temperature (M5.5, ADR-068), a PropertyTable of pressures; absent or null when it does not vary.
   */
  youngsModulusTable?: PropertyTable | null;
  /**
   * Poisson's ratio against temperature (M5.5, ADR-068), a PropertyTable without unit; absent or null when it does not vary.
   */
  poissonsRatioTable?: PropertyTable | null;
  /**
   * Thermal expansion against temperature (M5.5, ADR-068), an ExpansionTable; absent or null when it does not vary.
   */
  thermalExpansionTable?: ExpansionTable | null;
  /**
   * Thermal conductivity against temperature (M5.5, ADR-068), a PropertyTable of thermal conductivities; absent or null when it does not vary.
   */
  thermalConductivityTable?: PropertyTable | null;
  /**
   * Tensile yield strength, a pressure quantity greater than zero (M3.5, ADR-054). Needed only for the safety factor against yield, which the result shows when every material of the setup has one; absent or null until entered.
   */
  yieldStrength?: Quantity | null;
  /**
   * Ultimate tensile strength, a pressure quantity greater than zero (M21.10, ADR-275). Not written to the deck: it is shown with the material and in the report, and the safety factor tool reads it as its ultimate limit (M21.11, ADR-307). Absent or null until entered.
   */
  tensileStrength?: Quantity | null;
  /**
   * Where the values came from, as text: a library material's citation, or a note the user saved with a custom material (M2.9, ADR-046). Information only; the setup drops it when a value is changed, since the values then no longer match it. Absent when unknown.
   */
  source?: string;
}
/**
 * A material property that varies with temperature (M5.5, ADR-068): rows of a temperature and the value there, in rising temperature, at least two. Between rows the value is interpolated linearly; below the first row and above the last it is the first and last value (as CalculiX does). temperatureUnit is a temperature unit and unit a unit of the property's kind from packages/spec/units.json; unit is absent for Poisson's ratio. Used in place of the material's single value by steady-state thermal and thermal stress analyses, whose temperatures are solved; a linear static analysis uses the single value.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PropertyTable".
 */
export interface PropertyTable {
  temperatureUnit: string;
  unit?: string;
  /**
   * @maxItems 50
   */
  rows: PropertyTableRow[];
}
/**
 * One row of a property table: a temperature and the property's value there, as typed in the table's units; either is null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PropertyTableRow".
 */
export interface PropertyTableRow {
  temperature: number | null;
  value: number | null;
}
/**
 * A thermal expansion coefficient that varies with temperature (M5.5, ADR-068): a PropertyTable of mean (secant) coefficients, each measured from referenceTemperature, as handbooks print them: the thermal strain at T is alpha(T) (T - referenceTemperature), counted from the stress-free temperature. referenceTemperature is a temperature quantity, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ExpansionTable".
 */
export interface ExpansionTable {
  temperatureUnit: string;
  unit: string;
  /**
   * @maxItems 50
   */
  rows: PropertyTableRow[];
  referenceTemperature: OptionalQuantity;
}
/**
 * A document the material library cites.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MaterialReference".
 */
export interface MaterialReference {
  id: string;
  citation: string;
  links: string[];
}
/**
 * packages/spec/library/materials.json, the generic library materials (M2.9, ADR-046). Each material holds its values exactly as its source prints them, and its source names the table they come from; where the source gives an equation, the values are computed from it at the temperatures listed and the source names the equation (ADR-275).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MaterialLibrary".
 */
export interface MaterialLibrary {
  version: 1;
  description: string;
  references: MaterialReference[];
  materials: IsotropicMaterial[];
}
/**
 * Answer to GET /api/materials: the library's materials in library order, and the signed-in user's own materials by name (M2.9, ADR-046). A material is copied into a simulation with a new id; later changes to either side do not reach the other.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MaterialsResponse".
 */
export interface MaterialsResponse {
  library: IsotropicMaterial[];
  custom: IsotropicMaterial[];
}
/**
 * Body of POST /api/materials: a material to keep among the user's own materials, usable in every simulation of theirs. Its id is ignored and a new one given. Young's modulus and Poisson's ratio must be entered; its name must not be one of theirs already.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SaveMaterialRequest".
 */
export interface SaveMaterialRequest {
  material: IsotropicMaterial;
}
/**
 * Answer to POST /api/materials (HTTP 201): the saved material with its new id.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MaterialResponse".
 */
export interface MaterialResponse {
  material: IsotropicMaterial;
}
/**
 * A stress classification line (SCL) of the linearisation tool (SPEC 11.4; M21.1, ADR-286): a straight line through a wall from start (on the inner surface, x = 0 of the line's local frame) to end (on the outer surface), sampled at an odd number of evenly spaced points from the run's nodal-averaged stresses. Post-processing only: a run's frozen spec leaves the lines out and a change to them changes no setup that is solved. The categories and the two strengths are the user's own; the tool computes ratios of the linearised stresses to the reference limits they give and never a verdict.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ClassificationLine".
 */
export interface ClassificationLine {
  id: ItemId;
  name: ItemName;
  start: AxisPoint;
  end: AxisPoint1;
  /**
   * How many evenly spaced points the line is sampled at, both ends included: an odd number, so one lies at the middle (47 unless changed). An even number is refused by the setup's checks.
   */
  samples: number;
  method: LinearisationMethod;
  /**
   * The coordinate system whose z axis the hoop direction goes round (y, hoop, is the system's cylindrical hoop direction at the line's middle made square to the line; z, meridional, is x × y); null for the automatic frame (ADR-286).
   */
  coordinateSystem: ItemId | null;
  /**
   * The user's category of the membrane stress: Pm (general primary membrane) or PL (local primary membrane); null while not classified.
   */
  membrane: "Pm" | "PL" | null;
  /**
   * The user's category of the bending stress: Pb (primary bending) or Q (the bending holds secondary stress, so membrane plus bending is read as PL + Pb + Q); null while not classified.
   */
  bending: "Pb" | "Q" | null;
  /**
   * The user's category of the peak stress: F, or null while not classified. F has no reference limit in the tool.
   */
  peak: "F" | null;
  /**
   * A Quantity, or null until the user has entered it.
   */
  allowable: Quantity | null;
  /**
   * A Quantity, or null until the user has entered it.
   */
  yieldStrength: Quantity | null;
}
/**
 * Where the line starts, on the inner surface: x = 0 of its frame.
 */
export interface AxisPoint {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * Where the line ends, on the outer surface: x = t.
 */
export interface AxisPoint1 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * A named set of bodies, faces or edges of the simulation's preparation (SPEC 3.3, M20.10d, ADR-231), or of elements of one of its meshes (SPEC 4.4, M20.9c, ADR-245). origin: manual when the user made it, imported when it came from an NS_ name in the CAD file (SPEC 3.1). Items scoped by it (their selection) hold its tags, which the API writes again from it whenever the setup is saved; the deck reads the items' own tags, never the selection.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SavedSelection".
 */
export interface SavedSelection {
  id: ItemId;
  name: ItemName;
  entity: SelectionEntity;
  tags: number[];
  origin: "manual" | "imported";
  /**
   * For a selection of elements: the mesh whose elements, by their index in its mesh.bin, the tags are (M20.9c, ADR-245). Absent for bodies, faces and edges. Once the simulation's meshes no longer include it, the selection still names its elements but shows none.
   */
  mesh?: string;
}
/**
 * All displacement components of the nodes of its faces and edges held at zero. An edge holds the nodes along it (a line support, ADR-105).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "FixedSupport".
 */
export interface FixedSupport {
  id: ItemId;
  type: "fixed";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  edges?: EdgeTags;
}
/**
 * The nodes of its faces and edges moved by a given displacement in the x, y and z directions of the global axes, or of its coordinateSystem (M16.1); a free component is left to the solution. At least one component must have a value before a run. An edge moves the nodes along it (a line support, ADR-105).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PrescribedDisplacement".
 */
export interface PrescribedDisplacement {
  id: ItemId;
  type: "displacement";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  edges?: EdgeTags;
  x: DisplacementComponent;
  y: DisplacementComponent;
  z: DisplacementComponent;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * Each face held against moving along its own normal and free to slide in its plane, in both directions (it does not lift off). The support for symmetry planes. Flat faces only (DECISIONS.md, gate scope).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "FrictionlessSupport".
 */
export interface FrictionlessSupport {
  id: ItemId;
  type: "frictionless";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
}
/**
 * A plane of symmetry of the model (SPEC 8.1's symmetry region; M21.9, ADR-312): each flat face held against moving along its own normal and free in its plane, written to the solver exactly as a frictionless support. Flat faces only. Antisymmetry is not offered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SymmetrySupport".
 */
export interface SymmetrySupport {
  id: ItemId;
  type: "symmetry";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
}
/**
 * The faces rest on an elastic foundation (M2.6): at every point the foundation pushes back along the face's normal with a pressure equal to the stiffness times the displacement along the normal, in both directions (it does not lift off). It does not resist sliding along the faces. Written as grounded springs along the normal at each node, each with the stiffness times the node's share of the face area.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ElasticSupport".
 */
export interface ElasticSupport {
  id: ItemId;
  type: "elastic";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  /**
   * A Quantity, or null until the user has entered it.
   */
  stiffness: Quantity | null;
}
/**
 * Cylindrical faces held in the radial, tangential and axial directions of each face's own cylinder, each fixed or free (SPEC 8.1; M21.2, ADR-291); a new one holds the radial direction only. At every node of a face the radial direction points away from the cylinder's axis, the axial one along it, and the tangential one round it. The deck generator finds each face's axis from the mesh, the cylinder the solver sees, and refuses a face whose nodes do not lie on one. At least one direction must be fixed before a run.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CylindricalSupport".
 */
export interface CylindricalSupport {
  id: ItemId;
  type: "cylindrical";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  radial: CylindricalComponent;
  tangential: CylindricalComponent;
  axial: CylindricalComponent;
}
/**
 * A uniform pressure normal to each face. A positive magnitude pushes on the face towards the body (along the inward normal), as a fluid does; a negative one pulls (suction).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PressureLoad".
 */
export interface PressureLoad {
  id: ItemId;
  type: "pressure";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  /**
   * A pressure quantity; null until entered.
   */
  magnitude: Quantity | null;
}
/**
 * A total force in the x, y and z directions of the global axes, or of its coordinateSystem (M16.1), on faces, on edges or on vertices (SPEC 9.1; edges and vertices M21.9, ADR-312); each component a force quantity, null until entered. On faces it is spread over them in proportion to area, as a uniform traction, and on edges in proportion to length, as a uniform force per length, both as consistent nodal loads in the deck; on vertices it is shared equally between them, each share on the mesh node at the vertex. A force acts on one kind of entity: faces, edges or vertices, the other two empty or absent. On edges or vertices it is a load on a line or at a point of a solid, where the stress is not meaningful.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ForceLoad".
 */
export interface ForceLoad {
  id: ItemId;
  type: "force";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  edges?: EdgeTags1;
  /**
   * Where each vertex is, in global coordinates, when the force acts on vertices (M21.9, ADR-312), as a local mesh size on vertices names them (a vertex of the geometry within a millionth of the model's size of the point; topology.json lists no vertices); absent or empty otherwise.
   */
  points?: AxisPoint2[];
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * A point in global coordinates; each coordinate a length quantity, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "AxisPoint".
 */
export interface AxisPoint2 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * The acceleration of gravity in the x, y and z directions of the global axes, or of its coordinateSystem (M16.1), acting on every body through its material's density: the weight points along it (z = -1 g for gravity downwards along z). Each component is an acceleration quantity, null until entered. Several gravity loads add up.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "GravityLoad".
 */
export interface GravityLoad {
  id: ItemId;
  type: "gravity";
  name: ItemName;
  suppressed?: Suppressed;
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * The acceleration of the frame the bodies are in, in the x, y and z directions of the global axes, or of its coordinateSystem (SPEC 9.1's acceleration; M21.9, ADR-312): every body is loaded by its inertia, a body force of its density times the acceleration in the opposite direction, so an acceleration of +1 g along y loads the bodies as gravity of 1 g along -y does. Each component is an acceleration quantity, null until entered. It adds to the gravity loads.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "AccelerationLoad".
 */
export interface AccelerationLoad {
  id: ItemId;
  type: "acceleration";
  name: ItemName;
  suppressed?: Suppressed;
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * A value given by a formula in the position x, y, z (M21.14, ADR-293), as the user typed it: the expression, the length unit x, y and z are in, and the unit of the value it gives, a symbol from packages/spec/units.json of the kind the field that holds the formula names. The expression is evaluated at the undeformed position of each node, in global axes, with the grammar of packages/spec/src/formula.ts and worker/clearfea_worker/deck/formula.py (numbers, x, y, z, pi, + - * / and ^ or ** for a power, parentheses, and the functions sqrt, abs, exp, ln, log10, sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, min and max; angles in radians; names in either case); empty until entered. Every value it takes on the way must be a finite number.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Formula".
 */
export interface Formula {
  expression: string;
  lengthUnit: string;
  unit: string;
}
/**
 * The temperatures the static step of a thermal stress analysis takes in place of its thermal step's (M21.14, ADR-293): a formula T(x, y, z) whose unit is an absolute temperature unit (with its offset: 20 °C is 293.15 K), evaluated at every node. The thermal strain is the thermal expansion times this temperature minus the stress-free one, and a property given against temperature is read at it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "TemperatureField".
 */
export interface TemperatureField {
  type: "formula";
  formula: Formula;
}
/**
 * A uniform temperature change of every body from the stress-free state (M2.7): each material expands by its thermal expansion coefficient times the change, and the supports resist it. change is a temperatureDifference quantity, null until entered; a fall is negative. One per setup.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "TemperatureLoad".
 */
export interface TemperatureLoad {
  id: ItemId;
  type: "temperature";
  name: ItemName;
  suppressed?: Suppressed;
  change: OptionalQuantity;
}
/**
 * The faces held at one temperature in a steady-state thermal analysis (M5.1, ADR-064). temperature is an absolute temperature quantity (with its offset: 20 °C is 293.15 K), null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "FixedTemperatureLoad".
 */
export interface FixedTemperatureLoad {
  id: ItemId;
  type: "fixed_temperature";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  temperature: OptionalQuantity;
}
/**
 * A uniform heat flux through faces in a steady-state thermal analysis (M5.2). flux is a heatFlux quantity, positive into the body and negative out of it, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HeatFluxLoad".
 */
export interface HeatFluxLoad {
  id: ItemId;
  type: "heat_flux";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  flux: OptionalQuantity;
}
/**
 * A total heat flow through faces in a steady-state thermal analysis (SPEC 8.1; M21.9, ADR-312), spread over them as a uniform heat flux: the flow over the faces' area. flow is a heatFlow quantity, positive into the body and negative out of it, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HeatFlowLoad".
 */
export interface HeatFlowLoad {
  id: ItemId;
  type: "heat_flow";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  flow: OptionalQuantity;
}
/**
 * Convection from faces to a surrounding fluid in a steady-state thermal analysis (M5.2): the heat leaving a face is coefficient x (surface temperature - ambientTemperature). coefficient is a heatTransferCoefficient quantity greater than zero; ambientTemperature an absolute temperature quantity above 0 K; each null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ConvectionLoad".
 */
export interface ConvectionLoad {
  id: ItemId;
  type: "convection";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  coefficient: OptionalQuantity;
  ambientTemperature: OptionalQuantity;
}
/**
 * Radiation from faces to surroundings at one temperature in a steady-state thermal analysis (M5.2): the heat leaving a face is emissivity x Stefan-Boltzmann constant x (surface temperature^4 - ambientTemperature^4), every face seeing only the surroundings. emissivity is dimensionless, above 0 and at most 1; ambientTemperature an absolute temperature quantity above 0 K; each null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RadiationLoad".
 */
export interface RadiationLoad {
  id: ItemId;
  type: "radiation";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  emissivity: number | null;
  ambientTemperature: OptionalQuantity;
}
/**
 * Heat produced uniformly inside bodies in a steady-state thermal analysis (M5.2). bodies are body tags of the geometry, empty until picked; power is a heatGeneration quantity (per unit of volume), negative for heat absorbed, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HeatGenerationLoad".
 */
export interface HeatGenerationLoad {
  id: ItemId;
  type: "heat_generation";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  bodies: number[];
  power: OptionalQuantity;
}
/**
 * Faces through which no heat flows (SPEC 8.1's perfectly insulated; M21.9, ADR-312). A face with no thermal condition is insulated already, so the item writes nothing to the solver: it records that the faces are meant to be insulated, and the solver input is refused while another thermal condition acts on one of them.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "InsulatedLoad".
 */
export interface InsulatedLoad {
  id: ItemId;
  type: "insulated";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
}
/**
 * A direction in global axes, dimensionless and of any length other than zero; each component null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "AxisDirection".
 */
export interface AxisDirection {
  x: number | null;
  y: number | null;
  z: number | null;
}
/**
 * A local Cartesian coordinate system (M16.1, ADR-116, ADR-138) whose axes the components of a force, a remote load, gravity or a prescribed displacement can be given in. Its x axis points along xDirection; its y axis is the part of xyDirection at right angles to x; its z axis is x × y, so the system is right-handed. Both directions are dimensionless, of any length other than zero, in global axes, and must not be parallel. origin is a point in global coordinates; it does not change a direction, and the result components of a later task are measured about it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CoordinateSystem".
 */
export interface CoordinateSystem {
  id: ItemId;
  type: "cartesian";
  name: ItemName;
  origin: AxisPoint3;
  xDirection: AxisDirection1;
  xyDirection: AxisDirection2;
}
/**
 * A point in global coordinates; each coordinate a length quantity, null until entered.
 */
export interface AxisPoint3 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * The direction of the system's x axis.
 */
export interface AxisDirection1 {
  x: number | null;
  y: number | null;
  z: number | null;
}
/**
 * A direction in the system's x-y plane, not along x; the y axis is its part at right angles to x.
 */
export interface AxisDirection2 {
  x: number | null;
  y: number | null;
  z: number | null;
}
/**
 * Every body spinning steadily about an axis: a body force density times angular velocity squared times the distance from the axis, pointing away from it. The sense of rotation does not matter. One per setup.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CentrifugalLoad".
 */
export interface CentrifugalLoad {
  id: ItemId;
  type: "centrifugal";
  name: ItemName;
  suppressed?: Suppressed;
  /**
   * A Quantity, or null until the user has entered it.
   */
  angularVelocity: Quantity | null;
  axisPoint: AxisPoint4;
  axisDirection: AxisDirection3;
}
/**
 * A point in global coordinates; each coordinate a length quantity, null until entered.
 */
export interface AxisPoint4 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * The direction of the axis of rotation.
 */
export interface AxisDirection3 {
  x: number | null;
  y: number | null;
  z: number | null;
}
/**
 * Components along the global x, y and z axes; each a quantity, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "Components".
 */
export interface Components {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * A force and a moment acting at a reference point, carried to the faces as the statically equivalent linear traction (a deformable, distributing connection; consistent nodal loads in the deck). The force acting at the point also turns the faces about it. Force components are force quantities, moment components moment quantities, in global axes, or in the axes of its coordinateSystem (M16.1), and right-handed; each null until entered. The reference point is in global coordinates either way.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RemoteLoad".
 */
export interface RemoteLoad {
  id: ItemId;
  type: "remote";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  point: AxisPoint5;
  force: Components1;
  moment: Components2;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * A point in global coordinates; each coordinate a length quantity, null until entered.
 */
export interface AxisPoint5 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * The force at the reference point.
 */
export interface Components1 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * The moment at the reference point.
 */
export interface Components2 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * The pressure of a still fluid on the faces: p = density × (gravity · (x − s)) at a point x at or below the free surface through s, zero above it. The fluid is on the outside of each face, so the pressure pushes on the face towards the body. Consistent nodal loads in the deck. Each value null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HydrostaticLoad".
 */
export interface HydrostaticLoad {
  id: ItemId;
  type: "hydrostatic";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  /**
   * A Quantity, or null until the user has entered it.
   */
  fluidDensity: Quantity | null;
  gravity: Components3;
  freeSurface: AxisPoint6;
}
/**
 * The acceleration of gravity acting on the fluid, acceleration quantities in global axes (z = -1 g for gravity downwards along z). Depth is measured along it; it is not applied to the bodies (add a gravity load for their weight).
 */
export interface Components3 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * A point in global coordinates; each coordinate a length quantity, null until entered.
 */
export interface AxisPoint6 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * A force on cylindrical faces carried as a bearing's pressure (SPEC 9.1; M21.3, ADR-296): a pressure p0 cos θ normal to the faces on the half of them the force pushes on and none on the other half, where θ is the angle round the faces' axis from the force's direction and p0 makes the pressure add up to the force. The axis is found from the mesh as a cylindrical support's is (ADR-291), so the faces must lie on one cylinder; on a bore the pressure pushes away from the axis, on a shaft towards it. The force must be at right angles to the axis: a bearing load carries no axial force. Each component is a force quantity in the x, y and z directions of the global axes, or of its coordinateSystem, null until entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BearingLoad".
 */
export interface BearingLoad {
  id: ItemId;
  type: "bearing";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * A force per unit length along edges (SPEC 9.1's line pressure; M21.3, ADR-296), the same at every point of them, in the x, y and z directions of the global axes or of its coordinateSystem; each component a forcePerLength quantity, null until entered. Consistent nodal loads along the edges' mesh segments, which add up to the force per length times the edges' length. edges are edge tags of the geometry, empty until picked.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LineLoad".
 */
export interface LineLoad {
  id: ItemId;
  type: "line";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  edges: number[];
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
  coordinateSystem?: CoordinateSystemRef;
}
/**
 * A pressure normal to each face that varies with the position (SPEC 9.1's spatially varying pressure; M21.3, ADR-296): a formula p(x, y, z) whose unit is a pressure unit, evaluated on the undeformed faces in global axes. A positive value pushes on the face towards the body, a negative one pulls, as a uniform pressure does. Consistent nodal loads in the deck; where the formula changes sign inside an element face, the face is split so that the change is followed closely, as a hydrostatic pressure's free surface is.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PressureFormulaLoad".
 */
export interface PressureFormulaLoad {
  id: ItemId;
  type: "pressure_formula";
  name: ItemName;
  suppressed?: Suppressed;
  selection?: SelectionRef;
  faces: FaceTags;
  formula: Formula;
}
/**
 * A smaller element size on some faces, edges, bodies or vertices (M2.8, ADR-045; vertices M20.4c). The mesh grows from it to the global size away from them.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LocalMeshSize".
 */
export interface LocalMeshSize {
  id: ItemId;
  name: ItemName;
  selection?: SelectionRef;
  scope: LocalMeshScope;
  /**
   * Face, edge or body tags, as scope says; empty until picked, and always empty for vertices.
   */
  tags: number[];
  /**
   * For scope vertices: where each vertex is, in global coordinates (a vertex of the geometry within a millionth of the model's size of it). Absent for the other scopes.
   */
  points?: AxisPoint2[];
  /**
   * Element size on them, a length quantity greater than zero and no larger than the global size; null until entered.
   */
  size: Quantity | null;
  /**
   * Soft or hard (M20.4c). Absent in specs saved before M20.4c, which means soft.
   */
  behaviour?: "soft" | "hard";
}
/**
 * The sizing set of SPEC 4.1 and 4.2 (M20.4c, ADR-226). Absent in specs saved before M20.4c, which keep the sizing they had: the global size as a custom maximum, no curvature or proximity capture, and the growth the mesher had then. With it, the global maximum is the mesh's size when one is entered (a custom maximum) and otherwise follows fineness, as the engine maps it: a fraction of the model's diagonal, 6.6 percent at 1, 3.1 percent at 5 and 1.2 percent at 10, evenly on a log scale.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshSizing".
 */
export interface MeshSizing {
  preset: MeshPreset;
  /**
   * 1 (very coarse) to 10 (very fine), 5 by default; step n is the engine's fineness of 10 n percent. It also scales the automatic curvature angle and the minimum size, unless the mesh's size is entered.
   */
  fineness: number;
  /**
   * A Quantity, or null until the user has entered it.
   */
  minSize?: Quantity | null;
  /**
   * Curvature capture; absent means on.
   */
  curvature?: boolean;
  /**
   * Degrees of arc an element may span on a curved face or edge, 3 to 90, for the custom preset only; absent or null for the automatic angle (36 degrees for quadratic elements and 18 for linear at fineness 5, finer with fineness; half that in the nonlinear preset).
   */
  curvatureAngle?: number | null;
  /**
   * The largest ratio between the sizes of neighbouring elements, 1.05 to 3, for the custom preset only; absent or null for the preset's (1.5 mechanical, 1.2 nonlinear). Local sizes grow to the global size at the same ratio.
   */
  growth?: number | null;
  /**
   * Proximity capture: elements across every narrow gap between faces of the same body; absent means on.
   */
  proximity?: boolean;
  /**
   * Elements across a narrow gap when proximity is on, 1 to 10; absent means 1. A gap is narrow when it is less than this many global maximum sizes across.
   */
  cellsAcross?: number;
  /**
   * Absent means automatic.
   */
  algorithm?: "automatic" | "delaunay" | "frontal" | "hxt";
}
/**
 * A fixed number of elements along each of some edges (SPEC 4.2, M20.4c). The mesh around grows from the edge's element length to the global size.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "EdgeDivisions".
 */
export interface EdgeDivisions {
  id: ItemId;
  name: ItemName;
  /**
   * Edge tags; empty until picked.
   */
  tags: number[];
  /**
   * Elements along each edge, 1 to 1000; null until entered.
   */
  count: number | null;
}
/**
 * A region of influence (SPEC 4.2, M20.4c): elements of size or smaller inside it, growing to the global size outside it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRegion".
 */
export interface MeshRegion {
  id: ItemId;
  name: ItemName;
  shape: MeshRegionShape;
  centre: AxisPoint2;
  /**
   * A Quantity, or null until the user has entered it.
   */
  radius?: Quantity | null;
  extents?: AxisPoint7;
  /**
   * A Quantity, or null until the user has entered it.
   */
  size: Quantity | null;
}
/**
 * A point in global coordinates; each coordinate a length quantity, null until entered.
 */
export interface AxisPoint7 {
  x: OptionalQuantity;
  y: OptionalQuantity;
  z: OptionalQuantity;
}
/**
 * Elements across the gap between two faces of a body (SPEC 4.2, M20.4c). Proximity capture of the sizing set does the same for every narrow gap.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "GapRefinement".
 */
export interface GapRefinement {
  id: ItemId;
  name: ItemName;
  /**
   * The two faces across the gap; fewer until picked.
   *
   * @maxItems 2
   */
  faces: [] | [number] | [number, number];
  /**
   * Elements across the gap, 1 to 10.
   */
  cellsAcross: number;
}
/**
 * A mesh method for some bodies, and for a sweep of one body its source and target end faces (SPEC 4.2; M20.8a). Source and target are found by the sweep analysis unless picked here: a picked face must be one of the two end faces the analysis found, and picking one end makes the other the target; otherwise the body gets tetrahedra with the reason.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BodyMeshMethod".
 */
export interface BodyMeshMethod {
  id: ItemId;
  name: ItemName;
  /**
   * Body tags; empty until picked.
   */
  tags: number[];
  method: BodyMethod;
  /**
   * The face the sweep starts from, for method swept on one body; absent or null for the analysis's own.
   */
  source?: number | null;
  /**
   * The face the sweep ends on, for method swept on one body; absent or null for the analysis's own.
   */
  target?: number | null;
}
/**
 * The repair setting of a mesh (SPEC 4.2, M20.9b): its mode, and the contract's target at L3. An element is a target of the repair when its straight-sided SICN is at or below targetSicn (0.01, the default, is the near-flat element that fails once it is curved; a target may be stricter, never looser) or, with targetEdgeRatio, its longest over shortest edge is above it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepair".
 */
export interface MeshRepair {
  mode: MeshRepairMode;
  /**
   * Absent means 0.01.
   */
  targetSicn?: number;
  /**
   * Absent means none: the edge ratio is not a target.
   */
  targetEdgeRatio?: number;
}
/**
 * The settings of one mesh. Since M15.2 (ADR-115) a simulation can have several named meshes; their settings carry the mesh's id and name, which specs saved before have not.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshSettings".
 */
export interface MeshSettings {
  id?: ItemId;
  name?: ItemName;
  /**
   * Global element size, the largest an element may have, a length quantity greater than zero; null until entered. With the sizing set (M20.4c) it is a custom maximum, and null means the maximum that fineness gives.
   */
  size: Quantity | null;
  /**
   * Element order (M2.8). Absent in specs saved before M2.8, which means 2.
   */
  order?: 1 | 2;
  /**
   * Local mesh sizes (M2.8). Absent in specs saved before M2.8, which means none.
   */
  local?: LocalMeshSize[];
  sizing?: MeshSizing1;
  /**
   * Edge divisions (M20.4c). Absent means none.
   */
  divisions?: EdgeDivisions[];
  /**
   * Sphere and box regions of influence (M20.4c). Absent means none.
   */
  regions?: MeshRegion[];
  /**
   * Gap refinement per face pair (M20.4c). Absent means none.
   */
  gaps?: GapRefinement[];
  /**
   * How the bodies are meshed (M20.8a). Absent in specs saved before M20.8a, which means tetrahedra, as those meshes were made.
   */
  method?: "automatic" | "tetrahedra";
  /**
   * The method chosen per body, over the mesh's method (M20.8a). Absent means none.
   */
  bodyMethods?: BodyMeshMethod[];
  /**
   * Elements through the thickness of a swept body, at least (SPEC 4.10, M20.8a): the layers along the sweep are never fewer than this, and the source's element size is never larger than its end face's width over this many, the width being the diameter of the largest circle inside the face, so a thin plate, a uniform thin wall or a ring gets them where the element size alone would give fewer; a thin flange beside a thicker part of the same end face is not refined by it. Edge divisions on a linking edge set the layers exactly. Absent means 2.
   */
  throughThickness?: number;
  /**
   * Whether a body with no sweep direction may be cut into sweepable blocks (SPEC 4.2's Blocks, 4.10; M20.8c, ADR-309): true, the plane cuts the engine finds at straight concave edges leave blocks that are each swept and share their nodes where they meet, the model not being cut; false, such a body gets tetrahedra with that reason. It acts on the bodies the method or a body's own method asks to sweep. Absent means true.
   */
  blocks?: boolean;
  /**
   * The integration scheme of hexahedra (M20.8a). It changes the solver input, not the mesh, so a mesh is not made again for it. Absent means reduced.
   */
  integration?: "reduced" | "full";
  repair?: MeshRepair1;
}
/**
 * The sizing set (M20.4c). Absent in specs saved before it: size is then a custom global maximum and the rest is sized as before M20.4c. With it, size may be null, and fineness gives the maximum.
 */
export interface MeshSizing1 {
  preset: MeshPreset;
  /**
   * 1 (very coarse) to 10 (very fine), 5 by default; step n is the engine's fineness of 10 n percent. It also scales the automatic curvature angle and the minimum size, unless the mesh's size is entered.
   */
  fineness: number;
  /**
   * A Quantity, or null until the user has entered it.
   */
  minSize?: Quantity | null;
  /**
   * Curvature capture; absent means on.
   */
  curvature?: boolean;
  /**
   * Degrees of arc an element may span on a curved face or edge, 3 to 90, for the custom preset only; absent or null for the automatic angle (36 degrees for quadratic elements and 18 for linear at fineness 5, finer with fineness; half that in the nonlinear preset).
   */
  curvatureAngle?: number | null;
  /**
   * The largest ratio between the sizes of neighbouring elements, 1.05 to 3, for the custom preset only; absent or null for the preset's (1.5 mechanical, 1.2 nonlinear). Local sizes grow to the global size at the same ratio.
   */
  growth?: number | null;
  /**
   * Proximity capture: elements across every narrow gap between faces of the same body; absent means on.
   */
  proximity?: boolean;
  /**
   * Elements across a narrow gap when proximity is on, 1 to 10; absent means 1. A gap is narrow when it is less than this many global maximum sizes across.
   */
  cellsAcross?: number;
  /**
   * Absent means automatic.
   */
  algorithm?: "automatic" | "delaunay" | "frontal" | "hxt";
}
/**
 * Automatic repair (M20.9b, SPEC 4.2). Absent means off: a setup saved without it meshes as before M20.9b; a setup gets Automatic, SPEC 4.2's default, where the Mesh tab shows the setting (ADR-236 item 1).
 */
export interface MeshRepair1 {
  mode: MeshRepairMode;
  /**
   * Absent means 0.01.
   */
  targetSicn?: number;
  /**
   * Absent means none: the edge ratio is not a target.
   */
  targetEdgeRatio?: number;
}
/**
 * What a static step writes for the results beside the displacement (SPEC 2.2.1's output requests, 2.3; M21.9, ADR-312): stress (the stress, and the largest at the integration points), strain (the total strain, and the mechanical strain where the step has temperatures), reactions (each support's reaction, and the balance check that compares them with the loads) and errorEstimate (CalculiX's error estimate). Each is true when absent, as in every setup saved before M21.9; false leaves the quantity out of the solver's output and of the run's results. A thermal step always writes the temperature and the heat flux, and a frequency step the mode shapes.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "OutputRequests".
 */
export interface OutputRequests {
  stress?: boolean;
  strain?: boolean;
  reactions?: boolean;
  errorEstimate?: boolean;
}
/**
 * The range a modal analysis keeps natural frequencies in (SPEC 2.2.2's frequency range; M21.9, ADR-312): lower and upper are frequency quantities, lower at least zero and below upper, either null for no bound on that side (a lower bound of zero is none). The solver finds the lowest modes natural frequencies, rigid-body modes included, and keeps those inside the range, the lowest first: a range can give fewer than modes, and none above the highest of the lowest modes, so it is searched whole only when modes reaches past its upper bound (SolveResult.frequencyRangeCovered); a run with none inside fails.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "FrequencyRange".
 */
export interface FrequencyRange {
  lower: OptionalQuantity;
  upper: OptionalQuantity;
}
/**
 * A load case of a linear static analysis (SPEC 9.1; M21.4, ADR-317): the loads it applies, by id. The run solves one static step for each load case, on the same supports, bonds and mesh, with only its loads. A load may be in more than one load case; a suppressed load named here is left out of it, as of the setup.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LoadCase".
 */
export interface LoadCase {
  id: ItemId;
  name: ItemName;
  /**
   * @maxItems 1000
   */
  loads: ItemId[];
}
/**
 * One load case of a combination and the factor its results are multiplied by: any finite number, negative for a load case acting the other way, 0 leaving it out.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LoadCombinationTerm".
 */
export interface LoadCombinationTerm {
  loadCase: ItemId;
  factor: number;
}
/**
 * A load-case combination (SPEC 9.1; M21.4, ADR-317): the sum of the results of its load cases, each times its factor, which the run works out from the load cases' results by superposition, never by another solve. Exact for a linear static analysis, whose results are linear in its loads. Each term names a load case of the setup, each at most once.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LoadCombination".
 */
export interface LoadCombination {
  id: ItemId;
  name: ItemName;
  /**
   * @maxItems 100
   */
  terms: LoadCombinationTerm[];
}
/**
 * Version 1: one linear static analysis of the bodies of one geometry, isotropic materials, fixed supports, prescribed displacements and frictionless supports (M2.2), elastic supports (M2.6), pressures, forces, gravity and a centrifugal load (M2.3), a uniform temperature change (M2.7), or one steady-state thermal analysis with thermal conductivities and fixed temperatures (M5.1), heat fluxes, convection, radiation and heat generation (M5.2), or one thermal stress analysis with its stress-free temperature (M5.4), or one modal analysis with its number of modes (M6.1), material properties against temperature (M5.5), and the mesh settings: a global size, the element order and local sizes (M2.8), the review of the bonds between touching bodies (M4.2), the equation solver (ADR-063), and local Cartesian coordinate systems for the directions of forces, remote loads, gravity and prescribed displacements (M16.1). Item types joining an array do not change version (ADR-026 item 1); version changes whenever the meaning or shape of existing data does; older stored specs are upgraded by code, never reinterpreted.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationSpec".
 */
export interface SimulationSpec {
  version: 1;
  analysis: AnalysisType;
  /**
   * The geometry whose face and body tags the spec uses.
   */
  geometryId: string;
  bodies: BodyAssignment[];
  materials: IsotropicMaterial[];
  supports: Support[];
  loads: Load[];
  mesh: MeshSettings1;
  /**
   * The simulation's named meshes, each with its id and name (M15.2, ADR-115). Absent in specs saved before M15.2, which have one mesh, mesh. When present, mesh is a copy of one of them. A run's frozen spec leaves it out: it keeps the mesh it used, as mesh.
   *
   * @minItems 1
   */
  meshes?: [MeshSettings, ...MeshSettings[]];
  /**
   * The equation solver (ADR-063). Absent means the analysis type's own: spooles for a modal analysis, pastix for every other (M22.28, ADR-410). It is absent in a modal setup whose solver nobody picked, and in specs saved before ADR-063. A run's frozen spec always names it, except for runs made before ADR-063, which were solved with spooles.
   */
  solver?: "pastix" | "spooles" | "iterative_cholesky" | "iterative_scaling";
  outputRequests?: OutputRequests1;
  /**
   * The load cases of a linear static analysis, in the order they are solved and shown (SPEC 9.1; M21.4, ADR-317), at most 10 (the checks before a run). Absent or empty, as in every setup saved before M21.4, the run solves every load together in one step, as before. Read only by a linear static analysis.
   */
  loadCases?: LoadCase[];
  /**
   * The load-case combinations of a linear static analysis, in the order they are shown (SPEC 9.1; M21.4, ADR-317), worked out after the load cases are solved, at most 10 (the checks before a run). Absent or empty for none. Read only with load cases.
   */
  combinations?: LoadCombination[];
  /**
   * Where the static step of a thermal stress analysis takes its temperatures (M21.14, ADR-293): absent or null, from its thermal step, which solves them from the thermal loads, as before; a TemperatureField, from a formula, with no thermal step and no thermal load. Read only by a thermal stress analysis.
   */
  temperatureField?: TemperatureField | null;
  /**
   * The temperature at which the bodies have no thermal strain, an absolute temperature quantity above 0 K (M5.4, ADR-067). Used by a thermal stress analysis, whose thermal strain is the thermal expansion times the solved temperature minus this one; absent or null until entered.
   */
  stressFreeTemperature?: Quantity | null;
  /**
   * How many natural frequencies a modal analysis finds, the lowest first (M6.1, ADR-070); absent or null until entered.
   */
  modes?: number | null;
  /**
   * The range a modal analysis keeps natural frequencies in (M21.9, ADR-312): the lowest modes found, those inside kept; absent or null for none: the lowest frequencies, as before. Read only by a modal analysis.
   */
  frequencyRange?: FrequencyRange | null;
  /**
   * Local coordinate systems (M16.1, ADR-116, ADR-138). Absent in specs saved before M16.1, which means none: every component is in global axes, as before, so the version stays 1.
   */
  coordinateSystems?: CoordinateSystem[];
  /**
   * Every candidate bond of the geometry with the user's review of it (M4.2), in the order of topology.json, or, after Re-detect, the candidates found then (bondDetection). Absent in specs saved before M4.2, where every candidate counts as detected.
   */
  bonds?: Bond[];
  bondDetection?: BondDetection;
  /**
   * The saved selections (SPEC 3.3, 2.1; M20.10d, ADR-231), in the order the tree lists them. Absent in specs saved before M20.10d, which means none.
   */
  selections?: SavedSelection[];
  /**
   * The stress classification lines of the linearisation tool (SPEC 11.4; M21.1, ADR-286), in the order the tool lists them. Absent in specs saved before M21.1, which means none. A run's frozen spec leaves them out: they are read with any run of the simulation, as its saved views are.
   *
   * @maxItems 100
   */
  classificationLines?: ClassificationLine[];
  fingerprints?: SpecFingerprints;
  /**
   * The values the setup kept as typed when it was carried onto a preparation that scales the model (M20.55, ADR-311). Accepting a mapping report across a scale scales the setup's places and sizes on the model with it and keeps these: a prescribed displacement's components, and a formula in x, y and z (key support:<id>:displacement, load:<id>:formula or temperatureField:formula), each with the factor the model has been scaled by since it was typed and its value as it was carried. A run is asked for an acknowledgement while one is still exactly that value; one changed since, or gone, no longer counts. Absent when nothing was kept. A run's frozen spec leaves it out.
   */
  scaledSetup?: {
    /**
     * @maxItems 1000
     */
    kept: {
      key: string;
      /**
       * Every length of the model is this many times what it was when the value was typed.
       */
      factor: number;
      /**
       * The value as it was carried: the support's x, y and z components, or the formula.
       */
      value: {};
    }[];
  };
}
/**
 * The settings of the mesh a run of this setup uses: the chosen one of meshes, with its id, when the simulation has named meshes (M15.2).
 */
export interface MeshSettings1 {
  id?: ItemId;
  name?: ItemName;
  /**
   * Global element size, the largest an element may have, a length quantity greater than zero; null until entered. With the sizing set (M20.4c) it is a custom maximum, and null means the maximum that fineness gives.
   */
  size: Quantity | null;
  /**
   * Element order (M2.8). Absent in specs saved before M2.8, which means 2.
   */
  order?: 1 | 2;
  /**
   * Local mesh sizes (M2.8). Absent in specs saved before M2.8, which means none.
   */
  local?: LocalMeshSize[];
  sizing?: MeshSizing1;
  /**
   * Edge divisions (M20.4c). Absent means none.
   */
  divisions?: EdgeDivisions[];
  /**
   * Sphere and box regions of influence (M20.4c). Absent means none.
   */
  regions?: MeshRegion[];
  /**
   * Gap refinement per face pair (M20.4c). Absent means none.
   */
  gaps?: GapRefinement[];
  /**
   * How the bodies are meshed (M20.8a). Absent in specs saved before M20.8a, which means tetrahedra, as those meshes were made.
   */
  method?: "automatic" | "tetrahedra";
  /**
   * The method chosen per body, over the mesh's method (M20.8a). Absent means none.
   */
  bodyMethods?: BodyMeshMethod[];
  /**
   * Elements through the thickness of a swept body, at least (SPEC 4.10, M20.8a): the layers along the sweep are never fewer than this, and the source's element size is never larger than its end face's width over this many, the width being the diameter of the largest circle inside the face, so a thin plate, a uniform thin wall or a ring gets them where the element size alone would give fewer; a thin flange beside a thicker part of the same end face is not refined by it. Edge divisions on a linking edge set the layers exactly. Absent means 2.
   */
  throughThickness?: number;
  /**
   * Whether a body with no sweep direction may be cut into sweepable blocks (SPEC 4.2's Blocks, 4.10; M20.8c, ADR-309): true, the plane cuts the engine finds at straight concave edges leave blocks that are each swept and share their nodes where they meet, the model not being cut; false, such a body gets tetrahedra with that reason. It acts on the bodies the method or a body's own method asks to sweep. Absent means true.
   */
  blocks?: boolean;
  /**
   * The integration scheme of hexahedra (M20.8a). It changes the solver input, not the mesh, so a mesh is not made again for it. Absent means reduced.
   */
  integration?: "reduced" | "full";
  repair?: MeshRepair1;
}
/**
 * What a static step writes for the results (M21.9, ADR-312); absent means everything, as before.
 */
export interface OutputRequests1 {
  stress?: boolean;
  strain?: boolean;
  reactions?: boolean;
  errorEstimate?: boolean;
}
/**
 * The fingerprint of every body, face and edge the setup names, beside its tag (SPEC 3.4 rule 1; M20.3d, ADR-228), taken from the topology of the simulation's preparation whenever the setup is saved. Absent in specs saved before M20.3d: such a setup's references get their fingerprints from its preparation's topology when they are read, and it opens unchanged. Tags stay the references within a preparation; the fingerprints are what a reference is when the model changes.
 */
export interface SpecFingerprints {
  bodies: EntityFingerprint[];
  faces: EntityFingerprint[];
  edges: EntityFingerprint[];
}
/**
 * A tag the setup names and its fingerprint, as the preparation's topology.json gives it: its centre in metres, its size (volume, area or length) and its type (solid for a body; Gmsh's surface or curve type for a face or an edge).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "EntityFingerprint".
 */
export interface EntityFingerprint {
  tag: number;
  /**
   * @minItems 3
   * @maxItems 3
   */
  centre: [number, number, number];
  size: number;
  type: string;
}
/**
 * The fingerprints of the bodies, faces and edges a setup names, each list in order of tag. An entity whose preparation records no fingerprint (a geometry imported before the engine) is left out; a face of such a geometry is fingerprinted from its centroid, area and Gmsh type.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SpecFingerprints".
 */
export interface SpecFingerprints1 {
  bodies: EntityFingerprint[];
  faces: EntityFingerprint[];
  edges: EntityFingerprint[];
}
/**
 * A simulation as its owner sees it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationView".
 */
export interface SimulationView {
  id: string;
  name: ItemName;
  geometryId: string;
  spec: SimulationSpec;
  createdAt: string;
  updatedAt: string;
  /**
   * The interface mode this simulation opens in, overriding its owner's (InterfaceMode in profile.schema.json; SPEC 0.6, M19.2d, ADR-183): simple or advanced. Null or absent, as for every simulation saved before M19.2d, it follows the owner's. It is the simulation's record, never its SimulationSpec, so a run never freezes it and changing it changes no setup.
   */
  mode?: "simple" | "advanced" | null;
  /**
   * The preparation of its geometry the setup's tags belong to (SPEC 3.8, M20.3d): its topology and display mesh are the ones to draw it on. Null only for a simulation older code made, until the scheduled tick gives it one; absent where a view leaves it out (a visitor's).
   */
  preparationId?: string | null;
}
/**
 * Body of PUT /api/simulations/{id}/mode (M19.2d, ADR-183): the interface mode the simulation opens in, or null to follow its owner's.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationModeChange".
 */
export interface SimulationModeChange {
  mode: "simple" | "advanced" | null;
}
/**
 * Body of POST /api/simulations. The geometry must be ready (its unit confirmed); from then on its unit is locked. Without spec the simulation starts empty, with every body of the geometry listed and no material assigned.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CreateSimulationRequest".
 */
export interface CreateSimulationRequest {
  geometryId: string;
  name: ItemName;
  spec?: SimulationSpec;
  /**
   * The preparation of the geometry to set the simulation up on, whose tags a spec given here names (SPEC 3.8; M20.22, ADR-243): the workbench sends the geometry's current one. Absent, the first preparation, the model as imported, as before.
   */
  preparationId?: string;
}
/**
 * Body of PATCH /api/simulations/{id} (M15.1): a new name for the simulation, as the workbench tree shows it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationChange".
 */
export interface SimulationChange {
  name: ItemName;
}
/**
 * Answer to POST /api/simulations (HTTP 201), GET and PATCH /api/simulations/{id}, PUT /api/simulations/{id}/spec and PUT /api/simulations/{id}/mode.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationResponse".
 */
export interface SimulationResponse {
  simulation: SimulationView;
}
/**
 * Answer to GET /api/simulations[?geometryId=][&projectId=]: the signed-in user's simulations, newest first, those on one geometry or in one project when it is named.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationListResponse".
 */
export interface SimulationListResponse {
  simulations: SimulationView[];
}
/**
 * Parameters of a mesh job (ADR-028, ADR-223). The worker reads the preparation's model (the geometry's STEP file with scaling, or a recipe's model.brep), checks it against the preparation's topology.json, and meshes it through the engine with elements no larger than size, or than the maximum fineness gives when size is null (M20.4c). The keys of the sizing set are left out when not used, so a mesh without them is asked for exactly as before M20.4c.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshParams".
 */
export interface MeshParams {
  /**
   * The geometry whose model.step and topology.json the job reads.
   */
  geometryId: string;
  /**
   * The preparation of the geometry the mesh is made from (M20.4b, ADR-223); left out by an API from before it.
   */
  preparationId?: string;
  /**
   * Where a preparation a recipe made keeps its own files, below its geometry's (M20.3c, ADR-224): the job then reads that preparation's model.brep and topology.json, not the geometry's files. Left out for a geometry's first preparation, whose files are the geometry's own.
   */
  preparationFolder?: string;
  /**
   * Geometry.OCCScaling of the geometry's topology.json; the re-import must use the same.
   */
  scaling: number;
  /**
   * Global element size as the user entered it (a length quantity); the worker converts it to metres. Null only with sizing, for the maximum fineness gives (M20.4c).
   */
  size: Quantity | null;
  order: ElementOrder;
  /**
   * Local sizes (M2.8), each complete: tags or points picked and a size entered.
   */
  local?: LocalSizeParams[];
  sizing?: MeshSizingParams;
  divisions?: EdgeDivisionParams[];
  regions?: MeshRegionParams[];
  gaps?: GapParams[];
  /**
   * automatic when the mesh's method is (M20.8a); left out for tetrahedra, so a mesh without hexahedra is asked for exactly as before M20.8a.
   */
  method?: "automatic";
  bodyMethods?: BodyMethodParams[];
  /**
   * Elements through the thickness of a swept body, at least (M20.8a); present whenever a body may be swept.
   */
  throughThickness?: number;
  /**
   * false when the mesh's Blocks setting is off (M20.8c, ADR-309); left out when it is on, so a mesh with blocks is asked for with the keys of before.
   */
  blocks?: false;
  repair?: MeshRepairParams;
}
/**
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LocalSizeParams".
 */
export interface LocalSizeParams {
  scope: LocalMeshScope;
  /**
   * Never empty when sent by the API, but for vertices, which have none.
   */
  tags: number[];
  /**
   * For vertices only, never empty then (M20.4c).
   */
  points?: LengthPoint[];
  size: Quantity;
  /**
   * Present only for a hard size (M20.4c); absent is soft.
   */
  behaviour?: "hard";
}
/**
 * A point in global coordinates, each coordinate a length quantity as entered.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LengthPoint".
 */
export interface LengthPoint {
  x: Quantity;
  y: Quantity;
  z: Quantity;
}
/**
 * MeshSizing as a mesh is made with it (M20.4c): every setting written out, the defaults included, and minSize, curvatureAngle and growth present only when the custom preset sets them.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshSizingParams".
 */
export interface MeshSizingParams {
  preset: MeshPreset;
  fineness: number;
  minSize?: Quantity;
  curvature: boolean;
  curvatureAngle?: number;
  growth?: number;
  proximity: boolean;
  cellsAcross: number;
  algorithm: MeshAlgorithm;
}
/**
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "EdgeDivisionParams".
 */
export interface EdgeDivisionParams {
  /**
   * Never empty when sent by the API; sorted.
   */
  tags: number[];
  count: number;
}
/**
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRegionParams".
 */
export interface MeshRegionParams {
  shape: MeshRegionShape;
  centre: LengthPoint;
  radius?: Quantity1;
  extents?: LengthPoint1;
  size: Quantity;
}
/**
 * A physical value exactly as the user entered it. unit is a symbol from packages/spec/units.json of the kind the field names; a unit of the wrong kind is refused when the spec is saved.
 */
export interface Quantity1 {
  value: number;
  unit: string;
}
/**
 * A point in global coordinates, each coordinate a length quantity as entered.
 */
export interface LengthPoint1 {
  x: Quantity;
  y: Quantity;
  z: Quantity;
}
/**
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "GapParams".
 */
export interface GapParams {
  /**
   * Two different faces, smaller tag first.
   *
   * @minItems 2
   * @maxItems 2
   */
  faces: [number, number];
  cellsAcross: number;
}
/**
 * A complete BodyMeshMethod as a mesh is made with it (M20.8a): bodies picked, tags sorted; source and target only when picked.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BodyMethodParams".
 */
export interface BodyMethodParams {
  /**
   * @minItems 1
   */
  tags: [number, ...number[]];
  method: BodyMethod;
  source?: number;
  target?: number;
}
/**
 * Automatic repair and its target (M20.9b); left out when repair is off, so a mesh without repair is asked for exactly as before M20.9b.
 */
export interface MeshRepairParams {
  mode: "automatic";
  targetSicn?: number;
  targetEdgeRatio?: number;
}
/**
 * Automatic repair as a mesh is made with it (M20.9b): mode automatic, and the target when it is not the default.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairParams".
 */
export interface MeshRepairParams1 {
  mode: "automatic";
  targetSicn?: number;
  targetEdgeRatio?: number;
}
/**
 * Quality summary of a mesh (M2.8, ADR-045). shape is Gmsh's gamma, the inscribed to circumscribed sphere radius ratio scaled so a regular tetrahedron is 1 and a flat one 0; a hexahedron, which has no gamma, is measured by Gmsh's signed inverse condition number (SICN), 1 for a cube (M20.8a). jacobianMin is the smallest scaled Jacobian of any element, 1 for an undistorted one; curved second-order elements fall below 1.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshQuality".
 */
export interface MeshQuality {
  shapeMin: number;
  shapeMean: number;
  /**
   * Number of elements with shape in [0, 0.1), [0.1, 0.2), ... [0.9, 1].
   *
   * @minItems 10
   * @maxItems 10
   */
  shapeHistogram: [number, number, number, number, number, number, number, number, number, number];
  jacobianMin: number;
  gate?: MeshGate;
  /**
   * Every metric per element shape (SPEC 4.4, 4.11; M20.9a); absent for meshes made before it.
   */
  metrics?: MeshMetric[];
  /**
   * What SPEC 4.11's curving rule did to the quadratic tetrahedra (M20.9a); null for a first-order mesh, which is not curved; absent for meshes made before it.
   */
  curving?: MeshCurving | null;
  /**
   * Each body's elements and method (M20.8a), with the reason a body that asked for hexahedra got tetrahedra; absent for meshes made before M20.8a, which are tetrahedra throughout.
   */
  bodies?: MeshBody[];
  repair?: MeshRepairRecord;
}
/**
 * SPEC 4.3's quality gate (M20.9a, ADR-232); absent for meshes made before it, which were not graded.
 */
export interface MeshGate {
  verdict: MeshVerdict;
  failedElements: number;
  /**
   * Elements on a warn row and on no fail row.
   */
  warnedElements: number;
  rules: MeshGateRule[];
}
/**
 * One row of the gate: what it counts, in words written by the mesh job, and how many elements or nodes it counted.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshGateRule".
 */
export interface MeshGateRule {
  id: MeshGateRuleId;
  level: "fail" | "warn";
  unit: "elements" | "nodes";
  label: string;
  count: number;
}
/**
 * One metric over the elements of one shape: its statistics, a ten-bin histogram over range (the first and last bins take what lies outside it), tail (the 0.1st percentile, or the 99.9th where smaller is better) and the 25 worst elements, each by its index in mesh.bin, with its body.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshMetric".
 */
export interface MeshMetric {
  metric: MeshMetricName;
  shape: "tetrahedron" | "hexahedron";
  count: number;
  min: number;
  max: number;
  mean: number;
  std: number;
  tail: number;
  /**
   * @minItems 2
   * @maxItems 2
   */
  range: [number, number];
  /**
   * @minItems 10
   * @maxItems 10
   */
  histogram: [number, number, number, number, number, number, number, number, number, number];
  /**
   * @maxItems 25
   */
  worst: {
    element: number;
    body: number;
    value: number;
  }[];
}
/**
 * SPEC 4.11's curving rule (M20.9a): quadratic tetrahedra curved onto the model, those given straight edges again, or edges as straight as the move limit allows, because they would fail the gate only when curved, those kept curved because a boundary mid-side node would have moved farther than allowed (0.5 percent of its body's diagonal, the smallest body's where bodies share the node; ADR-283), and the largest move of a boundary node, in m.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshCurving".
 */
export interface MeshCurving {
  curved: number;
  straightened: number;
  overLimit: number;
  largestBoundaryMove: number;
}
/**
 * How one body was meshed (SPEC 4.5, 4.10; M20.8a): its element type and count, and, for a body that asked for hexahedra (the mesh's automatic method or its own swept method) and got tetrahedra, why, in words, with a code for programs. Nothing falls back silently.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshBody".
 */
export interface MeshBody {
  tag: number;
  /**
   * C3D4, C3D10, or C3D20 for the 20-node hexahedron, which the solver input writes as C3D20R or C3D20 by the integration scheme.
   */
  element: "C3D4" | "C3D10" | "C3D20";
  elements: number;
  /**
   * The body's nodes: every node of its elements, those it shares with another body included (M20.50, ADR-292). A run counts the nodes of the bodies of 20-node hexahedra by the solver memory and time they were measured to need (estimator.json's hexahedralNodes). Absent for meshes made before M20.50: a run then counts every node of a mesh with hexahedra as hexahedral.
   */
  nodes?: number;
  /**
   * The body's elements on a warn row of the quality gate and on no fail row (SPEC 4.3; M20.36, ADR-266), counted as MeshGate.warnedElements counts the mesh's. A run waits for the acknowledgement when more than 5 percent of one body's elements are warned, as when more than 0.2 percent of the mesh's are. Absent for meshes made before M20.36.
   */
  warnedElements?: number;
  /**
   * How far the body's meshed volume is from its geometry's: (meshed - geometry) / geometry, the meshed volume being its elements' own, curved edges included (M20.39, ADR-269). A mesh job refuses a mesh with a body more than 0.5 percent off. Absent for meshes made before M20.39.
   */
  volumeError?: number;
  /**
   * Why a body that asked for hexahedra got tetrahedra; absent for a swept body and for a body that asked for none.
   */
  reason?: {
    code: string;
    text: string;
  };
  /**
   * True when tetrahedra were chosen for the body, not a fallback.
   */
  chosen?: true;
  sweep?: MeshBodySweep;
  /**
   * What proximity capture left out on this body so that it stays under the per-body limit of elements (M20.25, ADR-248): narrow_gaps_left_out, the gaps narrower than the minimum size; proximity_off, proximity capture off on the body (thin walls). In words, with a code for programs; absent when proximity capture sized the body as set, and for meshes made before M20.25.
   */
  proximity?: {
    code: "narrow_gaps_left_out" | "proximity_off";
    text: string;
  };
}
/**
 * How a swept body was built (SPEC 4.10; M20.8a, M20.8b): the kind of sweep, its end faces (a one-to-one body's two ends; a stacked body's caps that face against and along its axis; a partial turn's two plane ends; none for a full turn), the layers between them, the quad mesh of its source face or section (the rung of the source ladder that made it, its quads, and its smallest and median corner scaled Jacobian, which must reach 0.35 and 0.85), its volume against the CAD body's (relative), and its quadratic hexahedra given straight edges because they would be invalid curved.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshBodySweep".
 */
export interface MeshBodySweep {
  sourceFaces: number[];
  targetFaces: number[];
  layers: number;
  sourceQuads: number;
  sourceMethod: string;
  sourceJacobianMin: number;
  sourceJacobianMedian: number;
  volumeError: number;
  straightened: number;
  /**
   * The kind of sweep (M20.8b, ADR-289; M20.8c, ADR-309): one_to_one, a source face carried along the axis to the other end; stacked, the body's plane section carried along the axis through its cap levels, with hexahedra where the body is solid; revolve, the section turned about the axis; blocks, the body cut by plane cuts into blocks that are each swept along an axis of their own and share their nodes on the faces between them (the model is not cut). Absent for meshes made before M20.8b, which were one-to-one.
   */
  kind?: "one_to_one" | "stacked" | "revolve" | "blocks";
  /**
   * The angle a revolved sweep turns through, in degrees: 360 for a full turn (M20.8b); absent for the other kinds.
   */
  turn?: number;
  /**
   * Where a stacked or revolved body's section has fewer elements across its narrowest walls than the elements through the thickness asked (M20.8b, ADR-289): the count asked and about how many its section's quad mesh has, the swept mesh being kept. Absent where the count was met, for a one-to-one body, and for meshes made before.
   */
  across?: {
    asked: number;
    got: number;
  };
  blocks?: MeshBodyBlocks;
}
/**
 * The blocks of a body meshed in blocks (M20.8c, ADR-309); layers is then the most of any block, sourceQuads all of theirs together, and the body has no end faces. Absent for the other kinds.
 */
export interface MeshBodyBlocks {
  count: number;
  cuts: number;
  each: MeshBlock[];
}
/**
 * One block of a body meshed in blocks (M20.8c, ADR-309): the axis it is swept along, its layers and the quads of its section.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshBlock".
 */
export interface MeshBlock {
  /**
   * A unit vector along the block's sweep.
   *
   * @minItems 3
   * @maxItems 3
   */
  axis: [number, number, number];
  layers: number;
  sourceQuads: number;
}
/**
 * What automatic repair did (SPEC 4.11's record; M20.9b); absent for meshes made before it.
 */
export interface MeshRepairRecord {
  mode: MeshRepairMode;
  outcome: MeshRepairOutcome;
  target?: MeshRepairTarget;
  tetrahedra?: number;
  before?: number;
  after?: number;
  operators?: MeshRepairOperator[];
  largestNodeMove?: number;
  volumeChangePercent?: number;
  lockedFaces?: number;
  without?: MeshRepairGate;
  notes: string[];
}
/**
 * The repair contract's target as a mesh was repaired to it (M20.9b): an element is a target when its straight-sided SICN is at or below minSicn or, with maxEdgeRatio, its longest over shortest edge is above it (absent: the edge ratio was not a target).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairTarget".
 */
export interface MeshRepairTarget {
  minSicn: number;
  maxEdgeRatio?: number;
}
/**
 * One repair operator of SPEC 4.11, in the order tried: collapse (a short boundary edge), snap (a node onto the opposite edge), peel (a flat element off a face), patch_remesh (a patch re-meshed with its surface frozen), finer_remesh (one re-mesh with a finer size around what is left). elements: the elements it worked on; before and after: the targets among them; steps: the single steps kept; kept: whether its result was kept.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairOperator".
 */
export interface MeshRepairOperator {
  name: "collapse" | "snap" | "peel" | "patch_remesh" | "finer_remesh";
  elements: number;
  before: number;
  after: number;
  steps: number;
  kept: boolean;
}
/**
 * The quality gate's counts of a finished mesh, for the never-worse rule (M20.9b).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairGate".
 */
export interface MeshRepairGate {
  verdict: MeshVerdict;
  failedElements: number;
  warnedElements: number;
}
/**
 * SPEC 4.11's record of automatic repair (M20.9b): what ran, on how many elements, with what result. target: the contract's target; tetrahedra: the linear tetrahedra checked; before and after: those at or below the target before and after the repair; largestNodeMove: the farthest a node moved, in m (at most a fifth of the local element size and 0.5 percent of the body's diagonal); volumeChangePercent: the change of the tetrahedra's volume; lockedFaces: faces between bodies held as they are; without: the gate of the mesh made without repair, when the two were compared; notes: what was not done and why.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshRepairRecord".
 */
export interface MeshRepairRecord1 {
  mode: MeshRepairMode;
  outcome: MeshRepairOutcome;
  target?: MeshRepairTarget;
  tetrahedra?: number;
  before?: number;
  after?: number;
  operators?: MeshRepairOperator[];
  largestNodeMove?: number;
  volumeChangePercent?: number;
  lockedFaces?: number;
  without?: MeshRepairGate;
  notes: string[];
}
/**
 * SPEC 4.3's gate on a mesh (M20.9a): the verdict, the elements that failed or only warned, and every row in the table's order.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshGate".
 */
export interface MeshGate1 {
  verdict: MeshVerdict;
  failedElements: number;
  /**
   * Elements on a warn row and on no fail row.
   */
  warnedElements: number;
  rules: MeshGateRule[];
}
/**
 * How a body was meshed in blocks (SPEC 4.10; M20.8c, ADR-309): how many blocks, the plane cuts that made them, and each block, in the engine's order. The model is not cut: the blocks share their nodes on the faces between them.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshBodyBlocks".
 */
export interface MeshBodyBlocks1 {
  count: number;
  cuts: number;
  each: MeshBlock[];
}
/**
 * Result summary of a succeeded mesh job.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshResult".
 */
export interface MeshResult {
  order: ElementOrder;
  quality: MeshQuality;
  nodes: number;
  /**
   * Elements in the volume mesh: tetrahedra, and 20-node hexahedra on swept bodies (M20.8a).
   */
  elements: number;
  /**
   * Triangles in the mesh display file.
   */
  surfaceTriangles: number;
  /**
   * Edges of the geometry whose mesh segments mesh.bin keeps (version 2, ADR-105), for supports on edges. Absent from meshes made before edge supports.
   */
  edges?: number;
  /**
   * Versions that made the mesh.
   */
  software: {
    gmsh: string;
    occt: string;
  };
}
/**
 * A mesh as its owner sees it.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshView".
 */
export interface MeshView {
  id: string;
  geometryId: string;
  /**
   * The preparation of the geometry it was made from (M20.4b), whose tags its surface carries; null for a mesh made before preparations or whose preparation is gone, read as the model as imported (M20.10b, ADR-233). Absent from a server from before M20.10b.
   */
  preparationId?: string | null;
  /**
   * A Quantity, or null until the user has entered it.
   */
  size: Quantity | null;
  order: ElementOrder;
  /**
   * The local sizes the mesh was made with, as entered (M2.8).
   */
  local: LocalSizeParams[];
  sizing?: MeshSizingParams1;
  /**
   * Absent when none (M20.4c).
   */
  divisions?: EdgeDivisionParams[];
  /**
   * Absent when none (M20.4c).
   */
  regions?: MeshRegionParams[];
  /**
   * Absent when none (M20.4c).
   */
  gaps?: GapParams[];
  status: MeshStatus;
  /**
   * Why meshing failed, in plain language.
   */
  problem: string | null;
  nodeCount: number | null;
  elementCount: number | null;
  /**
   * Null until the mesh is ready, and for meshes made before M2.8.
   */
  quality: MeshQuality | null;
  /**
   * True when mesh.bin keeps the segments along the geometry's edges (ADR-105). A support on edges needs such a mesh; one made before edge supports has none, and the simulation's mesh is then made again.
   */
  edgesKept: boolean;
  createdAt: string;
  /**
   * automatic when the mesh was made with it (M20.8a); absent for a mesh of tetrahedra only.
   */
  method?: "automatic";
  /**
   * Absent when none (M20.8a).
   */
  bodyMethods?: BodyMethodParams[];
  /**
   * Present when a body may have been swept (M20.8a).
   */
  throughThickness?: number;
  /**
   * false when the mesh was made with Blocks off (M20.8c, ADR-309); absent when on, and for a mesh made before, whose bodies of the blocks class got tetrahedra.
   */
  blocks?: false;
  repair?: MeshRepairParams2;
}
/**
 * MeshSizing as a mesh is made with it (M20.4c): every setting written out, the defaults included, and minSize, curvatureAngle and growth present only when the custom preset sets them.
 */
export interface MeshSizingParams1 {
  preset: MeshPreset;
  fineness: number;
  minSize?: Quantity;
  curvature: boolean;
  curvatureAngle?: number;
  growth?: number;
  proximity: boolean;
  cellsAcross: number;
  algorithm: MeshAlgorithm;
}
/**
 * Present when the mesh was made with automatic repair (M20.9b); absent for repair off, and for a mesh made before M20.9b, which had none.
 */
export interface MeshRepairParams2 {
  mode: "automatic";
  targetSicn?: number;
  targetEdgeRatio?: number;
}
/**
 * Answer to POST /api/simulations/{id}/mesh (HTTP 201 for a new mesh, 200 when a mesh with the same settings hash is reused, ADR-047), GET /api/meshes/{id} and POST /api/meshes/{id}/cancel (M24.36).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MeshResponse".
 */
export interface MeshResponse {
  mesh: MeshView;
  /**
   * Present on POST /api/simulations/{id}/mesh: true when an existing mesh of the same geometry, unit and mesh settings was reused, so no mesh job was queued or counted.
   */
  reused?: boolean;
  /**
   * On both POSTs while the mesh job has not finished (M24.36, ADR-404): a JobWait (jobs.schema.json), checked against that schema by the browser, so that the first answer already says whether the mesh waits, is being made or is being cancelled.
   */
  wait?: {};
}
/**
 * Answer to GET /api/simulations/{id}/mesh: the latest mesh made or reused for the mesh a run of the saved setup uses, or null before the first one is requested.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationMeshResponse".
 */
export interface SimulationMeshResponse {
  mesh: MeshView | null;
  /**
   * On GET while the mesh job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112).
   */
  wait?: {};
}
/**
 * Answer to GET /api/simulations/{id}/meshes (M15.2): each named mesh of the saved setup, in its order, with the latest mesh made or reused for it, or null before the first one is requested.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulationMeshesResponse".
 */
export interface SimulationMeshesResponse {
  meshes: {
    /**
     * The named mesh's id in the setup.
     */
    meshId: string;
    mesh: MeshView | null;
    /**
     * While its mesh job has not finished: a JobWait (jobs.schema.json).
     */
    wait?: {};
  }[];
}
/**
 * Body of POST /api/simulations/{id}/mesh (M15.2), which may be empty: the named mesh of the saved setup to make, by its id; without it, the mesh a run uses.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CreateMeshRequest".
 */
export interface CreateMeshRequest {
  meshId?: string;
}
/**
 * Parameters of a solve job (ADR-030): the run's frozen spec and the mesh it is solved on. The worker writes the deck from these two alone.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SolveParams".
 */
export interface SolveParams {
  /**
   * The mesh whose mesh.bin the job reads.
   */
  meshId: string;
  spec: SimulationSpec;
  machine?: SimulatedMachine;
  /**
   * The solver the worker solves the run with again when its own solver crashes (M12.2, ADR-108): SPOOLES for a PaStiX run whose model SPOOLES holds too, since both give the same answers (ADR-048). Absent when there is none, and for jobs queued before M12.2.
   */
  fallbackSolver?: "pastix" | "spooles" | "iterative_cholesky" | "iterative_scaling";
  /**
   * The equation solver's threads, as the run asked for them (CreateRunRequest.threads; M23.4a, ADR-324): the worker gives PaStiX this many and every other solver one (ADR-048). Absent means one, as every job queued before M23.4a ran.
   */
  threads?: number;
}
/**
 * How the worker simulates the run's machine size on one physical machine (M8.5, ADR-082): the solver process is held to `cores` processors and is stopped as out of memory when its resident memory passes memoryLimitBytes, the size's usable memory (the estimator's usableMemoryFraction of it). Jobs queued before M8.5 have none and run unlimited.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SimulatedMachine".
 */
export interface SimulatedMachine {
  /**
   * The machine size's name.
   */
  size: string;
  /**
   * Processors the solver process may run on.
   */
  cores: number;
  /**
   * Resident memory past which the solver is stopped as out of memory.
   */
  memoryLimitBytes: number;
}
/**
 * A nodal result value and where it occurs. SI units; position in metres.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "NodeValue".
 */
export interface NodeValue {
  value: number;
  /**
   * Index of the node in mesh.bin, from 0.
   */
  node: number;
  position: XYZ;
}
/**
 * A stress at one integration point and where it is (M21.7, ADR-303). SI units; position in metres.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PointValue".
 */
export interface PointValue {
  value: number;
  /**
   * Index of the element in mesh.bin, from 0: the deck's element number less one.
   */
  element: number;
  /**
   * CalculiX's number of the integration point in its element, from 1.
   */
  point: number;
  /**
   * The tag of the element's body.
   */
  body: number;
  position: XYZ1;
}
/**
 * The largest stresses at the integration points, where CalculiX computes them, beside its nodal values, which it extrapolates from them and averages over the elements of each node (SPEC 11.1; M21.7, ADR-303). In pascals.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "IntegrationPoints".
 */
export interface IntegrationPoints {
  /**
   * The integration points of the mesh.
   */
  points: number;
  vonMises: PointValue1;
  tresca: PointValue2;
  principal1: PointValue3;
  principal3: PointValue4;
  /**
   * The largest nodal von Mises stress less the largest at the integration points, over the latter: 0.08 is 8 % higher at the nodes.
   */
  difference: number;
  /**
   * True when difference is more than 0.10 either way (SPEC 11.1), the largest von Mises stress at the points is more than round-off (1e-9 of the stiffest material's Young's modulus times the largest strain component) and, since M21.15 (ADR-315), spread is more than 0.05, so that the run warns that the peak needs a finer mesh where it is before it is relied on.
   */
  warned: boolean;
  /**
   * How far the elements round the largest nodal von Mises stress disagree there (M21.15, ADR-315), as a fraction: at each node of the elements that hold the peak node, the von Mises stress of the difference between each element's own stress there, extrapolated from its integration points, and the nodal-averaged stress, over the averaged von Mises stress there or half the peak where that is less; the largest. Near 0 where the elements reproduce the stress, however steeply it changes (bending through a few elements). Absent on runs solved before M21.15, and where a 20-node hexahedron that holds the peak is the only element through a wall the stress changes across (its elements cannot disagree through the wall, the second reading of M21.15); warned is then the 10 % line alone.
   */
  spread?: number;
}
/**
 * Largest von Mises stress.
 */
export interface PointValue1 {
  value: number;
  /**
   * Index of the element in mesh.bin, from 0: the deck's element number less one.
   */
  element: number;
  /**
   * CalculiX's number of the integration point in its element, from 1.
   */
  point: number;
  /**
   * The tag of the element's body.
   */
  body: number;
  position: XYZ1;
}
/**
 * Largest Tresca stress.
 */
export interface PointValue2 {
  value: number;
  /**
   * Index of the element in mesh.bin, from 0: the deck's element number less one.
   */
  element: number;
  /**
   * CalculiX's number of the integration point in its element, from 1.
   */
  point: number;
  /**
   * The tag of the element's body.
   */
  body: number;
  position: XYZ1;
}
/**
 * Largest maximum principal stress σ1.
 */
export interface PointValue3 {
  value: number;
  /**
   * Index of the element in mesh.bin, from 0: the deck's element number less one.
   */
  element: number;
  /**
   * CalculiX's number of the integration point in its element, from 1.
   */
  point: number;
  /**
   * The tag of the element's body.
   */
  body: number;
  position: XYZ1;
}
/**
 * Smallest minimum principal stress σ3.
 */
export interface PointValue4 {
  value: number;
  /**
   * Index of the element in mesh.bin, from 0: the deck's element number less one.
   */
  element: number;
  /**
   * CalculiX's number of the integration point in its element, from 1.
   */
  point: number;
  /**
   * The tag of the element's body.
   */
  body: number;
  position: XYZ1;
}
/**
 * One row of the result summary table (SPEC 11.7; M21.11, ADR-307): a quantity's smallest and largest value over every node of the mesh, each at the first node holding it. SI units; position in metres.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "QuantityExtremes".
 */
export interface QuantityExtremes {
  /**
   * The quantity, named as the result view names it (view.schema.json's ResultQuantity): displacement and its components displacementX to Z, vonMises, tresca, maxShear, principal1 to 3, stressXX to stressZX, strainXX to strainZX, equivalentStrain, mechanicalStrainXX to ZX and thermalStrainXX to ZX (a static step with temperatures), safetyFactor, temperature, heatFlux and heatFluxX to Z. Components are in the global axes. The error estimate (stressError) is left out: its largest is where the stress is small or changes sign (ADR-303); the summary's stressError gives it at the largest von Mises stress.
   */
  quantity: string;
  min: NodeValue;
  max: NodeValue;
}
/**
 * One body's volume (m³), and its mass (kg) and centre of gravity (m) when its material has a density, as CalculiX integrates them over the body's elements on the undeformed mesh (*EL PRINT, TOTALS=ONLY with EVOL and EMAS; SPEC 11.3; M21.11, ADR-307), to seven significant figures.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BodyTotals".
 */
export interface BodyTotals {
  /**
   * The body's tag (topology.json).
   */
  body: number;
  volume: number;
  mass?: number;
  centre?: XYZ;
}
/**
 * Total reaction of one support: the sum over its nodes of the force along the directions it holds, shared with other supports at nodes they also hold (ADR-039), with the loads applied at those nodes taken out (ADR-040, ADR-051); an elastic support's is its springs' force (ADR-043). Forces in newtons, moment in newton metres, point in metres. Runs solved before M3.2 have no moment or point.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SupportReaction".
 */
export interface SupportReaction {
  supportId: ItemId;
  force: XYZ;
  moment?: XYZ2;
  point?: XYZ3;
}
/**
 * Total force (N) of one load as the solver applies it, and its moment about the origin (N·m) (ADR-051). A temperature change applies none.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LoadTotal".
 */
export interface LoadTotal {
  loadId: ItemId;
  force: XYZ;
  moment: XYZ;
}
/**
 * Applied loads against reactions, both about the origin (ADR-051). The imbalance is applied plus reactions; forceRatio is its size over forceScale, the larger of the loads' gross size (the sum of the sizes of their nodal forces, so a load that cancels itself is still measured against its size) and the sum of the reactions' sizes, and momentRatio its moment's size over momentScale, the largest of the applied moment's size, the sum of the reactions' moment sizes about the origin and forceScale times the mesh's bounding-box diagonal. Numbers only; no verdict.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "BalanceCheck".
 */
export interface BalanceCheck {
  appliedForce: XYZ;
  appliedMoment: XYZ;
  reactionForce: XYZ;
  reactionMoment: XYZ;
  forceScale: number;
  momentScale: number;
  forceRatio: number;
  momentRatio: number;
}
/**
 * Net heat flow (W) of one load of a steady-state thermal run into the body, positive in, negative out (M5.3). A fixed temperature's is the heat its faces take in or give out, from the solver's nodal heat flows with the heat other loads apply at its nodes taken out; a heat flux's, a convection's and a radiation's are integrated over their faces as the solver does, the last two at the solved surface temperatures; a heat generation's is its power times the volume of its bodies.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HeatFlow".
 */
export interface HeatFlow {
  loadId: ItemId;
  heat: number;
}
/**
 * Heat in against heat out of a steady-state thermal run (M5.3). heatIn is the sum of the loads' heat flows into the body, heatOut the sum of those out of it (positive); ratio is |heatIn - heatOut| over scale, half the sum of the sizes of every load's nodal heat flows, which equals heatIn and heatOut when no load both heats and cools, so a convection that heats part of a face and cools the rest is still measured against its own size. Numbers only; no verdict.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "HeatBalance".
 */
export interface HeatBalance {
  heatIn: number;
  heatOut: number;
  scale: number;
  ratio: number;
}
/**
 * Result summary of a succeeded solve job (ADR-030). Displacement in metres, stress in pascals, forces in newtons, temperature in kelvin, heat flux in W/m², heat flows in watts. A linear static run has displacement, vonMises and reactions; a steady-state thermal run has temperature instead (M5.1, ADR-064), and since M5.3 heatFlux, heatFlows and heatBalance. A modal run has frequencies only (M6.1, ADR-070). Since M21.7 (ADR-303) a linear static or thermal stress run also has tresca, equivalentStrain, stressError and integrationPoints.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SolveResult".
 */
export interface SolveResult {
  /**
   * Nodes with results; every node of the mesh.
   */
  nodes: number;
  /**
   * The result summary table (SPEC 11.7; M21.11, ADR-307): every quantity the run keeps a field of, in the result view's menu order, with its smallest and largest value and where they are. A modal run has none (its table is the frequencies). Absent for runs solved before M21.11.
   */
  extremes?: QuantityExtremes[];
  /**
   * Each body's volume, and mass and centre of gravity where its material has a density, by ascending tag (M21.11, ADR-307). Absent for runs solved before M21.11.
   */
  bodies?: BodyTotals[];
  /**
   * The equation solver that solved the run (M12.2, ADR-108). It differs from the frozen spec's when PaStiX crashed and the run was solved again with SPOOLES. Absent for runs solved before M12.2, which used the spec's.
   */
  solver?: "pastix" | "spooles" | "iterative_cholesky" | "iterative_scaling";
  /**
   * The threads the equation solver ran on (M23.5b, ADR-378): PaStiX on its slot's count, or on the run's own where it names one; every other solver on one. Absent for runs solved before M23.5b.
   */
  threads?: number;
  /**
   * Largest displacement magnitude.
   */
  displacement?: {
    max: NodeValue;
  };
  /**
   * Smallest and largest von Mises stress of CalculiX's nodal stresses.
   */
  vonMises?: {
    min: NodeValue;
    max: NodeValue;
  };
  /**
   * Largest Tresca stress (stress intensity: the largest principal stress less the smallest) of CalculiX's nodal stresses (M21.7, ADR-303). Absent for runs solved before M21.7.
   */
  tresca?: {
    max: NodeValue;
  };
  /**
   * Largest equivalent strain of CalculiX's nodal total strains, sqrt(2/3 e':e') with e' the deviatoric strain, in m/m (M21.7, ADR-303). Absent for runs solved before M21.7.
   */
  equivalentStrain?: {
    max: NodeValue;
  };
  /**
   * CalculiX's error estimate (ERR, which it writes as STR(%)) as a fraction (M21.7, ADR-303): an estimated error of the stress that CalculiX derives, by an empirical relationship of each element type's, from the spread of the principal stress largest in size between an element's integration points over its largest size there; at a corner node from the largest of its elements', at a mid-side node the mean of its two corners'. It is large wherever the stress is small or changes sign, whatever the mesh, so atPeak, the estimate at the node of the largest von Mises stress, is the figure to read; max is the largest over the mesh. Absent for runs solved before M21.7.
   */
  stressError?: {
    max: NodeValue;
    atPeak: number;
  };
  integrationPoints?: IntegrationPoints1;
  /**
   * Smallest and largest nodal temperature of a steady-state thermal run, in kelvin (M5.1).
   */
  temperature?: {
    min: NodeValue;
    max: NodeValue;
  };
  /**
   * Largest heat flux magnitude of a steady-state thermal run, in W/m², from CalculiX's nodal heat flux (M5.3). Absent for thermal runs solved before M5.3.
   */
  heatFlux?: {
    max: NodeValue;
  };
  /**
   * One entry per thermal load of a steady-state thermal run, in spec order (M5.3). Absent for thermal runs solved before M5.3.
   */
  heatFlows?: HeatFlow[];
  heatBalance?: HeatBalance1;
  /**
   * The natural frequencies of a modal run in hertz, lowest first: entry k is mode k + 1 (M6.1, ADR-070), and with a frequency range the k + 1st mode found inside it (M21.9, ADR-312). Each is the square root of CalculiX's eigenvalue (rad²/s²) over 2π; an eigenvalue below zero, which only rounding gives (the rigid-body modes of a body free to move), gives minus the square root of its size over 2π.
   */
  frequencies?: number[];
  /**
   * A modal run with a frequency range (M21.9, ADR-312): true when every natural frequency inside the range was found, false when the range may hold more than the run found. The solver finds the lowest modes asked for and keeps those inside the range, so it finds none above the highest of them: the range is covered only where it has an upper bound and that highest lies above it. Absent without a range.
   */
  frequencyRangeCovered?: boolean;
  /**
   * A modal run's rigid-body modes (SPEC 2.2.2, 11.1; M21.8, ADR-310). Absent for other runs and for modal runs solved before M21.8.
   */
  rigidModes?: {
    /**
     * The motions the supports leave free, as the deck generator counts them on the mesh: six for each piece of bodies bonded together that nothing holds.
     */
    expected: number;
    /**
     * The modes solved that are rigid-body modes: the largest count k whose k lowest frequencies are all under a thousandth of mode k + 1's. Absent where no more modes were solved than expected, with no elastic mode above them to measure them by.
     */
    found?: number;
  };
  /**
   * One entry per support, in spec order.
   */
  reactions?: SupportReaction[];
  /**
   * How each tied bond's nodes were tied, in the order of the spec's bonds (M20.13a); for a thermal stress run, the static step's ties. Absent for runs solved before M20.13a and for a setup without bonds.
   */
  bonds?: BondNodes[];
  /**
   * One entry per load, in spec order. Absent for runs solved before M3.2.
   */
  loads?: LoadTotal[];
  balance?: BalanceCheck1;
  /**
   * Smallest safety factor against yield over every node of the mesh: the yield strength of the node's material over its von Mises stress, at most 15 (ADR-054). Absent when a material of the setup has no yield strength, and for runs solved before M3.5.
   */
  safetyFactor?: {
    min: NodeValue;
  };
  /**
   * A run of a setup with load cases (M21.4, ADR-317): the result of each load case, in the setup's order, then of each combination, each a summary of its own. The summary's own values above are those of the first load case, the first set. Absent for a run without load cases.
   *
   * @maxItems 100
   */
  resultSets?: ResultSet[];
  software: SolveSoftware;
}
/**
 * Absent for runs solved before M21.7.
 */
export interface IntegrationPoints1 {
  /**
   * The integration points of the mesh.
   */
  points: number;
  vonMises: PointValue1;
  tresca: PointValue2;
  principal1: PointValue3;
  principal3: PointValue4;
  /**
   * The largest nodal von Mises stress less the largest at the integration points, over the latter: 0.08 is 8 % higher at the nodes.
   */
  difference: number;
  /**
   * True when difference is more than 0.10 either way (SPEC 11.1), the largest von Mises stress at the points is more than round-off (1e-9 of the stiffest material's Young's modulus times the largest strain component) and, since M21.15 (ADR-315), spread is more than 0.05, so that the run warns that the peak needs a finer mesh where it is before it is relied on.
   */
  warned: boolean;
  /**
   * How far the elements round the largest nodal von Mises stress disagree there (M21.15, ADR-315), as a fraction: at each node of the elements that hold the peak node, the von Mises stress of the difference between each element's own stress there, extrapolated from its integration points, and the nodal-averaged stress, over the averaged von Mises stress there or half the peak where that is less; the largest. Near 0 where the elements reproduce the stress, however steeply it changes (bending through a few elements). Absent on runs solved before M21.15, and where a 20-node hexahedron that holds the peak is the only element through a wall the stress changes across (its elements cannot disagree through the wall, the second reading of M21.15); warned is then the 10 % line alone.
   */
  spread?: number;
}
/**
 * Absent for thermal runs solved before M5.3.
 */
export interface HeatBalance1 {
  heatIn: number;
  heatOut: number;
  scale: number;
  ratio: number;
}
/**
 * Absent for runs solved before M3.2.
 */
export interface BalanceCheck1 {
  appliedForce: XYZ;
  appliedMoment: XYZ;
  reactionForce: XYZ;
  reactionMoment: XYZ;
  forceScale: number;
  momentScale: number;
  forceRatio: number;
  momentRatio: number;
}
/**
 * The results of one load case or combination of a run (M21.4, ADR-317). id and name are the load case's or the combination's in the run's setup; set is its number among the run's sets, from 1, which names its viewer files (fields.bin and nodes.bin for set 1, fields-<set>.bin and nodes-<set>.bin after it). result is its summary, in the same units as the run's: a combination's displacement, stress and strain at each node and at each integration point, and its reactions and loads, are the sum of its load cases', each times its factor, and every other value is derived from those; it has no error estimate, which is not linear in the loads, and the same nodes, bodies and software as the run.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ResultSet".
 */
export interface ResultSet {
  set: number;
  kind: "loadCase" | "combination";
  id: ItemId;
  name: ItemName;
  result: SolveResult;
}
/**
 * Versions that solved the run.
 */
export interface SolveSoftware {
  calculix: string;
}
/**
 * When a run is stopped (M8.3, ADR-087): once its solve job has had the machine for seconds, which is the estimated time times multiplier, rounded up, never less than 60 s (M24.34, ADR-398; 30 s before it, so a run made then may hold less) and never more than 12 hours (M11.3, ADR-112), nor than its lane's stop time (M23.2a, ADR-368).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "StopLimit".
 */
export interface StopLimit {
  multiplier: number;
  seconds: number;
}
/**
 * A solving run as it goes (M8.2): when the worker took it (null while queued), the time since then when the answer was made, and whether its owner has asked to cancel it and the worker has not stopped yet.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunProgress".
 */
export interface RunProgress {
  startedAt: string | null;
  elapsedMs: number | null;
  cancelling: boolean;
  /**
   * For a run of several steps (load cases, or a thermal stress run's heat and stress steps), the steps the solver has finished, from its status file (M23.2c, ADR-374); null for a run of one step and until the solver has said. Absent from a server from before M23.2c.
   */
  stepsDone?: number | null;
  /**
   * The steps of a run of several, given with stepsDone; null when stepsDone is.
   */
  steps?: number | null;
}
/**
 * Versions that produced a run (ADR-032): gmsh and occt made its mesh; clearfea, deckFormat and calculix are the worker's that solved it. Null when not known, for example before the worker has reported or for runs made before M1.10.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunSoftware".
 */
export interface RunSoftware {
  clearfea: string | null;
  deckFormat: number | null;
  calculix: string | null;
  gmsh: string | null;
  occt: string | null;
}
/**
 * The mesh a run was solved on, as it was made. Meshes do not change once ready.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunMesh".
 */
export interface RunMesh {
  /**
   * A Quantity, or null until the user has entered it.
   */
  size: Quantity | null;
  order: ElementOrder;
  sizing?: MeshSizingParams2;
  nodeCount: number | null;
  elementCount: number | null;
  /**
   * The element types the mesh holds, as its quality summary names each body's (MeshBody.element; M22.26). Absent for a mesh whose summary lists no bodies, which is all tetrahedra of its order.
   *
   * @minItems 1
   */
  elementTypes?: ["C3D4" | "C3D10" | "C3D20", ...("C3D4" | "C3D10" | "C3D20")[]];
  /**
   * The verdict of SPEC 4.3's gate on a mesh: about the mesh, never the design. fail blocks a run; warn allows it, and a run waits for its user to acknowledge the warned rows, which the run records, only when more than 0.2 percent of the mesh's elements are warned (M20.35), or more than 5 percent of one body's (M20.36).
   */
  verdict?: "pass" | "warn" | "fail";
  /**
   * True when the run was started after its user acknowledged the warned rows of its mesh, on a mesh the run was asked that for: every mesh whose verdict is warn until M20.35, since then one with more than 0.2 percent of its elements warned (M20.9a, M20.35), and since M20.36 also one with more than 5 percent of one body's elements warned or with bodies not counted. Absent otherwise.
   */
  warningsAcknowledged?: true;
  repair?: MeshRepairRecord2;
}
/**
 * MeshSizing as a mesh is made with it (M20.4c): every setting written out, the defaults included, and minSize, curvatureAngle and growth present only when the custom preset sets them.
 */
export interface MeshSizingParams2 {
  preset: MeshPreset;
  fineness: number;
  minSize?: Quantity;
  curvature: boolean;
  curvatureAngle?: number;
  growth?: number;
  proximity: boolean;
  cellsAcross: number;
  algorithm: MeshAlgorithm;
}
/**
 * What automatic repair did to the mesh (M20.9b), as its quality summary records it; absent for a mesh made before it.
 */
export interface MeshRepairRecord2 {
  mode: MeshRepairMode;
  outcome: MeshRepairOutcome;
  target?: MeshRepairTarget;
  tetrahedra?: number;
  before?: number;
  after?: number;
  operators?: MeshRepairOperator[];
  largestNodeMove?: number;
  volumeChangePercent?: number;
  lockedFaces?: number;
  without?: MeshRepairGate;
  notes: string[];
}
/**
 * Where a run was solved (SPEC 15.4, ADR-169): its slot class (as built, the lane: a run is solved in the solve lane, ADR-165 item 2) and the host whose worker took it, null while it waits and for runs from before workers reported one.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunSlot".
 */
export interface RunSlot {
  /**
   * The lane its solve job is queued in (M23.2a, ADR-368): quick or standard. solve in a run view frozen into a report before M23.2a, for the one solve lane there was.
   */
  slotClass: "quick" | "standard" | "solve";
  host: string | null;
}
/**
 * The failure classification of a failed run (M8.4, docs/ARCHITECTURE.md section 6): user_fault when the cause is the owner's setup or choice, so the time used counts; platform_fault when it is a fault in ClearFEA, which counts nothing. cause is the code the worker or the API gave, for example singular_matrix, out_of_memory or worker_lost. A cancelled or stopped run has no failure: its status says why it ended, and its time counts. reclassified is there when an admin reclassified a failure of the owner's setup as a fault in ClearFEA (M19.13a, SPEC 10.7, ADR-189); category is then platform_fault and the time is returned.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunFailure".
 */
export interface RunFailure {
  category: "user_fault" | "platform_fault";
  cause: string;
  reclassified?: RunReclassified;
}
/**
 * When the failure was reclassified and the reason the admin stated (ADR-189).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunReclassified".
 */
export interface RunReclassified {
  /**
   * ISO 8601 UTC.
   */
  at: string;
  reason: string;
}
/**
 * The solver time a finished run's solve job used (SPEC 15.2, ADR-169). seconds is the time it held its slot, rounded up to whole seconds; counted is false when the job failed through a fault in ClearFEA, whose time is recorded but not counted as the owner's use.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunUsage".
 */
export interface RunUsage {
  seconds: number;
  counted: boolean;
  /**
   * The solver's peak memory as the solve job measured it, for the estimate against actual (SPEC 4.6, 15.3; M20.11); absent when the job did not report one.
   */
  peakMemoryBytes?: number;
  /**
   * The threads the equation solver ran on, as the solve job reported them with its result (SPEC 2.2.1's L3 thread count, read-only; M23.5b, ADR-378); absent for a run that ended without a result and for runs solved before M23.5b.
   */
  threads?: number;
}
/**
 * Whether a run fits one machine size (M2.12, ADR-049). Sizes are internal: the user interface does not show them (SPEC 15.4).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SizeEstimate".
 */
export interface SizeEstimate {
  size: string;
  cores: number;
  /**
   * The machine size's memory.
   */
  memoryBytes: number;
  /**
   * Whether the size's usable memory holds the estimated peak memory with the estimator's margin.
   */
  fits: boolean;
}
/**
 * Memory and time estimated for solving a simulation on its mesh, from the estimator's fitted coefficients (packages/spec/estimator.json, ADR-049), and the machine size recommended: the smallest that fits, or null when none does.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunEstimate".
 */
export interface RunEstimate {
  /**
   * Version of estimator.json that made the estimate.
   */
  estimator: number;
  /**
   * The mesh's node count the estimate is made from.
   */
  nodes: number;
  /**
   * Estimated peak memory of the solver.
   */
  memoryBytes: number;
  /**
   * Estimated billable time of the solve job, whole seconds.
   */
  seconds: number;
  /**
   * True when the mesh is larger than any the estimator was fitted on, so the estimate is less certain.
   */
  extrapolated: boolean;
  sizes: SizeEstimate[];
  recommended: string | null;
  /**
   * The solver the estimate is for (ADR-063); absent in estimates made before it, which were for spooles.
   */
  solver?: "pastix" | "spooles" | "iterative_cholesky" | "iterative_scaling";
  /**
   * linear_static: small-displacement linear elastic static analysis, one load step, or one static step per load case when the spec has loadCases (M21.4, ADR-317). steady_thermal: steady-state heat conduction, one step (M5.1, ADR-064), with convection and radiation from faces (M5.2); it solves temperatures only, so it uses thermal loads and no supports. thermal_stress: a steady-state thermal step followed by a linear static step on the temperatures it solved, in one deck (M5.4, ADR-067); it uses supports, the structural loads other than a uniform temperature change, and the thermal loads, and needs the spec's stressFreeTemperature. With the spec's temperatureField (M21.14, ADR-293) its static step takes the temperatures that field gives instead, there is no thermal step, and it takes no thermal load. modal: the natural frequencies of the bodies as they are held, one *FREQUENCY step (M6.1, ADR-070); it uses supports and no loads, and needs the spec's modes; bodies no support holds have rigid-body modes at or near zero.
   */
  analysis?: "linear_static" | "steady_thermal" | "thermal_stress" | "modal";
  /**
   * The modes a modal estimate is for (M6.3); absent for other analyses.
   */
  modes?: number;
  /**
   * The load cases a linear static estimate is for, each solved as a static step of its own (M21.4, ADR-317): its time is that many times one step's. Absent for one.
   */
  loadCases?: number;
}
/**
 * Answer to GET /api/simulations/{id}/estimate: the estimate for the simulation's current ready mesh, and the lane a run of it would go in (M23.2a, ADR-368).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "EstimateResponse".
 */
export interface EstimateResponse {
  estimate: RunEstimate;
  lanes?: RunLanes;
}
/**
 * The lanes of SPEC 10.4 for this estimate (M23.2a, ADR-368). Absent from a server from before it.
 */
export interface RunLanes {
  lane: "quick" | "standard" | null;
  /**
   * Why a run would be refused before it is queued, as the run's route words it; null when it has a lane.
   */
  refusal: string | null;
  /**
   * As JobWait.expectedStartSeconds of jobs.schema.json, for a run queued now in its lane; null without a lane.
   */
  expectedStartSeconds: number | null;
  limits: LaneLimit[];
}
/**
 * One lane's limits as they are set now (SPEC 10.4; M23.2a, ADR-368): the longest estimated solve time it takes, the time it stops a run at, the memory of the slot an estimate must fit (by the estimator's margin within its usable share), and about how large a model of this mesh's own proportions fits both for this analysis and solver, never past the largest the solver was measured to solve, in degrees of freedom and in elements (M24.34, ADR-398), rounded down to two significant figures but never under a mesh that fits; 0 when none does.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "LaneLimit".
 */
export interface LaneLimit {
  lane: "quick" | "standard";
  admitSeconds: number;
  stopSeconds: number;
  memoryBytes: number;
  /**
   * Degrees of freedom: the mesh's nodes times the unknowns each has in this analysis.
   */
  dofs: number;
  /**
   * The elements such a model has.
   */
  elements: number;
  /**
   * The threads PaStiX, the one solver that runs on more than one, is given in the slots a run of the lane may go in, as the hosts checking in report them (HostSlots.threads of jobs.schema.json; M24.27, ADR-386): a Standard slot's for the standard lane, a Quick or a Standard slot's for the quick lane, the fewest where they differ. Absent where no host has reported such a slot, and from a server from before it.
   */
  threads?: number;
}
/**
 * Where a run of an estimate would go (SPEC 4.6, 10.4, 10.6; M23.2a, ADR-368): its lane, or null with the words it would be refused in when it is over the standard lane by time or by memory; the lanes' limits, each with about how large a model like this one fits it for this analysis and solver; and, for a lane it goes in, the seconds until it would start if it were queued now.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunLanes".
 */
export interface RunLanes1 {
  lane: "quick" | "standard" | null;
  /**
   * Why a run would be refused before it is queued, as the run's route words it; null when it has a lane.
   */
  refusal: string | null;
  /**
   * As JobWait.expectedStartSeconds of jobs.schema.json, for a run queued now in its lane; null without a lane.
   */
  expectedStartSeconds: number | null;
  limits: LaneLimit[];
}
/**
 * What the largest run this server takes now may use (SPEC 4.6, 10.4; M24.39, ADR-412), whatever its model: the standard lane's limits, by which the estimate before Generate says whether a run on the mesh would be taken.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunRoom".
 */
export interface RunRoom {
  /**
   * The longest estimated solve time the standard lane takes.
   */
  seconds: number;
  /**
   * The memory of the largest Standard slot, which an estimate must fit by the estimator's margin within its usable share.
   */
  memoryBytes: number;
  /**
   * The threads the estimate's time is worked out on: a Standard slot's, or one where a Standard slot has one.
   */
  threads: "standard" | "one";
}
/**
 * Answer to GET /api/jobs/room.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunRoomResponse".
 */
export interface RunRoomResponse {
  room: RunRoom;
}
/**
 * Body of POST /api/simulations/{id}/runs, which may also be sent empty. machineSize names the machine size to run on; without it the run takes the recommended size (the largest when none fits). stopMultiplier sets the run's stop limit as a multiple of its estimated time (M8.3); without it the run is stopped at 3 times the estimate.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CreateRunRequest".
 */
export interface CreateRunRequest {
  machineSize?: string;
  stopMultiplier?: number;
  /**
   * The equation solver's threads for this run (SPEC 10.2, 10.4; M23.4a, ADR-321 reading 8, ADR-324): taken from the verification account alone, whose host benchmark measures PaStiX on one and two threads, and refused from every other account, whose runs the server gives their thread count. PaStiX runs on this many; SPOOLES and the iterative solvers always on one. At most the run's machine size's cores. Absent means one.
   */
  threads?: number;
  /**
   * The user has read the warned rows of the mesh's quality gate and runs on it anyway (SPEC 4.3, 4.11; M20.9a). A mesh whose verdict is warn with more than 0.2 percent of its elements warned, or more than 5 percent of one body's, or several bodies that were not counted one by one, is refused without it, and the run records it; on any other mesh it is taken and not recorded (M20.35, M20.36).
   */
  acknowledgeMeshWarnings?: true;
  /**
   * The ids of the Warnings before a run that the user has read and runs with anyway (SPEC 1.4, 10.5; M21.8, ADR-310): the supports' rigid-body modes in a modal analysis, the sanity ranges and unit pitfall guards on materials and loads, bodies meshed without proximity capture, a line load on hexahedra with reduced integration and bodies that cross each other. A run with a Warning whose id is not listed is refused with the Warnings' ids and words (ErrorResponse.warnings); the run records the words of those it had. Ids of Warnings the run does not have are taken and not recorded.
   *
   * @maxItems 500
   */
  acknowledgeWarnings?: string[];
}
/**
 * What happens to a run's raw solver output, results.frd and results.dat (M8.6, ADR-086). It is removed by the daily storage sweep once the retention period after the run ended has passed, unless the run is pinned; running the same setup again regenerates it. Everything else a run keeps is kept permanently.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunRawOutput".
 */
export interface RunRawOutput {
  /**
   * True when the owner pinned the run, so its raw output is kept.
   */
  pinned: boolean;
  /**
   * When the retention period ends: the run's end time plus the retention days. Null while the run solves, when it is pinned, when its job stored no raw output, or after the raw output was removed. The sweep after this time removes the output.
   */
  keptUntil: string | null;
  /**
   * When the sweep removed the raw output; null while it is kept.
   */
  removedAt: string | null;
  /**
   * The run whose frozen setup and mesh this run solved again (POST /api/runs/{id}/rerun), or null.
   */
  rerunOf: string | null;
}
/**
 * Body of PUT /api/runs/{id}/pin: pin the run so its raw solver output is kept, or unpin it so the retention period applies again.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "PinRunRequest".
 */
export interface PinRunRequest {
  pinned: boolean;
}
/**
 * A run as its owner sees it, with the record frozen when it started (ADR-030, ADR-032, ADR-033).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunView".
 */
export interface RunView {
  id: string;
  simulationId: string;
  meshId: string;
  spec: SimulationSpec1;
  mesh: RunMesh;
  software: RunSoftware;
  /**
   * The files stored for the run, known once it has finished; empty while it solves.
   */
  files: RunFileName[];
  slot: RunSlot;
  /**
   * The estimate made when the run started (ADR-049); null for runs made before M2.12.
   */
  estimate: RunEstimate | null;
  /**
   * When the run is stopped if it has not finished (M8.3); null for runs made before it.
   */
  stopLimit: StopLimit | null;
  /**
   * Known once the run has finished; null while it solves and for runs that were not metered.
   */
  usage: RunUsage | null;
  status: RunStatus;
  /**
   * What the solve job is doing: queued, then the worker's stage.
   */
  stage: string | null;
  /**
   * While the run solves; null once it has ended.
   */
  progress: RunProgress | null;
  /**
   * Why the run failed, or that it was cancelled or stopped at its limit, in plain language.
   */
  problem: string | null;
  /**
   * Who is at fault for a failed run and the cause (M8.4); null unless status is failed. The API always sends it; it is optional only so that run views frozen into report jobs before M8.4 stay valid.
   */
  failure?: RunFailure | null;
  result: SolveResult | null;
  /**
   * The run's number in its simulation, 1 for its first (M15.3). It counts every run of the simulation, so it stays when older runs are not listed.
   */
  number?: number;
  createdAt: string;
  finishedAt: string | null;
  rawOutput: RunRawOutput;
  /**
   * For a run copied from an example (M19.7c, SPEC 13.4 visitor mode item 3): the example it came from. No solver ran for the copy, so it used no solver time and its usage is null. Null for a run solved in its own simulation. The API always sends it; it is optional only so that run views frozen into report jobs before M19.7c stay valid.
   */
  copiedFrom?: RunCopiedFrom | null;
  /**
   * The words of the Warnings before a run that its user acknowledged when it started (SPEC 1.4; M21.8, ADR-310), in the order the Solver panel listed them; a rerun carries its run's. Absent for a run started with none, and for runs started before M21.8. The mesh quality gate's acknowledgement is mesh.warningsAcknowledged.
   *
   * @minItems 1
   */
  acknowledgedWarnings?: [string, ...string[]];
}
/**
 * Version 1: one linear static analysis of the bodies of one geometry, isotropic materials, fixed supports, prescribed displacements and frictionless supports (M2.2), elastic supports (M2.6), pressures, forces, gravity and a centrifugal load (M2.3), a uniform temperature change (M2.7), or one steady-state thermal analysis with thermal conductivities and fixed temperatures (M5.1), heat fluxes, convection, radiation and heat generation (M5.2), or one thermal stress analysis with its stress-free temperature (M5.4), or one modal analysis with its number of modes (M6.1), material properties against temperature (M5.5), and the mesh settings: a global size, the element order and local sizes (M2.8), the review of the bonds between touching bodies (M4.2), the equation solver (ADR-063), and local Cartesian coordinate systems for the directions of forces, remote loads, gravity and prescribed displacements (M16.1). Item types joining an array do not change version (ADR-026 item 1); version changes whenever the meaning or shape of existing data does; older stored specs are upgraded by code, never reinterpreted.
 */
export interface SimulationSpec1 {
  version: 1;
  analysis: AnalysisType;
  /**
   * The geometry whose face and body tags the spec uses.
   */
  geometryId: string;
  bodies: BodyAssignment[];
  materials: IsotropicMaterial[];
  supports: Support[];
  loads: Load[];
  mesh: MeshSettings1;
  /**
   * The simulation's named meshes, each with its id and name (M15.2, ADR-115). Absent in specs saved before M15.2, which have one mesh, mesh. When present, mesh is a copy of one of them. A run's frozen spec leaves it out: it keeps the mesh it used, as mesh.
   *
   * @minItems 1
   */
  meshes?: [MeshSettings, ...MeshSettings[]];
  /**
   * The equation solver (ADR-063). Absent means the analysis type's own: spooles for a modal analysis, pastix for every other (M22.28, ADR-410). It is absent in a modal setup whose solver nobody picked, and in specs saved before ADR-063. A run's frozen spec always names it, except for runs made before ADR-063, which were solved with spooles.
   */
  solver?: "pastix" | "spooles" | "iterative_cholesky" | "iterative_scaling";
  outputRequests?: OutputRequests1;
  /**
   * The load cases of a linear static analysis, in the order they are solved and shown (SPEC 9.1; M21.4, ADR-317), at most 10 (the checks before a run). Absent or empty, as in every setup saved before M21.4, the run solves every load together in one step, as before. Read only by a linear static analysis.
   */
  loadCases?: LoadCase[];
  /**
   * The load-case combinations of a linear static analysis, in the order they are shown (SPEC 9.1; M21.4, ADR-317), worked out after the load cases are solved, at most 10 (the checks before a run). Absent or empty for none. Read only with load cases.
   */
  combinations?: LoadCombination[];
  /**
   * Where the static step of a thermal stress analysis takes its temperatures (M21.14, ADR-293): absent or null, from its thermal step, which solves them from the thermal loads, as before; a TemperatureField, from a formula, with no thermal step and no thermal load. Read only by a thermal stress analysis.
   */
  temperatureField?: TemperatureField | null;
  /**
   * The temperature at which the bodies have no thermal strain, an absolute temperature quantity above 0 K (M5.4, ADR-067). Used by a thermal stress analysis, whose thermal strain is the thermal expansion times the solved temperature minus this one; absent or null until entered.
   */
  stressFreeTemperature?: Quantity | null;
  /**
   * How many natural frequencies a modal analysis finds, the lowest first (M6.1, ADR-070); absent or null until entered.
   */
  modes?: number | null;
  /**
   * The range a modal analysis keeps natural frequencies in (M21.9, ADR-312): the lowest modes found, those inside kept; absent or null for none: the lowest frequencies, as before. Read only by a modal analysis.
   */
  frequencyRange?: FrequencyRange | null;
  /**
   * Local coordinate systems (M16.1, ADR-116, ADR-138). Absent in specs saved before M16.1, which means none: every component is in global axes, as before, so the version stays 1.
   */
  coordinateSystems?: CoordinateSystem[];
  /**
   * Every candidate bond of the geometry with the user's review of it (M4.2), in the order of topology.json, or, after Re-detect, the candidates found then (bondDetection). Absent in specs saved before M4.2, where every candidate counts as detected.
   */
  bonds?: Bond[];
  bondDetection?: BondDetection;
  /**
   * The saved selections (SPEC 3.3, 2.1; M20.10d, ADR-231), in the order the tree lists them. Absent in specs saved before M20.10d, which means none.
   */
  selections?: SavedSelection[];
  /**
   * The stress classification lines of the linearisation tool (SPEC 11.4; M21.1, ADR-286), in the order the tool lists them. Absent in specs saved before M21.1, which means none. A run's frozen spec leaves them out: they are read with any run of the simulation, as its saved views are.
   *
   * @maxItems 100
   */
  classificationLines?: ClassificationLine[];
  fingerprints?: SpecFingerprints;
  /**
   * The values the setup kept as typed when it was carried onto a preparation that scales the model (M20.55, ADR-311). Accepting a mapping report across a scale scales the setup's places and sizes on the model with it and keeps these: a prescribed displacement's components, and a formula in x, y and z (key support:<id>:displacement, load:<id>:formula or temperatureField:formula), each with the factor the model has been scaled by since it was typed and its value as it was carried. A run is asked for an acknowledgement while one is still exactly that value; one changed since, or gone, no longer counts. Absent when nothing was kept. A run's frozen spec leaves it out.
   */
  scaledSetup?: {
    /**
     * @maxItems 1000
     */
    kept: {
      key: string;
      /**
       * Every length of the model is this many times what it was when the value was typed.
       */
      factor: number;
      /**
       * The value as it was carried: the support's x, y and z components, or the formula.
       */
      value: {};
    }[];
  };
}
/**
 * The example a copied run came from (M19.7c): its id in the server's catalogue and its title, as they were when the run was copied.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunCopiedFrom".
 */
export interface RunCopiedFrom {
  exampleId: string;
  title: string;
}
/**
 * Answer to POST /api/simulations/{id}/runs and POST /api/runs/{id}/rerun (HTTP 201), and to GET /api/runs/{id} and PUT /api/runs/{id}/pin.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunResponse".
 */
export interface RunResponse {
  run: RunView;
  /**
   * On GET while the solve job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112).
   */
  wait?: {};
}
/**
 * Answer to GET /api/simulations/{id}/runs: the simulation's runs, newest first.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunListResponse".
 */
export interface RunListResponse {
  runs: RunView[];
}
/**
 * A run's active read-only share link as its owner sees it (M8.7). Only a hash of the link's token is stored, so the link itself is shown once, when it is made.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ShareLinkView".
 */
export interface ShareLinkView {
  createdAt: string;
}
/**
 * Answer to GET and DELETE /api/runs/{id}/share: the run's active share link, or null when it has none (after DELETE, always null).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "ShareLinkResponse".
 */
export interface ShareLinkResponse {
  share: ShareLinkView | null;
}
/**
 * Answer to POST /api/runs/{id}/share (HTTP 201): the new link and its token, which opens the run read-only at /share/{token} until it is revoked. Making a link revokes the run's earlier one.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "CreatedShareLinkResponse".
 */
export interface CreatedShareLinkResponse {
  share: ShareLinkView;
  token: string;
}
/**
 * A succeeded run as anyone holding its share link sees it (M8.7): the frozen setup, mesh, versions and results, without the owner's slot, estimate or usage.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SharedRunView".
 */
export interface SharedRunView {
  id: string;
  spec: SimulationSpec;
  mesh: RunMesh;
  software: RunSoftware;
  /**
   * Always succeeded: only a succeeded run can be shared.
   */
  status: "succeeded";
  result: SolveResult;
  createdAt: string;
  finishedAt: string | null;
}
/**
 * Answer to GET /api/shared/{token}: the shared run, the name of the simulation it was run from, and the owner's unit system, which the results are first shown in.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "SharedRunResponse".
 */
export interface SharedRunResponse {
  run: SharedRunView;
  simulationName: string;
  unitSystem: string;
}
/**
 * Answer to GET /api/runs/{id}/log?after={n}: the solver log written after chunk n, the n to ask with next time, and whether more chunks are already written.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "RunLogResponse".
 */
export interface RunLogResponse {
  text: string;
  next: number;
  /**
   * True when one read could not return every chunk written so far; ask again at once with next.
   */
  more: boolean;
}
/**
 * One reference of the setup in a mapping report (SPEC 3.4 rule 3, 3.8 rule 6; M20.3d, ADR-228): a body, face, edge or vertex an assignment names in the preparation the simulation is on, and where it is in the new one. key: the item's own name in the report, which a choice gives back. kind: what names it: body (a body's material, name and colour), bond (a reviewed candidate bond, by its two faces), support, load, localSize, divisions or gap (mesh controls of the mesh meshId), or selection (a saved selection, M20.10d; an item scoped by a saved selection follows it and is not listed on its own). itemId and name: the assignment's own, a body's tag and name for kind body. tag: the entity in the preparation mapped from, null for a vertex of a local size, which is a point in space and is kept where it is (by position; meshing says if the model has no vertex there). status: matched (tags: where it is now, one entity or the pieces it was cut into), ambiguous (candidates: the entities that fit; the user chooses one or leaves it out), unmatched (it is left out and its assignment misses it). by: how it was matched. note: why a matched item changes the setup more than its tags (a body joined to others of other materials loses its material).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MappingItem".
 */
export interface MappingItem {
  key: string;
  kind: "body" | "bond" | "support" | "load" | "localSize" | "divisions" | "gap" | "selection";
  itemId: string;
  name: string;
  meshId: string | null;
  entity: "body" | "face" | "edge" | "vertex";
  tag: number | null;
  status: "matched" | "ambiguous" | "unmatched";
  by: "name" | "tag" | "fingerprint" | "pieces" | "merged" | "position" | null;
  tags: number[];
  candidates: number[];
  note?: string;
}
/**
 * A simulation's mapping report from the preparation it is set up on to a newer one of its geometry (SPEC 3.4 rule 3, 3.8 rule 6; M20.3d). Made for every simulation on a preparation the new one was mapped from, when the prepare job's preparation is recorded; its items are worked out from the setup as it is when the report is read (basis: the simulation's updatedAt they were worked out against), and an accepted report keeps the items it was accepted with. counts: the items by status.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MappingReportView".
 */
export interface MappingReportView {
  id: string;
  simulationId: string;
  geometryId: string;
  fromPreparationId: string;
  toPreparationId: string;
  status: MappingReportStatus;
  basis: string | null;
  counts: {
    matched: number;
    ambiguous: number;
    unmatched: number;
  };
  items: MappingItem[];
  createdAt: string;
  decidedAt: string | null;
}
/**
 * Answer to GET /api/simulations/{id}/mappings: the simulation's mapping reports, newest first, without their items (counts only, items empty).
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MappingReportListResponse".
 */
export interface MappingReportListResponse {
  reports: MappingReportView[];
}
/**
 * Answer to GET /api/simulations/{id}/mappings/{reportId} and to keeping one: the report with its items.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MappingReportResponse".
 */
export interface MappingReportResponse {
  report: MappingReportView;
}
/**
 * The user's choice for an ambiguous item (SPEC 3.4 rule 3): the item's key and one of its candidates, or null to leave it out.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "MappingChoice".
 */
export interface MappingChoice {
  key: string;
  tag: number | null;
}
/**
 * Body of POST /api/simulations/{id}/mappings/{reportId}/accept (SPEC 3.8 rule 6): the basis of the report the user read, which must still be the simulation's, and a choice for every ambiguous item of it, none for any other.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "AcceptMappingRequest".
 */
export interface AcceptMappingRequest {
  basis: string;
  /**
   * @maxItems 10000
   */
  choices: MappingChoice[];
}
/**
 * Answer to accepting a mapping report: the report as accepted and the simulation, now set up on the new preparation with its tags.
 *
 * This interface was referenced by `Simulation`'s JSON-Schema
 * via the `definition` "AcceptMappingResponse".
 */
export interface AcceptMappingResponse {
  report: MappingReportView;
  simulation: SimulationView;
}

export const validateQuantity = validator<Quantity>(schema, "Quantity");
export const validateOptionalQuantity = validator<OptionalQuantity>(schema, "OptionalQuantity");
export const validateItemId = validator<ItemId>(schema, "ItemId");
export const validateItemName = validator<ItemName>(schema, "ItemName");
export const validateFaceTags = validator<FaceTags>(schema, "FaceTags");
export const validateEdgeTags = validator<EdgeTags>(schema, "EdgeTags");
export const AnalysisTypeValues = ["linear_static", "steady_thermal", "thermal_stress", "modal"] as const satisfies readonly AnalysisType[];
export const validateAnalysisType = validator<AnalysisType>(schema, "AnalysisType");
export const validateBodyAssignment = validator<BodyAssignment>(schema, "BodyAssignment");
export const BondStatusValues = ["detected", "accepted", "removed"] as const satisfies readonly BondStatus[];
export const validateBondStatus = validator<BondStatus>(schema, "BondStatus");
export const validateBond = validator<Bond>(schema, "Bond");
export const validateBondDetection = validator<BondDetection>(schema, "BondDetection");
export const validateBondNodes = validator<BondNodes>(schema, "BondNodes");
export const validateDetectBondsRequest = validator<DetectBondsRequest>(schema, "DetectBondsRequest");
export const validateApplyBondDetectionRequest = validator<ApplyBondDetectionRequest>(schema, "ApplyBondDetectionRequest");
export const validateIsotropicMaterial = validator<IsotropicMaterial>(schema, "IsotropicMaterial");
export const validatePropertyTableRow = validator<PropertyTableRow>(schema, "PropertyTableRow");
export const validatePropertyTable = validator<PropertyTable>(schema, "PropertyTable");
export const validateExpansionTable = validator<ExpansionTable>(schema, "ExpansionTable");
export const validateMaterialReference = validator<MaterialReference>(schema, "MaterialReference");
export const validateMaterialLibrary = validator<MaterialLibrary>(schema, "MaterialLibrary");
export const validateMaterialsResponse = validator<MaterialsResponse>(schema, "MaterialsResponse");
export const validateSaveMaterialRequest = validator<SaveMaterialRequest>(schema, "SaveMaterialRequest");
export const validateMaterialResponse = validator<MaterialResponse>(schema, "MaterialResponse");
export const LinearisationMethodValues = ["asme", "en"] as const satisfies readonly LinearisationMethod[];
export const validateLinearisationMethod = validator<LinearisationMethod>(schema, "LinearisationMethod");
export const validateClassificationLine = validator<ClassificationLine>(schema, "ClassificationLine");
export const SelectionEntityValues = ["bodies", "faces", "edges", "elements"] as const satisfies readonly SelectionEntity[];
export const validateSelectionEntity = validator<SelectionEntity>(schema, "SelectionEntity");
export const validateSavedSelection = validator<SavedSelection>(schema, "SavedSelection");
export const validateSelectionRef = validator<SelectionRef>(schema, "SelectionRef");
export const validateSuppressed = validator<Suppressed>(schema, "Suppressed");
export const validateFixedSupport = validator<FixedSupport>(schema, "FixedSupport");
export const validateDisplacementComponent = validator<DisplacementComponent>(schema, "DisplacementComponent");
export const validatePrescribedDisplacement = validator<PrescribedDisplacement>(schema, "PrescribedDisplacement");
export const validateFrictionlessSupport = validator<FrictionlessSupport>(schema, "FrictionlessSupport");
export const validateSymmetrySupport = validator<SymmetrySupport>(schema, "SymmetrySupport");
export const validateElasticSupport = validator<ElasticSupport>(schema, "ElasticSupport");
export const CylindricalComponentValues = ["fixed", "free"] as const satisfies readonly CylindricalComponent[];
export const validateCylindricalComponent = validator<CylindricalComponent>(schema, "CylindricalComponent");
export const validateCylindricalSupport = validator<CylindricalSupport>(schema, "CylindricalSupport");
export const validateSupport = validator<Support>(schema, "Support");
export const validatePressureLoad = validator<PressureLoad>(schema, "PressureLoad");
export const validateForceLoad = validator<ForceLoad>(schema, "ForceLoad");
export const validateGravityLoad = validator<GravityLoad>(schema, "GravityLoad");
export const validateAccelerationLoad = validator<AccelerationLoad>(schema, "AccelerationLoad");
export const validateFormula = validator<Formula>(schema, "Formula");
export const validateTemperatureField = validator<TemperatureField>(schema, "TemperatureField");
export const validateTemperatureLoad = validator<TemperatureLoad>(schema, "TemperatureLoad");
export const validateFixedTemperatureLoad = validator<FixedTemperatureLoad>(schema, "FixedTemperatureLoad");
export const validateHeatFluxLoad = validator<HeatFluxLoad>(schema, "HeatFluxLoad");
export const validateHeatFlowLoad = validator<HeatFlowLoad>(schema, "HeatFlowLoad");
export const validateConvectionLoad = validator<ConvectionLoad>(schema, "ConvectionLoad");
export const validateRadiationLoad = validator<RadiationLoad>(schema, "RadiationLoad");
export const validateHeatGenerationLoad = validator<HeatGenerationLoad>(schema, "HeatGenerationLoad");
export const validateInsulatedLoad = validator<InsulatedLoad>(schema, "InsulatedLoad");
export const validateAxisPoint = validator<AxisPoint>(schema, "AxisPoint");
export const validateAxisDirection = validator<AxisDirection>(schema, "AxisDirection");
export const validateCoordinateSystem = validator<CoordinateSystem>(schema, "CoordinateSystem");
export const validateCoordinateSystemRef = validator<CoordinateSystemRef>(schema, "CoordinateSystemRef");
export const validateCentrifugalLoad = validator<CentrifugalLoad>(schema, "CentrifugalLoad");
export const validateComponents = validator<Components>(schema, "Components");
export const validateRemoteLoad = validator<RemoteLoad>(schema, "RemoteLoad");
export const validateHydrostaticLoad = validator<HydrostaticLoad>(schema, "HydrostaticLoad");
export const validateBearingLoad = validator<BearingLoad>(schema, "BearingLoad");
export const validateLineLoad = validator<LineLoad>(schema, "LineLoad");
export const validatePressureFormulaLoad = validator<PressureFormulaLoad>(schema, "PressureFormulaLoad");
export const validateLoad = validator<Load>(schema, "Load");
export const LocalMeshScopeValues = ["faces", "edges", "bodies", "vertices"] as const satisfies readonly LocalMeshScope[];
export const validateLocalMeshScope = validator<LocalMeshScope>(schema, "LocalMeshScope");
export const LocalSizeBehaviourValues = ["soft", "hard"] as const satisfies readonly LocalSizeBehaviour[];
export const validateLocalSizeBehaviour = validator<LocalSizeBehaviour>(schema, "LocalSizeBehaviour");
export const validateLocalMeshSize = validator<LocalMeshSize>(schema, "LocalMeshSize");
export const MeshPresetValues = ["mechanical", "nonlinear", "custom"] as const satisfies readonly MeshPreset[];
export const validateMeshPreset = validator<MeshPreset>(schema, "MeshPreset");
export const MeshAlgorithmValues = ["automatic", "delaunay", "frontal", "hxt"] as const satisfies readonly MeshAlgorithm[];
export const validateMeshAlgorithm = validator<MeshAlgorithm>(schema, "MeshAlgorithm");
export const validateMeshSizing = validator<MeshSizing>(schema, "MeshSizing");
export const validateEdgeDivisions = validator<EdgeDivisions>(schema, "EdgeDivisions");
export const MeshRegionShapeValues = ["sphere", "box"] as const satisfies readonly MeshRegionShape[];
export const validateMeshRegionShape = validator<MeshRegionShape>(schema, "MeshRegionShape");
export const validateMeshRegion = validator<MeshRegion>(schema, "MeshRegion");
export const validateGapRefinement = validator<GapRefinement>(schema, "GapRefinement");
export const MeshMethodValues = ["automatic", "tetrahedra"] as const satisfies readonly MeshMethod[];
export const validateMeshMethod = validator<MeshMethod>(schema, "MeshMethod");
export const BodyMethodValues = ["tetrahedra", "swept"] as const satisfies readonly BodyMethod[];
export const validateBodyMethod = validator<BodyMethod>(schema, "BodyMethod");
export const validateBodyMeshMethod = validator<BodyMeshMethod>(schema, "BodyMeshMethod");
export const HexIntegrationValues = ["reduced", "full"] as const satisfies readonly HexIntegration[];
export const validateHexIntegration = validator<HexIntegration>(schema, "HexIntegration");
export const MeshRepairModeValues = ["automatic", "off"] as const satisfies readonly MeshRepairMode[];
export const validateMeshRepairMode = validator<MeshRepairMode>(schema, "MeshRepairMode");
export const validateMeshRepair = validator<MeshRepair>(schema, "MeshRepair");
export const validateMeshSettings = validator<MeshSettings>(schema, "MeshSettings");
export const SolverValues = ["pastix", "spooles", "iterative_cholesky", "iterative_scaling"] as const satisfies readonly Solver[];
export const validateSolver = validator<Solver>(schema, "Solver");
export const validateOutputRequests = validator<OutputRequests>(schema, "OutputRequests");
export const validateFrequencyRange = validator<FrequencyRange>(schema, "FrequencyRange");
export const validateLoadCase = validator<LoadCase>(schema, "LoadCase");
export const validateLoadCombinationTerm = validator<LoadCombinationTerm>(schema, "LoadCombinationTerm");
export const validateLoadCombination = validator<LoadCombination>(schema, "LoadCombination");
export const validateSimulationSpec = validator<SimulationSpec>(schema, "SimulationSpec");
export const validateEntityFingerprint = validator<EntityFingerprint>(schema, "EntityFingerprint");
export const validateSpecFingerprints = validator<SpecFingerprints>(schema, "SpecFingerprints");
export const validateSimulationView = validator<SimulationView>(schema, "SimulationView");
export const validateSimulationModeChange = validator<SimulationModeChange>(schema, "SimulationModeChange");
export const validateCreateSimulationRequest = validator<CreateSimulationRequest>(schema, "CreateSimulationRequest");
export const validateSimulationChange = validator<SimulationChange>(schema, "SimulationChange");
export const validateSimulationResponse = validator<SimulationResponse>(schema, "SimulationResponse");
export const validateSimulationListResponse = validator<SimulationListResponse>(schema, "SimulationListResponse");
export const ElementOrderValues = [1, 2] as const satisfies readonly ElementOrder[];
export const validateElementOrder = validator<ElementOrder>(schema, "ElementOrder");
export const validateMeshParams = validator<MeshParams>(schema, "MeshParams");
export const validateMeshRepairParams = validator<MeshRepairParams>(schema, "MeshRepairParams");
export const validateLengthPoint = validator<LengthPoint>(schema, "LengthPoint");
export const validateMeshSizingParams = validator<MeshSizingParams>(schema, "MeshSizingParams");
export const validateEdgeDivisionParams = validator<EdgeDivisionParams>(schema, "EdgeDivisionParams");
export const validateMeshRegionParams = validator<MeshRegionParams>(schema, "MeshRegionParams");
export const validateGapParams = validator<GapParams>(schema, "GapParams");
export const validateBodyMethodParams = validator<BodyMethodParams>(schema, "BodyMethodParams");
export const validateLocalSizeParams = validator<LocalSizeParams>(schema, "LocalSizeParams");
export const validateMeshQuality = validator<MeshQuality>(schema, "MeshQuality");
export const MeshRepairOutcomeValues = ["off", "no_tetrahedra", "nothing_to_repair", "repaired", "improved", "unchanged", "not_kept"] as const satisfies readonly MeshRepairOutcome[];
export const validateMeshRepairOutcome = validator<MeshRepairOutcome>(schema, "MeshRepairOutcome");
export const validateMeshRepairOperator = validator<MeshRepairOperator>(schema, "MeshRepairOperator");
export const validateMeshRepairGate = validator<MeshRepairGate>(schema, "MeshRepairGate");
export const validateMeshRepairTarget = validator<MeshRepairTarget>(schema, "MeshRepairTarget");
export const validateMeshRepairRecord = validator<MeshRepairRecord>(schema, "MeshRepairRecord");
export const MeshVerdictValues = ["pass", "warn", "fail"] as const satisfies readonly MeshVerdict[];
export const validateMeshVerdict = validator<MeshVerdict>(schema, "MeshVerdict");
export const MeshGateRuleIdValues = ["jacobian_fail", "volume_fail", "duplicate_nodes", "free_nodes", "jacobian_warn", "aspect_warn", "aspect_hard", "min_angle_warn", "max_angle_warn", "shape_factor_warn", "skewness_warn"] as const satisfies readonly MeshGateRuleId[];
export const validateMeshGateRuleId = validator<MeshGateRuleId>(schema, "MeshGateRuleId");
export const validateMeshGateRule = validator<MeshGateRule>(schema, "MeshGateRule");
export const validateMeshGate = validator<MeshGate>(schema, "MeshGate");
export const MeshMetricNameValues = ["jacobian", "scaled_jacobian", "volume", "element_quality", "sicn", "gamma", "aspect", "skewness", "min_angle", "max_angle", "shape_factor"] as const satisfies readonly MeshMetricName[];
export const validateMeshMetricName = validator<MeshMetricName>(schema, "MeshMetricName");
export const validateMeshMetric = validator<MeshMetric>(schema, "MeshMetric");
export const validateMeshCurving = validator<MeshCurving>(schema, "MeshCurving");
export const validateMeshBodySweep = validator<MeshBodySweep>(schema, "MeshBodySweep");
export const validateMeshBodyBlocks = validator<MeshBodyBlocks>(schema, "MeshBodyBlocks");
export const validateMeshBlock = validator<MeshBlock>(schema, "MeshBlock");
export const validateMeshBody = validator<MeshBody>(schema, "MeshBody");
export const validateMeshResult = validator<MeshResult>(schema, "MeshResult");
export const MeshStatusValues = ["meshing", "ready", "failed", "cancelled"] as const satisfies readonly MeshStatus[];
export const validateMeshStatus = validator<MeshStatus>(schema, "MeshStatus");
export const validateMeshView = validator<MeshView>(schema, "MeshView");
export const validateMeshResponse = validator<MeshResponse>(schema, "MeshResponse");
export const validateSimulationMeshResponse = validator<SimulationMeshResponse>(schema, "SimulationMeshResponse");
export const validateSimulationMeshesResponse = validator<SimulationMeshesResponse>(schema, "SimulationMeshesResponse");
export const validateCreateMeshRequest = validator<CreateMeshRequest>(schema, "CreateMeshRequest");
export const validateSolveParams = validator<SolveParams>(schema, "SolveParams");
export const validateSimulatedMachine = validator<SimulatedMachine>(schema, "SimulatedMachine");
export const validateXYZ = validator<XYZ>(schema, "XYZ");
export const validateNodeValue = validator<NodeValue>(schema, "NodeValue");
export const validatePointValue = validator<PointValue>(schema, "PointValue");
export const validateIntegrationPoints = validator<IntegrationPoints>(schema, "IntegrationPoints");
export const validateQuantityExtremes = validator<QuantityExtremes>(schema, "QuantityExtremes");
export const validateBodyTotals = validator<BodyTotals>(schema, "BodyTotals");
export const validateSupportReaction = validator<SupportReaction>(schema, "SupportReaction");
export const validateLoadTotal = validator<LoadTotal>(schema, "LoadTotal");
export const validateBalanceCheck = validator<BalanceCheck>(schema, "BalanceCheck");
export const validateHeatFlow = validator<HeatFlow>(schema, "HeatFlow");
export const validateHeatBalance = validator<HeatBalance>(schema, "HeatBalance");
export const validateSolveResult = validator<SolveResult>(schema, "SolveResult");
export const validateResultSet = validator<ResultSet>(schema, "ResultSet");
export const RunStatusValues = ["solving", "succeeded", "failed", "cancelled", "stopped"] as const satisfies readonly RunStatus[];
export const validateRunStatus = validator<RunStatus>(schema, "RunStatus");
export const validateStopLimit = validator<StopLimit>(schema, "StopLimit");
export const validateRunProgress = validator<RunProgress>(schema, "RunProgress");
export const validateRunSoftware = validator<RunSoftware>(schema, "RunSoftware");
export const validateRunMesh = validator<RunMesh>(schema, "RunMesh");
export const validateRunFileName = validator<RunFileName>(schema, "RunFileName");
export const validateRunSlot = validator<RunSlot>(schema, "RunSlot");
export const validateRunFailure = validator<RunFailure>(schema, "RunFailure");
export const validateRunReclassified = validator<RunReclassified>(schema, "RunReclassified");
export const validateRunUsage = validator<RunUsage>(schema, "RunUsage");
export const validateSizeEstimate = validator<SizeEstimate>(schema, "SizeEstimate");
export const validateRunEstimate = validator<RunEstimate>(schema, "RunEstimate");
export const validateEstimateResponse = validator<EstimateResponse>(schema, "EstimateResponse");
export const validateRunLanes = validator<RunLanes>(schema, "RunLanes");
export const validateRunRoom = validator<RunRoom>(schema, "RunRoom");
export const validateRunRoomResponse = validator<RunRoomResponse>(schema, "RunRoomResponse");
export const validateLaneLimit = validator<LaneLimit>(schema, "LaneLimit");
export const validateCreateRunRequest = validator<CreateRunRequest>(schema, "CreateRunRequest");
export const validateRunRawOutput = validator<RunRawOutput>(schema, "RunRawOutput");
export const validatePinRunRequest = validator<PinRunRequest>(schema, "PinRunRequest");
export const validateRunView = validator<RunView>(schema, "RunView");
export const validateRunCopiedFrom = validator<RunCopiedFrom>(schema, "RunCopiedFrom");
export const validateRunResponse = validator<RunResponse>(schema, "RunResponse");
export const validateRunListResponse = validator<RunListResponse>(schema, "RunListResponse");
export const validateShareLinkView = validator<ShareLinkView>(schema, "ShareLinkView");
export const validateShareLinkResponse = validator<ShareLinkResponse>(schema, "ShareLinkResponse");
export const validateCreatedShareLinkResponse = validator<CreatedShareLinkResponse>(schema, "CreatedShareLinkResponse");
export const validateSharedRunView = validator<SharedRunView>(schema, "SharedRunView");
export const validateSharedRunResponse = validator<SharedRunResponse>(schema, "SharedRunResponse");
export const validateRunLogResponse = validator<RunLogResponse>(schema, "RunLogResponse");
export const validateMappingItem = validator<MappingItem>(schema, "MappingItem");
export const MappingReportStatusValues = ["open", "accepted", "kept", "superseded"] as const satisfies readonly MappingReportStatus[];
export const validateMappingReportStatus = validator<MappingReportStatus>(schema, "MappingReportStatus");
export const validateMappingReportView = validator<MappingReportView>(schema, "MappingReportView");
export const validateMappingReportListResponse = validator<MappingReportListResponse>(schema, "MappingReportListResponse");
export const validateMappingReportResponse = validator<MappingReportResponse>(schema, "MappingReportResponse");
export const validateMappingChoice = validator<MappingChoice>(schema, "MappingChoice");
export const validateAcceptMappingRequest = validator<AcceptMappingRequest>(schema, "AcceptMappingRequest");
export const validateAcceptMappingResponse = validator<AcceptMappingResponse>(schema, "AcceptMappingResponse");
