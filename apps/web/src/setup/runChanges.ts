// SPDX-License-Identifier: AGPL-3.0-or-later
// What a run changed from the run before it, and its largest values, for the run list (M15.3,
// ADR-136). Both are read from the runs' frozen records, so they say what was solved, whatever
// the setup is now. Numbers only: no verdict is drawn from them (CLAUDE.md).
//
// The list says "Same setup" when nothing here differs, so nothing may be left out by accident
// (M24.32, ADR-394): PARTS names every field of a setup, and the mesh's tables every field of its
// mesh. A field added to the schema does not compile until it has its place in them.

import {
  analysisKinds,
  type BodyAssignment,
  DEFAULT_THROUGH_THICKNESS,
  type Formula,
  frozenRunSolver,
  type LoadCombination,
  type MeshMadeWith,
  meshMadeWith,
  type MeshSettings,
  type Outputs,
  outputsOf,
  PRESET_NAMES,
  type Quantity,
  rigidBodyModes,
  type RunView,
  type SimulationSpec,
  SOLVER_LABELS,
  type SolveResult,
} from "@clearfea/spec";
import { ALGORITHM_NAMES, OUTPUT_WORDS } from "../commands/modes";
import { fromSi } from "../units/convert";
import type { ResultUnits } from "./displayUnits";
import { sameValue } from "./spec";

/** Two runs of a simulation, the later one second, and what a line about them may need. */
interface Pair {
  previous: RunView;
  run: RunView;
  before: SimulationSpec;
  after: SimulationSpec;
  /** What the workbench calls a preparation of the geometry; undefined for an id it does not hold. */
  preparation: (id: string) => string | undefined;
}

function quantity(q: Quantity | null | undefined): string {
  return q == null ? "none" : `${q.value} ${q.unit}`;
}

/** The line "what: before, now after", or none when the two read the same. */
function line(what: string, before: string, after: string): string[] {
  return before === after ? [] : [`${what}: ${before}, now ${after}`];
}

/** Where a thermal stress setup took its temperatures (M21.14): the thermal step, or its formula. */
function temperatures(formula: Formula | null): string {
  return formula === null ? "the thermal step" : `T = ${formula.expression} (${formula.unit}; x, y, z in ${formula.lengthUnit})`;
}

/** The range a modal run kept its frequencies in (M21.9); a lower bound of zero is none. */
function range(spec: SimulationSpec): string {
  const { lower = null, upper = null } = spec.frequencyRange ?? {};
  const from = lower === null || lower.value === 0 ? null : quantity(lower);
  if (upper === null) return from === null ? "none" : `${from} and above`;
  return from === null ? `up to ${quantity(upper)}` : `${from} to ${quantity(upper)}`;
}

/** The results a static step was asked for (M21.9), by what it left out. */
function outputs(spec: SimulationSpec): string {
  const asked = outputsOf(spec);
  const left = (Object.keys(OUTPUT_WORDS) as (keyof Outputs)[]).filter((key) => !asked[key]);
  return left.length === 0 ? "everything" : `everything but ${left.map((key) => OUTPUT_WORDS[key]).join(", ")}`;
}

/**
 * An item as it is solved and reported: without the saved selection that scopes it, whose faces,
 * edges or bodies it holds itself (ADR-231), and without what means the same as nothing: a value
 * not entered, an item not suppressed, a soft local size.
 */
function asSolved(item: object): object {
  const nothing = ([key, value]: [string, unknown]) =>
    value === null || key === "selection" || (key === "suppressed" && value === false) || (key === "behaviour" && value === "soft");
  return Object.fromEntries(Object.entries(item).filter((entry) => !nothing(entry)));
}

/**
 * Lines for the items of one kind that were added, removed, changed or put in another order,
 * matched by id. `value` gives the one value of an item that its line tells beside its name.
 */
function itemChanges<T extends { id: string; name: string }>(
  kind: string,
  before: readonly T[] = [],
  after: readonly T[] = [],
  value?: (item: T) => string,
): string[] {
  const lines: string[] = [];
  const old = new Map(before.map((item) => [item.id, item]));
  const now = new Set(after.map((item) => item.id));
  for (const item of after) {
    const was = old.get(item.id);
    if (was === undefined) lines.push(`Added ${kind} "${item.name}"${value === undefined ? "" : `, ${value(item)}`}`);
    else if (!sameValue(asSolved(was), asSolved(item))) {
      const what = was.name === item.name ? `Changed ${kind} "${item.name}"` : `Changed ${kind} "${was.name}", now "${item.name}"`;
      const values = value === undefined ? [] : line(what, value(was), value(item));
      lines.push(...(values.length > 0 ? values : [what]));
    }
  }
  for (const item of before) if (!now.has(item.id)) lines.push(`Removed ${kind} "${item.name}"`);
  const order = (items: readonly T[]) => items.map((item) => item.id).filter((id) => old.has(id) && now.has(id));
  if (!sameValue(order(before), order(after))) lines.push(`Changed the order of the ${kind.endsWith("s") ? kind : `${kind}s`}`);
  return lines;
}

/** One value of every body that has it, by the body's tag. */
function ofBodies(bodies: readonly BodyAssignment[], value: (body: BodyAssignment) => string | null | undefined) {
  return Object.fromEntries(bodies.flatMap((body) => (value(body) == null ? [] : [[body.tag, value(body)]])));
}

/** What was changed of the bodies: their materials, and the names the results and the report give them. */
function bodyChanges({ before, after }: Pair): string[] {
  const differs = (value: (body: BodyAssignment) => string | null | undefined) =>
    !sameValue(ofBodies(before.bodies, value), ofBodies(after.bodies, value));
  return [
    ...(differs((body) => body.material) ? ["Changed which material each body has"] : []),
    ...(differs((body) => body.name) ? ["Changed the names of bodies"] : []),
  ];
}

/** The combinations a run works out: none without load cases (M21.4). */
function combinations(spec: SimulationSpec): readonly LoadCombination[] {
  return (spec.loadCases ?? []).length === 0 ? [] : (spec.combinations ?? []);
}

/** The preparation a run's mesh and faces are of, where its record names it (M20.13a). */
function preparationChanges({ previous, run, before, after, preparation }: Pair): string[] {
  // A mesh is of one preparation (ADR-223). An id that is not of the geometry's own preparations is
  // the original's, in a copy of an example, and says nothing about a change.
  if (previous.meshId === run.meshId) return [];
  const name = (spec: SimulationSpec) => (spec.bondDetection === undefined ? undefined : preparation(spec.bondDetection.preparationId));
  const [was, now] = [name(before), name(after)];
  if (was === undefined || now === undefined || before.bondDetection?.preparationId === after.bondDetection?.preparationId) return [];
  return [`Preparation: ${was}, now ${now}`];
}

/** A setting of a mesh: what it is called and its value in words. */
type Setting<T> = readonly [name: string, value: (mesh: T) => string];
type Sizing = NonNullable<MeshMadeWith["sizing"]>;
/** The settings a mesh was made with, and the integration, which only the solver input takes (M20.8a). */
type Made = MeshMadeWith & Pick<MeshSettings, "integration">;

const onOff = (on: boolean) => (on ? "on" : "off");
const BY_PRESET = "by the preset";

/** The sizing set (M20.4c), in the Mesh panel's words. */
const SIZING_SETTINGS: Readonly<Record<keyof Sizing, Setting<Sizing>>> = {
  preset: ["preset", (s) => PRESET_NAMES[s.preset]],
  fineness: ["fineness", (s) => `${s.fineness}`],
  minSize: ["minimum size", (s) => (s.minSize === undefined ? BY_PRESET : quantity(s.minSize))],
  curvature: ["curvature capture", (s) => onOff(s.curvature)],
  curvatureAngle: ["curvature angle", (s) => (s.curvatureAngle === undefined ? BY_PRESET : `${s.curvatureAngle}°`)],
  growth: ["growth", (s) => `${s.growth ?? BY_PRESET}`],
  proximity: ["proximity capture", (s) => onOff(s.proximity)],
  cellsAcross: ["elements across a gap", (s) => `${s.cellsAcross}`],
  algorithm: ["volume algorithm", (s) => ALGORITHM_NAMES[s.algorithm]],
};

function repair({ repair: asked }: Made): string {
  if (asked === undefined) return "off";
  const targets = [
    ...(asked.targetSicn === undefined ? [] : [`SICN ${asked.targetSicn}`]),
    ...(asked.targetEdgeRatio === undefined ? [] : [`edge ratio ${asked.targetEdgeRatio}`]),
  ];
  return targets.length === 0 ? "automatic" : `automatic to ${targets.join(" and ")}`;
}

/** What a mesh was made with beside its sizing set and its items, in the Mesh panel's words. */
type MeshItems = "local" | "divisions" | "regions" | "gaps" | "bodyMethods";
type HexahedraSettings = "throughThickness" | "blocks" | "integration";
const MESH_SETTINGS: Readonly<Record<Exclude<keyof MeshSettings, "id" | "name" | MeshItems | HexahedraSettings>, Setting<Made>>> = {
  size: ["size", (m) => (m.size === null ? "by fineness" : quantity(m.size))],
  order: ["element order", (m) => (m.order === 1 ? "first" : "second")],
  sizing: ["sized by", (m) => (m.sizing === undefined ? "the global size alone" : "fineness and presets")],
  method: ["method", (m) => (m.method === "automatic" ? "Automatic" : "Tetrahedra only")],
  repair: ["repair", repair],
};
/** The settings that act only where a body may be swept (M20.8a), told only of such a mesh. */
const HEXAHEDRA_SETTINGS: Readonly<Record<HexahedraSettings, Setting<Made>>> = {
  throughThickness: ["elements through the thickness", (m) => `${m.throughThickness ?? DEFAULT_THROUGH_THICKNESS}`],
  blocks: ["blocks", (m) => onOff(m.blocks !== false)],
  integration: ["integration of hexahedra", (m) => m.integration ?? "reduced"],
};

/** The settings that differ, each as "name before, now after". */
function settingChanges<T>(settings: Readonly<Record<string, Setting<T>>>, before: T, after: T): string[] {
  return Object.values(settings).flatMap(([name, value]) =>
    value(before) === value(after) ? [] : [`${name} ${value(before)}, now ${value(after)}`],
  );
}

/** The name of the mesh a setup is solved on: the first mesh has none in setups from before M15.2. */
export function meshName(spec: SimulationSpec): string {
  return spec.mesh.name ?? "Mesh 1";
}

/** The mesh solved on: its name, its settings and its element count in one line, then its items by name. */
function meshChanges({ previous, run, before, after }: Pair): string[] {
  const made = (spec: SimulationSpec): Made => ({ ...meshMadeWith(spec), integration: spec.mesh.integration });
  const [was, now] = [made(before), made(after)];
  const parts = settingChanges(MESH_SETTINGS, was, now);
  if (was.sizing !== undefined && now.sizing !== undefined) parts.push(...settingChanges(SIZING_SETTINGS, was.sizing, now.sizing));
  if (now.throughThickness !== undefined) parts.push(...settingChanges(HEXAHEDRA_SETTINGS, was, now));
  const items = [
    ...itemChanges("local size", before.mesh.local, after.mesh.local, (local) => quantity(local.size)),
    ...itemChanges("edge divisions", before.mesh.divisions, after.mesh.divisions),
    ...itemChanges("mesh region", before.mesh.regions, after.mesh.regions),
    ...itemChanges("gap refinement", before.mesh.gaps, after.mesh.gaps),
    ...itemChanges("mesh method", before.mesh.bodyMethods, after.mesh.bodyMethods),
  ];
  if (previous.meshId !== run.meshId) {
    const [count, counted] = [previous.mesh.elementCount, run.mesh.elementCount];
    if (count !== null && counted !== null && count !== counted) {
      parts.push(`${count.toLocaleString("en-US")} elements, now ${counted.toLocaleString("en-US")}`);
    } else if (parts.length === 0 && items.length === 0) parts.push("made again with the same settings");
  }
  if (meshName(before) !== meshName(after)) parts.unshift(`${meshName(before)}, now ${meshName(after)}`);
  return [...(parts.length === 0 ? [] : [`Mesh: ${parts.join("; ")}`]), ...items];
}

/**
 * Every field of a setup, in the order the list tells them, with what tells its change, or null
 * with the reason why nothing does. A field that only one analysis reads is compared where the
 * later run is of that analysis: kept unread, it changes nothing the run solved.
 */
const PARTS: Readonly<Record<keyof SimulationSpec, ((pair: Pair) => string[]) | null>> = {
  analysis: ({ before, after }) => line("Analysis type", analysisKinds[before.analysis], analysisKinds[after.analysis]),
  modes: ({ before, after }) => (after.analysis === "modal" ? line("Modes", `${before.modes ?? "none"}`, `${after.modes ?? "none"}`) : []),
  frequencyRange: ({ before, after }) => (after.analysis === "modal" ? line("Frequency range", range(before), range(after)) : []),
  // Between two thermal stress runs (M21.14, ADR-293): another analysis took its temperatures from neither.
  temperatureField: ({ before, after }) =>
    before.analysis === "thermal_stress" && after.analysis === "thermal_stress"
      ? line("Temperatures", temperatures(before.temperatureField?.formula ?? null), temperatures(after.temperatureField?.formula ?? null))
      : [],
  stressFreeTemperature: ({ before, after }) =>
    after.analysis === "thermal_stress"
      ? line("Stress-free temperature", quantity(before.stressFreeTemperature), quantity(after.stressFreeTemperature))
      : [],
  // A simulation keeps its geometry; what its runs may differ in is the geometry's preparation.
  geometryId: preparationChanges,
  mesh: meshChanges,
  materials: ({ before, after }) => itemChanges("material", before.materials, after.materials),
  bodies: bodyChanges,
  bonds: ({ before, after }) => (sameValue(before.bonds ?? [], after.bonds ?? []) ? [] : ["Changed the bonds between bodies"]),
  bondDetection: ({ before, after }) =>
    (after.bonds ?? []).length > 0
      ? line("Bond detection tolerance", quantity(before.bondDetection?.tolerance), quantity(after.bondDetection?.tolerance))
      : [],
  coordinateSystems: ({ before, after }) => itemChanges("coordinate system", before.coordinateSystems, after.coordinateSystems),
  supports: ({ before, after }) => itemChanges("support", before.supports, after.supports),
  loads: ({ before, after }) => itemChanges("load", before.loads, after.loads),
  loadCases: ({ before, after }) =>
    after.analysis === "linear_static" ? itemChanges("load case", before.loadCases, after.loadCases) : [],
  combinations: ({ before, after }) =>
    after.analysis === "linear_static" ? itemChanges("combination", combinations(before), combinations(after)) : [],
  outputRequests: ({ before, after }) =>
    after.analysis === "linear_static" || after.analysis === "thermal_stress" ? line("Output requests", outputs(before), outputs(after)) : [],
  solver: ({ previous, run, before, after }) =>
    line("Solver", SOLVER_LABELS[frozenRunSolver(before, previous.result)], SOLVER_LABELS[frozenRunSolver(after, run.result)]),
  // The format of the setup, not a part of it.
  version: null,
  // The other named meshes, which a run does not use and its record leaves out (M15.2).
  meshes: null,
  // The items hold their faces, edges and bodies themselves (ADR-231).
  selections: null,
  // Read on a run's results, never solved, and in no run's record (ADR-286).
  classificationLines: null,
  // What a reference is when the model changes (ADR-228), and what a run was asked to acknowledge
  // (ADR-311): in no run's record.
  fingerprints: null,
  scaledSetup: null,
};

/**
 * What the run changed from the one before it, one plain line each. Empty when nothing that is
 * solved, or that the results and the report show, differs between their two setups. The versions
 * of the software, the stop limit and the solver's threads are the run's record, not its setup.
 */
export function runChanges(previous: RunView, run: RunView, preparation: Pair["preparation"] = () => undefined): string[] {
  const pair: Pair = { previous, run, before: previous.spec, after: run.spec, preparation };
  return Object.values(PARTS).flatMap((part) => part?.(pair) ?? []);
}

function figure(value: number, unit: string, kind: string): string {
  return `${Number(fromSi(value, unit, kind).toPrecision(4))} ${unit}`;
}

/** A succeeded run's largest values, in the display units, for the run list. */
export function runMaxima(run: RunView, units: ResultUnits): { label: string; value: string }[] {
  const result = run.status === "succeeded" ? run.result : null;
  if (result === null) return [];
  const rows: { label: string; value: string }[] = [];
  if (result.frequencies !== undefined && result.frequencies.length > 0) {
    // The first mode that deforms the part: a free body's six rigid-body modes come before it (ADR-417).
    const rigid = rigidBodyModes(result);
    const label = rigid === 0 ? "First frequency" : `First frequency, mode ${rigid + 1}`;
    rows.push({ label, value: `${Number(result.frequencies[rigid]?.toPrecision(4))} Hz` });
    return rows;
  }
  // A run of load cases (M21.4, ADR-317) keeps its first load case's summary as its own: its
  // largest values are the largest over every result set, with the set that holds each named.
  const sets: { name: string | null; result: SolveResult }[] =
    result.resultSets !== undefined && result.resultSets.length > 1
      ? result.resultSets.map((s) => ({ name: `${s.kind === "combination" ? "combination" : "load case"} "${s.name}"`, result: s.result }))
      : [{ name: null, result }];
  const largest = (label: string, read: (r: SolveResult) => number | undefined, unit: string, kind: string) => {
    let best: { value: number; name: string | null } | null = null;
    for (const s of sets) {
      const value = read(s.result);
      if (value !== undefined && (best === null || value > best.value)) best = { value, name: s.name };
    }
    if (best !== null) rows.push({ label: best.name === null ? label : `${label}, ${best.name}`, value: figure(best.value, unit, kind) });
  };
  largest("Largest displacement", (r) => r.displacement?.max.value, units.length, "length");
  largest("Largest von Mises stress", (r) => r.vonMises?.max.value, units.pressure, "pressure");
  if (result.temperature !== undefined) {
    rows.push({ label: "Highest temperature", value: figure(result.temperature.max.value, units.temperature, "temperature") });
  }
  return rows;
}
