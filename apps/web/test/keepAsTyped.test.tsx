// SPDX-License-Identifier: AGPL-3.0-or-later
// A value a scale of the model kept as typed (M20.55, ADR-311 item 6): its Warning before a run
// carries a way to keep it as typed (in the dialog at Run since M25.6), which hands the record's key back; no other Warning does, and
// none where the setup cannot be changed.

import { scaledSetupChecks, scaleSetup, type SimulationSpec } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDialog, type RunWarning } from "../src/setup/RunChecks";

afterEach(cleanup);

const mm = (value: number) => ({ value, unit: "mm" });

/** A setup with one moving displacement, scaled by 25.4: its Warning as the Run panel lists it. */
function keptLine(): RunWarning {
  const spec = {
    version: 1,
    analysis: "linear_static",
    geometryId: "g",
    bodies: [{ tag: 1, material: "steel" }],
    materials: [],
    supports: [{ id: "moved", type: "displacement", name: "Pulled", faces: [2], x: mm(0.2), y: "free", z: "free" }],
    loads: [],
    mesh: { size: mm(10), order: 2, local: [] },
  } as unknown as SimulationSpec;
  const [check] = scaledSetupChecks(scaleSetup(spec, 25.4).spec);
  if (check === undefined) throw new Error("no Warning");
  return { id: `${check.id}@0a1b2c3d`, text: check.message, item: check.item, object: "Pulled" };
}

const MESH: RunWarning = { id: "m1:proximity", text: "Bodies were meshed without proximity capture.", item: "mesh" };

describe("a value a scale kept as typed, in the dialog at Run (M25.6)", () => {
  it("can be kept as typed from its Warning, which hands back its record's key", () => {
    const onKeep = vi.fn();
    render(<RunDialog warnings={[keptLine(), MESH]} onOpen={vi.fn()} onKeep={onKeep} onCancel={vi.fn()} onAccept={vi.fn()} />);
    const warnings = within(screen.getByRole("list", { name: "Read these 2 Warnings before the run:" }));
    const [kept, mesh] = warnings.getAllByRole("listitem");
    expect(kept?.textContent).toContain("change it if it is not, or keep it as typed if it is.PulledGo toKeep as typed");
    expect(mesh?.textContent).toBe(`${MESH.text}Go to`);
    expect(warnings.getByRole("button", { name: "Go to Pulled" }).getAttribute("title")).toBe("Open Pulled");
    expect(warnings.getByRole("button", { name: "Go to the mesh" }).getAttribute("title")).toBe("Open the mesh");
    expect(warnings.getAllByRole("button", { name: "Keep as typed" })).toHaveLength(1);
    fireEvent.click(warnings.getByRole("button", { name: "Keep as typed" }));
    expect(onKeep).toHaveBeenCalledWith("support:moved:displacement");
  });

  it("offers no way to keep it where the setup cannot be changed", () => {
    render(<RunDialog warnings={[keptLine()]} onOpen={vi.fn()} onCancel={vi.fn()} onAccept={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Keep as typed" })).toBeNull();
    expect(screen.getByRole("button", { name: "Go to Pulled" })).toBeTruthy();
  });
});
