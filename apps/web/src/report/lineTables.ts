// SPDX-License-Identifier: AGPL-3.0-or-later
// A classification line read on a run (viewer/classificationLines.ts) as the report's request
// carries it (ReportLine, SPEC 11.4, 12.2 section 17; M21.1, ADR-286; load cases M22.19, ADR-399).
// Pure, and apart from ./lines.ts, so that the examples loader makes the same lines of a stored run
// in Node, with no page open (scripts/report-lines.ts; M22.27, ADR-409).

import type { ClassificationLine, CoordinateSystem, ReportLine, ReportLineRow, ReportLineSet, ReportVector, ResultSet } from "@clearfea/spec";
import { classificationOf, type LineOutcome, type lineReader, NO_STRESS, pointOf } from "../viewer/classificationLines";
import { equivalentOf, LINE_ROWS } from "../viewer/linearisation";
import { parseResultFields } from "../viewer/resultFields";

const NAME_LENGTH = 200;
const TEXT_LENGTH = 1000;
const MAX_WARNINGS = 20;

export const clip = (text: string, length: number) => (text.length <= length ? text : `${text.slice(0, length - 1)}…`);

/** A finite number for the report; -0 printed as 0. */
const plain = (value: number) => (Number.isFinite(value) ? value + 0 : 0);

const vector = (v: readonly number[]): ReportVector => [plain(v[0] ?? 0), plain(v[1] ?? 0), plain(v[2] ?? 0)];

/** The ratios as the report prints them; at most two (lineRatios), a tuple in the generated types. */
const ratiosOf = (outcome: LineOutcome) =>
  outcome.ratios.map((r) => ({
    category: r.category,
    limit: r.limit,
    value: plain(r.value),
    limitValue: r.limitValue,
    ratio: plain(r.ratio),
  })) as NonNullable<ReportLine["ratios"]>;

/** A line read on one load case or combination of a run (M22.19, ADR-399). */
export type SetOutcome = { set: number; kind: "loadCase" | "combination"; name: string; outcome: LineOutcome | string };

/** A load case or combination in words: load case "Wind". */
export const setName = (s: Pick<SetOutcome, "kind" | "name">) => `${s.kind === "loadCase" ? "load case" : "combination"} "${s.name}"`;

/** The larger of the membrane plus bending stresses at a line's ends, in the stress its method's limits read. */
function membraneBendingOf(outcome: LineOutcome): number {
  const { rows, method } = outcome.linearisation;
  const equivalent = equivalentOf(method);
  return Math.max(rows.membraneBendingStart[equivalent], rows.membraneBendingEnd[equivalent]);
}

/** The load case or combination a line's full table is of: the one with its largest membrane plus
 * bending stress, the first of equals; undefined where the line was read on none. */
export function governingSet(sets: readonly SetOutcome[]): (SetOutcome & { outcome: LineOutcome }) | undefined {
  let best: (SetOutcome & { outcome: LineOutcome }) | undefined;
  for (const s of sets) {
    const { outcome } = s;
    if (typeof outcome === "string") continue;
    if (best === undefined || membraneBendingOf(outcome) > membraneBendingOf(best.outcome)) best = { ...s, outcome };
  }
  return best;
}

/** One row of the table of a line's load cases and combinations. */
function reportSetOf({ set, outcome }: SetOutcome): ReportLineSet {
  if (typeof outcome === "string") return { set, problem: clip(outcome, TEXT_LENGTH) };
  const { rows, method } = outcome.linearisation;
  const equivalent = equivalentOf(method);
  return {
    set,
    membrane: plain(rows.membrane[equivalent]),
    membraneBendingStart: plain(rows.membraneBendingStart[equivalent]),
    membraneBendingEnd: plain(rows.membraneBendingEnd[equivalent]),
    ratios: ratiosOf(outcome),
    problem: null,
  };
}

/**
 * A line of a run of load cases as the report prints it (M22.19, ADR-399): read on every load case
 * and combination, its full table of the one with the largest membrane plus bending stress, and
 * after that one's warnings any of a kind only another raised, under that one's name.
 */
export function reportLineOfSets(line: ClassificationLine, systems: readonly CoordinateSystem[], sets: readonly SetOutcome[]): ReportLine {
  const governing = governingSet(sets);
  if (governing === undefined) {
    const first = sets[0]?.outcome;
    return reportLineOf(line, systems, typeof first === "string" ? first : NO_STRESS);
  }
  const printed = reportLineOf(line, systems, governing.outcome);
  const warnings = [...(printed.warnings ?? [])] as string[];
  const raised = new Set(governing.outcome.warnings.map((w) => w.code));
  for (const s of sets) {
    if (typeof s.outcome === "string" || s.set === governing.set) continue;
    for (const w of s.outcome.warnings) {
      if (raised.has(w.code)) continue;
      raised.add(w.code);
      warnings.push(clip(`On ${setName(s)}: ${w.text}`, TEXT_LENGTH));
    }
  }
  return {
    ...printed,
    warnings: warnings.slice(0, MAX_WARNINGS) as ReportLine["warnings"],
    set: governing.set,
    sets: sets.map(reportSetOf),
  };
}

/**
 * A classification line as the report prints it: the setup's definition (ends in metres,
 * strengths in pascals) and, when the line could be read on the run, its frame, thickness, table,
 * ratios and warnings; otherwise why not.
 */
export function reportLineOf(
  line: ClassificationLine,
  systems: readonly CoordinateSystem[],
  outcome: LineOutcome | string,
): ReportLine {
  const strengths = classificationOf(line);
  const system = line.coordinateSystem === null ? null : (systems.find((c) => c.id === line.coordinateSystem)?.name ?? line.coordinateSystem);
  const definition: ReportLine = {
    id: line.id,
    name: clip(line.name, NAME_LENGTH),
    method: line.method,
    samples: line.samples,
    start: endOf(line.start),
    end: endOf(line.end),
    system: system === null ? null : clip(system, NAME_LENGTH),
    membrane: line.membrane,
    bending: line.bending,
    peak: line.peak,
    allowable: strengths.allowable,
    yieldStrength: strengths.yieldStrength,
    problem: null,
  };
  if (typeof outcome === "string") return { ...definition, problem: clip(outcome, TEXT_LENGTH) };
  const lin = outcome.linearisation;
  // The schema's lengths are tuples in the generated types: ten rows (LINE_ROWS) of eight values,
  // at most two ratios (lineRatios) and twenty warnings; the API validates the request again.
  const rows = LINE_ROWS.map((row): ReportLineRow => {
    const { tensor, vonMises, tresca } = lin.rows[row];
    return { row, values: [...tensor, vonMises, tresca].map(plain) as ReportLineRow["values"] };
  }) as NonNullable<ReportLine["rows"]>;
  return {
    ...definition,
    start: vector(lin.start),
    end: vector(lin.end),
    axes: [vector(lin.frame.axes[0]), vector(lin.frame.axes[1]), vector(lin.frame.axes[2])],
    thickness: lin.thickness,
    rows,
    ratios: ratiosOf(outcome),
    warnings: outcome.warnings.slice(0, MAX_WARNINGS).map((w) => clip(w.text, TEXT_LENGTH)) as ReportLine["warnings"],
  };
}

/** An end of the setup in metres, or null while not entered. */
function endOf(point: ClassificationLine["start"]): ReportVector | null {
  const at = pointOf(point);
  return at === null ? null : vector(at);
}

/** A line made ready to be read on a stress field of the run, or why it cannot be read on any. */
export type Reader = ReturnType<typeof lineReader>;

/** The nodal stress tensor of a field file of the run (six components to a node); why there is none, in words. */
export function stressIn(file: ArrayBuffer): ArrayLike<number> | { problem: string } {
  try {
    const values = parseResultFields(file).fields.get("stress");
    return values === undefined || values.components !== 6 ? { problem: NO_STRESS } : values.values;
  } catch (error) {
    return { problem: `The run's stresses could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * A line as the report prints it, with its reading on the run (on a run of load cases, on the one
 * `governing` names) for its graph; null where it could not be read.
 */
export type LineOnRun = { line: ReportLine; outcome: LineOutcome | null; governing: SetOutcome | undefined };

/**
 * Reads every line on the run, or on each load case and combination of `sets`, one stress field
 * after another (`stressOf`, of a set's number, or of the run where it has none); a field is asked
 * for only where a line can be read on it. The answer of `stressOf` that says the user is signed
 * out is passed on.
 */
export async function linesOnRun<Out extends { signedOut: string } = never>(args: {
  lines: readonly ClassificationLine[];
  systems: readonly CoordinateSystem[];
  readers: readonly Reader[];
  sets: readonly Pick<ResultSet, "set" | "kind" | "name">[];
  stressOf: (set?: number) => Promise<ArrayLike<number> | { problem: string } | Out>;
}): Promise<LineOnRun[] | Out> {
  const { lines, systems, readers, sets, stressOf } = args;
  const readAll = async (set?: number): Promise<(LineOutcome | string)[] | Out> => {
    if (readers.every((reader) => typeof reader === "string")) return readers as string[];
    const stress = await stressOf(set);
    if ("signedOut" in stress) return stress;
    return readers.map((reader) => (typeof reader === "string" ? reader : "problem" in stress ? stress.problem : reader(stress)));
  };
  if (sets.length === 0) {
    const outcomes = await readAll();
    if ("signedOut" in outcomes) return outcomes;
    return lines.map((line, k) => {
      const outcome = outcomes[k] ?? NO_STRESS;
      return { line: reportLineOf(line, systems, outcome), outcome: typeof outcome === "string" ? null : outcome, governing: undefined };
    });
  }
  const bySet: SetOutcome[][] = lines.map(() => []);
  for (const { set, kind, name } of sets) {
    const outcomes = await readAll(set);
    if ("signedOut" in outcomes) return outcomes;
    for (const [k, outcome] of outcomes.entries()) bySet[k]?.push({ set, kind, name, outcome });
  }
  return lines.map((line, k) => {
    const read = bySet[k] ?? [];
    const governing = governingSet(read);
    return { line: reportLineOfSets(line, systems, read), outcome: governing?.outcome ?? null, governing };
  });
}
