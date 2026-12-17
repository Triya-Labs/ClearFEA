// SPDX-License-Identifier: AGPL-3.0-or-later
// The safety factor tool (SPEC 11.5; M21.11, ADR-307): a field derived in the browser from a
// run's stored nodal stresses, by one of four theories against one of three limits, shown as a
// safety factor, a safety margin or a stress ratio. Display only: nothing is solved again, and
// the run's stored safety factor (von Mises against the yield strength, ADR-054) is what the
// default settings draw, value for value. Reference only, as every result.
//
// The theories are Ansys Mechanical's set for its stress tools, each a ratio r of the stress to
// the limit at a node, the safety factor being 1 / r:
//   von Mises       r = σvM / S
//   Tresca          r = (σ1 − σ3) / S, the maximum shear stress against half the limit
//   max principal   r = σ1 / S where σ1 is a tension, 0 where it is not
//   Mohr-Coulomb    r = max(σ1, 0) / St + max(−σ3, 0) / Sc, a tension against the tensile limit
//                   and a compression against the compressive one, a term of the wrong sign left
//                   out (Ansys: "the invalid term is assumed to be negligible")
// A node shared by bodies of different materials (a bonded face) takes the smallest limit of
// theirs, as the stored safety factor does. The factor is drawn up to SAFETY_FACTOR_CAP (15),
// the margin, factor − 1, up to 14, and the stress ratio, r itself, uncapped.

import type { SimulationSpec, ViewSafety } from "@clearfea/spec";
import { toSi } from "../units/convert";
import { type ResultField, type ResultFields, SAFETY_FACTOR_CAP } from "./resultFields";
import type { VolumeMesh } from "./section";

/** The tool's settings (view.schema.json's ViewSafety, which a saved view keeps): a theory, a
 * limit and an output, and the limits typed in, in pascals: `tension` for a custom limit,
 * `compression` for Mohr-Coulomb's compressive one (null: the tensile limit, as the materials
 * hold no compressive strength). */
export type SafetySettings = ViewSafety;
export type SafetyTheory = ViewSafety["theory"];
export type SafetyLimit = ViewSafety["limit"];
export type SafetyOutput = ViewSafety["output"];

export const DEFAULT_SAFETY: SafetySettings = { theory: "vonMises", limit: "yield", output: "factor" };

export const THEORIES: Record<SafetyTheory, string> = {
  vonMises: "von Mises",
  tresca: "Tresca (maximum shear)",
  maxPrincipal: "Maximum principal stress",
  mohrCoulomb: "Mohr-Coulomb",
};

export const LIMITS: Record<SafetyLimit, string> = {
  yield: "Yield strength",
  ultimate: "Ultimate tensile strength",
  custom: "A limit typed in",
};

export const OUTPUTS: Record<SafetyOutput, string> = {
  factor: "Safety factor",
  margin: "Safety margin",
  ratio: "Stress ratio",
};

/** The warning the tool repeats for the brittle theories (SPEC 11.5, after Ansys's help). */
export const BRITTLE_WARNING =
  "The maximum principal stress and Mohr-Coulomb theories are for brittle materials; for a ductile material they can be unsafe. A singular stress, at a sharp corner or crack, is not a material's failure: it needs fracture mechanics.";

/** True when the settings are the run's stored safety factor, which is drawn as stored. */
export function isStoredSafety(settings: SafetySettings | null | undefined): boolean {
  return settings == null || (settings.theory === "vonMises" && settings.limit === "yield" && settings.output === "factor");
}

/** The settings with every choice one the tool knows, else its default. */
export function safetySettings(raw: SafetySettings | null | undefined): SafetySettings {
  if (raw == null) return DEFAULT_SAFETY;
  const theory = raw.theory in THEORIES ? raw.theory : "vonMises";
  const limit = raw.limit in LIMITS ? raw.limit : "yield";
  const output = raw.output in OUTPUTS ? raw.output : "factor";
  const positive = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  return { theory, limit, output, tension: positive(raw.tension), compression: positive(raw.compression) };
}

/** What the legend calls the field. */
export function safetyLabel(settings: SafetySettings): string {
  const limit = settings.limit === "yield" ? "yield" : settings.limit === "ultimate" ? "ultimate strength" : "typed limit";
  return `${OUTPUTS[settings.output]} (${THEORIES[settings.theory]}, ${limit})`;
}

/** The largest value drawn: the factor's cap, the margin's (cap − 1), or none for the ratio. */
export function safetyCap(settings: SafetySettings): number | null {
  return settings.output === "factor" ? SAFETY_FACTOR_CAP : settings.output === "margin" ? SAFETY_FACTOR_CAP - 1 : null;
}

/** One body's tensile and compressive limits, in pascals. */
export type BodyLimit = { tension: number; compression: number };

/**
 * Each body's limits, by tag, from its material in the run's own setup, or what is missing in
 * plain words.
 */
export function bodyLimits(spec: Pick<SimulationSpec, "bodies" | "materials">, settings: SafetySettings): Map<number, BodyLimit> | string {
  const out = new Map<number, BodyLimit>();
  const typed = (v: number | null | undefined) => (typeof v === "number" && v > 0 ? v : null);
  for (const body of spec.bodies) {
    const material = spec.materials.find((m) => m.id === body.material);
    if (material === undefined) return `Body ${body.tag} has no material in this run's setup.`;
    let tension: number | null = null;
    if (settings.limit === "custom") {
      tension = typed(settings.tension);
      if (tension === null) return "Type the limit, a stress above zero.";
    } else {
      const quantity = settings.limit === "yield" ? material.yieldStrength : material.tensileStrength;
      if (quantity == null || quantity.value == null) {
        const what = settings.limit === "yield" ? "yield strength" : "ultimate tensile strength";
        return `${material.name} has no ${what} in this run's setup. Choose another limit, or enter it under Materials and run again.`;
      }
      tension = toSi(quantity.value, quantity.unit, "pressure");
    }
    if (!(tension > 0)) return `${material.name}'s limit is not above zero.`;
    const compression = settings.theory === "mohrCoulomb" ? (typed(settings.compression) ?? tension) : tension;
    out.set(body.tag, { tension, compression });
  }
  return out;
}

/** The limits at each point, the smallest of the bodies `bodiesAt` gives for it (none: the
 * largest limit of any body, so that a point of no body draws no false hot spot). */
export function pointLimits(
  count: number,
  bodiesAt: (point: number) => Iterable<number>,
  limits: ReadonlyMap<number, BodyLimit>,
): { tension: Float64Array; compression: Float64Array } {
  const tension = new Float64Array(count);
  const compression = new Float64Array(count);
  const all = [...limits.values()];
  const most = { tension: Math.max(...all.map((l) => l.tension)), compression: Math.max(...all.map((l) => l.compression)) };
  for (let p = 0; p < count; p++) {
    let t = Number.POSITIVE_INFINITY;
    let c = Number.POSITIVE_INFINITY;
    for (const body of bodiesAt(p)) {
      const limit = limits.get(body);
      if (limit === undefined) continue;
      t = Math.min(t, limit.tension);
      c = Math.min(c, limit.compression);
    }
    tension[p] = Number.isFinite(t) ? t : most.tension;
    compression[p] = Number.isFinite(c) ? c : most.compression;
  }
  return { tension, compression };
}

/** The stress ratio at one point from its von Mises and principal stresses (Pa). */
export function stressRatio(theory: SafetyTheory, vonMises: number, s1: number, s3: number, tension: number, compression: number): number {
  switch (theory) {
    case "vonMises":
      return vonMises / tension;
    case "tresca":
      return (s1 - s3) / tension;
    case "maxPrincipal":
      return Math.max(s1, 0) / tension;
    case "mohrCoulomb":
      return Math.max(s1, 0) / tension + Math.max(-s3, 0) / compression;
  }
}

/** The output from a stress ratio: the factor and margin capped, the ratio as it is. */
export function outputOf(output: SafetyOutput, ratio: number): number {
  if (output === "ratio") return ratio;
  const factor = ratio > 1 / SAFETY_FACTOR_CAP ? 1 / ratio : SAFETY_FACTOR_CAP;
  return output === "factor" ? factor : factor - 1;
}

/**
 * The tool's field at every point of `fields` (a surface's vertices or the mesh's nodes) with the
 * limits at each point, or why it cannot be made. It needs the von Mises and principal stresses,
 * which every structural run solved since M3.1 keeps.
 */
export function safetyField(
  fields: Pick<ResultFields, "fields" | "vertexCount">,
  limits: { tension: Float64Array; compression: Float64Array },
  settings: SafetySettings,
): ResultField | string {
  const vonMises = fields.fields.get("vonMises");
  const principal = fields.fields.get("principalStress");
  if (vonMises === undefined || principal === undefined || principal.components !== 3) {
    return "This run was solved before ClearFEA kept principal stresses, so the safety factor tool cannot work its stress out. Run the simulation again.";
  }
  const n = fields.vertexCount;
  const values = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    const ratio = stressRatio(
      settings.theory,
      vonMises.values[v] ?? 0,
      principal.values[3 * v] ?? 0,
      principal.values[3 * v + 2] ?? 0,
      limits.tension[v] ?? 1,
      limits.compression[v] ?? 1,
    );
    values[v] = outputOf(settings.output, ratio);
  }
  return { kind: "ratio", components: 1, values };
}

/** The run's surface fields with the tool's field as its safety factor: each surface vertex's
 * limit the weakest of its face's bodies' (`bodiesOfFace`), or why it cannot be made. */
export function surfaceSafety(
  results: ResultFields,
  faces: readonly { tag: number; firstVertex: number; vertexCount: number }[],
  bodiesOfFace: (tag: number) => readonly number[],
  limits: ReadonlyMap<number, BodyLimit>,
  settings: SafetySettings,
): ResultFields | string {
  const faceOf = new Int32Array(results.vertexCount).fill(-1);
  for (const face of faces) faceOf.fill(face.tag, face.firstVertex, face.firstVertex + face.vertexCount);
  const field = safetyField(results, pointLimits(results.vertexCount, (v) => bodiesOfFace(faceOf[v] ?? -1), limits), settings);
  return typeof field === "string" ? field : { vertexCount: results.vertexCount, fields: new Map(results.fields).set("safetyFactor", field) };
}

/** The tool's field at every node of the run's volume mesh from the stresses there (`fields`):
 * each node's limit the weakest of the bodies whose elements hold it, as the stored safety
 * factor's (results/safety.py). */
export function nodeSafety(
  mesh: VolumeMesh,
  fields: ReadonlyMap<string, ResultField>,
  limits: ReadonlyMap<number, BodyLimit>,
  settings: SafetySettings,
): ResultField | string {
  const bodiesOf: number[][] = Array.from({ length: mesh.nodeCount }, () => []);
  for (const body of mesh.bodies) {
    for (let e = body.firstElement; e < body.firstElement + body.elementCount; e++) {
      for (let k = mesh.start[e] ?? 0; k < (mesh.start[e + 1] ?? 0); k++) {
        const list = bodiesOf[mesh.elements[k] ?? 0];
        if (list !== undefined && list.at(-1) !== body.tag) list.push(body.tag);
      }
    }
  }
  return safetyField({ vertexCount: mesh.nodeCount, fields: new Map(fields) }, pointLimits(mesh.nodeCount, (n) => bodiesOf[n] ?? [], limits), settings);
}
