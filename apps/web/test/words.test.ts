// SPDX-License-Identifier: AGPL-3.0-or-later
// The word check (M18.4, SPEC 15.4, ADR-169): usage is solver time, so nothing a user reads in
// the web app, the report notes or the user guide may speak of money. It fails on the words
// credit, wallet, balance, cost, price, rate and charge (whole words, any case, with their plural
// and past forms) outside the short allow-list of engineering uses below.
//
// What is read: in apps/web/src (not tests, not generated code), every string literal, template
// literal and JSX text, through the TypeScript parser, so comments and names in code are not
// words a user reads. A string written as a lowercase token without spaces (an id, a path, a CSS
// class, such as "costs" or "/api/admin/costs") is code, not text, and is skipped. In
// packages/spec/report-notes.json every string value, and in docs/USER_GUIDE.md every line but
// the HTML comments.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");

const WORDS = /\b(credits?|credited|wallets?|balances?|costs?|costing|prices?|priced|pricing|rates?|charges?|charged|charging)\b/gi;

/**
 * Engineering uses of the words, each a phrase that is allowed wherever it stands. A hit is
 * allowed when one of these phrases contains it.
 */
const ALLOWED = [
  /\bheat balance\b/gi,
  /\bload balance\b/gi,
  /\bout[ -]of[ -]balance\b/gi,
  /\bbalance check\b/gi,
  /\b(reaction|force|moment) balance\b/gi,
  /\bbalance of (loads|forces|moments|heat)\b/gi,
  /\bbalance against the applied loads\b/gi,
  /\b(strain|heating|cooling|flow|frame|sample|refresh) rates?\b/gi,
  /\brate of (heat|change)\b/gi,
];

/** The forbidden words in `text`, less those inside an allowed phrase. */
function forbiddenWords(text: string): string[] {
  const allowed: [number, number][] = [];
  for (const phrase of ALLOWED) {
    for (const match of text.matchAll(phrase)) allowed.push([match.index, match.index + match[0].length]);
  }
  const found: string[] = [];
  for (const match of text.matchAll(WORDS)) {
    const at = match.index;
    if (!allowed.some(([from, to]) => at >= from && at + match[0].length <= to)) found.push(match[0]);
  }
  return found;
}

/** Strings of a TypeScript or TSX source that a user may read, with their line. */
function userText(source: string, name = "file.tsx"): { line: number; text: string }[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: { line: number; text: string }[] = [];
  const add = (node: ts.Node, text: string) => {
    if (text.trim() === "" || /^[a-z0-9_./:?=&#@-]+$/.test(text)) return;
    found.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text });
  };
  const visit = (node: ts.Node) => {
    // Module names and literal types are code.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isLiteralTypeNode(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text);
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) add(node, node.text);
    else if (ts.isJsxText(node)) add(node, node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("the word check (M18.4)", () => {
  it("finds the words as whole words and lets the engineering phrases through", () => {
    expect(forbiddenWords("The run cost 3 credits; Charged daily at a rate.")).toEqual(["cost", "credits", "Charged", "rate"]);
    expect(forbiddenWords("the heat balance, out of balance, the strain rate and a balance check")).toEqual([]);
    expect(forbiddenWords("accurate, rated, decostruct, imbalance, discharge, separate")).toEqual([]);
    expect(forbiddenWords("Balance")).toEqual(["Balance"]);
  });

  it("reads strings and JSX text, not comments, names or code tokens", () => {
    const source = `// what it would cost
const costs = 1;
const id = "costs";
import x from "./costs";
const t = \`\${costs} credits\`;
const u = \`/api/costs/\${id}\`;
const e = <p className="wallet">Your wallet</p>;`;
    expect(userText(source).map((s) => s.text.trim())).toEqual(["credits", "Your wallet"]);
  });

  it("finds none of them in the web app's strings", () => {
    const hits = sources(join(ROOT, "apps/web/src")).flatMap((path) =>
      userText(readFileSync(path, "utf8"), path).flatMap(({ line, text }) =>
        forbiddenWords(text).map((word) => `${relative(ROOT, path)}:${line}: "${word}" in ${JSON.stringify(text.trim())}`),
      ),
    );
    expect(hits).toEqual([]);
  });

  it("finds none of them in the report notes", () => {
    const notes = JSON.parse(readFileSync(join(ROOT, "packages/spec/report-notes.json"), "utf8")) as unknown;
    const hits = strings(notes).flatMap((text) => forbiddenWords(text).map((word) => `"${word}" in ${JSON.stringify(text)}`));
    expect(hits).toEqual([]);
  });

  it("finds none of them in the user guide", () => {
    const guide = readFileSync(join(ROOT, "docs/USER_GUIDE.md"), "utf8").replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
    const hits = guide
      .split("\n")
      .flatMap((text, index) => forbiddenWords(text).map((word) => `docs/USER_GUIDE.md:${index + 1}: "${word}" in ${text.trim()}`));
    expect(hits).toEqual([]);
  });
});
