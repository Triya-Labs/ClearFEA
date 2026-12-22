// SPDX-License-Identifier: AGPL-3.0-or-later
// The docs page's command reference (SPEC 18.6; M24.29, ADR-391): every command the workbench does
// today is listed once, says what it does and names the section of the guide that describes it, and
// that section is there. A command added to the registry fails here until the guide describes it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS } from "../src/commands/registry";
import { bookOf } from "../src/docs/book";
import { built, COMMAND_TABS, commandSections } from "../src/docs/CommandReference";
import { COMMAND_GUIDE, commandWords } from "../src/docs/commandGuide";

const docs = (name: string) => readFileSync(join(import.meta.dirname, "../../../docs", name), "utf8");
const book = bookOf(docs("USER_GUIDE.md"), docs("LIMITATIONS.md"));
const commands = COMMANDS.filter(built);

describe("the command reference", () => {
  it("lists every command built, once, and none that is only planned", () => {
    const listed = COMMAND_TABS.flatMap((tab) => tab.commands.map((c) => c.id)).sort();
    expect(listed).toEqual(commands.map((c) => c.id).sort());
    expect(COMMANDS.length).toBeGreaterThan(commands.length);
  });

  it("names a section of the guide for every command, and holds no command that is gone", () => {
    expect(Object.keys(COMMAND_GUIDE).sort()).toEqual(commands.map((c) => c.id).sort());
    for (const [id, place] of Object.entries(COMMAND_GUIDE)) {
      const [name, anchor] = place.split("#");
      const chapter = book.find((c) => c.id === name);
      expect(chapter, `${id}: ${place}`).toBeDefined();
      if (anchor !== undefined) expect(chapter?.headings.map((h) => h.anchor), `${id}: ${place}`).toContain(anchor);
    }
  });

  it("says what every command does", () => {
    for (const command of commands) expect(commandWords(command).length, command.id).toBeGreaterThan(5);
  });

  it("gives the search a section for each command", () => {
    const found = commandSections().find((s) => s.title === "Cylindrical");
    expect(found?.href).toBe("/app/docs/supports#cylindrical");
    expect(commandSections()).toHaveLength(commands.length);
  });
});
