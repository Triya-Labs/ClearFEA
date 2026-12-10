// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page's Usage area (SPEC 13.4, M19.5a, ADR-188): solver time used today and this
// month, and storage used. Today is the title bar's meter (GET /api/usage from the browser's
// midnight); the month is added up here from the Usage page's jobs (GET /api/usage/jobs), each
// counted in the month it finished, since the meter's route counts back two days at most.

import type { UsageJob } from "@clearfea/spec";

/** The start of the browser's month. */
export function localMonthStart(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/**
 * The solver time the jobs counted since `since`: each job's seconds (its use less any return),
 * in the month it finished. A job still waiting or running has counted nothing yet.
 */
export function usedSince(jobs: readonly UsageJob[], since: Date): number {
  const from = since.getTime();
  let total = 0;
  for (const job of jobs) {
    if (job.finishedAt === null || job.seconds <= 0) continue;
    if (Date.parse(job.finishedAt) >= from) total += job.seconds;
  }
  return total;
}
