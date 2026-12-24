// SPDX-License-Identifier: AGPL-3.0-or-later
// What an edit of the setup took out of it (M24.37, ADR-407), for the notice that offers to put it
// back: a material, a support, a load, a mesh's size or method, a mesh's settings, a coordinate
// system, a saved selection, a load case or a combination, whichever way it was deleted. The item
// comes back with everything that named it, since undoing puts the setup before the edit back
// whole. Pure.

import { namedMeshes, savedSelections, type SimulationSpec } from "@clearfea/spec";
import { controlsOf } from "./meshControls";
import { LOAD_CASES_NAME } from "./spec";

export interface Deleted {
  /** The tree item to open once it is back. */
  item: string;
  /** What the notice calls it. */
  name: string;
}

/** Every item of the setup that a Delete takes out: a mesh before its sizes and methods, which go with it. */
function itemsOf(spec: SimulationSpec): (Deleted & { id: string })[] {
  const own = (item: { id: string; name: string }) => ({ id: item.id, item: item.id, name: item.name });
  const meshes = namedMeshes(spec);
  return [
    ...spec.materials.map(own),
    ...spec.supports.map(own),
    ...spec.loads.map(own),
    ...meshes.map(own),
    ...meshes.flatMap((mesh) => controlsOf(mesh).map((control) => own(control.item))),
    ...(spec.coordinateSystems ?? []).map(own),
    ...savedSelections(spec).map(own),
    // These have no row of their own in the tree: their panel lists them.
    ...[...(spec.loadCases ?? []), ...(spec.combinations ?? [])].map(({ id, name }) => ({ id, item: "loadCases", name })),
  ];
}

/** What the edit deleted, or null when it took nothing out. */
export function deletedBy(before: SimulationSpec, after: SimulationSpec): Deleted | null {
  const left = new Set(itemsOf(after).map((item) => item.id));
  const gone = itemsOf(before).filter((item) => !left.has(item.id));
  const [first] = gone;
  if (first === undefined) return null;
  // Every load case and combination together, by the panel's or the tree's one command.
  const name = gone.length > 1 && gone.every((item) => item.item === "loadCases") ? LOAD_CASES_NAME : first.name;
  return { item: first.item, name };
}
