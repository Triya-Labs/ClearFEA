// SPDX-License-Identifier: AGPL-3.0-or-later
// The addresses of the docs page (SPEC 18.6; M24.29, ADR-391): /app/docs is its first page and
// /app/docs/<chapter> a chapter, with a heading's anchor after #. It is under /app so that every
// server that serves the workbench serves it too, whatever stands at the site's root. This file
// holds addresses alone, not the guide's text, so the workbench links the page without loading it.

export const DOCS_PATH = "/app/docs";

/** The chapter drawn from docs/LIMITATIONS.md. */
export const LIMITATIONS_CHAPTER = "known-limitations";
/** The chapter drawn from the command registry. */
export const COMMANDS_CHAPTER = "command-reference";

/** The address of a chapter, or of a heading in it: "mesh", "mesh#mesh-method". */
export function docsPath(place: string): string {
  return `${DOCS_PATH}/${place}`;
}

/** The known limitations, which Help opens (M24.5). */
export const LIMITATIONS_PATH = docsPath(LIMITATIONS_CHAPTER);

const CHAPTER = /^\/app\/docs(?:\/([a-z0-9-]*))?\/?$/;

/** The chapter an address names, "" for the first page, or null when it is not one of the docs page's. */
export function docsChapterOf(pathname: string): string | null {
  const match = CHAPTER.exec(pathname);
  return match === null ? null : (match[1] ?? "");
}
