// SPDX-License-Identifier: AGPL-3.0-or-later
// The Markdown of a verification case's write-up (M21.6, ADR-301): the blocks and the pieces of a
// line that its reference.md uses, every write-up read whole, and nothing in a text reaching the
// page as markup or script.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type Block, blocksOf, cellsOf, inlineOf, Markdown, safeHref } from "../src/home/markdown";

const ROOT = join(__dirname, "../../..");

afterEach(cleanup);

describe("a write-up's blocks", () => {
  it("reads headings, paragraphs joined over their lines, and both kinds of code block", () => {
    const text = [
      "# Title",
      "",
      "## Model",
      "A paragraph",
      "over two lines.",
      "",
      "```",
      "u(r) = p a² r / (E (b² − a²))",
      "  kept as written",
      "```",
      "",
      "    σr(r) = A − B / r²",
      "      σθ(r) = A + B / r²",
      "",
      "<!-- a note for the file's writers -->",
      "After.",
    ].join("\n");
    expect(blocksOf(text)).toEqual<Block[]>([
      { kind: "heading", level: 1, text: "Title" },
      { kind: "heading", level: 2, text: "Model" },
      { kind: "paragraph", text: "A paragraph over two lines." },
      { kind: "code", text: "u(r) = p a² r / (E (b² − a²))\n  kept as written" },
      { kind: "code", text: "σr(r) = A − B / r²\n  σθ(r) = A + B / r²" },
      { kind: "paragraph", text: "After." },
    ]);
  });

  it("reads lists, a nested list under its item and a line that carries an item on", () => {
    const text = ["- one", "  carried on", "  - under one", "- two", "", "- three", "", "1. first", "2. second"].join(
      "\n",
    );
    expect(blocksOf(text)).toEqual<Block[]>([
      {
        kind: "list",
        ordered: false,
        items: [
          {
            text: "one carried on",
            children: [{ kind: "list", ordered: false, items: [{ text: "under one", children: [] }] }],
          },
          { text: "two", children: [] },
          { text: "three", children: [] },
        ],
      },
      {
        kind: "list",
        ordered: true,
        items: [
          { text: "first", children: [] },
          { text: "second", children: [] },
        ],
      },
    ]);
  });

  it("reads a table, marks the columns of numbers, and keeps a bar written inside a cell", () => {
    const text = [
      "| r (mm) | σθ (MPa) | Where |",
      "| ---: | :--- | --- |",
      "| 50 | 130.67 (+0.4 %) | inner \\| bore |",
      "| 100 | −1.2e3 | outer |",
    ].join("\n");
    expect(blocksOf(text)).toEqual<Block[]>([
      {
        kind: "table",
        head: ["r (mm)", "σθ (MPa)", "Where"],
        rows: [
          ["50", "130.67 (+0.4 %)", "inner | bore"],
          ["100", "−1.2e3", "outer"],
        ],
        numeric: [true, true, false],
      },
    ]);
    expect(cellsOf("|  | Mesh 1 |")).toEqual(["", "Mesh 1"]);
  });

  it("reads every case's write-up, each with its sections and its convergence table", () => {
    const folders = ["cases", "acceptance"].flatMap((root) =>
      readdirSync(join(ROOT, "verification", root)).map((name) => join(ROOT, "verification", root, name)),
    );
    const pages = folders.filter((folder) => readdirSync(folder).includes("reference.md"));
    expect(pages.length).toBeGreaterThanOrEqual(53);
    for (const folder of pages) {
      const blocks = blocksOf(readFileSync(join(folder, "reference.md"), "utf8"));
      const headings = blocks.filter((b) => b.kind === "heading").map((b) => b.text);
      expect(headings, folder).toContain("Convergence");
      // No line of a table is read as a paragraph, so every table is drawn as one.
      for (const block of blocks) {
        if (block.kind === "paragraph") expect(block.text.startsWith("|"), `${folder}: ${block.text}`).toBe(false);
        if (block.kind === "table") {
          for (const row of block.rows) expect(row.length, `${folder}: ${row.join(" | ")}`).toBe(block.head.length);
        }
      }
    }
  });
});

describe("the pieces of a line", () => {
  it("reads code, bold, italic, links and bare https addresses", () => {
    expect(
      inlineOf("See `*TRANSFORM`, **held** and *Theory of Elasticity* [NAFEMS](https://www.nafems.org) or https://doi.org/10.1/x."),
    ).toEqual([
      { kind: "text", text: "See " },
      { kind: "code", text: "*TRANSFORM" },
      { kind: "text", text: ", " },
      { kind: "strong", children: [{ kind: "text", text: "held" }] },
      { kind: "text", text: " and " },
      { kind: "em", children: [{ kind: "text", text: "Theory of Elasticity" }] },
      { kind: "text", text: " " },
      { kind: "link", href: "https://www.nafems.org/", children: [{ kind: "text", text: "NAFEMS" }] },
      { kind: "text", text: " or " },
      { kind: "link", href: "https://doi.org/10.1/x", children: [{ kind: "text", text: "https://doi.org/10.1/x" }] },
      { kind: "text", text: "." },
    ]);
    // A product of two quantities is not italic: a star with a space after it starts nothing.
    expect(inlineOf("E * α * ΔT")).toEqual([{ kind: "text", text: "E * α * ΔT" }]);
  });

  it("opens only https addresses", () => {
    expect(safeHref("https://example.org/a?b=1")).toBe("https://example.org/a?b=1");
    for (const target of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://example.org",
      "../hand_checks.md",
      "/app",
      "//example.org",
      "",
    ]) {
      expect(safeHref(target), target).toBeNull();
    }
  });
});

describe("a write-up drawn", () => {
  it("draws its own elements, never the text's markup, and a link only to an https address", () => {
    const { container } = render(
      <Markdown
        shift={1}
        text={[
          "# Heading <b>bold</b>",
          "",
          'A <script>alert("x")</script> and <img src=x onerror=alert(1)>.',
          "",
          "[run](javascript:void) [file](hand_checks.md) [site](https://example.org)",
          "",
          "|  | Mesh 1 |",
          "| --- | --- |",
          "| Nodes | 19766 |",
        ].join("\n")}
      />,
    );
    expect(container.querySelector("script, img, b")).toBeNull();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Heading <b>bold</b>");
    expect(container.textContent).toContain('<script>alert("x")</script>');
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://example.org/"]);
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(container.textContent).toContain("run file site");
    // A table whose first heading is empty heads its rows with their first cells.
    expect(screen.getByRole("rowheader", { name: "Nodes" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "19766" }).className).toBe("home-number");
  });
});
