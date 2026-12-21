// SPDX-License-Identifier: AGPL-3.0-or-later
// Statistics for support (M12.3, ADR-109, ADR-123): one row per try of a job, and the solver
// host's load. Written from the worker routes, which serve every owner, and read by the admin
// only, so not owner-scoped; the admin's reads return statistics and ids, never a user's names,
// models or results (ADR-113).

import type { ContainerStats, HostLoad, HostLoadSample, JobTry, SlotClass } from "@clearfea/spec";
import type { Completion, Job } from "./jobs";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** Days the host's load samples are kept. */
export const HOST_STATS_DAYS = 14;

/** Milliseconds from a stored time to now, as SQL. */
const msSince = (column: string) => `CAST(ROUND((julianday('now') - julianday(${column})) * 86400000) AS INTEGER)`;

/** The JSON path of a stage's entry in stage_ms. Stage names are the worker's words; quotes are dropped. */
const STAGE_PATH = `'$."' || replace(stage, '"', '') || '"'`;

/** stage_ms with the time since stage_started_at added to the current stage. */
const CLOSED_STAGE_MS = `json_set(stage_ms, ${STAGE_PATH},
  COALESCE(json_extract(stage_ms, ${STAGE_PATH}), 0) + MAX(0, ${msSince("stage_started_at")}))`;

/** The open try of a job held by a worker: its newest try that has not ended. */
const OPEN_TRY = `id = (SELECT id FROM job_stats WHERE job_id = ? AND worker_id = ? AND ended_at IS NULL
                         ORDER BY attempt DESC LIMIT 1)`;

/**
 * Starts the statistics of a try when a worker has claimed the job: its number, when it began to
 * wait (the job's creation, or the end of the try before it, as a re-queued job waits again), and
 * the class of the slot that claimed it (M23.1a, SPEC 17.8).
 */
export async function startTry(db: D1Database, job: Job, slotClass: SlotClass): Promise<void> {
  await db
    .prepare(
      `INSERT INTO job_stats (job_id, attempt, worker_id, queued_at, claimed_at, stage_started_at, slot_class)
       SELECT jobs.id,
              (SELECT COUNT(*) FROM job_stats WHERE job_id = jobs.id) + 1,
              jobs.claimed_by,
              COALESCE((SELECT MAX(ended_at) FROM job_stats WHERE job_id = jobs.id), jobs.created_at),
              jobs.claimed_at, jobs.claimed_at, ?
         FROM jobs WHERE jobs.id = ? AND jobs.claimed_by IS NOT NULL AND jobs.claimed_at IS NOT NULL`,
    )
    .bind(slotClass, job.id)
    .run();
}

/**
 * Moves the worker's try of the job to the stage its heartbeat names, adding the time spent in
 * the stage it leaves. Writes only when the stage changes.
 */
export async function recordStage(db: D1Database, workerId: string, jobId: string, stage: string | null): Promise<void> {
  if (stage === null || stage === "") return;
  await db
    .prepare(
      `UPDATE job_stats SET stage_ms = ${CLOSED_STAGE_MS}, stage = ?, stage_started_at = ${NOW}
        WHERE ${OPEN_TRY} AND stage IS NOT ?`,
    )
    .bind(stage, jobId, workerId, stage)
    .run();
}

/**
 * The size of the model a job worked on, how it was solved and, for a run, what was estimated of
 * it, for its try's statistics (M12.3; SPEC 17.8's additions since M23.1a).
 */
export interface ModelSize {
  nodes: number | null;
  elements: number | null;
  dofs: number | null;
  solver: string | null;
  analysis: string | null;
  /** Elements per type: a mesh job's as its mesh holds them, a run's as its solver input writes them. */
  elementTypes: Record<string, number> | null;
  /** The solver threads a run ran on. */
  threads: number | null;
  estimateSeconds: number | null;
  estimateMemoryBytes: number | null;
  estimatorVersion: number | null;
}

const NO_SIZE: ModelSize = {
  nodes: null,
  elements: null,
  dofs: null,
  solver: null,
  analysis: null,
  elementTypes: null,
  threads: null,
  estimateSeconds: null,
  estimateMemoryBytes: null,
  estimatorVersion: null,
};

/** Analysis types that solve one temperature per node; every other solves three displacements. */
const THERMAL = new Set(["steady_thermal"]);

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** A stored JSON column read back, or null when it holds none or what it holds does not parse. */
function parsed(text: string | null | undefined): unknown {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** Element types as a mesh's quality record names them (MeshBody.element). */
const MESH_ELEMENTS = new Set(["C3D4", "C3D10", "C3D20"]);

/**
 * Elements per type of a mesh, from its quality record's bodies (since M20.8a, ADR-234), each
 * body's elements under its type; a mesh recorded without bodies is all tetrahedra of its order,
 * as every mesh before M20.8a was. `fullHexahedra` names the 20-node hexahedra as the solver input
 * writes them, C3D20 with full integration and C3D20R with the reduced default (SPEC 4.2, 5); null
 * leaves them C3D20, as the mesh holds them. Null when the counts are not known.
 */
export function elementTypesOf(
  quality: unknown,
  order: number | null,
  elements: number | null,
  fullHexahedra: boolean | null = null,
): Record<string, number> | null {
  const bodies = record(quality)?.bodies;
  const counts: Record<string, number> = {};
  if (Array.isArray(bodies) && bodies.length > 0) {
    for (const body of bodies) {
      const element = record(body)?.element;
      const n = count(record(body)?.elements);
      if (typeof element !== "string" || !MESH_ELEMENTS.has(element) || n === null) return null;
      const name = element === "C3D20" && fullHexahedra !== null ? (fullHexahedra ? "C3D20" : "C3D20R") : element;
      counts[name] = (counts[name] ?? 0) + n;
    }
    return counts;
  }
  if (elements === null || (order !== 1 && order !== 2)) return null;
  return { [order === 1 ? "C3D4" : "C3D10"]: elements };
}

/**
 * The solver threads a run ran on (M23.1a): the count the solve job reported with its result
 * where it did (M23.5b, ADR-378: PaStiX on its slot's count, or on the run's own); otherwise, for a
 * try that ended without a result or a worker from before M23.5b, PaStiX the run's own count where
 * its parameters carry one (`threads`, the verification account's, M23.4a), every other solver and
 * a run that names none one, as `solver_environment` gave them before M23.5b (ADR-048).
 */
export function threadsOf(
  params: Record<string, unknown> | null,
  solver: string | null,
  result: Record<string, unknown> | null = null,
): number {
  const reported = count(result?.threads);
  if (reported !== null && reported >= 1) return reported;
  const asked = count(params?.threads);
  return solver === "pastix" && asked !== null && asked >= 1 ? asked : 1;
}

/**
 * Nodes and elements of the mesh a mesh job made (from its result) or a solve job solved on (from
 * the mesh record), with a solve's unknowns, solver and analysis type from its frozen spec. A run's
 * spec without a solver was saved before ADR-063 and solved with PaStiX's default. Since M23.1a
 * (SPEC 17.8) also the elements per type, a run's threads and its estimate (time, memory and the
 * estimator's version, from the run's record).
 */
export async function modelSize(db: D1Database, job: Job, completion: Completion): Promise<ModelSize> {
  if (job.type === "mesh") {
    const result = completion.status === "succeeded" ? record(completion.result) : null;
    const nodes = count(result?.nodes);
    const elements = count(result?.elements);
    return {
      ...NO_SIZE,
      nodes,
      elements,
      elementTypes: result === null ? null : elementTypesOf(result.quality, count(result.order), elements),
    };
  }
  if (job.type !== "solve") return NO_SIZE;
  const params = record(job.params);
  const spec = record(params?.spec);
  const meshId = typeof params?.meshId === "string" ? params.meshId : null;
  const [mesh, run] = await Promise.all([
    meshId === null
      ? null
      : db
          .prepare("SELECT node_count, element_count, element_order, quality FROM meshes WHERE id = ? AND space_id = ?")
          .bind(meshId, job.spaceId)
          .first<{ node_count: number | null; element_count: number | null; element_order: number; quality: string | null }>(),
    job.targetId === null
      ? null
      : db
          .prepare("SELECT estimate FROM runs WHERE id = ? AND space_id = ?")
          .bind(job.targetId, job.spaceId)
          .first<{ estimate: string | null }>(),
  ]);
  const analysis = typeof spec?.analysis === "string" ? spec.analysis : null;
  const solver = typeof spec?.solver === "string" ? spec.solver : spec === null ? null : "pastix";
  const nodes = mesh?.node_count ?? null;
  const elements = mesh?.element_count ?? null;
  const integration = record(spec?.mesh)?.integration;
  const estimate = record(parsed(run?.estimate));
  return {
    nodes,
    elements,
    dofs: nodes === null || analysis === null ? null : nodes * (THERMAL.has(analysis) ? 1 : 3),
    solver,
    analysis,
    elementTypes:
      mesh === null
        ? null
        : elementTypesOf(parsed(mesh.quality), mesh.element_order, elements, integration === "full"),
    threads: threadsOf(params, solver, completion.status === "succeeded" ? record(completion.result) : null),
    estimateSeconds: count(estimate?.seconds),
    estimateMemoryBytes: count(estimate?.memoryBytes),
    estimatorVersion: count(estimate?.estimator),
  };
}

/**
 * Ends the worker's try of the job with how it ended, closing its last stage. Called where the
 * job's completion is recorded, before anything re-queues the job, so each try keeps its own row.
 */
export async function endTry(
  db: D1Database,
  workerId: string,
  job: Job,
  completion: Completion,
  size: ModelSize,
): Promise<void> {
  const failed = completion.status === "failed" ? completion : null;
  await db
    .prepare(
      `UPDATE job_stats
          SET stage_ms = ${CLOSED_STAGE_MS}, stage_started_at = ${NOW}, ended_at = ${NOW},
              status = ?, failure_category = ?, failure_cause = ?,
              nodes = ?, elements = ?, dofs = ?, solver = ?, analysis = ?,
              element_types = ?, threads = ?, estimate_seconds = ?, estimate_memory_bytes = ?, estimator_version = ?
        WHERE ${OPEN_TRY}`,
    )
    .bind(
      completion.status,
      failed?.failureCategory ?? null,
      failed?.failureCause ?? null,
      size.nodes,
      size.elements,
      size.dofs,
      size.solver,
      size.analysis,
      size.elementTypes === null ? null : JSON.stringify(size.elementTypes),
      size.threads,
      size.estimateSeconds,
      size.estimateMemoryBytes,
      size.estimatorVersion,
      job.id,
      workerId,
    )
    .run();
}

/**
 * Adds what the compute manager measured of the container to the worker's latest try of the job
 * still without it. The container has ended, so the try usually has too, and the job may already
 * be queued again. Returns false when there is no such try.
 */
export async function recordContainerStats(db: D1Database, jobId: string, stats: ContainerStats): Promise<boolean> {
  const sampled = stats.samples > 0;
  const result = await db
    .prepare(
      `UPDATE job_stats
          SET stats_at = ${NOW}, host = ?, lane = ?, image = ?, exit_code = ?, out_of_memory = ?, run_ms = ?,
              samples = ?, peak_memory_bytes = ?, cpu_seconds = ?, cpu_peak = ?, disk_written_bytes = ?
        WHERE id = (SELECT id FROM job_stats WHERE job_id = ? AND worker_id = ? AND stats_at IS NULL
                     ORDER BY attempt DESC LIMIT 1)`,
    )
    .bind(
      stats.host,
      stats.lane,
      stats.image,
      stats.exitCode,
      stats.outOfMemory ? 1 : 0,
      stats.runMs,
      stats.samples,
      sampled ? (stats.peakMemoryBytes ?? null) : null,
      sampled ? (stats.cpuSeconds ?? null) : null,
      sampled ? (stats.cpuPeak ?? null) : null,
      sampled ? (stats.diskWrittenBytes ?? null) : null,
      jobId,
      stats.workerId,
    )
    .run();
  return result.meta.changes > 0;
}

interface TryRow {
  job_id: string;
  type: JobTry["jobType"];
  owner_id: string;
  target_id: string | null;
  attempt: number;
  worker_id: string;
  host: string | null;
  lane: string | null;
  image: string | null;
  queued_at: string;
  claimed_at: string;
  ended_at: string | null;
  queue_wait_ms: number;
  stage: string;
  stage_ms: string;
  status: JobTry["status"];
  failure_category: JobTry["failureCategory"];
  failure_cause: string | null;
  nodes: number | null;
  elements: number | null;
  dofs: number | null;
  solver: string | null;
  analysis: string | null;
  exit_code: number | null;
  out_of_memory: number | null;
  run_ms: number | null;
  peak_memory_bytes: number | null;
  cpu_seconds: number | null;
  cpu_peak: number | null;
  disk_written_bytes: number | null;
  slot_class: JobTry["slotClass"];
  element_types: string | null;
  threads: number | null;
  estimate_seconds: number | null;
  estimate_memory_bytes: number | null;
  estimator_version: number | null;
}

function toTry(row: TryRow): JobTry {
  const signal = row.exit_code !== null && row.exit_code > 128 ? row.exit_code - 128 : null;
  return {
    jobId: row.job_id,
    jobType: row.type,
    ownerId: row.owner_id,
    targetId: row.target_id,
    attempt: row.attempt,
    workerId: row.worker_id,
    host: row.host,
    lane: row.lane,
    image: row.image,
    queuedAt: row.queued_at,
    claimedAt: row.claimed_at,
    endedAt: row.ended_at,
    queueWaitMs: Math.max(0, row.queue_wait_ms),
    stageMs: JSON.parse(row.stage_ms) as Record<string, number>,
    lastStage: row.stage,
    status: row.status,
    failureCategory: row.failure_category,
    failureCause: row.failure_cause,
    nodes: row.nodes,
    elements: row.elements,
    dofs: row.dofs,
    solver: row.solver,
    analysis: row.analysis,
    exitCode: row.exit_code,
    signal,
    outOfMemory: row.out_of_memory === null ? null : row.out_of_memory === 1,
    runMs: row.run_ms,
    peakMemoryBytes: row.peak_memory_bytes,
    cpuSeconds: row.cpu_seconds,
    cpuAverage:
      row.cpu_seconds === null || row.run_ms === null || row.run_ms === 0
        ? null
        : Number((row.cpu_seconds / (row.run_ms / 1000)).toFixed(3)),
    cpuPeak: row.cpu_peak,
    diskWrittenBytes: row.disk_written_bytes,
    slotClass: row.slot_class,
    elementTypes: (record(parsed(row.element_types)) as Record<string, number> | null) ?? null,
    threads: row.threads,
    estimateSeconds: row.estimate_seconds,
    estimateMemoryBytes: row.estimate_memory_bytes,
    estimatorVersion: row.estimator_version,
  };
}

/** Which tries to list: of one job, of the jobs of one record (a run), or all, before a time. */
export interface TryFilter {
  jobId?: string;
  targetId?: string;
  /** Only tries claimed at or after this ISO 8601 time (M13.4's export). */
  since?: string;
  /** Only tries claimed before this ISO 8601 time, to page on. */
  before?: string;
  /** Oldest first rather than newest first, for the export. */
  oldestFirst?: boolean;
  limit: number;
}

/** Tries newest first, for the admin (M12.3; M13's dashboard and exports read the same). */
export async function listTries(db: D1Database, filter: TryFilter): Promise<JobTry[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (filter.jobId !== undefined) {
    where.push("job_stats.job_id = ?");
    values.push(filter.jobId);
  }
  if (filter.targetId !== undefined) {
    where.push("jobs.target_id = ?");
    values.push(filter.targetId);
  }
  if (filter.since !== undefined) {
    where.push("job_stats.claimed_at >= ?");
    values.push(filter.since);
  }
  if (filter.before !== undefined) {
    where.push("job_stats.claimed_at < ?");
    values.push(filter.before);
  }
  const order = filter.oldestFirst ? "ASC" : "DESC";
  const { results } = await db
    .prepare(
      `SELECT job_stats.*, jobs.type, jobs.owner_id, jobs.target_id,
              CAST(ROUND((julianday(job_stats.claimed_at) - julianday(job_stats.queued_at)) * 86400000) AS INTEGER)
                AS queue_wait_ms
         FROM job_stats JOIN jobs ON jobs.id = job_stats.job_id
        ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY job_stats.claimed_at ${order}, job_stats.id ${order} LIMIT ?`,
    )
    .bind(...values, filter.limit)
    .all<TryRow>();
  return results.map(toTry);
}

/** Records the host's load from a check-in. */
export async function recordHostLoad(db: D1Database, host: string, load: HostLoad): Promise<void> {
  await db
    .prepare(
      `INSERT OR REPLACE INTO host_stats
         (host, at, cpu, steal, load1, load5, load15, memory_total_bytes, memory_available_bytes,
          disk_total_bytes, disk_free_bytes, containers)
       VALUES (?, ${NOW}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      host,
      load.cpu ?? null,
      load.steal ?? null,
      load.load1,
      load.load5,
      load.load15,
      load.memoryTotalBytes,
      load.memoryAvailableBytes,
      load.diskTotalBytes,
      load.diskFreeBytes,
      load.containers,
    )
    .run();
}

interface HostRow {
  host: string;
  at: string;
  cpu: number | null;
  steal: number | null;
  load1: number;
  load5: number;
  load15: number;
  memory_total_bytes: number;
  memory_available_bytes: number;
  disk_total_bytes: number;
  disk_free_bytes: number;
  containers: number;
}

/** Most samples one read returns: a day of check-ins every 30 s. */
export const HOST_SAMPLES_PER_READ = 2880;

/** The host's load samples since the given time (and before another, for the export), oldest first. */
export async function listHostLoad(
  db: D1Database,
  since: string,
  before?: string,
  limit = HOST_SAMPLES_PER_READ,
): Promise<HostLoadSample[]> {
  const { results } = await db
    .prepare("SELECT * FROM host_stats WHERE at >= ?1 AND (?2 IS NULL OR at < ?2) ORDER BY at, host LIMIT ?3")
    .bind(since, before ?? null, limit)
    .all<HostRow>();
  return results.map(toSample);
}

/** The host's latest load sample from the last 10 minutes, for the dashboard (M13.2), or null. */
export async function latestHostLoad(db: D1Database, host: string): Promise<HostLoadSample | null> {
  const row = await db
    .prepare(
      `SELECT * FROM host_stats WHERE host = ? AND at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-10 minutes')
        ORDER BY at DESC LIMIT 1`,
    )
    .bind(host)
    .first<HostRow>();
  return row === null ? null : toSample(row);
}

function toSample(row: HostRow): HostLoadSample {
  return {
    host: row.host,
    at: row.at,
    cpu: row.cpu,
    steal: row.steal,
    load1: row.load1,
    load5: row.load5,
    load15: row.load15,
    memoryTotalBytes: row.memory_total_bytes,
    memoryAvailableBytes: row.memory_available_bytes,
    diskTotalBytes: row.disk_total_bytes,
    diskFreeBytes: row.disk_free_bytes,
    containers: row.containers,
  };
}

/** Removes host load samples older than HOST_STATS_DAYS. Returns how many. */
export async function purgeHostLoad(db: D1Database): Promise<number> {
  const result = await db
    .prepare(`DELETE FROM host_stats WHERE at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${HOST_STATS_DAYS} days')`)
    .run();
  return result.meta.changes;
}

/** Tries that ran out of memory, and tries ended by a fault of the platform, over a window. */
export interface RecentFaults {
  outOfMemory: number;
  /** The latest try out of memory: its job and when it ended, or null. */
  lastOutOfMemory: { jobId: string; at: string } | null;
  platformFaults: number;
  lastPlatformFault: { jobId: string; at: string; cause: string | null } | null;
}

/**
 * For the dashboard's alerts (M13.5, ADR-130): the tries of the last `hours` that ran out of
 * memory (its container killed by the kernel, or its solver stopped past its size: cause
 * `outOfMemoryCause`) and that ended by a fault of the platform, other than the `excluded` causes
 * (the admin's own cancels and re-queues). A try counts by when it ended, or, when only the
 * manager's report of its container says so, by that report.
 */
export async function recentFaults(
  db: D1Database,
  hours: number,
  outOfMemoryCause: string,
  excluded: readonly string[],
): Promise<RecentFaults> {
  const since = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || ? || ' hours')`;
  const notExcluded = excluded.length === 0 ? "" : `AND failure_cause NOT IN (${excluded.map(() => "?").join(", ")})`;
  const [memory, platform] = await db.batch<{ n: number; job_id: string | null; at: string | null; cause: string | null }>([
    db
      .prepare(
        `SELECT COUNT(*) OVER () AS n, job_id, COALESCE(ended_at, stats_at) AS at, failure_cause AS cause
           FROM job_stats
          WHERE (out_of_memory = 1 OR failure_cause = ?) AND COALESCE(ended_at, stats_at) >= ${since}
          ORDER BY at DESC LIMIT 1`,
      )
      .bind(outOfMemoryCause, hours),
    db
      .prepare(
        `SELECT COUNT(*) OVER () AS n, job_id, ended_at AS at, failure_cause AS cause
           FROM job_stats
          WHERE failure_category = 'platform_fault' AND ended_at >= ${since} ${notExcluded}
          ORDER BY ended_at DESC LIMIT 1`,
      )
      .bind(hours, ...excluded),
  ]);
  const memoryRow = memory?.results[0];
  const platformRow = platform?.results[0];
  return {
    outOfMemory: memoryRow?.n ?? 0,
    lastOutOfMemory:
      memoryRow?.job_id && memoryRow.at ? { jobId: memoryRow.job_id, at: memoryRow.at } : null,
    platformFaults: platformRow?.n ?? 0,
    lastPlatformFault:
      platformRow?.job_id && platformRow.at
        ? { jobId: platformRow.job_id, at: platformRow.at, cause: platformRow.cause }
        : null,
  };
}

/**
 * People active today (M19.13b, SPEC 16.2 Overview, ADR-191): users who signed in (a `sign_in`
 * event, by password, Google or token), had a Google session made or renewed, or queued a job
 * since 00:00 UTC. `serverAccounts` are left out: the verification account and the system
 * account, which the server's own token signs in and which are no person's.
 */
export async function activeUsersToday(db: D1Database, serverAccounts: readonly string[]): Promise<number> {
  const today = "strftime('%Y-%m-%dT00:00:00.000Z', 'now')";
  const marks = serverAccounts.map(() => "?").join(", ");
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id AS id FROM events WHERE kind = 'sign_in' AND user_id IS NOT NULL AND at >= ${today}
         UNION SELECT user_id FROM auth_sessions WHERE updated_at >= ${today} OR created_at >= ${today}
         UNION SELECT owner_id FROM jobs WHERE created_at >= ${today}
       ) WHERE id IN (SELECT id FROM users)${marks === "" ? "" : ` AND id NOT IN (${marks})`}`,
    )
    .bind(...serverAccounts)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** What one space keeps in file storage. */
export interface SpaceStorage {
  spaceId: string;
  bytes: number;
  files: number;
}

/** Pages of 1000 files the admin's storage measure lists at most before it stops. */
export const STORAGE_PAGES = 200;

/**
 * Every space's storage (M19.13b, SPEC 16.2 Users, ADR-191), measured from the files under
 * `owners/<space>/` in one listing of the bucket, as each user's own Storage page measures theirs
 * (storage.ts). Read by the admin only: sizes and counts per space id, never a file's name or
 * content. Stops after `STORAGE_PAGES` pages, and then says the figures are incomplete.
 */
export async function storageBySpace(
  files: R2Bucket,
  pages = STORAGE_PAGES,
): Promise<{ spaces: SpaceStorage[]; complete: boolean }> {
  const spaces = new Map<string, SpaceStorage>();
  let cursor: string | undefined;
  let listed = 0;
  do {
    const page = await files.list({ prefix: "owners/", cursor, limit: 1000 });
    for (const object of page.objects) {
      const spaceId = object.key.split("/")[1] ?? "";
      if (spaceId === "") continue;
      const space = spaces.get(spaceId) ?? { spaceId, bytes: 0, files: 0 };
      space.bytes += object.size;
      space.files += 1;
      spaces.set(spaceId, space);
    }
    listed += 1;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined && listed < pages);
  return { spaces: [...spaces.values()], complete: cursor === undefined };
}
