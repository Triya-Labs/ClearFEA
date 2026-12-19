// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon's record (M19.1, ADR-175): what the ribbon draws, workspace by workspace and tab
// by tab, in the states of ribbonStates.tsx. The test holds what is drawn now equal to the
// record, records/ribbon.txt: labels, tooltips, icons, groups, order and state. The record was
// first written from the two ribbon components as they were before the command registry, and
// written again by M19.2a, which moved the commands to the four workspaces of SPEC 13.2 under
// the names of 13.3, and by M25.3, which took out what starts nothing yet and the frames round a
// command's parts, and added the size of each group at four window widths (ADR-348 items 4 and
// 5). It is written again only with CLEARFEA_WRITE_RECORDS=1, by a task that changes the ribbon
// on purpose and says so in its pull request.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { cloneElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TOOLS_TAB, tabsOf, WORKSPACES } from "../src/commands/workspaces";
import { ITEMS, marked, outline, STATES, tabStrip } from "./ribbonStates";

const RECORD = join(__dirname, "records/ribbon.txt");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function drawn(): string {
  // A file that is fetched never arrives, so the state while it is prepared stays.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const lines: string[] = [
    "The ribbon as drawn, workspace by workspace and tab by tab (M19.2a). Each state lists, for every",
    "workspace, the tab strip and then every tab's groups in order with their commands and lists.",
    "Written by apps/web/test/ribbonRecord.test.tsx.",
  ];
  for (const state of STATES) {
    lines.push("", `## ${state.name}`);
    for (const workspace of WORKSPACES.filter(({ id }) => state.workspaces?.includes(id) ?? true)) {
      const view = render(state.element(workspace.id));
      const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
      lines.push(`workspace ${workspace.name}`, `  tabs: ${tabStrip(ribbon)}`);
      for (const tab of tabsOf(workspace.id)) {
        fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
        state.act?.(ribbon);
        lines.push(`  tab ${tab.name}`, ...outline(ribbon));
      }
      view.unmount();
    }
  }
  lines.push("", "## The workspace, the tab and the command marked for each tree item open");
  for (const item of ITEMS) {
    const { workspace, element } = marked(item);
    const view = render(element);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    const shown = tabStrip(ribbon);
    const current: string[] = [];
    for (const tab of tabsOf(workspace)) {
      fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
      for (const el of ribbon.querySelectorAll('[aria-current="true"]')) current.push(`${tab.name} / ${el.textContent}`);
    }
    lines.push(`  ${item}: ${WORKSPACES.find(({ id }) => id === workspace)?.name}: ${shown}; marked: ${current.join(", ") || "none"}`);
    view.unmount();
  }
  // The size of every group at the four window widths the ribbon is held to (M25.3, ADR-348
  // item 4): "large" (every command large), "medium" (its lead commands large, the others in
  // rows) or "folded" (one drop-down button), in the states that offer the most commands.
  lines.push("", "## The size of each group in a window of 1280, 1440, 1920 and 2560 px");
  for (const name of ["Thermal stress", "Results of a static run", "Results of a modal run"]) {
    const state = STATES.find((candidate) => candidate.name === name);
    if (state === undefined) throw new Error(`There is no state "${name}".`);
    lines.push(`state ${name}`);
    // A state of the setup is read in the workspaces of the setup, a state of a run in Results;
    // the Tools tab, the same in every workspace, once.
    for (const workspace of WORKSPACES.filter(({ id }) => state.workspaces?.includes(id) ?? id !== "results")) {
      for (const tab of tabsOf(workspace.id).filter((tab) => tab !== TOOLS_TAB || workspace.id === "prepare")) {
        lines.push(`  ${workspace.name} / ${tab.name}`);
        for (const width of [1280, 1440, 1920, 2560]) {
          const element = state.element(workspace.id);
          const props = element.props as { shown: object };
          const view = render(cloneElement(element, { shown: { ...props.shown, width } } as Partial<typeof props>));
          const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
          fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
          const sizes = Array.from(ribbon.querySelectorAll<HTMLElement>(".ribbon-panel fieldset.ribbon-group")).map(
            (group) => `${group.dataset.group} ${group.dataset.size}`,
          );
          lines.push(`    ${width}: ${sizes.join(", ")}`);
          view.unmount();
        }
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

it("draws the ribbon's labels, tooltips, groups and order as recorded", () => {
  const now = drawn();
  if (process.env.CLEARFEA_WRITE_RECORDS === "1") {
    mkdirSync(dirname(RECORD), { recursive: true });
    writeFileSync(RECORD, now);
  }
  expect(existsSync(RECORD), "records/ribbon.txt is missing").toBe(true);
  expect(now).toBe(readFileSync(RECORD, "utf8"));
});
