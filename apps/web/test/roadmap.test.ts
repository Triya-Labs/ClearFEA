// SPDX-License-Identifier: AGPL-3.0-or-later
// The roadmap (SPEC 20.4, 20.5; M24.11, ADR-380): `docs/ROADMAP.md`, opened from Help and from a
// planned command chosen in the command search. Its table of planned commands is the command
// registry's planned entries, row for row and in the registry's order, so a planned command added,
// built or moved to another block changes the page in the same pull request. Its Phase 1 list is
// SPEC 20.4's eight lines, each with one of the three states 20.4 names.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS } from "../src/commands/registry";
import { placeName } from "../src/commands/search";

const ROOT = join(__dirname, "../../..");
const ROADMAP = readFileSync(join(ROOT, "docs/ROADMAP.md"), "utf8");

/** The rows of the table under a heading of the page, each as its cells, the header and its rule left out. */
function table(heading: string): string[][] {
  const lines = ROADMAP.split("\n");
  const start = lines.indexOf(`## ${heading}`);
  expect(start, `the heading "## ${heading}"`).toBeGreaterThanOrEqual(0);
  const rows: string[][] = [];
  let seen = false;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (!line.startsWith("|")) {
      if (seen) break;
      continue;
    }
    seen = true;
    rows.push(
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
  }
  return rows.slice(2);
}

describe("the roadmap's planned commands", () => {
  it("are the registry's planned entries, with their places and blocks, in its order", () => {
    const registry = COMMANDS.filter((entry) => entry.planned !== null).map((entry) => [entry.name, placeName(entry), entry.planned]);
    expect(registry.length).toBeGreaterThan(0);
    expect(table("Planned commands")).toEqual(registry);
  });

  it("are listed under the heading the command search opens", () => {
    // GitHub's anchor of "## Planned commands", which ROADMAP_PLANNED_URL names.
    expect(ROADMAP).toContain("\n## Planned commands\n");
  });

  it("name every block they use in the list of how blocks are named", () => {
    const blocks = new Set(COMMANDS.flatMap((entry) => (entry.planned === null ? [] : [entry.planned])));
    for (const block of blocks) expect(ROADMAP, block).toContain(`**${block}**`);
  });
});

describe("the roadmap's Phase 1 list", () => {
  it("has SPEC 20.4's eight lines in order, each marked not started, in progress or shipped", () => {
    const rows = table("Phase 1");
    expect(rows.map((row) => row[0])).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    for (const row of rows) expect(["Not started", "In progress", "Shipped"], row.join(" | ")).toContain(row[2]);
  });

  it("marks every block of the order of work with a state", () => {
    const rows = table("The order of work after launch");
    expect(rows.map((row) => row[0])).toEqual(["0", "1", "2", "3", "4", "5", "6"]);
    for (const row of rows) expect(["Not started", "In progress", "Shipped"], row.join(" | ")).toContain(row[3]);
  });
});
