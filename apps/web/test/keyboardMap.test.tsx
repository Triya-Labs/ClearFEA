// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyboard map and the keys (SPEC 13.10, 13.11, 18.6; M19.12a, ADR-203): every key of 13.10
// that is built is found on exactly one entry, and the keyboard map lists the same; a key press is
// written as 13.10 writes it; no key belongs to the workbench while a field is typed in; the
// workbench is dark by default and a theme a browser already stored stands.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inField, type KeyPress, keyName, PANEL_KEYS, pressed, SHELL_KEYS, shellKeyOf, TREE_KEYS } from "../src/commands/keys";
import { commandOfKey, keyboardMap } from "../src/commands/keymap";
import { entryShown, type InterfaceMode, ModeContext } from "../src/commands/modes";
import { COMMANDS } from "../src/commands/registry";
import { SELECTION_FILTERS, SELECTION_KEYS } from "../src/commands/selection";
import { VIEW_KEYS } from "../src/commands/view";
import { WORKSPACES } from "../src/commands/workspaces";
import { KeyboardMap } from "../src/layout/KeyboardMap";
import { DEFAULT_THEME, storedTheme, THEME_KEY, useTheme } from "../src/layout/theme";

afterEach(cleanup);

/**
 * The keys of SPEC 13.10, as it writes them, and the task that builds each one not built yet.
 * "Enter/Esc (panel)": Enter is the settings panel's (M19.12b), Esc the shell's entry, which in the
 * panel discards its changes.
 */
const SPEC_KEYS: readonly (readonly [key: string, built: true | string])[] = [
  ["Ctrl+K", true],
  ["Ctrl+1", true],
  ["Ctrl+2", true],
  ["Ctrl+3", true],
  ["Ctrl+4", true],
  ["Ctrl+F1", true],
  ["Enter", true],
  ["Esc", true],
  ["A", true],
  ["F7", true],
  ["B", true],
  ["H", true],
  ["F9", true],
  ["Ctrl+F9", true],
  ["Shift+F9", true],
  ["F8", true],
  ["Shift+F8", true],
  ["F6", true],
  ["Ctrl+B", true],
  ["Ctrl+F", true],
  ["Ctrl+E", true],
  ["Ctrl+P", true],
  ["1", true],
  ["2", true],
  ["3", true],
  ["4", true],
  ["Ctrl+A", true],
  ["N", true],
  ["I", true],
  ["F2", true],
  ["F3", true],
  ["Numpad 0", true],
  ["Numpad 1", true],
  ["Numpad 2", true],
  ["Numpad 3", true],
  ["Numpad 7", true],
  ["Numpad 8", true],
  ["Numpad 9", true],
  ["X", true],
  ["G", true],
  ["Ctrl+Z", "G (good-to-have), no task yet"],
  ["Ctrl+Y", "G (good-to-have), no task yet"],
];

/** Every key on every entry that carries keys, with the entry's id, read from the entries themselves. */
function everyKey(): { key: string; id: string }[] {
  return [
    ...COMMANDS.flatMap((entry) => (entry.shortcut === null ? [] : [{ key: entry.shortcut, id: entry.id }])),
    ...WORKSPACES.map(({ id, shortcut }) => ({ key: shortcut, id: `workspace.${id}` })),
    ...[...SHELL_KEYS, ...TREE_KEYS, ...PANEL_KEYS, ...SELECTION_KEYS, ...VIEW_KEYS].flatMap(({ id, keys }) => keys.map((key) => ({ key, id }))),
    ...SELECTION_FILTERS.flatMap(({ id, shortcut, digit }) => [
      { key: shortcut, id: `filter.${id}` },
      { key: digit, id: `filter.${id}` },
    ]),
  ];
}

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: /^F\d+$/.test(key) ? key : /^\d$/.test(key) ? `Digit${key}` : key.length === 1 ? `Key${key.toUpperCase()}` : key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("every key of SPEC 13.10 on one entry (M19.12a)", () => {
  it("finds each key that is built on exactly one entry, and none that is not built", () => {
    const keys = everyKey();
    for (const [key, built] of SPEC_KEYS) {
      const on = keys.filter((entry) => entry.key === key).map(({ id }) => id);
      expect(on, `${key} (${built === true ? "built" : built})`).toHaveLength(built === true ? 1 : 0);
    }
  });

  it("gives no key to two entries, and writes every key as 13.10 does", () => {
    const keys = everyKey();
    const twice = keys.filter(({ key }, index) => keys.findIndex((other) => other.key === key) !== index);
    expect(twice).toEqual([]);
    for (const { key } of keys) expect(key, key).toMatch(/^(Ctrl\+)?(Shift\+)?([A-Z0-9]|F\d{1,2}|Esc|Enter|Numpad \d)$/);
  });

  it("puts a ribbon command's key on its registry entry: g generates the mesh and x cuts the model", () => {
    expect(COMMANDS.filter((entry) => entry.shortcut !== null).map(({ id, shortcut }) => [id, shortcut])).toEqual([
      ["geometry.selection", "N"],
      ["mesh.generate", "G"],
      ["tools.section", "X"],
    ]);
    expect(commandOfKey(press("g"), "advanced")?.id).toBe("mesh.generate");
    expect(commandOfKey(press("X", { shiftKey: false }), "simple")?.id).toBe("tools.section");
    expect(commandOfKey(press("g", { ctrlKey: true }), "advanced")).toBeNull();
    expect(commandOfKey(press("G", { shiftKey: true }), "advanced")).toBeNull();
    expect(commandOfKey(press("q"), "advanced")).toBeNull();
  });

  it("switches the keyboard map's command on: Tools and Help open it", () => {
    const entry = COMMANDS.find(({ id }) => id === "tools.keys");
    expect(entry?.kind).toBe("action");
    let opened = 0;
    if (entry?.kind === "action" && entry.needs === "workbench") entry.run({ onKeyboardMap: () => opened++ } as never);
    expect(opened).toBe(1);
  });
});

describe("a key press as SPEC 13.10 writes it", () => {
  it("writes letters, digits, function keys, Esc and the number pad, with Ctrl and Shift", () => {
    expect(keyName(press("g"))).toBe("G");
    expect(keyName(press("G", { shiftKey: true }))).toBe("Shift+G");
    expect(keyName(press("a", { ctrlKey: true }))).toBe("Ctrl+A");
    expect(keyName(press("1", { ctrlKey: true }))).toBe("Ctrl+1");
    expect(keyName(press("F9", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+F9");
    expect(keyName(press("Escape"))).toBe("Esc");
    expect(keyName(press("End", { code: "Numpad1" }))).toBe("Numpad 1");
    expect(keyName(press("3", { code: "Numpad3" }))).toBe("Numpad 3");
  });

  it("leaves Alt, the Command key and keys no entry takes to the browser", () => {
    expect(keyName(press("g", { altKey: true }))).toBeNull();
    expect(keyName(press("g", { metaKey: true }))).toBeNull();
    for (const key of ["Enter", "Tab", "ArrowLeft", " ", "Shift", "Control"]) expect(keyName(press(key))).toBeNull();
  });

  it("reads the shell's and the tree's keys", () => {
    expect(shellKeyOf(press("F2"))?.id).toBe("tree.rename");
    expect(shellKeyOf(press("F3"))?.id).toBe("tree.find");
    expect(shellKeyOf(press("F1", { ctrlKey: true }))?.id).toBe("shell.ribbon");
    expect(shellKeyOf(press("F11"))?.id).toBe("shell.full");
    expect(shellKeyOf(press("Escape"))?.id).toBe("shell.escape");
    expect(shellKeyOf(press("F2", { shiftKey: true }))).toBeNull();
    expect(shellKeyOf(press("F1"))).toBeNull();
    expect(pressed(press("x"), ["X"])).toBe(true);
  });
});

describe("no key fires while a field is typed in (SPEC 13.10)", () => {
  it("gives a key pressed in a field or a modal dialog to them", () => {
    document.body.innerHTML = `
      <input id="text" /><select id="list"></select><textarea id="area"></textarea>
      <div id="edit" contenteditable="true"></div>
      <div role="dialog" aria-modal="true"><button id="inside">Close</button></div>
      <button id="button">Generate</button>`;
    const at = (id: string) => document.getElementById(id);
    for (const id of ["text", "list", "area", "inside"]) expect(inField(at(id)), id).toBe(true);
    // jsdom has no isContentEditable; a browser's says true for it.
    const edit = at("edit") as HTMLElement;
    Object.defineProperty(edit, "isContentEditable", { value: true });
    expect(inField(edit)).toBe(true);
    expect(inField(at("button"))).toBe(false);
    expect(inField(document.body)).toBe(false);
    expect(inField(window)).toBe(false);
    expect(inField(null)).toBe(false);
    document.body.innerHTML = "";
  });
});

describe("the keyboard map page (SPEC 18.6)", () => {
  const show = (mode: InterfaceMode, onClose = () => {}) =>
    render(
      <ModeContext.Provider value={mode}>
        <KeyboardMap onClose={onClose} />
      </ModeContext.Provider>,
    );

  it("lists every entry with its keys, its name and what it does, as the registry and the lists hold them", () => {
    show("advanced");
    const dialog = screen.getByRole("dialog", { name: "Keyboard map" });
    const sections = keyboardMap("advanced");
    expect(within(dialog).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(sections.map(({ name }) => name));
    let listed = 0;
    for (const { rows } of sections) {
      for (const row of rows) {
        const drawn = dialog.querySelector(`[data-key-entry="${row.id}"]`) as HTMLElement;
        expect(drawn, row.id).not.toBeNull();
        expect([...drawn.querySelectorAll("kbd")].map((kbd) => kbd.textContent)).toEqual(row.keys.map((key) => key));
        expect(within(drawn).getByRole("rowheader").textContent).toBe(row.name);
        expect(drawn.textContent).toContain(row.tooltip);
        listed += row.keys.length;
      }
    }
    // The page lists the same keys as the entries, each once.
    expect(dialog.querySelectorAll("kbd")).toHaveLength(listed);
    expect(listed).toBe(everyKey().length);
    const built = SPEC_KEYS.filter(([, b]) => b === true).map(([key]) => key);
    const shown = [...dialog.querySelectorAll("kbd")].map((kbd) => kbd.textContent);
    for (const key of built) expect(shown.filter((text) => text === key), key).toHaveLength(1);
  });

  it("leaves out in Simple mode the keys of commands Simple mode does not show", () => {
    const ribbon = (mode: InterfaceMode) => keyboardMap(mode).find(({ name }) => name === "Ribbon commands")?.rows.map(({ id }) => id);
    expect(ribbon("simple")).toEqual(COMMANDS.filter((e) => e.shortcut !== null && entryShown("simple", e)).map(({ id }) => id));
    expect(ribbon("advanced")).toEqual(["geometry.selection", "mesh.generate", "tools.section"]);
    show("simple");
    expect(screen.getByText(/Simple mode leaves out the keys of Advanced commands/)).toBeTruthy();
  });

  it("takes the focus to Close, and closes with Esc or Close", () => {
    let closed = 0;
    show("advanced", () => closed++);
    const close = screen.getByRole("button", { name: "Close" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Escape" });
    fireEvent.click(close);
    expect(closed).toBe(2);
  });
});

describe("dark by default (SPEC 13.11)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("opens the workbench dark in a browser that has stored no theme, and stores nothing until one is chosen", () => {
    expect(DEFAULT_THEME).toBe("dark");
    expect(storedTheme()).toBe("dark");
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
    act(() => result.current[1]("light"));
    expect(result.current[0]).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("light");
  });

  it("keeps a theme a browser already stored, light or dark", () => {
    window.localStorage.setItem(THEME_KEY, "light");
    expect(renderHook(() => useTheme()).result.current[0]).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    window.localStorage.setItem(THEME_KEY, "dark");
    expect(renderHook(() => useTheme("light")).result.current[0]).toBe("dark");
    // Anything else in the browser's store is no choice.
    window.localStorage.setItem(THEME_KEY, "sepia");
    expect(storedTheme()).toBe("dark");
  });

  it("opens the landing page, which is not the workbench, light until a theme is chosen", () => {
    expect(renderHook(() => useTheme("light")).result.current[0]).toBe("light");
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
  });
});
