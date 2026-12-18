// SPDX-License-Identifier: AGPL-3.0-or-later
// A run of a copied verification case compared with the case's reference values (SPEC 19.6
// "Compare", M21.6, ADR-320): each of the case's checks read from the run's own result files by
// the rules the verification harness reads it by (verification/harness/cases.py: `evaluate`,
// `evaluate_inside`, `reaction`, `frequency_error`, `heat_flow`, `_value`, `_in_frame`; and
// __main__.py's rows), and written as its table writes them, so that a run on the case's own mesh
// gives the numbers the case's page gives for the server's stored run. Pure: the files are read and
// parsed by the panel (CaseComparison.tsx). Numbers only, never a verdict (SPEC 1.6): the case's
// tolerances are not shown or applied here.

import type { RunView, SolveResult } from "@clearfea/spec";
import type { CaseBox, CaseCheck, CaseChecks, CaseFrame, Vec3 } from "../home/caseChecks";
import { fromSi } from "../units/convert";
import type { DisplayMesh } from "../viewer/displayMesh";
import type { ResultFields } from "../viewer/resultFields";

/** Tensor components in fields.bin order (result-fields.md). */
const TENSOR = ["xx", "yy", "zz", "xy", "yz", "zx"] as const;
/** Quantities that are a field of one value per vertex, read as they are. */
const SCALARS = new Set(["vonMises", "safetyFactor", "temperature", "tresca", "maxShear", "equivalentStrain", "stressError"]);
const TENSOR_FIELDS = new Set(["stress", "strain", "mechanicalStrain", "thermalStrain"]);
const AXES = "xyz";

/**
 * Every quantity this web app reads a check by: the keys of the harness's `QUANTITIES`
 * (verification/harness/cases.py), which case-checks.json lists as `quantities`; a test holds the
 * two equal. A quantity outside it is a row that says so, never read as another: the fallbacks below
 * read anything unknown as the displacement.
 */
export const READ_QUANTITIES: ReadonlySet<string> = new Set([
  "frequency",
  ...["x", "y", "z"].map((c) => `modeShape.${c}`),
  "temperature",
  "heatFlux",
  ...["x", "y", "z"].map((c) => `heatFlux.${c}`),
  "heatFlow",
  "vonMises",
  ...TENSOR.map((c) => `stress.${c}`),
  ...["1", "2", "3"].map((k) => `principal.${k}`),
  ...TENSOR.map((c) => `strain.${c}`),
  "safetyFactor",
  "tresca",
  "maxShear",
  "equivalentStrain",
  "stressError",
  ...TENSOR.map((c) => `mechanicalStrain.${c}`),
  ...TENSOR.map((c) => `thermalStrain.${c}`),
  "displacement",
  ...["x", "y", "z", "radial"].map((c) => `displacement.${c}`),
  ...["x", "y", "z"].map((c) => `reaction.${c}`),
  ...["x", "y", "z"].map((c) => `moment.${c}`),
]);

/** One row of the comparison: as the harness's table writes a check's row, without its tolerance. */
export type ComparedRow = {
  name: string;
  /** The reference value in the unit it was entered in. */
  reference: string;
  /** The run's value in that unit and how it was read, or why it could not be. */
  found: string;
  /** The difference in percent, signed, or empty when the value could not be read. */
  difference: string;
  /** True when the value could not be read; `found` then says why. */
  problem: boolean;
};

/** A face of the geometry the run's setup is on, by its tag and bounding box (topology.json). */
export type FaceBox = { tag: number; bbox: readonly number[] };

/** The run's files a comparison reads (CaseComparison.tsx fetches them as filesWanted says). */
export type RunFiles = {
  /** The run's surface (surface.bin). */
  surface: DisplayMesh;
  /** The values on the surface of each result set read, by its number (1 for a run without sets). */
  fields: ReadonlyMap<number, ResultFields>;
  /** For checks inside the body: the mesh's node positions in metres, and the fields wanted at
   * every node of each result set read, by its number. */
  nodes: { positions: Float64Array; fields: ReadonlyMap<number, ResultFields> } | null;
};

/** A check that cannot be read from the run, with the words that say why. */
class Unreadable extends Error {}

type Result = Pick<SolveResult, "reactions" | "frequencies" | "heatFlows" | "resultSets">;

/** Twenty-five digits past a kept digit, exactly a tie: JavaScript's toFixed and toExponential
 * round it away from zero, Python's format to the even digit. */
const TIE = `5${"0".repeat(24)}`;

/** `x.toFixed(places)` for x >= 0, a tie rounded to the even digit as Python rounds it. */
function fixedToEven(x: number, places: number): string {
  const rounded = x.toFixed(places);
  if (places + 25 > 100 || !x.toFixed(places + 25).endsWith(TIE)) return rounded;
  const last = Number(rounded.at(-1));
  return last % 2 === 0 ? rounded : `${rounded.slice(0, -1)}${last - 1}`;
}

/** `x.toExponential(places)` for x > 0, a tie rounded to the even digit as Python rounds it. */
function exponentialToEven(x: number, places: number): string {
  const rounded = x.toExponential(places);
  const longer = x.toExponential(Math.min(100, places + 25));
  if (places + 25 > 100 || !longer.slice(0, longer.indexOf("e")).endsWith(TIE)) return rounded;
  const at = rounded.indexOf("e");
  const last = Number(rounded[at - 1]);
  return last % 2 === 0 ? rounded : `${rounded.slice(0, at - 1)}${last - 1}${rounded.slice(at)}`;
}

/**
 * `value` as Python's `format(value, ".<digits>g")` writes it, which the harness writes values
 * with: fixed notation for exponents from -4 to digits - 1, scientific otherwise with a signed
 * exponent of two digits or more, insignificant zeros and a trailing point left out, and a value
 * exactly halfway rounded to the even digit.
 */
export function pythonG(value: number, digits = 5): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  if (value === 0) return Object.is(value, -0) ? "-0" : "0";
  const sign = value < 0 ? "-" : "";
  const x = Math.abs(value);
  const scientific = exponentialToEven(x, digits - 1);
  const at = scientific.indexOf("e");
  const exponent = Number(scientific.slice(at + 1));
  const strip = (text: string) => (text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text);
  if (exponent >= -4 && exponent < digits) return `${sign}${strip(fixedToEven(x, digits - 1 - exponent))}`;
  const size = String(Math.abs(exponent)).padStart(2, "0");
  return `${sign}${strip(scientific.slice(0, at))}e${exponent < 0 ? "-" : "+"}${size}`;
}

/** Python's `format(value, "+.<places>f")`: always signed, a negative zero with its minus, a tie to the even digit. */
export function signedFixed(value: number, places: number): string {
  const negative = value < 0 || Object.is(value, -0);
  return `${negative ? "-" : "+"}${fixedToEven(Math.abs(value), places)}`;
}

/** A value in SI written in the unit the check's reference was entered in (the harness's `_shown`). */
export function shownIn(value: number, check: Pick<CaseCheck, "unit" | "kind">): string {
  return `${pythonG(fromSi(value, check.unit, check.kind))} ${check.unit}`;
}

/** The name of the run's field a check's quantity is read from (the harness's `field_of`). */
export function fieldOf(check: Pick<CaseCheck, "quantity" | "mode" | "components">): string {
  const [field = "", part] = check.quantity.split(".");
  if (check.components !== undefined) return field;
  if (field === "modeShape") return `mode${check.mode ?? 1}`;
  if (SCALARS.has(check.quantity)) return check.quantity;
  if (field === "heatFlux" || TENSOR_FIELDS.has(field)) return field;
  if (field === "principal" && part !== undefined) return "principalStress";
  return "displacement";
}

/** How a check is read: the order of the harness's own branches. */
function readBy(check: CaseCheck): "frequency" | "heatFlow" | "reaction" | "inside" | "face" {
  if (check.quantity === "frequency") return "frequency";
  if (check.load !== undefined) return "heatFlow";
  if (check.support !== undefined) return "reaction";
  return check.inside === true ? "inside" : "face";
}

/** The number of the result set a check reads (1 for a check of a run without load cases). */
function setNumber(result: Result, check: CaseCheck): number {
  if (check.set === undefined) return 1;
  const found = (result.resultSets ?? []).find((s) => s.id === check.set);
  if (found === undefined) {
    throw new Unreadable(
      `This run has no result set ${check.set}, which the check reads: its load cases or combinations are not the case's.`,
    );
  }
  return found.set;
}

/** The summary a check reads: the run's, or its result set's. */
function resultOf(result: Result, check: CaseCheck): Result {
  if (check.set === undefined) return result;
  const found = (result.resultSets ?? []).find((s) => s.id === check.set);
  if (found === undefined) {
    throw new Unreadable(
      `This run has no result set ${check.set}, which the check reads: its load cases or combinations are not the case's.`,
    );
  }
  return found.result;
}

/** The files a comparison of this run reads: each result set's surface values, and the fields at
 * every node of the result sets that checks inside the body read. */
export function filesWanted(checks: CaseChecks, run: Pick<RunView, "result">): { sets: number[]; nodeFields: { set: number; field: string }[] } {
  const result: Result = run.result ?? {};
  const sets = new Set<number>();
  const nodeFields = new Map<string, { set: number; field: string }>();
  for (const check of checks.checks) {
    const by = readBy(check);
    if (by !== "face" && by !== "inside") continue;
    let set: number;
    try {
      set = setNumber(result, check);
    } catch {
      continue;
    }
    if (by === "face") sets.add(set);
    else nodeFields.set(`${set} ${fieldOf(check)}`, { set, field: fieldOf(check) });
  }
  return { sets: [...sets].sort((a, b) => a - b), nodeFields: [...nodeFields.values()] };
}

/** The faces of the case named on the geometry: name -> the tag of the one face whose bounding box
 * is the name's box, within the case's slack (the harness's `name_faces`), or the words that say
 * why there is none. */
export function nameFaces(checks: CaseChecks, faces: readonly FaceBox[]): Map<string, number | string> {
  const named = new Map<string, number | string>();
  for (const [name, box] of Object.entries(checks.faces)) {
    const found = faces.filter(
      (face) =>
        face.bbox.length === 6 &&
        [0, 1, 2].every((i) => Math.abs((face.bbox[i] as number) - (box.min[i] as number)) <= checks.faceSlack) &&
        [0, 1, 2].every((i) => Math.abs((face.bbox[3 + i] as number) - (box.max[i] as number)) <= checks.faceSlack),
    );
    named.set(
      name,
      found.length === 1
        ? (found[0] as FaceBox).tag
        : found.length === 0
          ? `No face of this geometry is where the case's face ${name} is, so the check cannot be read: the geometry or its preparation is not the case's.`
          : `${found.length} faces of this geometry are where the case's face ${name} is, so the check cannot be read: the geometry or its preparation is not the case's.`,
    );
  }
  return named;
}

function holds(box: CaseBox, p: Vec3, slack: number): boolean {
  return [0, 1, 2].every((i) => {
    const at = p[i] as number;
    return (box.min[i] as number) - slack <= at && at <= (box.max[i] as number) + slack;
  });
}

function cross(u: Vec3, v: Vec3): Vec3 {
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

/** The frame's unit directions at point p as rows (the harness's `Components.rows`). */
function rows(frame: CaseFrame, p: Vec3): readonly [Vec3, Vec3, Vec3] {
  const [x, y, z] = frame.axes;
  if (frame.kind === "cartesian") return [x, y, z];
  const d: Vec3 = [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]];
  const along = 0 + d[0] * z[0] + d[1] * z[1] + d[2] * z[2];
  const r0: Vec3 = [d[0] - along * z[0], d[1] - along * z[1], d[2] - along * z[2]];
  const n = Math.sqrt(0 + r0[0] * r0[0] + r0[1] * r0[1] + r0[2] * r0[2]);
  if (n === 0) throw new Unreadable("A check in cylindrical components reads a point on the system's axis, where they have no direction.");
  const r: Vec3 = [r0[0] / n, r0[1] / n, r0[2] / n];
  return [r, cross(z, r), z];
}

/** One field's components at vertex (or node) v. */
function at(fields: ResultFields, name: string, v: number): number[] {
  const field = fields.fields.get(name);
  if (field === undefined) throw new Error(`missing field ${name}`);
  const out: number[] = [];
  for (let c = 0; c < field.components; c++) out.push(field.values[v * field.components + c] as number);
  return out;
}

/** The check's quantity at point p from vertex (or node) v's values (the harness's `_value`). */
function valueAt(check: CaseCheck, p: Vec3, fields: ResultFields, v: number): number {
  const [field = "", part = ""] = check.quantity.split(".");
  if (check.components !== undefined) {
    const values = at(fields, field, v);
    const frame = rows(check.components, p);
    if (values.length === 3) {
      const q = frame[AXES.indexOf(part)] as Vec3;
      return 0 + q[0] * (values[0] as number) + q[1] * (values[1] as number) + q[2] * (values[2] as number);
    }
    const [xx, yy, zz, xy, yz, zx] = values as [number, number, number, number, number, number];
    const t = [
      [xx, xy, zx],
      [xy, yy, yz],
      [zx, yz, zz],
    ];
    const a = frame[AXES.indexOf(part[0] ?? "")] as Vec3;
    const b = frame[AXES.indexOf(part[1] ?? "")] as Vec3;
    let sum = 0;
    for (let k = 0; k < 3; k++) for (let m = 0; m < 3; m++) sum += (a[k] as number) * (t[k]?.[m] as number) * (b[m] as number);
    return sum;
  }
  if (field === "modeShape") return at(fields, `mode${check.mode ?? 1}`, v)[AXES.indexOf(part)] as number;
  if (SCALARS.has(check.quantity)) return at(fields, check.quantity, v)[0] as number;
  if (field === "heatFlux") {
    const q = at(fields, "heatFlux", v);
    return part === "" ? Math.sqrt(q.reduce((s, c) => s + c * c, 0)) : (q[AXES.indexOf(part)] as number);
  }
  if (TENSOR_FIELDS.has(field)) return at(fields, field, v)[TENSOR.indexOf(part as (typeof TENSOR)[number])] as number;
  if (field === "principal") return at(fields, "principalStress", v)[Number(part) - 1] as number;
  const u = at(fields, "displacement", v);
  if (check.quantity === "displacement") return Math.sqrt(u.reduce((s, c) => s + c * c, 0));
  if (check.quantity === "displacement.radial") {
    const r = Math.hypot(p[0], p[1]);
    return ((u[0] as number) * p[0] + (u[1] as number) * p[1]) / r;
  }
  return u[AXES.indexOf(part)] as number;
}

/** Raise Unreadable when the values hold no field for the check's quantity (the harness's `_held`). */
function held(check: CaseCheck, fields: ResultFields | undefined): ResultFields {
  const name = fieldOf(check);
  if (fields === undefined || !fields.fields.has(name)) {
    throw new Unreadable(
      `This run's result has no ${name} field, so ${check.quantity} cannot be read from it: its analysis or output requests are not the case's.`,
    );
  }
  return fields;
}

/** The mean as the harness takes it: Python's sum() of floats (3.12 on, Neumaier's compensated
 * sum) over the count, so that a mean is the harness's to the last bit, and the sign of a
 * difference of nearly nothing ("+0.00 %" or "-0.00 %") is the case page's. */
function mean(values: number[]): number {
  let sum = 0;
  let compensation = 0;
  for (const x of values) {
    const t = sum + x;
    compensation += Math.abs(sum) >= Math.abs(x) ? sum - t + x : x - t + sum;
    sum = t;
  }
  if (compensation !== 0 && Number.isFinite(compensation)) sum += compensation;
  return sum / values.length;
}

/** The mean of the check's quantity over the surface vertices of its face inside its box (`evaluate`). */
function onFace(check: CaseCheck, files: RunFiles, fields: ResultFields | undefined, tags: Map<string, number | string>, slack: number) {
  const tag = tags.get(check.face ?? "");
  if (typeof tag === "string") throw new Unreadable(tag);
  if (tag === undefined) throw new Unreadable(`The case names no face ${check.face ?? ""}.`);
  const values: number[] = [];
  const read = held(check, fields);
  const positions = files.surface.positions;
  for (const face of files.surface.faces) {
    if (face.tag !== tag) continue;
    for (let v = face.firstVertex; v < face.firstVertex + face.vertexCount; v++) {
      const p: Vec3 = [positions[3 * v] as number, positions[3 * v + 1] as number, positions[3 * v + 2] as number];
      if (check.box === undefined || holds(check.box, p, slack)) values.push(valueAt(check, p, read, v));
    }
  }
  if (values.length === 0) throw new Unreadable(`No surface vertex of the face ${check.face ?? ""} lies in the check's box.`);
  return { value: mean(values), where: `${values.length} vertices` };
}

/** The mean of the check's quantity over the mesh nodes inside its box (`evaluate_inside`). */
function insideBox(check: CaseCheck, nodes: RunFiles["nodes"], set: number, slack: number) {
  const read = held(check, nodes?.fields.get(set));
  const box = check.box;
  if (nodes === null || box === undefined) throw new Unreadable("The check reads the mesh's nodes inside a box, which this run has not given.");
  const values: number[] = [];
  const positions = nodes.positions;
  for (let n = 0; 3 * n < positions.length; n++) {
    const p: Vec3 = [positions[3 * n] as number, positions[3 * n + 1] as number, positions[3 * n + 2] as number];
    if (holds(box, p, slack)) values.push(valueAt(check, p, read, n));
  }
  if (values.length === 0) throw new Unreadable("No mesh node lies in the check's box.");
  return { value: mean(values), where: `${values.length} nodes inside` };
}

/** A measured row: the value, its difference from the reference and where it was read (`measured_row`). */
function measured(check: CaseCheck, value: number, where: string): ComparedRow {
  // A value that is not a number (a radial component read on the axis, a field the solver left
  // empty) is said, not shown as "nan" against the reference.
  if (!Number.isFinite(value)) throw new Unreadable(`This run's value for the check, read at ${where}, is not a number.`);
  const difference = check.reference === 0 ? "" : `${signedFixed(100 * (value / check.reference - 1), 2)} %`;
  return { name: check.name, reference: shownIn(check.reference, check), found: `${shownIn(value, check)} (${where})`, difference, problem: false };
}

function compareOne(check: CaseCheck, result: Result, files: RunFiles, tags: Map<string, number | string>, slack: number): ComparedRow {
  if (!READ_QUANTITIES.has(check.quantity)) {
    throw new Unreadable(`This web app does not read ${check.quantity}, so the check cannot be read here: reload the page for the current web app.`);
  }
  const by = readBy(check);
  const read = resultOf(result, check);
  if (by === "frequency") {
    const mode = check.mode ?? 1;
    const frequencies = read.frequencies ?? [];
    const wanted = Math.max(mode, check.relativeTo ?? 0);
    if (frequencies.length < wanted) throw new Unreadable(`This run found ${frequencies.length} modes; the check needs ${wanted}.`);
    const value = frequencies[mode - 1] as number;
    const against = check.relativeTo === undefined ? "" : ` of mode ${check.relativeTo}`;
    const error =
      check.relativeTo === undefined ? value / check.reference - 1 : (value - check.reference) / (frequencies[check.relativeTo - 1] as number);
    return {
      name: check.name,
      reference: shownIn(check.reference, check),
      found: `${shownIn(value, check)} (mode ${mode})`,
      difference: `${signedFixed(100 * error, 4)} %${against}`,
      problem: false,
    };
  }
  if (by === "heatFlow") {
    const found = (read.heatFlows ?? []).filter((f) => f.loadId === check.load);
    if (found.length !== 1) throw new Unreadable(`This run's result has no heat flow for the load ${check.load ?? ""}, which the check reads.`);
    return measured(check, (found[0] as { heat: number }).heat, `load ${check.load ?? ""}`);
  }
  if (by === "reaction") {
    const found = (read.reactions ?? []).filter((r) => r.supportId === check.support);
    if (found.length !== 1) throw new Unreadable(`This run's result has no reaction at the support ${check.support ?? ""}, which the check reads.`);
    const reaction = found[0] as NonNullable<SolveResult["reactions"]>[number];
    const moment = check.quantity.startsWith("moment.");
    const vector = moment ? reaction.moment : reaction.force;
    if (vector == null) throw new Unreadable(`This run's result has no reaction moment at the support ${check.support ?? ""}.`);
    return measured(check, vector[AXES.indexOf(check.quantity.slice(-1))] as number, `support ${check.support ?? ""}`);
  }
  const set = setNumber(result, check);
  const reading = by === "inside" ? insideBox(check, files.nodes, set, slack) : onFace(check, files, files.fields.get(set), tags, slack);
  return measured(check, reading.value, reading.where);
}

/**
 * Every check of the case read from the run: its reference value, the run's value and the
 * difference, each as the harness writes it. A check the run cannot give (a setup changed so that
 * the run lacks the support, load, result set, field or face it reads) says why in place of its
 * value, and the others are still read.
 */
export function compareRun(checks: CaseChecks, faces: readonly FaceBox[], run: Pick<RunView, "result">, files: RunFiles): ComparedRow[] {
  const result: Result = run.result ?? {};
  const tags = nameFaces(checks, faces);
  return checks.checks.map((check) => {
    try {
      return compareOne(check, result, files, tags, checks.boxSlack);
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      return { name: check.name, reference: shownIn(check.reference, check), found: error.message, difference: "", problem: true };
    }
  });
}
