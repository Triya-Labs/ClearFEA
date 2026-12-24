// SPDX-License-Identifier: AGPL-3.0-or-later
// Deleting one run, or the mesh generated for one named mesh, when its owner asks for it (M22.18,
// SPEC 13.1, ADR-397). Sensitive: every line is read by the maintainer. Both take the user id and
// touch only rows of the space the policy gives (db/policy.ts, M19.4b).
//
// The rows go first, in one batch whose every statement asks its own conditions again, and then
// the files that no record names any more (db/storedFiles.ts): a file a copy names stays, and
// nothing can name a file of a record that is gone. A run or a mesh a job still works on is left
// alone, so no worker writes into a removed record.
//
// What stays: the jobs, their statistics and the usage ledger, which are the record of the solver
// time used (as after the trash is purged, db/trash.ts), so deleting a run gives no time and no
// start of the day back; and when the run was started, on its simulation, so that no other run
// changes its number (migration 0071).

import { scope } from "./policy";
import type { Run, RunFile } from "./runs";
import { ownFolder, RAW, removeRawOutput, removeUnnamed } from "./storedFiles";

/** What came of a deletion: "busy" while a job still works on the record, "missing" when it is not the user's or gone. */
export type Deletion = "deleted" | "busy" | "missing";

/** True for a job of the record `target` that has not ended yet; ?2 is the space. */
const worked = (target: string) =>
  `EXISTS (SELECT 1 FROM jobs WHERE jobs.target_id = ${target} AND jobs.space_id = ?2 AND jobs.status IN ('queued', 'claimed', 'running'))`;

/** True for a mesh (?1, of the space ?2) that no named mesh and no run uses, and no job works on. */
const UNUSED_MESH = `NOT EXISTS (SELECT 1 FROM simulation_meshes sm WHERE sm.mesh_id = ?1 AND sm.space_id = ?2)
  AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.mesh_id = ?1 AND r.space_id = ?2)
  AND NOT ${worked("?1")}`;

/**
 * Removes the files of records whose rows are gone: those in their own folders and those they
 * named in another record's, but for what a record still names. The rows cannot come back, so a
 * store that does not answer is written to the log and not told to the user, whose record is
 * gone: what is left belongs to no record and counts towards nobody's storage.
 */
async function removeFiles(db: D1Database, files: R2Bucket, prefixes: readonly (string | null)[]): Promise<void> {
  for (const prefix of prefixes) {
    if (prefix === null) continue;
    try {
      await removeUnnamed(files, db, prefix, null);
    } catch (error) {
      console.error("Removing the files of a deleted run or mesh failed; no record names them any more.", error);
    }
  }
}

/** Deletes a mesh, with its files, once nothing uses it; returns whether it did. */
async function deleteUnusedMesh(db: D1Database, files: R2Bucket, userId: string, meshId: string): Promise<boolean> {
  const space = scope(userId, "write");
  const [, gone] = await db.batch<{ files_at: string | null }>([
    // The simulation's note of the mesh it made last (db/meshes.ts), which would keep the row.
    db.prepare(`UPDATE simulations SET mesh_id = NULL WHERE mesh_id = ?1 AND space_id = ?2 AND ${UNUSED_MESH}`).bind(meshId, space),
    db.prepare(`DELETE FROM meshes WHERE id = ?1 AND space_id = ?2 AND ${UNUSED_MESH} RETURNING files_at`).bind(meshId, space),
  ]);
  const row = gone?.results[0];
  if (row === undefined) return false;
  await removeFiles(db, files, [ownFolder("meshes", space, meshId), row.files_at]);
  return true;
}

/**
 * Deletes a run that has ended: its results, solver files, reports, report figures and shared
 * link, and the mesh it was solved on when no named mesh and no other run uses that mesh. A run
 * its solve job or a report job still works on is "busy". A run that solved this one's setup again
 * stays, and no longer says of which run.
 */
export async function deleteRun(db: D1Database, files: R2Bucket, userId: string, run: Run): Promise<Deletion> {
  const space = scope(userId, "write");
  const ended = `id = ?1 AND space_id = ?2 AND NOT ${worked("?1")}`;
  const [, , gone] = await db.batch<{ id: string }>([
    db
      .prepare(
        `UPDATE simulations
            SET deleted_runs = json_insert(COALESCE(deleted_runs, '[]'), '$[#]', (SELECT created_at FROM runs WHERE ${ended}))
          WHERE space_id = ?2 AND id = (SELECT simulation_id FROM runs WHERE ${ended})`,
      )
      .bind(run.id, space),
    db
      .prepare(`UPDATE runs SET rerun_of = NULL WHERE rerun_of = ?1 AND space_id = ?2 AND NOT ${worked("?1")}`)
      .bind(run.id, space),
    // Its share link and its report figures go with the row (ON DELETE CASCADE), and are counted
    // among the rows changed, so the statement is asked for the run itself.
    db.prepare(`DELETE FROM runs WHERE ${ended} RETURNING id`).bind(run.id, space),
  ]);
  if (gone?.results.length !== 1) {
    const there = await db.prepare("SELECT 1 FROM runs WHERE id = ?1 AND space_id = ?2").bind(run.id, space).first();
    return there === null ? "missing" : "busy";
  }
  // Its raw output is asked for apart, since a copy that names this run's files may have had its own
  // removed already: the last run that kept it takes it (M20.3e).
  try {
    await removeRawOutput(files, db, { id: run.id, spaceId: space, filesAt: run.filesAt }, RAW as readonly RunFile[]);
  } catch (error) {
    console.error("Removing the raw output of a deleted run failed; no run keeps it any more.", error);
  }
  await removeFiles(db, files, [ownFolder("runs", space, run.id), run.filesAt]);
  await deleteUnusedMesh(db, files, userId, run.meshId);
  return "deleted";
}

/**
 * Deletes the mesh generated for the simulation's named mesh `key` (M15.2), whose settings are the
 * setup's and stay there. The mesh itself goes with its files unless another named mesh or a run
 * uses it: a run keeps the mesh it was solved on, so its results still open. A mesh still being
 * made is "busy".
 */
export async function deleteGeneratedMesh(
  db: D1Database,
  files: R2Bucket,
  userId: string,
  simulationId: string,
  key: string,
): Promise<Deletion> {
  const space = scope(userId, "write");
  const place = "simulation_id = ?1 AND space_id = ?2 AND mesh_key = ?3";
  const gone = await db
    .prepare(`DELETE FROM simulation_meshes WHERE ${place} AND NOT ${worked("simulation_meshes.mesh_id")} RETURNING mesh_id`)
    .bind(simulationId, space, key)
    .first<{ mesh_id: string }>();
  if (gone === null) {
    const there = await db.prepare(`SELECT 1 FROM simulation_meshes WHERE ${place}`).bind(simulationId, space, key).first();
    return there === null ? "missing" : "busy";
  }
  await deleteUnusedMesh(db, files, userId, gone.mesh_id);
  return "deleted";
}
