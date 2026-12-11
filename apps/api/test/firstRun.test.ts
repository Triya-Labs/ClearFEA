// SPDX-License-Identifier: AGPL-3.0-or-later
// The first-run experience (M19.14a, SPEC 13.9, ADR-197): whether the user has been shown the
// guided overlay of the tutorial example is kept on their profile, from the first time it is
// recorded, and migration 0049 adds the one column that holds it and nothing else.
import { validateProfileResponse } from "@clearfea/spec";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

function call(method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await exports.default.fetch("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function profileOf(response: Response) {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const checked = validateProfileResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.profile;
}

let alice = "";
let bob = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
});

beforeEach(async () => {
  await env.DB.prepare("UPDATE users SET first_run_seen_at = NULL").run();
});

describe("the first-run overlay on the profile (M19.14a)", () => {
  it("is not seen by a new user, is recorded once, and the record is the user's alone", async () => {
    const before = await profileOf(await call("GET", "/api/profile", alice));
    expect(before.firstRunSeenAt).toBeNull();

    const seen = await profileOf(await call("PATCH", "/api/profile", alice, { firstRunSeen: true }));
    expect(seen.firstRunSeenAt).not.toBeNull();
    expect(Number.isNaN(Date.parse(seen.firstRunSeenAt ?? ""))).toBe(false);
    // Bob has still not seen it.
    expect((await profileOf(await call("GET", "/api/profile", bob))).firstRunSeenAt).toBeNull();

    // A second record keeps the first time, and another change leaves it as it is.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const again = await profileOf(await call("PATCH", "/api/profile", alice, { firstRunSeen: true }));
    expect(again.firstRunSeenAt).toBe(seen.firstRunSeenAt);
    const renamed = await profileOf(await call("PATCH", "/api/profile", alice, { name: "Alice" }));
    expect(renamed.firstRunSeenAt).toBe(seen.firstRunSeenAt);
  });

  it("cannot be taken back or set to a time of the user's choosing", async () => {
    for (const value of [false, null, "2026-01-01T00:00:00.000Z", 1]) {
      expect((await call("PATCH", "/api/profile", alice, { firstRunSeen: value })).status, String(value)).toBe(400);
    }
    expect((await call("PATCH", "/api/profile", alice, { firstRunSeenAt: "2026-01-01T00:00:00.000Z" })).status).toBe(400);
    expect((await profileOf(await call("GET", "/api/profile", alice))).firstRunSeenAt).toBeNull();
  });

  it("is asked for with a session", async () => {
    const response = await exports.default.fetch("http://localhost/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ firstRunSeen: true }),
    });
    expect(response.status).toBe(401);
  });
});

describe("migration 0049", () => {
  const SCRIPTS = import.meta.glob("../scripts/0049-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  it("adds one column to users, keeps every row, and its undo script takes it out again", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0049_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const columns = async (table: string) => (await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()).results.map((c) => c.name);
    const tables = async () =>
      (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string }>()).results.map((t) => t.name);
    const users = await columns("users");
    const tablesBefore = await tables();
    await db.prepare("INSERT OR IGNORE INTO users (id, login, name) VALUES ('u-0049', 'u-0049', 'Before')").run();

    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns("users")).toEqual([...users, "first_run_seen_at"]);
    expect(await tables()).toEqual(tablesBefore);
    // A user from before reads NULL: they are offered the overlay once, like a new user.
    expect(await db.prepare("SELECT name, first_run_seen_at FROM users WHERE id = 'u-0049'").first()).toEqual({
      name: "Before",
      first_run_seen_at: null,
    });

    const undo = (SCRIPTS["../scripts/0049-first-run-undo.sql"] ?? "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    expect(undo.length).toBe(2);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect(await columns("users")).toEqual(users);
    expect(await db.prepare("SELECT name FROM users WHERE id = 'u-0049'").first()).toEqual({ name: "Before" });
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0049%'").all()).results).toEqual([]);
    // It applies again, to the same end.
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns("users")).toEqual([...users, "first_run_seen_at"]);
  });
});
