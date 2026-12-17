// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether the viewer keeps its camera when the model it draws is replaced (M20.14, ADR-306). A
// switch between a geometry, its preparations, its mesh and its results keeps it, so the user keeps
// looking where they were; a model of another size, such as a preparation that scaled the model
// from inches to millimetres, is framed again, since the old camera would sit inside it or see it
// as a dot.

/** The model is framed again when its size changes by more than this factor either way. */
export const REFRAME_FACTOR = 2;

/** The length of the diagonal of the box round `positions` (x, y, z, x, y, z, ...); 0 for none. */
export function diagonalOf(positions: Float32Array): number {
  if (positions.length < 3) return 0;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[i + axis] ?? 0;
      if (value < (low[axis] ?? 0)) low[axis] = value;
      if (value > (high[axis] ?? 0)) high[axis] = value;
    }
  }
  return Math.hypot((high[0] ?? 0) - (low[0] ?? 0), (high[1] ?? 0) - (low[1] ?? 0), (high[2] ?? 0) - (low[2] ?? 0));
}

/**
 * Whether the camera may stay where it is when the model drawn at `before` (its undeformed
 * positions; null for none yet) is replaced by the one at `after`: only while the model's size
 * stays within `REFRAME_FACTOR` of what it was.
 */
export function keepsFraming(before: Float32Array | null, after: Float32Array): boolean {
  if (before === null) return false;
  const was = diagonalOf(before);
  const now = diagonalOf(after);
  if (was <= 0 || now <= 0) return false;
  return now <= was * REFRAME_FACTOR && was <= now * REFRAME_FACTOR;
}
