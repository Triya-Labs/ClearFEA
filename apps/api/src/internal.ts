// SPDX-License-Identifier: AGPL-3.0-or-later
// Internal routes used by the job worker (docs/ARCHITECTURE.md sections 6 and 8).
// Authenticated by the shared worker token, never by a user session. A claim and a host's
// check-in then also ask the seam's scheduler whether that host may take work, and a claim lets
// it pick the job (M18.3, SPEC 17.14, ADR-167).
// Request and response shapes are the schemas in packages/spec/schemas/jobs.schema.json.

import {
  type ClaimResponse,
  type CompleteRequest,
  type CompleteResponse,
  type HeartbeatResponse,
  type HostCheckInResponse,
  type JobType,
  resultSetNames,
  type SimulationSpec,
  type SlotClass,
  validateClaimRequest,
  validateCompleteRequest,
  validateContainerStats,
  validateHeartbeatRequest,
  validateHostCheckIn,
  validateImportResult,
  validateMeshResult,
  validatePrepareResult,
  validateReportJobResult,
  validateSolveResult,
  type WorkerImage,
} from "@clearfea/spec";
import { Hono } from "hono";
import { type JobUse, useFor } from "./billing/usage";
import { outOfMemoryFault } from "./billing/estimate";
import { readBody } from "./body";
import {
  appendJobLog,
  type Completion,
  claimJob,
  completeJob,
  getClaimedJob,
  type Job,
  type Lane,
  lanesForSlot,
  recordHeartbeat,
  stopAtLimit,
  typesForSlot,
} from "./db/jobs";
import { recordJobFailed } from "./db/events";
import { HOST_CHECK_IN_SECONDS, hasQuickSlots, hostOfWorker, recordCheckIn, slotTableProblem } from "./db/hosts";
import { machineSizeExists } from "./db/machines";
import { getRun } from "./db/runs";
import { endTry, modelSize, recordContainerStats, recordHostLoad, recordStage, startTry } from "./db/stats";
import { recordContact } from "./db/workerStarts";
import type { Env } from "./env";
import type { Extensions } from "./extensions";
import { seamOf } from "./seam";
import { jobFiles, transfers } from "./jobs/files";
import { WORKER_IMAGE_TAG, workerImage, workerImageKey } from "./jobs/workerImage";
import {
  atLaneLimit,
  atLimit,
  finalMachineFault,
  OUT_OF_MEMORY,
  recordOutcome,
  retryJob,
  sweepLostJobs,
  TIME_LIMIT,
} from "./jobs/outcome";

export const internal = new Hono<{ Bindings: Env }>();

const SCHEMA = "jobs.schema.json";

async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

/** The token after `Bearer ` in the request's Authorization header; empty when there is none. */
function bearerToken(header: string | undefined): string {
  const value = header ?? "";
  return value.startsWith("Bearer ") ? value.slice("Bearer ".length) : "";
}

internal.use("*", async (c, next) => {
  const expected = c.env.WORKER_TOKEN;
  if (!expected) {
    return c.json(
      {
        error:
          "The API has no worker token configured. Copy apps/api/.dev.vars.example to apps/api/.dev.vars and restart the API.",
      },
      503,
    );
  }
  const given = bearerToken(c.req.header("Authorization"));
  // Compare digests so the comparison takes the same time whatever the input length.
  const match = crypto.subtle.timingSafeEqual(await sha256(given), await sha256(expected));
  if (!match) {
    return c.json(
      { error: "The worker token is missing or wrong. Check CLEARFEA_WORKER_TOKEN on the worker." },
      401,
    );
  }
  await next();
});

/**
 * Largest file a job may upload through the pass-through route: 5 GiB, the most one R2 PUT
 * stores. A modal run at its element limit writes about 1 GB of raw output (M9.1).
 */
export const MAX_JOB_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024;

export const HOST_REFUSED =
  "This solver host may not take work from this server: a rule of the server refused it. Ask the server's admin to let the host in.";

/**
 * Whether the host may take work (SPEC 17.14, `Scheduler.hostMayClaim`), asked after the worker
 * token has been checked, so a server's rule can refuse a host but never let in a request
 * without the token. The open default lets in every host holding it, as before the seam.
 */
async function hostMay(ext: Extensions, env: Env, name: string, authorization: string | undefined): Promise<boolean> {
  return ext.scheduler.hostMayClaim(env, { name, token: bearerToken(authorization) });
}

/**
 * What a claim has room for, and the job types and lanes it may be given (SPEC 17.5; M23.1a,
 * ADR-325; M23.2a, ADR-368): one free slot of the class it names, for the types and lanes that
 * class takes among those it asks for. A claim that names no class (a worker, or a compute manager
 * from before M23.1b) has one free slot of each class its job types run in, as table 1 reads a
 * host's two lanes: Standard for solves, of either lane, Light for the rest. Each slot claims one
 * job at a time (ADR-121).
 */
function slotsFor(
  asked: readonly JobType[],
  slotClass: SlotClass | undefined,
  quickSlots: boolean,
): { types: JobType[]; lanes: Lane[]; freeSlots: Record<SlotClass, number> } {
  const freeSlots: Record<SlotClass, number> = { standard: 0, quick: 0, light: 0 };
  let found: { types: JobType[]; lanes: Lane[] };
  if (slotClass !== undefined) {
    freeSlots[slotClass] = 1;
    found = { types: typesForSlot(slotClass, asked), lanes: lanesForSlot(slotClass) };
  } else {
    const lanes = new Set<Lane>();
    for (const type of asked) {
      const slot: SlotClass = type === "solve" ? "standard" : "light";
      freeSlots[slot] = 1;
      for (const lane of lanesForSlot(slot)) lanes.add(lane);
    }
    found = { types: [...asked], lanes: [...lanes] };
  }
  // A host without Quick slots runs the quick lane in its Standard slots (SPEC 10.4, table 1), so
  // its free Standard slot is offered to the scheduler as a Quick slot too, and a quick run is
  // taken there before a standard one (17.5) rather than only when no standard run waits.
  if (!quickSlots) freeSlots.quick = freeSlots.standard;
  return { ...found, freeSlots };
}

function payload(job: Job) {
  return { id: job.id, type: job.type, targetId: job.targetId };
}

internal.post("/jobs/claim", async (c) => {
  const body = await readBody(c.req.raw, validateClaimRequest, "ClaimRequest", SCHEMA);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const { workerId } = body.value;
  const { ext } = seamOf(c);
  // Each slot of a compute manager claims as `<host>-<class>-<n>` (M23.1b; `<host>-solve` and
  // `<host>-light` before it); any other worker is its own host.
  const host = await hostOfWorker(c.env.DB, workerId);
  if (!(await hostMay(ext, c.env, host, c.req.header("Authorization")))) return c.json({ error: HOST_REFUSED }, 403);
  // A machine the launcher started is alive while it asks (M10.7, ADR-100).
  await recordContact(c.env.DB, workerId);
  // A job this worker still holds was lost when it restarted (it asks only when it holds none),
  // so it is failed first and never left solving (M8.4). Silent workers' jobs are failed by the
  // per-minute cron only (M11.3, ADR-112).
  await sweepLostJobs(c.env, seamOf(c), workerId);
  const { machineSize } = body.value;
  if (machineSize !== undefined && !(await machineSizeExists(c.env.DB, machineSize))) {
    return c.json(
      { error: `There is no machine size called ${machineSize}. Set CLEARFEA_MACHINE_SIZE to one in machine_sizes.` },
      400,
    );
  }
  // The server's scheduler names the job among those this worker may start now; the claim of it
  // is one statement here, so two hosts never take one job (SPEC 17.5). A claim for a slot of a
  // class is given only the jobs that class takes (M23.1a).
  const { slotClass } = body.value;
  const { types, lanes, freeSlots } = slotsFor(body.value.jobTypes, slotClass, await hasQuickSlots(c.env.DB, host));
  const job = await claimJob(
    c.env.DB,
    workerId,
    types,
    body.value.software ?? null,
    machineSize ?? null,
    (waiting) => ext.scheduler.pick(c.env, { name: host, freeSlots }, waiting),
    lanes,
  );
  if (job === null) return c.body(null, 204);
  // The try records the class of the slot that took it: the one named, else table 1's, where a
  // run of either lane is in the Standard slot (SPEC 17.8).
  await startTry(c.env.DB, job, slotClass ?? (job.lane === "light" ? "light" : "standard"));
  const origin = new URL(c.req.url).origin;
  // The job's time limit, for a compute manager that asked for it and holds the job to it from
  // the claim (M24.17, ADR-345); a worker from before reads no such field.
  const limit = body.value.limits === true && job.stopAfterSeconds !== null ? { stopAfterSeconds: job.stopAfterSeconds } : {};
  return c.json({
    job: { ...payload(job), params: job.params, transfers: await transfers(job, workerId, origin, c.env), ...limit },
  } satisfies ClaimResponse);
});

/**
 * The solver host's compute manager says it is up (M12.4, ADR-120), with its slot table and image
 * tag (M23.1a, SPEC 17.5), at start and every HOST_CHECK_IN_SECONDS. Once a host has checked in,
 * new jobs are refused while none has for `host_silent_seconds` (ADR-321 reading 5). Accepted in
 * every mode, so a manager can be pointed at any API.
 */
internal.post("/hosts/check-in", async (c) => {
  const body = await readBody(c.req.raw, validateHostCheckIn, "HostCheckIn", SCHEMA);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const { slots, imageTag } = body.value;
  const problem = slots === undefined ? null : slotTableProblem(slots);
  if (problem !== null) return c.json({ error: problem }, 400);
  // A host the server's rule refuses is not recorded, so it never counts as the solver being up.
  if (!(await hostMay(seamOf(c).ext, c.env, body.value.host, c.req.header("Authorization")))) {
    return c.json({ error: HOST_REFUSED }, 403);
  }
  // Coming online and a restart of the manager are events (M13.1, ADR-125). A manager that sends
  // no slot table is read as table 1 (ADR-321 reading 4).
  await recordCheckIn(c.env.DB, body.value.host, {
    managerVersion: body.value.managerVersion ?? null,
    startedAt: body.value.startedAt ?? null,
    slots: slots ?? null,
    imageTag: imageTag ?? null,
  });
  // Its load, kept 14 days for support (M12.3, ADR-109).
  if (body.value.load !== undefined) await recordHostLoad(c.env.DB, body.value.host, body.value.load);
  return c.json({ intervalSeconds: HOST_CHECK_IN_SECONDS } satisfies HostCheckInResponse);
});

/**
 * The worker image the solver host should run (M12.5, ADR-110, ADR-131): the deployed one, or the
 * one in ?tag= when the host pins a tag to roll back. Asked by the host's image updater, which
 * loads it between jobs.
 */
internal.get("/worker-image", async (c) => {
  const answer = await workerImage(c.env, new URL(c.req.url).origin, c.req.query("tag"));
  if ("error" in answer) return c.json({ error: answer.error }, answer.status);
  return c.json(answer.image satisfies WorkerImage);
});

/** The archive itself, when the API cannot presign R2 links (`make dev`). */
internal.get("/worker-image/archive", async (c) => {
  const tag = c.req.query("tag") ?? "";
  if (!WORKER_IMAGE_TAG.test(tag)) return c.json({ error: "Name the image in ?tag=." }, 400);
  const object = await c.env.FILES.get(workerImageKey(tag));
  if (object === null) return c.json({ error: `The worker image ${tag} is not in storage.` }, 404);
  return c.body(object.body, 200, {
    "Content-Type": "application/gzip",
    "Content-Length": String(object.size),
  });
});

/** The job's file with this name and direction, if the worker in ?worker= holds the job. */
async function heldFile(
  db: D1Database,
  jobId: string,
  name: string,
  workerId: string | undefined,
  direction: "download" | "upload",
) {
  if (!workerId) return { error: "Name the worker in ?worker= on file transfers." } as const;
  const job = await getClaimedJob(db, workerId, jobId);
  if (job === null) return { error: "This worker holds no active job with that id." } as const;
  const file = (await jobFiles(db, job)).find((f) => f.name === name && f.direction === direction);
  if (file === undefined) return { error: `This job has no ${direction} named ${name}.` } as const;
  return { file } as const;
}

internal.get("/jobs/:id/files/:name", async (c) => {
  const held = await heldFile(
    c.env.DB,
    c.req.param("id"),
    c.req.param("name"),
    c.req.query("worker"),
    "download",
  );
  if ("error" in held) return c.json({ error: held.error }, 404);
  const object = await c.env.FILES.get(held.file.key);
  if (object === null) return c.json({ error: `${held.file.name} is missing from storage.` }, 404);
  return c.body(object.body, 200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(object.size),
  });
});

internal.put("/jobs/:id/files/:name", async (c) => {
  const held = await heldFile(
    c.env.DB,
    c.req.param("id"),
    c.req.param("name"),
    c.req.query("worker"),
    "upload",
  );
  if ("error" in held) return c.json({ error: held.error }, 404);
  const length = Number(c.req.header("Content-Length") ?? Number.NaN);
  if (!(length <= MAX_JOB_UPLOAD_BYTES)) {
    return c.json(
      { error: `Send Content-Length; uploads are limited to ${MAX_JOB_UPLOAD_BYTES} bytes.` },
      413,
    );
  }
  // Streamed, not buffered: raw output at the element limits is up to about 1 GB (M9.1).
  const body = c.req.raw.body;
  if (body === null) return c.json({ error: "Send the file as the request body." }, 400);
  await c.env.FILES.put(held.file.key, body);
  return c.json({ stored: held.file.name });
});

/** The result check of each job type whose result a record depends on. */
const resultChecks: Partial<Record<Job["type"], (result: unknown, job: Job) => { ok: boolean }>> = {
  import: validateImportResult,
  // A preview's result says it is one, and an applied recipe's says it is not (M20.3c).
  prepare: (result, job) => {
    const checked = validatePrepareResult(result);
    return { ok: checked.ok && checked.value.preview === (job.params?.preview !== false) };
  },
  mesh: validateMeshResult,
  // A run of load cases has a result set for each load case and combination of its setup, in its
  // order (M21.4, ADR-317); any other run has none.
  solve: (result, job) => {
    const checked = validateSolveResult(result);
    if (!checked.ok) return checked;
    const spec = (job.params?.spec ?? { analysis: "linear_static" }) as Pick<SimulationSpec, "analysis" | "loadCases" | "combinations">;
    const got = (checked.value.resultSets ?? []).map(({ set, kind, id, name }) => ({ set, kind, id, name }));
    return { ok: JSON.stringify(got) === JSON.stringify(resultSetNames(spec)) };
  },
  report: validateReportJobResult,
};

/**
 * The completion to record. A succeeded import, prepare, mesh, solve or report job whose result or output files are
 * not what its contract says becomes a platform fault, so a geometry or mesh never turns
 * ready on outputs the viewer or a later job cannot read.
 */
async function checkedCompletion(
  env: Env,
  job: Job,
  request: CompleteRequest,
): Promise<Completion> {
  if (request.status === "stopped") {
    // The handler checks that the job was asked to stop before it gets here.
    return { status: job.stopRequested ?? "cancelled" };
  }
  if (request.status === "failed") {
    return {
      status: "failed",
      failureCategory: request.failureCategory,
      failureCause: request.failureCause,
      failureMessage: request.failureMessage ?? null,
      // What stopped a mesh job, by entity (SPEC 4.5, M20.9d): kept for a mesh job only.
      failureEvidence: job.type === "mesh" ? (request.failureEvidence ?? null) : null,
    };
  }
  const result = request.result ?? null;
  const check = resultChecks[job.type];
  if (check !== undefined) {
    const fault = (failureCause: string): Completion => ({
      status: "failed",
      failureCategory: "platform_fault",
      failureCause,
      failureMessage: null,
    });
    if (!check(result, job).ok) return fault("invalid_result");
    const uploads = (await jobFiles(env.DB, job)).filter((f) => f.direction === "upload" && f.optional !== true);
    const stored = await Promise.all(uploads.map((f) => env.FILES.head(f.key)));
    if (stored.some((object) => object === null)) return fault("outputs_missing");
  }
  return { status: "succeeded", result };
}

/** A machine size's memory as the Run panel names it: GiB, or MiB below one GiB. */
function memory(bytes: number): string {
  return bytes >= 2 ** 30 ? `${Number((bytes / 2 ** 30).toFixed(1))} GiB` : `${Math.round(bytes / 2 ** 20)} MiB`;
}

/**
 * A solve job that ran out of memory, with who pays decided here rather than by the worker
 * (DECISIONS "Failed runs", ADR-082): the user when they chose a size against the estimate, the
 * platform when it picked or would have accepted the size. Other completions pass unchanged.
 */
async function withMemoryFault(
  db: D1Database,
  job: Job,
  completion: Completion,
  peakMemoryBytes: number | null,
): Promise<Completion> {
  if (job.type !== "solve" || completion.status !== "failed" || completion.failureCause !== OUT_OF_MEMORY) {
    return completion;
  }
  const run = job.targetId === null ? null : await getRun(db, job.ownerId, job.targetId);
  const estimate = run?.estimate ?? null;
  const category = outOfMemoryFault(estimate, job.machineSize);
  const size = estimate?.sizes.find((s) => s.size === job.machineSize);
  const on = size === undefined ? "the slot it ran in" : `a slot of ${memory(size.memoryBytes)}`;
  // The peak the worker measured, or the container limit the kernel stopped it at (M12.2, ADR-108).
  const peak = peakMemoryBytes === null ? "" : ` It used ${memory(peakMemoryBytes)} at its peak.`;
  const failureMessage =
    category === "user_fault"
      ? `The run ran out of memory on ${on}, which was chosen although the estimate needs more memory than it has, so the time it used counts.${peak} ${
          estimate?.recommended
            ? "Run it again without naming a machine size, so that it goes on the recommended one."
            : "Make the mesh coarser or use linear elements, then run it again."
        }`
      : `The run ran out of memory on ${on}, which by ClearFEA's estimate has enough memory, so the estimate was too low and the time does not count.${peak} Run it again; if it fails again, report it.`;
  return { ...completion, failureCategory: category, failureMessage };
}

internal.post("/jobs/:id/heartbeat", async (c) => {
  const body = await readBody(c.req.raw, validateHeartbeatRequest, "HeartbeatRequest", SCHEMA);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const { workerId, stage = null, log = "", progress = null } = body.value;
  const jobId = c.req.param("id");
  const [outcome] = await Promise.all([
    recordHeartbeat(c.env.DB, workerId, jobId, stage, progress),
    recordContact(c.env.DB, workerId),
  ]);
  if (!outcome.found) return c.json({ error: "This worker holds no job with that id." }, 404);
  await Promise.all([appendJobLog(c.env.DB, jobId, log), recordStage(c.env.DB, workerId, jobId, stage)]);
  return c.json({ action: outcome.action } satisfies HeartbeatResponse);
});

internal.post("/jobs/:id/complete", async (c) => {
  const body = await readBody(c.req.raw, validateCompleteRequest, "CompleteRequest", SCHEMA);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const request = body.value;
  const gone = "This worker holds no active job with that id; it may have been cancelled.";
  let held = await getClaimedJob(c.env.DB, request.workerId, c.req.param("id"));
  if (held === null) return c.json({ error: gone }, 409);
  // The compute manager ends a job at its limit from the claim, so its report may come before
  // any heartbeat was answered past the limit: the job is asked to stop now, if it is there by
  // the database's clock (M24.17, ADR-345).
  const saysLimit = request.status === "stopped" || (request.status === "failed" && request.failureCause === TIME_LIMIT);
  if (saysLimit && held.stopRequested === null && (await stopAtLimit(c.env.DB, request.workerId, held.id))) {
    held = { ...held, stopRequested: "stopped_at_limit" };
  }
  if (request.status === "stopped" && held.stopRequested === null) {
    return c.json({ error: "Nobody asked this job to stop. Report how it ended instead." }, 409);
  }
  // A job at its limit ends as its type does: a solve stopped, any other as its owner's failure;
  // a run stopped at its lane's stop time with its estimate inside the lane as ClearFEA's (M23.2a).
  const checked = await atLaneLimit(c.env.DB, held, atLimit(held, await checkedCompletion(c.env, held, request)));
  // A machine fault with tries left queues the job again, counting nothing (M12.2, ADR-108).
  const requeued = await retryJob(c.env, held, checked);
  if (requeued !== null) {
    return c.json({ job: { ...payload(requeued), status: requeued.status } } satisfies CompleteResponse);
  }
  const { billableMs, peakMemoryBytes = null } = request.metering;
  const completion = await withMemoryFault(c.env.DB, held, finalMachineFault(held, checked), peakMemoryBytes);
  // A metered job counts its measured time, by cause (ADR-033, SPEC 15.2).
  const use: JobUse | null = held.machineSize === null ? null : useFor(billableMs, completion);
  const job = await completeJob(c.env.DB, request.workerId, held.id, completion, billableMs, use, peakMemoryBytes);
  if (job === null) return c.json({ error: gone }, 409);
  await endTry(c.env.DB, request.workerId, job, completion, await modelSize(c.env.DB, job, completion));
  await recordJobFailed(c.env.DB, held, completion);
  await recordOutcome(c.env, job, completion, use, seamOf(c));
  return c.json({ job: { ...payload(job), status: job.status } } satisfies CompleteResponse);
});

/**
 * What the compute manager measured of a job's container, once it has ended (M12.3, ADR-109):
 * added to the worker's latest try of the job still without it. The job need not be held any
 * more: it has usually completed, and may already be queued again.
 */
internal.post("/jobs/:id/stats", async (c) => {
  const body = await readBody(c.req.raw, validateContainerStats, "ContainerStats", SCHEMA);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const recorded = await recordContainerStats(c.env.DB, c.req.param("id"), body.value);
  if (!recorded) return c.json({ error: "This worker has no try of that job waiting for its statistics." }, 404);
  return c.body(null, 204);
});
