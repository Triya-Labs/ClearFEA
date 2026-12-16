// SPDX-License-Identifier: AGPL-3.0-or-later
// The path plot's panel over the result view (SPEC 11.3; M21.5, ADR-285): the path's points,
// typed in the length unit shown, picked on the model or the cut plane's section, or taken from
// the probes; how many points along it to sample; the graph of the quantity shown along the
// path, with the value at each of its points and the smallest and largest; and its CSV file.
// The sampling itself is viewer/path.ts.

import { Crosshair, FileSpreadsheet, MapPin, Plus, Trash2, X } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useState } from "react";
import { tick } from "../setup/PropertyGraph";
import { fromSi, toSi } from "../units/convert";
import { MAX_SAMPLES, MIN_SAMPLES, type PathSamples, type Point3, pathExtremes, pointName } from "../viewer/path";

/** One of the path's points as the panel holds it: its three fields as typed, in the length unit
 * shown, and the point in metres they give (exactly as picked or probed until one is typed). */
export type PathRow = { text: readonly [string, string, string]; metres: Point3 | null };

/** A row for a point in metres: its fields read to seven figures, the point kept exactly. */
export function rowOf(point: Point3, lengthUnit: string): PathRow {
  const text = point.map((c) => String(Number(fromSi(c, lengthUnit, "length").toPrecision(7)))) as [string, string, string];
  return { text, metres: point };
}

/** A row after one of its fields is typed: the point from all three fields, or null while one
 * is not a number. */
export function typedRow(row: PathRow, axis: 0 | 1 | 2, typed: string, lengthUnit: string): PathRow {
  const text = row.text.map((t, k) => (k === axis ? typed : t)) as [string, string, string];
  const numbers = text.map((t) => (t.trim() === "" ? Number.NaN : Number(t)));
  const metres = numbers.every(Number.isFinite)
    ? (numbers.map((n) => toSi(n, lengthUnit, "length")) as [number, number, number])
    : null;
  return { text, metres };
}

/** The path's points in metres, or null while fewer than two are complete or one is not. */
export function pathPoints(rows: readonly PathRow[]): Point3[] | null {
  if (rows.length < 2 || rows.some((r) => r.metres === null)) return null;
  return rows.map((r) => r.metres as Point3);
}

/** The number of samples as typed, or null when it is not a whole number in the range. */
export function samplesOf(text: string): number | null {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= MIN_SAMPLES && n <= MAX_SAMPLES ? n : null;
}

/** What the panel shows of the quantity: its name, unit and kind, and a value in SI written in its unit. */
export type PathQuantity = { label: string; unit: string; kind: string; shown: (si: number) => string };

/** The sampled path with the quantity's value at each sample and at each of the path's points
 * (NaN outside the model). */
export type PathPlot = { samples: PathSamples; values: Float64Array; atPoints: number[] };

const WIDTH = 300;
const HEIGHT = 170;
const LEFT = 52;
const RIGHT = 10;
const TOP = 16;
const BOTTOM = 34;

/** The graph of the quantity along the path, with a readout of the sample under the pointer. */
function PathGraph({ plot, quantity, lengthUnit }: { plot: PathPlot; quantity: PathQuantity; lengthUnit: string }) {
  const { samples, values } = plot;
  const [hover, setHover] = useState<number | null>(null);
  const along = (si: number) => fromSi(si, lengthUnit, "length");
  const inUnit = (si: number) => fromSi(si, quantity.unit, quantity.kind);
  const extremes = pathExtremes(values);
  if (extremes === null) return <p className="viewer-hint">No point of the path lies inside the model.</p>;
  let v0 = inUnit(values[extremes.min] ?? 0);
  let v1 = inUnit(values[extremes.max] ?? 0);
  if (v0 === v1) {
    const pad = Math.abs(v0) * 0.1 || 1;
    v0 -= pad;
    v1 += pad;
  }
  const length = along(samples.length);
  const x = (si: number) => LEFT + (along(si) / length) * (WIDTH - LEFT - RIGHT);
  const y = (si: number) => TOP + (1 - (inUnit(si) - v0) / (v1 - v0)) * (HEIGHT - TOP - BOTTOM);
  // The curve, broken where the path leaves the model; each run named by its first sample.
  const runs: { from: number; points: string }[] = [];
  let run: string[] = [];
  let from = 0;
  values.forEach((v, k) => {
    if (Number.isNaN(v)) {
      if (run.length > 0) runs.push({ from, points: run.join(" ") });
      run = [];
      return;
    }
    if (run.length === 0) from = k;
    run.push(`${x(samples.distance[k] ?? 0).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (run.length > 0) runs.push({ from, points: run.join(" ") });
  const bottom = HEIGHT - BOTTOM;
  const pick = (event: ReactPointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const at = ((event.clientX - box.left) / box.width) * WIDTH;
    const share = Math.min(Math.max((at - LEFT) / (WIDTH - LEFT - RIGHT), 0), 1);
    setHover(Math.round(share * (samples.count - 1)));
  };
  const hovered = hover === null || hover >= samples.count ? null : hover;
  const unit = quantity.unit === "1" ? "" : `, ${quantity.unit}`;
  return (
    <figure className="path-graph">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Graph of ${quantity.label} along the path: ${samples.count} points over ${tick(length)} ${lengthUnit}, values from ${quantity.shown(values[extremes.min] ?? 0)} to ${quantity.shown(values[extremes.max] ?? 0)}.`}
      >
        <line className="path-graph-axis" x1={LEFT} y1={bottom} x2={WIDTH - RIGHT} y2={bottom} />
        <line className="path-graph-axis" x1={LEFT} y1={TOP} x2={LEFT} y2={bottom} />
        {samples.at.map((at, k) => (
          <g key={pointName(k)}>
            <line className="path-graph-point" x1={x(at)} y1={TOP} x2={x(at)} y2={bottom} />
            <text className="path-graph-name" x={x(at)} y={TOP - 4} textAnchor="middle">
              {pointName(k)}
            </text>
          </g>
        ))}
        <text className="path-graph-tick" x={LEFT - 4} y={TOP + 4} textAnchor="end">
          {tick(v1)}
        </text>
        <text className="path-graph-tick" x={LEFT - 4} y={bottom} textAnchor="end">
          {tick(v0)}
        </text>
        <text className="path-graph-tick" x={LEFT} y={bottom + 14} textAnchor="middle">
          0
        </text>
        <text className="path-graph-tick" x={WIDTH - RIGHT} y={bottom + 14} textAnchor="end">
          {tick(length)}
        </text>
        <text className="path-graph-tick" x={(LEFT + WIDTH - RIGHT) / 2} y={HEIGHT - 4} textAnchor="middle">
          Distance along the path, {lengthUnit}
        </text>
        {runs.map((run) => (
          <polyline key={run.from} className="path-graph-line" points={run.points} />
        ))}
        {hovered !== null && !Number.isNaN(values[hovered] ?? Number.NaN) && (
          <circle className="path-graph-dot" cx={x(samples.distance[hovered] ?? 0)} cy={y(values[hovered] ?? 0)} r={3.5} />
        )}
        <rect
          className="path-graph-hit"
          x={LEFT}
          y={TOP}
          width={WIDTH - LEFT - RIGHT}
          height={bottom - TOP}
          onPointerMove={pick}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      <figcaption className="viewer-hint" aria-live="polite">
        {hovered === null
          ? `${quantity.label}${unit}. Point at the graph to read a value.`
          : `${tick(along(samples.distance[hovered] ?? 0))} ${lengthUnit} along: ${
              Number.isNaN(values[hovered] ?? Number.NaN) ? "outside the model" : quantity.shown(values[hovered] ?? 0)
            }`}
      </figcaption>
    </figure>
  );
}

export function PathPanel({
  rows,
  onRowsChange,
  lengthUnit,
  picking,
  onPickingChange,
  probes,
  onThroughProbes,
  samplesText,
  onSamplesText,
  quantity,
  plot,
  status,
  onSave,
  onClose,
}: {
  rows: readonly PathRow[];
  onRowsChange: (next: PathRow[]) => void;
  lengthUnit: string;
  picking: boolean;
  onPickingChange: (on: boolean) => void;
  /** How many probes are placed: two or more give a path through them. */
  probes: number;
  onThroughProbes: () => void;
  samplesText: string;
  onSamplesText: (text: string) => void;
  quantity: PathQuantity;
  /** The sampled path, or null while it cannot be drawn; `status` says why. */
  plot: PathPlot | null;
  status: string;
  onSave: () => void;
  onClose: () => void;
}) {
  const next = pointName(rows.length);
  const samplesProblem = samplesOf(samplesText) === null ? `Enter a whole number from ${MIN_SAMPLES} to ${MAX_SAMPLES.toLocaleString("en-US")}.` : null;
  const extremes = plot === null ? null : pathExtremes(plot.values);
  const where = (k: number) => `${tick(fromSi(plot?.samples.distance[k] ?? 0, lengthUnit, "length"))} ${lengthUnit} along`;
  return (
    <section className="viewer-panel viewer-path" aria-label="Path plot">
      <div className="viewer-panel-title">
        Path plot
        <button type="button" className="viewer-panel-close" title="Close" aria-label="Close the path plot" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="viewer-statistics-quantity">{quantity.unit === "1" ? quantity.label : `${quantity.label} (${quantity.unit})`}</div>
      <table className="viewer-path-points" aria-label="Points of the path">
        <thead>
          <tr>
            <th scope="col">Point</th>
            <th scope="col">x ({lengthUnit})</th>
            <th scope="col">y ({lengthUnit})</th>
            <th scope="col">z ({lengthUnit})</th>
            <th scope="col">
              <span className="visually-hidden">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, k) => {
            const name = pointName(k);
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                {([0, 1, 2] as const).map((axis) => (
                  <td key={axis}>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`${"xyz"[axis]} of ${name}`}
                      aria-invalid={row.metres === null && (row.text[axis] ?? "").trim() !== "" && !Number.isFinite(Number(row.text[axis]))}
                      value={row.text[axis]}
                      onChange={(event) => onRowsChange(rows.map((r, j) => (j === k ? typedRow(r, axis, event.target.value, lengthUnit) : r)))}
                    />
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="viewer-panel-close"
                    title={`Remove point ${name}`}
                    aria-label={`Remove point ${name}`}
                    onClick={() => onRowsChange(rows.filter((_, j) => j !== k))}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.some((r) => r.metres === null) && <span className="form-problem">Enter a number for x, y and z of every point.</span>}
      <div className="viewer-path-buttons">
        <button
          type="button"
          aria-pressed={picking}
          title="Click the model, or the cut plane's section, to add points to the path"
          onClick={() => onPickingChange(!picking)}
        >
          <Crosshair size={14} aria-hidden="true" />
          Pick
        </button>
        <button type="button" title="Add a point to type in" onClick={() => onRowsChange([...rows, { text: ["", "", ""], metres: null }])}>
          <Plus size={14} aria-hidden="true" />
          Add point
        </button>
        <button
          type="button"
          disabled={probes < 2}
          title={probes < 2 ? "Place two probes or more first" : "A path through the probes' nodes, in the order they were placed"}
          onClick={onThroughProbes}
        >
          <MapPin size={14} aria-hidden="true" />
          Through the probes
        </button>
        <button type="button" disabled={rows.length === 0} onClick={() => onRowsChange([])}>
          Clear
        </button>
      </div>
      {picking && (
        <span className="viewer-hint viewer-hint-box">
          Click the model or the cut plane's section to place point {next}. Press Pick again to stop.
        </span>
      )}
      <label className="viewer-path-samples">
        Points along the path
        <input
          type="text"
          inputMode="numeric"
          aria-label="Points along the path"
          aria-invalid={samplesProblem !== null}
          value={samplesText}
          onChange={(event) => onSamplesText(event.target.value)}
        />
      </label>
      {samplesProblem !== null && <span className="form-problem">{samplesProblem}</span>}
      <div className="viewer-cut-status" role="status">
        {status}
      </div>
      {plot !== null && (
        <>
          <PathGraph plot={plot} quantity={quantity} lengthUnit={lengthUnit} />
          <dl className="viewer-path-values">
            {plot.atPoints.map((v, k) => (
              <div key={pointName(k)}>
                <dt>At {pointName(k)}</dt>
                <dd>{Number.isNaN(v) ? "Outside the model" : quantity.shown(v)}</dd>
              </div>
            ))}
            {extremes !== null && (
              <>
                <div>
                  <dt>Largest</dt>
                  <dd>
                    {quantity.shown(plot.values[extremes.max] ?? 0)} <span className="viewer-hint">{where(extremes.max)}</span>
                  </dd>
                </div>
                <div>
                  <dt>Smallest</dt>
                  <dd>
                    {quantity.shown(plot.values[extremes.min] ?? 0)} <span className="viewer-hint">{where(extremes.min)}</span>
                  </dd>
                </div>
              </>
            )}
          </dl>
          <div className="viewer-path-buttons">
            <button type="button" title="Save each point's distance, position and value as a CSV file, in the units shown" onClick={onSave}>
              <FileSpreadsheet size={14} aria-hidden="true" />
              Save CSV
            </button>
          </div>
        </>
      )}
      <span className="viewer-hint">
        The path is on the undeformed model. Each point takes its element's interpolation of the values at its nodes, as the
        solver's elements do; a point on a node takes the node's own value, as a probe there shows.
      </span>
    </section>
  );
}
