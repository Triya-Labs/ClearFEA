// SPDX-License-Identifier: AGPL-3.0-or-later
// The watch of the signed-in person's runs (SPEC 13.8, 10.6; M22.6b, ADR-323 reading 10, ADR-351).
// While a page of the workbench is open, it asks how each run queued in this browser stands
// (`runNotices.ts` holds the list), on the web app's one polling schedule, also while the tab is
// hidden: first after 2 s, backing off to 10 s for each run watched and never more than 30 s
// (M24.33, ADR-396), since every open tab watches and asks for each run by itself. A run that
// finished, failed or was stopped at its limit is moved to the ended ones and told once; a run its
// owner cancelled, or one that is gone, is dropped without a word. It asks nothing while no run is
// watched.
//
// Told once with several tabs open: every tab watches, and the tab that moves a run to the ended
// ones is the one that tells it; the others find it moved. The move is made under a Web Lock where
// the browser has them, so two tabs in two processes cannot both make it. A tab that opens after a
// run has ended lists it without telling it (it ended while this page was not open); a tab that
// saw the run solving may still tell it.

import { type RunEnd, runEnd } from "../api/runs";
import { dropRun, type EndedRun, endRun, readNotices, subscribeNotices, type WatchedRun, watchRun } from "./runNotices";
import { type PollOutcome, startPolling } from "./usePolling";

/** The name of the lock under which a run is moved to the ended ones. */
export const WATCH_LOCK = "clearfea.notifications";
/**
 * The longest wait between two checks of one watched run; two runs wait twice as long, and three
 * or more POLL_MAX_MS, so a tab with one to three runs asks at most six times a minute (ADR-396).
 */
export const WATCH_MAX_MS = 10_000;

/** Runs `step` alone among this origin's tabs where the browser can; as it is where it cannot. */
async function alone<T>(step: () => T): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks === undefined) return step();
  return (await locks.request(WATCH_LOCK, () => step())) as T;
}

export interface RunWatchOptions {
  /** Called in the one tab that tells a run's end. */
  onEnded: (run: EndedRun) => void;
  /** Called when the API says nobody is signed in. */
  onSignedOut?: () => void;
  /** How a run stands; the API's answer by default. */
  read?: (runId: string) => Promise<RunEnd>;
  doc?: Document;
}

/** Watches the runs of `userId` listed in this browser until the returned function is called. */
export function startRunWatch(userId: string, { onEnded, onSignedOut, read = runEnd, doc = document }: RunWatchOptions): () => void {
  let stopped = false;
  let stopPolling: (() => void) | null = null;
  /** The runs this tab has seen solving: their end happened while this page was open. */
  const sawSolving = new Set<string>();
  let watched = new Set<string>();

  /** Tells a run another tab listed without telling it, if this tab saw it solving. */
  async function tellListed(): Promise<void> {
    for (const entry of readNotices(userId).ended) {
      if (entry.told || !sawSolving.has(entry.runId)) continue;
      const mine = await alone(() => endRun(userId, entry.runId, entry.status, entry.endedAt, true));
      if (stopped) return;
      sawSolving.delete(entry.runId);
      if (mine !== null) onEnded(mine);
    }
  }

  async function check(): Promise<PollOutcome> {
    let changed = false;
    let answered = true;
    const notices = readNotices(userId);
    for (const run of notices.watching) {
      const state = await read(run.runId);
      if (stopped) return { changed };
      if (state.kind === "signedOut") {
        onSignedOut?.();
        return { changed };
      }
      if (state.kind === "unknown") answered = false;
      if (state.kind === "solving") sawSolving.add(run.runId);
      if (state.kind === "gone" || (state.kind === "ended" && state.status === "cancelled")) {
        dropRun(userId, run.runId);
        sawSolving.delete(run.runId);
        changed = true;
      } else if (state.kind === "ended" && state.status !== "cancelled") {
        const status = state.status;
        const endedAt = state.finishedAt ?? new Date().toISOString();
        const mine = await alone(() => endRun(userId, run.runId, status, endedAt, sawSolving.has(run.runId)));
        if (stopped) return { changed };
        changed = true;
        sawSolving.delete(run.runId);
        if (mine !== null) onEnded(mine);
      }
    }
    // A server that did not answer is asked less and less often, as by every other screen.
    return answered ? { changed, longest: WATCH_MAX_MS * notices.watching.length } : { changed };
  }

  /** Polls while a run is watched, and from the start again when a new one is. */
  function follow() {
    if (stopped) return;
    if (sawSolving.size > 0) void tellListed();
    const now = new Set(readNotices(userId).watching.map((w) => w.runId));
    const added = [...now].some((id) => !watched.has(id));
    watched = now;
    if (now.size === 0) {
      stopPolling?.();
      stopPolling = null;
    } else if (stopPolling === null || added) {
      stopPolling?.();
      stopPolling = startPolling(check, doc, true);
    }
  }

  // A run queued in this tab is solving now, whatever the first check finds: its end is this page's to tell.
  const unqueued = onRunQueued((run) => sawSolving.add(run.runId));
  const unsubscribe = subscribeNotices(userId, follow);
  follow();
  return () => {
    stopped = true;
    unqueued();
    unsubscribe();
    stopPolling?.();
  };
}

const queued = new Set<(run: WatchedRun) => void>();

/** Calls `listener` when a run is queued in this tab; returns how to stop. */
export function onRunQueued(listener: (run: WatchedRun) => void): () => void {
  queued.add(listener);
  return () => {
    queued.delete(listener);
  };
}

/**
 * A run of `userId` was queued in this tab: it is watched from now, in every open tab, and the
 * page is told, which is when the person is asked about browser notifications for the first time.
 */
export function runQueued(userId: string, run: WatchedRun): void {
  for (const listener of [...queued]) listener(run);
  watchRun(userId, run);
}
