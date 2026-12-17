// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A setup carried onto a preparation that scales the model (M20.55, ADR-311; SPEC 3.3's warning
 * that scaling can invalidate the setup). A scale step multiplies every length of the model about
 * the origin (ADR-306), and the mapping report follows every body, face and edge by its tag, but a
 * value typed into the setup is a number: carried unchanged, a remote load's point or a free
 * surface typed on a model read in the wrong unit stays where it was typed, and the run is wrong by
 * a large factor with every reference matched (second reading of M20.14: a moment 11 times too
 * large, a base reaction 62 times).
 *
 * So, when a report across a scale is accepted, the setup's values are sorted three ways:
 * - places on the model are scaled with it: a remote load's point, a free surface's point, a point
 *   on a centrifugal load's axis, the vertices a force acts on, a coordinate system's origin, a
 *   classification line's ends, a local size's vertices and a region's centre, radius and extents;
 * - sizes that follow the model are scaled with it, and the report says so: each mesh's element
 *   size and minimum size, each local size and each region's element size;
 * - what cannot be scaled safely is kept as typed and recorded in the setup's `scaledSetup`: a
 *   prescribed displacement (a motion, or a gap to close on the model as it was seen) and a formula
 *   in x, y and z (its coefficients are physics, its positions the model's, in one expression).
 *   Each asks for an acknowledgement before a run while it is still exactly the value carried.
 * Every other value is a physical quantity whose number does not depend on the model's size
 * (pressures, forces, moments, loads per length, accelerations, densities, stiffnesses, thermal
 * loads, materials) and keeps its number without a word. The bonds' detection tolerance is not
 * carried at all: the setup takes the new preparation's own candidates (remap.ts).
 *
 * Pure: the API applies it when a report is accepted, the browser shows the same lists before.
 */

import { readFormula } from "./formula";
import type { FormulaNode } from "./formula";
import type { AxisPoint, Formula, MeshSettings, Quantity, SimulationSpec, Support } from "./generated/simulation";
import { loadsTaken, namedMeshes, solvesStress, temperaturesByFormula } from "./simulation";

/** A factor this close to 1 is no scale: nothing is scaled or recorded. */
const SAME = 1e-9;

/** A typed value: one length, or a point (or a box's three lengths), each component null until entered. */
export type TypedLength = Quantity | AxisPoint;

/** A value scaled with the model, as it was and as it becomes. */
export interface ScaledValue {
  key: string;
  /** The item's name as the user named it (a load's, a mesh's, a region's). */
  name: string;
  /** Which of its values, in words: "its point", "its element size". */
  what: string;
  /** place: a position or extent on the model; size: an element size that follows the model. */
  kind: "place" | "size";
  was: TypedLength;
  becomes: TypedLength;
}

/** A value kept as typed: it cannot be scaled safely, so it is checked before a run. */
export interface KeptValue {
  key: string;
  name: string;
  what: string;
  /** Every length of the model is this many times what it was when the value was typed. */
  factor: number;
  /** As it was carried: a support's x, y and z components, or the formula. */
  value: Record<string, unknown>;
}

/** What scaling a setup does: the setup as it becomes, and the two lists the report shows. */
export interface ScaledSetup {
  spec: SimulationSpec;
  scaled: ScaledValue[];
  kept: KeptValue[];
}

/**
 * The factor a preparation's scale steps multiply the model by against its geometry's import, 1
 * for a recipe without one (or a first preparation, whose recipe is null).
 */
export function recipeScale(recipe: unknown): number {
  const steps = (recipe as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(steps)) return 1;
  return steps.reduce((factor: number, step: unknown) => {
    const s = step as { kind?: unknown; factor?: unknown };
    return s.kind === "scale" && typeof s.factor === "number" ? factor * s.factor : factor;
  }, 1);
}

/** True when a factor scales nothing. */
export function isNoScale(factor: number): boolean {
  return Math.abs(factor - 1) <= SAME;
}

/**
 * value × factor with the noise of the product's last bits taken off (0.1 × 25.4 is 2.54, and
 * 2540 × (1/25.4) is 100): the shortest number within 1e-13 of it, so a scale and its inverse give
 * the number typed back.
 */
export function scaledNumber(value: number, factor: number): number {
  const exact = value * factor;
  if (exact === 0 || !Number.isFinite(exact)) return exact;
  for (let digits = 1; digits <= 15; digits++) {
    const short = Number(exact.toPrecision(digits));
    if (Math.abs(short - exact) <= 1e-13 * Math.abs(exact)) return short;
  }
  return exact;
}

function scaledQuantity(q: Quantity, factor: number): Quantity {
  return { value: scaledNumber(q.value, factor), unit: q.unit };
}

function scaledPoint(p: AxisPoint, factor: number): AxisPoint {
  const one = (q: Quantity | null) => (q === null ? null : scaledQuantity(q, factor));
  return { x: one(p.x), y: one(p.y), z: one(p.z) };
}

function entered(p: AxisPoint): boolean {
  return p.x !== null || p.y !== null || p.z !== null;
}

/** True when the formula's value depends on where it is read: it names x, y or z (or does not read). */
function namesPosition(formula: Formula): boolean {
  if (formula.expression.trim() === "") return false;
  const uses = (node: FormulaNode): boolean => {
    switch (node.kind) {
      case "variable":
        return true;
      case "number":
        return false;
      case "negate":
        return uses(node.inner);
      case "binary":
        return uses(node.a) || uses(node.b);
      case "call":
        return node.arguments.some(uses);
    }
  };
  try {
    return uses(readFormula(formula.expression).tree);
  } catch {
    // A formula that does not read cannot be run either; kept, so its check says both.
    return true;
  }
}

/** True when a prescribed displacement moves something: a component other than free, empty or zero. */
function displaces(support: Extract<Support, { type: "displacement" }>): boolean {
  return [support.x, support.y, support.z].some((c) => c !== null && c !== "free" && c.value !== 0);
}

/** JSON text with object keys sorted, so two values compare by content, not key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** A value the setup keeps as typed across a scale, as it is in the setup now. */
interface Keepable {
  key: string;
  name: string;
  what: string;
  value: Record<string, unknown>;
}

const DISPLACEMENT = "its displacement";
const FORMULA = "its formula in x, y and z";
const TEMPERATURES = "The temperatures by formula";

/** Every value of the setup a scale cannot change safely, in the setup's order. */
function keepables(spec: SimulationSpec): Keepable[] {
  const out: Keepable[] = [];
  for (const support of spec.supports) {
    if (support.type === "displacement" && displaces(support)) {
      out.push({ key: `support:${support.id}:displacement`, name: support.name, what: DISPLACEMENT, value: { x: support.x, y: support.y, z: support.z } });
    }
  }
  for (const load of spec.loads) {
    if (load.type === "pressure_formula" && namesPosition(load.formula)) {
      out.push({ key: `load:${load.id}:formula`, name: load.name, what: FORMULA, value: { ...load.formula } });
    }
  }
  if (spec.temperatureField?.type === "formula" && namesPosition(spec.temperatureField.formula)) {
    out.push({ key: "temperatureField:formula", name: TEMPERATURES, what: "its formula in x, y and z", value: { ...spec.temperatureField.formula } });
  }
  return out;
}

/**
 * The values of the setup still exactly as they were carried across a scale (`scaledSetup`), with
 * their names as the setup names them now: what a run asks to be acknowledged. One changed since,
 * or gone, is not listed.
 */
export function keptAcrossScale(spec: SimulationSpec): KeptValue[] {
  const record = spec.scaledSetup?.kept ?? [];
  if (record.length === 0) return [];
  const now = new Map(keepables(spec).map((k) => [k.key, k]));
  return record.flatMap((entry): KeptValue[] => {
    const current = now.get(entry.key);
    if (current === undefined || canonical(current.value) !== canonical(entry.value)) return [];
    return [{ key: entry.key, name: current.name, what: current.what, factor: entry.factor, value: entry.value }];
  });
}

/** A number as the report and the checks before a run show it: six significant figures. */
const shown = (value: number) => String(Number(value.toPrecision(6)));

/**
 * A value kept across a scale in words, so that it can be checked without opening it: a
 * displacement's components ("x 0.1 mm, y free, z free"; one not entered is left out), or a formula
 * with the unit its x, y and z are in.
 */
export function keptText(value: Record<string, unknown>): string {
  if (typeof value.expression === "string") return `${value.expression}, with x, y and z in ${String(value.lengthUnit)}`;
  const parts: string[] = [];
  for (const axis of ["x", "y", "z"] as const) {
    const c = value[axis];
    if (c === "free") parts.push(`${axis} free`);
    else if (c !== null && typeof c === "object" && "value" in c && "unit" in c) {
      const q = c as Quantity;
      parts.push(`${axis} ${shown(q.value)} ${q.unit}`);
    }
  }
  return parts.join(", ");
}

/** The words of the Warning before a run on a value kept across a scale (ADR-311 item 6). */
export function keptWarning(kept: KeptValue): string {
  return (
    `${kept.name}: ${kept.what} (${keptText(kept.value)}) was typed before the model was scaled by ${shown(kept.factor)}, ` +
    "and is kept as typed. Check that it is right for the scaled model: change it if it is not, or keep it as typed if it is."
  );
}

/**
 * The record's key of the kept value a Warning before a run is about, read from the Warning's id
 * (`scaled:<key>:<factor>`, with or without the fingerprint of its words), or null for any other
 * Warning.
 */
export function keptKeyOf(checkId: string): string | null {
  if (!checkId.startsWith("scaled:")) return null;
  const at = checkId.lastIndexOf("@");
  const bare = checkId.slice("scaled:".length, at === -1 ? undefined : at);
  const cut = bare.lastIndexOf(":");
  return cut > 0 ? bare.slice(0, cut) : null;
}

/**
 * The setup with a kept value confirmed as right for the scaled model (ADR-311 item 6): its entry
 * leaves the record, so no run asks about it again unless a later scale keeps it again. The value
 * itself, and every other entry, is as it was.
 */
export function keepAsTyped(spec: SimulationSpec, key: string): SimulationSpec {
  const kept = (spec.scaledSetup?.kept ?? []).filter((entry) => entry.key !== key);
  const { scaledSetup: _record, ...rest } = spec;
  return { ...rest, ...(kept.length > 0 && { scaledSetup: { kept } }) } as SimulationSpec;
}

/** The tree item a kept value is about: its support or load, or the analysis for the temperatures by formula. */
function itemOf(key: string): string {
  const [kind, id] = key.split(":");
  return (kind === "support" || kind === "load") && id !== undefined ? id : "analysis";
}

/**
 * True when the setup's analysis reads the kept value: a displacement in a stress analysis (a modal
 * one refuses a moving displacement itself), a load the analysis takes, the temperatures by formula
 * in a thermal stress analysis. The record keeps the rest, so switching the analysis back asks again.
 */
function readByAnalysis(spec: SimulationSpec, key: string): boolean {
  const [kind, id] = key.split(":");
  if (kind === "support") return solvesStress(spec);
  if (kind === "load") {
    const load = spec.loads.find((l) => l.id === id);
    return load !== undefined && loadsTaken(spec.analysis, temperaturesByFormula(spec)).includes(load.type);
  }
  return temperaturesByFormula(spec);
}

/**
 * The Warnings before a run on the values still as they were carried across a scale (ADR-311 item
 * 6), those the analysis reads: each names its value and the factor, so a value scaled again is
 * asked about again, and a run acknowledges them as it acknowledges every Warning.
 */
export function scaledSetupChecks(spec: SimulationSpec): { item: string; id: string; severity: "warning"; message: string }[] {
  return keptAcrossScale(spec).filter((kept) => readByAnalysis(spec, kept.key)).map((kept) => ({
    item: itemOf(kept.key),
    id: `scaled:${kept.key}:${shown(kept.factor)}`,
    severity: "warning" as const,
    message: keptWarning(kept),
  }));
}

/**
 * The setup carried across a scale of `factor` (the new preparation's scale over the old one's):
 * its places and sizes scaled, what cannot be scaled kept and recorded, and both listed. A factor
 * of 1 changes nothing. Ids, names, tags and every other value are as they were.
 */
export function scaleSetup(spec: SimulationSpec, factor: number): ScaledSetup {
  if (!(factor > 0) || !Number.isFinite(factor)) throw new Error(`A scale of ${factor} is no factor.`);
  if (isNoScale(factor)) return { spec, scaled: [], kept: [] };
  const scaled: ScaledValue[] = [];
  const point = (key: string, name: string, what: string, p: AxisPoint): AxisPoint => {
    if (!entered(p)) return p;
    const becomes = scaledPoint(p, factor);
    scaled.push({ key, name, what, kind: "place", was: p, becomes });
    return becomes;
  };
  const length = <Q extends Quantity | null | undefined>(key: string, name: string, what: string, kind: ScaledValue["kind"], q: Q): Q => {
    if (q === null || q === undefined) return q;
    const becomes = scaledQuantity(q, factor);
    scaled.push({ key, name, what, kind, was: q, becomes });
    return becomes as Q;
  };

  const loads = spec.loads.map((load) => {
    switch (load.type) {
      case "remote":
        return { ...load, point: point(`load:${load.id}:point`, load.name, "its point", load.point) };
      case "hydrostatic":
        return { ...load, freeSurface: point(`load:${load.id}:freeSurface`, load.name, "the point on its free surface", load.freeSurface) };
      case "centrifugal":
        return { ...load, axisPoint: point(`load:${load.id}:axisPoint`, load.name, "the point on its axis", load.axisPoint) };
      case "force":
        // A force on vertices names them by their positions (M21.9, ADR-312), which move with the model.
        return load.points === undefined
          ? load
          : { ...load, points: load.points.map((p, k) => point(`load:${load.id}:vertex:${k}`, load.name, `the position of its vertex ${k + 1}`, p)) };
      default:
        return load;
    }
  });
  const coordinateSystems = spec.coordinateSystems?.map((system) => ({
    ...system,
    origin: point(`coordinateSystem:${system.id}:origin`, system.name, "its origin", system.origin),
  }));
  const classificationLines = spec.classificationLines?.map((line) => ({
    ...line,
    start: point(`classificationLine:${line.id}:start`, line.name, "its start", line.start),
    end: point(`classificationLine:${line.id}:end`, line.name, "its end", line.end),
  }));

  // Each named mesh once, listed, in the order its panel shows them; the mesh a run uses is a copy
  // of one of them, scaled alike and not listed again.
  const scaleMesh = <M extends MeshSettings>(mesh: M, meshId: string, meshName: string, list: boolean): M => {
    const before = scaled.length;
    const size = length(`mesh:${meshId}:size`, meshName, "its element size", "size", mesh.size);
    const sizing =
      mesh.sizing === undefined
        ? undefined
        : {
            ...mesh.sizing,
            ...(mesh.sizing.minSize !== undefined && {
              minSize: length(`mesh:${meshId}:minSize`, meshName, "its minimum element size", "size", mesh.sizing.minSize),
            }),
          };
    const local = mesh.local?.map((item) => ({
      ...item,
      size: length(`localSize:${meshId}/${item.id}:size`, item.name, "its element size", "size", item.size),
      ...(item.points !== undefined && {
        points: item.points.map((p, k) => point(`localSize:${meshId}/${item.id}:vertex:${k}`, item.name, `the position of its vertex ${k + 1}`, p)),
      }),
    }));
    const regions = mesh.regions?.map((region) => ({
      ...region,
      centre: point(`region:${meshId}/${region.id}:centre`, region.name, "its centre", region.centre),
      ...(region.radius !== undefined && { radius: length(`region:${meshId}/${region.id}:radius`, region.name, "its radius", "place", region.radius) }),
      ...(region.extents !== undefined && { extents: point(`region:${meshId}/${region.id}:extents`, region.name, "its lengths along x, y and z", region.extents) }),
      size: length(`region:${meshId}/${region.id}:size`, region.name, "its element size", "size", region.size),
    }));
    if (!list) scaled.splice(before);
    return {
      ...mesh,
      size,
      ...(sizing !== undefined && { sizing }),
      ...(local !== undefined && { local }),
      ...(regions !== undefined && { regions }),
    };
  };
  const named = namedMeshes(spec);
  const meshes = spec.meshes?.map((mesh, k) => scaleMesh(mesh, named[k]?.id ?? `${k}`, named[k]?.name ?? `Mesh ${k + 1}`, true));
  const runMesh = named.find((m) => m.id === (spec.mesh.id ?? named[0]?.id)) ?? named[0];
  const mesh = scaleMesh(spec.mesh, runMesh?.id ?? "mesh", runMesh?.name ?? "The mesh", spec.meshes === undefined);

  // What is kept: the record's entries still as carried scale on with the model; one typed since
  // (or changed) starts at this scale; one back at the scale it was typed at is right again.
  const now = keepables(spec);
  const recorded = new Map((spec.scaledSetup?.kept ?? []).map((entry) => [entry.key, entry]));
  const kept: KeptValue[] = now.map((k) => {
    const was = recorded.get(k.key);
    const since = was !== undefined && canonical(was.value) === canonical(k.value) ? was.factor : 1;
    return { ...k, factor: scaledNumber(since, factor) };
  });
  const record = kept.filter((k) => !isNoScale(k.factor)).map(({ key, factor: f, value }) => ({ key, factor: f, value }));

  const { scaledSetup: _record, ...rest } = spec;
  const moved: SimulationSpec = {
    ...rest,
    loads,
    mesh,
    ...(meshes !== undefined && { meshes: meshes as SimulationSpec["meshes"] }),
    ...(coordinateSystems !== undefined && { coordinateSystems }),
    ...(classificationLines !== undefined && { classificationLines }),
    ...(record.length > 0 && { scaledSetup: { kept: record } }),
  };
  return { spec: moved, scaled, kept: kept.filter((k) => !isNoScale(k.factor)) };
}
