// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of the workflow (M19.1): the geometry, the analysis type, the bodies
// and bonds, materials, supports, loads, the mesh and its local sizes, the run's start and the
// doors to the results and the report. Each only calls what the tree and the settings panels
// already do, so every command stays reachable there too (ADR-094).
//
// An entry's name, workspace, tab and group are the ones SPEC 13.3 gives the command, and the
// entries stand in 13.3's order, which is the order the ribbon draws them in (M19.2a, ADR-176).
// A tooltip says what the command does, as it did before the four workspaces.

import { analysisLoads, loadKinds, supportKinds } from "@clearfea/spec";
import {
  Activity,
  ArrowDown,
  ArrowDownToLine,
  ArrowRightLeft,
  Box,
  Boxes,
  ChartColumn,
  CircleStop,
  Cpu,
  Droplets,
  FileText,
  FileUp,
  Flame,
  Grid3x3,
  Layers,
  Library,
  Link2,
  Lock,
  type LucideIcon,
  Move3d,
  MoveRight,
  Play,
  Radiation,
  RotateCw,
  SlidersHorizontal,
  Spline,
  Square,
  Sun,
  Thermometer,
  ThermometerSun,
  Waves,
  Weight,
  Wind,
} from "lucide-react";
import type { LoadType, SupportType } from "../setup/spec";
import type { ActionCommand, CommandState, Level, WorkbenchCommand, WorkbenchContext } from "./types";

type Draft = Omit<ActionCommand<WorkbenchContext>, "kind" | "planned" | "shortcut">;

/** A command that exists today and that no key starts yet (the keys arrive with M19.12a). */
const command = (draft: Draft): WorkbenchCommand => ({ kind: "action", needs: "workbench", planned: false, shortcut: null, ...draft });

const NEEDS_SETUP = "Start the setup first.";

/** A command that waits for the setup: greyed, with the reason as its tooltip, until it has started. */
const afterSetup = (context: WorkbenchContext): CommandState => (context.open ? {} : { disabled: true, tooltip: NEEDS_SETUP });

/** A command that opens a tree item's panel once the setup has started, and is marked while it is open. */
const opens = (item: string) => (context: WorkbenchContext): CommandState => ({
  ...afterSetup(context),
  active: context.selected === item,
});

export const SUPPORT_ICONS: Record<SupportType, LucideIcon> = {
  fixed: Lock,
  displacement: MoveRight,
  frictionless: ArrowRightLeft,
  elastic: Waves,
};

export const LOAD_ICONS: Record<LoadType, LucideIcon> = {
  pressure: ArrowDownToLine,
  force: ArrowDown,
  remote: Move3d,
  hydrostatic: Droplets,
  gravity: Weight,
  centrifugal: RotateCw,
  temperature: Thermometer,
  fixed_temperature: ThermometerSun,
  heat_flux: Sun,
  convection: Wind,
  radiation: Radiation,
  heat_generation: Flame,
};

/** The supports under the names of SPEC 13.3, in its order; the kinds' own names are the tooltips. */
const SUPPORT_NAMES: Record<SupportType, string> = {
  fixed: "Fixed",
  displacement: "Displacement",
  frictionless: "Frictionless",
  elastic: "Elastic support",
};

/** The loads under the names of SPEC 13.3, group by group in its order: a centrifugal load is
 * its "Rotational velocity", a temperature change on every body its "Thermal condition" (2.2)
 * and a fixed temperature the "Temperature" of its thermal loads. */
const LOAD_NAMES: Record<LoadType, string> = {
  force: "Force",
  pressure: "Pressure",
  remote: "Remote force and moment",
  hydrostatic: "Hydrostatic pressure",
  gravity: "Gravity",
  centrifugal: "Rotational velocity",
  temperature: "Thermal condition",
  fixed_temperature: "Temperature",
  convection: "Convection",
  heat_flux: "Heat flux",
  heat_generation: "Heat generation",
  radiation: "Radiation",
};

/** The supports SPEC 13.3 marks L2; the others are L1. */
const SUPPORT_LEVELS: Partial<Record<SupportType, Level>> = { elastic: 2 };

/** Where SPEC 13.3 places each load, by the group of its Loads tab, and the ones it marks L2. */
const LOAD_GROUPS: Record<LoadType, "Structural" | "Body" | "Thermal"> = {
  pressure: "Structural",
  force: "Structural",
  remote: "Structural",
  hydrostatic: "Structural",
  gravity: "Body",
  centrifugal: "Body",
  temperature: "Body",
  fixed_temperature: "Thermal",
  heat_flux: "Thermal",
  convection: "Thermal",
  radiation: "Thermal",
  heat_generation: "Thermal",
};

const LOAD_LEVELS: Partial<Record<LoadType, Level>> = { remote: 2, hydrostatic: 2, centrifugal: 2, radiation: 2, heat_generation: 2 };

/** What a load is put on, as its tooltip ends. */
function loadTarget(type: LoadType): string {
  if (type === "gravity" || type === "centrifugal" || type === "temperature") return " on every body";
  return type === "heat_generation" ? " in the bodies you tick" : " on the faces selected in the viewer";
}

const supports: WorkbenchCommand[] = (Object.keys(SUPPORT_NAMES) as SupportType[]).map((type) =>
  command({
    id: `supports.${type}`,
    name: SUPPORT_NAMES[type],
    tooltip: `${supportKinds[type]} on the faces selected in the viewer`,
    icon: SUPPORT_ICONS[type],
    level: SUPPORT_LEVELS[type] ?? 1,
    workspace: "model",
    tab: "Supports",
    group: "Structural",
    // Supports belong to the analyses with a static step and to a modal one.
    state: ({ open, analysis }) => ({ hidden: analysis === null || analysis === "steady_thermal", disabled: !open }),
    run: (context) => context.onAddSupport(type),
  }),
);

const loads: WorkbenchCommand[] = (Object.keys(LOAD_NAMES) as LoadType[]).map((type) =>
  command({
    id: `loads.${type}`,
    name: LOAD_NAMES[type],
    tooltip: `${loadKinds[type]}${loadTarget(type)}`,
    icon: LOAD_ICONS[type],
    level: LOAD_LEVELS[type] ?? 1,
    workspace: "model",
    tab: "Loads",
    group: LOAD_GROUPS[type],
    // Offered when the analysis type takes the load.
    state: ({ open, analysis }) => ({ hidden: analysis === null || !analysisLoads[analysis].includes(type), disabled: !open }),
    run: (context) => context.onAddLoad(type),
  }),
);

const importStep = command({
  id: "geometry.import",
  name: "Import STEP",
  tooltip: "Upload a STEP file and confirm its length unit",
  icon: FileUp,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Import",
  state: ({ selected }) => ({ active: selected === "geometry" }),
  run: ({ onOpen }) => onOpen("geometry"),
});

const bodies = command({
  id: "geometry.bodies",
  name: "Bodies",
  tooltip: "Each body's material and whether it is solved",
  icon: Box,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Inspect",
  state: opens("bodies"),
  run: ({ onOpen }) => onOpen("bodies"),
});

const mesh: WorkbenchCommand[] = [
  command({
    id: "mesh.settings",
    name: "Settings",
    tooltip: "Element size, order and quality",
    icon: SlidersHorizontal,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Mesh",
    state: opens("mesh"),
    run: ({ onOpen }) => onOpen("mesh"),
  }),
  command({
    id: "mesh.generate",
    name: "Generate",
    tooltip: "Make the mesh with the settings as they are",
    icon: Grid3x3,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Mesh",
    primary: true,
    state: ({ generate }) => (generate.disabled === null ? {} : { disabled: true, tooltip: generate.disabled }),
    run: ({ generate }) => generate.run(),
  }),
  command({
    id: "mesh.size.bodies",
    name: "Body size",
    tooltip: "Another size for whole bodies",
    icon: Boxes,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Size",
    state: afterSetup,
    run: ({ onAddLocal }) => onAddLocal("bodies"),
  }),
  command({
    id: "mesh.size.faces",
    name: "Face size",
    tooltip: "A finer size on the faces selected in the viewer",
    icon: Square,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Size",
    state: afterSetup,
    run: ({ onAddLocal }) => onAddLocal("faces"),
  }),
  command({
    id: "mesh.size.edges",
    name: "Edge size",
    tooltip: "A finer size on edges you pick in the viewer",
    icon: Spline,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Size",
    state: afterSetup,
    run: ({ onAddLocal }) => onAddLocal("edges"),
  }),
];

const materials: WorkbenchCommand[] = [
  command({
    id: "materials.new",
    name: "New material",
    tooltip: "Add an empty material to fill in",
    icon: Layers,
    level: 1,
    workspace: "model",
    tab: "Materials",
    group: "Materials",
    state: afterSetup,
    run: ({ onAddMaterial }) => onAddMaterial(),
  }),
  command({
    id: "materials.library",
    name: "Library",
    tooltip: "Pick a material from the library or your saved materials",
    icon: Library,
    level: 1,
    workspace: "model",
    tab: "Materials",
    group: "Materials",
    state: opens("materials"),
    run: ({ onOpen }) => onOpen("materials"),
  }),
];

const bonds = command({
  id: "connections.bonds",
  name: "Bonds",
  tooltip: "Where the bodies touch and are tied",
  icon: Link2,
  level: 1,
  workspace: "model",
  tab: "Connections",
  group: "Bonds",
  state: (context) => ({
    ...(context.multiBody ? {} : { disabled: true, tooltip: "Bonds join two or more bodies" }),
    ...opens("bonds")(context),
  }),
  run: ({ onOpen }) => onOpen("bonds"),
});

const analysisType = command({
  id: "analysis.type",
  name: "Analysis type",
  tooltip: "Linear static, steady-state thermal, thermal stress or modal",
  icon: Activity,
  level: 1,
  workspace: "model",
  tab: "Analysis",
  group: "Type",
  state: opens("analysis"),
  run: ({ onOpen }) => onOpen("analysis"),
});

const solve: WorkbenchCommand[] = [
  command({
    id: "solve.control",
    // SPEC 13.3 has no one command for the simulation control's panel, which holds the estimate
    // and the stop limit beside the solver. It stands under the first of them (ADR-176).
    name: "Estimate",
    tooltip: "Equation solver, estimate and stop limit",
    icon: Cpu,
    // The estimate and the stop limit are L1; the solver beside them is L2.
    level: 1,
    workspace: "solve",
    tab: "Solve",
    group: "Run",
    state: opens("control"),
    run: ({ onOpen }) => onOpen("control"),
  }),
  command({
    id: "solve.run",
    name: "Run",
    tooltip: "Solve with the stop limit at 3 × the estimate",
    icon: Play,
    level: 1,
    workspace: "solve",
    tab: "Solve",
    group: "Run",
    primary: true,
    state: ({ solve }) => (solve.disabled === null ? {} : { disabled: true, tooltip: solve.disabled }),
    run: ({ solve }) => solve.run(),
  }),
  command({
    id: "solve.cancel",
    name: "Cancel",
    tooltip: "Cancel the job that is solving",
    icon: CircleStop,
    level: 1,
    workspace: "solve",
    tab: "Solve",
    group: "Run",
    state: ({ cancel }) => (cancel === null ? { disabled: true, tooltip: "Nothing is solving" } : {}),
    run: ({ cancel }) => cancel?.(),
  }),
];

/** The commands of Prepare, Model and Solve, in the order of SPEC 13.3. */
export const SETUP_COMMANDS: readonly WorkbenchCommand[] = [
  importStep,
  bodies,
  ...mesh,
  ...materials,
  bonds,
  ...supports,
  ...loads,
  analysisType,
  ...solve,
];

/**
 * The two commands of Results that open a panel of the tree and need no run with results: the
 * run's own panel and the report's. They follow the commands of the run shown in the registry,
 * which is where SPEC 13.3 has them in their groups.
 */
export const RESULT_DOORS: readonly WorkbenchCommand[] = [
  command({
    id: "results.details",
    // SPEC 13.3 has no one command for the run's panel, which holds the largest values, the
    // reactions, the export files and the run record. It stands under "Reactions" (ADR-176).
    name: "Reactions",
    tooltip: "Largest values, reactions, export and the run record",
    icon: ChartColumn,
    level: 1,
    workspace: "results",
    tab: "Results",
    group: "Query",
    state: ({ open, selected, hasResults }) => ({
      disabled: !open,
      active: selected === "run",
      ...(hasResults ? {} : { tooltip: "Solve the simulation to see results" }),
    }),
    run: ({ onOpen }) => onOpen("run"),
  }),
  command({
    id: "report.open",
    // The report's panel holds its sections, title block and figures and makes the files; the
    // command that opens it stands under "Generate (Word, PDF)" (ADR-176).
    name: "Generate",
    tooltip: "Make the Word and PDF report",
    icon: FileText,
    level: 1,
    workspace: "results",
    tab: "Report",
    group: "Report",
    state: opens("report"),
    run: ({ onOpen }) => onOpen("report"),
  }),
];
