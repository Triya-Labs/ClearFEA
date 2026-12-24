// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/report.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/report.schema.json";
import { validator } from "../validate";

/**
 * A section the report can print. The first eleven are DECISIONS.md's Report row: project and revision, geometry and units, materials, mesh statistics, each load and support with a picture, solver settings and versions, result plots, the reaction (or heat) balance check, minimum and maximum tables, the linearisation tables of the simulation's classification lines (SPEC 12.2 section 17; M21.1, ADR-286), run warnings. The other eight are SPEC 12.2's sections 2, 3, 4, 5, 10, 12, 19 and 20 (M21.12, ADR-305): the revision table and sign-off lines, scope and objective, assumptions, codes and standards referenced, connections, analysis settings, conclusion and the appendix. Two more are the Summary's own (M25.9, ADR-348 item 7, ADR-356): the key results (the run's largest values at a glance, which a report that prints them opens on) and the model in brief (one picture of each support and load and one table of the geometry, materials, mesh with what its quality limits found, supports, loads and analysis). The values are listed in SPEC 12.2's order, which is the order a report prints them in until its author moves them. The standing statements (M7.5) are always printed and are not a section.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportSection".
 */
export type ReportSection =
  | "keyResults"
  | "project"
  | "revisions"
  | "scope"
  | "assumptions"
  | "codes"
  | "model"
  | "geometry"
  | "materials"
  | "mesh"
  | "connections"
  | "loadsSupports"
  | "analysisSettings"
  | "solver"
  | "warnings"
  | "reactions"
  | "extremes"
  | "results"
  | "linearisation"
  | "conclusion"
  | "appendix";
/**
 * One line of the title block or the company name, printed as typed; may be empty.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportText".
 */
export type ReportText = string;
/**
 * A passage the author writes for the report (scope, assumptions, conclusion; M21.12, ADR-305), printed as typed, each line a paragraph of its own (empty lines are left out); may be empty.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLongText".
 */
export type ReportLongText = string;
/**
 * What a report figure shows (M7.2): one support or one load of the run's setup, drawn on the geometry with its faces picked out, one saved view of the simulation drawn as saved (a result plot, or the geometry for a view saved without results) or, under an item that begins with auto-, one of the plots drawn of the run's main quantities when the report picks no saved view (M25.9, ADR-356; automaticPlots in packages/spec/src/reportOptions.ts), or the graph of one classification line of the simulation's setup linearised on the run (M21.1, ADR-286) or, under the item auto-locations, all of the setup's classification lines drawn on the model where they are (M22.19, ADR-399).
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportFigureKind".
 */
export type ReportFigureKind = "support" | "load" | "view" | "line";
/**
 * @minItems 3
 * @maxItems 3
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportVector".
 */
export type ReportVector = [number, number, number];
/**
 * A row of a classification line's table (SPEC 11.4): membrane, bending at both ends, membrane plus bending at both ends, peak at both ends, total at both ends and at the middle.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLineRowName".
 */
export type ReportLineRowName =
  | "membrane"
  | "bendingStart"
  | "bendingEnd"
  | "membraneBendingStart"
  | "membraneBendingEnd"
  | "peakStart"
  | "peakEnd"
  | "totalStart"
  | "totalMiddle"
  | "totalEnd";
/**
 * Where a run's report is: queued for the worker, being made, made (it can be downloaded) or failed.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportStatus".
 */
export type ReportStatus = "queued" | "making" | "succeeded" | "failed";

/**
 * Report options (M7.1, ADR-074): what a simulation's report prints (its sections, the saved views drawn as result plots, the title block) and the user's own company name and logo, which every report of theirs carries. The report job (M7.3) reads them, with the figures captured in the browser for a run (M7.2, ADR-011). Text is printed as typed. Each message is a definition under $defs.
 */
export interface Report {
  [k: string]: unknown;
}
/**
 * A row of the report's revision table (SPEC 12.2 section 2; M21.12, ADR-305), printed as typed: the revision, its date, what it changed, and who prepared, checked and approved it.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportRevision".
 */
export interface ReportRevision {
  revision: ReportText;
  date: ReportText;
  description: ReportText;
  preparedBy: ReportText;
  checkedBy: ReportText;
  approvedBy: ReportText;
}
/**
 * What the report's author writes for it beyond the title block (SPEC 12.2 sections 2, 3, 4, 5 and 19; M21.12, ADR-305): the revision rows, the scope and objective, the author's own assumptions (printed after those ClearFEA lists from the model), the codes and standards referenced (each named as the author types it, listed for reference only) and the conclusion. Printed as typed; a section whose text is empty prints what the model gives it or is left out.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportAuthorText".
 */
export interface ReportAuthorText {
  /**
   * @maxItems 30
   */
  revisions: ReportRevision[];
  scope: ReportLongText;
  assumptions: ReportLongText;
  /**
   * @maxItems 30
   */
  codes: string[];
  conclusion: ReportLongText;
}
/**
 * The title block printed on the cover and in every page header. Empty fields are left out.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "TitleBlock".
 */
export interface TitleBlock {
  title: ReportText;
  documentNumber: ReportText;
  revision: ReportText;
  preparedBy: ReportText;
  checkedBy: ReportText;
  approvedBy: ReportText;
}
/**
 * Body of PUT /api/simulations/:id/report-options. Sections are printed in the order they are listed in (M21.12, ADR-305; options saved before list them in the order of ReportSection then); views (ids of the simulation's saved views, ADR-055) are drawn as result plots in the order listed.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportOptions".
 */
export interface ReportOptions {
  sections: ReportSection[];
  views: string[];
  titleBlock: TitleBlock;
  /**
   * Id of the unit system in packages/spec/units.json that every value of the report prints in (M7.6, ADR-076), whatever the browser's result view shows. Starts as the project's unit system; an id the table no longer lists is answered as the project's.
   */
  unitSystem: string;
  authorText?: ReportAuthorText1;
}
/**
 * The author's own text (M21.12, ADR-305). Absent from options saved before, which read as none.
 */
export interface ReportAuthorText1 {
  /**
   * @maxItems 30
   */
  revisions: ReportRevision[];
  scope: ReportLongText;
  assumptions: ReportLongText;
  /**
   * @maxItems 30
   */
  codes: string[];
  conclusion: ReportLongText;
}
/**
 * Answer to GET and PUT /api/simulations/:id/report-options. Until options are saved the answer holds the defaults (the Summary preset's sections since M25.9, ADR-348 item 7; no views, the simulation's name as the title, the project's unit system) with saved false. Views deleted since are left out.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportOptionsResponse".
 */
export interface ReportOptionsResponse {
  options: ReportOptions;
  saved: boolean;
  updatedAt: string | null;
}
/**
 * The user's logo: a PNG or JPEG image, its size in bytes and in pixels. The image itself is GET /api/report-branding/logo.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLogo".
 */
export interface ReportLogo {
  contentType: "image/png" | "image/jpeg";
  sizeBytes: number;
  width: number;
  height: number;
  updatedAt: string;
}
/**
 * The company name and logo every report of the user carries, set once per user.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportBranding".
 */
export interface ReportBranding {
  companyName: ReportText;
  logo: ReportLogo | null;
}
/**
 * Body of PUT /api/report-branding. The logo is sent on its own to POST /api/report-branding/logo.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "SaveReportBrandingRequest".
 */
export interface SaveReportBrandingRequest {
  companyName: ReportText;
}
/**
 * Answer to the /api/report-branding routes.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportBrandingResponse".
 */
export interface ReportBrandingResponse {
  branding: ReportBranding;
}
/**
 * A figure captured in the browser for a run's report (M7.2, ADR-011): a PNG drawn by the same viewer the user sees. kind and item name what it shows: a support or load by its id in the run's frozen setup, a saved view by its id, or a classification line by its id in the simulation's setup. The image is GET /api/runs/:id/figures/:kind/:item.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportFigure".
 */
export interface ReportFigure {
  kind: ReportFigureKind;
  item: string;
  /**
   * One line of the title block or the company name, printed as typed; may be empty.
   */
  caption: string;
  /**
   * Where the figure comes among the run's figures, from 0.
   */
  position: number;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: string;
}
/**
 * Answer to PUT /api/runs/:id/figures/:kind/:item, which takes the PNG as the body and the caption and position in the query.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportFigureResponse".
 */
export interface ReportFigureResponse {
  figure: ReportFigure;
}
/**
 * Answer to GET and DELETE /api/runs/:id/figures: the run's figures in order of position (none after a DELETE).
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportFigureListResponse".
 */
export interface ReportFigureListResponse {
  figures: ReportFigure[];
}
/**
 * A figure the report job places (M7.3): one of the run's stored figures (ReportFigure), downloaded under file.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportJobFigure".
 */
export interface ReportJobFigure {
  /**
   * Its download among the job's transfers, for example figure-0.png.
   */
  file: string;
  kind: ReportFigureKind;
  item: string;
  caption: ReportText;
  width: number;
  height: number;
}
/**
 * A standing statement or a note as printed, its names already filled from the run (ADR-062, ADR-073).
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportJobText".
 */
export interface ReportJobText {
  id: string;
  title: string;
  text: string;
}
/**
 * The geometry a report's run uses: its uploaded file's name, the length unit confirmed for it and, since M21.12 (ADR-305), the SHA-256 of the file as uploaded, which the appendix prints (null for a geometry stored before files were hashed). Its bodies and size come from topology.json.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportGeometry".
 */
export interface ReportGeometry {
  name: string;
  unit: string | null;
  sha256?: string | null;
}
/**
 * Parameters of a report job (M7.3, ADR-077), built by the API when the report is asked for from the run's frozen record, the simulation's saved report options and the user's company name and logo. The job downloads the figures, the logo, the topology.json of the run's preparation (found by the API from the run, M20.3d), the run's solver.log and, since M21.12 (ADR-305), the run's deck.inp, results.frd and results.dat while they are stored and its mesh's mesh.bin, which it reads for the analysis settings and hashes for the appendix and every page's footer; it uploads report.docx and report.pdf (M7.4). run and meshQuality are a RunView and a MeshQuality of simulation.schema.json, which the job checks against that schema.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportJobParams".
 */
export interface ReportJobParams {
  runId: string;
  /**
   * When the report was asked for (UTC, ISO 8601); its date is the report's date.
   */
  generatedAt: string;
  /**
   * Id of the unit system in packages/spec/units.json that every value prints in (M7.6).
   */
  unitSystem: string;
  /**
   * The sections to print, in printing order.
   */
  sections: ReportSection[];
  titleBlock: TitleBlock;
  companyName: ReportText;
  /**
   * The user's logo, downloaded as logo; null when they have none.
   */
  logo: ReportLogo | null;
  projectName: string;
  simulationName: string;
  geometry: ReportGeometry;
  /**
   * The run as its owner sees it (RunView in simulation.schema.json); it has succeeded.
   */
  run: {};
  /**
   * The quality summary of the run's mesh (MeshQuality in simulation.schema.json); null for meshes made before M2.8.
   */
  meshQuality: {} | null;
  /**
   * The run's stored figures in order, without those of sections not printed.
   *
   * @maxItems 1000
   */
  figures: ReportJobFigure[];
  /**
   * The standing statements, in printing order.
   */
  statements: ReportJobText[];
  /**
   * The notes the run's frozen setup calls for, in printing order.
   */
  notes: ReportJobText[];
  preparation?: ReportPreparation;
  /**
   * The simulation's classification lines as the linearisation section prints them (M21.1, ADR-286), each linearised in the browser on the run when the report was asked for (ReportRequest). Absent when the section is not printed, when the request sent none, and in jobs queued before M21.1.
   *
   * @maxItems 100
   */
  lines?: ReportLine[];
  /**
   * The names of the simulation's classification lines when the report was asked for without their tables (a client that sends none, such as the examples loader): the section names them and says how to make them. Absent when lines were sent or the section is not printed.
   *
   * @maxItems 100
   */
  unsentLines?: string[];
  authorText?: ReportAuthorText2;
}
/**
 * The preparation the run's mesh was made from, for the mesh section's preparation notes (SPEC 12.2, M20.9b); absent for a mesh of no preparation and in jobs queued before M20.9b.
 */
export interface ReportPreparation {
  number: number;
  name: string | null;
  /**
   * @maxItems 1000
   */
  steps: string[];
}
/**
 * A classification line of the simulation's setup as the report prints it (SPEC 11.4, 12.2 section 17; M21.1, ADR-286), made in the browser. The definition (ends in m, method, the frame's coordinate system, categories, strengths in Pa) is the setup's; the results (frame axes in global axes, thickness, rows, ratios, warnings) are the browser's linearisation of the run's nodal-averaged stress, present when it read the line; problem says why it could not. On a run of load cases (M22.19, ADR-399) sets holds the line read on every load case and combination, and set names the one the results are of, the one with the largest membrane plus bending stress; both are absent for a run of one result, and in a request made before them, whose results are of the first load case.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLine".
 */
export interface ReportLine {
  id: string;
  name: string;
  method: "asme" | "en";
  samples: number;
  /**
   * The start in m; null while not entered.
   */
  start: ReportVector | null;
  /**
   * The end in m; null while not entered.
   */
  end: ReportVector | null;
  /**
   * The name of the coordinate system the hoop direction goes round; null for the automatic frame.
   */
  system: string | null;
  membrane: "Pm" | "PL" | null;
  bending: "Pb" | "Q" | null;
  peak: "F" | null;
  /**
   * S (asme) or f (en), Pa; null when not entered.
   */
  allowable: number | null;
  /**
   * Sy, Pa; null when not entered.
   */
  yieldStrength: number | null;
  /**
   * Why the line could not be read on the run, in words for the reader; null when it was read or was not tried.
   */
  problem: string | null;
  /**
   * The frame's x (through the wall), y (hoop) and z (meridional) axes, unit vectors in global axes.
   *
   * @minItems 3
   * @maxItems 3
   */
  axes?: [ReportVector, ReportVector, ReportVector];
  /**
   * The line's length through the wall, m.
   */
  thickness?: number;
  /**
   * @minItems 10
   * @maxItems 10
   */
  rows?: [
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow,
    ReportLineRow
  ];
  /**
   * @maxItems 2
   */
  ratios?: [] | [ReportLineRatio] | [ReportLineRatio, ReportLineRatio];
  /**
   * @maxItems 20
   */
  warnings?:
    | []
    | [string]
    | [string, string]
    | [string, string, string]
    | [string, string, string, string]
    | [string, string, string, string, string]
    | [string, string, string, string, string, string]
    | [string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string, string, string, string, string]
    | [string, string, string, string, string, string, string, string, string, string, string, string, string, string]
    | [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string
      ]
    | [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string
      ]
    | [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string
      ]
    | [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string
      ]
    | [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string
      ]
    | [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string
      ];
  /**
   * The result set the frame, thickness, rows, ratios and warnings are of, from 1.
   */
  set?: number;
  /**
   * One to a load case or combination of the run, each at most once (the API holds them to the run's).
   */
  sets?: ReportLineSet[];
}
/**
 * One row of a line's table: σx, σy, σz, τxy, τyz, τzx in the line's frame, then von Mises and Tresca from that tensor, in Pa.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLineRow".
 */
export interface ReportLineRow {
  row: ReportLineRowName;
  /**
   * @minItems 8
   * @maxItems 8
   */
  values: [number, number, number, number, number, number, number, number];
}
/**
 * A linearised equivalent stress over a reference limit the user entered (SPEC 11.4), never a verdict: the category ("PL + Pb + Q"), the limit's name ("1.5S", "SPS = max(3S, 2Sy)"), the stress and the limit in Pa, and their ratio.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLineRatio".
 */
export interface ReportLineRatio {
  category: string;
  limit: string;
  value: number;
  limitValue: number;
  ratio: number;
}
/**
 * A classification line read on one load case or combination of a run of load cases (M22.19, ADR-399): set is its number among the run's result sets, from 1. The membrane stress and the membrane plus bending stress at the line's start and end are the equivalent stress its method's limits read (von Mises for asme, Tresca for en), in Pa, with the ratios to the limits entered; all four are absent, and problem says why, where the line could not be read on it.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportLineSet".
 */
export interface ReportLineSet {
  set: number;
  membrane?: number;
  membraneBendingStart?: number;
  membraneBendingEnd?: number;
  /**
   * @maxItems 2
   */
  ratios?: [] | [ReportLineRatio] | [ReportLineRatio, ReportLineRatio];
  /**
   * Why the line could not be read on this load case or combination; null when it was.
   */
  problem: string | null;
}
/**
 * The author's own text from the report options (M21.12, ADR-305). Absent in jobs queued before M21.12 and for options that hold none.
 */
export interface ReportAuthorText2 {
  /**
   * @maxItems 30
   */
  revisions: ReportRevision[];
  scope: ReportLongText;
  assumptions: ReportLongText;
  /**
   * @maxItems 30
   */
  codes: string[];
  conclusion: ReportLongText;
}
/**
 * Body of POST /api/runs/:id/report (M21.1, ADR-286), optional: the simulation's classification lines linearised in the browser on the run, which the linearisation section prints; without it the section names the setup's lines and says their tables were not made.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportRequest".
 */
export interface ReportRequest {
  /**
   * @maxItems 100
   */
  lines: ReportLine[];
}
/**
 * A preparation as the report names it (M20.9b): its number, the name its user gave it (null without one; it is then called by its number and last step) and the kinds of its recipe's steps in order (PrepStepKind of prep-recipe.schema.json; none for the model as imported).
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportPreparation".
 */
export interface ReportPreparation1 {
  number: number;
  name: string | null;
  /**
   * @maxItems 1000
   */
  steps: string[];
}
/**
 * Result of a succeeded report job (M7.3): the size of report.docx, the size of report.pdf printed from it (M7.4; absent from reports made before) and how many figures it placed.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "ReportJobResult".
 */
export interface ReportJobResult {
  sizeBytes: number;
  pdfSizeBytes?: number;
  figures: number;
}
/**
 * The latest report asked for of a run (M7.3). Once it has succeeded its DOCX is GET /api/runs/:id/report/docx and its PDF (M7.4) GET /api/runs/:id/report/pdf.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "RunReport".
 */
export interface RunReport {
  id: string;
  status: ReportStatus;
  /**
   * Why it failed, in plain language.
   */
  problem: string | null;
  sizeBytes: number | null;
  /**
   * Size of its PDF; null until it has succeeded, and for a report made before M7.4, which has none.
   */
  pdfSizeBytes: number | null;
  createdAt: string;
  finishedAt: string | null;
}
/**
 * Answer to GET and POST /api/runs/:id/report: the run's latest report, or null when none has been asked for.
 *
 * This interface was referenced by `Report`'s JSON-Schema
 * via the `definition` "RunReportResponse".
 */
export interface RunReportResponse {
  report: RunReport | null;
  /**
   * On GET while the report job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112).
   */
  wait?: {};
}

export const ReportSectionValues = ["keyResults", "project", "revisions", "scope", "assumptions", "codes", "model", "geometry", "materials", "mesh", "connections", "loadsSupports", "analysisSettings", "solver", "warnings", "reactions", "extremes", "results", "linearisation", "conclusion", "appendix"] as const satisfies readonly ReportSection[];
export const validateReportSection = validator<ReportSection>(schema, "ReportSection");
export const validateReportText = validator<ReportText>(schema, "ReportText");
export const validateReportLongText = validator<ReportLongText>(schema, "ReportLongText");
export const validateReportRevision = validator<ReportRevision>(schema, "ReportRevision");
export const validateReportAuthorText = validator<ReportAuthorText>(schema, "ReportAuthorText");
export const validateTitleBlock = validator<TitleBlock>(schema, "TitleBlock");
export const validateReportOptions = validator<ReportOptions>(schema, "ReportOptions");
export const validateReportOptionsResponse = validator<ReportOptionsResponse>(schema, "ReportOptionsResponse");
export const validateReportLogo = validator<ReportLogo>(schema, "ReportLogo");
export const validateReportBranding = validator<ReportBranding>(schema, "ReportBranding");
export const validateSaveReportBrandingRequest = validator<SaveReportBrandingRequest>(schema, "SaveReportBrandingRequest");
export const validateReportBrandingResponse = validator<ReportBrandingResponse>(schema, "ReportBrandingResponse");
export const ReportFigureKindValues = ["support", "load", "view", "line"] as const satisfies readonly ReportFigureKind[];
export const validateReportFigureKind = validator<ReportFigureKind>(schema, "ReportFigureKind");
export const validateReportFigure = validator<ReportFigure>(schema, "ReportFigure");
export const validateReportFigureResponse = validator<ReportFigureResponse>(schema, "ReportFigureResponse");
export const validateReportFigureListResponse = validator<ReportFigureListResponse>(schema, "ReportFigureListResponse");
export const validateReportJobFigure = validator<ReportJobFigure>(schema, "ReportJobFigure");
export const validateReportJobText = validator<ReportJobText>(schema, "ReportJobText");
export const validateReportGeometry = validator<ReportGeometry>(schema, "ReportGeometry");
export const validateReportJobParams = validator<ReportJobParams>(schema, "ReportJobParams");
export const ReportLineRowNameValues = ["membrane", "bendingStart", "bendingEnd", "membraneBendingStart", "membraneBendingEnd", "peakStart", "peakEnd", "totalStart", "totalMiddle", "totalEnd"] as const satisfies readonly ReportLineRowName[];
export const validateReportLineRowName = validator<ReportLineRowName>(schema, "ReportLineRowName");
export const validateReportLineRow = validator<ReportLineRow>(schema, "ReportLineRow");
export const validateReportLineRatio = validator<ReportLineRatio>(schema, "ReportLineRatio");
export const validateReportLineSet = validator<ReportLineSet>(schema, "ReportLineSet");
export const validateReportVector = validator<ReportVector>(schema, "ReportVector");
export const validateReportLine = validator<ReportLine>(schema, "ReportLine");
export const validateReportRequest = validator<ReportRequest>(schema, "ReportRequest");
export const validateReportPreparation = validator<ReportPreparation>(schema, "ReportPreparation");
export const validateReportJobResult = validator<ReportJobResult>(schema, "ReportJobResult");
export const ReportStatusValues = ["queued", "making", "succeeded", "failed"] as const satisfies readonly ReportStatus[];
export const validateReportStatus = validator<ReportStatus>(schema, "ReportStatus");
export const validateRunReport = validator<RunReport>(schema, "RunReport");
export const validateRunReportResponse = validator<RunReportResponse>(schema, "RunReportResponse");
