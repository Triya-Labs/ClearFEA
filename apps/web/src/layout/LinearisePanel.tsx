// SPDX-License-Identifier: AGPL-3.0-or-later
// The Linearize card over the result view (SPEC 11.4; M21.1, ADR-286; drawn again in M22.19,
// ADR-399): the setup's classification lines and, for the one chosen, first what it reads on the
// run shown (the warnings, the ratios against the limits entered, never a verdict, the linearised
// stresses and the graph of total, membrane plus bending and membrane through the wall), then the
// categories the user tags its stresses with and the strengths they enter, then the line itself
// (its two ends, picked on the model, typed in the length unit shown or taken through the wall,
// how many points it is sampled at, the method and the frame). While an end is being picked the
// card is only the words of what to click, so that the wall is in view. The reading of a line is
// viewer/classificationLines.ts, its arithmetic viewer/linearisation.ts.

import type { ClassificationLine, Quantity } from "@clearfea/spec";
import { ArrowLeftRight, ArrowRightToLine, Crosshair, FileSpreadsheet, Plus, Trash2 } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useId, useState } from "react";
import { tick } from "../setup/PropertyGraph";
import { Button, FloatingCard, Group, Notice, PropertyRow, QuantityField, SelectField, TextField, ValueTable } from "../ui";
import { fromSi, toSi } from "../units/convert";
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
  type LineRowKey,
  type LineWarning,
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

/** What a classification line is and where it belongs (SPEC 11.4), behind the card's ? mark. */
const GUIDANCE =
  "A classification line runs straight through a wall, from its inner surface to its outer, normal to its mid-surface and away from sharp corners. The stress is read on the undeformed model and split into membrane, bending and peak. Classification is the engineer's responsibility.";

const CATEGORIES =
  "Tag each part of the line's stress. Pm: general primary membrane, away from discontinuities. PL: local primary membrane, at a discontinuity. Pb: primary bending, needed for equilibrium. Q: secondary, self-limiting stress at a gross structural discontinuity or from temperature; membrane plus bending is then read as PL + Pb + Q. F: peak, for fatigue only, with no limit here.";

const LIMITS = {
  asme: "Enter S and Sy. The ratios read Pm ≤ S, PL ≤ 1.5S, PL + Pb ≤ 1.5S and PL + Pb + Q ≤ SPS = max(3S, 2Sy); leave Sy empty where 3S applies.",
  en: "Enter f. The ratios read Pm ≤ f, PL ≤ 1.5f, PL + Pb ≤ 1.5f and PL + Pb + Q ≤ 3f.",
} as const;

const METHODS = {
  asme: "Bending of the hoop and meridional normal stresses only; through-thickness and shear bending set to zero. Ratios read von Mises.",
  en: "Bending of every component. Ratios read Tresca.",
} as const;

/** The table of one column (M22.19): the line's rows by where they are read. */
const BY_PLACE: readonly { name: string; start: LineRowKey | null; middle: LineRowKey | null; end: LineRowKey | null }[] = [
  { name: "Membrane", start: null, middle: "membrane", end: null },
  { name: "Bending", start: "bendingStart", middle: null, end: "bendingEnd" },
  { name: "Membrane + bending", start: "membraneBendingStart", middle: null, end: "membraneBendingEnd" },
  { name: "Peak", start: "peakStart", middle: null, end: "peakEnd" },
  { name: "Total", start: "totalStart", middle: "totalMiddle", end: "totalEnd" },
];

/** Each warning in a few words; its full text opens under them, so that the result stays in view. */
const WARNING_TITLES: Readonly<Record<LineWarning["code"], string>> = {
  notNormal: "The line is not square to the surface",
  notOnSurface: "An end is off the surface",
  bodies: "The line crosses from one body to another",
  throughThickness: "σx turns back inside the wall",
  shear: "Large shear stress along the line",
  fewPoints: "Few points along the line",
};

/** The number of points the line is read at: a whole odd number, reported only when it can be one. */
function PointsField({ samples, onChange }: { samples: number; onChange: (samples: number) => void }) {
  const [text, setText] = useState(String(samples));
  const [was, setWas] = useState(samples);
  if (was !== samples) {
    setWas(samples);
    if (Number(text) !== samples) setText(String(samples));
  }
  const id = useId();
  const typed = text.trim() === "" || !Number.isInteger(Number(text)) ? null : Number(text);
  const problem =
    typed === null ? `Enter a whole odd number from ${MIN_LINE_SAMPLES} to ${MAX_LINE_SAMPLES}.` : sampleCountProblem(typed);
  return (
    <PropertyRow
      name="Points along the line"
      htmlFor={id}
      help="linearisation"
      hint={SAMPLING_NOTE}
      hintId={`${id}-hint`}
      state={problem === null ? undefined : "error"}
      reason={problem ?? undefined}
      reasonId={`${id}-reason`}
    >
      <input
        id={id}
        type="text"
        className="ui-input ui-figures"
        inputMode="numeric"
        value={text}
        aria-invalid={problem !== null}
        aria-describedby={problem === null ? `${id}-hint` : `${id}-reason ${id}-hint`}
        onChange={(event) => {
          setText(event.target.value);
          const n = Number(event.target.value);
          if (event.target.value.trim() !== "" && Number.isInteger(n) && sampleCountProblem(n) === null) onChange(n);
        }}
      />
    </PropertyRow>
  );
}

/** A material of the wall the line runs through and its yield strength, as the run was solved. */
export type WallMaterial = { name: string; yieldStrength: Quantity };

/** What the line reads on the run shown: its warnings, ratios, table and graph. */
function LineResult({
  line,
  outcome,
  status,
  resultSet,
  components,
  onComponents,
  column,
  onColumn,
  lengthUnit,
  stressUnit,
  onSave,
}: {
  line: ClassificationLine;
  outcome: LineOutcome | null;
  status: string;
  resultSet: string | null;
  components: boolean;
  onComponents: (next: boolean) => void;
  column: LineColumn;
  onColumn: (next: LineColumn) => void;
  lengthUnit: string;
  stressUnit: string;
  onSave: () => void;
}) {
  const stress = (si: number) => String(Number(fromSi(si, stressUnit, "pressure").toPrecision(4)) + 0);
  const lin = outcome?.linearisation ?? null;
  const at = (row: LineRowKey | null) => (row === null || lin === null ? "" : stress(columnOf(lin.rows[row].tensor, column)));
  return (
    <Group
      title="Result"
      action={
        <Button
          kind="quiet"
          icon={<FileSpreadsheet size={13} aria-hidden="true" />}
          title="Save the line's table and the stress at each of its points as a CSV file, in the units shown"
          disabled={lin === null}
          onClick={onSave}
        >
          Save CSV
        </Button>
      }
    >
      <p className="viewer-linearise-status">
        <span role="status">{status}</span>
        {resultSet !== null && lin !== null && <span> Read on {resultSet}.</span>}
      </p>
      {lin !== null && outcome !== null && (
        <>
          {outcome.warnings.length > 0 && (
            <ul className="viewer-linearise-warnings" aria-label="Warnings about the line">
              {outcome.warnings.map((w) => (
                <li key={`${w.code}:${w.text}`}>
                  <Notice kind="warn" role="note">
                    <details>
                      <summary>{WARNING_TITLES[w.code]}</summary>
                      {w.text}
                    </details>
                  </Notice>
                </li>
              ))}
            </ul>
          )}
          {outcome.ratios.length > 0 && (
            <div className="viewer-linearise-ratios">
              <ValueTable
                caption="Ratios to the reference limits entered"
                captionHidden
                corner="Category"
                columns={[{ name: "Stress", unit: stressUnit }, { name: "Limit", unit: stressUnit }, { name: "Ratio" }]}
                rows={outcome.ratios.map((r) => ({
                  name: r.category,
                  values: [stress(r.value), `${r.limit} = ${stress(r.limitValue)}`, r.ratio.toFixed(2)],
                }))}
              />
              <p className="viewer-hint">{RATIO_FOOTNOTE}</p>
            </div>
          )}
          <SelectField
            label="Stress shown"
            value={column}
            onChange={(next) => onColumn(next as LineColumn)}
            options={LINE_COLUMNS.map((c) => ({ value: c, label: LINE_COLUMN_LABELS[c] }))}
          />
          {components ? (
            <div className="viewer-linearise-table">
              <ValueTable
                caption={`Linearised stress of ${line.name}, ${stressUnit}`}
                captionHidden
                corner={stressUnit}
                columns={LINE_COLUMNS.map((c) => ({ name: LINE_COLUMN_LABELS[c] }))}
                rows={LINE_ROWS.map((row) => ({
                  name: LINE_ROW_LABELS[row],
                  values: LINE_COLUMNS.map((c) => stress(columnOf(lin.rows[row].tensor, c))),
                }))}
              />
              <p className="viewer-hint">x through the wall, y hoop, z meridional: the line's frame, under Line.</p>
            </div>
          ) : (
            <ValueTable
              caption={`Linearised stress of ${line.name}: ${LINE_COLUMN_LABELS[column]}, ${stressUnit}`}
              captionHidden
              corner={stressUnit}
              columns={[{ name: "Start" }, { name: "Middle" }, { name: "End" }]}
              rows={BY_PLACE.map((r) => ({ name: r.name, values: [at(r.start), at(r.middle), at(r.end)] }))}
            />
          )}
          <div className="viewer-path-buttons">
            <Button aria-pressed={components} title="Every row of the table with its six components, von Mises and Tresca" onClick={() => onComponents(!components)}>
              {components ? "Hide components" : "Show components"}
            </Button>
          </div>
          <LineGraph outcome={outcome} column={column} lengthUnit={lengthUnit} stressUnit={stressUnit} />
        </>
      )}
    </Group>
  );
}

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
  materials,
  lengthUnit,
  stressUnit,
  picking,
  onPicking,
  onThroughWall,
  outcome,
  status,
  resultSet,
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
  /** The materials of the bodies the chosen line runs through that have a yield strength (SPEC 6.2),
   * offered for Sy; never entered by themselves, since Sy stays empty where 3S applies. */
  materials: readonly WallMaterial[];
  lengthUnit: string;
  stressUnit: string;
  picking: LineEnd | null;
  onPicking: (next: LineEnd | null) => void;
  /** Moves the end to where the surface's normal from the start meets the surface again. */
  onThroughWall: () => void;
  /** The chosen line read on the run, or null while it cannot be; `status` says why. */
  outcome: LineOutcome | null;
  status: string;
  /** The load case or combination the run shows, or null for a run of one result. */
  resultSet: string | null;
  column: LineColumn;
  onColumn: (next: LineColumn) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const [components, setComponents] = useState(false);
  // The line's own fields start open while an end is missing, and as the user leaves them after.
  const [lineShown, setLineShown] = useState<boolean | null>(null);
  // Counts the yield strengths taken from a material, so that Sy's field is drawn with each.
  const [taken, setTaken] = useState(0);
  const lin = outcome?.linearisation ?? null;
  const change = (next: Partial<ClassificationLine>) => {
    if (chosen === null) return;
    onChange({ ...chosen, ...next });
  };
  const changeAndStore = (next: Partial<ClassificationLine>) => {
    change(next);
    onStore();
  };
  const placed = (end: LineEnd) => chosen !== null && [chosen[end].x, chosen[end].y, chosen[end].z].every((c) => c !== null);
  const ends: { key: LineEnd; label: string }[] = [
    { key: "start", label: "Start (inside)" },
    { key: "end", label: "End (outside)" },
  ];
  if (chosen !== null && picking !== null && !readOnly) {
    return (
      <FloatingCard title="Linearize" className="viewer-card viewer-linearise viewer-linearise-picking" onClose={onClose} closeLabel="Close Linearize">
        <p className="viewer-linearise-status" role="status">
          {picking === "start"
            ? placed("end")
              ? `Click the wall's surface where ${chosen.name} starts, or the section of a cut plane.`
              : `Click the wall where ${chosen.name} is to be: the line runs straight through it from there. On a cut plane's section, click its start and then its end.`
            : `Click the surface, or the section of a cut plane, where ${chosen.name} ends.`}
        </p>
        <div className="viewer-path-buttons">
          {ends.map(({ key }) => (
            <Button
              key={key}
              icon={<Crosshair size={13} aria-hidden="true" />}
              aria-label={`Pick the ${key}`}
              aria-pressed={picking === key}
              onClick={() => onPicking(key)}
            >
              {key === "start" ? "Start" : "End"}
            </Button>
          ))}
          {picking === "end" && placed("start") && (
            <Button icon={<ArrowRightToLine size={13} aria-hidden="true" />} onClick={onThroughWall}>
              Through the wall
            </Button>
          )}
          <Button title="Stop picking (Escape)" onClick={() => onPicking(null)}>
            Stop
          </Button>
        </div>
      </FloatingCard>
    );
  }
  return (
    <FloatingCard
      title="Linearize"
      className={components && lin !== null ? "viewer-card viewer-linearise viewer-linearise-wide" : "viewer-card viewer-linearise"}
      names="wrap"
      hint={GUIDANCE}
      help="linearisation"
      onClose={onClose}
      closeLabel="Close Linearize"
    >
      {lines.length > 0 && (
        <div className="viewer-linearise-lines">
          <select className="ui-select" aria-label="Classification line" value={chosen?.id ?? ""} onChange={(event) => onChoose(event.target.value)}>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          {!readOnly && (
            <>
              <Button icon={<Plus size={14} aria-hidden="true" />} title="Add a classification line and pick it on the model" onClick={onAdd}>
                New line
              </Button>
              {chosen !== null && (
                <Button danger kind="quiet" title={`Remove ${chosen.name}`} aria-label={`Remove ${chosen.name}`} onClick={() => onRemove(chosen.id)}>
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {chosen === null ? (
        readOnly ? (
          <p className="viewer-hint">This setup has no classification lines.</p>
        ) : (
          <>
            <p className="viewer-hint">
              A classification line runs straight through a wall, away from sharp corners. Press New line, then click the wall: the line
              runs from there through to the surface beyond, and its membrane, bending and peak stresses are shown here.
            </p>
            <div className="viewer-path-buttons">
              <Button kind="main" icon={<Plus size={14} aria-hidden="true" />} title="Add a classification line and pick it on the model" onClick={onAdd}>
                New line
              </Button>
            </div>
          </>
        )
      ) : (
        <>
          <LineResult
            line={chosen}
            outcome={outcome}
            status={status}
            resultSet={resultSet}
            components={components}
            onComponents={setComponents}
            column={column}
            onColumn={onColumn}
            lengthUnit={lengthUnit}
            stressUnit={stressUnit}
            onSave={onSave}
          />
          <Group title="Categories and limits" hint={`${CATEGORIES} ${LIMITS[chosen.method]} ${RATIO_FOOTNOTE}`} help="linearisation">
            <fieldset className="viewer-linearise-setup" disabled={readOnly} onBlur={onStore}>
              <SelectField
                label="Membrane"
                value={chosen.membrane ?? ""}
                onChange={(next) => changeAndStore({ membrane: next === "" ? null : (next as MembraneCategory) })}
                options={[
                  { value: "", label: "Not tagged" },
                  { value: "Pm", label: "Pm, general primary" },
                  { value: "PL", label: "PL, local primary" },
                ]}
              />
              <SelectField
                label="Bending"
                value={chosen.bending ?? ""}
                onChange={(next) => changeAndStore({ bending: next === "" ? null : (next as BendingCategory) })}
                options={[
                  { value: "", label: "Not tagged" },
                  { value: "Pb", label: "Pb, primary" },
                  { value: "Q", label: "Q, secondary" },
                ]}
              />
              <SelectField
                label="Peak"
                value={chosen.peak ?? ""}
                onChange={(next) => changeAndStore({ peak: next === "F" ? "F" : null })}
                options={[
                  { value: "", label: "Not tagged" },
                  { value: "F", label: "F, peak" },
                ]}
              />
              <QuantityField
                key={`${chosen.id}:allowable:${chosen.method}`}
                label={`Allowable stress ${allowableSymbol(chosen.method)}`}
                kind="pressure"
                positive
                value={chosen.allowable}
                onChange={(allowable) => change({ allowable })}
              />
              {chosen.method === "asme" && (
                <>
                  <QuantityField
                    key={`${chosen.id}:yield:${taken}`}
                    label="Yield strength Sy"
                    kind="pressure"
                    positive
                    value={chosen.yieldStrength}
                    onChange={(yieldStrength) => change({ yieldStrength })}
                  />
                  {!readOnly &&
                    materials
                      .filter((m) => !sameStress(m.yieldStrength, chosen.yieldStrength))
                      .map((m) => (
                        <Button
                          key={m.name}
                          kind="quiet"
                          className="viewer-linearise-yield"
                          title={`Enter the yield strength of ${m.name}, the material of the wall, as Sy`}
                          onClick={() => {
                            changeAndStore({ yieldStrength: m.yieldStrength });
                            setTaken(taken + 1);
                          }}
                        >
                          Use {m.yieldStrength.value} {m.yieldStrength.unit} of {m.name}
                        </Button>
                      ))}
                </>
              )}
            </fieldset>
          </Group>
          <Group title="Line" open={lineShown ?? !(placed("start") && placed("end"))} onOpenChange={setLineShown}>
            <fieldset className="viewer-linearise-setup" disabled={readOnly} onBlur={onStore}>
              <TextField key={`${chosen.id}:name`} label="Name" value={chosen.name} onChange={(name) => change({ name })} />
              <table className="viewer-path-points viewer-linearise-ends" aria-label="Ends of the line">
                <thead>
                  <tr>
                    <th scope="col">{lengthUnit}</th>
                    <th scope="col">x</th>
                    <th scope="col">y</th>
                    <th scope="col">z</th>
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
                            title={`Click the model, or the cut plane's section, to place the ${key}`}
                            aria-label={`Pick the ${key}`}
                            onClick={() => onPicking(key)}
                          >
                            <Crosshair size={13} aria-hidden="true" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!readOnly && (
                <div className="viewer-path-buttons">
                  <Button
                    icon={<ArrowRightToLine size={13} aria-hidden="true" />}
                    title="Run the line from its start along the surface's normal there, through the wall to the surface beyond"
                    disabled={!placed("start")}
                    onClick={onThroughWall}
                  >
                    Through the wall
                  </Button>
                  <Button
                    icon={<ArrowLeftRight size={13} aria-hidden="true" />}
                    title="Start the line where it ends: for a line whose start was clicked on the outer surface"
                    disabled={!placed("start") || !placed("end")}
                    onClick={() => changeAndStore({ start: chosen.end, end: chosen.start })}
                  >
                    Swap ends
                  </Button>
                </div>
              )}
              <PointsField key={`${chosen.id}:samples`} samples={chosen.samples} onChange={(samples) => change({ samples })} />
              <SelectField
                label="Method"
                help="linearisation"
                hint={METHODS[chosen.method]}
                value={chosen.method}
                onChange={(next) => changeAndStore({ method: next as LinearisationMethod })}
                options={[
                  { value: "asme", label: METHOD_NAMES.asme },
                  { value: "en", label: METHOD_NAMES.en },
                ]}
              />
              <SelectField
                label="Frame"
                help="linearisation"
                hint="Automatic takes the meridional axis from the global axis most nearly square to the line. For a curved wall choose a coordinate system whose z axis is the wall's own axis: the hoop direction then goes round it."
                value={chosen.coordinateSystem ?? ""}
                onChange={(next) => changeAndStore({ coordinateSystem: next === "" ? null : next })}
                options={[{ value: "", label: "Automatic" }, ...systems.map((s) => ({ value: s.id, label: `Hoop round ${s.name}` }))]}
              />
              {lin !== null && (
                <dl className="viewer-path-values" aria-label="The line's frame">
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
                </dl>
              )}
            </fieldset>
          </Group>
        </>
      )}
    </FloatingCard>
  );
}

/** Whether two entered stresses are one value, whatever unit each is in. */
function sameStress(a: Quantity, b: Quantity | null): boolean {
  if (b === null) return false;
  const [x, y] = [toSi(a.value, a.unit, "pressure"), toSi(b.value, b.unit, "pressure")];
  return Math.abs(x - y) <= 1e-9 * Math.abs(x);
}
