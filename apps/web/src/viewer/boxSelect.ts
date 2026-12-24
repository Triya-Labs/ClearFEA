// SPDX-License-Identifier: AGPL-3.0-or-later
// Box select, invert and select other (SPEC 3.3, 3.5; M19.11b, ADR-200). A box dragged from left
// to right takes what lies wholly inside it, one dragged from right to left what it touches; a
// plain box replaces the selection, Shift adds to it and Ctrl (Command on a Mac) removes from it.
// A click toggles what it picks, with Ctrl or without, and with Shift only adds (M22.37, ADR-422).
// Only what can be seen is taken: a face hidden behind another, cut away or on a hidden body is
// not, however it falls on screen.
//
// What can be seen is found by drawing the model's surface into a small depth image of the box
// alone, in the browser's own code (no WebGL read-back), with back faces left out as the viewer
// leaves them out. A face is seen in the box when it is the nearest surface at some point of the
// image; a face smaller than a cell of the image is judged by its triangles' centres. An edge or
// a vertex is seen where it is no further than the nearest surface there, within a tolerance.
//
// Select other lists what lies under the pointer from front to back, the faces behind the one
// seen included, so an occluded face can be picked.
//
// Everything here is pure: the viewer (ModelView) gives the camera's projection and reads the
// answers. Screen positions are CSS pixels from the canvas's top left, y down.

import type { Camera } from "three";
import { Vector3 } from "three";
import type { DisplayFace } from "./displayMesh";
import type { EdgePolyline } from "./edges";

/** A point on screen and its depth: its distance in front of the camera along the view direction. */
export type ScreenPoint = { x: number; y: number; depth: number };

/** Maps a world point (metres) to the screen, or null when it is not in front of the camera. */
export type Project = (point: readonly number[]) => ScreenPoint | null;

export type Rect = { left: number; top: number; right: number; bottom: number };

/** Left to right: what lies wholly inside. Right to left: what the box touches. */
export type BoxKind = "enclosed" | "touched";

/** What a box does to the selection: replace it, add to it or take from it. */
export type SelectionChange = "replace" | "add" | "remove";

/** The surface drawn: the display mesh's arrays and faces. */
export type Surface = { positions: Float32Array; indices: Uint32Array; faces: readonly DisplayFace[] };

/** What the viewer leaves out of what can be seen. */
export type Visibility = {
  /** Faces not drawn (hidden bodies' faces). */
  hiddenFaces?: ReadonlySet<number>;
  /** Whether an undeformed point is cut away by the cut plane. */
  cutAway?: (x: number, y: number, z: number) => boolean;
  /** Each vertex's undeformed position, which the cut plane judges by; the positions when left out. */
  reference?: Float32Array;
};

/** The rectangle between where a drag started and where it is now, and which kind of box it is. */
export function boxOf(start: readonly [number, number], end: readonly [number, number]): { rect: Rect; kind: BoxKind } {
  return {
    rect: {
      left: Math.min(start[0], end[0]),
      top: Math.min(start[1], end[1]),
      right: Math.max(start[0], end[0]),
      bottom: Math.max(start[1], end[1]),
    },
    kind: end[0] >= start[0] ? "enclosed" : "touched",
  };
}

/** For a box, Shift adds, Ctrl or Command removes (PrePoMax), otherwise it replaces the selection. */
export function changeOf(press: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): SelectionChange {
  if (press.ctrlKey || press.metaKey) return "remove";
  if (press.shiftKey) return "add";
  return "replace";
}

/** Whether a click only adds: with Shift. Any other toggles what it picks, with Ctrl or Command as
 * in CAD programs and without them alike (M22.37, ADR-422). */
export function clickAdds(press: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  return press.shiftKey && !press.ctrlKey && !press.metaKey;
}

/** The selection after a box or a click took `picked` with `how`. */
export function changed(selection: ReadonlySet<number>, picked: Iterable<number>, how: SelectionChange): Set<number> {
  if (how === "replace") return new Set(picked);
  const next = new Set(selection);
  for (const tag of picked) {
    if (how === "add") next.add(tag);
    else next.delete(tag);
  }
  return next;
}

/**
 * Invert: everything shown that is not selected. What is hidden is left as it was: a hidden face
 * that was selected stays selected, and one that was not is not taken.
 */
export function inverted(selection: ReadonlySet<number>, shown: readonly number[]): Set<number> {
  const showing = new Set(shown);
  const next = new Set([...selection].filter((tag) => !showing.has(tag)));
  for (const tag of shown) if (!selection.has(tag)) next.add(tag);
  return next;
}

/** A projection of world points to a canvas `width` by `height` CSS pixels, through a camera. */
export function projectorOf(camera: Camera & { near: number }, width: number, height: number): Project {
  camera.updateMatrixWorld();
  const toView = camera.matrixWorldInverse.clone();
  const toClip = camera.projectionMatrix.clone();
  const near = camera.near;
  const v = new Vector3();
  return (p) => {
    v.set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0).applyMatrix4(toView);
    const depth = -v.z;
    if (depth < near) return null;
    v.applyMatrix4(toClip);
    return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height, depth };
  };
}

/** The nearest surface in each cell of the box: a depth image of the box alone. */
export type DepthImage = {
  left: number;
  top: number;
  /** The side of a cell in CSS pixels: 1, or more for a box with very many pixels. */
  step: number;
  width: number;
  height: number;
  /** 1 / depth of the nearest surface in each cell; 0 where there is none. */
  near: Float32Array;
  /** The face of that surface. */
  face: Int32Array;
};

/** The most cells a depth image has: a box larger than this many pixels is drawn coarser. */
const MAX_CELLS = 1_000_000;

/** Whether the triangle a, b, c faces the camera: counter-clockwise as seen, as the viewer draws front faces. */
function facesCamera(a: ScreenPoint, b: ScreenPoint, c: ScreenPoint): boolean {
  // Screen y points down, so counter-clockwise as seen has a negative signed area here.
  return (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) < 0;
}

/** The screen point of each vertex of the surface, computed once. */
function projectAll(surface: Surface, project: Project): (ScreenPoint | null)[] {
  const count = surface.positions.length / 3;
  const out: (ScreenPoint | null)[] = new Array(count);
  for (let v = 0; v < count; v++) {
    out[v] = project([surface.positions[v * 3] ?? 0, surface.positions[v * 3 + 1] ?? 0, surface.positions[v * 3 + 2] ?? 0]);
  }
  return out;
}

function cutOf(visibility: Visibility, surface: Surface): (v: number) => boolean {
  const cut = visibility.cutAway;
  if (cut === undefined) return () => false;
  const r = visibility.reference ?? surface.positions;
  return (v) => cut(r[v * 3] ?? 0, r[v * 3 + 1] ?? 0, r[v * 3 + 2] ?? 0);
}

/**
 * Draws the shown, front-facing, uncut part of the surface into a depth image of `rect`: in each
 * cell the face nearest the camera at the cell's centre.
 */
export function depthImage(
  surface: Surface,
  project: Project,
  rect: Rect,
  visibility: Visibility = {},
  screen: (ScreenPoint | null)[] = projectAll(surface, project),
): DepthImage {
  const area = Math.max(rect.right - rect.left, 1) * Math.max(rect.bottom - rect.top, 1);
  const step = Math.max(1, Math.sqrt(area / MAX_CELLS));
  const left = rect.left;
  const top = rect.top;
  const width = Math.max(1, Math.ceil((rect.right - rect.left) / step));
  const height = Math.max(1, Math.ceil((rect.bottom - rect.top) / step));
  const near = new Float32Array(width * height);
  const face = new Int32Array(width * height);
  const cut = cutOf(visibility, surface);
  const reference = visibility.reference ?? surface.positions;
  const cutAway = visibility.cutAway;
  const { indices } = surface;
  for (const f of surface.faces) {
    if (visibility.hiddenFaces?.has(f.tag)) continue;
    for (let t = f.firstTriangle; t < f.firstTriangle + f.triangleCount; t++) {
      const ia = indices[t * 3] ?? 0;
      const ib = indices[t * 3 + 1] ?? 0;
      const ic = indices[t * 3 + 2] ?? 0;
      const a = screen[ia];
      const b = screen[ib];
      const c = screen[ic];
      if (!a || !b || !c || !facesCamera(a, b, c)) continue;
      const cuts = [cut(ia), cut(ib), cut(ic)];
      if (cuts.every(Boolean)) continue;
      const partlyCut = cuts.some(Boolean);
      // The cells whose centres the triangle's bounding box covers.
      const i0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) - left) / step - 0.5));
      const i1 = Math.min(width - 1, Math.floor((Math.max(a.x, b.x, c.x) - left) / step - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(a.y, b.y, c.y) - top) / step - 0.5));
      const j1 = Math.min(height - 1, Math.floor((Math.max(a.y, b.y, c.y) - top) / step - 0.5));
      if (i0 > i1 || j0 > j1) continue;
      const denominator = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (denominator === 0) continue;
      const ia3 = ia * 3;
      const ib3 = ib * 3;
      const ic3 = ic * 3;
      for (let j = j0; j <= j1; j++) {
        const y = top + (j + 0.5) * step;
        for (let i = i0; i <= i1; i++) {
          const x = left + (i + 0.5) * step;
          const wa = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / denominator;
          const wb = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / denominator;
          const wc = 1 - wa - wb;
          if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
          // 1 / depth is linear across the screen.
          const inverse = wa / a.depth + wb / b.depth + wc / c.depth;
          const cell = j * width + i;
          if (inverse <= (near[cell] ?? 0)) continue;
          if (partlyCut && cutAway) {
            const at = (k: number) =>
              (wa * (reference[ia3 + k] ?? 0)) / a.depth +
              (wb * (reference[ib3 + k] ?? 0)) / b.depth +
              (wc * (reference[ic3 + k] ?? 0)) / c.depth;
            if (cutAway(at(0) / inverse, at(1) / inverse, at(2) / inverse)) continue;
          }
          near[cell] = inverse;
          face[cell] = f.tag;
        }
      }
    }
  }
  return { left, top, step, width, height, near, face };
}

function inside(rect: Rect, p: { x: number; y: number }): boolean {
  return p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom;
}

/**
 * Whether a point at a depth is in view in the image: no surface there is nearer than it by more
 * than `tolerance` (metres). A point outside the image is not.
 */
export function seenIn(image: DepthImage, at: ScreenPoint, tolerance: number): boolean {
  const i = Math.floor((at.x - image.left) / image.step);
  const j = Math.floor((at.y - image.top) / image.step);
  if (i < 0 || j < 0 || i >= image.width + 1 || j >= image.height + 1) return false;
  // A point on the box's far edge is in its last cell.
  const cell = Math.min(j, image.height - 1) * image.width + Math.min(i, image.width - 1);
  const nearest = image.near[cell] ?? 0;
  return nearest === 0 || at.depth <= 1 / nearest + tolerance;
}

/** What a box sees of each face: whether all of it lies inside the box, and whether any of it is seen there. */
export type FaceInBox = { inside: boolean; seen: boolean };

/**
 * Each shown face's standing in the box: inside when every vertex of it the cut plane leaves lies
 * inside the box on screen, seen when some part of it is the nearest surface in the box. Faces
 * hidden or wholly cut away are left out.
 */
export function facesInBox(
  surface: Surface,
  project: Project,
  rect: Rect,
  tolerance: number,
  visibility: Visibility = {},
): Map<number, FaceInBox> {
  const screen = projectAll(surface, project);
  const image = depthImage(surface, project, rect, visibility, screen);
  const seen = new Set<number>();
  for (let cell = 0; cell < image.near.length; cell++) if ((image.near[cell] ?? 0) > 0) seen.add(image.face[cell] ?? 0);
  const cut = cutOf(visibility, surface);
  const { indices, positions } = surface;
  const out = new Map<number, FaceInBox>();
  for (const f of surface.faces) {
    if (visibility.hiddenFaces?.has(f.tag)) continue;
    let left = 0;
    let all = true;
    for (let v = f.firstVertex; v < f.firstVertex + f.vertexCount; v++) {
      if (cut(v)) continue;
      left++;
      const at = screen[v];
      if (!at || !inside(rect, at)) all = false;
    }
    if (left === 0) continue;
    let shows = seen.has(f.tag);
    // A face too small to cover a cell's centre is judged by its triangles' centres.
    for (let t = f.firstTriangle; !shows && t < f.firstTriangle + f.triangleCount; t++) {
      const ia = indices[t * 3] ?? 0;
      const ib = indices[t * 3 + 1] ?? 0;
      const ic = indices[t * 3 + 2] ?? 0;
      const a = screen[ia];
      const b = screen[ib];
      const c = screen[ic];
      if (!a || !b || !c || !facesCamera(a, b, c) || cut(ia) || cut(ib) || cut(ic)) continue;
      const centre = project([0, 1, 2].map((k) => ((positions[ia * 3 + k] ?? 0) + (positions[ib * 3 + k] ?? 0) + (positions[ic * 3 + k] ?? 0)) / 3));
      if (centre && inside(rect, centre) && seenIn(image, centre, tolerance)) shows = true;
    }
    out.set(f.tag, { inside: all, seen: shows });
  }
  return out;
}

/** The faces a box takes: those seen in it, and for a box drawn left to right only those wholly inside. */
export function boxFaces(states: ReadonlyMap<number, FaceInBox>, kind: BoxKind): number[] {
  return [...states].filter(([, s]) => s.seen && (kind === "touched" || s.inside)).map(([tag]) => tag);
}

/**
 * The bodies a box takes: from right to left those with any face seen in it; from left to right
 * those whose every shown face lies inside it, one of them seen.
 */
export function boxBodies(states: ReadonlyMap<number, FaceInBox>, bodyOfFace: ReadonlyMap<number, number>, kind: BoxKind): number[] {
  const bodies = new Map<number, { seen: boolean; inside: boolean }>();
  for (const [face, state] of states) {
    const body = bodyOfFace.get(face);
    if (body === undefined || body < 0) continue;
    const was = bodies.get(body) ?? { seen: false, inside: true };
    bodies.set(body, { seen: was.seen || state.seen, inside: was.inside && state.inside });
  }
  return [...bodies].filter(([, b]) => b.seen && (kind === "touched" || b.inside)).map(([tag]) => tag);
}

/** The part of segment a to b inside the rectangle, as a range of t from 0 at a to 1 at b, or null. */
function clipped(rect: Rect, a: ScreenPoint, b: ScreenPoint): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sides: [number, number][] = [
    [-dx, a.x - rect.left],
    [dx, rect.right - a.x],
    [-dy, a.y - rect.top],
    [dy, rect.bottom - a.y],
  ];
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/**
 * The edges a box takes. An edge is seen when a point of it inside the box is in view (sampled
 * every few pixels along it); from left to right it must also lie wholly inside the box. Points
 * the cut plane takes away are left out.
 */
export function boxEdges(
  edges: readonly EdgePolyline[],
  surface: Surface,
  project: Project,
  rect: Rect,
  kind: BoxKind,
  tolerance: number,
  visibility: Visibility = {},
): number[] {
  const image = depthImage(surface, project, rect, visibility);
  const taken: number[] = [];
  const cut = visibility.cutAway;
  for (const edge of edges) {
    const points: (ScreenPoint | null)[] = [];
    for (let k = 0; k + 2 < edge.points.length; k += 3) {
      const p = [edge.points[k] ?? 0, edge.points[k + 1] ?? 0, edge.points[k + 2] ?? 0];
      points.push(cut?.(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0) ? null : project(p));
    }
    const left = points.filter((p) => p !== null);
    if (left.length === 0) continue;
    if (kind === "enclosed" && (left.length < points.length || !left.every((p) => inside(rect, p)))) continue;
    if (seenAlong(points, rect, image, tolerance)) taken.push(edge.tag);
  }
  return taken;
}

/** How far from its ends an edge must be seen, in pixels: an edge behind the model still shows at
 * an end it shares with an edge in front. */
const END_MARGIN_PX = 4;

/**
 * Whether some point of a polyline inside the box is in view, sampled about every two pixels and
 * away from its two ends (at its middle when it is too short for that).
 */
function seenAlong(points: readonly (ScreenPoint | null)[], rect: Rect, image: DepthImage, tolerance: number): boolean {
  const margin = Math.max(END_MARGIN_PX, 2 * image.step);
  const lengths = points.slice(1).map((b, k) => {
    const a = points[k];
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  });
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const lo = total > 2 * margin ? margin : total / 2;
  const hi = total > 2 * margin ? total - margin : total / 2;
  const seenAt = (at: ScreenPoint) => inside(rect, at) && seenIn(image, at, tolerance);
  if (points.length === 1) return points[0] != null && seenAt(points[0]);
  let from = 0;
  for (let k = 0; k + 1 < points.length; k++) {
    const a = points[k];
    const b = points[k + 1];
    const length = lengths[k] ?? 0;
    const start = from;
    from += length;
    if (!a || !b) continue;
    // The part of the segment inside the box and away from the polyline's ends.
    const range = clipped(rect, a, b);
    if (range === null) continue;
    const t0 = Math.max(range[0], length === 0 ? 0 : (lo - start) / length);
    const t1 = Math.min(range[1], length === 0 ? 1 : (hi - start) / length);
    if (t0 > t1) continue;
    const samples = Math.max(1, Math.ceil((length * (t1 - t0)) / Math.max(2, image.step)));
    for (let s = 0; s <= samples; s++) {
      const t = t0 + ((t1 - t0) * s) / samples;
      // 1 / depth is linear across the screen.
      const inverse = (1 - t) / a.depth + t / b.depth;
      if (seenAt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, depth: 1 / inverse })) return true;
    }
  }
  return false;
}

/** The vertices a box takes, either way it is drawn: those inside it and in view. */
export function boxVertices(
  vertices: readonly { tag: number; position: readonly number[] }[],
  surface: Surface,
  project: Project,
  rect: Rect,
  tolerance: number,
  visibility: Visibility = {},
): number[] {
  const image = depthImage(surface, project, rect, visibility);
  const cut = visibility.cutAway;
  return vertices
    .filter((vertex) => {
      const [x = 0, y = 0, z = 0] = vertex.position;
      if (cut?.(x, y, z)) return false;
      const at = project(vertex.position);
      return at !== null && inside(rect, at) && seenIn(image, at, tolerance);
    })
    .map((vertex) => vertex.tag);
}

/**
 * Select other (SimScale): the faces a ray from the camera through the pointer meets, nearest
 * first, each once: the face seen and those behind it. Only faces turned towards the camera count,
 * as the viewer draws only those, so a closed body gives its near face and not its far side.
 * Hidden faces and points the cut plane takes away are left out.
 */
export function facesUnder(
  surface: Surface,
  origin: readonly number[],
  direction: readonly number[],
  visibility: Visibility = {},
): number[] {
  const { positions, indices } = surface;
  const reference = visibility.reference ?? positions;
  const [ox = 0, oy = 0, oz = 0] = origin;
  const [dx = 0, dy = 0, dz = 0] = direction;
  const hits: { tag: number; t: number }[] = [];
  for (const f of surface.faces) {
    if (visibility.hiddenFaces?.has(f.tag)) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (let tri = f.firstTriangle; tri < f.firstTriangle + f.triangleCount; tri++) {
      const ia = (indices[tri * 3] ?? 0) * 3;
      const ib = (indices[tri * 3 + 1] ?? 0) * 3;
      const ic = (indices[tri * 3 + 2] ?? 0) * 3;
      const ax = positions[ia] ?? 0;
      const ay = positions[ia + 1] ?? 0;
      const az = positions[ia + 2] ?? 0;
      const e1x = (positions[ib] ?? 0) - ax;
      const e1y = (positions[ib + 1] ?? 0) - ay;
      const e1z = (positions[ib + 2] ?? 0) - az;
      const e2x = (positions[ic] ?? 0) - ax;
      const e2y = (positions[ic + 1] ?? 0) - ay;
      const e2z = (positions[ic + 2] ?? 0) - az;
      // Möller and Trumbore; the face's normal is e1 × e2, and it must face against the ray.
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      if (nx * dx + ny * dy + nz * dz >= 0) continue;
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-30) continue;
      const sx = ox - ax;
      const sy = oy - ay;
      const sz = oz - az;
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (t <= 0 || t >= nearest) continue;
      if (visibility.cutAway) {
        const w = 1 - u - v;
        const at = (k: number) => w * (reference[ia + k] ?? 0) + u * (reference[ib + k] ?? 0) + v * (reference[ic + k] ?? 0);
        if (visibility.cutAway(at(0), at(1), at(2))) continue;
      }
      nearest = t;
    }
    if (nearest < Number.POSITIVE_INFINITY) hits.push({ tag: f.tag, t: nearest });
  }
  return hits.sort((a, b) => a.t - b.t).map((hit) => hit.tag);
}

/** The bodies of the faces under the pointer, nearest first, each once. */
export function bodiesUnder(faces: readonly number[], bodyOfFace: ReadonlyMap<number, number>): number[] {
  const out: number[] = [];
  for (const face of faces) {
    const body = bodyOfFace.get(face);
    if (body !== undefined && body >= 0 && !out.includes(body)) out.push(body);
  }
  return out;
}

/**
 * Select other for edges: every edge passing within `slop` pixels of the pointer on screen,
 * nearest the camera first, seen or not.
 */
export function edgesUnder(
  edges: readonly EdgePolyline[],
  pointer: readonly [number, number],
  slop: number,
  project: Project,
): number[] {
  const found: { tag: number; depth: number }[] = [];
  for (const edge of edges) {
    let best: number | null = null;
    let previous: ScreenPoint | null = null;
    for (let k = 0; k + 2 < edge.points.length; k += 3) {
      const at = project([edge.points[k] ?? 0, edge.points[k + 1] ?? 0, edge.points[k + 2] ?? 0]);
      if (at && previous) {
        const dx = at.x - previous.x;
        const dy = at.y - previous.y;
        const length = dx * dx + dy * dy;
        const t = length === 0 ? 0 : Math.min(Math.max(((pointer[0] - previous.x) * dx + (pointer[1] - previous.y) * dy) / length, 0), 1);
        const distance = Math.hypot(pointer[0] - (previous.x + dx * t), pointer[1] - (previous.y + dy * t));
        const depth = 1 / ((1 - t) / previous.depth + t / at.depth);
        if (distance <= slop && (best === null || depth < best)) best = depth;
      } else if (at && edge.points.length === 3 && Math.hypot(pointer[0] - at.x, pointer[1] - at.y) <= slop) {
        best = at.depth;
      }
      previous = at;
    }
    if (best !== null) found.push({ tag: edge.tag, depth: best });
  }
  return found.sort((a, b) => a.depth - b.depth).map((e) => e.tag);
}

/** Select other for vertices: every vertex within `slop` pixels of the pointer, nearest the camera first. */
export function verticesUnder(
  vertices: readonly { tag: number; position: readonly number[] }[],
  pointer: readonly [number, number],
  slop: number,
  project: Project,
): number[] {
  return vertices
    .flatMap((vertex) => {
      const at = project(vertex.position);
      return at !== null && Math.hypot(pointer[0] - at.x, pointer[1] - at.y) <= slop ? [{ tag: vertex.tag, depth: at.depth }] : [];
    })
    .sort((a, b) => a.depth - b.depth)
    .map((v) => v.tag);
}
