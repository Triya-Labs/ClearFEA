// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's jobs. Shapes: packages/spec/schemas/jobs.schema.json.
// Only a noop job can be queued here; later job types are created by the routes
// for the records they work on (geometries, meshes, runs).

import {
  type FailureEvidence,
  type HostSlotTablesResponse,
  type JobListResponse,
  type JobResponse,
  type JobView,
  type RunRoomResponse,
  validateCreateJobRequest,
} from "@clearfea/spec";
import { Hono } from "hono";
import { readBody } from "../body";
import { onlineSlotTables } from "../db/hosts";
import { createJob, failureEvidenceOf, getJob, type Job, listJobs } from "../db/jobs";
import { laneContext, runRoom } from "../jobs/lanes";
import { launchesMachines, queueRefusal, refused } from "../jobs/limits";
import { jobWait } from "../jobs/wait";
import { requestMeta, seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";
import { TOKEN_ACCOUNTS } from "../session/verification";

export const jobs = new Hono<SessionEnv>();

jobs.use("*", requireUser);

export function view(job: Job): JobView {
  return {
    id: job.id,
    type: job.type,
    targetId: job.targetId,
    status: job.status,
    stage: job.stage,
    failureCategory: job.failureCategory,
    failureCause: job.failureCause,
    failureMessage: job.failureMessage,
    ...withEvidence(job),
    createdAt: job.createdAt,
    claimedAt: job.claimedAt,
    finishedAt: job.finishedAt,
    software: job.software,
    progress: job.status === "claimed" || job.status === "running" ? job.progress : null,
  };
}

/** A failed mesh job's evidence (SPEC 4.5, M20.9d), as a field to spread, or nothing. */
export function withEvidence(job: Job): { failureEvidence?: FailureEvidence } {
  const evidence = failureEvidenceOf(job);
  return evidence === undefined ? {} : { failureEvidence: evidence };
}

jobs.post("/", launchesMachines, async (c) => {
  const body = await readBody(
    c.req.raw,
    validateCreateJobRequest,
    "CreateJobRequest",
    "jobs.schema.json",
  );
  if ("error" in body) return c.json({ error: body.error }, 400);
  const full = await queueRefusal(seamOf(c).ext, c.env, { userId: c.var.userId, type: body.value.type }, requestMeta(c.req.raw));
  if (full !== null) return refused(c, full);
  const job = await createJob(c.env.DB, c.var.userId, body.value.type);
  return c.json({ job: view(job) } satisfies JobResponse, 201);
});

jobs.get("/", async (c) => {
  const list = await listJobs(c.env.DB, c.var.userId);
  return c.json({ jobs: list.map(view) } satisfies JobListResponse);
});

/**
 * The slot tables of the solver hosts that are checking in (M23.4c, ADR-352), for the host
 * benchmark, which sizes its models by the Standard slot's memory: given to the verification and
 * system accounts only, without the hosts' names. To anyone else the route does not exist.
 */
jobs.get("/slots", async (c) => {
  const tokenAccounts: readonly string[] = Object.values(TOKEN_ACCOUNTS);
  if (!tokenAccounts.includes(c.var.userId)) return c.notFound();
  return c.json({ hosts: await onlineSlotTables(c.env.DB) } satisfies HostSlotTablesResponse);
});

/**
 * What the largest run this server takes now may use (SPEC 4.6, 10.4; M24.39, ADR-412): the standard
 * lane's limits, which the workbench holds the estimate of a mesh not made yet to. Any run may
 * read them from its own estimate (GET /api/simulations/:id/estimate), which needs a mesh.
 */
jobs.get("/room", async (c) => {
  const { settings, slots } = await laneContext(c.env.DB);
  return c.json({ room: runRoom(settings, slots) } satisfies RunRoomResponse);
});

jobs.get("/:id", async (c) => {
  const job = await getJob(c.env.DB, c.var.userId, c.req.param("id"));
  // Another user's job answers exactly like a missing one, so ids reveal nothing.
  if (job === null) return c.json({ error: "There is no job with that id in your account." }, 404);
  const wait = await jobWait(c.env, c.var.userId, job.id);
  return c.json({ job: view(job), ...(wait && { wait }) } satisfies JobResponse);
});
