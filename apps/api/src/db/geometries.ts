// SPDX-License-Identifier: AGPL-3.0-or-later
// Geometries (docs/ARCHITECTURE.md section 4). Functions used on behalf of a user take the
// user id and scope their statements to the space the policy gives (db/policy.ts, M19.4b).
// recordImportOutcome is called for a job the worker holds, and touches only that job's own
// geometry, in the job's space.

import type { BoundingBox, GeometryStatus, HealingOptions, ImportResult, JobStatus } from "@clearfea/spec";
import { cancelJobStatements, cancelOutcome, type CancelOutcome, getJob, type Job, newJob } from "./jobs";
import { NO_SPACE, scope } from "./policy";
import { firstPreparationStatements } from "./preparations";
import { HELD_STEP_SQL } from "./storedFiles";

export interface Geometry {
  id: string;
  /** The user who made it. */
  ownerId: string;
  /** The space it belongs to, which its files are stored under (SPEC 14.2). */
  spaceId: string;
  projectId: string;
  name: string;
  sizeBytes: number;
  /** The SHA-256 of the uploaded STEP file, in hexadecimal (M18.2, SPEC 17.6); null for one uploaded before it was taken. */
  sha256: string | null;
  status: GeometryStatus;
  problem: string | null;
  declaredUnit: string | null;
  detectedUnit: string | null;
  unitProblem: string | null;
  readingFactor: number | null;
  confirmedUnit: string | null;
  /**
   * True once a simulation uses the geometry or a recipe has prepared it; its unit can then no
   * longer change (ADR-026, ADR-224).
   */
  unitLocked: boolean;
  scaling: number | null;
  bodyCount: number | null;
  faceCount: number | null;
  size: number | null;
  bbox: BoundingBox | null;
  importJobId: string | null;
  /** Its current preparation, when a recipe made it; null for its first (M20.3c, SPEC 3.8 rule 8). */
  currentPreparationId: string | null;
  /** Its STEP file's key when that is another geometry's (M20.3e, db/storedFiles.ts); null for its own. Never shown. */
  stepKey: string | null;
  /** The folder of its import result when that is another geometry's (M20.3e); null for its own. Never shown. */
  filesAt: string | null;
  createdAt: string;
}

interface GeometryRow {
  id: string;
  owner_id: string;
  space_id: string | null;
  project_id: string;
  name: string;
  size_bytes: number;
  sha256: string | null;
  status: GeometryStatus;
  problem: string | null;
  declared_unit: string | null;
  detected_unit: string | null;
  unit_problem: string | null;
  reading_factor: number | null;
  confirmed_unit: string | null;
  unit_locked: number;
  scaling: number | null;
  body_count: number | null;
  face_count: number | null;
  size: number | null;
  bbox: string | null;
  import_job_id: string | null;
  current_preparation_id?: string | null;
  step_key?: string | null;
  files_at?: string | null;
  created_at: string;
  /** Its latest import job's status (`IMPORT_STATUS`); null for a copy, which has none. */
  import_status: JobStatus | null;
}

/**
 * A geometry's status as its owner sees it: the table keeps 'failed' for one that was not
 * imported, and its import job says whether its owner cancelled it (M24.36, ADR-404), as a run's
 * does (ADR-085).
 */
export function geometryStatusOf(status: GeometryStatus, importStatus: JobStatus | null): GeometryStatus {
  return status === "failed" && importStatus === "cancelled" ? "cancelled" : status;
}

function toGeometry(row: GeometryRow): Geometry {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id ?? NO_SPACE,
    projectId: row.project_id,
    name: row.name,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    status: geometryStatusOf(row.status, row.import_status),
    problem: row.problem,
    declaredUnit: row.declared_unit,
    detectedUnit: row.detected_unit,
    unitProblem: row.unit_problem,
    readingFactor: row.reading_factor,
    confirmedUnit: row.confirmed_unit,
    unitLocked: row.unit_locked !== 0,
    scaling: row.scaling,
    bodyCount: row.body_count,
    faceCount: row.face_count,
    size: row.size,
    bbox: row.bbox === null ? null : JSON.parse(row.bbox),
    importJobId: row.import_job_id,
    currentPreparationId: row.current_preparation_id ?? null,
    stepKey: row.step_key ?? null,
    filesAt: row.files_at ?? null,
    createdAt: row.created_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/**
 * True when a simulation uses the geometry in the surrounding statement, or a recipe has prepared
 * it (M20.3c): a preparation a recipe made was made at the geometry's unit, so the unit stays.
 */
export const USED = `(EXISTS (SELECT 1 FROM simulations s WHERE s.geometry_id = geometries.id)
  OR EXISTS (SELECT 1 FROM preparations p WHERE p.geometry_id = geometries.id AND p.number > 1))`;
/** The status of the latest import job of a geometry of the space the statement compares. */
export const IMPORT_STATUS = "(SELECT import_job.status FROM jobs import_job WHERE import_job.id = geometries.import_job_id)";
const SELECT = `SELECT geometries.*, ${USED} AS unit_locked, ${IMPORT_STATUS} AS import_status FROM geometries`;

/** The files of a geometry in R2. */
export type GeometryFile = "model.step" | "topology.json" | "display.bin";

/** Where a geometry's file is stored: under the geometry's space (ADR-174 item 6). */
export function geometryKey(spaceId: string, geometryId: string, file: GeometryFile): string {
  return `owners/${spaceId}/geometries/${geometryId}/${file}`;
}

/** An import job's parameters (ImportParams): healing is left out when every option is off. */
function importParams(confirmedUnit: string | null, healing: HealingOptions | null): Record<string, unknown> {
  return healing !== null && Object.values(healing).some(Boolean) ? { confirmedUnit, healing } : { confirmedUnit };
}

/** The healing options an import job was given, or null for none (M20.2b). */
export function healingOf(params: Record<string, unknown> | null): HealingOptions | null {
  const healing = params?.healing;
  return typeof healing === "object" && healing !== null ? (healing as HealingOptions) : null;
}

/**
 * Records an uploaded file and queues its first import, in one batch so a geometry never
 * exists without its import job. The STEP file must already be stored under geometryKey. When the
 * server already holds a file with the same SHA-256, in a geometry outside the trash of any space,
 * the new geometry names that file instead (`stepKey`, M20.3e, SPEC 17.6) and the caller removes
 * the copy it stored; the geometry it names is read in the same statement, so the file cannot be
 * removed in between (db/storedFiles.ts).
 */
export async function createGeometry(
  db: D1Database,
  userId: string,
  geometry: { id: string; projectId: string; name: string; sizeBytes: number; sha256: string },
  healing: HealingOptions | null = null,
): Promise<{ geometry: Geometry; job: Job }> {
  const job = newJob(db, userId, "import", geometry.id, importParams(null, healing));
  await db.batch([
    job.statement,
    db
      .prepare(
        `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, sha256, import_job_id, step_key)
         VALUES (?2, ?3, ?4, ?5, ?6, ?7, ?1, ?8, ${HELD_STEP_SQL})`,
      )
      .bind(
        geometry.sha256,
        geometry.id,
        userId,
        scope(userId, "write"),
        geometry.projectId,
        geometry.name,
        geometry.sizeBytes,
        job.id,
      ),
  ]);
  const [created, queued] = await Promise.all([
    getGeometry(db, userId, geometry.id),
    getJob(db, userId, job.id),
  ]);
  if (created === null || queued === null) throw new Error("Inserting the geometry returned no row.");
  return { geometry: created, job: queued };
}

/**
 * The SHA-256 of the STEP file a simulation of the user's is built on, for the job checks of the
 * extension seam (M18.2, SPEC 18.4); null when the simulation is not theirs or its file was
 * uploaded before hashes were taken.
 */
export async function simulationGeometrySha256(db: D1Database, userId: string, simulationId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT g.sha256 FROM simulations s JOIN geometries g ON g.id = s.geometry_id AND g.space_id = s.space_id
        WHERE s.id = ? AND s.space_id = ?`,
    )
    .bind(simulationId, scope(userId, "read"))
    .first<{ sha256: string | null }>();
  return row?.sha256 ?? null;
}

export async function getGeometry(
  db: D1Database,
  userId: string,
  geometryId: string,
): Promise<Geometry | null> {
  const row = await db
    .prepare(`${SELECT} WHERE id = ? AND space_id = ?`)
    .bind(geometryId, scope(userId, "read"))
    .first<GeometryRow>();
  return row === null ? null : toGeometry(row);
}

/** The user's most recent geometries, newest first, optionally only those of one project. */
export async function listGeometries(
  db: D1Database,
  userId: string,
  options: { projectId?: string; limit?: number } = {},
): Promise<Geometry[]> {
  const { results } = await db
    .prepare(
      `${SELECT} WHERE space_id = ?1 AND (?2 IS NULL OR project_id = ?2)
        ORDER BY created_at DESC, id DESC LIMIT ?3`,
    )
    .bind(scope(userId, "read"), options.projectId ?? null, options.limit ?? 20)
    .all<GeometryRow>();
  return results.map(toGeometry);
}

export type UnitChange =
  | { kind: "confirmed"; geometry: Geometry }
  | { kind: "reimporting"; geometry: Geometry; job: Job }
  | { kind: "notAllowed"; geometry: Geometry }
  | { kind: "locked"; geometry: Geometry };

/** Statuses in which the user may set the unit: the file has been read and is not busy. */
export const UNIT_SETTABLE: readonly GeometryStatus[] = ["needs_unit", "unconfirmed", "ready"];

/**
 * Whether setting this unit imports the file again: the current topology was not made at it.
 * Only meaningful when the unit may be set (UNIT_SETTABLE, not locked).
 */
export function unitNeedsImport(geometry: Geometry, unit: string): boolean {
  const current =
    geometry.status === "ready"
      ? geometry.confirmedUnit
      : geometry.scaling === 1
        ? geometry.detectedUnit
        : null;
  return current !== unit;
}

/**
 * Sets the unit the user says the file is in. If the current topology was already made at
 * that unit, the geometry becomes ready. Otherwise the file is imported again with the
 * unit applied by OpenCASCADE at import (ADR-023), never by scaling the old result.
 * Once a simulation uses the geometry its face tags and sizes are fixed, so only the unit
 * already confirmed may be confirmed again (ADR-026); so too once a recipe has prepared it, since
 * its preparations were made at that unit (ADR-224).
 */
export async function confirmUnit(
  db: D1Database,
  userId: string,
  geometry: Geometry,
  unit: string,
): Promise<UnitChange> {
  if (!UNIT_SETTABLE.includes(geometry.status)) return { kind: "notAllowed", geometry };
  if (geometry.unitLocked) {
    return geometry.confirmedUnit === unit
      ? { kind: "confirmed", geometry }
      : { kind: "locked", geometry };
  }
  if (!unitNeedsImport(geometry, unit)) {
    await db
      .prepare(
        `UPDATE geometries SET status = 'ready', confirmed_unit = ?, updated_at = ${NOW}
          WHERE id = ? AND space_id = ? AND NOT ${USED}`,
      )
      .bind(unit, geometry.id, scope(userId, "write"))
      .run();
  } else {
    // If a simulation is created between the check above and this batch, the guarded update
    // changes nothing and the queued job's answer is ignored, since it is not import_job_id.
    // A re-import takes the healing options of the import it replaces (M20.2b). Its result is
    // written to the geometry's own folder: a copy names another's only once that can no longer
    // change (db/duplicate.ts), so this clears what an unused geometry never holds (M20.3e).
    const replaced = geometry.importJobId === null ? null : await getJob(db, userId, geometry.importJobId);
    const job = newJob(db, userId, "import", geometry.id, importParams(unit, healingOf(replaced?.params ?? null)));
    await db.batch([
      job.statement,
      db
        .prepare(
          `UPDATE geometries
              SET status = 'importing', confirmed_unit = ?, import_job_id = ?, problem = NULL,
                  files_at = NULL, updated_at = ${NOW}
            WHERE id = ? AND space_id = ? AND NOT ${USED}`,
        )
        .bind(unit, job.id, geometry.id, scope(userId, "write")),
    ]);
    const [updated, queued] = await Promise.all([
      getGeometry(db, userId, geometry.id),
      getJob(db, userId, job.id),
    ]);
    if (updated === null || queued === null) throw new Error("The geometry disappeared.");
    return { kind: "reimporting", geometry: updated, job: queued };
  }
  const updated = await getGeometry(db, userId, geometry.id);
  if (updated === null) throw new Error("The geometry disappeared.");
  return { kind: "confirmed", geometry: updated };
}

/** What the owner is told about a file whose import they cancelled. */
export const IMPORT_CANCELLED = "You cancelled the import, so the file was not imported. Upload it again to use it.";

/**
 * The statements that write a cancelled import job to its geometry (M24.36, ADR-404); nothing
 * while the job has not ended as cancelled, or is not the geometry's latest.
 *
 * An import at another unit replaces an import that had succeeded. Where that one's files are
 * still as it stored them (`earlierKept`, jobs/files.ts), the geometry goes back to it: its unit
 * is asked for again, or, where that import was itself made at a unit its owner chose, it is
 * ready at that unit. So cancelling a change of unit never costs the uploaded file. A copy names
 * no import job; its files were made at the file's own unit while its scaling is 1, and only then
 * does it go back to them. Every other cancelled import leaves the geometry not imported, as a
 * failed one does.
 */
function cancelledImportStatements(
  db: D1Database,
  job: { id: string; targetId: string; spaceId: string },
  earlierKept: boolean,
): D1PreparedStatement[] {
  const own = `WHERE id = ?1 AND space_id = ?2 AND import_job_id = ?3 AND status = 'importing'
                 AND EXISTS (SELECT 1 FROM jobs WHERE jobs.id = ?3 AND jobs.status = 'cancelled')`;
  const earlier = (column: string) =>
    `(SELECT ${column} FROM jobs earlier
       WHERE earlier.target_id = geometries.id AND earlier.space_id = geometries.space_id
         AND earlier.type = 'import' AND earlier.status = 'succeeded'
       ORDER BY earlier.created_at DESC, earlier.id DESC LIMIT 1)`;
  const unit = earlier("json_extract(earlier.params, '$.confirmedUnit')");
  // Two changes of unit sent at one instant queue two imports, of which only the later is the
  // geometry's: while the other can still write its files, no earlier import's are sure to stay.
  const alone = `NOT EXISTS (SELECT 1 FROM jobs other
       WHERE other.target_id = geometries.id AND other.space_id = geometries.space_id
         AND other.type = 'import' AND other.status IN ('queued', 'claimed', 'running'))`;
  const back = db
    .prepare(
      `UPDATE geometries
          SET status = CASE WHEN ${unit} IS NOT NULL THEN 'ready' WHEN detected_unit IS NULL THEN 'needs_unit' ELSE 'unconfirmed' END,
              confirmed_unit = ${unit}, import_job_id = ${earlier("earlier.id")}, updated_at = ${NOW}
        ${own}
          AND (scaling = 1 OR (scaling IS NOT NULL AND ${earlier("earlier.id")} IS NOT NULL))
          AND ${alone}`,
    )
    .bind(job.targetId, job.spaceId, job.id);
  return [
    ...(earlierKept ? [back] : []),
    db
      .prepare(`UPDATE geometries SET status = 'failed', problem = ?4, updated_at = ${NOW} ${own}`)
      .bind(job.targetId, job.spaceId, job.id, IMPORT_CANCELLED),
  ];
}

/**
 * Cancels the import the user's geometry waits for (M24.36, ADR-404), in one batch as a run is
 * (`cancelRun`, db/runs.ts): one whose job is still queued ends at once; one a worker has is
 * asked to stop. An import counts no solver time either way. Returns which happened, or
 * "finished" when the import had already ended.
 */
export async function cancelImport(db: D1Database, userId: string, geometry: Geometry, earlierKept: boolean): Promise<CancelOutcome> {
  if (geometry.importJobId === null) return "finished";
  const space = scope(userId, "write");
  const { ended, asked } = cancelJobStatements(db, userId, {
    sql: "(SELECT import_job_id FROM geometries WHERE id = ? AND space_id = ? AND import_job_id = ?)",
    binds: [geometry.id, space, geometry.importJobId],
  });
  const written = cancelledImportStatements(db, { id: geometry.importJobId, targetId: geometry.id, spaceId: space }, earlierKept);
  const results = await db.batch([ended, ...written, asked]);
  const outcome = cancelOutcome(results[0], results[results.length - 1]);
  // Only once the import has ended: while a worker has it, its first preparation is not known to be stale.
  if (outcome === "ended") await db.batch(firstPreparationStatements(db, geometry.id, space));
  return outcome;
}

export type ImportOutcome =
  | { status: "succeeded"; result: ImportResult }
  | { status: "failed"; problem: string }
  /** Its owner cancelled it (M24.36); `earlierKept` as `cancelledImportStatements` reads it. */
  | { status: "cancelled"; earlierKept: boolean };

/**
 * Applies a finished import job to its geometry. Only the geometry's latest import job may
 * change it, so a late answer from an older job is ignored. A first import leaves the unit
 * for the user to confirm; a re-import at a confirmed unit makes the geometry ready.
 */
export async function recordImportOutcome(
  db: D1Database,
  job: Job,
  outcome: ImportOutcome,
): Promise<void> {
  if (job.targetId === null) return;
  if (outcome.status === "cancelled") {
    await db.batch([
      ...cancelledImportStatements(db, { id: job.id, targetId: job.targetId, spaceId: job.spaceId }, outcome.earlierKept),
      ...firstPreparationStatements(db, job.targetId, job.spaceId),
    ]);
    return;
  }
  const own = "WHERE id = ? AND space_id = ? AND import_job_id = ?";
  // The geometry's first preparation follows its latest import, in the same batch (SPEC 3.8
  // rule 1, ADR-211): one made by an earlier import goes, and a succeeded import makes one.
  const preparation = firstPreparationStatements(db, job.targetId, job.spaceId);
  if (outcome.status === "failed") {
    await db.batch([
      db
        .prepare(`UPDATE geometries SET status = 'failed', problem = ?, updated_at = ${NOW} ${own}`)
        .bind(outcome.problem, job.targetId, job.spaceId, job.id),
      ...preparation,
    ]);
    return;
  }
  const { result } = outcome;
  const confirmed = typeof job.params?.confirmedUnit === "string";
  const status: GeometryStatus = confirmed
    ? "ready"
    : result.unit.detectedUnit === null
      ? "needs_unit"
      : "unconfirmed";
  await db.batch([
    db
      .prepare(
        `UPDATE geometries
            SET status = ?, problem = NULL, declared_unit = ?, detected_unit = ?, unit_problem = ?,
                reading_factor = ?, scaling = ?, body_count = ?, face_count = ?, size = ?, bbox = ?,
                updated_at = ${NOW}
          ${own}`,
      )
      .bind(
      status,
      result.unit.declared,
      result.unit.detectedUnit,
      result.unit.problem,
      result.unit.readingFactor,
      result.scaling,
      result.bodies,
      result.faces,
      result.size,
      JSON.stringify(result.bbox),
        job.targetId,
        job.spaceId,
        job.id,
      ),
    ...preparation,
  ]);
}
