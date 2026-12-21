// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry in the four workspaces (SPEC 13.2, 13.3; M19.1, M19.2a). Every command
// the ribbon had before the workspaces is found exactly once, in the workspace, tab and group
// SPEC 13.3 gives it and under the name 13.3 gives it; the registry holds nothing the ribbon
// does not draw but the entries that start nothing yet, which since M25.3 it leaves out (ADR-348
// item 5); and the Tools tab is the same in every workspace. The ribbon is rendered in the states
// of ribbonStates.tsx; each group names the entries it draws (`data-commands`) and each button and
// list the entry it belongs to (`data-entry`), which are held against each other.

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import { COMMANDS, command } from "../src/commands/registry";
import type { Level, Workspace } from "../src/commands/types";
import { tabsOf, TOOLS_TAB, WORKSPACES } from "../src/commands/workspaces";
import { outline, type Shown, STATES, STATIC_RUN, Shell } from "./ribbonStates";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The catalogue of SPEC 13.3, every command of it, as 13.3 writes it: the registry's id for it,
 * the workspace, tab and group, the command's name, its level (L1 unless 13.3 marks it), its cut
 * number (20.2) and the block of a planned one, in 13.3's order; and whether the workbench does
 * it ("built") or holds it as an entry that starts nothing yet ("greyed", M19.2b), which the
 * ribbon does not draw (M25.3). A command of the Tools tab, which is the same in every
 * workspace, stands under "every".
 */
const CATALOGUE: readonly (readonly [
  id: string,
  workspace: Workspace | "every",
  tab: string,
  group: string,
  name: string,
  level: Level,
  cut: number | null,
  planned: string | null,
  drawn: "built" | "greyed",
])[] = [
  ["geometry.import", "prepare", "Geometry", "Import", "Import STEP", 1, null, null, "built"],
  ["geometry.cad", "prepare", "Geometry", "Import", "Create in Triya Solid", 1, null, "after launch", "greyed"],
  ["geometry.iges", "prepare", "Geometry", "Import", "IGES", 1, null, "Phase 1", "greyed"],
  ["geometry.stl", "prepare", "Geometry", "Import", "STL with wrap", 1, null, "Phase 2", "greyed"],
  ["geometry.bodies", "prepare", "Geometry", "Inspect", "Bodies", 1, null, null, "built"],
  ["geometry.check", "prepare", "Geometry", "Inspect", "Check geometry", 1, null, null, "built"],
  ["geometry.small", "prepare", "Geometry", "Inspect", "Small features", 1, null, null, "built"],
  ["geometry.measure", "prepare", "Geometry", "Inspect", "Measure", 1, null, null, "built"],
  ["geometry.mass", "prepare", "Geometry", "Inspect", "Mass properties", 1, null, null, "built"],
  ["geometry.heal", "prepare", "Geometry", "Heal", "Healing options", 2, null, null, "built"],
  ["geometry.reimport", "prepare", "Geometry", "Heal", "Re-import with options", 2, null, null, "built"],
  ["geometry.split", "prepare", "Geometry", "Prepare", "Split by plane", 1, null, null, "built"],
  ["geometry.imprint", "prepare", "Geometry", "Prepare", "Imprint", 1, null, null, "built"],
  ["geometry.share", "prepare", "Geometry", "Prepare", "Share topology", 2, null, null, "built"],
  ["geometry.suppress", "prepare", "Geometry", "Prepare", "Suppress body", 1, null, null, "built"],
  ["geometry.defeature", "prepare", "Geometry", "Prepare", "Defeature", 2, null, null, "built"],
  ["geometry.merge", "prepare", "Geometry", "Prepare", "Merge faces", 2, null, null, "built"],
  ["geometry.collapse", "prepare", "Geometry", "Prepare", "Collapse edges", 2, null, null, "built"],
  ["geometry.preparations", "prepare", "Geometry", "Prepare", "Preparations", 1, null, null, "built"],
  ["geometry.midsurface", "prepare", "Geometry", "Prepare", "Mid-surface", 1, null, "Code_Aster block", "greyed"],
  ["geometry.fasteners", "prepare", "Geometry", "Prepare", "Fasteners", 1, null, "nonlinear block", "greyed"],
  ["geometry.replace", "prepare", "Geometry", "Prepare", "Replace geometry", 1, null, "templates block", "greyed"],
  ["geometry.selection", "prepare", "Geometry", "Selections", "Saved selection", 1, null, null, "built"],
  ["geometry.cadnames", "prepare", "Geometry", "Selections", "From CAD names", 1, null, null, "built"],
  ["geometry.criteria", "prepare", "Geometry", "Selections", "Criteria selection", 1, null, "Phase 1", "greyed"],
  ["geometry.coordinates", "prepare", "Geometry", "Reference", "Coordinate system", 1, null, null, "built"],
  ["mesh.settings", "prepare", "Mesh", "Mesh", "Settings", 1, null, null, "built"],
  ["mesh.estimate", "prepare", "Mesh", "Mesh", "Estimate", 1, null, null, "built"],
  ["mesh.generate", "prepare", "Mesh", "Mesh", "Generate", 1, null, null, "built"],
  ["mesh.convergence", "prepare", "Mesh", "Mesh", "Convergence helper", 1, null, "templates block", "greyed"],
  ["mesh.size.bodies", "prepare", "Mesh", "Size", "Body size", 1, null, null, "built"],
  ["mesh.size.faces", "prepare", "Mesh", "Size", "Face size", 1, null, null, "built"],
  ["mesh.size.edges", "prepare", "Mesh", "Size", "Edge size", 1, null, null, "built"],
  ["mesh.size.vertex", "prepare", "Mesh", "Size", "Vertex size", 2, null, null, "built"],
  ["mesh.size.divisions", "prepare", "Mesh", "Size", "Edge divisions", 2, null, null, "built"],
  ["mesh.size.sphere", "prepare", "Mesh", "Size", "Sphere of influence", 2, null, null, "built"],
  ["mesh.size.box", "prepare", "Mesh", "Size", "Box of influence", 2, null, null, "built"],
  ["mesh.size.gap", "prepare", "Mesh", "Size", "Gap refinement", 2, null, null, "built"],
  ["mesh.method", "prepare", "Mesh", "Method", "Method per body", 2, null, null, "built"],
  ["mesh.sweepable", "prepare", "Mesh", "Method", "Sweepable bodies", 1, null, null, "built"],
  ["mesh.source", "prepare", "Mesh", "Method", "Source and target", 2, null, null, "built"],
  ["mesh.blocks", "prepare", "Mesh", "Method", "Blocks", 2, null, null, "built"],
  ["mesh.inflation", "prepare", "Mesh", "Method", "Inflation layers", 1, null, "Phase 1", "greyed"],
  ["mesh.shell", "prepare", "Mesh", "Method", "Shell mesh", 1, null, "Code_Aster block", "greyed"],
  ["mesh.quality.report", "prepare", "Mesh", "Quality", "Quality report", 1, null, null, "built"],
  ["mesh.quality.worst", "prepare", "Mesh", "Quality", "Worst elements", 1, null, null, "built"],
  ["mesh.quality.colour", "prepare", "Mesh", "Quality", "Colour by quality", 1, null, null, "built"],
  ["mesh.quality.section", "prepare", "Mesh", "Quality", "Section cut", 1, null, null, "built"],
  ["mesh.quality.repair", "prepare", "Mesh", "Quality", "Repair", 2, null, null, "built"],
  ["mesh.export", "prepare", "Mesh", "Export", "Mesh file", 2, null, null, "built"],
  ["materials.new", "model", "Materials", "Materials", "New material", 1, null, null, "built"],
  ["materials.library", "model", "Materials", "Materials", "Library", 1, null, null, "built"],
  ["materials.assign", "model", "Materials", "Materials", "Assign to bodies", 1, null, null, "built"],
  ["materials.plasticity", "model", "Materials", "Materials", "Plasticity", 1, null, "first nonlinear slice", "greyed"],
  ["materials.orthotropic", "model", "Materials", "Materials", "Orthotropic", 1, null, "Phase 1", "greyed"],
  ["connections.bonds", "model", "Connections", "Bonds", "Bonds", 1, null, null, "built"],
  ["connections.redetect", "model", "Connections", "Bonds", "Re-detect", 1, null, null, "built"],
  ["connections.swap", "model", "Connections", "Bonds", "Swap sides", 2, null, null, "built"],
  ["connections.contact", "model", "Connections", "Contact", "Contact pair", 1, null, "first nonlinear slice", "greyed"],
  ["connections.find", "model", "Connections", "Contact", "Find contacts", 1, null, "first nonlinear slice", "greyed"],
  ["connections.bolt", "model", "Connections", "Contact", "Bolt pretension", 1, null, "rest of nonlinear", "greyed"],
  ["connections.remote", "model", "Connections", "Contact", "Remote point", 1, null, "rest of nonlinear", "greyed"],
  ["connections.spring", "model", "Connections", "Contact", "Spring", 1, null, "rest of nonlinear", "greyed"],
  ["supports.fixed", "model", "Supports", "Structural", "Fixed", 1, null, null, "built"],
  ["supports.displacement", "model", "Supports", "Structural", "Displacement", 1, null, null, "built"],
  ["supports.frictionless", "model", "Supports", "Structural", "Frictionless", 1, null, null, "built"],
  ["supports.symmetry", "model", "Supports", "Structural", "Symmetry", 1, null, null, "built"],
  ["supports.elastic", "model", "Supports", "Structural", "Elastic support", 2, null, null, "built"],
  ["supports.cylindrical", "model", "Supports", "Structural", "Cylindrical", 2, null, null, "built"],
  ["supports.remote", "model", "Supports", "Structural", "Remote displacement", 1, null, "rest of nonlinear", "greyed"],
  ["loads.force", "model", "Loads", "Structural", "Force", 1, null, null, "built"],
  ["loads.pressure", "model", "Loads", "Structural", "Pressure", 1, null, null, "built"],
  ["loads.remote", "model", "Loads", "Structural", "Remote force and moment", 2, null, null, "built"],
  ["loads.hydrostatic", "model", "Loads", "Structural", "Hydrostatic pressure", 2, null, null, "built"],
  ["loads.bearing", "model", "Loads", "Structural", "Bearing load", 2, null, null, "built"],
  ["loads.line", "model", "Loads", "Structural", "Line load", 2, null, null, "built"],
  ["loads.pressure_formula", "model", "Loads", "Structural", "Pressure by formula", 2, null, null, "built"],
  ["loads.gravity", "model", "Loads", "Body", "Gravity", 1, null, null, "built"],
  ["loads.acceleration", "model", "Loads", "Body", "Acceleration", 2, null, null, "built"],
  ["loads.centrifugal", "model", "Loads", "Body", "Rotational velocity", 2, null, null, "built"],
  ["loads.temperature", "model", "Loads", "Body", "Thermal condition", 1, null, null, "built"],
  ["loads.fixed_temperature", "model", "Loads", "Thermal", "Temperature", 1, null, null, "built"],
  ["loads.convection", "model", "Loads", "Thermal", "Convection", 1, null, null, "built"],
  ["loads.heat_flux", "model", "Loads", "Thermal", "Heat flux", 1, null, null, "built"],
  ["loads.heat_flow", "model", "Loads", "Thermal", "Heat flow", 2, null, null, "built"],
  ["loads.heat_generation", "model", "Loads", "Thermal", "Heat generation", 2, null, null, "built"],
  ["loads.radiation", "model", "Loads", "Thermal", "Radiation", 2, null, null, "built"],
  ["loads.cases", "model", "Loads", "Cases", "Load cases and combinations", 2, null, null, "built"],
  ["loads.steps", "model", "Loads", "Cases", "Load steps", 1, null, "first nonlinear slice", "greyed"],
  ["analysis.type", "model", "Analysis", "Type", "Analysis type", 1, null, null, "built"],
  ["analysis.settings", "model", "Analysis", "Type", "Analysis settings", 1, null, null, "built"],
  ["analysis.outputs", "model", "Analysis", "Type", "Output requests", 2, null, null, "built"],
  ["analysis.large", "model", "Analysis", "Type", "Large deflection", 1, null, "first nonlinear slice", "greyed"],
  ["analysis.buckling", "model", "Analysis", "Type", "Buckling", 1, null, "rest of nonlinear", "greyed"],
  ["solve.check", "solve", "Solve", "Check", "Check model", 1, null, null, "built"],
  ["solve.control", "solve", "Solve", "Run", "Estimate", 1, null, null, "built"],
  ["solve.run", "solve", "Solve", "Run", "Run", 1, null, null, "built"],
  ["solve.stop", "solve", "Solve", "Run", "Stop limit", 1, null, null, "built"],
  ["solve.cancel", "solve", "Solve", "Run", "Cancel", 1, null, null, "built"],
  ["solve.settings", "solve", "Solve", "Solver", "Solver settings", 2, null, null, "built"],
  ["solve.threads", "solve", "Solve", "Solver", "Threads", 3, null, null, "built"],
  ["solve.deck", "solve", "Solve", "Files", "Solver input", 3, null, null, "built"],
  ["solve.log", "solve", "Solve", "Files", "Solver log", 1, null, null, "built"],
  ["solve.raw", "solve", "Solve", "Files", "Raw output", 3, null, null, "built"],
  ["solve.runs", "solve", "Solve", "Runs", "Runs", 1, null, null, "built"],
  ["solve.compare", "solve", "Solve", "Runs", "Compare runs", 1, null, "Phase 1", "greyed"],
  ["results.quantity", "results", "Results", "Display", "Quantity", 1, null, null, "built"],
  ["results.component", "results", "Results", "Display", "Component", 1, null, null, "built"],
  ["results.deformation", "results", "Results", "Display", "Deformed shape", 1, null, null, "built"],
  ["results.legend", "results", "Results", "Display", "Legend", 1, null, null, "built"],
  ["results.animate", "results", "Results", "Display", "Animate", 1, null, null, "built"],
  ["results.unaveraged", "results", "Results", "Display", "Unaveraged results", 1, null, "Phase 1", "greyed"],
  ["results.probe", "results", "Results", "Query", "Probe", 1, null, null, "built"],
  ["results.minmax", "results", "Results", "Query", "Min and max", 1, null, null, "built"],
  ["results.statistics", "results", "Results", "Query", "Statistics", 1, null, null, "built"],
  ["results.details", "results", "Results", "Query", "Reactions", 1, null, null, "built"],
  ["results.safety", "results", "Results", "Query", "Safety factor", 1, null, null, "built"],
  ["results.linearize", "results", "Results", "Query", "Linearize", 2, null, null, "built"],
  ["results.contact", "results", "Results", "Query", "Contact results", 1, null, "first nonlinear slice", "greyed"],
  ["results.path", "results", "Results", "Plots", "Path plot", 2, null, null, "built"],
  ["results.xy", "results", "Results", "Plots", "XY plot", 2, null, null, "built"],
  ["results.view.cut", "results", "Results", "View", "Cut plane", 1, null, null, "built"],
  ["results.iso", "results", "Results", "View", "Iso-surface", 1, null, null, "built"],
  ["results.threshold", "results", "Results", "View", "Threshold", 1, null, null, "built"],
  ["results.view.saved", "results", "Results", "View", "Saved views", 1, null, null, "built"],
  ["results.capture", "results", "Results", "View", "Capture", 1, null, null, "built"],
  ["results.export.csv", "results", "Results", "Export", "CSV", 1, null, null, "built"],
  ["results.export.vtk", "results", "Results", "Export", "VTK", 1, null, null, "built"],
  ["results.share", "results", "Results", "Export", "Share link", 1, null, null, "built"],
  ["report.sections", "results", "Report", "Report", "Sections", 1, null, null, "built"],
  ["report.title", "results", "Report", "Report", "Title block", 1, null, null, "built"],
  ["report.figures", "results", "Report", "Report", "Figures", 1, null, null, "built"],
  ["report.open", "results", "Report", "Report", "Generate", 1, null, null, "built"],
  ["report.verification", "results", "Report", "Report", "Verification record", 1, null, "first releases after launch", "greyed"],
  ["tools.info", "every", "Tools", "Model", "Model info", 1, null, null, "built"],
  ["tools.units", "every", "Tools", "Model", "Units", 1, null, null, "built"],
  ["tools.start", "every", "Tools", "File", "Start page", 1, null, null, "built"],
  ["tools.new", "every", "Tools", "File", "New project", 1, null, null, "built"],
  ["tools.examples", "every", "Tools", "File", "Examples", 1, null, null, "built"],
  ["tools.open", "every", "Tools", "File", "Open", 1, null, null, "built"],
  ["tools.duplicate", "every", "Tools", "File", "Duplicate", 1, null, null, "built"],
  ["tools.showall", "every", "Tools", "View", "Show all", 1, null, null, "built"],
  ["tools.section", "every", "Tools", "View", "Section view", 1, null, null, "built"],
  ["tools.render", "every", "Tools", "View", "Render mode", 1, null, null, "built"],
  ["tools.views", "every", "Tools", "View", "Named views", 1, null, null, "built"],
  ["tools.undo", "every", "Tools", "History", "Undo and redo", 1, null, null, "greyed"],
  ["tools.guide", "every", "Tools", "Help", "User guide", 1, null, null, "built"],
  ["tools.keys", "every", "Tools", "Help", "Keyboard map", 1, null, null, "built"],
  ["tools.feedback", "every", "Tools", "Help", "Feedback", 1, null, null, "built"],
];

/** The commands M19.2b added that the workbench already does: each opens the panel or draws the
 * quantity that does it (ADR-178). */
const DOORS: Readonly<Record<string, string>> = {
  "geometry.coordinates": "coordinates",
  "materials.assign": "bodies",
  "analysis.settings": "analysis",
  "solve.stop": "control",
  "solve.settings": "control",
  // The thread count's read-only line is in the simulation control (M23.5b, ADR-378).
  "solve.threads": "control",
  "solve.deck": "run",
  "solve.log": "run",
  "solve.raw": "run",
  "solve.runs": "runs",
  "results.share": "run",
  "report.sections": "report",
  "report.title": "report",
  "report.figures": "report",
};

/** The two of them that are commands of the run shown. */
const RUN_DOORS = ["results.minmax", "results.safety"];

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

/**
 * The commands of SPEC 13.3 that the ribbon works with several controls, each with the labels of
 * its parts (ADR-173 reading 2). Since M25.3 no frame with the command's name stands round them.
 */
const PARTS: Readonly<Record<string, readonly string[]>> = {
  "results.legend": ["Colours", "Bands", "Log scale", "Smooth", "Range", "Fixed range"],
  "results.animate": ["Play", "Pause", "Stop", "Speed", "Scale"],
  "results.capture": ["Screenshot", "Record video", "Save GIF"],
  "results.export.csv": ["Nodes CSV", "Reactions CSV", "Heat flows CSV"],
};

/** One entry as a group draws it. */
type Drawn = {
  state: string;
  workspace: Workspace;
  tab: string;
  group: string;
  id: string;
  /** What it is drawn with: its button, or the buttons and lists that are its parts, in order. */
  elements: Element[];
  /** The labels of its buttons and lists: its own, or those of its parts. */
  labels: string[];
};

const label = (element: Element) => (element.querySelector("span")?.textContent ?? "").replace(/\s+/g, " ").trim();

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
          const drawn = Array.from(group.querySelectorAll(".ribbon-group-body [data-entry]"));
          // What a group draws belongs to the entries it names, in their order, and to no other.
          expect([...new Set(drawn.map((element) => element.getAttribute("data-entry")))], where).toEqual(ids);
          for (const id of ids) {
            const elements = drawn.filter((element) => element.getAttribute("data-entry") === id);
            controls += elements.length;
            for (const element of elements) expect(element.matches("button, .ribbon-row") && element.querySelectorAll("button, select").length <= 1, where).toBe(true);
            all.push({
              state: state.name,
              workspace: workspace.id,
              tab: tab.name,
              group: group.querySelector(".ribbon-group-label")?.textContent ?? "",
              id,
              elements,
              labels: elements.map(label),
            });
          }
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
  it("holds the catalogue of SPEC 13.3, entry for entry: workspace, tab, group, name, level, cut and planned block, in 13.3's order", () => {
    expect(
      COMMANDS.map(({ id, workspace, tab, group, name, level, cut, planned, kind }) => [
        id,
        workspace,
        tab,
        group,
        name,
        level,
        cut,
        planned,
        kind === "greyed" ? "greyed" : "built",
      ]),
    ).toEqual(CATALOGUE);
    expect(new Set(COMMANDS.map(({ id }) => id)).size).toBe(COMMANDS.length);
    for (const entry of COMMANDS) {
      // The tab is one of its workspace's, and the group one of the tab's (SPEC 13.2, 13.3).
      const tabs = entry.workspace === "every" ? [TOOLS_TAB] : tabsOf(entry.workspace).filter((tab) => tab !== TOOLS_TAB);
      expect(tabs.find(({ name }) => name === entry.tab)?.groups, `${entry.id} is in a group of a tab of its workspace`).toContain(entry.group);
      // A planned command and a cut-line command are not built yet, and a cut-line one is a launch command.
      if (entry.planned !== null || entry.cut !== null) expect(entry.kind, entry.id).toBe("greyed");
      if (entry.cut !== null) expect(entry.planned, entry.id).toBeNull();
      expect(entry.shortcut === null || entry.shortcut !== "", entry.id).toBe(true);
      // What it does: a command starts something, a list or a command with parts is its control.
      if (entry.kind === "action") {
        expect(typeof entry.run, entry.id).toBe("function");
        expect(entry.tooltip, entry.id).not.toBe("");
        expect(entry.icon, entry.id).toBeTruthy();
      } else if (entry.kind === "control") {
        expect(typeof entry.parts, entry.id).toBe("function");
      } else {
        // A greyed entry starts nothing, and its tooltip says why: the block it is planned for, or
        // that it is not available yet (SPEC 13.2 rule 6, ADR-173 reading 1).
        expect("run" in entry || "parts" in entry, entry.id).toBe(false);
        expect(entry.icon, entry.id).toBeTruthy();
        const ending = entry.planned === null ? ". Not available yet." : `. Planned: ${entry.planned}.`;
        expect(entry.tooltip.endsWith(ending), `${entry.id}: "${entry.tooltip}" ends with "${ending}"`).toBe(true);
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

  it("draws every entry that works in the workspace, tab and group it names, under its name, once in a workspace", () => {
    const all = drawAll();
    const names = new Map<string, Set<string>>();
    for (const drawn of all) {
      const where = `${drawn.state}, ${drawn.workspace} / ${drawn.tab} / ${drawn.group}: ${drawn.labels.join(", ")}`;
      const entry = COMMANDS.find(({ id }) => id === drawn.id);
      expect(entry, `${where} is an entry of the registry`).toBeDefined();
      if (entry === undefined) continue;
      // An entry that starts nothing yet is not drawn (ADR-348 item 5).
      expect(entry.kind, where).not.toBe("greyed");
      // A command is drawn as one button; a list or a command with several controls as its parts,
      // each a button or a list with its label.
      if (entry.kind === "action") expect(drawn.elements.map((element) => element.tagName), where).toEqual(["BUTTON"]);
      else for (const element of drawn.elements) expect(element.matches("button.ribbon-command, .ribbon-row"), where).toBe(true);
      expect([entry.workspace === "every" ? drawn.workspace : entry.workspace, entry.tab, entry.group], where).toEqual([
        drawn.workspace,
        drawn.tab,
        drawn.group,
      ]);
      for (const name of drawn.labels) names.set(drawn.id, (names.get(drawn.id) ?? new Set()).add(name));
    }
    // No entry is drawn twice in one workspace of one state.
    const places = all.map((drawn) => `${drawn.state}|${drawn.workspace}|${drawn.id}`);
    expect(new Set(places).size).toBe(places.length);
    // Every entry that works is drawn in some state: a command and a list under its name, a
    // command with several controls under the labels of its parts.
    for (const entry of COMMANDS.filter(({ kind }) => kind !== "greyed")) {
      const drawnAs = [...(names.get(entry.id) ?? [])];
      if (PARTS[entry.id] === undefined) expect(drawnAs, `${entry.id} is drawn, and under its name`).toContain(entry.name);
      else expect(drawnAs, `${entry.id} is drawn as its parts`).toEqual(expect.arrayContaining([...(PARTS[entry.id] ?? [])]));
    }
    expect(Object.keys(PARTS).sort()).toEqual(
      COMMANDS.filter((entry) => entry.kind === "control" && !(names.get(entry.id) ?? new Set()).has(entry.name))
        .map(({ id }) => id)
        .sort(),
    );
  });

  /** Greyed commands switched on by a later task, each with its task. */
  const BUILT_SINCE = [
    "geometry.measure", // M20.10e
    "geometry.mass", // M20.10e
    "geometry.check", // M20.10a
    "geometry.small", // M20.10a
    "geometry.heal", // M20.10a
    "geometry.reimport", // M20.10a
    "geometry.selection", // M20.10d
    "geometry.cadnames", // M20.10d
    "geometry.preparations", // M20.10b
    "geometry.split", // M20.10c
    "geometry.imprint", // M20.10c
    "geometry.suppress", // M20.10c
    "geometry.defeature", // M20.10i
    "geometry.merge", // M20.10i
    "geometry.collapse", // M20.10i
    "mesh.size.vertex", // M20.10f
    "mesh.size.divisions", // M20.10f
    "mesh.size.sphere", // M20.10f
    "mesh.size.box", // M20.10f
    "mesh.size.gap", // M20.10f
    "mesh.method", // M20.10f
    "mesh.sweepable", // M20.10f
    "mesh.source", // M20.10f
    "mesh.quality.report", // M20.9c
    "mesh.quality.worst", // M20.9c
    "mesh.quality.colour", // M20.9c
    "mesh.quality.section", // M20.9c
    "mesh.quality.repair", // M20.9c
    "mesh.estimate", // M20.11
    "geometry.share", // M20.10g
    "connections.redetect", // M20.13b
    "connections.swap", // M20.27
    "mesh.export", // M20.10h
    "results.path", // M21.5
    "results.linearize", // M21.1
    "supports.cylindrical", // M21.2
    "loads.bearing", // M21.3
    "loads.line", // M21.3
    "loads.pressure_formula", // M21.3
    "mesh.blocks", // M20.8c
    "supports.symmetry", // M21.9
    "loads.acceleration", // M21.9
    "loads.heat_flow", // M21.9
    "analysis.outputs", // M21.9
    "solve.check", // M21.9
    "loads.cases", // M21.4
    "results.xy", // M21.5
  ];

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
    // And outside the Tools tab, which is new, the registry holds nothing else that the workbench
    // does but the commands M19.2b added for what it already does in a panel (ADR-178), and the
    // commands built since in their own tasks.
    expect(new Set([...BEFORE.map(([, id]) => id), ...Object.keys(DOORS), ...RUN_DOORS, ...BUILT_SINCE])).toEqual(
      new Set(COMMANDS.filter((entry) => entry.tab !== "Tools" && entry.kind !== "greyed").map((entry) => entry.id)),
    );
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
    const tooltips = new Set(exports.flatMap((drawn) => drawn.elements.map((button) => (button as HTMLButtonElement).title)));
    expect(tooltips).toEqual(
      new Set(
        ["Results at every node (CSV)", "Reactions and loads (CSV)", "Heat flows (CSV)", "Mesh and results (VTK)"].map(
          (file) => `Save ${file}: CSV in the units shown, VTK in SI units for ParaView`,
        ),
      ),
    );
  });
});

/** Every callback the workbench gives the ribbon, each a spy, so that a test sees what a click starts. */
function spied() {
  const calls = {
    onOpen: vi.fn(),
    onAddMaterial: vi.fn(),
    onAddSupport: vi.fn(),
    onAddLoad: vi.fn(),
    onAddLocal: vi.fn(),
    onAddMeshControl: vi.fn(),
    onSaveSelection: vi.fn(),
    onCadSelections: vi.fn(),
    generate: vi.fn(),
    solve: vi.fn(),
    cancel: vi.fn(),
    onHome: vi.fn(),
    onNewProject: vi.fn(),
    onKeyboardMap: vi.fn(),
    onFeedback: vi.fn(),
    onModelInfo: vi.fn(),
    onCheckModel: vi.fn(),
    units: vi.fn(),
  };
  const shown: Shown = {
    open: true,
    multiBody: true,
    onOpen: calls.onOpen,
    onAddMaterial: calls.onAddMaterial,
    onAddSupport: calls.onAddSupport,
    onAddLoad: calls.onAddLoad,
    onAddLocal: calls.onAddLocal,
    onAddMeshControl: calls.onAddMeshControl,
    onSaveSelection: calls.onSaveSelection,
    onCadSelections: calls.onCadSelections,
    generate: { run: calls.generate, disabled: null },
    solve: { run: calls.solve, disabled: null },
    cancel: calls.cancel,
    onHome: calls.onHome,
    onNewProject: calls.onNewProject,
    onKeyboardMap: calls.onKeyboardMap,
    onFeedback: calls.onFeedback,
    onModelInfo: calls.onModelInfo,
    onCheckModel: calls.onCheckModel,
  };
  return { calls, shown };
}

/** The first element the tab shown draws for an entry, or null when it is not drawn. */
function drawnOf(ribbon: HTMLElement, id: string): Element | null {
  return Array.from(ribbon.querySelectorAll(".ribbon-panel [data-entry]")).find((element) => element.getAttribute("data-entry") === id) ?? null;
}

describe("the rest of the catalogue (M19.2b, M25.3)", () => {
  it("draws no entry that starts nothing yet, planned or not built, in either mode (M25.3, ADR-348 item 5)", () => {
    const greyed = COMMANDS.filter((entry) => entry.kind === "greyed");
    expect(greyed.length).toBeGreaterThan(20);
    // A greyed support or load would be offered where the analysis takes its group, so two analyses cover them all.
    for (const mode of ["advanced", "simple"] as const) {
      for (const analysis of ["linear_static", "steady_thermal"] as const) {
        const { shown } = spied();
        for (const workspace of WORKSPACES) {
          const view = render(
            <ModeContext.Provider value={mode}>
              <Shell workspace={workspace.id} shown={{ ...shown, analysis }} result={STATIC_RUN} />
            </ModeContext.Provider>,
          );
          const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
          for (const tab of tabsOf(workspace.id)) {
            fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
            const where = `${mode}, ${analysis}, ${workspace.name} / ${tab.name}`;
            for (const entry of greyed) {
              expect(drawnOf(ribbon, entry.id), `${where}: ${entry.id}`).toBeNull();
              expect(within(ribbon).queryByRole("button", { name: entry.name }), `${where}: ${entry.name}`).toBeNull();
            }
            // Nothing in the tab is marked as starting nothing, and no "planned" tag is drawn.
            expect(ribbon.querySelectorAll('[aria-disabled="true"], .ribbon-greyed, .ribbon-tag'), where).toHaveLength(0);
            // A group left with nothing to draw is not drawn.
            for (const group of ribbon.querySelectorAll(".ribbon-panel fieldset.ribbon-group")) {
              expect(group.querySelectorAll("button, select").length, `${where}: ${group.getAttribute("data-group")}`).toBeGreaterThan(0);
            }
          }
          view.unmount();
        }
      }
    }
    // The registry keeps them, each in its place, for the command search and the roadmap.
    expect(greyed.filter((entry) => entry.planned !== null).length).toBe(25);
  });

  it("opens, with each command added for what the workbench already does, the panel that does it", () => {
    const { calls, shown } = spied();
    const found: string[] = [];
    for (const workspace of WORKSPACES) {
      const view = render(<Shell workspace={workspace.id} shown={shown} result={STATIC_RUN} />);
      const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
      for (const tab of tabsOf(workspace.id)) {
        fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
        for (const [id, item] of Object.entries(DOORS)) {
          const element = drawnOf(ribbon, id);
          if (element === null) continue;
          found.push(id);
          calls.onOpen.mockClear();
          fireEvent.click(element);
          expect(calls.onOpen.mock.calls, id).toEqual([[item]]);
        }
        for (const id of RUN_DOORS) if (drawnOf(ribbon, id) !== null) found.push(id);
      }
      view.unmount();
    }
    expect(found.sort()).toEqual([...Object.keys(DOORS), ...RUN_DOORS].sort());
  });
});

describe("the Geometry tab's Selections group (M20.10d)", () => {
  it("saves the viewer's selection from Saved selection and adds the CAD file's NS_ names from From CAD names", () => {
    const { calls, shown } = spied();
    const view = render(<Shell workspace="prepare" shown={shown} result={null} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    fireEvent.click(within(ribbon).getByRole("tab", { name: "Geometry" }));
    const save = drawnOf(ribbon, "geometry.selection") as HTMLButtonElement;
    const cad = drawnOf(ribbon, "geometry.cadnames") as HTMLButtonElement;
    expect(save.disabled || save.getAttribute("aria-disabled") === "true").toBe(false);
    fireEvent.click(save);
    expect(calls.onSaveSelection).toHaveBeenCalledTimes(1);
    fireEvent.click(cad);
    expect(calls.onCadSelections).toHaveBeenCalledTimes(1);
    expect(command("geometry.selection").shortcut).toBe("N");
    view.unmount();
  });

  it("offers neither before the setup starts, since the setup holds the saved selections", () => {
    const { calls, shown } = spied();
    const view = render(<Shell workspace="prepare" shown={{ ...shown, open: false }} result={null} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    fireEvent.click(within(ribbon).getByRole("tab", { name: "Geometry" }));
    for (const id of ["geometry.selection", "geometry.cadnames"]) {
      const element = drawnOf(ribbon, id) as HTMLButtonElement;
      fireEvent.click(element);
    }
    expect(calls.onSaveSelection).not.toHaveBeenCalled();
    expect(calls.onCadSelections).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe("Solve / Check's Check model (SPEC 13.3, 10.5; M21.9)", () => {
  it("runs the checks before a run once the setup has started, and waits for it before", () => {
    const { calls, shown } = spied();
    const view = render(<Shell workspace="solve" shown={shown} result={null} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    fireEvent.click(within(ribbon).getByRole("tab", { name: "Solve" }));
    fireEvent.click(drawnOf(ribbon, "solve.check") as Element);
    expect(calls.onCheckModel).toHaveBeenCalledTimes(1);
    expect(calls.onOpen).not.toHaveBeenCalled();
    view.unmount();
    const closed = render(<Shell workspace="solve" shown={{ ...shown, open: false }} result={null} />);
    const before = within(closed.container).getByRole("toolbar", { name: "Ribbon" });
    fireEvent.click(within(before).getByRole("tab", { name: "Solve" }));
    const element = drawnOf(before, "solve.check") as HTMLButtonElement;
    expect(element.title).toContain("Start the setup first");
    fireEvent.click(element);
    expect(calls.onCheckModel).toHaveBeenCalledTimes(1);
    closed.unmount();
  });
});

describe("the Tools tab's Examples and Duplicate (SPEC 13.3; M22.7)", () => {
  function toolsTab(shown: Shown) {
    const view = render(<Shell workspace="prepare" shown={shown} result={null} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    fireEvent.click(within(ribbon).getByRole("tab", { name: "Tools" }));
    const examples = drawnOf(ribbon, "tools.examples") as HTMLButtonElement;
    const duplicate = drawnOf(ribbon, "tools.duplicate") as HTMLButtonElement;
    return { view, examples, duplicate };
  }

  it("draws both in the File group, after New project and Open as 13.3 lists them", () => {
    const { view } = toolsTab(spied().shown);
    const file = view.container.querySelector('.ribbon-panel [data-group="File"]') as HTMLElement;
    const ids = Array.from(file.querySelectorAll("[data-entry]"), (element) => element.getAttribute("data-entry"));
    expect([...new Set(ids)]).toEqual(["tools.start", "tools.new", "tools.examples", "tools.open", "tools.duplicate"]);
  });

  it("goes to the start page's Examples from Examples, in every state of the workbench", () => {
    for (const over of [{}, { open: false }, { held: "Held." }, { duplicate: { run: vi.fn(), unavailable: "Not now." } }]) {
      const onExamples = vi.fn();
      const { view, examples } = toolsTab({ ...spied().shown, onExamples, ...over });
      expect(examples.disabled).toBe(false);
      expect(examples.title).toBe("Go to the start page's examples, which open read-only and can be copied into your projects");
      fireEvent.click(examples);
      expect(onExamples).toHaveBeenCalledTimes(1);
      view.unmount();
    }
  });

  it("copies the open project from Duplicate where it can", () => {
    const run = vi.fn();
    const { duplicate } = toolsTab({ ...spied().shown, duplicate: { run, unavailable: null } });
    expect(duplicate.disabled).toBe(false);
    expect(duplicate.title).toBe("Copy this project, its geometries and setups but not its meshes, runs or reports, and open the copy");
    fireEvent.click(duplicate);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("greys Duplicate with the workbench's reason, and starts nothing", () => {
    const run = vi.fn();
    const reason = "An example is not duplicated: Copy to my projects makes a copy of your own.";
    const { duplicate } = toolsTab({ ...spied().shown, duplicate: { run, unavailable: reason } });
    expect(duplicate.disabled).toBe(true);
    expect(duplicate.title).toBe(reason);
    fireEvent.click(duplicate);
    expect(run).not.toHaveBeenCalled();
  });

  it("greys Duplicate for an account held to reading with the line's words, over any other reason", () => {
    for (const unavailable of [null, "Not now."]) {
      const run = vi.fn();
      const { view, duplicate } = toolsTab({ ...spied().shown, held: "Held to reading.", duplicate: { run, unavailable } });
      expect(duplicate.disabled).toBe(true);
      expect(duplicate.title).toBe("Held to reading.");
      fireEvent.click(duplicate);
      expect(run).not.toHaveBeenCalled();
      view.unmount();
    }
  });
});

describe("the Tools tab's File group after the app menu (M19.2c)", () => {
  it("starts a new project from New project and goes to the projects from Open and Start page, as the app menu does", () => {
    const { calls, shown } = spied();
    const view = render(<Shell workspace="model" shown={shown} result={STATIC_RUN} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    fireEvent.click(within(ribbon).getByRole("tab", { name: "Tools" }));
    fireEvent.click(drawnOf(ribbon, "tools.new") as Element);
    expect(calls.onNewProject).toHaveBeenCalledTimes(1);
    expect(calls.onHome).not.toHaveBeenCalled();
    fireEvent.click(drawnOf(ribbon, "tools.open") as Element);
    fireEvent.click(drawnOf(ribbon, "tools.start") as Element);
    expect(calls.onHome).toHaveBeenCalledTimes(2);
    expect(calls.onNewProject).toHaveBeenCalledTimes(1);
  });
});
