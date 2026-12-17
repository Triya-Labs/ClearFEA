// SPDX-License-Identifier: AGPL-3.0-or-later
// Load cases and combinations (SPEC 9.1; M21.4, ADR-317). A linear static setup may group its
// loads into load cases, each solved as a static step of its own on the same supports, and
// combine the cases' results with factors (a combination is worked out by superposition after the
// solve, in the worker's results/cases.py). This module says what the setup's load cases must be
// to be solved, in the deck generator's words (deck/cases.py, which refuses the same setups), and
// which result sets a run of them has, in the order the worker numbers them.

import type { SimulationSpec, SolveResult } from "./generated/simulation";
import type { SpecProblem } from "./simulation";

/** The most load cases and combinations a run solves and works out (deck/cases.py). */
export const MAX_LOAD_CASES = 10;
export const MAX_COMBINATIONS = 10;

/**
 * True when the setup's run solves load cases: only a linear static analysis reads them, and
 * absent or empty is one case of every load, the run of before M21.4.
 */
export function hasLoadCases(spec: Pick<SimulationSpec, "analysis" | "loadCases">): boolean {
  return spec.analysis === "linear_static" && (spec.loadCases?.length ?? 0) > 0;
}

/** One result set of a run: SolveResult.resultSets' set, kind, id and name. */
export interface ResultSetName {
  set: number;
  kind: "loadCase" | "combination";
  id: string;
  name: string;
}

/**
 * The result sets a run of the setup has, numbered from 1: its load cases in order, then its
 * combinations; none for a setup without load cases (its run has one set of results, as before).
 */
export function resultSetNames(spec: Pick<SimulationSpec, "analysis" | "loadCases" | "combinations">): ResultSetName[] {
  if (!hasLoadCases(spec)) return [];
  const cases = spec.loadCases ?? [];
  return [
    ...cases.map((c, k) => ({ set: k + 1, kind: "loadCase" as const, id: c.id, name: c.name })),
    ...(spec.combinations ?? []).map((c, k) => ({ set: cases.length + k + 1, kind: "combination" as const, id: c.id, name: c.name })),
  ];
}

/**
 * What stops the setup's load cases from being solved, each with the item it is about, in the
 * deck generator's words (deck/cases.py, solved_cases and combinations). ``spec`` is the setup as
 * solved (solvedSetup: its load cases no longer name a suppressed load); ``moves`` whether a
 * prescribed displacement of it moves its faces, which a load case of no load then solves alone.
 * Nothing for a setup whose analysis does not read load cases.
 */
export function loadCaseProblems(spec: SimulationSpec, moves: boolean): SpecProblem[] {
  const out: SpecProblem[] = [];
  const add = (item: string, message: string) => out.push({ item, message });
  if (spec.analysis !== "linear_static") return out;
  const cases = spec.loadCases ?? [];
  const combinations = spec.combinations ?? [];
  if (cases.length === 0) {
    const [first] = combinations;
    if (first !== undefined) {
      add(first.id, `Combination "${first.name}" has no load cases to combine. Add load cases, or delete the combination.`);
    }
    return out;
  }
  if (cases.length > MAX_LOAD_CASES) {
    add("loadCases", `The setup has ${cases.length} load cases; a run solves at most ${MAX_LOAD_CASES}. Delete some, or split them between simulations.`);
  }
  const known = new Set(spec.loads.map((l) => l.id));
  const named = new Set<string>();
  for (const c of cases) {
    const unknown = c.loads.find((id) => !known.has(id));
    if (unknown !== undefined) {
      add(c.id, `Load case "${c.name}" names a load the setup does not have (${unknown}). Open the load cases and save them again.`);
    }
    const mine = c.loads.filter((id) => known.has(id));
    if (mine.length === 0 && !moves) {
      add(c.id, `Load case "${c.name}" has no load, so every result of it would be zero. Add loads to it, or delete it.`);
    }
    for (const id of mine) named.add(id);
  }
  for (const load of spec.loads) {
    if (!named.has(load.id)) {
      add(load.id, `Load "${load.name}" is in no load case, so it would have no effect. Add it to a load case, or suppress it.`);
    }
  }
  if (combinations.length > MAX_COMBINATIONS) {
    add("loadCases", `The setup has ${combinations.length} combinations; a run works out at most ${MAX_COMBINATIONS}. Delete some.`);
  }
  const byId = new Map(cases.map((c) => [c.id, c]));
  for (const combination of combinations) {
    if (combination.terms.length === 0) {
      add(combination.id, `Combination "${combination.name}" has no load case. Give it a load case and a factor, or delete it.`);
      continue;
    }
    const seen = new Set<string>();
    for (const term of combination.terms) {
      const c = byId.get(term.loadCase);
      if (c === undefined) {
        add(
          combination.id,
          `Combination "${combination.name}" names a load case the setup does not have (${term.loadCase}). Open the load cases and save them again.`,
        );
        continue;
      }
      if (seen.has(c.id)) add(combination.id, `Combination "${combination.name}" names load case "${c.name}" twice. Give it one factor.`);
      seen.add(c.id);
      if (!Number.isFinite(term.factor)) add(combination.id, `Combination "${combination.name}" has a factor that is not a number.`);
    }
  }
  return out;
}

/**
 * The sum of a combination's factors: how many times a prescribed displacement, which acts in
 * every load case, moves its faces in the combination.
 */
export function factorSum(combination: { terms: readonly { factor: number }[] }): number {
  return combination.terms.reduce((sum, term) => sum + term.factor, 0);
}

/**
 * The result set ``set`` of a run's result, numbered from 1 as resultSetNames numbers them: a run
 * of load cases keeps its first set at the top of its result (SolveResult.resultSets), and each
 * set's own summary inside its entry. The set's summary comes back with the run's list of sets
 * beside it, so whatever shows it can still offer the others. A run without sets, and a set it
 * does not have, give the result as it is (the first set).
 */
export function resultOfSet(result: SolveResult, set: number | undefined): SolveResult {
  const sets = result.resultSets ?? [];
  const entry = set === undefined ? undefined : sets[set - 1];
  if (entry === undefined || set === 1) return result;
  return { ...entry.result, resultSets: sets };
}

/** The set a choice can show of a run: ``set`` when the run has it, else 1; undefined for a run without sets. */
export function shownSet(result: SolveResult | null | undefined, set: number | undefined): number | undefined {
  const count = result?.resultSets?.length ?? 0;
  if (count === 0) return undefined;
  return set !== undefined && Number.isInteger(set) && set >= 1 && set <= count ? set : 1;
}

/** A combination's terms as words: "1.35 × Pressure + 1.5 × Weight", with the load cases' names. */
export function combinationWords(
  combination: { terms: readonly { loadCase: string; factor: number }[] },
  cases: readonly { id: string; name: string }[],
): string {
  return combination.terms
    .map((term, k) => {
      const name = cases.find((c) => c.id === term.loadCase)?.name ?? term.loadCase;
      const size = Number(Math.abs(term.factor).toPrecision(6));
      const sign = term.factor < 0 ? (k === 0 ? "−" : " − ") : k === 0 ? "" : " + ";
      return `${sign}${size} × ${name}`;
    })
    .join("");
}

/**
 * The id a saved view keeps for result set `set` of a run (view.schema.json's ViewResult.resultSet):
 * the load case's or combination's id in the setup; undefined for the first set and for a run without sets.
 */
export function resultSetId(result: SolveResult | null | undefined, set: number | undefined): string | undefined {
  if (set === undefined || set <= 1) return undefined;
  return result?.resultSets?.[set - 1]?.id;
}

/** The result set of a run a saved view's id names, from 1; undefined when the run has no set of that id (it shows its first). */
export function resultSetOf(result: SolveResult | null | undefined, id: string | undefined): number | undefined {
  if (id === undefined) return undefined;
  return result?.resultSets?.find((entry) => entry.id === id)?.set;
}
