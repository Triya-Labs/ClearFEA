// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AnalysisType,
  emptySimulationSpec,
  frozenBonds,
  type Load,
  type JobWait,
  type MeshView,
  preRunProblems,
  type RunView,
  type SimulationSpec,
  type Solver,
  specSolver,
  thermalBodyMessages,
} from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { simulationStatus } from "../src/layout/SimulationTree";
import { sameSetup } from "../src/setup/panelContract";
import {
  addFixedSupport,
  addLoad,
  addLocalSize,
  addMaterial,
  addNamedMesh,
  addPressure,
  addSupport,
  assignMaterial,
  bodyItem,
  chooseMesh,
  colourBody,
  deleteNamedMesh,
  densityOf,
  facesOf,
  localSizeMesh,
  meshIsCurrent,
  meshStatus,
  runStatus,
  removeItem,
  renameBody,
  renameNamedMesh,
  sameSpec,
  setAnalysis,
  setBondStatus,
  setupStatus,
  updateLoad,
  updateLocalSize,
  type ItemStatus,
  updateMaterial,
  updateNamedMesh,
  updateSupport,
} from "../src/setup/spec";

const topology = { bodies: [{ tag: 1 }], faces: [{ tag: 1 }, { tag: 2 }, { tag: 3 }] };

/** A comparison on no preparation's topology: neither side is given bonds a run would freeze. */
const unbonded = { topology: undefined, preparationId: null };

function empty(): SimulationSpec {
  return emptySimulationSpec("g1", topology);
}

/** A spec with every item complete. */
function complete(): SimulationSpec {
  let spec = addMaterial(empty()).spec;
  const [material] = spec.materials;
  if (!material) throw new Error("no material");
  spec = updateMaterial(spec, { ...material, youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 });
  spec = addFixedSupport(spec, [1]).spec;
  spec = addPressure(spec, [2, 3]).spec;
  const [load] = spec.loads;
  if (load?.type !== "pressure") throw new Error("no pressure");
  return updateLoad(spec, { ...load, magnitude: { value: 1, unit: "MPa" } });
}

/**
 * M2.3: a force, gravity and a centrifugal load; M2.4: a remote load; M2.5: a hydrostatic pressure;
 * M2.7: a temperature change; each incomplete and complete.
 */
function loadCases(full: SimulationSpec): SimulationSpec[] {
  const n = (value: number) => ({ value, unit: "N" });
  const g = (value: number) => ({ value, unit: "g" });
  const mm = (value: number) => ({ value, unit: "mm" });
  const [material] = full.materials;
  if (!material) throw new Error("no material");
  const dense = { ...full, materials: [{ ...material, density: { value: 7850, unit: "kg/m³" } }] };
  const force = addLoad(full, "force", [2]).spec;
  const gravity = addLoad(full, "gravity", [2]).spec;
  const spin = addLoad(dense, "centrifugal", []).spec;
  const remote = addLoad(full, "remote", [2]).spec;
  const nm = (value: number) => ({ value, unit: "N·m" });
  const water = addLoad(full, "hydrostatic", [2]).spec;
  const expanding = { ...full, materials: [{ ...material, thermalExpansion: { value: 12e-6, unit: "1/°C" } }] };
  const heat = addLoad(full, "temperature", [2]).spec;
  const warm = { change: { value: 50, unit: "°C" } };
  const fluid = {
    fluidDensity: { value: 1, unit: "g/cm³" },
    gravity: { x: g(0), y: g(0), z: g(-1) },
    freeSurface: { x: mm(0), y: mm(0), z: mm(80) },
  };
  const last = (spec: SimulationSpec) => spec.loads.at(-1) as Load;
  const set = (spec: SimulationSpec, changes: object) => updateLoad(spec, { ...last(spec), ...changes } as Load);
  return [
    force,
    set(force, { x: n(1), y: n(0), z: n(0) }),
    set(force, { x: n(1), y: n(0), z: n(0), faces: [] }),
    gravity,
    set(gravity, { x: g(0), y: g(0), z: g(-1) }),
    { ...set(gravity, { x: g(0), y: g(0), z: g(-1) }), materials: dense.materials },
    spin,
    set(spin, { angularVelocity: { value: 10, unit: "rpm" }, axisPoint: { x: mm(0), y: mm(0), z: mm(0) } }),
    set(spin, {
      angularVelocity: { value: 10, unit: "rpm" },
      axisPoint: { x: mm(0), y: mm(0), z: mm(0) },
      axisDirection: { x: 0, y: 0, z: 1 },
    }),
    remote,
    set(remote, { point: { x: mm(0), y: mm(0), z: mm(50) }, force: { x: n(1), y: n(0), z: n(0) } }),
    set(remote, {
      point: { x: mm(0), y: mm(0), z: mm(50) },
      force: { x: n(1), y: n(0), z: n(0) },
      moment: { x: nm(0), y: nm(0), z: nm(3) },
    }),
    set(remote, {
      point: { x: mm(0), y: mm(0), z: mm(50) },
      force: { x: n(1), y: n(0), z: n(0) },
      moment: { x: nm(0), y: nm(0), z: nm(3) },
      faces: [],
    }),
    water,
    set(water, { ...fluid, fluidDensity: null }),
    set(water, fluid),
    set(water, { ...fluid, gravity: { x: g(0), y: g(0), z: g(0) } }),
    set(water, { ...fluid, faces: [] }),
    heat,
    set(heat, warm),
    { ...set(heat, warm), materials: expanding.materials },
    { ...set(heat, { change: { value: 50, unit: "1/°C" } }), materials: expanding.materials },
    addLoad({ ...set(heat, warm), materials: expanding.materials }, "temperature", []).spec,
  ];
}

function displacementCases(full: SimulationSpec): SimulationSpec[] {
  const added = addSupport(full, "displacement", [2]);
  const move = added.spec.supports.find((s) => s.id === added.id);
  if (move?.type !== "displacement") throw new Error("no displacement");
  const plane = addSupport(full, "frictionless", []).spec;
  return [
    added.spec,
    updateSupport(added.spec, { ...move, x: null }),
    updateSupport(added.spec, { ...move, y: { value: 0, unit: "mm" } }),
    { ...updateSupport(added.spec, { ...move, y: { value: 0, unit: "mm" } }), loads: [] },
    { ...updateSupport(added.spec, { ...move, y: { value: 0.2, unit: "mm" } }), loads: [] },
    plane,
  ];
}

describe("setup status marks", () => {
  it("agree with the pre-run list: every mark is complete exactly when nothing stops a run", () => {
    const allComplete = (spec: SimulationSpec) =>
      [...setupStatus(spec, topology).values()].every((status) => status.mark === "complete");
    const full = complete();
    const [material] = full.materials;
    const [support] = full.supports;
    const [load] = full.loads;
    if (!material || !support || load?.type !== "pressure") throw new Error("incomplete fixture");
    const cases: SimulationSpec[] = [
      empty(),
      full,
      addMaterial(empty()).spec,
      { ...full, mesh: { size: null } },
      { ...full, loads: [] },
      { ...full, supports: [{ ...support, faces: [] }] },
      { ...full, loads: [{ ...load, magnitude: null }] },
      { ...full, materials: [{ ...material, poissonsRatio: null }] },
      { ...full, bodies: [{ tag: 1, material: null }] },
      { ...full, supports: [{ ...support, faces: [9] }] },
      // M2.2: a prescribed displacement asks for every component and one value; one other
      // than zero stands in for a load.
      ...displacementCases(full),
      ...loadCases(full),
    ];
    for (const spec of cases) {
      expect(allComplete(spec)).toBe(preRunProblems(spec, topology).length === 0);
    }
  });

  it("marks an empty setup's groups incomplete and says what to add", () => {
    const status = setupStatus(empty(), topology);
    expect(status.get("materials")).toEqual({ mark: "incomplete", notes: ["Add a material."] });
    expect(status.get("supports")).toEqual({ mark: "incomplete", notes: ["Add a support."] });
    expect(status.get("loads")).toEqual({ mark: "incomplete", notes: ["Add a load."] });
  });

  it("marks a filled-in setup complete everywhere", () => {
    const status = setupStatus(complete(), topology);
    for (const key of ["materials", "supports", "loads", "material-1", "fixed-1", "pressure-1"]) {
      expect(status.get(key)).toEqual({ mark: "complete", notes: [] });
    }
  });

  it("names the missing values of a new item, and its group follows", () => {
    const { spec } = addPressure(complete(), []);
    const status = setupStatus(spec, topology);
    expect(status.get("pressure-2")).toEqual({
      mark: "incomplete",
      notes: ["Pick the faces the pressure acts on.", "Enter the pressure."],
    });
    expect(status.get("loads")?.mark).toBe("incomplete");
  });

  it("marks an item with a problem as an error, ahead of anything missing", () => {
    let spec = complete();
    const [material] = spec.materials;
    if (!material) throw new Error("no material");
    spec = updateMaterial(spec, { ...material, youngsModulus: { value: 0, unit: "GPa" }, poissonsRatio: null });
    spec = addFixedSupport(spec, [9]).spec;
    const status = setupStatus(spec, topology);
    expect(status.get("material-1")).toEqual({
      mark: "error",
      notes: ['Young\'s modulus of material "Material 1" must be greater than zero; it is 0 GPa.'],
    });
    expect(status.get("materials")?.mark).toBe("error");
    expect(status.get("fixed-2")?.mark).toBe("error");
    expect(status.get("supports")?.notes).toEqual([
      'Support "Fixed support 2" uses face 9, which the geometry does not have.',
    ]);
  });

  it("asks for a material on a body that has none, on the body and under Bodies (M4.1)", () => {
    const spec = assignMaterial(complete(), 1, null);
    const statuses = setupStatus(spec, topology);
    expect(statuses.get("bodies")).toEqual({ mark: "incomplete", notes: ["Pick a material for Body 1."] });
    expect(statuses.get("body:1")).toEqual({ mark: "incomplete", notes: ["Pick its material."] });
    expect(statuses.get("materials")?.mark).toBe("complete");
  });

  it("names bodies by their part names (M4.1)", () => {
    const two = {
      ...complete(),
      bodies: [
        { tag: 1, material: null },
        { tag: 2, material: null },
      ],
    };
    const named = { ...topology, bodies: [{ tag: 1, name: "Shell" }, { tag: 2 }] };
    expect(setupStatus(two, named).get("bodies")?.notes).toEqual(["Pick a material for Shell, Body 2."]);
    const none = { ...two, materials: [] };
    expect(setupStatus(none, named).get("body:2")?.notes).toEqual(["Add a material under Materials, then pick it here."]);
  });
});

describe("setup edits", () => {
  it("gives the first material to every body, but not later ones", () => {
    const first = addMaterial(empty());
    expect(first.id).toBe("material-1");
    expect(first.spec.bodies).toEqual([{ tag: 1, material: "material-1" }]);
    const second = addMaterial(first.spec);
    expect(second.id).toBe("material-2");
    expect(second.spec.bodies).toEqual([{ tag: 1, material: "material-1" }]);
  });

  it("adds each type of support with its own id, name and defaults", () => {
    let spec = addSupport(empty(), "displacement", [1]).spec;
    spec = addSupport(spec, "frictionless", [2]).spec;
    spec = addSupport(spec, "elastic", []).spec;
    expect(spec.supports).toEqual([
      { id: "displacement-1", type: "displacement", name: "Prescribed displacement 1", faces: [1], x: "free", y: "free", z: "free" },
      { id: "frictionless-1", type: "frictionless", name: "Frictionless support 1", faces: [2] },
      { id: "elastic-1", type: "elastic", name: "Elastic support 1", faces: [], stiffness: null },
    ]);
    const status = setupStatus(spec, topology);
    expect(status.get("displacement-1")).toEqual({
      mark: "incomplete",
      notes: ["Give at least one component a value; every one is free."],
    });
    expect(status.get("frictionless-1")).toEqual({ mark: "complete", notes: [] });
    expect(status.get("elastic-1")).toEqual({
      mark: "incomplete",
      notes: ["Pick the faces it supports.", "Enter the foundation stiffness."],
    });
  });

  it("adds a cylindrical support holding the radial direction only (M21.2)", () => {
    const spec = addSupport(empty(), "cylindrical", []).spec;
    expect(spec.supports).toEqual([
      {
        id: "cylindrical-1",
        type: "cylindrical",
        name: "Cylindrical support 1",
        faces: [],
        radial: "fixed",
        tangential: "free",
        axial: "free",
      },
    ]);
    expect(setupStatus(spec, topology).get("cylindrical-1")).toEqual({
      mark: "incomplete",
      notes: ["Pick the cylindrical faces it holds."],
    });
  });

  it("numbers new items with the smallest free number", () => {
    let spec = addFixedSupport(empty(), []).spec;
    spec = addFixedSupport(spec, []).spec;
    spec = removeItem(spec, "fixed-1");
    const again = addFixedSupport(spec, [2]);
    expect(again.id).toBe("fixed-1");
    expect(again.spec.supports.map((s) => s.name)).toEqual(["Fixed support 2", "Fixed support 1"]);
    expect(facesOf(again.spec, "fixed-1")).toEqual([2]);
    expect(facesOf(again.spec, "material-1")).toBeNull();
  });

  it("leaves bodies without a material when it is deleted", () => {
    const spec = removeItem(complete(), "material-1");
    expect(spec.materials).toEqual([]);
    expect(spec.bodies).toEqual([{ tag: 1, material: null }]);
  });
});

describe("mesh mark", () => {
  const mesh = (overrides: Partial<MeshView> = {}): MeshView => ({
    id: "m1",
    geometryId: "g1",
    size: { value: 5, unit: "mm" },
    order: 2,
    local: [],
    status: "ready",
    problem: null,
    nodeCount: 10,
    elementCount: 4,
    quality: null,
    edgesKept: true,
    createdAt: "2026-10-15T12:00:00.000Z",
    ...overrides,
  });

  it("needs a size, then a mesh made with that size", () => {
    // A new setup has fineness 5, which gives the size (M20.10f); a mesh saved without the
    // sizing set needs one entered.
    expect(setupStatus(empty()).get("mesh")).toEqual({ mark: "complete", notes: [] });
    const spec: SimulationSpec = { ...empty(), mesh: { size: null, order: 2, local: [] } };
    const settings = setupStatus(spec).get("mesh");
    expect(settings).toEqual({ mark: "incomplete", notes: ["Enter a global mesh size."] });
    if (!settings) throw new Error("no mark");
    expect(meshStatus(settings, spec, mesh())).toBe(settings);

    const sized: SimulationSpec = { ...spec, mesh: { size: { value: 5, unit: "mm" } } };
    const ok = setupStatus(sized).get("mesh");
    if (!ok) throw new Error("no mark");
    expect(ok.mark).toBe("complete");
    expect(meshStatus(ok, sized, null).notes).toEqual(["Generate the mesh."]);
    expect(meshStatus(ok, sized, mesh({ status: "meshing" })).notes).toEqual(["The mesh is being made."]);
    // While it is being made, its job says whether it waits or is being cancelled; a cancelled mesh
    // is no mesh, whatever its settings were (M24.36).
    const wait = (over: Partial<JobWait>): JobWait => ({ status: "running", queuePosition: null, machineStarting: false, retryAfter: 2, ...over });
    const making = mesh({ status: "meshing" });
    expect(meshStatus(ok, sized, making, wait({ status: "queued", queuePosition: 11 })).notes).toEqual(["The mesh is not started yet. Waiting to start, 11th in the queue."]);
    expect(meshStatus(ok, sized, making, wait({})).notes).toEqual(["The mesh is being made."]);
    expect(meshStatus(ok, sized, making, wait({ cancelling: true })).notes).toEqual(["The mesh is being cancelled."]);
    expect(meshStatus(ok, sized, mesh({ status: "meshing", size: { value: 4, unit: "mm" } })).notes[0]).toMatch(/^The mesh settings changed after this mesh was started\./);
    for (const value of [5, 4]) {
      expect(meshStatus(ok, sized, mesh({ status: "cancelled", problem: "You cancelled the mesh.", size: { value, unit: "mm" } }))).toEqual({
        mark: "incomplete",
        notes: ["Generate the mesh."],
      });
    }
    expect(meshStatus(ok, sized, mesh({ status: "failed", problem: "Too fine." }))).toEqual({
      mark: "error",
      notes: ["Too fine."],
    });
    expect(meshStatus(ok, sized, mesh())).toEqual({ mark: "complete", notes: [] });
    // The same length in another unit is still a different setting from what was meshed.
    expect(meshStatus(ok, sized, mesh({ size: { value: 0.5, unit: "cm" } })).mark).toBe("incomplete");
  });

  it("marks local sizes and needs a new mesh when the order or a local size changes (M2.8)", () => {
    const sized: SimulationSpec = { ...empty(), mesh: { size: { value: 5, unit: "mm" } } };
    const { spec, id } = addLocalSize(sized, "faces", [2]);
    expect(id).toBe("local-1");
    expect(facesOf(spec, id)).toEqual([2]);
    const status = setupStatus(spec, topology);
    expect(status.get(id)).toEqual({ mark: "incomplete", notes: ["Enter the local size."] });
    expect(status.get("mesh")).toEqual({ mark: "incomplete", notes: ["Enter the local size."] });
    const item = spec.mesh.local?.[0];
    if (!item) throw new Error("no local size");
    const done = updateLocalSize(spec, { ...item, size: { value: 1, unit: "mm" } });
    expect(setupStatus(done, topology).get("mesh")?.mark).toBe("complete");
    const tooLarge = updateLocalSize(spec, { ...item, size: { value: 0.6, unit: "cm" } });
    expect(setupStatus(tooLarge, topology).get(id)?.mark).toBe("error");

    const made = mesh({ local: [{ scope: "faces", tags: [2], size: { value: 1, unit: "mm" } }] });
    expect(meshIsCurrent(done, made)).toBe(true);
    expect(meshIsCurrent({ ...done, mesh: { ...done.mesh, order: 1 } }, made)).toBe(false);
    expect(meshIsCurrent(removeItem(done, id), made)).toBe(false);
    expect(meshIsCurrent(removeItem(done, id), mesh())).toBe(true);
    // Renaming a local size does not change the mesh.
    expect(meshIsCurrent(updateLocalSize(done, { ...item, name: "Hole", size: { value: 1, unit: "mm" } }), made)).toBe(true);
  });

  it("marks a mesh size in the wrong unit kind as an error", () => {
    const spec: SimulationSpec = { ...empty(), mesh: { size: { value: 5, unit: "MPa" } } };
    expect(setupStatus(spec).get("mesh")?.mark).toBe("error");
  });
});

describe("run mark", () => {
  const run = (overrides: Partial<RunView>): RunView => ({
    id: "r1",
    simulationId: "s1",
    meshId: "m1",
    spec: empty(),
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
    software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
    files: [],
    slot: { slotClass: "solve", host: null },
    estimate: null,
    stopLimit: null,
    usage: null,
    status: "solving",
    stage: "solving",
    progress: null,
    problem: null,
    failure: null,
    result: null,
    createdAt: "2026-10-15T12:00:00.000Z",
    finishedAt: null,
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
    ...overrides,
  });

  it("asks for a run until there is one, and follows its status", () => {
    expect(runStatus(null)).toEqual({ mark: "incomplete", notes: ["Run the simulation to get results."] });
    expect(runStatus(run({})).mark).toBe("incomplete");
    expect(runStatus(run({ status: "failed", problem: "Add a support." }))).toEqual({
      mark: "error",
      notes: ["Add a support."],
    });
    expect(runStatus(run({ status: "succeeded" }))).toEqual({ mark: "complete", notes: [] });
    expect(runStatus(run({ status: "stopped", problem: "The run reached its stop limit." }))).toEqual({
      mark: "incomplete",
      notes: ["The run reached its stop limit."],
    });
  });
});

describe("sameSpec", () => {
  it("compares content, not key order", () => {
    const spec = empty();
    const { mesh, ...rest } = spec;
    const reordered: SimulationSpec = { mesh, ...rest };
    expect(Object.keys(reordered)[0]).toBe("mesh");
    expect(sameSpec(spec, reordered, unbonded)).toBe(true);
    expect(sameSpec(spec, { ...spec, mesh: { size: { value: 3, unit: "mm" } } }, unbonded)).toBe(false);
    expect(sameSpec(spec, { ...spec, bodies: [] }, unbonded)).toBe(false);
  });

  it("takes a body's colour as no change of the setup, and its name or material as one (ADR-222)", () => {
    const spec: SimulationSpec = { ...empty(), bodies: [{ tag: 1, material: null }] };
    expect(sameSpec(spec, { ...spec, bodies: [{ tag: 1, material: null, colour: "#1c7ed6" }] }, unbonded)).toBe(true);
    expect(sameSpec({ ...spec, bodies: [{ tag: 1, material: null, colour: "#1c7ed6" }] }, spec, unbonded)).toBe(true);
    expect(sameSpec(spec, { ...spec, bodies: [{ tag: 1, material: null, name: "Lug" }] }, unbonded)).toBe(false);
    expect(sameSpec(spec, { ...spec, bodies: [{ tag: 1, material: "m1" }] }, unbonded)).toBe(false);
  });

  it("takes the fingerprints a saved setup carries as no change: a run's frozen setup has none (ADR-228)", () => {
    const run: SimulationSpec = { ...empty(), bodies: [{ tag: 1, material: null }] };
    const saved: SimulationSpec = {
      ...run,
      fingerprints: { bodies: [{ tag: 1, centre: [0, 0, 0], size: 1e-6, type: "solid" }], faces: [], edges: [] },
    };
    expect(sameSpec(run, saved, unbonded)).toBe(true);
    expect(sameSpec(run, { ...saved, bodies: [{ tag: 1, material: "m1" }] }, unbonded)).toBe(false);
  });

  // The run route freezes every bond with its review and how the bonds were found (frozenBonds),
  // which a setup whose bonds were never reviewed or re-detected does not hold: the examples' pages
  // said "Setup changed since this run" of every example for it.
  const bimetal = {
    bodies: [{ tag: 1 }, { tag: 2 }],
    faces: [6, 11, 12].map((tag) => ({ tag })),
    bonds: [{ faces: [6, 11] as [number, number], bodies: [1, 2] as [number, number] }],
    bondTolerance: 1e-4,
  };
  const onPreparation = { topology: bimetal, preparationId: "p1" };
  /** A setup as an example's definition writes it (spec.json): no bonds of its own. */
  const setup = (): SimulationSpec => {
    const { bonds: _, ...spec } = addPressure(emptySimulationSpec("g1", bimetal), [12]).spec;
    return spec;
  };
  /** The setup as the run route froze it: its solver, its bonds and their detection. */
  const frozen = (spec: SimulationSpec): SimulationSpec => ({
    ...spec,
    solver: "pastix",
    bonds: [{ faces: [6, 11], status: "detected" }],
    bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: "p1", redetected: false },
  });

  it("takes the bonds and their detection a run freezes as no change of a setup that holds neither", () => {
    expect(setup().bonds).toBeUndefined();
    expect(setup().bondDetection).toBeUndefined();
    expect(sameSpec(frozen(setup()), setup(), onPreparation)).toBe(true);
    // A setup made in the workbench lists its bonds from the start: the same.
    expect(sameSpec(frozen(setup()), { ...setup(), bonds: [{ faces: [6, 11], status: "detected" }] }, onPreparation)).toBe(true);
    // One body, no bonds: the run lists none.
    const single = { ...topology, bondTolerance: 1e-4 };
    const { bonds: _none, ...lone } = emptySimulationSpec("g1", single);
    const run: SimulationSpec = { ...lone, solver: "pastix", bonds: [], bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: "p1", redetected: false } };
    expect(sameSpec(run, lone, { topology: single, preparationId: "p1" })).toBe(true);
    // A run from before M20.13a names no detection, and a setup on no preparation makes none.
    const { bondDetection: _older, ...older } = frozen(setup());
    expect(sameSpec(older, setup(), onPreparation)).toBe(true);
    expect(sameSpec(older, setup(), { topology: bimetal, preparationId: null })).toBe(true);
  });

  it("still tells a changed setup from the run's: a bond reviewed, a load changed, another preparation, a Re-detect", () => {
    const run = frozen(setup());
    expect(sameSpec(run, setBondStatus(setup(), bimetal, ["6-11"], "removed"), onPreparation)).toBe(false);
    expect(sameSpec(run, setBondStatus(setup(), bimetal, ["6-11"], "accepted"), onPreparation)).toBe(false);
    const [load] = setup().loads;
    if (load?.type !== "pressure") throw new Error("no pressure");
    expect(sameSpec(run, updateLoad(setup(), { ...load, magnitude: { value: 2, unit: "MPa" } }), onPreparation)).toBe(false);
    // The same bonds found on another preparation: the run's mesh and tags are of the first.
    expect(sameSpec(run, setup(), { topology: bimetal, preparationId: "p2" })).toBe(false);
    // Another bond tolerance on the same preparation, or bonds of Re-detect.
    expect(sameSpec(run, setup(), { topology: { ...bimetal, bondTolerance: 2e-4 }, preparationId: "p1" })).toBe(false);
    const redetected: SimulationSpec = {
      ...setup(),
      bonds: [{ faces: [6, 11], status: "detected" }],
      bondDetection: { tolerance: { value: 0.5, unit: "mm" }, preparationId: "p1", redetected: true },
    };
    expect(sameSpec(run, redetected, onPreparation)).toBe(false);
    // A preparation whose topology finds a bond the run did not have.
    const more = { ...bimetal, bonds: [...bimetal.bonds, { faces: [11, 12] as [number, number], bodies: [2, 1] as [number, number] }] };
    expect(sameSpec(run, setup(), { topology: more, preparationId: "p1" })).toBe(false);
  });
});

describe("bonds (M4.2)", () => {
  const assembly = {
    bodies: [{ tag: 1 }, { tag: 2 }, { tag: 3 }],
    faces: [6, 9, 11, 14].map((tag) => ({ tag })),
    bonds: [
      { faces: [6, 11] as [number, number], bodies: [1, 2] as [number, number] },
      { faces: [9, 14] as [number, number], bodies: [2, 3] as [number, number] },
    ],
  };

  it("marks Bonds incomplete until every detected bond is reviewed", () => {
    let spec = emptySimulationSpec("g1", assembly);
    expect(setupStatus(spec, assembly).get("bonds")).toEqual({
      mark: "incomplete",
      notes: ["Review 2 detected bonds: accept or remove each. Bonds not removed are tied."],
    });
    spec = setBondStatus(spec, assembly, ["6-11"], "accepted");
    expect(setupStatus(spec, assembly).get("bonds")?.notes).toEqual([
      "Review the detected bond: accept or remove each. Bonds not removed are tied.",
    ]);
    spec = setBondStatus(spec, assembly, ["9-14"], "removed");
    expect(spec.bonds).toEqual([
      { faces: [6, 11], status: "accepted" },
      { faces: [9, 14], status: "removed" },
    ]);
    expect(setupStatus(spec, assembly).get("bonds")).toEqual({ mark: "complete", notes: [] });
  });

  it("gives a spec saved before M4.2 its own bond list on the first review", () => {
    const { bonds: _, ...older } = emptySimulationSpec("g1", assembly);
    expect(setBondStatus(older, assembly, ["9-14"], "accepted").bonds).toEqual([
      { faces: [6, 11], status: "detected" },
      { faces: [9, 14], status: "accepted" },
    ]);
  });

  it("does not block a run: detected bonds are tied", () => {
    const spec = emptySimulationSpec("g1", assembly);
    expect(preRunProblems(spec, assembly).some((p) => p.item === "bonds")).toBe(false);
  });
});

describe("bodies no support holds (M4.4)", () => {
  const assembly = {
    bodies: [{ tag: 1 }, { tag: 2, name: "Pad" }],
    faces: [
      { tag: 1, bodies: [1] },
      { tag: 2, bodies: [1] },
      { tag: 3, bodies: [2] },
      { tag: 4, bodies: [2] },
    ],
    bonds: [{ faces: [2, 3] as [number, number], bodies: [1, 2] as [number, number] }],
  };

  function assemblySpec(status: "accepted" | "removed"): SimulationSpec {
    const full = complete();
    const [material] = full.materials;
    const [support] = full.supports;
    if (!material || !support) throw new Error("incomplete fixture");
    return {
      ...full,
      bodies: [1, 2].map((tag) => ({ tag, material: material.id })),
      supports: [{ ...support, faces: [1] }],
      bonds: [{ faces: [2, 3], status }],
      mesh: { size: { value: 5, unit: "mm" } },
    };
  }

  it("marks the free body and Bodies incomplete, as the pre-run list refuses the run", () => {
    const removed = setupStatus(assemblySpec("removed"), assembly);
    expect(removed.get(bodyItem(1))).toEqual({ mark: "complete", notes: [] });
    expect(removed.get(bodyItem(2))).toEqual({
      mark: "incomplete",
      notes: ["No support holds it and no bond joins it to a held body. Add a support on one of its faces."],
    });
    expect(removed.get("bodies")?.notes).toEqual([
      'Body "Pad" is not bonded to a held body and no support holds it, so it is free to move. Add a support on one of its faces, or restore a removed bond under Bonds that joins it to a held body.',
    ]);
    expect(preRunProblems(assemblySpec("removed"), assembly).map((p) => p.item)).toEqual(["bodies"]);
    const accepted = setupStatus(assemblySpec("accepted"), assembly);
    expect([...accepted.values()].every((s) => s.mark === "complete")).toBe(true);
    expect(preRunProblems(assemblySpec("accepted"), assembly)).toEqual([]);
  });
});

describe("the equation solver when the analysis type changes (M22.28, ADR-410)", () => {
  const others = ["linear_static", "steady_thermal", "thermal_stress"] as const;
  /** A setup of this type whose user picked this solver, or none. */
  const setup = (analysis: AnalysisType, solver?: Solver): SimulationSpec => ({ ...empty(), analysis, solver });

  it("solves a modal analysis with SPOOLES and any other with PaStiX, where nobody picked one", () => {
    for (const analysis of others) {
      const modal = setAnalysis(setup(analysis, "pastix"), "modal");
      expect(specSolver(modal)).toBe("spooles");
      // The key is left out, not undefined: the schema's validator throws on an undefined value.
      expect("solver" in modal).toBe(false);
      expect(setupStatus(modal, topology).get("control")?.notes ?? []).toEqual([]);
      expect(preRunProblems(modal, topology).filter((p) => p.item === "run")).toEqual([]);
      for (const next of others) expect(setAnalysis(modal, next).solver).toBe("pastix");
    }
  });

  it("gives back the setup it started from, and keeps PaStiX between the types that use it", () => {
    const start = { ...empty(), modes: 6 };
    expect(start.solver).toBe("pastix");
    expect(sameSetup(setAnalysis(setAnalysis(start, "modal"), "linear_static"), start)).toBe(true);
    for (const analysis of others) for (const next of others) expect(setAnalysis(setup(analysis, "pastix"), next).solver).toBe("pastix");
  });

  it("keeps a solver the user picked, through every change", () => {
    for (const solver of ["spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      for (const analysis of others) {
        const modal = setAnalysis(setup(analysis, solver), "modal");
        expect(modal.solver).toBe(solver);
        for (const next of others) {
          expect(setAnalysis(modal, next).solver).toBe(solver);
          expect(setAnalysis(setup(analysis, solver), next).solver).toBe(solver);
        }
      }
    }
    // Picked under the modal analysis: what an example or a setup stored before M22.28 names.
    expect(setAnalysis(setup("modal", "spooles"), "linear_static").solver).toBe("spooles");
  });

  it("reads a modal run as the setup it was started from, with the solver named or not", () => {
    const context = { topology, preparationId: null };
    const unnamed = setAnalysis(empty(), "modal");
    const run = { ...unnamed, solver: "spooles" as const, ...frozenBonds(unnamed, topology, null) };
    expect(sameSpec(run, unnamed, context)).toBe(true);
    expect(sameSpec(run, { ...unnamed, solver: "spooles" }, context)).toBe(true);
    expect(sameSpec(run, { ...unnamed, solver: "pastix" }, context)).toBe(false);
  });
});

describe("steady-state thermal marks (M5.1)", () => {
  /** A thermal setup: one material with a conductivity, a fixed temperature on face 1. */
  function thermal(): SimulationSpec {
    let spec = setAnalysis(addMaterial(empty()).spec, "steady_thermal");
    const [material] = spec.materials;
    if (!material) throw new Error("no material");
    spec = updateMaterial(spec, { ...material, thermalConductivity: { value: 45, unit: "W/(m·K)" } });
    spec = addLoad(spec, "fixed_temperature", [1]).spec;
    const [load] = spec.loads;
    if (load?.type !== "fixed_temperature") throw new Error("no fixed temperature");
    return updateLoad(spec, { ...load, temperature: { value: 100, unit: "°C" } });
  }

  it("marks a complete thermal setup complete, with no support asked for", () => {
    const spec = thermal();
    expect(spec.loads[0]).toEqual({
      id: "fixed_temperature-1",
      type: "fixed_temperature",
      name: "Fixed temperature 1",
      faces: [1],
      temperature: { value: 100, unit: "°C" },
    });
    const marks = setupStatus(spec, topology);
    for (const item of ["analysis", "materials", "material-1", "supports", "loads", "fixed_temperature-1", "bodies"]) {
      expect(marks.get(item)).toEqual({ mark: "complete", notes: [] });
    }
    expect(preRunProblems(spec, topology).filter((p) => p.item !== "mesh")).toEqual([]);
  });

  it("asks for the conductivity, a fixed temperature and its faces and temperature", () => {
    let spec = setAnalysis(addMaterial(empty()).spec, "steady_thermal");
    let marks = setupStatus(spec, topology);
    expect(marks.get("material-1")).toEqual({
      mark: "incomplete",
      notes: ["Enter the thermal conductivity; a steady-state thermal analysis needs it."],
    });
    expect(marks.get("loads")).toEqual({ mark: "incomplete", notes: ["Add a fixed temperature, convection or radiation."] });
    spec = addLoad(spec, "fixed_temperature", []).spec;
    marks = setupStatus(spec, topology);
    expect(marks.get("fixed_temperature-1")).toEqual({
      mark: "incomplete",
      notes: ["Pick the faces to hold at the temperature.", "Enter the temperature."],
    });
    // Every mark that is not complete has a pre-run problem for the same item.
    const items = new Set(preRunProblems(spec, topology).map((p) => p.item));
    for (const item of ["material-1", "fixed_temperature-1"]) expect(items.has(item)).toBe(true);
  });

  it("asks each M5.2 load for its values, and lets convection alone set the temperature (M5.2)", () => {
    let spec = setAnalysis(addMaterial(empty()).spec, "steady_thermal");
    for (const type of ["heat_flux", "convection", "radiation", "heat_generation"] as const) {
      spec = addLoad(spec, type, type === "heat_generation" ? [] : [2]).spec;
    }
    const marks = setupStatus(spec, topology);
    expect(marks.get("heat_flux-1")?.notes).toEqual(["Enter the heat flux (negative for heat leaving)."]);
    expect(marks.get("convection-1")?.notes).toEqual(["Enter the convection coefficient.", "Enter the ambient temperature."]);
    expect(marks.get("radiation-1")?.notes).toEqual(["Enter the emissivity.", "Enter the ambient temperature."]);
    // Heat generation starts on every body.
    expect(spec.loads.at(-1)).toMatchObject({ type: "heat_generation", bodies: spec.bodies.map((b) => b.tag) });
    expect(marks.get("heat_generation-1")?.notes).toEqual(["Enter the heat generation."]);
    // A convection is enough to set the temperature, so the group asks for nothing more.
    expect(marks.get("loads")?.notes).not.toContain("Add a fixed temperature, convection or radiation.");
    const items = new Set(preRunProblems(spec, topology).map((p) => p.item));
    for (const item of ["heat_flux-1", "convection-1", "radiation-1", "heat_generation-1"]) expect(items.has(item)).toBe(true);
  });

  it("marks a heat load on a fixed face as an error, with the pre-run message (M5.2)", () => {
    let spec = setAnalysis(addMaterial(empty()).spec, "steady_thermal");
    spec = addLoad(spec, "fixed_temperature", [1]).spec;
    spec = addLoad(spec, "heat_flux", [1]).spec;
    const problems = new Map(preRunProblems(spec, topology).map((p) => [p.item, p.message]));
    expect(setupStatus(spec, topology).get("heat_flux-1")).toEqual({ mark: "error", notes: [problems.get("heat_flux-1")] });
    expect(problems.get("heat_flux-1")).toBe(
      'Heat flux "Heat flux 1" acts on face 1, which fixed temperature "Fixed temperature 1" holds, so it would have no effect. Remove the face from one of them.',
    );
  });

  it("marks no error on a suppressed heat load on a fixed face, which is not solved (M21.9)", () => {
    let spec = setAnalysis(addMaterial(empty()).spec, "steady_thermal");
    spec = addLoad(spec, "fixed_temperature", [1]).spec;
    spec = addLoad(spec, "heat_flux", [1]).spec;
    const suppressed = { ...spec, loads: spec.loads.map((l) => (l.type === "heat_flux" ? { ...l, suppressed: true } : l)) } as SimulationSpec;
    expect(setupStatus(suppressed, topology).get("heat_flux-1")?.mark).not.toBe("error");
    expect(setupStatus(suppressed, topology).get("loads")?.mark).not.toBe("error");
    expect(preRunProblems(suppressed, topology).some((p) => p.item === "heat_flux-1")).toBe(false);
  });

  it("marks supports and structural loads as errors in a thermal setup, with the pre-run message", () => {
    const spec = { ...complete(), analysis: "steady_thermal" as const };
    const marks = setupStatus(spec, topology);
    const problems = new Map(preRunProblems(spec, topology).map((p) => [p.item, p.message]));
    expect(marks.get("fixed-1")).toEqual({ mark: "error", notes: [problems.get("fixed-1")] });
    expect(marks.get("pressure-1")).toEqual({ mark: "error", notes: [problems.get("pressure-1")] });
    expect(marks.get("supports")?.mark).toBe("error");
    expect(marks.get("loads")?.mark).toBe("error");
    // Back to linear static, they belong again; a fixed temperature does not.
    const back = addLoad(setAnalysis(spec, "linear_static"), "fixed_temperature", [1]).spec;
    const again = setupStatus(back, topology);
    expect(again.get("fixed-1")).toEqual({ mark: "complete", notes: [] });
    expect(again.get("pressure-1")).toEqual({ mark: "complete", notes: [] });
    expect(again.get("fixed_temperature-1")).toEqual({
      mark: "error",
      notes: [preRunProblems(back, topology).find((p) => p.item === "fixed_temperature-1")?.message],
    });
  });

  it("takes the bodies' messages from thermalBodyMessages, not from the supports", () => {
    const two = {
      bodies: [{ tag: 1 }, { tag: 2 }],
      faces: [
        { tag: 1, bodies: [1] },
        { tag: 2, bodies: [2] },
      ],
    };
    let spec = setAnalysis(emptySimulationSpec("g1", two), "steady_thermal");
    spec = addMaterial(spec).spec;
    spec = addLoad(spec, "fixed_temperature", [1]).spec;
    const notes = setupStatus(spec, two).get("bodies")?.notes ?? [];
    expect(notes).toEqual(thermalBodyMessages(spec, two));
    expect(notes.some((n) => n.includes("no fixed temperature"))).toBe(true);
    expect(notes.some((n) => n.includes("support"))).toBe(false);
  });
});

describe("thermal stress marks (M5.4)", () => {
  /** A complete thermal stress setup: steel with every value both steps need, a fixed support
   * on face 2, a fixed temperature on face 1, stress-free at 20 °C. */
  function thermalStress(): SimulationSpec {
    let spec = setAnalysis(addMaterial(empty()).spec, "thermal_stress");
    const [material] = spec.materials;
    if (!material) throw new Error("no material");
    spec = updateMaterial(spec, {
      ...material,
      youngsModulus: { value: 200, unit: "GPa" },
      poissonsRatio: 0.3,
      thermalConductivity: { value: 45, unit: "W/(m·K)" },
      thermalExpansion: { value: 12, unit: "µm/(m·K)" },
    });
    spec = addFixedSupport(spec, [2]).spec;
    spec = addLoad(spec, "fixed_temperature", [1]).spec;
    const [load] = spec.loads;
    if (load?.type !== "fixed_temperature") throw new Error("no fixed temperature");
    spec = updateLoad(spec, { ...load, temperature: { value: 100, unit: "°C" } });
    return { ...spec, stressFreeTemperature: { value: 20, unit: "°C" } };
  }

  it("marks a complete thermal stress setup complete", () => {
    const spec = thermalStress();
    const marks = setupStatus(spec, topology);
    for (const item of ["analysis", "materials", "material-1", "supports", "loads", "fixed_temperature-1", "bodies"]) {
      expect(marks.get(item)).toEqual({ mark: "complete", notes: [] });
    }
    expect(preRunProblems(spec, topology).filter((p) => p.item !== "mesh")).toEqual([]);
  });

  it("asks for the stress-free temperature, both steps' material values, a support and a temperature", () => {
    const spec = setAnalysis(addMaterial(empty()).spec, "thermal_stress");
    const marks = setupStatus(spec, topology);
    expect(marks.get("analysis")).toEqual({ mark: "incomplete", notes: ["Enter the stress-free temperature."] });
    expect(marks.get("material-1")).toEqual({
      mark: "incomplete",
      notes: [
        "Enter the thermal conductivity; a thermal stress analysis needs it.",
        "Enter Young's modulus.",
        "Enter Poisson's ratio.",
        "Enter the thermal expansion; a thermal stress analysis needs it.",
      ],
    });
    expect(marks.get("supports")).toEqual({ mark: "incomplete", notes: ["Add a support."] });
    expect(marks.get("loads")).toEqual({ mark: "incomplete", notes: ["Add a fixed temperature, convection or radiation."] });
    // Every mark that is not complete has a pre-run problem for the same item.
    const items = new Set(preRunProblems(spec, topology).map((p) => p.item));
    for (const item of ["analysis", "material-1", "supports", "loads"]) expect(items.has(item)).toBe(true);
  });

  it("marks a temperature change, which the thermal step replaces", () => {
    const spec = addLoad(thermalStress(), "temperature", []).spec;
    const marks = setupStatus(spec, topology);
    expect(marks.get("temperature-1")?.mark).toBe("error");
    expect(marks.get("temperature-1")?.notes.at(-1)).toBe(
      'Temperature change "Temperature change 1" has no effect in a thermal stress analysis, whose temperatures come from its thermal step. Delete it, or set the analysis type to linear static.',
    );
  });
});

describe("named meshes (M15.2)", () => {
  const sized = (): SimulationSpec => ({ ...empty(), mesh: { size: { value: 5, unit: "mm" } } });

  it("adds, renames, chooses and deletes meshes, keeping spec.mesh a copy of the chosen one", () => {
    const added = addNamedMesh(sized());
    expect(added.id).toBe("mesh-2");
    expect(added.spec.meshes).toEqual([
      { id: "mesh-1", name: "Mesh 1", size: { value: 5, unit: "mm" } },
      { id: "mesh-2", name: "Mesh 2", size: { value: 5, unit: "mm" }, local: [] },
    ]);
    const chosen = chooseMesh(renameNamedMesh(added.spec, "mesh-2", "Fine"), "mesh-2");
    expect(chosen.mesh).toEqual({ id: "mesh-2", name: "Fine", size: { value: 5, unit: "mm" }, local: [] });
    // A deleted chosen mesh hands runs to the first left; one plain mesh collapses the list.
    expect(deleteNamedMesh(chosen, "mesh-2")).toEqual(sized());
    expect(deleteNamedMesh(sized(), "mesh-1")).toEqual(sized());
  });

  it("adds local sizes to the mesh asked for, and edits and removes them wherever they are", () => {
    const two = addNamedMesh(sized()).spec;
    const local = addLocalSize(two, "faces", [1], "mesh-2");
    expect(local.spec.mesh.local).toBeUndefined();
    expect(localSizeMesh(local.spec, local.id)?.id).toBe("mesh-2");
    const sizedLocal = updateLocalSize(local.spec, {
      id: local.id,
      name: "Local size 1",
      scope: "faces",
      tags: [1],
      size: { value: 1, unit: "mm" },
    });
    expect(sizedLocal.meshes?.[1]?.local?.[0]?.size).toEqual({ value: 1, unit: "mm" });
    expect(removeItem(sizedLocal, local.id).meshes?.[1]?.local).toEqual([]);
  });

  it("marks each mesh, and leaves meshes runs do not use out of the simulation's mark", () => {
    const two = addNamedMesh(sized()).spec;
    const unsized = updateNamedMesh(two, "mesh-2", { size: null });
    const marks = setupStatus(unsized, topology);
    expect(marks.get("mesh-2")).toEqual({ mark: "incomplete", notes: ["Enter a global mesh size."] });
    expect(marks.get("mesh-1")?.mark).toBe(marks.get("mesh")?.mark);
    expect(marks.get("meshes")).toEqual(marks.get("mesh"));
    const all = new Map<string, ItemStatus>([...marks].map(([id]) => [id, { mark: "complete", notes: [] }]));
    all.set("mesh-2", { mark: "error", notes: ["x"] });
    expect(simulationStatus(unsized, all).mark).toBe("complete");
    expect(simulationStatus(chooseMesh(unsized, "mesh-2"), all).mark).toBe("error");
  });
});

describe("a body's name, colour and density (M20.10e)", () => {
  it("names a body, and goes back to the file's name when the name is cleared or is the file's", () => {
    const spec = complete();
    const before = spec.bodies[0];
    const named = renameBody(spec, 1, "  Floor plate ", "Plate");
    expect(named.bodies[0]).toEqual({ ...before, name: "Floor plate" });
    expect(renameBody(named, 1, "", "Plate").bodies[0]).toEqual(before);
    expect(renameBody(named, 1, "Plate", "Plate").bodies[0]).toEqual(before);
  });

  it("colours a body in lower case, and takes the colour away", () => {
    const spec = complete();
    const coloured = colourBody(spec, 1, "#1C7ED6");
    expect(coloured.bodies[0]).toEqual({ ...spec.bodies[0], colour: "#1c7ed6" });
    expect(colourBody(coloured, 1, null).bodies[0]).toEqual(spec.bodies[0]);
  });

  it("reads a body's density from its material in kg/m³", () => {
    const spec = complete();
    const steel = spec.materials[0];
    if (steel === undefined) throw new Error("No material.");
    // 0.284 lb/in³ = 0.284 x 0.45359237 / 0.0254³ = 7861.09 kg/m³.
    const inches = { ...spec, materials: [{ ...steel, density: { value: 0.284, unit: "lb/in³" } }] };
    expect(densityOf(inches, 1)).toBeCloseTo(7861.0929, 3);
    expect(densityOf({ ...spec, materials: [{ ...steel, density: null }] }, 1)).toBeNull();
    expect(densityOf(assignMaterial(spec, 1, null), 1)).toBeNull();
  });
});
