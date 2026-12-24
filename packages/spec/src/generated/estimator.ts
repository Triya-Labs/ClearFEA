// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/estimator.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/estimator.schema.json";
import { validator } from "../validate";

/**
 * Shape of packages/spec/estimator.json, the run estimator's fitted coefficients (ARCHITECTURE.md, Estimator; ADR-049). Written by worker/benchmarks/solver/fit.py from the benchmark data; never edited by hand. Every quantity is SI: bytes and seconds.
 */
export interface EstimatorTable {
  /**
   * Bumped whenever a coefficient changes, so a run's frozen estimate says which fit made it.
   */
  version: number;
  /**
   * Where the fit's data came from, for people.
   */
  source: string;
  /**
   * One model per analysis type a run can have.
   */
  analyses: {
    linear_static: SolverModels;
    modal: ModalSolverModels;
  };
  /**
   * Factor on the fitted peak memory that a machine size must hold before it is recommended. Recommendations are conservative on memory, because the platform pays when its recommendation is too small (ARCHITECTURE.md).
   */
  memoryMargin: number;
  /**
   * Share of a machine size's memory the solver may use; the rest is left to the system and the worker.
   */
  usableMemoryFraction: number;
  /**
   * Memory of the machine maxElements is for (ADR-063), and the solver slot's where no host says its own (ADR-368).
   */
  limitMemoryBytes: number;
  meshSize: MeshSizeModel;
  meshJob: MeshJobModel;
}
/**
 * Linear static runs; steady-state thermal and thermal stress runs are estimated with it too (ADR-064).
 */
export interface SolverModels {
  pastix: AnalysisModel;
  spooles: AnalysisModel;
  iterative_cholesky: AnalysisModel;
  iterative_scaling: AnalysisModel;
}
/**
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "AnalysisModel".
 */
export interface AnalysisModel {
  /**
   * The solver and threads the fit was measured with.
   */
  solver: string;
  /**
   * The threads the solver runs on in a Standard slot, which jobSecondsByOrder is for (M23.5b, ADR-378; M23.3a, ADR-379): two for PaStiX, one for every other solver. A table without it is for one thread.
   */
  threads?: number;
  peakMemoryBytes: PowerLaw;
  jobSecondsByOrder: JobSecondsByOrder;
  jobSecondsOneThreadByOrder?: JobSecondsByOrder1;
  /**
   * Smallest and largest node count among the measurements; outside this range the estimate is an extrapolation.
   *
   * @minItems 2
   * @maxItems 2
   */
  fittedNodes: [number, number];
  maxElements: MaxElements;
  maxNodes: MaxNodes;
  hexahedralNodes: HexahedralNodes;
  peakMemoryShape?: PeakMemoryShape;
  /**
   * The share of peakMemoryBytes's growing part that the bodies joined to a mesh's largest body are estimated at, on a mesh of ten-node tetrahedra (M23.3d, ADR-387): the growing part of all its nodes less that of the largest body's, which takes peakMemoryShape's share. Bodies bonded or sharing faces fill in as one solid part does however slender each is. The most any static solve of plates.json, or of the host benchmark's parts, of several bodies needs to stay at the block solves' lowest estimate over peak; never less than 1. A table without it takes 1.
   */
  joinedMemoryShare?: number;
  /**
   * What a thermal stress run's share of peakMemoryBytes's growing part is multiplied by (M23.3d, ADR-387): the temperatures and the stresses are solved in one process, whose peak is above the static solve's on the same mesh. The most any thermal stress solve measured needs to stay at the block solves' lowest estimate over peak; never less than 1. A table without it estimates a thermal stress run as a static one.
   */
  thermalStressMemoryShare?: number;
  /**
   * What the share of peakMemoryBytes's growing part is multiplied by for a static run of several load cases (M23.3d, ADR-387): each case is a step of its own, and the peak over several steps is above one step's on the same mesh, by as much for three cases as for ten to within a tenth. The most any solve of several load cases in plates.json needs to stay at the block solves' lowest estimate over peak; never less than 1. A table without it estimates such a run as one of one step on the law whole.
   */
  loadCasesMemoryShare?: number;
  /**
   * The share of peakMemoryBytes's growing part (the law less its constant) a steady thermal run's memory is estimated at (M23.3c, ADR-384): one unknown a node where a structural run solves three, about a ninth of the matrix's entries, but the solver's index arrays and the mesh's own do not shrink with them; never less than a ninth, and at least what every thermal part the host benchmark measured and every steady thermal solve of the block (steps.json) needs to stay at the block solves' lowest estimate over peak. A table without it estimates a thermal run with the static law whole (ADR-064).
   */
  steadyThermalMemoryShare?: number;
}
/**
 * Peak resident memory of the solver process, for both element orders.
 */
export interface PowerLaw {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * Wall time of the solve job, fitted per element order: per node a ten-node mesh takes longer to solve than a four-node one, most of all with the iterative solvers (M8.9). Since M23.3a (ADR-379) the whole time the job holds a Standard slot on the host the benchmark ran on, every slot busy, on the slot's threads: the constant is the time a job holds its slot however small its mesh.
 */
export interface JobSecondsByOrder {
  order1: PowerLaw1;
  order2: PowerLaw2;
}
/**
 * Four-node tetrahedra.
 */
export interface PowerLaw1 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * Ten-node tetrahedra.
 */
export interface PowerLaw2 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * For a solver that runs on more than one thread in a Standard slot: its time laws on one thread, as a slot of one thread runs it (M23.3a, ADR-379).
 */
export interface JobSecondsByOrder1 {
  order1: PowerLaw1;
  order2: PowerLaw2;
}
/**
 * The elements of the largest solid block this solver holds, per element order, on a machine of limitMemoryBytes, which sizes the measurements at the limit (verification/harness/limits.py); a run is judged by the memory its own mesh's degrees of freedom need, not by this count (M24.34, ADR-398): the node count whose fitted peak memory times memoryMargin fits in usableMemoryFraction of it, turned into elements with the nodes per element of the measured mesh nearest it, at most the largest mesh measured, rounded down to a thousand.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MaxElements".
 */
export interface MaxElements {
  /**
   * Four-node tetrahedra.
   */
  order1: number;
  /**
   * Ten-node tetrahedra.
   */
  order2: number;
}
/**
 * The node count each element limit stands for, per element order: maxElements times the nodes per element of the measured mesh it was worked out from (M20.50, ADR-292). With maxElements it is the solid block of tetrahedra that a size given without a mesh is for.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MaxNodes".
 */
export interface MaxNodes {
  /**
   * Four-node tetrahedra.
   */
  order1: number;
  /**
   * Ten-node tetrahedra.
   */
  order2: number;
}
/**
 * What one node of a body of 20-node hexahedra counts as, in nodes of tetrahedra, for this solver (M20.50, ADR-292): a mesh's memory is estimated at its other nodes plus memory times its hexahedral nodes, and its time at its other nodes plus time times them. Measured on hexahedral and mixed meshes (worker/benchmarks/solver/hexsteps.json), among those that need a quarter or more of the memory of a ten-node mesh at the limit: memory against this model's memory law, from the largest mesh of each family (the swept block, the mixed block, the swept shaft), the one nearest the limit, the largest of those; time the largest of every such mesh against tetrahedral meshes timed on the same machine. Each rounded up to a thousandth.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "HexahedralNodes".
 */
export interface HexahedralNodes {
  memory: number;
  time: number;
}
/**
 * A term for a part's shape in a static run's memory (M23.3c, ADR-384): a mesh of ten-node tetrahedra alone with more nodes per element than nodesPerElement, in a run of one step, is estimated at peakMemoryBytes's constant plus its growing part times (nodes per element / nodesPerElement) ^ -exponent. A part whose elements lie near its surface fills in less than the block the law was fitted on. nodesPerElement is the block solves' largest, so none of them changes; exponent is the largest that keeps every mesh of one body measured, the host benchmark's parts and the plates of plates.json, at the block solves' lowest estimate over peak or above it, an envelope over every row. Since M23.3d (ADR-387) the term is the largest body's, by that body's own nodes and elements: what is joined to it takes joinedMemoryShare. A mesh with hexahedra, a four-node mesh, a run of load cases, and an estimate without the mesh's bodies do not take it.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "PeakMemoryShape".
 */
export interface PeakMemoryShape {
  nodesPerElement: number;
  exponent: number;
  /**
   * The solves the exponent is held to.
   */
  parts: number;
}
/**
 * One model per equation solver a modal run may use (M6.3). A solver without one cannot solve a modal run: CalculiX refuses the iterative solvers on a frequency step (ADR-070), and PaStiX is not measured (ADR-072).
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "ModalSolverModels".
 */
export interface ModalSolverModels {
  pastix?: ModalModel;
  spooles?: ModalModel;
}
/**
 * A modal run's peak memory and job time are a part for the mesh plus a part per mode found: peakMemoryBytes + modes × peakMemoryBytesPerMode, and the same for jobSeconds (M6.3). Each part is a power law in the node count. The largestRatio of peakMemoryBytes and jobSeconds is the worst shortfall of the whole sum among the modal measurements.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "ModalModel".
 */
export interface ModalModel {
  /**
   * The solver and threads the fit was measured with.
   */
  solver: string;
  peakMemoryBytes: PowerLaw3;
  peakMemoryBytesPerMode: PowerLaw4;
  jobSeconds: PowerLaw5;
  jobSecondsPerMode: PowerLaw6;
  /**
   * Smallest and largest node count among the measurements; outside this range the estimate is an extrapolation.
   *
   * @minItems 2
   * @maxItems 2
   */
  fittedNodes: [number, number];
  /**
   * Fewest and most modes among the measurements.
   *
   * @minItems 2
   * @maxItems 2
   */
  fittedModes: [number, number];
  maxElements: MaxElements1;
  maxNodes: MaxNodes;
  hexahedralNodes: HexahedralNodes;
}
/**
 * Peak resident memory of the solver process, the part that does not grow with the modes.
 */
export interface PowerLaw3 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * Peak resident memory added by each mode asked for.
 */
export interface PowerLaw4 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * Wall time of the solve job's billable phase, the part that does not grow with the modes.
 */
export interface PowerLaw5 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * Wall time added by each mode asked for.
 */
export interface PowerLaw6 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * The elements of the largest solid block this solver holds, per element order, on a machine of limitMemoryBytes, which sizes the measurements at the limit (verification/harness/limits.py); a run is judged by the memory its own mesh's degrees of freedom need, not by this count (M24.34, ADR-398): the node count whose fitted peak memory times memoryMargin fits in usableMemoryFraction of it, turned into elements with the nodes per element of the measured mesh nearest it, at most the largest mesh measured, rounded down to a thousand.
 */
export interface MaxElements1 {
  /**
   * Four-node tetrahedra.
   */
  order1: number;
  /**
   * Ten-node tetrahedra.
   */
  order2: number;
}
/**
 * The mesh-size model (M20.11, ADR-242; ADR-210 reading 11): how many elements and nodes a mesh will have before it is generated, from each body's volume, its faces' areas and radii and the sizes the mesh settings give, fitted on the committed part corpus (worker/benchmarks/solver/sizes.json). The estimate card shows the fitted count times each end of the range.
 */
export interface MeshSizeModel {
  /**
   * What the model was fitted on, for people.
   */
  source: string;
  /**
   * The share of the benchmark's meshes whose ratio of measured to fitted lies inside each range; of the meshes of tetrahedra the parts of the corpus, the generated parts and the machined parts count as a third each, however many meshes each has. Of the swept bodies' meshes the range holds fewer, about nine in ten: its high end leaves out those a thin wall or a small feature of the section holds down at a coarse size.
   */
  share: number;
  zones: MeshSizeZones;
  /**
   * The tetrahedra the engine makes in one body at most: over it the mesh job leaves the body's narrow gaps out and meshes it again.
   */
  bodyElementLimit: number;
  order1: MeshSizeOrder;
  order2: MeshSizeOrder1;
}
/**
 * How far small elements reach from a face sized below the largest element (M24.39, ADR-412).
 */
export interface MeshSizeZones {
  /**
   * The depth beside a narrow gap meshed at the gap's own size, in gaps.
   */
  nearGap: number;
  /**
   * How much of a zone lies past its face's edges: its volume is depth times area plus this times perimeter times half the depth squared.
   */
  rim: number;
  /**
   * The growth of the element size per unit of distance from a curved face.
   */
  curveSlope: number;
}
/**
 * Meshes of 4-node tetrahedra.
 */
export interface MeshSizeOrder {
  elements: MeshSizeLaw;
  nodes: MeshSizeLaw;
  /**
   * How many meshes of the corpus the laws were fitted on.
   */
  meshes: number;
  /**
   * The fewest and the most elements among those meshes.
   *
   * @minItems 2
   * @maxItems 2
   */
  fittedElements: [number, number];
}
/**
 * A count as the sum over the bodies of a coefficient times the cells the body's volume holds and one times each of its faces' areas over the face's element size squared, with coefficients for bodies of tetrahedra and for bodies swept into hexahedra. A face of a body of tetrahedra is meshed at the largest element, at its narrow gap over the cells across it where proximity capture is on, or at its radius times curvature capture's angle, whichever is smallest, and the sizes grow from there into the body; a swept body's volume is at the largest element (worker/benchmarks/solver/fit.py, size_features; packages/spec/src/estimator.ts, sizeTerms).
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MeshSizeLaw".
 */
export interface MeshSizeLaw {
  /**
   * Per cell of a body of tetrahedra: its volume over the element size cubed, summed over the sizes in it.
   */
  tetrahedraVolume: number;
  /**
   * Per face area over the element size squared, for a body of tetrahedra.
   */
  tetrahedraArea: number;
  /**
   * Per volume over the element size cubed, for a swept body; 0 for first-order meshes, which are never swept.
   */
  hexahedraVolume: number;
  /**
   * Per face area over the element size squared, for a swept body.
   */
  hexahedraArea: number;
  /**
   * The ratios of measured to fitted at the low and the high end of the share, for bodies of tetrahedra.
   *
   * @minItems 2
   * @maxItems 2
   */
  range: [number, number];
  /**
   * The same for a geometry whose import recorded neither the faces' gaps nor their bends (from before M24.39), each face taken at its body's thickness, twice its volume over its area.
   *
   * @minItems 2
   * @maxItems 2
   */
  rangeWithoutGaps: [number, number];
  /**
   * The same for swept bodies; 1 and 1 for first-order meshes, which are never swept.
   *
   * @minItems 2
   * @maxItems 2
   */
  hexahedraRange: [number, number];
}
/**
 * Second-order meshes: 10-node tetrahedra and, on swept bodies, 20-node hexahedra.
 */
export interface MeshSizeOrder1 {
  elements: MeshSizeLaw;
  nodes: MeshSizeLaw;
  /**
   * How many meshes of the corpus the laws were fitted on.
   */
  meshes: number;
  /**
   * The fewest and the most elements among those meshes.
   *
   * @minItems 2
   * @maxItems 2
   */
  fittedElements: [number, number];
}
/**
 * The engine's mesh job (M23.3b, ADR-381; SPEC 10.4, 4.6): its peak memory and the time it holds its Light slot, by the elements it makes and their order. Memory is fitted on the job measured in a container (the rows of worker/benchmarks/solver/meshjob.py in mesh.json), time on the host benchmark's mesh rows (fit.py's TIME_BENCHMARK). A mesh whose range's low end needs more than the largest Light slot's memory is refused at the estimate (ADR-321 reading 9).
 */
export interface MeshJobModel {
  peakMemoryBytes: MeshJobLaws;
  jobSeconds: MeshJobLaws1;
  /**
   * The smallest and largest element counts each order's memory law was measured on.
   */
  fittedElements: {
    /**
     * @minItems 2
     * @maxItems 2
     */
    order1: [number, number];
    /**
     * @minItems 2
     * @maxItems 2
     */
    order2: [number, number];
  };
  /**
   * What one 20-node hexahedron counts as in second-order tetrahedra, in the job's memory and time: the largest ratio found on the swept block.
   */
  hexahedralElements: number;
}
/**
 * Peak memory of the job, bytes: its own process and the largest of the children it starts one after the other.
 */
export interface MeshJobLaws {
  order1: PowerLaw7;
  order2: PowerLaw7;
}
/**
 * constant + coefficient * nodes ^ exponent, where nodes is the mesh's node count.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "PowerLaw".
 */
export interface PowerLaw7 {
  constant: number;
  coefficient: number;
  exponent: number;
  /**
   * Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
   */
  largestRatio: number;
}
/**
 * Seconds the job holds its Light slot with every slot busy, from its claim to its outcome.
 */
export interface MeshJobLaws1 {
  order1: PowerLaw7;
  order2: PowerLaw7;
}
/**
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MeshSizeModel".
 */
export interface MeshSizeModel1 {
  /**
   * What the model was fitted on, for people.
   */
  source: string;
  /**
   * The share of the benchmark's meshes whose ratio of measured to fitted lies inside each range; of the meshes of tetrahedra the parts of the corpus, the generated parts and the machined parts count as a third each, however many meshes each has. Of the swept bodies' meshes the range holds fewer, about nine in ten: its high end leaves out those a thin wall or a small feature of the section holds down at a coarse size.
   */
  share: number;
  zones: MeshSizeZones;
  /**
   * The tetrahedra the engine makes in one body at most: over it the mesh job leaves the body's narrow gaps out and meshes it again.
   */
  bodyElementLimit: number;
  order1: MeshSizeOrder;
  order2: MeshSizeOrder1;
}
/**
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MeshSizeZones".
 */
export interface MeshSizeZones1 {
  /**
   * The depth beside a narrow gap meshed at the gap's own size, in gaps.
   */
  nearGap: number;
  /**
   * How much of a zone lies past its face's edges: its volume is depth times area plus this times perimeter times half the depth squared.
   */
  rim: number;
  /**
   * The growth of the element size per unit of distance from a curved face.
   */
  curveSlope: number;
}
/**
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MeshSizeOrder".
 */
export interface MeshSizeOrder2 {
  elements: MeshSizeLaw;
  nodes: MeshSizeLaw;
  /**
   * How many meshes of the corpus the laws were fitted on.
   */
  meshes: number;
  /**
   * The fewest and the most elements among those meshes.
   *
   * @minItems 2
   * @maxItems 2
   */
  fittedElements: [number, number];
}
/**
 * Laws of the engine's mesh job in elements, by element order: constant + coefficient * elements ^ exponent. A 20-node hexahedron counts as hexahedralElements second-order tetrahedra.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MeshJobModel".
 */
export interface MeshJobModel1 {
  peakMemoryBytes: MeshJobLaws;
  jobSeconds: MeshJobLaws1;
  /**
   * The smallest and largest element counts each order's memory law was measured on.
   */
  fittedElements: {
    /**
     * @minItems 2
     * @maxItems 2
     */
    order1: [number, number];
    /**
     * @minItems 2
     * @maxItems 2
     */
    order2: [number, number];
  };
  /**
   * What one 20-node hexahedron counts as in second-order tetrahedra, in the job's memory and time: the largest ratio found on the swept block.
   */
  hexahedralElements: number;
}
/**
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "MeshJobLaws".
 */
export interface MeshJobLaws2 {
  order1: PowerLaw7;
  order2: PowerLaw7;
}
/**
 * One model per equation solver a run can use (ADR-063), keyed as SimulationSpec's solver.
 *
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "SolverModels".
 */
export interface SolverModels1 {
  pastix: AnalysisModel;
  spooles: AnalysisModel;
  iterative_cholesky: AnalysisModel;
  iterative_scaling: AnalysisModel;
}
/**
 * This interface was referenced by `EstimatorTable`'s JSON-Schema
 * via the `definition` "JobSecondsByOrder".
 */
export interface JobSecondsByOrder2 {
  order1: PowerLaw1;
  order2: PowerLaw2;
}

export const validateEstimatorTable = validator<EstimatorTable>(schema);
export const validateMeshSizeModel = validator<MeshSizeModel>(schema, "MeshSizeModel");
export const validateMeshSizeZones = validator<MeshSizeZones>(schema, "MeshSizeZones");
export const validateMeshSizeOrder = validator<MeshSizeOrder>(schema, "MeshSizeOrder");
export const validateMeshJobModel = validator<MeshJobModel>(schema, "MeshJobModel");
export const validateMeshJobLaws = validator<MeshJobLaws>(schema, "MeshJobLaws");
export const validateMeshSizeLaw = validator<MeshSizeLaw>(schema, "MeshSizeLaw");
export const validateSolverModels = validator<SolverModels>(schema, "SolverModels");
export const validateModalSolverModels = validator<ModalSolverModels>(schema, "ModalSolverModels");
export const validateModalModel = validator<ModalModel>(schema, "ModalModel");
export const validateAnalysisModel = validator<AnalysisModel>(schema, "AnalysisModel");
export const validatePeakMemoryShape = validator<PeakMemoryShape>(schema, "PeakMemoryShape");
export const validateJobSecondsByOrder = validator<JobSecondsByOrder>(schema, "JobSecondsByOrder");
export const validateMaxElements = validator<MaxElements>(schema, "MaxElements");
export const validateMaxNodes = validator<MaxNodes>(schema, "MaxNodes");
export const validateHexahedralNodes = validator<HexahedralNodes>(schema, "HexahedralNodes");
export const validatePowerLaw = validator<PowerLaw>(schema, "PowerLaw");
