// SPDX-License-Identifier: AGPL-3.0-or-later
// Plot over path (SPEC 11.3; M21.5, ADR-285): a result quantity sampled at evenly spaced points
// along a path of two or more points (a polyline), inside the run's volume mesh (mesh.bin,
// packages/spec/volume-mesh.md), from its values at every node (nodes.bin).
//
// A sample is found in an element as the cut plane cuts one: through the element's small
// tetrahedra (section.ts), so a point inside the model drawn is inside an element. Its value is
// then the element's own interpolation of its nodes' values, through the element's shape
// functions at the point's natural coordinates, which Newton's method finds from the small
// tetrahedron's estimate: 10-node tetrahedra and 20-node hexahedra (Gmsh's node order) are read
// as quadratic elements, as the solver read them, and a quadratic field on straight-sided
// elements comes back exactly. A sample at a node takes that node's value, which is what a probe
// at the node shows (SPEC 19.5: values along a path equal probes at the same points, exactly).
//
// The path's points are in metres on the undeformed model. A point within a rounding error of a
// mesh node is moved onto it, so a point taken from a probe (a float32 copy of the node) or typed
// at a node is that node. A sample outside every element has no value.

import { HEX_SUB_TETS, HEXAHEDRON_NODES, hexSubTets, type VolumeMesh } from "./section";

export type Point3 = readonly [number, number, number];

/** The fewest and the most samples a path takes, and how many unless another count is entered. */
export const MIN_SAMPLES = 2;
export const MAX_SAMPLES = 10_000;
export const DEFAULT_SAMPLES = 101;

/** Most nodes of an element, so a sample's weights fit a fixed stride. */
const STRIDE = HEXAHEDRON_NODES;

/**
 * How far outside a small tetrahedron (in its barycentric coordinates) a point may lie and still
 * be in it: a point picked on the drawn surface carries the float32 rounding of the surface's
 * positions, and a 20-node hexahedron's face is drawn along other diagonals than its small
 * tetrahedra take, so a picked point can fall a hair outside them. A thousandth of an element.
 */
const OUTSIDE_TOLERANCE = 1e-3;

/** Newton's method on the element's map stops at this share of the element's size, or after so many steps. */
const NEWTON_TOLERANCE = 1e-13;
const NEWTON_STEPS = 12;

/** Where one point lies in the mesh: its element and the weights of that element's nodes. */
export type Located = {
  element: number;
  /** The element's body tag. */
  body: number;
  nodes: number[];
  weights: number[];
};

export type PathSamples = {
  /** The path's points as sampled, in metres: those given, each moved onto a mesh node within reach. */
  points: Point3[];
  /** Where each of the path's points lies in the mesh, or null outside it. */
  corners: (Located | null)[];
  /** Total length in metres. */
  length: number;
  /** How far along the path each of its points is, in metres. */
  at: number[];
  count: number;
  /** Distance of each sample from the first point along the path, in metres. */
  distance: Float64Array;
  /** x, y, z of each sample, in metres, on the undeformed model. */
  positions: Float64Array;
  /** The element each sample lies in, or -1 outside every element. */
  element: Int32Array;
  /** Each sample's element's nodes and their weights, `STRIDE` to a sample, unused slots 0. */
  nodes: Uint32Array;
  weights: Float64Array;
  /** How many samples lie outside every element. */
  outside: number;
};

export class PathError extends Error {}

/** The path's length in metres, leaving out steps of no length. */
export function pathLength(points: readonly Point3[]): number {
  let length = 0;
  for (let k = 1; k < points.length; k++) length += distanceBetween(points[k - 1], points[k]);
  return length;
}

function distanceBetween(a: Point3 | undefined, b: Point3 | undefined): number {
  if (a === undefined || b === undefined) return 0;
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

// ---------------------------------------------------------------------------------------------
// Shape functions, in Gmsh's node order (packages/spec/volume-mesh.md).

/** Natural coordinates of a tetrahedron's nodes: corners, then mid-edge nodes on edges
 * (0,1), (1,2), (2,0), (3,0), (3,2), (3,1). */
const TET_CORNERS: readonly Point3[] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const TET_EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [3, 0],
  [3, 2],
  [3, 1],
] as const;

/** Natural coordinates of a 20-node hexahedron's nodes: corners, then mid-edge node 8 + k on edge k. */
const HEX_CORNERS: readonly Point3[] = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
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

const middle = (corners: readonly Point3[], [a, b]: readonly [number, number]): Point3 => {
  const p = corners[a] ?? [0, 0, 0];
  const q = corners[b] ?? [0, 0, 0];
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
};

/** Natural coordinates of every node of each element kind, by nodes per element. */
const NATURAL: Readonly<Record<4 | 10 | 20, readonly Point3[]>> = {
  4: TET_CORNERS,
  10: [...TET_CORNERS, ...TET_EDGES.map((edge) => middle(TET_CORNERS, edge))],
  20: [...HEX_CORNERS, ...HEX_EDGES.map((edge) => middle(HEX_CORNERS, edge))],
};

/**
 * The shape functions of an element of `npe` nodes at natural coordinates `xi`, into `n`, and
 * their derivatives by the three natural coordinates into `d` (three to a node), when given.
 */
export function shapeFunctions(npe: 4 | 10 | 20, xi: Point3, n: Float64Array, d?: Float64Array): void {
  const [u, v, w] = xi;
  if (npe === 4 || npe === 10) {
    const l = [1 - u - v - w, u, v, w];
    // dL/du, dL/dv, dL/dw of each barycentric coordinate.
    const dl = [
      [-1, -1, -1],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    if (npe === 4) {
      for (let i = 0; i < 4; i++) {
        n[i] = l[i] ?? 0;
        if (d) for (let c = 0; c < 3; c++) d[3 * i + c] = dl[i]?.[c] ?? 0;
      }
      return;
    }
    for (let i = 0; i < 4; i++) {
      const li = l[i] ?? 0;
      n[i] = li * (2 * li - 1);
      if (d) for (let c = 0; c < 3; c++) d[3 * i + c] = (4 * li - 1) * (dl[i]?.[c] ?? 0);
    }
    TET_EDGES.forEach(([a, b], k) => {
      const la = l[a] ?? 0;
      const lb = l[b] ?? 0;
      n[4 + k] = 4 * la * lb;
      if (d) for (let c = 0; c < 3; c++) d[3 * (4 + k) + c] = 4 * ((dl[a]?.[c] ?? 0) * lb + la * (dl[b]?.[c] ?? 0));
    });
    return;
  }
  const natural = NATURAL[20];
  for (let i = 0; i < 20; i++) {
    const [p, q, r] = natural[i] ?? [0, 0, 0];
    if (i < 8) {
      // A corner: (1 + ξ ξi)(1 + η ηi)(1 + ζ ζi)(ξ ξi + η ηi + ζ ζi - 2) / 8.
      const a = 1 + u * p;
      const b = 1 + v * q;
      const c = 1 + w * r;
      const s = u * p + v * q + w * r - 2;
      n[i] = (a * b * c * s) / 8;
      if (d) {
        d[3 * i] = (p * b * c * (s + a)) / 8;
        d[3 * i + 1] = (q * a * c * (s + b)) / 8;
        d[3 * i + 2] = (r * a * b * (s + c)) / 8;
      }
    } else if (p === 0) {
      // A mid-edge node on an edge along ξ: (1 - ξ²)(1 + η ηi)(1 + ζ ζi) / 4.
      const b = 1 + v * q;
      const c = 1 + w * r;
      n[i] = ((1 - u * u) * b * c) / 4;
      if (d) {
        d[3 * i] = (-2 * u * b * c) / 4;
        d[3 * i + 1] = ((1 - u * u) * q * c) / 4;
        d[3 * i + 2] = ((1 - u * u) * b * r) / 4;
      }
    } else if (q === 0) {
      const a = 1 + u * p;
      const c = 1 + w * r;
      n[i] = (a * (1 - v * v) * c) / 4;
      if (d) {
        d[3 * i] = (p * (1 - v * v) * c) / 4;
        d[3 * i + 1] = (-2 * v * a * c) / 4;
        d[3 * i + 2] = (a * (1 - v * v) * r) / 4;
      }
    } else {
      const a = 1 + u * p;
      const b = 1 + v * q;
      n[i] = (a * b * (1 - w * w)) / 4;
      if (d) {
        d[3 * i] = (p * b * (1 - w * w)) / 4;
        d[3 * i + 1] = (a * q * (1 - w * w)) / 4;
        d[3 * i + 2] = (-2 * w * a * b) / 4;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Finding a point in an element.

/** The small tetrahedra of each element kind, four local nodes each (as section.ts cuts them). */
const SUB_TETS: Readonly<Record<4 | 10, Uint8Array>> = {
  4: Uint8Array.from([0, 1, 2, 3]),
  10: Uint8Array.from([0, 4, 6, 7, 4, 1, 5, 9, 6, 5, 2, 8, 7, 9, 8, 3, 4, 8, 5, 9, 4, 8, 9, 7, 4, 8, 7, 6, 4, 8, 6, 5]),
};

/** Scratch space, reused from point to point. */
type Scratch = { hexLocal: Uint8Array; n: Float64Array; d: Float64Array; lambda: Float64Array };

const scratch = (): Scratch => ({
  hexLocal: new Uint8Array(4 * HEX_SUB_TETS),
  n: new Float64Array(STRIDE),
  d: new Float64Array(3 * STRIDE),
  lambda: new Float64Array(4),
});

/**
 * The barycentric coordinates of point p in the tetrahedron of mesh nodes a, b, c, d, into
 * `out`, and the smallest of them (below 0 outside it); -Infinity for a tetrahedron of no volume.
 */
function barycentric(positions: Float64Array, a: number, b: number, c: number, d: number, p: Point3, out: Float64Array): number {
  const ax = positions[3 * a] ?? 0;
  const ay = positions[3 * a + 1] ?? 0;
  const az = positions[3 * a + 2] ?? 0;
  const e1 = [(positions[3 * b] ?? 0) - ax, (positions[3 * b + 1] ?? 0) - ay, (positions[3 * b + 2] ?? 0) - az];
  const e2 = [(positions[3 * c] ?? 0) - ax, (positions[3 * c + 1] ?? 0) - ay, (positions[3 * c + 2] ?? 0) - az];
  const e3 = [(positions[3 * d] ?? 0) - ax, (positions[3 * d + 1] ?? 0) - ay, (positions[3 * d + 2] ?? 0) - az];
  const r = [p[0] - ax, p[1] - ay, p[2] - az];
  const det = triple(e1, e2, e3);
  if (det === 0 || !Number.isFinite(det)) return Number.NEGATIVE_INFINITY;
  const l1 = triple(r, e2, e3) / det;
  const l2 = triple(e1, r, e3) / det;
  const l3 = triple(e1, e2, r) / det;
  const l0 = 1 - l1 - l2 - l3;
  out[0] = l0;
  out[1] = l1;
  out[2] = l2;
  out[3] = l3;
  return Math.min(l0, l1, l2, l3);
}

function triple(a: readonly number[], b: readonly number[], c: readonly number[]): number {
  const [a0 = 0, a1 = 0, a2 = 0] = a;
  const [b0 = 0, b1 = 0, b2 = 0] = b;
  const [c0 = 0, c1 = 0, c2 = 0] = c;
  return a0 * (b1 * c2 - b2 * c1) - a1 * (b0 * c2 - b2 * c0) + a2 * (b0 * c1 - b1 * c0);
}

/**
 * Where p lies in element e: how far inside its best small tetrahedron (the smallest barycentric
 * coordinate, below 0 outside), and the natural coordinates that tetrahedron gives, or null for
 * an element of a kind not read.
 */
function inElement(mesh: VolumeMesh, e: number, p: Point3, work: Scratch): { score: number; xi: Point3 } | null {
  const { elements, positions, start } = mesh;
  const base = start[e] ?? 0;
  const npe = (start[e + 1] ?? 0) - base;
  if (npe !== 4 && npe !== 10 && npe !== 20) return null;
  const local = npe === 20 ? work.hexLocal : SUB_TETS[npe];
  const tets = npe === 20 ? hexSubTets(elements, base, work.hexLocal) : local.length / 4;
  const natural = NATURAL[npe];
  let best = Number.NEGATIVE_INFINITY;
  let xi: Point3 = [0, 0, 0];
  for (let s = 0; s < tets; s++) {
    const k = [0, 1, 2, 3].map((i) => local[4 * s + i] ?? 0);
    const node = (i: number) => elements[base + (k[i] ?? 0)] ?? 0;
    const score = barycentric(positions, node(0), node(1), node(2), node(3), p, work.lambda);
    if (score <= best) continue;
    best = score;
    // The natural coordinates at the point, linear across the small tetrahedron; its
    // coordinates held to 0 and up, so a point a hair outside starts on the element's face.
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += Math.max(work.lambda[i] ?? 0, 0);
    const at = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const weight = Math.max(work.lambda[i] ?? 0, 0) / sum;
      const corner = natural[k[i] ?? 0] ?? [0, 0, 0];
      for (let c = 0; c < 3; c++) at[c] = (at[c] ?? 0) + weight * (corner[c] ?? 0);
    }
    xi = [at[0] ?? 0, at[1] ?? 0, at[2] ?? 0];
    if (best >= 0) break;
  }
  return { score: best, xi };
}

/**
 * The natural coordinates at which element e's map reaches p, by Newton's method from `xi`, and
 * the weights of its nodes there. A linear tetrahedron needs no step; a straight-sided 10-node
 * tetrahedron needs none either, since its map is then linear too. Where the method does not
 * settle (an element folded on itself), the small tetrahedron's estimate is kept.
 */
function weightsAt(mesh: VolumeMesh, e: number, p: Point3, xi: Point3, work: Scratch): { nodes: number[]; weights: number[] } {
  const { elements, positions, start } = mesh;
  const base = start[e] ?? 0;
  const npe = ((start[e + 1] ?? 0) - base) as 4 | 10 | 20;
  const nodes = Array.from({ length: npe }, (_, i) => elements[base + i] ?? 0);
  const { n, d } = work;
  const mapAt = (at: Point3): [number, number, number] => {
    shapeFunctions(npe, at, n, d);
    const x: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < npe; i++) {
      const node = nodes[i] ?? 0;
      for (let c = 0; c < 3; c++) x[c] = (x[c] ?? 0) + (n[i] ?? 0) * (positions[3 * node + c] ?? 0);
    }
    return x;
  };
  let size = 0;
  const first = nodes[0] ?? 0;
  for (const node of nodes) {
    size = Math.max(
      size,
      Math.hypot(
        (positions[3 * node] ?? 0) - (positions[3 * first] ?? 0),
        (positions[3 * node + 1] ?? 0) - (positions[3 * first + 1] ?? 0),
        (positions[3 * node + 2] ?? 0) - (positions[3 * first + 2] ?? 0),
      ),
    );
  }
  let at: Point3 = xi;
  if (npe !== 4) {
    let x = mapAt(at);
    for (let step = 0; step < NEWTON_STEPS; step++) {
      const r = [p[0] - x[0], p[1] - x[1], p[2] - x[2]];
      if (Math.hypot(r[0] ?? 0, r[1] ?? 0, r[2] ?? 0) <= NEWTON_TOLERANCE * size) break;
      // J[c][j] = d x_c / d xi_j, from the derivatives mapAt left in `d`.
      const j = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ];
      for (let i = 0; i < npe; i++) {
        const node = nodes[i] ?? 0;
        for (let c = 0; c < 3; c++) {
          const row = j[c] ?? [0, 0, 0];
          for (let k = 0; k < 3; k++) row[k] = (row[k] ?? 0) + (positions[3 * node + c] ?? 0) * (d[3 * i + k] ?? 0);
        }
      }
      const columns = [0, 1, 2].map((k) => [j[0]?.[k] ?? 0, j[1]?.[k] ?? 0, j[2]?.[k] ?? 0]);
      const [c0 = [], c1 = [], c2 = []] = columns;
      const det = triple(c0, c1, c2);
      if (det === 0 || !Number.isFinite(det)) {
        at = xi;
        break;
      }
      const next: Point3 = [
        at[0] + triple(r, c1, c2) / det,
        at[1] + triple(c0, r, c2) / det,
        at[2] + triple(c0, c1, r) / det,
      ];
      if (!next.every(Number.isFinite) || farOutside(npe, next)) {
        at = xi;
        break;
      }
      at = next;
      x = mapAt(at);
    }
  }
  shapeFunctions(npe, at, n);
  return { nodes, weights: Array.from({ length: npe }, (_, i) => n[i] ?? 0) };
}

/** True when natural coordinates lie well outside the element: Newton's method went astray. */
function farOutside(npe: 4 | 10 | 20, xi: Point3): boolean {
  if (npe === 20) return xi.some((c) => Math.abs(c) > 1.5);
  return Math.min(xi[0], xi[1], xi[2], 1 - xi[0] - xi[1] - xi[2]) < -0.5;
}

/** The body tag of each element. */
function bodyOfElements(mesh: VolumeMesh): Int32Array {
  const body = new Int32Array(mesh.elementCount);
  for (const b of mesh.bodies) body.fill(b.tag, b.firstElement, b.firstElement + b.elementCount);
  return body;
}

/** Where p lies among the candidate elements, the first that holds it; null outside them all. */
function locate(mesh: VolumeMesh, candidates: readonly number[], p: Point3, work: Scratch, body: Int32Array): Located | null {
  let best: { element: number; score: number; xi: Point3 } | null = null;
  for (const e of candidates) {
    const found = inElement(mesh, e, p, work);
    if (found === null || found.score < -OUTSIDE_TOLERANCE) continue;
    if (best === null || found.score > best.score) best = { element: e, ...found };
    if (found.score >= 0) break;
  }
  if (best === null) return null;
  const { nodes, weights } = weightsAt(mesh, best.element, p, best.xi, work);
  return { element: best.element, body: body[best.element] ?? 0, nodes, weights };
}

// ---------------------------------------------------------------------------------------------
// The path.

/**
 * The elements whose box (grown by `pad`) a segment from p to q passes through, with the stretch
 * of the segment inside the box as parameters from 0 at p to 1 at q.
 */
function elementsAlong(
  mesh: VolumeMesh,
  segments: readonly (readonly [Point3, Point3])[],
  pad: number,
): { element: number; t0: number; t1: number }[][] {
  const { elements, positions, start } = mesh;
  const found: { element: number; t0: number; t1: number }[][] = segments.map(() => []);
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  for (let e = 0; e < mesh.elementCount; e++) {
    const base = start[e] ?? 0;
    const end = start[e + 1] ?? 0;
    lo.fill(Number.POSITIVE_INFINITY);
    hi.fill(Number.NEGATIVE_INFINITY);
    for (let k = base; k < end; k++) {
      const node = elements[k] ?? 0;
      for (let c = 0; c < 3; c++) {
        const x = positions[3 * node + c] ?? 0;
        if (x < (lo[c] ?? 0)) lo[c] = x;
        if (x > (hi[c] ?? 0)) hi[c] = x;
      }
    }
    // A curved element can bulge a little past its nodes' box.
    const grow = pad + 0.05 * Math.max((hi[0] ?? 0) - (lo[0] ?? 0), (hi[1] ?? 0) - (lo[1] ?? 0), (hi[2] ?? 0) - (lo[2] ?? 0));
    segments.forEach(([p, q], s) => {
      let t0 = 0;
      let t1 = 1;
      for (let c = 0; c < 3; c++) {
        const from = p[c] ?? 0;
        const along = (q[c] ?? 0) - from;
        const a = (lo[c] ?? 0) - grow;
        const b = (hi[c] ?? 0) + grow;
        if (along === 0) {
          if (from < a || from > b) return;
          continue;
        }
        let ta = (a - from) / along;
        let tb = (b - from) / along;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) return;
      }
      found[s]?.push({ element: e, t0, t1 });
    });
  }
  return found;
}

/** The box around every node: its diagonal and the largest coordinate's size, in metres. */
function extentOf(mesh: VolumeMesh): { diagonal: number; largest: number } {
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  let largest = 0;
  for (let n = 0; n < mesh.nodeCount; n++) {
    for (let c = 0; c < 3; c++) {
      const x = mesh.positions[3 * n + c] ?? 0;
      if (x < (lo[c] ?? 0)) lo[c] = x;
      if (x > (hi[c] ?? 0)) hi[c] = x;
      largest = Math.max(largest, Math.abs(x));
    }
  }
  if (mesh.nodeCount === 0) return { diagonal: 0, largest: 0 };
  return { diagonal: Math.hypot((hi[0] ?? 0) - (lo[0] ?? 0), (hi[1] ?? 0) - (lo[1] ?? 0), (hi[2] ?? 0) - (lo[2] ?? 0)), largest };
}

/**
 * How near a mesh node a point must be to be moved onto it: a millionth of the model's size, and
 * the rounding of a float32 copy of the node's coordinates (a probe's, a picked point's).
 */
export function snapDistance(diagonal: number, largest: number): number {
  return 1e-6 * diagonal + 2.5e-7 * largest;
}

/**
 * Samples the path through `points` (metres, undeformed) at `count` evenly spaced points along its
 * length, from the first point to the last: where each lies in the mesh, if anywhere. Throws
 * PathError with a user-facing message when the path cannot be sampled.
 */
export function samplePath(mesh: VolumeMesh, given: readonly Point3[], count: number): PathSamples {
  if (given.length < 2) throw new PathError("A path needs two points or more.");
  if (!Number.isInteger(count) || count < MIN_SAMPLES || count > MAX_SAMPLES) {
    throw new PathError(`Take ${MIN_SAMPLES} to ${MAX_SAMPLES.toLocaleString("en-US")} points along the path.`);
  }
  if (pathLength(given) === 0) throw new PathError("The path's points are all at one place. Move one of them.");
  const extent = extentOf(mesh);
  const snap = snapDistance(extent.diagonal, extent.largest);
  const work = scratch();
  const body = bodyOfElements(mesh);
  const segmentsOf = (points: readonly Point3[]) =>
    points.slice(1).map((q, k) => [points[k] ?? q, q] as const);
  // Elements near the points as given; a box grown by twice the snap distance still holds them
  // once the points move onto nodes.
  const near = elementsAlong(mesh, segmentsOf(given), 2 * snap);
  const nearPoint = (k: number): number[] => {
    const after = (near[k] ?? []).filter((c) => c.t0 <= 0).map((c) => c.element);
    const before = (near[k - 1] ?? []).filter((c) => c.t1 >= 1).map((c) => c.element);
    return [...new Set([...after, ...before])].sort((a, b) => a - b);
  };
  // Each point onto the nearest node of the elements around it, within the snap distance.
  const points: Point3[] = given.map((p, k) => {
    let best = snap;
    let at: Point3 = p;
    for (const e of nearPoint(k)) {
      for (let i = mesh.start[e] ?? 0; i < (mesh.start[e + 1] ?? 0); i++) {
        const node = mesh.elements[i] ?? 0;
        const q: Point3 = [mesh.positions[3 * node] ?? 0, mesh.positions[3 * node + 1] ?? 0, mesh.positions[3 * node + 2] ?? 0];
        const gap = distanceBetween(p, q);
        if (gap <= best) {
          best = gap;
          at = q;
        }
      }
    }
    return at;
  });
  const corners = points.map((p, k) => locate(mesh, nearPoint(k), p, work, body));
  const at = [0];
  for (let k = 1; k < points.length; k++) at.push((at[k - 1] ?? 0) + distanceBetween(points[k - 1], points[k]));
  const length = at.at(-1) ?? 0;

  // The samples: evenly spaced along the length, each on its segment at parameter t.
  const distance = new Float64Array(count);
  const positions = new Float64Array(3 * count);
  const segmentOf = new Int32Array(count);
  const tOf = new Float64Array(count);
  let segment = 0;
  for (let k = 0; k < count; k++) {
    const s = k === count - 1 ? length : (length * k) / (count - 1);
    while (segment < points.length - 2 && s > (at[segment + 1] ?? 0)) segment++;
    const from = at[segment] ?? 0;
    const span = (at[segment + 1] ?? from) - from;
    const t = k === count - 1 ? 1 : span === 0 ? 0 : Math.min(Math.max((s - from) / span, 0), 1);
    const p = points[segment] ?? [0, 0, 0];
    const q = points[segment + 1] ?? p;
    distance[k] = s;
    segmentOf[k] = segment;
    tOf[k] = t;
    for (let c = 0; c < 3; c++) positions[3 * k + c] = t === 0 ? (p[c] ?? 0) : t === 1 ? (q[c] ?? 0) : (p[c] ?? 0) + t * ((q[c] ?? 0) - (p[c] ?? 0));
  }
  // Each sample's candidates: the elements whose box its segment passes through where it lies.
  const along = elementsAlong(mesh, segmentsOf(points), snap);
  const candidates: number[][] = Array.from({ length: count }, () => []);
  const first = new Int32Array(points.length - 1).fill(-1);
  const last = new Int32Array(points.length - 1).fill(-1);
  for (let k = 0; k < count; k++) {
    const s = segmentOf[k] ?? 0;
    if (first[s] === -1) first[s] = k;
    last[s] = k;
  }
  along.forEach((list, s) => {
    const lo = first[s] ?? -1;
    const hi = last[s] ?? -1;
    if (lo < 0) return;
    for (const { element, t0, t1 } of list) {
      // The first sample at or past t0, then every one up to t1.
      let a = lo;
      let b = hi;
      while (a < b) {
        const m = (a + b) >> 1;
        if ((tOf[m] ?? 0) < t0) a = m + 1;
        else b = m;
      }
      for (let k = a; k <= hi && (tOf[k] ?? 0) <= t1; k++) candidates[k]?.push(element);
    }
  });
  const element = new Int32Array(count).fill(-1);
  const nodes = new Uint32Array(count * STRIDE);
  const weights = new Float64Array(count * STRIDE);
  let outside = 0;
  for (let k = 0; k < count; k++) {
    const p: Point3 = [positions[3 * k] ?? 0, positions[3 * k + 1] ?? 0, positions[3 * k + 2] ?? 0];
    const list = (candidates[k] ?? []).sort((a, b) => a - b);
    const found = locate(mesh, list, p, work, body);
    if (found === null) {
      outside++;
      continue;
    }
    element[k] = found.element;
    found.nodes.forEach((node, i) => {
      nodes[k * STRIDE + i] = node;
      weights[k * STRIDE + i] = found.weights[i] ?? 0;
    });
  }
  return { points, corners, length, at, count, distance, positions, element, nodes, weights, outside };
}

/** The value of one nodal quantity (one value per mesh node) at each sample; NaN outside the mesh. */
export function pathValues(samples: PathSamples, values: ArrayLike<number>): Float64Array {
  const out = new Float64Array(samples.count);
  for (let k = 0; k < samples.count; k++) {
    if ((samples.element[k] ?? -1) < 0) {
      out[k] = Number.NaN;
      continue;
    }
    let sum = 0;
    for (let i = 0; i < STRIDE; i++) {
      const w = samples.weights[k * STRIDE + i] ?? 0;
      if (w !== 0) sum += w * (values[samples.nodes[k * STRIDE + i] ?? 0] ?? 0);
    }
    out[k] = sum;
  }
  return out;
}

/** The value of one nodal quantity at a located point. */
export function valueAt(located: Located, values: ArrayLike<number>): number {
  let sum = 0;
  located.nodes.forEach((node, i) => {
    sum += (located.weights[i] ?? 0) * (values[node] ?? 0);
  });
  return sum;
}

/**
 * The samples' positions on the shape drawn: x + scale · u, with u (three values per node)
 * interpolated as any field is; a sample outside the mesh stays where it is. Without a
 * displacement, the undeformed positions.
 */
export function pathPositions(samples: PathSamples, displacement: ArrayLike<number> | null, scale: number): Float32Array {
  const out = new Float32Array(3 * samples.count);
  for (let k = 0; k < samples.count; k++) {
    for (let c = 0; c < 3; c++) {
      let x = samples.positions[3 * k + c] ?? 0;
      if (displacement !== null && scale !== 0 && (samples.element[k] ?? -1) >= 0) {
        for (let i = 0; i < STRIDE; i++) {
          const w = samples.weights[k * STRIDE + i] ?? 0;
          if (w !== 0) x += scale * w * (displacement[3 * (samples.nodes[k * STRIDE + i] ?? 0) + c] ?? 0);
        }
      }
      out[3 * k + c] = x;
    }
  }
  return out;
}

/** A point's position on the shape drawn, as pathPositions moves a sample. */
export function pointPosition(point: Point3, located: Located | null, displacement: ArrayLike<number> | null, scale: number): Point3 {
  if (located === null || displacement === null || scale === 0) return point;
  const moved = [point[0], point[1], point[2]];
  located.nodes.forEach((node, i) => {
    for (let c = 0; c < 3; c++) moved[c] = (moved[c] ?? 0) + scale * (located.weights[i] ?? 0) * (displacement[3 * node + c] ?? 0);
  });
  return [moved[0] ?? 0, moved[1] ?? 0, moved[2] ?? 0];
}

/** The smallest and the largest value along the path, with the sample each is at; null when no sample has one. */
export function pathExtremes(values: Float64Array): { min: number; max: number } | null {
  let min = -1;
  let max = -1;
  values.forEach((v, k) => {
    if (Number.isNaN(v)) return;
    if (min < 0 || v < (values[min] ?? 0)) min = k;
    if (max < 0 || v > (values[max] ?? 0)) max = k;
  });
  return min < 0 ? null : { min, max };
}

/** The letter of the path's k-th point: A, B, ... Z, then A2, B2, ... */
export function pointName(k: number): string {
  const round = Math.floor(k / 26);
  return `${String.fromCharCode(65 + (k % 26))}${round === 0 ? "" : round + 1}`;
}
