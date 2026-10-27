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
    machine: { size: "small", ratePerHour: 500_000 },
    estimate: null,
    stopLimit: null,
    cost: null,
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

  it("names the mesh, loads, supports, materials, solver and machine that changed", () => {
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
      machine: { size: "medium", ratePerHour: 1_000_000 },
    });
    expect(runChanges(run(), next)).toEqual([
      "Mesh: Mesh 1, now Fine; size 5 mm, now 2 mm; 4,000 elements, now 31,000",
      'Added material "Steel"',
      'Removed support "Fixed support 1"',
      'Changed load "Top"',
      "Solver: PaStiX, now SPOOLES",
      "Machine size: small, now medium",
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
});
