// SPDX-License-Identifier: AGPL-3.0-or-later
// Meshes (docs/ARCHITECTURE.md section 4, ADR-028). Functions used on behalf of a user take the
// user id and scope their statements to the space the policy gives (db/policy.ts, M19.4b).
// recordMeshOutcome is called for a job the worker holds, and touches only that job's own mesh,
// in the job's space. A mesh is made from one preparation of its geometry and is reused, not made
// again, when a ready or still-meshing mesh of the space was made from the same preparation and has
// the same settings hash (M2.10, ADR-047; M20.4b, ADR-223).

import {
  type ElementOrder,
  type JobStatus,
  type LocalSizeParams,
  type MeshQuality,
  type MeshResult,
  type MeshSizingSet,
  type MeshStatus,
  meshSettingsText,
  type Quantity,
} from "@clearfea/spec";
import { cancelJobStatements, cancelOutcome, type CancelOutcome, getJob, type Job, newJob } from "./jobs";
import { NO_SPACE, scope } from "./policy";

export interface Mesh {
  id: string;
  /** The user who made it. */
  ownerId: string;
  /** The space it belongs to, which its files are stored under (SPEC 14.2). */
  spaceId: string;
  geometryId: string;
  /**
   * The preparation it was made from (M20.4b): null for a mesh made by code from before migration
   * 0051 on a geometry without a first preparation, or whose preparation was removed.
   */
  preparationId: string | null;
  /** As entered; null when fineness gave the maximum (M20.4c). */
  size: Quantity | null;
  order: ElementOrder;
  local: LocalSizeParams[];
  /** The parts of the sizing set the mesh was made with (M20.4c); empty for a mesh made without them. */
  set: MeshSizingSet;
  status: MeshStatus;
  problem: string | null;
  nodeCount: number | null;
  elementCount: number | null;
  quality: MeshQuality | null;
  /** Edges whose segments mesh.bin keeps (ADR-105); null for a mesh made before edge supports. */
  edgeCount: number | null;
  jobId: string | null;
  /** The folder of its files when those are another mesh's (a copy's, M20.3e); null for its own. Never shown. */
  filesAt: string | null;
  createdAt: string;
}

interface MeshRow {
  id: string;
  owner_id: string;
  space_id: string | null;
  geometry_id: string;
  preparation_id: string | null;
  size: string;
  element_order: ElementOrder;
  local_sizes: string;
  /** JSON MeshSizingSet, or null (migration 0054). */
  sizing_set: string | null;
  status: MeshStatus;
  problem: string | null;
  node_count: number | null;
  element_count: number | null;
  quality: string | null;
  edge_count: number | null;
  job_id: string | null;
  files_at?: string | null;
  created_at: string;
  /** Its mesh job's status (`MESH`); null for a mesh whose job is not kept. */
  job_status: JobStatus | null;
}

/**
 * A mesh's columns, with the status of the job that makes it, for a mesh of the space the
 * statement compares.
 */
const MESH = "meshes.*, (SELECT mesh_job.status FROM jobs mesh_job WHERE mesh_job.id = meshes.job_id) AS job_status";

/**
 * True for a mesh that is ready or on its way: one its owner has cancelled and whose worker has not
 * stopped yet is neither (M24.36, ADR-404), so it is never given to a simulation that asks for one.
 */
const USABLE = `(meshes.status = 'ready' OR (meshes.status = 'meshing'
  AND NOT EXISTS (SELECT 1 FROM jobs stopping WHERE stopping.id = meshes.job_id AND stopping.stop_requested IS NOT NULL)))`;

function toMesh(row: MeshRow): Mesh {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id ?? NO_SPACE,
    geometryId: row.geometry_id,
    preparationId: row.preparation_id,
    size: JSON.parse(row.size),
    order: row.element_order,
    local: JSON.parse(row.local_sizes),
    set: row.sizing_set === null ? {} : JSON.parse(row.sizing_set),
    // The table keeps 'failed' for a mesh that was not made; its job says whether its owner
    // cancelled it (M24.36, ADR-404), as a run's does (ADR-085).
    status: row.status === "failed" && row.job_status === "cancelled" ? "cancelled" : row.status,
    problem: row.problem,
    nodeCount: row.node_count,
    elementCount: row.element_count,
    quality: row.quality === null ? null : JSON.parse(row.quality),
    edgeCount: row.edge_count,
    jobId: row.job_id,
    filesAt: row.files_at ?? null,
    createdAt: row.created_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** The files of a mesh in R2; quality.bin, each element's quality (M20.9c, ADR-245), only for a
 * mesh made since. */
export type MeshFile = "mesh.bin" | "display.bin" | "quality.bin";

/**
 * Where a mesh job stores a mesh's file: under the mesh's space (ADR-174 item 6). A mesh's files
 * are read where storedFiles.ts's `meshFileKey` says: a copy names its original's (M20.3e).
 */
export function meshKey(spaceId: string, meshId: string, file: MeshFile): string {
  return `owners/${spaceId}/meshes/${meshId}/${file}`;
}

/** What a mesh is made from: the geometry at its scaling, and the mesh settings. */
export interface MeshRequest extends MeshSizingSet {
  geometryId: string;
  scaling: number;
  /** Null with the sizing set only, for the maximum fineness gives (M20.4c). */
  size: Quantity | null;
  order: ElementOrder;
  local: LocalSizeParams[];
}

/**
 * The parts of the sizing set a request uses (M20.4c), and of its method set (M20.8a), as stored
 * and sent: none is written when none is used. The method set is kept in the same column.
 */
export function sizingSetOf(request: MeshSizingSet): MeshSizingSet {
  const { sizing, divisions, regions, gaps, method, bodyMethods, throughThickness, blocks, repair } = request;
  return {
    ...(sizing === undefined ? {} : { sizing }),
    ...(divisions === undefined ? {} : { divisions }),
    ...(regions === undefined ? {} : { regions }),
    ...(gaps === undefined ? {} : { gaps }),
    ...(method === undefined ? {} : { method }),
    ...(bodyMethods === undefined ? {} : { bodyMethods }),
    ...(throughThickness === undefined ? {} : { throughThickness }),
    ...(blocks === undefined ? {} : { blocks }),
    ...(repair === undefined ? {} : { repair }),
  };
}

/** The sizing_set column of a mesh made with this set: null when it uses none of it. */
export function sizingSetColumn(set: MeshSizingSet): string | null {
  const used = sizingSetOf(set);
  return Object.keys(used).length === 0 ? null : JSON.stringify(used);
}

/**
 * The preparation of the geometry a mesh is made from (M20.4b, ADR-223): the simulation's, or
 * null for a simulation that code from before migration 0050 made, until the scheduled tick gives
 * it one, whose mesh is reused by nothing.
 */
export interface MeshMaking extends MeshRequest {
  preparationId: string | null;
  /**
   * The folder of a preparation a recipe made (M20.3c, ADR-224), whose model.brep and
   * topology.json the mesh job reads; null for a first preparation, read from its geometry's files.
   */
  preparationFolder: string | null;
}

/** The settings hash of a mesh request: SHA-256 of meshSettingsText, in hex. */
export async function meshSettingsHash(request: MeshRequest): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(meshSettingsText(request)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The user's newest mesh made from this preparation with this settings hash that is ready or still
 * being made, or null. A failed or cancelled mesh is never reused, so asking again retries it; a
 * mesh of another preparation, or of none, is never reused either (M20.4b, ADR-223).
 */
export async function findReusableMesh(
  db: D1Database,
  userId: string,
  preparationId: string | null,
  hash: string,
): Promise<Mesh | null> {
  if (preparationId === null) return null;
  const row = await db
    .prepare(
      `SELECT ${MESH} FROM meshes WHERE space_id = ? AND preparation_id = ? AND settings_hash = ? AND ${USABLE}
        ORDER BY status = 'ready' DESC, created_at DESC, id DESC LIMIT 1`,
    )
    .bind(scope(userId, "read"), preparationId, hash)
    .first<MeshRow>();
  return row === null ? null : toMesh(row);
}

/**
 * Points the simulation's named mesh `key` at a mesh (M15.2): the latest made or reused for it,
 * which the statement before it in the same batch has just written on the simulation.
 */
function pointNamedMesh(db: D1Database, userId: string, simulationId: string, key: string, meshId: string): D1PreparedStatement {
  const space = scope(userId, "write");
  return db
    .prepare(
      `INSERT INTO simulation_meshes (simulation_id, owner_id, space_id, mesh_key, mesh_id)
       SELECT id, owner_id, ?, ?, ? FROM simulations WHERE id = ? AND space_id = ? AND mesh_id = ?
       ON CONFLICT (simulation_id, mesh_key) DO UPDATE SET mesh_id = excluded.mesh_id, updated_at = ${NOW}
        WHERE simulation_meshes.space_id = excluded.space_id`,
    )
    .bind(space, key, meshId, simulationId, space, meshId);
}

/**
 * Makes an existing mesh of the user the mesh of the simulation's named mesh `key` (M15.2),
 * without a new job or any solver time. The mesh must be made from the simulation's preparation,
 * so on its geometry (M20.4b), and not failed or cancelled; returns false when it is not, or when it
 * was deleted meanwhile (M22.18): the simulation and the named mesh are pointed at it in one batch.
 */
export async function linkMesh(
  db: D1Database,
  userId: string,
  simulationId: string,
  meshId: string,
  key: string,
): Promise<boolean> {
  const space = scope(userId, "write");
  const ready = `(geometry_id, preparation_id) = (SELECT geometry_id, preparation_id FROM meshes
                                                    WHERE id = ? AND space_id = ? AND ${USABLE})`;
  const [linked] = await db.batch([
    db
      .prepare(
        `UPDATE simulations SET mesh_id = ?, updated_at = ${NOW}
          WHERE id = ? AND space_id = ? AND preparation_id IS NOT NULL AND ${ready}`,
      )
      .bind(meshId, simulationId, space, meshId, space),
    pointNamedMesh(db, userId, simulationId, key, meshId),
  ]);
  return linked?.meta.changes === 1;
}

/**
 * Records a mesh with its preparation and settings hash, queues its mesh job and makes it the mesh
 * of the simulation's named mesh `key` (M15.2), in one batch so a mesh never exists without its
 * job. The caller has checked that the simulation is the user's and is on this geometry and
 * preparation; the batch fails if the simulation was moved to another preparation meanwhile.
 */
export async function createMesh(
  db: D1Database,
  userId: string,
  request: MeshMaking & { simulationId: string; hash: string; key: string },
): Promise<{ mesh: Mesh; job: Job }> {
  const id = crypto.randomUUID();
  const space = scope(userId, "write");
  const job = newJob(db, userId, "mesh", id, {
    geometryId: request.geometryId,
    scaling: request.scaling,
    size: request.size,
    order: request.order,
    local: request.local,
    ...(request.preparationId === null ? {} : { preparationId: request.preparationId }),
    ...(request.preparationFolder === null ? {} : { preparationFolder: request.preparationFolder }),
    // Only the parts used, so a mesh without the sizing set is asked for as before M20.4c.
    ...sizingSetOf(request),
  });
  const [, , linked] = await db.batch([
    job.statement,
    db
      .prepare(
        `INSERT INTO meshes (id, owner_id, space_id, geometry_id, preparation_id, size, element_order, local_sizes, sizing_set, settings_hash, job_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        userId,
        space,
        request.geometryId,
        request.preparationId,
        JSON.stringify(request.size),
        request.order,
        JSON.stringify(request.local),
        sizingSetColumn(request),
        request.hash,
        job.id,
      ),
    db
      .prepare(
        `UPDATE simulations SET mesh_id = ?, updated_at = ${NOW}
          WHERE id = ? AND space_id = ? AND geometry_id = ? AND preparation_id IS ?`,
      )
      .bind(id, request.simulationId, space, request.geometryId, request.preparationId),
    pointNamedMesh(db, userId, request.simulationId, request.key, id),
  ]);
  if (linked?.meta.changes !== 1) throw new Error("The simulation of a new mesh disappeared.");
  const [mesh, queued] = await Promise.all([getMesh(db, userId, id), getJob(db, userId, job.id)]);
  if (mesh === null || queued === null) throw new Error("Inserting the mesh returned no row.");
  return { mesh, job: queued };
}

export async function getMesh(db: D1Database, userId: string, meshId: string): Promise<Mesh | null> {
  const row = await db
    .prepare(`SELECT ${MESH} FROM meshes WHERE id = ? AND space_id = ?`)
    .bind(meshId, scope(userId, "read"))
    .first<MeshRow>();
  return row === null ? null : toMesh(row);
}

/**
 * The latest mesh made or reused for the simulation's named mesh `key` (M15.2), or null when it
 * has none or the simulation is not the user's.
 */
export async function simulationMesh(
  db: D1Database,
  userId: string,
  simulationId: string,
  key: string,
): Promise<Mesh | null> {
  const space = scope(userId, "read");
  const row = await db
    .prepare(
      `SELECT ${MESH} FROM meshes JOIN simulation_meshes sm ON sm.mesh_id = meshes.id
        WHERE sm.simulation_id = ? AND sm.mesh_key = ? AND sm.space_id = ? AND meshes.space_id = ?`,
    )
    .bind(simulationId, key, space, space)
    .first<MeshRow>();
  return row === null ? null : toMesh(row);
}

/** The latest mesh of each named mesh of the simulation that has one, by the named mesh's id (M15.2). */
export async function simulationMeshes(db: D1Database, userId: string, simulationId: string): Promise<Map<string, Mesh>> {
  const space = scope(userId, "read");
  const { results } = await db
    .prepare(
      `SELECT sm.mesh_key AS mesh_key, ${MESH} FROM meshes JOIN simulation_meshes sm ON sm.mesh_id = meshes.id
        WHERE sm.simulation_id = ? AND sm.space_id = ? AND meshes.space_id = ?`,
    )
    .bind(simulationId, space, space)
    .all<MeshRow & { mesh_key: string }>();
  return new Map(results.map((row) => [row.mesh_key, toMesh(row)]));
}

/** What the owner is told about a mesh cancelled before a worker took it. */
const CANCELLED_QUEUED = "You cancelled the mesh before it was started, so no solver time was counted. Generate it again when you need it.";
/** The same of one whose worker is reporting it at this instant: its job has ended with the time it used. */
const CANCELLED_COUNTED = "You cancelled the mesh. The time it used counts as solver time used. Generate it again when you need it.";

/**
 * Cancels the user's mesh while it is being made (M24.36, ADR-404), in one batch as a run is
 * (`cancelRun`, db/runs.ts): one whose job is still queued ends at once, counting nothing; one a
 * worker has is asked to stop, and the time it used counts when the worker reports it. A mesh
 * several simulations wait for (M2.10) ends for all of them. Returns which happened, or
 * "finished" when the mesh had already ended (or is not the user's).
 */
export async function cancelMesh(db: D1Database, userId: string, meshId: string): Promise<CancelOutcome> {
  const space = scope(userId, "write");
  const { ended, asked } = cancelJobStatements(db, userId, {
    sql: "(SELECT job_id FROM meshes WHERE id = ? AND space_id = ?)",
    binds: [meshId, space],
  });
  const [first, , last] = await db.batch([
    ended,
    db
      .prepare(
        `UPDATE meshes
            SET status = 'failed', updated_at = ${NOW},
                problem = CASE WHEN (SELECT jobs.billed_seconds FROM jobs WHERE jobs.id = meshes.job_id) > 0 THEN ? ELSE ? END
          WHERE id = ? AND space_id = ? AND status = 'meshing'
            AND EXISTS (SELECT 1 FROM jobs WHERE jobs.id = meshes.job_id AND jobs.status = 'cancelled')`,
      )
      .bind(CANCELLED_COUNTED, CANCELLED_QUEUED, meshId, space),
    asked,
  ]);
  return cancelOutcome(first, last);
}

export type MeshOutcome =
  | { status: "succeeded"; result: MeshResult }
  | { status: "failed"; problem: string };

/** Applies a finished mesh job to its mesh. Only the mesh's own job may change it. */
export async function recordMeshOutcome(db: D1Database, job: Job, outcome: MeshOutcome): Promise<void> {
  if (job.targetId === null) return;
  const own = "WHERE id = ? AND space_id = ? AND job_id = ? AND status = 'meshing'";
  if (outcome.status === "failed") {
    await db
      .prepare(`UPDATE meshes SET status = 'failed', problem = ?, updated_at = ${NOW} ${own}`)
      .bind(outcome.problem, job.targetId, job.spaceId, job.id)
      .run();
    return;
  }
  await db
    .prepare(
      `UPDATE meshes
          SET status = 'ready', problem = NULL, node_count = ?, element_count = ?, quality = ?,
              edge_count = ?, updated_at = ${NOW}
        ${own}`,
    )
    .bind(
      outcome.result.nodes,
      outcome.result.elements,
      JSON.stringify(outcome.result.quality),
      outcome.result.edges ?? null,
      job.targetId,
      job.spaceId,
      job.id,
    )
    .run();
}
