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
//
// The blend block (M22.9, blendBlockMesh below) is drawn the same way, for Flood blends: a block
// whose corner is rounded by two fillets in a row and whose top end bulges as a cylinder split in
// three, which meets the sides at a corner and is no fillet.

import type { DisplayMesh } from "../src/viewer/displayMesh";
import type { ExpandFace } from "../src/viewer/expand";

const MM = 1e-3;
const H = 20;
/** Steps of a quarter turn: 22.5° each. */
const STEPS = 4;

type Point = [number, number];

/** A straight run or a quarter-circle fillet of the outline, in mm, with its face tag. */
type Run = { tag: number; points: Point[] };

function arc(centre: Point, radius: number, from: number, tag: number, sweep = 90, steps = STEPS): Run {
  const points: Point[] = [];
  for (let k = 0; k <= steps; k++) {
    const angle = ((from + (sweep * k) / steps) * Math.PI) / 180;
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

/** The top or bottom: a fan from a point inside over every outline point. */
function cap(tag: number, z: number, outline: readonly Run[] = OUTLINE, middle: Point = [20, 15]): Patch {
  const ring: Point[] = outline.flatMap((run) => run.points.slice(0, -1));
  const positions = [middle[0] * MM, middle[1] * MM, z * MM];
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
  ).map(([tag, mm2, radius]) => [
    tag,
    {
      tag,
      area: mm2 * MM * MM,
      bodies: [1],
      type: radius === null ? "plane" : "cylinder",
      gmshType: radius === null ? "Plane" : "Cylinder",
      ...(radius !== null && { radius: radius * MM }),
    },
  ]),
);

/*
 * The blend block (M22.9), 20 mm high like the filleted block, its outline counter-clockwise:
 *
 *   3 side y = 0, x 0 to 30                         plane
 *   4 fillet r 5 about (30, 5), -90° to -45°         cylinder, in three steps of 15°
 *   5 fillet r 10, -45° to 0°, tangent to 4 there    cylinder, in three steps of 15°; its centre
 *     lies on the line from 4's centre through the point they share, 5 mm further on
 *   6 side x = 36.46 (5's end), up to y = 30         plane
 *   7, 8, 9 the top end, one cylinder of radius 25 split in three, bulging up from (36.46, 30)
 *     to (0, 30), each piece in two steps of 15.6°: it meets 6 and 10 at a corner of 43.2°
 *  10 side x = 0, y 30 to 0                          plane; a square corner with 3
 *   1 bottom, 2 top
 *
 * As drawn, 3 meets 4, 4 meets 5 and 5 meets 6 smoothly (7.5°, 15° and 7.5°), 7, 8 and 9
 * continue each other (15.6°), and the bulge meets the sides at 51.0°. So 4 and 5 are blends,
 * each meeting two faces of another kind or radius smoothly; 7, 8 and 9 meet only each other
 * smoothly, the same cylinder past its splits, and are none.
 */
const SPLIT = 5 * Math.SQRT1_2;
const filletA = arc([30, 5], 5, -90, 4, 45, 3);
const filletB = arc([30 - SPLIT, 5 + SPLIT], 10, -45, 5, 45, 3);
const [rightX, rightY] = filletB.points.at(-1) as Point;
/** The bulge: radius 25 through (rightX, 30) and (0, 30), its centre below the chord's middle. */
const BULGE = 25;
const bulgeCentre: Point = [rightX / 2, 30 - Math.sqrt(BULGE ** 2 - (rightX / 2) ** 2)];
const bulgeFrom = (Math.atan2(30 - bulgeCentre[1], rightX - bulgeCentre[0]) * 180) / Math.PI;
const bulgeSweep = 180 - 2 * bulgeFrom;
const bulge = [7, 8, 9].map((tag, k) => arc(bulgeCentre, BULGE, bulgeFrom + (k * bulgeSweep) / 3, tag, bulgeSweep / 3, 2));
// The arcs' ends rounded alike, so each run starts at the very point the one before ends.
const atRun = (run: Run, k: number) => run.points.at(k) as Point;
const BLEND_OUTLINE: Run[] = [
  { tag: 3, points: [[0, 0], atRun(filletA, 0)] },
  filletA,
  { ...filletB, points: [atRun(filletA, -1), ...filletB.points.slice(1)] },
  { tag: 6, points: [[rightX, rightY], atRun(bulge[0] as Run, 0)] },
  ...bulge.map((run, k) => (k === 0 ? run : { ...run, points: [atRun(bulge[k - 1] as Run, -1), ...run.points.slice(1)] })),
  { tag: 10, points: [atRun(bulge[2] as Run, -1), [0, 0]] },
];

/** The blend block's display mesh. */
export function blendBlockMesh(): DisplayMesh {
  const patches = [cap(1, 0, BLEND_OUTLINE, [18, 15]), cap(2, H, BLEND_OUTLINE, [18, 15]), ...BLEND_OUTLINE.map(wall)].sort(
    (a, b) => a.tag - b.tag,
  );
  return meshOf(patches);
}

/** Every face of the blend block as topology.json lists it: one body, each cylinder its radius. */
export const BLEND_BLOCK_FACES: ReadonlyMap<number, ExpandFace> = new Map(
  (
    [
      [1, "plane", null],
      [2, "plane", null],
      [3, "plane", null],
      [4, "cylinder", 5],
      [5, "cylinder", 10],
      [6, "plane", null],
      [7, "cylinder", BULGE],
      [8, "cylinder", BULGE],
      [9, "cylinder", BULGE],
      [10, "plane", null],
    ] as const
  ).map(([tag, type, radius]) => [
    tag,
    {
      tag,
      // Areas do not take part in the blends; a nominal one each.
      area: 1e-4,
      bodies: [1],
      type,
      gmshType: type === "plane" ? "Plane" : "Cylinder",
      ...(radius !== null && { radius: radius * MM }),
    },
  ]),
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
