// SPDX-License-Identifier: AGPL-3.0-or-later
// The viewer's own keys (SPEC 3.5, 13.10; M19.11d, ADR-202): fit, the views of the number pad,
// hide, isolate and show, and the render mode. They are the viewer's, as the selection filter's
// keys are (commands/selection.ts), not ribbon commands: each is one entry of VIEW_KEYS with the
// keys 13.10 gives it, so the keyboard map (M19.12a) lists them from one place. `viewActionOf`
// reads a key press and says which of them it is; the viewer does it.

import type { KeyPress } from "./selection";

/** The seven views: the isometric one and the six sides of the view cube. */
export type ViewName = "isometric" | "front" | "right" | "left" | "back" | "bottom" | "top";

/** What a key of the viewer does. */
export type ViewAction =
  | { kind: "fit" }
  | { kind: "look"; view: ViewName }
  /** `h`: hides what is selected, bodies or faces as the selection filter picks them. */
  | { kind: "hideSelection" }
  | { kind: "hideBodies" }
  | { kind: "isolateBodies" }
  | { kind: "showBodies" }
  | { kind: "hideFaces" }
  | { kind: "showFaces" }
  | { kind: "render" };

export type ViewKeyEntry = {
  id: string;
  /** Its name, as the keyboard map lists it. */
  name: string;
  /** What it does, in a sentence. */
  tooltip: string;
  /** Its keys as SPEC 13.10 writes them ("Shift+F9", "Numpad 1"). */
  keys: readonly string[];
  action: ViewAction;
};

/** The number pad's views (SPEC 3.5, Ansys's map): the digit and the view it gives. */
export const NUMPAD_VIEWS: readonly (readonly [digit: string, view: ViewName])[] = [
  ["0", "isometric"],
  ["1", "front"],
  ["3", "right"],
  ["7", "left"],
  ["9", "back"],
  ["2", "bottom"],
  ["8", "top"],
];

const VIEW_NAMES: Readonly<Record<ViewName, string>> = {
  isometric: "Isometric view",
  front: "Front view",
  right: "Right view",
  left: "Left view",
  back: "Back view",
  bottom: "Bottom view",
  top: "Top view",
};

/** The number pad's key for a view, as the view cube's tooltips name it. */
export function numpadOf(view: ViewName): string {
  const found = NUMPAD_VIEWS.find(([, name]) => name === view);
  if (found === undefined) throw new Error(`No number pad key for the view "${view}".`);
  return `Numpad ${found[0]}`;
}

/** Every key of the viewer's own, in the order of SPEC 3.5's table. */
export const VIEW_KEYS: readonly ViewKeyEntry[] = [
  {
    id: "view.fit",
    name: "Fit",
    tooltip: "Frame the model shown from where you look. A double click on the background does the same.",
    keys: ["A", "F7", "F"],
    action: { kind: "fit" },
  },
  ...NUMPAD_VIEWS.map(([digit, view]) => ({
    id: `view.${view}`,
    name: VIEW_NAMES[view],
    tooltip: view === "isometric" ? "Look at the whole model from the isometric direction" : `Look at the whole model from the ${view}`,
    keys: [`Numpad ${digit}`],
    action: { kind: "look", view } as const,
  })),
  {
    id: "view.hide",
    name: "Hide selection",
    tooltip: "Hide the bodies or faces selected. Hidden bodies are still meshed and solved.",
    keys: ["H"],
    action: { kind: "hideSelection" },
  },
  {
    id: "view.hideBodies",
    name: "Hide bodies",
    tooltip: "Hide the bodies of what is selected",
    keys: ["F9"],
    action: { kind: "hideBodies" },
  },
  {
    id: "view.isolate",
    name: "Isolate bodies",
    tooltip: "Show only the bodies of what is selected and hide the others",
    keys: ["Ctrl+F9"],
    action: { kind: "isolateBodies" },
  },
  {
    id: "view.showBodies",
    name: "Show all bodies",
    tooltip: "Show every hidden body",
    keys: ["Shift+F9"],
    action: { kind: "showBodies" },
  },
  {
    id: "view.hideFaces",
    name: "Hide faces",
    tooltip: "Hide the faces selected",
    keys: ["F8"],
    action: { kind: "hideFaces" },
  },
  {
    id: "view.showFaces",
    name: "Show all faces",
    tooltip: "Show every face hidden on its own",
    keys: ["Shift+F8"],
    action: { kind: "showFaces" },
  },
  {
    id: "view.render",
    name: "Next render mode",
    tooltip: "Shaded with edges, shaded, see-through and hidden lines, in turn",
    keys: ["F6"],
    action: { kind: "render" },
  },
];

/** A press as SPEC 13.10 writes it: the modifiers held, then the key ("Ctrl+F9", "Numpad 1", "A"). */
function written(press: KeyPress): string | null {
  if (press.altKey || press.metaKey) return null;
  const numpad = /^Numpad(\d)$/.exec(press.code ?? "");
  if (numpad !== null) return press.ctrlKey || press.shiftKey ? null : `Numpad ${numpad[1]}`;
  const key = /^F\d{1,2}$/.test(press.key) ? press.key : press.key.length === 1 ? press.key.toUpperCase() : null;
  if (key === null) return null;
  // A letter takes no modifier: Ctrl+A, Ctrl+F and Shift+A belong to others.
  if (!key.startsWith("F") || key.length === 1) return press.ctrlKey || press.shiftKey ? null : key;
  return `${press.ctrlKey ? "Ctrl+" : ""}${press.shiftKey ? "Shift+" : ""}${key}`;
}

/** What a key press does in the viewer, or null when it is none of the viewer's own keys. */
export function viewActionOf(press: KeyPress): ViewAction | null {
  const key = written(press);
  if (key === null) return null;
  return VIEW_KEYS.find((entry) => entry.keys.includes(key))?.action ?? null;
}
