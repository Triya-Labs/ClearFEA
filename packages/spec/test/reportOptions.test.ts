// SPDX-License-Identifier: AGPL-3.0-or-later
// Report options (M7.1, ADR-074): defaults, printing order and the schema's limits; the sections
// in the author's order and the author's own text (M21.12, ADR-305).
import { describe, expect, it } from "vitest";
import { ReportSectionValues, validateReportBranding, validateReportOptions } from "../src/generated/report";
import {
  authorTextOf,
  chosenInOrder,
  defaultReportOptions,
  emptyAuthorText,
  emptyRevision,
  moveSection,
  reportSectionLabels,
  sectionList,
  storedReportOptions,
} from "../src/reportOptions";

describe("report options", () => {
  it("start with every section, no views, the simulation's name as the title and the given unit system", () => {
    const options = defaultReportOptions("Bracket", "us-in");
    expect(options.sections).toEqual([...ReportSectionValues]);
    expect(options.views).toEqual([]);
    expect(options.titleBlock.title).toBe("Bracket");
    expect(options.unitSystem).toBe("us-in");
    expect(validateReportOptions(options).ok).toBe(true);
  });

  it("keep a long simulation name within the title's limit", () => {
    expect(validateReportOptions(defaultReportOptions("x".repeat(300), "metric-mm")).ok).toBe(true);
  });

  it("keep the sections in the order given, each once, and the views' order", () => {
    const options = { ...defaultReportOptions("A", "metric-mm"), sections: ["warnings", "project", "mesh", "project"] as const, views: ["b", "a"] };
    const stored = storedReportOptions({ ...options, sections: [...options.sections] });
    expect(stored.sections).toEqual(["warnings", "project", "mesh"]);
    expect(stored.views).toEqual(["b", "a"]);
  });

  it("list every section in SPEC 12.2's order by default, with no author text", () => {
    const options = defaultReportOptions("A", "metric-mm");
    expect(options.sections.slice(0, 5)).toEqual(["project", "revisions", "scope", "assumptions", "codes"]);
    expect(options.sections.slice(-2)).toEqual(["conclusion", "appendix"]);
    expect(options.authorText).toEqual(emptyAuthorText());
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
      "project",
      "revisions",
      "scope",
      "assumptions",
      "codes",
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
    expect(moved.slice(0, 2)).toEqual(["warnings", "project"]);
    expect(moved).toHaveLength(ReportSectionValues.length);
    expect(new Set(moved).size).toBe(ReportSectionValues.length);
    expect(sectionList([])).toEqual([...ReportSectionValues]);
  });

  it("move a section up or down among them all, and store the chosen ones in that order", () => {
    const list = sectionList(defaultReportOptions("A", "si").sections);
    const down = moveSection(list, 0, 1);
    expect(down.slice(0, 2)).toEqual(["revisions", "project"]);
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
