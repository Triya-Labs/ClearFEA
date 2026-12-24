// SPDX-License-Identifier: AGPL-3.0-or-later
// The symbols of a setup's supports and loads on the model (M22.22, SPEC 13.2, ADR-401): which
// marks stand where, and which way they point. Pure: it reads the setup, the topology and the
// display mesh and draws nothing; symbolLayer.ts draws what this gives. Display only: the solver
// input is made by the worker from the setup and the mesh, never from here. The directions follow
// what the deck generator writes: a positive pressure and a hydrostatic one push into the body, a
// bearing load's pressure falls with the cosine from the force's direction, components are along
// the item's coordinate system, and an item the solver does not get (suppressed, or of a kind the
// analysis does not take) has no symbol.

import {
  type Axes,
  type AxisPoint,
  type DisplayMesh,
  type Formula,
  fitCylinder,
  type FittedCylinder,
  GLOBAL_AXES,
  type Load,
  loadEdges,
  loadsTaken,
  type Quantity,
  readFormula,
  type SimulationSpec,
  solvedSetup,
  type Support,
  supportEdges,
  systemAxes,
  takesSupports,
  temperaturesByFormula,
  type Topology,
} from "@clearfea/spec";
import { fromSi, toSi } from "../units/convert";
import { short } from "../units/sizes";

export type Vector = readonly [number, number, number];

/** What a symbol says it is, which gives its colour: a support, a mechanical load or a thermal one. */
export type SymbolFamily = "support" | "load" | "heat";

/**
 * The marks. Arrows point the way the item acts: `force` is one resultant, `arrow` one of a field
 * of them, `heat` a wavy one for heat, `body` one with a ball at its tail for what acts on the
 * whole body, `turn` a curved one for a moment or a rotation. The others stand on the surface:
 * `fixed` (a cone on hatched ground), `hold` (a cone on a plate: held along the cone), `roller`
 * (a ball under a plate: free to slide), `symmetry` (the two short parallel lines of a drawing's
 * symmetry mark), `spring`, `thermometer`, `convection` (three waves), `radiation` (three rays),
 * `insulated` (hatched cover) and `burst` (heat made inside). `point` is a reference point and
 * `dot` marks an item whose direction or value is not entered yet.
 */
export type GlyphShape =
  | "force"
  | "arrow"
  | "heat"
  | "body"
  | "turn"
  | "fixed"
  | "hold"
  | "roller"
  | "symmetry"
  | "spring"
  | "thermometer"
  | "convection"
  | "radiation"
  | "insulated"
  | "burst"
  | "point"
  | "dot";

/** One mark on the model, in metres and global axes. */
export type Glyph = {
  shape: GlyphShape;
  /** Where it stands: an arrow's tip (`end` "tip"), its tail ("tail") or its middle ("middle"). */
  at: Vector;
  /** Unit: the way an arrow points or the axis a curved one turns about; for a mark on the
   * surface, away from the body. */
  along: Vector;
  end?: "tip" | "tail" | "middle";
  /** Unit, away from the body where the mark stands; absent for one that stands on no face. */
  normal?: Vector;
  /** Its size against the others of its shape, 0 to 1: a varying load's share of its largest. */
  share: number;
  /** The longest it may be drawn, in metres: the room its neighbours and the model leave it. */
  room: number;
  /** The faces it stands on; it is drawn while one of them is, and always without any. */
  faces: readonly number[];
};

export type ItemSymbols = {
  /** The support's or load's id in the setup. */
  id: string;
  name: string;
  /** Its value as entered ("30 kN"), what is still missing, or "" for a kind that has none. */
  value: string;
  family: SymbolFamily;
  glyphs: Glyph[];
  /** Lines of its own, pairs of points: the edges it acts on, an axis, a remote point's links. */
  lines: { points: Float32Array; wide: boolean; faces: readonly number[] }[];
  /** The faces it acts on, tinted in its family's colour. */
  faces: readonly number[];
};

/** What the symbols need of the topology; the edges are absent for geometries from before M2.8. */
export type SymbolTopology = {
  faces: ReadonlyMap<number, Pick<Topology["faces"][number], "tag" | "type" | "bodies" | "area" | "bbox">>;
  edges?: Topology["edges"] | null;
};

/** Each family's colour, on the marks, on the faces an item acts on and on its label. */
export const FAMILY_COLOURS: Readonly<Record<SymbolFamily, string>> = {
  support: "#0b9a6d",
  load: "#e03131",
  heat: "#f08c00",
};

/** Marks stand this fraction of the model's size apart, wider where an item would have too many. */
const SPACING = 0.12;
/** At most this many marks for one item, and arrows for the parts a resultant is shared between. */
const MOST = 60;
const MOST_PARTS = 12;
/** A face is sampled at places this fraction of the model's size apart to put its marks on. */
const FINE = 0.012;
const [FEWEST_PLACES, MOST_PLACES] = [60, 1200];
/** Beyond this share of the way along the surface's normal an arrow pushes on it or pulls. */
const LEANS = 0.25;
/** A varying load's smallest arrow, against its largest; below NOTHING of it there is none. */
const SMALLEST = 0.3;
const NOTHING = 0.02;

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const plus = (a: Vector, b: Vector, s = 1): Vector => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const scaled = (a: Vector, s: number): Vector => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lengthOf = (a: Vector) => Math.hypot(a[0], a[1], a[2]);
const apart = (a: Vector, b: Vector) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The unit vector along `a`, or null when it has no direction. */
const unit = (a: Vector): Vector | null => {
  const length = lengthOf(a);
  return length > 0 && Number.isFinite(length) ? scaled(a, 1 / length) : null;
};
/** A unit vector at right angles to the unit vector `a`. */
const across = (a: Vector): Vector => {
  const least = Math.abs(a[0]) <= Math.abs(a[1]) && Math.abs(a[0]) <= Math.abs(a[2]) ? 0 : Math.abs(a[1]) <= Math.abs(a[2]) ? 1 : 2;
  return unit(cross(a, [least === 0 ? 1 : 0, least === 1 ? 1 : 0, least === 2 ? 1 : 0])) ?? [1, 0, 0];
};

/** A place on a surface: the point and the unit normal there, away from the body. */
type Spot = { at: Vector; normal: Vector };

/** One face of the display mesh as the symbols read it. */
type Surface = {
  tag: number;
  area: number;
  /** The mean point, by area; for a bore it lies on the axis, off the face. */
  centre: Vector;
  spots: Spot[];
  flat: boolean;
  corners: Vector[];
  triangles: { a: number; b: number; c: number; n: Vector }[];
  /** The cylinder it lies on, read when first asked for (`cylinderOf`). */
  cylinder?: FittedCylinder | null;
  /** Its marks by their spacing, so that an edit of the setup places nothing again. */
  placed: Map<number, Placed>;
};

/** The faces read once per display mesh, since a setup edited draws the same mesh again. */
const surfacesOf = new WeakMap<DisplayMesh, Map<number, Surface | null>>();

function surfaceOf(mesh: DisplayMesh, tag: number, size: number): Surface | null {
  let known = surfacesOf.get(mesh);
  if (known === undefined) {
    known = new Map();
    surfacesOf.set(mesh, known);
  }
  const before = known.get(tag);
  if (before !== undefined) return before;
  const made = readSurface(mesh, tag, size);
  known.set(tag, made);
  return made;
}

function readSurface(mesh: DisplayMesh, tag: number, size: number): Surface | null {
  const face = mesh.faces.find((f) => f.tag === tag);
  if (face === undefined) return null;
  const p = mesh.positions;
  const corners: Vector[] = [];
  for (let v = face.firstVertex; v < face.firstVertex + face.vertexCount; v++) corners.push([p[3 * v] ?? 0, p[3 * v + 1] ?? 0, p[3 * v + 2] ?? 0]);
  const triangles: Surface["triangles"] = [];
  const areas: number[] = [];
  let area = 0;
  let centre: Vector = [0, 0, 0];
  let summed: Vector = [0, 0, 0];
  for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => (mesh.indices[3 * t + k] ?? face.firstVertex) - face.firstVertex) as [number, number, number];
    const [pa, pb, pc] = [corners[a], corners[b], corners[c]];
    if (pa === undefined || pb === undefined || pc === undefined) continue;
    const n = cross(plus(pb, pa, -1), plus(pc, pa, -1));
    const own = lengthOf(n) / 2;
    if (!(own > 0)) continue;
    triangles.push({ a, b, c, n });
    areas.push(own);
    area += own;
    centre = plus(centre, plus(plus(pa, pb), pc), own / 3);
    summed = plus(summed, n, 0.5);
  }
  if (!(area > 0)) return null;
  // Spread over the triangles by their area, in a fixed order, so that the same mesh gives the same
  // points: a triangle takes as many as its share, placed evenly inside it.
  const spots: Spot[] = [];
  const each = area / Math.min(MOST_PLACES, Math.max(FEWEST_PLACES, area / (FINE * size) ** 2));
  let owed = 0;
  triangles.forEach(({ a, b, c, n }, k) => {
    owed += (areas[k] ?? 0) / each;
    const wanted = Math.floor(owed);
    owed -= wanted;
    const normal = unit(n) as Vector;
    const [pa, pb, pc] = [corners[a] as Vector, corners[b] as Vector, corners[c] as Vector];
    for (let i = 0; i < wanted; i++) {
      // The R2 sequence, folded into the triangle: even, and the same every time.
      let u = (0.5 + (i + 1) * 0.7548776662466927) % 1;
      let v = (0.5 + (i + 1) * 0.5698402909980532) % 1;
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      spots.push({ at: plus(plus(pa, plus(pb, pa, -1), u), plus(pc, pa, -1), v), normal });
    }
  });
  return { tag, area, centre: scaled(centre, 1 / area), spots, flat: lengthOf(summed) > 0.9999 * area, corners, triangles, placed: new Map() };
}

/** The candidate nearest `p`; a surface always has one. */
function nearest(spots: readonly Spot[], p: Vector): Spot {
  let best = spots[0] as Spot;
  let least = Infinity;
  for (const spot of spots) {
    const away = apart(spot.at, p);
    if (away < least) [best, least] = [spot, away];
  }
  return best;
}

/** A face's marks: where they stand and the room each has. */
type Placed = { spots: Spot[]; room: number };

/**
 * Marks over a face, about `spacing` apart and never none: rows on a flat rectangle, rings round a
 * cylinder, and elsewhere as evenly as the face's shape lets them.
 */
function spread(surface: Surface, type: string | undefined, spacing: number): Placed {
  const before = surface.placed.get(spacing);
  if (before !== undefined) return before;
  const cylinder = type === "cylinder" ? cylinderOf(surface) : null;
  const regular = surface.flat ? rows(surface, spacing) : cylinder === null ? null : rings(surface, cylinder, spacing);
  const made = regular ?? evenly(surface, spacing);
  surface.placed.set(spacing, made);
  return made;
}

function cylinderOf(surface: Surface): FittedCylinder | null {
  if (surface.cylinder === undefined) surface.cylinder = fitCylinder({ points: surface.corners, triangles: surface.triangles });
  return surface.cylinder;
}

/** Rows on a flat face that fills the rectangle around it, along its longest straight side; else null. */
function rows(surface: Surface, spacing: number): Placed | null {
  const normal = (surface.spots[0] as Spot).normal;
  // The rectangle's direction: the triangle side whose box round the face is the smallest.
  let best: { u: Vector; v: Vector; lo: [number, number]; hi: [number, number]; area: number } | null = null;
  const tried: Vector[] = [];
  for (const { a, b, c } of surface.triangles) {
    if (tried.length > 40) break;
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const u = unit(plus(surface.corners[to] as Vector, surface.corners[from] as Vector, -1));
      if (u === null || tried.some((t) => Math.abs(dot(t, u)) > 0.9999 || Math.abs(dot(t, u)) < 0.0001)) continue;
      tried.push(u);
      const v = cross(normal, u);
      const lo: [number, number] = [Infinity, Infinity];
      const hi: [number, number] = [-Infinity, -Infinity];
      for (const p of surface.corners) {
        const [x, y] = [dot(p, u), dot(p, v)];
        lo[0] = Math.min(lo[0], x);
        lo[1] = Math.min(lo[1], y);
        hi[0] = Math.max(hi[0], x);
        hi[1] = Math.max(hi[1], y);
      }
      const area = (hi[0] - lo[0]) * (hi[1] - lo[1]);
      if (best === null || area < best.area * 0.999) best = { u, v, lo, hi, area };
    }
  }
  if (best === null || surface.area < 0.85 * best.area) return null;
  const { u, v, lo, hi } = best;
  const [across0, across1] = [hi[0] - lo[0], hi[1] - lo[1]];
  const [n0, n1] = [Math.max(1, Math.round(across0 / spacing)), Math.max(1, Math.round(across1 / spacing))];
  const [step0, step1] = [across0 / n0, across1 / n1];
  const level = dot((surface.spots[0] as Spot).at, normal);
  // How far a place on the face can lie from the candidate nearest it.
  const near = 2.5 * Math.sqrt(surface.area / Math.max(surface.spots.length, 1));
  const spots: Spot[] = [];
  for (let i = 0; i < n0; i++) {
    for (let j = 0; j < n1; j++) {
      const at = plus(plus(scaled(u, lo[0] + (i + 0.5) * step0), v, lo[1] + (j + 0.5) * step1), normal, level);
      // In a hole or a notch there is no face to stand on.
      if (apart(nearest(surface.spots, at).at, at) <= near) spots.push({ at, normal });
    }
  }
  if (spots.length === 0) return null;
  const steps = [n0 > 1 ? step0 : Infinity, n1 > 1 ? step1 : Infinity];
  return { spots, room: Math.min(...steps, 1.5 * spacing) };
}

/** Rings of marks round a cylindrical face; null when none of them lies on the face. */
function rings(surface: Surface, cylinder: FittedCylinder, spacing: number): Placed | null {
  const { axis, point, radius } = cylinder;
  const e1 = across(axis);
  const e2 = cross(axis, e1);
  const angles: number[] = [];
  let [low, high] = [Infinity, -Infinity];
  for (const { at } of surface.spots) {
    const d = plus(at, point, -1);
    angles.push(Math.atan2(dot(d, e2), dot(d, e1)));
    low = Math.min(low, dot(d, axis));
    high = Math.max(high, dot(d, axis));
  }
  angles.sort((a, b) => a - b);
  // The face's own part of the turn: all but the widest gap between its points.
  let gap = (angles[0] ?? 0) + 2 * Math.PI - (angles.at(-1) ?? 0);
  let from = angles[0] ?? 0;
  for (let k = 1; k < angles.length; k++) {
    const between = (angles[k] ?? 0) - (angles[k - 1] ?? 0);
    if (between > gap) [gap, from] = [between, angles[k] ?? 0];
  }
  const whole = gap < Math.PI / 6;
  const sweep = whole ? 2 * Math.PI : 2 * Math.PI - gap;
  const round = Math.max(whole ? 4 : 1, Math.min(16, Math.round((sweep * radius) / spacing)));
  const along = Math.max(1, Math.round((high - low) / spacing));
  const outside = dot((surface.spots[0] as Spot).normal, plus((surface.spots[0] as Spot).at, point, -1)) > 0;
  const near = 2.5 * Math.sqrt(surface.area / Math.max(surface.spots.length, 1)) + 0.1 * radius;
  const spots: Spot[] = [];
  for (let j = 0; j < along; j++) {
    const h = low + ((j + 0.5) * (high - low)) / along;
    for (let i = 0; i < round; i++) {
      const angle = from + ((i + 0.5) * sweep) / round;
      const radial = plus(scaled(e1, Math.cos(angle)), e2, Math.sin(angle));
      const at = plus(plus(point, axis, h), radial, radius);
      if (apart(nearest(surface.spots, at).at, at) <= near) spots.push({ at, normal: outside ? radial : scaled(radial, -1) });
    }
  }
  if (spots.length === 0) return null;
  // Inside a bore the marks point at each other: each keeps to its own side of the axis.
  const step = Math.min((sweep * radius) / round, along > 1 ? (high - low) / along : Infinity);
  return { spots, room: outside ? Math.min(Math.max(step, 0.6 * radius), 1.5 * spacing) : Math.min(0.8 * radius, 1.5 * spacing) };
}

/** Marks spread evenly over any face: the farthest point each time, then each moved to the middle of its own part. */
function evenly(surface: Surface, spacing: number): Placed {
  const { spots } = surface;
  const first = nearest(spots, surface.centre);
  const chosen: Spot[] = [first];
  const away = spots.map((s) => apart(s.at, first.at));
  while (chosen.length < MOST) {
    let far = 0;
    for (let k = 1; k < away.length; k++) if ((away[k] ?? 0) > (away[far] ?? 0)) far = k;
    if ((away[far] ?? 0) < 0.8 * spacing) break;
    const next = spots[far] as Spot;
    chosen.push(next);
    spots.forEach((s, k) => {
      away[k] = Math.min(away[k] ?? 0, apart(s.at, next.at));
    });
  }
  if (chosen.length > 1) {
    for (let pass = 0; pass < 6; pass++) {
      const sums = chosen.map(() => ({ at: [0, 0, 0] as Vector, count: 0 }));
      for (const s of spots) {
        let own = 0;
        let least = Infinity;
        chosen.forEach((c, k) => {
          const d = apart(c.at, s.at);
          if (d < least) [own, least] = [k, d];
        });
        const sum = sums[own] as { at: Vector; count: number };
        sum.at = plus(sum.at, s.at);
        sum.count++;
      }
      sums.forEach((sum, k) => {
        if (sum.count > 0) chosen[k] = nearest(spots, scaled(sum.at, 1 / sum.count));
      });
    }
  }
  return { spots: chosen, room: 1.2 * spacing };
}

/** The normal of the faces at a point: of the nearest place on each face there, taken together. */
function normalAt(surfaces: readonly Surface[], p: Vector): Vector | null {
  const near = surfaces.map((s) => nearest(s.spots, p));
  return unit(near.reduce<Vector>((sum, s) => plus(sum, s.normal), [0, 0, 0]));
}

/** A quantity in SI, or null when it is not entered or its unit is of another kind. */
function siOf(q: Quantity | null, kind: string): number | null {
  if (q === null) return null;
  try {
    return toSi(q.value, q.unit, kind);
  } catch {
    return null;
  }
}

type Three = { x: Quantity | null; y: Quantity | null; z: Quantity | null };

/** Three components in SI along `axes`, as a vector in global axes; null while one is missing. */
function vectorOf(three: Three, kind: string, axes: Axes = GLOBAL_AXES): Vector | null {
  const [x, y, z] = [siOf(three.x, kind), siOf(three.y, kind), siOf(three.z, kind)];
  if (x === null || y === null || z === null) return null;
  return plus(plus(scaled(axes[0], x), axes[1], y), axes[2], z);
}

/** The axes an item's components are along, or null while its coordinate system gives none. */
export function itemAxes(spec: Pick<SimulationSpec, "coordinateSystems">, item: Support | Load): Axes | null {
  const id = "coordinateSystem" in item ? item.coordinateSystem : null;
  if (id === null || id === undefined) return GLOBAL_AXES;
  const system = spec.coordinateSystems?.find((s) => s.id === id);
  if (system === undefined) return null;
  const axes = systemAxes(system);
  return typeof axes === "string" ? null : axes;
}

const MISSING = "no value yet";
const quantityWords = (q: Quantity | null): string => (q === null ? MISSING : `${short(q.value)} ${q.unit}`);

/** The size of three components, in the unit of the first that is not 0 ("30 kN"). */
function sizeWords(three: Three, kind: string): string {
  const v = vectorOf(three, kind);
  const as = ([three.x, three.y, three.z].find((c) => c !== null && c.value !== 0) ?? three.x)?.unit;
  return v === null || as === undefined ? MISSING : `${short(fromSi(lengthOf(v), as, kind))} ${as}`;
}

const formulaWords = (f: Formula): string => {
  const text = f.expression.trim();
  if (text === "") return "no formula yet";
  return `${text.length > 24 ? `${text.slice(0, 23)}…` : text} ${f.unit}`;
};

/** What the label says after the item's name: its value as entered, or what a support leaves free. */
export function valueWords(item: Support | Load): string {
  switch (item.type) {
    case "fixed":
    case "frictionless":
    case "symmetry":
    case "insulated":
      return "";
    case "displacement":
      return (["x", "y", "z"] as const)
        .map((axis) => {
          const c = item[axis];
          return `${axis} ${c === null ? "not set" : c === "free" ? "free" : c.value === 0 ? "0" : `${short(c.value)} ${c.unit}`}`;
        })
        .join(", ");
    case "elastic":
      return quantityWords(item.stiffness);
    case "cylindrical": {
      const held = (["radial", "tangential", "axial"] as const).filter((d) => item[d] === "fixed");
      return held.length === 0 ? "nothing held" : `${held.join(", ")} held`;
    }
    case "pressure":
      return quantityWords(item.magnitude);
    case "force":
    case "bearing":
      return sizeWords(item, "force");
    case "line":
      return sizeWords(item, "forcePerLength");
    case "gravity":
    case "acceleration":
      return sizeWords(item, "acceleration");
    case "remote": {
      const [force, moment] = [sizeWords(item.force, "force"), sizeWords(item.moment, "moment")];
      const zero = (three: Three) => [three.x, three.y, three.z].every((q) => q?.value === 0);
      if (force === MISSING && moment === MISSING) return MISSING;
      if (zero(item.force) && !zero(item.moment)) return moment;
      if (zero(item.moment)) return force;
      return `${force}, ${moment}`;
    }
    case "hydrostatic":
      return quantityWords(item.fluidDensity);
    case "pressure_formula":
      return formulaWords(item.formula);
    case "centrifugal":
      return quantityWords(item.angularVelocity);
    case "temperature":
      return quantityWords(item.change);
    case "fixed_temperature":
      return quantityWords(item.temperature);
    case "heat_flux":
      return quantityWords(item.flux);
    case "heat_flow":
      return quantityWords(item.flow);
    case "heat_generation":
      return quantityWords(item.power);
    case "convection":
      return item.coefficient === null || item.ambientTemperature === null
        ? MISSING
        : `${quantityWords(item.coefficient)}, ${quantityWords(item.ambientTemperature)}`;
    case "radiation":
      return item.emissivity === null || item.ambientTemperature === null
        ? MISSING
        : `emissivity ${short(item.emissivity)}, ${quantityWords(item.ambientTemperature)}`;
  }
}

const HEAT: ReadonlySet<Load["type"]> = new Set([
  "temperature",
  "fixed_temperature",
  "heat_flux",
  "heat_flow",
  "convection",
  "radiation",
  "heat_generation",
  "insulated",
]);

/** The support or load as the symbols say it: a support, a mechanical load or a thermal one. */
export function familyOf(item: Support | Load, supports: readonly Support[]): SymbolFamily {
  if (supports.some((s) => s.id === item.id)) return "support";
  return HEAT.has(item.type as Load["type"]) ? "heat" : "load";
}

/** An arrow that acts along `d` where the surface's normal is `normal`: it pushes with its tip on
 * the surface, pulls with its tail there, and slides along it, so it is never inside the body. */
function arrowAt(shape: GlyphShape, spot: Spot, d: Vector, faces: readonly number[], room: number, share = 1): Glyph {
  const leans = dot(d, spot.normal);
  return {
    shape,
    at: spot.at,
    along: d,
    end: leans <= -LEANS ? "tip" : leans >= LEANS ? "tail" : "middle",
    normal: spot.normal,
    share,
    room,
    faces,
  };
}

const markAt = (shape: GlyphShape, spot: Spot, faces: readonly number[], room: number): Glyph => ({
  shape,
  at: spot.at,
  along: spot.normal,
  normal: spot.normal,
  share: 1,
  room,
  faces,
});

/** The model as the symbols read it: its size, its box and its faces and edges. */
class Model {
  readonly lo: Vector;
  readonly hi: Vector;
  readonly size: number;
  constructor(
    private readonly mesh: DisplayMesh,
    private readonly topology: SymbolTopology,
  ) {
    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < mesh.positions.length; v += 3) {
      for (const i of [0, 1, 2] as const) {
        lo[i] = Math.min(lo[i], mesh.positions[v + i] ?? 0);
        hi[i] = Math.max(hi[i], mesh.positions[v + i] ?? 0);
      }
    }
    this.lo = lo;
    this.hi = hi;
    this.size = apart(lo, hi);
  }

  get centre(): Vector {
    return scaled(plus(this.lo, this.hi), 0.5);
  }

  /** Half the box's extent along the unit vector `d`. */
  reach(d: Vector): number {
    return [0, 1, 2].reduce((sum, i) => sum + (Math.abs(d[i as 0 | 1 | 2]) * (this.hi[i as 0 | 1 | 2] - this.lo[i as 0 | 1 | 2])) / 2, 0);
  }

  surfaces(tags: readonly number[]): Surface[] {
    return tags.map((tag) => surfaceOf(this.mesh, tag, this.size)).filter((s): s is Surface => s !== null);
  }

  type(tag: number): string | undefined {
    return this.topology.faces.get(tag)?.type;
  }

  bodyFaces(bodies: readonly number[]): number[] {
    return [...this.topology.faces.values()].filter((f) => f.bodies.some((b) => bodies.includes(b))).map((f) => f.tag);
  }

  edges(tags: readonly number[]) {
    return (this.topology.edges ?? []).filter((e) => tags.includes(e.tag));
  }

  /** The marks over faces, the largest faces first and no more than `most` together: farther apart until they fit. */
  over(tags: readonly number[], most = MOST): { face: number; spot: Spot; room: number }[] {
    const area = (tag: number) => this.topology.faces.get(tag)?.area ?? 0;
    const surfaces = this.surfaces([...tags].sort((a, b) => area(b) - area(a)).slice(0, most));
    let spacing = SPACING * this.size;
    let placed: { surface: Surface; at: Placed }[] = [];
    for (let k = 0; k < 12; k++) {
      placed = surfaces.map((surface) => ({ surface, at: spread(surface, this.type(surface.tag), spacing) }));
      const count = placed.reduce((sum, { at }) => sum + at.spots.length, 0);
      if (count <= most || placed.every(({ at }) => at.spots.length <= 1)) break;
      spacing *= 1.3;
    }
    return placed.flatMap(({ surface, at }) => at.spots.map((spot) => ({ face: surface.tag, spot, room: at.room }))).slice(0, most);
  }

  /** The faces in parts that hang together by the edges they share, the largest first. */
  parts(tags: readonly number[]): Surface[][] {
    const surfaces = this.surfaces(tags);
    const group = new Map(surfaces.map((s) => [s.tag, s.tag]));
    const root = (tag: number): number => {
      let at = tag;
      while (group.get(at) !== at) at = group.get(at) ?? at;
      return at;
    };
    for (const edge of this.topology.edges ?? []) {
      const own = edge.faces.filter((f) => group.has(f));
      for (const other of own.slice(1)) group.set(root(other), root(own[0] as number));
    }
    const parts = new Map<number, Surface[]>();
    for (const s of surfaces) parts.set(root(s.tag), [...(parts.get(root(s.tag)) ?? []), s]);
    const area = (part: Surface[]) => part.reduce((sum, s) => sum + s.area, 0);
    return [...parts.values()].sort((a, b) => area(b) - area(a)).slice(0, MOST_PARTS);
  }

  /**
   * Where a resultant along `d` is drawn on a part: on its line of action, which runs through the
   * part's middle, where that meets the surface the force pushes on, as on the side of a bore or a
   * shaft it bears on. Where the line meets none, as in the opening of a ring or along a bore's
   * axis, it is the middle itself, or for the outside of a shaft the nearest place on it.
   */
  meets(part: readonly Surface[], d: Vector): Spot {
    const area = part.reduce((sum, s) => sum + s.area, 0);
    const centre = part.reduce<Vector>((sum, s) => plus(sum, s.centre, s.area / area), [0, 0, 0]);
    const spots = part.flatMap((s) => s.spots);
    const most = spots.reduce((best, s) => Math.max(best, -dot(s.normal, d)), -Infinity);
    const facing = spots.filter((s) => -dot(s.normal, d) >= most - 0.02);
    const off = (s: Spot) => {
      const from = plus(s.at, centre, -1);
      return apart(plus(from, d, -dot(from, d)), [0, 0, 0]);
    };
    const least = facing.reduce((best, s) => Math.min(best, off(s)), Infinity);
    const near = nearest(
      facing.filter((s) => off(s) <= least + 0.01 * this.size),
      centre,
    );
    if (least <= 0.03 * this.size) return near;
    // The surface turns towards its middle, or lies level with it: nothing of the body is there.
    const open = spots.reduce((sum, s) => sum + dot(s.normal, plus(centre, s.at, -1)), 0) / spots.length;
    return open >= -1e-6 * this.size ? { at: centre, normal: near.normal } : near;
  }

  /** Marks along edges, each with the normal of the faces that meet there. */
  along(tags: readonly number[]): { spot: Spot; faces: number[]; room: number }[] {
    const edges = this.edges(tags);
    const total = edges.reduce((sum, e) => sum + e.length, 0);
    const spacing = Math.max(0.7 * SPACING * this.size, total / MOST);
    return edges.flatMap((edge) => {
      const surfaces = this.surfaces(edge.faces);
      const points: Vector[] = [];
      for (let k = 0; k + 2 < edge.points.length; k += 3) points.push([edge.points[k] ?? 0, edge.points[k + 1] ?? 0, edge.points[k + 2] ?? 0]);
      const steps = points.slice(1).map((p, k) => apart(p, points[k] as Vector));
      const length = steps.reduce((sum, s) => sum + s, 0);
      const count = Math.max(1, Math.round(length / spacing));
      const out: { spot: Spot; faces: number[]; room: number }[] = [];
      for (let i = 0; i < count; i++) {
        let left = ((i + 0.5) * length) / count;
        let k = 0;
        while (k < steps.length - 1 && left > (steps[k] ?? 0)) left -= steps[k++] ?? 0;
        const [a, b] = [points[k] as Vector, points[k + 1] ?? (points[k] as Vector)];
        const at = plus(a, plus(b, a, -1), (steps[k] ?? 0) > 0 ? left / (steps[k] ?? 1) : 0);
        const normal = normalAt(surfaces, at) ?? unit(plus(at, this.centre, -1)) ?? [0, 1, 0];
        out.push({ spot: { at, normal }, faces: [...edge.faces], room: 1.5 * spacing });
      }
      return out;
    });
  }

  /** The edges themselves, as wide lines in the item's colour. */
  edgeLines(tags: readonly number[]): ItemSymbols["lines"] {
    return this.edges(tags).map((edge) => {
      const pairs: number[] = [];
      for (let k = 0; k + 5 < edge.points.length; k += 3) for (let i = 0; i < 6; i++) pairs.push(edge.points[k + i] ?? 0);
      return { points: Float32Array.from(pairs), wide: true, faces: [...edge.faces] };
    });
  }

  /** The normal at a vertex given by its position: of every face that comes near it. */
  corner(p: Vector): { spot: Spot; faces: number[] } {
    const close = 1e-5 * this.size;
    const near = [...this.topology.faces.values()]
      .filter(({ bbox }) => p.every((c, i) => c >= (bbox[i] ?? 0) - close && c <= (bbox[i + 3] ?? 0) + close))
      .map((face) => face.tag)
      .filter((tag) => surfaceOf(this.mesh, tag, this.size)?.corners.some((c) => apart(c, p) <= close) === true);
    return { spot: { at: p, normal: normalAt(this.surfaces(near), p) ?? unit(plus(p, this.centre, -1)) ?? [0, 1, 0] }, faces: near };
  }

  /**
   * Where the mark of a load on the whole body stands, `d` the way it acts: level with the model's
   * middle, at a corner of the box it fills, so clear of it and in view with it. `place` counts the
   * loads on the whole body, which take one corner after the other.
   */
  beside(d: Vector, place: number): Vector {
    // The two global axes nearest square to the direction, turned square to it.
    const [u, v] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vector[])
      .sort((a, b) => Math.abs(dot(a, d)) - Math.abs(dot(b, d)))
      .slice(0, 2)
      .sort((a, b) => b[0] - a[0] || b[1] - a[1])
      .map((axis) => unit(plus(axis, d, -dot(axis, d))) ?? across(d)) as [Vector, Vector];
    const [right, left] = [
      [1, -1],
      [-1, 1],
      [1, 1],
      [-1, -1],
    ][place % 4] as [number, number];
    const out = 1.04 + 0.12 * Math.floor(place / 4);
    return plus(plus(this.centre, u, right * out * this.reach(u)), v, left * out * this.reach(v));
  }
}

/** The point three lengths give, in metres; null while one is missing. */
const pointOf = (p: AxisPoint): Vector | null => vectorOf(p, "length");

type Drawn = Pick<ItemSymbols, "glyphs" | "lines"> & { faces?: readonly number[] };

/** Dots where the item acts, for one whose direction or value is not entered yet. */
const dots = (model: Model, faces: readonly number[]): Drawn => ({
  glyphs: model.parts(faces).map((part) => {
    const spot = model.meets(part, [0, 0, 0]);
    return markAt("dot", spot, part.map((s) => s.tag), 0.1 * model.size);
  }),
  lines: [],
});

const over = (model: Model, faces: readonly number[], shape: GlyphShape, most?: number): Drawn => ({
  glyphs: model.over(faces, most).map(({ face, spot, room }) => markAt(shape, spot, [face], room)),
  lines: [],
});

/** Arrows square to the faces, into the body where `value` is positive, as long as its share of the largest. */
function pushed(model: Model, faces: readonly number[], shape: GlyphShape, value: (at: Vector, normal: Vector) => number): Drawn {
  const placed = model.over(faces).map((p) => ({ ...p, value: value(p.spot.at, p.spot.normal) }));
  const most = placed.reduce((sum, p) => Math.max(sum, Math.abs(p.value)), 0);
  if (!(most > 0)) return dots(model, faces);
  return {
    glyphs: placed
      .filter((p) => Math.abs(p.value) >= NOTHING * most)
      .map((p) =>
        arrowAt(
          shape,
          p.spot,
          scaled(p.spot.normal, p.value > 0 ? -1 : 1),
          [p.face],
          p.room,
          SMALLEST + ((1 - SMALLEST) * Math.abs(p.value)) / most,
        ),
      ),
    lines: [],
  };
}

/** One arrow for each part of the faces a force is on, where it bears on the part. */
function resultant(model: Model, faces: readonly number[], d: Vector): Glyph[] {
  return model.parts(faces).map((part) => arrowAt("force", model.meets(part, d), d, part.map((s) => s.tag), 0.35 * model.size));
}

/** Marks holding the directions given: a cone along each held one, an arrow along one that is moved. */
function holds(spots: readonly { spot: Spot; faces: readonly number[]; room: number }[], along: (spot: Spot) => { d: Vector; moved: number }[]): Glyph[] {
  return spots.flatMap(({ spot, faces, room }) =>
    along(spot).map(({ d, moved }): Glyph => {
      if (moved !== 0) return arrowAt("arrow", spot, scaled(d, Math.sign(moved)), faces, room);
      // Outside the body: the way along the direction that leaves the surface.
      return { ...markAt("hold", spot, faces, room), along: dot(d, spot.normal) < 0 ? scaled(d, -1) : d };
    }),
  );
}

function supportSymbols(model: Model, spec: SimulationSpec, item: Support): Drawn {
  const edges = supportEdges(item);
  const onEdges = model.along(edges);
  const lines = model.edgeLines(edges);
  switch (item.type) {
    case "fixed":
      return {
        glyphs: [...over(model, item.faces, "fixed").glyphs, ...onEdges.map(({ spot, faces, room }) => markAt("fixed", spot, faces, room))],
        lines,
      };
    case "frictionless":
      return over(model, item.faces, "roller");
    case "symmetry":
      return over(model, item.faces, "symmetry");
    case "elastic":
      return over(model, item.faces, "spring");
    case "displacement": {
      const axes = itemAxes(spec, item);
      const held = (["x", "y", "z"] as const).flatMap((axis, k) => {
        const c = item[axis];
        return c === null || c === "free" || axes === null ? [] : [{ d: axes[k as 0 | 1 | 2], moved: c.value }];
      });
      const spots = [...model.over(item.faces, 16).map(({ face, spot, room }) => ({ spot, faces: [face], room })), ...onEdges];
      if (held.length > 0) return { glyphs: holds(spots, () => held), lines };
      const none = dots(model, item.faces);
      return { glyphs: [...none.glyphs, ...onEdges.map(({ spot, faces, room }) => markAt("dot", spot, faces, room))], lines };
    }
    case "cylindrical": {
      const glyphs = item.faces.flatMap((tag) => {
        const surface = model.surfaces([tag])[0];
        const cylinder = surface === undefined ? null : cylinderOf(surface);
        const spots = model.over([tag], 16).map(({ face, spot, room }) => ({ spot, faces: [face], room }));
        return holds(spots, ({ normal }) => {
          const axis = cylinder?.axis ?? null;
          return [
            ...(item.radial === "fixed" ? [{ d: normal, moved: 0 }] : []),
            ...(item.tangential === "fixed" && axis !== null ? [{ d: unit(cross(axis, normal)) ?? across(normal), moved: 0 }] : []),
            ...(item.axial === "fixed" && axis !== null ? [{ d: axis, moved: 0 }] : []),
          ];
        });
      });
      return glyphs.length > 0 ? { glyphs, lines } : dots(model, item.faces);
    }
  }
}

/** The loads on the whole model, whose marks stand beside it, one after the other. */
const WHOLE: ReadonlySet<Load["type"]> = new Set(["gravity", "acceleration", "temperature"]);

function loadSymbols(model: Model, spec: SimulationSpec, item: Load, place: number): Drawn {
  const long = 0.35 * model.size;
  switch (item.type) {
    case "pressure": {
      const p = siOf(item.magnitude, "pressure");
      return p === null || p === 0 ? dots(model, item.faces) : pushed(model, item.faces, "arrow", () => p);
    }
    case "hydrostatic": {
      const [g, s] = [vectorOf(item.gravity, "acceleration"), pointOf(item.freeSurface)];
      if (g === null || s === null) return dots(model, item.faces);
      return pushed(model, item.faces, "arrow", (at) => Math.max(0, dot(g, plus(at, s, -1))));
    }
    case "pressure_formula": {
      try {
        const formula = readFormula(item.formula.expression);
        const { lengthUnit, unit: as } = item.formula;
        const value = (at: Vector) => {
          try {
            const [x, y, z] = at.map((c) => fromSi(c, lengthUnit, "length")) as [number, number, number];
            return toSi(formula.evaluate(x, y, z), as, "pressure");
          } catch {
            return 0;
          }
        };
        return pushed(model, item.faces, "arrow", value);
      } catch {
        // Still being typed: the Messages say what is wrong with it.
        return dots(model, item.faces);
      }
    }
    case "force": {
      const axes = itemAxes(spec, item);
      const f = axes === null ? null : vectorOf(item, "force", axes);
      const d = f === null ? null : unit(f);
      const edges = loadEdges(item);
      const onEdges = model.along(edges);
      const corners = (item.points ?? []).flatMap((p) => {
        const at = pointOf(p);
        return at === null ? [] : [model.corner(at)];
      });
      const lines = model.edgeLines(edges);
      if (d === null) {
        const elsewhere = [...onEdges, ...corners].map(({ spot, faces }) => markAt("dot", spot, faces, 0.1 * model.size));
        return { glyphs: [...dots(model, item.faces).glyphs, ...elsewhere], lines };
      }
      return {
        glyphs: [
          ...resultant(model, item.faces, d),
          ...onEdges.map(({ spot, faces, room }) => arrowAt("arrow", spot, d, faces, room)),
          ...corners.map(({ spot, faces }) => arrowAt("force", spot, d, faces, long)),
        ],
        lines,
      };
    }
    case "line": {
      const axes = itemAxes(spec, item);
      const q = axes === null ? null : vectorOf(item, "forcePerLength", axes);
      const d = q === null ? null : unit(q);
      const spots = model.along(item.edges);
      return {
        glyphs: spots.map(({ spot, faces, room }) => (d === null ? markAt("dot", spot, faces, room) : arrowAt("arrow", spot, d, faces, room))),
        lines: model.edgeLines(item.edges),
      };
    }
    case "bearing": {
      const axes = itemAxes(spec, item);
      const f = axes === null ? null : vectorOf(item, "force", axes);
      const d = f === null ? null : unit(f);
      if (d === null) return dots(model, item.faces);
      // The pressure p0 cos θ on the half the force pushes on, and the force itself.
      const field = pushed(model, item.faces, "arrow", (_, normal) => Math.max(0, -dot(normal, d)));
      return { glyphs: [...resultant(model, item.faces, d), ...field.glyphs.filter((g) => g.shape === "arrow")], lines: [] };
    }
    case "remote": {
      const at = pointOf(item.point);
      if (at === null) return dots(model, item.faces);
      const axes = itemAxes(spec, item);
      const f = axes === null ? null : vectorOf(item.force, "force", axes);
      const m = axes === null ? null : vectorOf(item.moment, "moment", axes);
      const [d, turn] = [f === null ? null : unit(f), m === null ? null : unit(m)];
      const free = { share: 1, faces: item.faces };
      // The turn stands a little way along its axis, on the side away from the model: a point on a
      // face would leave it half in the body.
      const side = turn !== null && dot(turn, plus(at, model.centre, -1)) < 0 ? -1 : 1;
      const glyphs: Glyph[] = [
        ...(d === null ? [] : [{ ...free, shape: "force" as const, at, along: d, end: "tip" as const, room: long }]),
        { ...free, shape: "point", at, along: [0, 1, 0], room: 0.04 * model.size },
        ...(turn === null ? [] : [{ ...free, shape: "turn" as const, at: plus(at, turn, side * 0.07 * model.size), along: turn, room: 0.3 * model.size }]),
      ];
      // A link from the point to each part of the faces it is carried to.
      const links = model.parts(item.faces).flatMap((part) => {
        const ends = part.length === 1 && part[0] !== undefined ? rim(part[0]) : part.map((s) => nearest(s.spots, s.centre).at);
        return ends.flatMap((end) => [...at, ...end]);
      });
      return { glyphs, lines: links.length === 0 ? [] : [{ points: Float32Array.from(links), wide: false, faces: item.faces }] };
    }
    case "gravity":
    case "acceleration": {
      const axes = itemAxes(spec, item);
      const g = axes === null ? null : vectorOf(item, "acceleration", axes);
      const d = g === null ? null : unit(g);
      if (d === null) return { glyphs: [], lines: [] };
      return { glyphs: [{ shape: "body", at: model.beside(d, place), along: d, end: "middle", share: 1, room: long, faces: [] }], lines: [] };
    }
    case "centrifugal": {
      const point = pointOf(item.axisPoint);
      const { x, y, z } = item.axisDirection;
      const axis = x === null || y === null || z === null ? null : unit([x, y, z]);
      if (point === null || axis === null) return { glyphs: [], lines: [] };
      const middle = plus(point, axis, dot(plus(model.centre, point, -1), axis));
      const reach = model.reach(axis) + 0.18 * model.size;
      const [from, to] = [plus(middle, axis, -reach), plus(middle, axis, reach)];
      return {
        glyphs: [{ shape: "turn", at: plus(middle, axis, reach - 0.06 * model.size), along: axis, share: 1, room: 0.3 * model.size, faces: [] }],
        lines: [{ points: Float32Array.from([...from, ...to]), wide: false, faces: [] }],
      };
    }
    case "temperature": {
      const at = model.beside([0, -1, 0], place);
      return { glyphs: [{ shape: "thermometer", at, along: [0, 1, 0], share: 1, room: 0.12 * model.size, faces: [] }], lines: [] };
    }
    case "fixed_temperature":
      return over(model, item.faces, "thermometer", 24);
    case "heat_flux":
    case "heat_flow": {
      const q = item.type === "heat_flux" ? siOf(item.flux, "heatFlux") : siOf(item.flow, "heatFlow");
      return q === null || q === 0 ? dots(model, item.faces) : pushed(model, item.faces, "heat", () => q);
    }
    case "convection":
      return over(model, item.faces, "convection", 32);
    case "radiation":
      return over(model, item.faces, "radiation", 32);
    case "insulated":
      return over(model, item.faces, "insulated");
    case "heat_generation": {
      const faces = model.bodyFaces(item.bodies);
      return { ...over(model, faces, "burst", 24), faces };
    }
  }
}

/** Up to eight places round a face's border, for a remote point's links to reach what it holds. */
function rim(surface: Surface): Vector[] {
  const far = surface.corners.map((p) => ({ p, away: apart(p, surface.centre) }));
  const start = far.reduce((best, c) => (c.away > best.away ? c : best), far[0] as { p: Vector; away: number });
  const chosen = [start.p];
  while (chosen.length < 8) {
    let next: Vector | null = null;
    let most = 0;
    for (const { p } of far) {
      const least = Math.min(...chosen.map((c) => apart(c, p)));
      if (least > most) [next, most] = [p, least];
    }
    if (next === null || most < 0.35 * start.away) break;
    chosen.push(next);
  }
  return chosen;
}

/**
 * The symbols of every support and load the solver gets, supports first, each in the setup's
 * order. An item on nothing yet (no face picked) has no marks and is left out: the tree says it is
 * incomplete. One whose value is still to be entered has dots where it acts.
 */
export function symbolsOf(spec: SimulationSpec, topology: SymbolTopology, mesh: DisplayMesh): ItemSymbols[] {
  const model = new Model(mesh, topology);
  if (!(model.size > 0)) return [];
  const solved = solvedSetup(spec);
  const taken = loadsTaken(spec.analysis, temperaturesByFormula(spec));
  const supports = takesSupports(spec) ? solved.supports : [];
  const loads = solved.loads.filter((l) => taken.includes(l.type));
  const wholes = loads.filter((l) => WHOLE.has(l.type)).map((l) => l.id);
  const drawnItems: { item: Support | Load; drawn: Drawn }[] = [
    ...supports.map((item) => ({ item, drawn: supportSymbols(model, spec, item) })),
    ...loads.map((item) => ({ item, drawn: loadSymbols(model, spec, item, Math.max(0, wholes.indexOf(item.id))) })),
  ];
  return drawnItems
    .filter(({ drawn }) => drawn.glyphs.length > 0 || drawn.lines.length > 0)
    .map(({ item, drawn }) => ({
      id: item.id,
      name: item.name,
      // A total shared between several places: each arrow is a part of it.
      value: `${valueWords(item)}${item.type === "force" && drawn.glyphs.filter((g) => g.shape !== "dot").length > 1 ? " in all" : ""}`,
      family: familyOf(item, supports),
      glyphs: drawn.glyphs,
      lines: drawn.lines,
      faces: drawn.faces ?? ("faces" in item ? item.faces : []),
    }));
}

/** The items the tree's open row is about: a support or load itself, or every one of its group; null for none. */
export function openItems(spec: Pick<SimulationSpec, "supports" | "loads">, selected: string): ReadonlySet<string> | null {
  if (selected === "supports") return spec.supports.length === 0 ? null : new Set(spec.supports.map((s) => s.id));
  if (selected === "loads") return spec.loads.length === 0 ? null : new Set(spec.loads.map((l) => l.id));
  return [...spec.supports, ...spec.loads].some((i) => i.id === selected) ? new Set([selected]) : null;
}

/** An item's colour laid over a face's own, as "#rrggbb": enough to find the face, and to still tell its body. */
export function tinted(face: string, over: string, share: number): string {
  const parts = (hex: string) => [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16));
  const [a, b] = [parts(face), parts(over)];
  return `#${a.map((c, k) => Math.round(c + ((b[k] ?? c) - c) * share).toString(16).padStart(2, "0")).join("")}`;
}
