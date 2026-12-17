// SPDX-License-Identifier: AGPL-3.0-or-later
// Statistics over one face or one body (SPEC 11.3; M21.11, ADR-307): the smallest and largest
// value with where they are, the mean and the integral. Display only: the values are the run's
// own at the nodes, as the legend and the probes show them.
//
// A face's are over its surface triangles as the viewer draws them (a 10-node element face is
// four triangles through its mid-edge nodes, a 20-node hexahedron's face six; result-fields.md),
// the value linear on each: the integral is the sum of each triangle's area times the mean of its
// corners' values, the mean that over the face's area. A body's are over its elements in the
// run's volume mesh, the value interpolated by the element's own shape functions (viewer/path.ts)
// and integrated by Gauss-Legendre points, three a direction: 27 in a 20-node hexahedron, and in a
// tetrahedron 27 of the cube mapped onto it (the conical product rule, Stroud 1971), which is
// exact for a quadratic value on a straight-sided element. The volume is integrated the same way,
// so the mean is the integral over it.

import { type Point3, shapeFunctions } from "./path";
import type { VolumeMesh } from "./section";

/** One end of a region's range: the value in SI and an undeformed point, in metres. */
export type RegionExtreme = { value: number; position: [number, number, number] };

export type RegionStatistics = {
  min: RegionExtreme;
  max: RegionExtreme;
  /** The mean over the area or volume, in SI; null when it is zero. */
  mean: number | null;
  /** The integral of the value over the area (value · m²) or the volume (value · m³). */
  integral: number;
  /** The face's area in m², or the body's volume in m³, as integrated. */
  size: number;
  /** The nodes or vertices the range is taken over. */
  points: number;
};

const point = (p: ArrayLike<number>, v: number): [number, number, number] => [p[3 * v] ?? 0, p[3 * v + 1] ?? 0, p[3 * v + 2] ?? 0];

/** The range of `values` over the points `each` visits, the first point holding each end. */
function rangeOf(each: (visit: (v: number) => void) => void, values: ArrayLike<number>, positions: ArrayLike<number>) {
  let min: RegionExtreme | null = null;
  let max: RegionExtreme | null = null;
  let points = 0;
  each((v) => {
    const value = values[v] ?? 0;
    points++;
    if (min === null || value < min.value) min = { value, position: point(positions, v) };
    if (max === null || value > max.value) max = { value, position: point(positions, v) };
  });
  return { min: min as RegionExtreme | null, max: max as RegionExtreme | null, points };
}

/**
 * The statistics over the triangles `first` to `first + count - 1` of a surface (`indices` three
 * to a triangle) with `values` at its vertices; null for no triangle.
 */
export function surfaceStatistics(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  first: number,
  count: number,
  values: ArrayLike<number>,
): RegionStatistics | null {
  const seen = new Set<number>();
  let integral = 0;
  let size = 0;
  for (let t = first; t < first + count; t++) {
    const [a, b, c] = [indices[3 * t] ?? 0, indices[3 * t + 1] ?? 0, indices[3 * t + 2] ?? 0];
    seen.add(a).add(b).add(c);
    const [ax, ay, az] = point(positions, a);
    const [bx, by, bz] = point(positions, b);
    const [cx, cy, cz] = point(positions, c);
    const [ux, uy, uz] = [bx - ax, by - ay, bz - az];
    const [vx, vy, vz] = [cx - ax, cy - ay, cz - az];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    integral += (area * ((values[a] ?? 0) + (values[b] ?? 0) + (values[c] ?? 0))) / 3;
    size += area;
  }
  const { min, max, points } = rangeOf((visit) => seen.forEach(visit), values, positions);
  if (min === null || max === null) return null;
  return { min, max, mean: size > 0 ? integral / size : null, integral, size, points };
}

/** Gauss-Legendre points and weights on [0, 1], three of them. */
const GAUSS: readonly (readonly [number, number])[] = [
  [0.5 - Math.sqrt(0.15), 5 / 18],
  [0.5, 8 / 18],
  [0.5 + Math.sqrt(0.15), 5 / 18],
];

type Rule = { xi: Point3[]; weight: number[] };

/** 27 points in the reference hexahedron [-1, 1]³, its weights summing to its volume, 8. */
const HEX_RULE: Rule = (() => {
  const xi: Point3[] = [];
  const weight: number[] = [];
  for (const [a, wa] of GAUSS) {
    for (const [b, wb] of GAUSS) {
      for (const [c, wc] of GAUSS) {
        xi.push([2 * a - 1, 2 * b - 1, 2 * c - 1]);
        weight.push(8 * wa * wb * wc);
      }
    }
  }
  return { xi, weight };
})();

/** 27 points in the reference tetrahedron (corners at the origin and the three unit points),
 * the cube collapsed onto it, its weights summing to its volume, 1/6. */
const TET_RULE: Rule = (() => {
  const xi: Point3[] = [];
  const weight: number[] = [];
  for (const [a, wa] of GAUSS) {
    for (const [b, wb] of GAUSS) {
      for (const [c, wc] of GAUSS) {
        xi.push([a, b * (1 - a), c * (1 - a) * (1 - b)]);
        weight.push(wa * wb * wc * (1 - a) * (1 - a) * (1 - b));
      }
    }
  }
  return { xi, weight };
})();

/**
 * The statistics over the elements of body `tag` of a volume mesh with `values` at its nodes (one
 * a node); null when the mesh has no such body or it has no elements.
 */
export function bodyStatistics(mesh: VolumeMesh, tag: number, values: ArrayLike<number>): RegionStatistics | null {
  const body = mesh.bodies.find((b) => b.tag === tag);
  if (body === undefined || body.elementCount === 0) return null;
  const n = new Float64Array(20);
  const d = new Float64Array(60);
  const nodes = new Set<number>();
  let integral = 0;
  let size = 0;
  for (let e = body.firstElement; e < body.firstElement + body.elementCount; e++) {
    const start = mesh.start[e] ?? 0;
    const npe = (mesh.start[e + 1] ?? 0) - start;
    if (npe !== 4 && npe !== 10 && npe !== 20) throw new Error(`An element of ${npe} nodes cannot be integrated.`);
    const rule = npe === 20 ? HEX_RULE : TET_RULE;
    for (let k = 0; k < npe; k++) nodes.add(mesh.elements[start + k] ?? 0);
    for (let q = 0; q < rule.xi.length; q++) {
      shapeFunctions(npe, rule.xi[q] as Point3, n, d);
      // The Jacobian's columns: the position's derivatives by each natural coordinate.
      const j = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      let value = 0;
      for (let k = 0; k < npe; k++) {
        const node = mesh.elements[start + k] ?? 0;
        value += (n[k] ?? 0) * (values[node] ?? 0);
        for (let r = 0; r < 3; r++) {
          const x = mesh.positions[3 * node + r] ?? 0;
          for (let c = 0; c < 3; c++) j[3 * r + c] = (j[3 * r + c] ?? 0) + x * (d[3 * k + c] ?? 0);
        }
      }
      const [a, b, c, p, s, t, u, v, w] = j as [number, number, number, number, number, number, number, number, number];
      const det = Math.abs(a * (s * w - t * v) - b * (p * w - t * u) + c * (p * v - s * u));
      const dv = det * (rule.weight[q] ?? 0);
      integral += value * dv;
      size += dv;
    }
  }
  const { min, max, points } = rangeOf((visit) => nodes.forEach(visit), values, mesh.positions);
  if (min === null || max === null) return null;
  return { min, max, mean: size > 0 ? integral / size : null, integral, size, points };
}
