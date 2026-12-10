// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry (SPEC 13.3, M19.1): every command and list the two ribbon components draw
// is one entry of the registry, found exactly once, and the registry holds nothing they do not
// draw. The ribbon is rendered in the states of ribbonStates.tsx; each group names the entries
// it draws (`data-commands`), which are held against what stands in the group.

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RIBBON_LAYOUT } from "../src/commands/layout";
import { COMMANDS, command } from "../src/commands/registry";
import { STATES, TABS } from "./ribbonStates";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** One command or list as a group draws it. */
type Drawn = { state: string; tab: string; group: string; id: string; element: Element; text: string; tooltip: string };

/** Every command and list drawn, in every state and tab, with the entry its group names for it. */
function drawAll(): Drawn[] {
  // A file that is fetched never arrives, so the state while it is prepared stays.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const all: Drawn[] = [];
  for (const state of STATES) {
    const view = render(state.element);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    for (const tab of TABS.filter(({ id }) => state.tabs?.includes(id) ?? true)) {
      fireEvent.click(within(ribbon).getByRole("tab", { name: tab.label }));
      state.act?.(ribbon);
      const where = `${state.name}, ${tab.label}`;
      const groups = Array.from(ribbon.querySelectorAll(".ribbon-panel fieldset.ribbon-group"));
      let controls = 0;
      for (const group of groups) {
        const ids = (group.getAttribute("data-commands") ?? "").split(" ").filter((id) => id !== "");
        const children = Array.from(group.querySelector(".ribbon-group-body")?.children ?? []);
        expect(children.length, `${where}: a group draws one control for each entry it names`).toBe(ids.length);
        controls += children.length;
        children.forEach((element, k) => {
          const select = element.querySelector("select");
          all.push({
            state: state.name,
            tab: tab.label,
            group: group.querySelector(".ribbon-group-label")?.textContent ?? "",
            id: ids[k] ?? "",
            element,
            text: (element.querySelector("span")?.textContent ?? "").trim(),
            tooltip: (element as HTMLElement).title || (select?.title ?? ""),
          });
        });
      }
      // Nothing that can be pressed or chosen stands in the tab outside a group of the registry.
      expect(ribbon.querySelectorAll(".ribbon-panel button, .ribbon-panel select").length, where).toBe(controls);
    }
    view.unmount();
  }
  return all;
}

/** The tab and group SPEC 13.3 gives each workspace. */
const PLACES: Record<string, Record<string, readonly string[]>> = {
  prepare: {
    Geometry: ["Import", "Inspect", "Heal", "Prepare", "Selections", "Reference"],
    Mesh: ["Mesh", "Size", "Method", "Quality", "Export"],
  },
  model: {
    Materials: ["Materials"],
    Connections: ["Bonds", "Contact"],
    Supports: ["Structural"],
    Loads: ["Structural", "Body", "Thermal", "Cases"],
    Analysis: ["Type"],
  },
  solve: { Solve: ["Check", "Run", "Solver", "Files", "Runs"] },
  results: { Results: ["Display", "Query", "Plots", "View", "Export"], Report: ["Report"] },
};

describe("the command registry", () => {
  it("gives every entry an id of its own and each field of SPEC 13.3", () => {
    const ids = COMMANDS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of COMMANDS) {
      expect(entry.name, entry.id).not.toBe("");
      expect([1, 2, 3], entry.id).toContain(entry.level);
      expect(PLACES[entry.workspace]?.[entry.tab], `${entry.id} is in a tab of its workspace`).toBeDefined();
      expect(PLACES[entry.workspace]?.[entry.tab], `${entry.id} is in a group of its tab`).toContain(entry.group);
      expect(typeof entry.planned, entry.id).toBe("boolean");
      expect(entry.shortcut === null || entry.shortcut !== "", entry.id).toBe(true);
      // What it does: a command starts something, a list is its control.
      if (entry.kind === "action") {
        expect(typeof entry.run, entry.id).toBe("function");
        expect(entry.tooltip, entry.id).not.toBe("");
        expect(entry.icon, entry.id).toBeTruthy();
      } else {
        expect(typeof entry.control, entry.id).toBe("function");
      }
    }
  });

  it("is laid out in the present five tabs with every entry in one group, once", () => {
    const laidOut = RIBBON_LAYOUT.flatMap((tab) => tab.groups.flatMap((group) => group.commands));
    expect([...laidOut].sort()).toEqual(COMMANDS.map((entry) => entry.id).sort());
    expect(RIBBON_LAYOUT.map((tab) => tab.label)).toEqual(TABS.map((tab) => tab.label));
    for (const tab of RIBBON_LAYOUT) {
      for (const group of tab.groups) {
        // A group is drawn by one of the two components, so its entries need the same context.
        expect(new Set(group.commands.map((id) => command(id).needs)).size, `${tab.label} / ${group.label}`).toBe(1);
      }
    }
  });

  it("holds every command and list the two ribbons draw exactly once, and nothing they do not draw", () => {
    const all = drawAll();
    const known = new Map(COMMANDS.map((entry) => [entry.id, entry]));
    const names = new Map<string, Set<string>>();
    for (const drawn of all) {
      const where = `${drawn.state}, ${drawn.tab} / ${drawn.group}: ${drawn.text}`;
      const entry = known.get(drawn.id);
      expect(entry, `${where} is an entry of the registry`).toBeDefined();
      if (entry === undefined) continue;
      // A command is drawn as a button and a list as its labelled control.
      expect(drawn.element.tagName, where).toBe(entry.kind === "action" ? "BUTTON" : "LABEL");
      // It stands in the tab and group the layout table gives it.
      const tab = RIBBON_LAYOUT.find(({ label }) => label === drawn.tab);
      expect(tab?.groups.find(({ label }) => label === drawn.group)?.commands, where).toContain(drawn.id);
      names.set(drawn.id, (names.get(drawn.id) ?? new Set()).add(drawn.text));
    }
    // No entry is drawn twice in one tab of one state.
    const places = all.map((drawn) => `${drawn.state}|${drawn.tab}|${drawn.id}`);
    expect(new Set(places).size).toBe(places.length);
    // Every entry is drawn in some state, under its name.
    for (const entry of COMMANDS) {
      expect([...(names.get(entry.id) ?? [])], `${entry.id} is drawn, and under its name`).toContain(entry.name);
    }
  });

  it("names each export file in its entry as the run's own export list does", () => {
    const exports = drawAll().filter((drawn) => drawn.id.startsWith("results.export."));
    expect(new Set(exports.map((drawn) => drawn.id)).size).toBe(4);
    for (const drawn of exports) expect(drawn.tooltip, drawn.id).toBe(command(drawn.id).tooltip);
  });
});
