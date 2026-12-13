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
  maxElements,
  memoryFits,
  MAX_MODES,
  powerLaw,
  type RunKind,
  roughCount,
  runSolverProblem,
  runSolvers,
  SOLVERS,
  STATIC_RUN,
  sizeLaw,
  sizeTerms,
  solveBands,
  specRunKind,
} from "../src/estimator";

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
    expect(elementLimitProblem("pastix", 2, maxElements("pastix", 2))).toBeNull();
  });

  it("refuses one element more, saying what to do", () => {
    const limit = maxElements("pastix", 2);
    const problem = elementLimitProblem("pastix", 2, limit + 1);
    expect(problem).toContain(`more than the ${limit.toLocaleString("en-US")} PaStiX can solve on a 17 GB machine`);
    // A structural run may not use 4-node elements (M20.13a), so only a thermal one is told to.
    expect(problem).not.toContain("4-node");
    expect(problem).toContain(`SPOOLES (up to ${maxElements("spooles", 2).toLocaleString("en-US")})`);
    const thermal = { ...STATIC_RUN, analysis: "steady_thermal" as const };
    const thermalLimit = maxElements("pastix", 2, thermal);
    expect(elementLimitProblem("pastix", 2, thermalLimit + 1, thermal)).toContain("use 4-node elements");
  });

  it("offers no solver when none takes the mesh", () => {
    const problem = elementLimitProblem("pastix", 1, 10_000_000);
    expect(problem).not.toContain("choose a solver");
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
      expect(elementLimitProblem(solver, 2, limit, modal(10))).toBeNull();
      const problem = elementLimitProblem(solver, 2, limit + 1, modal(10));
      expect(problem).toContain(`in a modal analysis of up to ${MAX_MODES} modes`);
      expect(problem).not.toContain("Iterative");
    }
  });

  it("leaves a solver that cannot solve it to pre-run validation", () => {
    expect(elementLimitProblem("iterative_cholesky", 2, 10_000_000, modal(10))).toBeNull();
    expect(() => estimateMesh(1000, 2, "iterative_cholesky", modal(10))).toThrow("cannot solve a modal analysis");
  });
});

describe("the solver a crashed PaStiX run is solved again with (M12.2, ADR-108)", () => {
  it("is SPOOLES within SPOOLES's element limit", () => {
    expect(fallbackSolver("pastix", 2, maxElements("pastix", 2))).toBe("spooles");
    expect(fallbackSolver("pastix", 1, maxElements("spooles", 1))).toBe("spooles");
    expect(fallbackSolver("pastix", 1, maxElements("spooles", 1) + 1)).toBeNull();
    expect(fallbackSolver("pastix", 2, 1000, { analysis: "steady_thermal" })).toBe("spooles");
  });

  it("is none for the other solvers", () => {
    for (const solver of ["spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      expect(fallbackSolver(solver, 2, 1000)).toBeNull();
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
      extrapolated: false,
    });
    // Swept: elements 1 x 1000 = 1000, 500 to 2000; nodes 4 x 1000 + 1 x 600 = 4600, 3680 to 5750.
    const swept = { tetrahedraVolume: 0, tetrahedraArea: 0, hexahedraVolume: 1000, hexahedraArea: 600 };
    expect(estimateMeshSize(swept, 2, table)).toEqual({
      elements: { low: 500, high: 2000 },
      nodes: { low: 3700, high: 5800 },
      extrapolated: false,
    });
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
