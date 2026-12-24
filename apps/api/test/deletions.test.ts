// SPDX-License-Identifier: AGPL-3.0-or-later
// Deleting a run and a generated mesh (M22.18, ADR-397): what goes, what stays (the usage ledger,
// the jobs and their statistics, the other runs' numbers, every file another record names), what
// is refused, and migration 0071 on a database filled as the workbench leaves one, taken out again
// by its undo script. That another user's records answer as missing is held by isolation.test.ts.
import {
  type DataExport,
  type MeshView,
  type RunView,
  type SimulationSpec,
  type Topology,
  validateMeshResponse,
  validateProjectPageResponse,
  validateRunListResponse,
  validateSimulationMeshesResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useStatement } from "../src/billing/ledger";
import { deleteGeneratedMesh, deleteRun } from "../src/db/deletions";
import { projectJobs, queueCounts } from "../src/db/jobs";
import { linkMesh } from "../src/db/meshes";
import { exportRecords } from "../src/db/profile";
import { userProject } from "../src/db/projects";
import { queueReport } from "../src/db/reports";
import { createRun, getRun, listRuns } from "../src/db/runs";
import { archiveLayout } from "../src/export/archive";
import { app } from "../src/index";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

function call(method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", "", { login, password });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function all<T = Row>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...values).all<T>()).results;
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

const RUN_FILES = ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"];
const RESULT = { nodes: 100, software: { calculix: "2.21" } };

let alice = "";
let aliceId = "";
let projectId = "";
let geometryId = "";
let simulationId = "";
let meshId = "";

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
});

beforeEach(async () => {
  const listed = await env.FILES.list();
  if (listed.objects.length > 0) await env.FILES.delete(listed.objects.map((o) => o.key));
  await env.DB.batch([
    env.DB.prepare("PRAGMA defer_foreign_keys = TRUE"),
    ...["ledger_entries", "job_stats", "runs", "simulation_meshes", "simulations", "meshes", "preparations", "geometries", "jobs"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  ]);
  const project = await userProject(env.DB, aliceId);
  if (project === null) throw new Error("The user's project was not made.");
  projectId = project.id;
  geometryId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count)
       VALUES (?1, ?2, ?2, ?3, 'bracket.step', 100, 'ready', 'mm', 0.001, 'mm', 1, 1, 3)`,
    ).bind(geometryId, aliceId, projectId),
  ]);
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/model.step`, "ISO-10303-21;");
  simulationId = await simulation("Static");
  meshId = await generated(simulationId, "mesh-1");
});

afterEach(() => vi.restoreAllMocks());

/** A simulation of alice's on the geometry, made through the API so that it is set up on its preparation. */
async function simulation(name: string): Promise<string> {
  const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
  const response = await call("POST", "/api/simulations", alice, { geometryId, name, spec });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { simulation: { id: string } }).simulation.id;
}

async function mesh(simulation: string): Promise<{ status: number; mesh: MeshView; reused: boolean }> {
  const response = await call("POST", `/api/simulations/${simulation}/mesh`, alice);
  const body = validateMeshResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return { status: response.status, mesh: body.value.mesh, reused: body.value.reused === true };
}

/** The simulation's mesh, generated through the API and finished as its worker would leave it. */
async function generated(simulation: string, key: string): Promise<string> {
  const made = await mesh(simulation);
  const [named] = await all<{ mesh_key: string }>(env.DB, "SELECT mesh_key FROM simulation_meshes WHERE simulation_id = ?", simulation);
  expect(named?.mesh_key).toBe(key);
  await finish(made.mesh.id);
  return made.mesh.id;
}

async function finish(id: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE meshes SET status = 'ready', node_count = 100, element_count = 40 WHERE id = ?").bind(id),
    env.DB.prepare("UPDATE jobs SET status = 'succeeded', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE target_id = ?").bind(id),
  ]);
  for (const name of ["mesh.bin", "display.bin", "quality.bin"]) await env.FILES.put(`owners/${aliceId}/meshes/${id}/${name}`, name);
}

let minute = 0;

/** A finished run of alice's of the simulation on the mesh, a minute after the last, with its files and its time on the ledger. */
async function run(options: { on?: string; of?: string; rerunOf?: string; filesAt?: string; status?: "succeeded" | "solving" } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const job = crypto.randomUUID();
  const solving = options.status === "solving";
  minute += 1;
  const at = new Date(Date.now() - 86_400_000 / 2 + minute * 60_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, lane, claimed_by, finished_at)
       VALUES (?1, ?2, ?2, 'solve', ?3, 'running', 'standard', 'w', ?4)`,
    ).bind(job, aliceId, id, solving ? null : new Date().toISOString()),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result, rerun_of, files_at, created_at, finished_at)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    ).bind(
      id,
      aliceId,
      options.of ?? simulationId,
      options.on ?? meshId,
      JSON.stringify({ ...fixture, geometryId }),
      solving ? "solving" : "succeeded",
      job,
      solving ? null : JSON.stringify(RUN_FILES),
      solving ? null : JSON.stringify(RESULT),
      options.rerunOf ?? null,
      options.filesAt ?? null,
      at,
      solving ? null : at,
    ),
  ]);
  if (solving) return id;
  await useStatement(env.DB, "w", job, 12, "('running')").run();
  await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE id = ?").bind(job).run();
  if (options.filesAt === undefined) {
    for (const name of [...RUN_FILES, "reports/report.pdf", "figures/view-1.png"]) await env.FILES.put(`owners/${aliceId}/runs/${id}/${name}`, name);
  }
  return id;
}

async function runsOf(simulation = simulationId): Promise<RunView[]> {
  const body = validateRunListResponse(await (await call("GET", `/api/simulations/${simulation}/runs`, alice)).json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.runs;
}

const numbers = async () => (await runsOf()).map((r) => r.number).reverse();
const files = async (prefix: string) => (await env.FILES.list({ prefix })).objects.map((o) => o.key.slice(prefix.length)).sort();
const count = async (table: string) => (await all<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${table}`))[0]?.n;
const runFolder = (id: string) => `owners/${aliceId}/runs/${id}/`;
const meshFolder = (id: string) => `owners/${aliceId}/meshes/${id}/`;

describe("a run, deleted", () => {
  it("goes with its results, files, reports, figures and shared link, and leaves the other runs as they were", async () => {
    const [first, second] = [await run(), await run()];
    expect((await call("POST", `/api/runs/${first}/share`, alice)).status).toBeLessThan(300);
    await env.DB.prepare(
      `INSERT INTO report_figures (run_id, owner_id, space_id, kind, item, caption, position, width, height, size_bytes)
       VALUES (?1, ?2, ?2, 'support', 'fixed-1', 'x', 0, 8, 8, 9)`,
    )
      .bind(first, aliceId)
      .run();
    const kept = await (await call("GET", `/api/runs/${second}`, alice)).text();
    const response = await call("DELETE", `/api/runs/${first}`, alice);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect((await call("GET", `/api/runs/${first}`, alice)).status).toBe(404);
    expect(await files(runFolder(first))).toEqual([]);
    expect([await count("share_links"), await count("report_figures")]).toEqual([0, 0]);
    expect(await (await call("GET", `/api/runs/${second}`, alice)).text()).toBe(kept);
    expect(await files(runFolder(second))).toEqual([...RUN_FILES, "reports/report.pdf", "figures/view-1.png"].sort());
    // Its mesh is the simulation's still.
    expect(await files(meshFolder(meshId))).toEqual(["display.bin", "mesh.bin", "quality.bin"]);
    // A second time it is not there.
    expect((await call("DELETE", `/api/runs/${first}`, alice)).status).toBe(404);
  });

  it("gives back no solver time and no start of the day: its job, statistics and ledger entry stay", async () => {
    const id = await run();
    const record = async () => [
      await all(env.DB, "SELECT * FROM ledger_entries ORDER BY seq"),
      await all(env.DB, "SELECT * FROM jobs ORDER BY id"),
      await queueCounts(env.DB, aliceId, "standard"),
      ((await (await call("GET", "/api/usage", alice)).json()) as { usedSeconds?: number }).usedSeconds,
    ];
    const before = await record();
    expect((before[0] as Row[]).length).toBe(1);
    expect((await call("DELETE", `/api/runs/${id}`, alice)).status).toBe(204);
    expect(await record()).toEqual(before);
    const usage = (await (await call("GET", "/api/usage/jobs", alice)).json()) as { usage: { jobs: { type: string; seconds: number; run: unknown }[] } };
    expect(JSON.stringify(usage)).toContain('"seconds":12');
  });

  it("leaves every other run its number, everywhere one is shown, and its own is not given again", async () => {
    const [first, , third] = [await run(), await run(), await run()];
    expect(await numbers()).toEqual([1, 2, 3]);
    await call("DELETE", `/api/runs/${first}`, alice);
    expect(await numbers()).toEqual([2, 3]);
    await call("DELETE", `/api/runs/${third}`, alice);
    expect(await numbers()).toEqual([2]);
    const fourth = await run();
    expect(await numbers()).toEqual([2, 4]);
    expect((await getRun(env.DB, aliceId, fourth))?.number).toBe(4);
    // The project's page, its job strip and the data download count the same.
    const page = validateProjectPageResponse(await (await call("GET", `/api/projects/${projectId}/page`, alice)).json());
    if (!page.ok) throw new Error(page.errors.join(" "));
    expect(JSON.stringify(page.value)).toContain('"number":4');
    expect((await projectJobs(env.DB, aliceId, projectId)).filter((j) => j.job.type === "solve").map((j) => j.runNumber).sort()).toEqual([2, 4]);
    const records = { ...(await exportRecords(env.DB, aliceId)), exportedAt: "2026-12-24T00:00:00.000Z" } as unknown as DataExport;
    const layout = archiveLayout(records, [{ key: `runs/${fourth}/deck.inp`, bytes: 8, stored: `${runFolder(fourth)}deck.inp` }]);
    expect(layout.some((entry) => entry.path.includes(`/runs/Run 4 (${fourth.slice(0, 8)})/`))).toBe(true);
  });

  it("is forgotten by a run that solved its setup again", async () => {
    const first = await run();
    const again = await run({ rerunOf: first });
    expect((await call("DELETE", `/api/runs/${first}`, alice)).status).toBe(204);
    expect((await runsOf())[0]).toMatchObject({ id: again, number: 2, rawOutput: { rerunOf: null } });
  });

  it("is refused while it solves, while its report is made and in the trash, and nothing changes", async () => {
    const solving = await run({ status: "solving" });
    const reported = await run();
    await env.DB.prepare("INSERT INTO jobs (id, owner_id, space_id, type, target_id, status) VALUES ('report-1', ?1, ?1, 'report', ?2, 'queued')")
      .bind(aliceId, reported)
      .run();
    const before = [await all(env.DB, "SELECT * FROM runs ORDER BY id"), await all(env.DB, "SELECT * FROM simulations"), await files("")];
    const busy = await call("DELETE", `/api/runs/${solving}`, alice);
    expect([busy.status, await busy.json()]).toEqual([409, { error: "The run is still solving. Cancel it and wait until it has stopped, then delete it." }]);
    const making = await call("DELETE", `/api/runs/${reported}`, alice);
    expect([making.status, await making.json()]).toEqual([409, { error: "A report of this run is being made. Wait for it to finish, then delete the run." }]);
    await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE id = 'report-1'").run();
    await env.DB.prepare("UPDATE projects SET deleted_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").bind(projectId).run();
    const trashed = await call("DELETE", `/api/runs/${reported}`, alice);
    await env.DB.prepare("UPDATE projects SET deleted_at = NULL WHERE id = ?").bind(projectId).run();
    expect(trashed.status).toBe(409);
    expect([await all(env.DB, "SELECT * FROM runs ORDER BY id"), await all(env.DB, "SELECT * FROM simulations"), await files("")]).toEqual(before);
  });

  it("takes its mesh with it once no named mesh and no other run uses that mesh", async () => {
    const [first, second] = [await run(), await run()];
    expect((await call("DELETE", `/api/simulations/${simulationId}/meshes/mesh-1`, alice)).status).toBe(204);
    await call("DELETE", `/api/runs/${first}`, alice);
    expect(await count("meshes")).toBe(1);
    expect((await call("GET", `/api/runs/${second}/mesh`, alice)).status).toBe(200);
    await call("DELETE", `/api/runs/${second}`, alice);
    expect(await count("meshes")).toBe(0);
    expect(await files(meshFolder(meshId))).toEqual([]);
  });

  it("leaves the files a copy names, and a copy leaves its original's", async () => {
    const original = await run();
    const copy = await run({ filesAt: runFolder(original) });
    expect((await call("DELETE", `/api/runs/${original}`, alice)).status).toBe(204);
    // The copy names the files directly in the folder; the original's reports and figures were its own.
    expect(await files(runFolder(original))).toEqual([...RUN_FILES].sort());
    expect((await call("GET", `/api/runs/${copy}/fields`, alice)).status).toBe(200);
    // The last record that names them takes them.
    expect((await call("DELETE", `/api/runs/${copy}`, alice)).status).toBe(204);
    expect(await files(runFolder(original))).toEqual([]);

    const kept = await run();
    const other = await run({ filesAt: runFolder(kept) });
    expect((await call("DELETE", `/api/runs/${other}`, alice)).status).toBe(204);
    expect((await files(runFolder(kept))).length).toBe(RUN_FILES.length + 2);
  });

  it("takes the raw output no run keeps any more: the original's when the copy's was removed, and the other way round", async () => {
    const removed = (id: string) => env.DB.prepare("UPDATE runs SET raw_removed_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").bind(id).run();
    const original = await run();
    const copy = await run({ filesAt: runFolder(original) });
    await removed(copy);
    await call("DELETE", `/api/runs/${original}`, alice);
    expect(await files(runFolder(original))).toEqual(RUN_FILES.filter((name) => !name.startsWith("results.")).sort());

    const swept = await run();
    const keeper = await run({ filesAt: runFolder(swept) });
    await removed(swept);
    await call("DELETE", `/api/runs/${keeper}`, alice);
    expect((await files(runFolder(swept))).some((name) => name.startsWith("results."))).toBe(false);
    expect(await files(runFolder(swept))).toContain("deck.inp");
  });

  it("is gone for its owner even when the file store does not answer, which is written to the log", async () => {
    const id = await run();
    const row = await getRun(env.DB, aliceId, id);
    if (row === null) throw new Error(id);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = () => Promise.reject(new Error("the store is down"));
    const broken = { list: down, delete: down } as unknown as R2Bucket;
    expect(await deleteRun(env.DB, broken, aliceId, row)).toBe("deleted");
    expect(log).toHaveBeenCalled();
    expect(await listRuns(env.DB, aliceId, simulationId)).toEqual([]);
  });
});

describe("a request that a run's deletion overtakes", () => {
  /** The file store, with `before` run once, just before the first file is written to it. */
  function storeAfter(before: () => Promise<void>): R2Bucket {
    let first = true;
    return new Proxy(env.FILES, {
      get(store, name) {
        const own = Reflect.get(store, name) as unknown;
        if (typeof own !== "function") return own;
        return async (...given: unknown[]) => {
          if (name === "put" && first) {
            first = false;
            await before();
          }
          return (own as (...values: unknown[]) => unknown).apply(store, given);
        };
      },
    });
  }

  it("queues no report of a run that is gone, and one that was queued first keeps the run", async () => {
    const id = await run();
    const params = {} as Parameters<typeof queueReport>[3];
    const job = await queueReport(env.DB, aliceId, id, params);
    expect(job).toMatchObject({ type: "report", targetId: id, status: "queued" });
    expect((await call("DELETE", `/api/runs/${id}`, alice)).status).toBe(409);
    await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE id = ?").bind(job?.id).run();
    expect((await call("DELETE", `/api/runs/${id}`, alice)).status).toBe(204);
    const jobs = await count("jobs");
    expect(await queueReport(env.DB, aliceId, id, params)).toBeNull();
    expect(await count("jobs")).toBe(jobs);
  });

  it("keeps no figure that came in after the run's files were removed", async () => {
    const id = await run();
    const png = new Uint8Array(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 8, 0, 0, 0, 8, 8, 6]);
    const FILES = storeAfter(async () => {
      expect((await call("DELETE", `/api/runs/${id}`, alice)).status).toBe(204);
    });
    const response = await app.request(
      `http://localhost/api/runs/${id}/figures/support/${fixture.supports[0]?.id}?caption=x&position=0`,
      { method: "PUT", headers: { Cookie: alice, "Content-Type": "application/octet-stream" }, body: png },
      { ...env, FILES },
    );
    expect(response.status).toBe(404);
    expect(await count("report_figures")).toBe(0);
    expect(await files(runFolder(id))).toEqual([]);
  });

  it("solves a run's setup again without naming the run, once that is gone", async () => {
    const [kept, gone] = [await run(), await run()];
    expect((await call("DELETE", `/api/runs/${gone}`, alice)).status).toBe(204);
    const again = async (rerunOf: string) => {
      const machine = { size: "medium" } as Parameters<typeof createRun>[2]["machine"];
      const estimate = { seconds: 1 } as Parameters<typeof createRun>[2]["estimate"];
      const spec = { ...fixture, geometryId } as unknown as SimulationSpec;
      const made = await createRun(env.DB, aliceId, { simulationId, meshId, spec, machine, estimate, stopLimit: { multiplier: 3, seconds: 60 }, rerunOf });
      return made?.run.rerunOf;
    };
    expect([await again(gone), await again(kept)]).toEqual([null, kept]);
  });

  it("is itself seen through when the page that asked is closed before the answer", async () => {
    const id = await run();
    for (const path of [`/api/runs/${id}`, `/api/simulations/${simulationId}/meshes/mesh-1`]) {
      const handedOn: Promise<unknown>[] = [];
      const context = { waitUntil: (work: Promise<unknown>) => handedOn.push(work), passThroughOnException: () => {}, props: {} };
      const request = new Request(`http://localhost${path}`, { method: "DELETE", headers: { Cookie: alice } });
      expect((await app.fetch(request, env, context as unknown as ExecutionContext)).status).toBe(204);
      expect(handedOn).toHaveLength(1);
      expect(await handedOn[0]).toBe("deleted");
    }
  });
});

describe("a generated mesh, deleted", () => {
  const remove = (key = "mesh-1", simulation = simulationId) => call("DELETE", `/api/simulations/${simulation}/meshes/${key}`, alice);
  const made = async (simulation = simulationId) => {
    const body = validateSimulationMeshesResponse(await (await call("GET", `/api/simulations/${simulation}/meshes`, alice)).json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    return body.value.meshes.map((m) => [m.meshId, m.mesh?.id ?? null]);
  };

  it("goes with its files, its settings stay, and it can be generated again", async () => {
    const spec = async () => (await all(env.DB, "SELECT spec, spec_version FROM simulations WHERE id = ?", simulationId))[0];
    const before = await spec();
    const response = await remove();
    expect([response.status, await response.text()]).toEqual([204, ""]);
    expect(await made()).toEqual([["mesh-1", null]]);
    expect([await count("meshes"), await count("simulation_meshes")]).toEqual([0, 0]);
    expect(await files(meshFolder(meshId))).toEqual([]);
    expect(await spec()).toEqual(before);
    // The mesh job and its time stay on the record.
    expect(await all(env.DB, "SELECT status FROM jobs WHERE target_id = ?", meshId)).toEqual([{ status: "succeeded" }]);
    const again = await remove();
    expect([again.status, await again.json()]).toEqual([404, { error: "No mesh has been generated here, so there is nothing to delete." }]);
    const next = await mesh(simulationId);
    expect([next.status, next.reused]).toEqual([201, false]);
    expect(next.mesh.id).not.toBe(meshId);
  });

  it("stays with the runs solved on it, whose results still open, and is taken up again without a job", async () => {
    const id = await run();
    expect((await remove()).status).toBe(204);
    expect(await made()).toEqual([["mesh-1", null]]);
    expect((await call("GET", `/api/runs/${id}/mesh`, alice)).status).toBe(200);
    expect((await runsOf())[0]).toMatchObject({ id, meshId, mesh: { nodeCount: 100 } });
    const jobs = await count("jobs");
    const next = await mesh(simulationId);
    expect([next.status, next.reused, next.mesh.id]).toEqual([200, true, meshId]);
    expect(await count("jobs")).toBe(jobs);
  });

  it("stays while another simulation uses the same mesh", async () => {
    const other = await simulation("The same again");
    expect((await mesh(other)).mesh.id).toBe(meshId);
    expect((await remove()).status).toBe(204);
    expect(await made(other)).toEqual([["mesh-1", meshId]]);
    expect(await files(meshFolder(meshId))).toHaveLength(3);
    expect((await remove("mesh-1", other)).status).toBe(204);
    expect(await count("meshes")).toBe(0);
    expect(await files(meshFolder(meshId))).toEqual([]);
  });

  it("is refused while it is being made and in the trash", async () => {
    await env.DB.prepare("UPDATE jobs SET status = 'running' WHERE target_id = ?").bind(meshId).run();
    const busy = await remove();
    expect([busy.status, await busy.json()]).toEqual([409, { error: "The mesh is still being made. Wait for it to finish or cancel it, then delete it." }]);
    await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ?").bind(meshId).run();
    await env.DB.prepare("UPDATE projects SET deleted_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").bind(projectId).run();
    expect((await remove()).status).toBe(409);
    await env.DB.prepare("UPDATE projects SET deleted_at = NULL WHERE id = ?").bind(projectId).run();
    expect(await made()).toEqual([["mesh-1", meshId]]);
  });

  it("is a failed mesh too, whose reason goes from the tree", async () => {
    await env.DB.prepare("UPDATE meshes SET status = 'failed', problem = 'x' WHERE id = ?").bind(meshId).run();
    expect((await remove()).status).toBe(204);
    expect(await count("meshes")).toBe(0);
  });

  it("is not taken up again by a request that had just found it: the simulation is pointed at no mesh", async () => {
    expect(await deleteGeneratedMesh(env.DB, env.FILES, aliceId, simulationId, "mesh-1")).toBe("deleted");
    expect(await linkMesh(env.DB, aliceId, simulationId, meshId, "mesh-1")).toBe(false);
    expect(await all(env.DB, "SELECT mesh_id FROM simulations WHERE id = ?", simulationId)).toEqual([{ mesh_id: null }]);
    expect(await count("simulation_meshes")).toBe(0);
  });
});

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

function index(number: string): number {
  const at = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (at < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return at;
}

const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";

describe("migration 0071, the runs deleted from a simulation (ADR-397)", () => {
  const db = () => env.MIGRATION_DB;
  let tables: string[];
  let columnsBefore: Record<string, string[]>;
  let rowsBefore: Record<string, Row[]>;
  const columnsOf = async (table: string) => (await all<{ name: string }>(db(), `PRAGMA table_info(${table})`)).map((c) => c.name);
  const rowsOf = async (columns: Record<string, string[]>) => {
    const rows: Record<string, Row[]> = {};
    for (const [table, names] of Object.entries(columns)) {
      rows[table] = await all(db(), `SELECT ${names.map((n) => `"${n}"`).join(", ")} FROM ${table} ORDER BY rowid`);
    }
    return rows;
  };
  const apply = async (statements: string[]) => {
    for (let start = 0; start < statements.length; start += 100) await db().batch(statements.slice(start, start + 100).map((sql) => db().prepare(sql)));
  };

  beforeAll(async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0049") + 1));
    await apply(seedUsers(4).statements);
    await apply(script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0071")));
    tables = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map((t) => t.name);
    columnsBefore = {};
    for (const table of tables) columnsBefore[table] = await columnsOf(table);
    rowsBefore = await rowsOf(columnsBefore);
    console.log("Rows before migration 0071:", JSON.stringify(Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]))));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0071") + 1));
  });

  it("adds one empty column at the end of simulations and changes no row", async () => {
    for (const table of tables) {
      expect(await columnsOf(table), table).toEqual([...(columnsBefore[table] ?? []), ...(table === "simulations" ? ["deleted_runs"] : [])]);
    }
    expect((rowsBefore.simulations ?? []).length).toBeGreaterThan(0);
    expect(await rowsOf(columnsBefore)).toEqual(rowsBefore);
    expect(await all(db(), "SELECT COUNT(*) AS n FROM simulations WHERE deleted_runs IS NOT NULL")).toEqual([{ n: 0 }]);
  });

  it("holds the column to a list", async () => {
    const set = (value: string | null) => db().prepare("UPDATE simulations SET deleted_runs = ?").bind(value).run();
    await expect(set("{}")).rejects.toThrow(/CHECK constraint failed/);
    await expect(set("yesterday")).rejects.toThrow();
    await set('["2026-12-01T00:00:00.000Z"]');
    await set(null);
  });

  it("is taken out by its undo script, and applies again", async () => {
    await apply(script("0071-deleted-runs-undo.sql"));
    for (const table of tables) expect(await columnsOf(table), table).toEqual(columnsBefore[table]);
    expect(await rowsOf(columnsBefore)).toEqual(rowsBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0071%'")).toEqual([]);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0071") + 1));
    expect(await columnsOf("simulations")).toEqual([...(columnsBefore.simulations ?? []), "deleted_runs"]);
  });
});
