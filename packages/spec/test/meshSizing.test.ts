// SPDX-License-Identifier: AGPL-3.0-or-later
// The sizing set of a mesh (M20.4c, ADR-226): what a mesh is made with, how it is hashed and
// compared, and what the setup must still give before a mesh can be made.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  meshMadeWith,
  meshMethodSet,
  meshRepairSet,
  meshSettingsText,
  meshSizeText,
  meshSizingSet,
  preRunProblems,
  sameMeshSettings,
  type SimulationSpec,
  simulationSpecProblems,
  sizingParams,
  validateSimulationSpec,
} from "../src";

const topology = {
  bodies: [{ tag: 1 }],
  faces: [{ tag: 1 }, { tag: 2 }, { tag: 3 }],
  edges: [{ tag: 1 }, { tag: 2 }],
};

function spec(): SimulationSpec {
  const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

const mm = (value: number) => ({ value, unit: "mm" });

describe("the sizing set (M20.4c)", () => {
  it("leaves the text of a mesh made without it as it was before, so old meshes are reused", () => {
    const text = meshSettingsText({
      geometryId: "g1",
      scaling: 0.001,
      size: mm(4),
      order: 2,
      local: [{ scope: "faces", tags: [3, 1], size: mm(1) }],
    });
    expect(text).toBe(
      '{"version":3,"geometryId":"g1","scaling":0.001,"size":{"value":4,"unit":"mm"},"order":2,' +
        '"local":[{"scope":"faces","tags":[1,3],"size":{"value":1,"unit":"mm"}}]}',
    );
  });

  it("is another mesh for every setting of the set", () => {
    const base = {
      geometryId: "g1",
      scaling: 0.001,
      size: null,
      order: 2 as const,
      local: [],
      sizing: sizingParams({ preset: "mechanical", fineness: 5 }),
    };
    const text = meshSettingsText(base);
    const others = [
      { ...base, sizing: sizingParams({ preset: "mechanical", fineness: 6 }) },
      { ...base, sizing: sizingParams({ preset: "nonlinear", fineness: 5 }) },
      { ...base, sizing: sizingParams({ preset: "custom", fineness: 5, growth: 1.3 }) },
      { ...base, sizing: sizingParams({ preset: "mechanical", fineness: 5, proximity: false }) },
      { ...base, sizing: sizingParams({ preset: "mechanical", fineness: 5, algorithm: "frontal" }) },
      { ...base, size: mm(5) },
      { ...base, divisions: [{ tags: [1], count: 4 }] },
      { ...base, regions: [{ shape: "sphere" as const, centre: { x: mm(0), y: mm(0), z: mm(0) }, radius: mm(5), size: mm(1) }] },
      { ...base, gaps: [{ faces: [1, 2] as [number, number], cellsAcross: 3 }] },
      { ...base, local: [{ scope: "faces" as const, tags: [1], size: mm(1), behaviour: "hard" as const }] },
      { ...base, local: [{ scope: "vertices" as const, tags: [], points: [{ x: mm(0), y: mm(0), z: mm(0) }], size: mm(1) }] },
    ];
    for (const other of others) expect(meshSettingsText(other)).not.toBe(text);
  });

  it("fills the defaults and keeps a preset's own settings out of it", () => {
    expect(sizingParams({ preset: "mechanical", fineness: 3, growth: 1.3, minSize: mm(1) })).toEqual({
      preset: "mechanical",
      fineness: 3,
      curvature: true,
      proximity: true,
      cellsAcross: 1,
      algorithm: "automatic",
    });
    expect(sizingParams({ preset: "custom", fineness: 3, growth: 1.3, minSize: mm(1), curvatureAngle: 12 })).toMatchObject({
      minSize: mm(1),
      growth: 1.3,
      curvatureAngle: 12,
    });
  });

  it("takes only complete items, gaps in order of their faces", () => {
    const s = spec();
    s.mesh = {
      size: null,
      sizing: { preset: "mechanical", fineness: 5 },
      divisions: [
        { id: "d1", name: "Long edges", tags: [2, 1], count: 8 },
        { id: "d2", name: "Unfinished", tags: [], count: 8 },
      ],
      regions: [
        { id: "r1", name: "Ball", shape: "sphere", centre: { x: mm(1), y: mm(2), z: mm(3) }, radius: mm(5), size: mm(1) },
        { id: "r2", name: "Box", shape: "box", centre: { x: mm(1), y: mm(2), z: mm(3) }, size: mm(1) },
      ],
      gaps: [{ id: "g1", name: "Slot", faces: [3, 1], cellsAcross: 4 }],
    };
    const set = meshSizingSet(s.mesh);
    expect(set.divisions).toEqual([{ tags: [1, 2], count: 8 }]);
    expect(set.regions?.map((r) => r.shape)).toEqual(["sphere"]);
    expect(set.gaps).toEqual([{ faces: [1, 3], cellsAcross: 4 }]);
    const made = meshMadeWith(s);
    expect(sameMeshSettings(s, made)).toBe(true);
    expect(sameMeshSettings(s, { ...made, gaps: undefined })).toBe(false);
    expect(sameMeshSettings(s, { ...made, sizing: undefined })).toBe(false);
    expect(meshSizeText(made)).toBe("fineness 5 of 10");
    expect(meshSizeText({ size: mm(5) })).toBe("5 mm");
  });

  it("needs no global size with fineness, and names each unfinished item before a run", () => {
    const s = spec();
    s.mesh = { size: null, sizing: { preset: "mechanical", fineness: 5 } };
    expect(preRunProblems(s, topology)).toEqual([]);
    s.mesh = {
      size: mm(5),
      divisions: [{ id: "d1", name: "Long edges", tags: [], count: null }],
      regions: [{ id: "r1", name: "Box", shape: "box", centre: { x: mm(1), y: null, z: mm(3) }, size: null }],
      gaps: [{ id: "g1", name: "Slot", faces: [1], cellsAcross: 3 }],
    };
    expect(preRunProblems(s, topology).map((p) => p.message)).toEqual([
      'Edge divisions "Long edges" has no edges. Select the edges and add them to it, or delete it.',
      'Edge divisions "Long edges" has no number of elements. Enter it.',
      'Region "Box" has no centre. Enter all three coordinates.',
      'Region "Box" has no size along each axis. Enter its length in x, y and z.',
      'Region "Box" has no element size. Enter it.',
      'Gap refinement "Slot" needs the two faces across the gap. Select them and add them to it.',
    ]);
  });

  it("refuses a fineness out of 1 to 10 and a preset's setting set by hand", () => {
    const s = spec();
    const raw = JSON.parse(JSON.stringify(s));
    raw.mesh = { size: null, sizing: { preset: "mechanical", fineness: 11 } };
    expect(validateSimulationSpec(raw).ok).toBe(false);
    s.mesh = { size: null, sizing: { preset: "nonlinear", fineness: 5, growth: 1.3 } };
    expect(simulationSpecProblems(s, topology).map((p) => p.message).join(" ")).toContain(
      "The nonlinear preset of",
    );
    s.mesh = { size: mm(5), sizing: { preset: "custom", fineness: 5, minSize: mm(6) } };
    expect(simulationSpecProblems(s, topology).length).toBeGreaterThan(0);
    s.mesh = { size: mm(5), gaps: [{ id: "g1", name: "Slot", faces: [2, 2], cellsAcross: 3 }] };
    expect(simulationSpecProblems(s, topology).length).toBeGreaterThan(0);
    s.mesh = { size: mm(5), sizing: { preset: "custom", fineness: 5, minSize: mm(1), growth: 1.3 } };
    expect(simulationSpecProblems(s, topology)).toEqual([]);
  });
});

describe("the method set (M20.8a)", () => {
  const twoBodies = {
    bodies: [{ tag: 1 }, { tag: 2 }],
    faces: [
      { tag: 1, bodies: [1] },
      { tag: 2, bodies: [1] },
      { tag: 3, bodies: [2] },
    ],
    edges: [],
  };

  it("adds nothing for a mesh of tetrahedra, so it is asked for and hashed as before", () => {
    const s = spec();
    s.mesh = { size: mm(5) };
    const before = meshSettingsText({ geometryId: "g1", scaling: 0.001, ...meshMadeWith(s) });
    for (const mesh of [
      { size: mm(5), method: "tetrahedra" as const },
      { size: mm(5), bodyMethods: [{ id: "m1", name: "Kept", tags: [2], method: "tetrahedra" as const }] },
      { size: mm(5), throughThickness: 3 },
      { size: mm(5), integration: "full" as const },
      { size: mm(5), blocks: false },
    ]) {
      s.mesh = mesh;
      expect(meshMethodSet(s.mesh)).toEqual({});
      expect(meshSettingsText({ geometryId: "g1", scaling: 0.001, ...meshMadeWith(s) })).toBe(before);
    }
  });

  it("writes the method, each complete body method and the elements through the thickness", () => {
    expect(meshMethodSet({ size: mm(5), method: "automatic" })).toEqual({ method: "automatic", throughThickness: 2 });
    // Blocks (M20.8c) is written only when off, so a mesh with it on is asked for as before.
    expect(meshMethodSet({ size: mm(5), method: "automatic", blocks: true })).toEqual({ method: "automatic", throughThickness: 2 });
    expect(meshMethodSet({ size: mm(5), method: "automatic", blocks: false })).toEqual({
      method: "automatic",
      throughThickness: 2,
      blocks: false,
    });
    expect(
      meshMethodSet({
        size: mm(5),
        throughThickness: 3,
        bodyMethods: [
          { id: "m1", name: "Shaft", tags: [2, 1], method: "swept", source: null, target: null },
          { id: "m2", name: "Unfinished", tags: [], method: "swept" },
          { id: "m3", name: "Lug", tags: [3], method: "swept", source: 7 },
        ],
      }),
    ).toEqual({
      bodyMethods: [
        { tags: [1, 2], method: "swept" },
        { tags: [3], method: "swept", source: 7 },
      ],
      throughThickness: 3,
    });
  });

  it("is another mesh for each change of the method set, and the same mesh for the integration scheme", () => {
    const s = spec();
    s.mesh = { size: mm(5), method: "automatic" };
    const made = meshMadeWith(s);
    expect(sameMeshSettings(s, made)).toBe(true);
    for (const mesh of [
      { size: mm(5) },
      { size: mm(5), method: "automatic" as const, throughThickness: 3 },
      { size: mm(5), method: "automatic" as const, bodyMethods: [{ id: "m1", name: "Kept", tags: [1], method: "tetrahedra" as const }] },
      { size: mm(5), method: "automatic" as const, blocks: false },
    ]) {
      expect(sameMeshSettings({ mesh }, made)).toBe(false);
    }
    expect(sameMeshSettings({ mesh: { size: mm(5), method: "automatic", integration: "full" } }, made)).toBe(true);
    expect(sameMeshSettings({ mesh: { size: mm(5), method: "automatic", blocks: true } }, made)).toBe(true);
    const text = (mesh: SimulationSpec["mesh"]) => meshSettingsText({ geometryId: "g1", scaling: 0.001, ...meshMadeWith({ mesh }) });
    expect(text({ size: mm(5), method: "automatic", blocks: false })).not.toBe(text({ size: mm(5), method: "automatic" }));
  });

  it("names a body method without bodies before a run", () => {
    const s = spec();
    s.mesh = { size: mm(5), bodyMethods: [{ id: "m1", name: "Shaft", tags: [], method: "swept" }] };
    expect(preRunProblems(s, topology).map((p) => p.message)).toEqual([
      'Mesh method "Shaft" has no bodies. Select the bodies and add them to it, or delete it.',
    ]);
  });

  it("refuses a source or target that is not an end of one swept body", () => {
    const s = spec();
    s.bodies = [...s.bodies, ...s.bodies.map((b) => ({ ...b, tag: 2 }))];
    const problems = (bodyMethods: NonNullable<SimulationSpec["mesh"]["bodyMethods"]>) => {
      s.mesh = { size: mm(5), bodyMethods };
      return simulationSpecProblems(s, twoBodies).map((p) => p.message);
    };
    expect(problems([{ id: "m1", name: "Shaft", tags: [1], method: "swept", source: 1, target: 2 }])).toEqual([]);
    expect(problems([{ id: "m1", name: "Shaft", tags: [1], method: "tetrahedra", source: 1 }])[0]).toContain(
      "gives tetrahedra, which have no source or target face",
    );
    expect(problems([{ id: "m1", name: "Shaft", tags: [1, 2], method: "swept", source: 1 }])[0]).toContain(
      "for 2 bodies",
    );
    expect(problems([{ id: "m1", name: "Shaft", tags: [1], method: "swept", source: 2, target: 2 }])[0]).toContain(
      "as both source and target",
    );
    expect(problems([{ id: "m1", name: "Shaft", tags: [1], method: "swept", source: 3 }])).toEqual([
      'Mesh method "Shaft" picks face 3 as its source, which is not a face of body 1. Pick an end face of the body.',
    ]);
    expect(problems([{ id: "m1", name: "Shaft", tags: [1], method: "swept", target: 9 }])).toEqual([
      'Mesh method "Shaft" picks face 9 as its target, which the geometry does not have.',
    ]);
    expect(problems([{ id: "m1", name: "Shaft", tags: [4], method: "swept" }])).toEqual([
      'Mesh method "Shaft" uses body 4, which the geometry does not have.',
    ]);
    expect(problems([{ id: "m1", name: "Shaft", tags: [1, 1], method: "swept" }])[0]).toContain("more than once");
  });

  it("holds the elements through the thickness to 1 to 20", () => {
    const raw = JSON.parse(JSON.stringify(spec()));
    raw.mesh = { size: mm(5), method: "automatic", throughThickness: 0 };
    expect(validateSimulationSpec(raw).ok).toBe(false);
    raw.mesh.throughThickness = 21;
    expect(validateSimulationSpec(raw).ok).toBe(false);
    raw.mesh.throughThickness = 4;
    expect(validateSimulationSpec(raw).ok).toBe(true);
  });
});

describe("automatic repair (M20.9b, ADR-236)", () => {
  const where = { geometryId: "g1", scaling: 0.001 };

  it("is asked for when the setting is Automatic, with the target only where it was entered", () => {
    // A setup without the setting is meshed as before M20.9b (ADR-236 item 1).
    expect(meshRepairSet({ size: mm(5) })).toEqual({});
    expect(meshRepairSet({ size: mm(5), repair: { mode: "automatic" } })).toEqual({ repair: { mode: "automatic" } });
    expect(meshRepairSet({ size: mm(5), repair: { mode: "automatic", targetSicn: 0.05, targetEdgeRatio: 20 } })).toEqual({
      repair: { mode: "automatic", targetSicn: 0.05, targetEdgeRatio: 20 },
    });
    expect(meshRepairSet({ size: mm(5), repair: { mode: "off", targetSicn: 0.05 } })).toEqual({});
  });

  it("with repair off, a mesh is asked for and hashed exactly as before M20.9b", () => {
    const s = spec();
    // The text a mesh of these settings had before M20.9b: no repair key at all.
    const before = meshSettingsText({ ...where, size: mm(5), order: 2, local: [] });
    for (const mesh of [{ size: mm(5), repair: { mode: "off" as const } }, { size: mm(5) }]) {
      s.mesh = mesh;
      const made = meshMadeWith(s);
      expect(made.repair).toBeUndefined();
      expect(meshSettingsText({ ...where, ...made })).toBe(before);
      expect(sameMeshSettings(s, { size: mm(5), order: 2, local: [] })).toBe(true);
    }
  });

  it("makes a mesh made without repair out of date, and a different target another mesh", () => {
    const s = spec();
    s.mesh = { size: mm(5), repair: { mode: "automatic" } };
    const automatic = meshSettingsText({ ...where, ...meshMadeWith(s) });
    expect(automatic).not.toBe(meshSettingsText({ ...where, size: mm(5), order: 2, local: [] }));
    expect(sameMeshSettings(s, { size: mm(5), order: 2, local: [] })).toBe(false);
    expect(sameMeshSettings(s, { size: mm(5), order: 2, local: [], repair: { mode: "automatic" } })).toBe(true);
    s.mesh = { size: mm(5), repair: { mode: "automatic", targetSicn: 0.05 } };
    expect(meshSettingsText({ ...where, ...meshMadeWith(s) })).not.toBe(automatic);
  });

  it("holds the target to the contract's limits: never looser than SICN 0.01, edge ratio at most 30", () => {
    const raw = JSON.parse(JSON.stringify(fixture));
    raw.mesh.repair = { mode: "automatic", targetSicn: 0.005 };
    expect(validateSimulationSpec(raw).ok).toBe(false);
    raw.mesh.repair = { mode: "automatic", targetEdgeRatio: 40 };
    expect(validateSimulationSpec(raw).ok).toBe(false);
    raw.mesh.repair = { mode: "automatic", targetSicn: 0.02, targetEdgeRatio: 30 };
    expect(validateSimulationSpec(raw).ok).toBe(true);
    raw.mesh.repair = { mode: "never" };
    expect(validateSimulationSpec(raw).ok).toBe(false);
  });
});
