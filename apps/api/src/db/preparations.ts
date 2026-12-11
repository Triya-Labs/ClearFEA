// SPDX-License-Identifier: AGPL-3.0-or-later
// Preparations (M20.3a, SPEC 3.8, 14.2, 17.7; ADR-211). A preparation is a geometry's model as it
// is meshed and loaded: a prep recipe and its result. Every geometry whose import succeeded has a
// first preparation, made with the import's outcome: its recipe is the import's own (the healing
// options the import job took, no steps) and its result is the model as imported, the geometry's
// own result and files. A simulation points at one preparation of its own geometry. A preparation
// never changes once a simulation uses it; the database refuses any update of one (migration 0050).
//
// Functions used on behalf of a user take the user id and compare the space the policy gives
// (db/policy.ts). The first preparation's statements below are written once and used by the
// import's outcome (the worker's answer for a job it holds, in the job's space), by a new
// simulation (the user's, through the policy) and by the repair on the scheduled tick.

import type { BoundingBox } from "@clearfea/spec";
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
  bodyCount: number | null;
  faceCount: number | null;
  size: number | null;
  bbox: BoundingBox | null;
  createdAt: string;
}

interface PreparationRow {
  id: string;
  owner_id: string;
  space_id: string;
  geometry_id: string;
  number: number;
  recipe: string | null;
  job_id: string | null;
  body_count: number | null;
  face_count: number | null;
  size: number | null;
  bbox: string | null;
  created_at: string;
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
    bodyCount: row.body_count,
    faceCount: row.face_count,
    size: row.size,
    bbox: row.bbox === null ? null : JSON.parse(row.bbox),
    createdAt: row.created_at,
  };
}

/** A random version 4 UUID, as migrations 0029 and 0050 make them. */
const NEW_ID = `lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2)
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
