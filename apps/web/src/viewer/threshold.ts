// SPDX-License-Identifier: AGPL-3.0-or-later
// The threshold filter (M17.3, ADR-143): the elements of a run's volume mesh whose value lies in
// a range, drawn as their outer surface, so a region of high stress shows as solid lumps inside
// the see-through model. An element's value is the mean of its corner nodes' values. The faces
// between neighbouring elements are found once per mesh; each new range then only checks the
// elements. A 10-node element's face is drawn as four triangles through its mid-edge nodes, so
// it follows the curved mesh. Display only: the values are the run's own at the nodes. Every
// element is a tetrahedron: a mesh of any version (1 to 3) reaches here only through
// parseVolumeMesh, which refuses a block of hexahedra until M20.7b (ADR-212).

import type { VolumeMesh } from "./section";

/** Each element's four faces as corner positions in Gmsh's node numbering, ordered so the face's
 * normal by the right-hand rule points away from the fourth corner, out of the element. */
const FACES = [
  [0, 2, 1, 3],
  [0, 1, 3, 2],
  [0, 3, 2, 1],
  [1, 2, 3, 0],
] as const;

/** The mid-edge node of each corner pair of a 10-node element, in Gmsh's numbering. */
function midNode(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo === 0) return hi === 1 ? 4 : hi === 2 ? 6 : 7;
  if (lo === 1) return hi === 2 ? 5 : 9;
  return 8;
}

/**
 * The element across each face: entry 4e + f is the element sharing face f of element e, or -1
 * on the outside of the mesh. Faces are matched by their three corner nodes.
 */
export function faceNeighbours(mesh: VolumeMesh): Int32Array {
  const { elements, elementCount, nodeCount } = mesh;
  const npe = mesh.order === 1 ? 4 : 10;
  const count = elementCount * 4;
  // Each face's corners, smallest first, as two numbers that sort as the triple does.
  const high = new Float64Array(count);
  const low = new Float64Array(count);
  for (let e = 0; e < elementCount; e++) {
    for (let f = 0; f < 4; f++) {
      const face = FACES[f] ?? FACES[0];
      const a = elements[e * npe + face[0]] ?? 0;
      const b = elements[e * npe + face[1]] ?? 0;
      const c = elements[e * npe + face[2]] ?? 0;
      const [x, y, z] = [a, b, c].sort((p, q) => p - q) as [number, number, number];
      high[4 * e + f] = z * nodeCount + y;
      low[4 * e + f] = x;
    }
  }
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((i, j) => (high[i] ?? 0) - (high[j] ?? 0) || (low[i] ?? 0) - (low[j] ?? 0));
  const neighbours = new Int32Array(count).fill(-1);
  for (let k = 0; k + 1 < count; k++) {
    const i = order[k] ?? 0;
    const j = order[k + 1] ?? 0;
    if (high[i] === high[j] && low[i] === low[j]) {
      neighbours[i] = Math.floor(j / 4);
      neighbours[j] = Math.floor(i / 4);
      k++;
    }
  }
  return neighbours;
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

/** The mean of each element's corner nodes' values. */
export function elementValues(mesh: VolumeMesh, nodeValues: ArrayLike<number>): Float32Array {
  const npe = mesh.order === 1 ? 4 : 10;
  const out = new Float32Array(mesh.elementCount);
  for (let e = 0; e < mesh.elementCount; e++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += nodeValues[mesh.elements[e * npe + k] ?? 0] ?? 0;
    out[e] = sum / 4;
  }
  return out;
}

/**
 * The outer surface of the elements whose value lies from `min` to `max`, both included,
 * leaving out hidden bodies: each face of a kept element whose neighbour is not kept.
 */
export function thresholdSurface(
  mesh: VolumeMesh,
  neighbours: Int32Array,
  values: Float32Array,
  min: number,
  max: number,
  hiddenBodies: ReadonlySet<number> = new Set(),
): ThresholdSurface {
  const npe = mesh.order === 1 ? 4 : 10;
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
  const node = (e: number, k: number) => mesh.elements[e * npe + k] ?? 0;
  for (let e = 0; e < mesh.elementCount; e++) {
    if (kept[e] !== 1) continue;
    for (let f = 0; f < 4; f++) {
      const across = neighbours[4 * e + f] ?? -1;
      if (across >= 0 && kept[across] === 1) continue;
      const [a, b, c] = FACES[f] ?? FACES[0];
      if (npe === 4) {
        triangles.push(vertex(node(e, a)), vertex(node(e, b)), vertex(node(e, c)));
        continue;
      }
      const ab = vertex(node(e, midNode(a, b)));
      const bc = vertex(node(e, midNode(b, c)));
      const ca = vertex(node(e, midNode(c, a)));
      const va = vertex(node(e, a));
      const vb = vertex(node(e, b));
      const vc = vertex(node(e, c));
      triangles.push(va, ab, ca, ab, vb, bc, ca, bc, vc, ab, bc, ca);
    }
  }
  return { nodes: Uint32Array.from(nodes), triangles: Uint32Array.from(triangles), elementsKept, elementsShown };
}
