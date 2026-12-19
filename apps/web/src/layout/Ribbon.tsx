// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon (UI redesign, ADR-094; the four workspaces, M19.2a): the tabs of the workspace
// shown (SPEC 13.2), each with the labelled groups of SPEC 13.3 and, in every group, large
// buttons and lists. It only calls what the tree and the settings panels already do (open an
// item, add a support or load, generate the mesh, start a run, pick the quantity drawn), so
// every command stays reachable there too. The tab follows the item open in the tree; a click
// on a tab shows another one, and each workspace keeps the tab it last showed.
//
// No command is written here: every one is an entry of the command registry (`../commands/`,
// SPEC 13.3), drawn in the workspace, tab and group the entry itself names, in the registry's
// order. A group none of whose entries is offered now is not drawn. A command of 13.3 the
// workbench does not do yet is drawn greyed in its place (M19.2b, ADR-178).
//
// The ribbon folds to its tabs alone (SPEC 13.1, Ctrl+F1 or its own button; M19.2c, ADR-180).
// Folded, a click on a tab shows that tab's commands over the viewer until one is used, the
// pointer goes down elsewhere or Escape is pressed.
//
// Simple mode trims it to the L1 commands, without the greyed ones (SPEC 13.2 rules 5 and 6,
// M19.2d, ADR-183); a group left with none is not drawn.
//
// A command chosen in the command search (SPEC 13.5, M19.10, ADR-209) is revealed: its tab comes
// forward, it is marked for a moment where it stands, and a list is given the keys. Folded, the
// ribbon shows that tab's commands over the viewer as a click on the tab does.

import { ChevronUp, Pin } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { stateOf } from "../commands/held";
import { entryShown, useMode } from "../commands/modes";
import { Command } from "../commands/parts";
import { entriesOf } from "../commands/registry";
import type { CommandEntry, RegistryEntry, ResultContext, WorkbenchContext, Workspace } from "../commands/types";
import { type Place, tabsOf, workspaceEntry } from "../commands/workspaces";

// The tree draws a support or a load with the icon of the command that adds it.
export { LOAD_ICONS, SUPPORT_ICONS } from "../commands/workbench";

export function Group({
  label,
  commands,
  children,
}: {
  label: string;
  /** The ids of the registry's entries the group draws, in order. */
  commands?: readonly string[];
  children: ReactNode;
}) {
  return (
    <fieldset className="ribbon-group" aria-label={`${label} commands`} data-commands={commands?.join(" ")}>
      <div className="ribbon-group-body">{children}</div>
      <div className="ribbon-group-label" aria-hidden="true">
        {label}
      </div>
    </fieldset>
  );
}

/** An entry as its context says it looks now, or null when it is not offered there. */
function drawn<Context>(entry: CommandEntry<Context>, context: Context): ReactNode | null {
  const state = stateOf(entry, context);
  if (state.hidden ?? false) return null;
  if (entry.kind === "control") return entry.control(context);
  if (entry.kind === "greyed") {
    // It starts nothing; a planned one carries its tag (SPEC 13.2 rule 6, ADR-173 reading 1).
    return <Command icon={entry.icon} label={entry.name} title={entry.tooltip} greyed tag={entry.planned === null ? undefined : "planned"} />;
  }
  return (
    <Command
      icon={state.icon ?? entry.icon}
      label={state.label ?? entry.name}
      title={state.tooltip ?? (entry.shortcut === null ? entry.tooltip : `${entry.tooltip} (${entry.shortcut})`)}
      shortcut={entry.shortcut ?? undefined}
      disabled={state.disabled ?? false}
      active={state.active ?? false}
      pressed={state.pressed}
      primary={entry.primary ?? false}
      onClick={() => entry.run(context)}
    />
  );
}

/**
 * A group drawn from the registry: each entry offered now, as its context says it looks, a
 * button for a command and its control for a list or a command with several parts. An entry of
 * the run shown is offered only while a run with results is shown. Simple mode offers only the
 * L1 commands the workbench does (SPEC 13.2 rules 5 and 6, M19.2d).
 */
function CommandGroup({
  label,
  entries,
  workbench,
  results,
}: {
  label: string;
  entries: readonly RegistryEntry[];
  workbench: WorkbenchContext;
  results: ResultContext | null;
}) {
  const mode = useMode();
  const offered = entries.flatMap((entry) => {
    if (!entryShown(mode, entry)) return [];
    const element = entry.needs === "workbench" ? drawn(entry, workbench) : results === null ? null : drawn(entry, results);
    return element === null ? [] : [{ id: entry.id, element }];
  });
  if (offered.length === 0) return null;
  return (
    <Group label={label} commands={offered.map(({ id }) => id)}>
      {offered.map(({ id, element }) => (
        <Fragment key={id}>{element}</Fragment>
      ))}
    </Group>
  );
}

/** A command the search chose, to bring forward on the ribbon; `at` tells one choice from the next. */
export type Reveal = { workspace: Workspace; tab: string; entry: string; focus: boolean; at: number };

/** How long a command the search chose stays marked, in milliseconds. */
export const FOUND_MS = 1600;

/** The element the ribbon draws an entry with, found by the ids its group lists in order. */
export function drawnEntry(root: ParentNode, id: string): HTMLElement | null {
  for (const group of root.querySelectorAll<HTMLElement>("[data-commands]")) {
    const index = (group.dataset.commands ?? "").split(" ").indexOf(id);
    if (index < 0) continue;
    const element = group.querySelector(":scope > .ribbon-group-body")?.children[index];
    return element instanceof HTMLElement ? element : null;
  }
  return null;
}

export type RibbonProps = WorkbenchContext & {
  /** The workspace shown (SPEC 13.2). */
  workspace: Workspace;
  /** Where the tree item open belongs, or null when it belongs to no workspace: its tab comes forward. */
  place: Place | null;
  /** What the commands of the run shown read and call, while a run with results is shown. */
  results: ResultContext | null;
  /** Folded to its tabs (Ctrl+F1). */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** The command the search chose last, brought forward on the ribbon (M19.10). */
  reveal?: Reveal | null;
};

export function Ribbon(props: RibbonProps) {
  const { workspace, place, results, collapsed = false, onCollapsedChange, reveal = null, ...workbench } = props;
  const { open, analysis, hasResults } = workbench;
  // The tab each workspace last showed; its first one until then.
  const [shown, setShown] = useState<Partial<Record<Workspace, string>>>({});
  // Opening another item in the tree brings its tab forward in its workspace.
  const placeWorkspace = place?.workspace;
  const placeTab = place?.tab;
  useEffect(() => {
    if (placeWorkspace !== undefined && placeTab !== undefined) setShown((was) => ({ ...was, [placeWorkspace]: placeTab }));
  }, [placeWorkspace, placeTab]);
  // Folded, the tab clicked shows its commands for a moment.
  const [peek, setPeek] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void workspace;
    if (!collapsed) setPeek(false);
  }, [collapsed, workspace]);
  useEffect(() => {
    if (!peek) return;
    const away = (event: MouseEvent) => {
      if (root.current !== null && !root.current.contains(event.target as Node)) setPeek(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPeek(false);
    };
    // A command used from the folded ribbon folds it again, once its own click has run.
    const used = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".ribbon-panel .ribbon-command") != null && root.current?.contains(target)) setPeek(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", onEscape);
    document.addEventListener("click", used);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("click", used);
    };
  }, [peek]);
  // The search's choice: its tab comes forward (folded, over the viewer); once that tab is drawn,
  // the command is marked for a moment and a list is given the keys.
  const pending = useRef<Reveal | null>(null);
  const marked = useRef<{ element: HTMLElement; timer: ReturnType<typeof setTimeout> } | null>(null);
  // Read when a choice is revealed, not a reason to reveal it again.
  const foldedNow = useRef(collapsed);
  foldedNow.current = collapsed;
  useEffect(() => {
    if (reveal === null) return;
    pending.current = reveal;
    setShown((was) => ({ ...was, [reveal.workspace]: reveal.tab }));
    if (foldedNow.current) setPeek(true);
  }, [reveal]);
  useEffect(() => () => {
    if (marked.current !== null) clearTimeout(marked.current.timer);
  }, []);
  const tabs = tabsOf(workspace);
  const tab = tabs.find(({ name }) => name === shown[workspace]) ?? tabs[0];
  const tabName = tab?.name;
  const drawnNow = !collapsed || peek;
  useEffect(() => {
    const asked = pending.current;
    if (asked === null || asked.workspace !== workspace || asked.tab !== tabName || !drawnNow || root.current === null) return;
    pending.current = null;
    const found = drawnEntry(root.current, asked.entry);
    if (found === null) return;
    if (marked.current !== null) {
      clearTimeout(marked.current.timer);
      marked.current.element.classList.remove("ribbon-found");
    }
    found.classList.add("ribbon-found");
    marked.current = { element: found, timer: setTimeout(() => found.classList.remove("ribbon-found"), FOUND_MS) };
    if (asked.focus) found.querySelector<HTMLElement>("select, input, button:not(:disabled)")?.focus();
  });
  if (tab === undefined) return null;
  const id = (name: string) => `ribbon-tab-${workspace}-${name.toLowerCase()}`;
  const model = workspace === "model";
  return (
    <div
      ref={root}
      className={`ribbon${collapsed ? " ribbon-collapsed" : ""}`}
      role="toolbar"
      aria-label="Ribbon"
      data-workspace={workspace}
    >
      <div className="ribbon-tabs" role="tablist" aria-label={`${workspaceEntry(workspace).name} tabs`}>
        {tabs.map(({ name }) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={id(name)}
            aria-selected={tab.name === name}
            aria-controls="ribbon-panel"
            className="ribbon-tab"
            onClick={() => {
              setShown((was) => ({ ...was, [workspace]: name }));
              if (collapsed) setPeek(!(peek && tab.name === name));
            }}
          >
            {name}
          </button>
        ))}
        {onCollapsedChange !== undefined && (
          <button
            type="button"
            className="ribbon-fold"
            aria-pressed={collapsed}
            aria-keyshortcuts="Control+F1"
            aria-label="Collapse the ribbon"
            title={collapsed ? "Show the ribbon's commands all the time (Ctrl+F1)" : "Collapse the ribbon to its tabs (Ctrl+F1)"}
            onClick={() => onCollapsedChange(!collapsed)}
          >
            {collapsed ? <Pin size={14} aria-hidden="true" /> : <ChevronUp size={15} aria-hidden="true" />}
          </button>
        )}
      </div>
      {(!collapsed || peek) && (
      <div
        className={`ribbon-panel${peek ? " ribbon-panel-peek" : ""}`}
        id="ribbon-panel"
        role="tabpanel"
        aria-labelledby={id(tab.name)}
      >
        {tab.groups.map((group) => (
          <CommandGroup
            key={group}
            label={group}
            entries={entriesOf(workspace, tab.name, group)}
            workbench={workbench}
            results={hasResults ? results : null}
          />
        ))}
        {model && ["Materials", "Supports", "Loads"].includes(tab.name) && !open && (
          <p className="ribbon-note">Upload a STEP file and start the setup to add materials, supports and loads.</p>
        )}
        {model && tab.name === "Supports" && open && analysis === "steady_thermal" && (
          <p className="ribbon-note">A steady-state thermal analysis takes no supports: its temperatures and heat loads are on the Loads tab.</p>
        )}
        {model && tab.name === "Loads" && open && analysis === "modal" && (
          <p className="ribbon-note">A modal analysis takes no loads: it finds the natural frequencies as held.</p>
        )}
        {workspace === "results" && tab.name === "Results" && !hasResults && open && (
          <p className="ribbon-note">Solve the simulation to see its results here.</p>
        )}
      </div>
      )}
    </div>
  );
}
