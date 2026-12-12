// SPDX-License-Identifier: AGPL-3.0-or-later
// Expand selection (SPEC 3.3, L2; M19.11c, ADR-201): from the faces selected, add the faces they
// meet smoothly, and the faces those meet, and so on (the tangent chain), or every face of the
// same area, or (M20.10d, ADR-231) every face of the same fillet radius: the radius per face that
// the import through the engine records (M20.2a), the radius of a cylinder or sphere and the tube
// radius of a torus, which is the radius of a fillet along a straight or a curved edge alike.
// Pure: the viewer hands in the surface it reads and the topology's faces.
//
// Where two faces meet, and at what angle, is read from the display mesh: each face's triangles
// are its own, but a vertex on a CAD edge is the same point in both faces, so a triangle side
// that one face has on its boundary and another face has too lies on the edge they share. The
// angle is measured from each face's triangle on that side, as the direction leading away from
// the edge into the face: two faces that continue each other smoothly lead away in opposite
// directions (a bend of 0°), two at a square corner at right angles (a bend of 90°). The
// direction does not depend on which way a triangle is wound, so faces whose triangles are
// wound either way are measured alike. The display mesh follows curvature (16 triangles to a
// full turn, ADR-023), so a tangent edge between a flat face and a curved one measures about
// half a triangle's turn, about 11°, which the default limit of 20° takes in.

import type { DisplayFace } from "./displayMesh";

/** The default limit of the tangent chain: the largest bend, in degrees, that counts as smooth. */
export const DEFAULT_TANGENT_LIMIT = 20;
/** The limits a user may set, in degrees. */
export const TANGENT_LIMIT_RANGE = { min: 0, max: 90 } as const;
/** Two faces have the same area when they differ by no more than this share of the selected face's. */
export const SAME_AREA_TOLERANCE = 1e-3;
/** Two faces have the same fillet radius when the radii differ by no more than this share of the selected face's. */
export const SAME_RADIUS_TOLERANCE = 1e-3;

/** A surface as the display mesh holds it (displayMesh.ts). */
export type ExpandSurface = { positions: Float32Array; indices: Uint32Array; faces: readonly DisplayFace[] };

/** For each face, the faces it meets along an edge and the largest bend there, in degrees. */
export type Bends = ReadonlyMap<number, ReadonlyMap<number, number>>;

/**
 * The faces of the topology as expanding needs them: area and bodies, and the radius of a
 * cylinder, sphere or torus (absent for other faces and for geometries imported before M20.2a).
 */
export type ExpandFace = { tag: number; area: number; bodies: readonly number[]; radius?: number };

type Side = { face: number; away: [number, number, number] };

const keyOf = (positions: Float32Array, v: number) =>
  `${positions[v * 3]},${positions[v * 3 + 1]},${positions[v * 3 + 2]}`;

/**
 * The direction leading from the side a to b into the triangle, towards its third corner c: the
 * part of c - a square to the side, of unit length; null for a triangle with no area.
 */
function awayFrom(positions: Float32Array, a: number, b: number, c: number): [number, number, number] | null {
  const at = (v: number, k: number) => positions[v * 3 + k] ?? 0;
  const d = [at(b, 0) - at(a, 0), at(b, 1) - at(a, 1), at(b, 2) - at(a, 2)];
  const w = [at(c, 0) - at(a, 0), at(c, 1) - at(a, 1), at(c, 2) - at(a, 2)];
  const dd = (d[0] ?? 0) ** 2 + (d[1] ?? 0) ** 2 + (d[2] ?? 0) ** 2;
  if (dd === 0) return null;
  const along = ((w[0] ?? 0) * (d[0] ?? 0) + (w[1] ?? 0) * (d[1] ?? 0) + (w[2] ?? 0) * (d[2] ?? 0)) / dd;
  const p: [number, number, number] = [
    (w[0] ?? 0) - along * (d[0] ?? 0),
    (w[1] ?? 0) - along * (d[1] ?? 0),
    (w[2] ?? 0) - along * (d[2] ?? 0),
  ];
  const length = Math.hypot(...p);
  if (length === 0 || length < Math.sqrt(dd) * 1e-9) return null;
  return [p[0] / length, p[1] / length, p[2] / length];
}

/**
 * Which faces meet which along an edge of the surface, and the largest bend between them there,
 * in degrees from 0 (smooth) to 180 (folded back). Faces that only touch at a point do not meet.
 */
export function bendsOf(surface: ExpandSurface): Bends {
  const { positions, indices } = surface;
  // The triangle sides on each face's boundary, by the two points they join.
  const sides = new Map<string, Side[]>();
  for (const face of surface.faces) {
    const own = new Map<string, { count: number; away: [number, number, number] | null }>();
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      const corners = [indices[t * 3] ?? 0, indices[t * 3 + 1] ?? 0, indices[t * 3 + 2] ?? 0];
      for (let k = 0; k < 3; k++) {
        const a = corners[k] ?? 0;
        const b = corners[(k + 1) % 3] ?? 0;
        const c = corners[(k + 2) % 3] ?? 0;
        const ka = keyOf(positions, a);
        const kb = keyOf(positions, b);
        if (ka === kb) continue;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const seen = own.get(key);
        if (seen) seen.count += 1;
        else own.set(key, { count: 1, away: awayFrom(positions, a, b, c) });
      }
    }
    for (const [key, side] of own) {
      if (side.count !== 1 || side.away === null) continue;
      const list = sides.get(key);
      const entry = { face: face.tag, away: side.away };
      if (list) list.push(entry);
      else sides.set(key, [entry]);
    }
  }
  const bends = new Map<number, Map<number, number>>();
  const note = (a: number, b: number, bend: number) => {
    let row = bends.get(a);
    if (!row) {
      row = new Map();
      bends.set(a, row);
    }
    row.set(b, Math.max(row.get(b) ?? 0, bend));
  };
  for (const list of sides.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const p = list[i] as Side;
        const q = list[j] as Side;
        if (p.face === q.face) continue;
        const cos = p.away[0] * q.away[0] + p.away[1] * q.away[1] + p.away[2] * q.away[2];
        const bend = 180 - (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
        note(p.face, q.face, bend);
        note(q.face, p.face, bend);
      }
    }
  }
  return bends;
}

/**
 * The tangent chain: the faces selected and every face reached from them across an edge whose
 * bend is no more than `limit` degrees, staying on the bodies of the face crossed from and on
 * the faces `shown` keeps. The faces selected are kept even where not shown.
 */
export function tangentChain(
  selected: Iterable<number>,
  bends: Bends,
  limit: number,
  faces: ReadonlyMap<number, ExpandFace>,
  shown: (tag: number) => boolean = () => true,
): Set<number> {
  const chain = new Set(selected);
  const next = [...chain];
  for (let tag = next.pop(); tag !== undefined; tag = next.pop()) {
    const bodies = faces.get(tag)?.bodies ?? [];
    for (const [other, bend] of bends.get(tag) ?? []) {
      if (chain.has(other) || bend > limit || !shown(other)) continue;
      const theirs = faces.get(other)?.bodies ?? [];
      if (!theirs.some((body) => bodies.includes(body))) continue;
      chain.add(other);
      next.push(other);
    }
  }
  return chain;
}

/**
 * The faces selected and every face `shown` keeps whose area is that of a face selected, within
 * SAME_AREA_TOLERANCE of it, on any body.
 */
export function sameArea(
  selected: Iterable<number>,
  faces: ReadonlyMap<number, ExpandFace>,
  shown: (tag: number) => boolean = () => true,
): Set<number> {
  const result = new Set(selected);
  const areas = [...result].flatMap((tag) => {
    const face = faces.get(tag);
    return face === undefined ? [] : [face.area];
  });
  for (const face of faces.values()) {
    if (result.has(face.tag) || !shown(face.tag)) continue;
    if (areas.some((area) => Math.abs(face.area - area) <= SAME_AREA_TOLERANCE * area)) result.add(face.tag);
  }
  return result;
}

/**
 * The faces selected and every face `shown` keeps whose radius is that of a face selected, within
 * SAME_RADIUS_TOLERANCE of it, on any body: every fillet of the same radius. Null when no face
 * selected has a radius, so there is nothing to compare with.
 */
export function sameRadius(
  selected: Iterable<number>,
  faces: ReadonlyMap<number, ExpandFace>,
  shown: (tag: number) => boolean = () => true,
): Set<number> | null {
  const result = new Set(selected);
  const radii = [...result].flatMap((tag) => {
    const radius = faces.get(tag)?.radius;
    return radius === undefined ? [] : [radius];
  });
  if (radii.length === 0) return null;
  for (const face of faces.values()) {
    if (result.has(face.tag) || !shown(face.tag) || face.radius === undefined) continue;
    const radius = face.radius;
    if (radii.some((r) => Math.abs(radius - r) <= SAME_RADIUS_TOLERANCE * r)) result.add(face.tag);
  }
  return result;
}

/** A limit as typed, in degrees, or null when it is not a number in TANGENT_LIMIT_RANGE. */
export function tangentLimitOf(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < TANGENT_LIMIT_RANGE.min || value > TANGENT_LIMIT_RANGE.max) return null;
  return value;
}
