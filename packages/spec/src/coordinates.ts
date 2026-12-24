// SPDX-License-Identifier: AGPL-3.0-or-later
// Local Cartesian coordinate systems (M16.1, ADR-116, ADR-138): a system's axes from its two
// directions, as the deck generator works them out (worker/clearfea_worker/deck/coordinates.py),
// for the setup's checks and the viewer. x points along xDirection, y is the part of xyDirection
// at right angles to x, and z is x × y.

import type { AxisDirection, CoordinateSystem, Load, SimulationSpec, Support } from "./generated/simulation";

export type Vector3 = readonly [number, number, number];

/** The unit vectors of a system's x, y and z axes, in global axes. */
export type Axes = readonly [Vector3, Vector3, Vector3];

export const GLOBAL_AXES: Axes = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/**
 * The x direction and the x-y plane direction must be further from parallel than this sine of the
 * angle between them; the same limit as the deck generator's PARALLEL.
 */
export const PARALLEL = 1e-3;

/** The items whose components can be given in a coordinate system. */
export const COORDINATE_ITEM_TYPES = ["force", "gravity", "remote", "displacement"] as const;

function unit(d: AxisDirection): Vector3 | "missing" | "zero" {
  if (d.x === null || d.y === null || d.z === null) return "missing";
  const length = Math.hypot(d.x, d.y, d.z);
  if (!(length > 0) || !Number.isFinite(length)) return "zero";
  return [d.x / length, d.y / length, d.z / length];
}

export function cross(a: Vector3, b: Vector3): Vector3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * The system's axes, or why it has none: "missing" while a component of a direction is not
 * entered, otherwise a sentence saying what is wrong.
 */
export function systemAxes(system: CoordinateSystem): Axes | "missing" | string {
  const what = `Coordinate system "${system.name}"`;
  const x = unit(system.xDirection);
  const xy = unit(system.xyDirection);
  if (x === "zero") return `${what}: the x direction is zero. Give it a direction, for example 1, 0, 0.`;
  if (xy === "zero") return `${what}: the direction in the x-y plane is zero. Give it a direction, for example 0, 1, 0.`;
  if (x === "missing" || xy === "missing") return "missing";
  const along = xy[0] * x[0] + xy[1] * x[1] + xy[2] * x[2];
  const rest: Vector3 = [xy[0] - along * x[0], xy[1] - along * x[1], xy[2] - along * x[2]];
  const length = Math.hypot(...rest);
  if (length < PARALLEL) {
    return `${what}: the direction in the x-y plane is along the x direction, so it gives no y axis. Enter a direction at an angle to x, for example 0, 1, 0 for x along 1, 0, 0.`;
  }
  const y: Vector3 = [rest[0] / length, rest[1] / length, rest[2] / length];
  return [x, y, cross(x, y)];
}

/**
 * The axes a support's or load's components are along, in global axes: its coordinate system's, or
 * the global ones where it names none. Null while the system it names is gone or gives no axes, so
 * that nothing is drawn along a direction the deck would not use (M22.26).
 */
export function itemAxes(spec: Pick<SimulationSpec, "coordinateSystems">, item: Support | Load): Axes | null {
  const id = "coordinateSystem" in item ? item.coordinateSystem : null;
  if (id === null || id === undefined) return GLOBAL_AXES;
  const system = spec.coordinateSystems?.find((s) => s.id === id);
  if (system === undefined) return null;
  const axes = systemAxes(system);
  return typeof axes === "string" ? null : axes;
}

/** The supports and loads whose components are given in the system with this id, and the
 * classification lines whose hoop direction goes round it (M21.1). */
export function itemsInSystem(spec: SimulationSpec, id: string): { id: string; name: string }[] {
  return [
    ...[...spec.supports, ...spec.loads].filter((item) => "coordinateSystem" in item && item.coordinateSystem === id),
    ...(spec.classificationLines ?? []).filter((line) => line.coordinateSystem === id),
  ];
}
