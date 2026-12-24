// SPDX-License-Identifier: AGPL-3.0-or-later
// The stop limit of a run (M8.3, ADR-087): a run is stopped once its solve job has had the
// machine for a multiple of the estimated time. Shared by the API, which enforces it, and the
// web app, which shows the limit a multiplier gives before the run starts. Since M23.2a (ADR-368) a
// run's lane caps it.

/** The multiplier a run gets when its owner does not choose one. A placeholder until beta data. */
export const DEFAULT_STOP_MULTIPLIER = 3;

/** The multipliers an owner may choose, inclusive. */
export const MIN_STOP_MULTIPLIER = 0.25;
export const MAX_STOP_MULTIPLIER = 20;

/**
 * No run is stopped sooner than this, whatever its estimate and multiplier: one minute (M24.34,
 * ADR-398; 30 s before it). Estimates of runs of a few seconds can be a quarter low (ADR-081), and
 * the worker hears of a stop only at its next heartbeat, every 5 s.
 */
export const MIN_STOP_SECONDS = 60;

/**
 * No run is let run longer than this, whatever its estimate and multiplier (M11.3, ADR-112): one
 * solve lane serves every user, so one run may hold it for half a day at most.
 */
export const MAX_STOP_SECONDS = 12 * 60 * 60;

/**
 * The stop limit in whole seconds for a run estimated to take `estimatedSeconds`. A run in a lane
 * (SPEC 10.4, 10.6; M23.2a, ADR-368) is stopped at the lane's stop time `laneStopSeconds` at the
 * latest: a lower limit of its owner's is kept, a higher one is brought down to it.
 */
export function stopLimitSeconds(estimatedSeconds: number, multiplier: number, laneStopSeconds?: number): number {
  const own = Math.min(MAX_STOP_SECONDS, Math.max(MIN_STOP_SECONDS, Math.ceil(estimatedSeconds * multiplier)));
  return laneStopSeconds === undefined ? own : Math.min(own, laneStopSeconds);
}

/**
 * Whether a run's stop limit of `seconds` is its lane's stop time rather than its own multiple of
 * the estimate (M23.2a, ADR-368): the lane brought it down. A run stopped there although its
 * estimate was inside the lane was estimated too low, which is ClearFEA's fault (SPEC 10.7). Held
 * to the multiple itself, without the shortest limit a run may have, so that a run given its limit
 * while that was 30 s is not read as stopped by its lane (M24.34, ADR-398).
 */
export function atLaneStop(seconds: number, estimatedSeconds: number, multiplier: number): boolean {
  return seconds < Math.min(MAX_STOP_SECONDS, Math.ceil(estimatedSeconds * multiplier));
}

/**
 * Whether a stop limit of `seconds` is the shortest a run may have, which is said of it rather than
 * the multiple of the estimate (M24.34, ADR-398): most runs of a small model have it.
 */
export function atStopFloor(seconds: number): boolean {
  return seconds === MIN_STOP_SECONDS;
}

/** Whether a stop limit of `seconds` is the ceiling rather than the multiple of the estimate. */
export function atStopCeiling(seconds: number): boolean {
  return seconds >= MAX_STOP_SECONDS;
}
