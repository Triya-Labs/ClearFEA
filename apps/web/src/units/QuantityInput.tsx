// SPDX-License-Identifier: AGPL-3.0-or-later
// The one input for a physical value (ARCHITECTURE.md section 9, M2.1): a number field and a
// unit choice limited to the units of the field's kind in packages/spec/units.json. While no
// unit has been chosen it offers the project system's unit, and follows the system when that
// changes. A bare number is reported in the unit the list shows ({ value, unit }); a number typed
// with a unit of the field's kind ("25 mm", "3 ksi") is converted into that unit by `readQuantity`
// (./parse.ts, M19.12c, ADR-206), and the field shows the converted number on Enter or when it is
// left. The worker converts the stored value to SI for the solver (ARCHITECTURE.md section 5).

import { type Quantity, unitsTable } from "@clearfea/spec";
import { useId, useRef, useState } from "react";
import { readQuantity } from "./parse";
import { type QuantityKind, useSystemUnit } from "./system";

/**
 * The value the text stands for in `unit`, the text to show once it is converted, or the problem
 * with it. Empty text is null.
 */
function check(
  text: string,
  kind: QuantityKind,
  unit: string,
  positive: boolean,
): { value: number | null; converted?: string } | { problem: string } {
  const reading = readQuantity(text, kind, unit);
  if (reading.kind === "empty") return { value: null };
  if (reading.kind === "problem") return { problem: reading.problem };
  if (positive && !(reading.value > 0)) return { problem: "Enter a value greater than 0." };
  return reading.typed === null ? { value: reading.value } : { value: reading.value, converted: reading.text };
}

export function QuantityInput({
  label,
  kind,
  value,
  onChange,
  hint,
  positive = false,
}: {
  label: string;
  kind: QuantityKind;
  value: Quantity | null;
  onChange: (value: Quantity | null) => void;
  hint?: string;
  /** Only values greater than zero are reported. */
  positive?: boolean;
}) {
  const units = Object.keys(unitsTable.kinds[kind]?.units ?? {});
  const systemDefault = useSystemUnit(kind);
  const [text, setText] = useState(value === null ? "" : String(value.value));
  // A unit picked while the field is empty; until then the system's unit is offered.
  const [picked, setPicked] = useState<string | null>(null);
  const unit = value?.unit ?? picked ?? systemDefault;
  const checked = check(text, kind, unit, positive);
  const problem = "problem" in checked ? checked.problem : undefined;
  // While a value typed with its unit waits to be shown converted, the hint says what it is.
  const converting = "converted" in checked && checked.converted !== undefined ? `= ${checked.converted} ${unit}` : undefined;
  const note = problem ?? converting ?? hint;
  const hintId = useId();
  // The value the field held when the user began this edit (on focus, and again on Enter). While
  // the text is refused the field gives that value back, never the value of the last keystroke that
  // read cleanly: moving on with "25 mx" on screen, after "25 m" read as 25 m, must not store 25 m
  // (ADR-206 item 8, refining ADR-204 item 5's "last valid value").
  const before = useRef(value);
  // Whether a value has been reported since `before` was taken.
  const reported = useRef(false);
  const commit = (nextText: string, nextUnit: string) => {
    const next = check(nextText, kind, nextUnit, positive);
    if ("value" in next) {
      onChange(next.value === null ? null : { value: next.value, unit: nextUnit });
      reported.current = true;
    } else if (reported.current) {
      onChange(before.current);
      reported.current = false;
    }
  };
  const begin = () => {
    before.current = value;
    reported.current = false;
  };
  // On Enter or leaving the field, a value typed with its unit is shown converted. The value was
  // reported converted as it was typed, so the panel's Enter stores what the field then shows.
  const showConverted = () => {
    if ("converted" in checked && checked.converted !== undefined) setText(checked.converted);
  };
  return (
    <div className="field">
      <label htmlFor={`${hintId}-value`}>{label}</label>
      <div className="quantity">
        <input
          id={`${hintId}-value`}
          inputMode="decimal"
          value={text}
          aria-invalid={problem !== undefined}
          aria-describedby={note ? hintId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            commit(event.target.value, unit);
          }}
          onFocus={begin}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            showConverted();
            // Enter stores what the field holds, so the next refusal gives back this value.
            if (problem === undefined) begin();
          }}
          onBlur={showConverted}
        />
        <select
          aria-label={`${label} unit`}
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
      {note && (
        <span id={hintId} className={problem ? "field-problem" : "field-hint"}>
          {note}
        </span>
      )}
    </div>
  );
}

/** A choice of the project's unit system. */
export function UnitSystemField({
  value,
  onChange,
  systems,
  disabled = false,
  problem,
}: {
  value: string;
  onChange: (system: string) => void;
  systems: readonly { id: string; name: string }[];
  disabled?: boolean;
  problem?: string;
}) {
  const id = useId();
  return (
    <div className="field unit-system">
      <label htmlFor={id}>Unit system</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      >
        {systems.map((system) => (
          <option key={system.id} value={system.id}>
            {system.name}
          </option>
        ))}
      </select>
      <span id={`${id}-hint`} className={problem ? "field-problem" : "field-hint"} role={problem ? "alert" : undefined}>
        {problem ?? "Units offered first and used for results. Values keep the unit they were entered in."}
      </span>
    </div>
  );
}
