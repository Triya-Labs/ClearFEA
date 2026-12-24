// SPDX-License-Identifier: AGPL-3.0-or-later
// A prepare job as a Prepare panel runs it (SPEC 3.8 rule 4; M20.10a's Re-import with options,
// shared by M20.10c's Split by plane, Imprint and Suppress body): a recipe previewed or applied,
// the job followed until it finishes, the step's before and after counts and what it would take
// away, and once applied the new preparation with its own check and the way back to the one before.
// A refused Preview or Apply keeps the API's words and the time to try again where it gives one
// (M22.4), which the panel shows with `RefusalNote`. A job that has not finished can be cancelled
// (M24.36, ADR-404); `PrepareProgress` and `PrepareEnd` draw what a panel says of its job.

import type { JobView, PreparationView, PrepareJobResponse, PrepareResult, PrepFeature, PrepRecipe, PrepStepOutcome, Topology } from "@clearfea/spec";
import { useEffect, useRef, useState } from "react";
import { cancelPrepareJob, fetchPreparationTopology, followPrepareJob, listPreparations, makeCurrent, prepare, prepareResultOf } from "../api/preparations";
import { type ApiResult, type Refusal, refusalOf } from "../api/request";
import { JobNotice } from "../jobs/JobNotice";
import { RefusalNote } from "../jobs/RefusalNote";
import { usePolling, waitChanged } from "../jobs/usePolling";
import { Button, Group, Notice, ReadRow } from "../ui";
import { useSizeUnits } from "../units/sizes";
import { checkRows, showable, simulationAsk, simulationBlock, type Target } from "./check";
import { Lines } from "./parts";
import { preparationName } from "./preparations";
import {
  type BodyChange,
  bodyChanges,
  changeText,
  type FeatureChange,
  featureChanges,
  LARGE_VOLUME_WORDS,
  largeChangeWords,
  shareOf,
  timesText,
} from "./volumeChange";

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
  /** What each body of the model before the step is called (M20.53: the volume each changed). */
  labels?: ReadonlyMap<number, string>;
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
  { onSignedOut, onMade, onCurrentChange, imported, labels }: {
    onSignedOut: (problem: string) => void;
    onMade?: (preparationId: string, applied: AppliedStep) => void;
    onCurrentChange?: () => void;
    /** The model the step is added to, counted (StepOutcome's `imported`). */
    imported: Counts;
    /** What each body of that model is called. */
    labels?: ReadonlyMap<number, string>;
  },
) {
  const [asked, setAsked] = useState<{ jobId: string; preview: boolean } | null>(null);
  const [answer, setAnswer] = useState<PrepareJobResponse | null>(null);
  const [problem, setProblem] = useState<Refusal>();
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
    setProblem(refusalOf(result) ?? undefined);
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
  const appliedRef = useRef<Omit<AppliedStep, "preparationId">>({ result: null, imported, before: null, labels });
  appliedRef.current = { result: answer === null ? null : prepareResultOf(answer), imported, before, labels };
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

  /** Cancels the job (M24.36): one that waits ends with the answer, one a worker has is followed until it has stopped. */
  async function cancel() {
    if (asked === null || !running) return;
    setBusy(true);
    const answered = check(await cancelPrepareJob(geometryId, asked.jobId));
    setBusy(false);
    if (answered !== null) setAnswer((was) => (was?.job.id === answered.job.id ? answered : was));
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
    cancel,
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
    /** The job stopped without a result: failed or stopped. */
    failed: status !== undefined && FINISHED.includes(status) && status !== "succeeded" && status !== "cancelled",
    /** Its user cancelled the job (M24.36). */
    cancelled: status === "cancelled",
  };
}

/**
 * What a panel says of its prepare job while it runs, over its buttons: that it waits or what it
 * does, with Cancel (M24.36). `doing` is "the split" of "Previewing the split…".
 */
export function PrepareProgress({ job, doing }: { job: ReturnType<typeof usePrepareJob>; doing: string }) {
  if (!job.running) return null;
  return (
    <JobNotice wait={job.answer?.wait ?? null} asking={job.busy} onCancel={() => void job.cancel()}>
      {job.asked?.preview ? "Previewing" : "Applying"} {doing}…
    </JobNotice>
  );
}

/**
 * What a panel says of a prepare job that ended without a result, and why a Preview or an Apply
 * was refused. `failed` is what is said of a job that failed without a reason.
 */
export function PrepareEnd({ job, failed }: { job: ReturnType<typeof usePrepareJob>; failed: string }) {
  const words = job.answer?.job.failureMessage ?? null;
  return (
    <>
      {job.failed && <Notice kind="error">{words ?? failed}</Notice>}
      {job.cancelled && words !== null && <Notice kind="info">{words}</Notice>}
      <RefusalNote refusal={job.problem} />
    </>
  );
}

/** The step a panel asked about: the one that failed, else the last, which is the step it added. */
export function stepOf(result: PrepareResult): PrepStepOutcome | undefined {
  return result.steps.find((s) => s.status === "failed") ?? result.steps[result.steps.length - 1];
}

/** Whether a step of the result could not be applied: applying the same recipe would fail again (M24.41). */
export function stepFailed(result: PrepareResult | null): boolean {
  return result !== null && stepOf(result)?.status === "failed";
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

/** A feature as the list names it, by its place in the step's list: "Hole 2". */
function featureName(feature: PrepFeature, index: number): string {
  const word = FEATURE_WORDS[feature.kind][0];
  return `${word[0]?.toUpperCase()}${word.slice(1)} ${index + 1}`;
}

/** What a body is called where no name is given: "Body 3". */
const BODY = (tag: number) => `Body ${tag}`;

/**
 * What a defeature, merge-faces or collapse-edges step found (M20.10i, ADR-294): each feature with
 * its size and whether it went, the ones kept first with the reason; Show marks one in the viewer
 * where the step's tags are the viewer's.
 */
function FeatureList({
  step,
  preview,
  onShow,
  changes,
  bodyName,
}: {
  step: PrepStepOutcome & { features: PrepFeature[] };
  preview: boolean;
  onShow: ((target: Target) => void) | null;
  /**
   * Each removed feature's change of its body's volume, by its place in the list (M20.53); the
   * column is drawn only for a step that measures them (a defeature's), and a feature's body is
   * named only where the model has more than one.
   */
  changes: ReadonlyMap<number, FeatureChange> | null;
  bodyName: ((tag: number) => string) | null;
}) {
  const units = useSizeUnits();
  const total = (step.removedFeatures ?? 0) + (step.keptFeatures ?? 0);
  const shown = step.features;
  // A large change opens the list, wherever the feature is in it.
  const large = changes !== null && [...changes.values()].some((c) => c.large);
  return (
    <Group
      title="Each feature found"
      count={shown.length}
      defaultOpen={shown.length <= 10 || large}
      hint={total > shown.length ? `The first ${shown.length} of ${total} are listed, those kept first.` : undefined}
    >
      <div className="prepare-table">
        <table className="ui-table" aria-label="Features found">
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Size</th>
              {changes !== null && <th scope="col">Volume</th>}
              <th scope="col">{preview ? "Would be" : "Was"}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((feature, index) => {
              const target = { bodies: [], faces: feature.faces, edges: feature.edges };
              const name = featureName(feature, index);
              const change = changes?.get(index);
              return (
                <tr
                  // biome-ignore lint/suspicious/noArrayIndexKey: the list is the step's own, in its order
                  key={index}
                  data-state={change?.large ? "warn" : undefined}
                  data-feature-status={feature.status}
                  data-volume-change={change === undefined ? undefined : change.large ? "large" : "small"}
                >
                  <th scope="row">
                    {onShow !== null && showable(target) ? (
                      <Button kind="quiet" onClick={() => onShow(target)}>
                        {name}
                      </Button>
                    ) : (
                      name
                    )}
                  </th>
                  <td>
                    {FEATURE_SIZE[feature.kind]} {units.length(feature.size)}
                  </td>
                  {changes !== null && (
                    <td data-state={change?.large ? "warn" : undefined}>
                      {change === undefined
                        ? "–"
                        : `${changeText(change.share)}${bodyName === null ? "" : ` of ${bodyName(change.body)}`}${change.large ? `, over ${LARGE_VOLUME_WORDS}` : ""}`}
                    </td>
                  )}
                  <td>{feature.status === "removed" ? "removed" : `kept: ${feature.reason}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Group>
  );
}

export function StepOutcome({
  result,
  preview,
  imported,
  onShow,
  bodyLabel = BODY,
}: {
  result: PrepareResult;
  preview: boolean;
  /** The model before the step, counted when the step itself gives no counts from before it. */
  imported: { bodies: number; faces: number; edges: number };
  /** Shows what the step takes away in the viewer; null when its tags are not the viewer's. */
  onShow: ((target: Target) => void) | null;
  /** What each body of the model before the step is called. */
  bodyLabel?: (tag: number) => string;
}) {
  const units = useSizeUnits();
  const step = stepOf(result);
  const removed = step?.removed;
  const target = removed === undefined ? null : { bodies: removed.bodies, faces: removed.faces, edges: removed.edges };
  // A step that failed changed nothing: why comes first, and the model is counted once (M24.41).
  const failed = stepFailed(result);
  const volumes = step?.volumeBefore ?? null;
  const volumeAfter = step?.volumeAfter ?? null;
  // A volume that changes by more than a millionth of it (a side not kept, a body suppressed).
  const volumeChanged = volumes !== null && volumeAfter !== null && Math.abs(volumeAfter - volumes) > 1e-6 * Math.abs(volumes);
  // Each body a defeature changed, and each feature's part of it (M20.53, ADR-298). With one body
  // in the model the model's volume is that body's, so its line says the body's change.
  const several = (step?.before ?? imported).bodies > 1;
  // A fix of interferences states each body of a pair the same way (M22.13, ADR-333), unmarked: a
  // body gives up what it shared with another, which may be much of it, and that is the fix.
  const marked = step?.kind !== "fix_interferences";
  const bodies: BodyChange[] = step === undefined ? [] : bodyChanges(step).map((b) => (marked ? b : { ...b, large: false }));
  const features: FeatureChange[] = step === undefined ? [] : featureChanges(step);
  const only = several ? undefined : bodies[0];
  const share = only?.share ?? (volumes !== null && volumeAfter !== null ? shareOf(volumes, volumeAfter) : null);
  // A scale multiplies the volume by its factor cubed (M20.14): said as a number of times.
  const times = step?.kind === "scale" && volumes !== null && volumeAfter !== null ? timesText(volumes, volumeAfter) : null;
  const featureList = step?.features ?? [];
  const warning = largeChangeWords({
    bodies,
    features,
    preview,
    bodyName: bodyLabel,
    featureName: (index) => {
      const feature = featureList[index];
      return feature === undefined ? `Feature ${index + 1}` : `${featureName(feature, index)} (${FEATURE_SIZE[feature.kind]} ${units.length(feature.size)})`;
    },
    picked: featureList[0]?.kind === "faces",
  });
  return (
    <section className="prepare-contents" aria-label={preview ? "Preview" : "Applied"}>
      <Group title={preview ? "Preview" : "Applied"}>
        {failed && (
          <Lines>
            <Notice kind="error">{step?.message}</Notice>
          </Lines>
        )}
        {failed ? (
          <ReadRow name="Unchanged" figures>
            {countsText(result)}
          </ReadRow>
        ) : (
          <>
            <ReadRow name="Before" figures>
              {countsText(step?.before ?? imported)}
            </ReadRow>
            <ReadRow name="After" figures>
              {countsText(result)}
            </ReadRow>
          </>
        )}
        {step?.kind === "leave_loose_faces" && step.leftOut !== undefined && (
          <ReadRow name="Loose faces left out">{plural(step.leftOut, "face")} of the file in no solid</ReadRow>
        )}
        {step?.kind === "imprint" && step.interfaces !== undefined && (
          <ReadRow name="Interfaces found" figures>
            {step.interfaces}
          </ReadRow>
        )}
        {step?.kind === "fix_interferences" && step.overlaps !== undefined && step.overlaps.length > 0 && (
          <ReadRow name="Overlaps">
            <ul className="prepare-list prepare-list-plain">
              {step.overlaps.map((o) => (
                <li key={`${o.larger} ${o.smaller}`}>
                  {bodyLabel(o.smaller)} fills {units.volume(o.volume)} of {bodyLabel(o.larger)}, the larger: {preview ? "it would be" : "it was"} taken
                  from {bodyLabel(o.larger)}
                </li>
              ))}
            </ul>
          </ReadRow>
        )}
        {step?.kind === "fix_interferences" && step.interfaces !== undefined && (
          <ReadRow name="Faces imprinted">{step.interfaces}, where the bodies meet face to face and are bonded</ReadRow>
        )}
        {step?.kind === "share_topology" && step.interfaces !== undefined && (
          <ReadRow name="Shared faces" figures>
            {step.interfaces}
          </ReadRow>
        )}
        {!failed && step?.removedFeatures !== undefined && step.features !== undefined && step.features.length > 0 && (
          <ReadRow name={preview ? "Would remove" : "Removed"}>
            {featureCount(step.removedFeatures, step.features[0]?.kind ?? "faces")}
            {(step.keptFeatures ?? 0) > 0 && `; ${step.keptFeatures} kept, each with its reason below`}
          </ReadRow>
        )}
        {step?.deviation !== undefined && (
          <ReadRow
            name="Deviation"
            figures
            hint={
              <>
                At most {units.length(step.deviation)}, where {step.kind === "merge_faces" ? "faces were merged" : "edges were collapsed"}: the
                mesh may leave the CAD shape by this much there. The surfaces themselves do not change.
              </>
            }
          >
            At most {units.length(step.deviation)}
          </ReadRow>
        )}
        {volumeChanged && (
          <ReadRow name="Volume" figures state={only?.large ? "warn" : undefined}>
            {units.volume(volumes)} before, {units.volume(volumeAfter)} after
            {times !== null ? `, ${times}` : share !== null && `, ${changeText(share)}`}
          </ReadRow>
        )}
        {several &&
          bodies.map((body) => (
            <ReadRow key={body.body} name={`Volume of ${bodyLabel(body.body)}`} figures state={body.large ? "warn" : undefined}>
              {units.volume(body.volumeBefore)} before, {units.volume(body.volumeAfter)} after, {changeText(body.share)}
            </ReadRow>
          ))}
        {target !== null && showable(target) && (
          <ReadRow
            name={preview ? "Would take away or replace" : "Took away or replaced"}
            figures
            actions={
              onShow !== null && (
                <Button kind="quiet" onClick={() => onShow(target)}>
                  Show
                </Button>
              )
            }
          >
            {countsText({ bodies: target.bodies.length, faces: target.faces.length, edges: target.edges.length })}
          </ReadRow>
        )}
        {warning !== null && (
          <Lines>
            <Notice kind="warn" role="note" label="Large change of volume">
              {warning}
            </Notice>
          </Lines>
        )}
      </Group>
      {step?.features !== undefined && step.features.length > 0 && (
        <FeatureList
          step={step as PrepStepOutcome & { features: PrepFeature[] }}
          preview={preview}
          onShow={onShow}
          changes={step.bodyVolumes === undefined ? null : new Map(features.map((f) => [f.index, f]))}
          bodyName={several ? bodyLabel : null}
        />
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
  const asks = simulationAsk(topology) !== null;
  return (
    <section className="prepare-contents" aria-label="New preparation">
      <Group
        title={preparation === null ? "New preparation" : preparationName(preparation)}
        hint="New simulations are set up on the current preparation. Each simulation already set up on this geometry opens its mapping report, which moves it to this preparation when accepted."
      >
        {rows !== null && (
          <ReadRow name="Its check" state={block !== null ? "error" : asks ? "warn" : undefined}>
            {found.length === 0 ? "nothing found." : `${found.map((row) => `${row.name.toLowerCase()} ${row.count}`).join(", ")}.`}
            {block !== null && " An error is still there."}
            {asks && " A body still intersects itself: a new simulation asks you to accept that first."}
          </ReadRow>
        )}
        {/* Under the name, not beside it: the two names together are wider than the panel (M22.36). */}
        {before !== null && !wentBack && (
          <div className="prepare-actions">
            <Button kind="quiet" className="prepare-go-back" disabled={busy} onClick={onGoBack}>
              Go back to {preparationName(before)}
            </Button>
          </div>
        )}
        {before !== null && wentBack && (
          <Lines>
            <Notice kind="info">{preparationName(before)} is current again.</Notice>
          </Lines>
        )}
      </Group>
    </section>
  );
}
