// SPDX-License-Identifier: AGPL-3.0-or-later
// The admin page's routes (M10.3, ADR-097): the allowlist of Google addresses that may sign in,
// the users, the cloud machine sizes switched on (M10.6, ADR-099), and the solver machines and
// their monthly hours cap (M10.7, ADR-100), and the statistics of each try of a job and of the solver
// host's load (M12.3, ADR-109), and the event log, where each change made here is recorded (M13.1,
// ADR-113, ADR-125), and the dashboard's Overview with pause and resume, and every user's jobs with
// their logs, cancel and re-queue (M13.2, ADR-127), and the reclassify of a failure that returns
// its solver time (M19.13a, ADR-189), and a grant of solver time to a user, each user's way of
// signing in and storage, and the active users today (M19.13b, ADR-191), and every setting and each month's costs
// (M13.3, ADR-128), and every table as CSV or Excel by date range (M13.4, ADR-129), and the alerts
// on the Overview (M13.5, ADR-130), and an account's deletion asked for in its user's place, or taken
// back (M24.13, ADR-299). Only a user with the admin role reaches them (M19.9, ADR-186);
// to anyone else they answer as if they did not exist. Cancel, re-queue, reclassify, a grant, allowlist
// changes and an account's deletion demand a reason and the settings, machine sizes and pause switch take one
// (ADR-186 item 5); each is stored with the action's audit event. Shapes: packages/spec/schemas/admin.schema.json.

import {
  type AdminAlert,
  type AdminEvent,
  type AdminJob,
  type AdminJobLogResponse,
  type AdminJobResponse,
  type AdminJobsResponse,
  type AdminResponse,
  type AdminStorageResponse,
  type CostsResponse,
  type EventsResponse,
  type HostLoadResponse,
  type JobTriesResponse,
  type OverviewResponse,
  type SettingsResponse,
  validateAddAllowedRequest,
  validateAdminAccountDeletionRequest,
  validateAdminDeletionCancelRequest,
  validateGrantTimeRequest,
  validateJobActionRequest,
  validateRemoveAllowedRequest,
  validateSetMachineHoursCapRequest,
  validateSetQueuePausedRequest,
  validateSetSettingRequest,
  validateSwitchCloudSizeRequest,
} from "@clearfea/spec";
import { Hono, type MiddlewareHandler } from "hono";
import { readBody } from "../body";
import { cancelDeletion, deleteAfter, deletionTarget, deletionTime, type DeletionTarget, requestDeletion } from "../db/accounts";
import { addAllowed, isAdminEmail, listAllowed, listUsers, normalEmail, removeAllowed } from "../db/allowlist";
import { adminJob, laneJobs, listAdminJobs } from "../db/adminJobs";
import { currentMonth, monthCosts } from "../db/costs";
import { grantSeconds, jobEntries, returnSeconds } from "../billing/ledger";
import { tellDeletionsAfter } from "../deletionNotices";
import { adminActionEvent, eventStatement, lastPausedAt, listEvents, recordAdminAction } from "../db/events";
import { latestHost, listHosts } from "../db/hosts";
import { jobForAdmin, readJobLogForAdmin } from "../db/jobs";
import { adminCan, SYSTEM_ACCOUNT_ID } from "../db/policy";
import { listCloudSizes, machineMode, switchCloudSize } from "../db/machines";
import {
  type AlertSettings,
  alertSettings,
  LANE_NAMES,
  type LaneSettings,
  laneSettings,
  listSettings,
  queuePaused,
  SETTINGS,
  type SettingDefinition,
  setMachineHoursCap,
  setQueuePaused,
  setSetting,
} from "../db/settings";
import {
  activeUsersToday,
  latestHostLoad,
  listHostLoad,
  listTries,
  type RecentFaults,
  recentFaults,
  storageBySpace,
} from "../db/stats";
import { getUser, isAdmin, personalSpaceId } from "../db/users";
import type { Env } from "../env";
import { toCsv, toXlsx } from "../export/sheet";
import { EXPORT_TABLES, type ExportTable, exportTable, isSnapshot, MAX_EXPORT_ROWS, type Range } from "../export/tables";
import { CANCELLED_BY_ADMIN, cancelAsAdmin, OUT_OF_MEMORY, REQUEUED_BY_ADMIN, requeueAsAdmin } from "../jobs/outcome";
import { solverMachines } from "../launcher";
import { seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";
import { VERIFICATION_USER_ID } from "../session/verification";

export const admin = new Hono<SessionEnv>();

const NOT_FOUND = "There is no such page.";

/**
 * Refuses everyone without the admin role, with the same 404 an unknown address gets. The role
 * alone decides (M19.9, ADR-186): ADMIN_EMAIL is not read here.
 */
const requireAdmin: MiddlewareHandler<SessionEnv> = async (c, next) => {
  if (!(await isAdmin(c.env.DB, c.var.userId))) return c.json({ error: NOT_FOUND }, 404);
  await next();
};

/** Longest reason an admin may state, as admin.schema.json's AdminReason says. */
const MAX_REASON = 500;

/** Said when a demanded reason is missing or blank (ADR-186 item 5). */
export const REASON_WANTED = `State a reason for this, in up to ${MAX_REASON} characters, and try again. Nothing was changed.`;

/** Said when a reason that is only taken is given blank. */
const REASON_BLANK = "A reason, when given, holds some words. Write one or leave the reason out, and try again. Nothing was changed.";

const REASON_LONG = `Keep the reason to ${MAX_REASON} characters and try again. Nothing was changed.`;

/**
 * Reads a body with a `reason` (ADR-186 item 5): demanded, or only taken. A reason that is
 * missing where it is demanded, blank, or too long is refused in its own words (`ofReason`) before
 * the rest of the body is checked; any other fault is the schema's. The reason comes back trimmed,
 * or null when none was given.
 */
async function readReasoned<T extends { reason?: string }>(
  request: Request,
  validate: Parameters<typeof readBody<T>>[1],
  name: string,
  demanded: boolean,
): Promise<{ value: T; reason: string | null } | { error: string; ofReason: boolean }> {
  const raw: unknown = await request
    .clone()
    .json()
    .catch(() => undefined);
  const given = raw !== null && typeof raw === "object" ? (raw as { reason?: unknown }).reason : undefined;
  if (given === undefined) {
    if (demanded) return { error: REASON_WANTED, ofReason: true };
  } else if (typeof given !== "string" || given.trim() === "") {
    return { error: demanded ? REASON_WANTED : REASON_BLANK, ofReason: true };
  } else if (given.length > MAX_REASON) {
    return { error: REASON_LONG, ofReason: true };
  }
  const body = await readBody(request, validate, name, "admin.schema.json");
  if ("error" in body) return { error: body.error, ofReason: false };
  return { value: body.value, reason: body.value.reason?.trim() ?? null };
}

admin.use("*", requireUser, requireAdmin);

/**
 * The accounts the server's own token signs in (M10.9, M19.6a): the verification account and the
 * system account. No person's: they sign in with `token`, are not counted among the active users
 * and are given no solver time (ADR-191).
 */
const SERVER_ACCOUNTS = [VERIFICATION_USER_ID, SYSTEM_ACCOUNT_ID] as const;

async function view(db: D1Database, env: Env): Promise<AdminResponse> {
  const adminEmail = env.ADMIN_EMAIL ?? "";
  const [allowed, users, cloudSizes, machines, solverHost] = await Promise.all([
    listAllowed(db),
    listUsers(db),
    listCloudSizes(db),
    solverMachines(env),
    latestHost(db),
  ]);
  const invited = new Set(allowed.map((a) => a.email));
  return {
    adminEmail: normalEmail(adminEmail),
    allowed,
    users: users.map((u) => ({
      ...u,
      allowed: u.email !== null && (invited.has(normalEmail(u.email)) || isAdminEmail(u.email, adminEmail)),
      signIn: (SERVER_ACCOUNTS as readonly string[]).includes(u.id) ? [...u.signIn, "token"].sort() : u.signIn,
    })),
    machines: machineMode(env),
    cloudSizes,
    solverMachines: machines,
    solverHost,
  };
}

admin.get("/", async (c) => c.json(await view(c.env.DB, c.env)));

/**
 * Each user's storage (M19.13b, SPEC 16.2 Users, ADR-191), measured now from the files of their
 * personal space in one listing of the bucket. A route of its own, so the Users tab's list
 * answers at once and the measure follows it.
 */
admin.get("/storage", async (c) => {
  const measuredAt = new Date().toISOString();
  const [{ spaces, complete }, users] = await Promise.all([storageBySpace(c.env.FILES), listUsers(c.env.DB)]);
  const bySpace = new Map(spaces.map((space) => [space.spaceId, space]));
  const measured = users.flatMap((user) => {
    const space = bySpace.get(personalSpaceId(user.id));
    return space === undefined ? [] : [{ userId: user.id, bytes: space.bytes, files: space.files }];
  });
  return c.json({ measuredAt, complete, users: measured } satisfies AdminStorageResponse);
});

/** Solver time as the event log writes it: whole hours and minutes, or seconds. */
function solverTime(seconds: number): string {
  if (seconds % 60 !== 0) return `${seconds} s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * Gives a user solver time (M19.13b, SPEC 15.7 item 5, 16.1 item 2, 16.2 Users, ADR-191): one
 * grant entry written by the ledger's `grantSeconds`, with the reason the admin states, which is
 * demanded, and the admin as the actor; then the audit event. The system account is given
 * none (it holds the examples, which no signed-in user changes), nor is the verification account.
 * Answers with the dashboard's view, as the allowlist changes do.
 */
admin.post("/users/:id/grant", async (c) => {
  const body = await readReasoned(c.req.raw, validateGrantTimeRequest, "GrantTimeRequest", true);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const reason = body.reason;
  if (reason === null) return c.json({ error: REASON_WANTED }, 400);
  const user = await getUser(c.env.DB, c.req.param("id"));
  if (user === null) return c.json({ error: "There is no such user. Reload the Users tab and try again." }, 404);
  if ((SERVER_ACCOUNTS as readonly string[]).includes(user.id)) {
    return c.json(
      { error: "This account is the server's own, signed in by its token, and is given no solver time. Nothing was changed." },
      403,
    );
  }
  const { seconds } = body.value;
  const entry = await grantSeconds(c.env.DB, user.id, seconds, reason, c.var.userId, { env: c.env, seam: seamOf(c) });
  await recordAdminAction(
    c.env.DB,
    c.var.userId,
    `Gave ${user.email ?? user.name} ${solverTime(seconds)} of solver time.`,
    { action: "time_grant", user: user.id, seconds, seq: entry.seq },
    { reason },
  );
  return c.json(await view(c.env.DB, c.env));
});

/** No such user, for the deletion's routes. */
const NO_USER = "There is no such user. Reload the Users tab and try again.";

/**
 * How the audit events of an account's deletion name the account: by its address, which the sweep
 * takes out of every event about the account (ADR-278 item 6), or by its id when it has none (a
 * local test user), since the sweep takes a login out of the account's own events alone.
 */
function accountName(account: DeletionTarget): string {
  return account.email ?? `local test user ${account.id}`;
}

/**
 * The admin's reason with the account's address, wherever it is typed in it in whatever case,
 * written as the row holds it: the sweep takes the address out of the events about the account as
 * the row holds it and in lower case (ADR-278 item 6), so "Pat.Person@Example.com" typed for a row
 * holding "pat.person@example.com" would outlive the deletion.
 */
export function addressAsStored(reason: string, email: string | null): string {
  if (email === null || email === "") return reason;
  // A function, not a string, writes the address in: a "$" in it is then no pattern.
  return reason.replace(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), () => email);
}

/** The address an account signs in with, as the admin types it again; a local test user's login. */
function signInName(account: DeletionTarget): string {
  return account.email ?? account.login;
}

/** Why an admin may not act on this account's deletion, or null when they may (M24.13, ADR-299). */
function deletionRefusal(account: DeletionTarget, adminId: string): { error: string; status: 403 | 409 } | null {
  if ((SERVER_ACCOUNTS as readonly string[]).includes(account.id)) {
    return { error: "This account is the server's own, signed in by its token, and is nobody's to delete. Nothing was changed.", status: 403 };
  }
  if (account.deletedAt !== null) {
    return {
      error: `This account's deletion began at ${deletionTime(account.deletedAt)} and cannot be asked for or taken back any more. Nothing was changed.`,
      status: 409,
    };
  }
  if (account.id === adminId) {
    return {
      error: "This is your own account. Ask for its deletion on your Profile page, as anyone does, by typing your address there. Nothing was changed.",
      status: 403,
    };
  }
  return null;
}

/**
 * Sets another user's account to be deleted in the user's place (M24.13, SPEC 14.5, 16.1 item 2,
 * ADR-299), for a person who asked the server's operator and cannot sign in to ask themselves:
 * the same `requestDeletion` as their own Profile page, with the admin's id and the audit event in
 * its batch. From there it is the same deletion: 30 days held to reading, which the user may cancel
 * as their own, the same notices to a server's own records (`onAccountDeletion`, ADR-288), then the
 * daily sweep. The admin types the account's address again, as the user would, and states a
 * reason, which is demanded. Refused for the server's own accounts, an account whose deletion has
 * begun, the admin's own (their Profile page asks for it) and, by the statement itself, the last
 * admin who is not set to be deleted. Asking again for an account already set to be deleted, by
 * whoever, changes nothing and writes nothing. Answers with the dashboard's view.
 */
admin.post("/users/:id/deletion", async (c) => {
  const body = await readReasoned(c.req.raw, validateAdminAccountDeletionRequest, "AdminAccountDeletionRequest", true);
  if ("error" in body) {
    return c.json(
      { error: body.ofReason ? body.error : "Type the address the account signs in with, and state a reason, then try again. Nothing was changed." },
      400,
    );
  }
  const reason = body.reason;
  if (reason === null) return c.json({ error: REASON_WANTED }, 400);
  const account = await deletionTarget(c.env.DB, c.req.param("id"));
  if (account === null) return c.json({ error: NO_USER }, 404);
  const refusal = deletionRefusal(account, c.var.userId);
  if (refusal !== null) return c.json({ error: refusal.error }, refusal.status);
  const name = signInName(account);
  if (body.value.confirm.trim().toLowerCase() !== name.trim().toLowerCase()) {
    return c.json(
      {
        error: `To set this account to be deleted, type ${name}, the ${account.email === null ? "login" : "address"} it signs in with, exactly as shown. Nothing was changed.`,
      },
      400,
    );
  }
  const now = new Date().toISOString();
  const after = deleteAfter(now);
  const audit = adminActionEvent(
    c.var.userId,
    `Set the account of ${accountName(account)} to be deleted after ${deletionTime(after)}, in the user's place.`,
    { action: "account_deletion", user: account.id, deleteAfter: after },
    { reason: addressAsStored(reason, account.email) },
  );
  const pending = await requestDeletion(c.env.DB, account.id, now, { adminId: c.var.userId, audit });
  if (pending === null) {
    return c.json(
      {
        error:
          "Nothing was changed: the account changed while you asked, or it holds the admin role and no other admin would be left who is not set to be deleted. Reload the Users tab and try again.",
      },
      409,
    );
  }
  await tellDeletionsAfter(c.env, seamOf(c), new Date(), account.id);
  return c.json(await view(c.env.DB, c.env));
});

/**
 * Takes back a deletion an admin asked for (M24.13, ADR-299), before the sweep begins it, through
 * the same `cancelDeletion` as the user's own Profile page, with the audit event in its batch and
 * the same notice to a server's own records. Never a deletion the user asked for themselves: only
 * they take that back. The reason is demanded. Answers with the dashboard's view.
 */
admin.delete("/users/:id/deletion", async (c) => {
  const body = await readReasoned(c.req.raw, validateAdminDeletionCancelRequest, "AdminDeletionCancelRequest", true);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const reason = body.reason;
  if (reason === null) return c.json({ error: REASON_WANTED }, 400);
  const account = await deletionTarget(c.env.DB, c.req.param("id"));
  if (account === null) return c.json({ error: NO_USER }, 404);
  const refusal = deletionRefusal(account, c.var.userId);
  if (refusal !== null) return c.json({ error: refusal.error }, refusal.status);
  if (account.deletion === null) {
    return c.json({ error: "This account is not set to be deleted, so there is nothing to cancel." }, 409);
  }
  if (account.deletion.requestedBy === "user") {
    return c.json(
      { error: "The user asked for this deletion themselves, so only they can cancel it, from their Profile page. Nothing was changed." },
      403,
    );
  }
  const audit = adminActionEvent(
    c.var.userId,
    `Cancelled the deletion of the account of ${accountName(account)}, which an admin had asked for.`,
    { action: "account_deletion_cancel", user: account.id },
    { reason: addressAsStored(reason, account.email) },
  );
  if (!(await cancelDeletion(c.env.DB, account.id, new Date().toISOString(), { adminId: c.var.userId, audit }))) {
    return c.json({ error: "Nothing was changed: the deletion changed while you cancelled it. Reload the Users tab and try again." }, 409);
  }
  await tellDeletionsAfter(c.env, seamOf(c), new Date(), account.id);
  return c.json(await view(c.env.DB, c.env));
});

admin.post("/allowed", async (c) => {
  const body = await readReasoned(c.req.raw, validateAddAllowedRequest, "AddAllowedRequest", true);
  if ("error" in body) {
    return c.json({ error: body.ofReason ? body.error : "Type one email address, such as colleague@gmail.com, and try again." }, 400);
  }
  if (isAdminEmail(body.value.email, c.env.ADMIN_EMAIL)) {
    return c.json({ error: "That is the address ADMIN_EMAIL names, which can always sign in. Nothing was added." }, 400);
  }
  await addAllowed(c.env.DB, body.value.email);
  const email = normalEmail(body.value.email);
  await recordAdminAction(c.env.DB, c.var.userId, `Invited ${email}.`, { action: "allowlist_add", email }, { reason: body.reason });
  return c.json(await view(c.env.DB, c.env));
});

admin.delete("/allowed/:email", async (c) => {
  const body = await readReasoned(c.req.raw, validateRemoveAllowedRequest, "RemoveAllowedRequest", true);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const removed = await removeAllowed(c.env.DB, c.req.param("email"));
  if (!removed) return c.json({ error: "That address is not on the list. Reload the admin page." }, 404);
  const email = normalEmail(c.req.param("email"));
  await recordAdminAction(
    c.env.DB,
    c.var.userId,
    `Removed ${email} from the invited addresses and ended their sessions.`,
    { action: "allowlist_remove", email },
    { reason: body.reason },
  );
  return c.json(await view(c.env.DB, c.env));
});

admin.put("/machine-sizes/:name", async (c) => {
  const body = await readReasoned(c.req.raw, validateSwitchCloudSizeRequest, "SwitchCloudSizeRequest", false);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const outcome = await switchCloudSize(c.env.DB, c.req.param("name"), body.value.enabled);
  if (outcome === "not_cloud") {
    return c.json({ error: "There is no cloud machine size of that name. Reload the admin page." }, 404);
  }
  if (outcome === "default") {
    return c.json(
      { error: "The default size runs every import, mesh and report, so it stays on. Nothing was changed." },
      400,
    );
  }
  const size = c.req.param("name");
  const { enabled } = body.value;
  await recordAdminAction(
    c.env.DB,
    c.var.userId,
    `Switched the ${size} machine size ${enabled ? "on" : "off"}.`,
    { action: "machine_size", size, enabled },
    { reason: body.reason },
  );
  return c.json(await view(c.env.DB, c.env));
});

admin.put("/machine-hours-cap", async (c) => {
  const body = await readReasoned(c.req.raw, validateSetMachineHoursCapRequest, "SetMachineHoursCapRequest", false);
  if ("error" in body) {
    return c.json({ error: body.ofReason ? body.error : "Type a whole number of hours from 0 to 744, such as 60, and try again." }, 400);
  }
  await setMachineHoursCap(c.env.DB, body.value.hours);
  const { hours } = body.value;
  await recordAdminAction(
    c.env.DB,
    c.var.userId,
    `Set the monthly machine-hours cap to ${hours} h.`,
    { action: "machine_hours_cap", hours },
    { reason: body.reason },
  );
  return c.json(await view(c.env.DB, c.env));
});

/** Most tries one read of the statistics returns, and how many by default. */
const MAX_TRIES = 500;
const DEFAULT_TRIES = 100;

/** An ISO 8601 UTC time as the database stores them, or null for anything else. */
function isoTime(text: string | undefined): string | null {
  if (text === undefined) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * The statistics of jobs' tries, newest first (M12.3, ADR-109): of one job (?job=), of the jobs of
 * one record such as a run (?target=), or of every job, paged with ?before= (a claim time) and
 * ?limit= (up to 500).
 */
admin.get("/stats/jobs", async (c) => {
  const limitText = c.req.query("limit");
  const limit = limitText === undefined ? DEFAULT_TRIES : Number(limitText);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TRIES) {
    return c.json({ error: `Ask for 1 to ${MAX_TRIES} tries with ?limit=.` }, 400);
  }
  const beforeText = c.req.query("before");
  const before = isoTime(beforeText);
  if (beforeText !== undefined && before === null) {
    return c.json({ error: "Give ?before= as an ISO 8601 time, such as 2026-10-22T12:00:00Z." }, 400);
  }
  const tries = await listTries(c.env.DB, {
    jobId: c.req.query("job"),
    targetId: c.req.query("target"),
    before: before ?? undefined,
    limit,
  });
  return c.json({ tries } satisfies JobTriesResponse);
});

/** The solver host's load samples since ?since= (default the last hour), oldest first, at most a day's. */
admin.get("/stats/host", async (c) => {
  const sinceText = c.req.query("since");
  const since = sinceText === undefined ? new Date(Date.now() - 3600_000).toISOString() : isoTime(sinceText);
  if (since === null) return c.json({ error: "Give ?since= as an ISO 8601 time, such as 2026-10-22T12:00:00Z." }, 400);
  return c.json({ samples: await listHostLoad(c.env.DB, since) } satisfies HostLoadResponse);
});

const EVENT_KINDS: AdminEvent["kind"][] = [
  "sign_in",
  "sign_in_refused",
  "job_failed",
  "job_retried",
  "host_online",
  "host_offline",
  "manager_started",
  "admin_action",
  "example_not_stored",
];
const EVENT_LEVELS: AdminEvent["level"][] = ["info", "warning", "error"];

/** Most events one read returns, and how many by default. */
const MAX_EVENTS = 500;
const DEFAULT_EVENTS = 100;

/**
 * The event log, newest first (M13.1, ADR-113, ADR-125): of one kind (?kind=), level (?level=) or
 * user (?user=), from ?since= and before ?before= (times, which also page on), at most ?limit=.
 */
admin.get("/events", async (c) => {
  const limitText = c.req.query("limit");
  const limit = limitText === undefined ? DEFAULT_EVENTS : Number(limitText);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_EVENTS) {
    return c.json({ error: `Ask for 1 to ${MAX_EVENTS} events with ?limit=.` }, 400);
  }
  const kind = c.req.query("kind");
  if (kind !== undefined && !EVENT_KINDS.includes(kind as AdminEvent["kind"])) {
    return c.json({ error: `Give ?kind= as one of ${EVENT_KINDS.join(", ")}.` }, 400);
  }
  const level = c.req.query("level");
  if (level !== undefined && !EVENT_LEVELS.includes(level as AdminEvent["level"])) {
    return c.json({ error: `Give ?level= as one of ${EVENT_LEVELS.join(", ")}.` }, 400);
  }
  const times: Record<"since" | "before", string | undefined> = { since: undefined, before: undefined };
  for (const name of ["since", "before"] as const) {
    const text = c.req.query(name);
    const time = isoTime(text);
    if (text !== undefined && time === null) {
      return c.json({ error: `Give ?${name}= as an ISO 8601 time, such as 2026-10-22T12:00:00Z.` }, 400);
    }
    times[name] = time ?? undefined;
  }
  const events = await listEvents(c.env.DB, { kind, level, userId: c.req.query("user"), ...times, limit });
  return c.json({ events } satisfies EventsResponse);
});

/** Bytes as GiB with one decimal, for the alerts. */
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

const tries = (n: number) => (n === 1 ? "1 try" : `${n} tries`);

/**
 * What the admin should act on (M13.2, ADR-127; M13.5, ADR-130), shown on the dashboard only
 * (the maintainer, 2026-10-22): no solver host, a silent one, a paused queue, a low disk on the host,
 * tries out of memory and repeated faults of the platform. Nothing here restarts or starts a
 * machine: the admin restarts the VPS by hand.
 */
function alerts(
  overview: Omit<OverviewResponse, "alerts" | "activeUsersToday">,
  limits: AlertSettings,
  faults: RecentFaults,
): AdminAlert[] {
  const list: AdminAlert[] = [];
  if (overview.machines === "vps" && overview.host === null) {
    list.push({
      kind: "no_host",
      level: "error",
      message:
        "No solver host has checked in yet, so queued jobs wait and none starts. Start the compute manager on the VPS (docs/DEPLOYMENT.md).",
    });
  } else if (overview.host !== null && !overview.host.online) {
    // The host that checked in last is silent, so every host is: the solver is offline, on any
    // server a host has checked in to (M23.1a, ADR-321 reading 5).
    list.push({
      kind: "host_offline",
      level: "error",
      message: `The solver host ${overview.host.host} has not checked in since ${overview.host.lastSeenAt}, so new jobs are refused and queued work waits. Restart the VPS by hand (docs/DEPLOYMENT.md); nothing starts a new one. If every solver host is gone for good, delete their rows of the hosts table (docs/DEPLOYMENT.md 4.6).`,
    });
  }
  if (overview.load !== null && overview.load.diskFreeBytes < limits.diskFreeBytes) {
    const { host, diskFreeBytes, diskTotalBytes } = overview.load;
    list.push({
      kind: "disk_low",
      level: "warning",
      message: `The solver host ${host} has ${gib(diskFreeBytes)} free of ${gib(diskTotalBytes)} on its scratch disk, below the ${gib(limits.diskFreeBytes)} alert. Its lanes stop taking jobs at CLEARFEA_SCRATCH_MIN_FREE (20 GiB by default). Remove old images and stopped containers on the VPS (docker system prune), or give it a larger disk.`,
    });
  }
  if (faults.outOfMemory > 0 && faults.lastOutOfMemory !== null) {
    const { jobId, at } = faults.lastOutOfMemory;
    list.push({
      kind: "out_of_memory",
      level: "warning",
      message: `${tries(faults.outOfMemory)} ran out of memory in the last ${limits.windowHours} h, the latest of job ${jobId} at ${at}. Look at its peak memory in Jobs and runs: the memory of the host's solver slots may be set too high for the machine.`,
    });
  }
  if (faults.platformFaults >= limits.platformFailures && faults.lastPlatformFault !== null) {
    const { jobId, at, cause } = faults.lastPlatformFault;
    list.push({
      kind: "platform_failures",
      level: "error",
      message: `${tries(faults.platformFaults)} ended by a fault in ClearFEA in the last ${limits.windowHours} h, the latest of job ${jobId} at ${at}${cause === null ? "" : ` (${cause})`}. Look at the job_failed and job_retried events and the jobs' logs; if the host is the cause, pause the queue and restart the VPS by hand.`,
    });
  }
  if (overview.paused) {
    const waiting = overview.lanes.reduce((sum, lane) => sum + lane.queued.length, 0);
    list.push({
      kind: "queue_paused",
      level: "warning",
      message: `The queue is paused, so no job starts; ${waiting === 1 ? "1 job waits" : `${waiting} jobs wait`}. Jobs already running finish. Resume it when you are done.`,
    });
  }
  return list;
}

async function overview(env: Env): Promise<OverviewResponse> {
  const [paused, hosts, lanes, limits, activeToday] = await Promise.all([
    queuePaused(env.DB),
    listHosts(env.DB),
    laneJobs(env.DB),
    alertSettings(env.DB),
    activeUsersToday(env.DB, SERVER_ACCOUNTS),
  ]);
  // The host that checked in last: the one whose load the Overview shows, and whose silence is every host's.
  const host = hosts[0] ?? null;
  const [pausedAt, load, faults] = await Promise.all([
    paused ? lastPausedAt(env.DB) : null,
    host === null ? null : latestHostLoad(env.DB, host.host),
    recentFaults(env.DB, limits.windowHours, OUT_OF_MEMORY, [CANCELLED_BY_ADMIN, REQUEUED_BY_ADMIN]),
  ]);
  const view = { machines: machineMode(env), paused, pausedAt, host, hosts, load, lanes };
  return { ...view, alerts: alerts(view, limits, faults), activeUsersToday: activeToday };
}

/** The solver hosts (M23.1a), their lanes and queues, pause, and the alerts (M13.2). */
admin.get("/overview", async (c) => c.json(await overview(c.env)));

/** Pauses or resumes the queue (ADR-127): while paused no job starts; running jobs finish. */
admin.put("/queue-paused", async (c) => {
  const body = await readReasoned(c.req.raw, validateSetQueuePausedRequest, "SetQueuePausedRequest", false);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const { paused } = body.value;
  // Pausing a paused queue changes nothing, so it is not recorded twice.
  if (await setQueuePaused(c.env.DB, paused)) {
    await recordAdminAction(
      c.env.DB,
      c.var.userId,
      paused ? "Paused the queue: no job starts until it is resumed." : "Resumed the queue.",
      { action: paused ? "queue_pause" : "queue_resume" },
      { reason: body.reason },
    );
  }
  return c.json(await overview(c.env));
});

const JOB_STATUSES: AdminJob["status"][] = [
  "queued",
  "claimed",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "stopped_at_limit",
];
const JOB_TYPES: AdminJob["type"][] = ["noop", "import", "prepare", "mesh", "solve", "report"];

/** Most jobs one read returns, and how many by default. */
const MAX_JOBS = 500;
const DEFAULT_JOBS = 100;

/**
 * Every user's jobs, newest first (M13.2): of one status (?status=, or ?status=active for queued,
 * claimed and running), type (?type=) or user (?user=), created from ?since= and before ?before=
 * (times, which also page on), at most ?limit=.
 */
admin.get("/jobs", async (c) => {
  const limitText = c.req.query("limit");
  const limit = limitText === undefined ? DEFAULT_JOBS : Number(limitText);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_JOBS) {
    return c.json({ error: `Ask for 1 to ${MAX_JOBS} jobs with ?limit=.` }, 400);
  }
  const status = c.req.query("status");
  if (status !== undefined && status !== "active" && !JOB_STATUSES.includes(status as AdminJob["status"])) {
    return c.json({ error: `Give ?status= as active or one of ${JOB_STATUSES.join(", ")}.` }, 400);
  }
  const type = c.req.query("type");
  if (type !== undefined && !JOB_TYPES.includes(type as AdminJob["type"])) {
    return c.json({ error: `Give ?type= as one of ${JOB_TYPES.join(", ")}.` }, 400);
  }
  const times: Record<"since" | "before", string | undefined> = { since: undefined, before: undefined };
  for (const name of ["since", "before"] as const) {
    const text = c.req.query(name);
    const time = isoTime(text);
    if (text !== undefined && time === null) {
      return c.json({ error: `Give ?${name}= as an ISO 8601 time, such as 2026-10-22T12:00:00Z.` }, 400);
    }
    times[name] = time ?? undefined;
  }
  const jobs = await listAdminJobs(c.env.DB, {
    statuses:
      status === undefined
        ? undefined
        : status === "active"
          ? ["queued", "claimed", "running"]
          : [status as AdminJob["status"]],
    type: type as AdminJob["type"] | undefined,
    userId: c.req.query("user"),
    ...times,
    limit,
  });
  return c.json({ jobs } satisfies AdminJobsResponse);
});

const NO_JOB = "There is no job with that id. Reload the dashboard.";

/** Any user's job's log after chunk ?after= (0 for the whole log), for support. */
admin.get("/jobs/:id/log", async (c) => {
  const after = Number(c.req.query("after") ?? "0");
  if (!Number.isInteger(after) || after < 0) {
    return c.json({ error: "?after= must be a whole number of log chunks, 0 or more." }, 400);
  }
  const job = await jobForAdmin(c.env.DB, c.req.param("id"));
  if (job === null) return c.json({ error: NO_JOB }, 404);
  const log = await readJobLogForAdmin(c.env.DB, job, after);
  return c.json(log satisfies AdminJobLogResponse);
});

const JOB_NAME: Record<AdminJob["type"], string> = {
  noop: "no-op job",
  import: "import",
  prepare: "prepare job",
  mesh: "mesh job",
  solve: "solve",
  report: "report job",
};

/** A job of the system space is changed by no signed-in user, the admin included (SPEC 14.2, db/policy.ts). */
const EXAMPLES_JOB = "This job belongs to the examples, which no signed-in user can change, so it cannot be cancelled or queued again here.";

/** Ends a queued, claimed or running job of any user, counting nothing, and records who did. */
admin.post("/jobs/:id/cancel", async (c) => {
  const body = await readReasoned(c.req.raw, validateJobActionRequest, "JobActionRequest", true);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const job = await jobForAdmin(c.env.DB, c.req.param("id"));
  if (job === null) return c.json({ error: NO_JOB }, 404);
  if (!adminCan("write", job)) return c.json({ error: EXAMPLES_JOB }, 403);
  if (job.status !== "queued" && job.status !== "claimed" && job.status !== "running") {
    return c.json({ error: "The job has already ended, so there is nothing to cancel." }, 409);
  }
  const ended = await cancelAsAdmin(c.env, job, seamOf(c));
  if (ended === null) return c.json({ error: "The job changed while you cancelled it. Reload and try again." }, 409);
  await recordAdminAction(
    c.env.DB,
    c.var.userId,
    `Cancelled a ${JOB_NAME[job.type]} (${job.status}, try ${job.attempt}); no solver time is counted.`,
    { action: "job_cancel", jobId: job.id, owner: job.ownerId, status: job.status, attempt: job.attempt },
    { jobId: job.id, reason: body.reason },
  );
  return c.json({ job: (await adminJob(c.env.DB, job.id)) as AdminJob } satisfies AdminJobResponse);
});

/** Takes a claimed or running job from its worker and queues it again, counting nothing. */
admin.post("/jobs/:id/requeue", async (c) => {
  const body = await readReasoned(c.req.raw, validateJobActionRequest, "JobActionRequest", true);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const job = await jobForAdmin(c.env.DB, c.req.param("id"));
  if (job === null) return c.json({ error: NO_JOB }, 404);
  if (!adminCan("write", job)) return c.json({ error: EXAMPLES_JOB }, 403);
  if (job.status !== "claimed" && job.status !== "running") {
    return c.json(
      {
        error:
          job.status === "queued"
            ? "The job is already queued."
            : "The job has ended, so it cannot be queued again; its owner can run it again.",
      },
      409,
    );
  }
  if (job.stopRequested !== null) {
    return c.json({ error: "The job is being stopped as its owner or its stop limit asked, so cancel it instead." }, 409);
  }
  const requeued = await requeueAsAdmin(c.env, job);
  if (requeued === null) return c.json({ error: "The job changed while you queued it again. Reload and try again." }, 409);
  await recordAdminAction(
    c.env.DB,
    c.var.userId,
    `Queued a ${JOB_NAME[job.type]} again, taking it from ${job.claimedBy ?? "its worker"} on try ${job.attempt}.`,
    { action: "job_requeue", jobId: job.id, owner: job.ownerId, worker: job.claimedBy, attempt: job.attempt },
    { jobId: job.id, reason: body.reason },
  );
  return c.json({ job: (await adminJob(c.env.DB, job.id)) as AdminJob } satisfies AdminJobResponse);
});

/** A job of the system space is reclassified by no signed-in user, the admin included (SPEC 14.2). */
const EXAMPLES_FAILURE = "This job belongs to the examples, which no signed-in user can change, so its failure cannot be reclassified here.";

/**
 * Reclassifies a failure of class user as a fault in ClearFEA (M19.13a, SPEC 10.7, 16.2, ADR-189):
 * the job's solver time returns to its owner through one return entry of the ledger, at most one
 * per job, with the reason the admin states, which the owner reads on the run. The other direction
 * is not built (ADR-173 reading 12). The return entry and the audit event are one batch.
 */
admin.post("/jobs/:id/reclassify", async (c) => {
  const body = await readReasoned(c.req.raw, validateJobActionRequest, "JobActionRequest", true);
  if ("error" in body) return c.json({ error: body.error }, 400);
  const reason = body.reason;
  if (reason === null) return c.json({ error: REASON_WANTED }, 400);
  const job = await jobForAdmin(c.env.DB, c.req.param("id"));
  if (job === null) return c.json({ error: NO_JOB }, 404);
  if (!adminCan("write", job)) return c.json({ error: EXAMPLES_FAILURE }, 403);
  const { use, returned } = await jobEntries(c.env.DB, job.ownerId, job.id);
  if (returned !== null) {
    return c.json(
      { error: `This failure was reclassified at ${returned.createdAt} and its solver time returned then. A job is reclassified once.` },
      409,
    );
  }
  if (job.status !== "failed") {
    return c.json({ error: "Only a failed job can be reclassified, and this one did not fail. Nothing was changed." }, 409);
  }
  if (job.failureCategory !== "user_fault") {
    return c.json(
      { error: "This failure is already a fault in ClearFEA, which counts no solver time, so there is nothing to reclassify." },
      409,
    );
  }
  if (use === null) {
    return c.json(
      { error: "This job counted no solver time (only mesh and solve jobs do), so there is nothing to return. Nothing was changed." },
      409,
    );
  }
  const seconds = use.seconds;
  const audit = eventStatement(
    c.env.DB,
    adminActionEvent(
      c.var.userId,
      `Reclassified the failure of a ${JOB_NAME[job.type]} as a fault in ClearFEA; ${seconds} s of solver time returned to its owner.`,
      { action: "job_reclassify", jobId: job.id, owner: job.ownerId, cause: job.failureCause, seconds },
      { jobId: job.id, reason },
    ),
    { afterAChange: true },
  );
  const entry = await returnSeconds(c.env.DB, job.id, reason, c.var.userId, { env: c.env, seam: seamOf(c) }, audit);
  if (entry === null) return c.json({ error: "The job changed while you reclassified it. Reload and try again." }, 409);
  return c.json({ job: (await adminJob(c.env.DB, job.id)) as AdminJob } satisfies AdminJobResponse);
});

/** A stored value as the dashboard shows it, such as "5 GiB" or "17 USD". */
function shown(definition: SettingDefinition, value: number): string {
  return `${Number((value / definition.scale).toPrecision(6))} ${definition.unit}`;
}

const settingsView = async (db: D1Database): Promise<SettingsResponse> => ({ settings: await listSettings(db) });

/** Every setting the dashboard edits, with its stored value and what it allows (M13.3, ADR-128). */
admin.get("/settings", async (c) => c.json(await settingsView(c.env.DB)));

/** Changes one setting and records the change; an unchanged value records nothing. */
/**
 * A lane's stop time never below its longest estimate, nor the quick lane's longest estimate above
 * the standard lane's (SPEC 10.4; M23.2a): a run sorted into a lane must be able to finish there.
 */
function laneOrderProblem(current: LaneSettings, name: string, value: number): string | null {
  const key = (Object.keys(LANE_NAMES) as (keyof LaneSettings)[]).find((k) => LANE_NAMES[k] === name);
  if (key === undefined) return null;
  const next = { ...current, [key]: value };
  if (next.quickStop < next.quickAdmit) return "The quick lane's stop time must be at least its longest estimate. Nothing was changed.";
  if (next.standardStop < next.standardAdmit) return "The standard lane's stop time must be at least its longest estimate. Nothing was changed.";
  if (next.quickAdmit > next.standardAdmit) return "The quick lane's longest estimate must be at most the standard lane's. Nothing was changed.";
  return null;
}

admin.put("/settings/:name", async (c) => {
  const definition = SETTINGS.find((entry) => entry.name === c.req.param("name"));
  if (definition === undefined) return c.json({ error: "There is no setting of that name. Reload the dashboard." }, 404);
  const body = await readReasoned(c.req.raw, validateSetSettingRequest, "SetSettingRequest", false);
  if ("error" in body && body.ofReason) return c.json({ error: body.error }, 400);
  const { value } = "error" in body ? { value: Number.NaN } : body.value;
  if (!Number.isInteger(value) || value < definition.min || value > definition.max) {
    return c.json(
      {
        error: `Give "${definition.label}" a value from ${shown(definition, definition.min)} to ${shown(definition, definition.max)}. Nothing was changed.`,
      },
      400,
    );
  }
  const lanes = laneOrderProblem(await laneSettings(c.env.DB), definition.name, value);
  if (lanes !== null) return c.json({ error: lanes }, 400);
  const previous = await setSetting(c.env.DB, definition.name, value);
  if (previous !== null) {
    await recordAdminAction(
      c.env.DB,
      c.var.userId,
      `Changed "${definition.label}" from ${shown(definition, previous)} to ${shown(definition, value)}.`,
      { action: "setting", name: definition.name, from: previous, to: value },
      { reason: "error" in body ? null : body.reason },
    );
  }
  return c.json(await settingsView(c.env.DB));
});

/** One calendar month's (UTC) usage and the monthly hosting amounts noted in the settings, ?month=YYYY-MM, this month by default. */
admin.get("/costs", async (c) => {
  const month = c.req.query("month") ?? currentMonth();
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return c.json({ error: "Give ?month= as a year and month, such as 2026-10." }, 400);
  }
  return c.json((await monthCosts(c.env.DB, month)) satisfies CostsResponse);
});

const DAY = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** A `YYYY-MM-DD` day as the ISO time it starts (UTC), or null when it is no such day. */
function dayStart(day: string): string | null {
  if (!DAY.test(day)) return null;
  const time = new Date(`${day}T00:00:00.000Z`);
  return time.toISOString().slice(0, 10) === day ? time.toISOString() : null;
}

/**
 * The admin's export (M13.4, ADR-129): `/export/<table>.csv`, `/export/<table>.xlsx` or
 * `/export/all.xlsx` (every table, a sheet each), of the days ?from= to ?to= (YYYY-MM-DD, UTC,
 * both included; this month so far by default). The invited addresses and the settings are as of
 * now. A table of more than 50,000 rows asks for a shorter range.
 */
admin.get("/export/:file", async (c) => {
  const match = /^([a-z-]+)\.(csv|xlsx)$/.exec(c.req.param("file"));
  const name = match?.[1];
  const format = match?.[2];
  if (name === undefined || (name !== "all" && !EXPORT_TABLES.includes(name as ExportTable))) {
    return c.json({ error: `Export one of ${EXPORT_TABLES.join(", ")} as .csv or .xlsx, or all.xlsx.` }, 404);
  }
  if (name === "all" && format !== "xlsx") {
    return c.json({ error: "Every table together exports as Excel only (all.xlsx); CSV holds one table a file." }, 400);
  }
  const today = new Date().toISOString().slice(0, 10);
  const fromDay = c.req.query("from") ?? `${today.slice(0, 7)}-01`;
  const toDay = c.req.query("to") ?? today;
  const from = dayStart(fromDay);
  const toStart = dayStart(toDay);
  if (from === null || toStart === null) {
    return c.json({ error: "Give ?from= and ?to= as days, such as 2026-10-01 and 2026-10-22." }, 400);
  }
  if (toStart < from) return c.json({ error: "The range ends before it starts. Choose a later end day." }, 400);
  const range: Range = { from, to: new Date(Date.parse(toStart) + 86_400_000).toISOString() };
  const names = name === "all" ? [...EXPORT_TABLES] : [name as ExportTable];
  const tables = [];
  for (const table of names) {
    const result = await exportTable(c.env.DB, table, range);
    if (result === "too_many") {
      return c.json(
        {
          error: `The ${table} table has more than ${MAX_EXPORT_ROWS.toLocaleString("en-US")} rows from ${fromDay} to ${toDay}. Choose a shorter range and export it in parts.`,
        },
        400,
      );
    }
    tables.push(result);
  }
  const days = names.every(isSnapshot) ? today : `${fromDay}-to-${toDay}`;
  const filename = `clearfea-${name}-${days}.${format}`;
  const headers = { "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" };
  if (format === "csv") {
    return c.body(toCsv(tables[0] as (typeof tables)[number]), 200, { ...headers, "Content-Type": "text/csv; charset=utf-8" });
  }
  return c.body(toXlsx(tables), 200, {
    ...headers,
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
});
