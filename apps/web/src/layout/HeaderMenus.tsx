// SPDX-License-Identifier: AGPL-3.0-or-later
// The title bar's three menus (SPEC 13.1, M19.2c, ADR-180).
//
// - The app menu, behind the ClearFEA mark: Start page, New project and Open, which are the
//   registry's entries of the Tools tab's File group (so the menu and the ribbon cannot differ),
//   the open project's page (SPEC 13.8, M19.5b; not a ribbon command), then the projects opened
//   most recently.
// - Help: the registry's entries of the Tools tab's Help group (User guide, Keyboard map,
//   Feedback), those not built yet shown as the ribbon shows them. In Simple mode both menus
//   leave out what the ribbon leaves out: L2 and L3 commands and greyed ones (M19.2d, ADR-183).
//   Below them, in both modes, the pages Help links that are no command of the ribbon: Known
//   limitations, `docs/LIMITATIONS.md` in a new tab (SPEC 18.6; M24.5, ADR-370), Roadmap,
//   `docs/ROADMAP.md` in a new tab (SPEC 20.4; M24.11, ADR-380), and About ClearFEA, the About
//   box.
// - The user menu: who is signed in, then Profile, Usage, Admin (for the admin), the interface
//   mode (the person's and, while a simulation is open, that simulation's own; M25.8, ADR-348
//   item 8) and Sign out.

import type { SessionUser } from "@clearfea/spec";
import { ChevronDown, CircleHelp, FolderClosed, Gauge, Info, LayoutList, LogOut, Map as MapIcon, Shield, ShieldAlert, UserRound } from "lucide-react";
import { useCallback, useState } from "react";
import { fetchHome } from "../api/projects";
import { entryShown, useMode } from "../commands/modes";
import { command, entriesOf } from "../commands/registry";
import { stateOf } from "../commands/held";
import type { RegistryEntry, WorkbenchContext } from "../commands/types";
import { recentOf } from "../home/tree";
import { LIMITATIONS_PATH } from "../docs/address";
import { ROADMAP_URL } from "../landing/content";
import { Logo } from "./AppHeader";
import { Menu, type MenuEntry } from "./Menu";
import { modeEntries, type PersonMode, useSimulationMode } from "./ModeSwitch";

/** How many recent projects the app menu lists. */
export const RECENT_SHOWN = 5;

/** The registry's commands of the app menu, in the order of SPEC 13.1: start page, new, open. */
export const APP_MENU_COMMANDS = ["tools.start", "tools.new", "tools.open"] as const;

/** A registry entry as a menu item: it runs its command, or is shown greyed when not built. */
export function entryItem(entry: RegistryEntry, context: WorkbenchContext): MenuEntry {
  if (entry.kind === "greyed") {
    return { kind: "item", label: entry.name, title: entry.tooltip, icon: entry.icon, unavailable: true, tag: entry.planned === null ? undefined : "planned" };
  }
  if (entry.kind === "control" || entry.needs !== "workbench") {
    // No command of the title bar's menus is a list or a command of the run shown.
    throw new Error(`The command "${entry.id}" cannot be a menu item.`);
  }
  // A command greyed now, as New project is for an account held to reading (M22.2), says why.
  const state = stateOf(entry, context);
  if (state.disabled ?? false) {
    return { kind: "item", label: entry.name, title: state.tooltip ?? entry.tooltip, icon: entry.icon ?? undefined, unavailable: true };
  }
  return { kind: "item", label: entry.name, title: entry.tooltip, icon: entry.icon ?? undefined, onSelect: () => entry.run(context) };
}

type Recent = { kind: "loading" } | { kind: "loaded"; projects: { id: string; name: string }[] } | { kind: "failed"; problem: string };

/** The app menu's item that opens the open project's page (M19.5b, ADR-198). */
export const PROJECT_PAGE_ITEM = "Project page";

export function AppMenu({
  context,
  projectId,
  onOpenProject,
  onProjectPage,
}: {
  /** What the registry's commands read and call. */
  context: WorkbenchContext;
  /** The project open now, marked in the list. */
  projectId: string | null;
  onOpenProject: (id: string) => void;
  /** Opens the open project's page; left out where there is none (an example read-only). */
  onProjectPage?: () => void;
}) {
  const mode = useMode();
  const [recent, setRecent] = useState<Recent>({ kind: "loading" });
  // The list is read each time the menu opens, so it follows what was opened meanwhile.
  const load = useCallback(() => {
    void fetchHome().then((result) => {
      if (result.kind === "ok") {
        setRecent({ kind: "loaded", projects: recentOf(result.value).slice(0, RECENT_SHOWN).flatMap((item) => (item.kind === "project" ? [item.project] : [])) });
      } else {
        setRecent({ kind: "failed", problem: "The recent projects could not be loaded. Open the menu again to retry." });
      }
    });
  }, []);
  const entries: MenuEntry[] = [
    ...APP_MENU_COMMANDS.map((id) => command(id))
      .filter((entry) => entryShown(mode, entry))
      .map((entry) => entryItem(entry, context)),
    ...(onProjectPage === undefined
      ? []
      : [
          {
            kind: "item",
            label: PROJECT_PAGE_ITEM,
            title: "The project's geometries, simulations, runs, reports, share links and activity",
            icon: LayoutList,
            onSelect: onProjectPage,
          } as const,
        ]),
    { kind: "separator" },
    { kind: "heading", label: "Recent" },
    ...(recent.kind === "loading"
      ? [{ kind: "note", label: "Loading…" } as const]
      : recent.kind === "failed"
        ? [{ kind: "note", label: recent.problem } as const]
        : recent.projects.length === 0
          ? [{ kind: "note", label: "No project opened yet." } as const]
          : recent.projects.map(
              (project): MenuEntry => ({
                kind: "item",
                label: project.name,
                title: project.id === projectId ? "The project open now" : `Open ${project.name}`,
                icon: FolderClosed,
                current: project.id === projectId,
                onSelect: () => {
                  if (project.id !== projectId) onOpenProject(project.id);
                },
              }),
            )),
  ];
  return (
    <Menu
      label="App menu"
      title="Start page, new project, open and recent projects"
      className="app-menu"
      onOpen={load}
      entries={entries}
      button={
        <>
          <Logo />
          <span className="app-name">
            Clear<strong>FEA</strong>
          </span>
          <ChevronDown size={14} aria-hidden="true" className="menu-chevron" />
        </>
      }
    />
  );
}

/** The Help menu's items for the known limitations page and the About box (M24.5, ADR-370), and the roadmap (M24.11, ADR-380). */
export const LIMITATIONS_ITEM = "Known limitations";
export const ROADMAP_ITEM = "Roadmap";
export const ABOUT_ITEM = "About ClearFEA";

/** The help menu: the Tools tab's Help group, the same in every workspace, then the known limitations, the roadmap and About. */
export function HelpMenu({ context, onAbout }: { context: WorkbenchContext; onAbout: () => void }) {
  const mode = useMode();
  const entries = entriesOf("prepare", "Tools", "Help").filter((entry) => entryShown(mode, entry));
  return (
    <Menu
      label="Help"
      title="Help"
      className="header-menu"
      align="end"
      entries={[
        ...entries.map((entry) => entryItem(entry, context)),
        { kind: "separator" },
        {
          kind: "item",
          label: LIMITATIONS_ITEM,
          title: "What ClearFEA does not analyse, and where a result can be wrong although the run completes, in a new tab",
          icon: ShieldAlert,
          onSelect: () => void window.open(LIMITATIONS_PATH, "_blank", "noopener,noreferrer"),
        },
        {
          kind: "item",
          label: ROADMAP_ITEM,
          title: "What comes after the launch scope, in its order, with the state of each line and the planned commands, in a new tab",
          icon: MapIcon,
          onSelect: () => void window.open(ROADMAP_URL, "_blank", "noopener,noreferrer"),
        },
        { kind: "item", label: ABOUT_ITEM, title: "The version running, and the licences of ClearFEA and the software it runs on", icon: Info, onSelect: onAbout },
      ]}
      button={<CircleHelp size={17} aria-hidden="true" />}
    />
  );
}

/**
 * One or two letters for the user's badge: the first letter or digit of each of the first two
 * words of the name that have one ("Alice (test user)" is "AT").
 */
export function initials(name: string): string {
  const firsts = name
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter((letter): letter is string => letter !== undefined);
  return firsts.slice(0, 2).join("").toUpperCase() || "?";
}

export function UserMenu({
  user,
  onProfile,
  onUsage,
  onAdmin,
  onSignOut,
  mode,
}: {
  user: SessionUser;
  /** The person's interface mode and how it is changed (M25.8); the open simulation's comes from the workbench. */
  mode?: PersonMode;
  onProfile: () => void;
  onUsage: () => void;
  /** Left out for anyone but the admin. */
  onAdmin?: () => void;
  onSignOut: () => void;
}) {
  const simulation = useSimulationMode();
  const modes = modeEntries(mode ?? null, simulation);
  const entries: MenuEntry[] = [
    { kind: "item", label: "Profile", icon: UserRound, title: "Your name, units, sessions and data", onSelect: onProfile },
    { kind: "item", label: "Usage", icon: Gauge, title: "The solver time your runs and meshes used", onSelect: onUsage },
    ...(onAdmin !== undefined ? [{ kind: "item", label: "Admin", icon: Shield, title: "The server's admin page", onSelect: onAdmin } as const] : []),
    ...(modes.length > 0 ? [{ kind: "separator" } as const, ...modes] : []),
    { kind: "separator" },
    { kind: "item", label: "Sign out", icon: LogOut, onSelect: onSignOut },
  ];
  return (
    <Menu
      label="User menu"
      title={`Signed in as ${user.name}`}
      className="header-menu user-menu"
      align="end"
      entries={entries}
      header={
        <>
          <span className="user-menu-name">Signed in as {user.name}</span>
          <span className="user-menu-login">{user.login}</span>
        </>
      }
      button={
        <span className="user-badge" aria-hidden="true">
          {initials(user.name)}
        </span>
      }
    />
  );
}
