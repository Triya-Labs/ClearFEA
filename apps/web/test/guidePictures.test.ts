// SPDX-License-Identifier: AGPL-3.0-or-later
// The user guide's pictures and headings (SPEC 18.6, M19.14b, ADR-207). Every picture the guide
// shows is one that E-15 takes on every `make e2e` (apps/web/e2e/e15-user-guide.e2e.ts, the walk
// through the tutorial, and e15-guide-tools.e2e.ts, the other tools; M24.29): the guide's image
// links, the list in apps/web/e2e/guidePictures.ts, the calls in E-15 and the files in
// docs/images/guide/ are the same set. No two headings of the guide give the same anchor, so
// every help link of the settings panels (panelContract.test.tsx) lands on one heading.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDE_PICTURE_TYPE, GUIDE_PICTURES } from "../e2e/guidePictures";

const ROOT = join(import.meta.dirname, "../../..");
const guide = readFileSync(join(ROOT, "docs/USER_GUIDE.md"), "utf8");
const listed = GUIDE_PICTURES.map((name) => `${name}.${GUIDE_PICTURE_TYPE}`);

/** The anchors GitHub gives the guide's headings, in order. */
const anchors = guide
  .split("\n")
  .map((line) => /^#{1,6}\s+(.*)$/.exec(line)?.[1])
  .filter((heading): heading is string => heading !== undefined)
  .map((heading) =>
    heading
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s/g, "-"),
  );

describe("the user guide's pictures", () => {
  it("shows exactly the pictures E-15 takes, in their order", () => {
    const shown = [...guide.matchAll(/!\[[^\]]*\]\(images\/guide\/([^)]+)\)/g)].map((match) => match[1]);
    expect(shown).toEqual(listed);
  });

  it("shows no picture from anywhere else", () => {
    const images = [...guide.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1]);
    expect(images.filter((path) => !path?.startsWith("images/guide/"))).toEqual([]);
  });

  it("has every picture in docs/images/guide and nothing else there", () => {
    const files = readdirSync(join(ROOT, "docs/images/guide")).sort();
    expect(files).toEqual([...listed].sort());
  });

  it("takes every picture in E-15, each once", () => {
    const test = ["e15-user-guide", "e15-guide-tools"].map((name) => readFileSync(join(ROOT, `apps/web/e2e/${name}.e2e.ts`), "utf8")).join("\n");
    const taken = [...test.matchAll(/picture\(page, "([^"]+)"/g)].map((match) => match[1]).sort();
    expect(taken).toEqual([...GUIDE_PICTURES].sort());
  });
});

describe("the user guide's headings", () => {
  it("gives every heading its own anchor", () => {
    expect(anchors.filter((anchor, index) => anchors.indexOf(anchor) !== index)).toEqual([]);
  });

  it("links its contents to its own headings", () => {
    const links = [...guide.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1]);
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((link) => !anchors.includes(link ?? ""))).toEqual([]);
  });

  it("no longer speaks of a closed beta", () => {
    expect(guide).not.toMatch(/closed beta/i);
  });
});
