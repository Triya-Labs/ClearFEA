// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the label of a point on the model is written, so that labels of points close together do
// not cover one another: over the viewer (ModelView.ts, since M3.3) and in a report figure
// (figure.ts, M22.19, ADR-399), by the same rule. The names of supports and loads (symbolLayer.ts,
// M22.22) go along their arrows and not beside a dot, and share the boxes alone. Neither is written
// under what stands over the viewer: the tools, the view cube, a card (M22.37, ADR-422).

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

/** The gap left between a label moved clear of something and that thing, in pixels. */
const CLEAR_GAP = 4;

/**
 * The box moved the shortest way to the left, right, up or down that leaves it clear of everything
 * `over` the picture and inside a picture `width` by `height`; the box itself where nothing is over
 * it, and null where no way does (M22.37).
 */
export function movedClear(box: LabelBox, over: readonly LabelBox[], width: number, height: number): LabelBox | null {
  const by = (at: LabelBox, x: number, y: number): LabelBox => ({ left: at.left + x, top: at.top + y, right: at.right + x, bottom: at.bottom + y });
  const ways: ((at: LabelBox, from: LabelBox) => LabelBox)[] = [
    (at, from) => by(at, from.left - CLEAR_GAP - at.right, 0),
    (at, from) => by(at, from.right + CLEAR_GAP - at.left, 0),
    (at, from) => by(at, 0, from.top - CLEAR_GAP - at.bottom),
    (at, from) => by(at, 0, from.bottom + CLEAR_GAP - at.top),
  ];
  const inside = (at: LabelBox) => at.left >= 0 && at.top >= 0 && at.right <= width && at.bottom <= height;
  const far = (at: LabelBox) => Math.abs(at.left - box.left) + Math.abs(at.top - box.top);
  let best: LabelBox | null = null;
  for (const away of ways) {
    let at = box;
    // Each step passes one of them for good, since all go the same way.
    for (let from = over.find((o) => meets(at, o)); from !== undefined; from = over.find((o) => meets(at, o))) at = away(at, from);
    if (inside(at) && (best === null || far(at) < far(best))) best = at;
  }
  return best;
}
