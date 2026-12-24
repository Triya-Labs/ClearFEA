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

/** The most of the canvas's width the cards at its sides may take from a fit together. */
export const MOST_COVERED = 0.6;

/** How many pixels cards cover at the canvas's left and right (the results legend, the tool strip). */
export type Covered = { left: number; right: number };

/**
 * How a fit frames the model's bounding sphere when cards cover `covered` pixels at the sides of
 * a canvas `width` pixels wide (M25.7b's legend at the left and the tool strip at the right): the
 * half angle the sphere must fit within, the smaller of the camera's vertical `half` angle and the
 * half angle across the free width at the camera's `aspect`, and `aside`, the share of the width
 * the model's middle moves right so that it sits in the middle of the free width. A card as wide
 * as the canvas stands over or under the model and not at its side (a shared run on a phone,
 * M22.23), so it takes no width, and the model is fitted to the whole of it. With nothing
 * covered, the fit is the one of before.
 */
export function clearOfCover(half: number, aspect: number, covered: Covered, width: number): { half: number; aside: number } {
  if (!(covered.left > 0 || covered.right > 0) || !(width > 0)) return { half, aside: 0 };
  const beside = (side: number) => (side > width - 1 ? 0 : Math.max(side, 0));
  const left = beside(covered.left);
  const right = beside(covered.right);
  // Cards wider together than their share give back width in proportion.
  const scale = Math.min(1, (MOST_COVERED * width) / (left + right));
  const share = ((left + right) * scale) / width;
  return {
    half: Math.min(half, Math.atan(Math.tan(half) * aspect * (1 - share))),
    aside: ((left - right) * scale) / (2 * width),
  };
}

/**
 * Whether the camera still stands where the viewer last framed the model by itself, which lets
 * the viewer frame it again when the results legend first appears (M25.7b follow-up): a model
 * framed on opening, before the legend took its place, is framed again clear of it. Any camera
 * the person chose (a drag, a zoom, a view, a fit, a saved view) is never changed so.
 */
export class AutoFraming {
  private untouched = false;

  /** The viewer framed the model by itself. */
  framed(): void {
    this.untouched = true;
  }

  /** The person moved the camera, or chose where it stands. */
  moved(): void {
    this.untouched = false;
  }

  /** Whether a frame now would change no view the person chose. */
  get mayFrameAgain(): boolean {
    return this.untouched;
  }
}

/** The gap between a marker's dot and its label, in CSS pixels. */
const LABEL_GAP = 9;

/**
 * Where a marker's label starts from its dot, `x` pixels into a picture `picture` pixels wide: at
 * the right of the dot, or at its left where a label `label` pixels wide would be cut at the right
 * and is not at the left (a narrow screen, M22.23).
 */
export function labelAside(x: number, label: number, picture: number): number {
  const left = -LABEL_GAP - label;
  return x + LABEL_GAP + label > picture && x + left >= 0 ? left : LABEL_GAP;
}
