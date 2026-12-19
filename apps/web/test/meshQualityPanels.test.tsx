// SPDX-License-Identifier: AGPL-3.0-or-later
// The Mesh tab's Quality group on screen (M20.9c, ADR-245; SPEC 4.4, 4.11, 13.3) against the mesh
// summary and quality file of known values in meshQuality.test.ts: the dock's Quality tab (rows,
// metric table, histograms, the actions on failed and warned elements), its Statistics tab, the
// viewer's Mesh quality panel with the worst elements, the badge, the Repair setting, saved
// selections of elements, and a new simulation's repair.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { emptySimulationSpec, type MeshView, meshSizingSet, type SavedSelection, selectionProblems, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type InterfaceMode, ModeContext } from "../src/commands/modes";
import { SavedSelectionPanel } from "../src/geometry/SelectionPanels";
import { Dock } from "../src/layout/Dock";
import { QualityBadge, QualityPane, repairWords, StatisticsPane, ViewerQualityPanel } from "../src/layout/MeshQualityPanels";
import { RepairField } from "../src/setup/MeshPanel";
import { addElementSelection } from "../src/setup/spec";
import { parseMeshQuality } from "../src/viewer/meshQuality";
import { QUALITY_VIEW } from "../src/viewer/qualityView";
import type { VolumeMesh } from "../src/viewer/section";
import { SUMMARY } from "./meshSummary";

afterEach(cleanup);

/** The fixture's quality file over a mesh of its four elements: three 10-node tetrahedra of body 1, then a 20-node hexahedron of body 2. */
function files() {
  const bytes = readFileSync(resolve(__dirname, "../../../packages/spec/fixtures/mesh-quality-v1.bin"));
  const quality = parseMeshQuality(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const mesh: VolumeMesh = {
    order: 2,
    nodeCount: 0,
    elementCount: 4,
    positions: new Float64Array(0),
    elements: new Uint32Array(50),
    start: Uint32Array.from([0, 10, 20, 30, 50]),
    bodies: [
      { tag: 1, firstElement: 0, elementCount: 3 },
      { tag: 2, firstElement: 3, elementCount: 1 },
    ],
  };
  return { kind: "ready" as const, mesh, quality };
}

const MESH: MeshView = {
  id: "m1",
  geometryId: "g1",
  size: { value: 5, unit: "mm" },
  order: 2,
  local: [],
  status: "ready",
  problem: null,
  nodeCount: 30,
  elementCount: 4,
  quality: {
    ...SUMMARY,
    bodies: [
      { tag: 1, element: "C3D10", elements: 3 },
      { tag: 2, element: "C3D20", elements: 1, sweep: { sourceFaces: [1], targetFaces: [2], layers: 1, sourceQuads: 1, sourceMethod: "mapped", sourceJacobianMin: 1, sourceJacobianMedian: 1, volumeError: 0, straightened: 0 } },
    ],
    curving: { curved: 3, straightened: 1, overLimit: 0, largestBoundaryMove: 1e-6 },
    repair: { mode: "automatic", outcome: "improved", before: 3, after: 1, notes: [] },
  },
  edgesKept: true,
  createdAt: "2026-12-12T12:00:00.000Z",
} as MeshView;

function inMode(mode: InterfaceMode, element: ReactElement) {
  return render(<ModeContext.Provider value={mode}>{element}</ModeContext.Provider>);
}

function actions() {
  return { onShow: vi.fn(), onIsolateBodies: vi.fn(), onSave: vi.fn(() => "Saved."), onColour: vi.fn(), onWorst: vi.fn() };
}

describe("the dock's Quality tab (SPEC 4.4)", () => {
  it("says how the mesh is graded and lists each limit with its count", () => {
    inMode("simple", <QualityPane meshName="Mesh 1" mesh={MESH} files={files()} actions={actions()} />);
    const pane = screen.getByRole("tabpanel");
    expect(pane.textContent).toContain("Mesh 1 1 element outside the limits that block a run: the mesh cannot be solved.");
    const rows = within(screen.getByRole("table", { name: "Quality limits" }))
      .getAllByRole("row")
      .map((row) => [...row.querySelectorAll("td")].slice(0, 3).map((c) => c.textContent));
    expect(rows.slice(1)).toEqual([
      ["Jacobian ratio at or below 0.025", "Blocks a run", "1 elements"],
      ["Duplicate nodes", "Blocks a run", "0 nodes"],
      ["Aspect ratio above 10", "Warning only", "1 elements"],
      ["Aspect ratio above 30", "Warning only", "1 elements"],
      ["Skewness above 0.9", "Warning only", "1 elements"],
      ["Largest angle above the limit", "Warning only", "1 elements"],
    ]);
    // The per-metric table and the histograms are L2 detail.
    expect(screen.queryByRole("table", { name: "Metrics" })).toBeNull();
    expect(pane.textContent).not.toMatch(/\b(PASS|FAIL|WARN)\b/);
  });

  it("isolates failed and warned elements, their bodies, a row's elements, and saves them as selections", () => {
    const act = actions();
    inMode("advanced", <QualityPane meshName="Mesh 1" mesh={MESH} files={files()} actions={act} />);
    fireEvent.click(screen.getByRole("button", { name: "Isolate failed elements" }));
    expect(act.onShow).toHaveBeenLastCalledWith({ label: "Failed elements", elements: [2] }, "gate");
    fireEvent.click(screen.getByRole("button", { name: "Isolate warned elements" }));
    expect(act.onShow).toHaveBeenLastCalledWith({ label: "Warned elements", elements: [1, 3] }, "gate");
    fireEvent.click(screen.getByRole("button", { name: "Isolate failed element bodies" }));
    expect(act.onIsolateBodies).toHaveBeenCalledWith([1]);
    const skew = within(screen.getByRole("table", { name: "Quality limits" })).getByText("Skewness above 0.9").closest("tr");
    fireEvent.click(within(skew as HTMLElement).getByRole("button", { name: "Show" }));
    expect(act.onShow).toHaveBeenLastCalledWith({ label: "Skewness above 0.9", elements: [2] }, "gate");
    fireEvent.click(screen.getByRole("button", { name: "Create saved selection of warned elements" }));
    expect(act.onSave).toHaveBeenCalledWith({ label: "Warned elements", elements: [1, 3] });
    expect(screen.getByRole("status").textContent).toBe("Saved.");
    fireEvent.click(screen.getByRole("button", { name: "Worst elements" }));
    expect(act.onWorst).toHaveBeenCalled();
  });

  it("writes the per-metric table and isolates a histogram bar's elements in Advanced mode", () => {
    const act = actions();
    inMode("advanced", <QualityPane meshName="Mesh 1" mesh={MESH} files={files()} actions={act} />);
    const rows = within(screen.getByRole("table", { name: "Metrics" }))
      .getAllByRole("row")
      .map((row) => [...row.querySelectorAll("th, td")].map((c) => c.textContent));
    expect(rows[0]).toEqual(["Metric", "Shape", "Min", "Max", "Mean", "Std", "Tail", "Warning", "Blocking"]);
    expect(rows[1]).toEqual(["Jacobian ratio", "Tetrahedra", "0.01", "1", "0.5", "0.1", "0", "0 %", "33 %"]);
    expect(rows[3]).toEqual(["Aspect ratio", "Tetrahedra", "1.5", "31", "0.5", "0.1", "0", "33 %", "–"]);
    expect(rows[4]).toEqual(["Largest angle", "Hexahedra", "165.0°", "165.0°", "0.5°", "0.1°", "0.0°", "100 %", "–"]);
    // The Jacobian ratio's histogram of the tetrahedra: the first bar holds element 2.
    const bars = within(screen.getByRole("list", { name: "Jacobian ratio of the tetrahedra" })).getAllByRole("button");
    expect(bars).toHaveLength(10);
    fireEvent.click(bars[0] as HTMLElement);
    expect(act.onShow).toHaveBeenLastCalledWith({ label: "Jacobian ratio 0 to 0.1", elements: [2] }, "jacobian");
    fireEvent.click(bars[9] as HTMLElement);
    expect(act.onShow).toHaveBeenLastCalledWith({ label: "Jacobian ratio 0.9 to 1", elements: [0, 1] }, "jacobian");
    // An empty bar has nothing to show.
    expect((bars[4] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Histogram of" }), { target: { value: "aspect" } });
    expect(screen.getByRole("list", { name: "Aspect ratio of the tetrahedra" })).toBeTruthy();
  });

  it("says what is missing: no mesh, or a quality file still read or not there", () => {
    inMode("advanced", <QualityPane meshName="Mesh 1" mesh={null} files={null} actions={actions()} />);
    expect(screen.getByRole("tabpanel").textContent).toContain("No mesh to report on.");
    cleanup();
    const problem = "This mesh was made before each element's quality was kept, so its elements cannot be shown by quality. Change a mesh setting and generate the mesh again.";
    inMode("advanced", <QualityPane meshName="Mesh 1" mesh={MESH} files={{ kind: "failed", problem }} actions={actions()} />);
    expect(screen.getByRole("tabpanel").textContent).toContain(problem);
    expect((screen.getByRole("button", { name: "Isolate failed elements" }) as HTMLButtonElement).disabled).toBe(true);
    // The summary's table still stands, without the shares the file gives for a mesh of two shapes.
    const jacobian = within(screen.getByRole("table", { name: "Metrics" })).getAllByRole("row")[1];
    expect([...(jacobian?.querySelectorAll("td") ?? [])].slice(-2).map((c) => c.textContent)).toEqual(["–", "–"]);
  });
});

describe("the dock's Statistics tab (SPEC 4.4)", () => {
  it("counts nodes, elements by type and degrees of freedom, and says each body's method, curving and repair", () => {
    render(<StatisticsPane meshName="Mesh 1" mesh={MESH} thermal={false} bodyLabels={new Map([[1, "Base"]])} />);
    const facts = screen.getByLabelText("Statistics of Mesh 1");
    const pairs = [...facts.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(pairs).toEqual([
      ["Nodes", "30"],
      ["Elements", "4"],
      ["C3D10 (10-node tetrahedra)", "3"],
      ["20-node hexahedra (C3D20R or C3D20 by the integration)", "1"],
      ["Degrees of freedom", "90 (3 × nodes)"],
      ["Order", "Second"],
      ["Curved onto the model", "3 tetrahedra; 1 given straight edges again"],
      ["Automatic repair", "Automatic: 3 target elements before, 1 target element after."],
    ]);
    const bodies = within(screen.getByRole("table", { name: "Bodies" })).getAllByRole("row").map((r) => r.textContent);
    expect(bodies.slice(1)).toEqual(["Base3C3D10Tetrahedra", "Body 21C3D20Swept, 1 layers"]);
    cleanup();
    render(<StatisticsPane meshName="Mesh 1" mesh={MESH} thermal bodyLabels={new Map()} />);
    expect(screen.getByText("30 (1 × nodes, thermal)")).toBeTruthy();
  });

  it("says what proximity capture left out on a body to keep it under the limit (M20.25)", () => {
    const text = "Proximity capture off: sized across the whole faces around its 12 narrow gaps (the narrowest 2 mm), this body would have passed the limit of 1,000,000 elements.";
    const quality = MESH.quality;
    if (quality == null) throw new Error("MESH has a quality summary");
    const mesh = {
      ...MESH,
      quality: { ...quality, bodies: [{ tag: 1, element: "C3D10", elements: 3, proximity: { code: "proximity_off", text } }] },
    } as MeshView;
    render(<StatisticsPane meshName="Mesh 1" mesh={mesh} thermal={false} bodyLabels={new Map([[1, "Duct"]])} />);
    const facts = screen.getByLabelText("Statistics of Mesh 1");
    const last = [...facts.querySelectorAll("dt")].at(-1);
    expect([last?.textContent, last?.nextElementSibling?.textContent]).toEqual(["Proximity capture", `Duct: ${text}`]);
    cleanup();
    // A mesh whose bodies proximity sized as set says nothing of it.
    render(<StatisticsPane meshName="Mesh 1" mesh={MESH} thermal={false} bodyLabels={new Map()} />);
    expect(screen.queryByText("Proximity capture")).toBeNull();
  });

  it("says in words what repair did, whatever its outcome", () => {
    expect(repairWords(undefined)).toMatch(/before automatic repair/);
    expect(repairWords({ mode: "off", outcome: "off", notes: [] })).toBe("Off: the mesh was not repaired.");
    expect(repairWords({ mode: "automatic", outcome: "not_kept", notes: [] })).toMatch(/made without repair is kept/);
    expect(repairWords({ mode: "automatic", outcome: "repaired", before: 1, notes: [] })).toBe("Automatic: 1 target element repaired, none left.");
  });
});

describe("the viewer's Mesh quality panel (SPEC 4.11)", () => {
  it("lists a metric's worst elements, shows only those, and locates each one", () => {
    const onChange = vi.fn();
    render(
      <ViewerQualityPanel
        view={{ ...QUALITY_VIEW, colour: "jacobian" }}
        summary={SUMMARY}
        files={files()}
        legend={{ kind: "metric", metric: "jacobian", low: 0, high: 1, higherBetter: true }}
        drawn={4}
        lengthUnit="mm"
        onChange={onChange}
        onClose={vi.fn()}
      />,
    );
    const items = within(screen.getByRole("list", { name: "Worst elements" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["1. 0.01element 3, body 1", "2. 0.8element 4, body 2, hexahedron", "3. 0.9element 2, body 1", "4. 1element 1, body 1"]);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Jacobian ratio from 1 (blue) to 0 (red)");
    fireEvent.click(screen.getByRole("button", { name: /^2\. 0\.8/ }));
    expect(onChange).toHaveBeenLastCalledWith({ ...QUALITY_VIEW, colour: "jacobian", locate: { element: 3, n: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Show only these" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...QUALITY_VIEW, colour: "jacobian", show: { label: "Worst 4 by jacobian ratio", elements: [2, 3, 1, 0] } });
    fireEvent.change(screen.getByRole("combobox", { name: "Colour by" }), { target: { value: "gate" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...QUALITY_VIEW, colour: "gate" });
  });

  it("says what each colour of the limits means and when the files are still read", () => {
    render(<ViewerQualityPanel view={QUALITY_VIEW} summary={SUMMARY} files={{ kind: "loading" }} legend={{ kind: "gate" }} drawn={null} lengthUnit="mm" onChange={vi.fn()} onClose={vi.fn()} />);
    expect(within(screen.getByRole("list", { name: "Colours" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Within every limit",
      "Outside a warning limit",
      "Outside a limit that blocks a run",
    ]);
    expect(screen.getByRole("status").textContent).toBe("Reading each element's quality…");
    expect(screen.getByText("Colour by one metric to list its worst elements.")).toBeTruthy();
  });
});

describe("the badge on the Mesh node and the dock's tabs (SPEC 4.4, 13.1)", () => {
  it("is green, yellow or red by the grade, with its words", () => {
    const { container, rerender } = render(<QualityBadge quality={SUMMARY} />);
    expect(container.querySelector(".quality-badge-failed")?.textContent).toBe(
      "1 element outside the limits that block a run: the mesh cannot be solved.",
    );
    rerender(<QualityBadge quality={{ ...SUMMARY, gate: { verdict: "warn", failedElements: 0, warnedElements: 3, rules: [] } }} />);
    expect(container.querySelector(".quality-badge-warned")).toBeTruthy();
    rerender(<QualityBadge quality={{ ...SUMMARY, gate: { verdict: "pass", failedElements: 0, warnedElements: 0, rules: [] } }} />);
    expect(container.querySelector(".quality-badge-clear")).toBeTruthy();
  });

  // Since M25.8 (ADR-348 item 12) a tab is drawn when it has content: here a run's log, a mesh and an issue.
  it("puts Statistics and Quality in SPEC 13.1's order, the badge on Quality", () => {
    const issue = { id: "i1", severity: "warning" as const, text: "A sliver face.", check: "smallFeatures" as never, checkName: "Small faces", target: { bodies: [], faces: [3], edges: [] } };
    render(
      <Dock
        open
        tab="quality"
        onOpenChange={vi.fn()}
        onTabChange={vi.fn()}
        messages={[]}
        onGoTo={vi.fn()}
        log={{ title: "Run 1 solver log", text: "" }}
        issues={[issue]}
        hasMesh
        quality={<p>quality here</p>}
        statistics={<p>stats</p>}
        qualityBadge={SUMMARY}
      />,
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["Messages, 0", "Log", "Statistics", "Quality", "Issues, 1"]);
    expect(screen.getByRole("tab", { name: "Quality" }).querySelector(".quality-badge-failed")).toBeTruthy();
    expect(screen.getByText("quality here")).toBeTruthy();
  });
});

describe("the Repair setting (SPEC 4.2, 4.11)", () => {
  it("is Off while absent, says what Automatic costs, and shows its target at L3", () => {
    const onChange = vi.fn();
    inMode("simple", <RepairField repair={undefined} onChange={onChange} />);
    const repair = screen.getByLabelText("Repair") as HTMLSelectElement;
    expect(repair.value).toBe("off");
    fireEvent.change(repair, { target: { value: "automatic" } });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "automatic" });
    cleanup();
    inMode("simple", <RepairField repair={{ mode: "automatic" }} onChange={onChange} />);
    expect(screen.getByText(/two to three times as long/)).toBeTruthy();
    expect(screen.queryByLabelText("Repair elements with SICN up to")).toBeNull();
    cleanup();
    inMode("advanced", <RepairField repair={{ mode: "automatic", targetSicn: 0.05 }} onChange={onChange} />);
    const sicn = screen.getByLabelText("Repair elements with SICN up to");
    expect((sicn as HTMLInputElement).value).toBe("0.05");
    fireEvent.change(sicn, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "automatic" });
    fireEvent.change(screen.getByLabelText("Repair elements with an edge ratio above"), { target: { value: "8" } });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "automatic", targetSicn: 0.05, targetEdgeRatio: 8 });
    fireEvent.change(screen.getByLabelText("Repair"), { target: { value: "off" } });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "off" });
  });

  it("is Automatic for a new simulation, and a mesh of it says so; absent stays Off", () => {
    const topology = { bodies: [{ tag: 1, volume: 1 }], faces: [] } as unknown as Topology;
    const spec = emptySimulationSpec("g1", topology);
    expect(spec.mesh.repair).toEqual({ mode: "automatic" });
    expect(meshSizingSet(spec.mesh).repair).toEqual({ mode: "automatic" });
    const { repair: _, ...before } = spec.mesh;
    expect(meshSizingSet(before).repair).toBeUndefined();
  });
});

describe("saved selections of elements (SPEC 4.4)", () => {
  const topology = { bodies: [{ tag: 1, volume: 1 }], faces: [], edges: [] } as unknown as Topology;

  it("are added under a name of their own, with the mesh they belong to, and scope nothing", () => {
    const spec = emptySimulationSpec("g1", topology);
    const first = addElementSelection(spec, "Failed elements", [7, 3, 3], "m1");
    const second = addElementSelection(first.spec, "Failed elements", [1], "m1");
    expect(second.spec.selections).toEqual([
      { id: first.id, name: "Failed elements", entity: "elements", tags: [3, 7], origin: "manual", mesh: "m1" },
      { id: second.id, name: "Failed elements 2", entity: "elements", tags: [1], origin: "manual", mesh: "m1" },
    ]);
    expect(selectionProblems(second.spec)).toEqual([]);
    const { mesh: _, ...noMesh } = (second.spec.selections ?? [])[0] as SavedSelection;
    expect(selectionProblems({ ...spec, selections: [noMesh] }).map((p) => p.message)).toEqual([
      'Saved selection "Failed elements" holds elements but names no mesh. Delete it and make it again.',
    ]);
  });

  it("say which mesh's elements they hold, numbered from 1, and show them over it", () => {
    const selection: SavedSelection = { id: "selection-1", name: "Failed elements", entity: "elements", tags: [0, 4], origin: "manual", mesh: "m1" };
    const onShow = vi.fn();
    const spec = { ...emptySimulationSpec("g1", topology), selections: [selection] };
    render(<SavedSelectionPanel spec={spec} selection={selection} topology={topology} status={undefined} picked={new Set()} onChange={vi.fn()} onShow={onShow} onOpen={vi.fn()} meshName="Mesh 1" />);
    const readout = screen.getByLabelText("What it holds").textContent;
    expect(readout).toContain("Holds2 elements");
    expect(readout).toContain("MeshMesh 1");
    expect(screen.getByText("Elements 1 and 5")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Use the selected/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show in the viewer" }));
    expect(onShow).toHaveBeenCalled();
    cleanup();
    render(<SavedSelectionPanel spec={spec} selection={selection} topology={topology} status={undefined} picked={new Set()} onChange={vi.fn()} onShow={onShow} onOpen={vi.fn()} meshName={null} />);
    expect(screen.getByLabelText("What it holds").textContent).toContain("Not a mesh of this simulation now");
    expect((screen.getByRole("button", { name: "Show in the viewer" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
