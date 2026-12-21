// SPDX-License-Identifier: AGPL-3.0-or-later
// Projects and the folders that hold them (docs/ARCHITECTURE.md section 4, ADR-038, ADR-114).
// A project holds the default unit system, its geometries and their simulations. Every
// function takes the acting user's id and scopes its statements to the space the policy gives
// (db/policy.ts, M19.4b); migration 0029's triggers also refuse a folder, project, geometry or
// simulation placed in another user's folder or project, and migration 0043's one placed in
// another space's.

import type {
  JobStatus,
  ProjectActivity,
  ProjectPageGeometry,
  ProjectPageReport,
  ProjectPageResponse,
  ProjectPageRun,
  ProjectPageShareLink,
  ProjectPageSimulation,
  RunCopiedFrom,
  RunStatus,
} from "@clearfea/spec";
import { type JobRow, toJob } from "./jobs";
import { scope } from "./policy";
import { reportView } from "./reports";
import { runStatusOf } from "./runs";

export interface Project {
  id: string;
  /** The space it belongs to, which its thumbnail is stored under (SPEC 14.2). */
  spaceId: string;
  name: string;
  /** What the project is for, from the new-project dialog (ADR-188); null for none. */
  description: string | null;
  /** Unit system id from packages/spec/units.json, or null for the table's default. */
  unitSystem: string | null;
  /** Null for a project at the top of the home. */
  folderId: string | null;
  /** Set while the project is in the trash. */
  deletedAt: string | null;
  lastOpenedAt: string | null;
  /** When the viewer last stored the thumbnail; null for none. */
  thumbnailAt: string | null;
  /**
   * The key of its thumbnail (M20.3e, db/storedFiles.ts): a new one each time the viewer stores
   * one, or its original's for a copy; null for thumbnail.png in its own folder. Never shown.
   */
  thumbnailKey: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ProjectRow {
  id: string;
  space_id: string;
  name: string;
  description: string | null;
  default_unit_system: string | null;
  folder_id: string | null;
  deleted_at: string | null;
  last_opened_at: string | null;
  thumbnail_at: string | null;
  thumbnail_key: string | null;
  created_at: string;
  updated_at: string;
}

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    spaceId: row.space_id,
    name: row.name,
    description: row.description,
    unitSystem: row.default_unit_system,
    folderId: row.folder_id,
    deletedAt: row.deleted_at,
    lastOpenedAt: row.last_opened_at,
    thumbnailAt: row.thumbnail_at,
    thumbnailKey: row.thumbnail_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface Folder {
  id: string;
  name: string;
  /** Null for a folder at the top of the home. */
  parentId: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

function toFolder(row: FolderRow): Folder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const PROJECT_COLUMNS =
  "id, space_id, name, description, default_unit_system, folder_id, deleted_at, last_opened_at, thumbnail_at, thumbnail_key, created_at, updated_at";
const FOLDER_COLUMNS = "id, name, parent_id, deleted_at, created_at, updated_at";

/** The name of the project made for a user who has none. */
export const FIRST_PROJECT_NAME = "My first project";

/**
 * The oldest project outside the trash of the space the user acts in, created if it has none. The insert runs only
 * when no such project exists, in the same statement, so two first requests cannot make two
 * projects. Until the home page lets the user pick one (M14.3), new geometries go here.
 *
 * Nothing is made for an account set to be deleted, or whose deletion has begun (M24.14, ADR-302):
 * it is held to reading, and the sweep would only remove what a read made. The insert reads the
 * user's row in the same statement, so a read that passed the sign-in gate as the deletion was asked
 * for, or as the sweep began it, makes nothing either. Null then, when the space has no project
 * outside the trash; never for any other account.
 */
export async function userProject(db: D1Database, userId: string): Promise<Project | null> {
  const space = scope(userId, "write");
  await db
    .prepare(
      `INSERT INTO projects (id, owner_id, space_id, name)
       SELECT ?1, ?2, ?3, ?4
        WHERE NOT EXISTS (SELECT 1 FROM projects WHERE space_id = ?3 AND deleted_at IS NULL)
          AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND deletion_requested_at IS NULL AND deleted_at IS NULL)`,
    )
    .bind(crypto.randomUUID(), userId, space, FIRST_PROJECT_NAME)
    .run();
  const row = await db
    .prepare(
      `SELECT ${PROJECT_COLUMNS} FROM projects
        WHERE space_id = ? AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1`,
    )
    .bind(scope(userId, "read"))
    .first<ProjectRow>();
  return row === null ? null : toProject(row);
}

/** One of the user's projects, in the trash or not; null if they own no project of that id. */
export async function getProject(db: D1Database, userId: string, projectId: string): Promise<Project | null> {
  const row = await db
    .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = ? AND space_id = ?`)
    .bind(projectId, scope(userId, "read"))
    .first<ProjectRow>();
  return row === null ? null : toProject(row);
}

export type TrashScope = "project" | "geometry" | "simulation" | "run";

const TRASH_QUERIES: Record<TrashScope, string> = {
  project: "SELECT 1 FROM projects p WHERE p.id = ?1 AND p.space_id = ?2 AND p.deleted_at IS NOT NULL",
  geometry: `SELECT 1 FROM geometries g JOIN projects p ON p.id = g.project_id
              WHERE g.id = ?1 AND g.space_id = ?2 AND p.deleted_at IS NOT NULL`,
  simulation: `SELECT 1 FROM simulations s JOIN projects p ON p.id = s.project_id
                WHERE s.id = ?1 AND s.space_id = ?2 AND p.deleted_at IS NOT NULL`,
  run: `SELECT 1 FROM runs r JOIN simulations s ON s.id = r.simulation_id JOIN projects p ON p.id = s.project_id
         WHERE r.id = ?1 AND r.space_id = ?2 AND p.deleted_at IS NOT NULL`,
};

/** Whether the user's project, geometry, simulation or run of that id is in a project in the trash (ADR-133). */
export async function inTrash(db: D1Database, userId: string, kind: TrashScope, id: string): Promise<boolean> {
  return (await db.prepare(TRASH_QUERIES[kind]).bind(id, scope(userId, "read")).first()) !== null;
}

/** The user's projects outside the trash, oldest first. */
export async function listProjects(db: D1Database, userId: string): Promise<Project[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PROJECT_COLUMNS} FROM projects
        WHERE space_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
    )
    .bind(scope(userId, "read"))
    .all<ProjectRow>();
  return results.map(toProject);
}

/**
 * Makes a project, at the top of the home or in one of the user's folders outside the trash,
 * with the description and unit system the new-project dialog gave (M19.5a, ADR-188), if any.
 * Returns null when the folder is not such a folder. The caller checks the unit system against
 * units.json.
 */
export async function createProject(
  db: D1Database,
  userId: string,
  project: { id: string; name: string; folderId: string | null; description?: string | null; unitSystem?: string | null },
): Promise<Project | null> {
  const space = scope(userId, "write");
  const result = await db
    .prepare(
      // Without a unit system of its own, a new project starts in the one of the user's profile
      // (M15.4), if they chose one.
      `INSERT INTO projects (id, owner_id, space_id, name, description, folder_id, default_unit_system)
       SELECT ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT default_unit_system FROM users WHERE id = ?)) WHERE ? IS NULL
          OR EXISTS (SELECT 1 FROM folders WHERE id = ? AND space_id = ? AND deleted_at IS NULL)`,
    )
    .bind(
      project.id,
      userId,
      space,
      project.name,
      project.description ?? null,
      project.folderId,
      project.unitSystem ?? null,
      userId,
      project.folderId,
      project.folderId,
      space,
    )
    .run();
  if (result.meta.changes !== 1) return null;
  return getProject(db, userId, project.id);
}

/** Records that the user opened the project, for Recent. False if they own no such project. */
export async function markProjectOpened(db: D1Database, userId: string, projectId: string): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE projects SET last_opened_at = ${NOW} WHERE id = ? AND space_id = ?`)
    .bind(projectId, scope(userId, "write"))
    .run();
  return result.meta.changes === 1;
}

/**
 * Records that the viewer stored the project's thumbnail now, under `key` (M14.3; a new key each
 * time since M20.3e, so a copy that names the one before keeps it). Refused for a project in the
 * trash, which changes nothing until it is restored. Gives the project as it was before and after.
 */
export async function markProjectThumbnail(
  db: D1Database,
  userId: string,
  projectId: string,
  key: string,
): Promise<{ before: Project; after: Project } | "notFound" | "inTrash"> {
  const project = await getProject(db, userId, projectId);
  if (project === null) return "notFound";
  if (project.deletedAt !== null) return "inTrash";
  const changed = await db
    .prepare(`UPDATE projects SET thumbnail_at = ${NOW}, thumbnail_key = ? WHERE id = ? AND space_id = ? AND deleted_at IS NULL`)
    .bind(key, projectId, scope(userId, "write"))
    .run();
  const after = await getProject(db, userId, projectId);
  if (after === null) return "notFound";
  return changed.meta.changes === 1 ? { before: project, after } : "inTrash";
}

/**
 * A new R2 key for the project's thumbnail, in its own folder, under the project's space. Each
 * stored thumbnail has its own (M20.3e), so none is written over while a copy names it; one stored
 * before M20.3e is thumbnail.png in the same folder (db/storedFiles.ts, `thumbnailFileKey`).
 */
export function projectThumbnailKey(spaceId: string, projectId: string): string {
  return `${projectFolderKey(spaceId, projectId)}thumbnail-${crypto.randomUUID()}.png`;
}

/**
 * Sets the default unit system of the user's project. The caller checks the id against units.json.
 * Null when the user has no project and none is made (`userProject`).
 */
export async function setProjectUnitSystem(db: D1Database, userId: string, unitSystem: string): Promise<Project | null> {
  const project = await userProject(db, userId);
  if (project === null) return null;
  await db
    .prepare(
      `UPDATE projects SET default_unit_system = ?, updated_at = ${NOW}
        WHERE id = ? AND space_id = ?`,
    )
    .bind(unitSystem, project.id, scope(userId, "write"))
    .run();
  return { ...project, unitSystem };
}

/** One of the user's folders, in the trash or not; null if they own no folder of that id. */
export async function getFolder(db: D1Database, userId: string, folderId: string): Promise<Folder | null> {
  const row = await db
    .prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE id = ? AND space_id = ?`)
    .bind(folderId, scope(userId, "read"))
    .first<FolderRow>();
  return row === null ? null : toFolder(row);
}

/** The user's folders outside the trash, oldest first. */
export async function listFolders(db: D1Database, userId: string): Promise<Folder[]> {
  const { results } = await db
    .prepare(
      `SELECT ${FOLDER_COLUMNS} FROM folders
        WHERE space_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
    )
    .bind(scope(userId, "read"))
    .all<FolderRow>();
  return results.map(toFolder);
}

/**
 * Makes a folder, at the top of the home or inside another of the user's folders outside the
 * trash. Returns null when the parent is not such a folder.
 */
export async function createFolder(
  db: D1Database,
  userId: string,
  folder: { id: string; name: string; parentId: string | null },
): Promise<Folder | null> {
  const space = scope(userId, "write");
  const result = await db
    .prepare(
      `INSERT INTO folders (id, owner_id, space_id, name, parent_id)
       SELECT ?, ?, ?, ?, ? WHERE ? IS NULL
          OR EXISTS (SELECT 1 FROM folders WHERE id = ? AND space_id = ? AND deleted_at IS NULL)`,
    )
    .bind(folder.id, userId, space, folder.name, folder.parentId, folder.parentId, folder.parentId, space)
    .run();
  if (result.meta.changes !== 1) return null;
  return getFolder(db, userId, folder.id);
}

/** Every folder and project of the user, those in the trash included, oldest first. */
export async function listHome(db: D1Database, userId: string): Promise<{ folders: Folder[]; projects: Project[] }> {
  const space = scope(userId, "read");
  const [folders, projects] = await db.batch([
    db.prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE space_id = ? ORDER BY created_at, id`).bind(space),
    db.prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE space_id = ? ORDER BY created_at, id`).bind(space),
  ]);
  return {
    folders: ((folders?.results ?? []) as FolderRow[]).map(toFolder),
    projects: ((projects?.results ?? []) as ProjectRow[]).map(toProject),
  };
}

/** Why a change to a project or folder was not made. */
export type Refusal = "notFound" | "inTrash" | "folderNotFound" | "cycle" | "expired";

/** True when a change was refused, so the result names why. */
export function isRefusal<T extends object, R extends string>(result: T | R): result is R {
  return typeof result === "string";
}

/** SQL true when `folder` is null or a folder outside the trash of the space `space`. */
function liveFolderOrTop(folder: string, space: string): string {
  return `(${folder} IS NULL OR EXISTS (SELECT 1 FROM folders lf WHERE lf.id = ${folder} AND lf.space_id = ${space} AND lf.deleted_at IS NULL))`;
}

/**
 * Renames the user's project, moves it (`folderId` null for the top of the home; undefined
 * leaves it where it is) and sets its unit system, in one statement. The caller checks the unit
 * system against units.json. A project in the trash is not changed.
 */
export async function changeProject(
  db: D1Database,
  userId: string,
  projectId: string,
  change: { name?: string; folderId?: string | null; unitSystem?: string },
): Promise<Project | Refusal> {
  const move = change.folderId !== undefined;
  const result = await db
    .prepare(
      `UPDATE projects
          SET name = COALESCE(?1, name), default_unit_system = COALESCE(?2, default_unit_system),
              folder_id = CASE WHEN ?3 = 1 THEN ?4 ELSE folder_id END, updated_at = ${NOW}
        WHERE id = ?5 AND space_id = ?6 AND deleted_at IS NULL AND (?3 = 0 OR ${liveFolderOrTop("?4", "?6")})`,
    )
    .bind(change.name ?? null, change.unitSystem ?? null, move ? 1 : 0, change.folderId ?? null, projectId, scope(userId, "write"))
    .run();
  const project = await getProject(db, userId, projectId);
  if (result.meta.changes === 1 && project !== null) return project;
  if (project === null) return "notFound";
  return project.deletedAt !== null ? "inTrash" : "folderNotFound";
}

/**
 * Renames the user's folder and moves it (`parentId` null for the top of the home; undefined
 * leaves it where it is), in one statement. The new parent must be a folder outside the trash
 * and neither the folder itself nor one inside it. A folder in the trash is not changed.
 */
export async function changeFolder(
  db: D1Database,
  userId: string,
  folderId: string,
  change: { name?: string; parentId?: string | null },
): Promise<Folder | Refusal> {
  const move = change.parentId !== undefined;
  // The parent and the folders above it: the folder may be none of them.
  const above = `WITH RECURSIVE up(id) AS (
      SELECT ?3 UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id WHERE f.parent_id IS NOT NULL AND f.space_id = ?5
    ) SELECT id FROM up`;
  const result = await db
    .prepare(
      `UPDATE folders
          SET name = COALESCE(?1, name), parent_id = CASE WHEN ?2 = 1 THEN ?3 ELSE parent_id END, updated_at = ${NOW}
        WHERE id = ?4 AND space_id = ?5 AND deleted_at IS NULL
          AND (?2 = 0 OR ?3 IS NULL OR (${liveFolderOrTop("?3", "?5")} AND ?4 NOT IN (${above})))`,
    )
    .bind(change.name ?? null, move ? 1 : 0, change.parentId ?? null, folderId, scope(userId, "write"))
    .run();
  const folder = await getFolder(db, userId, folderId);
  if (result.meta.changes === 1 && folder !== null) return folder;
  if (folder === null) return "notFound";
  if (folder.deletedAt !== null) return "inTrash";
  const parent = change.parentId == null ? null : await getFolder(db, userId, change.parentId);
  return parent === null || parent.deletedAt !== null ? "folderNotFound" : "cycle";
}

/** Puts the user's project in the trash. */
export async function trashProject(db: D1Database, userId: string, projectId: string): Promise<Project | Refusal> {
  await db
    .prepare(
      `UPDATE projects SET deleted_at = ?, updated_at = ${NOW} WHERE id = ? AND space_id = ? AND deleted_at IS NULL`,
    )
    .bind(new Date().toISOString(), projectId, scope(userId, "write"))
    .run();
  return (await getProject(db, userId, projectId)) ?? "notFound";
}

/** SQL for the ids of the folder ?1 of the space ?2 and every folder inside it whose deleted_at matches `trashed`. */
function subtree(trashed: string): string {
  return `WITH RECURSIVE tree(id) AS (
      SELECT id FROM folders WHERE id = ?1 AND space_id = ?2 AND ${trashed}
      UNION SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id WHERE f.space_id = ?2 AND ${trashed.replaceAll("deleted_at", "f.deleted_at")}
    ) SELECT id FROM tree`;
}

/**
 * Puts the user's folder in the trash with everything in it that is not there already, all
 * with the same time, so that restoring the folder brings back exactly what went with it.
 */
export async function trashFolder(db: D1Database, userId: string, folderId: string): Promise<Folder | Refusal> {
  const tree = subtree("deleted_at IS NULL");
  const stamp = new Date().toISOString();
  const space = scope(userId, "write");
  // Projects first: the folders' statement changes the tree the projects' statement reads.
  await db.batch([
    db
      .prepare(
        `UPDATE projects SET deleted_at = ?3, updated_at = ${NOW}
          WHERE space_id = ?2 AND deleted_at IS NULL AND folder_id IN (${tree})`,
      )
      .bind(folderId, space, stamp),
    db
      .prepare(`UPDATE folders SET deleted_at = ?3, updated_at = ${NOW} WHERE space_id = ?2 AND id IN (${tree})`)
      .bind(folderId, space, stamp),
  ]);
  return (await getFolder(db, userId, folderId)) ?? "notFound";
}

/** The trash time before which an item is past the retention period and can no longer be restored. */
export function trashCutoff(now: Date, retentionDays: number): string {
  return new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
}

/**
 * Takes the user's project out of the trash. It goes back to its folder, or to the top of the
 * home when that folder is in the trash. A project past the retention period is not restored:
 * the storage sweep is about to purge it, or has started.
 */
export async function restoreProject(
  db: D1Database,
  userId: string,
  projectId: string,
  cutoff: string,
): Promise<Project | Refusal> {
  const result = await db
    .prepare(
      `UPDATE projects
          SET deleted_at = NULL, updated_at = ${NOW},
              folder_id = CASE WHEN ${liveFolderOrTop("projects.folder_id", "projects.space_id")} THEN folder_id ELSE NULL END
        WHERE id = ? AND space_id = ? AND deleted_at IS NOT NULL AND deleted_at > ?`,
    )
    .bind(projectId, scope(userId, "write"), cutoff)
    .run();
  const project = await getProject(db, userId, projectId);
  if (project === null) return "notFound";
  if (result.meta.changes === 0 && project.deletedAt !== null) return "expired";
  return project;
}

/**
 * Takes the user's folder out of the trash with everything that went there with it (the same
 * trash time); what was put in the trash on its own before stays there. The folder goes back
 * to its parent, or to the top of the home when that parent is in the trash.
 */
export async function restoreFolder(
  db: D1Database,
  userId: string,
  folderId: string,
  cutoff: string,
): Promise<Folder | Refusal> {
  const folder = await getFolder(db, userId, folderId);
  if (folder === null) return "notFound";
  if (folder.deletedAt === null) return folder;
  if (folder.deletedAt <= cutoff) return "expired";
  const tree = subtree("deleted_at = ?3");
  const space = scope(userId, "write");
  await db.batch([
    db
      .prepare(
        `UPDATE projects SET deleted_at = NULL, updated_at = ${NOW}
          WHERE space_id = ?2 AND deleted_at = ?3 AND folder_id IN (${tree})`,
      )
      .bind(folderId, space, folder.deletedAt),
    db
      .prepare(
        `UPDATE folders SET parent_id = NULL
          WHERE id = ?1 AND space_id = ?2 AND deleted_at = ?3 AND NOT ${liveFolderOrTop("folders.parent_id", "folders.space_id")}`,
      )
      .bind(folderId, space, folder.deletedAt),
    db
      .prepare(`UPDATE folders SET deleted_at = NULL, updated_at = ${NOW} WHERE space_id = ?2 AND id IN (${tree})`)
      .bind(folderId, space, folder.deletedAt),
  ]);
  return (await getFolder(db, userId, folderId)) ?? "notFound";
}

/** Where the viewer stores the project's thumbnails (M14.3, M20.3e); the folder holds nothing else. */
export function projectFolderKey(spaceId: string, projectId: string): string {
  return `owners/${spaceId}/projects/${projectId}/`;
}

// The project page (SPEC 13.8, M19.5b, ADR-198): what the project holds and what happened to it,
// read from the records the server already keeps. Every statement compares the space the policy
// gives with each table it reads, so a project of another space reads as no project.

/** The most lines the project page's activity log holds: the newest. */
export const ACTIVITY_SHOWN = 200;

/** The run's number in its simulation, as runs.ts counts it. */
const PAGE_RUN_NUMBER = `(SELECT COUNT(*) FROM runs r2 WHERE r2.simulation_id = r.simulation_id AND r2.space_id = r.space_id
                           AND (r2.created_at < r.created_at OR (r2.created_at = r.created_at AND r2.rowid <= r.rowid)))`;

/** The seconds the usage ledger counts for a job: its use less its return, as the Usage page counts them. */
const PAGE_LEDGER_SECONDS = `(SELECT MAX(0, COALESCE(SUM(CASE l.kind WHEN 'use' THEN l.seconds ELSE -l.seconds END), 0))
                              FROM ledger_entries l WHERE l.job_id = j.id AND l.kind IN ('use', 'return'))`;

const PAGE_GEOMETRIES = `SELECT id, name, status, size_bytes, body_count, face_count, created_at
                           FROM geometries WHERE space_id = ?1 AND project_id = ?2 ORDER BY created_at, rowid`;

const PAGE_SIMULATIONS = `SELECT s.id, s.name, s.geometry_id, json_extract(s.spec, '$.analysis') AS analysis, s.created_at, s.updated_at,
                                 (SELECT COUNT(*) FROM runs r WHERE r.simulation_id = s.id AND r.space_id = ?1) AS run_count
                            FROM simulations s WHERE s.space_id = ?1 AND s.project_id = ?2 ORDER BY s.created_at, s.rowid`;

const PAGE_RUNS = `SELECT r.id, r.simulation_id, s.name AS simulation_name, r.status, r.created_at, r.finished_at, r.copied_from,
                          j.status AS job_status, j.lane AS job_lane, j.claimed_at, ${PAGE_LEDGER_SECONDS} AS ledger_seconds, ${PAGE_RUN_NUMBER} AS run_number
                     FROM runs r JOIN simulations s ON s.id = r.simulation_id AND s.space_id = ?1
                     JOIN jobs j ON j.id = r.job_id AND j.space_id = ?1
                    WHERE r.space_id = ?1 AND s.project_id = ?2 ORDER BY r.created_at DESC, r.rowid DESC`;

const PAGE_REPORTS = `SELECT j.*, r.id AS run_id, s.id AS simulation_id, s.name AS simulation_name, ${PAGE_RUN_NUMBER} AS run_number
                        FROM jobs j JOIN runs r ON r.id = j.target_id AND r.space_id = ?1
                        JOIN simulations s ON s.id = r.simulation_id AND s.space_id = ?1
                       WHERE j.type = 'report' AND j.space_id = ?1 AND s.project_id = ?2 ORDER BY j.created_at DESC, j.rowid DESC`;

const PAGE_SHARE_LINKS = `SELECT l.run_id, l.created_at, s.id AS simulation_id, s.name AS simulation_name, ${PAGE_RUN_NUMBER} AS run_number
                            FROM share_links l JOIN runs r ON r.id = l.run_id AND r.space_id = ?1
                            JOIN simulations s ON s.id = r.simulation_id AND s.space_id = ?1
                           WHERE l.space_id = ?1 AND s.project_id = ?2 ORDER BY l.created_at DESC`;

const PAGE_MESH_JOBS = `SELECT j.status, j.created_at, j.finished_at, g.id AS geometry_id, g.name AS geometry_name
                          FROM jobs j JOIN meshes m ON m.id = j.target_id AND m.space_id = ?1
                          JOIN geometries g ON g.id = m.geometry_id AND g.space_id = ?1
                         WHERE j.type = 'mesh' AND j.space_id = ?1 AND g.project_id = ?2`;

interface PageRunRow {
  id: string;
  simulation_id: string;
  simulation_name: string;
  status: RunStatus;
  created_at: string;
  finished_at: string | null;
  copied_from: string | null;
  job_status: JobStatus;
  /** Null for a run queued before migration 0069, or copied from an example (M23.2a). */
  job_lane: "quick" | "standard" | null;
  claimed_at: string | null;
  ledger_seconds: number;
  run_number: number;
}

type PageReportRow = JobRow & { run_id: string; simulation_id: string; simulation_name: string; run_number: number };

interface PageShareLinkRow {
  run_id: string;
  created_at: string;
  simulation_id: string;
  simulation_name: string;
  run_number: number;
}

interface PageMeshJobRow {
  status: JobStatus;
  created_at: string;
  finished_at: string | null;
  geometry_id: string;
  geometry_name: string;
}

/** The project page without the project itself, which the route reads with getProject. */
export type ProjectPage = Omit<ProjectPageResponse, "project">;

/** How a finished job ended, in the activity log's words. */
const ENDED: Partial<Record<JobStatus, ProjectActivity["status"]>> = {
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
  stopped_at_limit: "stopped",
};

/** Whole seconds between two times, or null when either is missing. */
function secondsBetween(from: string | null, to: string | null): number | null {
  if (from === null || to === null) return null;
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
}

function pageRun(row: PageRunRow): ProjectPageRun {
  const status = runStatusOf(row.status, row.job_status);
  const copiedFrom = row.copied_from === null ? null : (JSON.parse(row.copied_from) as RunCopiedFrom);
  return {
    id: row.id,
    simulationId: row.simulation_id,
    simulationName: row.simulation_name,
    number: row.run_number,
    status,
    lane: row.job_lane ?? "standard",
    queuedAt: row.created_at,
    startedAt: copiedFrom === null ? row.claimed_at : null,
    finishedAt: row.finished_at,
    durationSeconds: copiedFrom === null ? secondsBetween(row.claimed_at, row.finished_at) : null,
    // A copy used no solver time; a run still solving has not been counted yet.
    solverSeconds: copiedFrom !== null || status === "solving" ? null : row.ledger_seconds,
    copiedFrom,
  };
}

const runLabel = (simulationName: string, number: number) => `${simulationName}, run ${number}`;

/**
 * The project page of one of the user's projects (SPEC 13.8): its geometries and simulations, the
 * runs table, the latest report of each run, the runs with an active share link and the activity
 * log, newest first. The caller has read the project with getProject, so a project of another
 * space never gets here; each statement compares the space as well.
 */
export async function projectPage(db: D1Database, userId: string, project: Project): Promise<ProjectPage> {
  const space = scope(userId, "read");
  const [geometryRows, simulationRows, runRows, reportRows, linkRows, meshRows] = await db.batch([
    db.prepare(PAGE_GEOMETRIES).bind(space, project.id),
    db.prepare(PAGE_SIMULATIONS).bind(space, project.id),
    db.prepare(PAGE_RUNS).bind(space, project.id),
    db.prepare(PAGE_REPORTS).bind(space, project.id),
    db.prepare(PAGE_SHARE_LINKS).bind(space, project.id),
    db.prepare(PAGE_MESH_JOBS).bind(space, project.id),
  ]);
  const rows = <T>(result: D1Result | undefined) => (result?.results ?? []) as T[];

  const geometries = rows<{
    id: string;
    name: string;
    status: ProjectPageGeometry["status"];
    size_bytes: number;
    body_count: number | null;
    face_count: number | null;
    created_at: string;
  }>(geometryRows).map(
    (row): ProjectPageGeometry => ({
      id: row.id,
      name: row.name,
      status: row.status,
      sizeBytes: row.size_bytes,
      bodyCount: row.body_count,
      faceCount: row.face_count,
      createdAt: row.created_at,
    }),
  );
  const simulations = rows<{
    id: string;
    name: string;
    geometry_id: string;
    analysis: ProjectPageSimulation["analysis"];
    created_at: string;
    updated_at: string;
    run_count: number;
  }>(simulationRows).map(
    (row): ProjectPageSimulation => ({
      id: row.id,
      name: row.name,
      geometryId: row.geometry_id,
      analysis: row.analysis,
      runCount: row.run_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }),
  );
  const runs = rows<PageRunRow>(runRows).map(pageRun);
  const reportJobs = rows<PageReportRow>(reportRows);
  // The latest report of each run, which is the one its downloads serve (routes/reports.ts).
  const seen = new Set<string>();
  const reports = reportJobs.flatMap((row): ProjectPageReport[] => {
    if (seen.has(row.run_id)) return [];
    seen.add(row.run_id);
    const view = reportView(toJob(row));
    return [
      {
        id: view.id,
        runId: row.run_id,
        simulationId: row.simulation_id,
        simulationName: row.simulation_name,
        runNumber: row.run_number,
        status: view.status,
        sizeBytes: view.sizeBytes,
        pdfSizeBytes: view.pdfSizeBytes,
        createdAt: view.createdAt,
        finishedAt: view.finishedAt,
      },
    ];
  });
  const shareLinks = rows<PageShareLinkRow>(linkRows).map(
    (row): ProjectPageShareLink => ({
      runId: row.run_id,
      simulationId: row.simulation_id,
      simulationName: row.simulation_name,
      runNumber: row.run_number,
      createdAt: row.created_at,
    }),
  );

  const line = (
    at: string,
    kind: ProjectActivity["kind"],
    label: string,
    ids: { geometryId?: string; simulationId?: string; runId?: string } = {},
    status: ProjectActivity["status"] = null,
  ): ProjectActivity => ({
    at,
    kind,
    label,
    status,
    geometryId: ids.geometryId ?? null,
    simulationId: ids.simulationId ?? null,
    runId: ids.runId ?? null,
  });
  const activity: ProjectActivity[] = [line(project.createdAt, "project_created", project.name)];
  for (const g of geometries) activity.push(line(g.createdAt, "geometry_uploaded", g.name, { geometryId: g.id }));
  for (const s of simulations) {
    activity.push(line(s.createdAt, "simulation_created", s.name, { simulationId: s.id, geometryId: s.geometryId }));
  }
  for (const row of rows<PageMeshJobRow>(meshRows)) {
    const ids = { geometryId: row.geometry_id };
    activity.push(line(row.created_at, "mesh_started", row.geometry_name, ids));
    const ended = ENDED[row.status];
    if (row.finished_at !== null && ended) activity.push(line(row.finished_at, "mesh_finished", row.geometry_name, ids, ended));
  }
  for (const run of runs) {
    const label = runLabel(run.simulationName, run.number);
    const ids = { simulationId: run.simulationId, runId: run.id };
    if (run.copiedFrom !== null) {
      activity.push(line(run.queuedAt, "run_copied", label, ids));
      continue;
    }
    activity.push(line(run.queuedAt, "run_started", label, ids));
    if (run.finishedAt !== null && run.status !== "solving") {
      activity.push(line(run.finishedAt, "run_finished", label, ids, run.status));
    }
  }
  for (const row of reportJobs) {
    const label = runLabel(row.simulation_name, row.run_number);
    const ids = { simulationId: row.simulation_id, runId: row.run_id };
    activity.push(line(row.created_at, "report_asked", label, ids));
    const ended = ENDED[row.status];
    if (row.finished_at !== null && ended) activity.push(line(row.finished_at, "report_finished", label, ids, ended));
  }
  for (const link of shareLinks) {
    activity.push(
      line(link.createdAt, "share_link_made", runLabel(link.simulationName, link.runNumber), {
        simulationId: link.simulationId,
        runId: link.runId,
      }),
    );
  }
  // Newest first; at the same moment, the order above (a record before what was done to it) reversed.
  const ordered = activity
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.at === b.entry.at ? b.index - a.index : a.entry.at < b.entry.at ? 1 : -1))
    .slice(0, ACTIVITY_SHOWN)
    .map(({ entry }) => entry);

  return { geometries, simulations, runs, reports, shareLinks, activity: ordered };
}
