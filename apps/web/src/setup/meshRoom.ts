// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether a run on a mesh would fit this server, in words, before the mesh is made and after, and
// the coarser mesh that would (SPEC 4.6; M24.39, ADR-412). The judgement and the coarser mesh are
// @clearfea/spec's meshFit.ts, by degrees of freedom with the solver and the analysis. Pure.

import {
  type CoarserMesh,
  coarserMesh,
  countsBefore,
  dofsPerNode,
  estimatorTable,
  largestModel,
  limitMemoryText,
  type MeshBeforeGenerate,
  type MeshCounts,
  type MeshSettings,
  meshNodes,
  type RunKind,
  type RunRoom,
  runFits,
  SOLVER_LABELS,
  type Solver,
  type Topology,
} from "@clearfea/spec";

/**
 * How a run on a mesh stands against the largest run the server takes: `over`, too large (a mesh
 * already made, or even the low end of a range); `likely`, too large at the size the mesh is most
 * likely to have; `may`, only at the high end of its range.
 */
export interface RoomJudgement {
  level: "over" | "likely" | "may";
  words: string;
  /** The coarser mesh that fits, where one is worth taking: null with `may`, or when none does. */
  coarser: CoarserMesh | null;
}

/** What a run is asked with; `room` null where the server's largest run is not known. */
export interface RoomAsked {
  solver: Solver;
  kind: RunKind;
  room: RunRoom | null;
}

const count = (n: number) => n.toLocaleString("en-US");
/** A count of a mesh not made yet, to two significant figures. */
const about = (n: number) => count(Number(n.toPrecision(2)));

function asking({ solver, kind, room }: RoomAsked) {
  // Without the server's own room, the estimator's machine, as before M24.39.
  return { solver, kind, room: room ?? { memoryBytes: estimatorTable.limitMemoryBytes } };
}

function place(room: RunRoom | null): string {
  return room === null ? `on a ${limitMemoryText()} machine` : "on this server";
}

/** Whether a mesh of `counts`' proportions has any size a run on it would be taken at, and about how many degrees of freedom that is. */
function largest(counts: MeshCounts, asked: RoomAsked): number {
  const { solver, kind, room } = asking(asked);
  return largestModel({ nodes: meshNodes(counts), order: counts.order, elements: counts.elements }, solver, kind, room).dofs;
}

/** ", where PaStiX takes about 640,000 for a model like this one", or that not even a small mesh fits. */
function limitWords(counts: MeshCounts, asked: RoomAsked): string {
  const most = largest(counts, asked);
  return most > 0
    ? `, where ${SOLVER_LABELS[asked.solver]} takes about ${count(most)} for a model like this one`
    : `, and not even a small mesh fits with ${SOLVER_LABELS[asked.solver]} for this analysis`;
}

/** The coarser mesh as a button and the words name it: "fineness 3", "a global size of 4 mm". */
export function coarserName({ change }: CoarserMesh): string {
  return "fineness" in change ? `fineness ${change.fineness}` : `a global size of ${change.size.value} ${change.size.unit}`;
}

/** What to do about a mesh too large to run: the coarser mesh that fits, or what else makes one smaller. */
export function coarserWords(coarser: CoarserMesh | null): string {
  if (coarser === null) {
    return (
      "No coarser size alone is likely to fit. Narrow gaps, small radii and local sizes hold elements at every fineness: remove small features in Prepare, " +
      "use fewer local sizes, or choose another equation solver."
    );
  }
  const name = coarserName(coarser);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} would give about ${about(coarser.elements)} elements, which should fit.`;
}

/** Whether a run on a mesh not made yet would fit, and what would; null when the whole range fits. */
export function roomBefore(before: MeshBeforeGenerate, mesh: MeshSettings, topology: Topology, asked: RoomAsked): RoomJudgement | null {
  const run = asking(asked);
  const at = (end: "low" | "middle" | "high") => countsBefore(before, topology, end);
  if (runFits(at("high"), run)) return null;
  const where = place(asked.room);
  const dofs = (end: "low" | "middle" | "high") => about(at(end).nodes * dofsPerNode(asked.kind.analysis));
  if (runFits(at("middle"), run)) {
    // The words agree with the offer of a coarser mesh, which "should fit": after it is taken, its
    // own range may still reach past the limit.
    return {
      level: "may",
      words:
        `This mesh should be small enough to run ${where}, but it may come out too large: about ${dofs("middle")} degrees of freedom expected, ` +
        `up to about ${dofs("high")}${limitWords(at("middle"), asked)}.`,
      coarser: null,
    };
  }
  const coarser = coarserMesh(mesh, topology, run);
  const over = !runFits(at("low"), run);
  const size = over ? `at least about ${dofs("low")} degrees of freedom` : `about ${dofs("middle")} degrees of freedom expected`;
  return {
    level: over ? "over" : "likely",
    words: `This mesh ${over ? "would be" : "is likely to be"} too large to run ${where}: ${size}${limitWords(at("middle"), asked)}. ${coarserWords(coarser)}`,
    coarser,
  };
}

/** The same of a mesh made with `mesh`, from its own counts. */
export function roomAfter(counts: MeshCounts, mesh: MeshSettings, topology: Topology, asked: RoomAsked): RoomJudgement | null {
  const run = asking(asked);
  if (runFits(counts, run)) return null;
  const coarser = coarserMesh(mesh, topology, run, counts);
  const dofs = count(counts.nodes * dofsPerNode(asked.kind.analysis));
  return {
    level: "over",
    words: `This mesh is too large to run ${place(asked.room)}: ${dofs} degrees of freedom${limitWords(counts, asked)}. ${coarserWords(coarser)}`,
    coarser,
  };
}
