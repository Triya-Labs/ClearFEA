// SPDX-License-Identifier: AGPL-3.0-or-later
// Command search (SPEC 13.5, 13.1, 13.10; M19.10, ADR-209): Ctrl+K, or the search in the title
// bar, finds any entry of the command registry by its name and by the words of its tooltip, in
// every workspace. Choosing one moves to its workspace and brings its tab forward, then starts
// it as its ribbon button does; a list is given the keys instead, since it has nothing to start.
// What cannot be started now (a greyed command, one the analysis does not take, one waiting for
// the setup or for a run's results) still moves there, and says why.
//
// Simple mode searches what the ribbon shows in Simple mode (13.2 rules 5 and 6): the L1 commands
// the workbench does. A planned command is listed with its tag and its block, and choosing it
// opens the roadmap's list of planned commands in a new tab (M24.11, ADR-380), since the ribbon
// does not draw it (M25.3) and moving there would show nothing.
//
// Everything here is pure: the dialog is layout/CommandSearch.tsx, and App.tsx moves and starts.

import { ROADMAP_PLANNED_URL } from "../landing/content";
import { stateOf } from "./held";
import { entryShown, type InterfaceMode } from "./modes";
import { commandsNow } from "./registry";
import type { RegistryEntry, ResultContext, WorkbenchContext, Workspace } from "./types";

/** The words of a text, lower case, without accents or punctuation ("Re-import" is "re import"). */
export function wordsOf(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
}

/** How well one word of the query fits an entry's name and tooltip; 0 when it fits neither. */
function wordScore(query: string, name: readonly string[], tooltip: readonly string[]): number {
  if (name.includes(query)) return 4;
  if (name.some((word) => word.startsWith(query))) return 3;
  // Inside a word of the name, or across its words as typed together ("reimport", "minmax").
  if (query.length > 1 && name.join("").includes(query)) return 2;
  if (tooltip.some((word) => word.startsWith(query))) return 1;
  return 0;
}

export type SearchHit = { entry: RegistryEntry; score: number };

/**
 * The entries a query finds, best first, among those the mode shows. Every word of the query must
 * begin a word of the entry's name or tooltip (or lie inside its name, its words typed
 * together); a word of the
 * name counts for more than one of the tooltip, and a name that begins with the whole query comes
 * first. Entries that fit as well keep the registry's order, which is SPEC 13.3's. An empty query
 * finds every entry the mode shows, in that order.
 */
export function searchCommands(query: string, mode: InterfaceMode, entries: readonly RegistryEntry[] = commandsNow()): SearchHit[] {
  const asked = wordsOf(query);
  const hits: SearchHit[] = [];
  for (const entry of entries) {
    if (!entryShown(mode, entry)) continue;
    if (asked.length === 0) {
      hits.push({ entry, score: 0 });
      continue;
    }
    const name = wordsOf(entry.name);
    const tooltip = wordsOf(entry.tooltip ?? "");
    let score = 0;
    for (const word of asked) {
      const fit = wordScore(word, name, tooltip);
      if (fit === 0) {
        score = 0;
        break;
      }
      score += fit;
    }
    if (score === 0) continue;
    if (name.join(" ").startsWith(asked.join(" "))) score += 5;
    hits.push({ entry, score });
  }
  // A stable sort: equal scores keep the registry's order.
  return hits.sort((a, b) => b.score - a.score);
}

/** The names of the workspaces, as the switcher shows them. */
const WORKSPACE_NAMES: Record<Workspace, string> = { prepare: "Prepare", model: "Model", solve: "Solve", results: "Results" };

/** Where an entry is, as the search lists it: "Model › Supports › Structural", or "Tools › View". */
export function placeName(entry: RegistryEntry): string {
  return entry.workspace === "every"
    ? `${entry.tab} › ${entry.group}`
    : `${WORKSPACE_NAMES[entry.workspace]} › ${entry.tab} › ${entry.group}`;
}

/** What a greyed entry is drawn with on the ribbon and listed with here: "planned", or "not available yet". */
export function greyedTag(entry: RegistryEntry): string | null {
  if (entry.kind !== "greyed") return null;
  return entry.planned === null ? "not available yet" : "planned";
}

/** What choosing an entry does: where it moves, and what it starts or why it starts nothing. */
export type Choice = {
  /** The workspace it moves to: the entry's own, or the one shown for a command of the Tools tab. */
  workspace: Workspace;
  /** The ribbon tab brought forward there. */
  tab: string;
  /** Starts it, as its ribbon button does; null for a list or for what cannot start now. */
  start: (() => void) | null;
  /** Why it cannot start now, in a sentence; null when it starts, or when it is a list. */
  reason: string | null;
  /**
   * A page opened in a new tab in place of moving: the roadmap's planned commands, for a planned
   * command (M24.11). Null for every other entry.
   */
  opens: string | null;
};

/**
 * What choosing an entry does now: it moves to the entry's workspace (a command of the Tools tab,
 * which every workspace has, stays in the one shown) and its tab, and starts there when its ribbon
 * button could be pressed, with the same context the ribbon gives it. `results` is the context of
 * the run shown, null while no run with results is shown, as the ribbon has it. A planned command
 * moves nowhere: it opens the roadmap (`opens`).
 */
export function choiceOf(
  entry: RegistryEntry,
  shown: Workspace,
  workbench: WorkbenchContext,
  results: ResultContext | null,
): Choice {
  const place = { workspace: entry.workspace === "every" ? shown : entry.workspace, tab: entry.tab, opens: null };
  const refused = (reason: string): Choice => ({ ...place, start: null, reason });
  if (entry.kind === "greyed") {
    if (entry.planned !== null) return { ...place, start: null, reason: null, opens: ROADMAP_PLANNED_URL };
    return refused(`${entry.name} is not available yet.`);
  }
  if (entry.needs === "run") {
    if (results === null) return refused(`${entry.name} works on a run's results: solve the simulation, then open its run.`);
    const state = stateOf(entry, results);
    if (state.hidden ?? false) return refused(`${entry.name} is not offered for this run's results.`);
    if (entry.kind === "control") return { ...place, start: null, reason: null };
    if (state.disabled ?? false) return refused(state.tooltip ?? `${entry.name} cannot be used now.`);
    return { ...place, start: () => entry.run(results), reason: null };
  }
  const state = stateOf(entry, workbench);
  if (state.hidden ?? false) return refused(`${entry.name} is not offered for this analysis type.`);
  if (entry.kind === "control") return { ...place, start: null, reason: null };
  if (state.disabled ?? false) {
    if (state.tooltip !== undefined) return refused(state.tooltip);
    return refused(
      workbench.open ? `${entry.name} cannot be used now.` : `${entry.name} needs the setup: upload a STEP file and start the setup first.`,
    );
  }
  return { ...place, start: () => entry.run(workbench), reason: null };
}
