// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimate before a run (M2.12, ADR-049): read from the API for the simulation's current
// mesh whenever that mesh becomes ready, and again when it or the solver changes (ADR-063), or
// the analysis or a modal run's modes (M6.3), or the load cases stored (M22.31). Before Generate (M20.11, ADR-242), the element and
// node range comes from the mesh settings and the preparation's bodies by the estimator file's
// mesh-size model, worked out by @clearfea/spec's meshEstimate.ts (moved there by M23.3b so the
// API refuses a mesh at its estimate by the same range): no request. Whether a run on such a mesh
// would be taken is judged by the largest run this server takes (GET /api/jobs/room), and where it
// would not, the coarser mesh that would is offered (M24.39, ADR-412; meshRoom.ts).

import {
  type AnalysisType,
  type CountRange,
  dofsPerNode,
  type ElementOrder,
  type MeshJobBands,
  type MeshSettings,
  type MeshSizeEstimate,
  meshBeforeGenerate,
  meshJobBands,
  type RunEstimate,
  type RunKind,
  type RunLanes,
  type RunRoom,
  roughCount,
  runSolverProblem,
  type SolveBands,
  type Solver,
  solveBands,
  type Topology,
} from "@clearfea/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { getEstimate, getRunRoom } from "../api/runs";
import { type RoomJudgement, roomBefore } from "./meshRoom";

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
 * otherwise: there is nothing to estimate then. `storedCases` is how many load cases the stored
 * setup solves, or null for one run without them: the server reads them from the setup it has, so
 * a change of them asks again only once it is stored.
 */
export function useEstimate(
  simulationId: string | null,
  meshId: string | null,
  solver: Solver,
  analysis: AnalysisType,
  modes: number | null,
  storedCases: number | null,
  onSignedOut: (problem: string) => void,
): EstimateState {
  const [state, setState] = useState<EstimateState>({ kind: "none" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `storedCases` is what asks again.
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
  }, [simulationId, meshId, solver, analysis, modes, storedCases, onSignedOut]);
  return state;
}

/**
 * What the largest run this server takes now may use (M24.39): asked for once the simulation is
 * open, and again when `asked` changes (its mesh), since a solver host may have come or gone. Null
 * until it is known, for a visitor, and from a server from before it.
 */
export function useRunRoom(open: boolean, asked: string | null): RunRoom | null {
  const [room, setRoom] = useState<RunRoom | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is what asks again.
  useEffect(() => {
    if (!open) return;
    let current = true;
    void getRunRoom().then((result) => {
      if (current && result.kind === "ok") setRoom(result.value);
    });
    return () => {
      current = false;
    };
  }, [open, asked]);
  return room;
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
  /** Why the solver cannot solve this analysis at all; null when it can. */
  problem: string | null;
  /** Whether a run on the mesh is likely to be too large for this server, and the coarser mesh that fits; null when none of the range is (M24.39). */
  room: RoomJudgement | null;
  /** What the mesh job is estimated to need to make the mesh (M23.3b, ADR-381). */
  meshing: MeshJobBands;
  /** Whether the geometry's import recorded its narrow gaps (M24.39); the range is wider without. */
  gapsKnown: boolean;
  /** Bodies the settings sweep into hexahedra. */
  swept: number;
  /** Settings the range does not count, in words, such as "2 edge divisions". */
  notCounted: string[];
}

/**
 * The estimate card before Generate (SPEC 4.6, ADR-210 reading 11, ADR-242): the element and node
 * range of a mesh made with `mesh` on the preparation `topology`, its degrees of freedom, the
 * memory and time bands of solving it with `solver`, and whether a run on it would fit `room`, the
 * largest run this server takes (null where that is not known: the estimator's own machine). Null
 * while the settings give no largest element (no size entered and no fineness) or the preparation
 * has no bodies.
 */
export function beforeGenerate(
  mesh: MeshSettings,
  topology: Topology,
  solver: Solver,
  kind: RunKind,
  room: RunRoom | null = null,
): BeforeGenerate | null {
  const made = meshBeforeGenerate(mesh, topology);
  if (made === null) return null;
  const { maxSize, order, size } = made;
  const perNode = dofsPerNode(kind.analysis);
  const problem = runSolverProblem(solver, kind);
  const judged = problem === null ? roomBefore(made, mesh, topology, { solver, kind, room }) : null;
  return {
    maxSize,
    order,
    size,
    dofs: { low: roughCount(size.nodes.low * perNode), high: roughCount(size.nodes.high * perNode) },
    // A run that even the low end is too large for has no memory or time to give.
    bands:
      problem === null && judged?.level !== "over"
        ? solveBands({ ...size.nodes, hexahedral: size.hexahedra.nodes }, order, solver, kind)
        : null,
    solver,
    problem,
    room: judged,
    meshing: meshJobBands(size, order),
    gapsKnown: made.gapsKnown,
    swept: made.swept,
    notCounted: made.notCounted,
  };
}

/**
 * beforeGenerate for a component drawn often: the last few settings' answers are kept, by the
 * settings' own values, since finding the coarser mesh that fits works the estimate out for
 * every fineness (M24.39).
 */
export function useBeforeGenerate(): typeof beforeGenerate {
  const kept = useRef<{ topology: Topology | null; answers: Map<string, BeforeGenerate | null> }>({ topology: null, answers: new Map() });
  return useCallback((mesh, topology, solver, kind, room = null) => {
    if (kept.current.topology !== topology || kept.current.answers.size > 20) kept.current = { topology, answers: new Map() };
    const { answers } = kept.current;
    const key = JSON.stringify([mesh, solver, kind, room]);
    const known = answers.get(key);
    if (known !== undefined) return known;
    const answer = beforeGenerate(mesh, topology, solver, kind, room);
    answers.set(key, answer);
    return answer;
  }, []);
}
