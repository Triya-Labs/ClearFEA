// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry (SPEC 13.3, M19.1): every ribbon command, once. The ribbon is drawn from
// it, and the command search, the keyboard map and the greyed state of what is planned will be
// (M19.2b, M19.10, M19.12a), so they cannot drift apart.
//
// The entries stand in the order of SPEC 13.3: workspace by workspace, and in each group as 13.3
// lists its commands. The ribbon draws a group's entries in this order (M19.2a).

import { RESULT_COMMANDS } from "./results";
import { TOOLS_COMMANDS } from "./tools";
import type { RegistryEntry, Workspace } from "./types";
import { RESULT_DOORS, SETUP_COMMANDS } from "./workbench";

/** The doors to the run's and the report's panels, each after the entry SPEC 13.3 lists before it. */
const DOOR_AFTER: Readonly<Record<string, string>> = { "results.details": "results.statistics", "report.open": "results.export.vtk" };

const RESULTS: readonly RegistryEntry[] = RESULT_COMMANDS.flatMap((entry) => [
  entry,
  ...RESULT_DOORS.filter((door) => DOOR_AFTER[door.id] === entry.id),
]);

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
