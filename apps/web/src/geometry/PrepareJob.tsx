// SPDX-License-Identifier: AGPL-3.0-or-later
// A prepare job as a Prepare panel runs it (SPEC 3.8 rule 4; M20.10a's Re-import with options,
// shared by M20.10c's Split by plane, Imprint and Suppress body): a recipe previewed or applied,
// the job followed until it finishes, the step's before and after counts and what it would take
// away, and once applied the new preparation with its own check and the way back to the one before.

import type { JobView, PreparationView, PrepareJobResponse, PrepareResult, PrepFeature, PrepRecipe, PrepStepOutcome, Topology } from "@clearfea/spec";
import { useEffect, useRef, useState } from "react";
import { fetchPreparationTopology, followPrepareJob, listPreparations, makeCurrent, prepare, prepareResultOf } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { usePolling, waitChanged } from "../jobs/usePolling";
import { useSizeUnits } from "../units/sizes";
import { checkRows, showable, simulationBlock, type Target } from "./check";
import { preparationName } from "./preparations";

export const FINISHED: readonly JobView["status"][] = ["succeeded", "failed", "cancelled", "stopped_at_limit"];

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

type Counts = { bodies: number; faces: number; edges: number };

export function countsText(c: Counts): string {
  return `${plural(c.bodies, "body", "bodies")}, ${plural(c.faces, "face")}, ${plural(c.edges, "edge")}`;
}

/**
 * What an applied step did, handed on with its new preparation (M20.28): the mapping report that
 * opens in the step's place shows it at its top, with the way back (SPEC 3.2: every fix shows its
 * before and after counts and is undoable).
 */
export interface AppliedStep {
  /** The preparation the step made. */
  preparationId: string;
  /** The job's result, checked against its schema; null when it could not be read. */
  result: PrepareResult | null;
  /** The model before the step, counted, for a step that gives no counts from before it. */
  imported: Counts;
  /** The preparation current before the apply, to go back to; null when none was listed. */
  before: PreparationView | null;
}

/**
 * Runs a panel's prepare jobs on one geometry: `ask` queues a preview or an apply of a recipe and
 * the job is followed until it finishes. Before an apply the current preparation is noted, to go
 * back to (SPEC 3.2: every fix is undoable); once applied, the new preparation and its own
 * topology are read and `onMade` is told, with what the step did, which opens the mapping reports
 * (M20.10b) and shows the step at the top of the first (M20.28).
 */
export function usePrepareJob(
  geometryId: string,
  { onSignedOut, onMade, onCurrentChange, imported }: {
    onSignedOut: (problem: string) => void;
    onMade?: (preparationId: string, applied: AppliedStep) => void;
    onCurrentChange?: () => void;
    /** The model the step is added to, counted (StepOutcome's `imported`). */
    imported: Counts;
  },
) {
  const [asked, setAsked] = useState<{ jobId: string; preview: boolean } | null>(null);
  const [answer, setAnswer] = useState<PrepareJobResponse | null>(null);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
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
  // What the step did, as it stands when its preparation has been read.
  const appliedRef = useRef<Omit<AppliedStep, "preparationId">>({ result: null, imported, before: null });
  appliedRef.current = { result: answer === null ? null : prepareResultOf(answer), imported, before };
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
      madeRef.current?.(madeId, { preparationId: madeId, ...appliedRef.current });
    });
    return () => {
      current = false;
    };
  }, [geometryId, madeId]);

  async function ask(recipe: PrepRecipe, preview: boolean) {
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
    const queued = check(await prepare(geometryId, recipe, preview));
    setBusy(false);
    if (queued === null) return;
    setAsked({ jobId: queued.job.id, preview });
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

  /** Forgets the last answer: a changed choice makes an earlier preview stale. */
  function forget() {
    if (running) return;
    setAsked(null);
    setAnswer(null);
  }

  const status = answer?.job.status;
  return {
    ask,
    goBack,
    forget,
    busy,
    running,
    asked,
    answer,
    problem,
    before,
    made,
    wentBack,
    /** The job's result once it finished, checked against its schema. */
    result: answer === null ? null : prepareResultOf(answer),
    /** The job stopped without a result: failed, cancelled or stopped. */
    failed: status !== undefined && FINISHED.includes(status) && status !== "succeeded",
  };
}

/** The step a panel asked about: the one that failed, else the last, which is the step it added. */
export function stepOf(result: PrepareResult): PrepStepOutcome | undefined {
  return result.steps.find((s) => s.status === "failed") ?? result.steps[result.steps.length - 1];
}

/** A feature a defeature, merge-faces or collapse-edges step found, in words: one, and many. */
const FEATURE_WORDS: Readonly<Record<PrepFeature["kind"], [string, string]>> = {
  hole: ["hole", "holes"],
  fillet: ["fillet", "fillets"],
  chamfer: ["chamfer", "chamfers"],
  faces: ["group of faces", "groups of faces"],
  strip: ["strip face", "strip faces"],
  edge: ["short edge", "short edges"],
};

/** What a feature's size is: a hole's diameter, a fillet's radius, and so on. */
const FEATURE_SIZE: Readonly<Record<PrepFeature["kind"], string>> = {
  hole: "diameter",
  fillet: "radius",
  chamfer: "width",
  faces: "size",
  strip: "width",
  edge: "length",
};

const featureCount = (n: number, kind: PrepFeature["kind"]) => `${n} ${FEATURE_WORDS[kind][n === 1 ? 0 : 1]}`;

/**
 * What a defeature, merge-faces or collapse-edges step found (M20.10i, ADR-294): each feature with
 * its size and whether it went, the ones kept first with the reason; Show marks one in the viewer
 * where the step's tags are the viewer's.
 */
function FeatureList({
  step,
  preview,
  onShow,
}: {
  step: PrepStepOutcome & { features: PrepFeature[] };
  preview: boolean;
  onShow: ((target: Target) => void) | null;
}) {
  const units = useSizeUnits();
  const total = (step.removedFeatures ?? 0) + (step.keptFeatures ?? 0);
  const shown = step.features;
  return (
    <details className="field" open={shown.length <= 10}>
      <summary>Each feature found</summary>
      <table className="check-table" aria-label="Features found">
        <thead>
          <tr>
            <th scope="col">Feature</th>
            <th scope="col">Size</th>
            <th scope="col">{preview ? "Would be" : "Was"}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((feature, index) => {
            const target = { bodies: [], faces: feature.faces, edges: feature.edges };
            const name = `${FEATURE_WORDS[feature.kind][0][0]?.toUpperCase()}${FEATURE_WORDS[feature.kind][0].slice(1)} ${index + 1}`;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the list is the step's own, in its order
              <tr key={index} className="check-row" data-feature-status={feature.status}>
                <th scope="row">
                  {onShow !== null && showable(target) ? (
                    <button type="button" className="link-button" onClick={() => onShow(target)}>
                      {name}
                    </button>
                  ) : (
                    name
                  )}
                </th>
                <td>
                  {FEATURE_SIZE[feature.kind]} {units.length(feature.size)}
                </td>
                <td>{feature.status === "removed" ? "removed" : `kept: ${feature.reason}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {total > shown.length && <p className="field-hint">The first {shown.length} of {total} are listed, those kept first.</p>}
    </details>
  );
}

export function StepOutcome({
  result,
  preview,
  imported,
  onShow,
}: {
  result: PrepareResult;
  preview: boolean;
  /** The model before the step, counted when the step itself gives no counts from before it. */
  imported: { bodies: number; faces: number; edges: number };
  /** Shows what the step takes away in the viewer; null when its tags are not the viewer's. */
  onShow: ((target: Target) => void) | null;
}) {
  const units = useSizeUnits();
  const step = stepOf(result);
  const removed = step?.removed;
  const target = removed === undefined ? null : { bodies: removed.bodies, faces: removed.faces, edges: removed.edges };
  const volumes = step?.volumeBefore ?? null;
  const volumeAfter = step?.volumeAfter ?? null;
  // A volume that changes by more than a millionth of it (a side not kept, a body suppressed).
  const volumeChanged = volumes !== null && volumeAfter !== null && Math.abs(volumeAfter - volumes) > 1e-6 * Math.abs(volumes);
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
        {step?.kind === "leave_loose_faces" && step.leftOut !== undefined && (
          <>
            <dt>Loose faces left out</dt>
            <dd>{plural(step.leftOut, "face")} of the file in no solid</dd>
          </>
        )}
        {step?.kind === "imprint" && step.interfaces !== undefined && (
          <>
            <dt>Interfaces found</dt>
            <dd>{step.interfaces}</dd>
          </>
        )}
        {step?.kind === "share_topology" && step.interfaces !== undefined && (
          <>
            <dt>Shared faces</dt>
            <dd>{step.interfaces}</dd>
          </>
        )}
        {step?.removedFeatures !== undefined && step.features !== undefined && step.features.length > 0 && (
          <>
            <dt>{preview ? "Would remove" : "Removed"}</dt>
            <dd>
              {featureCount(step.removedFeatures, step.features[0]?.kind ?? "faces")}
              {(step.keptFeatures ?? 0) > 0 && `; ${step.keptFeatures} kept, each with its reason below`}
            </dd>
          </>
        )}
        {step?.deviation !== undefined && (
          <>
            <dt>Deviation</dt>
            <dd>
              At most {units.length(step.deviation)}, where {step.kind === "merge_faces" ? "faces were merged" : "edges were collapsed"}: the
              mesh may leave the CAD shape by this much there. The surfaces themselves do not change.
            </dd>
          </>
        )}
        {volumeChanged && (
          <>
            <dt>Volume</dt>
            <dd>
              {units.volume(volumes)} before, {units.volume(volumeAfter)} after
            </dd>
          </>
        )}
      </dl>
      {step?.features !== undefined && step.features.length > 0 && (
        <FeatureList step={step as PrepStepOutcome & { features: PrepFeature[] }} preview={preview} onShow={onShow} />
      )}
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

export function MadePreparation({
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
        New simulations are set up on the current preparation. Each simulation already set up on this geometry opens its mapping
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
