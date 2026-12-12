// SPDX-License-Identifier: AGPL-3.0-or-later
// The repair of records without a space (M19.4b, ADR-174 item 11, ADR-177 item 8). The database
// lets a space-owned record be written without a space, because code from before migration 0042
// writes it so and must still run on this database when a deploy is rolled back. Such code also
// runs for a moment in every deploy that brings migration 0042 and this code together: the
// migrations are applied first and the new code goes live after them. Since the switch a record
// without a space is one nobody sees, so the per-minute tick gives each its owner's personal
// space, as apps/api/scripts/0042-spaces-repair.sql does by hand.
//
// No user acts here, so the policy is not asked. The rule is right for as long as every space is
// a personal space or the system space: a record's space is then the space with its owner's id.

/**
 * The tables migration 0042 gave a space (ADR-174 item 2): code from before it writes their
 * records without one, so these are the tables the repair looks at.
 */
export const SPACED_BY_0042 = [
  "projects",
  "folders",
  "geometries",
  "simulations",
  "meshes",
  "simulation_meshes",
  "runs",
  "materials",
  "views",
  "report_options",
  "report_branding",
  "report_figures",
  "share_links",
  "jobs",
] as const;

/**
 * Every table whose records belong to a space: migration 0042's, the preparations (migration
 * 0050, ADR-211), the mapping reports (migration 0056, ADR-228) and the preparations' names
 * (migration 0057, ADR-233), which no code from before their migrations writes and whose space the
 * database never lets be null.
 */
export const SPACE_OWNED_TABLES = [...SPACED_BY_0042, "preparations", "mapping_reports", "preparation_names"] as const;

/**
 * Gives every record without a space its owner's personal space and returns how many it changed.
 * On a healthy database it changes nothing and reads no table through: each statement finds the
 * records without a space by an index (migration 0042's on the space, or migration 0043's of the
 * records without one), and finds none.
 */
export async function repairSpaces(db: D1Database): Promise<number> {
  const results = await db.batch(
    SPACED_BY_0042.map((table) => db.prepare(`UPDATE ${table} SET space_id = owner_id WHERE space_id IS NULL`)),
  );
  return results.reduce((changed, result) => changed + result.meta.changes, 0);
}
