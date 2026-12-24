// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs (docs/ARCHITECTURE.md section 4, ADR-030). Functions used on behalf of a user take the
// user id and scope their statements to the space the policy gives (db/policy.ts, M19.4b).
// recordRunOutcome is called for a job the worker holds, and touches only that job's own run,
// in the job's space. A run's spec and mesh are written once, at creation; its
// versions and file list are completed once, when its job ends (ADR-032). Its machine size, slot
// and solver time are its solve job's, fixed when the job is queued, claimed and ended (ADR-033,
// ADR-169); its
// estimate is written once, at creation (ADR-049). Its pin and the removal of its raw solver
// output are about storage, not its inputs, and change later (M8.6, ADR-086).

import type {
  JobProgress,
  ElementOrder,
  RunCopiedFrom,
  FailureCategory,
  JobStatus,
  MeshRepairRecord,
  MeshSizingParams,
  MeshVerdict,
  RunUsage,
  RunEstimate,
  RunFailure,
  RunSlot,
  Quantity,
  RunFileName,
  RunMesh,
  RunSoftware,
  RunStatus,
  SimulatedMachine,
  SimulationSpec,
  SolveParams,
  SolveResult,
  Solver,
  StopLimit,
} from "@clearfea/spec";
import { slotOfHostSql } from "./hosts";
import { getJob, type Job, newJob, progressOf } from "./jobs";
import { RETENTION_DAYS_SQL } from "./settings";
import { NO_SPACE, scope } from "./policy";
import { runNumberSql } from "./runNumber";

export interface Run {
  id: string;
  /** The user who started it. */
  ownerId: string;
  /** The space it belongs to, which its files are stored under (SPEC 14.2). */
  spaceId: string;
  simulationId: string;
  /** Its number in its simulation, 1 for the first (M15.3). */
  number: number;
  meshId: string;
  spec: SimulationSpec;
  /** The mesh as it was made; meshes do not change once ready. */
  mesh: RunMesh;
  software: RunSoftware;
  files: RunFileName[];
  /** From the solve job: the machine size it was queued on, internal (SPEC 15.4); null before M1.11. */
  machineSize: string | null;
  /** From the solve job: its slot class and the host whose worker took it (ADR-169). */
  slot: RunSlot;
  /** The estimate made when the run started; null for runs from before M2.12. */
  estimate: RunEstimate | null;
  /** When the run is stopped if it has not finished, kept on its solve job (M8.3); null before M8.3. */
  stopLimit: StopLimit | null;
  /** From the solve job once it has ended: the seconds it held its slot and whether they count (ADR-169). */
  usage: RunUsage | null;
  status: RunStatus;
  problem: string | null;
  /** Who is at fault for a failed run and the cause, from its solve job (M8.4); null unless failed. */
  failure: RunFailure | null;
  result: SolveResult | null;
  jobId: string;
  /** The solve job's status and stage, for the stage line the owner sees. */
  jobStatus: JobStatus;
  jobStage: string | null;
  /** When the worker took the solve job, and the time since then when the run was read (M8.2). */
  jobClaimedAt: string | null;
  jobElapsedMs: number | null;
  /** A solve of several steps: steps finished of steps, as its worker last said (M23.2c, ADR-374). */
  jobProgress: JobProgress | null;
  /** Whether the run has been asked to stop and its worker has not stopped yet (M8.2). */
  stopRequested: boolean;
  createdAt: string;
  finishedAt: string | null;
  /** True when the owner pinned the run, so its raw solver output is kept (M8.6). */
  pinned: boolean;
  /** When the storage sweep removed the run's raw solver output; null while it is kept. */
  rawRemovedAt: string | null;
  /**
   * Where its own files are, its mesh's and its geometry's, when those are another record's (a
   * copy's, M20.3e, db/storedFiles.ts); null for the record's own folder. Never shown.
   */
  filesAt: string | null;
  meshFilesAt: string | null;
  geometryFilesAt: string | null;
  /** When the retention period of the run's raw output ends, or null (see rawOutputKeptUntil). */
  keptUntil: string | null;
  /** The run this one solved again to regenerate its raw output. */
  rerunOf: string | null;
  /**
   * The example a copied run came from (M19.7c, ADR-184); null for a run solved in its own
   * simulation. A copy's job is a no-op job that never ran, so it has no machine size and no usage.
   */
  copiedFrom: RunCopiedFrom | null;
  /**
   * The Warnings before the run that its user acknowledged when it started (M21.8, ADR-310;
   * migration 0063), each with its id and words; empty for a run started with none.
   */
  acknowledgedWarnings: AcknowledgedWarning[];
}

/** A Warning before a run as the run records its acknowledgement (M21.8): its id and words. */
export type AcknowledgedWarning = { id: string; message: string };

/** The run's raw solver output: what the sweep removes after the retention period (ADR-086). */
export const RAW_OUTPUT: readonly RunFileName[] = ["results.frd", "results.dat"];

/** True when the run's job stored raw output and it has not been removed. */
export function hasRawOutput(run: Pick<Run, "files" | "rawRemovedAt">): boolean {
  return run.rawRemovedAt === null && run.files.some((f) => RAW_OUTPUT.includes(f));
}

/**
 * When the run's raw output stops being kept: the run's end plus the retention days. Null while
 * the run solves, when it is pinned, or when it has no raw output to remove.
 */
export function rawOutputKeptUntil(
  run: Pick<Run, "files" | "rawRemovedAt" | "pinned" | "finishedAt">,
  retentionDays: number,
): string | null {
  if (run.pinned || run.finishedAt === null || !hasRawOutput(run)) return null;
  return new Date(Date.parse(run.finishedAt) + retentionDays * DAY_MS).toISOString();
}

const DAY_MS = 86_400_000;

interface RunRow {
  id: string;
  owner_id: string;
  space_id: string | null;
  simulation_id: string;
  mesh_id: string;
  spec: string;
  software: string | null;
  files: string | null;
  estimate: string | null;
  status: RunStatus;
  problem: string | null;
  result: string | null;
  job_id: string;
  job_status: JobStatus;
  job_stage: string | null;
  job_failure_category: FailureCategory | null;
  job_failure_cause: string | null;
  job_returned_at: string | null;
  job_returned_reason: string | null;
  job_claimed_at: string | null;
  job_elapsed_ms: number | null;
  job_stop_requested: string | null;
  job_progress_steps: number | null;
  job_progress_steps_done: number | null;
  job_stop_multiplier: number | null;
  job_stop_after_seconds: number | null;
  job_machine_size: string | null;
  /** The lane its solve job is queued in, null for one queued before migration 0069 (M23.2a). */
  job_lane: "quick" | "standard" | null;
  job_host: string | null;
  job_billed_seconds: number | null;
  /** The solver's peak memory the solve job reported, for the estimate against actual (M20.11). */
  job_peak_memory_bytes: number | null;
  job_counted: number;
  mesh_size: string;
  /** The mesh's sizing set (migration 0054), whose sizing a run shows beside a size fineness gave. */
  mesh_sizing_set: string | null;
  mesh_order: ElementOrder;
  mesh_nodes: number | null;
  mesh_elements: number | null;
  /** The verdict of the mesh's quality gate (M20.9a); null for a mesh made before it. */
  mesh_verdict: MeshVerdict | null;
  /** What automatic repair did to the mesh, JSON (M20.9b); null for a mesh made before it. */
  mesh_repair?: string | null;
  /** The element types of the mesh's bodies, JSON, each once (M22.26); empty for a mesh whose
   * quality record lists no bodies. */
  mesh_element_types?: string;
  /** 1 when the run's user acknowledged the mesh's quality warnings (migration 0058). */
  mesh_warnings_acknowledged?: number | null;
  /** The Warnings acknowledged when the run started, JSON (migration 0063). */
  warnings_acknowledged?: string | null;
  created_at: string;
  finished_at: string | null;
  pinned: number;
  raw_removed_at: string | null;
  files_at?: string | null;
  mesh_files_at?: string | null;
  geometry_files_at?: string | null;
  rerun_of: string | null;
  copied_from: string | null;
  run_number: number;
  retention_days: number;
}

/** The sizing of the sizing set a run's mesh was made with, when it has one (M20.4c). */
function meshSizing(column: string | null): { sizing?: MeshSizingParams } {
  const set = column === null ? {} : (JSON.parse(column) as { sizing?: MeshSizingParams });
  return set.sizing === undefined ? {} : { sizing: set.sizing };
}

/** The element types a run's mesh holds, where its quality record names them (M22.26). */
function elementTypes(column: string | undefined): Pick<RunMesh, "elementTypes"> {
  const types = JSON.parse(column ?? "[]") as NonNullable<RunMesh["elementTypes"]>;
  return types.length === 0 ? {} : { elementTypes: types };
}

function toRun(row: RunRow): Run {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id ?? NO_SPACE,
    simulationId: row.simulation_id,
    number: row.run_number,
    meshId: row.mesh_id,
    spec: JSON.parse(row.spec),
    mesh: {
      size: JSON.parse(row.mesh_size) as Quantity | null,
      ...meshSizing(row.mesh_sizing_set),
      order: row.mesh_order,
      nodeCount: row.mesh_nodes,
      elementCount: row.mesh_elements,
      ...elementTypes(row.mesh_element_types),
      ...(row.mesh_verdict === null ? {} : { verdict: row.mesh_verdict }),
      ...(row.mesh_repair == null ? {} : { repair: JSON.parse(row.mesh_repair) as MeshRepairRecord }),
      ...(row.mesh_warnings_acknowledged === 1 ? { warningsAcknowledged: true as const } : {}),
    },
    software: { ...UNKNOWN_SOFTWARE, ...(row.software === null ? {} : JSON.parse(row.software)) },
    files: row.files === null ? [] : JSON.parse(row.files),
    machineSize: row.job_machine_size,
    slot: { slotClass: row.job_lane ?? "standard", host: row.job_host },
    estimate: row.estimate === null ? null : JSON.parse(row.estimate),
    stopLimit:
      row.job_stop_multiplier === null || row.job_stop_after_seconds === null
        ? null
        : { multiplier: row.job_stop_multiplier, seconds: row.job_stop_after_seconds },
    usage:
      row.job_billed_seconds === null || row.job_machine_size === null
        ? null
        : {
            seconds: row.job_billed_seconds,
            counted: row.job_counted === 1,
            ...(row.job_peak_memory_bytes === null ? {} : { peakMemoryBytes: row.job_peak_memory_bytes }),
          },
    // The runs table keeps 'failed' for every run that ended without results; the job says
    // whether its owner cancelled it (M8.2, ADR-085) or its stop limit stopped it (M8.3).
    status: runStatusOf(row.status, row.job_status),
    problem: row.problem,
    failure:
      row.status === "failed" && row.job_status === "failed" && row.job_failure_category !== null
        ? failureOf(row.job_failure_category, row.job_failure_cause ?? "unknown", row.job_returned_at, row.job_returned_reason)
        : null,
    result: row.result === null ? null : JSON.parse(row.result),
    jobId: row.job_id,
    jobStatus: row.job_status,
    jobStage: row.job_stage,
    jobClaimedAt: row.job_claimed_at,
    jobElapsedMs: row.job_elapsed_ms,
    jobProgress: progressOf(row.job_progress_steps_done, row.job_progress_steps),
    stopRequested: row.job_stop_requested !== null && (row.job_status === "claimed" || row.job_status === "running"),
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    pinned: row.pinned === 1,
    rawRemovedAt: row.raw_removed_at,
    filesAt: row.files_at ?? null,
    meshFilesAt: row.mesh_files_at ?? null,
    geometryFilesAt: row.geometry_files_at ?? null,
    keptUntil: null,
    rerunOf: row.rerun_of,
    copiedFrom: row.copied_from === null ? null : (JSON.parse(row.copied_from) as RunCopiedFrom),
    acknowledgedWarnings: row.warnings_acknowledged == null ? [] : (JSON.parse(row.warnings_acknowledged) as AcknowledgedWarning[]),
  };
}

/**
 * A failed run's class and cause. A failure of the user's setup that an admin reclassified (its
 * job has a return entry, M19.13a, ADR-189) reads as a fault in ClearFEA, with when and why.
 */
function failureOf(
  category: FailureCategory,
  cause: string,
  returnedAt: string | null,
  returnedReason: string | null,
): RunFailure {
  if (category !== "user_fault" || returnedAt === null || returnedReason === null) return { category, cause };
  return { category: "platform_fault", cause, reclassified: { at: returnedAt, reason: returnedReason } };
}

function toRunWithRetention(row: RunRow): Run {
  const run = toRun(row);
  return { ...run, keptUntil: rawOutputKeptUntil(run, row.retention_days) };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** A run that ended without results, as its job's status names it. */
const JOB_RUN_STATUS: Partial<Record<JobStatus, RunStatus>> = { cancelled: "cancelled", stopped_at_limit: "stopped" };

/**
 * The run's status as its owner sees it: the runs table keeps 'failed' for every run that ended
 * without results, and the job says whether it was cancelled or stopped at its limit.
 */
export function runStatusOf(status: RunStatus, jobStatus: JobStatus): RunStatus {
  return status === "failed" ? (JOB_RUN_STATUS[jobStatus] ?? "failed") : status;
}

const SELECT = `SELECT runs.*, jobs.status AS job_status, jobs.stage AS job_stage,
                       jobs.failure_category AS job_failure_category, jobs.failure_cause AS job_failure_cause,
                       ret.created_at AS job_returned_at, ret.reason AS job_returned_reason,
                       jobs.claimed_at AS job_claimed_at, jobs.stop_requested AS job_stop_requested,
                       jobs.stop_multiplier AS job_stop_multiplier, jobs.stop_after_seconds AS job_stop_after_seconds,
                       CASE WHEN jobs.claimed_at IS NULL THEN NULL
                            ELSE MAX(0, CAST(ROUND((julianday('now') - julianday(jobs.claimed_at)) * 86400000) AS INTEGER))
                       END AS job_elapsed_ms,
                       jobs.machine_size AS job_machine_size, jobs.billed_seconds AS job_billed_seconds,
                       jobs.lane AS job_lane,
                       jobs.progress_steps AS job_progress_steps, jobs.progress_steps_done AS job_progress_steps_done,
                       jobs.peak_memory_bytes AS job_peak_memory_bytes,
                       COALESCE((SELECT h.name FROM hosts h
                                  WHERE ${slotOfHostSql("jobs.claimed_by", "h.name")}
                                  ORDER BY length(h.name) DESC LIMIT 1), jobs.claimed_by) AS job_host,
                       (EXISTS (SELECT 1 FROM ledger_entries l WHERE l.job_id = jobs.id AND l.kind = 'use')
                        AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.job_id = jobs.id AND l.kind = 'return'))
                         AS job_counted,
                       meshes.files_at AS mesh_files_at,
                       (SELECT g.files_at FROM geometries g
                         WHERE g.id = json_extract(runs.spec, '$.geometryId') AND g.space_id = runs.space_id) AS geometry_files_at,
                       meshes.size AS mesh_size, meshes.sizing_set AS mesh_sizing_set, meshes.element_order AS mesh_order,
                       meshes.node_count AS mesh_nodes, meshes.element_count AS mesh_elements,
                       json_extract(meshes.quality, '$.gate.verdict') AS mesh_verdict,
                       json_extract(meshes.quality, '$.repair') AS mesh_repair,
                       (SELECT json_group_array(DISTINCT json_extract(b.value, '$.element'))
                          FROM json_each(meshes.quality, '$.bodies') b) AS mesh_element_types,
                       ${runNumberSql("runs")} AS run_number,
                       ${RETENTION_DAYS_SQL} AS retention_days
                  FROM runs JOIN jobs ON jobs.id = runs.job_id JOIN meshes ON meshes.id = runs.mesh_id
                  LEFT JOIN ledger_entries ret ON ret.job_id = jobs.id AND ret.kind = 'return'`;

/** Versions not known: runs from before M1.10, or before the solving worker has reported. */
const UNKNOWN_SOFTWARE: RunSoftware = { clearfea: null, deckFormat: null, calculix: null, gmsh: null, occt: null };

/** The files of a run in R2. */
export type RunFile = RunFileName;

/** Where a run's file is stored: under the run's space (ADR-174 item 6). */
export function runKey(spaceId: string, runId: string, file: RunFile): string {
  return `owners/${spaceId}/runs/${runId}/${file}`;
}

/**
 * Records a run with its frozen spec and estimate and queues its solve job on the machine size
 * named, with its stop limit (M8.3), in one batch so a run never exists without its job. The run is inserted only while the
 * mesh is the user's and ready and the size exists; returns null otherwise. The caller has
 * checked that the simulation is the user's and that the mesh is the simulation's current one.
 */
export async function createRun(
  db: D1Database,
  userId: string,
  request: {
    simulationId: string;
    meshId: string;
    spec: SimulationSpec;
    machine: SimulatedMachine;
    estimate: RunEstimate;
    stopLimit: StopLimit;
    /** The run whose frozen spec and mesh this one solves again (M8.6). */
    rerunOf?: string;
    /** The solver the worker solves it with again when its own crashes (M12.2, ADR-108). */
    fallbackSolver?: Solver | null;
    /** The user acknowledged the warned rows of the mesh's quality gate (M20.9a). */
    warningsAcknowledged?: boolean;
    /** The Warnings before the run its user acknowledged (M21.8, ADR-310). */
    acknowledgedWarnings?: readonly AcknowledgedWarning[];
    /** The equation solver's threads the run asked for: the verification account's only (M23.4a, ADR-324). */
    threads?: number;
    /** The lane its estimate puts it in (M23.2a, ADR-368); the standard lane when not given. */
    lane?: "quick" | "standard";
  },
): Promise<{ run: Run; job: Job } | null> {
  const id = crypto.randomUUID();
  const space = scope(userId, "write");
  const params: SolveParams = { meshId: request.meshId, spec: request.spec, machine: request.machine };
  if (request.fallbackSolver) params.fallbackSolver = request.fallbackSolver;
  if (request.threads !== undefined) params.threads = request.threads;
  const job = newJob(db, userId, "solve", id, { ...params }, request.machine.size, request.lane ?? "standard");
  const [, , inserted] = await db.batch([
    job.statement,
    db
      .prepare("UPDATE jobs SET stop_multiplier = ?, stop_after_seconds = ? WHERE id = ? AND space_id = ?")
      .bind(request.stopLimit.multiplier, request.stopLimit.seconds, job.id, space),
    db
      .prepare(
        // The mesh's versions come from its own job's MeshResult. A run solved again that was deleted
        // meanwhile is not named, as when it is deleted afterwards (M22.18, ADR-397).
        `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, job_id, estimate, rerun_of,
                           mesh_warnings_acknowledged, warnings_acknowledged, software)
         SELECT ?, ?, ?, ?, meshes.id, ?, ?, ?,
                (SELECT again.id FROM runs again WHERE again.id = ? AND again.space_id = ?), ?, ?,
                json_object('gmsh', json_extract(jobs.result, '$.software.gmsh'),
                            'occt', json_extract(jobs.result, '$.software.occt'))
           FROM meshes LEFT JOIN jobs ON jobs.id = meshes.job_id
          WHERE meshes.id = ? AND meshes.space_id = ? AND meshes.status = 'ready'
            AND EXISTS (SELECT 1 FROM jobs queued WHERE queued.id = ? AND queued.space_id = ?)`,
      )
      .bind(
        id,
        userId,
        space,
        request.simulationId,
        JSON.stringify(request.spec),
        job.id,
        JSON.stringify(request.estimate),
        request.rerunOf ?? null,
        space,
        request.warningsAcknowledged === true ? 1 : null,
        (request.acknowledgedWarnings ?? []).length === 0 ? null : JSON.stringify(request.acknowledgedWarnings),
        request.meshId,
        space,
        job.id,
        space,
      ),
  ]);
  if (inserted?.meta.changes !== 1) {
    // The mesh stopped being ready, or the size was removed, in between; the queued job (if
    // any) must not run without its run.
    await db.prepare("DELETE FROM jobs WHERE id = ? AND space_id = ? AND status = 'queued'").bind(job.id, space).run();
    return null;
  }
  const [run, queued] = await Promise.all([getRun(db, userId, id), getJob(db, userId, job.id)]);
  if (run === null || queued === null) throw new Error("Inserting the run returned no row.");
  return { run, job: queued };
}

export async function getRun(db: D1Database, userId: string, runId: string): Promise<Run | null> {
  const row = await db
    .prepare(`${SELECT} WHERE runs.id = ? AND runs.space_id = ?`)
    .bind(runId, scope(userId, "read"))
    .first<RunRow>();
  return row === null ? null : toRunWithRetention(row);
}

/** The simulation's runs, newest first. */
export async function listRuns(db: D1Database, userId: string, simulationId: string, limit = 20): Promise<Run[]> {
  const { results } = await db
    .prepare(
      `${SELECT} WHERE runs.simulation_id = ? AND runs.space_id = ?
        ORDER BY runs.created_at DESC, runs.id DESC LIMIT ?`,
    )
    .bind(simulationId, scope(userId, "read"), limit)
    .all<RunRow>();
  return results.map(toRunWithRetention);
}

export type RunOutcome =
  | { status: "succeeded"; result: SolveResult }
  | { status: "failed" | "cancelled" | "stopped_at_limit"; problem: string };

/**
 * Applies a finished solve job to its run: the outcome, the files the job stored and the
 * versions of the worker that claimed it. Only the run's own job may change it.
 */
export async function recordRunOutcome(
  db: D1Database,
  job: Job,
  outcome: RunOutcome,
  files: readonly RunFileName[],
): Promise<void> {
  if (job.targetId === null) return;
  const succeeded = outcome.status === "succeeded";
  const worker = job.software;
  await db
    .prepare(
      `UPDATE runs SET status = ?, problem = ?, result = ?, files = ?, finished_at = ${NOW},
              software = json_set(COALESCE(software, '{}'),
                                  '$.clearfea', ?, '$.deckFormat', ?, '$.calculix', ?)
        WHERE id = ? AND space_id = ? AND job_id = ? AND status = 'solving'`,
    )
    .bind(
      // Every run that ended without results is 'failed' in the table (ADR-085).
      succeeded ? "succeeded" : "failed",
      succeeded ? null : outcome.problem,
      succeeded ? JSON.stringify(outcome.result) : null,
      JSON.stringify(files),
      worker?.clearfea ?? null,
      worker?.deckFormat ?? null,
      worker?.calculix ?? null,
      job.targetId,
      job.spaceId,
      job.id,
    )
    .run();
}

/**
 * Pins or unpins the user's run (M8.6, ADR-086). A pin is refused (false) once the raw output
 * is gone, since there is nothing left to keep; unpinning always works.
 */
export async function setRunPinned(db: D1Database, userId: string, runId: string, pinned: boolean): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE runs SET pinned = ? WHERE id = ? AND space_id = ? AND (? = 0 OR raw_removed_at IS NULL)`,
    )
    .bind(pinned ? 1 : 0, runId, scope(userId, "write"), pinned ? 1 : 0)
    .run();
  return result.meta.changes === 1;
}

/** What cancelling a run did (M8.2). */
export type CancelOutcome = "ended" | "asked" | "finished";

/** What the owner is told about a run cancelled before the worker took it. */
const CANCELLED_QUEUED = "You cancelled the run before the solver started, so no solver time was counted. Run it again for results.";

/**
 * Cancels the user's solving run, in one batch: a run whose job is still queued ends at once,
 * counting nothing; a run whose job a worker holds is marked to stop, and the worker's next
 * heartbeat tells it to (it then reports the time it used, which counts). Returns which happened, or
 * "finished" when the run had already ended (or is not the user's).
 */
export async function cancelRun(db: D1Database, userId: string, runId: string): Promise<CancelOutcome> {
  const job = "(SELECT job_id FROM runs WHERE id = ? AND space_id = ?)";
  const space = scope(userId, "write");
  const [ended, , asked] = await db.batch([
    db
      .prepare(
        `UPDATE jobs
            SET status = 'cancelled', stop_requested = 'cancelled', stop_requested_at = ${NOW},
                finished_at = ${NOW}, billable_ms = 0,
                billed_seconds = CASE WHEN machine_size IS NULL THEN NULL ELSE 0 END
          WHERE id = ${job} AND space_id = ? AND status = 'queued'`,
      )
      .bind(runId, space, space),
    db
      .prepare(
        `UPDATE runs SET status = 'failed', problem = ?, files = '[]', finished_at = ${NOW}
          WHERE id = ? AND space_id = ? AND status = 'solving'
            AND EXISTS (SELECT 1 FROM jobs WHERE jobs.id = runs.job_id AND jobs.status = 'cancelled')`,
      )
      .bind(CANCELLED_QUEUED, runId, space),
    db
      .prepare(
        `UPDATE jobs SET stop_requested = 'cancelled', stop_requested_at = ${NOW}
          WHERE id = ${job} AND space_id = ? AND status IN ('claimed', 'running') AND stop_requested IS NULL`,
      )
      .bind(runId, space, space),
  ]);
  if ((ended?.meta.changes ?? 0) > 0) return "ended";
  if ((asked?.meta.changes ?? 0) > 0) return "asked";
  return "finished";
}
