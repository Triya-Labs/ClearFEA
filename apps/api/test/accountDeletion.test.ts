// SPDX-License-Identifier: AGPL-3.0-or-later
// Account deletion with its 30-day grace period (M24.4, SPEC 14.5, ADR-278). The exit test's
// deletion half: an account is set to be deleted only when the user types the address they sign in
// with again; for 30 days it is held to reading, its share links answer nobody, and the user may
// cancel; then the daily sweep deletes it, and of the account stays only a nameless row with its
// jobs and ledger entries. A file another user's record names stays for that record. On a database
// filled as the workbench leaves one (spacesSeed.ts), nothing of the account's space is left but
// its jobs, and nothing of anyone else's changes. And the migration's undo script.
import { type UserProfile, validateGeometryResponse, validateProfileResponse, validateProjectResponse } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { DELETED_ADDRESS, DELETED_NAME, DELETION_GRACE_DAYS, purgeDeletedAccounts } from "../src/db/accounts";
import { repairPreparations } from "../src/db/preparations";
import { SPACE_OWNED_TABLES } from "../src/db/spaces";
import type { Env } from "../src/env";
import { app } from "../src/index";
import { VERIFICATION_USER_ID } from "../src/session/verification";
import { seedUsers } from "./spacesSeed";

const DAY_MS = 86_400_000;

function call(method: string, path: string, cookie: string, body?: unknown, raw?: string | Uint8Array): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

async function signIn(login: string, password: string): Promise<Response> {
  return call("POST", "/api/session", "", { login, password });
}

async function cookieOf(login: string, password: string): Promise<string> {
  const response = await signIn(login, password);
  expect(response.status, await response.clone().text()).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function profileFrom(response: Response, status = 200): Promise<UserProfile> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  const checked = validateProfileResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.profile;
}

async function errorOf(response: Response, status: number): Promise<string> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return (JSON.parse(text) as { error: string }).error;
}

/** A local test user of the test's own, who signs in with bob's password. */
async function newUser(login: string, email: string | null): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id, login, name, email, password_hash) SELECT ?, ?, ?, ?, password_hash FROM users WHERE login = 'bob'",
  )
    .bind(id, login, `User ${login}`, email)
    .run();
  return { id, cookie: await cookieOf(login, "bob-local") };
}

async function newProject(cookie: string, name: string): Promise<string> {
  const response = await call("POST", "/api/projects", cookie, { name, folderId: null });
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateProjectResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.project.id;
}

/** A STEP file of the test's own, whose content (and so its hash) is given by the marker. */
function step(marker: string): string {
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${marker}'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** Uploads a STEP file into the project; its import job stays queued unless `imported`. */
async function upload(cookie: string, projectId: string, content: string, imported = true): Promise<string> {
  const response = await call("POST", `/api/geometries?name=part.step&projectId=${projectId}`, cookie, undefined, content);
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateGeometryResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  if (imported) await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ?").bind(body.value.geometry.id).run();
  return body.value.geometry.id;
}

const RUN_FILES = ["surface.bin", "fields.bin", "nodes.bin", "deck.inp", "solver.log"];

/**
 * A simulation on the geometry with a run in the given state, its mesh and its job, written in the
 * user's own space, with the run's and the mesh's files stored.
 */
async function runOf(userId: string, projectId: string, geometryId: string, status: "succeeded" | "solving"): Promise<{ runId: string; jobId: string }> {
  const [simulationId, meshId, runId, jobId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const spec = JSON.stringify({ ...fixture, geometryId });
  const done = status === "succeeded";
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
       VALUES (?, ?, ?, ?, ?, 'Static 1', 'linear_static', 1, ?)`,
    ).bind(simulationId, userId, userId, geometryId, projectId, spec),
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status, node_count, element_count)
       VALUES (?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40)`,
    ).bind(meshId, userId, userId, geometryId),
    env.DB.prepare("INSERT INTO jobs (id, owner_id, space_id, type, target_id, status) VALUES (?, ?, ?, 'solve', ?, ?)").bind(
      jobId,
      userId,
      userId,
      runId,
      done ? "succeeded" : "running",
    ),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      runId,
      userId,
      userId,
      simulationId,
      meshId,
      spec,
      status,
      jobId,
      done ? JSON.stringify(RUN_FILES) : null,
      done ? JSON.stringify({ nodes: 100, software: { calculix: "2.21" } }) : null,
    ),
    env.DB.prepare("INSERT INTO job_logs (job_id, seq, text) VALUES (?, 0, 'CalculiX started.\n')").bind(jobId),
  ]);
  if (done) for (const name of RUN_FILES) await env.FILES.put(`owners/${userId}/runs/${runId}/${name}`, `${name} of ${runId}`);
  await env.FILES.put(`owners/${userId}/meshes/${meshId}/mesh.bin`, `mesh of ${meshId}`);
  return { runId, jobId };
}

/** A PNG header that is enough for the image check. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

async function keysUnder(prefix: string): Promise<string[]> {
  return (await env.FILES.list({ prefix })).objects.map((o) => o.key).sort();
}

let bob = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  bob = await cookieOf("bob", "bob-local");
});

describe("asking for an account's deletion", () => {
  it("needs the address the account signs in with, typed again, and keeps the first time asked", async () => {
    const carol = await newUser("carol", "Carol.Person@Example.test");
    expect(await errorOf(await call("POST", "/api/profile/deletion", carol.cookie, { confirm: "carol" }), 400)).toBe(
      "To delete your account, type Carol.Person@Example.test, the address you sign in with, exactly as shown. Nothing was changed.",
    );
    expect((await call("POST", "/api/profile/deletion", carol.cookie, {})).status).toBe(400);
    expect((await profileFrom(await call("GET", "/api/profile", carol.cookie))).deletion).toBeUndefined();

    const asked = await profileFrom(await call("POST", "/api/profile/deletion", carol.cookie, { confirm: "  carol.person@example.TEST " }));
    const deletion = asked.deletion;
    if (deletion === undefined) throw new Error("no deletion");
    expect(Date.now() - Date.parse(deletion.requestedAt)).toBeLessThan(60_000);
    expect(Date.parse(deletion.deleteAfter) - Date.parse(deletion.requestedAt)).toBe(DELETION_GRACE_DAYS * DAY_MS);
    // Asking again changes nothing; the profile shows it from now on; nobody else's account is touched.
    expect((await profileFrom(await call("POST", "/api/profile/deletion", carol.cookie, { confirm: "Carol.Person@Example.test" }))).deletion).toEqual(deletion);
    expect((await profileFrom(await call("GET", "/api/profile", carol.cookie))).deletion).toEqual(deletion);
    expect((await profileFrom(await call("GET", "/api/profile", bob))).deletion).toBeUndefined();

    // A local test user without an address types the login.
    const dave = await newUser("dave", null);
    expect(await errorOf(await call("POST", "/api/profile/deletion", dave.cookie, { confirm: "dave@example.test" }), 400)).toMatch(
      /^To delete your account, type dave, the login you sign in with/,
    );
    expect((await profileFrom(await call("POST", "/api/profile/deletion", dave.cookie, { confirm: "dave" }))).deletion).toBeDefined();
    // Both take it back.
    for (const cookie of [carol.cookie, dave.cookie]) expect((await profileFrom(await call("DELETE", "/api/profile/deletion", cookie))).deletion).toBeUndefined();
  });

  it("holds the account to reading, its share links answering nobody, until it is cancelled", async () => {
    const erin = await newUser("erin", "erin@example.test");
    const projectId = await newProject(erin.cookie, "Bracket");
    const geometryId = await upload(erin.cookie, projectId, step("erin's bracket"));
    const { runId } = await runOf(erin.id, projectId, geometryId, "succeeded");
    const shared = await call("POST", `/api/runs/${runId}/share`, erin.cookie);
    expect(shared.status, await shared.clone().text()).toBe(201);
    const token = ((await shared.json()) as { token: string }).token;
    expect((await call("GET", `/api/shared/${token}`, "")).status).toBe(200);
    const nobodys = await (await call("GET", `/api/shared/${"x".repeat(token.length)}`, "")).text();

    const deletion = (await profileFrom(await call("POST", "/api/profile/deletion", erin.cookie, { confirm: "erin@example.test" }))).deletion;
    if (deletion === undefined) throw new Error("no deletion");
    // Reading, the data download and the account's own routes go on.
    expect((await call("GET", "/api/projects", erin.cookie)).status).toBe(200);
    expect((await call("GET", `/api/runs/${runId}`, erin.cookie)).status).toBe(200);
    expect((await call("GET", "/api/profile/export", erin.cookie)).status).toBe(200);
    const archive = await call("GET", "/api/profile/export/archive", erin.cookie);
    expect(archive.status).toBe(200);
    await archive.arrayBuffer();
    expect((await profileFrom(await call("PATCH", "/api/profile", erin.cookie, { name: "Erin E" }))).name).toBe("Erin E");
    // Every other change is refused with words that say when and how to cancel.
    const day = `${deletion.deleteAfter.slice(0, 10)} ${deletion.deleteAfter.slice(11, 16)} UTC`;
    const held = await errorOf(await call("POST", "/api/projects", erin.cookie, { name: "Another", folderId: null }), 403);
    expect(held).toBe(
      `Your account is set to be deleted after ${day}, so you can open and read your work but not change it or start anything. You can still download your data, edit your profile and sign out. To keep your account, cancel the deletion on your Profile page.`,
    );
    expect(await errorOf(await call("DELETE", `/api/runs/${runId}/share`, erin.cookie), 403)).toBe(held);
    expect(await errorOf(await call("POST", `/api/projects/${projectId}/trash`, erin.cookie), 403)).toBe(held);
    // The share link answers as a link nobody made.
    const hidden = await call("GET", `/api/shared/${token}`, "");
    expect(hidden.status).toBe(404);
    expect(await hidden.text()).toBe(nobodys);

    // Cancelled: everything is as it was, the link included.
    expect((await profileFrom(await call("DELETE", "/api/profile/deletion", erin.cookie))).deletion).toBeUndefined();
    expect((await call("GET", `/api/shared/${token}`, "")).status).toBe(200);
    await newProject(erin.cookie, "Another");
    expect(await errorOf(await call("DELETE", "/api/profile/deletion", erin.cookie), 409)).toBe(
      "Your account is not set to be deleted, so there is nothing to cancel.",
    );
  });

  it("is refused for the server's own accounts, which its token signs in", async () => {
    const token = "test-verify-token-0123456789abcdef0123456789abcdef";
    const config: Env = { ...env, VERIFY_TOKEN: token };
    const signedIn = await app.fetch(
      new Request("http://localhost/api/session/verification", { method: "POST", headers: { Authorization: `Bearer ${token}` } }),
      config,
    );
    expect(signedIn.status).toBe(200);
    const cookie = (signedIn.headers.getSetCookie().find((c) => c.startsWith("clearfea_verification=")) ?? "").split(";")[0] ?? "";
    const asked = await app.fetch(
      new Request("http://localhost/api/profile/deletion", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "verification" }),
      }),
      config,
    );
    expect(await errorOf(asked, 403)).toBe("This account is the server's own, signed in by its token, and cannot be deleted. Nothing was changed.");
    const row = await env.DB.prepare("SELECT deletion_requested_at FROM users WHERE id = ?").bind(VERIFICATION_USER_ID).first();
    expect(row).toEqual({ deletion_requested_at: null });
  });
});

describe("the daily sweep", () => {
  it("deletes the account once the 30 days have passed, and keeps a nameless row, its jobs and its ledger", async () => {
    const frank = await newUser("frank", "Frank.Person@Example.test");
    const projectId = await newProject(frank.cookie, "Pump housing");
    const sharedStep = step("frank's housing");
    const housing = await upload(frank.cookie, projectId, sharedStep);
    await upload(frank.cookie, projectId, step("frank's cover"), false);
    const { jobId: solving } = await runOf(frank.id, projectId, housing, "solving");
    await runOf(frank.id, projectId, housing, "succeeded");
    expect((await call("PUT", "/api/profile/picture", frank.cookie, undefined, png(16, 16))).status).toBe(200);
    // Bob uploads the same file: his geometry names frank's stored copy (M20.3e).
    const bobsProject = await newProject(bob, "Bob's copy");
    const bobsGeometry = await upload(bob, bobsProject, sharedStep);
    const named = (await env.DB.prepare("SELECT step_key FROM geometries WHERE id = ?").bind(bobsGeometry).first<{ step_key: string }>())?.step_key;
    expect(named).toBe(`owners/${frank.id}/geometries/${housing}/model.step`);
    // What the account leaves elsewhere: an admin's event naming the address, its own events, a
    // grant on the ledger, a sign-in session.
    const bobId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'bob'").first<{ id: string }>())?.id ?? "";
    await env.DB.batch([
      env.DB.prepare("INSERT INTO events (kind, level, user_id, message, detail) VALUES ('admin_action', 'info', ?, ?, ?)").bind(
        bobId,
        "Gave Frank.Person@Example.test 30 min of solver time.",
        JSON.stringify({ email: "frank.person@example.test" }),
      ),
      env.DB.prepare("INSERT INTO events (kind, level, user_id, message) VALUES ('sign_in', 'info', ?, 'frank signed in with a password.')").bind(frank.id),
      env.DB.prepare("INSERT INTO ledger_entries (owner_id, kind, reason, seconds, actor) VALUES (?, 'grant', 'A trial.', 1800, 'admin')").bind(frank.id),
      env.DB.prepare(
        "INSERT INTO auth_sessions (id, user_id, token, expires_at, created_at, updated_at) VALUES (?, ?, ?, '2099-01-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
      ).bind(`${frank.id}-session`, frank.id, `${frank.id}-token`),
    ]);
    const jobsBefore = (await env.DB.prepare("SELECT id FROM jobs WHERE owner_id = ? ORDER BY id").bind(frank.id).all()).results;
    const ledgerBefore = (await env.DB.prepare("SELECT * FROM ledger_entries WHERE owner_id = ? ORDER BY seq").bind(frank.id).all()).results;
    expect(jobsBefore.length).toBe(4);
    expect(ledgerBefore.length).toBeGreaterThan(0);

    await profileFrom(await call("POST", "/api/profile/deletion", frank.cookie, { confirm: "frank.person@example.test" }));
    const asked = Date.now();
    // Before the 30 days are over, the sweep leaves it.
    expect(await purgeDeletedAccounts(env.DB, env.FILES, new Date(asked + (DELETION_GRACE_DAYS - 1) * DAY_MS))).toEqual({ begun: 0, purged: 0, waiting: 0 });
    expect((await call("GET", "/api/profile", frank.cookie)).status).toBe(200);

    // After them it begins: the account cannot sign in, its queued job is cancelled and its
    // running one asked to stop; the project waits for that job.
    const later = asked + (DELETION_GRACE_DAYS + 1) * DAY_MS;
    expect(await purgeDeletedAccounts(env.DB, env.FILES, new Date(later))).toEqual({ begun: 1, purged: 0, waiting: 1 });
    expect((await call("GET", "/api/profile", frank.cookie)).status).toBe(401);
    expect((await signIn("frank", "bob-local")).status).toBe(401);
    const jobs = (await env.DB.prepare("SELECT type, status, stop_requested FROM jobs WHERE owner_id = ? ORDER BY type, status").bind(frank.id).all()).results;
    expect(jobs).toEqual([
      { type: "import", status: "cancelled", stop_requested: "cancelled" },
      { type: "import", status: "succeeded", stop_requested: null },
      { type: "solve", status: "running", stop_requested: "cancelled" },
      { type: "solve", status: "succeeded", stop_requested: null },
    ]);
    expect(await keysUnder(`owners/${frank.id}/`)).not.toEqual([]);

    // The worker ends the job; the next sweep finishes the deletion.
    await env.DB.prepare("UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ?").bind(new Date(later).toISOString(), solving).run();
    expect(await purgeDeletedAccounts(env.DB, env.FILES, new Date(later + DAY_MS))).toEqual({ begun: 0, purged: 1, waiting: 0 });
    expect(await purgeDeletedAccounts(env.DB, env.FILES, new Date(later + 2 * DAY_MS))).toEqual({ begun: 0, purged: 0, waiting: 0 });

    const row = await env.DB.prepare(
      "SELECT name, login, email, email_verified, image, password_hash, picture_at, role, deleted_at, purged_at FROM users WHERE id = ?",
    )
      .bind(frank.id)
      .first();
    expect(row).toEqual({
      name: DELETED_NAME,
      login: `deleted:${frank.id}`,
      email: null,
      email_verified: 0,
      image: null,
      password_hash: null,
      picture_at: null,
      role: "user",
      deleted_at: new Date(later).toISOString(),
      purged_at: new Date(later + DAY_MS).toISOString(),
    });
    for (const table of SPACE_OWNED_TABLES.filter((t) => t !== "jobs")) {
      const left = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE space_id = ?`).bind(frank.id).first<{ n: number }>();
      expect(left?.n, table).toBe(0);
    }
    expect((await env.DB.prepare("SELECT id FROM jobs WHERE owner_id = ? ORDER BY id").bind(frank.id).all()).results).toEqual(jobsBefore);
    expect((await env.DB.prepare("SELECT * FROM ledger_entries WHERE owner_id = ? ORDER BY seq").bind(frank.id).all()).results).toEqual(ledgerBefore);
    const logs = await env.DB.prepare("SELECT count(*) AS n FROM job_logs WHERE job_id IN (SELECT id FROM jobs WHERE owner_id = ?)").bind(frank.id).first<{ n: number }>();
    expect(logs?.n).toBe(0);
    for (const table of ["auth_sessions", "auth_accounts"]) {
      const left = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).bind(frank.id).first<{ n: number }>();
      expect(left?.n, table).toBe(0);
    }
    const events = (await env.DB.prepare("SELECT message, detail FROM events").all<{ message: string; detail: string | null }>()).results;
    for (const event of events) expect(`${event.message} ${event.detail ?? ""}`.toLowerCase()).not.toContain("frank.person@example.test");
    expect(events.map((e) => e.message)).toContain(`Gave ${DELETED_ADDRESS} 30 min of solver time.`);
    expect(events.map((e) => e.message)).toContain(`${DELETED_ADDRESS} signed in with a password.`);
    // Of its files only the one bob's geometry names is left, and bob still reads his geometry.
    expect(await keysUnder(`owners/${frank.id}/`)).toEqual([named]);
    expect((await call("GET", `/api/geometries/${bobsGeometry}`, bob)).status).toBe(200);
  });
});

// The sweep on a database filled as the workbench leaves one, on the second database binding,
// which no route uses: every table that names an owner holds rows of every kind (spacesSeed.ts).

type Row = Record<string, unknown>;
const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The statements of an SQL file: comment lines dropped, split at the semicolons. */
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

/** The migrations up to and including the one whose name starts with `number`. */
function through(number: string): typeof env.TEST_MIGRATIONS {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (index < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return env.TEST_MIGRATIONS.slice(0, index + 1);
}

async function all(db: D1Database, sql: string): Promise<Row[]> {
  return (await db.prepare(sql).all<Row>()).results;
}

/** Every row of every table of the workbench, by table, in a fixed order. */
async function everyRow(db: D1Database): Promise<Map<string, Row[]>> {
  const tables = await all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name");
  const found = new Map<string, Row[]>();
  for (const { name } of tables) {
    const count = (await all(db, `PRAGMA table_info("${String(name)}")`)).length;
    const order = Array.from({ length: count }, (_, i) => i + 1).join(", ");
    found.set(String(name), await all(db, `SELECT * FROM "${String(name)}" ORDER BY ${order}`));
  }
  return found;
}

/** Whether a row belongs to the account: its space, its owner or its user. */
function ofAccount(row: Row, id: string): boolean {
  return row.space_id === id || row.owner_id === id || row.user_id === id || row.id === id;
}

describe("the daily sweep, on a database with rows in every table that names an owner", () => {
  const db = () => env.MIGRATION_DB;
  const seed = seedUsers(3, "z");
  const gone = "z01";
  let before = new Map<string, Row[]>();
  let jobLogsBefore: Row[] = [];
  const stored: string[] = [];

  beforeAll(async () => {
    // Seeded as the workbench left a database before migration 0050, then brought up to now.
    await applyD1Migrations(db(), through("0049"));
    for (let start = 0; start < seed.statements.length; start += 100) {
      await db().batch(seed.statements.slice(start, start + 100).map((sql) => db().prepare(sql)));
    }
    for (const sql of script("0042-spaces-repair.sql")) await db().prepare(sql).run();
    await applyD1Migrations(db(), through("0052"));
    await repairPreparations(db());
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    // What the seed, written before them, has none of: a second preparation with its own folder,
    // recipe and name, and a mapping report from the first.
    for (const user of ["z01", "z02"]) {
      const simulation = `${user}-s1`;
      const second = `${user}-prep-2`;
      await db().batch([
        db()
          .prepare(
            `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, folder, body_count, face_count)
             SELECT ?, owner_id, space_id, geometry_id, 2, '{"version":1,"steps":[]}', 'preparations/job-2', 1, 6 FROM simulations WHERE id = ?`,
          )
          .bind(second, simulation),
        db()
          .prepare(
            `INSERT INTO mapping_reports (id, owner_id, space_id, simulation_id, geometry_id, from_preparation_id, to_preparation_id, mapping_file)
             SELECT id || '-report', owner_id, space_id, id, geometry_id, preparation_id, ?, 'mapping-1.json' FROM simulations WHERE id = ?`,
          )
          .bind(second, simulation),
        db().prepare("INSERT INTO preparation_names (preparation_id, owner_id, space_id, name) SELECT id, owner_id, space_id, 'Cleaned' FROM preparations WHERE id = ?").bind(second),
      ]);
      stored.push(`owners/${user}/geometries/${user}-g1/preparations/job-2/model.brep`);
    }
    stored.push(...seed.files.map((file) => file.key));
    for (const key of stored) await env.FILES.put(key, key);
    await db().prepare("UPDATE users SET deletion_requested_at = '2026-11-25T00:00:00.000Z' WHERE id = ?").bind(gone).run();
    before = await everyRow(db());
    jobLogsBefore = await all(db(), "SELECT * FROM job_logs ORDER BY job_id, seq");
  });

  it("is tried on an account with work of every kind and jobs in every state", () => {
    for (const table of [...SPACE_OWNED_TABLES, "ledger_entries", "job_logs", "events", "auth_sessions", "auth_accounts"]) {
      const rows = before.get(table) ?? [];
      const own = table === "job_logs" ? jobLogsBefore.filter((row) => String(row.job_id).startsWith(`${gone}-`)) : rows.filter((row) => ofAccount(row, gone));
      expect(own.length, table).toBeGreaterThan(0);
    }
    expect(new Set(before.get("jobs")?.filter((job) => job.owner_id === gone).map((job) => job.status))).toEqual(
      new Set(["queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"]),
    );
  });

  it("leaves nothing of the account's space but its jobs, and changes nothing of anyone else's", async () => {
    const now = new Date("2026-12-26T02:00:00.000Z");
    // Its jobs that run hold their projects back; the worker ends them; the next sweep finishes.
    expect(await purgeDeletedAccounts(db(), env.FILES, now)).toMatchObject({ begun: 1, purged: 0 });
    await db()
      .prepare("UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE owner_id = ? AND status IN ('claimed', 'running')")
      .bind(now.toISOString(), gone)
      .run();
    expect(await purgeDeletedAccounts(db(), env.FILES, new Date(now.getTime() + DAY_MS))).toEqual({ begun: 0, purged: 1, waiting: 0 });

    const after = await everyRow(db());
    for (const [table, rows] of before) {
      const others = (list: Row[]) => list.filter((row) => !ofAccount(row, gone) && !(table === "job_logs" && String(row.job_id).startsWith(`${gone}-`)));
      // Nobody else's row changed, in any table.
      expect(others(after.get(table) ?? []), table).toEqual(others(rows));
      const own = (after.get(table) ?? []).filter((row) => ofAccount(row, gone));
      if (table === "users") {
        expect(own).toHaveLength(1);
        expect(own[0]).toMatchObject({ name: DELETED_NAME, email: null, password_hash: null, picture_at: null, title_block: null });
      } else if (table === "jobs") {
        expect(own.map((row) => row.id).sort()).toEqual(rows.filter((row) => ofAccount(row, gone)).map((row) => row.id).sort());
        expect(own.filter((row) => row.status === "queued" || row.status === "claimed" || row.status === "running")).toEqual([]);
      } else if (table === "deletion_notices") {
        // What a server's own records are to be told, written with the two changes; the scheduled
        // tick hands them on and deletes them (M24.12, ADR-288; deletionNotices.test.ts).
        expect(rows).toEqual([]);
        expect(own.map((row) => [row.moment, row.email, row.at])).toEqual([
          ["deleted", `${gone}@example.test`, now.toISOString()],
          ["purged", null, new Date(now.getTime() + DAY_MS).toISOString()],
        ]);
      } else if (table === "ledger_entries" || table === "events" || table === "spaces" || table === "retired_storage_charges" || table === "job_stats") {
        // The record of solver time used, and the log, stay.
        expect(own, table).toEqual(rows.filter((row) => ofAccount(row, gone)));
      } else {
        expect(own, table).toEqual([]);
      }
    }
    expect((after.get("job_logs") ?? []).filter((row) => String(row.job_id).startsWith(`${gone}-`))).toEqual([]);
    // Every file of the account's folder is gone; every other file stays.
    const keys = (await env.FILES.list({ prefix: "owners/z" })).objects.map((o) => o.key);
    expect(keys.filter((key) => key.startsWith(`owners/${gone}/`))).toEqual([]);
    expect(keys.sort()).toEqual(stored.filter((key) => !key.startsWith(`owners/${gone}/`)).sort());
  });

  it("is taken out by its undo script, and comes back", async () => {
    const columns = async () => (await all(db(), "PRAGMA table_info(users)")).map((c) => c.name);
    for (const sql of script("0053-account-deletion-undo.sql")) await db().prepare(sql).run();
    expect(await columns()).not.toContain("deletion_requested_at");
    expect(await columns()).not.toContain("purged_at");
    expect((await all(db(), "SELECT name FROM d1_migrations")).map((m) => m.name)).not.toContain("0053_account_deletion.sql");
    // The other users are as they were, the deleted one a nameless row.
    expect((await all(db(), "SELECT id, name FROM users ORDER BY id")).map((u) => u.name)).toEqual([DELETED_NAME, "User z02", "User z03"]);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    expect(await columns()).toEqual(expect.arrayContaining(["deletion_requested_at", "deleted_at", "purged_at"]));
  });
});
