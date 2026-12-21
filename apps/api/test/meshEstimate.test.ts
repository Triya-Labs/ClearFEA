// SPDX-License-Identifier: AGPL-3.0-or-later
// A mesh refused at its estimate (M23.3b, ADR-381; SPEC 10.4, ADR-321 reading 9): before the mesh
// job is queued, the range the estimate card shows is worked out from the saved mesh settings and
// the preparation's topology, and the mesh is refused only where even the range's low end needs
// more memory than the largest Light slot the hosts checking in report; without a Light slot
// reported, the estimator's limits' machine. Nothing is queued for a refused mesh.
import {
  estimateMeshJob,
  type HostSlots,
  meshBeforeGenerate,
  type SimulationSpec,
  type Topology,
  validateSimulationResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { userProject } from "../src/db/projects";
import { repairSpaces } from "../src/db/spaces";
import { lightSlotMemory } from "../src/routes/meshes";

const TOKEN = "test-worker-token";
const GIB = 2 ** 30;

function call(method: string, path: string, options: { json?: unknown; cookie?: string; token?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
  });
}

/** One body of 100 cm³ with three faces of 10 cm² (meshes.test.ts's). */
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

/** A table whose Light slot has `memory` bytes. */
const table = (memory: number): HostSlots[] => [
  { slotClass: "standard", count: 1, cpus: 2, memoryBytes: 10 * GIB, threads: 2 },
  { slotClass: "light", count: 1, cpus: 1, memoryBytes: memory, threads: 1 },
];

let alice = "";
let aliceId = "";

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  const response = await call("POST", "/api/session", { json: { login: "alice", password: "alice-local" } });
  expect(response.status).toBe(200);
  alice = (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
});

beforeEach(async () => {
  await env.DB.batch(
    ["simulations", "meshes", "geometries", "jobs", "hosts"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
});

/** Alice's simulation on a ready geometry of TOPOLOGY, meshed at `size` mm of `order`. */
async function simulation(size: number, order: 1 | 2 = 2): Promise<string> {
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const geometryId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'block.step', 100, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
  )
    .bind(geometryId, aliceId, made.id)
    .run();
  await repairSpaces(env.DB);
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/model.step`, "ISO-10303-21;");
  const spec = {
    ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec),
    geometryId,
    mesh: { size: { value: size, unit: "mm" }, order },
  };
  if (order === 1) spec.analysis = "steady_thermal";
  const response = await call("POST", "/api/simulations", { json: { geometryId, name: "Block", spec }, cookie: alice });
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateSimulationResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.simulation.id;
}

const requestMesh = (id: string) => call("POST", `/api/simulations/${id}/mesh`, { cookie: alice });
const checkIn = (host: string, slots?: HostSlots[]) =>
  call("POST", "/internal/hosts/check-in", { json: { host, ...(slots && { slots }) }, token: TOKEN });

async function jobs(): Promise<number> {
  return (await env.DB.prepare("SELECT count(*) AS n FROM jobs").first<{ n: number }>())?.n ?? 0;
}

/** The low end of the range at `size` mm, and what the mesh job is estimated to need for it. */
function lowEnd(size: number) {
  const before = meshBeforeGenerate({ size: { value: size, unit: "mm" }, order: 2 }, TOPOLOGY);
  if (before === null) throw new Error("no range");
  return { elements: before.size.elements.low, memoryBytes: estimateMeshJob(before.size.elements.low, 2).memoryBytes };
}

describe("a mesh refused at its estimate (M23.3b, ADR-321 reading 9)", () => {
  // At 0.5 mm the block's range starts at millions of second-order elements: several GB to mesh.
  const FINE = 0.5;

  it("is refused before its job is queued when even the low end needs more than the Light slot", async () => {
    const { elements, memoryBytes } = lowEnd(FINE);
    expect(memoryBytes).toBeGreaterThan(2 * GIB);
    expect(memoryBytes).toBeLessThan(8 * GIB);
    expect((await checkIn("vps-1", table(2 * GIB))).status).toBe(200);
    const id = await simulation(FINE);
    const response = await requestMesh(id);
    expect(response.status).toBe(409);
    const { error } = await response.json<{ error: string }>();
    expect(error).toContain(`at least about ${elements.toLocaleString("en-US")} second-order elements`);
    expect(error).toContain("the 2 GB the machine that makes meshes has");
    expect(error).toMatch(/\d\.\d times/);
    expect(error).toContain("Make the mesh coarser");
    expect(await jobs()).toBe(0);
  });

  it("is made where the largest Light slot of the hosts checking in holds the low end", async () => {
    await checkIn("vps-1", table(2 * GIB));
    await checkIn("vps-2", table(8 * GIB));
    const response = await requestMesh(await simulation(FINE));
    expect(response.status, await response.clone().text()).toBe(201);
    expect(await jobs()).toBe(1);
  });

  it("is held to the estimator's limits' machine while no host reports a Light slot", async () => {
    // No host at all, then a manager from before slot tables (read as table 1, its memory unknown).
    expect((await requestMesh(await simulation(FINE))).status).toBe(201);
    await checkIn("vps-1");
    expect((await requestMesh(await simulation(FINE))).status).toBe(201);
    // Far finer than the limits' machine holds at its low end: refused with no host too.
    const response = await requestMesh(await simulation(0.05));
    expect(response.status).toBe(409);
    expect((await response.json<{ error: string }>()).error).toContain("the 17 GB the machine that makes meshes has");
  });

  it("leaves a mesh whose low end fits to the job, however high its range reaches", async () => {
    await checkIn("vps-1", table(2 * GIB));
    const response = await requestMesh(await simulation(4));
    expect(response.status).toBe(201);
  });
});

describe("the largest Light slot", () => {
  it("is read from every table that has one, else the limits' machine", () => {
    expect(lightSlotMemory([])).toBe(17 * GIB);
    expect(lightSlotMemory([{ slots: null }])).toBe(17 * GIB);
    expect(lightSlotMemory([{ slots: table(3 * GIB) }, { slots: null }, { slots: table(5 * GIB) }])).toBe(5 * GIB);
    expect(lightSlotMemory([{ slots: [{ slotClass: "standard", count: 1, cpus: 4, memoryBytes: 9 * GIB, threads: 2 }] }])).toBe(17 * GIB);
  });
});
