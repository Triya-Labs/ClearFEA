// SPDX-License-Identifier: AGPL-3.0-or-later
// The selection filter (SPEC 3.3, 13.1, 13.10; M19.11a, ADR-199): what a click in the viewer
// picks, bodies, faces, edges or vertices. The viewer draws the four filters, a toolbar of their own, from this
// list, and Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P and the keys 1 to 4 choose them. A filter applies when
// the open panel takes what it picks and the viewer can pick it: edges and vertices only on the
// geometry itself, nothing on results. When only one applies it is chosen by itself; otherwise
// the user's last choice stands, or the first that applies when that one does not.
//
// Ctrl+A selects everything shown of the chosen filter, and I opens the selection information;
// `b` turns box select on and off (M19.11b, ADR-200).
// Each filter carries its keys here, so the keyboard map (M19.12a) can list them from one place.

import type { SimulationSpec } from "@clearfea/spec";
import { Box, Dot, type LucideIcon, Slash, Square } from "lucide-react";
import { facesOf, localSizeOf } from "../setup/spec";

export type SelectionFilter = "bodies" | "faces" | "edges" | "vertices";

export type SelectionFilterEntry = {
  id: SelectionFilter;
  /** Its name on the toolbar, as SPEC 3.3 writes it. */
  name: string;
  /** One and many of what it picks, as the viewer's words say them. */
  one: string;
  many: string;
  tooltip: string;
  icon: LucideIcon;
  /** Its keys as SPEC 13.10 writes them: Ctrl and a letter, and a number key. */
  shortcut: string;
  digit: string;
};

/** The four filters in SPEC 3.3's order, which is also the order of the keys 1 to 4. */
export const SELECTION_FILTERS: readonly SelectionFilterEntry[] = [
  { id: "bodies", name: "Body", one: "body", many: "bodies", tooltip: "Click picks whole bodies", icon: Box, shortcut: "Ctrl+B", digit: "1" },
  { id: "faces", name: "Face", one: "face", many: "faces", tooltip: "Click picks faces", icon: Square, shortcut: "Ctrl+F", digit: "2" },
  { id: "edges", name: "Edge", one: "edge", many: "edges", tooltip: "Click picks edges", icon: Slash, shortcut: "Ctrl+E", digit: "3" },
  { id: "vertices", name: "Vertex", one: "vertex", many: "vertices", tooltip: "Click picks vertices, the corners where edges meet", icon: Dot, shortcut: "Ctrl+P", digit: "4" },
];

export const ALL_FILTERS: readonly SelectionFilter[] = SELECTION_FILTERS.map((entry) => entry.id);

export function filterEntry(id: SelectionFilter): SelectionFilterEntry {
  const entry = SELECTION_FILTERS.find((e) => e.id === id);
  if (entry === undefined) throw new Error(`No selection filter "${id}".`);
  return entry;
}

/** What the viewer reads of a key press. */
export type KeyPress = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };

const LETTERS: Readonly<Record<string, SelectionFilter>> = { b: "bodies", f: "faces", e: "edges", p: "vertices" };

/**
 * The filter a key chooses: Ctrl+B, Ctrl+F, Ctrl+E or Ctrl+P, or 1 to 4 on the row of number
 * keys. The number pad's keys are the views' (SPEC 3.5, M19.11d), so they choose none. Null for
 * any other key.
 */
export function filterOfKey(press: KeyPress): SelectionFilter | null {
  if (press.altKey || press.metaKey || press.shiftKey) return null;
  if (press.ctrlKey) return LETTERS[press.key.toLowerCase()] ?? null;
  if (press.code?.startsWith("Numpad")) return null;
  return SELECTION_FILTERS.find((entry) => entry.digit === press.key)?.id ?? null;
}

/** Whether the key is Ctrl+A, select all of the chosen filter. */
export function isSelectAll(press: KeyPress): boolean {
  return press.ctrlKey && !press.altKey && !press.metaKey && !press.shiftKey && press.key.toLowerCase() === "a";
}

/** Whether the key is I, the selection information (SPEC 13.10). */
export function isSelectionInformation(press: KeyPress): boolean {
  return !press.ctrlKey && !press.altKey && !press.metaKey && press.key.toLowerCase() === "i";
}

/** Box select's key (SPEC 3.5, 13.10; M19.11b): `b` alone turns it on and off. Ctrl+B is the body filter's. */
export const BOX_SELECT_KEY = "B";

/** Whether the key is `b` alone, which turns box select on and off. */
export function isBoxSelect(press: KeyPress): boolean {
  return !press.ctrlKey && !press.altKey && !press.metaKey && !press.shiftKey && press.key.toLowerCase() === "b";
}

/** What the viewer can pick in what it draws now. */
export type Pickable = {
  /** Whether it draws results, which are looked at and not picked. */
  results: boolean;
  /** Whether it draws a mesh: its faces and bodies are picked, its edges are elements'. */
  mesh: boolean;
  /** Whether the geometry's topology lists its edges (geometries imported before M2.8 do not). */
  edges: boolean;
};

/**
 * The filters that apply, in the toolbar's order: those the open panel takes (all four when it
 * takes none in particular) that the viewer can pick in what it draws. Vertices are the ends of
 * the geometry's edges, so they need the edges too.
 */
export function filtersThatApply(takes: readonly SelectionFilter[] | null, pickable: Pickable): SelectionFilter[] {
  if (pickable.results) return [];
  const can = (filter: SelectionFilter) =>
    filter === "bodies" || filter === "faces" ? true : pickable.edges && !pickable.mesh;
  return ALL_FILTERS.filter((filter) => (takes === null || takes.includes(filter)) && can(filter));
}

/** The filter in force: the one chosen when it applies, else the first that does; null when none applies. */
export function filterInForce(chosen: SelectionFilter, apply: readonly SelectionFilter[]): SelectionFilter | null {
  return apply.includes(chosen) ? chosen : (apply[0] ?? null);
}

/**
 * What the tree item open in the settings panel takes from the viewer, or null when it takes
 * nothing in particular, so every filter applies. A local size takes what it sizes; a fixed
 * support or a prescribed displacement takes faces or edges (ADR-105); any other support, a load
 * on faces and the bonds take faces. A local size on bodies takes them in its own list and shows
 * their faces, so it takes faces.
 */
export function takesOf(spec: SimulationSpec | null, item: string | null): SelectionFilter[] | null {
  if (spec === null || item === null) return null;
  const local = localSizeOf(spec, item);
  if (local !== undefined) return [local.scope === "edges" ? "edges" : "faces"];
  const support = spec.supports.find((s) => s.id === item);
  if (support?.type === "fixed" || support?.type === "displacement") return ["faces", "edges"];
  if (item === "bonds" || facesOf(spec, item) !== null) return ["faces"];
  return null;
}
