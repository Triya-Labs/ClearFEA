// SPDX-License-Identifier: AGPL-3.0-or-later
// How a job that has not finished is getting on (M11.2, ADR-112): sent as `wait` with the answers
// the screens poll, so one request tells them the job's state, its place in the queue, whether a
// solver machine is starting for it, and when asking again is worth it.

import type { JobStatus, JobWait } from "@clearfea/spec";
import { getJob, heldBySomeSlot, queuePlace } from "../db/jobs";
import { vpsMachines } from "../db/machines";
import { SYSTEM_ACCOUNT_ID } from "../db/policy";
import type { Env } from "../env";
import { machineStarting } from "../launcher";
import { expectedStartSeconds, laneContext } from "./lanes";

/** The longest `retryAfter`; the browser never waits longer between checks either. */
export const MAX_RETRY_AFTER = 30;

const ACTIVE: readonly JobStatus[] = ["queued", "claimed", "running"];

/**
 * Seconds before asking again is worth it: a job a worker is on changes stage often, so soon; a
 * queued job waits at least for the jobs ahead of it; a machine start takes 1 to 3 minutes.
 */
export function retryAfter(status: JobStatus, queuePosition: number | null, starting: boolean): number {
  if (status !== "queued") return 2;
  const behind = Math.min(MAX_RETRY_AFTER, 5 * (queuePosition ?? 1));
  return starting ? Math.max(15, behind) : behind;
}

/**
 * The job's wait, or undefined when there is no job or it has finished. Owner-scoped. A queued
 * run also says when it is expected to start (SPEC 10.6; M23.2a, ADR-368), unless no slot of the
 * hosts checking in holds its estimated memory (M24.24, ADR-383): then it says so instead
 * (`noSlotHolds`), by the claim's own rule, and gives no start time, since none can be kept.
 */
export async function jobWait(env: Env, userId: string, jobId: string | null): Promise<JobWait | undefined> {
  if (jobId === null) return undefined;
  const job = await getJob(env.DB, userId, jobId);
  if (job === null || !ACTIVE.includes(job.status)) return undefined;
  const place = job.status === "queued" ? await queuePlace(env.DB, userId, job.id, vpsMachines(env)) : null;
  const starting = place?.machineSize ? await machineStarting(env, place.machineSize) : false;
  const queuePosition = place?.position ?? null;
  const wait: JobWait = {
    status: job.status,
    queuePosition,
    machineStarting: starting,
    retryAfter: retryAfter(job.status, queuePosition, starting),
    lane: job.lane,
    // Its owner cancelled it and the worker has not stopped yet (M24.36, ADR-404).
    ...(job.stopRequested === "cancelled" && { cancelling: true as const }),
  };
  if (job.status !== "queued" || job.lane === "light") return wait;
  if (!(await heldBySomeSlot(env.DB, userId, job.id))) return { ...wait, noSlotHolds: true };
  const { slots } = await laneContext(env.DB);
  const before = { id: job.id, createdAt: job.createdAt, system: job.ownerId === SYSTEM_ACCOUNT_ID };
  return { ...wait, expectedStartSeconds: await expectedStartSeconds(env.DB, job.lane, slots, before) };
}
