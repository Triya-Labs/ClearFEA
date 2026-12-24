// SPDX-License-Identifier: AGPL-3.0-or-later
// What the screens say of a job that has not finished (M24.36, ADR-404): that it waits and where
// in the queue, that a worker is on it, or that it is being cancelled. One place, so that a panel,
// the tree and the job strip never say two of these of one job.

import type { JobWait } from "@clearfea/spec";

/** Where an unfinished job is: in the queue, in a worker's hands, or being stopped by its worker. */
export type JobPhase = "waiting" | "working" | "cancelling";

/** The phase the API's answer gives; without one (a server that sends none) a worker has the job. */
export function jobPhase(wait: Pick<JobWait, "status" | "cancelling"> | null): JobPhase {
  if (wait?.cancelling === true) return "cancelling";
  return wait?.status === "queued" ? "waiting" : "working";
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  return `${n}${tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}

/** "Waiting to start, 2nd in the queue", or without the place where the server gives none. */
export function waitingText(wait: Pick<JobWait, "queuePosition"> | null): string {
  return wait?.queuePosition == null ? "Waiting to start" : `Waiting to start, ${ordinal(wait.queuePosition)} in the queue`;
}
