// SPDX-License-Identifier: AGPL-3.0-or-later
// Model info and the remaining tree marks (M19.12d, ADR-208; SPEC 13.3 Tools / Model, 13.6):
// Model info against a known model, the suppressed mark of a body left out of the mesh and the
// solve, and the orange outline of a row a warning of the Messages pane points at.
import {
  emptySimulationSpec,
  type MeshView,
  type ProjectJob,
  type SimulationSpec,
  type SimulationView,
  type Topology,
} from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModelInfo } from "../src/layout/ModelInfo";
import { messagesOf, warnedRows } from "../src/layout/messages";
import { SimulationTree, WARNED_LABEL } from "../src/layout/SimulationTree";
import { MODEL_INFO_NAMES, modelInfo } from "../src/setup/modelInfo";
import {
  addFixedSupport,
  addMaterial,
  addNamedMesh,
  addPressure,
  assignMaterial,
  bodiesLeftOut,
  bodyItem,
  type ItemStatus,
  SUPPRESSED_NOTE,
  setAnalysis,
  setupStatus,
  worst,
} from "../src/setup/spec";
import { boxMesh } from "./volumeBox";

afterEach(cleanup);

// The known model: the unit cube of volumeBox.ts cut at half height into two bodies, each a box
// of six faces (bodies share no faces or nodes, ADR-058), so 2 bodies and 12 faces; meshed with
// n = 2 cells a side, each cell six linear tetrahedra: (n + 1)³ = 27 nodes and 6 n³ = 48 elements.
const N = 2;
const NODES_BY_HAND = (N + 1) ** 3;
const ELEMENTS_BY_HAND = 6 * N ** 3;

const twoBoxes = {
  bodies: [
    { tag: 1, faces: [1, 2, 3, 4, 5, 6], volume: 0.5 },
    { tag: 2, faces: [7, 8, 9, 10, 11, 12], volume: 0.5 },
  ],
  faces: Array.from({ length: 12 }, (_, k) => ({ tag: k + 1, bodies: [k < 6 ? 1 : 2] })),
  surfaces: [],
} as unknown as Topology;

/** The counts the mesh job records, read from the head of the known model's mesh.bin (volume-mesh.md). */
function meshCounts(bin: ArrayBuffer): { nodeCount: number; elementCount: number } {
  const view = new DataView(bin);
  return { nodeCount: view.getUint32(12, true), elementCount: view.getUint32(16, true) };
}

const SIZE = { value: 0.5, unit: "m" } as const;

/** A setup of the known model, meshed with linear elements of the size the mesh was made with. */
function knownSetup(): SimulationSpec {
  const spec = emptySimulationSpec("g1", twoBoxes);
  // A mesh of an entered size alone, as the mesh below was made (a new setup's fineness and method
  // are settings this mesh was not made with, M20.10f).
  return { ...spec, mesh: { size: { ...SIZE }, order: 1, local: [] } };
}

function meshOf(over: Partial<MeshView> = {}): MeshView {
  return {
    id: "m1",
    geometryId: "g1",
    size: { ...SIZE },
    order: 1,
    local: [],
    status: "ready",
    problem: null,
    ...meshCounts(boxMesh(N, 1, true)),
    quality: null,
    edgesKept: true,
    createdAt: "2026-12-11T09:00:00.000Z",
    ...over,
  };
}

const METRIC = "Metric (mm, N, MPa)";

/** Model info's lines as name and value pairs, and the notes by name. */
function read(rows: ReturnType<typeof modelInfo>) {
  return {
    values: Object.fromEntries(rows.map((row) => [row.name, row.value])),
    notes: Object.fromEntries(rows.flatMap((row) => (row.note === undefined ? [] : [[row.name, row.note]]))),
  };
}

describe("Model info (SPEC 13.3, M19.12d)", () => {
  it("counts the known model's bodies, faces, nodes and elements, and gives its analysis type and unit system", () => {
    expect(meshCounts(boxMesh(N, 1, true))).toEqual({ nodeCount: NODES_BY_HAND, elementCount: ELEMENTS_BY_HAND });
    const rows = modelInfo({ topology: twoBoxes, spec: knownSetup(), mesh: meshOf(), unitSystem: METRIC });
    expect(rows.map((row) => row.name)).toEqual([
      MODEL_INFO_NAMES.bodies,
      MODEL_INFO_NAMES.faces,
      MODEL_INFO_NAMES.mesh,
      MODEL_INFO_NAMES.nodes,
      MODEL_INFO_NAMES.elements,
      MODEL_INFO_NAMES.analysis,
      MODEL_INFO_NAMES.units,
    ]);
    const { values, notes } = read(rows);
    expect(values).toEqual({
      Bodies: "2",
      Faces: "12",
      "Mesh in use": "Mesh 1",
      Nodes: "27",
      Elements: "48",
      "Analysis type": "Linear static",
      "Unit system": METRIC,
    });
    expect(notes).toEqual({ Elements: "Linear tetrahedra (4 nodes)" });
  });

  it("writes large counts with thousands separators and names quadratic elements", () => {
    const spec = { ...knownSetup(), mesh: { ...knownSetup().mesh, order: 2 as const } };
    const { values, notes } = read(
      modelInfo({ topology: twoBoxes, spec, mesh: meshOf({ order: 2, nodeCount: 1234567, elementCount: 765432 }), unitSystem: METRIC }),
    );
    expect([values.Nodes, values.Elements, notes.Elements]).toEqual(["1,234,567", "765,432", "Quadratic tetrahedra (10 nodes)"]);
  });

  it("names the hexahedra of a mesh whose bodies were swept (M22.26)", () => {
    const spec = { ...knownSetup(), mesh: { ...knownSetup().mesh, order: 2 as const } };
    const quality = { bodies: [{ tag: 1, element: "C3D20", elements: 48 }, { tag: 2, element: "C3D20", elements: 48 }] } as unknown as MeshView["quality"];
    const { notes } = read(modelInfo({ topology: twoBoxes, spec, mesh: meshOf({ order: 2, quality }), unitSystem: METRIC }));
    expect(notes).toEqual({ Elements: "Quadratic hexahedra (20 nodes)" });
  });

  it("gives the analysis type of the setup", () => {
    for (const [analysis, name] of [
      ["steady_thermal", "Steady-state thermal"],
      ["thermal_stress", "Thermal stress"],
      ["modal", "Modal"],
    ] as const) {
      const { values } = read(modelInfo({ topology: twoBoxes, spec: setAnalysis(knownSetup(), analysis), mesh: meshOf(), unitSystem: METRIC }));
      expect(values["Analysis type"]).toBe(name);
    }
  });

  it("counts no nodes or elements without a mesh made with the setup's settings, and says why", () => {
    const cases: [MeshView | null, string][] = [
      [null, "No mesh yet: generate the mesh to count its nodes and elements."],
      [meshOf({ size: { value: 0.25, unit: "m" } }), "The mesh settings changed after the mesh was made: generate the mesh again to count it."],
      [meshOf({ status: "meshing", nodeCount: null, elementCount: null }), "The mesh is being made."],
      [meshOf({ status: "cancelled", problem: "You cancelled the mesh.", nodeCount: null, elementCount: null }), "No mesh yet: generate the mesh to count its nodes and elements."],
      [meshOf({ status: "failed", problem: "Gmsh gave up.", nodeCount: null, elementCount: null }), "Meshing failed, so there is no mesh to count."],
    ];
    for (const [mesh, why] of cases) {
      const { values, notes } = read(modelInfo({ topology: twoBoxes, spec: knownSetup(), mesh, unitSystem: METRIC }));
      expect([values.Nodes, values.Elements, notes.Nodes, notes.Elements]).toEqual(["None", "None", why, undefined]);
    }
  });

  it("names the mesh runs use when the setup has more than one", () => {
    const spec = addNamedMesh(knownSetup()).spec;
    const { values, notes } = read(modelInfo({ topology: twoBoxes, spec, mesh: meshOf(), unitSystem: METRIC }));
    expect(values["Mesh in use"]).toBe("Mesh 1");
    expect(notes["Mesh in use"]).toBe("The one runs use, of 2 meshes.");
  });

  it("is drawn as a dialog of its lines, and Esc or Close shuts it", () => {
    let closed = 0;
    const rows = modelInfo({ topology: twoBoxes, spec: knownSetup(), mesh: meshOf(), unitSystem: METRIC });
    render(<ModelInfo rows={rows} onClose={() => closed++} />);
    const dialog = screen.getByRole("dialog", { name: "Model info" });
    expect(within(dialog).getByRole("row", { name: "Nodes 27" })).toBeTruthy();
    expect(within(dialog).getByRole("row", { name: /^Elements 48\s*Linear tetrahedra \(4 nodes\)$/ })).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(closed).toBe(2);
  });
});

const simulation: SimulationView = { id: "s1", name: "Two boxes", geometryId: "g1" } as unknown as SimulationView;

/** Draws the tree of `spec` with the marks and outlines given; returns the rows by label. */
function drawTree(spec: SimulationSpec, statuses: ReadonlyMap<string, ItemStatus>, warned?: ReadonlySet<string>) {
  render(
    <SimulationTree
      projectName="Project"
      geometries={[]}
      geometry={null}
      simulations={[simulation]}
      openSimulationId="s1"
      setup={{ kind: "open", id: "s1", spec, topology: twoBoxes }}
      statuses={statuses}
      selected="simulation"
      onSelect={() => {}}
      onPickGeometry={() => {}}
      onPickSimulation={() => {}}
      onStart={() => {}}
      starting={false}
      warned={warned}
    />,
  );
  return within(screen.getByRole("navigation", { name: "Simulation tree" }));
}

describe("the suppressed mark (SPEC 13.6, M19.12d)", () => {
  /** The known model with a material on both bodies, held and loaded on body 1. */
  function complete(): SimulationSpec {
    let spec = knownSetup();
    const added = addMaterial(spec);
    spec = assignMaterial(assignMaterial(added.spec, 1, added.id), 2, added.id);
    spec = addFixedSupport(spec, [1]).spec;
    return addPressure(spec, [2]).spec;
  }

  it("leaves no body out of today's setup: Suppress body (M20.10) is what will", () => {
    expect([...bodiesLeftOut(complete())]).toEqual([]);
    expect(setupStatus(complete(), twoBoxes).get(bodyItem(2))?.mark).not.toBe("suppressed");
  });

  it("marks a body left out of the mesh and the solve suppressed, and asks it for nothing", () => {
    // Body 2 has no material: left in, it is incomplete; left out, it asks for none.
    // A first material goes to every body; body 2's is taken off again.
    const spec = assignMaterial(addMaterial(knownSetup()).spec, 2, null);
    expect(setupStatus(spec, twoBoxes).get(bodyItem(2))?.mark).toBe("incomplete");
    const statuses = setupStatus(spec, twoBoxes, new Set([2]));
    expect(statuses.get(bodyItem(2))).toEqual({ mark: "suppressed", notes: [SUPPRESSED_NOTE] });
    expect(statuses.get(bodyItem(1))?.mark).not.toBe("suppressed");
    // The Geometry node does not ask for body 2's material.
    expect(statuses.get("bodies")?.notes.some((note) => note.includes("Pick a material"))).toBe(false);
  });

  it("is never the worst of a group: a suppressed item counts for nothing", () => {
    const done: ItemStatus = { mark: "complete", notes: [] };
    const left: ItemStatus = { mark: "suppressed", notes: [SUPPRESSED_NOTE] };
    const missing: ItemStatus = { mark: "incomplete", notes: ["Pick its material."] };
    expect(worst([left, done])).toEqual(done);
    expect(worst([left])).toEqual(done);
    expect(worst([left, missing])).toEqual(missing);
  });

  it("draws the row's name struck through in grey with the grey struck mark, and says it", () => {
    const spec = complete();
    const tree = drawTree(spec, setupStatus(spec, twoBoxes, new Set([2])));
    const row = tree.getByRole("button", { name: "Body 2, suppressed" });
    expect(row.classList.contains("tree-row-suppressed")).toBe(true);
    expect(row.querySelector(".mark")?.className).toBe("mark mark-suppressed");
    expect(row.getAttribute("title")).toBe(SUPPRESSED_NOTE);
    const kept = tree.getByRole("button", { name: "Body 1, complete" });
    expect(kept.classList.contains("tree-row-suppressed")).toBe(false);
  });
});

function stoppedJob(runId: string): ProjectJob {
  return {
    id: "j1",
    type: "solve",
    status: "stopped_at_limit",
    stage: null,
    label: "Two boxes, run 1",
    geometryId: "g1",
    simulationId: "s1",
    runId,
    failureMessage: null,
    createdAt: "2026-12-11T09:00:00.000Z",
    finishedAt: "2026-12-11T09:05:00.000Z",
  };
}

describe("the orange outline (SPEC 13.6, M19.12d)", () => {
  const statuses = new Map<string, ItemStatus>([
    ["materials", { mark: "incomplete", notes: [] }],
    ["fixed-1", { mark: "error", notes: [] }],
  ]);

  it("takes the rows a warning points at: a pre-run check's node and a stopped job's run, never an error's", () => {
    const messages = messagesOf({
      blockers: [
        { message: "Add a material.", item: "materials" },
        { message: "Base holds a face that is gone.", item: "fixed-1" },
        { message: "Generate the mesh.", item: "mesh" },
        { message: "Wait until all changes are saved.", item: null },
      ],
      statuses,
      jobs: [stoppedJob("r1"), { ...stoppedJob("r2"), id: "j2", status: "failed" }],
      objectOf: (item) => item,
    });
    // "mesh" is the setup's word for the mesh runs use: its own row.
    expect([...warnedRows(messages, "mesh-1")].sort()).toEqual(["materials", "mesh-1", "r1"]);
    expect([...warnedRows(messages, null)].sort()).toEqual(["materials", "mesh", "r1"]);
    expect(warnedRows([], "mesh-1").size).toBe(0);
  });

  it("outlines the rows a warning points at, says so after the name and keeps the name as it was", () => {
    let spec = knownSetup();
    spec = addMaterial(spec).spec;
    const all = setupStatus(spec, twoBoxes);
    const tree = drawTree(spec, all, new Set(["materials"]));
    const row = tree.getByRole("button", { name: "Materials, incomplete" });
    expect(row.classList.contains("tree-row-warned")).toBe(true);
    expect(row.getAttribute("aria-description")).toBe(WARNED_LABEL);
    const other = tree.getByRole("button", { name: /^Supports, / });
    expect(other.classList.contains("tree-row-warned")).toBe(false);
    expect(other.getAttribute("aria-description")).toBeNull();
  });

  it("follows the Messages pane: no warning, no outline", () => {
    const spec = knownSetup();
    const tree = drawTree(spec, setupStatus(spec, twoBoxes), new Set());
    expect(tree.queryAllByRole("button").filter((row) => row.classList.contains("tree-row-warned"))).toEqual([]);
  });
});
