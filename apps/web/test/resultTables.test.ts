// SPDX-License-Identifier: AGPL-3.0-or-later
// The run's tables (M21.11, ADR-307): the result summary, the bodies' masses and the frequencies,
// as rows and as CSV.

import type { SolveResult } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import {
  bodiesCsv,
  bodyRows,
  centreShown,
  frequenciesCsv,
  modelTotal,
  placeScale,
  statisticsCsv,
  summaryCsv,
  summaryRows,
  volumeIn,
} from "../src/viewer/resultTables";

const at = (value: number, node: number, position: number[]) => ({ value, node, position });

const RESULT = {
  extremes: [
    { quantity: "displacement", min: at(0, 0, [0, 0, 0]), max: at(5e-6, 12, [0.02, 0.01, 0.01]) },
    { quantity: "vonMises", min: at(20e6, 30, [0.04, 0, 0]), max: at(50e6, 3, [0.01, 0.005, 0]) },
    // A quantity a newer worker stores and this viewer does not know is left out.
    { quantity: "somethingNew", min: at(0, 0, [0, 0, 0]), max: at(1, 0, [0, 0, 0]) },
    { quantity: "safetyFactor", min: at(5, 3, [0.01, 0.005, 0]), max: at(8, 30, [0.04, 0, 0]) },
  ],
  bodies: [
    { body: 1, volume: 2e-6, mass: 0.0157, centre: [0.01, 0.005, 0.005] },
    { body: 2, volume: 1e-6, mass: 0.0027, centre: [0.035, 0.005, 0.005] },
  ],
} as unknown as SolveResult;

const UNITS = { length: "mm", pressure: "MPa", ratio: "1", strain: "µε", fraction: "%" };

describe("the result summary table", () => {
  it("keeps the stored order, labels each row and names nodes as the solver does", () => {
    const rows = summaryRows(RESULT);
    expect(rows?.map((r) => r.quantity)).toEqual(["displacement", "vonMises", "safetyFactor"]);
    expect(rows?.[1]).toMatchObject({ label: "Von Mises stress", kind: "pressure" });
    // The stored index plus one, as in the solver input and the node CSV.
    expect(rows?.[1]?.max.node).toBe(4);
  });

  it("has none for a run solved before it was kept", () => {
    expect(summaryRows({} as SolveResult)).toBeNull();
    expect(bodyRows({} as SolveResult, String)).toBeNull();
  });

  it("writes each row in the units shown", () => {
    const rows = summaryRows(RESULT) ?? [];
    const lines = summaryCsv(rows, UNITS).replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe(
      "quantity,unit,smallest value,smallest node,smallest x (mm),smallest y (mm),smallest z (mm),largest value,largest node,largest x (mm),largest y (mm),largest z (mm)",
    );
    expect(lines[1]).toBe("Displacement magnitude,mm,0,1,0,0,0,0.005,13,20,10,10");
    expect(lines[2]).toBe("Von Mises stress,MPa,20,31,40,0,0,50,4,10,5,0");
    expect(lines[3]).toBe("Safety factor against yield,1,5,4,10,5,0,8,31,40,0,0");
  });
});

describe("the bodies' table", () => {
  const names = new Map([
    [1, "Block"],
    [2, "Cube, small"],
  ]);
  const rows = bodyRows(RESULT, (b) => names.get(b) ?? `Body ${b}`) ?? [];

  it("adds the whole model, its centre weighted by mass", () => {
    const total = modelTotal(rows);
    expect(total?.volume).toBeCloseTo(3e-6, 15);
    expect(total?.mass).toBeCloseTo(0.0184, 12);
    expect(total?.centre?.[0]).toBeCloseTo((0.0157 * 0.01 + 0.0027 * 0.035) / 0.0184, 12);
    expect(modelTotal(rows.slice(0, 1))).toBeNull();
  });

  it("has no total mass when a body has none", () => {
    const light = [...rows, { body: 3, name: "Plate", volume: 1e-6, mass: null, centre: null }];
    expect(modelTotal(light)).toEqual({ volume: 4e-6, mass: null, centre: null });
  });

  it("shows a centre's round-off as 0 and keeps every real offset", () => {
    // The bonded assembly's base plate, 216,000 mm³, symmetric about x = 0 and z = 0.
    expect(centreShown([9.986e-19, 0.0075, -1.572e-18], 2.16e-4)).toEqual([0, 0.0075, 0]);
    // A micrometre off the plane of a 60 mm body is kept.
    expect(centreShown([1e-6, -1e-6, 0], 2.16e-4)).toEqual([1e-6, -1e-6, 0]);
    // Under a millionth of the body's size, 60 nanometres here, is 0 like any other round-off (M22.33).
    expect(centreShown([5e-8, -5e-8, 0.03], 2.16e-4)).toEqual([0, 0, 0.03]);
  });

  it("takes the size of a run's model, for its places' round-off, from the farthest place it names (M22.33)", () => {
    const software = { calculix: "2.21" };
    expect(placeScale({ nodes: 4, displacement: { max: at(1e-4, 2, [-0.12, 0.02, 0]) }, software } as unknown as SolveResult)).toBe(0.12);
    // One body, all of whose named places are at the origin: its own size.
    const bodies = [{ body: 1, volume: 8e-6, mass: 0.0628, centre: [0, 0, 0] }];
    expect(placeScale({ nodes: 4, displacement: { max: at(1e-4, 2, [0, 0, 0]) }, bodies, software } as unknown as SolveResult)).toBeCloseTo(0.02, 12);
    expect(placeScale({ nodes: 4, software })).toBe(0);
  });

  it("gives a volume in the cube of the length unit", () => {
    expect(volumeIn(2e-6, "mm")).toBeCloseTo(2000, 9);
    expect(volumeIn(1e-6, "m")).toBe(1e-6);
  });

  it("writes a row per body and the whole model's", () => {
    const lines = bodiesCsv(rows, { length: "mm", mass: "kg" }).replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines).toEqual([
      "body,name,volume (mm³),mass (kg),centre of gravity x (mm),centre of gravity y (mm),centre of gravity z (mm)",
      "1,Block,2000,0.0157,10,5,5",
      '2,"Cube, small",1000,0.0027,35,5,5',
      expect.stringMatching(/^all,whole model,3000,0\.0184,13\.66847826,5,5$/),
    ]);
  });
});

describe("the frequency table", () => {
  it("writes each mode's frequency in the unit shown", () => {
    const text = frequenciesCsv([55494.47, 71745.82], "kHz").replace(/^\uFEFF/, "");
    expect(text).toBe("mode,frequency (kHz)\r\n1,55.49447\r\n2,71.74582\r\n");
  });
});

describe("the statistics as CSV", () => {
  it("writes a row per figure, with where each end is", () => {
    const text = statisticsCsv(
      "Face 12",
      "Von Mises stress",
      [
        { name: "largest", value: 123.456789012, unit: "MPa", at: [1, 2, 3] },
        { name: "mean", value: 50, unit: "MPa" },
        { name: "integral", value: 7.5, unit: "MPa·mm²" },
        { name: "points", value: 42, unit: "1" },
      ],
      "mm",
    );
    expect(text.split("\r\n")).toEqual([
      "\uFEFFover,quantity,statistic,value,unit,x (mm),y (mm),z (mm)",
      "Face 12,Von Mises stress,largest,123.456789,MPa,1,2,3",
      "Face 12,Von Mises stress,mean,50,MPa,,,",
      "Face 12,Von Mises stress,integral,7.5,MPa·mm²,,,",
      "Face 12,Von Mises stress,points,42,,,,",
      "",
    ]);
  });
});
