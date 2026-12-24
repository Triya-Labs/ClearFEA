// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ClaimResponse,
  type MeshResult,
  type MeshView,
  type SimulationSpec,
  type Topology,
  validateClaimResponse,
  validateMeshResponse,
  validateSimulationMeshResponse,
  validateSimulationMeshesResponse,
  validateSimulationResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getJob } from "../src/db/jobs";
import { findReusableMesh } from "../src/db/meshes";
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
  quality: { shapeMin: 0.21, shapeMean: 0.74, shapeHistogram: [0, 0, 3, 40, 200, 500, 900, 1300, 900, 157], jacobianMin: 0.93 },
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
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM jobs"),
  ]);
  // The seed's play-money grants (ADR-080), so meshing is not refused for want of funds.
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
});

/** A ready geometry of alice's, imported at scaling 0.5, with its topology.json stored. */
async function geometryRow(): Promise<string> {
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
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/model.step`, "ISO-10303-21;");
  return id;
}

/** Alice's simulation with the fixture's spec, or with a different mesh size or mesh settings. */
async function simulation(
  size: SimulationSpec["mesh"]["size"] = fixture.mesh.size,
  settings: Partial<SimulationSpec["mesh"]> = {},
  geometry?: string,
): Promise<string> {
  const geometryId = geometry ?? (await geometryRow());
  const spec = {
    ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec),
    geometryId,
    mesh: { size, ...settings },
  };
  const response = await call("POST", "/api/simulations", {
    json: { geometryId, name: "Static structural", spec },
    cookie: alice,
  });
  expect(response.status).toBe(201);
  const body = validateSimulationResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.simulation.id;
}

async function requestMesh(simulationId: string, cookie = alice): Promise<Response> {
  return call("POST", `/api/simulations/${simulationId}/mesh`, { cookie });
}

async function meshOf(response: Response): Promise<MeshView> {
  const body = validateMeshResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.mesh;
}

async function currentMesh(simulationId: string, cookie = alice): Promise<MeshView | null> {
  const response = await call("GET", `/api/simulations/${simulationId}/mesh`, { cookie });
  expect(response.status).toBe(200);
  const body = validateSimulationMeshResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.mesh;
}

async function geometryOf(simulationId: string): Promise<string> {
  const row = await env.DB.prepare("SELECT geometry_id AS g FROM simulations WHERE id = ?").bind(simulationId).first<{ g: string }>();
  return row?.g ?? "";
}

/** Saves the simulation's spec with other mesh settings. */
async function saveMesh(simulationId: string, mesh: Partial<SimulationSpec["mesh"]>): Promise<void> {
  const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${simulationId}`, { cookie: alice })).json());
  if (!read.ok) throw new Error(read.errors.join(" "));
  const spec = read.value.simulation.spec;
  const put = await call("PUT", `/api/simulations/${simulationId}/spec`, {
    json: { ...spec, mesh: { ...spec.mesh, ...mesh } },
    cookie: alice,
  });
  expect(put.status).toBe(200);
}

/** Rows of a table. */
async function count(table: "jobs" | "ledger_entries" | "meshes"): Promise<number> {
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}

async function claim(): Promise<ClaimResponse["job"]> {
  const response = await call("POST", "/internal/jobs/claim", {
    json: { workerId: "w1", jobTypes: ["mesh"] },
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

/** Plays the worker: claims the mesh job, uploads its outputs, reports success. A worker from
 * before M20.9c uploads no quality.bin. */
async function runMesh(
  result: MeshResult = RESULT,
  names: readonly string[] = ["mesh.bin", "display.bin", "quality.bin"],
): Promise<ClaimResponse["job"]> {
  const job = await claim();
  for (const name of names) {
    const put = await call("PUT", transferPath(job, name, "upload"), { raw: `${name} content`, token: TOKEN });
    expect(put.status).toBe(200);
  }
  await complete(job.id, { status: "succeeded", result });
  return job;
}

describe("requesting a mesh", () => {
  it("needs a mesh size in the saved setup", async () => {
    const id = await simulation(null);
    const response = await requestMesh(id);
    expect(response.status).toBe(409);
    expect((await response.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("Enter a global mesh size"),
    });
    expect(await currentMesh(id)).toBeNull();
  });

  it("queues a second-order mesh job with the size as entered and the geometry's scaling", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const response = await requestMesh(id);
    expect(response.status).toBe(201);
    const mesh = await meshOf(response);
    expect(mesh).toMatchObject({
      status: "meshing",
      size: { value: 4, unit: "mm" },
      order: 2,
      local: [],
      nodeCount: null,
      elementCount: null,
      quality: null,
    });
    expect(await currentMesh(id)).toEqual(mesh);

    const job = await claim();
    expect(job).toMatchObject({
      type: "mesh",
      targetId: mesh.id,
      params: { geometryId: mesh.geometryId, scaling: 0.5, size: { value: 4, unit: "mm" }, order: 2 },
    });
    expect(job.transfers.map((t) => `${t.direction} ${t.name}`)).toEqual([
      "download model.step",
      "download topology.json",
      "upload mesh.bin",
      "upload display.bin",
      "upload quality.bin",
    ]);
    const topology = await call("GET", transferPath(job, "topology.json", "download"), { token: TOKEN });
    expect(await topology.json()).toEqual(TOPOLOGY);
  });

  it("queues the element order and the local sizes of the saved setup (M2.8)", async () => {
    const id = await simulation(
      { value: 4, unit: "mm" },
      {
        order: 1,
        local: [{ id: "hole", name: "Hole", scope: "faces", tags: [3, 1], size: { value: 0.5, unit: "mm" } }],
      },
    );
    const mesh = await meshOf(await requestMesh(id));
    const local = [{ scope: "faces", tags: [1, 3], size: { value: 0.5, unit: "mm" } }];
    expect(mesh).toMatchObject({ order: 1, local });
    const job = await claim();
    expect(job.params).toMatchObject({ order: 1, local });
  });

  it("refuses to mesh with an unfinished local size", async () => {
    const id = await simulation(
      { value: 4, unit: "mm" },
      { local: [{ id: "edge", name: "Fillet edge", scope: "edges", tags: [], size: { value: 1, unit: "mm" } }] },
    );
    const response = await requestMesh(id);
    expect(response.status).toBe(409);
    expect((await response.json()) as { error: string }).toEqual({
      error:
        'Local mesh size "Fillet edge" is not finished. Give it edges and a size, or delete it, then generate the mesh.',
    });
  });

  it("refuses a second request while the mesh is being made", async () => {
    const id = await simulation();
    expect((await requestMesh(id)).status).toBe(201);
    const again = await requestMesh(id);
    expect(again.status).toBe(409);
    expect((await again.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("already being made"),
    });
  });

  it("answers another user's simulation like a missing one", async () => {
    const id = await simulation();
    expect((await requestMesh(id, bob)).status).toBe(404);
    expect((await call("GET", `/api/simulations/${id}/mesh`, { cookie: bob })).status).toBe(404);
    expect((await requestMesh(id, "")).status).toBe(401);
  });
});

describe("a finished mesh job", () => {
  it("makes the mesh ready with its counts and serves its display file", async () => {
    const id = await simulation();
    const requested = await meshOf(await requestMesh(id));
    const early = await call("GET", `/api/meshes/${requested.id}/display`, { cookie: alice });
    expect(early.status).toBe(409);

    await runMesh();
    const mesh = await currentMesh(id);
    expect(mesh).toMatchObject({
      id: requested.id,
      status: "ready",
      nodeCount: 7108,
      elementCount: 4000,
      quality: RESULT.quality,
      // A worker from before supports on edges reports no edges (ADR-105).
      edgesKept: false,
    });
    const display = await call("GET", `/api/meshes/${requested.id}/display`, { cookie: alice });
    expect(display.status).toBe(200);
    expect(new TextDecoder().decode(await display.arrayBuffer())).toBe("display.bin content");
    const stored = await env.FILES.get(`owners/${aliceId}/meshes/${requested.id}/mesh.bin`);
    expect(await stored?.text()).toBe("mesh.bin content");
  });

  it("says the mesh keeps its edges when the job reports them (ADR-105)", async () => {
    const id = await simulation();
    await requestMesh(id);
    await runMesh({ ...RESULT, edges: 24 });
    expect(await currentMesh(id)).toMatchObject({ status: "ready", edgesKept: true });
  });

  it("lets a request with other settings replace the simulation's mesh", async () => {
    const id = await simulation();
    const first = await meshOf(await requestMesh(id));
    await runMesh();
    await saveMesh(id, { size: { value: 3, unit: "mm" } });
    const response = await requestMesh(id);
    expect(response.status).toBe(201);
    const second = await meshOf(response);
    expect(second.id).not.toBe(first.id);
    expect((await currentMesh(id))?.id).toBe(second.id);
  });

  it("shows the worker's message when meshing failed because of the setup", async () => {
    const id = await simulation();
    const requested = await meshOf(await requestMesh(id));
    const job = await claim();
    await complete(job.id, {
      status: "failed",
      failureCategory: "user_fault",
      failureCause: "mesh_too_large",
      failureMessage: "Enter a mesh size of at least 0.656 mm.",
    });
    expect(await currentMesh(id)).toMatchObject({
      id: requested.id,
      status: "failed",
      problem: "Enter a mesh size of at least 0.656 mm.",
    });
    const display = await call("GET", `/api/meshes/${requested.id}/display`, { cookie: alice });
    expect(display.status).toBe(409);
  });

  it("keeps what stopped a failed mesh and serves it with the job and the project's jobs (SPEC 4.5, M20.9d)", async () => {
    const id = await simulation();
    const requested = await meshOf(await requestMesh(id));
    const job = await claim();
    const evidence = { situation: "size", bodies: [1], faces: [2, 3], edges: [], actions: ["local_size", "mesh_size"] };
    await complete(job.id, {
      status: "failed",
      failureCategory: "user_fault",
      failureCause: "mesh_too_large",
      failureMessage: "Body 1 would get about 3,300 elements.",
      failureEvidence: evidence,
    });
    const view = await call("GET", `/api/jobs/${job.id}`, { cookie: alice });
    expect(await view.json()).toMatchObject({ job: { id: job.id, status: "failed", failureEvidence: evidence } });
    const projectId = (await userProject(env.DB, aliceId))?.id;
    const listed = (await (await call("GET", `/api/projects/${projectId}/jobs`, { cookie: alice })).json()) as {
      jobs: { id: string; meshId?: string; failureEvidence?: unknown }[];
    };
    expect(listed.jobs.find((j) => j.id === job.id)).toMatchObject({ meshId: requested.id, failureEvidence: evidence });
    // The mesh itself says why, as before.
    expect((await currentMesh(id))?.problem).toBe("Body 1 would get about 3,300 elements.");
  });

  it("refuses evidence that is not the schema's, and shows none for a failure without it (M20.9d)", async () => {
    const id = await simulation();
    await requestMesh(id);
    const job = await claim();
    const wrong = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: {
        workerId: "w1",
        metering: { billableMs: 1 },
        status: "failed",
        failureCategory: "user_fault",
        failureCause: "mesh_too_large",
        failureEvidence: { situation: "somewhere", bodies: [], faces: [], edges: [], actions: [] },
      },
      token: TOKEN,
    });
    expect(wrong.status).toBe(400);
    // A failed mesh job without evidence, from a worker of before, shows none.
    await complete(job.id, { status: "failed", failureCategory: "platform_fault", failureCause: "crashed" });
    const view = (await (await call("GET", `/api/jobs/${job.id}`, { cookie: alice })).json()) as { job: Record<string, unknown> };
    expect(view.job.failureEvidence).toBeUndefined();
  });

  it("turns a success without its output files into a platform fault", async () => {
    const id = await simulation();
    await requestMesh(id);
    const job = await claim();
    await complete(job.id, { status: "succeeded", result: RESULT });
    expect(await getJob(env.DB, aliceId, job.id)).toMatchObject({
      status: "failed",
      failureCategory: "platform_fault",
      failureCause: "outputs_missing",
    });
    const mesh = await currentMesh(id);
    expect(mesh?.status).toBe("failed");
    expect(mesh?.problem).toContain("fault in ClearFEA, not in your setup (outputs_missing)");
  });

  it("advises another mesh, not the same one again, for a fault the same settings meet again (M24.39)", async () => {
    const id = await simulation();
    const failedWith = async (failureCause: string) => {
      await requestMesh(id);
      const job = await claim();
      await complete(job.id, { status: "failed", failureCategory: "platform_fault", failureCause });
      return (await currentMesh(id))?.problem;
    };
    for (const cause of ["handover_mismatch", "volume_unmeasured", "engine_crashed", "engine_error", "adapter_error"]) {
      expect(await failedWith(cause)).toBe(
        `Meshing stopped because of a fault in ClearFEA, not in your setup (${cause}). The same settings are likely to stop it at the same place again. ` +
          "Choose another fineness, or another method or volume algorithm, and generate the mesh; if that fails too, report it.",
      );
    }
    expect(await failedWith("topology_mismatch")).toMatch(/No mesh setting changes that\. Upload the file again/);
    // A fault of another kind may not come back.
    expect(await failedWith("crashed")).toMatch(/Generate the mesh again; if it fails again, report it\.$/);
  });

  it("refuses a result that is not a mesh result", async () => {
    const id = await simulation();
    await requestMesh(id);
    const job = await claim();
    await complete(job.id, { status: "succeeded", result: { elements: "many" } });
    expect((await currentMesh(id))?.problem).toContain("invalid_result");
  });
});

describe("meshing and solver time used (M18.4, SPEC 15.7 item 4)", () => {
  it("never refuses a new mesh for the solver time already used", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    await meshOf(await requestMesh(id));
    await runMesh();
    // A day's worth of use already on the ledger refuses nothing.
    await env.DB.prepare("UPDATE ledger_entries SET seconds = 86400").run();
    await saveMesh(id, { size: { value: 5, unit: "mm" } });
    expect((await requestMesh(id)).status).toBe(201);
    expect(await count("jobs")).toBe(2);
  });
});

describe("reusing a mesh by its settings hash (M2.10)", () => {
  it("reuses a ready mesh with the same settings without a new job or solver time", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const first = await requestMesh(id);
    expect(first.status).toBe(201);
    expect(validateMeshResponse(await first.clone().json())).toMatchObject({ ok: true, value: { reused: false } });
    const made = await meshOf(first);
    await runMesh();
    expect(await count("ledger_entries")).toBe(1);

    const again = await requestMesh(id);
    expect(again.status).toBe(200);
    const body = validateMeshResponse(await again.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value.reused).toBe(true);
    expect(body.value.mesh).toMatchObject({ id: made.id, status: "ready", elementCount: 4000 });
    expect(await count("jobs")).toBe(1);
    expect(await count("meshes")).toBe(1);
    expect(await count("ledger_entries")).toBe(1);
  });

  it("goes back to the earlier mesh when the settings are changed back", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const coarse = await meshOf(await requestMesh(id));
    await runMesh();
    await saveMesh(id, { size: { value: 2, unit: "mm" }, order: 1 });
    const fine = await meshOf(await requestMesh(id));
    expect(fine.id).not.toBe(coarse.id);
    await runMesh();

    await saveMesh(id, { size: { value: 4, unit: "mm" }, order: 2 });
    const back = await requestMesh(id);
    expect(back.status).toBe(200);
    expect((await meshOf(back)).id).toBe(coarse.id);
    expect((await currentMesh(id))?.id).toBe(coarse.id);
    expect(await count("jobs")).toBe(2);
  });

  it("counts local sizes and a size typed in another unit as other settings", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const plain = await meshOf(await requestMesh(id));
    await runMesh();
    await saveMesh(id, { size: { value: 0.4, unit: "cm" } });
    const cm = await meshOf(await requestMesh(id));
    expect(cm.id).not.toBe(plain.id);
    await runMesh();
    await saveMesh(id, {
      size: { value: 4, unit: "mm" },
      local: [{ id: "hole", name: "Hole", scope: "faces", tags: [2], size: { value: 1, unit: "mm" } }],
    });
    const local = await requestMesh(id);
    expect(local.status).toBe(201);
    expect((await meshOf(local)).id).not.toBe(plain.id);
  });

  it("shares a mesh between simulations of the same geometry, even while it is being made", async () => {
    const first = await simulation({ value: 4, unit: "mm" });
    const geometryId = await geometryOf(first);
    const second = await simulation({ value: 4, unit: "mm" }, {}, geometryId);
    const made = await meshOf(await requestMesh(first));
    const shared = await requestMesh(second);
    expect(shared.status).toBe(200);
    expect(await meshOf(shared)).toMatchObject({ id: made.id, status: "meshing" });
    await runMesh();
    expect(await currentMesh(second)).toMatchObject({ id: made.id, status: "ready" });
    expect(await count("jobs")).toBe(1);

    // Another geometry with the same settings is another mesh.
    const other = await simulation({ value: 4, unit: "mm" });
    expect((await requestMesh(other)).status).toBe(201);
  });

  it("does not reuse a failed mesh, so asking again retries it", async () => {
    const id = await simulation();
    const failed = await meshOf(await requestMesh(id));
    const job = await claim();
    await complete(job.id, { status: "failed", failureCategory: "platform_fault", failureCause: "crashed" });
    const retry = await requestMesh(id);
    expect(retry.status).toBe(201);
    expect((await meshOf(retry)).id).not.toBe(failed.id);
  });

  it("never finds another user's mesh", async () => {
    const id = await simulation();
    await requestMesh(id);
    const hash = await env.DB.prepare("SELECT settings_hash AS h, preparation_id AS p FROM meshes").first<{ h: string; p: string }>();
    expect(hash?.h).toMatch(/^[0-9a-f]{64}$/);
    const bobRow = await env.DB.prepare("SELECT id FROM users WHERE login = 'bob'").first<{ id: string }>();
    expect(await findReusableMesh(env.DB, bobRow?.id ?? "", hash?.p ?? "", hash?.h ?? "")).toBeNull();
    expect(await findReusableMesh(env.DB, aliceId, hash?.p ?? "", hash?.h ?? "")).not.toBeNull();
  });
});

describe("a mesh belongs to a preparation (M20.4b, ADR-223)", () => {
  /** A second preparation of the simulation's geometry, made by hand as a prepare job's result will be. */
  async function secondPreparation(simulationId: string, folder: string | null = null): Promise<string> {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, folder)
       SELECT ?, owner_id, space_id, geometry_id, 2, '{"version":1,"steps":[]}', ? FROM simulations WHERE id = ?`,
    )
      .bind(id, folder, simulationId)
      .run();
    return id;
  }
  const preparationOf = async (table: "meshes" | "simulations", id: string) =>
    (await env.DB.prepare(`SELECT preparation_id AS p FROM ${table} WHERE id = ?`).bind(id).first<{ p: string | null }>())?.p;
  const moveTo = (simulationId: string, preparationId: string) =>
    env.DB.prepare("UPDATE simulations SET preparation_id = ? WHERE id = ?").bind(preparationId, simulationId).run();

  it("is made from the simulation's preparation", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const made = await meshOf(await requestMesh(id));
    const preparation = await preparationOf("simulations", id);
    expect(preparation).toEqual(expect.any(String));
    expect(await preparationOf("meshes", made.id)).toBe(preparation);
    // A first preparation's job names it and reads the geometry's own files.
    const job = await claim();
    expect(job.params).toMatchObject({ preparationId: preparation });
    expect(job.params).not.toHaveProperty("preparationFolder");
    expect(job.transfers.map((t) => t.name).slice(0, 2)).toEqual(["model.step", "topology.json"]);
  });

  it("is reused only on the same preparation, and is out of date for a run on another", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const imported = await preparationOf("simulations", id);
    const first = await meshOf(await requestMesh(id));
    await runMesh();
    expect((await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice })).status).toBe(200);

    // The simulation is set up on another preparation of the same geometry: its mesh no longer runs.
    const prepared = await secondPreparation(id);
    await moveTo(id, prepared);
    const estimate = await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice });
    expect(estimate.status).toBe(409);
    expect(await estimate.json()).toEqual({
      error: "The model was prepared again after the mesh was made. Generate the mesh again, then run.",
    });

    // The same settings on the other preparation make another mesh, with a job of its own.
    const again = await requestMesh(id);
    expect(again.status).toBe(201);
    const second = await meshOf(again);
    expect(second.id).not.toBe(first.id);
    expect(await preparationOf("meshes", second.id)).toBe(prepared);
    await runMesh();
    expect(await count("jobs")).toBe(2);

    // Back on the model as imported, its own mesh is reused.
    await moveTo(id, imported ?? "");
    const back = await requestMesh(id);
    expect(back.status).toBe(200);
    expect((await meshOf(back)).id).toBe(first.id);
    expect(await count("jobs")).toBe(2);
  });

  it("is made from a recipe's preparation's own model.brep and topology.json (M20.3c's folder)", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const folder = "preparations/prepare-job-1";
    const prepared = await secondPreparation(id, folder);
    const row = await env.DB.prepare("SELECT geometry_id AS g FROM simulations WHERE id = ?").bind(id).first<{ g: string }>();
    const geometryId = row?.g ?? "";
    const own = { ...TOPOLOGY, bodies: [...TOPOLOGY.bodies, { tag: 2, volume: 1e-4, faces: [] }] };
    await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/${folder}/topology.json`, JSON.stringify(own));
    await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/${folder}/model.brep`, "DBRep_DrawableShape");
    await moveTo(id, prepared);

    await meshOf(await requestMesh(id));
    const job = await claim();
    expect(job.params).toMatchObject({ geometryId, preparationId: prepared, preparationFolder: folder });
    expect(job.transfers.map((t) => `${t.direction} ${t.name}`)).toEqual([
      "download model.brep",
      "download topology.json",
      "upload mesh.bin",
      "upload display.bin",
      "upload quality.bin",
    ]);
    const topology = await call("GET", transferPath(job, "topology.json", "download"), { token: TOKEN });
    expect(await topology.json()).toEqual(own);
    const model = await call("GET", transferPath(job, "model.brep", "download"), { token: TOKEN });
    expect(await model.text()).toBe("DBRep_DrawableShape");
  });

  it("is never reused for a simulation that earlier code made without a preparation", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    await meshOf(await requestMesh(id));
    await runMesh();
    await env.DB.prepare("UPDATE simulations SET preparation_id = NULL WHERE id = ?").bind(id).run();
    const again = await requestMesh(id);
    expect(again.status).toBe(201);
    expect(await preparationOf("meshes", (await meshOf(again)).id)).toBeNull();
  });

  it("is out of date when it names no preparation and the simulation moved onto a recipe's (ADR-228)", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const made = await meshOf(await requestMesh(id));
    await runMesh();
    // A mesh whose preparation is not known (made before preparations, or its row gone) still
    // runs while the simulation is on the model as imported.
    await env.DB.prepare("UPDATE meshes SET preparation_id = NULL WHERE id = ?").bind(made.id).run();
    expect((await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice })).status).toBe(200);
    // Once it is set up on a recipe's preparation, whose tags are others, the mesh no longer runs.
    await moveTo(id, await secondPreparation(id, "preparations/prepare-job-1"));
    const estimate = await call("GET", `/api/simulations/${id}/estimate`, { cookie: alice });
    expect(estimate.status).toBe(409);
    expect(await estimate.json()).toEqual({
      error: "The model was prepared again after the mesh was made. Generate the mesh again, then run.",
    });
  });
});

describe("reading a mesh", () => {
  it("serves the mesh itself and each element's quality (M20.9c)", async () => {
    const id = await simulation();
    const mesh = await meshOf(await requestMesh(id));
    for (const part of ["volume", "quality"]) {
      expect((await call("GET", `/api/meshes/${mesh.id}/${part}`, { cookie: alice })).status, part).toBe(409);
    }
    await runMesh();
    const volume = await call("GET", `/api/meshes/${mesh.id}/volume`, { cookie: alice });
    expect(volume.status).toBe(200);
    expect(await volume.text()).toBe("mesh.bin content");
    const quality = await call("GET", `/api/meshes/${mesh.id}/quality`, { cookie: alice });
    expect(quality.status).toBe(200);
    expect(await quality.text()).toBe("quality.bin content");
    for (const part of ["volume", "quality"]) {
      expect((await call("GET", `/api/meshes/${mesh.id}/${part}`, { cookie: bob })).status, part).toBe(404);
    }
  });

  it("says to generate the mesh again when it was made before each element's quality was kept", async () => {
    const id = await simulation();
    const mesh = await meshOf(await requestMesh(id));
    await runMesh(RESULT, ["mesh.bin", "display.bin"]);
    const quality = await call("GET", `/api/meshes/${mesh.id}/quality`, { cookie: alice });
    expect(quality.status).toBe(404);
    expect(((await quality.json()) as { error: string }).error).toContain("generate the mesh again");
    expect((await call("GET", `/api/meshes/${mesh.id}/volume`, { cookie: alice })).status).toBe(200);
  });

  it("answers another user's mesh like a missing one", async () => {
    const id = await simulation();
    const mesh = await meshOf(await requestMesh(id));
    await runMesh();
    expect((await call("GET", `/api/meshes/${mesh.id}`, { cookie: alice })).status).toBe(200);
    expect((await call("GET", `/api/meshes/${mesh.id}`, { cookie: bob })).status).toBe(404);
    expect((await call("GET", `/api/meshes/${mesh.id}/display`, { cookie: bob })).status).toBe(404);
  });
});

describe("named meshes (M15.2)", () => {
  /** Alice's simulation with two named meshes, Coarse (chosen, 5 mm) and Fine (2 mm, first order). */
  async function twoMeshes(): Promise<string> {
    const geometryId = await geometryRow();
    const coarse = { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" } };
    const fine = { id: "mesh-2", name: "Fine", size: { value: 2, unit: "mm" }, order: 1 as const, local: [] };
    const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId, mesh: coarse, meshes: [coarse, fine] };
    const response = await call("POST", "/api/simulations", { json: { geometryId, name: "Static structural", spec }, cookie: alice });
    expect(response.status, await response.clone().text()).toBe(201);
    const body = validateSimulationResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.simulation.id;
  }

  async function listed(simulationId: string) {
    const response = await call("GET", `/api/simulations/${simulationId}/meshes`, { cookie: alice });
    expect(response.status).toBe(200);
    const body = validateSimulationMeshesResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.meshes;
  }

  it("makes the named mesh asked for, lists each with its latest mesh, and keeps the chosen one for runs", async () => {
    const id = await twoMeshes();
    expect((await listed(id)).map((m) => [m.meshId, m.mesh])).toEqual([
      ["mesh-1", null],
      ["mesh-2", null],
    ]);
    const response = await call("POST", `/api/simulations/${id}/mesh`, { json: { meshId: "mesh-2" }, cookie: alice });
    expect(response.status).toBe(201);
    const fine = await meshOf(response);
    expect(fine).toMatchObject({ size: { value: 2, unit: "mm" }, order: 1, status: "meshing" });
    const meshes = await listed(id);
    expect(meshes[1]).toMatchObject({ meshId: "mesh-2", mesh: { id: fine.id }, wait: { status: "queued" } });
    expect(meshes[0]?.mesh).toBeNull();
    // The mesh a run uses is still Coarse, which has none yet.
    expect(await currentMesh(id)).toBeNull();
    // One mesh of a simulation is made at a time.
    const again = await requestMesh(id);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: expect.stringContaining("already being made") });
    await runMesh({ ...RESULT, order: 1 });
    const coarse = await meshOf(await requestMesh(id));
    expect(coarse).toMatchObject({ size: { value: 5, unit: "mm" }, order: 2 });
    expect((await listed(id)).map((m) => m.mesh?.id)).toEqual([coarse.id, fine.id]);
    expect((await currentMesh(id))?.id).toBe(coarse.id);
  });

  it("reuses a mesh of another named mesh with the same settings, and refuses an id the setup does not have", async () => {
    const id = await twoMeshes();
    const fine = await meshOf(await call("POST", `/api/simulations/${id}/mesh`, { json: { meshId: "mesh-2" }, cookie: alice }));
    await runMesh({ ...RESULT, order: 1 });
    // Coarse takes Fine's settings: the mesh made for Fine is reused for it.
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const spec = read.value.simulation.spec;
    const same = { id: "mesh-1", name: "Coarse", size: { value: 2, unit: "mm" }, order: 1 as const, local: [] };
    const put = await call("PUT", `/api/simulations/${id}/spec`, { json: { ...spec, mesh: same, meshes: [same, spec.meshes?.[1]] }, cookie: alice });
    expect(put.status, await put.clone().text()).toBe(200);
    const reused = await requestMesh(id);
    expect(reused.status).toBe(200);
    expect((await meshOf(reused)).id).toBe(fine.id);
    const missing = await call("POST", `/api/simulations/${id}/mesh`, { json: { meshId: "mesh-9" }, cookie: alice });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: expect.stringContaining('no mesh with the id "mesh-9"') });
  });

  it("refuses a setup whose chosen mesh is not one of its meshes", async () => {
    const id = await twoMeshes();
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const spec = read.value.simulation.spec;
    const put = await call("PUT", `/api/simulations/${id}/spec`, {
      json: { ...spec, mesh: { ...spec.mesh, size: { value: 7, unit: "mm" } } },
      cookie: alice,
    });
    expect(put.status).toBe(400);
    expect(await put.json()).toEqual({ error: expect.stringContaining("must be one of the simulation's meshes") });
  });
});

describe("the sizing set (M20.4c, ADR-226)", () => {
  const sizing = { preset: "mechanical" as const, fineness: 7 };
  const centre = { x: { value: 50, unit: "mm" }, y: { value: 25, unit: "mm" }, z: { value: 10, unit: "mm" } };

  async function column(meshId: string): Promise<string | null> {
    const row = await env.DB.prepare("SELECT sizing_set AS s FROM meshes WHERE id = ?").bind(meshId).first<{ s: string | null }>();
    return row?.s ?? null;
  }

  it("meshes from fineness without a global size, and the job and the mesh carry the set", async () => {
    const id = await simulation(null, {
      sizing,
      regions: [{ id: "r", name: "Around the hole", shape: "sphere", centre, radius: { value: 5, unit: "mm" }, size: { value: 1, unit: "mm" } }],
      gaps: [{ id: "g", name: "Slot", faces: [3, 1], cellsAcross: 4 }],
    });
    const response = await requestMesh(id);
    expect(response.status).toBe(201);
    const mesh = await meshOf(response);
    const set = {
      sizing: { ...sizing, curvature: true, proximity: true, cellsAcross: 1, algorithm: "automatic" },
      regions: [{ shape: "sphere", centre, radius: { value: 5, unit: "mm" }, size: { value: 1, unit: "mm" } }],
      gaps: [{ faces: [1, 3], cellsAcross: 4 }],
    };
    expect(mesh).toMatchObject({ size: null, ...set });
    expect(JSON.parse((await column(mesh.id)) ?? "null")).toEqual(set);
    const job = await claim();
    expect(job.params).toMatchObject({ size: null, ...set });
    expect(job.params).not.toHaveProperty("divisions");
    // Another fineness is another mesh; the first one is found again for the first fineness.
    await runMesh();
    await saveMesh(id, { sizing: { ...sizing, fineness: 8 } });
    const finer = await requestMesh(id);
    expect(finer.status).toBe(201);
    expect((await meshOf(finer)).id).not.toBe(mesh.id);
    await runMesh();
    await saveMesh(id, { sizing });
    const back = await requestMesh(id);
    expect(back.status).toBe(200);
    expect((await meshOf(back)).id).toBe(mesh.id);
  });

  it("leaves a mesh made without it as before: no new keys in its job, no set stored", async () => {
    const id = await simulation({ value: 4, unit: "mm" });
    const mesh = await meshOf(await requestMesh(id));
    expect(await column(mesh.id)).toBeNull();
    const job = await claim();
    for (const key of ["sizing", "divisions", "regions", "gaps"]) expect(job.params).not.toHaveProperty(key);
    expect(mesh).not.toHaveProperty("sizing");
  });

  it("refuses to mesh with an unfinished region, and without fineness or a size", async () => {
    const unfinished = await simulation(null, {
      sizing,
      regions: [{ id: "r", name: "Around the hole", shape: "box", centre, size: { value: 1, unit: "mm" } }],
    });
    const response = await requestMesh(unfinished);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toContain('Region "Around the hole" has no size along each axis');
    expect(await count("jobs")).toBe(0);
  });
});

describe("the method set (M20.8a, ADR-234)", () => {
  async function column(meshId: string): Promise<string | null> {
    const row = await env.DB.prepare("SELECT sizing_set AS s, quality AS q FROM meshes WHERE id = ?").bind(meshId).first<{ s: string | null }>();
    return row?.s ?? null;
  }

  it("asks for a sweep in the job, stores the set with the mesh and keeps each body's row", async () => {
    const id = await simulation({ value: 4, unit: "mm" }, {
      method: "automatic",
      bodyMethods: [{ id: "m", name: "Block", tags: [1], method: "swept", source: 2, target: null }],
      integration: "full",
    });
    const response = await requestMesh(id);
    expect(response.status).toBe(201);
    const mesh = await meshOf(response);
    const set = { method: "automatic", bodyMethods: [{ tags: [1], method: "swept", source: 2 }], throughThickness: 2 };
    expect(mesh).toMatchObject(set);
    expect(JSON.parse((await column(mesh.id)) ?? "null")).toEqual(set);
    const bodies = [
      {
        tag: 1,
        element: "C3D20" as const,
        elements: 400,
        sweep: {
          sourceFaces: [2],
          targetFaces: [3],
          layers: 10,
          sourceQuads: 40,
          sourceMethod: "mapped four-sided face",
          sourceJacobianMin: 1,
          sourceJacobianMedian: 1,
          volumeError: 0,
          straightened: 0,
        },
      },
    ];
    const job = await runMesh({ ...RESULT, quality: { ...RESULT.quality, bodies } });
    expect(job.params).toMatchObject(set);
    expect(job.params).not.toHaveProperty("integration");
    const read = await call("GET", `/api/simulations/${id}/mesh`, { cookie: alice });
    expect(((await read.json()) as { mesh: { quality: { bodies: unknown } } }).mesh.quality.bodies).toEqual(bodies);
    // The integration scheme changes the solver input, not the mesh: the same mesh is found again.
    await saveMesh(id, {
      size: { value: 4, unit: "mm" },
      method: "automatic",
      bodyMethods: [{ id: "m", name: "Block", tags: [1], method: "swept", source: 2, target: null }],
    });
    const again = await requestMesh(id);
    expect(again.status).toBe(200);
    expect((await meshOf(again)).id).toBe(mesh.id);
  });

  it("leaves a mesh of tetrahedra as before: no method in its job, no set stored", async () => {
    const id = await simulation({ value: 4, unit: "mm" }, {
      method: "tetrahedra",
      bodyMethods: [{ id: "m", name: "Block", tags: [1], method: "tetrahedra" }],
      throughThickness: 3,
      blocks: false,
    });
    const mesh = await meshOf(await requestMesh(id));
    expect(await column(mesh.id)).toBeNull();
    const job = await claim();
    for (const key of ["method", "bodyMethods", "throughThickness", "blocks"]) expect(job.params).not.toHaveProperty(key);
  });

  it("asks for Blocks off in the job and stores it with the mesh, which is another mesh than one with Blocks on (M20.8c)", async () => {
    const id = await simulation({ value: 4, unit: "mm" }, { method: "automatic", blocks: false });
    const response = await requestMesh(id);
    expect(response.status).toBe(201);
    const mesh = await meshOf(response);
    const set = { method: "automatic", throughThickness: 2, blocks: false };
    expect(mesh).toMatchObject(set);
    expect(JSON.parse((await column(mesh.id)) ?? "null")).toEqual(set);
    expect((await runMesh()).params).toMatchObject(set);
    // Blocks on is left out of the set, the job and the record, as before M20.8c, and is another mesh.
    await saveMesh(id, { size: { value: 4, unit: "mm" }, method: "automatic", blocks: true });
    const on = await requestMesh(id);
    expect(on.status).toBe(201);
    const other = await meshOf(on);
    expect(other.id).not.toBe(mesh.id);
    expect(other).not.toHaveProperty("blocks");
    expect(JSON.parse((await column(other.id)) ?? "null")).toEqual({ method: "automatic", throughThickness: 2 });
  });

  it("refuses a picked face that is not one of the body's", async () => {
    const geometry = await geometryRow();
    const response = await call("POST", "/api/simulations", {
      json: {
        geometryId: geometry,
        name: "Static structural",
        spec: {
          ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec),
          geometryId: geometry,
          mesh: { size: { value: 4, unit: "mm" }, bodyMethods: [{ id: "m", name: "Block", tags: [1], method: "swept", source: 99 }] },
        },
      },
      cookie: alice,
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain("picks face 99 as its source");
  });
});

describe("automatic repair (M20.9b, ADR-236)", () => {
  async function column(meshId: string): Promise<string | null> {
    const row = await env.DB.prepare("SELECT sizing_set AS s FROM meshes WHERE id = ?").bind(meshId).first<{ s: string | null }>();
    return row?.s ?? null;
  }

  it("asks for repair in the job, stores it with the mesh, and keeps the repair's record", async () => {
    const id = await simulation({ value: 4, unit: "mm" }, { repair: { mode: "automatic", targetSicn: 0.02 } });
    const response = await requestMesh(id);
    expect(response.status).toBe(201);
    const mesh = await meshOf(response);
    const set = { repair: { mode: "automatic", targetSicn: 0.02 } };
    expect(mesh).toMatchObject(set);
    expect(JSON.parse((await column(mesh.id)) ?? "null")).toEqual(set);
    const record = {
      mode: "automatic" as const,
      outcome: "improved" as const,
      target: { minSicn: 0.02 },
      tetrahedra: 4000,
      before: 12,
      after: 2,
      operators: [{ name: "collapse" as const, elements: 40, before: 12, after: 2, steps: 9, kept: true }],
      largestNodeMove: 4e-6,
      volumeChangePercent: 1e-5,
      lockedFaces: 0,
      without: { verdict: "warn" as const, failedElements: 0, warnedElements: 12 },
      notes: ["10 of 12 element(s) at or below the target were repaired."],
    };
    const job = await runMesh({ ...RESULT, quality: { ...RESULT.quality, repair: record } });
    expect(job.params).toMatchObject(set);
    const read = await call("GET", `/api/simulations/${id}/mesh`, { cookie: alice });
    expect(((await read.json()) as { mesh: { quality: { repair: unknown } } }).mesh.quality.repair).toEqual(record);
    // Another target is another mesh; repair off is another again, the mesh asked for before M20.9b.
    await saveMesh(id, { size: { value: 4, unit: "mm" }, repair: { mode: "automatic" } });
    expect((await requestMesh(id)).status).toBe(201);
    await runMesh();
    await saveMesh(id, { size: { value: 4, unit: "mm" }, repair: { mode: "off", targetSicn: 0.02 } });
    const off = await meshOf(await requestMesh(id));
    expect(await column(off.id)).toBeNull();
    const offJob = await claim();
    expect(offJob.params).not.toHaveProperty("repair");
  });
});
