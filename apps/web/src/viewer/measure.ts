// SPDX-License-Identifier: AGPL-3.0-or-later
// Measure (SPEC 3.3; M20.10e, ADR-222): one entity gives its area, length or radius; two give the
// least distance between them, the line that spans it, and the angle between them where both are
// flat or straight.
//
// Sizes of one entity are the geometry kernel's (topology.json). The distance between two is
// measured on what the viewer draws: the faces' display triangles, the edges' polylines and the
// vertices' points, so on a curved face it can differ from the true surface by the facets' sag,
// which the measurement carries (facets.ts). Every length is in metres.

import type { DisplayMesh } from "./displayMesh";
import { facesSag, faceSag, polylineSag } from "./facets";

export type Point3 = [number, number, number];

/** What one picked entity is, as Measure reads it. */
export type MeasureEntity =
  | { kind: "face"; tag: number }
  | { kind: "edge"; tag: number }
  | { kind: "vertex"; tag: number }
  | { kind: "body"; tag: number };

/** The shapes of an entity the distance is measured between. */
export type Shapes = { points: Point3[]; segments: [Point3, Point3][]; triangles: [Point3, Point3, Point3][] };

/** The direction an entity has, where it has one: a flat face's normal or a straight edge's line. */
export type Direction = { kind: "normal" | "line"; vector: Point3 };

export type Closest = { distance: number; from: Point3; to: Point3 };

const sub = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Point3, b: Point3): Point3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Point3, s: number): Point3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point3, b: Point3): Point3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Point3) => Math.hypot(a[0], a[1], a[2]);
const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** The point of the triangle abc nearest p (Ericson, Real-Time Collision Detection, 5.1.5). */
export function nearestOnTriangle(p: Point3, a: Point3, b: Point3, c: Point3): Point3 {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const denom = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * denom), scale(ac, vc * denom)));
}

/** The point of the segment ab nearest p. */
export function nearestOnSegment(p: Point3, a: Point3, b: Point3): Point3 {
  const ab = sub(b, a);
  const length2 = dot(ab, ab);
  if (length2 === 0) return a;
  return add(a, scale(ab, clamp(dot(sub(p, a), ab) / length2)));
}

/** The nearest points of two segments (Ericson 5.1.9). */
export function nearestOfSegments(p1: Point3, q1: Point3, p2: Point3, q2: Point3): [Point3, Point3] {
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = sub(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  let s: number;
  let t: number;
  if (a === 0 && e === 0) return [p1, p2];
  if (a === 0) {
    s = 0;
    t = clamp(f / e);
  } else {
    const c = dot(d1, r);
    if (e === 0) {
      t = 0;
      s = clamp(-c / a);
    } else {
      const b = dot(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a);
      }
    }
  }
  return [add(p1, scale(d1, s)), add(p2, scale(d2, t))];
}

type Box = { lo: Point3; hi: Point3 };
type Item = { box: Box; kind: "point" | "segment" | "triangle"; corners: Point3[] };
type Node = { box: Box; items?: Item[]; left?: Node; right?: Node };

function boxOf(corners: readonly Point3[]): Box {
  const lo: Point3 = [...(corners[0] as Point3)];
  const hi: Point3 = [...(corners[0] as Point3)];
  for (const c of corners) {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i] as number, c[i] as number);
      hi[i] = Math.max(hi[i] as number, c[i] as number);
    }
  }
  return { lo, hi };
}

function merged(boxes: readonly Box[]): Box {
  return boxOf(boxes.flatMap((b) => [b.lo, b.hi]));
}

/** How far apart two boxes are; 0 when they touch or overlap. */
function boxGap(a: Box, b: Box): number {
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    const gap = Math.max(0, (a.lo[i] as number) - (b.hi[i] as number), (b.lo[i] as number) - (a.hi[i] as number));
    sum += gap * gap;
  }
  return Math.sqrt(sum);
}

/** A tree of boxes over the items, so a far group is skipped whole. */
function treeOf(items: Item[]): Node {
  const box = merged(items.map((item) => item.box));
  if (items.length <= 8) return { box, items };
  const spans = [0, 1, 2].map((i) => (box.hi[i] as number) - (box.lo[i] as number));
  const axis = spans.indexOf(Math.max(...spans));
  const centre = (item: Item) => ((item.box.lo[axis] as number) + (item.box.hi[axis] as number)) / 2;
  const sorted = [...items].sort((p, q) => centre(p) - centre(q));
  const half = sorted.length >> 1;
  return { box, left: treeOf(sorted.slice(0, half)), right: treeOf(sorted.slice(half)) };
}

function itemsOf(shapes: Shapes): Item[] {
  const items: Item[] = [];
  for (const p of shapes.points) items.push({ box: boxOf([p]), kind: "point", corners: [p] });
  for (const s of shapes.segments) items.push({ box: boxOf(s), kind: "segment", corners: s });
  for (const t of shapes.triangles) items.push({ box: boxOf(t), kind: "triangle", corners: t });
  return items;
}

/** The nearest points of two items, from the first's to the second's. */
function nearestOfItems(a: Item, b: Item): [Point3, Point3] {
  if (a.kind === "point") {
    const p = a.corners[0] as Point3;
    return [p, nearestTo(p, b)];
  }
  if (b.kind === "point") {
    const p = b.corners[0] as Point3;
    return [nearestTo(p, a), p];
  }
  // Two segments or triangles that do not cross are nearest at a corner of one against the other,
  // or between two of their sides.
  let best: [Point3, Point3] = [a.corners[0] as Point3, b.corners[0] as Point3];
  let bestDistance = Number.POSITIVE_INFINITY;
  const consider = (pair: [Point3, Point3]) => {
    const distance = norm(sub(pair[0], pair[1]));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = pair;
    }
  };
  for (const p of a.corners) consider([p, nearestTo(p, b)]);
  for (const p of b.corners) consider([nearestTo(p, a), p]);
  const sides = (item: Item): [Point3, Point3][] =>
    item.kind === "segment"
      ? [item.corners as [Point3, Point3]]
      : [0, 1, 2].map((k) => [item.corners[k] as Point3, item.corners[(k + 1) % 3] as Point3]);
  for (const [p1, q1] of sides(a)) for (const [p2, q2] of sides(b)) consider(nearestOfSegments(p1, q1, p2, q2));
  return best;
}

function nearestTo(p: Point3, item: Item): Point3 {
  if (item.kind === "point") return item.corners[0] as Point3;
  if (item.kind === "segment") return nearestOnSegment(p, item.corners[0] as Point3, item.corners[1] as Point3);
  return nearestOnTriangle(p, item.corners[0] as Point3, item.corners[1] as Point3, item.corners[2] as Point3);
}

/** The least distance between two sets of shapes and the points it joins; null when one is empty. */
export function closestOf(first: Shapes, second: Shapes): Closest | null {
  const a = itemsOf(first);
  const b = itemsOf(second);
  if (a.length === 0 || b.length === 0) return null;
  const tree = treeOf(b);
  let best: Closest = { distance: Number.POSITIVE_INFINITY, from: [0, 0, 0], to: [0, 0, 0] };
  const search = (item: Item, node: Node) => {
    if (boxGap(item.box, node.box) >= best.distance) return;
    if (node.items) {
      for (const other of node.items) {
        if (boxGap(item.box, other.box) >= best.distance) continue;
        const [from, to] = nearestOfItems(item, other);
        const distance = norm(sub(from, to));
        if (distance < best.distance) best = { distance, from, to };
      }
      return;
    }
    const near = [node.left as Node, node.right as Node].sort((p, q) => boxGap(item.box, p.box) - boxGap(item.box, q.box));
    for (const child of near) search(item, child);
  };
  // Items nearest the second set first, so the bound tightens early.
  const order = [...a].sort((p, q) => boxGap(p.box, tree.box) - boxGap(q.box, tree.box));
  for (const item of order) search(item, tree);
  return best;
}

/** The display triangles of some faces, in metres. */
export function trianglesOf(mesh: DisplayMesh, faces: readonly number[]): [Point3, Point3, Point3][] {
  const wanted = new Set(faces);
  const at = (v: number): Point3 => [
    mesh.positions[v * 3] as number,
    mesh.positions[v * 3 + 1] as number,
    mesh.positions[v * 3 + 2] as number,
  ];
  const out: [Point3, Point3, Point3][] = [];
  for (const face of mesh.faces) {
    if (!wanted.has(face.tag)) continue;
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      out.push([at(mesh.indices[t * 3] as number), at(mesh.indices[t * 3 + 1] as number), at(mesh.indices[t * 3 + 2] as number)]);
    }
  }
  return out;
}

/** An edge's polyline as segments. */
export function segmentsOf(points: readonly number[]): [Point3, Point3][] {
  const out: [Point3, Point3][] = [];
  for (let k = 0; k + 5 < points.length; k += 3) {
    out.push([
      [points[k] as number, points[k + 1] as number, points[k + 2] as number],
      [points[k + 3] as number, points[k + 4] as number, points[k + 5] as number],
    ]);
  }
  return out;
}

/**
 * A flat face's unit normal, from its display triangles weighted by area; null when the face is
 * not flat (a triangle's normal turns more than `tolerance` radians from the mean).
 */
export function normalOf(triangles: readonly [Point3, Point3, Point3][], tolerance = 1e-4): Point3 | null {
  const normals = triangles.map(([a, b, c]) => cross(sub(b, a), sub(c, a)));
  // The triangles may be wound either way; turn each to agree with the largest.
  const largest = normals.reduce((best, n) => (norm(n) > norm(best) ? n : best), [0, 0, 0] as Point3);
  if (norm(largest) === 0) return null;
  let sum: Point3 = [0, 0, 0];
  for (const n of normals) sum = add(sum, dot(n, largest) < 0 ? scale(n, -1) : n);
  const unit = scale(sum, 1 / norm(sum));
  for (const n of normals) {
    const size = norm(n);
    if (size === 0) continue;
    if (Math.acos(Math.min(1, Math.abs(dot(n, unit)) / size)) > tolerance) return null;
  }
  return unit;
}

/** A straight edge's unit direction; null when its polyline bends. */
export function lineOf(points: readonly number[], tolerance = 1e-6): Point3 | null {
  const segments = segmentsOf(points);
  if (segments.length === 0) return null;
  const first = segments[0] as [Point3, Point3];
  const last = segments[segments.length - 1] as [Point3, Point3];
  const along = sub(last[1], first[0]);
  const length = norm(along);
  if (length === 0) return null;
  const unit = scale(along, 1 / length);
  for (const [a, b] of segments) {
    for (const p of [a, b]) {
      const off = sub(p, first[0]);
      if (norm(sub(off, scale(unit, dot(off, unit)))) > tolerance * length) return null;
    }
  }
  return unit;
}

/** A circle in space; the normal is a unit vector along its axis, either way. */
export type Circle = { centre: Point3; normal: Point3; radius: number };

/**
 * The circle a circular edge lies on, from three of its points; null when the edge is not an arc
 * (its points do not all lie on that circle within `tolerance` of the radius).
 */
export function circleOf(points: readonly number[], tolerance = 1e-4): Circle | null {
  const count = Math.floor(points.length / 3);
  if (count < 3) return null;
  const p = (k: number): Point3 => [points[k * 3] as number, points[k * 3 + 1] as number, points[k * 3 + 2] as number];
  const a = p(0);
  const b = p(Math.floor(count / 3));
  const c = p(Math.floor((2 * count) / 3));
  const ab = sub(b, a);
  const ac = sub(c, a);
  const n = cross(ab, ac);
  const n2 = dot(n, n);
  if (n2 === 0) return null;
  // The circumcentre of abc.
  const centre = add(a, scale(add(scale(cross(n, ab), dot(ac, ac)), scale(cross(ac, n), dot(ab, ab))), 1 / (2 * n2)));
  const radius = norm(sub(a, centre));
  const normal = scale(n, 1 / Math.sqrt(n2));
  for (let k = 0; k < count; k++) {
    const off = sub(p(k), centre);
    if (Math.abs(norm(off) - radius) > tolerance * radius || Math.abs(dot(off, normal)) > tolerance * radius) return null;
  }
  return { centre, normal, radius };
}

/** The radius of a circular edge; null when the edge is not an arc (`circleOf`). */
export function radiusOfEdge(points: readonly number[], tolerance = 1e-4): number | null {
  return circleOf(points, tolerance)?.radius ?? null;
}

/**
 * The angle between two directions, in degrees from 0 to 90: between two planes (their normals),
 * two lines, or a line and a plane (90° less the angle to the normal).
 */
export function angleBetween(first: Direction, second: Direction): number {
  const cosine = Math.min(1, Math.abs(dot(first.vector, second.vector)));
  const between = (Math.acos(cosine) * 180) / Math.PI;
  return first.kind === second.kind ? between : 90 - between;
}

/** What Measure reads of the model shown: its display surface and topology.json's entities. */
export type MeasureModel = {
  mesh: DisplayMesh;
  faces: ReadonlyMap<number, { tag: number; type: string; area: number; radius?: number; bodies: readonly number[] }>;
  edges: readonly { tag: number; length: number; points: readonly number[] }[] | null;
  bodies: ReadonlyMap<number, { tag: number; volume: number; faces: readonly number[] }>;
  vertices: readonly { tag: number; position: readonly number[] }[];
};

/** One entity's own sizes, as Measure lists them. */
export type EntitySizes =
  | { kind: "face"; tag: number; area: number; radius: number | null; flat: boolean }
  | { kind: "edge"; tag: number; length: number; radius: number | null; straight: boolean }
  | { kind: "vertex"; tag: number; position: Point3 }
  | { kind: "body"; tag: number; volume: number };

export type Measurement =
  | { kind: "nothing" }
  | { kind: "tooMany"; count: number }
  | { kind: "one"; sizes: EntitySizes }
  | {
      kind: "two";
      sizes: [EntitySizes, EntitySizes];
      /** The least distance, the nearest points of the first and of the second, and dx, dy, dz. */
      closest: Closest;
      delta: Point3;
      /** Degrees from 0 to 90, or null when one of the two has no direction (see sizes). */
      angle: number | null;
      /**
       * How far the drawn shapes of the two can lie from the true ones, added (metres): the
       * distance and its parts can be off by up to this. 0 when both are flat or straight.
       */
      sag: number;
    };

/** How far an entity's drawn shape can lie from its true one (facets.ts). */
function sagOf(entity: MeasureEntity, model: MeasureModel): number {
  if (entity.kind === "face") return faceSag(model.mesh, entity.tag);
  if (entity.kind === "body") return facesSag(model.mesh, model.bodies.get(entity.tag)?.faces ?? []);
  if (entity.kind === "edge") return polylineSag(model.edges?.find((e) => e.tag === entity.tag)?.points ?? []);
  return 0;
}

function shapesOf(entity: MeasureEntity, model: MeasureModel): Shapes {
  const none: Shapes = { points: [], segments: [], triangles: [] };
  if (entity.kind === "face") return { ...none, triangles: trianglesOf(model.mesh, [entity.tag]) };
  if (entity.kind === "body") {
    const body = model.bodies.get(entity.tag);
    return { ...none, triangles: body === undefined ? [] : trianglesOf(model.mesh, body.faces) };
  }
  if (entity.kind === "edge") {
    const edge = model.edges?.find((e) => e.tag === entity.tag);
    return { ...none, segments: edge === undefined ? [] : segmentsOf(edge.points) };
  }
  const vertex = model.vertices.find((v) => v.tag === entity.tag);
  return { ...none, points: vertex === undefined ? [] : [[...vertex.position] as Point3] };
}

function sizesOf(entity: MeasureEntity, model: MeasureModel): EntitySizes | null {
  if (entity.kind === "face") {
    const face = model.faces.get(entity.tag);
    if (face === undefined) return null;
    const flat = face.type === "plane" && normalOf(trianglesOf(model.mesh, [entity.tag])) !== null;
    return { kind: "face", tag: face.tag, area: face.area, radius: face.radius ?? null, flat };
  }
  if (entity.kind === "edge") {
    const edge = model.edges?.find((e) => e.tag === entity.tag);
    if (edge === undefined) return null;
    const straight = lineOf(edge.points) !== null;
    return { kind: "edge", tag: edge.tag, length: edge.length, radius: straight ? null : radiusOfEdge(edge.points), straight };
  }
  if (entity.kind === "vertex") {
    const vertex = model.vertices.find((v) => v.tag === entity.tag);
    return vertex === undefined ? null : { kind: "vertex", tag: vertex.tag, position: [...vertex.position] as Point3 };
  }
  const body = model.bodies.get(entity.tag);
  return body === undefined ? null : { kind: "body", tag: body.tag, volume: body.volume };
}

function directionOf(entity: MeasureEntity, sizes: EntitySizes, model: MeasureModel): Direction | null {
  if (sizes.kind === "face" && sizes.flat) {
    const normal = normalOf(trianglesOf(model.mesh, [entity.tag]));
    return normal === null ? null : { kind: "normal", vector: normal };
  }
  if (sizes.kind === "edge" && sizes.straight) {
    const edge = model.edges?.find((e) => e.tag === entity.tag);
    const line = edge === undefined ? null : lineOf(edge.points);
    return line === null ? null : { kind: "line", vector: line };
  }
  return null;
}

/**
 * Measures the entities picked: one gives its sizes, two the least distance between them and the
 * angle between them where both are flat faces or straight edges.
 */
export function measureOf(entities: readonly MeasureEntity[], model: MeasureModel): Measurement {
  if (entities.length === 0) return { kind: "nothing" };
  if (entities.length > 2) return { kind: "tooMany", count: entities.length };
  const sizes = entities.map((entity) => sizesOf(entity, model));
  if (sizes.some((s) => s === null)) return { kind: "nothing" };
  if (entities.length === 1) return { kind: "one", sizes: sizes[0] as EntitySizes };
  const [first, second] = entities as [MeasureEntity, MeasureEntity];
  const closest = closestOf(shapesOf(first, model), shapesOf(second, model));
  if (closest === null) return { kind: "nothing" };
  const one = directionOf(first, sizes[0] as EntitySizes, model);
  const other = directionOf(second, sizes[1] as EntitySizes, model);
  return {
    kind: "two",
    sizes: sizes as [EntitySizes, EntitySizes],
    closest,
    delta: sub(closest.to, closest.from),
    angle: one === null || other === null ? null : angleBetween(one, other),
    sag: sagOf(first, model) + sagOf(second, model),
  };
}
