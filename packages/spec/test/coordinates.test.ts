// SPDX-License-Identifier: AGPL-3.0-or-later
// Local coordinate systems (M16.1, ADR-138): their axes and the setup's checks on them.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  type CoordinateSystem,
  checkSimulationSpec,
  itemsInSystem,
  preRunProblems,
  type SimulationSpec,
  systemAxes,
  validateSimulationSpec,
} from "../src";

const topology = { bodies: [{ tag: 1 }], faces: [{ tag: 1 }, { tag: 2 }, { tag: 3 }] };
const mm = (value: number) => ({ value, unit: "mm" });

function system(x: [number | null, number, number], xy: [number, number, number]): CoordinateSystem {
  return {
    id: "cs-1",
    type: "cartesian",
    name: "Tilted",
    origin: { x: mm(0), y: mm(0), z: mm(50) },
    xDirection: { x: x[0], y: x[1], z: x[2] },
    xyDirection: { x: xy[0], y: xy[1], z: xy[2] },
  };
}

function spec(systems: CoordinateSystem[], ref: string | null = "cs-1"): SimulationSpec {
  const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return {
    ...checked.value,
    coordinateSystems: systems,
    loads: [
      ...checked.value.loads,
      {
        id: "force-1",
        type: "force",
        name: "Tilted pull",
        faces: [2],
        x: { value: 1, unit: "kN" },
        y: { value: 0, unit: "kN" },
        z: { value: 0, unit: "kN" },
        coordinateSystem: ref,
      },
    ],
  };
}

function close(a: readonly number[], b: readonly number[]) {
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i] ?? Number.NaN, 12);
  });
}

describe("coordinate systems", () => {
  it("takes x along its direction, y from the x-y direction at right angles to x and z = x × y", () => {
    const axes = systemAxes(system([3, 4, 0], [3, 4, 2]));
    if (typeof axes === "string") throw new Error(axes);
    close(axes[0], [0.6, 0.8, 0]);
    close(axes[1], [0, 0, 1]);
    close(axes[2], [0.8, -0.6, 0]);
  });

  it("is valid in a spec, which a force can name", () => {
    const s = spec([system([3, 4, 0], [0, 0, 1])]);
    expect(validateSimulationSpec(s).ok).toBe(true);
    expect(checkSimulationSpec(s, topology)).toEqual([]);
    expect(preRunProblems(s, topology)).toEqual([]);
    expect(itemsInSystem(s, "cs-1").map((i) => i.id)).toEqual(["force-1"]);
  });

  it("refuses a zero or parallel direction, and an item naming a system the setup does not have", () => {
    expect(checkSimulationSpec(spec([system([0, 0, 0], [0, 1, 0])]), topology)).toEqual([
      'Coordinate system "Tilted": the x direction is zero. Give it a direction, for example 1, 0, 0.',
    ]);
    expect(checkSimulationSpec(spec([system([1, 0, 0], [-3, 0.0001, 0])]), topology)).toEqual([
      'Coordinate system "Tilted": the direction in the x-y plane is along the x direction, so it gives no y axis. Enter a direction at an angle to x, for example 0, 1, 0 for x along 1, 0, 0.',
    ]);
    expect(checkSimulationSpec(spec([], "cs-1"), topology)).toEqual([
      '"Tilted pull" is given in coordinate system "cs-1", which the setup does not have. Pick one of its coordinate systems, or the global axes.',
    ]);
  });

  it("lets a run wait for a direction still to enter", () => {
    const s = spec([system([null, 1, 0], [0, 0, 1])]);
    expect(checkSimulationSpec(s, topology)).toEqual([]);
    expect(preRunProblems(s, topology)).toEqual([
      {
        item: "cs-1",
        message: 'Coordinate system "Tilted" has no value for the x component of its x direction. Enter it.',
      },
    ]);
  });

  it("must have an id no other item has", () => {
    const s = spec([{ ...system([1, 0, 0], [0, 1, 0]), id: "force-1" }], null);
    expect(checkSimulationSpec(s, topology)).toContain(
      'The id "force-1" of coordinate system "Tilted" is used by another item; ids must be unique.',
    );
  });
});
