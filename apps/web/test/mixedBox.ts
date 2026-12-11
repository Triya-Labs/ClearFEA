// SPDX-License-Identifier: AGPL-3.0-or-later
// Hand-built meshes that mix 20-node hexahedra and 10-node tetrahedra (M20.7b, ADR-220), written
// as a version 3 mesh.bin (packages/spec/volume-mesh.md) with no faces, edges or interfaces:
// body 1 a box of hexahedra, body 2 (when asked) a box of tetrahedra beside it, six to a cube
// round its diagonal, each body with nodes of its own. Every node, corner and mid-edge, is put
// where `place` takes its position in the straight boxes, so a curved model has its mid-edge
// nodes on the curve. Used by the hexahedra tests and the measurement (bench/section-bench.ts).
// No imports, so Node can run the measurement straight from the TypeScript source.

type Point = [number, number, number];

/** Gmsh's hexahedron corners in the unit cube, and its mid-edge nodes 8 + k on edge k. */
const HEX_CORNERS: readonly Point[] = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];
const HEX_EDGES = [
  [0, 1],
  [0, 3],
  [0, 4],
  [1, 2],
  [1, 5],
  [2, 3],
  [2, 6],
  [3, 7],
  [4, 5],
  [4, 7],
  [5, 6],
  [6, 7],
] as const;

/** The six tetrahedra of a cube, by corner (bit 0 = x, bit 1 = y, bit 2 = z), and Gmsh's
 * mid-edge nodes of a 10-node tetrahedron: edges (0,1), (1,2), (2,0), (3,0), (3,2), (3,1). */
const CUBE_TETS = [
  [0, 1, 3, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 6, 4, 7],
  [0, 4, 5, 7],
  [0, 5, 1, 7],
] as const;
const TET_EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [3, 0],
  [3, 2],
  [3, 1],
] as const;

export type Box = { divisions: Point; size: Point; origin?: Point };

export type MixedOptions = {
  hex: Box;
  tet?: Box;
  place?: (p: Point) => Point;
  /** Node numbers are given in this order when set: node k of the straight build is node
   * `renumber[k]` in the file (the tests number nodes differently to try each split). */
  renumber?: (count: number) => number[];
};

/** The nodes and elements of one body, corner grid and shared mid-edge nodes. */
function body(box: Box, hex: boolean, positions: number[]): number[] {
  const [nx, ny, nz] = box.divisions;
  const [sx, sy, sz] = box.size;
  const [ox, oy, oz] = box.origin ?? [0, 0, 0];
  const corner = new Map<string, number>();
  const at = (i: number, j: number, k: number): number => {
    const key = `${i},${j},${k}`;
    let n = corner.get(key);
    if (n === undefined) {
      n = positions.length / 3;
      corner.set(key, n);
      positions.push(ox + (sx * i) / nx, oy + (sy * j) / ny, oz + (sz * k) / nz);
    }
    return n;
  };
  const mid = new Map<string, number>();
  const midNode = (a: number, b: number): number => {
    const key = `${Math.min(a, b)},${Math.max(a, b)}`;
    let m = mid.get(key);
    if (m === undefined) {
      m = positions.length / 3;
      mid.set(key, m);
      for (let x = 0; x < 3; x++) positions.push(((positions[3 * a + x] ?? 0) + (positions[3 * b + x] ?? 0)) / 2);
    }
    return m;
  };
  const elements: number[] = [];
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (hex) {
          const corners = HEX_CORNERS.map(([a, b, c]) => at(i + a, j + b, k + c));
          elements.push(...corners, ...HEX_EDGES.map(([a, b]) => midNode(corners[a] ?? 0, corners[b] ?? 0)));
        } else {
          const cube = (bits: number) => at(i + (bits & 1), j + ((bits >> 1) & 1), k + ((bits >> 2) & 1));
          for (const tet of CUBE_TETS) {
            const corners = tet.map(cube);
            elements.push(...corners, ...TET_EDGES.map(([a, b]) => midNode(corners[a] ?? 0, corners[b] ?? 0)));
          }
        }
      }
    }
  }
  return elements;
}

/** The mesh as mesh.bin version 3 bytes: body 1 of 20-node hexahedra, body 2 of 10-node tetrahedra. */
export function mixedMesh(options: MixedOptions): ArrayBuffer {
  const positions: number[] = [];
  const hexElements = body(options.hex, true, positions);
  const tetElements = options.tet === undefined ? [] : body(options.tet, false, positions);
  const nodeCount = positions.length / 3;
  const place = options.place ?? ((p: Point) => p);
  const placed = new Float64Array(3 * nodeCount);
  const renumber = options.renumber?.(nodeCount) ?? Array.from({ length: nodeCount }, (_, k) => k);
  for (let n = 0; n < nodeCount; n++) {
    const p = place([positions[3 * n] ?? 0, positions[3 * n + 1] ?? 0, positions[3 * n + 2] ?? 0]);
    placed.set(p, 3 * (renumber[n] ?? 0));
  }
  const elements = [...hexElements, ...tetElements].map((n) => renumber[n] ?? 0);
  const hexCount = hexElements.length / 20;
  const tetCount = tetElements.length / 10;
  const blocks = [[1, 4, 20, 0, hexCount]];
  if (tetCount > 0) blocks.push([2, 2, 10, hexCount, tetCount]);
  const elementsStart = 48 + nodeCount * 24;
  const blocksStart = elementsStart + elements.length * 4;
  const buffer = new ArrayBuffer(blocksStart + blocks.length * 20);
  const view = new DataView(buffer);
  for (let i = 0; i < 4; i++) view.setUint8(i, "CFVM".charCodeAt(i));
  [3, 2, nodeCount, hexCount + tetCount, elements.length, blocks.length, 0, 0, 0, 0, 0].forEach((v, i) => {
    view.setUint32(4 + 4 * i, v, true);
  });
  new Float64Array(buffer, 48, nodeCount * 3).set(placed);
  new Uint32Array(buffer, elementsStart, elements.length).set(elements);
  blocks.forEach((row, k) => {
    row.forEach((v, i) => {
      view.setUint32(blocksStart + 20 * k + 4 * i, v, true);
    });
  });
  return buffer;
}
