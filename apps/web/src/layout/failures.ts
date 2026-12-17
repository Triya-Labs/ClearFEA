// SPDX-License-Identifier: AGPL-3.0-or-later
// What a failed mesh job offers (SPEC 4.5, M20.9d, ADR-304). The worker sends, beside the
// failure's words, its evidence: the situation of SPEC 4.5's table, the bodies, faces and edges in
// the way (tags of the mesh's preparation), the point where the mesher stopped when it says, and
// what to try. Here that becomes the Messages entry's "where" line and its actions, each with the
// reason it cannot be taken now, if any; App.tsx takes them (`failureAction`): it selects the
// entities in the viewer, saves them as a selection, and opens the panel the action names. A
// mesh whose elements fail the quality gate is no failed job: its message comes from the mesh's
// own quality (`qualityFailure`), with the same kind of actions.
//
// Pure.

import {
  type FailureAction,
  type FailureEvidence,
  type MeshQuality,
  nextSelectionId,
  type SavedSelection,
  type SelectionEntity,
  type SimulationSpec,
  savedSelections,
  type Topology,
} from "@clearfea/spec";
import { type StepPreset, limitAbove, stripWidth } from "../geometry/prepSteps";

/** The words on each action's button, which say what it opens. */
export const ACTION_LABELS: Record<FailureAction, string> = {
  mesh_size: "Mesh size",
  curvature: "Curvature angle",
  order: "Element order",
  algorithm: "Volume algorithm",
  local_size: "Local size",
  region: "Sphere of influence",
  merge_faces: "Merge faces",
  collapse_edges: "Collapse edges",
  defeature: "Defeature",
  split: "Split by plane",
  suppress: "Suppress body",
  tetrahedra: "Mesh with tetrahedra",
  source: "Source and target",
  fix_interferences: "Fix interferences",
  retry: "Generate again",
  report: "Copy a report",
};

/** What each action opens, for the button's tooltip. */
const ACTION_TITLES: Record<FailureAction, string> = {
  mesh_size: "Open the mesh's Settings: a smaller or larger global size, or another fineness",
  curvature: "Open the mesh's Settings: a smaller curvature angle (Advanced)",
  order: "Open the mesh's Settings: quadratic elements",
  algorithm: "Open the mesh's Settings: another volume algorithm (Advanced)",
  local_size: "Add a local size on what stopped the mesh",
  region: "Add a sphere of influence round the point where the mesh stopped",
  merge_faces: "Open Merge faces with the width of these faces filled in",
  collapse_edges: "Open Collapse edges with the length of these edges filled in",
  defeature: "Open Defeature with these faces picked",
  split: "Open Split by plane on this body",
  suppress: "Open Suppress body with these bodies picked",
  tetrahedra: "Add a method of tetrahedra on these bodies",
  source: "Add a sweep of this body and pick its source and target faces",
  fix_interferences: "Fix interferences",
  retry: "Generate the mesh again",
  report: "Copy what happened, to send to your server's administrator",
};

/** Why Fix interferences is greyed (SPEC 3.2; the geometry check says the same). */
export const NOT_BUILT = "Fix interferences is not available in the workbench yet.";
/** Why an action that needs the mesh's tags is greyed when the setup open is on another model. */
export const ELSEWHERE = "Open the simulation whose mesh this was, on the preparation it was made from, to act on what stopped it.";
/** Why an action that changes the setup is greyed in a read-only workbench. */
export const READ_ONLY = "Copy this example to your projects to change its setup.";

/** One action of a message: "show" selects what it names in the viewer; the rest are SPEC 4.5's. */
export type MessageAction = {
  id: FailureAction | "show";
  label: string;
  title: string;
  /** Why it cannot be taken now, or null. */
  unavailable: string | null;
};

/** Actions that need the mesh's tags to be the open setup's. */
const ON_TAGS: ReadonlySet<FailureAction> = new Set([
  "local_size",
  "region",
  "merge_faces",
  "collapse_edges",
  "defeature",
  "split",
  "suppress",
  "tetrahedra",
  "source",
]);
/** Actions that change nothing of the setup. */
const READS: ReadonlySet<FailureAction> = new Set(["report", "fix_interferences"]);

/** "1", "1 and 2", "1, 2 and 3", "1, 2, 3 and 4 more". */
export function listed(tags: readonly number[], most = 4): string {
  const shown = tags.slice(0, most).map(String);
  const more = tags.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** The step words of SPEC 4.5's situations, for the line under the message. */
const SITUATIONS: Record<FailureEvidence["situation"], string> = {
  size: "Cannot be meshed at the size asked",
  sweep: "Cannot be swept",
  small_features: "Small features in the way",
  crossing: "Bodies crossing each other",
  crash: "The mesher stopped",
  quality: "Elements fail the quality gate",
  volume: "The mesh does not hold the body",
  settings: "A mesh control does not fit the model",
  folded: "Faces lie on each other",
};

/**
 * What a failure names, in words for the line under its message: "Cannot be meshed at the size
 * asked: body 2 (Bracket), faces 12 and 14". Null when it names nothing and says no step.
 */
export function whereWords(evidence: FailureEvidence, bodyLabel: (tag: number) => string): string | null {
  const parts: string[] = [];
  if (evidence.bodies.length === 1) parts.push(`${bodyLabel(evidence.bodies[0] ?? 0)}`);
  else if (evidence.bodies.length > 1) parts.push(evidence.bodies.slice(0, 4).map(bodyLabel).join(", ") + (evidence.bodies.length > 4 ? ` and ${evidence.bodies.length - 4} more` : ""));
  if (evidence.faces.length > 0) parts.push(`face${evidence.faces.length === 1 ? "" : "s"} ${listed(evidence.faces)}`);
  if (evidence.edges.length > 0) parts.push(`edge${evidence.edges.length === 1 ? "" : "s"} ${listed(evidence.edges)}`);
  if (evidence.step !== undefined) parts.push(`while ${evidence.step}`);
  if (parts.length === 0) return null;
  return `${SITUATIONS[evidence.situation]}: ${parts.join(", ")}`;
}

/** Whether the evidence names anything the viewer can show. */
export function namesEntities(evidence: Pick<FailureEvidence, "bodies" | "faces" | "edges">): boolean {
  return evidence.bodies.length + evidence.faces.length + evidence.edges.length > 0;
}

/**
 * The open setup, as far as a failure's actions need it: its topology when the failed mesh is a
 * mesh of the open simulation on the preparation the setup is on, else null; and whether the
 * workbench is read-only.
 */
export interface FailureContext {
  topology: Pick<Topology, "bodies" | "faces" | "edges" | "size" | "smallFeatures"> | null;
  readOnly: boolean;
}

/** The faces and edges the geometry check lists as small features, among those named, else on the bodies named. */
export function featuresOf(
  evidence: Pick<FailureEvidence, "bodies" | "faces" | "edges">,
  topology: Pick<Topology, "faces" | "edges" | "smallFeatures">,
): { faces: number[]; edges: number[] } {
  const small = topology.smallFeatures ?? [];
  const smallFaces = new Set(small.filter((s) => s.kind === "small_face" || s.kind === "sliver_face").map((s) => s.tag));
  const shortEdges = new Set(small.filter((s) => s.kind === "short_edge").map((s) => s.tag));
  let faces = evidence.faces.filter((f) => smallFaces.has(f));
  let edges = evidence.edges.filter((e) => shortEdges.has(e));
  if (faces.length === 0 && edges.length === 0) {
    const bodies = new Set(evidence.bodies);
    const onBodies = new Set(topology.faces.filter((f) => f.bodies.some((b) => bodies.has(b))).map((f) => f.tag));
    faces = [...smallFaces].filter((f) => onBodies.has(f));
    edges = [...shortEdges].filter((e) => (topology.edges ?? []).some((x) => x.tag === e && x.faces.some((f) => onBodies.has(f))));
  }
  return { faces: faces.sort((a, b) => a - b), edges: edges.sort((a, b) => a - b) };
}

/**
 * What Merge faces, Collapse edges or Defeature opens with (SPEC 4.5's small features), as the
 * small-feature list's actions fill them in (M20.10i), or why it cannot open: the widest strip's
 * width and the longest edge's length, under the 0.1 % of the model that the steps take.
 */
export function stepPresetOf(
  action: "merge_faces" | "collapse_edges" | "defeature",
  evidence: Pick<FailureEvidence, "bodies" | "faces" | "edges">,
  topology: Pick<Topology, "faces" | "edges" | "size" | "smallFeatures">,
): { preset: StepPreset } | { unavailable: string } {
  const features = featuresOf(evidence, topology);
  if (action === "defeature") {
    const faces = features.faces.length > 0 ? features.faces : evidence.faces;
    return faces.length > 0 ? { preset: { item: "defeature", faces } } : { unavailable: "No face to remove is named." };
  }
  if (action === "merge_faces") {
    const widths = features.faces.map((f) => stripWidth(topology, f)).filter((w): w is number => w !== null);
    const limit = widths.length === 0 ? null : limitAbove(Math.max(...widths), topology);
    return limit === null
      ? { unavailable: "These faces are not narrow strips that Merge faces takes; remove them with Defeature." }
      : { preset: { item: "merge", maxWidth: limit } };
  }
  const lengths = features.edges.map((e) => topology.edges?.find((x) => x.tag === e)?.length).filter((l): l is number => l !== undefined);
  const limit = lengths.length === 0 ? null : limitAbove(Math.max(...lengths), topology, 1.5);
  return limit === null
    ? { unavailable: "No edge short enough for Collapse edges is named." }
    : { preset: { item: "collapse", maxLength: limit } };
}

/** The actions of a failure's message: Show first, where it names anything, then SPEC 4.5's. */
export function failureActions(evidence: FailureEvidence, context: FailureContext): MessageAction[] {
  const actions: MessageAction[] = [];
  if (evidence.situation === "quality") {
    // SPEC 4.5's "isolate failed elements", on the mesh's own files: no tags of the setup needed.
    actions.push({ id: "show", label: "Isolate failed elements", title: "Show the failed elements alone, in the mesh's Quality view", unavailable: null });
  } else if (namesEntities(evidence)) {
    actions.push({
      id: "show",
      label: "Show",
      title: "Select what it names in the viewer",
      unavailable: context.topology === null ? ELSEWHERE : null,
    });
  }
  for (const id of evidence.actions) {
    let unavailable: string | null = null;
    if (id === "fix_interferences") unavailable = NOT_BUILT;
    else if (context.readOnly && !READS.has(id)) unavailable = READ_ONLY;
    else if (ON_TAGS.has(id) && context.topology === null) unavailable = ELSEWHERE;
    else if ((id === "merge_faces" || id === "collapse_edges" || id === "defeature") && context.topology !== null) {
      const preset = stepPresetOf(id, evidence, context.topology);
      if ("unavailable" in preset) unavailable = preset.unavailable;
    } else if ((id === "split" || id === "source") && evidence.bodies.length === 0) unavailable = "No body is named.";
    else if (id === "region" && evidence.point === undefined) unavailable = "The mesher did not say where it stopped.";
    actions.push({ id, label: ACTION_LABELS[id], title: ACTION_TITLES[id], unavailable });
  }
  return actions;
}

/**
 * A report of a failed mesh job to copy (SPEC 4.5's "report"): what the job was, its words, and
 * its evidence, for the server's administrator.
 */
export function reportText(job: { id: string; label: string; failureMessage: string | null; finishedAt: string | null }, evidence: FailureEvidence): string {
  const lines = [
    `Mesh job ${job.id} of "${job.label}" failed${job.finishedAt === null ? "" : ` at ${job.finishedAt}`}.`,
    job.failureMessage ?? "",
    `Situation: ${evidence.situation}${evidence.step === undefined ? "" : `, while ${evidence.step}`}.`,
  ];
  if (namesEntities(evidence)) lines.push(`Bodies ${evidence.bodies.join(", ") || "-"}; faces ${evidence.faces.join(", ") || "-"}; edges ${evidence.edges.join(", ") || "-"}.`);
  return lines.filter((l) => l !== "").join("\n");
}

/**
 * SPEC 4.3's fail lines of the two element rows: a Jacobian ratio below 0.025 (or not positive),
 * a volume not positive. `worker/tests/test_failure_evidence.py` holds the first equal to the
 * mesh job's (`prep/quality.py`, JACOBIAN_FAIL).
 */
export const JACOBIAN_FAIL = 0.025;

/**
 * The evidence of a mesh whose elements fail the quality gate after repair (SPEC 4.5's sixth
 * row): no job failed, the mesh is kept and a run is refused on it. The count is the gate's; the
 * bodies are those holding a failed element among each metric's 25 worst (the summary keeps no
 * failed count per body), which name every body when the failed elements are few, as they are
 * after repair. What to try is a local size there or another method, never acceptance (SPEC 4.5:
 * accept is not offered for FAIL rows). Null for a mesh that fails nothing.
 */
export function qualityFailure(
  quality: Pick<MeshQuality, "gate" | "metrics" | "bodies"> | null | undefined,
): { failed: number; evidence: FailureEvidence } | null {
  const gate = quality?.gate;
  if (gate === undefined || gate.verdict !== "fail") return null;
  const bodies = new Set<number>();
  for (const metric of quality?.metrics ?? []) {
    for (const worst of metric.worst) {
      const failed =
        (metric.metric === "jacobian" && !(worst.value >= JACOBIAN_FAIL)) || (metric.metric === "volume" && !(worst.value > 0));
      if (failed) bodies.add(worst.body);
    }
  }
  const named = [...bodies].sort((a, b) => a - b);
  const swept = (quality?.bodies ?? []).some((b) => b.element === "C3D20" && bodies.has(b.tag));
  const actions: FailureAction[] = [
    ...(named.length > 0 ? (["local_size"] as const) : []),
    "mesh_size",
    "algorithm",
    ...(swept ? (["tetrahedra"] as const) : []),
  ];
  return { failed: gate.failedElements, evidence: { situation: "quality", bodies: named, faces: [], edges: [], actions } };
}

/**
 * The bodies that asked for hexahedra and kept tetrahedra, with the reason the mesh records (SPEC
 * 4.5's second row; M20.8a): no job failed, the mesh holds them as tetrahedra. Its actions: mesh
 * them with tetrahedra (Automatic's default, which also ends the asking), split them, or pick
 * another source face. Null when every body got what it asked for.
 */
export function sweepFallback(quality: Pick<MeshQuality, "bodies"> | null | undefined): { bodies: { tag: number; reason: string }[]; evidence: FailureEvidence } | null {
  const fell = (quality?.bodies ?? []).filter((b) => b.reason !== undefined && b.chosen !== true);
  if (fell.length === 0) return null;
  return {
    bodies: fell.map((b) => ({ tag: b.tag, reason: b.reason?.text ?? "" })),
    evidence: { situation: "sweep", bodies: fell.map((b) => b.tag).sort((a, b) => a - b), faces: [], edges: [], actions: ["tetrahedra", "split", "source"] },
  };
}

/**
 * The pairs of bodies that cross each other deeper than an interference fit (SPEC 4.5's fourth
 * row, as ADR-304 reads it): the geometry check's interferences row (SPEC 3.2) names each pair
 * that overlaps, and a candidate bond carries an overlap only within the bond tolerance (SPEC 7.1,
 * 7.2), so a pair with such a bond is a fit, meshed and bonded, and left out here. Pairs of a body
 * the topology no longer holds are left out. `worker/tests/test_failure_evidence.py` holds the
 * import to the two facts this reads.
 */
export function crossingBodies(topology: Pick<Topology, "bodies" | "bonds" | "check">): [number, number][] {
  const fits = new Set((topology.bonds ?? []).filter((b) => (b.overlap ?? 0) > 0).map((b) => [...b.bodies].sort((x, y) => x - y).join(" ")));
  const known = new Set(topology.bodies.map((b) => b.tag));
  const pairs = new Map<string, [number, number]>();
  for (const row of topology.check?.checks ?? []) {
    if (row.check !== "interferences") continue;
    for (const item of row.items) {
      const pair = [...new Set(item.bodies)].sort((x, y) => x - y);
      const [a, b] = pair;
      if (pair.length !== 2 || a === undefined || b === undefined || !known.has(a) || !known.has(b)) continue;
      const key = `${a} ${b}`;
      if (!fits.has(key)) pairs.set(key, [a, b]);
    }
  }
  return [...pairs.values()].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
}

/**
 * The warning about a mesh of bodies that cross each other (SPEC 4.5's fourth row; M20.9d,
 * ADR-304): each body is meshed whole, as the file has it, so the space two of them share is
 * filled twice and counted twice in the mass. Nothing joins two bodies across that space: a bond
 * is found only between faces that lie on each other (SPEC 7.1), and the deck ties bonds alone,
 * so a pair joined by no bond at all passes no load and no heat between its bodies, and one with
 * a bond is joined only where its faces touch. Nothing is refused (the maintainer's choice,
 * ADR-304); the message names them and says which, Show selects them and Suppress body opens
 * with them picked. Null when no pair crosses. `length` writes the bond tolerance in the
 * project's unit.
 */
export function crossingWarning(
  topology: Pick<Topology, "bodies" | "bonds" | "check" | "bondTolerance">,
  bodyLabel: (tag: number) => string,
  length: (metres: number) => string,
): { text: string; evidence: FailureEvidence } | null {
  const pairs = crossingBodies(topology);
  const [first] = pairs;
  if (first === undefined) return null;
  const deeper = topology.bondTolerance === undefined ? "" : ` deeper than the bond tolerance of ${length(topology.bondTolerance)}`;
  const named = (p: [number, number]) => `${bodyLabel(p[0])} and ${bodyLabel(p[1])}`;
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
  const text =
    pairs.length === 1
      ? `${named(first)} cross each other${deeper}. ${meshed} Remove the overlap in your CAD system, or suppress one of the two.`
      : `${pairs.length} pairs of bodies cross each other${deeper}: ${pairs.slice(0, 3).map(named).join("; ")}${pairs.length > 3 ? `; and ${pairs.length - 3} more` : ""}. ${meshed} Remove the overlaps in your CAD system, or suppress one body of each pair.`;
  const bodies = [...new Set(pairs.flat())].sort((a, b) => a - b);
  return { text, evidence: { situation: "crossing", bodies, faces: [], edges: [], actions: ["suppress", "fix_interferences"] } };
}

/** The name of the saved selection made of what stopped a mesh (SPEC 4.5), numbered after the first. */
export const STOPPED_NAME = "Mesh stopped here";

/**
 * What a failure's saved selection holds (SPEC 4.5's "auto-created saved selection"): the faces
 * in the way where it names faces, else its bodies, else its edges. A saved selection holds one
 * kind of entity, and the faces named are the body's own. Null when it names nothing.
 */
export function stoppedEntities(evidence: Pick<FailureEvidence, "bodies" | "faces" | "edges">): { entity: SelectionEntity; tags: number[] } | null {
  if (evidence.faces.length > 0) return { entity: "faces", tags: [...evidence.faces] };
  if (evidence.bodies.length > 0) return { entity: "bodies", tags: [...evidence.bodies] };
  if (evidence.edges.length > 0) return { entity: "edges", tags: [...evidence.edges] };
  return null;
}

/**
 * The setup with a saved selection of what stopped a mesh, and its id: the one made before for the
 * same entities if the setup has it (the same failure met again makes no second one), else a new
 * one named "Mesh stopped here" (numbered). Null when the evidence names nothing.
 */
export function withStoppedSelection(
  spec: SimulationSpec,
  evidence: Pick<FailureEvidence, "bodies" | "faces" | "edges">,
): { spec: SimulationSpec; id: string; added: boolean } | null {
  const entities = stoppedEntities(evidence);
  if (entities === null) return null;
  const tags = [...new Set(entities.tags)].sort((a, b) => a - b);
  const all = savedSelections(spec);
  const same = all.find(
    (s) => s.name.startsWith(STOPPED_NAME) && s.entity === entities.entity && s.tags.length === tags.length && s.tags.every((t, k) => t === tags[k]),
  );
  if (same !== undefined) return { spec, id: same.id, added: false };
  const names = new Set(all.map((s) => s.name));
  let name = STOPPED_NAME;
  for (let n = 2; names.has(name); n++) name = `${STOPPED_NAME} ${n}`;
  const selection: SavedSelection = { id: nextSelectionId(spec), name, entity: entities.entity, tags, origin: "manual" };
  return { spec: { ...spec, selections: [...all, selection] }, id: selection.id, added: true };
}
