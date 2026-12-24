// SPDX-License-Identifier: AGPL-3.0-or-later
// The settings panel's contract (SPEC 13.1, 13.7; M19.12b, ADR-204): what the user changes in a
// panel is a draft of the setup until Enter saves it or Esc discards it, and moving to another
// node saves it. The draft is held beside the stored setup by `useSimulation`, never only in a
// component (SPEC 13.12). These are the contract's pure rules.

/** What a key pressed in the settings panel does to the draft. */
export type PanelKeyAction = "save" | "discard";

/** A key press as the panel sees it. */
export type PanelPress = {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

/** Input types whose Enter is the input's own (a button presses, a file opens its chooser). */
const OWN_ENTER_TYPES = new Set(["button", "submit", "reset", "file", "image", "color"]);

/** Where a part of a panel keeps Enter and Esc for itself: a table editor, a list being searched. */
export const OWN_KEYS = '[data-panel-keys="own"]';

/**
 * What the key does in the panel, or null where it is not the panel's: Enter in a field, or with
 * the panel itself (`root`) in focus, saves, Esc anywhere in the panel discards. Enter on a button presses the button, in a text area makes
 * a new line and in a form submits the form (the simulation's name has its own Rename); a part
 * marked as keeping its keys, and an open dialog, keep both.
 */
export function panelKeyAction(press: PanelPress, target: Element | null, root: Element | null = null): PanelKeyAction | null {
  if (press.ctrlKey || press.altKey || press.metaKey) return null;
  if (target === null || target.closest(`${OWN_KEYS}, [aria-modal="true"]`) !== null) return null;
  if (press.key === "Escape") return "discard";
  if (press.key !== "Enter" || press.shiftKey) return null;
  if (target === root) return "save";
  if (target.closest("form") !== null) return null;
  const tag = target.tagName.toLowerCase();
  if (tag === "select") return "save";
  if (tag === "input") return OWN_ENTER_TYPES.has((target as HTMLInputElement).type) ? null : "save";
  return null;
}

/**
 * The model itself, its canvas and not the cards and tools that stand over it, and the tree's row of
 * the item whose panel is open, on which Enter has nothing else to do.
 */
const OF_THE_ITEM = '.viewer-canvas canvas, .tree-row[aria-current="true"]';

/**
 * Whether a key pressed outside the panel saves its draft (M22.32, ADR-416): Enter while the keys
 * are on the model or on nothing, which is where a click in the model leaves them, or on the open
 * item's row of the tree. On a button, another row of the tree, a field or a menu Enter is theirs,
 * and behind an open dialog it is nobody's. Esc is not among them: there it clears the selection
 * (13.10), and a draft lost to that is lost for good.
 */
export function savesFromOutside(press: PanelPress, target: Element | null): boolean {
  if (press.key !== "Enter" || press.ctrlKey || press.altKey || press.metaKey || press.shiftKey) return false;
  if (target === null || !(target === target.ownerDocument.body || target.matches(OF_THE_ITEM))) return false;
  return target.ownerDocument.querySelector('[aria-modal="true"]') === null;
}

/** The fields of a panel that show a problem: a value that is not stored until it is put right. */
export function fieldsWithProblems(panel: Element): Element[] {
  return [...panel.querySelectorAll('[aria-invalid="true"]')];
}

/** A value in one form: keys sorted, undefined left out, as JSON writes it. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const item = (value as Record<string, unknown>)[key];
    if (item !== undefined) out[key] = canonical(item);
  }
  return out;
}

/** Whether two setups hold the same values, whatever the order of their keys. */
export function sameSetup(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** What the panel and the header say while the draft differs from the stored setup. */
export const UNSAVED_TEXT = "Unsaved changes. Enter saves them, Esc discards them.";

/** What Enter says while a field of the panel shows a problem. */
export const FIX_FIRST_TEXT = "Not saved: put right the field marked in red first, or press Esc to discard the changes.";
