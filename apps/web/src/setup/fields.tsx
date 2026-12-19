// SPDX-License-Identifier: AGPL-3.0-or-later
// Input fields for the setup panels. A number field keeps what the user types and reports a
// value only when the text is a number (or empty, which is null), so a half-typed "1e" never
// reaches the spec. Physical values use the shared QuantityInput in ../units/ (M2.1), through
// `QuantityField`. Each field given a `help` topic carries its help link (SPEC 13.7, M19.12b);
// what a field reports is the panel's draft until Enter saves it (ADR-204).

import {
  type BodyAssignment,
  FORMULA_MAX_LENGTH,
  formulaProblem,
  type SavedSelection,
  type SelectionEntity,
  type SimulationSpec,
  unitsTable,
} from "@clearfea/spec";
import { type ComponentProps, type ReactElement, useId, useState } from "react";
import { QuantityInput } from "../units/QuantityInput";
import { type HelpTopic, WithHelp } from "./help";

/** Wraps a field in its help link when it has a topic. */
function helped(help: HelpTopic | undefined, label: string, field: ReactElement) {
  return help === undefined ? field : <WithHelp topic={help} label={label}>{field}</WithHelp>;
}

/** A physical value with its unit (QuantityInput, M2.1) and its help link. */
export function QuantityField({ help, ...props }: ComponentProps<typeof QuantityInput> & { help: HelpTopic }) {
  return helped(help, props.label, <QuantityInput {...props} />);
}

function parse(text: string): number | null | undefined {
  if (text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

const NOT_A_NUMBER = "Enter a number, for example 210 or 2.1e5.";

/** Values above `above` and below `below`, or up to and including it with `orEqual` (M5.2). */
type Bounds = { above: number; below: number; orEqual?: boolean };

function inside(value: number, range: Bounds): boolean {
  return value > range.above && (range.orEqual ? value <= range.below : value < range.below);
}

/** The value a field's text stands for, or the problem with it. Empty text is null. */
function check(text: string, range?: Bounds, whole = false): { value: number | null } | { problem: string } {
  const parsed = parse(text);
  if (parsed === undefined) return { problem: NOT_A_NUMBER };
  if (whole && parsed !== null && !Number.isInteger(parsed)) return { problem: "Enter a whole number, for example 10." };
  if (parsed !== null && range && !inside(parsed, range)) {
    return {
      problem:
        range.below === Number.POSITIVE_INFINITY
          ? `Enter a value greater than ${range.above}.`
          : range.orEqual
            ? `Enter a value above ${range.above} and at most ${range.below}.`
            : `Enter a value above ${range.above} and below ${range.below}.`,
    };
  }
  return { value: parsed };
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
  hint?: string;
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
  const hintId = useId();
  return helped(
    help,
    label,
    <div className="field">
      <label htmlFor={`${hintId}-value`}>{label}</label>
      <input
        id={`${hintId}-value`}
        inputMode={whole ? "numeric" : "decimal"}
        value={text}
        placeholder={placeholder}
        aria-invalid={problem !== undefined}
        aria-describedby={hint || problem ? hintId : undefined}
        onChange={(event) => {
          setText(event.target.value);
          const next = read(event.target.value);
          if ("value" in next) onChange(next.value);
        }}
      />
      {(hint || problem) && (
        <span id={hintId} className={problem ? "field-problem" : "field-hint"}>
          {problem ?? hint}
        </span>
      )}
    </div>,
  );
}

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
  return helped(
    help,
    label,
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={text}
        maxLength={100}
        data-rename={rename ? "" : undefined}
        aria-invalid={empty}
        onChange={(event) => {
          setText(event.target.value);
          if (event.target.value.trim() !== "") onChange(event.target.value.trim());
        }}
      />
      {empty && <span className="field-problem">Enter a name.</span>}
    </div>,
  );
}

/**
 * A formula in x, y and z (M21.14, ADR-293). Every change is reported, readable or not, so the
 * setup keeps what was typed; what does not read is shown under the field in the words of the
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
  hint?: string;
  /** A formula of the kind asked for, which the note gives while the field is empty. */
  example?: string;
}) {
  const [text, setText] = useState(value);
  const empty = /^[ \t\n\r]*$/.test(text);
  const problem = empty ? `Enter the formula, for example ${example}.` : formulaProblem(text);
  const id = useId();
  return helped(
    help,
    label,
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="formula-input"
        value={text}
        maxLength={FORMULA_MAX_LENGTH}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={problem !== null}
        aria-describedby={`${id}-note`}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value);
        }}
      />
      <span id={`${id}-note`} className={problem === null ? "field-hint" : "field-problem"}>
        {problem ?? hint}
      </span>
    </div>,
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
  const id = useId();
  return helped(
    help,
    label,
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {/* A stored unit the table does not list stays visible, so the error mark can name it. */}
        {!units.includes(value) && <option value={value}>{value}</option>}
        {units.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
    </div>,
  );
}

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
  const id = useId();
  if (scoping === undefined) return null;
  const { selections, value, onChange } = scoping;
  if (selections.length === 0 && value === undefined) return null;
  return (
    <div className="field">
      <label htmlFor={id}>{label} from</label>
      <select id={id} value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}>
        <option value="">Picked in the viewer</option>
        <optgroup label="Saved selection">
          {selections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
          {value !== undefined && !selections.some((s) => s.id === value) && <option value={value}>{value} (not in the setup)</option>}
        </optgroup>
      </select>
    </div>
  );
}

/** The saved selection that scopes a field, when one of the setup's does. */
function scopedBy(scoping: Scoping | undefined): SavedSelection | null {
  if (scoping?.value === undefined) return null;
  return scoping.selections.find((s) => s.id === scoping.value) ?? null;
}

/** The faces of a support or load, and buttons that take them from the viewer's selection. */
export function FacesField({
  faces,
  selection,
  onChange,
  scoping,
}: {
  faces: readonly number[];
  selection: ReadonlySet<number>;
  onChange: (faces: number[]) => void;
  /** The scoping method, when the item can be scoped by a saved selection (M20.10d). */
  scoping?: Scoping;
}) {
  return (
    <TagsField
      tags={faces}
      selection={selection}
      onChange={onChange}
      noun={{ label: "Faces", one: "face", many: "faces" }}
      scoping={scoping}
    />
  );
}

/** Faces or edges of an item (M2.8 adds edges), and buttons that take them from the viewer's selection. */
export function TagsField({
  tags,
  selection,
  onChange,
  noun,
  scoping,
}: {
  tags: readonly number[];
  selection: ReadonlySet<number>;
  onChange: (tags: number[]) => void;
  noun: { label: string; one: string; many: string };
  /** The scoping method, when the item can be scoped by a saved selection (M20.10d). */
  scoping?: Scoping;
}) {
  const picked = [...selection].sort((a, b) => a - b);
  const same = picked.length === tags.length && picked.every((tag) => tags.includes(tag));
  const by = scopedBy(scoping);
  return helped(
    "scope",
    noun.label,
    <div className="field">
      <ScopingChoice scoping={scoping} label={noun.label} />
      <span>{noun.label}</span>
      <span className={tags.length === 0 ? "field-hint" : undefined}>
        {tags.length === 0
          ? by === null
            ? `None yet. Click ${noun.many} in the viewer, then use them here.`
            : `None yet: saved selection "${by.name}" holds no ${noun.many}.`
          : [...tags].sort((a, b) => a - b).join(", ")}
      </span>
      {by === null ? (
        <div className="field-actions">
          <button type="button" disabled={picked.length === 0 || same} onClick={() => onChange(picked)}>
            {picked.length < 2 ? `Pick the selected ${noun.one}` : `Pick the ${picked.length} selected ${noun.many}`}
          </button>
          <button type="button" disabled={tags.length === 0} onClick={() => onChange([])}>
            Remove all {noun.many}
          </button>
        </div>
      ) : (
        <span className="field-hint">
          The {noun.many} of saved selection "{by.name}": change what it holds under Saved selections, or pick in the viewer instead.
        </span>
      )}
    </div>,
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
  return helped(
    "bodies",
    "Bodies",
    <fieldset className="field">
      <legend>Bodies</legend>
      <ScopingChoice scoping={scoping} label="Bodies" />
      {by !== null && <span className="field-hint">The bodies of saved selection "{by.name}".</span>}
      {bodies.map((body) => (
        <label key={body.tag} className="checkbox">
          <input
            type="checkbox"
            disabled={by !== null}
            checked={tags.includes(body.tag)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...tags, body.tag].sort((a, b) => a - b)
                  : tags.filter((tag) => tag !== body.tag),
              )
            }
          />
          Body {body.tag}
        </label>
      ))}
    </fieldset>,
  );
}

/**
 * The axes an item's components are along (M16.1, ADR-138): global, or one of the setup's
 * coordinate systems.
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
    return <p className="field-hint">Components are along the global axes. Add a coordinate system to give other directions.</p>;
  }
  return helped(
    "coordinates",
    "Axes",
    <div className="field">
      <label>
        Axes
        <select value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}>
          <option value="">Global</option>
          {systems.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
    </div>,
  );
}
