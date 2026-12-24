// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { graphRows, tick } from "../src/setup/PropertyGraph";
import { notRising, pasteRows } from "../src/setup/pasteRows";

const empty = [
  { temperature: null, value: null },
  { temperature: null, value: null },
];

describe("rows pasted into a property table (M21.10)", () => {
  it("leaves one value to the cell", () => {
    expect(pasteRows("200", empty, 0, "temperature")).toEqual({ kind: "text" });
    expect(pasteRows("200\n", empty, 0, "value")).toEqual({ kind: "text" });
  });

  it("lays two columns copied from a spreadsheet into the rows from the cell pasted into", () => {
    // A spreadsheet copies tab-separated lines ending in CR LF, with a last line break.
    const text = "20\t200000\r\n100\t195000\r\n300\t185000\r\n";
    expect(pasteRows(text, empty, 0, "temperature")).toEqual({
      kind: "rows",
      count: 3,
      rows: [
        { temperature: 20, value: 200000 },
        { temperature: 100, value: 195000 },
        { temperature: 300, value: 185000 },
      ],
    });
    // From the second row: the first is kept, the second replaced, the third added.
    const first = [{ temperature: -50, value: 205000 }, ...empty];
    expect(pasteRows("20\t200000\n100\t195000", first, 1, "temperature")).toMatchObject({
      rows: [
        { temperature: -50, value: 205000 },
        { temperature: 20, value: 200000 },
        { temperature: 100, value: 195000 },
      ],
    });
  });

  it("skips a heading line and reads semicolons, spaces and exponents", () => {
    expect(pasteRows("T (°C)\tE (MPa)\n20\t2e5\n100\t1.95E+5", empty, 0, "temperature")).toMatchObject({
      rows: [
        { temperature: 20, value: 200000 },
        { temperature: 100, value: 195000 },
      ],
    });
    expect(pasteRows("20;12.1\n100;12.6", empty, 0, "temperature")).toMatchObject({ count: 2 });
    expect(pasteRows("  20   12.1\n 100  12.6 ", empty, 0, "temperature")).toMatchObject({
      rows: [
        { temperature: 20, value: 12.1 },
        { temperature: 100, value: 12.6 },
      ],
    });
  });

  it("fills one column down from the cell, keeping the other", () => {
    const rows = [
      { temperature: 20, value: null },
      { temperature: 100, value: null },
    ];
    expect(pasteRows("50\n48\n45", rows, 0, "value")).toEqual({
      kind: "rows",
      count: 3,
      rows: [
        { temperature: 20, value: 50 },
        { temperature: 100, value: 48 },
        { temperature: null, value: 45 },
      ],
    });
  });

  it("says what is wrong with text it cannot lay in", () => {
    expect(pasteRows("20\t1\t2\n30\t1\t2", empty, 0, "temperature")).toEqual({
      kind: "problem",
      problem: "The pasted text has 3 columns. Copy two: the temperature and the value, in this table's units.",
    });
    expect(pasteRows("20\t1\n30\t2", empty, 0, "value")).toMatchObject({ kind: "problem", problem: expect.stringMatching(/^Two columns were pasted into the value column/) });
    expect(pasteRows("20\t1\n30\t2 mm", empty, 0, "temperature")).toEqual({
      kind: "problem",
      problem: 'Pasted row 2 holds "2 mm", which is not a number. Paste numbers only.',
    });
    const many = Array.from({ length: 50 }, (_, k) => `${k}\t1`).join("\n");
    expect(pasteRows(many, empty, 0, "temperature")).toMatchObject({ kind: "rows", count: 50 });
    expect(pasteRows(many, empty, 1, "temperature")).toEqual({
      kind: "problem",
      problem: "A table holds at most 50 rows; pasting here would make 51. Paste fewer rows.",
    });
  });

  it("reads decimal commas as a cell does, and guesses at none that can be read two ways (M24.35, ADR-402)", () => {
    expect(pasteRows("20,5\t1,25\n100\t0,125", empty, 0, "temperature")).toEqual({
      kind: "rows",
      count: 2,
      rows: [
        { temperature: 20.5, value: 1.25 },
        { temperature: 100, value: 0.125 },
      ],
    });
    // In the first row too, which is no heading for holding no number that can be read.
    expect(pasteRows("1,250\t2,500\n1300\t2,6", empty, 0, "temperature")).toEqual({
      kind: "problem",
      problem: "Pasted row 1: 1,250 can be read two ways. Type 1250 if the comma marks thousands, or 1.250 if it marks decimals.",
    });
    expect(pasteRows("20\t1\n30\t1,250,000", empty, 0, "temperature")).toEqual({
      kind: "problem",
      problem: "Pasted row 2: Leave out the marks between thousands: type 1250000.",
    });
    expect(pasteRows("Temperature\tValue\n20\t2,5", empty, 0, "temperature")).toMatchObject({ kind: "rows", count: 1 });
    // Lines of a CSV file: 20 and 12, never a temperature of 20.12.
    for (const text of ["20,12\n100,13", "Temperature,Alpha\n20,12\n100,13"]) {
      expect(pasteRows(text, empty, 0, "temperature"), text).toMatchObject({ kind: "problem", problem: expect.stringContaining("one number with a decimal comma or two columns") });
    }
    // One column of decimals, where a line shows that the comma is no column's mark.
    expect(pasteRows("20\n30,5", empty, 0, "temperature")).toMatchObject({ kind: "rows", count: 2 });
    expect(pasteRows("20,5\n30,5", empty, 0, "value")).toMatchObject({ kind: "rows", count: 2 });
  });

  it("finds the first row not hotter than the row above it", () => {
    expect(notRising([{ temperature: 20, value: 1 }, { temperature: 100, value: 1 }])).toBeNull();
    expect(notRising([{ temperature: 20, value: 1 }, { temperature: null, value: 1 }, { temperature: 10, value: 1 }])).toBeNull();
    expect(notRising([{ temperature: 20, value: 1 }, { temperature: 100, value: 1 }, { temperature: 100, value: 1 }])).toBe(3);
  });
});

describe("the graph of a property table (M21.10)", () => {
  it("draws only complete rows in rising temperature, two or more", () => {
    expect(graphRows(empty)).toBeNull();
    expect(graphRows([{ temperature: 20, value: 1 }, { temperature: null, value: 2 }])).toBeNull();
    expect(graphRows([{ temperature: 20, value: 1 }, { temperature: 10, value: 2 }])).toBeNull();
    expect(graphRows([{ temperature: 20, value: 1 }, { temperature: null, value: 2 }, { temperature: 100, value: 3 }])).toEqual([
      { temperature: 20, value: 1 },
      { temperature: 100, value: 3 },
    ]);
  });

  it("writes an axis's ends in four figures, with an exponent where they would not fit", () => {
    expect(tick(206)).toBe("206");
    expect(tick(53.334)).toBe("53.33");
    expect(tick(-0.25)).toBe("-0.25");
    expect(tick(0)).toBe("0");
    expect(tick(0.001)).toBe("0.001");
    expect(tick(0.00001508)).toBe("1.508e-5");
    expect(tick(1.2e-5)).toBe("1.2e-5");
    expect(tick(2.06e11)).toBe("2.06e11");
    expect(tick(999_999)).toBe("1e6");
  });
});
