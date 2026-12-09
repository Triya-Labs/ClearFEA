// SPDX-License-Identifier: AGPL-3.0-or-later
// The extension seam's file (M18.1, SPEC 17.14, ADR-165): the open defaults answer as the code
// they will stand in for answers today, and the Worker built with them is the Worker as before.
// No private code is needed, and nothing here wires a call site.
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import apiPackage from "../package.json";
import { buildApp, buildWorker, openDefaults as exportedDefaults } from "../src/buildWorker";
import { recordCheckIn } from "../src/db/hosts";
import { claimJob, createJob, laneOf, laneSql } from "../src/db/jobs";
import type { Env } from "../src/env";
import { type Capabilities, FEEDBACK_URL, openDefaults, type WaitingJob } from "../src/extensions";
import { app } from "../src/index";
import { NOT_INVITED_MESSAGE } from "../src/session/google";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const META = { ip: null, country: null, userAgent: null };
const BOTH_LANES = { solve: 1, light: 1 };

async function setting(name: string, value: number): Promise<void> {
  await env.DB.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
}

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM jobs"),
    env.DB.prepare("DELETE FROM hosts"),
    env.DB.prepare("DELETE FROM allowed_emails"),
    env.DB.prepare("UPDATE settings SET value = 1 WHERE name = 'queue_running_per_user'"),
    env.DB.prepare("UPDATE settings SET value = 20 WHERE name = 'queue_total_cap'"),
  ]);
});

describe("open defaults: people", () => {
  const google = (email: string, emailVerified = true) => ({ email, emailVerified, provider: "google" });

  it("lets the admin and allowlisted addresses sign up, as isAllowed does", async () => {
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('carol@example.com')").run();
    expect(await openDefaults.abuse.checkSignUp(env, google("alice@clearfea.test"), META)).toEqual({ allow: true });
    expect(await openDefaults.abuse.checkSignUp(env, google(" Carol@Example.com "), META)).toEqual({ allow: true });
  });

  it("refuses any other address, and an address the provider has not verified, in the sign-in page's words", async () => {
    const refused = { allow: false, status: 403, error: NOT_INVITED_MESSAGE };
    expect(await openDefaults.abuse.checkSignUp(env, google("mallory@example.com"), META)).toEqual(refused);
    expect(await openDefaults.abuse.checkSignUp(env, google("alice@clearfea.test", false), META)).toEqual(refused);
  });

  it("allows every job, keeps every account active and sets no quota", async () => {
    expect(await openDefaults.abuse.checkJob(env, { userId: BOB, type: "solve", geometrySha256: "00" }, META)).toEqual({ allow: true });
    expect(await openDefaults.entitlements.standing(env, BOB)).toEqual({ standing: "active" });
    expect(await openDefaults.entitlements.checkRun(env, { userId: BOB, type: "solve", estimateSeconds: 86400 })).toEqual({ allow: true });
    expect(await openDefaults.entitlements.usage(env, BOB)).toBeNull();
  });
});

/**
 * The queued jobs this repository's own rules let a host start now, as the claim finds them
 * today (`claimJob`): the queue's order is left to the scheduler.
 */
async function waitingJobs(): Promise<WaitingJob[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, owner_id, type, created_at,
            EXISTS (SELECT 1 FROM jobs busy
                     WHERE busy.owner_id = candidate.owner_id AND busy.status IN ('claimed', 'running')) AS owner_busy,
            (SELECT MAX(served.claimed_at) FROM jobs served
              WHERE served.owner_id = candidate.owner_id AND served.claimed_at IS NOT NULL
                AND ${laneSql("served.type")} = ${laneSql("candidate.type")}) AS owner_served_at
       FROM jobs candidate
      WHERE status = 'queued'
        AND (SELECT COUNT(*) FROM jobs held
              WHERE held.owner_id = candidate.owner_id AND held.status IN ('claimed', 'running')
                AND ${laneSql("held.type")} = ${laneSql("candidate.type")})
            < (SELECT value FROM settings WHERE name = 'queue_running_per_user')
      ORDER BY id DESC`,
  ).all<{ id: string; owner_id: string; type: WaitingJob["type"]; created_at: string; owner_busy: number; owner_served_at: string | null }>();
  return results.map((row) => ({
    id: row.id,
    userId: row.owner_id,
    type: row.type,
    lane: laneOf(row.type),
    queuedAt: row.created_at,
    ownerBusy: row.owner_busy === 1,
    ownerServedAt: row.owner_served_at,
  }));
}

describe("open defaults: scheduling", () => {
  it("admits every job: the queue limits are applied before the seam is asked", async () => {
    const job = { userId: BOB, type: "solve" as const, lane: "solve" as const, estimateSeconds: 86400, memoryBytes: 2 ** 40 };
    expect(await openDefaults.scheduler.admit(env, job)).toEqual({ allow: true });
  });

  it("picks the job that today's claim takes, at every step of a mixed queue", async () => {
    // Two users, both lanes, and a user allowed two jobs at once, so that a busy user's job is
    // also among the candidates and has to go behind the others.
    await setting("queue_running_per_user", 2);
    const queued: string[] = [];
    for (const [user, type] of [
      [ALICE, "noop"], [ALICE, "noop"], [BOB, "noop"], [ALICE, "solve"], [BOB, "solve"],
      [ALICE, "noop"], [BOB, "noop"], [BOB, "solve"], [ALICE, "solve"], [BOB, "noop"],
    ] as const) {
      queued.push((await createJob(env.DB, user, type)).id);
    }
    // Several jobs may share a millisecond: give each its own time, in this order.
    await env.DB.batch(
      queued.map((id, i) => env.DB.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").bind(`2026-01-01T00:00:${String(i).padStart(2, "0")}.000Z`, id)),
    );
    const host = { name: "host-1", freeSlots: BOTH_LANES };
    const started: string[] = [];
    for (let step = 0; step < 40; step++) {
      const picked = await openDefaults.scheduler.pick(env, host, await waitingJobs());
      const claimed = await claimJob(env.DB, "host-1", ["noop", "solve"]);
      expect(picked).toBe(claimed?.id ?? null);
      if (claimed === null) {
        // Everything left waits behind running jobs: finish the oldest running one and go on.
        const finished = started.shift();
        if (finished === undefined) break;
        await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE id = ?").bind(finished).run();
        continue;
      }
      // Claims in one millisecond would tie on when a user was last served: space them out.
      await env.DB.prepare("UPDATE jobs SET claimed_at = ? WHERE id = ?")
        .bind(`2026-01-02T00:00:${String(started.length + step).padStart(2, "0")}.000Z`, claimed.id)
        .run();
      started.push(claimed.id);
    }
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued'").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("sends a user with a job running in the other lane behind the others, as today's claim does", async () => {
    const served = await createJob(env.DB, BOB, "noop");
    expect((await claimJob(env.DB, "host-1-light", ["noop"]))?.id).toBe(served.id);
    await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE id = ?").bind(served.id).run();
    const running = await createJob(env.DB, ALICE, "solve");
    expect((await claimJob(env.DB, "host-1-solve", ["solve"]))?.id).toBe(running.id);
    // Alice was never served in the light lane and her job is the older one, but she is busy.
    const hers = await createJob(env.DB, ALICE, "noop");
    const his = await createJob(env.DB, BOB, "noop");
    await env.DB.batch([
      env.DB.prepare("UPDATE jobs SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(hers.id),
      env.DB.prepare("UPDATE jobs SET created_at = '2026-01-01T00:00:01.000Z' WHERE id = ?").bind(his.id),
    ]);
    const waiting = await waitingJobs();
    expect(waiting.map((job) => job.id).sort()).toEqual([hers.id, his.id].sort());
    expect(await openDefaults.scheduler.pick(env, { name: "host-1", freeSlots: { solve: 0, light: 1 } }, waiting)).toBe(his.id);
    expect((await claimJob(env.DB, "host-1-light", ["noop"]))?.id).toBe(his.id);
  });

  it("puts a user never served first, then the user served longest ago, then the oldest job", async () => {
    const job = (id: string, over: Partial<WaitingJob>): WaitingJob => ({
      id,
      userId: id,
      type: "noop",
      lane: "light",
      queuedAt: "2026-01-01T00:00:00.000Z",
      ownerBusy: false,
      ownerServedAt: null,
      ...over,
    });
    const host = { name: "host-1", freeSlots: BOTH_LANES };
    const pick = (waiting: WaitingJob[]) => openDefaults.scheduler.pick(env, host, waiting);
    expect(await pick([])).toBeNull();
    expect(await pick([job("busy", { ownerBusy: true }), job("free", { ownerServedAt: "2026-01-01T09:00:00.000Z" })])).toBe("free");
    expect(await pick([job("served", { ownerServedAt: "2026-01-01T09:00:00.000Z" }), job("never", {})])).toBe("never");
    expect(
      await pick([job("recent", { ownerServedAt: "2026-01-01T09:00:00.000Z" }), job("long-ago", { ownerServedAt: "2026-01-01T08:00:00.000Z" })]),
    ).toBe("long-ago");
    expect(await pick([job("newer", { queuedAt: "2026-01-01T00:00:01.000Z" }), job("older", {})])).toBe("older");
    expect(await pick([job("b", {}), job("a", {})])).toBe("a");
  });

  it("picks only a job whose lane has a free slot on the host, and leaves the list as it was given", async () => {
    const light: WaitingJob = { id: "light-1", userId: ALICE, type: "noop", lane: "light", queuedAt: "2026-01-01T00:00:00.000Z", ownerBusy: false, ownerServedAt: null };
    const solve: WaitingJob = { ...light, id: "solve-1", type: "solve", lane: "solve", queuedAt: "2026-01-01T00:00:01.000Z" };
    const waiting = [solve, light];
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { solve: 1, light: 0 } }, waiting)).toBe("solve-1");
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { solve: 0, light: 2 } }, waiting)).toBe("light-1");
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { solve: 0, light: 0 } }, waiting)).toBeNull();
    expect(waiting).toEqual([solve, light]);
  });

  it("lets any host claim that holds the worker token, and none when no token is configured", async () => {
    expect(await openDefaults.scheduler.hostMayClaim(env, { name: "host-1", token: "test-worker-token" })).toBe(true);
    expect(await openDefaults.scheduler.hostMayClaim(env, { name: "host-2", token: "test-worker-token" })).toBe(true);
    expect(await openDefaults.scheduler.hostMayClaim(env, { name: "host-1", token: "test-worker-toke" })).toBe(false);
    expect(await openDefaults.scheduler.hostMayClaim(env, { name: "host-1", token: "" })).toBe(false);
    expect(await openDefaults.scheduler.hostMayClaim({ ...env, WORKER_TOKEN: undefined }, { name: "host-1", token: "" })).toBe(false);
  });

  it("reads the load from the queue counts", async () => {
    expect(await openDefaults.scheduler.load(env)).toEqual({ state: "idle", waitSeconds: {} });
    await createJob(env.DB, ALICE, "noop");
    expect(await openDefaults.scheduler.load(env)).toEqual({ state: "busy", waitSeconds: {} });
    await claimJob(env.DB, "host-1", ["noop"]);
    expect(await openDefaults.scheduler.load(env)).toEqual({ state: "busy", waitSeconds: {} });
    await createJob(env.DB, BOB, "noop");
    await setting("queue_total_cap", 1);
    expect(await openDefaults.scheduler.load(env)).toEqual({ state: "full", waitSeconds: {} });
  });

  it("reports offline while a server that needs a solver host has heard from none", async () => {
    const vps: Env = { ...env, MACHINES: "vps" };
    expect(await openDefaults.scheduler.load(vps)).toEqual({ state: "offline", waitSeconds: {} });
    await recordCheckIn(env.DB, "host-1", null);
    expect(await openDefaults.scheduler.load(vps)).toEqual({ state: "idle", waitSeconds: {} });
    await env.DB.prepare("UPDATE hosts SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-121 seconds')").run();
    expect(await openDefaults.scheduler.load(vps)).toEqual({ state: "offline", waitSeconds: {} });
    // Without a solver host to wait for (`make dev`), a silent host changes nothing.
    expect(await openDefaults.scheduler.load(env)).toEqual({ state: "idle", waitSeconds: {} });
  });
});

describe("open defaults: machines, hooks and routes", () => {
  it("starts no machine and does nothing after the fact", async () => {
    const demand = [{ lane: "solve" as const, waiting: 3, oldestWaitSeconds: 600, memoryBytes: 2 ** 34 }];
    await expect(openDefaults.provisioner.ensure(env, demand, new Date())).resolves.toBeUndefined();
    await expect(openDefaults.hooks.onUserCreated(env, BOB)).resolves.toBeUndefined();
    await expect(
      openDefaults.hooks.onJobFinished(env, { id: "j", ownerId: BOB, type: "solve", status: "succeeded", seconds: 12, host: null }),
    ).resolves.toBeUndefined();
    await expect(openDefaults.hooks.onLedgerEntry(env, { ownerId: BOB, seconds: 12, kind: "use" })).resolves.toBeUndefined();
  });

  it("mounts no route and schedules no task", () => {
    const built = buildApp(openDefaults);
    const before = built.routes.length;
    openDefaults.routes.mount(built);
    expect(built.routes.length).toBe(before);
    expect(openDefaults.routes.scheduled).toEqual([]);
  });
});

describe("open defaults: capabilities (SPEC 17.15)", () => {
  it("has everything optional off", () => {
    expect(openDefaults.capabilities(env)).toEqual({
      signIn: { providers: ["local"], challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: FEEDBACK_URL,
      links: {},
      commits: { workbench: "development" },
    } satisfies Capabilities);
  });

  it("names the sign-in provider configured and the commit deployed", () => {
    const live = openDefaults.capabilities({ ...env, AUTH_MODE: "google", CLEARFEA_COMMIT: "abc1234" });
    expect(live.signIn.providers).toEqual(["google"]);
    expect(live.commits).toEqual({ workbench: "abc1234" });
    expect(openDefaults.capabilities({ ...env, AUTH_MODE: "password" }).signIn.providers).toEqual([]);
  });
});

describe("buildWorker", () => {
  const routeTable = (built: ReturnType<typeof buildApp>) => built.routes.map((route) => `${route.method} ${route.path}`);

  it("returns the fetch and scheduled handlers", () => {
    const worker = buildWorker(openDefaults);
    expect(Object.keys(worker).sort()).toEqual(["fetch", "scheduled"]);
    expect(typeof worker.fetch).toBe("function");
    expect(typeof worker.scheduled).toBe("function");
  });

  it("answers as the Worker's main module does", async () => {
    const built = await buildWorker(openDefaults).fetch(new Request("http://localhost/api/health"), env);
    const main = await exports.default.fetch("http://localhost/api/health");
    expect(built.status).toBe(200);
    expect(await built.json()).toEqual(await main.json());
    const refused = await buildWorker(openDefaults).fetch(new Request("http://localhost/internal/jobs/claim", { method: "POST" }), env);
    expect(refused.status).toBe(401);
  });

  it("builds the routes the main module serves, in the same order, whatever extensions it is given", () => {
    const routes = routeTable(app);
    expect(routes.length).toBeGreaterThan(100);
    expect(routeTable(buildApp(openDefaults))).toEqual(routes);
    const other = { ...openDefaults, capabilities: () => ({ ...openDefaults.capabilities(env), publish: true }) };
    expect(routeTable(buildApp(other))).toEqual(routes);
  });

  it("is the package's entry, with the open defaults", () => {
    expect(apiPackage.exports).toEqual({ ".": "./src/buildWorker.ts" });
    expect(exportedDefaults).toBe(openDefaults);
  });
});
