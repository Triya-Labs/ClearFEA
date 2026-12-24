// SPDX-License-Identifier: AGPL-3.0-or-later
// What a right click on a row of the tree offers (M22.18, ADR-397, SPEC 13.1): to delete the item
// of the setup, the generated mesh or the run the row stands for. A row that stands for none (a
// group, a body, the geometry) offers nothing. An item of the setup is removed as its own panel's
// Delete removes it, in the same words. Pure: it says what may be deleted and why not; the hook of
// TreeDelete.tsx asks and deletes.

import {
  itemsInSystem,
  loadKinds,
  type MeshView,
  type NamedMesh,
  namedMeshes,
  type RunView,
  type SimulationSpec,
} from "@clearfea/spec";
import { controlOf, type MeshControl } from "../setup/meshControls";
import { deleteSelection, namedMeshOf, removeItem, selectionOf, showsLoadCases, withoutLoadCases } from "../setup/spec";

export type TreeDeletion =
  /** An item of the setup, by the setup without it. */
  | { kind: "setup"; without: (spec: SimulationSpec) => SimulationSpec }
  /** What was generated for a named mesh, with the mesh's settings too when `settings` is true. */
  | { kind: "mesh"; named: NamedMesh; mesh: MeshView | null; settings: boolean }
  | { kind: "run"; run: RunView };

export interface TreeCommand {
  label: string;
  /** Why it cannot be done now, or null when it can. */
  reason: string | null;
  deletion: TreeDeletion;
}

export const NO_MESH_YET = "No mesh has been generated yet.";
export const MESH_IN_HAND = "The mesh is still being made. Cancel it first.";
export const RUN_IN_HAND = "The run is still solving. Cancel it first.";

/** What the panel of a mesh's size or method calls its Delete. */
function controlLabel(control: MeshControl): string {
  switch (control.kind) {
    case "local":
      return "Delete local size";
    case "divisions":
      return "Delete edge divisions";
    case "region":
      return control.item.shape === "sphere" ? "Delete sphere" : "Delete box";
    case "gap":
      return "Delete gap refinement";
    case "method":
      return "Delete mesh method";
  }
}

function meshCommands(spec: SimulationSpec, named: NamedMesh, mesh: MeshView | null, requested: boolean): TreeCommand[] {
  const inHand = requested || mesh?.status === "meshing" ? MESH_IN_HAND : null;
  return [
    {
      label: mesh?.status === "failed" ? "Delete failed mesh" : mesh?.status === "cancelled" ? "Delete cancelled mesh" : "Delete generated mesh",
      reason: inHand ?? (mesh === null ? NO_MESH_YET : null),
      deletion: { kind: "mesh", named, mesh, settings: false },
    },
    // The last mesh stays, as in its panel: a run needs one.
    ...(namedMeshes(spec).length > 1
      ? [{ label: "Delete mesh and its settings", reason: inHand, deletion: { kind: "mesh" as const, named, mesh, settings: true } }]
      : []),
  ];
}

/** What a right click on the row of this id offers; nothing for a row that has nothing to delete. */
export function treeCommands(
  id: string,
  of: {
    /** The open simulation's setup, or null while none is open. */
    spec: SimulationSpec | null;
    /** The open simulation's runs. */
    runs: readonly RunView[];
    /** The latest mesh of each named mesh that has one. */
    meshes: ReadonlyMap<string, MeshView>;
    /** The named mesh a mesh is being asked for, or null. */
    requesting: string | null;
    /** Why the account may not change anything (M22.2), or null. */
    held: string | null;
  },
): TreeCommand[] {
  const { spec } = of;
  const found = (): TreeCommand[] => {
    const run = of.runs.find((r) => r.id === id);
    if (run !== undefined) {
      return [{ label: "Delete run", reason: run.status === "solving" ? RUN_IN_HAND : null, deletion: { kind: "run", run } }];
    }
    if (spec === null) return [];
    const named = namedMeshOf(spec, id);
    if (named !== undefined) return meshCommands(spec, named, of.meshes.get(named.id) ?? null, of.requesting === named.id);
    const item = (label: string, reason: string | null = null): TreeCommand[] => [
      { label, reason, deletion: { kind: "setup", without: (was) => removeItem(was, id) } },
    ];
    const control = controlOf(spec, id);
    if (control !== undefined) return item(controlLabel(control));
    if (spec.materials.some((m) => m.id === id)) return item("Delete material");
    if (spec.supports.some((s) => s.id === id)) return item("Delete support");
    const load = spec.loads.find((l) => l.id === id);
    if (load !== undefined) return item(`Delete ${loadKinds[load.type].toLowerCase()}`);
    if ((spec.coordinateSystems ?? []).some((c) => c.id === id)) {
      const users = itemsInSystem(spec, id).map((user) => user.name);
      // In the panel's own words.
      const used = `Used by ${users.join(", ")}. Set their axes to global or another system to delete it.`;
      return item("Delete coordinate system", users.length === 0 ? null : used);
    }
    if (selectionOf(spec, id) !== undefined) {
      return [{ label: "Delete saved selection", reason: null, deletion: { kind: "setup", without: (was) => deleteSelection(was, id) } }];
    }
    if (id === "loadCases" && showsLoadCases(spec)) {
      return [{ label: "Delete every load case and combination", reason: null, deletion: { kind: "setup", without: withoutLoadCases } }];
    }
    return [];
  };
  return found().map((command) => (of.held === null ? command : { ...command, reason: of.held }));
}
