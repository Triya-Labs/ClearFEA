// SPDX-License-Identifier: AGPL-3.0-or-later
// The mesh's quality as the Mesh tab's Quality group shows it (SPEC 4.4, 4.11, 13.3; M20.9c,
// ADR-245): each element's metrics and gate rows read from the mesh's quality.bin
// (packages/spec/mesh-quality.md), the elements a view takes (failed, warned, a histogram bin's,
// a saved selection's), each metric's table row with its share outside the limits, and the
// colours elements are drawn in. Every value is the gate's own, measured by the mesh job; nothing
// here measures an element again. Pure.

import type { MeshGateRuleId, MeshMetric, MeshMetricName, MeshQuality } from "@clearfea/spec";
import {
  BODIES_NOT_COUNTED_WORDS,
  heldBodiesSentence,
  meshWarningsHeld,
  WARNED_BODY_SHARE_WORDS,
  WARNED_SHARE_WORDS,
  warnedSharePercent,
} from "@clearfea/spec";
import type { VolumeMesh } from "./section";
import { fromSi } from "../units/convert";

/** The metrics in the order of their codes in quality.bin (the worker's METRICS). */
export const METRIC_CODES: readonly MeshMetricName[] = [
  "jacobian",
  "scaled_jacobian",
  "volume",
  "element_quality",
  "sicn",
  "gamma",
  "aspect",
  "skewness",
  "min_angle",
  "max_angle",
  "shape_factor",
];

/** The gate's rows in the order of their bits in quality.bin (the worker's RULES, SPEC 4.3's order). */
export const ROW_BITS: readonly MeshGateRuleId[] = [
  "jacobian_fail",
  "volume_fail",
  "duplicate_nodes",
  "free_nodes",
  "jacobian_warn",
  "aspect_warn",
  "aspect_hard",
  "min_angle_warn",
  "max_angle_warn",
  "shape_factor_warn",
  "skewness_warn",
];

/** The bits of the rows that block a run. */
const BLOCKING = ROW_BITS.reduce((bits, row, k) => (row.endsWith("_fail") || row.endsWith("_nodes") ? bits | (1 << k) : bits), 0);

/** The bit of a row. */
export const rowBit = (row: MeshGateRuleId): number => 1 << ROW_BITS.indexOf(row);

/** Each element's metrics and gate rows, element `e` being element `e` of mesh.bin. */
export type ElementQuality = {
  count: number;
  /** Bit k set when the element is on row k of ROW_BITS. */
  rows: Uint16Array;
  /** Each metric's value per element; NaN where it is not defined or could not be measured. */
  values: ReadonlyMap<MeshMetricName, Float32Array>;
};

export class MeshQualityError extends Error {}

const MAGIC = "CFMQ";

/**
 * Reads a quality.bin file of version 1. With `elements`, the mesh's element count, a file of
 * another mesh is refused. Throws MeshQualityError with a message for the user.
 */
export function parseMeshQuality(buffer: ArrayBuffer, elements?: number): ElementQuality {
  const broken = (why: string) =>
    new MeshQualityError(`The quality file of this mesh is damaged (${why}). Generate the mesh again; if it happens again, report it as a bug.`);
  if (buffer.byteLength < 16) throw broken("the file is shorter than its header");
  const view = new DataView(buffer);
  if (String.fromCharCode(...new Uint8Array(buffer, 0, 4)) !== MAGIC) throw broken(`it does not start with ${MAGIC}`);
  const version = view.getUint32(4, true);
  if (version !== 1) {
    throw new MeshQualityError(`The quality file is format version ${version}, but this page reads only version 1. Reload the page to get the current one.`);
  }
  const count = view.getUint32(8, true);
  const metrics = view.getUint32(12, true);
  const codesAt = 16;
  const rowsAt = codesAt + 4 * metrics;
  const valuesAt = rowsAt + 2 * count + ((4 - ((2 * count) % 4)) % 4);
  if (buffer.byteLength !== valuesAt + 4 * metrics * count) throw broken(`its ${buffer.byteLength} bytes do not match its header`);
  if (elements !== undefined && elements !== count) throw broken(`it has ${count} elements and the mesh ${elements}`);
  const values = new Map<MeshMetricName, Float32Array>();
  for (let k = 0; k < metrics; k++) {
    const name = METRIC_CODES[view.getUint32(codesAt + 4 * k, true)];
    // A metric of a later version is skipped (mesh-quality.md).
    if (name !== undefined) values.set(name, new Float32Array(buffer, valuesAt + 4 * k * count, count));
  }
  return { count, rows: new Uint16Array(buffer, rowsAt, count), values };
}

/** An element's place in the gate: 0 within every limit, 1 outside a warning limit only, 2 outside a limit that blocks a run. */
export function elementStatus(quality: ElementQuality, element: number): 0 | 1 | 2 {
  const rows = quality.rows[element] ?? 0;
  return rows & BLOCKING ? 2 : rows ? 1 : 0;
}

/** Which elements a view of the gate takes. */
export type GateElements = "failed" | "warned" | "outside";

/** The elements outside a limit that blocks a run (failed), outside a warning limit only (warned), or either. */
export function gateElements(quality: ElementQuality, which: GateElements): number[] {
  const out: number[] = [];
  for (let e = 0; e < quality.count; e++) {
    const status = elementStatus(quality, e);
    if (which === "failed" ? status === 2 : which === "warned" ? status === 1 : status > 0) out.push(e);
  }
  return out;
}

/** The elements on a row of the gate. */
export function rowElements(quality: ElementQuality, row: MeshGateRuleId): number[] {
  const bit = rowBit(row);
  const out: number[] = [];
  for (let e = 0; e < quality.count; e++) if ((quality.rows[e] ?? 0) & bit) out.push(e);
  return out;
}

export type ElementShape = MeshMetric["shape"];

/** Each element's shape: a 20- or 8-node element is a hexahedron, the rest tetrahedra. */
export function shapesOf(mesh: Pick<VolumeMesh, "elementCount" | "start">): ElementShape[] {
  const out: ElementShape[] = [];
  for (let e = 0; e < mesh.elementCount; e++) {
    const nodes = (mesh.start[e + 1] ?? 0) - (mesh.start[e] ?? 0);
    out.push(nodes === 20 || nodes === 8 ? "hexahedron" : "tetrahedron");
  }
  return out;
}

/**
 * The elements of a metric's histogram bin, as the worker bins them: ten bins over the range, a
 * value outside it in the first or last bin, a value that is not a number in none. The file keeps
 * values in single precision, so a value within a hundred-thousandth of a bin's width below an edge is
 * taken as on it, as the worker's double-precision value on the edge was.
 */
export function binElements(
  quality: ElementQuality,
  shapes: readonly ElementShape[],
  metric: Pick<MeshMetric, "metric" | "shape" | "range">,
  bin: number,
): number[] {
  const values = quality.values.get(metric.metric);
  if (values === undefined) return [];
  const [low = 0, high = 1] = metric.range;
  const width = (high - low) / 10;
  const out: number[] = [];
  for (let e = 0; e < quality.count; e++) {
    if (shapes[e] !== metric.shape) continue;
    const value = values[e] ?? Number.NaN;
    if (!Number.isFinite(value)) continue;
    // A value the worker binned on an edge (0.9 of [0, 1] in bin 9) is a hair below it in single
    // precision: a hundred-thousandth of a bin's width puts it back where the summary counted it.
    const k = width > 0 ? Math.min(9, Math.max(0, Math.floor((value - low) / width + 1e-5))) : 0;
    if (k === bin) out.push(e);
  }
  return out;
}

/** How a metric reads: its name, which way is better, its unit and the gate's rows on it. */
export type MetricInfo = {
  label: string;
  higherBetter: boolean;
  /** "angle" in degrees, "volume" in m³ (shown in the project's unit), else none. */
  kind: "ratio" | "angle" | "volume";
  /** Rows that block a run and rows of the warning limits, on this metric. */
  blocking: readonly MeshGateRuleId[];
  warning: readonly MeshGateRuleId[];
};

export const METRICS: Readonly<Record<MeshMetricName, MetricInfo>> = {
  jacobian: { label: "Jacobian ratio", higherBetter: true, kind: "ratio", blocking: ["jacobian_fail"], warning: ["jacobian_warn"] },
  scaled_jacobian: { label: "Scaled Jacobian", higherBetter: true, kind: "ratio", blocking: [], warning: [] },
  volume: { label: "Volume", higherBetter: true, kind: "volume", blocking: ["volume_fail"], warning: [] },
  element_quality: { label: "Element quality", higherBetter: true, kind: "ratio", blocking: [], warning: [] },
  sicn: { label: "SICN", higherBetter: true, kind: "ratio", blocking: [], warning: [] },
  gamma: { label: "Gamma", higherBetter: true, kind: "ratio", blocking: [], warning: [] },
  aspect: { label: "Aspect ratio", higherBetter: false, kind: "ratio", blocking: [], warning: ["aspect_warn", "aspect_hard"] },
  skewness: { label: "Skewness", higherBetter: false, kind: "ratio", blocking: [], warning: ["skewness_warn"] },
  min_angle: { label: "Smallest angle", higherBetter: true, kind: "angle", blocking: [], warning: ["min_angle_warn"] },
  max_angle: { label: "Largest angle", higherBetter: false, kind: "angle", blocking: [], warning: ["max_angle_warn"] },
  shape_factor: { label: "Tet shape factor", higherBetter: true, kind: "ratio", blocking: [], warning: ["shape_factor_warn"] },
};

/** One row of the per-metric table (SPEC 4.4): the summary's statistics and the shares outside the limits. */
export type MetricRow = {
  metric: MeshMetric;
  info: MetricInfo;
  /** Percent of the shape's elements outside a warning limit of this metric, or outside one that blocks a run; null when the metric has no such limit, or the share cannot be told. */
  warned: number | null;
  failed: number | null;
};

/** The elements of a shape on any of the rows. */
function countOn(quality: ElementQuality, shapes: readonly ElementShape[], shape: ElementShape, rows: readonly MeshGateRuleId[]): number {
  const bits = rows.reduce((b, row) => b | rowBit(row), 0);
  let n = 0;
  for (let e = 0; e < quality.count; e++) if (shapes[e] === shape && (quality.rows[e] ?? 0) & bits) n++;
  return n;
}

/**
 * The per-metric table of a mesh's summary, metric by metric in the summary's order. The shares
 * outside the limits come from each element's rows when the quality file is read; without it,
 * from the gate's counts, which cover every shape, so only for a mesh of one shape.
 */
export function metricRows(
  summary: Pick<MeshQuality, "metrics" | "gate">,
  elements: { quality: ElementQuality; shapes: readonly ElementShape[] } | null,
): MetricRow[] {
  const metrics = summary.metrics ?? [];
  const oneShape = new Set(metrics.map((m) => m.shape)).size === 1;
  const gateCount = (rows: readonly MeshGateRuleId[]) => {
    // The gate counts each row; an element on two rows of one metric (aspect above 10 and above 30) is counted on both, so the larger is the elements'.
    const counts = rows.map((row) => summary.gate?.rules.find((r) => r.id === row)?.count ?? 0);
    return Math.max(0, ...counts);
  };
  const share = (rows: readonly MeshGateRuleId[], metric: MeshMetric): number | null => {
    if (rows.length === 0) return null;
    if (elements !== null) return (100 * countOn(elements.quality, elements.shapes, metric.shape, rows)) / metric.count;
    if (!oneShape || summary.gate === undefined) return null;
    return (100 * gateCount(rows)) / metric.count;
  };
  return metrics.map((metric) => {
    const info = METRICS[metric.metric];
    return { metric, info, warned: share(info.warning, metric), failed: share(info.blocking, metric) };
  });
}

/** A share in percent as the table writes it: "0 %", "< 0.01 %", "0.25 %", "12 %". */
export function percentText(share: number | null): string {
  if (share === null) return "–";
  if (share === 0) return "0 %";
  if (share < 0.01) return "< 0.01 %";
  if (share < 10) return `${Number(share.toPrecision(2))} %`;
  return `${Math.round(share)} %`;
}

/** The colours of the gate view, within every limit, outside a warning limit, outside a blocking one. */
export const GATE_PALETTE = ["#adb5bd", "#f59f00", "#e03131"] as const;

/** Each element's coordinate on GATE_PALETTE: 0, 0.5 or 1. */
export function gateCoordinates(quality: ElementQuality): Float32Array {
  const out = new Float32Array(quality.count);
  for (let e = 0; e < quality.count; e++) out[e] = elementStatus(quality, e) / 2;
  return out;
}

/**
 * Each element's coordinate on a colour scale from 0 (best, blue) to 1 (worst, red) for a metric
 * over a range: the summary's histogram range, worse values at the red end whichever way the
 * metric is better. A value that is not a number is NaN: the element is not drawn by that metric.
 */
export function metricCoordinates(quality: ElementQuality, metric: MeshMetricName, range: readonly [number, number]): Float32Array {
  const values = quality.values.get(metric);
  const out = new Float32Array(quality.count).fill(Number.NaN);
  if (values === undefined) return out;
  const [low, high] = range;
  const span = high - low;
  const better = METRICS[metric].higherBetter;
  for (let e = 0; e < quality.count; e++) {
    const value = values[e] ?? Number.NaN;
    if (!Number.isFinite(value)) continue;
    const t = span > 0 ? Math.min(1, Math.max(0, (value - low) / span)) : 0;
    out[e] = better ? 1 - t : t;
  }
  return out;
}

/** The range a metric is coloured over: the summary's histogram range, across its shapes. */
export function colourRange(summary: Pick<MeshQuality, "metrics">, metric: MeshMetricName): [number, number] | null {
  const of = (summary.metrics ?? []).filter((m) => m.metric === metric);
  if (of.length === 0) return null;
  return [Math.min(...of.map((m) => m.range[0] ?? 0)), Math.max(...of.map((m) => m.range[1] ?? 1))];
}

/**
 * How a whole mesh is graded, in words about the mesh (no verdict word: CLAUDE.md). With the mesh's
 * element count and its bodies, a warned mesh's words also give the warned share and say whether a
 * run asks for an acknowledgement, and why: more than a share of the mesh, or of one body, is warned
 * (SPEC 4.3; M20.35, ADR-265; M20.36, ADR-266). A badge, which has no room for it, leaves it out.
 * `labels` names the bodies (bodyLabels); without them, by tag.
 */
export function gateWords(
  gate: MeshQuality["gate"],
  mesh?: { elementCount: number | null; bodies: MeshQuality["bodies"]; labels?: ReadonlyMap<number, string> },
): { level: "clear" | "warned" | "failed" | "unknown"; text: string } {
  if (gate === undefined) return { level: "unknown", text: "This mesh was made before mesh quality was graded. Generate it again to grade it." };
  const n = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "element" : "elements"}`;
  if (gate.verdict === "fail") {
    const nodes = gate.rules.filter((r) => r.unit === "nodes" && r.count > 0).reduce((sum, r) => sum + r.count, 0);
    const parts = [gate.failedElements > 0 ? `${n(gate.failedElements)} outside the limits that block a run` : null, nodes > 0 ? `${nodes} nodes duplicate or free` : null];
    return { level: "failed", text: `${parts.filter((p) => p !== null).join(" and ")}: the mesh cannot be solved.` };
  }
  if (gate.verdict === "warn") {
    const outside = `${n(gate.warnedElements)} outside the warning limits`;
    const elementCount = mesh?.elementCount;
    if (mesh === undefined || elementCount === undefined || elementCount === null || !(elementCount > 0)) return { level: "warned", text: `${outside}.` };
    const share = `${outside}, ${warnedSharePercent(gate.warnedElements, elementCount)} of the mesh`;
    const held = meshWarningsHeld({ gate, bodies: mesh.bodies }, elementCount);
    if (held === null) {
      return {
        level: "warned",
        text: `${share}. A run starts without asking: it asks above ${WARNED_SHARE_WORDS} of the mesh or ${WARNED_BODY_SHARE_WORDS} of one body.`,
      };
    }
    const why = [
      held.bodies.length > 0 ? heldBodiesSentence(held.bodies, mesh.labels) : null,
      held.bodiesUnknown && !held.mesh ? BODIES_NOT_COUNTED_WORDS : null,
    ].filter((w) => w !== null);
    return { level: "warned", text: `${share}. ${why.map((w) => `${w} `).join("")}A run asks you to acknowledge them.` };
  }
  return { level: "clear", text: "No element outside the mesh quality limits." };
}

/** One of a metric's worst elements, across the mesh's shapes. */
export type WorstElement = { element: number; body: number; value: number; shape: ElementShape };

/** A metric's worst elements, worst first: the summary's 25 per shape, merged, at most 25 (SPEC 4.11). */
export function worstElements(summary: Pick<MeshQuality, "metrics"> | null | undefined, metric: MeshMetricName): WorstElement[] {
  const better = METRICS[metric].higherBetter;
  const all = (summary?.metrics ?? [])
    .filter((m) => m.metric === metric)
    .flatMap((m) => m.worst.map((w) => ({ ...w, shape: m.shape })));
  // A value that is not a number is the worst there is: the job writes it so (ADR-232 item 1).
  const badness = (v: number) => (Number.isFinite(v) ? (better ? v : -v) : Number.NEGATIVE_INFINITY);
  return all.sort((a, b) => badness(a.value) - badness(b.value)).slice(0, 25);
}

/** The metric the Worst elements command starts on: the first with an element outside a limit, else the Jacobian ratio. */
export function firstWorstMetric(summary: Pick<MeshQuality, "metrics" | "gate"> | null | undefined): MeshMetricName {
  const outside = new Set((summary?.gate?.rules ?? []).filter((r) => r.unit === "elements" && r.count > 0).map((r) => r.id));
  const names = [...new Set((summary?.metrics ?? []).map((m) => m.metric))];
  const hit = names.find((name) => [...METRICS[name].blocking, ...METRICS[name].warning].some((row) => outside.has(row)));
  return hit ?? names[0] ?? "jacobian";
}

/**
 * A metric's value as the views write it: a ratio to three digits, an angle in degrees, a volume
 * in the cube of the length unit (from the units table's length factor).
 */
export function metricText(metric: MeshMetricName, value: number, lengthUnit: string): string {
  if (!Number.isFinite(value)) return "not a number";
  const short = (v: number) => String(Number(v.toPrecision(3)));
  const kind = METRICS[metric].kind;
  if (kind === "angle") return `${value.toFixed(1)}°`;
  if (kind === "volume") return `${short(value * fromSi(1, lengthUnit, "length") ** 3)} ${lengthUnit}³`;
  return short(value);
}
