// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of the workflow (M19.1): the geometry, the analysis type, the bodies
// and bonds, materials, supports, loads, the mesh and its local sizes, the run's start and the
// doors to the results and the report. Each only calls what the tree and the settings panels
// already do, so every command stays reachable there too (ADR-094).
//
// An entry's name and tooltip are the ones the ribbon shows today; its workspace, tab and group
// are where SPEC 13.3 places the command, which the ribbon follows from M19.2a on (ADR-175).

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

/** Short ribbon labels; the full kind names are the buttons' tooltips. */
const SUPPORT_LABELS: Record<SupportType, string> = {
  fixed: "Fixed",
  displacement: "Displacement",
  frictionless: "Frictionless",
  elastic: "Elastic",
};

const LOAD_LABELS: Record<LoadType, string> = {
  pressure: "Pressure",
  force: "Force",
  remote: "Remote",
  hydrostatic: "Hydrostatic",
  gravity: "Gravity",
  centrifugal: "Centrifugal",
  temperature: "Temperature change",
  fixed_temperature: "Fixed temperature",
  heat_flux: "Heat flux",
  convection: "Convection",
  radiation: "Radiation",
  heat_generation: "Heat generation",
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

const supports: WorkbenchCommand[] = (Object.keys(supportKinds) as SupportType[]).map((type) =>
  command({
    id: `supports.${type}`,
    name: SUPPORT_LABELS[type],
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

const loads: WorkbenchCommand[] = (Object.keys(loadKinds) as LoadType[]).map((type) =>
  command({
    id: `loads.${type}`,
    name: LOAD_LABELS[type],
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

export const WORKBENCH_COMMANDS: readonly WorkbenchCommand[] = [
  command({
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
  }),
  command({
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
  }),
  command({
    id: "geometry.bodies",
    name: "Body list",
    tooltip: "Each body's material and whether it is solved",
    icon: Box,
    level: 1,
    workspace: "prepare",
    tab: "Geometry",
    group: "Inspect",
    state: opens("bodies"),
    run: ({ onOpen }) => onOpen("bodies"),
  }),
  command({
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
  }),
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
  ...supports,
  ...loads,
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
    id: "mesh.size.faces",
    name: "On faces",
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
    name: "On edges",
    tooltip: "A finer size on edges you pick in the viewer",
    icon: Spline,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Size",
    state: afterSetup,
    run: ({ onAddLocal }) => onAddLocal("edges"),
  }),
  command({
    id: "mesh.size.bodies",
    name: "On bodies",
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
    id: "solve.control",
    name: "Solver and estimate",
    tooltip: "Equation solver, estimate and stop limit",
    icon: Cpu,
    // Its panel holds the estimate and the stop limit, which are L1, beside the solver, which is L2.
    level: 1,
    workspace: "solve",
    tab: "Solve",
    group: "Run",
    state: opens("control"),
    run: ({ onOpen }) => onOpen("control"),
  }),
  command({
    id: "solve.run",
    name: "Solve",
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
    name: "Stop",
    tooltip: "Cancel the job that is solving",
    icon: CircleStop,
    level: 1,
    workspace: "solve",
    tab: "Solve",
    group: "Run",
    state: ({ cancel }) => (cancel === null ? { disabled: true, tooltip: "Nothing is solving" } : {}),
    run: ({ cancel }) => cancel?.(),
  }),
  command({
    id: "results.details",
    name: "Result details",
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
    name: "Report",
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
