// SPDX-License-Identifier: AGPL-3.0-or-later
// The Report panel's sections in their printing order and the author's own text (M21.12,
// ADR-305): each section ticked or not and moved up or down among the ticked ones, the revision
// rows, the scope with its prompts, the author's assumptions, the codes and standards referenced,
// and the conclusion. The report job prints them as typed (SPEC 12.2 sections 2 to 5 and 19).

import {
  authorTextOf,
  chosenInOrder,
  emptyRevision,
  moveSection,
  REPORT_ROWS_LIMIT,
  REPORT_TEXT_LIMIT,
  type ReportAuthorText,
  type ReportOptions,
  type ReportRevision,
  type ReportSection,
  reportSectionLabels,
  sectionList,
} from "@clearfea/spec";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type ReactNode, useId } from "react";

/** The prompts "Insert the prompts" adds to the scope, one line each for the author to finish. */
export const SCOPE_PROMPTS = [
  "Part or assembly analysed:",
  "Purpose of the analysis:",
  "Load cases and operating conditions:",
  "Results the analysis is to give:",
  "Left out of this analysis:",
].join("\n");

/** Codes and standards offered as the author types; any other is typed as it is named. */
export const CODE_SUGGESTIONS = [
  "ASME BPVC Section VIII, Division 2",
  "EN 13445-3",
  "PD 5500",
  "EN 1993-1-1",
  "EN 1993-1-9",
  "AISC 360",
  "DNV-RP-C203",
  "ISO 2768-1",
];

const revisionFields: { field: keyof ReportRevision; label: string }[] = [
  { field: "revision", label: "Revision" },
  { field: "date", label: "Date" },
  { field: "description", label: "Description" },
  { field: "preparedBy", label: "Prepared by" },
  { field: "checkedBy", label: "Checked by" },
  { field: "approvedBy", label: "Approved by" },
];

/**
 * The sections, each ticked or not, in the order the report prints them. Ticking one prints it
 * where it is listed; Up and Down move a ticked section past the ticked one before or after it.
 */
export function ReportSectionList({
  sections,
  onChange,
}: {
  sections: readonly ReportSection[];
  onChange: (sections: ReportSection[]) => void;
}) {
  const list = sectionList(sections);
  const chosen = new Set(sections);
  function toggle(section: ReportSection, on: boolean) {
    const next = new Set(chosen);
    if (on) next.add(section);
    else next.delete(section);
    onChange(chosenInOrder(list, next));
  }
  return (
    <fieldset className="setup-bodies">
      <legend>Sections</legend>
      <ol className="report-sections">
        {list.map((section) => {
          const label = reportSectionLabels[section];
          const at = sections.indexOf(section);
          return (
            <li key={section}>
              <label className="checkbox">
                <input type="checkbox" checked={at >= 0} onChange={(event) => toggle(section, event.target.checked)} />
                {label}
              </label>
              <button
                type="button"
                className="report-move"
                aria-label={`Move ${label} up`}
                title="Print it before the section above"
                disabled={at <= 0}
                onClick={() => onChange(moveSection(sections, at, -1))}
              >
                <ArrowUp size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="report-move"
                aria-label={`Move ${label} down`}
                title="Print it after the section below"
                disabled={at < 0 || at >= sections.length - 1}
                onClick={() => onChange(moveSection(sections, at, 1))}
              >
                <ArrowDown size={14} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      <span className="field-hint">
        Sections print in this order. Move a ticked section up or down to print it elsewhere. The tool's standing
        statements, versions and verification link are always printed.
      </span>
    </fieldset>
  );
}

function LongText({
  label,
  hint,
  value,
  onChange,
  children,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  children?: ReactNode;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={4}
        value={value}
        maxLength={REPORT_TEXT_LIMIT}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="field-hint" id={hintId}>
        {hint}
      </span>
      {children}
    </div>
  );
}

function Line({ label, value, onChange, list }: { label: string; value: string; onChange: (value: string) => void; list?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} value={value} maxLength={200} list={list} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

/** The options with every code that holds no text left out, as the schema stores them. */
export function withoutEmptyCodes(options: ReportOptions): ReportOptions {
  const text = authorTextOf(options);
  return { ...options, authorText: { ...text, codes: text.codes.map((c) => c.trim()).filter((c) => c !== "") } };
}

/** What the author writes for the report beyond the title block. */
export function ReportAuthorFields({
  options,
  onChange,
}: {
  options: ReportOptions;
  onChange: (text: ReportAuthorText) => void;
}) {
  const text = authorTextOf(options);
  const codesList = useId();
  const printed = new Set(options.sections);
  const off = (section: ReportSection) =>
    printed.has(section) ? "" : ` Tick ${reportSectionLabels[section]} above to print it.`;
  const set = (change: Partial<ReportAuthorText>) => onChange({ ...text, ...change });
  const setRevision = (index: number, change: Partial<ReportRevision>) =>
    set({ revisions: text.revisions.map((r, i) => (i === index ? { ...r, ...change } : r)) });
  // The scope with the prompts added; the button is off while that would pass the limit the
  // server holds the scope to, so a press never leaves options the save refuses.
  const withPrompts = text.scope.trim() === "" ? SCOPE_PROMPTS : `${text.scope.trimEnd()}\n${SCOPE_PROMPTS}`;
  return (
    <>
      <fieldset className="setup-bodies">
        <legend>Revisions</legend>
        {text.revisions.length === 0 && (
          <span className="field-hint">
            No revisions entered. The report prints one row from the title block's revision and names.
          </span>
        )}
        {text.revisions.map((row, index) => (
          // Rows have no id of their own: a row is its place in the table.
          // biome-ignore lint/suspicious/noArrayIndexKey: the rows are edited in place and never reordered.
          <fieldset key={index} className="report-revision">
            <legend>Row {index + 1}</legend>
            {revisionFields.map(({ field, label }) => (
              <Line key={field} label={label} value={row[field]} onChange={(value) => setRevision(index, { [field]: value })} />
            ))}
            <button
              type="button"
              className="setup-remove"
              onClick={() => set({ revisions: text.revisions.filter((_, i) => i !== index) })}
            >
              Remove row {index + 1}
            </button>
          </fieldset>
        ))}
        <div className="field-actions">
          <button
            type="button"
            disabled={text.revisions.length >= REPORT_ROWS_LIMIT}
            onClick={() => set({ revisions: [...text.revisions, emptyRevision()] })}
          >
            Add a revision
          </button>
        </div>
        {!printed.has("revisions") && <span className="field-hint">{off("revisions").trim()}</span>}
      </fieldset>
      <fieldset className="setup-bodies">
        <legend>Report text</legend>
        <LongText
          label="Scope and objective"
          hint={`What was analysed and why. Left out of the report while empty.${off("scope")}`}
          value={text.scope}
          onChange={(scope) => set({ scope })}
        >
          <div className="field-actions">
            <button
              type="button"
              disabled={withPrompts.length > REPORT_TEXT_LIMIT}
              title={
                withPrompts.length > REPORT_TEXT_LIMIT
                  ? `The prompts would take the scope past ${REPORT_TEXT_LIMIT} characters.`
                  : undefined
              }
              onClick={() => set({ scope: withPrompts })}
            >
              Insert the prompts
            </button>
          </div>
        </LongText>
        <LongText
          label="Your assumptions"
          hint={`Printed after the assumptions the report lists from the model.${off("assumptions")}`}
          value={text.assumptions}
          onChange={(assumptions) => set({ assumptions })}
        />
        <div className="field">
          <span>Codes and standards referenced</span>
          {text.codes.map((code, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list is edited in place and never reordered.
            <div key={index} className="report-code">
              <Line
                label={`Code ${index + 1}`}
                value={code}
                list={codesList}
                onChange={(value) => set({ codes: text.codes.map((c, i) => (i === index ? value : c)) })}
              />
              <button
                type="button"
                className="setup-remove"
                onClick={() => set({ codes: text.codes.filter((_, i) => i !== index) })}
              >
                Remove
              </button>
            </div>
          ))}
          <datalist id={codesList}>
            {CODE_SUGGESTIONS.map((code) => (
              <option key={code} value={code} />
            ))}
          </datalist>
          <div className="field-actions">
            <button
              type="button"
              disabled={text.codes.length >= REPORT_ROWS_LIMIT}
              onClick={() => set({ codes: [...text.codes, ""] })}
            >
              Add a code or standard
            </button>
          </div>
          <span className="field-hint">
            Listed for reference only: the report compares no result with them. Left out while none is named.
            {off("codes")}
          </span>
        </div>
        <LongText
          label="Conclusion"
          hint={`Printed as typed. Left out of the report while empty.${off("conclusion")}`}
          value={text.conclusion}
          onChange={(conclusion) => set({ conclusion })}
        />
      </fieldset>
    </>
  );
}
