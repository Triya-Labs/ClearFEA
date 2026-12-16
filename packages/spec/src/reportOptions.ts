// SPDX-License-Identifier: AGPL-3.0-or-later
// Report options (M7.1, ADR-074): the sections a report can print, in the order it prints them,
// with their names, and the options a simulation starts with. Pure: the API, the web app and,
// through the same schema, the report job share them.

import type { DefaultTitleBlock } from "./generated/profile";
import { type ReportOptions, type ReportSection, ReportSectionValues } from "./generated/report";

/** What each section is called in the report options and as its heading, in printing order. */
export const reportSectionLabels: Record<ReportSection, string> = {
  project: "Project and revision",
  geometry: "Geometry and units",
  materials: "Materials",
  mesh: "Mesh statistics",
  loadsSupports: "Loads and supports, with a picture of each",
  solver: "Solver settings and versions",
  results: "Result plots",
  reactions: "Reaction and balance check",
  extremes: "Minimum and maximum tables",
  linearisation: "Linearisation tables of the classification lines",
  warnings: "Run warnings",
};

/**
 * Every section, no views, the simulation's name as the title, and the project's unit system,
 * which the report prints every value in (M7.6, ADR-076); the names the user's profile gives
 * (M15.4, ADR-137) fill the title block's signatures.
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
  };
}

/** The options with their sections in printing order, as they are stored. */
export function orderedReportOptions(options: ReportOptions): ReportOptions {
  const chosen = new Set(options.sections);
  return { ...options, sections: ReportSectionValues.filter((s) => chosen.has(s)) };
}
