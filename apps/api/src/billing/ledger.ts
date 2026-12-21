// SPDX-License-Identifier: AGPL-3.0-or-later
// The ledger (SPEC 15.7, ADR-033, ADR-168, ADR-169): append-only entries of whole seconds of
// solver time, each a use, a return or a grant. Nothing here updates or deletes an entry, and
// nothing outside this module writes one: a job's use is written by `useStatement`, in the batch
// that completes the job, a return by `returnSeconds` when an admin reclassifies a failure
// (ADR-189), and a grant by `grantSeconds`. Reads are owner-scoped.

import type { LedgerKind, UsageJob, UsageLane, UsageView } from "@clearfea/spec";
import type { Env } from "../env";
import { notify, type Seam } from "../seam";

export interface LedgerEntry {
  seq: number;
  kind: LedgerKind;
  /** For a use, the job type; otherwise the stated reason. */
  reason: string;
  /** Whole seconds, 0 or more; the kind says which way they count. */
  seconds: number;
  jobId: string | null;
  /** Who wrote a return or a grant; null for a use. */
  actor: string | null;
  createdAt: string;
}

interface LedgerRow {
  seq: number;
  owner_id: string;
  kind: LedgerKind;
  reason: string;
  seconds: number;
  job_id: string | null;
  actor: string | null;
  created_at: string;
}

function toEntry(row: LedgerRow): LedgerEntry {
  return {
    seq: row.seq,
    kind: row.kind,
    reason: row.reason,
    seconds: row.seconds,
    jobId: row.job_id,
    actor: row.actor,
    createdAt: row.created_at,
  };
}

function wholeSeconds(seconds: number): void {
  if (!Number.isSafeInteger(seconds) || seconds < 0) {
    throw new RangeError(`seconds must be a whole number, 0 or more, not ${seconds}`);
  }
}

/**
 * The statement that writes a job's use of `seconds`, written only while `workerId` still holds
 * the job (so it runs once, together with the completion that follows it in the same batch). The
 * table allows one use per job (ADR-168 item 5).
 */
export function useStatement(
  db: D1Database,
  workerId: string,
  jobId: string,
  seconds: number,
  activeStatuses: string,
): D1PreparedStatement {
  wholeSeconds(seconds);
  return db
    .prepare(
      `INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id)
       SELECT jobs.owner_id, 'use', jobs.type, ?, jobs.id
         FROM jobs WHERE jobs.id = ? AND jobs.claimed_by = ? AND jobs.status IN ${activeStatuses}`,
    )
    .bind(seconds, jobId, workerId);
}

/** What the seam's `onLedgerEntry` hook is told of an entry, through `waitUntil`. */
export async function tellLedgerEntry(
  env: Env,
  seam: Seam,
  entry: { ownerId: string; seconds: number; kind: LedgerKind },
): Promise<void> {
  await notify(seam, "onLedgerEntry", () => seam.ext.hooks.onLedgerEntry(env, entry));
}

/**
 * Gives `userId` `seconds` of solver time (SPEC 15.7 item 5): the only way code outside this
 * module adds a ledger entry. `seconds` is a whole number, 1 or more; `reason` says why and
 * `actor` who (an admin's user id, or the name of a server's own rule), both required. The
 * entry is written, then the seam's `onLedgerEntry` hook is told of it (ADR-169). The last
 * argument carries the Worker's environment and the seam, which the hook needs.
 */
export async function grantSeconds(
  db: D1Database,
  userId: string,
  seconds: number,
  reason: string,
  actor: string,
  context: { env: Env; seam: Seam },
): Promise<LedgerEntry> {
  if (!Number.isSafeInteger(seconds) || seconds < 1) {
    throw new RangeError(`a grant must be a whole number of seconds, 1 or more, not ${seconds}`);
  }
  if (reason.trim() === "") throw new RangeError("a grant must state its reason");
  if (actor.trim() === "") throw new RangeError("a grant must name who gives it");
  const row = await db
    .prepare(
      `INSERT INTO ledger_entries (owner_id, kind, reason, seconds, actor)
       VALUES (?, 'grant', ?, ?, ?) RETURNING *`,
    )
    .bind(userId, reason.trim(), seconds, actor.trim())
    .first<LedgerRow>();
  if (row === null) throw new Error("Writing the grant returned no row.");
  const entry = toEntry(row);
  await tellLedgerEntry(context.env, context.seam, { ownerId: userId, seconds: entry.seconds, kind: entry.kind });
  return entry;
}

/**
 * A job's `use` entry and its `return` entry, either null when the job has none. Read for the
 * admin's reclassify (ADR-189), scoped to the job's owner as every read here is.
 */
export async function jobEntries(
  db: D1Database,
  ownerId: string,
  jobId: string,
): Promise<{ use: LedgerEntry | null; returned: LedgerEntry | null }> {
  const { results } = await db
    .prepare("SELECT * FROM ledger_entries WHERE owner_id = ? AND job_id = ? AND kind IN ('use', 'return')")
    .bind(ownerId, jobId)
    .all<LedgerRow>();
  const entries = results.map(toEntry);
  return {
    use: entries.find((entry) => entry.kind === "use") ?? null,
    returned: entries.find((entry) => entry.kind === "return") ?? null,
  };
}

/**
 * Gives back a job's solver time after an admin reclassified its failure as a fault in ClearFEA
 * (SPEC 10.7, 16.2; ADR-168 item 1, ADR-189): the one writer of a `return` entry. The entry holds
 * exactly the seconds of the job's `use` entry, the stated `reason` and the admin as `actor`, and
 * is written only while the job is a failure of class user (failed, `user_fault`) that counted a
 * use. The table allows one return per job (`UNIQUE (job_id, kind)`), so a second call, or a call
 * for any other job, writes nothing and answers null.
 *
 * `audit` goes in the same batch, after the entry, and must be a statement that writes only when
 * the entry was written (`changes() = 1`, as `eventStatement`'s `afterAChange` makes it), so the
 * reclassification and its audit event are written together or not at all. A written entry is
 * then told to the seam's `onLedgerEntry` hook, like every other entry (ADR-169).
 */
export async function returnSeconds(
  db: D1Database,
  jobId: string,
  reason: string,
  actor: string,
  context: { env: Env; seam: Seam },
  audit?: D1PreparedStatement,
): Promise<LedgerEntry | null> {
  if (reason.trim() === "") throw new RangeError("a return must state its reason");
  if (actor.trim() === "") throw new RangeError("a return must name who gives it");
  const insert = db
    .prepare(
      `INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id, actor)
       SELECT used.owner_id, 'return', ?, used.seconds, used.job_id, ?
         FROM ledger_entries used JOIN jobs ON jobs.id = used.job_id AND jobs.owner_id = used.owner_id
        WHERE used.job_id = ? AND used.kind = 'use'
          AND jobs.status = 'failed' AND jobs.failure_category = 'user_fault'
       ON CONFLICT (job_id, kind) DO NOTHING
       RETURNING *`,
    )
    .bind(reason.trim(), actor.trim(), jobId);
  const [written] = await db.batch<LedgerRow>(audit === undefined ? [insert] : [insert, audit]);
  const row = written?.results[0];
  if (row === undefined) return null;
  const entry = toEntry(row);
  await tellLedgerEntry(context.env, context.seam, { ownerId: row.owner_id, seconds: entry.seconds, kind: entry.kind });
  return entry;
}

/** The user's ledger entries, oldest first. */
export async function listLedger(db: D1Database, userId: string): Promise<LedgerEntry[]> {
  const { results } = await db
    .prepare("SELECT * FROM ledger_entries WHERE owner_id = ? ORDER BY seq")
    .bind(userId)
    .all<LedgerRow>();
  return results.map(toEntry);
}

/**
 * The user's solver time used since `since` (an ISO 8601 time): their uses less their returns
 * written from then on, in whole seconds, never below 0. Grants are not use. A return counts on
 * the day it is written (ADR-169), so a job used on an earlier day and reclassified within the
 * span would take the sum below 0; the span then shows 0 (ADR-189 item 7).
 */
export async function usedSince(db: D1Database, userId: string, since: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT MAX(0, COALESCE(SUM(CASE kind WHEN 'use' THEN seconds WHEN 'return' THEN -seconds ELSE 0 END), 0)) AS used
         FROM ledger_entries WHERE owner_id = ? AND created_at >= ?`,
    )
    .bind(userId, since)
    .first<{ used: number }>();
  return row?.used ?? 0;
}

interface UsageRow {
  id: string;
  type: "mesh" | "solve";
  /** Null for a job queued before migration 0069 (M23.2a). */
  lane: UsageLane | null;
  status: UsageJob["status"];
  failure_category: string | null;
  billable_ms: number | null;
  billed_seconds: number | null;
  created_at: string;
  finished_at: string | null;
  used: number | null;
  returned: number | null;
  run_id: string | null;
  simulation_id: string | null;
  simulation_name: string | null;
  mesh_id: string | null;
  geometry_name: string | null;
  mesh_elements: number | null;
  mesh_nodes: number | null;
}

/**
 * The Usage page's query (M20.21, ADR-240). A solve job's run is found by the job's target, which
 * is the run's own id (db/runs.ts queues it so), and the run's job is checked as well: `runs` has
 * no index on `job_id`, so joining by it alone searched every run of the owner once per job, a
 * query that grew with the square of the account's runs and took seconds of a database's time on
 * an account with a few thousand jobs. The ledger, meshes, simulations and geometries are found by
 * their own keys. test/billing.test.ts holds every join to a key.
 */
export const USAGE_SQL = `SELECT j.id, j.type, j.lane, j.status, j.failure_category, j.billable_ms, j.billed_seconds,
              j.created_at, j.finished_at,
              u.seconds AS used, ret.seconds AS returned,
              r.id AS run_id, s.id AS simulation_id, s.name AS simulation_name,
              m.id AS mesh_id, g.name AS geometry_name, m.element_count AS mesh_elements, m.node_count AS mesh_nodes
         FROM jobs j
         LEFT JOIN ledger_entries u ON u.job_id = j.id AND u.kind = 'use' AND u.owner_id = j.owner_id
         LEFT JOIN ledger_entries ret ON ret.job_id = j.id AND ret.kind = 'return' AND ret.owner_id = j.owner_id
         LEFT JOIN runs r ON j.type = 'solve' AND r.id = j.target_id AND r.job_id = j.id AND r.owner_id = j.owner_id
         LEFT JOIN simulations s ON s.id = r.simulation_id AND s.owner_id = j.owner_id
         LEFT JOIN meshes m ON j.type = 'mesh' AND m.id = j.target_id AND m.owner_id = j.owner_id
         LEFT JOIN geometries g ON g.id = m.geometry_id AND g.owner_id = j.owner_id
        WHERE j.owner_id = ? AND j.type IN ('mesh', 'solve')
        ORDER BY j.created_at DESC, j.id DESC`;

/**
 * The user's Usage page (SPEC 15.4, ADR-169): every mesh and solve job they queued, newest first,
 * with its lane, the seconds it counted and, when it counted nothing, why. Every join is on the
 * owner too, so nothing of another user's can be named here.
 */
export async function usageOf(db: D1Database, userId: string): Promise<UsageView> {
  const { results } = await db.prepare(USAGE_SQL).bind(userId).all<UsageRow>();
  const jobs = results.map(usageJob);
  const usedSeconds = jobs.reduce((sum, job) => sum + job.seconds, 0);
  return { usedSeconds, jobs };
}

function usageJob(row: UsageRow): UsageJob {
  const seconds = Math.max(0, (row.used ?? 0) - (row.returned ?? 0));
  return {
    id: row.id,
    type: row.type,
    // A run's lane from its estimate (M23.2a, ADR-368); one queued before it was in the standard lane.
    lane: row.lane ?? (row.type === "solve" ? "standard" : "light"),
    status: row.status,
    queuedAt: row.created_at,
    finishedAt: row.finished_at,
    measuredSeconds: row.billed_seconds,
    seconds,
    notCounted: seconds > 0 ? null : notCountedBecause(row),
    run:
      row.run_id === null
        ? null
        : { id: row.run_id, simulationId: row.simulation_id ?? "", simulationName: row.simulation_name ?? "" },
    mesh:
      row.mesh_id === null
        ? null
        : { id: row.mesh_id, geometryName: row.geometry_name ?? "", elements: row.mesh_elements, nodes: row.mesh_nodes },
  };
}

/** Why a job counted no solver time (SPEC 15.4), or null when it did. */
function notCountedBecause(row: UsageRow): UsageJob["notCounted"] {
  if (row.returned !== null && row.used !== null) return "returned";
  if (row.used !== null) return "zero";
  if (row.status === "queued" || row.status === "claimed" || row.status === "running") return "in_progress";
  if (row.status === "failed" && row.failure_category !== "user_fault") return "platform_fault";
  if (row.status === "cancelled") return "cancelled_before_start";
  return "not_measured";
}
