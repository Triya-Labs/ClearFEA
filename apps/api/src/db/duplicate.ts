// SPDX-License-Identifier: AGPL-3.0-or-later
// Duplicating a project or a folder (M14.2, ADR-124). The copy holds the setup: each geometry
// with its files (STEP file, topology, display mesh) and each simulation with its spec, saved
// views and report options. Meshes, runs and reports are not copied, since a run is a frozen
// record of what was solved; the copy is meshed and run again. Every function takes the acting
// user's id and reads and writes only rows of the space the policy gives (db/policy.ts, M19.4b).
//
// A copy stores nothing twice (M20.3e, SPEC 17.6, 14.3; ADR-227): its records name their
// original's files (db/storedFiles.ts), which are never written again once a copy may name them.
// A geometry no simulation uses and no recipe prepared can still be imported again at another
// unit, which writes its topology and display mesh again (ADR-023, ADR-026): of such a geometry
// the copy names only the STEP file, which never changes, and keeps its own copy of the other two.
//
// Copying an example (M19.7c, SPEC 13.4 visitor mode item 3, 14.3; ADR-184) is the one copy that
// takes a run along: the example's stored run, with the mesh it was solved on, so its results show
// at once. The example is read as the visitor (`VISITOR_ID`), whom the policy lets read the
// system space and nothing else, and the copy is written in the space the user acts in, from the
// values read: no statement reads one space and writes another.

import { chosenMeshId, type RunCopiedFrom, type SimulationSpec } from "@clearfea/spec";
import { getExample } from "./examples";
import { type Geometry, type GeometryFile, getGeometry, USED } from "./geometries";
import { getMesh, type Mesh, meshSettingsHash, sizingSetColumn } from "./meshes";
import { deletePrefix } from "./trash";
import { getFolder, getProject, type Folder, type Project, type Refusal } from "./projects";
import { NO_SPACE, scope, VISITOR_ID } from "./policy";
import { listPreparations } from "./preparations";
import { getReportOptions } from "./report";
import { getRun, type Run } from "./runs";
import { getSimulation, type Simulation } from "./simulations";
import {
  geometryFileKey,
  NAMED_SQL,
  ownFolder,
  preparationFolderKey,
  thumbnailFileKey,
} from "./storedFiles";
import { listViews } from "./views";

/** Geometries one duplicate may copy, which bounds the R2 calls of one request. */
export const MAX_DUPLICATED_GEOMETRIES = 50;

/** Why a duplicate was not made, beyond the refusals of a change. */
export type DuplicateRefusal = Refusal | "busy" | "tooLarge";

/** The name a copy gets when the user gives none. */
export function copyName(name: string): string {
  return `${name.slice(0, 113)} (copy)`;
}

/** Everything one duplicate writes: R2 files to copy, then rows in one batch. */
interface Plan {
  copies: Array<{ from: string; to: string }>;
  statements: D1PreparedStatement[];
  geometries: number;
}

const GEOMETRY_COLUMNS =
  "name, size_bytes, sha256, status, problem, declared_unit, detected_unit, unit_problem, reading_factor, confirmed_unit, scaling, body_count, face_count, size, bbox";

/**
 * What a copy of a preparation keeps: all but its id, owner, space, geometry and job (ADR-211). Its
 * folder is kept, and it names its original's files there (M20.3e).
 */
const PREPARATION_COLUMNS = "number, recipe, folder, body_count, face_count, size, bbox";

/** Adds the copy of one of the user's projects to the plan; "busy" while one of its geometries imports. */
async function planProject(
  db: D1Database,
  userId: string,
  sourceId: string,
  copy: { id: string; name: string; folderId: string | null },
  plan: Plan,
): Promise<"busy" | null> {
  // A copy is made in the space its maker acts in, from that space's rows and files only.
  const space = scope(userId, "write");
  const [geometries, preparations, simulations, views, options] = await db.batch([
    db
      .prepare(
        `SELECT id, status, current_preparation_id, step_key, files_at, ${USED} AS used
           FROM geometries WHERE project_id = ? AND space_id = ? ORDER BY created_at, id`,
      )
      .bind(sourceId, space),
    db
      .prepare(
        `SELECT p.id, p.geometry_id FROM preparations p JOIN geometries g ON g.id = p.geometry_id
          WHERE g.project_id = ? AND p.space_id = ? AND g.space_id = p.space_id ORDER BY p.geometry_id, p.number`,
      )
      .bind(sourceId, space),
    db
      .prepare(
        "SELECT id, geometry_id, preparation_id, spec FROM simulations WHERE project_id = ? AND space_id = ? ORDER BY created_at, id",
      )
      .bind(sourceId, space),
    db
      .prepare(
        `SELECT v.id, v.simulation_id FROM views v JOIN simulations s ON s.id = v.simulation_id
          WHERE s.project_id = ? AND v.space_id = ? AND s.space_id = v.space_id ORDER BY v.created_at, v.id`,
      )
      .bind(sourceId, space),
    db
      .prepare(
        `SELECT o.simulation_id, o.options FROM report_options o JOIN simulations s ON s.id = o.simulation_id
          WHERE s.project_id = ? AND o.space_id = ? AND s.space_id = o.space_id`,
      )
      .bind(sourceId, space),
  ]);
  const geometryRows = (geometries?.results ?? []) as Array<{
    id: string;
    status: string;
    current_preparation_id: string | null;
    step_key: string | null;
    files_at: string | null;
    used: number;
  }>;
  if (geometryRows.some((g) => g.status === "importing")) return "busy";
  plan.geometries += geometryRows.length;
  // The copy names its original's thumbnail (M20.3e), read in the statement that writes it.
  plan.statements.push(
    db
      .prepare(
        `INSERT INTO projects (id, owner_id, space_id, name, description, default_unit_system, folder_id, thumbnail_at, thumbnail_key)
         SELECT ?, owner_id, ?, ?, description, default_unit_system, ?, thumbnail_at, ${NAMED_SQL.thumbnail("projects")}
           FROM projects WHERE id = ? AND space_id = ?`,
      )
      .bind(copy.id, space, copy.name, copy.folderId, sourceId, space),
  );
  const geometryIds = new Map<string, string>();
  for (const geometry of geometryRows) {
    const id = crypto.randomUUID();
    geometryIds.set(geometry.id, id);
    // The STEP file never changes, so the copy names it. Of a geometry that can no longer be
    // imported again the copy names the import's result too; of one that can, it keeps a copy of
    // its own, which an import of either writes over alone (M20.3e).
    const named = geometry.used === 1;
    if (!named) {
      const source = { id: geometry.id, spaceId: space, stepKey: geometry.step_key, filesAt: geometry.files_at };
      for (const file of ["topology.json", "display.bin"] as const satisfies readonly GeometryFile[]) {
        plan.copies.push({ from: geometryFileKey(source, file), to: `${ownFolder("geometries", space, id)}${file}` });
      }
    }
    plan.statements.push(
      db
        .prepare(
          `INSERT INTO geometries (id, owner_id, space_id, project_id, ${GEOMETRY_COLUMNS}, step_key, files_at)
           SELECT ?, owner_id, ?, ?, ${GEOMETRY_COLUMNS}, ${NAMED_SQL.step("geometries")},
                  ${named ? NAMED_SQL.geometry("geometries") : "NULL"}
             FROM geometries WHERE id = ? AND space_id = ?`,
        )
        .bind(id, space, copy.id, geometry.id, space),
    );
  }
  // Each geometry's preparations, numbered as they were. A first preparation's results are the
  // copied geometry's own (ADR-211); one a recipe made names its original's files, below its
  // original geometry's (ADR-224, M20.3e). No job of the copy's made them, so none is named, as
  // the copied geometry names no import job.
  const preparationIds = new Map<string, string>();
  for (const preparation of (preparations?.results ?? []) as Array<{ id: string; geometry_id: string }>) {
    const id = crypto.randomUUID();
    preparationIds.set(preparation.id, id);
    plan.statements.push(
      db
        .prepare(
          `INSERT INTO preparations (id, owner_id, space_id, geometry_id, ${PREPARATION_COLUMNS}, files_at)
           SELECT ?, owner_id, ?, ?, ${PREPARATION_COLUMNS}, ${NAMED_SQL.preparation("preparations")}
             FROM preparations WHERE id = ? AND space_id = ?`,
        )
        .bind(id, space, geometryIds.get(preparation.geometry_id), preparation.id, space),
    );
    // Its name, where its user gave it one (M20.10b, migration 0057).
    plan.statements.push(
      db
        .prepare(
          `INSERT INTO preparation_names (preparation_id, owner_id, space_id, name)
           SELECT ?, ?, ?, name FROM preparation_names WHERE preparation_id = ? AND space_id = ?`,
        )
        .bind(id, userId, space, preparation.id, space),
    );
  }
  // Each copy is prepared from the copy of its original's current preparation (SPEC 3.8 rule 8).
  for (const geometry of geometryRows) {
    const current = preparationIds.get(geometry.current_preparation_id ?? "");
    if (current === undefined) continue;
    plan.statements.push(
      db
        .prepare("UPDATE geometries SET current_preparation_id = ? WHERE id = ? AND space_id = ?")
        .bind(current, geometryIds.get(geometry.id), space),
    );
  }
  const simulationIds = new Map<string, string>();
  for (const simulation of (simulations?.results ?? []) as Array<{
    id: string;
    geometry_id: string;
    preparation_id: string | null;
    spec: string;
  }>) {
    const id = crypto.randomUUID();
    const geometryId = geometryIds.get(simulation.geometry_id);
    if (geometryId === undefined) throw new Error(`Simulation ${simulation.id} is outside its geometry's project.`);
    simulationIds.set(simulation.id, id);
    // The spec names its geometry, whose face and body tags the copy keeps, and bonds Re-detect
    // found name the copy of their preparation (M20.13a).
    const original = JSON.parse(simulation.spec) as Record<string, unknown> & { bondDetection?: { preparationId: string } };
    const found = original.bondDetection;
    const spec = {
      ...original,
      geometryId,
      ...(found !== undefined && { bondDetection: { ...found, preparationId: preparationIds.get(found.preparationId) ?? found.preparationId } }),
    };
    plan.statements.push(
      db
        .prepare(
          `INSERT INTO simulations (id, owner_id, space_id, project_id, geometry_id, preparation_id, name, analysis_type, spec_version, spec, interface_mode)
           SELECT ?, owner_id, ?, ?, ?, ?, name, analysis_type, spec_version, ?, interface_mode FROM simulations WHERE id = ? AND space_id = ?`,
        )
        .bind(
          id,
          space,
          copy.id,
          geometryId,
          // The copy of its own preparation; none only for a simulation older code made, which the scheduled tick gives one.
          preparationIds.get(simulation.preparation_id ?? "") ?? null,
          JSON.stringify(spec),
          simulation.id,
          space,
        ),
    );
  }
  const viewIds = new Map<string, string>();
  for (const view of (views?.results ?? []) as Array<{ id: string; simulation_id: string }>) {
    const id = crypto.randomUUID();
    viewIds.set(view.id, id);
    plan.statements.push(
      db
        .prepare(
          `INSERT INTO views (id, owner_id, space_id, simulation_id, name, settings)
           SELECT ?, owner_id, ?, ?, name, settings FROM views WHERE id = ? AND space_id = ?`,
        )
        .bind(id, space, simulationIds.get(view.simulation_id), view.id, space),
    );
  }
  for (const saved of (options?.results ?? []) as Array<{ simulation_id: string; options: string }>) {
    const parsed = JSON.parse(saved.options) as { views?: string[] };
    const mapped = { ...parsed, views: (parsed.views ?? []).flatMap((id) => viewIds.get(id) ?? []) };
    plan.statements.push(
      db
        .prepare("INSERT INTO report_options (simulation_id, owner_id, space_id, options) VALUES (?, ?, ?, ?)")
        .bind(simulationIds.get(saved.simulation_id), userId, space, JSON.stringify(mapped)),
    );
  }
  return null;
}

/** Copies one R2 object to another key; nothing when there is none (an import that failed wrote none). */
async function copyFile(files: R2Bucket, from: string, to: string): Promise<void> {
  const object = await files.get(from);
  if (object === null) return;
  await files.put(to, object.body, { httpMetadata: object.httpMetadata, customMetadata: object.customMetadata });
}

/** Copies the files, then writes the rows in one batch; on a failure removes the copied files. */
async function carryOut(db: D1Database, files: R2Bucket, plan: Plan): Promise<void> {
  try {
    for (const { from, to } of plan.copies) await copyFile(files, from, to);
    await db.batch(plan.statements);
  } catch (error) {
    for (const { to } of plan.copies) await deletePrefix(files, to);
    throw error;
  }
}

/** Where a copy goes: the given folder, else the original's; it must be a folder outside the trash. */
async function targetFolder(
  db: D1Database,
  userId: string,
  given: string | null | undefined,
  original: string | null,
): Promise<string | null | "folderNotFound"> {
  const folderId = given === undefined ? original : given;
  if (folderId === null) return null;
  const folder = await getFolder(db, userId, folderId);
  return folder === null || folder.deletedAt !== null ? "folderNotFound" : folderId;
}

/** Duplicates one of the user's projects outside the trash. */
export async function duplicateProject(
  db: D1Database,
  files: R2Bucket,
  userId: string,
  projectId: string,
  options: { name?: string; folderId?: string | null },
): Promise<Project | DuplicateRefusal> {
  const source = await getProject(db, userId, projectId);
  if (source === null) return "notFound";
  if (source.deletedAt !== null) return "inTrash";
  const folderId = await targetFolder(db, userId, options.folderId, source.folderId);
  if (folderId === "folderNotFound") return folderId;
  const plan: Plan = { copies: [], statements: [], geometries: 0 };
  const id = crypto.randomUUID();
  const busy = await planProject(db, userId, source.id, { id, name: options.name ?? copyName(source.name), folderId }, plan);
  if (busy !== null) return busy;
  if (plan.geometries > MAX_DUPLICATED_GEOMETRIES) return "tooLarge";
  await carryOut(db, files, plan);
  return (await getProject(db, userId, id)) ?? "notFound";
}

/** Duplicates one of the user's folders outside the trash, with its folders and projects outside the trash. */
export async function duplicateFolder(
  db: D1Database,
  files: R2Bucket,
  userId: string,
  folderId: string,
  options: { name?: string; folderId?: string | null },
): Promise<Folder | DuplicateRefusal> {
  const source = await getFolder(db, userId, folderId);
  if (source === null) return "notFound";
  if (source.deletedAt !== null) return "inTrash";
  const parentId = await targetFolder(db, userId, options.folderId, source.parentId);
  if (parentId === "folderNotFound") return parentId;
  const space = scope(userId, "write");
  const { results: tree } = await db
    .prepare(
      `WITH RECURSIVE tree(id, depth) AS (
         SELECT id, 0 FROM folders WHERE id = ?1 AND space_id = ?2 AND deleted_at IS NULL
         UNION ALL SELECT f.id, tree.depth + 1 FROM folders f JOIN tree ON f.parent_id = tree.id
          WHERE f.space_id = ?2 AND f.deleted_at IS NULL
       ) SELECT folders.id, folders.parent_id, folders.name FROM tree JOIN folders ON folders.id = tree.id
          ORDER BY tree.depth, folders.created_at, folders.id`,
    )
    .bind(source.id, space)
    .all<{ id: string; parent_id: string | null; name: string }>();
  const plan: Plan = { copies: [], statements: [], geometries: 0 };
  const folderIds = new Map<string, string>();
  for (const folder of tree) {
    const id = crypto.randomUUID();
    const root = folder.id === source.id;
    folderIds.set(folder.id, id);
    plan.statements.push(
      db
        .prepare("INSERT INTO folders (id, owner_id, space_id, parent_id, name) VALUES (?, ?, ?, ?, ?)")
        .bind(
          id,
          userId,
          space,
          root ? parentId : (folderIds.get(folder.parent_id ?? "") ?? null),
          root ? (options.name ?? copyName(folder.name)) : folder.name,
        ),
    );
  }
  const { results: projects } = await db
    .prepare(
      `SELECT id, name, folder_id FROM projects
        WHERE space_id = ? AND deleted_at IS NULL AND folder_id IN (SELECT value FROM json_each(?))
        ORDER BY created_at, id`,
    )
    .bind(space, JSON.stringify([...folderIds.keys()]))
    .all<{ id: string; name: string; folder_id: string }>();
  for (const project of projects) {
    const copy = { id: crypto.randomUUID(), name: project.name, folderId: folderIds.get(project.folder_id) ?? null };
    if ((await planProject(db, userId, project.id, copy, plan)) !== null) return "busy";
  }
  if (plan.geometries > MAX_DUPLICATED_GEOMETRIES) return "tooLarge";
  await carryOut(db, files, plan);
  return (await getFolder(db, userId, folderIds.get(source.id) ?? "")) ?? "notFound";
}

/** A copy of an example: the new project, and its simulation and run, which the workbench opens. */
export interface ExampleCopy {
  project: Project;
  simulationId: string;
  runId: string;
}

/** Why an example was not copied: no such example on this server, or no such folder of the user's. */
export type ExampleCopyRefusal = "notFound" | "folderNotFound";

/** Everything of one example a copy is made from, read as the visitor. */
interface ExampleRecords {
  copiedFrom: RunCopiedFrom;
  project: Project;
  geometry: Geometry;
  simulation: Simulation;
  mesh: Mesh;
  run: Run;
}

/**
 * The example's records, read as the visitor, or null when the server holds no such example. As
 * for the visitor routes (routes/visit.ts), the catalogue's stored run must be a succeeded run of
 * the system space, with a result and of the simulation the catalogue names; and its geometry,
 * mesh and simulation must hang together, or the example answers as one that does not exist.
 */
async function exampleRecords(db: D1Database, exampleId: string): Promise<ExampleRecords | null> {
  const example = await getExample(db, exampleId);
  if (example === null) return null;
  const run = await getRun(db, VISITOR_ID, example.runId);
  if (run === null || run.status !== "succeeded" || run.result === null || run.simulationId !== example.simulationId) return null;
  const [simulation, geometry, mesh] = await Promise.all([
    getSimulation(db, VISITOR_ID, run.simulationId),
    getGeometry(db, VISITOR_ID, run.spec.geometryId),
    getMesh(db, VISITOR_ID, run.meshId),
  ]);
  if (simulation === null || geometry === null || mesh === null) return null;
  if (geometry.status !== "ready" || geometry.scaling === null || mesh.status !== "ready") return null;
  if (simulation.geometryId !== geometry.id || mesh.geometryId !== geometry.id) return null;
  const project = await getProject(db, VISITOR_ID, simulation.projectId);
  if (project === null || project.id !== geometry.projectId || project.deletedAt !== null) return null;
  return { copiedFrom: { exampleId: example.id, title: example.title }, project, geometry, simulation, mesh, run };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/**
 * Copies one of the server's examples into a new project of the user's own (M19.7c, ADR-184):
 * the example's geometry, the setup its stored run was solved with, the simulation's saved views
 * and report options, the mesh the run was solved on and the run, with its result, so the result
 * shows at once. The copy stores no file (M20.3e, SPEC 14.3, ADR-227): its records name the
 * example's files (db/storedFiles.ts), which the example's records hold and which never change,
 * since its geometry is used by its simulation, its mesh is ready and its run finished. The names
 * are worked out from the records read as the visitor, so no statement reads the system space and
 * writes the user's; nothing removes an example's file meanwhile, since only a project in the trash
 * past its retention period loses its files and an example's is outside the trash.
 *
 * The copied run says which example it came from (`copied_from`) and counts no solver time: no
 * solver ran for it, so it has no ledger entry, and its job is a no-op job recorded as already
 * finished, never queued and with no machine size, so the runs of a day, the Usage page and the
 * project's jobs leave it out by its type. The copy's setup is the stored run's frozen spec, so
 * that setup, mesh and run agree whatever later loads did to the example's simulation; the only
 * change to it is the id of the geometry it names, the copy's.
 *
 * Nothing of the example changes, and the copy depends on nothing of it: a later refresh of the
 * example, or its removal, leaves the copy as it is.
 */
export async function copyExample(
  db: D1Database,
  files: R2Bucket,
  userId: string,
  exampleId: string,
  options: { name?: string; folderId?: string | null },
): Promise<ExampleCopy | ExampleCopyRefusal> {
  const space = scope(userId, "write");
  if (space === NO_SPACE) return "notFound";
  const source = await exampleRecords(db, exampleId);
  if (source === null) return "notFound";
  const folderId = await targetFolder(db, userId, options.folderId, null);
  if (folderId === "folderNotFound") return folderId;
  const { project, geometry, simulation, mesh, run } = source;
  const [views, reportOptions, preparations] = await Promise.all([
    listViews(db, VISITOR_ID, simulation.id),
    getReportOptions(db, VISITOR_ID, simulation.id),
    listPreparations(db, VISITOR_ID, geometry.id),
  ]);

  const ids = {
    project: crypto.randomUUID(),
    geometry: crypto.randomUUID(),
    simulation: crypto.randomUUID(),
    mesh: crypto.randomUUID(),
    run: crypto.randomUUID(),
    job: crypto.randomUUID(),
  };
  // The stored run's frozen spec, on the copy's geometry, is the setup of the copy and of its run.
  const spec: SimulationSpec = { ...run.spec, geometryId: ids.geometry };
  // The example's classification lines (M21.1, ADR-286) are read on any run of its simulation, as
  // its saved views are, and a run's frozen spec holds none, so the copy's setup takes them from the
  // example's simulation; a line whose coordinate system the run's spec does not hold is left out.
  const systems = new Set((spec.coordinateSystems ?? []).map((system) => system.id));
  const lines = (simulation.spec.classificationLines ?? []).filter((line) => line.coordinateSystem === null || systems.has(line.coordinateSystem));
  const setup: SimulationSpec = lines.length > 0 ? { ...spec, classificationLines: lines } : spec;
  const hash = await meshSettingsHash({
    geometryId: ids.geometry,
    scaling: geometry.scaling ?? 1,
    size: mesh.size,
    order: mesh.order,
    local: mesh.local,
    ...mesh.set,
  });
  const viewIds = new Map(views.map((view) => [view.id, crypto.randomUUID()]));
  // The example geometry's preparations, numbered as they were; the copy's simulation is set up on
  // the copy of the example simulation's own (ADR-211).
  const preparationIds = new Map(preparations.map((preparation) => [preparation.id, crypto.randomUUID()]));

  // Where the example's files are, which the copy's records name. The run's are its own files
  // (its input, log, result files and any raw output still kept), never the reports or figures
  // stored beside them, whose records are not copied.
  const named = {
    step: geometryFileKey(geometry, "model.step"),
    geometry: geometry.filesAt ?? ownFolder("geometries", geometry.spaceId, geometry.id),
    mesh: mesh.filesAt ?? ownFolder("meshes", mesh.spaceId, mesh.id),
    run: run.filesAt ?? ownFolder("runs", run.spaceId, run.id),
    thumbnail: thumbnailFileKey(project),
  };

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO projects (id, owner_id, space_id, name, default_unit_system, folder_id, thumbnail_at, thumbnail_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ids.project,
        userId,
        space,
        options.name ?? source.copiedFrom.title,
        project.unitSystem,
        folderId,
        named.thumbnail === null ? null : project.thumbnailAt,
        named.thumbnail,
      ),
    db
      .prepare(
        `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, sha256, status, problem, declared_unit,
                                 detected_unit, unit_problem, reading_factor, confirmed_unit, scaling, body_count, face_count, size, bbox,
                                 step_key, files_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ids.geometry,
        userId,
        space,
        ids.project,
        geometry.name,
        geometry.sizeBytes,
        geometry.sha256,
        geometry.status,
        geometry.problem,
        geometry.declaredUnit,
        geometry.detectedUnit,
        geometry.unitProblem,
        geometry.readingFactor,
        geometry.confirmedUnit,
        geometry.scaling,
        geometry.bodyCount,
        geometry.faceCount,
        geometry.size,
        geometry.bbox === null ? null : JSON.stringify(geometry.bbox),
        named.step,
        named.geometry,
      ),
    // Made by no job of the user's, as the copied geometry was imported by none (ADR-211); one a
    // recipe made names the example's preparation's files (M20.3e).
    ...preparations.map((preparation) =>
      db
        .prepare(
          `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, folder, body_count, face_count, size, bbox, files_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          preparationIds.get(preparation.id),
          userId,
          space,
          ids.geometry,
          preparation.number,
          preparation.recipe === null ? null : JSON.stringify(preparation.recipe),
          preparation.folder,
          preparation.bodyCount,
          preparation.faceCount,
          preparation.size,
          preparation.bbox === null ? null : JSON.stringify(preparation.bbox),
          preparation.folder === null ? null : preparationFolderKey(geometry, { folder: preparation.folder, filesAt: preparation.filesAt }),
        ),
    ),
    // The copy is prepared from the copy of the example's current preparation (SPEC 3.8 rule 8).
    ...(geometry.currentPreparationId !== null && preparationIds.has(geometry.currentPreparationId)
      ? [
          db
            .prepare("UPDATE geometries SET current_preparation_id = ? WHERE id = ? AND space_id = ?")
            .bind(preparationIds.get(geometry.currentPreparationId), ids.geometry, space),
        ]
      : []),
    // A ready mesh made by no job of the user's: the copy's mesh, reused by a later mesh request of
    // the same settings on the copy's preparation as any mesh of theirs would be.
    db
      .prepare(
        `INSERT INTO meshes (id, owner_id, space_id, geometry_id, preparation_id, size, element_order, local_sizes, sizing_set, status,
                             node_count, element_count, quality, settings_hash, edge_count, job_id, files_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        ids.mesh,
        userId,
        space,
        ids.geometry,
        // The copy of the preparation the example's mesh was made from (ADR-223).
        preparationIds.get(mesh.preparationId ?? "") ?? null,
        JSON.stringify(mesh.size),
        mesh.order,
        JSON.stringify(mesh.local),
        sizingSetColumn(mesh.set),
        mesh.nodeCount,
        mesh.elementCount,
        mesh.quality === null ? null : JSON.stringify(mesh.quality),
        hash,
        mesh.edgeCount,
        named.mesh,
      ),
    db
      .prepare(
        `INSERT INTO simulations (id, owner_id, space_id, project_id, geometry_id, preparation_id, name, analysis_type, spec_version, spec, mesh_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ids.simulation,
        userId,
        space,
        ids.project,
        ids.geometry,
        preparationIds.get(simulation.preparationId ?? "") ?? null,
        simulation.name,
        spec.analysis,
        spec.version,
        JSON.stringify(setup),
        ids.mesh,
      ),
    // The run's mesh is the copy's chosen named mesh (M15.2), so the setup opens meshed.
    db
      .prepare("INSERT INTO simulation_meshes (simulation_id, owner_id, space_id, mesh_key, mesh_id) VALUES (?, ?, ?, ?, ?)")
      .bind(ids.simulation, userId, space, chosenMeshId(spec), ids.mesh),
    ...views.map((view) =>
      db
        .prepare("INSERT INTO views (id, owner_id, space_id, simulation_id, name, settings) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(viewIds.get(view.id), userId, space, ids.simulation, view.name, JSON.stringify(view.settings)),
    ),
    // The copy's run has a job, as every run has; a no-op one that never ran and used no machine.
    db
      .prepare(
        `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params, finished_at)
         VALUES (?, ?, ?, 'noop', ?, 'succeeded', ?, ${NOW})`,
      )
      .bind(ids.job, userId, space, ids.run, JSON.stringify({ copiedFrom: source.copiedFrom })),
    db
      .prepare(
        `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, result, job_id, finished_at, software,
                           files, estimate, raw_removed_at, copied_from, files_at, mesh_warnings_acknowledged, warnings_acknowledged)
         VALUES (?, ?, ?, ?, ?, ?, 'succeeded', ?, ?, ${NOW}, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ids.run,
        userId,
        space,
        ids.simulation,
        ids.mesh,
        JSON.stringify(spec),
        JSON.stringify(run.result),
        ids.job,
        JSON.stringify(run.software),
        JSON.stringify(run.files),
        run.estimate === null ? null : JSON.stringify(run.estimate),
        run.rawRemovedAt,
        JSON.stringify(source.copiedFrom),
        named.run,
        // The copy keeps what the example's own run recorded about its mesh's quality (M20.9a).
        run.mesh.warningsAcknowledged === true ? 1 : null,
        // And the Warnings before it that were acknowledged (M21.8, ADR-310).
        run.acknowledgedWarnings.length === 0 ? null : JSON.stringify(run.acknowledgedWarnings),
      ),
    // The solver log as the run's log panel reads it, in the chunks the solving worker sent.
    db
      .prepare(
        `INSERT INTO job_logs (job_id, seq, text)
         SELECT ?, job_logs.seq, job_logs.text FROM job_logs JOIN jobs ON jobs.id = job_logs.job_id
          WHERE job_logs.job_id = ? AND jobs.space_id = ?`,
      )
      .bind(ids.job, run.jobId, scope(VISITOR_ID, "read")),
  ];
  if (reportOptions !== null) {
    const options = { ...reportOptions.options, views: reportOptions.options.views.flatMap((id) => viewIds.get(id) ?? []) };
    statements.push(
      db
        .prepare("INSERT INTO report_options (simulation_id, owner_id, space_id, options) VALUES (?, ?, ?, ?)")
        .bind(ids.simulation, userId, space, JSON.stringify(options)),
    );
  }

  await carryOut(db, files, { copies: [], statements, geometries: 1 });
  // The storage sweep may have removed the example's raw output since it was read: the copy, which
  // names the same files, has then lost it too (db/storedFiles.ts, removeRawOutput).
  if (run.rawRemovedAt === null) {
    const now = await getRun(db, VISITOR_ID, run.id);
    if (now === null || now.rawRemovedAt !== null) {
      await db
        .prepare("UPDATE runs SET raw_removed_at = ? WHERE id = ? AND space_id = ? AND raw_removed_at IS NULL")
        .bind(now?.rawRemovedAt ?? new Date().toISOString(), ids.run, space)
        .run();
    }
  }
  const made = await getProject(db, userId, ids.project);
  if (made === null) throw new Error("Copying an example returned no project.");
  return { project: made, simulationId: ids.simulation, runId: ids.run };
}
