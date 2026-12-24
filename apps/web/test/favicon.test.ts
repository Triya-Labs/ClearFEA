// SPDX-License-Identifier: AGPL-3.0-or-later
// The browser tab's icon (M22.16, M22.25): the app's pages name favicon.svg, and a tab that shows a
// file or an answer in place of a page asks for /favicon.ico, which holds it at three sizes. After a
// change to the SVG, `node scripts/favicon.mjs` in apps/web draws the other again.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const app = join(import.meta.dirname, "..");
const PNG = "89504e470d0a1a0a";

describe("the tab's icon", () => {
  it("is favicon.svg on every page of the app", () => {
    expect(readFileSync(join(app, "index.html"), "utf8")).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    expect(readFileSync(join(app, "public/favicon.svg"), "utf8")).toContain("<svg ");
  });

  it("is favicon.ico, at 16, 32 and 48 px, for a tab that shows no page", () => {
    const ico = readFileSync(join(app, "public/favicon.ico"));
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]);
    const pictures = Array.from({ length: ico.readUInt16LE(4) }, (_, at) => {
      const entry = 6 + 16 * at;
      const offset = ico.readUInt32LE(entry + 12);
      const png = ico.subarray(offset, offset + ico.readUInt32LE(entry + 8));
      expect(png.subarray(0, 8).toString("hex")).toBe(PNG);
      // The size the entry names is the picture's own.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([ico[entry], ico[entry + 1]]);
      return ico[entry];
    });
    expect(pictures).toEqual([16, 32, 48]);
  });
});
