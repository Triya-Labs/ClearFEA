// SPDX-License-Identifier: AGPL-3.0-or-later
// The simulation panel's name field when a stored name arrives (M20.24): the field takes the new
// name in the render that shows it, so a key typed right after is kept. It was taken by an effect,
// which on a busy machine ran a task later than the render, after the next key, and put the older
// name back over what was typed; leaving the panel then renamed nothing.

import type { SimulationView } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { SimulationPanel } from "../src/workbench/SimulationPanels";

const view = (name: string): SimulationView =>
  ({
    id: "s1",
    name,
    geometryId: "g1",
    spec: { version: 1, analysis: "linear_static", geometryId: "g1", bodies: [], materials: [], supports: [], loads: [] },
    createdAt: "2026-10-15T12:00:00.000Z",
    updatedAt: "2026-10-15T12:00:00.000Z",
  }) as unknown as SimulationView;

/** Rendering takes longer than the scheduler's slice, as on a loaded machine, so React yields
 * between the render and its effects. */
function Slow() {
  const until = performance.now() + 20;
  while (performance.now() < until) {
    // busy
  }
  return null;
}

const settable: { set: (simulation: SimulationView) => void } = { set: () => {} };

function Host() {
  const [simulation, setSimulation] = useState(view("Static structural"));
  settable.set = setSimulation;
  return (
    <>
      <SimulationPanel simulation={simulation} geometry={null} analysis="linear_static" onRenamed={() => {}} onSignedOut={() => {}} />
      <Slow />
    </>
  );
}

afterEach(() => {
  cleanup();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

it("keeps a name typed right after a stored name arrives", async () => {
  render(<Host />);
  const field = () => screen.getByLabelText("Name") as HTMLInputElement;
  // The panel's own heading; its groups have headings of their own since M25.5.
  const heading = screen.getByRole("heading", { level: 2 });
  // As in the app: the stored name comes back from a request, outside any event, and the next key
  // is typed as soon as the page shows it.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  const typed = new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (heading.textContent !== "Bracket") return;
      observer.disconnect();
      fireEvent.change(field(), { target: { value: "Bracket, thin" } });
      resolve();
    });
    observer.observe(heading, { childList: true, characterData: true, subtree: true });
  });
  void Promise.resolve().then(() => settable.set(view("Bracket")));
  await typed;
  await new Promise((resolve) => setTimeout(resolve, 100));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {});
  expect(field().value).toBe("Bracket, thin");
  expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(false);
});
