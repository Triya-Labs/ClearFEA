// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry (SPEC 13.3, M19.1): every ribbon command, once. The ribbon is drawn from
// it, and the command search, the keyboard map and the greyed state of what is planned will be
// (M19.2b, M19.10, M19.12a), so they cannot drift apart.

import { RESULT_COMMANDS } from "./results";
import type { RegistryEntry, ResultCommand, WorkbenchCommand } from "./types";
import { WORKBENCH_COMMANDS } from "./workbench";

export const COMMANDS: readonly RegistryEntry[] = [...WORKBENCH_COMMANDS, ...RESULT_COMMANDS];

const BY_ID: ReadonlyMap<string, RegistryEntry> = new Map(COMMANDS.map((entry) => [entry.id, entry]));

/** The entry with this id. An id the registry does not hold is a mistake in the code. */
export function command(id: string): RegistryEntry {
  const entry = BY_ID.get(id);
  if (entry === undefined) throw new Error(`The command registry has no entry "${id}".`);
  return entry;
}

/** True for the entries that read the workbench: the setup, the mesh and the run's start. */
export function needsWorkbench(entries: readonly RegistryEntry[]): entries is readonly WorkbenchCommand[] {
  return entries.every((entry) => entry.needs === "workbench");
}

/** True for the entries that read the run shown and its view. */
export function needsRun(entries: readonly RegistryEntry[]): entries is readonly ResultCommand[] {
  return entries.every((entry) => entry.needs === "run");
}
