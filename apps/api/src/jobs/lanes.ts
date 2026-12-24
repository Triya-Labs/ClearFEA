// SPDX-License-Identifier: AGPL-3.0-or-later
// The lanes of SPEC 10.4 (M23.2a, ADR-368): a run is sorted into the quick or the standard lane
// from its estimate when it is queued, or refused before it is queued when it is over the standard
// lane by time or by memory (10.5 row 12); its stop limit is capped by its lane's stop time
// (10.6); and the expected start of a run in a lane is worked out from the estimates ahead of it
// and the slots its lane runs in (10.6). The lanes' times are rows of `settings`; the memory a run
// must fit is the slots' the hosts report in their check-ins (M23.1a), or, where no host reports a
// table (a developer's worker container, a manager from before M23.1b), the estimator's
// `limitMemoryBytes`. About how large a model fits a lane is said in degrees of freedom, with the
// elements such a model has (M24.34, ADR-398). The estimate's time is a Standard
// slot's (estimator version 9, M23.3a, ADR-379); a Quick slot runs the solver on one thread, so
// where the hosts report Quick slots a quick run is held to its one-thread time.

import {
  dofsPerNode,
  type ElementOrder,
  type EstimatorTable,
  estimatorTable,
  type HostSlots,
  estimateMesh,
  type LaneLimit,
  largestModel,
  memoryFits,
  type RunEstimate,
  type RunKind,
  type RunLanes,
  type RunRoom,
  runSteps,
  SOLVER_LABELS,
  type SlotThreads,
  type SolveMesh,
  type Solver,
} from "@clearfea/spec";
import { onlineSlotTables } from "../db/hosts";
import { type Lane, workAhead } from "../db/jobs";
import { type LaneSettings, laneSettings } from "../db/settings";

/** The two lanes a run may be queued in. */
export type RunLane = Exclude<Lane, "light">;

/** The memory and the count of the slots each lane runs in, as the hosts checking in report them. */
export interface LaneSlots {
  /** The smallest Quick slot's memory, or null where no host reports a Quick slot. */
  quickMemoryBytes: number | null;
  /** The largest Standard slot's memory: what the standard lane's memory is held to. */
  standardMemoryBytes: number;
  /** Quick slots of the hosts checking in. */
  quickSlots: number;
  /** Standard slots of the hosts checking in; at least 1, the one a worker without a table is. */
  standardSlots: number;
  /**
   * The threads the slowest Standard slot runs the solver on: "one" where a host reports a Standard
   * slot of one thread (a slot of one CPU, M23.5b) or checks in without a table (a manager from
   * before M23.1b, which runs the solver on one), else a Standard slot's, which the time laws are
   * fitted on (estimator version 9, ADR-379).
   */
  standardThreads: SlotThreads;
  /**
   * The fewest solver threads a run of each lane may be given (M24.27, ADR-386), as the hosts'
   * check-ins say (`HostSlots.threads`), for the Solver panel: a Standard slot's for a standard
   * run, a Quick or a Standard slot's for a quick one. A host without a table counts one, as in
   * `standardThreads`. Null where no host reports a slot the lane runs in: nothing has told the
   * server the count of a worker that never checks in, so no figure is given for it.
   */
  laneThreads: Record<RunLane, number | null>;
}

/**
 * The slots of the hosts that have checked in within `host_silent_seconds` (M23.1a). A host whose
 * manager sends no table is table 1: one Standard slot, whose memory the server is not told, read
 * as the estimator's `limitMemoryBytes`. Without any host (a developer's worker container, which
 * never checks in) the same: one Standard slot of that memory, no Quick slot.
 */
export function laneSlots(tables: readonly { slots: HostSlots[] | null }[], estimator: EstimatorTable = estimatorTable): LaneSlots {
  const quick: number[] = [];
  const standard: number[] = [];
  let quickSlots = 0;
  let standardSlots = 0;
  const quickThreads: number[] = [];
  const standardSlotThreads: number[] = [];
  for (const { slots } of tables) {
    if (slots === null) {
      standardSlotThreads.push(1);
      standard.push(estimator.limitMemoryBytes);
      standardSlots += 1;
      continue;
    }
    for (const entry of slots) {
      if (entry.slotClass === "quick") {
        quick.push(entry.memoryBytes);
        quickSlots += entry.count;
        quickThreads.push(entry.threads);
      }
      if (entry.slotClass === "standard") {
        standard.push(entry.memoryBytes);
        standardSlots += entry.count;
        standardSlotThreads.push(entry.threads);
      }
    }
  }
  const fewest = (threads: number[]) => (threads.length === 0 ? null : Math.min(...threads));
  return {
    quickMemoryBytes: quick.length === 0 ? null : Math.min(...quick),
    standardMemoryBytes: standard.length === 0 ? estimator.limitMemoryBytes : Math.max(...standard),
    quickSlots,
    standardSlots: Math.max(standardSlots, 1),
    standardThreads: standardSlotThreads.some((threads) => threads < 2) ? "one" : "standard",
    laneThreads: { quick: fewest([...quickThreads, ...standardSlotThreads]), standard: fewest(standardSlotThreads) },
  };
}

/** The memory a run of the lane must fit: a quick run the smallest Quick slot, or a Standard slot where there is none. */
function laneMemory(lane: RunLane, slots: LaneSlots): number {
  return lane === "quick" ? (slots.quickMemoryBytes ?? slots.standardMemoryBytes) : slots.standardMemoryBytes;
}

/** Where an estimate goes: its lane, or over the standard lane by time or by memory. */
export type LaneVerdict = { lane: RunLane } | { over: "time" | "memory" };

/**
 * The lane of a run estimated at `estimate` (SPEC 10.4): quick when its time is at most the quick
 * lane's and its memory fits the quick lane's slot, standard when its time is at most the standard
 * lane's and its memory fits the largest Standard slot, else over the standard lane, by time first.
 */
export function sortIntoLane(
  estimate: Pick<RunEstimate, "seconds" | "memoryBytes">,
  settings: LaneSettings,
  slots: LaneSlots,
  estimator: EstimatorTable = estimatorTable,
  /** The seconds the run is held to in the quick lane (quickSeconds); the estimate's by default. */
  quick: number = estimate.seconds,
  /** The seconds the run is held to in the standard lane (standardSeconds); the estimate's by default. */
  standard: number = estimate.seconds,
): LaneVerdict {
  const fits = (lane: RunLane) => memoryFits(estimate.memoryBytes, laneMemory(lane, slots), estimator);
  if (quick <= settings.quickAdmit && fits("quick")) return { lane: "quick" };
  if (standard > settings.standardAdmit) return { over: "time" };
  if (!fits("standard")) return { over: "memory" };
  return { lane: "standard" };
}

/** The stop time of a run's lane, in seconds. */
export function laneStopSeconds(lane: RunLane, settings: LaneSettings): number {
  return lane === "quick" ? settings.quickStop : settings.standardStop;
}

/** What a mesh is estimated on: its nodes, its element order, the solver and the run's kind. */
export interface LaneModel extends SolveMesh {
  solver: Solver;
  kind: RunKind;
}

/**
 * The seconds a run is held to in the quick lane (M23.3a, ADR-379): the estimate's, a Standard
 * slot's, where no host reports a Quick slot, since a quick run then runs in a Standard slot; else
 * its time on one thread, as a Quick slot runs the solver, never less than the Standard slot's. A
 * quick run may go in either slot there, so this is the slower of the two.
 */
export function quickSeconds(
  estimate: Pick<RunEstimate, "seconds">,
  model: LaneModel,
  slots: LaneSlots,
  estimator: EstimatorTable = estimatorTable,
): number {
  if (slots.quickSlots === 0 && slots.standardThreads === "standard") return estimate.seconds;
  return oneThreadSeconds(estimate, model, estimator);
}

/** The slower of the estimate's time and the run's time on one thread. */
function oneThreadSeconds(estimate: Pick<RunEstimate, "seconds">, model: LaneModel, estimator: EstimatorTable): number {
  return Math.max(estimate.seconds, estimateMesh(model.nodes, model.order, model.solver, model.kind, estimator, "one").seconds);
}

/**
 * The seconds a run is held to in the standard lane: the estimate's, a Standard slot's, unless a
 * host reports a Standard slot of one thread, where a standard run may land, then its one-thread time.
 */
export function standardSeconds(
  estimate: Pick<RunEstimate, "seconds">,
  model: LaneModel,
  slots: LaneSlots,
  estimator: EstimatorTable = estimatorTable,
): number {
  return slots.standardThreads === "standard" ? estimate.seconds : oneThreadSeconds(estimate, model, estimator);
}

/**
 * What the largest run this server takes now may use (M24.39, ADR-412): the standard lane's time,
 * its slot's memory and the threads a run there is held to (standardSeconds).
 */
export function runRoom(settings: LaneSettings, slots: LaneSlots): RunRoom {
  return { seconds: settings.standardAdmit, memoryBytes: laneMemory("standard", slots), threads: slots.standardThreads };
}

/** Each lane's limits as they are set now, with about how large a model like this one fits it. */
export function laneLimits(model: LaneModel, settings: LaneSettings, slots: LaneSlots, estimator: EstimatorTable = estimatorTable): LaneLimit[] {
  return (["quick", "standard"] as const).map((lane) => {
    const admitSeconds = lane === "quick" ? settings.quickAdmit : settings.standardAdmit;
    const memoryBytes = laneMemory(lane, slots);
    const threads = slots.laneThreads[lane];
    return {
      lane,
      admitSeconds,
      stopSeconds: laneStopSeconds(lane, settings),
      memoryBytes,
      ...largestModel(
        model,
        model.solver,
        model.kind,
        {
          seconds: admitSeconds,
          memoryBytes,
          threads: (lane === "quick" && slots.quickSlots > 0) || slots.standardThreads === "one" ? "one" : "standard",
        },
        estimator,
      ),
      ...(threads === null ? {} : { threads }),
    };
  });
}

/** A time as the refusal says it: seconds below two minutes, then minutes and seconds. */
export function durationWords(seconds: number): string {
  const whole = Math.ceil(seconds);
  if (whole < 120) return `${whole} s`;
  const rest = whole % 60;
  return rest === 0 ? `${Math.floor(whole / 60)} min` : `${Math.floor(whole / 60)} min ${rest} s`;
}

function gib(bytes: number): string {
  return `${(bytes / 2 ** 30).toFixed(1)} GiB`;
}

const ORDER_WORDS: Record<ElementOrder, string> = { 1: "4-node", 2: "10-node" };

/**
 * The words a run over the standard lane is refused in (SPEC 4.6, 10.5 row 12): the limit, how far
 * over it the run is, about how large a model like this one fits the lane for this analysis, in
 * degrees of freedom and in elements, and the usual remedies.
 */
export function overLaneWords(
  over: "time" | "memory",
  estimate: Pick<RunEstimate, "seconds" | "memoryBytes">,
  model: LaneModel,
  settings: LaneSettings,
  slots: LaneSlots,
  estimator: EstimatorTable = estimatorTable,
): string {
  const count = (n: number) => n.toLocaleString("en-US");
  const standard = laneLimits(model, settings, slots, estimator)[1];
  const nodes = typeof model.nodes === "number" ? model.nodes : model.nodes.nodes;
  const fit =
    standard !== undefined && standard.dofs > 0
      ? `A model like this one may have about ${count(standard.dofs)} degrees of freedom in the standard lane for this analysis with ${SOLVER_LABELS[model.solver]}, ` +
        `about ${count(standard.elements)} ${ORDER_WORDS[model.order]} elements; it has ${count(nodes * dofsPerNode(model.kind.analysis))}, in ${count(model.elements)}.`
      : `Not even a small mesh fits the standard lane for this analysis with ${SOLVER_LABELS[model.solver]}.`;
  const fewer =
    model.kind.analysis === "modal"
      ? ", ask for fewer modes"
      : runSteps(model.kind) > 1
        ? ", solve fewer load cases in one run"
        : "";
  const remedies = `Make the mesh coarser${fewer}, or choose another equation solver.`;
  if (over === "time") {
    return (
      `This run is estimated to take ${durationWords(estimate.seconds)} to solve, more than the ${durationWords(settings.standardAdmit)} ` +
      `the standard lane of this server takes, by ${durationWords(estimate.seconds - settings.standardAdmit)}. ${fit} ${remedies}`
    );
  }
  const usable = slots.standardMemoryBytes * estimator.usableMemoryFraction;
  const needed = estimate.memoryBytes * estimator.memoryMargin;
  return (
    `This run is estimated to need ${gib(estimate.memoryBytes)} of memory at its peak, ${gib(needed)} with the estimate's margin, ` +
    `more than the ${gib(usable)} a run may use of the largest solver slot of this server (${gib(slots.standardMemoryBytes)}), ` +
    `by ${gib(needed - usable)}. ${fit} ${remedies}`
  );
}

/**
 * The lanes that share the slots a run of `lane` runs in: where a host reports Quick slots, each
 * lane its own; otherwise a quick run runs in a Standard slot, and the two lanes share them.
 */
function sharing(lane: RunLane, slots: LaneSlots): { lanes: Lane[]; count: number } {
  if (slots.quickSlots > 0) return lane === "quick" ? { lanes: ["quick"], count: slots.quickSlots } : { lanes: ["standard"], count: slots.standardSlots };
  return { lanes: ["quick", "standard"], count: slots.standardSlots };
}

/**
 * The seconds until a run of `lane` is expected to start (SPEC 10.6): the estimated solve time
 * still ahead of it in the slots its lane runs in, shared among those slots, rounded up; the runs
 * queued before it only, when it is queued (`before`). Not a promise: the claim's order is by
 * owner first (17.5), and a quick run goes before a standard one.
 */
export async function expectedStartSeconds(
  db: D1Database,
  lane: RunLane,
  slots: LaneSlots,
  before: { id: string; createdAt: string; system: boolean } | null = null,
): Promise<number> {
  const shared = sharing(lane, slots);
  return Math.ceil((await workAhead(db, shared.lanes, before)) / shared.count);
}

/** The lane settings and the hosts' slots, read together, for a route that sorts a run. */
export async function laneContext(db: D1Database): Promise<{ settings: LaneSettings; slots: LaneSlots }> {
  const [settings, tables] = await Promise.all([laneSettings(db), onlineSlotTables(db)]);
  return { settings, slots: laneSlots(tables) };
}

/**
 * Where a run of an estimate would go, for the estimate's answer (SPEC 4.6), and the seconds a run
 * of it would be held to: the quick lane's (quickSeconds) for a quick run, else the estimate's.
 */
export async function runLanes(
  db: D1Database,
  estimate: Pick<RunEstimate, "seconds" | "memoryBytes">,
  model: LaneModel,
): Promise<{ lanes: RunLanes; seconds: number }> {
  const { settings, slots } = await laneContext(db);
  const quick = quickSeconds(estimate, model, slots);
  const standard = standardSeconds(estimate, model, slots);
  const verdict = sortIntoLane(estimate, settings, slots, estimatorTable, quick, standard);
  const limits = laneLimits(model, settings, slots);
  if ("over" in verdict) {
    const refusal = overLaneWords(verdict.over, { ...estimate, seconds: standard }, model, settings, slots);
    return { lanes: { lane: null, refusal, expectedStartSeconds: null, limits }, seconds: standard };
  }
  return {
    lanes: { lane: verdict.lane, refusal: null, expectedStartSeconds: await expectedStartSeconds(db, verdict.lane, slots), limits },
    seconds: verdict.lane === "quick" ? quick : standard,
  };
}

/**
 * The lane a run goes in, with its lane's stop time, or the words it is refused in before it is
 * queued (SPEC 10.4, 10.5 row 12), for the routes that queue a run. Every account's run is sorted
 * alike, the verification and system accounts' too (M23.2a). `seconds` is the time the run is held
 * to and stores as its estimate's: the quick lane's for a quick run (quickSeconds), else the estimate's.
 */
export async function sortRun(
  db: D1Database,
  estimate: Pick<RunEstimate, "seconds" | "memoryBytes">,
  model: LaneModel,
): Promise<{ lane: RunLane; stopSeconds: number; seconds: number } | { error: string }> {
  const { settings, slots } = await laneContext(db);
  const quick = quickSeconds(estimate, model, slots);
  const standard = standardSeconds(estimate, model, slots);
  const verdict = sortIntoLane(estimate, settings, slots, estimatorTable, quick, standard);
  if ("over" in verdict) return { error: overLaneWords(verdict.over, { ...estimate, seconds: standard }, model, settings, slots) };
  return {
    lane: verdict.lane,
    stopSeconds: laneStopSeconds(verdict.lane, settings),
    seconds: verdict.lane === "quick" ? quick : standard,
  };
}
