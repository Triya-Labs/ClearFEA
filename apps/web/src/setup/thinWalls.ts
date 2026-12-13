// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for a mesh with bodies meshed without proximity capture (M20.29, ADR-254).
//
// A body the engine refuses over its limit of elements is meshed again with proximity capture off
// on it, and on bodies beside it, and the mesh says so on each (`MeshBody.proximity`, M20.25,
// ADR-248). Such a mesh may meet every limit of the quality gate while a thin wall has one element
// across it, so the user is told where they decide to run: above the Run button and in Messages.
// The Warning stops nothing and is not part of the gate.

import type { MeshQuality } from "@clearfea/spec";

/** The bodies of a mesh that were meshed with proximity capture off, by tag, in the mesh's order. */
export function bodiesWithoutProximity(quality: MeshQuality | null | undefined): number[] {
  return (quality?.bodies ?? []).filter((b) => b.proximity?.code === "proximity_off").map((b) => b.tag);
}

/** At most this many bodies are named in the Warning; the rest are counted. */
const NAMED = 5;

/** "A", "A and B", "A, B and C", and past five names "A, B, C, D, E and 3 more bodies". */
function listed(names: readonly string[]): string {
  const shown = names.slice(0, NAMED);
  const more = names.length - shown.length;
  const all = more > 0 ? [...shown, `${more} more ${more === 1 ? "body" : "bodies"}`] : shown;
  return all.length === 1 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

/**
 * The Warning's words for the bodies named, or null when there is none: what was done and why,
 * what it may mean for the results, and what the user can do, in both modes (a Face size is an L1
 * control of the Mesh tab).
 */
export function thinWallWarning(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  const one = names.length === 1;
  return (
    `To keep the mesh under its limit of elements, ${listed(names)} ${one ? "was" : "were"} meshed without proximity capture, ` +
    `the setting that puts elements across thin walls and narrow gaps. ${one ? "Its" : "Their"} thin walls may have only one element across them, ` +
    "and with one element across a wall the results there can be well off, most of all where the wall bends. " +
    "To refine a wall, add a Face size on its faces on the Mesh tab (half the wall's thickness gives about two elements across) " +
    "and generate the mesh again. The Statistics tab at the bottom of the screen gives the reason for each body."
  );
}
