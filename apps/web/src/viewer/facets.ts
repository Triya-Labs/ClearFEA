// SPDX-License-Identifier: AGPL-3.0-or-later
// How far the drawn surface can lie from the true one (M20.10e, ADR-222). The display mesh draws a
// curved face in flat triangles whose corners lie on the surface (about 16 to 18 of them to a full
// turn, the import's display tessellation), so between its corners a facet cuts inside a convex
// face and stands off a concave one. Measure says how far its distances can be off by that, and
// Mass properties whether a body's moments carry it.
//
// Across an edge that two of a face's triangles share, the surface turns by the angle θ between
// their normals over the triangle's width w across that edge. An arc that turns by θ over a chord
// w stands (w / 2) tan(θ / 4) off the chord, which is the facet's sag there; a face's sag is the
// largest over its shared edges, and 0 on a flat face. A polyline's sag is the same over each
// corner, with the turn between its two segments and the longer of them. Every length is in metres.

import type { DisplayMesh } from "./displayMesh";

type P = [number, number, number];

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: P) => Math.hypot(a[0], a[1], a[2]);

/** The angle between two directions, 0 to π, by atan2 so that small angles keep their digits. */
function angle(u: P, v: P): number {
  return Math.atan2(norm(cross(u, v)), dot(u, v));
}

/** The sag of an arc turning by `turn` radians over a chord `chord` long. */
export function arcSag(chord: number, turn: number): number {
  return (chord / 2) * Math.tan(turn / 4);
}

/**
 * The largest sag of one face's display triangles (see the top of the file). Triangles meet where
 * they share two corners, matched by position, so a face drawn with repeated corners counts too.
 * Two triangles wound against each other have normals nearly opposite, so the turn is taken as the
 * smaller of the angle and its supplement.
 */
export function faceSag(mesh: DisplayMesh, tag: number): number {
  return facetsOf(mesh, tag).sag;
}

/**
 * The largest turn between two neighbouring triangles of some faces (radians), 0 when all are
 * flat. On a cylinder drawn in n facets a turn it is 2π / n.
 */
export function facesTurn(mesh: DisplayMesh, faces: readonly number[]): number {
  return faces.reduce((most, tag) => Math.max(most, facetsOf(mesh, tag).turn), 0);
}

function facetsOf(mesh: DisplayMesh, tag: number): { sag: number; turn: number } {
  const face = mesh.faces.find((f) => f.tag === tag);
  if (face === undefined) return { sag: 0, turn: 0 };
  const at = (v: number): P => [
    mesh.positions[v * 3] as number,
    mesh.positions[v * 3 + 1] as number,
    mesh.positions[v * 3 + 2] as number,
  ];
  const key = (p: P) => `${p[0]},${p[1]},${p[2]}`;
  // Each edge (two corners, in either order) to the triangles on it, with the corner across it.
  const sides = new Map<string, { normal: P; width: number }[]>();
  for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
    const corners = [0, 1, 2].map((k) => at(mesh.indices[t * 3 + k] as number)) as [P, P, P];
    const normal = cross(sub(corners[1], corners[0]), sub(corners[2], corners[0]));
    const doubleArea = norm(normal);
    if (doubleArea === 0) continue;
    for (let k = 0; k < 3; k++) {
      const a = corners[k] as P;
      const b = corners[(k + 1) % 3] as P;
      const length = norm(sub(b, a));
      if (length === 0) continue;
      const edge = [key(a), key(b)].sort().join("|");
      const list = sides.get(edge) ?? [];
      list.push({ normal, width: doubleArea / length });
      sides.set(edge, list);
    }
  }
  let sag = 0;
  let most = 0;
  for (const list of sides.values()) {
    if (list.length !== 2) continue;
    const [one, other] = list as [{ normal: P; width: number }, { normal: P; width: number }];
    const between = angle(one.normal, other.normal);
    const turn = Math.min(between, Math.PI - between);
    sag = Math.max(sag, arcSag(Math.max(one.width, other.width), turn));
    most = Math.max(most, turn);
  }
  return { sag, turn: most };
}

/** The largest sag of some faces. */
export function facesSag(mesh: DisplayMesh, faces: readonly number[]): number {
  return faces.reduce((most, tag) => Math.max(most, faceSag(mesh, tag)), 0);
}

/** The largest sag of an edge's polyline (x, y, z, x, y, z, ...), 0 on a straight one. */
export function polylineSag(points: readonly number[]): number {
  const at = (k: number): P => [points[k * 3] as number, points[k * 3 + 1] as number, points[k * 3 + 2] as number];
  let sag = 0;
  for (let k = 1; k + 1 < points.length / 3; k++) {
    const before = sub(at(k), at(k - 1));
    const after = sub(at(k + 1), at(k));
    if (norm(before) === 0 || norm(after) === 0) continue;
    const turn = angle(before, after);
    if (turn > Math.PI / 2) continue;
    sag = Math.max(sag, arcSag(Math.max(norm(before), norm(after)), turn));
  }
  return sag;
}
