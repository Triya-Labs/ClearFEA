// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry in the four workspaces (SPEC 13.2, 13.3; M19.1, M19.2a). Every command
// the ribbon had before the workspaces is found exactly once, in the workspace, tab and group
// SPEC 13.3 gives it and under the name 13.3 gives it; the registry holds nothing the ribbon
// does not draw; and the Tools tab is the same in every workspace. The ribbon is rendered in the
// states of ribbonStates.tsx; each group names the entries it draws (`data-commands`), which are
// held against what stands in the group.

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMANDS, command } from "../src/commands/registry";
import type { Level, Workspace } from "../src/commands/types";
import { tabsOf, TOOLS_TAB, WORKSPACES } from "../src/commands/workspaces";
import { outline, STATES } from "./ribbonStates";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The commands of SPEC 13.3 that exist, as 13.3 writes them: workspace, tab, group, name and
 * level, in its order, each with the registry's id for it. A command of the Tools tab, which is
 * the same in every workspace, stands under "every".
 */
const CATALOGUE: readonly (readonly [id: string, workspace: Workspace | "every", tab: string, group: string, name: string, level: Level])[] = [
  ["geometry.import", "prepare", "Geometry", "Import", "Import STEP", 1],
  ["geometry.bodies", "prepare", "Geometry", "Inspect", "Bodies", 1],
  ["mesh.settings", "prepare", "Mesh", "Mesh", "Settings", 1],
  ["mesh.generate", "prepare", "Mesh", "Mesh", "Generate", 1],
  ["mesh.size.bodies", "prepare", "Mesh", "Size", "Body size", 1],
  ["mesh.size.faces", "prepare", "Mesh", "Size", "Face size", 1],
  ["mesh.size.edges", "prepare", "Mesh", "Size", "Edge size", 1],
  ["materials.new", "model", "Materials", "Materials", "New material", 1],
  ["materials.library", "model", "Materials", "Materials", "Library", 1],
  ["connections.bonds", "model", "Connections", "Bonds", "Bonds", 1],
  ["supports.fixed", "model", "Supports", "Structural", "Fixed", 1],
  ["supports.displacement", "model", "Supports", "Structural", "Displacement", 1],
  ["supports.frictionless", "model", "Supports", "Structural", "Frictionless", 1],
  ["supports.elastic", "model", "Supports", "Structural", "Elastic support", 2],
  ["loads.force", "model", "Loads", "Structural", "Force", 1],
  ["loads.pressure", "model", "Loads", "Structural", "Pressure", 1],
  ["loads.remote", "model", "Loads", "Structural", "Remote force and moment", 2],
  ["loads.hydrostatic", "model", "Loads", "Structural", "Hydrostatic pressure", 2],
  ["loads.gravity", "model", "Loads", "Body", "Gravity", 1],
  ["loads.centrifugal", "model", "Loads", "Body", "Rotational velocity", 2],
  ["loads.temperature", "model", "Loads", "Body", "Thermal condition", 1],
  ["loads.fixed_temperature", "model", "Loads", "Thermal", "Temperature", 1],
  ["loads.convection", "model", "Loads", "Thermal", "Convection", 1],
  ["loads.heat_flux", "model", "Loads", "Thermal", "Heat flux", 1],
  ["loads.heat_generation", "model", "Loads", "Thermal", "Heat generation", 2],
  ["loads.radiation", "model", "Loads", "Thermal", "Radiation", 2],
  ["analysis.type", "model", "Analysis", "Type", "Analysis type", 1],
  ["solve.control", "solve", "Solve", "Run", "Estimate", 1],
  ["solve.run", "solve", "Solve", "Run", "Run", 1],
  ["solve.cancel", "solve", "Solve", "Run", "Cancel", 1],
  ["results.quantity", "results", "Results", "Display", "Quantity", 1],
  ["results.component", "results", "Results", "Display", "Component", 1],
  ["results.deformation", "results", "Results", "Display", "Deformed shape", 1],
  ["results.legend", "results", "Results", "Display", "Legend", 1],
  ["results.animate", "results", "Results", "Display", "Animate", 1],
  ["results.probe", "results", "Results", "Query", "Probe", 1],
  ["results.statistics", "results", "Results", "Query", "Statistics", 1],
  ["results.details", "results", "Results", "Query", "Reactions", 1],
  ["results.view.cut", "results", "Results", "View", "Cut plane", 1],
  ["results.iso", "results", "Results", "View", "Iso-surface", 1],
  ["results.threshold", "results", "Results", "View", "Threshold", 1],
  ["results.view.saved", "results", "Results", "View", "Saved views", 1],
  ["results.capture", "results", "Results", "View", "Capture", 1],
  ["results.export.csv", "results", "Results", "Export", "CSV", 1],
  ["results.export.vtk", "results", "Results", "Export", "VTK", 1],
  ["report.open", "results", "Report", "Report", "Generate", 1],
  ["tools.units", "every", "Tools", "Model", "Units", 1],
  ["tools.start", "every", "Tools", "File", "Start page", 1],
  ["tools.section", "every", "Tools", "View", "Section view", 1],
  ["tools.render", "every", "Tools", "View", "Render mode", 1],
  ["tools.guide", "every", "Tools", "Help", "User guide", 1],
];

/**
 * The 55 commands and lists of the ribbon before the workspaces (M19.1's registry), by the tab,
 * group and label each had, with the entry that holds it now and the label it is drawn under:
 * the entry's own name, the label it takes in one state ("Mode" for a modal run), or its own
 * label as a part of a command with several controls.
 */
const BEFORE: readonly (readonly [was: string, id: string, drawnAs: string])[] = [
  ["Model / Geometry / Import STEP", "geometry.import", "Import STEP"],
  ["Model / Analysis / Analysis type", "analysis.type", "Analysis type"],
  ["Model / Assembly / Body list", "geometry.bodies", "Bodies"],
  ["Model / Assembly / Bonds", "connections.bonds", "Bonds"],
  ["Setup / Materials / New material", "materials.new", "New material"],
  ["Setup / Materials / Library", "materials.library", "Library"],
  ["Setup / Supports / Fixed", "supports.fixed", "Fixed"],
  ["Setup / Supports / Displacement", "supports.displacement", "Displacement"],
  ["Setup / Supports / Frictionless", "supports.frictionless", "Frictionless"],
  ["Setup / Supports / Elastic", "supports.elastic", "Elastic support"],
  ["Setup / Loads / Pressure", "loads.pressure", "Pressure"],
  ["Setup / Loads / Force", "loads.force", "Force"],
  ["Setup / Loads / Remote", "loads.remote", "Remote force and moment"],
  ["Setup / Loads / Hydrostatic", "loads.hydrostatic", "Hydrostatic pressure"],
  ["Setup / Loads / Gravity", "loads.gravity", "Gravity"],
  ["Setup / Loads / Centrifugal", "loads.centrifugal", "Rotational velocity"],
  ["Setup / Loads / Temperature change", "loads.temperature", "Thermal condition"],
  ["Setup / Thermal / Fixed temperature", "loads.fixed_temperature", "Temperature"],
  ["Setup / Thermal / Heat flux", "loads.heat_flux", "Heat flux"],
  ["Setup / Thermal / Convection", "loads.convection", "Convection"],
  ["Setup / Thermal / Radiation", "loads.radiation", "Radiation"],
  ["Setup / Thermal / Heat generation", "loads.heat_generation", "Heat generation"],
  ["Mesh / Mesh / Settings", "mesh.settings", "Settings"],
  ["Mesh / Mesh / Generate", "mesh.generate", "Generate"],
  ["Mesh / Local sizes / On faces", "mesh.size.faces", "Face size"],
  ["Mesh / Local sizes / On edges", "mesh.size.edges", "Edge size"],
  ["Mesh / Local sizes / On bodies", "mesh.size.bodies", "Body size"],
  ["Solve / Solver / Solver and estimate", "solve.control", "Estimate"],
  ["Solve / Job / Solve", "solve.run", "Run"],
  ["Solve / Job / Stop", "solve.cancel", "Cancel"],
  ["Results / Results / Result details", "results.details", "Reactions"],
  ["Results / Show / Mode", "results.quantity", "Mode"],
  ["Results / Show / Contour", "results.quantity", "Quantity"],
  ["Results / Show / Components", "results.component", "Component"],
  ["Results / Show / Deformation", "results.deformation", "Deformed shape"],
  ["Results / Legend / Colours", "results.legend", "Colours"],
  ["Results / Legend / Bands", "results.legend", "Bands"],
  ["Results / Legend / Range", "results.legend", "Range"],
  ["Results / Animation / Play", "results.animate", "Play"],
  ["Results / Animation / Stop", "results.animate", "Stop"],
  ["Results / Animation / Speed", "results.animate", "Speed"],
  ["Results / Animation / Scale", "results.animate", "Scale"],
  ["Results / Capture / Screenshot", "results.capture", "Screenshot"],
  ["Results / Capture / Record video", "results.capture", "Record video"],
  ["Results / View / Cut plane", "results.view.cut", "Cut plane"],
  ["Results / View / Saved views", "results.view.saved", "Saved views"],
  ["Results / View / Clear probes", "results.probe", "Clear probes"],
  ["Results / Tools / Statistics", "results.statistics", "Statistics"],
  ["Results / Tools / Iso-surface", "results.iso", "Iso-surface"],
  ["Results / Tools / Threshold", "results.threshold", "Threshold"],
  ["Results / Export / Nodes CSV", "results.export.csv", "Nodes CSV"],
  ["Results / Export / Reactions CSV", "results.export.csv", "Reactions CSV"],
  ["Results / Export / Heat flows CSV", "results.export.csv", "Heat flows CSV"],
  ["Results / Export / VTK file", "results.export.vtk", "VTK"],
  ["Results / Report / Report", "report.open", "Generate"],
];

/** One entry as a group draws it. */
type Drawn = {
  state: string;
  workspace: Workspace;
  tab: string;
  group: string;
  id: string;
  element: Element;
  /** The name it stands under: a button's or a list's label, or the name on the frame of its parts. */
  name: string;
  /** The labels of its buttons and lists: its own, or those of its parts. */
  labels: string[];
};

const label = (element: Element) => (element.querySelector("span")?.textContent ?? "").trim();

/** Every entry drawn, in every state, workspace and tab, with the id its group names for it. */
function drawAll(): Drawn[] {
  // A file that is fetched never arrives, so the state while it is prepared stays.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const all: Drawn[] = [];
  for (const state of STATES) {
    for (const workspace of WORKSPACES.filter(({ id }) => state.workspaces?.includes(id) ?? true)) {
      const view = render(state.element(workspace.id));
      const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
      for (const tab of tabsOf(workspace.id)) {
        fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
        state.act?.(ribbon);
        const where = `${state.name}, ${workspace.name} / ${tab.name}`;
        const groups = Array.from(ribbon.querySelectorAll(".ribbon-panel fieldset.ribbon-group"));
        let controls = 0;
        for (const group of groups) {
          const ids = (group.getAttribute("data-commands") ?? "").split(" ").filter((id) => id !== "");
          const children = Array.from(group.querySelector(".ribbon-group-body")?.children ?? []);
          expect(children.length, `${where}: a group draws one element for each entry it names`).toBe(ids.length);
          children.forEach((element, k) => {
            const parts = element.matches("fieldset.ribbon-parts") ? Array.from(element.children).slice(1) : null;
            controls += element.querySelectorAll("button, select").length + (element.matches("button") ? 1 : 0);
            all.push({
              state: state.name,
              workspace: workspace.id,
              tab: tab.name,
              group: group.querySelector(".ribbon-group-label")?.textContent ?? "",
              id: ids[k] ?? "",
              element,
              name: parts === null ? label(element) : (element.querySelector("legend")?.textContent ?? ""),
              labels: (parts ?? [element]).map(label),
            });
          });
        }
        // Nothing that can be pressed or chosen stands in the tab outside a group of the registry.
        expect(ribbon.querySelectorAll(".ribbon-panel button, .ribbon-panel select").length, where).toBe(controls);
      }
      view.unmount();
    }
  }
  return all;
}

describe("the command registry in the four workspaces", () => {
  it("holds the commands of SPEC 13.3 that exist, each once, with its workspace, tab, group, name and level, in 13.3's order", () => {
    expect(COMMANDS.map(({ id, workspace, tab, group, name, level }) => [id, workspace, tab, group, name, level])).toEqual(CATALOGUE);
    for (const entry of COMMANDS) {
      // The tab is one of its workspace's, and the group one of the tab's (SPEC 13.2, 13.3).
      const tabs = entry.workspace === "every" ? [TOOLS_TAB] : tabsOf(entry.workspace).filter((tab) => tab !== TOOLS_TAB);
      expect(tabs.find(({ name }) => name === entry.tab)?.groups, `${entry.id} is in a group of a tab of its workspace`).toContain(entry.group);
      expect(entry.planned, entry.id).toBe(false);
      expect(entry.shortcut === null || entry.shortcut !== "", entry.id).toBe(true);
      // What it does: a command starts something, a list or a command with parts is its control.
      if (entry.kind === "action") {
        expect(typeof entry.run, entry.id).toBe("function");
        expect(entry.tooltip, entry.id).not.toBe("");
        expect(entry.icon, entry.id).toBeTruthy();
      } else {
        expect(typeof entry.control, entry.id).toBe("function");
      }
    }
  });

  it("gives the workspaces the tabs of SPEC 13.2, each followed by Tools", () => {
    expect(WORKSPACES.map(({ name, id }) => [name, tabsOf(id).map((tab) => tab.name)])).toEqual([
      ["Prepare", ["Geometry", "Mesh", "Tools"]],
      ["Model", ["Materials", "Connections", "Supports", "Loads", "Analysis", "Tools"]],
      ["Solve", ["Solve", "Tools"]],
      ["Results", ["Results", "Report", "Tools"]],
    ]);
  });

  it("draws every entry in the workspace, tab and group it names, under its name, once in a workspace", () => {
    const all = drawAll();
    const names = new Map<string, Set<string>>();
    for (const drawn of all) {
      const where = `${drawn.state}, ${drawn.workspace} / ${drawn.tab} / ${drawn.group}: ${drawn.name}`;
      const entry = COMMANDS.find(({ id }) => id === drawn.id);
      expect(entry, `${where} is an entry of the registry`).toBeDefined();
      if (entry === undefined) continue;
      // A command is drawn as a button; a list as its labelled control or, with parts, their frame.
      expect(drawn.element.tagName, where).toBe(entry.kind === "action" ? "BUTTON" : drawn.element.matches(".ribbon-parts") ? "FIELDSET" : "LABEL");
      expect([entry.workspace === "every" ? drawn.workspace : entry.workspace, entry.tab, entry.group], where).toEqual([
        drawn.workspace,
        drawn.tab,
        drawn.group,
      ]);
      names.set(drawn.id, (names.get(drawn.id) ?? new Set()).add(drawn.name));
    }
    // No entry is drawn twice in one workspace of one state.
    const places = all.map((drawn) => `${drawn.state}|${drawn.workspace}|${drawn.id}`);
    expect(new Set(places).size).toBe(places.length);
    // Every entry is drawn in some state, under its name.
    for (const entry of COMMANDS) {
      expect([...(names.get(entry.id) ?? [])], `${entry.id} is drawn, and under its name`).toContain(entry.name);
    }
  });

  it("holds each command the ribbon had before the workspaces exactly once, under the name SPEC 13.3 gives it", () => {
    expect(BEFORE).toHaveLength(55);
    // No two of them became the same control.
    expect(new Set(BEFORE.map(([, id, drawnAs]) => `${id}|${drawnAs}`)).size).toBe(BEFORE.length);
    const all = drawAll();
    for (const [was, id, drawnAs] of BEFORE) {
      const entry = command(id);
      const found = all.filter((drawn) => drawn.id === id && drawn.labels.includes(drawnAs));
      expect(found.length, `${was} is drawn as "${drawnAs}" of ${id}`).toBeGreaterThan(0);
      // It stands where 13.3 has its command, and nowhere else.
      expect(new Set(found.map((drawn) => `${drawn.workspace} / ${drawn.tab} / ${drawn.group}`)), was).toEqual(
        new Set([`${entry.workspace} / ${entry.tab} / ${entry.group}`]),
      );
    }
    // And the registry holds nothing else outside the Tools tab, which is new.
    expect(new Set(BEFORE.map(([, id]) => id))).toEqual(new Set(COMMANDS.filter((entry) => entry.tab !== "Tools").map((entry) => entry.id)));
  });

  it("draws the same Tools tab in every workspace", () => {
    const [state] = STATES;
    if (state === undefined) throw new Error("There is no state to draw.");
    const tools = WORKSPACES.map((workspace) => {
      const view = render(state.element(workspace.id));
      const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
      fireEvent.click(within(ribbon).getByRole("tab", { name: "Tools" }));
      const drawn = outline(ribbon);
      view.unmount();
      return drawn;
    });
    expect(tools[0]?.join("\n")).toContain('command "Start page"');
    for (const drawn of tools) expect(drawn).toEqual(tools[0]);
  });

  it("names each export file in its tooltip as the run's own export list does", () => {
    const exports = drawAll().filter((drawn) => drawn.id.startsWith("results.export."));
    expect(new Set(exports.map((drawn) => drawn.id))).toEqual(new Set(["results.export.csv", "results.export.vtk"]));
    const tooltips = new Set(exports.flatMap((drawn) => (drawn.element instanceof HTMLButtonElement ? [drawn.element] : Array.from(drawn.element.querySelectorAll("button"))).map((button) => button.title)));
    expect(tooltips).toEqual(
      new Set(
        ["Results at every node (CSV)", "Reactions and loads (CSV)", "Heat flows (CSV)", "Mesh and results (VTK)"].map(
          (file) => `Save ${file}: CSV in the units shown, VTK in SI units for ParaView`,
        ),
      ),
    );
  });
});
