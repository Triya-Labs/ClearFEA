// SPDX-License-Identifier: AGPL-3.0-or-later
import { emptySimulationSpec, type RunView, type SimulationSpec } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { resultUnits } from "../src/setup/displayUnits";
import { runChanges, runMaxima } from "../src/setup/runChanges";

const base: SimulationSpec = {
  ...emptySimulationSpec("g1", { bodies: [{ tag: 1 }], faces: [{ tag: 1 }, { tag: 2 }] }),
  mesh: { size: { value: 5, unit: "mm" } },
  solver: "pastix",
  supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
  loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [2], magnitude: { value: 1, unit: "MPa" } }],
};

function run(over: Partial<RunView> = {}): RunView {
  return {
    id: "r1",
    simulationId: "s1",
    number: 1,
    meshId: "m1",
    spec: base,
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
    software: { clearfea: null, deckFormat: null, calculix: null, gmsh: null, occt: null },
    files: [],
    slot: { slotClass: "solve", host: null },
    estimate: null,
    stopLimit: null,
    usage: null,
    status: "succeeded",
    stage: null,
    progress: null,
    problem: null,
    failure: null,
    result: null,
    createdAt: "2026-10-27T08:00:00.000Z",
    finishedAt: "2026-10-27T08:01:00.000Z",
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
    ...over,
  };
}

describe("what a run changed (M15.3)", () => {
  it("says nothing for the same setup on the same mesh", () => {
    expect(runChanges(run(), run({ id: "r2", number: 2 }))).toEqual([]);
  });

  it("says where a thermal stress run took its temperatures, when that changed (M21.14)", () => {
    const stress: SimulationSpec = { ...base, analysis: "thermal_stress", stressFreeTemperature: { value: 20, unit: "°C" } };
    const formula: SimulationSpec = {
      ...stress,
      temperatureField: { type: "formula", formula: { expression: "20 + 0.1 * z", lengthUnit: "mm", unit: "°C" } },
    };
    expect(runChanges(run({ spec: stress }), run({ id: "r2", number: 2, spec: formula }))).toEqual([
      "Temperatures: the thermal step, now T = 20 + 0.1 * z (°C; x, y, z in mm)",
    ]);
    expect(runChanges(run({ spec: formula }), run({ id: "r2", number: 2, spec: { ...formula } }))).toEqual([]);
    // A field kept, unread, by another analysis is no change of temperatures.
    const kept = { ...base, temperatureField: formula.temperatureField };
    expect(runChanges(run({ spec: kept }), run({ id: "r2", number: 2 }))).toEqual([]);
  });

  it("names the mesh, loads, supports, materials, and solver that changed", () => {
    const after: SimulationSpec = {
      ...base,
      mesh: { id: "mesh-2", name: "Fine", size: { value: 2, unit: "mm" } },
      solver: "spooles",
      supports: [],
      loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [2], magnitude: { value: 2, unit: "MPa" } }],
      materials: [
        { id: "material-1", name: "Steel", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3, density: null },
      ] as SimulationSpec["materials"],
    };
    const next = run({
      id: "r2",
      number: 2,
      meshId: "m2",
      spec: after,
      mesh: { size: { value: 2, unit: "mm" }, order: 2, nodeCount: 50_000, elementCount: 31_000 },
    });
    expect(runChanges(run(), next)).toEqual([
      "Mesh: Mesh 1, now Fine; size 5 mm, now 2 mm; 4,000 elements, now 31,000",
      'Added material "Steel"',
      'Removed support "Fixed support 1"',
      'Changed load "Top"',
      "Solver: PaStiX, now SPOOLES",
    ]);
  });

  it("gives a succeeded run's largest values in the display units, and a modal run's first frequency", () => {
    const units = resultUnits("metric-mm", {});
    const solved = run({
      result: {
        nodes: 7108,
        displacement: { max: { value: 1.2e-4, node: 1, position: [0, 0, 0] } },
        vonMises: { min: { value: 1, node: 1, position: [0, 0, 0] }, max: { value: 2.4e8, node: 2, position: [0, 0, 0] } },
        software: { calculix: "2.21" },
      },
    });
    expect(runMaxima(solved, units)).toEqual([
      { label: "Largest displacement", value: "0.12 mm" },
      { label: "Largest von Mises stress", value: "240 MPa" },
    ]);
    const modal = run({ result: { nodes: 7108, frequencies: [64.8335, 129.5], software: { calculix: "2.21" } } });
    expect(runMaxima(modal, units)).toEqual([{ label: "First frequency", value: "64.83 Hz" }]);
    expect(runMaxima(run({ status: "failed" }), units)).toEqual([]);
  });

  it("gives a run of load cases its largest values over every result set, naming the set", () => {
    const units = resultUnits("metric-mm", {});
    const at = { node: 1, position: [0, 0, 0] as [number, number, number] };
    const summary = (displacement: number, stress: number) => ({
      nodes: 7108,
      displacement: { max: { value: displacement, ...at } },
      vonMises: { min: { value: 0, ...at }, max: { value: stress, ...at } },
      software: { calculix: "2.21" },
    });
    const first = summary(1.2e-4, 2.4e8);
    const solved = run({
      result: {
        ...first,
        resultSets: [
          { set: 1, kind: "loadCase", id: "lc-1", name: "Dead", result: first },
          { set: 2, kind: "loadCase", id: "lc-2", name: "Wind", result: summary(3e-4, 1e8) },
          { set: 3, kind: "combination", id: "co-1", name: "Ultimate", result: summary(2e-4, 3.1e8) },
        ],
      },
    });
    expect(runMaxima(solved, units)).toEqual([
      { label: 'Largest displacement, load case "Wind"', value: "0.3 mm" },
      { label: 'Largest von Mises stress, combination "Ultimate"', value: "310 MPa" },
    ]);
  });
});
