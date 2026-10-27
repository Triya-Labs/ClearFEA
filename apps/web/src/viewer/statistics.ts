// SPDX-License-Identifier: AGPL-3.0-or-later
// Statistics of the quantity drawn (M17.1, ADR-118): its smallest and largest value with where
// they are, its area-weighted mean and the number of points, over what the result view draws:
// the surface left standing by hidden bodies and the cut plane, and the section. In an assembly
// each body's smallest and largest value too. Display only: the values are the run's own at the
// nodes, as the legend and the probes show them; nothing is computed differently.

import type { DisplayMesh } from "./displayMesh";

/** One extreme value: in SI, at an undeformed point in metres, on a body (by tag) or the section. */
export type Extreme = { value: number; position: [number, number, number]; body: number | null; onSection: boolean };

export type Statistics = {
  min: Extreme;
  max: Extreme;
  /** The mean over the area drawn, each triangle weighted by its area, in SI; null when the
   * area drawn is zero. */
  mean: number | null;
  /** The surface vertices and section points the statistics cover. */
  points: number;
  /** Each body's smallest and largest value on its surface drawn, by ascending tag; empty for a
   * single body. */
  bodies: { body: number; min: number; max: number }[];
};

/** What the statistics are taken over. */
export type StatisticsInput = {
  mesh: DisplayMesh;
  /** The undeformed vertex positions, in metres. */
  positions: Float32Array;
  /** The quantity at each surface vertex, in SI. */
  values: Float32Array;
  /** 1 for a surface vertex drawn, 0 for one hidden or cut away; null when all are drawn. */
  kept: Uint8Array | null;
  /** The body each face belongs to (the first, for a face two bodies share). */
  bodyOfFace: ReadonlyMap<number, number>;
  /** The section, when there is one: its undeformed points, triangles and values. */
  section: { points: Float32Array; triangles: Uint32Array; values: Float32Array } | null;
};

function area(p: ArrayLike<number>, a: number, b: number, c: number): number {
  const ux = (p[3 * b] ?? 0) - (p[3 * a] ?? 0);
  const uy = (p[3 * b + 1] ?? 0) - (p[3 * a + 1] ?? 0);
  const uz = (p[3 * b + 2] ?? 0) - (p[3 * a + 2] ?? 0);
  const vx = (p[3 * c] ?? 0) - (p[3 * a] ?? 0);
  const vy = (p[3 * c + 1] ?? 0) - (p[3 * a + 1] ?? 0);
  const vz = (p[3 * c + 2] ?? 0) - (p[3 * a + 2] ?? 0);
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

const point = (p: ArrayLike<number>, v: number): [number, number, number] => [p[3 * v] ?? 0, p[3 * v + 1] ?? 0, p[3 * v + 2] ?? 0];

/** The statistics of what is drawn, or null when nothing is. */
export function statisticsOf(input: StatisticsInput): Statistics | null {
  const { mesh, positions, values, kept, bodyOfFace, section } = input;
  const bodyOfVertex = new Int32Array(values.length).fill(-1);
  for (const face of mesh.faces) bodyOfVertex.fill(bodyOfFace.get(face.tag) ?? -1, face.firstVertex, face.firstVertex + face.vertexCount);
  let min: Extreme | null = null;
  let max: Extreme | null = null;
  let points = 0;
  const perBody = new Map<number, { min: number; max: number }>();
  values.forEach((value, v) => {
    if (kept !== null && kept[v] !== 1) return;
    points++;
    const body = bodyOfVertex[v] ?? -1;
    // The first vertex holding the value, as the min and max markers pick it.
    if (min === null || value < min.value) min = { value, position: point(positions, v), body: body < 0 ? null : body, onSection: false };
    if (max === null || value > max.value) max = { value, position: point(positions, v), body: body < 0 ? null : body, onSection: false };
    if (body >= 0) {
      const was = perBody.get(body);
      perBody.set(body, was === undefined ? { min: value, max: value } : { min: Math.min(was.min, value), max: Math.max(was.max, value) });
    }
  });
  let weighted = 0;
  let total = 0;
  const { indices } = mesh;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] ?? 0;
    const b = indices[t + 1] ?? 0;
    const c = indices[t + 2] ?? 0;
    if (kept !== null && (kept[a] !== 1 || kept[b] !== 1 || kept[c] !== 1)) continue;
    const at = area(positions, a, b, c);
    weighted += (at * ((values[a] ?? 0) + (values[b] ?? 0) + (values[c] ?? 0))) / 3;
    total += at;
  }
  if (section !== null) {
    // On a tie the section holds the extreme, as with the min and max markers.
    section.values.forEach((value, v) => {
      points++;
      if (min === null || (value <= min.value && !(min.onSection && value === min.value))) min = { value, position: point(section.points, v), body: null, onSection: true };
      if (max === null || (value >= max.value && !(max.onSection && value === max.value))) {
        max = { value, position: point(section.points, v), body: null, onSection: true };
      }
    });
    const { triangles, points: p } = section;
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t] ?? 0;
      const b = triangles[t + 1] ?? 0;
      const c = triangles[t + 2] ?? 0;
      const at = area(p, a, b, c);
      weighted += (at * ((section.values[a] ?? 0) + (section.values[b] ?? 0) + (section.values[c] ?? 0))) / 3;
      total += at;
    }
  }
  if (min === null || max === null) return null;
  const bodies =
    perBody.size < 2 ? [] : [...perBody.entries()].sort(([a], [b]) => a - b).map(([body, range]) => ({ body, ...range }));
  return { min, max, mean: total > 0 ? weighted / total : null, points, bodies };
}
