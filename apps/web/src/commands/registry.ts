// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry (SPEC 13.3, M19.1): every ribbon command, once. The ribbon, the greyed
// state of what is planned (M19.2b), the keyboard map (M19.12a) and the command search (M19.10,
// commands/search.ts) are all drawn from it, so they cannot drift apart.
//
// The entries stand in the order of SPEC 13.3: workspace by workspace, and in each group as 13.3
// lists its commands. The ribbon draws a group's entries in this order (M19.2a). Since M19.2b it
// holds every command of 13.3, those the workbench does not do yet greyed (ADR-178).

import { RESULTS } from "./results";
import { TOOLS_COMMANDS } from "./tools";
import type { RegistryEntry, Workspace } from "./types";
import { SETUP_COMMANDS } from "./workbench";

export const COMMANDS: readonly RegistryEntry[] = [...SETUP_COMMANDS, ...RESULTS, ...TOOLS_COMMANDS];

const BY_ID: ReadonlyMap<string, RegistryEntry> = new Map(COMMANDS.map((entry) => [entry.id, entry]));

/** The entry with this id. An id the registry does not hold is a mistake in the code. */
export function command(id: string): RegistryEntry {
  const entry = BY_ID.get(id);
  if (entry === undefined) throw new Error(`The command registry has no entry "${id}".`);
  return entry;
}

/** The entries a workspace's ribbon draws in a group of a tab, in the registry's order. */
export function entriesOf(workspace: Workspace, tab: string, group: string): readonly RegistryEntry[] {
  return COMMANDS.filter(
    (entry) => (entry.workspace === workspace || entry.workspace === "every") && entry.tab === tab && entry.group === group,
  );
}
