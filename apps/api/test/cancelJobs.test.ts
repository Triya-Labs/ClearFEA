// SPDX-License-Identifier: AGPL-3.0-or-later
// Cancelling a mesh, an import and a preparation (M24.36, ADR-404), as a run is cancelled: a job
// still queued ends at once and counts nothing; one a worker has is asked to stop, and a mesh
// counts the time it used. What each leaves behind, what its owner is told, and that a cancelled
// mesh is given to no other simulation while its worker stops.

import {
  type ClaimResponse,
  type GeometryResponse,
  type ImportResult,
  type MeshResponse,
  type MeshResult,
  type PreparationListResponse,
  type PrepareJobResponse,
  type SimulationSpec,
  type Topology,
  type UsageJob,
  validateGeometryResponse,
  validateMeshResponse,
  validatePrepareJobResponse,
  validateSimulationMeshesResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmUnit, getGeometry } from "../src/db/geometries";
import { completeJob } from "../src/db/jobs";
import { recordOutcome } from "../src/jobs/outcome";
import { OPEN } from "./seam";

const TOKEN = "test-worker-token";
const STEP = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";

type Options = { json?: unknown; raw?: BodyInit; cookie?: string; token?: string };

function call(method: string, path: string, options: Options = {}): Promise<Response> {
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

async function json<T>(response: Response, status = 200): Promise<T> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as T;
}

const errorOf = async (response: Response, status: number) => (await json<{ error: string }>(response, status)).error;

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

let alice = "";
let bob = "";

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
});

beforeEach(async () => {
  await env.DB.batch(
    ["simulations", "meshes", "geometries", "ledger_entries", "jobs"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
});

/** One checked answer of each kind. */
function checked<T>(result: { ok: true; value: T } | { ok: false; errors: string[] }): T {
  if (!result.ok) throw new Error(result.errors.join(" "));
  return result.value;
}
const geometryAnswer = async (response: Response, status = 200): Promise<GeometryResponse> => checked(validateGeometryResponse(await json(response, status)));
const meshAnswer = async (response: Response, status = 200): Promise<MeshResponse> => checked(validateMeshResponse(await json(response, status)));
const prepareAnswer = async (response: Response, status = 200): Promise<PrepareJobResponse> => checked(validatePrepareJobResponse(await json(response, status)));

type Claimed = NonNullable<ClaimResponse["job"]>;

/** Plays the worker asking for a job of the types; null when none is queued. */
async function claim(...types: string[]): Promise<Claimed | null> {
  const response = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: types }, token: TOKEN });
  if (response.status === 204) return null;
  return (await json<{ job: Claimed | null }>(response)).job;
}

async function claimed(...types: string[]): Promise<Claimed> {
  const job = await claim(...types);
  if (job === null) throw new Error(`No ${types.join(" or ")} job is queued.`);
  return job;
}

const beat = async (jobId: string) =>
  (await json<{ action: string }>(await call("POST", `/internal/jobs/${jobId}/heartbeat`, { json: { workerId: "w1", stage: "working" }, token: TOKEN }))).action;

async function complete(jobId: string, body: Record<string, unknown>, billableMs = 12_300): Promise<void> {
  await json(await call("POST", `/internal/jobs/${jobId}/complete`, { json: { workerId: "w1", metering: { billableMs }, ...body }, token: TOKEN }));
}

async function store(job: Claimed, name: string, content: string): Promise<void> {
  const url = job.transfers.find((t) => t.name === name && t.direction === "upload")?.url;
  if (url === undefined) throw new Error(`The job is given no upload named ${name}.`);
  const parsed = new URL(url);
  expect((await call("PUT", parsed.pathname + parsed.search, { raw: content, token: TOKEN })).status).toBe(200);
}

const TOPOLOGY: Topology = {
  version: 1,
  size: 0.113,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
  scaling: 1,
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

/** An import's result: at the file's own unit, or at another one's scaling; `unit` null for a file that names none. */
function importResult(scaling = 1, unit: "mm" | null = "mm"): ImportResult {
  return {
    unit: { declared: null, detectedUnit: unit, problem: unit === null ? "The file names no length unit." : null, readingFactor: 0.001 },
    scaling,
    bodies: 1,
    faces: 3,
    size: 0.113 * scaling,
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    displayTriangles: 1200,
  };
}

const MESHED: MeshResult = {
  order: 2,
  nodes: 7108,
  elements: 4000,
  surfaceTriangles: 1720,
  quality: { shapeMin: 0.21, shapeMean: 0.74, shapeHistogram: [0, 0, 3, 40, 200, 500, 900, 1300, 900, 157], jacobianMin: 0.93 },
  software: { gmsh: "4.15.2", occt: "7.8.1" },
};

const upload = async () => geometryAnswer(await call("POST", "/api/geometries?name=bracket.step", { raw: STEP, cookie: alice }), 201);
const readGeometry = async (id: string) => geometryAnswer(await call("GET", `/api/geometries/${id}`, { cookie: alice }));
const cancelImport = (id: string, cookie = alice) => call("POST", `/api/geometries/${id}/cancel`, { cookie });
const setUnit = (id: string, unit: string) => call("POST", `/api/geometries/${id}/unit`, { json: { unit }, cookie: alice });

/** Plays the worker through the queued import. */
async function finishImport(result = importResult()): Promise<void> {
  const job = await claimed("import");
  await store(job, "topology.json", JSON.stringify({ ...TOPOLOGY, scaling: result.scaling }));
  await store(job, "display.bin", "display");
  await complete(job.id, { status: "succeeded", result });
}

/** A geometry of alice's, imported and with its unit confirmed. */
async function ready(): Promise<string> {
  const { geometry } = await upload();
  await finishImport();
  expect((await geometryAnswer(await setUnit(geometry.id, "mm"))).geometry.status).toBe("ready");
  return geometry.id;
}

async function simulationOn(geometryId: string): Promise<string> {
  const spec = { ...(structuredClone(fixture) as unknown as SimulationSpec), geometryId };
  const made = await call("POST", "/api/simulations", { json: { geometryId, name: "Static structural", spec }, cookie: alice });
  return (await json<{ simulation: { id: string } }>(made, 201)).simulation.id;
}

const requestMesh = (simulationId: string) => call("POST", `/api/simulations/${simulationId}/mesh`, { cookie: alice });
const readMesh = async (id: string) => (await meshAnswer(await call("GET", `/api/meshes/${id}`, { cookie: alice }))).mesh;
const cancelMesh = (id: string, cookie = alice) => call("POST", `/api/meshes/${id}/cancel`, { cookie });

/** The simulation's one named mesh as the workbench reads it. */
async function meshState(simulationId: string) {
  const listed = checked(validateSimulationMeshesResponse(await json(await call("GET", `/api/simulations/${simulationId}/meshes`, { cookie: alice }))));
  return listed.meshes[0];
}

const jobOf = (targetId: string) =>
  env.DB.prepare("SELECT id, status, stop_requested, billed_seconds, finished_at FROM jobs WHERE target_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .bind(targetId)
    .first<{ id: string; status: string; stop_requested: string | null; billed_seconds: number | null; finished_at: string | null }>();

const ledger = async () => (await env.DB.prepare("SELECT kind, seconds FROM ledger_entries").all<{ kind: string; seconds: number }>()).results;
const usageJobs = async () => (await json<{ usage: { jobs: UsageJob[] } }>(await call("GET", "/api/usage/jobs", { cookie: alice }))).usage.jobs;

describe("cancelling a mesh", () => {
  it("ends one that still waits at once, counting nothing, and lets the next job of the person start", async () => {
    const simulationId = await simulationOn(await ready());
    const made = await meshAnswer(await requestMesh(simulationId), 201);
    // The first answer already says that it waits, so no screen says it is being meshed.
    expect(made.wait).toMatchObject({ status: "queued", queuePosition: 1 });
    expect(made.wait).not.toHaveProperty("cancelling");

    const cancelled = await meshAnswer(await cancelMesh(made.mesh.id));
    expect(cancelled.mesh).toMatchObject({
      id: made.mesh.id,
      status: "cancelled",
      problem: "You cancelled the mesh before it was started, so no solver time was counted. Generate it again when you need it.",
    });
    expect(cancelled.wait).toBeUndefined();
    expect(await jobOf(made.mesh.id)).toMatchObject({ status: "cancelled", stop_requested: "cancelled", billed_seconds: 0 });
    expect(await claim("mesh")).toBeNull();
    expect(await ledger()).toEqual([]);
    expect(await usageJobs()).toMatchObject([{ type: "mesh", status: "cancelled", seconds: 0, notCounted: "cancelled_before_start" }]);
    // The workbench reads the same, and a second cancel has nothing to do.
    expect(await meshState(simulationId)).toMatchObject({ mesh: { status: "cancelled" } });
    expect(await meshState(simulationId)).not.toHaveProperty("wait");
    expect(await errorOf(await cancelMesh(made.mesh.id), 409)).toBe("The mesh is no longer being made, so there is nothing to cancel.");
    // Nothing runs on it, it has no files, and the same settings are meshed anew.
    expect(await errorOf(await call("POST", `/api/simulations/${simulationId}/runs`, { cookie: alice }), 409)).toMatch(/^Generate the mesh in the Mesh settings/);
    expect(await errorOf(await call("GET", `/api/meshes/${made.mesh.id}/display`, { cookie: alice }), 409)).toMatch(/^The mesh was cancelled/);
    const again = await meshAnswer(await requestMesh(simulationId), 201);
    expect(again).toMatchObject({ reused: false, mesh: { status: "meshing" } });
    expect(again.mesh.id).not.toBe(made.mesh.id);
  });

  it("asks the worker to stop one that is being made, and counts the time it used", async () => {
    const geometryId = await ready();
    const simulationId = await simulationOn(geometryId);
    const { mesh } = await meshAnswer(await requestMesh(simulationId), 201);
    const job = await claimed("mesh");
    expect(await beat(job.id)).toBe("continue");

    const asked = await meshAnswer(await cancelMesh(mesh.id));
    expect(asked).toMatchObject({ mesh: { status: "meshing", problem: null }, wait: { status: "running", cancelling: true } });
    expect((await meshState(simulationId))?.wait).toMatchObject({ cancelling: true });
    // Asking twice changes nothing.
    expect(await meshAnswer(await cancelMesh(mesh.id))).toMatchObject({ mesh: { status: "meshing" }, wait: { cancelling: true } });
    // Until the worker has stopped, the simulation makes no other mesh, and another simulation that
    // asks for the same settings is not given the one that is going.
    expect(await errorOf(await requestMesh(simulationId), 409)).toBe("The mesh you cancelled is still being stopped, which takes a few seconds. Try again then.");
    const other = await meshAnswer(await requestMesh(await simulationOn(geometryId)), 201);
    expect(other.mesh.id).not.toBe(mesh.id);

    expect(await beat(job.id)).toBe("cancel");
    await complete(job.id, { status: "stopped" });
    expect(await readMesh(mesh.id)).toMatchObject({
      status: "cancelled",
      problem: "You cancelled the mesh after 13 s. The time it used counts as solver time used. Generate it again when you need it.",
    });
    expect(await jobOf(mesh.id)).toMatchObject({ status: "cancelled", billed_seconds: 13 });
    expect(await ledger()).toEqual([{ kind: "use", seconds: 13 }]);
  });

  it("says that the time counts when a second cancel comes while the worker reports the first", async () => {
    const simulationId = await simulationOn(await ready());
    const { mesh } = await meshAnswer(await requestMesh(simulationId), 201);
    const { id } = await claimed("mesh");
    await json(await cancelMesh(mesh.id));
    // The worker's report between its two writes: the job has ended, and its mesh does not say so yet.
    const use = { counted: true, billableMs: 12_300, billedSeconds: 13 };
    const ended = await completeJob(env.DB, "w1", id, { status: "cancelled" }, 12_300, use, null);
    if (ended === null) throw new Error("The job was not completed.");
    const words = "You cancelled the mesh. The time it used counts as solver time used. Generate it again when you need it.";
    expect((await meshAnswer(await cancelMesh(mesh.id))).mesh).toMatchObject({ status: "cancelled", problem: words });
    await recordOutcome(env, ended, { status: "cancelled" }, use, OPEN);
    expect(await readMesh(mesh.id)).toMatchObject({ status: "cancelled", problem: words });
    expect(await ledger()).toEqual([{ kind: "use", seconds: 13 }]);
  });

  it("keeps a mesh that was finished before the worker saw the cancel", async () => {
    const simulationId = await simulationOn(await ready());
    const { mesh } = await meshAnswer(await requestMesh(simulationId), 201);
    const job = await claimed("mesh");
    await json(await cancelMesh(mesh.id));
    for (const name of ["mesh.bin", "display.bin", "quality.bin"]) await store(job, name, name);
    await complete(job.id, { status: "succeeded", result: MESHED });
    expect(await readMesh(mesh.id)).toMatchObject({ status: "ready", problem: null, elementCount: 4000 });
    // Its settings are reused from then on, although a stop was asked for.
    expect(await meshAnswer(await requestMesh(simulationId))).toMatchObject({ reused: true, mesh: { id: mesh.id, status: "ready" } });
    expect(await errorOf(await cancelMesh(mesh.id), 409)).toMatch(/nothing to cancel/);
  });

  it("ends a mesh that two simulations wait for in both", async () => {
    const geometryId = await ready();
    const [first, second] = [await simulationOn(geometryId), await simulationOn(geometryId)];
    const { mesh } = await meshAnswer(await requestMesh(first), 201);
    const shared = await meshAnswer(await requestMesh(second));
    expect(shared).toMatchObject({ reused: true, mesh: { id: mesh.id }, wait: { status: "queued" } });
    await json(await cancelMesh(mesh.id));
    for (const simulationId of [first, second]) expect((await meshState(simulationId))?.mesh?.status).toBe("cancelled");
  });

  it("answers another person's mesh as a missing one, and cancels one in the trash", async () => {
    const simulationId = await simulationOn(await ready());
    const { mesh } = await meshAnswer(await requestMesh(simulationId), 201);
    expect(await errorOf(await cancelMesh(mesh.id, bob), 404)).toBe("There is no mesh with that id in your account.");
    expect((await readMesh(mesh.id)).status).toBe("meshing");
    await env.DB.prepare("UPDATE projects SET deleted_at = '2026-12-24T00:00:00.000Z' WHERE id = (SELECT project_id FROM simulations WHERE id = ?)").bind(simulationId).run();
    try {
      expect((await meshAnswer(await cancelMesh(mesh.id))).mesh.status).toBe("cancelled");
    } finally {
      await env.DB.prepare("UPDATE projects SET deleted_at = NULL").run();
    }
  });
});

describe("cancelling an import", () => {
  const CANCELLED = "You cancelled the import, so the file was not imported. Upload it again to use it.";

  it("ends one that still waits at once: the file is not imported", async () => {
    const { geometry, wait } = await upload();
    expect(wait).toMatchObject({ status: "queued", queuePosition: 1 });
    const answer = await geometryAnswer(await cancelImport(geometry.id));
    expect(answer).toMatchObject({ geometry: { status: "cancelled", problem: CANCELLED } });
    expect(answer.wait).toBeUndefined();
    expect(await jobOf(geometry.id)).toMatchObject({ status: "cancelled", billed_seconds: null });
    expect(await claim("import")).toBeNull();
    expect(await ledger()).toEqual([]);
    // Every use of it says so, in words of its own.
    expect(await errorOf(await cancelImport(geometry.id), 409)).toBe("The file is no longer being imported, so there is nothing to cancel.");
    expect(await errorOf(await setUnit(geometry.id, "mm"), 409)).toMatch(/^The import was cancelled/);
    expect(await errorOf(await call("GET", `/api/geometries/${geometry.id}/topology`, { cookie: alice }), 409)).toMatch(/^The import was cancelled/);
    expect(
      await errorOf(await call("POST", "/api/simulations", { json: { geometryId: geometry.id, name: "Static" }, cookie: alice }), 409),
    ).toMatch(/import was cancelled/);
    const page = await json<{ geometries: { status: string }[] }>(await call("GET", `/api/projects/${await projectOf(geometry.id)}/page`, { cookie: alice }));
    expect(page.geometries.map((g) => g.status)).toEqual(["cancelled"]);
  });

  it("asks the worker to stop one that is being read", async () => {
    const { geometry } = await upload();
    const job = await claimed("import");
    const asked = await geometryAnswer(await cancelImport(geometry.id));
    expect(asked).toMatchObject({ geometry: { status: "importing" }, wait: { cancelling: true } });
    expect(await beat(job.id)).toBe("cancel");
    await complete(job.id, { status: "stopped" });
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "cancelled", problem: CANCELLED });
    expect(await ledger()).toEqual([]);
  });

  it("gives a file whose change of unit is cancelled back its unit question, with the model of its first import", async () => {
    const { geometry } = await upload();
    await finishImport();
    const [first] = await preparationsOf(geometry.id);
    for (const started of [false, true]) {
      const reimport = await geometryAnswer(await setUnit(geometry.id, "in"));
      expect(reimport).toMatchObject({ geometry: { status: "importing", confirmedUnit: "in" }, wait: { status: "queued" } });
      const job = started ? await claimed("import") : null;
      const answer = await geometryAnswer(await cancelImport(geometry.id));
      if (job !== null) {
        expect(answer.geometry.status).toBe("importing");
        await complete(job.id, { status: "stopped" });
      }
      expect((await readGeometry(geometry.id)).geometry).toMatchObject({
        status: "unconfirmed",
        problem: null,
        detectedUnit: "mm",
        confirmedUnit: null,
        scaling: 1,
        faceCount: 3,
      });
      // The first preparation is the one the first import made.
      expect(await preparationsOf(geometry.id)).toEqual([first]);
    }
    // Its own unit is confirmed without another import, and the file is read as before.
    expect((await geometryAnswer(await setUnit(geometry.id, "mm"))).geometry.status).toBe("ready");
    expect(await claim("import")).toBeNull();
    await json(await call("GET", `/api/geometries/${geometry.id}/topology`, { cookie: alice }));
  });

  it("asks for a unit again when the file names none, and goes back to the unit its owner last chose", async () => {
    const { geometry } = await upload();
    await finishImport(importResult(1, null));
    await json(await setUnit(geometry.id, "in"));
    await json(await cancelImport(geometry.id));
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "needs_unit", confirmedUnit: null });
    // Imported at inches, then a change to metres is cancelled: it is in inches again.
    await json(await setUnit(geometry.id, "in"));
    await finishImport(importResult(25.4, null));
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "ready", confirmedUnit: "in", scaling: 25.4 });
    const kept = await preparationsOf(geometry.id);
    await json(await setUnit(geometry.id, "m"));
    await json(await cancelImport(geometry.id));
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "ready", confirmedUnit: "in", scaling: 25.4 });
    expect(await preparationsOf(geometry.id)).toEqual(kept);
  });

  it("does not go back to an earlier import whose files the cancelled one had begun to replace", async () => {
    const { geometry } = await upload();
    await finishImport();
    await json(await setUnit(geometry.id, "in"));
    const job = await claimed("import");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store(job, "topology.json", JSON.stringify({ ...TOPOLOGY, scaling: 25.4 }));
    await json(await cancelImport(geometry.id));
    await complete(job.id, { status: "stopped" });
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "cancelled", problem: CANCELLED });
    expect(await preparationsOf(geometry.id)).toEqual([]);
  });

  it("does not go back to an earlier import while another import of the file may still write its files", async () => {
    const { geometry } = await upload();
    await finishImport();
    // Two changes of unit at one instant: both read the geometry before either was stored.
    const read = await getGeometry(env.DB, await ownerOf(geometry.id), geometry.id);
    if (read === null) throw new Error("The geometry is missing.");
    for (const unit of ["in", "m"]) expect((await confirmUnit(env.DB, read.ownerId, read, unit)).kind).toBe("reimporting");
    await json(await cancelImport(geometry.id));
    await finishImport(importResult(25.4));
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "cancelled", problem: CANCELLED });
  });

  it("does not leave the file waiting when the store cannot be asked for its earlier files", async () => {
    const { geometry } = await upload();
    const { id } = await claimed("import");
    await json(await cancelImport(geometry.id));
    const ended = await completeJob(env.DB, "w1", id, { status: "cancelled" }, 900, null, null);
    if (ended === null) throw new Error("The job was not completed.");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const files = { head: () => Promise.reject(new Error("The store does not answer.")) } as unknown as R2Bucket;
    await recordOutcome({ ...env, FILES: files }, ended, { status: "cancelled" }, null, OPEN);
    logged.mockRestore();
    expect((await readGeometry(geometry.id)).geometry).toMatchObject({ status: "cancelled", problem: CANCELLED });
  });

  it("answers another person's file as a missing one", async () => {
    const { geometry } = await upload();
    expect(await errorOf(await cancelImport(geometry.id, bob), 404)).toBe("There is no geometry with that id in your account.");
    expect((await readGeometry(geometry.id)).geometry.status).toBe("importing");
  });
});

const ownerOf = async (geometryId: string) =>
  (await env.DB.prepare("SELECT owner_id FROM geometries WHERE id = ?").bind(geometryId).first<{ owner_id: string }>())?.owner_id ?? "";
const projectOf = async (geometryId: string) =>
  (await env.DB.prepare("SELECT project_id FROM geometries WHERE id = ?").bind(geometryId).first<{ project_id: string }>())?.project_id ?? "";
const preparationsOf = async (geometryId: string) =>
  (await json<PreparationListResponse>(await call("GET", `/api/geometries/${geometryId}/preparations`, { cookie: alice }))).preparations;

describe("cancelling a preparation", () => {
  const RECIPE = {
    version: 1,
    steps: [
      {
        id: "split-1",
        kind: "split",
        body: { tag: 1, fingerprint: { centre: [0.05, 0.025, 0.01], size: 1e-4, type: "solid" } },
        point: [0.05, 0, 0],
        normal: [1, 0, 0],
        keep: "both",
      },
    ],
  };
  const PREVIEW_WORDS = "You cancelled it before it finished. Nothing was changed.";
  const APPLY_WORDS = "You cancelled it before it finished, so nothing was made from the recipe and the model is as it was.";
  const prepare = async (geometryId: string, preview: boolean) =>
    prepareAnswer(await call("POST", `/api/geometries/${geometryId}/preparations${preview ? "/preview" : ""}`, { json: { recipe: RECIPE }, cookie: alice }), 201);
  const cancel = (geometryId: string, jobId: string, cookie = alice) =>
    call("POST", `/api/geometries/${geometryId}/prepare-jobs/${jobId}/cancel`, { cookie });
  const follow = async (geometryId: string, jobId: string) =>
    prepareAnswer(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${jobId}`, { cookie: alice }));

  it("ends a preview or an applied recipe that still waits at once, and changes nothing", async () => {
    const geometryId = await ready();
    const before = await preparationsOf(geometryId);
    for (const preview of [true, false]) {
      const queued = await prepare(geometryId, preview);
      const answer = await prepareAnswer(await cancel(geometryId, queued.job.id));
      expect(answer).toMatchObject({ job: { status: "cancelled", failureMessage: preview ? PREVIEW_WORDS : APPLY_WORDS }, preview, result: null, preparationId: null });
      expect(answer.wait).toBeUndefined();
      expect(await claim("prepare")).toBeNull();
      expect(await errorOf(await cancel(geometryId, queued.job.id), 409)).toBe("It has already finished, so there is nothing to cancel.");
    }
    expect(await preparationsOf(geometryId)).toEqual(before);
    expect(await ledger()).toEqual([]);
  });

  it("asks the worker to stop one it has, and counts nothing", async () => {
    const geometryId = await ready();
    const queued = await prepare(geometryId, false);
    const job = await claimed("prepare");
    const asked = await prepareAnswer(await cancel(geometryId, queued.job.id));
    expect(asked).toMatchObject({ job: { status: "claimed" }, wait: { cancelling: true } });
    expect(await beat(job.id)).toBe("cancel");
    await complete(job.id, { status: "stopped" });
    expect(await follow(geometryId, queued.job.id)).toMatchObject({ job: { status: "cancelled", failureMessage: APPLY_WORDS }, preparationId: null });
    expect(await preparationsOf(geometryId)).toHaveLength(1);
    expect(await ledger()).toEqual([]);
  });

  it("answers another person's job, another geometry's and a job of another type as missing", async () => {
    const geometryId = await ready();
    const queued = await prepare(geometryId, true);
    const words = "This geometry has no prepare job with that id.";
    expect(await errorOf(await cancel(geometryId, queued.job.id, bob), 404)).toBe(words);
    expect(await errorOf(await cancel(await ready(), queued.job.id), 404)).toBe(words);
    const importJob = await env.DB.prepare("SELECT id FROM jobs WHERE type = 'import' AND target_id = ?").bind(geometryId).first<{ id: string }>();
    expect(await errorOf(await cancel(geometryId, importJob?.id ?? ""), 404)).toBe(words);
    expect((await follow(geometryId, queued.job.id)).job.status).toBe("queued");
  });
});
