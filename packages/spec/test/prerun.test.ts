// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  bondCandidates,
  chosenTwice,
  emptySimulationSpec,
  firstOrderProblem,
  followsTwiceMessages,
  gateRows,
  lengthQuantity,
  type MeshGateRule,
  type MeshQuality,
  meshGateProblem,
  meshWarningsHeld,
  meshWarningsNeedAcknowledgement,
  preRunProblems,
  redetectedBonds,
  type SimulationSpec,
  simulationSpecProblems,
  specSolver,
  unheldBodies,
  validateSimulationSpec,
  WARNED_BODY_SHARE_ACKNOWLEDGED,
  WARNED_BODY_SHARE_WORDS,
  WARNED_SHARE_ACKNOWLEDGED,
  WARNED_SHARE_WORDS,
  warnedBodies,
  warnedSharePercent,
} from "../src";

const topology = {
  bodies: [{ tag: 1 }],
  faces: [{ tag: 1 }, { tag: 2 }, { tag: 3 }],
};

function spec(): SimulationSpec {
  const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

function messages(s: SimulationSpec): string[] {
  return preRunProblems(s, topology).map((p) => p.message);
}

describe("pre-run validation", () => {
  it("finds nothing to fix in the complete shared fixture", () => {
    expect(preRunProblems(spec(), topology)).toEqual([]);
  });

  it("lists everything an empty setup still needs, in the order of the setup tree", () => {
    expect(preRunProblems(emptySimulationSpec("g1", topology), topology)).toEqual([
      { item: "materials", message: "There is no material. Add a material under Materials." },
      {
        item: "supports",
        message: "There is no support, so the part is free to move. Add a support under Supports.",
      },
      {
        item: "loads",
        message:
          "There is no load, so every result would be zero. Add a load under Loads, or give a prescribed displacement a value other than zero.",
      },
    ]);
  });

  it("asks for a global size only of a mesh without the sizing set (M20.10f: a new setup has fineness 5)", () => {
    const fresh = emptySimulationSpec("g1", topology);
    expect(fresh.mesh.sizing).toEqual({ preset: "mechanical", fineness: 5 });
    expect(fresh.mesh.method).toBe("automatic");
    const legacy = { ...fresh, mesh: { size: null, order: 2 as const, local: [] } };
    expect(preRunProblems(legacy, topology).filter((p) => p.item === "mesh")).toEqual([
      { item: "mesh", message: "There is no global mesh size. Enter one under Mesh." },
    ]);
  });

  it("names bodies without a material", () => {
    const one = { ...spec(), bodies: [{ tag: 1, material: null }] };
    expect(preRunProblems(one, topology)).toEqual([
      { item: "bodies", message: "Body 1 has no material. Pick one for it under Bodies." },
    ]);
    const two = { ...spec(), bodies: [{ tag: 1, material: null }, { tag: 2, material: null }] };
    const twoBodies = { ...topology, bodies: [{ tag: 1 }, { tag: 2 }] };
    expect(preRunProblems(two, twoBodies).map((p) => p.message)).toEqual([
      "Bodies 1, 2 have no material. Pick one for each under Bodies.",
    ]);
    const named = { ...topology, bodies: [{ tag: 1, name: "Base plate" }, { tag: 2 }] };
    expect(preRunProblems(two, named).map((p) => p.message)).toEqual([
      'Bodies "Base plate", 2 have no material. Pick one for each under Bodies.',
    ]);
  });

  it("names the material, support or load that misses a value or faces", () => {
    const s = spec();
    const material = { ...s.materials[0], youngsModulus: null, poissonsRatio: null } as SimulationSpec["materials"][0];
    const support = { ...s.supports[0], faces: [] } as SimulationSpec["supports"][0];
    const load = { ...s.loads[0], faces: [], magnitude: null } as SimulationSpec["loads"][0];
    expect(preRunProblems({ ...s, materials: [material], supports: [support], loads: [load] }, topology)).toEqual([
      { item: "steel", message: `Material "Structural steel" has no Young's modulus. Enter it.` },
      { item: "steel", message: `Material "Structural steel" has no Poisson's ratio. Enter it.` },
      {
        item: "fixed-1",
        message: `Support "Fixed support 1" has no faces or edges. Select the faces or edges to fix and add them to it.`,
      },
      {
        item: "pressure-1",
        message: `Load "Pressure 1" has no faces. Select the faces it acts on and add them to it.`,
      },
      { item: "pressure-1", message: `Load "Pressure 1" has no pressure value. Enter it.` },
    ]);
  });

  it("puts what makes the spec wrong first, with the item it belongs to", () => {
    const s = spec();
    const support = { ...s.supports[0], faces: [9] } as SimulationSpec["supports"][0];
    const problems = preRunProblems({ ...s, supports: [support], mesh: { size: null } }, topology);
    expect(problems[0]).toEqual({
      item: "fixed-1",
      message: `Support "Fixed support 1" uses face 9, which the geometry does not have.`,
    });
    expect(problems.map((p) => p.item)).toEqual(["fixed-1", "mesh"]);
  });

  it("checks face tags only when the topology is given", () => {
    const s = spec();
    const support = { ...s.supports[0], faces: [9] } as SimulationSpec["supports"][0];
    expect(preRunProblems({ ...s, supports: [support] })).toEqual([]);
  });

  it("never states a verdict, only what to do", () => {
    for (const message of messages(emptySimulationSpec("g1", topology))) {
      expect(message).not.toMatch(/pass|fail|complian/i);
    }
  });

  it("asks a prescribed displacement for every component and at least one value", () => {
    const s = spec();
    const move = {
      id: "move-1",
      type: "displacement",
      name: "Pull",
      faces: [2],
      x: null,
      y: "free",
      z: "free",
    } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, move] })).toEqual([
      `Support "Pull" has no value for its x component. Enter one or set it free.`,
    ]);
    const loose = { ...move, x: "free" } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, loose] })).toEqual([
      `Support "Pull" leaves every component free, so it holds nothing. Give at least one component a value (0 holds the faces in that direction).`,
    ]);
    const noFaces = { ...move, faces: [], x: { value: 0, unit: "mm" } } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [noFaces] })).toEqual([
      `Support "Pull" has no faces or edges. Select the faces or edges to move and add them to it.`,
    ]);
  });

  it("asks a cylindrical support for its faces and at least one held direction (M21.2)", () => {
    const s = spec();
    const ring = {
      id: "ring-1",
      type: "cylindrical",
      name: "Ring",
      faces: [2],
      radial: "fixed",
      tangential: "free",
      axial: "free",
    } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, ring] })).toEqual([]);
    const loose = { ...ring, radial: "free" } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, loose] })).toEqual([
      `Support "Ring" leaves the radial, tangential and axial directions free, so it holds nothing. Fix at least one of them.`,
    ]);
    const noFaces = { ...ring, faces: [] } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, noFaces] })).toEqual([
      `Support "Ring" has no faces. Select the faces it holds and add them to it.`,
    ]);
  });

  it("needs no load when a prescribed displacement moves the part", () => {
    const s = spec();
    const move = (value: number) =>
      ({
        id: "move-1",
        type: "displacement",
        name: "Pull",
        faces: [2],
        x: { value, unit: "mm" },
        y: "free",
        z: "free",
      }) as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, move(0.1)], loads: [] })).toEqual([]);
    expect(messages({ ...s, supports: [...s.supports, move(0)], loads: [] })).toEqual([
      "There is no load, so every result would be zero. Add a load under Loads, or give a prescribed displacement a value other than zero.",
    ]);
  });

  it("asks a frictionless support for faces", () => {
    const s = spec();
    const plane = { id: "f-1", type: "frictionless", name: "Symmetry", faces: [] } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, plane] })).toEqual([
      `Support "Symmetry" has no faces. Select the faces it holds and add them to it.`,
    ]);
  });

  it("asks an elastic support for faces and a foundation stiffness (M2.6)", () => {
    const s = spec();
    const foundation = { id: "e-1", type: "elastic", name: "Soil", faces: [], stiffness: null } as SimulationSpec["supports"][0];
    expect(messages({ ...s, supports: [...s.supports, foundation] })).toEqual([
      `Support "Soil" has no faces. Select the faces it supports and add them to it.`,
      `Support "Soil" has no foundation stiffness. Enter it.`,
    ]);
  });

  it("asks the M2.3 loads for their values and every material for a density", () => {
    const s = spec();
    s.loads = [
      { id: "force-1", type: "force", name: "Push", faces: [], x: null, y: { value: 0, unit: "N" }, z: null },
      { id: "gravity-1", type: "gravity", name: "Weight", x: null, y: null, z: { value: -1, unit: "g" } },
      {
        id: "spin-1",
        type: "centrifugal",
        name: "Spin",
        angularVelocity: null,
        axisPoint: { x: null, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
        axisDirection: { x: 0, y: 0, z: null },
      },
    ];
    expect(preRunProblems(s, topology)).toEqual([
      {
        item: "steel",
        message: 'Material "Structural steel" has no density, which gravity, an acceleration and a rotational velocity need. Enter it.',
      },
      { item: "force-1", message: 'Load "Push" has no faces. Select the faces it acts on and add them to it.' },
      { item: "force-1", message: 'Load "Push" has no value for its x component. Enter one (0 for none).' },
      { item: "force-1", message: 'Load "Push" has no value for its z component. Enter one (0 for none).' },
      { item: "gravity-1", message: 'Load "Weight" has no value for its x component. Enter one (0 for none).' },
      { item: "gravity-1", message: 'Load "Weight" has no value for its y component. Enter one (0 for none).' },
      { item: "spin-1", message: 'Load "Spin" has no angular velocity. Enter it.' },
      { item: "spin-1", message: 'Load "Spin" has no complete point on its axis. Enter x, y and z.' },
      { item: "spin-1", message: 'Load "Spin" has no complete axis direction. Enter x, y and z.' },
    ]);
  });

  it("asks a temperature change for its value and every material for a thermal expansion (M2.7)", () => {
    const s = spec();
    s.loads = [{ id: "heat-1", type: "temperature", name: "Warm-up", change: null }];
    expect(preRunProblems(s, topology)).toEqual([
      {
        item: "steel",
        message: 'Material "Structural steel" has no thermal expansion, which a temperature change needs. Enter it.',
      },
      { item: "heat-1", message: 'Load "Warm-up" has no temperature change. Enter it (negative for cooling).' },
    ]);
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    s.materials = [{ ...steel, thermalExpansion: { value: 6.5, unit: "µin/(in·°F)" } }];
    s.loads = [{ id: "heat-1", type: "temperature", name: "Warm-up", change: { value: -40, unit: "°F" } }];
    expect(preRunProblems(s, topology)).toEqual([]);
  });

  it("asks once for the value of a load that has no component yet (M22.21)", () => {
    const empty = { x: null, y: null, z: null };
    const of = (load: object) => preRunProblems({ ...spec(), loads: [load as SimulationSpec["loads"][0]] }, topology).filter((p) => p.item === "l").map((p) => p.message);
    for (const type of ["force", "gravity", "acceleration", "bearing"]) {
      expect(of({ id: "l", type, name: "Push", faces: [2], ...empty })).toEqual(['Load "Push" has no value. Enter at least one of its components.']);
    }
    expect(of({ id: "l", type: "line", name: "Push", edges: [], ...empty })[0]).toBe('Load "Push" has no value. Enter at least one of its components.');
    const point = { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } };
    expect(of({ id: "l", type: "remote", name: "Pipe", faces: [2], point, force: empty, moment: empty })).toEqual([
      'Load "Pipe" has no force and no moment. Enter at least one component of either.',
    ]);
  });

  it("asks a remote load for faces, a reference point, a force and a moment (M2.4)", () => {
    const s = spec();
    const mm = (value: number) => ({ value, unit: "mm" });
    const remote = {
      id: "remote-1",
      type: "remote",
      name: "Pipe",
      faces: [],
      point: { x: mm(0), y: null, z: mm(0) },
      force: { x: null, y: null, z: null },
      moment: { x: null, y: { value: 0, unit: "N·m" }, z: null },
    } as SimulationSpec["loads"][0];
    expect(preRunProblems({ ...s, loads: [remote] }, topology)).toEqual([
      { item: "remote-1", message: 'Load "Pipe" has no faces. Select the faces it acts on and add them to it.' },
      { item: "remote-1", message: 'Load "Pipe" has no complete reference point. Enter x, y and z.' },
      { item: "remote-1", message: 'Load "Pipe" has no complete force. Enter x, y and z (0 for none).' },
      { item: "remote-1", message: 'Load "Pipe" has no complete moment. Enter x, y and z (0 for none).' },
    ]);
    const n = (value: number) => ({ value, unit: "N" });
    const nm = (value: number) => ({ value, unit: "N·m" });
    const complete = {
      ...remote,
      faces: [2],
      point: { x: mm(0), y: mm(5), z: mm(0) },
      force: { x: n(1), y: n(0), z: n(0) },
      moment: { x: nm(0), y: nm(0), z: nm(2) },
    } as SimulationSpec["loads"][0];
    expect(preRunProblems({ ...s, loads: [complete] }, topology)).toEqual([]);
  });

  it("asks a hydrostatic pressure for faces, a fluid density, gravity and a free-surface point (M2.5)", () => {
    const s = spec();
    const mm = (value: number) => ({ value, unit: "mm" });
    const water = {
      id: "hydrostatic-1",
      type: "hydrostatic",
      name: "Water",
      faces: [],
      fluidDensity: null,
      gravity: { x: null, y: { value: 0, unit: "g" }, z: null },
      freeSurface: { x: mm(0), y: null, z: mm(0) },
    } as SimulationSpec["loads"][0];
    expect(preRunProblems({ ...s, loads: [water] }, topology)).toEqual([
      { item: "hydrostatic-1", message: 'Load "Water" has no faces. Select the faces it acts on and add them to it.' },
      { item: "hydrostatic-1", message: 'Load "Water" has no fluid density. Enter it.' },
      { item: "hydrostatic-1", message: 'Load "Water" has no complete gravity. Enter x, y and z (0 for none).' },
      { item: "hydrostatic-1", message: 'Load "Water" has no complete point on the free surface. Enter x, y and z.' },
    ]);
    const g = (value: number) => ({ value, unit: "g" });
    const complete = {
      ...water,
      faces: [2],
      fluidDensity: { value: 1000, unit: "kg/m³" },
      gravity: { x: g(0), y: g(0), z: g(-1) },
      freeSurface: { x: mm(0), y: mm(0), z: mm(500) },
    } as SimulationSpec["loads"][0];
    // Water presses on the faces only: the material needs no density.
    expect(preRunProblems({ ...s, loads: [complete] }, topology)).toEqual([]);
  });

  it("runs gravity alone once the material has a density", () => {
    const s = spec();
    s.materials[0] = { ...s.materials[0], density: { value: 0.284, unit: "lb/in³" } } as SimulationSpec["materials"][0];
    s.loads = [{ id: "g", type: "gravity", name: "Weight", x: { value: 0, unit: "g" }, y: { value: 0, unit: "g" }, z: { value: -1, unit: "g" } }];
    expect(preRunProblems(s, topology)).toEqual([]);
  });

  it("asks for the tags and size of each local mesh size (M2.8)", () => {
    const s = spec();
    s.mesh.local = [{ id: "local-1", name: "Hole", scope: "faces", tags: [], size: null }];
    expect(preRunProblems(s, topology)).toEqual([
      {
        item: "local-1",
        message: 'Local mesh size "Hole" has no faces. Select the faces to refine and add them to it, or delete it.',
      },
      { item: "local-1", message: 'Local mesh size "Hole" has no size. Enter it.' },
    ]);
  });
});

describe("bodies no support holds (M4.4)", () => {
  // Three bodies: a shell (faces 1-2), a nozzle (3-4) bonded to it, and a pad (5-6) bonded to the
  // nozzle; body 4 (face 7) touches nothing.
  const assembly = {
    bodies: [{ tag: 1, name: "Shell" }, { tag: 2, name: "Nozzle" }, { tag: 3, name: "Pad" }, { tag: 4 }],
    faces: [
      { tag: 1, bodies: [1] },
      { tag: 2, bodies: [1] },
      { tag: 3, bodies: [2] },
      { tag: 4, bodies: [2] },
      { tag: 5, bodies: [3] },
      { tag: 6, bodies: [3] },
      { tag: 7, bodies: [4] },
    ],
    bonds: [
      { faces: [2, 3] as [number, number], bodies: [1, 2] as [number, number] },
      { faces: [4, 5] as [number, number], bodies: [2, 3] as [number, number] },
    ],
  };

  type Status = "accepted" | "removed";

  function assemblySpec(bonds: [Status, Status], supportFaces: number[] = [1]): SimulationSpec {
    const s = spec();
    const [material] = s.materials;
    const [support] = s.supports;
    const [load] = s.loads;
    if (!material || !support || !load) throw new Error("incomplete fixture");
    return {
      ...s,
      bodies: [1, 2, 3, 4].map((tag) => ({ tag, material: material.id })),
      supports: [{ ...support, faces: supportFaces }],
      loads: [{ ...load, faces: [6] }] as SimulationSpec["loads"],
      bonds: [
        { faces: [2, 3], status: bonds[0] },
        { faces: [4, 5], status: bonds[1] },
      ],
    };
  }

  it("names a body that touches nothing and has no support", () => {
    expect(unheldBodies(assemblySpec(["accepted", "accepted"]), assembly)).toEqual([[4]]);
    expect(preRunProblems(assemblySpec(["accepted", "accepted"]), assembly)).toEqual([
      {
        item: "bodies",
        message: "Body 4 is not bonded to a held body and no support holds it, so it is free to move. Add a support on one of its faces.",
      },
    ]);
    expect(preRunProblems(assemblySpec(["accepted", "accepted"], [1, 7]), assembly)).toEqual([]);
  });

  it("counts a support on an edge as holding the bodies of the faces the edge bounds (ADR-105)", () => {
    const withEdges = { ...assembly, edges: [{ tag: 9, faces: [7] }] };
    const s = assemblySpec(["accepted", "accepted"]);
    const [support] = s.supports;
    if (!support) throw new Error("incomplete fixture");
    const held = { ...s, supports: [support, { ...support, id: "edge-1", faces: [], edges: [9] } as SimulationSpec["supports"][0]] };
    expect(unheldBodies(held, withEdges)).toEqual([]);
    expect(preRunProblems(held, withEdges)).toEqual([]);
    expect(preRunProblems(held, { ...withEdges, edges: [{ tag: 8, faces: [7] }] })).toEqual([
      { item: "edge-1", message: 'Support "Fixed support 1" uses edge 9, which the geometry does not have.' },
      {
        item: "bodies",
        message: "Body 4 is not bonded to a held body and no support holds it, so it is free to move. Add a support on one of its faces.",
      },
    ]);
  });

  it("follows bonds through bodies that hold each other, and stops at removed ones", () => {
    expect(unheldBodies(assemblySpec(["accepted", "removed"], [1, 7]), assembly)).toEqual([[3]]);
    expect(assemblyMessages(assemblySpec(["accepted", "removed"], [1, 7]))).toEqual([
      'Body "Pad" is not bonded to a held body and no support holds it, so it is free to move. Add a support on one of its faces, or restore a removed bond under Bonds that joins it to a held body.',
    ]);
    expect(unheldBodies(assemblySpec(["removed", "accepted"], [1, 7]), assembly)).toEqual([[2, 3]]);
    expect(assemblyMessages(assemblySpec(["removed", "accepted"], [1, 7]))).toEqual([
      'Bodies "Nozzle" and "Pad" are bonded only to each other and no support holds them, so they are free to move. Add a support on a face of one of them, or restore a removed bond under Bonds that joins them to a held body.',
    ]);
    // A support on the pad holds the nozzle through their bond.
    expect(unheldBodies(assemblySpec(["removed", "accepted"], [1, 5, 7]), assembly)).toEqual([]);
  });

  it("joins bodies through the bonds Re-detect found, which the preparation does not list (M20.13a)", () => {
    // Body 4 is bonded to the shell only by a pair Re-detect found at a wider tolerance.
    const s = assemblySpec(["accepted", "accepted"]);
    const found = redetectedBonds(
      s,
      assembly,
      [
        { faces: [3, 2], area: 1e-4, gap: 0, overlap: 0 },
        { faces: [4, 5], area: 1e-4, gap: 0, overlap: 0 },
        { faces: [1, 7], area: 2e-4, gap: 3e-4, overlap: 0 },
      ],
      { tolerance: { value: 0.5, unit: "mm" }, preparationId: "p1" },
    );
    expect(found.bonds).toEqual([
      { faces: [2, 3], status: "accepted", area: 1e-4, gap: 0, overlap: 0 },
      { faces: [4, 5], status: "accepted", area: 1e-4, gap: 0, overlap: 0 },
      { faces: [1, 7], status: "detected", area: 2e-4, gap: 3e-4, overlap: 0 },
    ]);
    expect(found.bondDetection).toEqual({ tolerance: { value: 0.5, unit: "mm" }, preparationId: "p1", redetected: true });
    const redetected = { ...s, ...found };
    expect(bondCandidates(redetected, assembly).get("1-7")).toEqual([1, 4]);
    expect(unheldBodies(redetected, assembly)).toEqual([]);
    expect(preRunProblems(redetected, assembly)).toEqual([]);
    // Without Re-detect the pair is no candidate of the preparation, and joins nothing.
    const listed = { ...s, bonds: found.bonds };
    expect(unheldBodies(listed, assembly)).toEqual([[4]]);
  });

  it("drops a pair Re-detect no longer finds", () => {
    const s = assemblySpec(["accepted", "removed"]);
    const found = redetectedBonds(s, assembly, [{ faces: [4, 5], area: 1e-4, gap: 0, overlap: 2e-5 }], {
      tolerance: { value: 0.05, unit: "mm" },
      preparationId: "p1",
    });
    expect(found.bonds).toEqual([{ faces: [4, 5], status: "removed", area: 1e-4, gap: 0, overlap: 2e-5 }]);
  });

  it("refuses a detection tolerance that is not a length greater than zero", () => {
    const s = assemblySpec(["accepted", "accepted"], [1, 7]);
    const at = (tolerance: { value: number; unit: string }) =>
      preRunProblems({ ...s, bondDetection: { tolerance, preparationId: "p1", redetected: false } }, assembly);
    expect(at({ value: 0.1, unit: "mm" })).toEqual([]);
    expect(at({ value: 0, unit: "mm" })).toEqual([
      { item: "bonds", message: "The bonds' detection tolerance must be greater than zero; it is 0 mm." },
    ]);
    expect(at({ value: 1, unit: "MPa" })[0]?.message).toMatch(/not a length unit/);
  });

  it("counts a bond still to be reviewed as tied", () => {
    const { bonds: _, ...older } = assemblySpec(["accepted", "accepted"], [1, 7]);
    expect(unheldBodies(older, assembly)).toEqual([]);
  });

  it("says nothing for one body, before any support has faces, or without each face's body", () => {
    expect(unheldBodies(spec(), topology)).toEqual([]);
    expect(unheldBodies(assemblySpec(["removed", "removed"], []), assembly)).toEqual([]);
    const older = { ...assembly, faces: assembly.faces.map(({ tag }) => ({ tag })) };
    expect(unheldBodies(assemblySpec(["removed", "removed"]), older)).toEqual([]);
  });

  it("joins bodies that share a face (share topology, M20.6b) without a bond", () => {
    // Body 4 shares face 8 with the shell: held through it, with no bond between them.
    const sharing = {
      ...assembly,
      faces: [...assembly.faces, { tag: 8, bodies: [1, 4] }],
    };
    expect(unheldBodies(assemblySpec(["accepted", "accepted"]), sharing)).toEqual([]);
    expect(preRunProblems(assemblySpec(["accepted", "accepted"]), sharing)).toEqual([]);
    // The pad shares a face with body 4 only, and the nozzle's bond to it is removed: the pad and
    // body 4 hang together, and body 4's support on face 7 holds them both.
    const apart = {
      ...assembly,
      faces: [...assembly.faces, { tag: 8, bodies: [3, 4] }],
    };
    expect(unheldBodies(assemblySpec(["accepted", "removed"]), apart)).toEqual([[3, 4]]);
    expect(unheldBodies(assemblySpec(["accepted", "removed"], [1, 7]), apart)).toEqual([]);
  });

  function assemblyMessages(s: SimulationSpec): string[] {
    return preRunProblems(s, assembly).map((p) => p.message);
  }
});

describe("a face set to follow in two bonds (SPEC 7.1 UX item 3; M20.27, ADR-255)", () => {
  // A plate (faces 1-2) with two lugs on its top face 2: lug A (faces 3-4), lug B (faces 5-6).
  const assembly = {
    bodies: [{ tag: 1, name: "Plate" }, { tag: 2, name: "Lug A" }, { tag: 3 }],
    faces: [
      { tag: 1, bodies: [1] },
      { tag: 2, bodies: [1] },
      { tag: 3, bodies: [2] },
      { tag: 4, bodies: [2] },
      { tag: 5, bodies: [3] },
      { tag: 6, bodies: [3] },
    ],
    bonds: [
      { faces: [2, 3] as [number, number], bodies: [1, 2] as [number, number] },
      { faces: [2, 5] as [number, number], bodies: [1, 3] as [number, number] },
    ],
  };

  type Side = { status?: "detected" | "accepted" | "removed"; slave?: number };

  function platedSpec(first: Side, second: Side, analysis: SimulationSpec["analysis"] = "linear_static"): SimulationSpec {
    const s = spec();
    const [material] = s.materials;
    const [support] = s.supports;
    const [load] = s.loads;
    if (!material || !support || !load) throw new Error("incomplete fixture");
    return {
      ...s,
      analysis,
      bodies: [1, 2, 3].map((tag) => ({ tag, material: material.id })),
      supports: [{ ...support, faces: [1] }],
      loads: [{ ...load, faces: [4] }] as SimulationSpec["loads"],
      bonds: [
        { faces: [2, 3], status: "accepted", ...first },
        { faces: [2, 5], status: "accepted", ...second },
      ],
    };
  }

  const error = {
    item: "bonds",
    message:
      'Face 2 of body "Plate" is set to follow the other face in 2 bonds (faces 2 and 3, faces 2 and 5). A face may follow one face only, since each of its nodes can be tied once. Under Connections, leave it following in one of these bonds: swap the sides of the others, set them back to Automatic, or remove them.',
  };

  it("is an Error that stops the run when the user chose both sides", () => {
    const s = platedSpec({ slave: 2 }, { slave: 2 });
    expect([...chosenTwice(s, assembly)].map(([face, bonds]) => [face, bonds.map((b) => b.faces)])).toEqual([[2, [[2, 3], [2, 5]]]]);
    expect(followsTwiceMessages(s, assembly)).toEqual([error.message]);
    expect(preRunProblems(s, assembly)).toEqual([error]);
    // The setup itself may be saved with it: the Error is the run's.
    expect(simulationSpecProblems(s, assembly)).toEqual([]);
    // Without the topology the face goes by its tag alone.
    expect(followsTwiceMessages(s)).toEqual([error.message.replace('Face 2 of body "Plate"', "Face 2")]);
  });

  it("is no Error once one of the two is swapped, set back to Automatic or removed", () => {
    for (const second of [{ slave: 5 }, {}, { slave: 2, status: "removed" as const }]) {
      const s = platedSpec({ slave: 2 }, second);
      expect(chosenTwice(s, assembly).size).toBe(0);
      // (A removed bond leaves its lug unheld, which is the bodies' own message.)
      expect(preRunProblems(s, assembly).filter((p) => p.item === "bonds")).toEqual([]);
    }
    expect(preRunProblems(platedSpec({ slave: 2 }, { slave: 5 }), assembly)).toEqual([]);
  });

  it("leaves the finer-side rule's own pick to the run: no side chosen, no Error", () => {
    expect(preRunProblems(platedSpec({}, {}), assembly)).toEqual([]);
    // A spec saved before M4.2 has no bond list at all.
    const { bonds: _none, ...older } = platedSpec({}, {});
    expect(chosenTwice(older, assembly).size).toBe(0);
  });

  it("stops a modal run too, where bonds tie as they do in a static one", () => {
    const s = platedSpec({ slave: 2 }, { slave: 2 }, "modal");
    expect(preRunProblems(s, assembly)).toContainEqual(error);
  });

  it("refuses a setup whose bond names a face that is not of the pair", () => {
    const s = platedSpec({ slave: 4 }, {});
    expect(simulationSpecProblems(s, assembly)).toEqual([
      {
        item: "bonds",
        message:
          "The bond between faces 2 and 3 names face 4 as the face that follows, which is neither of its faces. Swap the bond's sides again under Connections.",
      },
    ]);
    // Such a bond is no side chosen for face 4, so it is not counted as following twice.
    expect(chosenTwice(platedSpec({ slave: 4 }, { slave: 4 }), assembly).size).toBe(0);
  });

  it("keeps a pair's chosen side through Re-detect, as it keeps its review", () => {
    const s = platedSpec({ slave: 3 }, { status: "removed", slave: 2 });
    const found = redetectedBonds(
      s,
      assembly,
      [
        { faces: [3, 2], area: 1e-4, gap: 0, overlap: 0 },
        { faces: [2, 5], area: 1e-4, gap: 0, overlap: 0 },
        { faces: [4, 6], area: 2e-4, gap: 3e-4, overlap: 0 },
      ],
      { tolerance: { value: 0.5, unit: "mm" }, preparationId: "p1" },
    );
    expect(found.bonds).toEqual([
      { faces: [2, 3], status: "accepted", area: 1e-4, gap: 0, overlap: 0, slave: 3 },
      { faces: [2, 5], status: "removed", area: 1e-4, gap: 0, overlap: 0, slave: 2 },
      { faces: [4, 6], status: "detected", area: 2e-4, gap: 3e-4, overlap: 0 },
    ]);
  });
});

describe("pre-run validation of a steady-state thermal analysis (M5.1)", () => {
  function thermal(): SimulationSpec {
    const s = spec();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    return {
      ...s,
      analysis: "steady_thermal",
      supports: [],
      materials: [{ ...steel, thermalConductivity: { value: 45, unit: "W/(m·K)" } }],
      loads: [
        { id: "hot", type: "fixed_temperature", name: "Hot", faces: [1], temperature: { value: 100, unit: "°C" } },
      ],
    };
  }

  it("finds nothing to fix in a complete thermal setup, which needs no support or elastic values", () => {
    const s = thermal();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    expect(preRunProblems({ ...s, materials: [{ ...steel, youngsModulus: null, poissonsRatio: null }] }, topology)).toEqual([]);
  });

  it("asks for a conductivity, a fixed temperature and its faces and value", () => {
    const s = thermal();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    expect(preRunProblems({ ...s, materials: [{ ...steel, thermalConductivity: null }], loads: [] }, topology)).toEqual([
      {
        item: "steel",
        message: 'Material "Structural steel" has no thermal conductivity, which a thermal analysis needs. Enter it.',
      },
      {
        item: "loads",
        message:
          "There is no fixed temperature, convection or radiation, so the temperatures are not set anywhere. Add one under Loads.",
      },
    ]);
    expect(
      messages({
        ...s,
        loads: [{ id: "hot", type: "fixed_temperature", name: "Hot", faces: [], temperature: null }],
      }),
    ).toEqual([
      'Load "Hot" has no faces. Select the faces it holds and add them to it.',
      'Load "Hot" has no temperature. Enter it.',
    ]);
  });

  it("flags supports and structural loads in a thermal analysis, and a fixed temperature in a static one", () => {
    const s = thermal();
    const fixture = spec();
    expect(preRunProblems({ ...s, supports: fixture.supports, loads: [...s.loads, ...fixture.loads] }, topology)).toEqual([
      {
        item: "fixed-1",
        message:
          'Fixed support "Fixed support 1" has no effect in a steady-state thermal analysis. Delete it, or set the analysis type to linear static.',
      },
      {
        item: "pressure-1",
        message:
          'Pressure "Pressure 1" has no effect in a steady-state thermal analysis. Delete it, or set the analysis type to linear static.',
      },
    ]);
    expect(preRunProblems({ ...fixture, loads: [...fixture.loads, ...s.loads] }, topology)).toEqual([
      {
        item: "hot",
        message: 'Fixed temperature "Hot" has no effect in a linear static analysis. Delete it, or set the analysis type to steady-state thermal.',
      },
    ]);
  });

  it("lets a bond carry the temperature to a body and asks for one on every group (M5.6)", () => {
    const assembly = {
      bodies: [{ tag: 1, name: "Base" }, { tag: 2, name: "Lug" }],
      faces: [
        { tag: 1, bodies: [1] },
        { tag: 2, bodies: [1] },
        { tag: 3, bodies: [2] },
      ],
      bonds: [{ faces: [2, 3] as [number, number], bodies: [1, 2] as [number, number] }],
    };
    const s = { ...thermal(), bodies: [{ tag: 1, material: "steel" }, { tag: 2, material: "steel" }] };
    // The bond to Base, which has the fixed temperature, sets Lug's temperature too.
    expect(preRunProblems(s, assembly)).toEqual([]);
    expect(preRunProblems({ ...s, analysis: "thermal_stress" as const }, assembly).map((p) => p.item)).not.toContain("bodies");
    const apart = { ...s, bonds: [{ faces: [2, 3] as [number, number], status: "removed" as const }] };
    expect(preRunProblems(apart, assembly).map((p) => p.message)).toEqual([
      'Body "Lug" has no fixed temperature, convection or radiation and is not bonded to a body that has one, so its temperature is not set. Add one on one of its faces, or restore a removed bond under Bonds that joins it to a body that has one.',
    ]);
    const both = { ...apart, loads: [...apart.loads, { ...(apart.loads[0] as SimulationSpec["loads"][0]), id: "lug", faces: [3] }] };
    expect(preRunProblems(both, assembly)).toEqual([]);
    const three = {
      bodies: [...assembly.bodies, { tag: 3, name: "Pad" }],
      faces: [...assembly.faces, { tag: 4, bodies: [3] }, { tag: 5, bodies: [3] }, { tag: 6, bodies: [2] }],
      bonds: [...assembly.bonds, { faces: [5, 6] as [number, number], bodies: [2, 3] as [number, number] }],
    };
    const chained = { ...s, bodies: [...s.bodies, { tag: 3, material: "steel" }] };
    expect(preRunProblems(chained, three)).toEqual([]);
    const pair = {
      ...chained,
      bonds: [
        { faces: [2, 3] as [number, number], status: "removed" as const },
        { faces: [5, 6] as [number, number], status: "accepted" as const },
      ],
    };
    expect(preRunProblems(pair, three).map((p) => p.message)).toEqual([
      'Bodies "Lug" and "Pad" are bonded only to each other and none has a fixed temperature, convection or radiation, so their temperatures are not set. Add one on a face of one of them, or restore a removed bond under Bonds that joins them to a body that has one.',
    ]);
  });

  it("asks each M5.2 load for its values, faces and bodies (M5.2)", () => {
    const s = thermal();
    expect(
      messages({
        ...s,
        loads: [
          ...s.loads,
          { id: "q", type: "heat_flux", name: "Q", faces: [], flux: null },
          { id: "h", type: "convection", name: "H", faces: [2], coefficient: null, ambientTemperature: null },
          { id: "r", type: "radiation", name: "R", faces: [3], emissivity: null, ambientTemperature: null },
          { id: "g", type: "heat_generation", name: "G", bodies: [], power: null },
        ],
      }),
    ).toEqual([
      'Load "Q" has no faces. Select the faces it acts on and add them to it.',
      'Load "Q" has no heat flux. Enter it.',
      'Load "H" has no convection coefficient. Enter it.',
      'Load "H" has no ambient temperature. Enter it.',
      'Load "R" has no emissivity. Enter it.',
      'Load "R" has no ambient temperature. Enter it.',
      'Load "G" has no bodies. Pick the bodies that produce the heat.',
      'Load "G" has no heat generation. Enter it.',
    ]);
  });

  it("lets convection or radiation set the temperature without a fixed temperature (M5.2)", () => {
    const s = thermal();
    const air = { value: 20, unit: "°C" };
    const loads: SimulationSpec["loads"] = [
      { id: "q", type: "heat_flux", name: "Q", faces: [1], flux: { value: 2, unit: "kW/m²" } },
      { id: "h", type: "convection", name: "H", faces: [2], coefficient: { value: 10, unit: "W/(m²·K)" }, ambientTemperature: air },
    ];
    expect(preRunProblems({ ...s, loads }, topology)).toEqual([]);
    expect(preRunProblems({ ...s, loads: loads.slice(0, 1) }, topology).map((p) => p.item)).toEqual(["loads"]);
  });

  it("refuses a heat load on a fixed face and a second convection or radiation on a face (M5.2)", () => {
    const s = thermal();
    const air = { value: 20, unit: "°C" };
    const h = { type: "convection" as const, faces: [1, 2], coefficient: { value: 10, unit: "W/(m²·K)" }, ambientTemperature: air };
    const r = { type: "radiation" as const, faces: [2], emissivity: 0.5, ambientTemperature: air };
    expect(
      preRunProblems(
        {
          ...s,
          loads: [
            ...s.loads,
            { id: "h1", name: "Air", ...h },
            { id: "h2", name: "Wind", ...h, faces: [2] },
            { id: "r1", name: "Sky", ...r },
            { id: "r2", name: "Sun", ...r },
            { id: "q", type: "heat_flux", name: "Q", faces: [2], flux: { value: 1, unit: "W/m²" } },
            { id: "q2", type: "heat_flux", name: "Q2", faces: [2], flux: { value: 1, unit: "W/m²" } },
          ],
        },
        topology,
      ),
    ).toEqual([
      {
        item: "h1",
        message: 'Convection "Air" acts on face 1, which fixed temperature "Hot" holds, so it would have no effect. Remove the face from one of them.',
      },
      {
        item: "h2",
        message: 'Convection "Air" and "Wind" both act on face 2. Give each face one convection; combine them into one if both are meant.',
      },
      {
        item: "r2",
        message: 'Radiation "Sky" and "Sun" both act on face 2. Give each face one radiation; combine them into one if both are meant.',
      },
    ]);
  });

  it("checks the units and the bodies of the M5.2 loads (M5.2)", () => {
    const s = thermal();
    const air = { value: 20, unit: "°C" };
    expect(
      messages({
        ...s,
        loads: [
          ...s.loads,
          { id: "q", type: "heat_flux", name: "Q", faces: [2], flux: { value: 1, unit: "W/(m²·K)" } },
          { id: "h", type: "convection", name: "H", faces: [2], coefficient: { value: 0, unit: "W/(m²·K)" }, ambientTemperature: air },
          { id: "g", type: "heat_generation", name: "G", bodies: [1, 9], power: { value: 1, unit: "W/m³" } },
        ],
      }),
    ).toEqual([
      'The heat flux of load "Q" is given in "W/(m²·K)", which is not a heat flux unit. Use one of: W/m², kW/m², W/mm², BTU/(h·ft²).',
      'The coefficient of load "H" must be greater than zero; it is 0 W/(m²·K).',
      'Load "G" uses body 9, which the geometry does not have.',
    ]);
  });
});

describe("pre-run validation of a thermal stress analysis (M5.4)", () => {
  function thermalStress(): SimulationSpec {
    const s = spec();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    return {
      ...s,
      analysis: "thermal_stress",
      stressFreeTemperature: { value: 20, unit: "°C" },
      materials: [
        {
          ...steel,
          thermalConductivity: { value: 45, unit: "W/(m·K)" },
          thermalExpansion: { value: 12, unit: "µm/(m·K)" },
        },
      ],
      loads: [{ id: "hot", type: "fixed_temperature", name: "Hot", faces: [3], temperature: { value: 100, unit: "°C" } }],
    };
  }

  it("finds nothing to fix with supports, a fixed temperature and no structural load", () => {
    expect(preRunProblems(thermalStress(), topology)).toEqual([]);
  });

  it("takes structural and thermal loads together", () => {
    const s = thermalStress();
    expect(preRunProblems({ ...s, loads: [...s.loads, ...spec().loads] }, topology)).toEqual([]);
  });

  it("asks for the stress-free temperature, a conductivity, a thermal expansion, a support and a temperature", () => {
    const s = thermalStress();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    expect(
      preRunProblems(
        {
          ...s,
          stressFreeTemperature: null,
          supports: [],
          loads: [],
          materials: [{ ...steel, thermalConductivity: null, thermalExpansion: null }],
        },
        topology,
      ),
    ).toEqual([
      {
        item: "steel",
        message: 'Material "Structural steel" has no thermal conductivity, which a thermal analysis needs. Enter it.',
      },
      {
        item: "loads",
        message:
          "There is no fixed temperature, convection or radiation, so the temperatures are not set anywhere. Add one under Loads.",
      },
      {
        item: "analysis",
        message:
          "There is no stress-free temperature, the temperature at which the bodies have no thermal strain. Enter it under Analysis.",
      },
      {
        item: "steel",
        message: 'Material "Structural steel" has no thermal expansion, which a thermal stress analysis needs. Enter it.',
      },
      { item: "supports", message: "There is no support, so the part is free to move. Add a support under Supports." },
    ]);
  });

  it("flags a uniform temperature change, whose temperatures the thermal step replaces", () => {
    const s = thermalStress();
    expect(
      messages({
        ...s,
        loads: [...s.loads, { id: "dt", type: "temperature", name: "Warm", change: { value: 10, unit: "K" } }],
      }),
    ).toEqual([
      'Temperature change "Warm" has no effect in a thermal stress analysis, whose temperatures come from its thermal step. Delete it, or set the analysis type to linear static.',
    ]);
  });

  it("asks thermal loads for their values and checks the stress-free temperature's unit", () => {
    const s = thermalStress();
    expect(
      messages({
        ...s,
        stressFreeTemperature: { value: 20, unit: "K/m" },
        loads: [...s.loads, { id: "h", type: "convection", name: "Air", faces: [2], coefficient: null, ambientTemperature: null }],
      }),
    ).toEqual([
      'The stress-free temperature is given in "K/m", which is not a temperature unit. Use one of: K, °C, °F.',
      'Load "Air" has no convection coefficient. Enter it.',
      'Load "Air" has no ambient temperature. Enter it.',
    ]);
  });
});

describe("pre-run validation of temperatures given by a formula (M21.14, ADR-293)", () => {
  function byFormula(expression = "20 + 0.1 * sqrt(x^2 + y^2) + 0.05 * z"): SimulationSpec {
    const s = spec();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    return {
      ...s,
      analysis: "thermal_stress",
      stressFreeTemperature: { value: 20, unit: "°C" },
      temperatureField: { type: "formula", formula: { expression, lengthUnit: "mm", unit: "°C" } },
      materials: [{ ...steel, thermalConductivity: null, thermalExpansion: { value: 12, unit: "µm/(m·K)" } }],
      loads: [],
    };
  }

  it("needs no conductivity, no thermal load and no structural load", () => {
    expect(preRunProblems(byFormula(), topology)).toEqual([]);
  });

  it("takes structural loads", () => {
    expect(preRunProblems({ ...byFormula(), loads: spec().loads }, topology)).toEqual([]);
  });

  it("flags a thermal load and a uniform temperature change, in the deck generator's words", () => {
    expect(
      messages({
        ...byFormula(),
        loads: [
          { id: "hot", type: "fixed_temperature", name: "Hot", faces: [3], temperature: { value: 100, unit: "°C" } },
          { id: "dt", type: "temperature", name: "Warm", change: { value: 10, unit: "K" } },
        ],
      }),
    ).toEqual([
      'Fixed temperature "Hot" has no effect while the temperatures are given by a formula, which replaces the thermal step. Delete it, or let the thermal step solve the temperatures under Analysis.',
      'Temperature change "Warm" has no effect in a thermal stress analysis, whose temperatures come from a formula. Delete it, or set the analysis type to linear static.',
    ]);
  });

  it("asks for the formula, then for one that reads", () => {
    expect(messages(byFormula(" \t"))).toEqual(["The temperature formula is empty. Enter it under Analysis."]);
    expect(messages(byFormula("20 + 2x"))).toEqual([
      'The temperature formula cannot be read. Expected an operator before "x" at character 7. Write * for a product. Correct it.',
    ]);
    // A decimal comma inside max is never taken as the mark between two values (M24.38).
    expect(messages(byFormula("max(20, 1,5*x)"))).toEqual([
      'The temperature formula cannot be read. "1,5" at character 9 can be read two ways. Type 1.5 if the comma marks decimals, or 1, 5 with a space if it separates two values. Correct it.',
    ]);
  });

  it("refuses units of the wrong kind when the setup is saved", () => {
    const s = byFormula();
    const field = { type: "formula" as const, formula: { expression: "x", lengthUnit: "°C", unit: "mm" } };
    expect(simulationSpecProblems({ ...s, temperatureField: field }).map((p) => p.message)).toEqual([
      'The length unit of the temperature formula is "°C", which is not a length unit. Use one of: m, cm, mm, in, ft.',
      'The unit of the temperature formula is "mm", which is not a temperature unit. Use one of: K, °C, °F.',
    ]);
  });

  it("reads temperature tables, but not the conductivity's", () => {
    const s = byFormula();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    const table = { temperatureUnit: "°C", unit: "W/(m·K)", rows: [] };
    expect(messages({ ...s, materials: [{ ...steel, thermalConductivityTable: table }] })).toEqual([]);
    expect(
      messages({
        ...s,
        materials: [{ ...steel, youngsModulus: null, youngsModulusTable: { temperatureUnit: "°C", unit: "GPa", rows: [] } }],
      }),
    ).toEqual([
      'The Young\'s modulus table of material "Structural steel" has no rows. Give at least two, or delete the table.',
    ]);
  });

  it("is kept, unread, by the other analyses", () => {
    expect(messages({ ...byFormula("2x"), analysis: "linear_static", loads: spec().loads })).toEqual([]);
  });
});

describe("pre-run validation of temperature tables (M5.5)", () => {
  const conductivity = {
    temperatureUnit: "°C",
    unit: "W/(m·K)",
    rows: [
      { temperature: 20, value: 50 },
      { temperature: 400, value: 38 },
    ],
  };
  function withTables(analysis: SimulationSpec["analysis"]): SimulationSpec {
    const s = spec();
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    const thermal = analysis !== "linear_static";
    return {
      ...s,
      analysis,
      ...(analysis === "thermal_stress" ? { stressFreeTemperature: { value: 20, unit: "°C" } } : {}),
      ...(analysis === "steady_thermal" ? { supports: [] } : {}),
      materials: [
        {
          ...steel,
          youngsModulus: null,
          poissonsRatio: null,
          youngsModulusTable: { temperatureUnit: "°C", unit: "GPa", rows: [{ temperature: 20, value: 200 }, { temperature: 400, value: 175 }] },
          poissonsRatioTable: { temperatureUnit: "°C", rows: [{ temperature: 20, value: 0.29 }, { temperature: 400, value: 0.31 }] },
          thermalExpansionTable: {
            temperatureUnit: "°C",
            unit: "µm/(m·K)",
            referenceTemperature: { value: 20, unit: "°C" },
            rows: [{ temperature: 100, value: 12 }, { temperature: 400, value: 13.5 }],
          },
          thermalConductivityTable: conductivity,
        },
      ],
      loads: thermal ? [{ id: "hot", type: "fixed_temperature", name: "Hot", faces: [3], temperature: { value: 100, unit: "°C" } }] : s.loads,
    };
  }

  it("takes tables in place of single values where temperatures are solved", () => {
    expect(messages(withTables("thermal_stress"))).toEqual([]);
    expect(messages(withTables("steady_thermal"))).toEqual([]);
  });

  it("asks a linear static analysis for the single values", () => {
    expect(messages(withTables("linear_static"))).toEqual([
      'Material "Structural steel" has no Young\'s modulus. Enter it. A linear static analysis uses the single value, not the table.',
      'Material "Structural steel" has no Poisson\'s ratio. Enter it. A linear static analysis uses the single value, not the table.',
    ]);
  });

  it("lists what a table still needs", () => {
    const s = withTables("thermal_stress");
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    const broken: SimulationSpec = {
      ...s,
      materials: [
        {
          ...steel,
          thermalConductivityTable: { ...conductivity, rows: [{ temperature: 20, value: 50 }, { temperature: 20, value: null }, { temperature: 10, value: 0 }] },
          poissonsRatioTable: { temperatureUnit: "°C", rows: [{ temperature: 20, value: 0.5 }] },
          thermalExpansionTable: { temperatureUnit: "°C", unit: "µm/(m·K)", referenceTemperature: null, rows: [] },
        },
      ],
    };
    expect(messages(broken)).toEqual([
      'The Poisson\'s ratio table of material "Structural steel" has one row. Give at least two, or delete the table.',
      'The Poisson\'s ratio table of material "Structural steel": row 1 must be between -1 and 0.5.',
      'The thermal expansion table of material "Structural steel" has no rows. Give at least two, or delete the table.',
      'The thermal expansion table of material "Structural steel" has no reference temperature, the temperature its mean coefficients are measured from. Enter it.',
      'The thermal conductivity table of material "Structural steel": row 2 is not complete. Fill it in, or delete the row.',
      'The thermal conductivity table of material "Structural steel": row 3 is not hotter than row 2. List the rows in rising temperature.',
      'The thermal conductivity table of material "Structural steel": row 3 must be greater than zero.',
    ]);
  });

  it("refuses units of the wrong kind when the setup is saved", () => {
    const s = withTables("thermal_stress");
    const [steel] = s.materials;
    if (!steel) throw new Error("no material");
    expect(
      messages({
        ...s,
        materials: [
          {
            ...steel,
            thermalConductivityTable: { ...conductivity, temperatureUnit: "mm", unit: "GPa" },
            poissonsRatioTable: { temperatureUnit: "K", unit: "GPa", rows: [{ temperature: 300, value: 0.3 }, { temperature: 400, value: 0.3 }] },
          },
        ],
      }),
    ).toEqual([
      'The Poisson\'s ratio table of material "Structural steel" has a unit, "GPa"; Poisson\'s ratio has none. Remove it.',
      'The thermal conductivity table of material "Structural steel" gives temperatures in "mm", which is not a temperature unit. Use one of: K, °C, °F.',
      'The thermal conductivity table of material "Structural steel" is given in "GPa", which is not a thermal conductivity unit. Use one of: W/(m·K), W/(m·°C), W/(mm·K), BTU/(h·ft·°F), BTU·in/(h·ft²·°F).',
    ]);
  });
});

describe("pre-run validation of a modal analysis (M6.1)", () => {
  function modal(): SimulationSpec {
    const s = spec();
    return {
      ...s,
      analysis: "modal",
      modes: 10,
      solver: "spooles",
      loads: [],
      materials: [{ ...s.materials[0], density: { value: 7850, unit: "kg/m³" } } as SimulationSpec["materials"][0]],
    };
  }

  it("runs a complete modal setup, and one with no support at all", () => {
    expect(preRunProblems(modal(), topology)).toEqual([]);
    expect(preRunProblems({ ...modal(), supports: [] }, topology)).toEqual([]);
  });

  it("runs a modal setup that names no solver, which SPOOLES then solves (M22.28, ADR-410)", () => {
    const { solver: _, ...unnamed } = modal();
    expect(specSolver(unnamed)).toBe("spooles");
    expect(preRunProblems(unnamed, topology)).toEqual([]);
    expect(preRunProblems({ ...unnamed, supports: [] }, topology)).toEqual([]);
  });

  it("asks for SPOOLES instead of a PaStiX the setup names, held or not (ADR-072)", () => {
    const message =
      "PaStiX is not used for modal analysis: in ClearFEA's solver benchmark it stopped with a memory error on about one modal run in three. Choose SPOOLES as the equation solver.";
    const named = { ...modal(), solver: "pastix" as const };
    for (const s of [named, { ...named, supports: [] }]) {
      expect(preRunProblems(s, topology)).toEqual([{ item: "run", message }]);
    }
  });

  it("asks for the number of modes, the density and a direct solver", () => {
    const s = modal();
    const noDensity = { ...s.materials[0], density: null } as SimulationSpec["materials"][0];
    expect(preRunProblems({ ...s, modes: null, materials: [noDensity], solver: "iterative_scaling" }, topology)).toEqual([
      {
        item: "analysis",
        message: "There is no number of modes. Enter how many natural frequencies to find under Analysis.",
      },
      {
        item: "run",
        message:
          "Iterative scaling cannot find natural frequencies: CalculiX's iterative solvers do not work in a modal analysis. Choose SPOOLES as the equation solver.",
      },
      {
        item: "steel",
        message: 'Material "Structural steel" has no density, which a modal analysis needs for the mass. Enter it.',
      },
    ]);
  });

  it("refuses loads and a prescribed displacement that moves its faces", () => {
    const s = modal();
    const moved = {
      ...s,
      loads: spec().loads,
      supports: [
        {
          id: "move",
          type: "displacement",
          name: "Moved",
          faces: [1],
          x: { value: 0, unit: "mm" },
          y: { value: 0.1, unit: "mm" },
          z: "free",
        },
      ],
    } as SimulationSpec;
    expect(messages(moved)).toEqual([
      'Support "Moved" moves its faces, which a modal analysis cannot do: it finds vibrations about the held position. Set its y component to 0 or free.',
      'Pressure "Pressure 1" has no effect in a modal analysis, which finds the natural frequencies of the bodies as they are held, without loads. Delete it, or set the analysis type to linear static.',
    ]);
  });

  it("does not report a body no support holds", () => {
    const two = { ...modal(), supports: [], solver: "spooles" as const, bodies: [{ tag: 1, material: "steel" }, { tag: 2, material: "steel" }] };
    expect(preRunProblems(two, { ...topology, bodies: [{ tag: 1 }, { tag: 2 }] })).toEqual([]);
  });
});

describe("the mesh's quality gate before a run (M20.9a, ADR-232; M20.35, ADR-265; M20.36, ADR-266)", () => {
  const rules: MeshGateRule[] = [
    { id: "jacobian_fail", level: "fail", unit: "elements", label: "Jacobian ratio 0 or less, or below 0.025", count: 3 },
    { id: "free_nodes", level: "fail", unit: "nodes", label: "Free nodes (used by no element)", count: 1 },
    { id: "volume_fail", level: "fail", unit: "elements", label: "Element volume 0 or less", count: 0 },
    { id: "skewness_warn", level: "warn", unit: "elements", label: "Skewness above 0.9", count: 1200 },
    { id: "aspect_warn", level: "warn", unit: "elements", label: "Aspect ratio above 10", count: 0 },
  ];
  function quality(verdict: "pass" | "warn" | "fail"): MeshQuality {
    const counted = rules.map((r) => ({
      ...r,
      count: verdict === "pass" || (verdict === "warn" && r.level === "fail") ? 0 : r.count,
    }));
    return {
      shapeMin: 0.3,
      shapeMean: 0.8,
      shapeHistogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      jacobianMin: 0.9,
      gate: { verdict, failedElements: verdict === "fail" ? 3 : 0, warnedElements: 1200, rules: counted },
      // One body, counted as a mesh made since M20.36 counts it.
      bodies: [{ tag: 1, element: "C3D10", elements: 600_000, warnedElements: 1200 }],
    };
  }
  /**
   * A warned mesh of several bodies: each body's elements and warned elements (null: not counted),
   * and the mesh's warned elements where the bodies do not count them.
   */
  function assembly(bodies: readonly [number, number | null][], total?: number): MeshQuality {
    const base = quality("warn");
    const gate = base.gate;
    if (gate === undefined) throw new Error("A warned mesh has a gate.");
    const warned = total ?? bodies.reduce((sum, [, w]) => sum + (w ?? 0), 0);
    return {
      ...base,
      gate: { ...gate, warnedElements: warned, rules: gate.rules.map((r) => (r.level === "warn" && r.count > 0 ? { ...r, count: warned } : r)) },
      bodies: bodies.map(([elements, w], i) => ({ tag: i + 1, element: "C3D10" as const, elements, ...(w === null ? {} : { warnedElements: w }) })),
    };
  }

  it("refuses a failed mesh with the rows that failed, acknowledged or not", () => {
    const message =
      "The mesh fails its quality gate, so it cannot be solved (Jacobian ratio 0 or less, or below 0.025: " +
      "3 elements; Free nodes (used by no element): 1 node). Refine the mesh where these are, with a smaller " +
      "size there or a smaller global size, and mesh again.";
    expect(meshGateProblem(quality("fail"), 45_000, false)).toBe(message);
    expect(meshGateProblem(quality("fail"), 45_000, true)).toBe(message);
    expect(meshWarningsNeedAcknowledgement(quality("fail"), 45_000)).toBe(false);
  });

  // The share (M20.35, ADR-265): 1,200 warned elements are 0.2 percent of 600,000.
  it("holds a mesh with more than 0.2 percent of its elements warned until its warnings are acknowledged", () => {
    expect(WARNED_SHARE_ACKNOWLEDGED).toBe(0.002);
    expect(WARNED_SHARE_WORDS).toBe("0.2 %");
    expect(meshGateProblem(quality("warn"), 45_000, false)).toBe(
      "The mesh's quality gate warns about 1,200 of its 45,000 elements, 2.7 %, which is more than 0.2 % (Skewness " +
        "above 0.9: 1,200 elements). Acknowledge the warnings to run on this mesh, or set a smaller local size where these are " +
        "and mesh again; the rest of the mesh can stay as it is.",
    );
    expect(meshGateProblem(quality("warn"), 45_000, true)).toBeNull();
    expect(meshWarningsNeedAcknowledgement(quality("warn"), 45_000)).toBe(true);
    // One element fewer in the mesh than the share exactly: held, and its share never reads "0.2 %".
    expect(meshWarningsNeedAcknowledgement(quality("warn"), 599_999)).toBe(true);
    expect(meshGateProblem(quality("warn"), 599_999, false)).toMatch(/of its 599,999 elements, 0.2000003 %, which is more than 0.2 % /);
  });

  it("lets a mesh with 0.2 percent of its elements warned, or fewer, run without the acknowledgement", () => {
    for (const elements of [600_000, 600_001, 5_000_000]) {
      expect(meshWarningsNeedAcknowledgement(quality("warn"), elements)).toBe(false);
      expect(meshGateProblem(quality("warn"), elements, false)).toBeNull();
      expect(meshGateProblem(quality("warn"), elements, true)).toBeNull();
    }
  });

  it("holds a warned mesh whose record's warned count is not a number, as one whose element count is not known", () => {
    const base = quality("warn");
    for (const warned of [Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      // A record the schema would refuse: read as written, it must not let the run through unasked.
      const damaged = { ...base, gate: { ...base.gate, warnedElements: warned } } as unknown as MeshQuality;
      expect(meshWarningsNeedAcknowledgement(damaged, 45_000_000)).toBe(true);
      expect(meshGateProblem(damaged, 45_000_000, false)).toBe(
        "The mesh's quality gate warns about some of its elements (Skewness above 0.9: 1,200 elements). Acknowledge the " +
          "warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
      );
      expect(meshGateProblem(damaged, 45_000_000, true)).toBeNull();
    }
  });

  it("holds a warned mesh whose element count is not known, since its share cannot be told", () => {
    for (const elements of [null, undefined, 0]) {
      expect(meshWarningsNeedAcknowledgement(quality("warn"), elements)).toBe(true);
      expect(meshGateProblem(quality("warn"), elements, false)).toBe(
        "The mesh's quality gate warns about 1,200 of its elements (Skewness above 0.9: 1,200 elements). Acknowledge the " +
          "warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
      );
      expect(meshGateProblem(quality("warn"), elements, true)).toBeNull();
    }
  });

  it("writes the warned share to two digits, and to more where it would read as the share a run asks from", () => {
    expect(warnedSharePercent(2, 21_000)).toBe("0.0095 %");
    expect(warnedSharePercent(27, 7_500)).toBe("0.36 %");
    expect(warnedSharePercent(1_200, 45_000)).toBe("2.7 %");
    expect(warnedSharePercent(7_851, 7_851)).toBe("100 %");
    expect(warnedSharePercent(42, 21_000)).toBe("0.2 %");
    expect(warnedSharePercent(41, 20_520)).toBe("0.2 %"); // 0.1998 percent: below, and reads as the share
    expect(warnedSharePercent(43, 21_000)).toBe("0.205 %"); // above: never reads as the share
    expect(warnedSharePercent(2_001, 1_000_000)).toBe("0.2001 %");
    expect(warnedSharePercent(1, 2_000_000)).toBe("under 0.001 %");
    expect(warnedSharePercent(0, 4_000)).toBe("0 %");
  });

  it("lets a passed mesh, and one made before the gate, run", () => {
    expect(meshGateProblem(quality("pass"), 45_000, false)).toBeNull();
    expect(meshWarningsNeedAcknowledgement(quality("pass"), 45_000)).toBe(false);
    const { gate: _, ...before } = quality("pass");
    expect(meshGateProblem(before, 45_000, false)).toBeNull();
    expect(meshWarningsNeedAcknowledgement(before, null)).toBe(false);
    expect(meshGateProblem(null, null, false)).toBeNull();
    expect(meshGateProblem(undefined, undefined, false)).toBeNull();
  });

  // The share of one body (M20.36, ADR-266): a thin pad warned through and through under the mesh's share.
  it("holds a mesh under the share when one body has more than 5 percent of its own elements warned, and names it", () => {
    expect(WARNED_BODY_SHARE_ACKNOWLEDGED).toBe(0.05);
    expect(WARNED_BODY_SHARE_WORDS).toBe("5 %");
    const pad = assembly([
      [24_179, 0],
      [42, 42],
    ]);
    expect(meshWarningsHeld(pad, 24_221)).toEqual({ mesh: false, bodies: [{ tag: 2, warned: 42, elements: 42 }], bodiesUnknown: false });
    expect(meshWarningsNeedAcknowledgement(pad, 24_221)).toBe(true);
    expect(meshGateProblem(pad, 24_221, false, new Map([[2, "Pad"]]))).toBe(
      "The mesh's quality gate warns about 42 of its 24,221 elements, 0.17 % (Skewness above 0.9: 42 elements). " +
        'Body "Pad" has 42 of its 42 elements outside a warning limit (100 %), more than 5 % of the body. ' +
        "Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
    );
    // Without names, by tag.
    expect(meshGateProblem(pad, 24_221, false)).toContain("Body 2 has 42 of its 42 elements outside a warning limit (100 %)");
    expect(meshGateProblem(pad, 24_221, true)).toBeNull();
  });

  it("does not hold a body exactly at 5 percent of its elements, and holds one element above it", () => {
    const at = assembly([
      [99_000, 0],
      [1_000, 50],
    ]);
    expect(meshWarningsHeld(at, 100_000)).toBeNull();
    expect(meshGateProblem(at, 100_000, false)).toBeNull();
    const above = assembly([
      [99_000, 0],
      [1_000, 51],
    ]);
    expect(meshWarningsHeld(above, 100_000)?.bodies).toEqual([{ tag: 2, warned: 51, elements: 1_000 }]);
    // A body of fewer than 20 elements is held from its first warned element.
    expect(meshWarningsNeedAcknowledgement(assembly([[99_981, 0], [19, 1]]), 100_000)).toBe(true);
    expect(meshWarningsNeedAcknowledgement(assembly([[99_980, 0], [20, 1]]), 100_000)).toBe(false);
  });

  it("says why when both the mesh and its bodies hold a run, the bodies with the largest share first and the rest counted", () => {
    const many = assembly([
      [10_000, 30],
      [100, 10],
      [200, 200],
      [50, 5],
      [400, 40],
    ]);
    const held = meshWarningsHeld(many, 10_750);
    expect(held?.mesh).toBe(true);
    expect(held?.bodies.map((b) => b.tag)).toEqual([3, 2, 4, 5]);
    expect(meshGateProblem(many, 10_750, false)).toBe(
      "The mesh's quality gate warns about 285 of its 10,750 elements, 2.7 %, which is more than 0.2 % (Skewness above 0.9: 285 elements). " +
        "Body 3 (200 of its 200 elements, 100 %), body 2 (10 of its 100 elements, 10 %), body 4 (5 of its 50 elements, 10 %) and 1 more body " +
        "each have more than 5 % of their elements outside a warning limit. " +
        "Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
    );
  });

  it("holds a mesh of several bodies made before each body's warned elements were counted, and says why", () => {
    const before = assembly(
      [
        [17_801, null],
        [125, null],
      ],
      21,
    );
    expect(warnedBodies(before)).toBeNull();
    expect(meshWarningsHeld(before, 17_926)).toEqual({ mesh: false, bodies: [], bodiesUnknown: true });
    expect(meshGateProblem(before, 17_926, false)).toBe(
      "The mesh's quality gate warns about 21 of its 17,926 elements, 0.12 % (Skewness above 0.9: 21 elements). " +
        "The mesh was made before ClearFEA counted warned elements body by body, and whether one of its bodies has more than 5 % " +
        "of its elements warned cannot be told until the mesh is generated again. Acknowledge the warnings to run on this mesh, or generate the mesh again.",
    );
    // So is a mesh with a gate and no list of bodies (made between M20.9a and M20.8a), and one whose
    // body's count is not a number.
    const { bodies: _, ...unlisted } = quality("warn");
    expect(meshWarningsHeld(unlisted, 45_000_000)).toEqual({ mesh: false, bodies: [], bodiesUnknown: true });
    const damaged = { ...assembly([[1_000, 0], [1_000, 0]]) };
    damaged.bodies = damaged.bodies?.map((b) => (b.tag === 2 ? { ...b, warnedElements: Number.NaN } : b));
    expect(meshWarningsHeld(damaged, 2_000)?.bodiesUnknown).toBe(true);
    // A mesh of one body made before the counts is its body: the share of the mesh decides.
    const one = { ...quality("warn"), bodies: [{ tag: 1, element: "C3D10" as const, elements: 600_000 }] };
    expect(warnedBodies(one)).toEqual([{ tag: 1, warned: 1200, elements: 600_000 }]);
    expect(meshWarningsHeld(one, 600_000)).toBeNull();
    expect(meshWarningsHeld(one, 45_000)).toEqual({ mesh: true, bodies: [], bodiesUnknown: false });
  });

  it("lists the rows of one level that counted something", () => {
    expect(gateRows(quality("fail"), "fail").map((r) => r.id)).toEqual(["jacobian_fail", "free_nodes"]);
    expect(gateRows(quality("warn"), "warn").map((r) => r.id)).toEqual(["skewness_warn"]);
    expect(gateRows(null, "warn")).toEqual([]);
  });
});

describe("first-order elements (SPEC 4.1, 5, 10.5 row 10; M20.13a)", () => {
  const linear = (analysis: SimulationSpec["analysis"]): SimulationSpec => {
    const s = spec();
    return { ...s, analysis, mesh: { ...s.mesh, order: 1 } };
  };

  it("blocks them for every structural analysis", () => {
    for (const analysis of ["linear_static", "modal", "thermal_stress"] as const) {
      expect(firstOrderProblem(linear(analysis))).toMatch(/^Linear \(first-order\) elements are too stiff/);
      expect(preRunProblems(linear(analysis), topology)).toContainEqual({ item: "mesh", message: firstOrderProblem(linear(analysis)) });
    }
    expect(preRunProblems(linear("linear_static"), topology)).toEqual([
      {
        item: "mesh",
        message:
          "Linear (first-order) elements are too stiff for a structural analysis: CalculiX's own manual says four-node tetrahedra are too stiff and to use ten-node ones instead. Set the element order to Second order under Mesh and generate the mesh again. Linear elements are allowed for a steady-state thermal analysis only.",
      },
    ]);
  });

  it("allows them for a steady-state thermal analysis, and quadratic ones for everything", () => {
    expect(firstOrderProblem(linear("steady_thermal"))).toBeNull();
    for (const analysis of ["linear_static", "modal", "thermal_stress", "steady_thermal"] as const) {
      expect(firstOrderProblem({ ...linear(analysis), mesh: { ...spec().mesh, order: 2 } })).toBeNull();
    }
  });
});

describe("lengths as quantities", () => {
  it("writes metres in millimetres to twelve digits, by the units table", () => {
    expect(lengthQuantity(1e-4)).toEqual({ value: 0.1, unit: "mm" });
    expect(lengthQuantity(0.0008)).toEqual({ value: 0.8, unit: "mm" });
    expect(lengthQuantity(0.0254, "in")).toEqual({ value: 1, unit: "in" });
  });
});
