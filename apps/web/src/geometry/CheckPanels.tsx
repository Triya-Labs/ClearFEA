// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare workspace's Inspect and Heal panels (M20.10a): Check geometry (SPEC 3.2, a row per
// check and a row per body, a click shows what a finding names, the actions of 3.2's table),
// Small features (4.5), Healing options (3.1: what the import took, and the options of the next
// upload) and Re-import with options (a heal step applied as a new preparation, previewed first,
// with before and after counts, and undone by going back to the preparation before; 3.8).
//
// What they read is the shown geometry's `topology.json`, the model as imported, which is what
// the viewer draws and what a new simulation is set up on (ADR-224 item 8).

import type { HealingOptions, JobView, PreparationView, PrepareJobResponse, PrepareResult, Topology } from "@clearfea/spec";
import { useEffect, useRef, useState } from "react";
import {
  fetchPreparationTopology,
  followPrepareJob,
  listPreparations,
  makeCurrent,
  prepare,
  prepareResultOf,
} from "../api/preparations";
import type { ApiResult } from "../api/request";
import { useMode } from "../commands/modes";
import { usePolling, waitChanged } from "../jobs/usePolling";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { preparationName } from "./preparations";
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
  return row.count === 0 ? "None" : String(row.count);
}

export function GeometryCheckPanel({
  topology,
  labels,
  onShow,
  onAction,
}: {
  topology: Topology;
  /** What each body is called. */
  labels: ReadonlyMap<number, string>;
  /** Shows a finding's bodies, faces and edges in the viewer. */
  onShow: (target: Target) => void;
  /** Takes one of a row's actions: a heal opens Re-import with options, Upload again the upload. */
  onAction: (action: CheckAction) => void;
}) {
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const rows = checkRows(topology);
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
  return (
    <section className="setup-panel geometry-check" aria-label="Check geometry">
      <h2 className="pane-title">Check geometry</h2>
      {block !== null ? (
        <p className="form-problem" role="alert">
          {block}
        </p>
      ) : (
        <p className="field-hint">
          No error: a simulation can be set up on this geometry.{" "}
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
      {(found || row.actions.length > 0 || (advanced && (row.note !== null || row.poles > 0))) && (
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
            {advanced && row.note !== null && <p className="field-hint">{row.note}</p>}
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

export function SmallFeaturesPanel({ topology, onShow }: { topology: Topology; onShow: (target: Target) => void }) {
  const units = useSizeUnits();
  const list = smallFeatures(topology);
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
                  <td>{feature.hint}</td>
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

function countsText(c: { bodies: number; faces: number; edges: number }): string {
  return `${plural(c.bodies, "body", "bodies")}, ${plural(c.faces, "face")}, ${plural(c.edges, "edge")}`;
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

const FINISHED: readonly JobView["status"][] = ["succeeded", "failed", "cancelled", "stopped_at_limit"];

/** What Re-import with options is doing: nothing yet, a preview or an apply on its way, or done. */
type Asked = { jobId: string; preview: boolean; options: HealingOptions } | null;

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
  onMade?: (preparationId: string) => void;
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
  const [asked, setAsked] = useState<Asked>(null);
  const [answer, setAnswer] = useState<PrepareJobResponse | null>(null);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The preparation that was current before an apply, to go back to (SPEC 3.2: every fix is undoable). */
  const [before, setBefore] = useState<PreparationView | null>(null);
  const [made, setMade] = useState<{ preparation: PreparationView | null; topology: Topology | null } | null>(null);
  const [wentBack, setWentBack] = useState(false);

  const check = <T,>(result: ApiResult<T>): T | null => {
    if (result.kind === "ok") {
      setProblem(undefined);
      return result.value;
    }
    if (result.kind === "signedOut") onSignedOut(result.problem);
    setProblem(result.problem);
    return null;
  };
  const checkRef = useRef(check);
  checkRef.current = check;

  const running = asked !== null && (answer === null || !FINISHED.includes(answer.job.status));
  usePolling(running ? asked.jobId : null, async (current) => {
    if (asked === null) return { changed: false };
    const result = await followPrepareJob(geometryId, asked.jobId);
    if (!current()) return { changed: false };
    const followed = checkRef.current(result);
    if (followed === null) return { changed: false };
    const changed = followed.job.status !== answer?.job.status || waitChanged(answer?.wait ?? null, followed.wait ?? null);
    setAnswer(followed);
    return { changed, retryAfter: followed.wait?.retryAfter };
  });

  const madeRef = useRef(onMade);
  madeRef.current = onMade;
  // Once an applied recipe has made its preparation, read its number and its own check.
  const madeId = answer !== null && !answer.preview ? answer.preparationId : null;
  useEffect(() => {
    if (madeId === null) return;
    let current = true;
    void Promise.all([listPreparations(geometryId), fetchPreparationTopology(geometryId, madeId)]).then(([list, own]) => {
      if (!current) return;
      const listed = checkRef.current(list);
      const read = checkRef.current(own);
      setMade({ preparation: listed?.preparations.find((p) => p.id === madeId) ?? null, topology: read });
      madeRef.current?.(madeId);
    });
    return () => {
      current = false;
    };
  }, [geometryId, madeId]);

  async function ask(preview: boolean) {
    setBusy(true);
    setAnswer(null);
    setMade(null);
    setWentBack(false);
    if (!preview) {
      const list = check(await listPreparations(geometryId));
      if (list === null) {
        setBusy(false);
        return;
      }
      setBefore(list.preparations.find((p) => p.current) ?? list.preparations[0] ?? null);
    }
    const queued = check(await prepare(geometryId, healRecipe(options), preview));
    setBusy(false);
    if (queued === null) return;
    setAsked({ jobId: queued.job.id, preview, options });
    setAnswer(queued);
  }

  async function goBack() {
    if (before === null) return;
    setBusy(true);
    const list = check(await makeCurrent(geometryId, before.id));
    setBusy(false);
    if (list !== null) {
      setWentBack(true);
      onCurrentChange?.();
    }
  }

  const result = answer === null ? null : prepareResultOf(answer);
  const status = answer?.job.status;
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
        <button type="button" disabled={busy || running} onClick={() => void ask(true)}>
          Preview
        </button>
        <button type="button" disabled={busy || running} onClick={() => void ask(false)}>
          Apply
        </button>
      </div>
      {running && (
        <p className="field-hint" role="status">
          {asked?.preview ? "Previewing" : "Applying"} the healing options…
        </p>
      )}
      <MachineStartNote wait={running ? (answer?.wait ?? null) : null} />
      {status !== undefined && FINISHED.includes(status) && status !== "succeeded" && (
        <p className="form-problem" role="alert">
          {answer?.job.failureMessage ?? "The healing options could not be applied."}
        </p>
      )}
      {result !== null && asked !== null && (
        <Outcome
          result={result}
          preview={asked.preview}
          imported={{ bodies: topology.bodies.length, faces: topology.faces.length, edges: topology.edges?.length ?? 0 }}
          // A step's removed entities carry the tags of the file as read; they are the viewer's
          // only when the import itself took no healing.
          onShow={healingOn(imported) ? null : onShow}
        />
      )}
      {made !== null && (
        <MadePreparation
          preparation={made.preparation}
          topology={made.topology}
          before={before}
          wentBack={wentBack}
          busy={busy}
          onGoBack={() => void goBack()}
        />
      )}
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function Outcome({
  result,
  preview,
  imported,
  onShow,
}: {
  result: PrepareResult;
  preview: boolean;
  /** The model as imported, counted when the step itself gives no counts from before it. */
  imported: { bodies: number; faces: number; edges: number };
  onShow: ((target: Target) => void) | null;
}) {
  const step = result.steps[0];
  const removed = step?.removed;
  const target = removed === undefined ? null : { bodies: removed.bodies, faces: removed.faces, edges: removed.edges };
  return (
    <section className="reimport-outcome" aria-label={preview ? "Preview" : "Applied"}>
      <h3 className="pane-subtitle">{preview ? "Preview" : "Applied"}</h3>
      {step !== undefined && step.status === "failed" && (
        <p className="form-problem" role="alert">
          {step.message}
        </p>
      )}
      <dl className="geometry-facts">
        <dt>Before</dt>
        <dd>{countsText(step?.before ?? imported)}</dd>
        <dt>After</dt>
        <dd>{countsText(result)}</dd>
      </dl>
      {target !== null && showable(target) && (
        <p className="field-hint">
          {preview ? "Would take away or replace" : "Took away or replaced"}:{" "}
          {countsText({ bodies: target.bodies.length, faces: target.faces.length, edges: target.edges.length })}.{" "}
          {onShow !== null && (
            <button type="button" className="link-button" onClick={() => onShow(target)}>
              Show
            </button>
          )}
        </p>
      )}
    </section>
  );
}

function MadePreparation({
  preparation,
  topology,
  before,
  wentBack,
  busy,
  onGoBack,
}: {
  preparation: PreparationView | null;
  topology: Topology | null;
  before: PreparationView | null;
  wentBack: boolean;
  busy: boolean;
  onGoBack: () => void;
}) {
  const rows = topology === null ? null : checkRows(topology);
  const found = rows?.filter((row) => row.count > 0 && row.kind !== "tolerance") ?? [];
  const block = topology === null ? null : simulationBlock(topology);
  return (
    <section className="reimport-outcome" aria-label="New preparation">
      <h3 className="pane-subtitle">{preparation === null ? "New preparation" : preparationName(preparation)}</h3>
      {rows !== null && (
        <p className="field-hint">
          Its check:{" "}
          {found.length === 0
            ? "nothing found."
            : `${found.map((row) => `${row.name.toLowerCase()} ${row.count}`).join(", ")}.`}
          {block !== null && " An error is still there."}
        </p>
      )}
      <p className="field-hint">
        New simulations are still set up on the model as imported. Each simulation set up on this geometry opens its mapping
        report, which moves it to this preparation when accepted.
      </p>
      {before !== null &&
        (wentBack ? (
          <p className="field-hint" role="status">
            {preparationName(before)} is current again.
          </p>
        ) : (
          <div className="field-actions">
            <button type="button" disabled={busy} onClick={onGoBack}>
              Go back to {preparationName(before)}
            </button>
          </div>
        ))}
    </section>
  );
}
