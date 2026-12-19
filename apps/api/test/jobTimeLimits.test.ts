// SPDX-License-Identifier: AGPL-3.0-or-later
// A time limit on every job (M24.17, SPEC 17.9 item 2, 18.3; ADR-345): the four settings and their
// ranges; an import, a preparation, a mesh and a report given their type's limit when claimed, a
// solve keeping its own and a no-op job none; the claim's answer carrying the limit only to a
// caller that asks; the heartbeat's answer at the limit; a job stopped there recorded as its
// owner's, in words that name the limit and what to try, never tried again, a mesh's time counted
// and an import's not; a job the compute manager ended at its limit with no heartbeat answered;
// and migration 0066 with its undo script.
import {
  type ClaimResponse,
  type SimulationSpec,
  type Topology,
  validateClaimResponse,
  validateGeometryResponse,
  validateSettingsResponse,
  validateSimulationResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listLedger } from "../src/billing/ledger";
import { type Job, claimQueuedJob, createJob, getJob } from "../src/db/jobs";
import { userProject } from "../src/db/projects";
import { JOB_LIMIT_MAX_SECONDS, JOB_LIMIT_SETTINGS, SETTINGS } from "../src/db/settings";
import { repairSpaces } from "../src/db/spaces";
import type { Env } from "../src/env";
import { app } from "../src/index";
import { MAX_ATTEMPTS, TIME_LIMIT, atLimit, retries } from "../src/jobs/outcome";

const TOKEN = "test-worker-token";
const BINDINGS: Env = { ...env, ADMIN_EMAIL: "alice@clearfea.test" };
const STEP = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
const SEEDED = { import_max_seconds: 780, prepare_max_seconds: 780, mesh_max_seconds: 1080, report_max_seconds: 600 };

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
  const body = options.json !== undefined ? JSON.stringify(options.json) : options.raw;
  // The admin's routes are asked of an app whose bindings name alice the first admin.
  if (path.startsWith("/api/admin/")) return Promise.resolve(app.request(`http://localhost${path}`, { method, headers, body }, BINDINGS));
  return exports.default.fetch(`http://localhost${path}`, { method, headers, body });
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

let alice = "";
let aliceId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  const response = await call("POST", "/api/session", { json: { login: "alice", password: "alice-local" } });
  expect(response.status).toBe(200);
  alice = (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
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
    env.DB.prepare("DELETE FROM events"),
    env.DB.prepare("DELETE FROM jobs"),
    ...Object.entries(SEEDED).map(([name, value]) => env.DB.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name)),
  ]);
});

type Claimed = ClaimResponse["job"];

async function claim(type: Job["type"], extra: Record<string, unknown> = {}): Promise<Claimed> {
  const response = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: [type], ...extra }, token: TOKEN });
  expect(response.status, await response.clone().text()).toBe(200);
  const body = validateClaimResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

async function beat(jobId: string): Promise<unknown> {
  const response = await call("POST", `/internal/jobs/${jobId}/heartbeat`, { json: { workerId: "w1", stage: "working" }, token: TOKEN });
  expect(response.status).toBe(200);
  return response.json();
}

function complete(jobId: string, body: Record<string, unknown>, billableMs = 2500): Promise<Response> {
  return call("POST", `/internal/jobs/${jobId}/complete`, { json: { workerId: "w1", metering: { billableMs }, ...body }, token: TOKEN });
}

/** As if the worker had taken the job the given number of seconds ago. */
async function claimedAgo(jobId: string, seconds: number): Promise<void> {
  await env.DB.prepare(`UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${seconds} seconds') WHERE id = ?`)
    .bind(jobId)
    .run();
}

async function setting(name: string, value: number): Promise<void> {
  await env.DB.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
}

async function row(jobId: string): Promise<Job> {
  const job = await getJob(env.DB, aliceId, jobId);
  if (job === null) throw new Error("The job is gone.");
  return job;
}

/** Alice's uploaded STEP file, with its import queued. */
async function uploaded(): Promise<string> {
  const response = await call("POST", "/api/geometries?name=bracket.step", { raw: STEP, cookie: alice });
  expect(response.status).toBe(201);
  const body = validateGeometryResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.geometry.id;
}

/** Alice's simulation on a ready geometry, with its mesh queued. */
async function meshQueued(): Promise<string> {
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const geometryId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'bracket.step', 100, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
  )
    .bind(geometryId, aliceId, made.id)
    .run();
  await repairSpaces(env.DB);
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/model.step`, "ISO-10303-21;");
  const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
  const created = await call("POST", "/api/simulations", { json: { geometryId, name: "Static structural", spec }, cookie: alice });
  expect(created.status).toBe(201);
  const body = validateSimulationResponse(await created.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  const id = body.value.simulation.id;
  expect((await call("POST", `/api/simulations/${id}/mesh`, { cookie: alice })).status).toBe(201);
  return id;
}

describe("the settings (M24.17)", () => {
  it("are seeded at their values and listed on the Settings tab, each from 1 s to 12 hours", async () => {
    const { results } = await env.DB.prepare("SELECT name, value FROM settings WHERE name LIKE '%\\_max\\_seconds' ESCAPE '\\' ORDER BY name").all();
    expect(Object.fromEntries(results.map((r) => [r.name, r.value]))).toEqual(SEEDED);
    expect(Object.values(JOB_LIMIT_SETTINGS).sort()).toEqual(Object.keys(SEEDED).sort());
    expect(JOB_LIMIT_MAX_SECONDS).toBe(12 * 60 * 60);
    const answer = validateSettingsResponse(await (await call("GET", "/api/admin/settings", { cookie: alice })).json());
    if (!answer.ok) throw new Error(answer.errors.join("; "));
    for (const [name, value] of Object.entries(SEEDED)) {
      expect(answer.value.settings.find((s) => s.name === name), name).toMatchObject({ value, min: 1, max: 43_200, unit: "s", scale: 1, group: "queue" });
    }
    expect(SETTINGS.filter((s) => s.name in SEEDED).map((s) => s.label)).toEqual([
      "Time limit of an import",
      "Time limit of a preparation",
      "Time limit of a mesh",
      "Time limit of a report",
    ]);
  });

  it("change within the range only, and the change is recorded", async () => {
    const put = (name: string, value: unknown) => call("PUT", `/api/admin/settings/${name}`, { cookie: alice, json: { value } });
    for (const name of Object.keys(SEEDED)) {
      for (const refused of [0, 43_201, 1.5, -5]) expect((await put(name, refused)).status, `${name} ${refused}`).toBe(400);
      expect((await put(name, 1)).status).toBe(200);
      expect((await put(name, 43_200)).status).toBe(200);
    }
    const { results } = await env.DB.prepare("SELECT message FROM events WHERE kind = 'admin_action' ORDER BY id LIMIT 1").all();
    expect(results).toEqual([{ message: 'Changed "Time limit of an import" from 780 s to 1 s.' }]);
  });
});

describe("a claimed job's limit", () => {
  it("is its type's setting for an import, a preparation, a mesh and a report, read at the claim", async () => {
    await setting("prepare_max_seconds", 45);
    const running = await env.DB.prepare("SELECT value FROM settings WHERE name = 'queue_running_per_user'").first<{ value: number }>();
    await setting("queue_running_per_user", 4);
    for (const [type, seconds] of [
      ["import", 780],
      ["prepare", 45],
      ["mesh", 1080],
      ["report", 600],
    ] as const) {
      const queued = await createJob(env.DB, aliceId, type);
      expect(queued.stopAfterSeconds, type).toBeNull();
      expect((await claimQueuedJob(env.DB, "w1", queued.id))?.stopAfterSeconds, type).toBe(seconds);
    }
    await setting("queue_running_per_user", running?.value ?? 1);
  });

  it("is 1 s where the row was set to 0 with SQL, which the Settings tab refuses: the claim still answers", async () => {
    await setting("import_max_seconds", 0);
    await uploaded();
    expect((await claim("import", { limits: true })).stopAfterSeconds).toBe(1);
  });

  it("leaves a solve the stop limit its run was given, and a no-op job without one", async () => {
    const solve = await createJob(env.DB, aliceId, "solve");
    await env.DB.prepare("UPDATE jobs SET stop_after_seconds = 30 WHERE id = ?").bind(solve.id).run();
    expect((await claimQueuedJob(env.DB, "w1", solve.id))?.stopAfterSeconds).toBe(30);
    const noop = await createJob(env.DB, aliceId, "noop");
    expect((await claimQueuedJob(env.DB, "w1", noop.id))?.stopAfterSeconds).toBeNull();
  });

  it("is in the claim's answer only for a caller that asks for it", async () => {
    await uploaded();
    const plain = await claim("import");
    expect(plain).not.toHaveProperty("stopAfterSeconds");
    expect((await row(plain.id)).stopAfterSeconds).toBe(780);
    await uploaded();
    expect((await claim("import", { limits: true })).stopAfterSeconds).toBe(780);
    await createJob(env.DB, aliceId, "noop");
    expect(await claim("noop", { limits: true })).not.toHaveProperty("stopAfterSeconds");
    const refused = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["import"], limits: false }, token: TOKEN });
    expect(refused.status).toBe(400);
  });
});

describe("an import at its limit", () => {
  const WORDS =
    "The import reached this site's time limit for an import (30 s) and was stopped, so the file was not imported. " +
    "Upload a smaller file, or one part instead of the whole assembly.";

  it("is asked to stop by the heartbeat's answer, fails as the file's and is not tried again", async () => {
    await setting("import_max_seconds", 30);
    const geometryId = await uploaded();
    const job = await claim("import");
    await claimedAgo(job.id, 25);
    expect(await beat(job.id)).toEqual({ action: "continue" });
    await claimedAgo(job.id, 31);
    expect(await beat(job.id)).toEqual({ action: "stop" });
    expect((await complete(job.id, { status: "stopped" }, 31_400)).status).toBe(200);
    expect(await row(job.id)).toMatchObject({
      status: "failed",
      attempt: 1,
      failureCategory: "user_fault",
      failureCause: TIME_LIMIT,
      failureMessage: WORDS,
    });
    const geometry = validateGeometryResponse(await (await call("GET", `/api/geometries/${geometryId}`, { cookie: alice })).json());
    if (!geometry.ok) throw new Error(geometry.errors.join(" "));
    expect(geometry.value.geometry).toMatchObject({ status: "failed", problem: WORDS });
    // Nothing is queued again, and an import's time is not solver time.
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued'").first()).toEqual({ n: 0 });
    expect(await listLedger(env.DB, aliceId)).toEqual([]);
  });

  it("is taken as stopped at the limit when the compute manager ended it and no heartbeat was answered", async () => {
    await setting("import_max_seconds", 30);
    await uploaded();
    const job = await claim("import");
    // Before the limit nobody asked it to stop, and the report is refused as it always was.
    const early = await complete(job.id, { status: "stopped" });
    expect(early.status).toBe(409);
    expect((await row(job.id)).status).toBe("claimed");
    await claimedAgo(job.id, 95);
    expect((await complete(job.id, { status: "stopped" })).status).toBe(200);
    expect(await row(job.id)).toMatchObject({ status: "failed", failureCategory: "user_fault", failureCause: TIME_LIMIT, failureMessage: WORDS });
  });

  it("takes the compute manager's own word for it, and only at the limit", async () => {
    await setting("import_max_seconds", 30);
    await uploaded();
    const said = { status: "failed", failureCategory: "user_fault", failureCause: TIME_LIMIT, failureMessage: "The job was ended at its time limit." };
    const job = await claim("import");
    await claimedAgo(job.id, 95);
    expect((await complete(job.id, said)).status).toBe(200);
    expect(await row(job.id)).toMatchObject({ status: "failed", failureCause: TIME_LIMIT, failureMessage: WORDS });
    // The same words from a job that was never at its limit are its own, recorded as given.
    await uploaded();
    const other = await claim("import");
    expect((await complete(other.id, said)).status).toBe(200);
    expect(await row(other.id)).toMatchObject({ status: "failed", failureCause: TIME_LIMIT, failureMessage: said.failureMessage });
  });

  it("stays cancelled when it was cancelled before its limit", async () => {
    await setting("import_max_seconds", 30);
    await uploaded();
    const job = await claim("import");
    await env.DB.prepare("UPDATE jobs SET stop_requested = 'cancelled' WHERE id = ?").bind(job.id).run();
    await claimedAgo(job.id, 95);
    expect(await beat(job.id)).toEqual({ action: "cancel" });
    expect((await complete(job.id, { status: "stopped" })).status).toBe(200);
    const ended = await env.DB.prepare("SELECT status, failure_cause FROM jobs WHERE id = ?").bind(job.id).first();
    expect(ended).toEqual({ status: "cancelled", failure_cause: null });
  });
});

describe("a mesh at its limit", () => {
  it("fails as the setup's, with its time counted as a stopped job's is", async () => {
    await setting("mesh_max_seconds", 150);
    await meshQueued();
    const job = await claim("mesh", { limits: true });
    expect(job.stopAfterSeconds).toBe(150);
    await claimedAgo(job.id, 151);
    expect(await beat(job.id)).toEqual({ action: "stop" });
    expect((await complete(job.id, { status: "stopped" }, 152_300)).status).toBe(200);
    const words =
      "Meshing reached this site's time limit for a mesh (2 min 30 s) and was stopped, so no mesh was made. " +
      "The time it used counts as solver time used. " +
      "Generate it again with a coarser size, or mesh one part instead of the whole assembly.";
    expect(await row(job.id)).toMatchObject({ status: "failed", attempt: 1, failureCategory: "user_fault", failureCause: TIME_LIMIT, failureMessage: words });
    expect(await env.DB.prepare("SELECT status, problem FROM meshes WHERE job_id = ?").bind(job.id).first()).toEqual({ status: "failed", problem: words });
    const uses = (await listLedger(env.DB, aliceId)).filter((e) => e.kind === "use");
    expect(uses.map((e) => [e.reason, e.seconds])).toEqual([["mesh", 153]]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued'").first()).toEqual({ n: 0 });
  });
});

describe("the outcome of a job at its limit", () => {
  const held = (type: Job["type"], stopAfterSeconds: number | null, stopRequested: Job["stopRequested"] = "stopped_at_limit") =>
    ({ type, stopAfterSeconds, stopRequested, attempt: 1 }) as Job;

  it("names the limit and what to try, for each kind of job", () => {
    const words = (type: Job["type"], seconds: number) => {
      const outcome = atLimit(held(type, seconds), { status: "stopped_at_limit" });
      if (outcome.status !== "failed") throw new Error(`${type} did not fail.`);
      expect(outcome).toMatchObject({ failureCategory: "user_fault", failureCause: TIME_LIMIT });
      expect(retries(held(type, seconds), outcome)).toBe(false);
      return outcome.failureMessage;
    };
    expect(words("prepare", 780)).toBe(
      "Preparing reached this site's time limit for a preparation (13 min 0 s) and was stopped, so nothing was made from the recipe. " +
        "Apply fewer steps at a time, or prepare one part instead of the whole assembly.",
    );
    expect(words("report", 600)).toBe(
      "The report reached this site's time limit for a report (10 min 0 s) and was stopped, so no report was made. " +
        "Make it again with fewer figures; if it is stopped again, report it.",
    );
    for (const type of ["import", "prepare", "mesh", "report"] as const) {
      expect(words(type, 60)).not.toMatch(/server|operator|administrator/i);
    }
  });

  it("leaves a solve stopped at its limit, and every other outcome as it was", () => {
    expect(atLimit(held("solve", 30), { status: "stopped_at_limit" })).toEqual({ status: "stopped_at_limit" });
    expect(atLimit(held("noop", null), { status: "stopped_at_limit" })).toEqual({ status: "stopped_at_limit" });
    expect(atLimit(held("import", 30, "cancelled"), { status: "cancelled" })).toEqual({ status: "cancelled" });
    const lost = { status: "failed", failureCategory: "platform_fault", failureCause: "container_exited", failureMessage: "x" } as const;
    expect(atLimit(held("import", 30), lost)).toEqual(lost);
    expect(MAX_ATTEMPTS).toBeGreaterThan(1);
  });
});

// Migration 0066 on a database with settings an admin has changed.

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

describe("migration 0066, the time limits (ADR-345)", () => {
  const db = () => env.MIGRATION_DB;
  const at = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0066_"));
  const settings = async () => (await db().prepare("SELECT name, value FROM settings ORDER BY rowid").all()).results;
  const schema = async () => (await db().prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY type, name").all()).results;

  it("adds the four rows and nothing else, is taken out by its undo script, and applies again", async () => {
    expect(at).toBeGreaterThan(0);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, at));
    await db().prepare("UPDATE settings SET value = 14 WHERE name = 'trash_retention_days'").run();
    const before = await settings();
    const schemaBefore = await schema();
    console.log("Rows of settings before migration 0066:", before.length);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, at + 1));
    const added = Object.entries(SEEDED).map(([name, value]) => ({ name, value }));
    expect(await settings()).toEqual([...before, ...added]);
    expect(await schema()).toEqual(schemaBefore);
    for (const statement of script("0066-job-time-limits-undo.sql")) await db().prepare(statement).run();
    expect(await settings()).toEqual(before);
    expect((await db().prepare("SELECT name FROM d1_migrations WHERE name LIKE '0066%'").all()).results).toEqual([]);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, at + 1));
    expect(await settings()).toEqual([...before, ...added]);
  });
});
