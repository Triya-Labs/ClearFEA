// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the label of a point on the model is written, so that labels of points close together do
// not cover one another: over the viewer (ModelView.ts, since M3.3) and in a report figure
// (figure.ts, M22.19, ADR-399), by the same rule.

/** The rectangle a label takes, in pixels from the picture's top left. */
export type LabelBox = { left: number; top: number; right: number; bottom: number };

const meets = (a: LabelBox, b: LabelBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** How many labels' heights a label may move away from its point, above it and below it. */
const STEPS = 4;

/**
 * The box of a label `width` by `height` that starts at `left`, for a point at height `y`: with its
 * top `above` over the point, else `below` under it, else a label's height and `gap` further out,
 * above and then below, and so on; the first that meets no label in `placed`. Where every one does,
 * the first of all.
 */
export function placeLabel(
  placed: readonly LabelBox[],
  left: number,
  y: number,
  width: number,
  height: number,
  above: number,
  below: number,
  gap: number,
): LabelBox {
  const at = (top: number): LabelBox => ({ left, top, right: left + width, bottom: top + height });
  for (let step = 0; step < STEPS; step++) {
    const out = step * (height + gap);
    for (const box of [at(y - above - out), at(y + below + out)]) {
      if (!placed.some((other) => meets(box, other))) return box;
    }
  }
  return at(y - above);
}
