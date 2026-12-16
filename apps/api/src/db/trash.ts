// SPDX-License-Identifier: AGPL-3.0-or-later
// Purging the trash (M14.2, ADR-114, ADR-124): projects and folders in the trash past the
// retention period are removed for good, with their geometries, simulations, meshes and runs and
// every file of theirs in R2 that no other record names (M20.3e, db/storedFiles.ts): a file a
// copy or another upload names stays, and goes with the last record that names it. Called only
// from the storage sweep, the one caller that goes over every space: no user acts, so the policy
// is not asked, and each project is purged within its own space. Jobs and ledger entries stay:
// they are the record of the solver time used.

import { projectFolderKey, trashCutoff } from "./projects";
import { trashRetentionDays } from "./settings";
import type { RunFile } from "./runs";
import { ownFolder, RAW, removeRawOutput, removeUnnamed } from "./storedFiles";

/** Deletes every R2 object under the prefix, a page of at most 1,000 at a time. */
export async function deletePrefix(files: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix, cursor, limit: 1000 });
    if (page.objects.length > 0) await files.delete(page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
}

export interface PurgeSummary {
  projects: number;
  folders: number;
}

/** True for a job that has not ended yet. */
const ACTIVE = "status IN ('queued', 'claimed', 'running')";

/**
 * Why a project's rows may go, checked again by the statements that remove them: it is in the
 * trash since `cutoff` or before, or its space is that of an account whose deletion began at
 * `cutoff` or before (M24.4, ADR-278; db/accounts.ts).
 */
export type PurgeReason = { trashedBy: string } | { accountDeletedBy: string };

/** The condition on a row of `projects` (id ?1, space ?2) that the reason gives, with its ?3. */
function purgeCondition(reason: PurgeReason): { sql: string; cutoff: string } {
  if ("trashedBy" in reason) return { sql: "deleted_at <= ?3", cutoff: reason.trashedBy };
  return {
    sql: `EXISTS (SELECT 1 FROM spaces sp JOIN users u ON u.id = sp.owner_id
                   WHERE sp.id = ?2 AND u.deleted_at IS NOT NULL AND u.deleted_at <= ?3)`,
    cutoff: reason.accountDeletedBy,
  };
}

/**
 * Purges one project of its space: the files first, then the rows, children before what they
 * point at (runs, simulations, meshes, geometries, the project). A project whose job has not
 * ended yet is left for the next sweep, so no worker writes into a removed record. The rows
 * are removed only while the reason still holds: the project is still in the trash past the
 * cutoff, or its account is being deleted.
 *
 * The files are those in the folders of its records, and those of other records' that its
 * records name (M20.3e): each goes unless a record outside the project names it, or, for another
 * record's folder, that record is still there. Should the rows outlive their files (a sweep
 * stopped in between), the next sweep removes them; nothing names those files meanwhile, since a
 * project in the trash is copied by nobody and holds no file a new upload names.
 */
export async function purgeProject(
  db: D1Database,
  files: R2Bucket,
  spaceId: string,
  projectId: string,
  reason: PurgeReason,
): Promise<boolean> {
  type Named = { id: string; named: string | null; also: string | null };
  const [geometries, meshes, runs, preparations, projectRow] = await db.batch<Named>([
    db.prepare("SELECT id, step_key AS named, files_at AS also FROM geometries WHERE project_id = ? AND space_id = ?").bind(projectId, spaceId),
    db
      .prepare(
        `SELECT m.id, m.files_at AS named, NULL AS also FROM meshes m JOIN geometries g ON g.id = m.geometry_id
          WHERE g.project_id = ? AND m.space_id = ? AND g.space_id = m.space_id`,
      )
      .bind(projectId, spaceId),
    db
      .prepare(
        `SELECT r.id, r.files_at AS named, NULL AS also FROM runs r JOIN simulations s ON s.id = r.simulation_id
          WHERE s.project_id = ? AND r.space_id = ? AND s.space_id = r.space_id`,
      )
      .bind(projectId, spaceId),
    db
      .prepare(
        `SELECT p.id, p.files_at AS named, NULL AS also FROM preparations p JOIN geometries g ON g.id = p.geometry_id
          WHERE g.project_id = ? AND p.space_id = ? AND g.space_id = p.space_id AND p.files_at IS NOT NULL`,
      )
      .bind(projectId, spaceId),
    db.prepare("SELECT id, thumbnail_key AS named, NULL AS also FROM projects WHERE id = ? AND space_id = ?").bind(projectId, spaceId),
  ]);
  const rows = (result: D1Result<Named> | undefined) => result?.results ?? [];
  const ids = (result: D1Result<Named> | undefined) => rows(result).map((row) => row.id);
  const targets = [...ids(geometries), ...ids(meshes), ...ids(runs)];
  if (targets.length > 0) {
    const busy = await db
      .prepare(
        `SELECT 1 FROM jobs WHERE space_id = ? AND ${ACTIVE}
            AND target_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .bind(spaceId, JSON.stringify(targets))
      .first();
    if (busy !== null) return false;
  }
  // The folders of its records, whole, then what its records name of other records' files.
  const prefixes = [
    ...ids(geometries).map((id) => ownFolder("geometries", spaceId, id)),
    ...ids(meshes).map((id) => ownFolder("meshes", spaceId, id)),
    ...ids(runs).map((id) => ownFolder("runs", spaceId, id)),
    projectFolderKey(spaceId, projectId),
  ];
  for (const result of [geometries, meshes, runs, preparations, projectRow]) {
    for (const row of rows(result)) for (const named of [row.named, row.also]) if (named !== null && !prefixes.includes(named)) prefixes.push(named);
  }
  // The raw output its runs name in a folder whose own run stays: that run may have had it removed
  // already, and then the copies kept it alone (M20.3e, second read).
  for (const row of rows(runs)) {
    if (row.named !== null) await removeRawOutput(files, db, { id: row.id, spaceId, filesAt: row.named }, RAW as readonly RunFile[], projectId);
  }
  for (const prefix of prefixes) await removeUnnamed(files, db, prefix, projectId);
  const { sql: gone, cutoff } = purgeCondition(reason);
  const inProject = `project_id IN (SELECT id FROM projects WHERE id = ?1 AND space_id = ?2 AND ${gone})`;
  const [, , , , project] = await db.batch([
    // Share links and report figures go with their runs, views and report options with their
    // simulations (ON DELETE CASCADE).
    db
      .prepare(`DELETE FROM runs WHERE simulation_id IN (SELECT id FROM simulations WHERE ${inProject})`)
      .bind(projectId, spaceId, cutoff),
    db.prepare(`DELETE FROM simulations WHERE ${inProject}`).bind(projectId, spaceId, cutoff),
    db
      .prepare(`DELETE FROM meshes WHERE geometry_id IN (SELECT id FROM geometries WHERE ${inProject})`)
      .bind(projectId, spaceId, cutoff),
    db.prepare(`DELETE FROM geometries WHERE ${inProject}`).bind(projectId, spaceId, cutoff),
    db
      .prepare(`DELETE FROM projects WHERE id = ?1 AND space_id = ?2 AND ${gone}`)
      .bind(projectId, spaceId, cutoff),
  ]);
  return project?.meta.changes === 1;
}

/**
 * Purges every project and folder that went to the trash at least the retention period before
 * `now`. Folders go once they are empty, innermost first; everything in a folder went to the
 * trash with it or before it, so it is purged first.
 */
export async function purgeTrash(db: D1Database, files: R2Bucket, now: Date): Promise<PurgeSummary> {
  const cutoff = trashCutoff(now, await trashRetentionDays(db));
  const { results: expired } = await db
    // A project without a space waits for the repair (db/spaces.ts), which gives it one within a minute.
    .prepare(
      "SELECT id, space_id FROM projects WHERE deleted_at IS NOT NULL AND deleted_at <= ? AND space_id IS NOT NULL ORDER BY deleted_at",
    )
    .bind(cutoff)
    .all<{ id: string; space_id: string }>();
  let projects = 0;
  for (const project of expired) {
    if (await purgeProject(db, files, project.space_id, project.id, { trashedBy: cutoff })) projects += 1;
  }
  let folders = 0;
  for (;;) {
    const removed = await db
      .prepare(
        `DELETE FROM folders
          WHERE deleted_at IS NOT NULL AND deleted_at <= ?
            AND NOT EXISTS (SELECT 1 FROM folders c WHERE c.parent_id = folders.id)
            AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.folder_id = folders.id)`,
      )
      .bind(cutoff)
      .run();
    if (removed.meta.changes === 0) break;
    folders += removed.meta.changes;
  }
  return { projects, folders };
}
