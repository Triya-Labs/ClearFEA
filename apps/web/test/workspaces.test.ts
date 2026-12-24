// SPDX-License-Identifier: AGPL-3.0-or-later
// The four workspaces (SPEC 13.2, M19.2a): which workspace and tab each kind of tree node belongs
// to (rule 2), the mark each workspace carries on the switcher (rule 3), and the keys that open
// them. The workbench itself is tested in Setup.test.tsx ("workspaces").

import type { SimulationSpec } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { placeOf, tabsOf, workspaceMarks, workspaceOfKey, WORKSPACES } from "../src/commands/workspaces";
import type { ItemStatus } from "../src/setup/spec";

const spec: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "g1",
  bodies: [
    { tag: 1, material: "material-1" },
    { tag: 2, material: null },
  ],
  coordinateSystems: [
    {
      id: "cs-1",
      type: "cartesian",
      name: "Tube axis",
      origin: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
      xDirection: { x: 1, y: 0, z: 0 },
      xyDirection: { x: 0, y: 1, z: 0 },
    },
  ],
  materials: [{ id: "material-1", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 }],
  supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
  loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
  mesh: { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" }, local: [{ id: "local-1", name: "Local size 1", scope: "faces", tags: [7], size: { value: 1, unit: "mm" } }] },
  meshes: [
    { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" }, local: [{ id: "local-1", name: "Local size 1", scope: "faces", tags: [7], size: { value: 1, unit: "mm" } }] },
    { id: "mesh-2", name: "Fine", size: { value: 2, unit: "mm" }, local: [{ id: "local-2", name: "Local size 2", scope: "faces", tags: [3], size: { value: 1, unit: "mm" } }] },
  ],
};

const where = (item: string, of: SimulationSpec | null = spec, runHasResults = true) => {
  const place = placeOf(item, of, runHasResults);
  return place === null ? null : `${place.workspace} / ${place.tab}`;
};

describe("the workspace of a tree node (SPEC 13.2 rule 2)", () => {
  it("puts each kind of node in the workspace and tab that hold its commands", () => {
    expect(
      Object.fromEntries(
        [
          "geometry",
          "bodies",
          "body:1",
          "coordinates",
          "cs-1",
          "meshes",
          "mesh",
          "mesh-1",
          "mesh-2",
          "local-1",
          "local-2",
          "analysis",
          "bonds",
          "materials",
          "material-1",
          "supports",
          "fixed-1",
          "loads",
          "pressure-1",
          "control",
          "runs",
          "run",
          "report",
        ].map((item) => [item, where(item)]),
      ),
    ).toEqual({
      geometry: "prepare / Geometry",
      bodies: "prepare / Geometry",
      "body:1": "prepare / Geometry",
      coordinates: "prepare / Geometry",
      "cs-1": "prepare / Geometry",
      meshes: "prepare / Mesh",
      mesh: "prepare / Mesh",
      "mesh-1": "prepare / Mesh",
      "mesh-2": "prepare / Mesh",
      "local-1": "prepare / Mesh",
      "local-2": "prepare / Mesh",
      analysis: "model / Analysis",
      bonds: "model / Connections",
      materials: "model / Materials",
      "material-1": "model / Materials",
      supports: "model / Supports",
      "fixed-1": "model / Supports",
      loads: "model / Loads",
      "pressure-1": "model / Loads",
      control: "solve / Solve",
      runs: "solve / Solve",
      run: "results / Results",
      report: "results / Report",
    });
  });

  it("names a tab its workspace has", () => {
    for (const item of ["geometry", "cs-1", "mesh-2", "local-1", "analysis", "bonds", "material-1", "fixed-1", "pressure-1", "control", "run", "report"]) {
      const place = placeOf(item, spec, true);
      expect(place, item).not.toBeNull();
      if (place !== null) expect(tabsOf(place.workspace).map((tab) => tab.name), item).toContain(place.tab);
    }
  });

  it("keeps a run in Solve until it has results to read", () => {
    expect(where("run", spec, false)).toBe("solve / Solve");
    expect(where("run", spec, true)).toBe("results / Results");
  });

  it("opens a steady-state thermal analysis's Thermal conditions on the Loads tab, and has no Boundary conditions node (M19.15)", () => {
    expect(where("loads", { ...spec, analysis: "steady_thermal" })).toBe("model / Loads");
    expect(where("conditions")).toBeNull();
  });

  it("leaves the workspace as it is for the simulations list, a simulation's own row and a node that is gone", () => {
    expect(where("simulations")).toBeNull();
    expect(where("simulation")).toBeNull();
    expect(where("fixed-9")).toBeNull();
    expect(where("material-1", null)).toBeNull();
  });
});

describe("the switcher's marks (SPEC 13.2 rule 3)", () => {
  const complete: ItemStatus = { mark: "complete", notes: [] };
  const incomplete = (...notes: string[]): ItemStatus => ({ mark: "incomplete", notes });
  const error = (...notes: string[]): ItemStatus => ({ mark: "error", notes });

  it("gives each workspace the worst mark of the tree nodes that belong to it, with their notes", () => {
    const statuses = new Map<string, ItemStatus>([
      ["bodies", complete],
      ["body:1", complete],
      ["mesh", incomplete("The mesh is being made.")],
      ["meshes", incomplete("The mesh is being made.")],
      ["analysis", complete],
      ["materials", incomplete("Body 2 has no material.")],
      ["material-1", complete],
      ["supports", complete],
      ["fixed-1", complete],
      ["loads", error("Top: face 9 is not in the geometry.")],
      ["pressure-1", error("Top: face 9 is not in the geometry.")],
      ["control", incomplete("Body 2 has no material.", "There is no mesh.")],
      ["runs", complete],
      ["run", complete],
      ["report", complete],
      // A simulation's own row belongs to no workspace.
      ["simulation", error("Something else.")],
    ]);
    expect(workspaceMarks(statuses, spec, complete)).toEqual({
      // A node and its group say the same note once.
      prepare: incomplete("The mesh is being made."),
      // An error is worse than something missing, and only the worst mark's notes are kept.
      model: error("Top: face 9 is not in the geometry."),
      solve: incomplete("Body 2 has no material.", "There is no mesh."),
      results: complete,
    });
  });

  it("adds the mark of the geometry shown to Prepare", () => {
    const statuses = new Map<string, ItemStatus>([["mesh", complete]]);
    expect(workspaceMarks(statuses, spec, error("The file is not a STEP file.")).prepare).toEqual(error("The file is not a STEP file."));
    expect(workspaceMarks(statuses, spec, incomplete()).prepare).toEqual(incomplete());
  });

  it("leaves out a mesh runs do not use and its local sizes, as the simulation's own mark does", () => {
    const statuses = new Map<string, ItemStatus>([
      ["mesh-1", complete],
      ["local-1", complete],
      ["mesh-2", incomplete("Generate the mesh.")],
      ["local-2", error("Enter the local size.")],
    ]);
    expect(workspaceMarks(statuses, spec, null).prepare).toEqual(complete);
  });

  it("gives Solve no mark in a project with no simulation, where there is nothing to solve (M22.24)", () => {
    const statuses = new Map<string, ItemStatus>([["control", complete]]);
    expect(workspaceMarks(statuses, null, complete)).toEqual({ prepare: complete, model: null, solve: null, results: null });
    expect(workspaceMarks(statuses, spec, complete).solve).toEqual(complete);
  });

  it("gives a workspace none of whose nodes is in the tree no mark", () => {
    expect(workspaceMarks(new Map(), null, null)).toEqual({ prepare: null, model: null, solve: null, results: null });
    expect(workspaceMarks(new Map(), null, complete)).toEqual({ prepare: complete, model: null, solve: null, results: null });
  });
});

describe("the workspaces' keys (SPEC 13.10)", () => {
  it("opens Prepare, Model, Solve and Results with Ctrl+1 to Ctrl+4, and nothing with another key", () => {
    expect(["Ctrl+1", "Ctrl+2", "Ctrl+3", "Ctrl+4"].map(workspaceOfKey)).toEqual(WORKSPACES.map(({ id }) => id));
    expect(WORKSPACES.map(({ name }) => name)).toEqual(["Prepare", "Model", "Solve", "Results"]);
    expect(["1", "Ctrl+0", "Ctrl+5", "Ctrl+Numpad 1", "Ctrl+Shift+1", "A", "Ctrl+F1", "", null].map(workspaceOfKey)).toEqual(
      Array(9).fill(null),
    );
  });
});
