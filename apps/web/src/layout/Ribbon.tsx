// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon (UI redesign, ADR-094): the workflow's commands in tabs, Model, Setup, Mesh, Solve
// and Results, each in labelled groups of large buttons. It only calls what the tree and the
// settings panels already do (open an item, add a support or load, generate the mesh, start a
// run, pick the contour), so every command stays reachable there too. The tab follows the item
// open in the tree; a click on a tab shows another one. The Results tab (M17.1, ADR-118) groups
// what the result view shows (quantity, components, shape or mode), the legend (colours, bands,
// range) and the result tools.
//
// Since M19.1 no command is written here: every one is an entry of the command registry
// (`../commands/`, SPEC 13.3), and the five tabs are drawn from it through the layout table
// (`../commands/layout.ts`), which M19.2a replaces with the four workspaces.

import type { LucideIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { RIBBON_LAYOUT, type RibbonTab } from "../commands/layout";
import { command, needsWorkbench } from "../commands/registry";
import type { CommandEntry, WorkbenchContext } from "../commands/types";

export type { RibbonTab } from "../commands/layout";
// The tree draws a support or a load with the icon of the command that adds it.
export { LOAD_ICONS, SUPPORT_ICONS } from "../commands/workbench";

/** The present five tabs with the registry's entries of each group (the layout table, M19.1). */
const TABS = RIBBON_LAYOUT.map((tab) => ({
  ...tab,
  groups: tab.groups.map((group) => ({ label: group.label, entries: group.commands.map(command) })),
}));

/** The tab that belongs to a tree item. */
export function tabOf(item: string, hasResults: boolean): RibbonTab {
  if (["geometry", "analysis", "bodies", "bonds"].includes(item) || item.startsWith("body:")) return "model";
  if (item === "mesh" || item === "meshes" || item.startsWith("mesh-") || item.startsWith("local")) return "mesh";
  if (item === "run") return hasResults ? "results" : "solve";
  if (item === "control" || item === "runs") return "solve";
  if (item === "report") return "results";
  return "setup";
}

export function Command({
  icon: Icon,
  label,
  title,
  onClick,
  disabled = false,
  active = false,
  pressed,
  primary = false,
}: {
  icon: LucideIcon;
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  /** For a command that turns something on and off (M17.1): whether it is on. */
  pressed?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      className={`ribbon-command${primary ? " ribbon-primary" : ""}`}
      aria-current={active ? "true" : undefined}
      aria-pressed={pressed}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={22} strokeWidth={1.6} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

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

/**
 * A group drawn from the registry: each entry offered in this context, as the context says it
 * looks now, a button for a command and its control for a list. A group none of whose entries
 * is offered is not drawn.
 */
export function CommandGroup<Context>({
  label,
  entries,
  context,
}: {
  label: string;
  entries: readonly CommandEntry<Context>[];
  context: Context;
}) {
  const offered = entries
    .map((entry) => ({ entry, state: entry.state?.(context) ?? {} }))
    .filter(({ state }) => !(state.hidden ?? false));
  if (offered.length === 0) return null;
  return (
    <Group label={label} commands={offered.map(({ entry }) => entry.id)}>
      {offered.map(({ entry, state }) =>
        entry.kind === "control" ? (
          <Fragment key={entry.id}>{entry.control(context)}</Fragment>
        ) : (
          <Command
            key={entry.id}
            icon={state.icon ?? entry.icon}
            label={state.label ?? entry.name}
            title={state.tooltip ?? entry.tooltip}
            disabled={state.disabled ?? false}
            active={state.active ?? false}
            pressed={state.pressed}
            primary={entry.primary ?? false}
            onClick={() => entry.run(context)}
          />
        ),
      )}
    </Group>
  );
}

export type RibbonProps = WorkbenchContext & {
  /** The result, legend and tool groups of the run shown, when it has results (M17.1). */
  results?: ReactNode;
};

export function Ribbon(props: RibbonProps) {
  const { selected, open, analysis, hasResults } = props;
  const context = tabOf(selected, hasResults);
  const [tab, setTab] = useState<RibbonTab>(context);
  // Opening another item in the tree brings its tab forward.
  useEffect(() => setTab(context), [context]);
  const groups = TABS.find(({ id }) => id === tab)?.groups ?? [];
  // The groups of the run shown are drawn by the result ribbon, in the place of the first of them.
  const firstOfRun = groups.findIndex((group) => !needsWorkbench(group.entries));
  return (
    <div className="ribbon" role="toolbar" aria-label="Ribbon">
      <div className="ribbon-tabs" role="tablist" aria-label="Ribbon tabs">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`ribbon-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="ribbon-panel"
            className="ribbon-tab"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="ribbon-panel" id="ribbon-panel" role="tabpanel" aria-labelledby={`ribbon-tab-${tab}`}>
        {groups.map((group, index) =>
          needsWorkbench(group.entries) ? (
            <CommandGroup key={group.label} label={group.label} entries={group.entries} context={props} />
          ) : index === firstOfRun ? (
            <Fragment key="run">{hasResults && props.results}</Fragment>
          ) : null,
        )}
        {tab === "setup" && !open && (
          <p className="ribbon-note">Upload a STEP file and start the setup to add materials, supports and loads.</p>
        )}
        {tab === "setup" && open && analysis === "modal" && (
          <p className="ribbon-note">A modal analysis takes no loads: it finds the natural frequencies as held.</p>
        )}
        {tab === "results" && !hasResults && open && <p className="ribbon-note">Solve the simulation to see its results here.</p>}
      </div>
    </div>
  );
}
