// SPDX-License-Identifier: AGPL-3.0-or-later
// What the supports hold, worked out before a run is queued (SPEC 8.3, 10.5 rows 5 and 6; M21.8,
// ADR-310). The deck generator checks the same on the analysis mesh at the start of the solve job
// (worker/clearfea_worker/deck/constraints.py, ADR-039): the rigid-body motions no support resists
// in each piece of bonded bodies, and two supports that ask one node to move in different ways. Both
// refuse the job there, so a setup that fails them is refused here too, before anything is queued,
// with the generator's words; the generator stays as the backstop. A modal analysis may leave a
// body free, so there it is told how many rigid-body modes to expect instead.
//
// This is the cheap count SPEC 10.5 row 5 names: the same 6 × 6 matrix as free_motions, made from
// the points of the preparation's display mesh (each face's vertices, in metres) and the polyline
// of each edge in topology.json, where the generator uses the analysis mesh's nodes. Both lie on
// the same faces, so the motions they leave free are the same; a frictionless face's normal and a
// cylindrical face's axis are worked out from the display mesh as the generator works them out from
// the mesh. Whatever this cannot tell (a face missing from the display mesh, a cylinder it cannot
// fit, a value not entered yet) leaves the check to the generator: it never refuses a setup it
// cannot read.

import { type Axes, cross, GLOBAL_AXES, systemAxes, type Vector3 } from "./coordinates";
import type { DisplayMesh } from "./displayMesh";
import type { SimulationSpec, Support } from "./generated/simulation";
import { bodyLabels, bondCandidates, bondIsTied, bondKey, cylindricalDirections, displacementAxes, solvedSetup, specBonds, supportEdges, supportKinds } from "./simulation";
import { unitsTable } from "./units";

/** The parts of topology.json the check reads. */
export interface HeldTopology {
  bodies: readonly { tag: number; name?: string }[];
  faces: readonly { tag: number; type?: string; bodies?: readonly number[] }[];
  edges?: readonly { tag: number; faces?: readonly number[]; points?: readonly number[] }[];
  bonds?: readonly { faces: readonly [number, number]; bodies: readonly [number, number]; area?: number; gap?: number; overlap?: number }[];
}

/** A rigid-body motion counts as resisted when its eigenvalue is at least this fraction of the largest (constraints.py RIGID). */
export const RIGID = 1e-10;
/** A constraint direction is new at a point when it differs from the span of the ones before by more than this (constraints.py INDEPENDENT). */
const INDEPENDENT = 1e-6;
/**
 * Constraints at one point agree when they are met to this fraction of the largest value. The
 * generator's AGREE is 1e-6 on the mesh's nodes; the display mesh's points are stored in single
 * precision, about 6e-8 of the model's size off, so a point's directions here can be that far off.
 */
const AGREE = 1e-5;

/** The six basic motions, in the generator's words and order. */
export const MOTIONS = [
  "slide along x",
  "slide along y",
  "slide along z",
  "turn about the x axis",
  "turn about the y axis",
  "turn about the z axis",
] as const;

type Row = { point: Vector3; direction: Vector3 };

/** Each face's points, its triangles' area vectors and each point's normal, read from the display mesh. */
export type FaceSurface = { points: Vector3[]; normals: Vector3[]; area: Vector3; triangles: { a: number; b: number; c: number; n: Vector3 }[] };

function sub(a: Vector3, b: Vector3): Vector3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}
function norm(a: readonly number[]): number {
  return Math.sqrt(dot(a, a));
}
function scaled(a: Vector3, s: number): Vector3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

/**
 * Eigenvalues (ascending) and unit eigenvectors of a small symmetric matrix by cyclic Jacobi
 * rotations, as deck/linalg.py's symmetric_eigen.
 */
export function symmetricEigen(matrix: readonly (readonly number[])[]): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  const at = (m: number[][], i: number, j: number) => m[i]?.[j] ?? 0;
  const put = (m: number[][], i: number, j: number, x: number) => {
    const row = m[i];
    if (row !== undefined) row[j] = x;
  };
  let scale = 0;
  for (const row of a) for (const x of row) scale = Math.max(scale, Math.abs(x));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) off += at(a, i, j) ** 2;
    off = Math.sqrt(off);
    if (off <= 1e-15 * scale || off === 0) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = at(a, p, q);
        if (apq === 0) continue;
        const theta = (at(a, q, q) - at(a, p, p)) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const [akp, akq] = [at(a, k, p), at(a, k, q)];
          put(a, k, p, c * akp - s * akq);
          put(a, k, q, s * akp + c * akq);
        }
        for (let k = 0; k < n; k++) {
          const [apk, aqk] = [at(a, p, k), at(a, q, k)];
          put(a, p, k, c * apk - s * aqk);
          put(a, q, k, s * apk + c * aqk);
        }
        for (let k = 0; k < n; k++) {
          const [vkp, vkq] = [at(v, k, p), at(v, k, q)];
          put(v, k, p, c * vkp - s * vkq);
          put(v, k, q, s * vkp + c * vkq);
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, k) => k).sort((x, y) => at(a, x, x) - at(a, y, y));
  return { values: order.map((k) => at(a, k, k)), vectors: order.map((k) => Array.from({ length: n }, (_, i) => at(v, i, k))) };
}

/** Each face of the display mesh by tag, with the points of its own vertex run. */
export function faceSurfaces(mesh: DisplayMesh): Map<number, () => FaceSurface> {
  const out = new Map<number, () => FaceSurface>();
  for (const face of mesh.faces) {
    let made: FaceSurface | null = null;
    out.set(face.tag, () => {
      if (made !== null) return made;
      const points: Vector3[] = [];
      const normals: [number, number, number][] = [];
      for (let k = 0; k < face.vertexCount; k++) {
        const at = (face.firstVertex + k) * 3;
        points.push([mesh.positions[at] ?? 0, mesh.positions[at + 1] ?? 0, mesh.positions[at + 2] ?? 0]);
        normals.push([0, 0, 0]);
      }
      const area: [number, number, number] = [0, 0, 0];
      const triangles: FaceSurface["triangles"] = [];
      for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
        const [a, b, c] = [0, 1, 2].map((e) => (mesh.indices[t * 3 + e] ?? face.firstVertex) - face.firstVertex) as [number, number, number];
        const [pa, pb, pc] = [points[a], points[b], points[c]];
        if (pa === undefined || pb === undefined || pc === undefined) continue;
        // Twice the triangle's area times its unit normal.
        const n = cross(sub(pb, pa), sub(pc, pa));
        triangles.push({ a, b, c, n });
        for (let i = 0; i < 3; i++) area[i] = (area[i] ?? 0) + (n[i] ?? 0);
        for (const k of [a, b, c]) {
          const m = normals[k];
          if (m !== undefined) for (let i = 0; i < 3; i++) m[i] = (m[i] ?? 0) + (n[i] ?? 0);
        }
      }
      made = { points, normals, area, triangles };
      return made;
    });
  }
  return out;
}

/** An edge's polyline points from topology.json. */
function edgePoints(points: readonly number[] | undefined): Vector3[] {
  const out: Vector3[] = [];
  for (let k = 0; k + 2 < (points?.length ?? 0); k += 3) out.push([points?.[k] ?? 0, points?.[k + 1] ?? 0, points?.[k + 2] ?? 0]);
  return out;
}

/** A face's cylinder: a point on its axis, the unit axis. */
export type FittedCylinder = { point: Vector3; axis: Vector3; radius: number };

/**
 * The cylinder a cylindrical face's display mesh lies on, or null when it cannot be told, fitted as
 * the generator fits a mesh's corner nodes (deck/loads/cylindrical.py, fit_cylinders): a first
 * axis at right angles to the triangles' normals (the eigenvector of the area-weighted sum of n nᵀ
 * with the smallest eigenvalue, which must stand clear of the other two), the circle through the
 * points seen along it (Kåsa's algebraic fit), then the least-squares cylinder through every point
 * by damped Gauss-Newton steps from there (_refine). The flat triangles' normals lean off the axis
 * by the square of their size over the radius, too much for the motion check alone; the points
 * lie on the face to single precision, so the refined axis is as near as the generator's. A fit
 * whose points stand off it by more than `within` (FIT_OFF) of the face's size is no cylinder: the
 * generator refuses that face, and this leaves it to it. A caller that knows from the CAD that the
 * face is one may take points farther off (`bearingCheck.ts`): the edges of some files are.
 */
export function fitCylinder(surface: Pick<FaceSurface, "points" | "triangles">, within = FIT_OFF): FittedCylinder | null {
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const { n } of surface.triangles) {
    const length = norm(n);
    if (length === 0) continue;
    // Area-weighted: n is twice the area times the unit normal, so n nᵀ / |n| is.
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) (m[i] as number[])[j] = (m[i]?.[j] ?? 0) + ((n[i] ?? 0) * (n[j] ?? 0)) / length;
  }
  const { values, vectors } = symmetricEigen(m);
  const [smallest, second, largest] = values;
  const axisVector = vectors[0];
  if (smallest === undefined || second === undefined || largest === undefined || axisVector === undefined || !(largest > 0)) return null;
  // A strip whose normals all point one way has two small eigenvalues: no axis can be told. The
  // smallest stands clear of zero by the facets' lean only, which refining takes out; a face
  // whose normals turn all ways (a sphere's) has no axis to start from.
  if (second < 1e-6 * largest || smallest > 0.1 * second) return null;
  const count = surface.points.length;
  if (count < 6) return null;
  // The points about their centroid, over their root-mean-square distance from it (fit_cylinders).
  const centroid: Vector3 = [0, 0, 0].map((_, i) => surface.points.reduce((s, p) => s + (p[i] ?? 0), 0) / count) as unknown as Vector3;
  const scale = Math.sqrt(surface.points.reduce((s, p) => s + dot(sub(p, centroid), sub(p, centroid)), 0) / count);
  if (!(scale > 0)) return null;
  const scaledPoints = surface.points.map((p) => scaled(sub(p, centroid), 1 / scale));
  const first = startFit(scaledPoints, [axisVector[0] ?? 0, axisVector[1] ?? 0, axisVector[2] ?? 0]);
  const fit = first === null ? null : refineFit(scaledPoints, first);
  if (fit === null) return null;
  let off = 0;
  for (const p of scaledPoints) {
    const h = dot(sub(p, fit.point), fit.axis);
    const d = sub(p, fit.point);
    off = Math.max(off, Math.abs(Math.sqrt(Math.max(dot(d, d) - h * h, 0)) - fit.radius));
  }
  // A loop, not Math.max(...points): a face of more than about 65,000 points (Safari's limit on
  // a call's arguments, V8's is not much more) would throw.
  const size = scaledPoints.reduce((most, p) => Math.max(most, norm(p)), 0);
  if (off > within * size) return null;
  const big = [0, 1, 2].reduce((b, i) => (Math.abs(fit.axis[i as 0 | 1 | 2]) > Math.abs(fit.axis[b as 0 | 1 | 2]) ? i : b), 0);
  const axis = fit.axis[big as 0 | 1 | 2] < 0 ? scaled(fit.axis, -1) : fit.axis;
  return { point: [0, 1, 2].map((i) => centroid[i as 0 | 1 | 2] + scale * fit.point[i as 0 | 1 | 2]) as unknown as Vector3, axis, radius: scale * fit.radius };
}

/**
 * How far (radians) a fitted axis may lean from the true one for the points' own scatter: their
 * coordinates' single precision, or the fit's root-mean-square distance where that is larger, taken
 * through the fit's normal equations. A few 1e-6 on a bore; more on a narrow strip or a very short
 * face, whose points hold the axis less well. Infinity when the points do not hold it at all.
 */
export function axisSpread({ points }: Pick<FaceSurface, "points">, { point, axis, radius }: FittedCylinder): number {
  const e1 = perpendicular(axis);
  const e2 = cross(axis, e1);
  const jtj = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
  let farthest = 0;
  let off = 0;
  // About the points' own middle, as the fit is, so that a move of the axis and a turn of it stay apart.
  const middle = points.reduce((s, p) => s + dot(sub(p, point), axis), 0) / Math.max(points.length, 1);
  for (const p of points) {
    farthest = Math.max(farthest, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
    const d = sub(p, point);
    const h = dot(d, axis);
    const q = sub(d, scaled(axis, h));
    const rho = norm(q);
    if (rho === 0) continue;
    off += (rho - radius) ** 2;
    const [u1, u2] = [dot(q, e1) / rho, dot(q, e2) / rho];
    // Lengths over the radius, so that a turn and a move weigh alike.
    const row = [((h - middle) / radius) * u1, ((h - middle) / radius) * u2, u1, u2, 1];
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) (jtj[i] as number[])[j] = (jtj[i]?.[j] ?? 0) + (row[i] ?? 0) * (row[j] ?? 0);
  }
  const scatter = Math.max(2 ** -24 * farthest, Math.sqrt(off / Math.max(points.length, 1))) / radius;
  const turns = [0, 1].map((k) => solveLinear(jtj, [0, 1, 2, 3, 4].map((i) => (i === k ? 1 : 0)))?.[k] ?? Infinity);
  const spread = Math.max(...turns);
  return spread > 0 && Number.isFinite(spread) ? 3 * scatter * Math.sqrt(spread) : Infinity;
}

/** The display mesh's points stand off a face's own cylinder by single precision's rounding; farther than this fraction of the face's size, it is no cylinder. */
const FIT_OFF = 1e-4;
/** A fitted radius larger than this many times the face's size is a flat face (cylindrical.py FLAT). */
const FLAT = 1e4;

type Fit = { axis: Vector3; point: Vector3; radius: number; cost: number };

/** The sum of the squared distances of the points from a cylinder (cylindrical.py _cost). */
function fitCost(points: readonly Vector3[], axis: Vector3, point: Vector3, radius: number): number {
  let total = 0;
  for (const p of points) {
    const d = sub(p, point);
    const h = dot(d, axis);
    total += (Math.sqrt(Math.max(dot(d, d) - h * h, 0)) - radius) ** 2;
  }
  return total;
}

/** A first cylinder along ``axis``: Kåsa's circle through the points seen along it, at the origin's level (cylindrical.py _start). */
function startFit(points: readonly Vector3[], axis: Vector3): Fit | null {
  const e1 = perpendicular(axis);
  const e2 = cross(axis, e1);
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const rhs = [0, 0, 0];
  for (const p of points) {
    const [x, y] = [dot(p, e1), dot(p, e2)];
    const row = [x, y, 1];
    const s = x * x + y * y;
    for (let i = 0; i < 3; i++) {
      rhs[i] = (rhs[i] ?? 0) - (row[i] ?? 0) * s;
      for (let j = 0; j < 3; j++) (m[i] as number[])[j] = (m[i]?.[j] ?? 0) + (row[i] ?? 0) * (row[j] ?? 0);
    }
  }
  const solved = solve3(m, rhs);
  if (solved === null) return null;
  const [d, e, f] = solved;
  const [cx, cy] = [-d / 2, -e / 2];
  const squared = cx * cx + cy * cy - f;
  if (!(squared > 0 && squared < FLAT * FLAT)) return null;
  const point: Vector3 = [0, 1, 2].map((i) => cx * e1[i as 0 | 1 | 2] + cy * e2[i as 0 | 1 | 2]) as unknown as Vector3;
  const radius = Math.sqrt(squared);
  return { axis, point, radius, cost: fitCost(points, axis, point, radius) };
}

/** The point of the axis through ``point`` nearest the origin (cylindrical.py _centred). */
function centred(axis: Vector3, point: Vector3): Vector3 {
  return sub(point, scaled(axis, dot(point, axis)));
}

/**
 * The least-squares cylinder through the points from ``start`` by damped Gauss-Newton steps over
 * two turns of the axis, two moves of its point and the radius (cylindrical.py _refine); null when
 * it runs away, as on a flat face.
 */
function refineFit(points: readonly Vector3[], start: Fit): Fit | null {
  let fit = start;
  let damping = 1e-3;
  for (let iteration = 0; iteration < 200; iteration++) {
    const e1 = perpendicular(fit.axis);
    const e2 = cross(fit.axis, e1);
    const jtj = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
    const jtr = [0, 0, 0, 0, 0];
    for (const p of points) {
      const d = sub(p, fit.point);
      const h = dot(d, fit.axis);
      const q = sub(d, scaled(fit.axis, h));
      const rho = norm(q);
      if (rho === 0) continue;
      const [u1, u2] = [dot(q, e1) / rho, dot(q, e2) / rho];
      const row = [-h * u1, -h * u2, -u1, -u2, -1];
      const r = rho - fit.radius;
      for (let i = 0; i < 5; i++) {
        jtr[i] = (jtr[i] ?? 0) + (row[i] ?? 0) * r;
        for (let j = 0; j < 5; j++) (jtj[i] as number[])[j] = (jtj[i]?.[j] ?? 0) + (row[i] ?? 0) * (row[j] ?? 0);
      }
    }
    const floor = (1e-12 * [0, 1, 2, 3, 4].reduce((s, i) => s + (jtj[i]?.[i] ?? 0), 0)) / 5;
    let improved = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      const a = jtj.map((row, i) => row.map((x, j) => (i === j ? x + damping * (x + floor) : x)));
      const step = solveLinear(a, jtr.map((x) => -x));
      if (step === null || !step.every(Number.isFinite)) return null;
      const [s0, s1, s2, s3, s4] = step as [number, number, number, number, number];
      const turned = [0, 1, 2].map((i) => fit.axis[i as 0 | 1 | 2] + s0 * e1[i as 0 | 1 | 2] + s1 * e2[i as 0 | 1 | 2]) as unknown as Vector3;
      const axis = scaled(turned, 1 / norm(turned));
      const moved = [0, 1, 2].map((i) => fit.point[i as 0 | 1 | 2] + s2 * e1[i as 0 | 1 | 2] + s3 * e2[i as 0 | 1 | 2]) as unknown as Vector3;
      const radius = fit.radius + s4;
      if (!(radius > 0 && radius < FLAT)) return null;
      const point = centred(axis, moved);
      const cost = fitCost(points, axis, point, radius);
      if (cost <= fit.cost) {
        const small = Math.max(...step.map(Math.abs)) < 1e-13;
        fit = { axis, point, radius, cost };
        damping = Math.max(damping / 10, 1e-12);
        improved = !small;
        break;
      }
      damping *= 10;
    }
    if (!improved) return fit;
  }
  return fit;
}

/** x with a x = b by Gaussian elimination with partial pivoting, or null when a is singular. */
function solveLinear(a: readonly (readonly number[])[], b: readonly number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i] ?? 0]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]?.[c] ?? 0) > Math.abs(m[pivot]?.[c] ?? 0)) pivot = r;
    const top = m[pivot] as number[];
    if ((top[c] ?? 0) === 0) return null;
    [m[c], m[pivot]] = [top, m[c] as number[]];
    const row = m[c] as number[];
    for (let r = c + 1; r < n; r++) {
      const other = m[r] as number[];
      const f = (other[c] ?? 0) / (row[c] ?? 1);
      for (let k = c; k <= n; k++) other[k] = (other[k] ?? 0) - f * (row[k] ?? 0);
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    const row = m[r] as number[];
    let s = row[n] ?? 0;
    for (let k = r + 1; k < n; k++) s -= (row[k] ?? 0) * (x[k] ?? 0);
    x[r] = s / (row[r] ?? 1);
  }
  return x;
}

/** x with m x = b for a 3 × 3 matrix by Cramer's rule, or null when m is singular. */
function solve3(m: number[][], b: number[]): [number, number, number] | null {
  const g = (i: number, j: number) => m[i]?.[j] ?? 0;
  const det3 = (c0: number[], c1: number[], c2: number[]) =>
    (c0[0] ?? 0) * ((c1[1] ?? 0) * (c2[2] ?? 0) - (c1[2] ?? 0) * (c2[1] ?? 0)) -
    (c1[0] ?? 0) * ((c0[1] ?? 0) * (c2[2] ?? 0) - (c0[2] ?? 0) * (c2[1] ?? 0)) +
    (c2[0] ?? 0) * ((c0[1] ?? 0) * (c1[2] ?? 0) - (c0[2] ?? 0) * (c1[1] ?? 0));
  const cols = [0, 1, 2].map((j) => [g(0, j), g(1, j), g(2, j)]) as [number[], number[], number[]];
  const det = det3(cols[0], cols[1], cols[2]);
  let scale = 0;
  for (const c of cols) for (const x of c) scale = Math.max(scale, Math.abs(x));
  if (!(Math.abs(det) > 1e-14 * scale ** 3)) return null;
  const with_ = (k: number) => cols.map((c, j) => (j === k ? b : c)) as [number[], number[], number[]];
  return [det3(...with_(0)) / det, det3(...with_(1)) / det, det3(...with_(2)) / det];
}

/** A unit vector at right angles to unit vector a, the same for the same a (constraints.py). */
function perpendicular(a: Vector3): Vector3 {
  const axis = [0, 1, 2].reduce((best, i) => (Math.abs(a[i as 0 | 1 | 2]) < Math.abs(a[best as 0 | 1 | 2]) ? i : best), 0);
  const e = GLOBAL_AXES[axis] as Vector3;
  const d = dot(a, e);
  const v: Vector3 = [e[0] - d * a[0], e[1] - d * a[1], e[2] - d * a[2]];
  return scaled(v, 1 / norm(v));
}

/** The radial, tangential and axial unit directions at a point of a cylinder (cylindrical.py Cylinder.directions). */
function cylinderDirections(cylinder: FittedCylinder, p: Vector3): [Vector3, Vector3, Vector3] | null {
  const d = sub(p, cylinder.point);
  const along = dot(d, cylinder.axis);
  const r: Vector3 = [d[0] - along * cylinder.axis[0], d[1] - along * cylinder.axis[1], d[2] - along * cylinder.axis[2]];
  const length = norm(r);
  if (!(length > 0)) return null;
  const radial = scaled(r, 1 / length);
  return [radial, cross(cylinder.axis, radial), cylinder.axis];
}

/** A length quantity in metres, or null when it is not one the table knows. */
function metres(q: { value: number; unit: string }): number | null {
  const unit = unitsTable.kinds.length?.units[q.unit];
  return unit === undefined ? null : q.value * unit.factor;
}

/** One point's constraint: u·direction = value (metres), from the support at index ``support``. */
type Constraint = { support: number; direction: Vector3; value: number };

/** What a support holds: its constraints at each of its points, with the bodies each point is on. */
type SupportRows = { support: number; points: { point: Vector3; bodies: readonly number[]; constraints: Constraint[] }[]; faces: readonly number[]; edges: readonly number[] };

/** The axes a prescribed displacement's components are along (M16.1), or null when its system has none yet. */
function displacementAxesOf(spec: SimulationSpec, support: Extract<Support, { type: "displacement" }>): Axes | null {
  if (support.coordinateSystem === undefined || support.coordinateSystem === null) return GLOBAL_AXES;
  const system = (spec.coordinateSystems ?? []).find((s) => s.id === support.coordinateSystem);
  if (system === undefined) return null;
  const axes = systemAxes(system);
  return typeof axes === "string" ? null : axes;
}

/**
 * Each support's constraints at each of its points, as node_constraints makes them at the mesh's
 * nodes; null when one cannot be told here (a face or edge the display mesh or topology lacks, a
 * value not entered, a cylinder not fitted), which leaves the check to the generator.
 */
function supportRows(spec: SimulationSpec, topology: HeldTopology, surfaces: Map<number, () => FaceSurface>): SupportRows[] | null {
  const edges = new Map((topology.edges ?? []).map((e) => [e.tag, e]));
  const faceBodies = new Map(topology.faces.map((f) => [f.tag, f.bodies ?? []]));
  const edgeBodies = (tag: number) => [...new Set((edges.get(tag)?.faces ?? []).flatMap((f) => faceBodies.get(f) ?? []))];
  const out: SupportRows[] = [];
  for (const [k, support] of spec.supports.entries()) {
    const facePoints = (tag: number) => surfaces.get(tag)?.() ?? null;
    const points: SupportRows["points"] = [];
    let bodies: readonly number[] = [];
    const along = (pts: readonly Vector3[], directions: readonly Vector3[], values: readonly number[]) => {
      for (const point of pts) points.push({ point, bodies, constraints: directions.map((direction, i) => ({ support: k, direction, value: values[i] ?? 0 })) });
    };
    const ownEdges = supportEdges(support);
    const faces = support.faces;
    if (support.type === "fixed" || support.type === "displacement") {
      let directions: Vector3[] = [...GLOBAL_AXES];
      let values = [0, 0, 0];
      if (support.type === "displacement") {
        const axes = displacementAxesOf(spec, support);
        if (axes === null) return null;
        directions = [];
        values = [];
        for (const [i, axis] of displacementAxes.entries()) {
          const c = support[axis];
          if (c === null) return null;
          if (c === "free") continue;
          const m = metres(c);
          if (m === null) return null;
          directions.push(axes[i] as Vector3);
          values.push(m);
        }
      }
      for (const tag of faces) {
        const surface = facePoints(tag);
        if (surface === null) return null;
        bodies = faceBodies.get(tag) ?? [];
        along(surface.points, directions, values);
      }
      for (const tag of ownEdges) {
        const pts = edgePoints(edges.get(tag)?.points);
        if (pts.length === 0) return null;
        bodies = edgeBodies(tag);
        along(pts, directions, values);
      }
    } else if (support.type === "frictionless" || support.type === "symmetry") {
      // A frictionless support holds flat faces only, along the face's normal; the generator refuses another.
      // Symmetry is written as one (M21.9, ADR-312).
      const types = new Map(topology.faces.map((f) => [f.tag, f.type]));
      for (const tag of faces) {
        const surface = facePoints(tag);
        const type = types.get(tag);
        if (surface === null || !(norm(surface.area) > 0) || (type !== undefined && type !== "plane")) return null;
        bodies = faceBodies.get(tag) ?? [];
        along(surface.points, [scaled(surface.area, 1 / norm(surface.area))], [0]);
      }
    } else if (support.type === "elastic") {
      // A grounded spring at each point along its normal (loads/elastic.py): it resists motion along it.
      for (const tag of faces) {
        const surface = facePoints(tag);
        if (surface === null) return null;
        const own = faceBodies.get(tag) ?? [];
        surface.points.forEach((point, i) => {
          const n = surface.normals[i];
          const length = n === undefined ? 0 : norm(n);
          if (n !== undefined && length > 0) points.push({ point, bodies: own, constraints: [{ support: k, direction: scaled(n, 1 / length), value: 0 }] });
        });
      }
    } else if (support.type === "cylindrical") {
      const held = cylindricalDirections.flatMap((d, i) => (support[d] === "fixed" ? [i] : []));
      if (held.length === 0) return null;
      for (const tag of faces) {
        const surface = facePoints(tag);
        if (surface === null) return null;
        const cylinder = fitCylinder(surface);
        if (cylinder === null) return null;
        bodies = faceBodies.get(tag) ?? [];
        for (const point of surface.points) {
          const directions = cylinderDirections(cylinder, point);
          if (directions === null) return null;
          along([point], held.map((i) => directions[i] as Vector3), held.map(() => 0));
        }
      }
    }
    out.push({ support: k, points, faces, edges: ownEdges });
  }
  return out;
}

/**
 * The rigid-body motions the rows leave free, in words (constraints.py free_motions), with the
 * cylinders of cylindrical supports' faces to name a slide along or a turn about one of their axes.
 * ``box`` is the piece's points' box, whose centre and half diagonal scale the turns.
 */
export function freeMotions(rows: readonly Row[], box: { lo: Vector3; hi: Vector3 }, axes: readonly { face: number; cylinder: FittedCylinder }[] = []): string[] {
  const centre: Vector3 = [0, 1, 2].map((i) => (box.lo[i as 0 | 1 | 2] + box.hi[i as 0 | 1 | 2]) / 2) as unknown as Vector3;
  const radius = norm(sub(box.hi, box.lo)) / 2 || 1;
  const matrix = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0, 0]);
  for (const { point, direction } of rows) {
    const arm = scaled(sub(point, centre), 1 / radius);
    const row = [...direction, ...cross(arm, direction)];
    for (let i = 0; i < 6; i++) {
      const target = matrix[i] as number[];
      const ri = row[i] ?? 0;
      for (let j = 0; j < 6; j++) target[j] = (target[j] ?? 0) + ri * (row[j] ?? 0);
    }
  }
  const { values, vectors } = symmetricEigen(matrix);
  const largest = values[values.length - 1] ?? 0;
  if (!(largest > 0)) return [...MOTIONS];
  const free = vectors.filter((_, k) => (values[k] ?? 0) < RIGID * largest);
  if (free.length === 0) return [];
  const candidates: [string, number[]][] = MOTIONS.map((name, k) => [name, [0, 1, 2, 3, 4, 5].map((i) => (i === k ? 1 : 0))]);
  for (const { face, cylinder } of axes) {
    const a = cylinder.axis;
    const t = cross(a, sub(centre, cylinder.point));
    const turn = [...t, ...scaled(a, radius)];
    const length = norm(turn);
    candidates.push([`slide along the axis of face ${face}`, [...a, 0, 0, 0]]);
    candidates.push([`turn about the axis of face ${face}`, turn.map((x) => x / length)]);
  }
  const named: string[] = [];
  const spanned: number[][] = [];
  for (const [name, g] of candidates) {
    const inFree = Math.sqrt(free.reduce((s, v) => s + dot(v, g) ** 2, 0));
    if (inFree <= 1 - 1e-6) continue;
    let rest = [...g];
    for (const q of spanned) {
      const c = dot(rest, q);
      rest = rest.map((x, i) => x - c * (q[i] ?? 0));
    }
    const size = norm(rest);
    if (size > 1e-3) {
      named.push(name);
      spanned.push(rest.map((x) => x / size));
    }
  }
  if (named.length < free.length) {
    const others = free.length - named.length;
    named.push(`move in ${others} other way${others > 1 ? "s" : ""}`);
  }
  return named;
}

/** "a", "a and b", "a, b and c" (constraints.py _listed). */
function listed(words: readonly string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** How many rigid-body modes a list of free motions makes: one each, "move in N other ways" N. */
export function motionCount(motions: readonly string[]): number {
  return motions.reduce((n, m) => {
    const other = /^move in (\d+) other ways?$/.exec(m);
    return n + (other === null ? 1 : Number(other[1]));
  }, 0);
}

/**
 * The bodies joined into one piece (deck/loads/tie.py body_groups): by a tied bond (unreachedBodies
 * of simulation.ts reads bonds the same way) or a face they share (M20.6b). Each sorted, in order
 * of the smallest tag.
 */
export function bodyGroups(spec: SimulationSpec, topology: HeldTopology): number[][] {
  const parent = new Map<number, number>(topology.bodies.map((b) => [b.tag, b.tag]));
  const root = (tag: number): number => {
    let r = tag;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r) ?? r;
    return r;
  };
  const join = (first: number, second: number) => {
    const [a, b] = [root(first), root(second)];
    if (a !== b && parent.has(a) && parent.has(b)) parent.set(Math.max(a, b), Math.min(a, b));
  };
  const candidates = bondCandidates(spec, topology);
  for (const bond of specBonds(spec, topology)) {
    const [first, second] = candidates.get(bondKey(bond.faces)) ?? [];
    if (bondIsTied(bond.status) && first !== undefined && second !== undefined) join(first, second);
  }
  for (const face of topology.faces) {
    const [owner, ...others] = face.bodies ?? [];
    if (owner !== undefined) for (const other of others) join(owner, other);
  }
  const groups = new Map<number, number[]>();
  for (const tag of topology.bodies.map((b) => b.tag).sort((a, b) => a - b)) groups.set(root(tag), [...(groups.get(root(tag)) ?? []), tag]);
  return [...groups.values()];
}

/** A pre-run message of this check: severity "error" stops the run, as the generator would. */
export type HeldMessage = { item: string; severity: "error" | "warning" | "info"; id: string; message: string };

/** What the check found: its messages, and the rigid-body modes a modal analysis is expected to have (null when not told). */
export type HeldCheck = { messages: HeldMessage[]; rigidModes: number | null };

/** The key of a point to tell when two supports hold the same one: its coordinates in single precision. */
function pointKey(p: Vector3): string {
  return `${Math.fround(p[0])},${Math.fround(p[1])},${Math.fround(p[2])}`;
}

/**
 * Which bodies' points can be one node of the mesh, as a function of a point's bodies to a key:
 * bodies are meshed apart and share no nodes (ADR-058) unless they share a face (share topology,
 * M20.6b), so two bodies that only touch meet at points of the same coordinates that are two nodes
 * (deck/loads/tie.py body_groups joins bodies by the nodes they share in the same way). A point
 * whose bodies are not known is keyed by its coordinates alone.
 */
function meshedTogether(topology: HeldTopology): (bodies: readonly number[]) => string {
  const parent = new Map<number, number>(topology.bodies.map((b) => [b.tag, b.tag]));
  const root = (tag: number): number => {
    let r = tag;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r) ?? r;
    return r;
  };
  for (const face of topology.faces) {
    const [owner, ...others] = face.bodies ?? [];
    if (owner === undefined) continue;
    for (const other of others) {
      const [a, b] = [root(owner), root(other)];
      if (a !== b && parent.has(a) && parent.has(b)) parent.set(Math.max(a, b), Math.min(a, b));
    }
  }
  return (bodies) => (bodies[0] === undefined ? "?" : `${root(bodies[0])}`);
}

/** An orthonormal basis of the span of ``directions``, by Gram-Schmidt in their order. */
function basisOf(directions: readonly Vector3[]): Vector3[] {
  const basis: Vector3[] = [];
  for (const d of directions) {
    let v: Vector3 = [...d];
    for (const q of basis) v = sub(v, scaled(q, dot(v, q)));
    const length = norm(v);
    if (length > INDEPENDENT) basis.push(scaled(v, 1 / length));
  }
  return basis;
}

/** True when the constraints at one point can all be met (constraints.py hold): least squares over their span, then each checked. */
function agree(constraints: readonly Constraint[]): boolean {
  const scale = Math.max(...constraints.map((c) => Math.abs(c.value)));
  if (scale === 0) return true;
  const basis = basisOf(constraints.map((c) => c.direction));
  const rows = constraints.map((c) => basis.map((q) => dot(c.direction, q)));
  const r = basis.length;
  const normal = Array.from({ length: 3 }, (_, i) => Array.from({ length: 3 }, (_, j) => (i < r && j < r ? rows.reduce((s, row) => s + (row[i] ?? 0) * (row[j] ?? 0), 0) : i === j ? 1 : 0)));
  const rhs = [0, 1, 2].map((i) => (i < r ? rows.reduce((s, row, k) => s + (row[i] ?? 0) * (constraints[k]?.value ?? 0), 0) : 0));
  const values = solve3(normal, rhs);
  if (values === null) return true;
  const miss = Math.max(...rows.map((row, k) => Math.abs(dot(row, values.slice(0, r)) - (constraints[k]?.value ?? 0))));
  return miss <= AGREE * scale;
}

/** The words for a support in a conflict: 'prescribed displacement "Pull"'. */
function supportWords(support: Support): string {
  return `${supportKinds[support.type].toLowerCase()} "${support.name}"`;
}

/** The model's length as the messages write a point: metres to six digits. */
function at(p: Vector3): string {
  return `(${p.map((x) => Number(x.toPrecision(6))).join(", ")}) m`;
}

/**
 * The supports' checks before a run (SPEC 8.3, 10.5 rows 5 and 6; M21.8, ADR-310), read from the
 * preparation's topology and display mesh:
 * - two supports that ask a point they both hold to move in different ways: an error, in the deck
 *   generator's words (constraints.py hold);
 * - in a linear static or thermal stress analysis, each piece of bonded bodies a support holds but
 *   leaves free to move as a rigid body: an error, in the generator's words (check_held); a piece
 *   no support holds at all is unheldBodyMessages' (prerun.ts);
 * - in a modal analysis, the rigid-body modes to expect: info when nothing holds the model (a
 *   free-free model), a warning for each piece left free while others are held, and a warning when
 *   the number of modes asked for is not more than the rigid-body modes, whose frequencies are all
 *   at or near zero;
 * - each support that holds points of a bond's faces: info, since a node there is held, not tied, in
 *   the directions the support holds (SPEC 8.3's first row; deck/loads/tie.py ties a follower node
 *   only in its free directions).
 * Empty, with no count, for a steady-state thermal analysis, a setup whose supports are not complete
 * (the pre-run list asks for what is missing), or one this cannot read.
 */
export function heldCheck(given: SimulationSpec, topology: HeldTopology, display: DisplayMesh | null): HeldCheck {
  // A suppressed support holds nothing (M21.9, ADR-312): the check reads the setup as solved.
  const spec = solvedSetup(given);
  const none: HeldCheck = { messages: [], rigidModes: null };
  const modal = spec.analysis === "modal";
  if (spec.analysis === "steady_thermal" || display === null) return none;
  const labels = bodyLabels(topology, spec.bodies);
  const name = (tag: number) => {
    const label = labels.get(tag);
    return label === undefined || label === `Body ${tag}` ? `${tag}` : `"${label}"`;
  };
  const groups = bodyGroups(spec, topology);
  const messages: HeldMessage[] = [];

  const surfaces = faceSurfaces(display);
  if (spec.supports.length === 0) {
    if (!modal) return none;
    const count = 6 * groups.length;
    const pieces = groups.length === 1 ? "the model" : `each of its ${groups.length} pieces`;
    messages.push({
      item: "supports",
      severity: "info",
      id: "modal:free-free",
      message: `No support holds the model, so ${pieces} vibrates freely: its first ${count} modes are rigid-body modes, at or near zero frequency, six for each piece of bodies bonded together.`,
    });
    modesAsked(spec, count, messages);
    return { messages, rigidModes: count };
  }
  const rows = supportRows(spec, topology, surfaces);
  if (rows === null) return none;

  // Conflicts: two supports holding one point that ask it to move in different ways. An elastic
  // support's springs are elements of their own, not constraints (constraints.py node_constraints):
  // they hold a point nothing else holds and give way to one that does, so they meet no other.
  // A point is one node only within bodies meshed together: two bodies that touch along an edge
  // or a face meet at points of the same coordinates that are two nodes, which the generator never
  // finds in conflict.
  const together = meshedTogether(topology);
  const byPoint = new Map<string, { point: Vector3; constraints: Constraint[]; supports: Set<number> }>();
  for (const support of rows) {
    if (spec.supports[support.support]?.type === "elastic") continue;
    for (const { point, bodies, constraints } of support.points) {
      const key = `${together(bodies)}|${pointKey(point)}`;
      const entry = byPoint.get(key) ?? { point, constraints: [], supports: new Set<number>() };
      entry.constraints.push(...constraints);
      entry.supports.add(support.support);
      byPoint.set(key, entry);
    }
  }
  const reported = new Set<string>();
  for (const { point, constraints, supports } of byPoint.values()) {
    if (supports.size < 2 || agree(constraints)) continue;
    const which = [...supports].sort((a, b) => a - b);
    const key = which.join(" ");
    if (reported.has(key)) continue;
    reported.add(key);
    const words = which.map((k) => spec.supports[k]).filter((s): s is Support => s !== undefined);
    messages.push({
      item: words[0]?.id ?? "supports",
      severity: "error",
      id: `supports:conflict:${which.map((k) => spec.supports[k]?.id).join(":")}`,
      message: `The ${words.map(supportWords).join(" and the ")} meet at the point ${at(point)} and ask it to move in different ways. Change them so that they agree where their faces touch.`,
    });
  }

  // Rigid-body motions, piece by piece.
  const facesOf = new Map<number, number>();
  for (const face of topology.faces) {
    const owner = face.bodies?.[0];
    if (owner !== undefined) facesOf.set(face.tag, owner);
  }
  const cylinders: { face: number; body: number | undefined; cylinder: FittedCylinder }[] = [];
  for (const support of spec.supports) {
    if (support.type !== "cylindrical") continue;
    for (const face of support.faces) {
      const surface = surfaces.get(face)?.();
      const cylinder = surface === undefined ? null : fitCylinder(surface);
      if (cylinder !== null) cylinders.push({ face, body: facesOf.get(face), cylinder });
    }
  }
  let rigidModes = 0;
  const pieceRows = groups.map(() => [] as Row[]);
  const groupOf = new Map<number, number>();
  groups.forEach((group, k) => {
    for (const tag of group) groupOf.set(tag, k);
  });
  for (const support of rows) {
    for (const { point, bodies, constraints } of support.points) {
      // A point is in the piece of the body its face or edge is on (one piece: every point).
      const pieces = new Set(groups.length === 1 ? [0] : bodies.flatMap((b) => (groupOf.has(b) ? [groupOf.get(b) as number] : [])));
      if (pieces.size === 0) return none;
      for (const k of pieces) for (const c of constraints) pieceRows[k]?.push({ point, direction: c.direction });
    }
  }
  // Every point of a piece's bodies' faces scales its turns, as every node of the piece does.
  const boxes = groups.map((group) => pieceBox(new Set(group), topology, display));
  for (const [k, group] of groups.entries()) {
    const own = pieceRows[k] ?? [];
    const box = boxes[k];
    if (box === null || box === undefined) return none;
    const held = own.length > 0;
    const motions = held ? freeMotions(own, box, cylinders.filter((c) => c.body !== undefined && group.includes(c.body))) : [...MOTIONS];
    rigidModes += motionCount(motions);
    if (motions.length === 0) continue;
    const one = group.length === 1;
    const what = groups.length === 1 ? "the part" : one ? `body ${name(group[0] as number)}` : `bodies ${listed(group.map(name))} (bonded to each other)`;
    if (!modal) {
      // A piece no support holds is told by unheldBodyMessages; here a piece held only in part.
      if (!held) continue;
      const cylindrical = cylinders.length > 0 ? ", and a cylindrical support only in the directions it fixes: Tangential stops a turn about its axis, Axial a slide along it" : "";
      const advice =
        groups.length === 1
          ? "CalculiX would solve this without a warning and give meaningless displacements. Add supports that stop these motions, for example a fixed support or frictionless supports on faces facing other directions " +
            `(an elastic support only resists motion along its faces' normals${cylindrical}).`
          : "Bodies are joined only by the bonds listed under Bonds. CalculiX would solve this without a warning and give meaningless displacements. Add supports on each free body, or keep a bond that joins it to a held body.";
      messages.push({
        item: "supports",
        severity: "error",
        id: `supports:free:${group.join(" ")}`,
        message: `The supports do not hold ${what} in place: it can still ${listed(motions)}. ${advice}`,
      });
    } else {
      const count = motionCount(motions);
      const how = held ? `the supports leave ${what} free to ${listed(motions)}` : `no support holds ${what} and no bond joins ${one ? "it" : "them"} to a held body`;
      messages.push({
        item: "supports",
        severity: "warning",
        id: `modal:free:${group.join(" ")}`,
        message: `In this modal analysis ${how}, so ${count === 1 ? "one mode is a rigid-body mode" : `${count} modes are rigid-body modes`}, at or near zero frequency. If ${one || groups.length === 1 ? "it" : "they"} should be held or joined to a held body, add a support or keep a bond that joins ${one || groups.length === 1 ? "it" : "them"}.`,
      });
    }
  }
  if (modal) modesAsked(spec, rigidModes, messages);
  messages.push(...tiedAndHeld(spec, topology, rows));
  return { messages, rigidModes: modal ? rigidModes : null };
}

/** A warning when a modal analysis asks for no more modes than its rigid-body modes, which are all at or near zero. */
function modesAsked(spec: SimulationSpec, rigid: number, messages: HeldMessage[]) {
  const modes = spec.modes ?? null;
  if (modes === null || rigid === 0 || modes > rigid) return;
  messages.push({
    item: "analysis",
    severity: "warning",
    id: `modal:modes:${rigid}`,
    message: `The analysis asks for ${modes} ${modes === 1 ? "mode" : "modes"}, and the model has ${rigid} rigid-body ${rigid === 1 ? "mode" : "modes"}, so every frequency found would be at or near zero. Ask for more than ${rigid} modes under Analysis to find the bodies' own vibrations.`,
  });
}

/** The box of every point of a piece's faces, or null when one of its faces is missing from the display mesh. */
function pieceBox(group: ReadonlySet<number>, topology: HeldTopology, display: DisplayMesh): { lo: Vector3; hi: Vector3 } | null {
  const runs = new Map(display.faces.map((f) => [f.tag, f]));
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const face of topology.faces) {
    if (!(face.bodies ?? []).some((b) => group.has(b))) continue;
    const run = runs.get(face.tag);
    if (run === undefined) return null;
    for (let v = run.firstVertex; v < run.firstVertex + run.vertexCount; v++) {
      for (let i = 0; i < 3; i++) {
        const x = display.positions[v * 3 + i] ?? 0;
        lo[i] = Math.min(lo[i] ?? Infinity, x);
        hi[i] = Math.max(hi[i] ?? -Infinity, x);
      }
    }
  }
  if (!Number.isFinite(lo[0])) return null;
  return { lo: [lo[0] ?? 0, lo[1] ?? 0, lo[2] ?? 0], hi: [hi[0] ?? 0, hi[1] ?? 0, hi[2] ?? 0] };
}

/**
 * Info for each support that holds points of a tied bond's faces (SPEC 8.3's first row, resolved
 * by rule): the deck ties a following node only in the directions no support holds, so there the
 * support wins (deck/loads/tie.py). Which face of the pair follows is the mesh's (its finer side)
 * unless the setup chose, so both faces are read.
 */
function tiedAndHeld(spec: SimulationSpec, topology: HeldTopology, rows: readonly SupportRows[]): HeldMessage[] {
  const out: HeldMessage[] = [];
  const edgeFaces = new Map((topology.edges ?? []).map((e) => [e.tag, e.faces ?? []]));
  const neighbours = new Map<number, Set<number>>();
  for (const edge of topology.edges ?? []) {
    for (const f of edge.faces ?? []) {
      const set = neighbours.get(f) ?? new Set<number>();
      for (const g of edge.faces ?? []) set.add(g);
      neighbours.set(f, set);
    }
  }
  const bonds = specBonds(spec, topology).filter((b) => bondIsTied(b.status));
  if (bonds.length === 0) return out;
  for (const support of rows) {
    const s = spec.supports[support.support];
    if (s === undefined) continue;
    // Faces the support holds points of: its own, the faces next to them along an edge, and those its edges bound.
    const touched = new Set<number>();
    for (const f of support.faces) for (const g of neighbours.get(f) ?? [f]) touched.add(g);
    for (const e of support.edges) for (const g of edgeFaces.get(e) ?? []) touched.add(g);
    const met = bonds.filter((b) => b.faces.some((f) => touched.has(f)));
    if (met.length === 0) continue;
    const pairs = met.map((b) => `faces ${b.faces[0]} and ${b.faces[1]}`);
    out.push({
      item: s.id,
      severity: "info",
      id: `supports:tied:${s.id}`,
      message: `${supportKinds[s.type]} "${s.name}" holds nodes of the bonded ${met.length === 1 ? "pair" : "pairs"} ${listed(pairs)}. Where it does, a node of the face that follows is held in the directions the support holds and tied in the others only: the support comes first.`,
    });
  }
  return out;
}
