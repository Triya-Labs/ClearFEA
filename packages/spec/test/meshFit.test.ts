// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether a run on a mesh fits the server, before the mesh is made and after, and the coarser mesh
// that does (M24.39, ADR-412): by the estimate's own counts, the same rule a run is judged by.
import { describe, expect, it } from "vitest";
import { estimateMesh, estimatorTable, type MeshCounts, memoryFits, type RunKind, solverLimitProblem } from "../src/estimator";
import type { Topology } from "../src/generated/geometry";
import type { MeshSettings } from "../src/generated/simulation";
import { gapsKnown, meshBeforeGenerate } from "../src/meshEstimate";
import { coarserMesh, countsBefore, runFits } from "../src/meshFit";

const GIB = 2 ** 30;
const STATIC: RunKind = { analysis: "linear_static" };

/**
 * A 200 x 100 x 40 mm block with a slot 1 mm wide, 60 mm long and 30 mm deep in it: 200 of its
 * square centimetres are its own faces, 36 the two sides of the slot.
 */
function slotted(gap: number | null = 0.001): Topology {
  const flat = [0.02, 0.02, 0.008, 0.008, 0.004, 0.004];
  const faces = [
    ...flat.map((area) => ({ area })),
    ...[0.0018, 0.0018].map((area) => (gap === null ? { area } : { area, gap })),
  ].map((face, k) => ({ tag: k + 1, type: "plane", gmshType: "Plane", centroid: [0, 0, 0], bbox: [0, 0, 0, 1, 1, 1], bodies: [1], ...face }));
  return { version: 1, size: 0.2272, gapReach: 0.0227, bodies: [{ tag: 1, volume: 8e-4, faces: faces.map((f) => f.tag) }], faces } as unknown as Topology;
}

const at = (fineness: number, more: Partial<MeshSettings> = {}): MeshSettings => ({
  size: null,
  order: 2,
  local: [],
  sizing: { preset: "mechanical", fineness },
  ...more,
});
const expected = (mesh: MeshSettings, topology: Topology): MeshCounts => {
  const before = meshBeforeGenerate(mesh, topology);
  if (before === null) throw new Error("no estimate");
  return countsBefore(before, topology, "middle");
};

describe("whether a run fits", () => {
  const mesh: MeshCounts = { order: 2, elements: 100_000, nodes: 145_000, largestBody: { elements: 100_000, nodes: 145_000 } };
  const estimate = estimateMesh({ nodes: 145_000, hexahedralNodes: 0, largestBody: { elements: 100_000, nodes: 145_000 } }, 2, "pastix", STATIC);

  it("is the solver's ceiling, the time and the memory", () => {
    const asked = { solver: "pastix" as const, kind: STATIC };
    expect(runFits(mesh, { ...asked, room: {} })).toBe(true);
    expect(runFits(mesh, { ...asked, room: { seconds: Math.ceil(estimate.seconds) } })).toBe(true);
    expect(runFits(mesh, { ...asked, room: { seconds: Math.floor(estimate.seconds) - 1 } })).toBe(false);
    const memoryBytes = (estimate.memoryBytes * estimatorTable.memoryMargin) / estimatorTable.usableMemoryFraction;
    expect(memoryFits(estimate.memoryBytes, Math.ceil(memoryBytes) + 1)).toBe(true);
    expect(runFits(mesh, { ...asked, room: { memoryBytes: Math.ceil(memoryBytes) + 1 } })).toBe(true);
    expect(runFits(mesh, { ...asked, room: { memoryBytes: memoryBytes * 0.99 } })).toBe(false);
    // The ceiling holds whatever the room.
    const huge = { order: 2 as const, elements: 900_000, nodes: 1_250_000 };
    expect(solverLimitProblem("pastix", huge, STATIC)).not.toBeNull();
    expect(runFits(huge, { ...asked, room: {} })).toBe(false);
  });
});

describe("the coarser mesh that fits", () => {
  const topology = slotted();
  const asked = (seconds: number) => ({ solver: "pastix" as const, kind: STATIC, room: { seconds, memoryBytes: 64 * GIB } });
  /** The seconds a run on `counts` is estimated to take. */
  const seconds = (counts: MeshCounts) =>
    estimateMesh({ nodes: counts.nodes, hexahedralNodes: 0, ...(counts.largestBody && { largestBody: counts.largestBody }) }, 2, "pastix", STATIC).seconds;

  it("is the highest fineness under the one asked for whose expected mesh fits, with some room", () => {
    // A server that takes fineness 6's mesh a tenth larger than expected, and no more.
    const six = expected(at(6), topology);
    const more = { nodes: Math.round(six.nodes * 1.1), elements: Math.round(six.elements * 1.1) };
    const limit = seconds({ order: 2, ...more, largestBody: more });
    const found = coarserMesh(at(9), topology, asked(limit * 1.001));
    expect(found?.change).toEqual({ fineness: 6 });
    expect(found?.mesh).toEqual(at(6));
    expect(found?.elements).toBe(six.elements);
    // With no more than its own size to spare, the next one down that has the room.
    const own = seconds(six) * 1.001;
    const withRoom = [5, 4, 3, 2, 1].find((fineness) => {
      const counts = expected(at(fineness), topology);
      const larger = { nodes: Math.round(counts.nodes * 1.1), elements: Math.round(counts.elements * 1.1) };
      return seconds({ order: 2, ...larger, largestBody: larger }) <= own;
    });
    expect(withRoom).toBeDefined();
    expect(coarserMesh(at(9), topology, asked(own))?.change).toEqual({ fineness: withRoom });
    // Never the fineness asked for, or a finer one.
    expect(coarserMesh(at(5), topology, asked(limit * 1.001))?.change).toEqual({ fineness: 4 });
  });

  it("follows how far off the estimate was on the mesh that was made", () => {
    const nine = expected(at(9), topology);
    const six = expected(at(6), topology);
    const more = { nodes: Math.round(six.nodes * 1.1), elements: Math.round(six.elements * 1.1) };
    const limit = seconds({ order: 2, ...more, largestBody: more });
    expect(coarserMesh(at(9), topology, asked(limit * 1.001), nine)?.change).toEqual({ fineness: 6 });
    const larger = coarserMesh(at(9), topology, asked(limit * 1.001), { elements: nine.elements * 2, nodes: nine.nodes * 2 });
    if (larger === null || !("fineness" in larger.change)) throw new Error("nothing offered");
    expect(larger.change.fineness).toBeLessThan(6);
    expect(larger.elements / (2 * expected(at(larger.change.fineness), topology).elements)).toBeCloseTo(1, 4);
    const smaller = coarserMesh(at(9), topology, asked(limit * 1.001), { elements: nine.elements / 2, nodes: nine.nodes / 2 });
    expect(smaller?.change).toEqual({ fineness: 8 });
  });

  it("is a larger global size where one is entered, rounded up in its own unit", () => {
    const mesh = at(5, { size: { value: 2, unit: "mm" } });
    const limit = seconds(expected(at(5, { size: { value: 5, unit: "mm" } }), topology));
    const found = coarserMesh(mesh, topology, asked(limit));
    if (found === null || !("size" in found.change)) throw new Error("no size offered");
    const { size } = found.change;
    expect(size.unit).toBe("mm");
    expect(size.value).toBeGreaterThan(5);
    expect(size.value).toBeLessThan(6);
    expect(size.value).toBe(Number(size.value.toPrecision(2)));
    expect(found.mesh).toEqual({ ...mesh, size });
    expect(runFits(expected(found.mesh, topology), asked(limit))).toBe(true);
  });

  it("is nothing when not even the coarsest fits", () => {
    expect(coarserMesh(at(5), topology, asked(0.001))).toBeNull();
    expect(coarserMesh(at(5, { size: { value: 2, unit: "mm" } }), topology, asked(0.001))).toBeNull();
    expect(coarserMesh(at(1), topology, asked(1000))).toBeNull();
  });
});

describe("the narrow gaps in the estimate before Generate", () => {
  it("make a slotted block's mesh many times larger, as the mesher makes it", () => {
    const wide = expected(at(5), slotted(null));
    const narrow = expected(at(5), slotted());
    expect(narrow.elements).toBeGreaterThan(2 * wide.elements);
    // Not where proximity capture is off, which leaves gaps alone.
    const off = at(5, { sizing: { preset: "mechanical", fineness: 5, proximity: false } });
    expect(expected(off, slotted()).elements).toBe(expected(off, slotted(null)).elements);
  });

  it("are not known of an import from before they were looked for, whose range is its own", () => {
    const before: Partial<Topology> = slotted(null);
    delete before.gapReach;
    expect(gapsKnown(slotted())).toBe(true);
    expect(gapsKnown(before)).toBe(false);
    const made = meshBeforeGenerate(at(5), before as Topology);
    expect(made?.gapsKnown).toBe(false);
    const { range, rangeWithoutGaps } = estimatorTable.meshSize.order2.elements;
    if (made === null) return;
    expect(made.size.elements.high / made.size.middle.elements).toBeCloseTo(rangeWithoutGaps[1], 0);
    expect(rangeWithoutGaps[1]).toBeGreaterThan(range[1]);
  });
});
