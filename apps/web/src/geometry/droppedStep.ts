// SPDX-License-Identifier: AGPL-3.0-or-later
// A STEP file dropped on the page (M22.24): which files are taken, and the way of a file dropped on
// the start page into the workbench of the project it makes, whose Geometry panel uploads it as
// if it had been chosen there.

/** The files a STEP upload takes, as the file chooser names them. */
export const STEP_FILES = ".step,.stp";

/** Why the files dropped cannot be imported, or null for one file with a STEP file's name. */
export function dropProblem(files: readonly Pick<File, "name">[]): string | null {
  const [file, second] = files;
  if (file === undefined) return "Nothing was dropped. Drop a .step or .stp file.";
  if (second !== undefined) return `${files.length} files were dropped. Drop one STEP file at a time.`;
  if (!STEP_FILES.split(",").some((end) => file.name.toLowerCase().endsWith(end))) {
    return `${file.name} is not a STEP file. Drop a .step or .stp file, which every CAD program can export.`;
  }
  return null;
}

/** A project's title from its STEP file's name: the name without its ending. */
export function titleOf(file: Pick<File, "name">): string {
  return file.name.replace(/\.(step|stp)$/i, "").trim().slice(0, 120).trim();
}

// The start page and the workbench are two pages of one document: the file waits here between them.
let waiting: { projectId: string; file: File } | null = null;

/** Keeps a file for the project just made for it, until the project's workbench takes it. */
export function carryStep(projectId: string, file: File): void {
  waiting = { projectId, file };
}

/** The file kept for this project, once: null for any other project, and when it was taken. */
export function takeStep(projectId: string | undefined): File | null {
  if (waiting === null || waiting.projectId !== projectId) return null;
  const { file } = waiting;
  waiting = null;
  return file;
}
