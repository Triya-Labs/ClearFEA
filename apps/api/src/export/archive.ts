// SPDX-License-Identifier: AGPL-3.0-or-later
// The data download with its files (M24.4, SPEC 14.5, ADR-278): one ZIP archive of everything the
// user owns. records.json is the records download (DataExport, routes/profile.ts); beside it a
// folder per project holds its files as the records name them, each where a person looks for it
// (a geometry's STEP file in the geometry's folder, a run's deck, results and reports in the run's),
// the setup of each simulation and run and the recipe of each preparation as JSON, and a README that
// says what is where. A file the records name is in the archive however it is stored, once for each
// record that names it, as the storage figure counts it (db/storedFiles.ts `namedFiles`).
//
// The layout is worked out here from the records alone (`archiveLayout`, pure); the route reads the
// files and streams the archive (`archiveEntries`, packages/spec/src/zip.ts).

import type { DataExport, ZipEntry } from "@clearfea/spec";
import { deletedUpTo } from "../db/runNumber";
import type { StoredNamedFile } from "../db/storedFiles";

type Row = Record<string, unknown>;

/** A table of the records download, row by row. */
function rows(table: object[]): Row[] {
  return table as Row[];
}

/** A text column of a record, or null. */
function text(row: Row, column: string): string | null {
  const value = row[column];
  return typeof value === "string" ? value : null;
}

/**
 * A record's name as a folder's: spaces, tabs and line ends gathered into one space, characters
 * no common system takes in a file name made "_", cut to 60 characters, never empty, never ending
 * in a dot or a space.
 */
export function folderName(name: string | null): string {
  const cleaned = (name ?? "")
    .replace(/\s+/g, " ")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out.
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_")
    .trim()
    .slice(0, 60)
    .replace(/[. ]+$/, "");
  return cleaned === "" ? "Untitled" : cleaned;
}

/** A record's folder: its name and the first eight characters of its id, which tell two of a name apart. */
function recordFolder(name: string | null, id: string): string {
  return `${folderName(name)} (${id.slice(0, 8)})`;
}

/** One entry of the archive, before it is read: a stored file, or text written for the archive. */
export type PlannedEntry = { path: string; file: StoredNamedFile } | { path: string; text: string };

/** Where each record's folder is in the archive, worked out from the records. */
interface Folders {
  project: Map<string, string>;
  geometry: Map<string, string>;
  /** By geometry, the folder of each preparation's own files below the geometry's (its `folder`), and where it goes. */
  preparation: Map<string, Map<string, string>>;
  mesh: Map<string, string>;
  simulation: Map<string, string>;
  run: Map<string, string>;
}

const OTHER = "other";

function foldersOf(records: DataExport): Folders {
  const project = new Map<string, string>();
  for (const row of rows(records.projects)) {
    const id = text(row, "id");
    if (id !== null) project.set(id, `projects/${recordFolder(text(row, "name"), id)}`);
  }
  const under = (projectId: string | null) => (projectId === null ? undefined : project.get(projectId)) ?? OTHER;
  const geometry = new Map<string, string>();
  for (const row of rows(records.geometries)) {
    const id = text(row, "id");
    if (id !== null) geometry.set(id, `${under(text(row, "project_id"))}/geometries/${recordFolder(text(row, "name"), id)}`);
  }
  const preparation = new Map<string, Map<string, string>>();
  for (const row of rows(records.preparations)) {
    const geometryId = text(row, "geometry_id");
    const folder = text(row, "folder");
    if (geometryId === null || folder === null) continue;
    const number = typeof row.number === "number" ? row.number : null;
    const named = preparation.get(geometryId) ?? new Map<string, string>();
    named.set(folder, `preparations/${number === null ? folderName(folder) : `Preparation ${number}`}`);
    preparation.set(geometryId, named);
  }
  const mesh = new Map<string, string>();
  for (const row of rows(records.meshes)) {
    const id = text(row, "id");
    if (id === null) continue;
    const geometryId = text(row, "geometry_id");
    mesh.set(id, `${(geometryId === null ? undefined : geometry.get(geometryId)) ?? OTHER}/meshes/Mesh (${id.slice(0, 8)})`);
  }
  const simulation = new Map<string, string>();
  const deleted = new Map<string, unknown>();
  for (const row of rows(records.simulations)) {
    const id = text(row, "id");
    if (id === null) continue;
    deleted.set(id, row.deleted_runs);
    simulation.set(id, `${under(text(row, "project_id"))}/simulations/${recordFolder(text(row, "name"), id)}`);
  }
  // Runs are numbered within their simulation in the order they were made, those deleted since
  // counted too, as the workbench numbers them (db/runNumber.ts).
  const run = new Map<string, string>();
  const counted = new Map<string, number>();
  const runs = [...rows(records.runs)].sort((a, b) => {
    const at = (text(a, "created_at") ?? "").localeCompare(text(b, "created_at") ?? "");
    return at !== 0 ? at : (text(a, "id") ?? "").localeCompare(text(b, "id") ?? "");
  });
  for (const row of runs) {
    const id = text(row, "id");
    const simulationId = text(row, "simulation_id");
    if (id === null) continue;
    const kept = (simulationId === null ? 0 : (counted.get(simulationId) ?? 0)) + 1;
    if (simulationId !== null) counted.set(simulationId, kept);
    const number = kept + (simulationId === null ? 0 : deletedUpTo(deleted.get(simulationId), text(row, "created_at") ?? ""));
    const parent = (simulationId === null ? undefined : simulation.get(simulationId)) ?? OTHER;
    run.set(id, `${parent}/runs/Run ${number} (${id.slice(0, 8)})`);
  }
  return { project, geometry, preparation, mesh, simulation, run };
}

/** Where a file the records name goes, from the key it has below the user's own folder. */
function pathOf(key: string, folders: Folders): string {
  const [area, id, ...rest] = key.split("/");
  const tail = rest.join("/");
  if (area === "profile" && key === "profile/picture") return "account/picture";
  if (area === "report" && key === "report/logo") return "account/report logo";
  if (id === undefined || tail === "") return `${OTHER}/${key}`;
  if (area === "projects") {
    const folder = folders.project.get(id);
    if (folder !== undefined) return `${folder}/${tail}`;
  }
  if (area === "geometries") {
    const folder = folders.geometry.get(id);
    if (folder !== undefined) {
      for (const [own, named] of folders.preparation.get(id) ?? []) {
        if (tail.startsWith(`${own}/`)) return `${folder}/${named}/${tail.slice(own.length + 1)}`;
      }
      return `${folder}/${tail}`;
    }
  }
  if (area === "meshes") {
    const folder = folders.mesh.get(id);
    if (folder !== undefined) return `${folder}/${tail}`;
  }
  if (area === "runs") {
    const folder = folders.run.get(id);
    if (folder !== undefined) return `${folder}/${tail}`;
  }
  return `${OTHER}/${key}`;
}

/** A record's JSON column as a file of its own, or null when the column holds none. */
function jsonFile(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** The README at the top of the archive: what is where. */
export function readme(exportedAt: string): string {
  return [
    `Your data from ClearFEA, downloaded ${exportedAt.slice(0, 16).replace("T", " ")} UTC.`,
    "",
    "records.json  Every record ClearFEA keeps about you, table by table, in SI units as stored.",
    "              Its \"files\" list names every stored file below, by the key ClearFEA keeps it under.",
    "projects/     A folder for each project, named after it, with the first 8 characters of its id:",
    "  thumbnail.png                     the project's picture on the start page",
    "  geometries/<geometry>/            the STEP file you uploaded (model.step) and what the import",
    "                                    made of it: the topology (topology.json) and the display mesh",
    "    preparations/Preparation <n>/   a preparation's recipe (recipe.json) and its model and files",
    "    meshes/Mesh (<id>)/             a mesh: mesh.bin, ClearFEA's own format (export a mesh as",
    "                                    MSH, VTK, UNV or BDF from the Mesh tab), and its quality files",
    "  simulations/<simulation>/         the setup as stored (setup.json)",
    "    runs/Run <n> (<id>)/            the setup the run was started with (setup.json), the solver's",
    "                                    input deck (deck.inp) and log (solver.log), CalculiX's own",
    "                                    results (results.frd, results.dat) while they are kept, the",
    "                                    files the results viewer reads (.bin), and the reports",
    "account/      Your picture and your report logo, if you uploaded them.",
    "other/        Files your records name that belong to no project.",
    "",
    "A copy of an example, or a project duplicated, holds the files of what it was made from, so",
    "the same file may be here more than once.",
    "",
  ].join("\n");
}

/**
 * Every entry of the archive, in order: the README, records.json, then project by project the
 * JSON written for the archive and the stored files. A path taken twice (two records whose names
 * and ids' first characters agree) takes the record's whole key instead.
 */
export function archiveLayout(records: DataExport, files: StoredNamedFile[]): PlannedEntry[] {
  const folders = foldersOf(records);
  const entries: PlannedEntry[] = [
    { path: "README.txt", text: readme(records.exportedAt) },
    { path: "records.json", text: `${JSON.stringify(records, null, 2)}\n` },
  ];
  const taken = new Set(entries.map((entry) => entry.path));
  const add = (entry: PlannedEntry, fallback: string) => {
    const path = taken.has(entry.path) ? fallback : entry.path;
    taken.add(path);
    entries.push({ ...entry, path });
  };
  for (const row of rows(records.simulations)) {
    const id = text(row, "id");
    const json = jsonFile(row.spec);
    if (id !== null && json !== null) add({ path: `${folders.simulation.get(id)}/setup.json`, text: json }, `${OTHER}/simulations/${id}/setup.json`);
  }
  for (const row of rows(records.runs)) {
    const id = text(row, "id");
    const json = jsonFile(row.spec);
    if (id !== null && json !== null) add({ path: `${folders.run.get(id)}/setup.json`, text: json }, `${OTHER}/runs/${id}/setup.json`);
  }
  for (const row of rows(records.preparations)) {
    const id = text(row, "id");
    const geometryId = text(row, "geometry_id");
    const json = jsonFile(row.recipe);
    if (id === null || geometryId === null || json === null) continue;
    const geometry = folders.geometry.get(geometryId) ?? `${OTHER}/geometries/${geometryId}`;
    const number = typeof row.number === "number" ? row.number : null;
    const own = text(row, "folder");
    const named = own === null ? undefined : folders.preparation.get(geometryId)?.get(own);
    const folder = named ?? `preparations/${number === null ? id : `Preparation ${number}`}`;
    add({ path: `${geometry}/${folder}/recipe.json`, text: json }, `${OTHER}/preparations/${id}/recipe.json`);
  }
  const sorted = [...files].sort((a, b) => a.key.localeCompare(b.key));
  for (const file of sorted) add({ path: pathOf(file.key, folders), file }, `${OTHER}/${file.key}`);
  return entries;
}

/** The extension a picture or logo is given in the archive, from the type it was stored with. */
function extensionOf(contentType: string | undefined): string {
  if (contentType === "image/png") return ".png";
  if (contentType === "image/jpeg") return ".jpg";
  return "";
}

/**
 * The archive's entries read from the file store, one at a time as the archive is sent, under a
 * folder named `top`. A file gone since the layout was worked out (removed by the storage sweep,
 * or with its record meanwhile) is left out.
 */
export async function* archiveEntries(files: R2Bucket, top: string, layout: PlannedEntry[], at: Date): AsyncGenerator<ZipEntry> {
  const encoder = new TextEncoder();
  for (const entry of layout) {
    if ("text" in entry) {
      yield { path: `${top}/${entry.path}`, modified: at, content: encoder.encode(entry.text) };
      continue;
    }
    const object = await files.get(entry.file.stored);
    if (object === null) continue;
    const extension = entry.path.startsWith("account/") ? extensionOf(object.httpMetadata?.contentType) : "";
    // A file stored in another space's folder (M20.3e) is dated by the download, not by when it was
    // stored there: that time would tell the user someone else held the same file before them.
    const own = entry.file.stored.endsWith(`/${entry.file.key}`);
    yield {
      path: `${top}/${entry.path}${extension}`,
      modified: own ? object.uploaded : at,
      content: { stream: object.body, size: object.size },
    };
  }
}
