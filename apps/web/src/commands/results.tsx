// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of a finished run's results (M19.1; M17.1, ADR-118): what the result
// view shows (the quantity, its components and the shape, or a modal run's mode and shape), the
// legend (colours, number of bands and the range panel), the animation, capture, the viewer's
// cut plane, saved views and probes, the result tools (statistics, iso-surface, threshold), the
// path plot and the XY plot (M21.5) and the run's export files. They change only what is drawn:
// the run's values stay as solved.
//
// An entry is a command of SPEC 13.3, under its name and in its group, and the entries stand in
// 13.3's order (M19.2a, ADR-176). A list is an entry with its control as what it does. A command
// that the ribbon works with several controls (the legend's colours, bands and range; the
// animation's play, stop, speed and scale; the picture and the video of a capture; the CSV
// files) is one entry with those controls as its parts, each under its own label (ADR-173
// reading 2). The ribbon draws the parts in the size the command's group has (M25.3).

import { type ColourMap, rigidBodyModes } from "@clearfea/spec";
import {
  Blend,
  Camera,
  ChartLine,
  ChartSpline,
  Combine,
  Crosshair,
  FileCheck,
  LayoutGrid,
  Route,
  ShieldCheck,
  ChartNoAxesColumn,
  Eraser,
  Eye,
  FileBox,
  FileSpreadsheet,
  Film,
  Filter,
  Layers2,
  Locate,
  Pause,
  Play,
  Ruler,
  Scissors,
  Square,
  Superscript,
  Video,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Deformation, ResultPanel } from "../layout/Viewer";
import { type ExportKind, exportsOf } from "../setup/RunExport";
import { ComponentsField, DEFORMATIONS, DEFORMATIONS_SHORT, MODE_DEFORMATIONS, offersComponents, QUANTITY_GROUPS, ResultSetField } from "../setup/RunPanel";
import {
  COLOUR_MAPS,
  componentName,
  isModalRun,
  isThermalRun,
  isThermalStressRun,
  legendSettings,
  MAX_BANDS,
  MIN_BANDS,
  QUANTITIES,
  type Quantity,
  runQuantities,
} from "../viewer/resultFields";
import { xyAxisOf } from "../viewer/xyPlot";
import { at, planned } from "./greyed";
import type { ActionCommand, CommandPart, ControlCommand, RegistryEntry, ResultCommand, ResultContext } from "./types";
import { RESULT_DOORS } from "./workbench";

type Placed = "kind" | "planned" | "cut" | "shortcut" | "level" | "workspace" | "tab";

/** Every result command exists today, is L1 in SPEC 13.3 and belongs to the Results tab of the
 * Results workspace; no key starts one yet (the keys arrive with M19.12a). */
const PLACE = { needs: "run", planned: null, cut: null, shortcut: null, level: 1, workspace: "results", tab: "Results" } as const;

const command = (draft: Omit<ActionCommand<ResultContext>, Placed>): ResultCommand => ({ kind: "action", ...PLACE, ...draft });

const list = (draft: Omit<ControlCommand<ResultContext>, Placed | "icon">): ResultCommand => ({
  kind: "control",
  icon: null,
  ...PLACE,
  ...draft,
});

/** A list as a part: its key among the command's parts, its label, its menu's room, and the list itself. */
const field = (key: string, label: string, select: "wide" | "narrow" | "tiny", node: ReactNode, beside?: true): CommandPart => ({
  kind: "field",
  key,
  label,
  select,
  node,
  ...(beside ? { beside } : {}),
});

/** How fast the shape moves, as a multiple of one cycle in 1.6 s (M17.2). */
const SPEEDS = [0.25, 0.5, 1, 2] as const;

/** How many times the chosen deformation is drawn (M17.2). */
const EXAGGERATIONS = [0.5, 1, 2, 5, 10] as const;

const BAND_COUNTS = Array.from({ length: MAX_BANDS - MIN_BANDS + 1 }, (_, k) => MIN_BANDS + k);

/** The CSV files a run can give, under the labels of their buttons. */
const CSV_LABELS = { nodes: "Nodes CSV", reactions: "Reactions CSV", heatFlows: "Heat flows CSV" } as const satisfies Partial<
  Record<ExportKind, string>
>;

/** The files' full names, as the run's own export list gives them (`exportsOf`). */
const EXPORT_FILES: Record<ExportKind, string> = {
  nodes: "Results at every node (CSV)",
  reactions: "Reactions and loads (CSV)",
  heatFlows: "Heat flows (CSV)",
  vtk: "Mesh and results (VTK)",
  bundle: "Steps and surface for ParaView (ZIP)",
};

const exportTooltip = (file: string) => `Save ${file}: CSV in the units shown, VTK in SI units for ParaView`;


/** Whether the shape drawn can move: a thermal run has none, and neither has the undeformed shape. */
const movable = ({ run, choice }: ResultContext) => !isThermalRun(run) && choice.deformation !== "undeformed";

const playing = (context: ResultContext) => movable(context) && context.choice.animate && !(context.choice.paused ?? false);

/** A command that opens and closes one of the result panels over the viewer. */
const panel = (name: ResultPanel) => ({
  state: ({ panels }: ResultContext) => ({ pressed: panels.has(name) }),
  run: ({ toggle }: ResultContext) => toggle(name),
});

/** The run's export file of a kind, as its own export list offers it; undefined when it has none. */
function exportOf({ run }: ResultContext, kind: ExportKind) {
  // The ribbon offers no export of a modal run (its Export section offers the ParaView bundle),
  // and each other kind of run its own; the bundle is the Export section's alone (SPEC 13.3's
  // ribbon has CSV and VTK).
  if (isModalRun(run) || run.result == null) return undefined;
  return exportsOf(run, run.result, isThermalRun(run), isThermalStressRun(run)).find((file) => file.kind === kind);
}

/** The button of one export file: greyed while any file is prepared, and saying so on its own. */
function exportPart(context: ResultContext, kind: ExportKind, label: string): CommandPart[] {
  const offered = exportOf(context, kind);
  if (offered === undefined) return [];
  return [
    {
      kind: "button",
      key: kind,
      icon: kind === "vtk" ? FileBox : FileSpreadsheet,
      label: context.exporting === kind ? "Preparing…" : label,
      widest: label,
      title: exportTooltip(offered.label),
      disabled: context.exporting !== null || offered.disabled,
      onClick: () => context.save(kind),
    },
  ];
}

function playPart(context: ResultContext): CommandPart {
  const now = playing(context);
  return {
    kind: "button",
    key: "play",
    icon: now ? Pause : Play,
    label: now ? "Pause" : "Play",
    widest: "Pause",
    title: movable(context)
      ? now
        ? "Hold the shape where it is"
        : isModalRun(context.run)
          ? "Swing the mode shape about the undeformed shape"
          : "Grow the deformed shape from the undeformed one and back"
      : "Choose a deformed shape to animate it",
    disabled: !movable(context),
    pressed: now,
    onClick: () => context.onChange(now ? { paused: true } : { animate: true, paused: false }),
  };
}

export const RESULT_COMMANDS: readonly ResultCommand[] = [
  list({
    id: "results.quantity",
    name: "Quantity",
    tooltip: null,
    group: "Display",
    // A modal run has one quantity, the shape of a mode, so its list chooses the mode.
    state: ({ run }) => ({ label: isModalRun(run) ? "Mode" : undefined }),
    parts: ({ run, choice, onChange }) => {
      if (isModalRun(run)) {
        return [
          field(
            "mode",
            "Mode",
            "wide",
            <label className="ribbon-field">
              <span>Mode</span>
              {/* The quantity too: runChoice shows the mode picked only for a choice of a mode's shape (ADR-417). */}
              <select value={choice.mode} onChange={(event) => onChange({ quantity: "modeShape", mode: Number(event.target.value) })}>
                {Array.from({ length: run.result?.frequencies?.length ?? 0 }, (_, k) => k + 1).map((mode) => (
                  <option key={mode} value={mode}>
                    {mode <= rigidBodyModes(run.result) ? `Mode ${mode}, rigid body` : `Mode ${mode}`}
                  </option>
                ))}
              </select>
            </label>,
          ),
        ];
      }
      return [
        // A run of load cases (M21.4, ADR-317) chooses the load case or combination first.
        ...(run.result != null && (run.result.resultSets ?? []).length > 0
          ? [field("set", "Result set", "wide", <ResultSetField ribbon result={run.result} set={choice.set} onChange={(set) => onChange({ set })} />)]
          : []),
        field(
          "quantity",
          "Quantity",
          "wide",
          <label className="ribbon-field">
            <span>Quantity</span>
            <select value={choice.quantity} onChange={(event) => onChange({ quantity: event.target.value as Quantity })}>
              {QUANTITY_GROUPS.filter((group) => runQuantities(run).some((q) => QUANTITIES[q].group === group)).map((group) => (
                <optgroup key={group} label={group}>
                  {runQuantities(run)
                    .filter((q) => QUANTITIES[q].group === group)
                    .map((q) => (
                      <option key={q} value={q}>
                        {componentName(q, choice.components?.kind ?? null)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>,
        ),
      ];
    },
  }),
  list({
    id: "results.component",
    name: "Component",
    tooltip: null,
    group: "Display",
    state: ({ run, choice }) => ({ hidden: isModalRun(run) || !offersComponents(run, choice.quantity) }),
    parts: ({ run, choice, onChange }) => [
      field(
        "component",
        "Component",
        "wide",
        <ComponentsField ribbon run={run} choice={choice.components ?? null} onChange={(components) => onChange({ components })} />,
      ),
    ],
  }),
  list({
    id: "results.deformation",
    name: "Deformed shape",
    tooltip: null,
    group: "Display",
    // A thermal run has no displacement, so it is drawn undeformed. A mode has a shape.
    state: ({ run }) => ({ hidden: isThermalRun(run), label: isModalRun(run) ? "Shape" : undefined }),
    parts: ({ run, choice, onChange }) => [
      field(
        "shape",
        isModalRun(run) ? "Shape" : "Deformed shape",
        "wide",
        <label className="ribbon-field">
          <span>{isModalRun(run) ? "Shape" : "Deformed shape"}</span>
          <select
            value={choice.deformation}
            title={DEFORMATIONS[choice.deformation]}
            onChange={(event) => onChange({ deformation: event.target.value as Deformation })}
          >
            {(isModalRun(run) ? MODE_DEFORMATIONS : (Object.keys(DEFORMATIONS) as Deformation[])).map((d) => (
              <option key={d} value={d} title={DEFORMATIONS[d]}>
                {DEFORMATIONS_SHORT[d]}
              </option>
            ))}
          </select>
        </label>,
      ),
    ],
  }),
  list({
    id: "results.legend",
    name: "Legend",
    tooltip: null,
    group: "Display",
    parts: ({ choice, onChange, panels, toggle }) => {
      const legend = legendSettings(choice.legend);
      return [
        field(
          "colours",
          "Colours",
          "narrow",
          <label className="ribbon-field ribbon-field-narrow">
            <span>Colours</span>
            <select
              value={legend.colourMap}
              onChange={(event) => onChange({ legend: { ...legend, colourMap: event.target.value as ColourMap } })}
            >
              {(Object.keys(COLOUR_MAPS) as ColourMap[]).map((map) => (
                <option key={map} value={map}>
                  {COLOUR_MAPS[map].label}
                </option>
              ))}
            </select>
          </label>,
        ),
        field(
          "bands",
          "Bands",
          "tiny",
          <label className="ribbon-field ribbon-field-tiny">
            <span>Bands</span>
            <select value={legend.bands} onChange={(event) => onChange({ legend: { ...legend, bands: Number(event.target.value) } })}>
              {BAND_COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>,
          true,
        ),
        {
          kind: "button",
          key: "log",
          icon: Superscript,
          label: "Log scale",
          title: "Place the colours by the logarithm of the value, for values that span several powers of ten",
          pressed: legend.scale === "log",
          onClick: () => onChange({ legend: legendSettings({ ...legend, scale: legend.scale === "log" ? undefined : "log" }) }),
        },
        {
          kind: "button",
          key: "smooth",
          icon: Blend,
          label: "Smooth",
          title: "Colours that change smoothly with the value, in place of bands of one colour each",
          pressed: legend.continuous === true,
          onClick: () => onChange({ legend: legendSettings({ ...legend, continuous: legend.continuous !== true }) }),
        },
        {
          kind: "button",
          key: "range",
          icon: Ruler,
          label: legend.range === null ? "Range" : "Fixed range",
          widest: "Fixed range",
          title: "The values the bands span: the values drawn or a fixed range",
          pressed: panels.has("legend"),
          onClick: () => toggle("legend"),
        },
      ];
    },
  }),
  list({
    id: "results.animate",
    name: "Animate",
    tooltip: null,
    group: "Display",
    // Not offered for a thermal run, which has no displacement.
    state: ({ run }) => ({ hidden: isThermalRun(run) }),
    parts: (context) => [
      playPart(context),
      {
        kind: "button",
        key: "stop",
        icon: Square,
        label: "Stop",
        title: "Stop the motion at the deformed shape",
        disabled: !movable(context) || !context.choice.animate,
        onClick: () => context.onChange({ animate: false, paused: false }),
      },
      field(
        "speed",
        "Speed",
        "narrow",
        <label className="ribbon-field ribbon-field-narrow">
          <span>Speed</span>
          <select value={context.choice.speed ?? 1} onChange={(event) => context.onChange({ speed: Number(event.target.value) })}>
            {SPEEDS.map((speed) => (
              <option key={speed} value={speed}>
                {speed} ×
              </option>
            ))}
          </select>
        </label>,
      ),
      field(
        "scale",
        "Scale",
        "narrow",
        <label className="ribbon-field ribbon-field-narrow">
          <span>Scale</span>
          <select
            value={context.choice.exaggeration ?? 1}
            disabled={!movable(context)}
            title="How many times the deformation chosen is drawn"
            onChange={(event) => context.onChange({ exaggeration: Number(event.target.value) })}
          >
            {EXAGGERATIONS.map((times) => (
              <option key={times} value={times}>
                {times === 1 ? "As chosen" : `${times} × as chosen`}
              </option>
            ))}
          </select>
        </label>,
      ),
    ],
  }),
  list({
    id: "results.probe",
    name: "Probe",
    tooltip: null,
    group: "Query",
    // A tool, off until chosen (M25.1, ADR-348 item 3): while it is on a click on the model
    // probes the value there. The probes placed stay until Clear probes takes them away.
    parts: ({ tools, panels, toggle }) => [
      {
        kind: "button",
        key: "probe",
        icon: Locate,
        label: "Probe",
        title: "Click the model to read the value at the nearest node; press again or Escape to stop",
        pressed: panels.has("probe"),
        onClick: () => toggle("probe"),
      },
      {
        kind: "button",
        key: "clear",
        icon: Eraser,
        label: "Clear probes",
        title: "Take away the values probed by clicking on the model",
        onClick: () => tools.current?.clearProbes(),
      },
    ],
  }),
  command({
    // The viewer marks the smallest and largest value on the model with its own Min and max
    // toggle (M3.3); the ribbon's command works the same toggle (ADR-178).
    id: "results.minmax",
    name: "Min and max",
    tooltip: "Mark the smallest and largest value on the model, or take the marks away",
    icon: Crosshair,
    group: "Query",
    run: ({ tools }) => tools.current?.extremes(),
  }),
  command({
    id: "results.statistics",
    name: "Statistics",
    tooltip: "Smallest and largest value with where they are and the mean, over what is drawn or over one face or body with its integral",
    icon: ChartNoAxesColumn,
    group: "Query",
    ...panel("statistics"),
  }),
  command({
    // The safety factor is a quantity of a structural run (SPEC 11.7); the command draws it and
    // opens the safety factor tool, its theory, limit and output (SPEC 11.5; M21.11).
    id: "results.safety",
    name: "Safety factor",
    tooltip: "Draw a safety factor, margin or stress ratio by the theory and limit chosen",
    icon: ShieldCheck,
    group: "Query",
    state: ({ run, panels }) => ({ hidden: !runQuantities(run).includes("safetyFactor"), pressed: panels.has("safety") }),
    run: ({ onChange, panels, toggle }) => {
      onChange({ quantity: "safetyFactor" });
      if (!panels.has("safety")) toggle("safety");
    },
  }),
  command({
    id: "results.view.cut",
    name: "Cut plane",
    tooltip: "Cut the model with a plane and look inside, or take the cut away",
    icon: Scissors,
    group: "View",
    run: ({ tools }) => tools.current?.cut(),
  }),
  command({
    id: "results.iso",
    name: "Iso-surface",
    tooltip: "The surface inside the model where the quantity takes one value",
    icon: Layers2,
    group: "View",
    ...panel("iso"),
  }),
  command({
    id: "results.threshold",
    name: "Threshold",
    tooltip: "Only the elements whose value lies in a range, drawn solid inside the see-through model",
    icon: Filter,
    group: "View",
    ...panel("threshold"),
  }),
  command({
    id: "results.view.saved",
    name: "Saved views",
    tooltip: "Save the camera, hidden bodies and result display, and go back to them",
    icon: Eye,
    group: "View",
    run: ({ tools }) => tools.current?.views?.(),
  }),
  list({
    id: "results.capture",
    name: "Capture",
    tooltip: null,
    group: "View",
    parts: ({ recording, screenshot, record, gif }) => [
      {
        kind: "button",
        key: "screenshot",
        icon: Camera,
        label: "Screenshot",
        title: "Save the view as a PNG picture with its legend, markers and axes",
        onClick: screenshot,
      },
      {
        kind: "button",
        key: "video",
        icon: Video,
        label: recording ? "Recording…" : "Record video",
        widest: "Record video",
        title:
          "Save a few seconds of the view as a WebM video with its legend: two cycles while the shape moves, else four seconds to turn the model",
        disabled: recording,
        onClick: record,
      },
      {
        kind: "button",
        key: "gif",
        icon: Film,
        label: recording ? "Recording…" : "Save GIF",
        widest: "Recording…",
        title: "Save one cycle of the moving shape as an animated GIF with its legend; play the animation first",
        disabled: recording,
        onClick: gif,
      },
    ],
  }),
  list({
    id: "results.export.csv",
    name: "CSV",
    tooltip: null,
    group: "Export",
    state: (context) => ({ hidden: (Object.keys(CSV_LABELS) as (keyof typeof CSV_LABELS)[]).every((kind) => exportOf(context, kind) === undefined) }),
    parts: (context) => (Object.keys(CSV_LABELS) as (keyof typeof CSV_LABELS)[]).flatMap((kind) => exportPart(context, kind, CSV_LABELS[kind])),
  }),
  command({
    id: "results.export.vtk",
    name: "VTK",
    tooltip: exportTooltip(EXPORT_FILES.vtk),
    icon: FileBox,
    group: "Export",
    state: (context) => {
      const offered = exportOf(context, "vtk");
      if (offered === undefined) return { hidden: true };
      return {
        label: context.exporting === "vtk" ? "Preparing…" : undefined,
        tooltip: exportTooltip(offered.label),
        disabled: context.exporting !== null || offered.disabled,
      };
    },
    run: ({ save }) => save("vtk"),
  }),
];

const QUERY = at("results", "Results", "Query");

/** The path plot (SPEC 11.3; M21.5, ADR-285), L2 in 13.3: the quantity shown along a path. */
const PATH_PLOT: ResultCommand = {
  kind: "action",
  ...PLACE,
  level: 2,
  id: "results.path",
  name: "Path plot",
  tooltip: "Plot the quantity shown along a path through the model, and save it as CSV",
  icon: Route,
  group: "Plots",
  ...panel("path"),
};

/**
 * The XY plot (SPEC 11.3; M21.5, ADR-319), L2 in 13.3: a value at a probe, a statistic over a face
 * or a support's reaction against load case or mode number, several curves on one plot. A run
 * with one result, neither load cases nor modes, has nothing to plot it against.
 */
const XY_PLOT: ResultCommand = {
  kind: "action",
  ...PLACE,
  level: 2,
  id: "results.xy",
  name: "XY plot",
  tooltip: "Plot a value at a probe, a statistic over a face or a reaction against load case or mode number, and save it as CSV",
  icon: ChartSpline,
  group: "Plots",
  state: ({ panels, run }) => {
    const axis = xyAxisOf(run);
    return { pressed: panels.has("xy"), disabled: typeof axis === "string", tooltip: typeof axis === "string" ? axis : undefined };
  },
  run: ({ toggle }) => toggle("xy"),
};

/**
 * Linearize (SPEC 11.4; M21.1, ADR-286), L2 in 13.3: the stress along the setup's classification
 * lines through a wall, as membrane, bending and peak, with ratios to limits the user enters. A
 * modal run's mode shapes and a steady-state thermal run have no stress to linearise.
 */
const LINEARIZE: ResultCommand = {
  kind: "action",
  ...PLACE,
  level: 2,
  id: "results.linearize",
  name: "Linearize",
  tooltip: "Linearise the stress along classification lines through a wall: membrane, bending and peak, with ratios to limits you enter",
  icon: ChartLine,
  group: "Query",
  state: ({ panels, run }) => {
    const none = isModalRun(run) || isThermalRun(run);
    return {
      pressed: panels.has("linearise"),
      disabled: none,
      tooltip: none ? "Linearize reads the stress of a static or thermal stress run; this run has none." : undefined,
    };
  },
  run: ({ toggle }) => toggle("linearise"),
};

/**
 * What follows a command of the run shown in the Results workspace, in the order of SPEC 13.3:
 * the doors to the run's and the report's panels, which need no run with results, and the
 * greyed entries (M19.2b, ADR-178).
 */
const AFTER: Readonly<Record<string, readonly RegistryEntry[]>> = {
  "results.animate": [
    planned(at("results", "Results", "Display"), { id: "results.unaveraged", name: "Unaveraged results", icon: LayoutGrid, block: "Phase 1" }),
  ],
  "results.statistics": [RESULT_DOORS.reactions],
  "results.safety": [
    LINEARIZE,
    planned(QUERY, { id: "results.contact", name: "Contact results", icon: Combine, block: "first nonlinear slice" }),
    PATH_PLOT,
    XY_PLOT,
  ],
  "results.export.vtk": [
    RESULT_DOORS.share,
    RESULT_DOORS.sections,
    RESULT_DOORS.titleBlock,
    RESULT_DOORS.figures,
    RESULT_DOORS.generate,
    planned(at("results", "Report", "Report"), {
      id: "report.verification",
      name: "Verification record",
      icon: FileCheck,
      block: "first releases after launch",
    }),
  ],
};

/** Every command of the Results workspace, in the order of SPEC 13.3. */
export const RESULTS: readonly RegistryEntry[] = RESULT_COMMANDS.flatMap((entry) => [entry, ...(AFTER[entry.id] ?? [])]);
