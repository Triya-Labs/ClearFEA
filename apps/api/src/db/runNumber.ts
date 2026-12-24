// SPDX-License-Identifier: AGPL-3.0-or-later
// A run's number in its simulation ("Run 2"; M8.2, M22.18, ADR-397). It is counted, never stored:
// how many of the simulation's runs were started up to it. A run its owner deleted is counted
// still, by when it was started, which its deletion left on the simulation (migration 0071,
// db/deletions.ts), so a deletion gives no other run a new number and no number is given twice.

/** The number, as SQL over a row of `runs` under `run`. */
export const runNumberSql = (run: string) => `((SELECT COUNT(*) FROM runs r2
     WHERE r2.simulation_id = ${run}.simulation_id AND r2.space_id = ${run}.space_id
       AND (r2.created_at < ${run}.created_at OR (r2.created_at = ${run}.created_at AND r2.rowid <= ${run}.rowid)))
   + (SELECT COUNT(*) FROM simulations s2, json_each(s2.deleted_runs) deleted
     WHERE s2.id = ${run}.simulation_id AND s2.space_id = ${run}.space_id AND deleted.value <= ${run}.created_at))`;

/** How many of a simulation's deleted runs were started up to `createdAt`, from its row's `deleted_runs`. */
export function deletedUpTo(deletedRuns: unknown, createdAt: string): number {
  return Array.isArray(deletedRuns) ? deletedRuns.filter((at) => typeof at === "string" && at <= createdAt).length : 0;
}
