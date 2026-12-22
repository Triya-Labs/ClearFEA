// SPDX-License-Identifier: AGPL-3.0-or-later
// The user guide's pictures on the docs page (M24.29, ADR-391): the files of docs/images/guide,
// which E-15 takes from the running workbench (ADR-207). The build takes each in as an asset, as
// it does the examples' pictures. pictureSizes.json holds their sizes, so that the page keeps
// each picture's room before it has loaded and a heading under it stays where a link found it;
// test/docsBook.test.ts holds the sizes to the files, and writes them again with
// CLEARFEA_WRITE_RECORDS=1.

import type { PictureFile } from "../home/markdown";
import sizes from "./pictureSizes.json";

const files = import.meta.glob<string>("../../../../docs/images/guide/*.jpg", { eager: true, query: "?url", import: "default" });

const byName = new Map(Object.entries(files).map(([path, url]) => [path.split("/").at(-1) ?? "", url] as const));

const sizeOf: ReadonlyMap<string, { width: number; height: number }> = new Map(Object.entries(sizes));

/** The picture a guide's image link names, "images/guide/12-mesh.jpg", or null when there is none. */
export function guidePicture(target: string): PictureFile | null {
  const name = /^images\/guide\/([^/]+)$/.exec(target)?.[1] ?? "";
  const url = byName.get(name);
  const size = sizeOf.get(name);
  return url === undefined || size === undefined ? null : { url, ...size };
}
