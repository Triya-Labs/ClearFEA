// SPDX-License-Identifier: AGPL-3.0-or-later
// A run's reports (M7.3, ADR-077). A report is a report job whose target is the run: its params
// are the frozen input the report job prints and the DOCX and its PDF (M7.4, ADR-078) are stored
// under the job's id, so every report asked for is kept. Every function takes the acting user's id
// and scopes its statements to the space the policy gives (db/policy.ts, M19.4b).

import type { ReportJobParams, ReportStatus, RunReport } from "@clearfea/spec";
import { getJob, type Job, newJob } from "./jobs";
import { scope } from "./policy";

/** The files a report job makes: the Word report and its PDF. */
export type ReportFormat = "docx" | "pdf";

/** Where a report's DOCX or PDF is stored: beside its run's files, one per report job. */
export function reportKey(spaceId: string, runId: string, reportId: string, format: ReportFormat): string {
  return `owners/${spaceId}/runs/${runId}/reports/${reportId}.${format}`;
}

/** The latest report job of one of the user's runs, or null when none was asked for. */
export async function latestReportJob(db: D1Database, userId: string, runId: string): Promise<Job | null> {
  const row = await db
    .prepare(
      `SELECT id FROM jobs WHERE type = 'report' AND target_id = ? AND space_id = ?
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(runId, scope(userId, "read"))
    .first<{ id: string }>();
  return row === null ? null : getJob(db, userId, row.id);
}

/**
 * Queues a report job for one of the user's runs, which the caller has read. Returns null, with no
 * job queued, when the run was deleted since (M22.18, ADR-397): the job and the question whether
 * its run is still there are one batch, so a deletion comes wholly before it, and leaves no job for
 * a run that is gone, or after it, and finds the run busy.
 */
export async function queueReport(
  db: D1Database,
  userId: string,
  runId: string,
  params: ReportJobParams,
): Promise<Job | null> {
  const job = newJob(db, userId, "report", runId, params as unknown as Record<string, unknown>);
  await db.batch([
    job.statement,
    db
      .prepare(
        `DELETE FROM jobs WHERE id = ?1 AND space_id = ?2 AND status = 'queued'
           AND NOT EXISTS (SELECT 1 FROM runs WHERE runs.id = ?3 AND runs.space_id = ?2)`,
      )
      .bind(job.id, scope(userId, "write"), runId),
  ]);
  return getJob(db, userId, job.id);
}

const STATUS: Record<Job["status"], ReportStatus> = {
  queued: "queued",
  claimed: "queued",
  running: "making",
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "failed",
  stopped_at_limit: "failed",
};

const REPORT_FAULT =
  "The report was not made because of a fault in ClearFEA, not in your run ({cause}). Make it again; if it fails again, report it.";

/** A report job as its owner sees it. */
export function reportView(job: Job): RunReport {
  const status = STATUS[job.status];
  const result = job.result as { sizeBytes?: unknown; pdfSizeBytes?: unknown } | null;
  return {
    id: job.id,
    status,
    problem:
      status !== "failed"
        ? null
        : job.status === "failed"
          ? // A report stopped at its time limit is told so in the API's own words (M24.17, ADR-345),
            // and one that met its slot's cap on disk in the compute manager's (M24.16, ADR-347);
            // any other failure is ClearFEA's, whatever the job said of it.
            (job.stopRequested === "stopped_at_limit" && job.failureCause === "time_limit" && job.failureMessage !== null) ||
            (job.failureCategory === "user_fault" && job.failureCause === "scratch_full" && job.failureMessage !== null)
            ? job.failureMessage
            : REPORT_FAULT.replace("{cause}", job.failureCause ?? "unknown")
          : "The report was stopped before it was made. Make it again.",
    sizeBytes: status === "succeeded" && typeof result?.sizeBytes === "number" ? result.sizeBytes : null,
    pdfSizeBytes: status === "succeeded" && typeof result?.pdfSizeBytes === "number" ? result.pdfSizeBytes : null,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}
