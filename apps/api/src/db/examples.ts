// SPDX-License-Identifier: AGPL-3.0-or-later
// The examples a server holds (M19.6a, SPEC 13.4, ADR-181): which run of the system space is each
// definition's stored run, and how its checks came out. The records themselves are ordinary
// records of the system space, read and written through the policy like any other; this table is
// the catalogue over them. Its words (title, summary) come from the definition in the repository,
// never from a user's records.
//
// Writing goes through the policy: a run becomes a stored run only in a statement that finds it in
// the space `scope(userId, "write")` gives, which is the system space for the system account and
// no space for anyone else. Reading the catalogue reads only this table.

import type { Example, ExampleChecks, ExampleFailure, ExampleKind } from "@clearfea/spec";
import { eventStatement, type NewEvent } from "./events";
import { scope } from "./policy";

interface ExampleRow {
  id: string;
  kind: ExampleKind;
  title: string;
  summary: string;
  analysis: string;
  fingerprint: string;
  project_id: string;
  simulation_id: string;
  run_id: string;
  estimated_seconds: number | null;
  used_seconds: number | null;
  checks: string;
  loaded_at: string;
  last_failure: string | null;
}

function toExample(row: ExampleRow): Example {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    analysis: row.analysis,
    fingerprint: row.fingerprint,
    projectId: row.project_id,
    simulationId: row.simulation_id,
    runId: row.run_id,
    estimatedSeconds: row.estimated_seconds,
    usedSeconds: row.used_seconds,
    checks: JSON.parse(row.checks) as ExampleChecks,
    loadedAt: row.loaded_at,
    lastFailure: row.last_failure === null ? null : (JSON.parse(row.last_failure) as ExampleFailure),
  };
}

const COLUMNS = `id, kind, title, summary, analysis, fingerprint, project_id, simulation_id, run_id,
                 estimated_seconds, used_seconds, checks, loaded_at, last_failure`;

/** Every definition the system space holds a stored run for: the examples first, then the verification cases, each by id. */
export async function listExamples(db: D1Database): Promise<Example[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM examples ORDER BY kind, id`)
    .all<ExampleRow>();
  return results.map(toExample);
}

export async function getExample(db: D1Database, id: string): Promise<Example | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM examples WHERE id = ?`).bind(id).first<ExampleRow>();
  return row === null ? null : toExample(row);
}

export interface StoredRun {
  id: string;
  kind: ExampleKind;
  title: string;
  summary: string;
  fingerprint: string;
  runId: string;
  checks: ExampleChecks;
}

/**
 * Makes the run the definition's stored run, in place of any earlier one, and clears a kept
 * failure. The run must be a succeeded run in the space the user writes, which only the system
 * account's is the system space; the statement checks it, so it makes nothing otherwise. Its
 * project, simulation, analysis, estimate and the solver time it used are read from the run's own
 * records, not taken from the caller. Returns whether it stored the run.
 */
export async function storeExampleRun(db: D1Database, userId: string, stored: StoredRun): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO examples (id, kind, title, summary, analysis, fingerprint, project_id, simulation_id, run_id,
                             estimated_seconds, used_seconds, checks, loaded_at, last_failure)
       SELECT ?, ?, ?, ?, json_extract(runs.spec, '$.analysis'), ?, simulations.project_id, runs.simulation_id, runs.id,
              json_extract(runs.estimate, '$.seconds'), jobs.billed_seconds, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL
         FROM runs JOIN simulations ON simulations.id = runs.simulation_id AND simulations.space_id = runs.space_id
                   JOIN jobs ON jobs.id = runs.job_id AND jobs.space_id = runs.space_id
        WHERE runs.id = ? AND runs.space_id = ? AND runs.status = 'succeeded' AND simulations.project_id IS NOT NULL
       ON CONFLICT (id) DO UPDATE SET
         kind = excluded.kind, title = excluded.title, summary = excluded.summary, analysis = excluded.analysis,
         fingerprint = excluded.fingerprint, project_id = excluded.project_id, simulation_id = excluded.simulation_id,
         run_id = excluded.run_id, estimated_seconds = excluded.estimated_seconds, used_seconds = excluded.used_seconds,
         checks = excluded.checks, loaded_at = excluded.loaded_at, last_failure = NULL`,
    )
    .bind(
      stored.id,
      stored.kind,
      stored.title,
      stored.summary,
      stored.fingerprint,
      JSON.stringify(stored.checks),
      stored.runId,
      scope(userId, "write"),
    )
    .run();
  return result.meta.changes === 1;
}

/** A load whose checks were not all met, as the loader reported it. */
export interface FailedLoad {
  id: string;
  kind: ExampleKind;
  fingerprint: string;
  runId: string;
  /** The run's job, which the event names. */
  jobId: string;
  checks: ExampleChecks;
}

/**
 * The event a load whose checks were not all met raises (SPEC 13.4; M24.9, ADR-338): about the
 * system account, whose load it was, and the run's job, naming the checks not met by name only
 * (their values stay in the catalogue's last failure), and the stored run that stays, if any.
 */
export function failedLoadEvent(userId: string, failed: FailedLoad, storedRunId: string | null): NewEvent {
  const unmet = failed.checks.filter((check) => !check.ok).map((check) => check.name);
  const what = failed.kind === "verification" ? "verification case" : "example";
  const stays =
    storedRunId === null
      ? "it had no stored run, so nothing is stored for it"
      : `its stored run ${storedRunId} stays`;
  const checks = failed.checks.length === 1 ? "check" : "checks";
  return {
    kind: "example_not_stored",
    level: "warning",
    userId,
    jobId: failed.jobId,
    message: `The ${what} ${failed.id} was loaded again and did not meet ${unmet.length} of its ${failed.checks.length} ${checks} (run ${failed.runId}); ${stays}.`,
    detail: { example: failed.id, kind: failed.kind, runId: failed.runId, storedRunId, fingerprint: failed.fingerprint, unmet },
  };
}

/**
 * Keeps a load whose checks were not all met beside the definition's stored run, which stays
 * (SPEC 13.4), and raises its event in the same batch (M24.9, ADR-338). The caller has found the
 * run in the space the user writes, as for a stored run; the statement checks it again. Returns
 * false when the definition has no stored run yet: a first load that failed keeps nothing, and
 * still raises its event.
 */
export async function keepFailedLoad(db: D1Database, userId: string, failed: FailedLoad): Promise<boolean> {
  const space = scope(userId, "write");
  const held = await getExample(db, failed.id);
  const [kept] = await db.batch([
    db
      .prepare(
        `UPDATE examples
            SET last_failure = json_object('at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'fingerprint', ?1,
                                           'runId', ?2, 'checks', json(?3))
          WHERE id = ?4 AND EXISTS (SELECT 1 FROM runs WHERE runs.id = ?2 AND runs.space_id = ?5)`,
      )
      .bind(failed.fingerprint, failed.runId, JSON.stringify(failed.checks), failed.id, space),
    // Raised whether or not a stored run stays.
    eventStatement(db, failedLoadEvent(userId, failed, held?.runId ?? null)),
  ]);
  return (kept?.meta.changes ?? 0) === 1;
}
