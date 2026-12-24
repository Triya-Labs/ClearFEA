// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/project.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/project.schema.json";
import { validator } from "../validate";

/**
 * A project or folder name. Spaces at either end are removed; an empty name is refused.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "Name".
 */
export type Name = string;
/**
 * A project's description. Spaces at either end are removed; an empty one is kept as none.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "Description".
 */
export type Description = string;

/**
 * Wire shapes of the project and folder routes (docs/ARCHITECTURE.md section 4, ADR-038, ADR-114, ADR-124). Each user has projects, at the top of their home or in folders; a deleted project or folder goes to the trash and is purged after the trash retention period. Times are ISO 8601 UTC. Each message is a definition under $defs.
 */
export interface Project {
  [k: string]: unknown;
}
/**
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectView".
 */
export interface ProjectView {
  id: string;
  name: string;
  /**
   * What the project is for, as given in the new-project dialog (SPEC 13.8, ADR-188); null when none was given.
   */
  description: string | null;
  /**
   * Id of a unit system in packages/spec/units.json: the unit every quantity field offers first and the unit results are shown in.
   */
  unitSystem: string;
  /**
   * The folder holding the project; null at the top of the home.
   */
  folderId: string | null;
  /**
   * When the project went to the trash; null outside it.
   */
  deletedAt: string | null;
  lastOpenedAt: string | null;
  /**
   * When the viewer last stored the project's thumbnail; null for none.
   */
  thumbnailAt: string | null;
  createdAt: string;
  updatedAt: string;
}
/**
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "FolderView".
 */
export interface FolderView {
  id: string;
  name: string;
  /**
   * The folder holding this one; null at the top of the home.
   */
  parentId: string | null;
  /**
   * When the folder went to the trash; null outside it.
   */
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
/**
 * Answer to GET and PATCH /api/project, and to the routes under /api/projects that act on one project.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectResponse".
 */
export interface ProjectResponse {
  project: ProjectView;
}
/**
 * Answer to the routes under /api/folders that act on one folder.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "FolderResponse".
 */
export interface FolderResponse {
  folder: FolderView;
}
/**
 * Answer to GET /api/projects: every folder and project of the user, those in the trash included (deletedAt set). An item in the trash is shown at the top of the trash when its folder is outside the trash or went there at a different time; the rest went with that folder and come back with it. Each is purged trashRetentionDays after its deletedAt.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "HomeResponse".
 */
export interface HomeResponse {
  folders: FolderView[];
  projects: ProjectView[];
  trashRetentionDays: number;
}
/**
 * Body of PATCH /api/project. The unit system must be one units.json lists.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectUpdate".
 */
export interface ProjectUpdate {
  unitSystem: string;
}
/**
 * Body of POST /api/projects: a new, empty project, at the top of the home (folderId null or left out) or in a folder outside the trash, as the new-project dialog makes it (SPEC 13.8, ADR-188). description is left out or empty for none; unitSystem, one units.json lists, is left out for the unit system of the user's profile.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectCreate".
 */
export interface ProjectCreate {
  name: Name;
  folderId?: string | null;
  description?: Description;
  unitSystem?: string;
}
/**
 * Body of PATCH /api/projects/{id}: rename it, move it (folderId null for the top of the home), or set its unit system. At least one; a project in the trash is restored first.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectChange".
 */
export interface ProjectChange {
  name?: Name;
  folderId?: string | null;
  unitSystem?: string;
}
/**
 * Body of POST /api/folders: a new folder at the top of the home (parentId null or left out) or inside a folder outside the trash.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "FolderCreate".
 */
export interface FolderCreate {
  name: Name;
  parentId?: string | null;
}
/**
 * Body of PATCH /api/folders/{id}: rename it or move it (parentId null for the top of the home, never into itself or a folder inside it). At least one; a folder in the trash is restored first.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "FolderChange".
 */
export interface FolderChange {
  name?: Name;
  parentId?: string | null;
}
/**
 * Body of POST /api/projects/{id}/duplicate and POST /api/folders/{id}/duplicate, which may be empty: the copy's name (default: the original's with " (copy)") and where it goes (default: beside the original). The copy holds the geometries and simulation setups, not meshes, runs or reports.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "DuplicateRequest".
 */
export interface DuplicateRequest {
  name?: Name;
  folderId?: string | null;
}
/**
 * Answer to POST /api/projects/examples/{exampleId}/copy (HTTP 201), whose body is a DuplicateRequest that may be empty (default name: the example's title; default place: the top of the home). The new project is the signed-in user's own and holds the example's geometry, its setup with its saved views and report options, the mesh its stored run was solved on and that run, copied without solving (M19.7c, SPEC 13.4 visitor mode item 3, 14.3). simulationId and runId name the copy's simulation and run, so the workbench can open the result at once.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ExampleCopyResponse".
 */
export interface ExampleCopyResponse {
  project: ProjectView;
  simulationId: string;
  runId: string;
}
/**
 * A geometry of the project, as the project page lists it (SPEC 13.8, M19.5b). Its preparations join with M20.3.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectPageGeometry".
 */
export interface ProjectPageGeometry {
  id: string;
  /**
   * The STEP file's name as uploaded.
   */
  name: string;
  /**
   * The geometry's state, as GeometryStatus of geometry.schema.json names it.
   */
  status: "importing" | "needs_unit" | "unconfirmed" | "ready" | "failed" | "cancelled";
  sizeBytes: number;
  bodyCount: number | null;
  faceCount: number | null;
  /**
   * When it was uploaded.
   */
  createdAt: string;
}
/**
 * A simulation of the project, as the project page lists it.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectPageSimulation".
 */
export interface ProjectPageSimulation {
  id: string;
  name: string;
  geometryId: string;
  /**
   * The analysis type of its setup, as AnalysisType of simulation.schema.json names it.
   */
  analysis: "linear_static" | "steady_thermal" | "thermal_stress" | "modal";
  runCount: number;
  createdAt: string;
  updatedAt: string;
}
/**
 * A row of the project page's runs table (SPEC 13.8): name, state, lane, duration and solver time used.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectPageRun".
 */
export interface ProjectPageRun {
  id: string;
  simulationId: string;
  simulationName: string;
  /**
   * Its number in its simulation, 1 for the first; with the simulation's name it is the run's name.
   */
  number: number;
  /**
   * As RunStatus of simulation.schema.json names it.
   */
  status: "solving" | "succeeded" | "failed" | "cancelled" | "stopped";
  /**
   * The lane its solve job is queued in, as UsageLane of usage.schema.json names it (SPEC 10.4; M23.2a, ADR-368): quick or standard; a run queued before M23.2a, or copied from an example, standard.
   */
  lane: "quick" | "standard";
  queuedAt: string;
  /**
   * When a worker took its solve job; null while it waits, and for a run copied from an example.
   */
  startedAt: string | null;
  finishedAt: string | null;
  /**
   * Whole seconds from startedAt to its end; null until both are known.
   */
  durationSeconds: number | null;
  /**
   * The solver time it used, in whole seconds, as the usage ledger counts it: 0 when nothing was counted (a fault in ClearFEA, a cancel before the start, a return); null while it solves and for a run copied from an example, which used none.
   */
  solverSeconds: number | null;
  /**
   * The example the run was copied from (M19.7c); null for a run solved here.
   */
  copiedFrom: null | {
    exampleId: string;
    title: string;
  };
}
/**
 * The latest report asked for of one of the project's runs. Once it has succeeded its DOCX is GET /api/runs/{runId}/report/docx and its PDF GET /api/runs/{runId}/report/pdf.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectPageReport".
 */
export interface ProjectPageReport {
  id: string;
  runId: string;
  simulationId: string;
  simulationName: string;
  runNumber: number;
  /**
   * As ReportStatus of report.schema.json names it.
   */
  status: "queued" | "making" | "succeeded" | "failed";
  sizeBytes: number | null;
  pdfSizeBytes: number | null;
  createdAt: string;
  finishedAt: string | null;
}
/**
 * A run of the project with an active read-only share link (M8.7). The link itself is shown only when it is made: the server keeps no more than its token's hash.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectPageShareLink".
 */
export interface ProjectPageShareLink {
  runId: string;
  simulationId: string;
  simulationName: string;
  runNumber: number;
  /**
   * When the active link was made.
   */
  createdAt: string;
}
/**
 * One line of the project page's activity log, read from the records the server already keeps (ADR-173 reading 7, ADR-198): no separate trail is written. project_created, geometry_uploaded, simulation_created, mesh_started, run_started, run_copied (a run copied from an example, M19.7c, which was never solved), report_asked and share_link_made happen when the record is made; mesh_finished, run_finished and report_finished when its job ends, with how it ended in status.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectActivity".
 */
export interface ProjectActivity {
  at: string;
  kind:
    | "project_created"
    | "geometry_uploaded"
    | "simulation_created"
    | "mesh_started"
    | "mesh_finished"
    | "run_started"
    | "run_finished"
    | "run_copied"
    | "report_asked"
    | "report_finished"
    | "share_link_made";
  /**
   * What it happened to, in words: the project's or a geometry's or simulation's name, or the simulation's name and the run's number.
   */
  label: string;
  /**
   * How a job ended, for the three kinds that end one; null for the rest.
   */
  status: "succeeded" | "failed" | "cancelled" | "stopped" | null;
  geometryId: string | null;
  simulationId: string | null;
  runId: string | null;
}
/**
 * Answer to GET /api/projects/{id}/page: the project page of SPEC 13.8 (M19.5b, ADR-198), for the project's owner only. Geometries and simulations oldest first; runs, reports, share links and the activity log newest first. The activity log holds at most the 200 newest lines.
 *
 * This interface was referenced by `Project`'s JSON-Schema
 * via the `definition` "ProjectPageResponse".
 */
export interface ProjectPageResponse {
  project: ProjectView;
  geometries: ProjectPageGeometry[];
  simulations: ProjectPageSimulation[];
  runs: ProjectPageRun[];
  reports: ProjectPageReport[];
  shareLinks: ProjectPageShareLink[];
  /**
   * @maxItems 200
   */
  activity: ProjectActivity[];
}

export const validateName = validator<Name>(schema, "Name");
export const validateProjectView = validator<ProjectView>(schema, "ProjectView");
export const validateFolderView = validator<FolderView>(schema, "FolderView");
export const validateProjectResponse = validator<ProjectResponse>(schema, "ProjectResponse");
export const validateFolderResponse = validator<FolderResponse>(schema, "FolderResponse");
export const validateHomeResponse = validator<HomeResponse>(schema, "HomeResponse");
export const validateProjectUpdate = validator<ProjectUpdate>(schema, "ProjectUpdate");
export const validateDescription = validator<Description>(schema, "Description");
export const validateProjectCreate = validator<ProjectCreate>(schema, "ProjectCreate");
export const validateProjectChange = validator<ProjectChange>(schema, "ProjectChange");
export const validateFolderCreate = validator<FolderCreate>(schema, "FolderCreate");
export const validateFolderChange = validator<FolderChange>(schema, "FolderChange");
export const validateDuplicateRequest = validator<DuplicateRequest>(schema, "DuplicateRequest");
export const validateExampleCopyResponse = validator<ExampleCopyResponse>(schema, "ExampleCopyResponse");
export const validateProjectPageGeometry = validator<ProjectPageGeometry>(schema, "ProjectPageGeometry");
export const validateProjectPageSimulation = validator<ProjectPageSimulation>(schema, "ProjectPageSimulation");
export const validateProjectPageRun = validator<ProjectPageRun>(schema, "ProjectPageRun");
export const validateProjectPageReport = validator<ProjectPageReport>(schema, "ProjectPageReport");
export const validateProjectPageShareLink = validator<ProjectPageShareLink>(schema, "ProjectPageShareLink");
export const validateProjectActivity = validator<ProjectActivity>(schema, "ProjectActivity");
export const validateProjectPageResponse = validator<ProjectPageResponse>(schema, "ProjectPageResponse");
