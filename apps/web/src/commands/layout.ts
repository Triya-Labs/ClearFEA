// SPDX-License-Identifier: AGPL-3.0-or-later
// The layout table (M19.1): where the ribbon draws each entry of the command registry today, in
// its five tabs, Model, Setup, Mesh, Solve and Results, with the groups and the order they have
// had since ADR-094 and ADR-118. It is the only place that knows the present tabs. M19.2a
// removes it and draws each entry in the workspace, tab and group the entry itself names
// (SPEC 13.2, 13.3).

export type RibbonTab = "model" | "setup" | "mesh" | "solve" | "results";

/** A labelled group of a tab: the ids of its commands, in the order they are drawn. */
export type LayoutGroup = { label: string; commands: readonly string[] };

export type LayoutTab = { id: RibbonTab; label: string; groups: readonly LayoutGroup[] };

export const RIBBON_LAYOUT: readonly LayoutTab[] = [
  {
    id: "model",
    label: "Model",
    groups: [
      { label: "Geometry", commands: ["geometry.import"] },
      { label: "Analysis", commands: ["analysis.type"] },
      { label: "Assembly", commands: ["geometry.bodies", "connections.bonds"] },
    ],
  },
  {
    id: "setup",
    label: "Setup",
    groups: [
      { label: "Materials", commands: ["materials.new", "materials.library"] },
      { label: "Supports", commands: ["supports.fixed", "supports.displacement", "supports.frictionless", "supports.elastic"] },
      {
        label: "Loads",
        commands: [
          "loads.pressure",
          "loads.force",
          "loads.remote",
          "loads.hydrostatic",
          "loads.gravity",
          "loads.centrifugal",
          "loads.temperature",
        ],
      },
      {
        label: "Thermal",
        commands: ["loads.fixed_temperature", "loads.heat_flux", "loads.convection", "loads.radiation", "loads.heat_generation"],
      },
    ],
  },
  {
    id: "mesh",
    label: "Mesh",
    groups: [
      { label: "Mesh", commands: ["mesh.settings", "mesh.generate"] },
      { label: "Local sizes", commands: ["mesh.size.faces", "mesh.size.edges", "mesh.size.bodies"] },
    ],
  },
  {
    id: "solve",
    label: "Solve",
    groups: [
      { label: "Solver", commands: ["solve.control"] },
      { label: "Job", commands: ["solve.run", "solve.cancel"] },
    ],
  },
  {
    id: "results",
    label: "Results",
    groups: [
      { label: "Results", commands: ["results.details"] },
      // The groups of the run shown, drawn while a run has results.
      { label: "Show", commands: ["results.mode", "results.quantity", "results.components", "results.deformation"] },
      { label: "Legend", commands: ["results.legend.colours", "results.legend.bands", "results.legend.range"] },
      {
        label: "Animation",
        commands: ["results.animation.play", "results.animation.stop", "results.animation.speed", "results.animation.scale"],
      },
      { label: "Capture", commands: ["results.capture.screenshot", "results.capture.video"] },
      { label: "View", commands: ["results.view.cut", "results.view.saved", "results.probes.clear"] },
      { label: "Tools", commands: ["results.statistics", "results.iso", "results.threshold"] },
      {
        label: "Export",
        commands: ["results.export.nodes", "results.export.reactions", "results.export.heatFlows", "results.export.vtk"],
      },
      { label: "Report", commands: ["report.open"] },
    ],
  },
];
