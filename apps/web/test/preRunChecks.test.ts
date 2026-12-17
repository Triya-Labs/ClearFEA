// SPDX-License-Identifier: AGPL-3.0-or-later
// The browser's side of the checks before a run (M21.8, ADR-310): what the tick is of, the line
// that says the run waits for it, and the deck's units in the run record.
import { emptySimulationSpec, type RunCheck, type Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { acknowledgementKey, untickedWords, warningsOf } from "../src/setup/preRunChecks";
import { deckUnits } from "../src/setup/RunPanel";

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
    expect(untickedWords(1)).toBe("Read the Warning before this run under Solver and tick the box to run.");
    expect(untickedWords(3)).toBe("Read the 3 Warnings before this run under Solver and tick the box to run.");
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
