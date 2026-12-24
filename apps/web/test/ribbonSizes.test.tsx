// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon sizes itself to the window (SPEC 13.1; M25.3, ADR-348 item 4). Every tab of every
// workspace is measured in both modes, in every state of ribbonStates.tsx and with each
// capability's command on, at 1280, 1440, 1920 and 2560 px: no tab is wider than the window, and
// every command the tab offers is reachable, in the tab or in a folded group's pop-over.
//
// A unit test has no layout, so the widths measured here are the ones the ribbon gives its
// buttons, rows and columns (their `style.width`), which come from `commands/sizing.ts`; the
// browser draws each at exactly that width. That the browser's own measure agrees is checked in
// a real browser when the ribbon is changed (the pull request of M25.3 gives the figures).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Capabilities } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { cloneElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

let offered: Capabilities | null = null;
vi.mock("../src/api/capabilities", async (original) => ({
  ...(await original<typeof import("../src/api/capabilities")>()),
  capabilitiesNow: () => offered,
}));

import { ModeContext } from "../src/commands/modes";
import { CAPABILITY_COMMANDS, COMMANDS } from "../src/commands/registry";
import {
  columnsOf,
  fitTab,
  type GroupSize,
  groupWidth,
  largeWidth,
  METRICS,
  panelWidth,
  ROWS,
  type SizedGroup,
  tabWidth,
  textWidth,
  twoLines,
} from "../src/commands/sizing";
import type { Workspace } from "../src/commands/types";
import { tabsOf, WORKSPACES } from "../src/commands/workspaces";
import { Ribbon } from "../src/layout/Ribbon";
import { type Shown, Shell, STATES, STATIC_RUN } from "./ribbonStates";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  offered = null;
});

/** The window widths the ribbon is held to: the smallest it is designed for, a laptop, a monitor and a wide one. */
const WINDOWS = [1280, 1440, 1920, 2560] as const;

const px = (element: Element) => Number.parseFloat((element as HTMLElement).style.width);

/** The width of the tab shown, from the widths its groups were given, and the size of each group. */
function measured(ribbon: HTMLElement): { width: number; sizes: Record<string, GroupSize> } {
  const sizes: Record<string, GroupSize> = {};
  let width = 2 * METRICS.panelPad;
  for (const group of ribbon.querySelectorAll<HTMLElement>(".ribbon-panel fieldset.ribbon-group")) {
    const name = group.dataset.group ?? "";
    sizes[name] = group.dataset.size as GroupSize;
    const columns = Array.from(group.querySelector(".ribbon-group-body")?.children ?? []);
    // Every column of a group has a width of its own: nothing in it is left to grow.
    for (const column of columns) expect(px(column), `${name}: ${column.outerHTML.slice(0, 80)}`).toBeGreaterThan(0);
    for (const column of columns) expect(column.querySelectorAll(":scope > *").length <= ROWS || column.matches("button"), name).toBe(true);
    const body = columns.reduce((sum, column) => sum + px(column), 0) + METRICS.columnGap * Math.max(0, columns.length - 1);
    width += Math.max(body, textWidth(name, METRICS.groupText)) + 2 * METRICS.groupPad + METRICS.groupLine;
  }
  return { width, sizes };
}

/** The ids of the entries the tab shown draws, in the tab and in each folded group once it is opened. */
function reachable(ribbon: HTMLElement): Set<string> {
  const ids = new Set<string>();
  const add = (root: ParentNode) => {
    for (const element of root.querySelectorAll<HTMLElement>("[data-entry]")) ids.add(element.dataset.entry ?? "");
  };
  add(ribbon);
  for (const more of ribbon.querySelectorAll<HTMLElement>(".ribbon-more")) {
    fireEvent.click(more);
    const open = document.querySelector(".ribbon-flyout");
    expect(open, `${more.textContent} opens its group`).not.toBeNull();
    if (open !== null) add(open);
    fireEvent.click(more);
    expect(document.querySelector(".ribbon-flyout")).toBeNull();
  }
  return ids;
}

/** A state's ribbon in a window of a width. */
const sized = (element: ReactElement, width: number | undefined) => {
  const props = element.props as { shown: Shown };
  return cloneElement(element, { shown: { ...props.shown, width } } as Partial<typeof props>);
};

describe("every tab at 1280, 1440, 1920 and 2560 px", () => {
  for (const mode of ["advanced", "simple"] as const) {
    // One test for each window, so that none of them comes near the time a test may take.
    for (const [publish, only] of [false, true].flatMap((on) => WINDOWS.map((window) => [on, window] as const))) {
      it(`fits a window of ${only} px and keeps every command reachable, in ${mode} mode${publish ? " with Publish on" : ""}`, () => {
        // A file that is fetched never arrives, so the state while it is prepared stays.
        vi.stubGlobal("fetch", () => new Promise(() => {}));
        offered = publish ? ({ publish: true } as Capabilities) : null;
        let tabs = 0;
        let folded = 0;
        for (const state of STATES) {
          for (const workspace of WORKSPACES.filter(({ id }) => state.workspaces?.includes(id) ?? true)) {
            // What the tab offers, whatever the window: what it draws with all the room there is.
            const wide = render(<ModeContext.Provider value={mode}>{sized(state.element(workspace.id), undefined)}</ModeContext.Provider>);
            const wideRibbon = within(wide.container).getByRole("toolbar", { name: "Ribbon" });
            const offeredIn = new Map<string, Set<string>>();
            for (const tab of tabsOf(workspace.id)) {
              fireEvent.click(within(wideRibbon).getByRole("tab", { name: tab.name }));
              state.act?.(wideRibbon);
              offeredIn.set(tab.name, reachable(wideRibbon));
              expect(Object.values(measured(wideRibbon).sizes).every((size) => size === "large")).toBe(true);
            }
            wide.unmount();
            for (const window of [only]) {
              const view = render(<ModeContext.Provider value={mode}>{sized(state.element(workspace.id), window)}</ModeContext.Provider>);
              const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
              for (const tab of tabsOf(workspace.id)) {
                fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
                state.act?.(ribbon);
                const where = `${state.name}, ${workspace.name} / ${tab.name} at ${window} px`;
                const { width, sizes } = measured(ribbon);
                expect(width, `${where} (${JSON.stringify(sizes)})`).toBeLessThanOrEqual(panelWidth(window));
                expect([...reachable(ribbon)].sort(), where).toEqual([...(offeredIn.get(tab.name) ?? [])].sort());
                tabs += 1;
                folded += Object.values(sizes).filter((size) => size === "folded").length;
              }
              view.unmount();
            }
          }
        }
        expect(tabs).toBeGreaterThan(50);
        // The test would hold nothing if no group ever folded in the narrowest window.
        if (mode === "advanced" && only === 1280) expect(folded).toBeGreaterThan(0);
      });
    }
  }

  it("draws Publish in its place where the site turns it on, in the tab or in its folded group", () => {
    offered = { publish: true } as Capabilities;
    for (const window of [1280, 2560]) {
      const view = render(<Shell workspace="results" shown={{ selected: "run", width: window }} result={STATIC_RUN} />);
      const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
      expect(reachable(ribbon).has(CAPABILITY_COMMANDS[0]?.entry.id ?? ""), `${window} px`).toBe(true);
      view.unmount();
    }
  });
});

describe("the three sizes of a group", () => {
  const button = (id: string, label: string) => ({ id, kind: "button", label }) as const;
  const group: SizedGroup = {
    name: "Size",
    items: [button("a", "Body size"), button("b", "Face size"), button("c", "Edge size"), button("d", "Vertex size"), button("e", "Edge divisions")],
    leads: new Set(["a"]),
  };

  it("draws every command large in one row, then its lead commands large with the others three to a column, then one button", () => {
    expect(columnsOf(group.items, group.leads, "large").map((column) => [column.large, column.items])).toEqual([
      [true, [0]],
      [true, [1]],
      [true, [2]],
      [true, [3]],
      [true, [4]],
    ]);
    expect(columnsOf(group.items, group.leads, "medium").map((column) => [column.large, column.items])).toEqual([
      [true, [0]],
      [false, [1, 2, 3]],
      [false, [4]],
    ]);
    expect(groupWidth(group, "large")).toBeGreaterThan(groupWidth(group, "medium"));
    expect(groupWidth(group, "medium")).toBeGreaterThan(groupWidth(group, "folded"));
  });

  it("breaks a large label between words where the longer line is shortest, and gives it room for that line", () => {
    expect(twoLines("Generate")).toEqual(["Generate"]);
    expect(twoLines("Remote force and moment")).toEqual(["Remote force", "and moment"]);
    expect(largeWidth("Remote force and moment")).toBe(textWidth("Remote force") + METRICS.largePad);
    expect(largeWidth("Run")).toBe(METRICS.largeMin);
  });

  it("takes no step that would not make its group narrower", () => {
    const pair: SizedGroup = { name: "Plots", items: [button("p", "Path plot"), button("x", "XY plot")], leads: new Set(["p"]) };
    const one: SizedGroup = { name: "Import", items: [button("i", "Import STEP")], leads: new Set(["i"]) };
    expect(groupWidth(pair, "medium")).toBeGreaterThanOrEqual(groupWidth(pair, "large"));
    expect(groupWidth(one, "folded")).toBeGreaterThanOrEqual(groupWidth(one, "large"));
    // With no room at all the pair folds, and the single button stays as it is.
    expect(fitTab([one, pair, group], [], 0).sizes).toEqual({ Import: "large", Plots: "folded", Size: "folded" });
    expect(fitTab([one, pair, group], [], tabWidth([one, pair, group], {}) - 1).sizes).toEqual({ Import: "large", Plots: "large", Size: "medium" });
    // A narrower window never gives a tab more width.
    let last = Number.POSITIVE_INFINITY;
    for (let width = 1200; width >= 0; width -= 7) {
      const now = fitTab([one, pair, group], [], width).width;
      expect(now).toBeLessThanOrEqual(last);
      last = now;
    }
  });

  it("steps the groups down in the tab's order, all of them before any folds, and no further than the window asks", () => {
    const groups: SizedGroup[] = ["One", "Two", "Three"].map((name) => ({ ...group, name }));
    const all = tabWidth(groups, {});
    expect(fitTab(groups, [], all).sizes).toEqual({ One: "large", Two: "large", Three: "large" });
    // A tab that names no order gives room from the right.
    expect(fitTab(groups, [], all - 1).sizes).toEqual({ One: "large", Two: "large", Three: "medium" });
    expect(fitTab(groups, ["Two"], all - 1).sizes).toEqual({ One: "large", Two: "medium", Three: "large" });
    const medium = tabWidth(groups, { One: "medium", Two: "medium", Three: "medium" });
    expect(fitTab(groups, ["Two"], medium).sizes).toEqual({ One: "medium", Two: "medium", Three: "medium" });
    expect(fitTab(groups, ["Two"], medium - 1).sizes).toEqual({ One: "medium", Two: "folded", Three: "medium" });
    expect(fitTab(groups, ["Two"], 0).sizes).toEqual({ One: "folded", Two: "folded", Three: "folded" });
    for (const width of [all, all - 1, medium, medium - 1]) expect(fitTab(groups, ["Two"], width).width).toBeLessThanOrEqual(width);
  });

  it("names, for every tab, only groups and commands the tab has, and the order of every group that can give room", () => {
    for (const workspace of WORKSPACES) {
      for (const tab of tabsOf(workspace.id)) {
        for (const name of [...(tab.order ?? []), ...Object.keys(tab.leads ?? {})]) expect(tab.groups, `${tab.name}: ${name}`).toContain(name);
        expect(new Set(tab.order ?? []).size, tab.name).toBe((tab.order ?? []).length);
        for (const [name, leads] of Object.entries(tab.leads ?? {})) {
          for (const lead of leads) {
            const entry = COMMANDS.find(({ id }) => id === lead.split(":")[0]);
            expect([entry?.tab, entry?.group, entry?.kind === "greyed"], `${tab.name} / ${name}: ${lead}`).toEqual([tab.name, name, false]);
          }
        }
      }
    }
  });
});

describe("the ribbon at 1280 px", () => {
  const results = (shown: Shown = {}) => {
    const view = render(<Shell workspace="results" shown={{ selected: "run", width: 1280, ...shown }} result={STATIC_RUN} />);
    return within(view.container).getByRole("toolbar", { name: "Ribbon" });
  };

  it("keeps the lists and the queries of the Results tab open and folds its last groups, as its order says", () => {
    const { sizes } = measured(results());
    // Two plots are as narrow large as in rows, so that group never steps down; it folds last but the lists and queries.
    expect(sizes).toEqual({ Display: "medium", Query: "medium", Plots: "large", View: "folded", Export: "folded" });
    // At 1440 the view's tools fold too: Cut plane and Iso-surface stay large when the group is open, as drawn at 1920.
    expect(measured(results({ width: 1440 })).sizes).toEqual({ Display: "medium", Query: "medium", Plots: "large", View: "folded", Export: "folded" });
    expect(measured(results({ width: 1920 })).sizes).toEqual({ Display: "large", Query: "large", Plots: "large", View: "medium", Export: "medium" });
    expect(measured(results({ width: 2560 })).sizes).toEqual({ Display: "large", Query: "large", Plots: "large", View: "large", Export: "large" });
  });

  it("opens a folded group from the keyboard, gives the keys to its first command and starts it", () => {
    const toggled = vi.fn();
    const view = render(<ResultsWith toggle={toggled} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    const more = within(ribbon).getByRole("button", { name: "View" });
    expect(more.getAttribute("aria-haspopup")).toBe("dialog");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(within(ribbon).queryByRole("button", { name: "Iso-surface" })).toBeNull();
    // It is an ordinary button in the tab's order of keys; Enter and Space press it as a click does.
    more.focus();
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const open = screen.getByRole("dialog", { name: "View commands" });
    const rows = within(open).getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual(["Cut plane", "Iso-surface", "Threshold", "Saved views", "Screenshot", "Record video", "Save GIF"]);
    // The keys are in the group, on its first command.
    expect(document.activeElement).toBe(rows[0]);
    // Esc closes it and gives the keys back to the group's button.
    fireEvent.keyDown(open, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "View commands" })).toBeNull();
    expect(document.activeElement).toBe(more);
    // A command started from the group closes it.
    fireEvent.click(more);
    fireEvent.click(within(screen.getByRole("dialog", { name: "View commands" })).getByRole("button", { name: "Iso-surface" }));
    expect(toggled.mock.calls).toEqual([["iso"]]);
    expect(screen.queryByRole("dialog", { name: "View commands" })).toBeNull();
  });

  it("opens the folded group of a command the search chose, marks the command there and gives a list the keys", () => {
    const at = (entry: string, focus: boolean) => ({ workspace: "results" as Workspace, tab: "Results", entry, focus, at: Math.random() });
    const view = render(<ResultsWith reveal={at("results.threshold", false)} />);
    const open = screen.getByRole("dialog", { name: "View commands" });
    const found = within(open).getByRole("button", { name: "Threshold" });
    expect(found.classList.contains("ribbon-found")).toBe(true);
    // A command that stands in the tab is marked where it stands, and a list is given the keys.
    view.rerender(<ResultsWith reveal={at("results.deformation", true)} />);
    const list = within(view.container).getByRole("combobox", { name: "Deformed shape" });
    expect(list.closest(".ribbon-row")?.classList.contains("ribbon-found")).toBe(true);
    expect(document.activeElement).toBe(list);
    expect(found.classList.contains("ribbon-found")).toBe(false);
  });

  it("is no taller than 112 px: the tabs, three rows and the groups' names", () => {
    const css = readFileSync(join(__dirname, "../src/layout/ribbon.css"), "utf8");
    const height = (selector: string) => {
      const rule = new RegExp(`\\n${selector.replace(".", "\\.")} \\{[^}]*?\\n  height: (\\d+)px;`).exec(css);
      if (rule === null) throw new Error(`ribbon.css gives ${selector} no height`);
      return Number(rule[1]);
    };
    const border = 2;
    expect(height(".ribbon-tabs") + height(".ribbon-panel") + border).toBeLessThanOrEqual(112);
    // The panel holds three rows and the group's name under them.
    expect(height(".ribbon-group-body")).toBe(ROWS * 22);
    expect(height(".ribbon-panel")).toBeGreaterThanOrEqual(height(".ribbon-group-body") + height(".ribbon-group-label"));
  });
});

/** The Results workspace's ribbon at 1280 px with a run shown, its panels' toggle and the search's choice given. */
function ResultsWith({ toggle, reveal }: { toggle?: (panel: string) => void; reveal?: Parameters<typeof Ribbon>[0]["reveal"] }) {
  const base = STATIC_RUN;
  return (
    <Ribbon
      {...BASE}
      workspace="results"
      place={{ workspace: "results", tab: "Results" }}
      reveal={reveal}
      width={1280}
      results={{
        run: base.run,
        choice: base.choice,
        onChange: () => {},
        panels: new Set(),
        toggle: (panel) => toggle?.(panel),
        tools: { current: null },
        exporting: null,
        recording: false,
        screenshot: () => {},
        record: () => {},
        gif: () => {},
        save: () => {},
      }}
    />
  );
}

const nothing = () => {};

const BASE = {
  selected: "run",
  open: true,
  analysis: "linear_static",
  multiBody: false,
  hasResults: true,
  geometryShown: true,
  onOpen: nothing,
  onAddMaterial: nothing,
  onAddSupport: nothing,
  onAddLoad: nothing,
  onAddLocal: nothing,
  onAddMeshControl: nothing,
  onSaveSelection: nothing,
  onCadSelections: nothing,
  generate: { run: nothing, disabled: null },
  solve: { run: nothing, disabled: null },
  cancel: null,
  onHome: nothing,
  onNewProject: nothing,
  onExamples: nothing,
  duplicate: { run: nothing, unavailable: null },
  onKeyboardMap: nothing,
  onFeedback: nothing,
  onModelInfo: nothing,
  onCheckModel: nothing,
  quality: { unavailable: null, coloured: false, report: nothing, worst: nothing, colour: nothing, section: nothing },
  meshExport: { unavailable: null, open: nothing },
  units: { value: "metric-mm", systems: [], onChange: nothing, disabled: false },
  tools: { current: null },
} satisfies Omit<Parameters<typeof Ribbon>[0], "workspace" | "place" | "results">;
