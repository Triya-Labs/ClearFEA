// SPDX-License-Identifier: AGPL-3.0-or-later
// A material property against temperature (M5.5, ADR-068): rows of a temperature and a value,
// each column in one unit picked above it. Values are kept as typed, like every quantity; the
// worker converts them to SI. Steady-state thermal and thermal stress runs read the table, a
// linear static run the single value above it. Rows may be pasted from a spreadsheet, and a graph
// beside the table draws them as the solver reads them (M21.10, ADR-275). Since M25.5 the panel
// shows one row for the table, how many rows it has, and the table opens in an editor of its own
// (SPEC 13.7).

import { type ExpansionTable, type PropertyTable, type PropertyTableRow, unitsTable } from "@clearfea/spec";
import { Plus, Trash2, X } from "lucide-react";
import { type ClipboardEvent, useId, useState } from "react";
import { Button, Dialog, Notice, PropertyRow, QuantityField, RowText } from "../ui";
import { TAB_PAST, tabOn, useMarkedOnClick } from "../ui/fieldKeys";
import { useRefusedOnLeaving } from "../ui/refusedOnLeaving";
import { useEditedValue } from "../units/edited";
import { readNumber } from "../units/parse";
import { type QuantityKind, useSystemUnit } from "../units/system";
import { PropertyGraph } from "./PropertyGraph";
import "./model.css";
import { type Column, MAX_TABLE_ROWS, notRising, type Pasted, pasteRows } from "./pasteRows";

/** One cell's number, read as a number field reads it: null when empty, its reason under it while refused. */
function Cell({
  label,
  value,
  onChange,
  onPaste,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Pasted text of more than one value; handled when it returns true. */
  onPaste: (text: string) => boolean;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const reading = readNumber(text);
  const problem = reading.kind === "problem" ? reading.problem : undefined;
  const reasonId = useId();
  const edited = useEditedValue(value, onChange);
  const marked = useMarkedOnClick();
  useRefusedOnLeaving(label, text, problem, value === null ? "" : String(value));
  return (
    <>
      <input
        className="ui-input ui-figures"
        aria-label={label}
        inputMode="decimal"
        value={text}
        aria-invalid={problem !== undefined}
        aria-describedby={problem === undefined ? undefined : reasonId}
        onPaste={(event: ClipboardEvent<HTMLInputElement>) => {
          if (onPaste(event.clipboardData.getData("text/plain"))) event.preventDefault();
        }}
        onChange={(event) => {
          setText(event.target.value);
          const next = readNumber(event.target.value);
          if (next.kind === "problem") edited.giveBack();
          else edited.report(next.kind === "empty" ? null : next.value);
        }}
        {...marked.mouse}
        onFocus={() => {
          edited.begin();
          marked.entered();
        }}
        onKeyDown={tabOn}
        onBlur={() => {
          if (reading.kind === "value") setText(reading.text);
        }}
      />
      {problem !== undefined && (
        <p id={reasonId} className="ui-row-reason model-cell-reason">
          {problem}
        </p>
      )}
    </>
  );
}

function UnitChoice({
  label,
  kind,
  value,
  onChange,
}: {
  label: string;
  kind: QuantityKind;
  value: string;
  onChange: (unit: string) => void;
}) {
  const units = Object.keys(unitsTable.kinds[kind]?.units ?? {});
  return (
    <select className="ui-select" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {!units.includes(value) && <option value={value}>{value}</option>}
      {units.map((u) => (
        <option key={u} value={u}>
          {u}
        </option>
      ))}
    </select>
  );
}

/** What a table is for and how its rows are read, behind the ? mark of its row. */
const TABLE_TEXT =
  "Steady-state thermal and thermal stress runs use this table in place of the value above: linear between rows, and the first or last value beyond them. A linear static run uses the value above. Rows copied from a spreadsheet, temperature and value side by side, can be pasted into a temperature cell.";

export function PropertyTableField<T extends PropertyTable | ExpansionTable>({
  label,
  kind,
  table,
  unit,
  onChange,
  expansion = false,
}: {
  /** The property, as the field above it is labelled ("Young's modulus"). */
  label: string;
  /** Its unit kind; null for Poisson's ratio. */
  kind: QuantityKind | null;
  table: T | null;
  /** The single value's unit, offered for a new table. */
  unit?: string;
  onChange: (table: T | null) => void;
  /** A thermal expansion table, which also needs the temperature its coefficients are measured from. */
  expansion?: boolean;
}) {
  const temperatureUnit = useSystemUnit("temperature");
  const systemUnit = useSystemUnit(kind ?? "temperature");
  // The table's editor is open (SPEC 13.7: tabular inputs open a table editor with graph preview).
  const [editing, setEditing] = useState(false);
  // Counts pastes, so the cells are drawn again from the pasted values.
  const [pastes, setPastes] = useState(0);
  const [pasted, setPasted] = useState<Pasted | null>(null);
  const property = /^(Young|Poisson)/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
  if (table === null) {
    return (
      <PropertyRow name={label} label={`${label} against temperature`} help="thermal" hint={TABLE_TEXT}>
        <RowText muted>One value</RowText>
        <Button
          kind="quiet"
          aria-label={`Vary ${property} with temperature`}
          onClick={() => {
            const rows: PropertyTableRow[] = [
              { temperature: null, value: null },
              { temperature: null, value: null },
            ];
            const fresh = {
              temperatureUnit,
              ...(kind === null ? {} : { unit: unit ?? systemUnit }),
              rows,
              ...(expansion ? { referenceTemperature: null } : {}),
            };
            onChange(fresh as T);
            setEditing(true);
          }}
        >
          Vary
        </Button>
      </PropertyRow>
    );
  }
  const set = (changes: Partial<PropertyTable & ExpansionTable>) => onChange({ ...table, ...changes } as T);
  const setRow = (k: number, row: Partial<PropertyTableRow>) =>
    set({ rows: table.rows.map((r, j) => (j === k ? { ...r, ...row } : r)) });
  // Rows are keyed by position, count and pastes, so removing a row or pasting redraws the cells from
  // the stored values.
  const generation = `${table.rows.length}-${pastes}`;
  const paste = (row: number, column: Column) => (text: string) => {
    const result = pasteRows(text, table.rows, row, column);
    if (result.kind === "text") return false;
    setPasted(result);
    if (result.kind === "rows") {
      set({ rows: result.rows });
      setPastes((n) => n + 1);
    }
    return true;
  };
  const unordered = notRising(table.rows);
  const order = unordered === null ? undefined : `Row ${unordered} is not hotter than row ${unordered - 1}. List the rows in rising temperature.`;
  const title = `${label} against temperature`;
  return (
    <>
      <PropertyRow name={label} label={`${label} against temperature`} help="thermal" hint={TABLE_TEXT} state={order === undefined ? undefined : "error"} reason={order}>
        <RowText figures>{table.rows.length === 1 ? "1 row" : `${table.rows.length} rows`}</RowText>
        <Button kind="quiet" aria-label={`Edit the table of ${property} against temperature`} onClick={() => setEditing(true)}>
          Edit
        </Button>
      </PropertyRow>
      {editing && (
        <Dialog
          title={title}
          size="wide"
          onClose={() => setEditing(false)}
          foot={
            <>
              <Button
                danger
                icon={<Trash2 size={14} aria-hidden="true" />}
                onClick={() => {
                  setEditing(false);
                  onChange(null);
                }}
              >
                Remove the table
              </Button>
              <Button
                icon={<Plus size={14} aria-hidden="true" />}
                disabled={table.rows.length >= MAX_TABLE_ROWS}
                onClick={() => set({ rows: [...table.rows, { temperature: null, value: null }] })}
              >
                Add a row
              </Button>
              <Button kind="main" data-autofocus="" onClick={() => setEditing(false)}>
                Done
              </Button>
            </>
          }
        >
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a frame the dialog already is. */}
          <div className="model-table-editor" role="group" aria-label={title}>
            <div className="model-table-side">
              <table className="ui-table model-table">
                <thead>
                  <tr>
                    <th scope="col">
                      Temperature{" "}
                      <UnitChoice
                        label={`${label} table temperature unit`}
                        kind="temperature"
                        value={table.temperatureUnit}
                        onChange={(temperatureUnit) => set({ temperatureUnit })}
                      />
                    </th>
                    <th scope="col">
                      {label}{" "}
                      {kind !== null && table.unit !== undefined && (
                        <UnitChoice label={`${label} table unit`} kind={kind} value={table.unit} onChange={(u) => set({ unit: u })} />
                      )}
                    </th>
                    <th>
                      <span className="ui-vh">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((row, k) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place.
                    <tr key={`${generation}-${k}`}>
                      <td>
                        <Cell
                          label={`Row ${k + 1} temperature`}
                          value={row.temperature}
                          onChange={(temperature) => setRow(k, { temperature })}
                          onPaste={paste(k, "temperature")}
                        />
                      </td>
                      <td>
                        <Cell
                          label={`Row ${k + 1} ${label}`}
                          value={row.value}
                          onChange={(value) => setRow(k, { value })}
                          onPaste={paste(k, "value")}
                        />
                      </td>
                      <td>
                        <Button
                          kind="quiet"
                          aria-label={`Remove row ${k + 1}`}
                          // Tab in a row's last cell goes to the next row; in the last row it stops here (M22.32).
                          {...(k < table.rows.length - 1 ? { [TAB_PAST]: "" } : {})}
                          onClick={() => {
                            setPasted(null);
                            set({ rows: table.rows.filter((_, j) => j !== k) });
                          }}
                        >
                          <X size={14} aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pasted?.kind === "problem" && <Notice kind="error">{pasted.problem}</Notice>}
              {pasted?.kind === "rows" && (
                <Notice kind="info">Pasted {pasted.count === 1 ? "one row" : `${pasted.count} rows`}. Check the units above each column.</Notice>
              )}
              {order !== undefined && <Notice kind="error">{order}</Notice>}
              {expansion && "referenceTemperature" in table && (
                <QuantityField
                  label="Measured from"
                  kind="temperature"
                  value={table.referenceTemperature}
                  hint="Mean coefficients from this temperature to each row's, as handbooks print them (often 20 °C or 68 °F)."
                  onChange={(referenceTemperature) => set({ referenceTemperature })}
                />
              )}
              <PropertyRow name="Rows" help="thermal" hint={TABLE_TEXT}>
                <RowText figures>
                  {table.rows.length} of at most {MAX_TABLE_ROWS}
                </RowText>
              </PropertyRow>
            </div>
            <PropertyGraph label={label} rows={table.rows} temperatureUnit={table.temperatureUnit} unit={kind === null ? undefined : table.unit} />
          </div>
        </Dialog>
      )}
    </>
  );
}
