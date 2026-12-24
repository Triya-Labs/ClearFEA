// SPDX-License-Identifier: AGPL-3.0-or-later
// The report's figures, captured in the browser (M7.2, ADR-011): one per support and load of the
// run's frozen setup, drawn on the geometry with its faces picked out and an arrow for a load
// with a direction, and one per saved view the report options pick, drawn as it was saved (a
// result plot with its legend and min/max markers, or the geometry) or, where the options pick
// none, one per main quantity of the run (M25.9, ADR-348 item 7, ADR-356), and one of the setup's
// classification lines where they are (M22.19, ADR-399, SPEC 12.5). They are drawn by a ModelView on a canvas off screen, the same renderer the user looks at, and stored on the run
// for the report job (M7.3).

import {
  type AutomaticPlot,
  automaticPlots,
  type Axes,
  type ClassificationLine,
  GLOBAL_AXES,
  itemAxes,
  LINE_LOCATIONS,
  type Load,
  loadKinds,
  printsItemFigures,
  type Quantity as SpecQuantity,
  type ReportFigure,
  type ReportOptions,
  type RunView,
  type SavedView,
  type SimulationSpec,
  type Support,
  supportEdges,
  loadEdges,
  supportKinds,
  type Topology,
} from "@clearfea/spec";
import { resultSetOf, shownSet } from "@clearfea/spec";
import { fetchDisplayMesh, fetchTopology } from "../api/geometries";
import { meshPreparation } from "../api/meshes";
import { fetchPreparationDisplay, fetchPreparationTopology } from "../api/preparations";
import { clearFigures, saveFigure } from "../api/figures";
import type { ApiResult } from "../api/request";
import { fetchRunFields, fetchRunMesh, fetchRunNodeField, fetchRunSurface } from "../api/runs";
import {
  boxOf,
  contourOf,
  diagonal,
  localOf,
  cutValuesOf,
  hiddenFacesOf,
  legendOf,
  type LegendContent,
  markersOf,
  planeOf,
  shapeOf,
} from "../layout/Viewer";
import { toSi } from "../units/convert";
import { type DisplayMesh, parseDisplayMesh } from "../viewer/displayMesh";
import { FIGURE_HEIGHT, FIGURE_WIDTH, REPORT_GROUND, paintFigure, pngOf } from "../viewer/figure";
import { pointOf } from "../viewer/classificationLines";
import { type Arrow, ISOMETRIC, ModelView } from "../viewer/ModelView";
import {
  isModalRun,
  modeField,
  modeResults,
  componentLabel,
  isDirected,
  QUANTITIES,
  type ResultField,
  type ResultFields,
  parseResultFields,
  runChoice,
  runOfSet,
} from "../viewer/resultFields";
import { cutMesh, parseVolumeMesh, sectionPositions, type VolumeMesh } from "../viewer/section";
import { bodyLimits, isStoredSafety, nodeSafety, safetySettings, surfaceSafety } from "../viewer/safety";

/** A figure the report needs, before it is drawn. */
export type PlannedFigure =
  | { kind: "support"; item: string; caption: string; support: Support }
  | { kind: "load"; item: string; caption: string; load: Load }
  | { kind: "line"; item: typeof LINE_LOCATIONS; caption: string; lines: LineDrawn[] }
  | { kind: "view"; item: string; caption: string; view: SavedView; automatic?: true };

/** A classification line as the figure of all of them draws it: its name and its ends in metres. */
export type LineDrawn = { name: string; start: Readonly<Vector>; end: Readonly<Vector> };

const quoted = (name: string) => `"${name}"`;

/** A support's or load's caption: its name, with its kind unless the name already starts with it
 * (as the names the setup gives do, "Pressure 1"). */
export function itemCaption(name: string, kind: string): string {
  return name.toLowerCase().startsWith(kind.toLowerCase()) ? name : `${name} (${kind.toLowerCase()})`;
}

/** What a saved view draws, for its caption: the quantity (or mode) of a result view, else the model. */
function viewCaption(view: SavedView, whole: Pick<RunView, "spec" | "result">): string {
  const shows = view.settings.result;
  if (shows === null) return `Model, view ${quoted(view.name)}`;
  // A run of load cases (M21.4): the load case or combination the view shows, after the quantity.
  const set = shownSet(whole.result, resultSetOf(whole.result, shows.resultSet));
  const run = runOfSet(whole, set);
  const entry = set === undefined ? undefined : whole.result?.resultSets?.[set - 1];
  const { quantity, mode, components } = runChoice(run, {
    quantity: shows.quantity,
    deformation: shows.deformation,
    mode: shows.mode ?? 1,
    components: shows.components ?? null,
  });
  const local = localOf(run.spec, components);
  const what = isModalRun(run)
    ? `Shape of mode ${mode}`
    : local === null || typeof local === "string"
      ? QUANTITIES[quantity].label
      : componentLabel(quantity, local.components, local.name);
  const of = entry === undefined ? "" : `, ${entry.kind === "loadCase" ? "load case" : "combination"} ${quoted(entry.name)}`;
  // An automatic plot (M25.9) is no view of the author's, so it names none.
  return view.name === "" ? `${what}${of}` : `${what}${of}, view ${quoted(view.name)}`;
}

/**
 * An automatic plot as a view to draw (M25.9, ADR-356): its quantity (or mode) on the exaggerated
 * deformed shape (a thermal run's is undeformed, as in the viewer), with the min and max markers,
 * the legend's own bands, every body shown, and no camera of its own: it is framed from the
 * isometric direction when drawn. Never stored: it has no name and its id is the plot's.
 */
export function automaticView(plot: AutomaticPlot): SavedView {
  return {
    id: plot.id,
    name: "",
    updatedAt: "",
    settings: {
      camera: { position: [1, 1, 1], target: [0, 0, 0] },
      hiddenBodies: [],
      result: {
        quantity: plot.quantity,
        deformation: "auto",
        extremes: true,
        cut: null,
        ...(plot.mode === undefined ? {} : { mode: plot.mode }),
      },
    },
  };
}

/** The setup's classification lines that have both ends, as their figure draws them. */
export function linesDrawn(lines: readonly ClassificationLine[]): LineDrawn[] {
  return lines.flatMap((line) => {
    const start = pointOf(line.start);
    const end = pointOf(line.end);
    return start === null || end === null ? [] : [{ name: line.name, start, end }];
  });
}

/**
 * The figures a report of the run needs, in the order it prints them: with Loads and supports on,
 * or the model in brief, each support then each load of the run's setup; with Result plots on,
 * each view the options pick, in the order picked (a view deleted since is left out), or, where
 * they pick none, the run's automatic plots (M25.9); with the linearisation tables on, the
 * setup's classification lines `lines` on the model (M22.19), but for a modal run, which has no
 * stress to linearise.
 */
export function planFigures(
  run: Pick<RunView, "spec" | "result">,
  options: Pick<ReportOptions, "sections" | "views">,
  views: readonly SavedView[],
  lines: readonly ClassificationLine[] = [],
): PlannedFigure[] {
  const planned: PlannedFigure[] = [];
  if (printsItemFigures(options.sections)) {
    for (const support of run.spec.supports) {
      planned.push({ kind: "support", item: support.id, caption: itemCaption(support.name, supportKinds[support.type]), support });
    }
    for (const load of run.spec.loads) {
      planned.push({ kind: "load", item: load.id, caption: itemCaption(load.name, loadKinds[load.type]), load });
    }
  }
  if (options.sections.includes("results")) {
    const byId = new Map(views.map((v) => [v.id, v]));
    for (const id of options.views) {
      const view = byId.get(id);
      if (view !== undefined) planned.push({ kind: "view", item: id, caption: viewCaption(view, run), view });
    }
    // No view picked: the run's main quantities are drawn without one (M25.9, ADR-356).
    if (options.views.length === 0) {
      for (const plot of automaticPlots(run)) {
        const view = automaticView(plot);
        planned.push({ kind: "view", item: plot.id, caption: viewCaption(view, run), view, automatic: true });
      }
    }
  }
  const drawn = options.sections.includes("linearisation") && run.spec.analysis !== "modal" ? linesDrawn(lines) : [];
  if (drawn.length > 0) {
    const caption = drawn.length === 1 ? "The classification line on the model" : "The classification lines on the model";
    planned.push({ kind: "line", item: LINE_LOCATIONS, caption, lines: drawn });
  }
  return planned;
}

type Vector = [number, number, number];

const length = (v: readonly number[]) => Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
const scaled = (v: readonly number[], s: number): Vector => [(v[0] ?? 0) * s, (v[1] ?? 0) * s, (v[2] ?? 0) * s];
const plus = (a: readonly number[], b: readonly number[]): Vector => [
  (a[0] ?? 0) + (b[0] ?? 0),
  (a[1] ?? 0) + (b[1] ?? 0),
  (a[2] ?? 0) + (b[2] ?? 0),
];
const unit = (v: readonly number[]): Vector => scaled(v, 1 / (length(v) || 1));

/**
 * Three quantities of one kind in SI along `axes`, as a vector in global axes, missing ones as 0;
 * null when one has a unit of another kind, or when the item's coordinate system gives no axes.
 */
function vectorOf(components: readonly (SpecQuantity | null)[], kind: string, axes: Axes | null = GLOBAL_AXES): Vector | null {
  if (axes === null) return null;
  try {
    const [x, y, z] = components.map((q) => (q === null ? 0 : toSi(q.value, q.unit, kind)));
    return plus(plus(scaled(axes[0], x ?? 0), scaled(axes[1], y ?? 0)), scaled(axes[2], z ?? 0));
  } catch {
    return null;
  }
}

/** Each face's area times its outward unit normal, summed over its triangles in the display mesh. */
export function faceNormals(mesh: DisplayMesh): Map<number, Vector> {
  const normals = new Map<number, Vector>();
  const p = mesh.positions;
  const at = (v: number): Vector => [p[v * 3] ?? 0, p[v * 3 + 1] ?? 0, p[v * 3 + 2] ?? 0];
  for (const face of mesh.faces) {
    let sum: Vector = [0, 0, 0];
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      const a = at(mesh.indices[t * 3] ?? 0);
      const b = at(mesh.indices[t * 3 + 1] ?? 0);
      const c = at(mesh.indices[t * 3 + 2] ?? 0);
      const u = plus(b, scaled(a, -1));
      const w = plus(c, scaled(a, -1));
      // Half the cross product is the triangle's area along its normal (counter-clockwise outward).
      sum = plus(sum, scaled([u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], 0.5));
    }
    normals.set(face.tag, sum);
  }
  return normals;
}

/** How far from the faces' normal the camera looks at them: square on would hide the model's
 * depth and an arrow into the face. */
const FACING_TILT = (50 * Math.PI) / 180;

const dot = (a: readonly number[], b: readonly number[]) => (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);

/**
 * Where the camera looks from to show faces: from their side, FACING_TILT off their mean normal
 * towards the usual isometric direction, so the model keeps its depth and an arrow pushing on the
 * faces shows. Faces whose normals cancel (a bore, faces on opposite sides) are shown from the
 * isometric direction.
 */
export function facingDirection(faces: readonly number[], normals: ReadonlyMap<number, Vector>): Vector {
  let sum: Vector = [0, 0, 0];
  let area = 0;
  for (const tag of faces) {
    const n = normals.get(tag) ?? [0, 0, 0];
    sum = plus(sum, n);
    area += length(n);
  }
  if (area === 0 || length(sum) < 0.3 * area) return unit(ISOMETRIC);
  return tiltedFrom(unit(sum));
}

/** FACING_TILT off the unit vector `normal`, towards the isometric direction. */
function tiltedFrom(normal: Vector): Vector {
  const iso = unit(ISOMETRIC);
  // The isometric direction's part square to the normal; any square direction when they line up.
  let across = plus(iso, scaled(normal, -dot(iso, normal)));
  if (length(across) < 1e-6) across = Math.abs(normal[1]) < 0.9 ? [-normal[2], 0, normal[0]] : [1, 0, 0];
  return plus(scaled(normal, Math.cos(FACING_TILT)), scaled(unit(across), Math.sin(FACING_TILT)));
}

/** How much of the picture an automatic plot's model fills, at most, across or down (M25.9
 * follow-up): its box framed, not its bounding sphere, so a long part is drawn large. */
const AUTOMATIC_FILL = 0.84;
/** How far right of the picture's middle an automatic plot draws the model, of its width: the
 * legend stands at the left. */
const AUTOMATIC_ASIDE = 0.12;

/** How much of the picture a support's or load's model fills: less than a plot, so the arrows of
 * a load that stand off its faces stay in the picture. */
const ITEM_FILL = 0.72;

/**
 * Where the camera looks from to show classification lines, and the box round them it frames
 * (M22.19): from the side they end on, the walls' outer surfaces, or the isometric direction where
 * they end on opposite sides; and as much of the model round them as says where they are, a third
 * of its size (`size`) each way at the least.
 */
export function linesView(lines: readonly LineDrawn[], size: number): { from: Vector; box: { min: Vector; max: Vector } } {
  let sum: Vector = [0, 0, 0];
  const min: Vector = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: Vector = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const { start, end } of lines) {
    sum = plus(sum, unit(plus(end, scaled(start, -1))));
    for (const p of [start, end]) {
      for (const c of [0, 1, 2] as const) {
        min[c] = Math.min(min[c], p[c]);
        max[c] = Math.max(max[c], p[c]);
      }
    }
  }
  for (const c of [0, 1, 2] as const) {
    const short = Math.max(0, size / 3 - (max[c] - min[c])) / 2;
    min[c] -= short;
    max[c] += short;
  }
  const from = length(sum) < 0.3 * lines.length ? unit(ISOMETRIC) : tiltedFrom(unit(sum));
  return { from, box: { min, max } };
}

/** The faces a support or load is drawn on: its own, or those of its bodies (heat generation).
 * Loads on every body (gravity, centrifugal, a temperature change) pick out no faces. */
export function itemFaces(item: Support | Load, topology: Pick<Topology, "bodies">): number[] {
  if ("faces" in item) return item.faces;
  if (item.type === "heat_generation") return topology.bodies.filter((b) => item.bodies.includes(b.tag)).flatMap((b) => b.faces);
  return [];
}

/** At most this many faces of a pressure carry an arrow, so a figure stays readable. */
const MAX_FACE_ARROWS = 12;

/**
 * Arrows showing which way a load acts: a force, bearing load or remote force pointing at where it
 * acts, a line load at the middle of its longest edge (M21.3), gravity through the middle of the
 * model, the axis of a centrifugal load, and a pressure, hydrostatic pressure or heat flux pushing
 * into (or, negative, out of) each flat face it is on. Other loads, a pressure by formula among
 * them since its sign may change over the faces, and supports have none. A load given in a
 * coordinate system of the setup points along that system's axes, as the deck applies it
 * (M22.26); points are in global coordinates either way. `size` is the model's size, which sets
 * the arrows' length, and `systems` the setup's coordinate systems.
 */
export function loadArrows(
  load: Load,
  topology: Pick<Topology, "faces" | "bbox"> & { edges?: Topology["edges"] },
  normals: ReadonlyMap<number, Vector>,
  size: number,
  systems: SimulationSpec["coordinateSystems"],
): Arrow[] {
  const long = 0.3 * size;
  const axes = itemAxes({ coordinateSystems: systems }, load);
  const faces = new Map(topology.faces.map((f) => [f.tag, f]));
  const [x0, y0, z0, x1, y1, z1] = topology.bbox;
  const middle: Vector = [((x0 ?? 0) + (x1 ?? 0)) / 2, ((y0 ?? 0) + (y1 ?? 0)) / 2, ((z0 ?? 0) + (z1 ?? 0)) / 2];
  /** An arrow along `direction` whose tip is at `tip`. */
  const pointingAt = (tip: Vector, direction: Vector): Arrow => ({
    origin: plus(tip, scaled(unit(direction), -long)),
    direction: unit(direction),
    length: long,
  });
  const centroidOf = (tags: readonly number[]): Vector | null => {
    let sum: Vector = [0, 0, 0];
    let area = 0;
    for (const tag of tags) {
      const face = faces.get(tag);
      if (face === undefined) continue;
      sum = plus(sum, scaled(face.centroid, face.area));
      area += face.area;
    }
    return area > 0 ? scaled(sum, 1 / area) : null;
  };
  /** Into each flat face (out of it when `inward` is false). */
  const intoFaces = (tags: readonly number[], inward: boolean): Arrow[] =>
    tags
      .filter((tag) => faces.get(tag)?.type === "plane" && length(normals.get(tag) ?? []) > 0)
      .slice(0, MAX_FACE_ARROWS)
      .map((tag) => {
        const outward = unit(normals.get(tag) ?? [0, 0, 1]);
        const centroid = faces.get(tag)?.centroid ?? [0, 0, 0];
        return inward
          ? pointingAt([centroid[0] ?? 0, centroid[1] ?? 0, centroid[2] ?? 0], scaled(outward, -1))
          : { origin: [centroid[0] ?? 0, centroid[1] ?? 0, centroid[2] ?? 0], direction: outward, length: long };
      });
  /** The middle of the longest of the edges, where an arrow on edges points (M21.3, M21.9). */
  const edgeMiddle = (tags: readonly number[]): Vector | null => {
    const edges = (topology.edges ?? []).filter((e) => tags.includes(e.tag));
    const longest = edges.reduce<(typeof edges)[number] | null>((a, e) => (a === null || e.length > a.length ? e : a), null);
    if (longest === null) return null;
    const k = 3 * Math.floor(longest.points.length / 6);
    return [longest.points[k] ?? 0, longest.points[k + 1] ?? 0, longest.points[k + 2] ?? 0];
  };
  switch (load.type) {
    case "force":
    case "bearing": {
      const force = vectorOf([load.x, load.y, load.z], "force", axes);
      // A force on edges points at the middle of the longest, on vertices at the first (M21.9).
      const first = load.type === "force" ? load.points?.[0] : undefined;
      const at =
        load.type === "force" && first !== undefined
          ? vectorOf([first.x, first.y, first.z], "length")
          : load.type === "force" && load.edges !== undefined
            ? edgeMiddle(load.edges)
            : centroidOf(load.faces);
      return force === null || at === null || length(force) === 0 ? [] : [pointingAt(at, force)];
    }
    case "line": {
      const q = vectorOf([load.x, load.y, load.z], "forcePerLength", axes);
      const edges = (topology.edges ?? []).filter((e) => load.edges.includes(e.tag));
      const longest = edges.reduce<(typeof edges)[number] | null>((a, e) => (a === null || e.length > a.length ? e : a), null);
      if (q === null || longest === null || length(q) === 0) return [];
      const k = 3 * Math.floor(longest.points.length / 6);
      return [pointingAt([longest.points[k] ?? 0, longest.points[k + 1] ?? 0, longest.points[k + 2] ?? 0], q)];
    }
    case "remote": {
      const force = vectorOf([load.force.x, load.force.y, load.force.z], "force", axes);
      const point = vectorOf([load.point.x, load.point.y, load.point.z], "length");
      return force === null || point === null || length(force) === 0 ? [] : [pointingAt(point, force)];
    }
    case "gravity":
    case "acceleration": {
      // An acceleration's arrow is the frame's acceleration, as entered (M21.9).
      const g = vectorOf([load.x, load.y, load.z], "acceleration", axes);
      return g === null || length(g) === 0 ? [] : [pointingAt(plus(middle, scaled(unit(g), long / 2)), g)];
    }
    case "centrifugal": {
      const point = vectorOf([load.axisPoint.x, load.axisPoint.y, load.axisPoint.z], "length");
      const { x, y, z } = load.axisDirection;
      const axis: Vector = [x ?? 0, y ?? 0, z ?? 0];
      if (point === null || length(axis) === 0) return [];
      return [{ origin: plus(point, scaled(unit(axis), -0.6 * size)), direction: unit(axis), length: 1.2 * size }];
    }
    case "pressure":
      return load.magnitude === null || load.magnitude.value === 0 ? [] : intoFaces(load.faces, load.magnitude.value > 0);
    case "heat_flux":
      return load.flux === null || load.flux.value === 0 ? [] : intoFaces(load.faces, load.flux.value > 0);
    case "heat_flow":
      return load.flow === null || load.flow.value === 0 ? [] : intoFaces(load.faces, load.flow.value > 0);
    case "hydrostatic":
      return intoFaces(load.faces, true);
    default:
      return [];
  }
}

/** What capturing achieved: the figures stored, and why any could not be drawn. */
export type CaptureOutcome =
  | { kind: "ok"; figures: ReportFigure[]; problems: string[] }
  | { kind: "signedOut"; problem: string }
  | { kind: "error"; problem: string };

/** Data fetched once per capture and shared by its figures. */
type Loaded<T> = Promise<T | string>;

function once<T>(load: () => Loaded<T>): () => Loaded<T> {
  let promise: Loaded<T> | null = null;
  return () => {
    promise ??= load();
    return promise;
  };
}

class SignedOut extends Error {}

/** The value of an API reply, or the problem it reports; a signed-out reply stops the capture. */
function replyValue<T, U>(reply: ApiResult<T>, parse: (value: T) => U): U | string {
  if (reply.kind === "signedOut") throw new SignedOut(reply.problem);
  if (reply.kind === "error") return reply.problem;
  try {
    return parse(reply.value);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Draws the planned figures of a succeeded run and stores them, replacing any stored before.
 * `units` are the display units of the legend's quantities. A figure that cannot be drawn (a view
 * of a quantity the run does not have) is left out and its problem returned; the others are kept.
 */
export async function captureFigures(args: {
  run: RunView;
  geometryId: string;
  planned: readonly PlannedFigure[];
  units: Readonly<Record<string, string>>;
  onProgress?: (done: number, total: number) => void;
}): Promise<CaptureOutcome> {
  const { run, geometryId, planned, units, onProgress } = args;
  const cleared = await clearFigures(run.id);
  if (cleared.kind !== "ok") return cleared;

  const geometry = once(async () => {
    // The run's faces carry the tags of the preparation its mesh was made from (M20.10b).
    const made = await meshPreparation(run.meshId);
    if (made.kind !== "ok") return made.problem;
    const preparationId = made.value;
    const [display, topology] = await Promise.all(
      preparationId === null
        ? [fetchDisplayMesh(geometryId), fetchTopology(geometryId)]
        : [fetchPreparationDisplay(geometryId, preparationId), fetchPreparationTopology(geometryId, preparationId)],
    );
    const mesh = replyValue(display, parseDisplayMesh);
    const topo = replyValue(topology, (t) => t);
    if (typeof mesh === "string") return mesh;
    if (typeof topo === "string") return topo;
    return { mesh, topology: topo, normals: faceNormals(mesh) };
  });
  // Each result set's files of a run of load cases (M21.4), fetched once each.
  const surfaceOnce = once(async () => replyValue(await fetchRunSurface(run.id), parseDisplayMesh));
  const resultSets = new Map<number, () => Loaded<{ mesh: DisplayMesh; values: ResultFields }>>();
  const results = (set: number) => {
    let load = resultSets.get(set);
    if (load === undefined) {
      load = once(async () => {
        const [mesh, fields] = await Promise.all([surfaceOnce(), fetchRunFields(run.id, set)]);
        const values = replyValue(fields, parseResultFields);
        if (typeof mesh === "string") return mesh;
        if (typeof values === "string") return values;
        return { mesh, values };
      });
      resultSets.set(set, load);
    }
    return load();
  };
  const volume = once(async () => replyValue(await fetchRunMesh(run.id), parseVolumeMesh));
  const nodeFields = new Map<string, () => Loaded<ResultField>>();
  const nodeField = (name: string, set: number) => {
    let load = nodeFields.get(`${set}:${name}`);
    if (load === undefined) {
      load = once(async () => {
        const parsed = replyValue(await fetchRunNodeField(run.id, name, set), parseResultFields);
        if (typeof parsed === "string") return parsed;
        return parsed.fields.get(name) ?? `The run's values at every node have no ${name}. Run the simulation again.`;
      });
      nodeFields.set(`${set}:${name}`, load);
    }
    return load();
  };

  // Off screen at the figure's size: a hidden element has no size to draw at.
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    width: `${FIGURE_WIDTH}px`,
    height: `${FIGURE_HEIGHT}px`,
  });
  document.body.appendChild(host);
  let view: ModelView;
  try {
    view = new ModelView(host, { onHover: () => {}, onPick: () => {} }, { pixelRatio: 1, background: "transparent" });
  } catch {
    host.remove();
    return {
      kind: "error",
      problem: "This browser could not start WebGL, which drawing the figures needs. Turn on hardware acceleration in the browser settings, or try another browser.",
    };
  }

  const figures: ReportFigure[] = [];
  const problems: string[] = [];
  try {
    for (const [position, figure] of planned.entries()) {
      onProgress?.(position, planned.length);
      const drawn =
        figure.kind === "view"
          ? await drawView(view, figure.view, { run, units, geometry, results, volume, nodeField }, figure.automatic === true)
          : figure.kind === "line"
            ? await drawLines(view, figure.lines, geometry)
            : await drawItem(view, figure, run.spec.coordinateSystems, geometry);
      if (typeof drawn === "string") {
        problems.push(`${figure.caption}: ${drawn}`);
        continue;
      }
      const image = await pngOf(paintFigure(view.snapshot(), drawn.legend, REPORT_GROUND));
      const saved = await saveFigure(run.id, figure.kind, figure.item, figure.caption, position, image);
      if (saved.kind === "signedOut") return saved;
      if (saved.kind === "error") problems.push(`${figure.caption}: ${saved.problem}`);
      else figures.push(saved.value);
    }
    onProgress?.(planned.length, planned.length);
    return { kind: "ok", figures, problems };
  } catch (error) {
    if (error instanceof SignedOut) return { kind: "signedOut", problem: error.message };
    throw error;
  } finally {
    view.dispose();
    host.remove();
  }
}

type Geometry = { mesh: DisplayMesh; topology: Topology; normals: Map<number, Vector> };

/** The model's size: the diagonal of the geometry's box. */
function sizeOf(topology: Pick<Topology, "bbox">): number {
  const [x0, y0, z0, x1, y1, z1] = topology.bbox;
  return Math.hypot((x1 ?? 0) - (x0 ?? 0), (y1 ?? 0) - (y0 ?? 0), (z1 ?? 0) - (z0 ?? 0));
}

/** Draws a support or load on the geometry: its faces picked out, seen from their side, with its arrows. */
async function drawItem(
  view: ModelView,
  figure: Extract<PlannedFigure, { kind: "support" | "load" }>,
  systems: SimulationSpec["coordinateSystems"],
  geometry: () => Loaded<Geometry>,
): Promise<{ legend: null } | string> {
  const item = figure.kind === "support" ? figure.support : figure.load;
  const load = figure.kind === "load" ? figure.load : null;
  const model = await geometry();
  if (typeof model === "string") return model;
  const faces = itemFaces(item, model.topology);
  view.setHiddenFaces(new Set());
  view.setSelection(new Set(faces));
  view.setMesh(model.mesh, "outlines", false);
  // A support's edges (ADR-105) and a line load's (M21.3) are drawn wide in the selection colour;
  // setMesh clears them again.
  const edges = new Set(figure.kind === "support" ? supportEdges(figure.support) : loadEdges(figure.load));
  if (edges.size > 0) {
    view.setEdges((model.topology.edges ?? []).filter((e) => edges.has(e.tag)));
    view.setEdgeSelection(edges);
  }
  view.frameFigure(facingDirection(faces, model.normals), ITEM_FILL);
  view.setArrows(load === null ? [] : loadArrows(load, model.topology, model.normals, sizeOf(model.topology), systems));
  return { legend: null };
}

/** Draws the classification lines on the undeformed geometry, each under its name where it ends. */
async function drawLines(view: ModelView, lines: readonly LineDrawn[], geometry: () => Loaded<Geometry>): Promise<{ legend: null } | string> {
  const model = await geometry();
  if (typeof model === "string") return model;
  view.setHiddenFaces(new Set());
  view.setSelection(new Set());
  view.setMesh(model.mesh, "outlines", false);
  view.setClassificationLines(Float32Array.from(lines.flatMap(({ start, end }) => [...start, ...end])), null);
  view.setMarkers(lines.map(({ name, end }) => ({ vertex: -1, kind: "line", text: name, position: end })));
  const { from, box } = linesView(lines, sizeOf(model.topology));
  view.frameFigure(from, ITEM_FILL, 0, box);
  return { legend: null };
}

/** Draws a saved view: on the run's results as it was saved, or the geometry for a view saved without results. */
async function drawView(
  view: ModelView,
  saved: SavedView,
  data: {
    run: RunView;
    units: Readonly<Record<string, string>>;
    geometry: () => Loaded<Geometry>;
    results: (set: number) => Loaded<{ mesh: DisplayMesh; values: ResultFields }>;
    volume: () => Loaded<VolumeMesh>;
    nodeField: (name: string, set: number) => Loaded<ResultField>;
  },
  /** An automatic plot (M25.9): framed from the isometric direction, not from a saved camera. */
  automatic = false,
): Promise<{ legend: LegendContent | null } | string> {
  const { camera, hiddenBodies, result: shows } = saved.settings;
  const model = await data.geometry();
  if (typeof model === "string") return model;
  const bodies = new Set(model.topology.bodies.map((b) => b.tag));
  const hide = new Set(hiddenBodies.filter((tag) => bodies.has(tag)));
  // As in the viewer, a view hiding every body shows them all.
  const hidden = hide.size < bodies.size ? hide : new Set<number>();
  const hiddenFaces = hiddenFacesOf(new Map(model.topology.faces.map((f) => [f.tag, f])), hidden);
  view.setSelection(new Set());
  view.setHiddenFaces(hiddenFaces);

  if (shows === null) {
    view.setMesh(model.mesh, "outlines", false);
    view.setCamera(camera);
    return { legend: null };
  }

  // The load case or combination the view was saved on (M21.4), the first when the run has no such set.
  const set = shownSet(data.run.result, resultSetOf(data.run.result, shows.resultSet)) ?? 1;
  const run = runOfSet(data.run, set);
  const { units } = data;
  const solved = await data.results(set);
  if (typeof solved === "string") return solved;
  const modal = isModalRun(run);
  const choice = runChoice(run, {
    quantity: shows.quantity,
    deformation: shows.deformation,
    mode: shows.mode ?? 1,
    components: shows.components ?? null,
  });
  // A view kept with local components (M16.2) draws them; the run's fields stay global.
  const local = localOf(run.spec, choice.components);
  if (typeof local === "string" && isDirected(choice.quantity)) return local;
  const frame = typeof local === "string" ? null : local;
  // A view kept with the safety factor tool's settings (M21.11) draws the tool's field, as the
  // viewer does: each surface vertex's and node's limit the weakest of its bodies'.
  const asked = choice.quantity === "safetyFactor" && !modal ? safetySettings(shows.safety) : null;
  const safety = asked === null || isStoredSafety(asked) ? null : asked;
  const limits = safety === null ? null : bodyLimits(run.spec, safety);
  if (typeof limits === "string") return limits;
  const faceBodies = new Map(model.topology.faces.map((f) => [f.tag, f.bodies]));
  const drawn = modal
    ? modeResults(solved.values, choice.mode)
    : safety === null || limits === null
      ? solved.values
      : surfaceSafety(solved.values, solved.mesh.faces, (tag) => faceBodies.get(tag) ?? [], limits, safety);
  if (typeof drawn === "string") return drawn;
  const shape = shapeOf(solved.mesh, drawn, choice.deformation, modal);
  if (typeof shape === "string") return shape;

  let cut = null;
  if (shows.cut !== null) {
    const mesh = await data.volume();
    if (typeof mesh === "string") return mesh;
    let field: ResultField | string;
    if (safety !== null && limits !== null) {
      const vonMises = await data.nodeField("vonMises", set);
      if (typeof vonMises === "string") return vonMises;
      const principal = await data.nodeField("principalStress", set);
      if (typeof principal === "string") return principal;
      field = nodeSafety(mesh, new Map([["vonMises", vonMises], ["principalStress", principal]]), limits, safety);
    } else {
      field = await data.nodeField(modal ? modeField(choice.mode) : QUANTITIES[choice.quantity].field, set);
    }
    if (typeof field === "string") return field;
    const plane = planeOf(shows.cut, boxOf(mesh));
    cut = { mesh, plane, section: cutMesh(mesh, plane, hidden), field };
  }
  const cutValues = cutValuesOf(
    solved.mesh,
    hiddenFaces,
    cut === null
      ? null
      : {
          section: cut.section,
          plane: cut.plane,
          field: cut.field,
          quantity: choice.quantity,
          local:
            frame === null ? null : { frame: frame.frame, positions: cut.mesh.positions, size: diagonal(solved.mesh.positions) },
        },
  );
  const contour = contourOf(
    shape,
    drawn,
    { quantity: choice.quantity, units, legend: shows.legend, local: frame, result: run.result, safety },
    cutValues,
  );
  if (typeof contour === "string") return contour;
  view.setBandColours(contour.colours);

  view.setMesh(shape.mesh, "outlines", true, contour.coordinates, solved.mesh.positions);
  if (cut !== null && contour.cut !== null) {
    let displacement: ResultField | null = null;
    if (contour.scale !== null) {
      const field = await data.nodeField(modal ? modeField(choice.mode) : "displacement", set);
      if (typeof field === "string") return field;
      displacement = field;
    }
    view.setCut({
      plane: cut.plane,
      positions: sectionPositions(cut.section, cut.mesh.positions, displacement?.values ?? null, contour.scale ?? 0),
      indices: cut.section.triangles,
      coordinates: contour.cut.coordinates,
    });
  }
  view.setMarkers(markersOf(contour, [], shows.extremes));
  if (automatic) view.frameFigure(ISOMETRIC, AUTOMATIC_FILL, AUTOMATIC_ASIDE);
  else view.setCamera(camera);
  return { legend: legendOf(contour) };
}
