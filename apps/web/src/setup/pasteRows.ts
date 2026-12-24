// SPDX-License-Identifier: AGPL-3.0-or-later
// Rows pasted into a property table from a spreadsheet (M21.10, ADR-275). A spreadsheet copies a
// block of cells as lines of tab-separated text. The block is laid into the table from the cell it
// was pasted into, as a spreadsheet would: two columns fill the temperature and the value, one column
// fills the column pasted into, and rows below are replaced or added. Values are numbers in the
// columns' own units, as typed into a cell.

import type { PropertyTableRow } from "@clearfea/spec";
import { NOT_A_NUMBER, readNumber } from "../units/parse";

export const MAX_TABLE_ROWS = 50;

export type Column = "temperature" | "value";

export type Pasted = { kind: "rows"; rows: PropertyTableRow[]; count: number } | { kind: "problem"; problem: string } | { kind: "text" };

/**
 * A cell's text as a number, read as a cell typed into reads it (a decimal comma too): a plain
 * decimal or exponent number, null when empty, NaN when not a number, and the reason where it is
 * a number whose commas or points can be read two ways or mark thousands.
 */
function number(cell: string): number | null | string {
  const reading = readNumber(cell);
  if (reading.kind === "empty") return null;
  if (reading.kind === "problem") return reading.problem === NOT_A_NUMBER ? Number.NaN : reading.problem;
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(reading.text.trim()) ? reading.value : Number.NaN;
}

/** The cells of a line: split at tabs, else at semicolons, else at runs of spaces. */
function cells(line: string): string[] {
  if (line.includes("\t")) return line.split("\t");
  if (line.includes(";")) return line.split(";");
  return line.trim().split(/\s+/);
}

/**
 * Lays pasted text into a table's rows. `row` and `column` are the cell it was pasted into. Text of
 * one value is left to the cell ({ kind: "text" }). A first line with no number is a heading and is
 * skipped; empty lines at the end are ignored.
 */
export function pasteRows(text: string, rows: readonly PropertyTableRow[], row: number, column: Column): Pasted {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
  if (lines.length === 1 && cells(lines[0] ?? "").length === 1) return { kind: "text" };
  let grid = lines.map(cells);
  const [first] = grid;
  if (first !== undefined && grid.length > 1 && first.every((cell) => Number.isNaN(number(cell)))) {
    grid = grid.slice(1);
  }
  if (grid.length === 0) return { kind: "problem", problem: "The pasted text has no rows of numbers." };
  const width = Math.max(...grid.map((line) => line.length));
  if (width > 2) {
    return {
      kind: "problem",
      problem: `The pasted text has ${width} columns. Copy two: the temperature and the value, in this table's units.`,
    };
  }
  // The same principle as a cell's (ADR-402): a comma in every line and nothing else between the
  // numbers is a decimal mark, or the mark between the two columns of a CSV file.
  const [sample = ""] = grid[0] ?? [];
  if (width === 1 && column === "temperature" && grid.every(([cell = ""]) => /^\s*[+-]?\d+,\d+\s*$/.test(cell))) {
    return {
      kind: "problem",
      problem: `Every pasted line is like "${sample.trim()}", which can be one number with a decimal comma or two columns. Copy the cells from the spreadsheet itself, or put a semicolon between the columns.`,
    };
  }
  const two = width === 2;
  if (two && column === "value") {
    return {
      kind: "problem",
      problem: "Two columns were pasted into the value column. Paste them into a temperature cell, as in the spreadsheet.",
    };
  }
  const parsed: { temperature: number | null; value: number | null }[] = [];
  for (const [k, line] of grid.entries()) {
    const numbers = line.map(number);
    const bad = numbers.findIndex((n) => typeof n === "string" || Number.isNaN(n));
    if (bad >= 0) {
      const reason = numbers[bad];
      return {
        kind: "problem",
        problem:
          typeof reason === "string"
            ? `Pasted row ${k + 1}: ${reason}`
            : `Pasted row ${k + 1} holds "${line[bad]?.trim()}", which is not a number. Paste numbers only.`,
      };
    }
    const [a = null, b = null] = numbers as (number | null)[];
    parsed.push(two ? { temperature: a, value: b } : column === "temperature" ? { temperature: a, value: null } : { temperature: null, value: a });
  }
  if (row + parsed.length > MAX_TABLE_ROWS) {
    return {
      kind: "problem",
      problem: `A table holds at most ${MAX_TABLE_ROWS} rows; pasting here would make ${row + parsed.length}. Paste fewer rows.`,
    };
  }
  const next = rows.map((r) => ({ ...r }));
  parsed.forEach((p, k) => {
    const at = row + k;
    const old = next[at] ?? { temperature: null, value: null };
    next[at] = two ? { temperature: p.temperature, value: p.value } : column === "temperature" ? { ...old, temperature: p.temperature } : { ...old, value: p.value };
  });
  return { kind: "rows", rows: next, count: parsed.length };
}

/**
 * The first row, counted from 1, that is not hotter than the row above it; null when every filled
 * pair of neighbours rises. The same rule as the check before a run (`tableProblems`).
 */
export function notRising(rows: readonly PropertyTableRow[]): number | null {
  for (let k = 1; k < rows.length; k++) {
    const before = rows[k - 1]?.temperature ?? null;
    const here = rows[k]?.temperature ?? null;
    if (before !== null && here !== null && here <= before) return k + 1;
  }
  return null;
}
