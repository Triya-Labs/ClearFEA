// SPDX-License-Identifier: AGPL-3.0-or-later
// A setup carried onto a preparation that scales the model (M20.55, ADR-311): places and sizes on
// the model scaled with it, displacements and formulas in x, y and z kept and recorded, and every
// other value left as typed.
import { describe, expect, it } from "vitest";
import simulationSchema from "../schemas/simulation.schema.json";
import {
  checkSimulationSpec,
  keepAsTyped,
  keptAcrossScale,
  keptKeyOf,
  keptText,
  recipeScale,
  runSpec,
  type SimulationSpec,
  scaledNumber,
  scaledSetupChecks,
  scaleSetup,
  validateSimulationSpec,
} from "../src";

const mm = (value: number) => ({ value, unit: "mm" });
const at = (x: number, y: number, z: number) => ({ x: mm(x), y: mm(y), z: mm(z) });

/** A setup with a value of every kind a scale can meet. */
function setup(): SimulationSpec {
  const mesh = {
    id: "mesh-1",
    name: "Coarse",
    size: mm(10),
    order: 2 as const,
    sizing: { preset: "custom" as const, fineness: 5, minSize: mm(0.5) },
    local: [
      { id: "local-1", name: "Hole", scope: "faces" as const, tags: [3], size: mm(2) },
      { id: "local-2", name: "Corners", scope: "vertices" as const, tags: [], points: [at(0, 0, 0), at(100, 0, 0)], size: mm(1) },
    ],
    regions: [
      { id: "region-1", name: "Ball", shape: "sphere" as const, centre: at(50, 10, 0), radius: mm(5), size: mm(1.5) },
      { id: "region-2", name: "Box", shape: "box" as const, centre: at(0, 0, 0), extents: at(20, 20, 4), size: null },
    ],
  };
  return {
    version: 1,
    analysis: "linear_static",
    geometryId: "g",
    bodies: [{ tag: 1, material: "steel" }],
    materials: [{ id: "steel", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3, density: { value: 7850, unit: "kg/m³" } }],
    supports: [
      { id: "fixed", type: "fixed", name: "Clamp", faces: [1] },
      { id: "moved", type: "displacement", name: "Pulled", faces: [2], x: mm(0.2), y: "free", z: mm(0) },
      { id: "held", type: "displacement", name: "Held", faces: [4], x: mm(0), y: null, z: "free" },
    ],
    loads: [
      { id: "remote", type: "remote", name: "Arm", faces: [2], point: at(254, 0, 12.7), force: { x: null, y: { value: -1, unit: "kN" }, z: null }, moment: { x: null, y: null, z: { value: 5, unit: "N·m" } } },
      { id: "water", type: "hydrostatic", name: "Water", faces: [5], fluidDensity: { value: 1000, unit: "kg/m³" }, gravity: { x: null, y: null, z: { value: -1, unit: "g" } }, freeSurface: { x: null, y: null, z: mm(80) } },
      { id: "spin", type: "centrifugal", name: "Spin", angularVelocity: { value: 100, unit: "rad/s" }, axisPoint: at(10, 0, 0), axisDirection: { x: 0, y: 0, z: 1 } },
      { id: "p", type: "pressure", name: "Pressure", faces: [6], magnitude: { value: 2, unit: "MPa" } },
      { id: "line", type: "line", name: "Line", edges: [3], x: { value: 1, unit: "N/mm" }, y: null, z: null },
      { id: "depth", type: "pressure_formula", name: "Depth", faces: [7], formula: { expression: "9810 * (0.08 - z)", lengthUnit: "m", unit: "Pa" } },
      { id: "flat", type: "pressure_formula", name: "Flat", faces: [8], formula: { expression: "2 * pi", lengthUnit: "mm", unit: "kPa" } },
    ],
    mesh,
    meshes: [mesh, { id: "mesh-2", name: "Fine", size: mm(4) }],
    coordinateSystems: [{ id: "cs", type: "cartesian", name: "Nozzle", origin: at(30, 40, 0), xDirection: { x: 1, y: 0, z: 0 }, xyDirection: { x: 0, y: 1, z: 0 } }],
    classificationLines: [
      {
        id: "scl",
        name: "SCL 1",
        start: at(10, 0, 0),
        end: at(12, 0, 0),
        samples: 47,
        method: "asme",
        coordinateSystem: null,
        membrane: null,
        bending: null,
        peak: null,
        allowable: null,
        yieldStrength: null,
      },
    ],
  } as unknown as SimulationSpec;
}

describe("the factor of a preparation", () => {
  it("is the product of its recipe's scale steps, 1 for none", () => {
    expect(recipeScale(null)).toBe(1);
    expect(recipeScale({ version: 1, steps: [] })).toBe(1);
    expect(recipeScale({ version: 1, steps: [{ id: "s", kind: "split", body: 1 }] })).toBe(1);
    expect(
      recipeScale({
        version: 1,
        steps: [
          { id: "scale-1", kind: "scale", factor: 25.4 },
          { id: "suppress-1", kind: "suppress_body", bodies: [] },
          { id: "scale-2", kind: "scale", factor: 2 },
        ],
      }),
    ).toBeCloseTo(50.8, 12);
  });
});

describe("a number times the factor", () => {
  it("drops the product's last-bit noise, so a scale and its inverse give the number typed back", () => {
    expect(scaledNumber(0.1, 25.4)).toBe(2.54);
    expect(scaledNumber(2540, 1 / 25.4)).toBe(100);
    expect(scaledNumber(scaledNumber(12.7, 1 / 25.4), 25.4)).toBe(12.7);
    expect(scaledNumber(3, 1 / 3)).toBe(1);
    expect(scaledNumber(0, 1000)).toBe(0);
    expect(scaledNumber(-7, 2)).toBe(-14);
  });

  it("keeps a number's own digits", () => {
    expect(scaledNumber(100, 1 / 25.4)).toBeCloseTo(3.937007874015748, 12);
    expect(scaledNumber(1.23456789012, 2)).toBe(2.46913578024);
  });
});

describe("a setup carried across a scale", () => {
  it("scales every place and size on the model and lists each, as it was and as it becomes", () => {
    const { spec, scaled } = scaleSetup(setup(), 25.4);
    expect(scaled.map((v) => [v.key, v.kind])).toEqual([
      ["load:remote:point", "place"],
      ["load:water:freeSurface", "place"],
      ["load:spin:axisPoint", "place"],
      ["coordinateSystem:cs:origin", "place"],
      ["classificationLine:scl:start", "place"],
      ["classificationLine:scl:end", "place"],
      ["mesh:mesh-1:size", "size"],
      ["mesh:mesh-1:minSize", "size"],
      ["localSize:mesh-1/local-1:size", "size"],
      ["localSize:mesh-1/local-2:size", "size"],
      ["localSize:mesh-1/local-2:vertex:0", "place"],
      ["localSize:mesh-1/local-2:vertex:1", "place"],
      ["region:mesh-1/region-1:centre", "place"],
      ["region:mesh-1/region-1:radius", "place"],
      ["region:mesh-1/region-1:size", "size"],
      ["region:mesh-1/region-2:centre", "place"],
      ["region:mesh-1/region-2:extents", "place"],
      ["mesh:mesh-2:size", "size"],
    ]);
    const arm = scaled[0];
    expect(arm).toMatchObject({ name: "Arm", what: "its point", was: at(254, 0, 12.7), becomes: at(6451.6, 0, 322.58) });
    expect(scaled.find((v) => v.key === "mesh:mesh-2:size")).toMatchObject({ name: "Fine", was: mm(4), becomes: mm(101.6) });

    const load = <T extends SimulationSpec["loads"][number]["type"]>(type: T) =>
      spec.loads.find((l) => l.type === type) as Extract<SimulationSpec["loads"][number], { type: T }>;
    expect(load("remote").point).toEqual(at(6451.6, 0, 322.58));
    expect(load("hydrostatic").freeSurface).toEqual({ x: null, y: null, z: mm(2032) });
    expect(load("centrifugal").axisPoint).toEqual(at(254, 0, 0));
    expect(spec.coordinateSystems?.[0]?.origin).toEqual(at(762, 1016, 0));
    expect(spec.classificationLines?.[0]).toMatchObject({ start: at(254, 0, 0), end: at(304.8, 0, 0) });
    expect(spec.meshes?.[0]).toMatchObject({
      size: mm(254),
      sizing: { preset: "custom", fineness: 5, minSize: mm(12.7) },
      local: [{ size: mm(50.8) }, { size: mm(25.4), points: [at(0, 0, 0), at(2540, 0, 0)] }],
      regions: [
        { centre: at(1270, 254, 0), radius: mm(127), size: mm(38.1) },
        { centre: at(0, 0, 0), extents: at(508, 508, 101.6), size: null },
      ],
    });
    // The mesh a run uses is the chosen named mesh, scaled alike and listed once.
    expect(spec.mesh).toEqual(spec.meshes?.[0]);
  });

  it("scales the vertices a force acts on, and keeps an acceleration, a heat flow and a frequency range as typed (M21.9)", () => {
    const before: SimulationSpec = {
      ...setup(),
      loads: [
        { id: "corners", type: "force", name: "Corners", faces: [], points: [at(100, 0, 10), at(100, 20, 10)], x: null, y: { value: -1, unit: "kN" }, z: null },
        { id: "edge", type: "force", name: "Edge", faces: [], edges: [4], x: { value: 1, unit: "kN" }, y: null, z: null },
        { id: "frame", type: "acceleration", name: "Frame", x: { value: 150, unit: "g" }, y: null, z: null },
        { id: "heater", type: "heat_flow", name: "Heater", faces: [6], flow: { value: 25, unit: "W" }, suppressed: true },
      ],
      frequencyRange: { lower: { value: 500, unit: "Hz" }, upper: { value: 20, unit: "kHz" } },
      outputRequests: { stress: true, strain: false, reactions: true, errorEstimate: true },
    };
    const { spec, scaled } = scaleSetup(before, 25.4);
    expect(scaled.filter((v) => v.key.startsWith("load:"))).toEqual([
      { key: "load:corners:vertex:0", name: "Corners", what: "the position of its vertex 1", kind: "place", was: at(100, 0, 10), becomes: at(2540, 0, 254) },
      { key: "load:corners:vertex:1", name: "Corners", what: "the position of its vertex 2", kind: "place", was: at(100, 20, 10), becomes: at(2540, 508, 254) },
    ]);
    const [corners, ...rest] = spec.loads;
    expect(corners).toEqual({ ...before.loads[0], points: [at(2540, 0, 254), at(2540, 508, 254)] });
    expect(rest).toEqual(before.loads.slice(1));
    expect(spec.frequencyRange).toEqual(before.frequencyRange);
    expect(spec.outputRequests).toEqual(before.outputRequests);
  });

  it("leaves every physical quantity, direction, tag and name as typed", () => {
    const before = setup();
    const { spec } = scaleSetup(before, 25.4);
    expect(spec.materials).toEqual(before.materials);
    expect(spec.supports).toEqual(before.supports);
    expect(spec.bodies).toEqual(before.bodies);
    const pick = (s: SimulationSpec) =>
      s.loads.map((l) => {
        const { point: _p, freeSurface: _f, axisPoint: _a, ...rest } = l as unknown as Record<string, unknown>;
        return rest;
      });
    expect(pick(spec)).toEqual(pick(before));
    expect(spec.coordinateSystems?.[0]).toMatchObject({ xDirection: { x: 1, y: 0, z: 0 }, xyDirection: { x: 0, y: 1, z: 0 } });
    expect(spec.classificationLines?.[0]).toMatchObject({ samples: 47, allowable: null });
  });

  it("keeps a displacement and a formula in x, y and z, and records each with the factor", () => {
    const { spec, kept } = scaleSetup(setup(), 25.4);
    expect(kept.map((k) => [k.key, k.name, k.factor])).toEqual([
      ["support:moved:displacement", "Pulled", 25.4],
      ["load:depth:formula", "Depth", 25.4],
    ]);
    // A displacement of zero holds and a formula without x, y or z is the same everywhere: neither changes with the size.
    expect(spec.scaledSetup).toEqual({
      kept: [
        { key: "support:moved:displacement", factor: 25.4, value: { x: mm(0.2), y: "free", z: mm(0) } },
        { key: "load:depth:formula", factor: 25.4, value: { expression: "9810 * (0.08 - z)", lengthUnit: "m", unit: "Pa" } },
      ],
    });
    expect(keptAcrossScale(spec).map((k) => k.key)).toEqual(["support:moved:displacement", "load:depth:formula"]);
  });

  it("keeps the temperatures by formula of a thermal stress setup", () => {
    const thermal = {
      ...setup(),
      analysis: "thermal_stress",
      temperatureField: { type: "formula", formula: { expression: "20 + 0.5 * x", lengthUnit: "mm", unit: "°C" } },
    } as SimulationSpec;
    const { kept } = scaleSetup(thermal, 2);
    expect(kept.map((k) => [k.key, k.name, k.what])).toContainEqual(["temperatureField:formula", "The temperatures by formula", "its formula in x, y and z"]);
  });

  it("changes nothing at a factor of 1", () => {
    const before = setup();
    const out = scaleSetup(before, 1);
    expect(out.spec).toBe(before);
    expect(out.scaled).toEqual([]);
    expect(out.kept).toEqual([]);
  });

  it("refuses a factor that is no factor", () => {
    expect(() => scaleSetup(setup(), 0)).toThrow();
    expect(() => scaleSetup(setup(), Number.NaN)).toThrow();
  });

  it("gives the setup typed back when scaled back, and drops what is right again", () => {
    const there = scaleSetup(setup(), 25.4).spec;
    const back = scaleSetup(there, 1 / 25.4);
    expect(back.spec).toEqual(setup());
    expect(back.kept).toEqual([]);
    expect(back.spec.scaledSetup).toBeUndefined();
  });

  it("scales a kept value's factor on across a second scale, and starts one typed since at this scale", () => {
    const once = scaleSetup(setup(), 25.4).spec;
    // The user types the displacement again on the scaled model; the formula is left.
    const retyped = {
      ...once,
      supports: once.supports.map((s) => (s.id === "moved" ? { ...s, x: mm(5) } : s)),
    } as SimulationSpec;
    expect(keptAcrossScale(retyped).map((k) => k.key)).toEqual(["load:depth:formula"]);
    const twice = scaleSetup(retyped, 2);
    expect(twice.spec.scaledSetup?.kept.map((k) => [k.key, k.factor])).toEqual([
      ["support:moved:displacement", 2],
      ["load:depth:formula", 50.8],
    ]);
  });

  it("no longer lists a kept value once it is changed or gone", () => {
    const { spec } = scaleSetup(setup(), 25.4);
    const changed = {
      ...spec,
      loads: spec.loads.map((l) => (l.type === "pressure_formula" && l.id === "depth" ? { ...l, formula: { ...l.formula, expression: "9810 * (2.032 - z)" } } : l)),
    } as SimulationSpec;
    expect(keptAcrossScale(changed).map((k) => k.key)).toEqual(["support:moved:displacement"]);
    const gone = { ...spec, supports: spec.supports.filter((s) => s.id !== "moved") } as SimulationSpec;
    expect(keptAcrossScale(gone).map((k) => k.key)).toEqual(["load:depth:formula"]);
    // Key order does not make a value another.
    const reordered = {
      ...spec,
      loads: spec.loads.map((l) => (l.id === "depth" && l.type === "pressure_formula" ? { ...l, formula: { unit: "Pa", lengthUnit: "m", expression: "9810 * (0.08 - z)" } } : l)),
    } as SimulationSpec;
    expect(keptAcrossScale(reordered)).toHaveLength(2);
  });

  it("scales the one mesh of a setup saved before named meshes, listed as Mesh 1", () => {
    const { meshes: _m, ...old } = setup();
    const { spec, scaled } = scaleSetup({ ...old, mesh: { size: mm(3) } } as SimulationSpec, 10);
    expect(spec.mesh).toEqual({ size: mm(30) });
    expect(scaled.filter((v) => v.key.startsWith("mesh:"))).toEqual([
      { key: "mesh:mesh-1:size", name: "Mesh 1", what: "its element size", kind: "size", was: mm(3), becomes: mm(30) },
    ]);
  });

  it("leaves a mesh size given by fineness and an empty point alone", () => {
    const s = setup();
    const empty = {
      ...s,
      mesh: { size: null, sizing: { preset: "mechanical", fineness: 5 } },
      meshes: undefined,
      loads: [{ id: "remote", type: "remote", name: "Arm", faces: [2], point: { x: null, y: null, z: null }, force: { x: null, y: null, z: null }, moment: { x: null, y: null, z: null } }],
      coordinateSystems: undefined,
      classificationLines: undefined,
    } as unknown as SimulationSpec;
    expect(scaleSetup(empty, 25.4).scaled).toEqual([]);
  });

  it("is a valid setup, and a run's frozen setup leaves the record out", () => {
    const { spec } = scaleSetup(setup(), 25.4);
    const valid = validateSimulationSpec(spec);
    expect(valid.ok ? [] : valid.errors).toEqual([]);
    expect(checkSimulationSpec(spec).filter((p) => /scaledSetup/.test(p))).toEqual([]);
    expect(runSpec(spec).scaledSetup).toBeUndefined();
  });
});

describe("the Warnings before a run on what a scale kept (ADR-311 item 6)", () => {
  it("names each kept value with its value and the factor, as long as it is the value carried", () => {
    const { spec } = scaleSetup(setup(), 25.4);
    expect(scaledSetupChecks(spec)).toEqual([
      {
        item: "moved",
        id: "scaled:support:moved:displacement:25.4",
        severity: "warning",
        message:
          "Pulled: its displacement (x 0.2 mm, y free, z 0 mm) was typed before the model was scaled by 25.4, and is kept as typed. Check that it is right for the scaled model: change it if it is not, or keep it as typed if it is.",
      },
      {
        item: "depth",
        id: "scaled:load:depth:formula:25.4",
        severity: "warning",
        message:
          "Depth: its formula in x, y and z (9810 * (0.08 - z), with x, y and z in m) was typed before the model was scaled by 25.4, and is kept as typed. Check that it is right for the scaled model: change it if it is not, or keep it as typed if it is.",
      },
    ]);
    // Typed again: no Warning for it. Scaled again: a new id, so an acknowledgement of the first scale does not stand.
    const retyped = { ...spec, supports: spec.supports.map((s) => (s.id === "moved" ? { ...s, x: mm(5) } : s)) } as SimulationSpec;
    expect(scaledSetupChecks(retyped).map((c) => c.id)).toEqual(["scaled:load:depth:formula:25.4"]);
    expect(scaledSetupChecks(scaleSetup(retyped, 2).spec).map((c) => c.id)).toEqual([
      "scaled:support:moved:displacement:2",
      "scaled:load:depth:formula:50.8",
    ]);
    // Scaled back to the size it was typed on: nothing to ask.
    expect(scaledSetupChecks(scaleSetup(spec, 1 / 25.4).spec)).toEqual([]);
    expect(scaledSetupChecks(setup())).toEqual([]);
  });

  it("asks again for the same value typed again, and ends once the user keeps it as typed", () => {
    const { spec } = scaleSetup(setup(), 25.4);
    const withX = (s: SimulationSpec, x: unknown) => ({ ...s, supports: s.supports.map((p) => (p.id === "moved" ? { ...p, x } : p)) }) as SimulationSpec;
    const ids = (s: SimulationSpec) => scaledSetupChecks(s).map((c) => c.id);
    // The same number typed again cannot be told from the value carried, nor one changed and typed back.
    expect(ids(withX(spec, mm(0.2)))).toEqual(["scaled:support:moved:displacement:25.4", "scaled:load:depth:formula:25.4"]);
    expect(ids(withX(withX(spec, mm(0.3)), mm(0.2)))).toEqual(["scaled:support:moved:displacement:25.4", "scaled:load:depth:formula:25.4"]);
    // Kept as typed: that Warning ends, the other stands, and the value is the value carried.
    const [moved] = scaledSetupChecks(spec);
    expect(keptKeyOf(`${moved?.id}@0a1b2c3d`)).toBe("support:moved:displacement");
    expect(keptKeyOf(moved?.id ?? "")).toBe("support:moved:displacement");
    expect(keptKeyOf("m1:proximity")).toBeNull();
    const kept = keepAsTyped(spec, "support:moved:displacement");
    expect(ids(kept)).toEqual(["scaled:load:depth:formula:25.4"]);
    expect(kept.supports).toEqual(spec.supports);
    const both = keepAsTyped(kept, "load:depth:formula");
    expect(ids(both)).toEqual([]);
    expect(both.scaledSetup).toBeUndefined();
    expect(validateSimulationSpec(both).ok).toBe(validateSimulationSpec(spec).ok);
    // A later scale keeps it again, asked about at that scale's factor alone.
    expect(ids(scaleSetup(both, 2).spec)).toEqual(["scaled:support:moved:displacement:2", "scaled:load:depth:formula:2"]);
  });

  it("puts the temperatures by formula under the analysis", () => {
    const thermal = {
      ...setup(),
      analysis: "thermal_stress",
      temperatureField: { type: "formula", formula: { expression: "20 + 0.5 * x", lengthUnit: "mm", unit: "°C" } },
    } as SimulationSpec;
    const check = scaledSetupChecks(scaleSetup(thermal, 2).spec).find((c) => c.id.startsWith("scaled:temperatureField"));
    expect(check?.item).toBe("analysis");
    expect(check?.message).toMatch(/^The temperatures by formula: its formula in x, y and z \(20 \+ 0\.5 \* x, with x, y and z in mm\)/);
  });

  it("asks only about what the analysis reads, and keeps the rest for a switch back", () => {
    const thermal = {
      ...setup(),
      analysis: "thermal_stress",
      temperatureField: { type: "formula", formula: { expression: "20 + 0.5 * x", lengthUnit: "mm", unit: "°C" } },
    } as SimulationSpec;
    const scaled = scaleSetup(thermal, 2).spec;
    // Switched to a static analysis, the temperature field stays in the setup but is not solved.
    const asStatic = { ...scaled, analysis: "linear_static" } as SimulationSpec;
    expect(keptAcrossScale(asStatic).map((k) => k.key)).toContain("temperatureField:formula");
    expect(scaledSetupChecks(asStatic).map((c) => c.id)).toEqual(["scaled:support:moved:displacement:2", "scaled:load:depth:formula:2"]);
    // A modal analysis takes no load, and refuses a moving displacement itself.
    expect(scaledSetupChecks({ ...scaled, analysis: "modal" } as SimulationSpec)).toEqual([]);
    expect(scaledSetupChecks({ ...asStatic, analysis: "thermal_stress" } as SimulationSpec)).toHaveLength(3);
  });

  it("says a value in words", () => {
    expect(keptText({ x: mm(0.1), y: "free", z: null })).toBe("x 0.1 mm, y free");
    expect(keptText({ expression: "2 * x", lengthUnit: "in", unit: "psi" })).toBe("2 * x, with x, y and z in in");
  });
});

/**
 * Every value of the setup that carries a unit, or a plain number that could hold a length, read
 * from the schema and sorted as ADR-311's table sorts it, so that a field added later cannot pass a
 * scale unsorted: a new one fails here until scaleSetup and the table say what a scale does to it.
 */
describe("every typed value of the setup is sorted for a scale", () => {
  type Sorting = "place" | "size" | "kept" | "not carried" | "physical" | "no length";
  const SORTED: Record<string, Sorting> = {
    // (a) places on the model, scaled (scaleSetup)
    "RemoteLoad.point": "place",
    "HydrostaticLoad.freeSurface": "place",
    "CentrifugalLoad.axisPoint": "place",
    "ForceLoad.points": "place",
    "CoordinateSystem.origin": "place",
    "ClassificationLine.start": "place",
    "ClassificationLine.end": "place",
    "LocalMeshSize.points": "place",
    "MeshRegion.centre": "place",
    "MeshRegion.radius": "place",
    "MeshRegion.extents": "place",
    // (b) sizes that follow the model, scaled
    "MeshSettings.size": "size",
    "MeshSizing.minSize": "size",
    "LocalMeshSize.size": "size",
    "MeshRegion.size": "size",
    // (c) kept as typed, recorded, asked about before a run
    "PrescribedDisplacement.x": "kept",
    "PrescribedDisplacement.y": "kept",
    "PrescribedDisplacement.z": "kept",
    "PressureFormulaLoad.formula": "kept",
    "TemperatureField.formula": "kept",
    // not carried: the new preparation's own (remap.ts: bonds from its candidates, fingerprints from its topology)
    "BondDetection.tolerance": "not carried",
    "Bond.area": "not carried",
    "Bond.gap": "not carried",
    "Bond.overlap": "not carried",
    "EntityFingerprint.size": "not carried",
    // physical quantities: their number does not depend on the model's size
    "IsotropicMaterial.youngsModulus": "physical",
    "IsotropicMaterial.density": "physical",
    "IsotropicMaterial.thermalExpansion": "physical",
    "IsotropicMaterial.thermalConductivity": "physical",
    "IsotropicMaterial.youngsModulusTable": "physical",
    "IsotropicMaterial.poissonsRatioTable": "physical",
    "IsotropicMaterial.thermalExpansionTable": "physical",
    "IsotropicMaterial.thermalConductivityTable": "physical",
    "IsotropicMaterial.yieldStrength": "physical",
    "IsotropicMaterial.tensileStrength": "physical",
    "ElasticSupport.stiffness": "physical",
    "PressureLoad.magnitude": "physical",
    "ForceLoad.x": "physical",
    "ForceLoad.y": "physical",
    "ForceLoad.z": "physical",
    "RemoteLoad.force": "physical",
    "RemoteLoad.moment": "physical",
    "HydrostaticLoad.fluidDensity": "physical",
    "HydrostaticLoad.gravity": "physical",
    "BearingLoad.x": "physical",
    "BearingLoad.y": "physical",
    "BearingLoad.z": "physical",
    "LineLoad.x": "physical",
    "LineLoad.y": "physical",
    "LineLoad.z": "physical",
    "GravityLoad.x": "physical",
    "GravityLoad.y": "physical",
    "GravityLoad.z": "physical",
    "AccelerationLoad.x": "physical",
    "AccelerationLoad.y": "physical",
    "AccelerationLoad.z": "physical",
    "CentrifugalLoad.angularVelocity": "physical",
    "TemperatureLoad.change": "physical",
    "FixedTemperatureLoad.temperature": "physical",
    "HeatFluxLoad.flux": "physical",
    "ConvectionLoad.coefficient": "physical",
    "ConvectionLoad.ambientTemperature": "physical",
    "RadiationLoad.ambientTemperature": "physical",
    "HeatGenerationLoad.power": "physical",
    "HeatFlowLoad.flow": "physical",
    "FrequencyRange.lower": "physical",
    "FrequencyRange.upper": "physical",
    "SimulationSpec.stressFreeTemperature": "physical",
    "ClassificationLine.allowable": "physical",
    "ClassificationLine.yieldStrength": "physical",
    // plain numbers without a length: directions, angles, ratios
    "AxisDirection.x": "no length",
    "AxisDirection.y": "no length",
    "AxisDirection.z": "no length",
    "MeshSizing.curvatureAngle": "no length",
    "MeshSizing.growth": "no length",
    "MeshRepair.targetSicn": "no length",
    "MeshRepair.targetEdgeRatio": "no length",
    // a load combination's factor on a load case's results (M21.4, ADR-317)
    "LoadCombinationTerm.factor": "no length",
  };
  const TYPED = new Set(["Quantity", "OptionalQuantity", "AxisPoint", "Components", "Formula", "DisplacementComponent", "PropertyTable", "ExpansionTable"]);
  const defs = (simulationSchema as unknown as { $defs: Record<string, Record<string, unknown>> }).$defs;
  const refsOf = (node: unknown): string[] => {
    if (node === null || typeof node !== "object") return [];
    const n = node as Record<string, unknown>;
    const own = typeof n.$ref === "string" ? [n.$ref.split("/").at(-1) as string] : [];
    const variants = ["oneOf", "anyOf", "allOf"].flatMap((k) => (Array.isArray(n[k]) ? (n[k] as unknown[]).flatMap(refsOf) : []));
    return [...own, ...variants, ...refsOf(n.items)];
  };
  /** Def.property of every value with a unit or a plain number, reachable from SimulationSpec. */
  const typedValues = (): string[] => {
    const found: string[] = [];
    const seen = new Set<string>();
    const walk = (name: string) => {
      if (seen.has(name) || TYPED.has(name)) return;
      seen.add(name);
      const def = defs[name] ?? {};
      for (const variant of [...((def.oneOf as unknown[]) ?? []), ...((def.anyOf as unknown[]) ?? [])]) for (const r of refsOf(variant)) walk(r);
      for (const [key, sub] of Object.entries((def.properties ?? {}) as Record<string, unknown>)) {
        const refs = refsOf(sub);
        const type = (sub as { type?: unknown }).type;
        const number = type === "number" || (Array.isArray(type) && type.includes("number"));
        if (refs.some((r) => TYPED.has(r)) || (number && refs.length === 0)) found.push(`${name}.${key}`);
        for (const r of refs) walk(r);
      }
    };
    walk("SimulationSpec");
    return found.sort();
  };

  it("names each one, so a new field is sorted before it can meet a scale", () => {
    const unsorted = typedValues().filter((path) => !(path in SORTED));
    // A new value with a unit: sort it in scaledSetup.ts (place, size or kept) or here as physical,
    // and in ADR-311's table.
    expect(unsorted).toEqual([]);
    expect(Object.keys(SORTED).sort()).toEqual(typedValues());
  });
});
