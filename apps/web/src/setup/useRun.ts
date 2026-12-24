// SPDX-License-Identifier: AGPL-3.0-or-later
// The open simulation's runs (M1.8; all of its listed runs since M15.3, ADR-136): loads them,
// starts a new one, and while one solves follows its stage, time and cost and reads on in the
// shown run's solver log every couple of seconds; a solving run can be cancelled (M8.2). Since
// M8.6 a run's pin can change, and a finished run can be solved again with its own frozen setup.
// Since M11.2 (ADR-112) a solving run is checked through the shared polling hook, which backs off
// while nothing changes. The shown run is the one picked, or the latest. A refused request keeps
// the API's words and the time it gives to try again (M22.4). A run that has ended can be deleted
// (M22.18, ADR-397).

import type { JobWait, RunView } from "@clearfea/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiResult, type Refusal, refusalOf } from "../api/request";
import { cancelRun, deleteRun, followRun, getRunLog, listRuns, rerunRun, startRun } from "../api/runs";
import { usePolling, waitChanged } from "../jobs/usePolling";

export type RunState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "loaded"; runs: readonly RunView[] };

const NO_RUNS: readonly RunView[] = [];

/** The runs with `next` in place of the run of its id, or first when it is new. */
function withRun(runs: readonly RunView[], next: RunView): RunView[] {
  return runs.some((r) => r.id === next.id) ? runs.map((r) => (r.id === next.id ? next : r)) : [next, ...runs];
}

export function useRun(
  simulationId: string | null,
  onSignedOut: (problem: string) => void,
  /** Called with a run the API just queued, from Run or Run again (the run watch, M22.6b). */
  onQueued?: (run: RunView) => void,
) {
  const queued = useRef(onQueued);
  queued.current = onQueued;
  const [state, setState] = useState<RunState>({ kind: "none" });
  const [log, setLog] = useState({ runId: "", text: "", next: 0 });
  const [requesting, setRequesting] = useState(false);
  const [requestProblem, setRequestProblem] = useState<Refusal>();
  const [wait, setWait] = useState<JobWait | null>(null);
  /** The run picked to be shown; null shows the latest. */
  const [pickedId, setPickedId] = useState<string | null>(null);
  /** The simulation open now, for an answer that comes after another was opened. */
  const openId = useRef(simulationId);
  openId.current = simulationId;
  /** Reads the run's log on from where it stopped; set while a run is shown. */
  const readLogRef = useRef<((id: string) => Promise<void>) | null>(null);

  const failed = useCallback(
    (result: ApiResult<unknown>): string | null => {
      if (result.kind === "ok") return null;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      return result.problem;
    },
    [onSignedOut],
  );

  useEffect(() => {
    setRequestProblem(undefined);
    setPickedId(null);
    if (simulationId === null) {
      setState({ kind: "none" });
      return;
    }
    let current = true;
    setState({ kind: "loading" });
    void listRuns(simulationId).then((result) => {
      if (!current) return;
      const problem = failed(result);
      if (problem !== null || result.kind !== "ok") setState({ kind: "failed", problem: problem ?? "" });
      else setState({ kind: "loaded", runs: result.value });
    });
    return () => {
      current = false;
    };
  }, [simulationId, failed]);

  // Newest first, as the API lists them.
  const runs = state.kind === "loaded" ? state.runs : NO_RUNS;
  const latest = runs[0] ?? null;
  const run = runs.find((r) => r.id === pickedId) ?? latest;
  const runId = run?.id ?? null;
  // The run followed while it solves: the newest one solving, shown or not.
  const followed = runs.find((r) => r.status === "solving") ?? null;
  const followedId = followed?.id ?? null;

  // Reads the run's log from the start when the run changes, then on from where it stopped
  // whenever the polling below checks the solving run.
  useEffect(() => {
    if (runId === null) return;
    let current = true;
    let next = 0;
    let reading = false;
    setLog({ runId, text: "", next: 0 });
    async function readLog(id: string) {
      // One read at a time, so no chunk is fetched twice.
      if (reading) return;
      reading = true;
      try {
        await readOn(id);
      } finally {
        reading = false;
      }
    }
    async function readOn(id: string) {
      for (;;) {
        const result = await getRunLog(id, next);
        if (!current || result.kind !== "ok") {
          if (current) failed(result);
          return;
        }
        if (result.value.next === next) return;
        next = result.value.next;
        const text = result.value.text;
        setLog((old) => ({ runId: id, text: old.runId === id ? old.text + text : text, next }));
        // Read on only when the API says one read could not return all of it (M11 close).
        if (!result.value.more) return;
      }
    }
    void readLog(runId);
    readLogRef.current = readLog;
    return () => {
      current = false;
      if (readLogRef.current === readLog) readLogRef.current = null;
    };
  }, [runId, failed]);

  // While the run solves, its status, cost and log are checked until it has finished. New log
  // lines alone do not count as a change, so a long solve is checked less and less often.
  usePolling(followedId, async (current) => {
    if (followedId === null) return { changed: false };
    const result = await followRun(followedId);
    if (!current()) return { changed: false };
    if (result.kind !== "ok") {
      failed(result);
      return { changed: false };
    }
    const { value: next, wait: nextWait } = result.value;
    if (followedId === runId) await readLogRef.current?.(followedId);
    if (!current()) return { changed: false };
    const changed = next.status !== followed?.status || next.stage !== followed?.stage || waitChanged(wait, nextWait);
    setWait(nextWait);
    setState((was) => ({ kind: "loaded", runs: withRun(was.kind === "loaded" ? was.runs : [], next) }));
    return { changed, retryAfter: nextWait?.retryAfter };
  });

  /** Asks for a new run; true once the API made it, false when it refused or could not be asked. */
  const start = useCallback(
    async (machineSize?: string, stopMultiplier?: number, acknowledgeMeshWarnings = false, acknowledgeWarnings: readonly string[] = []) => {
    if (simulationId === null) return false;
    setRequesting(true);
    const result = await startRun(simulationId, machineSize, stopMultiplier, acknowledgeMeshWarnings, acknowledgeWarnings);
    setRequesting(false);
    failed(result);
    if (result.kind !== "ok") {
      setRequestProblem(refusalOf(result) ?? undefined);
      return false;
    }
    setRequestProblem(undefined);
    setPickedId(null);
    setState((was) => ({ kind: "loaded", runs: withRun(was.kind === "loaded" ? was.runs : [], result.value) }));
    queued.current?.(result.value);
    return true;
    },
    [simulationId, failed],
  );

  /** Cancels a solving run. */
  const cancel = useCallback(async (id: string) => {
    setRequesting(true);
    const result = await cancelRun(id);
    setRequesting(false);
    failed(result);
    if (result.kind !== "ok") {
      setRequestProblem(refusalOf(result) ?? undefined);
      return;
    }
    setRequestProblem(undefined);
    setState((was) => ({ kind: "loaded", runs: withRun(was.kind === "loaded" ? was.runs : [], result.value) }));
  }, [failed]);

  /** Solves a finished run's frozen setup again; the new run becomes the latest (M8.6). */
  const rerun = useCallback(
    async (id: string) => {
      setRequesting(true);
      const result = await rerunRun(id);
      setRequesting(false);
      failed(result);
      if (result.kind !== "ok") {
        setRequestProblem(refusalOf(result) ?? undefined);
        return;
      }
      setRequestProblem(undefined);
      setPickedId(null);
      setState((was) => ({ kind: "loaded", runs: withRun(was.kind === "loaded" ? was.runs : [], result.value) }));
      queued.current?.(result.value);
    },
    [failed],
  );

  /** Shows a newer copy of a listed run, such as after its pin changed. */
  const replace = useCallback((next: RunView) => {
    setState((was) =>
      was.kind === "loaded" && was.runs.some((r) => r.id === next.id) ? { kind: "loaded", runs: withRun(was.runs, next) } : was,
    );
  }, []);

  /**
   * Deletes a run that has ended (M22.18). Gives why it could not be deleted, or null once it is
   * gone. The list is then read again: only the latest runs are listed, so an older one may take
   * its place, and a run solved again from it no longer says so.
   */
  const remove = useCallback(
    async (id: string): Promise<string | null> => {
      const result = await deleteRun(id);
      const problem = failed(result);
      if (problem !== null || simulationId === null || openId.current !== simulationId) return problem;
      setPickedId((was) => (was === id ? null : was));
      setState((was) => (was.kind === "loaded" ? { kind: "loaded", runs: was.runs.filter((r) => r.id !== id) } : was));
      void listRuns(simulationId).then((read) => {
        if (openId.current !== simulationId) return;
        failed(read);
        if (read.kind !== "ok") return;
        // A run queued since the list was read is not in it, and stays.
        setState((was) => {
          const since = was.kind === "loaded" ? was.runs.filter((r) => !read.value.some((n) => n.id === r.id) && r.createdAt > (read.value[0]?.createdAt ?? "")) : [];
          return { kind: "loaded", runs: [...since, ...read.value] };
        });
      });
      return null;
    },
    [simulationId, failed],
  );

  return {
    state,
    /** The simulation's listed runs, newest first. */
    runs,
    /** The run shown: the one picked, or the latest. */
    run,
    latest,
    /** Shows a listed run; null shows the latest. */
    show: setPickedId,
    log: log.runId === runId ? log.text : "",
    /** How the solving run's job is getting on. */
    wait: followed !== null ? wait : null,
    start,
    cancel,
    rerun,
    remove,
    replace,
    requesting,
    requestProblem,
  };
}
