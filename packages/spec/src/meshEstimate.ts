// SPDX-License-Identifier: AGPL-3.0-or-later
// The element and node range of a mesh before it is generated (SPEC 4.6, ADR-210 reading 11;
// M20.11, ADR-242), from the mesh settings and the preparation's bodies by the estimator file's
// mesh-size model, and what the engine's mesh job is estimated to need to make it (M23.3b,
// ADR-381). Moved here from the web app's useEstimate.ts by M23.3b, unchanged, so that the API
// refuses a mesh at its estimate (ADR-321 reading 9) by the same range the estimate card shows.
// Pure.

import {
  type CountRange,
  estimateMeshSize,
  estimatorTable,
  type MeshSizeEstimate,
  type SizeCapture,
  type SizedBody,
  type SizedFace,
  sizeTerms,
} from "./estimator";
import type { EstimatorTable, PowerLaw } from "./generated/estimator";
import type { Topology } from "./generated/geometry";
import type { ElementOrder, MeshSettings } from "./generated/simulation";
import { DEFAULT_CELLS_ACROSS, finenessMaximum } from "./meshSizing";
import { unitsTable } from "./units";

/**
 * How fast an element's size grows away from a local size or region, per unit of distance: the
 * preset's growth between neighbours less one (the engine's), or, without the sizing set, the
 * 0.2 the mesher had (ADR-045).
 */
export function growthSlope(mesh: Pick<MeshSettings, "sizing">): number {
  const sizing = mesh.sizing;
  if (sizing === undefined) return 0.2;
  const growth = sizing.preset === "custom" && sizing.growth != null ? sizing.growth : sizing.preset === "nonlinear" ? 1.2 : 1.5;
  return Math.max(growth - 1, 0.05);
}

/**
 * The extra cells, as a volume over a size cubed, of a zone where the size grows from `local` at
 * the entity to `size` away from it: the integral over distance d of `spread(d)` (the area of the
 * zone's surface at d) times (1 / s(d)^3 - 1 / size^3), with s(d) = local + slope d, by the
 * midpoint rule. It mirrors the mesh job's own check of a local size's zone
 * (worker/clearfea_worker/meshing/mesher.py, ADR-045), without the cells the global size already
 * gives.
 */
export function gradedZone(size: number, local: number, slope: number, spread: (d: number) => number): number {
  if (!(local > 0) || local >= size) return 0;
  const steps = 200;
  const reach = (size - local) / slope;
  let total = 0;
  for (let k = 0; k < steps; k += 1) {
    const d = ((k + 0.5) / steps) * reach;
    const s = local + slope * d;
    total += spread(d) * (1 / s ** 3 - 1 / size ** 3) * (reach / steps);
  }
  return total;
}

/** A length entered as a quantity, in metres; null when not entered or in no length unit of the table. */
function metres(quantity: { value: number; unit: string } | null | undefined): number | null {
  if (quantity == null || !Number.isFinite(quantity.value)) return null;
  const unit = unitsTable.kinds.length?.units[quantity.unit];
  return unit === undefined ? null : quantity.value * unit.factor + (unit.offset ?? 0);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Each body's volume, the summed area of its faces and whether the settings sweep it. */
export function sizedBodies(mesh: MeshSettings, topology: Pick<Topology, "bodies" | "faces">): SizedBody[] {
  const order = mesh.order ?? 2;
  const asked = new Map<number, string>();
  for (const body of topology.bodies) asked.set(body.tag, mesh.method === "automatic" ? "automatic" : "tetrahedra");
  // A body with an end face picked (M20.8a's source or target).
  const picked = new Set<number>();
  for (const choice of mesh.bodyMethods ?? []) {
    for (const tag of choice.tags) {
      if (!asked.has(tag)) continue;
      asked.set(tag, choice.method);
      if (choice.source != null || choice.target != null) picked.add(tag);
    }
  }
  // A body that shares a face with another (share topology, M20.6b) is meshed with tetrahedra
  // whatever its method (worker/clearfea_worker/prep/sweeping.py, sharing).
  const sharing = new Set<number>();
  for (const face of topology.faces) if (new Set(face.bodies).size > 1) for (const tag of face.bodies) sharing.add(tag);
  return topology.bodies.map((body) => {
    const area = topology.faces.reduce((sum, face) => (face.bodies.includes(body.tag) ? sum + face.area : sum), 0);
    const method = asked.get(body.tag);
    // One-to-one (M20.8a), stacked and revolved (M20.8b) bodies sweep, and blocks bodies (M20.8c)
    // while the mesh's Blocks setting is on and no end face of theirs is picked, since blocks have
    // none; one with no class that asks for hexahedra gets tetrahedra.
    const kind = body.sweep?.class;
    const sweeps =
      kind === "one_to_one" ||
      kind === "stacked" ||
      kind === "revolve" ||
      (kind === "blocks" && mesh.blocks !== false && !picked.has(body.tag));
    const swept = order === 2 && method !== "tetrahedra" && sweeps && !sharing.has(body.tag);
    return { tag: body.tag, volume: body.volume, area, swept };
  });
}

/** Each face's area, perimeter (its edges' lengths), radius (its own, or the one its bends stand for), narrowest gap and bodies. */
export function sizedFaces(topology: Pick<Topology, "faces" | "edges">): SizedFace[] {
  const perimeters = new Map<number, number>();
  for (const edge of topology.edges ?? []) {
    for (const tag of new Set(edge.faces)) perimeters.set(tag, (perimeters.get(tag) ?? 0) + edge.length);
  }
  return topology.faces.map((face) => {
    const perimeter = perimeters.get(face.tag);
    return {
      area: face.area,
      ...(perimeter === undefined ? {} : { perimeter }),
      radius: face.radius ?? face.bendRadius ?? null,
      gap: face.gap ?? null,
      bodies: face.bodies,
    };
  });
}

/** Whether the import looked for the narrow gaps beside each face (M24.39, ADR-412): an earlier one did not. */
export function gapsKnown(topology: Pick<Topology, "gapReach">): boolean {
  return topology.gapReach !== undefined;
}

/** Curvature capture's angle at fineness 5, by element order, and its bounds (SPEC 4.1; the worker's prep/sizing.py). */
const CURVATURE_BASE_ANGLE: Record<ElementOrder, number> = { 1: 18, 2: 36 };
const CURVATURE_ANGLE_RANGE = [3, 90] as const;

/** The minimum size's divisor of the largest element at fineness 5, and its floor as a share of the diagonal (the worker's prep/sizing.py). */
const MIN_DIVISOR = 20;
const SIZE_FLOOR = 1e-6;

/**
 * What of the sizing set the mesh-size model follows on a model of `topology`'s size with a
 * largest element of `maxSize` metres, as the worker's prep/sizing.py gives it: proximity
 * capture's cells across a gap (off without the sizing set); curvature capture's angle, entered
 * with the custom preset, else the order's angle scaled by fineness (unless the largest element is
 * entered) and by the preset, within 3 to 90 degrees; the minimum size, entered with the custom
 * preset, else a twentieth of the largest scaled the same way; and the growth from a gap.
 */
export function sizeCapture(
  mesh: Pick<MeshSettings, "sizing" | "size" | "order">,
  topology: Pick<Topology, "size">,
  maxSize: number,
): SizeCapture {
  const sizing = mesh.sizing;
  if (sizing === undefined) return { cellsAcross: null, curvatureAngle: null };
  const custom = sizing.preset === "custom";
  const factor = mesh.size == null ? 2 ** (1 - (2 * sizing.fineness) / 10) : 1;
  const preset = sizing.preset === "nonlinear" ? 0.5 : 1;
  const cellsAcross = sizing.proximity === false ? null : (sizing.cellsAcross ?? DEFAULT_CELLS_ACROSS);
  let curvatureAngle: number | null = null;
  if (sizing.curvature !== false) {
    const [low, high] = CURVATURE_ANGLE_RANGE;
    curvatureAngle =
      custom && sizing.curvatureAngle != null
        ? sizing.curvatureAngle
        : Math.min(high, Math.max(low, CURVATURE_BASE_ANGLE[mesh.order ?? 2] * factor * preset));
  }
  const entered = custom ? metres(sizing.minSize) : null;
  const minSize = Math.max(Math.min(entered ?? (maxSize / MIN_DIVISOR) * factor * preset, maxSize), topology.size * SIZE_FLOOR);
  return { cellsAcross, curvatureAngle, minSize, growthSlope: growthSlope(mesh) };
}

/**
 * The extra cells local sizes and regions add, as a volume over a size cubed (estimateMeshSize's
 * zones): a body at its own size, a face's zone as the face's area, its perimeter as a half tube
 * and its corners as a half sphere on each side it has a body, an edge's as a tube with round ends,
 * a vertex's as a ball, and a region filled at its size. Settings it does not count are named.
 */
export function zoneCells(
  mesh: MeshSettings,
  topology: Pick<Topology, "bodies" | "faces" | "edges">,
  maxSize: number,
): { cells: number; notCounted: string[] } {
  const slope = growthSlope(mesh);
  const bodies = new Map(topology.bodies.map((b) => [b.tag, b]));
  const faces = new Map(topology.faces.map((f) => [f.tag, f]));
  const edges = new Map((topology.edges ?? []).map((e) => [e.tag, e]));
  const modelVolume = topology.bodies.reduce((sum, b) => sum + b.volume, 0);
  let cells = 0;
  for (const local of mesh.local ?? []) {
    const size = metres(local.size);
    if (size === null || size >= maxSize) continue;
    if (local.scope === "bodies") {
      for (const tag of local.tags) {
        const body = bodies.get(tag);
        if (body !== undefined) cells += body.volume * (1 / size ** 3 - 1 / maxSize ** 3);
      }
    } else if (local.scope === "faces") {
      for (const tag of local.tags) {
        const face = faces.get(tag);
        if (face === undefined) continue;
        let perimeter = 0;
        for (const edge of edges.values()) if (edge.faces.includes(tag)) perimeter += edge.length;
        if (edges.size === 0) perimeter = 4 * Math.sqrt(face.area);
        const sides = Math.max(face.bodies.length, 1);
        cells += sides * gradedZone(maxSize, size, slope, (d) => face.area + (Math.PI * perimeter * d) / 2 + 2 * Math.PI * d * d);
      }
    } else if (local.scope === "edges") {
      for (const tag of local.tags) {
        const edge = edges.get(tag);
        if (edge !== undefined) cells += gradedZone(maxSize, size, slope, (d) => 2 * Math.PI * edge.length * d + 4 * Math.PI * d * d);
      }
    } else {
      const points = local.points?.length ?? 0;
      cells += points * gradedZone(maxSize, size, slope, (d) => 4 * Math.PI * d * d);
    }
  }
  for (const region of mesh.regions ?? []) {
    const size = metres(region.size);
    if (size === null || size >= maxSize) continue;
    let volume: number | null = null;
    if (region.shape === "sphere") {
      const radius = metres(region.radius);
      if (radius !== null) volume = (4 / 3) * Math.PI * radius ** 3;
    } else {
      const sides = [region.extents?.x, region.extents?.y, region.extents?.z].map(metres);
      if (sides.every((side) => side !== null)) volume = (sides as number[]).reduce((p, side) => p * side, 1);
    }
    // A region holds no more of the model than the model itself.
    if (volume !== null) cells += Math.min(volume, modelVolume) * (1 / size ** 3 - 1 / maxSize ** 3);
  }
  const notCounted: string[] = [];
  const divisions = mesh.divisions?.length ?? 0;
  const gaps = mesh.gaps?.length ?? 0;
  if (divisions > 0) notCounted.push(plural(divisions, "edge division", "edge divisions"));
  if (gaps > 0) notCounted.push(plural(gaps, "gap refinement", "gap refinements"));
  return { cells, notCounted };
}

/** The largest element the settings give, metres: the size entered, else fineness's share of the diagonal. */
export function settingsMaximum(mesh: Pick<MeshSettings, "size" | "sizing">, topology: Pick<Topology, "size">): number | null {
  const entered = metres(mesh.size);
  if (entered !== null) return entered > 0 ? entered : null;
  if (mesh.sizing === undefined) return null;
  return finenessMaximum(mesh.sizing.fineness, topology);
}

/** The range of a mesh not made yet, and what it rests on. */
export interface MeshBeforeGenerate {
  /** The largest element the settings give, metres. */
  maxSize: number;
  order: ElementOrder;
  size: MeshSizeEstimate;
  /** Whether the import recorded the narrow gaps the range follows; without them the range is far wider. */
  gapsKnown: boolean;
  /** Bodies the settings sweep into hexahedra. */
  swept: number;
  /** Settings the range does not count, in words, such as "2 edge divisions". */
  notCounted: string[];
}

/**
 * The element and node range of a mesh made with `mesh` on the preparation `topology` (SPEC 4.6,
 * ADR-242): null while the settings give no largest element (no size entered and no fineness) or
 * the preparation has no bodies.
 */
export function meshBeforeGenerate(mesh: MeshSettings, topology: Topology): MeshBeforeGenerate | null {
  const maxSize = settingsMaximum(mesh, topology);
  if (maxSize === null || topology.bodies.length === 0) return null;
  const order = mesh.order ?? 2;
  const bodies = sizedBodies(mesh, topology);
  const zones = zoneCells(mesh, topology, maxSize);
  const known = gapsKnown(topology);
  const terms = sizeTerms(bodies, sizedFaces(topology), maxSize, order, sizeCapture(mesh, topology, maxSize), known);
  return {
    maxSize,
    order,
    size: estimateMeshSize(terms, order, { cells: zones.cells, gapsKnown: known }),
    gapsKnown: known,
    swept: bodies.filter((b) => b.swept).length,
    notCounted: zones.notCounted,
  };
}

/** What the engine's mesh job is estimated to need at each end of a range (M23.3b, ADR-381). */
export interface MeshJobBands {
  /** Peak memory of the mesh job, bytes. */
  memoryBytes: CountRange;
  /** The time the job holds its Light slot, whole seconds. */
  seconds: CountRange;
  /**
   * The high end of the range is past the largest mesh the laws were measured on. A mesh smaller
   * than the smallest measured is not: its job is the floor the laws start from.
   */
  extrapolated: boolean;
}

/**
 * The elements a mesh's job is estimated at: its tetrahedra, and each 20-node hexahedron as the
 * tetrahedra it was measured to count as (estimator.json's meshJob.hexahedralElements).
 */
function jobElements(elements: number, hexahedra: number, estimator: EstimatorTable): number {
  const tetrahedra = Math.max(elements - hexahedra, 0);
  return tetrahedra + estimator.meshJob.hexahedralElements * Math.min(hexahedra, elements);
}

function law(term: PowerLaw, n: number): number {
  return term.constant + term.coefficient * n ** term.exponent;
}

/**
 * What the engine's mesh job is estimated to need to make a mesh of `elements` elements of
 * element `order`, `hexahedra` of them 20-node hexahedra (M23.3b, ADR-381): its peak memory and the
 * whole seconds it holds its Light slot, by the laws of estimator.json's meshJob; `extrapolated`
 * when the elements counted are past the largest mesh the laws were measured on.
 */
export function estimateMeshJob(
  elements: number,
  order: ElementOrder,
  hexahedra = 0,
  estimator: EstimatorTable = estimatorTable,
): { memoryBytes: number; seconds: number; extrapolated: boolean } {
  const model = estimator.meshJob;
  const counted = jobElements(elements, hexahedra, estimator);
  const key = order === 1 ? "order1" : "order2";
  const high = model.fittedElements[key][1];
  return {
    memoryBytes: Math.ceil(law(model.peakMemoryBytes[key], counted)),
    seconds: Math.ceil(law(model.jobSeconds[key], counted)),
    extrapolated: counted > high,
  };
}

/** estimateMeshJob at both ends of a range before Generate. */
export function meshJobBands(size: MeshSizeEstimate, order: ElementOrder, estimator: EstimatorTable = estimatorTable): MeshJobBands {
  const low = estimateMeshJob(size.elements.low, order, size.hexahedra.elements.low, estimator);
  const high = estimateMeshJob(size.elements.high, order, size.hexahedra.elements.high, estimator);
  return {
    memoryBytes: { low: low.memoryBytes, high: high.memoryBytes },
    seconds: { low: low.seconds, high: high.seconds },
    extrapolated: high.extrapolated,
  };
}

const GIB = 2 ** 30;

/** Memory as people read it in a refusal: "4 GB", "3.5 GB", "512 MB". */
function memoryWords(bytes: number): string {
  if (bytes >= GIB) {
    const gib = bytes / GIB;
    return `${Number.isInteger(Math.round(gib * 10) / 10) ? Math.round(gib) : (Math.round(gib * 10) / 10).toFixed(1)} GB`;
  }
  return `${Math.round(bytes / 2 ** 20)} MB`;
}

/**
 * Why a mesh is refused at its estimate (SPEC 10.4, ADR-321 reading 9; ADR-381): even the low end
 * of its range is estimated to need more memory than the largest Light slot, `slotMemoryBytes`,
 * has. The low end's own estimate is held to the slot's whole memory, without the margin a solve
 * is held to (memoryFits), since the low end is already the hopeful side: the mesh is refused
 * only where it could not be made. Null when the low end fits, and the mesh is made, the counts of
 * the mesh job (M20.40, M20.43, M20.47) refusing the rest with exact numbers. The words name the
 * limit, how far over and what to do, as a solve's refusal does.
 */
export function meshJobProblem(
  before: Pick<MeshBeforeGenerate, "size" | "order">,
  slotMemoryBytes: number,
  estimator: EstimatorTable = estimatorTable,
): string | null {
  const { size, order } = before;
  const low = estimateMeshJob(size.elements.low, order, size.hexahedra.elements.low, estimator);
  if (low.memoryBytes <= slotMemoryBytes) return null;
  const count = (n: number) => n.toLocaleString("en-US");
  const times = (Math.ceil((low.memoryBytes / slotMemoryBytes) * 10) / 10).toFixed(1);
  const orderWords = order === 2 ? "second-order" : "4-node";
  return (
    `The mesh would have at least about ${count(size.elements.low)} ${orderWords} elements, and making it needs about ` +
    `${memoryWords(low.memoryBytes)} of memory, ${times} times the ${memoryWords(slotMemoryBytes)} the machine that makes meshes ` +
    "has, so it is not started. Make the mesh coarser: a larger Global size or a lower fineness, and fewer or larger local " +
    "sizes and regions."
  );
}
