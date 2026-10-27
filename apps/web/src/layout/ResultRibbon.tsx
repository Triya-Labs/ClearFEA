// SPDX-License-Identifier: AGPL-3.0-or-later
// The Results tab's own groups (M17.1, ADR-118): what the result view shows (the quantity, its
// components and the shape, or a modal run's mode and shape), the legend (colours, number of
// bands and the range panel) and the result tools (statistics). They change only what is drawn:
// the run's values stay as solved.

import type { ColourMap, RunView } from "@clearfea/spec";
import { ChartNoAxesColumn, Ruler } from "lucide-react";
import type { ResultPanel } from "./Viewer";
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
  legendSettings,
  MAX_BANDS,
  MIN_BANDS,
  QUANTITIES,
  type Quantity,
  runQuantities,
} from "../viewer/resultFields";

const BAND_COUNTS = Array.from({ length: MAX_BANDS - MIN_BANDS + 1 }, (_, k) => MIN_BANDS + k);

export function ResultRibbon({
  run,
  choice,
  onChange,
  panels,
  onPanelsChange,
}: {
  run: Pick<RunView, "spec" | "result">;
  /** The choice as the run can show it (runChoice). */
  choice: ResultChoice;
  onChange: (next: Partial<ResultChoice>) => void;
  panels: ReadonlySet<ResultPanel>;
  onPanelsChange: (next: Set<ResultPanel>) => void;
}) {
  const modal = isModalRun(run);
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
      <Group label="Tools">
        <Command
          icon={ChartNoAxesColumn}
          label="Statistics"
          title="Smallest and largest value with where they are, the mean over the area drawn, and each body's range"
          pressed={panels.has("statistics")}
          onClick={() => toggle("statistics")}
        />
      </Group>
    </>
  );
}
