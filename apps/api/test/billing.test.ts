// SPDX-License-Identifier: AGPL-3.0-or-later
// The usage module (M18.4, SPEC 15, ADR-168, ADR-169): solver time by cause, the ledger's entries
// and their constraints, grantSeconds and its hook, returnSeconds for a reclassified failure
// (M19.13a, ADR-189), the rule that nothing outside billing/ writes
// a ledger entry, and the migration that converted the ledger from micro-credits to seconds.
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { grantSeconds, jobEntries, listLedger, returnSeconds, USAGE_SQL, usedSince, useStatement } from "../src/billing/ledger";
import { QUEUE_DEMAND_SQL } from "../src/db/jobs";
import { eventStatement } from "../src/db/events";
import { billedSeconds, isMetered, useFor } from "../src/billing/usage";
import { type Extensions, openDefaults } from "../src/extensions";
import type { Seam } from "../src/seam";
import { OPEN } from "./seam";
import { repairSpaces } from "../src/db/spaces";

describe("measured seconds", () => {
  it("rounds the measured milliseconds up to whole seconds", () => {
    expect([0, 1, 999, 1000, 1001, 59_999].map(billedSeconds)).toEqual([0, 1, 1, 1, 2, 60]);
  });

  it("refuses times that are not whole, non-negative milliseconds", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => billedSeconds(bad)).toThrow(RangeError);
    }
  });
});

describe("what counts (SPEC 15.2)", () => {
  it("counts a success and a failure in the user's setup, not a fault in ClearFEA", () => {
    expect(useFor(2500, { status: "succeeded" })).toEqual({ billableMs: 2500, billedSeconds: 3, counted: true });
    expect(useFor(2500, { status: "failed", failureCategory: "user_fault" })).toEqual({
      billableMs: 2500,
      billedSeconds: 3,
      counted: true,
    });
    expect(useFor(2500, { status: "failed", failureCategory: "platform_fault" })).toEqual({
      billableMs: 2500,
      billedSeconds: 3,
      counted: false,
    });
  });

  it("counts the time a cancelled or stopped job used (M8.2)", () => {
    for (const status of ["cancelled", "stopped_at_limit"] as const) {
      expect(useFor(2500, { status })).toEqual({ billableMs: 2500, billedSeconds: 3, counted: true });
    }
  });

  it("meters meshing and solving only", () => {
    expect(["noop", "import", "prepare", "mesh", "solve", "report"].filter((t) => isMetered(t as never))).toEqual([
      "mesh",
      "solve",
    ]);
  });

  it("gives a prepare job no use: preparing draws no solver time (M20.3c, SPEC 3.8 rule 4)", async () => {
    const user = await newUser("prepare");
    const job = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO jobs (id, owner_id, type, status, claimed_by) VALUES (?, ?, 'prepare', 'running', 'w-prepare')`)
      .bind(job, user)
      .run();
    await repairSpaces(env.DB);
    // The table itself takes a use only for a mesh or solve job.
    await expect(
      env.DB.prepare("INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id) VALUES (?, 'use', 'prepare', 1, ?)").bind(user, job).run(),
    ).rejects.toThrow(/CHECK/);
    expect(await listLedger(env.DB, user)).toEqual([]);
  });
});

/** A user of this file's own, so no other test's entries are counted. */
async function newUser(name: string): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, ?, ?)").bind(id, `${name}-${id}`, name).run();
  return id;
}

/** A solve job of `userId`'s that `worker` holds, as a claim leaves it. */
async function heldJob(userId: string, worker: string): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO jobs (id, owner_id, type, status, claimed_by, machine_size) VALUES (?, ?, 'solve', 'running', ?, 'medium')`,
  )
    .bind(id, userId, worker)
    .run();
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  return id;
}

/** A seam whose `onLedgerEntry` hook records what it is told. */
function recording(): { seam: Seam; told: Array<{ ownerId: string; seconds: number; kind: string }> } {
  const told: Array<{ ownerId: string; seconds: number; kind: string }> = [];
  const ext: Extensions = {
    ...openDefaults,
    hooks: {
      ...openDefaults.hooks,
      async onLedgerEntry(_env, entry) {
        told.push(entry);
      },
    },
  };
  return { seam: { ext, waitUntil: null }, told };
}

describe("grantSeconds (SPEC 15.7 item 5)", () => {
  it("writes a grant with its reason and actor, and tells the hook", async () => {
    const user = await newUser("granted");
    const { seam, told } = recording();
    const entry = await grantSeconds(env.DB, user, 3600, "  Extra time for a long run ", "admin-1", { env, seam });
    expect(entry).toMatchObject({ kind: "grant", reason: "Extra time for a long run", seconds: 3600, jobId: null, actor: "admin-1" });
    expect(told).toEqual([{ ownerId: user, seconds: 3600, kind: "grant" }]);
    expect(await listLedger(env.DB, user)).toEqual([entry]);
  });

  it("refuses anything but a whole number of seconds, 1 or more, and an empty reason or actor", async () => {
    const user = await newUser("refused");
    const { seam, told } = recording();
    for (const seconds of [0, -1, 1.5, Number.NaN, 2 ** 53]) {
      await expect(grantSeconds(env.DB, user, seconds, "why", "who", { env, seam })).rejects.toThrow(RangeError);
    }
    await expect(grantSeconds(env.DB, user, 60, " ", "who", { env, seam })).rejects.toThrow(RangeError);
    await expect(grantSeconds(env.DB, user, 60, "why", "", { env, seam })).rejects.toThrow(RangeError);
    expect(await listLedger(env.DB, user)).toEqual([]);
    expect(told).toEqual([]);
  });

  it("is not use: a grant does not count toward the time used", async () => {
    const user = await newUser("not-use");
    await grantSeconds(env.DB, user, 500, "why", "who", { env, seam: OPEN });
    expect(await usedSince(env.DB, user, "2000-01-01T00:00:00.000Z")).toBe(0);
  });
});

describe("the ledger's table (ADR-168 item 5)", () => {
  it("takes one use per job, only while the worker holds it", async () => {
    const user = await newUser("once");
    const job = await heldJob(user, "w-once");
    const active = "('claimed', 'running')";
    expect((await useStatement(env.DB, "someone-else", job, 7, active).run()).meta.changes).toBe(0);
    expect((await useStatement(env.DB, "w-once", job, 7, active).run()).meta.changes).toBe(1);
    await expect(useStatement(env.DB, "w-once", job, 7, active).run()).rejects.toThrow(/UNIQUE/);
    expect(await listLedger(env.DB, user)).toMatchObject([{ kind: "use", reason: "solve", seconds: 7, jobId: job, actor: null }]);
    expect(await usedSince(env.DB, user, "2000-01-01T00:00:00.000Z")).toBe(7);
  });

  it("refuses entries no rule allows", async () => {
    const user = await newUser("checks");
    const job = await heldJob(user, "w-checks");
    const insert = (kind: string, reason: string, seconds: number, jobId: string | null, actor: string | null) =>
      env.DB.prepare("INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id, actor) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(user, kind, reason, seconds, jobId, actor)
        .run();
    await expect(insert("charge", "solve", 1, job, null)).rejects.toThrow(/CHECK/);
    await expect(insert("use", "solve", -1, job, null)).rejects.toThrow(/CHECK/);
    await expect(insert("use", "solve", 1, null, null)).rejects.toThrow(/CHECK/);
    await expect(insert("use", "storage", 1, job, null)).rejects.toThrow(/CHECK/);
    await expect(insert("use", "solve", 1, job, "admin")).rejects.toThrow(/CHECK/);
    await expect(insert("return", "reclassified", 1, job, null)).rejects.toThrow(/CHECK/);
    await expect(insert("return", "reclassified", 1, null, "admin")).rejects.toThrow(/CHECK/);
    await expect(insert("grant", "why", 1, job, "admin")).rejects.toThrow(/CHECK/);
    await expect(insert("grant", "why", 1, null, null)).rejects.toThrow(/CHECK/);
    expect(await listLedger(env.DB, user)).toEqual([]);
  });

  it("counts a return against the use it gives back", async () => {
    const user = await newUser("returned");
    const job = await heldJob(user, "w-returned");
    await useStatement(env.DB, "w-returned", job, 40, "('running')").run();
    await env.DB.prepare(
      "INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id, actor) VALUES (?, 'return', 'reclassified', 40, ?, 'admin')",
    )
      .bind(user, job)
      .run();
    expect(await usedSince(env.DB, user, "2000-01-01T00:00:00.000Z")).toBe(0);
  });
});

describe("returnSeconds, a reclassified failure (M19.13a, SPEC 10.7, ADR-189)", () => {
  const SINCE = "2000-01-01T00:00:00.000Z";

  /** A job of `userId`'s that ended as `end` says, having counted `seconds` of use (none when null). */
  async function endedJob(
    userId: string,
    end: { status: string; category: string | null },
    seconds: number | null,
    type = "solve",
  ): Promise<string> {
    const worker = `w-${crypto.randomUUID()}`;
    const job = await heldJob(userId, worker);
    if (seconds !== null) await useStatement(env.DB, worker, job, seconds, "('running')").run();
    await env.DB.prepare("UPDATE jobs SET type = ?, status = ?, failure_category = ?, failure_cause = 'singular_matrix', claimed_by = NULL WHERE id = ?")
      .bind(type, end.status, end.category, job)
      .run();
    return job;
  }

  const USER_FAULT = { status: "failed", category: "user_fault" };

  /** An audit event written only with the entry, as the admin's route writes it. */
  const audit = (jobId: string) =>
    eventStatement(env.DB, { kind: "admin_action", level: "info", jobId, message: "reclassified", detail: { action: "job_reclassify" } }, { afterAChange: true });
  const audits = async (jobId: string) =>
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE job_id = ? AND kind = 'admin_action'").bind(jobId).first<{ n: number }>())?.n;

  it("returns exactly the job's use, to the second, with the reason and the admin, and tells the hook", async () => {
    const user = await newUser("reclassified");
    const other = await endedJob(user, { status: "succeeded", category: null }, 15);
    const job = await endedJob(user, USER_FAULT, 4321);
    expect(await usedSince(env.DB, user, SINCE)).toBe(15 + 4321);
    const { seam, told } = recording();
    const entry = await returnSeconds(env.DB, job, "  The host lost its disk. ", "admin-1", { env, seam }, audit(job));
    expect(entry).toMatchObject({ kind: "return", reason: "The host lost its disk.", seconds: 4321, jobId: job, actor: "admin-1" });
    expect(told).toEqual([{ ownerId: user, seconds: 4321, kind: "return" }]);
    // The user's total falls by exactly the job's use; the other job still counts.
    expect(await usedSince(env.DB, user, SINCE)).toBe(15);
    expect(await jobEntries(env.DB, user, job)).toMatchObject({ use: { seconds: 4321 }, returned: entry });
    expect(await jobEntries(env.DB, user, other)).toMatchObject({ use: { seconds: 15 }, returned: null });
    expect(await audits(job)).toBe(1);
  });

  it("writes nothing the second time: one return per job", async () => {
    const user = await newUser("twice");
    const job = await endedJob(user, USER_FAULT, 60);
    const { seam, told } = recording();
    expect(await returnSeconds(env.DB, job, "first", "admin-1", { env, seam }, audit(job))).not.toBeNull();
    expect(await returnSeconds(env.DB, job, "second", "admin-2", { env, seam }, audit(job))).toBeNull();
    expect((await listLedger(env.DB, user)).map((e) => [e.kind, e.reason, e.seconds])).toEqual([
      ["use", "solve", 60],
      ["return", "first", 60],
    ]);
    expect(told).toHaveLength(1);
    expect(await audits(job)).toBe(1);
    expect(await usedSince(env.DB, user, SINCE)).toBe(0);
  });

  it("writes nothing, and no audit event, for a job that is not a failure of class user that counted", async () => {
    const user = await newUser("not-user-class");
    const jobs = [
      await endedJob(user, { status: "failed", category: "platform_fault" }, 30),
      await endedJob(user, { status: "succeeded", category: null }, 30),
      await endedJob(user, { status: "cancelled", category: null }, 30),
      await endedJob(user, { status: "stopped_at_limit", category: null }, 30),
      await endedJob(user, USER_FAULT, null, "import"),
      await endedJob(user, USER_FAULT, null),
    ];
    const { seam, told } = recording();
    for (const job of jobs) {
      expect(await returnSeconds(env.DB, job, "why", "admin-1", { env, seam }, audit(job)), job).toBeNull();
      expect(await audits(job)).toBe(0);
    }
    expect(await returnSeconds(env.DB, "no-such-job", "why", "admin-1", { env, seam })).toBeNull();
    expect((await listLedger(env.DB, user)).filter((e) => e.kind === "return")).toEqual([]);
    expect(told).toEqual([]);
  });

  it("refuses an empty reason or actor, writing nothing", async () => {
    const user = await newUser("reasonless");
    const job = await endedJob(user, USER_FAULT, 9);
    const { seam, told } = recording();
    await expect(returnSeconds(env.DB, job, " \n", "admin-1", { env, seam })).rejects.toThrow(RangeError);
    await expect(returnSeconds(env.DB, job, "why", " ", { env, seam })).rejects.toThrow(RangeError);
    expect((await jobEntries(env.DB, user, job)).returned).toBeNull();
    expect(told).toEqual([]);
  });

  it("never takes a span's time used below 0: a use of yesterday returned today leaves today at 0 (ADR-189 item 7)", async () => {
    const user = await newUser("yesterday");
    const job = await endedJob(user, USER_FAULT, 42);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const yesterday = new Date(today.getTime() - 3_600_000).toISOString();
    await env.DB.prepare("UPDATE ledger_entries SET created_at = ? WHERE job_id = ? AND kind = 'use'").bind(yesterday, job).run();
    expect(await usedSince(env.DB, user, today.toISOString())).toBe(0);
    expect(await returnSeconds(env.DB, job, "why", "admin-1", { env, seam: OPEN })).toMatchObject({ seconds: 42 });
    // The return is today's; the use was yesterday's. Today shows 0, not -42; the whole history nets to 0.
    expect(await usedSince(env.DB, user, today.toISOString())).toBe(0);
    expect(await usedSince(env.DB, user, SINCE)).toBe(0);
    // The clamp's cost, kept on purpose (ADR-189 item 7): 7 s used later today nets against the
    // 42 s returned today, so today still shows 0 until today's use passes the return.
    await endedJob(user, { status: "succeeded", category: null }, 7);
    expect(await usedSince(env.DB, user, today.toISOString())).toBe(0);
    await endedJob(user, { status: "succeeded", category: null }, 40);
    expect(await usedSince(env.DB, user, today.toISOString())).toBe(5);
  });

  it("returns a zero-second use as a zero-second return, which still marks the failure reclassified", async () => {
    const user = await newUser("zero");
    const job = await endedJob(user, USER_FAULT, 0);
    expect(await returnSeconds(env.DB, job, "why", "admin-1", { env, seam: OPEN })).toMatchObject({ kind: "return", seconds: 0 });
    expect(await returnSeconds(env.DB, job, "why", "admin-1", { env, seam: OPEN })).toBeNull();
  });
});

describe("who writes the ledger (SPEC 15.7 item 5)", () => {
  it("is billing/ only: no other source file inserts a ledger entry", () => {
    const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true });
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const writers = Object.entries(sources)
      .filter(([, text]) => /(INSERT|UPDATE|DELETE)[\s\S]{0,40}ledger_entries|REPLACE\s+INTO\s+ledger_entries/i.test(text))
      .map(([path]) => path)
      .sort();
    expect(writers).toEqual(["../src/billing/ledger.ts"]);
  });

  it("is not written by a migration after the conversion, nor by the seed", () => {
    const later = env.TEST_MIGRATIONS.filter((m) => m.name >= "0042");
    for (const migration of [...later, ...env.TEST_SEED]) {
      expect(migration.queries.join("\n")).not.toMatch(/ledger_entries/i);
    }
  });
});

describe("migration 0041, the ledger in seconds (ADR-168)", () => {
  const db = () => env.MIGRATION_DB;
  const rows = async <T>(sql: string): Promise<T[]> => (await db().prepare(sql).all<T>()).results;
  // Old amounts, in micro-credits, per user: what each had granted and charged before.
  const before = new Map<string, { granted: number; charged: number; storage: number }>();

  beforeAll(async () => {
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0041_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index));
    const user = (id: string) => db().prepare("INSERT INTO users (id, login, name) VALUES (?, ?, ?)").bind(id, id, id);
    const job = (id: string, owner: string, type: string, rate: number, seconds: number) =>
      db()
        .prepare(
          `INSERT INTO jobs (id, owner_id, type, status, machine_size, rate_per_hour, billed_seconds, cost)
           VALUES (?, ?, ?, 'succeeded', 'medium', ?, ?, ?)`,
        )
        .bind(id, owner, type, rate, seconds, Math.floor((seconds * rate + 1800) / 3600));
    // The old charge statement: amount negative, the running balance after it.
    let seq = 0;
    const balances = new Map<string, number>();
    const entry = (owner: string, amount: number, reason: string, jobId: string | null) => {
      seq += 1;
      const balance = (balances.get(owner) ?? 0) + amount;
      balances.set(owner, balance);
      const totals = before.get(owner) ?? { granted: 0, charged: 0, storage: 0 };
      if (reason === "storage") totals.storage += amount;
      else if (amount > 0) totals.granted += amount;
      else totals.charged += amount;
      before.set(owner, totals);
      return db()
        .prepare(
          `INSERT INTO ledger_entries (seq, owner_id, amount, balance, reason, job_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(seq, owner, amount, balance, reason, jobId, `2026-11-0${seq % 9 + 1}T10:00:00.000Z`);
    };
    const cost = (seconds: number, rate: number) => Math.floor((seconds * rate + 1800) / 3600);
    await db().batch([
      user("ann"),
      user("ben"),
      user("cat"),
      // ann: the sign-up grant, then a mesh and two runs at one credit an hour.
      entry("ann", 100_000_000, "grant", null),
      job("ann-m1", "ann", "mesh", 1_000_000, 12),
      entry("ann", -cost(12, 1_000_000), "mesh", "ann-m1"),
      job("ann-s1", "ann", "solve", 1_000_000, 1),
      entry("ann", -cost(1, 1_000_000), "solve", "ann-s1"),
      job("ann-s2", "ann", "solve", 1_000_000, 4321),
      entry("ann", -cost(4321, 1_000_000), "solve", "ann-s2"),
      // ben: a run on the large size, two credits an hour, and a day's storage charge.
      entry("ben", 100_000_000, "grant", null),
      job("ben-s1", "ben", "solve", 2_000_000, 100),
      entry("ben", -cost(100, 2_000_000), "solve", "ben-s1"),
      entry("ben", -4_975, "storage", null),
      db()
        .prepare(
          `INSERT INTO storage_charges (owner_id, day, used_bytes, free_bytes, rate_per_gib_day, amount, ledger_seq)
           VALUES ('ben', '2026-11-20', 5866471936, 5368709120, 10000, 4975, ?)`,
        )
        .bind(seq),
      // cat: amounts that fall on and beside half a second, 1250/9 and 1389/9 micro-credits away.
      // Their jobs ran at half a credit an hour, so their amounts are not their billed seconds.
      entry("cat", 100_000_000, "grant", null),
      job("cat-m1", "cat", "mesh", 500_000, 4),
      entry("cat", -139, "mesh", "cat-m1"), // 0.5004 s: rounds up to 1
      job("cat-m2", "cat", "mesh", 500_000, 4),
      entry("cat", -138, "mesh", "cat-m2"), // 0.4968 s: rounds down to 0
      job("cat-s1", "cat", "solve", 500_000, 12),
      entry("cat", -417, "solve", "cat-s1"), // 1.5012 s: rounds up to 2
    ]);
    // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
    await repairSpaces(env.DB);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
  });

  /** A user's totals after the conversion, in seconds, by kind. */
  async function totalAfter(owner: string) {
    const [row] = await rows<{ granted: number; used: number; entries: number }>(
      `SELECT COALESCE(SUM(CASE kind WHEN 'grant' THEN seconds END), 0) AS granted,
              COALESCE(SUM(CASE kind WHEN 'use' THEN seconds END), 0) AS used, COUNT(*) AS entries
         FROM ledger_entries WHERE owner_id = '${owner}'`,
    );
    return row;
  }

  it("shows each user's totals before and after: one credit an hour, to the nearest second", async () => {
    // Before, in micro-credits.
    expect(Object.fromEntries(before)).toEqual({
      ann: { granted: 100_000_000, charged: -(3333 + 278 + 1_200_278), storage: 0 },
      ben: { granted: 100_000_000, charged: -55_556, storage: -4_975 },
      cat: { granted: 100_000_000, charged: -(139 + 138 + 417), storage: 0 },
    });
    // After, in seconds: a 100-credit grant is 100 hours; ann's jobs at one credit an hour come back
    // to exactly the seconds they were billed (12 + 1 + 4321); ben's run at two credits an hour
    // converts at its amount (200 s for 100 s billed); cat's rows round each on their own.
    expect(await totalAfter("ann")).toEqual({ granted: 360_000, used: 12 + 1 + 4321, entries: 4 });
    expect(await totalAfter("ben")).toEqual({ granted: 360_000, used: 200, entries: 2 });
    expect(await totalAfter("cat")).toEqual({ granted: 360_000, used: 1 + 0 + 2, entries: 4 });
  });

  it("gives every job at one credit an hour exactly its billed seconds", async () => {
    const mismatched = await rows<{ id: string }>(
      `SELECT j.id FROM jobs j JOIN ledger_entries l ON l.job_id = j.id
        WHERE j.rate_per_hour = 1000000 AND l.seconds <> j.billed_seconds`,
    );
    expect(mismatched).toEqual([]);
  });

  it("keeps every entry's seq and time, and names the kinds", async () => {
    const entries = await rows<Record<string, unknown>>(
      "SELECT seq, owner_id, kind, reason, seconds, job_id, actor, created_at FROM ledger_entries WHERE owner_id = 'ann' ORDER BY seq",
    );
    expect(entries).toEqual([
      { seq: 1, owner_id: "ann", kind: "grant", reason: "signup", seconds: 360_000, job_id: null, actor: "system", created_at: "2026-11-02T10:00:00.000Z" },
      { seq: 2, owner_id: "ann", kind: "use", reason: "mesh", seconds: 12, job_id: "ann-m1", actor: null, created_at: "2026-11-03T10:00:00.000Z" },
      { seq: 3, owner_id: "ann", kind: "use", reason: "solve", seconds: 1, job_id: "ann-s1", actor: null, created_at: "2026-11-04T10:00:00.000Z" },
      { seq: 4, owner_id: "ann", kind: "use", reason: "solve", seconds: 4321, job_id: "ann-s2", actor: null, created_at: "2026-11-05T10:00:00.000Z" },
    ]);
  });

  it("moves storage charges out of the ledger, whole", async () => {
    expect(await rows("SELECT * FROM retired_storage_charges")).toEqual([
      {
        owner_id: "ben",
        day: "2026-11-20",
        used_bytes: 5866471936,
        free_bytes: 5368709120,
        rate_per_gib_day: 10000,
        amount: 4975,
        ledger_seq: 7,
        created_at: "2026-11-08T10:00:00.000Z",
      },
    ]);
    expect(await rows("SELECT seq FROM ledger_entries WHERE seq = 7")).toEqual([]);
    expect(await rows("SELECT name FROM sqlite_master WHERE name = 'storage_charges'")).toEqual([]);
  });

  it("retires the sign-up grant and storage charge settings and takes the specification's storage values", async () => {
    const settings = await rows<{ name: string; value: number }>(
      `SELECT name, value FROM settings
        WHERE name IN ('signup_grant_micro_credits', 'storage_rate_per_gib_day', 'storage_free_bytes', 'raw_output_retention_days')
        ORDER BY name`,
    );
    expect(settings).toEqual([
      { name: "raw_output_retention_days", value: 14 },
      { name: "storage_free_bytes", value: 2 * 2 ** 30 },
    ]);
  });
});

describe("the Usage page's query and the queue's demand (M20.21, ADR-240)", () => {
  // Every join finds its row by a key. The Usage page's query once found a solve job's run by
  // `runs.job_id`, which has no index, so it searched every run of the owner for each job: a
  // query that grew with the square of the account's runs and took seconds of the database's
  // time on an account with a few thousand jobs, after which a server's database refused the
  // next sign-in's write.
  async function plan(sql: string, ...params: unknown[]): Promise<string[]> {
    const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
    return results.map((step) => step.detail);
  }

  it("finds a solve job's run by its id, and every other joined row by a key", async () => {
    const steps = await plan(USAGE_SQL, "someone");
    expect(steps.filter((step) => /^SCAN /.test(step))).toEqual([]);
    const runStep = steps.find((step) => /^SEARCH r /.test(step));
    expect(runStep).toMatch(/\(id=\?\)/);
    for (const alias of ["u", "ret", "s", "m", "g"]) {
      const step = steps.find((found) => found.startsWith(`SEARCH ${alias} `));
      expect(step, alias).toMatch(/\((id=\?|job_id=\? AND kind=\?)\)/);
    }
  });

  it("finds a queued solve job's run by its id, without reading every run", async () => {
    const steps = await plan(QUEUE_DEMAND_SQL);
    expect(steps.filter((step) => /^SCAN runs/.test(step))).toEqual([]);
    expect(steps.find((step) => /^SEARCH runs /.test(step))).toMatch(/\(id=\?\)/);
  });
});
