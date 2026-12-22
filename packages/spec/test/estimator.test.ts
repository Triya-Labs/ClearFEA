// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimator's coefficients file and the laws it holds (ADR-049); fit.py writes the file and
// worker/tests/test_estimator.py checks that it is the fit of the benchmark.
import { describe, expect, it } from "vitest";
import type { EstimatorTable } from "../src/generated/estimator";
import {
  actualRatio,
  checkEstimatorTable,
  dofsPerNode,
  elementLimitProblem,
  estimateMeshSize,
  estimateMesh,
  estimatorTable,
  fallbackSolver,
  hexahedralNodeWeight,
  hexahedralNodeWeightText,
  laneElements,
  limitElements,
  type MeshCounts,
  maxElements,
  meshCounts,
  type MeshNodes,
  meshNodes,
  memoryFits,
  memoryShare,
  MAX_MODES,
  powerLaw,
  type RunKind,
  roughCount,
  roughCountDown,
  runSolverProblem,
  runSolvers,
  SOLVERS,
  STATIC_RUN,
  sizeLaw,
  sizeTerms,
  solveBands,
  specRunKind,
} from "../src/estimator";

/** A mesh of tetrahedra only, as the limits count it. */
const tets = (order: 1 | 2, elements: number): MeshCounts => ({ order, elements, nodes: elements * 2 });

describe("the estimator table", () => {
  it("is refused when its fitted range is the wrong way round", () => {
    const models = estimatorTable.analyses.linear_static;
    const linear = { ...models, spooles: { ...models.spooles, fittedNodes: [9, 1] } };
    expect(() => checkEstimatorTable({ ...estimatorTable, analyses: { ...estimatorTable.analyses, linear_static: linear } })).toThrow(
      /spooles's fittedNodes/,
    );
  });

  it("is refused when it does not match its schema", () => {
    expect(() => checkEstimatorTable({ ...estimatorTable, memoryMargin: 0.5 })).toThrow(/does not match its schema/);
  });
});

describe("the estimate of a mesh", () => {
  it("evaluates constant + coefficient × nodes ^ exponent, rounded up", () => {
    expect(powerLaw({ constant: 1, coefficient: 2, exponent: 2, largestRatio: 1 }, 3)).toBe(19);
    const model = estimatorTable.analyses.linear_static.pastix;
    const estimate = estimateMesh(100_000, 2);
    expect(estimate.memoryBytes).toBe(Math.ceil(powerLaw(model.peakMemoryBytes, 100_000)));
    expect(estimate.seconds).toBe(Math.ceil(powerLaw(model.jobSecondsByOrder.order2, 100_000)));
    expect(estimate.extrapolated).toBe(false);
    expect(estimateMesh(model.fittedNodes[1] + 1, 2).extrapolated).toBe(true);
  });

  it("times a static run with its element order's law and sizes memory for both (M8.9)", () => {
    const model = estimatorTable.analyses.linear_static.iterative_scaling;
    const first = estimateMesh(37_725, 1, "iterative_scaling");
    const second = estimateMesh(37_725, 2, "iterative_scaling");
    expect(first.seconds).toBe(Math.ceil(powerLaw(model.jobSecondsByOrder.order1, 37_725)));
    expect(second.seconds).toBe(Math.ceil(powerLaw(model.jobSecondsByOrder.order2, 37_725)));
    // Per node a ten-node mesh takes longer to solve iteratively than a four-node one.
    expect(second.seconds).toBeGreaterThan(first.seconds);
    expect(first.memoryBytes).toBe(second.memoryBytes);
  });

  it("grows with the mesh", () => {
    const small = estimateMesh(10_000, 2);
    const large = estimateMesh(200_000, 2);
    expect(large.memoryBytes).toBeGreaterThan(small.memoryBytes);
    expect(large.seconds).toBeGreaterThan(small.seconds);
  });

  it("refuses a node count that is not a whole number, 0 or more", () => {
    for (const bad of [-1, 1.5, Number.NaN]) expect(() => estimateMesh(bad, 2)).toThrow(RangeError);
  });

  it("fits a machine only with the margin, in the usable share of its memory", () => {
    const usable = 1000 * estimatorTable.usableMemoryFraction;
    expect(memoryFits(usable / estimatorTable.memoryMargin, 1000)).toBe(true);
    expect(memoryFits(usable / estimatorTable.memoryMargin + 1, 1000)).toBe(false);
  });
});

describe("the solvers", () => {
  it("estimate with their own laws", () => {
    for (const solver of SOLVERS) {
      const model = estimatorTable.analyses.linear_static[solver];
      expect(estimateMesh(50_000, 2, solver).memoryBytes).toBe(Math.ceil(powerLaw(model.peakMemoryBytes, 50_000)));
    }
  });

  it("each take a limited number of elements per order in the 17 GiB solve lane", () => {
    expect(estimatorTable.limitMemoryBytes).toBe(17 * 2 ** 30);
    for (const solver of SOLVERS) {
      // Per node both orders cost about the same, and a 4-node mesh has far fewer nodes; no
      // limit is above the largest mesh measured (461,993 elements for most solvers).
      expect(maxElements(solver, 1)).toBeGreaterThanOrEqual(maxElements(solver, 2));
    }
    expect(maxElements("pastix", 1)).toBeGreaterThan(maxElements("pastix", 2));
    // PaStiX needs more memory than SPOOLES, and the iterative solvers far less (ADR-063).
    expect(maxElements("pastix", 2)).toBeLessThan(maxElements("spooles", 2));
    expect(maxElements("spooles", 2)).toBeLessThan(maxElements("iterative_cholesky", 2));
  });
});

describe("the element limit", () => {
  it("lets a mesh at the limit run", () => {
    expect(elementLimitProblem("pastix", tets(2, maxElements("pastix", 2)))).toBeNull();
  });

  it("refuses one element more, saying what to do", () => {
    const limit = maxElements("pastix", 2);
    const problem = elementLimitProblem("pastix", tets(2, limit + 1));
    expect(problem).toContain(`more than the ${limit.toLocaleString("en-US")} PaStiX can solve on a 17 GB machine`);
    // A structural run may not use 4-node elements (M20.13a), so only a thermal one is told to.
    expect(problem).not.toContain("4-node");
    expect(problem).toContain(`SPOOLES (up to ${maxElements("spooles", 2).toLocaleString("en-US")})`);
    const thermal = { ...STATIC_RUN, analysis: "steady_thermal" as const };
    const thermalLimit = maxElements("pastix", 2, thermal);
    expect(elementLimitProblem("pastix", tets(2, thermalLimit + 1), thermal)).toContain("use 4-node elements");
  });

  it("offers no solver when none takes the mesh", () => {
    const problem = elementLimitProblem("pastix", tets(1, 10_000_000));
    expect(problem).not.toContain("choose a solver");
  });
});

describe("a mesh with 20-node hexahedra (M20.50, ADR-292)", () => {
  const model = estimatorTable.analyses.linear_static.pastix;
  const perElement = model.maxNodes.order2 / model.maxElements.order2;
  const weight = hexahedralNodeWeight("pastix");
  /** A mesh of `nodes` nodes, all in bodies of `elements` hexahedra, with `tetrahedra` 10-node elements beside them. */
  const hexes = (elements: number, nodes: number, tetrahedra = 0): MeshCounts => ({
    order: 2,
    elements: elements + tetrahedra,
    nodes: nodes + 2 * tetrahedra,
    hexahedra: { elements, nodes },
  });

  it("has a measured weight above one and a node count for every limit", () => {
    for (const solver of SOLVERS) {
      const found = estimatorTable.analyses.linear_static[solver];
      expect(found.hexahedralNodes.memory).toBeGreaterThanOrEqual(1);
      expect(found.maxNodes.order2).toBeGreaterThan(found.maxElements.order2);
      expect(found.maxNodes.order1).toBeLessThan(found.maxElements.order1);
    }
  });

  it("counts a mesh of tetrahedra by its elements, exactly as before", () => {
    expect(limitElements("pastix", tets(2, 1234))).toBe(1234);
    expect(limitElements("pastix", { ...tets(2, 1234), hexahedra: null })).toBe(1234);
    expect(limitElements("pastix", { ...tets(2, 1234), hexahedra: { elements: 0, nodes: 0 } })).toBe(1234);
  });

  it("counts a hexahedral node as the tetrahedral nodes it needs, over the limit's nodes per element", () => {
    expect(limitElements("pastix", hexes(57_600, 241_993))).toBe(Math.ceil((weight * 241_993) / perElement));
    // Mixed: the tetrahedra as they are, the hexahedra by their nodes.
    expect(limitElements("pastix", hexes(7_000, 30_000, 20_000))).toBe(Math.ceil(20_000 + (weight * 30_000) / perElement));
  });

  it("refuses the hexahedral meshes that crashed PaStiX or ran out of memory within the element limit", () => {
    // Measured on main before M20.50 (hexsteps.json): the 40 mm shaft at 2 mm and the block
    // 100 x 100 x 50 mm at 2.2 mm ran out of 14 GiB, the block at 2 mm crashed PaStiX.
    for (const mesh of [hexes(57_600, 241_993), hexes(46_575, 198_812), hexes(62_500, 265_251)]) {
      expect(mesh.elements).toBeLessThan(maxElements("pastix", 2));
      const problem = elementLimitProblem("pastix", mesh);
      expect(problem).toContain(`The mesh has ${mesh.elements.toLocaleString("en-US")} 20-node hexahedra.`);
      expect(problem).toContain(`about ${hexahedralNodeWeightText("pastix")} times the solver memory`);
      // The count is given to the thousand above it, as it rests on a measured weight.
      const about = Math.ceil(limitElements("pastix", mesh) / 1000) * 1000;
      expect(problem).toContain(`for PaStiX the mesh counts as about ${about.toLocaleString("en-US")} 10-node elements`);
      expect(problem).toContain(`more than the ${maxElements("pastix", 2).toLocaleString("en-US")} it can solve`);
      expect(problem).toContain("Make the mesh coarser");
    }
  });

  it("lets a hexahedral mesh at its counted limit run, and refuses one node more", () => {
    const limit = maxElements("pastix", 2);
    let nodes = Math.floor((limit * perElement) / weight);
    while (limitElements("pastix", hexes(1000, nodes + 1)) <= limit) nodes += 1;
    while (limitElements("pastix", hexes(1000, nodes)) > limit) nodes -= 1;
    expect(elementLimitProblem("pastix", hexes(1000, nodes))).toBeNull();
    expect(elementLimitProblem("pastix", hexes(1000, nodes + 1))).not.toBeNull();
  });

  it("names the tetrahedra beside the hexahedra", () => {
    const problem = elementLimitProblem("pastix", hexes(20_000, 90_000, 100_000));
    expect(problem).toContain("The mesh has 20,000 20-node hexahedra and 100,000 10-node elements.");
  });

  it("falls back to SPOOLES only when SPOOLES's own count holds the mesh", () => {
    const spooles = estimatorTable.analyses.linear_static.spooles;
    const spoolesPerElement = spooles.maxNodes.order2 / spooles.maxElements.order2;
    const largest = Math.floor((spooles.maxElements.order2 * spoolesPerElement) / spooles.hexahedralNodes.memory);
    expect(fallbackSolver("pastix", hexes(100, Math.floor(largest * 0.99)))).toBe("spooles");
    expect(fallbackSolver("pastix", hexes(100, Math.ceil(largest * 1.01)))).toBeNull();
  });

  it("reads a stored mesh's hexahedra from its bodies, every node of an older mesh counted as theirs", () => {
    const body = (tag: number, element: "C3D10" | "C3D20", elements: number, nodes?: number) => ({
      tag,
      element,
      elements,
      ...(nodes === undefined ? {} : { nodes }),
    });
    const stored = (bodies: ReturnType<typeof body>[] | undefined) =>
      meshCounts({ order: 2, elementCount: 9000, nodeCount: 30_000, quality: bodies ? { bodies } : null });
    expect(stored(undefined)).toEqual({ order: 2, elements: 9000, nodes: 30_000 });
    expect(stored([body(1, "C3D10", 9000, 30_000)]).hexahedra).toBeUndefined();
    expect(stored([body(1, "C3D20", 2000, 11_000), body(2, "C3D10", 7000, 19_000)]).hexahedra).toEqual({
      elements: 2000,
      nodes: 11_000,
    });
    // Made before M20.50: no nodes per body, so all 30,000 are counted as hexahedral.
    expect(stored([body(1, "C3D20", 2000), body(2, "C3D10", 7000)]).hexahedra).toEqual({
      elements: 2000,
      nodes: 30_000,
      recorded: false,
    });
    expect(meshNodes(stored([body(1, "C3D20", 2000, 11_000), body(2, "C3D10", 7000, 19_000)]))).toEqual({
      nodes: 30_000,
      hexahedralNodes: 11_000,
      largestBody: { nodes: 19_000, elements: 7000 },
    });
    expect(meshNodes(tets(2, 100))).toEqual({ nodes: 200, hexahedralNodes: 0 });
    expect(meshNodes({ nodes: 200 })).toEqual({ nodes: 200, hexahedralNodes: 0 });
  });

  it("tells a mixed mesh made before each body's nodes were recorded to generate it again", () => {
    // The mixed block at 3 mm (hexsteps.json): 6.16 GiB with PaStiX, within its limit counted by
    // its bodies' nodes; counted with every node as a hexahedron's, as its older record must be, over it.
    const bodies = (nodes: boolean) => [
      { tag: 1, element: "C3D20" as const, elements: 9537, ...(nodes ? { nodes: 42_516 } : {}) },
      { tag: 2, element: "C3D10" as const, elements: 45_608, ...(nodes ? { nodes: 67_215 } : {}) },
    ];
    const stored = (nodes: boolean) =>
      meshCounts({ order: 2, elementCount: 55_145, nodeCount: 109_731, quality: { bodies: bodies(nodes) } });
    expect(elementLimitProblem("pastix", stored(true))).toBeNull();
    const older = elementLimitProblem("pastix", stored(false));
    expect(older).toContain(
      "The mesh was made before each body's nodes were recorded, so all its 109,731 nodes are counted as a hexahedron's; generating it again counts it exactly. Generate the mesh again or make it coarser, or choose a solver that takes it:",
    );
    // A mesh of hexahedra alone is counted exactly either way, and says nothing of it.
    const swept = (nodes: boolean) =>
      meshCounts({
        order: 2,
        elementCount: 46_575,
        nodeCount: 198_812,
        quality: { bodies: [{ tag: 1, element: "C3D20" as const, elements: 46_575, ...(nodes ? { nodes: 198_812 } : {}) }] },
      });
    expect(elementLimitProblem("pastix", swept(false))).toBe(elementLimitProblem("pastix", swept(true)));
    expect(elementLimitProblem("pastix", swept(false))).toContain("Make the mesh coarser, or choose");
  });

  it("estimates memory with the memory weight and time with the time weight", () => {
    const mixed = { nodes: 100_000, hexahedralNodes: 60_000 };
    const estimate = estimateMesh(mixed, 2, "pastix");
    const { memory, time } = model.hexahedralNodes;
    expect(estimate.memoryBytes).toBe(Math.ceil(powerLaw(model.peakMemoryBytes, 40_000 + memory * 60_000)));
    expect(estimate.seconds).toBe(Math.ceil(powerLaw(model.jobSecondsByOrder.order2, 40_000 + time * 60_000)));
    expect(estimateMesh({ nodes: 100_000, hexahedralNodes: 0 }, 2, "pastix")).toEqual(estimateMesh(100_000, 2, "pastix"));
    expect(() => estimateMesh({ nodes: 10, hexahedralNodes: 11 }, 2)).toThrow("cannot have 11 in its hexahedra");
  });

  it("says the weight to one decimal, rounded up", () => {
    const table = JSON.parse(JSON.stringify(estimatorTable)) as EstimatorTable;
    table.analyses.linear_static.pastix.hexahedralNodes = { memory: 1.51, time: 1.2 };
    expect(hexahedralNodeWeightText("pastix", STATIC_RUN, table)).toBe("1.6");
    table.analyses.linear_static.pastix.hexahedralNodes = { memory: 1.5, time: 1.2 };
    expect(hexahedralNodeWeightText("pastix", STATIC_RUN, table)).toBe("1.5");
  });

  it("holds a modal run to its own weight", () => {
    const modal: RunKind = { analysis: "modal", modes: 10 };
    const found = estimatorTable.analyses.modal.spooles;
    expect(found).toBeDefined();
    if (found === undefined) return;
    const mesh = hexes(10_000, 50_000);
    const ratio = found.maxNodes.order2 / found.maxElements.order2;
    expect(limitElements("spooles", mesh, modal)).toBe(Math.ceil((found.hexahedralNodes.memory * 50_000) / ratio));
  });
});

/** A mesh of ten-node tetrahedra in one body. */
const oneBody = (nodes: number, elements: number): MeshNodes => ({ nodes, hexahedralNodes: 0, largestBody: { nodes, elements } });

describe("the memory of a real part and of a thermal run (M23.3c, ADR-384)", () => {
  const model = estimatorTable.analyses.linear_static.pastix;
  const shape = model.peakMemoryShape;
  const law = model.peakMemoryBytes;
  const growing = (nodes: number) => powerLaw(law, nodes) - law.constant;
  const STATIC: RunKind = { analysis: "linear_static" };

  it("has a shape term and a thermal share fitted for PaStiX alone", () => {
    expect(shape).toBeDefined();
    expect(shape?.nodesPerElement).toBeGreaterThan(1.5);
    expect(model.steadyThermalMemoryShare).toBeGreaterThanOrEqual(1 / 9);
    expect(model.steadyThermalMemoryShare).toBeLessThan(0.2);
    for (const solver of ["spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      expect(estimatorTable.analyses.linear_static[solver].peakMemoryShape).toBeUndefined();
      expect(estimatorTable.analyses.linear_static[solver].steadyThermalMemoryShare).toBeUndefined();
    }
  });

  it("estimates a mesh with more nodes an element than the block below the law, by the measured power", () => {
    const nodes = 77_109;
    const elements = 38_617; // the nozzle on a shell meshed finer (parts.json)
    const share = ((nodes / elements) / (shape?.nodesPerElement ?? 1)) ** -(shape?.exponent ?? 0);
    expect(memoryShare(model, oneBody(nodes, elements), 2, STATIC)).toBeCloseTo(share, 12);
    expect(share).toBeLessThan(0.9);
    const shaped = estimateMesh(oneBody(nodes, elements), 2, "pastix");
    const whole = estimateMesh(nodes, 2, "pastix");
    expect(shaped.memoryBytes).toBe(Math.ceil(law.constant + share * growing(nodes)));
    expect(shaped.memoryBytes).toBeLessThan(whole.memoryBytes);
    expect(shaped.seconds).toBe(whole.seconds);
  });

  it("leaves the block, a four-node mesh, hexahedra and a mesh of unknown bodies to the whole law, and load cases to it times their own term", () => {
    const tetra = oneBody(54_949, 36_976); // the 50k block
    expect(memoryShare(model, tetra, 2, STATIC)).toBe(1);
    const slender = oneBody(20_000, 10_000);
    expect(memoryShare(model, slender, 2, STATIC)).toBeLessThan(1);
    expect(memoryShare(model, slender, 1, STATIC)).toBe(1);
    expect(memoryShare(model, { ...slender, hexahedralNodes: 5000 }, 2, STATIC)).toBe(1);
    expect(memoryShare(model, slender, 2, { analysis: "linear_static", loadCases: 3 })).toBe(model.loadCasesMemoryShare);
    expect(memoryShare(model, { nodes: 20_000, hexahedralNodes: 0 }, 2, STATIC)).toBe(1);
    expect(memoryShare(estimatorTable.analyses.linear_static.spooles, slender, 2, STATIC)).toBe(1);
  });

  it("estimates a steady thermal run's memory at its share of the static law's growing part, its time as before", () => {
    const nodes = oneBody(38_744, 19_991); // the heat sink meshed finer
    const thermal = estimateMesh(nodes, 2, "pastix", { analysis: "steady_thermal" });
    const structural = estimateMesh(nodes.nodes, 2, "pastix");
    expect(thermal.memoryBytes).toBe(Math.ceil(law.constant + (model.steadyThermalMemoryShare ?? 1) * growing(nodes.nodes)));
    expect(thermal.seconds).toBe(structural.seconds);
    // A thermal run on SPOOLES has no share fitted: the static law whole, as before (ADR-064).
    expect(estimateMesh(nodes, 2, "spooles", { analysis: "steady_thermal" }).memoryBytes).toBe(
      estimateMesh(nodes.nodes, 2, "spooles").memoryBytes,
    );
  });

  it("refuses a body's count that is not a whole number or is over the mesh's", () => {
    expect(() => estimateMesh(oneBody(10, 2.5), 2)).toThrow(RangeError);
    expect(() => estimateMesh({ nodes: 10, hexahedralNodes: 0, largestBody: { nodes: 11, elements: 2 } }, 2)).toThrow(RangeError);
  });
});

describe("the memory of joined bodies, of a thermal stress run and of several load cases (M23.3d, ADR-387)", () => {
  const model = estimatorTable.analyses.linear_static.pastix;
  const joined = model.joinedMemoryShare ?? 0;
  const stress = model.thermalStressMemoryShare ?? 0;
  const cases = model.loadCasesMemoryShare ?? 0;
  const STATIC: RunKind = { analysis: "linear_static" };
  const STRESS: RunKind = { analysis: "thermal_stress" };
  // Twelve bonded plates of 60 x 60 x 1 mm (plates.json): 59,463 nodes, 2.07 an element.
  const stack: MeshNodes = { nodes: 59_463, hexahedralNodes: 0, largestBody: { nodes: 5017, elements: 2432 } };
  const slender = memoryShare(model, oneBody(59_463, 28_772), 2, STATIC);

  it("has the three terms fitted for PaStiX alone, none below the whole law", () => {
    expect(joined).toBeGreaterThan(1);
    expect(stress).toBeGreaterThan(1);
    expect(cases).toBeGreaterThan(1);
    for (const solver of ["spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      expect(estimatorTable.analyses.linear_static[solver].joinedMemoryShare).toBeUndefined();
      expect(estimatorTable.analyses.linear_static[solver].thermalStressMemoryShare).toBeUndefined();
      expect(estimatorTable.analyses.linear_static[solver].loadCasesMemoryShare).toBeUndefined();
    }
  });

  it("estimates the reported stack of twelve bonded plates at its measured peak or above it", () => {
    expect(slender).toBeLessThan(0.85); // what version 11 gave the stack
    expect(memoryShare(model, stack, 2, STATIC)).toBeGreaterThan(1);
    // 2.33 GiB static and 2.51 GiB in thermal stress, measured.
    expect(estimateMesh(stack, 2, "pastix", STATIC).memoryBytes).toBeGreaterThan(2.33 * 2 ** 30);
    expect(estimateMesh(stack, 2, "pastix", STRESS).memoryBytes).toBeGreaterThan(2.51 * 2 ** 30);
  });

  it("gives the largest body the shape term on its part of the law, and what is joined to it the joined share", () => {
    const whole = { nodes: 100_000, elements: 50_000 };
    const mesh = (nodes: number): MeshNodes => ({ nodes: 100_000, hexahedralNodes: 0, largestBody: { nodes, elements: nodes / 2 } });
    const alone = memoryShare(model, oneBody(whole.nodes, whole.elements), 2, STATIC);
    const part = 0.9 ** model.peakMemoryBytes.exponent;
    expect(memoryShare(model, mesh(90_000), 2, STATIC)).toBeCloseTo(alone * part + joined * (1 - part), 12);
    expect(memoryShare(model, mesh(100_000), 2, STATIC)).toBeCloseTo(alone, 12);
    expect(memoryShare(model, mesh(0), 2, STATIC)).toBe(joined);
  });

  it("estimates a run of several load cases on the whole law for the largest body, times their own term", () => {
    const run = (loadCases: number): RunKind => ({ analysis: "linear_static", loadCases });
    const mesh: MeshNodes = { nodes: 100_000, hexahedralNodes: 0, largestBody: { nodes: 90_000, elements: 45_000 } };
    const part = 0.9 ** model.peakMemoryBytes.exponent;
    for (const n of [2, 3, 10]) {
      expect(memoryShare(model, mesh, 2, run(n))).toBeCloseTo(cases * (part + joined * (1 - part)), 12);
      expect(memoryShare(model, oneBody(100_000, 50_000), 2, run(n))).toBeCloseTo(cases, 12);
    }
    expect(memoryShare(model, mesh, 2, run(1))).toBe(memoryShare(model, mesh, 2, STATIC));
    // Twelve bonded plates in ten load cases, measured: 2.90 GiB.
    expect(estimateMesh(stack, 2, "pastix", run(10)).memoryBytes).toBeGreaterThan(2.9 * 2 ** 30);
  });

  it("multiplies any thermal stress run's share, and leaves time and steady thermal runs as they were", () => {
    for (const mesh of [stack, oneBody(20_000, 10_000), oneBody(54_949, 36_976), { nodes: 54_949, hexahedralNodes: 0 }]) {
      expect(memoryShare(model, mesh, 2, STRESS)).toBeCloseTo(stress * memoryShare(model, mesh, 2, STATIC), 12);
      expect(estimateMesh(mesh, 2, "pastix", STRESS).seconds).toBe(estimateMesh(mesh.nodes, 2, "pastix").seconds);
      expect(memoryShare(model, mesh, 2, { analysis: "steady_thermal" })).toBe(model.steadyThermalMemoryShare);
    }
  });

  it("reads the largest body from the mesh's record", () => {
    const body = (tag: number, elements: number, nodes?: number) => ({ tag, element: "C3D10" as const, elements, ...(nodes === undefined ? {} : { nodes }) });
    const of = (bodies: ReturnType<typeof body>[] | undefined) =>
      meshNodes(meshCounts({ order: 2, elementCount: 500, nodeCount: 1000, quality: { bodies } })).largestBody;
    expect(of([body(1, 200, 400), body(2, 300, 600)])).toEqual({ nodes: 600, elements: 300 });
    expect(of([body(1, 500)])).toEqual({ nodes: 1000, elements: 500 });
    // Several bodies whose nodes the record does not give (a mesh from before M20.50): no largest one.
    expect(of([body(1, 200), body(2, 300)])).toEqual({ nodes: 0, elements: 0 });
    expect(of(undefined)).toBeUndefined();
  });
});

describe("a modal run (M6.3)", () => {
  const modal = (modes: number): RunKind => ({ analysis: "modal", modes });

  it("is solved with the solvers that have a modal model", () => {
    expect(runSolvers(modal(10))).toEqual(SOLVERS.filter((s) => estimatorTable.analyses.modal[s as "pastix" | "spooles"]));
    expect(runSolvers(modal(10))).not.toContain("iterative_cholesky");
    expect(runSolverProblem("iterative_scaling", modal(10))).toContain("cannot solve a modal analysis");
    expect(runSolverProblem("iterative_scaling", STATIC_RUN)).toBeNull();
  });

  it("costs more memory and time with more modes, and more than a static run", () => {
    for (const solver of runSolvers(modal(10))) {
      const few = estimateMesh(50_000, 2, solver, modal(1));
      const many = estimateMesh(50_000, 2, solver, modal(MAX_MODES));
      expect(many.memoryBytes).toBeGreaterThan(few.memoryBytes);
      expect(many.seconds).toBeGreaterThan(few.seconds);
      expect(few.seconds).toBeGreaterThanOrEqual(estimateMesh(50_000, 2, solver).seconds * 0.5);
    }
  });

  it("counts the most modes while the setup has no number yet", () => {
    expect(specRunKind({ analysis: "modal", modes: null })).toEqual(modal(MAX_MODES));
    expect(specRunKind({ analysis: "steady_thermal" })).toEqual({ analysis: "steady_thermal" });
  });

  it("has element limits of its own, for the most modes", () => {
    for (const solver of runSolvers(modal(10))) {
      const limit = maxElements(solver, 2, modal(10));
      expect(elementLimitProblem(solver, tets(2, limit), modal(10))).toBeNull();
      const problem = elementLimitProblem(solver, tets(2, limit + 1), modal(10));
      expect(problem).toContain(`in a modal analysis of up to ${MAX_MODES} modes`);
      expect(problem).not.toContain("Iterative");
    }
  });

  it("leaves a solver that cannot solve it to pre-run validation", () => {
    expect(elementLimitProblem("iterative_cholesky", tets(2, 10_000_000), modal(10))).toBeNull();
    expect(() => estimateMesh(1000, 2, "iterative_cholesky", modal(10))).toThrow("cannot solve a modal analysis");
  });
});

describe("the solver a crashed PaStiX run is solved again with (M12.2, ADR-108)", () => {
  it("is SPOOLES within SPOOLES's element limit", () => {
    expect(fallbackSolver("pastix", tets(2, maxElements("pastix", 2)))).toBe("spooles");
    expect(fallbackSolver("pastix", tets(1, maxElements("spooles", 1)))).toBe("spooles");
    expect(fallbackSolver("pastix", tets(1, maxElements("spooles", 1) + 1))).toBeNull();
    expect(fallbackSolver("pastix", tets(2, 1000), { analysis: "steady_thermal" })).toBe("spooles");
  });

  it("is none for the other solvers", () => {
    for (const solver of ["spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      expect(fallbackSolver(solver, tets(2, 1000))).toBeNull();
    }
  });
});

describe("the mesh-size model before Generate (M20.11, ADR-242)", () => {
  // A table whose laws are easy to work by hand: tetrahedra 5 per volume term and 2 per area
  // term, hexahedra 1 per volume term; nodes 1.5 and 3 for tetrahedra, 4 and 1 for hexahedra.
  const law = (v: number, a: number, hv: number, ha: number, range: [number, number]) => ({
    tetrahedraVolume: v,
    tetrahedraArea: a,
    hexahedraVolume: hv,
    hexahedraArea: ha,
    range,
  });
  const table: EstimatorTable = {
    ...estimatorTable,
    meshSize: {
      source: "a test",
      share: 0.8,
      order1: {
        elements: law(5, 2, 0, 0, [0.5, 2]),
        nodes: law(1, 0.5, 0, 0, [0.8, 1.25]),
        meshes: 10,
        fittedElements: [100, 1_000_000],
      },
      order2: {
        elements: law(5, 2, 1, 0, [0.5, 2]),
        nodes: law(1.5, 3, 4, 1, [0.8, 1.25]),
        meshes: 10,
        fittedElements: [100, 1_000_000],
      },
    },
  };
  const off = { cellsAcross: null, curvatureAngle: null };
  // A 100 mm cube as six 0.01 m^2 faces: at h = 10 mm, V/h^3 = 1000 and A/h^2 = 600.
  const cube = { tag: 1, volume: 1e-3, area: 0.06, swept: false };
  const cubeFaces = Array.from({ length: 6 }, () => ({ area: 0.01, bodies: [1] }));

  it("has a body's volume and its faces' areas over its element size", () => {
    expect(sizeTerms([cube], cubeFaces, 0.01, 2, off)).toEqual({
      tetrahedraVolume: expect.closeTo(1000, 9),
      tetrahedraArea: expect.closeTo(600, 9),
      hexahedraVolume: 0,
      hexahedraArea: 0,
    });
    // Swept, at second order only.
    expect(sizeTerms([{ ...cube, swept: true }], cubeFaces, 0.01, 2, off).hexahedraVolume).toBeCloseTo(1000, 9);
    expect(sizeTerms([{ ...cube, swept: true }], cubeFaces, 0.01, 1, off).tetrahedraVolume).toBeCloseTo(1000, 9);
  });

  it("takes a thin body's thickness, and a curved face's radius times the angle, where smaller", () => {
    // A 100 x 100 x 1 mm plate, V 1e-5 m^3 and A 0.0204 m^2: thickness 2V/A = 0.980 mm.
    const plate = { tag: 1, volume: 1e-5, area: 0.0204, swept: false };
    const t = (2 * 1e-5) / 0.0204;
    const faces = [{ area: 0.02, bodies: [1] }, { area: 0.0004, radius: 0.002, bodies: [1] }];
    const curved = Math.min(t, (0.002 * 36 * Math.PI) / 180);
    const terms = sizeTerms([plate], faces, 0.005, 2, { cellsAcross: 1, curvatureAngle: 36 });
    expect(terms.tetrahedraVolume).toBeCloseTo(1e-5 / t ** 3, 6);
    expect(terms.tetrahedraArea).toBeCloseTo(0.02 / t ** 2 + 0.0004 / curved ** 2, 6);
    // Two across: half the thickness.
    expect(sizeTerms([plate], faces, 0.005, 2, { cellsAcross: 2, curvatureAngle: null }).tetrahedraVolume).toBeCloseTo(1e-5 / (t / 2) ** 3, 3);
    // Without proximity and curvature capture, the largest element alone.
    expect(sizeTerms([plate], faces, 0.005, 2, off).tetrahedraVolume).toBeCloseTo(1e-5 / 0.005 ** 3, 9);
    // A swept plate is divided at the largest element: proximity does not reach a sweep, but
    // curvature still sizes its curved face.
    const sweptPlate = sizeTerms([{ ...plate, swept: true }], faces, 0.005, 2, { cellsAcross: 1, curvatureAngle: 36 });
    expect(sweptPlate.hexahedraVolume).toBeCloseTo(1e-5 / 0.005 ** 3, 9);
    expect(sweptPlate.hexahedraArea).toBeCloseTo(0.02 / 0.005 ** 2 + 0.0004 / ((0.002 * 36 * Math.PI) / 180) ** 2, 6);
    expect(() => sizeTerms([plate], faces, 0, 2, off)).toThrow(/above zero/);
  });

  it("counts elements and nodes by the law's coefficients, times the range", () => {
    // elements 5 x 1000 + 2 x 600 = 6200: 3100 to 12400; nodes 1.5 x 1000 + 3 x 600 = 3300:
    // 2640 to 4125, written to two figures.
    const terms = { tetrahedraVolume: 1000, tetrahedraArea: 600, hexahedraVolume: 0, hexahedraArea: 0 };
    expect(estimateMeshSize(terms, 2, table)).toEqual({
      elements: { low: 3100, high: 12_000 },
      nodes: { low: 2600, high: 4100 },
      hexahedra: { elements: { low: 0, high: 0 }, nodes: { low: 0, high: 0 } },
      extrapolated: false,
    });
    // Swept: elements 1 x 1000 = 1000, 500 to 2000; nodes 4 x 1000 + 1 x 600 = 4600, 3680 to 5750.
    const swept = { tetrahedraVolume: 0, tetrahedraArea: 0, hexahedraVolume: 1000, hexahedraArea: 600 };
    expect(estimateMeshSize(swept, 2, table)).toEqual({
      elements: { low: 500, high: 2000 },
      nodes: { low: 3700, high: 5800 },
      hexahedra: { elements: { low: 500, high: 2000 }, nodes: { low: 3700, high: 5800 } },
      extrapolated: false,
    });
    // Both (M20.50): the hexahedra are the hexahedral terms' share of each end.
    const both = estimateMeshSize({ ...terms, hexahedraVolume: 1000, hexahedraArea: 600 }, 2, table);
    expect(both.hexahedra).toEqual({ elements: { low: 500, high: 2000 }, nodes: { low: 3700, high: 5800 } });
    expect(both.nodes).toEqual({ low: 6300, high: 9900 });
    // First order: nodes 1 x 1000 + 0.5 x 600 = 1300, 1040 to 1625.
    expect(estimateMeshSize(terms, 1, table).nodes).toEqual({ low: 1000, high: 1600 });
    expect(sizeLaw(table.meshSize.order2.elements, terms)).toBe(6200);
  });

  it("says when the count is outside what the model was fitted on", () => {
    const huge = { tetrahedraVolume: 8e6, tetrahedraArea: 0, hexahedraVolume: 0, hexahedraArea: 0 };
    expect(estimateMeshSize(huge, 2, table).extrapolated).toBe(true);
  });

  it("is the estimator file's own model by default", () => {
    const { order2 } = estimatorTable.meshSize;
    const terms = { tetrahedraVolume: 1000, tetrahedraArea: 600, hexahedraVolume: 0, hexahedraArea: 0 };
    const fitted = order2.elements.tetrahedraVolume * 1000 + order2.elements.tetrahedraArea * 600;
    const estimate = estimateMeshSize(terms, 2);
    expect(estimate.elements.low).toBe(roughCount(fitted * order2.elements.range[0]));
    expect(estimate.elements.high).toBe(roughCount(fitted * order2.elements.range[1]));
    expect(estimatorTable.meshSize.share).toBeGreaterThan(0.5);
  });

  it("rounds a count to two figures", () => {
    expect([roughCount(0), roughCount(7.4), roughCount(64), roughCount(3125), roughCount(12_400), roughCount(149_999)]).toEqual([
      1, 7, 64, 3100, 12_000, 150_000,
    ]);
  });
});

describe("the bands, degrees of freedom and ratios of the estimate card (M20.11)", () => {
  it("has the memory and time of each end of the node range", () => {
    const bands = solveBands({ low: 10_000, high: 40_000 }, 2, "pastix");
    const low = estimateMesh(10_000, 2, "pastix");
    const high = estimateMesh(40_000, 2, "pastix");
    expect(bands).toEqual({
      memoryBytes: { low: low.memoryBytes, high: high.memoryBytes },
      seconds: { low: low.seconds, high: high.seconds },
      extrapolated: false,
    });
  });

  it("has three unknowns per node, one in a steady-state thermal run", () => {
    expect(dofsPerNode("linear_static")).toBe(3);
    expect(dofsPerNode("modal")).toBe(3);
    expect(dofsPerNode("thermal_stress")).toBe(3);
    expect(dofsPerNode("steady_thermal")).toBe(1);
  });

  it("divides what was used by what was estimated, to two figures", () => {
    expect(actualRatio(12, 9)).toBe(1.3);
    expect(actualRatio(300 * 2 ** 20, 410 * 2 ** 20)).toBe(0.73);
    expect(actualRatio(null, 9)).toBeNull();
    expect(actualRatio(12, 0)).toBeNull();
  });
});

describe("the elements that fit a lane (M23.2a, ADR-368)", () => {
  it("rounds a count down to two significant figures", () => {
    expect(roughCountDown(0)).toBe(0);
    expect(roughCountDown(0.6)).toBe(0);
    expect(roughCountDown(87)).toBe(87);
    expect(roughCountDown(48_765)).toBe(48_000);
    expect(roughCountDown(149_999)).toBe(140_000);
  });

  it("is a mesh whose estimate is inside the lane's time and memory, and no more than the solver's limit", () => {
    const memory = estimatorTable.limitMemoryBytes;
    const quick = laneElements(60, memory, 2, "pastix");
    const standard = laneElements(300, memory, 2, "pastix");
    expect(quick).toBeGreaterThan(0);
    expect(standard).toBeGreaterThan(quick);
    expect(standard).toBeLessThanOrEqual(maxElements("pastix", 2));
    // A lane of all the time there is holds the solver's limit, rounded down.
    expect(laneElements(1e9, memory, 2, "pastix")).toBe(roughCountDown(maxElements("pastix", 2)));
    // Less memory, fewer elements; no time at all, none.
    expect(laneElements(300, memory / 8, 2, "pastix")).toBeLessThan(standard);
    expect(laneElements(0, memory, 2, "pastix")).toBe(0);
    // A modal run of many modes fits fewer than a static one.
    expect(laneElements(300, memory, 2, "spooles", { analysis: "modal", modes: 100 })).toBeLessThan(laneElements(300, memory, 2, "spooles"));
  });
});
