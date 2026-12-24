// SPDX-License-Identifier: AGPL-3.0-or-later
// The lanes on the server (M23.2a, SPEC 10.4 to 10.7 and 17.5; ADR-321 reading 7, ADR-368): a run
// is sorted into the quick or the standard lane from its estimate when it is queued, or refused
// over the standard lane by time or by memory in words that say how far over and what fits; its
// stop limit is capped by its lane's stop time, and a run stopped there although its estimate was
// inside the lane is a fault in ClearFEA that counts no solver time; the estimate's answer says the
// lane, the limits and the expected start; the queue limits count each lane apart; the claim takes
// quick runs before standard ones, a Quick slot only quick runs, a Standard slot of a host with
// Quick slots a quick run only while no standard run waits; and migration 0069 is tried on a
// database filled as the workbench leaves one, with its undo script.
import {
  type ClaimResponse,
  type HostSlots,
  type MeshResult,
  type RunView,
  type SimulationSpec,
  type Topology,
  type WorkerSoftware,
  estimateMesh,
  estimatorTable,
  meshNodes,
  runFits,
  solverLimitProblem,
  stopLimitSeconds,
  validateClaimResponse,
  validateEstimateResponse,
  validateRunResponse,
  validateRunRoomResponse,
  validateSimulationResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listLedger } from "../src/billing/ledger";
import { createJob, waitingJobs } from "../src/db/jobs";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { userProject } from "../src/db/projects";
import { repairSpaces } from "../src/db/spaces";
import { durationWords, laneSlots, quickSeconds, runRoom, sortIntoLane, standardSeconds } from "../src/jobs/lanes";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;
const TOKEN = "test-worker-token";
const GIB = 2 ** 30;

function call(
  method: string,
  path: string,
  options: { json?: unknown; raw?: BodyInit; cookie?: string; token?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.raw,
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

const TOPOLOGY: Topology = {
  version: 1,
  size: 0.113,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
  scaling: 0.5,
  software: { gmsh: "4.15.2", occt: "7.8.1" },
  bodies: [{ tag: 1, volume: 1e-4, faces: [1, 2, 3] }],
  faces: [1, 2, 3].map((tag) => ({
    tag,
    type: "plane" as const,
    gmshType: "Plane",
    area: 0.001,
    centroid: [0, 0, 0],
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    bodies: [1],
  })),
};

/** A mesh of 4,000 10-node elements: a quick run by the estimator, a few seconds. */
const RESULT: MeshResult = {
  order: 2,
  nodes: 7108,
  elements: 4000,
  surfaceTriangles: 1720,
  quality: { shapeMin: 0.2, shapeMean: 0.7, shapeHistogram: [0, 0, 10, 90, 300, 600, 1000, 1200, 700, 100], jacobianMin: 0.9 },
  software: { gmsh: "4.15.2", occt: "7.8.1" },
};
const ESTIMATE = estimateMesh(RESULT.nodes, 2);
/** The same run on one thread, as a Quick slot runs PaStiX (estimator version 9, M23.3a). */
const ONE_THREAD = estimateMesh(RESULT.nodes, 2, "pastix", { analysis: "linear_static" }, undefined, "one");
/** A table 2 host: a Standard slot, two Quick slots and a Light slot. */
const WITH_QUICK: HostSlots[] = [
  { slotClass: "standard", count: 1, cpus: 2, cpuSets: ["0-1"], memoryBytes: 8 * GIB, threads: 2 },
  { slotClass: "quick", count: 2, cpus: 1, cpuSets: ["2", "3"], memoryBytes: 4 * GIB, threads: 1 },
  { slotClass: "light", count: 1, cpus: 1, cpuSets: ["4"], memoryBytes: 2 * GIB, threads: 1 },
];

const WORKER: WorkerSoftware = { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2" };

let alice = "";
let aliceId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
});

const LANE_SETTINGS: Record<string, number> = {
  lane_quick_admit_seconds: 60,
  lane_quick_stop_seconds: 120,
  lane_standard_admit_seconds: 300,
  lane_standard_stop_seconds: 450,
};

async function setting(name: string, value: number): Promise<void> {
  const changed = await env.DB.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
  expect(changed.meta.changes, name).toBe(1);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM job_logs"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM jobs"),
    env.DB.prepare("DELETE FROM hosts"),
    env.DB.prepare("UPDATE settings SET value = 2 WHERE name = 'queue_waiting_per_user'"),
    env.DB.prepare("UPDATE settings SET value = 1 WHERE name = 'queue_running_per_user'"),
  ]);
  for (const [name, value] of Object.entries(LANE_SETTINGS)) await setting(name, value);
});

async function geometryRow(): Promise<string> {
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'bracket.step', 100, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
  )
    .bind(id, aliceId, made.id)
    .run();
  await repairSpaces(env.DB);
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/model.step`, "ISO-10303-21;");
  return id;
}

async function claim(type: "mesh" | "solve", slotClass?: string, workerId = "w1"): Promise<ClaimResponse["job"] | null> {
  const response = await call("POST", "/internal/jobs/claim", {
    json: { workerId, jobTypes: [type], software: WORKER, ...(slotClass === undefined ? {} : { slotClass }) },
    token: TOKEN,
  });
  if (response.status === 204) return null;
  expect(response.status, await response.clone().text()).toBe(200);
  const body = validateClaimResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

function transferPath(job: ClaimResponse["job"], name: string): string {
  const url = job.transfers.find((t) => t.name === name && t.direction === "upload")?.url;
  if (url === undefined) throw new Error(`no upload for ${name}`);
  const parsed = new URL(url);
  return parsed.pathname + parsed.search;
}

async function complete(jobId: string, body: Record<string, unknown>, workerId = "w1"): Promise<void> {
  const done = await call("POST", `/internal/jobs/${jobId}/complete`, {
    json: { workerId, metering: { billableMs: 2500 }, ...body },
    token: TOKEN,
  });
  expect(done.status, await done.clone().text()).toBe(200);
}

/** Alice's simulation with a ready mesh of 4,000 10-node elements. */
async function meshed(): Promise<string> {
  const geometryId = await geometryRow();
  const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
  const made = await call("POST", "/api/simulations", { json: { geometryId, name: "Static structural", spec }, cookie: alice });
  expect(made.status).toBe(201);
  const body = validateSimulationResponse(await made.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  const id = body.value.simulation.id;
  expect((await call("POST", `/api/simulations/${id}/mesh`, { cookie: alice })).status).toBe(201);
  const job = await claim("mesh");
  if (job === null) throw new Error("No mesh job to claim.");
  for (const name of ["mesh.bin", "display.bin"]) {
    expect((await call("PUT", transferPath(job, name), { raw: `${name} content`, token: TOKEN })).status).toBe(200);
  }
  await complete(job.id, { status: "succeeded", result: RESULT });
  return id;
}

async function startRun(simulationId: string, json?: Record<string, unknown>): Promise<Response> {
  return call("POST", `/api/simulations/${simulationId}/runs`, json === undefined ? { cookie: alice } : { cookie: alice, json });
}

async function runOf(response: Response): Promise<RunView> {
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateRunResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.run;
}

async function laneOf(runId: string): Promise<unknown> {
  return (await env.DB.prepare("SELECT jobs.lane FROM runs JOIN jobs ON jobs.id = runs.job_id WHERE runs.id = ?").bind(runId).first<Row>())?.lane;
}

async function estimateOf(simulationId: string) {
  const response = await call("GET", `/api/simulations/${simulationId}/estimate`, { cookie: alice });
  expect(response.status).toBe(200);
  const body = validateEstimateResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value;
}

const checkIn = (slots: HostSlots[]) => call("POST", "/internal/hosts/check-in", { json: { host: "vps-1", slots }, token: TOKEN });

describe("sorting a run into its lane (SPEC 10.4)", () => {
  it("puts a run estimated inside the quick lane there, its stop limit its own while under the lane's", async () => {
    expect(ESTIMATE.seconds).toBeLessThanOrEqual(60);
    const id = await meshed();
    const run = await runOf(await startRun(id));
    expect(await laneOf(run.id)).toBe("quick");
    expect(run.stopLimit?.seconds).toBe(stopLimitSeconds(ESTIMATE.seconds, 3));
    expect(run.stopLimit?.seconds).toBeLessThan(120);
  });

  it("puts a run over the quick lane's time in the standard lane, and caps its stop limit at the lane's stop time", async () => {
    const id = await meshed();
    await setting("lane_quick_admit_seconds", Math.max(1, Math.floor(ESTIMATE.seconds) - 1));
    await setting("lane_standard_stop_seconds", 20);
    const run = await runOf(await startRun(id));
    expect(await laneOf(run.id)).toBe("standard");
    expect(run.stopLimit?.seconds).toBe(20);
  });

  it("puts a run quick by time but over a Quick slot's memory in the standard lane", async () => {
    const id = await meshed();
    // A Quick slot far too small for the run, a Standard slot that holds it.
    await checkIn([
      { slotClass: "standard", count: 1, cpus: 2, cpuSets: ["0-1"], memoryBytes: 8 * GIB, threads: 1 },
      { slotClass: "quick", count: 1, cpus: 1, cpuSets: ["2"], memoryBytes: Math.ceil(ESTIMATE.memoryBytes / 2), threads: 1 },
      { slotClass: "light", count: 1, cpus: 1, cpuSets: ["4"], memoryBytes: 2 * GIB, threads: 1 },
    ]);
    const run = await runOf(await startRun(id));
    expect(await laneOf(run.id)).toBe("standard");
  });

  it("refuses a run over the standard lane's time before it is queued, saying by how much and what fits", async () => {
    const id = await meshed();
    await setting("lane_quick_admit_seconds", 1);
    await setting("lane_standard_admit_seconds", 1);
    const response = await startRun(id);
    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: string };
    expect(error).toContain(`estimated to take ${durationWords(ESTIMATE.seconds)} to solve, more than the 1 s the standard lane of this server takes`);
    // With a lane of one second not even a small mesh fits.
    expect(error).toContain(`by ${durationWords(ESTIMATE.seconds - 1)}. Not even a small mesh fits the standard lane for this analysis with PaStiX. Make the mesh coarser, or choose another equation solver.`);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'solve'").first<Row>()).toEqual({ n: 0 });
  });

  it("refuses a run over the largest Standard slot's memory", async () => {
    const id = await meshed();
    await checkIn([
      { slotClass: "standard", count: 1, cpus: 1, cpuSets: ["0"], memoryBytes: Math.ceil(ESTIMATE.memoryBytes), threads: 1 },
      { slotClass: "light", count: 1, cpus: 1, cpuSets: ["4"], memoryBytes: 2 * GIB, threads: 1 },
    ]);
    const response = await startRun(id);
    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: string };
    expect(error).toMatch(/^This run is estimated to need [\d.]+ GiB of memory at its peak, [\d.]+ GiB with the estimate's margin, more than the [\d.]+ GiB a run may use of the largest solver slot of this server/);
    // In degrees of freedom, with the elements such a model has (M24.34, ADR-398), fewer than the mesh's own.
    const fit = /A model like this one may have about ([\d,]+) degrees of freedom in the standard lane for this analysis with PaStiX, about ([\d,]+) 10-node elements; it has 21,324, in 4,000\. Make the mesh coarser, or choose another equation solver\.$/.exec(error);
    expect(fit).not.toBeNull();
    expect(Number(fit?.[1]?.replace(/,/g, ""))).toBeLessThan(21_324);
    expect(Number(fit?.[2]?.replace(/,/g, ""))).toBeLessThan(4000);
  });

  it("says the lane, each lane's limits and the expected start in the estimate's answer", async () => {
    const id = await meshed();
    const answer = await estimateOf(id);
    expect(answer.lanes).toMatchObject({ lane: "quick", refusal: null, expectedStartSeconds: 0 });
    expect(answer.lanes?.limits.map((limit) => [limit.lane, limit.admitSeconds, limit.stopSeconds])).toEqual([
      ["quick", 60, 120],
      ["standard", 300, 450],
    ]);
    const [quick, standard] = answer.lanes?.limits ?? [];
    expect(quick?.elements).toBeGreaterThan(0);
    expect(standard?.elements).toBeGreaterThan(quick?.elements ?? 0);
    // Degrees of freedom of a model in this mesh's proportions, three a node (M24.34, ADR-398).
    expect((quick?.dofs ?? 0) / 3 / (quick?.elements ?? 1)).toBeCloseTo(RESULT.nodes / RESULT.elements, 0);
    expect(standard?.dofs).toBeGreaterThan(quick?.dofs ?? 0);
    // A queued run's estimate is the work ahead of the next one, in the slot both lanes share.
    await runOf(await startRun(id));
    expect((await estimateOf(id)).lanes?.expectedStartSeconds).toBe(Math.ceil(ESTIMATE.seconds));
    await setting("lane_standard_admit_seconds", 1);
    await setting("lane_quick_admit_seconds", 1);
    expect((await estimateOf(id)).lanes).toMatchObject({ lane: null, expectedStartSeconds: null });
    expect((await estimateOf(id)).lanes?.refusal).toContain("the standard lane of this server takes");
  });
});

describe("the largest run this server takes (M24.39, ADR-412)", () => {
  const room = async (cookie = alice) => {
    const response = await call("GET", "/api/jobs/room", { cookie });
    expect(response.status, await response.clone().text()).toBe(200);
    const body = validateRunRoomResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.room;
  };

  it("is the standard lane's time and its slot's memory and threads, and follows the settings and the hosts", async () => {
    // No host checks in: one Standard slot of the estimator's machine.
    expect(await room()).toEqual({ seconds: 300, memoryBytes: estimatorTable.limitMemoryBytes, threads: "standard" });
    await setting("lane_standard_admit_seconds", 200);
    await checkIn(WITH_QUICK);
    expect(await room()).toEqual({ seconds: 200, memoryBytes: 8 * GIB, threads: "standard" });
    await checkIn([{ slotClass: "standard", count: 1, cpus: 1, cpuSets: ["0"], memoryBytes: 6 * GIB, threads: 1 }]);
    expect(await room()).toEqual({ seconds: 200, memoryBytes: 6 * GIB, threads: "one" });
    expect((await call("GET", "/api/jobs/room")).status).toBe(401);
  });

  it("takes the same meshes as the lanes a run is sorted into", () => {
    const settings = { quickAdmit: 60, quickStop: 120, standardAdmit: 300, standardStop: 450 };
    const solve = { solver: "pastix" as const, kind: { analysis: "linear_static" as const } };
    for (const threads of [1, 2]) {
      const slots = laneSlots([{ slots: [{ slotClass: "standard", count: 1, cpus: 2, memoryBytes: 8 * GIB, threads }] }]);
      const verdicts = new Set<boolean>();
      for (let nodes = 20_000; nodes < 600_000; nodes = Math.round(nodes * 1.07)) {
        const elements = Math.round(nodes / 1.45);
        const mesh = { order: 2 as const, nodes, elements, largestBody: { nodes, elements } };
        const model = { ...solve, order: 2 as const, elements, nodes: meshNodes(mesh) };
        const estimate = estimateMesh(model.nodes, 2, "pastix", solve.kind);
        const verdict = sortIntoLane(estimate, settings, slots, estimatorTable, quickSeconds(estimate, model, slots), standardSeconds(estimate, model, slots));
        const refused = "over" in verdict || solverLimitProblem("pastix", mesh, solve.kind) !== null;
        expect(runFits(mesh, { ...solve, room: runRoom(settings, slots) }), `${nodes} nodes, ${threads} threads`).toBe(!refused);
        verdicts.add(refused);
      }
      expect(verdicts.size).toBe(2);
    }
  });
});

describe("the solver's threads in the estimate's answer (M24.27, ADR-386)", () => {
  const threadsOf = async (id: string) => (await estimateOf(id)).lanes?.limits.map((limit) => [limit.lane, limit.threads]);
  const standard = (threads: number): HostSlots[] => [{ slotClass: "standard", count: 1, cpus: 5, memoryBytes: 10 * GIB, threads }];

  it("are the Standard slot's as its host reports them, and follow its next check-in", async () => {
    const id = await meshed();
    await checkIn(standard(2));
    expect(await threadsOf(id)).toEqual([["quick", 2], ["standard", 2]]);
    await checkIn(standard(1));
    expect(await threadsOf(id)).toEqual([["quick", 1], ["standard", 1]]);
  });

  it("are a Quick slot's one for a quick run where a host has Quick slots", async () => {
    const id = await meshed();
    await checkIn(WITH_QUICK);
    expect(await threadsOf(id)).toEqual([["quick", 1], ["standard", 2]]);
  });

  it("are left out where no host checks in", async () => {
    for (const limit of (await estimateOf(await meshed())).lanes?.limits ?? []) expect(limit).not.toHaveProperty("threads");
  });
});

describe("a quick run where a Quick slot may take it (M23.3a, ADR-379)", () => {
  it("is held to its time on one thread, in the estimate's answer and in the run", async () => {
    expect(ONE_THREAD.seconds).toBeGreaterThan(ESTIMATE.seconds);
    const id = await meshed();
    // Without Quick slots a quick run runs in a Standard slot, on its threads.
    expect((await estimateOf(id)).estimate.seconds).toBe(ESTIMATE.seconds);
    await checkIn(WITH_QUICK);
    const answer = await estimateOf(id);
    expect(answer.lanes?.lane).toBe("quick");
    expect(answer.estimate.seconds).toBe(ONE_THREAD.seconds);
    const run = await runOf(await startRun(id));
    expect(await laneOf(run.id)).toBe("quick");
    expect(run.estimate?.seconds).toBe(ONE_THREAD.seconds);
  });

  it("goes in the standard lane when only its one-thread time is over the quick lane's", async () => {
    const id = await meshed();
    await checkIn(WITH_QUICK);
    await setting("lane_quick_admit_seconds", ESTIMATE.seconds);
    const run = await runOf(await startRun(id));
    expect(await laneOf(run.id)).toBe("standard");
    expect(run.estimate?.seconds).toBe(ESTIMATE.seconds);
  });
});

describe("a run stopped at its lane's stop time (SPEC 10.7)", () => {
  async function claimedAgo(jobId: string, seconds: number): Promise<void> {
    await env.DB.prepare(`UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${seconds} seconds') WHERE id = ?`)
      .bind(jobId)
      .run();
  }

  async function beat(jobId: string): Promise<unknown> {
    const response = await call("POST", `/internal/jobs/${jobId}/heartbeat`, { json: { workerId: "w1", stage: "solving" }, token: TOKEN });
    expect(response.status).toBe(200);
    return response.json();
  }

  const solveCharges = async () => (await listLedger(env.DB, aliceId)).filter((e) => e.kind === "use" && e.reason === "solve");

  it("is a fault in ClearFEA when its estimate was inside the lane: no solver time is counted, and it is not tried again", async () => {
    const id = await meshed();
    await setting("lane_quick_stop_seconds", 10);
    const run = await runOf(await startRun(id));
    expect(run.stopLimit?.seconds).toBe(10);
    const job = await claim("solve");
    if (job === null) throw new Error("No run to claim.");
    await claimedAgo(job.id, 11);
    expect(await beat(job.id)).toEqual({ action: "stop" });
    await complete(job.id, { status: "stopped", metering: { billableMs: 11_000 } });
    const row = await env.DB.prepare("SELECT status, failure_category, failure_cause, failure_message, attempt FROM jobs WHERE id = ?").bind(job.id).first<Row>();
    expect(row).toMatchObject({ status: "failed", failure_category: "platform_fault", failure_cause: "lane_limit", attempt: 1 });
    expect(String(row?.failure_message)).toContain("The run reached the quick lane's stop time of 10 s and was stopped.");
    expect(await solveCharges()).toEqual([]);
  });

  it("counts the time used as before when the user's own lower limit stopped it", async () => {
    const id = await meshed();
    await setting("lane_quick_stop_seconds", 90);
    const run = await runOf(await startRun(id, { stopMultiplier: 0.5 }));
    expect(run.stopLimit?.seconds).toBe(60);
    const job = await claim("solve");
    if (job === null) throw new Error("No run to claim.");
    await claimedAgo(job.id, 61);
    expect(await beat(job.id)).toEqual({ action: "stop" });
    await complete(job.id, { status: "stopped", metering: { billableMs: 61_000 } });
    expect(await env.DB.prepare("SELECT status FROM jobs WHERE id = ?").bind(job.id).first<Row>()).toEqual({ status: "stopped_at_limit" });
    expect((await solveCharges()).map((e) => e.seconds)).toEqual([61]);
  });
});

describe("the lanes' settings and a stop at the lane's own multiple (second read)", () => {
  it("counts nothing for a run whose own multiple is its lane's stop time, since its owner lowered nothing", async () => {
    const id = await meshed();
    await setting("lane_quick_stop_seconds", 60);
    const run = await runOf(await startRun(id));
    expect(run.stopLimit).toEqual({ multiplier: 3, seconds: 60 });
    const job = await claim("solve");
    if (job === null) throw new Error("No run to claim.");
    await env.DB.prepare(`UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-61 seconds') WHERE id = ?`).bind(job.id).run();
    await call("POST", `/internal/jobs/${job.id}/heartbeat`, { json: { workerId: "w1", stage: "solving" }, token: TOKEN });
    await complete(job.id, { status: "stopped", metering: { billableMs: 61_000 } });
    expect(await env.DB.prepare("SELECT status, failure_cause FROM jobs WHERE id = ?").bind(job.id).first<Row>()).toEqual({
      status: "failed",
      failure_cause: "lane_limit",
    });
    expect((await listLedger(env.DB, aliceId)).filter((e) => e.kind === "use" && e.reason === "solve")).toEqual([]);
  });

  it("refuses a lane's stop time below its longest estimate, and a quick lane longer than the standard one", async () => {
    await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(aliceId).run();
    const put = (name: string, value: number) => call("PUT", `/api/admin/settings/${name}`, { cookie: alice, json: { value, reason: "second read" } });
    const below = await put("lane_quick_stop_seconds", 59);
    expect(below.status).toBe(400);
    expect(((await below.json()) as { error: string }).error).toBe("The quick lane's stop time must be at least its longest estimate. Nothing was changed.");
    expect((await put("lane_quick_admit_seconds", 301)).status).toBe(400);
    expect((await put("lane_standard_stop_seconds", 300)).status).toBe(200);
    await env.DB.prepare("UPDATE users SET role = 'user' WHERE id = ?").bind(aliceId).run();
  });
});

describe("the queue limits by lane (SPEC 17.5)", () => {
  it("count a user's quick and standard runs apart", async () => {
    await setting("queue_waiting_per_user", 1);
    await runOf(await startRun(await meshed()));
    const second = await startRun(await meshed());
    expect(second.status).toBe(429);
    expect(((await second.json()) as { error: string }).error).toContain("You already have 1 runs in the quick lane waiting to start");
    await setting("lane_quick_admit_seconds", 1);
    await runOf(await startRun(await meshed()));
  });
});

describe("the claim by lane (SPEC 17.5)", () => {
  /** Queues one of alice's runs in each lane given, oldest first. */
  async function queued(lanes: ("quick" | "standard")[]): Promise<string[]> {
    await setting("queue_waiting_per_user", 10);
    const jobs: string[] = [];
    for (const lane of lanes) {
      const id = await meshed();
      await setting("lane_quick_admit_seconds", lane === "quick" ? 60 : 1);
      const run = await runOf(await startRun(id));
      expect(await laneOf(run.id)).toBe(lane);
      jobs.push((await env.DB.prepare("SELECT job_id FROM runs WHERE id = ?").bind(run.id).first<{ job_id: string }>())?.job_id ?? "");
      // The next run is created later than this one.
      await env.DB.prepare("UPDATE jobs SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?) WHERE id = ?")
        .bind(`-${100 - jobs.length} seconds`, jobs.at(-1))
        .run();
    }
    await setting("queue_running_per_user", 10);
    return jobs;
  }

  it("takes a quick run before an older standard one on a host without Quick slots (table 1)", async () => {
    const [standard, quick] = await queued(["standard", "quick"]);
    expect((await claim("solve"))?.id).toBe(quick);
    expect((await claim("solve", undefined, "w2"))?.id).toBe(standard);
  });

  it("gives a Quick slot only quick runs, and a Standard slot a quick run only while no standard run waits (table 2)", async () => {
    await checkIn([
      { slotClass: "standard", count: 1, cpus: 2, cpuSets: ["0-1"], memoryBytes: 8 * GIB, threads: 1 },
      { slotClass: "quick", count: 1, cpus: 1, cpuSets: ["2"], memoryBytes: 4 * GIB, threads: 1 },
      { slotClass: "light", count: 1, cpus: 1, cpuSets: ["4"], memoryBytes: 2 * GIB, threads: 1 },
    ]);
    const [standard, quick, quick2] = await queued(["standard", "quick", "quick"]);
    // A standard run waits, so the Standard slot takes it, not a quick one.
    expect((await claim("solve", "standard", "vps-1-standard-1"))?.id).toBe(standard);
    expect((await claim("solve", "quick", "vps-1-quick-1"))?.id).toBe(quick);
    // No standard run waits now: the next Standard slot takes the quick run.
    expect((await claim("solve", "standard", "vps-1-standard-2"))?.id).toBe(quick2);
    expect(await claim("solve", "quick", "vps-1-quick-2")).toBeNull();
  });

  it("holds the system account's quick run back while another account's standard run waits", async () => {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')")
      .bind(SYSTEM_ACCOUNT_ID)
      .run();
    const [standard, quick] = await queued(["standard", "quick"]);
    await env.DB.prepare("UPDATE jobs SET owner_id = ? WHERE id = ?").bind(SYSTEM_ACCOUNT_ID, quick).run();
    // The quick run goes first by lane, but the system account's jobs run on idle capacity only.
    expect((await claim("solve"))?.id).toBe(standard);
    expect((await claim("solve", undefined, "w2"))?.id).toBe(quick);
  });
});

describe("the system account's jobs on idle capacity, by lane and by memory (M24.23, ADR-382)", () => {
  /** Queues one of alice's runs in each lane given, oldest first, and gives those of `system` to the system account. */
  async function queuedFor(lanes: ("quick" | "standard")[], system: number[]): Promise<string[]> {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')")
      .bind(SYSTEM_ACCOUNT_ID)
      .run();
    await setting("queue_waiting_per_user", 10);
    const jobs: string[] = [];
    for (const lane of lanes) {
      const id = await meshed();
      await setting("lane_quick_admit_seconds", lane === "quick" ? 60 : 1);
      const run = await runOf(await startRun(id));
      expect(await laneOf(run.id)).toBe(lane);
      jobs.push((await env.DB.prepare("SELECT job_id FROM runs WHERE id = ?").bind(run.id).first<{ job_id: string }>())?.job_id ?? "");
      await env.DB.prepare("UPDATE jobs SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?) WHERE id = ?")
        .bind(`-${100 - jobs.length} seconds`, jobs.at(-1))
        .run();
    }
    for (const i of system) await env.DB.prepare("UPDATE jobs SET owner_id = ? WHERE id = ?").bind(SYSTEM_ACCOUNT_ID, jobs[i]).run();
    await setting("queue_running_per_user", 10);
    return jobs;
  }

  /** Sets the memory a queued run's estimate says it peaks at. */
  const peaksAt = (jobId: string | undefined, bytes: number) =>
    env.DB.prepare("UPDATE runs SET estimate = json_set(estimate, '$.memoryBytes', ?) WHERE job_id = ?").bind(bytes, jobId ?? "").run();

  const statusOf = async (jobId: string | undefined) =>
    (await env.DB.prepare("SELECT status FROM jobs WHERE id = ?").bind(jobId ?? "").first<{ status: string }>())?.status;

  it("lets a Quick slot take the system account's quick run while a person's standard run waits", async () => {
    await checkIn(WITH_QUICK);
    const [hers, system] = await queuedFor(["standard", "quick"], [1]);
    // A Quick slot cannot take her standard run, so it does not wait for her run.
    expect((await claim("solve", "quick", "vps-1-quick-1"))?.id).toBe(system);
    expect((await claim("solve", "standard", "vps-1-standard-1"))?.id).toBe(hers);
  });

  it("still gives a Standard slot a person's quick run before the system account's standard run", async () => {
    await checkIn(WITH_QUICK);
    const [system, hers] = await queuedFor(["standard", "quick"], [0]);
    // The Standard slot takes standard runs first, but the system account's waits for her quick run,
    // which the same slot could take.
    expect((await claim("solve", "standard", "vps-1-standard-1"))?.id).toBe(hers);
    expect(await statusOf(system)).toBe("queued");
    expect((await claim("solve", "standard", "vps-1-standard-2"))?.id).toBe(system);
  });

  /** The jobs a Standard slot's claim is shown (`waitingJobs`), as the scheduler is given them. */
  const shown = async () => (await waitingJobs(env.DB, ["solve"], null, 100, ["standard", "quick"])).map((job) => job.id);

  it("is not held by a person's run that no slot of the hosts checking in can hold", async () => {
    await checkIn(WITH_QUICK);
    const [system, hers] = await queuedFor(["standard", "standard"], [0]);
    // Her run peaks at 7 GiB: with the margin it needs more than the 8 GiB Standard slot gives a solve.
    await peaksAt(hers, 7 * GIB);
    expect((await shown()).sort()).toEqual([system, hers].sort());
    expect((await claim("solve", "standard", "vps-1-standard-1"))?.id).toBe(system);
  });

  it("is held by a person's run that a slot can hold, at the memory rule's edge", async () => {
    await checkIn(WITH_QUICK);
    const [system, hers] = await queuedFor(["standard", "standard"], [0]);
    // 8 GiB × 0.85 / 1.25 = 5.44 GiB is the most an 8 GiB slot holds (memoryFits).
    await peaksAt(hers, (8 * GIB * estimatorTable.usableMemoryFraction) / estimatorTable.memoryMargin);
    expect(await shown()).toEqual([hers]);
    expect((await claim("solve", "standard", "vps-1-standard-1"))?.id).toBe(hers);
    expect(await statusOf(system)).toBe("queued");
  });

  it("counts a server no host checks in to, and a host that checks in without a table, as one slot of the estimator's limit memory", async () => {
    const [system, hers] = await queuedFor(["standard", "standard"], [0]);
    const limit = estimatorTable.limitMemoryBytes;
    await peaksAt(hers, (limit * estimatorTable.usableMemoryFraction) / estimatorTable.memoryMargin);
    expect(await shown()).toEqual([hers]);
    await peaksAt(hers, limit);
    expect((await shown()).sort()).toEqual([system, hers].sort());
    // A host without a table is the same slot; one of a larger table can hold her run.
    await call("POST", "/internal/hosts/check-in", { json: { host: "vps-2" }, token: TOKEN });
    expect((await shown()).sort()).toEqual([system, hers].sort());
    const large: HostSlots[] = [{ slotClass: "standard", count: 1, cpus: 4, cpuSets: ["0-3"], memoryBytes: 2 * limit, threads: 2 }];
    await call("POST", "/internal/hosts/check-in", { json: { host: "vps-3", slots: large }, token: TOKEN });
    expect(await shown()).toEqual([hers]);
  });

  it("is held by a person's quick run that only a Standard slot can hold, and not by one in a slot of no host's", async () => {
    await checkIn(WITH_QUICK);
    const [system, hers] = await queuedFor(["quick", "quick"], [0]);
    // 5 GiB is too much for the 4 GiB Quick slots and fits the 8 GiB Standard slot.
    await peaksAt(hers, 5 * GIB);
    expect(await shown()).toEqual([hers]);
    // Once that host stops checking in, nothing that checks in holds it.
    await env.DB.prepare("UPDATE hosts SET last_seen_at = '2026-01-01T00:00:00.000Z'").run();
    await call("POST", "/internal/hosts/check-in", {
      json: { host: "vps-2", slots: WITH_QUICK.filter((slot) => slot.slotClass !== "standard") },
      token: TOKEN,
    });
    expect((await shown()).sort()).toEqual([system, hers].sort());
  });

  it("holds a light job of the system account only behind a person's light job, whatever runs wait", async () => {
    await checkIn(WITH_QUICK);
    const [hers] = await queuedFor(["quick"], []);
    const mesh = await createJob(env.DB, SYSTEM_ACCOUNT_ID, "mesh");
    const light = async () => (await waitingJobs(env.DB, ["mesh"], null, 100, ["light"])).map((job) => job.id);
    expect(await light()).toEqual([mesh.id]);
    const herMesh = await createJob(env.DB, aliceId, "mesh");
    expect(await light()).toEqual([herMesh.id]);
    expect(await statusOf(hers)).toBe("queued");
  });
});

describe("a queued run that no slot of the hosts checking in holds (M24.24, ADR-383)", () => {
  /** Alice's queued standard run, its estimate's peak set to `bytes`: its run id, job id and project id. */
  async function queued(bytes: number | null): Promise<{ runId: string; jobId: string; projectId: string }> {
    await setting("lane_quick_admit_seconds", 1);
    const run = await runOf(await startRun(await meshed()));
    expect(await laneOf(run.id)).toBe("standard");
    const row = await env.DB.prepare(
      "SELECT runs.job_id, simulations.project_id FROM runs JOIN simulations ON simulations.id = runs.simulation_id WHERE runs.id = ?",
    )
      .bind(run.id)
      .first<{ job_id: string; project_id: string }>();
    if (bytes !== null) {
      await env.DB.prepare("UPDATE runs SET estimate = json_set(estimate, '$.memoryBytes', ?) WHERE id = ?").bind(bytes, run.id).run();
    }
    return { runId: run.id, jobId: row?.job_id ?? "", projectId: row?.project_id ?? "" };
  }

  /** The wait of the run's job in each answer that carries it: the run's, the job's and the project's jobs'. */
  async function waits(run: { runId: string; jobId: string; projectId: string }): Promise<Row[]> {
    const read = async (path: string) => {
      const response = await call("GET", path, { cookie: alice });
      expect(response.status, path).toBe(200);
      return (await response.json()) as Row;
    };
    const ofRun = (await read(`/api/runs/${run.runId}`)).wait as Row;
    const ofJob = (await read(`/api/jobs/${run.jobId}`)).wait as Row;
    const jobs = (await read(`/api/projects/${run.projectId}/jobs`)).jobs as Row[];
    const ofProject = jobs.find((job) => job.id === run.jobId)?.wait as Row;
    return [ofRun, ofJob, ofProject];
  }

  /** The jobs a Standard slot's claim may take, by the claim's own rule. */
  const claimable = async () => (await waitingJobs(env.DB, ["solve"], null, 100, ["standard", "quick"])).map((job) => job.id);

  /** The claim's idle-capacity rule, read on a system run queued beside alice's: held back exactly while her run is held by a slot. */
  async function systemHeldBack(): Promise<boolean> {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')")
      .bind(SYSTEM_ACCOUNT_ID)
      .run();
    const system = await createJob(env.DB, SYSTEM_ACCOUNT_ID, "solve");
    const held = !(await claimable()).includes(system.id);
    await env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(system.id).run();
    return held;
  }

  it("says so in every answer that carries the run's wait, and gives no expected start", async () => {
    await checkIn(WITH_QUICK);
    // 7 GiB at its peak needs more, with the margin, than the 8 GiB Standard slot gives a solve.
    const run = await queued(7 * GIB);
    for (const wait of await waits(run)) {
      expect(wait).toMatchObject({ status: "queued", lane: "standard", noSlotHolds: true, queuePosition: 1 });
      expect(wait).not.toHaveProperty("expectedStartSeconds");
    }
    expect(await systemHeldBack()).toBe(false);
  });

  it("shows a run that a slot holds exactly as before, at the memory rule's edge", async () => {
    await checkIn(WITH_QUICK);
    const run = await queued((8 * GIB * estimatorTable.usableMemoryFraction) / estimatorTable.memoryMargin);
    for (const wait of await waits(run)) {
      expect(wait).not.toHaveProperty("noSlotHolds");
      expect(wait.expectedStartSeconds).toBe(0);
    }
    expect(await systemHeldBack()).toBe(true);
  });

  it("follows the hosts checking in: the run is held again once a host with a slot large enough checks in", async () => {
    const run = await queued(7 * GIB);
    // No host checks in: one Standard slot of the estimator's limit memory holds it.
    expect((await waits(run))[0]).not.toHaveProperty("noSlotHolds");
    await checkIn(WITH_QUICK);
    expect((await waits(run))[0]).toMatchObject({ noSlotHolds: true });
    const large: HostSlots[] = [{ slotClass: "standard", count: 1, cpus: 4, cpuSets: ["0-3"], memoryBytes: 32 * GIB, threads: 2 }];
    await call("POST", "/internal/hosts/check-in", { json: { host: "vps-2", slots: large }, token: TOKEN });
    expect((await waits(run))[0]).toMatchObject({ expectedStartSeconds: 0 });
    expect((await waits(run))[0]).not.toHaveProperty("noSlotHolds");
    // That host goes silent: nothing that checks in holds the run again.
    await env.DB.prepare("UPDATE hosts SET last_seen_at = '2026-01-01T00:00:00.000Z' WHERE name = 'vps-2'").run();
    expect((await waits(run))[0]).toMatchObject({ noSlotHolds: true });
  });

  it("may still be claimed by a slot that does not hold it, since the open scheduler does not weigh memory: the screens say it may wait, not that it must", async () => {
    await checkIn(WITH_QUICK);
    const run = await queued(7 * GIB);
    expect((await waits(run))[0]).toMatchObject({ noSlotHolds: true });
    expect((await claim("solve", "standard", "vps-1-standard-1"))?.id).toBe(run.jobId);
    expect((await waits(run))[0]).not.toHaveProperty("noSlotHolds");
  });

  it("says nothing of a run without a memory estimate, nor of a job that is not a run", async () => {
    await checkIn(WITH_QUICK);
    const run = await queued(null);
    await env.DB.prepare("UPDATE runs SET estimate = json_remove(estimate, '$.memoryBytes') WHERE id = ?").bind(run.runId).run();
    expect((await waits(run))[0]).not.toHaveProperty("noSlotHolds");
    const mesh = await createJob(env.DB, aliceId, "mesh");
    const response = await call("GET", `/api/jobs/${mesh.id}`, { cookie: alice });
    expect(((await response.json()) as Row).wait).not.toHaveProperty("noSlotHolds");
  });
});

describe("the lane rules (SPEC 10.4)", () => {
  const settings = { quickAdmit: 60, quickStop: 120, standardAdmit: 300, standardStop: 450 };

  it("sort by time at the lanes' edges and by the slots' memory", () => {
    const slots = laneSlots([
      {
        slots: [
          { slotClass: "standard", count: 1, cpus: 2, cpuSets: ["0-1"], memoryBytes: 10 * GIB, threads: 2 },
          { slotClass: "quick", count: 2, cpus: 1, cpuSets: ["2", "3"], memoryBytes: 2 * GIB, threads: 1 },
          { slotClass: "light", count: 1, cpus: 1, cpuSets: ["4"], memoryBytes: 2 * GIB, threads: 1 },
        ],
      },
    ]);
    expect(slots).toEqual({ quickMemoryBytes: 2 * GIB, standardMemoryBytes: 10 * GIB, quickSlots: 2, standardSlots: 1, standardThreads: "standard", laneThreads: { quick: 1, standard: 2 } });
    const small = GIB / 4;
    expect(sortIntoLane({ seconds: 60, memoryBytes: small }, settings, slots)).toEqual({ lane: "quick" });
    expect(sortIntoLane({ seconds: 60.5, memoryBytes: small }, settings, slots)).toEqual({ lane: "standard" });
    expect(sortIntoLane({ seconds: 300, memoryBytes: small }, settings, slots)).toEqual({ lane: "standard" });
    expect(sortIntoLane({ seconds: 300.5, memoryBytes: small }, settings, slots)).toEqual({ over: "time" });
    // 85 % of 2 GiB over 1.25: about 1.36 GiB fits a Quick slot.
    expect(sortIntoLane({ seconds: 10, memoryBytes: 1.3 * GIB }, settings, slots)).toEqual({ lane: "quick" });
    expect(sortIntoLane({ seconds: 10, memoryBytes: 1.4 * GIB }, settings, slots)).toEqual({ lane: "standard" });
    expect(sortIntoLane({ seconds: 10, memoryBytes: 6.9 * GIB }, settings, slots)).toEqual({ over: "memory" });
    // Over by both, the time is said.
    expect(sortIntoLane({ seconds: 400, memoryBytes: 7 * GIB }, settings, slots)).toEqual({ over: "time" });
  });

  it("hold a quick run to its one-thread time only where a host reports Quick slots", () => {
    const model = { nodes: RESULT.nodes, order: 2 as const, elements: 4000, solver: "pastix" as const, kind: { analysis: "linear_static" as const } };
    expect(quickSeconds(ESTIMATE, model, laneSlots([]))).toBe(ESTIMATE.seconds);
    expect(quickSeconds(ESTIMATE, model, laneSlots([{ slots: WITH_QUICK }]))).toBe(ONE_THREAD.seconds);
    // A solver with no laws of its own on one thread runs on one in a Standard slot too.
    const spooles = estimateMesh(RESULT.nodes, 2, "spooles");
    expect(quickSeconds(spooles, { ...model, solver: "spooles" }, laneSlots([{ slots: WITH_QUICK }]))).toBe(spooles.seconds);
    // Sorted by the quick lane's seconds where they are given.
    const slots = laneSlots([{ slots: WITH_QUICK }]);
    expect(sortIntoLane({ seconds: 50, memoryBytes: GIB / 4 }, settings, slots, undefined, 70)).toEqual({ lane: "standard" });
  });

  it("hold a run to its one-thread time where a host reports a Standard slot of one thread", () => {
    const model = { nodes: RESULT.nodes, order: 2 as const, elements: 4000, solver: "pastix" as const, kind: { analysis: "linear_static" as const } };
    const oneCpu: HostSlots[] = [{ slotClass: "standard", count: 1, cpus: 1, cpuSets: ["0"], memoryBytes: 8 * GIB, threads: 1 }];
    const slots = laneSlots([{ slots: oneCpu }]);
    expect(slots.standardThreads).toBe("one");
    expect(quickSeconds(ESTIMATE, model, slots)).toBe(ONE_THREAD.seconds);
    expect(standardSeconds(ESTIMATE, model, slots)).toBe(ONE_THREAD.seconds);
    expect(standardSeconds(ESTIMATE, model, laneSlots([{ slots: WITH_QUICK }]))).toBe(ESTIMATE.seconds);
    // A manager from before M23.1b checks in without a table and runs the solver on one thread.
    expect(laneSlots([{ slots: null }]).standardThreads).toBe("one");
    expect(laneSlots([]).standardThreads).toBe("standard");
    // Over the standard lane by its one-thread time.
    expect(sortIntoLane({ seconds: 250, memoryBytes: GIB / 4 }, settings, slots, undefined, 380, 380)).toEqual({ over: "time" });
  });

  it("read a host without a table, and no host at all, as one Standard slot of the estimator's memory", () => {
    const none = laneSlots([]);
    expect(none).toMatchObject({ quickMemoryBytes: null, quickSlots: 0, standardSlots: 1 });
    expect(laneSlots([{ slots: null }])).toEqual({ ...none, standardThreads: "one", laneThreads: { quick: 1, standard: 1 } });
  });

  it("give each lane the fewest threads of the slots its runs may go in, and none that no host reported (M24.27)", () => {
    const table = (slotClass: HostSlots["slotClass"], threads: number): { slots: HostSlots[] } => ({
      slots: [{ slotClass, count: 1, cpus: 2, memoryBytes: 8 * GIB, threads }],
    });
    expect(laneSlots([]).laneThreads).toEqual({ quick: null, standard: null });
    expect(laneSlots([table("light", 1)]).laneThreads).toEqual({ quick: null, standard: null });
    expect(laneSlots([table("standard", 2)]).laneThreads).toEqual({ quick: 2, standard: 2 });
    expect(laneSlots([table("standard", 1)]).laneThreads).toEqual({ quick: 1, standard: 1 });
    expect(laneSlots([table("standard", 2), table("standard", 1)]).laneThreads).toEqual({ quick: 1, standard: 1 });
    expect(laneSlots([table("standard", 2), { slots: null }]).laneThreads).toEqual({ quick: 1, standard: 1 });
    expect(laneSlots([table("quick", 1)]).laneThreads).toEqual({ quick: 1, standard: null });
  });

  it("say times in seconds, then minutes", () => {
    expect(durationWords(59.2)).toBe("60 s");
    expect(durationWords(119)).toBe("119 s");
    expect(durationWords(120)).toBe("2 min");
    expect(durationWords(301)).toBe("5 min 1 s");
  });
});

// Migration 0069 on a database filled as the workbench leaves one.

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function script(name: string): string[] {
  const text = SCRIPTS[`../scripts/${name}`];
  if (text === undefined) throw new Error(`apps/api/scripts/${name} is missing.`);
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

async function all<T = Row>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...values).all<T>()).results;
}

async function run(db: D1Database, statements: string[]): Promise<void> {
  for (let start = 0; start < statements.length; start += 100) {
    await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
  }
}

function index(number: string): number {
  const at = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (at < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return at;
}

const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";

describe("migration 0069, lanes (ADR-368)", () => {
  const db = () => env.MIGRATION_DB;
  let tables: string[];
  let columnsBefore: Record<string, string[]>;
  let rowsBefore: Record<string, Row[]>;
  let schemaBefore: Row[];
  const columnsOf = async (table: string) => (await all<{ name: string }>(db(), `PRAGMA table_info(${table})`)).map((c) => c.name);
  const rowsOf = async (columns: Record<string, string[]>) => {
    const rows: Record<string, Row[]> = {};
    for (const [table, names] of Object.entries(columns)) {
      rows[table] = await all(db(), `SELECT ${names.map((n) => `"${n}"`).join(", ")} FROM ${table} ORDER BY rowid`);
    }
    return rows;
  };
  const schema = () => all(db(), `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${INTERNAL} AND tbl_name <> 'jobs' ORDER BY type, name`);

  beforeAll(async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0049") + 1));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0069")));
    tables = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map((t) => t.name);
    columnsBefore = {};
    for (const table of tables) columnsBefore[table] = await columnsOf(table);
    rowsBefore = await rowsOf(columnsBefore);
    schemaBefore = await schema();
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0069:", JSON.stringify(counts));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0069") + 1));
  });

  it("adds the lane at the end of jobs, and nothing else", async () => {
    for (const table of tables) {
      expect(await columnsOf(table), table).toEqual([...(columnsBefore[table] ?? []), ...(table === "jobs" ? ["lane"] : [])]);
    }
    expect(await schema()).toEqual(schemaBefore);
  });

  it("keeps every row, every job's lane null (read by its type), and adds the four lane settings", async () => {
    expect((rowsBefore.jobs ?? []).length).toBeGreaterThan(0);
    const now = await rowsOf(columnsBefore);
    for (const table of tables) {
      if (table === "settings") continue;
      expect(now[table], table).toEqual(rowsBefore[table]);
    }
    expect(now.settings).toEqual([
      ...(rowsBefore.settings ?? []),
      { name: "lane_quick_admit_seconds", value: 60 },
      { name: "lane_quick_stop_seconds", value: 120 },
      { name: "lane_standard_admit_seconds", value: 300 },
      { name: "lane_standard_stop_seconds", value: 450 },
    ]);
    expect(await all(db(), "SELECT COUNT(*) AS n FROM jobs WHERE lane IS NOT NULL")).toEqual([{ n: 0 }]);
  });

  it("refuses a lane it does not know", async () => {
    const one = (await all<Row>(db(), "SELECT id FROM jobs LIMIT 1"))[0];
    await expect(db().prepare("UPDATE jobs SET lane = 'solve' WHERE id = ?").bind(one?.id).run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it("is taken out by its undo script, and applies again", async () => {
    await run(db(), script("0069-lanes-undo.sql"));
    for (const table of tables) expect(await columnsOf(table), table).toEqual(columnsBefore[table]);
    expect(await rowsOf(columnsBefore)).toEqual(rowsBefore);
    expect(await schema()).toEqual(schemaBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0069%'")).toEqual([]);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0069") + 1));
    expect(await columnsOf("jobs")).toEqual([...(columnsBefore.jobs ?? []), "lane"]);
  });
});
