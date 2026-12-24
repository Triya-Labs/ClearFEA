// SPDX-License-Identifier: AGPL-3.0-or-later
// The shape of an entry of the command registry (SPEC 13.3, M19.1). Every ribbon command is one
// entry: its name, tooltip, icon, level, workspace, tab and group, whether it is planned, its
// shortcut and what it does. A control that is a list, such as the contour or the number of
// bands, is an entry too, with its control as what it does. An entry is the same whatever the
// workbench shows; how it looks now (greyed, marked, pressed, under another label) is worked out
// from the context it is drawn in.
//
// Since M19.2a an entry's name is the one SPEC 13.3 gives the command. Where the ribbon has
// several controls for one command of 13.3 (the legend's colours, bands and range; the
// animation's play, stop and speed), they are that one entry's parts, each under its own label
// (ADR-173 reading 2, ADR-176). Since M25.3 a part is data the ribbon draws in the size its group
// has, and no frame is drawn round the parts of a command (ADR-348 item 4).
//
// Since M19.2b the registry holds every command of 13.3: what the workbench does not do yet is a
// greyed entry in its place, planned for a later block or not built yet (ADR-178). Since M25.3
// the ribbon draws none of them (ADR-348 item 5); the command search and the roadmap read them.

import type { AnalysisType, IsotropicMaterial, LocalMeshScope, RunView } from "@clearfea/spec";
import type { LucideIcon } from "lucide-react";
import type { MutableRefObject, ReactNode } from "react";
import type { ResultPanel, ViewerTools } from "../layout/Viewer";
import type { ExportKind } from "../setup/RunExport";
import type { ResultChoice } from "../setup/RunPanel";
import type { MeshControlAdd } from "../setup/meshControls";
import type { LoadType, SupportType } from "../setup/spec";

/** The complexity level of SPEC 0.6: 1 for L1 (Simple mode shows it), 2 and 3 for Advanced. */
export type Level = 1 | 2 | 3;

/** The four workspaces of SPEC 13.2. */
export type Workspace = "prepare" | "model" | "solve" | "results";

/** How a command looks now, where that differs from its entry. */
export type CommandState = {
  /** Not offered now, such as a load the analysis type does not take: it is not drawn. */
  hidden?: boolean;
  /** The label now, where it is not the entry's name ("Pause" while the shape moves). */
  label?: string;
  /** The tooltip now, where it is not the entry's: mostly why the command cannot be used. */
  tooltip?: string;
  /** The icon now, where it is not the entry's. */
  icon?: LucideIcon;
  disabled?: boolean;
  /** Whether the tree item this command opens is the one open. */
  active?: boolean;
  /** For a command that turns something on and off: whether it is on. */
  pressed?: boolean;
};

type Entry<Context> = {
  /** Its name in code; no two entries share one. */
  id: string;
  /** Its name as the ribbon shows it. */
  name: string;
  /** What it does, in a sentence; null for a list that shows none. */
  tooltip: string | null;
  /** Null for a list, which is drawn with its label and no icon. */
  icon: LucideIcon | null;
  level: Level;
  /** Where SPEC 13.3 places it: the workspace, and the tab and the group by their names there.
   * A command of the Tools tab, which is the same in every workspace, names "every". */
  workspace: Workspace | "every";
  tab: string;
  group: string;
  /** For a command of a later block, the block as SPEC 13.3 names it ("Phase 1", "Code_Aster
   * block"): not drawn in the ribbon and listed by the command search with a "planned" tag and
   * its block (SPEC 13.2 rule 6, 20.3; ADR-348 item 5).
   * Null for a launch command. */
  planned: string | null;
  /** For a command under the cut line of SPEC 20.2, its cut number; null for any other. */
  cut: number | null;
  /** Its key as SPEC 13.10 writes it, or null while no key starts it. */
  shortcut: string | null;
  /** How it looks in this context; left out when it always looks as its entry says. */
  state?: (context: Context) => CommandState;
};

/** A command that is a button: what it does is what a click starts. */
export type ActionCommand<Context> = Entry<Context> & {
  kind: "action";
  icon: LucideIcon;
  tooltip: string;
  /** Drawn as the step's main command (Generate, Solve). */
  primary?: boolean;
  run: (context: Context) => void;
};

/**
 * One control of a command that the ribbon works with a list or with several controls (M25.3):
 * a button, or a list with its label. The ribbon draws a part in the size its group has now, a
 * button large or as a small row and a list always as a row, so a part says what it is and
 * leaves how it is drawn to the ribbon.
 */
export type CommandPart =
  | {
      kind: "button";
      /** Its name among the command's parts; the ribbon knows it as `<entry id>:<key>`. */
      key: string;
      icon: LucideIcon;
      label: string;
      title: string;
      /** The longest label it ever shows, where that is not the one it shows now: the room it is given. */
      widest?: string;
      disabled?: boolean;
      /** For a part that turns something on and off: whether it is on. */
      pressed?: boolean;
      onClick: () => void;
    }
  | {
      kind: "field";
      key: string;
      /** The label the list is drawn with, for the room it is given. */
      label: string;
      /** The room of its menu: wide for names, narrow for a short word, tiny for a small number. */
      select: "wide" | "narrow" | "tiny";
      /** Drawn in the row of the list before it, as the approved drawing sets the legend's bands beside its colours. */
      beside?: boolean;
      /** The list itself: a `label.ribbon-field` holding its label and its menu. */
      node: ReactNode;
    };

/** A command that is a list or a number, or several controls: what it does is its parts. */
export type ControlCommand<Context> = Entry<Context> & {
  kind: "control";
  /** Its parts as its context has them now, in the order drawn; none when it has nothing to show. */
  parts: (context: Context) => readonly CommandPart[];
};

/**
 * A command of 13.3 that the workbench does not do yet (M19.2b): it starts nothing, and since
 * M25.3 the ribbon does not draw it (ADR-348 item 5); the command search lists it. A planned one carries its block (SPEC 13.2 rule 6); a launch command not
 * built yet carries none and says it is not available yet (ADR-173 reading 1). The task that
 * builds it makes it an action or a control in its place.
 */
export type GreyedCommand<Context> = Entry<Context> & {
  kind: "greyed";
  icon: LucideIcon;
  tooltip: string;
};

export type CommandEntry<Context> = ActionCommand<Context> | ControlCommand<Context> | GreyedCommand<Context>;

/** What the commands of the setup, the mesh and the run's start read and call: the workbench. */
export type WorkbenchContext = {
  /** The tree item open now: it marks the command that opened it. */
  selected: string;
  /**
   * For an account held to reading (M22.2): the reason the commands that write are greyed with,
   * the words of the line under the title bar. Null or left out for any other account.
   */
  held?: string | null;
  /**
   * Why Publish cannot be used on the run shown though this site offers it: the run is not the
   * person's own (an example's read-only page). Null or left out where it can (M22.5b).
   */
  publishUnavailable?: string | null;
  /** Whether the setup has started, so its commands can work. */
  open: boolean;
  analysis: AnalysisType | null;
  /** Whether a formula gives the thermal stress analysis's temperatures, so it takes no thermal load (M21.14, ADR-293). */
  temperaturesByFormula?: boolean;
  multiBody: boolean;
  hasResults: boolean;
  /** Whether the project shows a geometry, which Measure and Mass properties read (M22.24). */
  geometryShown: boolean;
  onOpen: (item: string) => void;
  onAddMaterial: (material?: IsotropicMaterial) => void;
  onAddSupport: (type: SupportType) => void;
  onAddLoad: (type: LoadType) => void;
  onAddLocal: (scope: LocalMeshScope) => void;
  /** Adds an item of the Mesh tab's Size or Method group beside the local sizes (M20.10f). */
  onAddMeshControl: (add: MeshControlAdd) => void;
  /** Saves the viewer's selection as a saved selection, or opens Saved selections when nothing is selected (M20.10d). */
  onSaveSelection: () => void;
  /** Adds the CAD file's NS_ names as saved selections and opens Saved selections (M20.10d). */
  onCadSelections: () => void;
  /** Generates the mesh, or null when it cannot be generated now (with the reason). */
  generate: { run: () => void; disabled: string | null };
  /** Starts a run with the default machine and stop limit, or null when it cannot start now. */
  solve: { run: () => void; disabled: string | null };
  /** Cancels the running job, or null when none is running. */
  cancel: (() => void) | null;
  /** Goes to the list of projects, the start page's place until it is built. */
  onHome: () => void;
  /** Goes to the list of projects with a new project's name asked for (M19.2c). */
  onNewProject: () => void;
  /** Goes to the start page on its Examples tab (M22.7). */
  onExamples: () => void;
  /**
   * Duplicate (M22.7): copies the open project as the start page's Duplicate does and opens the
   * copy; `unavailable` is why it cannot now (null when it can). For an account held to reading the
   * line under the title bar greys it instead (`held.ts`).
   */
  duplicate: { run: () => void; unavailable: string | null };
  /** The project's unit system: the systems offered, the one chosen and how to choose another. */
  units: { value: string; systems: readonly { id: string; name: string }[]; onChange: (system: string) => void; disabled: boolean };
  /** The viewer's own tools, which the Tools tab works. */
  tools: MutableRefObject<ViewerTools | null>;
  /** Opens the keyboard map (M19.12a). */
  onKeyboardMap: () => void;
  /** Opens the Feedback dialog (M22.6a). */
  onFeedback: () => void;
  /** Opens Model info (M19.12d). */
  onModelInfo: () => void;
  /** Runs the checks before a run and shows what they find in the Messages pane (SPEC 10.5, 13.3; M21.9). */
  onCheckModel: () => void;
  /**
   * The Mesh tab's Quality group (M20.9c): why its views cannot be used now (null when they can),
   * whether the elements are coloured by quality, and what each command does.
   */
  quality: {
    unavailable: string | null;
    coloured: boolean;
    report: () => void;
    worst: () => void;
    colour: () => void;
    section: () => void;
  };
  /** The Mesh tab's Export group (M20.10h): why the mesh cannot be exported now (null when it
   * can), and the dialog that writes its file. */
  meshExport: { unavailable: string | null; open: () => void };
};

/** What the commands of a finished run's results read and call: the run shown and its view. */
export type ResultContext = {
  run: RunView;
  /** The choice as the run can show it (runChoice). */
  choice: ResultChoice;
  onChange: (next: Partial<ResultChoice>) => void;
  /** The result panels open over the viewer. */
  panels: ReadonlySet<ResultPanel>;
  /** Opens a result panel, or closes it when it is open. */
  toggle: (panel: ResultPanel) => void;
  /** The viewer's cut plane, saved views and probes. */
  tools: MutableRefObject<ViewerTools | null>;
  /** The export file being prepared, if one is. */
  exporting: ExportKind | null;
  /** Whether a video or GIF of the view is being recorded. */
  recording: boolean;
  screenshot: () => void;
  record: () => void;
  /** Saves one cycle of the moving shape as a GIF (M21.11). */
  gif: () => void;
  save: (kind: ExportKind) => void;
};

/** An entry of the registry: a command with the context it needs named. */
export type WorkbenchCommand = CommandEntry<WorkbenchContext> & { needs: "workbench" };
export type ResultCommand = CommandEntry<ResultContext> & { needs: "run" };
export type RegistryEntry = WorkbenchCommand | ResultCommand;
