// SPDX-License-Identifier: AGPL-3.0-or-later
// The four workspaces (SPEC 13.2, M19.2a): Prepare, Model, Solve and Results, each with the tabs
// 13.2 gives it and, in every tab, the groups of 13.3 in its order. The ribbon draws a workspace
// from this and from the command registry: an entry stands in the workspace, tab and group it
// names itself, in the registry's order, and a group none of whose entries exists yet is not
// drawn. The Tools tab is the same in every workspace.
//
// It also says which workspace a tree node belongs to (rule 2: selecting a node moves there) and
// which mark each workspace carries on the switcher (rule 3: the worst of its nodes').

import { chosenMeshId, namedMeshes, type SimulationSpec } from "@clearfea/spec";
import { controlOf, controlsOf } from "../setup/meshControls";
import { bodyOf, type ItemStatus, localSizeOf, namedMeshOf, worst } from "../setup/spec";
import type { Workspace } from "./types";

/**
 * A tab of a workspace's ribbon: its name and the names of its groups, in 13.3's order. Beside
 * them, how the tab sizes itself to the window (SPEC 13.1; M25.3, ADR-348 item 4):
 *
 * - `leads`: for a group, the commands that stay large when the group steps down to its middle
 *   size, by entry id, or `<entry id>:<part>` for one control of a command with several. A group
 *   that names none keeps its first button large.
 * - `order`: the groups in the order they step down and then fold as the window narrows. A group
 *   it leaves out follows those it names, the rightmost first, which is the order of a tab that
 *   names none: from the right.
 */
export type WorkspaceTab = {
  name: string;
  groups: readonly string[];
  leads?: Readonly<Record<string, readonly string[]>>;
  order?: readonly string[];
};

export type WorkspaceEntry = {
  id: Workspace;
  name: string;
  /** What the workspace is for, as SPEC 13.2 says it: the switcher's tooltip. */
  purpose: string;
  /** Its own tabs; the Tools tab follows them in every workspace. */
  tabs: readonly WorkspaceTab[];
  /** Its key as SPEC 13.10 writes it (M19.12a). */
  shortcut: string;
};

// The Tools tab's File and Help groups are also the title bar's app and Help menus (ADR-180), so
// they are the first to step down and fold; the viewer's tools and the unit system stay longest.
export const TOOLS_TAB: WorkspaceTab = {
  name: "Tools",
  groups: ["Model", "File", "View", "History", "Help"],
  order: ["Help", "File", "View", "Model"],
};

/** The workspaces in the switcher's order; Ctrl+1 to Ctrl+4 open them in this order. */
export const WORKSPACES: readonly WorkspaceEntry[] = [
  {
    id: "prepare",
    shortcut: "Ctrl+1",
    name: "Prepare",
    purpose: "Getting from a STEP file to a model worth meshing, and meshing it",
    tabs: [
      {
        name: "Geometry",
        groups: ["Import", "Inspect", "Heal", "Prepare", "Selections", "Reference"],
        leads: { Inspect: ["geometry.bodies", "geometry.check"], Prepare: ["geometry.split", "geometry.preparations"] },
        // The preparation steps are the largest group and the first to give room; Import, where
        // a project starts, is the last.
        order: ["Prepare", "Inspect", "Heal", "Selections", "Reference", "Import"],
      },
      {
        name: "Mesh",
        groups: ["Mesh", "Size", "Method", "Quality", "Export"],
        leads: {
          Mesh: ["mesh.settings", "mesh.estimate", "mesh.generate"],
          Size: ["mesh.size.bodies", "mesh.size.faces"],
          Method: ["mesh.method"],
          Quality: ["mesh.quality.report"],
        },
        order: ["Size", "Quality", "Method", "Export", "Mesh"],
      },
    ],
  },
  {
    id: "model",
    shortcut: "Ctrl+2",
    name: "Model",
    purpose: "Describing the physics",
    tabs: [
      { name: "Materials", groups: ["Materials"] },
      { name: "Connections", groups: ["Bonds", "Contact"] },
      { name: "Supports", groups: ["Structural"] },
      {
        name: "Loads",
        groups: ["Structural", "Body", "Thermal", "Cases"],
        leads: { Structural: ["loads.force", "loads.pressure"], Body: ["loads.gravity"], Thermal: ["loads.fixed_temperature", "loads.convection"] },
        order: ["Structural", "Thermal", "Body", "Cases"],
      },
      { name: "Analysis", groups: ["Type"] },
    ],
  },
  {
    id: "solve",
    shortcut: "Ctrl+3",
    name: "Solve",
    purpose: "Checking, estimating, running, watching",
    tabs: [
      {
        name: "Solve",
        groups: ["Check", "Run", "Solver", "Files", "Runs"],
        leads: { Run: ["solve.control", "solve.run"] },
        order: ["Files", "Runs", "Solver", "Run", "Check"],
      },
    ],
  },
  {
    id: "results",
    shortcut: "Ctrl+4",
    name: "Results",
    purpose: "Reading results and making the report",
    tabs: [
      {
        name: "Results",
        groups: ["Display", "Query", "Plots", "View", "Export"],
        leads: { Display: ["results.animate:play"], Query: ["results.probe:probe"], View: ["results.view.cut", "results.iso"], Export: ["results.share"] },
        // What is read first stays open longest: the files and the view's tools fold before the
        // queries, and the lists that choose what is drawn fold last.
        order: ["Export", "View", "Plots", "Query", "Display"],
      },
      { name: "Report", groups: ["Report"] },
    ],
  },
];

export function workspaceEntry(id: Workspace): WorkspaceEntry {
  const entry = WORKSPACES.find((workspace) => workspace.id === id);
  if (entry === undefined) throw new Error(`There is no workspace "${id}".`);
  return entry;
}

/** The tabs a workspace's ribbon shows: its own, then Tools. */
export function tabsOf(id: Workspace): readonly WorkspaceTab[] {
  return [...workspaceEntry(id).tabs, TOOLS_TAB];
}

/** The workspace a key opens (Ctrl+1 to Ctrl+4, written as keyName writes it), or null for another key. */
export function workspaceOfKey(key: string | null): Workspace | null {
  return WORKSPACES.find((workspace) => workspace.shortcut === key)?.id ?? null;
}

/** Where a tree node's commands are: its workspace and the tab of it. */
export type Place = { workspace: Workspace; tab: string };

/**
 * The workspace and tab a tree node belongs to: where SPEC 13.3 puts the commands that make and
 * change it. A run belongs to Results once it has results to read and to Solve, where it is
 * watched, until then. The project's list of simulations and a simulation's own row span all
 * four, so they belong to none and leave the workspace as it is.
 */
/**
 * The panels of the geometry shown, opened from the Geometry tab's Inspect and Heal groups
 * (M20.10a), its Prepare group's Preparations, and the open simulation's mapping report (M20.10b).
 */
export const GEOMETRY_PANELS: readonly string[] = [
  "check",
  "small",
  "healing",
  "reimport",
  "preparations",
  "mapping",
  "split",
  "imprint",
  // Share topology (M20.10g).
  "share",
  "suppress",
  // Leave loose faces out, opened from Check geometry's open sheet (M20.22).
  "loose",
  // Fix interferences (M22.13), opened from Check geometry's interferences and the crossing
  // bodies' Warning, never from the ribbon.
  "interferences",
  // Defeature, Merge faces and Collapse edges (M20.10i), also opened from Small features.
  "defeature",
  "merge",
  "collapse",
  // Scale (M20.14), opened from the Geometry panel's units line, never from the ribbon.
  "scale",
];

export function placeOf(item: string, spec: SimulationSpec | null, runHasResults: boolean): Place | null {
  const at = (workspace: Workspace, tab: string): Place => ({ workspace, tab });
  if (item === "simulations" || item === "simulation") return null;
  if (item === "geometry" || item === "bodies" || bodyOf(item) !== null || item === "coordinates") return at("prepare", "Geometry");
  // The geometry's own panels (M20.10a), its preparations (M20.10b) and its steps and suppressed
  // bodies (M20.10c).
  if (GEOMETRY_PANELS.includes(item) || item.startsWith("preparation:") || item.startsWith("suppressed:")) return at("prepare", "Geometry");
  // Saved selections (M20.10d): Geometry / Selections.
  if (item === "selections") return at("prepare", "Geometry");
  if (item === "meshes" || item === "mesh" || item === "sweepable") return at("prepare", "Mesh");
  if (item === "analysis" || item === "outputs") return at("model", "Analysis");
  if (item === "bonds") return at("model", "Connections");
  if (item === "materials") return at("model", "Materials");
  if (item === "supports") return at("model", "Supports");
  if (item === "loads" || item === "loadCases") return at("model", "Loads");
  if (item === "control" || item === "runs") return at("solve", "Solve");
  if (item === "run") return runHasResults ? at("results", "Results") : at("solve", "Solve");
  if (item === "report") return at("results", "Report");
  if (spec === null) return null;
  if ((spec.coordinateSystems ?? []).some((system) => system.id === item)) return at("prepare", "Geometry");
  if ((spec.selections ?? []).some((selection) => selection.id === item)) return at("prepare", "Geometry");
  if (namedMeshOf(spec, item) !== undefined || localSizeOf(spec, item) !== undefined || controlOf(spec, item) !== undefined) {
    return at("prepare", "Mesh");
  }
  if (spec.materials.some((material) => material.id === item)) return at("model", "Materials");
  if (spec.supports.some((support) => support.id === item)) return at("model", "Supports");
  if (spec.loads.some((load) => load.id === item)) return at("model", "Loads");
  return null;
}

export type WorkspaceMarks = Record<Workspace, ItemStatus | null>;

/**
 * The mark each workspace carries on the switcher (SPEC 13.2 rule 3): the worst of the marks the
 * tree shows on the nodes that belong to it, with their notes, so that a missing material is
 * seen from Results. `statuses` is the tree's own map; `geometry` is the mark of the geometry
 * shown, which the tree draws from the geometry's record. A mesh runs do not use does not stop a
 * run and is left out, as it is from the simulation's own mark. A workspace none of whose nodes
 * is in the tree carries no mark.
 */
export function workspaceMarks(
  statuses: ReadonlyMap<string, ItemStatus>,
  spec: SimulationSpec | null,
  geometry: ItemStatus | null,
): WorkspaceMarks {
  const found: Record<Workspace, ItemStatus[]> = { prepare: [], model: [], solve: [], results: [] };
  if (geometry !== null) found.prepare.push(geometry);
  const chosen = spec === null ? null : chosenMeshId(spec);
  const unused = new Set(
    spec === null
      ? []
      : namedMeshes(spec)
          .filter((mesh) => mesh.id !== chosen)
          .flatMap((mesh) => [mesh.id, ...controlsOf(mesh).map((c) => c.item.id)]),
  );
  for (const [item, status] of statuses) {
    if (unused.has(item)) continue;
    // Without a simulation the tree has no Solver, whose mark the workbench still works out: with
    // nothing to stop a run there is nothing to run either (M22.24).
    if (spec === null && item === "control") continue;
    // The report is made from a run with results, and waits for one.
    const place = placeOf(item, spec, true);
    if (place !== null) found[place.workspace].push(status);
  }
  const mark = (list: ItemStatus[]): ItemStatus | null => {
    if (list.length === 0) return null;
    // A node and its group carry the same note; it is said once.
    const { mark, notes } = worst(list);
    return { mark, notes: [...new Set(notes)] };
  };
  return { prepare: mark(found.prepare), model: mark(found.model), solve: mark(found.solve), results: mark(found.results) };
}
