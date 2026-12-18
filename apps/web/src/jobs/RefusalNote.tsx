// SPDX-License-Identifier: AGPL-3.0-or-later
// A refused job's words and, where the refusal gives one, when to try again (SPEC 13.8, 17.14
// rule 3; M22.4, ADR-327). The words are the API's own, shown as they come and never parsed or
// changed, whether one of this repository's limits or a server's own rule wrote them. The time
// (`retryAt`) is shown on the person's own clock and as the time left until it, kept current while
// it is shown, and says so once it has come. Nothing is held back for it: the button that was
// refused stays pressable, and the API decides again.

import { useEffect, useState } from "react";
import type { Refusal } from "../api/request";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const both = (big: string, small: string | null) => (small === null ? big : `${big} and ${small}`);

/**
 * How long `ms` is in words, never less than it is: "less than a minute", "12 minutes", "2 hours
 * and 5 minutes", "3 days and 1 hour".
 */
export function timeLeftWords(ms: number): string {
  const minutes = Math.ceil(ms / MINUTE_MS);
  if (minutes <= 1) return "less than a minute";
  if (minutes < 60) return count(minutes, "minute");
  if (minutes < 24 * 60) return both(count(Math.floor(minutes / 60), "hour"), minutes % 60 === 0 ? null : count(minutes % 60, "minute"));
  const hours = Math.ceil(ms / HOUR_MS);
  return both(count(Math.floor(hours / 24), "day"), hours % 24 === 0 ? null : count(hours % 24, "hour"));
}

/** The calendar day of a moment on the person's own clock, counted from 1970, to compare two. */
function localDay(at: Date): number {
  return Math.round(new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() / (24 * HOUR_MS));
}

/**
 * A moment on the person's own clock, to the minute and rounded up, so that trying again at the
 * minute shown is never early: "14:05", "00:05 tomorrow", "09:00 on Sat 20 Dec", "23:50 yesterday".
 */
export function clockWords(at: Date, now: Date): string {
  const shown = new Date(Math.ceil(at.getTime() / MINUTE_MS) * MINUTE_MS);
  const time = shown.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const days = localDay(shown) - localDay(now);
  if (days === 0) return time;
  if (days === 1) return `${time} tomorrow`;
  if (days === -1) return `${time} yesterday`;
  return `${time} on ${shown.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}`;
}

/**
 * When to try again, in words, for the refusal's `retryAt` at the moment `now`: the time on the
 * person's own clock and how long until it, or, once it has come, that it has; null for a time no
 * date can be made of.
 */
export function retryWords(retryAt: string, now: number): { text: string; come: boolean } | null {
  const at = Date.parse(retryAt);
  if (!Number.isFinite(at)) return null;
  const clock = `${clockWords(new Date(at), new Date(now))} (your time)`;
  if (at <= now) return { text: `Try again now: the time it gave, ${clock}, has come.`, come: true };
  return { text: `Try again from ${clock}, in ${timeLeftWords(at - now)}.`, come: false };
}

/**
 * How long until the words for `retryAt` change, in milliseconds: at the next whole minute before
 * it, at most a minute; null once the time has come, when they change no more.
 */
export function nextChange(retryAt: string, now: number): number | null {
  const left = Date.parse(retryAt) - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  return left - (Math.ceil(left / MINUTE_MS) - 1) * MINUTE_MS;
}

/** Draws the words again whenever those for `retryAt` change, until its time has come. */
function useRetryClock(retryAt: string | undefined): number {
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each tick schedules the next change, read from the clock
  useEffect(() => {
    if (retryAt === undefined) return;
    const delay = nextChange(retryAt, Date.now());
    if (delay === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [retryAt, tick]);
  return tick;
}

/**
 * The refusal as a panel shows it, below the button that was refused: the API's words in the
 * panel's problem line, and under them, where the answer gave a time, when to try again. The time's
 * line is not announced each minute: only the words are an alert.
 */
export function RefusalNote({ refusal }: { refusal: Refusal | null | undefined }) {
  useRetryClock(refusal?.retryAt);
  if (refusal === null || refusal === undefined || refusal.problem === "") return null;
  const retry = refusal.retryAt === undefined ? null : retryWords(refusal.retryAt, Date.now());
  return (
    <>
      <p className="form-problem" role="alert">
        {refusal.problem}
      </p>
      {retry !== null && (
        <p className="field-hint refusal-retry" data-testid="refusal-retry" data-come={retry.come ? "true" : undefined}>
          {retry.text}
        </p>
      )}
    </>
  );
}
