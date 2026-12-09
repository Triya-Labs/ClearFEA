// SPDX-License-Identifier: AGPL-3.0-or-later
// Solver time of a metered job (SPEC 15.2, ADR-033, ADR-169). Physics-critical in the sense
// CLAUDE.md gives it: it must be exactly right, so it is pure integer arithmetic. Usage is whole
// seconds of solver time.

import type { FailureCategory, JobType } from "@clearfea/spec";

/** Job types whose solver time counts (SPEC 15.2). Import, report and no-op jobs count nothing. */
export const METERED_TYPES: readonly JobType[] = ["mesh", "solve"];

export function isMetered(type: JobType): boolean {
  return METERED_TYPES.includes(type);
}

/** Solver time counts per started second: the measured time rounded up to whole seconds. */
export function billedSeconds(billableMs: number): number {
  if (!Number.isSafeInteger(billableMs) || billableMs < 0) {
    throw new RangeError(`measured time must be whole milliseconds, 0 or more, not ${billableMs}`);
  }
  return Math.ceil(billableMs / 1000);
}

/**
 * Whether a job's time counts, by cause (SPEC 15.2 and 10.7): it does for a job that succeeded,
 * failed through its owner's setup, or was cancelled or stopped at its limit once it had started
 * (the time used, M8.2); a fault in ClearFEA counts nothing.
 */
export function isCounted(
  outcome:
    | { status: "succeeded" | "cancelled" | "stopped_at_limit" }
    | { status: "failed"; failureCategory: FailureCategory },
) {
  return outcome.status !== "failed" || outcome.failureCategory === "user_fault";
}

export interface JobUse {
  billableMs: number;
  /** The measured time rounded up to whole seconds, whether or not it counts. */
  billedSeconds: number;
  /** True when the seconds are the owner's use and get a ledger entry. */
  counted: boolean;
}

/** The solver time a finished metered job counts. */
export function useFor(billableMs: number, outcome: Parameters<typeof isCounted>[0]): JobUse {
  return { billableMs, billedSeconds: billedSeconds(billableMs), counted: isCounted(outcome) };
}
