// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyboard map (SPEC 13.10, 18.6; M19.12a, ADR-203): every key of the workbench, read from the
// entries that carry them (commands/keys.ts says where each kind of key lives), so the map cannot
// drift from what the keys do. The page that shows it is layout/KeyboardMap.tsx; the Tools tab's
// Keyboard map and the Help menu open it.
//
// `commandOfKey` is how a ribbon command's key starts it: the registry's entry whose shortcut the
// press is, among those the mode shows.

import { entryShown, type InterfaceMode } from "./modes";
import { type KeyPress, keyName, PANEL_KEYS, SHELL_KEYS, TREE_KEYS } from "./keys";
import { COMMANDS } from "./registry";
import { SELECTION_FILTERS, SELECTION_KEYS } from "./selection";
import type { RegistryEntry } from "./types";
import { VIEW_KEYS } from "./view";
import { WORKSPACES } from "./workspaces";

/** A row of the map: what a key does, under the name and with the sentence of its entry. */
export type KeyRow = { id: string; name: string; tooltip: string; keys: readonly string[] };

/** A section of the map, with its rows in the order of their entries. */
export type KeySection = { name: string; rows: readonly KeyRow[] };

/** The ribbon commands that have a key, among those the mode shows. */
function commandRows(mode: InterfaceMode): KeyRow[] {
  return COMMANDS.filter((entry) => entry.shortcut !== null && entryShown(mode, entry)).map((entry) => ({
    id: entry.id,
    name: entry.name,
    tooltip: entry.tooltip ?? entry.name,
    keys: [entry.shortcut as string],
  }));
}

/** Every key of the workbench, by section, as the mode shows the commands. */
export function keyboardMap(mode: InterfaceMode): readonly KeySection[] {
  return [
    {
      name: "Workbench",
      rows: [
        ...WORKSPACES.map(({ id, name, purpose, shortcut }) => ({ id: `workspace.${id}`, name: `${name} workspace`, tooltip: purpose, keys: [shortcut] })),
        ...SHELL_KEYS,
      ],
    },
    { name: "Simulation tree", rows: TREE_KEYS },
    { name: "Settings panel", rows: PANEL_KEYS },
    { name: "Ribbon commands", rows: commandRows(mode) },
    {
      name: "Selection",
      rows: [
        ...SELECTION_FILTERS.map(({ id, name, tooltip, shortcut, digit }) => ({
          id: `filter.${id}`,
          name: `${name} filter`,
          tooltip,
          keys: [shortcut, digit],
        })),
        ...SELECTION_KEYS,
      ],
    },
    { name: "Viewer", rows: VIEW_KEYS.map(({ id, name, tooltip, keys }) => ({ id, name, tooltip, keys })) },
  ];
}

/**
 * The ribbon command a key starts: the registry's entry whose shortcut the press is, when the mode
 * shows it. Whether it can be used now is for its state to say.
 */
export function commandOfKey(press: KeyPress, mode: InterfaceMode): RegistryEntry | null {
  const name = keyName(press);
  if (name === null) return null;
  return COMMANDS.find((entry) => entry.shortcut === name && entryShown(mode, entry)) ?? null;
}
