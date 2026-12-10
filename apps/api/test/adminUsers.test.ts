// SPDX-License-Identifier: AGPL-3.0-or-later
// What M19.13b adds to the dashboard (SPEC 15.7 item 5, 16.1 item 2, 16.2 Users and Overview,
// ADR-191): an admin grants a user solver time through `grantSeconds`, with a reason and the admin
// as the actor, written as one grant entry and one audit event; the Users tab's way of signing in
// and storage; the active users today on the Overview; and no project's title on any of them
// (ADR-172).
import {
  type AdminResponse,
  type AdminStorageResponse,
  type OverviewResponse,
  validateAdminResponse,
  validateAdminStorageResponse,
  validateOverviewResponse,
} from "@clearfea/spec";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp, openDefaults } from "../src/buildWorker";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { STORAGE_PAGES, storageBySpace } from "../src/db/stats";
import type { Env } from "../src/env";
import { REASON_WANTED } from "../src/routes/admin";
import { VERIFICATION_USER_ID } from "../src/session/verification";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const BINDINGS: Env = { ...env, ADMIN_EMAIL: "alice@clearfea.test" };

/** What the seam's `onLedgerEntry` hook was told, through an app built with a recording hook. */
const told: { ownerId: string; seconds: number; kind: string }[] = [];
const app = buildApp({
  ...openDefaults,
  hooks: {
    ...openDefaults.hooks,
    async onLedgerEntry(_env, entry) {
      told.push(entry);
    },
  },
});

function call(method: string, path: string, options: { cookie?: string; json?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  const body = options.json !== undefined ? JSON.stringify(options.json) : undefined;
  return Promise.resolve(app.request(`http://localhost${path}`, { method, headers, body }, BINDINGS));
}

async function signIn(login: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password: `${login}-local` } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

function valid<T>(answer: { ok: true; value: T } | { ok: false; errors: string[] }): T {
  if (!answer.ok) throw new Error(answer.errors.join("; "));
  return answer.value;
}

const grants = async () =>
  (
    await env.DB.prepare("SELECT owner_id, kind, reason, seconds, actor, job_id FROM ledger_entries WHERE kind = 'grant' ORDER BY seq").all<{
      owner_id: string;
      kind: string;
      reason: string;
      seconds: number;
      actor: string;
      job_id: string | null;
    }>()
  ).results;

const grantEvents = async () =>
  (
    await env.DB.prepare(
      "SELECT user_id, message, detail FROM events WHERE kind = 'admin_action' AND json_extract(detail, '$.action') = 'time_grant' ORDER BY id",
    ).all<{ user_id: string; message: string; detail: string }>()
  ).results.map((r) => ({ userId: r.user_id, message: r.message, detail: JSON.parse(r.detail) as Record<string, unknown> }));

let alice = "";
let bob = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice");
  bob = await signIn("bob");
});

beforeEach(async () => {
  told.length = 0;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM ledger_entries WHERE kind = 'grant'"),
    env.DB.prepare("DELETE FROM events WHERE kind = 'admin_action' AND json_extract(detail, '$.action') = 'time_grant'"),
  ]);
});

describe("grant time (SPEC 15.7 item 5, 16.2 Users)", () => {
  const grant = (user: string, json: unknown, cookie = alice) => call("POST", `/api/admin/users/${user}/grant`, { cookie, json });

  it("writes one grant entry with the reason and the admin as actor, tells the hook, and records the event", async () => {
    const response = await grant(BOB, { seconds: 1800, reason: "  Pilot extension.  " });
    expect(response.status).toBe(200);
    const view: AdminResponse = valid(validateAdminResponse(await response.json()));
    expect(view.users.map((u) => u.id)).toContain(BOB);
    expect(await grants()).toEqual([
      { owner_id: BOB, kind: "grant", reason: "Pilot extension.", seconds: 1800, actor: ALICE, job_id: null },
    ]);
    expect(told).toEqual([{ ownerId: BOB, seconds: 1800, kind: "grant" }]);
    const events = await grantEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.userId).toBe(ALICE);
    expect(events[0]?.message).toBe("Gave bob@clearfea.test 30 min of solver time.");
    expect(events[0]?.detail).toMatchObject({ action: "time_grant", user: BOB, seconds: 1800, reason: "Pilot extension." });
    expect(typeof events[0]?.detail.seq).toBe("number");
  });

  it("writes one entry per grant: two grants are two entries", async () => {
    expect((await grant(BOB, { seconds: 45, reason: "One." })).status).toBe(200);
    expect((await grant(BOB, { seconds: 5400, reason: "Two." })).status).toBe(200);
    expect((await grants()).map((g) => g.seconds)).toEqual([45, 5400]);
    expect((await grantEvents()).map((e) => e.message)).toEqual([
      "Gave bob@clearfea.test 45 s of solver time.",
      "Gave bob@clearfea.test 1 h 30 min of solver time.",
    ]);
  });

  it("lets the admin grant their own account, with the same entry and event as anyone's (SPEC 16.3)", async () => {
    expect((await grant(ALICE, { seconds: 60, reason: "Own tests." })).status).toBe(200);
    expect(await grants()).toEqual([{ owner_id: ALICE, kind: "grant", reason: "Own tests.", seconds: 60, actor: ALICE, job_id: null }]);
    expect((await grantEvents()).map((e) => e.message)).toEqual(["Gave alice@clearfea.test 1 min of solver time."]);
  });

  it("demands a reason, and refuses a bad amount, changing nothing", async () => {
    for (const json of [{ seconds: 60 }, { seconds: 60, reason: "" }, { seconds: 60, reason: "  \n " }, { seconds: 60, reason: 5 }]) {
      const response = await grant(BOB, json);
      expect(response.status, JSON.stringify(json)).toBe(400);
      expect(await response.json()).toEqual({ error: REASON_WANTED });
    }
    expect((await grant(BOB, { seconds: 60, reason: "x".repeat(501) })).status).toBe(400);
    for (const seconds of [0, -5, 1.5, 3_600_001, "60"]) {
      const response = await grant(BOB, { seconds, reason: "Pilot." });
      expect(response.status, String(seconds)).toBe(400);
    }
    expect((await grant(BOB, { seconds: 60, reason: "Pilot.", extra: true })).status).toBe(400);
    expect(await grants()).toEqual([]);
    expect(await grantEvents()).toEqual([]);
    expect(told).toEqual([]);
  });

  it("refuses an unknown user, and the server's own accounts, changing nothing", async () => {
    expect((await grant("no-such-user", { seconds: 60, reason: "Pilot." })).status).toBe(404);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'verification', 'Verification') ON CONFLICT (id) DO NOTHING").bind(VERIFICATION_USER_ID),
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'system', 'System') ON CONFLICT (id) DO NOTHING").bind(SYSTEM_ACCOUNT_ID),
    ]);
    for (const id of [VERIFICATION_USER_ID, SYSTEM_ACCOUNT_ID]) {
      const response = await grant(id, { seconds: 60, reason: "Pilot." });
      expect(response.status, id).toBe(403);
      expect(((await response.json()) as { error: string }).error).toContain("given no solver time");
    }
    expect(await grants()).toEqual([]);
    expect(await grantEvents()).toEqual([]);
  });

  it("answers anyone without the admin role as an unknown address", async () => {
    expect((await grant(BOB, { seconds: 60, reason: "Me." }, bob)).status).toBe(404);
    expect((await call("POST", `/api/admin/users/${BOB}/grant`, { json: { seconds: 60, reason: "Me." } })).status).toBe(401);
    expect(await grants()).toEqual([]);
  });

  it("is not use: today's figure and the Usage page do not change", async () => {
    const before = await (await call("GET", "/api/usage", { cookie: bob })).json();
    expect((await grant(BOB, { seconds: 600, reason: "Pilot." })).status).toBe(200);
    expect(await (await call("GET", "/api/usage", { cookie: bob })).json()).toEqual(before);
  });
});

describe("the Users tab: sign-in and storage (SPEC 16.2 Users)", () => {
  it("names how each user signs in", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, login, name, email) VALUES ('g-user', 'g-user', 'Gail', 'gail@example.com') ON CONFLICT (id) DO NOTHING"),
      env.DB.prepare(
        `INSERT INTO auth_accounts (id, user_id, account_id, provider_id, created_at, updated_at)
         VALUES ('g-acct', 'g-user', '1234', 'google', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z') ON CONFLICT (id) DO NOTHING`,
      ),
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES ('no-way', 'no-way', 'Nemo') ON CONFLICT (id) DO NOTHING"),
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'verification', 'Verification') ON CONFLICT (id) DO NOTHING").bind(VERIFICATION_USER_ID),
    ]);
    const view = valid(validateAdminResponse(await (await call("GET", "/api/admin", { cookie: alice })).json()));
    const signIn = Object.fromEntries(view.users.map((u) => [u.id, u.signIn]));
    expect(signIn[ALICE]).toEqual(["password"]);
    expect(signIn[BOB]).toEqual(["password"]);
    expect(signIn["g-user"]).toEqual(["google"]);
    expect(signIn["no-way"]).toEqual([]);
    expect(signIn[VERIFICATION_USER_ID]).toEqual(["token"]);
  });

  it("measures each user's storage from the files of their own space", async () => {
    await env.FILES.put(`owners/${BOB}/geometries/g1/model.step`, "s".repeat(300));
    await env.FILES.put(`owners/${BOB}/meshes/m1/mesh.bin`, "m".repeat(200));
    await env.FILES.put(`owners/${ALICE}/report/logo.png`, "l".repeat(7));
    // A file of no user's space (the system space's examples) is not given to anyone.
    await env.FILES.put(`owners/${SYSTEM_ACCOUNT_ID}-elsewhere/x.bin`, "x".repeat(50));
    const response = await call("GET", "/api/admin/storage", { cookie: alice });
    expect(response.status).toBe(200);
    const storage: AdminStorageResponse = valid(validateAdminStorageResponse(await response.json()));
    expect(storage.complete).toBe(true);
    const of = Object.fromEntries(storage.users.map((u) => [u.userId, [u.bytes, u.files]]));
    expect(of[BOB]).toEqual([500, 2]);
    expect(of[ALICE]).toEqual([7, 1]);
    expect(storage.users.every((u) => u.bytes > 0)).toBe(true);
    expect((await call("GET", "/api/admin/storage", { cookie: bob })).status).toBe(404);
  });

  it("says the figures are incomplete when it stops listing", async () => {
    const pages: { objects: { key: string; size: number }[]; truncated: boolean; cursor?: string }[] = [
      { objects: [{ key: `owners/${BOB}/a`, size: 10 }], truncated: true, cursor: "1" },
      { objects: [{ key: `owners/${BOB}/b`, size: 5 }], truncated: true, cursor: "2" },
      { objects: [{ key: `owners/${ALICE}/c`, size: 1 }], truncated: false },
    ];
    let asked = 0;
    const fake = { list: async () => pages[asked++] } as unknown as R2Bucket;
    const cut = await storageBySpace(fake, 2);
    expect(cut.complete).toBe(false);
    expect(cut.spaces).toEqual([{ spaceId: BOB, bytes: 15, files: 2 }]);
    asked = 0;
    const whole = await storageBySpace(fake, 3);
    expect(whole.complete).toBe(true);
    expect(whole.spaces).toHaveLength(2);
    expect(STORAGE_PAGES).toBeGreaterThan(0);
  });
});

describe("active users today on the Overview (SPEC 16.2 Overview)", () => {
  async function activeToday(): Promise<number> {
    const response = await call("GET", "/api/admin/overview", { cookie: alice });
    expect(response.status).toBe(200);
    const overview: OverviewResponse = valid(validateOverviewResponse(await response.json()));
    return overview.activeUsersToday;
  }

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM events WHERE kind = 'sign_in'"),
      env.DB.prepare("DELETE FROM auth_sessions"),
      env.DB.prepare("DELETE FROM jobs"),
    ]);
  });

  it("counts people who signed in, had a session renewed or queued a job today, once each", async () => {
    expect(await activeToday()).toBe(0);
    await signIn("alice");
    expect(await activeToday()).toBe(1);
    // A job of bob's today counts him; a second job and a sign-in do not count him twice.
    await env.DB.prepare(
      "INSERT INTO jobs (id, owner_id, space_id, type, status, created_at) VALUES ('j-today', ?, ?, 'noop', 'queued', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
      .bind(BOB, BOB)
      .run();
    expect(await activeToday()).toBe(2);
    await signIn("bob");
    expect(await activeToday()).toBe(2);
    // A Google session renewed today counts its user.
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, login, name, email) VALUES ('g-user', 'g-user', 'Gail', 'gail@example.com') ON CONFLICT (id) DO NOTHING"),
      env.DB.prepare(
        `INSERT INTO auth_sessions (id, user_id, token, expires_at, created_at, updated_at)
         VALUES ('s-1', 'g-user', 't-1', '2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
      ),
    ]);
    expect(await activeToday()).toBe(3);
  });

  it("leaves out yesterday, and the server's own accounts", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'verification', 'Verification') ON CONFLICT (id) DO NOTHING").bind(VERIFICATION_USER_ID),
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'system', 'System') ON CONFLICT (id) DO NOTHING").bind(SYSTEM_ACCOUNT_ID),
      env.DB.prepare("INSERT INTO events (kind, level, user_id, message, at) VALUES ('sign_in', 'info', ?, 'x', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))").bind(VERIFICATION_USER_ID),
      env.DB.prepare("INSERT INTO events (kind, level, user_id, message, at) VALUES ('sign_in', 'info', ?, 'x', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))").bind(SYSTEM_ACCOUNT_ID),
      env.DB.prepare(
        "INSERT INTO events (kind, level, user_id, message, at) VALUES ('sign_in', 'info', ?, 'x', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day', 'start of day'))",
      ).bind(BOB),
    ]);
    expect(await activeToday()).toBe(0);
  });
});

describe("no project's title on the dashboard (ADR-172)", () => {
  it("shows ids only: the title appears in none of the new answers", async () => {
    const created = await call("POST", "/api/projects", { cookie: bob, json: { name: "Secret bracket M19-13b" } });
    expect(created.status).toBe(201);
    for (const path of ["/api/admin", "/api/admin/overview", "/api/admin/storage", "/api/admin/jobs", "/api/admin/events?limit=500"]) {
      const text = await (await call("GET", path, { cookie: alice })).text();
      expect(text, path).not.toContain("Secret bracket");
    }
  });
});
