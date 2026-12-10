// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of the Tools tab (SPEC 13.3, M19.2a), which is the same in every
// workspace: those of 13.3 that the interface already does somewhere. The unit system is the
// title bar's list, the start page is the way back to the projects, the section view and the
// render mode are the viewer's own tools, and the user guide is the page the landing page links.
// The others of 13.3's Tools table (model info, new project, examples, open, duplicate, show all,
// named views, undo and redo, keyboard map, feedback) join with the tasks that build them.

import { BookOpen, House, Paintbrush, Scissors } from "lucide-react";
import { USER_GUIDE_URL } from "../landing/content";
import type { ActionCommand, ControlCommand, WorkbenchCommand, WorkbenchContext } from "./types";

const PLACE = { needs: "workbench", planned: false, shortcut: null, level: 1, workspace: "every", tab: "Tools" } as const;

type Placed = "kind" | "planned" | "shortcut" | "level" | "workspace" | "tab";

const command = (draft: Omit<ActionCommand<WorkbenchContext>, Placed>): WorkbenchCommand => ({ kind: "action", ...PLACE, ...draft });

const list = (draft: Omit<ControlCommand<WorkbenchContext>, Placed | "icon">): WorkbenchCommand => ({
  kind: "control",
  icon: null,
  ...PLACE,
  ...draft,
});

const UNITS_TOOLTIP = "Units offered first and used for results. Values keep the unit they were entered in.";

export const TOOLS_COMMANDS: readonly WorkbenchCommand[] = [
  list({
    id: "tools.units",
    name: "Units",
    tooltip: UNITS_TOOLTIP,
    group: "Model",
    control: ({ units }) => (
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
    id: "tools.section",
    name: "Section view",
    tooltip: "Cut the model with a plane and look inside, or take the cut away",
    icon: Scissors,
    group: "View",
    run: ({ tools }) => tools.current?.cut(),
  }),
  command({
    id: "tools.render",
    name: "Render mode",
    tooltip: "Shaded, see-through or lines alone",
    icon: Paintbrush,
    group: "View",
    run: ({ tools }) => tools.current?.style(),
  }),
  command({
    id: "tools.guide",
    name: "User guide",
    tooltip: "Open the user guide in a new tab",
    icon: BookOpen,
    group: "Help",
    run: () => void window.open(USER_GUIDE_URL, "_blank", "noopener,noreferrer"),
  }),
];
