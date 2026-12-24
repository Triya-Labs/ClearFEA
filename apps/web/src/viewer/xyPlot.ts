// SPDX-License-Identifier: AGPL-3.0-or-later
// The XY plot (SPEC 11.3; M21.5, ADR-319): a result value at a probe, a face statistic or a
// support's reaction, against load case (each result set of a run of load cases, M21.4) or mode
// number (a modal run's modes), several curves on one plot. Pure: the viewer hands it each set's
// or mode's values on the run's surface and each set's summary, and it gives back each curve's
// value at each point of the axis, worked out exactly as the probe, the Statistics panel and the
// Run panel's reactions work them out for the set or mode shown, so that a curve's point equals
// what those show there.

import type { ResultComponents, ResultFrame, RunView, SolveResult } from "@clearfea/spec";
import { fromSi } from "../units/convert";
import { surfaceStatistics } from "./integrals";
import { frameValues, isDirected, isModalRun, QUANTITIES, type Quantity, quantityValues, type ResultFields } from "./resultFields";
import { placeWithoutRoundOff } from "./roundOff";

/** At most this many curves on one plot: one for each colour of the plot's palette, never a ninth made up. */
export const MAX_CURVES = 8;

/** One point of the axis: a result set of a run of load cases, or a mode of a modal run. */
export type XyPoint = {
  /** The set's number from 1 (fields.bin, fields-2.bin, ...), or the mode's from 1. */
  key: number;
  /** The load case's or combination's name, or the mode's number. */
  name: string;
  /** A result set's kind; absent for a mode. */
  kind?: "loadCase" | "combination";
  /** A mode's natural frequency in hertz; absent for a result set. */
  frequency?: number;
};

/** What the plot's values are drawn against: the run's result sets, or its modes. */
export type XyAxis = { kind: "sets" | "modes"; points: XyPoint[] };

/** Why a run has no XY plot: it has one result, not one per load case or mode. */
export const NO_AXIS =
  "An XY plot draws values against load case or mode number, and this run has one result. Put the loads of a linear static setup into load cases, or run a modal analysis, to plot one.";

/** The axis of a run's XY plot: its result sets in the setup's order (load cases, then combinations), or its modes; or why it has none. */
export function xyAxisOf(run: Pick<RunView, "spec" | "result">): XyAxis | string {
  const result = run.result;
  if (result == null) return NO_AXIS;
  const sets = result.resultSets ?? [];
  if (sets.length > 0) return { kind: "sets", points: sets.map((s) => ({ key: s.set, name: s.name, kind: s.kind })) };
  const frequencies = result.frequencies ?? [];
  if (isModalRun(run) && frequencies.length > 0) {
    return { kind: "modes", points: frequencies.map((frequency, k) => ({ key: k + 1, name: String(k + 1), frequency })) };
  }
  return NO_AXIS;
}

/** A statistic of a face, as the Statistics panel gives it over one face (M21.11). */
export type XyStatistic = "max" | "min" | "mean" | "integral";
/** A part of a support's reaction: a component or the size of its force or of its moment. */
export type XyReactionPart = "fx" | "fy" | "fz" | "f" | "mx" | "my" | "mz" | "m";

export const STATISTICS: Readonly<Record<XyStatistic, string>> = {
  max: "largest",
  min: "smallest",
  mean: "mean",
  integral: "integral",
};

export const REACTION_PARTS: Readonly<Record<XyReactionPart, string>> = {
  fx: "reaction force x",
  fy: "reaction force y",
  fz: "reaction force z",
  f: "reaction force magnitude",
  mx: "reaction moment x",
  my: "reaction moment y",
  mz: "reaction moment z",
  m: "reaction moment magnitude",
};

/** Where a curve's values come from. A probe is a node of the run's surface, kept with its undeformed position in metres. */
export type XySource =
  | { kind: "probe"; vertex: number; position: readonly [number, number, number] }
  | { kind: "face"; face: number; statistic: XyStatistic }
  | { kind: "reaction"; support: string; part: XyReactionPart };

/**
 * One curve: its source and, at a probe or over a face, the quantity it plots, in the components
 * it was shown in when the curve was made (null for the global axes) and under the legend's name
 * for it then. A reaction has no quantity: its force or moment is the run's own.
 */
export type XyCurve = {
  id: number;
  source: XySource;
  quantity: Quantity | null;
  components: ResultComponents | null;
  quantityLabel: string;
};

/** The kind of a curve's values, which every curve of one plot shares: one plot has one value axis. */
export function curveKind(curve: Pick<XyCurve, "source" | "quantity">): string {
  if (curve.source.kind === "reaction") return curve.source.part.startsWith("f") ? "force" : "moment";
  const kind = curve.quantity === null ? "ratio" : QUANTITIES[curve.quantity].kind;
  return curve.source.kind === "face" && curve.source.statistic === "integral" ? `${kind}·area` : kind;
}

/** What a kind is called on the value axis and in a refusal. */
export function kindWord(kind: string): string {
  const [base = kind, area] = kind.split("·");
  const words: Record<string, string> = {
    length: "lengths",
    pressure: "stresses",
    strain: "strains",
    ratio: "ratios",
    fraction: "fractions",
    temperature: "temperatures",
    heatFlux: "heat fluxes",
    force: "forces",
    moment: "moments",
  };
  const word = words[base] ?? base;
  return area === undefined ? word : `integrals of ${word} over an area`;
}

/** The display unit of a curve's values: its kind's, or for an integral over a face its kind's times the length unit squared, as the Statistics panel writes it. */
export function curveUnit(curve: Pick<XyCurve, "source" | "quantity">, units: Readonly<Record<string, string>>, lengthUnit: string): string {
  const kind = curveKind(curve);
  const [base = kind, area] = kind.split("·");
  const unit = units[base] ?? (base === "ratio" ? "1" : "");
  if (area === undefined) return unit;
  return unit === "1" || unit === "" ? `${lengthUnit}²` : `${unit}·${lengthUnit}²`;
}

/** The curve's name in the legend, the table and the CSV file. */
export function curveLabel(curve: XyCurve, supportName: (id: string) => string, lengthUnit: string): string {
  const { source } = curve;
  if (source.kind === "reaction") return `${supportName(source.support)}, ${REACTION_PARTS[source.part]}`;
  if (source.kind === "face") {
    const over = source.statistic === "max" || source.statistic === "min" ? "on" : "over";
    return `${curve.quantityLabel}, ${STATISTICS[source.statistic]} ${over} face ${source.face}`;
  }
  const size = Math.max(...source.position.map(Math.abs));
  const at = placeWithoutRoundOff(source.position, size).map((c) => String(Number(fromSi(c, lengthUnit, "length").toPrecision(4)))).join(", ");
  return `${curve.quantityLabel} at (${at}) ${lengthUnit}`;
}

/** The components a curve is shown in, as the viewer's localOf gives them: the frame, or null for the global axes. */
export type XyFrame = { frame: ResultFrame } | null;

/**
 * A quantity's value at every vertex of the run's surface from one set's or mode's fields, worked
 * out as the result view's contour works it out (contourOf): a component of its field, in the
 * frame given at the undeformed positions `rest` for a directed quantity; null when the fields
 * have none of it.
 */
export function surfaceValues(fields: ResultFields, quantity: Quantity, frame: XyFrame, rest: Float32Array, size: number): Float32Array | null {
  const { field: name, components, component } = QUANTITIES[quantity];
  const field = fields.fields.get(name);
  if (field === undefined || field.components !== components) return null;
  return frame !== null && isDirected(quantity) ? frameValues(field, component, rest, frame.frame, size) : quantityValues(field, component);
}

/** A curve's value at one point of the axis, in SI; for an integral over a face, its mean in SI and the face's area in m², as the Statistics panel keeps them. */
export type XyValue = { value: number; area?: number };

/** The run's surface: undeformed vertex positions in metres, its triangles, and where each face's triangles are. */
export type XySurface = {
  positions: Float32Array;
  indices: ArrayLike<number>;
  faces: readonly { tag: number; firstTriangle: number; triangleCount: number }[];
};

/**
 * A curve's value at one point of the axis: from the point's values on the surface at a probe or
 * over a face (`values`, the curve's quantity at every vertex, null when the point's fields have
 * none of it), from its summary for a reaction. Null where the point has no value.
 */
export function curveValue(
  curve: XyCurve,
  values: Float32Array | null,
  result: Pick<SolveResult, "reactions"> | null,
  surface: XySurface,
): XyValue | null {
  const { source } = curve;
  if (source.kind === "reaction") {
    const reaction = result?.reactions?.find((r) => r.supportId === source.support);
    if (reaction === undefined) return null;
    const vector = source.part.startsWith("f") ? reaction.force : reaction.moment;
    if (vector === undefined) return null;
    const [x = 0, y = 0, z = 0] = vector;
    const value = { fx: x, fy: y, fz: z, f: Math.hypot(x, y, z), mx: x, my: y, mz: z, m: Math.hypot(x, y, z) }[source.part];
    return { value };
  }
  if (values === null) return null;
  if (source.kind === "probe") {
    const value = values[source.vertex];
    return value === undefined ? null : { value };
  }
  const face = surface.faces.find((f) => f.tag === source.face);
  if (face === undefined) return null;
  const statistics = surfaceStatistics(surface.positions, surface.indices, face.firstTriangle, face.triangleCount, values);
  if (statistics === null) return null;
  if (source.statistic === "max") return { value: statistics.max.value };
  if (source.statistic === "min") return { value: statistics.min.value };
  if (source.statistic === "mean") return statistics.mean === null ? null : { value: statistics.mean };
  return { value: statistics.mean ?? 0, area: statistics.size };
}

/** A curve's value in its display unit (curveUnit): an integral as the Statistics panel works it out, the mean in its unit times the area in the length unit squared. */
export function shownValue(curve: Pick<XyCurve, "source" | "quantity">, value: XyValue, units: Readonly<Record<string, string>>, lengthUnit: string): number {
  const kind = curveKind(curve);
  const [base = kind] = kind.split("·");
  const unit = units[base] ?? (base === "ratio" ? "1" : "");
  // A kind the result units leave out is shown in SI, as stored.
  const shown = unit === "" ? value.value : fromSi(value.value, unit, base);
  return value.area === undefined ? shown : shown * value.area * fromSi(1, lengthUnit, "length") ** 2;
}

/**
 * The size of a curve's values, in its display unit, under a millionth of which one is round-off and
 * drawn as 0 (roundOff.ts; M22.33, ADR-417): for a reaction the largest force or moment scale of its
 * points' balances, since a support that takes nothing along x has nothing but round-off there; for
 * any other curve, and a run without a balance, its own largest value.
 */
export function curveScale(
  curve: Pick<XyCurve, "source" | "quantity">,
  values: readonly (number | null | undefined)[],
  results: readonly (Pick<SolveResult, "balance"> | null)[],
  units: Readonly<Record<string, string>>,
): number {
  const own = Math.max(0, ...values.map((v) => Math.abs(v ?? 0)));
  if (curve.source.kind !== "reaction") return own;
  const kind = curveKind(curve);
  const scales = results.map((r) => (kind === "force" ? r?.balance?.forceScale : r?.balance?.momentScale) ?? 0);
  const unit = units[kind] ?? "";
  const largest = Math.max(0, ...scales);
  return Math.max(own, unit === "" ? largest : fromSi(largest, unit, kind));
}

/** The fields.bin fields the curves at probes and over faces read, which each result set's file is read for. */
export function fieldsWanted(curves: readonly Pick<XyCurve, "source" | "quantity">[]): string[] {
  const names = new Set<string>();
  for (const curve of curves) if (curve.source.kind !== "reaction" && curve.quantity !== null) names.add(QUANTITIES[curve.quantity].field);
  return [...names].sort();
}

/**
 * Why a curve cannot join the plot, or null: the plot holds MAX_CURVES already, it holds the same
 * curve, or its curves are of another kind, since one plot has one value axis.
 */
export function addProblem(curves: readonly XyCurve[], next: Pick<XyCurve, "source" | "quantity" | "components">): string | null {
  if (curves.length >= MAX_CURVES) return `A plot holds ${MAX_CURVES} curves at most. Remove one to add another.`;
  const same = curves.some(
    (c) => JSON.stringify([c.source, c.quantity, c.components]) === JSON.stringify([next.source, next.quantity, next.components]),
  );
  if (same) return "The plot has this curve already.";
  const first = curves[0];
  if (first !== undefined && curveKind(first) !== curveKind(next)) {
    return `Curves on one plot share one value axis: this plot shows ${kindWord(curveKind(first))}, and this curve ${kindWord(curveKind(next))}. Remove the plot's curves to plot it.`;
  }
  return null;
}

/**
 * The value axis's ticks: rounded values 1, 2 or 5 times a power of ten apart, about four steps,
 * from at or below the smallest value to at or above the largest. Round-off about zero (a
 * reaction of 1e-5 N beside one of 3,000 N) counts as zero, so the axis starts at 0 rather than
 * at a step below it; a single value gets a step either side.
 */
export function niceTicks(smallest: number, largest: number): number[] {
  const size = Math.max(Math.abs(smallest), Math.abs(largest));
  let lo = Math.abs(smallest) <= size * 1e-6 ? 0 : smallest;
  let hi = Math.abs(largest) <= size * 1e-6 ? 0 : largest;
  if (hi - lo <= size * 1e-9) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const rough = (hi - lo) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough * (1 - 1e-9)) ?? 10 * power;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const ticks: number[] = [];
  for (let k = first; k <= last; k++) ticks.push(Number((k * step).toPrecision(12)));
  return ticks;
}
