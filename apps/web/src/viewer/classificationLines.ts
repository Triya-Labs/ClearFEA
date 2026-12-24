// SPDX-License-Identifier: AGPL-3.0-or-later
// Physics-critical (results): a classification line of the setup read on a run's results (SPEC
// 11.4; M21.1, ADR-286). The setup holds each line as the user entered it (ends as typed
// quantities, the method, the frame's coordinate system, the categories and the strengths); this
// reads it into metres and pascals, samples it in the run's volume mesh, linearises the run's
// nodal-averaged stress tensor along it and adds the warnings and the ratios. The Linearize panel
// and the report's section 17 both read a line through `lineReader`, so they agree number for
// number. The arithmetic itself is ./linearisation.ts.

import { type ClassificationLine, type CoordinateSystem, type Quantity, systemAxes, type Vector3 } from "@clearfea/spec";
import { toSi } from "../units/convert";
import {
  type HoopSystem,
  type LineClassification,
  type LineRatio,
  type LineWarning,
  type Linearisation,
  type SurfaceMesh,
  lineEnds,
  lineFrame,
  lineRatios,
  lineWarnings,
  linearise,
  nearestOnSurface,
  rayToSurface,
  sampleCountProblem,
  sampleLine,
} from "./linearisation";
import { PathError, type Point3, samplePath } from "./path";
import type { VolumeMesh } from "./section";

/** Why a modal run has no stress to linearise. */
export const MODAL_NO_STRESS =
  "A modal run's mode shapes have no scale of their own, so there is no stress to linearise. Show a static or thermal stress run.";

/** Why a run without stress components cannot be linearised. */
export const NO_STRESS =
  "This run has no stress components to linearise: a steady-state thermal run solves temperatures only, and a run solved before stress components were kept has von Mises only. Run a structural simulation again.";

/** A point of the setup in metres, or null while one of its coordinates is not entered. */
export function pointOf(point: ClassificationLine["start"]): Point3 | null {
  const { x, y, z } = point;
  if (x === null || y === null || z === null) return null;
  return [toSi(x.value, x.unit, "length"), toSi(y.value, y.unit, "length"), toSi(z.value, z.unit, "length")];
}

const stressOf = (q: Quantity | null): number | null => (q === null ? null : toSi(q.value, q.unit, "pressure"));

/** The coordinate system a line's hoop direction goes round, in metres; null for the automatic
 * frame; a message when it cannot be used. */
export function hoopSystemOf(line: ClassificationLine, systems: readonly CoordinateSystem[]): HoopSystem | null | string {
  if (line.coordinateSystem === null) return null;
  const system = systems.find((c) => c.id === line.coordinateSystem);
  if (system === undefined) {
    return `The line's frame names a coordinate system the setup does not have. Pick one of its coordinate systems, or the automatic frame.`;
  }
  const axes = systemAxes(system);
  if (axes === "missing") return `Coordinate system "${system.name}" has a direction not entered, so it gives no hoop direction.`;
  if (typeof axes === "string") return axes;
  const origin = pointOf(system.origin);
  if (origin === null) return `Coordinate system "${system.name}" has no origin, which the hoop direction goes round. Enter its origin.`;
  return { name: system.name, axes, origin };
}

/** What the user tagged a line as, with the strengths in pascals. */
export function classificationOf(line: ClassificationLine): LineClassification {
  return {
    membrane: line.membrane,
    bending: line.bending,
    peak: line.peak,
    allowable: stressOf(line.allowable),
    yieldStrength: stressOf(line.yieldStrength),
  };
}

/** The model's size along X, Y and Z and its diagonal, from the volume mesh's nodes. */
export function extentOf(mesh: VolumeMesh): { extent: Vector3; size: number } {
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let v = 0; 3 * v + 2 < mesh.positions.length; v++) {
    for (let c = 0; c < 3; c++) {
      const p = mesh.positions[3 * v + c] ?? 0;
      lo[c] = Math.min(lo[c] ?? 0, p);
      hi[c] = Math.max(hi[c] ?? 0, p);
    }
  }
  const along = (c: number) => Math.max((hi[c] ?? 0) - (lo[c] ?? 0), 0);
  const extent: Vector3 = [along(0), along(1), along(2)];
  return { extent, size: Math.hypot(...extent) };
}

/** A line read on a run: the linearisation, its warnings and ratios, and how far each end was
 * moved along the line onto the mesh (metres). */
export type LineOutcome = {
  linearisation: Linearisation;
  warnings: LineWarning[];
  ratios: LineRatio[];
  moved: [number, number];
};

/**
 * Makes ready to read a classification line on a run: places its samples in the mesh, once for
 * every result set of the run (M22.19, ADR-399). Gives the reading of a stress field (the `stress`
 * field, six components to a node, Pa), or a message, in words for the user, when the line cannot
 * be read yet or at all. `surface` is the model's surface as drawn, undeformed (for the ends'
 * checks), `bodyName` names a body.
 */
export function lineReader(
  line: ClassificationLine,
  systems: readonly CoordinateSystem[],
  mesh: VolumeMesh,
  surface: SurfaceMesh | null,
  bodyName: (tag: number) => string,
  extent: { extent: Vector3; size: number } = extentOf(mesh),
): ((stress: ArrayLike<number>) => LineOutcome | string) | string {
  const start = pointOf(line.start);
  const end = pointOf(line.end);
  if (start === null || end === null) return "Enter x, y and z of both ends, or pick them on the model.";
  const count = sampleCountProblem(line.samples);
  if (count !== null) return count;
  const system = hoopSystemOf(line, systems);
  if (typeof system === "string") return system;
  const frame = lineFrame(start, end, system, extent.extent, extent.size);
  if (typeof frame === "string") return frame;
  let sampled: ReturnType<typeof sampleLine>;
  try {
    sampled = sampleLine(mesh, start, end, line.samples);
  } catch (error) {
    if (error instanceof PathError) return error.message;
    throw error;
  }
  let ends: ReturnType<typeof lineEnds> | null = null;
  return (stress) => {
    const linearisation = linearise(sampled.samples, stress, frame, line.method, mesh.bodies);
    if (typeof linearisation === "string") return linearisation;
    if (surface !== null) ends ??= lineEnds(surface, linearisation.start, linearisation.end);
    return {
      linearisation,
      warnings: lineWarnings(linearisation, ends, bodyName),
      ratios: lineRatios(linearisation, classificationOf(line)),
      moved: sampled.moved,
    };
  };
}

/** Reads a classification line on one stress field of a run (`lineReader`). */
export function lineOutcome(
  line: ClassificationLine,
  systems: readonly CoordinateSystem[],
  mesh: VolumeMesh,
  stress: ArrayLike<number>,
  surface: SurfaceMesh | null,
  bodyName: (tag: number) => string,
  extent: { extent: Vector3; size: number } = extentOf(mesh),
): LineOutcome | string {
  const reader = lineReader(line, systems, mesh, surface, bodyName, extent);
  return typeof reader === "string" ? reader : reader(stress);
}

/**
 * Through the wall (SPEC 11.4's auto-normal): from a point on the model's surface, a line along
 * the surface's normal there, into the model, to where it meets the surface again. Returns both
 * ends, the start moved onto the surface, in metres; a message when the normal finds no wall.
 */
export function throughWall(surface: SurfaceMesh, mesh: VolumeMesh, from: Point3, size: number): { start: Point3; end: Point3 } | string {
  const found = nearestOnSurface(surface, from);
  if (found === null) return "The model has no surface to start a line from.";
  const start = found.point;
  const skip = 1e-6 * size;
  for (const sign of [-1, 1]) {
    const direction: Vector3 = [sign * found.normal[0], sign * found.normal[1], sign * found.normal[2]];
    const hit = rayToSurface(surface, start, direction, skip);
    if (hit === null) continue;
    const middle: Point3 = [start[0] + (direction[0] * hit) / 2, start[1] + (direction[1] * hit) / 2, start[2] + (direction[2] * hit) / 2];
    // The way into the model is the one whose middle lies in the mesh.
    const probe = samplePath(mesh, [start, middle], 3);
    if ((probe.element[2] ?? -1) < 0) continue;
    return { start, end: [start[0] + direction[0] * hit, start[1] + direction[1] * hit, start[2] + direction[2] * hit] };
  }
  return "No wall lies along the surface's normal from this point. Pick the start on the wall's surface, away from an edge.";
}
