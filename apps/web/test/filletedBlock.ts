// SPDX-License-Identifier: AGPL-3.0-or-later
// A filleted block for the expand selection tests (M19.11c), drawn as the import's display mesh
// would draw it: each face its own vertices and triangles, a vertex on an edge the same point in
// both faces it bounds, curved faces in steps of 22.5° (16 to a full turn, as the import's
// display mesh follows curvature, ADR-023).
//
// The block is 40 mm along x, 30 mm along y and 20 mm high along z, its four vertical edges
// rounded: radius 5 mm at (0, 0), (40, 0) and (0, 30), radius 8 mm at (40, 30). Ten faces, tagged
// so they can be counted by hand:
//
//   1 bottom (z = 0), 2 top (z = 20): 1200 - (1 - pi/4) (3 x 25 + 64) mm² each
//   3 side y = 0  (x 5 to 35)  30 x 20 = 600 mm²
//   4 side x = 40 (y 5 to 22)  17 x 20 = 340 mm²
//   5 side y = 30 (x 5 to 32)  27 x 20 = 540 mm²
//   6 side x = 0  (y 5 to 25)  20 x 20 = 400 mm²
//   7 fillet at (40, 0),  r 5: pi/2 x 5 x 20 = 157.08 mm²
//   8 fillet at (40, 30), r 8: pi/2 x 8 x 20 = 251.33 mm²
//   9 fillet at (0, 30),  r 5: 157.08 mm²
//  10 fillet at (0, 0),   r 5: 157.08 mm²
//
// Around the block the sides and fillets follow each other 3, 7, 4, 8, 5, 9, 6, 10, each meeting
// the next along a vertical edge where they are tangent; every one of them meets the top and the
// bottom at a square edge.

import type { DisplayMesh } from "../src/viewer/displayMesh";
import type { ExpandFace } from "../src/viewer/expand";

const MM = 1e-3;
const H = 20;
/** Steps of a quarter turn: 22.5° each. */
const STEPS = 4;

type Point = [number, number];

/** A straight run or a quarter-circle fillet of the outline, in mm, with its face tag. */
type Run = { tag: number; points: Point[] };

function arc(centre: Point, radius: number, from: number, tag: number): Run {
  const points: Point[] = [];
  for (let k = 0; k <= STEPS; k++) {
    const angle = ((from + (90 * k) / STEPS) * Math.PI) / 180;
    // Rounded so the arc's ends are the very points the straight runs give.
    const at = (v: number) => Math.round(v * 1e9) / 1e9;
    points.push([at(centre[0] + radius * Math.cos(angle)), at(centre[1] + radius * Math.sin(angle))]);
  }
  return { tag, points };
}

/** The outline counter-clockwise from (5, 0), each run starting where the one before ends. */
const OUTLINE: Run[] = [
  { tag: 3, points: [[5, 0], [35, 0]] },
  arc([35, 5], 5, -90, 7),
  { tag: 4, points: [[40, 5], [40, 22]] },
  arc([32, 22], 8, 0, 8),
  { tag: 5, points: [[32, 30], [5, 30]] },
  arc([5, 25], 5, 90, 9),
  { tag: 6, points: [[0, 25], [0, 5]] },
  arc([5, 5], 5, 180, 10),
];

type Patch = { tag: number; positions: number[]; triangles: number[] };

/** A wall standing on the run: two triangles for each step, z from 0 to 20. */
function wall(run: Run): Patch {
  const positions: number[] = [];
  for (const [x, y] of run.points) positions.push(x * MM, y * MM, 0, x * MM, y * MM, H * MM);
  const triangles: number[] = [];
  for (let k = 0; k + 1 < run.points.length; k++) {
    const a = 2 * k;
    triangles.push(a, a + 2, a + 3, a, a + 3, a + 1);
  }
  return { tag: run.tag, positions, triangles };
}

/** The top or bottom: a fan from the block's middle over every outline point. */
function cap(tag: number, z: number): Patch {
  const ring: Point[] = OUTLINE.flatMap((run) => run.points.slice(0, -1));
  const positions = [20 * MM, 15 * MM, z * MM];
  for (const [x, y] of ring) positions.push(x * MM, y * MM, z * MM);
  const triangles: number[] = [];
  for (let k = 0; k < ring.length; k++) {
    const a = 1 + k;
    const b = 1 + ((k + 1) % ring.length);
    triangles.push(...(z === 0 ? [0, b, a] : [0, a, b]));
  }
  return { tag, positions, triangles };
}

/** The display mesh, with the faces named in `flipped` wound the other way. */
export function filletedBlockMesh(flipped: readonly number[] = []): DisplayMesh {
  const patches = [cap(1, 0), cap(2, H), ...OUTLINE.map(wall)].sort((a, b) => a.tag - b.tag);
  return meshOf(patches, flipped);
}

/** Display mesh arrays from patches, as the worker's write_display lays them out. */
export function meshOf(patches: readonly Patch[], flipped: readonly number[] = []): DisplayMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const faces: DisplayMesh["faces"] = [];
  for (const patch of patches) {
    const firstVertex = positions.length / 3;
    const firstTriangle = indices.length / 3;
    positions.push(...patch.positions);
    for (let t = 0; t < patch.triangles.length; t += 3) {
      const [a, b, c] = [patch.triangles[t] ?? 0, patch.triangles[t + 1] ?? 0, patch.triangles[t + 2] ?? 0];
      const corners = flipped.includes(patch.tag) ? [a, c, b] : [a, b, c];
      indices.push(...corners.map((v) => firstVertex + v));
    }
    faces.push({
      tag: patch.tag,
      firstVertex,
      vertexCount: patch.positions.length / 3,
      firstTriangle,
      triangleCount: patch.triangles.length / 3,
    });
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), faces };
}

const capArea = 1200 - (1 - Math.PI / 4) * (3 * 25 + 64);
const quarter = (radius: number) => (Math.PI / 2) * radius * H;

/**
 * The block's faces as topology.json lists them: area in m², one body, and each fillet's radius in
 * metres, as the import through the engine records a cylinder's (M20.2a; read by M20.10d).
 */
export const FILLETED_BLOCK_FACES: ReadonlyMap<number, ExpandFace> = new Map(
  (
    [
      [1, capArea, null],
      [2, capArea, null],
      [3, 600, null],
      [4, 340, null],
      [5, 540, null],
      [6, 400, null],
      [7, quarter(5), 5],
      [8, quarter(8), 8],
      [9, quarter(5), 5],
      [10, quarter(5), 5],
    ] as const
  ).map(([tag, mm2, radius]) => [tag, { tag, area: mm2 * MM * MM, bodies: [1], ...(radius !== null && { radius: radius * MM }) }]),
);

/** A display mesh as the bytes of display.bin (packages/spec/display-mesh.md), to serve it. */
export function displayBytes(mesh: DisplayMesh): ArrayBuffer {
  const vertices = mesh.positions.length / 3;
  const triangles = mesh.indices.length / 3;
  const buffer = new ArrayBuffer(20 + vertices * 12 + triangles * 12 + mesh.faces.length * 20);
  const view = new DataView(buffer);
  for (let k = 0; k < 4; k++) view.setUint8(k, "CFDM".charCodeAt(k));
  view.setUint32(4, 1, true);
  view.setUint32(8, vertices, true);
  view.setUint32(12, triangles, true);
  view.setUint32(16, mesh.faces.length, true);
  let at = 20;
  for (const p of mesh.positions) {
    view.setFloat32(at, p, true);
    at += 4;
  }
  for (const i of mesh.indices) {
    view.setUint32(at, i, true);
    at += 4;
  }
  for (const face of mesh.faces) {
    view.setInt32(at, face.tag, true);
    view.setUint32(at + 4, face.firstVertex, true);
    view.setUint32(at + 8, face.vertexCount, true);
    view.setUint32(at + 12, face.firstTriangle, true);
    view.setUint32(at + 16, face.triangleCount, true);
    at += 20;
  }
  return buffer;
}
