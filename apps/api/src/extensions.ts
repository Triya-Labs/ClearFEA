// SPDX-License-Identifier: AGPL-3.0-or-later
// The extension seam (SPEC 17.14, ADR-165): the interfaces through which a server adds rules of
// its own, and the open defaults this repository runs with. The shapes are the specification's,
// signature for signature; the types it names without giving (Lane, SlotClass, WaitingJob,
// Capabilities) are defined here from the code as built. Nothing calls an interface yet: the
// call sites arrive with M18.2 and M18.3 (docs/ARCHITECTURE.md, "Extensions").
//
// This file imports nothing of an extension, and nothing else in this repository knows that
// any implementation other than `openDefaults` exists.

import type { JobType } from "@clearfea/spec";
import type { Hono } from "hono";
import { isAllowed } from "./db/allowlist";
import { latestHost } from "./db/hosts";
import { type Lane, queueLoad } from "./db/jobs";
import { vpsMachines } from "./db/machines";
import { queueLimits } from "./db/settings";
import type { Env } from "./env";
import { authMode } from "./session";
import { NOT_INVITED_MESSAGE } from "./session/google";

export type { Lane } from "./db/jobs";

/** Who is asking: read from the request, never trusted for anything that counts. */
export interface RequestMeta {
  ip: string | null;
  country: string | null;
  userAgent: string | null;
  challengeToken?: string;
}

export type Verdict =
  | { allow: true; flag?: string }                                   // flag: recorded as an event, not shown
  | { allow: false; status: 403 | 429 | 503; error: string; retryAt?: string }; // error: plain words for the user

export interface AbusePolicy {
  checkSignUp(env: Env, user: { email: string; emailVerified: boolean; provider: string }, meta: RequestMeta): Promise<Verdict>;
  checkJob(env: Env, job: { userId: string; type: JobType; geometrySha256?: string }, meta: RequestMeta): Promise<Verdict>;
}

export type Standing = "active" | "waiting" | "suspended" | "banned";

export interface Entitlements {
  standing(env: Env, userId: string): Promise<{ standing: Standing; message?: string }>;
  checkRun(env: Env, job: { userId: string; type: JobType; estimateSeconds: number }): Promise<Verdict>;
  /** null: this server has no quota, show "used" only. */
  usage(env: Env, userId: string): Promise<{ allowanceSeconds: number; usedSeconds: number; nextReturnAt: string | null } | null>;
}

/**
 * The container sizes a host runs jobs in. As built a host runs one job at a time in each lane
 * (ADR-107, ADR-121), so the classes are the lanes; the specification's Standard, Quick and
 * Light classes replace them together with its lanes (SPEC 10.4, M23.1).
 */
export type SlotClass = Lane;

/**
 * A queued job as the scheduler is shown it: one that this repository's own rules let the
 * asking host start now. Only what is needed to choose among them; nothing of its inputs.
 */
export interface WaitingJob {
  id: string;
  userId: string;
  type: JobType;
  lane: Lane;
  /** When it was queued, as the database writes times (UTC, ISO 8601). */
  queuedAt: string;
  /** Its owner has a job claimed or running, in either lane. */
  ownerBusy: boolean;
  /** When this job's lane last started a job of its owner's; null when it never has. */
  ownerServedAt: string | null;
}

export interface Scheduler {
  admit(env: Env, job: { userId: string; type: JobType; lane: Lane; estimateSeconds: number; memoryBytes: number }): Promise<Verdict & { waitSeconds?: number }>;
  pick(env: Env, host: { name: string; freeSlots: Record<SlotClass, number> }, waiting: WaitingJob[]): Promise<string | null>;
  hostMayClaim(env: Env, host: { name: string; token: string }): Promise<boolean>;
  load(env: Env): Promise<{ state: "idle" | "busy" | "full" | "offline"; waitSeconds: Partial<Record<Lane, number>> }>;
}

export interface ComputeProvisioner {
  ensure(env: Env, demand: Array<{ lane: Lane; waiting: number; oldestWaitSeconds: number; memoryBytes: number }>, at: Date): Promise<void>;
}

export interface UsageHooks {
  onUserCreated(env: Env, userId: string): Promise<void>;
  onJobFinished(env: Env, job: { id: string; ownerId: string; type: JobType; status: string; seconds: number; host: string | null }): Promise<void>;
  onLedgerEntry(env: Env, entry: { ownerId: string; seconds: number; kind: string }): Promise<void>;
}

export interface ExtraRoutes {
  mount(app: Hono<{ Bindings: Env }>): void;   // only under /api/x/*, /api/admin/x/* and /webhooks/*
  scheduled: Array<{ cron: string; run(env: Env, at: Date): Promise<void> }>;
}

/**
 * What this server offers, for the web app (SPEC 17.15): one field per row of its table. The
 * route that serves it, `GET /api/capabilities`, arrives with M18.2 and the screens that follow
 * it with M22.
 */
export interface Capabilities {
  signIn: {
    /** The sign-in buttons to show. */
    providers: Array<"google" | "github" | "local">;
    /** A bot-check widget for the sign-in screen, whose token comes back as `RequestMeta.challengeToken`; null for none. */
    challenge: { widget: string; siteKey: string } | null;
  };
  /** Who may get an account, which sets the wording of the visitor prompt and the sign-in screen. */
  access: "allowlist" | "waitlist" | "open";
  /** The server rations solver time: the title bar shows time left, from `Entitlements.usage`. */
  quota: boolean;
  /** Show the load indicator beside Run, from `Scheduler.load`. */
  load: boolean;
  /** Serve the examples and verification cases to visitors who are not signed in. */
  visitorExamples: boolean;
  /** Show the Publish command on a run; the route behind it is the server's own. */
  publish: boolean;
  /** Where the Feedback command sends its note: an address to open. */
  feedback: string;
  /** Footer links a server wants shown. */
  links: { home?: string; status?: string; terms?: string; privacy?: string };
  /** The footer's "running" line: this repository's commit, and a second one if the server adds its own. */
  commits: { workbench: string; server?: string };
}

export interface Extensions {
  abuse: AbusePolicy;
  entitlements: Entitlements;
  scheduler: Scheduler;
  provisioner: ComputeProvisioner;
  hooks: UsageHooks;
  routes: ExtraRoutes;
  capabilities(env: Env): Capabilities;      // 17.15
}

/** Where the Feedback command goes by default: this repository's issues (SPEC 17.15, 22). */
export const FEEDBACK_URL = "https://github.com/Triya-Labs/ClearFEA/issues";

const ALLOW = { allow: true } as const satisfies Verdict;

async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

/**
 * The order in which waiting jobs start, as the claim orders them today (ADR-107 item 4,
 * ADR-121): a user with nothing claimed or running goes first; then the user whose lane served
 * them longest ago, one never served before all; then the oldest job. Times are compared as
 * text, as the database compares them.
 */
function byTurn(a: WaitingJob, b: WaitingJob): number {
  if (a.ownerBusy !== b.ownerBusy) return a.ownerBusy ? 1 : -1;
  if (a.ownerServedAt !== b.ownerServedAt) {
    if (a.ownerServedAt === null) return -1;
    if (b.ownerServedAt === null) return 1;
    return a.ownerServedAt < b.ownerServedAt ? -1 : 1;
  }
  if (a.queuedAt !== b.queuedAt) return a.queuedAt < b.queuedAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The defaults this repository runs with: what one organisation's server does when nothing is
 * added (SPEC 17.14's table, column "Open default"). Each answers as the code it will stand in
 * for answers today.
 */
export const openDefaults: Extensions = {
  abuse: {
    /** The admin and allowlisted addresses only, verified by the provider: `isAllowed`, as the sign-in hook asks today. */
    async checkSignUp(env, user) {
      if (user.emailVerified && (await isAllowed(env.DB, user.email, env.ADMIN_EMAIL))) return ALLOW;
      return { allow: false, status: 403, error: NOT_INVITED_MESSAGE };
    },
    async checkJob() {
      return ALLOW;
    },
  },
  entitlements: {
    async standing() {
      return { standing: "active" };
    },
    async checkRun() {
      return ALLOW;
    },
    async usage() {
      return null;
    },
  },
  scheduler: {
    /** Nothing beyond this repository's own queue limits (SPEC 17.5), which are applied before the seam is asked. */
    async admit() {
      return ALLOW;
    },
    /** Among the jobs whose lane has a free slot on the host, the first in today's order. */
    async pick(_env, host, waiting) {
      const fitting = waiting.filter((job) => host.freeSlots[job.lane] > 0);
      return fitting.sort(byTurn)[0]?.id ?? null;
    },
    /** Any host holding the server's worker token, compared as the internal routes compare it. */
    async hostMayClaim(env, host) {
      if (!env.WORKER_TOKEN) return false;
      return crypto.subtle.timingSafeEqual(await sha256(host.token), await sha256(env.WORKER_TOKEN));
    },
    /**
     * From the queue counts: offline while new jobs are refused for want of a solver host
     * (ADR-120), full while the queue holds `queue_total_cap` waiting jobs, idle with nothing
     * waiting or running, busy otherwise. No wait is estimated.
     */
    async load(env) {
      if (vpsMachines(env) && (await latestHost(env.DB))?.online !== true) return { state: "offline", waitSeconds: {} };
      const [limits, queue] = await Promise.all([queueLimits(env.DB), queueLoad(env.DB)]);
      if (queue.waiting >= limits.totalCap) return { state: "full", waitSeconds: {} };
      return { state: queue.waiting + queue.active > 0 ? "busy" : "idle", waitSeconds: {} };
    },
  },
  provisioner: {
    /** Nothing: hosts are always on. */
    async ensure() {},
  },
  hooks: {
    async onUserCreated() {},
    async onJobFinished() {},
    async onLedgerEntry() {},
  },
  routes: {
    mount() {},
    scheduled: [],
  },
  capabilities(env) {
    const mode = authMode(env);
    return {
      signIn: { providers: mode === null ? [] : [mode], challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: FEEDBACK_URL,
      links: {},
      commits: { workbench: env.CLEARFEA_COMMIT || "development" },
    };
  },
};
