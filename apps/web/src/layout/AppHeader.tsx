// SPDX-License-Identifier: AGPL-3.0-or-later
// The bar across the top of the workbench (UI redesign, ADR-094; SPEC 13.1, M19.2c): the app
// menu behind the ClearFEA mark, the way back to the projects home (M14.3), the project's name,
// the open geometry's file and whether the setup is saved, the workspace switcher (13.2, M19.2a),
// command search (13.5, M19.10), the solver time used today (M18.4) and, where the server offers
// it, the load indicator beside it (17.15 `load`, M22.3), the notifications bell (13.8, M22.6b),
// help, the light or dark theme and the user menu. The project's unit system moved to the status bar (13.1).
// Since M25.8 (ADR-348 items 1 and 12) the bar stands on the canvas the cards float over, in the
// theme's colours; the save state is an icon with its words in its name and tooltip; and the open
// geometry's file name is shown only where the window has the room (it is the tree's first row).

import type { GeometryView } from "@clearfea/spec";
import { ChevronRight, CircleAlert, CircleCheck, CircleDot, FileBox, House, LoaderCircle, Moon, PanelLeft, PanelRight, Sun } from "lucide-react";
import type { ReactNode } from "react";
import type { Workspace } from "../commands/types";
import { WORKSPACES, type WorkspaceMarks } from "../commands/workspaces";
import type { SaveState, Setup } from "../setup/useSimulation";
import { LoadIndicator } from "./LoadIndicator";
import { markLabels } from "./SimulationTree";
import type { Theme } from "./theme";

/** The corners of the mark's band of elements, outer arc first, then the inner arc back (48 by 48 box). */
const MARK_NODES: [number, number][] = [
  [39.3, 11.1],
  [27.5, 4.3],
  [14.0, 6.7],
  [5.2, 17.2],
  [5.2, 30.8],
  [14.0, 41.3],
  [27.5, 43.7],
  [39.3, 36.9],
  [31.3, 17.9],
  [25.6, 14.6],
  [19.2, 15.8],
  [15.1, 20.8],
  [15.1, 27.2],
  [19.2, 32.2],
  [25.6, 33.4],
  [31.3, 30.1],
];

/**
 * The ClearFEA mark (M22.16): the letter C as a band of triangular elements with their nodes.
 * Its colours are the theme's (`.logo-mark` in styles.css), so it reads on a light page, a dark
 * one and the title bar alike. The browser tab's icon is `public/favicon.svg`.
 */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="logo-mark">
      <path
        className="logo-mark-band"
        d="M39.3 11.1L27.5 4.3L14.0 6.7L5.2 17.2L5.2 30.8L14.0 41.3L27.5 43.7L39.3 36.9L31.3 30.1L25.6 33.4L19.2 32.2L15.1 27.2L15.1 20.8L19.2 15.8L25.6 14.6L31.3 17.9Z"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        className="logo-mark-web"
        d="M31.3 17.9L27.5 4.3L25.6 14.6M25.6 14.6L14.0 6.7L19.2 15.8M19.2 15.8L5.2 17.2L15.1 20.8M15.1 20.8L5.2 30.8L15.1 27.2M15.1 27.2L14.0 41.3L19.2 32.2M19.2 32.2L27.5 43.7L25.6 33.4M25.6 33.4L39.3 36.9L31.3 30.1"
        fill="none"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {MARK_NODES.map(([x, y]) => (
        <circle key={`${x} ${y}`} className="logo-mark-node" cx={x} cy={y} r="2.1" />
      ))}
    </svg>
  );
}

function saveText(save: SaveState): string {
  switch (save.kind) {
    case "saved":
      return "All changes saved.";
    case "unsaved":
      return "Unsaved changes: Enter saves, Esc discards.";
    case "saving":
      return "Saving…";
    case "invalid":
      return `Not saved: ${save.problems.join(" ")}`;
    case "failed":
      return `Not saved: ${save.problem}`;
  }
}

/** How many of a workspace's notes its tooltip gives before it says there are more. */
const NOTES_SHOWN = 3;

/**
 * The workspace switcher (SPEC 13.2): Prepare, Model, Solve and Results, the one shown marked.
 * Each carries the worst mark of the tree nodes that belong to it (rule 3), drawn as the tree
 * draws it, and says in its tooltip what the workspace is for, its key and what it waits for.
 */
export function WorkspaceSwitcher({
  workspace,
  marks,
  onChange,
}: {
  workspace: Workspace;
  marks: WorkspaceMarks;
  onChange: (next: Workspace) => void;
}) {
  return (
    <div className="workspace-switcher" role="tablist" aria-label="Workspaces">
      {WORKSPACES.map(({ id, name, purpose, shortcut }) => {
        const status = marks[id];
        const waiting = status === null || status.mark === "complete" ? [] : status.notes;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            className="workspace-tab"
            aria-selected={workspace === id}
            aria-controls="ribbon-panel"
            aria-keyshortcuts={shortcut.replace("Ctrl+", "Control+")}
            aria-label={status === null ? name : `${name}, ${markLabels[status.mark]}`}
            title={[
              `${purpose} (${shortcut}).`,
              ...waiting.slice(0, NOTES_SHOWN),
              ...(waiting.length > NOTES_SHOWN ? [`And ${waiting.length - NOTES_SHOWN} more in the tree.`] : []),
            ].join(" ")}
            onClick={() => onChange(id)}
          >
            <span>{name}</span>
            {status !== null && <span className={`mark mark-${status.mark}`} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

export function AppHeader({
  project,
  onHome,
  geometry,
  setup,
  save,
  appMenu,
  meter,
  switcher,
  search,
  bell,
  help,
  userMenu,
  theme,
  onTheme,
  treeShown,
  settingsShown,
  onToggleTree,
  onToggleSettings,
  readOnly,
  actions,
}: {
  /** The open project's name, once it has loaded. */
  project: string | null;
  onHome: () => void;
  geometry: GeometryView | null;
  setup: Setup;
  save: SaveState;
  /** The app menu (M19.2c), drawn as the ClearFEA mark. */
  appMenu: ReactNode;
  /** The usage meter (M18.4), when it is shown; the load indicator (M22.3) goes beside it. */
  meter?: ReactNode;
  /** The workspace switcher (M19.2a). */
  switcher?: ReactNode;
  /** Command search (M19.10), beside the switcher. */
  search?: ReactNode;
  /** The notifications bell (M22.6b), for a signed-in person. */
  bell?: ReactNode;
  /** The help menu (M19.2c). */
  help?: ReactNode;
  /** The user menu (M19.2c): Profile, Usage, Admin and Sign out. */
  userMenu?: ReactNode;
  theme: Theme;
  onTheme: (next: Theme) => void;
  treeShown: boolean;
  settingsShown: boolean;
  onToggleTree: () => void;
  onToggleSettings: () => void;
  /** In the read-only workbench (M19.7b): said in place of the save state, which never changes. */
  readOnly?: ReactNode;
  /** Commands of the title bar before help, such as an example's Copy to my projects (M19.7b). */
  actions?: ReactNode;
}) {
  const problem = save.kind === "invalid" || save.kind === "failed";
  const SaveIcon =
    save.kind === "saving" ? LoaderCircle : problem ? CircleAlert : save.kind === "unsaved" ? CircleDot : CircleCheck;
  return (
    <header className="app-header">
      <div className="app-brand">{appMenu}</div>
      <button
        type="button"
        className="header-icon"
        aria-pressed={treeShown}
        title={treeShown ? "Hide the model tree" : "Show the model tree"}
        aria-label="Model tree panel"
        onClick={onToggleTree}
      >
        <PanelLeft size={17} aria-hidden="true" />
      </button>
      <div className="app-document">
        <button type="button" className="app-home-link" title="Go to your projects" onClick={onHome}>
          <House size={15} aria-hidden="true" />
          Projects
        </button>
        {project !== null && (
          <>
            <ChevronRight size={14} aria-hidden="true" className="app-crumb" />
            <span className="app-project" title={project}>
              {project}
            </span>
          </>
        )}
        {geometry !== null && (
          <span className="app-file" title={geometry.name}>
            <FileBox size={15} aria-hidden="true" />
            {geometry.name}
          </span>
        )}
        {readOnly}
        {readOnly === undefined && setup.kind === "open" && (
          // The save state is an icon; its words are its name and its tooltip (M25.8, ADR-348 item 12).
          // What was not saved also says so beside the icon, since a colour alone is not read.
          <SaveMark problem={problem} kind={save.kind} words={saveText(save)}>
            <SaveIcon size={15} aria-hidden="true" className={save.kind === "saving" ? "spin" : undefined} />
            {problem && <span className="app-save-words">Not saved</span>}
          </SaveMark>
        )}
      </div>
      {switcher}
      {search}
      <div className="app-header-tools">
        {actions}
        {meter !== undefined && <LoadIndicator />}
        {meter}
        {bell}
        {help}
        <button
          type="button"
          className="header-icon"
          title={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
          aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
          onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="header-icon"
          aria-pressed={settingsShown}
          title={settingsShown ? "Hide the settings" : "Show the settings"}
          aria-label="Settings panel"
          onClick={onToggleSettings}
        >
          <PanelRight size={17} aria-hidden="true" />
        </button>
        {userMenu}
      </div>
    </header>
  );
}

/** The save state's mark: a status, or an alert where saving failed, named by its words. */
function SaveMark({
  problem,
  kind,
  words,
  children,
}: {
  problem: boolean;
  kind: string;
  words: string;
  children: ReactNode;
}) {
  const className = `app-save app-save-${kind}`;
  return problem ? (
    <span className={className} role="alert" aria-label={words} title={words}>
      {children}
    </span>
  ) : (
    <span className={className} role="status" aria-label={words} title={words}>
      {children}
    </span>
  );
}
