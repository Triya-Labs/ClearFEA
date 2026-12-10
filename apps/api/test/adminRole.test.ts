// SPDX-License-Identifier: AGPL-3.0-or-later
// The admin role (M19.9, SPEC 16.1 items 1 and 2, 16.3, ADR-186): the role on the user record
// decides who reaches the dashboard; ADMIN_EMAIL only makes the first admin, at that address's
// sign-in while no user holds the role; cancel, re-queue and allowlist changes demand a reason and
// the settings and pause switch take one, stored with the action's audit event; an admin's change
// to their own record writes the same event as for any user. Google's half of the first-admin rule
// is in googleSignIn.test.ts; the migration is at the end.
import { validateSessionResponse } from "@clearfea/spec";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createJob, type Job } from "../src/db/jobs";
import { isAdmin, makeFirstAdmin } from "../src/db/users";
import type { Env } from "../src/env";
import { app } from "../src/index";
import { REASON_WANTED } from "../src/routes/admin";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const AS_ALICE: Env = { ...env, ADMIN_EMAIL: "alice@clearfea.test" };
const AS_BOB: Env = { ...env, ADMIN_EMAIL: " Bob@ClearFEA.test " };
const NO_ADMIN_EMAIL: Env = { ...env, ADMIN_EMAIL: undefined };

function call(method: string, path: string, options: { cookie?: string; json?: unknown; bindings?: Env } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  const body = options.json !== undefined ? JSON.stringify(options.json) : undefined;
  return Promise.resolve(app.request(`http://localhost${path}`, { method, headers, body }, options.bindings ?? AS_ALICE));
}

/** Signs in with a password under the configuration given; returns the cookie and the session view's admin flag. */
async function signIn(login: string, bindings: Env): Promise<{ cookie: string; admin: boolean }> {
  const response = await call("POST", "/api/session", { json: { login, password: `${login}-local` }, bindings });
  expect(response.status).toBe(200);
  const answer = validateSessionResponse(await response.json());
  if (!answer.ok) throw new Error(answer.errors.join("; "));
  return { cookie: (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "", admin: answer.value.user.admin };
}

async function firstAdminEvents(): Promise<unknown[]> {
  const { results } = await env.DB.prepare(
    "SELECT user_id, message, detail FROM events WHERE kind = 'admin_action' AND json_extract(detail, '$.action') = 'first_admin' ORDER BY id",
  ).all();
  return results;
}

async function roles(): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare("SELECT login, role FROM users ORDER BY login").all<{ login: string; role: string }>();
  return Object.fromEntries(results.map((r) => [r.login, r.role]));
}

/** The admin_action events, oldest first, as (message, detail). */
async function actions(): Promise<{ message: string; detail: Record<string, unknown> }[]> {
  const { results } = await env.DB.prepare("SELECT message, detail FROM events WHERE kind = 'admin_action' ORDER BY id").all<{
    message: string;
    detail: string;
  }>();
  return results.map((r) => ({ message: r.message, detail: JSON.parse(r.detail) as Record<string, unknown> }));
}

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
});

describe("who is an admin (SPEC 16.1 item 1)", () => {
  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare("UPDATE users SET role = 'user'"), env.DB.prepare("DELETE FROM events")]);
  });

  it("makes the first admin at ADMIN_EMAIL's sign-in while no admin exists, once", async () => {
    // Before anyone signs in nobody is an admin, whatever ADMIN_EMAIL says.
    expect(await roles()).toEqual({ alice: "user", bob: "user" });
    const first = await signIn("alice", AS_ALICE);
    expect(first.admin).toBe(true);
    expect(await roles()).toEqual({ alice: "admin", bob: "user" });
    expect(await firstAdminEvents()).toEqual([
      {
        user_id: ALICE,
        message: "alice@clearfea.test became the first admin: it is the address ADMIN_EMAIL names, and no user held the admin role.",
        detail: JSON.stringify({ action: "first_admin", email: "alice@clearfea.test" }),
      },
    ]);
    // A second sign-in of the same address changes nothing and records nothing.
    expect((await signIn("alice", AS_ALICE)).admin).toBe(true);
    expect(await firstAdminEvents()).toHaveLength(1);
    // ADMIN_EMAIL now names bob, but an admin exists: bob signs in as a user.
    expect((await signIn("bob", AS_BOB)).admin).toBe(false);
    expect(await roles()).toEqual({ alice: "admin", bob: "user" });
    expect(await firstAdminEvents()).toHaveLength(1);
    // Once no user holds the role (the database command of docs/ADMIN_GUIDE.md), it fires again,
    // for the address ADMIN_EMAIL names then, trimmed and in any case.
    await env.DB.prepare("UPDATE users SET role = 'user' WHERE id = ?").bind(ALICE).run();
    expect((await signIn("bob", AS_BOB)).admin).toBe(true);
    expect(await roles()).toEqual({ alice: "user", bob: "admin" });
    expect(await firstAdminEvents()).toHaveLength(2);
  });

  it("makes no admin without ADMIN_EMAIL, for another address, or for an address it cannot trust", async () => {
    expect((await signIn("alice", NO_ADMIN_EMAIL)).admin).toBe(false);
    expect((await signIn("alice", AS_BOB)).admin).toBe(false);
    expect(await makeFirstAdmin(env.DB, { id: ALICE, email: "alice@clearfea.test", trusted: false }, "alice@clearfea.test")).toBe(false);
    expect(await makeFirstAdmin(env.DB, { id: ALICE, email: null, trusted: true }, "alice@clearfea.test")).toBe(false);
    expect(await roles()).toEqual({ alice: "user", bob: "user" });
    expect(await firstAdminEvents()).toEqual([]);
  });

  it("makes one admin when two sign-ins ask at once", async () => {
    // Both addresses match the rule as each sees it; the statement checks for an admin itself.
    const made = await Promise.all([
      makeFirstAdmin(env.DB, { id: ALICE, email: "alice@clearfea.test", trusted: true }, "alice@clearfea.test"),
      makeFirstAdmin(env.DB, { id: BOB, email: "bob@clearfea.test", trusted: true }, "bob@clearfea.test"),
      makeFirstAdmin(env.DB, { id: ALICE, email: "alice@clearfea.test", trusted: true }, "alice@clearfea.test"),
    ]);
    expect(made.filter(Boolean)).toHaveLength(1);
    expect(Object.values(await roles()).filter((role) => role === "admin")).toHaveLength(1);
    expect(await firstAdminEvents()).toHaveLength(1);
  });

  it("lets the role decide: a user without it gets the same 404 as an unknown address, an admin gets in without ADMIN_EMAIL", async () => {
    const alice = await signIn("alice", AS_ALICE);
    const bob = await signIn("bob", AS_ALICE);
    const unknown = await call("GET", "/api/admin/no-such-page", { cookie: bob.cookie });
    for (const path of ["/api/admin", "/api/admin/overview", "/api/admin/jobs", "/api/admin/events", "/api/admin/settings", "/api/admin/x/a-servers-own"]) {
      const response = await call("GET", path, { cookie: bob.cookie });
      expect(response.status, path).toBe(404);
      expect(await response.json(), path).toEqual({ error: "There is no such page." });
    }
    expect(unknown.status).toBe(404);
    // The address ADMIN_EMAIL names is no admin by itself: with alice holding the role, bob's
    // address named there still gets the 404.
    expect((await call("GET", "/api/admin", { cookie: bob.cookie, bindings: AS_BOB })).status).toBe(404);
    // And the role is enough: alice reaches the dashboard and her session says so with ADMIN_EMAIL unset.
    expect((await call("GET", "/api/admin", { cookie: alice.cookie, bindings: NO_ADMIN_EMAIL })).status).toBe(200);
    const session = await call("GET", "/api/session", { cookie: alice.cookie, bindings: NO_ADMIN_EMAIL });
    expect(await session.json()).toMatchObject({ user: { login: "alice", admin: true } });
    const bobSession = await call("GET", "/api/session", { cookie: bob.cookie, bindings: AS_BOB });
    expect(await bobSession.json()).toMatchObject({ user: { login: "bob", admin: false } });
    expect(await isAdmin(env.DB, ALICE)).toBe(true);
    expect(await isAdmin(env.DB, BOB)).toBe(false);
    // The Users tab shows each role.
    const view = (await (await call("GET", "/api/admin", { cookie: alice.cookie })).json()) as { users: { id: string; role: string }[] };
    expect(Object.fromEntries(view.users.map((u) => [u.id, u.role]))).toEqual({ [ALICE]: "admin", [BOB]: "user" });
  });

  it("has no route that makes or removes an admin (reading 10)", async () => {
    const alice = await signIn("alice", AS_ALICE);
    for (const [method, path] of [
      ["PUT", `/api/admin/users/${BOB}/role`],
      ["POST", `/api/admin/users/${BOB}/role`],
      ["PUT", `/api/admin/role/${BOB}`],
      ["POST", "/api/admin/admins"],
    ] as const) {
      expect((await call(method, path, { cookie: alice.cookie, json: { role: "admin", reason: "try" } })).status, `${method} ${path}`).toBe(404);
    }
    expect(await roles()).toEqual({ alice: "admin", bob: "user" });
  });
});

describe("reasons (SPEC 16.1 item 2, reading 11)", () => {
  let alice = "";

  beforeAll(async () => {
    await env.DB.prepare("UPDATE users SET role = 'user'").run();
    alice = (await signIn("alice", AS_ALICE)).cookie;
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM events"),
      env.DB.prepare("DELETE FROM job_logs"),
      env.DB.prepare("DELETE FROM jobs"),
      env.DB.prepare("DELETE FROM allowed_emails"),
      env.DB.prepare("UPDATE settings SET value = 0 WHERE name = 'queue_paused'"),
    ]);
  });

  /** A job of the owner's that a worker holds, so both cancel and re-queue may act on it. */
  async function heldJob(owner: string): Promise<Job> {
    const job = await createJob(env.DB, owner, "noop");
    await env.DB.prepare("UPDATE jobs SET status = 'running', claimed_by = 'w-reason', claimed_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), job.id)
      .run();
    return job;
  }

  const status = async (id: string) => (await env.DB.prepare("SELECT status FROM jobs WHERE id = ?").bind(id).first<{ status: string }>())?.status;
  const invited = async () => (await env.DB.prepare("SELECT email FROM allowed_emails ORDER BY email").all<{ email: string }>()).results.map((r) => r.email);

  const MISSING = [undefined, {}, { reason: "" }, { reason: "   \n\t " }, { reason: 7 }];

  it("refuses cancel and re-queue without a reason, changing nothing, and stores the one given", async () => {
    const job = await heldJob(BOB);
    for (const action of ["cancel", "requeue", "reclassify"]) {
      for (const json of MISSING) {
        const response = await call("POST", `/api/admin/jobs/${job.id}/${action}`, { cookie: alice, json });
        expect(response.status, `${action} ${JSON.stringify(json)}`).toBe(400);
        expect(await response.json()).toEqual({ error: REASON_WANTED });
      }
      const long = await call("POST", `/api/admin/jobs/${job.id}/${action}`, { cookie: alice, json: { reason: "x".repeat(501) } });
      expect(long.status).toBe(400);
    }
    expect(await status(job.id)).toBe("running");
    expect(await actions()).toEqual([]);

    expect((await call("POST", `/api/admin/jobs/${job.id}/requeue`, { cookie: alice, json: { reason: " The host was restarted. " } })).status).toBe(200);
    expect(await status(job.id)).toBe("queued");
    expect((await call("POST", `/api/admin/jobs/${job.id}/cancel`, { cookie: alice, json: { reason: "x".repeat(500) } })).status).toBe(200);
    expect(await status(job.id)).toBe("failed");
    expect((await actions()).map((a) => [a.detail.action, a.detail.reason])).toEqual([
      ["job_requeue", "The host was restarted."],
      ["job_cancel", "x".repeat(500)],
    ]);
  });

  it("refuses allowlist changes without a reason, changing nothing, and stores the one given", async () => {
    for (const json of MISSING) {
      const add = await call("POST", "/api/admin/allowed", { cookie: alice, json: { email: "colleague@example.com", ...(json ?? {}) } });
      expect(add.status, JSON.stringify(json)).toBe(400);
      expect(await add.json()).toEqual({ error: REASON_WANTED });
    }
    // A reason with a bad address is told about the address.
    const bad = await call("POST", "/api/admin/allowed", { cookie: alice, json: { email: "not an address", reason: "Invited." } });
    expect(await bad.json()).toEqual({ error: "Type one email address, such as colleague@gmail.com, and try again." });
    expect(await invited()).toEqual([]);

    expect((await call("POST", "/api/admin/allowed", { cookie: alice, json: { email: "colleague@example.com", reason: "Joins the pilot." } })).status).toBe(200);
    expect(await invited()).toEqual(["colleague@example.com"]);
    for (const json of MISSING) {
      const remove = await call("DELETE", "/api/admin/allowed/colleague%40example.com", { cookie: alice, json });
      expect(remove.status, JSON.stringify(json)).toBe(400);
      expect(await remove.json()).toEqual({ error: REASON_WANTED });
    }
    expect(await invited()).toEqual(["colleague@example.com"]);
    expect((await call("DELETE", "/api/admin/allowed/colleague%40example.com", { cookie: alice, json: { reason: "Pilot ended." } })).status).toBe(200);
    expect(await invited()).toEqual([]);
    expect((await actions()).map((a) => [a.detail.action, a.detail.reason])).toEqual([
      ["allowlist_add", "Joins the pilot."],
      ["allowlist_remove", "Pilot ended."],
    ]);
  });

  it("takes a reason for a settings change, a machine size and the pause switch without demanding one", async () => {
    const without: [string, string, unknown][] = [
      ["PUT", "/api/admin/settings/trash_retention_days", { value: 9 }],
      ["PUT", "/api/admin/queue-paused", { paused: true }],
      ["PUT", "/api/admin/machine-sizes/large", { enabled: true }],
      ["PUT", "/api/admin/machine-hours-cap", { hours: 50 }],
    ];
    for (const [method, path, json] of without) expect((await call(method, path, { cookie: alice, json })).status, path).toBe(200);
    const withReason: [string, string, unknown][] = [
      ["PUT", "/api/admin/settings/trash_retention_days", { value: 10, reason: " Longer for the audit. " }],
      ["PUT", "/api/admin/queue-paused", { paused: false, reason: "Host back." }],
      ["PUT", "/api/admin/machine-sizes/large", { enabled: false, reason: "Not needed." }],
      ["PUT", "/api/admin/machine-hours-cap", { hours: 60, reason: "Back to normal." }],
    ];
    for (const [method, path, json] of withReason) expect((await call(method, path, { cookie: alice, json })).status, path).toBe(200);
    expect((await actions()).map((a) => [a.detail.action, a.detail.reason ?? null])).toEqual([
      ["setting", null],
      ["queue_pause", null],
      ["machine_size", null],
      ["machine_hours_cap", null],
      ["setting", "Longer for the audit."],
      ["queue_resume", "Host back."],
      ["machine_size", "Not needed."],
      ["machine_hours_cap", "Back to normal."],
    ]);
    // An event with no reason has no `reason` at all.
    expect(Object.hasOwn((await actions())[0]?.detail ?? {}, "reason")).toBe(false);

    // A reason given blank or too long is refused, and nothing changes.
    const before = await env.DB.prepare("SELECT name, value FROM settings ORDER BY name").all();
    for (const reason of ["  ", "x".repeat(501)]) {
      for (const [method, path, json] of without) {
        const response = await call(method, path, { cookie: alice, json: { ...(json as object), reason } });
        expect(response.status, `${path} ${reason.length}`).toBe(400);
      }
    }
    expect((await env.DB.prepare("SELECT name, value FROM settings ORDER BY name").all()).results).toEqual(before.results);
    expect(await actions()).toHaveLength(8);
  });

  it("writes the same event for the admin's own record as for any user's (SPEC 16.3)", async () => {
    const own = await heldJob(ALICE);
    const other = await heldJob(BOB);
    for (const job of [own, other]) {
      expect((await call("POST", `/api/admin/jobs/${job.id}/cancel`, { cookie: alice, json: { reason: "Same rule." } })).status).toBe(200);
    }
    const { results } = await env.DB.prepare(
      "SELECT kind, level, user_id, job_id, message, detail FROM events WHERE kind = 'admin_action' ORDER BY id",
    ).all<{ kind: string; level: string; user_id: string; job_id: string; message: string; detail: string }>();
    expect(results).toHaveLength(2);
    const [mine, theirs] = results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as Record<string, unknown> }));
    // Only the job and its owner differ.
    expect(mine).toEqual({
      ...theirs,
      job_id: own.id,
      detail: { ...theirs?.detail, jobId: own.id, owner: ALICE },
    });
    expect(theirs).toMatchObject({ user_id: ALICE, job_id: other.id, detail: { action: "job_cancel", owner: BOB, reason: "Same rule." } });
  });
});

describe("migration 0047", () => {
  const SCRIPTS = import.meta.glob("../scripts/0047-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  /** The workbench's own tables, indexes and triggers: a server's own objects in the same database are not this check's. */
  const OWN = new Set(
    env.TEST_MIGRATIONS.flatMap((m) => m.queries.join("\n").match(/CREATE (?:TABLE|INDEX|UNIQUE INDEX|TRIGGER) (?:IF NOT EXISTS )?(\w+)/g) ?? []).map(
      (statement) => statement.split(/\s+/).at(-1) ?? "",
    ),
  );

  it("adds the role column only, every user reads 'user', and its undo script takes it out again", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0047_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const schema = async () =>
      (await db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all<{ type: string; name: string; sql: string | null }>()).results.filter(
        (object) => OWN.has(object.name),
      );
    const columns = async () => (await db.prepare("PRAGMA table_info(users)").all<{ name: string }>()).results.map((c) => c.name);
    const before = await schema();
    const users = await columns();
    await db.prepare("INSERT INTO users (id, login, name, email) VALUES ('u-0047', 'u-0047', 'Before', 'before@example.com')").run();

    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    const changed = (await schema()).filter((object) => !before.some((old) => JSON.stringify(old) === JSON.stringify(object)));
    expect(changed.map((object) => `${object.type} ${object.name}`)).toEqual(["table users"]);
    expect(await columns()).toEqual([...users, "role"]);
    expect(await db.prepare("SELECT name, role FROM users WHERE id = 'u-0047'").first()).toEqual({ name: "Before", role: "user" });
    // A new user is a user, and no other role can be stored.
    await db.prepare("INSERT INTO users (id, login, name) VALUES ('u-0047b', 'u-0047b', 'After')").run();
    expect(await db.prepare("SELECT role FROM users WHERE id = 'u-0047b'").first()).toEqual({ role: "user" });
    await expect(db.prepare("UPDATE users SET role = 'owner' WHERE id = 'u-0047'").run()).rejects.toThrow(/CHECK/);

    const undo = (SCRIPTS["../scripts/0047-admin-role-undo.sql"] ?? "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    expect(undo.length).toBe(2);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect(await schema()).toEqual(before);
    expect(await db.prepare("SELECT name FROM users WHERE id = 'u-0047'").first()).toEqual({ name: "Before" });
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0047%'").all()).results).toEqual([]);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...users, "role"]);
  });
});
