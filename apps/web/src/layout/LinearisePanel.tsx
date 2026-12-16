// SPDX-License-Identifier: AGPL-3.0-or-later
// The Linearize panel over the result view (SPEC 11.4; M21.1, ADR-286): the setup's
// classification lines, each with its two ends (typed in the length unit shown, picked on the
// model or the cut plane's section, or through the wall along the surface's normal), how many
// points it is sampled at, the method and the frame, the categories the user tags its stresses
// with and the strengths they enter; and for the line chosen, its frame, its table in the stress
// unit shown, the ratios against the limits entered (never a verdict), the warnings, the graph of
// total, membrane plus bending and membrane along it, and its CSV file. The reading of a line is
// viewer/classificationLines.ts, its arithmetic viewer/linearisation.ts.

import type { ClassificationLine } from "@clearfea/spec";
import { ArrowRightLeft, Crosshair, FileSpreadsheet, Plus, Trash2, X } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useState } from "react";
import { tick } from "../setup/PropertyGraph";
import { fromSi, toSi } from "../units/convert";
import { QuantityInput } from "../units/QuantityInput";
import type { LineOutcome } from "../viewer/classificationLines";
import {
  allowableSymbol,
  type BendingCategory,
  DEFAULT_LINE_SAMPLES,
  LINE_COLUMN_LABELS,
  LINE_COLUMNS,
  LINE_ROW_LABELS,
  LINE_ROWS,
  type LineColumn,
  type LinearisationMethod,
  lineCurves,
  MAX_LINE_SAMPLES,
  type MembraneCategory,
  METHOD_NAMES,
  MIN_LINE_SAMPLES,
  RATIO_FOOTNOTE,
  SAMPLING_NOTE,
  columnOf,
  equivalentOf,
  sampleCountProblem,
} from "../viewer/linearisation";

/** Which end of the chosen line a click on the model places, or null while none does. */
export type LineEnd = "start" | "end";

/** A new line: both ends to pick or type, 47 points, the ASME method, the automatic frame, nothing classified. */
export function newLine(id: string, name: string): ClassificationLine {
  const empty = { x: null, y: null, z: null };
  return {
    id,
    name,
    start: empty,
    end: empty,
    samples: DEFAULT_LINE_SAMPLES,
    method: "asme",
    coordinateSystem: null,
    membrane: null,
    bending: null,
    peak: null,
    allowable: null,
    yieldStrength: null,
  };
}

/** A point in metres written into a line's end, in the length unit shown. */
export function endAt(point: readonly [number, number, number], lengthUnit: string): ClassificationLine["start"] {
  const q = (c: number) => ({ value: Number(fromSi(c, lengthUnit, "length").toPrecision(7)), unit: lengthUnit });
  return { x: q(point[0]), y: q(point[1]), z: q(point[2]) };
}

/** A coordinate of a line's end in the length unit shown, or null while it is not entered. */
function shownCoordinate(q: ClassificationLine["start"]["x"], lengthUnit: string): number | null {
  return q === null ? null : fromSi(toSi(q.value, q.unit, "length"), lengthUnit, "length");
}

const short = (n: number) => String(Number(n.toPrecision(7)));

/** A number typed into a cell: its text is the panel's until it reads as a number, which is reported. */
function NumberCell({
  label,
  value,
  onValue,
  disabled,
}: {
  label: string;
  value: number | null;
  onValue: (next: number | null) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState(value === null ? "" : short(value));
  const [was, setWas] = useState(value);
  if (was !== value) {
    setWas(value);
    // An empty cell reads as no number, never as Number("") = 0, so a 0 from elsewhere shows.
    const typed = text.trim() === "" ? null : Number(text);
    if (typed !== value) setText(value === null ? "" : short(value));
  }
  const reads = text.trim() === "" || Number.isFinite(Number(text));
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={!reads}
      disabled={disabled}
      value={text}
      onChange={(event) => {
        const typed = event.target.value;
        setText(typed);
        if (typed.trim() === "") onValue(null);
        else if (Number.isFinite(Number(typed))) onValue(Number(typed));
      }}
    />
  );
}

const WIDTH = 320;
const HEIGHT = 160;
const LEFT = 52;
const RIGHT = 10;
const TOP = 12;
const BOTTOM = 34;

/** The graph of SPEC 11.4 for one column: total, membrane plus bending, and membrane along the line. */
function LineGraph({
  outcome,
  column,
  lengthUnit,
  stressUnit,
}: {
  outcome: LineOutcome;
  column: LineColumn;
  lengthUnit: string;
  stressUnit: string;
}) {
  const curves = lineCurves(outcome.linearisation, column);
  const [hover, setHover] = useState<number | null>(null);
  const along = (si: number) => fromSi(si, lengthUnit, "length");
  const inUnit = (si: number) => fromSi(si, stressUnit, "pressure");
  const all = [...curves.total, ...curves.membraneBending, ...curves.membrane].map(inUnit);
  let v0 = Math.min(...all, 0);
  let v1 = Math.max(...all, 0);
  if (v0 === v1) {
    v0 -= 1;
    v1 += 1;
  }
  const thickness = outcome.linearisation.thickness;
  const x = (si: number) => LEFT + (si / thickness) * (WIDTH - LEFT - RIGHT);
  const y = (si: number) => TOP + (1 - (inUnit(si) - v0) / (v1 - v0)) * (HEIGHT - TOP - BOTTOM);
  const points = (values: Float64Array) =>
    Array.from(values, (v, k) => `${x(curves.distance[k] ?? 0).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const bottom = HEIGHT - BOTTOM;
  const count = curves.distance.length;
  const pick = (event: ReactPointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const at = ((event.clientX - box.left) / box.width) * WIDTH;
    const share = Math.min(Math.max((at - LEFT) / (WIDTH - LEFT - RIGHT), 0), 1);
    setHover(Math.round(share * (count - 1)));
  };
  const name = LINE_COLUMN_LABELS[column];
  const zero = y(0);
  const value = (si: number) => `${tick(inUnit(si))} ${stressUnit}`;
  return (
    <figure className="path-graph">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Graph of ${name} along the line: total, membrane plus bending and membrane over ${tick(along(thickness))} ${lengthUnit}.`}
      >
        <line className="path-graph-axis" x1={LEFT} y1={bottom} x2={WIDTH - RIGHT} y2={bottom} />
        <line className="path-graph-axis" x1={LEFT} y1={TOP} x2={LEFT} y2={bottom} />
        {v0 < 0 && v1 > 0 && <line className="line-graph-zero" x1={LEFT} y1={zero} x2={WIDTH - RIGHT} y2={zero} />}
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
          {tick(along(thickness))}
        </text>
        <text className="path-graph-tick" x={(LEFT + WIDTH - RIGHT) / 2} y={HEIGHT - 4} textAnchor="middle">
          Distance through the wall, {lengthUnit}
        </text>
        <polyline className="line-graph-membrane" points={points(curves.membrane)} />
        <polyline className="line-graph-bending" points={points(curves.membraneBending)} />
        <polyline className="path-graph-line" points={points(curves.total)} />
        {hover !== null && hover < count && (
          <circle className="path-graph-dot" cx={x(curves.distance[hover] ?? 0)} cy={y(curves.total[hover] ?? 0)} r={3.5} />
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
        <span className="line-graph-key line-graph-key-total">Total</span>{" "}
        <span className="line-graph-key line-graph-key-bending">Membrane + bending</span>{" "}
        <span className="line-graph-key line-graph-key-membrane">Membrane</span>
        <br />
        {hover === null || hover >= count
          ? `${name} (${stressUnit}). Point at the graph to read a value.`
          : `${tick(along(curves.distance[hover] ?? 0))} ${lengthUnit} through: total ${value(curves.total[hover] ?? 0)}, membrane + bending ${value(curves.membraneBending[hover] ?? 0)}`}
      </figcaption>
    </figure>
  );
}

/** A frame axis as printed: its three components in global axes. */
const axisText = (a: readonly number[]) => `(${a.map((c) => String(Number(c.toFixed(4)) + 0)).join(", ")})`;

export function LinearisePanel({
  lines,
  chosen,
  onChoose,
  onAdd,
  onRemove,
  onChange,
  onStore,
  readOnly,
  systems,
  lengthUnit,
  stressUnit,
  picking,
  onPicking,
  onThroughWall,
  outcome,
  status,
  column,
  onColumn,
  onSave,
  onClose,
}: {
  lines: readonly ClassificationLine[];
  /** The line shown, or null while the setup has none. */
  chosen: ClassificationLine | null;
  onChoose: (id: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  /** A change to the chosen line, held as a draft of the setup until `onStore`. */
  onChange: (line: ClassificationLine) => void;
  onStore: () => void;
  /** An example's or a visitor's setup: the lines are read, never changed. */
  readOnly: boolean;
  /** The setup's coordinate systems, for the frame. */
  systems: readonly { id: string; name: string }[];
  lengthUnit: string;
  stressUnit: string;
  picking: LineEnd | null;
  onPicking: (next: LineEnd | null) => void;
  /** Moves the end to where the surface's normal from the start meets the surface again. */
  onThroughWall: () => void;
  /** The chosen line read on the run, or null while it cannot be; `status` says why. */
  outcome: LineOutcome | null;
  status: string;
  column: LineColumn;
  onColumn: (next: LineColumn) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const [samplesText, setSamplesText] = useState(String(chosen?.samples ?? DEFAULT_LINE_SAMPLES));
  const [samplesOf, setSamplesOf] = useState(chosen === null ? null : `${chosen.id}:${chosen.samples}`);
  if (chosen !== null && samplesOf !== `${chosen.id}:${chosen.samples}`) {
    setSamplesOf(`${chosen.id}:${chosen.samples}`);
    if (Number(samplesText) !== chosen.samples) setSamplesText(String(chosen.samples));
  }
  const typedSamples = samplesText.trim() === "" || !Number.isInteger(Number(samplesText)) ? null : Number(samplesText);
  const samplesProblem =
    typedSamples === null ? `Enter a whole odd number from ${MIN_LINE_SAMPLES} to ${MAX_LINE_SAMPLES}.` : sampleCountProblem(typedSamples);
  const stress = (si: number) => String(Number(fromSi(si, stressUnit, "pressure").toPrecision(4)) + 0);
  const lin = outcome?.linearisation ?? null;
  const symbol = allowableSymbol(chosen?.method ?? "asme");
  const change = (next: Partial<ClassificationLine>) => {
    if (chosen === null) return;
    onChange({ ...chosen, ...next });
  };
  const changeAndStore = (next: Partial<ClassificationLine>) => {
    change(next);
    onStore();
  };
  const ends: { key: LineEnd; label: string }[] = [
    { key: "start", label: "Start (inside)" },
    { key: "end", label: "End (outside)" },
  ];
  return (
    <section className="viewer-panel viewer-linearise" aria-label="Linearize">
      <div className="viewer-panel-title">
        Linearize
        <button type="button" className="viewer-panel-close" title="Close" aria-label="Close Linearize" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="viewer-path-buttons">
        <label className="viewer-path-samples">
          Line
          <select
            aria-label="Classification line"
            value={chosen?.id ?? ""}
            disabled={lines.length === 0}
            onChange={(event) => onChoose(event.target.value)}
          >
            {lines.length === 0 && <option value="">No lines yet</option>}
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {!readOnly && (
          <>
            <button type="button" title="Add a classification line and pick its start on the model" onClick={onAdd}>
              <Plus size={14} aria-hidden="true" />
              New line
            </button>
            {chosen !== null && (
              <button type="button" title={`Remove ${chosen.name}`} aria-label={`Remove ${chosen.name}`} onClick={() => onRemove(chosen.id)}>
                <Trash2 size={13} aria-hidden="true" />
                Remove
              </button>
            )}
          </>
        )}
      </div>
      {chosen === null ? (
        <span className="viewer-hint">
          {readOnly
            ? "This setup has no classification lines."
            : "A classification line runs straight through a wall, from its inner surface to its outer, normal to its mid-surface and away from sharp corners. Press New line, then click the inner surface and the outer one, or use Through the wall."}
        </span>
      ) : (
        <>
          <fieldset className="viewer-linearise-setup" disabled={readOnly} onBlur={onStore}>
            <label className="viewer-path-samples">
              Name
              <input
                type="text"
                aria-label="Line name"
                value={chosen.name}
                onChange={(event) => change({ name: event.target.value })}
              />
            </label>
            {chosen.name.trim() === "" && <span className="form-problem">Give the line a name.</span>}
            <table className="viewer-path-points viewer-linearise-ends" aria-label="Ends of the line">
              <thead>
                <tr>
                  <th scope="col">End</th>
                  <th scope="col">x ({lengthUnit})</th>
                  <th scope="col">y ({lengthUnit})</th>
                  <th scope="col">z ({lengthUnit})</th>
                  <th scope="col">
                    <span className="visually-hidden">Pick</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ends.map(({ key, label }) => (
                  <tr key={key}>
                    <th scope="row">{label}</th>
                    {(["x", "y", "z"] as const).map((axis) => (
                      <td key={axis}>
                        <NumberCell
                          key={chosen.id}
                          label={`${axis} of the ${key}`}
                          value={shownCoordinate(chosen[key][axis], lengthUnit)}
                          disabled={readOnly}
                          onValue={(n) => change({ [key]: { ...chosen[key], [axis]: n === null ? null : { value: n, unit: lengthUnit } } })}
                        />
                      </td>
                    ))}
                    <td>
                      {!readOnly && (
                        <button
                          type="button"
                          className="viewer-panel-close"
                          aria-pressed={picking === key}
                          title={`Click the model, or the cut plane's section, to place the ${key}`}
                          aria-label={`Pick the ${key}`}
                          onClick={() => onPicking(picking === key ? null : key)}
                        >
                          <Crosshair size={13} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {picking !== null && (
              <span className="viewer-hint viewer-hint-box">
                Click the model or the cut plane's section to place the line's {picking}. Press its pick button again to stop.
              </span>
            )}
            {!readOnly && (
              <div className="viewer-path-buttons">
                <button
                  type="button"
                  title="Run the line from its start along the surface's normal there, through the wall to the surface beyond"
                  disabled={chosen.start.x === null || chosen.start.y === null || chosen.start.z === null}
                  onClick={onThroughWall}
                >
                  <ArrowRightLeft size={14} aria-hidden="true" />
                  Through the wall
                </button>
              </div>
            )}
            <label className="viewer-path-samples">
              Points along the line
              <input
                type="text"
                inputMode="numeric"
                aria-label="Points along the line"
                aria-invalid={samplesProblem !== null}
                value={samplesText}
                onChange={(event) => {
                  setSamplesText(event.target.value);
                  const n = Number(event.target.value);
                  if (event.target.value.trim() !== "" && Number.isInteger(n) && sampleCountProblem(n) === null) change({ samples: n });
                }}
              />
            </label>
            {samplesProblem !== null && <span className="form-problem">{samplesProblem}</span>}
            <label className="viewer-path-samples">
              Method
              <select
                aria-label="Linearisation method"
                value={chosen.method}
                onChange={(event) => changeAndStore({ method: event.target.value as LinearisationMethod })}
              >
                <option value="asme">{METHOD_NAMES.asme}</option>
                <option value="en">{METHOD_NAMES.en}</option>
              </select>
            </label>
            <span className="viewer-hint">
              {chosen.method === "asme"
                ? "Bending of the hoop and meridional normal stresses only; through-thickness and shear bending set to zero. Ratios read von Mises."
                : "Bending of every component. Ratios read Tresca."}
            </span>
            <label className="viewer-path-samples">
              Frame
              <select
                aria-label="Frame of the line"
                value={chosen.coordinateSystem ?? ""}
                onChange={(event) => changeAndStore({ coordinateSystem: event.target.value === "" ? null : event.target.value })}
              >
                <option value="">Automatic</option>
                {systems.map((s) => (
                  <option key={s.id} value={s.id}>
                    Hoop round {s.name}
                  </option>
                ))}
              </select>
            </label>
            <details className="viewer-linearise-help">
              <summary>What the categories and limits mean</summary>
              <p>
                Tag each part of the line's stress. Pm: general primary membrane, away from discontinuities. PL: local primary
                membrane, at a discontinuity. Pb: primary bending, needed for equilibrium. Q: secondary, self-limiting stress at a
                gross structural discontinuity or from temperature; membrane plus bending is then read as PL + Pb + Q. F: peak,
                for fatigue only, with no limit here.
              </p>
              <p>
                {chosen.method === "asme"
                  ? "Enter S and Sy. The ratios read Pm ≤ S, PL ≤ 1.5S, PL + Pb ≤ 1.5S and PL + Pb + Q ≤ SPS = max(3S, 2Sy); leave Sy empty where 3S applies."
                  : "Enter f. The ratios read Pm ≤ f, PL ≤ 1.5f, PL + Pb ≤ 1.5f and PL + Pb + Q ≤ 3f."}{" "}
                {RATIO_FOOTNOTE}
              </p>
            </details>
            <div className="viewer-linearise-categories">
              <label>
                Membrane
                <select
                  aria-label="Category of the membrane stress"
                  value={chosen.membrane ?? ""}
                  onChange={(event) => changeAndStore({ membrane: event.target.value === "" ? null : (event.target.value as MembraneCategory) })}
                >
                  <option value="">Not tagged</option>
                  <option value="Pm">Pm</option>
                  <option value="PL">PL</option>
                </select>
              </label>
              <label>
                Bending
                <select
                  aria-label="Category of the bending stress"
                  value={chosen.bending ?? ""}
                  onChange={(event) => changeAndStore({ bending: event.target.value === "" ? null : (event.target.value as BendingCategory) })}
                >
                  <option value="">Not tagged</option>
                  <option value="Pb">Pb</option>
                  <option value="Q">Q</option>
                </select>
              </label>
              <label>
                Peak
                <select
                  aria-label="Category of the peak stress"
                  value={chosen.peak ?? ""}
                  onChange={(event) => changeAndStore({ peak: event.target.value === "F" ? "F" : null })}
                >
                  <option value="">Not tagged</option>
                  <option value="F">F</option>
                </select>
              </label>
            </div>
            <QuantityInput
              key={`${chosen.id}:allowable:${chosen.method}`}
              label={`Allowable stress ${symbol}`}
              kind="pressure"
              positive
              value={chosen.allowable}
              onChange={(allowable) => change({ allowable })}
            />
            {chosen.method === "asme" && (
              <QuantityInput
                key={`${chosen.id}:yield`}
                label="Yield strength Sy"
                kind="pressure"
                positive
                value={chosen.yieldStrength}
                onChange={(yieldStrength) => change({ yieldStrength })}
              />
            )}
          </fieldset>
          <div className="viewer-cut-status" role="status">
            {status}
          </div>
          {lin !== null && outcome !== null && (
            <>
              <dl className="viewer-path-values" aria-label="The line's frame">
                <div>
                  <dt>Frame</dt>
                  <dd>{lin.frame.kind === "system" ? `Hoop round ${lin.frame.system}` : "Automatic"}</dd>
                </div>
                <div>
                  <dt>x, through</dt>
                  <dd>{axisText(lin.frame.axes[0])}</dd>
                </div>
                <div>
                  <dt>y, hoop</dt>
                  <dd>{axisText(lin.frame.axes[1])}</dd>
                </div>
                <div>
                  <dt>z, meridional</dt>
                  <dd>{axisText(lin.frame.axes[2])}</dd>
                </div>
                <div>
                  <dt>Thickness</dt>
                  <dd>
                    {tick(fromSi(lin.thickness, lengthUnit, "length"))} {lengthUnit}
                  </dd>
                </div>
              </dl>
              <div className="viewer-linearise-table">
                <table aria-label={`Linearised stress of ${chosen.name}, ${stressUnit}`}>
                  <thead>
                    <tr>
                      <th scope="col">{stressUnit}</th>
                      {LINE_COLUMNS.map((c) => (
                        <th key={c} scope="col" className={c === equivalentOf(lin.method) ? "viewer-linearise-equivalent" : undefined}>
                          {LINE_COLUMN_LABELS[c]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {LINE_ROWS.map((row) => (
                      <tr key={row}>
                        <th scope="row">{LINE_ROW_LABELS[row]}</th>
                        {LINE_COLUMNS.map((c) => (
                          <td key={c}>{stress(columnOf(lin.rows[row].tensor, c))}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <span className="viewer-hint">
                {lin.distance.length} points, {METHOD_NAMES[lin.method]}. {SAMPLING_NOTE}
              </span>
              {outcome.ratios.length > 0 && (
                <div className="viewer-linearise-ratios">
                  <table aria-label="Ratios to the reference limits entered">
                    <thead>
                      <tr>
                        <th scope="col">Category</th>
                        <th scope="col">Stress ({stressUnit})</th>
                        <th scope="col">Limit ({stressUnit})</th>
                        <th scope="col">Ratio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outcome.ratios.map((r) => (
                        <tr key={r.category}>
                          <th scope="row">{r.category}</th>
                          <td>{stress(r.value)}</td>
                          <td>
                            {r.limit} = {stress(r.limitValue)}
                          </td>
                          <td>{r.ratio.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <span className="viewer-hint">{RATIO_FOOTNOTE}</span>
                </div>
              )}
              {outcome.warnings.length > 0 && (
                <ul className="viewer-linearise-warnings" aria-label="Warnings about the line">
                  {outcome.warnings.map((w) => (
                    <li key={`${w.code}:${w.text}`}>{w.text}</li>
                  ))}
                </ul>
              )}
              <label className="viewer-path-samples">
                Graph of
                <select aria-label="Column the graph shows" value={column} onChange={(event) => onColumn(event.target.value as LineColumn)}>
                  {LINE_COLUMNS.map((c) => (
                    <option key={c} value={c}>
                      {LINE_COLUMN_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>
              <LineGraph outcome={outcome} column={column} lengthUnit={lengthUnit} stressUnit={stressUnit} />
              <div className="viewer-path-buttons">
                <button type="button" title="Save the line's table and the stress at each of its points as a CSV file, in the units shown" onClick={onSave}>
                  <FileSpreadsheet size={14} aria-hidden="true" />
                  Save CSV
                </button>
              </div>
            </>
          )}
        </>
      )}
      <span className="viewer-hint">On the undeformed model. Classification is the engineer's responsibility.</span>
    </section>
  );
}
