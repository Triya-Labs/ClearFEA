// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimate card of SPEC 4.6 (M20.11, ADR-242; ADR-210 reading 11): before Generate, from the
// mesh settings and the preparation's bodies by the estimator file's mesh-size model; before Run,
// from the mesh's own counts; after a run, the estimate against what the run used. Every figure
// is worked by hand from packages/spec/estimator.json.

import {
  emptySimulationSpec,
  estimateMesh,
  estimatorTable,
  memoryFits,
  meshJobBands,
  type MeshSettings,
  type RunEstimate,
  type RunView,
  roughCount,
  type Topology,
} from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { duration, memory } from "../src/billing/estimate";
import { command } from "../src/commands/registry";
import { ActualAgainstEstimate, band, countRange, GenerateEstimate } from "../src/setup/EstimateCard";
import { helpUrl } from "../src/setup/help";
import { MeshPanel } from "../src/setup/MeshPanel";
import { SimulationControlPanel } from "../src/setup/RunPanel";
import { finenessMaximum } from "../src/setup/meshControls";
import {
  beforeGenerate,
  gradedZone,
  growthSlope,
  settingsMaximum,
  sizeCapture,
  sizedBodies,
  zoneCells,
} from "../src/setup/useEstimate";

afterEach(cleanup);

const mm = (value: number) => ({ value, unit: "mm" });
const { order1, order2 } = estimatorTable.meshSize;

/**
 * A 100 mm cube (body 1, one-to-one) beside a 100 x 100 x 50 mm block that does not sweep (body
 * 2); six faces each, areas in square metres.
 */
const TOPOLOGY = {
  version: 1,
  size: 0.2,
  bbox: [0, 0, 0, 0.2, 0.1, 0.1],
  gapReach: 0.02,
  bodies: [
    { tag: 1, volume: 1e-3, faces: [1, 2, 3, 4, 5, 6], sweep: { class: "one_to_one", analysed: true, summary: "one-to-one along Z", axis: [0, 0, 1], reason: null } },
    { tag: 2, volume: 5e-4, faces: [7, 8, 9, 10, 11, 12], sweep: { class: "none", analysed: true, summary: "not sweepable", axis: null, reason: null } },
  ],
  faces: [
    ...[1, 2, 3, 4, 5, 6].map((tag) => ({ tag, area: 0.01, bodies: [1] })),
    ...[7, 8].map((tag) => ({ tag, area: 0.01, bodies: [2] })),
    ...[9, 10, 11, 12].map((tag) => ({ tag, area: 0.005, bodies: [2] })),
  ],
  edges: [{ tag: 1, length: 0.1, faces: [1, 2] }],
} as unknown as Topology;

/** A mesh with a 10 mm largest element entered: the cube's V/h^3 is 1000 and A/h^2 600. */
const TEN_MM: MeshSettings = { size: mm(10), order: 2, local: [] };

/** fitted x range, rounded as the card rounds. */
const ends = (fitted: number, range: number[]) => ({ low: roughCount(fitted * (range[0] ?? 0)), high: roughCount(fitted * (range[1] ?? 0)) });

describe("what the range is made from", () => {
  it("is each body's volume, the area of its faces, and whether it is swept", () => {
    expect(sizedBodies(TEN_MM, TOPOLOGY)).toEqual([
      { tag: 1, volume: 1e-3, area: expect.closeTo(0.06, 12), swept: false },
      { tag: 2, volume: 5e-4, area: expect.closeTo(0.04, 12), swept: false },
    ]);
    // Automatic sweeps the one-to-one body at second order only; a body's own choice wins.
    const automatic: MeshSettings = { ...TEN_MM, method: "automatic" };
    expect(sizedBodies(automatic, TOPOLOGY).map((b) => b.swept)).toEqual([true, false]);
    expect(sizedBodies({ ...automatic, order: 1 }, TOPOLOGY).map((b) => b.swept)).toEqual([false, false]);
    const own: MeshSettings = { ...automatic, bodyMethods: [{ id: "method-1", name: "Tets", tags: [1], method: "tetrahedra" }] };
    expect(sizedBodies(own, TOPOLOGY).map((b) => b.swept)).toEqual([false, false]);
    // A body that asks to be swept but does not sweep gets tetrahedra.
    const asked: MeshSettings = { ...TEN_MM, bodyMethods: [{ id: "method-1", name: "Hex", tags: [1, 2], method: "swept" }] };
    expect(sizedBodies(asked, TOPOLOGY).map((b) => b.swept)).toEqual([true, false]);
  });

  it("keeps a body that shares a face with another as tetrahedra, as the mesh job does (M20.6b)", () => {
    // Body 2 made one-to-one too, and face 6 shared by both bodies: neither is swept.
    const shared = {
      ...TOPOLOGY,
      bodies: TOPOLOGY.bodies.map((body) => ({ ...body, sweep: TOPOLOGY.bodies[0]?.sweep ?? null })),
      faces: TOPOLOGY.faces.map((face) => (face.tag === 6 ? { ...face, bodies: [1, 2] } : face)),
    } as Topology;
    const automatic: MeshSettings = { ...TEN_MM, method: "automatic" };
    expect(sizedBodies(automatic, { ...shared, faces: TOPOLOGY.faces }).map((b) => b.swept)).toEqual([true, true]);
    expect(sizedBodies(automatic, shared).map((b) => b.swept)).toEqual([false, false]);
  });

  it("counts a stacked, revolved or blocks body as swept, a blocks body only with Blocks on and no end face picked (M20.8b, M20.8c)", () => {
    const automatic: MeshSettings = { ...TEN_MM, method: "automatic" };
    const as = (kind: string) =>
      ({
        ...TOPOLOGY,
        bodies: TOPOLOGY.bodies.map((body) => (body.tag === 2 ? { ...body, sweep: { class: kind, analysed: true, summary: kind, axis: [0, 0, 1], reason: null } } : body)),
      }) as Topology;
    expect(sizedBodies(automatic, as("stacked")).map((b) => b.swept)).toEqual([true, true]);
    expect(sizedBodies(automatic, as("revolve")).map((b) => b.swept)).toEqual([true, true]);
    expect(sizedBodies(automatic, as("blocks")).map((b) => b.swept)).toEqual([true, true]);
    expect(sizedBodies({ ...automatic, blocks: false }, as("blocks")).map((b) => b.swept)).toEqual([true, false]);
    // Blocks off leaves the other kinds swept.
    expect(sizedBodies({ ...automatic, blocks: false }, as("stacked")).map((b) => b.swept)).toEqual([true, true]);
    // Blocks have no end faces: a body whose own method picks one gets tetrahedra.
    const ends: MeshSettings = { ...automatic, bodyMethods: [{ id: "method-1", name: "Hex", tags: [2], method: "swept", source: 9 }] };
    expect(sizedBodies(ends, as("blocks")).map((b) => b.swept)).toEqual([true, false]);
    expect(sizedBodies(ends, as("stacked")).map((b) => b.swept)).toEqual([true, true]);
  });

  it("follows proximity and curvature capture, the minimum size and the growth as the worker sets them", () => {
    const captured = (mesh: MeshSettings, maxSize = 0.008) => sizeCapture(mesh, TOPOLOGY, maxSize);
    // Without the sizing set: neither.
    expect(captured(TEN_MM)).toEqual({ cellsAcross: null, curvatureAngle: null });
    // Fineness 5, second order: one across, 36 x 2^(1 - 1) = 36 degrees; first order 18. The
    // minimum is a twentieth of the largest, and the size grows by half its distance from a gap.
    const five: MeshSettings = { size: null, order: 2, local: [], sizing: { preset: "mechanical", fineness: 5 } };
    expect(captured(five)).toEqual({ cellsAcross: 1, curvatureAngle: 36, minSize: expect.closeTo(0.0004, 12), growthSlope: 0.5 });
    expect(captured({ ...five, order: 1 }).curvatureAngle).toBe(18);
    // Fineness 10: 36 x 2^-1 = 18; Nonlinear halves it again; an entered maximum is not scaled.
    const ten = captured({ ...five, sizing: { preset: "mechanical", fineness: 10 } });
    expect(ten.curvatureAngle).toBeCloseTo(18, 12);
    expect(ten.minSize).toBeCloseTo(0.0002, 12);
    const nonlinear = captured({ ...five, sizing: { preset: "nonlinear", fineness: 10 } });
    expect(nonlinear.curvatureAngle).toBeCloseTo(9, 12);
    expect(nonlinear.minSize).toBeCloseTo(0.0001, 12);
    expect(nonlinear.growthSlope).toBeCloseTo(0.2, 12);
    const entered = captured({ ...five, size: mm(4), sizing: { preset: "mechanical", fineness: 10 } }, 0.004);
    expect(entered.curvatureAngle).toBe(36);
    expect(entered.minSize).toBeCloseTo(0.0002, 12);
    // Fineness 1 on first order: 18 x 2^0.8 = 31.3; custom takes its own angle and minimum, no
    // larger than the largest element and no smaller than a millionth of the model; off is off.
    expect(captured({ ...five, order: 1, sizing: { preset: "mechanical", fineness: 1 } }).curvatureAngle).toBeCloseTo(18 * 2 ** 0.8, 12);
    const custom = (minSize: number) => captured({ ...five, sizing: { preset: "custom", fineness: 5, curvatureAngle: 12, minSize: mm(minSize) } });
    expect(custom(0.1)).toMatchObject({ curvatureAngle: 12, minSize: expect.closeTo(0.0001, 12) });
    expect(custom(50).minSize).toBeCloseTo(0.008, 12);
    expect(custom(1e-6).minSize).toBeCloseTo(0.2e-6, 12);
    expect(captured({ ...five, sizing: { preset: "mechanical", fineness: 5, curvature: false, proximity: false } })).toMatchObject({
      cellsAcross: null,
      curvatureAngle: null,
    });
    expect(captured({ ...five, sizing: { preset: "mechanical", fineness: 5, cellsAcross: 3 } }).cellsAcross).toBe(3);
  });

  it("takes the largest element entered, else fineness's share of the diagonal", () => {
    expect(settingsMaximum(TEN_MM, TOPOLOGY)).toBeCloseTo(0.01, 15);
    const fineness: MeshSettings = { size: null, order: 2, local: [], sizing: { preset: "mechanical", fineness: 5 } };
    expect(settingsMaximum(fineness, TOPOLOGY)).toBe(finenessMaximum(5, TOPOLOGY));
    expect(settingsMaximum({ size: null }, TOPOLOGY)).toBeNull();
  });

  it("counts a body's own size and a region by their volumes at their size", () => {
    // Body 2 at 5 mm: 5e-4 x (1 / 0.005^3 - 1 / 0.01^3) = 5e-4 x 7e6 = 3500 cells.
    const body: MeshSettings = { ...TEN_MM, local: [{ id: "local-1", name: "B", scope: "bodies", tags: [2], size: mm(5) }] };
    expect(zoneCells(body, TOPOLOGY, 0.01).cells).toBeCloseTo(3500, 6);
    // A 20 mm box at 2 mm: 8e-6 x (1 / 8e-9 - 1 / 1e-6) = 1000 - 8 = 992 cells.
    const box: MeshSettings = {
      ...TEN_MM,
      regions: [{ id: "region-1", name: "Box", shape: "box", centre: { x: mm(0), y: mm(0), z: mm(0) }, extents: { x: mm(20), y: mm(20), z: mm(20) }, size: mm(2) }],
    };
    expect(zoneCells(box, TOPOLOGY, 0.01).cells).toBeCloseTo(992, 6);
    // A size no smaller than the largest element adds nothing.
    expect(zoneCells({ ...TEN_MM, local: [{ id: "local-1", name: "B", scope: "bodies", tags: [2], size: mm(10) }] }, TOPOLOGY, 0.01).cells).toBe(0);
  });

  it("grades a face's or an edge's zone from the local size to the largest element", () => {
    // spread 1 (a unit area), local 1, size 2, slope 1: the integral of 1 / (1 + d)^3 - 1 / 8 over
    // d from 0 to 1 is (1 - 1/4) / 2 - 1/8 = 0.25.
    expect(gradedZone(2, 1, 1, () => 1)).toBeCloseTo(0.25, 4);
    expect(gradedZone(2, 2, 1, () => 1)).toBe(0);
    expect(growthSlope({})).toBe(0.2);
    expect(growthSlope({ sizing: { preset: "mechanical", fineness: 5 } })).toBe(0.5);
    expect(growthSlope({ sizing: { preset: "nonlinear", fineness: 5 } })).toBeCloseTo(0.2, 12);
    expect(growthSlope({ sizing: { preset: "custom", fineness: 5, growth: 1.3 } })).toBeCloseTo(0.3, 12);
  });

  it("names the settings it does not count", () => {
    const mesh: MeshSettings = {
      ...TEN_MM,
      divisions: [{ id: "divisions-1", name: "D", tags: [1], count: 20 }],
      gaps: [
        { id: "gap-1", name: "G", faces: [1, 7], cellsAcross: 3 },
        { id: "gap-2", name: "G2", faces: [2, 8], cellsAcross: 3 },
      ],
    } as unknown as MeshSettings;
    expect(zoneCells(mesh, TOPOLOGY, 0.01).notCounted).toEqual(["1 edge division", "2 gap refinements"]);
  });
});

describe("the card before Generate", () => {
  it("gives the element and node range, the degrees of freedom and the solve's bands, worked by hand", () => {
    const estimate = beforeGenerate(TEN_MM, TOPOLOGY, "pastix", { analysis: "linear_static" });
    expect(estimate).not.toBeNull();
    if (estimate === null) return;
    // Both bodies are tetrahedra: V/h^3 = 1000 + 500 = 1500, A/h^2 = 600 + 400 = 1000.
    const elements = order2.elements.tetrahedraVolume * 1500 + order2.elements.tetrahedraArea * 1000;
    const nodes = order2.nodes.tetrahedraVolume * 1500 + order2.nodes.tetrahedraArea * 1000;
    expect(estimate.size.elements).toEqual(ends(elements, order2.elements.range));
    expect(estimate.size.nodes).toEqual(ends(nodes, order2.nodes.range));
    const nodeEnds = ends(nodes, order2.nodes.range);
    expect(estimate.dofs).toEqual({ low: roughCount(3 * nodeEnds.low), high: roughCount(3 * nodeEnds.high) });
    const low = estimateMesh(nodeEnds.low, 2, "pastix");
    const high = estimateMesh(nodeEnds.high, 2, "pastix");
    expect(estimate.bands).toEqual({
      memoryBytes: { low: low.memoryBytes, high: high.memoryBytes },
      seconds: { low: low.seconds, high: high.seconds },
      extrapolated: false,
    });
    expect(estimate.problem).toBeNull();

    render(<GenerateEstimate estimate={estimate} />);
    const card = screen.getByTestId("estimate-before-generate");
    expect(within(card).getByTestId("estimate-elements").textContent).toContain(countRange(estimate.size.elements));
    expect(within(card).getByTestId("estimate-nodes").textContent).toBe(countRange(estimate.size.nodes));
    expect(card.textContent).toContain(`Degrees of freedom${countRange(estimate.dofs)}`);
    expect(card.textContent).toContain(`${band({ low: low.memoryBytes, high: high.memoryBytes }, memory)} at its peak`);
    // The mesh job's own time (M23.3b, ADR-381), from the estimator's mesh job laws at each end.
    const meshing = meshJobBands(estimate.size, 2);
    expect(estimate.meshing).toEqual(meshing);
    expect(meshing.seconds.low).toBeLessThanOrEqual(meshing.seconds.high);
    expect(within(card).getByTestId("estimate-time").textContent).toBe(
      `meshing ${band(meshing.seconds, duration)}; solving ${band({ low: low.seconds, high: high.seconds }, duration)}`,
    );
    expect(within(card).getByTestId("estimate-solver-time").textContent).toBe(band({ low: low.seconds, high: high.seconds }, duration));
    // The link to the manual is behind the group's ? mark.
    fireEvent.click(within(card).getByRole("button", { name: "Help on Estimate", hidden: true }));
    expect(document.querySelector('a[data-help="estimate"]')?.getAttribute("href")).toBe(helpUrl("estimate"));
  });

  it("counts a swept body by the hexahedra's coefficients and says so", () => {
    const estimate = beforeGenerate({ ...TEN_MM, method: "automatic" }, TOPOLOGY, "pastix", { analysis: "linear_static" });
    if (estimate === null) throw new Error("no estimate");
    // Each kind of element by its own range (M24.39).
    const tetrahedra = order2.elements.tetrahedraVolume * 500 + order2.elements.tetrahedraArea * 400;
    const hexahedra = order2.elements.hexahedraVolume * 1000 + order2.elements.hexahedraArea * 600;
    const end = (k: 0 | 1) => roughCount(tetrahedra * order2.elements.range[k] + hexahedra * order2.elements.hexahedraRange[k]);
    expect(estimate.size.elements).toEqual({ low: end(0), high: end(1) });
    expect(estimate.swept).toBe(1);
    render(<GenerateEstimate estimate={estimate} />);
    expect(screen.getByTestId("estimate-before-generate").textContent).toContain("One body is counted as swept into hexahedra");
  });

  it("counts a swept body's nodes by what a hexahedral node needs, in the bands and against the limit (M20.50)", () => {
    const estimate = beforeGenerate({ ...TEN_MM, method: "automatic" }, TOPOLOGY, "pastix", { analysis: "linear_static" });
    if (estimate === null) throw new Error("no estimate");
    // The cube is swept: the hexahedral terms alone, V/h^3 = 1000 and A/h^2 = 600.
    const hexNodes = order2.nodes.hexahedraVolume * 1000 + order2.nodes.hexahedraArea * 600;
    const hexEnds = ends(hexNodes, order2.nodes.hexahedraRange);
    expect(estimate.size.hexahedra.nodes).toEqual(hexEnds);
    const low = estimateMesh({ nodes: estimate.size.nodes.low, hexahedralNodes: hexEnds.low }, 2, "pastix");
    const high = estimateMesh({ nodes: estimate.size.nodes.high, hexahedralNodes: hexEnds.high }, 2, "pastix");
    expect(estimate.bands?.memoryBytes).toEqual({ low: low.memoryBytes, high: high.memoryBytes });
    expect(low.memoryBytes).toBeGreaterThan(estimateMesh(estimate.size.nodes.low, 2, "pastix").memoryBytes);

    // Finer and finer until the low end of the swept mesh is more than PaStiX holds on the
    // estimator's machine, by what its hexahedral nodes need, while as many nodes of tetrahedra
    // would not be: said before Generate to be too large to run.
    const { limitMemoryBytes } = estimatorTable;
    let refused: ReturnType<typeof beforeGenerate> = null;
    for (let size = 10; size > 0.3 && refused === null; size *= 0.97) {
      const swept = beforeGenerate({ ...TEN_MM, size: mm(size), method: "automatic" }, TOPOLOGY, "pastix", { analysis: "linear_static" });
      if (swept !== null && swept.room?.level === "over") refused = swept;
    }
    if (refused === null) throw new Error("no size is refused");
    const { nodes, hexahedra } = refused.size;
    const fits = (hexahedralNodes: number) => memoryFits(estimateMesh({ nodes: nodes.low, hexahedralNodes }, 2, "pastix").memoryBytes, limitMemoryBytes);
    expect(fits(hexahedra.nodes.low)).toBe(false);
    expect(fits(0)).toBe(true);
    expect(refused.room?.words).toMatch(
      /^This mesh would be too large to run on a 17 GB machine: at least about [\d,]+ degrees of freedom, where PaStiX takes about [\d,]+ for a model like this one\. /,
    );
    expect(refused.bands).toBeNull();
  });

  it("uses the first order's laws and one unknown per node in a thermal run", () => {
    const estimate = beforeGenerate({ ...TEN_MM, order: 1 }, TOPOLOGY, "pastix", { analysis: "steady_thermal" });
    if (estimate === null) throw new Error("no estimate");
    const nodes = order1.nodes.tetrahedraVolume * 1500 + order1.nodes.tetrahedraArea * 1000;
    const nodeEnds = ends(nodes, order1.nodes.range);
    expect(estimate.size.nodes).toEqual(nodeEnds);
    expect(estimate.dofs).toEqual({ low: roughCount(nodeEnds.low), high: roughCount(nodeEnds.high) });
  });

  it("says when even the low end is too large to run, and when no solver band can be given", () => {
    // At 1 mm the cube and block have about a thousand times the elements of 10 mm.
    const fine = beforeGenerate({ ...TEN_MM, size: mm(1) }, TOPOLOGY, "pastix", { analysis: "linear_static" });
    if (fine === null) throw new Error("no estimate");
    expect(memoryFits(estimateMesh(fine.size.nodes.low, 2, "pastix").memoryBytes, estimatorTable.limitMemoryBytes)).toBe(false);
    expect(fine.problem).toBeNull();
    // The server's largest run is not known here: the estimator's own machine, in its own words.
    expect(fine.room?.level).toBe("over");
    expect(fine.room?.words).toMatch(
      /^This mesh would be too large to run on a 17 GB machine: at least about [\d,]+ degrees of freedom, where PaStiX takes about 650,000 for a model like this one\. A global size of [\d.]+ mm would give about [\d,]+ elements, which should fit\.$/,
    );
    // A run that would be refused has no memory or time band.
    expect(fine.bands).toBeNull();
    const modal = beforeGenerate(TEN_MM, TOPOLOGY, "iterative_cholesky", { analysis: "modal", modes: 10 });
    expect(modal?.bands).toBeNull();
    expect(modal?.problem).toContain("cannot solve a modal analysis");
    expect(modal?.room).toBeNull();
    render(<GenerateEstimate estimate={fine} />);
    expect(screen.getByRole("note", { name: "Size for a run" }).textContent).toBe(fine.room?.words);
    // The meshing time stands without the solve's (M23.3b): the mesh is made whatever the solver.
    expect(screen.getByTestId("estimate-time").textContent).toBe(`meshing ${band(meshJobBands(fine.size, 2).seconds, duration)}`);
  });

  it("says the range is less certain when only the mesh job's laws are past what they were measured on", () => {
    const estimate = beforeGenerate(TEN_MM, TOPOLOGY, "pastix", { analysis: "linear_static" });
    if (estimate === null) throw new Error("no estimate");
    const less = "The mesh is larger than any the estimate was measured on";
    render(<GenerateEstimate estimate={estimate} />);
    expect(screen.getByTestId("estimate-before-generate").textContent).not.toContain(less);
    cleanup();
    // The mesh-size model and the solve within what they were measured on, the mesh job past it:
    // the meshing time is said to be less certain too (M23.3b, ADR-381).
    const meshing = { ...estimate.meshing, extrapolated: true };
    render(<GenerateEstimate estimate={{ ...estimate, meshing }} />);
    expect(screen.getByTestId("estimate-before-generate").textContent).toContain(less);
  });

  it("cautions while only the high end is above the limit, until the mesh's own count is known", () => {
    // Finer and finer until the range straddles what PaStiX holds on the estimator's machine.
    const fits = (nodes: number) => memoryFits(estimateMesh(nodes, 2, "pastix").memoryBytes, estimatorTable.limitMemoryBytes);
    let straddling: ReturnType<typeof beforeGenerate> = null;
    for (let size = 10; size > 0.5 && straddling === null; size *= 0.95) {
      const estimate = beforeGenerate({ ...TEN_MM, size: mm(size) }, TOPOLOGY, "pastix", { analysis: "linear_static" });
      if (estimate !== null && fits(estimate.size.nodes.low) && !fits(estimate.size.nodes.high)) straddling = estimate;
    }
    if (straddling === null) throw new Error("no size straddles the limit");
    expect(straddling.problem).toBeNull();
    expect(straddling.bands).not.toBeNull();
    expect(straddling.room).toEqual({
      level: "may",
      words:
        "This mesh should be small enough to run on a 17 GB machine, but it may come out too large: about 340,000 degrees of freedom expected, up to about 720,000, where PaStiX takes about 650,000 for a model like this one.",
      coarser: null,
    });
    const { unmount } = render(<GenerateEstimate estimate={straddling} />);
    expect(screen.getByRole("note").textContent).toContain("it may come out too large");
    unmount();
    render(<GenerateEstimate estimate={straddling} mesh={{ elements: 90_000, nodes: 130_000 }} />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("is nothing while the settings give no largest element", () => {
    expect(beforeGenerate({ size: null, order: 2, local: [] }, TOPOLOGY, "pastix", { analysis: "linear_static" })).toBeNull();
  });

  it("stands in the mesh's panel before Generate, with the mesh's own counts once it is made", () => {
    const spec = { ...emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY), mesh: TEN_MM };
    const estimate = beforeGenerate(TEN_MM, TOPOLOGY, "pastix", { analysis: "linear_static" });
    const mesh = {
      id: "m1",
      geometryId: "g1",
      size: mm(10),
      order: 2 as const,
      local: [],
      status: "ready" as const,
      problem: null,
      nodeCount: 9876,
      elementCount: 5432,
      quality: null,
      edgesKept: true,
      createdAt: "2026-12-12T12:00:00.000Z",
    };
    render(
      <MeshPanel
        spec={spec}
        status={undefined}
        mesh={mesh}
        storable
        requesting={false}
        onChange={vi.fn()}
        onGenerate={vi.fn()}
        onAddLocal={vi.fn()}
        estimate={estimate}
      />,
    );
    const card = screen.getByTestId("estimate-before-generate");
    expect(within(card).getByTestId("estimate-elements").textContent).toContain("this mesh: 5,432");
    expect(within(card).getByTestId("estimate-nodes").textContent).toContain("this mesh: 9,876");
  });
});

describe("the card before Run", () => {
  const estimate: RunEstimate = {
    estimator: estimatorTable.version,
    nodes: 47_100,
    memoryBytes: 412 * 2 ** 20,
    seconds: 9,
    extrapolated: false,
    sizes: [],
    recommended: null,
    solver: "pastix",
    analysis: "linear_static",
  };
  const panel = (state: Parameters<typeof SimulationControlPanel>[0]["estimate"], before = beforeGenerate(TEN_MM, TOPOLOGY, "pastix", { analysis: "linear_static" })) =>
    render(
      <SimulationControlPanel
        currentSpec={{ ...emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY), mesh: TEN_MM }}
        meshName="Mesh 1"
        hasRun={false}
        solving={false}
        blockers={[]}
        onOpen={vi.fn()}
        estimate={state}
        beforeGenerate={before}
        meshElements={31_716}
        solver="pastix"
        meshOrder={2}
        onSolverChange={vi.fn()}
        requesting={false}
        onRun={vi.fn()}
      />,
    );

  it("gives the mesh's own counts, its degrees of freedom, memory and time", () => {
    panel({ kind: "loaded", estimate });
    const facts = screen.getByTestId("estimate-before-run");
    // The mesh's elements are the Mesh row's, its nodes the Estimate group's ? mark's (M25.6).
    expect(screen.getByTestId("run-mesh").textContent).toBe("Mesh 1 · 31,716 elements");
    expect(screen.getByRole("group", { name: "Estimate" }).parentElement?.textContent).toContain("47,100 nodes");
    expect(facts.textContent).toContain("Degrees of freedom141,300");
    expect(facts.textContent).toContain("at its peak.about 410 MiB");
    expect(facts.textContent).toContain("About 410 MiB at its peak.");
    expect(within(facts).getByTestId("estimate-solver-time").textContent).toBe("about 9 s");
    expect(screen.queryByTestId("estimate-before-generate")).toBeNull();
  });

  it("shows the range from the settings while the mesh is not made yet", () => {
    panel({ kind: "none" });
    expect(screen.getByTestId("estimate-before-generate")).toBeTruthy();
    // Its own name, so the card before Run (named "Estimate") is never taken for it.
    expect(screen.getByRole("region", { name: "Estimate before the mesh is made" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    cleanup();
    panel({ kind: "none" }, null);
    expect(screen.queryByTestId("estimate-before-generate")).toBeNull();
  });
});

describe("the card after a run", () => {
  const finished = (usage: RunView["usage"]): Pick<RunView, "estimate" | "usage" | "status"> => ({
    status: "succeeded",
    usage,
    estimate: {
      estimator: 7,
      nodes: 47_100,
      memoryBytes: 410 * 2 ** 20,
      seconds: 9,
      extrapolated: false,
      sizes: [],
      recommended: null,
    },
  });

  it("sets the solver time and the peak memory against their estimates, with the ratio of each", () => {
    render(<ActualAgainstEstimate run={finished({ seconds: 12, counted: true, peakMemoryBytes: 300 * 2 ** 20 })} />);
    const card = screen.getByTestId("estimate-against-actual");
    // 12 / 9 = 1.33 and 300 / 410 = 0.732, to two figures.
    expect(within(card).getByTestId("time-ratio").textContent).toBe("1.3 ×");
    expect(within(card).getByTestId("memory-ratio").textContent).toBe("0.73 ×");
    expect(card.textContent).toContain("Solver time9 s12 s");
    expect(card.textContent).toContain("Peak memory410 MiB300 MiB");
    // The estimator's version is a developer's figure (ADR-357 item 8, M25.6).
    expect(card.textContent).not.toContain("estimator version");
    cleanup();
    render(<ActualAgainstEstimate run={finished({ seconds: 12, counted: true, peakMemoryBytes: 300 * 2 ** 20 })} developer />);
    expect(screen.getByTestId("estimate-against-actual").textContent).toContain("estimator version 7");
  });

  it("gives no ratio for a run that did not finish, and says why", () => {
    for (const status of ["stopped", "cancelled", "failed"] as const) {
      // Stopped at a 3 x stop limit: 27 s of a 9 s estimate is the user's limit, not the estimator's error.
      render(<ActualAgainstEstimate run={{ ...finished({ seconds: 27, counted: true, peakMemoryBytes: 300 * 2 ** 20 }), status }} />);
      const card = screen.getByTestId("estimate-against-actual");
      expect(within(card).getByTestId("time-ratio").textContent).toBe("–");
      expect(within(card).getByTestId("memory-ratio").textContent).toBe("–");
      expect(within(card).getByTestId("estimate-not-finished").textContent).toBe(
        "The run ended before the solver finished, so what it used is not set against the estimate.",
      );
      cleanup();
    }
  });

  it("says the memory was not measured when the job reported none, and is nothing without an estimate", () => {
    render(<ActualAgainstEstimate run={finished({ seconds: 12, counted: true })} />);
    expect(screen.getByTestId("memory-ratio").textContent).toBe("–");
    expect(screen.getByTestId("estimate-against-actual").textContent).toContain("not measured");
    cleanup();
    const { container } = render(<ActualAgainstEstimate run={{ ...finished(null), usage: null }} />);
    expect(container.textContent).toBe("");
  });
});

describe("Mesh / Estimate", () => {
  it("opens the mesh's panel, where the card is", () => {
    const entry = command("mesh.estimate");
    expect(entry.kind).toBe("action");
    expect(entry.level).toBe(1);
    const onOpen = vi.fn();
    if (entry.kind !== "action") return;
    entry.run({ onOpen } as never);
    expect(onOpen).toHaveBeenCalledWith("mesh");
  });
});
