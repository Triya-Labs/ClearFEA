// SPDX-License-Identifier: AGPL-3.0-or-later
// The tree's order and names (M19.15, ADR-187): an open simulation's nodes in the order and under
// the names of SPEC 2.1, per analysis type, as the tree draws them.
import { type AnalysisType, emptySimulationSpec, type SimulationSpec, type SimulationView, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { placeOf } from "../src/commands/workspaces";
import { SimulationTree } from "../src/layout/SimulationTree";
import {
  addCoordinateSystem,
  addFixedSupport,
  addLoad,
  addMaterial,
  addPressure,
  setAnalysis,
  setupStatus,
  TREE_NAMES,
  TREE_ORDER,
  treeName,
  treeNodes,
} from "../src/setup/spec";

afterEach(cleanup);

const oneBody = { bodies: [{ tag: 1, name: "", faces: [1, 2, 3, 4, 5, 6] }], surfaces: [] } as unknown as Topology;
const twoBodies = {
  bodies: [
    { tag: 1, name: "", faces: [1, 2, 3, 4, 5, 6] },
    { tag: 2, name: "", faces: [7, 8, 9, 10, 11, 12] },
  ],
  surfaces: [],
} as unknown as Topology;

/** A setup with a material, a fixed support and a pressure, of the analysis type given. */
function setup(analysis: AnalysisType, topology: Topology = oneBody): SimulationSpec {
  let spec = emptySimulationSpec("g1", topology);
  spec = addMaterial(spec).spec;
  spec = addFixedSupport(spec, [1]).spec;
  spec = addPressure(spec, [2]).spec;
  return setAnalysis(spec, analysis);
}

/** A setup of the analysis type given with nothing in it beyond its bodies. */
function bare(analysis: AnalysisType, topology: Topology = oneBody): SimulationSpec {
  return setAnalysis(emptySimulationSpec("g1", topology), analysis);
}

const simulation: SimulationView = { id: "s1", name: "Bracket", geometryId: "g1" } as unknown as SimulationView;

/** Draws the tree with `spec` open and returns the rows of its fixed nodes, top level only, in order. */
function drawn(spec: SimulationSpec, onSelect: (id: string) => void = () => {}): string[] {
  render(
    <SimulationTree
      projectName="Project"
      geometries={[]}
      geometry={null}
      simulations={[simulation]}
      openSimulationId="s1"
      setup={{ kind: "open", id: "s1", spec, topology: oneBody }}
      statuses={setupStatus(spec)}
      selected="simulation"
      onSelect={onSelect}
      onPickGeometry={() => {}}
      onPickSimulation={() => {}}
      onStart={() => {}}
      starting={false}
    />,
  );
  const tree = screen.getByRole("navigation", { name: "Simulation tree" });
  return [...tree.querySelectorAll("button.tree-depth-0")]
    .map((row) => row.querySelector(".tree-label")?.textContent ?? "")
    .filter((label) => label !== "Geometries" && label !== "Simulations");
}

describe("the tree's order and names (SPEC 2.1, M19.15)", () => {
  it("draws a linear static analysis of one body in SPEC 2.1's order, without Connections", () => {
    expect(drawn(setup("linear_static"))).toEqual([
      "Analysis settings",
      "Geometry",
      "Mesh",
      "Materials",
      "Supports",
      "Loads",
      "Solver",
      "Runs",
      "Report",
    ]);
  });

  it("draws Connections between Geometry and Mesh when there is more than one body", () => {
    expect(drawn(setup("linear_static", twoBodies))).toEqual([
      "Analysis settings",
      "Geometry",
      "Connections",
      "Mesh",
      "Materials",
      "Supports",
      "Loads",
      "Solver",
      "Runs",
      "Report",
    ]);
  });

  it("draws a steady-state thermal analysis with Thermal conditions in place of Supports and Loads", () => {
    expect(drawn(bare("steady_thermal"))).toEqual([
      "Analysis settings",
      "Geometry",
      "Mesh",
      "Materials",
      "Thermal conditions",
      "Solver",
      "Runs",
      "Report",
    ]);
  });

  it("keeps a steady-state thermal analysis's leftover supports in view until they are deleted", () => {
    expect(drawn(setup("steady_thermal"))).toEqual([
      "Analysis settings",
      "Geometry",
      "Mesh",
      "Materials",
      "Supports",
      "Thermal conditions",
      "Solver",
      "Runs",
      "Report",
    ]);
  });

  it("draws a thermal stress analysis with both Supports and Loads", () => {
    expect(drawn(bare("thermal_stress"))).toEqual([
      "Analysis settings",
      "Geometry",
      "Mesh",
      "Materials",
      "Supports",
      "Loads",
      "Solver",
      "Runs",
      "Report",
    ]);
  });

  it("draws a modal analysis without Loads, unless loads are left to delete", () => {
    expect(drawn(bare("modal"))).toEqual(["Analysis settings", "Geometry", "Mesh", "Materials", "Supports", "Solver", "Runs", "Report"]);
    cleanup();
    expect(drawn(setup("modal"))).toEqual([
      "Analysis settings",
      "Geometry",
      "Mesh",
      "Materials",
      "Supports",
      "Loads",
      "Solver",
      "Runs",
      "Report",
    ]);
  });

  it("puts Coordinate systems and their items under Geometry, after the bodies", () => {
    const spec = addCoordinateSystem(setup("linear_static"), "mm").spec;
    drawn(spec);
    const geometry = screen.getByRole("button", { name: /^Geometry,/ }).closest("li");
    expect(geometry).not.toBeNull();
    const labels = within(geometry as HTMLElement)
      .getAllByRole("button")
      .map((row) => row.querySelector(".tree-label")?.textContent);
    expect(labels).toEqual(["Geometry", "Body 1", "Coordinate systems", "Coordinate system 1"]);
    // No longer a node of its own beside Geometry.
    expect(screen.getByRole("button", { name: /^Coordinate systems,/ }).className).toContain("tree-depth-1");
  });

  it("leaves Coordinate systems out of a steady-state thermal analysis that has none", () => {
    drawn(bare("steady_thermal"));
    expect(screen.queryByRole("button", { name: /^Coordinate systems,/ })).toBeNull();
  });

  it("puts each support and load under its own node, and has no Boundary conditions node", () => {
    const spec = addLoad(setup("linear_static"), "force", []).spec;
    drawn(spec);
    const under = (node: string) =>
      within(screen.getByRole("button", { name: new RegExp(`^${node},`) }).closest("li") as HTMLElement)
        .getAllByRole("button")
        .slice(1)
        .map((row) => row.querySelector(".tree-label")?.textContent);
    expect(under("Supports")).toEqual(["Fixed support 1"]);
    expect(under("Loads")).toEqual(["Pressure 1", "Force 1"]);
    expect(screen.queryByRole("button", { name: /^Boundary conditions/ })).toBeNull();
  });

  it("opens each node's panel by the id it opened with before", () => {
    const opened: string[] = [];
    drawn(setup("linear_static", twoBodies), (id) => opened.push(id));
    for (const name of ["Analysis settings", "Geometry", "Connections", "Mesh", "Materials", "Supports", "Loads", "Solver", "Runs", "Report"]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name},`) }));
    }
    expect(opened).toEqual(["analysis", "bodies", "bonds", "meshes", "materials", "supports", "loads", "control", "runs", "report"]);
  });

  it("gives every fixed node a mark, as before", () => {
    drawn(setup("linear_static", twoBodies));
    for (const name of ["Analysis settings", "Geometry", "Connections", "Mesh", "Materials", "Supports", "Loads", "Solver", "Runs", "Report"]) {
      expect(screen.getByRole("button", { name: new RegExp(`^${name},`) }).getAttribute("aria-label")).toMatch(
        /, (complete|incomplete|has a problem)$/,
      );
    }
  });
});

describe("treeNodes and treeName (M19.15)", () => {
  it("lists the fixed nodes in SPEC 2.1's order with Report last", () => {
    expect(TREE_ORDER.map((id) => TREE_NAMES[id])).toEqual([
      "Analysis settings",
      "Geometry",
      "Connections",
      "Mesh",
      "Materials",
      "Supports",
      "Loads",
      "Solver",
      "Runs",
      "Report",
    ]);
    expect(treeNodes(setup("linear_static", twoBodies)).map((node) => node.id)).toEqual(TREE_ORDER);
  });

  it("names the loads node Thermal conditions in a steady-state thermal analysis only", () => {
    expect(treeName("loads", { analysis: "steady_thermal" })).toBe("Thermal conditions");
    expect(treeName("loads", { analysis: "thermal_stress" })).toBe("Loads");
    expect(treeName("loads", { analysis: "linear_static" })).toBe("Loads");
    expect(treeName("loads", null)).toBe("Loads");
    expect(treeName("control", null)).toBe("Solver");
    expect(treeName("fixed-1", null)).toBeNull();
    expect(treeName("toString", null)).toBeNull();
  });

  it("places every fixed node in a workspace", () => {
    const spec = setup("linear_static", twoBodies);
    for (const { id } of treeNodes(spec)) expect(placeOf(id, spec, true), id).not.toBeNull();
  });
});
