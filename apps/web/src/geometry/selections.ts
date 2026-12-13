// SPDX-License-Identifier: AGPL-3.0-or-later
// What the saved selections panel shows of a saved selection (SPEC 3.3; M20.10d, ADR-231): what it
// holds, how many, and their total area (faces), length (edges) or volume (bodies), read from the
// preparation's topology. Pure.

import type { SavedSelection, SelectionEntity, Topology } from "@clearfea/spec";
import type { SelectionFilter } from "../commands/selection";

/** The size a saved selection's readout gives: the total area, length or volume of what it holds. */
export type SizeKind = "area" | "length" | "volume";

/** The entities of the preparation a saved selection may hold: all but a mesh's elements (M20.9c). */
export type ModelEntity = Exclude<SelectionEntity, "elements">;

/** The kind of size of each entity of the preparation. */
export const SIZE_OF: Readonly<Record<ModelEntity, SizeKind>> = { faces: "area", edges: "length", bodies: "volume" };

/** A saved selection's readout: how many of its tags the topology has, and their total size in SI units. */
export interface SelectionSize {
  count: number;
  kind: SizeKind;
  /** Square metres, metres or cubic metres; null when the topology has none of them. */
  total: number | null;
  /** Tags the topology does not have, which the setup's check names. */
  missing: number[];
}

/** The readout of a saved selection against the topology of the preparation it is on. */
export function selectionSize(selection: Pick<SavedSelection, "entity" | "tags">, topology: Pick<Topology, "bodies" | "faces" | "edges">): SelectionSize {
  // A mesh's elements (M20.9c) are counted; their sizes are not the topology's.
  if (selection.entity === "elements") return { count: new Set(selection.tags).size, kind: "volume", total: null, missing: [] };
  const entity = selection.entity;
  const sizes = new Map<number, number>(
    selection.entity === "faces"
      ? topology.faces.map((f) => [f.tag, f.area])
      : selection.entity === "edges"
        ? (topology.edges ?? []).map((e) => [e.tag, e.length])
        : topology.bodies.map((b) => [b.tag, b.volume]),
  );
  const tags = [...new Set(selection.tags)];
  const found = tags.filter((tag) => sizes.has(tag));
  return {
    count: found.length,
    kind: SIZE_OF[entity],
    total: found.length === 0 ? null : found.reduce((sum, tag) => sum + (sizes.get(tag) ?? 0), 0),
    missing: tags.filter((tag) => !sizes.has(tag)).sort((a, b) => a - b),
  };
}

/** The entity a selection filter picks, as a saved selection holds it; null for vertices, which no saved selection holds. */
export function entityOfFilter(filter: SelectionFilter): ModelEntity | null {
  return filter === "vertices" ? null : filter;
}

/**
 * What the viewer has selected to save, for Saved selection (N): the selection of the filter last
 * chosen when it holds anything, or else the first of faces, edges and bodies that does. Null when
 * nothing that a saved selection can hold is selected.
 */
export function selectionToSave(
  filter: SelectionFilter,
  picked: Readonly<Record<SelectionFilter, ReadonlySet<number>>>,
): { entity: ModelEntity; tags: number[] } | null {
  const chosen = entityOfFilter(filter);
  const order: ModelEntity[] = [...(chosen === null ? [] : [chosen]), "faces", "edges", "bodies"];
  for (const entity of order) {
    const tags = picked[entity];
    if (tags.size > 0) return { entity, tags: [...tags].sort((a, b) => a - b) };
  }
  return null;
}

/** A list of tags in words, "3, 7 and 9". */
export function tagList(tags: readonly number[]): string {
  const sorted = [...tags].sort((a, b) => a - b);
  return sorted.length <= 1 ? sorted.join("") : `${sorted.slice(0, -1).join(", ")} and ${sorted.at(-1)}`;
}
