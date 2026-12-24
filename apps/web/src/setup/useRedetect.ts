// SPDX-License-Identifier: AGPL-3.0-or-later
// Re-detect in the browser (SPEC 7.1 UX item 2; M20.13b, ADR-250): the setup is stored first, the
// API's Re-detect job (M20.13a, ADR-249) is queued with the tolerance and followed until it
// finishes, and once it has succeeded the pairs it found are written into the setup, which opens
// again as the API holds it. A Re-detect is written only while the simulation is still on the
// preparation it was asked on: the browser holds the API's own check (counts and recipe) to the
// preparation's id as well. A Re-detect that has not finished can be cancelled (M24.36, ADR-404):
// its bonds are then not written, also when its job finishes before its worker hears of the cancel.

import type { Bond, JobView, PrepareJobResponse, Quantity, SimulationView } from "@clearfea/spec";
import { useEffect, useRef, useState } from "react";
import { cancelPrepareJob, followPrepareJob } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { applyBondDetection, detectBonds } from "../api/simulations";
import { usePolling, waitChanged } from "../jobs/usePolling";
import { redetectChanges, redetectText } from "./bonds";

const FINISHED: readonly JobView["status"][] = ["succeeded", "failed", "cancelled", "stopped_at_limit"];

type Asked = {
  jobId: string;
  simulationId: string;
  preparationId: string | null;
  /** The tolerance as the user wrote it, for the outcome's words. */
  words: string;
  before: readonly Bond[];
};

export type Redetect = ReturnType<typeof useRedetect>;

export function useRedetect({
  simulationId,
  geometryId,
  preparationId,
  onSignedOut,
  store,
  onApplied,
}: {
  simulationId: string;
  geometryId: string;
  /** The preparation the open simulation is on now. */
  preparationId: string | null;
  onSignedOut: (problem: string) => void;
  /** Stores the draft; false when it could not be stored (its problem shows where the draft's do). */
  store: () => Promise<boolean>;
  /** Opens the simulation as the API holds it after the bonds were written. */
  onApplied: (view: SimulationView) => Promise<unknown> | undefined;
}) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [answer, setAnswer] = useState<PrepareJobResponse | null>(null);
  const [problem, setProblem] = useState<string>();
  const [outcome, setOutcome] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The job its user cancelled: a worker hears of it at its next check-in, and a short job is done by then. */
  const [stopped, setStopped] = useState<string | null>(null);
  // The job whose bonds were written, or are being written: each is written once.
  const written = useRef<string | null>(null);

  const check = <T,>(result: ApiResult<T>): T | null => {
    if (result.kind === "ok") return result.value;
    if (result.kind === "signedOut") onSignedOut(result.problem);
    setProblem(result.problem);
    return null;
  };
  const checkRef = useRef(check);
  checkRef.current = check;

  const status = answer?.job.status;
  const running = asked !== null && (status === undefined || !FINISHED.includes(status));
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

  // Once the job has succeeded, its bonds are written into the setup, once, unless it was cancelled.
  const latest = useRef({ preparationId, simulationId, store, onApplied });
  latest.current = { preparationId, simulationId, store, onApplied };
  useEffect(() => {
    if (asked === null || status !== "succeeded" || written.current === asked.jobId || stopped === asked.jobId) return;
    written.current = asked.jobId;
    const now = latest.current;
    if (now.simulationId !== asked.simulationId || now.preparationId !== asked.preparationId) {
      setProblem("The simulation moved to another preparation while its bonds were found again. Re-detect them again.");
      return;
    }
    void (async () => {
      setBusy(true);
      // Edits made while the job ran are stored first: the API writes the bonds into the stored setup.
      if (!(await now.store())) {
        setBusy(false);
        setProblem("The setup could not be stored, so the bonds found were not written. Fix what it says, then Re-detect again.");
        return;
      }
      const view = checkRef.current(await applyBondDetection(asked.simulationId, asked.jobId));
      if (view === null) {
        setBusy(false);
        return;
      }
      await now.onApplied(view);
      setBusy(false);
      const after = view.spec.bonds ?? [];
      setOutcome(`Re-detect within ${asked.words} found ${redetectText(after.length, redetectChanges(asked.before, after))}`);
    })();
  }, [asked, status, stopped]);

  /** Stores the setup and queues the Re-detect job for `tolerance` (`words`: how it reads). */
  async function ask(tolerance: Quantity, words: string, before: readonly Bond[]) {
    setBusy(true);
    setProblem(undefined);
    setOutcome(undefined);
    if (!(await store())) {
      setBusy(false);
      setProblem("The setup could not be stored, so the bonds were not found again. Fix what it says, then Re-detect.");
      return;
    }
    const queued = check(await detectBonds(simulationId, tolerance));
    setBusy(false);
    if (queued === null) return;
    setAsked({ jobId: queued.job.id, simulationId, preparationId, words, before });
    setAnswer(queued);
  }

  /** Cancels the Re-detect (M24.36): one that waits ends with the answer, one a worker has is followed until it has stopped. */
  async function cancel() {
    if (asked === null || !running) return;
    setStopped(asked.jobId);
    setBusy(true);
    setProblem(undefined);
    const answered = check(await cancelPrepareJob(geometryId, asked.jobId));
    setBusy(false);
    if (answered !== null) setAnswer((was) => (was?.job.id === answered.job.id ? answered : was));
  }

  const cancelled = status === "cancelled" || (status === "succeeded" && stopped === asked?.jobId);
  const failed = status !== undefined && FINISHED.includes(status) && status !== "succeeded" && !cancelled;
  return {
    ask,
    cancel,
    /** True while the setup is stored, a request is out or the bonds found are written. */
    asking: busy,
    busy: busy || running,
    running,
    answer,
    // Once cancelled, a cancel that was refused since the job had just finished is no problem.
    problem: cancelled
      ? undefined
      : (problem ??
        (failed
          ? `Re-detect did not finish${answer?.job.failureMessage ? `: ${answer.job.failureMessage}` : "."} The bonds are as they were.`
          : undefined)),
    outcome,
    /** Its user cancelled it, so nothing was written (M24.36). */
    cancelled,
  };
}
