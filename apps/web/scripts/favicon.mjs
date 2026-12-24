// SPDX-License-Identifier: AGPL-3.0-or-later
// Draws public/favicon.ico from public/favicon.svg at 16, 32 and 48 px (M22.25). The app's own pages
// name the SVG; a browser tab that shows a file or an answer of the API in place of a page (a deck, a
// solver log, a picture) names no icon, and the browser then asks for /favicon.ico. Run it again
// after a change to the SVG, from apps/web: node scripts/favicon.mjs
//
// An ICO file is a header, an entry of 16 bytes for each picture and the pictures, here PNG files.

import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const SIZES = [16, 32, 48];
const folder = new URL("../public/", import.meta.url);
const svg = readFileSync(new URL("favicon.svg", folder), "utf8");

// An ICO cannot follow the browser's light or dark: the light drawing's blue reads on both.
const browser = await chromium.launch();
const page = await browser.newPage({ colorScheme: "light" });
const pictures = [];
for (const size of SIZES) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg.slice(svg.indexOf("<svg"))}`);
  pictures.push(await page.screenshot({ omitBackground: true }));
}
await browser.close();

const head = Buffer.alloc(6 + 16 * SIZES.length);
head.writeUInt16LE(1, 2); // an icon
head.writeUInt16LE(SIZES.length, 4);
let offset = head.length;
SIZES.forEach((size, at) => {
  const entry = 6 + 16 * at;
  head.writeUInt8(size, entry);
  head.writeUInt8(size, entry + 1);
  head.writeUInt16LE(1, entry + 4); // colour planes
  head.writeUInt16LE(32, entry + 6); // bits per pixel
  head.writeUInt32LE(pictures[at].length, entry + 8);
  head.writeUInt32LE(offset, entry + 12);
  offset += pictures[at].length;
});
writeFileSync(new URL("favicon.ico", folder), Buffer.concat([head, ...pictures]));
