// SPDX-License-Identifier: AGPL-3.0-or-later
// Preparations as the workbench shows them (M20.10b, SPEC 3.8 rules 6 and 8, 3.4 rules 3 and 6,
// 13.1, 13.3, 13.6; ADR-210 reading 2, ADR-233), pure:
//
// - a preparation's name: its own, or its number with its last step beside it ("Preparation 2 ·
//   Split by plane"; the first is "Preparation 1 · As imported");
// - the history: each preparation with its steps, its counts, whether it is current, and the
//   simulations set up on it;
// - a mapping report's three groups (Matched, Ambiguous, Unmatched), what each item is in words, and
//   the choices accepting needs: one for every ambiguous item;
// - the "outdated" mark of a simulation's Geometry node while a report to a newer preparation is
//   open, and of a mesh made on another preparation than its simulation's.

import type {
  MappingChoice,
  MappingItem,
  MappingReportView,
  PreparationView,
  PrepStep,
  SimulationSpec,
  SimulationView,
  Topology,
} from "@clearfea/spec";
import { selectionUsers } from "@clearfea/spec";

/** What each kind of step is called: the ribbon's names where it has the command (SPEC 13.3). */
export const STEP_NAMES: Readonly<Record<PrepStep["kind"], string>> = {
  heal: "Heal",
  split: "Split by plane",
  imprint: "Imprint",
  share_topology: "Share topology",
  defeature: "Defeature",
  merge_faces: "Merge faces",
  collapse_edges: "Collapse edges",
  suppress_body: "Suppress body",
  face_split: "Split faces",
  scale: "Scale",
  leave_loose_faces: "Leave loose faces out",
  fix_interferences: "Fix interferences",
};

/** What the first preparation is called beside its number: the model as the import made it. */
export const AS_IMPORTED = "As imported";

/** The id the server gives the heal step it puts first, carrying the import's healing options (ADR-224 item 6). */
const IMPORT_HEALING = "import-healing";

type Named = Pick<PreparationView, "number" | "recipe"> & { name?: string | null };

/** The steps of a preparation's recipe, by name, in order; none for the first (its import's own). */
export function stepNames(preparation: Pick<PreparationView, "recipe">): string[] {
  return (preparation.recipe?.steps ?? []).map((step) => STEP_NAMES[step.kind]);
}

/** What stands beside a preparation's number: its last step, or "As imported" for the first. */
export function lastStep(preparation: Pick<PreparationView, "recipe">): string {
  const steps = preparation.recipe?.steps ?? [];
  const last = steps[steps.length - 1];
  return last === undefined ? AS_IMPORTED : STEP_NAMES[last.kind];
}

/** Its number with its last step beside it (ADR-210 reading 2). */
export function numberedName(preparation: Named): string {
  return `Preparation ${preparation.number} · ${lastStep(preparation)}`;
}

/** What a preparation is called: the name its user gave it (F2), else its number and last step. */
export function preparationName(preparation: Named): string {
  const own = preparation.name?.trim() ?? "";
  return own === "" ? numberedName(preparation) : own;
}

/**
 * What a preparation's steps do, one line each, as the history lists them. The heal step the
 * server carried from the import says so; the first preparation is the model as imported.
 */
export function stepLines(preparation: Pick<PreparationView, "recipe">): string[] {
  const steps = preparation.recipe?.steps ?? [];
  if (steps.length === 0) return [`${AS_IMPORTED}: the model as the import read it`];
  return steps.map((step, index) => {
    const name = STEP_NAMES[step.kind];
    if (step.kind === "heal" && step.id === IMPORT_HEALING) return `${index + 1}. ${name}, with the import's healing options`;
    return `${index + 1}. ${name}`;
  });
}

/** One row of the history (SPEC 3.8 rule 8): a preparation and what is set up on it. */
export interface HistoryRow {
  id: string;
  number: number;
  name: string;
  /** Its number and last step, shown under a name its user gave it. */
  numbered: string;
  /** Whether the user named it (F2). */
  renamed: boolean;
  steps: string[];
  current: boolean;
  bodies: number | null;
  faces: number | null;
  createdAt: string;
  /** The simulations set up on it, by name. */
  simulations: string[];
}

/**
 * The geometry's preparations first to last, each with the simulations on it. A simulation from
 * before preparations names none: it is on the first, as the server reads it (ADR-228 item 8).
 */
export function historyRows(
  preparations: readonly PreparationView[],
  simulations: readonly Pick<SimulationView, "name" | "preparationId" | "geometryId">[],
): HistoryRow[] {
  const first = preparations.find((p) => p.number === 1)?.id ?? null;
  return [...preparations]
    .sort((a, b) => a.number - b.number)
    .map((p) => ({
      id: p.id,
      number: p.number,
      name: preparationName(p),
      numbered: numberedName(p),
      renamed: (p.name?.trim() ?? "") !== "",
      steps: stepLines(p),
      current: p.current,
      bodies: p.bodyCount,
      faces: p.faceCount,
      createdAt: p.createdAt,
      simulations: simulations
        .filter((s) => s.geometryId === p.geometryId && (s.preparationId ?? first) === p.id)
        .map((s) => s.name),
    }));
}

/**
 * Whether the tree lists a geometry's preparations under it (SPEC 13.1): once it has more than
 * the first. A user who never prepares anything sees no difference (SPEC 3.8 rule 1).
 */
export function showsPreparations(preparations: readonly PreparationView[]): boolean {
  return preparations.length > 1;
}

/** The tree item of a preparation; a colon never appears in a spec id, so it clashes with none. */
export function preparationItem(id: string): string {
  return `preparation:${id}`;
}

/** The preparation id of a tree item from preparationItem, or null. */
export function preparationOf(item: string): string | null {
  return item.startsWith("preparation:") ? item.slice("preparation:".length) : null;
}

// --- The mapping report (SPEC 3.4 rule 3, 3.8 rule 6) -------------------------------------------

/** The report's three groups, in the order the dialog shows them: what needs a click first. */
export type MappingGroup = "ambiguous" | "unmatched" | "matched";

export const GROUP_NAMES: Readonly<Record<MappingGroup, string>> = {
  ambiguous: "Ambiguous",
  unmatched: "Unmatched",
  matched: "Matched",
};

/** What each group means for the simulation, under its heading. */
export const GROUP_HINTS: Readonly<Record<MappingGroup, string>> = {
  ambiguous: "Each needs a click: choose where it goes in the new preparation, or leave it out.",
  unmatched: "Not found in the new preparation: left out, so what used them shows as missing input until you pick again.",
  matched: "Found in the new preparation, and moved there as they are.",
};

/** The items of a report by group, each in the report's order. */
export function reportGroups(items: readonly MappingItem[]): Record<MappingGroup, MappingItem[]> {
  return {
    ambiguous: items.filter((i) => i.status === "ambiguous"),
    unmatched: items.filter((i) => i.status === "unmatched"),
    matched: items.filter((i) => i.status === "matched"),
  };
}

const KIND_NAMES: Readonly<Record<MappingItem["kind"], string>> = {
  body: "Body",
  bond: "Bond",
  support: "Support",
  load: "Load",
  localSize: "Local size",
  divisions: "Edge divisions",
  gap: "Gap refinement",
  selection: "Saved selection",
};

const ENTITY_PLURALS: Readonly<Record<MappingItem["entity"], string>> = { body: "bodies", face: "faces", edge: "edges", vertex: "vertices" };

/** An entity and its tags in words: "face 6", "faces 6, 7". */
export function entitiesText(entity: MappingItem["entity"], tags: readonly number[]): string {
  return tags.length === 1 ? `${entity} ${tags[0]}` : `${ENTITY_PLURALS[entity]} ${tags.join(", ")}`;
}

/** What the item is: its kind and its name, then the entity it named ("Load Pressure 1", "face 6"). */
export function itemTitle(item: MappingItem): { what: string; was: string } {
  const what = item.kind === "body" ? item.name : `${KIND_NAMES[item.kind]} ${item.name}`;
  const was = item.tag === null ? "a point in space" : `${item.entity} ${item.tag}`;
  return { what, was };
}

const BY_WORDS: Readonly<Record<NonNullable<MappingItem["by"]>, string>> = {
  name: "by its name",
  tag: "unchanged",
  fingerprint: "by its position and size",
  pieces: "cut into pieces",
  merged: "joined with others",
  position: "kept where it is",
};

/** Where a matched item is now, and how it was found: "face 12, unchanged". */
export function matchedText(item: MappingItem): string {
  const how = item.by === null ? "" : `, ${BY_WORDS[item.by]}`;
  if (item.tag === null) return `kept where it is`;
  return `now ${entitiesText(item.entity, item.tags)}${how}`;
}

/**
 * The items a saved selection scopes, by name (M20.10d): they follow the selection and have no item
 * of their own in the report, so the dialog says which loads and supports go with it.
 */
export function selectionScopes(spec: SimulationSpec, item: MappingItem): string[] {
  if (item.kind !== "selection") return [];
  return selectionUsers(spec, item.itemId).map((scoped) => scoped.name);
}

/** A choice for an ambiguous item: one of its candidates, or null to leave it out. */
export type Choices = ReadonlyMap<string, number | null>;

/** The ambiguous items still without a choice: accepting waits for every one (SPEC 3.4 rule 3). */
export function unanswered(items: readonly MappingItem[], choices: Choices): MappingItem[] {
  return items.filter((i) => i.status === "ambiguous" && !choices.has(i.key));
}

/** The choices to send with Accept: one for every ambiguous item, none for any other. */
export function acceptChoices(items: readonly MappingItem[], choices: Choices): MappingChoice[] {
  return items
    .filter((i) => i.status === "ambiguous" && choices.has(i.key))
    .map((i) => ({ key: i.key, tag: choices.get(i.key) ?? null }));
}

/** The faces and edges to show in the viewer for an item on the new preparation: where it is, or where it may go. */
export function itemTarget(item: MappingItem, topology: Pick<Topology, "bodies"> | null, choice?: number | null): { faces: number[]; edges: number[] } {
  const tags = item.status === "matched" ? item.tags : choice !== undefined && choice !== null ? [choice] : item.candidates;
  if (item.entity === "edge") return { faces: [], edges: [...tags] };
  if (item.entity === "face") return { faces: [...tags], edges: [] };
  if (item.entity === "body") {
    const chosen = new Set(tags);
    return { faces: (topology?.bodies ?? []).filter((b) => chosen.has(b.tag)).flatMap((b) => b.faces), edges: [] };
  }
  return { faces: [], edges: [] };
}

// --- The "outdated" mark (SPEC 3.4 rule 6, 13.6) ----------------------------------------------

/** How the "outdated" mark is read out, after the row's name and mark. */
export const OUTDATED_LABEL = "outdated";

/** The simulation's open reports from the preparation it is on, newest first. */
export function openReports(reports: readonly MappingReportView[], simulation: Pick<SimulationView, "preparationId"> | null): MappingReportView[] {
  if (simulation === null) return [];
  return reports.filter((r) => r.status === "open" && r.fromPreparationId === simulation.preparationId);
}

/**
 * Why the simulation's Geometry node carries the "outdated" mark, or null: a newer preparation of
 * its geometry has a report open for it, until the user accepts or keeps it (SPEC 3.4 rule 6).
 */
export function outdatedNote(open: readonly MappingReportView[], preparations: readonly PreparationView[]): string | null {
  const report = open[0];
  if (report === undefined) return null;
  const to = preparations.find((p) => p.id === report.toPreparationId);
  const newer = to === undefined ? "A newer preparation" : preparationName(to);
  return `Outdated: ${newer} is newer than the preparation this simulation is set up on. Open its mapping report to move the simulation there, or keep it where it is.`;
}

/**
 * Whether a mesh was made on another preparation than the simulation's, so a run refuses it
 * (M20.4b): either side naming none is the first preparation (ADR-228 item 8). Null where that
 * cannot be told (a server from before M20.10b names no mesh's preparation).
 */
export function onAnotherPreparation(
  meshPreparation: string | null | undefined,
  simulationPreparation: string | null,
  firstPreparation: string | null,
): boolean {
  if (meshPreparation === undefined) return false;
  const mesh = meshPreparation ?? firstPreparation;
  const simulation = simulationPreparation ?? firstPreparation;
  return mesh !== null && simulation !== null && mesh !== simulation;
}

/** What a mesh of another preparation says on its row. */
export const MESH_OF_ANOTHER_PREPARATION =
  "Outdated: this mesh was made on another preparation than the one the simulation is set up on now. Generate the mesh again.";
