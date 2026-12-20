// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon (UI redesign, ADR-094; the four workspaces, M19.2a): the tabs of the workspace
// shown (SPEC 13.2), each with the labelled groups of SPEC 13.3. It only calls what the tree and
// the settings panels already do (open an item, add a support or load, generate the mesh, start
// a run, pick the quantity drawn), so every command stays reachable there too. The tab follows
// the item open in the tree; a click on a tab shows another one, and each workspace keeps the
// tab it last showed.
//
// No command is written here: every one is an entry of the command registry (`../commands/`,
// SPEC 13.3), drawn in the workspace, tab and group the entry itself names, in the registry's
// order. A group none of whose entries is offered now is not drawn.
//
// It sizes itself to the window and never scrolls sideways (SPEC 13.1; M25.3, ADR-348 item 4).
// A group has three sizes: every command large; its lead commands large with the others as small
// icon-and-label rows, three to a column; and folded to one drop-down button that opens the
// group in a pop-over. The sizes of a tab's groups at a width are worked out in
// `../commands/sizing.ts` from the order the tab names (`../commands/workspaces.ts`), and every
// button, row and column is given the width worked out there.
//
// Only commands that work are drawn (SPEC 13.2 rule 6; ADR-348 item 5): an entry that starts
// nothing yet, planned for a later block or a launch command not built, is in neither mode's
// ribbon. The command search still lists it. A command that is built and cannot act now stays
// greyed in its place with its reason.
//
// The ribbon folds to its tabs alone (SPEC 13.1, Ctrl+F1 or its own button; M19.2c, ADR-180).
// Folded, a click on a tab shows that tab's commands over the viewer until one is used, the
// pointer goes down elsewhere or Escape is pressed.
//
// Simple mode trims it to the L1 commands (SPEC 13.2 rule 5, M19.2d, ADR-183); a group left with
// none is not drawn.
//
// A command chosen in the command search (SPEC 13.5, M19.10, ADR-209) is revealed: its tab comes
// forward, its group is opened if it is folded, it is marked for a moment where it stands, and a
// list is given the keys. Folded to its tabs, the ribbon shows that tab's commands over the
// viewer as a click on the tab does.

import { ChevronDown, ChevronUp, type LucideIcon, Pin } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { stateOf } from "../commands/held";
import { entryShown, type InterfaceMode, useMode } from "../commands/modes";
import { Command } from "../commands/parts";
import { entriesOf } from "../commands/registry";
import {
  columnsOf,
  fitTab,
  foldedWidth,
  type GroupSize,
  leadsOf,
  panelWidth,
  rowWidth,
  type SizedGroup,
  type SizedItem,
} from "../commands/sizing";
import type { CommandEntry, RegistryEntry, ResultContext, WorkbenchContext, Workspace } from "../commands/types";
import { toneOf } from "../commands/tones";
import { type Place, tabsOf, type WorkspaceTab, workspaceEntry } from "../commands/workspaces";
import { Popover } from "../ui/Popover";
import "./ribbon.css";

// The tree draws a support or a load with the icon of the command that adds it.
export { LOAD_ICONS, SUPPORT_ICONS } from "../commands/workbench";

/** What the ribbon draws of an entry: a button, or a list, with what the fit needs to size it. */
type Item = SizedItem & { entry: string } & (
    | {
        kind: "button";
        icon: LucideIcon;
        /** The label drawn now; `label`, the fit's, is the longest it ever shows. */
        shown: string;
        title: string;
        onClick: () => void;
        disabled: boolean;
        active: boolean;
        pressed?: boolean;
        primary: boolean;
        shortcut?: string;
      }
    | { kind: "field"; node: ReactNode }
  );

/**
 * An entry as its context says it looks now: nothing when it is not offered there, one button for
 * a command, and each of its parts for a list or a command with several controls. An entry that
 * starts nothing yet is not drawn (ADR-348 item 5).
 */
function itemsOf<Context>(entry: CommandEntry<Context>, context: Context): Item[] {
  if (entry.kind === "greyed") return [];
  const state = stateOf(entry, context);
  if (state.hidden ?? false) return [];
  if (entry.kind === "control") {
    return entry.parts(context).map((part): Item => {
      const id = `${entry.id}:${part.key}`;
      if (part.kind === "field")
        return { id, entry: entry.id, kind: "field", label: part.label, select: part.select, beside: part.beside, node: part.node };
      return {
        id,
        entry: entry.id,
        kind: "button",
        label: part.widest ?? part.label,
        shown: part.label,
        icon: part.icon,
        title: part.title,
        onClick: part.onClick,
        disabled: part.disabled ?? false,
        active: false,
        pressed: part.pressed,
        primary: false,
      };
    });
  }
  return [
    {
      id: entry.id,
      entry: entry.id,
      kind: "button",
      label: entry.name,
      shown: state.label ?? entry.name,
      icon: state.icon ?? entry.icon,
      title: state.tooltip ?? (entry.shortcut === null ? entry.tooltip : `${entry.tooltip} (${entry.shortcut})`),
      onClick: () => entry.run(context),
      disabled: state.disabled ?? false,
      active: state.active ?? false,
      pressed: state.pressed,
      primary: entry.primary ?? false,
      shortcut: entry.shortcut ?? undefined,
    },
  ];
}

/** A group of a tab as drawn now: its items, and the commands that stay large at its middle size. */
type DrawnGroup = Omit<SizedGroup, "items"> & { items: readonly Item[] };

/**
 * The groups of a tab that have something to draw now, in the tab's order. An entry of the run
 * shown is offered only while a run with results is shown. Simple mode offers only the L1
 * commands (SPEC 13.2 rule 5, M19.2d).
 */
export function groupsDrawn(
  workspace: Workspace,
  tab: WorkspaceTab,
  mode: InterfaceMode,
  workbench: WorkbenchContext,
  results: ResultContext | null,
): DrawnGroup[] {
  return tab.groups.flatMap((name) => {
    const items = entriesOf(workspace, tab.name, name).flatMap((entry: RegistryEntry) => {
      if (!entryShown(mode, entry)) return [];
      return entry.needs === "workbench" ? itemsOf(entry, workbench) : results === null ? [] : itemsOf(entry, results);
    });
    return items.length === 0 ? [] : [{ name, items, leads: leadsOf(items, tab.leads?.[name]) }];
  });
}

/** One item in a size: a button large or as a small row, a list always as a row. */
function Drawn({ item, size, width, after }: { item: Item; size: "large" | "small"; width?: number; after?: () => void }) {
  if (item.kind === "field") {
    return (
      <div className="ribbon-row" data-item={item.id} data-entry={item.entry} style={width === undefined ? undefined : { width }}>
        {item.node}
      </div>
    );
  }
  return (
    <Command
      icon={item.icon}
      label={item.shown}
      title={item.title}
      size={size}
      width={width}
      entry={item.entry}
      disabled={item.disabled}
      active={item.active}
      pressed={item.pressed}
      primary={item.primary}
      shortcut={item.shortcut}
      tone={toneOf(item.id)}
      onClick={() => {
        item.onClick();
        after?.();
      }}
    />
  );
}

/** A group's frame: its body over its name. */
function Frame({ group, size, children }: { group: DrawnGroup; size: GroupSize; children: ReactNode }) {
  return (
    <fieldset
      className={`ribbon-group ribbon-group-${size}`}
      aria-label={`${group.name} commands`}
      data-group={group.name}
      data-size={size}
      data-commands={[...new Set(group.items.map(({ entry }) => entry))].join(" ")}
    >
      <div className="ribbon-group-body">{children}</div>
      <div className="ribbon-group-label" aria-hidden="true">
        {group.name}
      </div>
    </fieldset>
  );
}

/** A group open in the tab: its large buttons, and its rows three to a column. */
function OpenGroup({ group, size }: { group: DrawnGroup; size: "large" | "medium" }) {
  return (
    <Frame group={group} size={size}>
      {columnsOf(group.items, group.leads, size).map((column) => {
        const first = group.items[column.items[0] ?? 0] as Item;
        if (column.large) return <Drawn key={first.id} item={first} size="large" width={column.width} />;
        return (
          <div key={first.id} className="ribbon-column" style={{ width: column.width }}>
            {column.rows.map((row) => {
              const items = row.map((k) => group.items[k] as Item);
              const [one] = items;
              if (items.length === 1 && one !== undefined) return <Drawn key={one.id} item={one} size="small" />;
              return (
                <div key={items.map((item) => item.id).join(" ")} className="ribbon-beside">
                  {items.map((item, k) => (
                    <Drawn key={item.id} item={item} size="small" width={k === items.length - 1 ? rowWidth(item) : undefined} />
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}
    </Frame>
  );
}

/**
 * A group folded to one drop-down button, which opens its commands in a pop-over under it, one
 * to a row. The pop-over takes the keys when it opens; Esc closes it and gives them back to the
 * button, and a command started from it closes it.
 */
function FoldedGroup({ group, open, onOpenChange }: { group: DrawnGroup; open: boolean; onOpenChange: (open: boolean) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const first = group.items.find((item) => item.kind === "button");
  const Icon = first?.icon ?? ChevronDown;
  const width = Math.max(...group.items.map((item) => rowWidth(item)));
  return (
    <Frame group={group} size="folded">
      <button
        ref={button}
        type="button"
        className={`ribbon-command ribbon-large ribbon-more${first !== undefined && toneOf(first.id) === "second" ? " ribbon-second" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${group.name}: show its commands`}
        style={{ width: foldedWidth(group.name) }}
        onClick={() => onOpenChange(!open)}
      >
        <Icon size={24} strokeWidth={1.6} aria-hidden="true" />
        <span>
          {group.name}
          <ChevronDown className="ribbon-chevron" size={12} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <Popover anchor={button} label={`${group.name} commands`} className="ribbon-flyout" onClose={close}>
          <div className="ribbon-flyout-rows" data-group={group.name} style={{ width }}>
            {group.items.map((item) => (
              <Drawn key={item.id} item={item} size="small" after={close} />
            ))}
          </div>
        </Popover>
      )}
    </Frame>
  );
}

/** A command the search chose, to bring forward on the ribbon; `at` tells one choice from the next. */
export type Reveal = { workspace: Workspace; tab: string; entry: string; focus: boolean; at: number };

/** How long a command the search chose stays marked, in milliseconds. */
export const FOUND_MS = 1600;

/** What the ribbon draws an entry with: its button, or each of its parts, in the tab or in an open group. */
export function drawnEntry(root: ParentNode, id: string): HTMLElement[] {
  const within = (parent: ParentNode) => Array.from(parent.querySelectorAll<HTMLElement>("[data-entry]")).filter((el) => el.dataset.entry === id);
  return [...within(root), ...Array.from(document.querySelectorAll<HTMLElement>(".ribbon-flyout")).flatMap(within)];
}

/**
 * The width of the ribbon's panel: what `width` says for a window of that width, else what the
 * browser measures of the ribbon itself. Where nothing can be measured (no layout, as in a unit
 * test that names no width) it has all the room there is, and every group is large.
 */
function useRoom(root: { current: HTMLElement | null }, width: number | undefined): number {
  const [measured, setMeasured] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = root.current;
    if (width !== undefined || element === null || typeof ResizeObserver === "undefined") return;
    const read = () => setMeasured(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [root, width]);
  if (width !== undefined) return panelWidth(width);
  return measured === null || measured === 0 ? Number.POSITIVE_INFINITY : measured;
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
  /**
   * The width of the window the ribbon is sized for, in px, in place of the width the browser
   * measures: for a test, which has no layout to measure.
   */
  width?: number;
};

export function Ribbon(props: RibbonProps) {
  const { workspace, place, results, collapsed = false, onCollapsedChange, reveal = null, width, ...workbench } = props;
  const { open, analysis, hasResults } = workbench;
  const mode = useMode();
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
  // The folded group whose commands are open in a pop-over, by its name.
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const room = useRoom(root, width);
  useEffect(() => {
    void workspace;
    if (!collapsed) setPeek(false);
  }, [collapsed, workspace]);
  useEffect(() => {
    if (!peek) return;
    // A folded group's pop-over is drawn outside the ribbon and belongs to it.
    const own = (target: EventTarget | null) =>
      target instanceof Element && ((root.current?.contains(target) ?? false) || target.closest(".ribbon-flyout") !== null);
    const away = (event: MouseEvent) => {
      if (!own(event.target)) setPeek(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPeek(false);
    };
    // A command used from the folded ribbon folds it again, once its own click has run. The
    // button that opens a group starts nothing, so it does not.
    const used = (event: MouseEvent) => {
      const command = (event.target as Element | null)?.closest(".ribbon-panel .ribbon-command, .ribbon-flyout .ribbon-command");
      if (command != null && !command.classList.contains("ribbon-more") && own(command)) setPeek(false);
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
  const marked = useRef<{ elements: HTMLElement[]; timer: ReturnType<typeof setTimeout> } | null>(null);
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
  // Another tab, another workspace or a ribbon folded away closes the group that was open.
  useEffect(() => {
    void workspace;
    void tabName;
    void drawnNow;
    setOpenGroup(null);
  }, [workspace, tabName, drawnNow]);
  const groups = tab === undefined ? [] : groupsDrawn(workspace, tab, mode, workbench, hasResults ? results : null);
  const { sizes } = fitTab(groups, tab?.order ?? [], room);
  useEffect(() => {
    const asked = pending.current;
    if (asked === null || asked.workspace !== workspace || asked.tab !== tabName || !drawnNow || root.current === null) return;
    // In a folded group, the group is opened first; the command is marked once it is drawn.
    const group = groups.find(({ items }) => items.some(({ entry }) => entry === asked.entry));
    if (group !== undefined && sizes[group.name] === "folded" && openGroup !== group.name) {
      setOpenGroup(group.name);
      return;
    }
    pending.current = null;
    const found = drawnEntry(root.current, asked.entry);
    if (found.length === 0) return;
    if (marked.current !== null) {
      clearTimeout(marked.current.timer);
      for (const element of marked.current.elements) element.classList.remove("ribbon-found");
    }
    for (const element of found) element.classList.add("ribbon-found");
    marked.current = {
      elements: found,
      timer: setTimeout(() => {
        for (const element of found) element.classList.remove("ribbon-found");
      }, FOUND_MS),
    };
    if (asked.focus) {
      for (const element of found) {
        const target = element.matches("button:not(:disabled)") ? element : element.querySelector<HTMLElement>("select, input, button:not(:disabled)");
        if (target === null) continue;
        target.focus();
        break;
      }
    }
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
      {drawnNow && (
        <div className={`ribbon-panel${peek ? " ribbon-panel-peek" : ""}`} id="ribbon-panel" role="tabpanel" aria-labelledby={id(tab.name)}>
          {groups.map((group) => {
            const size = sizes[group.name] ?? "large";
            return size === "folded" ? (
              <FoldedGroup
                key={group.name}
                group={group}
                open={openGroup === group.name}
                onOpenChange={(next) => setOpenGroup(next ? group.name : null)}
              />
            ) : (
              <OpenGroup key={group.name} group={group} size={size} />
            );
          })}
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
