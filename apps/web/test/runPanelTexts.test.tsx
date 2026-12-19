// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A run's panel opens on the answers since M25.7a (ADR-348 item 11): the result summary, the
// reactions and balance as a table, and the rest in folds, behind ? marks or in the run record's
// details. Nothing it said was to be lost on the way. `records/run-panel-texts.txt` is every text
// the panel drew before, state by state (test/runPanelStates.tsx: a static, a steady thermal, a
// thermal stress, a modal run, a run of load cases and a copied example's run), one text of one
// element to a line, as rendered: its words and its numbers.
//
// A line written `= text` is in the panel now, word for word: in view, in a fold, behind a ? mark,
// or in the dialogs the panel opens (the run record's details and Share). A line written
// `~ text | why` is a text whose shape changed on purpose (a vector drawn as three columns of a
// table, a label that became a tile's name), and every number it holds is still drawn. A text
// that is taken out or reworded on purpose is changed here in the same pull request, which says
// why. `CLEARFEA_WRITE_RECORDS=1` writes the record again from the panel as it is drawn, every line
// as `=`: run it only on the panel of before.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { drawRunPanel, RUN_PANEL_STATES, type RunPanelState, serveRunPanel } from "./runPanelStates";

const RECORD = join(import.meta.dirname, "records/run-panel-texts.txt");

/** Each element's own text, whitespace made single, one to a line, in the order drawn. */
function elementTexts(root: Element): string[] {
  const lines: string[] = [];
  const walk = (element: Element) => {
    const own = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (own !== "") lines.push(own);
    for (const child of element.children) walk(child);
  };
  walk(root);
  return lines;
}

/** Every number a text holds, as written. */
function numbers(text: string): string[] {
  return text.match(/[-−]?\d[\d,]*(\.\d+)?(e[+-]?\d+)?/g) ?? [];
}

/** Draws a state and opens everything the panel holds behind a press: its dialogs. */
async function drawn(state: RunPanelState): Promise<string[]> {
  serveRunPanel();
  const view = drawRunPanel(state);
  await act(async () => {});
  const texts = elementTexts(view.container);
  // The run record's details and the Share dialog, where the panel has them (M25.7a).
  for (const name of ["Details", "Share"]) {
    const button = within(view.container).queryByRole("button", { name, hidden: true });
    if (button === null) continue;
    fireEvent.click(button);
    await act(async () => {});
    for (const dialog of screen.queryAllByRole("dialog")) texts.push(...elementTexts(dialog));
    const close = screen.queryAllByRole("button", { name: "Close" }).at(-1);
    if (close !== undefined) fireEvent.click(close);
  }
  cleanup();
  return texts;
}

afterEach(() => cleanup());

it("keeps every text and value a run's panel drew before it opened on the answers (M25.7a)", async () => {
  if (process.env.CLEARFEA_WRITE_RECORDS === "1") {
    const out: string[] = [];
    for (const state of RUN_PANEL_STATES) {
      out.push(`# ${state.name}`);
      const seen = new Set<string>();
      for (const text of await drawn(state)) {
        if (seen.has(text)) continue;
        seen.add(text);
        out.push(`= ${text}`);
      }
    }
    writeFileSync(RECORD, `${out.join("\n")}\n`);
  }
  const lines = readFileSync(RECORD, "utf8").split("\n").filter((line) => line !== "");
  const missing: string[] = [];
  let state: RunPanelState | undefined;
  let now = "";
  let nowNumbers = new Set<string>();
  for (const line of lines) {
    if (line.startsWith("# ")) {
      state = RUN_PANEL_STATES.find((s) => s.name === line.slice(2));
      if (state === undefined) throw new Error(`no state is called ${line.slice(2)}`);
      const texts = await drawn(state);
      now = texts.join("\n");
      nowNumbers = new Set(texts.flatMap(numbers));
      continue;
    }
    const [mark, rest] = [line.slice(0, 1), line.slice(2)];
    if (mark === "=") {
      if (!now.includes(rest)) missing.push(`${state?.name}: ${rest}`);
    } else if (mark === "~") {
      const [text, why] = rest.split(" | ");
      if (why === undefined || why.trim() === "") missing.push(`${state?.name}: no reason given for ${text}`);
      for (const n of numbers(text ?? "")) if (!nowNumbers.has(n)) missing.push(`${state?.name}: the number ${n} of ${text}`);
    } else {
      throw new Error(`a line of the record starts with neither = nor ~: ${line}`);
    }
  }
  expect(lines.length).toBeGreaterThan(100);
  expect(missing).toEqual([]);
}, 60_000);
