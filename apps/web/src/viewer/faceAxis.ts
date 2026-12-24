// SPDX-License-Identifier: AGPL-3.0-or-later
// The centre and the axis of picked faces (M22.35, ADR-419): what a remote load's reference point
// and the axis of a rotational velocity are taken from. Pure, in metres, and read from what the
// import measured: a face's area and centroid are the geometry kernel's own; a cylinder's axis is
// fitted through the points of its display mesh, which stand on the face to single precision
// (fitCylinder, which the check of what the supports hold uses too); a cone's axis comes from its
// circular edges and is held to its display mesh.
//
// The numbers go into the solver's input, so each carries how far off it can be, and is written as
// the simplest number within that: a shaft drawn on y = 40 reads 40, not 39.9999992.

import { type DisplayMesh, fitCylinder, type Topology, type TopologyFace } from "@clearfea/spec";
import { circleOf, type Point3 } from "./measure";

/** The geometry the faces belong to: its topology and its display mesh, null until that is loaded. */
export type FaceModel = { topology: Pick<Topology, "faces" | "edges" | "bbox">; display: DisplayMesh | null };

/**
 * The line a round face turns about: the point of it beside the middle of the face, its direction,
 * and how far off each can be (`off` in metres, `lean` in radians).
 */
type AxisLine = { point: Point3; direction: Point3; off: number; lean: number };

/** The same line through any point of it, as it is found. */
type FoundLine = Omit<AxisLine, "point"> & { through: Point3 };

/** A point in metres and how far off it can be: `written` gives its coordinates as a setup holds them. */
export type TakenPoint = { point: Point3; off: number };

export type TakenAxis =
  | (TakenPoint & { kind: "axis"; direction: Point3 })
  /** No axis, and why, in words for the panel. */
  | { kind: "none"; why: string };

/** Where the centre is: on the axis the round faces share, or the middle of the faces' area. */
export type TakenCentre = TakenPoint & { on: "axis" | "area" };

const sub = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: Point3, d: Point3, s: number): Point3 => [a[0] + d[0] * s, a[1] + d[1] * s, a[2] + d[2] * s];
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point3, b: Point3): Point3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Point3) => Math.hypot(a[0], a[1], a[2]);

/** The display mesh keeps its points in single precision, as a share of the largest coordinate. */
const MESH_OFF = 1e-7;
/** The topology writes an edge's points to seven digits. */
const EDGE_OFF = 5e-7;
/** Two faces turn about one axis when their axes lean less than this apart, in radians, … */
const SAME_LEAN = 1e-4;
/** … and stand closer than this share of the model's largest coordinate, beyond what each can be off. */
const SAME_LINE = 1e-5;
/** How far a face may stand off the cylinder or cone found for it, as a share of its size. */
const ON_FACE = 1e-4;

/** The largest coordinate of the model: what single precision and the topology's digits are a share of. */
function reach({ bbox }: FaceModel["topology"]): number {
  return Math.max(...bbox.map(Math.abs));
}

/** The number with the fewest decimals no farther than `within` from the value: 40 for 39.9999992 within 0.000002. */
export function simplest(value: number, within: number): number {
  for (let decimals = 0; decimals <= 12; decimals++) {
    const rounded = Number(value.toFixed(decimals));
    // Adding 0 turns -0 into 0.
    if (Math.abs(rounded - value) <= within) return rounded + 0;
  }
  return value;
}

type Corners = { points: Point3[]; triangles: { a: number; b: number; c: number; n: Point3 }[] };

/** A face's own points and triangles in the display mesh; null when the mesh does not hold it. */
function cornersOf(display: DisplayMesh | null, tag: number): Corners | null {
  const face = display?.faces.find((f) => f.tag === tag);
  if (display === null || face === undefined) return null;
  const at = (k: number) => display.positions[k] ?? 0;
  const points: Point3[] = [];
  for (let v = face.firstVertex; v < face.firstVertex + face.vertexCount; v++) points.push([at(3 * v), at(3 * v + 1), at(3 * v + 2)]);
  const triangles: Corners["triangles"] = [];
  for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => (display.indices[3 * t + k] ?? 0) - face.firstVertex) as [number, number, number];
    const [pa, pb, pc] = [points[a], points[b], points[c]];
    if (pa !== undefined && pb !== undefined && pc !== undefined) triangles.push({ a, b, c, n: cross(sub(pb, pa), sub(pc, pa)) });
  }
  return { points, triangles };
}

/**
 * How many times farther off the centre of an arc can be than the arc's own points: once for half
 * a turn or more, and more the shorter the arc, whose rise over its chord is what tells the centre.
 */
function arcGain(points: readonly Point3[], centre: Point3, axis: Point3): number {
  const first = points[0];
  if (first === undefined) return 1;
  const seen = along(sub(first, centre), axis, -dot(sub(first, centre), axis));
  const side = cross(axis, seen);
  const angles = points.map((p) => Math.atan2(dot(sub(p, centre), side), dot(sub(p, centre), seen))).sort((a, b) => a - b);
  let gap = 2 * Math.PI - ((angles.at(-1) ?? 0) - (angles[0] ?? 0));
  for (let k = 1; k < angles.length; k++) gap = Math.max(gap, (angles[k] ?? 0) - (angles[k - 1] ?? 0));
  return Math.max(1, 1 / Math.max(1 - Math.cos((2 * Math.PI - gap) / 2), 1e-6));
}

/** The heights along the axis and the distances from it of a face's points. */
function seenAlong(points: readonly Point3[], centre: Point3, axis: Point3): { h: number; r: number }[] {
  return points.map((p) => {
    const d = sub(p, centre);
    const h = dot(d, axis);
    return { h, r: norm(along(d, axis, -h)) };
  });
}

/** Whether every point stands where a cone about the axis has it: its distance linear in its height. */
function onCone(seen: readonly { h: number; r: number }[], noise: number): boolean {
  const n = seen.length;
  const mean = (of: (p: { h: number; r: number }) => number) => seen.reduce((s, p) => s + of(p), 0) / n;
  const [h0, r0] = [mean((p) => p.h), mean((p) => p.r)];
  const spread = mean((p) => (p.h - h0) ** 2);
  const slope = spread > 0 ? mean((p) => (p.h - h0) * (p.r - r0)) / spread : 0;
  const size = seen.reduce((most, p) => Math.max(most, p.r, Math.abs(p.h - h0)), 0);
  return seen.every((p) => Math.abs(p.r - r0 - slope * (p.h - h0)) <= ON_FACE * size + 4 * noise);
}

/** A cylindrical face's axis, through the points of its display mesh; null when it cannot be told. */
function fittedAxis(face: TopologyFace, corners: Corners, most: number): FoundLine | null {
  const fit = fitCylinder(corners);
  if (fit === null || (face.radius !== undefined && Math.abs(fit.radius - face.radius) > ON_FACE * face.radius + 4 * MESH_OFF * most)) return null;
  const through: Point3 = [...fit.point];
  const direction: Point3 = [...fit.axis];
  const heights = corners.points.map((p) => dot(sub(p, through), direction));
  const length = heights.reduce((a, b) => Math.max(a, b), -Infinity) - heights.reduce((a, b) => Math.min(a, b), Infinity);
  const off = MESH_OFF * most * arcGain(corners.points, through, direction);
  return { through, direction, off, lean: (2 * off) / length };
}

/**
 * The axis of a cone, or of a cylinder too narrow to fit, from its circular edges: through the
 * centres of the two farthest apart, or square to the largest where they are close together.
 */
function axisOfCircles(face: TopologyFace, model: FaceModel, corners: Corners | null, most: number): FoundLine | null {
  const circles = (model.topology.edges ?? []).flatMap((edge) => {
    if (!edge.faces.includes(face.tag)) return [];
    const circle = circleOf(edge.points);
    if (circle === null) return [];
    const points: Point3[] = [];
    for (let k = 0; k + 2 < edge.points.length; k += 3) points.push([edge.points[k] ?? 0, edge.points[k + 1] ?? 0, edge.points[k + 2] ?? 0]);
    return [{ ...circle, off: EDGE_OFF * most * arcGain(points, circle.centre, circle.normal) }];
  });
  let best: FoundLine | null = null;
  const offer = (through: Point3, direction: Point3, off: number, lean: number) => {
    if (best === null || lean < best.lean) best = { through, direction, off, lean };
  };
  for (const [k, a] of circles.entries()) {
    offer(a.centre, a.normal, a.off, (2 * a.off) / a.radius);
    for (const b of circles.slice(k + 1)) {
      const d = sub(b.centre, a.centre);
      const apart = norm(d);
      if (apart > 0) offer(a.centre, [d[0] / apart, d[1] / apart, d[2] / apart], Math.max(a.off, b.off), (a.off + b.off) / apart);
    }
  }
  const found = best as FoundLine | null;
  if (found === null || !(found.lean < ON_FACE)) return null;
  if (corners !== null && !onCone(seenAlong(corners.points, found.through, found.direction), found.off)) return null;
  if (face.type === "cylinder" && face.radius !== undefined && !circles.some((c) => Math.abs(c.radius - (face.radius ?? 0)) <= ON_FACE * c.radius + 4 * c.off)) return null;
  return found;
}

/** Whether the face is one that turns about an axis: a cylinder or a cone. */
const isRound = (face: TopologyFace) => face.type === "cylinder" || face.gmshType === "Cone";

/** The axis of one round face; null when its shape does not tell it. */
function axisLine(face: TopologyFace, model: FaceModel): AxisLine | null {
  const corners = cornersOf(model.display, face.tag);
  const most = reach(model.topology);
  const found = (face.type === "cylinder" && corners !== null ? fittedAxis(face, corners, most) : null) ?? axisOfCircles(face, model, corners, most);
  if (found === null) return null;
  const { through, direction, off, lean } = found;
  // The largest component points up its axis, so that the same shaft always reads the same way.
  const big = direction.reduce((b, v, i) => (Math.abs(v) > Math.abs(direction[b] ?? 0) + 1e-9 ? i : b), 0);
  const up: Point3 = (direction[big] ?? 0) < 0 ? [-direction[0], -direction[1], -direction[2]] : direction;
  return { point: along(through, up, dot(sub(face.centroid as Point3, through), up)), direction: up, off, lean };
}

/** The faces' area and the middle of it, which the geometry kernel measured face by face. */
function middleOf(faces: readonly TopologyFace[]): Point3 {
  const area = faces.reduce((s, f) => s + f.area, 0);
  const sum = faces.reduce<Point3>((s, f) => along(s, f.centroid as Point3, f.area), [0, 0, 0]);
  return [sum[0] / area, sum[1] / area, sum[2] / area];
}

/** The most faces a reason names one by one. */
const NAMED = 3;

function listed(tags: readonly number[]): string {
  if (tags.length === 1) return `Face ${tags[0]}`;
  if (tags.length > NAMED) return `${tags.length} of the faces`;
  return `Faces ${tags.slice(0, -1).join(", ")} and ${tags.at(-1)}`;
}

/** The one axis all these faces turn about, with the point of it beside the middle of their area, or why there is none. */
function sharedAxis(faces: readonly TopologyFace[], model: FaceModel): AxisLine | { why: string } {
  const flat = faces.filter((f) => !isRound(f)).map((f) => f.tag);
  if (flat.length > 0) return { why: `${listed(flat)} ${flat.length === 1 ? "is" : "are"} neither cylindrical nor conical.` };
  const most = reach(model.topology);
  // The face whose axis is told the best so far speaks for them all. The first face about another
  // axis ends the search: a plate's every hole selected is no reason to read them all.
  let best: AxisLine | null = null;
  for (const face of faces) {
    const line = axisLine(face, model);
    if (line === null) return { why: `The axis of face ${face.tag} cannot be read from the geometry: type it.` };
    if (best !== null) {
      const d = sub(line.point, best.point);
      const lean = norm(cross(line.direction, best.direction));
      const apart = norm(cross(d, best.direction));
      if (lean > SAME_LEAN + line.lean + best.lean || apart > SAME_LINE * most + line.off + best.off + best.lean * norm(d)) {
        return { why: "The faces do not share one axis: select faces about the same axis." };
      }
    }
    if (best === null || line.lean < best.lean) best = line;
  }
  if (best === null) return { why: "No face is selected." };
  return { ...best, point: along(best.point, best.direction, dot(sub(middleOf(faces), best.point), best.direction)) };
}

const facesOf = (tags: Iterable<number>, model: FaceModel): TopologyFace[] => {
  const asked = new Set(tags);
  return model.topology.faces.filter((f) => asked.has(f.tag));
};

const neat = (p: Point3, within: number): Point3 => [simplest(p[0], within), simplest(p[1], within), simplest(p[2], within)];

/** The least a direction is taken to be off, so that no component carries more than its first six decimals. */
const LEAST_LEAN = 1e-6;

/** The axis the faces turn about, each a cylinder or a cone; null when none of them is in the model. */
export function axisOf(tags: Iterable<number>, model: FaceModel): TakenAxis | null {
  const faces = facesOf(tags, model);
  if (faces.length === 0) return null;
  const axis = sharedAxis(faces, model);
  if ("why" in axis) return { kind: "none", why: axis.why };
  return { kind: "axis", point: axis.point, off: axis.off, direction: neat(axis.direction, Math.max(axis.lean, LEAST_LEAN)) };
}

/**
 * The centre of the faces: on their axis where they all turn about one, so that the centre of a
 * bore with a keyway, or of half a bore, is on the shaft's line; else the middle of their area, the
 * kernel's own centroid. Null when none of them is in the model.
 */
export function centreOf(tags: Iterable<number>, model: FaceModel): TakenCentre | null {
  const faces = facesOf(tags, model);
  if (faces.length === 0) return null;
  const axis = faces.every(isRound) ? sharedAxis(faces, model) : null;
  if (axis !== null && !("why" in axis)) return { point: axis.point, off: axis.off, on: "axis" };
  return { point: middleOf(faces), off: MESH_OFF * reach(model.topology), on: "area" };
}
