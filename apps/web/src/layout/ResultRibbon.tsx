// SPDX-License-Identifier: AGPL-3.0-or-later
// The Results tab's own groups (M17.1, ADR-118): what the result view shows (the quantity, its
// components and the shape, or a modal run's mode and shape), the legend (colours, number of
// bands and the range panel), the animation, capture, the viewer's cut plane, saved views and
// probes, the result tools (statistics, iso-surface, threshold) and the run's export files
// (ADR-118). They change only what is drawn: the run's values stay as solved.

import type { ColourMap, RunView } from "@clearfea/spec";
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
import { type MutableRefObject, useState } from "react";
import { useToast } from "../ui/Toasts";
import { saveBlob } from "../saveBlob";
import { type ExportKind, exportRun, exportsOf } from "../setup/RunExport";
import type { ExportUnits } from "../viewer/resultExport";
import type { ResultPanel, ViewerCapture, ViewerTools } from "./Viewer";
import { Command, Group } from "./Ribbon";
import {
  ComponentsField,
  DEFORMATIONS,
  MODE_DEFORMATIONS,
  offersComponents,
  QUANTITY_GROUPS,
  type ResultChoice,
} from "../setup/RunPanel";
import type { Deformation } from "./Viewer";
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

/** How fast the shape moves, as a multiple of one cycle in 1.6 s (M17.2). */
const SPEEDS = [0.25, 0.5, 1, 2] as const;

/** How many times the chosen deformation is drawn (M17.2). */
const EXAGGERATIONS = [0.5, 1, 2, 5, 10] as const;

/** A file name from what is drawn: lower case, words joined by hyphens. */
export function captureName(name: string, extension: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `clearfea-${slug === "" ? "result" : slug}.${extension}`;
}

/** The export commands' short names; their titles give the files' full names. */
const EXPORT_LABELS: Record<ExportKind, string> = {
  nodes: "Nodes CSV",
  reactions: "Reactions CSV",
  heatFlows: "Heat flows CSV",
  vtk: "VTK file",
};

const BAND_COUNTS = Array.from({ length: MAX_BANDS - MIN_BANDS + 1 }, (_, k) => MIN_BANDS + k);

export function ResultRibbon({
  run,
  choice,
  onChange,
  panels,
  onPanelsChange,
  capture,
  tools,
  units,
}: {
  run: RunView;
  /** The choice as the run can show it (runChoice). */
  choice: ResultChoice;
  onChange: (next: Partial<ResultChoice>) => void;
  panels: ReadonlySet<ResultPanel>;
  onPanelsChange: (next: Set<ResultPanel>) => void;
  /** The viewer's capture of what it draws (M17.2). */
  capture: MutableRefObject<ViewerCapture | null>;
  /** The viewer's cut plane, saved views and probes (close of M17). */
  tools: MutableRefObject<ViewerTools | null>;
  /** The units the results are shown in, for the CSV files. */
  units: ExportUnits;
}) {
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [recording, setRecording] = useState(false);
  const toast = useToast();
  const problem = (text: string) => toast.show(text, "problem");
  const thermal = isThermalRun(run);
  const movable = !thermal && choice.deformation !== "undeformed";
  const playing = movable && choice.animate && !(choice.paused ?? false);
  const takeScreenshot = async () => {
    const now = capture.current;
    if (now === null) return problem("Wait until the results are drawn, then take the screenshot.");
    try {
      const file = captureName(now.name, "png");
      saveBlob(await now.screenshot(), file);
      toast.show(`Screenshot saved as ${file}.`);
    } catch (error) {
      problem(error instanceof Error ? error.message : "The browser could not make the screenshot. Try again.");
    }
  };
  const recordVideo = async () => {
    const now = capture.current;
    if (now === null) return problem("Wait until the results are drawn, then record the video.");
    setRecording(true);
    const video = await now.record();
    setRecording(false);
    if (typeof video === "string") return problem(video);
    const file = captureName(now.name, "webm");
    saveBlob(video, file);
    toast.show(`Video saved as ${file}.`);
  };
  const modal = isModalRun(run);
  const save = (kind: ExportKind) => {
    const result = run.result;
    if (result === null || result === undefined) return;
    setExporting(kind);
    exportRun(kind, run, result, units)
      .then((file) => toast.show(`Saved ${file}.`))
      .catch((error: unknown) => problem(error instanceof Error ? error.message : String(error)))
      .finally(() => setExporting(null));
  };
  const legend = legendSettings(choice.legend);
  const modes = run.result?.frequencies?.length ?? 0;
  const toggle = (panel: ResultPanel) => {
    const next = new Set(panels);
    if (next.has(panel)) next.delete(panel);
    else next.add(panel);
    onPanelsChange(next);
  };
  return (
    <>
      <Group label="Show">
        {modal ? (
          <label className="ribbon-field">
            <span>Mode</span>
            <select value={choice.mode} onChange={(event) => onChange({ mode: Number(event.target.value) })}>
              {Array.from({ length: modes }, (_, k) => k + 1).map((mode) => (
                <option key={mode} value={mode}>
                  Mode {mode}
                </option>
              ))}
            </select>
          </label>
        ) : (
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
        )}
        {!modal && offersComponents(run, choice.quantity) && (
          <ComponentsField ribbon run={run} choice={choice.components ?? null} onChange={(components) => onChange({ components })} />
        )}
        {!isThermalRun(run) && (
          <label className="ribbon-field">
            <span>{modal ? "Shape" : "Deformation"}</span>
            <select value={choice.deformation} onChange={(event) => onChange({ deformation: event.target.value as Deformation })}>
              {(modal ? MODE_DEFORMATIONS : (Object.keys(DEFORMATIONS) as Deformation[])).map((d) => (
                <option key={d} value={d}>
                  {DEFORMATIONS[d]}
                </option>
              ))}
            </select>
          </label>
        )}
      </Group>
      <Group label="Legend">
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
        <Command
          icon={Ruler}
          label={legend.range === null ? "Range" : "Fixed range"}
          title="The values the bands span: the values drawn or a fixed range"
          pressed={panels.has("legend")}
          onClick={() => toggle("legend")}
        />
      </Group>
      {!thermal && (
        <Group label="Animation">
          <Command
            icon={playing ? Pause : Play}
            label={playing ? "Pause" : "Play"}
            title={
              movable
                ? playing
                  ? "Hold the shape where it is"
                  : modal
                    ? "Swing the mode shape about the undeformed shape"
                    : "Grow the deformed shape from the undeformed one and back"
                : "Choose a deformed shape to animate it"
            }
            disabled={!movable}
            pressed={playing}
            onClick={() => onChange(playing ? { paused: true } : { animate: true, paused: false })}
          />
          <Command
            icon={Square}
            label="Stop"
            title="Stop the motion at the deformed shape"
            disabled={!movable || !choice.animate}
            onClick={() => onChange({ animate: false, paused: false })}
          />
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
          <label className="ribbon-field ribbon-field-narrow">
            <span>Scale</span>
            <select
              value={choice.exaggeration ?? 1}
              disabled={!movable}
              title="How many times the deformation chosen is drawn"
              onChange={(event) => onChange({ exaggeration: Number(event.target.value) })}
            >
              {EXAGGERATIONS.map((times) => (
                <option key={times} value={times}>
                  {times === 1 ? "As chosen" : `${times} × as chosen`}
                </option>
              ))}
            </select>
          </label>
        </Group>
      )}
      <Group label="Capture">
        <Command
          icon={Camera}
          label="Screenshot"
          title="Save the view as a PNG picture with its legend, markers and axes"
          onClick={() => void takeScreenshot()}
        />
        <Command
          icon={Video}
          label={recording ? "Recording…" : "Record video"}
          title="Save a few seconds of the view as a WebM video with its legend: two cycles while the shape moves, else four seconds to turn the model"
          disabled={recording}
          onClick={() => void recordVideo()}
        />
      </Group>
      <Group label="View">
        <Command
          icon={Scissors}
          label="Cut plane"
          title="Cut the model with a plane and look inside, or take the cut away"
          onClick={() => tools.current?.cut()}
        />
        <Command
          icon={Eye}
          label="Saved views"
          title="Save the camera, hidden bodies and result display, and go back to them"
          onClick={() => tools.current?.views?.()}
        />
        <Command
          icon={Eraser}
          label="Clear probes"
          title="Take away the values probed by clicking on the model"
          onClick={() => tools.current?.clearProbes()}
        />
      </Group>
      <Group label="Tools">
        <Command
          icon={ChartNoAxesColumn}
          label="Statistics"
          title="Smallest and largest value with where they are, the mean over the area drawn, and each body's range"
          pressed={panels.has("statistics")}
          onClick={() => toggle("statistics")}
        />
        <Command
          icon={Layers2}
          label="Iso-surface"
          title="The surface inside the model where the quantity takes one value"
          pressed={panels.has("iso")}
          onClick={() => toggle("iso")}
        />
        <Command
          icon={Filter}
          label="Threshold"
          title="Only the elements whose value lies in a range, drawn solid inside the see-through model"
          pressed={panels.has("threshold")}
          onClick={() => toggle("threshold")}
        />
      </Group>
      {!modal && run.result != null && (
        <Group label="Export">
          {exportsOf(run, run.result, thermal, isThermalStressRun(run)).map(({ kind, label, disabled }) => (
            <Command
              key={kind}
              icon={kind === "vtk" ? FileBox : FileSpreadsheet}
              label={exporting === kind ? "Preparing…" : EXPORT_LABELS[kind]}
              title={`Save ${label}: CSV in the units shown, VTK in SI units for ParaView`}
              disabled={exporting !== null || disabled}
              onClick={() => save(kind)}
            />
          ))}
        </Group>
      )}
    </>
  );
}
