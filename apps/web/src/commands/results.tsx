// SPDX-License-Identifier: AGPL-3.0-or-later
// The registry's commands of a finished run's results (M19.1; M17.1, ADR-118): what the result
// view shows (the quantity, its components and the shape, or a modal run's mode and shape), the
// legend (colours, number of bands and the range panel), the animation, capture, the viewer's
// cut plane, saved views and probes, the result tools (statistics, iso-surface, threshold) and
// the run's export files. They change only what is drawn: the run's values stay as solved.
//
// A list is an entry with its control as what it does. An entry's name and tooltip are the ones
// the ribbon shows today; its workspace, tab and group are where SPEC 13.3 places it (ADR-175).

import type { ColourMap } from "@clearfea/spec";
import {
  Camera,
  ChartNoAxesColumn,
  Eraser,
  Eye,
  FileBox,
  FileSpreadsheet,
  Filter,
  Layers2,
  Pause,
  Play,
  Ruler,
  Scissors,
  Square,
  Video,
} from "lucide-react";
import type { Deformation, ResultPanel } from "../layout/Viewer";
import { type ExportKind, exportsOf } from "../setup/RunExport";
import { ComponentsField, DEFORMATIONS, MODE_DEFORMATIONS, offersComponents, QUANTITY_GROUPS } from "../setup/RunPanel";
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
import type { ActionCommand, ControlCommand, ResultCommand, ResultContext } from "./types";

type Placed = "kind" | "planned" | "shortcut" | "level" | "workspace" | "tab";

/** Every result command exists today, is L1 in SPEC 13.3 and belongs to the Results tab of the
 * Results workspace; no key starts one yet (the keys arrive with M19.12a). */
const PLACE = { needs: "run", planned: false, shortcut: null, level: 1, workspace: "results", tab: "Results" } as const;

const command = (draft: Omit<ActionCommand<ResultContext>, Placed>): ResultCommand => ({ kind: "action", ...PLACE, ...draft });

const list = (draft: Omit<ControlCommand<ResultContext>, Placed | "icon">): ResultCommand => ({
  kind: "control",
  icon: null,
  ...PLACE,
  ...draft,
});

/** How fast the shape moves, as a multiple of one cycle in 1.6 s (M17.2). */
const SPEEDS = [0.25, 0.5, 1, 2] as const;

/** How many times the chosen deformation is drawn (M17.2). */
const EXAGGERATIONS = [0.5, 1, 2, 5, 10] as const;

const BAND_COUNTS = Array.from({ length: MAX_BANDS - MIN_BANDS + 1 }, (_, k) => MIN_BANDS + k);

/** The export commands' short names; their tooltips give the files' full names. */
const EXPORT_LABELS: Record<ExportKind, string> = {
  nodes: "Nodes CSV",
  reactions: "Reactions CSV",
  heatFlows: "Heat flows CSV",
  vtk: "VTK file",
};

/** The files' full names, as the run's own export list gives them (`exportsOf`). */
const EXPORT_FILES: Record<ExportKind, string> = {
  nodes: "Results at every node (CSV)",
  reactions: "Reactions and loads (CSV)",
  heatFlows: "Heat flows (CSV)",
  vtk: "Mesh and results (VTK)",
};

const exportTooltip = (file: string) => `Save ${file}: CSV in the units shown, VTK in SI units for ParaView`;

/** Whether the shape drawn can move: a thermal run has none, and neither has the undeformed shape. */
const movable = ({ run, choice }: ResultContext) => !isThermalRun(run) && choice.deformation !== "undeformed";

const playing = (context: ResultContext) => movable(context) && context.choice.animate && !(context.choice.paused ?? false);

/** The animation's commands are not offered for a thermal run, which has no displacement. */
const moves = ({ run }: ResultContext) => ({ hidden: isThermalRun(run) });

/** A command that opens and closes one of the result panels over the viewer. */
const panel = (name: ResultPanel) => ({
  state: ({ panels }: ResultContext) => ({ pressed: panels.has(name) }),
  run: ({ toggle }: ResultContext) => toggle(name),
});

const exports: ResultCommand[] = (Object.keys(EXPORT_LABELS) as ExportKind[]).map((kind) =>
  command({
    id: `results.export.${kind}`,
    name: EXPORT_LABELS[kind],
    tooltip: exportTooltip(EXPORT_FILES[kind]),
    icon: kind === "vtk" ? FileBox : FileSpreadsheet,
    group: "Export",
    state: ({ run, exporting }) => {
      // A modal run has no export files, and each other kind of run offers its own.
      const offered =
        isModalRun(run) || run.result == null
          ? undefined
          : exportsOf(run, run.result, isThermalRun(run), isThermalStressRun(run)).find((file) => file.kind === kind);
      if (offered === undefined) return { hidden: true };
      return {
        label: exporting === kind ? "Preparing…" : undefined,
        tooltip: exportTooltip(offered.label),
        disabled: exporting !== null || offered.disabled,
      };
    },
    run: ({ save }) => save(kind),
  }),
);

export const RESULT_COMMANDS: readonly ResultCommand[] = [
  list({
    id: "results.mode",
    name: "Mode",
    tooltip: null,
    group: "Display",
    state: ({ run }) => ({ hidden: !isModalRun(run) }),
    control: ({ run, choice, onChange }) => (
      <label className="ribbon-field">
        <span>Mode</span>
        <select value={choice.mode} onChange={(event) => onChange({ mode: Number(event.target.value) })}>
          {Array.from({ length: run.result?.frequencies?.length ?? 0 }, (_, k) => k + 1).map((mode) => (
            <option key={mode} value={mode}>
              Mode {mode}
            </option>
          ))}
        </select>
      </label>
    ),
  }),
  list({
    id: "results.quantity",
    name: "Contour",
    tooltip: null,
    group: "Display",
    state: ({ run }) => ({ hidden: isModalRun(run) }),
    control: ({ run, choice, onChange }) => (
      <label className="ribbon-field">
        <span>Contour</span>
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
      </label>
    ),
  }),
  list({
    id: "results.components",
    name: "Components",
    tooltip: null,
    group: "Display",
    state: ({ run, choice }) => ({ hidden: isModalRun(run) || !offersComponents(run, choice.quantity) }),
    control: ({ run, choice, onChange }) => (
      <ComponentsField ribbon run={run} choice={choice.components ?? null} onChange={(components) => onChange({ components })} />
    ),
  }),
  list({
    id: "results.deformation",
    name: "Deformation",
    tooltip: null,
    group: "Display",
    // A thermal run has no displacement, so it is drawn undeformed. A mode has a shape.
    state: ({ run }) => ({ hidden: isThermalRun(run), label: isModalRun(run) ? "Shape" : undefined }),
    control: ({ run, choice, onChange }) => (
      <label className="ribbon-field">
        <span>{isModalRun(run) ? "Shape" : "Deformation"}</span>
        <select value={choice.deformation} onChange={(event) => onChange({ deformation: event.target.value as Deformation })}>
          {(isModalRun(run) ? MODE_DEFORMATIONS : (Object.keys(DEFORMATIONS) as Deformation[])).map((d) => (
            <option key={d} value={d}>
              {DEFORMATIONS[d]}
            </option>
          ))}
        </select>
      </label>
    ),
  }),
  list({
    id: "results.legend.colours",
    name: "Colours",
    tooltip: null,
    group: "Display",
    control: ({ choice, onChange }) => {
      const legend = legendSettings(choice.legend);
      return (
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
        </label>
      );
    },
  }),
  list({
    id: "results.legend.bands",
    name: "Bands",
    tooltip: null,
    group: "Display",
    control: ({ choice, onChange }) => {
      const legend = legendSettings(choice.legend);
      return (
        <label className="ribbon-field ribbon-field-narrow">
          <span>Bands</span>
          <select value={legend.bands} onChange={(event) => onChange({ legend: { ...legend, bands: Number(event.target.value) } })}>
            {BAND_COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      );
    },
  }),
  command({
    id: "results.legend.range",
    name: "Range",
    tooltip: "The values the bands span: the values drawn or a fixed range",
    icon: Ruler,
    group: "Display",
    state: ({ choice, panels }) => ({
      label: legendSettings(choice.legend).range === null ? undefined : "Fixed range",
      pressed: panels.has("legend"),
    }),
    run: ({ toggle }) => toggle("legend"),
  }),
  command({
    id: "results.animation.play",
    name: "Play",
    tooltip: "Grow the deformed shape from the undeformed one and back",
    icon: Play,
    group: "Display",
    state: (context) => {
      const now = playing(context);
      return {
        ...moves(context),
        ...(now ? { label: "Pause", icon: Pause } : {}),
        tooltip: movable(context)
          ? now
            ? "Hold the shape where it is"
            : isModalRun(context.run)
              ? "Swing the mode shape about the undeformed shape"
              : undefined
          : "Choose a deformed shape to animate it",
        disabled: !movable(context),
        pressed: now,
      };
    },
    run: (context) => context.onChange(playing(context) ? { paused: true } : { animate: true, paused: false }),
  }),
  command({
    id: "results.animation.stop",
    name: "Stop",
    tooltip: "Stop the motion at the deformed shape",
    icon: Square,
    group: "Display",
    state: (context) => ({ ...moves(context), disabled: !movable(context) || !context.choice.animate }),
    run: ({ onChange }) => onChange({ animate: false, paused: false }),
  }),
  list({
    id: "results.animation.speed",
    name: "Speed",
    tooltip: null,
    group: "Display",
    state: moves,
    control: ({ choice, onChange }) => (
      <label className="ribbon-field ribbon-field-narrow">
        <span>Speed</span>
        <select value={choice.speed ?? 1} onChange={(event) => onChange({ speed: Number(event.target.value) })}>
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed} ×
            </option>
          ))}
        </select>
      </label>
    ),
  }),
  list({
    id: "results.animation.scale",
    name: "Scale",
    tooltip: "How many times the deformation chosen is drawn",
    group: "Display",
    state: moves,
    control: (context) => (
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
      </label>
    ),
  }),
  command({
    id: "results.capture.screenshot",
    name: "Screenshot",
    tooltip: "Save the view as a PNG picture with its legend, markers and axes",
    icon: Camera,
    group: "View",
    run: ({ screenshot }) => screenshot(),
  }),
  command({
    id: "results.capture.video",
    name: "Record video",
    tooltip:
      "Save a few seconds of the view as a WebM video with its legend: two cycles while the shape moves, else four seconds to turn the model",
    icon: Video,
    group: "View",
    state: ({ recording }) => (recording ? { label: "Recording…", disabled: true } : {}),
    run: ({ record }) => record(),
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
    id: "results.view.saved",
    name: "Saved views",
    tooltip: "Save the camera, hidden bodies and result display, and go back to them",
    icon: Eye,
    group: "View",
    run: ({ tools }) => tools.current?.views?.(),
  }),
  command({
    id: "results.probes.clear",
    name: "Clear probes",
    tooltip: "Take away the values probed by clicking on the model",
    icon: Eraser,
    group: "Query",
    run: ({ tools }) => tools.current?.clearProbes(),
  }),
  command({
    id: "results.statistics",
    name: "Statistics",
    tooltip: "Smallest and largest value with where they are, the mean over the area drawn, and each body's range",
    icon: ChartNoAxesColumn,
    group: "Query",
    ...panel("statistics"),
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
  ...exports,
];
