// SPDX-License-Identifier: AGPL-3.0-or-later
// The graph of a property table (M21.10, ADR-275): the value against temperature as the solver reads
// it, straight between rows and flat beyond the first and the last (dashed). Drawn in the table's own
// units, once two rows are filled in rising temperature; the table above it is its table view.

import type { PropertyTableRow } from "@clearfea/spec";
import { shown } from "../units/parse";

const WIDTH = 300;
const HEIGHT = 150;
const LEFT = 52;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 34;

/** The rows to draw: complete, and rising in temperature; null when fewer than two or not rising. */
export function graphRows(rows: readonly PropertyTableRow[]): { temperature: number; value: number }[] | null {
  const filled = rows.filter((r): r is { temperature: number; value: number } => r.temperature !== null && r.value !== null);
  if (filled.length < 2) return null;
  for (let k = 1; k < filled.length; k++) {
    if ((filled[k]?.temperature ?? 0) <= (filled[k - 1]?.temperature ?? 0)) return null;
  }
  return filled;
}

/**
 * A tick's text: four significant digits at most, and an exponent for a value under 0.001 or of a
 * million or more (a coefficient of 1/°C, a modulus in Pa), which would not fit the axis written out.
 */
export function tick(value: number): string {
  const rounded = Number(value.toPrecision(4));
  const size = Math.abs(rounded);
  if (size !== 0 && (size < 1e-3 || size >= 1e6)) {
    const [mantissa = "0", exponent = "0"] = rounded.toExponential(3).split("e");
    return `${shown(Number(mantissa))}e${Number(exponent)}`;
  }
  return shown(rounded);
}

export function PropertyGraph({
  label,
  rows,
  temperatureUnit,
  unit,
}: {
  /** The property ("Young's modulus"). */
  label: string;
  rows: readonly PropertyTableRow[];
  temperatureUnit: string;
  /** The value column's unit; none for Poisson's ratio. */
  unit?: string;
}) {
  const points = graphRows(rows);
  if (points === null) {
    return <p className="field-hint property-graph-empty">The graph shows once two rows are filled in, in rising temperature.</p>;
  }
  const t0 = points[0]?.temperature ?? 0;
  const t1 = points.at(-1)?.temperature ?? 1;
  const values = points.map((p) => p.value);
  let v0 = Math.min(...values);
  let v1 = Math.max(...values);
  if (v0 === v1) {
    // A constant table: a flat line in the middle of a band around it.
    const pad = Math.abs(v0) * 0.1 || 1;
    v0 -= pad;
    v1 += pad;
  }
  // The rows span the middle 90 % of the width, so the flat runs beyond them show.
  const span = t1 - t0;
  const x = (t: number) => LEFT + ((t - (t0 - span * 0.05)) / (span * 1.1)) * (WIDTH - LEFT - RIGHT);
  const y = (v: number) => TOP + (1 - (v - v0) / (v1 - v0)) * (HEIGHT - TOP - BOTTOM);
  const line = points.map((p) => `${x(p.temperature).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const first = points[0] ?? { temperature: t0, value: v0 };
  const last = points.at(-1) ?? { temperature: t1, value: v1 };
  const valueUnit = unit === undefined ? "" : ` ${unit}`;
  const bottom = HEIGHT - BOTTOM;
  return (
    <figure className="property-graph">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Graph of ${label} against temperature: ${points.length} rows from ${tick(t0)} to ${tick(t1)} ${temperatureUnit}, values from ${tick(Math.min(...values))} to ${tick(Math.max(...values))}${valueUnit}.`}
      >
        <line className="property-graph-axis" x1={LEFT} y1={bottom} x2={WIDTH - RIGHT} y2={bottom} />
        <line className="property-graph-axis" x1={LEFT} y1={TOP} x2={LEFT} y2={bottom} />
        <text className="property-graph-tick" x={LEFT - 4} y={y(v1) + 4} textAnchor="end">
          {tick(v1)}
        </text>
        <text className="property-graph-tick" x={LEFT - 4} y={y(v0) + 4} textAnchor="end">
          {tick(v0)}
        </text>
        <text className="property-graph-tick" x={x(t0)} y={bottom + 14} textAnchor="middle">
          {tick(t0)}
        </text>
        <text className="property-graph-tick" x={x(t1)} y={bottom + 14} textAnchor="middle">
          {tick(t1)}
        </text>
        <text className="property-graph-tick" x={(LEFT + WIDTH - RIGHT) / 2} y={HEIGHT - 4} textAnchor="middle">
          Temperature, {temperatureUnit}
        </text>
        <line className="property-graph-beyond" x1={LEFT} y1={y(first.value)} x2={x(first.temperature)} y2={y(first.value)} />
        <line className="property-graph-beyond" x1={x(last.temperature)} y1={y(last.value)} x2={WIDTH - RIGHT} y2={y(last.value)} />
        <polyline className="property-graph-line" points={line} />
        {points.map((p) => (
          <g key={p.temperature} className="property-graph-point">
            <title>{`${tick(p.temperature)} ${temperatureUnit}: ${shown(p.value)}${valueUnit}`}</title>
            <circle className="property-graph-hit" cx={x(p.temperature)} cy={y(p.value)} r={8} />
            <circle className="property-graph-dot" cx={x(p.temperature)} cy={y(p.value)} r={4} />
          </g>
        ))}
      </svg>
      <figcaption className="field-hint">
        {label}
        {valueUnit === "" ? "" : `,${valueUnit}`}: straight between rows, and the first or last value beyond them (dashed), as the
        solver reads the table.
      </figcaption>
    </figure>
  );
}
