// SPDX-License-Identifier: AGPL-3.0-or-later
// The engine's mesh job estimated, and a mesh refused at its estimate (M23.3b, ADR-381; SPEC 10.4,
// ADR-321 reading 9): the laws of estimator.json's meshJob, a hexahedron counted as its measured
// tetrahedra, and the refusal only where even the range's low end needs more than the slot has.
import { describe, expect, it } from "vitest";
import { estimatorTable, type MeshSizeEstimate } from "../src/estimator";
import type { Topology } from "../src/generated/geometry";
import { estimateMeshJob, meshBeforeGenerate, meshJobBands, meshJobProblem, sizedFaces } from "../src/meshEstimate";

const GIB = 2 ** 30;
const { meshJob } = estimatorTable;

/** Gibibytes as the words give them: one decimal, none when it is whole. */
function gb(bytes: number): string {
  const tenths = Math.round((bytes / GIB) * 10) / 10;
  return Number.isInteger(tenths) ? String(tenths) : tenths.toFixed(1);
}

const law = (term: { constant: number; coefficient: number; exponent: number }, n: number) =>
  term.constant + term.coefficient * n ** term.exponent;

/** A range of tetrahedra only. */
function range(low: number, high: number): MeshSizeEstimate {
  return {
    elements: { low, high },
    nodes: { low: Math.round(1.4 * low), high: Math.round(1.4 * high) },
    hexahedra: { elements: { low: 0, high: 0 }, nodes: { low: 0, high: 0 } },
    middle: { elements: low, nodes: 1.4 * low, hexahedra: { elements: 0, nodes: 0 } },
    extrapolated: false,
  };
}

/** The elements of `order` whose estimated peak is `bytes`: the memory law's inverse. */
function elementsAt(bytes: number, order: 1 | 2): number {
  const term = meshJob.peakMemoryBytes[order === 1 ? "order1" : "order2"];
  return Math.floor(((bytes - term.constant) / term.coefficient) ** (1 / term.exponent));
}

describe("the mesh job's estimate", () => {
  it("is each order's law at the elements, its time in whole seconds", () => {
    for (const order of [1, 2] as const) {
      const key = order === 1 ? "order1" : "order2";
      const found = estimateMeshJob(100_000, order);
      expect(found.memoryBytes).toBe(Math.ceil(law(meshJob.peakMemoryBytes[key], 100_000)));
      expect(found.seconds).toBe(Math.ceil(law(meshJob.jobSeconds[key], 100_000)));
      expect(found.extrapolated).toBe(false);
    }
    // Past the largest mesh measured the figures are said to be less certain; below the smallest
    // they are the floor the laws start from, and nothing is said.
    expect(estimateMeshJob(meshJob.fittedElements.order2[1] + 1, 2).extrapolated).toBe(true);
    expect(estimateMeshJob(1_000, 2).extrapolated).toBe(false);
    // A hexahedron is counted as the tetrahedra it was measured to need before it is held to the range.
    const hexahedra = Math.ceil(meshJob.fittedElements.order2[1] / meshJob.hexahedralElements) + 1;
    expect(estimateMeshJob(hexahedra, 2, hexahedra).extrapolated).toBe(true);
  });

  it("holds its slot for some seconds however small the mesh", () => {
    expect(estimateMeshJob(1, 2).seconds).toBeGreaterThanOrEqual(7);
    expect(estimateMeshJob(1, 2).memoryBytes).toBeGreaterThan(300 * 2 ** 20);
  });

  it("counts a 20-node hexahedron as the tetrahedra it was measured to need", () => {
    expect(meshJob.hexahedralElements).toBeGreaterThanOrEqual(1);
    const mixed = estimateMeshJob(60_000, 2, 20_000);
    const counted = 40_000 + meshJob.hexahedralElements * 20_000;
    expect(mixed.memoryBytes).toBe(Math.ceil(law(meshJob.peakMemoryBytes.order2, counted)));
    expect(mixed.memoryBytes).toBeGreaterThan(estimateMeshJob(60_000, 2).memoryBytes);
  });

  it("gives a band from the two ends of a range", () => {
    const bands = meshJobBands(range(20_000, 150_000), 2);
    expect(bands.seconds).toEqual({ low: estimateMeshJob(20_000, 2).seconds, high: estimateMeshJob(150_000, 2).seconds });
    expect(bands.memoryBytes.low).toBeLessThan(bands.memoryBytes.high);
    expect(bands.extrapolated).toBe(false);
    // A small low end is the floor, not past the laws; a high end past the largest mesh measured is.
    expect(meshJobBands(range(1_000, 150_000), 2).extrapolated).toBe(false);
    expect(meshJobBands(range(500_000, meshJob.fittedElements.order2[1] + 1), 2).extrapolated).toBe(true);
  });
});

describe("a mesh refused at its estimate (ADR-321 reading 9)", () => {
  it("is refused only when the range's low end needs more than the Light slot's memory", () => {
    const slot = 2 * GIB;
    const fits = elementsAt(slot, 2);
    // The high end far over the slot refuses nothing: the mesh is made, and its counts decide.
    expect(meshJobProblem({ size: range(fits, 10 * fits), order: 2 }, slot)).toBeNull();
    const over = meshJobProblem({ size: range(fits + 2000, 10 * fits), order: 2 }, slot);
    expect(over).not.toBeNull();
    // The same low end on a larger slot is taken.
    expect(meshJobProblem({ size: range(fits + 2000, 10 * fits), order: 2 }, 4 * GIB)).toBeNull();
  });

  it("says the count, the memory against the limit, how far over and what to do", () => {
    const low = 2 * elementsAt(2 * GIB, 2);
    const needed = estimateMeshJob(low, 2).memoryBytes;
    const words = meshJobProblem({ size: range(low, 3 * low), order: 2 }, 2 * GIB);
    expect(words).toBe(
      `The mesh would have at least about ${low.toLocaleString("en-US")} second-order elements, and making it needs about ` +
        `${gb(needed)} GB of memory, ${(Math.ceil((needed / (2 * GIB)) * 10) / 10).toFixed(1)} times ` +
        "the 2 GB the machine that makes meshes has, so it is not started. Make the mesh coarser: a larger Global size or a " +
        "lower fineness, and fewer or larger local sizes and regions.",
    );
    expect(words).not.toMatch(/\b(PASS|FAIL|compliant)\b/i);
  });

  it("counts the hexahedra at the low end", () => {
    const slot = 2 * GIB;
    const tetrahedra = elementsAt(slot, 2);
    const hexahedra = Math.ceil(tetrahedra / meshJob.hexahedralElements) + 1000;
    const swept: MeshSizeEstimate = {
      ...range(hexahedra, 2 * hexahedra),
      hexahedra: { elements: { low: hexahedra, high: 2 * hexahedra }, nodes: { low: 4 * hexahedra, high: 8 * hexahedra } },
    };
    expect(meshJobProblem({ size: swept, order: 2 }, slot)).toContain(`${hexahedra.toLocaleString("en-US")} second-order elements`);
  });
});

describe("the faces the size is estimated from", () => {
  /** A block with one curved face, its import's facts beside the area. */
  function block(curved: Partial<Topology["faces"][number]>): Topology {
    const face = (tag: number, area: number, own = {}) => ({ tag, area, bodies: [1], ...own });
    return {
      size: 0.17,
      gapReach: 0.017,
      bodies: [{ tag: 1, volume: 1e-3 }],
      faces: [face(1, 0.05), face(2, 0.01, curved)],
      edges: [],
    } as unknown as Topology;
  }
  const mesh = { size: null, order: 2, sizing: { preset: "mechanical", fineness: 5 } } as const;
  const elements = (topology: Topology) => meshBeforeGenerate(mesh, topology)?.size.middle.elements ?? 0;

  it("take a face's bends where it has no radius of its own (M24.39, ADR-412)", () => {
    expect(sizedFaces(block({ bendRadius: 0.002 })).map((f) => f.radius)).toEqual([null, 0.002]);
    expect(sizedFaces(block({ radius: 0.004 })).map((f) => f.radius)).toEqual([null, 0.004]);
    // A cone that bends as sharply as a cylinder holds as many elements, and more than a flat face.
    expect(elements(block({ bendRadius: 0.002 }))).toBe(elements(block({ radius: 0.002 })));
    expect(elements(block({ bendRadius: 0.002 }))).toBeGreaterThan(1.5 * elements(block({})));
  });
});

describe("a swept body's range", () => {
  it("is no wider than nine times from end to end, and holds a plain cube's mesh (M24.39, ADR-412)", () => {
    const { elements, nodes } = estimatorTable.meshSize.order2;
    for (const { hexahedraRange } of [elements, nodes]) expect(hexahedraRange[1] / hexahedraRange[0]).toBeLessThan(9);
    // A 50 mm cube at a new simulation's own settings, which came out at 6,859 hexahedra.
    const faces = [1, 2, 3, 4, 5, 6].map((tag) => ({ tag, area: 0.0025, bodies: [1] }));
    const cube = {
      size: 0.05 * Math.sqrt(3),
      gapReach: 0.005 * Math.sqrt(3),
      bodies: [{ tag: 1, volume: 0.05 ** 3, faces: [1, 2, 3, 4, 5, 6], sweep: { class: "one_to_one" } }],
      faces,
    } as unknown as Topology;
    const before = meshBeforeGenerate({ size: null, order: 2, method: "automatic", sizing: { fineness: 5, preset: "mechanical" } }, cube);
    expect(before?.swept).toBe(1);
    expect(before?.size.elements.low).toBeLessThanOrEqual(6859);
    expect(before?.size.elements.high).toBeGreaterThanOrEqual(6859);
    expect(before?.size.elements.high).toBeLessThan(5 * 6859);
  });
});
