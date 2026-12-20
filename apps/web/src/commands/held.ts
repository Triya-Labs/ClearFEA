// SPDX-License-Identifier: AGPL-3.0-or-later
// How a command looks for an account held to reading (SPEC 17.14, 17.15; M22.2, ADR-339): a
// command that itself adds to the setup or starts something is greyed, with the words of the line
// under the title bar as its reason (ADR-323 reading 4). A command that only opens a panel, shows
// something or saves a file stays as it is: the account may read, and the panel it opens greys
// its own fields. The ribbon, the title bar's menus, the keys and the command search all read a
// command's state here, so none of them starts what another greys.

import type { CommandEntry, CommandState } from "./types";

/**
 * The commands that change the setup or queue a job themselves. Every action of the registry is
 * either here or only opens, shows or saves a file; `commandRegistry.test.tsx` holds a new one to
 * the choice.
 */
export const WRITING_COMMANDS: ReadonlySet<string> = new Set([
  "geometry.selection",
  "geometry.cadnames",
  "mesh.generate",
  "mesh.size.bodies",
  "mesh.size.faces",
  "mesh.size.edges",
  "mesh.size.vertex",
  "mesh.size.divisions",
  "mesh.size.sphere",
  "mesh.size.box",
  "mesh.size.gap",
  "mesh.method",
  "mesh.source",
  "materials.new",
  "supports.fixed",
  "supports.displacement",
  "supports.frictionless",
  "supports.symmetry",
  "supports.elastic",
  "supports.cylindrical",
  "loads.force",
  "loads.pressure",
  "loads.remote",
  "loads.hydrostatic",
  "loads.bearing",
  "loads.line",
  "loads.pressure_formula",
  "loads.gravity",
  "loads.acceleration",
  "loads.centrifugal",
  "loads.temperature",
  "loads.fixed_temperature",
  "loads.convection",
  "loads.heat_flux",
  "loads.heat_flow",
  "loads.heat_generation",
  "loads.radiation",
  "solve.run",
  "solve.cancel",
  "tools.new",
  "tools.duplicate",
]);

/** The reason a context greys its writing commands with, or null where the account is not held. */
function heldIn(context: unknown): string | null {
  const held = (context as { held?: string | null } | null)?.held;
  return typeof held === "string" ? held : null;
}

/**
 * An entry's state in its context: what the entry itself says, and over it, for an account held
 * to reading, a writing command greyed with the reason. A command the context does not offer stays
 * hidden.
 */
export function stateOf<Context>(entry: CommandEntry<Context>, context: Context): CommandState {
  const state = entry.state?.(context) ?? {};
  const held = heldIn(context);
  if (held === null || !WRITING_COMMANDS.has(entry.id) || (state.hidden ?? false)) return state;
  return { ...state, disabled: true, tooltip: held };
}
