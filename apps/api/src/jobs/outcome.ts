// SPDX-License-Identifier: AGPL-3.0-or-later
// How a job that has ended changes the record it worked on (a geometry, a mesh or a run), and
// what its owner is told (docs/ARCHITECTURE.md section 6, failure classification). Used by the
// worker's completion route and by the sweep that fails jobs whose worker is lost (M8.4).

import {
  atLaneStop,
  atStopCeiling,
  atStopFloor,
  type RunFileName,
  validateImportResult,
  validateMeshResult,
  validatePrepareResult,
  validateSolveResult,
} from "@clearfea/spec";
import { tellLedgerEntry } from "../billing/ledger";
import { isMetered, type JobUse, useFor } from "../billing/usage";
import { recordJobFailed, recordJobRetried } from "../db/events";
import { recordImportOutcome } from "../db/geometries";
import { hostOfWorker } from "../db/hosts";
import {
  type Completion,
  failLostJob,
  failQueuedJob,
  type Job,
  lostJobs,
  requeueJob,
  type StopReason,
} from "../db/jobs";
import { recordMeshOutcome } from "../db/meshes";
import { recordPrepareOutcome } from "../db/preparations";
import { getRun, recordRunOutcome } from "../db/runs";
import { endTry, modelSize } from "../db/stats";
import { heartbeatTimeoutSeconds, laneSettings } from "../db/settings";
import type { Env } from "../env";
import { notify, type Seam } from "../seam";
import { earlierImportKept, jobFiles } from "./files";

/** The worker's cause code for a solver stopped past its machine size's memory (M8.5, ADR-082). */
export const OUT_OF_MEMORY = "out_of_memory";

/** The API's cause code for a job whose worker stopped checking in (M8.4). */
export const WORKER_LOST = "worker_lost";

function validatedImportResult(result: unknown) {
  const checked = validateImportResult(result);
  if (!checked.ok) throw new Error("checkedCompletion lets only valid import results through.");
  return checked.value;
}

function validatedMeshResult(result: unknown) {
  const checked = validateMeshResult(result);
  if (!checked.ok) throw new Error("checkedCompletion lets only valid mesh results through.");
  return checked.value;
}

function validatedPrepareResult(result: unknown) {
  const checked = validatePrepareResult(result);
  if (!checked.ok) throw new Error("checkedCompletion lets only valid prepare results through.");
  return checked.value;
}

function validatedSolveResult(result: unknown) {
  const checked = validateSolveResult(result);
  if (!checked.ok) throw new Error("checkedCompletion lets only valid solve results through.");
  return checked.value;
}

/** The run files a solve job stored, whether it succeeded or not (a failed run may have a deck and log). */
async function storedFiles(env: Env, job: Job): Promise<RunFileName[]> {
  const uploads = (await jobFiles(env.DB, job)).filter((f) => f.direction === "upload");
  const stored = await Promise.all(uploads.map((f) => env.FILES.head(f.key)));
  return uploads.filter((_, i) => stored[i] !== null).map((f) => f.name as RunFileName);
}

/** The time a job used, as its owner reads it: seconds below two minutes, then minutes and seconds. */
function usedTime(billedSeconds: number): string {
  if (billedSeconds < 120) return `${billedSeconds} s`;
  return `${Math.floor(billedSeconds / 60)} min ${billedSeconds % 60} s`;
}

/** The API's cause code for a queued job no solver machine could be started for (M10.7, ADR-100). */
export const NO_MACHINE = "no_machine";

/** The API's cause code for a queued job left when the monthly machine-hours cap was reached (M10.7). */
export const MACHINE_HOURS_CAP = "machine_hours_cap";

/** The compute manager's cause codes for a job container that ended without reporting (M12.1, ADR-121). */
export const CONTAINER_EXITED = "container_exited";
export const CONTAINER_START_FAILED = "container_start_failed";

/**
 * Faults of the machine rather than of the job, which a new try may not meet (M12.2, ADR-108): the
 * worker went silent or restarted (a manager restart, a VPS reboot), the job's container was
 * killed from outside, or it did not start. Out of memory, the 13-hour container limit and
 * whatever the worker itself reports are not retried.
 */
const RETRIED_CAUSES = [WORKER_LOST, CONTAINER_EXITED, CONTAINER_START_FAILED];

/** Tries a job gets: the first and at most two more (ADR-108). */
export const MAX_ATTEMPTS = 3;

/** What stopped a try, as its owner reads it. */
const MACHINE_FAULT: Record<string, string> = {
  [WORKER_LOST]: "the machine working on it stopped responding",
  [CONTAINER_EXITED]: "the machine working on it stopped unexpectedly",
  [CONTAINER_START_FAILED]: "the machine could not start it",
};

/**
 * The cause code of an import, a preparation, a mesh or a report that reached its type's time
 * limit (M24.17, ADR-345). The compute manager also reports it, for a job it ended at the limit
 * that the API had not yet asked to stop.
 */
export const TIME_LIMIT = "time_limit";

/** What to try after a job reached its type's time limit, per job type that has one. */
const AT_TIME_LIMIT: Partial<Record<Job["type"], { made: string; of: string; next: string }>> = {
  import: {
    made: "so the file was not imported",
    of: "an import",
    next: "Upload a smaller file, or one part instead of the whole assembly.",
  },
  prepare: {
    made: "so nothing was made from the recipe",
    of: "a preparation",
    next: "Apply fewer steps at a time, or prepare one part instead of the whole assembly.",
  },
  mesh: {
    made: "so no mesh was made",
    of: "a mesh",
    next: "Generate it again with a coarser size, or mesh one part instead of the whole assembly.",
  },
  report: {
    made: "so no report was made",
    of: "a report",
    next: "Make it again with fewer figures; if it is stopped again, report it.",
  },
};

/**
 * A job that ended at its limit, as it is recorded (M24.17, ADR-345). `job` is the held job, asked
 * to stop at its limit; the completion says it stopped (the job honoured the stop, or the compute
 * manager ended it a grace period later) or failed with the cause TIME_LIMIT (the manager's word
 * for the same). A solve ends stopped at its limit, as it always has (M8.3). An import, a
 * preparation, a mesh or a report fails as its owner's, in words that name the limit and what to
 * try: its file, recipe or setting took longer than this site gives the job, so it is not tried
 * again, and a mesh's time counts as a stopped run's does. Other completions pass unchanged, a
 * TIME_LIMIT from a job that was never at its limit among them.
 */
export function atLimit(job: Job, completion: Completion): Completion {
  const reached =
    completion.status === "stopped_at_limit" ||
    (completion.status === "failed" && completion.failureCause === TIME_LIMIT && job.stopRequested === "stopped_at_limit");
  if (!reached) return completion;
  const words = AT_TIME_LIMIT[job.type];
  if (words === undefined) return { status: "stopped_at_limit" };
  const limit = job.stopAfterSeconds === null ? "" : ` (${usedTime(job.stopAfterSeconds)})`;
  const counted = isMetered(job.type) ? " The time it used counts as solver time used." : "";
  return {
    status: "failed",
    failureCategory: "user_fault",
    failureCause: TIME_LIMIT,
    failureMessage:
      `${WORK[job.type]} reached this site's time limit for ${words.of}${limit} and was stopped, ${words.made}.${counted} ${words.next}`,
  };
}

/** The API's cause code for a run stopped at its lane's stop time although its estimate was inside the lane (M23.2a, ADR-368). */
export const LANE_LIMIT = "lane_limit";

/**
 * A run stopped at its lane's stop time, as it is recorded (SPEC 10.7; M23.2a, ADR-368): its stop
 * limit was the lane's, lower than its own multiple of the estimate (`atLaneStop`), and its
 * estimate was inside the lane, as every run's is when it is queued. The estimate was too low, so
 * it is ClearFEA's fault: the run fails as a platform fault with the cause LANE_LIMIT, counts no
 * solver time and is not tried again, since it would stop there again; its try, with its estimate,
 * is the estimator's record of an under-prediction (SPEC 17.8). A stop at a limit its owner set
 * lower than the lane's, and every other completion, pass unchanged.
 */
export async function atLaneLimit(db: D1Database, job: Job, completion: Completion): Promise<Completion> {
  if (job.type !== "solve" || completion.status !== "stopped_at_limit" || job.lane === "light") return completion;
  if (job.stopAfterSeconds === null || job.stopMultiplier === null || job.targetId === null) return completion;
  const estimate = (await getRun(db, job.ownerId, job.targetId))?.estimate ?? null;
  if (estimate === null) return completion;
  // Where the run's own multiple and its lane's stop time are the same, the lane's stop time is
  // what stopped it: its owner lowered nothing (SPEC 10.7).
  const settings = await laneSettings(db);
  const laneStop = job.lane === "quick" ? settings.quickStop : settings.standardStop;
  if (!atLaneStop(job.stopAfterSeconds, estimate.seconds, job.stopMultiplier) && job.stopAfterSeconds !== laneStop) return completion;
  return {
    status: "failed",
    failureCategory: "platform_fault",
    failureCause: LANE_LIMIT,
    failureMessage:
      `The run reached the ${job.lane} lane's stop time of ${usedTime(job.stopAfterSeconds)} and was stopped. ` +
      `It was estimated to take ${usedTime(estimate.seconds)}, inside the lane, so the estimate was too low: this is a fault in ClearFEA, ` +
      "not in your setup, and no solver time is counted. Run it again on a coarser mesh; if it is stopped again, report it.",
  };
}

/** Whether a job that ended with this completion is queued again rather than ended (ADR-108). */
export function retries(job: Job, completion: Completion): boolean {
  return (
    completion.status === "failed" &&
    completion.failureCategory === "platform_fault" &&
    RETRIED_CAUSES.includes(completion.failureCause) &&
    job.attempt < MAX_ATTEMPTS &&
    job.stopRequested === null
  );
}

/** The line a job queued again gets in its log, which a run shows as its solver log. */
export function requeueNote(job: Job, cause: string): string {
  return (
    `\n[ClearFEA] Try ${job.attempt} of ${MAX_ATTEMPTS} stopped because ${MACHINE_FAULT[cause] ?? cause} (${cause}), ` +
    `a fault in ClearFEA, not in your setup. No solver time is counted for it, and the job is queued again.\n`
  );
}

/**
 * Queues a job a machine fault ended again (ADR-108), or returns null when it is not retried: the
 * cause is not a machine fault, its tries are used up, it was asked to stop, or it changed meanwhile.
 */
export async function retryJob(env: Env, job: Job, completion: Completion): Promise<Job | null> {
  if (!retries(job, completion) || completion.status !== "failed") return null;
  const requeued = await requeueJob(env.DB, job, requeueNote(job, completion.failureCause));
  // The try that ended keeps its statistics; the next claim starts a new row (M12.3, ADR-109).
  if (requeued !== null && job.claimedBy !== null) {
    await endTry(env.DB, job.claimedBy, job, completion, await modelSize(env.DB, job, completion));
  }
  if (requeued !== null) await recordJobRetried(env.DB, job, completion.failureCause, MAX_ATTEMPTS);
  return requeued;
}

/**
 * A machine fault that ends a job, with what its owner is told: what stopped it, how many tries
 * it had and that no solver time is counted. Other completions pass unchanged.
 */
export function finalMachineFault(job: Job, completion: Completion): Completion {
  if (
    completion.status !== "failed" ||
    completion.failureCategory !== "platform_fault" ||
    !RETRIED_CAUSES.includes(completion.failureCause) ||
    completion.failureCause === WORKER_LOST // lostCompletion words its own
  ) {
    return completion;
  }
  const what = MACHINE_FAULT[completion.failureCause];
  return {
    ...completion,
    failureMessage:
      `${WORK[job.type]} stopped because ${what} (${completion.failureCause}). ` +
      `This is a fault in ClearFEA, not in your setup, so no solver time is counted.${tries(job)}${AGAIN[job.type]}`,
  };
}

/** How many tries a job had, when it had more than one. */
function tries(job: Job): string {
  return job.attempt > 1 ? ` It stopped this way on all ${job.attempt} tries.` : "";
}

/** The API's cause codes for a job the admin ended or queued again from the dashboard (M13.2, ADR-127). */
export const CANCELLED_BY_ADMIN = "cancelled_by_admin";
export const REQUEUED_BY_ADMIN = "requeued_by_admin";

/** Causes the API itself explains, whoever's fault: its message replaces the generic fault text. */
const EXPLAINED_BY_API = [OUT_OF_MEMORY, NO_MACHINE, MACHINE_HOURS_CAP, CANCELLED_BY_ADMIN, LANE_LIMIT, ...RETRIED_CAUSES];

/**
 * What the owner is told about a failed job: the worker's message when it is their fault, and
 * the API's own when a run ran out of memory, whoever's fault it is, or the worker was lost.
 */
function problem(completion: Extract<Completion, { status: "failed" }>, ours: string): string {
  const explained =
    completion.failureCategory === "user_fault" || EXPLAINED_BY_API.includes(completion.failureCause);
  if (explained && completion.failureMessage) {
    return completion.failureMessage;
  }
  return ours.replace("{cause}", completion.failureCause);
}

const IMPORT_FAULT =
  "The import stopped because of a fault in ClearFEA, not in your file ({cause}). Upload the file again; if it fails again, report it.";
const RUN_FAULT =
  "The run stopped because of a fault in ClearFEA, not in your setup ({cause}). The solver log shows what happened. Run it again; if it fails again, report it.";
const PREPARE_FAULT =
  "Preparing stopped because of a fault in ClearFEA, not in your recipe ({cause}). Apply the recipe again; if it fails again, report it.";
const PREPARE_STOPPED =
  "Preparing was stopped before it finished, so nothing was made from the recipe. Apply it again; if it is stopped again, report it.";
/** A prepare job its owner cancelled (M24.36, ADR-404): a preview or a Re-detect, or an applied recipe. */
const PREVIEW_CANCELLED = "You cancelled it before it finished. Nothing was changed.";
const PREPARE_CANCELLED = "You cancelled it before it finished, so nothing was made from the recipe and the model is as it was.";
const MESH_FAULT =
  "Meshing stopped because of a fault in ClearFEA, not in your setup ({cause}). Generate the mesh again; if it fails again, report it.";
/**
 * The worker's causes of a mesh that is likely to stop at the same place again with the same settings
 * (M24.39, ADR-412): the advice is another mesh, never the same one again (`CRASHES` of the worker's
 * prep/evidence.py).
 */
const REPEATING_MESH_FAULTS = ["engine_crashed", "engine_error", "adapter_error", "handover_mismatch", "volume_unmeasured"];
const MESH_FAULT_REPEATS =
  "Meshing stopped because of a fault in ClearFEA, not in your setup ({cause}). The same settings are likely to stop it at the same place again. " +
  "Choose another fineness, or another method or volume algorithm, and generate the mesh; if that fails too, report it.";
/** The model the mesher read is not the one the import read, which no mesh setting changes. */
const MESH_MODEL_FAULT =
  "Meshing stopped because of a fault in ClearFEA, not in your setup ({cause}): the model was not read as it was at its import. " +
  "No mesh setting changes that. Upload the file again; if its mesh fails too, report it.";

/** The words of a mesh that failed for a fault in ClearFEA, by its cause. */
function meshFault(cause: string): string {
  if (cause === "topology_mismatch") return MESH_MODEL_FAULT;
  return REPEATING_MESH_FAULTS.includes(cause) ? MESH_FAULT_REPEATS : MESH_FAULT;
}

/**
 * What the owner is told about a mesh that ended without being made: theirs to cancel (M24.36,
 * ADR-404), with the time that counts, or a failure's words. A mesh at its time limit has failed
 * with words of its own (`atLimit`).
 */
function meshProblem(completion: Exclude<Completion, { status: "succeeded" }>, use: JobUse | null): string {
  if (completion.status === "failed") return problem(completion, meshFault(completion.failureCause));
  const time = use === null ? "" : ` after ${usedTime(use.billedSeconds)}`;
  const counted = use?.counted ? " The time it used counts as solver time used." : "";
  return `You cancelled the mesh${time}.${counted} Generate it again when you need it.`;
}

/** What the owner is told about a run that stopped because it was asked to (M8.2, M8.3). */
function stoppedProblem(reason: StopReason, use: JobUse | null, job: Job | null): string {
  const time = use === null ? "" : ` after ${usedTime(use.billedSeconds)}`;
  const counted = use?.counted ? " The time it used counts as solver time used." : "";
  if (reason === "cancelled") return `You cancelled the run${time}.${counted} Run it again for results.`;
  const from = (seconds: number) =>
    atStopCeiling(seconds) ? "the 12-hour ceiling" : atStopFloor(seconds) ? "the shortest a run may have" : `${job?.stopMultiplier} × the estimated time`;
  const limit =
    job?.stopAfterSeconds == null || job.stopMultiplier === null ? "" : ` of ${usedTime(job.stopAfterSeconds)} (${from(job.stopAfterSeconds)})`;
  return (
    `The run reached its stop limit${limit} and was stopped${time}.${counted} ` +
    "If it needs longer, raise the stop limit and run it again; a coarser mesh or a faster solver also shortens it."
  );
}

/**
 * Whether a cancelled import's geometry may go back to its earlier import (`earlierImportKept`).
 * The job has ended by now, so a store that does not answer must not leave the geometry waiting
 * for it: it then reads as cancelled.
 */
async function earlierKept(env: Env, job: Job): Promise<boolean> {
  try {
    return await earlierImportKept(env, job);
  } catch (error) {
    console.error("The files of a cancelled import could not be looked at; its geometry is not put back.", error);
    return false;
  }
}

/**
 * Applies an ended job to the record it worked on, then tells the seam's `onJobFinished` hook
 * (M18.2, SPEC 17.14): after the fact, so nothing the hook does or throws changes what was
 * recorded. `seconds` is the solver time the job counts: its measured seconds when they count,
 * 0 for a job that is not metered or counts nothing (a fault in ClearFEA). A job whose time
 * counts got its ledger entry with its completion; the `onLedgerEntry` hook is told of it here
 * too, after `onJobFinished` (ADR-169).
 */
export async function recordOutcome(env: Env, job: Job, completion: Completion, use: JobUse | null, seam: Seam): Promise<void> {
  if (job.type === "import") {
    await recordImportOutcome(
      env.DB,
      job,
      completion.status === "succeeded"
        ? { status: "succeeded", result: validatedImportResult(completion.result) }
        : completion.status === "failed"
          ? { status: "failed", problem: problem(completion, IMPORT_FAULT) }
          : { status: "cancelled", earlierKept: await earlierKept(env, job) },
    );
  }
  // A prepare job's failure is read from the job itself (prepareProblem); a preview makes nothing.
  if (job.type === "prepare" && completion.status === "succeeded") {
    await recordPrepareOutcome(env.DB, job, validatedPrepareResult(completion.result));
  }
  if (job.type === "mesh") {
    await recordMeshOutcome(
      env.DB,
      job,
      completion.status === "succeeded"
        ? { status: "succeeded", result: validatedMeshResult(completion.result) }
        : { status: "failed", problem: meshProblem(completion, use) },
    );
  }
  if (job.type === "solve") {
    await recordRunOutcome(
      env.DB,
      job,
      completion.status === "succeeded"
        ? { status: "succeeded", result: validatedSolveResult(completion.result) }
        : completion.status === "failed"
          ? { status: "failed", problem: problem(completion, RUN_FAULT) }
          : { status: completion.status, problem: stoppedProblem(completion.status, use, job) },
      await storedFiles(env, job),
    );
  }
  // Report jobs are read from the job itself (db/reports.ts); noop jobs change nothing.
  await notify(seam, "onJobFinished", async () =>
    seam.ext.hooks.onJobFinished(env, {
      id: job.id,
      ownerId: job.ownerId,
      type: job.type,
      status: job.status,
      seconds: use?.counted ? use.billedSeconds : 0,
      host: job.claimedBy === null ? null : await hostOfWorker(env.DB, job.claimedBy),
    }),
  );
  if (use?.counted) await tellLedgerEntry(env, seam, { ownerId: job.ownerId, seconds: use.billedSeconds, kind: "use" });
}

/**
 * What the owner of a prepare job that ended without success is told (M20.3c): the worker's words
 * when their recipe caused it, and ClearFEA's own, with the cause, when ClearFEA did. Null for a
 * job that has not ended so.
 */
export function prepareProblem(job: Job): string | null {
  // Its owner cancelled it (M24.36); one an admin ended is a fault in ClearFEA (cancelAsAdmin).
  if (job.status === "cancelled") return job.params?.preview === false ? PREPARE_CANCELLED : PREVIEW_CANCELLED;
  // One at its time limit fails with words of its own (M24.17, atLimit), so none ends so.
  if (job.status === "stopped_at_limit") return PREPARE_STOPPED;
  if (job.status !== "failed" || job.failureCategory === null) return null;
  return problem(
    {
      status: "failed",
      failureCategory: job.failureCategory,
      failureCause: job.failureCause ?? "unknown",
      failureMessage: job.failureMessage,
    },
    PREPARE_FAULT,
  );
}

/** What to do again after a lost worker, per job type. */
const AGAIN: Record<Job["type"], string> = {
  noop: "",
  import: " Upload the file again; if it fails again, report it.",
  prepare: " Apply the recipe again; if it fails again, report it.",
  mesh: " Generate the mesh again; if it fails again, report it.",
  solve: " Run it again; if it fails again, report it.",
  report: " Make the report again; if it fails again, report it.",
};

const WORK: Record<Job["type"], string> = {
  noop: "The job",
  import: "The import",
  prepare: "Preparing",
  mesh: "Meshing",
  solve: "The run",
  report: "The report",
};

/** The completion of a job whose worker is lost: a fault in ClearFEA, with what the owner is told. */
export function lostCompletion(job: Job, timeoutSeconds: number): Extract<Completion, { status: "failed" }> {
  return {
    status: "failed",
    failureCategory: "platform_fault",
    failureCause: WORKER_LOST,
    failureMessage:
      `${WORK[job.type]} stopped because the machine working on it stopped responding ` +
      `(no check-in for ${timeoutSeconds} s). This is a fault in ClearFEA, not in your setup, so no solver time is counted.` +
      tries(job) +
      AGAIN[job.type],
  };
}

/** The time a lost job is known to have had the machine: from its claim to its last heartbeat. */
export function lostBillableMs(job: Job): number {
  if (job.claimedAt === null || job.heartbeatAt === null) return 0;
  return Math.max(0, Math.round(Date.parse(job.heartbeatAt) - Date.parse(job.claimedAt)));
}

/**
 * Queues again or fails every job whose worker is lost (M8.4, M12.2): silent for the heartbeat
 * timeout (the cron), or, when `claimingWorker` is given, only the jobs held by that worker now
 * asking for a job, which had restarted (a claim). Each is a fault in ClearFEA, counting nothing. A job
 * with tries left is queued again (ADR-108); the rest fail, and their records say so. Returns how
 * many it queued again or failed.
 */
export async function sweepLostJobs(env: Env, seam: Seam, claimingWorker: string | null = null): Promise<number> {
  const timeout = await heartbeatTimeoutSeconds(env.DB);
  let failed = 0;
  for (const lost of await lostJobs(env.DB, timeout, claimingWorker)) {
    const completion = lostCompletion(lost, timeout);
    if (retries(lost, completion)) {
      if ((await retryJob(env, lost, completion)) !== null) failed += 1;
      continue; // else it checked in or completed meanwhile
    }
    const billableMs = lostBillableMs(lost);
    const use = lost.machineSize === null ? null : useFor(billableMs, completion);
    const job = await failLostJob(env.DB, lost, completion, billableMs, use);
    if (job === null) continue; // it checked in or completed meanwhile
    if (lost.claimedBy !== null) await endTry(env.DB, lost.claimedBy, job, completion, await modelSize(env.DB, job, completion));
    await recordJobFailed(env.DB, lost, completion);
    await recordOutcome(env, job, completion, use, seam);
    failed += 1;
  }
  return failed;
}

/** The completion of a job the admin cancelled: not the owner's doing, so it never counts. */
export function adminCancelCompletion(job: Job): Extract<Completion, { status: "failed" }> {
  return {
    status: "failed",
    failureCategory: "platform_fault",
    failureCause: CANCELLED_BY_ADMIN,
    failureMessage:
      `${WORK[job.type]} was stopped by the ClearFEA administrator (${CANCELLED_BY_ADMIN}). ` +
      `This is not a fault in your setup, so no solver time is counted.${AGAIN[job.type]}`,
  };
}

/**
 * Ends a queued, claimed or running job of any owner from the dashboard (M13.2, ADR-127): at once,
 * as a fault in ClearFEA, counting nothing, with its record told why. A worker still on it is told to stop
 * by its next heartbeat. Returns the ended job, or null when it had ended or changed meanwhile.
 */
export async function cancelAsAdmin(env: Env, job: Job, seam: Seam): Promise<Job | null> {
  const completion = adminCancelCompletion(job);
  if (job.status === "queued") {
    const ended = await failQueuedJob(env.DB, job.id, completion);
    if (ended !== null) await recordOutcome(env, ended, completion, null, seam);
    return ended;
  }
  if (job.status !== "claimed" && job.status !== "running") return null;
  const billableMs = lostBillableMs(job);
  const use = job.machineSize === null ? null : useFor(billableMs, completion);
  const ended = await failLostJob(env.DB, job, completion, billableMs, use);
  if (ended === null) return null;
  if (job.claimedBy !== null) {
    await endTry(env.DB, job.claimedBy, ended, completion, await modelSize(env.DB, ended, completion));
  }
  await recordOutcome(env, ended, completion, use, seam);
  return ended;
}

/**
 * Takes a claimed or running job from its worker and queues it again from the dashboard (M13.2,
 * ADR-127), for a worker that hangs: counting nothing, with a line in its log, its try ended and the
 * retry recorded. Its record keeps waiting. Returns the queued job, or null when it had ended,
 * been asked to stop or changed meanwhile.
 */
export async function requeueAsAdmin(env: Env, job: Job): Promise<Job | null> {
  if (job.status !== "claimed" && job.status !== "running") return null;
  const note =
    `\n[ClearFEA] The administrator stopped try ${job.attempt} and queued the job again, so it starts over. ` +
    "No solver time is counted for the stopped try.\n";
  const requeued = await requeueJob(env.DB, job, note);
  if (requeued === null) return null;
  const completion: Completion = {
    status: "failed",
    failureCategory: "platform_fault",
    failureCause: REQUEUED_BY_ADMIN,
    failureMessage: null,
  };
  if (job.claimedBy !== null) {
    await endTry(env.DB, job.claimedBy, job, completion, await modelSize(env.DB, job, completion));
  }
  await recordJobRetried(env.DB, job, REQUEUED_BY_ADMIN, MAX_ATTEMPTS);
  return requeued;
}
