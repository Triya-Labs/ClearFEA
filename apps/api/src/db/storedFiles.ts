// SPDX-License-Identifier: AGPL-3.0-or-later
// Files stored once (M20.3e, SPEC 17.6, 14.3; ADR-210 reading 12, ADR-227).
//
// Every record's files are written once, into its own folder under its space (the key functions
// of db/geometries.ts, meshes.ts, runs.ts, preparations.ts and projects.ts), and never written
// again once another record may name them. A record whose files are another's names them instead
// of holding a copy (migration 0055): a geometry uploaded with a STEP file the server already
// holds, matched by the SHA-256 taken at upload, names that file (`step_key`); a copy (Duplicate,
// Copy from an example) names its original's files (`step_key`, `files_at`, `thumbnail_key`).
// A folder named by `files_at` stands for the files directly in it, not those in a folder below
// it: a geometry's preparations, a run's reports and figures have folders of their own.
//
// The resolution of a record's files to their keys is here, for the routes and the jobs, which
// only ever reach a file through a record the space policy let them read: no route takes a key or
// a hash. Removal is here too: a file goes only when no record names it, either as its own or
// through these columns (`removeUnnamed`, `removeRawOutput`). What a user's storage holds is what
// their records name, wherever it is stored (`namedFiles`), so a file named by records of two
// users counts for each, and a key outside their own folder is never shown to them.
//
// The queries below that ask whether a file is still named, and which geometry holds a file by
// its hash, are the server's own: they go over every space, read nothing of a record but where its
// files are, and answer the user nothing (apps/api/test/isolation.test.ts, SERVER_QUERIES).

import type { GeometryFile } from "./geometries";
import type { MeshFile } from "./meshes";
import { scope } from "./policy";
import type { PreparationFile } from "./preparations";
import type { RunFile } from "./runs";

/** The kinds of record that have a folder of their own, by the area of their keys. */
export type FolderArea = "geometries" | "meshes" | "runs" | "projects";

/** A record's own folder: where its files are written, under its space (ADR-174 item 6). */
export function ownFolder(area: FolderArea, spaceId: string, id: string): string {
  return `owners/${spaceId}/${area}/${id}/`;
}

/** Where a geometry's files are: its own, or the STEP file and import result it names. */
export interface GeometryFiles {
  id: string;
  spaceId: string;
  /** Its STEP file's key when that is another geometry's; null for the one in its own folder. */
  stepKey: string | null;
  /** The folder of its topology and display mesh when those are another geometry's; null for its own. */
  filesAt: string | null;
}

/** The key of one of a geometry's files. */
export function geometryFileKey(geometry: GeometryFiles, file: GeometryFile): string {
  if (file === "model.step") return geometry.stepKey ?? `${ownFolder("geometries", geometry.spaceId, geometry.id)}model.step`;
  return `${geometry.filesAt ?? ownFolder("geometries", geometry.spaceId, geometry.id)}${file}`;
}

/**
 * The folder of a preparation's own files (one a prepare job made, M20.3c): another
 * preparation's when it names one, else its folder below its own geometry's.
 */
export function preparationFolderKey(
  geometry: { id: string; spaceId: string },
  preparation: { folder: string; filesAt: string | null },
): string {
  return preparation.filesAt ?? `${ownFolder("geometries", geometry.spaceId, geometry.id)}${preparation.folder}/`;
}

/** The key of one of a preparation's own files. */
export function preparationFileKey(
  geometry: { id: string; spaceId: string },
  preparation: { folder: string; filesAt: string | null },
  file: PreparationFile,
): string {
  return `${preparationFolderKey(geometry, preparation)}${file}`;
}

/** The key of one of a mesh's files. */
export function meshFileKey(mesh: { id: string; spaceId: string; filesAt: string | null }, file: MeshFile): string {
  return `${mesh.filesAt ?? ownFolder("meshes", mesh.spaceId, mesh.id)}${file}`;
}

/**
 * The key of one of a run's own files: what its solve job stored (input, log, viewer files, raw
 * output). Its reports and figures are always in its own folder (db/reports.ts, db/report.ts).
 */
export function runFileKey(run: { id: string; spaceId: string; filesAt: string | null }, file: RunFile): string {
  return `${run.filesAt ?? ownFolder("runs", run.spaceId, run.id)}${file}`;
}

/** The key of a project's thumbnail, or null when it has none. */
export function thumbnailFileKey(project: {
  id: string;
  spaceId: string;
  thumbnailAt: string | null;
  thumbnailKey: string | null;
}): string | null {
  if (project.thumbnailAt === null) return null;
  return project.thumbnailKey ?? `${ownFolder("projects", project.spaceId, project.id)}thumbnail.png`;
}

/**
 * The same, as SQL over a row of the table under `alias`: what a copy made in one statement with
 * the row it copies names (db/duplicate.ts). apps/api/test/storedFiles.test.ts holds each equal
 * to its function above.
 */
export const NAMED_SQL = {
  step: (g: string) => `COALESCE(${g}.step_key, 'owners/' || ${g}.space_id || '/geometries/' || ${g}.id || '/model.step')`,
  geometry: (g: string) => `COALESCE(${g}.files_at, 'owners/' || ${g}.space_id || '/geometries/' || ${g}.id || '/')`,
  preparation: (p: string) =>
    `CASE WHEN ${p}.folder IS NULL THEN NULL ELSE COALESCE(${p}.files_at, 'owners/' || ${p}.space_id || '/geometries/' || ${p}.geometry_id || '/' || ${p}.folder || '/') END`,
  mesh: (m: string) => `COALESCE(${m}.files_at, 'owners/' || ${m}.space_id || '/meshes/' || ${m}.id || '/')`,
  run: (r: string) => `COALESCE(${r}.files_at, 'owners/' || ${r}.space_id || '/runs/' || ${r}.id || '/')`,
  thumbnail: (p: string) =>
    `CASE WHEN ${p}.thumbnail_at IS NULL THEN NULL ELSE COALESCE(${p}.thumbnail_key, 'owners/' || ${p}.space_id || '/projects/' || ${p}.id || '/thumbnail.png') END`,
} as const;

/** True when the name, a file's key or a folder (ending in /), names the file with this key. */
export function names(name: string, key: string): boolean {
  if (!name.endsWith("/")) return name === key;
  return key.startsWith(name) && !key.slice(name.length).includes("/");
}

/** The record whose own folder holds the key, by its table, or null for a key outside every record's folder. */
export function ownerOfKey(key: string): { area: FolderArea; spaceId: string; id: string } | null {
  const [root, spaceId, area, id, ...rest] = key.split("/");
  if (root !== "owners" || !spaceId || !id || rest.length === 0) return null;
  if (area !== "geometries" && area !== "meshes" && area !== "runs" && area !== "projects") return null;
  return { area, spaceId, id };
}

/** The first text after every text that starts with `prefix`, for a range over an index. */
function after(prefix: string): string {
  const last = prefix.charCodeAt(prefix.length - 1);
  return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
}

/**
 * Each column that names another record's files, with the project of the record that holds it,
 * over every space. Asked one by one, as the database takes few terms in one compound statement.
 */
const NAMING = [
  "SELECT g.step_key AS name, g.project_id AS project FROM geometries g WHERE g.step_key >= ?1 AND g.step_key < ?2",
  "SELECT g.files_at AS name, g.project_id AS project FROM geometries g WHERE g.files_at >= ?1 AND g.files_at < ?2",
  `SELECT p.files_at AS name, g.project_id AS project FROM preparations p JOIN geometries g ON g.id = p.geometry_id
    WHERE p.files_at >= ?1 AND p.files_at < ?2`,
  `SELECT m.files_at AS name, g.project_id AS project FROM meshes m JOIN geometries g ON g.id = m.geometry_id
    WHERE m.files_at >= ?1 AND m.files_at < ?2`,
  `SELECT r.files_at AS name, s.project_id AS project FROM runs r JOIN simulations s ON s.id = r.simulation_id
    WHERE r.files_at >= ?1 AND r.files_at < ?2`,
  "SELECT pr.thumbnail_key AS name, pr.id AS project FROM projects pr WHERE pr.thumbnail_key >= ?1 AND pr.thumbnail_key < ?2",
];

/**
 * The names that records hold of files under `prefix` (a folder, or one file's key), leaving out
 * those held by records of the project `leaving`, which is being removed. Over every space: the
 * server's own question, whose answer no user sees.
 */
export async function namesUnder(db: D1Database, prefix: string, leaving: string | null): Promise<string[]> {
  const results = await db.batch<{ name: string; project: string | null }>(
    NAMING.map((sql) => db.prepare(sql).bind(prefix, after(prefix))),
  );
  return results.flatMap((result) => (result.results ?? []).filter((row) => leaving === null || row.project !== leaving).map((row) => row.name));
}

/** True while the record whose own folder holds the key exists outside the project `leaving`. */
export async function ownerStays(db: D1Database, key: string, leaving: string | null): Promise<boolean> {
  const owner = ownerOfKey(key);
  if (owner === null) return false;
  const project = {
    geometries: "SELECT t.project_id AS project FROM geometries t WHERE t.id = ?1 AND t.space_id = ?2",
    meshes: "SELECT g.project_id AS project FROM meshes t JOIN geometries g ON g.id = t.geometry_id WHERE t.id = ?1 AND t.space_id = ?2",
    runs: "SELECT s.project_id AS project FROM runs t JOIN simulations s ON s.id = t.simulation_id WHERE t.id = ?1 AND t.space_id = ?2",
    projects: "SELECT t.id AS project FROM projects t WHERE t.id = ?1 AND t.space_id = ?2",
  }[owner.area];
  const row = await db.prepare(project).bind(owner.id, owner.spaceId).first<{ project: string | null }>();
  return row !== null && row.project !== leaving;
}

/**
 * Removes every file under `prefix` (a folder, or one file's key) that no record names, unless the
 * record whose own folder holds it still exists; with `letGo`, its own record no longer names it
 * (a thumbnail the project replaced) and only the other records are asked. Records of the project
 * `leaving` (one being purged, whose rows go after its files) count as gone. Returns how many
 * files it removed.
 *
 * A record names another's files only when it was made from a record that names them, in a
 * statement that read that record, or from a geometry outside the trash with the same hash
 * (db/geometries.ts): so once neither a record of its own nor any name of it is left, nothing can
 * name a file again, and it is removed. A project in the trash past its retention period, whose
 * files these are, is copied by nobody and holds no file a new upload names.
 */
export async function removeUnnamed(
  files: R2Bucket,
  db: D1Database,
  prefix: string,
  leaving: string | null,
  letGo = false,
): Promise<number> {
  if (!letGo && (await ownerStays(db, prefix, leaving))) return 0;
  const held = await namesUnder(db, prefix, leaving);
  let removed = 0;
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix, cursor, limit: 1000 });
    const unnamed = page.objects.map((object) => object.key).filter((key) => !held.some((name) => names(name, key)));
    if (unnamed.length > 0) await files.delete(unnamed);
    removed += unnamed.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return removed;
}

/**
 * Removes a run's raw solver output (results.frd and results.dat), which the storage sweep has
 * marked removed on the run (db/storage.ts), unless another run that still keeps its raw output
 * names the same files: a copy of the run, or the run a copy names.
 */
export async function removeRawOutput(
  files: R2Bucket,
  db: D1Database,
  run: { id: string; spaceId: string; filesAt: string | null },
  rawOutput: readonly RunFile[],
  leaving: string | null = null,
): Promise<boolean> {
  const folder = run.filesAt ?? ownFolder("runs", run.spaceId, run.id);
  const owner = ownerOfKey(folder);
  // Runs of the project `leaving` (one being purged) keep nothing.
  const kept = await db
    .prepare(
      `SELECT 1 FROM runs r
        WHERE r.id <> ?1 AND r.raw_removed_at IS NULL
          AND (?5 IS NULL OR NOT EXISTS (SELECT 1 FROM simulations s WHERE s.id = r.simulation_id AND s.project_id = ?5))
          AND (r.files_at = ?2 OR (r.files_at IS NULL AND r.id = ?3 AND r.space_id = ?4)) LIMIT 1`,
    )
    .bind(run.id, folder, owner?.id ?? null, owner?.spaceId ?? null, leaving)
    .first();
  if (kept !== null) return false;
  await files.delete(rawOutput.map((name) => runFileKey(run, name)));
  return true;
}

/**
 * The key of the STEP file that a new upload with this hash can name: that of the oldest geometry
 * outside the trash whose file has it, wherever it is stored, or null when the server holds none.
 * SQL for the statement that writes the new geometry, so the geometry it names is read in it. A
 * geometry of an account whose deletion has begun is never named (M24.4): its project is purged
 * while it is outside the trash, so a name made after the purge read who names the file would
 * point at a file the purge then removes.
 */
export const HELD_STEP_SQL = `(SELECT ${NAMED_SQL.step("o")} FROM geometries o JOIN projects op ON op.id = o.project_id
   WHERE o.sha256 = ?1 AND o.space_id IS NOT NULL AND op.deleted_at IS NULL AND o.id <> ?2
     AND NOT EXISTS (SELECT 1 FROM spaces os JOIN users ou ON ou.id = os.owner_id WHERE os.id = o.space_id AND ou.deleted_at IS NOT NULL)
   ORDER BY o.created_at, o.id LIMIT 1)`;

/** One file a user's records name, by the key it would have in their own folder, and its size. */
export interface NamedFile {
  /** Below the user's own folder (owners/<space>/), as the record's own file would be stored. */
  key: string;
  bytes: number;
}

/**
 * The same, with the key it is stored under, which may be in another space's folder: for the data
 * download's archive, which reads each file (M24.4, ADR-278). The stored key is never shown.
 */
export interface StoredNamedFile extends NamedFile {
  stored: string;
}

/** Lists the files directly in a folder, or the one file with a key, with their sizes. */
async function listed(files: R2Bucket, prefix: string): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix, cursor, limit: 1000, delimiter: "/" });
    for (const object of page.objects) if (names(prefix, object.key)) found.set(object.key, object.size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return found;
}

/**
 * Every file the records of the space the user acts in name, wherever it is stored: the files in
 * its own folder that its records hold (and those of no record, such as the report logo and the
 * profile picture), and every file another record's folder holds that one of its records names,
 * once for each record that names it. Each is given by the key it would have in the space's own
 * folder, so no other space's folder or id is shown (ADR-210 reading 12).
 */
export async function namedFiles(db: D1Database, files: R2Bucket, userId: string): Promise<NamedFile[]> {
  return (await storedNamedFiles(db, files, userId)).map(({ key, bytes }) => ({ key, bytes }));
}

/** `namedFiles`, each with the key it is stored under (M24.4, ADR-278). */
export async function storedNamedFiles(db: D1Database, files: R2Bucket, userId: string): Promise<StoredNamedFile[]> {
  const space = scope(userId, "read");
  const own = `owners/${space}/`;
  const [geometries, preparations, meshes, runs, projects] = await db.batch([
    db.prepare("SELECT id, step_key, files_at FROM geometries WHERE space_id = ?").bind(space),
    db.prepare("SELECT geometry_id, folder, files_at FROM preparations WHERE space_id = ? AND files_at IS NOT NULL").bind(space),
    db.prepare("SELECT id, files_at FROM meshes WHERE space_id = ?").bind(space),
    db.prepare("SELECT id, files_at, files, raw_removed_at FROM runs WHERE space_id = ?").bind(space),
    db.prepare("SELECT id, thumbnail_at, thumbnail_key FROM projects WHERE space_id = ?").bind(space),
  ]);
  type Rows<T> = { results?: T[] } | undefined;
  const geometryRows = ((geometries as Rows<{ id: string; step_key: string | null; files_at: string | null }>)?.results ?? []);
  const preparationRows = ((preparations as Rows<{ geometry_id: string; folder: string; files_at: string }>)?.results ?? []);
  const meshRows = ((meshes as Rows<{ id: string; files_at: string | null }>)?.results ?? []);
  const runRows = ((runs as Rows<{ id: string; files_at: string | null; files: string | null; raw_removed_at: string | null }>)?.results ?? []);
  const projectRows = ((projects as Rows<{ id: string; thumbnail_at: string | null; thumbnail_key: string | null }>)?.results ?? []);

  const records: Record<FolderArea, Set<string>> = {
    geometries: new Set(geometryRows.map((row) => row.id)),
    meshes: new Set(meshRows.map((row) => row.id)),
    runs: new Set(runRows.map((row) => row.id)),
    projects: new Set(projectRows.map((row) => row.id)),
  };
  const removedRaw = new Set(runRows.filter((row) => row.raw_removed_at !== null).map((row) => row.id));
  const ownThumbnail = new Map(
    projectRows.map((row) => [row.id, thumbnailFileKey({ id: row.id, spaceId: space, thumbnailAt: row.thumbnail_at, thumbnailKey: row.thumbnail_key })]),
  );
  const found: StoredNamedFile[] = [];
  // Every object of the space's own folder, by key: a name into it (a duplicate's) is read here.
  const ownObjects = new Map<string, number>();

  // The space's own folder: a record's files while the record is there, with what it no longer
  // names left out (raw output a run has had removed, a thumbnail a project replaced), and the
  // files of no record.
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix: own, cursor, limit: 1000 });
    for (const object of page.objects) {
      ownObjects.set(object.key, object.size);
      const owner = ownerOfKey(object.key);
      if (owner !== null) {
        if (!records[owner.area].has(owner.id)) continue;
        const name = object.key.slice(ownFolder(owner.area, owner.spaceId, owner.id).length);
        if (owner.area === "runs" && removedRaw.has(owner.id) && RAW.includes(name)) continue;
        if (owner.area === "projects" && ownThumbnail.get(owner.id) !== object.key) continue;
      }
      found.push({ key: object.key.slice(own.length), bytes: object.size, stored: object.key });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);

  // What the records name elsewhere: each folder or file listed once, counted for each record. A
  // name into the space's own folder is answered from the listing above, so a duplicate's names
  // cost no request of their own.
  const lists = new Map<string, Promise<Map<string, number>>>();
  const list = (prefix: string) => {
    let entry = lists.get(prefix);
    if (entry === undefined) {
      entry = prefix.startsWith(own)
        ? Promise.resolve(new Map([...ownObjects].filter(([key]) => names(prefix, key))))
        : listed(files, prefix);
      lists.set(prefix, entry);
    }
    return entry;
  };
  const add = async (named: string, as: string, keep: (name: string) => boolean = () => true) => {
    for (const [key, bytes] of await list(named)) {
      const name = named.endsWith("/") ? key.slice(named.length) : (as.split("/").pop() ?? "");
      if (keep(name)) found.push({ key: named.endsWith("/") ? `${as}${name}` : as, bytes, stored: key });
    }
  };
  const pending: Promise<void>[] = [];
  for (const row of geometryRows) {
    if (row.step_key !== null) pending.push(add(row.step_key, `geometries/${row.id}/model.step`));
    if (row.files_at !== null) pending.push(add(row.files_at, `geometries/${row.id}/`, (name) => name !== "model.step"));
  }
  for (const row of preparationRows) pending.push(add(row.files_at, `geometries/${row.geometry_id}/${row.folder}/`));
  for (const row of meshRows) if (row.files_at !== null) pending.push(add(row.files_at, `meshes/${row.id}/`));
  for (const row of runRows) {
    if (row.files_at === null) continue;
    const kept = new Set((row.files === null ? [] : (JSON.parse(row.files) as string[])).filter((name) => !(removedRaw.has(row.id) && RAW.includes(name))));
    pending.push(add(row.files_at, `runs/${row.id}/`, (name) => kept.has(name)));
  }
  for (const row of projectRows) {
    // A thumbnail in the project's own folder was counted with that folder above.
    const key = ownThumbnail.get(row.id) ?? null;
    if (key !== null && !key.startsWith(ownFolder("projects", space, row.id))) pending.push(add(key, `projects/${row.id}/thumbnail.png`));
  }
  await Promise.all(pending);
  return found;
}

/** A run's raw solver output, by name (db/runs.ts RAW_OUTPUT, repeated so this module imports no runtime code of it). */
export const RAW: readonly string[] = ["results.frd", "results.dat"];

/** The records a job reads files of, by id, all in the job's space. */
export interface JobRecords {
  geometryId?: string | null;
  preparationId?: string | null;
  meshId?: string | null;
  runId?: string | null;
}

/** Where those records' files are, each null when the space holds no such record. */
export interface JobRecordFiles {
  geometry: GeometryFiles | null;
  preparation: { folder: string | null; filesAt: string | null } | null;
  mesh: { id: string; spaceId: string; filesAt: string | null } | null;
  run: { id: string; spaceId: string; filesAt: string | null } | null;
}

/**
 * Where the files a job reads are: of the records its parameters name, in the job's own space.
 * The server's own question for a job a worker holds (jobs/files.ts); it reads nothing of a record
 * but where its files are. A record's files may be another record's, in another space, which is
 * how a copy's job reads its original's (M20.3e); the job writes only in its own space.
 */
export async function filesOfJobRecords(db: D1Database, spaceId: string, ids: JobRecords): Promise<JobRecordFiles> {
  const [geometry, preparation, mesh, run] = await db.batch([
    db.prepare("SELECT id, space_id, step_key, files_at FROM geometries WHERE id = ? AND space_id = ?").bind(ids.geometryId ?? null, spaceId),
    db.prepare("SELECT folder, files_at FROM preparations WHERE id = ? AND space_id = ?").bind(ids.preparationId ?? null, spaceId),
    db.prepare("SELECT id, space_id, files_at FROM meshes WHERE id = ? AND space_id = ?").bind(ids.meshId ?? null, spaceId),
    db.prepare("SELECT id, space_id, files_at FROM runs WHERE id = ? AND space_id = ?").bind(ids.runId ?? null, spaceId),
  ]);
  const first = <T>(result: D1Result<unknown> | undefined) => ((result?.results ?? [])[0] as T | undefined) ?? null;
  const g = first<{ id: string; space_id: string; step_key: string | null; files_at: string | null }>(geometry);
  const p = first<{ folder: string | null; files_at: string | null }>(preparation);
  const m = first<{ id: string; space_id: string; files_at: string | null }>(mesh);
  const r = first<{ id: string; space_id: string; files_at: string | null }>(run);
  return {
    geometry: g === null ? null : { id: g.id, spaceId: g.space_id, stepKey: g.step_key, filesAt: g.files_at },
    preparation: p === null ? null : { folder: p.folder, filesAt: p.files_at },
    mesh: m === null ? null : { id: m.id, spaceId: m.space_id, filesAt: m.files_at },
    run: r === null ? null : { id: r.id, spaceId: r.space_id, filesAt: r.files_at },
  };
}
