// SPDX-License-Identifier: AGPL-3.0-or-later
// The pieces of src/ui: the loading skeleton, the empty state and the toasts (M17.4), and, since
// M25.2, the shared controls and the theme (M25.2, ADR-348 items 1 and 2; M25.11, ADR-392;
// SPEC 13.7, 13.11): each control's keys and the names a screen reader gets, the ? mark's text
// reached without a pointer, the fields of src/ui held report for report to what their twins of
// src/setup/fields.tsx did (recorded before M25.10b deleted that file), the settings panel's Enter and Esc through the new fields as
// panelContract.test.tsx holds them through the old, and the theme light on every device until one
// is chosen, and a stored choice kept.
/// <reference types="node" />

import type { Quantity, SimulationSpec } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { Box } from "lucide-react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPanel } from "../src/layout/SettingsPanel";
import { chosenTheme, DEFAULT_THEME, storedTheme, THEME_KEY, useTheme } from "../src/layout/theme";
import { helpUrl } from "../src/setup/help";
import { FIX_FIRST_TEXT, UNSAVED_TEXT } from "../src/setup/panelContract";
import { EmptyState } from "../src/ui/EmptyState";
import { keepPageOnDrop } from "../src/ui/FileDrop";
import { Gallery } from "../src/ui/Gallery";
import * as ui from "../src/ui/index";
import { Loading } from "../src/ui/Loading";
import { TOAST_MS, ToastProvider, useToast } from "../src/ui/Toasts";
import { UnitSystemProvider } from "../src/units/system";
import { drag, dragOut } from "./drops";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("design pass building blocks (M17.4)", () => {
  it("a loading skeleton says what is loading", () => {
    render(<Loading label="Loading the projects…" lines={2} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading the projects…")).toBeTruthy();
    expect(status.querySelectorAll(".skeleton-bar")).toHaveLength(2);
  });

  it("an empty state says what is empty, what to do and offers the action", () => {
    render(
      <EmptyState icon={Box} title="Upload a STEP file to start." action={<button type="button">Upload</button>}>
        Solid bodies only.
      </EmptyState>,
    );
    expect(screen.getByText("Upload a STEP file to start.")).toBeTruthy();
    expect(screen.getByText("Solid bodies only.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();
  });

  function Trigger({ text, kind }: { text: string; kind?: "done" | "problem" }) {
    const toast = useToast();
    return (
      <button type="button" onClick={() => toast.show(text, kind)}>
        Show
      </button>
    );
  }

  it("a toast that something was done goes by itself", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger text="Screenshot saved as clearfea-run.png." />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByText("Screenshot saved as clearfea-run.png.")).toBeTruthy();
    act(() => vi.advanceTimersByTime(TOAST_MS + 10));
    expect(screen.queryByText("Screenshot saved as clearfea-run.png.")).toBeNull();
  });

  it("a problem toast stays until it is closed and the same note shows once", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger text="The browser recorded no video. Try again." kind="problem" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(TOAST_MS * 3));
    expect(screen.getByRole("alert").textContent).toContain("The browser recorded no video.");
    fireEvent.click(screen.getByRole("button", { name: "Close the message" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("without a provider a toast is dropped", () => {
    render(<Trigger text="Nobody sees this." />);
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.queryByText("Nobody sees this.")).toBeNull();
  });
});

/** What a screen reader reads as a control's description: the text of the ids it names. */
function description(el: Element): string {
  return (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? `(no element ${id})`)
    .join(" ");
}

/* ---- The theme ---- */

/** A device that asks for a theme, and can be told to ask for the other. */
function device(asks: "light" | "dark") {
  const listeners = new Set<() => void>();
  const query = {
    media: "(prefers-color-scheme: dark)",
    matches: asks === "dark",
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => query),
  );
  return {
    listeners,
    ask(next: "light" | "dark") {
      query.matches = next === "dark";
      act(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
}

describe("every page opens light until a theme is chosen (SPEC 13.11, ADR-392)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it.each(["light", "dark"] as const)("opens light on a device that asks for %s, and stores nothing", (asks) => {
    const d = device(asks);
    expect(DEFAULT_THEME).toBe("light");
    expect(chosenTheme()).toBeNull();
    expect(storedTheme()).toBe("light");
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    // The device is not listened to, so a change of its setting changes nothing.
    expect(d.listeners.size).toBe(0);
    d.ask(asks === "dark" ? "light" : "dark");
    expect(result.current[0]).toBe("light");
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it.each([
    ["light", "dark"],
    ["dark", "light"],
  ] as const)("keeps a stored %s theme on a device that asks for %s", (stored, asks) => {
    window.localStorage.setItem(THEME_KEY, stored);
    device(asks);
    expect(chosenTheme()).toBe(stored);
    expect(renderHook(() => useTheme()).result.current[0]).toBe(stored);
    expect(document.documentElement.dataset.theme).toBe(stored);
    expect(window.localStorage.getItem(THEME_KEY)).toBe(stored);
  });

  it.each(["dark", "light"] as const)("stores %s when it is chosen, under ADR-203's key, and the next page opens in it", (next) => {
    const { result, unmount } = renderHook(() => useTheme());
    act(() => result.current[1](next));
    expect(result.current[0]).toBe(next);
    expect(document.documentElement.dataset.theme).toBe(next);
    expect(window.localStorage.getItem("clearfea.theme")).toBe(next);
    unmount();
    expect(renderHook(() => useTheme()).result.current[0]).toBe(next);
  });

  it("takes anything else in the browser's store for no choice", () => {
    window.localStorage.setItem(THEME_KEY, "sepia");
    expect(chosenTheme()).toBeNull();
    expect(storedTheme()).toBe("light");
  });

  it("shows a chosen theme until the page is closed in a browser that keeps nothing", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
      clear() {},
    });
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe("light");
    act(() => result.current[1]("dark"));
    expect(result.current[0]).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

/* ---- The colours and the type ---- */

describe("ui.css (ADR-348 item 1)", () => {
  const css = readFileSync(join(import.meta.dirname, "../src/ui/ui.css"), "utf8");
  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    return css.slice(start, css.indexOf("\n}", start));
  };
  const tokens = (text: string) => [...text.matchAll(/^\s*(--ui-[a-z0-9-]+):\s*([^;]+);/gm)].map((m): [string, string] => [m[1] as string, m[2] as string]);
  const isColour = (value: string) => /#[0-9a-f]{3,8}\b|rgb\(/.test(value);

  it("gives every colour of the light theme a colour in the dark theme", () => {
    const light = tokens(block(":root")).filter(([, value]) => isColour(value));
    const dark = new Set(tokens(block(':root[data-theme="dark"]')).map(([name]) => name));
    expect(light.length).toBeGreaterThan(20);
    expect(light.map(([name]) => name).filter((name) => !dark.has(name))).toEqual([]);
  });

  it("draws every text of the light theme 4.5:1 or more on a card, a field and its own soft fill (WCAG 2.1 AA, SPEC 13.11)", () => {
    const light = new Map(tokens(block(":root")));
    const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    const luminance = (name: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => channel(Number.parseInt((light.get(name) as string).slice(at, at + 2), 16) / 255)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (text: string, ground: string) => {
      const [low, high] = [luminance(text), luminance(ground)].sort((a, b) => a - b) as [number, number];
      return (high + 0.05) / (low + 0.05);
    };
    const texts = ["--ui-text", "--ui-text-2", "--ui-text-3", "--ui-accent-text", "--ui-ok-text", "--ui-warn", "--ui-error"];
    const pairs = [
      ...texts.flatMap((text) => ["--ui-card", "--ui-field"].map((ground) => [text, ground] as const)),
      ["--ui-text-3", "--ui-accent-soft"] as const,
      ["--ui-accent-text", "--ui-accent-soft"] as const,
      ["--ui-warn", "--ui-warn-soft"] as const,
      ["--ui-error", "--ui-error-soft"] as const,
      // The status bar's labels stand on the darkest part of the canvas.
      ["--ui-text-2", "--ui-canvas-bottom"] as const,
    ];
    expect(pairs.filter(([text, ground]) => contrast(text, ground) < 4.5)).toEqual([]);
  });

  it("has one spacing scale, one type scale and Inter, and uses them", () => {
    const names = new Set(tokens(block(":root")).map(([name]) => name));
    for (const n of [1, 2, 3, 4, 5, 6]) expect(names.has(`--ui-space-${n}`)).toBe(true);
    for (const size of ["xs", "sm", "md", "lg", "xl"]) expect(names.has(`--ui-text-${size}`)).toBe(true);
    expect(block(":root")).toMatch(/--ui-font: Inter,/);
    // Outside the tokens, no font size is a number of its own and no family is named; the lines
    // of solver input (`CodeLines`) are the one block drawn in the fixed-width face.
    const rules = css.slice(css.indexOf(".ui-vh"));
    expect(rules.match(/font-size: (?!var\(--ui-text-)[^;]+;/g)).toBeNull();
    expect(rules.replace(block(".ui-code"), "").match(/font-family: (?!var\(--ui-font\))[^;]+;/g)).toBeNull();
  });

  it("has no monospaced typeface outside solver input, no capital-letter labels and no table rules", () => {
    // ADR-348 item 1: no monospaced typeface outside solver input and logs, which `CodeLines`
    // draws (M22.10, ADR-365) in the one token that names one.
    expect(css.replace(/--ui-font-mono: [^;]+;/, "")).not.toMatch(/monospace|text-transform/);
    expect(css.match(/var\(--ui-font-mono\)/g)).toHaveLength(1);
    expect(block(".ui-code")).toMatch(/font-family: var\(--ui-font-mono\);/);
    expect(block(".ui-table th,\n.ui-table td")).toMatch(/border: 0;/);
  });

  it("names every class ui-, so nothing in styles.css reaches a control and no control reaches outside", () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const classes = [...rules.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1] as string).filter((name) => !/^\d/.test(name));
    expect(classes.filter((name) => !name.startsWith("ui-"))).toEqual([]);
  });
});

/* ---- The parts ---- */

describe("the buttons", () => {
  it("are of three kinds, never submit a form, and pass on what a button takes", () => {
    const pressed = vi.fn();
    const submitted = vi.fn();
    render(
      <form onSubmit={submitted}>
        <ui.Button kind="main" onClick={pressed}>
          Run
        </ui.Button>
        <ui.Button>Export</ui.Button>
        <ui.Button kind="quiet" danger disabled aria-keyshortcuts="Delete">
          Remove
        </ui.Button>
      </form>,
    );
    const run = screen.getByRole("button", { name: "Run" });
    expect(run.className).toBe("ui-button ui-button-main");
    expect(run.getAttribute("type")).toBe("button");
    fireEvent.click(run);
    expect(pressed).toHaveBeenCalledOnce();
    expect(submitted).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Export" }).className).toBe("ui-button ui-button-plain");
    const remove = screen.getByRole("button", { name: "Remove" }) as HTMLButtonElement;
    expect(remove.className).toBe("ui-button ui-button-quiet ui-button-danger");
    expect(remove.disabled).toBe(true);
    expect(remove.getAttribute("aria-keyshortcuts")).toBe("Delete");
  });
});

describe("the folding group", () => {
  it("folds and unfolds from its heading, a button that says which it is", () => {
    render(
      <>
        <ui.Group title="Definition" count={2}>
          <span>inside definition</span>
        </ui.Group>
        <ui.Group title="Advanced" defaultOpen={false}>
          <span>inside advanced</span>
        </ui.Group>
      </>,
    );
    const definition = screen.getByRole("button", { name: /^Definition/ });
    const advanced = screen.getByRole("button", { name: "Advanced" });
    // A heading holds each, so a screen reader lists the groups of a panel.
    expect(definition.closest("h3")).not.toBeNull();
    expect(definition.getAttribute("aria-expanded")).toBe("true");
    expect(advanced.getAttribute("aria-expanded")).toBe("false");
    const body = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-controls") as string) as HTMLElement;
    expect(body(definition).hidden).toBe(false);
    expect(body(advanced).hidden).toBe(true);
    expect(body(advanced).textContent).toBe("inside advanced");
    // A button takes Enter and Space by itself; the press is what both give.
    fireEvent.click(advanced);
    expect(advanced.getAttribute("aria-expanded")).toBe("true");
    expect(body(advanced).hidden).toBe(false);
    fireEvent.click(definition);
    expect(definition.getAttribute("aria-expanded")).toBe("false");
    expect(body(definition).hidden).toBe(true);
  });

  it("unfolds when a field inside it shows a problem, so what stops a save is in sight", () => {
    render(
      <ui.Group title="Advanced" defaultOpen={false}>
        <ui.TextField label="Name" value="" onChange={() => {}} />
      </ui.Group>,
    );
    expect(screen.getByRole("button", { name: "Advanced" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBe("true");
  });
});

describe("the property row and its ? mark", () => {
  const HINT = "The total force on the faces, along X.";

  function Row({ onPanelKey }: { onPanelKey?: (key: string) => void }) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: stands for the settings panel, which listens for its keys.
      <div onKeyDown={(event) => onPanelKey?.(event.key)}>
        <ui.PropertyRow name="X component" htmlFor="x" help="load" hint={HINT} hintId="x-hint">
          <input id="x" aria-describedby="x-hint" />
        </ui.PropertyRow>
      </div>
    );
  }

  it("names the field by the row's name and gives the hidden text as its description", () => {
    render(<Row />);
    const field = screen.getByLabelText("X component");
    expect(field.id).toBe("x");
    // One label only: the ? mark is not a second name of the field.
    expect(screen.getAllByLabelText("X component")).toHaveLength(1);
    expect(description(field)).toBe(HINT);
    // The sentence is not drawn in the pane, and is still found by its words.
    expect(screen.getByText(HINT).className).toBe("ui-vh");
  });

  it("opens the field's text and its manual link from the keyboard, and Esc closes it and nothing else", () => {
    const panelKeys: string[] = [];
    render(<Row onPanelKey={(key) => panelKeys.push(key)} />);
    const mark = screen.getByRole("button", { name: "Help on X component" });
    expect(mark.getAttribute("aria-expanded")).toBe("false");
    expect(mark.getAttribute("aria-haspopup")).toBe("dialog");
    // Not a stop of Tab, which goes from value to value; F1 in the field opens it (M22.32).
    expect(mark.tabIndex).toBe(-1);
    expect(mark.title).toBe("Help on X component (F1 in the field)");
    const field = screen.getByLabelText("X component");
    field.focus();
    // In place of the browser's own help.
    expect(fireEvent.keyDown(field, { key: "F1" })).toBe(false);
    expect(mark.getAttribute("aria-expanded")).toBe("true");
    const card = screen.getByRole("dialog", { name: "Help on X component" });
    // Not modal: the panel under it stays in use.
    expect(card.getAttribute("aria-modal")).toBeNull();
    expect(within(card).getByText(HINT)).toBeTruthy();
    // The text is on the page once, and still the field's description.
    expect(screen.getAllByText(HINT)).toHaveLength(1);
    expect(description(screen.getByLabelText("X component"))).toBe(HINT);
    const link = within(card).getByRole("link", { name: "Documentation: X component" }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(helpUrl("load"));
    expect(link.target).toBe("_blank");
    expect(link.dataset.help).toBe("load");
    // The keys are on the link: Enter follows it, with no pointer.
    expect(document.activeElement).toBe(link);
    fireEvent.keyDown(link, { key: "Enter" });
    fireEvent.keyDown(link, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mark.getAttribute("aria-expanded")).toBe("false");
    // The keys are back in the field.
    expect(document.activeElement).toBe(field);
    // The panel saw F1, and Enter, which is not its own on a link, and never saw Esc: its draft stays.
    expect(panelKeys).toEqual(["F1", "Enter"]);
  });

  it("closes on a press elsewhere, on a second press of the mark, and when the keys leave it", () => {
    render(
      <>
        <Row />
        <button type="button">elsewhere</button>
      </>,
    );
    const mark = screen.getByRole("button", { name: "Help on X component" });
    fireEvent.click(mark);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(mark);
    // A press on the mark itself is the mark's: it closes once, not twice.
    fireEvent.pointerDown(mark);
    fireEvent.click(mark);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(mark);
    const link = screen.getByRole("link");
    fireEvent.blur(link, { relatedTarget: screen.getByRole("button", { name: "elsewhere" }) });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("draws a text without a topic, a topic without a text, and no mark for neither", () => {
    render(
      <>
        <ui.PropertyRow name="Text only" hint="Only words.">
          <ui.RowText>1</ui.RowText>
        </ui.PropertyRow>
        <ui.PropertyRow name="Topic only" help="mesh">
          <ui.RowText>2</ui.RowText>
        </ui.PropertyRow>
        <ui.PropertyRow name="Neither">
          <ui.RowText figures>3</ui.RowText>
        </ui.PropertyRow>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Help on Text only" }));
    expect(within(screen.getByRole("dialog")).queryByRole("link")).toBeNull();
    // With no link to take them, the keys are on the card itself, and Esc still closes it.
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Help on Topic only" }));
    expect(within(screen.getByRole("dialog")).getByRole("link").getAttribute("href")).toBe(helpUrl("mesh"));
    expect(screen.queryByRole("button", { name: "Help on Neither" })).toBeNull();
    // A row without a field is a group named by its name, with its value inside.
    expect(within(screen.getByRole("group", { name: "Neither" })).getByText("3").className).toContain("ui-figures");
  });

  it("is marked, with its short reason, only when it is given a state", () => {
    render(
      <>
        <ui.PropertyRow name="Fine" reason="never shown without words of its own">
          <ui.RowText>ok</ui.RowText>
        </ui.PropertyRow>
        <ui.PropertyRow name="Mesh quality" state="warn" reason="3.1 % of the elements are outside the warning limits.">
          <ui.RowText>Warnings</ui.RowText>
        </ui.PropertyRow>
      </>,
    );
    expect(screen.getByRole("group", { name: "Fine" }).dataset.state).toBeUndefined();
    const marked = screen.getByRole("group", { name: "Mesh quality" });
    expect(marked.dataset.state).toBe("warn");
    expect(within(marked).getByRole("status").textContent).toBe("3.1 % of the elements are outside the warning limits.");
  });
});

describe("the pop-over's place", () => {
  it("is under its control with their right edges in line, over it when there is no room under, and inside the window", async () => {
    const { popoverPlace } = ui;
    const window = { width: 1280, height: 720 };
    const size = { width: 300, height: 100 };
    expect(popoverPlace({ left: 1000, right: 1020, top: 200, bottom: 220 }, size, window)).toEqual({ left: 720, top: 226 });
    expect(popoverPlace({ left: 1000, right: 1020, top: 680, bottom: 700 }, size, window)).toEqual({ left: 720, top: 574 });
    expect(popoverPlace({ left: 40, right: 60, top: 200, bottom: 220 }, size, window).left).toBe(8);
    expect(popoverPlace({ left: 1270, right: 1290, top: 200, bottom: 220 }, size, window).left).toBe(972);
    // Too tall for either side: under, where the window scrolls to it.
    expect(popoverPlace({ left: 500, right: 520, top: 40, bottom: 60 }, { width: 300, height: 700 }, window).top).toBe(66);
  });
});

describe("the tick, the table, the card and the pane's foot", () => {
  it("names a tick by its words and reports a press", () => {
    const changed = vi.fn();
    render(
      <ui.Tick checked={false} onChange={(event) => changed(event.target.checked)}>
        Keep the raw output
      </ui.Tick>,
    );
    const box = screen.getByRole("checkbox", { name: "Keep the raw output" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(changed).toHaveBeenCalledWith(true);
  });

  it("ticks a list one by one, and a long one with All and None in a box of its own (M22.36)", () => {
    const changed = vi.fn();
    const rows = (count: number, on: readonly number[]) =>
      Array.from({ length: count }, (_, k) => ({ key: k + 1, label: `Bolt ${k + 1}`, checked: on.includes(k + 1), note: k === 0 ? " (now Steel)" : undefined }));
    const { rerender } = render(<ui.TickList label="Bodies" rows={rows(ui.PLAIN_TICKS, [2])} onChange={changed} />);
    const list = within(screen.getByRole("group", { name: "Bodies" }));
    fireEvent.click(list.getByRole("checkbox", { name: "Bolt 1 (now Steel)" }));
    fireEvent.click(list.getByRole("checkbox", { name: "Bolt 2" }));
    expect(changed.mock.calls).toEqual([[[1], true], [[2], false]]);
    // Few enough to read at once: no more than the ticks.
    expect(list.queryByRole("button")).toBeNull();
    expect(document.querySelector(".ui-tick-list-box")).toBeNull();
    changed.mockClear();
    const many = ui.PLAIN_TICKS + 1;
    rerender(<ui.TickList label="Bodies" rows={rows(many, [2, 4])} onChange={changed} />);
    expect(document.querySelector(".ui-tick-list-box")).not.toBeNull();
    // All and None report the rows that change, and are greyed where none would.
    fireEvent.click(list.getByRole("button", { name: "All: Bodies" }));
    fireEvent.click(list.getByRole("button", { name: "None: Bodies" }));
    expect(changed.mock.calls).toEqual([[[1, 3, 5, 6, 7], true], [[2, 4], false]]);
    rerender(<ui.TickList label="Bodies" rows={rows(many, [])} onChange={changed} />);
    expect(list.getByRole<HTMLButtonElement>("button", { name: "None: Bodies" }).disabled).toBe(true);
    rerender(<ui.TickList label="Bodies" rows={rows(many, [1, 2, 3, 4, 5, 6, 7])} onChange={changed} />);
    expect(list.getByRole<HTMLButtonElement>("button", { name: "All: Bodies" }).disabled).toBe(true);
  });

  it("draws values that are only read as a table a screen reader can walk, numbers to the right", () => {
    render(
      <ui.ValueTable
        caption="Reactions at the supports"
        captionHidden
        corner="Support"
        columns={[{ name: "X", unit: "kN" }, { name: "Y", unit: "kN" }, { name: "Note", text: true }]}
        rows={[
          { name: "Fixed end", values: ["-30.000", "0.000", "held"] },
          { name: "Applied", values: ["30.000", "0.000", ""] },
        ]}
      />,
    );
    const table = screen.getByRole("table", { name: "Reactions at the supports" });
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Support", "XkN", "YkN", "Note"]);
    expect(within(table).getAllByRole("rowheader").map((th) => th.textContent)).toEqual(["Fixed end", "Applied"]);
    const cells = within(table).getAllByRole("cell");
    expect(cells.map((td) => td.textContent)).toEqual(["-30.000", "0.000", "held", "30.000", "0.000", ""]);
    expect(cells.map((td) => td.className)).toEqual(["ui-table-number", "ui-table-number", "", "ui-table-number", "ui-table-number", ""]);
  });

  it("stacks a table's names over their numbers in a card with no room beside them (M22.26)", () => {
    render(
      <ui.ValueTable
        stacked
        caption="Reactions and loads"
        columns={[{ name: "Fx" }, { name: "Fy" }]}
        rows={[{ name: "Fixed end of the larger diameter", values: ["-1.2e-5", "125700"] }]}
      />,
    );
    // The same table to a reader: only its style sheet stacks it, by as many columns as it has numbers.
    const table = screen.getByRole("table", { name: "Reactions and loads" });
    expect(table.className).toBe("ui-table ui-table-stacked");
    expect(table.style.getPropertyValue("--ui-table-columns")).toBe("2");
    expect(within(table).getAllByRole("rowheader").map((th) => th.textContent)).toEqual(["Fixed end of the larger diameter"]);
    expect(within(table).getAllByRole("cell").map((td) => td.textContent)).toEqual(["-1.2e-5", "125700"]);
  });

  it("draws a result tile as a group named by its name, the value before its unit and place, the ? mark last (M25.7a)", () => {
    render(
      <ui.Tiles>
        <ui.Tile name="Von Mises stress, max" value="183.3" unit="MPa" place="at (149.7, 55, 2.3) mm" hint="Nodal-averaged." shown />
        <ui.Tile name="Safety factor, min" value="1.35" unit="1" place="against yield" />
      </ui.Tiles>,
    );
    const stress = screen.getByRole("group", { name: "Von Mises stress, max" });
    expect(stress.getAttribute("data-shown")).toBe("true");
    // A reader hears the name, the value with its unit and where it is, then the ? mark's text.
    expect(stress.textContent).toBe("Von Mises stress, max183.3 MPaat (149.7, 55, 2.3) mmHelp on Von Mises stress, maxNodal-averaged.");
    expect(within(stress).getByRole("button", { name: "Help on Von Mises stress, max" })).toBeTruthy();
    // A number without a unit ("1") is drawn alone; a tile with no text has no ? mark.
    const factor = screen.getByRole("group", { name: "Safety factor, min" });
    expect(factor.textContent).toBe("Safety factor, min1.35against yield");
    expect(factor.getAttribute("data-shown")).toBeNull();
  });

  it("makes a card with a title a region of that name, with its foot after what scrolls", () => {
    render(
      <ui.FloatingCard
        title="Pull"
        tag="Force"
        foot={
          <ui.PaneFoot note="Saved">
            <ui.Button kind="main">Run</ui.Button>
          </ui.PaneFoot>
        }
      >
        <span>rows</span>
      </ui.FloatingCard>,
    );
    const card = screen.getByRole("region", { name: "Pull" });
    expect(within(card).getByRole("heading", { name: "Pull", level: 2 })).toBeTruthy();
    expect(within(card).getByText("Force").className).toBe("ui-card-tag");
    // A division, not a footer: a footer in a card reads as the page's own to a screen reader's landmarks.
    const foot = card.querySelector(".ui-pane-foot") as HTMLElement;
    expect(within(foot).getByText("Saved")).toBeTruthy();
    expect(within(foot).getByRole("button", { name: "Run" })).toBeTruthy();
    expect([...card.children].map((child) => child.className)).toEqual(["ui-card-head", "ui-card-body", "ui-pane-foot"]);
    cleanup();
    render(<ui.FloatingCard label="Probes">list</ui.FloatingCard>);
    expect(screen.getByRole("region", { name: "Probes" })).toBeTruthy();
  });

  it("a press on a button of the foot leaves the field on the click, so that the foot does not move from under it (M24.38)", () => {
    const left = vi.fn();
    const pressed = vi.fn();
    render(
      <>
        <input aria-label="Stop limit" onBlur={left} />
        <ui.PaneFoot note="Saved">
          <ui.Button onClick={() => pressed(left.mock.calls.length)}>Run</ui.Button>
        </ui.PaneFoot>
      </>,
    );
    const button = screen.getByRole("button", { name: "Run" });
    screen.getByLabelText("Stop limit").focus();
    // False: the browser is told not to move the focus on the press.
    expect(fireEvent.mouseDown(button)).toBe(false);
    expect(left).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
    // The field is left before the button does its work.
    expect(pressed).toHaveBeenCalledExactlyOnceWith(1);
    // The words beside the buttons can still be marked with the mouse.
    expect(fireEvent.mouseDown(screen.getByText("Saved"))).toBe(true);
  });
});

describe("the notice, the slider and the texts of a group and of a card (M25.4)", () => {
  it("says a failed check as an alert and anything else as a status, with the way to the detail", () => {
    const open = vi.fn();
    render(
      <>
        <ui.Notice kind="warn" label="Mesh quality" action={<ui.Button kind="quiet" onClick={open}>Quality report</ui.Button>}>
          2 elements are outside the warning limits.
        </ui.Notice>
        <ui.Notice kind="error">The mesh could not be made.</ui.Notice>
        <ui.Notice kind="info" role="note">
          Reused the mesh made earlier.
        </ui.Notice>
      </>,
    );
    const warn = screen.getByRole("status", { name: "Mesh quality" });
    expect(warn.getAttribute("data-kind")).toBe("warn");
    expect(warn.textContent).toBe("2 elements are outside the warning limits.Quality report");
    fireEvent.click(within(warn).getByRole("button", { name: "Quality report" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe("The mesh could not be made.");
    expect(screen.getByRole("note").getAttribute("data-kind")).toBe("info");
  });

  it("puts a notice's action on a line under words of several lines, and no line where there is no action (M24.39)", () => {
    const action = <ui.Button kind="quiet">Use fineness 3</ui.Button>;
    const { rerender } = render(<ui.Notice kind="warn" actionBelow action={action}>Too large to run.</ui.Notice>);
    const under = () => screen.getByRole("status").querySelector(".ui-notice-below");
    expect(within(under() as HTMLElement).getByRole("button", { name: "Use fineness 3" })).toBeTruthy();
    rerender(<ui.Notice kind="warn" action={action}>Too large to run.</ui.Notice>);
    expect(under()).toBeNull();
    rerender(<ui.Notice kind="warn" actionBelow action={false}>Too large to run.</ui.Notice>);
    expect(under()).toBeNull();
    expect(screen.getByRole("status").hasAttribute("data-below")).toBe(false);
  });

  it("moves the slider with its row's name and says its value in words", () => {
    const changed = vi.fn();
    render(<ui.SliderField label="Fineness" min={1} max={10} value={5} valueText="5 of 10" hint="1 is very coarse, 10 very fine." onChange={changed} />);
    const slider = screen.getByRole("slider", { name: "Fineness" }) as HTMLInputElement;
    expect(slider.getAttribute("aria-valuetext")).toBe("5 of 10");
    expect(document.getElementById(slider.getAttribute("aria-describedby") as string)?.textContent).toBe("1 is very coarse, 10 very fine.");
    expect(screen.getByRole("status").textContent).toBe("5");
    fireEvent.change(slider, { target: { value: "7" } });
    expect(changed).toHaveBeenCalledWith(7);
  });

  it("keeps a group's text behind the ? mark of its heading, beside its action, and the fold still folds", () => {
    const add = vi.fn();
    render(
      <ui.Group title="Local sizes" count={1} hint="A smaller size on faces, edges or bodies." help="meshSize" action={<ui.Button kind="quiet" onClick={add}>Add</ui.Button>}>
        <span>rows</span>
      </ui.Group>,
    );
    const fold = screen.getByRole("button", { name: /^Local sizes/ });
    // The text is there for a reader and not drawn until the mark is opened.
    expect(screen.getByText("A smaller size on faces, edges or bodies.").className).toBe("ui-vh");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(add).toHaveBeenCalledTimes(1);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Help on Local sizes" }));
    const help = screen.getByRole("dialog", { name: "Help on Local sizes" });
    expect(within(help).getByText("A smaller size on faces, edges or bodies.")).toBeTruthy();
    expect(within(help).getByRole("link").getAttribute("data-help")).toBe("meshSize");
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps a card's own text behind the ? mark of its head, and names a card by its label over its title", () => {
    render(
      <ui.FloatingCard title="Mesh 1" label="Mesh" hint="A run uses the mesh marked for runs." help="mesh">
        rows
      </ui.FloatingCard>,
    );
    const card = screen.getByRole("region", { name: "Mesh" });
    expect(within(card).getByRole("heading", { name: "Mesh 1", level: 2 })).toBeTruthy();
    expect(within(card).getByText("A run uses the mesh marked for runs.").className).toBe("ui-vh");
    fireEvent.click(within(card).getByRole("button", { name: "Help on Mesh" }));
    expect(within(screen.getByRole("dialog", { name: "Help on Mesh" })).getByText("A run uses the mesh marked for runs.")).toBeTruthy();
  });
});

describe("the read row, the file button, the choice of one and the card's close (M25.4)", () => {
  it("draws a value that is only read as a group named by its row, with its text behind the ? mark and its actions after it", () => {
    const press = vi.fn();
    render(
      <ui.ReadRow
        name="Model size"
        hint="The box round the model."
        figures
        actions={
          <ui.Button kind="quiet" onClick={press}>
            Scale
          </ui.Button>
        }
      >
        300 × 100 × 5 mm
      </ui.ReadRow>,
    );
    const row = screen.getByRole("group", { name: "Model size" });
    const value = within(row).getByText("300 × 100 × 5 mm");
    expect(value.className).toBe("ui-row-text ui-figures ui-row-wrap");
    expect(within(row).getByText("The box round the model.").className).toBe("ui-vh");
    fireEvent.click(within(row).getByRole("button", { name: "Scale" }));
    expect(press).toHaveBeenCalledTimes(1);
  });

  it("draws a file field as a button that hands on the files chosen and what a file field takes", () => {
    const files = vi.fn();
    render(
      <ui.FileButton kind="main" accept=".step" aria-label="STEP file" onFiles={files}>
        Upload a STEP file
      </ui.FileButton>,
    );
    const input = screen.getByLabelText("STEP file") as HTMLInputElement;
    expect([input.type, input.accept]).toEqual(["file", ".step"]);
    expect(input.closest("label")?.className).toBe("ui-button ui-button-main ui-file");
    expect(input.closest("label")?.textContent).toBe("Upload a STEP file");
    fireEvent.change(input, { target: { files: [new File(["x"], "a.step")] } });
    expect(files).toHaveBeenCalledTimes(1);
  });

  it("offers a choice of one as radios under their name, each with its detail, and reports the one pressed", () => {
    const chosen = vi.fn();
    render(
      <ui.Choices
        label="Format"
        help="meshExport"
        value="msh"
        options={[
          { value: "msh", label: "MSH", detail: "Gmsh's own format." },
          { value: "vtk", label: "VTK" },
        ]}
        onChange={chosen}
      />,
    );
    const group = screen.getByRole("group", { name: /^Format/ });
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => [r.value, r.checked])).toEqual([
      ["msh", true],
      ["vtk", false],
    ]);
    expect(within(group).getByRole("radio", { name: /^MSH/ })).toBe(radios[0]);
    expect(within(group).getByText("Gmsh's own format.").className).toBe("ui-choice-detail");
    expect(within(group).getByRole("button", { name: "Help on Format" })).toBeTruthy();
    fireEvent.click(radios[1] as HTMLInputElement);
    expect(chosen).toHaveBeenCalledWith("vtk");
  });

  it("closes a card that floats over the model from its head, and marks a table's heading rows and states", () => {
    const close = vi.fn();
    render(
      <ui.FloatingCard title="Measure" names="wrap" onClose={close} closeLabel="Close Measure">
        <ui.ValueTable
          caption="Checks"
          corner="Check"
          columns={[{ name: "Outcome", text: true }]}
          rows={[
            { name: "Body 1", head: <button type="button">Show Body 1</button>, values: ["Clear"] },
            { name: "Closed", values: ["No"], state: "warn" },
          ]}
        />
      </ui.FloatingCard>,
    );
    const card = screen.getByRole("region", { name: "Measure" });
    expect(card.getAttribute("data-names")).toBe("wrap");
    fireEvent.click(within(card).getByRole("button", { name: "Close Measure" }));
    expect(close).toHaveBeenCalledTimes(1);
    const rows = within(card).getAllByRole("row");
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual([null, null, "warn"]);
    expect(within(rows[1] as HTMLElement).getByRole("button", { name: "Show Body 1" })).toBeTruthy();
  });
});

describe("the dialog", () => {
  function Asking({ onAnswer }: { onAnswer: (answer: string) => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Run
        </button>
        {open && (
          <ui.Dialog
            title="Run with 2 warnings"
            tone="warn"
            note="These points are unusual and are recorded with the run."
            onClose={() => {
              setOpen(false);
              onAnswer("closed");
            }}
            foot={
              <>
                <ui.Button onClick={() => onAnswer("cancel")}>Cancel</ui.Button>
                <ui.Button kind="main" onClick={() => onAnswer("run")}>
                  Accept and run
                </ui.Button>
              </>
            }
          >
            <ui.DialogItem>Mesh 1: 3.1 % of the elements are outside the warning limits.</ui.DialogItem>
            <ui.Tick data-autofocus="">I have read these warnings</ui.Tick>
          </ui.Dialog>
        )}
      </>
    );
  }

  it("is modal, named by its title and described by its note, and takes the keys to the control marked for them", () => {
    render(<Asking onAnswer={() => {}} />);
    const run = screen.getByRole("button", { name: "Run" });
    run.focus();
    fireEvent.click(run);
    const dialog = screen.getByRole("dialog", { name: "Run with 2 warnings" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(description(dialog)).toBe("These points are unusual and are recorded with the run.");
    expect(dialog.dataset.tone).toBe("warn");
    expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "I have read these warnings" }));
  });

  it("keeps Tab inside it, both ways round", () => {
    render(<Asking onAnswer={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const dialog = screen.getByRole("dialog");
    const tick = screen.getByRole("checkbox");
    const accept = screen.getByRole("button", { name: "Accept and run" });
    accept.focus();
    expect(fireEvent.keyDown(accept, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(tick);
    expect(fireEvent.keyDown(tick, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(accept);
    // Between its controls Tab is the browser's own.
    tick.focus();
    expect(fireEvent.keyDown(tick, { key: "Tab" })).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes on Esc and on a press beside it, gives the keys back, and lets no key through to what is under it", () => {
    const answers: string[] = [];
    const under = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands for the workbench, which listens for its keys.
      <div onKeyDown={under}>
        <Asking onAnswer={(answer) => answers.push(answer)} />
      </div>,
    );
    const run = screen.getByRole("button", { name: "Run" });
    run.focus();
    fireEvent.click(run);
    fireEvent.keyDown(screen.getByRole("checkbox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(run);
    expect(under).not.toHaveBeenCalled();
    fireEvent.click(run);
    // A press on the dialog itself is not a press beside it.
    fireEvent.pointerDown(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.pointerDown(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(answers).toEqual(["closed", "closed"]);
  });
});

/* ---- The fields, held to their twins ---- */

const BODIES = [
  { tag: 1, material: "m" },
  { tag: 2, material: "m" },
  { tag: 3, material: "m" },
];

const SELECTIONS: Pick<SimulationSpec, "selections"> = {
  selections: [
    { id: "sel-1", name: "Flange", entity: "faces", tags: [3, 7] },
    { id: "sel-2", name: "Rim", entity: "edges", tags: [5] },
    { id: "sel-3", name: "Shell", entity: "bodies", tags: [1, 2] },
  ] as never,
};

const TUBE = { coordinateSystems: [{ id: "cs-1", name: "Tube axis" }] } as unknown as SimulationSpec;
const NO_SYSTEMS = {} as SimulationSpec;

/** A step of a script: something done to a field, by the name a user finds it by. */
type Step =
  | { type: string; into: string }
  | { choose: string; in: string }
  | { press: string; on: string }
  | { leave: string }
  | { focus: string }
  | { click: string }
  | { tick: string };

function run(step: Step) {
  if ("type" in step) fireEvent.change(screen.getByLabelText(step.into), { target: { value: step.type } });
  else if ("choose" in step) fireEvent.change(screen.getByLabelText(step.in), { target: { value: step.choose } });
  else if ("press" in step) fireEvent.keyDown(screen.getByLabelText(step.on), { key: step.press });
  else if ("leave" in step) fireEvent.blur(screen.getByLabelText(step.leave));
  else if ("focus" in step) fireEvent.focus(screen.getByLabelText(step.focus));
  else if ("click" in step) fireEvent.click(screen.getByRole("button", { name: step.click }));
  else fireEvent.click(screen.getByRole("checkbox", { name: step.tick }));
}

type Fields = typeof ui;

/** One field, drawn the same way from either folder, and what is done to it. */
type Case = {
  name: string;
  /** The field's label, where its text field is read after the script. */
  label?: string;
  draw: (f: Fields, report: (value: unknown) => void, value: never) => ReactNode;
  initial: unknown;
  script: readonly Step[];
};

const CASES: readonly Case[] = [
  {
    name: "QuantityField: a bare number, a number with its unit, a refused text, another unit",
    label: "Size",
    initial: { value: 5, unit: "mm" },
    draw: (f, report, value) => <f.QuantityField label="Size" kind="length" positive help="meshSize" hint="A hint." value={value} onChange={report} />,
    script: [
      { focus: "Size" },
      { type: "4", into: "Size" },
      { type: "0.2 in", into: "Size" },
      { press: "Enter", on: "Size" },
      { type: "25 m", into: "Size" },
      { type: "25 mx", into: "Size" },
      { type: "-1", into: "Size" },
      { type: "", into: "Size" },
      { type: "3", into: "Size" },
      { choose: "m", in: "Size unit" },
      { type: "1 ksi", into: "Size" },
      { leave: "Size" },
    ],
  },
  {
    name: "QuantityField: empty, with the system's unit offered and another picked",
    label: "Force",
    initial: null,
    draw: (f, report, value) => <f.QuantityField label="Force" kind="force" help="load" value={value} onChange={report} />,
    script: [{ choose: "kN", in: "Force unit" }, { type: "2.5", into: "Force" }, { type: "1 lbf", into: "Force" }, { leave: "Force" }, { type: "x", into: "Force" }],
  },
  {
    name: "NumberField: bounds, whole numbers and what is not a number",
    label: "Modes",
    initial: 10,
    draw: (f, report, value) => (
      <f.NumberField label="Modes" help="modal" hint="A hint." whole range={{ above: 0, below: 201 }} value={value} onChange={report} />
    ),
    script: [
      { type: "12", into: "Modes" },
      { type: "2.5", into: "Modes" },
      { type: "0", into: "Modes" },
      { type: "201", into: "Modes" },
      { type: "1e", into: "Modes" },
      { type: "", into: "Modes" },
      { type: "200", into: "Modes" },
    ],
  },
  {
    name: "NumberField: inclusive bounds with their own words, and an upper bound that is allowed",
    label: "Growth",
    initial: null,
    draw: (f, report, value) => (
      <>
        <f.NumberField label="Growth" placeholder="1.6" within={{ min: 1, max: 3 }} value={value} onChange={report} />
        <f.NumberField label="Ratio" range={{ above: -1, below: 0.5, orEqual: true }} value={0.3} onChange={report} />
        <f.NumberField label="Factor" range={{ above: 0, below: Number.POSITIVE_INFINITY }} value={1} onChange={report} />
      </>
    ),
    script: [
      { type: "1", into: "Growth" },
      { type: "3.5", into: "Growth" },
      { type: "3", into: "Growth" },
      { type: "0.5", into: "Ratio" },
      { type: "0.6", into: "Ratio" },
      { type: "-1", into: "Ratio" },
      { type: "0", into: "Factor" },
      { type: "7", into: "Factor" },
    ],
  },
  {
    name: "TextField: a name, trimmed, never empty",
    label: "Name",
    initial: "Base",
    draw: (f, report, value) => <f.TextField label="Name" help="support" rename value={value} onChange={report} />,
    script: [
      { type: "Clamp", into: "Name" },
      { type: "", into: "Name" },
      { type: "   ", into: "Name" },
      { type: "  Left clamp ", into: "Name" },
    ],
  },
  {
    name: "FormulaField: every change reported, readable or not",
    label: "Temperature",
    initial: "20 + 0.5 * z",
    draw: (f, report, value) => (
      <f.FormulaField label="Temperature" help="thermalStress" hint="A formula in x, y and z." example="100 * x" value={value} onChange={report} />
    ),
    script: [
      { type: "20 +", into: "Temperature" },
      { type: "", into: "Temperature" },
      { type: "sin(x) * 3", into: "Temperature" },
      { type: "y ** 2", into: "Temperature" },
    ],
  },
  {
    name: "UnitField: the units of its kind, and a stored unit the table does not list",
    initial: "furlong",
    draw: (f, report, value) => <f.UnitField label="Length in" kind="length" help="units" value={value} onChange={report} />,
    script: [{ choose: "mm", in: "Length in" }, { choose: "in", in: "Length in" }],
  },
  {
    name: "FacesField: the viewer's selection taken and removed",
    initial: [7],
    draw: (f, report, value) => <f.FacesField faces={value} selection={new Set([9, 3])} onChange={report} />,
    script: [{ click: "Pick the 2 selected faces" }, { click: "Remove all faces" }],
  },
  {
    name: "TagsField: edges, one selected, with the setup's saved selections offered",
    initial: [],
    draw: (f, report, value) => (
      <f.TagsField
        tags={value}
        selection={new Set([5])}
        noun={{ label: "Edges", one: "edge", many: "edges" }}
        scoping={f.scopingOf(SELECTIONS, "edges", {}, (selection) => report({ selection }))}
        onChange={report}
      />
    ),
    script: [{ click: "Pick the selected edge" }, { choose: "sel-2", in: "Edges from" }, { choose: "", in: "Edges from" }],
  },
  {
    name: "BodiesField: ticked and unticked, kept in order",
    initial: [2],
    draw: (f, report, value) => <f.BodiesField bodies={BODIES} tags={value} onChange={report} />,
    script: [{ tick: "Body 3" }, { tick: "Body 1" }, { tick: "Body 2" }],
  },
  {
    name: "AxesField: global, or one of the setup's coordinate systems",
    initial: null,
    draw: (f, report, value) => <f.AxesField spec={TUBE} value={value} onChange={report} />,
    script: [{ choose: "cs-1", in: "Axes" }, { choose: "", in: "Axes" }],
  },
];

/** Draws a case's field with a value that follows what it reports, as a panel's draft does. */
function play(fields: Fields, c: Case) {
  const reports: unknown[] = [];
  function Harness() {
    const [value, setValue] = useState(c.initial);
    return (
      <UnitSystemProvider value="metric-mm">
        {c.draw(
          fields,
          (next) => {
            reports.push(next);
            // A scoping's answer is not the field's value.
            if (next === null || typeof next !== "object" || !("selection" in next)) setValue(next);
          },
          value as never,
        )}
      </UnitSystemProvider>
    );
  }
  render(<Harness />);
  /** What the page shows of the fields after each step: text, the problem mark, and the lists' choices. */
  const seen: unknown[] = [];
  const look = () =>
    [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].map((el) => ({
      value: el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value,
      invalid: el.getAttribute("aria-invalid") === "true",
      disabled: el.disabled,
      options: el instanceof HTMLSelectElement ? [...el.options].map((o) => `${o.value}=${o.textContent}`) : undefined,
      attributes: ["maxlength", "inputmode", "placeholder", "data-rename", "spellcheck", "autocomplete"].map((a) => el.getAttribute(a)),
    }));
  seen.push(look());
  for (const step of c.script) {
    run(step);
    seen.push(look());
  }
  const buttons = [...document.querySelectorAll("button")]
    .filter((b) => !b.classList.contains("ui-help"))
    // By its name, a button whose words are short ("Pick") being named in full for a screen
    // reader, and in the order of their names: a row may put its buttons in another order.
    .map((b) => `${b.getAttribute("aria-label") ?? b.textContent}${b.disabled ? " (off)" : ""}`)
    .sort();
  cleanup();
  return { reports, seen, buttons };
}

// What each script drew and reported through the old fields of src/setup/fields.tsx, recorded
// from them before M25.10b deleted that file (ADR-350 item 1, ADR-363): the twins are held to it.
const TWINS_RECORD = join(__dirname, "records", "field-twins.json");

describe("a field of src/ui does what its twin of src/setup/fields.tsx did", () => {
  const record = JSON.parse(readFileSync(TWINS_RECORD, "utf8")) as {
    cases: Record<string, { reports: unknown[]; seen: unknown[]; buttons: string[] }>;
    scoping: unknown[];
  };

  it("has a field for every field and helper the panels imported, and a record for every script", () => {
    for (const name of ["AxesField", "BodiesField", "FacesField", "FormulaField", "NumberField", "QuantityField", "TagsField", "TextField", "UnitField", "scopingOf"]) {
      expect(typeof (ui as Record<string, unknown>)[name], name).toBe("function");
    }
    expect(Object.keys(record.cases).sort()).toEqual(CASES.map((c) => c.name).sort());
  });

  it.each(CASES)("$name", (c) => {
    const before = record.cases[c.name];
    if (before === undefined) throw new Error(`No record of ${c.name}`);
    const after = JSON.parse(JSON.stringify(play(ui, c)));
    // The same reports in the same order: what reaches the panel's draft is unchanged.
    expect(after.reports).toEqual(before.reports);
    expect(before.reports.length).toBeGreaterThan(0);
    // The same text, problem marks, choices and attributes in every field after every step.
    expect(after.seen).toEqual(before.seen);
    expect(after.buttons).toEqual(before.buttons);
  });

  it("scopes a field by the setup's saved selections as its twin did", () => {
    expect(JSON.parse(JSON.stringify(scopings(ui)))).toEqual(record.scoping);
  });
});

/** What scopingOf answers for every kind of entity and item. */
function scopings(fields: Fields) {
  const out: unknown[] = [];
  for (const entity of ["faces", "edges", "bodies"] as const) {
    for (const item of [{}, { selection: "sel-1" }, { selection: "sel-2" }, { selection: "gone" }]) {
      const b = fields.scopingOf(SELECTIONS, entity, item, () => {});
      out.push({ selections: b.selections, value: b.value });
    }
  }
  return out;
}

describe("where a field of src/ui draws what its twin printed under it", () => {
  it("puts a field's hint behind the ? mark, word for word, with its manual link, and keeps it the field's description", () => {
    render(
      <UnitSystemProvider value="metric-mm">
        <ui.QuantityField label="Size" kind="length" help="meshSize" hint="The size the mesher aims for." value={null} onChange={() => {}} />
        <ui.NumberField label="Modes" help="modal" hint="How many modes are found." value={10} onChange={() => {}} />
        <ui.FormulaField label="Temperature" help="thermalStress" hint="A formula in x, y and z." value="20" onChange={() => {}} />
        <ui.SelectField label="Solver" help="solver" hint="Direct solvers need more memory." value="a" onChange={() => {}} options={[{ value: "a", label: "A" }]} />
        <ui.TickField label="Suppressed" help="suppressed" hint="Left out of the run." checked={false} onChange={() => {}} />
      </UnitSystemProvider>,
    );
    const hints: [string, string, string][] = [
      ["Size", "The size the mesher aims for.", "meshSize"],
      ["Modes", "How many modes are found.", "modal"],
      ["Temperature", "A formula in x, y and z.", "thermalStress"],
      ["Solver", "Direct solvers need more memory.", "solver"],
      ["Suppressed", "Left out of the run.", "suppressed"],
    ];
    for (const [label, hint, topic] of hints) {
      expect(description(screen.getByLabelText(label)), label).toBe(hint);
      expect(screen.getByText(hint).className, label).toBe("ui-vh");
      const mark = screen.getByRole("button", { name: `Help on ${label}` });
      fireEvent.click(mark);
      const card = screen.getByRole("dialog", { name: `Help on ${label}` });
      expect(within(card).getByText(hint).tagName).toBe("P");
      expect(within(card).getByRole("link").getAttribute("href")).toBe(helpUrl(topic as never));
      fireEvent.keyDown(card, { key: "Escape" });
      // The keys go to the field the text is about, not to the mark, which Tab does not stop at (M22.32).
      expect(document.activeElement).toBe(screen.getByLabelText(label));
    }
  });

  it("says a refused value's reason under the value, first in the field's description, and marks the row", () => {
    render(
      <UnitSystemProvider value="metric-mm">
        <ui.QuantityField label="Size" kind="length" positive hint="The size the mesher aims for." value={{ value: 5, unit: "mm" }} onChange={() => {}} />
        <ui.NumberField label="Modes" whole value={10} onChange={() => {}} />
        <ui.TextField label="Name" value="Base" onChange={() => {}} />
        <ui.FormulaField label="Temperature" value="20" onChange={() => {}} />
      </UnitSystemProvider>,
    );
    const row = (label: string) => screen.getByLabelText(label).closest(".ui-row") as HTMLElement;
    for (const label of ["Size", "Modes", "Name", "Temperature"]) {
      expect(row(label).dataset.state, label).toBeUndefined();
      expect(row(label).querySelector(".ui-row-reason"), label).toBeNull();
    }
    const refused: [string, string, string][] = [
      ["Size", "-1", "Enter a value greater than 0. The size the mesher aims for."],
      ["Modes", "2.5", "Enter a whole number, for example 10."],
      ["Name", "", "Enter a name."],
      ["Temperature", "", "Enter the formula, for example 20 + 0.5 * z."],
    ];
    for (const [label, text, said] of refused) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
      expect(screen.getByLabelText(label).getAttribute("aria-invalid"), label).toBe("true");
      expect(description(screen.getByLabelText(label)), label).toBe(said);
      expect(row(label).dataset.state, label).toBe("error");
    }
    // A value typed with its unit says what it will be shown as, and is no problem.
    fireEvent.change(screen.getByLabelText("Size"), { target: { value: "1 in" } });
    expect(row("Size").dataset.state).toBeUndefined();
    expect(row("Size").querySelector(".ui-row-reason")?.textContent).toBe("= 25.4 mm");
  });

  it("puts a physical value's unit inside its field, named after the field", () => {
    render(
      <UnitSystemProvider value="metric-mm">
        <ui.QuantityField label="X component" kind="force" value={{ value: 30, unit: "kN" }} onChange={() => {}} />
      </UnitSystemProvider>,
    );
    const value = screen.getByLabelText("X component");
    const unit = screen.getByLabelText("X component unit") as HTMLSelectElement;
    expect(unit.value).toBe("kN");
    expect(value.parentElement).toBe(unit.parentElement);
    expect(value.parentElement?.className).toBe("ui-quantity");
  });

  it("says how many faces a field holds and which, and what to do about none behind the ? mark", () => {
    const { rerender } = render(<ui.FacesField faces={[]} selection={new Set()} onChange={() => {}} />);
    const faces = () => screen.getByRole("group", { name: "Faces" });
    expect(within(faces()).getByText("None yet")).toBeTruthy();
    expect(screen.getByText("None yet. Click faces in the viewer, then use them here.").className).toBe("ui-vh");
    rerender(<ui.FacesField faces={[7, 3]} selection={new Set()} onChange={() => {}} />);
    expect(within(faces()).getByText("2 faces")).toBeTruthy();
    // Which faces they are is behind the ? mark, where the row's count is all it shows.
    expect(screen.getByText("Faces 3, 7.").className).toBe("ui-vh");
    rerender(<ui.FacesField faces={[7]} selection={new Set()} onChange={() => {}} />);
    expect(within(faces()).getByText("1 face")).toBeTruthy();
    // Scoped by a saved selection: no buttons, and the words about it behind the mark.
    rerender(
      <ui.FacesField
        faces={[3, 7]}
        selection={new Set()}
        onChange={() => {}}
        scoping={ui.scopingOf(SELECTIONS, "faces", { selection: "sel-1" }, () => {})}
      />,
    );
    expect(within(faces()).queryByRole("button", { name: /selected/ })).toBeNull();
    expect(
      screen.getByText('The faces of saved selection "Flange": change what it holds under Saved selections, or pick in the viewer instead.'),
    ).toBeTruthy();
    expect((screen.getByLabelText("Faces from") as HTMLSelectElement).value).toBe("sel-1");
  });

  it("shows bodies as ticks under their count, off while a saved selection scopes them", () => {
    const { rerender } = render(<ui.BodiesField bodies={BODIES} tags={[1, 3]} onChange={() => {}} />);
    const bodies = () => screen.getByRole("group", { name: "Bodies" });
    expect(within(bodies()).getByText("2 of 3")).toBeTruthy();
    expect(within(bodies()).getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([true, false, true]);
    rerender(
      <ui.BodiesField bodies={BODIES} tags={[1, 2]} onChange={() => {}} scoping={ui.scopingOf(SELECTIONS, "bodies", { selection: "sel-3" }, () => {})} />,
    );
    expect(within(bodies()).getAllByRole("checkbox").every((box) => (box as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getByText('The bodies of saved selection "Shell".')).toBeTruthy();
  });

  it("shows Global as a value that is only read while the setup has no coordinate system", () => {
    render(<ui.AxesField spec={NO_SYSTEMS} value={null} onChange={() => {}} />);
    expect(within(screen.getByRole("group", { name: "Axes" })).getByText("Global")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Components are along the global axes. Add a coordinate system to give other directions.").className).toBe("ui-vh");
  });

  it("reports a list's choice and a tick's press, and marks a list only when it is given a state", () => {
    const chosen = vi.fn();
    const ticked = vi.fn();
    render(
      <>
        <ui.SelectField
          label="Solver"
          value="pastix"
          onChange={chosen}
          state="warn"
          reason="The iterative solver gives no modes."
          options={[
            { value: "pastix", label: "PaStiX" },
            { value: "old", label: "Old", disabled: true },
          ]}
          groups={[{ label: "Iterative", options: [{ value: "cg", label: "Conjugate gradient" }] }]}
        />
        <ui.TickField label="Suppressed" checked={false} onChange={ticked} />
      </>,
    );
    const list = screen.getByLabelText("Solver") as HTMLSelectElement;
    expect([...list.options].map((o) => [o.value, o.disabled])).toEqual([["pastix", false], ["old", true], ["cg", false]]);
    expect(list.querySelector("optgroup")?.label).toBe("Iterative");
    fireEvent.change(list, { target: { value: "cg" } });
    expect(chosen).toHaveBeenCalledWith("cg");
    // A Warning is no problem that stops a save.
    expect(list.getAttribute("aria-invalid")).toBeNull();
    expect(description(list)).toBe("The iterative solver gives no modes.");
    fireEvent.click(screen.getByLabelText("Suppressed"));
    expect(ticked).toHaveBeenCalledWith(true);
  });
});

/* ---- The list under a search and the files dropped on the page (M22.24) ---- */

describe("the list under a search", () => {
  const GROUPS: ui.SearchGroup[] = [
    { label: "Your materials", options: [{ value: "own", label: "Bracket steel" }] },
    {
      label: "Library",
      options: [
        { value: "6061", label: "Aluminium alloy 6061", words: "MIL-HDBK-5G sheet aluminum" },
        { value: "7075", label: "Aluminium alloy 7075", words: "MIL-HDBK-5G plate aluminum" },
        { value: "a286", label: "Iron-nickel alloy A-286" },
      ],
    },
  ];
  function Listed({ onChange, start = "own" }: { onChange: (value: string) => void; start?: string }) {
    const [value, setValue] = useState(start);
    return (
      <ui.SearchList
        label="Materials"
        searchLabel="Search materials"
        value={value}
        groups={GROUPS}
        nothing="No material has all of these words."
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  const search = () => screen.getByRole("combobox", { name: "Search materials" }) as HTMLInputElement;
  const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
  const taken = () => screen.getByRole("option", { selected: true });

  it("shows every choice under its heading, and marks the one taken for the screen reader too", () => {
    render(<Listed onChange={() => {}} />);
    const list = screen.getByRole("listbox", { name: "Materials" });
    expect(within(within(list).getByRole("group", { name: "Library" })).getAllByRole("option")).toHaveLength(3);
    expect(options()).toHaveLength(4);
    expect(taken().textContent).toBe("Bracket steel");
    expect(search().getAttribute("aria-activedescendant")).toBe(taken().id);
    expect(search().getAttribute("aria-controls")).toBe(list.id);
  });

  it("finds a choice by every word typed, in its name or its further words, and takes the first one found", () => {
    const changed = vi.fn();
    render(<Listed onChange={changed} />);
    fireEvent.change(search(), { target: { value: "Aluminum plate" } });
    expect(options()).toEqual(["Aluminium alloy 7075"]);
    expect(screen.queryByRole("group", { name: "Your materials" })).toBeNull();
    expect(changed.mock.calls).toEqual([["7075"]]);
    // The choice taken stays while the search still finds it.
    fireEvent.change(search(), { target: { value: "alloy" } });
    expect(options()).toHaveLength(3);
    expect(taken().textContent).toBe("Aluminium alloy 7075");
    // Nothing found says so and takes nothing.
    fireEvent.change(search(), { target: { value: "unobtainium" } });
    expect(options()).toEqual([]);
    expect(screen.getByRole("status").textContent).toBe("No material has all of these words.");
    expect(changed.mock.calls).toEqual([["7075"]]);
  });

  it("moves with the arrow keys, Page Up, Page Down, Home and End from the search, and by a click", () => {
    const changed = vi.fn();
    render(<Listed onChange={changed} />);
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "End" });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "ArrowUp" });
    fireEvent.keyDown(search(), { key: "Home" });
    fireEvent.keyDown(search(), { key: "PageDown" });
    fireEvent.keyDown(search(), { key: "PageUp" });
    expect(changed.mock.calls.flat()).toEqual(["6061", "a286", "7075", "own", "a286", "own"]);
    fireEvent.click(screen.getByRole("option", { name: "Aluminium alloy 6061" }));
    expect(taken().textContent).toBe("Aluminium alloy 6061");
    // Home and End move in the text while there is one.
    fireEvent.change(search(), { target: { value: "alloy" } });
    expect(fireEvent.keyDown(search(), { key: "Home" })).toBe(true);
    expect(taken().textContent).toBe("Aluminium alloy 6061");
  });
});

describe("files dropped on the page", () => {
  const file = new File(["ISO-10303-21;"], "bracket.step");

  it("says what dropping them does while they are over the page, and hands them on", () => {
    const got = vi.fn();
    render(<ui.FileDrop title="Drop the STEP file to import it" detail="One .step or .stp file" onFiles={got} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(drag([file], true)).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Drop the STEP file to import itOne .step or .stp file");
    // Leaving the window takes the note away; from one element to the next it stays.
    dragOut(document.body);
    expect(screen.queryByRole("status")).not.toBeNull();
    dragOut(null);
    expect(screen.queryByRole("status")).toBeNull();
    expect(drag([file])).toBe(true);
    expect(got.mock.calls).toEqual([[[file]]]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("leaves a dragged text, and files while something else has the page, alone", () => {
    const got = vi.fn();
    render(<ui.FileDrop title="Drop" takes={() => false} onFiles={got} />);
    expect(drag([], false, ["text/plain"])).toBe(false);
    expect(drag([file])).toBe(false);
    expect(got).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("never lets a file dropped where nothing takes it replace the page", () => {
    const stop = keepPageOnDrop(window);
    expect(drag([file])).toBe(true);
    expect(drag([], false, ["text/plain"])).toBe(false);
    stop();
    expect(drag([file])).toBe(false);
  });
});

/* ---- The panel contract through the new fields ---- */

type Draft = { name: string; modes: number | null; size: Quantity | null; formula: string; solver: string; suppressed: boolean };

const STORED: Draft = { name: "Base", modes: 10, size: { value: 5, unit: "mm" }, formula: "20", solver: "pastix", suppressed: false };

/**
 * A settings panel of the new fields over a draft, as `useSimulation` holds one (ADR-204): what is
 * changed is a draft until the panel saves it, and a discard draws the panel again from what is
 * stored. `saved` is every setup the panel stored.
 */
function Panel({ saved }: { saved: Draft[] }) {
  const [stored, setStored] = useState(STORED);
  const [draft, setDraft] = useState(STORED);
  const [discards, setDiscards] = useState(0);
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  return (
    <UnitSystemProvider value="metric-mm">
      <SettingsPanel
        unsaved={JSON.stringify(draft) !== JSON.stringify(stored)}
        onSave={() => {
          saved.push(draft);
          setStored(draft);
        }}
        onDiscard={() => {
          setDraft(stored);
          setDiscards((n) => n + 1);
        }}
      >
        <ui.FloatingCard key={discards} title="Item">
          <ui.Group title="Definition">
            <ui.TextField label="Name" value={draft.name} onChange={(name) => set({ name })} />
            <ui.NumberField label="Modes" whole hint="How many modes are found." help="modal" value={draft.modes} onChange={(modes) => set({ modes })} />
            <ui.QuantityField label="Size" kind="length" positive hint="The size." help="meshSize" value={draft.size} onChange={(size) => set({ size })} />
            <ui.FormulaField label="Temperature" value={draft.formula} onChange={(formula) => set({ formula })} />
            <ui.SelectField
              label="Solver"
              value={draft.solver}
              onChange={(solver) => set({ solver })}
              options={[
                { value: "pastix", label: "PaStiX" },
                { value: "spooles", label: "SPOOLES" },
              ]}
            />
            <ui.TickField label="Suppressed" checked={draft.suppressed} onChange={(suppressed) => set({ suppressed })} />
          </ui.Group>
        </ui.FloatingCard>
      </SettingsPanel>
    </UnitSystemProvider>
  );
}

type Kind = { label: string; before: string; after: string; invalid: string | null; stored: (d: Draft) => unknown; expected: unknown };

const KINDS: readonly Kind[] = [
  { label: "Name", before: "Base", after: "Clamp", invalid: "", stored: (d) => d.name, expected: "Clamp" },
  { label: "Modes", before: "10", after: "12", invalid: "2.5", stored: (d) => d.modes, expected: 12 },
  { label: "Size", before: "5", after: "4", invalid: "-1", stored: (d) => d.size, expected: { value: 4, unit: "mm" } },
  { label: "Temperature", before: "20", after: "20 + x", invalid: null, stored: (d) => d.formula, expected: "20 + x" },
  { label: "Solver", before: "pastix", after: "spooles", invalid: null, stored: (d) => d.solver, expected: "spooles" },
];

describe.each(KINDS)("the panel contract through the new $label field (ADR-204)", (k) => {
  const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
  const field = () => settings().getByLabelText(k.label, { exact: true }) as HTMLInputElement | HTMLSelectElement;

  it("puts the stored value back on Esc, and stores nothing", () => {
    const saved: Draft[] = [];
    render(<Panel saved={saved} />);
    fireEvent.change(field(), { target: { value: k.after } });
    expect(field().value).toBe(k.after);
    expect(settings().getByText(UNSAVED_TEXT)).toBeTruthy();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field().value).toBe(k.before);
    expect(settings().queryByText(UNSAVED_TEXT)).toBeNull();
    expect(saved).toEqual([]);
  });

  it("stores the value on Enter, once", () => {
    const saved: Draft[] = [];
    render(<Panel saved={saved} />);
    fireEvent.change(field(), { target: { value: k.after } });
    expect(saved).toEqual([]);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(saved).toHaveLength(1);
    expect(k.stored(saved[0] as Draft)).toEqual(k.expected);
    expect(settings().queryByText(UNSAVED_TEXT)).toBeNull();
    expect(field().value).toBe(k.after);
  });

  it.skipIf(k.invalid === null)("never stores an invalid value on Enter, and says which field to put right", () => {
    const saved: Draft[] = [];
    render(<Panel saved={saved} />);
    fireEvent.change(field(), { target: { value: k.invalid ?? "" } });
    expect(field().getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(settings().getByRole("alert").textContent).toBe(FIX_FIRST_TEXT);
    expect(document.activeElement).toBe(field());
    expect(saved).toEqual([]);
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field().value).toBe(k.before);
    expect(saved).toEqual([]);
  });
});

describe("the panel contract and the parts round the new fields (ADR-204)", () => {
  const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));

  it("stores a value typed with its unit converted, and shows it so", () => {
    const saved: Draft[] = [];
    render(<Panel saved={saved} />);
    const size = () => settings().getByLabelText("Size") as HTMLInputElement;
    fireEvent.change(size(), { target: { value: "0.2 in" } });
    fireEvent.keyDown(size(), { key: "Enter" });
    expect(saved.map((d) => d.size)).toEqual([{ value: 5.08, unit: "mm" }]);
    expect(size().value).toBe("5.08");
  });

  it("saves on Enter in a physical value's unit list and on a tick, as in any list or field", () => {
    const saved: Draft[] = [];
    render(<Panel saved={saved} />);
    fireEvent.change(settings().getByLabelText("Size unit"), { target: { value: "m" } });
    fireEvent.keyDown(settings().getByLabelText("Size unit"), { key: "Enter" });
    fireEvent.click(settings().getByLabelText("Suppressed"));
    fireEvent.keyDown(settings().getByLabelText("Suppressed"), { key: "Enter" });
    expect(saved.map((d) => [d.size, d.suppressed])).toEqual([
      [{ value: 5, unit: "m" }, false],
      [{ value: 5, unit: "m" }, true],
    ]);
  });

  it("leaves Enter to the ? mark and the group's heading, and Esc in an open ? mark to the mark", () => {
    const saved: Draft[] = [];
    render(<Panel saved={saved} />);
    fireEvent.change(settings().getByLabelText("Modes"), { target: { value: "12" } });
    const mark = settings().getByRole("button", { name: "Help on Modes" });
    fireEvent.keyDown(mark, { key: "Enter" });
    fireEvent.keyDown(settings().getByRole("button", { name: "Definition" }), { key: "Enter" });
    expect(saved).toEqual([]);
    fireEvent.click(mark);
    const card = screen.getByRole("dialog", { name: "Help on Modes" });
    fireEvent.keyDown(within(card).getByRole("link"), { key: "Enter" });
    fireEvent.keyDown(within(card).getByRole("link"), { key: "Escape" });
    // The mark closed; the draft is still there, unsaved.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saved).toEqual([]);
    expect((settings().getByLabelText("Modes") as HTMLInputElement).value).toBe("12");
    expect(settings().getByText(UNSAVED_TEXT)).toBeTruthy();
    // Esc on the mark once it is closed is the panel's again.
    fireEvent.keyDown(mark, { key: "Escape" });
    expect((settings().getByLabelText("Modes") as HTMLInputElement).value).toBe("10");
  });

  it("leaves Enter and Esc in a dialog opened from the panel to the dialog", () => {
    const saved: Draft[] = [];
    function WithDialog() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <Panel saved={saved} />
          {open && (
            <ui.Dialog title="Run with 1 warning" onClose={() => setOpen(false)}>
              <input aria-label="Reason" />
            </ui.Dialog>
          )}
        </>
      );
    }
    render(<WithDialog />);
    fireEvent.change(settings().getByLabelText("Modes"), { target: { value: "12" } });
    fireEvent.keyDown(screen.getByLabelText("Reason"), { key: "Enter" });
    expect(saved).toEqual([]);
    fireEvent.keyDown(screen.getByLabelText("Reason"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((settings().getByLabelText("Modes") as HTMLInputElement).value).toBe("12");
  });
});

/* ---- Every control, once ---- */

describe("the menu of a right click (M22.18)", () => {
  function Row({ onSelect, onClose = () => {} }: { onSelect: (label: string) => void; onClose?: () => void }) {
    const row = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const close = useCallback(() => {
      setOpen(false);
      onClose();
    }, [onClose]);
    return (
      <>
        <button ref={row} type="button" onClick={() => setOpen(true)}>
          Mesh 1
        </button>
        {open && (
          <ui.ContextMenu
            at={{ x: 40, y: 60 }}
            label="Mesh 1"
            from={row}
            onClose={close}
            items={[
              { label: "Rename", onSelect: () => onSelect("Rename") },
              { label: "Generate", reason: "Still being made.", onSelect: () => onSelect("Generate") },
              { label: "Delete", danger: true, reason: null, onSelect: () => onSelect("Delete") },
            ]}
          />
        )}
      </>
    );
  }
  const opened = () => {
    const row = screen.getByRole("button", { name: "Mesh 1" });
    row.focus();
    fireEvent.click(row);
    return { row, menu: screen.getByRole("menu", { name: "Mesh 1" }) };
  };
  const items = () => screen.getAllByRole("menuitem");

  it("opens right of the point and under it, on the other side where there is no room, and inside the window", () => {
    const window = { width: 1280, height: 720 };
    const size = { width: 200, height: 100 };
    expect(ui.contextMenuPlace({ x: 40, y: 60 }, size, window)).toEqual({ left: 40, top: 60 });
    expect(ui.contextMenuPlace({ x: 1200, y: 700 }, size, window)).toEqual({ left: 1000, top: 600 });
    // A window hardly larger than the menu: its edge is kept, never a place off the screen.
    expect(ui.contextMenuPlace({ x: 150, y: 90 }, size, { width: 210, height: 110 })).toEqual({ left: 8, top: 8 });
  });

  it("takes the keys to its first item, and the arrows, Home and End go round its items", () => {
    render(<Row onSelect={() => {}} />);
    const { menu } = opened();
    expect(document.activeElement).toBe(items()[0]);
    for (const [key, at] of [["ArrowDown", 1], ["ArrowDown", 2], ["ArrowDown", 0], ["ArrowUp", 2], ["Home", 0], ["End", 2]] as const) {
      expect(fireEvent.keyDown(document.activeElement ?? menu, { key }), key).toBe(false);
      expect(document.activeElement, key).toBe(items()[at]);
    }
  });

  it("starts an item once and closes, with the keys back on what was clicked", () => {
    const chosen: string[] = [];
    render(<Row onSelect={(label) => chosen.push(label)} />);
    const { row } = opened();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(chosen).toEqual(["Delete"]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it("keeps an item that cannot be used, with its reason, and starts nothing from it", () => {
    const chosen: string[] = [];
    render(<Row onSelect={(label) => chosen.push(label)} />);
    opened();
    const generate = screen.getByRole("menuitem", { name: "Generate" });
    expect(generate.getAttribute("aria-disabled")).toBe("true");
    expect(generate.getAttribute("aria-description")).toBe("Still being made.");
    expect(generate.textContent).toContain("Still being made.");
    fireEvent.click(generate);
    expect(chosen).toEqual([]);
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("closes on Esc and Tab, a press elsewhere, a scroll and a window made another size, and lets no key through", () => {
    const under = vi.fn();
    let closed = 0;
    const onClose = () => {
      closed += 1;
    };
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands for the workbench, which listens for its keys.
      <div onKeyDown={under}>
        <Row onSelect={() => {}} onClose={onClose} />
      </div>,
    );
    const ways: [string, (menu: HTMLElement) => void][] = [
      ["Esc", (menu) => fireEvent.keyDown(menu, { key: "Escape" })],
      ["Tab", (menu) => fireEvent.keyDown(menu, { key: "Tab" })],
      ["a press elsewhere", () => fireEvent.pointerDown(document.body)],
      ["a scroll", () => fireEvent.scroll(document.body)],
      ["another size", () => fireEvent(window, new Event("resize"))],
    ];
    ways.forEach(([way, by], index) => {
      const { menu, row } = opened();
      fireEvent.pointerDown(items()[0] ?? menu);
      expect(screen.queryByRole("menu"), `${way}: a press inside`).not.toBeNull();
      by(menu);
      expect(screen.queryByRole("menu"), way).toBeNull();
      expect(closed, way).toBe(index + 1);
      if (index < 2) expect(document.activeElement, way).toBe(row);
    });
    expect(under).not.toHaveBeenCalled();
  });
});

describe("the gallery", () => {
  it("draws every control of src/ui, each field with one name of its own", () => {
    render(
      <UnitSystemProvider value="metric-mm">
        <Gallery dialog dropping />
      </UnitSystemProvider>,
    );
    for (const name of ["ui-card", "ui-group", "ui-row", "ui-help", "ui-input", "ui-select", "ui-quantity", "ui-tick", "ui-table", "ui-code", "ui-pane-foot", "ui-dialog"]) {
      expect(document.querySelector(`.${name}`), name).not.toBeNull();
    }
    for (const kind of ["main", "plain", "quiet"]) expect(document.querySelector(`.ui-button-${kind}`), kind).not.toBeNull();
    expect(screen.getByRole("dialog", { name: "Run with 2 warnings" })).toBeTruthy();
    // Every field and list is named, by its row's label or its own.
    for (const el of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) {
      const named = el.labels !== null && el.labels.length > 0 ? el.labels.length : el.getAttribute("aria-label") !== null ? 1 : 0;
      expect(named, el.outerHTML).toBe(1);
    }
    // The menu of a right click opens where the click was.
    fireEvent.contextMenu(screen.getByRole("button", { name: "Right click here" }), { clientX: 30, clientY: 40 });
    expect(document.querySelectorAll(".ui-context-menu .ui-context-item")).toHaveLength(3);
    // Every description a field names is on the page.
    for (const el of document.querySelectorAll("[aria-describedby]")) expect(description(el), el.outerHTML).not.toContain("(no element");
  });
});

