// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimate before a run (M2.12, ADR-049): read from the API for the simulation's current
// mesh whenever that mesh becomes ready, and again when it or the solver changes (ADR-063), or
// the analysis or a modal run's modes (M6.3). Before Generate (M20.11, ADR-242), the element and
// node range comes from the mesh settings and the preparation's bodies by the estimator file's
// mesh-size model, worked out by @clearfea/spec's meshEstimate.ts (moved there by M23.3b so the
// API refuses a mesh at its estimate by the same range): no request.

import {
  type AnalysisType,
  type CountRange,
  dofsPerNode,
  type ElementOrder,
  estimatorTable,
  largestModel,
  limitMemoryText,
  type MeshCounts,
  type MeshJobBands,
  type MeshSettings,
  type MeshSizeEstimate,
  meshBeforeGenerate,
  meshJobBands,
  meshNodes,
  type RunEstimate,
  type RunLanes,
  type RunKind,
  roughCount,
  runSolverProblem,
  type SolveBands,
  SOLVER_LABELS,
  type Solver,
  solveBands,
  solverLimitProblem,
  type Topology,
} from "@clearfea/spec";
import { useEffect, useState } from "react";
import { getEstimate } from "../api/runs";

// The settings' sizes, which the card's tests and the mesh panel read from here as before M23.3b.
export {
  gradedZone,
  growthSlope,
  settingsMaximum,
  sizeCapture,
  sizedBodies,
  sizedFaces,
  zoneCells,
} from "@clearfea/spec";

export type EstimateState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  /** `laneStop`: the stop time of the lane a run would go in (M23.2a); absent or null for none.
   * `lanes`: where a run would go and each lane's limits (M23.2b); absent or null from a server
   * from before the lanes. */
  | { kind: "loaded"; estimate: RunEstimate; laneStop?: number | null; lanes?: RunLanes | null };

/**
 * `meshId` is the id of the simulation's mesh while it is ready and current, and null
 * otherwise: there is nothing to estimate then.
 */
export function useEstimate(
  simulationId: string | null,
  meshId: string | null,
  solver: Solver,
  analysis: AnalysisType,
  modes: number | null,
  onSignedOut: (problem: string) => void,
): EstimateState {
  const [state, setState] = useState<EstimateState>({ kind: "none" });
  useEffect(() => {
    if (simulationId === null || meshId === null) {
      setState({ kind: "none" });
      return;
    }
    let current = true;
    setState({ kind: "loading" });
    void getEstimate(simulationId, solver, { analysis, modes }).then((result) => {
      if (!current) return;
      if (result.kind === "ok") setState({ kind: "loaded", estimate: result.value.estimate, laneStop: result.value.laneStop, lanes: result.value.lanes });
      else {
        if (result.kind === "signedOut") onSignedOut(result.problem);
        setState({ kind: "failed", problem: result.problem });
      }
    });
    return () => {
      current = false;
    };
  }, [simulationId, meshId, solver, analysis, modes, onSignedOut]);
  return state;
}

/** The estimate card's figures before Generate (SPEC 4.6, ADR-210 reading 11). */
export interface BeforeGenerate {
  /** The largest element the settings give, metres. */
  maxSize: number;
  order: ElementOrder;
  size: MeshSizeEstimate;
  dofs: CountRange;
  /** Memory and time bands of the solve; null when the solver cannot solve the analysis. */
  bands: SolveBands | null;
  solver: Solver;
  /**
   * Why there are no bands: the solver cannot take this run, or even the range's low end is more
   * than it holds on the estimator's machine; null when neither.
   */
  problem: string | null;
  /** The range's high end alone is more than the solver holds there: the mesh may be refused. */
  caution: string | null;
  /** What the mesh job is estimated to need to make the mesh (M23.3b, ADR-381). */
  meshing: MeshJobBands;
  /** Bodies the settings sweep into hexahedra. */
  swept: number;
  /** Settings the range does not count, in words, such as "2 edge divisions". */
  notCounted: string[];
}

/**
 * The estimate card before Generate (SPEC 4.6, ADR-210 reading 11, ADR-242): the element and node
 * range of a mesh made with `mesh` on the preparation `topology`, its degrees of freedom, and the
 * memory and time bands of solving it with `solver`. Null while the settings give no largest
 * element (no size entered and no fineness) or the preparation has no bodies.
 */
export function beforeGenerate(
  mesh: MeshSettings,
  topology: Topology,
  solver: Solver,
  kind: RunKind,
): BeforeGenerate | null {
  const made = meshBeforeGenerate(mesh, topology);
  if (made === null) return null;
  const { maxSize, order, size } = made;
  const perNode = dofsPerNode(kind.analysis);
  const dofs = { low: roughCount(size.nodes.low * perNode), high: roughCount(size.nodes.high * perNode) };
  const cannot = runSolverProblem(solver, kind);
  let problem = cannot;
  let caution: string | null = null;
  if (cannot === null) {
    // Each end of the range by the memory its degrees of freedom need with the solver and the
    // analysis (M24.34, ADR-398) on the estimator's machine, since no server is asked yet: a mesh
    // with hexahedra by what its hexahedral nodes need (M20.50, ADR-292), one body by its shape.
    const end = (which: "low" | "high"): MeshCounts => ({
      order,
      elements: size.elements[which],
      nodes: size.nodes[which],
      hexahedra: { elements: size.hexahedra.elements[which], nodes: size.hexahedra.nodes[which] },
      ...(topology.bodies.length === 1 ? { largestBody: { nodes: size.nodes[which], elements: size.elements[which] } } : {}),
    });
    const memoryBytes = estimatorTable.limitMemoryBytes;
    const refusal = (which: "low" | "high") => solverLimitProblem(solver, end(which), kind, memoryBytes);
    // The run blocker's words, for a mesh not made yet.
    problem = refusal("low")?.replace(/^The model has /, "The model would have about ") ?? null;
    if (problem === null && refusal("high") !== null) {
      const high = end("high");
      const { dofs: most } = largestModel({ ...high, nodes: meshNodes(high) }, solver, kind, { memoryBytes });
      caution = `The high end of the range is above the about ${most.toLocaleString("en-US")} degrees of freedom ${SOLVER_LABELS[solver]} takes for a model like this one on a ${limitMemoryText()} machine, so the mesh may be refused for this run. A coarser mesh makes that less likely.`;
    }
  }
  return {
    maxSize,
    order,
    size,
    dofs,
    // A run the solver would refuse has no memory or time to give.
    bands: problem === null ? solveBands({ ...size.nodes, hexahedral: size.hexahedra.nodes }, order, solver, kind) : null,
    solver,
    problem,
    caution,
    meshing: meshJobBands(size, order),
    swept: made.swept,
    notCounted: made.notCounted,
  };
}
