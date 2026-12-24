// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the label of a point on the model is written, so that labels of points close together do
// not cover one another: over the viewer (ModelView.ts, since M3.3) and in a report figure
// (figure.ts, M22.19, ADR-399), by the same rule. The names of supports and loads (symbolLayer.ts,
// M22.22) go along their arrows and not beside a dot, and share the boxes alone.

/** The rectangle a label takes, in pixels from the picture's top left. */
export type LabelBox = { left: number; top: number; right: number; bottom: number };

/** Whether two labels cover one another. */
export const meets = (a: LabelBox, b: LabelBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** How many labels' heights a label may move away from its point, below it and above it. */
const STEPS = 4;

/**
 * The box of a label `width` by `height` that starts at `left`, for a point at height `y`: with its
 * top `above` over the point, else `below` under it, else a label's height and `gap` further down,
 * up to STEPS of them, else as many up; the first that meets no label in `placed`. Where every one
 * does, the first of all. Points taken from the top of the picture down so keep their labels in
 * their own order, and each name is read with its own point.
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
  const out = (step: number) => step * (height + gap);
  const steps = Array.from({ length: STEPS }, (_, step) => step);
  const tops = [y - above, ...steps.map((s) => y + below + out(s)), ...steps.slice(1).map((s) => y - above - out(s))];
  return tops.map(at).find((box) => !placed.some((other) => meets(box, other))) ?? at(y - above);
}
