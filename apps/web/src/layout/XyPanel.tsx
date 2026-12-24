// SPDX-License-Identifier: AGPL-3.0-or-later
// The XY plot's panel over the result view (SPEC 11.3; M21.5, ADR-319): curves of a value at a
// probe, a statistic over a face or a support's reaction, against load case (a run's result sets)
// or mode number (a modal run's modes). A curve is added from what the run offers, at a probe or
// over a face of the quantity shown; the graph draws every curve on one value axis, each in a
// colour and marker of its own, with a legend, a table of the values (the plot's table view) and
// its CSV file. What each value is comes from viewer/xyPlot.ts.

import { FileSpreadsheet, Plus, Trash2, } from "lucide-react";
import { FloatingCard } from "../ui";
import { type PointerEvent as ReactPointerEvent, useState } from "react";
import { tick } from "../setup/PropertyGraph";
import { fromSi } from "../units/convert";
import {
  niceTicks,
  REACTION_PARTS,
  STATISTICS,
  type XyAxis,
  type XyReactionPart,
  type XySource,
  type XyStatistic,
} from "../viewer/xyPlot";
import { placeWithoutRoundOff, withoutRoundOff } from "../viewer/roundOff";

/**
 * A curve as the panel draws it: its key (which stays while other curves come and go), name, unit
 * and value at each point of the axis in that unit (null for none there, undefined while it is
 * read). The panel numbers the curves by their place on the plot, from 1.
 */
export type XyLine = {
  key: number;
  label: string;
  unit: string;
  /** As worked out, which the CSV holds; the panel draws and lists round-off as 0. */
  values: readonly (number | null | undefined)[];
  /** The size a value is round-off beside (curveScale). */
  scale: number;
};

/** A probe the run shows: its node on the surface and where it is, in metres. */
export type XyProbe = { vertex: number; position: readonly [number, number, number] };

/** What the panel says of the quantity shown, which a curve at a probe or over a face plots; `problem` when it cannot. */
export type XyQuantity = { label: string; unit: string; problem: string | null };

const WIDTH = 320;
const HEIGHT = 180;
const LEFT = 56;
const RIGHT = 12;
const TOP = 14;
const BOTTOM = 36;

const short = (value: number) => String(Number(value.toPrecision(4)));

/**
 * The marker of the curve in `slot`, centred on (x, y) with radius r: a circle, then polygons, so
 * that each curve is told by its shape as well as its colour.
 */
function Marker({ slot, x, y, r, className }: { slot: number; x: number; y: number; r: number; className?: string }) {
  const shapes: readonly [number, number][] = [
    [0, 0],
    [4, 45],
    [3, -90],
    [4, 0],
    [3, 90],
    [5, -90],
    [6, 0],
    [8, 22.5],
  ];
  const [sides = 0, turn = 0] = shapes[slot % shapes.length] ?? [0, 0];
  if (sides === 0) return <circle className={className} cx={x} cy={y} r={r} />;
  // Polygons are drawn a little larger than the circle, so their areas are alike.
  const size = r * (sides === 3 ? 1.45 : 1.2);
  const points = Array.from({ length: sides }, (_, k) => {
    const angle = ((turn + (360 * k) / sides) * Math.PI) / 180;
    return `${(x + size * Math.cos(angle)).toFixed(1)},${(y + size * Math.sin(angle)).toFixed(1)}`;
  }).join(" ");
  return <polygon className={className} points={points} />;
}

/** A curve's colour and marker, which the plot gives by its place among the curves, never by its values. */
const slotClass = (slot: number) => `xy-series xy-series-${(slot % 8) + 1}`;

/** The key of a curve: a short line through its marker, in its colour. */
function Swatch({ slot }: { slot: number }) {
  return (
    <svg className={`xy-swatch ${slotClass(slot)}`} viewBox="0 0 22 12" aria-hidden="true">
      <line x1={1} y1={6} x2={21} y2={6} />
      <Marker slot={slot} x={11} y={6} r={3.5} />
    </svg>
  );
}

function XyGraph({ axis, lines, valueUnit, frequencyUnit }: { axis: XyAxis; lines: readonly XyLine[]; valueUnit: string; frequencyUnit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const known = lines.flatMap((line) => line.values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)));
  if (known.length === 0) return null;
  const ticks = niceTicks(Math.min(...known), Math.max(...known));
  const v0 = ticks[0] ?? 0;
  const v1 = ticks.at(-1) ?? 1;
  const count = axis.points.length;
  const span = WIDTH - LEFT - RIGHT;
  const x = (k: number) => LEFT + ((k + 0.5) / count) * span;
  const y = (v: number) => TOP + (1 - (v - v0) / (v1 - v0)) * (HEIGHT - TOP - BOTTOM);
  const bottom = HEIGHT - BOTTOM;
  const pick = (event: ReactPointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const at = ((event.clientX - box.left) / box.width) * WIDTH;
    setHover(Math.min(Math.max(Math.floor(((at - LEFT) / span) * count), 0), count - 1));
  };
  const hovered = hover !== null && hover < count ? hover : null;
  const pointWords = (k: number) => {
    const point = axis.points[k];
    if (point === undefined) return "";
    if (axis.kind === "modes") return `Mode ${point.name}, ${short(fromSi(point.frequency ?? 0, frequencyUnit, "frequency"))} ${frequencyUnit}`;
    return `${point.key} ${point.name} (${point.kind === "combination" ? "combination" : "load case"})`;
  };
  const what = axis.kind === "modes" ? "mode number" : "result set";
  const readout = (v: number | null | undefined) => (typeof v === "number" ? `${short(v)}${valueUnit === "1" ? "" : ` ${valueUnit}`}` : v === null ? "no value" : "reading…");
  return (
    <figure className="xy-graph">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Graph of ${lines.length === 1 ? "one curve" : `${lines.length} curves`} against ${what}: ${count} points, values from ${tick(Math.min(...known))} to ${tick(Math.max(...known))}${valueUnit === "1" ? "" : ` ${valueUnit}`}.`}
      >
        <line className="path-graph-axis" x1={LEFT} y1={bottom} x2={WIDTH - RIGHT} y2={bottom} />
        <line className="path-graph-axis" x1={LEFT} y1={TOP} x2={LEFT} y2={bottom} />
        {ticks.map((value) => (
          <g key={value}>
            {value !== v0 && <line className={value === 0 ? "xy-graph-zero" : "xy-graph-grid"} x1={LEFT} y1={y(value)} x2={WIDTH - RIGHT} y2={y(value)} />}
            <text className="path-graph-tick" x={LEFT - 4} y={y(value) + 3} textAnchor="end">
              {tick(value)}
            </text>
          </g>
        ))}
        {valueUnit !== "1" && valueUnit !== "" && (
          <text className="path-graph-tick" x={4} y={TOP - 4}>
            {valueUnit}
          </text>
        )}
        {axis.points.map((point, k) => (
          <text key={point.key} className="path-graph-tick" x={x(k)} y={bottom + 13} textAnchor="middle">
            {axis.kind === "modes" ? point.name : String(point.key)}
          </text>
        ))}
        <text className="path-graph-tick" x={(LEFT + WIDTH - RIGHT) / 2} y={HEIGHT - 4} textAnchor="middle">
          {axis.kind === "modes" ? "Mode" : "Result set (the table names each)"}
        </text>
        {hovered !== null && <line className="xy-graph-cross" x1={x(hovered)} y1={TOP} x2={x(hovered)} y2={bottom} />}
        {lines.map((line, slot) => {
          // The curve, broken where a point has no value.
          const runs: string[][] = [[]];
          line.values.forEach((v, k) => {
            if (typeof v !== "number" || !Number.isFinite(v)) {
              if ((runs.at(-1) ?? []).length > 0) runs.push([]);
              return;
            }
            runs.at(-1)?.push(`${x(k).toFixed(1)},${y(v).toFixed(1)}`);
          });
          return (
            <g key={line.key} className={slotClass(slot)}>
              {runs
                .filter((run) => run.length > 1)
                .map((run) => (
                  <polyline key={run[0]} className="xy-graph-line" points={run.join(" ")} />
                ))}
              {line.values.map((v, k) =>
                typeof v === "number" && Number.isFinite(v) ? (
                  <Marker key={axis.points[k]?.key ?? k} slot={slot} x={x(k)} y={y(v)} r={hovered === k ? 5 : 4} className="xy-graph-marker" />
                ) : null,
              )}
            </g>
          );
        })}
        <rect
          className="path-graph-hit"
          x={LEFT}
          y={TOP}
          width={span}
          height={bottom - TOP}
          onPointerMove={pick}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      <figcaption className="viewer-hint" aria-live="polite">
        {hovered === null ? (
          "Point at the graph to read the values there."
        ) : (
          <>
            {pointWords(hovered)}:
            {lines.map((line, slot) => (
              <span key={line.key} className="xy-readout">
                <Swatch slot={slot} />
                {slot + 1}: {readout(line.values[hovered])}
              </span>
            ))}
          </>
        )}
      </figcaption>
    </figure>
  );
}

type Choice = { kind: "probe"; vertex: number } | { kind: "face"; face: number } | { kind: "support"; support: string } | null;

const choiceKey = (choice: Choice) =>
  choice === null ? "" : choice.kind === "probe" ? `probe:${choice.vertex}` : choice.kind === "face" ? `face:${choice.face}` : `support:${choice.support}`;

function choiceOf(key: string): Choice {
  const [kind, rest = ""] = key.split(/:(.*)/s);
  if (kind === "probe" || kind === "face") {
    const n = Number(rest);
    if (!Number.isInteger(n)) return null;
    return kind === "probe" ? { kind, vertex: n } : { kind, face: n };
  }
  return kind === "support" && rest !== "" ? { kind, support: rest } : null;
}

export function XyPanel({
  axis,
  lines: worked,
  valueUnit,
  frequencyUnit,
  lengthUnit,
  probes,
  faces,
  supports,
  quantity,
  problemOf,
  onAdd,
  onRemove,
  onClear,
  status,
  onSave,
  onClose,
}: {
  axis: XyAxis;
  /** The plot's curves, in the order they were added. */
  lines: readonly XyLine[];
  /** The unit every curve's values share; empty while the plot has none. */
  valueUnit: string;
  frequencyUnit: string;
  lengthUnit: string;
  probes: readonly XyProbe[];
  faces: readonly number[];
  /** The supports whose reactions the run has. */
  supports: readonly { id: string; name: string }[];
  quantity: XyQuantity;
  /** Why a curve of this source cannot join the plot, or null. */
  problemOf: (source: XySource) => string | null;
  onAdd: (source: XySource) => void;
  /** Removes the curve of this key. */
  onRemove: (key: number) => void;
  onClear: () => void;
  /** What is being read, or why a value is missing; empty when all is read. */
  status: string;
  onSave: () => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<Choice>(null);
  const [statistic, setStatistic] = useState<XyStatistic>("max");
  const [part, setPart] = useState<XyReactionPart>("fx");
  const lines = worked.map((line) => ({ ...line, values: line.values.map((v) => (typeof v === "number" ? withoutRoundOff(v, line.scale) : v)) }));
  const length = (c: number) => short(fromSi(c, lengthUnit, "length"));
  const probeText = (k: number, probe: XyProbe) =>
    `Probe ${k + 1} at (${placeWithoutRoundOff(probe.position, Math.max(...probe.position.map(Math.abs))).map(length).join(", ")}) ${lengthUnit}`;
  // What a curve is added from: the choice made while the run still offers it, else the first it offers.
  const offered = (choice: Choice) =>
    choice !== null &&
    (choice.kind === "probe"
      ? probes.some((p) => p.vertex === choice.vertex)
      : choice.kind === "face"
        ? faces.includes(choice.face)
        : supports.some((s) => s.id === choice.support));
  const first: Choice =
    probes[0] !== undefined
      ? { kind: "probe", vertex: probes[0].vertex }
      : supports[0] !== undefined
        ? { kind: "support", support: supports[0].id }
        : faces[0] !== undefined
          ? { kind: "face", face: faces[0] }
          : null;
  const choice = offered(chosen) ? chosen : first;
  const source: XySource | null =
    choice === null
      ? null
      : choice.kind === "probe"
        ? { kind: "probe", vertex: choice.vertex, position: probes.find((p) => p.vertex === choice.vertex)?.position ?? [0, 0, 0] }
        : choice.kind === "face"
          ? { kind: "face", face: choice.face, statistic }
          : { kind: "reaction", support: choice.support, part };
  const ofQuantity = source !== null && source.kind !== "reaction";
  const problem = source === null ? "Place a probe on the model, or choose a face, to add a curve." : ofQuantity && quantity.problem !== null ? quantity.problem : problemOf(source);
  const shownQuantity = quantity.unit === "1" || quantity.unit === "" ? quantity.label : `${quantity.label} (${quantity.unit})`;
  const what = axis.kind === "modes" ? `${axis.points.length} modes` : `${axis.points.length} result sets`;
  return (
    <FloatingCard title="XY plot" className="viewer-card viewer-xy" onClose={onClose} closeLabel="Close the XY plot">
      <div className="viewer-statistics-quantity">
        Against {axis.kind === "modes" ? "mode number" : "load case and combination"}: {what}
      </div>
      {status !== "" && (
        <div className="viewer-cut-status" role="status">
          {status}
        </div>
      )}
      {lines.length === 0 ? (
        <span className="viewer-hint">No curve yet. Add one below: each draws its value at every {axis.kind === "modes" ? "mode" : "result set"}.</span>
      ) : (
        <>
          <XyGraph axis={axis} lines={lines} valueUnit={valueUnit} frequencyUnit={frequencyUnit} />
          <ol className="xy-legend" aria-label="Curves">
            {lines.map((line, slot) => (
              <li key={line.key}>
                <Swatch slot={slot} />
                <span>
                  {slot + 1}. {line.label}
                  {line.unit === "1" || line.unit === "" ? "" : `, ${line.unit}`}
                </span>
                <button
                  type="button"
                  className="viewer-panel-close"
                  title={`Remove curve ${slot + 1}`}
                  aria-label={`Remove curve ${slot + 1}`}
                  onClick={() => onRemove(line.key)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
          <div className="xy-table-scroll">
            <table className="xy-table" aria-label="Values of the curves">
              <thead>
                <tr>
                  <th scope="col">{axis.kind === "modes" ? "Mode" : "Set"}</th>
                  <th scope="col">{axis.kind === "modes" ? `Frequency (${frequencyUnit})` : "Name"}</th>
                  {lines.map((line, slot) => (
                    <th key={line.key} scope="col" title={line.label}>
                      <Swatch slot={slot} />
                      {slot + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {axis.points.map((point, k) => (
                  <tr key={point.key}>
                    <th scope="row">{point.key}</th>
                    <td>{axis.kind === "modes" ? short(fromSi(point.frequency ?? 0, frequencyUnit, "frequency")) : point.name}</td>
                    {lines.map((line) => {
                      const v = line.values[k];
                      return <td key={line.key}>{typeof v === "number" ? short(v) : v === null ? "–" : "…"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="viewer-path-buttons">
            <button type="button" title="Save each point's values as a CSV file, in the units shown" onClick={onSave}>
              <FileSpreadsheet size={14} aria-hidden="true" />
              Save CSV
            </button>
            <button type="button" onClick={onClear}>
              Clear
            </button>
          </div>
        </>
      )}
      <fieldset className="xy-add">
        <legend>Add a curve</legend>
        <label className="viewer-field">
          Of
          <select aria-label="Curve of" value={choiceKey(choice)} onChange={(event) => setChosen(choiceOf(event.target.value))}>
            <optgroup label="Probes">
              {probes.length === 0 ? (
                <option value="" disabled>
                  Click the model to place a probe
                </option>
              ) : (
                probes.map((probe, k) => (
                  <option key={probe.vertex} value={`probe:${probe.vertex}`}>
                    {probeText(k, probe)}
                  </option>
                ))
              )}
            </optgroup>
            {supports.length > 0 && (
              <optgroup label="Reactions">
                {supports.map((support) => (
                  <option key={support.id} value={`support:${support.id}`}>
                    {support.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Faces">
              {faces.map((tag) => (
                <option key={tag} value={`face:${tag}`}>
                  Face {tag}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {choice?.kind === "face" && (
          <label className="viewer-field">
            Statistic
            <select aria-label="Statistic" value={statistic} onChange={(event) => setStatistic(event.target.value as XyStatistic)}>
              {(Object.keys(STATISTICS) as XyStatistic[]).map((s) => (
                <option key={s} value={s}>
                  {STATISTICS[s][0]?.toUpperCase()}
                  {STATISTICS[s].slice(1)}
                  {s === "mean" || s === "integral" ? " over the area" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {choice?.kind === "support" && (
          <label className="viewer-field">
            Part
            <select aria-label="Part of the reaction" value={part} onChange={(event) => setPart(event.target.value as XyReactionPart)}>
              {(Object.keys(REACTION_PARTS) as XyReactionPart[]).map((p) => (
                <option key={p} value={p}>
                  {REACTION_PARTS[p].replace("reaction ", "").replace(/^./, (c) => c.toUpperCase())}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="viewer-hint">
          {ofQuantity
            ? `Of the quantity shown: ${shownQuantity}. Show another in the ribbon to plot it.`
            : choice?.kind === "support"
              ? "The force along the global axes, the moment about the support's centre, as the Run panel lists them."
              : null}
        </span>
        <div className="viewer-path-buttons">
          <button type="button" disabled={problem !== null || source === null} title={problem ?? "Add this curve to the plot"} onClick={() => source !== null && onAdd(source)}>
            <Plus size={14} aria-hidden="true" />
            Add curve
          </button>
        </div>
        {problem !== null && source !== null && <span className="form-problem">{problem}</span>}
      </fieldset>
      <span className="viewer-hint">
        {axis.kind === "modes"
          ? "A mode shape is scaled to a largest displacement of 1, so its values are relative."
          : "Each value is the result set's own, as the result view, the Statistics panel and the Run panel show it for that set."}
      </span>
    </FloatingCard>
  );
}
