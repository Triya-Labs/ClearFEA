// SPDX-License-Identifier: AGPL-3.0-or-later
// The storage limit and the notice before raw solver output goes (SPEC 15.6, 14.3; M23.5,
// ADR-322), in one place for the API, which refuses a STEP upload or a run while what a user
// stores is at or over the limit, and for the web app, which says so on the start page and the
// Usage page before the user tries, and lists the runs whose raw output goes soon. Pure: sizes in
// bytes, times as the API writes them (UTC, ISO 8601).

import type { StorageRun, StorageView } from "./generated/storage";

const UNITS = ["KiB", "MiB", "GiB", "TiB"] as const;

/**
 * A size in bytes, in whole bytes below a KiB and to three significant figures above, in binary
 * units, as the limit is set per GiB.
 */
export function sizeText(size: number): string {
  if (size < 1024) return `${size.toLocaleString("en-US")} ${size === 1 ? "byte" : "bytes"}`;
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${Number(value.toPrecision(3)).toLocaleString("en-US")} ${UNITS[unit]}`;
}

/** What a user's storage is held to the limit by: what their records name, less what is in the trash. */
export function countedBytes(storage: Pick<StorageView, "usedBytes" | "trashBytes">): number {
  return Math.max(0, storage.usedBytes - storage.trashBytes);
}

/**
 * Whether new uploads and runs are refused: what counts is at or over the limit (SPEC 15.6). At,
 * so that a limit of 0 refuses every one; a size equal to a limit of a GiB or more never happens.
 */
export function overStorageLimit(storage: Pick<StorageView, "usedBytes" | "trashBytes" | "freeBytes">): boolean {
  return countedBytes(storage) >= storage.freeBytes;
}

/** What a user over the limit can do, in the refusal and on the Usage page alike. */
export const FREE_SPACE_WORDS =
  "Move projects you no longer need to the trash: what is in the trash does not count, and it is removed for good at the end of its time there.";

/** The refusal of an upload or a run over the limit, with what the user stores and the limit. */
export function storageLimitWords(counted: number, limit: number): string {
  const where = counted > limit ? "over" : "at";
  return `You store ${sizeText(counted)} outside the trash, ${where} the ${sizeText(limit)} each account may store, so new uploads and runs are refused until you free space. ${FREE_SPACE_WORDS} The Usage page lists what you store.`;
}

/**
 * The refusal of taking a project or a folder out of the trash while what counts is at or over the
 * limit: what is in the trash does not count, so a restore would bring back what the limit holds
 * (M23.5, ADR-322 item 8).
 */
export function restoreLimitWords(counted: number, limit: number): string {
  const where = counted > limit ? "over" : "at";
  return `You store ${sizeText(counted)} outside the trash, ${where} the ${sizeText(limit)} each account may store, so nothing can be taken out of the trash until you free space. Move other projects you no longer need to the trash first, then restore this one. The Usage page lists what you store.`;
}

/** The Usage page's line while what counts is at or over the limit. */
export function overLimitLine(counted: number, limit: number): string {
  const where = counted > limit ? `Over the storage limit by ${sizeText(counted - limit)}` : "At the storage limit";
  return `${where}: new uploads and runs are refused until you free space. ${FREE_SPACE_WORDS}`;
}

/**
 * The runs whose raw solver output the daily sweep removes within `days` of `now` unless they are
 * pinned, the soonest first: unpinned, with a retention end at most `days` days away, or already
 * past and waiting for the next sweep.
 */
export function rawOutputGoingSoon(runs: readonly StorageRun[], days: number, now: Date): StorageRun[] {
  const until = now.getTime() + days * 86_400_000;
  return runs
    .filter((run): run is StorageRun & { keptUntil: string } => !run.pinned && run.keptUntil !== null && Date.parse(run.keptUntil) <= until)
    .sort((a, b) => Date.parse(a.keptUntil) - Date.parse(b.keptUntil) || (a.id < b.id ? -1 : 1));
}

/** The day a run's raw output is kept until, in the reader's own time zone, as the run's panel and
 * the Usage page write it (M22.33, ADR-417). */
export function keptUntilDay(keptUntil: string): string {
  return new Date(keptUntil).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * The notice of raw output going soon (SPEC 15.6, "the user is told in the app before raw output
 * is removed"): how many runs, after which day the first goes, and how to keep it. The daily
 * sweep removes a run's raw output at its first pass after the day its run is kept until. Null
 * when none goes.
 */
export function rawOutputNoticeWords(going: readonly StorageRun[]): string | null {
  const first = going[0]?.keptUntil;
  if (first === undefined || first === null) return null;
  const when =
    going.length === 1
      ? `of 1 run is removed after ${keptUntilDay(first)}, unless you pin the run`
      : `of ${going.length} runs is removed soon, the first after ${keptUntilDay(first)}, unless you pin them`;
  return `The raw solver output (.frd, .dat) ${when}. Everything else of a run is kept.`;
}
