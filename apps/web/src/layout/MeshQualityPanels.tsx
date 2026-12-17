// SPDX-License-Identifier: AGPL-3.0-or-later
// The Mesh tab's Quality group on screen (SPEC 4.4, 4.11, 13.3; M20.9c, ADR-245): the dock's
// Quality tab (the gate's rows, the per-metric table, the histograms whose bins isolate their
// elements, and the actions on failed and warned elements), its Statistics tab (nodes, elements
// by type, degrees of freedom, bodies and methods, curving and repair), and the viewer's Mesh
// quality panel (what the elements are coloured by, the legend, the worst elements located one
// by one). Words about the mesh only: no verdict word (CLAUDE.md).

import type { MeshMetricName, MeshQuality, MeshRepairRecord, MeshView } from "@clearfea/spec";
import { X } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { levelShown, useMode } from "../commands/modes";
import { useSystemUnit } from "../units/system";
import {
  binElements,
  type ElementShape,
  GATE_PALETTE,
  gateElements,
  gateWords,
  METRICS,
  metricRows,
  metricText,
  percentText,
  rowElements,
  shapesOf,
  worstElements,
} from "../viewer/meshQuality";
import { sweptWords } from "../setup/meshControls";
import { bodiesOfElements } from "../viewer/meshElements";
import type { QualityColour, QualityLegend, QualityView, ShownElements } from "../viewer/qualityView";
import { colourChoices } from "../viewer/qualityView";
import { BAND_COLOURS } from "../viewer/resultFields";
import type { MeshFiles } from "../viewer/useMeshFiles";

const count = (n: number) => n.toLocaleString("en-US");
const elements = (n: number) => `${count(n)} ${n === 1 ? "element" : "elements"}`;

/** The badge's level and words: green, yellow or red by the gate, grey when the mesh was not graded. */
export function QualityBadge({ quality }: { quality: MeshQuality | null | undefined }) {
  const words = gateWords(quality?.gate);
  return (
    <span className={`quality-badge quality-badge-${words.level}`} title={words.text}>
      <span className="quality-badge-dot" aria-hidden="true" />
      <span className="visually-hidden">{words.text}</span>
    </span>
  );
}

/** What each colour of the gate's view means. */
const GATE_KEYS = ["Within every limit", "Outside a warning limit", "Outside a limit that blocks a run"] as const;

/** The mesh's quality in the viewer: colour, legend, elements shown and the worst ones. */
export function ViewerQualityPanel({
  view,
  summary,
  files,
  legend,
  drawn,
  lengthUnit,
  onChange,
  onClose,
}: {
  view: QualityView;
  summary: MeshQuality | null;
  files: MeshFiles | null;
  legend: QualityLegend | null;
  /** Elements drawn, or null until the mesh's files are read. */
  drawn: number | null;
  lengthUnit: string;
  onChange: (next: QualityView) => void;
  onClose: () => void;
}) {
  const choices = colourChoices(summary);
  const worstOf: MeshMetricName | null = view.colour === "gate" ? null : view.colour;
  const worst = worstOf === null ? [] : worstElements(summary, worstOf);
  const showsWorst = view.show?.label.startsWith("Worst ") === true;
  return (
    <section className="viewer-panel viewer-quality" aria-label="Mesh quality view">
      <div className="viewer-panel-title">
        Mesh quality
        <button type="button" className="viewer-panel-close" title="Close" aria-label="Close the mesh quality view" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <label className="viewer-quality-colour">
        <span>Colour by</span>
        <select
          aria-label="Colour by"
          value={view.colour}
          onChange={(event) => onChange({ ...view, colour: event.target.value as QualityColour, locate: null })}
        >
          <option value="gate">Quality limits</option>
          {choices.map((m) => (
            <option key={m} value={m}>
              {METRICS[m].label}
            </option>
          ))}
        </select>
      </label>
      {legend?.kind === "gate" && (
        <ul className="viewer-quality-keys" aria-label="Colours">
          {GATE_KEYS.map((key, k) => (
            <li key={key}>
              <span className="viewer-quality-swatch" style={{ background: GATE_PALETTE[k] }} aria-hidden="true" />
              {key}
            </li>
          ))}
        </ul>
      )}
      {legend?.kind === "metric" && (
        <div className="viewer-quality-scale" role="img" aria-label={`${METRICS[legend.metric].label} from ${metricText(legend.metric, legend.higherBetter ? legend.high : legend.low, lengthUnit)} (blue) to ${metricText(legend.metric, legend.higherBetter ? legend.low : legend.high, lengthUnit)} (red)`}>
          <span className="viewer-quality-ramp" style={{ background: `linear-gradient(to right, ${BAND_COLOURS.join(", ")})` }} />
          <span className="viewer-quality-ends">
            <span>{metricText(legend.metric, legend.higherBetter ? legend.high : legend.low, lengthUnit)}</span>
            <span>{metricText(legend.metric, legend.higherBetter ? legend.low : legend.high, lengthUnit)}</span>
          </span>
          <span className="viewer-hint">Red is worse. Values beyond the histogram's range take its end colours.</span>
        </div>
      )}
      <p className="viewer-hint" role="status">
        {files === null || files.kind === "loading"
          ? "Reading each element's quality…"
          : files.kind === "failed"
            ? files.problem
            : drawn === null
              ? ""
              : view.show === null
                ? `Shows ${elements(drawn)}.`
                : `${view.show.label}: shows ${count(drawn)} of ${elements(view.show.elements.length)}.`}
      </p>
      {view.show !== null && (
        <button type="button" onClick={() => onChange({ ...view, show: null, locate: null })}>
          Show every element
        </button>
      )}
      {worstOf !== null && worst.length > 0 && (
        <div className="viewer-quality-worst">
          <div className="viewer-quality-worst-title">
            <span>Worst elements by {METRICS[worstOf].label.toLowerCase()}</span>
            {!showsWorst && (
              <button
                type="button"
                onClick={() =>
                  onChange({ ...view, show: { label: `Worst ${worst.length} by ${METRICS[worstOf].label.toLowerCase()}`, elements: worst.map((w) => w.element) } })
                }
              >
                Show only these
              </button>
            )}
          </div>
          <ol aria-label="Worst elements">
            {worst.map((w, k) => (
              <li key={`${w.shape}-${w.element}`}>
                <button
                  type="button"
                  className="link-button"
                  title={`Point the view at element ${w.element + 1}`}
                  aria-current={view.locate?.element === w.element ? "true" : undefined}
                  onClick={() => onChange({ ...view, locate: { element: w.element, n: (view.locate?.n ?? 0) + 1 } })}
                >
                  {k + 1}. {metricText(worstOf, w.value, lengthUnit)}
                </button>
                <span className="viewer-hint">
                  element {w.element + 1}, body {w.body}
                  {w.shape === "hexahedron" ? ", hexahedron" : ""}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {worstOf === null && <span className="viewer-hint">Colour by one metric to list its worst elements.</span>}
    </section>
  );
}

/** The level words of a gate row, as the report writes them. */
const levelWords = (level: "fail" | "warn") => (level === "fail" ? "Blocks a run" : "Warning only");

export type QualityActions = {
  /** Shows these elements in the viewer, coloured as given. */
  onShow: (shown: ShownElements, colour?: QualityColour) => void;
  /** Shows only these bodies. */
  onIsolateBodies: (bodies: readonly number[]) => void;
  /** Saves these elements as a saved selection and says what it did; absent where the setup cannot be changed. */
  onSave?: (shown: ShownElements) => string;
  /** Colours the whole mesh by the quality limits. */
  onColour: () => void;
  /** Lists the worst elements of a metric. */
  onWorst: (metric?: MeshMetricName) => void;
};

/** The dock's Quality tab (SPEC 4.4). */
export function QualityPane({
  meshName,
  mesh,
  files,
  actions,
  bodyLabels,
}: {
  meshName: string;
  /** The bodies' names (bodyLabels), for the words of a body whose warnings hold a run (M20.36). */
  bodyLabels?: ReadonlyMap<number, string>;
  /** The mesh whose quality is shown, or null when there is no ready mesh. */
  mesh: MeshView | null;
  files: MeshFiles | null;
  actions: QualityActions;
}) {
  const detail = levelShown(useMode(), 2);
  const lengthUnit = useSystemUnit("length");
  const [note, setNote] = useState<string | null>(null);
  const summary = mesh?.quality ?? null;
  const ready = files?.kind === "ready" ? files : null;
  const shapes = useMemo(() => (ready === null ? null : shapesOf(ready.mesh)), [ready]);
  const rows = useMemo(
    () => (summary === null ? [] : metricRows(summary, ready !== null && shapes !== null ? { quality: ready.quality, shapes } : null)),
    [summary, ready, shapes],
  );
  const [histogramOf, setHistogramOf] = useState<MeshMetricName | null>(null);
  if (mesh === null || summary === null) {
    return (
      <div className="dock-panel" id="dock-panel-quality" role="tabpanel" aria-labelledby="dock-tab-quality">
        <p className="dock-empty">No mesh to report on. Generate the mesh, or open one in the tree, to see its quality here.</p>
      </div>
    );
  }
  const words = gateWords(summary.gate, { elementCount: mesh.elementCount, bodies: summary.bodies, labels: bodyLabels });
  const gate = summary.gate;
  const failed = ready === null ? null : gateElements(ready.quality, "failed");
  const warned = ready === null ? null : gateElements(ready.quality, "warned");
  const histogramMetric = histogramOf ?? rows[0]?.metric.metric ?? null;
  const histograms = summary.metrics?.filter((m) => m.metric === histogramMetric) ?? [];
  const show = (label: string, list: readonly number[] | null, colour?: QualityColour) => {
    if (list !== null) actions.onShow({ label, elements: list }, colour);
  };
  return (
    <div className="dock-panel dock-quality" id="dock-panel-quality" role="tabpanel" aria-labelledby="dock-tab-quality">
      <p className={`dock-quality-line dock-quality-${words.level}`}>
        <QualityBadge quality={summary} />
        <strong>{meshName}</strong> {words.text}
      </p>
      {files?.kind === "failed" && <p className="dock-empty">{files.problem}</p>}
      {files?.kind === "loading" && <p className="dock-empty">Reading each element's quality…</p>}
      <div className="dock-quality-actions">
        <button type="button" onClick={actions.onColour}>
          Colour by quality
        </button>
        <button type="button" onClick={() => actions.onWorst()} disabled={summary.metrics === undefined}>
          Worst elements
        </button>
        <button type="button" disabled={failed === null || failed.length === 0} onClick={() => show("Failed elements", failed, "gate")}>
          Isolate failed elements
        </button>
        <button type="button" disabled={warned === null || warned.length === 0} onClick={() => show("Warned elements", warned, "gate")}>
          Isolate warned elements
        </button>
        <button
          type="button"
          disabled={ready === null || failed === null || failed.length === 0}
          onClick={() => ready !== null && failed !== null && actions.onIsolateBodies(bodiesOfElements(ready.mesh, failed))}
        >
          Isolate failed element bodies
        </button>
        {actions.onSave !== undefined && (
          <>
            <button
              type="button"
              disabled={failed === null || failed.length === 0}
              onClick={() => failed !== null && setNote(actions.onSave?.({ label: "Failed elements", elements: failed }) ?? null)}
            >
              Create saved selection of failed elements
            </button>
            <button
              type="button"
              disabled={warned === null || warned.length === 0}
              onClick={() => warned !== null && setNote(actions.onSave?.({ label: "Warned elements", elements: warned }) ?? null)}
            >
              Create saved selection of warned elements
            </button>
          </>
        )}
      </div>
      {note !== null && (
        <p className="dock-empty" role="status">
          {note}
        </p>
      )}
      {gate !== undefined && (
        <table className="dock-messages dock-quality-rows" aria-label="Quality limits">
          <thead>
            <tr>
              <th scope="col">Limit</th>
              <th scope="col">Level</th>
              <th scope="col">Count</th>
              <th scope="col">
                <span className="visually-hidden">Show</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {gate.rules.map((rule) => (
              <tr key={rule.id} className={rule.count > 0 ? `dock-quality-row-${rule.level}` : undefined}>
                <td>{rule.label}</td>
                <td>{levelWords(rule.level)}</td>
                <td>
                  {count(rule.count)} {rule.unit}
                </td>
                <td>
                  {rule.unit === "elements" && rule.count > 0 && (
                    <button
                      type="button"
                      className="link-button"
                      disabled={ready === null}
                      onClick={() => ready !== null && show(rule.label, rowElements(ready.quality, rule.id), "gate")}
                    >
                      Show
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {detail && rows.length > 0 && (
        <table className="dock-messages dock-quality-metrics" aria-label="Metrics">
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col">Shape</th>
              <th scope="col">Min</th>
              <th scope="col">Max</th>
              <th scope="col">Mean</th>
              <th scope="col">Std</th>
              <th scope="col" title="The 0.1st percentile, or the 99.9th where smaller is better">
                Tail
              </th>
              <th scope="col">Warning</th>
              <th scope="col">Blocking</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ metric, info, warned: w, failed: f }) => (
              <tr key={`${metric.metric}-${metric.shape}`}>
                <td>
                  <button type="button" className="link-button" title={`Histogram of ${info.label.toLowerCase()}`} onClick={() => setHistogramOf(metric.metric)}>
                    {info.label}
                  </button>
                </td>
                <td>{metric.shape === "hexahedron" ? "Hexahedra" : "Tetrahedra"}</td>
                <td>{metricText(metric.metric, metric.min, lengthUnit)}</td>
                <td>{metricText(metric.metric, metric.max, lengthUnit)}</td>
                <td>{metricText(metric.metric, metric.mean, lengthUnit)}</td>
                <td>{info.kind === "angle" ? `${metric.std.toFixed(1)}°` : metricText(metric.metric, metric.std, lengthUnit)}</td>
                <td>{metricText(metric.metric, metric.tail, lengthUnit)}</td>
                <td>{info.warning.length === 0 ? "–" : percentText(w)}</td>
                <td>{info.blocking.length === 0 ? "–" : percentText(f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {detail && histogramMetric !== null && (
        <div className="dock-quality-histograms">
          <label>
            <span>Histogram of</span>
            <select aria-label="Histogram of" value={histogramMetric} onChange={(event) => setHistogramOf(event.target.value as MeshMetricName)}>
              {colourChoices(summary).map((m) => (
                <option key={m} value={m}>
                  {METRICS[m].label}
                </option>
              ))}
            </select>
          </label>
          {histograms.map((m) => (
            <Histogram
              key={m.shape}
              metric={m}
              lengthUnit={lengthUnit}
              onBin={
                ready === null || shapes === null
                  ? undefined
                  : (bin, label) => show(label, binElements(ready.quality, shapes, m, bin), m.metric)
              }
            />
          ))}
          {ready === null && <p className="dock-empty">A bar shows its elements in the viewer once each element's quality is read.</p>}
        </div>
      )}
    </div>
  );
}

/** One metric's ten-bin histogram over one shape; a bar's click shows its elements. */
function Histogram({
  metric,
  lengthUnit,
  onBin,
}: {
  metric: NonNullable<MeshQuality["metrics"]>[number];
  lengthUnit: string;
  onBin?: (bin: number, label: string) => void;
}) {
  const most = Math.max(...metric.histogram, 1);
  const [low = 0, high = 1] = metric.range;
  const edge = (k: number) => metricText(metric.metric, low + ((high - low) * k) / 10, lengthUnit);
  const shape: ElementShape = metric.shape;
  const name = `${METRICS[metric.metric].label} of the ${shape === "hexahedron" ? "hexahedra" : "tetrahedra"}`;
  return (
    <ol className="mesh-histogram dock-histogram" aria-label={name}>
      {metric.histogram.map((n, k) => {
        const range = `${k === 0 ? "below " : ""}${edge(k)} to ${edge(k + 1)}${k === 9 ? " and above" : ""}`;
        const label = `${METRICS[metric.metric].label} ${edge(k)} to ${edge(k + 1)}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the ten bins are fixed and ordered.
          <li key={k}>
            <button
              type="button"
              className="mesh-histogram-bin"
              disabled={onBin === undefined || n === 0}
              title={`${range}: ${elements(n)}${onBin !== undefined && n > 0 ? ". Click to show them." : ""}`}
              onClick={() => onBin?.(k, label)}
            >
              <span className="mesh-histogram-range">{edge(k)}</span>
              <span className="mesh-histogram-bar" style={{ width: `${(100 * n) / most}%` }} />
              <span className="mesh-histogram-count">{count(n)}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const ELEMENT_NAMES: Record<string, string> = {
  C3D4: "C3D4 (4-node tetrahedra)",
  C3D10: "C3D10 (10-node tetrahedra)",
  C3D20: "20-node hexahedra (C3D20R or C3D20 by the integration)",
};

/** What automatic repair did, in words. */
export function repairWords(record: MeshRepairRecord | undefined): string {
  if (record === undefined) return "This mesh was made before automatic repair; it was not repaired.";
  const targets = (n: number | undefined) => `${n ?? 0} ${n === 1 ? "target element" : "target elements"}`;
  switch (record.outcome) {
    case "off":
      return "Off: the mesh was not repaired.";
    case "no_tetrahedra":
      return "Automatic: no tetrahedra to repair.";
    case "nothing_to_repair":
      return "Automatic: no element needed repair.";
    case "repaired":
      return `Automatic: ${targets(record.before)} repaired, none left.`;
    case "improved":
      return `Automatic: ${targets(record.before)} before, ${targets(record.after)} after.`;
    case "unchanged":
      return `Automatic: ${targets(record.before)}; repair could not improve them.`;
    case "not_kept":
      return "Automatic: the repaired mesh was worse by the quality limits, so the mesh made without repair is kept.";
  }
}

/** The dock's Statistics tab (SPEC 4.4). */
export function StatisticsPane({
  meshName,
  mesh,
  thermal,
  bodyLabels,
}: {
  meshName: string;
  mesh: MeshView | null;
  /** True for a thermal analysis: one degree of freedom per node, not three. */
  thermal: boolean;
  bodyLabels: ReadonlyMap<number, string>;
}) {
  if (mesh === null || mesh.status !== "ready" || mesh.nodeCount === null || mesh.elementCount === null) {
    return (
      <div className="dock-panel" id="dock-panel-statistics" role="tabpanel" aria-labelledby="dock-tab-statistics">
        <p className="dock-empty">No mesh to count. Generate the mesh, or open one in the tree, to see its statistics here.</p>
      </div>
    );
  }
  const summary = mesh.quality;
  const bodies = summary?.bodies;
  const byType = new Map<string, number>();
  if (bodies !== undefined) for (const b of bodies) byType.set(b.element, (byType.get(b.element) ?? 0) + b.elements);
  else byType.set(mesh.order === 2 ? "C3D10" : "C3D4", mesh.elementCount);
  const dof = mesh.nodeCount * (thermal ? 1 : 3);
  const curving = summary?.curving;
  // What proximity capture left out to keep a body under the per-body limit (M20.25, ADR-248).
  const narrowed = (bodies ?? []).filter((b) => b.proximity !== undefined);
  return (
    <div className="dock-panel dock-statistics" id="dock-panel-statistics" role="tabpanel" aria-labelledby="dock-tab-statistics">
      <dl className="geometry-facts" aria-label={`Statistics of ${meshName}`}>
        <dt>Nodes</dt>
        <dd>{count(mesh.nodeCount)}</dd>
        <dt>Elements</dt>
        <dd>{count(mesh.elementCount)}</dd>
        {[...byType].map(([type, n]) => (
          <Fragment key={type}>
            <dt>{ELEMENT_NAMES[type] ?? type}</dt>
            <dd>{count(n)}</dd>
          </Fragment>
        ))}
        <dt>Degrees of freedom</dt>
        <dd>
          {count(dof)} ({thermal ? "1 × nodes, thermal" : "3 × nodes"})
        </dd>
        <dt>Order</dt>
        <dd>{mesh.order === 2 ? "Second" : "First"}</dd>
        {curving != null && (
          <>
            <dt>Curved onto the model</dt>
            <dd>
              {count(curving.curved)} tetrahedra; {count(curving.straightened)} given straight edges again
            </dd>
          </>
        )}
        <dt>Automatic repair</dt>
        <dd>{repairWords(summary?.repair)}</dd>
        {narrowed.length > 0 && (
          <>
            <dt>Proximity capture</dt>
            <dd>
              {narrowed.map((b) => (
                <p key={b.tag} className="dock-statistics-note">
                  {bodyLabels.get(b.tag) ?? `Body ${b.tag}`}: {b.proximity?.text}
                </p>
              ))}
            </dd>
          </>
        )}
      </dl>
      {bodies !== undefined && bodies.length > 0 && (
        <table className="dock-messages" aria-label="Bodies">
          <thead>
            <tr>
              <th scope="col">Body</th>
              <th scope="col">Elements</th>
              <th scope="col">Type</th>
              <th scope="col">Method</th>
            </tr>
          </thead>
          <tbody>
            {bodies.map((b) => (
              <tr key={b.tag}>
                <td>{bodyLabels.get(b.tag) ?? `Body ${b.tag}`}</td>
                <td>{count(b.elements)}</td>
                <td>{b.element}</td>
                <td>
                  {b.sweep !== undefined
                    ? sweptWords(b.sweep)
                    : b.reason !== undefined
                      ? `Tetrahedra: ${b.reason.text}`
                      : "Tetrahedra"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
