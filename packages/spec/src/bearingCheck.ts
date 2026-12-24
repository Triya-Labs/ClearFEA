// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether each bearing load can be carried by the faces it is on, worked out before a run is
// queued (SPEC 9.1, 10.5; M22.34, ADR-418). The deck generator checks the same on the analysis mesh
// at the start of the solve job (worker/clearfea_worker/deck/loads/bearing.py, ADR-296) and refuses
// the job there: a force along the axis, a force that points away from every face of the load, faces
// that do not reach evenly round the side the force pushes on, faces of two cylinders. All of it can
// be told from the preparation's display mesh, so it is said while the load is set up, on the load,
// with what would work; the generator stays as the backstop.
//
// The check must never refuse a load the generator takes. So each limit here is wider than the
// generator's by a margin (AXIAL_HELD, SIDEWAYS_HELD) and by how far the display mesh's points,
// stored in single precision, let the axis turn; a load between the two limits is left to the
// generator. Whatever this cannot tell (a value not entered, a face missing from the display mesh,
// a face it cannot fit a cylinder to, a face two bodies share) is left to it too.

import { itemAxes, type Vector3 } from "./coordinates";
import type { DisplayMesh } from "./displayMesh";
import type { BearingLoad, SimulationSpec } from "./generated/simulation";
import { axisSpread, type FaceSurface, faceSurfaces, type FittedCylinder, fitCylinder, type HeldMessage, type HeldTopology } from "./heldMotions";
import { shortNumber } from "./runWarnings";
import { solvedSetup } from "./simulation";
import { unitsTable } from "./units";

/** The part of the force along the axis from which a load is refused here; the generator leaves out up to 1e-3 (bearing.py AXIAL). */
export const AXIAL_HELD = 1.5e-3;
/** The part of the pressure's force across the entered one from which a load is refused here; the generator refuses from 0.01 (bearing.py SIDEWAYS). */
export const SIDEWAYS_HELD = 0.015;
/** The part across the force up to which a set of faces is offered as one that works: well inside the generator's. */
const SIDEWAYS_OFFERED = 0.005;
/** Two faces are on two cylinders when their radii differ by more than this fraction, or their axes by more than it times the radius. */
const APART = 0.01;
/**
 * How far the points of a face that is a cylinder in the CAD may stand off the fitted one, as a
 * fraction of its radius: many STEP files write a face's edges to 0.01 mm, and the display mesh
 * draws them there, while the analysis mesh's nodes lie on the face. The lean that leaves the axis
 * is in `axisSpread`.
 */
const EDGES_OFF = 5e-3;
/** How much of a face's area may point the other way and the face still be all bore or all shaft. */
const MIXED = 0.01;

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vector3, b: Vector3): Vector3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scaled = (a: Vector3, s: number): Vector3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vector3, b: Vector3): Vector3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vector3) => Math.sqrt(dot(a, a));

/** "face 3", "faces 3 and 5", "faces 3, 5 and 8". */
function faceWords(tags: readonly number[]): string {
  if (tags.length === 1) return `face ${tags[0]}`;
  return `faces ${tags.slice(0, -1).join(", ")} and ${tags[tags.length - 1]}`;
}

/** A unit direction as a message writes it, its round-off left out: "(1, 0, 0)". */
function directionWords(d: Vector3): string {
  return `(${d.map((x) => (Math.abs(x) < 5e-4 ? "0" : shortNumber(x))).join(", ")})`;
}

/** A vector from the axis to `p`, at right angles to it. */
function fromAxis({ point, axis }: FittedCylinder, p: Vector3): Vector3 {
  const d = sub(p, point);
  return sub(d, scaled(axis, dot(d, axis)));
}

/** Whether every point of a face lies on the cylinder, as near as a file writes a face's edges. */
function liesOn(points: readonly Vector3[], cylinder: FittedCylinder): boolean {
  return points.every((p) => Math.abs(norm(fromAxis(cylinder, p)) - cylinder.radius) <= EDGES_OFF * cylinder.radius);
}

/** The cylinder of a surface; one the CAD says is a cylinder may have its edges a little off it. */
function cylinderOf(surface: Pick<FaceSurface, "points" | "triangles">, known: boolean): FittedCylinder | null {
  if (!known) return fitCylinder(surface);
  const cylinder = fitCylinder(surface, EDGES_OFF);
  return cylinder !== null && liesOn(surface.points, cylinder) ? cylinder : null;
}

/** Several faces' points and triangles as one surface. */
function together(surfaces: readonly FaceSurface[]): Pick<FaceSurface, "points" | "triangles"> {
  const points: Vector3[] = [];
  const triangles: FaceSurface["triangles"] = [];
  for (const surface of surfaces) {
    const from = points.length;
    for (const p of surface.points) points.push(p);
    for (const t of surface.triangles) triangles.push({ a: t.a + from, b: t.b + from, c: t.c + from, n: t.n });
  }
  return { points, triangles };
}

/** 1 where the body is outside the cylinder (a bore), -1 inside (a shaft), null where the triangles do not say. */
function sideOf(surface: FaceSurface, cylinder: FittedCylinder): 1 | -1 | null {
  let bore = 0;
  let shaft = 0;
  for (const { a, b, c, n } of surface.triangles) {
    const [pa, pb, pc] = [surface.points[a], surface.points[b], surface.points[c]];
    if (pa === undefined || pb === undefined || pc === undefined) continue;
    const middle: Vector3 = [(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3];
    // The triangles turn outwards, out of the body: towards the axis on a bore.
    if (dot(n, fromAxis(cylinder, middle)) < 0) bore += norm(n);
    else shaft += norm(n);
  }
  const all = bore + shaft;
  if (!(all > 0)) return null;
  return shaft <= MIXED * all ? 1 : bore <= MIXED * all ? -1 : null;
}

/** Gauss's three points on (-1, 1) and their weights. */
const GAUSS = [
  [-Math.sqrt(0.6), 5 / 9],
  [0, 8 / 9],
  [Math.sqrt(0.6), 5 / 9],
] as const;

/**
 * What a bearing's pressure, max(0, cos θ) along the radius, adds up to over the faces: along the
 * force's direction `d` and across it, for a pressure of 1 at θ = 0. Each triangle is unrolled onto
 * the cylinder, where its width at each angle is linear between its corners, so the sum over the
 * angle is as exact as the triangles' corners.
 */
function pushOf(surfaces: readonly FaceSurface[], cylinder: FittedCylinder, side: 1 | -1, d: Vector3): { along: number; across: number } {
  // θ is measured from where the pressure is largest: the way the force points on a bore, against it on a shaft.
  const e1 = scaled(d, side);
  const e2 = cross(cylinder.axis, e1);
  let along = 0;
  let across = 0;
  const strip = (from: number, to: number, widthFrom: number, widthTo: number) => {
    // Only the half where cos θ is positive carries pressure; the angles here run past ±π.
    const turn = 2 * Math.PI * Math.round((from + to) / 2 / (2 * Math.PI));
    const [lo, hi] = [Math.max(from, turn - Math.PI / 2), Math.min(to, turn + Math.PI / 2)];
    if (!(hi > lo)) return;
    const pieces = Math.ceil((hi - lo) / 0.5);
    const half = (hi - lo) / pieces / 2;
    for (let k = 0; k < pieces; k++) {
      for (const [x, w] of GAUSS) {
        const t = lo + half * (2 * k + 1 + x);
        const width = widthFrom + ((widthTo - widthFrom) * (t - from)) / (to - from);
        const c = Math.cos(t);
        along += w * half * width * c * c;
        across += w * half * width * c * Math.sin(t);
      }
    }
  };
  for (const surface of surfaces) {
    const places = surface.points.map((p) => {
      const q = fromAxis(cylinder, p);
      return [Math.atan2(dot(q, e2), dot(q, e1)), dot(sub(p, cylinder.point), cylinder.axis)] as const;
    });
    for (const { a, b, c } of surface.triangles) {
      const [pa, pb, pc] = [places[a], places[b], places[c]];
      if (pa === undefined || pb === undefined || pc === undefined) continue;
      const near = (t: number) => t - 2 * Math.PI * Math.round((t - pa[0]) / (2 * Math.PI));
      const corners = [pa, [near(pb[0]), pb[1]] as const, [near(pc[0]), pc[1]] as const].sort((x, y) => x[0] - y[0]);
      const [[t0, h0], [t1, h1], [t2, h2]] = corners as unknown as [readonly [number, number], readonly [number, number], readonly [number, number]];
      if (!(t2 > t0)) continue;
      const width = Math.abs(h1 - (h0 + ((h2 - h0) * (t1 - t0)) / (t2 - t0)));
      if (t1 > t0) strip(t0, t1, 0, width);
      if (t2 > t1) strip(t1, t2, width, 0);
    }
  }
  return { along, across };
}

/** The faces reached from `faces` over shared edges that lie on the same cylinder and are not among them. */
function restOfRound(faces: readonly number[], body: number, cylinder: FittedCylinder, topology: HeldTopology, surfaces: Map<number, () => FaceSurface>): number[] {
  const own = new Map(topology.faces.filter((f) => f.type !== "plane" && f.bodies?.length === 1 && f.bodies[0] === body).map((f) => [f.tag, f]));
  const found = new Set(faces);
  const open = [...faces];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    for (const edge of topology.edges ?? []) {
      if (!edge.faces?.includes(at)) continue;
      for (const next of edge.faces) {
        if (found.has(next) || !own.has(next)) continue;
        const surface = surfaces.get(next)?.();
        if (surface === undefined || surface.points.length === 0) continue;
        if (!liesOn(surface.points, cylinder)) continue;
        found.add(next);
        open.push(next);
      }
    }
  }
  return [...found].filter((tag) => !faces.includes(tag)).sort((a, b) => a - b);
}

/** The entered force in newtons, global, and the unit its amounts are written in; null while it is not complete. */
function forceOf(spec: SimulationSpec, load: BearingLoad): { force: Vector3; words: (newtons: number) => string } | null {
  const axes = itemAxes(spec, load);
  if (axes === null) return null;
  const units = unitsTable.kinds.force?.units ?? {};
  const parts: number[] = [];
  let unit = "N";
  let largest = -1;
  for (const q of [load.x, load.y, load.z]) {
    const factor = q === null ? undefined : units[q.unit]?.factor;
    if (q === null || factor === undefined || !Number.isFinite(q.value)) return null;
    const newtons = q.value * factor;
    parts.push(newtons);
    if (Math.abs(newtons) > largest) [largest, unit] = [Math.abs(newtons), q.unit];
  }
  const [x = 0, y = 0, z = 0] = parts;
  const at = (k: 0 | 1 | 2) => x * axes[0][k] + y * axes[1][k] + z * axes[2][k];
  return { force: [at(0), at(1), at(2)], words: (newtons) => `${shortNumber(newtons / (units[unit]?.factor ?? 1))} ${unit}` };
}

/** Two faces that surely lie on two cylinders, or null. */
function twoCylinders(fits: readonly { tag: number; cylinder: FittedCylinder; middle: Vector3 }[]): [number, number] | null {
  for (const [k, one] of fits.entries()) {
    for (const other of fits.slice(k + 1)) {
      const radius = Math.min(one.cylinder.radius, other.cylinder.radius);
      const turned = norm(cross(one.cylinder.axis, other.cylinder.axis)) > APART;
      const radii = Math.abs(one.cylinder.radius - other.cylinder.radius) > APART * radius;
      // How far each axis passes from the other's, beside the other's own face.
      const gaps = [
        [one, other],
        [other, one],
      ].map(([a, b]) => {
        const by = (a as typeof one).cylinder;
        const at = (b as typeof one).middle;
        const on = (b as typeof one).cylinder;
        const foot = sub(at, fromAxis(on, at));
        return norm(fromAxis(by, foot));
      });
      if (turned || radii || Math.min(...gaps) > APART * radius) return [one.tag, other.tag];
    }
  }
  return null;
}

/** Why the generator would refuse a bearing load, with what would work, or null when it would take it or this cannot tell. */
function bearingProblem(spec: SimulationSpec, load: BearingLoad, topology: HeldTopology, surfaces: Map<number, () => FaceSurface>): string | null {
  const what = `Bearing load "${load.name}"`;
  const entered = forceOf(spec, load);
  const size = entered === null ? null : norm(entered.force);
  if (size === 0) return `${what} is zero. Enter the force the bearing carries.`;
  if (load.faces.length === 0) return null;

  const faces = [...new Set(load.faces)];
  const known = new Map(topology.faces.map((f) => [f.tag, f]));
  const flat = faces.filter((tag) => known.get(tag)?.type === "plane");
  if (flat.length > 0) {
    return `${what} is on ${faceWords(flat)}, which ${flat.length === 1 ? "is" : "are"} flat, and a bearing's pressure needs the cylindrical faces of a bore or shaft. Use a Force on flat faces.`;
  }
  const own = faces.map((tag) => ({ tag, surface: surfaces.get(tag)?.() }));
  const on: { tag: number; surface: FaceSurface; cylinder: FittedCylinder }[] = [];
  for (const { tag, surface } of own) {
    const cylinder = surface === undefined ? null : cylinderOf(surface, known.get(tag)?.type === "cylinder");
    // A face that cannot be read or is no cylinder: the generator says so, from the mesh.
    if (surface === undefined || cylinder === null) return null;
    on.push({ tag, surface, cylinder });
  }
  const joined = together(on.map((f) => f.surface));
  const cylinder = on.length === 1 ? (on[0]?.cylinder ?? null) : cylinderOf(
    joined,
    on.every((f) => known.get(f.tag)?.type === "cylinder"),
  );
  if (cylinder === null) {
    const middleOf = ({ points }: FaceSurface) => scaled(points.reduce<Vector3>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]), 1 / points.length);
    const two = twoCylinders(on.map((f) => ({ tag: f.tag, cylinder: f.cylinder, middle: middleOf(f.surface) })));
    if (two === null) return null;
    return `${what}: ${faceWords(two)} do not lie on one cylinder, so they have no common axis for a bearing. Give each bore or shaft a bearing load of its own, or use a Force on all of these faces.`;
  }
  if (entered === null || size === null) return null;

  const { axis } = cylinder;
  const axial = dot(entered.force, axis);
  if (Math.abs(axial) > (AXIAL_HELD + axisSpread(joined, cylinder)) * size) {
    const carries = `A bearing's pressure is at right angles to the axis, so it cannot carry`;
    // Nearly all of it along the axis: the whole force is meant so.
    return Math.abs(axial) > 0.99 * size
      ? `${what} acts along the axis of its faces, ${directionWords(axis)}. ${carries} this force. Use a Force on the same faces or on the shoulder that takes it, or enter a force at right angles to the axis.`
      : `${what} has a part of ${entered.words(Math.abs(axial))} along the axis of its faces, ${directionWords(axis)}. ${carries} that part. Enter here only the force at right angles to the axis, and the axial part as a Force on the same faces or on the shoulder that takes it.`;
  }

  const sides = on.map((f) => (known.get(f.tag)?.bodies?.length === 1 ? sideOf(f.surface, cylinder) : null));
  const [side] = sides;
  if (side === undefined || sides.some((s) => s === null) || side === null) return null;
  const bores = on.filter((_, k) => sides[k] === 1).map((f) => f.tag);
  const shafts = on.filter((_, k) => sides[k] === -1).map((f) => f.tag);
  if (bores.length > 0 && shafts.length > 0) {
    return `${what} is on a bore (${faceWords(bores)}) and on a shaft (${faceWords(shafts)}) at once, which the force would push on opposite sides. Keep the faces of one of them.`;
  }
  const kind = side === 1 ? "bore" : "shaft";

  const across = sub(entered.force, scaled(axis, axial));
  const d = scaled(across, 1 / norm(across));
  const push = pushOf(
    on.map((f) => f.surface),
    cylinder,
    side,
    d,
  );
  // As much as all the faces would carry under a pressure of 1 pushing one way.
  const area = joined.triangles.reduce((s, t) => s + norm(t.n) / 2, 0) / cylinder.radius;
  const none = push.along <= 1e-9 * area;
  // Between the generator's limits and these the generator decides, on the analysis mesh.
  if (!none && Math.abs(push.across) <= SIDEWAYS_HELD * push.along) return null;

  const bodies = new Set(on.map((f) => known.get(f.tag)?.bodies?.[0]));
  const [body] = bodies;
  const rest = bodies.size === 1 && body !== undefined ? restOfRound(faces, body, cylinder, topology, surfaces) : [];
  let whole = false;
  if (rest.length > 0) {
    const all = pushOf([...on.map((f) => f.surface), ...rest.flatMap((tag) => surfaces.get(tag)?.() ?? [])], cylinder, side, d);
    whole = all.along > 0 && Math.abs(all.across) <= SIDEWAYS_OFFERED * all.along;
  }
  if (none) {
    const why =
      side === 1
        ? `points away from ${on.length === 1 ? "the face" : "all the faces"} it is on, so it pushes on none of the bore`
        : `points towards ${on.length === 1 ? "the face" : "all the faces"} it is on, and a shaft is pushed on the side its force points away from, so it pushes on none of the shaft`;
    return `${what} ${why}. ${whole ? `Add ${faceWords(rest)}, the rest of the ${kind}, or reverse the force.` : "Reverse the force, or pick the faces on the other side."}`;
  }
  const share = Math.abs(push.across) / push.along;
  const sideways = `would also push sideways, by ${entered.words(share * norm(across))} (${shortNumber(100 * share)} % of the force)`;
  return whole
    ? `${what} ${sideways}, because it is on a part of the ${kind} only. Add ${faceWords(rest)}, the rest of the ${kind}.`
    : `${what} ${sideways}, because its faces do not reach evenly round the side the force pushes on: a notch, a slot or a hole cuts them, or a part of the ${kind} is missing. ` +
        "Use a Force on the same faces, which acts in the direction entered whatever their shape, or check the force's direction.";
}

/**
 * What the deck generator would refuse the setup's bearing loads for, one message on each such load,
 * read on the preparation's display mesh. Empty for a load that can run, and for one this cannot
 * tell: each load is read by itself, so what else the setup still needs does not hide it.
 */
export function bearingChecks(given: SimulationSpec, topology: HeldTopology, display: DisplayMesh | null): HeldMessage[] {
  if (given.analysis === "modal" || given.analysis === "steady_thermal" || display === null) return [];
  const loads = solvedSetup(given).loads.filter((load): load is BearingLoad => load.type === "bearing");
  if (loads.length === 0) return [];
  const surfaces = faceSurfaces(display);
  return loads.flatMap((load) => {
    const message = bearingProblem(given, load, topology, surfaces);
    return message === null ? [] : [{ item: load.id, severity: "error" as const, id: `loads:bearing:${load.id}`, message }];
  });
}
