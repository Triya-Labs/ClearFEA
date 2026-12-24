// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyboard (SPEC 13.10, 18.6; M19.12a, ADR-203). Every key of the workbench is a field of the
// entry it starts, written as 13.10 writes it ("Ctrl+F9", "Numpad 1", "G"):
//
// - a ribbon command's key is its registry entry's `shortcut` (commands/registry.ts);
// - a workspace's key is its entry's `shortcut` (commands/workspaces.ts);
// - the selection filter's keys and the selection's own are entries of commands/selection.ts;
// - the viewer's own keys are the entries of VIEW_KEYS (commands/view.ts);
// - the keys of the shell and the tree, which no ribbon command starts, are the entries here.
//
// `keyName` writes a key press the same way, so that every handler asks its entries whether the
// press is theirs, and the keyboard map (commands/keymap.ts, layout/KeyboardMap.tsx) lists the
// same entries. No key fires while a field is being typed in, or behind a modal dialog
// (`inField`).

/** What a handler reads of a key press. */
export type KeyPress = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };

/** A key of the workbench that is not a ribbon command's, a workspace's or the viewer's. */
export type KeyEntry = {
  id: string;
  /** Its name, as the keyboard map lists it. */
  name: string;
  /** What it does, in a sentence. */
  tooltip: string;
  /** Its keys as SPEC 13.10 writes them. */
  keys: readonly string[];
};

/**
 * A key press as SPEC 13.10 writes it: Ctrl and Shift as held, then the key ("Ctrl+Shift+F9",
 * "Numpad 1", "A", "Esc"). The number pad's keys are named by where they are, so that they are
 * the same with Num Lock off. Null for a press no entry can take: with Alt or the Command key
 * held (the browser's and the system's), or a key that is not a character, a function key, Esc or
 * the number pad's.
 */
export function keyName(press: KeyPress): string | null {
  if (press.altKey || press.metaKey) return null;
  const numpad = /^Numpad(\d)$/.exec(press.code ?? "");
  // A browser's own key events (autofill's) may carry no key at all.
  const pressedKey: string = press.key ?? "";
  let key: string;
  if (numpad !== null) key = `Numpad ${numpad[1]}`;
  else if (/^F\d{1,2}$/.test(pressedKey)) key = pressedKey;
  else if (pressedKey === "Escape") key = "Esc";
  else if (pressedKey.length === 1 && pressedKey.trim() !== "") key = pressedKey.toUpperCase();
  else return null;
  return `${press.ctrlKey ? "Ctrl+" : ""}${press.shiftKey ? "Shift+" : ""}${key}`;
}

/** Whether the press is one of these keys. */
export function pressed(press: KeyPress, keys: readonly string[]): boolean {
  const name = keyName(press);
  return name !== null && keys.includes(name);
}

/**
 * Whether a key pressed here belongs to what has the focus rather than to the workbench: a field
 * being typed in (an input, a list, a text area, editable text) or a modal dialog, which has keys
 * of its own. No key of the keyboard map fires then.
 */
export function inField(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest('input, select, textarea, [aria-modal="true"]') !== null;
}

/** The keys of the shell, in the order the keyboard map lists them. */
export const SHELL_KEYS: readonly KeyEntry[] = [
  {
    id: "shell.search",
    name: "Search commands",
    tooltip: "Find any command of the four workspaces by its name or what it does, and start it",
    keys: ["Ctrl+K"],
  },
  {
    id: "shell.ribbon",
    name: "Collapse the ribbon",
    tooltip: "Fold the ribbon to its tabs, or unfold it",
    keys: ["Ctrl+F1"],
  },
  {
    id: "shell.full",
    name: "Viewer full screen",
    tooltip: "Give the viewer the whole screen, or leave it",
    keys: ["F11"],
  },
  {
    id: "shell.escape",
    name: "Close or clear",
    tooltip:
      "In the settings panel, discard its unsaved changes; elsewhere stop drawing a box or close a menu, otherwise leave full screen and clear the selection",
    keys: ["Esc"],
  },
];

/**
 * The keys of the settings panel (SPEC 13.1, 13.10; M19.12b, ADR-204), which the panel handles
 * itself: Enter in a field, or after a click in the model, stores its changes, and Esc in the panel
 * discards them (the shell's Esc entry). Tab goes from value to value, so a value's unit list and
 * its ? mark have keys of their own (M22.32, ADR-416; ../ui/fieldKeys.ts).
 */
export const PANEL_KEYS: readonly KeyEntry[] = [
  {
    id: "panel.save",
    name: "Save the panel's changes",
    tooltip: "In a field of the settings panel, or after a click in the model, store what you changed; opening another item stores it too",
    keys: ["Enter"],
  },
  {
    id: "panel.next",
    name: "Next value",
    tooltip: "In a field, go to the next one: from the x of a force to its y, and on to its z. Shift+Tab goes back",
    keys: ["Tab"],
  },
  {
    id: "panel.unit",
    name: "Unit of the value",
    tooltip: "In a value with a unit, go to its unit list; the arrow keys choose, and Shift+Tab goes back to the value",
    keys: ["Alt+Down"],
  },
  {
    id: "panel.help",
    name: "Help on the field",
    tooltip: "In a field, open what its ? mark says, with the link to the documentation; Esc closes it",
    keys: ["F1"],
  },
];

/** The keys of the simulation tree. */
export const TREE_KEYS: readonly KeyEntry[] = [
  {
    id: "tree.rename",
    name: "Rename",
    tooltip: "Rename the item open in the settings panel: its name is ready to type over",
    keys: ["F2"],
  },
  {
    id: "tree.find",
    name: "Find in tree",
    tooltip: "Find the rows of the tree whose names hold what you type; Enter opens the next one",
    keys: ["F3"],
  },
];

/** The entry of SHELL_KEYS or TREE_KEYS that the press is, or null. */
export function shellKeyOf(press: KeyPress): KeyEntry | null {
  const name = keyName(press);
  if (name === null) return null;
  return [...SHELL_KEYS, ...TREE_KEYS].find((entry) => entry.keys.includes(name)) ?? null;
}
