// SPDX-License-Identifier: AGPL-3.0-or-later
// What this browser knows of the signed-in person's runs for the notifications (SPEC 13.8, 10.6;
// M22.6b, ADR-323 reading 10, ADR-351): the runs queued here that have not ended yet, the runs
// that ended in the last seven days with whether each has been seen, and whether the person has
// been asked about browser notifications. It is kept in the browser's local storage under the
// person's id, so every open tab reads the same record, the bell's count survives a reload, and
// nothing of it is sent anywhere. Signing out removes it.
//
// Every change is one read, one change and one write (`change`), so two tabs that find the same
// run ended write one entry: the second finds the run already moved. Where the browser has Web
// Locks, the watch makes that step under a lock (`runWatch.ts`).

/** A run queued in this browser, as the bell will name it once it ends. */
export interface WatchedRun {
  runId: string;
  projectId: string;
  projectName: string;
  simulationId: string;
  simulationName: string;
  /** The run's place among its simulation's runs; null where the API gave none. */
  number: number | null;
  queuedAt: string;
}

/** How a run that is told ended. A run its owner cancelled is never told. */
export type EndStatus = "succeeded" | "failed" | "stopped";

export interface EndedRun extends WatchedRun {
  status: EndStatus;
  /** When the run ended, as the API gave it (ISO 8601 UTC). */
  endedAt: string;
  /** Whether the bell's list has been opened since. */
  seen: boolean;
  /** Whether a tab has told it by a toast and, where allowed, by the browser. */
  told: boolean;
}

export interface Notices {
  watching: WatchedRun[];
  ended: EndedRun[];
  /** Whether the person has been asked about browser notifications in this browser. */
  asked: boolean;
}

/** How long an ended run stays in the bell's list (ADR-323 reading 10). */
export const KEPT_DAYS = 7;
const KEPT_MS = KEPT_DAYS * 86_400_000;
/** A run queued longer ago than this is no longer watched: no run lasts that long. */
const WATCHED_MS = 30 * 86_400_000;
/** No more entries than this are kept, the newest first. */
const KEPT_ENTRIES = 50;

const EMPTY: Notices = { watching: [], ended: [], asked: false };

/** The local storage key of one person's record. */
export function noticesKey(userId: string): string {
  return `clearfea.notifications.${userId}`;
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function watchedOf(value: unknown): WatchedRun | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isText(v.runId) || !isText(v.projectId) || !isText(v.projectName) || !isText(v.simulationId)) return null;
  if (!isText(v.simulationName) || !isText(v.queuedAt)) return null;
  return {
    runId: v.runId,
    projectId: v.projectId,
    projectName: v.projectName,
    simulationId: v.simulationId,
    simulationName: v.simulationName,
    number: typeof v.number === "number" && Number.isInteger(v.number) ? v.number : null,
    queuedAt: v.queuedAt,
  };
}

function endedOf(value: unknown): EndedRun | null {
  const watched = watchedOf(value);
  if (watched === null) return null;
  const v = value as Record<string, unknown>;
  if (v.status !== "succeeded" && v.status !== "failed" && v.status !== "stopped") return null;
  if (!isText(v.endedAt) || Number.isNaN(Date.parse(v.endedAt))) return null;
  return { ...watched, status: v.status, endedAt: v.endedAt, seen: v.seen === true, told: v.told === true };
}

function listOf<T>(value: unknown, read: (item: unknown) => T | null): T[] {
  return Array.isArray(value) ? value.map(read).filter((item): item is T => item !== null) : [];
}

/** The record without what is too old to keep. */
function current(notices: Notices, now: number): Notices {
  return {
    asked: notices.asked,
    watching: notices.watching.filter((run) => !(now - Date.parse(run.queuedAt) > WATCHED_MS)),
    ended: notices.ended.filter((run) => now - Date.parse(run.endedAt) <= KEPT_MS).slice(0, KEPT_ENTRIES),
  };
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // A browser that refuses storage keeps no record: nothing is watched and the bell stays empty.
    return null;
  }
}

/** The person's record as stored now; anything stored that is not a record reads as an empty one. */
export function readNotices(userId: string, now: number = Date.now()): Notices {
  try {
    const stored = storage()?.getItem(noticesKey(userId));
    if (stored == null) return EMPTY;
    const value = JSON.parse(stored) as Record<string, unknown> | null;
    if (typeof value !== "object" || value === null) return EMPTY;
    return current({ asked: value.asked === true, watching: listOf(value.watching, watchedOf), ended: listOf(value.ended, endedOf) }, now);
  } catch {
    return EMPTY;
  }
}

const listeners = new Set<() => void>();

/** Calls `listener` after a change made in this tab or in another; returns how to stop. */
export function subscribeNotices(userId: string, listener: () => void): () => void {
  const other = (event: StorageEvent) => {
    if (event.key === null || event.key === noticesKey(userId)) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", other);
  };
}

/** Reads the record, changes it and writes it; returns what was written. */
export function change(userId: string, by: (was: Notices) => Notices, now: number = Date.now()): Notices {
  const next = current(by(readNotices(userId, now)), now);
  try {
    storage()?.setItem(noticesKey(userId), JSON.stringify(next));
  } catch {
    // A full or refused storage loses the change; the next read shows what is stored.
  }
  for (const listener of [...listeners]) listener();
  return next;
}

/** Removes the person's record from this browser, as signing out does. */
export function forgetNotices(userId: string): void {
  try {
    storage()?.removeItem(noticesKey(userId));
  } catch {
    // Nothing to remove where storage is refused.
  }
  for (const listener of [...listeners]) listener();
}

/** Starts watching a run queued in this browser. */
export function watchRun(userId: string, run: WatchedRun): void {
  change(userId, (was) =>
    was.watching.some((w) => w.runId === run.runId) || was.ended.some((e) => e.runId === run.runId)
      ? was
      : { ...was, watching: [...was.watching, run] },
  );
}

/** Stops watching a run that is not told: one its owner cancelled, or one that is no longer there. */
export function dropRun(userId: string, runId: string): void {
  change(userId, (was) => (was.watching.some((w) => w.runId === runId) ? { ...was, watching: was.watching.filter((w) => w.runId !== runId) } : was));
}

/** Forgets a run its owner deleted (M22.18), watched or ended, so that the bell opens nothing that is gone. */
export function forgetRun(userId: string, runId: string): void {
  const others = <T extends WatchedRun>(runs: T[]) => runs.filter((run) => run.runId !== runId);
  change(userId, (was) => ({ ...was, watching: others(was.watching), ended: others(was.ended) }));
}

/**
 * Moves a watched run to the ended ones, newest first. `tell` says whether this tab would tell it
 * now (it saw the run before it ended). Returns the entry when this call is the one that tells it:
 * the run was still watched, or it was listed untold and this tab tells. Null otherwise: another
 * tab was first.
 */
export function endRun(userId: string, runId: string, status: EndStatus, endedAt: string, tell: boolean): EndedRun | null {
  let mine: EndedRun | null = null;
  change(userId, (was) => {
    const watched = was.watching.find((w) => w.runId === runId);
    if (watched !== undefined) {
      const entry: EndedRun = { ...watched, status, endedAt, seen: false, told: tell };
      if (tell) mine = entry;
      const ended = [entry, ...was.ended].sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
      return { ...was, watching: was.watching.filter((w) => w.runId !== runId), ended };
    }
    const listed = was.ended.find((e) => e.runId === runId);
    if (listed === undefined || listed.told || !tell) return was;
    mine = { ...listed, told: true };
    return { ...was, ended: was.ended.map((e) => (e.runId === runId ? { ...e, told: true } : e)) };
  });
  return mine;
}

/** Marks one ended run seen: the person was looking at its project when it ended. */
export function markRunSeen(userId: string, runId: string): void {
  change(userId, (was) =>
    was.ended.some((e) => e.runId === runId && !e.seen) ? { ...was, ended: was.ended.map((e) => (e.runId === runId ? { ...e, seen: true } : e)) } : was,
  );
}

/** Marks every ended run seen, as opening the bell's list does. */
export function markSeen(userId: string): void {
  change(userId, (was) => (was.ended.some((e) => !e.seen) ? { ...was, ended: was.ended.map((e) => ({ ...e, seen: true })) } : was));
}

/** Records that the person has been asked about browser notifications. */
export function markAsked(userId: string): void {
  change(userId, (was) => (was.asked ? was : { ...was, asked: true }));
}

/** How many ended runs have not been seen. */
export function unseenCount(notices: Notices): number {
  return notices.ended.filter((e) => !e.seen).length;
}
