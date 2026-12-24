// SPDX-License-Identifier: AGPL-3.0-or-later
// The run estimator's coefficients (../estimator.json, ADR-049), checked against their
// schema when first imported, and the memory and time they predict for a mesh with each
// equation solver; and the largest model each solver takes, by the memory its degrees of freedom
// need with that solver and analysis (M24.34, ADR-398; ADR-063's element limits before it). Since
// M6.3 a modal run has a model of its own, with a part per mode, for the solvers that may solve
// it. Since M20.50 (ADR-292) a node of a body of 20-node hexahedra counts as the tetrahedral nodes
// it was measured to need, in the estimate and in the limits. Pure: the fit per machine size is
// the API's (apps/api/src/billing/estimate.ts).

import table from "../estimator.json";
import {
  type AnalysisModel,
  type EstimatorTable,
  type MeshSizeLaw,
  type MeshSizeZones,
  type ModalModel,
  type PowerLaw,
  validateEstimatorTable,
} from "./generated/estimator";
import type { AnalysisType, ElementOrder, MeshBody, MeshQuality, SimulationSpec, Solver } from "./generated/simulation";

/** The solver of every analysis but a modal one (`defaultSolver`), where the setup names none. */
export const DEFAULT_SOLVER: Solver = "pastix";

/** Every solver a run can use, in the order the setup offers them. */
export const SOLVERS: readonly Solver[] = ["pastix", "spooles", "iterative_cholesky", "iterative_scaling"];

/** What each solver is called in the app and the report. */
export const SOLVER_LABELS: Record<Solver, string> = {
  pastix: "PaStiX",
  spooles: "SPOOLES",
  iterative_cholesky: "Iterative Cholesky",
  iterative_scaling: "Iterative scaling",
};

/** The iterative solvers, which are not verified to the 0.1 percent checks (ADR-063). */
export function isIterative(solver: Solver): boolean {
  return solver === "iterative_cholesky" || solver === "iterative_scaling";
}

/** The accuracy note shown wherever an iterative solver is chosen or was used (ADR-063). */
export const ITERATIVE_ACCURACY_NOTE =
  "Iterative solvers stop at a fixed relative residual of 1e-4 in CalculiX 2.21. On the verification cases their results were up to about 0.5 percent off, while PaStiX and SPOOLES are verified to 0.1 percent.";

/**
 * The equation solver a setup gets without asking (SPEC 10.1): the first its analysis may use,
 * PaStiX for a static or thermal run and SPOOLES for a modal one, which PaStiX cannot be relied
 * on for (ADR-072).
 */
export function defaultSolver(spec: Pick<SimulationSpec, "analysis" | "modes">): Solver {
  return runSolvers(specRunKind(spec))[0] ?? DEFAULT_SOLVER;
}

/**
 * The solver a setup is solved with: the one it names, or its analysis's own where it names none
 * (M22.28, ADR-410). A run's frozen spec always names it.
 */
export function specSolver(spec: Pick<SimulationSpec, "analysis" | "modes" | "solver">): Solver {
  return spec.solver ?? defaultSolver(spec);
}

/** What a run solves, as far as the estimate is concerned. */
export interface RunKind {
  analysis: AnalysisType;
  /** Modes a modal run finds; ignored for other analyses. */
  modes?: number | null;
  /**
   * The load cases a linear static run solves, one static step each (M21.4, ADR-317); absent,
   * null or 1 for one. Each step is a solve of its own on the same matrix, so the time is that
   * many times one step's and the memory one step's.
   */
  loadCases?: number | null;
}

/** A linear static run: the estimate of a spec that says nothing else. */
export const STATIC_RUN: RunKind = { analysis: "linear_static" };

/** The most modes a modal setup may ask for (simulation.schema.json). */
export const MAX_MODES = 100;

/**
 * What a spec's run solves. A modal setup with no number of modes yet counts the most; a linear
 * static one with load cases (M21.4) one step per case.
 */
export function specRunKind(spec: Pick<SimulationSpec, "analysis" | "modes"> & Partial<Pick<SimulationSpec, "loadCases">>): RunKind {
  if (spec.analysis === "modal") return { analysis: "modal", modes: spec.modes ?? MAX_MODES };
  const cases = spec.analysis === "linear_static" ? (spec.loadCases?.length ?? 0) : 0;
  return cases > 1 ? { analysis: spec.analysis, loadCases: cases } : { analysis: spec.analysis };
}

/**
 * The threads of the slot an estimate is for (M23.3a, ADR-379): a Standard slot's, which the
 * time laws are fitted on, or one, as a Quick or Light slot runs the solver.
 */
export type SlotThreads = "standard" | "one";

/** A static job's seconds for `steps` steps: the law's constant once, its growing part `steps` times. */
function stepsSeconds(law: PowerLaw, nodes: number, steps: number): number {
  return law.constant + steps * (powerLaw(law, nodes) - law.constant);
}

/** The static steps a run of `kind` solves: one per load case, at least one. */
export function runSteps(kind: RunKind): number {
  return kind.analysis === "linear_static" ? Math.max(1, kind.loadCases ?? 1) : 1;
}

type Model = { kind: "static"; model: AnalysisModel } | { kind: "modal"; model: ModalModel; modes: number };

/**
 * The fitted model for a run, or null when `solver` cannot solve it (a modal run with a solver
 * the table has no modal model for). Thermal runs use the linear static model (ADR-064); a steady
 * thermal run's memory is a share of it where the model has one (memoryShare, ADR-384), its time
 * the static law's, which is high for one unknown a node, the safe side.
 */
function modelFor(solver: Solver, kind: RunKind, estimator: EstimatorTable): Model | null {
  if (kind.analysis !== "modal") return { kind: "static", model: estimator.analyses.linear_static[solver] };
  const model = estimator.analyses.modal[solver as keyof EstimatorTable["analyses"]["modal"]];
  return model === undefined ? null : { kind: "modal", model, modes: kind.modes ?? MAX_MODES };
}

/** modelFor, for a solver known to solve a run of `kind`. */
function solvedBy(solver: Solver, kind: RunKind, estimator: EstimatorTable): Model {
  const found = modelFor(solver, kind, estimator);
  if (found === null) throw new RangeError(runSolverProblem(solver, kind, estimator) ?? "no model");
  return found;
}

/** The solvers a run of `kind` may use, in the order the setup offers them. */
export function runSolvers(kind: RunKind = STATIC_RUN, estimator: EstimatorTable = estimatorTable): Solver[] {
  return SOLVERS.filter((solver) => modelFor(solver, kind, estimator) !== null);
}

/**
 * Why `solver` cannot solve a run of `kind`, in plain language with what to do; null when it
 * can. Pre-run validation gives its own reasons for the same setups; this one is for the
 * estimate of a solver choice.
 */
export function runSolverProblem(
  solver: Solver,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): string | null {
  if (modelFor(solver, kind, estimator) !== null) return null;
  const others = runSolvers(kind, estimator).map((other) => SOLVER_LABELS[other]);
  return `${SOLVER_LABELS[solver]} cannot solve a modal analysis. Choose ${others.join(" or ")} as the equation solver.`;
}

export function checkEstimatorTable(raw: unknown, source = "packages/spec/estimator.json"): EstimatorTable {
  const checked = validateEstimatorTable(raw);
  if (!checked.ok) {
    throw new Error(`${source} does not match its schema: ${checked.errors.join("; ")}`);
  }
  for (const [analysis, models] of Object.entries(checked.value.analyses)) {
    for (const [solver, model] of Object.entries(models as Record<string, { fittedNodes: number[] }>)) {
      const [low, high] = model.fittedNodes;
      if (low === undefined || high === undefined || low > high) {
        throw new Error(
          `${source}: ${analysis} ${solver}'s fittedNodes must be the smallest then the largest node count.`,
        );
      }
    }
  }
  return checked.value;
}

export const estimatorTable: EstimatorTable = checkEstimatorTable(table);

/** constant + coefficient × nodes ^ exponent. */
export function powerLaw(term: PowerLaw, nodes: number): number {
  return term.constant + term.coefficient * nodes ** term.exponent;
}

/**
 * A mesh's nodes, with those of its bodies of 20-node hexahedra (M20.50, ADR-292), which the
 * estimate counts by what they were measured to need. A bare node count is a tetrahedral mesh's.
 */
export interface MeshNodes {
  nodes: number;
  hexahedralNodes: number;
  /**
   * The body of the mesh with the most nodes, and its elements (M23.3c, ADR-384; M23.3d, ADR-387):
   * the whole mesh where it has one body; no nodes where it has several and its record does not
   * say how many each has. Absent where the bodies are not known (a node count alone, a mesh whose
   * record lists none): the estimate takes the memory law whole.
   */
  largestBody?: BodyCounts;
}

/** A body's nodes, the ones it shares with others included, and its elements. */
export interface BodyCounts {
  nodes: number;
  elements: number;
}

/** A mesh as the limits count it (M20.50, ADR-292). */
export interface MeshCounts {
  order: ElementOrder;
  /** Every element, tetrahedra and 20-node hexahedra. */
  elements: number;
  /** Every node. */
  nodes: number;
  /**
   * Its 20-node hexahedra and the nodes of the bodies they fill; absent or null for a mesh of
   * tetrahedra. `recorded` is false for a mesh made before M20.50 whose record does not say which
   * nodes are the hexahedra's, so that every node is counted as theirs.
   */
  hexahedra?: { elements: number; nodes: number; recorded?: boolean } | null;
  /** Its body with the most nodes (MeshNodes.largestBody; M23.3d, ADR-387). */
  largestBody?: BodyCounts;
}

/**
 * A stored mesh's counts (M20.50): its hexahedra from its summary's bodies (M20.8a), with their
 * nodes since M20.50. A mesh with hexahedra made before that does not say which nodes are theirs,
 * so every node is counted as hexahedral, the safe side.
 */
export function meshCounts(mesh: {
  order: ElementOrder;
  elementCount: number;
  nodeCount: number;
  quality?: Pick<MeshQuality, "bodies"> | null;
}): MeshCounts {
  const bodies = mesh.quality?.bodies ?? [];
  const hexahedral = bodies.filter((body) => body.element === "C3D20");
  const counts: MeshCounts = {
    order: mesh.order,
    elements: mesh.elementCount,
    nodes: mesh.nodeCount,
    ...(bodies.length > 0 ? { largestBody: largestBody(bodies, mesh) } : {}),
  };
  if (hexahedral.length === 0) return counts;
  const elements = hexahedral.reduce((sum, body) => sum + body.elements, 0);
  const recorded = hexahedral.every((body) => body.nodes !== undefined);
  const nodes = recorded
    ? Math.min(hexahedral.reduce((sum, body) => sum + (body.nodes ?? 0), 0), mesh.nodeCount)
    : mesh.nodeCount;
  return { ...counts, hexahedra: { elements, nodes, ...(recorded ? {} : { recorded: false }) } };
}

/** The body with the most nodes of a mesh's record (MeshNodes.largestBody). */
function largestBody(bodies: readonly MeshBody[], mesh: { elementCount: number; nodeCount: number }): BodyCounts {
  if (bodies.length === 1) return { nodes: mesh.nodeCount, elements: mesh.elementCount };
  let largest: BodyCounts = { nodes: 0, elements: 0 };
  for (const { nodes, elements } of bodies) {
    if (nodes === undefined) return { nodes: 0, elements: 0 };
    if (nodes > largest.nodes) largest = { nodes, elements };
  }
  return largest;
}

/** A mesh's nodes as the estimate takes them. */
export function meshNodes(mesh: Pick<MeshCounts, "nodes" | "hexahedra" | "largestBody">): MeshNodes {
  return {
    nodes: mesh.nodes,
    hexahedralNodes: mesh.hexahedra?.nodes ?? 0,
    ...(mesh.largestBody !== undefined ? { largestBody: mesh.largestBody } : {}),
  };
}

/**
 * The share of a static memory law's growing part a run of `kind` on `nodes` is estimated at
 * (M23.3c, ADR-384; M23.3d, ADR-387). A steady thermal run solves one unknown a node, so its matrix
 * is about a ninth of a structural run's, its memory somewhat more: the model's
 * `steadyThermalMemoryShare`. A structural run takes what its mesh needs (`meshShare`), a
 * thermal stress run, which solves its temperatures and its stresses in one process, that times
 * the model's `thermalStressMemoryShare`, and a run of several load cases, each a step of its own,
 * that times `loadCasesMemoryShare`.
 */
export function memoryShare(model: AnalysisModel, nodes: MeshNodes, order: ElementOrder, kind: RunKind): number {
  if (kind.analysis === "steady_thermal") return model.steadyThermalMemoryShare ?? 1;
  const steps = runSteps(kind);
  const share = meshShare(model, nodes, order, steps) * (steps > 1 ? (model.loadCasesMemoryShare ?? 1) : 1);
  return kind.analysis === "thermal_stress" ? share * (model.thermalStressMemoryShare ?? 1) : share;
}

/**
 * The share a mesh of ten-node tetrahedra alone needs in a structural run. Its largest body, with
 * more nodes per element than the block the law was fitted on, fills in less in a run of one step:
 * `peakMemoryShape`'s (nodes per element / nodesPerElement) ^ -exponent of its own part of the law.
 * What the bodies joined to it add, bonded or sharing faces, takes `joinedMemoryShare`: thin plates
 * on each other fill in as one thick part, however slender each is. So a mesh of one body takes the
 * shape term alone, and one of many equal bodies the joined share. Every other mesh, and one whose
 * bodies are not known: 1.
 */
function meshShare(model: AnalysisModel, mesh: MeshNodes, order: ElementOrder, steps: number): number {
  const body = mesh.largestBody;
  if (order !== 2 || mesh.hexahedralNodes > 0 || body === undefined || mesh.nodes === 0) return 1;
  const joined = model.joinedMemoryShare ?? 1;
  const part = (body.nodes / mesh.nodes) ** model.peakMemoryBytes.exponent;
  return joined - (joined - (steps > 1 ? 1 : shapeShare(model.peakMemoryShape, body))) * part;
}

/** `peakMemoryShape`'s share for a body alone; 1 without the term or no more slender than the block. */
function shapeShare(shape: AnalysisModel["peakMemoryShape"], body: BodyCounts): number {
  if (shape === undefined || body.elements === 0) return 1;
  const perElement = body.nodes / body.elements;
  return perElement <= shape.nodesPerElement ? 1 : (perElement / shape.nodesPerElement) ** -shape.exponent;
}

/** constant + share × (the law − constant): a share of a law's growing part. */
function sharedLaw(term: PowerLaw, nodes: number, share: number): number {
  return term.constant + share * (powerLaw(term, nodes) - term.constant);
}

/**
 * The node count a solve of `nodes` is estimated at, for its memory or its time: the mesh's
 * other nodes, plus each hexahedral node times what it was measured to count as with this solver
 * (estimator.json's hexahedralNodes, ADR-292). A tetrahedral mesh's own node count.
 */
function countedNodes(nodes: MeshNodes, weights: { memory: number; time: number }, use: "memory" | "time"): number {
  return nodes.nodes - nodes.hexahedralNodes + weights[use] * nodes.hexahedralNodes;
}

function checkedNodes(nodes: number | MeshNodes): MeshNodes {
  const found = typeof nodes === "number" ? { nodes, hexahedralNodes: 0 } : nodes;
  const body = found.largestBody ?? { nodes: 0, elements: 0 };
  for (const count of [found.nodes, found.hexahedralNodes, body.nodes, body.elements]) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`a node count must be a whole number, 0 or more, not ${count}`);
    }
  }
  if (body.nodes > found.nodes) {
    throw new RangeError(`a mesh of ${found.nodes} nodes cannot have ${body.nodes} in one body`);
  }
  if (found.hexahedralNodes > found.nodes) {
    throw new RangeError(`a mesh of ${found.nodes} nodes cannot have ${found.hexahedralNodes} in its hexahedra`);
  }
  return found;
}

export interface MeshEstimate {
  /** Fitted peak memory of the solver, bytes, rounded up. */
  memoryBytes: number;
  /** Fitted billable time of the solve job, whole seconds, rounded up. */
  seconds: number;
  /** The mesh has more nodes than any the fit was measured on. */
  extrapolated: boolean;
}

/**
 * What a solve of a mesh with `nodes` nodes of element `order` is fitted to need with `solver`:
 * a linear static one unless `kind` says otherwise. The static job time is fitted per element
 * order (M8.9), and counted once per load case (M21.4); memory, and a modal run's model, are for
 * both orders. A mesh with 20-node
 * hexahedra is estimated at its other nodes plus its hexahedral nodes times what each was
 * measured to count as, one figure for memory and one for time (M20.50, ADR-292). Throws when
 * `solver` cannot solve a run of `kind` (runSolverProblem says why).
 */
export function estimateMesh(
  nodes: number | MeshNodes,
  order: ElementOrder,
  solver: Solver = DEFAULT_SOLVER,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
  threads: SlotThreads = "standard",
): MeshEstimate {
  const counted = checkedNodes(nodes);
  const found = solvedBy(solver, kind, estimator);
  const memoryNodes = countedNodes(counted, found.model.hexahedralNodes, "memory");
  const timeNodes = countedNodes(counted, found.model.hexahedralNodes, "time");
  if (found.kind === "static") {
    const { model } = found;
    // A slot of one thread runs the solver on one (M23.3a, ADR-379): its one-thread laws, where
    // the solver has them; a solver without them runs on one thread in a Standard slot too.
    const laws = threads === "one" ? (model.jobSecondsOneThreadByOrder ?? model.jobSecondsByOrder) : model.jobSecondsByOrder;
    return {
      memoryBytes: Math.ceil(sharedLaw(model.peakMemoryBytes, memoryNodes, memoryShare(model, counted, order, kind))),
      // One solve per load case (M21.4, ADR-317): the fit is a job of one step, so a job of
      // several counts the part that grows with the mesh that many times, the safe side. The
      // law's constant is the time the job holds its slot however small its mesh (ADR-379),
      // which a job pays once whatever its steps.
      seconds: Math.ceil(stepsSeconds(order === 1 ? laws.order1 : laws.order2, timeNodes, runSteps(kind))),
      extrapolated: memoryNodes > model.fittedNodes[1],
    };
  }
  const { model, modes } = found;
  return {
    memoryBytes: Math.ceil(
      powerLaw(model.peakMemoryBytes, memoryNodes) + modes * powerLaw(model.peakMemoryBytesPerMode, memoryNodes),
    ),
    seconds: Math.ceil(powerLaw(model.jobSeconds, timeNodes) + modes * powerLaw(model.jobSecondsPerMode, timeNodes)),
    extrapolated: memoryNodes > model.fittedNodes[1] || modes > model.fittedModes[1],
  };
}

/**
 * Whether a machine with `memoryBytes` of memory holds a solve fitted to peak at `peakBytes`:
 * the peak times the margin must fit in the share of the memory the solver may use.
 */
export function memoryFits(peakBytes: number, memoryBytes: number, estimator: EstimatorTable = estimatorTable): boolean {
  return peakBytes * estimator.memoryMargin <= memoryBytes * estimator.usableMemoryFraction;
}

/**
 * What one node of a body of 20-node hexahedra counts as in nodes of tetrahedra with `solver`, in
 * solver memory (M20.50, ADR-292). Throws when `solver` cannot solve a run of `kind`.
 */
export function hexahedralNodeWeight(
  solver: Solver,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): number {
  return solvedBy(solver, kind, estimator).model.hexahedralNodes.memory;
}

/**
 * Unknowns per node in a run of `analysis` (SPEC 10.3): one temperature in a steady-state thermal
 * run, three displacements otherwise. A thermal stress run solves its temperatures and then its
 * displacements, so the larger of the two, three, is what it needs (the statistics count it so).
 */
export function dofsPerNode(analysis: AnalysisType): number {
  return analysis === "steady_thermal" ? 1 : 3;
}

/**
 * The most memory a run of `kind` may be estimated to need with `solver`, whatever the machine
 * holds (M24.34, ADR-398): the fitted memory of the largest model the solver's memory was fitted on
 * (`fittedNodes`), a modal run's with its own modes. It is the largest PaStiX and SPOOLES were
 * measured to solve; the iterative solvers solved larger ones (ADR-048), which needed more memory
 * than the law gives there, so theirs is held to what the law is known for. The size a direct
 * solver fails at is that of its factor, not of the mesh: PaStiX counts the factor's entries in
 * 32-bit whole numbers, and it solved a solid block of 238,391 nodes and crashed on one of 331,000
 * with memory to spare (ADR-048). The memory follows the factor, so a slender part, whose factor is
 * smaller, may have more degrees of freedom than a solid block, and a thermal run, with one unknown
 * a node, several times the nodes. Throws when `solver` cannot solve a run of `kind`.
 */
export function solverCeilingBytes(
  solver: Solver,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): number {
  const found = solvedBy(solver, kind, estimator);
  const largest = found.model.fittedNodes[1];
  const memory = powerLaw(found.model.peakMemoryBytes, largest);
  return Math.ceil(found.kind === "static" ? memory : memory + found.modes * powerLaw(found.model.peakMemoryBytesPerMode, largest));
}

/** A mesh as a run's size is judged by: its nodes as the estimate takes them, and its elements. */
export interface SolveMesh {
  nodes: number | MeshNodes;
  order: ElementOrder;
  elements: number;
}

/** What a run may take beside the solver's own ceiling; each left out is not held. */
export interface SolveRoom {
  /** The most estimated solve time, seconds. */
  seconds?: number;
  /** The memory of the machine or slot (memoryFits). */
  memoryBytes?: number;
  /** The threads the time is estimated on. */
  threads?: SlotThreads;
}

/**
 * The run whose memory stands for the largest factor a run of `kind` makes, for the solver's
 * ceiling: one static step for several load cases and for a thermal stress run, whose further memory
 * is of the steps beside it and not of a larger matrix.
 */
function factorKind(kind: RunKind): RunKind {
  return kind.analysis === "linear_static" || kind.analysis === "thermal_stress" ? STATIC_RUN : kind;
}

/** Whether a run of `kind` on `nodes` is within the solver's ceiling and the room it is given. */
export function withinRoom(
  nodes: MeshNodes,
  order: ElementOrder,
  solver: Solver,
  kind: RunKind,
  room: SolveRoom,
  estimator: EstimatorTable = estimatorTable,
): boolean {
  const estimate = estimateMesh(nodes, order, solver, kind, estimator, room.threads);
  return (
    estimateMesh(nodes, order, solver, factorKind(kind), estimator).memoryBytes <= solverCeilingBytes(solver, kind, estimator) &&
    (room.seconds === undefined || estimate.seconds <= room.seconds) &&
    (room.memoryBytes === undefined || memoryFits(estimate.memoryBytes, room.memoryBytes, estimator))
  );
}

/** `mesh` with `nodes` nodes in its own proportions: its hexahedra's share and its largest body's. */
function resized(mesh: MeshNodes, nodes: number): MeshNodes {
  const part = (count: number) => Math.round((count * nodes) / mesh.nodes);
  const body = mesh.largestBody;
  return {
    nodes,
    hexahedralNodes: Math.min(part(mesh.hexahedralNodes), nodes),
    ...(body === undefined ? {} : { largestBody: { nodes: Math.min(part(body.nodes), nodes), elements: part(body.elements) } }),
  };
}

/** About how large a model may be, in words' figures: rounded down to two significant ones. */
export interface ModelSize {
  dofs: number;
  elements: number;
}

/**
 * About the largest model like `mesh` that a run of `kind` with `solver` may solve in `room` (SPEC
 * 4.6, 10.4; M24.34, ADR-398): the most nodes in the mesh's own proportions (its nodes per element,
 * its hexahedra's share, its largest body's) whose estimated memory is within the solver's ceiling
 * and the room's memory and whose estimated time is within the room's, found by halving, as degrees
 * of freedom and as elements. Rounded down to two significant figures, so that it never overstates
 * what fits, and never under a mesh that fits: a mesh that does not fit always has more than this,
 * and one that does never does. Zeros when not even a small mesh fits. Throws when `solver` cannot
 * solve a run of `kind`.
 */
export function largestModel(
  mesh: SolveMesh,
  solver: Solver,
  kind: RunKind = STATIC_RUN,
  room: SolveRoom = {},
  estimator: EstimatorTable = estimatorTable,
): ModelSize {
  const own = checkedNodes(mesh.nodes);
  if (own.nodes === 0) return { dofs: 0, elements: 0 };
  const fits = (nodes: MeshNodes) => withinRoom(nodes, mesh.order, solver, kind, room, estimator);
  const ownFits = fits(own);
  let low = ownFits ? own.nodes : 0;
  let high = own.nodes;
  while (low === high) {
    high *= 2;
    if (fits(resized(own, high))) low = high;
  }
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(resized(own, middle))) low = middle;
    else high = middle;
  }
  const perNode = dofsPerNode(kind.analysis);
  const about = (largest: number, count: number) => Math.max(roughCountDown(largest), ownFits ? count : 0);
  return {
    dofs: about(low * perNode, own.nodes * perNode),
    elements: about((mesh.elements * low) / own.nodes, mesh.elements),
  };
}

/**
 * A small mesh in the proportions of the stocky block of tetrahedra the solver's laws were measured
 * on, in elements of `order`: what a size given without a mesh is for (largestModel). Throws when
 * `solver` cannot solve a run of `kind`.
 */
export function solidBlock(
  solver: Solver,
  order: ElementOrder,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): SolveMesh {
  const { maxNodes, maxElements } = solvedBy(solver, kind, estimator).model;
  const key = order === 1 ? "order1" : "order2";
  return { nodes: Math.round(maxNodes[key] / 100), order, elements: Math.round(maxElements[key] / 100) };
}

/**
 * The solver a run is solved with again when its own crashes (M12.2, ADR-108): SPOOLES for a
 * PaStiX run whose mesh SPOOLES takes on the limits' machine (`limitMemoryBytes`), since both give
 * the same answers (ADR-048); null for any other run.
 */
export function fallbackSolver(
  solver: Solver,
  mesh: MeshCounts,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): Solver | null {
  if (solver !== "pastix" || runSolverProblem("spooles", kind, estimator) !== null) return null;
  const room = { memoryBytes: estimator.limitMemoryBytes };
  return withinRoom(meshNodes(mesh), mesh.order, "spooles", kind, room, estimator) ? "spooles" : null;
}

/** A count rounded down to two significant figures: "about N" that never overstates what fits. */
export function roughCountDown(count: number): number {
  if (!(count >= 1)) return 0;
  const step = 10 ** Math.max(Math.floor(Math.log10(count)) - 1, 0);
  return Math.floor(count / step) * step;
}

/** The limits' machine memory as people say it: "17 GB". */
export function limitMemoryText(estimator: EstimatorTable = estimatorTable): string {
  return `${Math.round(estimator.limitMemoryBytes / 2 ** 30)} GB`;
}

/**
 * hexahedralNodeWeight as people read it (M20.50): one decimal, rounded up, so the words never
 * understate it.
 */
export function hexahedralNodeWeightText(
  solver: Solver,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): string {
  return (Math.ceil(hexahedralNodeWeight(solver, kind, estimator) * 10 - 1e-9) / 10).toFixed(1);
}

/**
 * Why `mesh` is too large for `solver` in a run of `kind`, in plain language with what to do; null
 * when the solver takes it, or when it cannot solve a run of `kind` at all (pre-run validation says
 * so). The size is the model's degrees of freedom, weighed by the memory they are estimated to need
 * with the solver and the analysis (M24.34, ADR-398; the element count alone before it, ADR-063):
 * at most the solver's ceiling, and, where `memoryBytes` is given, what a machine of that memory
 * holds. A run also has to fit a lane of the server it runs on, by time and memory, which the
 * server judges with the slots it has (SPEC 10.4).
 */
export function solverLimitProblem(
  solver: Solver,
  mesh: MeshCounts,
  kind: RunKind = STATIC_RUN,
  memoryBytes?: number,
  estimator: EstimatorTable = estimatorTable,
): string | null {
  if (runSolverProblem(solver, kind, estimator) !== null) return null;
  const room: SolveRoom = memoryBytes === undefined ? {} : { memoryBytes };
  const model: SolveMesh = { nodes: meshNodes(mesh), order: mesh.order, elements: mesh.elements };
  const takes = (other: Solver) => withinRoom(meshNodes(mesh), mesh.order, other, kind, room, estimator);
  if (takes(solver)) return null;
  const count = (n: number) => n.toLocaleString("en-US");
  const about = (other: Solver) => `about ${count(largestModel(model, other, kind, room, estimator).dofs)}`;
  const perNode = dofsPerNode(kind.analysis);
  const others = runSolvers(kind, estimator).filter(takes);
  const hexahedra = mesh.hexahedra?.elements ?? 0;
  const tetrahedra = Math.max(mesh.elements - hexahedra, 0);
  // A mixed mesh made before M20.50 has every node counted as a hexahedron's, its tetrahedra's
  // too (meshCounts): the safe side, which meshing again makes exact.
  const unrecorded = mesh.hexahedra?.recorded === false && tetrahedra > 0;
  const weight =
    hexahedra > 0
      ? ` A node of a hexahedron needs about ${hexahedralNodeWeightText(solver, kind, estimator)} times the solver memory of ` +
        "a node of a tetrahedron, so a mesh with hexahedra may have fewer."
      : "";
  const before = unrecorded
    ? ` The mesh was made before each body's nodes were recorded, so all its ${count(mesh.nodes)} nodes are ` +
      "counted as a hexahedron's; generating it again counts it exactly."
    : "";
  const modal = kind.analysis === "modal";
  const what = unrecorded ? "Generate the mesh again or make it coarser" : "Make the mesh coarser";
  // 4-node elements only for a steady-state thermal run: a structural one refuses them (M20.13a).
  const switchOrder = mesh.order === 2 && kind.analysis === "steady_thermal" && hexahedra === 0 ? ", use 4-node elements" : "";
  // Only where one mode would let the model run: the ceiling is worked out with the run's own modes,
  // so over it fewer change nothing, while they need less of a machine's memory.
  const fewer = modal && withinRoom(meshNodes(mesh), mesh.order, solver, { ...kind, modes: 1 }, room, estimator) ? ", ask for fewer modes" : "";
  const choose = others.length > 0 ? `, or choose a solver that takes it: ${others.map((s) => `${SOLVER_LABELS[s]} (up to ${about(s)})`).join(", ")}` : "";
  return (
    `The model has ${count(mesh.nodes * perNode)} degrees of freedom (${count(mesh.nodes)} nodes, ${perNode} each). ` +
    `${SOLVER_LABELS[solver]} takes up to ${about(solver)} for a model like this one` +
    `${modal ? ` with ${kind.modes ?? MAX_MODES} modes` : ""}` +
    `${memoryBytes === undefined ? ", by the memory of the largest model its estimate was measured on" : ` on a ${Math.round(memoryBytes / 2 ** 30)} GB machine`}.` +
    `${weight}${before} ${what}${switchOrder}${fewer}${choose}.`
  );
}

/** A body as the mesh-size model sees it (M20.11, ADR-242), in SI units. */
export interface SizedBody {
  tag: number;
  /** Cubic metres. */
  volume: number;
  /** The summed area of its faces, square metres. */
  area: number;
  /** True when the mesh will sweep it into 20-node hexahedra. */
  swept: boolean;
}

/** A face as the mesh-size model sees it, in SI units. */
export interface SizedFace {
  /** Square metres. */
  area: number;
  /** The summed length of its edges; without it, a square's of the same area. */
  perimeter?: number;
  /** Its radius: a cylinder's, sphere's or torus's, or the one that stands for its bends (TopologyFace.bendRadius). */
  radius?: number | null;
  /** The narrowest thin wall or slot beside it (TopologyFace.gap); null when it has none. */
  gap?: number | null;
  bodies: readonly number[];
}

/** The four terms of the mesh-size model, each a count of cells (unitless). */
export interface SizeTerms {
  tetrahedraVolume: number;
  tetrahedraArea: number;
  hexahedraVolume: number;
  hexahedraArea: number;
}

/** A body's terms, and those it has once the mesh job has left its narrow gaps out; null where it has none. */
export interface BodySizeTerms {
  tag: number;
  terms: SizeTerms;
  withoutGaps: SizeTerms | null;
}

/** What of the sizing set the terms follow: the minimum size and the growth, proximity capture's cells across a gap, and curvature capture's angle. */
export interface SizeCapture {
  /** Elements across a thin wall when proximity capture is on; null when it is off. */
  cellsAcross: number | null;
  /** Curvature capture's angle in degrees; null when it is off. */
  curvatureAngle: number | null;
  /** The smallest element of the sizing set, metres; none without it. */
  minSize?: number;
  /** How fast the element size grows from a narrow gap, per unit of distance; the mechanical preset's by default. */
  growthSlope?: number;
}

/** The sizes gradedCells sums a body's volume over, evenly on a log scale (fit.py's SIZE_STEPS). */
const SIZE_STEPS = 60;
/** The growth between neighbouring elements less one, of the mechanical preset (SPEC 4.1). */
const MECHANICAL_SLOPE = 0.5;

/** A face near which a body's elements are smaller: the size on it, and the gap that gives it, if one does. */
interface FineFace {
  area: number;
  perimeter: number;
  size: number;
  gap: number | null;
}

/**
 * The cells a body of `volume` holds where its elements are `maxSize` large but near `faces`
 * smaller (M24.39, ADR-412), as worker/benchmarks/solver/fit.py's `graded_cells` works them out:
 * the volume meshed at a size of at most s is the sum over the faces of the layer in which the
 * size grows from the face's own to s, no more than the body, and each size's share of the volume
 * over the size cubed is summed over SIZE_STEPS sizes.
 */
function gradedCells(volume: number, faces: readonly FineFace[], maxSize: number, growthSlope: number, zones: MeshSizeZones): number {
  const lowest = faces.reduce((least, face) => Math.min(least, face.size), maxSize);
  if (lowest >= maxSize) return volume / maxSize ** 3;
  const ratio = (maxSize / lowest) ** (1 / (SIZE_STEPS - 1));
  let cells = 0;
  let held = 0;
  let before = lowest;
  for (let k = 0; k < SIZE_STEPS; k += 1) {
    const size = lowest * ratio ** k;
    let within = 0;
    for (const face of faces) {
      if (size < face.size * (1 - 1e-9)) continue;
      const slope = face.gap === null ? zones.curveSlope : growthSlope;
      const depth = Math.max(size - face.size, 0) / slope + (face.gap === null ? 0 : zones.nearGap * face.gap);
      within += depth * (face.area + (zones.rim * face.perimeter * depth) / 2);
    }
    within = Math.min(Math.max(within, held), volume);
    cells += (within - held) / (before * size) ** 1.5;
    held = within;
    before = size;
  }
  return cells + (volume - held) / maxSize ** 3;
}

/**
 * The terms of the mesh-size model for `bodies` and their `faces` at a largest element of
 * `maxSize` metres (M20.11, ADR-242; M24.39, ADR-412), a row a body, as
 * worker/benchmarks/solver/fit.py's `size_features` works them out on the benchmark's meshes. A
 * face of a body of tetrahedra is meshed at the largest element, at its narrow gap over the cells
 * across it (proximity capture; no smaller than the minimum), or at its radius times the curvature
 * angle, whichever is smallest, and the sizes grow from there into the body (gradedCells). A swept
 * body's volume is at the largest element: proximity capture does not reach it (elements through
 * the thickness do). The terms are each body's cells and each of its faces' areas over the face's
 * size squared. A geometry whose import recorded no gaps (`gapsKnown` false) has each face taken
 * at its body's thickness, twice its volume over its area.
 */
export function sizeTerms(
  bodies: readonly SizedBody[],
  faces: readonly SizedFace[],
  maxSize: number,
  order: ElementOrder,
  capture: SizeCapture,
  gapsKnown = true,
  estimator: EstimatorTable = estimatorTable,
): BodySizeTerms[] {
  if (!(maxSize > 0)) throw new RangeError(`the largest element must be above zero, not ${maxSize}`);
  const angle = capture.curvatureAngle === null ? null : (capture.curvatureAngle * Math.PI) / 180;
  const growthSlope = capture.growthSlope ?? MECHANICAL_SLOPE;
  const { zones } = estimator.meshSize;
  return bodies.map((body) => {
    const own = faces.filter((face) => face.bodies.includes(body.tag));
    const curved = (face: SizedFace) => (angle !== null && face.radius != null ? Math.min(maxSize, face.radius * angle) : maxSize);
    if (body.swept && order === 2) {
      const terms: SizeTerms = {
        tetrahedraVolume: 0,
        tetrahedraArea: 0,
        hexahedraVolume: body.volume / maxSize ** 3,
        hexahedraArea: own.reduce((sum, face) => sum + face.area / curved(face) ** 2, 0),
      };
      return { tag: body.tag, terms, withoutGaps: null };
    }
    const thickness = body.area > 0 ? (2 * body.volume) / body.area : null;
    let narrow = false;
    const termsOf = (cellsAcross: number | null): SizeTerms => {
      const fine = own.map((face): FineFace => {
        const at: FineFace = { area: face.area, perimeter: face.perimeter ?? 4 * Math.sqrt(face.area), size: curved(face), gap: null };
        const gap = gapsKnown ? (face.gap ?? null) : thickness;
        if (cellsAcross === null || gap === null) return at;
        const size = Math.max(gap / cellsAcross, capture.minSize ?? 0);
        if (size >= maxSize || size > at.size) return at;
        narrow = true;
        return { ...at, size, gap };
      });
      return {
        tetrahedraVolume: gradedCells(body.volume, fine, maxSize, growthSlope, zones),
        tetrahedraArea: fine.reduce((sum, face) => sum + face.area / face.size ** 2, 0),
        hexahedraVolume: 0,
        hexahedraArea: 0,
      };
    };
    const terms = termsOf(capture.cellsAcross);
    return { tag: body.tag, terms, withoutGaps: narrow ? termsOf(null) : null };
  });
}

/** A count's range: the fitted count times each end of the model's range, rounded. */
export interface CountRange {
  low: number;
  high: number;
}

/** What a mesh of the fitted size has: half the benchmark's meshes came out larger, half smaller. */
export interface MeshSizeCounts {
  elements: number;
  nodes: number;
  /** The 20-node hexahedra among them and their bodies' nodes. */
  hexahedra: { elements: number; nodes: number };
}

export interface MeshSizeEstimate {
  elements: CountRange;
  nodes: CountRange;
  /** The 20-node hexahedra among them and their bodies' nodes (M20.50): the swept bodies' share of each end. */
  hexahedra: { elements: CountRange; nodes: CountRange };
  /** The fitted counts themselves, between the ends (M24.39). */
  middle: MeshSizeCounts;
  /** The fitted count is outside the element counts the model was fitted on. */
  extrapolated: boolean;
}

/** A count to two significant figures, at least 1: an estimate is not more precise than that. */
export function roughCount(count: number): number {
  if (!(count > 1)) return 1;
  const step = 10 ** Math.max(Math.floor(Math.log10(count)) - 1, 0);
  return Math.round(count / step) * step;
}

/** A law of the mesh-size model at `terms`: the sum of each coefficient times its term. */
export function sizeLaw(law: MeshSizeLaw, terms: SizeTerms): number {
  return (
    law.tetrahedraVolume * terms.tetrahedraVolume +
    law.tetrahedraArea * terms.tetrahedraArea +
    law.hexahedraVolume * terms.hexahedraVolume +
    law.hexahedraArea * terms.hexahedraArea
  );
}

/** What estimateMeshSize takes beside the bodies' terms. */
export interface MeshSizeExtras {
  /** What local sizes and regions add, as a volume over a size cubed. */
  cells?: number;
  /** False for a geometry whose import recorded no gaps (from before M24.39): the range is wider. */
  gapsKnown?: boolean;
}

/**
 * How many elements and nodes a mesh will have before it is generated (SPEC 4.6, ADR-210
 * reading 11, ADR-242; M24.39, ADR-412): the mesh-size model of the estimator's file for the
 * element `order` at the bodies' `terms` (sizeTerms), times each end of the law's range. The
 * engine makes at most `bodyElementLimit` tetrahedra in one body: over it the mesh job leaves the
 * body's narrow gaps out and meshes again, so a body that may come out over it is taken without
 * them at the low end, and at the high end only up to the limit or what it has without them.
 */
export function estimateMeshSize(
  terms: readonly BodySizeTerms[],
  order: ElementOrder,
  extras: MeshSizeExtras = {},
  estimator: EstimatorTable = estimatorTable,
): MeshSizeEstimate {
  const { bodyElementLimit } = estimator.meshSize;
  const model = order === 1 ? estimator.meshSize.order1 : estimator.meshSize.order2;
  const ends = (law: MeshSizeLaw) => (extras.gapsKnown === false ? law.rangeWithoutGaps : law.range);
  const [, highest] = ends(model.elements);
  const tetrahedra = { low: { elements: 0, nodes: 0 }, middle: { elements: 0, nodes: 0 }, high: { elements: 0, nodes: 0 } };
  const hexahedra = { elements: 0, nodes: 0 };
  for (const body of terms) {
    hexahedra.elements += sizeLaw(model.elements, { ...body.terms, tetrahedraVolume: 0, tetrahedraArea: 0 });
    hexahedra.nodes += sizeLaw(model.nodes, { ...body.terms, tetrahedraVolume: 0, tetrahedraArea: 0 });
    const own: SizeTerms = { ...body.terms, hexahedraVolume: 0, hexahedraArea: 0 };
    const whole = sizeLaw(model.elements, own);
    const fewer = body.withoutGaps ?? own;
    const mayDrop = whole * highest > bodyElementLimit;
    // What the body has at most, against its own high end: 1 unless its gaps may be left out.
    const most =
      mayDrop && body.withoutGaps !== null
        ? Math.min(1, Math.max(bodyElementLimit, sizeLaw(model.elements, fewer) * highest) / (whole * highest))
        : 1;
    for (const quantity of ["elements", "nodes"] as const) {
      const law = model[quantity];
      const [low, high] = ends(law);
      tetrahedra.low[quantity] += low * sizeLaw(law, mayDrop ? fewer : own);
      tetrahedra.middle[quantity] += sizeLaw(law, whole > bodyElementLimit ? fewer : own);
      tetrahedra.high[quantity] += high * most * sizeLaw(law, own);
    }
  }
  for (const quantity of ["elements", "nodes"] as const) {
    const law = model[quantity];
    const [low, high] = ends(law);
    const zones = law.tetrahedraVolume * (extras.cells ?? 0);
    tetrahedra.low[quantity] += low * zones;
    tetrahedra.middle[quantity] += zones;
    tetrahedra.high[quantity] += high * zones;
  }
  const swept = (quantity: "elements" | "nodes"): CountRange => {
    const [low, high] = model[quantity].hexahedraRange;
    return hexahedra[quantity] > 0
      ? { low: roughCount(hexahedra[quantity] * low), high: roughCount(hexahedra[quantity] * high) }
      : { low: 0, high: 0 };
  };
  const range = (quantity: "elements" | "nodes"): CountRange => {
    const [low, high] = model[quantity].hexahedraRange;
    return {
      low: roughCount(tetrahedra.low[quantity] + hexahedra[quantity] * low),
      high: roughCount(tetrahedra.high[quantity] + hexahedra[quantity] * high),
    };
  };
  const elements = tetrahedra.middle.elements + hexahedra.elements;
  return {
    elements: range("elements"),
    nodes: range("nodes"),
    hexahedra: { elements: swept("elements"), nodes: swept("nodes") },
    middle: { elements, nodes: tetrahedra.middle.nodes + hexahedra.nodes, hexahedra },
    extrapolated: elements < model.fittedElements[0] || elements > model.fittedElements[1],
  };
}

/** A solve's memory and time at the two ends of a node range (SPEC 4.6's bands). */
export interface SolveBands {
  memoryBytes: CountRange;
  seconds: CountRange;
  /** The high end is above every node count the solver's fit was measured on. */
  extrapolated: boolean;
}

/**
 * The memory band and the time band of solving a mesh whose node count lies in `nodes`: the
 * estimate of each end (estimateMesh), with the nodes of its hexahedral bodies at each end when
 * `nodes.hexahedral` gives them (M20.50). Throws when `solver` cannot solve a run of `kind`.
 */
export function solveBands(
  nodes: CountRange & { hexahedral?: CountRange },
  order: ElementOrder,
  solver: Solver = DEFAULT_SOLVER,
  kind: RunKind = STATIC_RUN,
  estimator: EstimatorTable = estimatorTable,
): SolveBands {
  const end = (all: number, hexahedral = 0): MeshNodes => {
    const total = Math.round(all);
    return { nodes: total, hexahedralNodes: Math.min(Math.round(hexahedral), total) };
  };
  const low = estimateMesh(end(nodes.low, nodes.hexahedral?.low), order, solver, kind, estimator);
  const high = estimateMesh(end(nodes.high, nodes.hexahedral?.high), order, solver, kind, estimator);
  return {
    memoryBytes: { low: low.memoryBytes, high: high.memoryBytes },
    seconds: { low: low.seconds, high: high.seconds },
    extrapolated: high.extrapolated,
  };
}

/**
 * The ratio of what a run used to what was estimated (SPEC 15.3), to two figures; null when
 * either is missing or the estimate is zero.
 */
export function actualRatio(actual: number | null | undefined, estimate: number | null | undefined): number | null {
  if (actual == null || estimate == null || !(estimate > 0)) return null;
  return Number((actual / estimate).toPrecision(2));
}
