// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warnings and notes before a run (SPEC 1.4, 6.4, 6.5, 9.3, 10.5 rows 5, 8 and 9; M21.8,
// ADR-310), which the browser shows and the API holds a run to, from one set of words.
//
// SPEC 1.4: an Error stops the run, a Warning lets it go once the user has acknowledged it, and
// Info is said and asks for nothing. M21.8 settles the acknowledgement for every Warning before a
// run at once (ADR-310): the supports' modal Warnings (heldMotions.ts), the sanity ranges and unit
// pitfall guards below, a load on faces a support holds and a body held on every face (M22.21,
// ADR-400), the bodies meshed without proximity capture (M20.29, ADR-254), the line
// load on hexahedra with reduced integration (M21.3, ADR-296), the bodies that cross each other
// (M20.9d, ADR-304), whose words moved here from the web app so that the API says the same, and a
// body that intersects itself (M22.39, ADR-424). The quality gate's own acknowledgement (M20.35,
// M20.36) is apart and unchanged.
//
// A sanity range is not a limit of the solver: a value outside it may be meant, so it is a Warning,
// never an Error, and says which unit would bring the number inside the range where one does, the
// pitfall it guards against (a density typed in kg/m³ that was meant in t/mm³).

import { cross, GLOBAL_AXES, itemAxes, type Vector3 } from "./coordinates";
import type { AxisPoint, IsotropicMaterial, Load, MeshQuality, Quantity, SimulationSpec, SolveResult, Support } from "./generated/simulation";
import { MAX_MODES } from "./estimator";
import type { HeldCheck } from "./heldMotions";
import { factorSum, hasLoadCases } from "./loadCases";
import { type ToleranceTopology, toleranceWarning } from "./meshTolerance";
import { scaledSetupChecks } from "./scaledSetup";
import {
  bodyLabels,
  hasBodyLoad,
  isModal,
  loadHasFaces,
  loadsTaken,
  propertyTable,
  solvedSetup,
  solvesStress,
  solvesTemperature,
  staticTemperatures,
  supportEdges,
  supportKinds,
  takesSupports,
  temperaturesByFormula,
  usesTable,
} from "./simulation";
import { unitsTable } from "./units";

/** A Warning or a note before a run: ``item`` is the tree node it is about, ``id`` what an acknowledgement names. */
export type RunCheck = { item: string; id: string; severity: "warning" | "info"; message: string };

/** The parts of topology.json the checks read. */
export interface CheckTopology {
  bodies: readonly { tag: number; name?: string; volume?: number; fingerprint?: { centre?: readonly number[] } }[];
  faces: readonly { tag: number; type?: string; bodies?: readonly number[]; area?: number; bbox?: readonly number[] }[];
  edges?: readonly { tag: number; faces?: readonly number[]; points?: readonly number[]; length?: number }[];
  bonds?: readonly { faces: readonly [number, number]; bodies: readonly [number, number]; overlap?: number }[];
  /** The diagonal of the model's box, metres. */
  size?: number;
  bondTolerance?: number;
  check?: {
    checks: readonly { check: string; asks?: boolean; value?: number | null; items: readonly { bodies: readonly number[]; value?: number | null; text?: string }[] }[];
  } | null;
  /** The preparation's records of its steps: a scale step's factor scales the model's tolerance (M22.12). */
  changes?: ToleranceTopology["changes"];
}

type Kind = keyof typeof unitsTable.kinds & string;

/** A quantity in SI, or null when it is not entered or its unit is not one of the kind's. */
function si(q: Quantity | null | undefined, kind: Kind): number | null {
  if (q === null || q === undefined) return null;
  const unit = unitsTable.kinds[kind]?.units[q.unit];
  return unit === undefined ? null : q.value * unit.factor + (unit.offset ?? 0);
}

/** An SI value in a unit of the kind. */
function inUnit(value: number, kind: Kind, unit: string): number {
  const u = unitsTable.kinds[kind]?.units[unit];
  return u === undefined ? value : (value - (u.offset ?? 0)) / u.factor;
}

/** A number to three significant digits: 1,000,000 with commas, 7.85e-9 and 2.1e14 with a power of ten. */
export function shortNumber(x: number): string {
  if (x === 0 || !Number.isFinite(x)) return `${x}`;
  const r = Number(x.toPrecision(3));
  const size = Math.abs(r);
  if (size >= 1e9 || size < 1e-3) {
    const [mantissa, power] = r.toExponential(2).split("e");
    return `${Number(mantissa)}e${Number(power)}`;
  }
  if (Number.isInteger(r)) return r.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${r}`;
}

/** "250 MPa": a quantity as entered. */
function written(q: Quantity): string {
  return `${shortNumber(q.value)} ${q.unit}`;
}

/** "1,000 to 1,000,000 MPa": a range of SI values in a unit of the kind. */
function rangeIn(lo: number, hi: number, kind: Kind, unit: string): string {
  return `${shortNumber(inUnit(lo, kind, unit))} to ${shortNumber(inUnit(hi, kind, unit))} ${unit}`;
}

/** The first other unit of the kind (of ``among``, when given) in which the number entered falls inside the range, or null. */
function meantUnit(q: Quantity, kind: Kind, inside: (value: number) => boolean, among?: readonly string[]): string | null {
  for (const [name, u] of Object.entries(unitsTable.kinds[kind]?.units ?? {})) {
    if (name === q.unit || (among !== undefined && !among.includes(name))) continue;
    if (inside(q.value * u.factor + (u.offset ?? 0))) return name;
  }
  return null;
}

/** " If you meant 210 GPa, change its unit." where a unit would bring it inside, else "". */
function meantWords(q: Quantity, kind: Kind, inside: (value: number) => boolean, its = "its", among?: readonly string[]): string {
  const unit = meantUnit(q, kind, inside, among);
  return unit === null ? "" : ` If you meant ${shortNumber(q.value)} ${unit}, change ${its} unit.`;
}

/** Young's modulus of metals, ceramics and most plastics, pascals (SPEC 6.4: 1e3 to 1e6 MPa). */
export const MODULUS_RANGE = [1e9, 1e12] as const;
/** Densities of solids from light foams to the densest metals, kg/m³ (SPEC 6.4, 6.5: the tonne/mm³ against kg/m³ pitfall). */
export const DENSITY_RANGE = [10, 30000] as const;
/** Thermal expansion of solids, 1/K (SPEC 6.4); zero is taken as meant. */
export const EXPANSION_RANGE = [1e-7, 1e-4] as const;
/** Film coefficients from still air to condensing steam, W/(m²·K) (SPEC 6.5). */
export const FILM_RANGE = [1, 1e5] as const;
/** Accelerations from a hundredth of standard gravity to 500 times it, m/s² (SPEC 9.3: mm/s² against m/s²). */
export const ACCELERATION_RANGE = [0.0980665, 4903.325] as const;
/** A prescribed displacement larger than this share of the model's size is beyond a small-displacement analysis. */
export const DISPLACEMENT_SHARE = 0.1;
/** Without a yield strength, a stress above this share of Young's modulus makes strains of a percent or more. */
export const MODULUS_SHARE = 0.01;

const within =
  ([lo, hi]: readonly [number, number]) =>
  (value: number) =>
    value >= lo && value <= hi;

/** The materials the bodies use, each once, in the setup's order. */
function usedMaterials(spec: SimulationSpec): IsotropicMaterial[] {
  const used = new Set(spec.bodies.map((b) => b.material));
  return spec.materials.filter((m) => used.has(m.id));
}

/**
 * The value of a property the analysis reads: the table's rows where it reads the table (each with
 * the table's unit and its row number), else the single value.
 */
function readValues(spec: SimulationSpec, material: IsotropicMaterial, property: "youngsModulus" | "thermalExpansion"): { q: Quantity; row: number | null }[] {
  if (usesTable(spec, material, property)) {
    const table = propertyTable(material, property);
    return (table?.rows ?? []).flatMap((r, k) => (r.value === null || table?.unit === undefined ? [] : [{ q: { value: r.value, unit: table.unit }, row: k + 1 }]));
  }
  const value = material[property] ?? null;
  return value === null ? [] : [{ q: value, row: null }];
}

/** The sanity ranges of SPEC 6.4 on the values the analysis reads of each material a body uses. */
function materialWarnings(spec: SimulationSpec): RunCheck[] {
  const out: RunCheck[] = [];
  const add = (material: IsotropicMaterial, rule: string, message: string) =>
    out.push({ item: material.id, id: `sanity:${material.id}:${rule}`, severity: "warning", message });
  for (const material of usedMaterials(spec)) {
    const of = `of material "${material.name}"`;
    if (solvesStress(spec) || isModal(spec)) {
      for (const { q, row } of readValues(spec, material, "youngsModulus")) {
        const value = si(q, "pressure");
        if (value === null || within(MODULUS_RANGE)(value)) continue;
        const where = row === null ? `Young's modulus ${of} is ${written(q)}` : `The Young's modulus table ${of} gives ${written(q)} in row ${row}`;
        add(
          material,
          "youngsModulus",
          `${where}, outside ${rangeIn(MODULUS_RANGE[0], MODULUS_RANGE[1], "pressure", q.unit)}, where metals, ceramics and most plastics lie.` +
            meantWords(q, "pressure", within(MODULUS_RANGE)) +
            ` If the material is this ${value < MODULUS_RANGE[0] ? "flexible" : "stiff"}, run with it as it is.`,
        );
        break;
      }
    }
    const density = material.density ?? null;
    const densityValue = si(density, "density");
    if ((isModal(spec) || hasBodyLoad(spec)) && density !== null && densityValue !== null && !within(DENSITY_RANGE)(densityValue)) {
      add(
        material,
        "density",
        `The density ${of} is ${written(density)}, outside ${rangeIn(DENSITY_RANGE[0], DENSITY_RANGE[1], "density", density.unit)}, where solids lie.` +
          meantWords(density, "density", within(DENSITY_RANGE)),
      );
    }
    if (staticTemperatures(spec)) {
      for (const { q, row } of readValues(spec, material, "thermalExpansion")) {
        const value = si(q, "thermalExpansion");
        if (value === null || value === 0 || within(EXPANSION_RANGE)(Math.abs(value))) continue;
        const where = row === null ? `The thermal expansion ${of} is ${written(q)}` : `The thermal expansion table ${of} gives ${written(q)} in row ${row}`;
        add(
          material,
          "thermalExpansion",
          `${where}, outside ${rangeIn(EXPANSION_RANGE[0], EXPANSION_RANGE[1], "thermalExpansion", q.unit)} either way, where solids lie.` +
            meantWords(q, "thermalExpansion", (v) => within(EXPANSION_RANGE)(Math.abs(v))),
        );
        break;
      }
    }
    // ADR-275 left this to M21.8: a metal's tensile strength is at or above its yield strength.
    const [yieldStrength, tensile] = [si(material.yieldStrength, "pressure"), si(material.tensileStrength, "pressure")];
    if (yieldStrength !== null && tensile !== null && tensile < yieldStrength && material.yieldStrength && material.tensileStrength) {
      add(
        material,
        "strengths",
        `The tensile strength ${of} (${written(material.tensileStrength)}) is below its yield strength (${written(material.yieldStrength)}). A material's tensile strength is at or above its yield strength: check the two values.`,
      );
    }
  }
  return out;
}

/** The materials of the bodies of the faces, by body tag. */
function materialsOfFaces(spec: SimulationSpec, topology: CheckTopology, faces: readonly number[]): IsotropicMaterial[] {
  const bodyMaterial = new Map(spec.bodies.map((b) => [b.tag, b.material]));
  const materials = new Map(spec.materials.map((m) => [m.id, m]));
  const tags = new Set(faces);
  const out = new Map<string, IsotropicMaterial>();
  for (const face of topology.faces) {
    if (!tags.has(face.tag)) continue;
    for (const body of face.bodies ?? []) {
      const material = materials.get(bodyMaterial.get(body) ?? "");
      if (material !== undefined) out.set(material.id, material);
    }
  }
  return [...out.values()];
}

/**
 * The lowest stress a load's materials can take in a linear analysis, with its words: the lowest
 * yield strength among them, or, where none gives one, a hundredth of the lowest Young's modulus
 * (strains of a percent or more). Null when neither is entered.
 */
function stressLimit(materials: readonly IsotropicMaterial[]): { value: number; words: string } | null {
  const yields = materials.flatMap((m) => {
    const v = si(m.yieldStrength, "pressure");
    return v === null || m.yieldStrength == null ? [] : [{ v, m, q: m.yieldStrength }];
  });
  if (yields.length > 0) {
    const low = yields.reduce((a, b) => (b.v < a.v ? b : a));
    return { value: low.v, words: `the yield strength of material "${low.m.name}" (${written(low.q)})` };
  }
  const moduli = materials.flatMap((m) => {
    const v = si(m.youngsModulus, "pressure");
    return v === null || m.youngsModulus === null ? [] : [{ v, m, q: m.youngsModulus }];
  });
  if (moduli.length === 0) return null;
  const low = moduli.reduce((a, b) => (b.v < a.v ? b : a));
  return {
    value: low.v * MODULUS_SHARE,
    words: `a hundredth of Young's modulus of material "${low.m.name}" (${shortNumber(low.q.value * MODULUS_SHARE)} ${low.q.unit}), which makes strains of a percent or more`,
  };
}

/** The length of the vector of a load's components in SI, the unit they share (or null), or null when one is not entered. */
function vectorOf(components: readonly (Quantity | null | undefined)[], kind: Kind): { size: number; unit: string | null; first: Quantity } | null {
  let sum = 0;
  let first: Quantity | null = null;
  const units = new Set<string>();
  for (const c of components) {
    if (c === null || c === undefined) continue;
    const v = si(c, kind);
    if (v === null) return null;
    sum += v * v;
    units.add(c.unit);
    if (first === null || Math.abs(c.value) > Math.abs(first.value)) first = c;
  }
  if (first === null) return null;
  return { size: Math.sqrt(sum), unit: units.size === 1 ? first.unit : null, first };
}

/** A stress in the unit a load's own pressure-like words read best in: MPa. */
function megapascals(pascals: number): string {
  return `${shortNumber(pascals / 1e6)} MPa`;
}

/** SPEC 9.3's Warnings on load magnitudes and SPEC 6.5's on film coefficients and radiation in °C. */
function loadWarnings(spec: SimulationSpec, topology: CheckTopology): RunCheck[] {
  const out: RunCheck[] = [];
  const taken = new Set(loadsTaken(spec.analysis, temperaturesByFormula(spec)));
  const add = (load: Load, rule: string, message: string, severity: RunCheck["severity"] = "warning") =>
    out.push({ item: load.id, id: `sanity:${load.id}:${rule}`, severity, message });
  const areas = new Map(topology.faces.map((f) => [f.tag, f.area]));
  // A suppressed load is not solved, so it is not checked (M21.9, ADR-312).
  for (const load of solvedSetup(spec).loads) {
    if (!taken.has(load.type)) continue;
    const name = `Load "${load.name}"`;
    if (load.type === "pressure" && load.magnitude !== null) {
      const p = si(load.magnitude, "pressure");
      const limit = stressLimit(materialsOfFaces(spec, topology, load.faces));
      if (p !== null && limit !== null && Math.abs(p) > limit.value) {
        add(
          load,
          "magnitude",
          `${name} is a pressure of ${written(load.magnitude)}, above ${limit.words}. A linear analysis does not follow a material past it: check the value and its unit.`,
        );
      }
    } else if (load.type === "force" || load.type === "bearing" || load.type === "remote") {
      const force = vectorOf(load.type === "remote" ? [load.force.x, load.force.y, load.force.z] : [load.x, load.y, load.z], "force");
      const area = load.faces.reduce((sum, f) => sum + (areas.get(f) ?? Number.NaN), 0);
      const limit = stressLimit(materialsOfFaces(spec, topology, load.faces));
      if (force === null || !(area > 0) || limit === null) continue;
      const mean = force.size / area;
      if (mean > limit.value) {
        add(
          load,
          "magnitude",
          `${name} is a force of ${shortNumber(force.size / 1000)} kN on faces of ${shortNumber(area * 1e6)} mm² in all, a mean stress of ${megapascals(mean)}, above ${limit.words}. Check the value and its unit.`,
        );
      }
    } else if (load.type === "gravity" || load.type === "acceleration" || load.type === "hydrostatic") {
      const g = vectorOf(load.type === "hydrostatic" ? [load.gravity.x, load.gravity.y, load.gravity.z] : [load.x, load.y, load.z], "acceleration");
      if (g !== null && g.size > 0 && !within(ACCELERATION_RANGE)(g.size)) {
        const hint = g.unit === null ? "" : meantWords({ value: g.size / (unitsTable.kinds.acceleration?.units[g.unit]?.factor ?? 1), unit: g.unit }, "acceleration", within(ACCELERATION_RANGE), "the components'");
        add(
          load,
          "acceleration",
          `${name} is an acceleration of ${shortNumber(g.size)} m/s², ${shortNumber(g.size / 9.80665)} times standard gravity, outside a hundredth to 500 times it.${hint}`,
        );
      }
      if (load.type === "hydrostatic" && load.fluidDensity !== null) {
        const rho = si(load.fluidDensity, "density");
        if (rho !== null && !within(DENSITY_RANGE)(rho)) {
          add(
            load,
            "density",
            `${name} gives the fluid a density of ${written(load.fluidDensity)}, outside ${rangeIn(DENSITY_RANGE[0], DENSITY_RANGE[1], "density", load.fluidDensity.unit)}.` +
              meantWords(load.fluidDensity, "density", within(DENSITY_RANGE)),
          );
        }
      }
    } else if (load.type === "centrifugal" && load.angularVelocity !== null) {
      const omega = si(load.angularVelocity, "angularVelocity");
      const radius = farthest(load, topology);
      if (omega === null || radius === null) continue;
      // Each material against its own limit: a steel body's ρω²r² is not held to a plastic body's
      // yield strength. The radius is the model's farthest point from the axis.
      const over = usedMaterials(spec).flatMap((m) => {
        const density = si(m.density, "density");
        const limit = stressLimit([m]);
        return density === null || limit === null ? [] : [{ m, density, limit, stress: density * omega * omega * radius * radius }];
      });
      const worst = over.reduce<(typeof over)[number] | null>((w, o) => (o.stress > o.limit.value && (w === null || o.stress / o.limit.value > w.stress / w.limit.value) ? o : w), null);
      if (worst !== null) {
        const ok = (w: number) => over.every((o) => o.density * w * w * radius * radius <= o.limit.value);
        add(
          load,
          "speed",
          `${name} turns the model at ${written(load.angularVelocity)}, which ${shortNumber(radius * 1000)} mm from its axis gives material "${worst.m.name}" a stress of the order of ${megapascals(worst.stress)} (density × speed² × radius², a thin ring's), above ${worst.limit.words}.` +
            // A speed is too high for the part or was typed in rad/s for rpm; a slower unit of
            // the table (°/s) would always pass and says nothing.
            meantWords(load.angularVelocity, "angularVelocity", ok, "its", ["rpm"]),
        );
      }
    } else if (load.type === "convection" && load.coefficient !== null) {
      const h = si(load.coefficient, "heatTransferCoefficient");
      if (h !== null && !within(FILM_RANGE)(h)) {
        add(
          load,
          "coefficient",
          `${name} has a film coefficient of ${written(load.coefficient)}, outside ${rangeIn(FILM_RANGE[0], FILM_RANGE[1], "heatTransferCoefficient", load.coefficient.unit)}, from still air to condensing steam.` +
            meantWords(load.coefficient, "heatTransferCoefficient", within(FILM_RANGE)),
        );
      }
    } else if (load.type === "radiation" && load.ambientTemperature !== null && load.ambientTemperature.unit !== "K") {
      const kelvin = si(load.ambientTemperature, "temperature");
      if (kelvin !== null) {
        add(
          load,
          "kelvin",
          `${name} has its ambient temperature in ${load.ambientTemperature.unit}: ${written(load.ambientTemperature)} is written to the solver as ${shortNumber(kelvin)} K, since radiation needs absolute temperatures.`,
          "info",
        );
      }
    }
  }
  return out;
}

/**
 * The largest distance from a centrifugal load's axis of the model, or null when not known: of the
 * points along its edges (topology.json), where a part turned about the axis has its rim, else of
 * the corners of its faces' boxes, which stand up to √2 farther out than a round part's rim.
 */
function farthest(load: Extract<Load, { type: "centrifugal" }>, topology: CheckTopology): number | null {
  const point = (["x", "y", "z"] as const).map((a) => si(load.axisPoint[a], "length"));
  const direction = (["x", "y", "z"] as const).map((a) => load.axisDirection[a]);
  if (point.some((v) => v === null) || direction.some((v) => v === null)) return null;
  const [px, py, pz] = point as [number, number, number];
  const [dx, dy, dz] = direction as [number, number, number];
  const length = Math.hypot(dx, dy, dz);
  if (!(length > 0)) return null;
  const from = (x: number, y: number, z: number) => {
    const [vx, vy, vz] = [x - px, y - py, z - pz];
    const along = (vx * dx + vy * dy + vz * dz) / length;
    return Math.sqrt(Math.max(0, vx ** 2 + vy ** 2 + vz ** 2 - along * along));
  };
  let far = 0;
  for (const edge of topology.edges ?? []) {
    const p = edge.points ?? [];
    for (let k = 0; k + 2 < p.length; k += 3) far = Math.max(far, from(p[k] ?? 0, p[k + 1] ?? 0, p[k + 2] ?? 0));
  }
  if (far > 0) return far;
  for (const face of topology.faces) {
    const b = face.bbox;
    if (b === undefined || b.length < 6) return null;
    for (const x of [b[0], b[3]]) {
      for (const y of [b[1], b[4]]) {
        for (const z of [b[2], b[5]]) far = Math.max(far, from(x ?? 0, y ?? 0, z ?? 0));
      }
    }
  }
  return far > 0 ? far : null;
}

/** A prescribed displacement larger than a tenth of the model (SPEC 9.3: a magnitude implausible for the body's size). */
function supportWarnings(spec: SimulationSpec, topology: CheckTopology): RunCheck[] {
  const size = topology.size;
  if (!solvesStress(spec) || size === undefined || !(size > 0)) return [];
  const out: RunCheck[] = [];
  for (const support of solvedSetup(spec).supports) {
    if (support.type !== "displacement") continue;
    for (const axis of ["x", "y", "z"] as const) {
      const c = support[axis];
      if (c === null || c === "free") continue;
      const value = si(c, "length");
      if (value === null || Math.abs(value) <= DISPLACEMENT_SHARE * size) continue;
      out.push({
        item: support.id,
        id: `sanity:${support.id}:${axis}`,
        severity: "warning",
        message:
          `${supportKinds[support.type]} "${support.name}" moves its faces ${written(c)} along ${axis}, more than a tenth of the model's size (${shortNumber(size * 1000)} mm across). ` +
          `A linear analysis is for small displacements: check the value and its unit.${meantWords(c, "length", (v) => Math.abs(v) <= DISPLACEMENT_SHARE * size)}`,
      });
      break;
    }
  }
  return out;
}

/**
 * A prescribed displacement acts in every load case (M21.4, ADR-317), so a combination whose
 * factors do not add up to 1 moves its faces that many times as far: a Warning on each such
 * combination of a setup whose displacement moves its faces. A combination is the user's to
 * define, so it may be meant (a displacement case on its own, factored).
 */
function loadCaseWarnings(spec: SimulationSpec): RunCheck[] {
  const solved = solvedSetup(spec);
  if (!hasLoadCases(solved)) return [];
  return [...bearingCombinationWarnings(solved), ...displacementCombinationWarnings(solved)];
}

/**
 * A bearing load is not linear in its sign (M21.4, ADR-317): it pushes only on the half of its
 * faces its force points to (p0 cos θ there, nothing on the other half; deck/loads/bearing.py),
 * so a load case of it times a negative factor pulls on that half, which no pin does, where a
 * bearing load of the reversed force pushes on the other half; and two bearing loads on faces
 * they share add up to two half-loads, not to the bearing load of their combined force. Measured
 * on a lug fixed at one end: −1 × a bearing load case against a run of the force reversed, the
 * largest von Mises stress 8 % low and the largest first principal stress twice as high. A
 * Warning on each combination that takes a load case holding a bearing load with a negative
 * factor, and on each that adds different bearing loads on a face they share.
 */
function bearingCombinationWarnings(solved: SimulationSpec): RunCheck[] {
  const bearings = new Map(solved.loads.filter((l) => l.type === "bearing").map((l) => [l.id, l]));
  if (bearings.size === 0) return [];
  const cases = new Map((solved.loadCases ?? []).map((c) => [c.id, c]));
  const out: RunCheck[] = [];
  for (const combination of solved.combinations ?? []) {
    const taken = combination.terms
      .filter((term) => term.factor !== 0)
      .flatMap((term) => {
        const own = cases.get(term.loadCase);
        return (own?.loads ?? []).flatMap((id) => {
          const load = bearings.get(id);
          return load === undefined || own === undefined ? [] : [{ factor: term.factor, loadCase: own, load }];
        });
      });
    const reversed = taken.find((entry) => entry.factor < 0);
    if (reversed !== undefined) {
      out.push({
        item: combination.id,
        id: `loadcases:${combination.id}:bearing-reversed`,
        severity: "warning",
        message:
          `Combination "${combination.name}" takes load case "${reversed.loadCase.name}" with the factor ${shortNumber(reversed.factor)}, and its bearing load "${reversed.load.name}" pushes only on the half of its faces its force points to: ` +
          "times a negative factor it pulls on that half, which a pin cannot do, so the combination is not a run of the force reversed. To reverse a bearing load, add one whose force points the other way to a load case, with a positive factor.",
      });
    }
    const distinct = [...new Map(taken.map((entry) => [entry.load.id, entry.load])).values()];
    const pair = distinct.flatMap((a, k) => distinct.slice(k + 1).filter((b) => b.faces.some((face) => a.faces.includes(face))).map((b) => [a, b] as const))[0];
    if (pair !== undefined) {
      out.push({
        item: combination.id,
        id: `loadcases:${combination.id}:bearing-sum`,
        severity: "warning",
        message:
          `Combination "${combination.name}" adds bearing loads "${pair[0].name}" and "${pair[1].name}" on the same faces: each pushes only on the half of the faces its own force points to, ` +
          "so their sum is not the bearing load of the combined force a pin would carry. Where one pin carries both, give a load case a bearing load of the combined force.",
      });
    }
  }
  return out;
}

/** The Warning for a prescribed displacement in a combination whose factors do not add up to 1 (above). */
function displacementCombinationWarnings(solved: SimulationSpec): RunCheck[] {
  const moving = solved.supports.find(
    (s) =>
      s.type === "displacement" &&
      (["x", "y", "z"] as const).some((axis) => {
        const c = s[axis];
        return c !== null && c !== "free" && c.value !== 0;
      }),
  );
  if (moving === undefined) return [];
  const out: RunCheck[] = [];
  for (const combination of solved.combinations ?? []) {
    const sum = factorSum(combination);
    if (Math.abs(sum - 1) <= 1e-9) continue;
    out.push({
      item: combination.id,
      id: `loadcases:${combination.id}:displacement`,
      severity: "warning",
      message:
        `The factors of combination "${combination.name}" add up to ${shortNumber(sum)}, and ${supportKinds.displacement.toLowerCase()} "${moving.name}" acts in every load case, ` +
        `so in the combination it moves its faces ${shortNumber(sum)} times as far as it says. Check that this is meant, or make the factors add up to 1.`,
    });
  }
  return out;
}

// The Warnings for supports and loads on the same faces (SPEC 10.5; M22.21, ADR-400; M22.30,
// ADR-414). The nodal forces of a load on a face are at that face's own nodes, so where a support
// holds those nodes in every direction, or in the one the load acts in (a pressure on a symmetry
// face), they go into the reactions and leave the displacements and the stresses as they were: a
// load typed in full, on the wrong face, that does nothing. A load may be meant so (a pressure on
// every wet face, one of them clamped), hence never an Error.

/** The load types that give a total for all the faces, edges or vertices they act on: a held one takes its share of it. */
const TOTALS: ReadonlySet<Load["type"]> = new Set(["force", "bearing", "remote"]);

/** The load types that put forces on the nodes of faces, edges or vertices. */
const MECHANICAL: ReadonlySet<Load["type"]> = new Set([...TOTALS, "pressure", "pressure_formula", "hydrostatic", "line"]);

/** The load types that act along the normal of their faces and in no other direction. */
const NORMAL: ReadonlySet<Load["type"]> = new Set(["pressure", "pressure_formula", "hydrostatic", "bearing"]);

/** Whether a support holds what it is on in every direction: fixed, or with no direction free. */
function holdsAll(s: Support): boolean {
  if (s.type === "fixed") return true;
  if (s.type === "displacement") return (["x", "y", "z"] as const).every((axis) => s[axis] !== "free");
  if (s.type === "cylindrical") return (["radial", "tangential", "axial"] as const).every((direction) => s[direction] === "fixed");
  return false;
}

/** The largest sine of the angle between two directions that count as one (under a hundredth of a degree). */
const SAME_DIRECTION = 1e-4;

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The vector at length 1, or null where it is shorter than ``least``. */
function unit(v: Vector3, least = 0): Vector3 | null {
  const length = Math.hypot(...v);
  return length > least ? [v[0] / length, v[1] / length, v[2] / length] : null;
}

/** The directions with those that add nothing left out: none to three, at right angles to each other. */
function span(directions: readonly Vector3[]): Vector3[] {
  const out: Vector3[] = [];
  for (const d of directions) {
    const rest = out.reduce<Vector3>((v, o) => [v[0] - dot(d, o) * o[0], v[1] - dot(d, o) * o[1], v[2] - dot(d, o) * o[2]], d);
    const next = unit(rest, SAME_DIRECTION);
    if (next !== null) out.push(next);
  }
  return out;
}

/** Whether a support that holds these directions takes the whole of a load along ``d``. */
const spans = (directions: readonly Vector3[], d: Vector3) => directions.length > 0 && span([...directions, d]).length === span(directions).length;

/** What a face's edges tell of its surface, since topology.json gives no normals: the normal of a flat face, the axis of a cylinder. */
type Shape = { normal: Vector3 | null; axis: Vector3 | null };
const UNKNOWN: Shape = { normal: null, axis: null };

/** Two directions at right angles to ``axis`` and to each other: a pressure on a cylinder acts along both. */
function across(axis: Vector3): readonly [Vector3, Vector3] {
  const least = axis.reduce((low, c, k) => (Math.abs(c) < Math.abs(axis[low] ?? 0) ? k : low), 0);
  const a = unit(cross(axis, GLOBAL_AXES[least] ?? GLOBAL_AXES[0])) ?? GLOBAL_AXES[0];
  return [a, cross(axis, a)];
}

/**
 * The normal of a flat face is the one of the plane through three points of its edges as far apart
 * as they come, inclined faces included; the axis of a cylindrical face is along any straight edge
 * of it, since a straight line on a cylinder is parallel to its axis (a whole bore has its seam).
 * The points have seven digits, so a narrow face far from the origin may miss a direction it has
 * by more than SAME_DIRECTION, which gives no Warning.
 */
function shapeOf(type: string | undefined, edges: readonly (readonly number[])[]): Shape {
  const minus = (a: Vector3, b: Vector3): Vector3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const farthest = (all: readonly Vector3[]) => all.reduce<Vector3>((far, v) => (dot(v, v) > dot(far, far) ? v : far), [0, 0, 0]);
  const points = (edge: readonly number[]) => Array.from({ length: Math.floor(edge.length / 3) }, (_, k): Vector3 => [edge[3 * k] ?? 0, edge[3 * k + 1] ?? 0, edge[3 * k + 2] ?? 0]);
  if (type === "plane") {
    const [first, ...rest] = edges.flatMap(points);
    if (first === undefined) return UNKNOWN;
    const from = rest.map((p) => minus(p, first));
    const long = farthest(from);
    return { normal: unit(farthest(from.map((v) => cross(v, long)))), axis: null };
  }
  if (type !== "cylinder") return UNKNOWN;
  // An edge of two points is a straight line (geometry/importer.py, `edges`).
  const lines = edges.map(points).flatMap(([a, b, more]) => (a !== undefined && b !== undefined && more === undefined ? [minus(b, a)] : []));
  return { normal: null, axis: unit(farthest(lines)) };
}

/** The shapes of the topology's faces, each worked out once, when asked for. */
function shapes(topology: CheckTopology): (face: number) => Shape {
  const types = new Map(topology.faces.map((f) => [f.tag, f.type]));
  const edges = new Map<number, (readonly number[])[]>();
  for (const edge of topology.edges ?? []) {
    for (const face of edge.faces ?? []) {
      const own = edges.get(face);
      if (own === undefined) edges.set(face, [edge.points ?? []]);
      else own.push(edge.points ?? []);
    }
  }
  const known = new Map<number, Shape>();
  return (face) => {
    const shape = known.get(face) ?? shapeOf(types.get(face), edges.get(face) ?? []);
    known.set(face, shape);
    return shape;
  };
}

/** The direction a force or a line load acts in, or null: not entered, 0, or a load that has no single one. */
function loadDirection(spec: SimulationSpec, load: Load): Vector3 | null {
  if (load.type !== "force" && load.type !== "line") return null;
  const axes = itemAxes(spec, load);
  const kind: Kind = load.type === "line" ? "forcePerLength" : "force";
  const [x, y, z] = [si(load.x, kind), si(load.y, kind), si(load.z, kind)];
  if (axes === null || x === null || y === null || z === null) return null;
  const at = (k: 0 | 1 | 2) => x * axes[0][k] + y * axes[1][k] + z * axes[2][k];
  return unit([at(0), at(1), at(2)]);
}

/** A support where a load acts, and its faces there: the loaded face, or those the loaded edge or vertex lies on. */
type Hold = { support: Support; faces: number[] };

/** The directions a support holds that are the same all over what it is on: a cylindrical support's radial one turns with its face. */
function heldDirections(spec: SimulationSpec, { support, faces }: Hold, shape: (face: number) => Shape): readonly Vector3[] {
  if (support.type === "displacement") {
    const axes = itemAxes(spec, support);
    return axes === null ? [] : axes.filter((_, k) => support[(["x", "y", "z"] as const)[k] ?? "x"] !== "free");
  }
  if (support.type === "frictionless" || support.type === "symmetry") return faces.map((face) => shape(face).normal).filter((n) => n !== null);
  if (support.type !== "cylindrical") return [];
  // Radial and tangential together hold every direction across the axis.
  const round = support.radial === "fixed" && support.tangential === "fixed";
  return faces.flatMap((face) => {
    const { axis } = shape(face);
    return axis === null ? [] : [...(round ? across(axis) : []), ...(support.axial === "fixed" ? [axis] : [])];
  });
}

/** The directions a load has a part in, on the face ``loaded`` where it is on faces; null where they are not known. */
function actingAlong(spec: SimulationSpec, load: Load, shape: (face: number) => Shape, loaded: number | undefined): readonly Vector3[] | null {
  if (!NORMAL.has(load.type)) {
    const direction = loadDirection(spec, load);
    return direction === null ? null : [direction];
  }
  const { normal, axis } = loaded === undefined ? UNKNOWN : shape(loaded);
  return normal !== null ? [normal] : axis !== null ? across(axis) : null;
}

/**
 * The supports that take all of a load on one face, edge or vertex, and the directions they do it
 * in: every one, that of the load, or the radial one of a cylindrical face. No support where a part
 * of the load is left to the part. ``trace``: on the facets of a curved face the load is not quite
 * along the directions held, so a trace of it is left (ADR-414).
 */
type Taken = { by: readonly Support[]; held: "every" | "load" | "radial"; trace?: boolean };

function takenBy(spec: SimulationSpec, load: Load, on: readonly Hold[], shape: (face: number) => Shape, loaded?: number): Taken {
  const all = on.filter((h) => holdsAll(h.support));
  if (all.length > 0) return { by: all.map((h) => h.support), held: "every" };
  const directions = on.map((h) => ({ support: h.support, held: heldDirections(spec, h, shape) })).filter((h) => h.held.length > 0);
  // Supports that leave a direction free each may hold every one between them.
  if (span(directions.flatMap((h) => h.held)).length === 3) return { by: directions.map((h) => h.support), held: "every" };
  if (NORMAL.has(load.type)) {
    const flat = on.filter((h) => h.support.type === "frictionless" || h.support.type === "symmetry");
    if (flat.length > 0) return { by: flat.map((h) => h.support), held: "load" };
    const radial = on.filter((h) => h.support.type === "cylindrical" && h.support.radial === "fixed");
    if (radial.length > 0) return { by: radial.map((h) => h.support), held: "radial", trace: true };
  }
  const along = actingAlong(spec, load, shape, loaded);
  if (along === null) return { by: [], held: "load" };
  const takes = (held: readonly Vector3[]) => along.every((d) => spans(held, d));
  const alone = directions.filter((h) => takes(h.held));
  const between = takes(directions.flatMap((h) => h.held)) ? directions : [];
  return { by: (alone.length > 0 ? alone : between).map((h) => h.support), held: "load", trace: along.length > 1 };
}

/** 'fixed support "A"', 'fixed support "A" and prescribed displacement "B"', and past three names 'and 2 more supports'. */
function listedSupports(supports: readonly Support[]): string {
  const names = supports.map((s) => `${supportKinds[s.type].toLowerCase()} "${s.name}"`);
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more supports`] : names;
  return shown.length === 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** What a load acts on, face by face, edge by edge or vertex by vertex, each with the supports that take all of the load there. */
type LoadParts = { one: string; many: string; parts: ({ tag: number } & Taken)[] };

/** Reads what the setup's supports take of a load, or null for a load on no face, edge or vertex. */
function heldPartsOf(solved: SimulationSpec, topology: CheckTopology): (load: Load) => LoadParts | null {
  const shape = shapes(topology);
  const edgeFaces = new Map((topology.edges ?? []).map((e) => [e.tag, e.faces ?? []]));
  const supports = solved.supports.map((support) => ({ support, faces: new Set(support.faces), edges: new Set(supportEdges(support)) }));
  const onFace = (tag: number): Hold[] => supports.flatMap((s) => (s.faces.has(tag) ? [{ support: s.support, faces: [tag] }] : []));
  // An edge's nodes are nodes of each face it bounds, and a vertex's node of each edge that ends at it.
  const onEdges = (tags: readonly number[]): Hold[] => {
    const beside = [...new Set(tags.flatMap((edge) => edgeFaces.get(edge) ?? []))];
    return supports.flatMap((s) => {
      const own = beside.filter((face) => s.faces.has(face));
      return own.length > 0 || tags.some((edge) => s.edges.has(edge)) ? [{ support: s.support, faces: own }] : [];
    });
  };
  return (load) => {
    const edges = load.type === "line" || load.type === "force" ? load.edges : undefined;
    if (edges !== undefined) return { one: "edge", many: "edges", parts: edges.map((tag) => ({ tag, ...takenBy(solved, load, onEdges([tag]), shape) })) };
    if (load.type === "force" && load.points !== undefined) {
      return { one: "vertex", many: "vertices", parts: load.points.map((point, k) => ({ tag: k, ...takenBy(solved, load, onEdges(vertexEdges([point], topology)), shape) })) };
    }
    return loadHasFaces(load) ? { one: "face", many: "faces", parts: load.faces.map((tag) => ({ tag, ...takenBy(solved, load, onFace(tag), shape, tag) })) } : null;
  };
}

/** A load that supports take whole, or on some of what it acts on. */
function heldLoadChecks(solved: SimulationSpec, topology: CheckTopology): RunCheck[] {
  if (solved.supports.length === 0) return [];
  const areas = new Map(topology.faces.map((f) => [f.tag, f.area]));
  const partsOf = heldPartsOf(solved, topology);
  const out: RunCheck[] = [];
  for (const load of solved.loads) {
    if (!MECHANICAL.has(load.type)) continue;
    const on = partsOf(load);
    const held = on?.parts.filter((p) => p.by.length > 0) ?? [];
    if (on === null || held.length === 0) continue;
    const by = solved.supports.filter((s) => held.some((p) => p.by.includes(s)));
    const hold = `${listedSupports(by)} ${by.length === 1 ? "holds" : "hold"}`;
    const every = held.every((p) => p.held === "every");
    const radial = held.every((p) => p.held === "radial");
    const where = every ? "in every direction" : radial ? "in the radial direction, the only one this load acts in" : "in the direction of the load";
    const effect = held.some((p) => p.trace === true) ? "has a negligible effect on the displacements and the stresses" : "changes no displacement and no stress";
    const add = (severity: RunCheck["severity"], message: string) => out.push({ item: load.id, id: `supports:held-load:${load.id}`, severity, message });
    if (held.length === on.parts.length) {
      add(
        "warning",
        `Load "${load.name}" acts only where ${hold} the part ${where}: all of it goes into the reactions, and it ${effect}. ` +
          `Check which ${on.many} the load and the support are on${every ? "" : ", and which directions the support holds"}.`,
      );
      continue;
    }
    const some = `${held.length} of the ${on.parts.length} ${on.many} it acts on`;
    if (!TOTALS.has(load.type)) {
      add("info", `Load "${load.name}": ${hold} ${some} ${where}. What acts there goes into the reactions and ${effect}.`);
      continue;
    }
    // A force on faces is a uniform traction, so the held faces take their share of the whole area.
    const area = (parts: typeof held) => parts.reduce((sum, p) => sum + (areas.get(p.tag) ?? Number.NaN), 0);
    const share = load.type === "force" && on.one === "face" ? area(held) / area(on.parts) : Number.NaN;
    const what = Number.isFinite(share) ? `${shortNumber(share * 100)} % of the force, the share of ${held.length === 1 ? "that face" : "those faces"} by area,` : "The share of the load there";
    if (load.type === "bearing") {
      // It presses on half of a bore or shaft only: none of it, where its force points away from the faces held.
      add(
        "warning",
        `Load "${load.name}": ${hold} ${some} ${where}. What the force presses on ${held.length === 1 ? "that face" : "those faces"} goes into the reactions and does not load the part. ` +
          "A bearing load presses only on the side its force points to: check whether that is the side held.",
      );
      continue;
    }
    add(
      "warning",
      `Load "${load.name}": ${hold} ${some} ${where}. ${what} goes into the reactions and does not load the part. Take ${held.length === 1 ? `that ${on.one}` : `those ${on.many}`} out of the load, unless this is meant.`,
    );
  }
  return out;
}

/** Bodies with every face held in every direction. */
function heldBodyChecks(spec: SimulationSpec, solved: SimulationSpec, topology: CheckTopology): RunCheck[] {
  const holds = solved.supports.filter(holdsAll);
  if (holds.length === 0) return [];
  const labels = bodyLabels(topology, spec.bodies);
  const out: RunCheck[] = [];
  for (const { tag } of solved.bodies) {
    const faces = topology.faces.filter((f) => f.bodies?.includes(tag)).map((f) => f.tag);
    if (faces.length === 0 || !faces.every((face) => holds.some((s) => s.faces.includes(face)))) continue;
    const by = holds.filter((s) => s.faces.some((face) => faces.includes(face)));
    const words = listedSupports(by);
    out.push({
      item: by[by.length - 1]?.id ?? "supports",
      id: `supports:held-body:${tag}`,
      severity: "warning",
      message:
        `${words.charAt(0).toUpperCase()}${words.slice(1)} ${by.length === 1 ? "holds" : "hold"} every face of ${labels.get(tag) ?? `Body ${tag}`} in every direction, so its whole surface is held and ` +
        `${isModal(spec) ? "only its inside vibrates" : "no load on its faces changes its displacements or its stresses"}. Take out the faces that should be free to move, unless this is meant.`,
    });
  }
  return out;
}

/** The Warnings and notes for supports that hold what a load acts on, or every face of a body (M22.21). */
export function heldFaceChecks(spec: SimulationSpec, topology: CheckTopology): RunCheck[] {
  if (!takesSupports(spec)) return [];
  // A suppressed support holds nothing and a suppressed load is not solved (M21.9, ADR-312).
  const solved = solvedSetup(spec);
  return [...heldBodyChecks(spec, solved, topology), ...(isModal(spec) ? [] : heldLoadChecks(solved, topology))];
}

/** The sanity ranges and unit pitfall guards of SPEC 6.4, 6.5 and 9.3 (10.5 rows 8 and 9). */
export function sanityChecks(spec: SimulationSpec, topology: CheckTopology): RunCheck[] {
  if (solvesTemperature(spec) && !solvesStress(spec)) return [...materialWarnings(spec), ...loadWarnings(spec, topology)];
  return [...materialWarnings(spec), ...supportWarnings(spec, topology), ...loadCaseWarnings(spec), ...loadWarnings(spec, topology)];
}

// The Warning for bodies meshed without proximity capture (M20.29, ADR-254). A body the engine
// refuses over its limit of elements is meshed again with proximity capture off on it, and on bodies
// beside it, and the mesh says so on each (`MeshBody.proximity`, M20.25, ADR-248). Such a mesh may
// meet every limit of the quality gate while a thin wall has one element across it.

/** The bodies of a mesh that were meshed with proximity capture off, by tag, in the mesh's order. */
export function bodiesWithoutProximity(quality: MeshQuality | null | undefined): number[] {
  return (quality?.bodies ?? []).filter((b) => b.proximity?.code === "proximity_off").map((b) => b.tag);
}

/** At most this many bodies are named in the Warning; the rest are counted. */
const NAMED = 5;

/** "A", "A and B", "A, B and C", and past five names "A, B, C, D, E and 3 more bodies". */
function listedBodies(names: readonly string[]): string {
  const shown = names.slice(0, NAMED);
  const more = names.length - shown.length;
  const all = more > 0 ? [...shown, `${more} more ${more === 1 ? "body" : "bodies"}`] : shown;
  return all.length === 1 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

/**
 * The Warning's words for the bodies named, or null when there is none: what was done and why,
 * what it may mean for the results, and what the user can do, in both modes (a Face size is an L1
 * control of the Mesh tab).
 */
export function thinWallWarning(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  const one = names.length === 1;
  return (
    `To keep the mesh under its limit of elements, ${listedBodies(names)} ${one ? "was" : "were"} meshed without proximity capture, ` +
    `the setting that puts elements across thin walls and narrow gaps. ${one ? "Its" : "Their"} thin walls may have only one element across them, ` +
    "and with one element across a wall the results there can be well off, most of all where the wall bends. " +
    "To refine a wall, add a Face size on its faces on the Mesh tab (half the wall's thickness gives about two elements across) " +
    "and generate the mesh again. The Statistics tab at the bottom of the screen gives the reason for each body."
  );
}

// The Warning for a line load on edges of a body of 20-node hexahedra with reduced integration
// (M21.3, ADR-296), and for a force on its edges or vertices (M21.9, ADR-312). Loaded on a line or
// at a point, C3D20R elements can deform in hourglass patterns that carry no stress, and a body one
// element across in two directions can solve to displacements of no meaning. The deck writes the
// Warning as a comment and the run's log and report carry it
// (`worker/clearfea_worker/deck/elements.py`, `line_load_hourglass`, the same words).

/**
 * The Warning's words for one line load and one body, as the deck writes them; for a force on
 * edges or vertices (M21.9) with `kind` "Force" and `where` the one it acts on.
 */
export function lineLoadHourglass(load: string, body: string, kind: "Line load" | "Force" = "Line load", where: "edges" | "vertices" = "edges"): string {
  const loaded = where === "vertices" ? "Loaded at a point" : "Loaded on a line";
  return (
    `${kind} "${load}" acts on ${where} of ${body}, which is meshed with 20-node hexahedra with ` +
    `reduced integration (C3D20R). ${loaded}, they can deform in hourglass patterns ` +
    "that carry no stress, and where the body is one element across in two directions the " +
    "results can be meaningless. Set Elements through the thickness to 2 or more, set " +
    "Integration of hexahedra to Full (C3D20), or mesh that body with tetrahedra."
  );
}

export type HourglassWarning = {
  /** The load's id: its tree row. */
  load: string;
  /** The body by tag. */
  body: number;
  text: string;
};

/**
 * A Warning for each line load, or force on edges or vertices (M21.9), and each body of 20-node
 * hexahedra its edges bound (the edges' faces' bodies; a vertex's, the edges that end at it),
 * unless the setup writes hexahedra with full integration: in the setup's load order, bodies by
 * tag, suppressed loads left out.
 */
export function hourglassWarnings(
  spec: SimulationSpec,
  topology: Pick<CheckTopology, "faces" | "edges" | "size">,
  quality: MeshQuality | null | undefined,
  label: (tag: number) => string,
): HourglassWarning[] {
  if (spec.mesh.integration === "full") return [];
  const hexahedral = new Set((quality?.bodies ?? []).filter((b) => b.element === "C3D20").map((b) => b.tag));
  if (hexahedral.size === 0) return [];
  const faceBodies = new Map(topology.faces.map((f) => [f.tag, f.bodies ?? []]));
  const edgeFaces = new Map((topology.edges ?? []).map((e) => [e.tag, e.faces ?? []]));
  const out: HourglassWarning[] = [];
  for (const load of solvedSetup(spec).loads) {
    let edges: readonly number[];
    let kind: "Line load" | "Force" = "Line load";
    let where: "edges" | "vertices" = "edges";
    if (load.type === "line") edges = load.edges;
    else if (load.type === "force" && load.points !== undefined) {
      [edges, kind, where] = [vertexEdges(load.points, topology), "Force", "vertices"];
    } else if (load.type === "force" && load.edges !== undefined) [edges, kind] = [load.edges, "Force"];
    else continue;
    const bodies = new Set<number>();
    for (const edge of edges) {
      for (const face of edgeFaces.get(edge) ?? []) {
        for (const body of faceBodies.get(face) ?? []) if (hexahedral.has(body)) bodies.add(body);
      }
    }
    for (const body of [...bodies].sort((a, b) => a - b)) {
      out.push({ load: load.id, body, text: lineLoadHourglass(load.name, label(body), kind, where) });
    }
  }
  return out;
}

/**
 * The edges of the topology that end at one of the points (M21.9): their first or last polyline
 * point within 1e-6 of the model's size of it, as the deck finds a vertex's node.
 */
function vertexEdges(points: readonly AxisPoint[], topology: Pick<CheckTopology, "edges" | "size">): number[] {
  const tolerance = 1e-6 * (topology.size || 1);
  const at: [number, number, number][] = [];
  for (const p of points) {
    const xyz = [si(p.x, "length"), si(p.y, "length"), si(p.z, "length")];
    if (xyz.some((c) => c === null)) continue;
    at.push(xyz as [number, number, number]);
  }
  const out: number[] = [];
  for (const edge of topology.edges ?? []) {
    const p = edge.points ?? [];
    const n = p.length;
    if (n < 3) continue;
    const ends: [number, number, number][] = [
      [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0],
      [p[n - 3] ?? 0, p[n - 2] ?? 0, p[n - 1] ?? 0],
    ];
    // x alone first: most ends are far from the point, and a large part has thousands of edges.
    const near = (end: [number, number, number], point: [number, number, number]) =>
      Math.abs(end[0] - point[0]) <= tolerance && Math.hypot(end[0] - point[0], end[1] - point[1], end[2] - point[2]) <= tolerance;
    if (ends.some((end) => at.some((point) => near(end, point)))) out.push(edge.tag);
  }
  return out;
}

// The bodies that cross each other deeper than an interference fit (SPEC 4.5's fourth row;
// M20.9d, ADR-304): each is meshed whole, as the file has it.

/**
 * The pairs of bodies that cross each other deeper than an interference fit (SPEC 4.5's fourth
 * row, as ADR-304 reads it): the geometry check's interferences row (SPEC 3.2) names each pair
 * that overlaps, and a candidate bond carries an overlap only within the bond tolerance (SPEC 7.1,
 * 7.2), so a pair with such a bond is a fit, meshed and bonded, and left out here. Pairs of a body
 * the topology no longer holds are left out. `worker/tests/test_failure_evidence.py` holds the
 * import to the two facts this reads.
 */
export function crossingBodies(topology: Pick<CheckTopology, "bodies" | "bonds" | "check" | "size">): [number, number][] {
  return crossingPairs(topology).map((p) => p.bodies);
}

/** How near two volumes, or two centres by the model's size, must be for two bodies to be one twice (the worker's `SAME_BODY`). */
const SAME_BODY = 1e-5;

/**
 * The share of each of two bodies' volumes that the space they share must reach for them to be
 * said to be one body twice (the worker's `NEARLY_WHOLE`): the whole of each, or all but a copy's
 * move of less than the bond tolerance.
 */
const NEARLY_WHOLE = 0.99;

/**
 * The share of the smaller body's volume above which the space two bodies share is no
 * interference fit, however shallow their bonded faces cross: a fit is a thin layer at the faces
 * that meet, while a copy moved by less than the bond tolerance shares nearly all of itself.
 */
const FIT_SHARE = 0.5;

/**
 * crossingBodies' pairs, each with whether its two bodies are one body twice in the same place (a
 * body copied onto itself in CAD; M22.14, ADR-341): the space they share is then the whole of
 * each, or `NEARLY_WHOLE` of it. A pair whose bonded faces cross by less than the bond tolerance
 * is left out as an interference fit only while it shares no more than `FIT_SHARE` of the smaller
 * body, so a copy moved by less than the tolerance is not taken for a fit. An item that names one body alone, as an import from before
 * M22.14 wrote of such a copy ("Bodies 1 and 1"), is read as that body and every other body with
 * its volume and its centre, which is how the copy lost its name.
 */
export function crossingPairs(topology: Pick<CheckTopology, "bodies" | "bonds" | "check" | "size">): { bodies: [number, number]; copy: boolean }[] {
  const fits = new Set((topology.bonds ?? []).filter((b) => (b.overlap ?? 0) > 0).map((b) => [...b.bodies].sort((x, y) => x - y).join(" ")));
  const known = new Map(topology.bodies.map((b) => [b.tag, b]));
  const near = (x: number, y: number) => Math.abs(x - y) <= SAME_BODY * Math.max(Math.abs(x), Math.abs(y));
  const twins = (tag: number): number[] => {
    const body = known.get(tag);
    const centre = body?.fingerprint?.centre;
    if (body?.volume === undefined || centre === undefined || topology.size === undefined) return [];
    const reach = SAME_BODY * topology.size;
    return topology.bodies
      .filter((other) => {
        const at = other.fingerprint?.centre;
        if (other.tag === tag || other.volume === undefined || at === undefined || !near(other.volume, body.volume as number)) return false;
        return Math.hypot(...centre.map((c, i) => c - (at[i] ?? Number.NaN))) <= reach;
      })
      .map((other) => other.tag);
  };
  const pairs = new Map<string, { bodies: [number, number]; copy: boolean }>();
  for (const row of topology.check?.checks ?? []) {
    if (row.check !== "interferences") continue;
    for (const item of row.items) {
      const named = [...new Set(item.bodies)].sort((x, y) => x - y);
      const [only] = named;
      const group = named.length === 1 && only !== undefined ? [only, ...twins(only)].sort((x, y) => x - y) : named;
      const found = named.length === 1 ? group.flatMap((a, i) => group.slice(i + 1).map((b): [number, number] => [a, b])) : group.length === 2 ? [group as [number, number]] : [];
      for (const [a, b] of found) {
        const first = known.get(a);
        const second = known.get(b);
        if (first === undefined || second === undefined) continue;
        const key = `${a} ${b}`;
        if (pairs.has(key)) continue;
        const shared = item.value ?? undefined;
        const volumes = first.volume !== undefined && second.volume !== undefined ? [first.volume, second.volume] : undefined;
        const deep = shared !== undefined && volumes !== undefined && shared > FIT_SHARE * Math.min(...volumes);
        if (fits.has(key) && !deep) continue;
        const copy = shared !== undefined && shared > 0 && volumes?.every((v) => shared >= NEARLY_WHOLE * v) === true;
        pairs.set(key, { bodies: [a, b], copy });
      }
    }
  }
  return [...pairs.values()].sort((p, q) => p.bodies[0] - q.bodies[0] || p.bodies[1] - q.bodies[1]);
}

/**
 * The words of the Warning about a mesh of bodies that cross each other: the space two of them
 * share is filled twice and counted twice in the mass, and nothing joins two bodies across it (a
 * bond is found only between faces that lie on each other, SPEC 7.1, and the deck ties bonds
 * alone), so a pair joined by no bond passes no load and no heat between its bodies. Two bodies
 * that are one body twice in the same place are said first, in words of their own (M22.14,
 * ADR-341): such a part is twice as heavy and, bonded face to face, twice as stiff. Null when no
 * pair crosses. `length` writes the bond tolerance.
 */
export function crossingWords(
  topology: Pick<CheckTopology, "bodies" | "bonds" | "check" | "bondTolerance" | "size">,
  bodyLabel: (tag: number) => string,
  length: (metres: number) => string,
): string | null {
  const all = crossingPairs(topology);
  const named = (p: [number, number]) => `${bodyLabel(p[0])} and ${bodyLabel(p[1])}`;
  const listed = (list: [number, number][]) => `${list.slice(0, 3).map(named).join("; ")}${list.length > 3 ? `; and ${list.length - 3} more` : ""}`;
  const copies = all.filter((p) => p.copy).map((p) => p.bodies);
  const pairs = all.filter((p) => !p.copy).map((p) => p.bodies);
  const [copy] = copies;
  const [first] = pairs;
  const parts: string[] = [];
  if (copy !== undefined) {
    parts.push(
      copies.length === 1
        ? `${named(copy)} are the same body in the same place, as a body copied onto itself. Both are meshed, so the part is twice as heavy and, bonded face to face, twice as stiff. Suppress one of the two, or delete the copy in your CAD system.`
        : `${copies.length} pairs of bodies are the same body in the same place, as a body copied onto itself: ${listed(copies)}. Each copy is meshed too, so its mass is counted again and, bonded face to face, its stiffness. Suppress all but one body of each, or delete the copies in your CAD system.`,
    );
  }
  if (first !== undefined) {
    const deeper = topology.bondTolerance === undefined ? "" : ` deeper than the bond tolerance of ${length(topology.bondTolerance)}`;
    const bonded = new Set((topology.bonds ?? []).map((b) => [...b.bodies].sort((x, y) => x - y).join(" ")));
    const unjoined = pairs.filter((p) => !bonded.has(`${p[0]} ${p[1]}`)).length;
    let meshed: string;
    if (pairs.length === 1) {
      meshed =
        unjoined === 1
          ? "Each is meshed whole and no bond joins them, so no load or heat passes from one to the other, and the space they share is counted twice in the mass."
          : "Each is meshed whole and they are bonded only where their faces touch, not across the space they share, which is counted twice in the mass.";
    } else if (unjoined === pairs.length) {
      meshed = "Each body is meshed whole and no bond joins the two of a pair, so no load or heat passes between them, and the space two share is counted twice in the mass.";
    } else if (unjoined === 0) {
      meshed = "Each body is meshed whole and bonded to the other of its pair only where their faces touch, not across the space they share, which is counted twice in the mass.";
    } else {
      meshed = `Each body is meshed whole: no bond joins the two bodies of ${unjoined} of the pairs, so no load or heat passes between them, the others are bonded only where their faces touch, and the space two share is counted twice in the mass.`;
    }
    parts.push(
      pairs.length === 1
        ? `${named(first)} cross each other${deeper}. ${meshed} Fix interferences subtracts the smaller from the larger; or remove the overlap in your CAD system, or suppress one of the two.`
        : `${pairs.length} pairs of bodies cross each other${deeper}: ${listed(pairs)}. ${meshed} Fix interferences subtracts the smaller of each pair from the larger; or remove the overlaps in your CAD system, or suppress one body of each pair.`,
    );
  }
  return parts.length === 0 ? null : parts.join(" ");
}

// A body that intersects itself (SPEC 3.2; M22.38, ADR-423), which a person may set a simulation up
// on after a question. Neither the quality gate nor a body's meshed volume shows a place that should
// be one piece and is not joined, so the run says it too, and its report (M22.39, ADR-424).

/**
 * What a finding of the geometry check says of a body that intersects itself: the invalid shape's
 * row holds other faults too, and a geometry imported before M22.38 has no other word for this one.
 * `worker/tests/test_geometry_check.py` holds the import's findings to it.
 */
const INTERSECTS_ITSELF = /^Body \d+(?: of the file)? intersects itself\b/;

/** Whether a finding of the geometry check says that a body intersects itself. */
export function findsSelfIntersection(text: string): boolean {
  return INTERSECTS_ITSELF.test(text);
}

/**
 * The words of the Warning about a run on a body that intersects itself, or null when the check of
 * the model found none: what the fault is, that what touches there is not joined, and that the
 * results can then be wrong everywhere. A finding whose body the model does not name is of "the part".
 */
export function selfIntersectionWarning(topology: Pick<CheckTopology, "check">, bodyLabel: (tag: number) => string): string | null {
  const found = (topology.check?.checks ?? [])
    .filter((row) => row.check === "invalid_shape")
    .flatMap((row) => row.items.filter((item) => row.asks === true || findsSelfIntersection(item.text ?? "")));
  if (found.length === 0) return null;
  const bodies = [...new Set(found.flatMap((item) => item.bodies))].sort((a, b) => a - b);
  const many = bodies.length > 1;
  const who = bodies.length === 0 ? "The part" : listedBodies(bodies.map(bodyLabel));
  return (
    `${who} ${many ? "intersect themselves" : "intersects itself"}: the geometry check found faces or edges of ${many ? "each" : "it"} that touch or cross where they should not. ` +
    "Faces or edges that touch at such a place are not joined in the mesh, and carry no load or heat across it. " +
    "Where the part should be one piece there, its results can be wrong everywhere, not only near the place, and the mesh's quality and its volume can look right all the same. " +
    "Check geometry shows what was found. To be rid of the fault, repair the body in your CAD system and upload the file again."
  );
}

/** A length in millimetres to four digits, as the API writes one (the browser writes the project's unit). */
export function millimetres(metres: number): string {
  return `${Number((metres * 1000).toPrecision(4))} mm`;
}

/**
 * Every Warning and note before a run of the setup, in the order the Solver panel lists them: the
 * supports' (heldCheck's warnings and info, then the faces they hold, `heldFaceChecks`), the sanity ranges, the values a scale of the model
 * kept as typed (M20.55, ADR-311 item 6: `scaledSetupChecks`), then the mesh's (only for the mesh
 * the run would use; null leaves them out): bodies meshed without proximity capture, line loads on
 * hexahedra with reduced integration, bodies that cross each other, bodies that intersect
 * themselves (M22.39, ADR-424), sizes under the model's tolerance (M22.12, ADR-329). Ids name what
 * is warned about, and the mesh's carry its id, so an acknowledgement is of this mesh.
 */
export function runChecks({
  spec,
  topology,
  held,
  mesh,
  length = millimetres,
}: {
  spec: SimulationSpec;
  topology: CheckTopology;
  held: HeldCheck | null;
  mesh: { id: string; quality: MeshQuality | null | undefined } | null;
  length?: (metres: number) => string;
}): RunCheck[] {
  const labels = bodyLabels(topology, spec.bodies);
  const label = (tag: number) => labels.get(tag) ?? `Body ${tag}`;
  const out: RunCheck[] = [];
  // A Warning of the setup carries its words' fingerprint in its id, so that an acknowledgement
  // sent for one value does not pass the Warning of another (a sanity id names a rule, not the
  // value typed). The mesh's carry the mesh's id, and a mesh never changes; their words give
  // lengths in the browser's unit, which the server does not know, so no fingerprint.
  const setupCheck = (c: RunCheck): RunCheck => ({ ...c, id: `${c.id}@${wordsFingerprint(c.message)}` });
  for (const m of held?.messages ?? []) {
    if (m.severity !== "error") out.push(setupCheck({ item: m.item, id: m.id, severity: m.severity, message: m.message }));
  }
  out.push(...heldFaceChecks(spec, topology).map(setupCheck));
  out.push(...sanityChecks(spec, topology).map(setupCheck));
  // A suppressed item is not solved, so a value of it kept across a scale is not asked about (M21.9).
  out.push(...scaledSetupChecks(solvedSetup(spec)).map(setupCheck));
  if (mesh !== null) {
    const thin = thinWallWarning(bodiesWithoutProximity(mesh.quality).map(label));
    if (thin !== null) out.push({ item: "mesh", id: `${mesh.id}:proximity`, severity: "warning", message: thin });
    for (const w of hourglassWarnings(spec, topology, mesh.quality, label)) {
      out.push({ item: "mesh", id: `${mesh.id}:hourglass:${w.load}:${w.body}`, severity: "warning", message: w.text });
    }
    const crossing = crossingWords(topology, label, length);
    if (crossing !== null) out.push({ item: "mesh", id: `${mesh.id}:crossing`, severity: "warning", message: crossing });
    // The fault is the geometry's, so the Warning leads to Check geometry, but it is of a mesh:
    // what touches is not joined in it, and the person can look at the place there first.
    const intersects = selfIntersectionWarning(topology, label);
    if (intersects !== null) out.push({ item: "check", id: `${mesh.id}:intersects`, severity: "warning", message: intersects });
    // The sizes the mesh asks for under the model's tolerance (SPEC 3.2; M22.12, ADR-329), read
    // from the setup's mesh settings: both callers pass only a mesh made with them (sameMeshSettings).
    const tolerance = toleranceWarning(spec.mesh, topology, length);
    if (tolerance !== null) out.push({ item: "mesh", id: `${mesh.id}:tolerance`, severity: "warning", message: tolerance });
  }
  return out;
}

/** Eight hexadecimal digits of the FNV-1a hash of a text's UTF-16 code units: the same in the browser and the API. */
export function wordsFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The Warnings of a list of checks that the acknowledged ids leave out: what still stops the run. */
export function unacknowledged(checks: readonly RunCheck[], acknowledged: readonly string[] | undefined): RunCheck[] {
  const ids = new Set(acknowledged ?? []);
  return checks.filter((c) => c.severity === "warning" && !ids.has(c.id));
}

/** The words a run records of the Warnings acknowledged for it, one to each, in the panel's order. */
export function acknowledgedWords(checks: readonly RunCheck[]): string[] {
  return checks.filter((c) => c.severity === "warning").map((c) => c.message);
}


/**
 * What a modal run says when its frequency range may hold more natural frequencies than it found
 * (SPEC 2.2.2; M21.9, ADR-312; SolveResult.frequencyRangeCovered false): the solver finds the
 * lowest modes asked for and keeps those inside the range, so a range above them is searched only
 * as far as the highest of them. The report prints the same words
 * (worker/clearfea_worker/report/content.py, `FREQUENCY_RANGE_NOT_COVERED`).
 */
export const FREQUENCY_RANGE_NOT_COVERED =
  "The frequency range may hold more natural frequencies than these: the solver finds the lowest modes asked for and keeps those inside the range, and the highest it found lies below the range's upper bound. Ask for more modes to find them all.";

/**
 * How many of a modal run's modes are rigid-body modes, which come first (M22.33, ADR-417): those
 * the run itself found at or near zero (`rigidModes.found`; M21.8, ADR-310), so that the results
 * and the report can lead with the first mode that deforms the part, mode `rigidBodyModes() + 1`.
 * 0 where the run cannot say: one solved before M21.8, one whose frequency range starts above
 * zero, and one that solved no mode above the rigid-body ones. Those start at mode 1.
 */
export function rigidBodyModes(result: Pick<SolveResult, "frequencies" | "rigidModes"> | null | undefined): number {
  const found = result?.rigidModes?.found ?? 0;
  return found < (result?.frequencies?.length ?? 0) ? found : 0;
}

/**
 * What a modal run's rigid-body modes say (SPEC 2.2.2, 11.1; M21.8, ADR-310): the count the
 * supports leave free against the modes found at or near zero, and whether they differ (shown as
 * a Warning on the run). The report prints the same words (worker/clearfea_worker/report/content.py,
 * `rigid_modes_words`). Numbers only.
 */
export function rigidModesWords(rigid: { expected: number; found?: number }): { text: string; differs: boolean } {
  const { expected, found } = rigid;
  const modes = (n: number) => (n === 1 ? "1 mode" : `${n} modes`);
  const free = expected === 0 ? "the supports leave no motion free" : `the supports leave ${expected} free`;
  if (found === undefined) {
    // A run solves at most MAX_MODES modes: where the supports leave that many free, no more can be asked for.
    const ask = expected < MAX_MODES ? "Ask for more modes to compare them." : `A run solves at most ${MAX_MODES} modes, so they cannot be compared.`;
    return {
      text: `Rigid-body modes: ${free}, and no more modes than that were solved, so no elastic mode above them shows where they end. ${ask}`,
      differs: false,
    };
  }
  if (found === expected) {
    return {
      text: expected === 0 ? "Rigid-body modes: none found, and the supports leave no motion free." : `Rigid-body modes: ${modes(found)} found at or near zero, the ${expected} the supports leave free.`,
      differs: false,
    };
  }
  if (found > expected) {
    return {
      text:
        `Rigid-body modes: ${modes(found)} found at or near zero (each under a thousandth of the next mode's frequency), where ${free}. ` +
        `A part of the model moves without deforming in ${modes(found - expected)} more than the supports explain: ` +
        "look for a body no support or bond holds, bodies joined only along a line or at a point, or an elastic support too soft to hold it.",
      differs: true,
    };
  }
  const lowest = expected === 1 ? "the lowest mode is not under a tenth of mode 2's frequency" : `the lowest ${expected} are not all under a tenth of mode ${expected + 1}'s frequency`;
  return {
    text: `Rigid-body modes: ${modes(found)} found at or near zero, where ${free}, but ${lowest}. Compare the lowest mode shapes with the supports and bonds.`,
    differs: true,
  };
}
