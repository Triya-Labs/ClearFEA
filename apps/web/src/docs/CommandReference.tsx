// SPDX-License-Identifier: AGPL-3.0-or-later
// The command reference of the docs page (M24.29, ADR-391): every command the workbench has, by
// workspace, ribbon tab and group, drawn from the command registry as the ribbon and the command
// search are, so that it always lists what this build offers. Each links the section of the guide
// that describes it (commandGuide.ts). A planned command is not listed: the roadmap has them.

import type { RegistryEntry } from "../commands/types";
import { COMMANDS } from "../commands/registry";
import { TOOLS_TAB, WORKSPACES } from "../commands/workspaces";
import { ROADMAP_PLANNED_URL } from "../landing/content";
import { anchorOf, type Chapter, chapterPath } from "./book";
import { COMMANDS_CHAPTER, docsPath } from "./address";
import { COMMAND_GUIDE, commandWords } from "./commandGuide";
import type { Section } from "./search";

/** A command the workbench does today. */
export function built(entry: RegistryEntry): boolean {
  return entry.kind !== "greyed" && entry.planned === null;
}

interface Tab {
  /** "Prepare: Geometry", or "Every workspace: Tools". */
  title: string;
  anchor: string;
  commands: readonly RegistryEntry[];
}

/** The ribbon's tabs in the order of the work, each with its commands in the ribbon's order. */
export const COMMAND_TABS: readonly Tab[] = [
  ...WORKSPACES.flatMap((workspace) =>
    workspace.tabs
      .filter((tab) => tab !== TOOLS_TAB)
      .map((tab) => ({
        title: `${workspace.name}: ${tab.name}`,
        commands: COMMANDS.filter((c) => c.workspace === workspace.id && c.tab === tab.name && built(c)),
      })),
  ),
  { title: `Every workspace: ${TOOLS_TAB.name}`, commands: COMMANDS.filter((c) => c.workspace === "every" && built(c)) },
]
  .filter((tab) => tab.commands.length > 0)
  .map((tab) => ({ ...tab, anchor: anchorOf(tab.title) }));

/** The reference's sections for the search, one for each command. */
export function commandSections(): Section[] {
  return COMMAND_TABS.flatMap((tab) =>
    tab.commands.map((c) => ({
      place: `Command reference › ${tab.title}`,
      title: c.name,
      href: docsPath(COMMAND_GUIDE[c.id] ?? COMMANDS_CHAPTER),
      text: commandWords(c),
    })),
  );
}

/** The heading a command's place names, for the reference's last column. */
function placeTitle(book: readonly Chapter[], place: string): string {
  const [id = "", anchor] = place.split("#");
  const chapter = book.find((c) => c.id === id);
  if (chapter === undefined) return "";
  const heading = anchor === undefined ? undefined : chapter.headings.find((h) => h.anchor === anchor)?.text;
  return heading === undefined ? chapter.title : `${chapter.title}: ${heading}`;
}

export function CommandReference({ book }: { book: readonly Chapter[] }) {
  return (
    <div className="markdown docs-commands">
      <p>
        Every command of the ribbon, by workspace, tab and group, with the section that describes it. A command marked Advanced
        is shown in Advanced mode only (<a href={docsPath("workbench#simple-and-advanced-modes")}>Simple and Advanced modes</a>).
        The command search (<kbd>Ctrl</kbd> <kbd>K</kbd>) finds any of them by name. Commands that are planned and not yet
        available are listed in the{" "}
        <a href={ROADMAP_PLANNED_URL} target="_blank" rel="noopener noreferrer">
          roadmap
        </a>
        .
      </p>
      {COMMAND_TABS.map((tab) => (
        <section key={tab.anchor} aria-labelledby={tab.anchor}>
          <h2 id={tab.anchor}>{tab.title}</h2>
          <div className="markdown-table">
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Command</th>
                  <th>Function</th>
                  <th>Mode</th>
                  <th>Key</th>
                  <th>Described in</th>
                </tr>
              </thead>
              <tbody>
                {tab.commands.map((entry, at) => {
                  const place = COMMAND_GUIDE[entry.id];
                  const Icon = entry.icon;
                  return (
                    <tr key={entry.id}>
                      <td>{tab.commands[at - 1]?.group === entry.group ? "" : entry.group}</td>
                      <th scope="row">
                        {Icon !== null && <Icon size={15} aria-hidden="true" />}
                        {entry.name}
                      </th>
                      <td>{commandWords(entry)}</td>
                      <td>{entry.level === 1 ? "Both" : "Advanced"}</td>
                      <td>{entry.shortcut !== null && <kbd>{entry.shortcut}</kbd>}</td>
                      <td>{place !== undefined && <a href={docsPath(place)}>{placeTitle(book, place)}</a>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p>
        <a href={chapterPath("keyboard-shortcuts")}>Keyboard shortcuts</a> lists the keys that no command of the ribbon has.
      </p>
    </div>
  );
}
