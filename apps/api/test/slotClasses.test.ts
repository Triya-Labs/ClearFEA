// SPDX-License-Identifier: AGPL-3.0-or-later
// Slot classes on the server (M23.1a, SPEC 10.4, 17.5, 17.8; ADR-321 readings 4 and 5, ADR-325):
// a compute manager's check-in carries its slot table and image tag, which the Overview shows;
// a check-in without them (a manager from before M23.1b) is read as table 1; a claim names the
// class of the slot it is for and is given only the jobs that class takes, a Quick slot only
// quick runs (M23.2a); each try records its slot class and SPEC 17.8's additions, which the Tries CSV carries;
// and migration 0065 is tried on a database filled as the workbench leaves one. A slot's worker
// id, `<host>-<class>-<n>` since M23.1b (ADR-328), is read as its host's. The refusal while
// the solver is offline, and the setting `host_silent_seconds` that times it, are tried in
// vps.test.ts; the open default's pick and load in extensions.test.ts.
import {
  type ClaimResponse,
  type HostSlots,
  type HostSlotTablesResponse,
  type JobTry,
  validateAdminResponse,
  validateJobTriesResponse,
  validateOverviewResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/buildWorker";
import { hostOfWorker, solverOffline } from "../src/db/hosts";
import { createJob } from "../src/db/jobs";
import { getRun } from "../src/db/runs";
import { elementTypesOf, threadsOf } from "../src/db/stats";
import type { Env } from "../src/env";
import { type Extensions, openDefaults } from "../src/extensions";
import { app } from "../src/index";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;
type App = typeof app;

const TOKEN = "test-worker-token";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const VERIFY_TOKEN = "v".repeat(40);
const BINDINGS: Env = { ...env, ADMIN_EMAIL: "alice@clearfea.test", VERIFY_TOKEN };
const GIB = 2 ** 30;

/** A host of 4 CPUs and 16 GB set out as SPEC 10.4's table 2 would be: one slot of each class. */
const TABLE: HostSlots[] = [
  { slotClass: "standard", count: 1, cpus: 2, cpuSets: ["0-1"], memoryBytes: 9 * GIB, threads: 2 },
  { slotClass: "quick", count: 1, cpus: 1, cpuSets: ["2"], memoryBytes: 3 * GIB, threads: 1 },
  { slotClass: "light", count: 1, cpus: 1, cpuSets: ["3"], memoryBytes: 2 * GIB, threads: 1 },
];

function call(
  method: string,
  path: string,
  options: { json?: unknown; cookie?: string; token?: string; built?: App } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const body = options.json !== undefined ? JSON.stringify(options.json) : undefined;
  return Promise.resolve((options.built ?? app).request(`http://localhost${path}`, { method, headers, body }, BINDINGS));
}

const checkIn = (json: Row) => call("POST", "/internal/hosts/check-in", { json, token: TOKEN });

/** One claim: the job's id, or null for "nothing to claim". */
async function claim(workerId: string, jobTypes: string[], slotClass?: string, built?: App): Promise<string | null> {
  const response = await call("POST", "/internal/jobs/claim", { json: { workerId, jobTypes, slotClass }, token: TOKEN, built });
  if (response.status === 204) return null;
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json<ClaimResponse>()).job.id;
}

async function slotClassOfTry(jobId: string): Promise<unknown> {
  return (await env.DB.prepare("SELECT slot_class FROM job_stats WHERE job_id = ?").bind(jobId).first<Row>())?.slot_class;
}

let alice = "";

async function overview() {
  const response = await call("GET", "/api/admin/overview", { cookie: alice });
  expect(response.status).toBe(200);
  const answer = validateOverviewResponse(await response.json());
  if (!answer.ok) throw new Error(answer.errors.join("; "));
  return answer.value;
}

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  const response = await call("POST", "/api/session", { json: { login: "alice", password: "alice-local" } });
  expect(response.status).toBe(200);
  alice = (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
});

/** Each test of the check-ins and claims starts with no job and no host. */
const fresh = async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM jobs"), env.DB.prepare("DELETE FROM hosts")]);
};

describe("a host's check-in (M23.1a, SPEC 17.5)", () => {
  beforeEach(fresh);

  it("stores its slot table and image tag, which the Overview and the dashboard show", async () => {
    const response = await checkIn({ host: "vps-1", managerVersion: "0.2.0", slots: TABLE, imageTag: "v0.23.0" });
    expect(response.status, await response.clone().text()).toBe(200);
    const shown = await overview();
    expect(shown.hosts).toHaveLength(1);
    expect(shown.hosts[0]).toMatchObject({ host: "vps-1", online: true, managerVersion: "0.2.0", slots: TABLE, imageTag: "v0.23.0" });
    expect(shown.hosts[0]?.secondsSinceCheckIn).toBeGreaterThanOrEqual(0);
    expect(shown.hosts[0]?.secondsSinceCheckIn).toBeLessThan(10);
    expect(shown.host).toEqual(shown.hosts[0]);

    const dashboard = await call("GET", "/api/admin", { cookie: alice });
    const admin = validateAdminResponse(await dashboard.json());
    if (!admin.ok) throw new Error(admin.errors.join("; "));
    expect(admin.value.solverHost).toMatchObject({ host: "vps-1", slots: TABLE, imageTag: "v0.23.0" });
  });

  it("from a manager that sends no table is read as table 1, and each check-in states its own", async () => {
    await checkIn({ host: "vps-1", slots: TABLE, imageTag: "v0.23.0" });
    // A second host, from before M23.1b: no table, no tag.
    expect((await checkIn({ host: "vps-2", managerVersion: "0.1.0" })).status).toBe(200);
    let shown = await overview();
    // The one that checked in last first.
    expect(shown.hosts.map((h) => [h.host, h.slots, h.imageTag])).toEqual([
      ["vps-2", null, null],
      ["vps-1", TABLE, "v0.23.0"],
    ]);
    // A host silent for five minutes shows as offline, with the seconds since its check-in.
    await env.DB.prepare(
      "UPDATE hosts SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-300 seconds') WHERE name = 'vps-1'",
    ).run();
    shown = await overview();
    const silent = shown.hosts.find((h) => h.host === "vps-1");
    expect(silent?.online).toBe(false);
    expect(silent?.secondsSinceCheckIn).toBeGreaterThanOrEqual(300);
    // The same host's manager went back to a version without tables: its table is table 1 again.
    await checkIn({ host: "vps-1", managerVersion: "0.1.0" });
    shown = await overview();
    expect(shown.hosts.find((h) => h.host === "vps-1")).toMatchObject({ online: true, slots: null, imageTag: null });
  });

  it("gives the verification and system accounts the tables of the hosts checking in, without their names (M23.4c)", async () => {
    await checkIn({ host: "vps-1", slots: TABLE, imageTag: "v0.23.0" });
    await checkIn({ host: "vps-2", managerVersion: "0.1.0" });
    await checkIn({ host: "vps-3", slots: TABLE });
    await env.DB.prepare(
      "UPDATE hosts SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-300 seconds') WHERE name = 'vps-3'",
    ).run();
    for (const account of ["", "?account=system"]) {
      const signedIn = await call("POST", `/api/session/verification${account}`, { token: VERIFY_TOKEN });
      expect(signedIn.status, await signedIn.clone().text()).toBe(200);
      const cookie = (signedIn.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
      const response = await call("GET", "/api/jobs/slots", { cookie });
      expect(response.status).toBe(200);
      const text = await response.text();
      // The host that checked in last first; the silent one is left out; no name is given.
      expect((JSON.parse(text) as HostSlotTablesResponse).hosts).toEqual([{ slots: null }, { slots: TABLE }]);
      expect(text).not.toContain("vps-");
    }
    // To anyone else, the admin too, the route does not exist.
    const bob = await call("POST", "/api/session", { json: { login: "bob", password: "bob-local" } });
    for (const cookie of [alice, (bob.headers.get("Set-Cookie") ?? "").split(";")[0] ?? ""]) {
      const response = await call("GET", "/api/jobs/slots", { cookie });
      expect(response.status).toBe(404);
      const unknown = await call("GET", "/api/no-such-route", { cookie });
      expect(await response.text()).toBe(await unknown.text());
    }
    expect((await call("GET", "/api/jobs/slots")).status).toBe(401);
  });

  it("refuses a table that names a class twice, gives a slot no CPU set or is not a table, and records nothing", async () => {
    const standard = TABLE[0] as HostSlots;
    const refused: Row[] = [
      { slots: [standard, standard] },
      { slots: [{ ...standard, count: 2 }] },
      { slots: [{ ...standard, cpuSets: ["0-1", "2"] }] },
      { slots: [{ ...standard, slotClass: "solve" }] },
      { slots: [{ ...standard, count: 0 }] },
      { slots: [{ ...standard, threads: 0 }] },
      { slots: [{ ...standard, cpuSets: ["0-1; rm"] }] },
      { slots: [...TABLE, standard] },
      { slots: [] },
      { imageTag: "v0.23.0 latest" },
      { imageTag: "" },
    ];
    for (const fields of refused) {
      const response = await checkIn({ host: "vps-1", ...fields });
      expect(response.status, JSON.stringify(fields)).toBe(400);
      expect((await response.json<{ error: string }>()).error).not.toBe("");
    }
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM hosts").first<{ n: number }>())?.n).toBe(0);
    // A table without CPU sets is a table (the manager may leave the placing to Docker).
    const { cpuSets: _, ...unpinned } = standard;
    expect((await checkIn({ host: "vps-1", slots: [unpinned] })).status).toBe(200);
  });
});

describe("a claim by slot class (M23.1a, SPEC 17.5)", () => {
  beforeEach(fresh);

  it("is given only the jobs its class takes, and a Quick slot only quick runs", async () => {
    await checkIn({ host: "vps-1", slots: TABLE });
    const solve = await createJob(env.DB, BOB, "solve");
    const noop = await createJob(env.DB, BOB, "noop");
    // A Light slot asking for every type gets the light job, though the solve waits longer.
    expect(await claim("vps-1-light", ["solve", "noop"], "light")).toBe(noop.id);
    // A Quick slot takes only quick runs (M23.2a): the solve, a standard run, stays queued.
    expect(await claim("vps-1-quick", ["solve", "noop"], "quick")).toBeNull();
    expect((await env.DB.prepare("SELECT status FROM jobs WHERE id = ?").bind(solve.id).first<Row>())?.status).toBe("queued");
    // A Standard slot gets the solve.
    expect(await claim("vps-1-solve", ["solve", "noop"], "standard")).toBe(solve.id);
    // Each try records the class of the slot that took it.
    expect(await slotClassOfTry(noop.id)).toBe("light");
    expect(await slotClassOfTry(solve.id)).toBe("standard");
  });

  it("that names no class is read from its job types as table 1, as a manager before M23.1b claims", async () => {
    await checkIn({ host: "vps-1", managerVersion: "0.1.0" });
    const solve = await createJob(env.DB, BOB, "solve");
    const noop = await createJob(env.DB, BOB, "noop");
    expect(await claim("vps-1-solve", ["solve"])).toBe(solve.id);
    expect(await claim("vps-1-light", ["noop"])).toBe(noop.id);
    expect(await slotClassOfTry(solve.id)).toBe("standard");
    expect(await slotClassOfTry(noop.id)).toBe("light");
  });

  it("tells the server's scheduler the one free slot of its class, and only the jobs that class takes", async () => {
    await checkIn({ host: "vps-1", slots: TABLE });
    const seen: { host: unknown; types: string[] }[] = [];
    const watching: Extensions = {
      ...openDefaults,
      scheduler: {
        ...openDefaults.scheduler,
        pick: (bindings, host, waiting) => {
          seen.push({ host, types: waiting.map((job) => job.type) });
          return openDefaults.scheduler.pick(bindings, host, waiting);
        },
      },
    };
    const built = buildApp(watching);
    await createJob(env.DB, BOB, "solve");
    const noop = await createJob(env.DB, BOB, "noop");
    expect(await claim("vps-1-light", ["solve", "noop"], "light", built)).toBe(noop.id);
    expect(seen).toEqual([{ host: { name: "vps-1", freeSlots: { standard: 0, quick: 0, light: 1 } }, types: ["noop"] }]);
    // A Quick slot's claim has no quick run to offer it, so the scheduler is not asked.
    expect(await claim("vps-1-quick", ["solve"], "quick", built)).toBeNull();
    expect(seen).toHaveLength(1);
    // And the open default picks nothing for a slot of a class with no free slot.
    const waiting = [{ id: "s", userId: BOB, type: "solve" as const, lane: "standard" as const, estimateSeconds: 100, memoryBytes: 2 ** 30, queuedAt: "2026-01-01T00:00:00.000Z", ownerBusy: false, ownerServedAt: null }];
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { standard: 0, quick: 1, light: 0 } }, waiting)).toBeNull();
  });

  it("refuses a class it does not know", async () => {
    const response = await call("POST", "/internal/jobs/claim", { json: { workerId: "w", jobTypes: ["noop"], slotClass: "solve" }, token: TOKEN });
    expect(response.status).toBe(400);
  });
});

describe("a host with no Standard slot (M23.1c, SPEC 10.4)", () => {
  beforeEach(fresh);

  /** A smaller host beside one with a Standard slot: two Quick and two Light slots, no Standard. */
  const QUICK_AND_LIGHT: HostSlots[] = [
    { slotClass: "quick", count: 2, cpus: 1, memoryBytes: 8 * GIB, threads: 1 },
    { slotClass: "light", count: 2, cpus: 1, memoryBytes: 4 * GIB, threads: 1 },
  ];

  it("checks in, and its table is stored and shown as it was sent", async () => {
    const response = await checkIn({ host: "vps-small", managerVersion: "0.2.0", slots: QUICK_AND_LIGHT, imageTag: "v0.23.0" });
    expect(response.status, await response.clone().text()).toBe(200);
    const shown = await overview();
    expect(shown.hosts[0]).toMatchObject({ host: "vps-small", online: true, slots: QUICK_AND_LIGHT, imageTag: "v0.23.0" });
    // A host is checking in, so the server is not offline: a solve is queued and waits.
    expect(await solverOffline(env.DB)).toBe(false);
    // Light slots alone are a table too.
    expect((await checkIn({ host: "vps-light", slots: QUICK_AND_LIGHT.slice(1) })).status).toBe(200);
    expect((await overview()).hosts.find((h) => h.host === "vps-light")?.slots).toEqual(QUICK_AND_LIGHT.slice(1));
  });

  it("gives its Light slot an import and its Quick slot nothing, and the solve waits for a Standard slot", async () => {
    await checkIn({ host: "vps-small", slots: QUICK_AND_LIGHT });
    const solve = await createJob(env.DB, BOB, "solve");
    const imported = await createJob(env.DB, BOB, "import");
    expect(await claim("vps-small-light-1", ["noop", "import", "prepare", "mesh", "report"], "light")).toBe(imported.id);
    expect(await slotClassOfTry(imported.id)).toBe("light");
    // A Quick slot takes only the quick lane (M23.2a): a solve without a lane is read as standard.
    expect(await claim("vps-small-quick-1", ["solve"], "quick")).toBeNull();
    expect((await env.DB.prepare("SELECT status FROM jobs WHERE id = ?").bind(solve.id).first<Row>())?.status).toBe("queued");
    // A host with a Standard slot beside it takes the solve.
    await checkIn({ host: "vps-1", slots: TABLE });
    expect(await claim("vps-1-standard-1", ["solve"], "standard")).toBe(solve.id);
    expect(await slotClassOfTry(solve.id)).toBe("standard");
    expect(await hostOfWorker(env.DB, "vps-small-light-1")).toBe("vps-small");
  });
});

describe("a slot's worker id (M23.1b, ADR-328)", () => {
  beforeEach(fresh);

  it("is read as its host's, in the form of M23.1b and in the lanes' form before it", async () => {
    for (const host of ["solver-1", "solver-1-light", "a.b_c"]) await checkIn({ host });
    const read = async (workerId: string) => [workerId, await hostOfWorker(env.DB, workerId)];
    const ids = [
      "solver-1-standard-1",
      "solver-1-quick-2",
      "solver-1-light-12",
      "solver-1-solve",
      "solver-1-light",
      "a.b_c-standard-1",
      // A host's name that ends as another's slot: the longer name wins.
      "solver-1-light-light-1",
      // Not a slot of any host: a worker is its own host.
      "solver-1-standard-",
      "solver-1-standard",
      "solver-1-heavy-1",
      "solver-1-standard-1x",
      "solver-2-standard-1",
      "worker-7",
    ];
    expect(await Promise.all(ids.map(read))).toEqual([
      ["solver-1-standard-1", "solver-1"],
      ["solver-1-quick-2", "solver-1"],
      ["solver-1-light-12", "solver-1"],
      ["solver-1-solve", "solver-1"],
      ["solver-1-light", "solver-1"],
      ["a.b_c-standard-1", "a.b_c"],
      ["solver-1-light-light-1", "solver-1-light"],
      ["solver-1-standard-", "solver-1-standard-"],
      ["solver-1-standard", "solver-1-standard"],
      ["solver-1-heavy-1", "solver-1-heavy-1"],
      ["solver-1-standard-1x", "solver-1-standard-1x"],
      ["solver-2-standard-1", "solver-2-standard-1"],
      ["worker-7", "worker-7"],
    ]);
  });

  it("names its host to the server's scheduler", async () => {
    await checkIn({ host: "vps-1", slots: TABLE });
    const seen: unknown[] = [];
    const built = buildApp({
      ...openDefaults,
      scheduler: {
        ...openDefaults.scheduler,
        pick: (bindings, host, waiting) => {
          seen.push(host.name);
          return openDefaults.scheduler.pick(bindings, host, waiting);
        },
      },
    });
    const noop = await createJob(env.DB, BOB, "noop");
    expect(await claim("vps-1-light-2", ["noop"], "light", built)).toBe(noop.id);
    expect(seen).toEqual(["vps-1"]);
  });
});

// Last among the tests on the workbench's database: the run's job stays, as its ledger entry names it.
describe("a try's statistics (M23.1a, SPEC 17.8)", () => {
  it("name a run's slot class, elements by type, threads and estimate, in the admin's tries and the Tries CSV", async () => {
    await checkIn({ host: "vps-1", slots: TABLE });
    const [projectId, geometryId, meshId, simulationId, runId] = ["p-slots", "g-slots", "m-slots", "s-slots", crypto.randomUUID()];
    const spec = { ...fixture, geometryId, solver: "pastix", mesh: { ...fixture.mesh, integration: "reduced" } };
    const job = await createJob(env.DB, BOB, "solve", runId, { meshId, spec, threads: 2 });
    const space = job.spaceId;
    const quality = { bodies: [{ element: "C3D10", elements: 400 }, { element: "C3D20", elements: 100 }] };
    const estimate = { estimator: 7, nodes: 2100, memoryBytes: 900 * 2 ** 20, seconds: 42, extrapolated: false, sizes: [], recommended: null };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO projects (id, owner_id, space_id, name) VALUES (?, ?, ?, 'P')").bind(projectId, BOB, space),
      env.DB.prepare("INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes) VALUES (?, ?, ?, ?, 'g.step', 1)").bind(
        geometryId,
        BOB,
        space,
        projectId,
      ),
      env.DB.prepare(
        `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status, node_count, element_count, quality)
         VALUES (?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 2100, 500, ?)`,
      ).bind(meshId, BOB, space, geometryId, JSON.stringify(quality)),
      env.DB.prepare(
        `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
         VALUES (?, ?, ?, ?, ?, 'Static 1', 'linear_static', 1, ?)`,
      ).bind(simulationId, BOB, space, geometryId, projectId, JSON.stringify(spec)),
      env.DB.prepare(
        `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, estimate)
         VALUES (?, ?, ?, ?, ?, ?, 'solving', ?, ?)`,
      ).bind(runId, BOB, space, simulationId, meshId, JSON.stringify(spec), job.id, JSON.stringify(estimate)),
    ]);
    expect(await claim("vps-1-standard-1", ["solve"], "standard")).toBe(job.id);
    // The run names the host its slot is on (M23.1b).
    expect((await getRun(env.DB, BOB, runId))?.slot.host).toBe("vps-1");
    const done = await call("POST", `/internal/jobs/${job.id}/complete`, {
      json: {
        workerId: "vps-1-standard-1",
        status: "failed",
        failureCategory: "user_fault",
        failureCause: "solver_failed",
        failureMessage: "The solver stopped.",
        metering: { billableMs: 1000 },
      },
      token: TOKEN,
    });
    expect(done.status, await done.clone().text()).toBe(200);

    const response = await call("GET", "/api/admin/stats/jobs", { cookie: alice });
    const answer = validateJobTriesResponse(await response.json());
    if (!answer.ok) throw new Error(answer.errors.join("; "));
    const run = answer.value.tries.find((t: JobTry) => t.jobId === job.id);
    expect(run).toMatchObject({
      slotClass: "standard",
      nodes: 2100,
      elements: 500,
      solver: "pastix",
      // The hexahedra as the solver input names them, with the reduced integration asked for.
      elementTypes: { C3D10: 400, C3D20R: 100 },
      threads: 2,
      estimateSeconds: 42,
      estimateMemoryBytes: 900 * 2 ** 20,
      estimatorVersion: 7,
    });

    const today = new Date().toISOString().slice(0, 10);
    const csv = await call("GET", `/api/admin/export/tries.csv?from=${today}&to=${today}`, { cookie: alice });
    expect(csv.status).toBe(200);
    const [header, ...rows] = (await csv.text())
      .replace(/^\uFEFF/, "")
      .split("\r\n")
      .filter((line) => line !== "")
      .map((line) => line.split(","));
    const row = rows.find((r) => r[0] === job.id) ?? [];
    const cell = (name: string) => row[(header ?? []).indexOf(name)];
    expect(cell("Slot class")).toBe("standard");
    expect(cell("Elements by type")).toBe("C3D10 400; C3D20R 100");
    expect(cell("Threads")).toBe("2");
    expect(cell("Estimated time (s)")).toBe("42");
    expect(cell("Estimated memory (bytes)")).toBe(String(900 * 2 ** 20));
    expect(cell("Estimator version")).toBe("7");
  });

  it("count a mesh's elements by type from its bodies, else as tetrahedra of its order", () => {
    const bodies = { bodies: [{ element: "C3D10", elements: 400 }, { element: "C3D20", elements: 100 }, { element: "C3D10", elements: 5 }] };
    // A mesh job's own: as the mesh holds them.
    expect(elementTypesOf(bodies, 2, 505)).toEqual({ C3D10: 405, C3D20: 100 });
    // A run's: as the solver input writes them.
    expect(elementTypesOf(bodies, 2, 505, false)).toEqual({ C3D10: 405, C3D20R: 100 });
    expect(elementTypesOf(bodies, 2, 505, true)).toEqual({ C3D10: 405, C3D20: 100 });
    // A mesh from before M20.8a has no bodies: all tetrahedra of its order.
    expect(elementTypesOf({ gate: "PASS" }, 1, 90)).toEqual({ C3D4: 90 });
    expect(elementTypesOf(null, 2, 90)).toEqual({ C3D10: 90 });
    // Nothing known, or a body the record does not name, names no types.
    expect(elementTypesOf(null, null, 90)).toBeNull();
    expect(elementTypesOf(null, 2, null)).toBeNull();
    expect(elementTypesOf({ bodies: [{ element: "C3D8", elements: 3 }] }, 2, 3)).toBeNull();
  });

  it("count a run's threads as the solver is given them: PaStiX the run's own count, every other solver one", () => {
    expect(threadsOf({ threads: 2 }, "pastix")).toBe(2);
    expect(threadsOf({}, "pastix")).toBe(1);
    expect(threadsOf(null, "pastix")).toBe(1);
    expect(threadsOf({ threads: 2 }, "spooles")).toBe(1);
    expect(threadsOf({ threads: 0 }, "pastix")).toBe(1);
    expect(threadsOf({ threads: 1.5 }, "pastix")).toBe(1);
  });

  it("count the threads the solve job reported with its result first (M23.5b)", () => {
    // A Standard slot's two threads, which the run's parameters do not name.
    expect(threadsOf({}, "pastix", { threads: 2 })).toBe(2);
    expect(threadsOf({ threads: 2 }, "spooles", { threads: 1 })).toBe(1);
    // A worker from before M23.5b, or a try that ended without a result: as before.
    expect(threadsOf({ threads: 2 }, "pastix", {})).toBe(2);
    expect(threadsOf({}, "pastix", null)).toBe(1);
  });
});

// Migration 0065 on a database filled as the workbench leaves one.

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
const ADDED: Record<string, string[]> = {
  hosts: ["slots", "image_tag"],
  job_stats: ["slot_class", "element_types", "threads", "estimate_seconds", "estimate_memory_bytes", "estimator_version"],
};

describe("migration 0065, slot classes (ADR-325)", () => {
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
  const schema = () =>
    all(db(), `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${INTERNAL} AND tbl_name NOT IN ('hosts', 'job_stats') ORDER BY type, name`);

  beforeAll(async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0049") + 1));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    // Every migration before this one, whichever were merged first.
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0065")));
    await db()
      .prepare("INSERT INTO hosts (name, first_seen_at, last_seen_at, manager_version) VALUES ('vps-1', '2026-12-01T00:00:00.000Z', '2026-12-18T00:00:00.000Z', '0.1.0')")
      .run();
    tables = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map((t) => t.name);
    columnsBefore = {};
    for (const table of tables) columnsBefore[table] = await columnsOf(table);
    rowsBefore = await rowsOf(columnsBefore);
    schemaBefore = await schema();
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0065:", JSON.stringify(counts));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0065") + 1));
  });

  it("adds the columns at the end of hosts and job_stats, and nothing else", async () => {
    for (const table of tables) {
      expect(await columnsOf(table), table).toEqual([...(columnsBefore[table] ?? []), ...(ADDED[table] ?? [])]);
    }
    expect(await schema()).toEqual(schemaBefore);
  });

  it("keeps every row, with nulls in the new columns, and adds the setting at 120 seconds", async () => {
    expect((rowsBefore.job_stats ?? []).length).toBeGreaterThan(0);
    const settingsBefore = rowsBefore.settings ?? [];
    const now = await rowsOf(columnsBefore);
    for (const table of tables) {
      if (table === "settings") continue;
      expect(now[table], table).toEqual(rowsBefore[table]);
    }
    expect(now.settings).toEqual([...settingsBefore, { name: "host_silent_seconds", value: 120 }]);
    for (const [table, names] of Object.entries(ADDED)) {
      const filled = await all(db(), `SELECT COUNT(*) AS n FROM ${table} WHERE ${names.map((n) => `${n} IS NOT NULL`).join(" OR ")}`);
      expect(filled, table).toEqual([{ n: 0 }]);
    }
  });

  it("refuses a slot class it does not know and a try on no thread", async () => {
    const one = (await all<Row>(db(), "SELECT id FROM job_stats LIMIT 1"))[0];
    await expect(db().prepare("UPDATE job_stats SET slot_class = 'solve' WHERE id = ?").bind(one?.id).run()).rejects.toThrow(/CHECK constraint failed/);
    await expect(db().prepare("UPDATE job_stats SET threads = 0 WHERE id = ?").bind(one?.id).run()).rejects.toThrow(/CHECK constraint failed/);
    await db().prepare("UPDATE job_stats SET slot_class = 'quick', threads = 2 WHERE id = ?").bind(one?.id).run();
  });

  it("is taken out by its undo script, and applies again", async () => {
    await run(db(), script("0065-slot-classes-undo.sql"));
    for (const table of tables) expect(await columnsOf(table), table).toEqual(columnsBefore[table]);
    expect(await rowsOf(columnsBefore)).toEqual(rowsBefore);
    expect(await schema()).toEqual(schemaBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0065%'")).toEqual([]);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0065") + 1));
    expect(await columnsOf("hosts")).toEqual([...(columnsBefore.hosts ?? []), ...(ADDED.hosts ?? [])]);
    expect(await all(db(), "SELECT value FROM settings WHERE name = 'host_silent_seconds'")).toEqual([{ value: 120 }]);
  });
});
