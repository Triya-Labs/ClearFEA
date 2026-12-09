// SPDX-License-Identifier: AGPL-3.0-or-later
// The dashboard's Month tab (M13.3, ADR-113, ADR-128, ADR-169): one calendar month's (UTC) machine
// time and solver time used by user and by job type, beside the hosting amounts the admin noted.
// Read by the admin only, so not owner-scoped; ids, addresses and totals, never a project's name or model.

import type { CostsResponse, JobType } from "@clearfea/spec";
import { fixedCosts } from "./settings";

/** The first instant of the month `YYYY-MM` and of the month after it, as ISO 8601 UTC times. */
export function monthRange(month: string): { from: string; to: string } {
  const [year, number] = month.split("-").map(Number) as [number, number];
  const from = new Date(Date.UTC(year, number - 1, 1)).toISOString();
  const to = new Date(Date.UTC(year, number, 1)).toISOString();
  return { from, to };
}

/** The current calendar month (UTC) as `YYYY-MM`. */
export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

interface UserRow {
  id: string;
  name: string;
  email: string | null;
  jobs: number;
  solve_runs: number;
  machine_seconds: number;
  used_seconds: number;
}

interface TypeRow {
  type: JobType;
  jobs: number;
  machine_seconds: number;
  used_seconds: number;
}

/**
 * The month's usage. Jobs count in the month they finished (as the Users tab counts them), with
 * their measured machine time; solver time used counts in the month its ledger entry was written. Users
 * with nothing in the month are left out; the largest machine time comes first.
 */
export async function monthCosts(db: D1Database, month: string): Promise<CostsResponse> {
  const [usage, fixed] = await Promise.all([usageBetween(db, monthRange(month)), fixedCosts(db)]);
  return { month, solverHostCents: fixed.solverHostCents, platformCents: fixed.platformCents, ...usage };
}

/** The usage of jobs that finished and ledger entries written in [from, to), as `monthCosts` counts a month (M13.4). */
export async function usageBetween(
  db: D1Database,
  { from, to }: { from: string; to: string },
): Promise<Pick<CostsResponse, "totals" | "byUser" | "byType">> {
  const [users, types] = await Promise.all([
    db
      .prepare(
        `WITH j AS (
           SELECT owner_id, COUNT(*) AS jobs, SUM(type = 'solve') AS solve_runs,
                  COALESCE(SUM(billed_seconds), 0) AS machine_seconds
             FROM jobs WHERE finished_at >= ?1 AND finished_at < ?2 GROUP BY owner_id
         ), l AS (
           SELECT owner_id, MAX(0, SUM(CASE kind WHEN 'use' THEN seconds WHEN 'return' THEN -seconds ELSE 0 END)) AS used_seconds
             FROM ledger_entries WHERE created_at >= ?1 AND created_at < ?2 AND kind IN ('use', 'return') GROUP BY owner_id
         )
         SELECT u.id, u.name, u.email, COALESCE(j.jobs, 0) AS jobs, COALESCE(j.solve_runs, 0) AS solve_runs,
                COALESCE(j.machine_seconds, 0) AS machine_seconds,
                COALESCE(l.used_seconds, 0) AS used_seconds
           FROM users u LEFT JOIN j ON j.owner_id = u.id LEFT JOIN l ON l.owner_id = u.id
          WHERE j.owner_id IS NOT NULL OR l.owner_id IS NOT NULL
          ORDER BY machine_seconds DESC, jobs DESC, u.id`,
      )
      .bind(from, to)
      .all<UserRow>(),
    db
      .prepare(
        `SELECT j.type, COUNT(*) AS jobs, COALESCE(SUM(j.billed_seconds), 0) AS machine_seconds,
                COALESCE(SUM((SELECT MAX(0, SUM(CASE l.kind WHEN 'use' THEN l.seconds ELSE -l.seconds END))
                                FROM ledger_entries l WHERE l.job_id = j.id AND l.kind IN ('use', 'return'))), 0) AS used_seconds
           FROM jobs j
          WHERE j.finished_at >= ?1 AND j.finished_at < ?2
          GROUP BY j.type ORDER BY machine_seconds DESC, j.type`,
      )
      .bind(from, to)
      .all<TypeRow>(),
  ]);
  const byUser = users.results.map((row) => ({
    userId: row.id,
    name: row.name,
    email: row.email,
    jobs: row.jobs,
    solveRuns: row.solve_runs,
    machineSeconds: row.machine_seconds,
    usedSeconds: row.used_seconds,
  }));
  const sum = (key: "jobs" | "solveRuns" | "machineSeconds" | "usedSeconds") =>
    byUser.reduce((total, user) => total + user[key], 0);
  return {
    totals: {
      jobs: sum("jobs"),
      solveRuns: sum("solveRuns"),
      machineSeconds: sum("machineSeconds"),
      usedSeconds: sum("usedSeconds"),
    },
    byUser,
    byType: types.results.map((row) => ({
      type: row.type,
      jobs: row.jobs,
      machineSeconds: row.machine_seconds,
      usedSeconds: row.used_seconds,
    })),
  };
}
