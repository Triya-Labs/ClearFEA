// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for GET /api/load (SPEC 17.14 `Scheduler.load`, 17.15 `load`; M22.3, ADR-323 reading 6,
// ADR-330): how busy this server's solver is, for the load indicator beside the title bar's meter
// and the line beside Run. Every place that shows it reads one shared answer. Nothing is asked
// unless the server's `load` capability is on; it is asked only while the page is in view, then
// again every LOAD_EVERY_MS while something shows it, and never sooner than the server keeps an
// answer (its `Cache-Control: max-age`, 5 s for this repository's route). A place that starts to
// show it, or a page shown again, asks at once if the answer it has is older than that.

import { type LoadResponse, validateLoadResponse } from "@clearfea/spec";
import { useSyncExternalStore } from "react";
import { visitorFetch } from "../visit/reader";
import { capabilities } from "./capabilities";

/** The wait between two reads while the page is in view: the polling hook's longest wait (ADR-112). */
export const LOAD_EVERY_MS = 30_000;

/** Seconds a `Cache-Control` header lets an answer be kept (`max-age`), or 0 where it says none. */
export function keptSeconds(header: string | null): number {
  const match = /(?:^|,)\s*max-age\s*=\s*(\d+)/i.exec(header ?? "");
  return match === null ? 0 : Number(match[1]);
}

/** The answer shown, null where there is none (off, not read yet, or a read that failed). */
let shown: LoadResponse | null = null;
/** When the last answer came (ms since the epoch), and how long the server said to keep it. */
let readAt = Number.NEGATIVE_INFINITY;
let keptMs = 0;
let reading = false;
/** Counts the times the reads stopped, so that an answer asked for before a stop is dropped. */
let generation = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function show(next: LoadResponse | null): void {
  if (JSON.stringify(next) === JSON.stringify(shown)) return;
  shown = next;
  for (const listener of listeners) listener();
}

async function read(): Promise<void> {
  const asked = generation;
  reading = true;
  try {
    // The capabilities are read once a page (`capabilities`), so asking them each time sends nothing.
    const offered = await capabilities();
    if (offered.kind !== "ok" || !offered.value.load || asked !== generation) return;
    let next: LoadResponse | null = null;
    let kept = 0;
    try {
      const response = await visitorFetch("/api/load", { method: "GET", credentials: "same-origin", redirect: "manual" });
      if (response.ok) {
        const checked = validateLoadResponse(await response.json());
        if (checked.ok) {
          next = checked.value;
          kept = keptSeconds(response.headers.get("Cache-Control"));
        }
      }
    } catch {
      // An answer that did not come says nothing of the load: nothing is drawn until the next read.
    }
    if (asked !== generation) return;
    readAt = Date.now();
    keptMs = kept * 1000;
    show(next);
  } finally {
    if (asked === generation) reading = false;
  }
}

/** Asks for the load if something shows it, the page is in view and the last answer is no longer kept. */
function refresh(): void {
  if (listeners.size === 0 || reading) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  if (Date.now() - readAt < keptMs) return;
  void read();
}

function start(): void {
  document.addEventListener("visibilitychange", refresh);
  timer = setInterval(refresh, LOAD_EVERY_MS);
}

function stop(): void {
  document.removeEventListener("visibilitychange", refresh);
  clearInterval(timer);
  timer = undefined;
  // Nothing shows it now: the next place to show it asks afresh rather than draw an old answer.
  generation += 1;
  reading = false;
  shown = null;
  readAt = Number.NEGATIVE_INFINITY;
  keptMs = 0;
}

/** Follows the load: `listener` is called when the answer shown changes. Returns the way to stop. */
export function subscribeLoad(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  refresh();
  return () => {
    if (!listeners.delete(listener)) return;
    if (listeners.size === 0) stop();
  };
}

/** The answer shown now, or null. */
export function currentLoad(): LoadResponse | null {
  return shown;
}

/** The load to draw: null while the capability is off, before the first answer and after a failed read. */
export function useLoad(): LoadResponse | null {
  return useSyncExternalStore(subscribeLoad, currentLoad, () => null);
}

/** Forgets everything read, for tests (with `forgetCapabilities`). */
export function forgetLoad(): void {
  if (listeners.size > 0) stop();
  listeners.clear();
}
