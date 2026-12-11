// SPDX-License-Identifier: AGPL-3.0-or-later
// The threshold filter (M17.3, ADR-143): the elements of a run's volume mesh whose value lies in
// a range, drawn as their outer surface, so a region of high stress shows as solid lumps inside
// the see-through model. An element's value is the mean of its corner nodes' values. The faces
// between neighbouring elements are found once per mesh; each new range then only checks the
// elements. A 10-node element's face is drawn as four triangles through its mid-edge nodes, so
// it follows the curved mesh; a 20-node hexahedron's face (M20.7b, ADR-220) as six, as the
// result reader draws the outer surface (ADR-216): a triangle at each corner and the middle
// quadrilateral split along its shorter diagonal. Display only: the values are the run's own at
// the nodes. A mesh may mix tetrahedra and 20-node hexahedra, body by body.

import { HEX_FACES, hexMid, type VolumeMesh } from "./section";

/** Each tetrahedron's four faces as corner positions in Gmsh's node numbering, ordered so the
 * face's normal by the right-hand rule points away from the fourth corner, out of the element. */
const FACES = [
  [0, 2, 1, 3],
  [0, 1, 3, 2],
  [0, 3, 2, 1],
  [1, 2, 3, 0],
] as const;

/** Each hexahedron face's eight nodes: its corners going round outwards (HEX_FACES), then the
 * mid-edge nodes between corners 1-2, 2-3, 3-4 and 4-1 of that turn. */
const HEX_FACE_NODES = HEX_FACES.map((face) => [...face, ...face.map((a, i) => hexMid(a, face[(i + 1) % 4] ?? 0))]);

/** The mid-edge node of each corner pair of a 10-node tetrahedron, in Gmsh's numbering. */
function midNode(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo === 0) return hi === 1 ? 4 : hi === 2 ? 6 : 7;
  if (lo === 1) return hi === 2 ? 5 : 9;
  return 8;
}

/** Faces and corners of an element with `nodes` nodes: a hexahedron's 6 and 8, a tetrahedron's 4. */
const facesOf = (nodes: number) => (nodes === 20 ? 6 : 4);
const cornersOf = (nodes: number) => (nodes === 20 ? 8 : 4);

/**
 * The element across each face: `across[first[e] + f]` is the element sharing face f of element
 * e, or -1 on the outside of the mesh. Faces are matched by their corner nodes, three for a
 * tetrahedron's face, four for a hexahedron's.
 */
export type Neighbours = { first: Uint32Array; across: Int32Array };

export function faceNeighbours(mesh: VolumeMesh): Neighbours {
  const { elements, elementCount, nodeCount, start } = mesh;
  const first = new Uint32Array(elementCount + 1);
  for (let e = 0; e < elementCount; e++) first[e + 1] = (first[e] ?? 0) + facesOf((start[e + 1] ?? 0) - (start[e] ?? 0));
  const count = first[elementCount] ?? 0;
  // Each face's corners, smallest first, as two numbers that sort as the corners do: a
  // triangle's (x, y, z) as z·N + y and x; a quadrilateral's (w, x, y, z) as z·N + y and
  // N² + x·N + w, which no triangle's second number reaches (N² + N² stays below 2^53 for any
  // mesh a browser can hold).
  const high = new Float64Array(count);
  const low = new Float64Array(count);
  const element = new Uint32Array(count);
  const corners = [0, 0, 0, 0];
  for (let e = 0; e < elementCount; e++) {
    const base = start[e] ?? 0;
    const hex = (start[e + 1] ?? 0) - base === 20;
    const faces = hex ? HEX_FACES : FACES;
    const size = hex ? 4 : 3;
    for (let f = 0; f < faces.length; f++) {
      const face = faces[f] ?? FACES[0];
      for (let i = 0; i < size; i++) corners[i] = elements[base + (face[i] ?? 0)] ?? 0;
      const sorted = corners.slice(0, size).sort((p, q) => p - q);
      const slot = (first[e] ?? 0) + f;
      element[slot] = e;
      if (hex) {
        const [w = 0, x = 0, y = 0, z = 0] = sorted;
        high[slot] = z * nodeCount + y;
        low[slot] = nodeCount * nodeCount + x * nodeCount + w;
      } else {
        const [x = 0, y = 0, z = 0] = sorted;
        high[slot] = z * nodeCount + y;
        low[slot] = x;
      }
    }
  }
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((i, j) => (high[i] ?? 0) - (high[j] ?? 0) || (low[i] ?? 0) - (low[j] ?? 0));
  const across = new Int32Array(count).fill(-1);
  for (let k = 0; k + 1 < count; k++) {
    const i = order[k] ?? 0;
    const j = order[k + 1] ?? 0;
    if (high[i] === high[j] && low[i] === low[j]) {
      across[i] = element[j] ?? -1;
      across[j] = element[i] ?? -1;
      k++;
    }
  }
  return { first, across };
}

/** What the threshold draws: triangles over mesh nodes, as vertices each naming its node. */
export type ThresholdSurface = {
  /** The mesh node of each vertex. */
  nodes: Uint32Array;
  /** Three vertex indices per triangle, counter-clockwise seen from outside. */
  triangles: Uint32Array;
  /** The elements kept, and those that could be (not on a hidden body). */
  elementsKept: number;
  elementsShown: number;
};

/** The mean of each element's corner nodes' values: four for a tetrahedron, eight for a hexahedron. */
export function elementValues(mesh: VolumeMesh, nodeValues: ArrayLike<number>): Float32Array {
  const { start, elements } = mesh;
  const out = new Float32Array(mesh.elementCount);
  for (let e = 0; e < mesh.elementCount; e++) {
    const base = start[e] ?? 0;
    const corners = cornersOf((start[e + 1] ?? 0) - base);
    let sum = 0;
    for (let k = 0; k < corners; k++) sum += nodeValues[elements[base + k] ?? 0] ?? 0;
    out[e] = sum / corners;
  }
  return out;
}

const distance2 = (p: Float64Array, a: number, b: number) =>
  ((p[3 * a] ?? 0) - (p[3 * b] ?? 0)) ** 2 +
  ((p[3 * a + 1] ?? 0) - (p[3 * b + 1] ?? 0)) ** 2 +
  ((p[3 * a + 2] ?? 0) - (p[3 * b + 2] ?? 0)) ** 2;

/**
 * The outer surface of the elements whose value lies from `min` to `max`, both included,
 * leaving out hidden bodies: each face of a kept element whose neighbour is not kept.
 */
export function thresholdSurface(
  mesh: VolumeMesh,
  neighbours: Neighbours,
  values: Float32Array,
  min: number,
  max: number,
  hiddenBodies: ReadonlySet<number> = new Set(),
): ThresholdSurface {
  const { start, positions } = mesh;
  const kept = new Uint8Array(mesh.elementCount);
  const hidden = new Uint8Array(mesh.elementCount);
  for (const body of mesh.bodies) {
    if (hiddenBodies.has(body.tag)) hidden.fill(1, body.firstElement, body.firstElement + body.elementCount);
  }
  let elementsKept = 0;
  let elementsShown = 0;
  for (let e = 0; e < mesh.elementCount; e++) {
    if (hidden[e] === 1) continue;
    elementsShown++;
    const value = values[e] ?? 0;
    if (value >= min && value <= max) {
      kept[e] = 1;
      elementsKept++;
    }
  }
  const vertexOf = new Map<number, number>();
  const nodes: number[] = [];
  const triangles: number[] = [];
  const vertex = (node: number) => {
    let v = vertexOf.get(node);
    if (v === undefined) {
      v = nodes.length;
      vertexOf.set(node, v);
      nodes.push(node);
    }
    return v;
  };
  for (let e = 0; e < mesh.elementCount; e++) {
    if (kept[e] !== 1) continue;
    const base = start[e] ?? 0;
    const npe = (start[e + 1] ?? 0) - base;
    const node = (k: number) => mesh.elements[base + k] ?? 0;
    for (let f = 0; f < facesOf(npe); f++) {
      const across = neighbours.across[(neighbours.first[e] ?? 0) + f] ?? -1;
      if (across >= 0 && kept[across] === 1) continue;
      if (npe === 20) {
        const [a = 0, b = 0, c = 0, d = 0, ab = 0, bc = 0, cd = 0, da = 0] = (HEX_FACE_NODES[f] ?? []).map(node);
        const [va, vb, vc, vd, vab, vbc, vcd, vda] = [a, b, c, d, ab, bc, cd, da].map(vertex) as number[];
        triangles.push(va ?? 0, vab ?? 0, vda ?? 0, vab ?? 0, vb ?? 0, vbc ?? 0, vbc ?? 0, vc ?? 0, vcd ?? 0, vcd ?? 0, vd ?? 0, vda ?? 0);
        // The middle along its shorter diagonal, ab to cd on a tie, as the outer surface is drawn.
        if (distance2(positions, bc, da) < distance2(positions, ab, cd)) {
          triangles.push(vab ?? 0, vbc ?? 0, vda ?? 0, vbc ?? 0, vcd ?? 0, vda ?? 0);
        } else {
          triangles.push(vab ?? 0, vbc ?? 0, vcd ?? 0, vab ?? 0, vcd ?? 0, vda ?? 0);
        }
        continue;
      }
      const [a, b, c] = FACES[f] ?? FACES[0];
      if (npe === 4) {
        triangles.push(vertex(node(a)), vertex(node(b)), vertex(node(c)));
        continue;
      }
      const ab = vertex(node(midNode(a, b)));
      const bc = vertex(node(midNode(b, c)));
      const ca = vertex(node(midNode(c, a)));
      const va = vertex(node(a));
      const vb = vertex(node(b));
      const vc = vertex(node(c));
      triangles.push(va, ab, ca, ab, vb, bc, ca, bc, vc, ab, bc, ca);
    }
  }
  return { nodes: Uint32Array.from(nodes), triangles: Uint32Array.from(triangles), elementsKept, elementsShown };
}
