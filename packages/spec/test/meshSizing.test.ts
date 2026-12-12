// SPDX-License-Identifier: AGPL-3.0-or-later
// The sizing set of a mesh (M20.4c, ADR-226): what a mesh is made with, how it is hashed and
// compared, and what the setup must still give before a mesh can be made.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  meshMadeWith,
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
      cellsAcross: 3,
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
