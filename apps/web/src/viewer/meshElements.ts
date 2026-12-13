// SPDX-License-Identifier: AGPL-3.0-or-later
// The elements the mesh's quality views draw (SPEC 4.4, 4.11, 13.3; M20.9c, ADR-245): which
// elements are kept (a view's elements, those on the near side of a section cut, none of a hidden
// body), and the outer surface of the kept ones, each face with vertices of its own so that an
// element is drawn in one colour, and its element edges as lines. A face is drawn where the
// element across it is not kept, as the threshold does (threshold.ts): a 10-node face as four
// triangles through its mid-edge nodes, a 20-node hexahedron's as six. Pure.

import type { Plane, VolumeMesh } from "./section";
import { HEX_FACES, hexMid } from "./section";
import type { Neighbours } from "./threshold";

/** Each tetrahedron's faces by their corners, as threshold.ts orders them (outwards). */
const TET_FACES = [
  [0, 2, 1],
  [0, 1, 3],
  [0, 3, 2],
  [1, 2, 3],
] as const;

/** The mid-edge node of a 10-node tetrahedron between two corners, in Gmsh's numbering. */
function tetMid(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo === 0) return hi === 1 ? 4 : hi === 2 ? 6 : 7;
  if (lo === 1) return hi === 2 ? 5 : 9;
  return 8;
}

const cornersOf = (nodes: number) => (nodes === 20 || nodes === 8 ? 8 : 4);

/** The middle of an element's corners and the farthest corner from it, in metres. */
export function elementSphere(mesh: Pick<VolumeMesh, "positions" | "elements" | "start">, element: number): { centre: [number, number, number]; radius: number } {
  const base = mesh.start[element] ?? 0;
  const corners = cornersOf((mesh.start[element + 1] ?? 0) - base);
  const centre: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < corners; k++) {
    const n = mesh.elements[base + k] ?? 0;
    for (let i = 0; i < 3; i++) centre[i] = (centre[i] ?? 0) + (mesh.positions[3 * n + i] ?? 0) / corners;
  }
  let radius = 0;
  for (let k = 0; k < corners; k++) {
    const n = mesh.elements[base + k] ?? 0;
    const d = Math.hypot(...[0, 1, 2].map((i) => (mesh.positions[3 * n + i] ?? 0) - (centre[i] ?? 0)));
    radius = Math.max(radius, d);
  }
  return { centre, radius };
}

/** The sphere around a set of elements' corners (an isolated set framed in the view); null for none. */
export function elementsSphere(
  mesh: Pick<VolumeMesh, "positions" | "elements" | "start" | "elementCount">,
  elements: Iterable<number>,
): { centre: [number, number, number]; radius: number } | null {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const element of elements) {
    if (element < 0 || element >= mesh.elementCount) continue;
    const { centre, radius } = elementSphere(mesh, element);
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i] ?? 0, (centre[i] ?? 0) - radius);
      hi[i] = Math.max(hi[i] ?? 0, (centre[i] ?? 0) + radius);
    }
  }
  if (!((lo[0] ?? Infinity) <= (hi[0] ?? -Infinity))) return null;
  const centre: [number, number, number] = [0, 1, 2].map((i) => ((lo[i] ?? 0) + (hi[i] ?? 0)) / 2) as [number, number, number];
  const radius = Math.hypot(...[0, 1, 2].map((i) => ((hi[i] ?? 0) - (lo[i] ?? 0)) / 2));
  return { centre, radius };
}

/** What decides the elements kept: a view's own (all when absent), a plane whose far side is cut away, and hidden bodies. */
export type Keep = {
  elements?: Iterable<number>;
  /** An element whose corners' middle lies beyond the plane (normal · centre > offset) is cut away, as the viewer's cut hides the model. */
  plane?: Plane | null;
  hiddenBodies?: ReadonlySet<number>;
  /** An element whose coordinate is not a number is not drawn: a metric it does not have. */
  coordinates?: Float32Array;
};

/** 1 for each element kept, 0 for the rest. */
export function keptElements(mesh: VolumeMesh, keep: Keep): Uint8Array {
  const kept = new Uint8Array(mesh.elementCount);
  if (keep.elements === undefined) kept.fill(1);
  else for (const e of keep.elements) if (e >= 0 && e < mesh.elementCount) kept[e] = 1;
  for (const body of mesh.bodies) {
    if (keep.hiddenBodies?.has(body.tag)) kept.fill(0, body.firstElement, body.firstElement + body.elementCount);
  }
  const plane = keep.plane ?? null;
  for (let e = 0; e < mesh.elementCount; e++) {
    if (kept[e] !== 1) continue;
    if (keep.coordinates !== undefined && Number.isNaN(keep.coordinates[e] ?? Number.NaN)) {
      kept[e] = 0;
      continue;
    }
    if (plane === null) continue;
    const { centre } = elementSphere(mesh, e);
    const side = plane.normal[0] * centre[0] + plane.normal[1] * centre[1] + plane.normal[2] * centre[2];
    if (side > plane.offset) kept[e] = 0;
  }
  return kept;
}

/** The outer surface of the kept elements, each face's vertices its own. */
export type ElementSurface = {
  /** x, y, z per vertex, in metres. */
  positions: Float32Array;
  /** Three vertices per triangle. */
  indices: Uint32Array;
  /** The element each vertex belongs to. */
  elementOf: Uint32Array;
  /** The kept elements' edges on the faces drawn, as pairs of x, y, z. */
  lines: Float32Array;
  /** How many elements are kept. */
  kept: number;
};

/** The outer surface of the kept elements, with their edges. */
export function elementSurface(mesh: VolumeMesh, neighbours: Neighbours, kept: Uint8Array): ElementSurface {
  const positions: number[] = [];
  const indices: number[] = [];
  const elementOf: number[] = [];
  const lines: number[] = [];
  const at = (node: number) => [mesh.positions[3 * node] ?? 0, mesh.positions[3 * node + 1] ?? 0, mesh.positions[3 * node + 2] ?? 0];
  let count = 0;
  for (let e = 0; e < mesh.elementCount; e++) {
    if (kept[e] !== 1) continue;
    count++;
    const base = mesh.start[e] ?? 0;
    const npe = (mesh.start[e + 1] ?? 0) - base;
    const node = (k: number) => mesh.elements[base + k] ?? 0;
    const hex = npe === 20 || npe === 8;
    const faces = hex ? HEX_FACES : TET_FACES;
    for (let f = 0; f < faces.length; f++) {
      const across = neighbours.across[(neighbours.first[e] ?? 0) + f] ?? -1;
      if (across >= 0 && kept[across] === 1) continue;
      const corners = faces[f] ?? TET_FACES[0];
      const ring: number[] = [];
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i] ?? 0;
        const b = corners[(i + 1) % corners.length] ?? 0;
        ring.push(node(a));
        if (npe === 10) ring.push(node(tetMid(a, b)));
        if (npe === 20) ring.push(node(hexMid(a, b)));
      }
      // The face's vertices: its ring of nodes (corner, mid, corner, mid, ...), then its middle.
      const first = positions.length / 3;
      for (const n of ring) positions.push(...at(n));
      const middle = [0, 1, 2].map((i) => ring.reduce((sum, n) => sum + (at(n)[i] ?? 0), 0) / ring.length);
      positions.push(...middle);
      const centre = first + ring.length;
      for (let k = 0; k <= ring.length; k++) elementOf.push(e);
      for (let k = 0; k < ring.length; k++) {
        indices.push(first + k, first + ((k + 1) % ring.length), centre);
        const p = at(ring[k] ?? 0);
        const q = at(ring[(k + 1) % ring.length] ?? 0);
        lines.push(...p, ...q);
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    elementOf: Uint32Array.from(elementOf),
    lines: Float32Array.from(lines),
    kept: count,
  };
}

/** Each vertex's coordinate: its element's. */
export function vertexCoordinates(surface: Pick<ElementSurface, "elementOf">, coordinates: Float32Array): Float32Array {
  const out = new Float32Array(surface.elementOf.length);
  for (let v = 0; v < out.length; v++) out[v] = coordinates[surface.elementOf[v] ?? 0] ?? 0;
  return out;
}

/** The bodies that hold any of the elements, by tag, in ascending order. */
export function bodiesOfElements(mesh: Pick<VolumeMesh, "bodies">, elements: readonly number[]): number[] {
  const out = new Set<number>();
  for (const e of elements) {
    const body = mesh.bodies.find((b) => e >= b.firstElement && e < b.firstElement + b.elementCount);
    if (body !== undefined) out.add(body.tag);
  }
  return [...out].sort((a, b) => a - b);
}
