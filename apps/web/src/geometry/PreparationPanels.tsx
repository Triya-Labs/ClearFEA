// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare workspace's preparation panels (M20.10b, SPEC 3.8 rules 6 and 8, 3.4 rules 3 and 6,
// 13.3 Geometry / Prepare: Preparations; ADR-210 reading 2, ADR-233):
//
// - Preparations, the history: each preparation of the shown geometry, first to last, with its
//   steps, its counts and the simulations set up on it; any one can be made current again;
// - one preparation, opened from its row in the tree: its name (F2 renames it), its steps, and
//   going back to it;
// - the mapping report, as a dialog beside the viewer: what a newer preparation does to the open
//   simulation's references, in three groups (Ambiguous, Unmatched, Matched), each shown in the
//   viewer on the new preparation by a click; an ambiguous item needs a choice; Accept moves the
//   simulation, Keep where it is leaves it, and Decide later leaves the report open, so the
//   Geometry node keeps its "outdated" mark.

import type { AcceptMappingResponse, MappingItem, MappingReportView, PrepareResult, SimulationSpec, Topology } from "@clearfea/spec";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { acceptMappingReport, keepMappingReport, readMappingReport } from "../api/mappings";
import { fetchPreparationTopology } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { useOwnSettings } from "../layout/SettingsPanel";
import { utc } from "../setup/RunPanel";
import { StepOutcome } from "./PrepareJob";
import { carriedAcrossScale, type CarriedSetup } from "./prepSteps";
import {
  acceptChoices,
  type Choices,
  entitiesText,
  GROUP_HINTS,
  GROUP_NAMES,
  type HistoryRow,
  itemTarget,
  itemTitle,
  type MappingGroup,
  matchedText,
  reportGroups,
  selectionScopes,
  unanswered,
} from "./preparations";
import { heldProps, useHeld } from "../session/held";

/** What a click on an item shows in the viewer, on the new preparation. */
export interface Highlight {
  faces: number[];
  edges: number[];
}

/** The step whose apply opened a mapping report, as the report shows it (M20.28). */
export interface AppliedInReport {
  result: PrepareResult | null;
  /** The model before the step, counted (StepOutcome's `imported`). */
  imported: { bodies: number; faces: number; edges: number };
  /** What each body of the model before the step is called (M20.53: the volume each changed). */
  labels?: ReadonlyMap<number, string>;
  /** The name of the preparation current before the apply; null when there is none to go back to. */
  before: string | null;
  /** Makes that preparation current again. */
  onGoBack: () => Promise<ApiResult<unknown>>;
  /** It is current and the report kept: the workbench moves on. */
  onWentBack: () => void;
}

function useProblem(onSignedOut: (problem: string) => void) {
  const [problem, setProblem] = useState<string>();
  const check = <T,>(result: ApiResult<T>): T | null => {
    if (result.kind === "ok") {
      setProblem(undefined);
      return result.value;
    }
    if (result.kind === "signedOut") onSignedOut(result.problem);
    setProblem(result.problem);
    return null;
  };
  return { problem, check };
}

function counts(row: Pick<HistoryRow, "bodies" | "faces">): string {
  if (row.bodies === null || row.faces === null) return "";
  return `${row.bodies} ${row.bodies === 1 ? "body" : "bodies"}, ${row.faces} ${row.faces === 1 ? "face" : "faces"}`;
}

/** The history (SPEC 3.8 rule 8): every preparation of the geometry, and going back to any one. */
export function PreparationsPanel({
  geometryName,
  rows,
  busy,
  problem,
  readOnly = false,
  onOpen,
  onMakeCurrent,
}: {
  geometryName: string;
  rows: readonly HistoryRow[];
  busy: boolean;
  problem?: string;
  readOnly?: boolean;
  onOpen: (id: string) => void;
  onMakeCurrent: (id: string) => void;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  return (
    <section className="setup-panel preparations" aria-label="Preparations">
      <h2 className="pane-title">Preparations</h2>
      <p className="field-hint">
        How {geometryName} was prepared, first to last. A preparation is never changed: each step applied makes a new one, and
        the ones before it stay. Going back to one makes it current again; no simulation moves with it, since a simulation
        moves only when you accept its mapping report.
      </p>
      {rows.length === 0 ? (
        <p className="field-hint">The preparations are loading.</p>
      ) : (
        <ol className="preparation-list">
          {rows.map((row) => (
            <li key={row.id} className={`preparation-row${row.current ? " preparation-current" : ""}`} data-preparation={row.number}>
              <div className="preparation-head">
                <button type="button" className="link-button preparation-name" onClick={() => onOpen(row.id)}>
                  {row.name}
                </button>
                {row.current && <span className="tree-badge">current</span>}
              </div>
              {row.renamed && <p className="field-hint preparation-numbered">{row.numbered}</p>}
              <ul className="check-items">
                {row.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
              <p className="field-hint">
                {[counts(row), row.simulations.length === 0 ? "no simulation set up on it" : `set up on it: ${row.simulations.join(", ")}`]
                  .filter((part) => part !== "")
                  .join("; ")}
              </p>
              {!row.current && !readOnly && (
                <div className="field-actions">
                  <button type="button" {...heldProps(held, busy)} onClick={() => onMakeCurrent(row.id)}>
                    Go back to {row.name}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** One preparation (its row in the tree): its name, which F2 changes, its steps and going back to it. */
export function PreparationPanel({
  row,
  busy,
  problem,
  readOnly = false,
  review,
  onRename,
  onMakeCurrent,
  onHistory,
}: {
  row: HistoryRow;
  busy: boolean;
  problem?: string;
  readOnly?: boolean;
  /** The open simulation's report to this preparation, still open: its button opens the dialog. */
  review: { simulation: string; onOpen: () => void } | null;
  /** Names it; null calls it by its number and last step again. */
  onRename: (name: string | null) => void;
  onMakeCurrent: () => void;
  onHistory: () => void;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const own = row.renamed ? row.name : "";
  const [name, setName] = useState(own);
  useEffect(() => setName(own), [own]);
  // The panel's contract (M19.12b): Enter renames, Esc puts the name back, and moving to another
  // node renames with the name typed.
  const unsaved = !readOnly && name.trim() !== own;
  const discarded = useRef(false);
  const latest = useRef({ unsaved, rename: () => {} });
  latest.current = { unsaved, rename: () => onRename(name.trim() === "" ? null : name.trim()) };
  useOwnSettings({ unsaved, save: () => latest.current.rename(), discard: () => {
    discarded.current = true;
    setName(own);
  } });
  useEffect(
    () => () => {
      if (latest.current.unsaved && !discarded.current) latest.current.rename();
    },
    [],
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    latest.current.rename();
  }
  return (
    <section className="setup-panel" aria-label="Preparation">
      <h2 className="pane-title">{row.name}</h2>
      <form onSubmit={submit}>
        <label className="field">
          Name
          <input
            type="text"
            value={name}
            maxLength={100}
            data-rename=""
            placeholder={row.numbered}
            {...heldProps(held, readOnly)}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="field-hint">Left empty, it is called by its number and its last step: {row.numbered}.</p>
        {!readOnly && (
          <button type="submit" {...heldProps(held, busy || !unsaved)}>
            Rename
          </button>
        )}
      </form>
      <h3 className="pane-subtitle">Steps</h3>
      <ul className="check-items">
        {row.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      <dl className="geometry-facts">
        <dt>Model</dt>
        <dd>{counts(row) || "…"}</dd>
        <dt>Made</dt>
        <dd>{utc(row.createdAt)}</dd>
        <dt>Set up on it</dt>
        <dd>{row.simulations.length === 0 ? "No simulation" : row.simulations.join(", ")}</dd>
      </dl>
      {review !== null && (
        <div className="preparation-review" role="status">
          <p className="field-hint">
            {review.simulation} is set up on an older preparation, and its mapping report to this one is open.
          </p>
          <button type="button" onClick={review.onOpen}>
            Open the mapping report
          </button>
        </div>
      )}
      <div className="field-actions">
        {row.current ? (
          <p className="field-hint">This is the geometry's current preparation.</p>
        ) : (
          !readOnly && (
            <button type="button" {...heldProps(held, busy)} onClick={onMakeCurrent}>
              Go back to this preparation
            </button>
          )
        )}
        <button type="button" className="link-button" onClick={onHistory}>
          All preparations
        </button>
      </div>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

const GROUPS: readonly MappingGroup[] = ["ambiguous", "unmatched", "matched"];

/** The matched group is folded away when it is long: what needs the user comes first. */
const MATCHED_OPEN_UP_TO = 12;

/**
 * The mapping report of one simulation to a newer preparation (SPEC 3.4 rule 3, 3.8 rule 6), as a
 * dialog beside the viewer, which shows the new preparation while it is open.
 */
export function MappingReportPanel({
  simulationId,
  simulationName,
  spec,
  geometryId,
  summary,
  fromName,
  toName,
  onHighlight,
  onAccepted,
  onKept,
  onLater,
  onSignedOut,
  applied = null,
  scale = 1,
}: {
  simulationId: string;
  simulationName: string;
  /** The simulation's stored setup, for what each saved selection scopes. */
  spec: SimulationSpec;
  geometryId: string;
  summary: MappingReportView;
  fromName: string;
  toName: string;
  onHighlight: (target: Highlight) => void;
  onAccepted: (answer: AcceptMappingResponse) => void;
  onKept: () => void;
  onLater: () => void;
  onSignedOut: (problem: string) => void;
  /**
   * The step whose apply opened this report (M20.28): its outcome is shown on top, and Go back makes
   * the preparation current before it current again and keeps the simulation where it is.
   */
  applied?: AppliedInReport | null;
  /**
   * The factor the new preparation's scale steps multiply the model by against the simulation's
   * preparation (ADR-306), 1 for none: the report then lists the setup's places and sizes, which
   * accepting scales with the model, and what it keeps as typed (`carriedAcrossScale`, ADR-311).
   */
  scale?: number;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const [report, setReport] = useState<MappingReportView | null>(null);
  const [topology, setTopology] = useState<Topology | null>(null);
  const [choices, setChoices] = useState<Choices>(new Map());
  const [busy, setBusy] = useState(false);
  const [reads, setReads] = useState(0);
  const [shown, setShown] = useState<string | null>(null);
  const { problem, check } = useProblem(onSignedOut);
  const checkRef = useRef(check);
  checkRef.current = check;

  useEffect(() => {
    void reads;
    let current = true;
    setReport(null);
    void Promise.all([readMappingReport(simulationId, summary.id), fetchPreparationTopology(geometryId, summary.toPreparationId)]).then(
      ([read, own]) => {
        if (!current) return;
        const answer = checkRef.current(read);
        setReport(answer?.report ?? null);
        setTopology(own.kind === "ok" ? own.value : null);
        setChoices(new Map());
      },
    );
    return () => {
      current = false;
    };
  }, [simulationId, summary.id, summary.toPreparationId, geometryId, reads]);

  const items = report?.items ?? [];
  const groups = reportGroups(items);
  const waiting = unanswered(items, choices);
  const open = report?.status === "open";

  function show(item: MappingItem, choice?: number | null) {
    setShown(item.key);
    onHighlight(itemTarget(item, topology, choice));
  }

  function choose(item: MappingItem, tag: number | null) {
    setChoices((was) => new Map(was).set(item.key, tag));
    show(item, tag);
  }

  async function accept() {
    if (report === null || report.basis === null) return;
    setBusy(true);
    const answer = check(await acceptMappingReport(simulationId, report.id, { basis: report.basis, choices: acceptChoices(items, choices) }));
    setBusy(false);
    if (answer !== null) onAccepted(answer);
  }

  async function keep() {
    if (report === null) return;
    setBusy(true);
    const answer = check(await keepMappingReport(simulationId, report.id));
    setBusy(false);
    if (answer !== null) onKept();
  }

  // Going back: the earlier preparation is made current first, so a refusal changes nothing; then
  // the report is kept, which leaves the simulation where it is.
  const [backProblem, setBackProblem] = useState<string>();
  async function goBack() {
    if (report === null || applied === null || applied.before === null) return;
    setBusy(true);
    const current = await applied.onGoBack();
    if (current.kind !== "ok") {
      if (current.kind === "signedOut") onSignedOut(current.problem);
      setBackProblem(current.problem);
      setBusy(false);
      return;
    }
    setBackProblem(undefined);
    const answer = check(await keepMappingReport(simulationId, report.id));
    setBusy(false);
    if (answer !== null) applied.onWentBack();
  }

  const row = (item: MappingItem) => {
    const { what, was } = itemTitle(item);
    const scopes = selectionScopes(spec, item);
    const chosen = choices.get(item.key);
    return (
      <li key={item.key} className={`mapping-item${shown === item.key ? " mapping-item-shown" : ""}`} data-item={item.key}>
        <div className="mapping-item-head">
          <span>
            <strong>{what}</strong> · was {was}
          </span>
          {item.status !== "unmatched" && item.tag !== null && (item.status === "matched" ? item.tags.length > 0 : item.candidates.length > 0) && (
            <button type="button" className="link-button" title={`Show ${what} on the new preparation`} onClick={() => show(item, chosen)}>
              Show
            </button>
          )}
        </div>
        {scopes.length > 0 && <p className="field-hint">Scopes {scopes.join(", ")}, which follow it.</p>}
        {item.status === "matched" && <p className="field-hint">{matchedText(item)}.</p>}
        {item.status === "unmatched" && <p className="field-hint">Left out: not found in the new preparation.</p>}
        {item.note !== undefined && <p className="field-hint mapping-note">{item.note}</p>}
        {item.status === "ambiguous" && (
          <fieldset className="mapping-choice" {...heldProps(held, !open || busy)}>
            <legend className="visually-hidden">Where {what} goes</legend>
            {item.candidates.map((tag) => (
              <label key={tag} className="checkbox">
                <input type="radio" name={item.key} checked={chosen === tag} onChange={() => choose(item, tag)} />
                {entitiesText(item.entity, [tag])}
              </label>
            ))}
            <label className="checkbox">
              <input type="radio" name={item.key} checked={chosen === null} onChange={() => choose(item, null)} />
              Leave it out
            </label>
          </fieldset>
        )}
      </li>
    );
  };

  return (
    <section className="setup-panel mapping-report" role="dialog" aria-modal="false" aria-label="Mapping report">
      <h2 className="pane-title">Mapping report</h2>
      {applied !== null && (
        <div className="mapping-applied">
          {applied.result !== null && (
            // The step's removed entities carry the tags of the model before it, not of the new
            // preparation the viewer shows while the report is read: no Show here.
            <StepOutcome
              result={applied.result}
              preview={false}
              imported={applied.imported}
              onShow={null}
              bodyLabel={(tag) => applied.labels?.get(tag) ?? `Body ${tag}`}
            />
          )}
          {applied.before !== null && report?.status === "open" && (
            <>
              <p className="field-hint">
                Go back makes {applied.before} current again and keeps {simulationName} on {fromName}.
              </p>
              <div className="field-actions">
                <button type="button" {...heldProps(held, busy)} onClick={() => void goBack()}>
                  Go back to {applied.before}
                </button>
              </div>
              {backProblem && (
                <p className="form-problem" role="alert">
                  {backProblem}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <p className="field-hint">
        {simulationName} is set up on {fromName}. {toName} is newer: this is where each of its references would go there. Nothing
        moves until you accept. The viewer shows {toName}; Show marks an item on it.
      </p>
      {Math.abs(scale - 1) > 1e-9 && (
        <ScaledSetup
          scale={scale}
          toName={toName}
          fromName={fromName}
          carried={carriedAcrossScale(spec, scale)}
          redetected={spec.bondDetection?.redetected === true}
        />
      )}
      {report === null ? (
        <p className="field-hint">{problem === undefined ? "Reading the report…" : ""}</p>
      ) : (
        <>
          <p className="mapping-counts" role="status">
            {GROUPS.map((group) => `${groups[group].length} ${GROUP_NAMES[group].toLowerCase()}`).join(", ")}
          </p>
          {GROUPS.map((group) => {
            const listed = groups[group];
            if (listed.length === 0) return null;
            const heading = `${GROUP_NAMES[group]} (${listed.length})`;
            if (group === "matched") {
              return (
                <details key={group} className="mapping-group" data-group={group} open={listed.length <= MATCHED_OPEN_UP_TO}>
                  <summary className="pane-subtitle">{heading}</summary>
                  <p className="field-hint">{GROUP_HINTS[group]}</p>
                  <ul className="mapping-items">{listed.map(row)}</ul>
                </details>
              );
            }
            return (
              <section key={group} className="mapping-group" data-group={group} aria-label={GROUP_NAMES[group]}>
                <h3 className="pane-subtitle">{heading}</h3>
                <p className="field-hint">{GROUP_HINTS[group]}</p>
                <ul className="mapping-items">{listed.map(row)}</ul>
              </section>
            );
          })}
          {items.length === 0 && <p className="field-hint">This simulation names nothing of the model yet: accepting only moves it.</p>}
          {open ? (
            <>
              {waiting.length > 0 && (
                <p className="field-hint" role="status">
                  {waiting.length === 1 ? "One ambiguous item needs" : `${waiting.length} ambiguous items need`} a choice before you can accept.
                </p>
              )}
              <div className="field-actions">
                <button type="button" {...heldProps(held, busy || waiting.length > 0)} onClick={() => void accept()}>
                  Accept and move the simulation
                </button>
                <button type="button" {...heldProps(held, busy)} onClick={() => void keep()}>
                  Keep it where it is
                </button>
                <button type="button" className="link-button" disabled={busy} onClick={onLater}>
                  Decide later
                </button>
              </div>
            </>
          ) : (
            <p className="field-hint">This report is closed ({report.status}).</p>
          )}
        </>
      )}
      {problem && (
        <div className="form-problem" role="alert">
          <p>{problem}</p>
          {/* A setup changed since the report was read is read again, so its items are the setup's. */}
          <button type="button" className="link-button" disabled={busy} onClick={() => setReads((n) => n + 1)}>
            Read the report again
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * What a mapping report whose new preparation scales the model against the simulation's does to the
 * setup's values (SPEC 3.3's warning that scaling can invalidate the setup; M20.55, ADR-311): every
 * reference follows its faces, the places and sizes on the model are scaled with it when the report
 * is accepted, each listed as it was and as it becomes, and what cannot be scaled safely is kept as
 * typed and named, for the check before a run.
 */
function ScaledSetup({
  scale,
  toName,
  fromName,
  carried,
  redetected,
}: {
  scale: number;
  toName: string;
  fromName: string;
  carried: CarriedSetup;
  redetected: boolean;
}) {
  const factor = Number(scale.toPrecision(6));
  const list = (lines: string[]) => (
    <ul>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
  return (
    <div className="scale-warning" role="note" aria-label="The model is scaled">
      <p>
        {toName} scales the model by {factor} against {fromName}. Supports, loads and other assignments follow their faces, as listed
        below.
        {carried.places.length + carried.sizes.length === 0 ? " This setup gives no place or size on the model in lengths." : " Accepting scales what this setup gives on the model with it:"}
      </p>
      {carried.places.length > 0 && (
        <section aria-label="Places scaled">
          <p>Places on the model:</p>
          {list(carried.places)}
        </section>
      )}
      {carried.sizes.length > 0 && (
        <section aria-label="Sizes scaled">
          <p>Element sizes, so that the mesh follows the model:</p>
          {list(carried.sizes)}
        </section>
      )}
      {carried.kept.length > 0 && (
        <section aria-label="Kept as typed">
          <p>
            Kept as you typed them, since scaling cannot tell a motion or a formula's physics from a place on the model. Check each: until
            you change it or keep it as typed, a run asks you to confirm it.
          </p>
          {list(carried.kept)}
        </section>
      )}
      <p>
        Pressures, forces, moments, loads per length, accelerations, temperatures and materials keep their values: they do not depend on
        the model's size.
        {redetected ? ` The bonds you found with Re-detect become ${toName}'s own candidates: use Re-detect again for another tolerance.` : ""}
      </p>
    </div>
  );
}
