// SPDX-License-Identifier: AGPL-3.0-or-later
// The write-up of each verification case and acceptance case (SPEC 19.6, M21.6, ADR-301): the
// `reference.md` in its folder of verification/cases or verification/acceptance, which says what
// the case checks, where each reference value comes from and, under Convergence, the case on a
// finer mesh. The build takes each file in as a chunk of its own, read when its case's page
// opens; a case is matched to its folder by the folder's name, which starts with the case's id
// (V-01-thick-cylinder is V-01). As the examples' pictures (pictures.ts), the words are the
// repository's own and travel with the web app; the server holds each case's stored run.
//
// The card of a case on the start page's Verification tab (M25.12, ADR-389) has two more files of
// that folder: `picture.png`, drawn from the case's stored result by a script of the browser tests
// (apps/web/e2e/casePictures.e2e.ts) and committed, and `summary.txt`, what the case is in at most
// 200 characters. A case without them has a card with an icon and the server's own line.

const files = import.meta.glob<string>("../../../../verification/{cases,acceptance}/*/reference.md", {
  query: "?raw",
  import: "default",
});

const byFolder = new Map(Object.entries(files).map(([path, load]) => [path.split("/").at(-2) ?? "", load] as const));

const pictures = import.meta.glob<string>("../../../../verification/{cases,acceptance}/*/picture.png", {
  eager: true,
  query: "?url",
  import: "default",
});

const summaries = import.meta.glob<string>("../../../../verification/{cases,acceptance}/*/summary.txt", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** The value of the file that stands in the folder of the case with this id, or null when there is none. */
function ofCase(all: Record<string, string>, id: string): string | null {
  for (const [path, value] of Object.entries(all)) if (path.split("/").at(-2)?.startsWith(`${id}-`)) return value;
  return null;
}

/** The URL of a case's picture, or null when it has none. */
export function casePictureUrl(id: string): string | null {
  return ofCase(pictures, id);
}

/** What a case is, in a line or two, or null when the web app has no words for it. */
export function caseSummary(id: string): string | null {
  return ofCase(summaries, id)?.trim() || null;
}

/** The folder of a case's write-up, or null when the web app has none for that id. */
export function caseFolder(id: string): string | null {
  for (const folder of byFolder.keys()) if (folder.startsWith(`${id}-`)) return folder;
  return null;
}

/** A case's write-up as the repository holds it, or null when the web app has none. */
export async function caseText(id: string): Promise<string | null> {
  const folder = caseFolder(id);
  const load = folder === null ? undefined : byFolder.get(folder);
  return load === undefined ? null : load();
}

/** The row of a convergence table that says whether a mesh's other checks were met. */
const OTHER_ROWS = /^\|\s*Other rows of the case\s*\|/;

/**
 * A write-up as its case's page shows it: without its first heading, which names the file (the
 * page has its own), and without the row of each convergence table that grades the case's other
 * checks, since the page gives numbers and never a verdict (SPEC 19.6, 1.6).
 */
export function pageText(text: string): string {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first >= 0 && /^#\s/.test(lines[first] ?? "")) lines.splice(first, 1);
  return lines.filter((line) => !OTHER_ROWS.test(line)).join("\n");
}
