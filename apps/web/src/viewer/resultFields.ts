// SPDX-License-Identifier: AGPL-3.0-or-later
// Reader for a run's result fields file (fields.bin), format in packages/spec/result-fields.md,
// and the pure helpers the result view draws from it (ADR-031). The worker writes the file
// (worker/clearfea_worker/results/surface.py); both sides are tested against
// packages/spec/fixtures/result-fields-three-vertices.bin. Values are SI throughout.

import {
  type ColourMap,
  type Deformation,
  type ResultComponents,
  type ResultFrame,
  localValues,
  type Outputs,
  outputsOf,
  type ResultQuantity,
  ResultQuantityValues,
  resultOfSet,
  type RunView,
  rigidBodyModes,
  shownSet,
  type SolveResult,
  staticTemperatures,
  systemAxes,
  temperaturesByFormula,
  type ViewLegend,
} from "@clearfea/spec";
import { toSi } from "../units/convert";

const MAGIC = "CFRF";
const VERSION = 1;
const HEADER_BYTES = 16;
const FIELD_BYTES = 36;

export type ResultField = {
  /** units.json quantity kind of the values, such as length or pressure. */
  kind: string;
  components: number;
  /** values[v * components + c] for vertex v, in the SI unit of `kind`. */
  values: Float32Array;
};

export type ResultFields = { vertexCount: number; fields: Map<string, ResultField> };

export class ResultFieldsError extends Error {}

const broken = (why: string) =>
  new ResultFieldsError(
    `The result file of this run is damaged (${why}). Run the simulation again; if it happens again, report it as a bug.`,
  );

function ascii(view: DataView, at: number, length: number): string {
  let text = "";
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(at + i);
    if (code === 0) break;
    text += String.fromCharCode(code);
  }
  return text;
}

/** Reads and checks a fields.bin file. Throws ResultFieldsError with a user-facing message. */
export function parseResultFields(buffer: ArrayBuffer): ResultFields {
  if (buffer.byteLength < HEADER_BYTES) throw broken("the file is shorter than its header");
  const view = new DataView(buffer);
  if (ascii(view, 0, 4) !== MAGIC) throw broken("it does not start with CFRF");
  const version = view.getUint32(4, true);
  if (version !== VERSION) {
    throw new ResultFieldsError(
      `The result file is format version ${version}, but this viewer reads only version ${VERSION}. Reload the page to get the current viewer.`,
    );
  }
  const vertexCount = view.getUint32(8, true);
  const fieldCount = view.getUint32(12, true);
  if (HEADER_BYTES + fieldCount * FIELD_BYTES > buffer.byteLength) throw broken("its field table is cut short");
  const table: { name: string; kind: string; components: number }[] = [];
  for (let k = 0; k < fieldCount; k++) {
    const at = HEADER_BYTES + k * FIELD_BYTES;
    table.push({ name: ascii(view, at, 16), kind: ascii(view, at + 16, 16), components: view.getUint32(at + 32, true) });
  }
  const total = table.reduce((sum, f) => sum + f.components * vertexCount, 0);
  let offset = HEADER_BYTES + fieldCount * FIELD_BYTES;
  if (offset + total * 4 !== buffer.byteLength) throw broken(`its ${buffer.byteLength} bytes do not match its header`);
  const fields = new Map<string, ResultField>();
  for (const { name, kind, components } of table) {
    const values = new Float32Array(vertexCount * components);
    for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(offset + i * 4, true);
    offset += values.length * 4;
    fields.set(name, { kind, components, values });
  }
  return { vertexCount, fields };
}

/** The quantities the result view can colour the model by (M1.9; components and principal
 * stresses since M3.1, ADR-050; the temperature of a steady-state thermal run since M5.1, and
 * its heat flux since M5.3; the Tresca and maximum shear stress, the equivalent, mechanical and
 * thermal strain and the error estimate since M21.7, ADR-303). Listed in
 * packages/spec/schemas/view.schema.json, since a saved view keeps one (M3.6). */
export type Quantity = ResultQuantity;

export type QuantityGroup =
  | "Displacement"
  | "Stress"
  | "Strain"
  | "Mechanical strain"
  | "Thermal strain"
  | "Safety factor"
  | "Error estimate"
  | "Temperature"
  | "Heat flux"
  | "Mode shape";

/** True for a quantity a saved view can keep (view.schema.json's ResultQuantity). */
export function isViewQuantity(quantity: Quantity): quantity is ResultQuantity {
  return (ResultQuantityValues as readonly string[]).includes(quantity);
}

export type QuantityInfo = {
  label: string;
  /** units.json kind of the values. */
  kind: string;
  group: QuantityGroup;
  /** The fields.bin field it is read from, its component count, and the component shown;
   * null shows a vector's length or a scalar's value. */
  field: string;
  components: number;
  component: number | null;
  /** True when the smallest values matter most, so they are drawn red (the safety factor). */
  smallestRed?: boolean;
  /** True for values CalculiX works out at the integration points and extrapolates to the nodes,
   * averaging there over the elements of each node (SPEC 11.1): the legend says "nodal-averaged". */
  averaged?: boolean;
};

const tensor = (
  field: string,
  kind: string,
  c: number,
): Pick<QuantityInfo, "field" | "kind" | "components" | "component" | "averaged"> => ({
  field,
  kind,
  components: 6,
  component: c,
  averaged: true,
});

/** A stress or strain worked out from one at the nodes, so averaged as it is. */
const scalar = (field: string, kind: string): Pick<QuantityInfo, "field" | "kind" | "components" | "component" | "averaged"> => ({
  field,
  kind,
  components: 1,
  component: null,
  averaged: true,
});

/** A principal stress, from the nodal stress tensor. */
const principal = (c: number): Pick<QuantityInfo, "field" | "kind" | "components" | "component" | "averaged"> => ({
  field: "principalStress",
  kind: "pressure",
  components: 3,
  component: c,
  averaged: true,
});

/** The heat flux, which CalculiX extrapolates to the nodes as it does the stress. */
const flux = (c: number | null): Pick<QuantityInfo, "field" | "kind" | "components" | "component" | "averaged"> => ({
  field: "heatFlux",
  kind: "heatFlux",
  components: 3,
  component: c,
  averaged: true,
});

/** In menu order. Tensor components are in CalculiX's order xx, yy, zz, xy, yz, zx; shear
 * strains are tensor components, half the engineering shear strain γ. */
export const QUANTITIES: Record<Quantity, QuantityInfo> = {
  displacement: { label: "Displacement magnitude", kind: "length", group: "Displacement", field: "displacement", components: 3, component: null },
  displacementX: { label: "Displacement ux", kind: "length", group: "Displacement", field: "displacement", components: 3, component: 0 },
  displacementY: { label: "Displacement uy", kind: "length", group: "Displacement", field: "displacement", components: 3, component: 1 },
  displacementZ: { label: "Displacement uz", kind: "length", group: "Displacement", field: "displacement", components: 3, component: 2 },
  vonMises: { label: "Von Mises stress", group: "Stress", ...scalar("vonMises", "pressure") },
  // Tresca, the stress intensity σ1 − σ3, and the maximum shear stress, half of it (M21.7).
  tresca: { label: "Tresca stress (stress intensity)", group: "Stress", ...scalar("tresca", "pressure") },
  maxShear: { label: "Maximum shear stress", group: "Stress", ...scalar("maxShear", "pressure") },
  principal1: { label: "Maximum principal stress σ1", group: "Stress", ...principal(0) },
  principal2: { label: "Middle principal stress σ2", group: "Stress", ...principal(1) },
  principal3: { label: "Minimum principal stress σ3", group: "Stress", ...principal(2) },
  stressXX: { label: "Normal stress σxx", group: "Stress", ...tensor("stress", "pressure", 0) },
  stressYY: { label: "Normal stress σyy", group: "Stress", ...tensor("stress", "pressure", 1) },
  stressZZ: { label: "Normal stress σzz", group: "Stress", ...tensor("stress", "pressure", 2) },
  stressXY: { label: "Shear stress τxy", group: "Stress", ...tensor("stress", "pressure", 3) },
  stressYZ: { label: "Shear stress τyz", group: "Stress", ...tensor("stress", "pressure", 4) },
  stressZX: { label: "Shear stress τzx", group: "Stress", ...tensor("stress", "pressure", 5) },
  strainXX: { label: "Normal strain εxx", group: "Strain", ...tensor("strain", "strain", 0) },
  strainYY: { label: "Normal strain εyy", group: "Strain", ...tensor("strain", "strain", 1) },
  strainZZ: { label: "Normal strain εzz", group: "Strain", ...tensor("strain", "strain", 2) },
  strainXY: { label: "Shear strain εxy (γxy / 2)", group: "Strain", ...tensor("strain", "strain", 3) },
  strainYZ: { label: "Shear strain εyz (γyz / 2)", group: "Strain", ...tensor("strain", "strain", 4) },
  strainZX: { label: "Shear strain εzx (γzx / 2)", group: "Strain", ...tensor("strain", "strain", 5) },
  // The equivalent strain sqrt(2/3 e':e') of the total strain (M21.7, ADR-303).
  equivalentStrain: { label: "Equivalent strain (von Mises, ν′ = 0.5)", group: "Strain", ...scalar("equivalentStrain", "strain") },
  // A static step with temperatures (M21.7): the total strain less the thermal, which the
  // stress comes from, and the thermal strain, the total less the mechanical.
  mechanicalStrainXX: { label: "Mechanical normal strain εxx", group: "Mechanical strain", ...tensor("mechanicalStrain", "strain", 0) },
  mechanicalStrainYY: { label: "Mechanical normal strain εyy", group: "Mechanical strain", ...tensor("mechanicalStrain", "strain", 1) },
  mechanicalStrainZZ: { label: "Mechanical normal strain εzz", group: "Mechanical strain", ...tensor("mechanicalStrain", "strain", 2) },
  mechanicalStrainXY: {
    label: "Mechanical shear strain εxy (γxy / 2)",
    group: "Mechanical strain",
    ...tensor("mechanicalStrain", "strain", 3),
  },
  mechanicalStrainYZ: {
    label: "Mechanical shear strain εyz (γyz / 2)",
    group: "Mechanical strain",
    ...tensor("mechanicalStrain", "strain", 4),
  },
  mechanicalStrainZX: {
    label: "Mechanical shear strain εzx (γzx / 2)",
    group: "Mechanical strain",
    ...tensor("mechanicalStrain", "strain", 5),
  },
  thermalStrainXX: { label: "Thermal normal strain εxx", group: "Thermal strain", ...tensor("thermalStrain", "strain", 0) },
  thermalStrainYY: { label: "Thermal normal strain εyy", group: "Thermal strain", ...tensor("thermalStrain", "strain", 1) },
  thermalStrainZZ: { label: "Thermal normal strain εzz", group: "Thermal strain", ...tensor("thermalStrain", "strain", 2) },
  thermalStrainXY: { label: "Thermal shear strain εxy (γxy / 2)", group: "Thermal strain", ...tensor("thermalStrain", "strain", 3) },
  thermalStrainYZ: { label: "Thermal shear strain εyz (γyz / 2)", group: "Thermal strain", ...tensor("thermalStrain", "strain", 4) },
  thermalStrainZX: { label: "Thermal shear strain εzx (γzx / 2)", group: "Thermal strain", ...tensor("thermalStrain", "strain", 5) },
  safetyFactor: {
    label: "Safety factor against yield",
    group: "Safety factor",
    ...scalar("safetyFactor", "ratio"),
    smallestRed: true,
  },
  // CalculiX's error estimate ERR, written as STR(%) (M21.7, ADR-303): an estimated stress error
  // that CalculiX derives, by an empirical relationship of each element type's, from the spread of
  // the principal stress largest in size between an element's integration points over its size;
  // at a corner node the largest of its elements', at a mid-side node the mean of its corners', so
  // not averaged (worker/clearfea_worker/results/fields.py).
  stressError: {
    label: "Error estimate",
    kind: "fraction",
    group: "Error estimate",
    field: "stressError",
    components: 1,
    component: null,
  },
  temperature: { label: "Temperature", kind: "temperature", group: "Temperature", field: "temperature", components: 1, component: null },
  // The heat flux q = -k grad T (M5.3): heat flows along it, from hot to cold.
  heatFlux: { label: "Heat flux magnitude", group: "Heat flux", ...flux(null) },
  heatFluxX: { label: "Heat flux qx", group: "Heat flux", ...flux(0) },
  heatFluxY: { label: "Heat flux qy", group: "Heat flux", ...flux(1) },
  heatFluxZ: { label: "Heat flux qz", group: "Heat flux", ...flux(2) },
  // A modal run's shape of one mode (M6.2, ADR-071), scaled to a largest displacement of 1; its
  // field is mode<N> for the mode shown (modeField), read through modeResults.
  modeShape: {
    label: "Mode shape, relative displacement",
    kind: "ratio",
    group: "Mode shape",
    field: "modeShape",
    components: 3,
    component: null,
  },
};

/** Fields whose components depend on the axes they are taken in (M16.2): vectors and tensors. */
const DIRECTED_FIELDS: readonly string[] = ["displacement", "stress", "strain", "mechanicalStrain", "thermalStrain", "heatFlux"];

/** True for a component of a vector or tensor (ux, σxy, qz), which another system's axes
 * change; magnitudes, von Mises and principal stresses are the same in every system. */
export function isDirected(quantity: Quantity): boolean {
  const { field, component } = QUANTITIES[quantity];
  return component !== null && DIRECTED_FIELDS.includes(field);
}

/** Component names along a Cartesian system's axes and about a cylindrical one's, by index:
 * a vector's 0 to 2, a tensor's 0 to 5 in the result files' order. */
const NAMES = {
  cartesian: { vector: ["x", "y", "z"], tensor: ["xx", "yy", "zz", "xy", "yz", "zx"] },
  cylindrical: { vector: ["r", "θ", "z"], tensor: ["rr", "θθ", "zz", "rθ", "θz", "zr"] },
} as const;

/** The menu's name of `quantity` with its subscripts in `kind`'s components: σrr for σxx
 * in a cylindrical system. Global components and other quantities keep their name. */
export function componentName(quantity: Quantity, kind: ResultComponents["kind"] | null): string {
  const { label, components: count, component } = QUANTITIES[quantity];
  if (kind !== "cylindrical" || !isDirected(quantity) || component === null) return label;
  const tensor = count === 6;
  const global = (tensor ? NAMES.cartesian.tensor : NAMES.cartesian.vector)[component] ?? "";
  const local = (tensor ? NAMES.cylindrical.tensor : NAMES.cylindrical.vector)[component] ?? "";
  // "Normal stress σxx" -> "Normal stress σrr"; "Shear strain εxy (γxy / 2)" -> "... εrθ (γrθ / 2)".
  return label.replace(new RegExp(`(?<=[uqστεγ])${global}\\b`, "g"), local);
}

/** The legend's name of `quantity` in `components` of the system named `system` (M16.2). */
export function componentLabel(quantity: Quantity, components: ResultComponents | null, system: string | null): string {
  if (components === null || system === null || !isDirected(quantity)) return QUANTITIES[quantity].label;
  const how = components.kind === "cylindrical" ? `cylindrical about "${system}"` : `along "${system}"`;
  return `${componentName(quantity, components.kind)}, ${how}`;
}

/**
 * The frame `components` names in a run's spec (M16.2, ADR-139): the axes of one of its
 * coordinate systems, with its origin in metres for a cylindrical one; or a reason it cannot
 * be shown (the run has no such system, or one of its values is missing). Null components are
 * the global axes.
 */
export function resultFrame(
  spec: Pick<RunView["spec"], "coordinateSystems">,
  components: ResultComponents | null,
): { frame: ResultFrame; name: string | null } | string {
  if (components === null) return { frame: { kind: "global" }, name: null };
  const system = (spec.coordinateSystems ?? []).find((c) => c.id === components.system);
  if (system === undefined) {
    return "This run has no such coordinate system. Pick Global or one of the run's coordinate systems.";
  }
  const axes = systemAxes(system);
  if (axes === "missing") return `Coordinate system "${system.name}" has a direction not entered, so it has no axes.`;
  if (typeof axes === "string") return axes;
  if (components.kind === "cartesian") return { frame: { kind: "cartesian", axes }, name: system.name };
  const o = system.origin;
  if (o.x === null || o.y === null || o.z === null) {
    return `Coordinate system "${system.name}" has no origin, which cylindrical components are taken about. Enter its origin and run the simulation again.`;
  }
  const origin: [number, number, number] = [
    toSi(o.x.value, o.x.unit, "length"),
    toSi(o.y.value, o.y.unit, "length"),
    toSi(o.z.value, o.z.unit, "length"),
  ];
  return { frame: { kind: "cylindrical", axes, origin }, name: system.name };
}

/** The quantities of a steady-state thermal run, in menu order (M5.1, M5.3). */
const THERMAL_QUANTITIES: readonly Quantity[] = ["temperature", "heatFlux", "heatFluxX", "heatFluxY", "heatFluxZ"];

/**
 * True for a run of a steady-state thermal analysis (M5.1, ADR-064): its only field is the
 * temperature, with no displacement, stress or reactions.
 */
export function isThermalRun(run: Pick<RunView, "spec" | "result">): boolean {
  if (run.spec.analysis === "thermal_stress") return false;
  return run.spec.analysis === "steady_thermal" || (run.result?.temperature !== undefined && run.result.vonMises === undefined);
}

/**
 * True for a run of a thermal stress analysis (M5.4, ADR-067): the structural results of its
 * static step and the temperatures and heat fluxes of its thermal step, or, with its temperatures
 * given by a formula (M21.14, ADR-293), the temperatures the static step took and no heat flux.
 */
export function isThermalStressRun(run: Pick<RunView, "spec">): boolean {
  return run.spec.analysis === "thermal_stress";
}

/** True for a run of a modal analysis (M6.1, ADR-070): its natural frequencies and, since M6.2,
 * the shape of each mode (ADR-071). */
export function isModalRun(run: Pick<RunView, "spec">): boolean {
  return run.spec.analysis === "modal";
}

/** The quantities whose fields a structural run keeps since M21.7 (ADR-303). */
const SINCE_M21_7: readonly Quantity[] = ["tresca", "maxShear", "equivalentStrain", "stressError"];

/** The fields of the quantities of SINCE_M21_7 and of the strains of a static step with
 * temperatures, which runs solved before M21.7 do not have. */
export const FIELDS_SINCE_M21_7: readonly string[] = [
  "tresca",
  "maxShear",
  "equivalentStrain",
  "stressError",
  "mechanicalStrain",
  "thermalStrain",
];

/** True for the mechanical and thermal strain, which only a static step with temperatures has. */
function temperatureStrain(quantity: Quantity): boolean {
  const { group } = QUANTITIES[quantity];
  return group === "Mechanical strain" || group === "Thermal strain";
}

/** True when the output requests kept the field a quantity is drawn from (M21.9, ADR-312): the
 * stresses and the safety factor with the stress, the strains with the strain, the error
 * estimate with its own request. */
function outputKept(quantity: Quantity, asked: Outputs): boolean {
  switch (QUANTITIES[quantity].group) {
    case "Stress":
    case "Safety factor":
      return asked.stress;
    case "Strain":
    case "Mechanical strain":
    case "Thermal strain":
      return asked.strain;
    case "Error estimate":
      return asked.errorEstimate;
    default:
      return true;
  }
}

/** The quantities a run has fields for, in menu order: the temperature and heat flux for a
 * thermal run (a thermal run solved before M5.3 has no heat flux; the view says so), and both
 * the structural and those for a thermal stress run (M5.4), without the heat flux when a formula
 * gave its temperatures (M21.14); the mode shape for a modal run (M6.2). The Tresca and maximum
 * shear stress, the equivalent strain and the error estimate only for a run solved since M21.7,
 * whose summary has the Tresca stress, and the mechanical and thermal strain only for such a run
 * whose static step had temperatures (ADR-303). Only those whose fields the setup's output
 * requests kept (M21.9, ADR-312). A combination of a run of load cases has no error estimate (M21.4). */
export function runQuantities(run: Pick<RunView, "spec" | "result">): Quantity[] {
  if (isModalRun(run)) return ["modeShape"];
  // A setup with output requests is from M21.9 on, so its run keeps M21.7's fields too.
  const kept = run.result?.tresca !== undefined || run.spec.outputRequests != null;
  const strains = kept && staticTemperatures(run.spec);
  const asked = outputsOf(run.spec);
  // A combination of a run of load cases (M21.4, ADR-317) is worked out after the solve and has
  // no error estimate; its summary then has none.
  const noError = (run.result?.resultSets ?? []).length > 0 && run.result?.stressError === undefined;
  const all = (Object.keys(QUANTITIES) as Quantity[]).filter(
    (q) =>
      q !== "modeShape" &&
      (kept || !SINCE_M21_7.includes(q)) &&
      (strains || !temperatureStrain(q)) &&
      outputKept(q, asked) &&
      !(noError && q === "stressError"),
  );
  if (isThermalStressRun(run)) {
    return temperaturesByFormula(run.spec) ? all.filter((q) => q === "temperature" || !THERMAL_QUANTITIES.includes(q)) : all;
  }
  return isThermalRun(run) ? [...THERMAL_QUANTITIES] : all.filter((q) => !THERMAL_QUANTITIES.includes(q));
}

/**
 * The run as its result set `set` shows it (M21.4, ADR-317): a run of load cases with the summary
 * of that set (a load case or a combination) as its result, the first set when it has no such set;
 * any other run as it is. What draws or lists a run's results reads this, so the viewer, the
 * ribbon and the Run panel all read the set chosen.
 */
export function runOfSet<R extends Pick<RunView, "result">>(run: R, set: number | undefined): R {
  if (run.result == null || (run.result.resultSets ?? []).length === 0) return run;
  return { ...run, result: resultOfSet(run.result, shownSet(run.result, set)) };
}

/**
 * What the result view shows of a run: the chosen quantity when the run has it, else the run's
 * first (von Mises stress, the displacement when its output requests left the stress out, or
 * the temperature of a thermal run); a thermal run has no
 * displacement, so it is always drawn undeformed. A modal run (M6.2) shows a mode shape, of a
 * mode it found, exaggerated or undeformed: its shape has no true scale. That is the mode chosen
 * where the choice is of a mode's shape; a choice of another quantity, which the workbench holds
 * until a mode is picked, or of a mode the run did not find, shows the first mode after the
 * rigid-body modes (M22.33, ADR-417), so a free body opens on the first mode that deforms it. A run of load cases (M21.4) shows a result set it has, the first when
 * the choice names another; `run.result` is that set's summary (resultOfSet), whose quantities
 * the choice is held to.
 */
export function runChoice<
  T extends { quantity: Quantity; deformation: Deformation; mode: number; set?: number; components?: ResultComponents | null },
>(
  run: Pick<RunView, "spec" | "result">,
  asked: T,
): T {
  // A result set of a run of load cases the run has, the first otherwise (M21.4); none for a run without sets.
  const set = shownSet(run.result, asked.set);
  const { set: _asked, ...rest } = asked;
  const choice = set === asked.set ? asked : ({ ...rest, ...(set === undefined ? {} : { set }) } as T);
  const thermal = isThermalRun(run);
  const modal = isModalRun(run);
  const quantities = runQuantities(run);
  const quantity = quantities.includes(choice.quantity)
    ? choice.quantity
    : modal
      ? "modeShape"
      : thermal
        ? "temperature"
        : quantities.includes("vonMises")
          ? "vonMises"
          : "displacement";
  const deformation = thermal ? "undeformed" : modal && choice.deformation === "true" ? "auto" : choice.deformation;
  const modes = run.result?.frequencies?.length ?? 0;
  const picked = choice.quantity === "modeShape" && Number.isInteger(choice.mode) && choice.mode >= 1 && choice.mode <= modes;
  const mode = modal && !picked ? rigidBodyModes(run.result) + 1 : choice.mode;
  // Components in a system the run's spec does not have are shown in the global axes (M16.2).
  const keep = choice.components == null || (run.spec.coordinateSystems ?? []).some((c) => c.id === choice.components?.system);
  if (!keep) return { ...choice, quantity, deformation, mode, components: null };
  return quantity === choice.quantity && deformation === choice.deformation && mode === choice.mode
    ? choice
    : { ...choice, quantity, deformation, mode };
}

/** How far the largest nodal von Mises stress may be from the largest at the integration points
 * before a run warns (SPEC 11.1), as a share of the latter. The worker decides it
 * (worker/clearfea_worker/results/summary.py, POINT_DIFFERENCE_LIMIT) and the run keeps the
 * verdict as `integrationPoints.warned`; this copy only words the warning. */
export const POINT_DIFFERENCE_LIMIT = 0.1;

/** Past POINT_DIFFERENCE_LIMIT a run solved since M21.15 (ADR-315) warns only where the elements
 * round the nodal peak disagree there by more than this share (`integrationPoints.spread`; the
 * worker's SPREAD_LIMIT). This copy only words it. */
export const SPREAD_LIMIT = 0.05;

/** A share as a percentage to one decimal, without a sign: 12.5 %. */
function percent(share: number): string {
  return `${(100 * share).toFixed(1)} %`;
}

/** A share as a signed percentage to one decimal: +5.4 %. */
export function signedPercent(share: number): string {
  const text = (100 * share).toFixed(1);
  return `${share > 0 ? "+" : ""}${text === "-0.0" ? "0.0" : text} %`;
}

/** How the elements round the nodal peak agree there (`integrationPoints.spread`, M21.15), as
 * the Run panel's line under the largest von Mises stress ends: "agree there to within 0.4 %" or
 * "disagree there by up to 12.6 %". */
export function spreadWords(spread: number): string {
  return spread > SPREAD_LIMIT ? `disagree there by up to ${percent(spread)}` : `agree there to within ${percent(spread)}`;
}

/** What to do about a peak the run warns of, the last words of every form of the warning. */
const REFINE =
  "Refine the mesh where the stress peaks and run again: a peak that holds is converged, one that keeps rising is a singularity (a sharp corner, or a load or support on an edge or a point), not a stress to rely on.";

/**
 * The warning of a run whose largest nodal von Mises stress differs from the largest at the
 * integration points by more than POINT_DIFFERENCE_LIMIT and, since M21.15 (ADR-315), whose
 * elements round the nodal peak disagree there by more than SPREAD_LIMIT (SPEC 11.1; M21.7,
 * ADR-303), as the Run panel words it; null for a run that does not warn or was solved before
 * M21.7. A run solved before M21.15 has no spread and keeps the words it had, as does a run whose
 * peak lies on a hexahedron that is the only element through a wall the stress changes across
 * (the worker's spans_a_wall): its elements cannot disagree through the wall.
 */
export function pointWarning(result: Pick<SolveResult, "integrationPoints"> | null | undefined): string | null {
  const points = result?.integrationPoints;
  if (points === undefined || !points.warned) return null;
  const side = points.difference > 0 ? "above" : "below";
  const apart = `The largest nodal von Mises stress is ${percent(Math.abs(points.difference))} ${side} the largest at the integration points, more than ${100 * POINT_DIFFERENCE_LIMIT} %`;
  if (points.spread === undefined) {
    return `${apart}. The nodal value is extrapolated from points inside the elements, so the two differ where the stress changes steeply: at a concentration, but also where it changes evenly through a few elements, as in bending through a thin wall, where the nodal value is the better one. Refine the mesh where the stress peaks (for a swept body, more elements through the thickness) and run again: a peak that holds is converged, one that keeps rising is a singularity (a sharp corner, or a load or support on an edge or a point), not a stress to rely on.`;
  }
  return `${apart}, and the elements round the peak disagree there by up to ${percent(points.spread)}, more than ${100 * SPREAD_LIMIT} %: each element's own stress at those nodes, extrapolated from its points, is that far from the averaged one. Where the elements follow the stress, as in bending through a few elements, they agree and the difference is only how deep inside them the points lie. Here they do not, so the mesh is too coarse for the stress where it peaks, the stress there is singular, or two materials meet there and the stress jumps between them. ${REFINE}`;
}

/**
 * The note of a run solved since M21.15 (ADR-315) whose nodal peak is more than
 * POINT_DIFFERENCE_LIMIT from the largest at the integration points but whose elements agree
 * round it, so that it does not warn; null otherwise. The Run panel shows it where the warning
 * would be, and the report says the same.
 */
export function pointAgreement(result: Pick<SolveResult, "integrationPoints"> | null | undefined): string | null {
  const points = result?.integrationPoints;
  if (points === undefined || points.warned || points.spread === undefined) return null;
  if (Math.abs(points.difference) <= POINT_DIFFERENCE_LIMIT || points.spread > SPREAD_LIMIT) return null;
  const side = points.difference > 0 ? "above" : "below";
  return `The largest nodal von Mises stress is ${percent(Math.abs(points.difference))} ${side} the largest at the integration points, but the elements round the peak agree there to within ${percent(points.spread)}: the difference comes from how deep inside the elements the points lie, as in bending through a few elements, and the nodal value is the better of the two. Elements that agree do not show that the mesh is fine enough for the peak: where it matters, refine the mesh there and check that the peak holds.`;
}

/**
 * What a contour of `quantity` says about the stresses at the integration points of the run
 * (SPEC 11.1; M21.7, ADR-303): the largest over the model there beside the largest at the nodes,
 * and, for von Mises, a warning when the two differ by more than POINT_DIFFERENCE_LIMIT. `shown`
 * writes a value in SI in the contour's unit. Nothing for another quantity, or for a run solved
 * before M21.7. The legend and the report's figures show these lines.
 */
export function pointNotes(
  quantity: Quantity,
  result: Pick<SolveResult, "integrationPoints" | "vonMises" | "tresca"> | null | undefined,
  shown: (value: number) => string,
): string[] {
  const points = result?.integrationPoints;
  if (points === undefined) return [];
  const both = (atPoints: number, atNodes: number | undefined, share = 1) =>
    atNodes === undefined
      ? `Largest in the model: ${shown(share * atPoints)} at the integration points`
      : `Largest in the model: ${shown(share * atPoints)} at the integration points, ${shown(share * atNodes)} at the nodes`;
  switch (quantity) {
    case "vonMises": {
      const note = `${both(points.vonMises.value, result?.vonMises?.max.value)} (${signedPercent(points.difference)})`;
      const limit = 100 * POINT_DIFFERENCE_LIMIT;
      if (points.warned) {
        const why =
          points.spread === undefined ? "" : ` and the elements round the peak disagree by ${percent(points.spread)}`;
        return [note, `Warning: more than ${limit} % apart${why}; refine the mesh where the stress peaks`];
      }
      if (pointAgreement(result) !== null && points.spread !== undefined) {
        return [note, `More than ${limit} % apart, but the elements round the peak agree within ${percent(points.spread)}`];
      }
      return [note];
    }
    case "tresca":
      return [both(points.tresca.value, result?.tresca?.max.value)];
    case "maxShear":
      return [both(points.tresca.value, result?.tresca?.max.value, 0.5)];
    case "principal1":
      return [`Largest in the model: ${shown(points.principal1.value)} at the integration points`];
    case "principal3":
      return [`Smallest in the model: ${shown(points.principal3.value)} at the integration points`];
    default:
      return [];
  }
}

/** The fields.bin field of a modal run holding the shape of a mode, counted from 1 (M6.2). */
export function modeField(mode: number): string {
  return `mode${mode}`;
}

/**
 * A modal run's fields as the result view draws them (M6.2, ADR-071): the shape of `mode` both
 * as the quantity drawn (modeShape) and as the displacement that deforms the model; or a reason
 * there is none. A modal run solved before M6.2 kept no shapes.
 */
export function modeResults(results: ResultFields, mode: number): ResultFields | string {
  const field = results.fields.get(modeField(mode));
  if (field === undefined) {
    return results.fields.size === 0
      ? "This run was solved before ClearFEA kept mode shapes, so it has none. Run the simulation again to see them."
      : `This run has no shape for mode ${mode}. Run the simulation again; if it happens again, report it as a bug.`;
  }
  if (field.components !== 3) {
    return "The result files of this run do not belong together. Run the simulation again; if it happens again, report it as a bug.";
  }
  return {
    vertexCount: results.vertexCount,
    fields: new Map([
      ["modeShape", field],
      ["displacement", field],
    ]),
  };
}

/** A mode shape is drawn with its largest displacement at this share of the model's size
 * (the diagonal of the box around it), since a free vibration has no size of its own (M6.2). */
export const MODE_SHAPE_SHARE = 0.1;

/** The largest safety factor the worker keeps; larger ones and unstressed nodes read as this
 * (ADR-054, worker/clearfea_worker/results/safety.py). */
export const SAFETY_FACTOR_CAP = 15;

/** A value with its display unit, or alone for a dimensionless ratio (unit "1"). */
export function withUnit(text: string, unit: string): string {
  return unit === "1" || unit === "" ? text : `${text} ${unit}`;
}

/** The values a quantity shows, one per vertex: a component of its field, or the field's
 * scalarValues. */
export function quantityValues(field: ResultField, component: number | null): Float32Array {
  if (component === null) return scalarValues(field);
  const out = new Float32Array(field.values.length / field.components);
  for (let v = 0; v < out.length; v++) out[v] = field.values[v * field.components + component] ?? 0;
  return out;
}

/**
 * One component of a vector or tensor field per point, in `frame` (M16.2): `positions` are the
 * points' undeformed coordinates in metres and `size` the model's size. In the global frame, or
 * for a magnitude or scalar, the same as quantityValues.
 */
export function frameValues(
  field: ResultField,
  component: number | null,
  positions: ArrayLike<number>,
  frame: ResultFrame,
  size: number,
): Float32Array {
  if (frame.kind === "global" || component === null) return quantityValues(field, component);
  return quantityValues({ ...field, values: localValues(field.values, field.components, positions, frame, size) }, component);
}

/** One value per vertex: the vector's length for a vector field, the value for a scalar one. */
export function scalarValues(field: ResultField): Float32Array {
  const { components, values } = field;
  if (components === 1) return values;
  const out = new Float32Array(values.length / components);
  for (let v = 0; v < out.length; v++) {
    let sum = 0;
    for (let c = 0; c < components; c++) sum += (values[v * components + c] ?? 0) ** 2;
    out[v] = Math.sqrt(sum);
  }
  return out;
}

export function range(values: Float32Array): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return values.length === 0 ? { min: 0, max: 0 } : { min, max };
}

/** How long one cycle of a moving shape takes on screen at speed 1, in milliseconds: a mode
 * shape's swing (M6.2) or a static shape's growth and back (M17.2). */
export const SWING_PERIOD_MS = 1600;

/** Number of colour bands on the model and in the legend. */
export const BANDS = 9;

/** Band colours from the smallest value (blue) to the largest (red), as hex. */
export const BAND_COLOURS = [
  "#0000ff",
  "#0066ff",
  "#00ccff",
  "#00ffaa",
  "#00ff00",
  "#aaff00",
  "#ffdd00",
  "#ff8800",
  "#ff0000",
] as const;

/** The band edges, smallest first: bands + 1 values from min to max. */
export function bandEdges(min: number, max: number, bands = BANDS): number[] {
  return Array.from({ length: bands + 1 }, (_, k) => min + ((max - min) * k) / bands);
}

/** The colour maps the legend offers (M17.1, ADR-118), each as colours from the smallest value
 * to the largest that the bands are sampled from. Rainbow is the default, and with nine bands
 * its colours are BAND_COLOURS exactly, so a figure drawn before M17 keeps its colours. */
export const COLOUR_MAPS: Record<ColourMap, { label: string; stops: readonly string[] }> = {
  rainbow: { label: "Rainbow", stops: BAND_COLOURS },
  coolWarm: {
    label: "Cool to warm",
    stops: ["#3b4cc0", "#6282ea", "#8db0fe", "#b8d0f9", "#dddddd", "#f5c4ac", "#f49a7b", "#de604d", "#b40426"],
  },
  viridis: {
    label: "Viridis",
    stops: ["#440154", "#472d7b", "#3b528b", "#2c728e", "#21918c", "#28ae80", "#5ec962", "#addc30", "#fde725"],
  },
  greyscale: { label: "Greyscale", stops: ["#1f1f1f", "#f2f2f2"] },
};

/** The fewest and most bands the legend offers. */
export const MIN_BANDS = 3;
export const MAX_BANDS = 16;

/** How the bands are drawn when nothing else is chosen: nine rainbow bands over the values drawn. */
export const DEFAULT_LEGEND: ViewLegend = { bands: BANDS, colourMap: "rainbow", range: null };

/**
 * One colour per band, from the smallest value's to the largest's: the map's stops sampled
 * evenly, its first and last stop at the ends, by straight lines between neighbouring stops.
 */
export function bandColours(map: ColourMap, bands: number): string[] {
  const stops = COLOUR_MAPS[map].stops.map((hex) => Number.parseInt(hex.slice(1), 16));
  const channel = (rgb: number, shift: number) => (rgb >> shift) & 255;
  return Array.from({ length: bands }, (_, k) => {
    const at = bands === 1 ? 0 : (k * (stops.length - 1)) / (bands - 1);
    const lo = Math.min(Math.floor(at), stops.length - 1);
    const hi = Math.min(lo + 1, stops.length - 1);
    const f = at - lo;
    const a = stops[lo] ?? 0;
    const b = stops[hi] ?? 0;
    const mixed = [16, 8, 0].map((shift) => Math.round(channel(a, shift) + f * (channel(b, shift) - channel(a, shift))));
    return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  });
}

/**
 * The legend settings with every value in its allowed range; a fixed range must have max > min.
 * A log scale and continuous colours (M21.11) are kept only when chosen, so settings saved before
 * them read back unchanged.
 */
export function legendSettings(legend: ViewLegend | null | undefined): ViewLegend {
  if (legend == null) return DEFAULT_LEGEND;
  const bands = Math.min(Math.max(Math.round(legend.bands), MIN_BANDS), MAX_BANDS);
  const colourMap = legend.colourMap in COLOUR_MAPS ? legend.colourMap : "rainbow";
  const range =
    legend.range !== null && Number.isFinite(legend.range.min) && Number.isFinite(legend.range.max) && legend.range.max > legend.range.min
      ? legend.range
      : null;
  return {
    bands,
    colourMap,
    ...(legend.scale === "log" ? { scale: "log" as const } : {}),
    ...(legend.continuous === true ? { continuous: true } : {}),
    range,
  };
}

/** Where a value falls between min and max, 0 to 1, for the band texture. */
export function bandCoordinate(value: number, min: number, max: number): number {
  if (!(max > min)) return 0.5;
  return Math.min(Math.max((value - min) / (max - min), 0), 1);
}

/** How many colours continuous colours (M21.11) are drawn from: the colour map sampled finely
 * enough that the texture's steps do not show. */
export const CONTINUOUS_COLOURS = 256;

/** How far below the largest value a log scale reaches at most where the values drawn reach
 * zero or below (M21.11): six decades. */
export const LOG_DECADES = 6;

/** Where a value falls between min and max on a log scale, 0 to 1 (both ends above zero): a
 * value at or below min takes 0, at or above max 1. */
export function logCoordinate(value: number, min: number, max: number): number {
  if (!(max > min) || !(min > 0)) return 0.5;
  if (!(value > min)) return 0;
  return Math.min(Math.log(value / min) / Math.log(max / min), 1);
}

/**
 * The ends of a log scale over the span `min` to `max` (M21.11): the span itself when both ends
 * are above zero; where the span reaches zero or below, from the smallest value above zero drawn
 * (`smallestAbove`), at most LOG_DECADES below max; null when nothing is above zero, or the ends
 * would meet, and the scale stays linear.
 */
export function logEnds(min: number, max: number, smallestAbove: number | null): { min: number; max: number } | null {
  if (!(max > 0)) return null;
  const floor = max / 10 ** LOG_DECADES;
  const low = min > 0 ? min : Math.max(smallestAbove ?? floor, floor);
  return low < max ? { min: low, max } : null;
}

/** The edges of `bands` bands on a log scale from min to max, both above zero: each band's top
 * the same multiple of its bottom. */
export function logEdges(min: number, max: number, bands = BANDS): number[] {
  return Array.from({ length: bands + 1 }, (_, k) => (k === bands ? max : min * (max / min) ** (k / bands)));
}

/**
 * The deformation scale that makes the largest displacement about 5 percent of the model
 * size, rounded down to 1, 2 or 5 times a power of ten. 1 (true scale) if nothing moves or
 * the true deformation is already that large.
 */
export function autoScale(largestDisplacement: number, modelSize: number): number {
  if (!(largestDisplacement > 0) || !(modelSize > 0)) return 1;
  const raw = (0.05 * modelSize) / largestDisplacement;
  if (raw <= 1) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [5, 2, 1].find((m) => m * power <= raw) ?? 1;
  return step * power;
}

/** Positions moved by `scale` times the displacement: x + scale * u per vertex. */
export function deformedPositions(positions: Float32Array, displacement: ResultField, scale: number): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    out[i] = (positions[i] ?? 0) + scale * (displacement.values[i] ?? 0);
  }
  return out;
}

/** The vertices holding the smallest and the largest value (the first of each when several
 * share it), for the min/max markers (M3.3, ADR-052); null when there are no values. */
export function extremeVertices(values: Float32Array): { min: number; max: number } | null {
  if (values.length === 0) return null;
  let min = 0;
  let max = 0;
  for (let v = 1; v < values.length; v++) {
    const value = values[v] ?? 0;
    if (value < (values[min] ?? 0)) min = v;
    if (value > (values[max] ?? 0)) max = v;
  }
  return { min, max };
}

/**
 * The corner of a triangle nearest a point on it: the vertex a probe picks (M3.3, ADR-052), so
 * the probe shows the node's own value from the solver rather than one interpolated for display.
 */
export function nearestCorner(
  positions: Float32Array,
  indices: Uint32Array,
  triangle: number,
  point: readonly [number, number, number],
): number {
  let best = indices[triangle * 3] ?? 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let k = 0; k < 3; k++) {
    const v = indices[triangle * 3 + k] ?? 0;
    const d = Math.hypot(
      (positions[v * 3] ?? 0) - point[0],
      (positions[v * 3 + 1] ?? 0) - point[1],
      (positions[v * 3 + 2] ?? 0) - point[2],
    );
    if (d < distance) {
      distance = d;
      best = v;
    }
  }
  return best;
}
