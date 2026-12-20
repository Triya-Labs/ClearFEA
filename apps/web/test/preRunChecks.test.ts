// SPDX-License-Identifier: AGPL-3.0-or-later
// The browser's side of the checks before a run (M21.8, ADR-310): what the tick is of, the line
// that says the run waits for it, and the deck's units in the run record.
import { emptySimulationSpec, type RunCheck, type Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { acknowledgementKey, checkModelWords, untickedWords, warningsOf } from "../src/setup/preRunChecks";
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
    // Since M25.6 (ADR-348 item 6) the Warnings are accepted in the dialog at Run.
    expect(untickedWords(1)).toBe("Run asks you to read and accept the Warning before this run.");
    expect(untickedWords(3)).toBe("Run asks you to read and accept the 3 Warnings before this run.");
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
