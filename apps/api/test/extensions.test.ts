// SPDX-License-Identifier: AGPL-3.0-or-later
// The extension seam (SPEC 17.14, ADR-165, ADR-166), tested without any private code (rule 8).
// First its file (M18.1): the open defaults answer as the code they stand in for, and the Worker
// built with them is the Worker as before. Then its call sites for people and jobs (M18.2),
// against four fakes: a recording fake that sees every call, a denying fake that refuses
// sign-up and each route that queues a job in words of its own, a fake that keeps one account
// waiting, which can then read but not queue, and a hook that throws and leaves the job recorded
// and counted. Last its call sites for scheduling and machines (M18.3, ADR-167): the claim through
// `pick` against the claim statement of before, claims that race for one job, a denying
// scheduler, `GET /api/load` and the provisioner. The recording fake also mounts routes of its own
// behind the sign-in gate and grants time, both through what the package's entry exports (M19.16,
// ADR-179), as a server's own code would.
import {
  type ClaimResponse,
  type MeshResult,
  type SimulationSpec,
  type Topology,
  validateCapabilities,
  validateClaimResponse,
  validateErrorResponse,
  validateLoadResponse,
  validatePublishRequest,
  validatePublishResponse,
  validateRunResponse,
  validateSessionResponse,
  validateSimulationResponse,
  validateUsageMeter,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Hono } from "hono";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import apiPackage from "../package.json";
import { grantSeconds as ledgerGrantSeconds, listLedger } from "../src/billing/ledger";
import * as entry from "../src/buildWorker";
import {
  buildApp,
  buildWorker,
  EXTRA_ROUTE_PREFIXES,
  grantSeconds,
  LOAD_CACHE_SECONDS,
  openDefaults as exportedDefaults,
  requireUser,
  type Seam,
  type SessionEnv,
} from "../src/buildWorker";
import { recordCheckIn } from "../src/db/hosts";
import { claimJob, createJob, laneSql, storedLane } from "../src/db/jobs";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { userProject } from "../src/db/projects";
import { QUEUE_PAUSED_SQL } from "../src/db/settings";
import type { Env } from "../src/env";
import {
  type Capabilities,
  type Extensions,
  FEEDBACK_URL,
  openDefaults,
  type Scheduler,
  type Standing,
  type Verdict,
  type WaitingJob,
} from "../src/extensions";
import { app } from "../src/index";
import { HOST_REFUSED } from "../src/internal";
import { CHALLENGE_HEADER, requestMeta } from "../src/seam";
import {
  requireAccountHolder as sessionRequireAccountHolder,
  requireUser as sessionRequireUser,
  SIGNED_OUT_MESSAGE,
  STANDING_MESSAGE,
} from "../src/session";
import { CHALLENGE_COOKIE, CHALLENGE_NOT_TAKEN, MAX_REFUSAL_BYTES, nowSeconds, REFUSAL_COOKIE, seal } from "../src/session/kept";
import { NOT_INVITED_MESSAGE, notInvitedMessage, SIGN_IN_REFUSED } from "../src/session/providers";
import { READ_ONLY_MESSAGE } from "../src/session/visitor";
import { NOT_AN_EXAMPLE } from "../src/routes/visit";
import { repairSpaces } from "../src/db/spaces";

const ALICE = "00000000-0000-4000-8000-00000000a11c";
const BOB = "00000000-0000-4000-8000-000000000b0b";
const META = { ip: null, country: null, userAgent: null };
const BOTH_LANES = { standard: 1, quick: 0, light: 1 };
/** A check-in as a compute manager from before M23.1b sends it: no slot table, no image tag. */
const OLDER_MANAGER = { managerVersion: null, startedAt: null, slots: null, imageTag: null };

async function setting(name: string, value: number): Promise<void> {
  await env.DB.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
}

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM job_logs"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM jobs"),
    env.DB.prepare("DELETE FROM hosts"),
    env.DB.prepare("DELETE FROM allowed_emails"),
    env.DB.prepare("UPDATE settings SET value = 2 WHERE name = 'queue_waiting_per_user'"),
    env.DB.prepare("UPDATE settings SET value = 1 WHERE name = 'queue_running_per_user'"),
    env.DB.prepare("UPDATE settings SET value = 20 WHERE name = 'queue_total_cap'"),
    env.DB.prepare("UPDATE settings SET value = 2147483648 WHERE name = 'storage_free_bytes'"),
  ]);
  // The seed's play-money grants (ADR-080), so a mesh or run is not refused for want of funds.
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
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

  it("asks the same of a GitHub address, and refuses it in words that name GitHub (M19.8)", async () => {
    const github = (email: string, emailVerified = true) => ({ email, emailVerified, provider: "github" });
    const refused = { allow: false, status: 403, error: notInvitedMessage("github") };
    expect(refused.error).toContain("This GitHub account's address is not on this site's list of people who may sign in.");
    expect(await openDefaults.abuse.checkSignUp(env, github("Alice@ClearFEA.test"), META)).toEqual({ allow: true });
    expect(await openDefaults.abuse.checkSignUp(env, github("mallory@example.com"), META)).toEqual(refused);
    expect(await openDefaults.abuse.checkSignUp(env, github("alice@clearfea.test", false), META)).toEqual(refused);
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
 * today (`claimJob`): the queue's order is left to the scheduler. The system account's are among
 * them only while no other account's job waits in their lane (M24.9, ADR-338).
 */
async function waitingJobs(): Promise<WaitingJob[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, owner_id, type, created_at,
            EXISTS (SELECT 1 FROM jobs busy
                     WHERE busy.owner_id = candidate.owner_id AND busy.status IN ('claimed', 'running')) AS owner_busy,
            (SELECT MAX(served.claimed_at) FROM jobs served
              WHERE served.owner_id = candidate.owner_id AND served.claimed_at IS NOT NULL
                AND ${laneSql("served")} = ${laneSql("candidate")}) AS owner_served_at
       FROM jobs candidate
      WHERE status = 'queued'
        AND (SELECT COUNT(*) FROM jobs held
              WHERE held.owner_id = candidate.owner_id AND held.status IN ('claimed', 'running')
                AND ${laneSql("held")} = ${laneSql("candidate")})
            < (SELECT value FROM settings WHERE name = 'queue_running_per_user')
        AND (candidate.owner_id <> ?1 OR NOT EXISTS (
              SELECT 1 FROM jobs other WHERE other.status = 'queued' AND other.owner_id <> ?1
                AND (other.type = 'solve') = (candidate.type = 'solve')))
      ORDER BY id DESC`,
  )
    .bind(SYSTEM_ACCOUNT_ID)
    .all<{ id: string; owner_id: string; type: WaitingJob["type"]; created_at: string; owner_busy: number; owner_served_at: string | null }>();
  return results.map((row) => ({
    id: row.id,
    userId: row.owner_id,
    type: row.type,
    // Jobs made here with createJob: each in the lane its type gives it (M23.2a), with no run behind it.
    lane: storedLane(row.type),
    estimateSeconds: null,
    memoryBytes: null,
    queuedAt: row.created_at,
    ownerBusy: row.owner_busy === 1,
    ownerServedAt: row.owner_served_at,
  }));
}

describe("open defaults: scheduling", () => {
  it("admits every job: the queue limits are applied before the seam is asked", async () => {
    const job = { userId: BOB, type: "solve" as const, lane: "standard" as const, estimateSeconds: 86400, memoryBytes: 2 ** 40 };
    expect(await openDefaults.scheduler.admit(env, job)).toEqual({ allow: true });
  });

  it("picks the job that today's claim takes, at every step of a mixed queue", async () => {
    // Two users, both lanes, and a user allowed two jobs at once, so that a busy user's job is
    // also among the candidates and has to go behind the others; and the system account's jobs,
    // queued first, which wait while either user's job waits in their lane (M24.9).
    await setting("queue_running_per_user", 2);
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')")
      .bind(SYSTEM_ACCOUNT_ID)
      .run();
    const queued: string[] = [];
    for (const [user, type] of [
      [SYSTEM_ACCOUNT_ID, "noop"], [SYSTEM_ACCOUNT_ID, "solve"],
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
    expect(await openDefaults.scheduler.pick(env, { name: "host-1", freeSlots: { standard: 0, quick: 0, light: 1 } }, waiting)).toBe(his.id);
    expect((await claimJob(env.DB, "host-1-light", ["noop"]))?.id).toBe(his.id);
  });

  it("puts a user never served first, then the user served longest ago, then the oldest job", async () => {
    const job = (id: string, over: Partial<WaitingJob>): WaitingJob => ({
      id,
      userId: id,
      type: "noop",
      lane: "light",
      estimateSeconds: null,
      memoryBytes: null,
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
    const light: WaitingJob = {
      id: "light-1",
      userId: ALICE,
      type: "noop",
      lane: "light",
      estimateSeconds: null,
      memoryBytes: null,
      queuedAt: "2026-01-01T00:00:00.000Z",
      ownerBusy: false,
      ownerServedAt: null,
    };
    const solve: WaitingJob = { ...light, id: "solve-1", type: "solve", lane: "standard", estimateSeconds: 200, memoryBytes: 2 ** 30, queuedAt: "2026-01-01T00:00:01.000Z" };
    const waiting = [solve, light];
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { standard: 1, quick: 0, light: 0 } }, waiting)).toBe("solve-1");
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { standard: 0, quick: 0, light: 2 } }, waiting)).toBe("light-1");
    expect(await openDefaults.scheduler.pick(env, { name: "h", freeSlots: { standard: 0, quick: 0, light: 0 } }, waiting)).toBeNull();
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

  it("reports offline once a host has checked in and none has for host_silent_seconds, whatever MACHINES says", async () => {
    const vps: Env = { ...env, MACHINES: "vps" };
    // No host has ever checked in (a developer's worker container): never offline (M23.1a, ADR-321 reading 5).
    expect(await openDefaults.scheduler.load(vps)).toEqual({ state: "idle", waitSeconds: {} });
    await recordCheckIn(env.DB, "host-1", OLDER_MANAGER);
    expect(await openDefaults.scheduler.load(vps)).toEqual({ state: "idle", waitSeconds: {} });
    await env.DB.prepare("UPDATE hosts SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-121 seconds')").run();
    expect(await openDefaults.scheduler.load(vps)).toEqual({ state: "offline", waitSeconds: {} });
    // The same where no MACHINES is set: a host checked in, so the server waits for one.
    expect(await openDefaults.scheduler.load(env)).toEqual({ state: "offline", waitSeconds: {} });
    await env.DB.prepare("DELETE FROM hosts").run();
  });
});

describe("open defaults: machines, hooks and routes", () => {
  it("starts no machine and does nothing after the fact", async () => {
    const demand = [{ lane: "standard" as const, waiting: 3, oldestWaitSeconds: 600, memoryBytes: 2 ** 34 }];
    await expect(openDefaults.provisioner.ensure(env, demand, new Date())).resolves.toBeUndefined();
    await expect(openDefaults.hooks.onUserCreated(env, BOB)).resolves.toBeUndefined();
    await expect(
      openDefaults.hooks.onJobFinished(env, { id: "j", ownerId: BOB, type: "solve", status: "succeeded", seconds: 12, host: null }),
    ).resolves.toBeUndefined();
    await expect(openDefaults.hooks.onLedgerEntry(env, { ownerId: BOB, seconds: 12, kind: "use" })).resolves.toBeUndefined();
    // An account's deletion (M24.12, ADR-288): its call sites are tried in deletionNotices.test.ts.
    await expect(
      openDefaults.hooks.onAccountDeletion(env, { moment: "deleted", userId: BOB, at: "2026-12-16T03:00:00.000Z", email: "bob@example.test" }),
    ).resolves.toBeUndefined();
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

  it("serves the examples to visitors: the list and an example's routes answer without a sign-in (M19.7a)", async () => {
    const list = await call(app, "GET", "/api/examples");
    expect([list.status, await list.json()]).toEqual([200, { examples: [] }]);
    // No such example: the visitor routes' own answer, not a sign-in's.
    const run = await call(app, "GET", "/api/visit/no-such-example/run");
    expect([run.status, await errorOf(run)]).toEqual([404, NOT_AN_EXAMPLE]);
    // Read-only, whoever asks.
    const write = await call(app, "POST", "/api/visit/no-such-example/run", { json: {} });
    expect([write.status, write.headers.get("Allow"), await errorOf(write)]).toEqual([405, "GET, HEAD", READ_ONLY_MESSAGE]);
  });

  it("names the sign-in provider configured and the commit deployed", () => {
    const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
    const live = openDefaults.capabilities({ ...env, AUTH_MODE: "google", ...google, CLEARFEA_COMMIT: "abc1234" });
    expect(live.signIn.providers).toEqual(["google"]);
    expect(live.commits).toEqual({ workbench: "abc1234" });
    expect(openDefaults.capabilities({ ...env, AUTH_MODE: "password" }).signIn.providers).toEqual([]);
  });

  it("lists each provider whose client id and secret are both set, and only those (M19.8)", () => {
    const providers = (more: Partial<Env>) => openDefaults.capabilities({ ...env, AUTH_MODE: "google", ...more }).signIn.providers;
    const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
    const github = { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" };
    expect(providers({ ...google, ...github })).toEqual(["google", "github"]);
    expect(providers(github)).toEqual(["github"]);
    // Half a client, or a blank value, is not a provider.
    expect(providers({ ...google, GITHUB_CLIENT_ID: "id" })).toEqual(["google"]);
    expect(providers({ ...github, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "  " })).toEqual(["github"]);
    expect(providers({})).toEqual([]);
    // The local password form stays the local mode's, whatever clients are set.
    expect(openDefaults.capabilities({ ...env, AUTH_MODE: undefined, ...github }).signIn.providers).toEqual(["local"]);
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

  it("hands a server's own code the sign-in gates and grantSeconds as they are, and nothing else (M19.16)", () => {
    // Every value the entry exports; its types are checked where the recording fake uses them.
    expect(Object.keys(entry).sort()).toEqual([
      "EXTRA_ROUTE_PREFIXES",
      "LOAD_CACHE_SECONDS",
      "buildApp",
      "buildWorker",
      "grantSeconds",
      "openDefaults",
      "requireAccountHolder",
      "requireUser",
    ]);
    // The same functions this repository's routes use, not copies or wrappers.
    expect(entry.requireUser).toBe(sessionRequireUser);
    expect(entry.requireAccountHolder).toBe(sessionRequireAccountHolder);
    expect(entry.grantSeconds).toBe(ledgerGrantSeconds);
  });
});

// The call sites for people and jobs (M18.2, ADR-166).

const TOKEN = "test-worker-token";
/** The hash stored with the fixture's geometry: any 64 hexadecimal digits. */
const HASH = "ab".repeat(32);

type Built = ReturnType<typeof buildApp>;

interface CallOptions {
  json?: unknown;
  raw?: BodyInit;
  cookie?: string;
  token?: string;
  headers?: Record<string, string>;
  config?: Env;
}

/**
 * One request to an app built with a set of extensions, with an execution context as the
 * Worker has one, so hooks go through `waitUntil`; the answer is returned once they are done.
 */
async function call(built: Built, method: string, path: string, options: CallOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const body = options.json !== undefined ? JSON.stringify(options.json) : options.raw;
  if (typeof body === "string") headers["Content-Length"] = String(new TextEncoder().encode(body).byteLength);
  const ctx = createExecutionContext();
  const request = new Request(`http://localhost${path}`, { method, headers, body, redirect: "manual" });
  const response = await built.fetch(request, options.config ?? env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

const errorOf = async (response: Response) => (await response.json<{ error: string }>()).error;

/** Signs a seeded test user in with the open build; the cookie is good for every build, which share the session secret. */
async function signIn(login: string): Promise<string> {
  const response = await call(app, "POST", "/api/session", { json: { login, password: `${login}-local` } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

interface Noted {
  name: string;
  /** The arguments after `env`. */
  args: unknown[];
}

const ALLOW: Verdict = { allow: true };

/** What the recording fake's own grant gives, and in whose name (M19.16). */
const FAKE_GRANT = { seconds: 90, reason: "A test server's own rule gave this time.", actor: "test-server-rule" };

/**
 * What the recording fake's own Publish route answers (M22.5b): a test server's words and the
 * address of its own page; and the run it refuses, with its words and a time.
 */
const FAKE_PUBLISHED = { message: "This test server has your run. Its own page asks the rest.", url: "/published/next" };
const FAKE_UNPUBLISHABLE = "run-this-test-server-refuses";
const FAKE_PUBLISH_REFUSED = "This test server publishes one run a day for an account.";

/**
 * The recording fake: every interface of the seam answering as the open defaults do, with each
 * call noted. It also mounts a route under each allowed prefix and schedules two tasks. Two more
 * routes use only what the package's entry exports, as a server's own code does (M19.16):
 * `GET /api/x/me` answers the signed-in user's id behind `requireUser`, and `POST /api/x/grant`
 * gives the signed-in user time through `grantSeconds`, with the fake as the seam. Its
 * capabilities say `publish`, so it mounts the route that capability names (M22.5b, ADR-344):
 * `POST /api/x/publish` behind `requireUser`, noting who asked and for which run.
 */
function recording(): { ext: Extensions; calls: Noted[]; names: () => string[]; of: (name: string) => unknown[][] } {
  const calls: Noted[] = [];
  const noted = <T extends object>(group: string, methods: T): T =>
    Object.fromEntries(
      Object.entries(methods).map(([name, method]) => [
        name,
        (...args: unknown[]) => {
          calls.push({ name: `${group}.${name}`, args: args.slice(1) });
          return (method as (...given: unknown[]) => unknown)(...args);
        },
      ]),
    ) as T;
  const ext: Extensions = {
    abuse: noted("abuse", openDefaults.abuse),
    entitlements: noted("entitlements", openDefaults.entitlements),
    scheduler: noted("scheduler", openDefaults.scheduler),
    provisioner: noted("provisioner", openDefaults.provisioner),
    hooks: noted("hooks", openDefaults.hooks),
    routes: {
      mount(extra) {
        calls.push({ name: "routes.mount", args: [] });
        extra.get("/api/x/ping", (c) => c.json({ from: "extension" }));
        extra.get("/api/admin/x/ping", (c) => c.json({ from: "extension", admin: true }));
        extra.post("/webhooks/ping", (c) => c.json({ from: "extension", webhook: true }));
        extra.get("/api/x/me", requireUser, (c) => c.json({ userId: c.var.userId }));
        const own = new Hono<SessionEnv>();
        own.post("/", requireUser, async (c) => {
          const seam: Seam = { ext, waitUntil: (work) => c.executionCtx.waitUntil(work) };
          const { seconds, reason, actor } = FAKE_GRANT;
          return c.json(await grantSeconds(c.env.DB, c.var.userId, seconds, reason, actor, { env: c.env, seam }));
        });
        extra.route("/api/x/grant", own);
        const publish = new Hono<SessionEnv>();
        publish.post("/", requireUser, async (c) => {
          const asked = validatePublishRequest(await c.req.json().catch(() => null));
          if (!asked.ok) return c.json({ error: "This test server needs the run's id to publish it." }, 400);
          calls.push({ name: "routes.publish", args: [c.var.userId, asked.value.runId] });
          if (asked.value.runId === FAKE_UNPUBLISHABLE) return c.json({ error: FAKE_PUBLISH_REFUSED, retryAt: RETRY_AT }, 429);
          return c.json(FAKE_PUBLISHED);
        });
        extra.route("/api/x/publish", publish);
      },
      scheduled: [
        { cron: "*/5 * * * *", run: async (_env, at) => void calls.push({ name: "routes.scheduled", args: ["*/5 * * * *", at] }) },
        { cron: "0 3 * * *", run: async (_env, at) => void calls.push({ name: "routes.scheduled", args: ["0 3 * * *", at] }) },
      ],
    },
    capabilities(given) {
      calls.push({ name: "capabilities", args: [] });
      return { ...openDefaults.capabilities(given), publish: true, links: { status: "https://status.example" } };
    },
  };
  return {
    ext,
    calls,
    names: () => calls.map((noted) => noted.name),
    of: (name) => calls.filter((noted) => noted.name === name).map((noted) => noted.args),
  };
}

/** The words of the denying fake: a server's own, found nowhere in this repository. */
const DENIED = {
  signUp: "Sign-ups are closed on this test server until Monday.",
  job: "This test server takes no more work from your account today.",
  run: "This test server has no solver time left for your account.",
  admit: "This test server is not taking work at the moment.",
};
/** Two years from when the file is loaded, so that its Retry-After is over a year on any date (M24.42). */
const RETRY_AT = new Date(Date.now() + 2 * 365 * 86_400_000).toISOString();

/**
 * A scheduler that refuses everything (M18.3): every job at `admit`, every host at
 * `hostMayClaim`; it picks nothing and says the solver is offline.
 */
const denyingScheduler: Scheduler = {
  admit: async () => ({ allow: false, status: 503, error: DENIED.admit }),
  pick: async () => null,
  hostMayClaim: async () => false,
  load: async () => ({ state: "offline", waitSeconds: {} }),
};

/**
 * The denying fake: sign-up, every job and every host refused in its own words, with its own
 * status and retry time; and no examples for visitors (M19.7a, `visitorExamples` off).
 */
const denying: Extensions = {
  ...openDefaults,
  capabilities: (given) => ({ ...openDefaults.capabilities(given), visitorExamples: false }),
  abuse: {
    checkSignUp: async () => ({ allow: false, status: 403, error: DENIED.signUp }),
    checkJob: async () => ({ allow: false, status: 429, error: DENIED.job, retryAt: RETRY_AT }),
  },
  scheduler: denyingScheduler,
};

/** A fake that gives one account a standing, with or without words of its own; everyone else is active. */
function withStanding(userId: string, standing: Standing, message?: string): Extensions {
  return {
    ...openDefaults,
    entitlements: {
      ...openDefaults.entitlements,
      standing: async (_env, asked) => (asked === userId ? { standing, ...(message !== undefined && { message }) } : { standing: "active" }),
    },
  };
}
const WAITING_WORDS = "Your place on this test server's waiting list is 12. You can look around until it is your turn.";

/** A fake whose hooks throw. */
const throwing: Extensions = {
  ...openDefaults,
  hooks: {
    ...openDefaults.hooks,
    onUserCreated: async () => {
      throw new Error("onUserCreated failed in the fake");
    },
    onJobFinished: async () => {
      throw new Error("onJobFinished failed in the fake");
    },
    onLedgerEntry: async () => {
      throw new Error("onLedgerEntry failed in the fake");
    },
  },
};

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

const MESH_RESULT: MeshResult = {
  order: 2,
  nodes: 7108,
  elements: 4000,
  surfaceTriangles: 1720,
  quality: { shapeMin: 0.2, shapeMean: 0.7, shapeHistogram: [0, 0, 10, 90, 300, 600, 1000, 1200, 700, 100], jacobianMin: 0.9 },
  software: { gmsh: "4.15.2", occt: "7.8.1" },
};

/** A ready geometry of alice's with its topology stored and, unless told otherwise, the hash of its file. */
async function geometryRow(sha256: string | null = HASH): Promise<string> {
  const made = await userProject(env.DB, ALICE);
  if (made === null) throw new Error("The user's project was not made.");
  const projectId = made.id;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, sha256, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'bracket.step', 100, ?, 'ready', 'mm', 0.001, 'mm', 0.5, 1, 3)`,
  )
    .bind(id, ALICE, projectId, sha256)
    .run();
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  await env.FILES.put(`owners/${ALICE}/geometries/${id}/topology.json`, JSON.stringify(TOPOLOGY));
  await env.FILES.put(`owners/${ALICE}/geometries/${id}/model.step`, "ISO-10303-21;");
  return id;
}

/** A simulation of alice's on the geometry, with the fixture's setup, made with the open build. */
async function simulationOn(geometryId: string, cookie: string, size: SimulationSpec["mesh"]["size"] = fixture.mesh.size): Promise<string> {
  const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId, mesh: { size } };
  const response = await call(app, "POST", "/api/simulations", { json: { geometryId, name: "Static structural", spec }, cookie });
  expect(response.status).toBe(201);
  const body = validateSimulationResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.simulation.id;
}

async function claim(built: Built, type: "mesh" | "solve" | "noop", workerId = "w1"): Promise<ClaimResponse["job"]> {
  const response = await call(built, "POST", "/internal/jobs/claim", { json: { workerId, jobTypes: [type] }, token: TOKEN });
  expect(response.status).toBe(200);
  const body = validateClaimResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

/** Plays the worker for the waiting mesh job: claims it, stores both outputs and reports success after 2.5 s on the machine. */
async function finishMesh(built: Built, workerId = "w1"): Promise<{ job: ClaimResponse["job"]; done: Response }> {
  const job = await claim(built, "mesh", workerId);
  for (const name of ["mesh.bin", "display.bin"]) {
    const url = new URL(job.transfers.find((t) => t.name === name && t.direction === "upload")?.url ?? "");
    const put = await call(built, "PUT", url.pathname + url.search, { raw: `${name} content`, token: TOKEN });
    expect(put.status).toBe(200);
  }
  const done = await call(built, "POST", `/internal/jobs/${job.id}/complete`, {
    json: { workerId, metering: { billableMs: 2500 }, status: "succeeded", result: MESH_RESULT },
    token: TOKEN,
  });
  return { job, done };
}

/** Marks a run and its solve job as solved, as the worker's completion would. */
async function markSolved(runId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ? AND type = 'solve'").bind(runId),
    env.DB.prepare("UPDATE runs SET status = 'succeeded' WHERE id = ?").bind(runId),
  ]);
}

async function runOf(response: Response) {
  const body = validateRunResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.run;
}

const STEP_FILE = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
/** A prep recipe with no steps: the model as imported (M20.3c). */
const RECIPE = { version: 1, steps: [] };

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Alice's work in the state where each of the seven routes that queue a job would queue one:
 * a geometry with a meshed, solved simulation (run, rerun, report), a second simulation on it
 * without a mesh (mesh) and a geometry no simulation uses (unit). Built with the open build.
 */
async function jobRoutes(cookie: string, headers: Record<string, string> = {}) {
  await setting("queue_waiting_per_user", 50);
  const geometryId = await geometryRow();
  const meshed = await simulationOn(geometryId, cookie);
  expect((await call(app, "POST", `/api/simulations/${meshed}/mesh`, { cookie })).status).toBe(201);
  expect((await finishMesh(app)).done.status).toBe(200);
  const first = await call(app, "POST", `/api/simulations/${meshed}/runs`, { cookie });
  expect(first.status).toBe(201);
  const runId = (await runOf(first)).id;
  await markSolved(runId);
  // A different mesh size, or the first simulation's mesh would be reused and no job queued (ADR-047).
  const unmeshed = await simulationOn(geometryId, cookie, { value: 7, unit: "mm" });
  const spare = await geometryRow();
  return {
    meshed,
    runId,
    routes: [
      { name: "POST /api/jobs", type: "noop", send: (built: Built) => call(built, "POST", "/api/jobs", { cookie, headers, json: { type: "noop" } }) },
      {
        name: "POST /api/geometries",
        type: "import",
        send: (built: Built) => call(built, "POST", "/api/geometries?name=part.step", { cookie, headers, raw: STEP_FILE }),
      },
      {
        name: "POST /api/geometries/:id/unit",
        type: "import",
        send: (built: Built) => call(built, "POST", `/api/geometries/${spare}/unit`, { cookie, headers, json: { unit: "m" } }),
      },
      // A prep recipe, previewed and applied: prepare jobs in the light lane, not metered (M20.3c).
      {
        name: "POST /api/geometries/:id/preparations/preview",
        type: "prepare",
        send: (built: Built) => call(built, "POST", `/api/geometries/${geometryId}/preparations/preview`, { cookie, headers, json: { recipe: RECIPE } }),
      },
      {
        name: "POST /api/geometries/:id/preparations",
        type: "prepare",
        send: (built: Built) => call(built, "POST", `/api/geometries/${geometryId}/preparations`, { cookie, headers, json: { recipe: RECIPE } }),
      },
      { name: "POST /api/simulations/:id/mesh", type: "mesh", send: (built: Built) => call(built, "POST", `/api/simulations/${unmeshed}/mesh`, { cookie, headers }) },
      { name: "POST /api/simulations/:id/runs", type: "solve", send: (built: Built) => call(built, "POST", `/api/simulations/${meshed}/runs`, { cookie, headers }) },
      { name: "POST /api/runs/:id/rerun", type: "solve", send: (built: Built) => call(built, "POST", `/api/runs/${runId}/rerun`, { cookie, headers }) },
      { name: "POST /api/runs/:id/report", type: "report", send: (built: Built) => call(built, "POST", `/api/runs/${runId}/report`, { cookie, headers }) },
    ],
  };
}

async function jobCount(): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>())?.n ?? 0;
}

// Google sign-in, with Google's token endpoint answered here (as in googleSignIn.test.ts).

const GOOGLE: Env = {
  ...env,
  AUTH_MODE: "google",
  BETTER_AUTH_SECRET: "test-better-auth-secret-0123456789abcdef0123456789",
  BETTER_AUTH_URL: "http://localhost",
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
};

let googleAccount = { sub: "", email: "", verified: true };
const realFetch = globalThis.fetch;

beforeAll(() => {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://oauth2.googleapis.com/token")) return realFetch(input, init);
    const claims = {
      iss: "https://accounts.google.com",
      aud: GOOGLE.GOOGLE_CLIENT_ID,
      sub: googleAccount.sub,
      email: googleAccount.email,
      email_verified: googleAccount.verified,
      name: "Test Person",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    return Response.json({
      access_token: "access",
      token_type: "Bearer",
      expires_in: 3600,
      scope: "openid email profile",
      id_token: `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}.signature`,
    });
  });
});

afterEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_sessions"),
    env.DB.prepare("DELETE FROM auth_accounts"),
    env.DB.prepare("DELETE FROM auth_verifications"),
    env.DB.prepare("DELETE FROM ledger_entries WHERE owner_id IN (SELECT id FROM users WHERE email LIKE '%@seam.test')"),
    env.DB.prepare("DELETE FROM users WHERE email LIKE '%@seam.test'"),
    env.DB.prepare("DELETE FROM events"),
  ]);
});

/** Where a sign-in with Google ended, and the cookies each step set (M22.1b). */
interface GoogleSignIn {
  location: URL;
  /** The cookies the browser holds after the callback, as a `Cookie` header. */
  cookie: string;
  /** The provider's address the start answered with. */
  providerAddress: string;
  /** The `Set-Cookie` values of the start and of the callback. */
  started: string[];
  ended: string[];
}

/**
 * Signs in with Google as a browser does, at an app built with a set of extensions: the start,
 * then Google's redirect back with a code. Returns where the callback sent the browser and the
 * cookies it set. `challenge` is sent as the sign-in screen sends a bot-check's token, with the
 * start (M22.1b); `carried` puts cookies in the browser between the start and the callback, given
 * the sign-in's `state`, as a copied or forged cookie would be.
 */
async function signInWithGoogle(
  built: Built,
  email: string,
  headers: Record<string, string> = {},
  options: { challenge?: string; carried?: (state: string) => Promise<Record<string, string>> } = {},
): Promise<GoogleSignIn> {
  googleAccount = { sub: `g-${email}`, email, verified: true };
  const jar = new Map<string, string>();
  const remember = (response: Response) => {
    for (const header of response.headers.getSetCookie()) {
      const [pair = ""] = header.split(";");
      const at = pair.indexOf("=");
      if (pair.slice(at + 1) === "" || /max-age=0/i.test(header)) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
  };
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const start = await call(built, "POST", "/api/auth/sign-in/social", {
    config: GOOGLE,
    headers: { Origin: "http://localhost", ...(options.challenge !== undefined && { [CHALLENGE_HEADER]: options.challenge }) },
    json: { provider: "google", callbackURL: "/app", errorCallbackURL: "/app" },
  });
  expect(start.status, await start.clone().text()).toBe(200);
  remember(start);
  const providerAddress = (await start.json<{ url: string }>()).url;
  const state = new URL(providerAddress).searchParams.get("state") ?? "";
  for (const [name, value] of Object.entries((await options.carried?.(state)) ?? {})) jar.set(name, value);
  const callback = await call(built, "GET", `/api/auth/callback/google?code=test-code&state=${encodeURIComponent(state)}`, {
    config: GOOGLE,
    cookie: cookie(),
    headers: { Origin: "http://localhost", ...headers },
  });
  expect(callback.status, await callback.clone().text()).toBe(302);
  remember(callback);
  return {
    location: new URL(callback.headers.get("Location") ?? "", "http://localhost"),
    cookie: cookie(),
    providerAddress,
    started: start.headers.getSetCookie(),
    ended: callback.headers.getSetCookie(),
  };
}

/** The `Set-Cookie` values of one cookie of the API's own (session/kept.ts). */
const setCookiesOf = (name: string, values: string[]) => values.filter((value) => value.startsWith(`${name}=`));

/** A `Cookie` header without one cookie, as a browser holds it once an answer has cleared it. */
const without = (cookie: string, name: string) =>
  cookie
    .split("; ")
    .filter((pair) => !pair.startsWith(`${name}=`))
    .join("; ");

const userCount = async (email: string) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE email = ?").bind(email).first<{ n: number }>())?.n ?? 0;

describe("requestMeta", () => {
  it("reads who is asking from the request, and says nothing where the request says nothing", () => {
    const request = new Request("http://localhost/", {
      headers: { "CF-Connecting-IP": "203.0.113.7", "CF-IPCountry": "IN", "User-Agent": "TestBrowser/1.0", [CHALLENGE_HEADER]: "token-123" },
    });
    expect(requestMeta(request)).toEqual({ ip: "203.0.113.7", country: "IN", userAgent: "TestBrowser/1.0", challengeToken: "token-123" });
    expect(requestMeta(new Request("http://localhost/"))).toEqual(META);
    expect(requestMeta(null)).toEqual(META);
    expect(requestMeta(undefined)).toEqual(META);
  });

  it("takes the country from Cloudflare's own record of the request before the header", () => {
    const request = new Request("http://localhost/", { headers: { "CF-IPCountry": "IN" }, cf: { country: "DE" } });
    expect(requestMeta(request).country).toBe("DE");
  });

  it("takes a token given in place of the header, as a provider's callback gives the one kept for it (M22.1b)", () => {
    const request = new Request("http://localhost/", { headers: { "User-Agent": "TestBrowser/1.0", [CHALLENGE_HEADER]: "from-a-header" } });
    expect(requestMeta(request, "kept-token")).toEqual({ ...META, userAgent: "TestBrowser/1.0", challengeToken: "kept-token" });
    // Null is none, whatever the header says: the callback had none kept for it.
    expect(requestMeta(request, null)).toEqual({ ...META, userAgent: "TestBrowser/1.0" });
    expect(requestMeta(request).challengeToken).toBe("from-a-header");
  });
});

describe("the recording fake sees every call (SPEC 17.14 rule 8)", () => {
  const ASKING = { "CF-Connecting-IP": "203.0.113.7", "CF-IPCountry": "IN", "User-Agent": "TestBrowser/1.0" };
  const ASKED = { ip: "203.0.113.7", country: "IN", userAgent: "TestBrowser/1.0" };

  it("a sign-up asks checkSignUp with who is asking, then the standing, then tells onUserCreated", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('newcomer@seam.test')").run();
    const { location, cookie } = await signInWithGoogle(built, "newcomer@seam.test", ASKING);
    expect(location.searchParams.get("error")).toBeNull();

    const person = { email: "newcomer@seam.test", emailVerified: true, provider: "google" };
    const user = await env.DB.prepare("SELECT id FROM users WHERE email = 'newcomer@seam.test'").first<{ id: string }>();
    // Once for the account, once for the session it then starts, as the allowlist was asked before the seam.
    expect(seen.of("abuse.checkSignUp")).toEqual([
      [person, ASKED],
      [person, ASKED],
    ]);
    expect(seen.of("entitlements.standing")).toEqual([[user?.id]]);
    expect(seen.of("hooks.onUserCreated")).toEqual([[user?.id]]);
    expect(seen.names().indexOf("abuse.checkSignUp")).toBeLessThan(seen.names().indexOf("hooks.onUserCreated"));

    // The session the sign-up started is the account's own, and each request asks its standing again.
    const session = await call(built, "GET", "/api/session", { config: GOOGLE, cookie });
    const body = validateSessionResponse(await session.json());
    expect(body.ok && body.value.user).toMatchObject({ login: "newcomer@seam.test", standing: "active" });
    expect(seen.of("entitlements.standing")).toEqual([[user?.id], [user?.id]]);
    // A second sign-in creates no account: the address and the standing are asked again, the hook is not told.
    await signInWithGoogle(built, "newcomer@seam.test", ASKING);
    expect(seen.of("abuse.checkSignUp")).toHaveLength(3);
    expect(seen.of("hooks.onUserCreated")).toHaveLength(1);
  });

  it("hands checkSignUp the bot-check token the start of a sign-in carried, for the account it makes, and none where none was sent (M22.1b)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('checked@seam.test'), ('unchecked@seam.test')").run();
    const checked = { email: "checked@seam.test", emailVerified: true, provider: "google" };
    const unchecked = { ...checked, email: "unchecked@seam.test" };

    const flow = await signInWithGoogle(built, "checked@seam.test", ASKING, { challenge: "token-from-the-widget" });
    expect(flow.location.searchParams.get("error")).toBeNull();
    // The account about to be made is asked with the token; the session it then starts without,
    // so the token serves the one check it was sent for (ADR-323 reading 2).
    expect(seen.of("abuse.checkSignUp")).toEqual([
      [checked, { ...ASKED, challengeToken: "token-from-the-widget" }],
      [checked, ASKED],
    ]);
    // Kept in a cookie of the API's own: no script reads it, it goes back only to the providers'
    // callbacks, for ten minutes, and the callback clears it. It never goes through an address.
    expect(setCookiesOf(CHALLENGE_COOKIE, flow.started)).toEqual([
      expect.stringMatching(/^clearfea\.challenge=v1\.\d+\.[\w-]+\.[\w-]+\.[\w-]+; Path=\/api\/auth\/callback; Max-Age=600; HttpOnly; SameSite=Lax$/),
    ]);
    expect(setCookiesOf(CHALLENGE_COOKIE, flow.ended)).toEqual(["clearfea.challenge=; Path=/api/auth/callback; Max-Age=0; HttpOnly; SameSite=Lax"]);
    expect(flow.providerAddress).not.toContain("token-from-the-widget");
    expect(flow.location.href).not.toContain("token-from-the-widget");

    // A start without a token: none is given, and none kept before is left behind.
    seen.calls.length = 0;
    const plain = await signInWithGoogle(built, "unchecked@seam.test", ASKING);
    expect(seen.of("abuse.checkSignUp")).toEqual([
      [unchecked, ASKED],
      [unchecked, ASKED],
    ]);
    expect(setCookiesOf(CHALLENGE_COOKIE, plain.started)).toEqual(["clearfea.challenge=; Path=/api/auth/callback; Max-Age=0; HttpOnly; SameSite=Lax"]);

    // A returning person's token is dropped unused: no account is made, so no check is given it.
    seen.calls.length = 0;
    await signInWithGoogle(built, "checked@seam.test", ASKING, { challenge: "another-token" });
    expect(seen.of("abuse.checkSignUp")).toEqual([[checked, ASKED]]);
    expect(seen.of("hooks.onUserCreated")).toEqual([]);
  });

  it("gives a kept token to the sign-in it was sent with alone, within its ten minutes, and only if the API wrote it (M22.1b)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    const addresses = ["first", "copied", "late", "forged", "in-time"].map((name) => `${name}@seam.test`);
    await env.DB.batch(addresses.map((email) => env.DB.prepare("INSERT INTO allowed_emails (email) VALUES (?)").bind(email)));
    const secret = GOOGLE.BETTER_AUTH_SECRET ?? "";
    const tokenGiven = () => (seen.of("abuse.checkSignUp")[0]?.[1] as { challengeToken?: string } | undefined)?.challengeToken;
    const cookieValue = (cookie: string) => cookie.slice(cookie.indexOf("=") + 1, cookie.indexOf(";"));

    const first = await signInWithGoogle(built, "first@seam.test", {}, { challenge: "token-1" });
    expect(tokenGiven()).toBe("token-1");
    const kept = cookieValue(setCookiesOf(CHALLENGE_COOKIE, first.started)[0] ?? "");

    // Its cookie, copied and sent with another sign-in, is not that sign-in's: no token.
    seen.calls.length = 0;
    await signInWithGoogle(built, "copied@seam.test", {}, { carried: async () => ({ [CHALLENGE_COOKIE]: kept }) });
    expect(seen.of("abuse.checkSignUp")).toHaveLength(2);
    expect(tokenGiven()).toBeUndefined();

    // One kept for this sign-in but past its ten minutes is not given, nor one the API did not write.
    seen.calls.length = 0;
    await signInWithGoogle(built, "late@seam.test", {}, {
      carried: async (state) => ({ [CHALLENGE_COOKIE]: await seal(secret, "challenge", nowSeconds() - 1, [state, "token-late"]) }),
    });
    expect(tokenGiven()).toBeUndefined();
    seen.calls.length = 0;
    await signInWithGoogle(built, "forged@seam.test", {}, {
      carried: async (state) => ({ [CHALLENGE_COOKIE]: await seal("another-secret-0123456789abcdef0123456789", "challenge", nowSeconds() + 600, [state, "token-forged"]) }),
    });
    expect(tokenGiven()).toBeUndefined();
    // The same made in time with the API's secret is given: the two above were refused for their end and their maker.
    seen.calls.length = 0;
    await signInWithGoogle(built, "in-time@seam.test", {}, {
      carried: async (state) => ({ [CHALLENGE_COOKIE]: await seal(secret, "challenge", nowSeconds() + 600, [state, "token-in-time"]) }),
    });
    expect(tokenGiven()).toBe("token-in-time");
  });

  it("leaves a token kept for another sign-in to that sign-in's own callback: two tabs, or a link to a callback (M22.1b)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('tabs@seam.test')").run();
    const jar = new Map<string, string>();
    const remember = (response: Response) => {
      for (const header of response.headers.getSetCookie()) {
        const [pair = ""] = header.split(";");
        const name = pair.slice(0, pair.indexOf("="));
        const value = pair.slice(pair.indexOf("=") + 1);
        if (value === "" || /max-age=0/i.test(header)) jar.delete(name);
        else jar.set(name, value);
      }
    };
    const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const start = async (token: string) => {
      const answer = await call(built, "POST", "/api/auth/sign-in/social", {
        config: GOOGLE,
        cookie: cookie(),
        headers: { Origin: "http://localhost", [CHALLENGE_HEADER]: token },
        json: { provider: "google", callbackURL: "/app", errorCallbackURL: "/app" },
      });
      remember(answer);
      return new URL((await answer.json<{ url: string }>()).url).searchParams.get("state") ?? "";
    };
    const first = await start("token-first");
    const second = await start("token-second");
    // The first tab's callback ends on the sign-in module's own state, and a link to a callback of
    // no provider ends at once; neither clears the second sign-in's token.
    googleAccount = { sub: "g-tabs", email: "tabs@seam.test", verified: true };
    for (const path of [`/api/auth/callback/google?code=test-code&state=${first}`, "/api/auth/callback/nothing?code=x&state=y"]) {
      const answer = await call(built, "GET", path, { config: GOOGLE, cookie: cookie() });
      expect(setCookiesOf(CHALLENGE_COOKIE, answer.headers.getSetCookie())).toEqual([]);
      remember(answer);
    }
    expect(seen.of("abuse.checkSignUp")).toEqual([]);
    const ended = await call(built, "GET", `/api/auth/callback/google?code=test-code&state=${second}`, { config: GOOGLE, cookie: cookie() });
    expect(new URL(ended.headers.get("Location") ?? "", "http://localhost").searchParams.get("error")).toBeNull();
    expect((seen.of("abuse.checkSignUp")[0]?.[1] as { challengeToken?: string } | undefined)?.challengeToken).toBe("token-second");
    expect(setCookiesOf(CHALLENGE_COOKIE, ended.headers.getSetCookie())).toEqual(["clearfea.challenge=; Path=/api/auth/callback; Max-Age=0; HttpOnly; SameSite=Lax"]);
  });

  it("refuses a start whose header is not a token, before the provider is asked (M22.1b)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    for (const header of ["x".repeat(2049), "two words", "tab\tinside"]) {
      const start = await call(built, "POST", "/api/auth/sign-in/social", {
        config: GOOGLE,
        headers: { Origin: "http://localhost", [CHALLENGE_HEADER]: header },
        json: { provider: "google", callbackURL: "/app", errorCallbackURL: "/app" },
      });
      expect([start.status, await errorOf(start)]).toEqual([400, CHALLENGE_NOT_TAKEN]);
      expect(start.headers.getSetCookie()).toEqual([]);
    }
    const longest = await call(built, "POST", "/api/auth/sign-in/social", {
      config: GOOGLE,
      headers: { Origin: "http://localhost", [CHALLENGE_HEADER]: "x".repeat(2048) },
      json: { provider: "google", callbackURL: "/app", errorCallbackURL: "/app" },
    });
    expect(longest.status).toBe(200);
  });

  it("each route that queues a job asks checkJob, checkRun for a metered job, then admit, and each job is queued; the provisioner hears of it after", async () => {
    const alice = await signIn("alice");
    const work = await jobRoutes(alice, ASKING);
    const seen = recording();
    const built = buildApp(seen.ext);
    const uploadedHash = await sha256Hex(STEP_FILE);

    for (const route of work.routes) {
      // A run on the simulation is refused while its latest run is solving, whatever a server adds.
      if (route.name === "POST /api/runs/:id/rerun") await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
      const before = { jobs: await jobCount(), calls: seen.calls.length };
      const answer = await route.send(built);
      expect(answer.status, `${route.name}: ${await answer.clone().text()}`).toBeLessThan(300);
      expect(await jobCount(), route.name).toBe(before.jobs + 1);

      const asked = seen.calls.slice(before.calls).filter((noted) => noted.name !== "entitlements.standing");
      // After the answer, the provisioner is told what waits in each lane, the new job included (M18.3).
      const ensured = asked.pop();
      expect(ensured?.name, route.name).toBe("provisioner.ensure");
      const [demand, at] = (ensured?.args ?? []) as [Array<{ lane: string; waiting: number; oldestWaitSeconds: number; memoryBytes: number }>, Date];
      expect(demand.map((lane) => lane.lane), route.name).toEqual(["quick", "standard", "light"]);
      // A run in the lane its estimate gives it (M23.2a): these small models are quick.
      const lane = route.type === "solve" ? "quick" : storedLane(route.type as "noop");
      expect(demand.find((found) => found.lane === lane)?.waiting, route.name).toBeGreaterThanOrEqual(1);
      expect(at).toBeInstanceOf(Date);
      const metered = route.type === "mesh" || route.type === "solve";
      expect(asked.map((noted) => noted.name), route.name).toEqual(
        metered ? ["abuse.checkJob", "entitlements.checkRun", "scheduler.admit"] : ["abuse.checkJob", "scheduler.admit"],
      );
      const hash = route.name === "POST /api/jobs" ? undefined : route.name === "POST /api/geometries" ? uploadedHash : HASH;
      expect(asked[0]?.args, route.name).toEqual([{ userId: ALICE, type: route.type, ...(hash !== undefined && { geometrySha256: hash }) }, ASKED]);
      const admitted = asked.at(-1)?.args[0] as { estimateSeconds: number; memoryBytes: number };
      expect(admitted, route.name).toMatchObject({ userId: ALICE, type: route.type, lane });
      if (route.type === "solve") {
        // The estimate the run was queued with is the one the seam was told.
        const run = await runOf(answer);
        expect(run.estimate?.seconds).toBeGreaterThan(0);
        expect(asked[1]?.args).toEqual([{ userId: ALICE, type: "solve", estimateSeconds: run.estimate?.seconds }]);
        expect(admitted).toMatchObject({ estimateSeconds: run.estimate?.seconds, memoryBytes: run.estimate?.memoryBytes });
        // Only runs wait in the solve lane, each with this estimate: the demand carries its memory.
        expect(demand[0]?.memoryBytes).toBe(run.estimate?.memoryBytes);
      } else {
        // This repository estimates nothing for the other jobs, and says so as 0.
        if (metered) expect(asked[1]?.args).toEqual([{ userId: ALICE, type: "mesh", estimateSeconds: 0 }]);
        expect(admitted).toMatchObject({ estimateSeconds: 0, memoryBytes: 0 });
      }
    }
  });

  it("asks the standing once for each request on a geometry's routes and its preparations' routes (M20.3c)", async () => {
    const alice = await signIn("alice");
    const geometryId = await geometryRow();
    const seen = recording();
    const built = buildApp(seen.ext);
    const g = `/api/geometries/${geometryId}`;
    const queued = await call(built, "POST", `${g}/preparations/preview`, { cookie: alice, json: { recipe: RECIPE } });
    expect(queued.status, await queued.clone().text()).toBe(201);
    const { job } = await queued.json<{ job: { id: string } }>();
    const listed = await call(built, "GET", `${g}/preparations`, { cookie: alice });
    const { preparations } = await listed.json<{ preparations: Array<{ id: string }> }>();
    const first = preparations[0]?.id ?? "nobody";
    const requests: Array<[string, string, unknown?]> = [
      ["GET", g],
      ["GET", `${g}/preparations`],
      ["POST", `${g}/preparations/preview`, { recipe: RECIPE }],
      ["POST", `${g}/preparations`, { recipe: RECIPE }],
      ["GET", `${g}/prepare-jobs/${job.id}`],
      ["PUT", `${g}/preparations/current`, { preparationId: first }],
      ["GET", `${g}/preparations/${first}/topology`],
      ["GET", `${g}/preparations/${first}/display`],
    ];
    for (const [method, path, json] of requests) {
      const before = seen.of("entitlements.standing").length;
      const answer = await call(built, method, path, { cookie: alice, ...(json !== undefined && { json }) });
      expect(answer.status, `${method} ${path}: ${await answer.clone().text()}`).toBeLessThan(500);
      expect(seen.of("entitlements.standing").length - before, `${method} ${path}`).toBe(1);
    }
  });

  it("an upload's SHA-256 is taken as it is stored, kept on its record and copied with the project", async () => {
    const alice = await signIn("alice");
    const seen = recording();
    const uploaded = await call(buildApp(seen.ext), "POST", "/api/geometries?name=part.step", { cookie: alice, raw: STEP_FILE });
    expect(uploaded.status).toBe(201);
    const { geometry } = await uploaded.json<{ geometry: { id: string } }>();
    const hash = await sha256Hex(STEP_FILE);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const row = await env.DB.prepare("SELECT sha256, project_id FROM geometries WHERE id = ?").bind(geometry.id).first<{ sha256: string; project_id: string }>();
    expect(row?.sha256).toBe(hash);
    expect(seen.of("abuse.checkJob")).toEqual([[{ userId: ALICE, type: "import", geometrySha256: hash }, META]]);

    await env.DB.prepare("UPDATE geometries SET status = 'ready' WHERE id = ?").bind(geometry.id).run();
    const copy = await call(app, "POST", `/api/projects/${row?.project_id}/duplicate`, { cookie: alice });
    expect(copy.status, await copy.clone().text()).toBeLessThan(300);
    const hashes = await env.DB.prepare("SELECT sha256 FROM geometries WHERE owner_id = ? ORDER BY created_at").bind(ALICE).all<{ sha256: string }>();
    expect(hashes.results.map((r) => r.sha256)).toEqual([hash, hash]);
  });

  it("a geometry uploaded before hashes were taken is passed without one", async () => {
    const alice = await signIn("alice");
    await setting("queue_waiting_per_user", 50);
    const unhashed = await geometryRow(null);
    const seen = recording();
    const response = await call(buildApp(seen.ext), "POST", `/api/geometries/${unhashed}/unit`, { cookie: alice, json: { unit: "m" } });
    expect(response.status).toBe(200);
    expect(seen.of("abuse.checkJob")).toEqual([[{ userId: ALICE, type: "import" }, META]]);
  });

  it("a finished job is told to onJobFinished after the answer, with its solver time and its host", async () => {
    const alice = await signIn("alice");
    const geometryId = await geometryRow();
    const simulationId = await simulationOn(geometryId, alice);
    expect((await call(app, "POST", `/api/simulations/${simulationId}/mesh`, { cookie: alice })).status).toBe(201);
    // The compute manager of a host named "box" claims for its light lane as "box-light" (ADR-121).
    await recordCheckIn(env.DB, "box", OLDER_MANAGER);
    const seen = recording();
    const { job, done } = await finishMesh(buildApp(seen.ext), "box-light");
    expect(done.status).toBe(200);
    // 2.5 s on the machine is 3 seconds (per started second), counted since the mesh succeeded.
    expect(seen.of("hooks.onJobFinished")).toEqual([[{ id: job.id, ownerId: ALICE, type: "mesh", status: "succeeded", seconds: 3, host: "box" }]]);
    // Its ledger entry is told to onLedgerEntry too (M18.4, ADR-169).
    expect(seen.of("hooks.onLedgerEntry")).toEqual([[{ ownerId: ALICE, seconds: 3, kind: "use" }]]);

    // A job that is not metered counts no solver time; a worker that is no host's is named as it names itself.
    const noop = await createJob(env.DB, BOB, "noop");
    const built = buildApp(seen.ext);
    await claim(built, "noop", "lone-worker");
    const ended = await call(built, "POST", `/internal/jobs/${noop.id}/complete`, {
      json: { workerId: "lone-worker", metering: { billableMs: 900 }, status: "succeeded", result: {} },
      token: TOKEN,
    });
    expect(ended.status).toBe(200);
    expect(seen.of("hooks.onJobFinished")[1]).toEqual([{ id: noop.id, ownerId: BOB, type: "noop", status: "succeeded", seconds: 0, host: "lone-worker" }]);
    // A job that counts nothing has no ledger entry to tell.
    expect(seen.of("hooks.onLedgerEntry")).toHaveLength(1);
  });

  it("a hook runs in waitUntil: the answer does not wait for it", async () => {
    let release: (() => void) | null = null;
    let finished = false;
    const slow: Extensions = {
      ...openDefaults,
      hooks: {
        ...openDefaults.hooks,
        onJobFinished: () =>
          new Promise<void>((resolve) => {
            release = () => {
              finished = true;
              resolve();
            };
          }),
      },
    };
    const noop = await createJob(env.DB, BOB, "noop");
    const built = buildApp(slow);
    await claim(built, "noop");
    const ctx = createExecutionContext();
    const request = new Request(`http://localhost/internal/jobs/${noop.id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ workerId: "w1", metering: { billableMs: 0 }, status: "succeeded", result: {} }),
    });
    const response = await built.fetch(request, env, ctx);
    // The worker has its answer while the hook has not returned, and may not even have started.
    expect(response.status).toBe(200);
    expect(finished).toBe(false);
    await vi.waitFor(() => expect(release).not.toBeNull());
    (release as (() => void) | null)?.();
    await waitOnExecutionContext(ctx);
    expect(finished).toBe(true);
  });

  it("its routes are mounted after this repository's, the admin ones behind the admin check", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    expect(seen.of("routes.mount")).toHaveLength(1);
    const [alice, bob] = [await signIn("alice"), await signIn("bob")];
    const ping = await call(built, "GET", "/api/x/ping");
    expect([ping.status, await ping.json()]).toEqual([200, { from: "extension" }]);
    const hook = await call(built, "POST", "/webhooks/ping");
    expect([hook.status, await hook.json()]).toEqual([200, { from: "extension", webhook: true }]);
    expect((await call(built, "GET", "/api/admin/x/ping")).status).toBe(401);
    expect((await call(built, "GET", "/api/admin/x/ping", { cookie: bob })).status).toBe(404);
    const admin = await call(built, "GET", "/api/admin/x/ping", { cookie: alice });
    expect([admin.status, await admin.json()]).toEqual([200, { from: "extension", admin: true }]);
    // The open build has none of them.
    expect((await call(app, "GET", "/api/x/ping")).status).toBe(404);
    // Every route of this repository is registered before the first of the extension's.
    const paths = built.routes.map((route) => route.path);
    expect(paths.indexOf("/api/x/ping")).toBeGreaterThan(paths.lastIndexOf("/internal/jobs/claim"));
  });

  it("a route of its own behind the exported requireUser answers the signed-in user's id, and a visitor 401 (M19.16)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    const [alice, bob] = [await signIn("alice"), await signIn("bob")];
    const hers = await call(built, "GET", "/api/x/me", { cookie: alice });
    expect([hers.status, await hers.json()]).toEqual([200, { userId: ALICE }]);
    const his = await call(built, "GET", "/api/x/me", { cookie: bob });
    expect([his.status, await his.json()]).toEqual([200, { userId: BOB }]);
    // The gate asked the account's standing, as it does for this repository's routes.
    expect(seen.of("entitlements.standing")).toEqual([[ALICE], [BOB]]);
    const visitor = await call(built, "GET", "/api/x/me");
    expect(visitor.status).toBe(401);
    expect(await errorOf(visitor)).toBe(SIGNED_OUT_MESSAGE);
    const forged = await call(built, "GET", "/api/x/me", { cookie: "clearfea_session=not-a-session" });
    expect(forged.status).toBe(401);
  });

  it("a grant through the exported grantSeconds writes one grant entry and tells onLedgerEntry (M19.16)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    const bob = await signIn("bob");
    const before = await listLedger(env.DB, BOB);
    const response = await call(built, "POST", "/api/x/grant", { cookie: bob });
    expect(response.status).toBe(200);
    const after = await listLedger(env.DB, BOB);
    expect(after).toHaveLength(before.length + 1);
    const written = after.at(-1);
    expect(written).toMatchObject({ kind: "grant", ...FAKE_GRANT, jobId: null });
    expect(await response.json()).toEqual(written);
    expect(seen.of("hooks.onLedgerEntry")).toEqual([[{ ownerId: BOB, seconds: FAKE_GRANT.seconds, kind: "grant" }]]);
    // A visitor is stopped at the gate: no entry, nothing told.
    expect((await call(built, "POST", "/api/x/grant")).status).toBe(401);
    expect(await listLedger(env.DB, BOB)).toHaveLength(after.length);
    expect(seen.of("hooks.onLedgerEntry")).toHaveLength(1);
  });

  it("Publish's route is the fake's own, reached through the app with the run's id (M22.5b)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    const bob = await signIn("bob");
    const offered = validateCapabilities(await (await call(built, "GET", "/api/capabilities")).json());
    expect(offered.ok && offered.value.publish).toBe(true);
    // The request is the shared schema's, and so is the answer: the server's words and its page.
    const request = { runId: "run-of-bobs" };
    expect(validatePublishRequest(request).ok).toBe(true);
    const response = await call(built, "POST", "/api/x/publish", { cookie: bob, json: request });
    expect(response.status).toBe(200);
    const answer = validatePublishResponse(await response.json());
    expect(answer.ok && answer.value).toEqual(FAKE_PUBLISHED);
    expect(seen.of("routes.publish")).toEqual([[BOB, "run-of-bobs"]]);
    // A refusal is the body every refusal has: the server's words, and when to try again.
    const refused = await call(built, "POST", "/api/x/publish", { cookie: bob, json: { runId: FAKE_UNPUBLISHABLE } });
    expect(refused.status).toBe(429);
    const words = validateErrorResponse(await refused.json());
    expect(words.ok && words.value).toEqual({ error: FAKE_PUBLISH_REFUSED, retryAt: RETRY_AT });
    // Nothing but the run's id is taken, and nobody who is not signed in reaches the route.
    for (const body of [{}, { runId: "" }, { runId: "run-of-bobs", name: "A bracket" }, "run-of-bobs"]) {
      expect((await call(built, "POST", "/api/x/publish", { cookie: bob, json: body })).status, JSON.stringify(body)).toBe(400);
    }
    expect((await call(built, "POST", "/api/x/publish", { json: request })).status).toBe(401);
    expect(seen.of("routes.publish")).toHaveLength(2);
    // An account held to reading is refused at the gate in the server's words, as on this
    // repository's routes: the web app's greyed button is not what stops it.
    const waiting: Extensions = {
      ...seen.ext,
      entitlements: { ...seen.ext.entitlements, standing: async (_env, asked) => (asked === BOB ? { standing: "waiting", message: WAITING_WORDS } : { standing: "active" }) },
    };
    const held = await call(buildApp(waiting), "POST", "/api/x/publish", { cookie: bob, json: request });
    expect([held.status, await held.json()]).toEqual([403, { error: WAITING_WORDS }]);
    expect(seen.of("routes.publish")).toHaveLength(2);
    // This repository mounts no such route and says so in its capabilities.
    expect((await call(app, "POST", "/api/x/publish", { cookie: bob, json: request })).status).toBe(404);
    const open = validateCapabilities(await (await call(app, "GET", "/api/capabilities")).json());
    expect(open.ok && open.value.publish).toBe(false);
    expect(app.routes.some((route) => route.path.includes("publish"))).toBe(false);
  });

  it("a route outside the three prefixes stops the build", () => {
    expect(EXTRA_ROUTE_PREFIXES).toEqual(["/api/x/", "/api/admin/x/", "/webhooks/"]);
    for (const path of ["/api/health", "/api/projects/extra", "/api/xtra", "/elsewhere"]) {
      const outside: Extensions = { ...openDefaults, routes: { mount: (extra) => void extra.get(path, (c) => c.text("no")), scheduled: [] } };
      expect(() => buildApp(outside), path).toThrow(`An extension mounted GET ${path}. Its routes may only be under /api/x/, /api/admin/x/, /webhooks/`);
    }
    const wide: Extensions = { ...openDefaults, routes: { mount: (extra) => void extra.use("*", async (_c, next) => next()), scheduled: [] } };
    expect(() => buildApp(wide)).toThrow("Its routes may only be under");
  });

  it("its scheduled tasks run after this repository's sweeps, each on its own trigger", async () => {
    const order: string[] = [];
    const logged = vi.spyOn(console, "log").mockImplementation((message: unknown) => {
      if (String(message).startsWith("Storage sweep")) order.push("sweep");
    });
    const seen = recording();
    const worker = buildWorker(seen.ext);
    const at = Date.UTC(2026, 11, 9, 3, 0, 0);
    const tick = async (cron: string) => {
      const ctx = createExecutionContext();
      await worker.scheduled(createScheduledController({ scheduledTime: at, cron }), env, ctx);
      await waitOnExecutionContext(ctx);
      order.push(...seen.of("routes.scheduled").map((args) => `task ${args[0]}`));
      seen.calls.length = 0;
    };
    // The daily trigger: the storage sweep, then the task that names it, with the trigger's time.
    await tick("0 3 * * *");
    expect(order).toEqual(["sweep", "task 0 3 * * *"]);
    // A trigger only the extension names runs its task alone, not the daily sweep.
    order.length = 0;
    await tick("*/5 * * * *");
    expect(order).toEqual(["task */5 * * * *"]);
    // The per-minute trigger, which no task of the fake names, runs none of them.
    order.length = 0;
    await tick("* * * * *");
    expect(order).toEqual([]);
    // Any other trigger runs the daily sweep, as before the seam (`make dev` calls it so).
    await tick("");
    expect(order).toEqual(["sweep"]);
    logged.mockRestore();
  });

  it("a scheduled task that throws is logged and does not stop the next", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ran: string[] = [];
    const tasks: Extensions = {
      ...openDefaults,
      routes: {
        mount() {},
        scheduled: [
          {
            cron: "*/5 * * * *",
            run: async () => {
              throw new Error("first task failed");
            },
          },
          { cron: "*/5 * * * *", run: async (_env, when) => void ran.push(when.toISOString()) },
        ],
      },
    };
    await buildWorker(tasks).scheduled(createScheduledController({ scheduledTime: Date.UTC(2026, 0, 1), cron: "*/5 * * * *" }), env);
    expect(ran).toEqual(["2026-01-01T00:00:00.000Z"]);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).toContain('scheduled task for "*/5 * * * *" threw');
    errors.mockRestore();
  });

  it("the examples' routes ask the capabilities on each request a visitor may make, and follow them (M19.7a)", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    expect((await call(built, "GET", "/api/examples")).status).toBe(200);
    expect(seen.of("capabilities")).toHaveLength(1);
    expect((await call(built, "GET", "/api/visit/no-such-example/run")).status).toBe(404);
    expect(seen.of("capabilities")).toHaveLength(2);
    // A write is refused before the gate, so the capabilities are not asked for it.
    expect((await call(built, "DELETE", "/api/visit/no-such-example/run")).status).toBe(405);
    expect(seen.of("capabilities")).toHaveLength(2);
    // Nothing else of the seam is asked for a visitor: there is no account to ask about.
    expect(seen.names().filter((name) => name !== "routes.mount" && name !== "capabilities")).toEqual([]);
  });

  it("GET /api/capabilities serves its capabilities, without sign-in", async () => {
    const seen = recording();
    const response = await call(buildApp(seen.ext), "GET", "/api/capabilities");
    expect(response.status).toBe(200);
    const body = validateCapabilities(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value).toEqual({ ...openDefaults.capabilities(env), publish: true, links: { status: "https://status.example" } });
    expect(seen.of("capabilities")).toHaveLength(1);

    // The open build: everything optional off (SPEC 17.15).
    const open = validateCapabilities(await (await call(app, "GET", "/api/capabilities")).json());
    expect(open.ok && open.value).toEqual(openDefaults.capabilities(env));
    expect(open.ok && open.value).toMatchObject({ access: "allowlist", quota: false, load: false, publish: false, links: {} });
  });
});

describe("the denying fake is answered in its own words (SPEC 17.14 rule 3)", () => {
  it("refuses a sign-up: no account, no session, the words sent back to the sign-in page and kept in the event log", async () => {
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('invited@seam.test')").run();
    const built = buildApp(denying);
    // Even an invited address: the allowlist is the open default's answer, not asked beside the extension.
    const { location, cookie } = await signInWithGoogle(built, "invited@seam.test");
    expect(location.pathname).toBe("/app");
    expect(location.searchParams.get("error")).toBe(SIGN_IN_REFUSED);
    expect(location.searchParams.get("error_description")).toBe(DENIED.signUp);
    expect(await userCount("invited@seam.test")).toBe(0);
    // The words reach the screen through the API, once (M22.1b, ADR-323 reading 3): the signed-out
    // session's answer carries them and clears them, and the next answer has none.
    const refused = await call(built, "GET", "/api/session", { config: GOOGLE, cookie });
    expect([refused.status, await refused.json()]).toEqual([401, { error: SIGNED_OUT_MESSAGE, refusal: DENIED.signUp }]);
    expect(setCookiesOf(REFUSAL_COOKIE, refused.headers.getSetCookie())).toEqual(["clearfea.refusal=; Path=/api/session; Max-Age=0; HttpOnly; SameSite=Lax"]);
    const next = await call(built, "GET", "/api/session", { config: GOOGLE, cookie: without(cookie, REFUSAL_COOKIE) });
    expect([next.status, await next.json()]).toEqual([401, { error: SIGNED_OUT_MESSAGE }]);
    const event = await env.DB.prepare("SELECT kind, level, message, detail FROM events").first<{ kind: string; level: string; message: string; detail: string }>();
    expect(event).toMatchObject({ kind: "sign_in_refused", level: "warning" });
    expect(event?.message).toBe("A Google sign-in as invited@seam.test was refused: this server's own rule refused it.");
    expect(JSON.parse(event?.detail ?? "{}")).toEqual({ method: "google", email: "invited@seam.test", reason: "refused" });

    // The open build refuses a stranger in this repository's words and code, as before the seam,
    // and keeps nothing for the screen, which has its own text for the code.
    const stranger = await signInWithGoogle(app, "stranger@seam.test");
    expect(stranger.location.searchParams.get("error")).toBe("NOT_INVITED");
    expect(stranger.location.searchParams.get("error_description")).toBe(NOT_INVITED_MESSAGE);
    expect(setCookiesOf(REFUSAL_COOKIE, stranger.ended)).toEqual([]);
    const ours = await call(app, "GET", "/api/session", { config: GOOGLE, cookie: stranger.cookie });
    expect(await ours.json()).toEqual({ error: SIGNED_OUT_MESSAGE });
    // And lets the invited address in.
    expect((await signInWithGoogle(app, "invited@seam.test")).location.searchParams.get("error")).toBeNull();
    expect(await userCount("invited@seam.test")).toBe(1);
  });

  it("keeps the refusal's words in a cookie of the API's own for ten minutes, and gives none it did not write (M22.1b)", async () => {
    const built = buildApp(denying);
    const { ended, cookie } = await signInWithGoogle(built, "someone@seam.test");
    expect(setCookiesOf(REFUSAL_COOKIE, ended)).toEqual([
      expect.stringMatching(/^clearfea\.refusal=v1\.\d+\.[\w-]+\.[\w-]+; Path=\/api\/session; Max-Age=600; HttpOnly; SameSite=Lax$/),
    ]);
    const secret = GOOGLE.BETTER_AUTH_SECRET ?? "";
    const answered = async (value: string, config: Env = GOOGLE) =>
      (await call(built, "GET", "/api/session", { config, cookie: `${without(cookie, REFUSAL_COOKIE)}; ${REFUSAL_COOKIE}=${value}` })).json();
    // Past its end, of another purpose, or written with another secret: none.
    expect(await answered(await seal(secret, "refusal", nowSeconds() - 1, ["Too late."]))).toEqual({ error: SIGNED_OUT_MESSAGE });
    expect(await answered(await seal(secret, "challenge", nowSeconds() + 600, ["Another purpose."]))).toEqual({ error: SIGNED_OUT_MESSAGE });
    expect(await answered(await seal("another-secret-0123456789abcdef0123456789", "refusal", nowSeconds() + 600, ["Forged."]))).toEqual({
      error: SIGNED_OUT_MESSAGE,
    });
    expect(await answered("v1.9999999999.V29yZHM.c2lnbmF0dXJl")).toEqual({ error: SIGNED_OUT_MESSAGE });
    // Made by the API in time: given, as plain text, whatever it holds.
    const marked = "Refused <b>here</b> & now.";
    expect(await answered(await seal(secret, "refusal", nowSeconds() + 600, [marked]))).toEqual({ error: SIGNED_OUT_MESSAGE, refusal: marked });
    // A server that signs in with local passwords keeps none and gives none.
    expect(await answered(await seal(secret, "refusal", nowSeconds() + 600, [marked]), env)).toEqual({ error: SIGNED_OUT_MESSAGE });
  });

  it("carries no words too long for a cookie: the screen shows ClearFEA's own text for the code (M22.1b)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const long = "w".repeat(MAX_REFUSAL_BYTES + 1);
    const wordy: Extensions = { ...denying, abuse: { ...denying.abuse, checkSignUp: async () => ({ allow: false, status: 403, error: long }) } };
    const { location, ended, cookie } = await signInWithGoogle(buildApp(wordy), "wordy@seam.test");
    expect(location.searchParams.get("error")).toBe(SIGN_IN_REFUSED);
    expect(setCookiesOf(REFUSAL_COOKIE, ended)).toEqual([]);
    expect(await (await call(buildApp(wordy), "GET", "/api/session", { config: GOOGLE, cookie })).json()).toEqual({ error: SIGNED_OUT_MESSAGE });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("too long to carry"));
    warn.mockRestore();
    // At the limit, they are carried.
    const most = "w".repeat(MAX_REFUSAL_BYTES);
    const fits: Extensions = { ...denying, abuse: { ...denying.abuse, checkSignUp: async () => ({ allow: false, status: 403, error: most }) } };
    const carried = await signInWithGoogle(buildApp(fits), "fits@seam.test");
    expect(await (await call(buildApp(fits), "GET", "/api/session", { config: GOOGLE, cookie: carried.cookie })).json()).toEqual({
      error: SIGNED_OUT_MESSAGE,
      refusal: most,
    });
  });

  it("serves no examples to visitors: the examples' routes ask for a sign-in, and a signed-in user still reads (M19.7a)", async () => {
    const built = buildApp(denying);
    for (const path of ["/api/examples", "/api/visit/no-such-example/run"]) {
      const visitor = await call(built, "GET", path);
      expect([visitor.status, await errorOf(visitor)], path).toEqual([401, SIGNED_OUT_MESSAGE]);
    }
    const alice = await signIn("alice");
    const list = await call(built, "GET", "/api/examples", { cookie: alice });
    expect([list.status, await list.json()]).toEqual([200, { examples: [] }]);
    const run = await call(built, "GET", "/api/visit/no-such-example/run", { cookie: alice });
    expect([run.status, await errorOf(run)]).toEqual([404, NOT_AN_EXAMPLE]);
    // Still read-only, signed in or not.
    expect((await call(built, "PUT", "/api/visit/no-such-example/run", { json: {}, cookie: alice })).status).toBe(405);
    // The same requests are answered by the open build without a sign-in.
    expect((await call(app, "GET", "/api/examples")).status).toBe(200);
  });

  it("refuses a job on each route that queues one, with its words, status and retry time, and queues nothing", async () => {
    const alice = await signIn("alice");
    const work = await jobRoutes(alice);
    const built = buildApp(denying);
    const before = { jobs: await jobCount(), geometries: (await env.DB.prepare("SELECT COUNT(*) AS n FROM geometries").first<{ n: number }>())?.n };
    const files = (await env.FILES.list({ prefix: `owners/${ALICE}/geometries/` })).objects.length;
    expect(work.routes.map((route) => route.name)).toEqual([
      "POST /api/jobs",
      "POST /api/geometries",
      "POST /api/geometries/:id/unit",
      "POST /api/geometries/:id/preparations/preview",
      "POST /api/geometries/:id/preparations",
      "POST /api/simulations/:id/mesh",
      "POST /api/simulations/:id/runs",
      "POST /api/runs/:id/rerun",
      "POST /api/runs/:id/report",
    ]);
    for (const route of work.routes) {
      const response = await route.send(built);
      expect(response.status, route.name).toBe(429);
      expect(await response.json(), route.name).toEqual({ error: DENIED.job, retryAt: RETRY_AT });
      expect(Number(response.headers.get("Retry-After")), route.name).toBeGreaterThan(365 * 24 * 3600);
      // The same request is taken by the open build's routes, so it was the extension that refused it.
    }
    expect(await jobCount()).toBe(before.jobs);
    // The refused upload left no record and no file.
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM geometries").first<{ n: number }>())?.n).toBe(before.geometries);
    expect((await env.FILES.list({ prefix: `owners/${ALICE}/geometries/` })).objects.length).toBe(files);
    // The same requests are taken by the open build, so it was the extension that refused them.
    for (const route of work.routes) {
      if (route.name === "POST /api/runs/:id/rerun") await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
      expect((await route.send(app)).status, route.name).toBeLessThan(300);
    }
    expect(await jobCount()).toBe(before.jobs + work.routes.length);
  });

  it("the first refusal is the answer: this repository's limits, then checkJob, checkRun for a metered job, admit", async () => {
    const alice = await signIn("alice");
    const work = await jobRoutes(alice);
    const verdicts: Record<"job" | "run" | "admit", Verdict> = { job: ALLOW, run: ALLOW, admit: ALLOW };
    const asked: string[] = [];
    const answer = async (check: "checkJob" | "checkRun" | "admit", verdict: Verdict) => {
      asked.push(check);
      return verdict;
    };
    const ordered: Extensions = {
      ...openDefaults,
      abuse: { ...openDefaults.abuse, checkJob: () => answer("checkJob", verdicts.job) },
      entitlements: { ...openDefaults.entitlements, checkRun: () => answer("checkRun", verdicts.run) },
      scheduler: { ...openDefaults.scheduler, admit: () => answer("admit", verdicts.admit) },
    };
    const built = buildApp(ordered);
    const run = work.routes.find((route) => route.name === "POST /api/simulations/:id/runs");
    const noop = work.routes.find((route) => route.name === "POST /api/jobs");
    if (run === undefined || noop === undefined) throw new Error("The routes are not listed.");

    verdicts.admit = { allow: false, status: 503, error: DENIED.admit };
    let response = await run.send(built);
    expect([response.status, await response.json()]).toEqual([503, { error: DENIED.admit }]);
    expect(response.headers.get("Retry-After")).toBeNull();
    expect(asked.splice(0)).toEqual(["checkJob", "checkRun", "admit"]);

    verdicts.run = { allow: false, status: 403, error: DENIED.run };
    response = await run.send(built);
    expect([response.status, await response.json()]).toEqual([403, { error: DENIED.run }]);
    expect(asked.splice(0)).toEqual(["checkJob", "checkRun"]);
    // A job that is not metered is not asked about solver time.
    response = await noop.send(built);
    expect([response.status, await response.json()]).toEqual([503, { error: DENIED.admit }]);
    expect(asked.splice(0)).toEqual(["checkJob", "admit"]);

    verdicts.job = { allow: false, status: 429, error: DENIED.job };
    response = await run.send(built);
    expect([response.status, await response.json()]).toEqual([429, { error: DENIED.job }]);
    expect(asked.splice(0)).toEqual(["checkJob"]);

    // This repository's own limits come first: with the queue full, the extension is not asked.
    await setting("queue_total_cap", 0);
    response = await run.send(built);
    expect(response.status).toBe(429);
    expect(await errorOf(response)).toContain("The solver queue is full");
    expect(asked).toEqual([]);
  });
});

describe("this repository's storage limit comes before the seam (SPEC 15.6, M23.5, ADR-322)", () => {
  it("refuses the STEP upload and both run routes at the limit, without asking the extension; every other route still queues", async () => {
    const alice = await signIn("alice");
    const work = await jobRoutes(alice);
    const asked: string[] = [];
    const counting: Extensions = {
      ...openDefaults,
      abuse: {
        ...openDefaults.abuse,
        checkJob: async (_env, job) => {
          asked.push(job.type);
          return { allow: true };
        },
      },
    };
    const built = buildApp(counting);
    const before = await jobCount();
    const files = (await env.FILES.list({ prefix: `owners/${ALICE}/geometries/` })).objects.length;
    // A limit of 0: what alice stores is at it, however little.
    await setting("storage_free_bytes", 0);
    const limited = ["POST /api/geometries", "POST /api/simulations/:id/runs", "POST /api/runs/:id/rerun"];
    for (const route of work.routes) {
      const response = await route.send(built);
      if (limited.includes(route.name)) {
        expect(response.status, route.name).toBe(403);
        expect(await errorOf(response), route.name).toContain("so new uploads and runs are refused until you free space.");
      } else {
        expect(response.status, route.name).toBeLessThan(300);
      }
    }
    // The six others were queued and asked of the extension; the three refused were not.
    expect(await jobCount()).toBe(before + work.routes.length - limited.length);
    expect(asked.sort()).toEqual(["import", "mesh", "noop", "prepare", "prepare", "report"]);
    // The refused upload stored nothing.
    expect((await env.FILES.list({ prefix: `owners/${ALICE}/geometries/` })).objects.length).toBe(files);
    // Under the limit the same three are taken.
    await setting("storage_free_bytes", 2147483648);
    for (const name of limited) {
      if (name === "POST /api/runs/:id/rerun") await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
      const route = work.routes.find((r) => r.name === name);
      expect((await route?.send(built))?.status, name).toBeLessThan(300);
    }
  });
});

describe("the waiting-standing fake: an account held to reading", () => {
  it("can read but not queue or change; may still edit its profile, export its data and sign out", async () => {
    const [alice, bob] = [await signIn("alice"), await signIn("bob")];
    const work = await jobRoutes(alice);
    const built = buildApp(withStanding(ALICE, "waiting", WAITING_WORDS));
    const jobs = await jobCount();

    // The session view carries the standing and the server's words.
    const session = validateSessionResponse(await (await call(built, "GET", "/api/session", { cookie: alice })).json());
    expect(session.ok && session.value.user).toMatchObject({ id: ALICE, standing: "waiting", standingMessage: WAITING_WORDS });

    // Reading: its projects, its simulation, its run, its jobs.
    for (const path of ["/api/projects", `/api/simulations/${work.meshed}`, `/api/runs/${work.runId}`, "/api/jobs", "/api/usage"]) {
      expect((await call(built, "GET", path, { cookie: alice })).status, path).toBe(200);
    }
    expect((await call(built, "HEAD", "/api/projects", { cookie: alice })).status).toBe(200);

    // Queueing: every route that queues a job is refused, in the server's words.
    for (const route of work.routes) {
      const response = await route.send(built);
      expect([response.status, await response.json()], route.name).toEqual([403, { error: WAITING_WORDS }]);
    }
    expect(await jobCount()).toBe(jobs);
    // Changing: nothing else is taken either.
    const refused = [
      await call(built, "POST", "/api/projects", { cookie: alice, json: { name: "New project" } }),
      await call(built, "PATCH", `/api/simulations/${work.meshed}`, { cookie: alice, json: { name: "Renamed" } }),
      await call(built, "DELETE", `/api/runs/${work.runId}/share`, { cookie: alice }),
      // Copying an example makes a project, so it is taken from an account holder only (ADR-184 item 2).
      await call(built, "POST", "/api/projects/examples/plate-with-hole/copy", { cookie: alice, json: {} }),
    ];
    for (const response of refused) expect([response.status, await response.json()]).toEqual([403, { error: WAITING_WORDS }]);

    // Its own account: the profile is read and edited, the data exported.
    expect((await call(built, "GET", "/api/profile", { cookie: alice })).status).toBe(200);
    const renamed = await call(built, "PATCH", "/api/profile", { cookie: alice, json: { name: "Alice Waiting" } });
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    expect((await call(built, "GET", "/api/profile/export", { cookie: alice })).status).toBe(200);
    await call(app, "PATCH", "/api/profile", { cookie: alice, json: { name: "Alice" } });
    // Signing out.
    expect((await call(built, "DELETE", "/api/session", { cookie: alice })).status).toBe(204);

    // Another account is not held.
    const other = validateSessionResponse(await (await call(built, "GET", "/api/session", { cookie: bob })).json());
    expect(other.ok && other.value.user.standing).toBe("active");
    expect(other.ok && "standingMessage" in other.value.user).toBe(false);
    expect((await call(built, "POST", "/api/jobs", { cookie: bob, json: { type: "noop" } })).status).toBe(201);
  });

  it("a suspended account is held the same way, in this repository's words when the server gives none", async () => {
    const alice = await signIn("alice");
    const built = buildApp(withStanding(ALICE, "suspended"));
    const session = validateSessionResponse(await (await call(built, "GET", "/api/session", { cookie: alice })).json());
    for (const words of Object.values(STANDING_MESSAGE)) expect(words).not.toMatch(/server|operator/i);
    expect(session.ok && session.value.user).toMatchObject({ standing: "suspended", standingMessage: STANDING_MESSAGE.suspended });
    expect((await call(built, "GET", "/api/projects", { cookie: alice })).status).toBe(200);
    const queued = await call(built, "POST", "/api/jobs", { cookie: alice, json: { type: "noop" } });
    expect([queued.status, await queued.json()]).toEqual([403, { error: STANDING_MESSAGE.suspended }]);
    expect(await jobCount()).toBe(0);
    const copied = await call(built, "POST", "/api/projects/examples/plate-with-hole/copy", { cookie: alice, json: {} });
    expect([copied.status, await copied.json()]).toEqual([403, { error: STANDING_MESSAGE.suspended }]);
  });

  it("a banned account gets no session and no answer", async () => {
    const BANNED = "This account was closed on this test server.";
    const alice = await signIn("alice");
    const built = buildApp(withStanding(ALICE, "banned", BANNED));
    // A session it already holds reads nothing, not even itself or its profile.
    for (const path of ["/api/session", "/api/projects", "/api/profile"]) {
      const response = await call(built, "GET", path, { cookie: alice });
      expect([response.status, await response.json()], path).toEqual([403, { error: BANNED }]);
    }
    // A password sign-in starts none, and is an event.
    const again = await call(built, "POST", "/api/session", { json: { login: "alice", password: "alice-local" } });
    expect([again.status, await again.json()]).toEqual([403, { error: BANNED }]);
    expect(again.headers.get("Set-Cookie")).toBeNull();
    const event = await env.DB.prepare("SELECT message, detail FROM events WHERE kind = 'sign_in_refused'").first<{ message: string; detail: string }>();
    expect(event?.message).toBe("A password sign-in as alice was refused: the account is banned.");
    // It can still sign out, and bob signs in as ever.
    expect((await call(built, "DELETE", "/api/session", { cookie: alice })).status).toBe(204);
    expect((await call(built, "POST", "/api/session", { json: { login: "bob", password: "bob-local" } })).status).toBe(200);
  });

  it("a banned account's Google sign-in starts no session, in the server's words", async () => {
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('closed@seam.test')").run();
    const first = await signInWithGoogle(app, "closed@seam.test");
    expect(first.location.searchParams.get("error")).toBeNull();
    const user = await env.DB.prepare("SELECT id FROM users WHERE email = 'closed@seam.test'").first<{ id: string }>();
    const built = buildApp(withStanding(user?.id ?? "", "banned"));
    const { location, cookie } = await signInWithGoogle(built, "closed@seam.test");
    expect(location.searchParams.get("error")).toBe(SIGN_IN_REFUSED);
    expect(location.searchParams.get("error_description")).toBe(STANDING_MESSAGE.banned);
    // The words reach the screen through the signed-out session's answer (M22.1b).
    const refused = await call(built, "GET", "/api/session", { config: GOOGLE, cookie });
    expect([refused.status, await refused.json()]).toEqual([401, { error: SIGNED_OUT_MESSAGE, refusal: STANDING_MESSAGE.banned }]);
    const event = await env.DB.prepare("SELECT detail FROM events WHERE kind = 'sign_in_refused'").first<{ detail: string }>();
    expect(JSON.parse(event?.detail ?? "{}")).toEqual({ method: "google", email: "closed@seam.test", reason: "banned" });
  });
});

describe("a hook that throws changes nothing (SPEC 17.14 rule 2)", () => {
  it("leaves the job recorded and counted", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const alice = await signIn("alice");
    const geometryId = await geometryRow();
    const simulationId = await simulationOn(geometryId, alice);
    expect((await call(app, "POST", `/api/simulations/${simulationId}/mesh`, { cookie: alice })).status).toBe(201);
    const used = async () => (await listLedger(env.DB, ALICE)).filter((entry) => entry.kind === "use");
    const before = (await used()).length;

    const { job, done } = await finishMesh(buildApp(throwing));
    // The worker is answered as ever.
    expect(done.status).toBe(200);
    expect((await done.json<{ job: { status: string } }>()).job.status).toBe("succeeded");
    // Recorded: the job has ended with its time, and its mesh is ready.
    const row = await env.DB.prepare("SELECT status, billed_seconds FROM jobs WHERE id = ?").bind(job.id).first<{ status: string; billed_seconds: number }>();
    expect(row).toMatchObject({ status: "succeeded", billed_seconds: 3 });
    const mesh = await env.DB.prepare("SELECT status, node_count FROM meshes WHERE id = ?").bind(job.targetId).first();
    expect(mesh).toEqual({ status: "ready", node_count: MESH_RESULT.nodes });
    // Counted: the ledger has its entry.
    const entries = await used();
    expect(entries).toHaveLength(before + 1);
    expect(entries.at(-1)).toMatchObject({ jobId: job.id, kind: "use", seconds: row?.billed_seconds ?? Number.NaN });
    // And both throws are logged, not lost.
    expect(errors).toHaveBeenCalledTimes(2);
    const logged = errors.mock.calls.map((call) => String(call[0]));
    expect(logged.some((line) => line.includes("The onJobFinished hook of the extension seam threw"))).toBe(true);
    expect(logged.some((line) => line.includes("The onLedgerEntry hook of the extension seam threw"))).toBe(true);
    errors.mockRestore();
  });

  it("leaves the new account created, with its session", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare("INSERT INTO allowed_emails (email) VALUES ('unlucky@seam.test')").run();
    const built = buildApp(throwing);
    const { location, cookie } = await signInWithGoogle(built, "unlucky@seam.test");
    expect(location.searchParams.get("error")).toBeNull();
    expect(await userCount("unlucky@seam.test")).toBe(1);
    expect((await call(built, "GET", "/api/session", { config: GOOGLE, cookie })).status).toBe(200);
    expect(errors.mock.calls.some(([message]) => String(message).includes("The onUserCreated hook of the extension seam threw"))).toBe(true);
    errors.mockRestore();
  });
});

// The call sites for scheduling and machines (M18.3, ADR-167).

/**
 * The job the claim took before the seam: its single UPDATE's choice, word for word, as a
 * SELECT (claimJob at commit 221a9e9, without a machine size). The claim through the seam must
 * take the same one.
 */
async function nextAsBefore(types: readonly string[]): Promise<string | null> {
  const ACTIVE = "('claimed', 'running')";
  const placeholders = types.map(() => "?").join(", ");
  const row = await env.DB.prepare(
    `SELECT id FROM jobs candidate
      WHERE status = 'queued' AND type IN (${placeholders})
        AND ${QUEUE_PAUSED_SQL} = 0
        AND (SELECT COUNT(*) FROM jobs held
              WHERE held.owner_id = candidate.owner_id AND held.status IN ${ACTIVE}
                AND ${laneSql("held")} = ${laneSql("candidate")})
            < (SELECT value FROM settings WHERE name = 'queue_running_per_user')
      ORDER BY
        EXISTS (SELECT 1 FROM jobs busy
                 WHERE busy.owner_id = candidate.owner_id AND busy.status IN ${ACTIVE}),
        (SELECT MAX(served.claimed_at) FROM jobs served
          WHERE served.owner_id = candidate.owner_id AND served.claimed_at IS NOT NULL
            AND ${laneSql("served")} = ${laneSql("candidate")}),
        created_at, id
      LIMIT 1`,
  )
    .bind(...types)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** One claim through the route; the job's id, or null for "nothing to claim". */
async function claimed(built: Built, workerId: string, jobTypes: string[]): Promise<string | null> {
  const response = await call(built, "POST", "/internal/jobs/claim", { json: { workerId, jobTypes }, token: TOKEN });
  if (response.status === 204) return null;
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json<ClaimResponse>()).job.id;
}

async function queueAt(jobs: ReadonlyArray<readonly [string, "noop" | "solve"]>): Promise<string[]> {
  const ids: string[] = [];
  for (const [user, type] of jobs) ids.push((await createJob(env.DB, user, type)).id);
  // Several jobs may share a millisecond: give each its own time, in this order.
  await env.DB.batch(
    ids.map((id, i) => env.DB.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").bind(`2026-01-01T00:00:${String(i).padStart(2, "0")}.000Z`, id)),
  );
  return ids;
}

/**
 * A scheduler that holds every pick until two claims have read their list, so that both choose
 * before either claims: the race two hosts can run into. It then picks as the open default does.
 */
function racing(): { ext: Extensions; lists: string[][] } {
  const lists: string[][] = [];
  let release: () => void = () => {};
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ext: Extensions = {
    ...openDefaults,
    scheduler: {
      ...openDefaults.scheduler,
      async pick(given, host, waiting) {
        lists.push(waiting.map((job) => job.id));
        if (lists.length === 2) release();
        await both;
        return openDefaults.scheduler.pick(given, host, waiting);
      },
    },
  };
  return { ext, lists };
}

describe("the claim through the seam (SPEC 17.5, 17.14 Scheduler.pick)", () => {
  it("takes, with the open default, the job the single claim statement took before the seam, at every step", async () => {
    // Three users, both lanes, a user allowed two jobs at once so that a busy user's job is also a
    // candidate, and claims from a solve lane, a light lane and a worker that takes everything.
    await setting("queue_running_per_user", 2);
    const CAROL = "00000000-0000-4000-8000-0000000ca201";
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, login, name, email) VALUES (?, 'carol-seam', 'Carol', 'carol@seam.test')").bind(CAROL).run();
    await queueAt([
      [ALICE, "noop"], [ALICE, "noop"], [BOB, "noop"], [ALICE, "solve"], [BOB, "solve"], [CAROL, "solve"],
      [ALICE, "noop"], [CAROL, "noop"], [BOB, "noop"], [BOB, "solve"], [ALICE, "solve"], [CAROL, "noop"],
      [BOB, "noop"], [CAROL, "solve"],
    ]);
    const built = buildApp(openDefaults);
    // A worker asks again only once it holds nothing, so a claim from one that still holds a job
    // fails that job first (M8.4): each claim here comes from a worker of its own.
    const claims = [
      { worker: "solve", types: ["solve"] },
      { worker: "light", types: ["noop"] },
      { worker: "both", types: ["noop", "solve"] },
    ];
    const started: string[] = [];
    let compared = 0;
    for (let step = 0; step < 120; step++) {
      const { worker, types } = claims[step % claims.length] ?? { worker: "both", types: ["noop"] };
      const before = await nextAsBefore(types);
      const taken = await claimed(built, `${worker}-${step}`, types);
      expect(taken, `step ${step}`).toBe(before);
      compared += 1;
      if (taken === null) {
        if (step % claims.length !== claims.length - 1) continue;
        // No claim found work: finish the oldest running job and go on.
        const finished = started.shift();
        if (finished === undefined) break;
        await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE id = ?").bind(finished).run();
        continue;
      }
      // Claims in one millisecond would tie on when a user was last served: space them out.
      await env.DB.prepare("UPDATE jobs SET claimed_at = ? WHERE id = ?").bind(`2026-01-02T00:${String(step).padStart(4, "0").slice(0, 2)}:${String(step % 60).padStart(2, "0")}.000Z`, taken).run();
      started.push(taken);
    }
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued'").first<{ n: number }>();
    expect(left?.n).toBe(0);
    expect(compared).toBeGreaterThan(14);
  });

  it("claims nothing while the queue is paused, and only jobs of the worker's machine size", async () => {
    const [job] = await queueAt([[ALICE, "noop"]]);
    await setting("queue_paused", 1);
    expect(await claimed(buildApp(openDefaults), "w1", ["noop"])).toBeNull();
    await setting("queue_paused", 0);
    const sized = await call(buildApp(openDefaults), "POST", "/internal/jobs/claim", {
      json: { workerId: "w2", jobTypes: ["noop"], machineSize: "large" },
      token: TOKEN,
    });
    expect(sized.status).toBe(204);
    expect(await claimed(buildApp(openDefaults), "w1", ["noop"])).toBe(job);
  });

  it("never gives one job to two claims at once: the loser asks once more and takes the next", async () => {
    const [first, second] = await queueAt([[ALICE, "noop"], [BOB, "noop"]]);
    const race = racing();
    const built = buildApp(race.ext);
    const taken = await Promise.all([claimed(built, "host-1-light", ["noop"]), claimed(built, "host-2-light", ["noop"])]);
    expect(taken.sort()).toEqual([first, second].sort());
    // Both chose the first job from the same list; the one that lost the claim was shown the rest.
    expect(race.lists).toEqual([[first, second], [first, second], [second]]);
    const holders = await env.DB.prepare("SELECT claimed_by FROM jobs WHERE status = 'claimed' ORDER BY claimed_by").all<{ claimed_by: string }>();
    expect(holders.results.map((row) => row.claimed_by)).toEqual(["host-1-light", "host-2-light"]);
  });

  it("never gives one job to two claims at once: with one job, one claim gets it and the other nothing", async () => {
    const [only] = await queueAt([[ALICE, "noop"]]);
    const race = racing();
    const built = buildApp(race.ext);
    const taken = await Promise.all([claimed(built, "host-1-light", ["noop"]), claimed(built, "host-2-light", ["noop"])]);
    expect(taken.filter((id) => id !== null)).toEqual([only]);
    // The loser found the list empty and asked no more.
    expect(race.lists).toEqual([[only], [only]]);
    const row = await env.DB.prepare("SELECT status, claimed_by FROM jobs WHERE id = ?").bind(only).first<{ status: string; claimed_by: string }>();
    expect(row?.status).toBe("claimed");
    expect(["host-1-light", "host-2-light"][taken.indexOf(only ?? "")]).toBe(row?.claimed_by);
  });

  it("gives each of many claims at once a different job", async () => {
    await setting("queue_running_per_user", 10);
    const ids = await queueAt([[ALICE, "noop"], [BOB, "noop"], [ALICE, "noop"], [BOB, "noop"], [ALICE, "noop"], [BOB, "noop"]]);
    const built = buildApp(openDefaults);
    const taken = await Promise.all(ids.map((_, i) => claimed(built, `w${i}`, ["noop"])));
    const got = taken.filter((id): id is string => id !== null);
    expect(new Set(got).size).toBe(got.length);
    const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'claimed'").first<{ n: number }>();
    expect(rows?.n).toBe(got.length);
    expect(got.length).toBeGreaterThan(0);
  });

  it("claims nothing when the scheduler names a job that is not on its list, or none", async () => {
    const [job] = await queueAt([[ALICE, "noop"]]);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const stray: Extensions = { ...openDefaults, scheduler: { ...openDefaults.scheduler, pick: async () => "not-a-waiting-job" } };
    expect(await claimed(buildApp(stray), "w1", ["noop"])).toBeNull();
    expect(String(errors.mock.calls[0]?.[0])).toContain("not among the jobs this worker may start");
    errors.mockRestore();
    const none: Extensions = { ...openDefaults, scheduler: { ...openDefaults.scheduler, pick: async () => null } };
    expect(await claimed(buildApp(none), "w1", ["noop"])).toBeNull();
    // Still waiting: the open build takes it.
    expect(await claimed(app, "w1", ["noop"])).toBe(job);
  });

  it("tells the scheduler the host, its free lanes and the jobs it may start, without their inputs", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    expect((await call(built, "POST", "/internal/hosts/check-in", { json: { host: "host-7" }, token: TOKEN })).status).toBe(200);
    const [noop, solve] = await queueAt([[ALICE, "noop"], [BOB, "solve"]]);
    expect(await claimed(built, "host-7-solve", ["solve"])).toBe(solve);
    expect(seen.of("scheduler.hostMayClaim")).toEqual([[{ name: "host-7", token: TOKEN }], [{ name: "host-7", token: TOKEN }]]);
    const [host, waiting] = seen.of("scheduler.pick")[0] as [unknown, WaitingJob[]];
    // A host without Quick slots runs the quick lane in its Standard slot, offered as both (M23.2a).
    expect(host).toEqual({ name: "host-7", freeSlots: { standard: 1, quick: 1, light: 0 } });
    expect(waiting).toEqual([
      // A solve queued by createJob, with no run: the standard lane, no estimate (M23.2a).
      {
        id: solve,
        userId: BOB,
        type: "solve",
        lane: "standard",
        estimateSeconds: null,
        memoryBytes: null,
        queuedAt: "2026-01-01T00:00:01.000Z",
        ownerBusy: false,
        ownerServedAt: null,
      },
    ]);
    // A worker that is not a compute manager's lane is its own host, with room in both lanes.
    expect(await claimed(built, "w1", ["noop", "solve"])).toBe(noop);
    expect(seen.of("scheduler.pick")[1]?.[0]).toEqual({ name: "w1", freeSlots: { standard: 1, quick: 1, light: 1 } });
  });
});

describe("hosts the scheduler refuses (SPEC 17.14 Scheduler.hostMayClaim)", () => {
  it("get no job and are not recorded as checked in", async () => {
    const [job] = await queueAt([[ALICE, "noop"]]);
    const built = buildApp({ ...openDefaults, scheduler: denyingScheduler });
    const claim = await call(built, "POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["noop"] }, token: TOKEN });
    expect([claim.status, await claim.json()]).toEqual([403, { error: HOST_REFUSED }]);
    const checkIn = await call(built, "POST", "/internal/hosts/check-in", { json: { host: "host-9" }, token: TOKEN });
    expect([checkIn.status, await checkIn.json()]).toEqual([403, { error: HOST_REFUSED }]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM hosts").first<{ n: number }>())?.n).toBe(0);
    expect((await env.DB.prepare("SELECT status FROM jobs WHERE id = ?").bind(job).first<{ status: string }>())?.status).toBe("queued");
  });

  it("are asked only after the worker token: a request without it is refused before any extension hears of it", async () => {
    const seen = recording();
    const built = buildApp(seen.ext);
    for (const path of ["/internal/jobs/claim", "/internal/hosts/check-in"]) {
      const response = await call(built, "POST", path, { json: { workerId: "w1", jobTypes: ["noop"], host: "h" }, token: "wrong-token" });
      expect(response.status, path).toBe(401);
    }
    expect(seen.names().filter((name) => name !== "routes.mount")).toEqual([]);
  });
});

describe("a denying scheduler (SPEC 17.14 rule 8)", () => {
  it("refuses a job on each route that queues one, in its own words, and queues nothing", async () => {
    const alice = await signIn("alice");
    const work = await jobRoutes(alice);
    const built = buildApp({ ...openDefaults, scheduler: denyingScheduler });
    const before = await jobCount();
    for (const route of work.routes) {
      const response = await route.send(built);
      expect([response.status, await response.json()], route.name).toEqual([503, { error: DENIED.admit }]);
    }
    expect(await jobCount()).toBe(before);
  });
});

describe("GET /api/load (SPEC 17.14 Scheduler.load, 17.15)", () => {
  it("answers from the open default without sign-in, for a few seconds at a time", async () => {
    const response = await call(buildApp(openDefaults), "GET", "/api/load");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(`public, max-age=${LOAD_CACHE_SECONDS}`);
    const body = validateLoadResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value).toEqual({ state: "idle", waitSeconds: {} });
    // The open build says the same, and the web app shows nothing for it: the capability is off.
    expect(await (await call(app, "GET", "/api/load")).json()).toEqual({ state: "idle", waitSeconds: {} });
    expect(openDefaults.capabilities(env).load).toBe(false);
  });

  it("serves a server's own load with its waits, asking it once while the answer is kept", async () => {
    const asked: string[] = [];
    const busy: Extensions = {
      ...openDefaults,
      scheduler: {
        ...openDefaults.scheduler,
        load: async () => {
          asked.push("load");
          return { state: "busy", waitSeconds: { standard: 240 } };
        },
      },
    };
    const built = buildApp(busy);
    for (let i = 0; i < 3; i++) {
      const body = validateLoadResponse(await (await call(built, "GET", "/api/load")).json());
      expect(body.ok && body.value).toEqual({ state: "busy", waitSeconds: { standard: 240 } });
    }
    expect(asked).toEqual(["load"]);
  });
});

describe("GET /api/usage (SPEC 15.5, 17.14 Entitlements.usage)", () => {
  it("shows used today only with the open default, which has no quota", async () => {
    const alice = await signIn("alice");
    const seen = recording();
    const response = await call(buildApp(seen.ext), "GET", "/api/usage", { cookie: alice });
    expect(response.status).toBe(200);
    const body = validateUsageMeter(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value.quota).toBeNull();
    expect(body.value.usedTodaySeconds).toBeGreaterThanOrEqual(0);
    expect(seen.of("entitlements.usage")).toEqual([[ALICE]]);
    expect(openDefaults.capabilities(env).quota).toBe(false);
  });

  it("shows a server's quota as its Entitlements.usage answers it", async () => {
    const alice = await signIn("alice");
    const quota = { allowanceSeconds: 3600, usedSeconds: 1200, nextReturnAt: "2026-12-10T00:00:00.000Z" };
    const rationed: Extensions = {
      ...openDefaults,
      entitlements: { ...openDefaults.entitlements, usage: async () => quota },
    };
    const body = validateUsageMeter(await (await call(buildApp(rationed), "GET", "/api/usage", { cookie: alice })).json());
    expect(body.ok && body.value.quota).toEqual(quota);
  });
});

describe("the provisioner (SPEC 17.14 ComputeProvisioner.ensure)", () => {
  const tick = async (worker: ReturnType<typeof buildWorker>, cron: string, at: number) => {
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ scheduledTime: at, cron }), env, ctx);
    await waitOnExecutionContext(ctx);
  };

  it("hears on the per-minute tick what waits in each lane, and not on the daily one", async () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    const seen = recording();
    const worker = buildWorker(seen.ext);
    const [, solve] = await queueAt([[ALICE, "noop"], [BOB, "solve"]]);
    await env.DB.prepare("UPDATE jobs SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(solve).run();
    const at = Date.UTC(2026, 0, 1, 0, 10, 0);
    await tick(worker, "* * * * *", at);
    expect(seen.of("provisioner.ensure")).toEqual([
      [
        [
          { lane: "quick", waiting: 0, oldestWaitSeconds: 0, memoryBytes: 0 },
          { lane: "standard", waiting: 1, oldestWaitSeconds: 600, memoryBytes: 0 },
          { lane: "light", waiting: 1, oldestWaitSeconds: 600, memoryBytes: 0 },
        ],
        new Date(at),
      ],
    ]);
    seen.calls.length = 0;
    await tick(worker, "0 3 * * *", at);
    expect(seen.of("provisioner.ensure")).toEqual([]);
    logged.mockRestore();
  });

  it("is told of an empty queue with zeros, so a server can stop what it started", async () => {
    const seen = recording();
    await tick(buildWorker(seen.ext), "* * * * *", Date.UTC(2026, 0, 1));
    expect(seen.of("provisioner.ensure")[0]?.[0]).toEqual([
      { lane: "quick", waiting: 0, oldestWaitSeconds: 0, memoryBytes: 0 },
      { lane: "standard", waiting: 0, oldestWaitSeconds: 0, memoryBytes: 0 },
      { lane: "light", waiting: 0, oldestWaitSeconds: 0, memoryBytes: 0 },
    ]);
  });

  it("that throws is logged: the job stays queued and answered, the tick goes on to a server's tasks", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ran: string[] = [];
    const failing: Extensions = {
      ...openDefaults,
      provisioner: {
        ensure: async () => {
          throw new Error("ensure failed in the fake");
        },
      },
      routes: { mount() {}, scheduled: [{ cron: "* * * * *", run: async () => void ran.push("task") }] },
    };
    const built = buildApp(failing);
    const alice = await signIn("alice");
    const queued = await call(built, "POST", "/api/jobs", { cookie: alice, json: { type: "noop" } });
    expect(queued.status).toBe(201);
    await tick(buildWorker(failing), "* * * * *", Date.now());
    expect(ran).toEqual(["task"]);
    expect(errors.mock.calls.map((args) => String(args[0]))).toEqual([
      "Telling the machines about new work failed after a request:",
      "Telling the machines about waiting work failed on the per-minute tick:",
    ]);
    errors.mockRestore();
    expect(await jobCount()).toBe(1);
  });
});

// Feedback's route is a server's own (SPEC 17.15 `feedback`; M22.6a, ADR-346): this repository
// mounts none. What the contract says of the gate in front of one is held here, through the app.
describe("a server's Feedback route: whom each exported gate answers (M22.6a)", () => {
  const NOTE = { note: "A note.", page: "/app", browser: "a browser", window: { width: 1280, height: 800 }, commit: "development" };

  function withFeedbackRoute(base: Extensions, gate: typeof entry.requireUser | null): Extensions {
    return {
      ...base,
      capabilities: (env) => ({ ...openDefaults.capabilities(env), feedback: "/api/x/feedback" }),
      routes: {
        mount: (extra) => {
          const feedback = new Hono<SessionEnv>();
          if (gate === null) feedback.post("/", (c) => c.json({ message: "Taken." }));
          else feedback.post("/", gate, (c) => c.json({ message: `Taken from ${c.var.userId}.` }));
          extra.route("/api/x/feedback", feedback);
        },
        scheduled: [],
      },
    };
  }

  /** The statuses of one POST with no gate, behind requireAccountHolder and behind requireUser. */
  async function statuses(base: Extensions, cookie: string | undefined): Promise<number[]> {
    const got: number[] = [];
    for (const gate of [null, entry.requireAccountHolder, entry.requireUser]) {
      got.push((await call(buildApp(withFeedbackRoute(base, gate)), "POST", "/api/x/feedback", { cookie, json: NOTE })).status);
    }
    return got;
  }

  it("requireAccountHolder answers an account held to reading and refuses a visitor; requireUser refuses both; no gate answers anyone", async () => {
    const alice = await signIn("alice");
    expect(await statuses(openDefaults, alice)).toEqual([200, 200, 200]);
    expect(await statuses(withStanding(ALICE, "waiting", "Held."), alice)).toEqual([200, 200, 403]);
    expect(await statuses(withStanding(ALICE, "suspended", "Held."), alice)).toEqual([200, 200, 403]);
    expect(await statuses(openDefaults, undefined)).toEqual([200, 401, 401]);
    await env.DB.prepare("UPDATE users SET deletion_requested_at = ? WHERE id = ?").bind(new Date().toISOString(), ALICE).run();
    expect(await statuses(openDefaults, alice)).toEqual([200, 200, 403]);
  });

  it("the open build names no route: its answer is this repository's issues, and the path answers 404", async () => {
    expect(openDefaults.capabilities(env as unknown as Env).feedback).toBe("https://github.com/Triya-Labs/ClearFEA/issues");
    expect((await call(buildApp(openDefaults), "POST", "/api/x/feedback", { json: NOTE })).status).toBe(404);
  });
});
