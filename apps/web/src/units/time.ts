// SPDX-License-Identifier: AGPL-3.0-or-later
// Times as the workbench shows them (M22.33, ADR-417): in the reader's own time zone and in their
// browser's form, so that a run's time reads the same in its panel, in the list of runs, on a
// shared page and beside its report. The API gives and stores UTC. Three kinds of time stay in UTC,
// and say so: the admin pages', which are counted and exported by UTC days; the report's, a
// document that is read in other zones; and the day an account is deleted, which the server counts.

/** A day and time to the minute: "Dec 24, 2026, 5:30 PM". */
export function localTime(timestamp: string): string {
  return new Date(timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** A day and time to the second with its zone, for a record: "Dec 24, 2026, 5:30:00 PM GMT+5:30". */
export function localTimeExact(timestamp: string): string {
  return new Date(timestamp).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
}

/** A day: "Dec 24, 2026". */
export function localDay(timestamp: string): string {
  return new Date(timestamp).toLocaleDateString(undefined, { dateStyle: "medium" });
}
