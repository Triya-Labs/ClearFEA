// SPDX-License-Identifier: AGPL-3.0-or-later
// Jobs (docs/ARCHITECTURE.md section 6). Functions used on behalf of a user take
// the user id and scope their statements to the space the policy gives
// (db/policy.ts, M19.4b). Functions used by the worker take the worker id
// instead: the worker serves every space, so its scope is the jobs it has
// claimed, never a space's other records. The queue's limits count per user,
// by who queued a job (owner_id), whatever the space.

import {
  estimatorTable,
  type FailureCategory,
  type FailureEvidence,
  type HeartbeatAction,
  type JobProgress,
  type JobStatus,
  type JobType,
  type Lane,
  type SlotClass,
  validateFailureEvidence,
  type WorkerSoftware,
} from "@clearfea/spec";
import { useStatement } from "../billing/ledger";
import { isMetered, type JobUse } from "../billing/usage";
import type { WaitingJob } from "../extensions";
import { SILENT_SINCE } from "./hosts";
import { jobLimitSql, QUEUE_PAUSED_SQL } from "./settings";
import { NO_SPACE, SYSTEM_ACCOUNT_ID, scope } from "./policy";
import { SYSTEM_SPACE_ID } from "./users";
import { VERIFICATION_USER_ID } from "../session/verification";
import { runNumberSql } from "./runNumber";
import { repairSpaces } from "./spaces";

export interface Job {
  id: string;
  /** The user who queued it: whose solver time it counts as and whose queue limits it falls under. */
  ownerId: string;
  /** The space of the record it works on, which its files are stored under (SPEC 14.2). */
  spaceId: string;
  type: JobType;
  /** The lane it is queued in (M23.2a, ADR-368); one queued before it, by its type (`storedLane`). */
  lane: Lane;
  targetId: string | null;
  status: JobStatus;
  stage: string | null;
  claimedBy: string | null;
  heartbeatAt: string | null;
  failureCategory: FailureCategory | null;
  failureCause: string | null;
  failureMessage: string | null;
  params: Record<string, unknown> | null;
  /**
   * A job's summary once it has succeeded; for a failed mesh job, what stopped it, by entity, when
   * the worker said (SPEC 4.5, M20.9d, ADR-304: read it with failureEvidenceOf); else null.
   */
  result: unknown;
  /** Versions the claiming worker reported, or null before a claim or when it sent none. */
  software: WorkerSoftware | null;
  /** The machine size, fixed when a metered job is queued; null for a job that is not metered. */
  machineSize: string | null;
  /** What the worker measured, once a metered job has ended (ADR-033): whole milliseconds, and rounded up to seconds. */
  billableMs: number | null;
  billedSeconds: number | null;
  /** How the owner (or M8.3's stop limit) asked a running job to end, until the worker has stopped (M8.2). */
  stopRequested: StopReason | null;
  /** A run's stop limit (M8.3, ADR-087): the multiplier of its estimate and the seconds it gives; null without one. */
  stopMultiplier: number | null;
  stopAfterSeconds: number | null;
  /** Which try this is, 1 for the first: a job a machine fault ended is queued again (M12.2, ADR-108). */
  attempt: number;
  /** The largest memory the job's worker measured, or the container limit the kernel stopped it at. */
  peakMemoryBytes: number | null;
  /** A solve of several steps: steps finished of steps, as its worker last said (M23.2c, ADR-374); else null. */
  progress: JobProgress | null;
  createdAt: string;
  claimedAt: string | null;
  finishedAt: string | null;
}

/** A row of the jobs table, for a query of another module that reads whole jobs. */
export interface JobRow {
  id: string;
  owner_id: string;
  space_id: string | null;
  type: JobType;
  lane: Lane | null;
  target_id: string | null;
  status: JobStatus;
  stage: string | null;
  claimed_by: string | null;
  heartbeat_at: string | null;
  failure_category: FailureCategory | null;
  failure_cause: string | null;
  failure_message: string | null;
  params: string | null;
  result: string | null;
  software: string | null;
  machine_size: string | null;
  billable_ms: number | null;
  billed_seconds: number | null;
  stop_requested: StopReason | null;
  stop_multiplier: number | null;
  stop_after_seconds: number | null;
  attempt: number;
  peak_memory_bytes: number | null;
  /** Null on a database from before migration 0070, and for every job without progress. */
  progress_steps?: number | null;
  progress_steps_done?: number | null;
  created_at: string;
  claimed_at: string | null;
  finished_at: string | null;
}

export function toJob(row: JobRow): Job {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id ?? NO_SPACE,
    type: row.type,
    lane: row.lane ?? storedLane(row.type),
    targetId: row.target_id,
    status: row.status,
    stage: row.stage,
    claimedBy: row.claimed_by,
    heartbeatAt: row.heartbeat_at,
    failureCategory: row.failure_category,
    failureCause: row.failure_cause,
    failureMessage: row.failure_message,
    params: row.params === null ? null : JSON.parse(row.params),
    result: row.result === null ? null : JSON.parse(row.result),
    software: row.software === null ? null : JSON.parse(row.software),
    machineSize: row.machine_size,
    billableMs: row.billable_ms,
    billedSeconds: row.billed_seconds,
    stopRequested: row.stop_requested,
    stopMultiplier: row.stop_multiplier,
    stopAfterSeconds: row.stop_after_seconds,
    attempt: row.attempt,
    peakMemoryBytes: row.peak_memory_bytes,
    progress: progressOf(row.progress_steps_done, row.progress_steps),
    createdAt: row.created_at,
    claimedAt: row.claimed_at,
    finishedAt: row.finished_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/**
 * A solve's progress from its two columns (migration 0070): steps finished of steps, or null when
 * either is unknown. Read the same way for a job and for a run's solve job (`db/runs.ts`).
 */
export function progressOf(stepsDone: number | null | undefined, steps: number | null | undefined): JobProgress | null {
  return stepsDone == null || steps == null ? null : { stepsDone, steps };
}

/** The status a job ends with when it is asked to stop: by its owner, or at its stop limit (M8.3). */
export type StopReason = "cancelled" | "stopped_at_limit";

/** Statuses in which the claiming worker may still report on a job. */
const ACTIVE = "('claimed', 'running')";

export interface NewJob {
  id: string;
  statement: D1PreparedStatement;
}

/**
 * The statement that queues a job, for callers that must create it in one batch with the
 * record it works on. Run it, then read the job back with getJob. A metered job takes the
 * machine size named, or the default one, (ADR-033); it is
 * not inserted when no such size exists.
 */
export function newJob(
  db: D1Database,
  userId: string,
  type: JobType,
  targetId: string | null = null,
  params: Record<string, unknown> | null = null,
  machineSize?: string,
  lane: Lane = storedLane(type),
): NewJob {
  if ((type === "solve") !== (lane !== "light")) throw new Error(`A ${type} job cannot be queued in the ${lane} lane.`);
  const id = crypto.randomUUID();
  const values = [id, userId, scope(userId, "write"), type, lane, targetId, params === null ? null : JSON.stringify(params)];
  const statement = !isMetered(type)
    ? db.prepare("INSERT INTO jobs (id, owner_id, space_id, type, lane, target_id, params) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(...values)
    : machineSize === undefined
      ? db
          .prepare(
            `INSERT INTO jobs (id, owner_id, space_id, type, lane, target_id, params, machine_size)
             SELECT ?, ?, ?, ?, ?, ?, ?, name FROM machine_sizes WHERE is_default = 1`,
          )
          .bind(...values)
      : db
          .prepare(
            `INSERT INTO jobs (id, owner_id, space_id, type, lane, target_id, params, machine_size)
             SELECT ?, ?, ?, ?, ?, ?, ?, name FROM machine_sizes WHERE name = ?`,
          )
          .bind(...values, machineSize);
  return { id, statement };
}

export async function createJob(
  db: D1Database,
  userId: string,
  type: JobType,
  targetId: string | null = null,
  params: Record<string, unknown> | null = null,
): Promise<Job> {
  const { id, statement } = newJob(db, userId, type, targetId, params);
  const inserted = await statement.run();
  if (inserted.meta.changes !== 1) throw new Error("No default machine size is configured (machine_sizes).");
  const job = await getJob(db, userId, id);
  if (job === null) throw new Error("Inserting the job returned no row.");
  return job;
}

export async function getJob(db: D1Database, userId: string, jobId: string): Promise<Job | null> {
  const row = await db
    .prepare("SELECT * FROM jobs WHERE id = ? AND space_id = ?")
    .bind(jobId, scope(userId, "read"))
    .first<JobRow>();
  return row === null ? null : toJob(row);
}

/**
 * Any user's job, for the admin dashboard's cancel and re-queue (M13.2, ADR-127), which act on
 * every owner's jobs; the routes behind it answer the admin only.
 */
export async function jobForAdmin(db: D1Database, jobId: string): Promise<Job | null> {
  const read = () => db.prepare("SELECT * FROM jobs WHERE id = ?").bind(jobId).first<JobRow>();
  const row = await withItsSpace(db, await read(), read);
  return row === null ? null : toJob(row);
}

/**
 * A job row the server reads by its id for work of its own (a worker's report, the admin's
 * controls), with its space. A job that code from before migration 0042 queued has none until
 * the scheduled repair has run, and what is then written for it (its run's, mesh's or
 * geometry's outcome) is written within the job's space; so for such a row the repair runs
 * first and the row is read again (db/spaces.ts, ADR-177 item 8).
 */
async function withItsSpace(db: D1Database, row: JobRow | null, read: () => Promise<JobRow | null>): Promise<JobRow | null> {
  if (row === null || row.space_id !== null) return row;
  await repairSpaces(db);
  return read();
}

/** The user's most recent jobs, newest first. */
export async function listJobs(db: D1Database, userId: string, limit = 20): Promise<Job[]> {
  const { results } = await db
    .prepare("SELECT * FROM jobs WHERE space_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
    .bind(scope(userId, "read"), limit)
    .all<JobRow>();
  return results.map(toJob);
}

/** A job of one project with what it works on, for the workbench's job status strip (M15.1). */
export interface ProjectJobRow {
  job: Job;
  geometryId: string | null;
  geometryName: string | null;
  simulationId: string | null;
  simulationName: string | null;
  runId: string | null;
  /** The run's place among its simulation's runs, 1 for the first. */
  runNumber: number | null;
}

/** How many finished jobs the strip shows, and for how long after they finished. */
export const PROJECT_FINISHED_JOBS = 10;
const PROJECT_FINISHED_HOURS = 24;

/**
 * The project's unfinished jobs and its jobs that finished in the last 24 hours (at most
 * PROJECT_FINISHED_JOBS), newest first: imports of its geometries, meshes of them, and runs and
 * reports of its simulations. Scoped by space: every joined row is of the job's space as well.
 */
export async function projectJobs(db: D1Database, userId: string, projectId: string): Promise<ProjectJobRow[]> {
  const recent = `(j.status IN ('queued', 'claimed', 'running') OR j.finished_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${PROJECT_FINISHED_HOURS} hours'))`;
  const { results } = await db
    .prepare(
      `SELECT j.*, g.id AS p_geometry_id, g.name AS p_geometry_name, NULL AS p_simulation_id,
              NULL AS p_simulation_name, NULL AS p_run_id, NULL AS p_run_number
         FROM jobs j JOIN geometries g ON g.id = j.target_id AND g.space_id = j.space_id
        WHERE j.type = 'import' AND j.space_id = ?1 AND g.project_id = ?2 AND ${recent}
       UNION ALL
       SELECT j.*, g.id, g.name, NULL, NULL, NULL, NULL
         FROM jobs j JOIN meshes m ON m.id = j.target_id AND m.space_id = j.space_id
         JOIN geometries g ON g.id = m.geometry_id AND g.space_id = j.space_id
        WHERE j.type = 'mesh' AND j.space_id = ?1 AND g.project_id = ?2 AND ${recent}
       UNION ALL
       SELECT j.*, s.geometry_id, NULL, s.id, s.name, r.id,
              ${runNumberSql("r")}
         FROM jobs j JOIN runs r ON r.id = j.target_id AND r.space_id = j.space_id
         JOIN simulations s ON s.id = r.simulation_id AND s.space_id = j.space_id
        WHERE j.type IN ('solve', 'report') AND j.space_id = ?1 AND s.project_id = ?2 AND ${recent}
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(scope(userId, "read"), projectId)
    .all<
      JobRow & {
        p_geometry_id: string | null;
        p_geometry_name: string | null;
        p_simulation_id: string | null;
        p_simulation_name: string | null;
        p_run_id: string | null;
        p_run_number: number | null;
      }
    >();
  let finished = 0;
  return results
    .filter((row) => (row.finished_at === null ? true : ++finished <= PROJECT_FINISHED_JOBS))
    .map((row) => ({
      job: toJob(row),
      geometryId: row.p_geometry_id,
      geometryName: row.p_geometry_name,
      simulationId: row.p_simulation_id,
      simulationName: row.p_simulation_name,
      runId: row.p_run_id,
      runNumber: row.p_run_number,
    }));
}

export type { Lane } from "@clearfea/spec";

/** The lanes in the order they are listed: the two a run may be queued in, then the light lane. */
export const LANES: readonly Lane[] = ["quick", "standard", "light"];

/**
 * The lane a job of a type is queued in when nothing else decides it (M11.3, ADR-112; M23.2a,
 * ADR-368): every job but a solve in the light lane; a solve in the standard lane, which is where a
 * run's own lane, from its estimate, puts it unless it is quick. A row queued before migration 0069
 * has no lane and is read so: the solve lane as built ran in what is now a Standard slot.
 */
export function storedLane(type: JobType): Lane {
  return type === "solve" ? "standard" : "light";
}

/** A job's lane as SQL, for the row `job` (a table or its alias): its column, else by its type. */
export const laneSql = (job: string) => `COALESCE(${job}.lane, CASE WHEN ${job}.type = 'solve' THEN 'standard' ELSE 'light' END)`;

/**
 * The slot class a free slot of which takes a job of the lane: each lane runs in the class of its
 * name (SPEC 10.4). A Standard slot also takes a quick run when no standard one waits (`lanesForSlot`).
 */
export function slotClassOf(lane: Lane): SlotClass {
  return lane;
}

/**
 * The lanes a free slot of a class takes jobs of (SPEC 10.4, 17.5; M23.2a, ADR-368): a Quick slot
 * the quick lane's, a Standard slot the standard lane's and, when none of those may start, the
 * quick lane's, a Light slot the light lane's.
 */
export function lanesForSlot(slotClass: SlotClass): Lane[] {
  return slotClass === "standard" ? ["standard", "quick"] : [slotClass];
}

/** The job types a free slot of a class takes, among those a claim asks for (M23.1a). */
export function typesForSlot(slotClass: SlotClass, asked: readonly JobType[]): JobType[] {
  return asked.filter((type) => (slotClass === "light") === (type !== "solve"));
}

/** What the queue holds, for the limits a new job is checked against (M11.3, ADR-112). */
export interface QueueCounts {
  /** The user's jobs waiting in the lane. */
  userWaiting: number;
  /** Every user's waiting jobs, over both lanes. Only counted: nothing of other users' records is read. */
  allWaiting: number;
  /** The user's solve jobs queued since midnight UTC. */
  runsToday: number;
}

export async function queueCounts(db: D1Database, userId: string, lane: Lane): Promise<QueueCounts> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM jobs WHERE owner_id = ? AND status = 'queued' AND ${laneSql("jobs")} = ?) AS user_waiting,
         (SELECT COUNT(*) FROM jobs WHERE status = 'queued') AS all_waiting,
         (SELECT COUNT(*) FROM jobs WHERE owner_id = ? AND type = 'solve'
            AND created_at >= strftime('%Y-%m-%dT00:00:00Z', 'now')) AS runs_today`,
    )
    .bind(userId, lane, userId)
    .first<{ user_waiting: number; all_waiting: number; runs_today: number }>();
  if (row === null) throw new Error("Counting the queue returned no row.");
  return { userWaiting: row.user_waiting, allWaiting: row.all_waiting, runsToday: row.runs_today };
}

/**
 * How much work the queue holds over both lanes, for the load view (SPEC 17.14, `Scheduler.load`):
 * the jobs waiting to start and the jobs claimed or running. Only counted: nothing of any
 * user's records is read.
 */
export async function queueLoad(db: D1Database): Promise<{ waiting: number; active: number }> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM jobs WHERE status = 'queued') AS waiting,
         (SELECT COUNT(*) FROM jobs WHERE status IN ${ACTIVE}) AS active`,
    )
    .first<{ waiting: number; active: number }>();
  if (row === null) throw new Error("Counting the queue returned no row.");
  return row;
}

/** The work waiting to start in one lane, as a server's machines are told of it (SPEC 17.14, `ComputeProvisioner.ensure`). */
export interface LaneDemand {
  lane: Lane;
  /** Jobs queued in the lane, every user's. */
  waiting: number;
  /** Seconds the oldest of them has waited; 0 with none. */
  oldestWaitSeconds: number;
  /** The most memory one of them is estimated to need: a run's estimate; 0 where nothing is estimated (ADR-166 item 6). */
  memoryBytes: number;
}

/** The query of `queueDemand`, for a test of its plan. */
export const QUEUE_DEMAND_SQL = `SELECT ${laneSql("jobs")} AS lane, COUNT(*) AS waiting, MIN(jobs.created_at) AS oldest,
              MAX(COALESCE(json_extract(runs.estimate, '$.memoryBytes'), 0)) AS memory_bytes
         FROM jobs LEFT JOIN runs ON runs.id = jobs.target_id AND runs.job_id = jobs.id
        WHERE jobs.status = 'queued'
        GROUP BY lane`;

/**
 * The waiting work per lane at a moment, both lanes always, an empty one with zeros. Counted
 * over every user's queued jobs, whether or not the queue is paused; nothing of a job's inputs is
 * read but a run's estimated memory. A solve job's run is found by the job's target, its own id,
 * since `runs` has no index on `job_id` (M20.21, ADR-240).
 */
export async function queueDemand(db: D1Database, at: Date): Promise<LaneDemand[]> {
  const { results } = await db
    .prepare(QUEUE_DEMAND_SQL)
    .all<{ lane: Lane; waiting: number; oldest: string; memory_bytes: number }>();
  return LANES.map((lane) => {
    const row = results.find((found) => found.lane === lane);
    if (row === undefined) return { lane, waiting: 0, oldestWaitSeconds: 0, memoryBytes: 0 };
    return {
      lane,
      waiting: row.waiting,
      oldestWaitSeconds: Math.max(0, Math.floor((at.getTime() - Date.parse(row.oldest)) / 1000)),
      memoryBytes: row.memory_bytes,
    };
  });
}

/**
 * The estimated solve time, in seconds, still ahead in `lanes` (SPEC 10.6; M23.2a, ADR-368): what
 * the runs claimed or running there have left of their estimates (none once past it), and the
 * estimates of the runs queued there; only those queued before `before`, when given (a queued
 * run's own place). The system account's queued runs are not counted ahead of another account's,
 * since they wait while it does (M24.9). Only the runs' estimates and times are read, nothing of
 * their inputs.
 */
export async function workAhead(
  db: D1Database,
  lanes: readonly Lane[],
  before: { id: string; createdAt: string; system: boolean } | null = null,
): Promise<number> {
  if (lanes.length === 0) return 0;
  const queuedBefore =
    before === null
      ? { sql: "", values: [] as string[] }
      : {
          sql: `AND (j.status <> 'queued' OR j.created_at < ? OR (j.created_at = ? AND j.id < ?))`,
          values: [before.createdAt, before.createdAt, before.id],
        };
  const system = before?.system === true;
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN j.status = 'queued' THEN json_extract(r.estimate, '$.seconds')
                                ELSE MAX(0, json_extract(r.estimate, '$.seconds')
                                            - (julianday('now') - julianday(COALESCE(j.claimed_at, j.created_at))) * 86400) END), 0) AS seconds
         FROM jobs j JOIN runs r ON r.id = j.target_id
        WHERE j.type = 'solve' AND j.status IN ('queued', 'claimed', 'running')
          AND ${laneSql("j")} IN (${lanes.map(() => "?").join(", ")})
          AND (j.status <> 'queued' OR ${system ? "1" : `j.owner_id <> '${SYSTEM_ACCOUNT_ID}'`})
          ${queuedBefore.sql}`,
    )
    .bind(...lanes, ...queuedBefore.values)
    .first<{ seconds: number }>();
  return row?.seconds ?? 0;
}

/** The most waiting jobs one claim loads and shows the scheduler (SPEC 17.14, `Scheduler.pick`). */
export const WAITING_LIST_LIMIT = 100;

/** A job's owner may start it: they have fewer than `queue_running_per_user` jobs claimed or running in its lane (M11.3, ADR-112). */
const UNDER_RUNNING_LIMIT = (job: string) => `(SELECT COUNT(*) FROM jobs held
                  WHERE held.owner_id = ${job}.owner_id AND held.status IN ${ACTIVE}
                    AND ${laneSql("held")} = ${laneSql(job)})
                < (SELECT value FROM settings WHERE name = 'queue_running_per_user')`;

/**
 * Whether some slot of the hosts checking in holds the queued job `job` (M24.23, ADR-382): a job
 * that is not a solve, or a solve whose run has no memory estimate, is held by any slot; a run is
 * held by a slot of a class that takes its lane (a Standard slot either lane's, a Quick slot the
 * quick lane's) whose memory fits its estimate's peak by the estimator's margin (`memoryFits`).
 * A host that checks in without a slot table is one Standard slot of the estimator's
 * `limitMemoryBytes`, and so is a server no host checks in to (a developer's worker container), as
 * `laneSlots` reads them (M23.2a). The estimator's numbers are constants of the code, written into
 * the statement.
 */
const HELD_BY_A_SLOT = (job: string) => {
  const peak = `(SELECT json_extract(runs.estimate, '$.memoryBytes') FROM runs WHERE runs.id = ${job}.target_id)`;
  const needs = `${peak} * ${estimatorTable.memoryMargin}`;
  const usable = estimatorTable.usableMemoryFraction;
  return `(${job}.type <> 'solve' OR ${peak} IS NULL
                OR EXISTS (SELECT 1 FROM hosts online, json_each(online.slots) slot
                            WHERE online.last_seen_at >= ${SILENT_SINCE}
                              AND json_extract(slot.value, '$.count') > 0
                              AND (json_extract(slot.value, '$.slotClass') = 'standard'
                                   OR (json_extract(slot.value, '$.slotClass') = 'quick' AND ${laneSql(job)} = 'quick'))
                              AND ${needs} <= json_extract(slot.value, '$.memoryBytes') * ${usable})
                OR (${needs} <= ${estimatorTable.limitMemoryBytes * usable}
                    AND (EXISTS (SELECT 1 FROM hosts online WHERE online.last_seen_at >= ${SILENT_SINCE} AND online.slots IS NULL)
                         OR NOT EXISTS (SELECT 1 FROM hosts online WHERE online.last_seen_at >= ${SILENT_SINCE}))))`;
};

/**
 * Whether some slot of the hosts checking in holds the user's queued job (M24.24, ADR-383): the
 * claim's own rule (`HELD_BY_A_SLOT`), read for one job, so a screen that says a run waits for a
 * machine with enough memory says it of the runs the idle-capacity rule passes over and of no
 * other. True for a job that is not the user's or not queued: nothing is said of it. Owner-scoped.
 */
export async function heldBySomeSlot(db: D1Database, userId: string, jobId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT ${HELD_BY_A_SLOT("jobs")} AS held FROM jobs WHERE jobs.id = ? AND jobs.space_id = ? AND jobs.status = 'queued'`)
    .bind(jobId, scope(userId, "read"))
    .first<{ held: number }>();
  return row === null || row.held === 1;
}

/**
 * A job may start on idle capacity only, when it is the system account's (SPEC 13.4, 19.2; M24.9,
 * ADR-338): the examples loader's uploads, meshes, solves and reports, its refresh of the stored
 * runs among them, wait while a person's job waits that the asking slot could take instead,
 * whether or not that job can start now. Another account's job never waits for them.
 *
 * Which waiting jobs hold one back (M24.23, ADR-382): those of its own lane, and, where the asking
 * slot is a Standard slot (`standardSlot`: its lanes include the standard lane), those of either
 * run lane when it is a run, since a Standard slot takes both (M23.2a, ADR-368); so a Quick slot's
 * system run waits only for a person's quick run, and a Light slot's system job only for a
 * person's light job. And only a job some slot of the hosts checking in holds (`HELD_BY_A_SLOT`):
 * a run that no present machine has the memory for is not a job any slot could take, so it holds
 * nothing back while it waits for one.
 *
 * The verification account's jobs are not a person's: they do not hold the system account's back,
 * so the two take turns as any two owners do, which the host benchmark runs on (M23.4a, ADR-324).
 * The ids and lanes are constants of the code, written into the statement.
 */
const ON_IDLE_CAPACITY = (job: string, standardSlot: boolean) => `(${job}.owner_id <> '${SYSTEM_ACCOUNT_ID}' OR NOT EXISTS (
                  SELECT 1 FROM jobs other
                   WHERE other.status = 'queued'
                     AND other.owner_id NOT IN ('${SYSTEM_ACCOUNT_ID}', '${VERIFICATION_USER_ID}')
                     AND (${laneSql("other")} = ${laneSql(job)}${
                       standardSlot
                         ? `
                          OR (${laneSql("other")} IN ('quick', 'standard') AND ${laneSql(job)} IN ('quick', 'standard'))`
                         : ""
                     })
                     AND ${HELD_BY_A_SLOT("other")}))`;

/**
 * The queued jobs a claim may start now, at most `limit`, in the order the claim has always taken
 * them, so the first is the job the claim took before the seam (M12.1, ADR-121). Only jobs of the
 * given types, of the worker's machine size when it names one (M10.6, ADR-099: the default size's
 * worker also gets the jobs that have no size), whose owner is under `queue_running_per_user` in
 * their lane (M11.3, ADR-112); none while the admin has paused the queue (M13.2, ADR-127); the
 * system account's only while no person's job that the asking slot could take instead waits (M24.9,
 * ADR-338; M24.23, ADR-382: of their lane or, for a Standard slot, either run lane, and held by some
 * slot of the hosts checking in); only
 * jobs of `lanes`, those the asking slot takes (M23.2a, ADR-368). Each job is described by what
 * decides its turn, and a run by its estimate, and nothing of its inputs.
 */
export async function waitingJobs(
  db: D1Database,
  types: readonly JobType[],
  machineSize: string | null = null,
  limit = WAITING_LIST_LIMIT,
  lanes: readonly Lane[] = LANES,
): Promise<WaitingJob[]> {
  if (types.length === 0 || lanes.length === 0) return [];
  const placeholders = types.map(() => "?").join(", ");
  const lanePlaces = lanes.map(() => "?").join(", ");
  const forSize =
    machineSize === null
      ? { sql: "", values: [] }
      : {
          sql: `AND (machine_size = ? OR (machine_size IS NULL
                     AND ? = (SELECT name FROM machine_sizes WHERE is_default = 1)))`,
          values: [machineSize, machineSize],
        };
  const { results } = await db
    .prepare(
      `SELECT id, owner_id, type, ${laneSql("candidate")} AS lane, created_at,
              -- A run's estimate, from its run's record (M23.2a, ADR-368): what a scheduler weighs.
              CASE WHEN type = 'solve' THEN (SELECT json_extract(runs.estimate, '$.seconds') FROM runs
                                              WHERE runs.id = candidate.target_id) END AS estimate_seconds,
              CASE WHEN type = 'solve' THEN (SELECT json_extract(runs.estimate, '$.memoryBytes') FROM runs
                                              WHERE runs.id = candidate.target_id) END AS memory_bytes,
              -- A user with a job active in either lane goes behind the others (ADR-107 item 4),
              EXISTS (SELECT 1 FROM jobs busy
                       WHERE busy.owner_id = candidate.owner_id AND busy.status IN ${ACTIVE}) AS owner_busy,
              -- then the user this lane served least recently goes first, so one user's queued
              -- jobs take turns with other users' (M12.1, ADR-121); a user never served is first,
              (SELECT MAX(served.claimed_at) FROM jobs served
                WHERE served.owner_id = candidate.owner_id AND served.claimed_at IS NOT NULL
                  AND ${laneSql("served")} = ${laneSql("candidate")}) AS owner_served_at
         FROM jobs candidate
        WHERE status = 'queued' AND type IN (${placeholders}) ${forSize.sql}
          AND ${laneSql("candidate")} IN (${lanePlaces})
          -- A job without a space waits for the repair (db/spaces.ts): its files are under its space.
          AND space_id IS NOT NULL
          AND ${QUEUE_PAUSED_SQL} = 0
          AND ${UNDER_RUNNING_LIMIT("candidate")}
          AND ${ON_IDLE_CAPACITY("candidate", lanes.includes("standard"))}
        -- then first in, first out.
        ORDER BY owner_busy, owner_served_at, created_at, id
        LIMIT ?`,
    )
    .bind(...types, ...forSize.values, ...lanes, limit)
    .all<{
      id: string;
      owner_id: string;
      type: JobType;
      lane: Lane;
      estimate_seconds: number | null;
      memory_bytes: number | null;
      created_at: string;
      owner_busy: number;
      owner_served_at: string | null;
    }>();
  return results.map((row) => ({
    id: row.id,
    userId: row.owner_id,
    type: row.type,
    lane: row.lane,
    estimateSeconds: row.estimate_seconds,
    memoryBytes: row.memory_bytes,
    queuedAt: row.created_at,
    ownerBusy: row.owner_busy === 1,
    ownerServedAt: row.owner_served_at,
  }));
}

/**
 * Marks one queued job as claimed by this worker and returns it, or null when it can no longer
 * be claimed: another claim took it, it was cancelled, the queue was paused, its owner reached
 * `queue_running_per_user` in its lane, or, for a job of the system account, a person's job that
 * holds it back (`ON_IDLE_CAPACITY`, for the asking slot's `lanes`) came to wait meanwhile. A single UPDATE statement, so two workers can never
 * claim the same job. An import, a preparation, a mesh and a report are given their type's time
 * limit as it is set at this moment (M24.17, ADR-345), which the heartbeat then holds them to as it
 * holds a solve to its run's stop limit; a job tried again is given it anew.
 */
export async function claimQueuedJob(
  db: D1Database,
  workerId: string,
  jobId: string,
  software: WorkerSoftware | null = null,
  /** The lanes the asking slot takes (`lanesForSlot`), which decide what holds a system job back. */
  lanes: readonly Lane[] = LANES,
): Promise<Job | null> {
  const row = await db
    .prepare(
      `UPDATE jobs
         SET status = 'claimed', claimed_by = ?, claimed_at = ${NOW}, heartbeat_at = ${NOW},
             software = ?,
             stop_after_seconds = ${jobLimitSql("type", "stop_after_seconds")}
       WHERE id = ? AND status = 'queued' AND space_id IS NOT NULL
         AND ${QUEUE_PAUSED_SQL} = 0
         AND ${UNDER_RUNNING_LIMIT("jobs")}
         AND ${ON_IDLE_CAPACITY("jobs", lanes.includes("standard"))}
       RETURNING *`,
    )
    .bind(workerId, software === null ? null : JSON.stringify(software), jobId)
    .first<JobRow>();
  return row === null ? null : toJob(row);
}

/** Names the job to claim among the waiting ones, or null for none: a server's `Scheduler.pick` (SPEC 17.14). */
export type PickJob = (waiting: WaitingJob[]) => Promise<string | null>;

/** The first waiting job in the order the claim has always taken them. */
const firstInLine: PickJob = async (waiting) => waiting[0]?.id ?? null;

/**
 * Claims a queued job of one of the given types for this worker and returns it, or null when it
 * gets none (M18.3, SPEC 17.5, 17.14). It loads the jobs the worker may start now
 * (`waitingJobs`), lets `pick` name one, and claims that one in one statement
 * (`claimQueuedJob`); when another claim took it first, it loads and asks once more. Only jobs of
 * `lanes` are loaded: those the asking slot takes (M23.2a, ADR-368). A name that
 * is not on the list claims nothing. Without `pick`, the first job of the list is taken: the
 * job the single claim statement took before the seam.
 */
export async function claimJob(
  db: D1Database,
  workerId: string,
  types: readonly JobType[],
  software: WorkerSoftware | null = null,
  machineSize: string | null = null,
  pick: PickJob = firstInLine,
  lanes: readonly Lane[] = LANES,
): Promise<Job | null> {
  for (let ask = 0; ask < 2; ask++) {
    const waiting = await waitingJobs(db, types, machineSize, WAITING_LIST_LIMIT, lanes);
    if (waiting.length === 0) return null;
    const picked = await pick(waiting);
    if (picked === null) return null;
    if (!waiting.some((job) => job.id === picked)) {
      console.error(`The scheduler picked ${picked}, which is not among the jobs this worker may start; nothing is claimed.`);
      return null;
    }
    const claimed = await claimQueuedJob(db, workerId, picked, software, lanes);
    if (claimed !== null) return claimed;
  }
  return null;
}

/** What cancelling a job did (M8.2). */
export type CancelOutcome = "ended" | "asked" | "finished";

/**
 * The statements that cancel one of the user's jobs (M8.2, ADR-085; any type since M24.36,
 * ADR-404), for a batch that writes the record the job works on between them: `ended` ends it at
 * once while it is still queued, counting nothing; `asked` marks it to stop while a worker has
 * it, which the worker's next heartbeat tells it, and the time it used counts, for a job whose
 * time counts, when it reports. `job` is the SQL of the job's id, with what it binds.
 */
export function cancelJobStatements(
  db: D1Database,
  userId: string,
  job: { sql: string; binds: readonly string[] },
): { ended: D1PreparedStatement; asked: D1PreparedStatement } {
  const space = scope(userId, "write");
  return {
    ended: db
      .prepare(
        `UPDATE jobs
            SET status = 'cancelled', stop_requested = 'cancelled', stop_requested_at = ${NOW},
                finished_at = ${NOW}, billable_ms = 0,
                billed_seconds = CASE WHEN machine_size IS NULL THEN NULL ELSE 0 END
          WHERE id = ${job.sql} AND space_id = ? AND status = 'queued'`,
      )
      .bind(...job.binds, space),
    asked: db
      .prepare(
        `UPDATE jobs SET stop_requested = 'cancelled', stop_requested_at = ${NOW}
          WHERE id = ${job.sql} AND space_id = ? AND status IN ('claimed', 'running') AND stop_requested IS NULL`,
      )
      .bind(...job.binds, space),
  };
}

/** What a batch with the statements of `cancelJobStatements` did, from their two results. */
export function cancelOutcome(ended: D1Result | undefined, asked: D1Result | undefined): CancelOutcome {
  if ((ended?.meta.changes ?? 0) > 0) return "ended";
  if ((asked?.meta.changes ?? 0) > 0) return "asked";
  return "finished";
}

/** Cancels one of the user's prepare jobs (M24.36, ADR-404), a preview, an applied recipe or a Re-detect: it has no record beside itself. */
export async function cancelPrepareJob(db: D1Database, userId: string, geometryId: string, jobId: string): Promise<CancelOutcome> {
  const { ended, asked } = cancelJobStatements(db, userId, {
    sql: "(SELECT id FROM jobs WHERE id = ? AND target_id = ? AND type = 'prepare')",
    binds: [jobId, geometryId],
  });
  const [first, second] = await db.batch([ended, asked]);
  return cancelOutcome(first, second);
}

/** A job not yet asked to stop whose time since it was claimed has reached its limit: a solve's stop limit (M8.3), or its type's time limit (M24.17). */
const AT_LIMIT = `stop_requested IS NULL AND stop_after_seconds IS NOT NULL AND claimed_at IS NOT NULL
                  AND (julianday('now') - julianday(claimed_at)) * 86400 >= stop_after_seconds`;

export type HeartbeatOutcome = { found: false } | { found: true; action: HeartbeatAction };

/**
 * Records that the worker is alive and at the given stage. The first heartbeat
 * moves a claimed job to running. A job that has had the machine for its stop limit since it
 * was claimed is asked to stop there (M8.3, ADR-087), unless its owner has already cancelled it.
 * When the job has been asked to stop (M8.2), or has left the active statuses, tells the worker
 * to give up: `cancel` for its owner's cancel, `stop` at its stop limit.
 */
export async function recordHeartbeat(
  db: D1Database,
  workerId: string,
  jobId: string,
  stage: string | null,
  progress: JobProgress | null = null,
): Promise<HeartbeatOutcome> {
  // A heartbeat without progress (a run of one step, a solver that has said nothing yet, a worker
  // from before M23.2c) leaves what an earlier one recorded (M23.2c, ADR-374). A count past its
  // steps is read as all of them, so a heartbeat is never refused for it.
  // A job that is not a solve keeps none, whatever its worker or job container says.
  const steps = progress?.steps ?? null;
  const done = progress === null ? null : Math.min(progress.stepsDone, progress.steps);
  const updated = await db
    .prepare(
      `UPDATE jobs SET status = 'running', stage = ?, heartbeat_at = ${NOW},
                       progress_steps = CASE WHEN type = 'solve' THEN COALESCE(?, progress_steps) END,
                       progress_steps_done = CASE WHEN type = 'solve' THEN COALESCE(?, progress_steps_done) END,
                       stop_requested = CASE WHEN ${AT_LIMIT} THEN 'stopped_at_limit' ELSE stop_requested END,
                       stop_requested_at = CASE WHEN ${AT_LIMIT} THEN ${NOW} ELSE stop_requested_at END
        WHERE id = ? AND claimed_by = ? AND status IN ${ACTIVE}
        RETURNING stop_requested`,
    )
    .bind(stage, steps, done, jobId, workerId)
    .first<{ stop_requested: StopReason | null }>();
  if (updated !== null) {
    const asked = updated.stop_requested;
    return { found: true, action: asked === null ? "continue" : asked === "stopped_at_limit" ? "stop" : "cancel" };
  }

  const current = await db
    .prepare("SELECT status FROM jobs WHERE id = ? AND claimed_by = ?")
    .bind(jobId, workerId)
    .first<{ status: JobStatus }>();
  if (current === null) return { found: false };
  return { found: true, action: current.status === "stopped_at_limit" ? "stop" : "cancel" };
}

/**
 * Asks a held job to stop at its limit when it has reached it and nobody has asked it to stop
 * yet (M24.17, ADR-345), by the database's clock as a heartbeat does. For a completion that
 * arrives before any heartbeat was answered after the limit: the compute manager ends a job at
 * its limit from the claim, whether or not the API answered. Returns whether it was asked now.
 */
export async function stopAtLimit(db: D1Database, workerId: string, jobId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE jobs SET stop_requested = 'stopped_at_limit', stop_requested_at = ${NOW}
        WHERE id = ? AND claimed_by = ? AND status IN ${ACTIVE} AND ${AT_LIMIT}
        RETURNING id`,
    )
    .bind(jobId, workerId)
    .first<{ id: string }>();
  return row !== null;
}

export type Completion =
  | { status: "succeeded"; result: unknown }
  /** The worker stopped as it was asked to (M8.2); the job ends with the reason asked for. */
  | { status: StopReason }
  | {
      status: "failed";
      failureCategory: FailureCategory;
      failureCause: string;
      failureMessage: string | null;
      /** What stopped a mesh job, by entity (M20.9d), kept in the job's result column. */
      failureEvidence?: FailureEvidence | null;
    };

/**
 * What stopped a failed mesh job, by entity (SPEC 4.5, M20.9d, ADR-304): its result column holds
 * the worker's evidence, which nothing else writes there for a failed job. Undefined for any other
 * job, and for a mesh job that failed without it (an older worker, a lost job).
 */
export function failureEvidenceOf(job: Pick<Job, "type" | "status" | "result">): FailureEvidence | undefined {
  if (job.type !== "mesh" || job.status !== "failed" || job.result === null) return undefined;
  const checked = validateFailureEvidence(job.result);
  return checked.ok ? checked.value : undefined;
}

/** A job that the given worker holds and may still report on, or null. */
export async function getClaimedJob(
  db: D1Database,
  workerId: string,
  jobId: string,
): Promise<Job | null> {
  const read = () =>
    db
      .prepare(`SELECT * FROM jobs WHERE id = ? AND claimed_by = ? AND status IN ${ACTIVE}`)
      .bind(jobId, workerId)
      .first<JobRow>();
  const row = await withItsSpace(db, await read(), read);
  return row === null ? null : toJob(row);
}

/**
 * Records the final outcome and what the worker measured. For a metered job, `use` is the solver
 * time it counts; a counted job gets its ledger entry in the same batch, so a job is completed
 * and counted together or not at all. Returns the job, or null if this worker
 * does not hold it.
 */
export async function completeJob(
  db: D1Database,
  workerId: string,
  jobId: string,
  completion: Completion,
  billableMs: number,
  use: JobUse | null,
  peakMemoryBytes: number | null = null,
): Promise<Job | null> {
  const succeeded = completion.status === "succeeded";
  const failed = completion.status === "failed" ? completion : null;
  const complete = db
    .prepare(
      `UPDATE jobs
          SET status = ?, result = ?, failure_category = ?, failure_cause = ?,
              failure_message = ?, finished_at = ${NOW}, heartbeat_at = ${NOW},
              billable_ms = ?, billed_seconds = ?, peak_memory_bytes = ?
        WHERE id = ? AND claimed_by = ? AND status IN ${ACTIVE}
        RETURNING *`,
    )
    .bind(
      completion.status,
      succeeded
        ? JSON.stringify(completion.result ?? null)
        : failed?.failureEvidence
          ? JSON.stringify(failed.failureEvidence)
          : null,
      failed?.failureCategory ?? null,
      failed?.failureCause ?? null,
      failed?.failureMessage ?? null,
      billableMs,
      use?.billedSeconds ?? null,
      peakMemoryBytes,
      jobId,
      workerId,
    );
  const statements = use?.counted ? [useStatement(db, workerId, jobId, use.billedSeconds, ACTIVE), complete] : [complete];
  const results = await db.batch<JobRow>(statements);
  const row = results[results.length - 1]?.results[0];
  return row === undefined ? null : toJob(row);
}

/**
 * Claimed or running jobs whose worker is lost (M8.4). Without `claimingWorker`: those with no
 * heartbeat for `timeoutSeconds`, from the per-minute cron. With it: only those held by that
 * worker, which asks for a job only when it holds none, so a job it still holds was lost when
 * it restarted (M11.3, ADR-112: a claim no longer looks over every worker's jobs). Used by the
 * sweep, which goes over every owner.
 */
export async function lostJobs(db: D1Database, timeoutSeconds: number, claimingWorker: string | null): Promise<Job[]> {
  const query =
    claimingWorker === null
      ? db
          .prepare(
            `SELECT * FROM jobs
              WHERE status IN ${ACTIVE} AND (julianday('now') - julianday(heartbeat_at)) * 86400 >= ?
              ORDER BY created_at, id`,
          )
          .bind(timeoutSeconds)
      : db
          .prepare(`SELECT * FROM jobs WHERE status IN ${ACTIVE} AND claimed_by = ? ORDER BY created_at, id`)
          .bind(claimingWorker);
  const { results } = await query.all<JobRow>();
  return results.map(toJob);
}

/**
 * Fails a lost job (M8.4) as a fault in ClearFEA, recording the time it is known to have had
 * the machine, counted as nothing. Only while it has had no heartbeat since `job` was read, so a worker
 * that checks in again keeps its job. Returns the failed job, or null when it was not changed.
 */
export async function failLostJob(
  db: D1Database,
  job: Job,
  completion: Extract<Completion, { status: "failed" }>,
  billableMs: number,
  use: JobUse | null,
): Promise<Job | null> {
  if (use?.counted) throw new Error("A lost job is a fault in ClearFEA and never counts.");
  const row = await db
    .prepare(
      `UPDATE jobs
          SET status = 'failed', failure_category = ?, failure_cause = ?, failure_message = ?,
              finished_at = ${NOW}, billable_ms = ?, billed_seconds = ?
        WHERE id = ? AND status IN ${ACTIVE} AND claimed_by IS ? AND heartbeat_at IS ?
        RETURNING *`,
    )
    .bind(
      completion.failureCategory,
      completion.failureCause,
      completion.failureMessage,
      billableMs,
      use?.billedSeconds ?? null,
      job.id,
      job.claimedBy,
      job.heartbeatAt,
    )
    .first<JobRow>();
  return row === null ? null : toJob(row);
}

/**
 * Queues a job again after a fault of the machine it ran on (M12.2, ADR-108): its claim, stage
 * and heartbeat are cleared, its attempt counted up and `note` added to its log, and nothing is
 * counted. Only while `job.claimedBy` still holds it, it was not asked to stop and it has had no
 * heartbeat since `job` was read, so a worker that checks in again keeps it. Its creation time is
 * kept, so it goes back to the front of the queue. Returns the queued job, or null when it was not
 * changed.
 */
export async function requeueJob(db: D1Database, job: Job, note: string): Promise<Job | null> {
  const [requeued] = await db.batch<JobRow>([
    db
      .prepare(
        `UPDATE jobs
            SET status = 'queued', stage = NULL, progress_steps = NULL, progress_steps_done = NULL,
                claimed_by = NULL, claimed_at = NULL,
                heartbeat_at = NULL, software = NULL, attempt = attempt + 1
          WHERE id = ? AND status IN ${ACTIVE} AND claimed_by IS ? AND heartbeat_at IS ?
            AND stop_requested IS NULL AND attempt = ?
          RETURNING *`,
      )
      .bind(job.id, job.claimedBy, job.heartbeatAt, job.attempt),
    db
      .prepare(
        `INSERT INTO job_logs (job_id, seq, text)
         SELECT ?, COALESCE(MAX(seq), 0) + 1, ? FROM job_logs
          WHERE job_id = ? AND EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status = 'queued' AND attempt = ?)`,
      )
      .bind(job.id, note, job.id, job.id, job.attempt + 1),
  ]);
  const row = requeued?.results[0];
  return row === undefined ? null : toJob(row);
}

/**
 * Appends log text the worker sent with a heartbeat as the job's next chunk. The caller has
 * checked that this worker holds the job.
 */
export async function appendJobLog(db: D1Database, jobId: string, text: string): Promise<void> {
  if (text === "") return;
  await db
    .prepare(
      `INSERT INTO job_logs (job_id, seq, text)
       SELECT ?, COALESCE(MAX(seq), 0) + 1, ? FROM job_logs WHERE job_id = ?`,
    )
    .bind(jobId, text, jobId)
    .run();
}

/** Most log chunks one read returns; a client reads on from the `next` it gets back. */
export const LOG_CHUNKS_PER_READ = 100;

/** What one read of a job's log returns. */
export interface JobLogRead {
  text: string;
  next: number;
  more: boolean;
}

/** The log of the job with that id in that space, after chunk `after`. */
async function jobLogIn(db: D1Database, spaceId: string, jobId: string, after: number): Promise<JobLogRead> {
  const { results } = await db
    .prepare(
      `SELECT job_logs.seq, job_logs.text FROM job_logs JOIN jobs ON jobs.id = job_logs.job_id
        WHERE job_logs.job_id = ? AND jobs.space_id = ? AND job_logs.seq > ?
        ORDER BY job_logs.seq LIMIT ?`,
    )
    .bind(jobId, spaceId, after, LOG_CHUNKS_PER_READ + 1)
    .all<{ seq: number; text: string }>();
  const read = results.slice(0, LOG_CHUNKS_PER_READ);
  return {
    text: read.map((r) => r.text).join(""),
    next: read.length === 0 ? after : (read[read.length - 1]?.seq ?? after),
    more: results.length > LOG_CHUNKS_PER_READ,
  };
}

/**
 * The user's job's log text after chunk `after`, the chunk number to read on from, and whether more
 * chunks were already written than one read returns (so a client asks again only then).
 */
export async function readJobLog(db: D1Database, userId: string, jobId: string, after: number): Promise<JobLogRead> {
  return jobLogIn(db, scope(userId, "read"), jobId, after);
}

/**
 * The same for a job the admin dashboard read with `jobForAdmin` (M13.2, ADR-127): the admin
 * reads the log of any space's job for support, so no user's access is asked.
 */
export async function readJobLogForAdmin(db: D1Database, job: Job, after: number): Promise<JobLogRead> {
  return jobLogIn(db, job.spaceId, job.id, after);
}

/** A queued job as the launcher sees it (M10.7): the machine size it needs and when it was queued. */
export interface QueuedJob {
  id: string;
  /** Its machine size, or the default size for a job that has none (import, report). */
  machineSize: string;
  createdAt: string;
}

/**
 * Every queued job, oldest first, for the launcher, which starts machines for all owners alike
 * (ADR-100). Only ids, sizes and times: nothing of a user's records leaves this query.
 */
export async function queuedJobs(db: D1Database): Promise<QueuedJob[]> {
  const { results } = await db
    .prepare(
      `SELECT id, created_at,
              COALESCE(machine_size, (SELECT name FROM machine_sizes WHERE is_default = 1)) AS size
         FROM jobs WHERE status = 'queued' ORDER BY created_at, id`,
    )
    .all<{ id: string; created_at: string; size: string | null }>();
  return results
    .filter((row) => row.size !== null)
    .map((row) => ({ id: row.id, machineSize: row.size as string, createdAt: row.created_at }));
}

/**
 * Where one of the user's queued jobs stands (M11.2, ADR-112): its place among the queued jobs of
 * its machine size, oldest first as `claimJob` takes them, and that size (the default size for a
 * job that has none, as in `queuedJobs`). On the solver host (`byLane`, M12.4, ADR-120) every job
 * of a lane waits for that lane whatever its size, so the place is among the queued jobs of its
 * lane. Other users' jobs are only counted, and the system space's, which are the system account's
 * alone, are not counted ahead of a job of another space, since they wait while it does (M24.9,
 * ADR-338). Null when the job is not the user's or no longer queued.
 */
export async function queuePlace(
  db: D1Database,
  userId: string,
  jobId: string,
  byLane = false,
): Promise<{ position: number; machineSize: string | null } | null> {
  const sameQueue = byLane
    ? `${laneSql("ahead")} = ${laneSql("jobs")}`
    : `COALESCE(ahead.machine_size, (SELECT name FROM lane))
                      IS COALESCE(jobs.machine_size, (SELECT name FROM lane))`;
  const row = await db
    .prepare(
      `WITH lane AS (SELECT name FROM machine_sizes WHERE is_default = 1)
       SELECT COALESCE(jobs.machine_size, (SELECT name FROM lane)) AS size,
              (SELECT COUNT(*) FROM jobs ahead
                WHERE ahead.status = 'queued'
                  AND ${sameQueue}
                  AND (jobs.space_id = '${SYSTEM_SPACE_ID}' OR ahead.space_id IS NOT '${SYSTEM_SPACE_ID}')
                  AND (ahead.created_at < jobs.created_at
                       OR (ahead.created_at = jobs.created_at AND ahead.id <= jobs.id))) AS position
         FROM jobs WHERE jobs.id = ? AND jobs.space_id = ? AND jobs.status = 'queued'`,
    )
    .bind(jobId, scope(userId, "read"))
    .first<{ size: string | null; position: number }>();
  return row === null ? null : { position: row.position, machineSize: row.size };
}

/**
 * Fails a job that is still queued, because no machine can run it (M10.7): a fault in ClearFEA,
 * never counted, since it never had a machine. Returns the failed job, or null when a worker
 * claimed it meanwhile.
 */
export async function failQueuedJob(
  db: D1Database,
  jobId: string,
  completion: Extract<Completion, { status: "failed" }>,
): Promise<Job | null> {
  const row = await db
    .prepare(
      `UPDATE jobs
          SET status = 'failed', failure_category = ?, failure_cause = ?, failure_message = ?,
              finished_at = ${NOW}, billable_ms = 0
        WHERE id = ? AND status = 'queued'
        RETURNING *`,
    )
    .bind(completion.failureCategory, completion.failureCause, completion.failureMessage, jobId)
    .first<JobRow>();
  return row === null ? null : toJob(row);
}

/**
 * The statements that end the jobs an account queued, for the batch that begins the account's
 * deletion (M24.4, ADR-278; db/accounts.ts), each run only while the account's deletion has begun
 * (`deleted_at`, written earlier in that batch), so that nothing changes when the user cancelled
 * meanwhile. A job still queued ends at once as cancelled, counting nothing, as a run's job
 * cancelled before the solver started does (`cancelRun`, db/runs.ts); one a worker holds is asked
 * to stop, and the time it used counts when it reports. The server's own question: no user acts.
 */
export function endAccountJobsStatements(db: D1Database, userId: string): D1PreparedStatement[] {
  const begun = "EXISTS (SELECT 1 FROM users WHERE id = ?1 AND deleted_at IS NOT NULL)";
  return [
    db
      .prepare(
        `UPDATE jobs
            SET status = 'cancelled', stop_requested = 'cancelled', stop_requested_at = ${NOW},
                finished_at = ${NOW}, billable_ms = 0,
                billed_seconds = CASE WHEN machine_size IS NULL THEN NULL ELSE 0 END
          WHERE owner_id = ?1 AND status = 'queued' AND ${begun}`,
      )
      .bind(userId),
    db
      .prepare(
        `UPDATE jobs SET stop_requested = 'cancelled', stop_requested_at = ${NOW}
          WHERE owner_id = ?1 AND status IN ('claimed', 'running') AND stop_requested IS NULL AND ${begun}`,
      )
      .bind(userId),
  ];
}
