// SPDX-License-Identifier: AGPL-3.0-or-later
// Report options (M7.1, ADR-074): the sections a report can print, with their names, the order
// they print in, the author's own text (M21.12, ADR-305) and the options a simulation starts with.
// Pure: the API, the web app and, through the same schema, the report job share them.

import type { DefaultTitleBlock } from "./generated/profile";
import {
  type ReportAuthorText,
  type ReportOptions,
  type ReportRevision,
  type ReportSection,
  ReportSectionValues,
} from "./generated/report";

/**
 * What each section is called in the report options and as its heading. Listed in SPEC 12.2's
 * order, the order a report prints them in until its author moves them (M21.12, ADR-305).
 */
export const reportSectionLabels: Record<ReportSection, string> = {
  project: "Project and revision",
  revisions: "Revisions and sign-off",
  scope: "Scope and objective",
  assumptions: "Assumptions",
  codes: "Codes and standards referenced",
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
 * Every section, in SPEC 12.2's order, no views, no author text, the simulation's name as the
 * title, and the project's unit system, which the report prints every value in (M7.6, ADR-076);
 * the names the user's profile gives (M15.4, ADR-137) fill the title block's signatures.
 */
export function defaultReportOptions(
  simulationName: string,
  unitSystem: string,
  names: DefaultTitleBlock = { preparedBy: "", checkedBy: "", approvedBy: "" },
): ReportOptions {
  return {
    sections: [...ReportSectionValues],
    views: [],
    titleBlock: {
      title: simulationName.slice(0, 200),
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
