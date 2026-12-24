// SPDX-License-Identifier: AGPL-3.0-or-later
// The run's tables (SPEC 11.3, 11.7; M21.11, ADR-307): the result summary, every quantity's
// smallest and largest value with where it is, and each body's volume, mass and centre of
// gravity, both as the worker stored them in the run's summary, and each table as CSV. The
// values are the stored SI ones, converted with units.json (convert.ts) into the units the
// result is shown in. A node is named by its CalculiX number, as in the solver input and the
// node CSV (the stored index plus one).

import type { SolveResult } from "@clearfea/spec";
import { fromSi } from "../units/convert";
import { type Quantity, QUANTITIES } from "./resultFields";
import { placeWithoutRoundOff } from "./roundOff";

/** Byte order mark, so spreadsheet programs read the units (µε, N·m) as UTF-8. */
const BOM = "﻿";

/** A CSV field, quoted when it holds a comma, quote or line break. */
function cell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A float64 to ten significant figures. */
function number(x: number): string {
  return String(Number(x.toPrecision(10)));
}

/** A column name with its unit in brackets; a ratio has none. */
function header(name: string, unit: string): string {
  return unit === "1" ? name : `${name} (${unit})`;
}

function csv(rows: readonly (readonly string[])[]): string {
  return `${BOM}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** The units the tables are written in, one per kind a quantity can have. */
export type TableUnits = Readonly<Record<string, string>> & { readonly length: string };

/** One end of a summary row: the value, the CalculiX node number and its position. */
export type TableEnd = { value: number; node: number; position: readonly number[] };

/** One row of the result summary table. */
export type SummaryRow = { quantity: Quantity; label: string; kind: string; min: TableEnd; max: TableEnd };

/** True for a quantity name the viewer knows (a newer worker may store one it does not). */
function isQuantity(name: string): name is Quantity {
  return Object.hasOwn(QUANTITIES, name);
}

/**
 * The result summary table's rows, in the stored order (the result view's menu order), each
 * with its label and units.json kind; a quantity this viewer does not know is left out. Null for
 * a run solved before M21.11, which kept no table, and for a modal run, whose table is the
 * frequencies.
 */
export function summaryRows(result: SolveResult): SummaryRow[] | null {
  if (result.extremes === undefined) return null;
  return result.extremes.flatMap((row) => {
    if (!isQuantity(row.quantity)) return [];
    const info = QUANTITIES[row.quantity];
    const end = (e: { value: number; node: number; position: number[] }): TableEnd => ({
      value: e.value,
      node: e.node + 1,
      position: e.position,
    });
    return [{ quantity: row.quantity, label: info.label, kind: info.kind, min: end(row.min), max: end(row.max) }];
  });
}

/** The unit a quantity of `kind` is shown in. */
export function unitOf(kind: string, units: TableUnits): string {
  return units[kind] ?? "1";
}

/** The result summary table as CSV: a row per quantity, its smallest and largest value with the
 * node and the undeformed position of each, in `units`. */
export function summaryCsv(rows: readonly SummaryRow[], units: TableUnits): string {
  const l = units.length;
  const end = (name: string) => [
    `${name} value`,
    `${name} node`,
    ...["x", "y", "z"].map((c) => header(`${name} ${c}`, l)),
  ];
  const out: string[][] = [["quantity", "unit", ...end("smallest"), ...end("largest")]];
  for (const row of rows) {
    const unit = unitOf(row.kind, units);
    const values = (e: TableEnd) => [
      number(fromSi(e.value, unit, row.kind)),
      String(e.node),
      ...e.position.map((p) => number(fromSi(p, l, "length"))),
    ];
    out.push([row.label, unit, ...values(row.min), ...values(row.max)]);
  }
  return csv(out);
}

/** One row of the bodies table: a body's volume (m³), and its mass (kg) and centre of gravity
 * (m) where its material has a density. */
export type BodyRow = { body: number; name: string; volume: number; mass: number | null; centre: readonly number[] | null };

/** The bodies' rows, by ascending tag, with their names; null for a run solved before M21.11. */
export function bodyRows(result: SolveResult, nameOf: (body: number) => string): BodyRow[] | null {
  if (result.bodies === undefined) return null;
  return result.bodies.map((b) => ({
    body: b.body,
    name: nameOf(b.body),
    volume: b.volume,
    mass: b.mass ?? null,
    centre: b.centre ?? null,
  }));
}

/** A centre of gravity as the table shows it: a coordinate under a millionth of the body's size
 * (the cube root of its volume) is round-off, which sums of terms of both signs leave where a body
 * is symmetric about a plane, and is shown as 0 (roundOff.ts; M22.33, ADR-417, before a
 * thousand-millionth). The CSV keeps the solver's values as stored. */
export function centreShown(centre: readonly number[], volume: number): number[] {
  return placeWithoutRoundOff(centre, Math.cbrt(Math.abs(volume)));
}

/** The size of the model a run's places are in, for what is round-off in them (roundOff.ts): the
 * farthest coordinate of any place its summary holds, or the size of its largest body where that is
 * more. The summary holds no box of the model. */
export function placeScale(result: SolveResult): number {
  const ends = [
    ...(result.extremes ?? []).flatMap((row) => [row.min, row.max]),
    result.vonMises?.min,
    result.vonMises?.max,
    result.displacement?.max,
    result.safetyFactor?.min,
    result.temperature?.min,
    result.temperature?.max,
    result.heatFlux?.max,
    result.integrationPoints?.vonMises,
  ];
  const coordinates = ends.flatMap((end) => end?.position ?? []).map(Math.abs);
  const sizes = (result.bodies ?? []).map((b) => Math.cbrt(Math.abs(b.volume)));
  return Math.max(0, ...coordinates, ...sizes);
}

/** The whole model's volume, and its mass and centre of gravity (the bodies' centres weighted by
 * their masses) when every body has a mass; null when there is only one body. */
export function modelTotal(rows: readonly BodyRow[]): Omit<BodyRow, "body" | "name"> | null {
  if (rows.length < 2) return null;
  const volume = rows.reduce((sum, r) => sum + r.volume, 0);
  const weighed = rows.every((r) => r.mass !== null && r.centre !== null);
  if (!weighed) return { volume, mass: null, centre: null };
  const mass = rows.reduce((sum, r) => sum + (r.mass ?? 0), 0);
  const centre = [0, 1, 2].map((c) => rows.reduce((sum, r) => sum + (r.mass ?? 0) * (r.centre?.[c] ?? 0), 0) / mass);
  return { volume, mass, centre };
}

/** A volume in the cube of the length unit: units.json has no volume kind (as the import's
 * preview and Mass properties show one). */
export function volumeIn(cubicMetres: number, lengthUnit: string): number {
  return cubicMetres * fromSi(1, lengthUnit, "length") ** 3;
}

/** The bodies table as CSV: a row per body, then the whole model's where there are two or more;
 * a body without a density has empty mass and centre cells. */
export function bodiesCsv(rows: readonly BodyRow[], units: { length: string; mass: string }): string {
  const l = units.length;
  const out: string[][] = [
    ["body", "name", header("volume", `${l}³`), header("mass", units.mass), ...["x", "y", "z"].map((c) => header(`centre of gravity ${c}`, l))],
  ];
  const cells = (r: Omit<BodyRow, "body" | "name">) => [
    number(volumeIn(r.volume, l)),
    r.mass === null ? "" : number(fromSi(r.mass, units.mass, "mass")),
    ...(r.centre === null ? ["", "", ""] : r.centre.map((p) => number(fromSi(p, l, "length")))),
  ];
  for (const r of rows) out.push([String(r.body), r.name, ...cells(r)]);
  const total = modelTotal(rows);
  if (total !== null) out.push(["all", "whole model", ...cells(total)]);
  return csv(out);
}

/** A modal run's frequency table as CSV: the mode and its frequency in `unit`. */
export function frequenciesCsv(frequencies: readonly number[], unit: string): string {
  return csv([
    ["mode", header("frequency", unit)],
    ...frequencies.map((f, k) => [String(k + 1), number(fromSi(f, unit, "frequency"))]),
  ]);
}

/** One figure of the statistics panel, already in the units it shows: a value (null: none) and,
 * for the smallest and largest, where it is. */
export type StatisticsLine = { name: string; value: number | null; unit: string; at?: readonly number[] | null };

/** The statistics panel's figures as CSV (SPEC 11.3): what they are over, the quantity, then a
 * row per figure with its value, its unit and, for an end, where it is in `lengthUnit`. */
export function statisticsCsv(over: string, quantity: string, lines: readonly StatisticsLine[], lengthUnit: string): string {
  return csv([
    ["over", "quantity", "statistic", "value", "unit", ...["x", "y", "z"].map((c) => header(c, lengthUnit))],
    ...lines.map((line) => [
      over,
      quantity,
      line.name,
      line.value === null ? "" : number(line.value),
      line.unit === "1" ? "" : line.unit,
      ...(line.at == null ? ["", "", ""] : line.at.map(number)),
    ]),
  ]);
}
