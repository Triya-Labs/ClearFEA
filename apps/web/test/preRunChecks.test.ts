// SPDX-License-Identifier: AGPL-3.0-or-later
// The browser's side of the checks before a run (M21.8, ADR-310): what the tick is of, the line
// that says the run waits for it, the bearing loads and the tree's marks (M22.34, ADR-418), and the
// deck's units in the run record.
import { emptySimulationSpec, parseDisplayMesh, type RunCheck, type SimulationSpec, type Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { acknowledgementKey, checkModelWords, heldOf, untickedWords, warningsOf, withStops } from "../src/setup/preRunChecks";
import { deckUnits } from "../src/setup/RunPanel";
import type { ItemStatus } from "../src/setup/spec";
import { boredFaces, encodeDisplay } from "./displayFile";

const warning = (id: string, message: string): RunCheck => ({ item: "mesh", id, severity: "warning", message });
const note: RunCheck = { item: "supports", id: "supports:tied:fixed-1", severity: "info", message: "A note." };

describe("the tick for the Warnings before a run", () => {
  it("is of every Warning's id and words, and not of the notes", () => {
    const checks = [warning("m1:proximity", "Body 1 …"), note];
    expect(warningsOf(checks).map((c) => c.id)).toEqual(["m1:proximity"]);
    expect(acknowledgementKey(checks)).toBe(acknowledgementKey([warning("m1:proximity", "Body 1 …")]));
    // A value typed again changes the words, and asks again.
    expect(acknowledgementKey([warning("sanity:steel:youngsModulus", "… 100 MPa …")])).not.toBe(
      acknowledgementKey([warning("sanity:steel:youngsModulus", "… 90 MPa …")]),
    );
    // A new Warning asks again.
    expect(acknowledgementKey(checks)).not.toBe(acknowledgementKey([...checks, warning("m1:crossing", "Bodies …")]));
  });

  it("is asked for in one line", () => {
    // Since M25.6 (ADR-348 item 6) the Warnings are accepted in the dialog at Run.
    expect(untickedWords(1)).toBe("Run asks you to read and accept the Warning before this run.");
    expect(untickedWords(3)).toBe("Run asks you to read and accept the 3 Warnings before this run.");
  });
});

describe("a bearing load its faces cannot carry (M22.34, ADR-418)", () => {
  const topology = {
    bodies: [{ tag: 1, faces: [3, 7] }],
    faces: [
      { tag: 3, type: "plane", bodies: [1] },
      { tag: 7, type: "cylinder", bodies: [1] },
    ],
    edges: [],
  } as unknown as Topology;
  const kN = (value: number) => ({ value, unit: "kN" });
  const pinned = (x: number, z: number): SimulationSpec => ({
    ...emptySimulationSpec("g", topology),
    loads: [{ id: "pin", type: "bearing", name: "Pin", faces: [7], x: kN(x), y: kN(0), z: kN(z) }],
  });
  const read = (spec: SimulationSpec, cut = 0) => heldOf(spec, topology, parseDisplayMesh(encodeDisplay(boredFaces(cut))));

  it("is said while the setup still needs other things, and nothing is said of one that can run", () => {
    // No material, no support: the supports' check waits for them, the bearing load's does not.
    expect(read(pinned(0, 2))?.messages).toEqual([expect.objectContaining({ item: "pin", severity: "error", id: "loads:bearing:pin" })]);
    expect(read(pinned(2, 0), 4)?.messages.map((m) => m.message)).toEqual([expect.stringMatching(/would also push sideways, .* Use a Force on the same faces/)]);
    expect(read(pinned(2, 0))).toBeNull();
    expect(read(pinned(-2, 0), 4)).toBeNull();
    expect(heldOf(pinned(0, 2), topology, null)).toBeNull();
  });
});

describe("the tree's marks with what else stops a run (M22.34, ADR-418)", () => {
  const complete: ItemStatus = { mark: "complete", notes: [] };
  const missing: ItemStatus = { mark: "incomplete", notes: ["Enter the pressure."] };
  const spec = {
    ...emptySimulationSpec("g", { bodies: [{ tag: 1 }], faces: [] }),
    supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
    loads: [
      { id: "pin", type: "bearing", name: "Pin", faces: [7], x: null, y: null, z: null },
      { id: "top", type: "pressure", name: "Top", faces: [3], magnitude: null },
    ],
  } as SimulationSpec;
  const marks = (entries: [string, ItemStatus][], ...blockers: [string | null, string][]) =>
    withStops(
      new Map(entries),
      blockers.map(([item, message]) => ({ item, message })),
      spec,
    );

  it("turns a complete item that stops the run red with the reason, and its group", () => {
    const after = marks([["pin", complete], ["top", complete], ["loads", complete], ["supports", complete]], ["pin", "No axial force."], ["supports", "It can slide."]);
    expect(after.get("pin")).toEqual({ mark: "error", notes: ["No axial force."] });
    expect(after.get("loads")).toEqual({ mark: "error", notes: ["No axial force."] });
    expect(after.get("supports")).toEqual({ mark: "error", notes: ["It can slide."] });
    expect(after.get("top")).toEqual(complete);
  });

  it("keeps an item with an input missing yellow, and leaves out a reason that names no item", () => {
    const before: [string, ItemStatus][] = [["pin", complete], ["top", missing], ["loads", missing]];
    expect([...marks(before, ["top", "Enter the pressure."], [null, "Changes are not saved."])]).toEqual(before);
    // The group shows the worst of its items.
    expect(marks(before, ["pin", "No axial force."]).get("loads")).toEqual({ mark: "error", notes: ["No axial force."] });
  });

  it("marks the chosen mesh and the list of meshes for what stops the run on its mesh", () => {
    const chosen = spec.meshes?.[0]?.id ?? "mesh-1";
    const after = marks([["mesh", complete], [chosen, complete], ["meshes", complete]], ["mesh", "Too large."]);
    expect(after.get("mesh")).toEqual({ mark: "error", notes: ["Too large."] });
  });
});

describe("the deck's units in the run record", () => {
  const topology = { bodies: [{ tag: 1, faces: [] }], faces: [] } as unknown as Topology;
  it("are SI, with kelvin and watts for a thermal deck, as the deck's header says", () => {
    const spec = emptySimulationSpec("g", topology);
    expect(deckUnits(spec)).toBe("SI (m, kg, s, N, Pa)");
    expect(deckUnits({ ...spec, analysis: "modal" })).toBe("SI (m, kg, s, N, Pa)");
    expect(deckUnits({ ...spec, analysis: "steady_thermal" })).toBe("SI (m, kg, s, N, Pa, K, W)");
    expect(deckUnits({ ...spec, analysis: "thermal_stress" })).toBe("SI (m, kg, s, N, Pa, K, W)");
  });
});

describe("what Check model says above the Messages pane's list (SPEC 10.5, 13.3; M21.9)", () => {
  const words = (stops: number, warnings: number, acknowledged = false, unlisted: string[] = []) =>
    checkModelWords({ stops, unlisted, warnings, acknowledged });

  it("says nothing stops a run, and what to read first", () => {
    expect(words(0, 0)).toBe("Checked before a run: nothing stops it, and nothing needs reading first.");
    expect(words(0, 1)).toBe("Checked before a run: nothing stops it once the Warning listed is read and accepted at Run.");
    expect(words(0, 3)).toBe("Checked before a run: nothing stops it once the 3 Warnings listed are read and accepted at Run.");
    expect(words(0, 2, true)).toBe("Checked before a run: nothing stops it, and the 2 Warnings listed have been read and accepted.");
  });

  it("counts what stops it, and says in words what the list cannot hold", () => {
    expect(words(1, 0)).toBe("Checked before a run: one thing stops it, listed below.");
    expect(words(2, 1)).toBe("Checked before a run: 2 things stop it, listed below. Read the Warning too.");
    expect(words(2, 1, true)).toBe("Checked before a run: 2 things stop it, listed below.");
    expect(words(0, 0, false, ["Changes are not saved."])).toBe("Checked before a run: one thing stops it. Changes are not saved.");
    expect(words(1, 0, false, ["Changes are not saved."])).toBe("Checked before a run: 2 things stop it, listed below and here. Changes are not saved.");
  });
});
