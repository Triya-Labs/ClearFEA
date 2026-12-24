// SPDX-License-Identifier: AGPL-3.0-or-later
// The lanes on screen (M23.2b, ADR-375): the lane a run would go in and when it would start, as
// rows of the Solver panel's Estimate group (SPEC 4.6, 13.8); the lane, the place in the queue
// and the expected start while a run waits, and the steps finished while it solves (SPEC 10.6,
// ADR-321 reading 10). The words of a refusal over the standard lane are the API's own, shown as
// an Error before the run (SPEC 10.5 row 12) by the workbench's blockers. A queued run that no
// solver slot of the machines taking work holds says so instead of a start time (M24.24, ADR-383).

import type { JobWait, LaneLimit, RunLanes, RunView } from "@clearfea/spec";
import { memory } from "../billing/estimate";
import { waitWords } from "../layout/LoadIndicator";
import { ReadRow } from "../ui";

/** A run's lane as a value on screen. */
export const LANE_NAMES: Record<"quick" | "standard", string> = { quick: "Quick", standard: "Standard" };

const count = (n: number) => n.toLocaleString("en-US");

/** A lane's time in words: "1 min", "7 min 30 s", "45 s", "2 h". */
export function laneTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return [h > 0 ? `${h} h` : null, m > 0 ? `${m} min` : null, s > 0 || seconds < 60 ? `${s} s` : null]
    .filter((part) => part !== null)
    .join(" ");
}

/**
 * When a run would start or is expected to: "now" when nothing is ahead, else "in about 4
 * minutes" or "in less than a minute", never sooner than the server's figure (`waitWords`, M22.3).
 */
export function startWords(seconds: number): string {
  return seconds <= 0 ? "now" : `in ${waitWords(seconds)}`;
}

/**
 * One lane's limits in a sentence, with about how large a model like this one fits it (SPEC 4.6,
 * 10.4), in degrees of freedom and in elements (M24.34, ADR-398).
 */
function limitSentence(limit: LaneLimit): string {
  const fit =
    limit.dofs > 0
      ? `a model like this one may have about ${count(limit.dofs)} degrees of freedom in it with this analysis and solver, about ${count(limit.elements)} elements`
      : "no model like this one fits it with this analysis and solver";
  return `The ${limit.lane} lane takes runs estimated at up to ${laneTime(limit.admitSeconds)} and stops them at ${laneTime(limit.stopSeconds)}; ${fit}.`;
}

/** What the Lane row's ? mark says: each lane's limits and the size of model that fits it. */
export function laneHint(lanes: RunLanes): string {
  const limits = [...lanes.limits].sort((a, b) => a.admitSeconds - b.admitSeconds).map(limitSentence);
  return `${limits.join(" ")} A run goes in the first lane its estimated time and memory fit.`;
}

/**
 * The solver threads the server reports for PaStiX in the slots a run of this mesh may go in, its
 * lane's, or the standard lane's when it is over both (M24.27, ADR-386); null where the server
 * gives none.
 */
export function laneThreads(lanes: RunLanes | null): number | null {
  const lane = lanes?.lane ?? "standard";
  return lanes?.limits.find((limit) => limit.lane === lane)?.threads ?? null;
}

/**
 * The lane rows of the Solver panel's Estimate group (SPEC 4.6, 13.8): the lane a run of this
 * mesh would go in and, for a lane, when it would start if Run were pressed now. Over the standard
 * lane the row says None; the API's words are the Error the Checks group lists (SPEC 10.5 row 12).
 */
export function LaneRows({ lanes }: { lanes: RunLanes | null }) {
  if (lanes === null) return null;
  return (
    <>
      <ReadRow name="Lane" hint={laneHint(lanes)} state={lanes.lane === null ? "error" : undefined}>
        <span data-testid="estimate-lane">{lanes.lane === null ? "None: over the standard lane" : LANE_NAMES[lanes.lane]}</span>
      </ReadRow>
      {lanes.lane !== null && lanes.expectedStartSeconds !== null && (
        <ReadRow name="Starts" figures hint="If Run is pressed now: the estimated solve time of the runs ahead in this lane, shared among its solver slots. A guide, not a promise.">
          <span data-testid="estimate-start">{startWords(lanes.expectedStartSeconds)}</span>
        </ReadRow>
      )}
    </>
  );
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  return `${n}${tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}

/** The lane a run's solve job is in, from its wait while queued, else from its record. */
export function runLane(run: Pick<RunView, "slot">, wait: JobWait | null): "quick" | "standard" | null {
  const lane = wait?.lane ?? run.slot.slotClass;
  return lane === "quick" || lane === "standard" ? lane : null;
}

/** The lane a run's solve job is in, as a row of the run's view; nothing for a run from before the lanes. */
export function LaneRow({ run, wait = null }: { run: Pick<RunView, "slot">; wait?: JobWait | null }) {
  const lane = runLane(run, wait);
  if (lane === null) return null;
  return (
    <ReadRow name="Lane">
      <span data-testid="run-lane">{LANE_NAMES[lane]}</span>
    </ReadRow>
  );
}

/** The Expected start row's value while no solver slot holds the run (M24.24, ADR-383). */
export const NO_SLOT_START = "Not known";

/** Why it is not known, behind the row's ? mark. */
const NO_SLOT_HINT =
  "No machine now taking work has a solver slot with the memory this run is estimated to need, so no start time can be given.";

/**
 * What the run's stage says while no solver slot of the machines taking work holds the run's
 * estimated memory (M24.24, ADR-383): the server's word (`noSlotHolds`), by the claim's own rule.
 * "May wait", since the open scheduler does not weigh a run's memory against the asking slot, so a
 * smaller slot can still be given it.
 */
export function noSlotWords(memoryBytes: number | null): string {
  const peak = memoryBytes === null ? "the memory this run is estimated to need" : `this run's estimated peak memory of ${memory(memoryBytes)}`;
  return (
    `Waiting for the solver: no machine now taking work has a solver slot that holds ${peak}. ` +
    "The run may wait until a machine with enough memory takes work; it can be cancelled."
  );
}

/**
 * A run while its solve job waits (SPEC 10.6): its lane, its place in the queue and the
 * expected start, each where the server gives it; no start time while no slot holds the run.
 */
export function WaitingRows({ run, wait }: { run: Pick<RunView, "slot">; wait: JobWait | null }) {
  return (
    <>
      <LaneRow run={run} wait={wait} />
      {wait?.queuePosition != null && (
        <ReadRow name="Place in the queue" figures>
          <span data-testid="run-queue-place">{ordinal(wait.queuePosition)}</span>
        </ReadRow>
      )}
      {wait?.noSlotHolds === true && (
        <ReadRow name="Expected start" state="warn" hint={NO_SLOT_HINT}>
          <span data-testid="run-expected-start">{NO_SLOT_START}</span>
        </ReadRow>
      )}
      {wait?.noSlotHolds !== true && wait?.expectedStartSeconds !== undefined && (
        <ReadRow
          name="Expected start"
          figures
          hint="The estimated solve time of the runs ahead in this lane, shared among its solver slots. A guide, not a promise."
        >
          <span data-testid="run-expected-start">{startWords(wait.expectedStartSeconds)}</span>
        </ReadRow>
      )}
    </>
  );
}

/** Steps finished of a run of several (ADR-321 reading 10): "1 of 3 steps"; null for one step. */
export function stepsWords(progress: RunView["progress"]): string | null {
  const done = progress?.stepsDone;
  const steps = progress?.steps;
  if (done == null || steps == null) return null;
  return `${Math.min(done, steps)} of ${steps} steps`;
}
