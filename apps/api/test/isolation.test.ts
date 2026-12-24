// SPDX-License-Identifier: AGPL-3.0-or-later
// Data isolation across every route and file key (M8.8, DECISIONS "Data isolation between test
// users is proven by automated tests"). Alice owns one of everything; bob, signed in, calls every
// route of the app with her ids. Each call must answer exactly as it does for an id nobody owns,
// must not show any of her data, and must leave her database rows and stored files unchanged.
// Every route the app serves has to be listed below, so a new route fails this file until it is
// added to the sweep.
//
// Since M19.4b (SPEC 14.2, 17.7 rule 2, ADR-177) access is decided by a record's space, in
// db/policy.ts. The checks above stand as they were; the set-up now writes each record's space,
// and the file gains: records of another space, which their own maker is refused on every route
// and file key; the system space, which refuses every signed-in user, the admin included; and a
// reading of the data-access layer's source that fails on a query that names a space-owned table
// without asking the policy.
//
// M24.2 (SPEC 18.1, ADR-308) takes the suite to the launch: a request that names two records is
// sent with each of them taken from another user's space, from another space and from the system
// space, one at a time; every id a route reads from a body or a query string rather than its path
// is sent as another space's, and a reading of the shared schemas fails on a new one until it is;
// every read is sent by HEAD too; a worker that holds one job reaches no other job by any route
// that names one; and an account held to reading (waiting, suspended, or set to be deleted) reads
// its own work on every route and is refused every other request, queuing nothing and counting no
// solver time.
import {
  defaultReportOptions,
  type SimulationSpec,
  type Topology,
  type TopologyFace,
  validateCreatedShareLinkResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { useStatement } from "../src/billing/ledger";
import { deletionHeldMessage, pendingDeletion } from "../src/db/accounts";
import { createJob, getJob, jobForAdmin } from "../src/db/jobs";
import { actingSpace, adminCan, can, NO_SPACE, scope, SYSTEM_ACCOUNT_ID, VISITOR_ID } from "../src/db/policy";
import { getPreparation, listPreparations, preparationHistory } from "../src/db/preparations";
import { createProject, getProject, userProject } from "../src/db/projects";
import { reportKey } from "../src/db/reports";
import { hashShareToken, newShareToken } from "../src/db/shareLinks";
import { SPACE_OWNED_TABLES } from "../src/db/spaces";
import { SYSTEM_SPACE_ID } from "../src/db/users";
import { buildApp } from "../src/buildWorker";
import { type Extensions, openDefaults, type Standing } from "../src/extensions";
import { app } from "../src/index";
import { jobFiles } from "../src/jobs/files";
import type { Env } from "../src/env";
import { SIGNED_OUT_MESSAGE, STANDING_MESSAGE } from "../src/session";
import { VISITOR_RATE_LIMITED_MESSAGE } from "../src/session/visitor";

interface Request {
  path: string;
  json?: unknown;
  bytes?: Uint8Array;
  type?: string;
}

function call(method: string, request: Request, cookie?: string, headers: Record<string, string> = {}): Promise<Response> {
  const all: Record<string, string> = { ...headers };
  if (request.json !== undefined) all["Content-Type"] = "application/json";
  if (request.bytes !== undefined) all["Content-Type"] = request.type ?? "application/octet-stream";
  if (cookie) all.Cookie = cookie;
  return exports.default.fetch(`http://localhost${request.path}`, {
    method,
    headers: all,
    body: request.json !== undefined ? JSON.stringify(request.json) : request.bytes,
  });
}

/** The body as text, whatever its type, for searching. */
async function textOf(response: Response): Promise<string> {
  return new TextDecoder().decode(await response.arrayBuffer());
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", { path: "/api/session", json: { login, password } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

/** A PNG of the given size: signature and IHDR are all the API reads. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const face = (tag: number): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 0.001,
  centroid: [0, 0, 0],
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  bodies: [1],
});

const TOPOLOGY: Topology = {
  version: 1,
  size: 0.113,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.8.1" },
  bodies: [{ tag: 1, volume: 1e-4, faces: [1, 2, 3] }],
  faces: [face(1), face(2), face(3)],
};

const RESULT = { nodes: 100, software: { calculix: "2.21" } };
const RUN_FILES = ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"];

/**
 * One user's records: a geometry, its first preparation, a second that an applied recipe made
 * (with its prepare job and its own files), a simulation on the first, its mesh, a solved run and
 * a solving run.
 */
interface Owned {
  geometryId: string;
  /** The geometry's first preparation, which the simulation is set up on (M20.3a, ADR-211). */
  preparationId: string;
  /** The preparation the geometry's prepare job made from a recipe, with files of its own (M20.3c, ADR-224). */
  preparedId: string;
  /** That prepare job. */
  prepareJobId: string;
  simulationId: string;
  /** The simulation's mapping report to the second preparation (M20.3d, ADR-228). */
  mappingReportId: string;
  meshId: string;
  runId: string;
  solvingRunId: string;
  jobIds: string[];
  spec: SimulationSpec;
  /** The project the geometry and the simulation are in. */
  projectId: string;
}

/**
 * Writes a user's records straight into the database and storage, as finished imports, meshes
 * and solves leave them. `marker` goes into every name so a leak of them can be searched for.
 * Each record is in the user's personal space, whose id is the user's, unless `spaceId` names
 * another space: then the records and their files lie there, in a project made for them.
 */
async function ownedRecords(ownerId: string, marker: string, spaceId = ownerId): Promise<Owned> {
  const ids = {
    geometryId: crypto.randomUUID(),
    preparationId: crypto.randomUUID(),
    preparedId: crypto.randomUUID(),
    prepareJobId: crypto.randomUUID(),
    simulationId: crypto.randomUUID(),
    mappingReportId: crypto.randomUUID(),
    meshId: crypto.randomUUID(),
    runId: crypto.randomUUID(),
    solvingRunId: crypto.randomUUID(),
  };
  const importJob = crypto.randomUUID();
  const meshJob = crypto.randomUUID();
  const solveJob = crypto.randomUUID();
  const solvingJob = crypto.randomUUID();
  const spec: SimulationSpec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId: ids.geometryId };
  const runSpec = JSON.stringify(spec);
  const prefix = `owners/${spaceId}`;
  let projectId = crypto.randomUUID();
  if (spaceId === ownerId) {
    const made = await userProject(env.DB, ownerId);
    if (made === null) throw new Error("The owner's project was not made.");
    projectId = made.id;
  } else {
    await env.DB.prepare("INSERT INTO projects (id, owner_id, space_id, name) VALUES (?, ?, ?, ?)")
      .bind(projectId, ownerId, spaceId, `${marker} project`)
      .run();
  }
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params) VALUES
         (?3, ?1, ?2, 'import', ?4, 'succeeded', NULL),
         (?5, ?1, ?2, 'mesh', ?6, 'succeeded', ?7),
         (?8, ?1, ?2, 'solve', ?9, 'succeeded', ?10),
         (?11, ?1, ?2, 'solve', ?12, 'running', ?13),
         (?14, ?1, ?2, 'prepare', ?4, 'succeeded', ?15)`,
    ).bind(
      ownerId,
      spaceId,
      importJob,
      ids.geometryId,
      meshJob,
      ids.meshId,
      JSON.stringify({ geometryId: ids.geometryId }),
      solveJob,
      ids.runId,
      JSON.stringify({ meshId: ids.meshId }),
      solvingJob,
      ids.solvingRunId,
      JSON.stringify({ meshId: ids.meshId }),
      ids.prepareJobId,
      JSON.stringify({ confirmedUnit: "mm", recipe: { version: 1, steps: [] }, preview: false }),
    ),
    env.DB.prepare(`INSERT INTO job_logs (job_id, seq, text) VALUES (?, 0, ?)`).bind(solveJob, `${marker} solver log`),
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count, import_job_id)
       VALUES (?, ?, ?, ?, ?, 100, 'ready', 'mm', 0.001, 'mm', 1, 1, 3, ?)`,
    ).bind(ids.geometryId, ownerId, spaceId, projectId, `${marker}-bracket.step`, importJob),
    env.DB.prepare(
      `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, job_id, body_count, face_count)
       VALUES (?, ?, ?, ?, 1, ?, 1, 3)`,
    ).bind(ids.preparationId, ownerId, spaceId, ids.geometryId, importJob),
    env.DB.prepare(
      `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, folder, body_count, face_count)
       VALUES (?, ?, ?, ?, 2, '{"version":1,"steps":[]}', ?, ?, 1, 3)`,
    ).bind(ids.preparedId, ownerId, spaceId, ids.geometryId, ids.prepareJobId, `preparations/${ids.prepareJobId}`),
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status, node_count, element_count, job_id)
       VALUES (?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40, ?)`,
    ).bind(ids.meshId, ownerId, spaceId, ids.geometryId, meshJob),
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, preparation_id, name, analysis_type, spec_version, spec, mesh_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'linear_static', 1, ?, ?)`,
    ).bind(ids.simulationId, ownerId, spaceId, ids.geometryId, projectId, ids.preparationId, `${marker} simulation`, runSpec, ids.meshId),
    env.DB.prepare(
      `INSERT INTO mapping_reports (id, owner_id, space_id, simulation_id, geometry_id, from_preparation_id, to_preparation_id, mapping_file)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'mapping-0.json')`,
    ).bind(ids.mappingReportId, ownerId, spaceId, ids.simulationId, ids.geometryId, ids.preparationId, ids.preparedId),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, 'succeeded', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    ).bind(ids.runId, ownerId, spaceId, ids.simulationId, ids.meshId, runSpec, solveJob, JSON.stringify(RUN_FILES), JSON.stringify(RESULT)),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id)
       VALUES (?, ?, ?, ?, ?, ?, 'solving', ?)`,
    ).bind(ids.solvingRunId, ownerId, spaceId, ids.simulationId, ids.meshId, runSpec, solvingJob),
  ]);
  await env.FILES.put(`${prefix}/geometries/${ids.geometryId}/model.step`, `ISO-10303-21; ${marker}`);
  await env.FILES.put(`${prefix}/geometries/${ids.geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`${prefix}/geometries/${ids.geometryId}/display.bin`, `${marker} display`);
  await env.FILES.put(`${prefix}/meshes/${ids.meshId}/mesh.bin`, `${marker} mesh`);
  await env.FILES.put(`${prefix}/meshes/${ids.meshId}/display.bin`, `${marker} mesh display`);
  await env.FILES.put(`${prefix}/meshes/${ids.meshId}/quality.bin`, `${marker} mesh quality`);
  for (const name of RUN_FILES) await env.FILES.put(`${prefix}/runs/${ids.runId}/${name}`, `${marker} ${name}`);
  for (const name of ["topology.json", "display.bin", "model.brep", "mapping-0.json"]) {
    await env.FILES.put(`${prefix}/geometries/${ids.geometryId}/preparations/${ids.prepareJobId}/${name}`, `${marker} prepared ${name}`);
  }
  return { ...ids, projectId, jobIds: [importJob, meshJob, solveJob, solvingJob, ids.prepareJobId], spec };
}

const ALICE_MARKER = "alice-private-7f3c";

let alice = "";
let bob = "";
let aliceId = "";
let bobId = "";
let mine: Owned;
let bobs: Owned;
/** Ids of alice's records that only the API's answers to her could hold. */
const extra = { noopJobId: "", materialId: "", viewId: "", reportJobId: "", shareToken: "", projectId: "", folderId: "" };

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  const users = await env.DB.prepare("SELECT id, login FROM users").all<{ id: string; login: string }>();
  aliceId = users.results.find((u) => u.login === "alice")?.id ?? "";
  bobId = users.results.find((u) => u.login === "bob")?.id ?? "";
  mine = await ownedRecords(aliceId, ALICE_MARKER);
  bobs = await ownedRecords(bobId, "bob-own");

  // The rest of alice's records through the API, as the app makes them.
  const ok = async (method: string, request: Request, status = 200) => {
    const response = await call(method, request, alice);
    expect(response.status, `${method} ${request.path}: ${await textOf(response.clone())}`).toBe(status);
    return (await response.json()) as Record<string, Record<string, unknown>>;
  };
  extra.noopJobId = (await ok("POST", { path: "/api/jobs", json: { type: "noop" } }, 201)).job?.id as string;
  extra.materialId = (
    await ok(
      "POST",
      {
        path: "/api/materials",
        json: {
          material: {
            id: "m",
            name: `${ALICE_MARKER} steel`,
            model: "isotropic_elastic",
            youngsModulus: { value: 205, unit: "GPa" },
            poissonsRatio: 0.29,
            source: `${ALICE_MARKER} certificate`,
          },
        },
      },
      201,
    )
  ).material?.id as string;
  extra.projectId = (await ok("PATCH", { path: "/api/project", json: { unitSystem: "us-in" } })).project?.id as string;
  extra.folderId = (await ok("POST", { path: "/api/folders", json: { name: `${ALICE_MARKER} folder` } }, 201)).folder?.id as string;
  // Her preparation's own name (M20.10b), which only her preparations' answers could hold (M24.2).
  await ok("PUT", { path: `/api/geometries/${mine.geometryId}/preparations/${mine.preparedId}/name`, json: { name: `${ALICE_MARKER} halved` } });
  await ok("PUT", { path: `/api/projects/${extra.projectId}/thumbnail`, bytes: png(64, 40) });
  await ok("PUT", { path: "/api/report-branding", json: { companyName: `${ALICE_MARKER} Engineering` } });
  await ok("POST", { path: "/api/report-branding/logo", bytes: png(320, 80) });
  extra.viewId = (
    await ok(
      "POST",
      {
        path: `/api/simulations/${mine.simulationId}/views`,
        json: {
          name: `${ALICE_MARKER} view`,
          settings: { camera: { position: [0.3, 0.2, 0.4], target: [0.05, 0.025, 0.01] }, hiddenBodies: [], result: null },
        },
      },
      201,
    )
  ).view?.id as string;
  const options = await ok("GET", { path: `/api/simulations/${mine.simulationId}/report-options` });
  await ok("PUT", {
    path: `/api/simulations/${mine.simulationId}/report-options`,
    json: { ...options.options, views: [extra.viewId] },
  });
  await ok("PUT", { path: `/api/runs/${mine.runId}/figures/support/fixed-1?caption=Fixed&position=0`, bytes: png(64, 48) });
  await ok("PUT", { path: `/api/runs/${mine.runId}/figures/view/${extra.viewId}?caption=View&position=1`, bytes: png(64, 48) });
  // A finished report: queued through the API so its params are real, then completed here.
  extra.reportJobId = (await ok("POST", { path: `/api/runs/${mine.runId}/report` }, 202)).report?.id as string;
  expect(extra.reportJobId).toMatch(/^[0-9a-f-]{36}$/);
  await env.DB.prepare(`UPDATE jobs SET status = 'succeeded', result = ? WHERE id = ?`)
    .bind(JSON.stringify({ sizeBytes: 20, pdfSizeBytes: 20 }), extra.reportJobId)
    .run();
  for (const format of ["docx", "pdf"] as const) {
    await env.FILES.put(reportKey(aliceId, mine.runId, extra.reportJobId, format), `${ALICE_MARKER} report`);
  }
  const shared = validateCreatedShareLinkResponse(await ok("POST", { path: `/api/runs/${mine.runId}/share` }, 201));
  if (!shared.ok) throw new Error(shared.errors.join(" "));
  extra.shareToken = shared.value.token;
  // One use of solver time on alice's ledger, as a finished solve leaves it.
  await env.DB.batch([
    env.DB.prepare(`UPDATE jobs SET machine_size = 'medium', billable_ms = 1000, billed_seconds = 1 WHERE id = ?`).bind(mine.jobIds[2]),
    env.DB.prepare(
      `INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id)
       SELECT owner_id, 'use', type, 1, id FROM jobs WHERE id = ?`,
    ).bind(mine.jobIds[2]),
  ]);
});

/** Every row of alice's in every table, and every file under her storage prefix. */
async function aliceSnapshot(): Promise<string> {
  const tables = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' ORDER BY name`).all<{
    name: string;
  }>();
  const rows: Record<string, unknown[]> = {};
  for (const { name } of tables.results) {
    const columns = await env.DB.prepare(`SELECT name FROM pragma_table_info(?)`).bind(name).all<{ name: string }>();
    const names = columns.results.map((c) => c.name);
    if (names.includes("owner_id")) {
      rows[name] = (await env.DB.prepare(`SELECT * FROM "${name}" WHERE owner_id = ? ORDER BY rowid`).bind(aliceId).all()).results;
    }
  }
  rows.job_logs = (
    await env.DB.prepare(`SELECT l.* FROM job_logs l JOIN jobs j ON j.id = l.job_id WHERE j.owner_id = ? ORDER BY l.job_id, l.seq`)
      .bind(aliceId)
      .all()
  ).results;
  rows.users = (await env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(aliceId).all()).results;
  const files = await env.FILES.list({ prefix: `owners/${aliceId}/` });
  const stored = files.objects.map((o) => `${o.key} ${o.size} ${o.etag}`);
  return JSON.stringify({ rows, stored });
}

/**
 * Strings that must never reach bob: alice's ids, her names and her stored contents. Every id of
 * her records is taken from the records themselves, so that a record added to `Owned` is searched
 * for without being named here (M24.2: the preparation a recipe made and the mapping report were
 * not, until then).
 */
function aliceSecrets(): string[] {
  return [
    aliceId,
    ALICE_MARKER,
    ...Object.values(mine).filter((value): value is string => typeof value === "string"),
    ...mine.jobIds,
    ...Object.values(extra),
  ];
}

function expectNoSecrets(label: string, text: string): void {
  for (const secret of aliceSecrets()) expect(text.includes(secret), `${label} shows ${secret}`).toBe(false);
}

type Area = "owned" | "account" | "public" | "worker" | "admin" | "system" | "visitor" | "copy";

interface Route {
  area: Area;
  /** For owned routes: the request with alice's ids, and the same with ids nobody owns. */
  owned?: (ids: Ids) => Request;
  /** For the visitor's routes (M19.7a): the request for the example with this id. */
  visitor?: (exampleId: string) => Request;
  /** For the copy of an example into the signed-in user's own space (M19.7c): the request for the example with this id. */
  copy?: (exampleId: string) => Request;
}

interface Ids {
  geometryId: string;
  /** The geometry's first preparation, named by the route that makes it current (M20.3c). */
  preparationId: string;
  /** A preparation a recipe made, whose own files the preparation routes serve (M20.3c). */
  preparedId: string;
  /** The prepare job that made it. */
  prepareJobId: string;
  simulationId: string;
  /** A mapping report of the simulation (M20.3d). */
  mappingReportId: string;
  meshId: string;
  runId: string;
  solvingRunId: string;
  jobId: string;
  materialId: string;
  viewId: string;
  projectId: string;
  folderId: string;
}

const aliceIds = (): Ids => ({
  ...mine,
  jobId: extra.noopJobId,
  materialId: extra.materialId,
  viewId: extra.viewId,
  projectId: extra.projectId,
  folderId: extra.folderId,
});

const nobodysIds = (): Ids => ({
  geometryId: crypto.randomUUID(),
  preparationId: crypto.randomUUID(),
  preparedId: crypto.randomUUID(),
  prepareJobId: crypto.randomUUID(),
  simulationId: crypto.randomUUID(),
  mappingReportId: crypto.randomUUID(),
  meshId: crypto.randomUUID(),
  runId: crypto.randomUUID(),
  solvingRunId: crypto.randomUUID(),
  jobId: crypto.randomUUID(),
  materialId: crypto.randomUUID(),
  viewId: crypto.randomUUID(),
  projectId: crypto.randomUUID(),
  folderId: crypto.randomUUID(),
});

const g = (i: Ids) => `/api/geometries/${i.geometryId}`;
const s = (i: Ids) => `/api/simulations/${i.simulationId}`;
const r = (i: Ids) => `/api/runs/${i.runId}`;
const p = (i: Ids) => `/api/projects/${i.projectId}`;
const f = (i: Ids) => `/api/folders/${i.folderId}`;

/**
 * Every route the app serves, by method and path as Hono lists them. An owned route acts on one
 * record named in its path; an account route acts on the signed-in user's own account; a public
 * route needs no sign-in (the share link's are reached by its token alone); a worker route needs
 * the worker token; an admin route answers the admin (ADMIN_EMAIL, alice in these tests) only.
 * A visitor route (M19.7a) reads one example of the system space, without a sign-in where the
 * server serves visitors (`visitorExamples`, which the open defaults have on). The copy route
 * (M19.7c) reads one example as the visitor and writes a copy of it in the signed-in user's own
 * space; it always needs a sign-in.
 */
const ROUTES: Record<string, Route> = {
  "GET /api/health": { area: "public" },
  // What the server offers (SPEC 17.15): nothing of any user (extensions.test.ts).
  "GET /api/capabilities": { area: "public" },
  // How busy the solver is (SPEC 17.14): queue counts only, nothing of any user (extensions.test.ts).
  "GET /api/load": { area: "public" },
  "POST /api/session": { area: "public" },
  "GET /api/session": { area: "public" },
  "DELETE /api/session": { area: "public" },
  "GET /api/session/options": { area: "public" },
  // Off without VERIFY_TOKEN; signs in only the verification account (ADR-104, verificationSignIn.test.ts).
  "POST /api/session/verification": { area: "public" },
  // Better Auth's routes, answered only in "google" mode (googleSignIn.test.ts).
  "GET /api/auth/*": { area: "public" },
  "POST /api/auth/*": { area: "public" },

  "GET /api/admin": { area: "admin" },
  "GET /api/admin/storage": { area: "admin" },
  "POST /api/admin/users/:id/grant": { area: "admin" },
  // An account's deletion asked for in its user's place, and taken back (M24.13, adminAccountDeletion.test.ts).
  "POST /api/admin/users/:id/deletion": { area: "admin" },
  "DELETE /api/admin/users/:id/deletion": { area: "admin" },
  "POST /api/admin/allowed": { area: "admin" },
  "DELETE /api/admin/allowed/:email": { area: "admin" },
  "PUT /api/admin/machine-sizes/:name": { area: "admin" },
  "PUT /api/admin/machine-hours-cap": { area: "admin" },
  "GET /api/admin/stats/jobs": { area: "admin" },
  "GET /api/admin/stats/host": { area: "admin" },
  "GET /api/admin/events": { area: "admin" },
  "GET /api/admin/overview": { area: "admin" },
  "PUT /api/admin/queue-paused": { area: "admin" },
  "GET /api/admin/jobs": { area: "admin" },
  "GET /api/admin/jobs/:id/log": { area: "admin" },
  "POST /api/admin/jobs/:id/requeue": { area: "admin" },
  "POST /api/admin/jobs/:id/cancel": { area: "admin" },
  "POST /api/admin/jobs/:id/reclassify": { area: "admin" },
  "GET /api/admin/settings": { area: "admin" },
  "PUT /api/admin/settings/:name": { area: "admin" },
  "GET /api/admin/costs": { area: "admin" },
  "GET /api/admin/export/:file": { area: "admin" },

  "POST /api/jobs": { area: "account" },
  "GET /api/jobs": { area: "account" },
  // The server's own limits for a run, the same for every account (M24.39, lanes.test.ts).
  "GET /api/jobs/room": { area: "account" },
  "GET /api/jobs/:id": { area: "owned", owned: (i) => ({ path: `/api/jobs/${i.jobId}` }) },

  "GET /api/project": { area: "account" },
  "PATCH /api/project": { area: "account" },
  "GET /api/projects": { area: "account" },
  "POST /api/projects": { area: "account" },
  // In an order alice's own calls at the end can all succeed in: the trash before the restore.
  "GET /api/projects/:id": { area: "owned", owned: (i) => ({ path: p(i) }) },
  "PATCH /api/projects/:id": { area: "owned", owned: (i) => ({ path: p(i), json: { name: "Taken", unitSystem: "si" } }) },
  "POST /api/projects/:id/opened": { area: "owned", owned: (i) => ({ path: `${p(i)}/opened` }) },
  "PUT /api/projects/:id/thumbnail": { area: "owned", owned: (i) => ({ path: `${p(i)}/thumbnail`, bytes: png(64, 40) }) },
  "GET /api/projects/:id/thumbnail": { area: "owned", owned: (i) => ({ path: `${p(i)}/thumbnail` }) },
  "GET /api/projects/:id/jobs": { area: "owned", owned: (i) => ({ path: `${p(i)}/jobs` }) },
  "GET /api/projects/:id/page": { area: "owned", owned: (i) => ({ path: `${p(i)}/page` }) },
  "POST /api/projects/:id/duplicate": { area: "owned", owned: (i) => ({ path: `${p(i)}/duplicate`, json: {} }) },
  "POST /api/projects/:id/trash": { area: "owned", owned: (i) => ({ path: `${p(i)}/trash` }) },
  "POST /api/projects/:id/restore": { area: "owned", owned: (i) => ({ path: `${p(i)}/restore` }) },
  "POST /api/folders": { area: "account" },
  "PATCH /api/folders/:id": { area: "owned", owned: (i) => ({ path: f(i), json: { name: "Taken" } }) },
  "POST /api/folders/:id/duplicate": { area: "owned", owned: (i) => ({ path: `${f(i)}/duplicate` }) },
  "POST /api/folders/:id/trash": { area: "owned", owned: (i) => ({ path: `${f(i)}/trash` }) },
  "POST /api/folders/:id/restore": { area: "owned", owned: (i) => ({ path: `${f(i)}/restore` }) },

  "POST /api/geometries": { area: "account" },
  "GET /api/geometries": { area: "account" },
  "GET /api/geometries/:id": { area: "owned", owned: (i) => ({ path: g(i) }) },
  "GET /api/geometries/:id/topology": { area: "owned", owned: (i) => ({ path: `${g(i)}/topology` }) },
  "GET /api/geometries/:id/display": { area: "owned", owned: (i) => ({ path: `${g(i)}/display` }) },
  "POST /api/geometries/:id/cancel": { area: "owned", owned: (i) => ({ path: `${g(i)}/cancel` }) },
  "POST /api/geometries/:id/unit": { area: "owned", owned: (i) => ({ path: `${g(i)}/unit`, json: { unit: "in" } }) },
  // A geometry's preparations (M20.3c, ADR-224).
  "GET /api/geometries/:id/preparations": { area: "owned", owned: (i) => ({ path: `${g(i)}/preparations` }) },
  "POST /api/geometries/:id/preparations": { area: "owned", owned: (i) => ({ path: `${g(i)}/preparations`, json: { recipe: { version: 1, steps: [] } } }) },
  "POST /api/geometries/:id/preparations/preview": {
    area: "owned",
    owned: (i) => ({ path: `${g(i)}/preparations/preview`, json: { recipe: { version: 1, steps: [] } } }),
  },
  "GET /api/geometries/:id/prepare-jobs/:jobId": { area: "owned", owned: (i) => ({ path: `${g(i)}/prepare-jobs/${i.prepareJobId}` }) },
  "POST /api/geometries/:id/prepare-jobs/:jobId/cancel": { area: "owned", owned: (i) => ({ path: `${g(i)}/prepare-jobs/${i.prepareJobId}/cancel` }) },
  "PUT /api/geometries/:id/preparations/current": {
    area: "owned",
    owned: (i) => ({ path: `${g(i)}/preparations/current`, json: { preparationId: i.preparedId } }),
  },
  "PUT /api/geometries/:id/preparations/:preparationId/name": {
    area: "owned",
    owned: (i) => ({ path: `${g(i)}/preparations/${i.preparedId}/name`, json: { name: "Halved" } }),
  },
  "GET /api/geometries/:id/preparations/:preparationId/topology": {
    area: "owned",
    owned: (i) => ({ path: `${g(i)}/preparations/${i.preparedId}/topology` }),
  },
  "GET /api/geometries/:id/preparations/:preparationId/display": {
    area: "owned",
    owned: (i) => ({ path: `${g(i)}/preparations/${i.preparedId}/display` }),
  },

  "POST /api/simulations": {
    area: "owned",
    // The geometry and its preparation are named in the body, not the path (the preparation since M24.2).
    owned: (i) => ({ path: "/api/simulations", json: { name: "Taken", geometryId: i.geometryId, preparationId: i.preparationId } }),
  },
  "GET /api/simulations": { area: "account" },
  "GET /api/simulations/:id": { area: "owned", owned: (i) => ({ path: s(i) }) },
  "PATCH /api/simulations/:id": { area: "owned", owned: (i) => ({ path: s(i), json: { name: "Taken" } }) },
  "PUT /api/simulations/:id/spec": {
    area: "owned",
    owned: (i) => ({ path: `${s(i)}/spec`, json: { ...mine.spec, geometryId: i.geometryId } }),
  },
  "PUT /api/simulations/:id/mode": { area: "owned", owned: (i) => ({ path: `${s(i)}/mode`, json: { mode: "simple" } }) },
  // M20.13a: a re-detect queues a prepare job; taking its bonds names one (alice's own
  // preparation job, which re-detected nothing: 409).
  "POST /api/simulations/:id/bonds/detect": {
    area: "owned",
    owned: (i) => ({ path: `${s(i)}/bonds/detect`, json: { tolerance: { value: 0.2, unit: "mm" } } }),
  },
  "PUT /api/simulations/:id/bonds/detection": {
    area: "owned",
    owned: (i) => ({ path: `${s(i)}/bonds/detection`, json: { jobId: i.prepareJobId } }),
  },
  "GET /api/simulations/:id/mesh": { area: "owned", owned: (i) => ({ path: `${s(i)}/mesh` }) },
  "POST /api/simulations/:id/mesh": { area: "owned", owned: (i) => ({ path: `${s(i)}/mesh` }) },
  "GET /api/simulations/:id/meshes": { area: "owned", owned: (i) => ({ path: `${s(i)}/meshes` }) },
  // The mesh the request above asked for, still being made when alice sends this: 409 (M22.18, ADR-397).
  "DELETE /api/simulations/:id/meshes/:meshId": { area: "owned", owned: (i) => ({ path: `${s(i)}/meshes/mesh-1` }) },
  "GET /api/simulations/:id/runs": { area: "owned", owned: (i) => ({ path: `${s(i)}/runs` }) },
  "POST /api/simulations/:id/runs": { area: "owned", owned: (i) => ({ path: `${s(i)}/runs`, json: {} }) },
  "GET /api/simulations/:id/estimate": { area: "owned", owned: (i) => ({ path: `${s(i)}/estimate` }) },
  "GET /api/simulations/:id/views": { area: "owned", owned: (i) => ({ path: `${s(i)}/views` }) },
  "POST /api/simulations/:id/views": {
    area: "owned",
    owned: (i) => ({
      path: `${s(i)}/views`,
      json: { name: "Taken", settings: { camera: { position: [1, 1, 1], target: [0, 0, 0] }, hiddenBodies: [], result: null } },
    }),
  },
  "DELETE /api/simulations/:id/views/:viewId": { area: "owned", owned: (i) => ({ path: `${s(i)}/views/${i.viewId}` }) },
  "GET /api/simulations/:id/report-options": { area: "owned", owned: (i) => ({ path: `${s(i)}/report-options` }) },
  // A simulation's mapping reports (M20.3d, ADR-228).
  "GET /api/simulations/:id/mappings": { area: "owned", owned: (i) => ({ path: `${s(i)}/mappings` }) },
  "GET /api/simulations/:id/mappings/:reportId": { area: "owned", owned: (i) => ({ path: `${s(i)}/mappings/${i.mappingReportId}` }) },
  "POST /api/simulations/:id/mappings/:reportId/accept": {
    area: "owned",
    owned: (i) => ({ path: `${s(i)}/mappings/${i.mappingReportId}/accept`, json: { basis: "2026-01-01T00:00:00.000Z", choices: [] } }),
  },
  "POST /api/simulations/:id/mappings/:reportId/keep": { area: "owned", owned: (i) => ({ path: `${s(i)}/mappings/${i.mappingReportId}/keep` }) },
  "PUT /api/simulations/:id/report-options": {
    area: "owned",
    owned: (i) => ({
      path: `${s(i)}/report-options`,
      json: defaultReportOptions("Taken", "si"),
    }),
  },

  "GET /api/materials": { area: "account" },
  "POST /api/materials": { area: "account" },
  "DELETE /api/materials/:id": { area: "owned", owned: (i) => ({ path: `/api/materials/${i.materialId}` }) },

  "GET /api/meshes/:id": { area: "owned", owned: (i) => ({ path: `/api/meshes/${i.meshId}` }) },
  "POST /api/meshes/:id/cancel": { area: "owned", owned: (i) => ({ path: `/api/meshes/${i.meshId}/cancel` }) },
  "GET /api/meshes/:id/display": { area: "owned", owned: (i) => ({ path: `/api/meshes/${i.meshId}/display` }) },
  "GET /api/meshes/:id/volume": { area: "owned", owned: (i) => ({ path: `/api/meshes/${i.meshId}/volume` }) },
  "GET /api/meshes/:id/quality": { area: "owned", owned: (i) => ({ path: `/api/meshes/${i.meshId}/quality` }) },

  "GET /api/runs/:id": { area: "owned", owned: (i) => ({ path: r(i) }) },
  "POST /api/runs/:id/cancel": { area: "owned", owned: (i) => ({ path: `/api/runs/${i.solvingRunId}/cancel` }) },
  "GET /api/runs/:id/log": { area: "owned", owned: (i) => ({ path: `${r(i)}/log?after=0` }) },
  "GET /api/runs/:id/surface": { area: "owned", owned: (i) => ({ path: `${r(i)}/surface` }) },
  "GET /api/runs/:id/fields": { area: "owned", owned: (i) => ({ path: `${r(i)}/fields` }) },
  "GET /api/runs/:id/mesh": { area: "owned", owned: (i) => ({ path: `${r(i)}/mesh` }) },
  "GET /api/runs/:id/nodes": { area: "owned", owned: (i) => ({ path: `${r(i)}/nodes` }) },
  "GET /api/runs/:id/files/:name": { area: "owned", owned: (i) => ({ path: `${r(i)}/files/deck.inp` }) },
  "GET /api/runs/:id/bundle": { area: "owned", owned: (i) => ({ path: `${r(i)}/bundle` }) },
  "PUT /api/runs/:id/pin": { area: "owned", owned: (i) => ({ path: `${r(i)}/pin`, json: { pinned: true } }) },
  "POST /api/runs/:id/rerun": { area: "owned", owned: (i) => ({ path: `${r(i)}/rerun` }) },
  // In an order alice's own calls at the end can all succeed in: each reads before it removes.
  "GET /api/runs/:id/figures": { area: "owned", owned: (i) => ({ path: `${r(i)}/figures` }) },
  "GET /api/runs/:id/figures/:kind/:item": { area: "owned", owned: (i) => ({ path: `${r(i)}/figures/support/fixed-1` }) },
  "DELETE /api/runs/:id/figures": { area: "owned", owned: (i) => ({ path: `${r(i)}/figures` }) },
  "PUT /api/runs/:id/figures/:kind/:item": {
    area: "owned",
    owned: (i) => ({ path: `${r(i)}/figures/load/pressure-1?caption=Taken&position=2`, bytes: png(64, 48) }),
  },
  "GET /api/runs/:id/report": { area: "owned", owned: (i) => ({ path: `${r(i)}/report` }) },
  "GET /api/runs/:id/report/:format{docx|pdf}": { area: "owned", owned: (i) => ({ path: `${r(i)}/report/pdf` }) },
  "POST /api/runs/:id/report": { area: "owned", owned: (i) => ({ path: `${r(i)}/report` }) },
  "GET /api/runs/:id/share": { area: "owned", owned: (i) => ({ path: `${r(i)}/share` }) },
  "POST /api/runs/:id/share": { area: "owned", owned: (i) => ({ path: `${r(i)}/share` }) },
  "DELETE /api/runs/:id/share": { area: "owned", owned: (i) => ({ path: `${r(i)}/share` }) },
  // Last of the run's routes: once her report is made, it is the end of the run (M22.18, ADR-397).
  "DELETE /api/runs/:id": { area: "owned", owned: (i) => ({ path: r(i) }) },

  "GET /api/shared/:token": { area: "public" },
  "GET /api/shared/:token/topology": { area: "public" },
  "GET /api/shared/:token/surface": { area: "public" },
  "GET /api/shared/:token/fields": { area: "public" },
  "GET /api/shared/:token/mesh": { area: "public" },
  "GET /api/shared/:token/nodes": { area: "public" },

  "GET /api/report-branding": { area: "account" },
  "PUT /api/report-branding": { area: "account" },
  "POST /api/report-branding/logo": { area: "account" },
  "GET /api/report-branding/logo": { area: "account" },
  "DELETE /api/report-branding/logo": { area: "account" },

  "GET /api/usage": { area: "account" },
  "GET /api/usage/jobs": { area: "account" },
  "GET /api/storage": { area: "account" },
  // The examples of the system space (M19.6a): the list names the definitions' own words and the
  // records' ids (examples.test.ts); a visitor reads it too (M19.7a).
  "GET /api/examples": { area: "visitor", visitor: () => ({ path: "/api/examples" }) },
  // An example as a visitor opens it (M19.7a): read-only, the records of its stored run only.
  ...Object.fromEntries(
    [
      "project",
      "geometry",
      "geometry/topology",
      "geometry/display",
      "simulation",
      "simulation/views",
      "simulation/report-options",
      "mesh",
      "mesh/display",
      "run",
      "run/surface",
      "run/fields",
      "run/mesh",
      "run/nodes",
      "run/files/:name",
      "run/report",
      "run/report/:format{docx|pdf}",
    ].map((part) => [
      `GET /api/visit/:id/${part}`,
      {
        area: "visitor",
        visitor: (id: string) => ({
          path: `/api/visit/${id}/${part.replace(":name", "deck.inp").replace(":format{docx|pdf}", "pdf")}`,
        }),
      } satisfies Route,
    ]),
  ),
  // The examples loader's report: the system account's alone (examples.test.ts).
  "POST /api/examples/:id/loads": { area: "system" },
  // The hosts' slot tables for the host benchmark (M23.4c): the verification and system accounts' alone
  // (slotClasses.test.ts); to a signed-in user, the admin included, the route does not exist.
  "GET /api/jobs/slots": { area: "system" },
  // Copy to my projects (M19.7c, exampleCopy.test.ts): the example read as the visitor, the copy written in the user's own space.
  "POST /api/projects/examples/:exampleId/copy": { area: "copy", copy: (id) => ({ path: `/api/projects/examples/${id}/copy`, json: {} }) },
  "GET /api/profile": { area: "account" },
  "PATCH /api/profile": { area: "account" },
  "PUT /api/profile/picture": { area: "account" },
  "GET /api/profile/picture": { area: "account" },
  "DELETE /api/profile/picture": { area: "account" },
  "GET /api/profile/sessions": { area: "account" },
  "POST /api/profile/sessions/sign-out-others": { area: "account" },
  "GET /api/profile/export": { area: "account" },
  "GET /api/profile/export/archive": { area: "account" },
  // Bob's call asks for his account's deletion and the next takes it back (M24.4, accountDeletion.test.ts).
  "POST /api/profile/deletion": { area: "account" },
  "DELETE /api/profile/deletion": { area: "account" },

  "POST /internal/jobs/claim": { area: "worker" },
  "GET /internal/jobs/:id/files/:name": { area: "worker" },
  "PUT /internal/jobs/:id/files/:name": { area: "worker" },
  "POST /internal/jobs/:id/heartbeat": { area: "worker" },
  "POST /internal/jobs/:id/complete": { area: "worker" },
  "POST /internal/hosts/check-in": { area: "worker" },
  "POST /internal/jobs/:id/stats": { area: "worker" },
  // The worker image the solver host loads (M12.5): one image for the whole site, no owner.
  "GET /internal/worker-image": { area: "worker" },
  "GET /internal/worker-image/archive": { area: "worker" },
};

/** Bob's calls on his own account, with a body where the route needs one. */
const ACCOUNT_CALLS: Record<string, Request> = {
  "POST /api/jobs": { path: "/api/jobs", json: { type: "noop" } },
  "GET /api/jobs": { path: "/api/jobs" },
  "GET /api/jobs/room": { path: "/api/jobs/room" },
  "GET /api/project": { path: "/api/project" },
  "PATCH /api/project": { path: "/api/project", json: { unitSystem: "si" } },
  "GET /api/projects": { path: "/api/projects" },
  "POST /api/projects": { path: "/api/projects", json: { name: "Bob's pumps" } },
  "POST /api/folders": { path: "/api/folders", json: { name: "Bob's folder" } },
  "POST /api/geometries": { path: "/api/geometries?name=bob.step", bytes: new TextEncoder().encode("ISO-10303-21;\nbob") },
  "GET /api/geometries": { path: "/api/geometries" },
  "GET /api/simulations": { path: "/api/simulations" },
  "GET /api/materials": { path: "/api/materials" },
  "POST /api/materials": {
    path: "/api/materials",
    // The same name as alice's material: names are unique per user, not across users.
    json: {
      material: {
        id: "m",
        name: `${ALICE_MARKER} steel`.replace(ALICE_MARKER, "bob"),
        model: "isotropic_elastic",
        youngsModulus: { value: 200, unit: "GPa" },
        poissonsRatio: 0.3,
      },
    },
  },
  "GET /api/report-branding": { path: "/api/report-branding" },
  "PUT /api/report-branding": { path: "/api/report-branding", json: { companyName: "Bob Engineering" } },
  "POST /api/report-branding/logo": { path: "/api/report-branding/logo", bytes: png(10, 10) },
  "GET /api/report-branding/logo": { path: "/api/report-branding/logo" },
  "DELETE /api/report-branding/logo": { path: "/api/report-branding/logo" },
  "GET /api/usage": { path: "/api/usage" },
  "GET /api/usage/jobs": { path: "/api/usage/jobs" },
  "GET /api/storage": { path: "/api/storage" },
  "GET /api/profile": { path: "/api/profile" },
  "PATCH /api/profile": { path: "/api/profile", json: { name: "Bob B" } },
  "PUT /api/profile/picture": { path: "/api/profile/picture", bytes: png(16, 16) },
  "GET /api/profile/picture": { path: "/api/profile/picture" },
  "DELETE /api/profile/picture": { path: "/api/profile/picture" },
  "GET /api/profile/sessions": { path: "/api/profile/sessions" },
  "POST /api/profile/sessions/sign-out-others": { path: "/api/profile/sessions/sign-out-others" },
  "GET /api/profile/export": { path: "/api/profile/export" },
  "GET /api/profile/export/archive": { path: "/api/profile/export/archive" },
  "POST /api/profile/deletion": { path: "/api/profile/deletion", json: { confirm: "bob@clearfea.test" } },
  "DELETE /api/profile/deletion": { path: "/api/profile/deletion" },
};

/** The admin routes' calls, in an order the admin's own calls at the end can all succeed in. */
const ADMIN_CALLS: Record<string, Request> = {
  "GET /api/admin": { path: "/api/admin" },
  "GET /api/admin/storage": { path: "/api/admin/storage" },
  "POST /api/admin/allowed": { path: "/api/admin/allowed", json: { email: "invited@example.com", reason: "isolation check" } },
  "DELETE /api/admin/allowed/:email": { path: "/api/admin/allowed/invited%40example.com", json: { reason: "isolation check" } },
  "PUT /api/admin/machine-sizes/:name": { path: "/api/admin/machine-sizes/large", json: { enabled: false } },
  "PUT /api/admin/machine-hours-cap": { path: "/api/admin/machine-hours-cap", json: { hours: 0 } },
  "GET /api/admin/stats/jobs": { path: "/api/admin/stats/jobs" },
  "GET /api/admin/stats/host": { path: "/api/admin/stats/host" },
  "GET /api/admin/events": { path: "/api/admin/events" },
  "GET /api/admin/overview": { path: "/api/admin/overview" },
  "PUT /api/admin/queue-paused": { path: "/api/admin/queue-paused", json: { paused: true } },
  "GET /api/admin/jobs": { path: "/api/admin/jobs" },
  // :job is a job of alice's that a worker holds, made by the test that reaches these as the admin.
  "GET /api/admin/jobs/:id/log": { path: "/api/admin/jobs/:job/log" },
  "POST /api/admin/jobs/:id/requeue": { path: "/api/admin/jobs/:job/requeue", json: { reason: "isolation check" } },
  "POST /api/admin/jobs/:id/cancel": { path: "/api/admin/jobs/:job/cancel", json: { reason: "isolation check" } },
  "POST /api/admin/jobs/:id/reclassify": { path: "/api/admin/jobs/:failed/reclassify", json: { reason: "isolation check" } },
  // :user is alice herself: an admin may give their own account time, with the same event (M19.13b).
  "POST /api/admin/users/:id/grant": { path: "/api/admin/users/:user/grant", json: { seconds: 60, reason: "isolation check" } },
  // :bob is bob, whose account the admin sets to be deleted and the next call takes back, so that he
  // is not held after it (M24.13); an admin's own account is refused here (its Profile page asks).
  "POST /api/admin/users/:id/deletion": {
    path: "/api/admin/users/:bob/deletion",
    json: { confirm: "bob@clearfea.test", reason: "isolation check" },
  },
  "DELETE /api/admin/users/:id/deletion": { path: "/api/admin/users/:bob/deletion", json: { reason: "isolation check" } },
  "GET /api/admin/settings": { path: "/api/admin/settings" },
  "PUT /api/admin/settings/:name": { path: "/api/admin/settings/trash_retention_days", json: { value: 7 } },
  "GET /api/admin/costs": { path: "/api/admin/costs" },
  "GET /api/admin/export/:file": { path: "/api/admin/export/all.xlsx" },
};

/** The routes only the system account may call (M19.6a), with a body each would take from it. */
const SYSTEM_CALLS: Record<string, Request> = {
  "POST /api/examples/:id/loads": {
    path: "/api/examples/plate-with-hole/loads",
    json: {
      kind: "example",
      title: "Not an example",
      summary: "Not an example",
      fingerprint: "0".repeat(64),
      runId: "a-run",
      checks: [{ name: "c", expected: "", found: "", error: "", tolerance: "", ok: true }],
    },
  },
  "GET /api/jobs/slots": { path: "/api/jobs/slots" },
};

/** The allowlist, the cloud size list and the settings as they stand, to show a refused call changed nothing. */
async function allowlistSnapshot(): Promise<string> {
  const { results } = await env.DB.prepare("SELECT * FROM allowed_emails ORDER BY email").all();
  const sizes = await env.DB.prepare("SELECT name, cloud FROM machine_sizes ORDER BY name").all();
  const settings = await env.DB.prepare("SELECT name, value FROM settings ORDER BY name").all();
  return JSON.stringify([results, sizes.results, settings.results]);
}

/** The routes the app serves, as "METHOD /path", without middleware entries. */
function servedRoutes(): string[] {
  const served = new Set<string>();
  for (const route of app.routes) {
    if (route.method === "ALL") continue;
    served.add(`${route.method} ${route.path}`);
  }
  return [...served].sort();
}

/** For the tests that call every route, about a hundred requests each: more than the 5 s default on a busy runner. */
const SWEEP_TIMEOUT_MS = 60_000;

const routesIn = (area: Area) => Object.entries(ROUTES).filter(([, route]) => route.area === area);

// ---------------------------------------------------------------------------------------------
// One record at a time (M24.2, SPEC 18.1, ADR-308). A request that names two records, in its path
// or its body, is sent with the user's own records and one of them taken from another space; it
// must answer exactly as it does when that one is an id nobody owns. And every id a route reads
// from a body or a query string rather than its path is sent as another space's the same way.
// ---------------------------------------------------------------------------------------------

/** The records a route's request names: each key of `Ids` whose value, changed, changes the request. */
function namedKeys(build: (ids: Ids) => Request, ids: Ids): Array<keyof Ids> {
  const reference = JSON.stringify(build(ids));
  return (Object.keys(ids) as Array<keyof Ids>).filter((key) => JSON.stringify(build({ ...ids, [key]: crypto.randomUUID() })) !== reference);
}

/**
 * Calls every owned route that names two records or more with the user's own ids, each named
 * record in turn taken from `theirs`, and expects the answer for an id nobody owns there: the same
 * status (a refusal), the same type and the same words, but for the id the user sent. Returns how
 * many requests it sent, so that a sweep that sends none fails.
 */
async function oneAtATime(cookie: string, own: Ids, theirs: Ids, secrets: string[]): Promise<number> {
  let sent = 0;
  for (const [key, route] of routesIn("owned")) {
    const method = key.split(" ")[0] ?? "";
    const build = route.owned;
    if (build === undefined) throw new Error(key);
    const named = namedKeys(build, own);
    // A request that names one record was sent above with all of another space's ids.
    if (named.length < 2) continue;
    for (const name of named) {
      const madeUp = crypto.randomUUID();
      const other = await call(method, build({ ...own, [name]: theirs[name] }), cookie);
      const nobodys = await call(method, build({ ...own, [name]: madeUp }), cookie);
      const text = (await textOf(other)).replaceAll(theirs[name], madeUp);
      const label = `${key}, ${name} of another space`;
      expect(other.status, `${label}: ${text}`).toBe(nobodys.status);
      expect(other.status, `${label}: ${text}`).toBeGreaterThanOrEqual(400);
      expect(text, label).toBe(await textOf(nobodys));
      expect(other.headers.get("Content-Type"), label).toBe(nobodys.headers.get("Content-Type"));
      for (const secret of secrets) expect(text.includes(secret), `${label} shows ${secret}`).toBe(false);
      sent += 1;
    }
  }
  return sent;
}

/**
 * Every id a route reads from a request's body or query string rather than its path, but those a
 * ROUTES entry already sends (`NAMED_OUTSIDE_THE_PATH`): the request with the user's own records
 * where it needs them and another space's id in that one place. `example` marks the copy of an
 * example, which needs the catalogue the visitor's checks make.
 */
interface Place {
  method: string;
  request: (own: Ids, theirs: Ids) => Request;
  example?: boolean;
}

const PLACED_STEP = new TextEncoder().encode("ISO-10303-21;\nplaced elsewhere");

const PLACES: Record<string, Place> = {
  "ProjectCreate.folderId": { method: "POST", request: (_own, theirs) => ({ path: "/api/projects", json: { name: "Placed", folderId: theirs.folderId } }) },
  "ProjectChange.folderId": { method: "PATCH", request: (own, theirs) => ({ path: `/api/projects/${own.projectId}`, json: { folderId: theirs.folderId } }) },
  "DuplicateRequest.folderId: a project's copy": {
    method: "POST",
    request: (own, theirs) => ({ path: `/api/projects/${own.projectId}/duplicate`, json: { folderId: theirs.folderId } }),
  },
  "DuplicateRequest.folderId: a folder's copy": {
    method: "POST",
    request: (own, theirs) => ({ path: `/api/folders/${own.folderId}/duplicate`, json: { folderId: theirs.folderId } }),
  },
  "DuplicateRequest.folderId: an example's copy": {
    method: "POST",
    example: true,
    request: (_own, theirs) => ({ path: `/api/projects/examples/${EXAMPLE_ID}/copy`, json: { folderId: theirs.folderId } }),
  },
  "FolderCreate.parentId": { method: "POST", request: (_own, theirs) => ({ path: "/api/folders", json: { name: "Placed", parentId: theirs.folderId } }) },
  "FolderChange.parentId": { method: "PATCH", request: (own, theirs) => ({ path: `/api/folders/${own.folderId}`, json: { parentId: theirs.folderId } }) },
  "ReportOptions.views": {
    method: "PUT",
    request: (own, theirs) => ({
      path: `/api/simulations/${own.simulationId}/report-options`,
      json: { ...defaultReportOptions("Placed", "si"), views: [theirs.viewId] },
    }),
  },
  "geometries.ts ?projectId: an upload": {
    method: "POST",
    request: (_own, theirs) => ({ path: `/api/geometries?name=placed.step&projectId=${theirs.projectId}`, bytes: PLACED_STEP }),
  },
  "geometries.ts ?projectId: the list": { method: "GET", request: (_own, theirs) => ({ path: `/api/geometries?projectId=${theirs.projectId}` }) },
  "simulations.ts ?geometryId": { method: "GET", request: (_own, theirs) => ({ path: `/api/simulations?geometryId=${theirs.geometryId}` }) },
  "simulations.ts ?projectId": { method: "GET", request: (_own, theirs) => ({ path: `/api/simulations?projectId=${theirs.projectId}` }) },
};

/**
 * Sends every place with another space's id and expects the answer for an id nobody owns: the
 * same status, type and words (a write refused; a list empty as for nobody's), and none of the
 * other space's strings. Returns how many it sent.
 */
async function placedElsewhere(cookie: string, own: Ids, theirs: Ids, secrets: string[], examples: boolean): Promise<number> {
  let sent = 0;
  for (const [key, place] of Object.entries(PLACES)) {
    if ((place.example ?? false) !== examples) continue;
    const named = (Object.keys(theirs) as Array<keyof Ids>).filter(
      (name) => JSON.stringify(place.request(own, { ...theirs, [name]: crypto.randomUUID() })) !== JSON.stringify(place.request(own, theirs)),
    );
    expect(named, key).toHaveLength(1);
    const name = named[0] as keyof Ids;
    const madeUp = crypto.randomUUID();
    const other = await call(place.method, place.request(own, theirs), cookie);
    const nobodys = await call(place.method, place.request(own, { ...theirs, [name]: madeUp }), cookie);
    const text = (await textOf(other)).replaceAll(theirs[name], madeUp);
    expect(other.status, `${key}: ${text}`).toBe(nobodys.status);
    if (place.method !== "GET") expect(other.status, `${key}: ${text}`).toBeGreaterThanOrEqual(400);
    expect(text, key).toBe(await textOf(nobodys));
    expect(other.headers.get("Content-Type"), key).toBe(nobodys.headers.get("Content-Type"));
    for (const secret of secrets) expect(text.includes(secret), `${key} shows ${secret}`).toBe(false);
    sent += 1;
  }
  return sent;
}

/** One of everything of a user's in their own space, made once per user for the checks above. */
const ownRecords = new Map<string, Promise<Ids>>();
function ownIds(userId: string): Promise<Ids> {
  let made = ownRecords.get(userId);
  if (made === undefined) {
    made = recordsIn(userId, userId, `own-${userId.slice(0, 8)}`).then((records) => records.ids);
    ownRecords.set(userId, made);
  }
  return made;
}

/** The places and the one-at-a-time sweep send work only refusals would stop: the queue's limits must not answer first. */
async function roomInTheQueue(): Promise<void> {
  await env.DB.prepare("UPDATE settings SET value = 1000 WHERE name IN ('queue_waiting_per_user', 'queue_total_cap')").run();
}

describe("the isolation sweep", () => {
  it("lists every route the app serves, and only those", () => {
    const served = servedRoutes();
    const unlisted = served.filter((key) => !(key in ROUTES));
    expect(unlisted, "routes missing from the isolation sweep: add each to ROUTES").toEqual([]);
    expect(Object.keys(ROUTES).filter((key) => !served.includes(key))).toEqual([]);
    for (const [key, route] of routesIn("owned")) expect(route.owned, key).toBeDefined();
    for (const [key] of routesIn("account")) expect(ACCOUNT_CALLS[key], key).toBeDefined();
    for (const [key] of routesIn("admin")) expect(ADMIN_CALLS[key], key).toBeDefined();
    for (const [key] of routesIn("system")) expect(SYSTEM_CALLS[key], key).toBeDefined();
    for (const [key, route] of routesIn("visitor")) expect(route.visitor, key).toBeDefined();
    for (const [key, route] of routesIn("copy")) expect(route.copy, key).toBeDefined();
  });

  it("refuses every owned, account and admin route without a sign-in", async () => {
    for (const [key, route] of [...routesIn("owned"), ...routesIn("account"), ...routesIn("admin"), ...routesIn("system"), ...routesIn("copy")]) {
      const method = key.split(" ")[0] ?? "";
      const request = route.owned?.(aliceIds()) ?? route.copy?.(EXAMPLE_ID) ?? ACCOUNT_CALLS[key] ?? ADMIN_CALLS[key] ?? SYSTEM_CALLS[key];
      if (request === undefined) throw new Error(key);
      const response = await call(method, request);
      expect(response.status, key).toBe(401);
    }
  }, SWEEP_TIMEOUT_MS);

  it("refuses every worker route without the worker token, even to a signed-in user", async () => {
    for (const [key] of routesIn("worker")) {
      const [method = "", path = ""] = key.split(" ");
      const filled = path.replace(":id", mine.jobIds[2] ?? "").replace(":name", "mesh.bin");
      const response = await call(method, method === "GET" ? { path: filled } : { path: filled, json: { workerId: "w" } }, alice);
      expect(response.status, key).toBe(401);
    }
  });
});

describe("bob, signed in", () => {
  let before = "";
  beforeAll(async () => {
    before = await aliceSnapshot();
  });

  it("gets exactly the answer for an id nobody owns from every route given alice's ids", async () => {
    for (const [key, route] of routesIn("owned")) {
      const method = key.split(" ")[0] ?? "";
      const build = route.owned;
      if (build === undefined) throw new Error(key);
      const theirs = await call(method, build(aliceIds()), bob);
      const nobodys = await call(method, build(nobodysIds()), bob);
      const text = await textOf(theirs);
      expect(theirs.status, `${key}: ${text}`).toBe(404);
      expect(text, key).toBe(await textOf(nobodys));
      expect(theirs.headers.get("Content-Type"), key).toBe(nobodys.headers.get("Content-Type"));
      expectNoSecrets(key, text);
    }
  }, SWEEP_TIMEOUT_MS);

  it("sees nothing of alice's on his own account's routes", async () => {
    for (const [key] of routesIn("account")) {
      const method = key.split(" ")[0] ?? "";
      const request = ACCOUNT_CALLS[key];
      if (request === undefined) throw new Error(key);
      const response = await call(method, request, bob);
      const text = await textOf(response);
      expect(response.status, `${key}: ${text}`).toBeLessThan(400);
      expectNoSecrets(key, text);
    }
  }, SWEEP_TIMEOUT_MS);

  it("cannot reach alice's records through his own", async () => {
    const view = `/api/runs/${bobs.runId}/figures/view`;
    const figure = (viewId: string) => call("PUT", { path: `${view}/${viewId}?caption=x&position=0`, bytes: png(8, 8) }, bob);
    const theirs = await figure(extra.viewId);
    expect(theirs.status).toBe(404);
    // The answer repeats the id bob sent, and is otherwise the one for an id nobody owns.
    const madeUp = crypto.randomUUID();
    const nobodys = await textOf(await figure(madeUp));
    expect((await textOf(theirs)).replace(extra.viewId, madeUp)).toBe(nobodys);

    const options = await (await call("GET", { path: `/api/simulations/${bobs.simulationId}/report-options` }, bob)).json();
    const picked = await call(
      "PUT",
      {
        path: `/api/simulations/${bobs.simulationId}/report-options`,
        json: { ...(options as { options: object }).options, views: [extra.viewId] },
      },
      bob,
    );
    expect(picked.status).toBe(400);

    const moved = await call("PUT", { path: `/api/simulations/${bobs.simulationId}/spec`, json: mine.spec }, bob);
    expect(moved.status).toBe(400);
    expectNoSecrets("moving a spec onto alice's geometry", await moved.text());
  });

  it("opens alice's share link only for the run it names, and a revoked or made-up one not at all", async () => {
    const shared = await call("GET", { path: `/api/shared/${extra.shareToken}` }, bob);
    expect(shared.status).toBe(200);
    const text = await shared.text();
    // The link shows the run's results; it never names her account or her other records.
    for (const secret of [aliceId, mine.solvingRunId, extra.materialId, extra.noopJobId, extra.reportJobId]) {
      expect(text.includes(secret), secret).toBe(false);
    }
    for (const [key] of routesIn("public").filter(([k]) => k.includes(":token"))) {
      const path = key.split(" ")[1] ?? "";
      const madeUp = await call("GET", { path: path.replace(":token", "A".repeat(43)) }, bob);
      expect(madeUp.status, key).toBe(404);
      expectNoSecrets(key, await madeUp.text());
    }
  });

  it("finds no admin route, and changes nothing through one", async () => {
    const allowlist = await allowlistSnapshot();
    const unknown = await call("GET", { path: "/api/admin/no-such-route" }, bob);
    expect(unknown.status).toBe(404);
    for (const [key] of routesIn("admin")) {
      const method = key.split(" ")[0] ?? "";
      const request = ADMIN_CALLS[key];
      if (request === undefined) throw new Error(key);
      const response = await call(method, request, bob);
      const text = await textOf(response);
      expect(response.status, `${key}: ${text}`).toBe(404);
      expect(text, key).toBe(await textOf(unknown.clone()));
      expectNoSecrets(key, text);
    }
    expect(await allowlistSnapshot()).toBe(allowlist);
  });

  it("gets the answer for an id nobody owns by HEAD too, from every read given alice's ids (M24.2)", async () => {
    for (const [key, route] of routesIn("owned").filter(([k]) => k.startsWith("GET "))) {
      const build = route.owned;
      if (build === undefined) throw new Error(key);
      const theirs = await call("HEAD", build(aliceIds()), bob);
      const nobodys = await call("HEAD", build(nobodysIds()), bob);
      expect(theirs.status, key).toBe(404);
      expect(theirs.status, key).toBe(nobodys.status);
      expect(theirs.headers.get("Content-Type"), key).toBe(nobodys.headers.get("Content-Type"));
      expect(theirs.headers.get("Content-Length"), key).toBe(nobodys.headers.get("Content-Length"));
      expect(await textOf(theirs), key).toBe("");
    }
  }, SWEEP_TIMEOUT_MS);

  it("gets the answer for an id nobody owns where his own request names one record of alice's among his (M24.2)", async () => {
    await roomInTheQueue();
    const own = await ownIds(bobId);
    expect(await oneAtATime(bob, own, aliceIds(), aliceSecrets())).toBeGreaterThanOrEqual(20);
  }, SWEEP_TIMEOUT_MS);

  it("gets the answer for an id nobody owns where a body or a query string names one of alice's records (M24.2)", async () => {
    const own = await ownIds(bobId);
    expect(await placedElsewhere(bob, own, aliceIds(), aliceSecrets(), false)).toBe(Object.values(PLACES).filter((p) => !p.example).length);
  }, SWEEP_TIMEOUT_MS);

  it("left every row and file of alice's as it was", async () => {
    expect(await aliceSnapshot()).toBe(before);
  });

  it("stored his own files only under his own prefix", async () => {
    const listed = await env.FILES.list();
    const owners = new Set(listed.objects.map((o) => o.key.split("/").slice(0, 2).join("/")));
    expect([...owners].sort()).toEqual([`owners/${aliceId}`, `owners/${bobId}`].sort());
    const bobGeometry = await env.DB.prepare(`SELECT id FROM geometries WHERE owner_id = ? AND name = 'bob.step'`)
      .bind(bobId)
      .first<{ id: string }>();
    expect(listed.objects.some((o) => o.key === `owners/${bobId}/geometries/${bobGeometry?.id}/model.step`)).toBe(true);
  });
});

describe("alice, on her own records", () => {
  it("reaches every one of them through the same requests bob was refused", async () => {
    // Run last: some of these change her records. None answers 404, so bob's 404s above come
    // from the owner check and not from a request that could never succeed.
    for (const [key, route] of routesIn("owned")) {
      const method = key.split(" ")[0] ?? "";
      const build = route.owned;
      if (build === undefined) throw new Error(key);
      const response = await call(method, build(aliceIds()), alice);
      expect([400, 401, 404, 415], `${key}: ${await textOf(response.clone())}`).not.toContain(response.status);
    }
  }, SWEEP_TIMEOUT_MS);

  it("reaches every admin route bob could not find, as the admin", async () => {
    // A job of alice's that a worker holds, for the dashboard's log, re-queue and cancel (M13.2).
    const held = await createJob(env.DB, aliceId, "noop");
    await env.DB.prepare(
      `UPDATE jobs SET status = 'running', claimed_by = 'w-admin', claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
              heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    )
      .bind(held.id)
      .run();
    // And a mesh job of hers that failed through her setup and counted its time, for reclassify (M19.13a).
    const failed = await createJob(env.DB, aliceId, "mesh");
    await env.DB.prepare("UPDATE jobs SET status = 'running', claimed_by = 'w-failed' WHERE id = ?").bind(failed.id).run();
    await useStatement(env.DB, "w-failed", failed.id, 5, "('running')").run();
    await env.DB.prepare("UPDATE jobs SET status = 'failed', failure_category = 'user_fault', failure_cause = 'mesh_failed', claimed_by = NULL WHERE id = ?")
      .bind(failed.id)
      .run();
    for (const [key] of routesIn("admin")) {
      const method = key.split(" ")[0] ?? "";
      const request = ADMIN_CALLS[key];
      if (request === undefined) throw new Error(key);
      const path = request.path.replace(":job", held.id).replace(":failed", failed.id).replace(":user", aliceId).replace(":bob", bobId);
      const response = await call(method, { ...request, path }, alice);
      expect(response.status, `${key}: ${await textOf(response.clone())}`).toBe(200);
    }
    // The admin's pause above must not hold up the tests after this one.
    await env.DB.prepare("UPDATE settings SET value = 0 WHERE name = 'queue_paused'").run();
  });
});

describe("file keys", () => {
  it("of every job of alice's lie under her own storage prefix", async () => {
    const jobIds = [...mine.jobIds, extra.reportJobId];
    for (const id of jobIds) {
      const job = await getJob(env.DB, aliceId, id);
      if (job === null) throw new Error(id);
      const files = await jobFiles(env.DB, job);
      expect(files.length, job.type).toBeGreaterThan(0);
      for (const file of files) expect(file.key.startsWith(`owners/${aliceId}/`), file.key).toBe(true);
    }
  });

  it("are served to a worker only for a job it holds", async () => {
    const worker = { Authorization: "Bearer test-worker-token" };
    const download = await call("GET", { path: `/internal/jobs/${mine.jobIds[3]}/files/mesh.bin?worker=w` }, undefined, worker);
    expect(download.status).toBe(404);
    expectNoSecrets("worker download", await download.text());
  });
});

// ---------------------------------------------------------------------------------------------
// Spaces (M19.4b, SPEC 14.2, 17.7 rule 2, 18.1; ADR-177). What follows is added to the checks
// above, which stand unchanged.
// ---------------------------------------------------------------------------------------------

/** One of everything in one space, by direct insert: what `ownedRecords` makes and the records only the API made for alice. */
async function recordsIn(ownerId: string, spaceId: string, marker: string): Promise<{ ids: Ids; owned: Owned; shareToken: string }> {
  const owned = await ownedRecords(ownerId, marker, spaceId);
  const ids: Ids = {
    ...owned,
    jobId: crypto.randomUUID(),
    materialId: crypto.randomUUID(),
    viewId: crypto.randomUUID(),
    projectId: owned.projectId,
    folderId: crypto.randomUUID(),
  };
  const reportJob = crypto.randomUUID();
  const shareToken = newShareToken();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO jobs (id, owner_id, space_id, type, status) VALUES (?, ?, ?, 'noop', 'succeeded')").bind(ids.jobId, ownerId, spaceId),
    env.DB.prepare("INSERT INTO materials (id, owner_id, space_id, name, material) VALUES (?, ?, ?, ?, ?)").bind(
      ids.materialId,
      ownerId,
      spaceId,
      `${marker} steel`,
      JSON.stringify({ id: ids.materialId, name: `${marker} steel`, model: "isotropic_elastic", youngsModulus: { value: 205, unit: "GPa" }, poissonsRatio: 0.29 }),
    ),
    env.DB.prepare("INSERT INTO folders (id, owner_id, space_id, name) VALUES (?, ?, ?, ?)").bind(ids.folderId, ownerId, spaceId, `${marker} folder`),
    env.DB.prepare("INSERT INTO views (id, owner_id, space_id, simulation_id, name, settings) VALUES (?, ?, ?, ?, ?, ?)").bind(
      ids.viewId,
      ownerId,
      spaceId,
      owned.simulationId,
      `${marker} view`,
      JSON.stringify({ camera: { position: [0.3, 0.2, 0.4], target: [0.05, 0.025, 0.01] }, hiddenBodies: [], result: null }),
    ),
    env.DB.prepare("INSERT INTO report_options (simulation_id, owner_id, space_id, options) VALUES (?, ?, ?, ?)").bind(
      owned.simulationId,
      ownerId,
      spaceId,
      JSON.stringify(defaultReportOptions(`${marker} report`, "si")),
    ),
    env.DB.prepare(
      `INSERT INTO report_figures (run_id, owner_id, space_id, kind, item, caption, position, width, height, size_bytes)
       VALUES (?, ?, ?, 'support', 'fixed-1', ?, 0, 64, 48, 33)`,
    ).bind(owned.runId, ownerId, spaceId, `${marker} figure`),
    env.DB.prepare(
      "INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params, result) VALUES (?, ?, ?, 'report', ?, 'succeeded', ?, ?)",
    ).bind(
      reportJob,
      ownerId,
      spaceId,
      owned.runId,
      // As much of a report job's params as its file list reads (routes/reports.ts writes them).
      JSON.stringify({
        run: { spec: { geometryId: owned.geometryId }, files: ["solver.log"] },
        figures: [{ file: "support-fixed-1.png", kind: "support", item: "fixed-1" }],
        logo: {},
      }),
      JSON.stringify({ sizeBytes: 20, pdfSizeBytes: 20 }),
    ),
    env.DB.prepare("INSERT INTO share_links (run_id, owner_id, space_id, token_hash) VALUES (?, ?, ?, ?)").bind(
      owned.runId,
      ownerId,
      spaceId,
      await hashShareToken(shareToken),
    ),
    env.DB.prepare("UPDATE projects SET thumbnail_at = created_at WHERE id = ?").bind(owned.projectId),
  ]);
  const prefix = `owners/${spaceId}`;
  await env.FILES.put(`${prefix}/projects/${owned.projectId}/thumbnail.png`, `${marker} thumbnail`);
  await env.FILES.put(`${prefix}/runs/${owned.runId}/figures/support-fixed-1.png`, `${marker} figure`);
  for (const format of ["docx", "pdf"] as const) await env.FILES.put(reportKey(spaceId, owned.runId, reportJob, format), `${marker} report`);
  owned.jobIds.push(ids.jobId, reportJob);
  return { ids, owned, shareToken };
}

/** Every row of a space in every space-owned table, and every file under the space's prefix. */
async function spaceSnapshot(spaceId: string): Promise<string> {
  const rows: Record<string, unknown[]> = {};
  for (const table of SPACE_OWNED_TABLES) {
    rows[table] = (await env.DB.prepare(`SELECT * FROM ${table} WHERE space_id = ? ORDER BY rowid`).bind(spaceId).all()).results;
  }
  const stored: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.FILES.list({ prefix: `owners/${spaceId}/`, cursor });
    stored.push(...page.objects.map((o) => `${o.key} ${o.size} ${o.etag}`));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return JSON.stringify({ rows, stored });
}

/** Calls every owned route with the ids given and expects exactly the answer for ids nobody owns. */
async function refusedEverywhere(cookie: string, ids: Ids, secrets: string[]): Promise<void> {
  for (const [key, route] of routesIn("owned")) {
    const method = key.split(" ")[0] ?? "";
    const build = route.owned;
    if (build === undefined) throw new Error(key);
    const theirs = await call(method, build(ids), cookie);
    const nobodys = await call(method, build(nobodysIds()), cookie);
    const text = await textOf(theirs);
    expect(theirs.status, `${key}: ${text}`).toBe(404);
    expect(text, key).toBe(await textOf(nobodys));
    expect(theirs.headers.get("Content-Type"), key).toBe(nobodys.headers.get("Content-Type"));
    for (const secret of secrets) expect(text.includes(secret), `${key} shows ${secret}`).toBe(false);
  }
}

/** The reads that answer 404 while the account has stored no file of that kind. */
const NO_FILE_YET = new Set(["GET /api/report-branding/logo", "GET /api/profile/picture"]);

/** Calls every read of the signed-in user's own account and expects none of the strings in any answer. */
async function nothingOnAccountRoutes(cookie: string, secrets: string[], except: string[] = []): Promise<void> {
  for (const [key] of routesIn("account")) {
    const method = key.split(" ")[0] ?? "";
    const request = ACCOUNT_CALLS[key];
    if (request === undefined) throw new Error(key);
    // The reads: each lists or measures what the account holds. Its writes were swept above.
    if (method !== "GET" || except.includes(key)) continue;
    const response = await call(method, request, cookie);
    const text = await textOf(response);
    if (!(NO_FILE_YET.has(key) && response.status === 404)) expect(response.status, `${key}: ${text}`).toBeLessThan(400);
    for (const secret of secrets) expect(text.includes(secret), `${key} shows ${secret}`).toBe(false);
  }
}

describe("a record of another space", () => {
  // Bob made these, so every one names him as its owner; they lie in alice's personal space. An
  // owner check would hand them to bob. The space decides: he is refused, and she reads them.
  const MARKER = "stray-51c8";
  let stray: Awaited<ReturnType<typeof recordsIn>>;
  let before = "";
  const secrets = () => [MARKER, ...Object.values(stray.ids).filter((value): value is string => typeof value === "string"), ...stray.owned.jobIds];

  beforeAll(async () => {
    stray = await recordsIn(bobId, aliceId, MARKER);
    before = await spaceSnapshot(aliceId);
  });

  it("is refused to the user who made it on every route, with the answer for an id nobody owns", async () => {
    await refusedEverywhere(bob, stray.ids, secrets());
  }, SWEEP_TIMEOUT_MS);

  it("is on none of its maker's own lists, in his storage or in his download", async () => {
    // But for one read: the Usage page lists the jobs the account itself queued, each with the
    // name of the model it ran on, because solver time is counted per account and not per space
    // (ADR-169, ADR-174 item 8). The usage ledger's module is not the data-access layer's and is
    // left as it is (ADR-177 item 7).
    await nothingOnAccountRoutes(bob, secrets(), ["GET /api/usage/jobs"]);
  }, SWEEP_TIMEOUT_MS);

  it("is not opened by a share link whose owner cannot read it", async () => {
    for (const [key] of routesIn("public").filter(([k]) => k.includes(":token"))) {
      const path = (key.split(" ")[1] ?? "").replace(":token", stray.shareToken);
      const response = await call("GET", { path });
      expect(response.status, key).toBe(404);
      expect(await textOf(response), key).toBe(await textOf(await call("GET", { path: path.replace(stray.shareToken, "A".repeat(43)) })));
    }
  });

  it("keeps every file key of its jobs under its space, where its maker's requests never look", async () => {
    for (const id of stray.owned.jobIds) {
      expect(await getJob(env.DB, bobId, id), id).toBeNull();
      const job = await jobForAdmin(env.DB, id);
      if (job === null) throw new Error(id);
      expect(job.ownerId).toBe(bobId);
      expect(job.spaceId).toBe(aliceId);
      for (const file of await jobFiles(env.DB, job)) expect(file.key.startsWith(`owners/${aliceId}/`), file.key).toBe(true);
    }
    // Nothing of it is stored under its maker's prefix, by any key.
    const listed = await env.FILES.list({ prefix: `owners/${bobId}/` });
    for (const object of listed.objects) {
      for (const id of [stray.ids.geometryId, stray.ids.meshId, stray.ids.runId, stray.ids.projectId]) expect(object.key.includes(id), object.key).toBe(false);
    }
  });

  it("is refused to its maker one record at a time among his own, and in every body and query string (M24.2)", async () => {
    await roomInTheQueue();
    const own = await ownIds(bobId);
    expect(await oneAtATime(bob, own, stray.ids, secrets())).toBeGreaterThanOrEqual(20);
    expect(await placedElsewhere(bob, own, stray.ids, secrets(), false)).toBe(Object.values(PLACES).filter((p) => !p.example).length);
  }, SWEEP_TIMEOUT_MS);

  it("was left as it was, row by row and file by file", async () => {
    expect(await spaceSnapshot(aliceId)).toBe(before);
  });

  it("hides its preparations from its maker, on the routes above and in the data-access layer's reads, and gives them to the owner of its space (M20.3a, M20.3c)", async () => {
    for (const id of [stray.ids.preparationId, stray.ids.preparedId]) {
      expect(await getPreparation(env.DB, bobId, id)).toBeNull();
      expect(await getPreparation(env.DB, VISITOR_ID, id)).toBeNull();
      expect((await getPreparation(env.DB, aliceId, id))?.geometryId).toBe(stray.ids.geometryId);
    }
    expect(await listPreparations(env.DB, bobId, stray.ids.geometryId)).toEqual([]);
    expect(await preparationHistory(env.DB, bobId, stray.ids.geometryId)).toEqual({ preparations: [], currentId: null });
    expect((await listPreparations(env.DB, aliceId, stray.ids.geometryId)).map((p) => p.id)).toEqual([stray.ids.preparationId, stray.ids.preparedId]);
    // Nor can one of his own simulations be set up on it: the database refuses another geometry's preparation.
    await expect(
      env.DB.prepare("UPDATE simulations SET preparation_id = ? WHERE id = ?").bind(stray.ids.preparationId, bobs.simulationId).run(),
    ).rejects.toThrow(/simulation must use a preparation of its own geometry/);
  });

  it("is read by the owner of its space, whoever made it", async () => {
    for (const path of [
      g(stray.ids),
      `${g(stray.ids)}/topology`,
      s(stray.ids),
      `${s(stray.ids)}/views`,
      `/api/meshes/${stray.ids.meshId}/display`,
      r(stray.ids),
      `${r(stray.ids)}/surface`,
      `${r(stray.ids)}/files/deck.inp`,
      `${r(stray.ids)}/report/pdf`,
      `${p(stray.ids)}/thumbnail`,
      `/api/jobs/${stray.ids.jobId}`,
    ]) {
      const response = await call("GET", { path }, alice);
      expect(response.status, `${path}: ${await textOf(response.clone())}`).toBe(200);
    }
    const stored = await textOf(await call("GET", { path: `${r(stray.ids)}/files/deck.inp` }, alice));
    expect(stored).toBe(`${MARKER} deck.inp`);
  });
});

describe("the system space", () => {
  // The examples' space (SPEC 13.4, 14.2): its records are made by the system account, whose row
  // the loader's sign-in makes (M19.6a). No signed-in user reads or changes them through any
  // route of today's; visitors will read them through routes of their own (M19.7a).
  const MARKER = "example-93ab";
  let examples: Awaited<ReturnType<typeof recordsIn>>;
  let before = "";
  const secrets = () => [MARKER, SYSTEM_SPACE_ID, ...Object.values(examples.ids).filter((value): value is string => typeof value === "string"), ...examples.owned.jobIds];

  beforeAll(async () => {
    await env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')").bind(SYSTEM_ACCOUNT_ID).run();
    examples = await recordsIn(SYSTEM_ACCOUNT_ID, SYSTEM_SPACE_ID, MARKER);
    before = await spaceSnapshot(SYSTEM_SPACE_ID);
  });

  it("refuses every read and every write from a signed-in user, on every route", async () => {
    await refusedEverywhere(bob, examples.ids, secrets());
  }, SWEEP_TIMEOUT_MS);

  it("refuses the admin the same", async () => {
    // alice is the admin (ADMIN_EMAIL); the routes of her own account and records know no admin.
    expect((await call("GET", { path: "/api/admin" }, alice)).status).toBe(200);
    await refusedEverywhere(alice, examples.ids, secrets());
  }, SWEEP_TIMEOUT_MS);

  it("lets the admin's job controls change none of its jobs, which they may still see", async () => {
    // The dashboard's cancel, re-queue and reclassify reach every user's jobs (ADR-127, ADR-189);
    // a job of the system space they leave as it is. Its fourth job is running, so either would act on it.
    const running = examples.owned.jobIds[3];
    for (const control of ["cancel", "requeue", "reclassify"]) {
      const response = await call("POST", { path: `/api/admin/jobs/${running}/${control}`, json: { reason: "isolation check" } }, alice);
      expect(response.status, `${control}: ${await textOf(response.clone())}`).toBe(403);
      expect(await textOf(response)).toContain("belongs to the examples");
    }
    expect(await env.DB.prepare("SELECT status, stop_requested FROM jobs WHERE id = ?").bind(running).first()).toEqual({ status: "running", stop_requested: null });
    expect((await call("GET", { path: `/api/admin/jobs/${running}/log` }, alice)).status).toBe(200);
    // And the same controls still reach a job of another user's space.
    const held = await createJob(env.DB, bobId, "noop");
    await env.DB.prepare("UPDATE jobs SET status = 'running', claimed_by = 'w-admin' WHERE id = ?").bind(held.id).run();
    expect((await call("POST", { path: `/api/admin/jobs/${held.id}/cancel`, json: { reason: "isolation check" } }, alice)).status).toBe(200);
    expect(adminCan("read", { spaceId: SYSTEM_SPACE_ID })).toBe(true);
    expect(adminCan("write", { spaceId: SYSTEM_SPACE_ID })).toBe(false);
    expect(adminCan("write", { spaceId: bobId })).toBe(true);
  });

  it("shows nothing of itself on a user's or the admin's own lists", async () => {
    await nothingOnAccountRoutes(bob, secrets());
    await nothingOnAccountRoutes(alice, secrets());
  }, SWEEP_TIMEOUT_MS);

  it("finds no route of the system account's for a signed-in user, the admin included, and changes nothing through one", async () => {
    // The examples loader's report (M19.6a) makes a run of the system space an example's stored run.
    const unknown = await call("POST", { path: "/api/no-such-route", json: {} }, bob);
    expect(unknown.status).toBe(404);
    const unknownText = await textOf(unknown);
    for (const cookie of [bob, alice]) {
      for (const [key] of routesIn("system")) {
        const method = key.split(" ")[0] ?? "";
        const request = SYSTEM_CALLS[key];
        if (request === undefined) throw new Error(key);
        for (const runId of [examples.ids.runId, mine.runId]) {
          // A route without a body (a read) is asked as it is.
          const asked = request.json === undefined ? request : { ...request, json: { ...(request.json as object), runId } };
          const response = await call(method, asked, cookie);
          const text = await textOf(response);
          expect(response.status, `${key}: ${text}`).toBe(404);
          expect(text, key).toBe(unknownText);
        }
      }
    }
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM examples").first()).toEqual({ n: 0 });
    expect(await spaceSnapshot(SYSTEM_SPACE_ID)).toBe(before);
  });

  it("takes no record from a signed-in user: what they make goes to their own space", async () => {
    const made = await call("POST", { path: "/api/projects", json: { name: "Not an example" } }, alice);
    expect(made.status).toBe(201);
    const { project } = (await made.json()) as { project: { id: string } };
    expect(await env.DB.prepare("SELECT space_id FROM projects WHERE id = ?").bind(project.id).first()).toEqual({ space_id: aliceId });
    // Named as the place of a new record, a folder or a geometry of the system space is as little
    // there as one with an id nobody owns: the same refusal, word for word, and nothing is made.
    const nobodys = nobodysIds();
    const places: Array<(ids: Ids) => Request & { method: string }> = [
      (ids) => ({ method: "POST", path: "/api/projects", json: { name: "In the examples", folderId: ids.folderId } }),
      (ids) => ({ method: "POST", path: "/api/simulations", json: { name: "On an example", geometryId: ids.geometryId } }),
      (ids) => ({ method: "PATCH", path: `/api/projects/${project.id}`, json: { folderId: ids.folderId } }),
      (ids) => ({ method: "POST", path: "/api/folders", json: { name: "Under the examples", parentId: ids.folderId } }),
    ];
    for (const place of places) {
      const theirs = place(examples.ids);
      const none = place(nobodys);
      const refused = await call(theirs.method, theirs, alice);
      const text = await textOf(refused);
      expect(refused.status, `${theirs.method} ${theirs.path}: ${text}`).toBeGreaterThanOrEqual(400);
      expect(refused.status, `${theirs.method} ${theirs.path}: ${text}`).toBeLessThan(500);
      const unknown = await call(none.method, none, alice);
      expect(refused.status, theirs.path).toBe(unknown.status);
      expect(text, theirs.path).toBe(await textOf(unknown));
    }
    expect(await env.DB.prepare("SELECT folder_id FROM projects WHERE id = ?").bind(project.id).first()).toEqual({ folder_id: null });
  });

  it("is refused one record at a time among a user's own, the admin's included, and in every body and query string (M24.2)", async () => {
    await roomInTheQueue();
    const places = Object.values(PLACES).filter((p) => !p.example).length;
    for (const [cookie, userId] of [
      [bob, bobId],
      [alice, aliceId],
    ] as const) {
      const own = await ownIds(userId);
      expect(await oneAtATime(cookie, own, examples.ids, secrets())).toBeGreaterThanOrEqual(20);
      expect(await placedElsewhere(cookie, own, examples.ids, secrets(), false)).toBe(places);
    }
  }, SWEEP_TIMEOUT_MS);

  it("was left as it was, row by row and file by file", async () => {
    expect(await spaceSnapshot(SYSTEM_SPACE_ID)).toBe(before);
  });

  it("keeps its jobs' files under its own id", async () => {
    for (const id of examples.owned.jobIds) {
      const job = await jobForAdmin(env.DB, id);
      if (job === null) throw new Error(id);
      for (const file of await jobFiles(env.DB, job)) expect(file.key.startsWith(`owners/${SYSTEM_SPACE_ID}/`), file.key).toBe(true);
    }
  });

  it("has one writer, the system account, which reaches no other space", async () => {
    const example = await createProject(env.DB, SYSTEM_ACCOUNT_ID, { id: crypto.randomUUID(), name: "Plate with a hole", folderId: null });
    expect(example?.spaceId).toBe(SYSTEM_SPACE_ID);
    if (example === null) throw new Error("The system account's project was not made.");
    expect(await getProject(env.DB, SYSTEM_ACCOUNT_ID, example.id)).not.toBeNull();
    expect(await getProject(env.DB, aliceId, example.id)).toBeNull();
    expect(await getProject(env.DB, bobId, example.id)).toBeNull();
    expect(await getProject(env.DB, SYSTEM_ACCOUNT_ID, extra.projectId)).toBeNull();
    await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(example.id).run();
  });
});

// ---------------------------------------------------------------------------------------------
// Visitor mode (M19.7a, SPEC 13.4 item 4, 14.2, 17.15 `visitorExamples`, 18.1; ADR-182). A visitor
// reads every part of an example and nothing else: no other route, no other run of the example's
// project, no file outside the system space, and no method but GET and HEAD.
// ---------------------------------------------------------------------------------------------

const EXAMPLE_ID = "visited-plate";
/** A catalogue row that names alice's records, as a corrupted catalogue could. */
const STRAY_EXAMPLE_ID = "stray-catalogue-row";

/** A catalogue row whose run is still solving: a later load that has not finished. */
const SOLVING_EXAMPLE_ID = "solving-catalogue-row";
/** A catalogue row whose run failed, although its row holds a result. */
const FAILED_EXAMPLE_ID = "failed-catalogue-row";
/** A catalogue row whose run is of another simulation than the one it names. */
const MISMATCHED_EXAMPLE_ID = "mismatched-catalogue-row";

/** Writes a catalogue row (M19.6a) naming a project, simulation and run, as the loader's report leaves it. */
async function catalogue(id: string, owned: Pick<Owned, "projectId" | "simulationId" | "runId">): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO examples (id, kind, title, summary, analysis, fingerprint, project_id, simulation_id, run_id, estimated_seconds, used_seconds, checks)
     VALUES (?, 'example', 'Visited plate', 'A plate a visitor opens.', 'linear_static', ?, ?, ?, ?, 31, 8, '[]')`,
  )
    .bind(id, "0".repeat(64), owned.projectId, owned.simulationId, owned.runId)
    .run();
}

const visitorRoutes = () => routesIn("visitor").filter(([key]) => key.startsWith("GET /api/visit/"));

/** An app built with the open defaults but visitor mode switched off, as a server may (SPEC 13.4 item 4). */
const noVisitors = buildApp({ ...openDefaults, capabilities: (given) => ({ ...openDefaults.capabilities(given), visitorExamples: false }) });

function callBuilt(built: ReturnType<typeof buildApp>, method: string, path: string, cookie?: string): Promise<Response> {
  return Promise.resolve(built.fetch(new Request(`http://localhost${path}`, { method, headers: cookie ? { Cookie: cookie } : {} }), env));
}

describe("a visitor", () => {
  const MARKER = "visited-5e0a";
  let example: Awaited<ReturnType<typeof recordsIn>>;
  let before = { system: "", alice: "" };
  const path = (key: string, id = EXAMPLE_ID) => {
    const build = ROUTES[key]?.visitor;
    if (build === undefined) throw new Error(key);
    return build(id).path;
  };

  beforeAll(async () => {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')").bind(SYSTEM_ACCOUNT_ID).run();
    example = await recordsIn(SYSTEM_ACCOUNT_ID, SYSTEM_SPACE_ID, MARKER);
    await catalogue(EXAMPLE_ID, example.owned);
    await catalogue(STRAY_EXAMPLE_ID, mine);
    // Two rows the stored-run check must refuse although every record is of the system space.
    await catalogue(SOLVING_EXAMPLE_ID, { ...example.owned, runId: example.owned.solvingRunId });
    const failedRunId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result, finished_at)
       SELECT ?, owner_id, space_id, simulation_id, mesh_id, spec, 'failed', job_id, files, result, finished_at FROM runs WHERE id = ?`,
    )
      .bind(failedRunId, example.owned.runId)
      .run();
    await catalogue(FAILED_EXAMPLE_ID, { ...example.owned, runId: failedRunId });
    const other = await recordsIn(SYSTEM_ACCOUNT_ID, SYSTEM_SPACE_ID, `${MARKER}-other`);
    await catalogue(MISMATCHED_EXAMPLE_ID, { ...example.owned, runId: other.owned.runId });
    before = { system: await spaceSnapshot(SYSTEM_SPACE_ID), alice: await aliceSnapshot() };
  });

  it("reads every part of an example without a sign-in, by GET and by HEAD", async () => {
    for (const [key] of routesIn("visitor")) {
      const response = await call("GET", { path: path(key) });
      const text = await textOf(response);
      expect(response.status, `${key}: ${text}`).toBe(200);
      expect(text.length, key).toBeGreaterThan(0);
      const head = await call("HEAD", { path: path(key) });
      expect(head.status, key).toBe(200);
      expect(await textOf(head), key).toBe("");
    }
    // What each answer holds is the example's own: its stored run, its files, its report.
    const run = (await (await call("GET", { path: `/api/visit/${EXAMPLE_ID}/run` })).json()) as { run: { id: string; status: string } };
    expect(run.run).toMatchObject({ id: example.ids.runId, status: "succeeded" });
    const simulation = (await (await call("GET", { path: `/api/visit/${EXAMPLE_ID}/simulation` })).json()) as { simulation: { id: string; geometryId: string } };
    expect(simulation.simulation).toMatchObject({ id: example.ids.simulationId, geometryId: example.ids.geometryId });
    const views = (await (await call("GET", { path: `/api/visit/${EXAMPLE_ID}/simulation/views` })).json()) as { views: Array<{ id: string }> };
    expect(views.views.map((view) => view.id)).toEqual([example.ids.viewId]);
    const files: Record<string, string> = {
      "geometry/display": `${MARKER} display`,
      "mesh/display": `${MARKER} mesh display`,
      "run/surface": `${MARKER} surface.bin`,
      "run/fields": `${MARKER} fields.bin`,
      "run/mesh": `${MARKER} mesh`,
      "run/nodes": `${MARKER} nodes.bin`,
      "run/files/deck.inp": `${MARKER} deck.inp`,
      "run/files/solver.log": `${MARKER} solver.log`,
      "run/report/pdf": `${MARKER} report`,
      "run/report/docx": `${MARKER} report`,
    };
    for (const [part, stored] of Object.entries(files)) {
      expect(await textOf(await call("GET", { path: `/api/visit/${EXAMPLE_ID}/${part}` })), part).toBe(stored);
    }
    // The list names it too, without a sign-in.
    const list = (await (await call("GET", { path: "/api/examples" })).json()) as { examples: Array<{ id: string; runId: string }> };
    expect(list.examples.find((entry) => entry.id === EXAMPLE_ID)?.runId).toBe(example.ids.runId);
  }, SWEEP_TIMEOUT_MS);

  it("reads the stored run only: no other run of the example's simulation, and not its raw output", async () => {
    // recordsIn also left a solving run in the same simulation, as an unfinished later load would.
    for (const [key] of visitorRoutes()) {
      const text = await textOf(await call("GET", { path: path(key) }));
      expect(text.includes(example.ids.solvingRunId), key).toBe(false);
    }
    for (const name of ["results.frd", "results.dat", "surface.bin", "model.step"]) {
      const response = await call("GET", { path: `/api/visit/${EXAMPLE_ID}/run/files/${name}` });
      expect(response.status, name).toBe(404);
      expect(await textOf(response), name).not.toContain(MARKER);
    }
  });

  it("gets the answer of an example that does not exist for every record outside the system space", async () => {
    // A catalogue row that names alice's project, simulation and run: every read is made as the
    // visitor, whom the policy lets read the system space only, so none of it is served.
    for (const [key] of visitorRoutes()) {
      const unknown = await call("GET", { path: path(key, "no-such-example") });
      const stray = await call("GET", { path: path(key, STRAY_EXAMPLE_ID) });
      const text = await textOf(stray);
      expect(stray.status, `${key}: ${text}`).toBe(404);
      expect(text, key).toBe(await textOf(unknown));
      expectNoSecrets(key, text);
      for (const cookie of [alice, bob]) {
        const signedIn = await call("GET", { path: path(key, STRAY_EXAMPLE_ID) }, cookie);
        expect(signedIn.status, key).toBe(404);
        expectNoSecrets(key, await textOf(signedIn));
      }
    }
  }, SWEEP_TIMEOUT_MS);

  it("gets the answer of an example that does not exist where the catalogue's run is not a finished run of its simulation", async () => {
    // Every record here is of the system space, so the policy would serve it: the stored-run
    // check alone refuses a run still solving, a failed run that kept a result, and a run of
    // another simulation.
    for (const [key] of visitorRoutes()) {
      const unknown = await textOf(await call("GET", { path: path(key, "no-such-example") }));
      for (const id of [SOLVING_EXAMPLE_ID, FAILED_EXAMPLE_ID, MISMATCHED_EXAMPLE_ID]) {
        const response = await call("GET", { path: path(key, id) });
        const text = await textOf(response);
        expect(response.status, `${id} ${key}: ${text}`).toBe(404);
        expect(text, `${id} ${key}`).toBe(unknown);
        expect(text, `${id} ${key}`).not.toContain(MARKER);
      }
    }
  }, SWEEP_TIMEOUT_MS);

  it("is refused every other route, with the system space's ids as with anyone's", async () => {
    for (const [key, route] of [...routesIn("owned"), ...routesIn("account"), ...routesIn("admin"), ...routesIn("system"), ...routesIn("copy")]) {
      const method = key.split(" ")[0] ?? "";
      const request = route.owned?.(example.ids) ?? route.copy?.(EXAMPLE_ID) ?? ACCOUNT_CALLS[key] ?? ADMIN_CALLS[key] ?? SYSTEM_CALLS[key];
      if (request === undefined) throw new Error(key);
      const response = await call(method, request);
      expect(response.status, key).toBe(401);
      expect(await textOf(response), key).not.toContain(MARKER);
    }
    // And a worker route without the worker token, whose files would be the example's.
    const file = await call("GET", { path: `/internal/jobs/${example.owned.jobIds[2]}/files/mesh.bin` });
    expect(file.status).toBe(401);
  }, SWEEP_TIMEOUT_MS);

  it("is refused every method but GET and HEAD on the examples' routes, signed in or not, and changes nothing", async () => {
    for (const [key] of visitorRoutes()) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        for (const cookie of [undefined, alice, bob]) {
          const response = await call(method, { path: path(key), json: { name: "Taken" } }, cookie);
          expect(response.status, `${method} ${key}`).toBe(405);
          expect(response.headers.get("Allow"), key).toBe("GET, HEAD");
        }
      }
    }
    expect(await spaceSnapshot(SYSTEM_SPACE_ID)).toBe(before.system);
    expect(await aliceSnapshot()).toBe(before.alice);
  }, SWEEP_TIMEOUT_MS);

  it("reads the same as a signed-in user, who reads an example as a visitor does", async () => {
    for (const [key] of routesIn("visitor")) {
      const visitor = await textOf(await call("GET", { path: path(key) }));
      for (const cookie of [alice, bob]) {
        const response = await call("GET", { path: path(key) }, cookie);
        expect(response.status, key).toBe(200);
        expect(await textOf(response), key).toBe(visitor);
      }
    }
  }, SWEEP_TIMEOUT_MS);

  it("gets nothing where the server serves no visitors, and a signed-in user still reads", async () => {
    for (const [key] of routesIn("visitor")) {
      const refused = await callBuilt(noVisitors, "GET", path(key));
      expect(refused.status, key).toBe(401);
      const text = await textOf(refused);
      expect(JSON.parse(text), key).toEqual({ error: SIGNED_OUT_MESSAGE });
      expect(text, key).not.toContain(MARKER);
      const signedIn = await callBuilt(noVisitors, "GET", path(key), bob);
      expect(signedIn.status, `${key}: ${await textOf(signedIn.clone())}`).toBe(200);
      expect(await textOf(signedIn), key).toBe(await textOf(await call("GET", { path: path(key) })));
    }
    // A write is still refused first, signed in or not.
    expect((await callBuilt(noVisitors, "POST", `/api/visit/${EXAMPLE_ID}/run`)).status).toBe(405);
    expect((await callBuilt(noVisitors, "POST", `/api/visit/${EXAMPLE_ID}/run`, bob)).status).toBe(405);
  }, SWEEP_TIMEOUT_MS);

  it("is counted by address where the server has the request limit", async () => {
    const counted: string[] = [];
    const limited: Env = {
      ...env,
      API_RATE_LIMIT: {
        limit: async ({ key }: { key: string }) => {
          counted.push(key);
          return { success: key !== "visitor:203.0.113.9" };
        },
      },
    };
    const ask = (address: string) =>
      app.fetch(new Request(`http://localhost/api/visit/${EXAMPLE_ID}/run`, { headers: { "CF-Connecting-IP": address } }), limited);
    expect((await ask("198.51.100.4")).status).toBe(200);
    const over = await ask("203.0.113.9");
    expect([over.status, over.headers.get("Retry-After"), ((await over.json()) as { error: string }).error]).toEqual([429, "60", VISITOR_RATE_LIMITED_MESSAGE]);
    expect(counted).toEqual(["visitor:198.51.100.4", "visitor:203.0.113.9"]);
    // A write is refused before anything is counted.
    expect((await app.fetch(new Request(`http://localhost/api/visit/${EXAMPLE_ID}/run`, { method: "POST", headers: { "CF-Connecting-IP": "198.51.100.4" } }), limited)).status).toBe(405);
    expect(counted).toHaveLength(2);
  });

  it("is copied by a signed-in user into their own space only, with no record or file of another space", async () => {
    const copy = ROUTES["POST /api/projects/examples/:exampleId/copy"]?.copy;
    if (copy === undefined) throw new Error("the copy route");
    const last: Record<string, number> = {};
    for (const table of SPACE_OWNED_TABLES) {
      last[table] = (await env.DB.prepare(`SELECT COALESCE(MAX(rowid), 0) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;
    }
    const response = await call("POST", copy(EXAMPLE_ID), bob);
    const text = await textOf(response);
    expect(response.status, text).toBe(201);
    expectNoSecrets("copy", text);
    const { project, runId } = JSON.parse(text) as { project: { id: string }; runId: string };
    // Every row the copy made is bob's, in bob's space; it stored no file (M20.3e), its records name the example's.
    const ids = [project.id, runId];
    let made = 0;
    for (const table of SPACE_OWNED_TABLES) {
      const { results } = await env.DB.prepare(`SELECT owner_id, space_id FROM ${table} WHERE rowid > ?`).bind(last[table] ?? 0).all();
      made += results.length;
      for (const row of results) expect(row, table).toEqual({ owner_id: bobId, space_id: bobId });
    }
    expect(made).toBeGreaterThanOrEqual(8);
    expect(await env.DB.prepare("SELECT owner_id, space_id FROM projects WHERE id = ?").bind(project.id).first()).toEqual({ owner_id: bobId, space_id: bobId });
    expect(await env.DB.prepare("SELECT owner_id, space_id FROM runs WHERE id = ?").bind(runId).first()).toEqual({ owner_id: bobId, space_id: bobId });
    const owners = new Set((await env.FILES.list()).objects.map((o) => o.key.split("/").slice(0, 2).join("/")));
    expect([...owners].sort()).toEqual([`owners/${aliceId}`, `owners/${bobId}`, `owners/${SYSTEM_SPACE_ID}`].sort());
    expect((await env.FILES.list({ prefix: `owners/${bobId}/runs/${runId}/` })).objects.length).toBe(0);
    // He reaches the example's files only through his own records, never by a key or a hash.
    expect((await call("GET", { path: `/api/runs/${runId}/surface` }, bob)).status).toBe(200);
    expect(await env.DB.prepare("SELECT files_at FROM runs WHERE id = ?").bind(runId).first()).toEqual({
      files_at: expect.stringMatching(new RegExp(`^owners/${SYSTEM_SPACE_ID}/runs/`)),
    });
    // The copy is bob's alone, and alice does not find it.
    expect((await call("GET", { path: `/api/runs/${runId}` }, bob)).status).toBe(200);
    for (const id of ids) expect((await call("GET", { path: `/api/runs/${id}` }, alice)).status).toBe(404);
    expect((await call("GET", { path: `/api/projects/${project.id}` }, alice)).status).toBe(404);
  });

  it("gets the answer of an example that does not exist from the copy route for every catalogue row that is not a stored run of the system space, and makes nothing", async () => {
    const copy = ROUTES["POST /api/projects/examples/:exampleId/copy"]?.copy;
    if (copy === undefined) throw new Error("the copy route");
    const rows = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM projects").first<{ n: number }>())?.n;
    const count = await rows();
    const unknown = await call("POST", copy("no-such-example"), bob);
    const unknownText = await textOf(unknown);
    expect(unknown.status).toBe(404);
    for (const id of [STRAY_EXAMPLE_ID, SOLVING_EXAMPLE_ID, FAILED_EXAMPLE_ID, MISMATCHED_EXAMPLE_ID]) {
      for (const cookie of [alice, bob]) {
        const response = await call("POST", copy(id), cookie);
        const text = await textOf(response);
        expect(response.status, `${id}: ${text}`).toBe(404);
        expect(text, id).toBe(unknownText);
        expectNoSecrets(id, text);
      }
    }
    expect(await rows()).toBe(count);
    // Where the server serves no visitors a signed-in user still copies, and nobody without a sign-in.
    expect((await callBuilt(noVisitors, "POST", copy(EXAMPLE_ID).path)).status).toBe(401);
    const copied = await callBuilt(noVisitors, "POST", copy(EXAMPLE_ID).path, bob);
    expect(copied.status, await textOf(copied.clone())).toBe(201);
  });

  it("is copied into no folder of another user's space or of the system space: the answer for a folder nobody owns, and nothing made (M24.2)", async () => {
    const rows = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM projects").first<{ n: number }>())?.n;
    const count = await rows();
    const own = await ownIds(bobId);
    expect(await placedElsewhere(bob, own, aliceIds(), aliceSecrets(), true)).toBe(1);
    expect(await placedElsewhere(bob, own, example.ids, [MARKER, ...Object.values(example.ids)], true)).toBe(1);
    expect(await rows()).toBe(count);
  });

  it("left the system space and alice's records as they were, row by row and file by file", async () => {
    expect(await spaceSnapshot(SYSTEM_SPACE_ID)).toBe(before.system);
    expect(await aliceSnapshot()).toBe(before.alice);
  });

  it("is read as the visitor by the copy, which writes only in the space the user acts in", () => {
    const text = SOURCES["../src/db/duplicate.ts"] ?? "";
    const found = declarations(text);
    const records = found.get("exampleRecords") ?? "";
    const copy = found.get("copyExample") ?? "";
    expect(records).not.toBe("");
    expect(copy).not.toBe("");
    // Every read of the example's records is made as the visitor, but the catalogue's, which holds no record.
    const reads = [...`${records}${copy}`.matchAll(/\b(get\w+|list\w+)\(db, ([\w.]+)/g)].map((match) => `${match[1]} ${match[2]}`);
    expect(reads.length).toBeGreaterThan(5);
    for (const read of reads) expect(read === "getExample exampleId" || read.endsWith(" VISITOR_ID") || read === "getProject userId", read).toBe(true);
    // Every row it writes takes the space the policy gives the user for writing.
    expect(copy).toContain('const space = scope(userId, "write");');
    const inserts = [...copy.matchAll(/INSERT INTO (\w+)/g)].map((match) => match[1]);
    expect(inserts.sort()).toEqual([
      "geometries",
      "job_logs",
      "jobs",
      "meshes",
      "preparations",
      "projects",
      "report_options",
      "runs",
      "simulation_meshes",
      "simulations",
      "views",
    ]);
    expect(copy).not.toMatch(/INSERT INTO \w+ \([^)]*\)\s+SELECT (?!\?, job_logs)/);
  });

  it("reads as the visitor on every route, and calls only functions that read", () => {
    const text = SOURCES["../src/routes/visit.ts"] ?? "";
    expect(text).not.toBe("");
    // No route takes the signed-in user, so who passed the gate never changes what is read.
    expect(text).not.toMatch(/c\.var\.userId|c\.get\("userId"\)/);
    // Every call of the data-access layer reads as the visitor, but the catalogue's, which holds no record.
    const calls = [...text.matchAll(/\b(\w+)\(c\.env\.DB, ([\w.]+)/g)].map((match) => `${match[1]} ${match[2]}`);
    expect(calls.length).toBeGreaterThan(8);
    for (const found of calls) expect(found === "getExample id" || found.endsWith(" VISITOR_ID"), found).toBe(true);
    // And only functions that read.
    const imported = [...text.matchAll(/^import \{([^}]*)\} from "\.\.\/db\/\w+";$/gm)]
      .flatMap((match) => (match[1] ?? "").split(","))
      .map((name) => name.trim().replace(/^type /, ""))
      .filter((name) => name !== "");
    expect(imported.sort()).toEqual(
      [
        "GeometryFile",
        "ReportFormat",
        "Run",
        "RunFile",
        "Simulation",
        "VISITOR_ID",
        "geometryFileKey",
        "getExample",
        "getGeometry",
        "getMesh",
        "getProject",
        "getRun",
        "getSimulation",
        "latestReportJob",
        "listViews",
        "meshFileKey",
        "reportKey",
        "reportView",
        "runFileKey",
      ].sort(),
    );
  });
});

describe("the policy", () => {
  it("answers that the user is the owner of the record's space, for every user and every space there is", async () => {
    const users = (await env.DB.prepare("SELECT id FROM users").all<{ id: string }>()).results;
    const spaces = (await env.DB.prepare("SELECT id, kind, owner_id FROM spaces").all<{ id: string; kind: string; owner_id: string | null }>()).results;
    expect(users.length).toBeGreaterThanOrEqual(3);
    expect(spaces.map((space) => space.kind).sort()).toEqual([...users.slice(1).map(() => "personal"), "system"]);
    for (const user of users) {
      for (const space of spaces) {
        // The owner of a personal space; for the system space, which has none, its one account.
        const allowed = space.kind === "system" ? user.id === SYSTEM_ACCOUNT_ID : space.owner_id === user.id;
        for (const action of ["read", "write"] as const) {
          expect(can(user, action, { spaceId: space.id }), `${user.id} ${action} ${space.id}`).toBe(allowed);
        }
      }
      // The space a user acts in is one the policy lets them read and write, and it exists.
      expect(scope(user.id, "read")).toBe(actingSpace(user.id));
      expect(scope(user.id, "write")).toBe(actingSpace(user.id));
      expect(spaces.some((space) => space.id === actingSpace(user.id)), user.id).toBe(true);
    }
    // The visitor (M19.7a): no account, reads the system space and nothing else, writes nowhere.
    expect(users.some((user) => user.id === VISITOR_ID)).toBe(false);
    expect(can({ id: VISITOR_ID }, "read", { spaceId: SYSTEM_SPACE_ID })).toBe(true);
    for (const space of spaces) {
      expect(can({ id: VISITOR_ID }, "write", { spaceId: space.id }), space.id).toBe(false);
      if (space.kind !== "system") expect(can({ id: VISITOR_ID }, "read", { spaceId: space.id }), space.id).toBe(false);
    }
    expect(scope(VISITOR_ID, "read")).toBe(SYSTEM_SPACE_ID);
    expect(scope(VISITOR_ID, "write")).toBe(NO_SPACE);
    expect(can({ id: aliceId }, "write", { spaceId: SYSTEM_SPACE_ID })).toBe(false);
    expect(can({ id: aliceId }, "read", { spaceId: bobId })).toBe(false);
    expect(can({ id: aliceId }, "read", { spaceId: NO_SPACE })).toBe(false);
    expect(spaces.some((space) => space.id === NO_SPACE)).toBe(false);
  });

  it("is asked by every query of the data-access layer that names a space-owned table", () => {
    const report = readDataAccess();
    expect(report.files).toBeGreaterThan(20);
    // A query for a user asks the policy for its space, compares the space and never the owner.
    expect(report.asking.length).toBeGreaterThan(60);
    expect(report.problems).toEqual([]);
    // Every other query that names a space-owned table is the server's own work, listed with its reason.
    expect(report.notAsking.sort().join("\n")).toBe(Object.keys(SERVER_QUERIES).sort().join("\n"));
    // Outside the data-access layer only the usage ledger's module names such a table: it counts per account.
    expect(report.outside).toEqual(["../src/billing/ledger.ts"]);
  });

  it("is the only module that decides a space, and the data-access layer the only one that runs a statement", () => {
    for (const [path, text] of Object.entries(SOURCES)) {
      if (path.endsWith("/db/policy.ts")) continue;
      expect(text, path).not.toMatch(/function (can|adminCan|scope|actingSpace)\b/);
      // A table named by a variable would pass the reading above unseen; only the repair does it, over its fixed list,
      // and the nightly export (M24.8, ADR-280), which reads every table the schema names, whole, and writes none.
      if (!path.endsWith("/db/spaces.ts") && !path.endsWith("/db/backups.ts")) expect(text, path).not.toMatch(/\b(FROM|JOIN|INTO|UPDATE)\s+\$\{/);
    }
  });
});

const SOURCES = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/**
 * The queries of the data-access layer that name a space-owned table and do not ask the policy,
 * because no user acts in them, each with its reason. A query added to `apps/api/src/db/` that
 * names such a table must ask the policy (`scope`) or be added here, where the maintainer reads it.
 */
const SERVER_QUERIES: Record<string, string> = {
  "geometries.ts: cancelledImportStatements":
    "a cancelled import, by its job's id and in the job's space: written for a worker's answer, and for its owner by cancelImport, which asks the policy",
  "geometries.ts: recordImportOutcome": "the worker's answer for a job it holds: only that job's own geometry, in the job's space",
  "meshes.ts: recordMeshOutcome": "the worker's answer for a job it holds: only that job's own mesh, in the job's space",
  "runs.ts: recordRunOutcome": "the worker's answer for a job it holds: only that job's own run, in the job's space",
  "stats.ts: startTry": "the statistics of a job a worker holds, by the job's id",
  "stats.ts: modelSize": "the size of the mesh a held job solved on, and its run's estimate, in the job's space",
  "stats.ts: activeUsersToday": "the admin's Overview: how many users queued a job today, over every space, counted by who queued it",
  "stats.ts: listTries": "the admin dashboard's list of tries: ids, times and sizes of every space's jobs, never a record's content",
  "jobs.ts: jobForAdmin": "the admin dashboard's job controls act on any space's job (ADR-127): its work on a machine, never a record",
  "jobs.ts: jobLogIn": "a job's log within the space its caller names: a user's through the policy (readJobLog), any job's for the admin (readJobLogForAdmin)",
  "jobs.ts: queueCounts": "the queue's limits count per user, by who queued a job, and every user's waiting jobs as one number",
  "jobs.ts: queueLoad": "counts of waiting and active jobs over every space, nothing of any record",
  "jobs.ts: queueDemand": "counts of waiting jobs per lane over every space, for the machines",
  "jobs.ts: waitingJobs": "the jobs a worker may start, over every space: ids, types, lanes, times and a run's estimate only",
  "jobs.ts: workAhead": "the estimated seconds of the runs ahead in a lane, over every space, nothing else of any record",
  "jobs.ts: claimQueuedJob": "a worker's claim of one queued job, by its id",
  "jobs.ts: recordHeartbeat": "a worker's heartbeat for the job it holds",
  "jobs.ts: stopAtLimit": "a worker's report that the job it holds was ended at its time limit (M24.17), by the job's id and the worker's",
  "jobs.ts: getClaimedJob": "the job a worker holds, by the job's id and the worker's",
  "jobs.ts: completeJob": "a worker's completion of the job it holds",
  "jobs.ts: lostJobs": "the sweep for jobs whose worker is lost, over every space",
  "jobs.ts: failLostJob": "the sweep failing one lost job, by its id",
  "jobs.ts: requeueJob": "the sweep or the admin queuing one job again, by its id",
  "jobs.ts: queuedJobs": "the launcher's list of queued jobs over every space: ids, sizes and times only",
  "jobs.ts: failQueuedJob": "the launcher failing one queued job no machine can run, by its id",
  "jobs.ts: endAccountJobsStatements": "the daily sweep ending the jobs of an account whose deletion has begun (M24.4): only that account's jobs, by who queued them",
  "adminJobs.ts: listAdminJobs": "the admin dashboard's list of every space's jobs: ids, states and failures, never a record's content",
  "allowlist.ts: listUsers": "the admin dashboard's list of users with each one's job count and machine time",
  "costs.ts: usageBetween": "the admin dashboard's month: machine time by user and by job type",
  "trash.ts: purgeProject": "the storage sweep purging one expired project, within that project's space",
  "trash.ts: purgeTrash": "the storage sweep finding expired projects and empty folders over every space",
  "accounts.ts: purgeAccount": "the daily sweep finishing a deleted account's deletion (M24.4): that account's own space only, once its deletion has begun",
  "accounts.ts: spaceRowsStatements": "the daily sweep removing the rest of a deleted account's own space (M24.4), once its deletion has begun",
  "storage.ts: sweepStorage": "the storage sweep removing expired raw output over every space, by each run's own space",
  "storedFiles.ts: filesOfJobRecords": "where the records a held job reads hold their files, in the job's own space: never a record's content",
  "storedFiles.ts: namesUnder":
    "whether any record of any space still names a file before it is removed (M20.3e): the names only, which no user sees",
  "storedFiles.ts: ownerStays": "whether the record whose folder holds a file is still there, by the id the key holds, before the file is removed",
  "storedFiles.ts: removeRawOutput": "whether another run that keeps its raw output names the same files, before the sweep removes them",
  "shareLinks.ts: resolveShareLink": "a share link's token is the credential; the run it names is then read as the link's owner, through the policy",
  "health.ts: probeDatabase": "the health check reads no row's content",
  "preparations.ts: firstPreparationStatements":
    "a geometry's first preparation brought in step with its import result, within the space its caller names: the job's for an import's outcome, the policy's for a new simulation (createSimulation)",
  "preparations.ts: recordPrepareOutcome": "the worker's answer for a prepare job it holds: only that job's own geometry, in the job's space",
  "mappings.ts: reportStatements":
    "the worker's answer for a prepare job it holds: reports for the simulations of that job's own geometry, in the job's space",
  "mappings.ts: runPreparationFiles": "the preparation of a run its caller read already, through the policy or a share link, in that run's space",
  "preparations.ts: repairPreparations": "the scheduled tick giving simulations that earlier code made their geometry's first preparation, in their own space, over every space",
};

const OWNED = SPACE_OWNED_TABLES.join("|");
const NAMES_OWNED = new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE)\\s+(?:${OWNED})\\b`);

/** A file's top-level declarations by name: each from its own first line to the next declaration's. */
function declarations(text: string): Map<string, string> {
  const starts = [...text.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|const|interface|type|class)\s+(\w+)/gm)];
  const found = new Map<string, string>();
  for (const [i, match] of starts.entries()) {
    found.set(match[1] ?? "", text.slice(match.index, starts[i + 1]?.index ?? text.length));
  }
  return found;
}

/**
 * Reads `apps/api/src/db/`. A query is a top-level function that prepares a statement; its text
 * is its own and that of the SQL fragments of its file that it names (constants and helpers that
 * prepare nothing), as far as they reach. A query that names a space-owned table either asks the
 * policy, and then compares the space with a bound value (or writes it, where it only adds a record) and compares no owner, or is the
 * server's own.
 */
function readDataAccess() {
  const asking: string[] = [];
  const notAsking: string[] = [];
  const problems: string[] = [];
  const outside: string[] = [];
  let files = 0;
  for (const [path, text] of Object.entries(SOURCES)) {
    if (!path.startsWith("../src/db/")) {
      if (NAMES_OWNED.test(text)) outside.push(path);
      continue;
    }
    files += 1;
    const file = path.slice("../src/db/".length);
    const all = declarations(text);
    const fragments = new Map([...all].filter(([, body]) => !body.includes(".prepare(")));
    for (const [name, body] of all) {
      if (!body.includes(".prepare(")) continue;
      let whole = body;
      const taken = new Set<string>();
      for (let grew = true; grew; ) {
        grew = false;
        for (const [fragment, fragmentBody] of fragments) {
          if (!taken.has(fragment) && new RegExp(`\\b${fragment}\\b`).test(whole)) {
            taken.add(fragment);
            whole += fragmentBody;
            grew = true;
          }
        }
      }
      if (!NAMES_OWNED.test(whole)) continue;
      const key = `${file}: ${name}`;
      if (!/\bscope\(userId, "(read|write)"\)/.test(body)) {
        notAsking.push(key);
        continue;
      }
      asking.push(key);
      // It compares the space with the value it bound, or, where it only adds a record, writes it.
      const compares = /\bspace_id = \?/.test(whole);
      const writes = /\bINTO\s+\w+\s*\([^)]*\bspace_id\b/.test(whole);
      if (!compares && !writes) problems.push(`${key} asks the policy and neither compares nor writes a space`);
      if (/\bowner_id\s*(=|IN\b|IS\b)/.test(whole)) problems.push(`${key} compares an owner`);
      if (!/import \{[^}]*\bscope\b[^}]*\} from "\.\/policy";/.test(text)) problems.push(`${key} takes scope from elsewhere than db/policy.ts`);
    }
  }
  return { files, asking, notAsking, problems, outside: outside.sort() };
}

// ---------------------------------------------------------------------------------------------
// Files stored once (M20.3e, SPEC 17.6, ADR-210 reading 12, ADR-227). A record may name a file
// another record's folder holds; the file is still reached only through a record the policy lets
// the user read, never through its hash. What follows is added to the checks above.
// ---------------------------------------------------------------------------------------------

describe("files stored once", () => {
  const STORED_ONCE = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('stored once, isolation'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
  let alicesGeometry = "";
  let bobsGeometry = "";
  let hash = "";

  beforeAll(async () => {
    // The sweep above left alice's queue full; these uploads are not about the queue's limits.
    await env.DB.prepare("UPDATE settings SET value = 1000 WHERE name IN ('queue_waiting_per_user', 'queue_total_cap')").run();
    const project = async (cookie: string) => {
      const response = await call("POST", { path: "/api/projects", json: { name: "Stored once", folderId: null } }, cookie);
      expect(response.status).toBe(201);
      return ((await response.json()) as { project: { id: string } }).project.id;
    };
    const upload = async (cookie: string) => {
      const path = `/api/geometries?name=part.step&projectId=${await project(cookie)}`;
      const response = await call("POST", { path, bytes: new TextEncoder().encode(STORED_ONCE) }, cookie);
      expect(response.status, await response.clone().text()).toBe(201);
      const id = ((await response.json()) as { geometry: { id: string } }).geometry.id;
      // Its import finished, as its worker would have reported.
      await env.DB.batch([
        env.DB.prepare("UPDATE geometries SET status = 'ready' WHERE id = ?").bind(id),
        env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ?").bind(id),
      ]);
      return id;
    };
    alicesGeometry = await upload(alice);
    // Alice's import result, as her worker would have written it.
    await env.FILES.put(`owners/${aliceId}/geometries/${alicesGeometry}/topology.json`, JSON.stringify({ marker: ALICE_MARKER }));
    bobsGeometry = await upload(bob);
    await env.FILES.put(`owners/${bobId}/geometries/${bobsGeometry}/topology.json`, JSON.stringify({ marker: "bob's own import" }));
    const row = await env.DB.prepare("SELECT sha256, step_key, files_at FROM geometries WHERE id = ?").bind(bobsGeometry).first<{
      sha256: string;
      step_key: string | null;
      files_at: string | null;
    }>();
    hash = row?.sha256 ?? "";
    // Bob's record names alice's file: the case the checks below are about.
    expect(row?.step_key).toBe(`owners/${aliceId}/geometries/${alicesGeometry}/model.step`);
    expect(row?.files_at).toBeNull();
  });

  it("gives bob nothing of alice's through the hash, which no route takes as an id", async () => {
    for (const path of [`/api/geometries/${hash}`, `/api/geometries/${hash}/topology`, `/api/geometries/${hash}/display`]) {
      const byHash = await call("GET", { path }, bob);
      const nobodys = await call("GET", { path: path.replace(hash, crypto.randomUUID()) }, bob);
      expect(byHash.status, path).toBe(nobodys.status);
      expect(byHash.status, path).toBe(404);
      expectNoSecrets(path, await textOf(byHash));
    }
  });

  it("gives bob only what his own record holds: the STEP file is named, the import result is his own", async () => {
    // His geometry names her STEP file only; her import result is not his, and he is not given it.
    const own = await call("GET", { path: `/api/geometries/${bobsGeometry}/topology` }, bob);
    expect(own.status).toBe(200);
    const ownText = await textOf(own);
    expect(ownText).toContain("bob's own import");
    expectNoSecrets("bob's own topology", ownText);
    const hers = await call("GET", { path: `/api/geometries/${alicesGeometry}/topology` }, bob);
    expect(hers.status).toBe(404);
    expectNoSecrets("alice's topology", await textOf(hers));
    // She still reads her own.
    const read = await call("GET", { path: `/api/geometries/${alicesGeometry}/topology` }, alice);
    expect(read.status).toBe(200);
    expect(await textOf(read)).toContain(ALICE_MARKER);
  });

  it("is looked up by hash in one statement only, which writes a name and returns nothing to a route", () => {
    const lookups = Object.entries(SOURCES).filter(([, text]) => /\bsha256\s*(=|IN\b)\s*\?/.test(text));
    expect(lookups.map(([path]) => path.replace(/^.*\/src\//, ""))).toEqual(["db/storedFiles.ts"]);
    for (const [path, text] of Object.entries(SOURCES)) {
      if (!path.includes("/routes/")) continue;
      // Routes read a record's files through the functions that take the record, never its columns.
      expect(text, path).not.toMatch(/\b(step_key|files_at|thumbnail_key|HELD_STEP_SQL|NAMED_SQL|namesUnder|ownerStays)\b/);
      // No route takes a hash as a parameter.
      expect(text, path).not.toMatch(/["'`][^"'`]*\/:(sha256|hash)\b/);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// M24.2 (SPEC 18.1, ADR-308): the rest of SPEC 18.1's list that the API holds. What follows is
// added to the checks above, which stand unchanged.
// ---------------------------------------------------------------------------------------------

describe("ids outside the path", () => {
  // Every schema a route reads a request with, and every query string it reads an id from.
  const SCHEMAS = import.meta.glob("../../../packages/spec/schemas/*.schema.json", { query: "?raw", import: "default", eager: true });

  /**
   * Each id a route reads from a request's body or query string rather than its path, and where
   * the sweep sends another space's: in the request of a ROUTES entry, which `oneAtATime` sends
   * one record at a time, in PLACES, or not at all, with the reason. A new one fails the test
   * below until it is listed here.
   */
  const NAMED_OUTSIDE_THE_PATH: Record<string, string> = {
    "ApplyBondDetectionRequest.jobId": "ROUTES PUT /api/simulations/:id/bonds/detection",
    "CreateMeshRequest.meshId": "not a record's id: one of the named meshes of the simulation's own saved setup, looked up in that setup alone",
    "CreateSimulationRequest.geometryId": "ROUTES POST /api/simulations",
    "CreateSimulationRequest.preparationId": "ROUTES POST /api/simulations",
    "DuplicateRequest.folderId": "PLACES",
    "ExampleLoadRequest.runId": "the system account's alone (SYSTEM_CALLS above); a run outside the system space is refused to it (examples.test.ts)",
    "FolderChange.parentId": "PLACES",
    "FolderCreate.parentId": "PLACES",
    "MakeCurrentRequest.preparationId": "ROUTES PUT /api/geometries/:id/preparations/current",
    "PreparationMapping.fromPreparationId": "not from a request: the mapping file a prepare job of the report's own geometry wrote, read from the report's own folder",
    "ProjectChange.folderId": "PLACES",
    "ProjectCreate.folderId": "PLACES",
    "ReportOptions.views": "PLACES",
    "SimulationSpec.geometryId": "ROUTES PUT /api/simulations/:id/spec",
    "geometries.ts ?projectId": "PLACES",
    "simulations.ts ?geometryId": "PLACES",
    "simulations.ts ?projectId": "PLACES",
  };

  it("are each sent as another space's by the sweep, or listed with the reason none is", () => {
    const definitions = new Map<string, Record<string, unknown>>();
    for (const text of Object.values(SCHEMAS)) {
      const schema = JSON.parse(text) as { $defs?: Record<string, { properties?: Record<string, unknown> }> };
      for (const [name, definition] of Object.entries(schema.$defs ?? {})) definitions.set(name, definition.properties ?? {});
    }
    expect(definitions.size).toBeGreaterThan(100);
    const found = new Set<string>();
    for (const [path, text] of Object.entries(SOURCES)) {
      if (!path.startsWith("../src/routes/")) continue;
      for (const [, name = ""] of text.matchAll(/\bvalidate([A-Z]\w*)\b/g)) {
        const properties = definitions.get(name);
        if (properties === undefined) throw new Error(`${path}: validate${name} has no schema definition named ${name}`);
        // A record's id by its name, or a list of saved views.
        for (const property of Object.keys(properties)) if (/(Id|Ids)$/.test(property) || property === "views") found.add(`${name}.${property}`);
      }
      for (const [, name] of text.matchAll(/\bc\.req\.query\("(\w*Id)"\)/g)) found.add(`${path.slice("../src/routes/".length)} ?${name}`);
    }
    expect([...found].sort()).toEqual(Object.keys(NAMED_OUTSIDE_THE_PATH).sort());
    const mine = aliceIds();
    for (const [key, where] of Object.entries(NAMED_OUTSIDE_THE_PATH)) {
      if (where === "PLACES") expect(Object.keys(PLACES).some((place) => place === key || place.startsWith(`${key}:`)), key).toBe(true);
      if (where.startsWith("ROUTES ")) {
        const build = ROUTES[where.slice("ROUTES ".length)]?.owned;
        expect(build, key).toBeDefined();
        if (build !== undefined) expect(namedKeys(build, mine).length, key).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe("a worker", () => {
  // The worker token is the API's one lock for every host (SPEC 17.9's container review, M24.1,
  // is about what a job's container can reach beside it). Behind it, a worker reaches a job's
  // files, state and log only while it holds that job.
  const WORKER = { Authorization: "Bearer test-worker-token" };
  const STATS = { host: "solver-1", lane: "solve", image: "clearfea-worker:test", exitCode: 0, outOfMemory: false, runMs: 1000, samples: 0 };
  const requests = (jobId: string): Record<string, Request> => ({
    "GET /internal/jobs/:id/files/:name": { path: `/internal/jobs/${jobId}/files/mesh.bin?worker=w-bob` },
    "PUT /internal/jobs/:id/files/:name": { path: `/internal/jobs/${jobId}/files/results.frd?worker=w-bob`, bytes: new TextEncoder().encode("not hers") },
    "POST /internal/jobs/:id/heartbeat": { path: `/internal/jobs/${jobId}/heartbeat`, json: { workerId: "w-bob", stage: "solving", log: "not hers" } },
    "POST /internal/jobs/:id/complete": {
      path: `/internal/jobs/${jobId}/complete`,
      json: { workerId: "w-bob", status: "succeeded", metering: { billableMs: 1000 } },
    },
    "POST /internal/jobs/:id/stats": { path: `/internal/jobs/${jobId}/stats`, json: { workerId: "w-bob", ...STATS } },
  });

  it("that holds one job reaches no other job, by any route that names a job, and changes nothing of it", async () => {
    // Bob's solving job, held by w-bob; a job of alice's, held by w-alice.
    const held = `UPDATE jobs SET status = 'running', claimed_by = ?, claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                         heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`;
    const hers = await createJob(env.DB, aliceId, "noop");
    await env.DB.batch([env.DB.prepare(held).bind("w-bob", bobs.jobIds[3]), env.DB.prepare(held).bind("w-alice", hers.id)]);
    const before = await aliceSnapshot();
    const stats = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM job_stats WHERE worker_id = 'w-bob'").first<{ n: number }>())?.n;
    const statsBefore = await stats();
    // Every worker route that names a job is in the list.
    const naming = routesIn("worker")
      .map(([key]) => key)
      .filter((key) => key.includes("/jobs/:id/"));
    expect(Object.keys(requests("x")).sort()).toEqual(naming.sort());
    // Its own job's file it reaches: the refusals below are about the job, not the worker.
    const own = await call("GET", { path: `/internal/jobs/${bobs.jobIds[3]}/files/mesh.bin?worker=w-bob` }, undefined, WORKER);
    expect([own.status, await textOf(own)]).toEqual([200, "bob-own mesh"]);
    for (const jobId of [hers.id, ...mine.jobIds, extra.reportJobId, extra.noopJobId]) {
      const madeUp = crypto.randomUUID();
      const theirs = requests(jobId);
      const nobodys = requests(madeUp);
      for (const [key, request] of Object.entries(theirs)) {
        const method = key.split(" ")[0] ?? "";
        const answer = await call(method, request, undefined, WORKER);
        const unknown = await call(method, nobodys[key] as Request, undefined, WORKER);
        const text = (await textOf(answer)).replaceAll(jobId, madeUp);
        expect(answer.status, `${key} ${jobId}: ${text}`).toBe(unknown.status);
        expect(answer.status, `${key} ${jobId}: ${text}`).toBeGreaterThanOrEqual(400);
        expect(text, key).toBe(await textOf(unknown));
        expectNoSecrets(key, text);
      }
    }
    expect(await aliceSnapshot()).toBe(before);
    expect(await stats()).toBe(statsBefore);
  });
});

/** Sends a request to an app built here, as the Worker's main module would be sent it. */
async function callApp(built: ReturnType<typeof buildApp>, method: string, request: Request, cookie: string): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (request.json !== undefined) headers["Content-Type"] = "application/json";
  if (request.bytes !== undefined) headers["Content-Type"] = request.type ?? "application/octet-stream";
  const ctx = createExecutionContext();
  const body = request.json !== undefined ? JSON.stringify(request.json) : request.bytes;
  const response = await built.fetch(new Request(`http://localhost${request.path}`, { method, headers, body }), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

/** The open defaults, but for one account whose standing is the one given (SPEC 17.14 `Entitlements.standing`). */
function withStanding(userId: string, standing: Standing): Extensions {
  return {
    ...openDefaults,
    entitlements: {
      ...openDefaults.entitlements,
      standing: async (_env, asked) => (asked === userId ? { standing } : { standing: "active" }),
    },
  };
}

describe("an account held to reading", () => {
  // SPEC 18.1: an account whose standing is waiting or suspended can read its own data and cannot
  // queue work; a refused job counts no solver time. And an account set to be deleted is held the
  // same way (SPEC 14.5, M24.4). Bob is held each way in turn, over every route: each read of his
  // own answers as it does for him active; every other request but those of his account itself
  // (`/api/profile`) is refused in the words he is given, and leaves his space, his jobs and his
  // solver time as they were; his account's own requests are not refused for it.
  let own: Ids;
  let active: Map<string, number>;

  /** Every request of bob's own, by route: his records' routes, his account's, and the copy of an example. */
  const requests = (): Array<[string, Request]> => [
    ...routesIn("owned").map(([key, route]): [string, Request] => [key, (route.owned as (ids: Ids) => Request)(own)]),
    ...routesIn("account").map(([key]): [string, Request] => [key, ACCOUNT_CALLS[key] as Request]),
    ...routesIn("copy").map(([key, route]): [string, Request] => [key, (route.copy as (id: string) => Request)(EXAMPLE_ID)]),
  ];
  const isRead = (key: string) => key.startsWith("GET ");
  const ofTheAccount = (key: string) => key.split(" ")[1]?.startsWith("/api/profile") ?? false;

  const holdings = async () => {
    const jobs = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE owner_id = ?").bind(bobId).first<{ n: number }>();
    const ledger = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(seconds), 0) AS s FROM ledger_entries WHERE owner_id = ?")
      .bind(bobId)
      .first<{ n: number; s: number }>();
    const usage = await textOf(await call("GET", { path: "/api/usage" }, bob));
    return JSON.stringify({ space: await spaceSnapshot(bobId), jobs, ledger, usage });
  };

  beforeAll(async () => {
    await roomInTheQueue();
    own = await ownIds(bobId);
    // What each of his reads answers while he is active.
    active = new Map();
    for (const [key, request] of requests().filter(([k]) => isRead(k))) active.set(key, (await call("GET", request, bob)).status);
  });

  /** Sends every request of bob's through `send` and holds the answers to the rule above. */
  async function heldEverywhere(send: (method: string, request: Request) => Promise<Response>, words: string): Promise<void> {
    for (const [key, request] of requests().filter(([k]) => isRead(k))) {
      const response = await send("GET", request);
      const text = await textOf(response);
      expect(response.status, `${key}: ${text}`).toBe(active.get(key));
      expect(text.includes(words), key).toBe(false);
    }
    const before = await holdings();
    const refused = requests().filter(([k]) => !isRead(k) && !ofTheAccount(k));
    expect(refused.length).toBeGreaterThan(40);
    for (const [key, request] of refused) {
      const response = await send(key.split(" ")[0] ?? "", request);
      expect([response.status, await response.json()], key).toEqual([403, { error: words }]);
    }
    expect(await holdings()).toBe(before);
    // His account's own requests, in ACCOUNT_CALLS's order (a deletion asked for, then taken back).
    for (const [key, request] of requests().filter(([k]) => !isRead(k) && ofTheAccount(k))) {
      const response = await send(key.split(" ")[0] ?? "", request);
      const text = await textOf(response);
      expect(response.status, `${key}: ${text}`).toBeLessThan(400);
    }
  }

  for (const standing of ["waiting", "suspended"] as const) {
    it(`reads his own on every route and is refused every other request while his standing is ${standing}, queuing nothing`, async () => {
      const built = buildApp(withStanding(bobId, standing));
      await heldEverywhere((method, request) => callApp(built, method, request, bob), STANDING_MESSAGE[standing]);
    }, SWEEP_TIMEOUT_MS);
  }

  it("reads his own on every route and is refused every other request while his account is set to be deleted, queuing nothing", async () => {
    const asked = await call("POST", { path: "/api/profile/deletion", json: { confirm: "bob@clearfea.test" } }, bob);
    expect(asked.status, await textOf(asked.clone())).toBeLessThan(400);
    const row = await env.DB.prepare("SELECT deletion_requested_at AS at, deletion_requested_by AS by FROM users WHERE id = ?")
      .bind(bobId)
      .first<{ at: string | null; by: string | null }>();
    const deletion = pendingDeletion(row?.at ?? null, row?.by ?? null);
    if (deletion === null) throw new Error("Bob's deletion was not asked for.");
    // The last of his account's requests takes the deletion back.
    await heldEverywhere((method, request) => call(method, request, bob), deletionHeldMessage(deletion));
    expect(await env.DB.prepare("SELECT deletion_requested_at AS at FROM users WHERE id = ?").bind(bobId).first()).toEqual({ at: null });
  }, SWEEP_TIMEOUT_MS);

  it("is no hold on another account: alice, active, changes her own as before", async () => {
    const built = buildApp(withStanding(bobId, "suspended"));
    const renamed = await callApp(built, "PATCH", { path: `/api/projects/${extra.projectId}`, json: { name: "Still hers" } }, alice);
    expect(renamed.status, await textOf(renamed.clone())).toBe(200);
  });
});
