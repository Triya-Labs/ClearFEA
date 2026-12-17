// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare workspace's Inspect and Heal panels (M20.10a): Check geometry (SPEC 3.2, a row per
// check and a row per body, a click shows what a finding names, the actions of 3.2's table),
// Small features (4.5), Healing options (3.1: what the import took, and the options of the next
// upload) and Re-import with options (a heal step applied as a new preparation, previewed first,
// with before and after counts, and undone by going back to the preparation before; 3.8).
//
// What they read is the shown geometry's `topology.json`, the model as imported, which is what
// the viewer draws and what a new simulation is set up on (ADR-224 item 8).

import type { HealingOptions, Topology } from "@clearfea/spec";
import { useEffect, useState } from "react";
import { useMode } from "../commands/modes";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { type AppliedStep, countsText, MadePreparation, StepOutcome, usePrepareJob } from "./PrepareJob";
import { featureActions, type StepPreset } from "./prepSteps";
import { SeverityIcon } from "../layout/Dock";
import { short, type SizeUnits, useSizeUnits } from "../units/sizes";
import {
  type BodyRowView,
  bodyRows,
  CHECK_NAMES,
  type CheckAction,
  type CheckQuantity,
  type CheckRowView,
  checkRows,
  FEATURE_QUANTITY,
  HEALING_OPTIONS,
  healingOn,
  healingText,
  healRecipe,
  leftOutNote,
  NO_HEALING,
  type Severity,
  showable,
  simulationBlock,
  smallFeatures,
  surfacesOnly,
  type Target,
  withPreset,
} from "./check";

const SEVERITY_NAMES: Record<Severity, string> = { error: "Error", warning: "Warning", info: "Information" };

/** A threshold or measured value in the project's units. */
function quantityText(value: number | null, quantity: CheckQuantity | "volume" | "ratio", units: SizeUnits): string {
  if (value === null || quantity === null) return "";
  if (quantity === "length") return units.length(value);
  if (quantity === "area") return units.area(value);
  if (quantity === "volume") return units.volume(value);
  if (quantity === "fraction") return `${short(value * 100)} %`;
  return short(value);
}

/** How many findings a row has, or why it has no number. */
function findingsText(row: CheckRowView): string {
  if (row.status === "not_applicable") return "Not applicable";
  if (row.kind === "tolerance") return "";
  // Faces in no solid the model leaves out, with nothing to block on (M20.38, M20.22).
  if (row.kind === "open_sheet" && row.count === 0 && row.note !== null) return "Left out";
  return row.count === 0 ? "None" : String(row.count);
}

export function GeometryCheckPanel({
  topology,
  labels,
  current = null,
  onShow,
  onAction,
}: {
  topology: Topology;
  /**
   * The preparation new simulations are set up on, when it is not the model shown here (the
   * geometry's current one, M20.22), with why its own check stops a simulation and whether it
   * leaves the file's loose faces out, or null.
   */
  current?: { name: string; shown: string; block: string | null; leavesLoose: boolean } | null;
  /** What each body is called. */
  labels: ReadonlyMap<number, string>;
  /** Shows a finding's bodies, faces and edges in the viewer. */
  onShow: (target: Target) => void;
  /** Takes one of a row's actions: a heal opens Re-import with options, Upload again the upload. */
  onAction: (action: CheckAction) => void;
}) {
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const rows = checkRows(topology, current?.leavesLoose ? current.name : null);
  if (rows === null) {
    return (
      <section className="setup-panel geometry-check" aria-label="Check geometry">
        <h2 className="pane-title">Check geometry</h2>
        <p className="field-hint">
          This geometry was imported before the workbench checked geometry. Upload the file again to check it.
        </p>
      </section>
    );
  }
  const block = simulationBlock(topology, true);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const row of rows) counts[row.severity] += row.kind === "tolerance" ? 0 : row.count;
  const bodies = bodyRows(topology, rows);
  const leftOut = leftOutNote(rows);
  return (
    <section className="setup-panel geometry-check" aria-label="Check geometry">
      <h2 className="pane-title">Check geometry</h2>
      {current !== null && (
        <p className={current.block === null ? "field-hint" : "form-problem"} role="status" data-current-check="">
          {current.block === null
            ? `New simulations are set up on ${current.name}, the current preparation, whose check finds no error: a simulation can be set up on it. The rows below check ${current.shown}.`
            : `New simulations are set up on ${current.name}, the current preparation. ${current.block} The rows below check ${current.shown}.`}
        </p>
      )}
      {current !== null ? null : block !== null ? (
        <p className="form-problem" role="alert">
          {block}
        </p>
      ) : (
        <p className="field-hint">
          No error: a simulation can be set up on this geometry.{" "}
          {leftOut !== null && "Faces of the file in no solid are left out of the model, as the open sheet's row says. "}
          {counts.warning + counts.info === 0
            ? "Nothing else was found."
            : `${plural(counts.warning, "warning")} and ${plural(counts.info, "note")} below are worth a look before meshing.`}
        </p>
      )}
      <table className="check-table" aria-label="Checks">
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Severity</span>
            </th>
            <th scope="col">Check</th>
            <th scope="col">Found</th>
            {advanced && <th scope="col">Threshold</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <CheckRowLine key={row.kind} row={row} units={units} advanced={advanced} onShow={onShow} onAction={onAction} />
          ))}
        </tbody>
      </table>
      <h3 className="pane-subtitle">By body</h3>
      <table className="check-table" aria-label="Bodies checked">
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Severity</span>
            </th>
            <th scope="col">Body</th>
            <th scope="col">Found</th>
          </tr>
        </thead>
        <tbody>
          {bodies.map((body) => (
            <BodyLine key={body.tag} body={body} label={labels.get(body.tag) ?? `Body ${body.tag}`} onShow={onShow} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

function CheckRowLine({
  row,
  units,
  advanced,
  onShow,
  onAction,
}: {
  row: CheckRowView;
  units: SizeUnits;
  advanced: boolean;
  onShow: (target: Target) => void;
  onAction: (action: CheckAction) => void;
}) {
  const found = row.count > 0 && row.kind !== "tolerance";
  const value = row.kind === "tolerance" ? quantityText(row.value, "length", units) : null;
  return (
    <>
      <tr className={`check-row${found ? ` check-row-${row.severity}` : ""}`} data-check={row.kind}>
        <td>
          {found ? (
            <>
              <SeverityIcon severity={row.severity} />
              <span className="visually-hidden">{SEVERITY_NAMES[row.severity]}</span>
            </>
          ) : null}
        </td>
        <th scope="row">
          {row.name}
          {row.blocks && <span className="check-blocks"> blocks a simulation</span>}
        </th>
        <td>{value ?? findingsText(row)}</td>
        {advanced && <td className="check-threshold">{quantityText(row.threshold, row.quantity, units)}</td>}
      </tr>
      {(found || row.actions.length > 0 || ((advanced || row.kind === "open_sheet") && row.note !== null) || (advanced && row.poles > 0)) && (
        <tr className="check-detail" data-check-detail={row.kind}>
          <td />
          <td colSpan={advanced ? 3 : 2}>
            {found && (
              <ul className="check-items">
                {row.items.map((item, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; their order is the report's.
                  <li key={i}>
                    <span>{item.text}</span>
                    {showable(item.target) && (
                      <button type="button" className="link-button" onClick={() => onShow(item.target)}>
                        Show
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {advanced && row.poles > 0 && (
              <p className="field-hint">
                {plural(row.poles, "edge")} of no length where a round face closes in a point {row.poles === 1 ? "is" : "are"} left
                out: there is nothing to fix there.
              </p>
            )}
            {(advanced || row.kind === "open_sheet") && row.note !== null && <p className="field-hint">{row.note}</p>}
            {row.actions.length > 0 && (
              <div className="check-actions">
                {row.actions.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    disabled={action.kind === "unavailable"}
                    title={action.kind === "unavailable" ? action.reason : undefined}
                    onClick={() => onAction(action)}
                  >
                    {action.label}
                  </button>
                ))}
                {row.actions
                  .filter((action): action is Extract<CheckAction, { kind: "unavailable" }> => action.kind === "unavailable")
                  .map((action) => (
                    <span key={action.label} className="field-hint">
                      {action.reason}
                    </span>
                  ))}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function BodyLine({ body, label, onShow }: { body: BodyRowView; label: string; onShow: (target: Target) => void }) {
  return (
    <tr className={`check-row${body.worst === null ? "" : ` check-row-${body.worst}`}`} data-body={body.tag}>
      <td>
        {body.worst !== null && (
          <>
            <SeverityIcon severity={body.worst} />
            <span className="visually-hidden">{SEVERITY_NAMES[body.worst]}</span>
          </>
        )}
      </td>
      <th scope="row">
        <button type="button" className="link-button" title={`Show ${label}`} onClick={() => onShow({ bodies: [body.tag], faces: [], edges: [] })}>
          {label}
        </button>
      </th>
      <td>{body.checks.length === 0 ? "Nothing found" : body.checks.map((kind) => CHECK_NAMES[kind]).join(", ")}</td>
    </tr>
  );
}

/**
 * The small-feature list of SPEC 4.5, each with its hint and, in Advanced mode, the steps that deal
 * with it in one click (M20.10i): Merge faces or Defeature for a small or sliver face, Collapse edges
 * for a short edge, each opened with its width, length or face filled in.
 */
export function SmallFeaturesPanel({
  topology,
  onShow,
  onAction,
}: {
  topology: Topology;
  onShow: (target: Target) => void;
  /** Opens the step a row's action names, filled in. */
  onAction?: (preset: StepPreset) => void;
}) {
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const list = smallFeatures(topology);
  const acts = advanced && onAction !== undefined;
  return (
    <section className="setup-panel" aria-label="Small features">
      <h2 className="pane-title">Small features</h2>
      {list === null ? (
        <p className="field-hint">
          This geometry was imported before the workbench listed small features. Upload the file again to list them.
        </p>
      ) : list.features.length === 0 ? (
        <p className="field-hint">No small feature: no edge, face or body is small enough to force tiny elements.</p>
      ) : (
        <>
          <p className="field-hint">
            Each forces small elements around it. Merge or remove what does not matter to the result, or accept it: a small
            feature does not stop a simulation. Press a row to see it in the viewer.
            {acts
              ? " Merge, Collapse and Remove open the step with its width, length or face filled in, to preview before it is applied."
              : " In Advanced mode each row offers Merge faces, Collapse edges or Defeature."}
          </p>
          <table className="check-table" aria-label="Small features">
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Size</th>
                <th scope="col">Threshold</th>
                <th scope="col">What to try</th>
              </tr>
            </thead>
            <tbody>
              {list.features.map((feature) => (
                <tr key={`${feature.kind}-${feature.tag}`} className="check-row" data-feature={`${feature.kind}-${feature.tag}`}>
                  <th scope="row">
                    <button type="button" className="link-button" onClick={() => onShow(feature.target)}>
                      {feature.name} {feature.tag}
                    </button>
                  </th>
                  <td>{quantityText(feature.value, FEATURE_QUANTITY[feature.kind], units)}</td>
                  <td>{quantityText(feature.threshold, FEATURE_QUANTITY[feature.kind], units)}</td>
                  <td>
                    {feature.hint}
                    {acts &&
                      featureActions(feature, topology).map((action) => (
                        <button
                          key={action.name}
                          type="button"
                          className="link-button"
                          onClick={() => onAction(action.preset)}
                          aria-label={`${action.name} ${feature.name.toLowerCase()} ${feature.tag}`}
                        >
                          {action.name}
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {list !== null && list.poles > 0 && (
        <p className="field-hint">
          {plural(list.poles, "edge")} of no length, where a round face closes in a point, {list.poles === 1 ? "is" : "are"} left
          out: there is nothing to fix there.
        </p>
      )}
    </section>
  );
}

/** The healing options as checkboxes; sewing and making solids are greyed where they cannot act. */
function HealingFields({
  options,
  onChange,
  surfaces,
  legend,
}: {
  options: HealingOptions;
  onChange: (next: HealingOptions) => void;
  /** Whether the file is made only of surfaces; null for a file not chosen yet. */
  surfaces: boolean | null;
  legend: string;
}) {
  return (
    <fieldset className="healing-options">
      <legend>{legend}</legend>
      {HEALING_OPTIONS.map(({ key, name, hint }) => {
        const sewing = key === "sewFaces" || key === "makeSolids";
        return (
          <label key={key} className="checkbox" title={hint}>
            <input
              type="checkbox"
              checked={options[key]}
              onChange={(event) => onChange({ ...options, [key]: event.target.checked })}
            />
            <span>
              {name}
              {sewing && surfaces === false && <span className="field-hint"> (acts only on a file made only of surfaces)</span>}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

export function HealingOptionsPanel({
  topology,
  next,
  onNextChange,
  onUpload,
  onReimport,
}: {
  /** The shown geometry's model as imported; null when there is none yet. */
  topology: Topology | null;
  /** The options the next upload takes (SPEC 3.1: chosen per import, all off by default). */
  next: HealingOptions;
  onNextChange: (next: HealingOptions) => void;
  /** Opens the upload, which takes `next`. */
  onUpload: () => void;
  /** Opens Re-import with options for the shown geometry; null when it cannot be re-imported. */
  onReimport: (() => void) | null;
}) {
  const healing = topology?.healing;
  return (
    <section className="setup-panel" aria-label="Healing options">
      <h2 className="pane-title">Healing options</h2>
      <p className="field-hint">
        OpenCASCADE's healing as Gmsh names it, chosen for each import and all off unless chosen. Sewing and making solids act
        only on a file made only of surfaces, so touching solid bodies are never merged.
      </p>
      {topology !== null && (
        <>
          <h3 className="pane-subtitle">This geometry's import</h3>
          {healing === undefined ? (
            <p className="field-hint">This geometry was imported before healing options were recorded.</p>
          ) : (
            <dl className="geometry-facts" aria-label="This geometry's import">
              <dt>Options</dt>
              <dd>{healingText(healing.options)}</dd>
              <dt>Read from the file</dt>
              <dd>{countsText(healing.before)}</dd>
              <dt>As imported</dt>
              <dd>{countsText(healing.after)}</dd>
            </dl>
          )}
          {onReimport !== null && (
            <div className="field-actions">
              <button type="button" onClick={onReimport}>
                Re-import with options
              </button>
            </div>
          )}
        </>
      )}
      <h3 className="pane-subtitle">The next upload</h3>
      <HealingFields options={next} onChange={onNextChange} surfaces={null} legend="Healing options of the next upload" />
      <div className="field-actions">
        <button type="button" onClick={onUpload}>
          {healingOn(next) ? "Upload a STEP file with these options" : "Upload a STEP file"}
        </button>
      </div>
    </section>
  );
}

export function ReimportPanel({
  geometryId,
  topology,
  preset,
  onShow,
  onSignedOut,
  onMade,
  onCurrentChange,
}: {
  geometryId: string;
  topology: Topology;
  /** Options a check row's action turns on (Heal, Drop small edges, …), over the import's own. */
  preset: Partial<HealingOptions>;
  onShow: (target: Target) => void;
  onSignedOut: (problem: string) => void;
  /** An applied heal made this preparation (M20.10b): the workbench lists it and opens its mapping reports. */
  onMade?: (preparationId: string, applied: AppliedStep) => void;
  /** Going back made another preparation current (M20.10b): the tree and the history read it again. */
  onCurrentChange?: () => void;
}) {
  const imported = topology.healing?.options ?? NO_HEALING;
  const [options, setOptions] = useState(() => withPreset(imported, preset));
  const presetKey = JSON.stringify(preset);
  const importedKey = JSON.stringify(imported);
  // A new preset (another row's action) starts from the import's options again.
  useEffect(() => {
    setOptions(withPreset(JSON.parse(importedKey) as HealingOptions, JSON.parse(presetKey) as Partial<HealingOptions>));
  }, [presetKey, importedKey]);
  const counted = { bodies: topology.bodies.length, faces: topology.faces.length, edges: topology.edges?.length ?? 0 };
  const job = usePrepareJob(geometryId, { onSignedOut, onMade, onCurrentChange, imported: counted });
  const { asked, result, running, busy } = job;
  const surfaces = surfacesOnly(topology);
  return (
    <section className="setup-panel" aria-label="Re-import with options">
      <h2 className="pane-title">Re-import with options</h2>
      <p className="field-hint">
        Reads this geometry's file again with the healing options below and keeps the result as a new preparation; the model as
        imported is kept, and you can go back to it. Preview first to see what the options would change.
      </p>
      <HealingFields
        options={options}
        onChange={setOptions}
        surfaces={topology.healing === undefined ? null : surfaces}
        legend="Healing options"
      />
      <p className="field-hint">
        {healingOn(imported) ? `The import used: ${healingText(imported)}.` : "The import used no healing options."}
      </p>
      <div className="field-actions">
        <button type="button" disabled={busy || running} onClick={() => void job.ask(healRecipe(options), true)}>
          Preview
        </button>
        <button type="button" disabled={busy || running} onClick={() => void job.ask(healRecipe(options), false)}>
          Apply
        </button>
      </div>
      {running && (
        <p className="field-hint" role="status">
          {asked?.preview ? "Previewing" : "Applying"} the healing options…
        </p>
      )}
      <MachineStartNote wait={running ? (job.answer?.wait ?? null) : null} />
      {job.failed && (
        <p className="form-problem" role="alert">
          {job.answer?.job.failureMessage ?? "The healing options could not be applied."}
        </p>
      )}
      {result !== null && asked !== null && (
        <StepOutcome
          result={result}
          preview={asked.preview}
          imported={counted}
          // A step's removed entities carry the tags of the file as read; they are the viewer's
          // only when the import itself took no healing.
          onShow={healingOn(imported) ? null : onShow}
        />
      )}
      {job.made !== null && (
        <MadePreparation
          preparation={job.made.preparation}
          topology={job.made.topology}
          before={job.before}
          wentBack={job.wentBack}
          busy={busy}
          onGoBack={() => void job.goBack()}
        />
      )}
      {job.problem && (
        <p className="form-problem" role="alert">
          {job.problem}
        </p>
      )}
    </section>
  );
}
