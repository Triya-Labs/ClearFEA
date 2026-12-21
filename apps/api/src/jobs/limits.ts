// SPDX-License-Identifier: AGPL-3.0-or-later
// What one user, and everyone together, may queue (M11.3, ADR-112), and the one place a server's
// machines are told about new work from a request: after a route that queued a job. Every route
// that queues a job checks `queueRefusal` first and is wrapped in `launchesMachines`. The same check
// refuses every job while the solver is offline (M12.4, ADR-120; ADR-321 reading 5). After this repository's
// own limits it asks the extension seam, where a server adds rules of its own (M18.2, SPEC
// 17.14, ADR-166). The storage limit is one of this repository's own: a run, and a STEP upload
// (whose route asks `storageRefusal` itself, before the file is stored), is refused while what its
// user stores outside the trash is at or over it (SPEC 15.6, M23.5, ADR-322).

import { countedBytes, type JobType, storageLimitWords } from "@clearfea/spec";
import type { Context, MiddlewareHandler } from "hono";
import { solverOffline } from "../db/hosts";
import { type Lane, queueCounts, storedLane } from "../db/jobs";
import { queueLimits, storageSettings } from "../db/settings";
import { measureStorage } from "../db/storage";
import { isMetered } from "../billing/usage";
import type { Env } from "../env";
import type { Extensions, RequestMeta, Verdict } from "../extensions";
import { seamOf } from "../seam";
import { provision } from "./provision";
import { SYSTEM_ACCOUNT_ID } from "../db/policy";
import { VERIFICATION_USER_ID } from "../session/verification";

/**
 * The accounts the token signs in, whose runs a day are not counted and whose storage is not held
 * to the limit: the live checks', which keeps every project it makes, and the examples loader's,
 * whose space holds the examples and verification cases, counted against nobody (SPEC 15.6).
 */
const UNLIMITED_RUNS = new Set([VERIFICATION_USER_ID, SYSTEM_ACCOUNT_ID]);

const LANE_WORK: Record<Lane, string> = {
  quick: "runs in the quick lane",
  standard: "runs in the standard lane",
  light: "imports, meshes and reports",
};

/** Why a job may not be queued now, and the status that says so. */
export interface Refusal {
  error: string;
  /**
   * 503 while the solver host is offline (nothing the user does fixes it), 429 for a limit
   * (waiting does), 403 over the storage limit (freeing space does, M23.5). A server's own rule,
   * asked through the seam, may also answer 403.
   */
  status: 403 | 429 | 503;
  /** When trying again can work (UTC, ISO 8601), where a server's own rule says so. */
  retryAt?: string;
}

/** A job about to be queued, as the checks are told of it. */
export interface AskedJob {
  userId: string;
  type: JobType;
  /** The SHA-256 of the STEP file the job works on (SPEC 18.4); absent for a no-op job and for a file uploaded before hashes were taken. */
  geometrySha256?: string | null;
  /** A run's estimated time. Absent where this repository estimates none (a mesh), which the seam is told as 0. */
  estimateSeconds?: number;
  /** A run's estimated memory. Absent, and told as 0, for every other job. */
  memoryBytes?: number;
  /** A run's lane, from its estimate (M23.2a, ADR-368); absent for every other job, whose type gives it. */
  lane?: Lane;
}

export const HOST_OFFLINE =
  "The solver is offline, so no new imports, meshes, runs or reports can start. The admin has been told on the admin page and restarts it by hand; try again later. Work already queued waits and starts when the solver is back.";

/**
 * Why no job may be queued on this site now, or null: while the solver is offline (M12.4, ADR-106
 * item 3), which on a server any host has checked in to is while none has for
 * `host_silent_seconds` (M23.1a, ADR-321 reading 5), whatever MACHINES says. A server no host has
 * checked in to refuses nothing for it.
 */
export async function hostRefusal(env: Env): Promise<string | null> {
  return (await solverOffline(env.DB)) ? HOST_OFFLINE : null;
}

/**
 * Why a job may not be queued for the user now, in plain words, or null when it may: this
 * repository's own limits first (`limitRefusal`), then a server's own rules through the seam
 * (`seamRefusal`). The first refusal is the answer. Checked before the job is queued, not in one
 * statement with it, so two requests at the same moment can each pass and queue one job over a
 * limit; the limits only keep the queue fair.
 */
export async function queueRefusal(ext: Extensions, env: Env, job: AskedJob, meta: RequestMeta): Promise<Refusal | null> {
  return (await limitRefusal(env, job.userId, job.type, job.lane)) ?? (await seamRefusal(ext, env, job, meta));
}

/**
 * This repository's own limits: the solver host offline, then the queue limits, in the job's lane
 * (a run's from its estimate, M23.2a; any other job's from its type), then, for a run,
 * the storage limit. The daily run count leaves out the verification account, whose quick live
 * check alone starts about 30 runs, and the system account, whose loader runs every example and
 * verification case (M19.6a); so does the storage limit.
 */
export async function limitRefusal(env: Env, userId: string, type: JobType, lane: Lane = storedLane(type)): Promise<Refusal | null> {
  const offline = await hostRefusal(env);
  if (offline !== null) return { error: offline, status: 503 };
  const problem = await limitProblem(env, userId, type, lane);
  if (problem !== null) return { error: problem, status: 429 };
  return type === "solve" ? await storageRefusal(env, userId) : null;
}

/**
 * Why the user may not add to what they store now (SPEC 15.6, M23.5, ADR-322), or null: what
 * their records name outside the trash, measured from the files, is at or over the limit
 * (`storage_free_bytes`). Asked before a run is queued, before a STEP upload, a report figure or a
 * project's thumbnail is stored, and before a project or a folder is taken out of the trash (with
 * `restoreLimitWords`); nothing else is refused for it (a mesh, a preparation or a report of work
 * already made, a copy of an example, which stores nothing). Like the queue limits, it is asked
 * before the work is made, not in one statement with it, so two requests at once can each pass.
 */
export async function storageRefusal(
  env: Env,
  userId: string,
  words: (counted: number, limit: number) => string = storageLimitWords,
): Promise<Refusal | null> {
  if (UNLIMITED_RUNS.has(userId)) return null;
  const [settings, use] = await Promise.all([storageSettings(env.DB), measureStorage(env.DB, env.FILES, userId)]);
  const counted = countedBytes(use);
  if (counted < settings.freeBytes) return null;
  return { error: words(counted, settings.freeBytes), status: 403 };
}

function refusalOf(verdict: Verdict): Refusal | null {
  if (verdict.allow) return null;
  return { error: verdict.error, status: verdict.status, ...(verdict.retryAt !== undefined && { retryAt: verdict.retryAt }) };
}

/**
 * A server's own rules, asked through the seam in this order (SPEC 17.14): `abuse.checkJob` with
 * the geometry's hash and who is asking; for a metered job `entitlements.checkRun` with the
 * estimate; `scheduler.admit`. The first refusal is returned with its own words, status and
 * retry time (rule 3); a later check is then not asked. With the open defaults all three allow.
 */
export async function seamRefusal(ext: Extensions, env: Env, job: AskedJob, meta: RequestMeta): Promise<Refusal | null> {
  const { userId, type } = job;
  const estimateSeconds = job.estimateSeconds ?? 0;
  const abuse = refusalOf(
    await ext.abuse.checkJob(env, { userId, type, ...(job.geometrySha256 != null && { geometrySha256: job.geometrySha256 }) }, meta),
  );
  if (abuse !== null) return abuse;
  if (isMetered(type)) {
    const entitled = refusalOf(await ext.entitlements.checkRun(env, { userId, type, estimateSeconds }));
    if (entitled !== null) return entitled;
  }
  return refusalOf(
    await ext.scheduler.admit(env, { userId, type, lane: job.lane ?? storedLane(type), estimateSeconds, memoryBytes: job.memoryBytes ?? 0 }),
  );
}

async function limitProblem(env: Env, userId: string, type: JobType, lane: Lane): Promise<string | null> {
  const [limits, counts] = await Promise.all([queueLimits(env.DB), queueCounts(env.DB, userId, lane)]);
  if (counts.allWaiting >= limits.totalCap) {
    return `The solver queue is full: ${counts.allWaiting} jobs are waiting. Try again in a few minutes.`;
  }
  if (counts.userWaiting >= limits.waitingPerUser) {
    return `You already have ${counts.userWaiting} ${LANE_WORK[lane]} waiting to start, the most one account may queue. Wait for one to start, or cancel one, then try again.`;
  }
  if (type === "solve" && !UNLIMITED_RUNS.has(userId) && counts.runsToday >= limits.runsPerDay) {
    return `You have started ${counts.runsToday} runs today, the most one account may start in a day. Runs can be started again after midnight UTC.`;
  }
  return null;
}

/** The refusal as the API's answer; a retry time is given in the body and as `Retry-After`, in seconds from now. */
export function refused(c: Context, refusal: Refusal): Response {
  if (refusal.retryAt === undefined) return c.json({ error: refusal.error }, refusal.status);
  const wait = Math.ceil((Date.parse(refusal.retryAt) - Date.now()) / 1000);
  return c.json(
    { error: refusal.error, retryAt: refusal.retryAt },
    refusal.status,
    Number.isFinite(wait) ? { "Retry-After": String(Math.max(0, wait)) } : {},
  );
}

/**
 * Runs after a route that queues a job: the seam's provisioner is told how much work waits in
 * each lane, after the answer has gone (M18.3, SPEC 17.14). The open default starts nothing, except
 * on cloud machines, where it runs the launcher as before (M10.7, ADR-100). Only these routes and
 * the per-minute cron ask it (M11.3, ADR-112); polls and other changes never do.
 */
export const launchesMachines: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  await next();
  if (c.res.status >= 400) return;
  let context: typeof c.executionCtx;
  try {
    context = c.executionCtx;
  } catch {
    return; // no execution context: app.request in tests, where nothing may reach AWS
  }
  context.waitUntil(
    provision(c.env, seamOf(c)).catch((error) => console.error("Telling the machines about new work failed after a request:", error)),
  );
};
