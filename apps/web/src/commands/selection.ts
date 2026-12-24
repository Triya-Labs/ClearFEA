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
// Each filter carries its keys here, and so does each of the selection's own keys
// (SELECTION_KEYS), so the keyboard map lists them from one place (M19.12a, ADR-203).

import { forceScope, type SimulationSpec } from "@clearfea/spec";
import { Box, Dot, type LucideIcon, Slash, Square } from "lucide-react";
import { controlOf } from "../setup/meshControls";
import { facesOf, localSizeOf } from "../setup/spec";
import { type KeyEntry, type KeyPress, keyName, pressed } from "./keys";

export type { KeyPress } from "./keys";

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

/**
 * The filter a key chooses: Ctrl+B, Ctrl+F, Ctrl+E or Ctrl+P, or 1 to 4 on the row of number
 * keys. The number pad's keys are the views' (SPEC 3.5, M19.11d), so they choose none. Null for
 * any other key.
 */
export function filterOfKey(press: KeyPress): SelectionFilter | null {
  const name = keyName(press);
  if (name === null) return null;
  return SELECTION_FILTERS.find((entry) => entry.shortcut === name || entry.digit === name)?.id ?? null;
}

/** The selection's own keys (SPEC 13.10), beside the filters'. */
export const SELECTION_KEYS: readonly KeyEntry[] = [
  {
    id: "selection.all",
    name: "Select all",
    tooltip: "Select everything shown that the selection filter picks",
    keys: ["Ctrl+A"],
  },
  {
    id: "selection.box",
    name: "Box select",
    tooltip: "Turn box select on or off: left to right takes what the box encloses, right to left what it touches",
    keys: ["B"],
  },
  {
    id: "selection.information",
    name: "Selection information",
    tooltip: "List what is selected, with its sizes",
    keys: ["I"],
  },
];

function selectionKey(id: string): KeyEntry {
  const entry = SELECTION_KEYS.find((e) => e.id === id);
  if (entry === undefined) throw new Error(`No selection key "${id}".`);
  return entry;
}

/** Whether the key is Ctrl+A, select all of the chosen filter. */
export function isSelectAll(press: KeyPress): boolean {
  return pressed(press, selectionKey("selection.all").keys);
}

/** Whether the key is I, the selection information (SPEC 13.10), with Shift or without (M19.11a). */
export function isSelectionInformation(press: KeyPress): boolean {
  // A KeyboardEvent's fields are its prototype's, so the press is written out, not spread.
  const { key, code, ctrlKey, metaKey, altKey } = press;
  return pressed({ key, code, ctrlKey, metaKey, altKey, shiftKey: false }, selectionKey("selection.information").keys);
}

/** Box select's key (SPEC 3.5, 13.10; M19.11b): `b` alone turns it on and off. Ctrl+B is the body filter's. */
export const BOX_SELECT_KEY = selectionKey("selection.box").keys[0] ?? "B";

/** Whether the key is `b` alone, which turns box select on and off. */
export function isBoxSelect(press: KeyPress): boolean {
  return pressed(press, selectionKey("selection.box").keys);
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
 * support or a prescribed displacement takes faces or edges (ADR-105), a line load edges and a
 * force the faces, edges or vertices it acts on; any other support, a load on faces and the bonds
 * take faces. A local size on bodies takes them in its own list and shows
 * their faces, so it takes faces.
 */
export function takesOf(spec: SimulationSpec | null, item: string | null): SelectionFilter[] | null {
  if (spec === null || item === null) return null;
  // A saved selection takes what it holds (M20.10d).
  const saved = (spec.selections ?? []).find((s) => s.id === item);
  // One of a mesh's elements (M20.9c) takes nothing from the viewer: it is made from the quality views.
  if (saved !== undefined) return saved.entity === "elements" ? [] : [saved.entity];
  const local = localSizeOf(spec, item);
  if (local !== undefined) return [local.scope === "edges" ? "edges" : local.scope === "vertices" ? "vertices" : "faces"];
  // The Size and Method groups' other items (M20.10f): divisions take edges, a gap and a sweep's
  // ends take faces; a region is centred on anything.
  const control = controlOf(spec, item);
  if (control?.kind === "divisions") return ["edges"];
  if (control?.kind === "gap" || control?.kind === "method") return ["faces"];
  const support = spec.supports.find((s) => s.id === item);
  if (support?.type === "fixed" || support?.type === "displacement") return ["faces", "edges"];
  // A line load takes edges, and a force what it acts on (M21.9, M22.21).
  const load = spec.loads.find((l) => l.id === item);
  if (load?.type === "line") return ["edges"];
  if (load?.type === "force") return [forceScope(load)];
  if (item === "bonds" || facesOf(spec, item) !== null) return ["faces"];
  return null;
}
