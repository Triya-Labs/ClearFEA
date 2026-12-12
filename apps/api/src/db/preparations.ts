// SPDX-License-Identifier: AGPL-3.0-or-later
// Preparations (M20.3a, SPEC 3.8, 14.2, 17.7; ADR-211). A preparation is a geometry's model as it
// is meshed and loaded: a prep recipe and its result. Every geometry whose import succeeded has a
// first preparation, made with the import's outcome: its recipe is the import's own (the healing
// options the import job took, no steps) and its result is the model as imported, the geometry's
// own result and files. A simulation points at one preparation of its own geometry. A preparation
// never changes once a simulation uses it; the database refuses any update of one (migration 0050).
//
// A preparation a prepare job made (M20.3c, ADR-224) is numbered after its geometry's others,
// holds the recipe it was made by and keeps its own files below its geometry's, in its `folder`.
// A geometry has one current preparation (SPEC 3.8 rule 8), the one its user works from: the
// first, unless another was made current or made last. It is recorded and listed here; the
// prepare workspace starts the next recipe from its steps (M20.10b) and a mapping report moves
// a simulation to a newer one when its user accepts it (M20.3d, db/mappings.ts). A new simulation
// is still set up on the first.
//
// Functions used on behalf of a user take the user id and compare the space the policy gives
// (db/policy.ts). The first preparation's statements below are written once and used by the
// import's outcome (the worker's answer for a job it holds, in the job's space), by a new
// simulation (the user's, through the policy) and by the repair on the scheduled tick; a prepare
// job's outcome is the worker's answer for a job it holds, in the job's space.

import type { BoundingBox, PrepareResult } from "@clearfea/spec";
import type { Job } from "./jobs";
import { reportStatements } from "./mappings";
import { scope } from "./policy";

export interface Preparation {
  id: string;
  /** The user who made it: for a first preparation, the geometry's maker. */
  ownerId: string;
  /** The space it belongs to, always its geometry's (SPEC 14.2). */
  spaceId: string;
  geometryId: string;
  /** 1 for the import's, then in the order they were made (SPEC 3.8 rule 8). */
  number: number;
  /** The prep recipe (its schema arrives with M20.3b); null for a first preparation, whose recipe is the import's own. */
  recipe: unknown;
  /** The job whose result it is: the import job for a first preparation; null for a copy. */
  jobId: string | null;
  /**
   * Where its own files are, below its geometry's (`preparations/<job id>`), for one a prepare job
   * made (M20.3c) and its copies; null for a first preparation, whose files are its geometry's.
   */
  folder: string | null;
  /** The folder of its own files when those are another preparation's (a copy's, M20.3e); null otherwise. Never shown. */
  filesAt: string | null;
  bodyCount: number | null;
  faceCount: number | null;
  size: number | null;
  bbox: BoundingBox | null;
  createdAt: string;
  /**
   * The name its user gave it (M20.10b, migration 0057, ADR-233), kept beside the preparation,
   * which never changes; null where it has none and is called by its number and last step. Read by
   * `preparationHistory` only: null from every other reader.
   */
  name: string | null;
}

interface PreparationRow {
  id: string;
  owner_id: string;
  space_id: string;
  geometry_id: string;
  number: number;
  recipe: string | null;
  job_id: string | null;
  folder: string | null;
  files_at?: string | null;
  body_count: number | null;
  face_count: number | null;
  size: number | null;
  bbox: string | null;
  created_at: string;
  name?: string | null;
}

function toPreparation(row: PreparationRow): Preparation {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id,
    geometryId: row.geometry_id,
    number: row.number,
    recipe: row.recipe === null ? null : JSON.parse(row.recipe),
    jobId: row.job_id,
    folder: row.folder ?? null,
    filesAt: row.files_at ?? null,
    bodyCount: row.body_count,
    faceCount: row.face_count,
    size: row.size,
    bbox: row.bbox === null ? null : JSON.parse(row.bbox),
    createdAt: row.created_at,
    name: row.name ?? null,
  };
}

/** A random version 4 UUID, as migrations 0029 and 0050 make them. */
export const NEW_ID = `lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2)
  || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))`;

/** The import statuses in which a geometry holds a stored import result. */
const IMPORTED = "('needs_unit', 'unconfirmed', 'ready')";

/**
 * Removes the first preparation of geometry ?1 in space ?2 when it is not the result of the
 * geometry's latest import and no simulation uses it: an import of the geometry again (a new unit,
 * ADR-023) replaces the model as imported, and with it the first preparation, which is not yet
 * in use, since a used geometry is not imported again (ADR-026). A first preparation in use is
 * never removed. A copy's first preparation, made by no job, goes with a copied geometry, which
 * no job imported either, so the two agree.
 */
const STALE_FIRST = `DELETE FROM preparations
  WHERE geometry_id = ?1 AND space_id = ?2 AND number = 1
    AND job_id IS NOT (SELECT g.import_job_id FROM geometries g WHERE g.id = ?1 AND g.space_id = ?2)
    AND NOT EXISTS (SELECT 1 FROM simulations s WHERE s.preparation_id = preparations.id)`;

/**
 * Makes the first preparation of geometry ?1 in space ?2 from its stored import result (SPEC 3.8
 * rule 1), unless it has one: the model as imported, numbered 1, with no recipe of its own and
 * the import job that made it. Nothing is made for a geometry still importing or whose import
 * failed. The same row as migration 0050 makes for a geometry imported before it.
 */
const FIRST = `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, body_count, face_count, size, bbox, created_at)
  SELECT ${NEW_ID}, g.owner_id, g.space_id, g.id, 1, NULL, g.import_job_id, g.body_count, g.face_count, g.size, g.bbox,
         COALESCE((SELECT j.finished_at FROM jobs j WHERE j.id = g.import_job_id), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    FROM geometries g
   WHERE g.id = ?1 AND g.space_id = ?2 AND g.status IN ${IMPORTED}
     AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.geometry_id = g.id AND p.number = 1)`;

/**
 * The statements that bring a geometry's first preparation in step with its import result, in
 * this order: the stale one goes, then one is made where there is none. For a batch that has
 * just recorded an import's outcome, or that is about to make a simulation on the geometry.
 */
export function firstPreparationStatements(db: D1Database, geometryId: string, spaceId: string): D1PreparedStatement[] {
  return [db.prepare(STALE_FIRST).bind(geometryId, spaceId), db.prepare(FIRST).bind(geometryId, spaceId)];
}

/** One of the user's preparations, or null when the policy does not let them read it. */
export async function getPreparation(db: D1Database, userId: string, preparationId: string): Promise<Preparation | null> {
  const row = await db
    .prepare("SELECT * FROM preparations WHERE id = ? AND space_id = ?")
    .bind(preparationId, scope(userId, "read"))
    .first<PreparationRow>();
  return row === null ? null : toPreparation(row);
}

/** The preparations of one of the user's geometries, first to last; none when it is not theirs. */
export async function listPreparations(db: D1Database, userId: string, geometryId: string): Promise<Preparation[]> {
  const { results } = await db
    .prepare(
      `SELECT p.* FROM preparations p JOIN geometries g ON g.id = p.geometry_id AND g.space_id = p.space_id
        WHERE p.geometry_id = ?1 AND p.space_id = ?2 ORDER BY p.number`,
    )
    .bind(geometryId, scope(userId, "read"))
    .all<PreparationRow>();
  return results.map(toPreparation);
}

/**
 * Gives every simulation without a preparation its geometry's first preparation, making that
 * from the geometry's import result where there is none, and returns how many simulations it
 * changed. Only code from before migration 0050 makes such a simulation (while a deploy is under
 * way, or after one is rolled back), so on a healthy database it changes nothing, and it finds
 * the simulations without one by migration 0050's index. A simulation without a space waits for
 * the space repair (db/spaces.ts), which runs first. No user acts here, so the policy is not asked.
 */
export async function repairPreparations(db: D1Database): Promise<number> {
  const [, , simulations] = await db.batch([
    // A first preparation that code from before migration 0050 left behind by importing an unused
    // geometry again, as STALE_FIRST removes it, where such a simulation is about to use it.
    db.prepare(
      `DELETE FROM preparations
        WHERE number = 1
          AND geometry_id IN (SELECT s.geometry_id FROM simulations s WHERE s.preparation_id IS NULL AND s.space_id IS NOT NULL)
          AND job_id IS NOT (SELECT g.import_job_id FROM geometries g WHERE g.id = preparations.geometry_id AND g.space_id = preparations.space_id)
          AND NOT EXISTS (SELECT 1 FROM simulations s WHERE s.preparation_id = preparations.id)`,
    ),
    db.prepare(
      `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, body_count, face_count, size, bbox, created_at)
       SELECT ${NEW_ID}, g.owner_id, g.space_id, g.id, 1, NULL, g.import_job_id, g.body_count, g.face_count, g.size, g.bbox,
              COALESCE((SELECT j.finished_at FROM jobs j WHERE j.id = g.import_job_id), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         FROM geometries g
        WHERE g.id IN (SELECT s.geometry_id FROM simulations s WHERE s.preparation_id IS NULL AND s.space_id IS NOT NULL)
          AND g.space_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.geometry_id = g.id AND p.number = 1)`,
    ),
    db.prepare(
      `UPDATE simulations
          SET preparation_id = (SELECT p.id FROM preparations p
                                 WHERE p.geometry_id = simulations.geometry_id AND p.space_id = simulations.space_id AND p.number = 1)
        WHERE preparation_id IS NULL AND space_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM preparations p
                       WHERE p.geometry_id = simulations.geometry_id AND p.space_id = simulations.space_id AND p.number = 1)`,
    ),
  ]);
  return simulations?.meta.changes ?? 0;
}

/**
 * The files a preparation a prepare job made keeps below its geometry's (M20.3c): its model, and
 * the mapping from each preparation the job mapped from (M20.3d, db/mappings.ts).
 */
export type PreparationFile = "topology.json" | "display.bin" | "model.brep" | `mapping-${number}.json`;

/** The folder, below its geometry's files, that the preparation a prepare job makes keeps its files in. */
export function preparationFolder(jobId: string): string {
  return `preparations/${jobId}`;
}

/**
 * Where a prepare job stores a preparation's own file: below its geometry's own folder, in the
 * space of both (ADR-174 item 6), so a geometry's removal takes it with the rest. A preparation's
 * files are read where storedFiles.ts's `preparationFileKey` says: a copy names its original's.
 */
export function preparationKey(spaceId: string, geometryId: string, folder: string, file: PreparationFile): string {
  return `owners/${spaceId}/geometries/${geometryId}/${folder}/${file}`;
}

/** A geometry's preparations, first to last, and the id of its current one (SPEC 3.8 rule 8). */
export interface PreparationHistory {
  preparations: Preparation[];
  /** The current preparation: the one the geometry names, else its first; null while it has none. */
  currentId: string | null;
}

/** The preparations of one of the user's geometries and its current one; none when it is not theirs. */
export async function preparationHistory(db: D1Database, userId: string, geometryId: string): Promise<PreparationHistory> {
  const { results } = await db
    .prepare(
      `SELECT p.*, g.current_preparation_id AS current_id, n.name AS name FROM preparations p
         JOIN geometries g ON g.id = p.geometry_id AND g.space_id = p.space_id
         LEFT JOIN preparation_names n ON n.preparation_id = p.id AND n.space_id = p.space_id
        WHERE p.geometry_id = ?1 AND p.space_id = ?2 ORDER BY p.number`,
    )
    .bind(geometryId, scope(userId, "read"))
    .all<PreparationRow & { current_id: string | null }>();
  const preparations = results.map(toPreparation);
  const named = results[0]?.current_id ?? null;
  const currentId = preparations.find((p) => p.id === named)?.id ?? preparations.find((p) => p.number === 1)?.id ?? null;
  return { preparations, currentId };
}

/**
 * Makes one of the geometry's preparations its current one (SPEC 3.8 rule 8, "go back to a
 * preparation"). No simulation moves (rule 6, M20.3d). The
 * first is named by none, since an import may replace it. False when the geometry or the
 * preparation is not the user's, or the preparation is of another geometry.
 */
export async function makeCurrent(db: D1Database, userId: string, geometryId: string, preparationId: string): Promise<boolean> {
  const own = "p.id = ?1 AND p.geometry_id = geometries.id AND p.space_id = geometries.space_id";
  const changed = await db
    .prepare(
      `UPDATE geometries
          SET current_preparation_id = (SELECT CASE WHEN p.number = 1 THEN NULL ELSE p.id END FROM preparations p WHERE ${own}),
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?2 AND space_id = ?3 AND EXISTS (SELECT 1 FROM preparations p WHERE ${own})`,
    )
    .bind(preparationId, geometryId, scope(userId, "write"))
    .run();
  return changed.meta.changes === 1;
}

/**
 * Names one of the geometry's preparations (M20.10b, ADR-210 reading 2: F2 renames one), or takes
 * its name away with null, so that it is called by its number and last step again. The name is a
 * row of its own (migration 0057): the preparation itself never changes. False when the geometry or
 * the preparation is not the user's, or the preparation is of another geometry.
 */
export async function namePreparation(
  db: D1Database,
  userId: string,
  geometryId: string,
  preparationId: string,
  name: string | null,
): Promise<boolean> {
  const space = scope(userId, "write");
  const own = await db
    .prepare(
      `SELECT p.id FROM preparations p JOIN geometries g ON g.id = p.geometry_id AND g.space_id = p.space_id
        WHERE p.id = ?1 AND p.geometry_id = ?2 AND p.space_id = ?3`,
    )
    .bind(preparationId, geometryId, space)
    .first<{ id: string }>();
  if (own === null) return false;
  if (name === null) {
    await db.prepare("DELETE FROM preparation_names WHERE preparation_id = ?1 AND space_id = ?2").bind(preparationId, space).run();
    return true;
  }
  await db
    .prepare(
      `INSERT INTO preparation_names (preparation_id, owner_id, space_id, name) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (preparation_id) DO UPDATE
          SET name = excluded.name, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE preparation_names.space_id = excluded.space_id`,
    )
    .bind(preparationId, userId, space, name)
    .run();
  return true;
}

/** The id of the preparation one of the user's prepare jobs made, or null while it has made none. */
export async function preparationOfJob(db: D1Database, userId: string, jobId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT id FROM preparations WHERE job_id = ? AND space_id = ?")
    .bind(jobId, scope(userId, "read"))
    .first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * Records what a succeeded prepare job made (SPEC 3.8 rules 4 and 8): for an applied recipe, a new
 * preparation of the job's geometry, numbered after its others, with the recipe the job was given,
 * its result's counts and the folder its files were uploaded to, made the geometry's current one,
 * in one batch. A preview makes nothing. Nothing is made either when the geometry is no longer the
 * one the job read: no longer ready at the same scaling, or imported again after the job was
 * queued (a new unit, ADR-023), or when the job made one already. With the new preparation, every
 * simulation on a preparation the job mapped from gets a mapping report to it (M20.3d, ADR-228).
 * Returns whether it made one.
 */
export async function recordPrepareOutcome(db: D1Database, job: Job, result: PrepareResult): Promise<boolean> {
  if (job.targetId === null || result.preview || job.params?.preview !== false) return false;
  const id = crypto.randomUUID();
  const [made] = await db.batch([
    db
      .prepare(
        `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, folder, body_count, face_count, size, bbox)
         SELECT ?1, j.owner_id, j.space_id, g.id,
                (SELECT MAX(p.number) + 1 FROM preparations p WHERE p.geometry_id = g.id),
                ?2, j.id, ?3, ?4, ?5, ?6, ?7
           FROM jobs j JOIN geometries g ON g.id = j.target_id AND g.space_id = j.space_id
          WHERE j.id = ?8 AND j.type = 'prepare' AND j.space_id = ?9
            AND g.status = 'ready' AND abs(g.scaling - ?10) <= 1e-9 * g.scaling
            AND (g.import_job_id IS NULL
                 OR (SELECT i.finished_at FROM jobs i WHERE i.id = g.import_job_id) <= j.created_at)
            AND EXISTS (SELECT 1 FROM preparations p WHERE p.geometry_id = g.id AND p.number = 1)
            AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.job_id = j.id)`,
      )
      .bind(
        id,
        JSON.stringify(job.params?.recipe ?? null),
        preparationFolder(job.id),
        result.bodies,
        result.faces,
        result.size,
        JSON.stringify(result.bbox),
        job.id,
        job.spaceId,
        result.scaling,
      ),
    db
      .prepare(
        `UPDATE geometries SET current_preparation_id = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?2 AND space_id = ?3 AND EXISTS (SELECT 1 FROM preparations p WHERE p.id = ?1 AND p.job_id = ?4)`,
      )
      .bind(id, job.targetId, job.spaceId, job.id),
    // A mapping report for every simulation on a preparation the job mapped from (M20.3d, ADR-228).
    ...reportStatements(db, job, result, id),
  ]);
  return made?.meta.changes === 1;
}
