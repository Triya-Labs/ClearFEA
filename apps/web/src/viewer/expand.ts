// SPDX-License-Identifier: AGPL-3.0-or-later
// Expand selection (SPEC 3.3, L2; M19.11c, ADR-201; M22.9, ADR-335): from the faces selected, add
// the faces they meet smoothly, one step at a time (Extend to adjacent) or until none is left
// (Extend to limits, the tangent chain of M19.11c), or the fillets joined to them and to each other
// (Flood blends), or every face of the same area, or (M20.10d, ADR-231) every face of the same
// fillet radius: the radius per face that the import through the engine records (M20.2a), the
// radius of a cylinder or sphere and the tube radius of a torus, which is the radius of a fillet
// along a straight or a curved edge alike. Pure: the viewer hands in the surface it reads and the
// topology's faces.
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
//
// A blend (Flood blends) is told as the engine tells a fillet when it defeatures (its
// geometry_kernel/features.py), as far as the display mesh and the topology can: a face with a
// radius whose rails meet faces on both sides smoothly. Here that is a face with a radius that
// meets two faces or more of its own body within the angle limit, along a straight edge where it
// is a cylinder (a cylinder fillet's rails are lines along its axis), not counting a face of its
// own kind and radius, which is the same surface continuing past a split. A hole's wall, a boss's
// or a shaft's, which meets the faces at its ends at a corner or along a circle, is no blend.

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

/** A share of an edge's length within which every point of a straight edge lies on one line. */
export const STRAIGHT_TOLERANCE = 1e-4;

/**
 * Where two faces meet: the largest bend along the edges they share, in degrees from 0 (smooth)
 * to 180 (folded back), and whether those edges are one straight line, as a cylinder fillet's
 * rails are (M22.9).
 */
export type Joint = { bend: number; straight: boolean };

/** For each face, the faces it meets along an edge, and how. */
export type Joints = ReadonlyMap<number, ReadonlyMap<number, Joint>>;

/**
 * The faces of the topology as expanding needs them: area and bodies, the radius of a cylinder,
 * sphere or torus (absent for other faces and for geometries imported before M20.2a), and the
 * surface's kind (topology.json's type and Gmsh's own name of it, Cylinder, Sphere or Torus for a
 * face with a radius), which tells a blend (M22.9).
 */
export type ExpandFace = {
  tag: number;
  area: number;
  bodies: readonly number[];
  radius?: number;
  type?: string;
  gmshType?: string;
};

type Point = [number, number, number];
type Side = { face: number; away: Point; ends: [Point, Point] };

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

/** Whether the points lie on one straight line, within STRAIGHT_TOLERANCE of its length. */
function onOneLine(points: readonly Point[]): boolean {
  const first = points[0];
  if (first === undefined) return false;
  const distance = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  // The line through the first point and the point farthest from it.
  let far = first;
  for (const point of points) if (distance(point, first) > distance(far, first)) far = point;
  const length = distance(far, first);
  if (length === 0) return false;
  const d: Point = [(far[0] - first[0]) / length, (far[1] - first[1]) / length, (far[2] - first[2]) / length];
  for (const point of points) {
    const w: Point = [point[0] - first[0], point[1] - first[1], point[2] - first[2]];
    const along = w[0] * d[0] + w[1] * d[1] + w[2] * d[2];
    const off = Math.hypot(w[0] - along * d[0], w[1] - along * d[1], w[2] - along * d[2]);
    if (off > STRAIGHT_TOLERANCE * length) return false;
  }
  return true;
}

/**
 * Which faces meet which along an edge of the surface, the largest bend between them there, in
 * degrees from 0 (smooth) to 180 (folded back), and whether the edges they share are one straight
 * line. Faces that only touch at a point do not meet.
 */
export function jointsOf(surface: ExpandSurface): Joints {
  const { positions, indices } = surface;
  const at = (v: number): Point => [positions[v * 3] ?? 0, positions[v * 3 + 1] ?? 0, positions[v * 3 + 2] ?? 0];
  // The triangle sides on each face's boundary, by the two points they join.
  const sides = new Map<string, Side[]>();
  for (const face of surface.faces) {
    const own = new Map<string, { count: number; away: Point | null; ends: [Point, Point] }>();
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
        else own.set(key, { count: 1, away: awayFrom(positions, a, b, c), ends: [at(a), at(b)] });
      }
    }
    for (const [key, side] of own) {
      if (side.count !== 1 || side.away === null) continue;
      const list = sides.get(key);
      const entry = { face: face.tag, away: side.away, ends: side.ends };
      if (list) list.push(entry);
      else sides.set(key, [entry]);
    }
  }
  const bends = new Map<number, Map<number, number>>();
  // The ends of the sides each pair of faces shares, under the smaller tag.
  const shared = new Map<number, Map<number, Point[]>>();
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
        const [low, high] = p.face < q.face ? [p.face, q.face] : [q.face, p.face];
        let row = shared.get(low);
        if (!row) {
          row = new Map();
          shared.set(low, row);
        }
        row.set(high, [...(row.get(high) ?? []), ...p.ends]);
      }
    }
  }
  const joints = new Map<number, Map<number, Joint>>();
  for (const [face, row] of bends) {
    const out = new Map<number, Joint>();
    for (const [other, bend] of row) {
      const points = shared.get(Math.min(face, other))?.get(Math.max(face, other)) ?? [];
      out.set(other, { bend, straight: onOneLine(points) });
    }
    joints.set(face, out);
  }
  return joints;
}

/** Whether a face of `faces` lies on a body of the face `from`: the chains do not cross to another body. */
function onBodiesOf(faces: ReadonlyMap<number, ExpandFace>, from: number, to: number): boolean {
  const bodies = faces.get(from)?.bodies ?? [];
  return (faces.get(to)?.bodies ?? []).some((body) => bodies.includes(body));
}

/**
 * Extend to adjacent (SPEC 3.3; M22.9): the faces selected and every face that meets one of them
 * along an edge whose bend is no more than `limit` degrees, once, on the bodies of the face it
 * meets and among the faces `shown` keeps. The faces selected are kept even where not shown.
 */
export function extendToAdjacent(
  selected: Iterable<number>,
  joints: Joints,
  limit: number,
  faces: ReadonlyMap<number, ExpandFace>,
  shown: (tag: number) => boolean = () => true,
): Set<number> {
  const from = [...new Set(selected)];
  const result = new Set(from);
  for (const tag of from) {
    for (const [other, joint] of joints.get(tag) ?? []) {
      if (result.has(other) || joint.bend > limit || !shown(other) || !onBodiesOf(faces, tag, other)) continue;
      result.add(other);
    }
  }
  return result;
}

/**
 * The tangent chain, which is Extend to limits (SPEC 3.3's name, M22.9): the faces selected and
 * every face reached from them across an edge whose bend is no more than `limit` degrees, staying
 * on the bodies of the face crossed from and on the faces `shown` keeps; what Extend to adjacent
 * gives when it is taken again until nothing is added. The faces selected are kept even where not
 * shown.
 */
export function tangentChain(
  selected: Iterable<number>,
  joints: Joints,
  limit: number,
  faces: ReadonlyMap<number, ExpandFace>,
  shown: (tag: number) => boolean = () => true,
): Set<number> {
  const chain = new Set(selected);
  const next = [...chain];
  for (let tag = next.pop(); tag !== undefined; tag = next.pop()) {
    for (const [other, joint] of joints.get(tag) ?? []) {
      if (chain.has(other) || joint.bend > limit || !shown(other) || !onBodiesOf(faces, tag, other)) continue;
      chain.add(other);
      next.push(other);
    }
  }
  return chain;
}

/** Whether two faces with a radius are of one surface kind and one radius: the same surface past a split. */
function sameSurface(a: ExpandFace, b: ExpandFace): boolean {
  if (a.radius === undefined || b.radius === undefined) return false;
  if ((a.gmshType ?? a.type) !== (b.gmshType ?? b.type)) return false;
  return Math.abs(a.radius - b.radius) <= SAME_RADIUS_TOLERANCE * a.radius;
}

/** Whether a face is a cylinder, whose rails as a fillet are straight lines along its axis. */
const isCylinder = (face: ExpandFace) => face.gmshType === "Cylinder" || (face.gmshType === undefined && face.type === "cylinder");

/**
 * The blends of the surface (M22.9): every face with a radius that meets two faces or more of its
 * own body within `limit` degrees, along a straight edge where it is a cylinder, not counting a
 * face of its own kind and radius (the same surface continuing past a split). This is the engine's
 * rule for a fillet (rails tangent to the faces on both sides, never the same cylinder continuing)
 * as the display mesh and the topology can tell it.
 */
export function blendsOf(joints: Joints, limit: number, faces: ReadonlyMap<number, ExpandFace>): Set<number> {
  const blends = new Set<number>();
  for (const face of faces.values()) {
    if (face.radius === undefined) continue;
    let smooth = 0;
    for (const [other, joint] of joints.get(face.tag) ?? []) {
      const theirs = faces.get(other);
      if (theirs === undefined || joint.bend > limit || !onBodiesOf(faces, face.tag, other)) continue;
      if (isCylinder(face) && !joint.straight) continue;
      if (sameSurface(face, theirs)) continue;
      smooth += 1;
    }
    if (smooth >= 2) blends.add(face.tag);
  }
  return blends;
}

/**
 * Flood blends (SPEC 3.3; M22.9): the faces selected and every blend (blendsOf, at `limit`) that
 * shares an edge with one of them, and every blend that shares an edge with those in turn, at any
 * bend, staying on the bodies of the face crossed from and on the faces `shown` keeps. Null when
 * no face of the topology has a radius, so no blend can be told (a geometry imported before
 * M20.2a). The faces selected are kept even where not shown.
 */
export function floodBlends(
  selected: Iterable<number>,
  joints: Joints,
  limit: number,
  faces: ReadonlyMap<number, ExpandFace>,
  shown: (tag: number) => boolean = () => true,
): Set<number> | null {
  if (![...faces.values()].some((face) => face.radius !== undefined)) return null;
  const blends = blendsOf(joints, limit, faces);
  const flood = new Set(selected);
  const next = [...flood];
  for (let tag = next.pop(); tag !== undefined; tag = next.pop()) {
    for (const other of (joints.get(tag) ?? new Map<number, Joint>()).keys()) {
      if (flood.has(other) || !blends.has(other) || !shown(other) || !onBodiesOf(faces, tag, other)) continue;
      flood.add(other);
      next.push(other);
    }
  }
  return flood;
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
