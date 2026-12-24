// SPDX-License-Identifier: AGPL-3.0-or-later
// The Mesh tab's Settings, Size and Method groups (M20.10f, ADR-237; SPEC 4.1, 4.2, 4.10, 13.3):
// the items of the Size and Method groups as tree items under their mesh, the Settings panel's
// fields and their levels in Simple and Advanced modes, the panels of edge divisions, the regions
// (drawn in the viewer), gap refinement, a method per body with its source and target, and the
// list of sweepable bodies.

import {
  emptySimulationSpec,
  type MeshSettings,
  meshMethodSet,
  meshSizingSet,
  type SimulationSpec,
  sizingParams,
  type Topology,
  type TopologyBody,
} from "@clearfea/spec";
import { hasRow, helpText, row, rowValue } from "./rows";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { command } from "../src/commands/registry";
import { advancedChanges, type InterfaceMode, ModeContext } from "../src/commands/modes";
import { takesOf } from "../src/commands/selection";
import { placeOf } from "../src/commands/workspaces";
import { SimulationTree } from "../src/layout/SimulationTree";
import {
  BodyMethodPanel,
  DivisionsPanel,
  GapPanel,
  RegionPanel,
  regionShape,
  SweepableBodiesPanel,
  sweepLine,
  sweepText,
} from "../src/setup/MeshControlPanels";
import { LocalSizePanel, MeshPanel } from "../src/setup/MeshPanel";
import {
  addControl,
  controlOf,
  controlsOf,
  finenessMaximum,
  finenessShare,
  hasGlobalSize,
  NEW_SIZING,
  selectionCentre,
  sweptWords,
  updateControl,
  withPreset,
  withPresetSetting,
  withSizing,
} from "../src/setup/meshControls";
import { removeItem, setupStatus } from "../src/setup/spec";

afterEach(cleanup);

const fieldValue = (element: HTMLElement) => (element as HTMLInputElement).value;
/** The text a field's aria-describedby points at. */
const describedBy = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

const mm = (value: number) => ({ value, unit: "mm" });

const sweep = (cls: NonNullable<TopologyBody["sweep"]>["class"], summary: string, reason: { code: string; text: string; faces: number[] } | null = null) => ({
  class: cls,
  analysed: true,
  summary,
  axis: cls === "none" ? null : ([0, 0, 1] as [number, number, number]),
  reason,
});

/** A plate (body 1, one-to-one along z), a stepped shaft (body 2, stacked) and a bracket (body 3, none). */
const TOPOLOGY = {
  version: 1,
  size: 0.2,
  bbox: [0, 0, 0, 0.1, 0.1, 0.1],
  bodies: [
    { tag: 1, volume: 1e-5, faces: [1, 2, 3, 4, 5, 6], sweep: sweep("one_to_one", "one-to-one along Z") },
    { tag: 2, volume: 2e-5, faces: [7, 8, 9], sweep: sweep("stacked", "stacked along X, 4 cap levels") },
    {
      tag: 3,
      volume: 3e-5,
      faces: [10, 11],
      sweep: sweep("none", "not sweepable", { code: "inclined_face", text: "Face 11 is inclined to every sweep direction.", faces: [11] }),
    },
  ],
  faces: [],
} as unknown as Topology;

function newSpec(): SimulationSpec {
  return emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY);
}

function inMode(mode: InterfaceMode, element: ReactElement) {
  return render(<ModeContext.Provider value={mode}>{element}</ModeContext.Provider>);
}

describe("a new simulation's mesh (SPEC 4.1)", () => {
  it("starts at fineness 5 on the Mechanical preset with the Automatic method, so the slider alone sizes it", () => {
    const mesh = newSpec().mesh;
    expect(mesh).toMatchObject({ size: null, sizing: { preset: "mechanical", fineness: 5 }, method: "automatic" });
    expect(hasGlobalSize(mesh)).toBe(true);
    // The mesh job is asked for the sizing set and the method set.
    expect(meshSizingSet(mesh)).toMatchObject({ sizing: sizingParams(NEW_SIZING), method: "automatic", throughThickness: 2 });
  });

  it("a mesh saved before the sizing set keeps its global size alone until the user chooses fineness", () => {
    const old: MeshSettings = { size: mm(5), order: 2, local: [] };
    expect(meshSizingSet(old)).toEqual({});
    expect(meshMethodSet(old)).toEqual({});
    expect(hasGlobalSize({ size: null })).toBe(false);
    expect(withSizing(old)).toEqual({ ...old, sizing: NEW_SIZING });
  });
});

describe("fineness and the presets", () => {
  it("maps fineness to a share of the model's diagonal as the engine does: 6.6 % at 1, 3.1 % at 5, 1.2 % at 10", () => {
    expect(finenessShare(1)).toBeCloseTo(0.066, 12);
    expect(finenessShare(5)).toBeCloseTo(0.0309, 4);
    expect(finenessShare(10)).toBeCloseTo(0.012, 12);
    // Evenly on a log scale: each step is the same ratio.
    expect(finenessShare(3) / finenessShare(2)).toBeCloseTo(finenessShare(8) / finenessShare(7), 12);
    expect(finenessMaximum(5, { size: 0.2 })).toBeCloseTo(0.2 * finenessShare(5), 15);
  });

  it("a preset's own setting set by hand makes it Custom; a named preset chosen again clears them", () => {
    const custom = withPresetSetting(NEW_SIZING, "growth", 1.3);
    expect(custom).toEqual({ preset: "custom", fineness: 5, growth: 1.3 });
    expect(withPreset({ ...custom, minSize: mm(0.5), curvatureAngle: 20 }, "nonlinear")).toEqual({ preset: "nonlinear", fineness: 5 });
    expect(withPreset(custom, "custom")).toEqual(custom);
  });
});

describe("the Size and Method groups' items", () => {
  it("adds each to the mesh with what the viewer has selected, as a tree item under it", () => {
    let spec = newSpec();
    const point = { x: mm(1), y: mm(2), z: mm(3) };
    const vertex = addControl(spec, "vertices", { points: [point] });
    spec = vertex.spec;
    const divisions = addControl(spec, "divisions", { edges: [9, 4] });
    spec = divisions.spec;
    const sphere = addControl(spec, "sphere", { centre: point });
    spec = sphere.spec;
    const box = addControl(spec, "box", {});
    spec = box.spec;
    const gap = addControl(spec, "gap", { faces: [12, 3, 7] });
    spec = gap.spec;
    const method = addControl(spec, "method", { bodies: [3, 1] });
    spec = method.spec;
    const source = addControl(spec, "source", { bodies: [2, 1] });
    spec = source.spec;
    expect(controlsOf(spec.mesh).map((c) => [c.kind, c.item.id, c.item.name])).toEqual([
      ["local", "local-1", "Vertex size 1"],
      ["divisions", "divisions-1", "Edge divisions 1"],
      ["region", "region-1", "Sphere 1"],
      ["region", "region-2", "Box 2"],
      ["gap", "gap-1", "Gap 1"],
      ["method", "method-1", "Method 1"],
      ["method", "method-2", "Sweep 2"],
    ]);
    expect(controlOf(spec, vertex.id)?.item).toMatchObject({ scope: "vertices", points: [point], tags: [] });
    expect(controlOf(spec, divisions.id)?.item).toMatchObject({ tags: [4, 9], count: null });
    expect(controlOf(spec, sphere.id)?.item).toMatchObject({ shape: "sphere", centre: point, radius: null, size: null });
    expect(controlOf(spec, box.id)?.item).toMatchObject({ shape: "box", extents: { x: null, y: null, z: null } });
    // A gap is between two faces: the first two selected.
    expect(controlOf(spec, gap.id)?.item).toMatchObject({ faces: [3, 7], cellsAcross: 3 });
    expect(controlOf(spec, method.id)?.item).toEqual({ id: "method-1", name: "Method 1", tags: [1, 3], method: "tetrahedra" });
    // Source and target is a swept method on one body.
    expect(controlOf(spec, source.id)?.item).toMatchObject({ tags: [1], method: "swept", source: null, target: null });

    render(
      <SimulationTree
        projectName="Project"
        geometries={[]}
        geometry={null}
        simulations={[{ id: "s1", name: "Plate", geometryId: "g1" } as never]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology: TOPOLOGY }}
        statuses={setupStatus(spec, TOPOLOGY)}
        selected="simulation"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
      />,
    );
    const tree = screen.getByRole("navigation", { name: "Simulation tree" });
    const rows = [...tree.querySelectorAll("button.tree-depth-2 .tree-label")].map((r) => r.textContent);
    expect(rows).toEqual(["Vertex size 1", "Edge divisions 1", "Sphere 1", "Box 2", "Gap 1", "Method 1", "Sweep 2"]);
  });

  it("marks each item with what it still misses, on the item, and opens it on the Mesh tab", () => {
    let spec = newSpec();
    spec = addControl(spec, "divisions", {}).spec;
    spec = addControl(spec, "sphere", {}).spec;
    spec = addControl(spec, "method", {}).spec;
    const statuses = setupStatus(spec, TOPOLOGY);
    expect(statuses.get("divisions-1")?.mark).toBe("incomplete");
    expect(statuses.get("divisions-1")?.notes.join(" ")).toContain("has no edges");
    expect(statuses.get("region-1")?.notes.join(" ")).toContain("has no centre");
    expect(statuses.get("method-1")?.notes.join(" ")).toContain("has no bodies");
    expect(statuses.get("mesh")?.mark).toBe("incomplete");
    for (const id of ["divisions-1", "region-1", "method-1", "sweepable"]) expect(placeOf(id, spec, false)).toEqual({ workspace: "prepare", tab: "Mesh" });
    // What each panel takes from the viewer.
    expect(takesOf(spec, "divisions-1")).toEqual(["edges"]);
    expect(takesOf(spec, "method-1")).toEqual(["faces"]);
    expect(takesOf(spec, "region-1")).toBeNull();
  });

  it("changes and removes an item; a list left empty is left out of the mesh, as one never used", () => {
    const added = addControl(newSpec(), "divisions", { edges: [1] });
    const control = controlOf(added.spec, added.id);
    if (control?.kind !== "divisions") throw new Error("no divisions");
    const changed = updateControl(added.spec, { kind: "divisions", item: { ...control.item, count: 12 } });
    expect(changed.mesh.divisions).toEqual([{ id: "divisions-1", name: "Edge divisions 1", tags: [1], count: 12 }]);
    const removed = removeItem(changed, added.id);
    expect(removed.mesh).not.toHaveProperty("divisions");
    expect(controlOf(removed, added.id)).toBeUndefined();
  });

  it("puts a region's centre at the middle of what is selected", () => {
    expect(selectionCentre([[0, 0, 0, 0.1, 0.02, 0.01]], [[0.3, 0.02, 0.01]])).toEqual([0.15, 0.01, 0.005]);
    expect(selectionCentre([], [])).toBeNull();
  });
});

describe("the levels of the Mesh tab (SPEC 13.3, 4.2)", () => {
  it("shows Settings and Sweepable bodies in Simple mode, and the other Size and Method commands in Advanced only", () => {
    expect(command("mesh.settings").level).toBe(1);
    expect(command("mesh.sweepable").level).toBe(1);
    for (const id of [
      "mesh.size.vertex",
      "mesh.size.divisions",
      "mesh.size.sphere",
      "mesh.size.box",
      "mesh.size.gap",
      "mesh.method",
      "mesh.source",
      "mesh.blocks",
    ]) {
      expect([id, command(id).level, command(id).kind]).toEqual([id, 2, "action"]);
    }
  });

  it("badges a mesh whose L2 or L3 settings differ, and every L2 item, in words", () => {
    let spec = newSpec();
    expect(advancedChanges(spec).size).toBe(0);
    spec = {
      ...spec,
      mesh: {
        ...spec.mesh,
        size: mm(4),
        sizing: { preset: "custom", fineness: 5, growth: 1.3, proximity: false, algorithm: "hxt" },
        method: "tetrahedra",
        throughThickness: 3,
        blocks: false,
        integration: "full",
      },
    };
    spec = addControl(spec, "gap", { faces: [1, 2] }).spec;
    const changes = advancedChanges(spec);
    expect(changes.get("mesh-1")).toEqual([
      "Global size: 4 mm.",
      "Growth: 1.3.",
      "Proximity capture: off.",
      "Volume algorithm: HXT.",
      "Method: tetrahedra only.",
      "Elements through the thickness: 3.",
      "Blocks: off.",
      "Integration of hexahedra: full (C3D20).",
    ]);
    expect(changes.get("gap-1")).toEqual(["Gap refinement is an Advanced mesh size."]);
  });
});

function meshPanel(mode: InterfaceMode, spec: SimulationSpec, onChange = vi.fn()) {
  return inMode(
    mode,
    <MeshPanel
      spec={spec}
      status={undefined}
      mesh={null}
      storable
      requesting={false}
      modelSize={0.2}
      onChange={onChange}
      onGenerate={vi.fn()}
      onAddLocal={vi.fn()}
      onShowSweepable={vi.fn()}
    />,
  );
}

describe("the Settings panel", () => {
  it("in Simple mode: fineness, preset, the method as Automatic and the order, nothing of L2", () => {
    meshPanel("simple", newSpec());
    const panel = screen.getByRole("region", { name: "Mesh" });
    expect(fieldValue(within(panel).getByLabelText("Fineness"))).toBe("5");
    expect(describedBy(within(panel).getByLabelText("Fineness"))).toMatch(/about 3\.1 % of the model's diagonal: about ([\d.]+) (\S+) on this model/);
    expect(fieldValue(within(panel).getByLabelText("Preset"))).toBe("mechanical");
    expect(within(panel).queryByRole("combobox", { name: "Method" })).toBeNull();
    expect(rowValue("Method", panel)).toBe("Automatic");
    for (const label of ["Global size", "Minimum size", "Growth", "Curvature capture", "Proximity capture", "Volume algorithm", "Elements through the thickness", "Blocks"]) {
      expect(hasRow(label, panel)).toBe(false);
    }
    expect((within(panel).getByRole("button", { name: "Generate mesh" }) as HTMLButtonElement).disabled).toBe(false);
    // Under Advanced, the group of what is rarely changed, which starts folded.
    expect(within(panel).getByRole("button", { name: "Show sweepable bodies", hidden: true })).toBeTruthy();
  });

  it("in Advanced mode: the method chosen, the global maximum and minimum, capture, growth, the algorithm and the hexahedra's settings", () => {
    const onChange = vi.fn();
    meshPanel("advanced", newSpec(), onChange);
    const panel = screen.getByRole("region", { name: "Mesh" });
    expect(fieldValue(within(panel).getByLabelText("Method"))).toBe("automatic");
    for (const label of ["Global size", "Minimum size", "Curvature capture", "Curvature angle (°)", "Growth", "Proximity capture", "Elements across a gap", "Volume algorithm", "Elements through the thickness", "Integration of hexahedra"]) {
      expect(within(panel).getByLabelText(label)).toBeTruthy();
    }
    expect(describedBy(within(panel).getByLabelText("Elements through the thickness"))).toMatch(/widest part of the body's end face/);
    expect(within(panel).getByLabelText("Proximity capture").closest(".ui-row")?.textContent).toContain("can triple the number of elements");
    // The slider changes the fineness.
    fireEvent.change(within(panel).getByLabelText("Fineness"), { target: { value: "8" } });
    expect(onChange.mock.lastCall?.[0].mesh.sizing).toEqual({ preset: "mechanical", fineness: 8 });
    // A growth set by hand makes the preset Custom.
    fireEvent.change(within(panel).getByLabelText("Growth"), { target: { value: "1.3" } });
    expect(onChange.mock.lastCall?.[0].mesh.sizing).toEqual({ preset: "custom", fineness: 5, growth: 1.3 });
    // Out of its range it is refused, and nothing is reported.
    onChange.mockClear();
    fireEvent.change(within(panel).getByLabelText("Growth"), { target: { value: "4" } });
    // Refused: the panel holds the value of before the edit again, none, and its preset (M24.35, ADR-402).
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall?.[0].mesh.sizing).toEqual({ preset: "mechanical", fineness: 5 });
    expect(within(panel).getByText("Enter a value from 1.05 to 3.")).toBeTruthy();
    // Tetrahedra only.
    fireEvent.change(within(panel).getByLabelText("Method"), { target: { value: "tetrahedra" } });
    expect(onChange.mock.lastCall?.[0].mesh.method).toBe("tetrahedra");
    // Elements through the thickness cleared is left out, as never set.
    fireEvent.change(within(panel).getByLabelText("Elements through the thickness"), { target: { value: "3" } });
    expect(onChange.mock.lastCall?.[0].mesh.throughThickness).toBe(3);
    // Blocks is on unless set off (M20.8c), and on again is left out, as never set.
    const blocks = within(panel).getByLabelText("Blocks") as HTMLInputElement;
    expect(blocks.checked).toBe(true);
    expect(blocks.closest(".ui-row")?.textContent).toContain("cut at its inside corners into blocks");
    fireEvent.click(blocks);
    expect(onChange.mock.lastCall?.[0].mesh.blocks).toBe(false);
  });

  it("shows Blocks off as off, and turning it on again leaves the setting out (M20.8c)", () => {
    const onChange = vi.fn();
    const spec = newSpec();
    meshPanel("advanced", { ...spec, mesh: { ...spec.mesh, blocks: false } }, onChange);
    const blocks = screen.getByLabelText("Blocks") as HTMLInputElement;
    expect(blocks.checked).toBe(false);
    expect(blocks.closest(".ui-row")?.textContent).toContain("Bodies with no sweep direction get tetrahedra");
    fireEvent.click(blocks);
    const mesh = onChange.mock.lastCall?.[0].mesh;
    expect(mesh.blocks).toBeUndefined();
    expect(JSON.parse(JSON.stringify(mesh))).not.toHaveProperty("blocks");
  });

  it("says that an entered global size sets the largest element instead of fineness", () => {
    const spec = newSpec();
    meshPanel("advanced", { ...spec, mesh: { ...spec.mesh, size: mm(5) } });
    expect(describedBy(screen.getByLabelText("Fineness"))).toMatch(/global size entered under Advanced \(5 mm\) sets the largest element instead/);
  });

  it("a mesh saved before the sizing set shows its global size, and offers fineness and the presets", () => {
    const onChange = vi.fn();
    const spec = newSpec();
    meshPanel("simple", { ...spec, mesh: { size: mm(5), order: 2, local: [] } }, onChange);
    const panel = screen.getByRole("region", { name: "Mesh" });
    expect(fieldValue(within(panel).getByLabelText("Global size"))).toBe("5");
    expect(within(panel).queryByLabelText("Fineness")).toBeNull();
    // Without a method saved it gives every body tetrahedra, as such a mesh always did.
    expect(rowValue("Method", panel)).toBe("Tetrahedra only");
    fireEvent.click(within(panel).getByRole("button", { name: "Use fineness and presets", hidden: true }));
    expect(onChange.mock.lastCall?.[0].mesh).toEqual({ size: mm(5), order: 2, local: [], sizing: NEW_SIZING });
  });
});

describe("the Size group's panels", () => {
  it("a vertex size takes the vertices selected, by where they are", () => {
    const onChange = vi.fn();
    const added = addControl(newSpec(), "vertices", {});
    const item = controlOf(added.spec, added.id)?.item;
    if (item === undefined || !("scope" in item)) throw new Error("no vertex size");
    const picked = [{ x: mm(10), y: mm(0), z: mm(5) }];
    inMode(
      "advanced",
      <LocalSizePanel spec={added.spec} item={item} status={undefined} selection={new Set()} edgeSelection={new Set()} edgesAvailable pickedPoints={picked} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use the selected vertex" }));
    expect(onChange.mock.lastCall?.[0].mesh.local[0].points).toEqual(picked);
    // A vertex size is soft only.
    expect(screen.queryByLabelText("Behaviour")).toBeNull();
  });

  it("a size on faces is soft or hard in Advanced mode, and warns of small holes when hard", () => {
    const onChange = vi.fn();
    const spec = newSpec();
    const item = { id: "local-1", name: "Top", scope: "faces" as const, tags: [1], size: mm(1) };
    const withLocal = { ...spec, mesh: { ...spec.mesh, local: [item] } };
    const view = inMode(
      "advanced",
      <LocalSizePanel spec={withLocal} item={item} status={undefined} selection={new Set()} edgeSelection={new Set()} edgesAvailable onChange={onChange} />,
    );
    expect(describedBy(screen.getByLabelText("Size"))).toMatch(/may also make the mesh finer in a body that touches the faces/);
    fireEvent.change(screen.getByLabelText("Behaviour"), { target: { value: "hard" } });
    expect(onChange.mock.lastCall?.[0].mesh.local[0].behaviour).toBe("hard");
    view.unmount();
    inMode(
      "simple",
      <LocalSizePanel spec={withLocal} item={{ ...item, behaviour: "hard" }} status={undefined} selection={new Set()} edgeSelection={new Set()} edgesAvailable onChange={onChange} />,
    );
    // Simple mode shows a hard size as it is, without the choice.
    expect((screen.getByLabelText("Behaviour") as HTMLSelectElement).value).toBe("hard");
    expect((screen.getByLabelText("Behaviour") as HTMLSelectElement).disabled).toBe(true);
    expect(helpText("Behaviour")).toContain("three elements");
  });

  it("edge divisions take the edges selected and a count from 1 to 1000", () => {
    const onChange = vi.fn();
    const added = addControl(newSpec(), "divisions", {});
    const item = controlOf(added.spec, added.id)?.item;
    if (item === undefined || !("count" in item)) throw new Error("no divisions");
    render(<DivisionsPanel spec={added.spec} item={item} status={undefined} edgeSelection={new Set([4, 2])} edgesAvailable onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Pick the 2 selected edges" }));
    expect(onChange.mock.lastCall?.[0].mesh.divisions[0].tags).toEqual([2, 4]);
    fireEvent.change(screen.getByLabelText("Elements along each edge"), { target: { value: "12" } });
    expect(onChange.mock.lastCall?.[0].mesh.divisions[0].count).toBe(12);
    onChange.mockClear();
    fireEvent.change(screen.getByLabelText("Elements along each edge"), { target: { value: "2.5" } });
    // Refused: the count of before the edit is given back (M24.35, ADR-402).
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall?.[0].mesh.divisions[0].count).toBe(item.count);
  });

  it("a sphere is drawn in the viewer once its centre and radius are entered, in metres; it can be centred on the selection", () => {
    const sphere = { id: "region-1", name: "Sphere 1", shape: "sphere" as const, centre: { x: mm(10), y: mm(20), z: mm(30) }, radius: mm(5), size: mm(1) };
    expect(regionShape(sphere)).toEqual({ shape: "sphere", centre: [0.01, 0.02, 0.03], radius: 0.005 });
    expect(regionShape({ ...sphere, radius: null })).toBeNull();
    const box = { ...sphere, shape: "box" as const, radius: undefined, extents: { x: mm(10), y: mm(10), z: { value: 1, unit: "in" } } };
    const drawn = regionShape(box);
    expect(drawn?.shape).toBe("box");
    if (drawn?.shape === "box") expect(drawn.extents[2]).toBeCloseTo(0.0254, 15);

    const onChange = vi.fn();
    const onShape = vi.fn();
    const spec = newSpec();
    const withRegion = { ...spec, mesh: { ...spec.mesh, regions: [sphere] } };
    const view = render(
      <RegionPanel spec={withRegion} item={sphere} status={undefined} selectionCentre={[0.05, 0, 0.0125]} onChange={onChange} onShape={onShape} />,
    );
    expect(onShape).toHaveBeenLastCalledWith({ shape: "sphere", centre: [0.01, 0.02, 0.03], radius: 0.005 });
    fireEvent.click(screen.getByRole("button", { name: "Centre on the selection" }));
    expect(onChange.mock.lastCall?.[0].mesh.regions[0].centre).toEqual({ x: mm(50), y: mm(0), z: mm(12.5) });
    // Closed, it is taken out of the viewer.
    view.unmount();
    expect(onShape).toHaveBeenLastCalledWith(null);
  });

  it("a gap takes the first two faces selected", () => {
    const onChange = vi.fn();
    const added = addControl(newSpec(), "gap", {});
    const item = controlOf(added.spec, added.id)?.item;
    if (item === undefined || !("cellsAcross" in item)) throw new Error("no gap");
    render(<GapPanel spec={added.spec} item={item} status={undefined} selection={new Set([9, 4, 6])} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Pick the 2 selected faces" }));
    expect(onChange.mock.lastCall?.[0].mesh.gaps[0].faces).toEqual([4, 6]);
    expect(screen.getByText(/Only the first two selected are used/)).toBeTruthy();
  });
});

describe("the Method group's panels", () => {
  it("a method per body lists each body's sweep class, and a swept one on one body takes its source and target from the viewer", () => {
    const onChange = vi.fn();
    const added = addControl(newSpec(), "source", { bodies: [1] });
    const item = controlOf(added.spec, added.id)?.item;
    if (item === undefined || !("method" in item)) throw new Error("no method");
    const labels = new Map([[1, "Plate"]]);
    const view = render(
      <BodyMethodPanel spec={added.spec} item={item} status={undefined} selection={new Set([5])} topology={TOPOLOGY} bodyLabels={labels} onChange={onChange} />,
    );
    expect(screen.getByRole("list", { name: "Sweep classes" }).textContent).toContain("Plate: One-to-one along Z: can get 20-node hexahedra.");
    const source = row("Source face");
    fireEvent.click(within(source).getByRole("button", { name: "Use the selected face" }));
    expect(onChange.mock.lastCall?.[0].mesh.bodyMethods[0]).toMatchObject({ tags: [1], method: "swept", source: 5, target: null });
    // Tetrahedra drop the ends, which only a sweep has.
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "tetrahedra" } });
    expect(onChange.mock.lastCall?.[0].mesh.bodyMethods[0]).toEqual({ id: "method-1", name: "Sweep 1", tags: [1], method: "tetrahedra" });
    view.unmount();
    // A face of another body is not one of this body's ends.
    render(
      <BodyMethodPanel spec={added.spec} item={item} status={undefined} selection={new Set([8])} topology={TOPOLOGY} bodyLabels={labels} onChange={onChange} />,
    );
    expect((within(row("Source face")).getByRole("button", { name: "Use the selected face" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Sweepable bodies lists every body's class, why one has none with the faces in the way, and what each got in the mesh", () => {
    const onShowFaces = vi.fn();
    render(
      <SweepableBodiesPanel
        topology={TOPOLOGY}
        bodyLabels={new Map()}
        meshBodies={[
          { tag: 1, element: "C3D20", elements: 40 },
          {
            tag: 2,
            element: "C3D20",
            elements: 900,
            sweep: {
              kind: "stacked",
              sourceFaces: [7],
              targetFaces: [8, 9],
              layers: 12,
              sourceQuads: 75,
              sourceMethod: "concentric rings",
              sourceJacobianMin: 0.8,
              sourceJacobianMedian: 0.95,
              volumeError: 0,
              straightened: 0,
            },
          },
          { tag: 3, element: "C3D10", elements: 1200 },
        ]}
        onShowFaces={onShowFaces}
      />,
    );
    const rows = screen.getAllByRole("row").map((r) => r.textContent);
    expect(rows[1]).toContain("Body 1");
    expect(rows[1]).toContain("One-to-one");
    expect(rows[1]).toContain("40 hexahedra");
    // A stacked body sweeps since M20.8b, and the mesh says which kind of sweep it got.
    expect(rows[2]).toContain("Stacked along X, 4 cap levels: can get 20-node hexahedra.");
    expect(rows[2]).toContain("900 hexahedra (stacked sweep, 12 layers)");
    expect(rows[3]).toContain("Face 11 is inclined to every sweep direction.");
    fireEvent.click(screen.getByRole("button", { name: "Show the face in the way" }));
    expect(onShowFaces).toHaveBeenCalledWith([11]);
    expect(sweepText({})).toMatchObject({ class: "Not known" });
    // The engine's summary starts with the class: one line says it once, with a capital.
    const swept = sweepText({ sweep: { class: "one_to_one", analysed: true, summary: "one-to-one along X", axis: null, reason: null } });
    expect(swept.text).toBe("One-to-one along X: can get 20-node hexahedra.");
    expect(sweepLine(swept)).toBe("One-to-one along X: can get 20-node hexahedra.");
    expect(sweepLine({ class: "None", text: "A face in the way." })).toBe("None. A face in the way.");
    // Revolved bodies sweep too, and since M20.8c blocks, while the mesh's Blocks setting is on.
    expect(sweepText({ sweep: { class: "revolve", analysed: true, summary: "revolve about Z", axis: null, reason: null } }).text).toBe(
      "Revolve about Z: can get 20-node hexahedra.",
    );
    const blocks = sweepText({ sweep: { class: "blocks", analysed: true, summary: "2 blocks, 1 cut", axis: null, reason: null } });
    expect(blocks.text).toBe(
      "2 blocks, 1 cut: can get 20-node hexahedra in blocks, each swept along its own axis, while the mesh's Blocks setting is on.",
    );
    expect(sweepLine(blocks)).toBe(`Blocks. ${blocks.text}`);
    expect(
      sweptWords({
        kind: "blocks",
        layers: 3,
        blocks: { count: 2, cuts: 1, each: [{ axis: [0, 1, 0], layers: 3, sourceQuads: 40 }, { axis: [1, 0, 0], layers: 2, sourceQuads: 40 }] },
      }),
    ).toBe("Swept in 2 blocks (1 plane cut), up to 3 layers a block");
    expect(sweptWords({ layers: 10 })).toBe("Swept, 10 layers");
    expect(sweptWords({ kind: "one_to_one", layers: 10 })).toBe("Swept, 10 layers");
    expect(sweptWords({ kind: "revolve", layers: 36, turn: 360 })).toBe("Revolved sweep, a full turn in 36 layers");
    expect(sweptWords({ kind: "revolve", layers: 9, turn: 90 })).toBe("Revolved sweep, 90° in 9 layers");
    // A section with fewer elements across its walls than asked is swept still, and says so.
    expect(sweptWords({ kind: "stacked", layers: 12, across: { asked: 3, got: 2 } })).toBe(
      "Stacked sweep, 12 layers; about 2 across its narrowest walls where 3 were asked",
    );
  });
});
