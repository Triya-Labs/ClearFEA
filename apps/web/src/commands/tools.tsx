// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of the Tools tab (SPEC 13.3, M19.2a), which is the same in every
// workspace: those of 13.3 that the interface already does somewhere. The unit system is the
// title bar's list, the start page is the way back to the projects, the section view and the
// render mode are the viewer's own tools, and the user guide is the page the landing page links.
// The keyboard map lists every key of the workbench (M19.12a, ADR-203); Section view's key is `x`.
// New project and Open lead to the projects, where a project is started or picked, as the title
// bar's app menu does with the same entries (M19.2c, ADR-180). Show all brings back every hidden
// body and face, and Named views opens the simulation's saved views (M19.11d, ADR-202). Model info
// counts the open model's bodies, faces, nodes and elements (M19.12d, ADR-208). Feedback opens the
// dialog a note is written in (M22.6a, ADR-346). Examples opens the start page on its Examples tab,
// and Duplicate copies the open project as the start page's Duplicate does and opens the copy
// (M22.7, ADR-364). Undo and redo is an entry that starts nothing until the task that builds it
// switches it on (M19.2b, ADR-178); the ribbon does not draw it until then (M25.3, ADR-348 item 5).

import { Bookmark, BookOpen, Copy, Eye, FilePlus, FolderOpen, House, Info, Keyboard, LibraryBig, MessageSquare, Paintbrush, Scissors, Undo2 } from "lucide-react";
import { DOCS_PATH } from "../docs/address";
import { at, notYet } from "./greyed";
import { afterSetup } from "./workbench";
import type { ActionCommand, ControlCommand, WorkbenchCommand, WorkbenchContext } from "./types";

const PLACE = { needs: "workbench", planned: null, cut: null, shortcut: null, level: 1, workspace: "every", tab: "Tools" } as const;

type Placed = "kind" | "planned" | "cut" | "shortcut" | "level" | "workspace" | "tab";

const command = (draft: Omit<ActionCommand<WorkbenchContext>, Placed> & { shortcut?: string }): WorkbenchCommand => ({
  kind: "action",
  ...PLACE,
  ...draft,
});

const list = (draft: Omit<ControlCommand<WorkbenchContext>, Placed | "icon">): WorkbenchCommand => ({
  kind: "control",
  icon: null,
  ...PLACE,
  ...draft,
});

const UNITS_TOOLTIP = "Units offered first and used for results. Values keep the unit they were entered in.";

const inTools = (group: string) => at("every", "Tools", group);

export const TOOLS_COMMANDS: readonly WorkbenchCommand[] = [
  command({
    id: "tools.info",
    name: "Model info",
    tooltip: "Bodies, faces, nodes and elements of the model, its analysis type and unit system",
    icon: Info,
    group: "Model",
    run: ({ onModelInfo }) => onModelInfo(),
    state: afterSetup,
  }),
  list({
    id: "tools.units",
    name: "Units",
    tooltip: UNITS_TOOLTIP,
    group: "Model",
    parts: ({ units }) => [
      {
        kind: "field",
        key: "units",
        label: "Units",
        select: "wide",
        node: (
          <label className="ribbon-field">
            <span>Units</span>
            <select value={units.value} disabled={units.disabled} title={UNITS_TOOLTIP} onChange={(event) => units.onChange(event.target.value)}>
              {units.systems.map((system) => (
                <option key={system.id} value={system.id}>
                  {system.name}
                </option>
              ))}
            </select>
          </label>
        ),
      },
    ],
  }),
  command({
    id: "tools.start",
    name: "Start page",
    tooltip: "Go to your projects",
    icon: House,
    group: "File",
    run: ({ onHome }) => onHome(),
  }),
  command({
    id: "tools.new",
    name: "New project",
    tooltip: "Go to your projects and start a new one",
    icon: FilePlus,
    group: "File",
    run: ({ onNewProject }) => onNewProject(),
  }),
  command({
    id: "tools.examples",
    name: "Examples",
    tooltip: "Go to the start page's examples, which open read-only and can be copied into your projects",
    icon: LibraryBig,
    group: "File",
    run: ({ onExamples }) => onExamples(),
  }),
  command({
    id: "tools.open",
    name: "Open",
    tooltip: "Open another of your projects from the list of projects",
    icon: FolderOpen,
    group: "File",
    run: ({ onHome }) => onHome(),
  }),
  command({
    id: "tools.duplicate",
    name: "Duplicate",
    tooltip: "Copy this project, its geometries and setups but not its meshes, runs or reports, and open the copy",
    icon: Copy,
    group: "File",
    run: ({ duplicate }) => {
      if (duplicate.unavailable === null) duplicate.run();
    },
    state: ({ duplicate }) => (duplicate.unavailable === null ? {} : { disabled: true, tooltip: duplicate.unavailable }),
  }),
  command({
    id: "tools.showall",
    name: "Show all",
    tooltip: "Show every hidden body and face",
    icon: Eye,
    group: "View",
    run: ({ tools }) => tools.current?.showAll(),
  }),
  command({
    id: "tools.section",
    name: "Section view",
    tooltip: "Cut the model with a plane and look inside, or take the cut away",
    shortcut: "X",
    icon: Scissors,
    group: "View",
    run: ({ tools }) => tools.current?.cut(),
  }),
  command({
    id: "tools.render",
    name: "Render mode",
    tooltip: "Shaded, see-through or lines alone (F6 moves to the next)",
    icon: Paintbrush,
    group: "View",
    run: ({ tools }) => tools.current?.style(),
  }),
  command({
    id: "tools.views",
    name: "Named views",
    tooltip: "Save the camera, hidden bodies and result display under a name, and go back to them",
    icon: Bookmark,
    group: "View",
    run: ({ tools }) => tools.current?.views?.(),
    state: afterSetup,
  }),
  // SPEC 13.3 marks it G (good-to-have); no task of the launch gate builds it yet.
  notYet(inTools("History"), { id: "tools.undo", name: "Undo and redo", full: "Undo and redo of setup edits", icon: Undo2 }),
  command({
    id: "tools.guide",
    name: "User guide",
    tooltip: "Open the documentation in a new tab: every command and setting, with pictures",
    icon: BookOpen,
    group: "Help",
    run: () => void window.open(DOCS_PATH, "_blank", "noopener,noreferrer"),
  }),
  command({
    id: "tools.keys",
    name: "Keyboard map",
    tooltip: "Every key of the workbench and what it does",
    icon: Keyboard,
    group: "Help",
    run: ({ onKeyboardMap }) => onKeyboardMap(),
  }),
  command({
    id: "tools.feedback",
    name: "Feedback",
    tooltip: "Write a note about ClearFEA. The project and run identifiers and the browser details go with it, never the model",
    icon: MessageSquare,
    group: "Help",
    run: ({ onFeedback }) => onFeedback(),
  }),
];
