// SPDX-License-Identifier: AGPL-3.0-or-later
// The picture of each example (SPEC 13.4, ADR-173 reading 5, M19.6b): a file `picture.png` beside
// the example's model in packages/spec/samples/<folder>/, drawn from the example's saved view of
// its own stored result by a script of the browser tests (apps/web/e2e/pictures.e2e.ts) and
// committed. The build takes every such file in as an asset; an example is matched to its folder
// through the manifest, whose order (the tutorial plate first) is also the Examples tab's. A
// verification case's picture is beside the case (caseTexts.ts).

import manifest from "../../../../packages/spec/samples/manifest.json";

/** The file name of a picture in an example's folder. */
export const PICTURE_FILE = "picture.png";

// Every picture beside an example's model, by its path; the value is the URL the build gives it.
const files = import.meta.glob<string>("../../../../packages/spec/samples/*/picture.png", {
  eager: true,
  query: "?url",
  import: "default",
});

const byFolder = new Map(
  Object.entries(files).map(([path, url]) => [path.split("/").at(-2) ?? "", url] as const),
);

const folderOf = new Map(manifest.examples.map((example) => [example.id, example.folder] as const));

const order = new Map(manifest.examples.map((example, index) => [example.id, index] as const));

/**
 * The tutorial example (SPEC 13.9), written up in the user guide: the manifest's first, the plate
 * with a hole. The start page marks it "start here" for a new user (M19.14a).
 */
export const TUTORIAL_ID: string | null = manifest.examples[0]?.id ?? null;

/** An example's place in the manifest (the tutorial plate first), or after them all when it is not there. */
export function manifestPlace(exampleId: string): number {
  return order.get(exampleId) ?? manifest.examples.length;
}

/** The URL of an example's picture, or null when it has none. */
export function pictureUrl(exampleId: string): string | null {
  const folder = folderOf.get(exampleId);
  return folder === undefined ? null : (byFolder.get(folder) ?? null);
}
