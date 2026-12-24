// SPDX-License-Identifier: AGPL-3.0-or-later
// Round-off as it is shown (M22.26, ADR-408): the solver's sums leave a figure such as 1.7e-44 N
// where the answer is zero, and printed as a result it reads as one. A figure far below the scale
// of its own kind is shown as 0, by the rule the report prints reactions with (ADR-079). For what
// is shown only: every stored value, and every CSV, keeps the solver's.

/** The share of its scale under which a figure is round-off: NOISE_SHARE of the report
 * (worker/clearfea_worker/report/content.py), far below the solver's precision. */
export const ROUND_OFF_SHARE = 1e-6;

/** A value to show: 0 where it is under ROUND_OFF_SHARE of `scale`, the size its kind has in the
 * result; as it is otherwise, and always where the scale is not known. */
export function withoutRoundOff(value: number, scale: number | undefined): number {
  return scale !== undefined && Math.abs(value) < ROUND_OFF_SHARE * scale ? 0 : value;
}

/** A place to show, in metres: a coordinate under ROUND_OFF_SHARE of the model's size is one that
 * should be 0 and that the mesher or the solver's sums left at 4e-14 mm (M22.33, ADR-417). */
export function placeWithoutRoundOff(place: readonly number[], size: number | undefined): number[] {
  return place.map((c) => withoutRoundOff(c, size));
}

/** The scale of a quantity that runs from one value to another: the larger size of the two. */
export function rangeScale({ min, max }: { min: number; max: number }): number {
  return Math.max(Math.abs(min), Math.abs(max));
}
