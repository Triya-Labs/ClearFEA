// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare tab's steps as the workbench builds them (M20.10c, SPEC 3.3, 3.8 rules 2 to 4, 13.3
// Geometry / Prepare), pure:
//
// - a step is added to the recipe of the preparation the open simulation is on, the one the viewer
//   draws and whose tags the user picks, so the new preparation is that one with one step more;
// - a step names its bodies by fingerprint with the tag as a hint (3.8 rule 3), from that
//   preparation's topology, in metres;
// - Split by plane: a body, a plane through a point with a normal, and the side or sides kept;
//   Imprint: the bodies (every body when none is named) and the tolerance, 0.1 mm unless the user
//   sets another (3.3); Suppress body: the bodies taken out of the model; Share topology (M20.10g):
//   groups of bodies meshed with common nodes on the faces where they meet (3.3, 7.1); Defeature
//   (M20.10i): holes, fillets or chamfers up to a size, or faces picked, removed; Merge faces and
//   Collapse edges: strip faces narrower than a width, or edges shorter than a length, taken out of
//   the topology, offered from the small-feature list (4.5); Fix interferences (M22.13): the smaller
//   of two bodies that overlap subtracted from the larger (3.2), every body or those chosen;
// - each is checked before it is queued, with the worker's own refusals said first in words;
// - a preparation's suppressed bodies, read from its recipe for the tree's suppressed rows (13.6),
//   and the recipe that brings one back.

import {
  type DefeatureStep,
  namedMeshes,
  type PreparationView,
  type PrepRecipe,
  type PrepStep,
  type RecipeTarget,
  keptText,
  recipeScale,
  type SimulationSpec,
  type SmallFeature,
  scaleSetup,
  type Topology,
  type TopologyBody,
  type TopologyFace,
  type TypedLength,
} from "@clearfea/spec";

export type Vector = [number, number, number];

/** A step of the recipe without its id, which the recipe it joins gives it. */
export type NewStep = PrepStep extends infer S ? (S extends PrepStep ? Omit<S, "id"> : never) : never;

/** The normals Split by plane offers by name: the global axes, or one typed in. */
export const AXIS_NORMALS: Readonly<Record<"x" | "y" | "z", Vector>> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Imprint's tolerance unless the user sets another: 0.1 mm, SPEC 3.3 (SpaceClaim's default). */
export const IMPRINT_TOLERANCE = 1e-4;

/**
 * The tolerance the worker refuses, as a share of the model's diagonal (ADR-221 item 5): one that
 * large merges the bodies' own features or imprints nothing.
 */
export const IMPRINT_TOLERANCE_LIMIT = 0.01;

/** The id of the heal step the server puts first, carrying the import's healing options (ADR-224 item 6). */
const IMPORT_HEALING = "import-healing";

/** What the panels say for a geometry imported before the engine, whose entities have no fingerprint. */
export const NO_FINGERPRINTS =
  "This geometry was imported by an earlier version of the workbench, so its bodies cannot be named in a preparation step. Upload the file again to prepare it.";

/** A body as a step's target: its fingerprint, which finds it, and its tag as a hint; null without a fingerprint. */
export function bodyTarget(body: Pick<TopologyBody, "tag" | "fingerprint">): RecipeTarget | null {
  const print = body.fingerprint;
  if (print === undefined) return null;
  return { tag: body.tag, fingerprint: { centre: [...print.centre], size: print.size, type: print.type } };
}

/** Whether every body of the topology can be named in a step. */
export function canPrepare(topology: Pick<Topology, "bodies">): boolean {
  return topology.bodies.length > 0 && topology.bodies.every((b) => b.fingerprint !== undefined);
}

/** The steps of a preparation's recipe; none for a first preparation, whose recipe is its import's own. */
export function stepsOf(preparation: Pick<PreparationView, "recipe">): PrepStep[] {
  return [...(preparation.recipe?.steps ?? [])];
}

/** An id for a step of this kind not yet used in the steps: "split-2" after one split. */
export function nextStepId(steps: readonly Pick<PrepStep, "id">[], kind: PrepStep["kind"]): string {
  const used = new Set(steps.map((s) => s.id));
  for (let n = 1; ; n++) {
    const id = `${kind.replace(/_/g, "-")}-${n}`;
    if (!used.has(id)) return id;
  }
}

/** The recipe of the preparation the step is added to, with the step last (SPEC 3.8: the whole recipe, applied to the file). */
export function recipeWith(base: Pick<PreparationView, "recipe">, step: NewStep): PrepRecipe {
  const steps = stepsOf(base);
  return { version: 1, steps: [...steps, { ...step, id: nextStepId(steps, step.kind) } as PrepStep] };
}

const dot = (a: readonly number[], b: readonly number[]) => (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);

/** The step that leaves the file's loose faces out (SPEC 3.2, M20.22, ADR-243): it names no target. */
export const LEAVE_LOOSE_FACES: NewStep = { kind: "leave_loose_faces" };

/** Whether a preparation's recipe already leaves the file's loose faces out. */
export function leavesLooseFaces(preparation: Pick<PreparationView, "recipe">): boolean {
  return stepsOf(preparation).some((step) => step.kind === "leave_loose_faces");
}

/** The normal at unit length, or null for a zero or non-finite one. */
export function unitNormal(normal: readonly number[]): Vector | null {
  if (normal.length !== 3 || !normal.every(Number.isFinite)) return null;
  const length = Math.hypot(...normal);
  if (!(length > 0)) return null;
  return [(normal[0] as number) / length, (normal[1] as number) / length, (normal[2] as number) / length];
}

/** The plane as the viewer draws it: its unit normal and its distance from the origin along it, in metres. */
export function planeOf(point: readonly number[], normal: readonly number[]): { normal: Vector; offset: number } | null {
  const unit = unitNormal(normal);
  if (unit === null || point.length !== 3 || !point.every(Number.isFinite)) return null;
  return { normal: unit, offset: dot(unit, point) };
}

/** A body's box from its faces' boxes, [xmin, ymin, zmin, xmax, ymax, zmax] in metres; null when it has no face. */
export function bodyBox(topology: Pick<Topology, "faces">, body: Pick<TopologyBody, "faces">): number[] | null {
  const faces = new Set(body.faces);
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let any = false;
  for (const face of topology.faces) {
    if (!faces.has(face.tag)) continue;
    any = true;
    for (let k = 0; k < 3; k++) {
      box[k] = Math.min(box[k] as number, face.bbox[k] as number);
      box[k + 3] = Math.max(box[k + 3] as number, face.bbox[k + 3] as number);
    }
  }
  return any ? box : null;
}

/**
 * Whether the plane passes through the box, leaving some of it on each side: the corners' signed
 * distances from the plane differ in sign by more than a billionth of the box's diagonal.
 */
export function planeCrosses(box: readonly number[], point: readonly number[], normal: readonly number[]): boolean {
  const unit = unitNormal(normal);
  if (unit === null) return false;
  const lo = box.slice(0, 3);
  const hi = box.slice(3, 6);
  const diagonal = Math.hypot(...hi.map((h, k) => h - (lo[k] as number)));
  const margin = diagonal * 1e-9;
  let below = Infinity;
  let above = -Infinity;
  for (let corner = 0; corner < 8; corner++) {
    const at = [0, 1, 2].map((k) => ((corner >> k) & 1 ? (hi[k] as number) : (lo[k] as number)) - (point[k] as number));
    const distance = dot(unit, at);
    below = Math.min(below, distance);
    above = Math.max(above, distance);
  }
  return below < -margin && above > margin;
}

/** What Split by plane is given: the body, the plane's point (metres) and normal, and the side or sides kept. */
export interface SplitChoice {
  body: number | null;
  point: readonly (number | null)[];
  normal: readonly (number | null)[];
  keep: "both" | "positive" | "negative";
}

const filled = (values: readonly (number | null)[]): values is number[] =>
  values.length === 3 && values.every((v) => v !== null && Number.isFinite(v));

/** Why the split cannot be queued, or null. `label` names a body in words. */
export function splitProblem(choice: SplitChoice, topology: Pick<Topology, "bodies" | "faces">, label: (tag: number) => string): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (choice.body === null) return "Choose the body to split.";
  const body = topology.bodies.find((b) => b.tag === choice.body);
  if (body === undefined) return "Choose the body to split: the one chosen is not in this preparation.";
  const sharing = sharesFace(topology, [body.tag]);
  if (sharing !== null) return sharedRefusal(sharing, "A split", label);
  if (!filled(choice.point)) return "Enter the plane's position: x, y and z.";
  if (!filled(choice.normal)) return "Enter the plane's normal: x, y and z.";
  if (unitNormal(choice.normal) === null) return "Enter a normal that is not zero, for example 1, 0, 0 for a plane at right angles to x.";
  const box = bodyBox(topology, body);
  if (box !== null && !planeCrosses(box, choice.point, choice.normal)) {
    return `The plane does not cut ${label(body.tag)}: move its position inside the body.`;
  }
  return null;
}

/** The split step of the choice, or null while splitProblem has a problem with it. */
export function splitStep(choice: SplitChoice, topology: Pick<Topology, "bodies" | "faces">): NewStep | null {
  if (splitProblem(choice, topology, String) !== null) return null;
  const body = topology.bodies.find((b) => b.tag === choice.body);
  const target = body === undefined ? null : bodyTarget(body);
  if (target === null || !filled(choice.point) || !filled(choice.normal)) return null;
  return { kind: "split", body: target, point: [...choice.point] as Vector, normal: [...choice.normal] as Vector, keep: choice.keep };
}

// --- Split faces by a plane (SPEC 3.3 face split; M20.14, ADR-306) -------------------------------

/** What Split by plane is given when it splits faces: the faces picked, the plane's point (metres) and normal. */
export interface FaceSplitChoice {
  faces: readonly number[];
  point: readonly (number | null)[];
  normal: readonly (number | null)[];
}

/**
 * Why the face split cannot be queued, or null, said before a job is queued as the worker would
 * refuse it: no face picked, a face the step cannot name, a face of two bodies or of a body that
 * shares faces (ADR-306: an earlier share-topology step; splitting would divide the edges of what
 * the bodies share), or a plane that does not pass through a face's box. A plane that crosses a
 * curved face's box and still misses the face is refused by the worker, which cuts the face itself.
 */
export function faceSplitProblem(choice: FaceSplitChoice, topology: Pick<Topology, "bodies" | "faces">, label: (tag: number) => string): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (choice.faces.length === 0) {
    return "Select the faces to split in the viewer, for example the face a load acts on part of, then press Use the selected faces.";
  }
  const faces = topology.faces.filter((f) => choice.faces.includes(f.tag));
  if (faces.length !== choice.faces.length || faces.some((f) => f.fingerprint === undefined)) return NO_FINGERPRINTS;
  for (const face of faces) {
    const owners = [...new Set(face.bodies)].sort((a, b) => a - b);
    if (owners.length > 1) {
      return `Face ${face.tag} is a face of ${owners.map(label).join(" and ")} (share topology, an earlier step): splitting it would divide what they share. Go back to the preparation before the share-topology step and put this step first.`;
    }
  }
  const sharing = sharesFace(topology, [...new Set(faces.flatMap((f) => f.bodies))]);
  if (sharing !== null) {
    return `${label(sharing.body)} shares a face with ${label(sharing.other)} (share topology, an earlier step), and splitting its faces would divide the edges of what they share. Go back to the preparation before the share-topology step and put this step first.`;
  }
  if (!filled(choice.point)) return "Enter the plane's position: x, y and z.";
  if (!filled(choice.normal)) return "Enter the plane's normal: x, y and z.";
  if (unitNormal(choice.normal) === null) return "Enter a normal that is not zero, for example 1, 0, 0 for a plane at right angles to x.";
  for (const face of faces) {
    if (!planeCrosses(face.bbox, choice.point, choice.normal)) {
      return `The plane does not cut Face ${face.tag} in two: move it so that it passes through the face, not along its edge or in its plane, or leave the face out.`;
    }
  }
  return null;
}

/** The face split step of the choice, or null while faceSplitProblem has a problem with it. */
export function faceSplitStep(choice: FaceSplitChoice, topology: Pick<Topology, "bodies" | "faces">): NewStep | null {
  if (faceSplitProblem(choice, topology, String) !== null || !filled(choice.point) || !filled(choice.normal)) return null;
  const targets = [...choice.faces]
    .sort((a, b) => a - b)
    .map((tag) => topology.faces.find((f) => f.tag === tag))
    .map((face) => (face === undefined ? null : faceTarget(face)));
  if (targets.some((t) => t === null)) return null;
  return {
    kind: "face_split",
    faces: targets as [RecipeTarget, ...RecipeTarget[]],
    point: [...choice.point] as Vector,
    normal: [...choice.normal] as Vector,
  };
}

/** The box of the faces, [xmin, ymin, zmin, xmax, ymax, zmax] in metres; null for none. */
export function facesBox(topology: Pick<Topology, "faces">, tags: readonly number[]): number[] | null {
  return bodyBox(topology, { faces: [...tags] });
}

/** Why the imprint cannot be queued, or null. `bodies` are the bodies chosen, none for every body; tolerance in metres. */
export function imprintProblem(
  bodies: readonly number[],
  tolerance: number | null,
  topology: Pick<Topology, "bodies" | "size" | "faces">,
  label: (tag: number) => string = (tag) => `Body ${tag}`,
): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (topology.bodies.length < 2) return "Imprint needs two bodies or more that touch; this model has one.";
  if (bodies.length === 1) return "Choose two bodies or more, or none to imprint every body on the bodies it touches.";
  const sharing = sharesFace(topology, bodies.length === 0 ? topology.bodies.map((b) => b.tag) : bodies);
  if (sharing !== null) return sharedRefusal(sharing, "An imprint", label);
  if (tolerance === null || !(tolerance > 0)) return "Enter a tolerance greater than 0, for example 0.1 mm.";
  if (tolerance >= IMPRINT_TOLERANCE_LIMIT * topology.size) {
    return "The tolerance is too large: it must be under 1 % of the model's size, or it merges the bodies' own features. Close a gap between bodies in the CAD model instead.";
  }
  return null;
}

/** The imprint step, or null while imprintProblem has a problem with it. */
export function imprintStep(
  bodies: readonly number[],
  tolerance: number | null,
  topology: Pick<Topology, "bodies" | "size" | "faces">,
): NewStep | null {
  if (imprintProblem(bodies, tolerance, topology) !== null || tolerance === null) return null;
  const targets = topology.bodies.filter((b) => bodies.includes(b.tag)).map(bodyTarget);
  if (targets.some((t) => t === null)) return null;
  return { kind: "imprint", bodies: targets as RecipeTarget[], tolerance };
}

/** Why the bodies cannot be suppressed, or null. */
export function suppressProblem(bodies: readonly number[], topology: Pick<Topology, "bodies">): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (bodies.length === 0) return "Choose the bodies to suppress.";
  if (topology.bodies.every((b) => bodies.includes(b.tag))) return "Keep at least one body: suppressing every body leaves nothing to mesh.";
  return null;
}

/** The suppress step, or null while suppressProblem has a problem with it. */
export function suppressStep(bodies: readonly number[], topology: Pick<Topology, "bodies">): NewStep | null {
  if (suppressProblem(bodies, topology) !== null) return null;
  const targets = topology.bodies.filter((b) => bodies.includes(b.tag)).map(bodyTarget);
  if (targets.some((t) => t === null)) return null;
  return { kind: "suppress_body", bodies: targets as [RecipeTarget, ...RecipeTarget[]] };
}

// --- Fix interferences (SPEC 3.2; M22.13, ADR-333) ------------------------------------------------

/**
 * The bodies the geometry check found overlapping (its interferences row, SPEC 3.2), each finding's
 * bodies in order: the pairs the worker's step fixes, since it finds overlaps by the check's own line.
 * Null where the topology has no check (an import from before M20.2b): the worker then decides.
 */
export function overlappingBodies(topology: Pick<Topology, "check">): number[][] | null {
  const row = topology.check?.checks.find((c) => c.check === "interferences");
  if (row === undefined) return null;
  return row.items.map((item) => [...new Set(item.bodies)].sort((a, b) => a - b)).filter((bodies) => bodies.length > 0);
}

/**
 * Why the interferences of the bodies chosen (every body with none) cannot be fixed, or null: as
 * the worker refuses, said before the job is queued (a single body chosen, no two of them that
 * overlap, a body of a pair that shares a face with another, which the fix would give faces of its
 * own again). A cut that would leave a body in pieces, or nothing of it, is said by the preview.
 */
export function fixInterferencesProblem(
  bodies: readonly number[],
  topology: Pick<Topology, "bodies" | "faces" | "check">,
  label: (tag: number) => string = (tag) => `Body ${tag}`,
): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (topology.bodies.length < 2) return "Fix interferences needs two bodies or more that overlap; this model has one.";
  if (bodies.length === 1) return "Choose two bodies or more, or none to fix every body that overlaps another.";
  const chosen = new Set(bodies.length === 0 ? topology.bodies.map((b) => b.tag) : bodies);
  const found = overlappingBodies(topology);
  if (found === null) return null;
  const pairs = found.filter((pair) => pair.every((tag) => chosen.has(tag)));
  if (pairs.length === 0) {
    return bodies.length === 0
      ? "No two bodies overlap: the geometry check lists no interference, so there is nothing to fix. Bodies that only touch are bonded where they touch."
      : "No two of the bodies chosen overlap: the geometry check lists no interference between them. Choose the bodies it names, or none.";
  }
  const sharing = sharesFace(topology, [...new Set(pairs.flat())]);
  if (sharing !== null) return sharedRefusal(sharing, "Fixing interferences", label);
  return null;
}

/** The fix-interferences step, or null while fixInterferencesProblem has a problem with it. */
export function fixInterferencesStep(bodies: readonly number[], topology: Pick<Topology, "bodies" | "faces" | "check">): NewStep | null {
  if (fixInterferencesProblem(bodies, topology) !== null) return null;
  const targets = topology.bodies.filter((b) => bodies.includes(b.tag)).map(bodyTarget);
  if (targets.some((t) => t === null)) return null;
  return { kind: "fix_interferences", bodies: targets as RecipeTarget[] };
}

// --- Share topology (SPEC 3.3, 7.1; M20.10g, ADR-246) --------------------------------------------

/**
 * Each body that shares a face with another body (a face of two bodies, which an earlier
 * share-topology step makes), with the bodies it shares faces with, as the worker's `sharing` reads
 * the topology.
 */
export function sharingBodies(topology: Pick<Topology, "faces">): Map<number, number[]> {
  const out = new Map<number, Set<number>>();
  for (const face of topology.faces) {
    const owners = [...new Set(face.bodies)];
    if (owners.length < 2) continue;
    for (const body of owners) {
      const others = out.get(body) ?? new Set<number>();
      for (const other of owners) if (other !== body) others.add(other);
      out.set(body, others);
    }
  }
  return new Map([...out].sort(([a], [b]) => a - b).map(([body, others]) => [body, [...others].sort((a, b) => a - b)]));
}

/** The first of the bodies that shares a face with another body, with that body; null when none does. */
export function sharesFace(topology: Pick<Topology, "faces">, bodies: readonly number[]): { body: number; other: number } | null {
  const sharing = sharingBodies(topology);
  for (const body of [...bodies].sort((a, b) => a - b)) {
    const other = sharing.get(body)?.[0];
    if (other !== undefined) return { body, other };
  }
  return null;
}

/**
 * The worker's refusal of a split or an imprint after a share step (ADR-238 item 1), said before
 * the job is queued: it would give the body faces of its own again, so the group would silently be
 * bonded instead of sharing the face.
 */
function sharedRefusal(sharing: { body: number; other: number }, what: string, label: (tag: number) => string): string {
  return `${label(sharing.body)} shares a face with ${label(sharing.other)} (share topology, an earlier step). ${what} would give it faces of its own again, so the two would be bonded instead of sharing the face. Go back to the preparation before the share-topology step and put this step first.`;
}

/**
 * The groups of bodies that already share faces in this model, each joined through faces of two
 * bodies, bodies in order and groups by their first body.
 */
export function sharedGroups(topology: Pick<Topology, "faces">): number[][] {
  const sharing = sharingBodies(topology);
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (const start of sharing.keys()) {
    if (seen.has(start)) continue;
    const group: number[] = [];
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const body = queue.shift() as number;
      group.push(body);
      for (const other of sharing.get(body) ?? []) {
        if (!seen.has(other)) {
          seen.add(other);
          queue.push(other);
        }
      }
    }
    groups.push(group.sort((a, b) => a - b));
  }
  return groups;
}

/**
 * The bodies a setup asks to be swept with hexahedra, each with the mesh that asks it, as the mesh
 * job reads a method set (`Methods.asked`): the mesh's own method, then each body's item, a later
 * item over an earlier one. A mesh of linear elements gives every body tetrahedra, so it asks none
 * (ADR-210 reading 1).
 */
export function sweptBodies(spec: Pick<SimulationSpec, "mesh" | "meshes">): Map<number, string> {
  const out = new Map<number, string>();
  for (const mesh of namedMeshes(spec)) {
    if (mesh.order === 1) continue;
    const asked = new Map<number, string>();
    for (const item of mesh.bodyMethods ?? []) for (const tag of item.tags) asked.set(tag, item.method);
    for (const [tag, method] of asked) if (method === "swept" && !out.has(tag)) out.set(tag, mesh.name);
  }
  return out;
}

/**
 * Why the groups cannot be shared, or null, said before a job is queued as the worker would refuse
 * them (ADR-238 items 1 and 4): a group of fewer than two bodies; a body in two groups; a body the
 * open simulation's mesh sets to be swept, since a body that shares faces is meshed with
 * tetrahedra; a body that touches no other body of its group, read from the candidate bonds and the
 * faces already shared (when the model lists no bonds, the worker alone decides).
 */
export function shareProblem(
  groups: readonly (readonly number[])[],
  topology: Pick<Topology, "bodies" | "faces" | "bonds">,
  label: (tag: number) => string,
  swept: ReadonlyMap<number, string> = new Map(),
): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (topology.bodies.length < 2) return "Share topology needs two bodies or more that touch; this model has one.";
  const known = new Set(topology.bodies.map((b) => b.tag));
  const owner = new Map<number, number>();
  for (const [index, group] of groups.entries()) {
    const number = index + 1;
    const bodies = group.filter((tag) => known.has(tag));
    if (bodies.length < 2) return groups.length === 1 ? "Choose two bodies or more that touch." : `Choose two bodies or more for group ${number}.`;
    for (const tag of bodies) {
      const was = owner.get(tag);
      if (was !== undefined) return `${label(tag)} is in groups ${was} and ${number}: a body shares faces with one group only. Untick it in one of them.`;
      owner.set(tag, number);
    }
  }
  for (const [tag] of [...owner].sort(([a], [b]) => a - b)) {
    const mesh = swept.get(tag);
    if (mesh !== undefined) {
      return `${label(tag)} is set to be swept with hexahedra in ${mesh}, but a body that shares faces is meshed with tetrahedra: hexahedra and tetrahedra cannot share nodes. Set its method to Automatic or Tetrahedra on the Mesh tab, or leave it out of the group.`;
    }
  }
  if (topology.bonds === undefined) return null;
  // Bodies that touch: a candidate bond between them, or a face they already share.
  const touching = new Map<number, Set<number>>();
  const join = (a: number, b: number) => {
    if (a === b) return;
    touching.set(a, (touching.get(a) ?? new Set()).add(b));
    touching.set(b, (touching.get(b) ?? new Set()).add(a));
  };
  for (const bond of topology.bonds) join(bond.bodies[0], bond.bodies[1]);
  for (const [body, others] of sharingBodies(topology)) for (const other of others) join(body, other);
  for (const [index, group] of groups.entries()) {
    const bodies = [...new Set(group.filter((tag) => known.has(tag)))].sort((a, b) => a - b);
    const inside = new Set(bodies);
    const joined = new Set([bodies[0] as number]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const body of [...joined]) {
        for (const other of touching.get(body) ?? []) {
          if (inside.has(other) && !joined.has(other)) {
            joined.add(other);
            grew = true;
          }
        }
      }
    }
    const apart = bodies.find((tag) => !joined.has(tag));
    if (apart !== undefined) {
      const which = groups.length === 1 ? "the group" : `group ${index + 1}`;
      return `${label(apart)} touches no other body of ${which}, so there is no face for it to share. Leave it out of the group, or put it in a group with a body it touches.`;
    }
  }
  return null;
}

/** The share-topology step of the groups, each group's bodies in order, or null while shareProblem has a problem with them. */
export function shareStep(
  groups: readonly (readonly number[])[],
  topology: Pick<Topology, "bodies" | "faces" | "bonds">,
  swept: ReadonlyMap<number, string> = new Map(),
): NewStep | null {
  if (shareProblem(groups, topology, String, swept) !== null) return null;
  const targets = groups.map((group) =>
    [...new Set(group)].sort((a, b) => a - b).map((tag) => {
      const body = topology.bodies.find((b) => b.tag === tag);
      return body === undefined ? null : bodyTarget(body);
    }),
  );
  if (targets.some((group) => group.some((t) => t === null))) return null;
  type Group = [RecipeTarget, RecipeTarget, ...RecipeTarget[]];
  return { kind: "share_topology", groups: targets as [Group, ...Group[]] };
}

// --- Defeature, Merge faces and Collapse edges (SPEC 3.3, 4.5; M20.10i, ADR-294) ----------------

/** A face as a step's target: its fingerprint, which finds it, and its tag as a hint; null without a fingerprint. */
export function faceTarget(face: Pick<TopologyFace, "tag" | "fingerprint">): RecipeTarget | null {
  const print = face.fingerprint;
  if (print === undefined) return null;
  return { tag: face.tag, fingerprint: { centre: [...print.centre], size: print.size, type: print.type } };
}

/** What Defeature removes: the holes, fillets or chamfers up to a size, or the faces picked. */
export type DefeatureFeature = DefeatureStep["feature"];

/** The size a defeature by size is given, in words, for each feature it recognises. */
export const DEFEATURE_SIZE: Readonly<Record<Exclude<DefeatureFeature, "faces">, string>> = {
  holes: "Largest hole diameter",
  fillets: "Largest fillet radius",
  chamfers: "Largest chamfer width",
};

/** What Defeature is given: the feature, its largest size (metres), the bodies (none for every body) and the faces. */
export interface DefeatureChoice {
  feature: DefeatureFeature;
  /** For holes, fillets and chamfers: the largest one removed, in metres. */
  maxSize: number | null;
  /** For holes, fillets and chamfers: the bodies it acts on, none for every body. */
  bodies: readonly number[];
  /** For picked faces, the faces removed; for the others, faces whose feature is kept. */
  faces: readonly number[];
}

/** The bodies a defeature acts on: those of its faces when it removes picked faces, else those chosen, else every body. */
function defeatureBodies(choice: DefeatureChoice, topology: Pick<Topology, "bodies" | "faces">): number[] {
  if (choice.feature === "faces") {
    return [...new Set(topology.faces.filter((f) => choice.faces.includes(f.tag)).flatMap((f) => f.bodies))].sort((a, b) => a - b);
  }
  return choice.bodies.length === 0 ? topology.bodies.map((b) => b.tag) : [...choice.bodies];
}

/**
 * Why the defeature cannot be queued, or null, said before a job is queued as the worker would
 * refuse it: a size missing or not positive, no face picked, a face the step cannot name, or a body
 * that shares a face with another (ADR-238 item 1: defeaturing it would give it faces of its own
 * again).
 */
export function defeatureProblem(choice: DefeatureChoice, topology: Pick<Topology, "bodies" | "faces">, label: (tag: number) => string): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (choice.feature === "faces") {
    if (choice.faces.length === 0) return "Select the faces of the feature in the viewer, for example a hole's wall and its bottom, then press Use the selected faces.";
  } else if (choice.maxSize === null || !(choice.maxSize > 0)) {
    return `Enter the ${DEFEATURE_SIZE[choice.feature].toLowerCase()}, greater than 0: every ${choice.feature.slice(0, -1)} up to that size is removed.`;
  }
  const named = topology.faces.filter((f) => choice.faces.includes(f.tag));
  if (named.length !== choice.faces.length || named.some((f) => f.fingerprint === undefined)) return NO_FINGERPRINTS;
  const sharing = sharesFace(topology, defeatureBodies(choice, topology));
  if (sharing !== null) return sharedRefusal(sharing, "Defeaturing", label);
  return null;
}

/** The defeature step of the choice, or null while defeatureProblem has a problem with it. */
export function defeatureStep(choice: DefeatureChoice, topology: Pick<Topology, "bodies" | "faces">): NewStep | null {
  if (defeatureProblem(choice, topology, String) !== null) return null;
  const faces = topology.faces.filter((f) => choice.faces.includes(f.tag)).map(faceTarget);
  const bodies = choice.feature === "faces" ? [] : topology.bodies.filter((b) => choice.bodies.includes(b.tag)).map(bodyTarget);
  if (faces.some((t) => t === null) || bodies.some((t) => t === null)) return null;
  return {
    kind: "defeature",
    feature: choice.feature,
    maxSize: choice.feature === "faces" ? null : choice.maxSize,
    bodies: bodies as RecipeTarget[],
    faces: faces as RecipeTarget[],
  };
}

/**
 * The largest width or length Merge faces and Collapse edges take, as a share of the model's
 * diagonal (ADR-294): they are for features far smaller than the mesh; a larger one is a feature
 * to remove with Defeature. It is the mesh job's own check of a mesh against the preparation
 * (the worker's `mesh_finish.BOX_TOLERANCE`): a merged edge's nodes lie off it by up to the
 * deviation, and a larger one would make a preparation no mesh can be made of.
 */
export const VIRTUAL_LIMIT = 0.001;

/** Merge faces takes a width, Collapse edges a length. */
export type VirtualKind = "merge_faces" | "collapse_edges";

/** Why Merge faces or Collapse edges cannot be queued with this width or length (metres), or null. */
export function virtualProblem(kind: VirtualKind, limit: number | null, topology: Pick<Topology, "bodies" | "size">): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  const what = kind === "merge_faces" ? "width" : "length";
  if (limit === null || !(limit > 0)) {
    return kind === "merge_faces"
      ? "Enter the largest width of a strip face to merge, greater than 0."
      : "Enter the length of the longest edge to collapse, greater than 0.";
  }
  if (limit >= VIRTUAL_LIMIT * topology.size) {
    return `The ${what} is too large for this model: it must be under 0.1 % of the model's size (the diagonal of its box). Merging faces and collapsing edges are for features far smaller than the mesh; remove a larger feature with Defeature.`;
  }
  return null;
}

/** The Merge faces or Collapse edges step, or null while virtualProblem has a problem with it. */
export function virtualStep(kind: VirtualKind, limit: number | null, topology: Pick<Topology, "bodies" | "size">): NewStep | null {
  if (virtualProblem(kind, limit, topology) !== null || limit === null) return null;
  return kind === "merge_faces" ? { kind, maxWidth: limit } : { kind, maxLength: limit };
}

/**
 * A face's width as a strip, twice its area over its perimeter, in metres: exactly the width of a
 * long rectangle, as the engine first judges a strip; null when the topology lists no edge of it.
 */
export function stripWidth(topology: Pick<Topology, "faces" | "edges">, tag: number): number | null {
  const face = topology.faces.find((f) => f.tag === tag);
  const perimeter = (topology.edges ?? []).filter((e) => e.faces.includes(tag)).reduce((sum, e) => sum + e.length, 0);
  if (face === undefined || !(perimeter > 0)) return null;
  return (2 * face.area) / perimeter;
}

/**
 * A round width or length a little above a feature's own size (1, 2 or 5 times a power of ten, at
 * least `margin` times it), for the small-feature list's actions; null when that is not under
 * 0.1 % of the model's size, where Merge faces and Collapse edges refuse it.
 */
export function limitAbove(value: number, topology: Pick<Topology, "size">, margin = 2): number | null {
  if (!(value > 0)) return null;
  const wanted = value * margin;
  const power = 10 ** Math.floor(Math.log10(wanted));
  const round = [1, 2, 5, 10].map((m) => Number((m * power).toPrecision(12))).find((v) => v >= wanted * (1 - 1e-12)) ?? 10 * power;
  return round < VIRTUAL_LIMIT * topology.size ? round : null;
}

/**
 * What the small-feature list's action opens: a step panel with its width, length or faces filled
 * in; or Suppress body on a body of the preparation named, from the tree or the body's own panel
 * (M22.36), since a tag names a body of one preparation alone.
 */
export type StepPreset =
  | { item: "merge"; maxWidth: number }
  | { item: "collapse"; maxLength: number }
  | { item: "defeature"; faces: number[] }
  | { item: "suppress"; body: number; preparation: string | null };

/**
 * The actions a small feature offers (SPEC 4.5: merge faces, collapse edges, defeature, or accept):
 * a short edge is collapsed; a small or sliver face is merged where it is a strip narrow enough
 * for Merge faces, and can always be removed by Defeature with the face picked. A tiny body offers
 * none: it is accepted, or suppressed.
 */
export function featureActions(
  feature: Pick<SmallFeature, "kind" | "tag" | "value">,
  topology: Pick<Topology, "faces" | "edges" | "size">,
): { name: string; preset: StepPreset }[] {
  if (feature.kind === "short_edge") {
    const length = topology.edges?.find((e) => e.tag === feature.tag)?.length ?? feature.value;
    const limit = limitAbove(length, topology, 1.5);
    return limit === null ? [] : [{ name: "Collapse", preset: { item: "collapse", maxLength: limit } }];
  }
  if (feature.kind === "small_face" || feature.kind === "sliver_face") {
    const width = stripWidth(topology, feature.tag);
    const limit = width === null ? null : limitAbove(width, topology);
    const remove = { name: "Remove", preset: { item: "defeature" as const, faces: [feature.tag] } };
    return limit === null ? [remove] : [{ name: "Merge", preset: { item: "merge", maxWidth: limit } }, remove];
  }
  return [];
}

// --- Suppressed bodies (SPEC 3.3 "suppress", 13.6 the suppressed mark) ---------------------------

/** A body a preparation's recipe suppressed: the step, its target, and the preparation it was chosen on, when listed. */
export interface SuppressedBody {
  /** Its tree item, `suppressed:<step id>:<tag>`. */
  item: string;
  stepId: string;
  /** Its tag in the preparation it was chosen on (the model before its step). */
  tag: number;
  /** Its volume, cubic metres. */
  volume: number;
  /** The preparation the step was added to, whose tags `tag` is of; null when none of those listed is it. */
  from: string | null;
}

export function suppressedItem(stepId: string, tag: number): string {
  return `suppressed:${stepId}:${tag}`;
}

/** The step id and tag of a tree item from suppressedItem, or null. */
export function suppressedOf(item: string): { stepId: string; tag: number } | null {
  const match = /^suppressed:(.+):(\d+)$/.exec(item);
  return match ? { stepId: match[1] as string, tag: Number(match[2]) } : null;
}

/** A value with its object keys in order, so two recipes compare by what they hold. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** The steps as they change the model: the heal step the server carried from the import is the import's own. */
const asChanged = (steps: readonly PrepStep[]) => JSON.stringify(canonical(steps.filter((s) => !(s.kind === "heal" && s.id === IMPORT_HEALING))));

/** The preparation whose steps are the given ones, the first for none; null when none listed is. */
export function preparationWithSteps(steps: readonly PrepStep[], preparations: readonly PreparationView[]): PreparationView | null {
  const wanted = asChanged(steps);
  return preparations.find((p) => asChanged(stepsOf(p)) === wanted) ?? null;
}

/** The bodies the preparation's recipe suppressed, step by step, each with the preparation it was chosen on. */
export function suppressedBodies(preparation: Pick<PreparationView, "recipe">, preparations: readonly PreparationView[]): SuppressedBody[] {
  const steps = stepsOf(preparation);
  return steps.flatMap((step, index) => {
    if (step.kind !== "suppress_body") return [];
    const from = preparationWithSteps(steps.slice(0, index), preparations)?.id ?? null;
    return step.bodies.map((body) => ({
      item: suppressedItem(step.id, body.tag),
      stepId: step.id,
      tag: body.tag,
      volume: body.fingerprint.size,
      from,
    }));
  });
}

/**
 * What a suppressed body is called in the tree and on its panel (M20.28): its name in the
 * preparation it was suppressed from, with that preparation beside it, "Body 1 of Preparation 2".
 * A body's number is of its own preparation (SPEC 3.8 rule 5), so the bodies a suppression keeps
 * are numbered afresh and one of them may carry the number the suppressed body had there; naming
 * the preparation keeps the two rows apart. A preparation its user named is named by that name.
 */
export function suppressedLabel(name: string, from: Pick<PreparationView, "number" | "name"> | null): string {
  if (from === null) return name;
  const own = from.name?.trim() ?? "";
  return `${name} of ${own === "" ? `Preparation ${from.number}` : own}`;
}

/**
 * The preparation's recipe with one suppressed body brought back: taken out of its step, and the
 * step left out when it suppressed nothing else. Applied, it makes a new preparation (3.8: a
 * preparation never changes).
 */
export function recipeWithout(preparation: Pick<PreparationView, "recipe">, stepId: string, tag: number): PrepRecipe {
  const steps = stepsOf(preparation).flatMap((step): PrepStep[] => {
    if (step.id !== stepId || step.kind !== "suppress_body") return [step];
    const [first, ...rest] = step.bodies.filter((b) => b.tag !== tag);
    return first === undefined ? [] : [{ ...step, bodies: [first, ...rest] }];
  });
  return { version: 1, steps };
}

// --- Scale (SPEC 3.3 Transform: scale, 3.1's Scale escape hatch; M20.14, ADR-306) ----------------

/**
 * The largest factor Scale takes, and its inverse the smallest: as far apart as a metre and a
 * millimetre, the widest two lengths of the units table are apart (the worker's `SCALE_LIMIT`).
 */
export const SCALE_LIMIT = 1000;

/**
 * The factor that makes a model read in one unit the size it was drawn in another: a file read as
 * millimetres that was drawn in inches is scaled by 25.4. From the units table, never a factor of
 * its own.
 */
export function unitFactor(readIn: string, drawnIn: string, metresPer: (unit: string) => number): number {
  return metresPer(drawnIn) / metresPer(readIn);
}

/** Why the scale cannot be queued, or null: a factor missing, not positive, 1, or out of range. */
export function scaleProblem(factor: number | null, topology: Pick<Topology, "bodies">): string | null {
  if (!canPrepare(topology)) return NO_FINGERPRINTS;
  if (factor === null || !Number.isFinite(factor) || !(factor > 0)) {
    return "Enter the factor, greater than 0: every length of the model is multiplied by it.";
  }
  if (factor === 1) return "A scale of 1 changes nothing: enter the factor the model is to be scaled by.";
  if (factor > SCALE_LIMIT || factor < 1 / SCALE_LIMIT) {
    return `A scale of ${factor} is out of range: the factor is between 1/${SCALE_LIMIT} and ${SCALE_LIMIT}, as far apart as a metre and a millimetre. Check the factor, or upload the file again in the right unit.`;
  }
  return null;
}

/** The scale step of the factor, or null while scaleProblem has a problem with it. */
export function scaleStep(factor: number | null, topology: Pick<Topology, "bodies">): NewStep | null {
  if (scaleProblem(factor, topology) !== null || factor === null) return null;
  return { kind: "scale", factor };
}

/** A number as the report shows it: at most six significant figures, no trailing zeros. */
const reportNumber = (value: number) => String(Number(value.toPrecision(6)));

/**
 * A length or a point as the report shows it: "12.7 mm", or "(254, 0, 12.7) mm" when every
 * coordinate is in one unit, else each with its own ("(254 mm, 1 in, not entered)").
 */
export function lengthText(value: TypedLength): string {
  if ("value" in value) return `${reportNumber(value.value)} ${value.unit}`;
  const parts = [value.x, value.y, value.z];
  const units = new Set(parts.map((q) => q?.unit ?? null));
  const [only] = [...units];
  if (units.size === 1 && only !== null && only !== undefined) {
    return `(${parts.map((q) => reportNumber(q?.value ?? 0)).join(", ")}) ${only}`;
  }
  return `(${parts.map((q) => (q === null ? "not entered" : `${reportNumber(q.value)} ${q.unit}`)).join(", ")})`;
}

/** What accepting a report across a scale does to the setup's values, each a line of the report. */
export interface CarriedSetup {
  /** Places on the model, scaled with it: "Arm: its point, (254, 0, 0) mm becomes (6451.6, 0, 0) mm". */
  places: string[];
  /** Element sizes, scaled so the mesh follows the model. */
  sizes: string[];
  /** Values kept as typed, which a run asks to be checked while they are unchanged: "Pulled end: its displacement, x 0.1 mm". */
  kept: string[];
}

/**
 * The setup carried across a scale of `factor` in words (M20.55, ADR-311): what the API's accept
 * does, by the same function (`scaleSetup` of @clearfea/spec), so the report shows it before.
 */
export function carriedAcrossScale(spec: SimulationSpec, factor: number): CarriedSetup {
  const { scaled, kept } = scaleSetup(spec, factor);
  const line = (v: (typeof scaled)[number]) => `${v.name}: ${v.what}, ${lengthText(v.was)} becomes ${lengthText(v.becomes)}`;
  return {
    places: scaled.filter((v) => v.kind === "place").map(line),
    sizes: scaled.filter((v) => v.kind === "size").map(line),
    kept: kept.map((k) => `${k.name}: ${k.what}, ${keptText(k.value)}`),
  };
}

/** The factor every earlier scale step of the preparation's recipe multiplies the model by, 1 for none. */
export function scaledBy(preparation: Pick<PreparationView, "recipe">): number {
  return recipeScale(preparation.recipe);
}
