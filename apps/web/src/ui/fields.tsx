// SPDX-License-Identifier: AGPL-3.0-or-later
// The fields of a settings panel as property rows (M25.2, ADR-348 item 2; SPEC 13.7). Each field
// was built as the twin of one of the old setup/fields.tsx, with the same name and properties, and
// is held to what that one did (test/records/field-twins.json; the old file was deleted by M25.10b):
// `QuantityField`, `NumberField`, `TextField`, `FormulaField`,
// `UnitField`, `FacesField`, `TagsField`, `BodiesField`, `AxesField`, and `scopingOf` with its
// `Scoping`. Two more are the list and the tick as rows, `SelectField` and `TickField`, for the
// lists and tick boxes the panels wrote by hand.
//
// What differs is where things are drawn. A field's `hint`, the sentence that stood under it, is
// behind the ? mark at the end of its name, word for word, with the manual link of its `help`
// topic; a screen reader still gets it as the field's description. Under the value stands only
// the short reason of a value that is refused. A physical value's unit is inside its field.
//
// What a field reports, and when, is what its twin reported: a number field keeps what is typed
// and reports a value only when the text is a number; both kinds of number are read by
// ../units/parse.ts (physics-critical) and nothing here converts. What is reported is the panel's
// draft until Enter saves it (ADR-204). While its text is refused a field gives back the value it
// held when the edit began, and says so if it goes from the screen like that (M24.35, ADR-402).
//
// Tab goes from value to value (M22.32, ADR-416): a value's unit list is reached with Alt+Down from
// the value and the row's ? mark with F1. A click into a number field marks its number.

import {
  type BodyAssignment,
  FORMULA_MAX_LENGTH,
  formulaProblem,
  type Quantity,
  type SavedSelection,
  type SelectionEntity,
  type SimulationSpec,
  unitsTable,
} from "@clearfea/spec";
import { MousePointerClick, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import type { HelpTopic } from "../setup/help";
import { useEditedValue } from "../units/edited";
import { readNumber, readQuantity } from "../units/parse";
import { type QuantityKind, useSystemUnit } from "../units/system";
import { Button, PropertyRow, RowText, Tick } from "./controls";
import { useMarkedOnClick } from "./fieldKeys";
import { useRefusedOnLeaving } from "./refusedOnLeaving";
import "./ui.css";

/** The ids a field's description is made of, or undefined when it has none. */
function described(...ids: (string | false | undefined)[]): string | undefined {
  const given = ids.filter(Boolean);
  return given.length === 0 ? undefined : given.join(" ");
}

/* ---- A physical value with its unit ---- */

/**
 * The value the text stands for in `unit`, the text to show once it is converted, or the problem
 * with it. Empty text is null. The reading is ../units/parse.ts's; this only asks it.
 */
function checkQuantity(
  text: string,
  kind: QuantityKind,
  unit: string,
  positive: boolean,
): { value: number | null; converted?: string } | { problem: string } {
  const reading = readQuantity(text, kind, unit);
  if (reading.kind === "empty") return { value: null };
  if (reading.kind === "problem") return { problem: reading.problem };
  if (positive && !(reading.value > 0)) return { problem: "Enter a value greater than 0." };
  return reading.text === text ? { value: reading.value } : { value: reading.value, converted: reading.text };
}

/**
 * A physical value with its unit inside the field (SPEC 13.7): a number and a choice of the units
 * of the field's kind. It behaves as ../units/QuantityInput does, rule for rule: the project
 * system's unit is offered until one is chosen; a bare number is reported in the unit shown; a
 * number typed with a unit of the field's kind ("25 mm", "3 ksi") is reported converted, and
 * shown converted on Enter or when the field is left; while the text is refused the field gives
 * back the value it held when the edit began (ADR-206 item 8). A value the panel holds for a field
 * left empty (the 0 of a load's other components, M22.21) is drawn as a placeholder, so that what
 * is typed there replaces it.
 */
export function QuantityField({
  label,
  kind,
  value,
  onChange,
  onRefused,
  hint,
  positive = false,
  help,
}: {
  label: string;
  kind: QuantityKind;
  value: Quantity | null;
  onChange: (value: Quantity | null) => void;
  /**
   * Called for a text the field refuses when it was empty as the edit began, in place of giving
   * back what it held: an empty field may stand for a value (a component left empty for 0), a
   * text that cannot be read never does (M22.21).
   */
  onRefused?: () => void;
  hint?: ReactNode;
  /** Only values greater than zero are reported. */
  positive?: boolean;
  /** The user guide's topic of the field's help link. */
  help?: HelpTopic;
}) {
  const units = Object.keys(unitsTable.kinds[kind]?.units ?? {});
  const systemDefault = useSystemUnit(kind);
  const [text, setText] = useState(value === null ? "" : String(value.value));
  // A unit picked while the field is empty; until then the system's unit is offered.
  const [picked, setPicked] = useState<string | null>(null);
  const empty = text.trim() === "";
  const unit = (empty ? (picked ?? value?.unit) : (value?.unit ?? picked)) ?? systemDefault;
  const checked = checkQuantity(text, kind, unit, positive);
  const problem = "problem" in checked ? checked.problem : undefined;
  // While a value typed with its unit waits to be shown converted, the row says what it is.
  const converting = "converted" in checked && checked.converted !== undefined ? `= ${checked.converted} ${unit}` : undefined;
  const id = useId();
  // The value the field held when the user began this edit (on focus, and again on Enter).
  const before = useRef(value);
  // Whether a value has been reported since `before` was taken.
  const reported = useRef(false);
  // Whether the field showed no value when this edit began.
  const blank = useRef(empty);
  const commit = (nextText: string, nextUnit: string) => {
    const next = checkQuantity(nextText, kind, nextUnit, positive);
    if ("value" in next) {
      onChange(next.value === null ? null : { value: next.value, unit: nextUnit });
      reported.current = true;
    } else if (onRefused !== undefined && (blank.current || before.current === null)) {
      onRefused();
      reported.current = false;
    } else if (reported.current) {
      onChange(before.current);
      reported.current = false;
    }
  };
  const begin = () => {
    before.current = value;
    blank.current = empty;
    reported.current = false;
  };
  const showConverted = () => {
    if ("converted" in checked && checked.converted !== undefined) setText(checked.converted);
  };
  const reason = problem ?? converting;
  const marked = useMarkedOnClick();
  const unitList = useRef<HTMLSelectElement>(null);
  useRefusedOnLeaving(label, text, problem, value === null ? "" : String(value.value), value?.unit);
  return (
    <PropertyRow
      name={label}
      htmlFor={`${id}-value`}
      help={help}
      hint={hint}
      hintId={`${id}-hint`}
      state={problem === undefined ? undefined : "error"}
      reason={reason}
      reasonId={`${id}-reason`}
    >
      <div className="ui-quantity" data-invalid={problem !== undefined}>
        <input
          id={`${id}-value`}
          className="ui-quantity-value"
          inputMode="decimal"
          value={text}
          placeholder={empty && value !== null ? String(value.value) : undefined}
          aria-invalid={problem !== undefined}
          aria-describedby={described(reason !== undefined && `${id}-reason`, hint !== undefined && `${id}-hint`)}
          aria-keyshortcuts="Alt+ArrowDown"
          onChange={(event) => {
            setText(event.target.value);
            commit(event.target.value, unit);
          }}
          {...marked.mouse}
          onFocus={() => {
            begin();
            marked.entered();
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && event.altKey) {
              event.preventDefault();
              unitList.current?.focus();
            }
            if (event.key !== "Enter") return;
            showConverted();
            // Enter stores what the field holds, so the next refusal gives back this value.
            if (problem === undefined) begin();
          }}
          onBlur={showConverted}
        />
        {/* Not a stop of Tab, which goes on to the next value; Alt+Down in the value comes here. */}
        <select
          ref={unitList}
          className="ui-quantity-unit"
          aria-label={`${label} unit`}
          title="Unit (Alt+Down in the value)"
          tabIndex={-1}
          value={unit}
          onChange={(event) => {
            setPicked(event.target.value);
            commit(text, event.target.value);
          }}
        >
          {/* A stored unit the table no longer lists stays visible, so the error mark can name it. */}
          {!units.includes(unit) && <option value={unit}>{unit}</option>}
          {units.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
    </PropertyRow>
  );
}

/* ---- A number without a unit ---- */

/** Values above `above` and below `below`, or up to and including it with `orEqual` (M5.2). */
type Bounds = { above: number; below: number; orEqual?: boolean };

function inside(value: number, range: Bounds): boolean {
  return value > range.above && (range.orEqual ? value <= range.below : value < range.below);
}

/**
 * The value a field's text stands for, with the text to show where it had a decimal comma, or the
 * problem with it. Empty text is null. The reading is ../units/parse.ts's.
 */
function check(text: string, range?: Bounds, whole = false): { value: number | null; plain?: string } | { problem: string } {
  const reading = readNumber(text);
  if (reading.kind === "empty") return { value: null };
  if (reading.kind === "problem") return { problem: reading.problem };
  const parsed = reading.value;
  if (whole && !Number.isInteger(parsed)) return { problem: "Enter a whole number, for example 10." };
  if (range && !inside(parsed, range)) {
    return {
      problem:
        range.below === Number.POSITIVE_INFINITY
          ? `Enter a value greater than ${range.above}.`
          : range.orEqual
            ? `Enter a value above ${range.above} and at most ${range.below}.`
            : `Enter a value above ${range.above} and below ${range.below}.`,
    };
  }
  return reading.text === text ? { value: parsed } : { value: parsed, plain: reading.text };
}

function show(value: number | null): string {
  return value === null ? "" : String(value);
}

export function NumberField({
  label,
  value,
  onChange,
  hint,
  range,
  whole = false,
  help,
  within,
  placeholder,
}: {
  /** The user guide's topic of the field's help link. */
  help?: HelpTopic;
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  hint?: ReactNode;
  /** Exclusive bounds; a value outside them is shown as a problem and not reported. */
  range?: Bounds;
  /** Whole numbers only (M6.1: the number of modes). */
  whole?: boolean;
  /** Inclusive bounds with their own words (M20.10f); a value outside them is not reported. */
  within?: { min: number; max: number };
  /** What an empty field stands for, shown in it (M20.10f: the preset's value). */
  placeholder?: string;
}) {
  const [text, setText] = useState(show(value));
  const read = (typed: string) => {
    const first = check(typed, range, whole);
    if ("value" in first && first.value !== null && within !== undefined && (first.value < within.min || first.value > within.max)) {
      return { problem: `Enter a value from ${within.min} to ${within.max}.` };
    }
    return first;
  };
  const checked = read(text);
  const problem = "problem" in checked ? checked.problem : undefined;
  // While a decimal comma waits to be shown as a point, the row says how it is read.
  const plain = "plain" in checked ? checked.plain : undefined;
  const reason = problem ?? (plain === undefined ? undefined : `= ${plain}`);
  const id = useId();
  const edited = useEditedValue(value, onChange);
  const marked = useMarkedOnClick();
  const showPlain = () => {
    if (plain !== undefined) setText(plain);
  };
  useRefusedOnLeaving(label, text, problem, show(value));
  return (
    <PropertyRow
      name={label}
      htmlFor={`${id}-value`}
      help={help}
      hint={hint}
      hintId={`${id}-hint`}
      state={problem === undefined ? undefined : "error"}
      reason={reason}
      reasonId={`${id}-reason`}
    >
      <input
        id={`${id}-value`}
        className="ui-input ui-figures"
        inputMode={whole ? "numeric" : "decimal"}
        value={text}
        placeholder={placeholder}
        aria-invalid={problem !== undefined}
        aria-describedby={described(reason !== undefined && `${id}-reason`, hint !== undefined && `${id}-hint`)}
        onChange={(event) => {
          setText(event.target.value);
          const next = read(event.target.value);
          if ("value" in next) edited.report(next.value);
          else edited.giveBack();
        }}
        {...marked.mouse}
        onFocus={() => {
          edited.begin();
          marked.entered();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || problem !== undefined) return;
          showPlain();
          // Enter stores what the field holds, so the next refusal gives back this value.
          edited.begin();
        }}
        onBlur={showPlain}
      />
    </PropertyRow>
  );
}

/* ---- Text ---- */

export function TextField({
  label,
  value,
  onChange,
  rename = false,
  help,
}: {
  help?: HelpTopic;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Whether it is the item's name, which F2 asks to be typed over (SPEC 13.10, M19.12a). */
  rename?: boolean;
}) {
  const [text, setText] = useState(value);
  const empty = text.trim() === "";
  const id = useId();
  return (
    <PropertyRow
      name={label}
      htmlFor={id}
      help={help}
      state={empty ? "error" : undefined}
      reason={empty ? "Enter a name." : undefined}
      reasonId={`${id}-reason`}
    >
      <input
        id={id}
        className="ui-input"
        value={text}
        maxLength={100}
        data-rename={rename ? "" : undefined}
        aria-invalid={empty}
        aria-describedby={empty ? `${id}-reason` : undefined}
        onChange={(event) => {
          setText(event.target.value);
          if (event.target.value.trim() !== "") onChange(event.target.value.trim());
        }}
      />
    </PropertyRow>
  );
}

/**
 * A formula in x, y and z (M21.14, ADR-293). Every change is reported, readable or not, so the
 * setup keeps what was typed; what does not read is said under the field in the words of the
 * deck generator's reader (packages/spec's formula.ts), and the run is refused until it reads.
 */
export function FormulaField({
  label,
  value,
  onChange,
  hint,
  help,
  example = "20 + 0.5 * z",
}: {
  help?: HelpTopic;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  /** A formula of the kind asked for, which the reason gives while the field is empty. */
  example?: string;
}) {
  const [text, setText] = useState(value);
  const empty = /^[ \t\n\r]*$/.test(text);
  const problem = empty ? `Enter the formula, for example ${example}.` : formulaProblem(text);
  const id = useId();
  return (
    <PropertyRow
      name={label}
      htmlFor={id}
      help={help}
      hint={hint}
      hintId={`${id}-hint`}
      state={problem === null ? undefined : "error"}
      reason={problem ?? undefined}
      reasonId={`${id}-reason`}
    >
      <input
        id={id}
        className="ui-input"
        value={text}
        maxLength={FORMULA_MAX_LENGTH}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={problem !== null}
        aria-describedby={described(problem !== null && `${id}-reason`, hint !== undefined && `${id}-hint`)}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value);
        }}
      />
    </PropertyRow>
  );
}

/* ---- Lists ---- */

export type SelectOption = { value: string; label: string; disabled?: boolean };

/**
 * The list as a row: one of a few named choices. `groups` puts some of the choices under a
 * heading inside the list, after `options`.
 */
export function SelectField({
  label,
  value,
  onChange,
  options,
  groups,
  hint,
  help,
  disabled = false,
  state,
  reason,
}: {
  help?: HelpTopic;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  groups?: readonly { label: string; options: readonly SelectOption[] }[];
  hint?: ReactNode;
  disabled?: boolean;
  /** Marks the row when the choice fails a check, with its short reason. */
  state?: "error" | "warn";
  reason?: string;
}) {
  const id = useId();
  const option = (o: SelectOption) => (
    <option key={o.value} value={o.value} disabled={o.disabled}>
      {o.label}
    </option>
  );
  return (
    <PropertyRow
      name={label}
      htmlFor={id}
      help={help}
      hint={hint}
      hintId={`${id}-hint`}
      state={state}
      reason={state === undefined ? undefined : reason}
      reasonId={`${id}-reason`}
    >
      <select
        id={id}
        className="ui-select"
        value={value}
        disabled={disabled}
        aria-invalid={state === "error" ? true : undefined}
        aria-describedby={described(state !== undefined && reason !== undefined && `${id}-reason`, hint !== undefined && `${id}-hint`)}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(option)}
        {groups?.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map(option)}
          </optgroup>
        ))}
      </select>
    </PropertyRow>
  );
}

/** A unit of a kind named on its own, without a value (a formula's units, M21.14). */
export function UnitField({
  label,
  kind,
  value,
  onChange,
  help,
}: {
  help?: HelpTopic;
  label: string;
  kind: string;
  value: string;
  onChange: (unit: string) => void;
}) {
  const units = Object.keys(unitsTable.kinds[kind]?.units ?? {});
  // A stored unit the table does not list stays visible, so the error mark can name it.
  const listed = units.includes(value) ? units : [value, ...units];
  return (
    <SelectField label={label} help={help} value={value} onChange={onChange} options={listed.map((u) => ({ value: u, label: u }))} />
  );
}

/** The tick as a row: a setting that is on or off, its name on the left as any property's. */
export function TickField({
  label,
  checked,
  onChange,
  hint,
  help,
  disabled = false,
}: {
  help?: HelpTopic;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <PropertyRow name={label} htmlFor={id} help={help} hint={hint} hintId={`${id}-hint`}>
      <span className="ui-row-text">
        <input
          id={id}
          type="checkbox"
          className="ui-tick-box"
          checked={checked}
          disabled={disabled}
          aria-describedby={hint === undefined ? undefined : `${id}-hint`}
          onChange={(event) => onChange(event.target.checked)}
        />
      </span>
    </PropertyRow>
  );
}

/**
 * The slider as a row (M25.4): a whole number on a short scale, its value in figures beside the
 * track. The arrow keys move it, as any range input's; `valueText` is what a screen reader says
 * for the value ("5 of 10").
 */
export function SliderField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  valueText,
  hint,
  help,
  disabled = false,
}: {
  help?: HelpTopic;
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  valueText?: string;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <PropertyRow name={label} htmlFor={id} help={help} hint={hint} hintId={`${id}-hint`}>
      <input
        id={id}
        type="range"
        className="ui-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={valueText}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <output htmlFor={id} className="ui-slider-value ui-figures">
        {value}
      </output>
    </PropertyRow>
  );
}

/* ---- Scope: faces, edges, bodies ---- */

/**
 * How an item's faces, edges or bodies are given (SPEC 7, "Scoping method: Geometry / Saved
 * selection"; M20.10d, ADR-231): picked in the viewer, or one of the setup's saved selections of
 * that entity, which the item then follows. `selections` are the saved selections that hold it.
 */
export type Scoping = {
  selections: readonly SavedSelection[];
  /** The saved selection that scopes the item now, if one does. */
  value: string | undefined;
  onChange: (selection: string | null) => void;
};

/** The setup's saved selections of an entity, as a field's scoping. */
export function scopingOf(
  spec: Pick<SimulationSpec, "selections">,
  entity: SelectionEntity,
  item: { selection?: string },
  onChange: (selection: string | null) => void,
): Scoping {
  const all = spec.selections ?? [];
  // A selection of another entity scopes another of the item's fields (a support's edges, say).
  const other = all.some((s) => s.id === item.selection && s.entity !== entity);
  return { selections: all.filter((s) => s.entity === entity), value: other ? undefined : item.selection, onChange };
}

/**
 * The scoping method's choice: offered when the setup has a saved selection of what the field
 * takes, or the item is scoped by one; nothing otherwise, so a setup without saved selections
 * shows its panels as before.
 */
function ScopingChoice({ scoping, label }: { scoping: Scoping | undefined; label: string }) {
  if (scoping === undefined) return null;
  const { selections, value, onChange } = scoping;
  if (selections.length === 0 && value === undefined) return null;
  const saved = selections.map((s) => ({ value: s.id, label: s.name }));
  if (value !== undefined && !selections.some((s) => s.id === value)) saved.push({ value, label: `${value} (not in the setup)` });
  return (
    <SelectField
      label={`${label} from`}
      value={value ?? ""}
      onChange={(next) => onChange(next === "" ? null : next)}
      options={[{ value: "", label: "Picked in the viewer" }]}
      groups={[{ label: "Saved selection", options: saved }]}
    />
  );
}

/** The saved selection that scopes a field, when one of the setup's does. */
function scopedBy(scoping: Scoping | undefined): SavedSelection | null {
  if (scoping?.value === undefined) return null;
  return scoping.selections.find((s) => s.id === scoping.value) ?? null;
}

/** The faces of a support or load, and Pick, which takes them from the viewer's selection. */
export function FacesField({
  faces,
  selection,
  onChange,
  name,
  scoping,
  live,
}: {
  faces: readonly number[];
  selection: ReadonlySet<number>;
  onChange: (faces: number[]) => void;
  /** The row's name where the panel calls it otherwise ("Geometry"). */
  name?: string;
  /** The scoping method, when the item can be scoped by a saved selection (M20.10d). */
  scoping?: Scoping;
  /** Whether a click in the viewer goes straight into the item (`TagsField`). */
  live?: boolean;
}) {
  return (
    <TagsField
      tags={faces}
      selection={selection}
      onChange={onChange}
      noun={{ label: "Faces", one: "face", many: "faces" }}
      name={name}
      scoping={scoping}
      live={live}
    />
  );
}

/**
 * Faces or edges of an item (M2.8 adds edges) in one row: how many it holds, and Pick, which
 * takes them from the viewer's selection (the drawing of ADR-348). Which they are, and what the
 * field has to say about an empty or a scoped list, is behind its ? mark. `name` is the row's
 * name where the panel calls it otherwise ("Geometry"); the noun's label names it by default.
 * With `live`, the item holds nothing yet and takes each click in the viewer as it is made
 * (M22.21): the row says to click, and needs no Pick.
 */
export function TagsField({
  tags,
  selection,
  onChange,
  noun,
  name = noun.label,
  scoping,
  live = false,
}: {
  tags: readonly number[];
  selection: ReadonlySet<number>;
  onChange: (tags: number[]) => void;
  noun: { label: string; one: string; many: string };
  name?: string;
  /** The scoping method, when the item can be scoped by a saved selection (M20.10d). */
  scoping?: Scoping;
  live?: boolean;
}) {
  const picked = [...selection].sort((a, b) => a - b);
  const same = picked.length === tags.length && picked.every((tag) => tags.includes(tag));
  const by = scopedBy(scoping);
  const list = [...tags].sort((a, b) => a - b).join(", ");
  const asks = live && by === null && tags.length === 0 && picked.length === 0;
  let hint: string | undefined;
  if (by !== null) {
    hint =
      tags.length === 0
        ? `None yet: saved selection "${by.name}" holds no ${noun.many}.`
        : `The ${noun.many} of saved selection "${by.name}": change what it holds under Saved selections, or pick in the viewer instead.`;
  } else if (asks) {
    hint = `Each ${noun.one} clicked in the viewer is added; a second click takes it out again.`;
  } else if (tags.length === 0) {
    hint = `None yet. Click ${noun.many} in the viewer, then use them here.`;
  } else {
    hint = `${noun.label} ${list}.`;
  }
  const pick = picked.length < 2 ? `Pick the selected ${noun.one}` : `Pick the ${picked.length} selected ${noun.many}`;
  const id = useId();
  return (
    <>
      <ScopingChoice scoping={scoping} label={noun.label} />
      <PropertyRow name={name} help="scope" hint={hint} hintId={`${id}-hint`}>
        {tags.length === 0 ? (
          <RowText muted>{asks ? `Click the ${noun.many}` : "None yet"}</RowText>
        ) : (
          <span className="ui-row-text ui-figures" title={`${noun.label} ${list}`}>
            {tags.length} {tags.length === 1 ? noun.one : noun.many}
          </span>
        )}
        {by === null && !asks && (
          <span className="ui-row-end">
            <Button
              kind="quiet"
              className="ui-unpick"
              aria-label={`Remove all ${noun.many}`}
              title={`Remove all ${noun.many}`}
              disabled={tags.length === 0}
              onClick={() => onChange([])}
            >
              <X size={14} aria-hidden="true" />
            </Button>
            <Button
              kind="quiet"
              className="ui-pick"
              aria-label={pick}
              title={pick}
              icon={<MousePointerClick size={14} aria-hidden="true" />}
              disabled={picked.length === 0 || same}
              onClick={() => onChange(picked)}
            >
              Pick
            </Button>
          </span>
        )}
      </PropertyRow>
    </>
  );
}

/** Tick boxes for the bodies of the setup (M2.8; heat generation's bodies, M5.2). */
export function BodiesField({
  bodies,
  tags,
  onChange,
  scoping,
}: {
  bodies: readonly BodyAssignment[];
  tags: readonly number[];
  onChange: (tags: number[]) => void;
  /** The scoping method, when the item can be scoped by a saved selection of bodies (M20.10d). */
  scoping?: Scoping;
}) {
  const by = scopedBy(scoping);
  const id = useId();
  return (
    <>
      <ScopingChoice scoping={scoping} label="Bodies" />
      <PropertyRow
        name="Bodies"
        help="bodies"
        hint={by === null ? undefined : `The bodies of saved selection "${by.name}".`}
        hintId={`${id}-hint`}
        under={
          <div className="ui-row-under ui-row-under-column">
            {bodies.map((body) => (
              <Tick
                key={body.tag}
                disabled={by !== null}
                checked={tags.includes(body.tag)}
                onChange={(event) =>
                  onChange(event.target.checked ? [...tags, body.tag].sort((a, b) => a - b) : tags.filter((tag) => tag !== body.tag))
                }
              >
                Body {body.tag}
              </Tick>
            ))}
          </div>
        }
      >
        <RowText figures muted={tags.length === 0}>
          {tags.length} of {bodies.length}
        </RowText>
      </PropertyRow>
    </>
  );
}

/**
 * The axes an item's components are along (M16.1, ADR-138): global, or one of the setup's
 * coordinate systems. A setup without one shows Global as a value that is only read, with what
 * to do about it behind the ? mark.
 */
export function AxesField({
  spec,
  value,
  onChange,
}: {
  spec: SimulationSpec;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
}) {
  const systems = spec.coordinateSystems ?? [];
  if (systems.length === 0 && (value ?? null) === null) {
    return (
      <PropertyRow
        name="Axes"
        help="coordinates"
        hint="Components are along the global axes. Add a coordinate system to give other directions."
      >
        <RowText>Global</RowText>
      </PropertyRow>
    );
  }
  return (
    <SelectField
      label="Axes"
      help="coordinates"
      value={value ?? ""}
      onChange={(next) => onChange(next === "" ? null : next)}
      options={[{ value: "", label: "Global" }, ...systems.map((c) => ({ value: c.id, label: c.name }))]}
    />
  );
}
