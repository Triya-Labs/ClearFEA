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
// packages/spec/report-notes.json every string value, and in docs/USER_GUIDE.md,
// docs/LIMITATIONS.md, docs/ROADMAP.md and CHANGELOG.md every line but the HTML comments.
//
// The start page's Examples and Verification tabs (M19.6b, SPEC 1.6 item 4, 19.6) give numbers and
// never a verdict: their sources' strings, and the tabs drawn with checks that were and were not
// within their tolerance, hold no pass, fail, compliant or the like. Nor does a verification case's
// own page (M21.6, SPEC 19.6): its source's strings and every case's write-up as the page shows it.
//
// Nor does it speak of a closed beta (M22.1a, ADR-323 reading 1): who may get an account is the
// server's `access`, worded by apps/web/src/session/access.ts.
//
// The mesh's quality gate (M20.9a, SPEC 4.3, 4.11, ADR-232) grades the mesh, never the design: the
// web app writes no verdict word in capitals (the report says what the limits found in words about
// the mesh, held by the worker's report tests and E-05), and every sentence of the gate's messages
// that says pass, fail or the like says it of the mesh.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type Example, type MeshQuality, meshGateProblem } from "@clearfea/spec";
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { pageText } from "../src/home/caseTexts";
import { caseSummary } from "../src/home/caseTexts";
import { ExamplesTab, type Library, LibraryDetails, VerificationTab } from "../src/home/Library";
import { SimulationControlPanel } from "../src/setup/RunPanel";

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
  // The run panel's group of the reactions and the load balance (M25.7a).
  /\breactions and balance\b/gi,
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

  // The known limitations page (SPEC 18.6, 19.4; M24.5) is linked from Help as the guide is.
  for (const [what, page] of [
    ["the user guide", "docs/USER_GUIDE.md"],
    ["the known limitations page", "docs/LIMITATIONS.md"],
    // The roadmap and the changelog (SPEC 20.4, 20.5; M24.11) are opened from Help too.
    ["the roadmap", "docs/ROADMAP.md"],
    ["the changelog", "CHANGELOG.md"],
  ] as const) {
    it(`finds none of them in ${what}`, () => {
      const text = readFileSync(join(ROOT, page), "utf8").replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
      const hits = text
        .split("\n")
        .flatMap((line, index) => forbiddenWords(line).map((word) => `${page}:${index + 1}: "${word}" in ${line.trim()}`));
      expect(hits).toEqual([]);
    });
  }
});

describe("no closed beta (M22.1a)", () => {
  // Who may get an account is the server's `access` (SPEC 17.15, ADR-323 reading 1): no screen,
  // refusal text or page of the web app speaks of a closed beta any more.
  const CLOSED_BETA = /closed[\s-]+beta/i;

  it("finds the words in strings and JSX text, not in comments", () => {
    const source = `// the closed beta's site
const a = "ClearFEA is in a closed beta.";
const b = <p>Closed
  beta</p>;`;
    expect(userText(source).filter(({ text }) => CLOSED_BETA.test(text)).map(({ line }) => line)).toEqual([2, 3]);
  });

  it("finds none in any user-facing string of the web app", () => {
    const hits = sources(join(ROOT, "apps/web/src")).flatMap((path) =>
      userText(readFileSync(path, "utf8"), path)
        .filter(({ text }) => CLOSED_BETA.test(text))
        .map(({ line, text }) => `${relative(ROOT, path)}:${line}: ${JSON.stringify(text.trim())}`),
    );
    expect(hits).toEqual([]);
  });
});

/** Verdict words (SPEC 1.6 item 4): whole words, any case. */
const VERDICTS = /\b(pass|passes|passed|passing|fail|fails|failed|failing|compliant|compliance|non-compliant|acceptable|unacceptable|approved|rejected|ok|okay|good|bad)\b/gi;

/** The sources of the Examples and Verification tabs, a visitor's start page and a case's page. */
const TAB_SOURCES = [
  "apps/web/src/home/Library.tsx",
  "apps/web/src/home/VisitorHome.tsx",
  "apps/web/src/home/CasePage.tsx",
  "apps/web/src/home/caseTexts.ts",
  "apps/web/src/home/markdown.tsx",
];

function caseWith(id: string, kind: Example["kind"], ok: boolean): Example {
  return {
    id,
    kind,
    title: `Case ${id}`,
    summary: "A bar pulled at one end.",
    analysis: "linear_static",
    fingerprint: "0".repeat(64),
    projectId: "p",
    simulationId: "s",
    runId: "r",
    estimatedSeconds: 12,
    usedSeconds: 3,
    checks: [{ name: "End displacement", expected: "1.000 mm", found: ok ? "1.001 mm" : "1.300 mm", error: ok ? "+0.10 %" : "+30.00 %", tolerance: "1 %", ok }],
    loadedAt: "2026-12-10T12:00:00.000Z",
    lastFailure: null,
  };
}

describe("no verdict in the Examples and Verification tabs (M19.6b)", () => {
  afterEach(cleanup);

  it("finds the verdict words as whole words", () => {
    expect("Root stress PASS; check failed, compliant".match(VERDICTS)).toEqual(["PASS", "failed", "compliant"]);
    expect("passage, failsafe, okra, Verification".match(VERDICTS)).toBeNull();
  });

  it("finds none in the tabs' strings", () => {
    const hits = TAB_SOURCES.flatMap((file) =>
      userText(readFileSync(join(ROOT, file), "utf8"), file).flatMap(({ line, text }) =>
        (text.match(VERDICTS) ?? []).map((word) => `${file}:${line}: "${word}" in ${JSON.stringify(text.trim())}`),
      ),
    );
    expect(hits).toEqual([]);
  });

  it("finds none in any case's write-up as its page shows it", () => {
    const hits = ["cases", "acceptance"].flatMap((root) =>
      readdirSync(join(ROOT, "verification", root)).flatMap((folder) => {
        const file = join(ROOT, "verification", root, folder, "reference.md");
        return pageText(readFileSync(file, "utf8"))
          .split("\n")
          .flatMap((text) => (text.match(VERDICTS) ?? []).map((word) => `${relative(ROOT, file)}: "${word}" in ${JSON.stringify(text.slice(0, 160))}`));
      }),
    );
    expect(hits).toEqual([]);
  });

  // The words on a case's card and page (M25.12): what it is, never what it proves.
  it("finds neither a verdict nor a money word in any case's summary", () => {
    const hits = ["cases", "acceptance"].flatMap((root) =>
      readdirSync(join(ROOT, "verification", root)).flatMap((folder) => {
        const text = caseSummary(/^(V-\d+|[A-Z])-/.exec(folder)?.[1] ?? "") ?? "";
        return [...(text.match(VERDICTS) ?? []), ...forbiddenWords(text)].map((word) => `${root}/${folder}: "${word}" in ${JSON.stringify(text)}`);
      }),
    );
    expect(hits).toEqual([]);
  });

  it("finds none on the tabs drawn with checks within and outside their tolerance", () => {
    const library: Library = {
      kind: "ok",
      examples: [caseWith("plate", "example", true), caseWith("V-01", "verification", true), caseWith("V-02", "verification", false)],
    };
    const props = { library, selectedId: null, onSelect: () => {}, onOpen: () => {} };
    for (const drawn of [
      createElement(ExamplesTab, props),
      createElement(VerificationTab, { library }),
      ...library.examples.map((example) => createElement(LibraryDetails, { example, onOpen: () => {} })),
    ]) {
      const { container } = render(drawn);
      expect(container.textContent).toContain("Linear static");
      expect(container.textContent?.match(VERDICTS) ?? []).toEqual([]);
      cleanup();
    }
  });
});

describe("the mesh's quality gate grades the mesh, never the design (M20.9a)", () => {
  afterEach(cleanup);

  const quality = (verdict: "warn" | "fail"): MeshQuality => ({
    shapeMin: 0.2,
    shapeMean: 0.7,
    shapeHistogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    jacobianMin: 0.9,
    gate: {
      verdict,
      failedElements: verdict === "fail" ? 1 : 0,
      warnedElements: 1,
      rules: [
        { id: "jacobian_fail", level: "fail", unit: "elements", label: "Jacobian ratio 0 or less, or below 0.025", count: verdict === "fail" ? 1 : 0 },
        { id: "min_angle_warn", level: "warn", unit: "elements", label: "Smallest face angle below 5 degrees", count: 1 },
      ],
    },
  });

  it("writes no verdict word in capitals anywhere in the web app", () => {
    const hits = sources(join(ROOT, "apps/web/src")).flatMap((file) =>
      userText(readFileSync(file, "utf8"), file).flatMap(({ line, text }) =>
        (text.match(/\b(PASS|PASSED|WARN|FAIL|FAILED|OK)\b/g) ?? []).map((word) => `${relative(ROOT, file)}:${line}: "${word}"`),
      ),
    );
    expect(hits).toEqual([]);
  });

  it("says pass or fail in its messages only of the mesh", () => {
    // One warned element of 100 is above the share a run takes without asking (M20.35), so both messages are written.
    for (const message of [meshGateProblem(quality("fail"), 100, false), meshGateProblem(quality("warn"), 100, false)]) {
      expect(message).not.toBeNull();
      for (const sentence of (message ?? "").split(/(?<=\.) /)) {
        if (VERDICTS.test(sentence)) expect(sentence).toMatch(/^The mesh\b/);
        VERDICTS.lastIndex = 0;
      }
    }
  });

  for (const [held, needed] of [
    ["mesh", true],
    ["body", true],
    ["none", false],
  ] as const) it(`finds no verdict word in the warnings beside the Run button${held === "body" ? ", held by one body" : needed ? "" : ", where Run does not ask to accept them"}`, () => {
    const { container } = render(
      createElement(SimulationControlPanel, {
        currentSpec: {
          version: 1,
          analysis: "linear_static",
          geometryId: "g1",
          materials: [],
          bodies: [],
          supports: [],
          loads: [],
          mesh: { size: { value: 5, unit: "mm" } },
        } as unknown as Parameters<typeof SimulationControlPanel>[0]["currentSpec"],
        meshName: "Mesh 1",
        hasRun: false,
        solving: false,
        blockers: [],
        meshWarnings: {
          rows: quality("warn").gate?.rules.filter((r) => r.count > 0) ?? [],
          warned: held === "mesh" ? 12 : 1,
          elements: 4000,
          held:
            held === "mesh"
              ? { mesh: true, bodies: [], bodiesUnknown: false }
              : held === "body"
                ? { mesh: false, bodies: [{ tag: 2, warned: 1, elements: 10 }], bodiesUnknown: false }
                : null,
          bodies: [
            { tag: 1, warned: held === "mesh" ? 12 : 0, elements: 3990 },
            { tag: 2, warned: held === "body" ? 1 : 0, elements: 10 },
          ],
          labels: new Map([
            [1, "Block"],
            [2, "Pad"],
          ]),
          acknowledged: false,
        },
        onOpen: () => {},
        estimate: { kind: "none" },
        solver: "pastix",
        meshOrder: 2,
        onSolverChange: () => {},
        requesting: false,
        onRun: () => {},
      }),
    );
    expect(container.textContent).toContain("Smallest face angle below 5 degrees: 1 element");
    // Behind the Warnings row's ? mark since M25.6; the dialog at Run asks for them where the run waits.
    expect(container.textContent).toContain(needed ? "so Run asks you to accept them" : "so Run does not ask you to accept them");
    expect(container.textContent?.match(VERDICTS) ?? []).toEqual([]);
  });
});
