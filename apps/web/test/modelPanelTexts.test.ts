// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Model workspace's panels became a Details grid in M25.5 (ADR-348): names and values in
// the pane, each explanation behind its row's ? mark, in a folded group or in a dialog. Nothing
// they said was to be lost on the way. `records/model-panel-texts.txt` is every text of three
// words or more that the panels' sources held before the move, one to a line; this test fails
// when one of them is no longer in those sources, word for word. A text that is taken out or
// reworded on purpose is taken out of the record in the same pull request, which says why.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const FILES = [
  "src/setup/ItemPanels.tsx",
  "src/setup/BondPanels.tsx",
  "src/setup/CoordinatePanels.tsx",
  "src/setup/LoadCasesPanel.tsx",
  "src/setup/MaterialLibrary.tsx",
  "src/setup/PropertyTableField.tsx",
  "src/setup/PropertyGraph.tsx",
  "src/workbench/SimulationPanels.tsx",
];

/** Every text a source file holds: its strings, the fixed parts of its templates and the text of its markup. */
function texts(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return;
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      node.kind === ts.SyntaxKind.TemplateHead ||
      node.kind === ts.SyntaxKind.TemplateMiddle ||
      node.kind === ts.SyntaxKind.TemplateTail ||
      ts.isJsxText(node)
    ) {
      found.push((node as ts.LiteralLikeNode).text.replace(/\s+/g, " ").trim());
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

it("keeps every text the Model panels printed before they became a Details grid (M25.5)", () => {
  const record = readFileSync(join(root, "test/records/model-panel-texts.txt"), "utf8").split("\n").filter((line) => line !== "");
  expect(record.length).toBeGreaterThan(200);
  const now = FILES.flatMap(texts).join("\n");
  expect(record.filter((text) => !now.includes(text))).toEqual([]);
});
