// SPDX-License-Identifier: AGPL-3.0-or-later
// Stress linearisation along a classification line (SPEC 11.4; M21.1, ADR-286). Physics-critical.
//
// A classification line (SCL) is a straight line through a wall, from a point on its inner surface
// (x = 0) to one on its outer surface (x = t). The run's nodal-averaged stress tensor is sampled at
// an odd number of evenly spaced points along it, through the path plot's sampling (path.ts,
// ADR-285: each point valued by its element's own shape functions), turned into the line's local
// frame (x through the thickness, y hoop, z meridional), and split into
//
//   membrane  σm = (1/t) ∫ σ dx,
//   bending   σb = (6/t²) ∫ σ (x − t/2) dx, the linear part statically equivalent to the moment
//             about the middle, −σb at the start and +σb at the end,
//   peak      σF = σ − (σm ± σb) at either end,
//
// component by component, with the trapezoid rule (half-weight end points). Equivalent stresses
// (von Mises, Tresca) are worked out from each tensor, never from averaged equivalents (Mackenzie,
// PVP2017). The ASME VIII-2 Annex 5-A method gives bending only to the hoop and meridional normal
// stresses; EN 13445-3 Annex C gives it to every component.
//
// Ratios of the linearised equivalent stresses to the reference limits the user entered are
// figures only: the tool never says whether a limit is met.

import { type Axes, cross, rotateTensor, type Vector3 } from "@clearfea/spec";
import { PathError, type PathSamples, type Point3, pathLength, samplePath } from "./path";
import type { VolumeMesh } from "./section";

/** The samples a new line takes (SPEC 11.4: an odd number, 47 by default), and the fewest and most. */
export const DEFAULT_LINE_SAMPLES = 47;
export const MIN_LINE_SAMPLES = 3;
export const MAX_LINE_SAMPLES = 999;

/** Six components in the result files' order: xx, yy, zz, xy, yz, zx; in a line's frame x is
 * through the thickness, y hoop and z meridional. */
export type Tensor6 = readonly [number, number, number, number, number, number];

export type LinearisationMethod = "asme" | "en";

/** The components the ASME method gives bending to: the hoop (yy) and meridional (zz) normal stresses. */
const ASME_BENDING: Tensor6 = [0, 1, 1, 0, 0, 0];

/**
 * Why `count` cannot be a line's number of samples, or null when it can: a whole odd number, so a
 * sample lies at the middle, from MIN_LINE_SAMPLES to MAX_LINE_SAMPLES.
 */
export function sampleCountProblem(count: number | null): string | null {
  const range = `${MIN_LINE_SAMPLES} to ${MAX_LINE_SAMPLES}`;
  if (count === null || !Number.isFinite(count)) return `Enter an odd number of points along the line, ${range}.`;
  if (!Number.isInteger(count) || count < MIN_LINE_SAMPLES || count > MAX_LINE_SAMPLES) {
    return `Take an odd number of points along the line, ${range}.`;
  }
  if (count % 2 === 0) {
    return `Take an odd number of points along the line, so that one lies at its middle: ${count - 1} or ${count + 1}, not ${count}.`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The line's frame.

/** The frame a line's stresses are given in: its three unit axes as rows, in global components. */
export type LineFrame = {
  axes: Axes;
  /** automatic (ADR-286), or about the named coordinate system's z axis. */
  kind: "automatic" | "system";
  /** The coordinate system's name, for a frame about one. */
  system?: string;
};

/** A coordinate system a line's hoop direction goes round: its axes (rows) and origin in metres. */
export type HoopSystem = { name: string; axes: Axes; origin: Vector3 };

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scaled = (a: Vector3, k: number): Vector3 => [a[0] * k, a[1] * k, a[2] * k];
const minus = (a: Vector3, b: Vector3): Vector3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vector3): Vector3 | null => {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length > 0 && Number.isFinite(length) ? scaled(a, 1 / length) : null;
};
/** The part of a at right angles to the unit vector x. */
const square = (a: Vector3, x: Vector3): Vector3 => minus(a, scaled(x, dot(a, x)));

/** The global axes, for the automatic frame. */
const GLOBAL: readonly Vector3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/**
 * A hoop direction this close to the line (the sine of the angle between them) leaves no hoop
 * direction across the line: the line runs round the system's axis.
 */
const ALONG_HOOP = 1e-3;

/**
 * The line's frame (SPEC 11.4): x along the line from start to end; about a coordinate system, y
 * is the system's hoop direction (z × r, as the result view's cylindrical components, ADR-139) at
 * the line's middle, made square to x, and z = x × y, the meridional direction. The automatic
 * frame takes z from the global axis most nearly square to the line (on a tie, the one the model
 * is longest along, as a vessel's axis is), made square to x, and y = z × x. `extent` is the
 * model's size along X, Y and Z, `size` its diagonal. A message when the frame cannot be made.
 */
export function lineFrame(start: Vector3, end: Vector3, system: HoopSystem | null, extent: Vector3, size: number): LineFrame | string {
  const x = unit(minus(end, start));
  if (x === null) return "The line's two ends are at one place. Move one of them.";
  if (system !== null) {
    const middle: Vector3 = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2];
    const axis = system.axes[2];
    const radial = square(minus(middle, system.origin), axis);
    if (Math.hypot(...radial) <= 1e-9 * size) {
      return `The line's middle lies on the axis of coordinate system "${system.name}", where there is no hoop direction. Pick another system, or the automatic frame.`;
    }
    const hoop = cross(axis, radial);
    const across = square(unit(hoop) ?? hoop, x);
    const y = Math.hypot(...across) > ALONG_HOOP ? unit(across) : null;
    if (y === null) {
      return `The line runs round the axis of coordinate system "${system.name}", along its hoop direction, so the hoop direction gives no frame across it. Pick another system, or the automatic frame.`;
    }
    return { axes: [x, y, cross(x, y)], kind: "system", system: system.name };
  }
  // The global axis most nearly square to the line; a tie goes to the longest extent of the model.
  const tie = 1e-9;
  let best = 0;
  GLOBAL.forEach((a, k) => {
    const along = Math.abs(dot(a, x));
    const bestAlong = Math.abs(dot(GLOBAL[best] as Vector3, x));
    if (along < bestAlong - tie || (Math.abs(along - bestAlong) <= tie && (extent[k] ?? 0) > (extent[best] ?? 0))) best = k;
  });
  const z = unit(square(GLOBAL[best] as Vector3, x));
  if (z === null) return "The line has no direction. Move one of its ends.";
  return { axes: [x, cross(z, x), z], kind: "automatic" };
}

// ---------------------------------------------------------------------------------------------
// Equivalent stresses.

/** The principal values of a symmetric tensor, largest first, by Jacobi's rotations. */
export function principalValues(t: Tensor6): [number, number, number] {
  const a = [
    [t[0], t[3], t[5]],
    [t[3], t[1], t[4]],
    [t[5], t[4], t[2]],
  ];
  const at = (i: number, j: number) => a[i]?.[j] ?? 0;
  const set = (i: number, j: number, v: number) => {
    const row = a[i];
    if (row !== undefined) row[j] = v;
  };
  const scale = Math.max(...t.map(Math.abs));
  for (let sweep = 0; sweep < 50 && scale > 0; sweep++) {
    const off = Math.abs(at(0, 1)) + Math.abs(at(0, 2)) + Math.abs(at(1, 2));
    if (off <= 1e-15 * scale) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      const apq = at(p, q);
      if (apq === 0) continue;
      const theta = (at(q, q) - at(p, p)) / (2 * apq);
      const tan = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(tan * tan + 1);
      const s = tan * c;
      for (let k = 0; k < 3; k++) {
        const akp = at(k, p);
        const akq = at(k, q);
        set(k, p, c * akp - s * akq);
        set(k, q, s * akp + c * akq);
      }
      for (let k = 0; k < 3; k++) {
        const apk = at(p, k);
        const aqk = at(q, k);
        set(p, k, c * apk - s * aqk);
        set(q, k, s * apk + c * aqk);
      }
    }
  }
  const values = [at(0, 0), at(1, 1), at(2, 2)].sort((m, n) => n - m);
  return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0];
}

/** Von Mises stress of a tensor. */
export function vonMisesOf(t: Tensor6): number {
  const [xx, yy, zz, xy, yz, zx] = t;
  return Math.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + zx * zx));
}

/** Tresca stress (stress intensity) of a tensor: the largest less the smallest principal stress. */
export function trescaOf(t: Tensor6): number {
  const [s1, , s3] = principalValues(t);
  return s1 - s3;
}

// ---------------------------------------------------------------------------------------------
// The linearisation.

/** The rows of a line's table (SPEC 11.4: membrane, bending, membrane plus bending, peak and total
 * at both ends, and the total at the middle). */
export const LINE_ROWS = [
  "membrane",
  "bendingStart",
  "bendingEnd",
  "membraneBendingStart",
  "membraneBendingEnd",
  "peakStart",
  "peakEnd",
  "totalStart",
  "totalMiddle",
  "totalEnd",
] as const;
export type LineRowKey = (typeof LINE_ROWS)[number];

export const LINE_ROW_LABELS: Readonly<Record<LineRowKey, string>> = {
  membrane: "Membrane",
  bendingStart: "Bending, start",
  bendingEnd: "Bending, end",
  membraneBendingStart: "Membrane + bending, start",
  membraneBendingEnd: "Membrane + bending, end",
  peakStart: "Peak, start",
  peakEnd: "Peak, end",
  totalStart: "Total, start",
  totalMiddle: "Total, middle",
  totalEnd: "Total, end",
};

/** One row of a line's table: the tensor in the line's frame and its two equivalent stresses (Pa). */
export type LineRow = { tensor: Tensor6; vonMises: number; tresca: number };

/** A warning about whether the linearisation reads the wall well (SPEC 11.4), in words. */
export type LineWarning = { code: "notNormal" | "notOnSurface" | "bodies" | "throughThickness" | "shear" | "fewPoints"; text: string };

export type Linearisation = {
  method: LinearisationMethod;
  frame: LineFrame;
  /** The wall's thickness along the line: its length, in metres. */
  thickness: number;
  /** The ends as sampled (onto a mesh node when within rounding of one), in metres. */
  start: Point3;
  end: Point3;
  /** Distance of each sample from the start, metres. */
  distance: Float64Array;
  /** The total stress at each sample in the line's frame, six to a sample, Pa. */
  total: Float64Array;
  membrane: Tensor6;
  /** The bending stress at the end (x = t); at the start it is the opposite. */
  bending: Tensor6;
  rows: Readonly<Record<LineRowKey, LineRow>>;
  /** The bodies the line passes through, in the order it meets them. */
  bodies: number[];
};

const rowOf = (tensor: Tensor6): LineRow => ({ tensor, vonMises: vonMisesOf(tensor), tresca: trescaOf(tensor) });

const combine = (a: Tensor6, b: Tensor6, k: number): Tensor6 => [
  a[0] + k * b[0],
  a[1] + k * b[1],
  a[2] + k * b[2],
  a[3] + k * b[3],
  a[4] + k * b[4],
  a[5] + k * b[5],
];

const tensorAt = (values: Float64Array, k: number): Tensor6 => [
  values[6 * k] ?? 0,
  values[6 * k + 1] ?? 0,
  values[6 * k + 2] ?? 0,
  values[6 * k + 3] ?? 0,
  values[6 * k + 4] ?? 0,
  values[6 * k + 5] ?? 0,
];

/**
 * The membrane and bending parts of a stress sampled at `count` evenly spaced points from x = 0 to
 * x = t (six components to a sample): σm = Σ wᵢ σᵢ / t and σb = 6 Σ wᵢ σᵢ (xᵢ − t/2) / t², with the
 * trapezoid rule's weights wᵢ = t / (count − 1), halved at both ends. The ASME method keeps the
 * bending of the hoop and meridional normal stresses only.
 */
export function membraneAndBending(total: Float64Array, count: number, thickness: number, method: LinearisationMethod): { membrane: Tensor6; bending: Tensor6 } {
  const step = thickness / (count - 1);
  const m = [0, 0, 0, 0, 0, 0];
  const b = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < count; k++) {
    const w = k === 0 || k === count - 1 ? step / 2 : step;
    const x = (thickness * k) / (count - 1);
    for (let c = 0; c < 6; c++) {
      const s = total[6 * k + c] ?? 0;
      m[c] = (m[c] ?? 0) + w * s;
      b[c] = (b[c] ?? 0) + w * s * (x - thickness / 2);
    }
  }
  const keep = method === "asme" ? ASME_BENDING : ([1, 1, 1, 1, 1, 1] as const);
  const membrane = m.map((v) => v / thickness) as unknown as Tensor6;
  const bending = b.map((v, c) => (keep[c] === 0 ? 0 : (6 * v) / (thickness * thickness))) as unknown as Tensor6;
  return { membrane, bending };
}

/**
 * Linearises the stress along a line sampled by `samples` (two points, `count` odd samples):
 * `stress` holds the run's nodal stress tensor at every mesh node, six components to a node in
 * global axes, Pa. A message when a sample lies outside the model.
 */
export function linearise(
  samples: PathSamples,
  stress: ArrayLike<number>,
  frame: LineFrame,
  method: LinearisationMethod,
  bodies: VolumeMesh["bodies"] = [],
): Linearisation | string {
  const count = samples.count;
  if (samples.outside > 0) {
    const first = samples.element.findIndex((e) => e < 0);
    const at = samples.length > 0 ? (samples.distance[first] ?? 0) / samples.length : 0;
    return `The line leaves the model: ${samples.outside} of its ${count} points lie outside it, the first ${percent(at)} of the way from its start. A classification line runs through the wall from surface to surface; move its ends onto the wall's two surfaces.`;
  }
  const total = new Float64Array(6 * count);
  const stride = samples.nodes.length / count;
  const global = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < count; k++) {
    global.fill(0);
    for (let i = 0; i < stride; i++) {
      const w = samples.weights[k * stride + i] ?? 0;
      if (w === 0) continue;
      const node = samples.nodes[k * stride + i] ?? 0;
      for (let c = 0; c < 6; c++) global[c] = (global[c] ?? 0) + w * (stress[6 * node + c] ?? 0);
    }
    total.set(rotateTensor(frame.axes, global), 6 * k);
  }
  const thickness = samples.length;
  const { membrane, bending } = membraneAndBending(total, count, thickness, method);
  const first = tensorAt(total, 0);
  const middle = tensorAt(total, (count - 1) / 2);
  const last = tensorAt(total, count - 1);
  const mbStart = combine(membrane, bending, -1);
  const mbEnd = combine(membrane, bending, 1);
  const rows: Record<LineRowKey, LineRow> = {
    membrane: rowOf(membrane),
    bendingStart: rowOf(combine([0, 0, 0, 0, 0, 0], bending, -1)),
    bendingEnd: rowOf(bending),
    membraneBendingStart: rowOf(mbStart),
    membraneBendingEnd: rowOf(mbEnd),
    peakStart: rowOf(combine(first, mbStart, -1)),
    peakEnd: rowOf(combine(last, mbEnd, -1)),
    totalStart: rowOf(first),
    totalMiddle: rowOf(middle),
    totalEnd: rowOf(last),
  };
  // The bodies the samples lie in, in the order the line meets them.
  const met: number[] = [];
  for (let k = 0; k < count; k++) {
    const element = samples.element[k] ?? -1;
    const body = bodies.find((b) => element >= b.firstElement && element < b.firstElement + b.elementCount)?.tag;
    if (body !== undefined && !met.includes(body)) met.push(body);
  }
  const [p, q] = samples.points;
  return {
    method,
    frame,
    thickness,
    start: p ?? [0, 0, 0],
    end: q ?? [0, 0, 0],
    distance: samples.distance,
    total,
    membrane,
    bending,
    rows,
    bodies: met,
  };
}

/** A share written as a percentage to two figures (a length in words needs no unit then). */
const percent = (share: number) => `${Number((share * 100).toPrecision(2))} %`;

/**
 * How far outside the mesh a line's end may lie, as a share of the line's length, and still be
 * moved onto it: a point on the true surface of a curved wall can lie a little outside the mesh's
 * faceted one (its small tetrahedra are flat between nodes).
 */
export const END_REACH = 0.05;

/** A line as sampled: its samples, and how far each end was moved along it onto the mesh (metres). */
export type LineSamples = { samples: PathSamples; moved: [number, number] };

/**
 * Samples a line from `start` to `end` (metres, undeformed) at `count` points, an odd number,
 * through path.ts's sampling. An end that lies outside the mesh but within END_REACH of the line's
 * length of it is moved along the line onto the mesh's surface first (snap to surface, SPEC 11.4),
 * so the line spans the wall as meshed. Throws PathError with a user-facing message.
 *
 * A line through one body may end on a face bonded to another (a shell's outside under a
 * reinforcing pad): both bodies hold that point, each with nodes and stresses of its own. The end
 * is then the end of the wall the line runs through, so it is read in that wall's body, never in
 * the one beyond (M22.19, ADR-399). A line that ends on the far side of a thin second body, a
 * lining or a cladding, runs through both and is read in both.
 */
export function sampleLine(mesh: VolumeMesh, start: Point3, end: Point3, count: number): LineSamples {
  const problem = sampleCountProblem(count);
  if (problem !== null) throw new PathError(problem);
  const sampled = sampleOnto(mesh, start, end, count);
  const wall = wallBody(mesh, sampled.samples);
  if (wall === null) return sampled;
  const own = sampleOnto(onlyBody(mesh, wall), start, end, count);
  if (own.samples.outside > 0) return sampled;
  // An end drawn back out of another body was on the bond only if that body goes on past it, at
  // least as far as the end was drawn back; where it does not, the line ends on its far side.
  const last = count - 1;
  for (const [which, k, from, towards] of [[0, 0, start, end], [1, last, end, start]] as const) {
    const back = own.moved[which];
    if (back === 0 || (sampled.samples.element[k] ?? -1) < 0 || sampled.moved[which] > 0) continue;
    const past = along(from, towards, -back / pathLength([start, end]));
    if ((samplePath(mesh, [past, from], 2).element[0] ?? -1) < 0) return sampled;
  }
  const { element } = own.samples;
  for (let k = 0; k < count; k++) element[k] = (element[k] ?? 0) + wall.firstElement;
  return own;
}

/** The line's samples, each end outside the mesh but within reach of it moved onto it first. */
function sampleOnto(mesh: VolumeMesh, start: Point3, end: Point3, count: number): LineSamples {
  const first = samplePath(mesh, [start, end], count);
  const moved: [number, number] = [0, 0];
  const ends: [Point3, Point3] = [start, end];
  ([0, count - 1] as const).forEach((k, which) => {
    if ((first.element[k] ?? -1) >= 0) return;
    const from = ends[which] as Point3;
    const towards = ends[1 - which] as Point3;
    const entry = entryAlong(mesh, from, towards);
    if (entry === null) return;
    moved[which] = entry * first.length;
    ends[which] = along(from, towards, entry);
  });
  if (moved[0] === 0 && moved[1] === 0) return { samples: first, moved };
  return { samples: samplePath(mesh, ends, count), moved };
}

type Body = VolumeMesh["bodies"][number];

/**
 * The one body the line runs through, when an end or a sample beside it was read in another or in
 * none; else null. On a curved bond the two bodies' meshes are faceted each its own way, so within
 * END_REACH of an end a sample can fall in the other body, or in the hair between the two.
 */
function wallBody(mesh: VolumeMesh, samples: PathSamples): Body | null {
  const bodyAt = (k: number) => {
    const e = samples.element[k] ?? -1;
    return e < 0 ? undefined : mesh.bodies.find((b) => e >= b.firstElement && e < b.firstElement + b.elementCount);
  };
  const last = samples.count - 1;
  const wall = bodyAt(last / 2);
  if (wall === undefined) return null;
  let elsewhere = false;
  for (let k = 0; k <= last; k++) {
    if (bodyAt(k) === wall) continue;
    if (Math.min(k, last - k) > END_REACH * last) return null;
    elsewhere = true;
  }
  return elsewhere ? wall : null;
}

/** The mesh with one body's elements only (a body's elements follow one another); every node stays. */
function onlyBody(mesh: VolumeMesh, body: Body): VolumeMesh {
  return {
    order: mesh.order,
    nodeCount: mesh.nodeCount,
    elementCount: body.elementCount,
    positions: mesh.positions,
    elements: mesh.elements,
    start: mesh.start.subarray(body.firstElement, body.firstElement + body.elementCount + 1),
    bodies: [{ ...body, firstElement: 0 }],
  };
}

const along = (p: Point3, q: Point3, t: number): Point3 => [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];

/**
 * Where the line from p towards q enters the mesh, as a share of its length within END_REACH; null
 * when it does not within that reach. Two passes of fine samples, the second between the last
 * sample outside and the first inside of the first, place it to a millionth of the line.
 */
function entryAlong(mesh: VolumeMesh, p: Point3, q: Point3): number | null {
  const fine = 101;
  let lo = 0;
  let hi = END_REACH;
  for (let pass = 0; pass < 2; pass++) {
    const probe = samplePath(mesh, [along(p, q, lo), along(p, q, hi)], fine);
    const inside = probe.element.findIndex((e) => e >= 0);
    if (inside < 0) return null;
    if (inside === 0) return lo;
    const step = (hi - lo) / (fine - 1);
    hi = lo + inside * step;
    lo = hi - step;
  }
  return hi;
}

/** The stress, membrane plus bending and membrane along the line for one of the table's columns. */
export type LineCurves = { distance: Float64Array; total: Float64Array; membraneBending: Float64Array; membrane: Float64Array };

/** The table's columns: six components, then von Mises and Tresca. */
export const LINE_COLUMNS = ["xx", "yy", "zz", "xy", "yz", "zx", "vonMises", "tresca"] as const;
export type LineColumn = (typeof LINE_COLUMNS)[number];

/** The columns' names: components in the line's frame (x through the wall, y hoop, z meridional). */
export const LINE_COLUMN_LABELS: Readonly<Record<LineColumn, string>> = {
  xx: "σx",
  yy: "σy",
  zz: "σz",
  xy: "τxy",
  yz: "τyz",
  zx: "τzx",
  vonMises: "von Mises",
  tresca: "Tresca",
};

/** The two methods' names, as the panel and the report print them. */
export const METHOD_NAMES: Readonly<Record<LinearisationMethod, string>> = {
  asme: "ASME VIII-2 Annex 5-A",
  en: "EN 13445-3 Annex C",
};

/** How the stress along a line is read (SPEC 11.4: the report states it). */
export const SAMPLING_NOTE = "Stress interpolated along the line from nodal-averaged values.";

/** A column's value of a tensor. */
export function columnOf(t: Tensor6, column: LineColumn): number {
  if (column === "vonMises") return vonMisesOf(t);
  if (column === "tresca") return trescaOf(t);
  return t[LINE_COLUMNS.indexOf(column)] ?? 0;
}

/**
 * The graph of SPEC 11.4, for one column: the total stress at each sample, the membrane plus the
 * linear bending at the same place (σm + σb (2x/t − 1)), and the membrane, each as that column
 * gives it (an equivalent stress worked out from the tensor at the place).
 */
export function lineCurves(lin: Linearisation, column: LineColumn): LineCurves {
  const count = lin.distance.length;
  const total = new Float64Array(count);
  const membraneBending = new Float64Array(count);
  const membrane = new Float64Array(count).fill(columnOf(lin.membrane, column));
  for (let k = 0; k < count; k++) {
    const x = lin.distance[k] ?? 0;
    total[k] = columnOf(tensorAt(lin.total, k), column);
    membraneBending[k] = columnOf(combine(lin.membrane, lin.bending, (2 * x) / lin.thickness - 1), column);
  }
  return { distance: lin.distance, total, membraneBending, membrane };
}

// ---------------------------------------------------------------------------------------------
// Whether the line reads the wall well: SPEC 11.4's warnings.

/** A line further than this from square to a surface (degrees) is warned about. */
export const NOT_NORMAL_DEGREES = 10;
/** A line's end further than this share of its length from the surface is warned about. */
export const OFF_SURFACE_SHARE = 0.01;
/** σx turning back inside the wall by more than this share of the largest stress is not monotonic. */
export const NOT_MONOTONIC_SHARE = 0.05;
/** A shear stress larger than this share of the largest equivalent stress along the line is significant. */
export const SHEAR_SHARE = 0.1;
/**
 * Fewer points than this and the trapezoid rule's bending is more than 0.5 % high on a linearly
 * varying stress, by 2/(n − 1)² (2 % at 11 points, 50 % at 3): the line is warned about.
 */
export const FEW_POINTS = 21;

/** Where a line's ends meet the surface: the angle of the line to the surface's normal at each end
 * (degrees, null where unknown) and each end's distance from the surface (metres). */
export type LineEnds = { angles: [number | null, number | null]; gaps: [number, number] };

/**
 * The warnings of SPEC 11.4 for a linearised line, following Mackenzie's restrictions: not square
 * to a surface, an end off the surface, through more than one body, a through-thickness stress
 * that is not monotonic, significant shear. `bodyName` names a body.
 */
export function lineWarnings(lin: Linearisation, ends: LineEnds | null, bodyName: (tag: number) => string): LineWarning[] {
  const warnings: LineWarning[] = [];
  if (ends !== null) {
    const which = ["start", "end"] as const;
    ends.angles.forEach((angle, k) => {
      if (angle !== null && angle > NOT_NORMAL_DEGREES) {
        warnings.push({
          code: "notNormal",
          text: `The line is ${Math.round(angle)}° from square to the surface at its ${which[k]}. A classification line runs straight through the wall, normal to it (to its mid-surface); move its ends or use Through the wall.`,
        });
      }
    });
    ends.gaps.forEach((gap, k) => {
      if (gap > OFF_SURFACE_SHARE * lin.thickness) {
        warnings.push({
          code: "notOnSurface",
          text: `The line's ${which[k]} is off the model's surface by ${percent(gap / lin.thickness)} of the line's length, so the line does not span the whole wall. Pick its ends on the surfaces, or use Through the wall.`,
        });
      }
    });
  }
  if (lin.bodies.length > 1) {
    warnings.push({
      code: "bodies",
      text: `The line crosses from one body to another (${lin.bodies.map(bodyName).join(", ")}): a material or bonded boundary lies inside it, and the linearisation treats the wall as one.`,
    });
  }
  const count = lin.distance.length;
  if (count < FEW_POINTS) {
    const high = 200 / ((count - 1) * (count - 1));
    warnings.push({
      code: "fewPoints",
      text: `The line is read at ${count} points: with so few, the trapezoid rule gives the bending ${Number(high.toPrecision(2))} % high on a stress that varies linearly through the wall, 2/(n − 1)². Take ${FEW_POINTS} points or more; 47 is the default.`,
    });
  }
  let largest = 0;
  let largestEquivalent = 0;
  for (let k = 0; k < count; k++) {
    const t = tensorAt(lin.total, k);
    for (const v of t) largest = Math.max(largest, Math.abs(v));
    largestEquivalent = Math.max(largestEquivalent, vonMisesOf(t));
  }
  if (largest > 0) {
    // σx turning back against its overall direction from one surface to the other: the largest
    // fall from the highest value so far where it rises overall, or rise where it falls.
    const a = lin.total[0] ?? 0;
    const b = lin.total[6 * (count - 1)] ?? 0;
    const rising = b >= a;
    let reached = a;
    let over = 0;
    for (let k = 1; k < count; k++) {
      const s = lin.total[6 * k] ?? 0;
      reached = rising ? Math.max(reached, s) : Math.min(reached, s);
      over = Math.max(over, Math.abs(reached - s));
    }
    if (over > NOT_MONOTONIC_SHARE * largest) {
      warnings.push({
        code: "throughThickness",
        text: `The through-thickness stress σx is not monotonic along the line: it turns back by ${Math.round((100 * over) / largest)} % of the largest stress inside the wall. Linearisation reads a wall whose stresses change steadily from one surface to the other; move the line away from the discontinuity or check it is normal to the wall.`,
      });
    }
  }
  if (largestEquivalent > 0) {
    const names = ["τxy", "τyz", "τzx"];
    let worst = 0;
    let which = 0;
    for (let k = 0; k < count; k++) {
      for (let c = 0; c < 3; c++) {
        const v = Math.abs(lin.total[6 * k + 3 + c] ?? 0);
        if (v > worst) {
          worst = v;
          which = c;
        }
      }
    }
    if (worst > SHEAR_SHARE * largestEquivalent) {
      const asme = lin.method === "asme" ? " The ASME method gives the shear stresses no bending, so with significant shear the result depends on the frame: check that y and z are the hoop and meridional directions." : "";
      warnings.push({
        code: "shear",
        text: `The shear stress ${names[which]} reaches ${Math.round((100 * worst) / largestEquivalent)} % of the largest von Mises stress along the line: the line may not cross the wall where the stresses are those of a shell.${asme}`,
      });
    }
  }
  return warnings;
}

// ---------------------------------------------------------------------------------------------
// Categories and reference limits (SPEC 11.4): ratios only, never a verdict.

export type MembraneCategory = "Pm" | "PL";
export type BendingCategory = "Pb" | "Q";

/** What the user tagged the line's stresses as, and the strengths they entered (Pa), null where not. */
export type LineClassification = {
  membrane: MembraneCategory | null;
  bending: BendingCategory | null;
  peak: "F" | null;
  allowable: number | null;
  yieldStrength: number | null;
};

/** One ratio of a linearised equivalent stress to a reference limit. */
export type LineRatio = {
  /** The category, as in "PL + Pb + Q". */
  category: string;
  /** Which stress: the membrane, or membrane plus bending at the end where it is larger. */
  stress: "membrane" | "membraneBendingStart" | "membraneBendingEnd";
  /** The equivalent stress, Pa. */
  value: number;
  /** The limit's name, as in "1.5S" or "SPS = max(3S, 2Sy)", and its value in Pa. */
  limit: string;
  limitValue: number;
  ratio: number;
};

/** The footnote every ratio carries (SPEC 11.4). */
export const RATIO_FOOTNOTE = "Reference limits entered by the user; classification is the engineer's responsibility.";

/** The equivalent stress each method's ratios read: von Mises for ASME VIII-2, Tresca for EN 13445-3. */
export function equivalentOf(method: LinearisationMethod): "vonMises" | "tresca" {
  return method === "asme" ? "vonMises" : "tresca";
}

/** The allowable stress's symbol in each method: S in ASME VIII-2, f in EN 13445-3. */
export const allowableSymbol = (method: LinearisationMethod) => (method === "asme" ? "S" : "f");

/**
 * The ratios of a line's linearised equivalent stresses to the reference limits of its categories:
 * Pm ≤ S, PL ≤ 1.5S, Pm (or PL) + Pb ≤ 1.5S, PL + Pb + Q ≤ SPS, where SPS = max(3S, 2Sy) in the ASME
 * method (3S without Sy) and 3f in the EN method. None without an allowable stress; none for the
 * peak, F, which has no limit here.
 */
export function lineRatios(lin: Linearisation, classification: LineClassification): LineRatio[] {
  const { allowable, yieldStrength, membrane, bending } = classification;
  if (allowable === null || !(allowable > 0)) return [];
  const s = allowableSymbol(lin.method);
  const equivalent = equivalentOf(lin.method);
  const ratios: LineRatio[] = [];
  if (membrane !== null) {
    const value = lin.rows.membrane[equivalent];
    const [limit, limitValue] = membrane === "Pm" ? [s, allowable] : [`1.5${s}`, 1.5 * allowable];
    ratios.push({ category: membrane, stress: "membrane", value, limit, limitValue, ratio: value / limitValue });
  }
  if (bending !== null) {
    const start = lin.rows.membraneBendingStart[equivalent];
    const end = lin.rows.membraneBendingEnd[equivalent];
    const stress = end > start ? "membraneBendingEnd" : "membraneBendingStart";
    const value = Math.max(start, end);
    const primary = membrane ?? "PL";
    let limit: string;
    let limitValue: number;
    if (bending === "Pb") {
      limit = `1.5${s}`;
      limitValue = 1.5 * allowable;
    } else if (lin.method === "en") {
      limit = "3f";
      limitValue = 3 * allowable;
    } else if (yieldStrength !== null && yieldStrength > 0) {
      limit = "SPS = max(3S, 2Sy)";
      limitValue = Math.max(3 * allowable, 2 * yieldStrength);
    } else {
      limit = "SPS = 3S";
      limitValue = 3 * allowable;
    }
    const category = bending === "Pb" ? `${primary} + Pb` : `${primary} + Pb + Q`;
    ratios.push({ category, stress, value, limit, limitValue, ratio: value / limitValue });
  }
  return ratios;
}

// ---------------------------------------------------------------------------------------------
// The model's surface: where a line's ends are on it, and through the wall from a point.

/** The drawn surface: positions (three to a vertex, metres, undeformed) and triangles. */
export type SurfaceMesh = { positions: ArrayLike<number>; indices: ArrayLike<number> };

/** The point of the surface nearest p, the unit normal of its triangle and how far it is. */
export function nearestOnSurface(surface: SurfaceMesh, p: Vector3): { point: Vector3; normal: Vector3; distance: number } | null {
  const { positions, indices } = surface;
  let best: { point: Vector3; normal: Vector3; distance: number } | null = null;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = vertex(positions, indices[t] ?? 0);
    const b = vertex(positions, indices[t + 1] ?? 0);
    const c = vertex(positions, indices[t + 2] ?? 0);
    const q = closestOnTriangle(p, a, b, c);
    const distance = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (best !== null && distance >= best.distance) continue;
    const normal = unit(cross(minus(b, a), minus(c, a)));
    if (normal === null) continue;
    best = { point: q, normal, distance };
  }
  return best;
}

const vertex = (positions: ArrayLike<number>, v: number): Vector3 => [positions[3 * v] ?? 0, positions[3 * v + 1] ?? 0, positions[3 * v + 2] ?? 0];

/** The point of triangle abc nearest p (Ericson, Real-Time Collision Detection, 5.1.5). */
function closestOnTriangle(p: Vector3, a: Vector3, b: Vector3, c: Vector3): Vector3 {
  const ab = minus(b, a);
  const ac = minus(c, a);
  const ap = minus(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = minus(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return plus(a, scaled(ab, d1 / (d1 - d3)));
  const cp = minus(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return plus(a, scaled(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return plus(b, scaled(minus(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const denominator = 1 / (va + vb + vc);
  return plus(a, plus(scaled(ab, vb * denominator), scaled(ac, vc * denominator)));
}

const plus = (a: Vector3, b: Vector3): Vector3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/**
 * How far along the ray from `origin` in unit direction `direction` it first meets the surface,
 * beyond `from` (metres); null when it never does (Möller and Trumbore).
 */
export function rayToSurface(surface: SurfaceMesh, origin: Vector3, direction: Vector3, from: number): number | null {
  const { positions, indices } = surface;
  let best: number | null = null;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = vertex(positions, indices[t] ?? 0);
    const b = vertex(positions, indices[t + 1] ?? 0);
    const c = vertex(positions, indices[t + 2] ?? 0);
    const e1 = minus(b, a);
    const e2 = minus(c, a);
    const h = cross(direction, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-30) continue;
    const s = minus(origin, a);
    const u = dot(s, h) / det;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const q = cross(s, e1);
    const v = dot(direction, q) / det;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const along = dot(e2, q) / det;
    if (along > from && (best === null || along < best)) best = along;
  }
  return best;
}

/**
 * Where a line's ends meet the surface (SPEC 11.4's checks): each end's distance from the surface,
 * and the angle between the line and the surface's normal there, from 0 (square) to 90 degrees.
 */
export function lineEnds(surface: SurfaceMesh, start: Vector3, end: Vector3): LineEnds {
  const along = unit(minus(end, start));
  const at = (p: Vector3): [number | null, number] => {
    const found = nearestOnSurface(surface, p);
    if (found === null || along === null) return [null, found?.distance ?? 0];
    const cosine = Math.min(1, Math.abs(dot(found.normal, along)));
    return [(Math.acos(cosine) * 180) / Math.PI, found.distance];
  };
  const [a0, g0] = at(start);
  const [a1, g1] = at(end);
  return { angles: [a0, a1], gaps: [g0, g1] };
}
