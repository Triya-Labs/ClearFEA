// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of the workflow (M19.1): the geometry, the analysis type, the bodies
// and bonds, materials, supports, loads, the mesh and its local sizes, the run's start and the
// doors to the results and the report. Each only calls what the tree and the settings panels
// already do, so every command stays reachable there too (ADR-094).
//
// An entry's name, workspace, tab and group are the ones SPEC 13.3 gives the command, and the
// entries stand in 13.3's order, which is the order the ribbon draws them in (M19.2a, ADR-176).
// A tooltip says what the command does, as it did before the four workspaces.
//
// Since M19.2b the lists of Prepare, Model and Solve hold every command of 13.3 in its place: a
// command the workbench does in a panel of the tree opens that panel (a door), and one it does
// not do yet is a greyed entry (`greyed.ts`, ADR-178).

import { loadKinds, loadsTaken, supportKinds } from "@clearfea/spec";
import {
  Activity,
  Anchor,
  ArrowDown,
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowRightToLine,
  Axis3d,
  Bandage,
  Blocks,
  BookmarkPlus,
  Box,
  Boxes,
  Calculator,
  ChartColumn,
  CircleDot,
  CircleStop,
  ClipboardCheck,
  Columns2,
  Combine,
  Cpu,
  Crosshair,
  Cylinder,
  Dot,
  Download,
  Droplets,
  Eraser,
  EyeOff,
  FileArchive,
  FileBox,
  FileCode,
  FileInput,
  FileOutput,
  FileText,
  FileUp,
  Flame,
  FlipHorizontal2,
  FoldVertical,
  Gauge,
  GitCompare,
  Globe,
  Grid2x2,
  Grid3x3,
  Hammer,
  Handshake,
  Heater,
  History,
  Images,
  Layers,
  Layers3,
  Library,
  Link2,
  List,
  ListChecks,
  ListFilter,
  ListOrdered,
  ListStart,
  ListTree,
  Lock,
  type LucideIcon,
  MemoryStick,
  Minimize2,
  Move3d,
  MoveHorizontal,
  MoveRight,
  Nut,
  PaintBucket,
  Palette,
  PanelTop,
  PenTool,
  Play,
  Radiation,
  RefreshCw,
  Repeat,
  Replace,
  RotateCw,
  Rows3,
  Ruler,
  Scale,
  ScanLine,
  ScanSearch,
  ScrollText,
  Search,
  Send,
  SeparatorHorizontal,
  Settings,
  Settings2,
  Shapes,
  Share2,
  Shell,
  Sigma,
  Slice,
  SlidersHorizontal,
  Spline,
  Square,
  SquareDashed,
  SquareSplitHorizontal,
  Stamp,
  Sun,
  Tags,
  Thermometer,
  ThermometerSun,
  Timer,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Waves,
  Waypoints,
  Weight,
  Wind,
  Workflow,
  Wrench,
  ZoomIn,
  ShieldOff,
} from "lucide-react";
import type { MeshControlAdd } from "../setup/meshControls";
import type { LoadType, SupportType } from "../setup/spec";
import { at, planned } from "./greyed";
import type { ActionCommand, CommandState, Level, WorkbenchCommand, WorkbenchContext } from "./types";

type Draft = Omit<ActionCommand<WorkbenchContext>, "kind" | "planned" | "cut" | "shortcut"> & {
  /** Its key as SPEC 13.10 writes it, for the few commands 13.10 gives one (M19.12a). */
  shortcut?: string;
};

/** A command that exists today, with no key unless its draft names one. */
export const command = (draft: Draft): WorkbenchCommand => ({ kind: "action", needs: "workbench", planned: null, cut: null, shortcut: null, ...draft });

const NEEDS_SETUP = "Start the setup first.";

/** A command that waits for the setup: greyed, with the reason as its tooltip, until it has started. */
export const afterSetup = (context: WorkbenchContext): CommandState => (context.open ? {} : { disabled: true, tooltip: NEEDS_SETUP });

/** A command that opens a tree item's panel once the setup has started, and is marked while it is open. */
export const opens = (item: string) => (context: WorkbenchContext): CommandState => ({
  ...afterSetup(context),
  active: context.selected === item,
});

export const SUPPORT_ICONS: Record<SupportType, LucideIcon> = {
  fixed: Lock,
  displacement: MoveRight,
  frictionless: ArrowRightLeft,
  symmetry: FlipHorizontal2,
  elastic: Waves,
  cylindrical: Cylinder,
};

export const LOAD_ICONS: Record<LoadType, LucideIcon> = {
  pressure: ArrowDownToLine,
  force: ArrowDown,
  remote: Move3d,
  hydrostatic: Droplets,
  pressure_formula: Sigma,
  bearing: CircleDot,
  line: MoveHorizontal,
  gravity: Weight,
  acceleration: Gauge,
  centrifugal: RotateCw,
  temperature: Thermometer,
  fixed_temperature: ThermometerSun,
  heat_flux: Sun,
  heat_flow: Heater,
  convection: Wind,
  radiation: Radiation,
  heat_generation: Flame,
  insulated: ShieldOff,
};

/** The supports under the names of SPEC 13.3, in its order; the kinds' own names are the tooltips. */
const SUPPORT_NAMES: Record<SupportType, string> = {
  fixed: "Fixed",
  displacement: "Displacement",
  frictionless: "Frictionless",
  symmetry: "Symmetry",
  elastic: "Elastic support",
  cylindrical: "Cylindrical",
};

/** The loads under the names of SPEC 13.3, group by group in its order: a centrifugal load is
 * its "Rotational velocity", a temperature change on every body its "Thermal condition" (2.2)
 * and a fixed temperature the "Temperature" of its thermal loads. */
const LOAD_NAMES: Record<LoadType, string> = {
  force: "Force",
  pressure: "Pressure",
  remote: "Remote force and moment",
  hydrostatic: "Hydrostatic pressure",
  pressure_formula: "Pressure by formula",
  bearing: "Bearing load",
  line: "Line load",
  gravity: "Gravity",
  acceleration: "Acceleration",
  centrifugal: "Rotational velocity",
  temperature: "Thermal condition",
  fixed_temperature: "Temperature",
  convection: "Convection",
  heat_flux: "Heat flux",
  heat_flow: "Heat flow",
  heat_generation: "Heat generation",
  radiation: "Radiation",
  // Listed in the panels, not on the ribbon: 13.3 does not name it (SPEC 8.1, M21.9, ADR-312).
  insulated: "Perfectly insulated",
};

/** The supports SPEC 13.3 marks L2; the others are L1. */
const SUPPORT_LEVELS: Partial<Record<SupportType, Level>> = { elastic: 2, cylindrical: 2 };

/** Where SPEC 13.3 places each load, by the group of its Loads tab, and the ones it marks L2. */
const LOAD_GROUPS: Record<LoadType, "Structural" | "Body" | "Thermal"> = {
  pressure: "Structural",
  force: "Structural",
  remote: "Structural",
  hydrostatic: "Structural",
  pressure_formula: "Structural",
  bearing: "Structural",
  line: "Structural",
  gravity: "Body",
  acceleration: "Body",
  centrifugal: "Body",
  temperature: "Body",
  fixed_temperature: "Thermal",
  heat_flux: "Thermal",
  heat_flow: "Thermal",
  convection: "Thermal",
  radiation: "Thermal",
  heat_generation: "Thermal",
  insulated: "Thermal",
};

const LOAD_LEVELS: Partial<Record<LoadType, Level>> = {
  remote: 2,
  hydrostatic: 2,
  pressure_formula: 2,
  bearing: 2,
  line: 2,
  acceleration: 2,
  centrifugal: 2,
  heat_flow: 2,
  radiation: 2,
  heat_generation: 2,
};

/** What a load is put on, as its tooltip ends. */
function loadTarget(type: LoadType): string {
  if (type === "gravity" || type === "acceleration" || type === "centrifugal" || type === "temperature") return " on every body";
  if (type === "force") return " on the faces, edges or vertices selected in the viewer";
  if (type === "line") return " along the edges selected in the viewer";
  return type === "heat_generation" ? " in the bodies you tick" : " on the faces selected in the viewer";
}

/** Supports belong to the analyses with a static step and to a modal one. */
const takesSupports = (analysis: WorkbenchContext["analysis"]) => analysis !== null && analysis !== "steady_thermal";

/** Whether the analysis takes a load of this type: no thermal load while a formula gives the temperatures (M21.14). */
const takesLoad = ({ analysis, temperaturesByFormula = false }: WorkbenchContext, type: LoadType) =>
  analysis !== null && loadsTaken(analysis, temperaturesByFormula).includes(type);

const support = (type: SupportType): WorkbenchCommand =>
  command({
    id: `supports.${type}`,
    name: SUPPORT_NAMES[type],
    tooltip: `${supportKinds[type]} on the faces selected in the viewer`,
    icon: SUPPORT_ICONS[type],
    level: SUPPORT_LEVELS[type] ?? 1,
    workspace: "model",
    tab: "Supports",
    group: "Structural",
    state: ({ open, analysis }) => ({ hidden: !takesSupports(analysis), disabled: !open }),
    run: (context) => context.onAddSupport(type),
  });

const load = (type: LoadType): WorkbenchCommand =>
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
    state: (context) => ({ hidden: !takesLoad(context, type), disabled: !context.open }),
    run: (context) => context.onAddLoad(type),
  });

/** A greyed support is offered where the built ones are, and a greyed load where the analysis
 * takes the built loads of its group (here, the load named), so that a tab never shows greyed
 * commands for what its note says the analysis does not take. */
const withSupports = ({ analysis }: WorkbenchContext): CommandState => ({ hidden: !takesSupports(analysis) });
const withLoad = (type: LoadType) => (context: WorkbenchContext): CommandState => ({ hidden: !takesLoad(context, type) });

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
  tooltip: "Each body's name, colour, material, volume and mass",
  icon: Box,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Inspect",
  state: opens("bodies"),
  run: ({ onOpen }) => onOpen("bodies"),
});

// Measure and Mass properties open the viewer's own panels (M20.10e, ADR-222): they read what is
// drawn and picked, so they need no setup, and no geometry leaves them nothing to read (M22.24).
const drawnGeometry: WorkbenchCommand["state"] = ({ geometryShown }) =>
  geometryShown ? {} : { disabled: true, tooltip: "Upload a STEP file first." };

const measure = command({
  id: "geometry.measure",
  name: "Measure",
  tooltip: "Pick one entity for its area, length or radius, or two for the least distance and the angle between them",
  icon: Ruler,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Inspect",
  state: drawnGeometry,
  run: ({ tools }) => tools.current?.measure(),
});

const massProperties = command({
  id: "geometry.mass",
  name: "Mass properties",
  tooltip: "Volume, mass, centre of mass, box and moments of inertia, per body and in total",
  icon: Scale,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Inspect",
  state: drawnGeometry,
  run: ({ tools }) => tools.current?.mass(),
});

// Check geometry, Small features, Healing options and Re-import with options open the geometry's
// own panels (M20.10a): they read the model as imported, so they need a geometry, not a setup.
const geometryPanel = (
  id: string,
  item: string,
  name: string,
  tooltip: string,
  icon: LucideIcon,
  group: "Inspect" | "Heal" | "Prepare",
  level: 1 | 2,
): WorkbenchCommand =>
  command({
    id,
    name,
    tooltip,
    icon,
    level,
    workspace: "prepare",
    tab: "Geometry",
    group,
    state: ({ selected }) => ({ active: selected === item }),
    run: ({ onOpen }) => onOpen(item),
  });

// Saved selections (M20.10d, ADR-231): Saved selection saves what the viewer has selected, and N
// does the same; From CAD names makes one of each NS_ name of the CAD file. Both need the setup,
// which holds the saved selections.
const savedSelection = command({
  id: "geometry.selection",
  name: "Saved selection",
  tooltip: "Save the faces, edges or bodies selected in the viewer under a name, to scope supports, loads and mesh sizes with",
  icon: BookmarkPlus,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Selections",
  shortcut: "N",
  state: ({ open, selected }) => ({ disabled: !open, active: selected === "selections" }),
  run: ({ onSaveSelection }) => onSaveSelection(),
});

const cadNames = command({
  id: "geometry.cadnames",
  name: "From CAD names",
  tooltip: "A saved selection of each name the CAD file gives as NS_<name> to bodies or faces",
  icon: Tags,
  level: 1,
  workspace: "prepare",
  tab: "Geometry",
  group: "Selections",
  state: ({ open }) => ({ disabled: !open }),
  run: ({ onCadSelections }) => onCadSelections(),
});

const checkGeometry = geometryPanel(
  "geometry.check",
  "check",
  "Check geometry",
  "What the import's checks found: invalid shapes, open sheets, small edges and faces, interferences and gaps, with what can be done",
  ScanSearch,
  "Inspect",
  1,
);
const smallFeaturesCommand = geometryPanel(
  "geometry.small",
  "small",
  "Small features",
  "Short edges, small and sliver faces and tiny bodies that force small elements",
  ZoomIn,
  "Inspect",
  1,
);
const healingOptions = geometryPanel(
  "geometry.heal",
  "healing",
  "Healing options",
  "The healing the import took, and the healing options of the next upload",
  Bandage,
  "Heal",
  2,
);
const reimport = geometryPanel(
  "geometry.reimport",
  "reimport",
  "Re-import with options",
  "Read the file again with other healing options, as a new preparation",
  RefreshCw,
  "Heal",
  2,
);

// The Prepare group's steps (M20.10c, SPEC 3.3, 3.8 rule 4): each panel previews its step and
// applies it as a new preparation of the geometry.
const split = geometryPanel(
  "geometry.split",
  "split",
  "Split by plane",
  "Cut a body in two along a plane, for example at a plane of symmetry, keeping both sides or one",
  SquareSplitHorizontal,
  "Prepare",
  1,
);
const imprint = geometryPanel(
  "geometry.imprint",
  "imprint",
  "Imprint",
  "Split the faces where bodies touch, so the part they share is a face of its own on each",
  Stamp,
  "Prepare",
  1,
);
// Share topology (M20.10g, SPEC 3.3, 7.1): groups of touching bodies meshed with common nodes on
// the faces where they meet, instead of bonded; L2.
const share = geometryPanel(
  "geometry.share",
  "share",
  "Share topology",
  "Make touching bodies one part: where bodies of a group meet they share one face, meshed with common nodes instead of bonded",
  Workflow,
  "Prepare",
  2,
);
// Defeature and virtual topology (M20.10i, SPEC 3.3, 4.5): features removed, strip faces merged
// and short edges collapsed, each a step previewed and applied as a new preparation; L2.
const defeature = geometryPanel(
  "geometry.defeature",
  "defeature",
  "Defeature",
  "Remove holes, fillets or chamfers up to a size, or the faces you pick, so they force no small elements",
  Eraser,
  "Prepare",
  2,
);
const mergeFaces = geometryPanel(
  "geometry.merge",
  "merge",
  "Merge faces",
  "Take strip faces narrower than a width out of the mesh's way, without changing the CAD shape",
  Combine,
  "Prepare",
  2,
);
const collapseEdges = geometryPanel(
  "geometry.collapse",
  "collapse",
  "Collapse edges",
  "Take edges shorter than a length out of the mesh's way, without changing the CAD shape",
  Minimize2,
  "Prepare",
  2,
);
const suppress = geometryPanel(
  "geometry.suppress",
  "suppress",
  "Suppress body",
  "Leave bodies out of the model, so no mesh or run holds them",
  EyeOff,
  "Prepare",
  1,
);

// Preparations (M20.10b, SPEC 3.8 rule 8): the history of the geometry shown, each preparation with
// its steps, and going back to any one.
const preparationsCommand = geometryPanel(
  "geometry.preparations",
  "preparations",
  "Preparations",
  "Preparations (history): how the geometry was prepared, each preparation with its steps, and going back to one",
  History,
  "Prepare",
  1,
);

const meshSettings = command({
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
});

/**
 * Mesh / Estimate (SPEC 4.6, M20.11): the estimate card sits in the mesh's panel, before
 * Generate, so the command opens that panel and brings the card into view.
 */
const meshEstimate = command({
  id: "mesh.estimate",
  name: "Estimate",
  tooltip: "Elements, nodes, memory and time before the mesh is made",
  icon: Calculator,
  level: 1,
  workspace: "prepare",
  tab: "Mesh",
  group: "Mesh",
  state: afterSetup,
  run: ({ onOpen }) => {
    onOpen("mesh");
    showEstimateCard();
  },
});

/** Scrolls the estimate card of the panel just opened into view, once it is drawn. */
export function showEstimateCard(): void {
  showMeshField("estimate-before-generate");
}

/** Scrolls a part of the mesh's panel just opened into view, by its test id, once it is drawn. */
function showMeshField(testId: string): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => document.querySelector(`[data-testid="${testId}"]`)?.scrollIntoView?.({ block: "nearest" }));
}

const meshGenerate = command({
  id: "mesh.generate",
  name: "Generate",
  tooltip: "Make the mesh with the settings as they are",
  shortcut: "G",
  icon: Grid3x3,
  level: 1,
  workspace: "prepare",
  tab: "Mesh",
  group: "Mesh",
  primary: true,
  state: ({ generate }) => (generate.disabled === null ? {} : { disabled: true, tooltip: generate.disabled }),
  run: ({ generate }) => generate.run(),
});

/** The Quality group's views need a ready mesh with its quality summary (M20.9c). */
const qualityState = ({ quality }: WorkbenchContext): CommandState =>
  quality.unavailable === null ? {} : { disabled: true, tooltip: quality.unavailable };

/** Scrolls the mesh panel's Repair field into view, once it is drawn. */
export function showRepairField(): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => document.querySelector('[data-testid="mesh-repair"]')?.scrollIntoView?.({ block: "nearest" }));
}

/** The Mesh tab's Quality group (SPEC 4.4, 4.11, 13.3; M20.9c, ADR-245). */
const meshQuality: WorkbenchCommand[] = [
  command({
    id: "mesh.quality.report",
    name: "Quality report",
    tooltip: "The mesh's quality limits, every metric with its histogram, and its statistics, in the dock",
    icon: ClipboardCheck,
    level: 1,
    ...at("prepare", "Mesh", "Quality"),
    state: qualityState,
    run: ({ quality }) => quality.report(),
  }),
  command({
    id: "mesh.quality.worst",
    name: "Worst elements",
    tooltip: "The 25 worst elements of a metric, each located in the viewer",
    icon: TriangleAlert,
    level: 1,
    ...at("prepare", "Mesh", "Quality"),
    state: qualityState,
    run: ({ quality }) => quality.worst(),
  }),
  command({
    id: "mesh.quality.colour",
    name: "Colour by quality",
    tooltip: "Colour each element by the quality limits or by one metric",
    icon: Palette,
    level: 1,
    ...at("prepare", "Mesh", "Quality"),
    state: (context) => ({ ...qualityState(context), pressed: context.quality.coloured }),
    run: ({ quality }) => quality.colour(),
  }),
  command({
    id: "mesh.quality.section",
    name: "Section cut",
    tooltip: "Cut the mesh with a plane and see the whole elements on the near side",
    icon: Slice,
    level: 1,
    ...at("prepare", "Mesh", "Quality"),
    state: qualityState,
    run: ({ quality }) => quality.section(),
  }),
  command({
    id: "mesh.quality.repair",
    name: "Repair",
    tooltip: "Automatic repair of sliver tetrahedra, set in the mesh's settings",
    icon: Hammer,
    level: 2,
    ...at("prepare", "Mesh", "Quality"),
    state: afterSetup,
    run: ({ onOpen }) => {
      onOpen("mesh");
      showRepairField();
    },
  }),
];

/** The Mesh tab's Export group (SPEC 13.3; M20.10h, ADR-273): the mesh the Quality group
 * reports on, written as a file another program reads. */
const meshExport = command({
  id: "mesh.export",
  name: "Mesh file",
  tooltip: "Save the mesh as an MSH, VTK, UNV or BDF file for another program",
  icon: Download,
  level: 2,
  ...at("prepare", "Mesh", "Export"),
  state: ({ meshExport }) => (meshExport.unavailable === null ? {} : { disabled: true, tooltip: meshExport.unavailable }),
  run: ({ meshExport }) => meshExport.open(),
});

const meshSizes: WorkbenchCommand[] = [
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

/** A command of the Mesh tab's Size or Method group that adds an item (M20.10f, ADR-237). */
const meshControl = (
  id: string,
  name: string,
  tooltip: string,
  icon: LucideIcon,
  group: "Size" | "Method",
  add: MeshControlAdd,
): WorkbenchCommand =>
  command({
    id,
    name,
    tooltip,
    icon,
    level: 2,
    workspace: "prepare",
    tab: "Mesh",
    group,
    state: afterSetup,
    run: ({ onAddMeshControl }) => onAddMeshControl(add),
  });

// The rest of SPEC 13.3's Mesh / Size (M20.10f): each adds its item to the mesh open, or the one
// runs use, taking what the viewer has selected where it fits.
const meshMoreSizes: WorkbenchCommand[] = [
  meshControl("mesh.size.vertex", "Vertex size", "A finer size around the vertices selected in the viewer", Dot, "Size", "vertices"),
  meshControl("mesh.size.divisions", "Edge divisions", "A fixed number of elements along the edges selected in the viewer", SeparatorHorizontal, "Size", "divisions"),
  meshControl("mesh.size.sphere", "Sphere of influence", "A finer size inside a sphere placed in the viewer", Globe, "Size", "sphere"),
  meshControl("mesh.size.box", "Box of influence", "A finer size inside a box placed in the viewer", SquareDashed, "Size", "box"),
  meshControl("mesh.size.gap", "Gap refinement", "Elements across the gap between the two faces selected in the viewer", Columns2, "Size", "gap"),
];

// Mesh / Method (M20.10f): a method for some bodies, the sweepable bodies' list, and a sweep's
// source and target faces.
const meshMethods: WorkbenchCommand[] = [
  meshControl("mesh.method", "Method per body", "Tetrahedra or swept hexahedra for the bodies selected", Shapes, "Method", "method"),
  command({
    id: "mesh.sweepable",
    name: "Sweepable bodies",
    tooltip: "Show sweepable bodies: each body's sweep class, or why it has none",
    icon: Cylinder,
    level: 1,
    workspace: "prepare",
    tab: "Mesh",
    group: "Method",
    state: opens("sweepable"),
    run: ({ onOpen }) => onOpen("sweepable"),
  }),
  meshControl("mesh.source", "Source and target", "Pick the end faces a body is swept from and to", ArrowRightToLine, "Method", "source"),
];

/**
 * Mesh / Method / Blocks (SPEC 4.2, 4.10, 13.3; M20.8c, ADR-309): the mesh-wide setting that lets
 * a body with no sweep direction be cut into sweepable blocks. It is a field of the mesh's panel,
 * under Advanced, so the command opens that panel and brings the field into view.
 */
const meshBlocks = command({
  id: "mesh.blocks",
  name: "Blocks",
  tooltip: "Let a body with no sweep direction be cut into blocks that are each swept with hexahedra",
  icon: Blocks,
  level: 2,
  workspace: "prepare",
  tab: "Mesh",
  group: "Method",
  state: afterSetup,
  run: ({ onOpen }) => {
    onOpen("mesh");
    showMeshField("mesh-blocks");
  },
});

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

/** Re-detect (SPEC 7.1, 13.3; M20.13b): the Connections panel, whose last group finds the bonds again. */
const redetect = command({
  id: "connections.redetect",
  name: "Re-detect",
  tooltip: "Find the bonds again, at a tolerance you choose in Advanced mode",
  icon: ScanLine,
  level: 1,
  workspace: "model",
  tab: "Connections",
  group: "Bonds",
  state: (context) => ({
    ...(context.multiBody ? {} : { disabled: true, tooltip: "Bonds join two or more bodies" }),
    ...opens("bonds")(context),
    active: false,
  }),
  run: ({ onOpen }) => onOpen("bonds"),
});

/**
 * Swap sides (SPEC 7.1 UX item 2, 13.3; M20.27, ADR-255): the Connections panel, whose rows swap
 * which face of a pair follows the other, one pair or the ticked ones; L2.
 */
const swapSides = command({
  id: "connections.swap",
  name: "Swap sides",
  tooltip: "Choose which face of a bond follows the other, in the list of bonds",
  icon: Repeat,
  level: 2,
  workspace: "model",
  tab: "Connections",
  group: "Bonds",
  state: (context) => ({
    ...(context.multiBody ? {} : { disabled: true, tooltip: "Bonds join two or more bodies" }),
    ...opens("bonds")(context),
    active: false,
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

const estimate = command({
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
});

const runCommand = command({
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
});

const cancel = command({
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
});

/**
 * A command of 13.3 whose work the workbench already does in a panel of the tree, which the
 * command opens (M19.2b, ADR-178), as Estimate, Reactions and Generate do (ADR-176 item 3).
 */
export const door = (draft: Omit<Draft, "state" | "run"> & { item: string; state?: Draft["state"] }): WorkbenchCommand => {
  const { item, ...rest } = draft;
  return command({ state: opens(item), ...rest, run: ({ onOpen }) => onOpen(item) });
};

/** A door to the panel of the run shown, which needs the setup open, as Reactions does. */
const toRun = ({ open, selected, hasResults }: WorkbenchContext): CommandState => ({
  disabled: !open,
  active: selected === "run",
  ...(hasResults ? {} : { tooltip: "Solve the simulation to see results" }),
});

const GEOMETRY_IMPORT = at("prepare", "Geometry", "Import");
const GEOMETRY_PREPARE = at("prepare", "Geometry", "Prepare");
const GEOMETRY_SELECTIONS = at("prepare", "Geometry", "Selections");
const MESH_MESH = at("prepare", "Mesh", "Mesh");
const MESH_METHOD = at("prepare", "Mesh", "Method");

/** The commands of Prepare, in the order of SPEC 13.3. */
const PREPARE: readonly WorkbenchCommand[] = [
  importStep,
  planned(GEOMETRY_IMPORT, { id: "geometry.cad", name: "Create in Triya Solid", icon: PenTool, block: "after launch" }),
  planned(GEOMETRY_IMPORT, { id: "geometry.iges", name: "IGES", icon: FileInput, block: "Phase 1" }),
  planned(GEOMETRY_IMPORT, { id: "geometry.stl", name: "STL with wrap", icon: FileBox, block: "Phase 2" }),
  bodies,
  checkGeometry,
  smallFeaturesCommand,
  measure,
  massProperties,
  healingOptions,
  reimport,
  split,
  imprint,
  share,
  suppress,
  defeature,
  mergeFaces,
  collapseEdges,
  preparationsCommand,
  planned(GEOMETRY_PREPARE, { id: "geometry.midsurface", name: "Mid-surface", icon: Layers3, block: "Code_Aster block" }),
  planned(GEOMETRY_PREPARE, { id: "geometry.fasteners", name: "Fasteners", icon: Wrench, block: "nonlinear block" }),
  planned(GEOMETRY_PREPARE, { id: "geometry.replace", name: "Replace geometry", icon: Replace, block: "templates block" }),
  savedSelection,
  cadNames,
  planned(GEOMETRY_SELECTIONS, { id: "geometry.criteria", name: "Criteria selection", icon: ListFilter, block: "Phase 1" }),
  door({
    id: "geometry.coordinates",
    name: "Coordinate system",
    tooltip: "Local coordinate systems for the directions of loads, supports and results",
    icon: Axis3d,
    level: 1,
    workspace: "prepare",
    tab: "Geometry",
    group: "Reference",
    item: "coordinates",
    state: opens("coordinates"),
  }),
  meshSettings,
  meshEstimate,
  meshGenerate,
  planned(MESH_MESH, { id: "mesh.convergence", name: "Convergence helper", icon: TrendingDown, block: "templates block" }),
  ...meshSizes,
  ...meshMoreSizes,
  ...meshMethods,
  meshBlocks,
  planned(MESH_METHOD, { id: "mesh.inflation", name: "Inflation layers", icon: Rows3, block: "Phase 1" }),
  planned(MESH_METHOD, { id: "mesh.shell", name: "Shell mesh", icon: Shell, block: "Code_Aster block" }),
  ...meshQuality,
  meshExport,
];

const MATERIALS = at("model", "Materials", "Materials");
const CONTACT = at("model", "Connections", "Contact");
const SUPPORTS = at("model", "Supports", "Structural");
const LOADS_CASES = at("model", "Loads", "Cases");
const ANALYSIS = at("model", "Analysis", "Type");

/** The commands of Model, in the order of SPEC 13.3. */
const MODEL: readonly WorkbenchCommand[] = [
  ...materials,
  door({
    // Each body's material is chosen in the bodies' panel (ADR-178).
    id: "materials.assign",
    name: "Assign to bodies",
    tooltip: "Give each body its material, in the list of bodies",
    icon: PaintBucket,
    level: 1,
    ...MATERIALS,
    item: "bodies",
    state: afterSetup,
  }),
  planned(MATERIALS, { id: "materials.plasticity", name: "Plasticity", icon: TrendingUp, block: "first nonlinear slice" }),
  planned(MATERIALS, { id: "materials.orthotropic", name: "Orthotropic", icon: Grid2x2, block: "Phase 1" }),
  bonds,
  redetect,
  swapSides,
  planned(CONTACT, { id: "connections.contact", name: "Contact pair", icon: Handshake, block: "first nonlinear slice" }),
  planned(CONTACT, { id: "connections.find", name: "Find contacts", icon: Search, block: "first nonlinear slice" }),
  planned(CONTACT, { id: "connections.bolt", name: "Bolt pretension", icon: Nut, block: "rest of nonlinear" }),
  planned(CONTACT, { id: "connections.remote", name: "Remote point", icon: Crosshair, block: "rest of nonlinear" }),
  planned(CONTACT, { id: "connections.spring", name: "Spring", icon: Waypoints, block: "rest of nonlinear" }),
  support("fixed"),
  support("displacement"),
  support("frictionless"),
  support("symmetry"),
  support("elastic"),
  support("cylindrical"),
  planned(SUPPORTS, { id: "supports.remote", name: "Remote displacement", icon: Anchor, block: "rest of nonlinear", state: withSupports }),
  load("force"),
  load("pressure"),
  load("remote"),
  load("hydrostatic"),
  // M21.3 (ADR-296).
  load("bearing"),
  load("line"),
  load("pressure_formula"),
  load("gravity"),
  load("acceleration"),
  load("centrifugal"),
  load("temperature"),
  load("fixed_temperature"),
  load("convection"),
  load("heat_flux"),
  load("heat_flow"),
  load("heat_generation"),
  load("radiation"),
  door({
    // SPEC 9.1 (M21.4, ADR-317): each load case a static step of its own, combinations worked out
    // after the solve. Only a linear static analysis solves them.
    id: "loads.cases",
    name: "Load cases and combinations",
    tooltip: "Group the loads into load cases, each solved on its own in one run, and combine their results with factors",
    icon: ListOrdered,
    level: 2,
    ...LOADS_CASES,
    item: "loadCases",
    state: (context) => ({ ...opens("loadCases")(context), hidden: context.analysis !== "linear_static" }),
  }),
  planned(LOADS_CASES, { id: "loads.steps", name: "Load steps", icon: ListStart, block: "first nonlinear slice", state: withLoad("force") }),
  analysisType,
  door({
    // The analysis panel holds each type's own settings: the stress-free temperature, the number of modes.
    id: "analysis.settings",
    name: "Analysis settings",
    tooltip: "The settings of the analysis type, such as the number of modes",
    icon: Settings2,
    level: 1,
    ...ANALYSIS,
    item: "analysis",
  }),
  door({
    // What a static step writes and its run keeps (SPEC 2.2.1, 2.1's node after Solver; M21.9).
    id: "analysis.outputs",
    name: "Output requests",
    tooltip: "Which results a static run keeps: stress, strain, reactions and the error estimate",
    icon: FileOutput,
    level: 2,
    ...ANALYSIS,
    item: "outputs",
    // Only the analyses with a static step write what it chooses.
    state: (context) => ({
      ...opens("outputs")(context),
      hidden: context.analysis === "modal" || context.analysis === "steady_thermal",
    }),
  }),
  planned(ANALYSIS, { id: "analysis.large", name: "Large deflection", icon: Spline, block: "first nonlinear slice" }),
  planned(ANALYSIS, { id: "analysis.buckling", name: "Buckling", icon: FoldVertical, block: "rest of nonlinear" }),
];

const SOLVE_TAB = { workspace: "solve", tab: "Solve" } as const;

/** The commands of Solve, in the order of SPEC 13.3. */
const SOLVE: readonly WorkbenchCommand[] = [
  command({
    // SPEC 10.5's checklist, which also runs when Run is pressed: what it finds is listed in the
    // Messages pane, and nothing is queued (M21.9, ADR-312).
    id: "solve.check",
    name: "Check model",
    tooltip: "Run the checks before a run and list what they find in Messages; draws no solver time",
    icon: ListChecks,
    level: 1,
    ...at("solve", "Solve", "Check"),
    state: afterSetup,
    run: ({ onCheckModel }) => onCheckModel(),
  }),
  estimate,
  runCommand,
  door({
    id: "solve.stop",
    name: "Stop limit",
    tooltip: "When a run is stopped: a multiple of the estimate, in the simulation control",
    icon: Timer,
    level: 1,
    ...SOLVE_TAB,
    group: "Run",
    item: "control",
  }),
  cancel,
  door({
    id: "solve.settings",
    name: "Solver settings",
    tooltip: "The equation solver, in the simulation control",
    icon: Settings,
    level: 2,
    ...SOLVE_TAB,
    group: "Solver",
    item: "control",
  }),
  // Read-only (SPEC 2.2.1, 13.3; M23.5b, ADR-378): the server sets the count, so the command opens
  // the simulation control, whose Threads line says it.
  door({
    id: "solve.threads",
    name: "Threads",
    tooltip: "The solver's threads, set by the server, in the simulation control",
    icon: MemoryStick,
    level: 3,
    ...SOLVE_TAB,
    group: "Solver",
    item: "control",
  }),
  door({
    id: "solve.deck",
    name: "Solver input",
    tooltip: "View and download the run's solver input file (the deck), in its panel",
    icon: FileCode,
    level: 3,
    ...SOLVE_TAB,
    group: "Files",
    item: "run",
    state: toRun,
  }),
  door({
    id: "solve.log",
    name: "Solver log",
    tooltip: "The run's solver log, in its panel",
    icon: ScrollText,
    level: 1,
    ...SOLVE_TAB,
    group: "Files",
    item: "run",
    state: toRun,
  }),
  door({
    id: "solve.raw",
    name: "Raw output",
    tooltip: "Download the solver's own output files, in the run's panel",
    icon: FileArchive,
    level: 3,
    ...SOLVE_TAB,
    group: "Files",
    item: "run",
    state: toRun,
  }),
  door({
    id: "solve.runs",
    name: "Runs",
    tooltip: "The simulation's runs: open one, run it again or pin it",
    icon: List,
    level: 1,
    ...SOLVE_TAB,
    group: "Runs",
    item: "runs",
    state: opens("runs"),
  }),
  planned(at("solve", "Solve", "Runs"), { id: "solve.compare", name: "Compare runs", icon: GitCompare, block: "Phase 1" }),
];

/** The commands of Prepare, Model and Solve, in the order of SPEC 13.3. */
export const SETUP_COMMANDS: readonly WorkbenchCommand[] = [...PREPARE, ...MODEL, ...SOLVE];

/**
 * The commands of Results that open a panel of the tree and need no run with results: the run's
 * own panel and the report's. `results.tsx` places them among the commands of the run shown, in
 * the order of SPEC 13.3.
 */
export const RESULT_DOORS = {
  reactions: door({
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
    item: "run",
    state: toRun,
  }),
  share: door({
    id: "results.share",
    name: "Share link",
    tooltip: "Make, copy or revoke a read-only link to a succeeded run, in its panel",
    icon: Share2,
    level: 1,
    workspace: "results",
    tab: "Results",
    group: "Export",
    item: "run",
    state: toRun,
  }),
  // Publish (SPEC 14.4, 17.15; M22.5b, ADR-344): not one of the registry's own commands. It is
  // drawn after Share link (ADR-323 reading 8) only where the site's capabilities say `publish`
  // (`commandsNow` in registry.ts). Like Share link it opens the run's panel, where the run's id
  // is sent to the site's own route; the workbench makes nothing public itself.
  publish: door({
    id: "results.publish",
    name: "Publish",
    tooltip: "Send a succeeded run to this site to be published, in the run's panel; what is published, and under which terms, is this site's to say",
    icon: Send,
    level: 1,
    workspace: "results",
    tab: "Results",
    group: "Export",
    item: "run",
    state: (context) => {
      const unavailable = context.publishUnavailable ?? null;
      return unavailable === null ? toRun(context) : { ...toRun(context), disabled: true, tooltip: unavailable };
    },
  }),
  // The report's panel holds its sections, title block and figures and makes the files; each of
  // those commands opens it (ADR-176, ADR-178).
  sections: door({
    id: "report.sections",
    name: "Sections",
    tooltip: "Which sections the report holds, in the report's panel",
    icon: ListTree,
    level: 1,
    workspace: "results",
    tab: "Report",
    group: "Report",
    item: "report",
  }),
  titleBlock: door({
    id: "report.title",
    name: "Title block",
    tooltip: "The report's title, number, revision and who prepared, checked and approved it, in the report's panel",
    icon: PanelTop,
    level: 1,
    workspace: "results",
    tab: "Report",
    group: "Report",
    item: "report",
  }),
  figures: door({
    id: "report.figures",
    name: "Figures",
    tooltip: "The pictures the report holds, in the report's panel",
    icon: Images,
    level: 1,
    workspace: "results",
    tab: "Report",
    group: "Report",
    item: "report",
  }),
  generate: door({
    id: "report.open",
    // The command that makes the files stands under "Generate (Word, PDF)" (ADR-176).
    name: "Generate",
    tooltip: "Make the Word and PDF report",
    icon: FileText,
    level: 1,
    workspace: "results",
    tab: "Report",
    group: "Report",
    item: "report",
  }),
} as const;
