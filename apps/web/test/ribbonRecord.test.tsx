// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon's record (M19.1): what the two ribbon components drew before their commands moved
// into the command registry, tab by tab, in the states of ribbonStates.tsx. The record,
// records/ribbon.txt, was written from the components as they were before the change and the
// test holds what is drawn now equal to it: labels, tooltips, icons, groups, order and state.
// It is written again only with CLEARFEA_WRITE_RECORDS=1, by a task that changes the ribbon on
// purpose and says so in its pull request.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ITEMS, marked, outline, STATES, TABS, tabStrip } from "./ribbonStates";

const RECORD = join(__dirname, "records/ribbon.txt");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function drawn(): string {
  // A file that is fetched never arrives, so the state while it is prepared stays.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const lines: string[] = [
    "The ribbon as drawn, tab by tab (M19.1). Each state lists the tab strip, then every tab's groups in",
    "order with their commands and lists. Written by apps/web/test/ribbonRecord.test.tsx.",
  ];
  for (const state of STATES) {
    const view = render(state.element);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    lines.push("", `## ${state.name}`, `tabs: ${tabStrip(ribbon)}`);
    for (const tab of TABS.filter(({ id }) => state.tabs?.includes(id) ?? true)) {
      fireEvent.click(within(ribbon).getByRole("tab", { name: tab.label }));
      state.act?.(ribbon);
      lines.push(`  tab ${tab.label}`, ...outline(ribbon));
    }
    view.unmount();
  }
  lines.push("", "## The tab and the command marked for each tree item open");
  for (const item of ITEMS) {
    const view = render(marked(item));
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    const shown = tabStrip(ribbon);
    const current: string[] = [];
    for (const tab of TABS) {
      fireEvent.click(within(ribbon).getByRole("tab", { name: tab.label }));
      for (const el of ribbon.querySelectorAll('[aria-current="true"]')) current.push(`${tab.label} / ${el.textContent}`);
    }
    lines.push(`  ${item}: ${shown}; marked: ${current.join(", ") || "none"}`);
    view.unmount();
  }
  return `${lines.join("\n")}\n`;
}

it("draws the ribbon's labels, tooltips, groups and order as recorded before the command registry", () => {
  const now = drawn();
  if (process.env.CLEARFEA_WRITE_RECORDS === "1") {
    mkdirSync(dirname(RECORD), { recursive: true });
    writeFileSync(RECORD, now);
  }
  expect(existsSync(RECORD), "records/ribbon.txt is missing").toBe(true);
  expect(now).toBe(readFileSync(RECORD, "utf8"));
});
