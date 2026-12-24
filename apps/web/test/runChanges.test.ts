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

  /** What the list says of a second run whose setup differs from the first's by `change`. */
  const listed = (change: Partial<SimulationSpec>, before: SimulationSpec = base, over: Partial<RunView> = {}) =>
    runChanges(run({ spec: before }), run({ id: "r2", number: 2, spec: { ...before, ...change }, ...over }));

  it("names load cases and combinations that were added, changed or removed (M24.32)", () => {
    const cases: SimulationSpec = {
      ...base,
      loadCases: [
        { id: "case-1", name: "Dead", loads: ["pressure-1"] },
        { id: "case-2", name: "Wind", loads: [] },
      ],
      combinations: [{ id: "combination-1", name: "Ultimate", terms: [{ loadCase: "case-1", factor: 1.35 }] }],
    };
    const [dead, wind] = cases.loadCases ?? [];
    const [ultimate] = cases.combinations ?? [];
    if (dead === undefined || wind === undefined || ultimate === undefined) throw new Error("The setup has no load cases.");
    expect(listed({ loadCases: cases.loadCases, combinations: cases.combinations })).toEqual([
      'Added load case "Dead"',
      'Added load case "Wind"',
      'Added combination "Ultimate"',
    ]);
    expect(listed({ loadCases: [dead, { ...wind, loads: ["pressure-1"] }] }, cases)).toEqual(['Changed load case "Wind"']);
    expect(listed({ loadCases: [dead, { ...wind, name: "Wind along x" }] }, cases)).toEqual(['Changed load case "Wind", now "Wind along x"']);
    expect(listed({ loadCases: [dead] }, cases)).toEqual(['Removed load case "Wind"']);
    // The order is the order the load cases are solved and shown in.
    expect(listed({ loadCases: [wind, dead] }, cases)).toEqual(["Changed the order of the load cases"]);
    expect(listed({ combinations: [{ ...ultimate, terms: [{ loadCase: "case-1", factor: 1.5 }] }] }, cases)).toEqual([
      'Changed combination "Ultimate"',
    ]);
    expect(listed({ combinations: [] }, cases)).toEqual(['Removed combination "Ultimate"']);
    expect(listed({}, cases)).toEqual([]);
    // Kept, unread, by an analysis that solves none.
    expect(listed({ loadCases: [dead] }, { ...cases, analysis: "modal", modes: 10 })).toEqual([]);
  });

  it("says which results the run was asked for, when that changed (M24.32)", () => {
    expect(listed({ outputRequests: { strain: false } })).toEqual(["Output requests: everything, now everything but strain"]);
    // The error estimate goes with the stress.
    expect(listed({ outputRequests: { reactions: false } }, { ...base, outputRequests: { stress: false } })).toEqual([
      "Output requests: everything but stress, error estimate, now everything but reactions",
    ]);
    // Every request on is the default.
    expect(listed({ outputRequests: { stress: true, strain: true, reactions: true, errorEstimate: true } })).toEqual([]);
    expect(listed({ outputRequests: { strain: false } }, { ...base, analysis: "modal", modes: 10 })).toEqual([]);
  });

  it("says how many modes a modal run found and in which frequency range, when that changed (M24.32)", () => {
    const modal: SimulationSpec = { ...base, analysis: "modal", modes: 10 };
    const hz = (value: number) => ({ value, unit: "Hz" });
    expect(listed({ modes: 20 }, modal)).toEqual(["Modes: 10, now 20"]);
    expect(listed({ frequencyRange: { lower: hz(20), upper: hz(200) } }, modal)).toEqual(["Frequency range: none, now 20 Hz to 200 Hz"]);
    expect(listed({ frequencyRange: { lower: null, upper: hz(200) } }, { ...modal, frequencyRange: { lower: hz(20), upper: null } })).toEqual([
      "Frequency range: 20 Hz and above, now up to 200 Hz",
    ]);
    // No bound on either side is no range, and a lower bound of zero is none.
    expect(listed({ frequencyRange: { lower: hz(0), upper: null } }, modal)).toEqual([]);
    expect(listed({ frequencyRange: { lower: hz(20), upper: null } })).toEqual([]);
    expect(listed(modal)).toEqual(["Analysis type: Linear static, now Modal", "Modes: none, now 10"]);
  });

  it("says the integration of the hexahedra changed, which makes no new mesh (M24.32)", () => {
    const swept: SimulationSpec = { ...base, mesh: { ...base.mesh, method: "automatic" } };
    expect(listed({ mesh: { ...swept.mesh, integration: "full" } }, swept)).toEqual(["Mesh: integration of hexahedra reduced, now full"]);
    expect(listed({ mesh: { ...swept.mesh, integration: "reduced" } }, swept)).toEqual([]);
    // It means nothing where every body gets tetrahedra.
    expect(listed({ mesh: { ...base.mesh, integration: "full" } })).toEqual([]);
  });

  it("names every setting and item of a mesh that changed, and none for the same mesh by another name (M24.32)", () => {
    const sized: SimulationSpec = {
      ...base,
      mesh: { size: null, order: 2, local: [], sizing: { preset: "mechanical", fineness: 5 }, method: "automatic", repair: { mode: "automatic" } },
    };
    const mm = (value: number) => ({ value, unit: "mm" });
    const meshed = (change: Partial<SimulationSpec["mesh"]>, before = sized) =>
      listed({ mesh: { ...before.mesh, ...change } }, before, { meshId: "m2" });
    expect(meshed({ sizing: { preset: "mechanical", fineness: 7 } })).toEqual(["Mesh: fineness 5, now 7"]);
    expect(
      meshed({ sizing: { preset: "custom", fineness: 5, minSize: mm(1), curvature: false, curvatureAngle: 10, growth: 1.3, proximity: false, cellsAcross: 2, algorithm: "frontal" } }),
    ).toEqual([
      "Mesh: preset Mechanical, now Custom; minimum size by the preset, now 1 mm; curvature capture on, now off; " +
        "curvature angle by the preset, now 10°; growth by the preset, now 1.3; proximity capture on, now off; " +
        "elements across a gap 1, now 2; volume algorithm Program controlled, now Frontal",
    ]);
    expect(meshed({ size: mm(4), order: 1 })).toEqual(["Mesh: size by fineness, now 4 mm; element order second, now first"]);
    expect(meshed({ method: "tetrahedra", repair: { mode: "off" } })).toEqual([
      "Mesh: method Automatic, now Tetrahedra only; repair automatic, now off",
    ]);
    expect(meshed({ repair: { mode: "automatic", targetSicn: 0.05, targetEdgeRatio: 20 } })).toEqual([
      "Mesh: repair automatic, now automatic to SICN 0.05 and edge ratio 20",
    ]);
    expect(meshed({ throughThickness: 3, blocks: false })).toEqual(["Mesh: elements through the thickness 2, now 3; blocks on, now off"]);
    expect(meshed({ sizing: { preset: "mechanical", fineness: 5 } }, base)).toEqual([
      "Mesh: sized by the global size alone, now fineness and presets",
    ]);

    const local = { id: "local-1", name: "Hole", scope: "faces" as const, tags: [2], size: mm(1) };
    const centre = { x: mm(0), y: mm(0), z: mm(0) };
    expect(
      meshed({
        local: [local],
        divisions: [{ id: "divisions-1", name: "Rim", tags: [3], count: 8 }],
        regions: [{ id: "region-1", name: "Corner", shape: "sphere", centre, radius: mm(5), size: mm(1) }],
        gaps: [{ id: "gap-1", name: "Slot", faces: [1, 2], cellsAcross: 2 }],
        bodyMethods: [{ id: "method-1", name: "Plate", tags: [1], method: "swept" }],
      }),
    ).toEqual([
      'Added local size "Hole", 1 mm',
      'Added edge divisions "Rim"',
      'Added mesh region "Corner"',
      'Added gap refinement "Slot"',
      'Added mesh method "Plate"',
    ]);
    const held = { ...sized, mesh: { ...sized.mesh, local: [local] } };
    expect(meshed({ local: [{ ...local, size: mm(0.5) }] }, held)).toEqual(['Changed local size "Hole": 1 mm, now 0.5 mm']);
    // The same size on another face, or held hard, is another mesh.
    expect(meshed({ local: [{ ...local, tags: [1] }] }, held)).toEqual(['Changed local size "Hole"']);
    expect(meshed({ local: [{ ...local, behaviour: "hard" }] }, held)).toEqual(['Changed local size "Hole"']);

    expect(meshed({})).toEqual(["Mesh: made again with the same settings"]);
    expect(listed({ mesh: { ...sized.mesh, name: "Fine" } }, sized)).toEqual(["Mesh: Mesh 1, now Fine"]);
  });

  it("names the preparation, the bonds' detection, the stress-free temperature and the bodies' names (M24.32)", () => {
    const names = new Map([["p1", "Preparation 1 · As imported"], ["p2", "Preparation 2 · Defeature"]]);
    const detection = (preparationId: string, tolerance: number) => ({ tolerance: { value: tolerance, unit: "mm" }, preparationId, redetected: false });
    const bonded: SimulationSpec = { ...base, bonds: [{ faces: [1, 2], status: "detected" }], bondDetection: detection("p1", 0.1) };
    const moved = (preparationId: string, meshId = "m2") =>
      runChanges(run({ spec: bonded }), run({ id: "r2", number: 2, meshId, spec: { ...bonded, bondDetection: detection(preparationId, 0.1) } }), (id) => names.get(id));
    expect(moved("p2")).toEqual([
      "Preparation: Preparation 1 · As imported, now Preparation 2 · Defeature",
      "Mesh: made again with the same settings",
    ]);
    // A copy of an example names the example's preparation, which is none of its own geometry's.
    expect(moved("p9")).toEqual(["Mesh: made again with the same settings"]);
    expect(moved("p2", "m1")).toEqual([]);

    expect(listed({ bondDetection: detection("p1", 0.2) }, bonded)).toEqual(["Bond detection tolerance: 0.1 mm, now 0.2 mm"]);
    expect(listed({ bonds: [{ faces: [1, 2], status: "removed" }] }, bonded)).toEqual(["Changed the bonds between bodies"]);
    // One body has no bond, so nothing is tied within the tolerance.
    expect(listed({ bonds: [], bondDetection: detection("p1", 0.2) }, { ...bonded, bonds: [] })).toEqual([]);

    const celsius = (value: number) => ({ value, unit: "°C" });
    const stress: SimulationSpec = { ...base, analysis: "thermal_stress", stressFreeTemperature: celsius(20) };
    expect(listed({ stressFreeTemperature: celsius(25) }, stress)).toEqual(["Stress-free temperature: 20 °C, now 25 °C"]);

    expect(listed({ bodies: [{ tag: 1, material: null, name: "Flange" }] })).toEqual(["Changed the names of bodies"]);
    expect(listed({ bodies: [{ tag: 1, material: "material-1" }] })).toEqual(["Changed which material each body has"]);
  });

  it("names a coordinate system that changed, and an item that was suppressed (M24.32)", () => {
    const zero = { value: 0, unit: "mm" };
    const system = {
      id: "system-1",
      type: "cartesian" as const,
      name: "Tilted",
      origin: { x: zero, y: zero, z: zero },
      xDirection: { x: 1, y: 0, z: 0 },
      xyDirection: { x: 0, y: 1, z: 0 },
    };
    expect(listed({ coordinateSystems: [system] })).toEqual(['Added coordinate system "Tilted"']);
    expect(listed({ coordinateSystems: [{ ...system, xDirection: { x: 1, y: 1, z: 0 } }] }, { ...base, coordinateSystems: [system] })).toEqual([
      'Changed coordinate system "Tilted"',
    ]);
    expect(listed({ loads: base.loads.map((load) => ({ ...load, suppressed: true })) })).toEqual(['Changed load "Top"']);
  });

  it("says nothing for what is neither solved nor reported (M24.32)", () => {
    // A body's colour, the saved selections and which of them scopes an item, and an item turned
    // back on.
    expect(
      listed({
        bodies: [{ tag: 1, material: null, colour: "#c0504d" }],
        selections: [{ id: "selection-1", name: "Ends", entity: "faces", tags: [2] }] as SimulationSpec["selections"],
        loads: base.loads.map((load) => ({ ...load, selection: "selection-1", suppressed: false })) as SimulationSpec["loads"],
      }),
    ).toEqual([]);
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
    // A free body's is its first mode that deforms it, named by its number (M22.33).
    const free = { frequencies: [-0.0021, 0, 0.0008, 0.001, 0.002, 0.004, 14632.4, 15210], rigidModes: { expected: 6, found: 6 } };
    expect(runMaxima(run({ result: { nodes: 7108, ...free, software: { calculix: "2.21" } } }), units)).toEqual([
      { label: "First frequency, mode 7", value: "14630 Hz" },
    ]);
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
