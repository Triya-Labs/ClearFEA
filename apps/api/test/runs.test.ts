// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ClaimResponse,
  type EstimateResponse,
  type MeshGateRuleId,
  type MeshResult,
  type JobView,
  type RunView,
  type SimulationSpec,
  type SolveResult,
  type Topology,
  type WorkerSoftware,
  estimateMesh,
  estimatorTable,
  solverLimitProblem,
  meshCounts,
  validateClaimResponse,
  validateEstimateResponse,
  validateRunListResponse,
  validateRunLogResponse,
  validateJobResponse,
  validateRunResponse,
  validateSimulationResponse,
  validateSolveParams,
  validateUsageMeter,
  validateAdminJobResponse,
  validateUsageResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listLedger, usedSince } from "../src/billing/ledger";
import { app } from "../src/index";
import { OPEN } from "./seam";
import { createJob, getJob, LOG_CHUNKS_PER_READ } from "../src/db/jobs";
import { REASON_WANTED } from "../src/routes/admin";
import { THREADS_REFUSED } from "../src/routes/simulations";
import { MAX_ATTEMPTS, sweepLostJobs } from "../src/jobs/outcome";
import { userProject } from "../src/db/projects";
import { repairSpaces } from "../src/db/spaces";

const TOKEN = "test-worker-token";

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

const RESULT: MeshResult = {
  order: 2,
  nodes: 7108,
  elements: 4000,
  surfaceTriangles: 1720,
  quality: { shapeMin: 0.2, shapeMean: 0.7, shapeHistogram: [0, 0, 10, 90, 300, 600, 1000, 1200, 700, 100], jacobianMin: 0.9 },
  software: { gmsh: "4.15.2", occt: "7.8.1" },
};

let alice = "";
let bob = "";
let aliceId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  const row = await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>();
  aliceId = row?.id ?? "";
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM job_logs"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM jobs"),
  ]);
  // The seed's test users, as `make dev` has them.
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
});

/** The user's uses of solver time, oldest first (ADR-169). */
async function charges(userId: string) {
  return (await listLedger(env.DB, userId)).filter((e) => e.kind === "use");
}

/** A ready geometry of alice's, imported at scaling 0.5, with its topology.json stored. */
async function geometryRow(topology: Topology = TOPOLOGY): Promise<string> {
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const projectId = made.id;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'bracket.step', 100, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
  )
    .bind(id, aliceId, projectId)
    .run();
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/topology.json`, JSON.stringify(topology));
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/model.step`, "ISO-10303-21;");
  return id;
}

/** Alice's simulation with the fixture's spec, or with a different mesh size or topology. */
async function simulation(
  size: SimulationSpec["mesh"]["size"] = fixture.mesh.size,
  topology: Topology = TOPOLOGY,
): Promise<string> {
  const geometryId = await geometryRow(topology);
  const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId, mesh: { size } };
  // A body of the topology that the fixture does not list gets the fixture's first material.
  for (const body of topology.bodies) {
    if (!spec.bodies.some((b) => b.tag === body.tag)) spec.bodies.push({ tag: body.tag, material: spec.materials[0]?.id ?? null });
  }
  const response = await call("POST", "/api/simulations", {
    json: { geometryId, name: "Static structural", spec },
    cookie: alice,
  });
  expect(response.status).toBe(201);
  const body = validateSimulationResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.simulation.id;
}

async function requestMesh(simulationId: string): Promise<void> {
  const response = await call("POST", `/api/simulations/${simulationId}/mesh`, { cookie: alice });
  expect(response.status).toBe(201);
}

const WORKER: WorkerSoftware = { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2" };

async function claim(type: "mesh" | "solve" | "prepare", software: WorkerSoftware | null = WORKER): Promise<ClaimResponse["job"]> {
  const response = await call("POST", "/internal/jobs/claim", {
    json: { workerId: "w1", jobTypes: [type], ...(software === null ? {} : { software }) },
    token: TOKEN,
  });
  expect(response.status).toBe(200);
  const body = validateClaimResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

function transferPath(job: ClaimResponse["job"], name: string, direction: string): string {
  const url = job.transfers.find((t) => t.name === name && t.direction === direction)?.url;
  if (url === undefined) throw new Error(`no ${direction} for ${name}`);
  const parsed = new URL(url);
  return parsed.pathname + parsed.search;
}

async function complete(jobId: string, body: Record<string, unknown>): Promise<void> {
  const done = await call("POST", `/internal/jobs/${jobId}/complete`, {
    json: { workerId: "w1", metering: { billableMs: 2500 }, ...body },
    token: TOKEN,
  });
  expect(done.status).toBe(200);
}

/** Plays the worker: claims the mesh job, uploads both outputs, reports success. */
async function runMesh(result: MeshResult = RESULT): Promise<ClaimResponse["job"]> {
  const job = await claim("mesh");
  for (const name of ["mesh.bin", "display.bin"]) {
    const put = await call("PUT", transferPath(job, name, "upload"), { raw: `${name} content`, token: TOKEN });
    expect(put.status).toBe(200);
  }
  await complete(job.id, { status: "succeeded", result });
  return job;
}

const SOLVED: SolveResult = {
  nodes: 7108,
  displacement: { max: { value: 1.2e-4, node: 17, position: [0.1, 0.05, 0.02] } },
  vonMises: {
    min: { value: 1.5e3, node: 3, position: [0, 0.05, 0] },
    max: { value: 2.4e8, node: 40, position: [0, 0, 0] },
  },
  reactions: [{ supportId: "fixed-1", force: [0, 0, -400] }],
  software: { calculix: "2.21" },
};

const RUN_FILES = ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"];

/** Alice's simulation with a ready mesh of its saved size. */
async function meshed(): Promise<string> {
  const id = await simulation();
  await requestMesh(id);
  await runMesh();
  return id;
}

async function startRun(simulationId: string, cookie = alice, json?: Record<string, unknown>): Promise<Response> {
  return call("POST", `/api/simulations/${simulationId}/runs`, json === undefined ? { cookie } : { cookie, json });
}

async function runOf(response: Response): Promise<RunView> {
  const body = validateRunResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.run;
}

async function readRun(runId: string, cookie = alice): Promise<RunView> {
  const response = await call("GET", `/api/runs/${runId}`, { cookie });
  expect(response.status).toBe(200);
  return runOf(response);
}

async function heartbeat(jobId: string, log?: string): Promise<void> {
  const response = await call("POST", `/internal/jobs/${jobId}/heartbeat`, {
    json: { workerId: "w1", stage: "solving", ...(log === undefined ? {} : { log }) },
    token: TOKEN,
  });
  expect(response.status).toBe(200);
}

async function readLog(runId: string, after: number, cookie = alice): Promise<{ text: string; next: number; more: boolean }> {
  const response = await call("GET", `/api/runs/${runId}/log?after=${after}`, { cookie });
  expect(response.status).toBe(200);
  const body = validateRunLogResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value;
}

async function upload(job: ClaimResponse["job"], names: string[]): Promise<void> {
  for (const name of names) {
    const put = await call("PUT", transferPath(job, name, "upload"), { raw: `${name} content`, token: TOKEN });
    expect(put.status).toBe(200);
  }
}

describe("starting a run", () => {
  it("needs a ready mesh of the saved mesh size", async () => {
    const id = await simulation();
    const none = await startRun(id);
    expect(none.status).toBe(409);
    expect((await none.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("Generate the mesh"),
    });
    await requestMesh(id);
    const meshing = await startRun(id);
    expect(meshing.status).toBe(409);
    expect((await meshing.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("still being made"),
    });
    await runMesh();
    const simulationRow = await call("GET", `/api/simulations/${id}`, { cookie: alice });
    const view = validateSimulationResponse(await simulationRow.json());
    if (!view.ok) throw new Error(view.errors.join(" "));
    const spec = { ...view.value.simulation.spec, mesh: { size: { value: 3, unit: "mm" } } };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { json: spec, cookie: alice })).status).toBe(200);
    const changed = await startRun(id);
    expect(changed.status).toBe(409);
    expect((await changed.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("mesh settings changed"),
    });
    // Back to the size the mesh was made with, but first order: still another mesh (M2.8). A
    // steady-state thermal analysis, the one first-order elements are allowed for (M20.13a).
    const order = {
      ...view.value.simulation.spec,
      analysis: "steady_thermal" as const,
      supports: [],
      loads: [
        { id: "t-1", type: "fixed_temperature" as const, name: "Hot", faces: [1], temperature: { value: 100, unit: "°C" } },
        { id: "t-2", type: "fixed_temperature" as const, name: "Cold", faces: [2], temperature: { value: 20, unit: "°C" } },
      ],
      materials: view.value.simulation.spec.materials.map((m) => ({ ...m, thermalConductivity: { value: 50, unit: "W/(m·K)" } })),
      mesh: { ...view.value.simulation.spec.mesh, order: 1 as const },
    };
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { json: order, cookie: alice });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const reordered = await startRun(id);
    expect(reordered.status).toBe(409);
    expect((await reordered.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("mesh settings changed"),
    });
  });

  it("refuses a setup the pre-run list finds incomplete, before any job is queued or counted", async () => {
    const id = await meshed();
    const simulationRow = await call("GET", `/api/simulations/${id}`, { cookie: alice });
    const view = validateSimulationResponse(await simulationRow.json());
    if (!view.ok) throw new Error(view.errors.join(" "));
    const saved = view.value.simulation.spec;
    const incomplete = { ...saved, loads: [], supports: saved.supports.map((s) => ({ ...s, faces: [] })) };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { json: incomplete, cookie: alice })).status).toBe(200);
    const jobsBefore = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>();
    const refused = await startRun(id);
    expect(refused.status).toBe(409);
    const { error } = (await refused.json()) as { error: string };
    expect(error).toContain("The setup is not ready to run.");
    expect(error).toContain(`Support "Fixed support 1" has no faces or edges.`);
    expect(error).toContain("There is no load");
    const jobsAfter = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>();
    expect(jobsAfter?.n).toBe(jobsBefore?.n);
    const list = await call("GET", `/api/simulations/${id}/runs`, { cookie: alice });
    expect(((await list.json()) as { runs: unknown[] }).runs).toEqual([]);
  });

  it("asks for a new mesh when a support holds an edge and the mesh kept no edges (ADR-105)", async () => {
    const withEdges: Topology = {
      ...TOPOLOGY,
      edges: [{ tag: 4, length: 0.1, bbox: [0, 0, 0, 0.1, 0, 0], faces: [1, 2], points: [0, 0, 0, 0.1, 0, 0] }],
    };
    const id = await simulation(fixture.mesh.size, withEdges);
    const row = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!row.ok) throw new Error(row.errors.join(" "));
    const spec = row.value.simulation.spec;
    const onEdge = { ...spec, supports: spec.supports.map((s) => ({ ...s, faces: [], edges: [4] })) };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { json: onEdge, cookie: alice })).status).toBe(200);
    await requestMesh(id);
    await runMesh();
    const refused = await startRun(id);
    expect(refused.status).toBe(409);
    expect((await refused.json()) as { error: string }).toEqual({
      error: "A support holds an edge, and this mesh was made before ClearFEA kept edges. Generate the mesh again, then run.",
    });
    // The same settings make a new mesh now (the settings version changed), which keeps its edges.
    await env.DB.prepare("UPDATE meshes SET edge_count = 12").run();
    expect((await startRun(id)).status).toBe(201);
    const job = await claim("solve");
    expect(job.params).toMatchObject({ spec: { supports: [{ faces: [], edges: [4] }] } });
  });

  it("freezes every bond of the geometry into a run of a spec saved without its bond list (M4.3)", async () => {
    const bonded: Topology = {
      ...TOPOLOGY,
      bodies: [
        { tag: 1, volume: 5e-5, faces: [1, 2] },
        { tag: 2, volume: 5e-5, faces: [3] },
      ],
      faces: TOPOLOGY.faces.map((f) => ({ ...f, bodies: [f.tag === 3 ? 2 : 1] })),
      bondTolerance: 1e-5,
      bonds: [{ faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 0 }],
    };
    const id = await simulation(fixture.mesh.size, bonded);
    await requestMesh(id);
    await runMesh();
    expect((await startRun(id)).status).toBe(201);
    const job = await claim("solve");
    expect(job.params).toMatchObject({ spec: { bonds: [{ faces: [2, 3], status: "detected" }] } });
  });

  it("freezes the saved spec and queues a solve job on the current mesh", async () => {
    const id = await meshed();
    const response = await startRun(id);
    expect(response.status).toBe(201);
    const run = await runOf(response);
    expect(run).toMatchObject({ simulationId: id, status: "solving", stage: "queued", problem: null, result: null });

    // Editing the simulation afterwards does not reach the run's job.
    const simulationRow = await call("GET", `/api/simulations/${id}`, { cookie: alice });
    const view = validateSimulationResponse(await simulationRow.json());
    if (!view.ok) throw new Error(view.errors.join(" "));
    const frozen = view.value.simulation.spec;
    const edited = { ...frozen, materials: frozen.materials.map((m) => ({ ...m, poissonsRatio: 0.1 })) };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { json: edited, cookie: alice })).status).toBe(200);

    const job = await claim("solve");
    // A run's frozen setup leaves out the fingerprints, which serve re-mapping only (M20.3d).
    const { fingerprints: _, ...solved } = frozen;
    expect(job).toMatchObject({ type: "solve", targetId: run.id, params: { meshId: run.meshId, spec: solved } });
    expect(job.transfers.map((t) => `${t.direction} ${t.name}`)).toEqual([
      "download mesh.bin",
      ...RUN_FILES.map((name) => `upload ${name}`),
    ]);
    const mesh = await call("GET", transferPath(job, "mesh.bin", "download"), { token: TOKEN });
    expect(new TextDecoder().decode(await mesh.arrayBuffer())).toBe("mesh.bin content");
  });

  it("runs the chosen named mesh and freezes it without the other meshes (M15.2)", async () => {
    const id = await meshed();
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const spec = read.value.simulation.spec;
    const chosen = { ...spec.mesh, id: "mesh-1", name: "Coarse" };
    const other = { id: "mesh-2", name: "Fine", size: { value: 1, unit: "mm" } };
    const put = await call("PUT", `/api/simulations/${id}/spec`, { json: { ...spec, mesh: chosen, meshes: [chosen, other] }, cookie: alice });
    expect(put.status, await put.clone().text()).toBe(200);
    // Naming the mesh does not change its settings, so the mesh made before is the chosen one's.
    const run = await runOf(await startRun(id));
    expect(run.spec.mesh).toEqual(chosen);
    expect(run.spec.meshes).toBeUndefined();
  });

  it("refuses a second run while one is solving", async () => {
    const id = await meshed();
    expect((await startRun(id)).status).toBe(201);
    const again = await startRun(id);
    expect(again.status).toBe(409);
    expect((await again.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("already being solved"),
    });
  });

  it("answers another user's simulation like a missing one", async () => {
    const id = await meshed();
    expect((await startRun(id, bob)).status).toBe(404);
    expect((await call("GET", `/api/simulations/${id}/runs`, { cookie: bob })).status).toBe(404);
    expect((await startRun(id, "")).status).toBe(401);
  });
});

describe("a solving run", () => {
  it("shows the worker's stage and streams the log it sends with heartbeats", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await heartbeat(job.id, "CalculiX Version 2.21\n");
    expect(await readRun(run.id)).toMatchObject({ status: "solving", stage: "solving" });
    await heartbeat(job.id);
    await heartbeat(job.id, " STEP 1\n");
    const all = await readLog(run.id, 0);
    expect(all).toEqual({ text: "CalculiX Version 2.21\n STEP 1\n", next: 2, more: false });
    expect(await readLog(run.id, 1)).toEqual({ text: " STEP 1\n", next: 2, more: false });
    expect(await readLog(run.id, 2)).toEqual({ text: "", next: 2, more: false });
  });

  it("says when a log is longer than one read returns, so the browser reads on only then", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    // The first and the last chunk come with heartbeats; those between are written straight to the
    // table, since what is read back is the point here and a request for each took seconds.
    await heartbeat(job.id, "line 1\n");
    await env.DB.prepare(
      `WITH RECURSIVE n (seq) AS (SELECT 2 UNION ALL SELECT seq + 1 FROM n WHERE seq < ?)
       INSERT INTO job_logs (job_id, seq, text) SELECT ?, seq, 'line ' || seq || char(10) FROM n`,
    )
      .bind(LOG_CHUNKS_PER_READ, job.id)
      .run();
    await heartbeat(job.id, `line ${LOG_CHUNKS_PER_READ + 1}\n`);
    const first = await readLog(run.id, 0);
    expect(first).toEqual({
      text: Array.from({ length: LOG_CHUNKS_PER_READ }, (_, i) => `line ${i + 1}\n`).join(""),
      next: LOG_CHUNKS_PER_READ,
      more: true,
    });
    expect(await readLog(run.id, first.next)).toEqual({
      text: `line ${LOG_CHUNKS_PER_READ + 1}\n`,
      next: LOG_CHUNKS_PER_READ + 1,
      more: false,
    });
  });

  it("keeps the log to its owner", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await heartbeat(job.id, "secret\n");
    expect((await call("GET", `/api/runs/${run.id}`, { cookie: bob })).status).toBe(404);
    expect((await call("GET", `/api/runs/${run.id}/log?after=0`, { cookie: bob })).status).toBe(404);
    expect((await call("GET", `/api/runs/${run.id}/log?after=-1`, { cookie: alice })).status).toBe(400);
  });

  it("refuses a log chunk larger than the schema allows", async () => {
    const id = await meshed();
    await startRun(id);
    const job = await claim("solve");
    const response = await call("POST", `/internal/jobs/${job.id}/heartbeat`, {
      json: { workerId: "w1", log: "x".repeat(65537) },
      token: TOKEN,
    });
    expect(response.status).toBe(400);
  });
});

describe("a solving run's progress (M8.2)", () => {
  it("is waiting while queued, then counts time from the worker's claim", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    expect(run.progress).toEqual({ startedAt: null, elapsedMs: null, cancelling: false, stepsDone: null, steps: null });
    const job = await claim("solve");
    // As if the worker had taken it 2.5 s ago.
    await env.DB.prepare(
      "UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2.5 seconds') WHERE id = ?",
    )
      .bind(job.id)
      .run();
    const progress = (await readRun(run.id)).progress;
    expect(progress?.startedAt).not.toBeNull();
    expect(progress?.elapsedMs).toBeGreaterThanOrEqual(2500);
    expect(progress?.elapsedMs).toBeLessThan(10_000);
    expect(progress?.cancelling).toBe(false);
  });

  it("is gone once the run has finished", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect((await readRun(run.id)).progress).toBeNull();
  });

});

describe("a run's steps from the solver's status file (M23.2c, ADR-374)", () => {
  async function beatWith(jobId: string, progress?: unknown): Promise<Response> {
    return call("POST", `/internal/jobs/${jobId}/heartbeat`, {
      json: { workerId: "w1", stage: "solving", ...(progress === undefined ? {} : { progress }) },
      token: TOKEN,
    });
  }

  async function jobView(jobId: string): Promise<JobView> {
    const response = await call("GET", `/api/jobs/${jobId}`, { cookie: alice });
    expect(response.status).toBe(200);
    const body = validateJobResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.job;
  }

  it("reads a run of three load cases as one, two and three of three, in the run and in its job", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect((await beatWith(job.id, { stepsDone: 0, steps: 3 })).status).toBe(200);
    expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: 0, steps: 3 });
    for (const done of [1, 2, 3]) {
      expect((await beatWith(job.id, { stepsDone: done, steps: 3 })).status).toBe(200);
      expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: done, steps: 3, cancelling: false });
      expect((await jobView(job.id)).progress).toEqual({ stepsDone: done, steps: 3 });
    }
    // Once the run has ended, neither says anything.
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect((await readRun(run.id)).progress).toBeNull();
    expect((await jobView(job.id)).progress).toBeNull();
  });

  it("keeps the steps through a heartbeat that carries none, as an older worker's or the manager's between steps", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect((await beatWith(job.id, { stepsDone: 1, steps: 2 })).status).toBe(200);
    expect((await beatWith(job.id)).status).toBe(200);
    expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: 1, steps: 2 });
  });

  it("says nothing for a run of one step, or from a worker that sends no progress", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    // An older worker's heartbeat: no progress property at all.
    const old = await call("POST", `/internal/jobs/${job.id}/heartbeat`, { json: { workerId: "w1", stage: "solving", log: "x" }, token: TOKEN });
    expect(old.status).toBe(200);
    expect(await old.json()).toEqual({ action: "continue" });
    expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: null, steps: null });
    expect((await jobView(job.id)).progress).toBeNull();
  });

  it("refuses progress of fewer than two steps or a count it cannot hold, and takes a count past its steps as all of them", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    for (const progress of [{ stepsDone: 0, steps: 1 }, { stepsDone: -1, steps: 3 }, { stepsDone: 1 }, { stepsDone: 1, steps: 3, more: 1 }, { stepsDone: 1.5, steps: 3 }, { stepsDone: "1", steps: 3 }, { stepsDone: 1, steps: 10001 }, [1, 3]]) {
      expect((await beatWith(job.id, progress)).status, JSON.stringify(progress)).toBe(400);
    }
    expect((await beatWith(job.id, { stepsDone: 5, steps: 3 })).status).toBe(200);
    expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: 3, steps: 3 });
  });

  it("keeps no steps for a job that is not a solve, whatever its worker says", async () => {
    const id = await simulation();
    await requestMesh(id);
    const job = await claim("mesh");
    expect((await beatWith(job.id, { stepsDone: 1, steps: 3 })).status).toBe(200);
    expect((await jobView(job.id)).progress).toBeNull();
  });

  it("clears the steps when the job is queued again, so the next try starts from none", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect((await beatWith(job.id, { stepsDone: 2, steps: 3 })).status).toBe(200);
    const requeue = await call("POST", `/api/admin/jobs/${job.id}/requeue`, { cookie: alice, json: { reason: "The host is being moved." } });
    expect(requeue.status).toBe(200);
    expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: null, steps: null });
    const again = await claim("solve");
    expect(again.id).toBe(job.id);
    expect((await beatWith(job.id)).status).toBe(200);
    expect((await readRun(run.id)).progress).toMatchObject({ stepsDone: null, steps: null });
  });
});

describe("the admin's cancel and re-queue of a run (M13.2, ADR-127)", () => {
  const adminCall = (jobId: string, action: "cancel" | "requeue") =>
    call("POST", `/api/admin/jobs/${jobId}/${action}`, { cookie: alice, json: { reason: "The user asked by mail." } });

  async function beat(jobId: string): Promise<Response> {
    return call("POST", `/internal/jobs/${jobId}/heartbeat`, { json: { workerId: "w1", stage: "solving" }, token: TOKEN });
  }

  const jobOf = async (runId: string) =>
    (await env.DB.prepare("SELECT job_id FROM runs WHERE id = ?").bind(runId).first<{ job_id: string }>())?.job_id ?? "";

  it("ends a queued run at once, counting nothing, and says the administrator stopped it", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const jobId = await jobOf(run.id);
    const response = await adminCall(jobId, "cancel");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ job: { status: "failed", failureCause: "cancelled_by_admin" } });
    const ended = await readRun(run.id);
    expect(ended).toMatchObject({ status: "failed", progress: null });
    expect(ended.problem).toBe(
      "The run was stopped by the ClearFEA administrator (cancelled_by_admin). This is not a fault in your setup, so no solver time is counted. Run it again; if it fails again, report it.",
    );
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
    const none = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["solve"] }, token: TOKEN });
    expect(none.status).toBe(204);
    // Once ended, there is nothing left to cancel or queue again.
    expect((await adminCall(jobId, "cancel")).status).toBe(409);
    expect((await adminCall(jobId, "requeue")).status).toBe(409);
  });

  it("ends a running run counting nothing, and the worker's next heartbeat tells it to stop", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect((await beat(job.id)).status).toBe(200);
    expect((await adminCall(job.id, "cancel")).status).toBe(200);
    expect(await (await beat(job.id)).json()).toEqual({ action: "cancel" });
    // The worker's report of its stop comes too late and changes nothing.
    const late = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: { workerId: "w1", status: "stopped", metering: { billableMs: 9000 } },
      token: TOKEN,
    });
    expect(late.status).toBe(409);
    const ended = await readRun(run.id);
    expect(ended.status).toBe("failed");
    expect(ended.usage?.counted).toBe(false);
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
    const tries = await env.DB.prepare("SELECT status, failure_cause FROM job_stats WHERE job_id = ?")
      .bind(job.id)
      .all();
    expect(tries.results).toEqual([{ status: "failed", failure_cause: "cancelled_by_admin" }]);
  });

  it("queues a running run again: the run keeps solving and its log says why", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect((await beat(job.id)).status).toBe(200);
    const response = await adminCall(job.id, "requeue");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ job: { status: "queued", attempt: 2, claimedBy: null, queuePosition: 1 } });
    expect((await readRun(run.id)).status).toBe("solving");
    expect((await readLog(run.id, 0)).text).toContain("The administrator stopped try 1 and queued the job again");
    // The old worker no longer holds it; the next claim starts try 2.
    expect((await beat(job.id)).status).toBe(404);
    expect((await claim("solve")).id).toBe(job.id);
    expect((await adminCall(job.id, "requeue")).status).toBe(200);
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "queued", attempt: 3 });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
  });

  it("does not queue again a run its owner is cancelling", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await call("POST", `/api/runs/${run.id}/cancel`, { cookie: alice });
    expect((await adminCall(job.id, "requeue")).status).toBe(409);
    expect((await adminCall(job.id, "cancel")).status).toBe(200);
  });
});

describe("cancelling a run (M8.2)", () => {
  async function cancel(runId: string, cookie = alice): Promise<Response> {
    return call("POST", `/api/runs/${runId}/cancel`, { cookie });
  }

  async function beat(jobId: string): Promise<unknown> {
    const response = await call("POST", `/internal/jobs/${jobId}/heartbeat`, {
      json: { workerId: "w1", stage: "solving" },
      token: TOKEN,
    });
    expect(response.status).toBe(200);
    return response.json();
  }

  it("ends a run still waiting for the worker at once, without a charge", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const response = await cancel(run.id);
    expect(response.status).toBe(200);
    const cancelled = await runOf(response);
    expect(cancelled).toMatchObject({ status: "cancelled", stage: null, progress: null, files: [] });
    expect(cancelled.problem).toContain("before the solver started, so no solver time was counted");
    expect(cancelled.usage).toEqual({ seconds: 0, counted: false });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
    // The worker never gets it, and the next run may start.
    const none = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["solve"] }, token: TOKEN });
    expect(none.status).toBe(204);
    expect((await startRun(id)).status).toBe(201);
  });

  it("asks the worker to stop, then counts the time it reports", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect(await beat(job.id)).toEqual({ action: "continue" });
    const asked = await runOf(await cancel(run.id));
    expect(asked).toMatchObject({ status: "solving", progress: { cancelling: true } });
    // Asking twice changes nothing.
    expect((await runOf(await cancel(run.id))).progress?.cancelling).toBe(true);
    expect(await beat(job.id)).toEqual({ action: "cancel" });
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, { status: "stopped", metering: { billableMs: 12_300 } });
    const ended = await readRun(run.id);
    expect(ended).toMatchObject({ status: "cancelled", progress: null, files: ["deck.inp", "solver.log"] });
    expect(ended.problem).toBe("You cancelled the run after 13 s. The time it used counts as solver time used. Run it again for results.");
    expect(ended.usage).toEqual({ seconds: 13, counted: true });
    expect((await charges(aliceId)).map((e) => [e.reason, e.seconds])).toEqual([
      ["mesh", 3],
      ["solve", 13],
    ]);
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "cancelled", failureCategory: null });
    // A cancelled run has no results, and its deck and log can be read.
    expect((await call("GET", `/api/runs/${run.id}/fields`, { cookie: alice })).status).toBe(409);
    expect((await call("GET", `/api/runs/${run.id}/files/solver.log`, { cookie: alice })).status).toBe(200);
  });

  it("keeps the result of a job that finished before it saw the cancel", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await cancel(run.id);
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect(await readRun(run.id)).toMatchObject({ status: "succeeded", usage: { counted: true } });
  });

  it("refuses a stop nobody asked for", async () => {
    const id = await meshed();
    await startRun(id);
    const job = await claim("solve");
    const done = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: { workerId: "w1", status: "stopped", metering: { billableMs: 1000 } },
      token: TOKEN,
    });
    expect(done.status).toBe(409);
    expect((await getJob(env.DB, aliceId, job.id))?.status).toBe("claimed");
  });

  it("refuses a finished run and answers another user's like a missing one", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    expect((await cancel(run.id, bob)).status).toBe(404);
    expect((await readRun(run.id)).status).toBe("solving");
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const late = await cancel(run.id);
    expect(late.status).toBe(409);
    expect((await late.json<{ error: string }>()).error).toContain("already finished");
  });
});

describe("the stop limit (M8.3)", () => {
  async function beat(jobId: string): Promise<unknown> {
    const response = await call("POST", `/internal/jobs/${jobId}/heartbeat`, {
      json: { workerId: "w1", stage: "solving" },
      token: TOKEN,
    });
    expect(response.status).toBe(200);
    return response.json();
  }

  /** As if the worker had taken the job the given number of seconds ago. */
  async function claimedAgo(jobId: string, seconds: number): Promise<void> {
    await env.DB.prepare(
      `UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${seconds} seconds') WHERE id = ?`,
    )
      .bind(jobId)
      .run();
  }

  it("is three times the estimated time by default, and never under a minute (M24.34)", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const seconds = run.estimate?.seconds ?? Number.NaN;
    expect(run.stopLimit).toEqual({ multiplier: 3, seconds: Math.max(60, Math.ceil(3 * seconds)) });
  });

  it("takes the multiplier the owner sets, within its range", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id, alice, { stopMultiplier: 12.5 }));
    const seconds = run.estimate?.seconds ?? Number.NaN;
    // Capped by the quick lane's stop time, 120 s (M23.2a, ADR-368).
    expect(run.stopLimit).toEqual({ multiplier: 12.5, seconds: Math.min(120, Math.max(60, Math.ceil(12.5 * seconds))) });
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    for (const stopMultiplier of [0.2, 21, "3"]) {
      expect((await startRun(id, alice, { stopMultiplier })).status).toBe(400);
    }
  });

  it("stops a run at its limit and charges the time it used", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id, alice, { stopMultiplier: 0.5 }));
    expect(run.stopLimit?.seconds).toBe(60);
    const job = await claim("solve");
    await claimedAgo(job.id, 55);
    expect(await beat(job.id)).toEqual({ action: "continue" });
    await claimedAgo(job.id, 61);
    expect(await beat(job.id)).toEqual({ action: "stop" });
    // The run reads as solving until the worker has stopped, and an owner's cancel then changes nothing.
    expect((await readRun(run.id)).status).toBe("solving");
    await call("POST", `/api/runs/${run.id}/cancel`, { cookie: alice });
    expect(await beat(job.id)).toEqual({ action: "stop" });
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, { status: "stopped", metering: { billableMs: 64_200 } });
    const ended = await readRun(run.id);
    expect(ended).toMatchObject({ status: "stopped", progress: null, files: ["deck.inp", "solver.log"] });
    expect(ended.problem).toBe(
      "The run reached its stop limit of 60 s (the shortest a run may have) and was stopped after 65 s. " +
        "The time it used counts as solver time used. If it needs longer, raise the stop limit and run it again; " +
        "a coarser mesh or a faster solver also shortens it.",
    );
    expect(ended.usage).toEqual({ seconds: 65, counted: true });
    expect((await charges(aliceId)).map((e) => [e.reason, e.seconds])).toEqual([
      ["mesh", 3],
      ["solve", 65],
    ]);
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "stopped_at_limit", failureCategory: null });
    const usage = validateUsageResponse(await (await call("GET", "/api/usage/jobs", { cookie: alice })).json());
    if (!usage.ok) throw new Error(usage.errors.join(" "));
    expect(usage.value.usage.jobs.find((j) => j.run?.id === run.id)).toMatchObject({ status: "stopped_at_limit", seconds: 65 });
  });

  it("leaves a run its owner cancelled first as cancelled", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id, alice, { stopMultiplier: 0.5 }));
    const job = await claim("solve");
    await call("POST", `/api/runs/${run.id}/cancel`, { cookie: alice });
    await claimedAgo(job.id, 60);
    expect(await beat(job.id)).toEqual({ action: "cancel" });
  });
});

describe("a finished solve job", () => {
  it("stores the result summary and the run's files", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const done = await readRun(run.id);
    expect(done).toMatchObject({ status: "succeeded", stage: null, problem: null, result: SOLVED });
    expect(done.finishedAt).not.toBeNull();
    for (const name of RUN_FILES) {
      const stored = await env.FILES.get(`owners/${aliceId}/runs/${run.id}/${name}`);
      expect(await stored?.text()).toBe(`${name} content`);
    }
    const list = await call("GET", `/api/simulations/${id}/runs`, { cookie: alice });
    const runs = validateRunListResponse(await list.json());
    if (!runs.ok) throw new Error(runs.errors.join(" "));
    expect(runs.value.runs.map((r) => r.id)).toEqual([run.id]);
    // A finished run lets the next one start, numbered after it (M15.3).
    const next = await runOf(await startRun(id));
    expect([run.number, next.number]).toEqual([1, 2]);
    const both = validateRunListResponse(await (await call("GET", `/api/simulations/${id}/runs`, { cookie: alice })).json());
    expect(both.ok && both.value.runs.map((r) => r.number)).toEqual([2, 1]);
  });

  it("streams a large upload to storage byte for byte (M9.1)", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    // Larger than one chunk of the request stream, and not text.
    const bytes = new Uint8Array(1024 * 1024 + 17);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 2654435761) >>> 24;
    const put = await call("PUT", transferPath(job, "results.frd", "upload"), { raw: bytes, token: TOKEN });
    expect(put.status).toBe(200);
    const stored = await env.FILES.get(`owners/${aliceId}/runs/${run.id}/results.frd`);
    const back = new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0));
    expect(back.length).toBe(bytes.length);
    expect(back.every((b, i) => b === bytes[i])).toBe(true);
  });

  it("serves the viewer's result files once the run has succeeded", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    for (const file of ["surface", "fields"]) {
      const early = await call("GET", `/api/runs/${run.id}/${file}`, { cookie: alice });
      expect(early.status).toBe(409);
      expect(((await early.json()) as { error: string }).error).toContain("still solving");
    }
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    for (const [file, name] of [
      ["surface", "surface.bin"],
      ["fields", "fields.bin"],
    ]) {
      const response = await call("GET", `/api/runs/${run.id}/${file}`, { cookie: alice });
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
      expect(new TextDecoder().decode(await response.arrayBuffer())).toBe(`${name} content`);
      // Another user's run answers like a missing one.
      expect((await call("GET", `/api/runs/${run.id}/${file}`, { cookie: bob })).status).toBe(404);
    }
  });

  it("serves the run's mesh and its values at every node, whole or one field at a time", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    for (const file of ["mesh", "nodes"]) {
      const early = await call("GET", `/api/runs/${run.id}/${file}`, { cookie: alice });
      expect(early.status).toBe(409);
    }
    // A result-fields file of two nodes: displacement (3 components), then von Mises.
    const nodes = new ArrayBuffer(16 + 2 * 36 + 4 * (2 * 3 + 2));
    const view = new DataView(nodes);
    const bytes = new Uint8Array(nodes);
    bytes.set(new TextEncoder().encode("CFRF"), 0);
    view.setUint32(4, 1, true);
    view.setUint32(8, 2, true);
    view.setUint32(12, 2, true);
    for (const [k, name, kind, components] of [
      [0, "displacement", "length", 3],
      [1, "vonMises", "pressure", 1],
    ] as const) {
      bytes.set(new TextEncoder().encode(name), 16 + k * 36);
      bytes.set(new TextEncoder().encode(kind), 16 + k * 36 + 16);
      view.setUint32(16 + k * 36 + 32, components, true);
    }
    new Float32Array(nodes, 88, 8).set([1, 2, 3, 4, 5, 6, 7.5, 8.5]);
    await upload(
      job,
      RUN_FILES.filter((name) => name !== "nodes.bin"),
    );
    const put = await call("PUT", transferPath(job, "nodes.bin", "upload"), { raw: nodes, token: TOKEN });
    expect(put.status).toBe(200);
    await complete(job.id, { status: "succeeded", result: SOLVED });

    const mesh = await call("GET", `/api/runs/${run.id}/mesh`, { cookie: alice });
    expect(mesh.status).toBe(200);
    expect(new TextDecoder().decode(await mesh.arrayBuffer())).toBe("mesh.bin content");
    const whole = await call("GET", `/api/runs/${run.id}/nodes`, { cookie: alice });
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);

    const one = await call("GET", `/api/runs/${run.id}/nodes?field=vonMises`, { cookie: alice });
    expect(one.status).toBe(200);
    expect(one.headers.get("Content-Length")).toBe(String(16 + 36 + 8));
    const got = await one.arrayBuffer();
    const head = new DataView(got);
    expect([head.getUint32(8, true), head.getUint32(12, true)]).toEqual([2, 1]);
    expect(new Uint8Array(got, 16, 36)).toEqual(bytes.subarray(16 + 36, 16 + 72));
    expect([...new Float32Array(got.slice(52))]).toEqual([7.5, 8.5]);

    const unknown = await call("GET", `/api/runs/${run.id}/nodes?field=temperature`, { cookie: alice });
    expect(unknown.status).toBe(404);
    for (const file of ["mesh", "nodes", "nodes?field=vonMises"]) {
      expect((await call("GET", `/api/runs/${run.id}/${file}`, { cookie: bob })).status).toBe(404);
    }
  });

  it("says to run again when a run was solved before node values were kept", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    // Runs from before M3.4 recorded no nodes.bin.
    await env.DB.prepare("UPDATE runs SET files = ? WHERE id = ?")
      .bind(JSON.stringify(RUN_FILES.filter((name) => name !== "nodes.bin")), run.id)
      .run();
    const response = await call("GET", `/api/runs/${run.id}/nodes?field=vonMises`, { cookie: alice });
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: string }).error).toContain("Run the simulation again");
  });

  it("has no result files for a failed run", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await complete(job.id, {
      status: "failed",
      failureCategory: "user_fault",
      failureCause: "setup_invalid",
      failureMessage: "Add a support.",
    });
    const response = await call("GET", `/api/runs/${run.id}/surface`, { cookie: alice });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toContain("failed");
  });

  it("shows the worker's message when the setup could not be solved", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await complete(job.id, {
      status: "failed",
      failureCategory: "user_fault",
      failureCause: "setup_invalid",
      failureMessage: "Body 1 has no material. Assign a material to it.",
    });
    expect(await readRun(run.id)).toMatchObject({
      status: "failed",
      problem: "Body 1 has no material. Assign a material to it.",
      failure: { category: "user_fault", cause: "setup_invalid" },
      result: null,
    });
  });

  it("turns a success without all its files into a platform fault", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ failureCause: "outputs_missing" });
    expect((await readRun(run.id)).problem).toContain("fault in ClearFEA, not in your setup (outputs_missing)");
  });

  it("refuses a result that is not a solve result", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, nodes: "many" } });
    expect((await readRun(run.id)).problem).toContain("invalid_result");
  });
});

describe("a run of load cases (M21.4, ADR-317)", () => {
  /** Alice's meshed simulation with two load cases of a pressure each and a combination of them. */
  async function withLoadCases(): Promise<string> {
    const id = await meshed();
    const view = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!view.ok) throw new Error(view.errors.join(" "));
    const spec = view.value.simulation.spec;
    const [pressure] = spec.loads;
    if (pressure?.type !== "pressure") throw new Error("The fixture's first load is not a pressure.");
    const edited: SimulationSpec = {
      ...spec,
      loads: [pressure, { ...pressure, id: "pressure-2", name: "Pressure 2", faces: [2] }],
      loadCases: [
        { id: "lc-1", name: "Pressure", loads: [pressure.id] },
        { id: "lc-2", name: "Pressure on face 2", loads: ["pressure-2"] },
      ],
      combinations: [
        {
          id: "co-1",
          name: "Ultimate",
          terms: [
            { loadCase: "lc-1", factor: 1.35 },
            { loadCase: "lc-2", factor: 1.5 },
          ],
        },
      ],
    };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { json: edited, cookie: alice })).status).toBe(200);
    return id;
  }

  const SETS: SolveResult["resultSets"] = [
    { set: 1, kind: "loadCase", id: "lc-1", name: "Pressure", result: SOLVED },
    { set: 2, kind: "loadCase", id: "lc-2", name: "Pressure on face 2", result: SOLVED },
    { set: 3, kind: "combination", id: "co-1", name: "Ultimate", result: SOLVED },
  ];
  const SET_FILES = ["fields-2.bin", "nodes-2.bin", "fields-3.bin", "nodes-3.bin"];

  it("is estimated as one static step per load case, in somewhat more than one step's memory", async () => {
    const id = await withLoadCases();
    const response = await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice });
    const body = validateEstimateResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    // A run of load cases takes the memory law whole, without the shape term (ADR-384: V-55's
    // three cases needed more than one case on the same kind of mesh), times what several steps add
    // (M23.3d, ADR-387).
    const one = estimateMesh(7108, 2);
    const two = estimateMesh(7108, 2, "pastix", { analysis: "linear_static", loadCases: 2 });
    expect(body.value.estimate).toMatchObject({ loadCases: 2, seconds: two.seconds, memoryBytes: two.memoryBytes });
    expect(two.memoryBytes).toBeGreaterThan(one.memoryBytes);
    // The slot's floor once, the part that grows with the mesh twice (ADR-379).
    expect(two.seconds).toBeGreaterThan(one.seconds);
    expect(two.seconds).toBeLessThan(2 * one.seconds);
    const run = await runOf(await startRun(id));
    expect(run.estimate).toMatchObject({ loadCases: 2, seconds: two.seconds });
  });

  it("gives the worker a slot for each later result set's viewer files, and needs them all", async () => {
    const id = await withLoadCases();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    const uploads = job.transfers.filter((t) => t.direction === "upload").map((t) => t.name);
    expect(uploads.slice(-SET_FILES.length)).toEqual(SET_FILES);
    await upload(job, [...RUN_FILES, "fields-2.bin", "nodes-2.bin"]);
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, resultSets: SETS } });
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ failureCause: "outputs_missing" });
    expect((await readRun(run.id)).status).toBe("failed");
  });

  it("refuses a result whose sets are not the setup's load cases and combinations, in order", async () => {
    const id = await withLoadCases();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, [...RUN_FILES, ...SET_FILES]);
    const swapped = [SETS[1], SETS[0], SETS[2]].map((s, k) => ({ ...s, set: k + 1 }));
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, resultSets: swapped } });
    expect((await readRun(run.id)).problem).toContain("invalid_result");
    // A run of a setup without load cases has no result sets.
    const plain = await meshed();
    const second = await runOf(await startRun(plain));
    const other = await claim("solve");
    await upload(other, RUN_FILES);
    await complete(other.id, { status: "succeeded", result: { ...SOLVED, resultSets: SETS } });
    expect((await readRun(second.id)).problem).toContain("invalid_result");
  });

  it("serves each result set's viewer files by ?set=, the first set's as the run's own", async () => {
    const id = await withLoadCases();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, [...RUN_FILES, ...SET_FILES]);
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, resultSets: SETS } });
    const done = await readRun(run.id);
    expect(done.status).toBe("succeeded");
    expect(done.result?.resultSets?.map((s) => s.name)).toEqual(["Pressure", "Pressure on face 2", "Ultimate"]);
    for (const [query, name] of [
      ["", "fields.bin"],
      ["?set=1", "fields.bin"],
      ["?set=2", "fields-2.bin"],
      ["?set=3", "fields-3.bin"],
    ]) {
      const response = await call("GET", `/api/runs/${run.id}/fields${query}`, { cookie: alice });
      expect(response.status).toBe(200);
      expect(new TextDecoder().decode(await response.arrayBuffer())).toBe(`${name} content`);
    }
    const nodes = await call("GET", `/api/runs/${run.id}/nodes?set=3`, { cookie: alice });
    expect(new TextDecoder().decode(await nodes.arrayBuffer())).toBe("nodes-3.bin content");
    for (const set of ["4", "0", "2x", "../fields"]) {
      for (const file of ["fields", "nodes"]) {
        const response = await call("GET", `/api/runs/${run.id}/${file}?set=${encodeURIComponent(set)}`, { cookie: alice });
        expect(response.status).toBe(404);
        expect(((await response.json()) as { error: string }).error).toBe(`This run has no result set ${set}.`);
      }
    }
    expect((await call("GET", `/api/runs/${run.id}/fields?set=2`, { cookie: bob })).status).toBe(404);
  });
});

describe("a worker that stops checking in (M8.4)", () => {
  /** Moves the solve job's last heartbeat back by this many seconds, and its claim 30 s before that. */
  async function silentFor(jobId: string, seconds: number): Promise<void> {
    // One clock reading, so claim and heartbeat lie exactly 30 s apart (billing rounds up).
    const now = Date.now();
    const at = (s: number) => new Date(now - s * 1000).toISOString();
    await env.DB.prepare("UPDATE jobs SET claimed_at = ?, heartbeat_at = ? WHERE id = ?")
      .bind(at(seconds + 30), at(seconds), jobId)
      .run();
  }

  /** Makes the job's current try its last (M12.2, ADR-108), so a lost worker fails it. */
  async function lastTry(jobId: string): Promise<void> {
    await env.DB.prepare("UPDATE jobs SET attempt = ? WHERE id = ?").bind(MAX_ATTEMPTS, jobId).run();
  }

  /** Another worker asking for work, which since M11.3 fails only its own lost jobs. */
  async function otherWorkerClaims(): Promise<void> {
    const response = await call("POST", "/internal/jobs/claim", {
      json: { workerId: "w2", jobTypes: ["noop"] },
      token: TOKEN,
    });
    expect(response.status).toBe(204);
  }

  async function solving(): Promise<{ run: RunView; job: ClaimResponse["job"] }> {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await heartbeat(job.id);
    return { run, job };
  }

  it("queues the run's job again after the timeout, counting nothing, and the next try solves it (M12.2)", async () => {
    const { run, job } = await solving();
    await silentFor(job.id, 121);
    // Only the per-minute cron looks for silent workers (M11.3, ADR-112), not another worker's claim.
    await otherWorkerClaims();
    expect(await sweepLostJobs(env, OPEN)).toBe(1);
    expect(await readRun(run.id)).toMatchObject({ status: "solving", stage: "queued", problem: null, failure: null });
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "queued", attempt: 2, claimedBy: null });
    expect((await readLog(run.id, 0)).text).toContain(
      "[ClearFEA] Try 1 of 3 stopped because the machine working on it stopped responding (worker_lost), " +
        "a fault in ClearFEA, not in your setup. No solver time is counted for it, and the job is queued again.",
    );
    // The worker that went silent is told to give up, and its late result is refused.
    const beat = await call("POST", `/internal/jobs/${job.id}/heartbeat`, { json: { workerId: "w1" }, token: TOKEN });
    expect(beat.status).toBe(404);
    const again = await claim("solve");
    expect(again.id).toBe(job.id);
    await upload(again, RUN_FILES);
    await complete(again.id, { status: "succeeded", result: SOLVED });
    expect(await readRun(run.id)).toMatchObject({ status: "succeeded", usage: { seconds: 3, counted: true } });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh", "solve"]);
  });

  it("fails the run as a fault in ClearFEA on its last try, counting nothing", async () => {
    const { run, job } = await solving();
    await lastTry(job.id);
    await silentFor(job.id, 121);
    await otherWorkerClaims();
    expect((await readRun(run.id)).status).toBe("solving");
    expect(await sweepLostJobs(env, OPEN)).toBe(1);
    const failed = await readRun(run.id);
    expect(failed).toMatchObject({
      status: "failed",
      failure: { category: "platform_fault", cause: "worker_lost" },
      // 30 s from the claim to the last heartbeat is recorded; nothing is counted.
      usage: { seconds: 30, counted: false },
      progress: null,
    });
    expect(failed.problem).toBe(
      "The run stopped because the machine working on it stopped responding (no check-in for 120 s). " +
        "This is a fault in ClearFEA, not in your setup, so no solver time is counted. It stopped this way on all 3 tries. " +
        "Run it again; if it fails again, report it.",
    );
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
  });

  it("fails a run that was asked to stop rather than queue it again", async () => {
    const { run, job } = await solving();
    expect((await call("POST", `/api/runs/${run.id}/cancel`, { cookie: alice })).status).toBe(200);
    await silentFor(job.id, 121);
    expect(await sweepLostJobs(env, OPEN)).toBe(1);
    expect((await readRun(run.id)).failure).toEqual({ category: "platform_fault", cause: "worker_lost" });
  });

  it("leaves a run whose worker checked in within the timeout", async () => {
    const { run, job } = await solving();
    await silentFor(job.id, 100);
    expect(await sweepLostJobs(env, OPEN)).toBe(0);
    expect((await readRun(run.id)).status).toBe("solving");
  });

  it("queues a job again at once when its own worker asks for another, as after a restart", async () => {
    const { run, job } = await solving();
    const response = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["noop"] }, token: TOKEN });
    expect(response.status).toBe(204);
    expect((await readRun(run.id)).status).toBe("solving");
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "queued", attempt: 2 });
  });

  it("fails a job at once on its last try when its own worker asks for another", async () => {
    const { run, job } = await solving();
    await lastTry(job.id);
    const response = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["noop"] }, token: TOKEN });
    expect(response.status).toBe(204);
    expect((await readRun(run.id)).failure).toEqual({ category: "platform_fault", cause: "worker_lost" });
  });

  it("tells a worker that comes back to give up, and refuses its late result", async () => {
    const { run, job } = await solving();
    await lastTry(job.id);
    await silentFor(job.id, 121);
    await sweepLostJobs(env, OPEN);
    const beat = await call("POST", `/internal/jobs/${job.id}/heartbeat`, { json: { workerId: "w1" }, token: TOKEN });
    expect(await beat.json()).toEqual({ action: "cancel" });
    const late = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: { workerId: "w1", metering: { billableMs: 200_000 }, status: "succeeded", result: SOLVED },
      token: TOKEN,
    });
    expect(late.status).toBe(409);
    expect(await readRun(run.id)).toMatchObject({ status: "failed", result: null, usage: { counted: false } });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
  });

  it("queues a lost mesh job again, and fails it on its last try and says so on the mesh", async () => {
    const id = await simulation();
    await requestMesh(id);
    const job = await claim("mesh");
    await silentFor(job.id, 121);
    expect(await sweepLostJobs(env, OPEN)).toBe(1);
    const status = () =>
      env.DB.prepare("SELECT status, problem FROM meshes WHERE job_id = ?")
        .bind(job.id)
        .first<{ status: string; problem: string }>();
    expect((await status())?.status).toBe("meshing");
    const again = await claim("mesh");
    await lastTry(again.id);
    await silentFor(again.id, 121);
    expect(await sweepLostJobs(env, OPEN)).toBe(1);
    const mesh = await status();
    expect(mesh?.status).toBe("failed");
    expect(mesh?.problem).toContain("Meshing stopped because the machine working on it stopped responding");
    expect(await charges(aliceId)).toEqual([]);
  });
});

describe("a job container that ends without reporting (M12.2, ADR-108)", () => {
  async function solving(): Promise<{ run: RunView; job: ClaimResponse["job"] }> {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await heartbeat(job.id, "PaStiX: factorising\n");
    return { run, job };
  }

  /** The compute manager reporting the container's end, as `w1`, the lane's worker id. */
  async function managerReports(jobId: string, cause: string, metering: Record<string, number> = { billableMs: 60_000 }) {
    return call("POST", `/internal/jobs/${jobId}/complete`, {
      json: { workerId: "w1", status: "failed", failureCategory: "platform_fault", failureCause: cause, metering },
      token: TOKEN,
    });
  }

  it("queues the job again twice, counting nothing, then fails it with what happened", async () => {
    const { run, job } = await solving();
    for (const attempt of [2, 3]) {
      const response = await managerReports(job.id, "container_exited");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ job: { id: job.id, type: "solve", targetId: run.id, status: "queued" } });
      expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "queued", attempt, billableMs: null });
      expect((await readRun(run.id)).status).toBe("solving");
      expect((await claim("solve")).id).toBe(job.id);
    }
    expect((await managerReports(job.id, "container_exited")).status).toBe(200);
    const failed = await readRun(run.id);
    expect(failed).toMatchObject({
      status: "failed",
      failure: { category: "platform_fault", cause: "container_exited" },
      usage: { seconds: 60, counted: false },
    });
    expect(failed.problem).toBe(
      "The run stopped because the machine working on it stopped unexpectedly (container_exited). " +
        "This is a fault in ClearFEA, not in your setup, so no solver time is counted. It stopped this way on all 3 tries. " +
        "Run it again; if it fails again, report it.",
    );
    const log = (await readLog(run.id, 0)).text;
    expect(log).toContain("PaStiX: factorising");
    expect(log).toContain("Try 1 of 3 stopped because the machine working on it stopped unexpectedly (container_exited)");
    expect(log).toContain("Try 2 of 3 stopped");
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
  });

  it("queues a job whose container did not start again", async () => {
    const { job } = await solving();
    expect((await managerReports(job.id, "container_start_failed")).status).toBe(200);
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "queued", attempt: 2 });
  });

  it("does not retry running out of memory, and records the peak memory", async () => {
    const { run, job } = await solving();
    expect((await managerReports(job.id, "out_of_memory", { billableMs: 60_000, peakMemoryBytes: 17 * 2 ** 30 })).status).toBe(200);
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({ status: "failed", attempt: 1, peakMemoryBytes: 17 * 2 ** 30 });
    const failed = await readRun(run.id);
    expect(failed.failure?.cause).toBe("out_of_memory");
    expect(failed.problem).toContain("It used 17 GiB at its peak.");
  });

  it("does not retry a fault the worker reported, or the 13-hour limit", async () => {
    for (const cause of ["solver_error", "job_timeout"]) {
      const { run, job } = await solving();
      expect((await managerReports(job.id, cause)).status).toBe(200);
      expect((await readRun(run.id)).failure).toEqual({ category: "platform_fault", cause });
    }
  });

  it("does not retry a run that was asked to stop", async () => {
    const { run, job } = await solving();
    expect((await call("POST", `/api/runs/${run.id}/cancel`, { cookie: alice })).status).toBe(200);
    expect((await managerReports(job.id, "container_exited")).status).toBe(200);
    expect((await readRun(run.id)).failure).toEqual({ category: "platform_fault", cause: "container_exited" });
  });
});

describe("the solver a PaStiX run falls back to (M12.2, ADR-108)", () => {
  it("is SPOOLES for a PaStiX run, frozen in the job, and the run says which solver solved it", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect(job.params).toMatchObject({ fallbackSolver: "spooles" });
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, solver: "spooles" } });
    expect((await readRun(run.id)).result?.solver).toBe("spooles");
  });
});

describe("the solver of a run (ADR-063)", () => {
  it("is frozen with the run, PaStiX when the spec names none", async () => {
    const id = await meshed();
    const started = await runOf(await startRun(id));
    expect(started.spec.solver).toBe("pastix");
    expect(started.estimate?.solver).toBe("pastix");
  });

  it("is SPOOLES for a modal setup that names none, named in the run's frozen setup and in its estimate (M22.28)", async () => {
    const id = await meshed();
    const stored = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!stored.ok) throw new Error(stored.errors.join(" "));
    const { solver: _, ...spec } = stored.value.simulation.spec;
    const density = { value: 7850, unit: "kg/m³" };
    const modal = { ...spec, analysis: "modal", modes: 6, loads: [], materials: spec.materials.map((m) => ({ ...m, density })) };
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: modal });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { simulation: { spec: object } }).simulation.spec).not.toHaveProperty("solver");

    const estimate = async (query = "") => (await (await call("GET", `/api/simulations/${id}/estimate${query}`, { cookie: alice })).json()) as EstimateResponse;
    expect((await estimate()).estimate).toMatchObject({ solver: "spooles", analysis: "modal", modes: 6 });
    // Asked for another analysis, as the panel does before the change is stored, it is that one's own.
    expect((await estimate("?analysis=linear_static")).estimate.solver).toBe("pastix");

    const response = await startRun(id);
    expect(response.status).toBe(201);
    const run = await runOf(response);
    expect(run.spec.solver).toBe("spooles");
    expect(run.estimate?.solver).toBe("spooles");
    const job = await claim("solve");
    expect((job.params as { spec: { solver: string } }).spec.solver).toBe("spooles");

    // Named by the setup, PaStiX is refused for it as before.
    await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: { ...modal, solver: "pastix" } });
    const refused = await startRun(id);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain("PaStiX is not used for modal analysis");
  });

  /** Runs `test` on a server whose lanes hold any run: a slot of 256 GiB and an hour, so only the solver's own ceiling refuses. */
  const onLargeServer = async (test: () => Promise<void>) => {
    const slots = [{ slotClass: "standard", count: 1, cpus: 2, memoryBytes: 256 * 2 ** 30, threads: 2 }];
    expect((await call("POST", "/internal/hosts/check-in", { json: { host: "large", slots }, token: TOKEN })).status).toBe(200);
    const admit = (seconds: number) => env.DB.prepare("UPDATE settings SET value = ? WHERE name = 'lane_standard_admit_seconds'").bind(seconds).run();
    await admit(3600);
    try {
      await test();
    } finally {
      await admit(300);
      await env.DB.prepare("DELETE FROM hosts").run();
    }
  };

  it("refuses a model of more degrees of freedom than the solver takes, whatever the machine holds (M24.34, ADR-398)", () => onLargeServer(async () => {
    const id = await meshed();
    const nodes = estimatorTable.analyses.linear_static.pastix.fittedNodes[1] + 1;
    await env.DB.prepare("UPDATE meshes SET node_count = ?").bind(nodes).run();
    const response = await startRun(id);
    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: string };
    expect(error).toBe(solverLimitProblem("pastix", { order: 2, elements: 4000, nodes }));
    expect(error).toContain(`The model has ${(3 * nodes).toLocaleString("en-US")} degrees of freedom (${nodes.toLocaleString("en-US")} nodes, 3 each).`);
  }));

  it("gives the size this server's lane takes where a model is over the lane and over the solver's ceiling (M24.34, ADR-398)", async () => {
    const id = await meshed();
    const nodes = estimatorTable.analyses.linear_static.pastix.fittedNodes[1] + 1;
    await env.DB.prepare("UPDATE meshes SET node_count = ?, element_count = ?").bind(nodes, Math.round(nodes / 1.42)).run();
    const response = await startRun(id);
    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: string };
    expect(error).toContain("more than the 14.4 GiB a run may use of the largest solver slot of this server");
    expect(error).toContain("A model like this one may have about 650,000 degrees of freedom in the standard lane");
  });

  it("judges no run by its element count (M24.34, ADR-398)", async () => {
    const id = await meshed();
    // As many elements as a mesh may have, on the nodes of a small one: the size of a small model.
    await env.DB.prepare("UPDATE meshes SET element_count = 2000000").run();
    expect((await startRun(id)).status).toBe(201);
  });

  it("takes a steady-state thermal model of nodes it refuses in a structural one, one unknown each to three (M24.34, ADR-398)", async () => {
    // Twice the elements a structural run was limited to before, on the nodes a solid block has for them.
    const larger = () => env.DB.prepare("UPDATE meshes SET element_count = 296000, node_count = 420000").run();
    const structural = await meshed();
    await larger();
    const refused = await startRun(structural);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain("it has 1,260,000, in 296,000.");

    const thermal = await simulation();
    const view = validateSimulationResponse(await (await call("GET", `/api/simulations/${thermal}`, { cookie: alice })).json());
    if (!view.ok) throw new Error(view.errors.join(" "));
    const spec: SimulationSpec = {
      ...view.value.simulation.spec,
      analysis: "steady_thermal",
      supports: [],
      loads: [
        { id: "t-1", type: "fixed_temperature", name: "Hot", faces: [1], temperature: { value: 100, unit: "°C" } },
        { id: "t-2", type: "fixed_temperature", name: "Cold", faces: [2], temperature: { value: 20, unit: "°C" } },
      ],
      materials: view.value.simulation.spec.materials.map((m) => ({ ...m, thermalConductivity: { value: 50, unit: "W/(m·K)" } })),
    };
    expect((await call("PUT", `/api/simulations/${thermal}/spec`, { json: spec, cookie: alice })).status).toBe(200);
    await requestMesh(thermal);
    await runMesh();
    await larger();
    const taken = await startRun(thermal);
    expect(taken.status, await taken.clone().text()).toBe(201);
  });

  // M20.50 (ADR-292): the 40 mm shaft swept at 2 mm, whose 57,600 hexahedra are few but whose
  // 241,993 nodes ran PaStiX out of memory.
  const SWEPT_SHAFT: MeshResult = {
    ...RESULT,
    nodes: 241_993,
    elements: 57_600,
    quality: { ...RESULT.quality, bodies: [{ tag: 1, element: "C3D20", elements: 57_600, nodes: 241_993 }] },
  };

  it("refuses a mesh of hexahedra whose nodes need more memory than the solver takes (M20.50)", () => onLargeServer(async () => {
    const id = await simulation();
    await requestMesh(id);
    await runMesh(SWEPT_SHAFT);
    const counts = meshCounts({ order: 2, elementCount: 57_600, nodeCount: 241_993, quality: SWEPT_SHAFT.quality });
    const response = await startRun(id);
    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: string };
    expect(error).toBe(solverLimitProblem("pastix", counts));
    expect(error).toContain("The model has 725,979 degrees of freedom (241,993 nodes, 3 each).");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM runs").first<{ n: number }>())?.n).toBe(0);
  }));

  it("estimates a mesh with hexahedra by its hexahedral nodes' weight (M20.50)", async () => {
    const id = await simulation();
    await requestMesh(id);
    const small: MeshResult = {
      ...RESULT,
      quality: {
        ...RESULT.quality,
        bodies: [
          { tag: 1, element: "C3D20", elements: 500, nodes: 3000 },
          { tag: 2, element: "C3D10", elements: 3500, nodes: 4108 },
        ],
      },
    };
    await runMesh(small);
    const response = await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice });
    const body = validateEstimateResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    const fitted = estimateMesh({ nodes: 7108, hexahedralNodes: 3000 }, 2);
    expect(body.value.estimate).toMatchObject({ nodes: 7108, memoryBytes: fitted.memoryBytes, seconds: fitted.seconds });
    expect(fitted.memoryBytes).toBeGreaterThan(estimateMesh(7108, 2).memoryBytes);
  });
});

describe("the run record", () => {
  it("holds the frozen spec, the mesh and the versions that produced the run", async () => {
    const id = await meshed();
    const started = await runOf(await startRun(id));
    expect(started.spec).toMatchObject({ mesh: { size: fixture.mesh.size } });
    expect(started.mesh).toEqual({ size: fixture.mesh.size, order: 2, nodeCount: 7108, elementCount: 4000 });
    // The mesh's versions are known from the start, the solver's once the job has ended.
    expect(started.software).toEqual({ clearfea: null, deckFormat: null, calculix: null, gmsh: "4.15.2", occt: "7.8.1" });
    expect(started.files).toEqual([]);

    const job = await claim("solve", { ...WORKER, gmsh: "9.9.9" });
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const done = await readRun(started.id);
    // Gmsh is the mesh's version, not the solving worker's.
    expect(done.software).toEqual({
      clearfea: "0.0.0+d9d394b",
      deckFormat: 1,
      calculix: "2.21",
      gmsh: "4.15.2",
      occt: "7.8.1",
    });
    expect(done.files).toEqual(RUN_FILES);
    expect(done.spec).toEqual(started.spec);
  });

  it("leaves the solver's versions unknown when the worker sent none", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve", null);
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect((await readRun(run.id)).software).toMatchObject({ clearfea: null, deckFormat: null, calculix: null });
  });

  it("refuses versions that do not match the schema", async () => {
    const response = await call("POST", "/internal/jobs/claim", {
      json: { workerId: "w1", jobTypes: ["solve"], software: { ...WORKER, deckFormat: "one" } },
      token: TOKEN,
    });
    expect(response.status).toBe(400);
  });
});

describe("a run's solver input and log", () => {
  async function file(runId: string, name: string, query = "", cookie = alice): Promise<Response> {
    return call("GET", `/api/runs/${runId}/files/${name}${query}`, { cookie });
  }

  it("are shown as plain text and downloaded as files once the run has finished", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    const early = await file(run.id, "deck.inp");
    expect(early.status).toBe(409);
    expect(((await early.json()) as { error: string }).error).toContain("still solving");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    for (const name of ["deck.inp", "solver.log"]) {
      const shown = await file(run.id, name);
      expect(shown.status).toBe(200);
      expect(shown.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
      expect(shown.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(shown.headers.get("Content-Disposition")).toBe(`inline; filename="clearfea-run-${run.id.slice(0, 8)}-${name}"`);
      expect(await shown.text()).toBe(`${name} content`);
      const saved = await file(run.id, name, "?download=1");
      expect(saved.headers.get("Content-Disposition")).toBe(
        `attachment; filename="clearfea-run-${run.id.slice(0, 8)}-${name}"`,
      );
      expect(await saved.text()).toBe(`${name} content`);
      // Another user's run answers like a missing one.
      expect((await file(run.id, name, "", bob)).status).toBe(404);
    }
  });

  it("serves no other file of the run", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    for (const name of ["surface.bin", "fields.bin", "..%2Fspec.json"]) {
      expect((await file(run.id, name)).status).toBe(404);
    }
  });

  it("are kept for a run the solver stopped on", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, {
      status: "failed",
      failureCategory: "platform_fault",
      failureCause: "solver_error",
      failureMessage: "CalculiX stopped on the deck: *ERROR in ...",
    });
    const failed = await readRun(run.id);
    expect(failed).toMatchObject({ status: "failed", files: ["deck.inp", "solver.log"] });
    expect(await (await file(run.id, "deck.inp")).text()).toBe("deck.inp content");
    expect(await (await file(run.id, "solver.log")).text()).toBe("solver.log content");
  });

  it("do not exist when the run stopped before the solver started", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await complete(job.id, {
      status: "failed",
      failureCategory: "user_fault",
      failureCause: "setup_invalid",
      failureMessage: "Add a support.",
    });
    expect((await readRun(run.id)).files).toEqual([]);
    const response = await file(run.id, "deck.inp");
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: string }).error).toContain("stopped before the solver started");
  });
});

describe("a run's solver files in one ZIP (M21.11, ADR-307)", () => {
  /** Each file of a stored ZIP by its name, read from the central directory (APPNOTE 4.3.12). */
  function unzip(zip: Uint8Array): Map<string, string> {
    const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const end = zip.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    const files = new Map<string, string>();
    let at = v.getUint32(end + 16, true);
    for (let k = 0; k < v.getUint16(end + 10, true); k++) {
      const size = v.getUint32(at + 24, true);
      const nameLength = v.getUint16(at + 28, true);
      const local = v.getUint32(at + 42, true);
      const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      files.set(name, new TextDecoder().decode(zip.subarray(start, start + size)));
      at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return files;
  }
  const bundle = (runId: string, cookie = alice) => call("GET", `/api/runs/${runId}/bundle`, { cookie });

  it("gathers the solver input, the log and the raw output in a folder named for the run", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    expect((await bundle(run.id)).status).toBe(409);
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const response = await bundle(run.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    const folder = `clearfea-run-${run.id.slice(0, 8)}`;
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="${folder}-solver-files.zip"`);
    const files = unzip(new Uint8Array(await response.arrayBuffer()));
    expect([...files.keys()]).toEqual(["deck.inp", "solver.log", "results.frd", "results.dat"].map((n) => `${folder}/${n}`));
    expect(files.get(`${folder}/results.dat`)).toBe("results.dat content");
    // Another user's run answers like a missing one.
    expect((await bundle(run.id, bob)).status).toBe(404);
  });

  it("holds the input and log of a run the solver stopped on, and nothing of one it never started", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, {
      status: "failed",
      failureCategory: "platform_fault",
      failureCause: "solver_error",
      failureMessage: "CalculiX stopped on the deck: *ERROR in ...",
    });
    const files = unzip(new Uint8Array(await (await bundle(run.id)).arrayBuffer()));
    expect([...files.values()]).toEqual(["deck.inp content", "solver.log content"]);
    const never = await runOf(await startRun(await meshed()));
    const second = await claim("solve");
    await complete(second.id, { status: "failed", failureCategory: "user_fault", failureCause: "setup_invalid", failureMessage: "Add a support." });
    const none = await bundle(never.id);
    expect(none.status).toBe(404);
    expect(((await none.json()) as { error: string }).error).toContain("stopped before the solver started");
  });

  it("answers 410 once the daily sweep removed the raw output, as the raw files do", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    await env.DB.prepare("UPDATE runs SET raw_removed_at = ? WHERE id = ?").bind("2026-12-01T00:00:00.000Z", run.id).run();
    const gone = await bundle(run.id);
    expect(gone.status).toBe(410);
    expect(((await gone.json()) as { error: string }).error).toContain("Run it again to regenerate it");
  });
});

describe("metering (ADR-033, ADR-169)", () => {
  /** 2.5 s (the complete helper's billableMs) is 3 s of solver time, per started second. */
  const THREE_SECONDS = 3;

  async function finish(body: Record<string, unknown>): Promise<RunView> {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, body);
    return readRun(run.id);
  }

  it("puts a run on the recommended machine size, in the lane its estimate gives it, from the moment it starts", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    // A small model's run is quick (M23.2a, ADR-368).
    expect(run).toMatchObject({ slot: { slotClass: "quick", host: null }, usage: null });
    const size = await env.DB.prepare("SELECT machine_size FROM jobs WHERE target_id = ?").bind(run.id).first<{ machine_size: string }>();
    expect(size?.machine_size).toBe("small");
    expect(run.estimate).toMatchObject({ nodes: 7108, recommended: "small" });
  });

  it("counts a succeeded run's seconds, with one ledger entry, and names the host that solved it", async () => {
    const run = await finish({ status: "succeeded", result: SOLVED });
    expect(run.usage).toEqual({ seconds: THREE_SECONDS, counted: true });
    expect(run.slot).toEqual({ slotClass: "quick", host: "w1" });
    const ledger = await listLedger(env.DB, aliceId);
    // The mesh job and the solve job, each counted once, in whole seconds.
    expect(ledger.map((e) => [e.kind, e.reason, e.seconds, e.actor])).toEqual([
      ["use", "mesh", THREE_SECONDS, null],
      ["use", "solve", THREE_SECONDS, null],
    ]);
    const job = await getJob(env.DB, aliceId, ledger[1]?.jobId ?? "");
    expect(job).toMatchObject({ type: "solve", billableMs: 2500, billedSeconds: THREE_SECONDS });
  });

  it("counts a run that failed through the user's setup", async () => {
    const run = await finish({
      status: "failed",
      failureCategory: "user_fault",
      failureCause: "setup_invalid",
      failureMessage: "Add a support.",
    });
    expect(run.usage).toEqual({ seconds: THREE_SECONDS, counted: true });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh", "solve"]);
  });

  it("does not count a run that failed through a fault in ClearFEA, but records its time", async () => {
    const run = await finish({ status: "failed", failureCategory: "platform_fault", failureCause: "solver_error" });
    expect(run.usage).toEqual({ seconds: THREE_SECONDS, counted: false });
    expect(run.failure).toEqual({ category: "platform_fault", cause: "solver_error" });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
  });

  it("does not count a success that turned into a platform fault", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect((await readRun(run.id)).usage).toMatchObject({ counted: false });
    expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
  });

  it("gives the solver's peak memory the job reported, for the estimate against actual (M20.11)", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED, metering: { billableMs: 2500, peakMemoryBytes: 300 * 2 ** 20 } });
    const ended = await readRun(run.id);
    expect(ended.usage).toEqual({ seconds: THREE_SECONDS, counted: true, peakMemoryBytes: 300 * 2 ** 20 });
    // The estimate it is set against was kept on the run when it started.
    expect(ended.estimate).toMatchObject({ nodes: 7108 });
  });

  it("gives the threads the solver ran on, as the job reported them with its result (M23.5b)", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, threads: 2 }, metering: { billableMs: 2500 } });
    const ended = await readRun(run.id);
    expect(ended.usage).toEqual({ seconds: THREE_SECONDS, counted: true, threads: 2 });
    expect(ended.result?.threads).toBe(2);
    // The try's statistics record the same count (SPEC 17.8), which the run's parameters do not name.
    const stats = await env.DB.prepare("SELECT threads FROM job_stats WHERE job_id = ?").bind(job.id).first<{ threads: number }>();
    expect(stats?.threads).toBe(2);
  });

  it("rounds the measured time up to whole seconds", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED, metering: { billableMs: 3_600_001 } });
    expect((await readRun(run.id)).usage).toEqual({ seconds: 3601, counted: true });
    expect((await charges(aliceId)).at(-1)?.seconds).toBe(3601);
  });

  it("counts the same seconds on every machine size", async () => {
    const id = await meshed();
    for (const machineSize of ["small", "xlarge"]) {
      await runOf(await startRun(id, alice, { machineSize }));
      const job = await claim("solve");
      await upload(job, RUN_FILES);
      await complete(job.id, { status: "succeeded", result: SOLVED, metering: { billableMs: 10_000 } });
    }
    expect((await charges(aliceId)).map((e) => e.seconds)).toEqual([THREE_SECONDS, 10, 10]);
  });

  it("counts a job once however often the worker reports it", async () => {
    const id = await meshed();
    await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const again = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: { workerId: "w1", status: "succeeded", result: SOLVED, metering: { billableMs: 9000 } },
      token: TOKEN,
    });
    expect(again.status).toBe(409);
    expect(await charges(aliceId)).toHaveLength(2);
  });

  it("refuses a completion without metering", async () => {
    const id = await meshed();
    await runOf(await startRun(id));
    const job = await claim("solve");
    const response = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: { workerId: "w1", status: "succeeded", result: SOLVED },
      token: TOKEN,
    });
    expect(response.status).toBe(400);
    expect(await charges(aliceId)).toHaveLength(1);
  });

  it("writes each job's seconds as measured, so the ledger adds up to the jobs' own records", async () => {
    const id = await meshed();
    for (const billableMs of [1, 999, 1000, 1001, 45_250]) {
      await runOf(await startRun(id, alice, { machineSize: "medium" }));
      const job = await claim("solve");
      await upload(job, RUN_FILES);
      await complete(job.id, { status: "succeeded", result: SOLVED, metering: { billableMs } });
    }
    const ledger = await listLedger(env.DB, aliceId);
    // Mesh 3 s, then 1, 1, 1, 2 and 46 s.
    expect(ledger.map((e) => e.seconds)).toEqual([3, 1, 1, 1, 2, 46]);
    for (const entry of ledger) {
      expect((await getJob(env.DB, aliceId, entry.jobId ?? ""))?.billedSeconds).toBe(entry.seconds);
    }
    expect(await usedSince(env.DB, aliceId, "2000-01-01T00:00:00.000Z")).toBe(54);
    expect(await charges((await signedInId("bob")) ?? "")).toEqual([]);
  });
});

describe("the admin's reclassify of a failure (M19.13a, SPEC 10.7, 16.2, ADR-189)", () => {
  const THREE_SECONDS = 3;
  const REASON = "The solver host lost its scratch disk during this solve.";

  /** A run of alice's that ended as `body` says, with its job's id. */
  async function ended(body: Record<string, unknown>): Promise<{ run: RunView; jobId: string }> {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, body);
    return { run: await readRun(run.id), jobId: job.id };
  }

  const USER_FAULT = { status: "failed", failureCategory: "user_fault", failureCause: "singular_matrix", failureMessage: "The model is not held." };

  const cancel = (runId: string) => call("POST", `/api/runs/${runId}/cancel`, { cookie: alice });
  async function beat(jobId: string): Promise<unknown> {
    const response = await call("POST", `/internal/jobs/${jobId}/heartbeat`, { json: { workerId: "w1", stage: "solving" }, token: TOKEN });
    expect(response.status).toBe(200);
    return response.json();
  }
  /** As if the worker had taken the job the given number of seconds ago. */
  async function claimedAgo(jobId: string, seconds: number): Promise<void> {
    await env.DB.prepare(`UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${seconds} seconds') WHERE id = ?`)
      .bind(jobId)
      .run();
  }

  /** `json` undefined sends no body. */
  const reclassify = (jobId: string, json: unknown, cookie = alice) => call("POST", `/api/admin/jobs/${jobId}/reclassify`, { cookie, json });

  async function usagePage() {
    const usage = validateUsageResponse(await (await call("GET", "/api/usage/jobs", { cookie: alice })).json());
    if (!usage.ok) throw new Error(usage.errors.join(" "));
    return usage.value.usage;
  }

  const actions = async () =>
    (
      await env.DB.prepare("SELECT user_id, job_id, message, detail FROM events WHERE kind = 'admin_action' ORDER BY id").all<{
        user_id: string;
        job_id: string;
        message: string;
        detail: string;
      }>()
    ).results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as Record<string, unknown> }));

  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM events").run();
  });

  it("returns the job's solver time once, and shows the class and the reason on the run", async () => {
    const { run, jobId } = await ended(USER_FAULT);
    expect(run.failure).toEqual({ category: "user_fault", cause: "singular_matrix" });
    expect(run.usage).toEqual({ seconds: THREE_SECONDS, counted: true });
    const before = await usagePage();
    expect(before.usedSeconds).toBe(2 * THREE_SECONDS);

    const response = await reclassify(jobId, { reason: REASON });
    expect(response.status).toBe(200);
    const answer = validateAdminJobResponse(await response.json());
    if (!answer.ok) throw new Error(answer.errors.join(" "));
    expect(answer.value.job).toMatchObject({
      id: jobId,
      status: "failed",
      failureCategory: "user_fault",
      reclassified: { reason: REASON, seconds: THREE_SECONDS, byId: aliceId, byEmail: "alice@clearfea.test" },
    });

    // The run: a fault in ClearFEA, with when and why, and its time no longer counted.
    const after = await readRun(run.id);
    expect(after.failure).toEqual({
      category: "platform_fault",
      cause: "singular_matrix",
      reclassified: { at: answer.value.job.reclassified?.at, reason: REASON },
    });
    expect(after.usage).toEqual({ seconds: THREE_SECONDS, counted: false });
    // The ledger: one return of exactly the use, by the admin, and the total falls by exactly that.
    const ledger = await listLedger(env.DB, aliceId);
    const use = ledger.find((e) => e.kind === "use" && e.jobId === jobId);
    expect(ledger.filter((e) => e.kind === "return")).toEqual([
      expect.objectContaining({ jobId, seconds: use?.seconds, reason: REASON, actor: aliceId }),
    ]);
    const page = await usagePage();
    expect(page.usedSeconds).toBe(before.usedSeconds - THREE_SECONDS);
    expect(page.jobs.find((j) => j.id === jobId)).toMatchObject({ seconds: 0, notCounted: "returned", measuredSeconds: THREE_SECONDS });
    expect(await usedSince(env.DB, aliceId, "2000-01-01T00:00:00.000Z")).toBe(THREE_SECONDS);
    // The audit event, with the reason, and no code word in its message.
    expect(await actions()).toEqual([
      {
        user_id: aliceId,
        job_id: jobId,
        message: `Reclassified the failure of a solve as a fault in ClearFEA; ${THREE_SECONDS} s of solver time returned to its owner.`,
        detail: { action: "job_reclassify", jobId, owner: aliceId, cause: "singular_matrix", seconds: THREE_SECONDS, reason: REASON },
      },
    ]);

    // A second reclassify writes nothing.
    const again = await reclassify(jobId, { reason: "Again." });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toContain("A job is reclassified once.");
    expect(await listLedger(env.DB, aliceId)).toEqual(ledger);
    expect(await actions()).toHaveLength(1);
  });

  it("demands a reason, and writes nothing without one", async () => {
    const { jobId } = await ended(USER_FAULT);
    for (const json of [undefined, {}, { reason: "" }, { reason: " \t " }, { reason: 7 }]) {
      const response = await reclassify(jobId, json);
      expect(response.status, JSON.stringify(json)).toBe(400);
      expect(await response.json()).toEqual({ error: REASON_WANTED });
    }
    expect((await reclassify(jobId, { reason: "x".repeat(501) })).status).toBe(400);
    expect((await listLedger(env.DB, aliceId)).filter((e) => e.kind === "return")).toEqual([]);
    expect(await actions()).toEqual([]);
  });

  // Each refusal builds its own runs, and a run is a mesh and a solve job end to end: in one test
  // these took about five seconds on a busy runner, past the test limit (M20.24), so the refusals
  // are tested apart.
  async function refusedWritingNothing(jobIds: string[]): Promise<void> {
    for (const jobId of jobIds) expect((await reclassify(jobId, { reason: REASON })).status, jobId).toBe(409);
    expect((await listLedger(env.DB, aliceId)).filter((e) => e.kind === "return")).toEqual([]);
    expect(await actions()).toEqual([]);
  }

  it("refuses a fault in ClearFEA and a success, writing nothing", async () => {
    const platform = await ended({ status: "failed", failureCategory: "platform_fault", failureCause: "solver_error" });
    const succeeded = await ended({ status: "succeeded", result: SOLVED });
    await refusedWritingNothing([platform.jobId, succeeded.jobId]);
    expect((await readRun(platform.run.id)).failure).toEqual({ category: "platform_fault", cause: "solver_error" });
  });

  it("refuses a run its owner cancelled while the solver had it, which counted its time, writing nothing", async () => {
    const cancelledRun = await runOf(await startRun(await meshed()));
    const cancelledJob = await claim("solve");
    await cancel(cancelledRun.id);
    expect(await beat(cancelledJob.id)).toEqual({ action: "cancel" });
    await complete(cancelledJob.id, { status: "stopped" });
    expect((await readRun(cancelledRun.id)).status).toBe("cancelled");
    await refusedWritingNothing([cancelledJob.id]);
  });

  it("refuses a run stopped at its limit, which counted its time, writing nothing", async () => {
    const stoppedRun = await runOf(await startRun(await meshed(), alice, { stopMultiplier: 0.5 }));
    const stoppedJob = await claim("solve");
    await claimedAgo(stoppedJob.id, 61);
    expect(await beat(stoppedJob.id)).toEqual({ action: "stop" });
    await complete(stoppedJob.id, { status: "stopped" });
    expect((await readRun(stoppedRun.id)).status).toBe("stopped");
    await refusedWritingNothing([stoppedJob.id]);
  });

  it("answers an unknown job with 404, writing nothing", async () => {
    expect((await reclassify("no-such-job", { reason: REASON })).status).toBe(404);
    await refusedWritingNothing([]);
  });

  it("is the admin's alone: anyone else gets the same 404 as an unknown address", async () => {
    const { jobId } = await ended(USER_FAULT);
    const response = await reclassify(jobId, { reason: REASON }, bob);
    expect(response.status).toBe(404);
    expect((await listLedger(env.DB, aliceId)).filter((e) => e.kind === "return")).toEqual([]);
  });
});

describe("running out of memory (M8.5, ADR-082)", () => {
  const SMALL = 8 * 2 ** 30;
  /** The small size shrunk to 1 MiB, so the test mesh no longer fits it and medium is recommended. */
  async function withTinySmall(test: () => Promise<void>): Promise<void> {
    await env.DB.prepare("UPDATE machine_sizes SET memory_bytes = 1048576 WHERE name = 'small'").run();
    try {
      await test();
    } finally {
      await env.DB.prepare("UPDATE machine_sizes SET memory_bytes = ? WHERE name = 'small'").bind(SMALL).run();
    }
  }

  async function outOfMemory(machineSize?: string): Promise<RunView> {
    const id = await meshed();
    const run = await runOf(await startRun(id, alice, machineSize === undefined ? {} : { machineSize }));
    const job = await claim("solve");
    await upload(job, ["deck.inp", "solver.log"]);
    await complete(job.id, {
      status: "failed",
      failureCategory: "platform_fault",
      failureCause: "out_of_memory",
      failureMessage: "CalculiX ran out of memory (limit 13.6 GiB).",
    });
    return readRun(run.id);
  }

  it("queues the solve job with the size's cores and its usable memory as the limit", async () => {
    const id = await meshed();
    await startRun(id, alice, { machineSize: "large" });
    const job = await claim("solve");
    expect(job.params).toMatchObject({
      machine: {
        size: "large",
        cores: 8,
        memoryLimitBytes: Math.floor(32 * 2 ** 30 * estimatorTable.usableMemoryFraction),
      },
    });
  });

  it("is the platform's fault on the recommended size: not counted, and says to run it again", async () => {
    await withTinySmall(async () => {
      const run = await outOfMemory();
      expect(run.status).toBe("failed");
      expect(run.usage).toMatchObject({ counted: false });
      expect(run.problem).toBe(
        "The run ran out of memory on a slot of 17 GiB, which by ClearFEA's estimate has enough memory, so the estimate was too low and the time does not count. Run it again; if it fails again, report it.",
      );
      expect((await charges(aliceId)).map((e) => e.reason)).toEqual(["mesh"]);
      // The deck and log are kept, so the run can be inspected.
      expect(run.files).toEqual(["deck.inp", "solver.log"]);
    });
  });

  it("is the platform's fault on a larger size than recommended", async () => {
    await withTinySmall(async () => {
      const run = await outOfMemory("xlarge");
      expect(run.usage).toMatchObject({ counted: false });
    });
  });

  it("is the user's fault on a size chosen against the estimate: counted, and says to let the run take the recommended size", async () => {
    await withTinySmall(async () => {
      const run = await outOfMemory("small");
      expect(run.usage).toEqual({ seconds: 3, counted: true });
      expect(run.problem).toBe(
        "The run ran out of memory on a slot of 1 MiB, which was chosen although the estimate needs more memory than it has, so the time it used counts. Run it again without naming a machine size, so that it goes on the recommended one.",
      );
      const [, solve] = await charges(aliceId);
      expect(solve?.reason).toBe("solve");
      const job = await getJob(env.DB, aliceId, solve?.jobId ?? "");
      expect(job).toMatchObject({ failureCategory: "user_fault", failureCause: "out_of_memory" });
    });
  });

  it("is the platform's fault on a size the estimate says fits, even when it is not the recommended one", async () => {
    const run = await outOfMemory("medium");
    expect(run.usage).toMatchObject({ counted: false });
  });
});

describe("the Usage page and meter (M18.4, SPEC 15.4, ADR-169)", () => {
  async function usage(cookie = alice) {
    const response = await call("GET", "/api/usage/jobs", { cookie });
    expect(response.status).toBe(200);
    const body = validateUsageResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.usage;
  }

  // The Usage page and the queue's demand find a solve job's run by the job's target (M20.21,
  // ADR-240), so a solve job whose target were not its own run would drop out of both silently.
  it("finds every solve job's run by the job's target: the rule its query rests on", async () => {
    const id = await meshed();
    const first = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const again = await call("POST", `/api/runs/${first.id}/rerun`, { cookie: alice });
    expect(again.status).toBe(201);
    const pairs = await env.DB.prepare(
      `SELECT j.id AS job, j.target_id AS target, r.id AS run, r.job_id AS run_job
         FROM jobs j LEFT JOIN runs r ON r.job_id = j.id
        WHERE j.type = 'solve'`,
    ).all<{ job: string; target: string | null; run: string | null; run_job: string | null }>();
    expect(pairs.results.length).toBe(2);
    for (const pair of pairs.results) expect(pair.target, pair.job).toBe(pair.run);
    // Every run's job targets it, whatever the job's type (a copied example's run has a no-op job).
    const stray = await env.DB.prepare("SELECT r.id FROM runs r JOIN jobs j ON j.id = r.job_id WHERE j.target_id IS NOT r.id").all();
    expect(stray.results).toEqual([]);
    expect((await usage()).jobs.filter((j) => j.type === "solve").every((j) => j.run !== null)).toBe(true);
  });

  it("queues solve jobs in one place only, the run's creation, which targets the run", () => {
    const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true });
    const queuers = Object.entries(sources)
      .filter(([, text]) => /newJob\([^)]*"solve"|INSERT INTO jobs[\s\S]{0,300}'solve'/.test(text as string))
      .map(([path]) => path);
    expect(queuers).toEqual(["../src/db/runs.ts"]);
    expect(sources["../src/db/runs.ts"]).toMatch(/const id = crypto\.randomUUID\(\);[\s\S]{0,400}newJob\(db, userId, "solve", id,/);
  });

  it("is refused without a session", async () => {
    expect((await call("GET", "/api/usage/jobs")).status).toBe(401);
    expect((await call("GET", "/api/usage")).status).toBe(401);
  });

  it("starts empty: no sign-up grant, nothing used", async () => {
    expect(await usage()).toEqual({ usedSeconds: 0, jobs: [] });
    expect(await listLedger(env.DB, aliceId)).toEqual([]);
  });

  it("lists every mesh and run newest first with its lane, seconds and, when nothing counted, why", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    // A second run that fails through a fault in ClearFEA counts nothing.
    const failed = await runOf(await startRun(id));
    const failing = await claim("solve");
    await complete(failing.id, { status: "failed", failureCategory: "platform_fault", failureCause: "solver_error" });
    // A third still waits.
    const waiting = await runOf(await startRun(id));
    const view = await usage();
    expect(view.usedSeconds).toBe(6);
    expect(view.jobs.map((j) => [j.type, j.lane, j.seconds, j.notCounted, j.run?.id ?? j.mesh?.id])).toEqual([
      ["solve", "quick", 0, "in_progress", waiting.id],
      ["solve", "quick", 0, "platform_fault", failed.id],
      ["solve", "quick", 3, null, run.id],
      ["mesh", "light", 3, null, run.meshId],
    ]);
    expect(view.jobs[2]).toMatchObject({
      status: "succeeded",
      measuredSeconds: 3,
      run: { id: run.id, simulationId: id, simulationName: "Static structural" },
      mesh: null,
    });
    expect(view.jobs[3]).toMatchObject({ mesh: { id: run.meshId, geometryName: "bracket.step", elements: 4000, nodes: 7108 }, run: null });
    expect(view.jobs[1]).toMatchObject({ measuredSeconds: 3, seconds: 0 });
    // Bob's page holds nothing of Alice's.
    expect(await usage(bob)).toEqual({ usedSeconds: 0, jobs: [] });
  });

  it("says a run cancelled before it started counted nothing", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    await call("POST", `/api/runs/${run.id}/cancel`, { cookie: alice });
    expect((await usage()).jobs[0]).toMatchObject({ run: { id: run.id }, seconds: 0, notCounted: "cancelled_before_start" });
  });

  it("shows the solver time used since the start of the user's day on the meter", async () => {
    const id = await meshed();
    await runOf(await startRun(id));
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    const meter = async (query = "") => {
      const body = validateUsageMeter(await (await call("GET", `/api/usage${query}`, { cookie: alice })).json());
      if (!body.ok) throw new Error(body.errors.join(" "));
      return body.value;
    };
    const utc = await meter();
    expect(utc).toMatchObject({ usedTodaySeconds: 6, quota: null });
    expect(utc.since).toBe(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    // From a moment ago: nothing since then.
    const moment = new Date(Date.now() + 60_000).toISOString();
    expect((await call("GET", `/api/usage?since=${encodeURIComponent(moment)}`, { cookie: alice })).status).toBe(400);
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    expect((await meter(`?since=${encodeURIComponent(hourAgo)}`)).usedTodaySeconds).toBe(6);
    expect((await call("GET", "/api/usage?since=yesterday", { cookie: alice })).status).toBe(400);
    expect((await call("GET", "/api/usage?since=2020-01-01T00:00:00Z", { cookie: alice })).status).toBe(400);
  });

  it("never refuses a run or a mesh for the solver time used (SPEC 15.7 item 4)", async () => {
    const id = await meshed();
    // A year of use already on the ledger.
    await env.DB.prepare("UPDATE ledger_entries SET seconds = 31536000").run();
    expect(await usedSince(env.DB, aliceId, "2000-01-01T00:00:00.000Z")).toBe(31_536_000);
    expect((await startRun(id)).status).toBe(201);
  });
});

async function signedInId(login: string): Promise<string | undefined> {
  const row = await env.DB.prepare("SELECT id FROM users WHERE login = ?").bind(login).first<{ id: string }>();
  return row?.id;
}

describe("estimates (ADR-049)", () => {
  async function estimate(simulationId: string, cookie = alice): Promise<Response> {
    return call("GET", `/api/simulations/${simulationId}/estimate`, { cookie });
  }

  it("estimate the current mesh on every machine size and recommend the smallest that fits", async () => {
    const id = await simulation();
    await requestMesh(id);
    await runMesh({ ...RESULT, quality: { ...RESULT.quality, bodies: [{ tag: 1, element: "C3D10", elements: 4000, nodes: 7108 }] } });
    const response = await estimate(id);
    expect(response.status).toBe(200);
    const body = validateEstimateResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    // The mesh's one body reaches the estimate: 4,000 ten-node tetrahedra on 7,108 nodes have more
    // nodes an element than the block, so its memory is the law's with the shape term (ADR-384).
    const fitted = estimateMesh({ nodes: 7108, hexahedralNodes: 0, largestBody: { nodes: 7108, elements: 4000 } }, 2);
    expect(fitted.memoryBytes).toBeLessThan(estimateMesh(7108, 2).memoryBytes);
    expect(body.value.estimate).toMatchObject({
      estimator: estimatorTable.version,
      nodes: 7108,
      memoryBytes: fitted.memoryBytes,
      seconds: fitted.seconds,
      extrapolated: false,
      recommended: "small",
    });
    expect(body.value.estimate.sizes.map((s) => [s.size, s.cores, s.memoryBytes / 2 ** 30, s.fits])).toEqual([
      ["small", 2, 8, true],
      ["medium", 6, 17, true],
      ["large", 8, 32, true],
      ["xlarge", 16, 64, true],
    ]);
  });

  it("count the bodies joined to the mesh's largest one in full (M23.3d, ADR-387)", async () => {
    const id = await simulation();
    await requestMesh(id);
    const bodies = [
      { tag: 1, element: "C3D10" as const, elements: 1900, nodes: 3400 },
      { tag: 2, element: "C3D10" as const, elements: 2100, nodes: 3708 },
    ];
    await runMesh({ ...RESULT, quality: { ...RESULT.quality, bodies } });
    const body = validateEstimateResponse(await (await estimate(id)).json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    const joined = estimateMesh({ nodes: 7108, hexahedralNodes: 0, largestBody: { nodes: 3708, elements: 2100 } }, 2);
    const alone = estimateMesh({ nodes: 7108, hexahedralNodes: 0, largestBody: { nodes: 7108, elements: 4000 } }, 2);
    expect(body.value.estimate.memoryBytes).toBe(joined.memoryBytes);
    expect(joined.memoryBytes).toBeGreaterThan(alone.memoryBytes);
    expect(joined.seconds).toBe(alone.seconds);
  });

  it("are for the spec's solver, or the one asked for, and refuse an unknown one (ADR-063)", async () => {
    const id = await meshed();
    const own = validateEstimateResponse(await (await estimate(id)).json());
    if (!own.ok) throw new Error(own.errors.join(" "));
    expect(own.value.estimate.solver).toBe("pastix");
    const asked = await call("GET", `/api/simulations/${id}/estimate?solver=iterative_scaling`, { cookie: alice });
    const body = validateEstimateResponse(await asked.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value.estimate.solver).toBe("iterative_scaling");
    expect(body.value.estimate.memoryBytes).toBe(estimateMesh(7108, 2, "iterative_scaling").memoryBytes);
    const bad = await call("GET", `/api/simulations/${id}/estimate?solver=pardiso`, { cookie: alice });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("There is no solver called pardiso");
  });

  it("are refused, saying what to do, until the mesh is ready", async () => {
    const id = await simulation();
    const response = await estimate(id);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toContain("Generate the mesh");
  });

  it("are the owner's only", async () => {
    const id = await meshed();
    expect((await estimate(id, bob)).status).toBe(404);
  });

  it("are frozen with a run started on the size the user chose", async () => {
    const id = await meshed();
    const before = validateEstimateResponse(await (await estimate(id)).json());
    if (!before.ok) throw new Error(before.errors.join(" "));
    const response = await startRun(id, alice, { machineSize: "xlarge" });
    expect(response.status).toBe(201);
    const run = await runOf(response);
    const size = await env.DB.prepare("SELECT machine_size FROM jobs WHERE target_id = ?").bind(run.id).first<{ machine_size: string }>();
    expect(size?.machine_size).toBe("xlarge");
    expect(run.estimate).toEqual(before.value.estimate);
    const job = await claim("solve");
    expect(job.id).toBeDefined();
  });

  it("refuse a machine size that is not on the list, and queue nothing", async () => {
    const id = await meshed();
    const response = await startRun(id, alice, { machineSize: "huge" });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe(
      "There is no machine size called huge. Choose one of: small, medium, large, xlarge.",
    );
    const list = validateRunListResponse(await (await call("GET", `/api/simulations/${id}/runs`, { cookie: alice })).json());
    expect(list.ok && list.value.runs.length).toBe(0);
    const none = await call("POST", "/internal/jobs/claim", {
      json: { workerId: "w1", jobTypes: ["solve"] },
      token: TOKEN,
    });
    expect(none.status).toBe(204);
  });

  it("refuse a run request that is not a CreateRunRequest", async () => {
    const id = await meshed();
    const response = await startRun(id, alice, { machine: "small" });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain("CreateRunRequest");
  });
});

describe("on cloud machines (M10.6, ADR-099)", () => {
  // The same app with MACHINES=cloud, as the live site's configuration sets it, with a launcher key
  // so that runs are not refused for want of one (M10.7). Nothing reaches AWS: app.request runs
  // without an execution context, so the launcher is not called after the request.
  async function cloudCall(method: string, path: string, json?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Cookie: alice };
    if (json !== undefined) headers["Content-Type"] = "application/json";
    const body = json === undefined ? undefined : JSON.stringify(json);
    return app.request(`http://localhost${path}`, { method, headers, body }, {
      ...env,
      MACHINES: "cloud",
      AWS_REGION: "ap-south-1",
      AWS_LAUNCHER_ACCESS_KEY_ID: "AKIDEXAMPLE",
      AWS_LAUNCHER_SECRET_ACCESS_KEY: "secret",
    });
  }

  async function offered(id: string): Promise<string[]> {
    const body = validateEstimateResponse(await (await cloudCall("GET", `/api/simulations/${id}/estimate`)).json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.estimate.sizes.map((s) => s.size);
  }

  it("offers only the cloud sizes switched on, and says when a size asked for is off", async () => {
    const id = await meshed();
    expect(await offered(id)).toEqual(["medium"]);
    const refused = await cloudCall("POST", `/api/simulations/${id}/runs`, { machineSize: "large" });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: "The large machine size is switched off on this site. Choose one of: medium.",
    });
    const unknown = await cloudCall("POST", `/api/simulations/${id}/runs`, { machineSize: "huge" });
    expect(((await unknown.json()) as { error: string }).error).toBe(
      "There is no machine size called huge. Choose one of: medium.",
    );

    await env.DB.prepare("UPDATE machine_sizes SET cloud = 'on' WHERE name = 'large'").run();
    try {
      expect(await offered(id)).toEqual(["medium", "large"]);
      const started = await cloudCall("POST", `/api/simulations/${id}/runs`, { machineSize: "large" });
      expect(started.status).toBe(201);
      const job = await env.DB.prepare("SELECT machine_size FROM jobs WHERE type = 'solve'").first<{ machine_size: string }>();
      expect(job?.machine_size).toBe("large");
    } finally {
      await env.DB.prepare("UPDATE machine_sizes SET cloud = 'off' WHERE name = 'large'").run();
    }
  });

  it("still offers every size to the local worker", async () => {
    const id = await meshed();
    const body = validateEstimateResponse(await (await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice })).json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value.estimate.sizes.map((s) => s.size)).toEqual(["small", "medium", "large", "xlarge"]);
  });
});

describe("a run on a mesh made with the sizing set (M20.4c, ADR-226)", () => {
  const mm = (value: number) => ({ value, unit: "mm" });
  const centre = { x: mm(50), y: mm(25), z: mm(10) };
  const withEdges: Topology = {
    ...TOPOLOGY,
    edges: [{ tag: 1, length: 0.1, bbox: [0, 0, 0, 0.1, 0, 0], faces: [1, 2], points: [0, 0, 0, 0.1, 0, 0] }],
  };
  const families: [string, Partial<SimulationSpec["mesh"]>][] = [
    ["fineness alone", { size: null, sizing: { preset: "mechanical", fineness: 6 } }],
    ["an entered maximum with the Nonlinear preset", { size: mm(4), sizing: { preset: "nonlinear", fineness: 5 } }],
    ["a region", { size: mm(4), regions: [{ id: "r", name: "Ball", shape: "sphere", centre, radius: mm(5), size: mm(1) }] }],
    ["edge divisions", { size: mm(4), divisions: [{ id: "d", name: "Long edge", tags: [1], count: 12 }] }],
    ["a gap", { size: mm(4), gaps: [{ id: "g", name: "Slot", faces: [1, 3], cellsAcross: 3 }] }],
    [
      "a hard size on a vertex",
      {
        size: mm(4),
        local: [{ id: "v", name: "Corner", scope: "vertices", tags: [], points: [centre], size: mm(1), behaviour: "hard" }],
      },
    ],
  ];

  for (const [name, mesh] of families) {
    it(`starts on a mesh made with ${name}`, async () => {
      const id = await simulation(mm(4), withEdges);
      const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
      if (!read.ok) throw new Error(read.errors.join(" "));
      const spec = read.value.simulation.spec;
      const put = await call("PUT", `/api/simulations/${id}/spec`, { json: { ...spec, mesh: { ...spec.mesh, ...mesh } }, cookie: alice });
      expect(put.status, await put.clone().text()).toBe(200);
      await requestMesh(id);
      await runMesh();
      const started = await startRun(id);
      expect(started.status, await started.clone().text()).toBe(201);
    });
  }
});

describe("the mesh's quality gate (M20.9a, ADR-232; M20.35, ADR-265; M20.36, ADR-266)", () => {
  // RESULT has 4,000 elements, so 0.2 percent of them is 8: a run on a warned mesh waits for the
  // acknowledgement from 9 warned elements on. Its one body counts them as a mesh made since M20.36
  // does; `bodies` gives a mesh of several, each with its elements and warned elements (null: not
  // counted, as a mesh made before M20.36).
  type Bodies = readonly { elements: number; warned: number | null }[];
  function graded(verdict: "pass" | "warn" | "fail", warned = 10, bodies?: Bodies): MeshResult {
    const rule = (id: MeshGateRuleId, level: "fail" | "warn", unit: "elements" | "nodes", label: string, count: number) => ({
      id,
      level,
      unit,
      label,
      count,
    });
    return {
      ...RESULT,
      quality: {
        ...RESULT.quality,
        gate: {
          verdict,
          failedElements: verdict === "fail" ? 2 : 0,
          warnedElements: verdict === "pass" ? 0 : warned,
          rules: [
            rule("jacobian_fail", "fail", "elements", "Jacobian ratio 0 or less, or below 0.025", verdict === "fail" ? 2 : 0),
            rule("duplicate_nodes", "fail", "nodes", "Duplicate nodes (two nodes of one body in one place)", verdict === "fail" ? 1 : 0),
            rule("skewness_warn", "warn", "elements", "Skewness above 0.9 (tetrahedra)", verdict === "pass" ? 0 : warned),
          ],
        },
        bodies: (bodies ?? [{ elements: RESULT.elements, warned: verdict === "pass" ? 0 : warned }]).map((b, i) => ({
          tag: i + 1,
          element: "C3D10" as const,
          elements: b.elements,
          ...(b.warned === null ? {} : { warnedElements: b.warned }),
        })),
      },
    };
  }

  async function meshedWith(verdict: "pass" | "warn" | "fail", warned = 10, bodies?: Bodies): Promise<string> {
    const id = await simulation();
    await requestMesh(id);
    await runMesh(graded(verdict, warned, bodies));
    return id;
  }

  async function jobCount(): Promise<number> {
    return (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'solve'").first<{ n: number }>())?.n ?? -1;
  }

  it("refuses a run on a failed mesh with the rows that failed, acknowledged or not, and queues nothing", async () => {
    const id = await meshedWith("fail");
    for (const json of [undefined, { acknowledgeMeshWarnings: true }]) {
      const response = await startRun(id, alice, json);
      expect(response.status).toBe(409);
      const { error } = (await response.json()) as { error: string };
      expect(error).toBe(
        "The mesh fails its quality gate, so it cannot be solved (Jacobian ratio 0 or less, or below 0.025: 2 elements; " +
          "Duplicate nodes (two nodes of one body in one place): 1 node). Refine the mesh where these are, with a smaller " +
          "size there or a smaller global size, and mesh again.",
      );
    }
    expect(await jobCount()).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM runs").first<{ n: number }>())?.n).toBe(0);
  });

  it("holds a run on a mesh with more than 0.2 percent of its elements warned until the warnings are acknowledged, and the run records it", async () => {
    const id = await meshedWith("warn");
    const held = await startRun(id);
    expect(held.status).toBe(409);
    expect(((await held.json()) as { error: string }).error).toBe(
      "The mesh's quality gate warns about 10 of its 4,000 elements, 0.25 %, which is more than 0.2 % (Skewness above 0.9 " +
        "(tetrahedra): 10 elements). Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and " +
        "mesh again; the rest of the mesh can stay as it is.",
    );
    expect(await jobCount()).toBe(0);
    const started = await startRun(id, alice, { acknowledgeMeshWarnings: true });
    expect(started.status, await started.clone().text()).toBe(201);
    const run = await runOf(started);
    expect(run.mesh.verdict).toBe("warn");
    expect(run.mesh.warningsAcknowledged).toBe(true);
    expect((await readRun(run.id)).mesh.warningsAcknowledged).toBe(true);
    // A rerun keeps the acknowledgement, since the mesh has not changed.
    await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status, await again.clone().text()).toBe(201);
    expect((await runOf(again)).mesh.warningsAcknowledged).toBe(true);
  });

  it("holds a run from the first warned element above 0.2 percent of the mesh", async () => {
    const id = await meshedWith("warn", 9);
    const held = await startRun(id);
    expect(held.status).toBe(409);
    expect(((await held.json()) as { error: string }).error).toMatch(/^The mesh's quality gate warns about 9 of its 4,000 elements, /);
    expect(await jobCount()).toBe(0);
  });

  // 8 of 4,000 elements is the share exactly, which is not above it; 1 of 4,000 is a handful.
  for (const warned of [8, 1]) {
    it(`starts a run on a mesh with ${warned} of 4,000 elements warned without the acknowledgement, and its rerun`, async () => {
      const id = await meshedWith("warn", warned);
      const started = await startRun(id);
      expect(started.status, await started.clone().text()).toBe(201);
      const run = await runOf(started);
      expect(run.mesh.verdict).toBe("warn");
      expect(run.mesh.warningsAcknowledged).toBeUndefined();
      expect((await readRun(run.id)).mesh.warningsAcknowledged).toBeUndefined();
      expect((await env.DB.prepare("SELECT mesh_warnings_acknowledged AS a FROM runs WHERE id = ?").bind(run.id).first<{ a: unknown }>())?.a).toBeNull();
      // Its rerun starts the same way.
      await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
      const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
      expect(again.status, await again.clone().text()).toBe(201);
      expect((await runOf(again)).mesh.warningsAcknowledged).toBeUndefined();
    });
  }

  it("records no acknowledgement the gate did not ask for, as an earlier browser sends one for every warned mesh", async () => {
    const id = await meshedWith("warn", 8);
    const started = await startRun(id, alice, { acknowledgeMeshWarnings: true });
    expect(started.status, await started.clone().text()).toBe(201);
    const run = await runOf(started);
    expect(run.mesh.verdict).toBe("warn");
    expect(run.mesh.warningsAcknowledged).toBeUndefined();
  });

  it("keeps the acknowledgement of a run from before the share, and its rerun records none where none is asked now", async () => {
    const id = await meshedWith("warn", 8);
    const run = await runOf(await startRun(id));
    // As a run started under the rule of before: every warned mesh's run was acknowledged.
    await env.DB.prepare("UPDATE runs SET mesh_warnings_acknowledged = 1, status = 'succeeded' WHERE id = ?").bind(run.id).run();
    expect((await readRun(run.id)).mesh.warningsAcknowledged).toBe(true);
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status, await again.clone().text()).toBe(201);
    expect((await runOf(again)).mesh.warningsAcknowledged).toBeUndefined();
    expect((await readRun(run.id)).mesh.warningsAcknowledged).toBe(true);
  });

  it("holds a run on a mesh under the share when one body has more than 5 percent of its elements warned, and names it", async () => {
    // A thin pad of 100 elements with 8 warned on a block of 3,900 with none: 0.2 percent of the mesh, 8 percent of the pad.
    const id = await meshedWith("warn", 8, [
      { elements: 3900, warned: 0 },
      { elements: 100, warned: 8 },
    ]);
    const held = await startRun(id);
    expect(held.status).toBe(409);
    expect(((await held.json()) as { error: string }).error).toBe(
      "The mesh's quality gate warns about 8 of its 4,000 elements, 0.2 % (Skewness above 0.9 (tetrahedra): 8 elements). " +
        "Body 2 has 8 of its 100 elements outside a warning limit (8 %), more than 5 % of the body. " +
        "Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
    );
    expect(await jobCount()).toBe(0);
    const started = await startRun(id, alice, { acknowledgeMeshWarnings: true });
    expect(started.status, await started.clone().text()).toBe(201);
    const run = await runOf(started);
    expect(run.mesh.warningsAcknowledged).toBe(true);
    // Its rerun keeps the acknowledgement, since the mesh has not changed.
    await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status, await again.clone().text()).toBe(201);
    expect((await runOf(again)).mesh.warningsAcknowledged).toBe(true);
  });

  it("starts a run without the acknowledgement where no body is above 5 percent, and records none sent", async () => {
    // 5 of the pad's 100 is the body share exactly, which is not above it.
    const id = await meshedWith("warn", 6, [
      { elements: 3900, warned: 1 },
      { elements: 100, warned: 5 },
    ]);
    const started = await startRun(id, alice, { acknowledgeMeshWarnings: true });
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).mesh.warningsAcknowledged).toBeUndefined();
  });

  it("holds a run on a mesh of several bodies made before each body's warned elements were counted", async () => {
    const id = await meshedWith("warn", 1, [
      { elements: 3900, warned: null },
      { elements: 100, warned: null },
    ]);
    const held = await startRun(id);
    expect(held.status).toBe(409);
    expect(((await held.json()) as { error: string }).error).toBe(
      "The mesh's quality gate warns about 1 of its 4,000 elements, 0.025 % (Skewness above 0.9 (tetrahedra): 1 element). " +
        "The mesh was made before ClearFEA counted warned elements body by body, and whether one of its bodies has more than 5 % " +
        "of its elements warned cannot be told until the mesh is generated again. Acknowledge the warnings to run on this mesh, or generate the mesh again.",
    );
    const started = await startRun(id, alice, { acknowledgeMeshWarnings: true });
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).mesh.warningsAcknowledged).toBe(true);
  });

  it("judges a mesh of one body made before the counts by the share of the mesh, as before", async () => {
    const id = await meshedWith("warn", 8, [{ elements: 4000, warned: null }]);
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).mesh.warningsAcknowledged).toBeUndefined();
  });

  it("solves again, as it ran, a run started without being asked on a mesh of several bodies made before the counts", async () => {
    const id = await meshedWith("warn", 1, [
      { elements: 3900, warned: null },
      { elements: 100, warned: null },
    ]);
    // As a run started under the rule of M20.35, which did not ask under 0.2 percent of the mesh.
    const run = await runOf(await startRun(id, alice, { acknowledgeMeshWarnings: true }));
    await env.DB.prepare("UPDATE runs SET mesh_warnings_acknowledged = NULL, status = 'succeeded' WHERE id = ?").bind(run.id).run();
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status, await again.clone().text()).toBe(201);
    expect((await runOf(again)).mesh.warningsAcknowledged).toBeUndefined();
  });

  it("refuses an acknowledgement that is not true", async () => {
    const id = await meshedWith("warn");
    const response = await startRun(id, alice, { acknowledgeMeshWarnings: false });
    expect(response.status).toBe(400);
  });

  it("lets a run start on a passed mesh and records no acknowledgement there", async () => {
    const id = await meshedWith("pass");
    const response = await startRun(id, alice, { acknowledgeMeshWarnings: true });
    expect(response.status, await response.clone().text()).toBe(201);
    const run = await runOf(response);
    expect(run.mesh.verdict).toBe("pass");
    expect(run.mesh.warningsAcknowledged).toBeUndefined();
  });

  it("takes a first-order mesh's result, which has no curving record, as the worker sends it", async () => {
    const id = await simulation();
    await requestMesh(id);
    const linear = graded("pass");
    await runMesh({ ...linear, order: 1, quality: { ...linear.quality, curving: null } });
    const response = await startRun(id);
    expect(response.status, await response.clone().text()).toBe(201);
    expect((await runOf(response)).mesh.verdict).toBe("pass");
  });

  it("does not hold a mesh made before the gate", async () => {
    const id = await meshed();
    const response = await startRun(id);
    expect(response.status).toBe(201);
    const run = await runOf(response);
    expect(run.mesh.verdict).toBeUndefined();
    expect(run.mesh.warningsAcknowledged).toBeUndefined();
  });

  it("holds a rerun on a warned mesh whose first run was started before the gate graded it", async () => {
    const id = await meshed();
    const run = await runOf(await startRun(id));
    // The mesh's quality as a gated mesh job would have written it; the run acknowledged nothing.
    await env.DB.prepare("UPDATE meshes SET quality = ?").bind(JSON.stringify(graded("warn").quality)).run();
    await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status).toBe(409);
  });
});

describe("first-order elements and bonds (M20.13a, SPEC 4.1, 7.1, 10.5 row 10; ADR-249)", () => {
  const LINEAR: MeshResult = { ...RESULT, order: 1 };

  async function solveJobs(): Promise<number> {
    return (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'solve'").first<{ n: number }>())?.n ?? -1;
  }

  async function linearSimulation(): Promise<string> {
    const id = await simulation({ value: 5, unit: "mm" });
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const spec = { ...read.value.simulation.spec, mesh: { size: { value: 5, unit: "mm" }, order: 1 as const } };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { json: spec, cookie: alice })).status).toBe(200);
    await requestMesh(id);
    await runMesh(LINEAR);
    return id;
  }

  it("refuses a structural run on a first-order mesh before it is queued", async () => {
    const id = await linearSimulation();
    const response = await startRun(id);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe(
      "The setup is not ready to run. Linear (first-order) elements are too stiff for a structural analysis: CalculiX's own manual says four-node tetrahedra are too stiff and to use ten-node ones instead. Set the element order to Second order under Mesh and generate the mesh again. Linear elements are allowed for a steady-state thermal analysis only.",
    );
    expect(await solveJobs()).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM runs").first<{ n: number }>())?.n).toBe(0);
  });

  it("refuses a rerun of a structural run on a first-order mesh, as one from before M20.13a", async () => {
    const id = await meshed();
    const started = await startRun(id);
    expect(started.status).toBe(201);
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    // The run's mesh, as one made before the block, is first order.
    await env.DB.prepare("UPDATE meshes SET element_order = 1").run();
    const again = await call("POST", `/api/runs/${(await runOf(started)).id}/rerun`, { cookie: alice });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toMatch(/^Linear \(first-order\) elements are too stiff/);
    expect(await solveJobs()).toBe(1);
  });

  it("lets the verification account's harness run a first-order mesh (V-26, ADR-172)", async () => {
    const TOKEN_OF_RUN = "test-verify-token-0123456789abcdef0123456789abcdef";
    const config = { ...env, VERIFY_TOKEN: TOKEN_OF_RUN };
    const as = (method: string, path: string, json?: unknown, cookie?: string) =>
      Promise.resolve(
        app.fetch(
          new Request(`http://localhost${path}`, {
            method,
            headers: {
              ...(json === undefined ? {} : { "Content-Type": "application/json" }),
              ...(cookie === undefined ? { Authorization: `Bearer ${TOKEN_OF_RUN}` } : { Cookie: cookie }),
            },
            body: json === undefined ? undefined : JSON.stringify(json),
          }),
          config,
        ),
      );
    const signedIn = await as("POST", "/api/session/verification");
    expect(signedIn.status).toBe(200);
    const cookie = (signedIn.headers.getSetCookie().find((c) => c.startsWith("clearfea_verification=")) ?? "").split(";")[0] ?? "";
    const verificationId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'verification'").first<{ id: string }>())?.id ?? "";
    const own = await userProject(env.DB, verificationId);
    if (own === null) throw new Error("The user's project was not made.");
    const projectId = own.id;
    const geometryId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count)
       VALUES (?, ?, ?, 'bar.step', 100, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
    )
      .bind(geometryId, verificationId, projectId)
      .run();
    await repairSpaces(env.DB);
    await env.FILES.put(`owners/${verificationId}/geometries/${geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
    const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId, mesh: { size: { value: 5, unit: "mm" }, order: 1 } };
    const made = await as("POST", "/api/simulations", { geometryId, name: "V-26", spec }, cookie);
    expect(made.status, await made.clone().text()).toBe(201);
    const { simulation: created } = (await made.json()) as { simulation: { id: string } };
    expect((await as("POST", `/api/simulations/${created.id}/mesh`, undefined, cookie)).status).toBe(201);
    await runMesh(LINEAR);
    const started = await as("POST", `/api/simulations/${created.id}/runs`, undefined, cookie);
    expect(started.status, await started.clone().text()).toBe(201);
    expect(await solveJobs()).toBe(1);
  });

  const BONDED: Topology = {
    ...TOPOLOGY,
    bodies: [
      { tag: 1, volume: 5e-5, faces: [1, 2] },
      { tag: 2, volume: 5e-5, faces: [3] },
    ],
    faces: TOPOLOGY.faces.map((f) => ({ ...f, bodies: [f.tag === 3 ? 2 : 1] })),
    bondTolerance: 1e-4,
    bonds: [{ faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 5e-5, overlap: 0 }],
  };

  it("names the detection tolerance in the run's spec and reads each bond's unmatched nodes back from the run", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    await requestMesh(id);
    await runMesh();
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    const job = await claim("solve");
    const preparation = await env.DB.prepare("SELECT preparation_id AS id FROM simulations WHERE id = ?").bind(id).first<{ id: string }>();
    expect(job.params).toMatchObject({
      spec: {
        bonds: [{ faces: [2, 3], status: "detected" }],
        bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: preparation?.id, redetected: false },
      },
    });
    await upload(job, RUN_FILES);
    // The bond has a gap of 0.05 mm; 12 of its 40 slave nodes stand past the master face's edge.
    const bonds = [{ faces: [2, 3], slave: 3, nodes: 40, tied: 28, held: 0, shared: 0, unmatched: 12 }];
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, bonds } });
    const run = await readRun((await runOf(started)).id);
    expect(run.status).toBe("succeeded");
    expect(run.result?.bonds).toEqual(bonds);
  });

  async function prepareJobs(): Promise<number> {
    return (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'prepare'").first<{ n: number }>())?.n ?? -1;
  }

  it("re-detects the bonds at a wider tolerance and writes the pair it finds into the setup", async () => {
    const id = await simulation(fixture.mesh.size, { ...BONDED, bonds: [] });
    const asked = await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: alice, json: { tolerance: { value: 0.8, unit: "mm" } } });
    expect(asked.status, await asked.clone().text()).toBe(201);
    const { job: queued } = (await asked.json()) as { job: { id: string } };
    const job = await claim("prepare");
    expect(job.id).toBe(queued.id);
    expect(job.params).toEqual({ confirmedUnit: "mm", recipe: { version: 1, steps: [] }, preview: true, bondTolerance: 0.0008 });
    // Not yet finished: nothing to write.
    const early = await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } });
    expect(early.status).toBe(409);
    const found = { faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 5e-4, overlap: 0 };
    const result = {
      preview: true,
      scaling: 0.5,
      bodies: 2,
      faces: 3,
      edges: 0,
      size: 0.113,
      bbox: [0, 0, 0, 0.1, 0.05, 0.02],
      steps: [],
      bondTolerance: 0.0008,
      bonds: [found],
    };
    await complete(job.id, { status: "succeeded", result });
    const written = await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } });
    expect(written.status, await written.clone().text()).toBe(200);
    const view = validateSimulationResponse(await written.json());
    if (!view.ok) throw new Error(view.errors.join(" "));
    const preparation = await env.DB.prepare("SELECT preparation_id AS id FROM simulations WHERE id = ?").bind(id).first<{ id: string }>();
    expect(view.value.simulation.spec.bonds).toEqual([{ faces: [2, 3], status: "detected", area: 0.001, gap: 5e-4, overlap: 0 }]);
    expect(view.value.simulation.spec.bondDetection).toEqual({
      tolerance: { value: 0.8, unit: "mm" },
      preparationId: preparation?.id,
      redetected: true,
    });
    // The run ties the pair Re-detect found, at its tolerance.
    await requestMesh(id);
    await runMesh();
    expect((await startRun(id)).status).toBe(201);
    const solve = await claim("solve");
    expect(solve.params).toMatchObject({
      spec: { bonds: [{ faces: [2, 3], status: "detected" }], bondDetection: { tolerance: { value: 0.8, unit: "mm" }, redetected: true } },
    });
    // A saved setup keeps them; one that names another preparation is refused.
    const spec = view.value.simulation.spec;
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: spec })).status).toBe(200);
    const elsewhere = { ...spec, bondDetection: { ...spec.bondDetection, preparationId: "another" } };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: elsewhere })).status).toBe(400);
  });

  it("refuses a tolerance that is not a length, is zero, or reaches 1 % of the model, and queues nothing", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    for (const tolerance of [
      { value: 1, unit: "MPa" },
      { value: 0, unit: "mm" },
      { value: 1.2, unit: "mm" },
    ]) {
      const response = await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: alice, json: { tolerance } });
      expect(response.status).toBe(400);
    }
    expect(await prepareJobs()).toBe(0);
    expect((await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: bob, json: { tolerance: { value: 0.5, unit: "mm" } } })).status).toBe(404);
  });

  it("refuses to write a Re-detect job of another geometry, another user's or one that is not a Re-detect", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    const other = await simulation(fixture.mesh.size, BONDED);
    const asked = await call("POST", `/api/simulations/${other}/bonds/detect`, { cookie: alice, json: { tolerance: { value: 0.5, unit: "mm" } } });
    const { job } = (await asked.json()) as { job: { id: string } };
    expect((await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } })).status).toBe(404);
    expect((await call("PUT", `/api/simulations/${other}/bonds/detection`, { cookie: bob, json: { jobId: job.id } })).status).toBe(404);
    expect((await call("PUT", `/api/simulations/${other}/bonds/detection`, { cookie: alice, json: { jobId: "nope" } })).status).toBe(404);
    // A prepare job of the same geometry that re-detected nothing (a preparation's own) is hers,
    // and refused as such.
    const geometryId = (await getJob(env.DB, aliceId, job.id))?.targetId ?? null;
    const prepared = await createJob(env.DB, aliceId, "prepare", geometryId, { confirmedUnit: "mm", recipe: { version: 1, steps: [] }, preview: false });
    const notRedetect = await call("PUT", `/api/simulations/${other}/bonds/detection`, { cookie: alice, json: { jobId: prepared.id } });
    expect(notRedetect.status).toBe(409);
    expect(await notRedetect.json()).toEqual({ error: "That job prepared the geometry and did not re-detect its bonds. Use Re-detect's own job." });
  });

  it("keeps Re-detect's bonds and tolerance as Re-detect wrote them: a setup cannot set its own (second read)", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const preparation = await env.DB.prepare("SELECT preparation_id AS id FROM simulations WHERE id = ?").bind(id).first<{ id: string }>();
    const stored = read.value.simulation.spec;
    // A tolerance and a pair Re-detect never found, written by hand: refused.
    const forged = {
      ...stored,
      bonds: [{ faces: [1, 3], status: "detected" }],
      bondDetection: { tolerance: { value: 5000, unit: "mm" }, preparationId: preparation?.id, redetected: true },
    };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: forged })).status).toBe(400);
    const small = { ...forged, bondDetection: { ...forged.bondDetection, tolerance: { value: 0.5, unit: "mm" } } };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: small })).status).toBe(400);
    // A new setup with them: refused.
    const made = await call("POST", "/api/simulations", { cookie: alice, json: { geometryId: stored.geometryId, name: "forged", spec: forged } });
    expect(made.status).toBe(400);
    // After a real Re-detect, the setup saves with a pair's review changed, and not with a pair added.
    const asked = await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: alice, json: { tolerance: { value: 0.8, unit: "mm" } } });
    expect(asked.status).toBe(201);
    const job = await claim("prepare");
    const found = { faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 5e-4, overlap: 0 };
    const result = { preview: true, scaling: 0.5, bodies: 2, faces: 3, edges: 0, size: 0.113, bbox: [0, 0, 0, 0.1, 0.05, 0.02], steps: [], bondTolerance: 0.0008, bonds: [found] };
    await complete(job.id, { status: "succeeded", result });
    const written = validateSimulationResponse(await (await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } })).json());
    if (!written.ok) throw new Error(written.errors.join(" "));
    const redetected = written.value.simulation.spec;
    const reviewed = { ...redetected, bonds: (redetected.bonds ?? []).map((b) => ({ ...b, status: "accepted" as const })) };
    const ok = await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: reviewed });
    expect(ok.status, await ok.clone().text()).toBe(200);
    const added = { ...reviewed, bonds: [...(reviewed.bonds ?? []), { faces: [1, 3], status: "detected" as const }] };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: added })).status).toBe(400);
    const wider = { ...reviewed, bondDetection: { ...reviewed.bondDetection, tolerance: { value: 50, unit: "mm" } } };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: wider })).status).toBe(400);
  });

  // Swap sides (SPEC 7.1 UX items 2 and 3; M20.27, ADR-255): a bond may name the face that follows.
  const TWO_BONDS: Topology = {
    ...BONDED,
    bonds: [
      { faces: [1, 3], bodies: [1, 2], area: 0.001, gap: 0, overlap: 0 },
      { faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 0, overlap: 0 },
    ],
  };

  async function storedSpec(id: string): Promise<SimulationSpec> {
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    return read.value.simulation.spec;
  }

  it("saves the face a swapped bond names and freezes it into the run's spec; a bond left alone names none", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    const stored = await storedSpec(id);
    const swapped = { ...stored, bonds: [{ faces: [2, 3], status: "detected", slave: 2 }] };
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: swapped });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect((await storedSpec(id)).bonds).toEqual([{ faces: [2, 3], status: "detected", slave: 2 }]);
    await requestMesh(id);
    await runMesh();
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    const job = await claim("solve");
    expect((job.params as { spec: SimulationSpec }).spec.bonds).toEqual([{ faces: [2, 3], status: "detected", slave: 2 }]);
    const made = await runOf(started);
    expect(made.spec.bonds).toEqual([{ faces: [2, 3], status: "detected", slave: 2 }]);
    await upload(job, RUN_FILES);
    // The worker's count of a bond tied by choice names the face the finer-side rule would have picked.
    const bonds = [{ faces: [2, 3], slave: 2, nodes: 40, tied: 40, held: 0, shared: 0, unmatched: 0, finer: 3 }];
    await complete(job.id, { status: "succeeded", result: { ...SOLVED, bonds } });
    expect((await readRun(made.id)).result?.bonds).toEqual(bonds);
    // A setup that names no side sends the worker exactly the bond it sent before M20.27.
    const plain = await simulation(fixture.mesh.size, BONDED);
    await requestMesh(plain);
    await runMesh();
    expect((await startRun(plain)).status).toBe(201);
    const next = await claim("solve");
    expect((next.params as { spec: SimulationSpec }).spec.bonds).toEqual([{ faces: [2, 3], status: "detected" }]);
  });

  it("refuses a setup whose bond names a face that is not one of its two", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    const stored = await storedSpec(id);
    const wrong = { ...stored, bonds: [{ faces: [2, 3], status: "detected", slave: 1 }] };
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: wrong });
    expect(saved.status).toBe(400);
    expect(((await saved.json()) as { error: string }).error).toContain("names face 1 as the face that follows, which is neither of its faces");
  });

  it("refuses a run whose setup has one face follow in two bonds, before a job or a run exists", async () => {
    const id = await simulation(fixture.mesh.size, TWO_BONDS);
    const stored = await storedSpec(id);
    const twice = {
      ...stored,
      bonds: [
        { faces: [1, 3], status: "accepted", slave: 3 },
        { faces: [2, 3], status: "detected", slave: 3 },
      ],
    };
    // The setup is saved as the user left it: the Error is the run's, said in the panel.
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: twice })).status).toBe(200);
    await requestMesh(id);
    await runMesh();
    const refused = await startRun(id);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe(
      "The setup is not ready to run. Face 3 of body 2 is set to follow the other face in 2 bonds (faces 1 and 3, faces 2 and 3). A face may follow one face only, since each of its nodes can be tied once. Under Connections, leave it following in one of these bonds: swap the sides of the others, set them back to Automatic, or remove them.",
    );
    expect(await solveJobs()).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM runs").first<{ n: number }>())?.n).toBe(0);
    // Swapping one of the two lets the run start.
    const fixed = { ...twice, bonds: [twice.bonds[0], { ...twice.bonds[1], slave: 2 }] };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: fixed })).status).toBe(200);
    // (The mesh is the setup's still: bonds are no part of the mesh request.)
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    expect(await solveJobs()).toBe(1);
    // Both sides left to the finer-side rule start too: which face follows is the mesh's then.
    const automatic = await simulation(fixture.mesh.size, TWO_BONDS);
    await requestMesh(automatic);
    await runMesh();
    const job = await claim("solve");
    await upload(job, RUN_FILES);
    await complete(job.id, { status: "succeeded", result: SOLVED });
    expect((await startRun(automatic)).status).toBe(201);
  });

  it("lets a setup change a pair's side after Re-detect, as it may its review, and Re-detect again keeps it", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    const found = { faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 5e-4, overlap: 0 };
    const result = { preview: true, scaling: 0.5, bodies: 2, faces: 3, edges: 0, size: 0.113, bbox: [0, 0, 0, 0.1, 0.05, 0.02], steps: [], bondTolerance: 0.0008, bonds: [found] };
    const redetect = async () => {
      const asked = await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: alice, json: { tolerance: { value: 0.8, unit: "mm" } } });
      expect(asked.status).toBe(201);
      const job = await claim("prepare");
      await complete(job.id, { status: "succeeded", result });
      const written = await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } });
      expect(written.status, await written.clone().text()).toBe(200);
    };
    await redetect();
    const redetected = await storedSpec(id);
    const swapped = { ...redetected, bonds: (redetected.bonds ?? []).map((b) => ({ ...b, slave: 2 })) };
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: swapped });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect((await storedSpec(id)).bonds).toEqual([{ faces: [2, 3], status: "detected", area: 0.001, gap: 5e-4, overlap: 0, slave: 2 }]);
    await redetect();
    expect((await storedSpec(id)).bonds).toEqual([{ faces: [2, 3], status: "detected", area: 0.001, gap: 5e-4, overlap: 0, slave: 2 }]);
    // Back to Automatic: the field leaves the stored pair.
    const automatic = { ...redetected };
    expect((await call("PUT", `/api/simulations/${id}/spec`, { cookie: alice, json: automatic })).status).toBe(200);
    expect((await storedSpec(id)).bonds).toEqual(redetected.bonds);
  });

  it("refuses a Re-detect whose pairs name faces of other bodies, or an older worker's answer without bonds (second read)", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    const result = { preview: true, scaling: 0.5, bodies: 2, faces: 3, edges: 0, size: 0.113, bbox: [0, 0, 0, 0.1, 0.05, 0.02], steps: [], bondTolerance: 0.0008 };
    for (const answer of [{ ...result, bonds: [{ faces: [2, 3], bodies: [2, 1], area: 0.001, gap: 5e-4, overlap: 0 }] }, result]) {
      await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: alice, json: { tolerance: { value: 0.8, unit: "mm" } } });
      const job = await claim("prepare");
      await complete(job.id, { status: "succeeded", result: answer });
      const written = await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } });
      expect(written.status, await written.clone().text()).toBe(409);
    }
  });

  it("gives a copied project's re-detected setup the copy of its preparation, so it still saves (second read)", async () => {
    const id = await simulation(fixture.mesh.size, BONDED);
    await call("POST", `/api/simulations/${id}/bonds/detect`, { cookie: alice, json: { tolerance: { value: 0.8, unit: "mm" } } });
    const job = await claim("prepare");
    const found = { faces: [2, 3], bodies: [1, 2], area: 0.001, gap: 5e-4, overlap: 0 };
    const result = { preview: true, scaling: 0.5, bodies: 2, faces: 3, edges: 0, size: 0.113, bbox: [0, 0, 0, 0.1, 0.05, 0.02], steps: [], bondTolerance: 0.0008, bonds: [found] };
    await complete(job.id, { status: "succeeded", result });
    expect((await call("PUT", `/api/simulations/${id}/bonds/detection`, { cookie: alice, json: { jobId: job.id } })).status).toBe(200);
    const project = await env.DB.prepare("SELECT project_id AS id FROM simulations WHERE id = ?").bind(id).first<{ id: string }>();
    const copied = await call("POST", `/api/projects/${project?.id}/duplicate`, { cookie: alice, json: { name: "Copy" } });
    expect(copied.status, await copied.clone().text()).toBe(201);
    const copy = await env.DB.prepare("SELECT id, preparation_id AS preparation FROM simulations WHERE id != ? ORDER BY created_at DESC LIMIT 1")
      .bind(id)
      .first<{ id: string; preparation: string }>();
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${copy?.id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    expect(read.value.simulation.spec.bondDetection?.preparationId).toBe(copy?.preparation);
    const saved = await call("PUT", `/api/simulations/${copy?.id}/spec`, { cookie: alice, json: read.value.simulation.spec });
    expect(saved.status, await saved.clone().text()).toBe(200);
  });
});

describe("the solver's threads (M23.4a, ADR-321 reading 8, ADR-324)", () => {
  const TOKEN_OF_RUN = "test-verify-token-0123456789abcdef0123456789abcdef";

  async function solveJobs(): Promise<number> {
    return (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'solve'").first<{ n: number }>())?.n ?? -1;
  }

  /** Signs in as the verification account and makes a meshed simulation of its own; returns a caller with its cookie. */
  async function verificationSimulation(): Promise<{ id: string; run: (json?: unknown) => Promise<Response> }> {
    const config = { ...env, VERIFY_TOKEN: TOKEN_OF_RUN };
    const as = (method: string, path: string, json?: unknown, cookie?: string) =>
      Promise.resolve(
        app.fetch(
          new Request(`http://localhost${path}`, {
            method,
            headers: {
              ...(json === undefined ? {} : { "Content-Type": "application/json" }),
              ...(cookie === undefined ? { Authorization: `Bearer ${TOKEN_OF_RUN}` } : { Cookie: cookie }),
            },
            body: json === undefined ? undefined : JSON.stringify(json),
          }),
          config,
        ),
      );
    const signedIn = await as("POST", "/api/session/verification");
    expect(signedIn.status).toBe(200);
    const cookie = (signedIn.headers.getSetCookie().find((c) => c.startsWith("clearfea_verification=")) ?? "").split(";")[0] ?? "";
    const verificationId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'verification'").first<{ id: string }>())?.id ?? "";
    const own = await userProject(env.DB, verificationId);
    if (own === null) throw new Error("The user's project was not made.");
    const geometryId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count)
       VALUES (?, ?, ?, 'block.step', 100, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
    )
      .bind(geometryId, verificationId, own.id)
      .run();
    await repairSpaces(env.DB);
    await env.FILES.put(`owners/${verificationId}/geometries/${geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
    const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId, solver: "pastix" as const };
    const made = await as("POST", "/api/simulations", { geometryId, name: "Benchmark", spec }, cookie);
    expect(made.status, await made.clone().text()).toBe(201);
    const { simulation: created } = (await made.json()) as { simulation: { id: string } };
    expect((await as("POST", `/api/simulations/${created.id}/mesh`, undefined, cookie)).status).toBe(201);
    await runMesh();
    return { id: created.id, run: (json?: unknown) => as("POST", `/api/simulations/${created.id}/runs`, json, cookie) };
  }

  it("refuses a thread count from any account but the verification account, before anything is queued", async () => {
    const id = await meshed();
    const response = await startRun(id, alice, { threads: 2 });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: string }).error).toBe(THREADS_REFUSED);
    expect(await solveJobs()).toBe(0);
    // Without it the run is queued as before, and its job names no count: one thread.
    expect((await startRun(id)).status).toBe(201);
    const job = await claim("solve");
    expect(job.params).not.toHaveProperty("threads");
  });

  it("carries the verification account's thread count into the solve job, within its machine size's cores", async () => {
    const { run } = await verificationSimulation();
    // The schema's bounds (SPEC 10.2: at most 8), then the machine size's cores.
    expect((await run({ threads: 0 })).status).toBe(400);
    expect((await run({ threads: 9 })).status).toBe(400);
    const overCores = await run({ threads: 3, machineSize: "small" });
    expect(overCores.status).toBe(400);
    expect(((await overCores.json()) as { error: string }).error).toBe(
      "The small machine size has 2 cores, so a run on it may have at most 2 solver threads.",
    );
    expect(await solveJobs()).toBe(0);
    const started = await run({ threads: 2, machineSize: "small" });
    expect(started.status, await started.clone().text()).toBe(201);
    const job = await claim("solve");
    expect(job.params).toMatchObject({ threads: 2, machine: { size: "small", cores: 2 }, spec: { solver: "pastix" } });
    const params = validateSolveParams(job.params);
    expect(params.ok, params.ok ? "" : params.errors.join(" ")).toBe(true);
  });
});
