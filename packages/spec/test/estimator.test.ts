// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimator's coefficients file and the laws it holds (ADR-049); fit.py writes the file and
// worker/tests/test_estimator.py checks that it is the fit of the benchmark.
import { describe, expect, it } from "vitest";
import hexsteps from "../../../worker/benchmarks/solver/hexsteps.json";
import steps from "../../../worker/benchmarks/solver/steps.json";
import sizeTermCases from "../fixtures/mesh-size-terms.json";
import type { EstimatorTable } from "../src/generated/estimator";
import {
  actualRatio,
  checkEstimatorTable,
  defaultSolver,
  dofsPerNode,
  estimateMeshSize,
  estimateMesh,
  estimatorTable,
  fallbackSolver,
  hexahedralNodeWeight,
  hexahedralNodeWeightText,
  largestModel,
  type MeshCounts,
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
  solidBlock,
  solverCeilingBytes,
  solverLimitProblem,
  type SizeTerms,
  sizeLaw,
  sizeTerms,
  solveBands,
  specRunKind,
  specSolver,
} from "../src/estimator";

/** A mesh of tetrahedra only, as the limits count it. */
const tets = (order: 1 | 2, elements: number): MeshCounts => ({ order, elements, nodes: elements * 2 });

/** A solid block of ten-node tetrahedra with `nodes` nodes, in the measured block's proportions. */
const block = (nodes: number): MeshCounts => ({ order: 2, elements: Math.round(nodes / 1.42), nodes });

/** The words' figure: thousands separated. */
const count = (n: number) => n.toLocaleString("en-US");

/** The most nodes of a mesh made by `of` that `solver` takes, found by halving. */
function mostNodes(of: (nodes: number) => MeshCounts, takes: (mesh: MeshCounts) => boolean): number {
  let low = 1;
  let high = 10_000_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (takes(of(middle))) low = middle;
    else high = middle;
  }
  return low;
}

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

  it("hold less memory the less they fill in: PaStiX the most, the iterative solvers the least (ADR-063)", () => {
    expect(estimatorTable.limitMemoryBytes).toBe(17 * 2 ** 30);
    const room = { memoryBytes: estimatorTable.limitMemoryBytes };
    const dofs = (solver: (typeof SOLVERS)[number]) => largestModel(solidBlock(solver, 2), solver, STATIC_RUN, room).dofs;
    expect(dofs("pastix")).toBeLessThan(dofs("spooles"));
    expect(dofs("spooles")).toBeLessThan(dofs("iterative_cholesky"));
  });
});

describe("the size a solver takes, by degrees of freedom (M24.34, ADR-398)", () => {
  const thermal: RunKind = { analysis: "steady_thermal" };
  const largest = estimatorTable.analyses.linear_static.pastix.fittedNodes[1];

  it("lets a solid block of the largest size the solver's estimate was measured on run, and refuses one node more", () => {
    for (const solver of SOLVERS) {
      const most = estimatorTable.analyses.linear_static[solver].fittedNodes[1];
      expect(solverLimitProblem(solver, block(most)), solver).toBeNull();
      expect(solverLimitProblem(solver, block(most + 1)), solver).not.toBeNull();
    }
  });

  it("does not look at the element count: the same nodes in fewer or more elements are the same model", () => {
    for (const elements of [1, 100_000, 2_000_000]) {
      expect(solverLimitProblem("pastix", { ...block(largest), elements })).toBeNull();
      expect(solverLimitProblem("pastix", { ...block(largest + 1), elements })).not.toBeNull();
    }
  });

  it("says the degrees of freedom, about how many the solver takes and what to do", () => {
    const problem = solverLimitProblem("pastix", block(240_000));
    expect(problem).toBe(
      "The model has 720,000 degrees of freedom (240,000 nodes, 3 each). PaStiX takes up to about 710,000 for a model like " +
        "this one, by the memory of the largest model its estimate was measured on. Make the mesh coarser, or choose a solver " +
        "that takes it: SPOOLES (up to about 760,000), Iterative Cholesky (up to about 1,900,000), Iterative scaling (up to about 1,900,000).",
    );
    // A structural run may not use 4-node elements (M20.13a), so only a thermal one is told to.
    expect(solverLimitProblem("pastix", block(1_000_000), thermal)).toContain("Make the mesh coarser, use 4-node elements");
  });

  it("offers no solver when none takes the model", () => {
    expect(solverLimitProblem("pastix", block(5_000_000))).not.toContain("choose a solver");
  });

  it("takes a steady thermal model, one unknown a node, of several times the nodes of a structural one", () => {
    const nodes = mostNodes(block, (mesh) => solverLimitProblem("pastix", mesh, thermal) === null);
    expect(nodes).toBeGreaterThan(3 * largest);
    expect(solverLimitProblem("pastix", block(nodes + 1), thermal)).toContain(`${count(nodes + 1)} nodes, 1 each`);
    // The memory it may need is the largest measured one's all the same.
    expect(estimateMesh(nodes, 2, "pastix", thermal).memoryBytes).toBeLessThanOrEqual(solverCeilingBytes("pastix"));
  });

  it("takes a slender part of more nodes than a solid block, by the memory its shape needs (ADR-384)", () => {
    const slender = (nodes: number): MeshCounts => {
      const elements = Math.round(nodes / 1.95);
      return { order: 2, elements, nodes, largestBody: { nodes, elements } };
    };
    const nodes = mostNodes(slender, (mesh) => solverLimitProblem("pastix", mesh) === null);
    expect(nodes).toBeGreaterThan(1.05 * largest);
    expect(estimateMesh(meshNodes(slender(nodes)), 2).memoryBytes).toBeLessThanOrEqual(solverCeilingBytes("pastix"));
  });

  it("holds load cases and a thermal stress run to one static step's factor, and to the machine's memory by all they need", () => {
    const gib = 2 ** 30;
    const most = (kind: RunKind, memoryBytes?: number) =>
      mostNodes(block, (mesh) => solverLimitProblem("pastix", mesh, kind, memoryBytes) === null);
    for (const kind of [{ analysis: "linear_static", loadCases: 3 }, { analysis: "thermal_stress" }] satisfies RunKind[]) {
      expect(most(kind)).toBe(largest);
      expect(most(kind, 17 * gib)).toBeLessThan(most({ analysis: "linear_static" }, 17 * gib));
    }
  });

  it("holds a model to a machine's memory where one is given", () => {
    const gib = 2 ** 30;
    const most = (memory: number) => mostNodes(block, (mesh) => solverLimitProblem("pastix", mesh, STATIC_RUN, memory) === null);
    const nodes = most(17 * gib);
    expect(memoryFits(estimateMesh(nodes, 2).memoryBytes, 17 * gib)).toBe(true);
    expect(memoryFits(estimateMesh(nodes + 1, 2).memoryBytes, 17 * gib)).toBe(false);
    expect(most(10 * gib)).toBeLessThan(nodes);
    // No memory lifts a model over the largest the solver's estimate was measured on.
    expect(most(1000 * gib)).toBe(largest);
    expect(solverLimitProblem("pastix", block(nodes + 1), STATIC_RUN, 17 * gib)).toContain("for a model like this one on a 17 GB machine.");
  });

  it("takes every PaStiX and SPOOLES solve that was measured to finish, and none that crashed or ran out of memory", () => {
    const failed: string[] = [];
    for (const run of [...steps.runs, ...hexsteps.runs] as Measured[]) {
      if (run.solver !== "pastix" && run.solver !== "spooles") continue;
      const kind: RunKind = { analysis: run.analysis ?? "linear_static", ...(run.modes === undefined ? {} : { modes: run.modes }) };
      const mesh: MeshCounts = {
        order: run.order ?? 2,
        elements: run.elements,
        nodes: run.nodes,
        hexahedra: run.hexahedra ? { elements: run.hexahedra, nodes: run.hexahedralNodes ?? 0 } : null,
      };
      const problem = solverLimitProblem(run.solver, mesh, kind);
      if ((run.status ?? "ok") === "ok") {
        // The laws are fitted to a few percent, so the largest solves may stand a little over their own.
        const nearly = { ...mesh, nodes: Math.floor(mesh.nodes * 0.97), hexahedra: mesh.hexahedra && { ...mesh.hexahedra, nodes: Math.floor(mesh.hexahedra.nodes * 0.97) } };
        expect(solverLimitProblem(run.solver, nearly, kind), `${run.solver} ${run.nodes}`).toBeNull();
      } else {
        failed.push(`${run.case} ${run.status}`);
        expect(problem, `${run.case}`).not.toBeNull();
        // On the machine it ran out of, too.
        expect(solverLimitProblem(run.solver, mesh, kind, 14 * 2 ** 30)).not.toBeNull();
      }
    }
    expect(failed.sort()).toEqual(["block-hex:2 crashed", "block-hex:2.2 out_of_memory", "shaft-hex:1.7 crashed", "shaft-hex:2 out_of_memory"]);
  });
});

/** A row of the solver benchmarks (worker/benchmarks/solver/steps.json, hexsteps.json). */
interface Measured {
  case?: string;
  solver: string;
  analysis?: RunKind["analysis"];
  modes?: number;
  order?: 1 | 2;
  elements: number;
  nodes: number;
  hexahedra?: number;
  hexahedralNodes?: number;
  status?: string;
}

describe("about the largest model like a mesh (M24.34, ADR-398)", () => {
  const memoryBytes = estimatorTable.limitMemoryBytes;

  it("is the mesh's own proportions at the size that still fits, rounded down", () => {
    const small: MeshCounts = { order: 2, elements: 50_000, nodes: 97_500, largestBody: { nodes: 97_500, elements: 50_000 } };
    const found = largestModel({ ...small, nodes: meshNodes(small) }, "pastix", STATIC_RUN, { memoryBytes });
    // Its nodes per element, not the solid block's.
    expect(found.dofs / 3 / found.elements).toBeCloseTo(1.95, 0);
    const nodes = found.dofs / 3;
    const at = (n: number) => estimateMesh({ nodes: n, hexahedralNodes: 0, largestBody: { nodes: n, elements: Math.round(n / 1.95) } }, 2).memoryBytes;
    expect(memoryFits(at(nodes), memoryBytes)).toBe(true);
    // Rounded down by less than a tenth: a tenth more does not fit.
    expect(memoryFits(at(Math.ceil(nodes * 1.12)), memoryBytes)).toBe(false);
  });

  it("is always less than a mesh that does not fit, and never less than one that does", () => {
    const shapes = [1.42, 1.6, 1.95, 2.4];
    for (const perElement of shapes) {
      for (const nodes of [9_000, 60_000, 105_000, 175_000, 214_000, 219_000, 238_000, 250_000, 300_000, 420_000]) {
        const elements = Math.round(nodes / perElement);
        const mesh: MeshCounts = { order: 2, elements, nodes, largestBody: { nodes, elements } };
        const found = largestModel({ ...mesh, nodes: meshNodes(mesh) }, "pastix", STATIC_RUN, { memoryBytes });
        if (solverLimitProblem("pastix", mesh, STATIC_RUN, memoryBytes) === null) {
          expect(found.dofs).toBeGreaterThanOrEqual(3 * nodes);
          expect(found.elements).toBeGreaterThanOrEqual(elements);
        } else {
          expect(found.dofs).toBeLessThan(3 * nodes);
          expect(found.elements).toBeLessThan(elements);
        }
      }
    }
  });

  it("follows the lane's time and memory and the threads, and is none where there is no time", () => {
    const like = solidBlock("pastix", 2);
    const at = (room: Parameters<typeof largestModel>[3], kind: RunKind = STATIC_RUN) => largestModel(like, "pastix", kind, room).dofs;
    expect(at({ seconds: 60, memoryBytes })).toBeLessThan(at({ seconds: 300, memoryBytes }));
    expect(at({ seconds: 60, memoryBytes, threads: "one" })).toBeLessThan(at({ seconds: 60, memoryBytes }));
    expect(at({ seconds: 300, memoryBytes: memoryBytes / 8 })).toBeLessThan(at({ seconds: 300, memoryBytes }));
    expect(at({ seconds: 0, memoryBytes })).toBe(0);
    // All the time and memory there is: the largest the solver's estimate was measured on.
    const { fittedNodes } = estimatorTable.analyses.linear_static.pastix;
    expect(at({})).toBe(roughCountDown(3 * fittedNodes[1]));
    expect(at({ seconds: 1e9, memoryBytes: 1e15 })).toBe(at({}));
  });

  it("is smaller for more modes or more load cases", () => {
    const like = solidBlock("spooles", 2);
    const at = (kind: RunKind) => largestModel(like, "spooles", kind, { seconds: 300, memoryBytes }).dofs;
    expect(at({ analysis: "modal", modes: 100 })).toBeLessThan(at({ analysis: "modal", modes: 5 }));
    expect(at({ analysis: "linear_static", loadCases: 4 })).toBeLessThan(at(STATIC_RUN));
  });

  it("is none for a mesh of no nodes", () => {
    expect(largestModel({ nodes: 0, order: 2, elements: 0 }, "pastix")).toEqual({ dofs: 0, elements: 0 });
  });
});

describe("a mesh with 20-node hexahedra (M20.50, ADR-292)", () => {
  const model = estimatorTable.analyses.linear_static.pastix;
  const weight = hexahedralNodeWeight("pastix");
  /** A mesh of `nodes` nodes, all in bodies of `elements` hexahedra, with `tetrahedra` 10-node elements beside them. */
  const hexes = (elements: number, nodes: number, tetrahedra = 0): MeshCounts => ({
    order: 2,
    elements: elements + tetrahedra,
    nodes: nodes + 2 * tetrahedra,
    hexahedra: { elements, nodes },
  });

  it("has a measured weight above one and a node count for every solver's block", () => {
    for (const solver of SOLVERS) {
      const found = estimatorTable.analyses.linear_static[solver];
      expect(found.hexahedralNodes.memory).toBeGreaterThanOrEqual(1);
      expect(found.maxNodes.order2).toBeGreaterThan(found.maxElements.order2);
      expect(found.maxNodes.order1).toBeLessThan(found.maxElements.order1);
    }
  });

  it("refuses the hexahedral meshes that crashed PaStiX or ran out of memory", () => {
    // Measured on main before M20.50 (hexsteps.json): the 40 mm shaft at 2 mm and the block
    // 100 x 100 x 50 mm at 2.2 mm ran out of 14 GiB, the block at 2 mm crashed PaStiX.
    for (const mesh of [hexes(57_600, 241_993), hexes(46_575, 198_812), hexes(62_500, 265_251)]) {
      const problem = solverLimitProblem("pastix", mesh);
      expect(problem).toContain(`The model has ${count(mesh.nodes * 3)} degrees of freedom (${count(mesh.nodes)} nodes, 3 each).`);
      expect(problem).toContain(
        `A node of a hexahedron needs about ${hexahedralNodeWeightText("pastix")} times the solver memory of a node of a tetrahedron, so a mesh with hexahedra may have fewer.`,
      );
      expect(problem).toContain("Make the mesh coarser");
    }
  });

  it("takes a node of a hexahedron as the tetrahedral nodes it needs", () => {
    const most = (of: (nodes: number) => MeshCounts) => mostNodes(of, (mesh) => solverLimitProblem("pastix", mesh) === null);
    const nodes = most((n) => hexes(1000, n));
    expect(nodes).toBe(Math.floor(model.fittedNodes[1] / weight));
    // Mixed: the tetrahedra's nodes as they are, the hexahedra's by their weight.
    const beside = most((n) => ({ order: 2, elements: 100_000, nodes: n + 100_000, hexahedra: { elements: 1000, nodes: n } }));
    expect(beside).toBe(Math.floor((model.fittedNodes[1] - 100_000) / weight));
  });

  it("falls back to SPOOLES only when SPOOLES holds the mesh by its own count", () => {
    const { spooles } = estimatorTable.analyses.linear_static;
    const memoryBytes = estimatorTable.limitMemoryBytes;
    const block17 = mostNodes(block, (mesh) => solverLimitProblem("spooles", mesh, STATIC_RUN, memoryBytes) === null);
    const largest = Math.floor(block17 / spooles.hexahedralNodes.memory);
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
    // The mixed block at 2.5 mm (hexsteps.json): 11.16 GiB with PaStiX, within what it takes by
    // its bodies' nodes; with every node as a hexahedron's, as its older record must be, over it.
    const bodies = (nodes: boolean) => [
      { tag: 1, element: "C3D20" as const, elements: 16_000, ...(nodes ? { nodes: 70_161 } : {}) },
      { tag: 2, element: "C3D10" as const, elements: 73_396, ...(nodes ? { nodes: 106_345 } : {}) },
    ];
    const stored = (nodes: boolean) =>
      meshCounts({ order: 2, elementCount: 89_396, nodeCount: 176_506, quality: { bodies: bodies(nodes) } });
    expect(solverLimitProblem("pastix", stored(true))).toBeNull();
    const older = solverLimitProblem("pastix", stored(false));
    expect(older).toContain(
      "The mesh was made before each body's nodes were recorded, so all its 176,506 nodes are counted as a hexahedron's; generating it again counts it exactly. Generate the mesh again or make it coarser, or choose a solver that takes it:",
    );
    // A mesh of hexahedra alone is counted exactly either way, and says nothing of it.
    const swept = (nodes: boolean) =>
      meshCounts({
        order: 2,
        elementCount: 46_575,
        nodeCount: 198_812,
        quality: { bodies: [{ tag: 1, element: "C3D20" as const, elements: 46_575, ...(nodes ? { nodes: 198_812 } : {}) }] },
      });
    expect(solverLimitProblem("pastix", swept(false))).toBe(solverLimitProblem("pastix", swept(true)));
    expect(solverLimitProblem("pastix", swept(false))).toContain("Make the mesh coarser, or choose");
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
    const nodes = mostNodes((n) => hexes(1000, n), (mesh) => solverLimitProblem("spooles", mesh, modal) === null);
    expect(nodes).toBe(Math.floor(found.fittedNodes[1] / found.hexahedralNodes.memory));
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

  it("is solved with SPOOLES where the setup names no solver, and every other analysis with PaStiX (M22.28)", () => {
    for (const analysis of ["linear_static", "steady_thermal", "thermal_stress"] as const) {
      expect(defaultSolver({ analysis })).toBe("pastix");
      expect(specSolver({ analysis })).toBe("pastix");
    }
    for (const modes of [undefined, null, 1, MAX_MODES]) {
      expect(defaultSolver({ analysis: "modal", modes })).toBe("spooles");
      expect(specSolver({ analysis: "modal", modes })).toBe("spooles");
    }
    // A solver the setup names is the one it gets, also where the checks before a run refuse it.
    for (const solver of SOLVERS) {
      expect(specSolver({ analysis: "modal", solver })).toBe(solver);
      expect(specSolver({ analysis: "linear_static", solver })).toBe(solver);
    }
    // The solver a setup gets without asking is one its analysis can use.
    for (const analysis of ["linear_static", "steady_thermal", "thermal_stress", "modal"] as const) {
      expect(runSolverProblem(defaultSolver({ analysis }), specRunKind({ analysis }))).toBeNull();
    }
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

  it("has a largest size of its own, with the run's modes", () => {
    for (const solver of runSolvers(modal(10))) {
      const most = estimatorTable.analyses.modal[solver as "spooles"]?.fittedNodes[1] ?? 0;
      expect(solverLimitProblem(solver, block(most), modal(10))).toBeNull();
      const problem = solverLimitProblem(solver, block(most + 1), modal(10));
      expect(problem).toContain("for a model like this one with 10 modes, by the memory of the largest model its estimate was measured on.");
      expect(problem).not.toContain("Iterative");
      expect(solverCeilingBytes(solver, modal(100))).toBeGreaterThan(solverCeilingBytes(solver, modal(10)));
      // The ceiling is worked out with the run's own modes: a mesh over it with 100 is over it with
      // one, so its words do not say to ask for fewer, on a machine of any memory.
      for (const memoryBytes of [undefined, 1000 * 2 ** 30]) {
        for (const modes of [1, 10, 100]) expect(solverLimitProblem(solver, block(most + 1), modal(modes), memoryBytes)).toMatch(/ Make the mesh coarser\.$/);
      }
      // A machine's memory takes more nodes with fewer: they are asked for where they would do.
      const small = 6 * 2 ** 30;
      const nodes = mostNodes(block, (mesh) => solverLimitProblem(solver, mesh, modal(1), small) === null);
      expect(solverLimitProblem(solver, block(nodes), modal(100), small)).toContain("Make the mesh coarser, ask for fewer modes");
      expect(solverLimitProblem(solver, block(nodes + 1), modal(100), small)).toMatch(/ Make the mesh coarser\.$/);
    }
  });

  it("leaves a solver that cannot solve it to pre-run validation", () => {
    expect(solverLimitProblem("iterative_cholesky", tets(2, 10_000_000), modal(10))).toBeNull();
    expect(() => estimateMesh(1000, 2, "iterative_cholesky", modal(10))).toThrow("cannot solve a modal analysis");
  });
});

describe("the solver a crashed PaStiX run is solved again with (M12.2, ADR-108)", () => {
  it("is SPOOLES for a model SPOOLES holds on the estimator's machine", () => {
    const memoryBytes = estimatorTable.limitMemoryBytes;
    const most = mostNodes(block, (mesh) => solverLimitProblem("spooles", mesh, STATIC_RUN, memoryBytes) === null);
    expect(most).toBeGreaterThan(estimatorTable.analyses.linear_static.pastix.fittedNodes[1]);
    expect(fallbackSolver("pastix", block(most))).toBe("spooles");
    expect(fallbackSolver("pastix", block(most + 1))).toBeNull();
    expect(fallbackSolver("pastix", tets(2, 1000), { analysis: "steady_thermal" })).toBe("spooles");
  });

  it("is none for the other solvers", () => {
    for (const solver of ["spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      expect(fallbackSolver(solver, tets(2, 1000))).toBeNull();
    }
  });
});

describe("the mesh-size model before Generate (M20.11, ADR-242; M24.39, ADR-412)", () => {
  // A table whose laws are easy to work by hand: tetrahedra 5 per volume term and 2 per area
  // term, hexahedra 1 per volume term; nodes 1.5 and 3 for tetrahedra, 4 and 1 for hexahedra.
  const law = (v: number, a: number, hv: number, ha: number, range: [number, number], hexahedraRange: [number, number]) => ({
    tetrahedraVolume: v,
    tetrahedraArea: a,
    hexahedraVolume: hv,
    hexahedraArea: ha,
    range,
    rangeWithoutGaps: [range[0] / 2, range[1] * 2] as [number, number],
    hexahedraRange,
  });
  const table: EstimatorTable = {
    ...estimatorTable,
    meshSize: {
      source: "a test",
      share: 0.95,
      zones: { nearGap: 1, rim: 0, curveSlope: 0.25 },
      bodyElementLimit: 1_000_000,
      order1: {
        elements: law(5, 2, 0, 0, [0.5, 2], [1, 1]),
        nodes: law(1, 0.5, 0, 0, [0.8, 1.25], [1, 1]),
        meshes: 10,
        fittedElements: [100, 1_000_000],
      },
      order2: {
        elements: law(5, 2, 1, 0, [0.5, 2], [0.4, 3]),
        nodes: law(1.5, 3, 4, 1, [0.8, 1.25], [0.5, 2]),
        meshes: 10,
        fittedElements: [100, 1_000_000],
      },
    },
  };
  const off = { cellsAcross: null, curvatureAngle: null };
  // A 100 mm cube as six 0.01 m^2 faces: at h = 10 mm, V/h^3 = 1000 and A/h^2 = 600.
  const cube = { tag: 1, volume: 1e-3, area: 0.06, swept: false };
  const cubeFaces = Array.from({ length: 6 }, () => ({ area: 0.01, bodies: [1] }));
  /** One body's terms. */
  const one = (...args: Parameters<typeof sizeTerms>) => {
    const [body] = sizeTerms(...args);
    if (body === undefined) throw new Error("no body");
    return body;
  };
  /** A body of tetrahedra whose terms are given. */
  const tetrahedral = (tetrahedraVolume: number, tetrahedraArea: number, tag = 1) => ({
    tag,
    terms: { tetrahedraVolume, tetrahedraArea, hexahedraVolume: 0, hexahedraArea: 0 },
    withoutGaps: null,
  });
  const sweptBody = { tag: 2, terms: { tetrahedraVolume: 0, tetrahedraArea: 0, hexahedraVolume: 1000, hexahedraArea: 600 }, withoutGaps: null };

  it("has a body's volume and its faces' areas over its element size where nothing refines it", () => {
    expect(one([cube], cubeFaces, 0.01, 2, off).terms).toEqual({
      tetrahedraVolume: expect.closeTo(1000, 9),
      tetrahedraArea: expect.closeTo(600, 9),
      hexahedraVolume: 0,
      hexahedraArea: 0,
    });
    // Swept, at second order only.
    expect(one([{ ...cube, swept: true }], cubeFaces, 0.01, 2, off).terms.hexahedraVolume).toBeCloseTo(1000, 9);
    expect(one([{ ...cube, swept: true }], cubeFaces, 0.01, 1, off).terms.tetrahedraVolume).toBeCloseTo(1000, 9);
    // A gap no narrower than the largest element refines nothing.
    const wide = cubeFaces.map((face) => ({ ...face, gap: 0.01 }));
    expect(one([cube], wide, 0.01, 2, { cellsAcross: 1, curvatureAngle: 36 })).toMatchObject({
      terms: { tetrahedraVolume: expect.closeTo(1000, 9) },
      withoutGaps: null,
    });
    expect(() => sizeTerms([cube], cubeFaces, 0, 2, off)).toThrow(/above zero/);
  });

  it("meshes a face beside a narrow gap at the gap, and grows from it into the body", () => {
    // Two 0.01 m^2 faces of the cube with a 1 mm gap beside them, h = 10 mm, growth 0.5: one gap deep
    // at 1 mm, then the size grows by 0.5 per unit of depth to 10 mm at 18 mm further in. With no
    // rim the volume meshed at a size of at most s is 0.02 (0.001 + 2 (s - 0.001)), so the cells are
    // 0.02 x 0.001 / 1e-9 = 20,000, then the integral of 0.04 / s^3 from 1 to 10 mm, which is
    // 0.02 (1e6 - 1e4) = 19,800, then the rest, 1e-3 - 0.02 x 0.019 = 6.2e-4 m^3, at 10 mm: 620.
    const slotted = cubeFaces.map((face, k) => (k < 2 ? { ...face, gap: 0.001 } : face));
    const body = one([cube], slotted, 0.01, 2, { cellsAcross: 1, curvatureAngle: null }, true, table);
    expect(body.terms.tetrahedraVolume / (20_000 + 19_800 + 620)).toBeCloseTo(1, 2);
    expect(body.terms.tetrahedraArea).toBeCloseTo(0.02 / 0.001 ** 2 + 0.04 / 0.01 ** 2, 6);
    // Once the mesh job has left the gaps out the body is as without them.
    expect(body.withoutGaps).toEqual(one([cube], cubeFaces, 0.01, 2, off).terms);
    // Two across: half the gap; no smaller than the minimum size; and not at all without proximity.
    const area = (capture: Parameters<typeof sizeTerms>[4]) => one([cube], slotted, 0.01, 2, capture, true, table).terms.tetrahedraArea;
    expect(area({ cellsAcross: 2, curvatureAngle: null })).toBeCloseTo(0.02 / 0.0005 ** 2 + 400, 6);
    expect(area({ cellsAcross: 1, curvatureAngle: null, minSize: 0.002 })).toBeCloseTo(0.02 / 0.002 ** 2 + 400, 6);
    expect(area(off)).toBeCloseTo(600, 9);
    // A slower growth reaches farther: more elements.
    const slow = one([cube], slotted, 0.01, 2, { cellsAcross: 1, curvatureAngle: null, growthSlope: 0.2 }, true, table);
    expect(slow.terms.tetrahedraVolume).toBeGreaterThan(body.terms.tetrahedraVolume);
  });

  it("never meshes more than the body's own volume", () => {
    // A 100 x 100 x 1 mm plate, its two large faces 1 mm apart: V / gap^3 = 10,000 cells.
    const plate = { tag: 1, volume: 1e-5, area: 0.0204, swept: false };
    const faces = [{ area: 0.01, gap: 0.001, bodies: [1] }, { area: 0.01, gap: 0.001, bodies: [1] }, { area: 0.0004, bodies: [1] }];
    expect(one([plate], faces, 0.005, 2, { cellsAcross: 1, curvatureAngle: null }, true, table).terms.tetrahedraVolume).toBeCloseTo(10_000, 6);
    // Swept, it is divided at the largest element: proximity does not reach a sweep.
    expect(one([{ ...plate, swept: true }], faces, 0.005, 2, { cellsAcross: 1, curvatureAngle: 36 }).terms.hexahedraVolume).toBeCloseTo(1e-5 / 0.005 ** 3, 9);
  });

  it("meshes a curved face at its radius times the angle, swept or not", () => {
    // A 2 mm hole's side at 36 degrees: 1.257 mm.
    const own = (0.002 * 36 * Math.PI) / 180;
    const faces = [...cubeFaces, { area: 0.0004, radius: 0.002, bodies: [1] }];
    const capture = { cellsAcross: null, curvatureAngle: 36 };
    const tetrahedra = one([cube], faces, 0.01, 2, capture).terms;
    expect(tetrahedra.tetrahedraArea).toBeCloseTo(600 + 0.0004 / own ** 2, 6);
    expect(tetrahedra.tetrahedraVolume).toBeGreaterThan(1000);
    expect(one([{ ...cube, swept: true }], faces, 0.01, 2, capture).terms.hexahedraArea).toBeCloseTo(600 + 0.0004 / own ** 2, 6);
  });

  it("takes each face at its body's thickness where the import recorded no gaps", () => {
    // Twice the plate's volume over its area: 0.980 mm.
    const plate = { tag: 1, volume: 1e-5, area: 0.0204, swept: false };
    const t = (2 * 1e-5) / 0.0204;
    const faces = [{ area: 0.0204, bodies: [1] }];
    const capture = { cellsAcross: 1, curvatureAngle: 36 };
    expect(one([plate], faces, 0.005, 2, capture, false).terms.tetrahedraVolume).toBeCloseTo(1e-5 / t ** 3, 6);
    expect(one([plate], faces, 0.005, 2, capture, true).terms.tetrahedraVolume).toBeCloseTo(1e-5 / 0.005 ** 3, 9);
  });

  it("works out the terms fit.py fitted the laws on", () => {
    // Written by worker/tests/test_estimator.py from fit.py's size_features.
    for (const { name, bodies, faces, settings, gaps, terms } of sizeTermCases.cases) {
      const found = sizeTerms(bodies, faces, settings.maxSize, 2, settings, gaps);
      const total = (term: keyof SizeTerms) => found.reduce((sum, body) => sum + body.terms[term], 0);
      for (const term of ["tetrahedraVolume", "tetrahedraArea", "hexahedraVolume", "hexahedraArea"] as const) {
        expect(total(term), `${name}: ${term}`).toBeCloseTo(terms[term], 6);
      }
    }
  });

  it("counts elements and nodes by the law's coefficients, times the range", () => {
    // elements 5 x 1000 + 2 x 600 = 6200: 3100 to 12400; nodes 1.5 x 1000 + 3 x 600 = 3300:
    // 2640 to 4125, written to two figures.
    const body = tetrahedral(1000, 600);
    expect(estimateMeshSize([body], 2, {}, table)).toEqual({
      elements: { low: 3100, high: 12_000 },
      nodes: { low: 2600, high: 4100 },
      hexahedra: { elements: { low: 0, high: 0 }, nodes: { low: 0, high: 0 } },
      middle: { elements: 6200, nodes: 3300, hexahedra: { elements: 0, nodes: 0 } },
      extrapolated: false,
    });
    // Swept, by its own range: elements 1 x 1000, 400 to 3000; nodes 4 x 1000 + 600, 2300 to 9200.
    expect(estimateMeshSize([sweptBody], 2, {}, table)).toEqual({
      elements: { low: 400, high: 3000 },
      nodes: { low: 2300, high: 9200 },
      hexahedra: { elements: { low: 400, high: 3000 }, nodes: { low: 2300, high: 9200 } },
      middle: { elements: 1000, nodes: 4600, hexahedra: { elements: 1000, nodes: 4600 } },
      extrapolated: false,
    });
    // Both (M20.50): each by its own range, 3100 + 400 to 12400 + 3000.
    const both = estimateMeshSize([body, sweptBody], 2, {}, table);
    expect(both.elements).toEqual({ low: 3500, high: 15_000 });
    expect(both.nodes).toEqual({ low: 4900, high: 13_000 });
    // First order: nodes 1 x 1000 + 0.5 x 600 = 1300, 1040 to 1625.
    expect(estimateMeshSize([body], 1, {}, table).nodes).toEqual({ low: 1000, high: 1600 });
    expect(sizeLaw(table.meshSize.order2.elements, body.terms)).toBe(6200);
    // What local sizes and regions add: 200 cells more, 7200.
    expect(estimateMeshSize([body], 2, { cells: 200 }, table).middle.elements).toBe(7200);
    // Without the import's gaps the range is the wider one.
    expect(estimateMeshSize([body], 2, { gapsKnown: false }, table).elements).toEqual({ low: 1600, high: 25_000 });
  });

  it("holds a body to what the engine makes in one, its gaps left out past it", () => {
    const near = { tetrahedraVolume: 140_000, tetrahedraArea: 0, hexahedraVolume: 0, hexahedraArea: 0 };
    const bare = { ...near, tetrahedraVolume: 20_000 };
    // 700,000 expected, 1,400,000 at the high end: the gaps may be left out, which gives 100,000.
    // So 50,000 to 1,000,000 with 700,000 in the middle, which still has them.
    const may = estimateMeshSize([{ tag: 1, terms: near, withoutGaps: bare }], 2, {}, table);
    expect(may.elements).toEqual({ low: 50_000, high: 1_000_000 });
    expect(may.middle.elements).toBe(700_000);
    // The nodes of the high end are of the same share: 1.5 x 140,000 x 1.25 x 1,000,000 / 1,400,000.
    expect(may.nodes.high).toBe(roughCount((1.5 * 140_000 * 1.25) / 1.4));
    // 2,000,000 expected: they will be.
    const will = estimateMeshSize([{ tag: 1, terms: { ...near, tetrahedraVolume: 400_000 }, withoutGaps: bare }], 2, {}, table);
    expect(will.elements).toEqual({ low: 50_000, high: 1_000_000 });
    expect(will.middle.elements).toBe(100_000);
    // A body with no gaps is not made at all past the limit, and is counted whole.
    expect(estimateMeshSize([tetrahedral(400_000, 0)], 2, {}, table).elements).toEqual({ low: 1_000_000, high: 4_000_000 });
  });

  it("says when the count is outside what the model was fitted on", () => {
    expect(estimateMeshSize([tetrahedral(8e6, 0)], 2, {}, table).extrapolated).toBe(true);
  });

  it("is the estimator file's own model by default", () => {
    const { order2 } = estimatorTable.meshSize;
    const fitted = order2.elements.tetrahedraVolume * 1000 + order2.elements.tetrahedraArea * 600;
    const estimate = estimateMeshSize([tetrahedral(1000, 600)], 2);
    expect(estimate.elements.low).toBe(roughCount(fitted * order2.elements.range[0]));
    expect(estimate.elements.high).toBe(roughCount(fitted * order2.elements.range[1]));
    expect(estimate.middle.elements).toBeCloseTo(fitted, 9);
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

describe("a count in words (M23.2a, ADR-368)", () => {
  it("rounds a count down to two significant figures", () => {
    expect(roughCountDown(0)).toBe(0);
    expect(roughCountDown(0.6)).toBe(0);
    expect(roughCountDown(87)).toBe(87);
    expect(roughCountDown(48_765)).toBe(48_000);
    expect(roughCountDown(149_999)).toBe(140_000);
  });
});
