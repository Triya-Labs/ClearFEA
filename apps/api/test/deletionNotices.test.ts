// SPDX-License-Identifier: AGPL-3.0-or-later
// What a server's own records are told of an account's deletion (M24.12, SPEC 17.14 rules 2, 7
// and 8, ADR-288; migration 0061). With the open defaults every notice is gone as soon as it is
// written, and the deletion is what it was. A recording hook is told each change once, in order,
// the address with the deletion; a hook that throws leaves the deletion done and is told the change
// again by a later tick, after a wait, an account's later change behind it and another account's
// not; two deliveries at once tell a change once, and a claim whose call never ended is handed on
// again after it, a claim lasting its whole length from when it is made; an untaken notice keeps
// the address 20 hours, so the next nightly export never holds it, and the export takes it off
// first should no tick have run; the data download holds no notice; and the migration's undo
// script.
import { applyD1Migrations, createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp, buildWorker } from "../src/buildWorker";
import { DELETED_NAME, DELETION_GRACE_DAYS, requestDeletion } from "../src/db/accounts";
import { DATABASE_EXPORT, EXPORT_PREFIX, exportDatabase } from "../src/db/backups";
import { claimNotice } from "../src/db/deletionNotices";
import {
  deletionOf,
  NOTICE_ADDRESS_HOURS,
  NOTICE_CLAIM_MINUTES,
  NOTICE_RETRY_MAX_MINUTES,
  retryWaitMinutes,
  tellDeletions,
} from "../src/deletionNotices";
import { type AccountDeletion, type Extensions, openDefaults } from "../src/extensions";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const EVERY_MINUTE = "* * * * *";
const DAILY = "0 3 * * *";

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

/** A server whose hook records every call and what it took, and throws for an account `fail`'s rule names. */
function teller(): { ext: Extensions; told: AccountDeletion[]; calls: AccountDeletion[]; fail: (rule: (userId: string) => boolean) => void } {
  const told: AccountDeletion[] = [];
  const calls: AccountDeletion[] = [];
  let rule: (userId: string) => boolean = () => false;
  const ext: Extensions = {
    ...openDefaults,
    hooks: {
      ...openDefaults.hooks,
      async onAccountDeletion(_env, deletion) {
        calls.push(deletion);
        if (rule(deletion.userId)) throw new Error("The test server's own records are not reachable.");
        told.push(deletion);
      },
    },
  };
  const fail = (given: (userId: string) => boolean) => {
    rule = given;
  };
  return { ext, told, calls, fail };
}

type Built = ReturnType<typeof buildApp>;

/** A request to an app built with the given extensions, with no execution context: a hook runs before the answer. */
function call(built: Built, method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return Promise.resolve(
    built.fetch(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env),
  );
}

/** A local test user of the test's own, who signs in with bob's password. */
async function newUser(built: Built, login: string, email: string | null): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id, login, name, email, password_hash) SELECT ?, ?, ?, ?, password_hash FROM users WHERE login = 'bob'",
  )
    .bind(id, login, `User ${login}`, email)
    .run();
  const signedIn = await call(built, "POST", "/api/session", "", { login, password: "bob-local" });
  expect(signedIn.status, await signedIn.clone().text()).toBe(200);
  return { id, cookie: (signedIn.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "" };
}

async function ask(built: Built, user: { cookie: string }, confirm: string): Promise<{ requestedAt: string; deleteAfter: string }> {
  const response = await call(built, "POST", "/api/profile/deletion", user.cookie, { confirm });
  expect(response.status, await response.clone().text()).toBe(200);
  const deletion = ((await response.json()) as { profile: { deletion?: { requestedAt: string; deleteAfter: string } } }).profile.deletion;
  if (deletion === undefined) throw new Error("The profile carries no deletion.");
  return deletion;
}

async function cancel(built: Built, user: { cookie: string }): Promise<void> {
  const response = await call(built, "DELETE", "/api/profile/deletion", user.cookie);
  expect(response.status, await response.clone().text()).toBe(200);
}

/** A scheduled tick of a Worker built with the given extensions, at `at`, without an execution context. */
async function tick(ext: Extensions, cron: string, at: number): Promise<void> {
  await buildWorker(ext).scheduled(createScheduledController({ scheduledTime: at, cron }), env);
}

interface NoticeRow {
  user_id: string;
  moment: string;
  at: string;
  email: string | null;
  tries: number;
  next_try_at: string;
}

async function notices(userId?: string): Promise<NoticeRow[]> {
  const sql = "SELECT user_id, moment, at, email, tries, next_try_at FROM deletion_notices";
  const statement = userId === undefined ? env.DB.prepare(`${sql} ORDER BY id`) : env.DB.prepare(`${sql} WHERE user_id = ? ORDER BY id`).bind(userId);
  return (await statement.all<NoticeRow>()).results;
}

async function userRow(id: string): Promise<{ name: string; email: string | null; deleted_at: string | null; purged_at: string | null }> {
  const row = await env.DB.prepare("SELECT name, email, deleted_at, purged_at FROM users WHERE id = ?")
    .bind(id)
    .first<{ name: string; email: string | null; deleted_at: string | null; purged_at: string | null }>();
  if (row === null) throw new Error(`No user ${id}.`);
  return row;
}

/** The first daily tick at least the grace period after `requestedAt`. */
function dueDay(requestedAt: string): number {
  const after = Date.parse(requestedAt) + DELETION_GRACE_DAYS * DAY_MS + MINUTE_MS;
  const day = new Date(after);
  const three = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 3, 0, 0);
  return three >= after ? three : three + DAY_MS;
}

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the open defaults", () => {
  it("leave no notice behind at any change, and delete the account as before", async () => {
    const built = buildApp(openDefaults);
    const frank = await newUser(built, "frank", "Frank.Person@Example.test");
    await ask(built, frank, "frank.person@example.test");
    expect(await notices()).toEqual([]);
    await cancel(built, frank);
    expect(await notices()).toEqual([]);
    const { requestedAt } = await ask(built, frank, "frank.person@example.test");
    expect(await notices()).toEqual([]);
    await tick(openDefaults, EVERY_MINUTE, Date.now());
    const day = dueDay(requestedAt);
    await tick(openDefaults, DAILY, day);
    expect(await userRow(frank.id)).toMatchObject({ name: DELETED_NAME, email: null, deleted_at: new Date(day).toISOString(), purged_at: new Date(day).toISOString() });
    expect(await notices()).toEqual([]);
  });

  it("do nothing when told", async () => {
    const at = "2026-12-16T15:00:00.000Z";
    await expect(openDefaults.hooks.onAccountDeletion(env, { moment: "requested", userId: "u", at, deleteAfter: at })).resolves.toBeUndefined();
    await expect(openDefaults.hooks.onAccountDeletion(env, { moment: "deleted", userId: "u", at, email: "u@example.test" })).resolves.toBeUndefined();
  });
});

describe("a server's own records", () => {
  it("are told each change once, in the order made, the address with the deletion", async () => {
    const server = teller();
    const built = buildApp(server.ext);
    const gina = await newUser(built, "gina", "Gina.Person@Example.test");
    const first = await ask(built, gina, "gina.person@example.test");
    expect(server.told).toEqual([{ moment: "requested", userId: gina.id, at: first.requestedAt, deleteAfter: first.deleteAfter }]);
    // Asking again is no change.
    await ask(built, gina, "gina.person@example.test");
    expect(server.told).toHaveLength(1);
    await cancel(built, gina);
    expect(server.told[1]).toMatchObject({ moment: "cancelled", userId: gina.id });
    const second = await ask(built, gina, "gina.person@example.test");
    expect(server.told[2]).toEqual({ moment: "requested", userId: gina.id, at: second.requestedAt, deleteAfter: second.deleteAfter });

    // The daily sweep begins and finishes it: the deletion, with the address the row no longer holds, then the purge.
    const day = dueDay(second.requestedAt);
    const at = new Date(day).toISOString();
    await tick(server.ext, DAILY, day);
    expect(await userRow(gina.id)).toMatchObject({ email: null, deleted_at: at, purged_at: at });
    expect(server.told.slice(3)).toEqual([
      { moment: "deleted", userId: gina.id, at, email: "Gina.Person@Example.test" },
      { moment: "purged", userId: gina.id, at },
    ]);
    // The sweep run again, and the ticks after it, tell nothing more.
    await tick(server.ext, DAILY, day + DAY_MS);
    await tick(server.ext, EVERY_MINUTE, day + DAY_MS + MINUTE_MS);
    expect(server.calls).toHaveLength(5);
    expect(await notices()).toEqual([]);
  });

  it("are told the change again after a throw, later, the deletion done meanwhile and an account's next change behind it", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const server = teller();
    const built = buildApp(server.ext);
    const hank = await newUser(built, "hank", "hank@example.test");
    const ivy = await newUser(built, "ivy", "ivy@example.test");
    server.fail((userId) => userId === hank.id);

    // The request is answered and recorded; its notice waits two minutes.
    const asked = await ask(built, hank, "hank@example.test");
    const waiting = await notices(hank.id);
    expect(waiting).toEqual([
      { user_id: hank.id, moment: "requested", at: asked.requestedAt, email: null, tries: 1, next_try_at: expect.any(String) },
    ]);
    const firstTry = Date.parse(waiting[0]?.next_try_at ?? "");
    expect(firstTry - Date.parse(asked.requestedAt)).toBeGreaterThanOrEqual(2 * MINUTE_MS);
    expect(firstTry - Date.parse(asked.requestedAt)).toBeLessThan(3 * MINUTE_MS);
    expect(errors.mock.calls.some(([message]) => String(message).includes('The onAccountDeletion hook of the extension seam threw on the "requested" notice'))).toBe(true);
    // A tick before the wait is over hands nothing on; one after it does, once the server is back.
    await tick(server.ext, EVERY_MINUTE, firstTry - MINUTE_MS);
    expect(server.calls).toHaveLength(1);
    server.fail(() => false);
    await tick(server.ext, EVERY_MINUTE, firstTry);
    expect(server.told).toEqual([{ moment: "requested", userId: hank.id, at: asked.requestedAt, deleteAfter: asked.deleteAfter }]);
    expect(await notices(hank.id)).toEqual([]);

    // The daily sweep deletes both accounts while the server cannot take hank's: his deletion is
    // done as ever, and his purge waits behind it; ivy's are told.
    const ivyAsked = await ask(built, ivy, "ivy@example.test");
    server.fail((userId) => userId === hank.id);
    const day = Math.max(dueDay(asked.requestedAt), dueDay(ivyAsked.requestedAt));
    const at = new Date(day).toISOString();
    await tick(server.ext, DAILY, day);
    expect(await userRow(hank.id)).toMatchObject({ name: DELETED_NAME, email: null, deleted_at: at, purged_at: at });
    expect(server.told.filter((told) => told.userId === ivy.id).map((told) => told.moment)).toEqual(["requested", "deleted", "purged"]);
    expect(server.calls.filter((told) => told.userId === hank.id).map((told) => told.moment)).toEqual(["requested", "requested", "deleted"]);
    expect((await notices(hank.id)).map((row) => [row.moment, row.email, row.tries])).toEqual([
      ["deleted", "hank@example.test", 1],
      ["purged", null, 0],
    ]);
    // Each wait doubles; the server back, the two are told in order and go.
    await tick(server.ext, EVERY_MINUTE, day + 2 * MINUTE_MS);
    expect((await notices(hank.id)).map((row) => row.tries)).toEqual([2, 0]);
    await tick(server.ext, EVERY_MINUTE, day + 5 * MINUTE_MS);
    expect(server.calls.filter((told) => told.userId === hank.id)).toHaveLength(4);
    server.fail(() => false);
    await tick(server.ext, EVERY_MINUTE, day + 6 * MINUTE_MS);
    expect(server.told.filter((told) => told.userId === hank.id).slice(1)).toEqual([
      { moment: "deleted", userId: hank.id, at, email: "hank@example.test" },
      { moment: "purged", userId: hank.id, at },
    ]);
    expect(await notices()).toEqual([]);
  });

  it("are told a change once by two deliveries at once, and again only when a call's claim has lapsed", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const told: AccountDeletion[] = [];
    const ext: Extensions = {
      ...openDefaults,
      hooks: {
        ...openDefaults.hooks,
        async onAccountDeletion(_env, deletion) {
          told.push(deletion);
          await held;
        },
      },
    };
    const built = buildApp(openDefaults);
    const jack = await newUser(built, "jack", "jack@example.test");
    const now = Date.now();
    await requestDeletion(env.DB, jack.id, new Date(now).toISOString());
    const seam = { ext, waitUntil: null };
    const one = tellDeletions(env, seam, new Date(now + MINUTE_MS));
    await vi.waitFor(() => expect(told).toHaveLength(1));
    const two = await tellDeletions(env, seam, new Date(now + 2 * MINUTE_MS));
    expect(two).toEqual({ taken: 0, refused: 0 });
    release();
    expect(await one).toEqual({ taken: 1, refused: 0 });
    expect(told).toHaveLength(1);
    expect(await notices(jack.id)).toEqual([]);

    // A call whose invocation ended before the hook answered holds its claim until it lapses.
    await env.DB.prepare("UPDATE users SET deletion_requested_at = NULL WHERE id = ?").bind(jack.id).run();
    await requestDeletion(env.DB, jack.id, new Date(now).toISOString());
    const id = (await env.DB.prepare("SELECT id FROM deletion_notices WHERE user_id = ?").bind(jack.id).first<{ id: number }>())?.id ?? 0;
    const claimed = await claimNotice(env.DB, id, new Date(now).toISOString(), new Date(now + NOTICE_CLAIM_MINUTES * MINUTE_MS).toISOString());
    expect(claimed).toMatchObject({ moment: "requested", userId: jack.id });
    expect(await tellDeletions(env, seam, new Date(now + (NOTICE_CLAIM_MINUTES - 1) * MINUTE_MS))).toEqual({ taken: 0, refused: 0 });
    expect(await tellDeletions(env, seam, new Date(now + NOTICE_CLAIM_MINUTES * MINUTE_MS))).toEqual({ taken: 1, refused: 0 });
    expect(told).toHaveLength(2);
    await env.DB.prepare("UPDATE users SET deletion_requested_at = NULL WHERE id = ?").bind(jack.id).run();
  });

  it("hold a claim for its whole length from when it is made, also on a tick whose scheduled time lies behind", async () => {
    const calls: AccountDeletion[] = [];
    const ext: Extensions = {
      ...openDefaults,
      hooks: {
        ...openDefaults.hooks,
        async onAccountDeletion(_env, deletion) {
          calls.push(deletion);
          await new Promise(() => {});
        },
      },
    };
    const kim = await newUser(buildApp(openDefaults), "kim", "kim@example.test");
    const now = Date.now();
    await requestDeletion(env.DB, kim.id, new Date(now - 30 * MINUTE_MS).toISOString());
    const seam = { ext, waitUntil: null };
    // A tick scheduled 20 minutes ago reaches the notice only now; its call never ends.
    void tellDeletions(env, seam, new Date(now - 20 * MINUTE_MS), kim.id);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(await tellDeletions(env, seam, new Date(now), kim.id)).toEqual({ taken: 0, refused: 0 });
    expect(calls).toHaveLength(1);
    await env.DB.prepare("DELETE FROM deletion_notices WHERE user_id = ?").bind(kim.id).run();
    await env.DB.prepare("UPDATE users SET deletion_requested_at = NULL WHERE id = ?").bind(kim.id).run();
  });

  it("keep the address in a notice no hook took for 20 hours, so the next nightly export never holds it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    const server = teller();
    const built = buildApp(server.ext);
    const kate = await newUser(built, "kate", "Kate.Person@Example.test");
    const { requestedAt } = await ask(built, kate, "kate.person@example.test");
    server.fail(() => true);
    const day = dueDay(requestedAt);
    await tick(server.ext, DAILY, day);
    expect((await notices(kate.id)).map((row) => row.email)).toEqual(["Kate.Person@Example.test", null]);
    const exported = async (at: number): Promise<string> => {
      const summary = await exportDatabase(env.DB, env.FILES, new Date(at));
      return (await (await env.FILES.get(summary.key))?.text()) ?? "";
    };
    // Until then it is the one copy, and an export made meanwhile would hold it; no such export
    // runs before the next night's, half an hour before that night's sweep.
    expect((await exported(day + 19 * HOUR_MS)).toLowerCase()).toContain("kate.person@example.test");
    await tick(server.ext, EVERY_MINUTE, day + NOTICE_ADDRESS_HOURS * HOUR_MS);
    expect((await notices(kate.id)).map((row) => row.email)).toEqual([null, null]);
    expect(logged.mock.calls.some(([message]) => /^Took the address off \d+ account deletion notices/.test(String(message)))).toBe(true);
    expect((await exported(day + 23.5 * HOUR_MS)).toLowerCase()).not.toContain("kate.person@example.test");
    // The deletion is still told, without it.
    server.fail(() => false);
    await tick(server.ext, EVERY_MINUTE, day + DAY_MS);
    expect(server.told.filter((told) => told.userId === kate.id).slice(1)).toEqual([
      { moment: "deleted", userId: kate.id, at: new Date(day).toISOString(), email: null },
      { moment: "purged", userId: kate.id, at: new Date(day).toISOString() },
    ]);
  });

  it("are taken off every notice by the nightly export itself, should no tick have run since the sweep", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    const server = teller();
    const built = buildApp(server.ext);
    const mona = await newUser(built, "mona", "Mona.Person@Example.test");
    const { requestedAt } = await ask(built, mona, "mona.person@example.test");
    server.fail(() => true);
    const day = dueDay(requestedAt);
    await tick(server.ext, DAILY, day);
    expect((await notices(mona.id)).map((row) => row.email)).toEqual(["Mona.Person@Example.test", null]);
    // No per-minute tick runs between the sweep and the next night's export (the trigger was out,
    // or each tick stopped at an earlier step): the export's own trigger takes the address off first.
    const night = day + 23.5 * HOUR_MS;
    await tick(server.ext, DATABASE_EXPORT, night);
    const file = (await (await env.FILES.get(`${EXPORT_PREFIX}${new Date(night).toISOString().slice(0, 10)}.sql`))?.text()) ?? "";
    expect(file).toContain("deletion_notices");
    expect(file.toLowerCase()).not.toContain("mona.person@example.test");
    expect((await notices(mona.id)).map((row) => row.email)).toEqual([null, null]);
    expect(logged.mock.calls.some(([message]) => /^Took the address off \d+ account deletion notices before the export\./.test(String(message)))).toBe(true);
    // The deletion is still told, without it.
    server.fail(() => false);
    await tick(server.ext, EVERY_MINUTE, night + MINUTE_MS);
    expect(server.told.filter((told) => told.userId === mona.id).slice(1).map((told) => told.moment === "deleted" && told.email)).toEqual([null, false]);
  });

  it("are never in the user's data download", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = teller();
    server.fail(() => true);
    const built = buildApp(server.ext);
    const liam = await newUser(built, "liam", "liam@example.test");
    await ask(built, liam, "liam@example.test");
    expect(await notices(liam.id)).toHaveLength(1);
    const response = await call(built, "GET", "/api/profile/export", liam.cookie);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("deletion_notices");
    expect(text).not.toContain('"moment"');
  });
});

describe("the notices' arithmetic", () => {
  it("waits 2, 4, 8 ... minutes after each throw, at most a day", () => {
    expect([1, 2, 3, 4, 10, 11, 12, 40].map(retryWaitMinutes)).toEqual([2, 4, 8, 16, 1024, NOTICE_RETRY_MAX_MINUTES, NOTICE_RETRY_MAX_MINUTES, NOTICE_RETRY_MAX_MINUTES]);
  });

  it("tells each moment with what the seam's shape gives it", () => {
    const at = "2026-12-16T15:00:00.000Z";
    const base = { id: 1, userId: "u", at, tries: 0 };
    expect(deletionOf({ ...base, moment: "requested", email: null })).toEqual({ moment: "requested", userId: "u", at, deleteAfter: "2027-01-15T15:00:00.000Z" });
    expect(deletionOf({ ...base, moment: "cancelled", email: null })).toEqual({ moment: "cancelled", userId: "u", at });
    expect(deletionOf({ ...base, moment: "deleted", email: "u@example.test" })).toEqual({ moment: "deleted", userId: "u", at, email: "u@example.test" });
    expect(deletionOf({ ...base, moment: "purged", email: null })).toEqual({ moment: "purged", userId: "u", at });
  });
});

describe("migration 0061", () => {
  it("is taken out by its undo script, and comes back", async () => {
    const tables = async () =>
      (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>()).results.map((row) => row.name);
    expect(await tables()).toContain("deletion_notices");
    for (const sql of script("0061-deletion-notices-undo.sql")) await env.DB.prepare(sql).run();
    expect(await tables()).not.toContain("deletion_notices");
    const applied = (await env.DB.prepare("SELECT name FROM d1_migrations").all<{ name: string }>()).results.map((row) => row.name);
    expect(applied).not.toContain("0061_deletion_notices.sql");
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await tables()).toContain("deletion_notices");
  });
});
