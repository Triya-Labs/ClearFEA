// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimate before a run (M2.12, ADR-049): read from the API for the simulation's current
// mesh whenever that mesh becomes ready, and again when it or the solver changes (ADR-063), or
// the analysis or a modal run's modes (M6.3). Before Generate (M20.11, ADR-242), the element and
// node range comes from the mesh settings and the preparation's bodies by the estimator file's
// mesh-size model, worked out here: no request.

import {
  type AnalysisType,
  type CountRange,
  DEFAULT_CELLS_ACROSS,
  dofsPerNode,
  type ElementOrder,
  elementLimitProblem,
  limitElements,
  hexahedralNodeWeightText,
  type MeshCounts,
  estimateMeshSize,
  type MeshSettings,
  type MeshSizeEstimate,
  maxElements,
  type RunEstimate,
  type RunLanes,
  type RunKind,
  roughCount,
  runSolverProblem,
  type SizeCapture,
  type SizedBody,
  type SizedFace,
  type SolveBands,
  SOLVER_LABELS,
  type Solver,
  sizeTerms,
  solveBands,
  type Topology,
} from "@clearfea/spec";
import { useEffect, useState } from "react";
import { getEstimate } from "../api/runs";
import { toSi } from "../units/convert";
import { finenessMaximum } from "./meshControls";

export type EstimateState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  /** `laneStop`: the stop time of the lane a run would go in (M23.2a); absent or null for none.
   * `lanes`: where a run would go and each lane's limits (M23.2b); absent or null from a server
   * from before the lanes. */
  | { kind: "loaded"; estimate: RunEstimate; laneStop?: number | null; lanes?: RunLanes | null };

/**
 * `meshId` is the id of the simulation's mesh while it is ready and current, and null
 * otherwise: there is nothing to estimate then.
 */
export function useEstimate(
  simulationId: string | null,
  meshId: string | null,
  solver: Solver,
  analysis: AnalysisType,
  modes: number | null,
  onSignedOut: (problem: string) => void,
): EstimateState {
  const [state, setState] = useState<EstimateState>({ kind: "none" });
  useEffect(() => {
    if (simulationId === null || meshId === null) {
      setState({ kind: "none" });
      return;
    }
    let current = true;
    setState({ kind: "loading" });
    void getEstimate(simulationId, solver, { analysis, modes }).then((result) => {
      if (!current) return;
      if (result.kind === "ok") setState({ kind: "loaded", estimate: result.value.estimate, laneStop: result.value.laneStop, lanes: result.value.lanes });
      else {
        if (result.kind === "signedOut") onSignedOut(result.problem);
        setState({ kind: "failed", problem: result.problem });
      }
    });
    return () => {
      current = false;
    };
  }, [simulationId, meshId, solver, analysis, modes, onSignedOut]);
  return state;
}

/** The estimate card's figures before Generate (SPEC 4.6, ADR-210 reading 11). */
export interface BeforeGenerate {
  /** The largest element the settings give, metres. */
  maxSize: number;
  order: ElementOrder;
  size: MeshSizeEstimate;
  dofs: CountRange;
  /** Memory and time bands of the solve; null when the solver cannot solve the analysis. */
  bands: SolveBands | null;
  solver: Solver;
  /**
   * Why there are no bands: the solver cannot take this run, or even the range's low end is above
   * its element limit, so the run would be refused; null when neither.
   */
  problem: string | null;
  /** The range's high end alone is above the solver's element limit: the mesh may be refused. */
  caution: string | null;
  /** Bodies the settings sweep into hexahedra. */
  swept: number;
  /** Settings the range does not count, in words, such as "2 edge divisions". */
  notCounted: string[];
}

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

/** A length entered as a quantity, in metres; null when not entered. */
function metres(quantity: { value: number; unit: string } | null | undefined): number | null {
  if (quantity == null || !Number.isFinite(quantity.value)) return null;
  return toSi(quantity.value, quantity.unit, "length");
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

/** Each face's area, radius (cylinders, spheres and tori) and bodies. */
export function sizedFaces(topology: Pick<Topology, "faces">): SizedFace[] {
  return topology.faces.map((face) => ({ area: face.area, radius: face.radius ?? null, bodies: face.bodies }));
}

/** Curvature capture's angle at fineness 5, by element order, and its bounds (SPEC 4.1; the worker's prep/sizing.py). */
const CURVATURE_BASE_ANGLE: Record<ElementOrder, number> = { 1: 18, 2: 36 };
const CURVATURE_ANGLE_RANGE = [3, 90] as const;

/**
 * What of the sizing set the mesh-size model follows, as the worker's prep/sizing.py gives it:
 * proximity capture's cells across a gap (off without the sizing set), and curvature capture's
 * angle: entered with the custom preset, else the order's angle scaled by fineness (unless the
 * largest element is entered) and by the preset, within 3 to 90 degrees.
 */
export function sizeCapture(mesh: Pick<MeshSettings, "sizing" | "size" | "order">): SizeCapture {
  const sizing = mesh.sizing;
  if (sizing === undefined) return { cellsAcross: null, curvatureAngle: null };
  const cellsAcross = sizing.proximity === false ? null : (sizing.cellsAcross ?? DEFAULT_CELLS_ACROSS);
  let curvatureAngle: number | null = null;
  if (sizing.curvature !== false) {
    if (sizing.preset === "custom" && sizing.curvatureAngle != null) curvatureAngle = sizing.curvatureAngle;
    else {
      const factor = mesh.size == null ? 2 ** (1 - (2 * sizing.fineness) / 10) : 1;
      const preset = sizing.preset === "nonlinear" ? 0.5 : 1;
      const [low, high] = CURVATURE_ANGLE_RANGE;
      curvatureAngle = Math.min(high, Math.max(low, CURVATURE_BASE_ANGLE[mesh.order ?? 2] * factor * preset));
    }
  }
  return { cellsAcross, curvatureAngle };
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

/**
 * The estimate card before Generate (SPEC 4.6, ADR-210 reading 11, ADR-242): the element and node
 * range of a mesh made with `mesh` on the preparation `topology`, its degrees of freedom, and the
 * memory and time bands of solving it with `solver`. Null while the settings give no largest
 * element (no size entered and no fineness) or the preparation has no bodies.
 */
export function beforeGenerate(
  mesh: MeshSettings,
  topology: Topology,
  solver: Solver,
  kind: RunKind,
): BeforeGenerate | null {
  const maxSize = settingsMaximum(mesh, topology);
  if (maxSize === null || topology.bodies.length === 0) return null;
  const order = mesh.order ?? 2;
  const bodies = sizedBodies(mesh, topology);
  const zones = zoneCells(mesh, topology, maxSize);
  const terms = sizeTerms(bodies, sizedFaces(topology), maxSize, order, sizeCapture(mesh));
  terms.tetrahedraVolume += zones.cells;
  const size = estimateMeshSize(terms, order);
  const perNode = dofsPerNode(kind.analysis);
  const dofs = { low: roughCount(size.nodes.low * perNode), high: roughCount(size.nodes.high * perNode) };
  const cannot = runSolverProblem(solver, kind);
  let problem = cannot;
  let caution: string | null = null;
  if (cannot === null) {
    const limit = maxElements(solver, order, kind);
    // Each end of the range as the limits count it: a mesh with hexahedra by what its hexahedral
    // nodes need (M20.50, ADR-292).
    const end = (which: "low" | "high"): MeshCounts => ({
      order,
      elements: size.elements[which],
      nodes: size.nodes[which],
      hexahedra: { elements: size.hexahedra.elements[which], nodes: size.hexahedra.nodes[which] },
    });
    if (limitElements(solver, end("low"), kind) > limit) {
      // The run blocker's words, for a mesh not made yet.
      problem = elementLimitProblem(solver, end("low"), kind)?.replace(/^The mesh has /, "The mesh would have about ") ?? null;
    }
    else if (limitElements(solver, end("high"), kind) > limit) {
      const counted =
        size.hexahedra.elements.high > 0
          ? ` (a node of a hexahedron counted as about ${hexahedralNodeWeightText(solver, kind)} of a tetrahedron's)`
          : "";
      caution = `The high end of the range is above the ${limit.toLocaleString("en-US")} elements ${SOLVER_LABELS[solver]} can solve${counted}, so the mesh may be refused for this run. A coarser mesh makes that less likely.`;
    }
  }
  return {
    maxSize,
    order,
    size,
    dofs,
    // A run the solver would refuse has no memory or time to give.
    bands: problem === null ? solveBands({ ...size.nodes, hexahedral: size.hexahedra.nodes }, order, solver, kind) : null,
    solver,
    problem,
    caution,
    swept: bodies.filter((b) => b.swept).length,
    notCounted: zones.notCounted,
  };
}
