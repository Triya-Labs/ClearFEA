// SPDX-License-Identifier: AGPL-3.0-or-later
// The extension seam (SPEC 17.14, ADR-165): the interfaces through which a server adds rules of
// its own, and the open defaults this repository runs with. The shapes are the specification's,
// signature for signature; the types it names without giving (Lane, SlotClass, WaitingJob,
// Capabilities) are defined here from the code as built. The call sites for people and jobs
// are wired (M18.2, ADR-166): sign-up, standing, the job checks, the two hooks, the extra routes
// and tasks, and the capabilities; so are those for scheduling and machines (M18.3, ADR-167):
// the claim's pick, the host's token, the load view and the provisioner; and so are those for
// usage (M18.4, ADR-169): `usage` behind GET /api/usage and `onLedgerEntry` after every entry
// (docs/ARCHITECTURE.md, "Extensions"). `onAccountDeletion` (M24.12, ADR-288) tells a server's own
// records of each change of an account's deletion, from a notice written with the change.
//
// This file imports nothing of an extension, and nothing else in this repository knows that
// any implementation other than `openDefaults` exists.

import type { Capabilities, JobType, SlotClass } from "@clearfea/spec";
import type { Hono } from "hono";
import { isAllowed } from "./db/allowlist";
import { solverOffline } from "./db/hosts";
import { type Lane, queueLoad } from "./db/jobs";
import { cloudMachines } from "./db/machines";
import { queueLimits } from "./db/settings";
import type { Env } from "./env";
import { ensureMachines } from "./launcher";
import { authMode } from "./session";
import { configuredProviders, isProvider, notInvitedMessage } from "./session/providers";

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
 * The container sizes a host runs jobs in (SPEC 10.4; M23.1a, ADR-325): `standard`, `quick` and
 * `light`, each slot one job at a time. Defined once, with the check-in and the claim that carry
 * it, in packages/spec/schemas/jobs.schema.json. Each lane runs in the class of its name, and a
 * Standard slot also takes a quick run when no standard one waits (M23.2a, ADR-368).
 */
export type { SlotClass } from "@clearfea/spec";

/**
 * The lane a job is queued in (SPEC 10.4; M23.2a, ADR-368): `quick` or `standard` for a run, by
 * its estimated solve time and memory against the lanes' settings and the hosts' slots, `light`
 * for every other job. Defined with the jobs' shapes in packages/spec/schemas/jobs.schema.json.
 */
export type { Lane } from "@clearfea/spec";

/**
 * A queued job as the scheduler is shown it: one that this repository's own rules let the
 * asking host start now. Only what is needed to choose among them; nothing of its inputs.
 */
export interface WaitingJob {
  id: string;
  userId: string;
  type: JobType;
  lane: Lane;
  /** A run's estimated solve time, whole seconds, as its run records it; null for any other job (M23.2a). */
  estimateSeconds: number | null;
  /** A run's estimated peak memory, bytes; null for any other job (M23.2a). */
  memoryBytes: number | null;
  /** When it was queued, as the database writes times (UTC, ISO 8601). */
  queuedAt: string;
  /** Its owner has a job claimed or running, in either lane. */
  ownerBusy: boolean;
  /** When this job's lane last started a job of its owner's; null when it never has. */
  ownerServedAt: string | null;
}

export interface Scheduler {
  admit(env: Env, job: { userId: string; type: JobType; lane: Lane; estimateSeconds: number; memoryBytes: number }): Promise<Verdict & { waitSeconds?: number }>;
  /**
   * `freeSlots` counts the slots the claim is for. On a host that reports no Quick slot, its free
   * Standard slot is also counted as a free Quick slot (M23.2a): the two counts are one slot, and
   * one job is claimed.
   */
  pick(env: Env, host: { name: string; freeSlots: Record<SlotClass, number> }, waiting: WaitingJob[]): Promise<string | null>;
  hostMayClaim(env: Env, host: { name: string; token: string }): Promise<boolean>;
  load(env: Env): Promise<{ state: "idle" | "busy" | "full" | "offline"; waitSeconds: Partial<Record<Lane, number>> }>;
}

export interface ComputeProvisioner {
  ensure(env: Env, demand: Array<{ lane: Lane; waiting: number; oldestWaitSeconds: number; memoryBytes: number }>, at: Date): Promise<void>;
}

/**
 * A change of an account's deletion (SPEC 14.5, ADR-278), as a server's own records are told it
 * (M24.12, ADR-288). `at` is the time the user's row records for it (UTC, ISO 8601).
 *
 * - `requested`: the user asked; the account is held to reading until `deleteAfter`. Asking again
 *   is no change.
 * - `cancelled`: the user took it back before it began.
 * - `deleted`: the daily sweep began it: the user's row is nameless from `at` (no name, login or
 *   address) and nobody signs in to it. `email` is the address the account signed in with, which
 *   the row no longer holds; null for an account that had none, or once the workbench has stopped
 *   keeping it for the hook (20 hours after `at`, ADR-288 item 5).
 * - `purged`: the deletion finished: none of the account's records or files is left but its row,
 *   its jobs and its ledger entries.
 *
 * Each is told once, in the order made, an account's next only after its last was taken; it may
 * be told again after a lost answer or a restored database, so a hook takes a repeat as the same
 * change.
 */
export type AccountDeletion =
  | { moment: "requested"; userId: string; at: string; deleteAfter: string }
  | { moment: "cancelled"; userId: string; at: string }
  | { moment: "deleted"; userId: string; at: string; email: string | null }
  | { moment: "purged"; userId: string; at: string };

export interface UsageHooks {
  onUserCreated(env: Env, userId: string): Promise<void>;
  onJobFinished(env: Env, job: { id: string; ownerId: string; type: JobType; status: string; seconds: number; host: string | null }): Promise<void>;
  onLedgerEntry(env: Env, entry: { ownerId: string; seconds: number; kind: string }): Promise<void>;
  /**
   * After an account's deletion changed (M24.12, ADR-288). Unlike the others, a throw is not the
   * end of it: the change stays recorded and is told again by a later scheduled tick. What it
   * throws is written to the Worker's log as it is, so a hook keeps the address out of its errors.
   */
  onAccountDeletion(env: Env, deletion: AccountDeletion): Promise<void>;
}

export interface ExtraRoutes {
  mount(app: Hono<{ Bindings: Env }>): void;   // only under /api/x/*, /api/admin/x/* and /webhooks/*
  scheduled: Array<{ cron: string; run(env: Env, at: Date): Promise<void> }>;
}

/**
 * What this server offers, for the web app (SPEC 17.15): one field per row of its table. Defined
 * once, with the other shapes that cross the API, in packages/spec/schemas/capabilities.schema.json;
 * `GET /api/capabilities` serves it (M18.2) and the screens that follow it arrive with M22.
 *
 * `publish` (SPEC 14.4; M22.5b, ADR-344) is the one capability that names a route the server
 * itself provides. A server that answers `publish: true` mounts, through `routes.mount`:
 *
 *   POST /api/x/publish
 *   request   `PublishRequest`  of the same schema file: `{ runId }`, the run the signed-in person
 *             pressed Publish on, and nothing else of it
 *   2xx       `PublishResponse`: `{ message, url? }`, the server's words, shown as plain text, and
 *             an address (https://, or a path of the same site) that the web app opens in a new
 *             tab, where the server's own page takes over
 *   any other the body every refusal has (`ErrorResponse`: `error`, and `retryAt` where it gives a
 *             time), shown in the server's words
 *
 * The web app sends it only for a succeeded run, with the session's cookie, and makes nothing
 * public itself. The route is the server's own in full: it knows who asks through the gate this
 * package's entry exports for every route but the account's own (`requireUser`), which refuses an
 * account held to reading (waiting, suspended or set to be deleted) as it does on this
 * repository's routes; the web app's greyed button is no lock. `requireAccountHolder` would let
 * such an account publish. The route checks itself that the run is the asker's and may be
 * published, since an id in a request proves neither. This repository mounts no such route and
 * answers `publish: false`.
 */
export type { Capabilities } from "@clearfea/spec";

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
 * Whether a job may start in one of the free slots (SPEC 10.4; M23.2a, ADR-368): a light job in a
 * Light slot, a standard run in a Standard slot, a quick run in a Quick slot or, when no standard
 * run is among those waiting, in a Standard slot.
 */
function fitsFreeSlot(job: WaitingJob, freeSlots: Record<SlotClass, number>, standardWaits: boolean): boolean {
  if (job.lane === "quick") return freeSlots.quick > 0 || (freeSlots.standard > 0 && !standardWaits);
  return freeSlots[job.lane] > 0;
}

/**
 * The defaults this repository runs with: what one organisation's server does when nothing is
 * added (SPEC 17.14's table, column "Open default"). Each answers as the code it will stand in
 * for answers today.
 */
export const openDefaults: Extensions = {
  abuse: {
    /**
     * The admin and allowlisted addresses only, verified by the provider: `isAllowed`, as the
     * sign-in hook asks today, for Google and GitHub alike (M19.8), refused in words that name
     * the provider.
     */
    async checkSignUp(env, user) {
      if (user.emailVerified && (await isAllowed(env.DB, user.email, env.ADMIN_EMAIL))) return ALLOW;
      return { allow: false, status: 403, error: notInvitedMessage(isProvider(user.provider) ? user.provider : "google") };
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
    /**
     * Among the jobs that fit a free slot of the host (`fitsFreeSlot`), the first in today's order
     * (`byTurn`), except that a quick run goes before a standard one (SPEC 17.5): when the first is
     * a standard run and a quick run fits, the first quick run is taken. A light job and a run are
     * taken in today's order, as before (M23.1a).
     */
    async pick(_env, host, waiting) {
      const standardWaits = host.freeSlots.standard > 0 && waiting.some((job) => job.lane === "standard");
      const fitting = waiting.filter((job) => fitsFreeSlot(job, host.freeSlots, standardWaits)).sort(byTurn);
      const first = fitting[0];
      if (first?.lane === "standard") return (fitting.find((job) => job.lane === "quick") ?? first).id;
      return first?.id ?? null;
    },
    /** Any host holding the server's worker token, compared as the internal routes compare it. */
    async hostMayClaim(env, host) {
      if (!env.WORKER_TOKEN) return false;
      return crypto.subtle.timingSafeEqual(await sha256(host.token), await sha256(env.WORKER_TOKEN));
    },
    /**
     * From the queue counts: offline while new jobs are refused for want of a solver host
     * (ADR-120; since M23.1a on any server a host has checked in to, ADR-321 reading 5), full while
     * the queue holds `queue_total_cap` waiting jobs, idle with nothing waiting or running, busy
     * otherwise. No wait is estimated.
     */
    async load(env) {
      if (await solverOffline(env.DB)) return { state: "offline", waitSeconds: {} };
      const [limits, queue] = await Promise.all([queueLimits(env.DB), queueLoad(env.DB)]);
      if (queue.waiting >= limits.totalCap) return { state: "full", waitSeconds: {} };
      return { state: queue.waiting + queue.active > 0 ? "busy" : "idle", waitSeconds: {} };
    },
  },
  provisioner: {
    /**
     * Nothing: hosts are always on. Only with MACHINES=cloud the parked AWS launcher runs, as it
     * ran before the seam (ADR-100, ADR-106 item 4), from its own reading of the queue. A job it
     * fails for want of a machine is told to the open defaults' hooks, which do nothing.
     */
    async ensure(env) {
      if (cloudMachines(env)) await ensureMachines(env, { ext: openDefaults, waitUntil: null });
    },
  },
  hooks: {
    async onUserCreated() {},
    async onJobFinished() {},
    async onLedgerEntry() {},
    /** Nothing: the workbench keeps no record of its own beyond the user's row (ADR-278 item 8). */
    async onAccountDeletion() {},
  },
  routes: {
    mount() {},
    scheduled: [],
  },
  capabilities(env) {
    const mode = authMode(env);
    return {
      // The local password form, or each provider whose client is set (M19.8).
      signIn: { providers: mode === null ? [] : mode === "local" ? ["local"] : configuredProviders(env), challenge: null },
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
