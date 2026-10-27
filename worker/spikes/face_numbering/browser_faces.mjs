// SPDX-License-Identifier: AGPL-3.0-or-later
// M16.4 spike: the faces of a STEP file as the browser's preview numbers them (occt-import-js
// 0.0.23, as apps/web/src/geometry/stepPreview.ts reads it): one line of JSON with each face's
// area, centroid and box in metres, in the browser's order, from 1.
//
//     node browser_faces.mjs FILE.step
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../../apps/web/package.json", import.meta.url));
const occt = await require("occt-import-js")();
const result = occt.ReadStepFile(new Uint8Array(readFileSync(process.argv[2])), { linearUnit: "meter" });
if (!result.success) {
  console.log(JSON.stringify({ success: false, faces: [] }));
  process.exit(0);
}
const faces = [];
for (const mesh of result.meshes) {
  const p = mesh.attributes.position.array;
  const index = mesh.index.array;
  for (const face of mesh.brep_faces) {
    let area = 0;
    const centroid = [0, 0, 0];
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let t = face.first; t <= face.last; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((i) => p[3 * index[3 * t + k] + i]));
      const u = [0, 1, 2].map((i) => b[i] - a[i]);
      const v = [0, 1, 2].map((i) => c[i] - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const piece = Math.hypot(...n) / 2;
      area += piece;
      for (let i = 0; i < 3; i++) {
        centroid[i] += (piece * (a[i] + b[i] + c[i])) / 3;
        for (const q of [a, b, c]) {
          lo[i] = Math.min(lo[i], q[i]);
          hi[i] = Math.max(hi[i], q[i]);
        }
      }
    }
    faces.push({ area, centroid: centroid.map((c) => c / area), bbox: [...lo, ...hi] });
  }
}
console.log(JSON.stringify({ success: true, bodies: result.meshes.length, faces }));
