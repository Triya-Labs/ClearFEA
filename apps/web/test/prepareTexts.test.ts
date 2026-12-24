// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare panels' texts (M25.4, ADR-348 item 2). The panels were drawn again as rows under
// folding groups, and nothing they said was to be lost: records/prepare-texts.txt lists the prose
// their source files held before (JSX text and the fixed parts of every string of three words or
// more, file by file), and this test holds each still to be there, word for word. A text that
// became a row's name and value is named below with what holds it now. The second test holds
// how a text is drawn: a panel of the task has no paragraph of its own, so its words are a row,
// a row's, group's or card's ? mark, or a notice of the shared controls.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const SRC = join(__dirname, "../src");
const OWNED = [
  ...readdirSync(join(SRC, "geometry"))
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => `geometry/${name}`),
  "setup/MeshPanel.tsx",
  "setup/MeshSettingsFields.tsx",
  "setup/MeshControlPanels.tsx",
  "setup/BodyPanels.tsx",
  "setup/EstimateCard.tsx",
  "layout/InspectPanels.tsx",
  "layout/MeshQualityPanels.tsx",
  "layout/MeshExport.tsx",
];

/** Texts that are a row now: its name, and its value beside it. */
const NOW_A_ROW: Record<string, string[]> = {
  "The import used:": ['name="The import used"'],
  "The import used no healing options.": ['name="The import used"', '"no healing options."'],
  "Healing options of the upload:": ['name="Healing options of the upload"'],
  ". Deleting it leaves them on the": ["Deleting it leaves them on the"],
  // The link's own name; the ? mark beside Format is named "Help on Format".
  "the mesh file's format": ['help="meshExport"'],
};

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

function fragments(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const add = (text: string) => {
    const t = plain(text);
    if (t.split(" ").length >= 3) out.push(t);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node.text);
    else if (ts.isTemplateExpression(node)) {
      add(node.head.text);
      for (const span of node.templateSpans) add(span.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

it("keeps every text the Prepare panels held, word for word", () => {
  const sources = OWNED.map((name) => readFileSync(join(SRC, name), "utf8"));
  const whole = plain(sources.join("\n"));
  const held = new Set(sources.flatMap((source, i) => fragments(OWNED[i] ?? "", source)));
  const record = readFileSync(join(__dirname, "records/prepare-texts.txt"), "utf8")
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("# "));
  expect(record.length).toBeGreaterThan(400);
  const lost = record.filter((text) => {
    const row = NOW_A_ROW[text];
    if (row !== undefined) return !row.every((part) => whole.includes(part));
    return !held.has(text) && !whole.includes(text);
  });
  expect(lost).toEqual([]);
});

it("draws no paragraph of its own in a panel of the task", () => {
  // The dock's tabs (the frame's, M25.8), the run's estimate card (the Solver panel's, M25.6) and
  // the scaled setup's list, which is inside a folded group. The question before a simulation on a
  // part that intersects itself is a dialog, drawn as the one at Run (M22.38).
  const ELSEWHERE: Record<string, number> = { "geometry/AcceptFinding.tsx": 3, "layout/MeshQualityPanels.tsx": 9, "setup/EstimateCard.tsx": 2, "geometry/PreparationPanels.tsx": 5 };
  for (const name of OWNED) {
    const source = readFileSync(join(SRC, name), "utf8");
    expect(source.match(/<p[\s>]/g)?.length ?? 0, name).toBe(ELSEWHERE[name] ?? 0);
    expect(source, name).not.toMatch(/from "\.\.?\/(setup\/)?fields"/);
    if (ELSEWHERE[name] === undefined) expect(source, name).not.toMatch(/className="(field-hint|panel-hint|setup-note)"/);
  }
});
