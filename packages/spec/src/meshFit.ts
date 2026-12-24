// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether a run on a mesh would fit the server it is asked of, before the mesh is made and after,
// and the coarser mesh that would (SPEC 4.6, 10.4; M24.39, ADR-412). A run is judged by its degrees
// of freedom with the solver and the analysis (M24.34, ADR-398): the time and memory of the
// largest run the server takes (GET /api/jobs/room) and the solver's own ceiling. Pure.

import { estimatorTable, type MeshCounts, meshNodes, type RunKind, type SolveRoom, withinRoom } from "./estimator";
import type { EstimatorTable } from "./generated/estimator";
import type { Topology } from "./generated/geometry";
import type { MeshSettings, Quantity, Solver } from "./generated/simulation";
import { type MeshBeforeGenerate, meshBeforeGenerate } from "./meshEstimate";
import { unitsTable } from "./units";

/** What a run on a mesh is judged by. */
export interface RunAsked {
  solver: Solver;
  kind: RunKind;
  /** The time, memory and threads the run may use; only the solver's ceiling holds without it. */
  room: SolveRoom;
}

/** Whether a run on a mesh of `counts` would be taken: within the solver's ceiling and the room. */
export function runFits(counts: MeshCounts, { solver, kind, room }: RunAsked, estimator: EstimatorTable = estimatorTable): boolean {
  return withinRoom(meshNodes(counts), counts.order, solver, kind, room, estimator);
}

/** The counts of a mesh not made yet at the low end, the middle or the high end of its range. */
export function countsBefore(
  { size, order }: Pick<MeshBeforeGenerate, "size" | "order">,
  topology: Pick<Topology, "bodies">,
  at: "low" | "middle" | "high",
): MeshCounts {
  const elements = at === "middle" ? Math.round(size.middle.elements) : size.elements[at];
  const nodes = at === "middle" ? Math.round(size.middle.nodes) : size.nodes[at];
  const swept = at === "middle" ? size.middle.hexahedra : { elements: size.hexahedra.elements[at], nodes: size.hexahedra.nodes[at] };
  return {
    order,
    elements,
    nodes,
    hexahedra: { elements: Math.min(Math.round(swept.elements), elements), nodes: Math.min(Math.round(swept.nodes), nodes) },
    // One body's shape is the mesh's; of several, which holds how many is not known yet.
    ...(topology.bodies.length === 1 ? { largestBody: { nodes, elements } } : {}),
  };
}

/** Settings that make a coarser mesh a run fits, and about how many elements it would have. */
export interface CoarserMesh {
  mesh: MeshSettings;
  /** The fineness, or the global size where one is entered. */
  change: { fineness: number } | { size: Quantity };
  elements: number;
}

/**
 * How much larger than expected a mesh may come out and still fit where it is offered. On the size
 * model's own benchmark, against three sizes of server, 88 in 100 of the finenesses offered before a
 * mesh is made fit, and 95 in 100 of those offered after one, when the expected size is scaled by how
 * far off the estimate was on it (ADR-412). A wider margin offers coarser meshes and gains little.
 */
const OFFER_MARGIN = 1.1;
/** The largest size offered, as a share of the model's diagonal: twice the coarsest fineness's. */
const LARGEST_OFFER = 0.13;

/** The finest fineness (SPEC 4.1). */
const FINEST = 10;

/** A size at least `metres` in `unit`, rounded up to two significant figures. */
function roundedUp(metres: number, unit: string): Quantity {
  const factor = unitsTable.kinds.length?.units[unit]?.factor ?? 1;
  const value = metres / factor;
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return { value: Number((Math.ceil(value / step - 1e-9) * step).toPrecision(2)), unit };
}

/**
 * The finest mesh coarser than `mesh` that a run would fit (M24.39, ADR-412): the next lower
 * finenesses in turn, or, where a global size is entered, a larger size found by halving, and a
 * fineness in its place where no size alone fits (an entered size leaves curvature capture's
 * angle as at fineness 5); the other settings stay. `made` is the mesh these settings gave, when
 * there is one: the estimate is scaled by how far off it was there. Null when not even the coarsest
 * fits (a local size, or the part's own narrow gaps, may hold most of the elements), or when the
 * settings give no size.
 */
export function coarserMesh(
  mesh: MeshSettings,
  topology: Topology,
  asked: RunAsked,
  made: { elements: number; nodes: number } | null = null,
  estimator: EstimatorTable = estimatorTable,
): CoarserMesh | null {
  const now = meshBeforeGenerate(mesh, topology);
  if (now === null) return null;
  const { middle } = now.size;
  const off = made === null ? { elements: 1, nodes: 1 } : { elements: made.elements / middle.elements, nodes: made.nodes / middle.nodes };
  const tried = (settings: MeshSettings): { elements: number; fits: boolean } => {
    const before = meshBeforeGenerate(settings, topology);
    if (before === null) return { elements: 0, fits: false };
    const scaled = (by: number) => {
      const counts = countsBefore(before, topology, "middle");
      const at = { elements: Math.round(counts.elements * off.elements * by), nodes: Math.round(counts.nodes * off.nodes * by) };
      const hexahedra = counts.hexahedra ?? { elements: 0, nodes: 0 };
      return {
        ...counts,
        ...at,
        hexahedra: { elements: Math.round(hexahedra.elements * off.elements * by), nodes: Math.round(hexahedra.nodes * off.nodes * by) },
        ...(counts.largestBody === undefined ? {} : { largestBody: at }),
      };
    };
    return { elements: scaled(1).elements, fits: runFits(scaled(OFFER_MARGIN), asked, estimator) };
  };
  const { sizing } = mesh;
  const byFineness = (from: number): CoarserMesh | null => {
    if (sizing === undefined) return null;
    for (let fineness = from; fineness >= 1; fineness -= 1) {
      const settings = { ...mesh, size: null, sizing: { ...sizing, fineness } };
      const at = tried(settings);
      if (at.fits) return { mesh: settings, change: { fineness }, elements: at.elements };
    }
    return null;
  };
  if (mesh.size == null) return byFineness((sizing?.fineness ?? 1) - 1);
  const { unit } = mesh.size;
  const sized = (metres: number): MeshSettings => ({ ...mesh, size: roundedUp(metres, unit) });
  let low = now.maxSize;
  let high = LARGEST_OFFER * topology.size;
  if (high <= low || !tried(sized(high)).fits) return byFineness(FINEST);
  while (high / low > 1.02) {
    const between = Math.sqrt(low * high);
    if (tried(sized(between)).fits) high = between;
    else low = between;
  }
  const settings = sized(high);
  return settings.size == null ? null : { mesh: settings, change: { size: settings.size }, elements: tried(settings).elements };
}
