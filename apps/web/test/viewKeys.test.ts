// SPDX-License-Identifier: AGPL-3.0-or-later
// The viewer's own keys and the rules of hiding (M19.11d, ADR-202): fit, the number pad's views,
// hide, isolate and show, and the render mode.
import { describe, expect, it } from "vitest";
import type { KeyPress } from "../src/commands/selection";
import { SELECTION_FILTERS } from "../src/commands/selection";
import { NUMPAD_VIEWS, numpadOf, VIEW_KEYS, viewActionOf } from "../src/commands/view";
import { bodiesOfSelection, hiddenText, hideBodies, hideFaces, isolateBodies } from "../src/viewer/hiding";
import { VIEW_DIRECTIONS } from "../src/viewer/ViewCube";

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: /^F\d+$/.test(key) ? key : /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("the viewer's keys (SPEC 3.5, 13.10)", () => {
  it("fits with a, F7 and F", () => {
    for (const key of ["a", "A", "F7", "f"]) expect(viewActionOf(press(key))).toEqual({ kind: "fit" });
  });

  it("gives the number pad's views as SPEC 3.5 maps them, whatever Num Lock says", () => {
    const views = ["0", "1", "3", "7", "9", "2", "8"].map((digit) => viewActionOf(press(digit, { code: `Numpad${digit}` })));
    expect(views).toEqual(["isometric", "front", "right", "left", "back", "bottom", "top"].map((view) => ({ kind: "look", view })));
    // With Num Lock off the key is a movement key; the code is still the pad's.
    expect(viewActionOf(press("End", { code: "Numpad1" }))).toEqual({ kind: "look", view: "front" });
    expect(viewActionOf(press("5", { code: "Numpad5" }))).toBeNull();
    expect(viewActionOf(press("4", { code: "Numpad4" }))).toBeNull();
    // The number row's digits are the selection filter's.
    expect(viewActionOf(press("1"))).toBeNull();
    expect(viewActionOf(press("1", { code: "Numpad1", ctrlKey: true }))).toBeNull();
  });

  it("hides, isolates and shows with h, F9, Ctrl+F9, Shift+F9, F8 and Shift+F8, and moves through the render modes with F6", () => {
    expect(viewActionOf(press("h"))).toEqual({ kind: "hideSelection" });
    expect(viewActionOf(press("F9"))).toEqual({ kind: "hideBodies" });
    expect(viewActionOf(press("F9", { ctrlKey: true }))).toEqual({ kind: "isolateBodies" });
    expect(viewActionOf(press("F9", { shiftKey: true }))).toEqual({ kind: "showBodies" });
    expect(viewActionOf(press("F8"))).toEqual({ kind: "hideFaces" });
    expect(viewActionOf(press("F8", { shiftKey: true }))).toEqual({ kind: "showFaces" });
    expect(viewActionOf(press("F6"))).toEqual({ kind: "render" });
  });

  it("leaves the selection filter's, select all's and the browser's keys alone", () => {
    expect(viewActionOf(press("a", { ctrlKey: true }))).toBeNull();
    expect(viewActionOf(press("f", { ctrlKey: true }))).toBeNull();
    expect(viewActionOf(press("h", { shiftKey: true }))).toBeNull();
    expect(viewActionOf(press("F9", { altKey: true }))).toBeNull();
    expect(viewActionOf(press("F9", { metaKey: true }))).toBeNull();
    expect(viewActionOf(press("F9", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(viewActionOf(press("F11"))).toBeNull();
    expect(viewActionOf(press("F1", { ctrlKey: true }))).toBeNull();
    expect(viewActionOf(press("b"))).toBeNull();
    expect(viewActionOf(press("i"))).toBeNull();
    expect(viewActionOf(press("Escape", { code: "Escape" }))).toBeNull();
  });

  it("puts every key on exactly one entry, apart from the selection filter's", () => {
    const keys = VIEW_KEYS.flatMap((entry) => entry.keys);
    expect(new Set(keys).size).toBe(keys.length);
    const filterKeys = SELECTION_FILTERS.flatMap((entry) => [entry.shortcut, entry.digit]);
    expect(keys.filter((key) => filterKeys.includes(key))).toEqual([]);
    expect(new Set(VIEW_KEYS.map((entry) => entry.id)).size).toBe(VIEW_KEYS.length);
    // Each key reads back as its entry's action.
    for (const entry of VIEW_KEYS) {
      for (const key of entry.keys) {
        const [mods, last] = [key.split("+").slice(0, -1), key.split("+").at(-1) ?? ""];
        const pad = /^Numpad (\d)$/.exec(last);
        const shown = pad !== null ? press(pad[1] ?? "", { code: `Numpad${pad[1]}` }) : press(last.length === 1 ? last.toLowerCase() : last);
        expect(viewActionOf({ ...shown, ctrlKey: mods.includes("Ctrl"), shiftKey: mods.includes("Shift") })).toEqual(entry.action);
      }
    }
  });

  it("names a view's key as the cube's tooltips do, and gives each side the cube's direction", () => {
    expect(numpadOf("front")).toBe("Numpad 1");
    expect(numpadOf("isometric")).toBe("Numpad 0");
    expect(NUMPAD_VIEWS.length).toBe(7);
    expect(VIEW_DIRECTIONS).toEqual({
      front: [0, 0, 1],
      back: [0, 0, -1],
      right: [1, 0, 0],
      left: [-1, 0, 0],
      top: [0, 1, 0],
      bottom: [0, -1, 0],
    });
  });
});

describe("hiding (ADR-202)", () => {
  // Two bodies: body 1 has faces 3 and 4, body 2 face 7; face 4 is shared by both. Edge 5 bounds
  // face 3, edge 6 faces 4 and 7; vertex 1 ends edge 5, vertex 2 edges 5 and 6.
  const model = {
    bodies: [1, 2],
    faces: new Map([
      [3, { bodies: [1] }],
      [4, { bodies: [1, 2] }],
      [7, { bodies: [2] }],
    ]),
    edges: [
      { tag: 5, faces: [3] },
      { tag: 6, faces: [4, 7] },
    ],
    vertices: [
      { tag: 1, edges: [5] },
      { tag: 2, edges: [5, 6] },
    ],
  };

  it("finds the bodies of a selection of bodies, faces, edges or vertices", () => {
    expect([...bodiesOfSelection("bodies", new Set([2, 9]), model)]).toEqual([2]);
    expect([...bodiesOfSelection("faces", new Set([4]), model)].sort()).toEqual([1, 2]);
    expect([...bodiesOfSelection("edges", new Set([5]), model)]).toEqual([1]);
    expect([...bodiesOfSelection("vertices", new Set([2]), model)].sort()).toEqual([1, 2]);
    expect([...bodiesOfSelection("edges", new Set([5]), { ...model, edges: null })]).toEqual([]);
  });

  it("hides bodies, but never the last one shown", () => {
    expect(hideBodies(new Set(), new Set([1]), model.bodies)).toEqual({ kind: "hidden", tags: new Set([1]) });
    expect(hideBodies(new Set([1]), new Set([2]), model.bodies).kind).toBe("unchanged");
    expect(hideBodies(new Set(), new Set([1, 2]), model.bodies)).toMatchObject({ kind: "unchanged", why: expect.stringContaining("cannot all be hidden") });
    expect(hideBodies(new Set([1]), new Set([1]), model.bodies)).toEqual({ kind: "unchanged", why: "Those bodies are hidden already." });
    expect(hideBodies(new Set(), new Set(), model.bodies)).toMatchObject({ kind: "unchanged", why: expect.stringContaining("Select something first") });
  });

  it("isolates the bodies picked, showing them if they were hidden", () => {
    expect(isolateBodies(new Set([2]), new Set([2]), model.bodies)).toEqual({ kind: "hidden", tags: new Set([1]) });
    expect(isolateBodies(new Set([1]), new Set([2]), model.bodies)).toEqual({ kind: "unchanged", why: "Only those bodies are shown already." });
    expect(isolateBodies(new Set(), new Set([1, 2]), model.bodies)).toEqual({ kind: "unchanged", why: "Only those bodies are shown already." });
    expect(isolateBodies(new Set(), new Set(), model.bodies).kind).toBe("unchanged");
  });

  it("hides faces among those shown, but never every face shown", () => {
    expect(hideFaces(new Set(), new Set([3]), [3, 4, 7])).toEqual({ kind: "hidden", tags: new Set([3]) });
    expect(hideFaces(new Set([3]), new Set([4]), [4, 7])).toEqual({ kind: "hidden", tags: new Set([3, 4]) });
    expect(hideFaces(new Set([3]), new Set([3]), [4, 7])).toEqual({ kind: "unchanged", why: "Those faces are hidden already." });
    expect(hideFaces(new Set(), new Set([4, 7]), [4, 7])).toMatchObject({ kind: "unchanged", why: expect.stringContaining("cannot all be hidden") });
  });

  it("says what is hidden", () => {
    expect(hiddenText(0, 0)).toBeNull();
    expect(hiddenText(1, 0)).toBe("1 body hidden");
    expect(hiddenText(2, 1)).toBe("2 bodies and 1 face hidden");
    expect(hiddenText(0, 3)).toBe("3 faces hidden");
  });
});
