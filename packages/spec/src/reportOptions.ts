// SPDX-License-Identifier: AGPL-3.0-or-later
// Report options (M7.1, ADR-074): the sections a report can print, with their names, the order
// they print in, the author's own text (M21.12, ADR-305), the two presets (Summary and Full
// record; M25.9, ADR-348 item 7, ADR-356), the plots drawn where no view is picked, and the
// options a simulation starts with.
// Pure: the API, the web app and, through the same schema, the report job share them.

import type { DefaultTitleBlock } from "./generated/profile";
import type { SimulationSpec, SolveResult } from "./generated/simulation";
import {
  type ReportAuthorText,
  type ReportOptions,
  type ReportRevision,
  type ReportSection,
  ReportSectionValues,
} from "./generated/report";
import { rigidBodyModes } from "./runWarnings";

/**
 * What each section is called in the report options and as its heading. Listed in SPEC 12.2's
 * order, the order a report prints them in until its author moves them (M21.12, ADR-305).
 */
export const reportSectionLabels: Record<ReportSection, string> = {
  keyResults: "Key results",
  project: "Project and revision",
  revisions: "Revisions and sign-off",
  scope: "Scope and objective",
  assumptions: "Assumptions",
  codes: "Codes and standards referenced",
  model: "Model in brief, with a picture of each support and load",
  geometry: "Geometry and units",
  materials: "Materials",
  mesh: "Mesh statistics",
  connections: "Connections",
  loadsSupports: "Loads and supports, with a picture of each",
  analysisSettings: "Analysis settings",
  solver: "Solver settings and versions",
  warnings: "Run warnings",
  reactions: "Reaction and balance check",
  extremes: "Minimum and maximum tables",
  results: "Result plots",
  linearisation: "Linearisation tables of the classification lines",
  conclusion: "Conclusion",
  appendix: "Appendix: solver input and run files",
};

/** The longest passage the author may write for one section (ReportLongText). */
export const REPORT_TEXT_LIMIT = 4000;
/** The most revision rows and codes a report lists (ReportAuthorText). */
export const REPORT_ROWS_LIMIT = 30;

/** No revisions, scope, assumptions, codes or conclusion: what options saved before M21.12 hold. */
export function emptyAuthorText(): ReportAuthorText {
  return { revisions: [], scope: "", assumptions: "", codes: [], conclusion: "" };
}

/** A blank row of the revision table. */
export function emptyRevision(): ReportRevision {
  return { revision: "", date: "", description: "", preparedBy: "", checkedBy: "", approvedBy: "" };
}

/** The options' author text, or none for options saved before M21.12. */
export function authorTextOf(options: ReportOptions): ReportAuthorText {
  return options.authorText ?? emptyAuthorText();
}

/**
 * The Summary (M25.9, ADR-348 item 7): the key results, the model in brief (its pictures,
 * materials, the mesh with what its quality limits found, supports and loads), reactions and
 * balance, the result plots, the largest and smallest values, the linearisation tables of a
 * simulation that has classification lines, and the Warnings accepted for the run with the
 * solver's own. What a new report prints.
 */
export const SUMMARY_SECTIONS: readonly ReportSection[] = ["keyResults", "model", "reactions", "results", "extremes", "linearisation", "warnings"];

/**
 * The Full record (M25.9, ADR-348 item 7): the key results, then every section of SPEC 12.2 in
 * its order, as ADR-305 built them. The model in brief is the Summary's alone: the Full record
 * prints the sections it draws from whole.
 */
export const FULL_RECORD_SECTIONS: readonly ReportSection[] = ReportSectionValues.filter((s) => s !== "model");

/** The two presets of the report's sections, as the Report panel names them. */
export type ReportPreset = "summary" | "full";
export const reportPresetLabels: Record<ReportPreset, string> = { summary: "Summary", full: "Full record" };

/** The sections a preset prints, in printing order. */
export function presetSections(preset: ReportPreset): ReportSection[] {
  return [...(preset === "summary" ? SUMMARY_SECTIONS : FULL_RECORD_SECTIONS)];
}

/**
 * The preset whose sections these are, in its order; null for sections the author ticked or
 * moved themselves, and for options saved before the presets, which keep what they hold.
 */
export function presetOf(sections: readonly ReportSection[]): ReportPreset | null {
  const same = (preset: readonly ReportSection[]) => preset.length === sections.length && preset.every((s, i) => s === sections[i]);
  return same(SUMMARY_SECTIONS) ? "summary" : same(FULL_RECORD_SECTIONS) ? "full" : null;
}

/** Whether a report of these sections draws a picture of each support and load. */
export function printsItemFigures(sections: readonly ReportSection[]): boolean {
  return sections.includes("loadsSupports") || sections.includes("model");
}

/** What begins the id of a plot drawn without a saved view: no saved view's id (a UUID) does. */
export const AUTOMATIC_PLOT = "auto-";

/**
 * The item of the one figure of kind line that is no line's graph (M22.19, ADR-399, SPEC 12.5): the
 * model with every classification line of the setup drawn where it is, under its name.
 */
export const LINE_LOCATIONS = "auto-locations";

/** A result plot drawn where the report picks no saved view (M25.9, ADR-348 item 7, ADR-356). */
export interface AutomaticPlot {
  /** Its figure's item among the run's figures of kind view: "auto-vonMises", "auto-mode-2". */
  id: string;
  /** The quantity it draws, a ResultQuantity of view.schema.json. */
  quantity: "vonMises" | "displacement" | "safetyFactor" | "temperature" | "heatFlux" | "modeShape";
  /** The mode of a modal run's plot, from 1. */
  mode?: number;
}

/** How many of a modal run's modes are drawn: the first after its rigid-body modes (ADR-417). */
export const AUTOMATIC_MODES = 3;

/** The plot of one mode's shape. */
const modePlot = (mode: number): AutomaticPlot => ({ id: `${AUTOMATIC_PLOT}mode-${mode}`, quantity: "modeShape", mode });

/**
 * The plots a report draws of a run's main quantities where its options pick no saved view, in
 * printing order: von Mises stress and displacement, and the safety factor where the run has one
 * (a yield strength is given); temperature and heat flux of a thermal run; the first modes of a
 * modal run that deform the part, which come after its rigid-body modes (M22.33, ADR-417: a free
 * body's are modes 7 to 9). Only quantities the run's result holds, so a run whose output requests left stress out
 * has no stress plot.
 */
export function automaticPlots(run: { spec: Pick<SimulationSpec, "analysis">; result: SolveResult | null }): AutomaticPlot[] {
  const result = run.result;
  if (result === null) return [];
  const plot = (quantity: AutomaticPlot["quantity"]): AutomaticPlot => ({ id: `${AUTOMATIC_PLOT}${quantity}`, quantity });
  if (run.spec.analysis === "modal") {
    const rigid = rigidBodyModes(result);
    const modes = Math.min(AUTOMATIC_MODES, (result.frequencies?.length ?? 0) - rigid);
    return Array.from({ length: modes }, (_, i) => modePlot(rigid + i + 1));
  }
  // A run of load cases is drawn on its first load case, as a view saved without one is.
  const shown = result.resultSets?.[0]?.result ?? result;
  const plots: AutomaticPlot[] = [];
  if (shown.vonMises != null) plots.push(plot("vonMises"));
  if (shown.displacement != null) plots.push(plot("displacement"));
  if (shown.safetyFactor != null) plots.push(plot("safetyFactor"));
  if (shown.temperature != null) plots.push(plot("temperature"));
  if (shown.heatFlux != null) plots.push(plot("heatFlux"));
  return plots;
}

/**
 * Whether `item` names an automatic plot of the run: one a report draws of it, or the shape of any
 * mode it found, so that a page opened before the modes drawn changed (ADR-417) is not refused.
 */
export function isAutomaticPlot(run: Parameters<typeof automaticPlots>[0], item: string): boolean {
  if (!item.startsWith(AUTOMATIC_PLOT)) return false;
  const modes = run.spec.analysis === "modal" ? (run.result?.frequencies ?? []).map((_, i) => modePlot(i + 1)) : [];
  return [...automaticPlots(run), ...modes].some((p) => p.id === item);
}

/** The longest title a report takes (TitleBlock.title). */
const TITLE_MAX = 200;

/**
 * The title a report has until its author writes one (M22.26): the project's name and the
 * simulation's, "Bracket: Static structural", since a simulation's name alone is mostly its
 * analysis type and says nothing of the part. Where one name holds the other, the longer alone.
 */
export function defaultReportTitle(projectName: string, simulationName: string): string {
  const [project, simulation] = [projectName.trim(), simulationName.trim()];
  const holds = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase());
  const title = holds(simulation, project) ? simulation : holds(project, simulation) ? project : `${project}: ${simulation}`;
  return title.slice(0, TITLE_MAX);
}

/**
 * The Summary's sections (M25.9, ADR-348 item 7; before, every section in SPEC 12.2's order),
 * no views, no author text, the title given (defaultReportTitle), and the project's unit system, which the report prints every value in (M7.6, ADR-076);
 * the names the user's profile gives (M15.4, ADR-137) fill the title block's signatures.
 */
export function defaultReportOptions(
  title: string,
  unitSystem: string,
  names: DefaultTitleBlock = { preparedBy: "", checkedBy: "", approvedBy: "" },
): ReportOptions {
  return {
    sections: presetSections("summary"),
    views: [],
    titleBlock: {
      title: title.slice(0, TITLE_MAX),
      documentNumber: "",
      revision: "",
      preparedBy: names.preparedBy,
      checkedBy: names.checkedBy,
      approvedBy: names.approvedBy,
    },
    unitSystem,
    authorText: emptyAuthorText(),
  };
}

/**
 * Every section in the order the Report panel lists them: the chosen sections in their printing
 * order, and each section not chosen after every section SPEC 12.2 lists before it (first when
 * none is listed yet). Ticking a section prints it where it is listed; moving one moves it among
 * them all. Options saved before M21.12 so list the new sections where SPEC 12.2 puts them.
 */
export function sectionList(chosen: readonly ReportSection[]): ReportSection[] {
  const picked = new Set(chosen);
  const list = chosen.filter((s, i) => chosen.indexOf(s) === i);
  ReportSectionValues.forEach((section, index) => {
    if (picked.has(section)) return;
    const after = Math.max(-1, ...ReportSectionValues.slice(0, index).map((s) => list.indexOf(s)));
    list.splice(after + 1, 0, section);
  });
  return list;
}

/** The chosen sections, in the order of `list`, as the options store them. */
export function chosenInOrder(list: readonly ReportSection[], chosen: ReadonlySet<ReportSection>): ReportSection[] {
  return list.filter((s) => chosen.has(s));
}

/** `list` with the section at `index` moved one place up (by -1) or down (by 1); unchanged at an end. */
export function moveSection(list: readonly ReportSection[], index: number, by: -1 | 1): ReportSection[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [moved] = next.splice(index, 1);
  next.splice(to, 0, moved as ReportSection);
  return next;
}

/**
 * The options as they are stored: the sections in the order given, each once (M21.12, ADR-305;
 * before, every report printed them in ReportSection's order), the views in the order picked,
 * and the author's text, none for a client that sends none.
 */
export function storedReportOptions(options: ReportOptions): ReportOptions {
  return {
    ...options,
    sections: options.sections.filter((s, i) => options.sections.indexOf(s) === i),
    authorText: authorTextOf(options),
  };
}
