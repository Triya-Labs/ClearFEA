// SPDX-License-Identifier: AGPL-3.0-or-later
// A prep recipe as the API takes it (M20.3c, SPEC 3.8 rules 2 and 3; ADR-221, ADR-224): read by
// the same rules as the worker's adapter (`worker/clearfea_worker/prep/recipe.py`, `read_recipe`
// and `check_available`), so that a recipe the prepare job would refuse is refused before it is
// queued, with the same names; and the import's healing carried into a recipe that has no heal
// step of its own. Pure: no storage, no database.

import {
  type HealingOptions,
  type PrepRecipe,
  type PrepStep,
  validateCollapseEdgesStep,
  validateDefeatureStep,
  validateFaceSplitStep,
  validateFixInterferencesStep,
  validateHealStep,
  validateImprintStep,
  validateLeaveLooseFacesStep,
  validateMergeFacesStep,
  validatePrepRecipe,
  validateScaleStep,
  validateShareTopologyStep,
  validateSplitStep,
  validateSuppressBodyStep,
} from "@clearfea/spec";

/** The one version of the recipe this server reads. */
export const RECIPE_VERSION = 1;

/** The step kinds of version 1, in the schema's order. */
export const RECIPE_KINDS = [
  "heal",
  "split",
  "imprint",
  "share_topology",
  "defeature",
  "merge_faces",
  "collapse_edges",
  "suppress_body",
  "face_split",
  "scale",
  "leave_loose_faces",
  "fix_interferences",
] as const;

/**
 * The kinds a prepare job applies today, as the adapter's `AVAILABLE` (a worker test holds the two
 * equal). A kind not listed is refused as not available yet until the task that brings it; since
 * M20.14 (ADR-306), which brought face split and scale, every kind of version 1 is listed, and
 * fix interferences since it was added (M22.13, ADR-333).
 */
export const AVAILABLE_KINDS: readonly string[] = [
  "heal",
  "split",
  "imprint",
  "share_topology",
  "defeature",
  "merge_faces",
  "collapse_edges",
  "suppress_body",
  "face_split",
  "scale",
  "leave_loose_faces",
  "fix_interferences",
];

/** What a defeature step's size is of, by its feature (the adapter's `FEATURE_SIZE`). */
const FEATURE_SIZE: Record<string, string> = { holes: "hole's diameter", fillets: "fillet's radius", chamfers: "chamfer's width" };

/** How a kind reads in a message, as the adapter's `WORDS`. */
const WORDS: Record<(typeof RECIPE_KINDS)[number], string> = {
  heal: "heal",
  split: "split by plane",
  imprint: "imprint",
  share_topology: "share topology",
  defeature: "defeature",
  merge_faces: "merge faces",
  collapse_edges: "collapse edges",
  suppress_body: "suppress body",
  face_split: "face split by plane",
  scale: "scale",
  leave_loose_faces: "leave loose faces out",
  fix_interferences: "fix interferences",
};

/**
 * The most steps a recipe may hold. A preparation is made by a person, a step at a time; a hundred
 * is far more than any model needs and keeps a recipe quick to read (the adapter took about a
 * minute over 100,000 steps).
 */
export const MAX_RECIPE_STEPS = 100;

/** The most bytes a recipe's request may hold: a hundred steps with long target lists fit well inside. */
export const MAX_RECIPE_BYTES = 256 * 1024;

/** The id the import's heal step takes when it is carried into a recipe. */
export const IMPORT_HEAL_ID = "import-healing";

const where = (index: number, kind?: string) => `Step ${index + 1}${kind === undefined ? "" : ` (${kind})`}`;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Each available kind's own check, so a step's errors name its own fields only, not every kind's. */
const STEP_CHECKS: Record<string, (value: unknown) => { ok: true } | { ok: false; errors: string[] }> = {
  heal: validateHealStep,
  split: validateSplitStep,
  imprint: validateImprintStep,
  share_topology: validateShareTopologyStep,
  suppress_body: validateSuppressBodyStep,
  leave_loose_faces: validateLeaveLooseFacesStep,
  defeature: validateDefeatureStep,
  merge_faces: validateMergeFacesStep,
  collapse_edges: validateCollapseEdgesStep,
  face_split: validateFaceSplitStep,
  scale: validateScaleStep,
  fix_interferences: validateFixInterferencesStep,
};

/** A defeature step names its features one way (ADR-294): by kind and size, or by its faces; as the adapter's `_defeature_fields`. */
function defeatureProblem(step: PrepStep): string | null {
  if (step.kind !== "defeature") return null;
  if (step.feature === "faces") {
    if (step.faces.length === 0) return "a defeature of faces lists the faces it removes.";
    if (step.maxSize !== null) return "a defeature of faces removes the faces listed, so its maxSize is null.";
    if (step.bodies.length > 0) return "a defeature of faces names no bodies; its faces say where it acts.";
    return null;
  }
  if (step.maxSize === null) return `a defeature of ${step.feature} needs maxSize, the largest ${FEATURE_SIZE[step.feature] ?? "size"} it removes, in metres.`;
  return null;
}

/** Where in a step a number that is not finite stands (JSON's 1e999 reads as Infinity), or null. */
function nonFiniteAt(value: unknown, at: string): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : at;
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = nonFiniteAt(item, `${at}[${index}]`);
      if (found !== null) return found;
    }
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      const found = nonFiniteAt(item, at === "" ? key : `${at}.${key}`);
      if (found !== null) return found;
    }
  }
  return null;
}

/**
 * Reads a recipe or refuses it, naming what is wrong: an unknown field, another version, an
 * unknown kind or field of a step, a kind not available yet, more than MAX_RECIPE_STEPS steps, a
 * heal step that is not first or comes twice, an id used twice, a normal that is no direction, a
 * second step that leaves the loose faces out (ADR-243), a defeature whose size and faces do not
 * fit its feature (ADR-294).
 */
export function readRecipe(data: unknown): { recipe: PrepRecipe } | { error: string } {
  if (!isObject(data)) return { error: 'A prep recipe is a JSON object with "version" and "steps".' };
  for (const key of Object.keys(data)) {
    if (key !== "version" && key !== "steps") return { error: `The recipe has the unknown field '${key}'.` };
  }
  if (!("version" in data)) return { error: `The recipe has no version; this server reads version ${RECIPE_VERSION}.` };
  if (data.version !== RECIPE_VERSION) {
    return { error: `A prep recipe of version ${JSON.stringify(data.version)} cannot be read: this server reads version ${RECIPE_VERSION}.` };
  }
  const { steps } = data;
  if (!Array.isArray(steps)) return { error: 'The recipe\'s "steps" must be a list.' };
  if (steps.length > MAX_RECIPE_STEPS) {
    return { error: `The recipe has ${steps.length} steps; a recipe holds at most ${MAX_RECIPE_STEPS}.` };
  }
  for (const [index, step] of steps.entries()) {
    const kind = isObject(step) ? step.kind : undefined;
    if (typeof kind !== "string" || !(RECIPE_KINDS as readonly string[]).includes(kind)) {
      return {
        error: `${where(index)} has the unknown kind ${JSON.stringify(kind ?? null)}. Version ${RECIPE_VERSION} knows: ${RECIPE_KINDS.join(", ")}.`,
      };
    }
    if (!AVAILABLE_KINDS.includes(kind)) {
      return { error: `${where(index, kind)}: ${WORDS[kind as keyof typeof WORDS]} is not available in the workbench yet.` };
    }
    const infinite = nonFiniteAt(step, "");
    if (infinite !== null) return { error: `${where(index, kind)}: ${infinite} must be a finite number.` };
    const own = STEP_CHECKS[kind]?.(step);
    if (own !== undefined && !own.ok) return { error: `${where(index, kind)}: ${own.errors.join(" ")}` };
  }
  const checked = validatePrepRecipe(data);
  if (!checked.ok) {
    // The schema's own words, with the step named as the adapter names it.
    return { error: `The recipe: ${checked.errors.map((line) => line.replace(/^\/steps\/(\d+)/, (_, n) => where(Number(n)))).join(" ")}` };
  }
  const recipe = checked.value;
  const seen = new Set<string>();
  for (const [index, step] of recipe.steps.entries()) {
    if (seen.has(step.id)) return { error: `${where(index)}: the step id '${step.id}' is used twice.` };
    seen.add(step.id);
    if ("normal" in step && Math.hypot(...step.normal) === 0) {
      return { error: `${where(index, step.kind)}: the normal must be a direction, not ${JSON.stringify(step.normal)}.` };
    }
    const defeature = defeatureProblem(step);
    if (defeature !== null) return { error: `${where(index, step.kind)}: ${defeature}` };
  }
  const heals = recipe.steps.flatMap((step, index) => (step.kind === "heal" ? [index] : []));
  if (heals.length > 0 && (heals.length > 1 || heals[0] !== 0)) {
    return {
      error: `A heal step comes first, once: the healing options apply as the file is read (${where(heals[heals.length - 1] ?? 0)} is a heal step).`,
    };
  }
  const loose = recipe.steps.flatMap((step, index) => (step.kind === "leave_loose_faces" ? [index] : []));
  if (loose.length > 1) {
    return {
      error: `Leave loose faces out is one step: the file's loose faces are left out once (${where(loose[loose.length - 1] ?? 0)} is a second).`,
    };
  }
  return { recipe };
}

/**
 * The recipe a prepare job is given: the one asked for, with the import's healing options as its
 * first step when it has no heal step of its own and the import healed (ADR-224). A file sewn into
 * a solid at import would otherwise be read without its solid by every recipe built on it. A
 * recipe whose heal step is its own keeps it, so a preparation may heal otherwise than its import.
 */
export function withImportHealing(recipe: PrepRecipe, healing: HealingOptions | null): PrepRecipe {
  if (recipe.steps[0]?.kind === "heal") return recipe;
  if (healing === null || !Object.values(healing).some(Boolean)) return recipe;
  let id = IMPORT_HEAL_ID;
  for (let n = 2; recipe.steps.some((step) => step.id === id); n++) id = `${IMPORT_HEAL_ID}-${n}`;
  const heal: PrepStep = { id, kind: "heal", ...healing };
  return { version: recipe.version, steps: [heal, ...recipe.steps] };
}
