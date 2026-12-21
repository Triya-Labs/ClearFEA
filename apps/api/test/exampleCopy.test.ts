// SPDX-License-Identifier: AGPL-3.0-or-later
// Copy to my projects (M19.7c, SPEC 13.4 visitor mode item 3, 14.3; ADR-184): a signed-in user
// copies one of the server's examples into a new project of their own, with the example's
// geometry, setup, mesh and stored run, so the result shows at once without a job. The copy is the
// user's alone and editable; the example is unchanged; no ledger entry is written and no solver
// time or run is counted; and the copy survives the example's next refresh.
//
// The example's records are written here as the loader leaves them in the system space (as in
// examples.test.ts), with the files of a finished solve, and made the example's stored run through
// the loader's own report.
import {
  chosenMeshId,
  type ClassificationLine,
  defaultReportOptions,
  type ExampleLoadRequest,
  type SimulationSpec,
  type Topology,
  type TopologyFace,
  validateExampleCopyResponse,
  validateRunResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meshSettingsHash } from "../src/db/meshes";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { SPACE_OWNED_TABLES } from "../src/db/spaces";
import { queueCounts } from "../src/db/jobs";
import { namedFiles } from "../src/db/storedFiles";
import { SYSTEM_SPACE_ID } from "../src/db/users";
import type { Env } from "../src/env";
import { app } from "../src/index";
import { NOT_AN_EXAMPLE } from "../src/routes/projects";

const TOKEN = "test-verify-token-0123456789abcdef0123456789abcdef";
const CONFIG: Env = { ...env, VERIFY_TOKEN: TOKEN };
const EXAMPLE = "plate-with-hole";
const MARKER = "example-copy-41d2";
const RUN_FILES = ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"] as const;
const RESULT = { nodes: 100, software: { calculix: "2.21" } };
const ESTIMATE = {
  estimator: 1,
  nodes: 100,
  memoryBytes: 100_000_000,
  seconds: 31,
  extrapolated: false,
  sizes: [{ size: "small", cores: 2, memoryBytes: 8 * 2 ** 30, fits: true }],
  recommended: "small",
  solver: "pastix",
};
const SOFTWARE = { clearfea: "0.10.0", deckFormat: 3, calculix: "2.21", gmsh: "4.13.1", occt: "7.8.1" };
const face = (tag: number): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 0.001,
  centroid: [0, 0, 0],
  bbox: [0, 0, 0, 0.1, 0.05, 0.005],
  bodies: [1],
});
const TOPOLOGY: Topology = {
  version: 1,
  size: 0.1,
  bbox: [0, 0, 0, 0.1, 0.05, 0.005],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.8.1" },
  bodies: [{ tag: 1, volume: 1e-4, faces: [1, 2, 3] }],
  faces: [face(1), face(2), face(3)],
};
const VIEW = { camera: { position: [0.3, 0.2, 0.4], target: [0.05, 0.025, 0.01] }, hiddenBodies: [], result: null };

function call(
  method: string,
  path: string,
  options: { json?: unknown; cookie?: string; token?: string } = {},
  config: Env = CONFIG,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`;
  const body = options.json !== undefined ? JSON.stringify(options.json) : undefined;
  return Promise.resolve(app.fetch(new Request(`http://localhost${path}`, { method, headers, body }), config));
}

function cookieOf(response: Response, name: string): string {
  return (response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "").split(";")[0] ?? "";
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return cookieOf(response, "clearfea_session");
}

async function json<T>(response: Response, status = 200): Promise<T> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as T;
}

/** One load of the example as the loader leaves it: a solved run of the example's simulation, with its job, log, ledger entry and files. */
async function solvedRun(simulationId: string, meshId: string, spec: SimulationSpec, label: string): Promise<{ runId: string; jobId: string }> {
  const runId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params, machine_size, billable_ms, billed_seconds, claimed_by,
                         claimed_at, finished_at)
       VALUES (?, ?, ?, 'solve', ?, 'succeeded', '{}', 'standard', 8000, 8, 'host-1-solve', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
               strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    ).bind(jobId, SYSTEM_ACCOUNT_ID, SYSTEM_SPACE_ID, runId),
    env.DB.prepare("INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id) VALUES (?, 'use', 'solve', 8, ?)").bind(SYSTEM_ACCOUNT_ID, jobId),
    env.DB.prepare("INSERT INTO job_logs (job_id, seq, text) VALUES (?, 1, ?), (?, 2, ?)").bind(jobId, `${label} log one`, jobId, `${label} log two`),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result, estimate, software, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    ).bind(
      runId,
      SYSTEM_ACCOUNT_ID,
      SYSTEM_SPACE_ID,
      simulationId,
      meshId,
      JSON.stringify(spec),
      jobId,
      JSON.stringify(RUN_FILES),
      JSON.stringify(RESULT),
      JSON.stringify(ESTIMATE),
      JSON.stringify(SOFTWARE),
    ),
  ]);
  for (const name of RUN_FILES) await env.FILES.put(`owners/${SYSTEM_SPACE_ID}/runs/${runId}/${name}`, `${label} ${name}`);
  // A report and a figure stored beside the run: not the run's own files, so not copied.
  await env.FILES.put(`owners/${SYSTEM_SPACE_ID}/runs/${runId}/reports/r1.pdf`, `${label} report`);
  await env.FILES.put(`owners/${SYSTEM_SPACE_ID}/runs/${runId}/figures/view-1.png`, `${label} figure`);
  return { runId, jobId };
}

const load = (runId: string, fingerprint: string): ExampleLoadRequest => ({
  kind: "example",
  title: "Plate with a hole",
  summary: "A plate pulled at one end.",
  fingerprint,
  runId,
  checks: [{ name: "Peak stress", expected: "182 MPa", found: "181 MPa", error: "-0.5 %", tolerance: "5 %", ok: true }],
});

async function report(body: ExampleLoadRequest): Promise<void> {
  const response = await call("POST", `/api/examples/${EXAMPLE}/loads`, { cookie: system, json: body });
  expect(response.status, await response.clone().text()).toBe(200);
}

/** Every row of the system space in every space-owned table, the examples' table, the log chunks and every file of the space. */
async function systemSnapshot(): Promise<string> {
  const rows: Record<string, unknown[]> = {};
  for (const table of SPACE_OWNED_TABLES) {
    rows[table] = (await env.DB.prepare(`SELECT * FROM ${table} WHERE space_id = ? ORDER BY rowid`).bind(SYSTEM_SPACE_ID).all()).results;
  }
  rows.examples = (await env.DB.prepare("SELECT * FROM examples ORDER BY id").all()).results;
  rows.logs = (
    await env.DB.prepare("SELECT l.* FROM job_logs l JOIN jobs j ON j.id = l.job_id WHERE j.space_id = ? ORDER BY l.job_id, l.seq").bind(SYSTEM_SPACE_ID).all()
  ).results;
  const listed = await env.FILES.list({ prefix: `owners/${SYSTEM_SPACE_ID}/` });
  return JSON.stringify({ rows, files: listed.objects.map((o) => `${o.key} ${o.size} ${o.etag}`) });
}

const ledger = async () => (await env.DB.prepare("SELECT * FROM ledger_entries ORDER BY seq").all()).results;

let alice = "";
let bob = "";
let aliceId = "";
let bobId = "";
let system = "";
const example = {
  projectId: "",
  geometryId: "",
  preparationId: "",
  meshId: "",
  simulationId: "",
  viewId: "",
  runId: "",
  jobId: "",
  spec: {} as SimulationSpec,
};

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  const id = async (login: string) => (await env.DB.prepare("SELECT id FROM users WHERE login = ?").bind(login).first<{ id: string }>())?.id ?? "";
  aliceId = await id("alice");
  bobId = await id("bob");
  const signedIn = await call("POST", "/api/session/verification?account=system", { token: TOKEN });
  expect(signedIn.status).toBe(200);
  system = cookieOf(signedIn, "clearfea_verification");

  // The example's project, geometry, mesh, simulation, saved view and report options, in the system space.
  Object.assign(example, {
    projectId: crypto.randomUUID(),
    geometryId: crypto.randomUUID(),
    preparationId: crypto.randomUUID(),
    meshId: crypto.randomUUID(),
    simulationId: crypto.randomUUID(),
    viewId: crypto.randomUUID(),
  });
  example.spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId: example.geometryId };
  const s = SYSTEM_SPACE_ID;
  const o = SYSTEM_ACCOUNT_ID;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO projects (id, owner_id, space_id, name, description, default_unit_system, thumbnail_at) VALUES (?, ?, ?, 'Plate with a hole', 'The tutorial plate.', 'metric-mm', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    ).bind(example.projectId, o, s),
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, sha256, status, declared_unit, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count, size, bbox)
       VALUES (?, ?, ?, ?, 'plate-with-hole.step', 100, ?, 'ready', 'mm', 'mm', 0.001, 'mm', 1, 1, 7, 0.1, '[0,0,0,0.1,0.05,0.005]')`,
    ).bind(example.geometryId, o, s, example.projectId, "c".repeat(64)),
    // Its first preparation, as the import's outcome makes it (M20.3a): the import job is not kept here.
    env.DB.prepare(
      `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, body_count, face_count, size, bbox)
       VALUES (?, ?, ?, ?, 1, 1, 7, 0.1, '[0,0,0,0.1,0.05,0.005]')`,
    ).bind(example.preparationId, o, s, example.geometryId),
    // Its mesh, made from that preparation (M20.4b).
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, space_id, geometry_id, preparation_id, size, element_order, local_sizes, status, node_count, element_count,
                           quality, edge_count, settings_hash)
       VALUES (?, ?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, '[]', 'ready', 100, 40, '{"worst":0.4}', 12, 'system-hash')`,
    ).bind(example.meshId, o, s, example.geometryId, example.preparationId),
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, preparation_id, name, analysis_type, spec_version, spec, mesh_id)
       VALUES (?, ?, ?, ?, ?, ?, 'Plate with a hole', 'linear_static', 1, ?, ?)`,
    ).bind(example.simulationId, o, s, example.geometryId, example.projectId, example.preparationId, JSON.stringify(example.spec), example.meshId),
    env.DB.prepare("INSERT INTO simulation_meshes (simulation_id, owner_id, space_id, mesh_key, mesh_id) VALUES (?, ?, ?, ?, ?)").bind(
      example.simulationId,
      o,
      s,
      chosenMeshId(example.spec),
      example.meshId,
    ),
    env.DB.prepare("INSERT INTO views (id, owner_id, space_id, simulation_id, name, settings) VALUES (?, ?, ?, ?, 'Example', ?)").bind(
      example.viewId,
      o,
      s,
      example.simulationId,
      JSON.stringify(VIEW),
    ),
    env.DB.prepare("INSERT INTO report_options (simulation_id, owner_id, space_id, options) VALUES (?, ?, ?, ?)").bind(
      example.simulationId,
      o,
      s,
      JSON.stringify({ ...defaultReportOptions("Plate with a hole", "metric-mm"), views: [example.viewId, "a-view-deleted-since"] }),
    ),
  ]);
  const prefix = `owners/${SYSTEM_SPACE_ID}`;
  await env.FILES.put(`${prefix}/projects/${example.projectId}/thumbnail.png`, `${MARKER} thumbnail`);
  await env.FILES.put(`${prefix}/geometries/${example.geometryId}/model.step`, `ISO-10303-21; ${MARKER}`);
  await env.FILES.put(`${prefix}/geometries/${example.geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`${prefix}/geometries/${example.geometryId}/display.bin`, `${MARKER} display`);
  await env.FILES.put(`${prefix}/meshes/${example.meshId}/mesh.bin`, `${MARKER} mesh`);
  await env.FILES.put(`${prefix}/meshes/${example.meshId}/display.bin`, `${MARKER} mesh display`);
  Object.assign(example, await solvedRun(example.simulationId, example.meshId, example.spec, MARKER));
  await report(load(example.runId, "a".repeat(64)));
});

interface Copied {
  project: { id: string; name: string; description: string | null; folderId: string | null; unitSystem: string; thumbnailAt: string | null };
  simulationId: string;
  runId: string;
}

async function copy(cookie: string, body?: unknown, id = EXAMPLE): Promise<Response> {
  return call("POST", `/api/projects/examples/${id}/copy`, { cookie, ...(body !== undefined && { json: body }) });
}

async function copied(cookie: string, body?: unknown): Promise<Copied> {
  const answer = await json<unknown>(await copy(cookie, body), 201);
  const parsed = validateExampleCopyResponse(answer);
  if (!parsed.ok) throw new Error(parsed.errors.join(" "));
  return parsed.value as Copied;
}

describe("copy to my projects", () => {
  let mine: Copied;
  let before = "";

  beforeAll(async () => {
    before = await systemSnapshot();
    mine = await copied(alice);
  });

  it("makes a project of the user's own with the example's geometry, setup, saved views, mesh and stored run", async () => {
    expect(mine.project).toMatchObject({ name: "Plate with a hole", folderId: null, unitSystem: "metric-mm" });
    // The example's description is not copied: the copy is named after the example (ADR-188 item 8).
    expect(mine.project.description).toBeNull();
    expect(mine.project.thumbnailAt).not.toBeNull();
    const ids = [mine.project.id, mine.simulationId, mine.runId];
    for (const id of ids) expect([example.projectId, example.simulationId, example.runId]).not.toContain(id);

    // The simulation: the stored run's setup, on the copy's own geometry, in the copy's project.
    const { simulation } = await json<{ simulation: { id: string; geometryId: string; name: string; spec: SimulationSpec } }>(
      await call("GET", `/api/simulations/${mine.simulationId}`, { cookie: alice }),
    );
    expect(await env.DB.prepare("SELECT project_id FROM simulations WHERE id = ?").bind(mine.simulationId).first()).toEqual({ project_id: mine.project.id });
    expect(simulation.name).toBe("Plate with a hole");
    expect(simulation.geometryId).not.toBe(example.geometryId);
    expect(simulation.spec).toEqual({ ...example.spec, geometryId: simulation.geometryId });
    const { geometry } = await json<{ geometry: { id: string; status: string; name: string } }>(
      await call("GET", `/api/geometries/${simulation.geometryId}`, { cookie: alice }),
    );
    expect(geometry).toMatchObject({ status: "ready", name: "plate-with-hole.step" });
    expect(await env.DB.prepare("SELECT project_id FROM geometries WHERE id = ?").bind(geometry.id).first()).toEqual({ project_id: mine.project.id });

    // The run: succeeded, with the stored run's result, files, versions and estimate, saying where it came from.
    const runAnswer = validateRunResponse(await json(await call("GET", `/api/runs/${mine.runId}`, { cookie: alice })));
    if (!runAnswer.ok) throw new Error(runAnswer.errors.join(" "));
    const run = runAnswer.value.run;
    expect(run).toMatchObject({
      simulationId: mine.simulationId,
      number: 1,
      status: "succeeded",
      stage: null,
      progress: null,
      result: RESULT,
      files: [...RUN_FILES],
      estimate: ESTIMATE,
      software: SOFTWARE,
      usage: null,
      copiedFrom: { exampleId: EXAMPLE, title: "Plate with a hole" },
    });
    expect(run.spec).toEqual(simulation.spec);
    expect(runAnswer.value.wait).toBeUndefined();

    // The mesh it was solved on, ready, as the simulation's chosen mesh, so the setup opens meshed.
    const { mesh } = await json<{ mesh: { id: string; status: string; nodeCount: number; elementCount: number } | null }>(
      await call("GET", `/api/simulations/${mine.simulationId}/mesh`, { cookie: alice }),
    );
    expect(mesh).toMatchObject({ id: run.meshId, status: "ready", nodeCount: 100, elementCount: 40 });
    expect(run.meshId).not.toBe(example.meshId);

    // The saved views and report options, with the report's views pointing at the copy's views.
    const { views } = await json<{ views: Array<{ id: string; name: string; settings: unknown }> }>(
      await call("GET", `/api/simulations/${mine.simulationId}/views`, { cookie: alice }),
    );
    expect(views.map((view) => [view.name, view.settings])).toEqual([["Example", VIEW]]);
    expect(views[0]?.id).not.toBe(example.viewId);
    const options = await json<{ options: { views: string[]; sections: string[] }; saved: boolean }>(
      await call("GET", `/api/simulations/${mine.simulationId}/report-options`, { cookie: alice }),
    );
    expect(options.saved).toBe(true);
    expect(options.options.views).toEqual([views[0]?.id]);

    // The project is on the user's home.
    const home = await json<{ projects: Array<{ id: string }> }>(await call("GET", "/api/projects", { cookie: alice }));
    expect(home.projects.map((p) => p.id)).toContain(mine.project.id);
  });

  it("sets the copy up on a copy of the example's preparation, of the copy's own geometry (M20.3a, ADR-211)", async () => {
    const copy = await env.DB.prepare(
      `SELECT p.id, p.owner_id, p.space_id, p.geometry_id, p.number, p.recipe, p.job_id, p.body_count, p.face_count, p.size, p.bbox
         FROM simulations s JOIN preparations p ON p.id = s.preparation_id WHERE s.id = ?`,
    )
      .bind(mine.simulationId)
      .first<Record<string, unknown>>();
    const geometry = await env.DB.prepare("SELECT geometry_id FROM simulations WHERE id = ?").bind(mine.simulationId).first<{ geometry_id: string }>();
    expect(copy).toEqual({
      id: expect.any(String),
      owner_id: aliceId,
      space_id: aliceId,
      geometry_id: geometry?.geometry_id,
      number: 1,
      recipe: null,
      job_id: null,
      body_count: 1,
      face_count: 7,
      size: 0.1,
      bbox: "[0,0,0,0.1,0.05,0.005]",
    });
    expect(copy?.id).not.toBe(example.preparationId);
    // The copy's geometry has that one preparation, and the example's keeps its own.
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM preparations WHERE geometry_id = ?").bind(geometry?.geometry_id).first()).toEqual({ n: 1 });
    expect(await env.DB.prepare("SELECT id FROM preparations WHERE geometry_id = ?").bind(example.geometryId).all()).toMatchObject({
      results: [{ id: example.preparationId }],
    });
  });

  it("serves the result at once from the example's files, which the copy names", async () => {
    for (const [path, stored] of [
      ["surface", "surface.bin"],
      ["fields", "fields.bin"],
      ["nodes", "nodes.bin"],
      ["files/deck.inp", "deck.inp"],
      ["files/solver.log", "solver.log"],
      ["files/results.frd", "results.frd"],
    ] as const) {
      const response = await call("GET", `/api/runs/${mine.runId}/${path}`, { cookie: alice });
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).toBe(`${MARKER} ${stored}`);
    }
    // The solver files in one ZIP (M21.11): the example's own, which the copy names. Its entries
    // are stored, not compressed, so each file's text stands in the archive as it is.
    const bundle = await call("GET", `/api/runs/${mine.runId}/bundle`, { cookie: alice });
    expect(bundle.status).toBe(200);
    const archive = new TextDecoder("latin1").decode(await bundle.arrayBuffer());
    for (const name of ["deck.inp", "solver.log", "results.frd", "results.dat"]) {
      expect(archive, name).toContain(`clearfea-run-${mine.runId.slice(0, 8)}/${name}`);
      expect(archive, name).toContain(`${MARKER} ${name}`);
    }
    expect(await (await call("GET", `/api/runs/${mine.runId}/mesh`, { cookie: alice })).text()).toBe(`${MARKER} mesh`);
    const { simulation } = await json<{ simulation: { geometryId: string } }>(await call("GET", `/api/simulations/${mine.simulationId}`, { cookie: alice }));
    expect(await (await call("GET", `/api/geometries/${simulation.geometryId}/display`, { cookie: alice })).text()).toBe(`${MARKER} display`);
    expect(await (await call("GET", `/api/projects/${mine.project.id}/thumbnail`, { cookie: alice })).text()).toBe(`${MARKER} thumbnail`);
    // The solver log as the run's log panel reads it.
    const log = await json<{ chunks: Array<{ text: string }> }>(await call("GET", `/api/runs/${mine.runId}/log?after=0`, { cookie: alice }));
    expect(JSON.stringify(log)).toContain(`${MARKER} log one`);
    expect(JSON.stringify(log)).toContain(`${MARKER} log two`);

    // The copy stores no file (M20.3e, ADR-227): nothing of its records is under alice's prefix.
    const listed = await env.FILES.list({ prefix: `owners/${aliceId}/` });
    const { run: copiedRun } = await json<{ run: { meshId: string } }>(await call("GET", `/api/runs/${mine.runId}`, { cookie: alice }));
    const copied = [mine.project.id, simulation.geometryId, mine.runId, copiedRun.meshId];
    expect(listed.objects.map((o) => o.key).filter((key) => copied.some((id) => key.includes(id)))).toEqual([]);
    // Her storage counts the files her records name as hers, by the keys they would have in her own
    // folder; the run's reports and figures were not taken along.
    const named = (await namedFiles(env.DB, env.FILES, aliceId)).map((file) => file.key);
    for (const name of RUN_FILES) expect(named).toContain(`runs/${mine.runId}/${name}`);
    for (const name of ["model.step", "topology.json", "display.bin"]) expect(named).toContain(`geometries/${simulation.geometryId}/${name}`);
    expect(named).toContain(`meshes/${copiedRun.meshId}/mesh.bin`);
    expect(named).toContain(`projects/${mine.project.id}/thumbnail.png`);
    expect(named.some((key) => key.startsWith(`runs/${mine.runId}/reports/`))).toBe(false);
    expect(named.some((key) => key.startsWith(`runs/${mine.runId}/figures/`))).toBe(false);
    expect(named.some((key) => key.includes(SYSTEM_SPACE_ID))).toBe(false);
  });

  it("writes every record of the copy in the user's own space, owned by the user", async () => {
    for (const table of SPACE_OWNED_TABLES) {
      const { results } = await env.DB.prepare(`SELECT owner_id FROM ${table} WHERE space_id = ? AND owner_id <> ?`).bind(aliceId, aliceId).all();
      expect(results, table).toEqual([]);
    }
    const run = await env.DB.prepare("SELECT space_id, owner_id, job_id, pinned, rerun_of FROM runs WHERE id = ?").bind(mine.runId).first<{ job_id: string }>();
    expect(run).toMatchObject({ space_id: aliceId, owner_id: aliceId, pinned: 0, rerun_of: null });
    // The copy's mesh is found again by a mesh request of the same settings on the copy's preparation.
    const mesh = await env.DB.prepare(
      `SELECT m.settings_hash, m.job_id, g.scaling, m.geometry_id, m.preparation_id, s.preparation_id AS setup_preparation_id
         FROM meshes m JOIN geometries g ON g.id = m.geometry_id JOIN runs r ON r.mesh_id = m.id JOIN simulations s ON s.id = r.simulation_id
        WHERE r.id = ?`,
    )
      .bind(mine.runId)
      .first<{ settings_hash: string; job_id: string | null; scaling: number; geometry_id: string; preparation_id: string | null; setup_preparation_id: string | null }>();
    expect(mesh?.job_id).toBeNull();
    expect(mesh?.preparation_id).toEqual(expect.any(String));
    expect(mesh?.preparation_id).not.toBe(example.preparationId);
    expect(mesh?.preparation_id).toBe(mesh?.setup_preparation_id);
    expect(mesh?.settings_hash).toBe(
      await meshSettingsHash({ geometryId: mesh?.geometry_id ?? "", scaling: 1, size: { value: 5, unit: "mm" }, order: 2, local: [] }),
    );
  });

  it("is the user's alone: another user finds none of it", async () => {
    for (const path of [
      `/api/projects/${mine.project.id}`,
      `/api/simulations/${mine.simulationId}`,
      `/api/runs/${mine.runId}`,
      `/api/runs/${mine.runId}/surface`,
      `/api/runs/${mine.runId}/log?after=0`,
    ]) {
      const response = await call("GET", path, { cookie: bob });
      expect(response.status, path).toBe(404);
    }
    const home = await json<{ projects: Array<{ id: string }> }>(await call("GET", "/api/projects", { cookie: bob }));
    expect(home.projects.map((p) => p.id)).not.toContain(mine.project.id);
    // Bob's own copy is another project, in his space.
    const his = await copied(bob);
    expect(his.project.id).not.toBe(mine.project.id);
    expect(await env.DB.prepare("SELECT space_id FROM projects WHERE id = ?").bind(his.project.id).first()).toEqual({ space_id: bobId });
    expect((await call("GET", `/api/runs/${his.runId}`, { cookie: alice })).status).toBe(404);
  });

  it("is editable: the user renames it and changes its setup, and the example does not change", async () => {
    const renamed = await call("PATCH", `/api/projects/${mine.project.id}`, { cookie: alice, json: { name: "My plate" } });
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    const { simulation } = await json<{ simulation: { spec: SimulationSpec } }>(await call("GET", `/api/simulations/${mine.simulationId}`, { cookie: alice }));
    const changed = { ...simulation.spec, mesh: { ...simulation.spec.mesh, size: { value: 4, unit: "mm" } } };
    const saved = await call("PUT", `/api/simulations/${mine.simulationId}/spec`, { cookie: alice, json: changed });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const view = await call("POST", `/api/simulations/${mine.simulationId}/views`, { cookie: alice, json: { name: "Mine", settings: VIEW } });
    expect(view.status, await view.clone().text()).toBeLessThan(300);
    // The example a visitor opens is as it was.
    const visited = await json<{ simulation: { spec: SimulationSpec } }>(await call("GET", `/api/visit/${EXAMPLE}/simulation`));
    expect(visited.simulation.spec).toEqual(example.spec);
    const visitedProject = (await json<{ project: { name: string; description: string | null } }>(await call("GET", `/api/visit/${EXAMPLE}/project`))).project;
    expect(visitedProject).toMatchObject({ name: "Plate with a hole", description: "The tutorial plate." });
  });

  it("writes no ledger entry and counts no solver time, no run of the day and no job of the project", async () => {
    const entries = await ledger();
    const usage = await json<{ usedTodaySeconds: number }>(await call("GET", "/api/usage", { cookie: alice }));
    const jobs = await json<{ usage: { usedSeconds: number; jobs: unknown[] } }>(await call("GET", "/api/usage/jobs", { cookie: alice }));
    const counts = await queueCounts(env.DB, aliceId, "standard");
    const another = await copied(alice);
    expect(await ledger()).toEqual(entries);
    expect(await json<{ usedTodaySeconds: number }>(await call("GET", "/api/usage", { cookie: alice }))).toEqual(usage);
    expect(await json<{ usage: unknown }>(await call("GET", "/api/usage/jobs", { cookie: alice }))).toEqual(jobs);
    expect(await queueCounts(env.DB, aliceId, "standard")).toEqual(counts);
    expect(await json<{ jobs: unknown[] }>(await call("GET", `/api/projects/${another.project.id}/jobs`, { cookie: alice }))).toEqual({ jobs: [] });
    // The run's job is a no-op job that never ran: no machine size, no claim, no time.
    const job = await env.DB.prepare(
      "SELECT j.type, j.status, j.machine_size, j.claimed_by, j.billed_seconds, j.space_id FROM jobs j JOIN runs r ON r.job_id = j.id WHERE r.id = ?",
    )
      .bind(another.runId)
      .first();
    expect(job).toEqual({ type: "noop", status: "succeeded", machine_size: null, claimed_by: null, billed_seconds: null, space_id: aliceId });
  });

  it("counts against no one: a copy adds nothing to the user's storage, and the system space's holds the files (SPEC 15.6, ADR-322)", async () => {
    type Storage = { storage: { usedBytes: number; trashBytes: number; parts: Array<{ kind: string; bytes: number; files: number }> } };
    const storage = async (cookie: string) => {
      const { usedBytes, trashBytes, parts } = (await json<Storage>(await call("GET", "/api/storage", { cookie }))).storage;
      return { usedBytes, trashBytes, parts };
    };
    const hers = await storage(alice);
    const named = (await namedFiles(env.DB, env.FILES, aliceId)).length;
    const another = await copied(alice);
    // The copy's records name the example's files, which the data download still holds for her...
    expect((await namedFiles(env.DB, env.FILES, aliceId)).length).toBeGreaterThan(named);
    // ...but none of them is counted against her, and the copy's run lists no raw output of hers.
    const after = await storage(alice);
    expect(after).toEqual(hers);
    const runs = (await json<{ storage: { runs: Array<{ id: string; bytes: number }> } }>(await call("GET", "/api/storage", { cookie: alice }))).storage.runs;
    expect(runs.find((run) => run.id === another.runId)?.bytes).toBe(0);
    // The system account's own storage counts the example's files, which its space holds.
    const theirs = await storage(system);
    expect(theirs.usedBytes).toBeGreaterThan(0);
    expect(theirs.parts.find((part) => part.kind === "rawOutput")?.bytes).toBeGreaterThan(0);
  });

  it("left the example as it was, row by row and file by file", async () => {
    expect(await systemSnapshot()).toBe(before);
  });

  it("survives the example's next refresh", async () => {
    // A refresh: a new load becomes the stored run. The old run keeps its files, which the copy
    // names (M20.3e); nothing removes a file a record names.
    const next = await solvedRun(example.simulationId, example.meshId, example.spec, `${MARKER}-next`);
    await report(load(next.runId, "b".repeat(64)));
    const listed = await json<{ examples: Array<{ id: string; runId: string }> }>(await call("GET", "/api/examples"));
    expect(listed.examples.find((e) => e.id === EXAMPLE)?.runId).toBe(next.runId);
    const run = await json<{ run: { status: string; copiedFrom: unknown; result: unknown } }>(await call("GET", `/api/runs/${mine.runId}`, { cookie: alice }));
    expect(run.run).toMatchObject({ status: "succeeded", copiedFrom: { exampleId: EXAMPLE, title: "Plate with a hole" }, result: RESULT });
    expect(await (await call("GET", `/api/runs/${mine.runId}/fields`, { cookie: alice })).text()).toBe(`${MARKER} fields.bin`);
    expect(await (await call("GET", `/api/runs/${mine.runId}/mesh`, { cookie: alice })).text()).toBe(`${MARKER} mesh`);
    // A copy made now is of the new stored run.
    const fresh = await copied(alice);
    expect(await (await call("GET", `/api/runs/${fresh.runId}/fields`, { cookie: alice })).text()).toBe(`${MARKER}-next fields.bin`);
  });

  it("takes a name and a folder of the user's own", async () => {
    const folder = await json<{ folder: { id: string } }>(await call("POST", "/api/folders", { cookie: alice, json: { name: "Examples I copied" } }), 201);
    const named = await copied(alice, { name: "  Plate for the course  ", folderId: folder.folder.id });
    expect(named.project).toMatchObject({ name: "Plate for the course", folderId: folder.folder.id });
  });

  it("refuses an example the server does not hold, a folder that is not the user's, an empty name and a visitor", async () => {
    const projects = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM projects").first<{ n: number }>())?.n;
    const count = await projects();
    for (const id of ["no-such-example", "Not%20an%20id", "..%2Fplate-with-hole"]) {
      const response = await copy(alice, undefined, id);
      expect(response.status, id).toBe(404);
      expect(await response.json(), id).toEqual({ error: NOT_AN_EXAMPLE });
    }
    const bobsFolder = await json<{ folder: { id: string } }>(await call("POST", "/api/folders", { cookie: bob, json: { name: "Bob's" } }), 201);
    for (const folderId of [bobsFolder.folder.id, "no-such-folder"]) {
      const response = await copy(alice, { folderId });
      expect(response.status, folderId).toBe(400);
    }
    expect((await copy(alice, { name: "   " })).status).toBe(400);
    expect((await copy(alice, { colour: "red" })).status).toBe(400);
    // Without a sign-in: a visitor reads the example but copies nothing.
    expect((await call("POST", `/api/projects/examples/${EXAMPLE}/copy`)).status).toBe(401);
    expect(await projects()).toBe(count);
  });

  it("takes the solver log only from a job in the system space", async () => {
    // The stored run's job, moved into another space: its log is not read through the example.
    const stored = await env.DB.prepare("SELECT r.job_id FROM examples e JOIN runs r ON r.id = e.run_id WHERE e.id = ?")
      .bind(EXAMPLE)
      .first<{ job_id: string }>();
    const jobId = stored?.job_id ?? "";
    await env.DB.prepare("UPDATE jobs SET space_id = ? WHERE id = ?").bind(bobId, jobId).run();
    try {
      const taken = await copied(alice);
      const log = await json<{ text: string; next: number }>(await call("GET", `/api/runs/${taken.runId}/log?after=0`, { cookie: alice }));
      expect(log).toMatchObject({ text: "", next: 0 });
    } finally {
      await env.DB.prepare("UPDATE jobs SET space_id = ? WHERE id = ?").bind(SYSTEM_SPACE_ID, jobId).run();
    }
    const again = await copied(alice);
    const log = await json<{ text: string; next: number }>(await call("GET", `/api/runs/${again.runId}/log?after=0`, { cookie: alice }));
    expect(log.text).toContain(`${MARKER}-next log one`);
    expect(log.text).toContain(`${MARKER}-next log two`);
  });
});

describe("a copy that fails partway", () => {
  const projects = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM projects").first<{ n: number }>())?.n;
  const keysOf = async (owner: string) => (await env.FILES.list({ prefix: `owners/${owner}/`, limit: 1000 })).objects.map((o) => o.key).sort();

  // A binding of the test's own whose one method is replaced; every other method is the real one's.
  function replaced<T extends object>(binding: T, method: string, by: (real: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown): T {
    return new Proxy(binding, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        const real = (value as (...args: unknown[]) => unknown).bind(target);
        return prop === method ? by(real) : real;
      },
    });
  }

  async function expectNothingLeft(response: Response, before: { count: number | undefined; keys: string[] }): Promise<void> {
    expect(response.status).toBe(500);
    expect(await projects()).toBe(before.count);
    expect(await keysOf(aliceId)).toEqual(before.keys);
  }

  it("removes the files it copied when the records cannot be written", async () => {
    const before = { count: await projects(), keys: await keysOf(aliceId) };
    let batches = 0;
    const DB = replaced(env.DB, "batch", () => () => {
      batches += 1;
      return Promise.reject(new Error("the test's database refuses the batch"));
    });
    const response = await call("POST", `/api/projects/examples/${EXAMPLE}/copy`, { cookie: alice, json: {} }, { ...CONFIG, DB });
    expect(batches).toBe(1);
    await expectNothingLeft(response, before);
  });

  it("stores no file, so a bucket that refuses every file does not stop it (M20.3e)", async () => {
    const before = { count: await projects(), keys: await keysOf(aliceId) };
    let puts = 0;
    const FILES = replaced(env.FILES, "put", () => () => {
      puts += 1;
      return Promise.reject(new Error("the test's bucket refuses the file"));
    });
    const response = await call("POST", `/api/projects/examples/${EXAMPLE}/copy`, { cookie: alice, json: {} }, { ...CONFIG, FILES });
    expect(response.status, await response.clone().text()).toBe(201);
    expect(puts).toBe(0);
    expect(await projects()).toBe((before.count ?? 0) + 1);
    expect(await keysOf(aliceId)).toEqual(before.keys);
  });
});

describe("the example's classification lines (M21.1, ADR-286)", () => {
  const line = (id: string, coordinateSystem: string | null): ClassificationLine => ({
    id,
    name: `Wall ${id}`,
    start: { x: { value: 40, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 2.5, unit: "mm" } },
    end: { x: { value: 40, unit: "mm" }, y: { value: 10, unit: "mm" }, z: { value: 2.5, unit: "mm" } },
    samples: 47,
    method: "asme",
    coordinateSystem,
    membrane: "PL",
    bending: "Q",
    peak: null,
    allowable: { value: 138, unit: "MPa" },
    yieldStrength: null,
  });

  beforeAll(async () => {
    // Lines added to the example's simulation after its run was stored, as a load of a definition
    // with lines writes them: the run's frozen spec has none.
    const spec = { ...example.spec, classificationLines: [line("kept", null), line("left-out", "a-system-the-run-has-not")] };
    await env.DB.prepare("UPDATE simulations SET spec = ? WHERE id = ?").bind(JSON.stringify(spec), example.simulationId).run();
  });

  afterAll(async () => {
    await env.DB.prepare("UPDATE simulations SET spec = ? WHERE id = ?").bind(JSON.stringify(example.spec), example.simulationId).run();
  });

  it("are the copy's setup's, while its run's frozen spec has none; a line naming a system the run lacks is left out", async () => {
    const mine = await copied(bob);
    const { simulation } = await json<{ simulation: { spec: SimulationSpec } }>(await call("GET", `/api/simulations/${mine.simulationId}`, { cookie: bob }));
    expect(simulation.spec.classificationLines).toEqual([line("kept", null)]);
    const { classificationLines: _lines, ...rest } = simulation.spec;
    const { run } = await json<{ run: { spec: SimulationSpec } }>(await call("GET", `/api/runs/${mine.runId}`, { cookie: bob }));
    expect(run.spec.classificationLines).toBeUndefined();
    expect(run.spec).toEqual(rest);
  });
});

describe("migration 0046", () => {
  const SCRIPTS = import.meta.glob("../scripts/0046-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  it("adds the column of where a copied run came from only, and its undo script takes it out again", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0046_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    // The workbench's own tables only: a server may add tables of its own.
    const schema = async () =>
      (
        await db
          .prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations' AND name NOT LIKE 'ee\\_%' ESCAPE '\\' ORDER BY name")
          .all<{ type: string; name: string; sql: string | null }>()
      ).results;
    const before = await schema();
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    const after = await schema();
    const changed = after.filter((object) => !before.some((old) => JSON.stringify(old) === JSON.stringify(object)));
    expect(changed.map((object) => `${object.type} ${object.name}`)).toEqual(["table runs"]);
    expect(changed[0]?.sql).toContain("copied_from TEXT");
    expect(after.length).toBe(before.length);

    const undo = (SCRIPTS["../scripts/0046-example-copies-undo.sql"] ?? "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    expect(undo.length).toBe(2);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect((await db.prepare("SELECT name FROM pragma_table_info('runs') WHERE name = 'copied_from'").all()).results).toEqual([]);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0046%'").all()).results).toEqual([]);
    // It applies again, to the same end.
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect((await db.prepare("SELECT name FROM pragma_table_info('runs') WHERE name = 'copied_from'").all()).results).toEqual([{ name: "copied_from" }]);
  });
});
