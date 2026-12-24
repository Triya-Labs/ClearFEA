// SPDX-License-Identifier: AGPL-3.0-or-later
// Report options (M7.1, ADR-074): defaults, printing order and the schema's limits; the sections
// in the author's order and the author's own text (M21.12, ADR-305); the Summary and Full record
// presets and the plots drawn without a saved view (M25.9, ADR-348 item 7, ADR-356).
import { describe, expect, it } from "vitest";
import { ReportSectionValues, validateReportBranding, validateReportOptions } from "../src/generated/report";
import type { SolveResult } from "../src/generated/simulation";
import {
  authorTextOf,
  automaticPlots,
  chosenInOrder,
  FULL_RECORD_SECTIONS,
  isAutomaticPlot,
  presetOf,
  presetSections,
  printsItemFigures,
  SUMMARY_SECTIONS,
  defaultReportOptions,
  defaultReportTitle,
  emptyAuthorText,
  emptyRevision,
  moveSection,
  reportSectionLabels,
  sectionList,
  storedReportOptions,
} from "../src/reportOptions";

describe("report options", () => {
  it("start as the Summary, with no views, the title given and the given unit system", () => {
    const options = defaultReportOptions("Bracket", "us-in");
    expect(options.sections).toEqual(["keyResults", "model", "reactions", "results", "extremes", "linearisation", "warnings"]);
    expect(presetOf(options.sections)).toBe("summary");
    expect(options.views).toEqual([]);
    expect(options.titleBlock.title).toBe("Bracket");
    expect(options.unitSystem).toBe("us-in");
    expect(validateReportOptions(options).ok).toBe(true);
  });

  it("are titled by the project and the simulation, once each (M22.26, ADR-408)", () => {
    expect(defaultReportTitle("Bracket", "Static structural")).toBe("Bracket: Static structural");
    expect(defaultReportTitle(" Nozzle N4 ", "Static, 5 kN")).toBe("Nozzle N4: Static, 5 kN");
    // One name that holds the other says both.
    expect(defaultReportTitle("Bracket", "bracket, wind load")).toBe("bracket, wind load");
    expect(defaultReportTitle("Pump base modal", "Modal")).toBe("Pump base modal");
    expect(defaultReportTitle("Modal", "Modal")).toBe("Modal");
    // A project whose name could not be read leaves the simulation's.
    expect(defaultReportTitle("", "Modal")).toBe("Modal");
    expect(defaultReportTitle("x".repeat(150), "y".repeat(150))).toHaveLength(200);
  });

  it("keep a long title within the title's limit", () => {
    expect(validateReportOptions(defaultReportOptions("x".repeat(300), "metric-mm")).ok).toBe(true);
  });

  it("keep the sections in the order given, each once, and the views' order", () => {
    const options = { ...defaultReportOptions("A", "metric-mm"), sections: ["warnings", "project", "mesh", "project"] as const, views: ["b", "a"] };
    const stored = storedReportOptions({ ...options, sections: [...options.sections] });
    expect(stored.sections).toEqual(["warnings", "project", "mesh"]);
    expect(stored.views).toEqual(["b", "a"]);
  });

  it("hold every section of SPEC 12.2 in its order in the Full record, after the key results, with no author text", () => {
    const full = presetSections("full");
    expect(full.slice(0, 6)).toEqual(["keyResults", "project", "revisions", "scope", "assumptions", "codes"]);
    expect(full.slice(-2)).toEqual(["conclusion", "appendix"]);
    // Every section but the model in brief, which is the Summary's short form of four of them.
    expect(full).toEqual(ReportSectionValues.filter((s) => s !== "model"));
    expect(presetOf(full)).toBe("full");
    expect(defaultReportOptions("A", "metric-mm").authorText).toEqual(emptyAuthorText());
  });

  it("name a preset only for its own sections in its own order", () => {
    expect(presetOf(SUMMARY_SECTIONS)).toBe("summary");
    expect(presetOf(FULL_RECORD_SECTIONS)).toBe("full");
    expect(presetOf([...SUMMARY_SECTIONS].reverse())).toBeNull();
    expect(presetOf([...SUMMARY_SECTIONS, "appendix"])).toBeNull();
    // Options saved before the presets keep what they hold and are neither.
    const before = ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"] as const;
    expect(presetOf(before)).toBeNull();
    expect(storedReportOptions({ ...defaultReportOptions("A", "si"), sections: [...before] }).sections).toEqual([...before]);
  });

  it("draw a picture of each support and load for the model in brief as for loads and supports", () => {
    expect(printsItemFigures(SUMMARY_SECTIONS)).toBe(true);
    expect(printsItemFigures(["loadsSupports"])).toBe(true);
    expect(printsItemFigures(["results", "mesh"])).toBe(false);
  });

  it("plot the run's main quantities where no view is picked: only those its result holds", () => {
    const value = { value: 1, node: 0, position: [0, 0, 0] };
    const result = (r: Partial<SolveResult>) => ({ nodes: 1, elements: 1, ...r }) as SolveResult;
    const run = (analysis: string, r: Partial<SolveResult> | null) => ({ spec: { analysis } as never, result: r === null ? null : result(r) });
    const ids = (analysis: string, r: Partial<SolveResult> | null) => automaticPlots(run(analysis, r)).map((p) => p.id);
    const stress = { vonMises: { min: value, max: value }, displacement: { max: value } } as Partial<SolveResult>;
    expect(ids("linear_static", stress)).toEqual(["auto-vonMises", "auto-displacement"]);
    expect(ids("linear_static", { ...stress, safetyFactor: { min: value } } as Partial<SolveResult>)).toEqual([
      "auto-vonMises",
      "auto-displacement",
      "auto-safetyFactor",
    ]);
    // Output requests that left the stress out leave its plot out.
    expect(ids("linear_static", { displacement: { max: value } } as Partial<SolveResult>)).toEqual(["auto-displacement"]);
    expect(ids("steady_thermal", { temperature: { min: value, max: value }, heatFlux: { max: value } } as Partial<SolveResult>)).toEqual([
      "auto-temperature",
      "auto-heatFlux",
    ]);
    expect(automaticPlots(run("modal", { frequencies: [10, 20, 30, 40] }))).toEqual([
      { id: "auto-mode-1", quantity: "modeShape", mode: 1 },
      { id: "auto-mode-2", quantity: "modeShape", mode: 2 },
      { id: "auto-mode-3", quantity: "modeShape", mode: 3 },
    ]);
    expect(ids("modal", { frequencies: [10] })).toEqual(["auto-mode-1"]);
    // A free body's report draws the first modes that deform it, not its six motions (ADR-417).
    const free = { frequencies: [-0.009, 0, 0.001, 0.002, 0.004, 0.007, 14630, 15210, 18800, 21000], rigidModes: { expected: 6, found: 6 } };
    expect(ids("modal", free)).toEqual(["auto-mode-7", "auto-mode-8", "auto-mode-9"]);
    expect(ids("modal", { ...free, frequencies: free.frequencies.slice(0, 7) })).toEqual(["auto-mode-7"]);
    // With no mode above the rigid-body ones the run cannot count them, and starts at mode 1.
    expect(ids("modal", { frequencies: free.frequencies.slice(0, 6), rigidModes: { expected: 6 } })).toEqual(["auto-mode-1", "auto-mode-2", "auto-mode-3"]);
    expect(ids("linear_static", null)).toEqual([]);
    expect(isAutomaticPlot(run("linear_static", stress), "auto-vonMises")).toBe(true);
    expect(isAutomaticPlot(run("linear_static", stress), "auto-temperature")).toBe(false);
    expect(isAutomaticPlot(run("linear_static", stress), "3f2c")).toBe(false);
    // Any mode the run found, so a page opened before the modes drawn changed is not refused.
    expect(isAutomaticPlot(run("modal", free), "auto-mode-7")).toBe(true);
    expect(isAutomaticPlot(run("modal", free), "auto-mode-1")).toBe(true);
    expect(isAutomaticPlot(run("modal", free), "auto-mode-11")).toBe(false);
    expect(isAutomaticPlot(run("linear_static", stress), "auto-mode-1")).toBe(false);
  });

  it("read options saved before the author's text as holding none, and store them with none", () => {
    const { authorText: _, ...before } = defaultReportOptions("A", "metric-mm");
    expect(validateReportOptions(before).ok).toBe(true);
    expect(authorTextOf(before)).toEqual(emptyAuthorText());
    expect(storedReportOptions(before).authorText).toEqual(emptyAuthorText());
  });

  it("list the sections not chosen where SPEC 12.2 puts them, after the chosen ones before them", () => {
    // Options saved before M21.12 hold the old eleven in the old order: the new ones fall in place.
    const old = ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "linearisation", "warnings"] as const;
    expect(sectionList(old)).toEqual([
      "keyResults",
      "project",
      "revisions",
      "scope",
      "assumptions",
      "codes",
      "model",
      "geometry",
      "materials",
      "mesh",
      "connections",
      "loadsSupports",
      "analysisSettings",
      "solver",
      "results",
      "reactions",
      "extremes",
      "linearisation",
      "warnings",
      "conclusion",
      "appendix",
    ]);
    // Moved by the author, the chosen ones keep their order and every section is listed once.
    const moved = sectionList(["warnings", "project"]);
    // An unticked section is listed where the standard order has it: the key results lead.
    expect(moved.slice(0, 3)).toEqual(["keyResults", "warnings", "project"]);
    expect(moved).toHaveLength(ReportSectionValues.length);
    expect(new Set(moved).size).toBe(ReportSectionValues.length);
    expect(sectionList([])).toEqual([...ReportSectionValues]);
  });

  it("move a section up or down among them all, and store the chosen ones in that order", () => {
    const list = sectionList(presetSections("full").slice(1));
    expect(list.slice(0, 2)).toEqual(["keyResults", "project"]);
    const down = moveSection(list.slice(1), 0, 1);
    expect(down.slice(0, 2)).toEqual(["revisions", "project"]);
    expect(down).toHaveLength(list.length - 1);
    expect(moveSection(list, 0, -1)).toEqual(list);
    expect(moveSection(list, list.length - 1, 1)).toEqual(list);
    expect(chosenInOrder(down, new Set(["project", "conclusion", "revisions"]))).toEqual(["revisions", "project", "conclusion"]);
  });

  it("take the author's text within its limits", () => {
    const options = defaultReportOptions("A", "metric-mm");
    const text = {
      revisions: [{ ...emptyRevision(), revision: "A", date: "2026-12-17", description: "First issue" }],
      scope: "The bracket under its lifting load.",
      assumptions: "The weld is as strong as the plate.",
      codes: ["EN 1993-1-1"],
      conclusion: "Stresses are listed in section 14.",
    };
    expect(validateReportOptions({ ...options, authorText: text }).ok).toBe(true);
    expect(validateReportOptions({ ...options, authorText: { ...text, scope: "x".repeat(4001) } }).ok).toBe(false);
    expect(validateReportOptions({ ...options, authorText: { ...text, codes: [""] } }).ok).toBe(false);
    expect(validateReportOptions({ ...options, authorText: { ...text, codes: Array(31).fill("EN 13445-3") } }).ok).toBe(false);
    expect(validateReportOptions({ ...options, authorText: { ...text, revisions: Array(31).fill(emptyRevision()) } }).ok).toBe(false);
  });

  it("name every section, without verdict wording", () => {
    expect(Object.keys(reportSectionLabels)).toEqual([...ReportSectionValues]);
    for (const label of Object.values(reportSectionLabels)) {
      expect(label).not.toMatch(/\b(pass|fail|compliant|compliance)\b/i);
    }
  });

  it("refuse an unknown section, a repeated view, an over-long title and no unit system", () => {
    const options = defaultReportOptions("A", "metric-mm");
    expect(validateReportOptions({ ...options, sections: ["verdict"] }).ok).toBe(false);
    expect(validateReportOptions({ ...options, views: ["v", "v"] }).ok).toBe(false);
    const { unitSystem: _, ...noSystem } = options;
    expect(validateReportOptions(noSystem).ok).toBe(false);
    expect(validateReportOptions({ ...options, titleBlock: { ...options.titleBlock, title: "x".repeat(201) } }).ok).toBe(
      false,
    );
  });

  it("accept branding with or without a logo, and only PNG or JPEG logos", () => {
    const logo = { contentType: "image/png", sizeBytes: 10, width: 4, height: 2, updatedAt: "t" };
    expect(validateReportBranding({ companyName: "Acme", logo: null }).ok).toBe(true);
    expect(validateReportBranding({ companyName: "Acme", logo }).ok).toBe(true);
    expect(validateReportBranding({ companyName: "Acme", logo: { ...logo, contentType: "image/svg+xml" } }).ok).toBe(false);
  });
});
