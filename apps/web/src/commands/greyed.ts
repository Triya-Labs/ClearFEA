// SPDX-License-Identifier: AGPL-3.0-or-later
// The greyed entries of the command registry (SPEC 13.2 rule 6, 13.3, 20.2; M19.2b, ADR-178):
// the commands of 13.3 that the workbench does not do yet, each in its place.
//
// - A command of 13.3's Planned column belongs to a later block, which its tooltip names (20.3).
//   Since M25.3 the ribbon does not draw it; the command search lists it with a "planned" tag,
//   and choosing it opens the roadmap, `docs/ROADMAP.md`, whose table of planned commands a test
//   holds equal to these entries (M24.11, ADR-380).
// - A launch command not built yet is drawn greyed without the tag, and its tooltip says it is
//   not available yet (ADR-173 reading 1). A command under the cut line carries its cut number.
//   The task that builds it makes its entry an action or a control in the same place.
//
// A greyed entry starts nothing: it has no `run` and no `control`.

import type { LucideIcon } from "lucide-react";
import type { CommandState, Level, WorkbenchCommand, WorkbenchContext, Workspace } from "./types";

/** Where 13.3 places a command: its workspace ("every" for the Tools tab), tab and group. */
export type Place = { workspace: Workspace | "every"; tab: string; group: string };

type Draft = {
  id: string;
  /** Its short label, as 13.3 writes the command. */
  name: string;
  /** Its full name, where 13.3 writes more than the label ("Mesh file (MSH, VTK, UNV, BDF)"). */
  full?: string;
  icon: LucideIcon;
  /** As 13.3 marks it; L1 when it is not marked. */
  level?: Level;
  /** Left out when it is drawn whatever the workbench shows. */
  state?: (context: WorkbenchContext) => CommandState;
};

/** A launch command of 13.3 that is not built yet. */
export function notYet(place: Place, draft: Draft & { cut?: number }): WorkbenchCommand {
  const { full, cut, level, ...rest } = draft;
  return {
    kind: "greyed",
    needs: "workbench",
    ...place,
    ...rest,
    tooltip: `${full ?? draft.name}. Not available yet.`,
    level: level ?? 1,
    planned: null,
    cut: cut ?? null,
    shortcut: null,
  };
}

/** A command of 13.3's Planned column, with the block it belongs to as 13.3 names it. */
export function planned(place: Place, draft: Omit<Draft, "level"> & { block: string }): WorkbenchCommand {
  const { full, block, ...rest } = draft;
  return {
    kind: "greyed",
    needs: "workbench",
    ...place,
    ...rest,
    tooltip: `${full ?? draft.name}. Planned: ${block}.`,
    level: 1,
    planned: block,
    cut: null,
    shortcut: null,
  };
}

/** The places of 13.3, by workspace, tab and group, so that a greyed entry names its place once. */
export const at = (workspace: Workspace | "every", tab: string, group: string): Place => ({ workspace, tab, group });
