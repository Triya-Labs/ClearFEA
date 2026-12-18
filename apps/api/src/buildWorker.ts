// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds the Worker from a set of extensions (SPEC 17.14, ADR-165): the Hono app with every route
// and the scheduled handler. `src/index.ts`, the Worker's main module, builds it with the open
// defaults. This module is the package's entry (`exports` in package.json), so it also hands on
// the seam's types and the open defaults, which the main module cannot export itself, and what
// a server's own routes and tasks need from the workbench (M19.16, ADR-179): the sign-in gates,
// `requireUser` and `requireAccountHolder`, with the type of their context, and `grantSeconds`,
// the one way to add time to the ledger (SPEC 17.14 rule 1, 15.7 item 5), with the seam it takes.
//
// The extensions reach the routes on the request (`c.var.ext`, src/seam.ts); here they also
// answer `GET /api/capabilities`, mount a server's own routes after this repository's and run
// its own tasks after the scheduled sweeps (M18.2, ADR-166), answer `GET /api/load` and hear
// about waiting work on the per-minute tick (M18.3, ADR-167). The examples' routes for visitors
// follow the `visitorExamples` capability (M19.7a, ADR-182, session/visitor.ts).
import type { Capabilities, HealthResponse, LoadResponse } from "@clearfea/spec";
import { Hono } from "hono";
import { purgeDeletedAccounts } from "./db/accounts";
import { DATABASE_EXPORT, exportDatabase } from "./db/backups";
import { recordSilentHosts } from "./db/events";
import { probeDatabase, probeStorage } from "./db/health";
import { hostSilentSeconds } from "./db/hosts";
import { HOST_STATS_DAYS, purgeHostLoad } from "./db/stats";
import { repairPreparations } from "./db/preparations";
import { repairSpaces } from "./db/spaces";
import { forgetNoticeAddresses } from "./db/deletionNotices";
import { sweepStorage } from "./db/storage";
import { tellDeletionsAfter } from "./deletionNotices";
import type { Env } from "./env";
import type { Extensions } from "./extensions";
import { internal } from "./internal";
import { type Seam, type SeamVariables, seamOf } from "./seam";
import { authMode, configurationProblem } from "./session";
import { answerAuth } from "./session/providers";
import { sweepLostJobs } from "./jobs/outcome";
import { provision } from "./jobs/provision";
import { admin } from "./routes/admin";
import { examples } from "./routes/examples";
import { geometries } from "./routes/geometries";
import { jobs } from "./routes/jobs";
import { materials } from "./routes/materials";
import { meshes } from "./routes/meshes";
import { folders, home, projects } from "./routes/projects";
import { profile } from "./routes/profile";
import { reportBranding } from "./routes/reportBranding";
import { reportFigures } from "./routes/reportFigures";
import { reports } from "./routes/reports";
import { runs } from "./routes/runs";
import { session } from "./routes/session";
import { shared, shareLinks } from "./routes/shareLinks";
import { simulations } from "./routes/simulations";
import { storage } from "./routes/storage";
import { usage } from "./routes/usage";
import { visit } from "./routes/visit";

/** The only places a server's own routes may be mounted (SPEC 17.14 rule 4). */
export const EXTRA_ROUTE_PREFIXES = ["/api/x/", "/api/admin/x/", "/webhooks/"] as const;

/**
 * A server's own routes (`ExtraRoutes.mount`), on an app of their own so that each can be
 * checked: one outside the three prefixes stops the build, and so the Worker, with its path.
 * Those under `/api/admin/x/` are behind the admin routes' own sign-in and admin check, which
 * are registered first; the others answer whoever asks, as the extension decides. A route that
 * must know who is signed in puts `requireUser` (or, for the account's own routes,
 * `requireAccountHolder`) in front of its handler, as this repository's routes do.
 */
function extraRoutes(ext: Extensions): Hono<{ Bindings: Env }> {
  const extra = new Hono<{ Bindings: Env }>();
  ext.routes.mount(extra);
  for (const route of extra.routes) {
    if (!EXTRA_ROUTE_PREFIXES.some((prefix) => route.path.startsWith(prefix))) {
      throw new Error(
        `An extension mounted ${route.method} ${route.path}. Its routes may only be under ${EXTRA_ROUTE_PREFIXES.join(", ")} (SPEC 17.14).`,
      );
    }
  }
  return extra;
}

/** Seconds an answer of `GET /api/load` is used again before the scheduler is asked anew (SPEC 17.14). */
export const LOAD_CACHE_SECONDS = 5;

/**
 * The Hono app with every route of this repository, then a server's own. Every request carries
 * the extensions the app was built with, which the call sites ask (src/seam.ts; the list is in
 * docs/ARCHITECTURE.md, "Extensions").
 */
export function buildApp(ext: Extensions): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.use<"*", { Bindings: Env; Variables: SeamVariables }>("*", async (c, next) => {
    c.set("ext", ext);
    await next();
  });

  app.get("/api/health", async (c) => {
    const [database, storage] = await Promise.all([
      probeDatabase(c.env.DB),
      probeStorage(c.env.FILES),
    ]);
    const ok = database.ok && storage.ok;
    return c.json(
      {
        status: ok ? "ok" : "degraded",
        database: database.ok ? "ok" : database.problem,
        storage: storage.ok ? "ok" : storage.problem,
        commit: c.env.CLEARFEA_COMMIT || "development",
        ...(c.env.CLEARFEA_SERVER_COMMIT ? { serverCommit: c.env.CLEARFEA_SERVER_COMMIT } : {}),
      } satisfies HealthResponse,
      ok ? 200 : 503,
    );
  });

  // What this server offers, for the web app (SPEC 17.15): read once at start, without sign-in.
  app.get("/api/capabilities", (c) => c.json(ext.capabilities(c.env) satisfies Capabilities));

  // How busy the solver is, for the load indicator a server may switch on (SPEC 17.14, 17.15):
  // without sign-in, so it is asked of the scheduler at most once per LOAD_CACHE_SECONDS in this
  // isolate and may be kept as long by the browser and any cache in front.
  let load: { until: number; answer: LoadResponse } | null = null;
  app.get("/api/load", async (c) => {
    const now = Date.now();
    if (load === null || load.until <= now) {
      const { state, waitSeconds } = await ext.scheduler.load(c.env);
      load = { until: now + LOAD_CACHE_SECONDS * 1000, answer: { state, waitSeconds } };
    }
    return c.json(load.answer satisfies LoadResponse, 200, { "Cache-Control": `public, max-age=${LOAD_CACHE_SECONDS}` });
  });

  // Better Auth's own routes for sign-in through Google and GitHub (M10.3, ADR-097; M19.8): the
  // start, the provider's callback, the session and sign-out. Only in "google" mode; locally the
  // seeded password logins are used.
  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    if (authMode(c.env) !== "google") {
      return c.json({ error: "Sign-in through Google or GitHub is off on this API (AUTH_MODE is not google). Sign in with a local test login." }, 404);
    }
    const problem = configurationProblem(c.env);
    if (problem !== null) return c.json({ error: problem }, 503);
    return answerAuth(c.env, seamOf(c), c.req.raw);
  });

  app.route("/api/session", session);
  app.route("/api/admin", admin);
  app.route("/api/jobs", jobs);
  app.route("/api/project", projects);
  app.route("/api/projects", home);
  app.route("/api/folders", folders);
  app.route("/api/geometries", geometries);
  app.route("/api/simulations", simulations);
  app.route("/api/materials", materials);
  app.route("/api/meshes", meshes);
  app.route("/api/runs", runs);
  app.route("/api/runs", reportFigures);
  app.route("/api/runs", reports);
  app.route("/api/runs", shareLinks);
  app.route("/api/shared", shared);
  app.route("/api/report-branding", reportBranding);
  app.route("/api/profile", profile);
  app.route("/api/usage", usage);
  app.route("/api/storage", storage);
  app.route("/api/examples", examples);
  // An example as a visitor opens it (M19.7a): read-only, and without a session where the
  // server's capabilities serve examples to visitors (SPEC 13.4, 17.15).
  app.route("/api/visit", visit);
  app.route("/internal", internal);
  // After every route of this repository, so none of them can be replaced.
  app.route("/", extraRoutes(ext));

  return app;
}

/**
 * The cron trigger that runs each minute (wrangler.jsonc); any other runs the daily sweep.
 */
const EVERY_MINUTE = "* * * * *";
/** The cron trigger of the daily sweep (wrangler.jsonc). */
const DAILY = "0 3 * * *";

/**
 * The nightly export, with what it did logged; what it throws is logged and thrown on (M24.8). It
 * first takes the address off every account deletion notice written before it (ADR-288 item 5), so
 * no export holds the address of an account whose deletion has begun, whatever ticks ran before it.
 */
async function nightlyExport(controller: ScheduledController, env: Env): Promise<void> {
  const at = new Date(controller.scheduledTime);
  try {
    const forgotten = await forgetNoticeAddresses(env.DB, at.toISOString());
    if (forgotten > 0) console.log(`Took the address off ${forgotten} account deletion notices before the export.`);
    const summary = await exportDatabase(env.DB, env.FILES, at, { commit: env.CLEARFEA_COMMIT });
    console.log(
      `Exported the database to ${summary.key}: ${summary.tables} tables, ${summary.rows} rows, ${summary.bytes} bytes; removed ${summary.removed} older exports.`,
    );
  } catch (error) {
    console.error(
      "The nightly export of the database failed; the earlier exports are kept. See docs/DEPLOYMENT.md section 7.8.",
      error,
    );
    throw error;
  }
}

/**
 * The cron triggers in wrangler.jsonc. On every trigger, first: give a record that code from
 * before migration 0042 made its owner's space (M19.4b, db/spaces.ts); a repair that throws is
 * logged and the tick goes on. Each minute: fail jobs whose worker is lost (M8.4), the only
 * place that looks for them over all workers (M11.3, ADR-112), and tell the provisioner what
 * waits (M18.3, SPEC 17.14), which on cloud machines starts a machine again for work left
 * waiting (M10.7, ADR-100); a provisioner that throws is logged and the tick goes on. Daily, and
 * on any other call such as `make dev`'s hourly one: the storage sweep (M8.6, ADR-086), which
 * purges the trash (M14.2, ADR-124), removes raw solver output past its retention period (it
 * charges nothing since M18.4), after the lost-job sweep, then deletes the accounts whose grace
 * period is over (M24.4, ADR-278), then removes the solver host's load samples past 14 days
 * (M12.3, ADR-109). Both record a solver host that has gone silent in the
 * event log (M13.1), and both end by handing on the account deletion notices that are due to the
 * extensions' `onAccountDeletion` (M24.12, ADR-288): those of the deletions the daily sweep has
 * just begun or finished, and those a hook threw on, whose wait is over.
 */
async function sweeps(controller: ScheduledController, env: Env, seam: Seam): Promise<void> {
  // First, so that nothing below meets a record without a space (M19.4b, ADR-177 item 8).
  // What it could not repair stays unseen and unclaimed, and the sweeps below pass it by.
  try {
    const repaired = await repairSpaces(env.DB);
    if (repaired > 0) console.log(`Gave ${repaired} records made by earlier code their owner's space.`);
  } catch (error) {
    console.error("Giving records without a space their owner's space failed on the scheduled tick:", error);
  }
  // Then a simulation that earlier code made gets its geometry's first preparation (M20.3a, ADR-211).
  try {
    const prepared = await repairPreparations(env.DB);
    if (prepared > 0) console.log(`Set ${prepared} simulations made by earlier code on their geometry's first preparation.`);
  } catch (error) {
    console.error("Giving simulations without a preparation their geometry's first one failed on the scheduled tick:", error);
  }
  const lost = await sweepLostJobs(env, seam);
  if (lost > 0) console.log(`Failed ${lost} jobs whose worker stopped checking in.`);
  // A solver host gone silent is an event once (M13.1, ADR-125); nothing restarts it (ADR-106).
  // How long that is, is a setting since M23.1a (ADR-321 reading 5).
  for (const host of await recordSilentHosts(env.DB, await hostSilentSeconds(env.DB))) console.log(`Solver host ${host} is offline.`);
  if (controller.cron === EVERY_MINUTE) {
    try {
      await provision(env, seam, new Date(controller.scheduledTime));
    } catch (error) {
      console.error("Telling the machines about waiting work failed on the per-minute tick:", error);
    }
    await tellDeletionsAfter(env, seam, new Date(controller.scheduledTime));
    return;
  }
  const summary = await sweepStorage(env.DB, env.FILES, new Date(controller.scheduledTime));
  console.log(
    `Storage sweep for ${summary.day}: purged ${summary.purgedProjects} projects and ${summary.purgedFolders} folders from the trash, removed the raw output of ${summary.removed} runs.`,
  );
  // Accounts whose 30 days of grace are over are deleted (M24.4, SPEC 14.5, ADR-278). Each step of
  // a deletion is done again until all are, so one that throws is logged and left to the next sweep.
  try {
    const accounts = await purgeDeletedAccounts(env.DB, env.FILES, new Date(controller.scheduledTime));
    if (accounts.begun + accounts.purged + accounts.waiting > 0) {
      console.log(
        `Account deletion: began ${accounts.begun}, finished ${accounts.purged}; ${accounts.waiting} wait for a job of theirs to end.`,
      );
    }
  } catch (error) {
    console.error("Deleting the accounts whose grace period is over failed on the daily sweep; the next sweep carries on:", error);
  }
  // What a server's own records are told of them, and of every earlier change still due (ADR-288).
  await tellDeletionsAfter(env, seam, new Date(controller.scheduledTime));
  const purged = await purgeHostLoad(env.DB);
  if (purged > 0) console.log(`Removed ${purged} solver host load samples older than ${HOST_STATS_DAYS} days.`);
}

/**
 * The scheduled handler for a set of extensions: this repository's sweeps, then the server's
 * own tasks whose cron is the trigger that fired (`ExtraRoutes.scheduled`, SPEC 17.14), each
 * with what it throws caught and logged so that one cannot stop the next. A trigger that only a
 * server's own task names (its deploy configuration adds it) runs that task alone, not the
 * daily sweep that any other unknown trigger runs. The nightly export's trigger runs the export
 * alone (M24.8), then any task of the server's own on it; an export that failed is thrown on
 * after them, so that the trigger's run shows as failed in Cloudflare's dashboard.
 */
function scheduledWith(ext: Extensions): WorkerHandlers["scheduled"] {
  return async (controller, env, ctx) => {
    const seam: Seam = { ext, waitUntil: ctx === undefined ? null : (work) => ctx.waitUntil(work) };
    const tasks = ext.routes.scheduled.filter((task) => task.cron === controller.cron);
    let exportFailed: { error: unknown } | null = null;
    if (controller.cron === DATABASE_EXPORT) {
      try {
        await nightlyExport(controller, env);
      } catch (error) {
        exportFailed = { error };
      }
    } else if (tasks.length === 0 || controller.cron === EVERY_MINUTE || controller.cron === DAILY) {
      await sweeps(controller, env, seam);
    }
    const at = new Date(controller.scheduledTime);
    for (const task of tasks) {
      try {
        await task.run(env, at);
      } catch (error) {
        console.error(`An extension's scheduled task for "${task.cron}" threw; the others still run.`, error);
      }
    }
    if (exportFailed !== null) throw exportFailed.error;
  };
}

/** What the Worker's main module exports as its default: the handlers workerd calls. */
export interface WorkerHandlers {
  fetch: Hono<{ Bindings: Env }>["fetch"];
  /** `ctx` is absent only where a test calls the handler without one. */
  scheduled(controller: ScheduledController, env: Env, ctx?: ExecutionContext): Promise<void>;
}

/**
 * The Worker's `fetch` and `scheduled` handlers for a set of extensions (SPEC 17.14). This
 * repository's own build is `buildWorker(openDefaults)`, the last line of `src/index.ts`; a
 * server with rules of its own passes its implementations from a main module of its own.
 */
export function buildWorker(ext: Extensions): WorkerHandlers {
  return { fetch: buildApp(ext).fetch, scheduled: scheduledWith(ext) } satisfies ExportedHandler<Env>;
}

export type { Env } from "./env";
export type {
  AbusePolicy,
  AccountDeletion,
  Capabilities,
  ComputeProvisioner,
  Entitlements,
  ExtraRoutes,
  Extensions,
  Lane,
  RequestMeta,
  Scheduler,
  SlotClass,
  Standing,
  UsageHooks,
  Verdict,
  WaitingJob,
} from "./extensions";
export { openDefaults } from "./extensions";
// What a server's own routes and tasks may use (M19.16, ADR-179). Handed on as they are: nothing
// here changes the gates or the ledger, and the ledger is still written only by billing/ledger.ts.
export { grantSeconds, type LedgerEntry } from "./billing/ledger";
export type { Seam } from "./seam";
export { requireAccountHolder, requireUser, type SessionEnv } from "./session";
