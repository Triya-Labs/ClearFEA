// SPDX-License-Identifier: AGPL-3.0-or-later
// A STEP file dropped on the page (M22.24, ADR-405): what is taken, and the hand-over from the
// start page to the workbench of the project the drop makes.
import { describe, expect, it } from "vitest";
import { carryStep, dropProblem, takeStep, titleOf } from "../src/geometry/droppedStep";

const named = (name: string) => new File(["ISO-10303-21;"], name);

describe("a dropped STEP file", () => {
  it("is one file with a STEP file's name, in any case, and says what is wrong with anything else", () => {
    expect(dropProblem([named("bracket.step")])).toBeNull();
    expect(dropProblem([named("BRACKET.STP")])).toBeNull();
    expect(dropProblem([named("bracket.stl")])).toBe("bracket.stl is not a STEP file. Drop a .step or .stp file, which every CAD program can export.");
    expect(dropProblem([named("a.step"), named("b.step")])).toBe("2 files were dropped. Drop one STEP file at a time.");
    expect(dropProblem([])).toBe("Nothing was dropped. Drop a .step or .stp file.");
  });

  it("names the project after itself, without its ending", () => {
    expect(titleOf(named("Pump support.STEP"))).toBe("Pump support");
    expect(titleOf(named("v1.2 housing.stp"))).toBe("v1.2 housing");
    expect(titleOf(named(`${"x".repeat(200)}.step`))).toHaveLength(120);
  });

  it("is handed to the project made for it once, and to no other", () => {
    const file = named("bracket.step");
    carryStep("p1", file);
    expect(takeStep("p2")).toBeNull();
    expect(takeStep(undefined)).toBeNull();
    expect(takeStep("p1")).toBe(file);
    expect(takeStep("p1")).toBeNull();
  });
});
