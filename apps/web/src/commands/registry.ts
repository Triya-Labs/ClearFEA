// SPDX-License-Identifier: AGPL-3.0-or-later
// The command registry (SPEC 13.3, M19.1): every ribbon command, once. The ribbon, the greyed
// state of what is planned (M19.2b), the keyboard map (M19.12a) and the command search (M19.10,
// commands/search.ts) are all drawn from it, so they cannot drift apart.
//
// The entries stand in the order of SPEC 13.3: workspace by workspace, and in each group as 13.3
// lists its commands. The ribbon draws a group's entries in this order (M19.2a). Since M19.2b it
// holds every command of 13.3, those the workbench does not do yet greyed (ADR-178).

//
// COMMANDS is the catalogue of 13.3, which every server has. A command that exists only where a
// capability of the site turns it on (SPEC 17.15) is not in it: `commandsNow` adds each in its
// place once the site's answer says so, and the ribbon, the menus and the search read that. Today
// that is Publish alone (SPEC 14.4; M22.5b, ADR-344).

import type { Capabilities } from "@clearfea/spec";
import { capabilitiesNow } from "../api/capabilities";
import { RESULTS } from "./results";
import { TOOLS_COMMANDS } from "./tools";
import type { RegistryEntry, Workspace } from "./types";
import { RESULT_DOORS, SETUP_COMMANDS } from "./workbench";

export const COMMANDS: readonly RegistryEntry[] = [...SETUP_COMMANDS, ...RESULTS, ...TOOLS_COMMANDS];

/**
 * The commands a capability turns on, each with the entry of the catalogue it is drawn after.
 * Publish follows Share link in Results / Export (ADR-323 reading 8).
 */
export const CAPABILITY_COMMANDS: readonly { capability: "publish"; after: string; entry: RegistryEntry }[] = [
  { capability: "publish", after: "results.share", entry: RESULT_DOORS.publish },
];

function withCapabilities(offered: Capabilities | null): readonly RegistryEntry[] {
  const on = CAPABILITY_COMMANDS.filter(({ capability }) => offered?.[capability] === true);
  if (on.length === 0) return COMMANDS;
  return COMMANDS.flatMap((entry) => [entry, ...on.filter(({ after }) => after === entry.id).map((added) => added.entry)]);
}

let listed: { offered: Capabilities | null; commands: readonly RegistryEntry[] } = { offered: null, commands: COMMANDS };

/**
 * The commands of this site, now: the catalogue, and after the site's capabilities have answered
 * (`capabilitiesNow`) each command they turn on, in its place. Until then, and on a server that
 * turns none on, it is COMMANDS itself.
 */
export function commandsNow(): readonly RegistryEntry[] {
  const offered = capabilitiesNow();
  if (listed.offered !== offered) listed = { offered, commands: withCapabilities(offered) };
  return listed.commands;
}

const BY_ID: ReadonlyMap<string, RegistryEntry> = new Map(
  [...COMMANDS, ...CAPABILITY_COMMANDS.map(({ entry }) => entry)].map((entry) => [entry.id, entry]),
);

/** The entry with this id. An id the registry does not hold is a mistake in the code. */
export function command(id: string): RegistryEntry {
  const entry = BY_ID.get(id);
  if (entry === undefined) throw new Error(`The command registry has no entry "${id}".`);
  return entry;
}

/** The entries a workspace's ribbon draws in a group of a tab, in the registry's order. */
export function entriesOf(workspace: Workspace, tab: string, group: string): readonly RegistryEntry[] {
  return commandsNow().filter(
    (entry) => (entry.workspace === workspace || entry.workspace === "every") && entry.tab === tab && entry.group === group,
  );
}
