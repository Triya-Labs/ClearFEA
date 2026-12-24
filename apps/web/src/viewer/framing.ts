// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether the viewer keeps its camera when the model it draws is replaced (M20.14, ADR-306). A
// switch between a geometry, its preparations, its mesh and its results keeps it, so the user keeps
// looking where they were; a model of another size, such as a preparation that scaled the model
// from inches to millimetres, is framed again, since the old camera would sit inside it or see it
// as a dot. And where on the canvas the model is framed: clear of the results legend and the tool
// strip (M25.7b) and of the cards open over it (M22.29, ADR-413), so that a model whose points are
// to be picked can always be reached.

import { type LabelBox, meets } from "./labels";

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

/** What stands over the canvas now, each in pixels from the canvas's top left. */
export type Cover = {
  /** The results legend, or null while no results are shown. */
  legend: LabelBox | null;
  /** The tool strip. */
  strip: LabelBox | null;
  /** The cards the tools open, wherever they stand or were dragged to. */
  cards: readonly LabelBox[];
  /** The small things at its edges, which no fit makes room for but no label is written under
   * (M22.37): the view cube, the selection filter, the axes, the line along the foot. */
  edges: readonly LabelBox[];
};

/** With nothing over the canvas. */
export const NO_COVER: Cover = { legend: null, strip: null, cards: [], edges: [] };

/** Everything that stands over the canvas, for a label to keep clear of (M22.37). */
export const everythingOver = ({ legend, strip, cards, edges }: Cover): LabelBox[] =>
  [legend, strip, ...cards, ...edges].filter((box) => box !== null);

/**
 * What the legend and the tool strip take of a canvas `width` pixels wide: each one's far edge
 * from the canvas's side, and the gap at its near side again. Nothing without a legend.
 */
export function coveredSides({ legend, strip }: Pick<Cover, "legend" | "strip">, width: number): Covered {
  if (legend === null) return { left: 0, right: 0 };
  return { left: legend.right + legend.left, right: strip === null ? 0 : 2 * width - strip.left - strip.right };
}

/**
 * The canvas between the cards at its sides. A card as wide as the canvas stands over or under the
 * model and not at its side (a shared run on a phone, M22.23), so it takes no width. Cards wider
 * together than their share give back width in proportion.
 */
export function besideCover(covered: Covered, width: number, height: number): LabelBox {
  const beside = (side: number) => (side > width - 1 ? 0 : Math.max(side, 0));
  const left = beside(covered.left);
  const right = beside(covered.right);
  const scale = left + right > 0 ? Math.min(1, (MOST_COVERED * width) / (left + right)) : 1;
  return { left: left * scale, top: 0, right: width - right * scale, bottom: height };
}

/** Where a fit puts the model: the half angle its bounding sphere fits within, and how far its
 * middle stands right of the canvas's (`aside`, a share of the width) and above it (`lift`, a
 * share of the height). */
export type Fit = { half: number; aside: number; lift: number };

/** The fit of the model's bounding sphere to a part of the canvas, for a camera whose vertical half
 * angle is `half`: as large as the space is wide and high, in its middle. */
export function fitWithin(half: number, space: LabelBox, width: number, height: number): Fit {
  const across = space.right - space.left;
  const tall = space.bottom - space.top;
  const within = (pixels: number) => (pixels < height ? Math.atan((Math.tan(half) * pixels) / height) : half);
  return {
    half: Math.min(within(across), within(tall)),
    aside: (space.left + space.right - width) / (2 * width),
    lift: (height - space.top - space.bottom) / (2 * height),
  };
}

/**
 * How a fit frames the model's bounding sphere when cards cover `covered` pixels at the sides of
 * a canvas `width` pixels wide (M25.7b's legend at the left and the tool strip at the right): the
 * half angle the sphere must fit within, the smaller of the camera's vertical `half` angle and the
 * half angle across the free width at the camera's `aspect`, and `aside`, the share of the width
 * the model's middle moves right so that it sits in the middle of the free width. With nothing
 * covered, the fit is the one of before.
 */
export function clearOfCover(half: number, aspect: number, covered: Covered, width: number): { half: number; aside: number } {
  if (!(covered.left > 0 || covered.right > 0) || !(width > 0)) return { half, aside: 0 };
  const height = width / aspect;
  const fit = fitWithin(half, besideCover(covered, width, height), width, height);
  return { half: fit.half, aside: fit.aside };
}

/** How much of the model the cards may hide before it is moved clear of them, as a share of the box
 * round what is in view of it: in a view the person chose a quarter, since moving it is worse than
 * a corner under a card, and in one the viewer frames next to nothing, the box's empty corner. */
export const MOST_HIDDEN = { chosen: 0.25, framed: 0.05 } as const;

const areaOf = (box: LabelBox) => Math.max(box.right - box.left, 0) * Math.max(box.bottom - box.top, 0);

const common = (a: LabelBox, b: LabelBox): LabelBox => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});

/** The share of what is in view of the model, drawn within `model`, that lies under `cards`: of the
 * part in `space`, the canvas between the legend and the tool strip. */
export function hiddenShare(model: LabelBox, space: LabelBox, cards: readonly LabelBox[]): number {
  const seen = common(model, space);
  const area = areaOf(seen);
  if (area === 0) return 0;
  return Math.min(1, cards.reduce((sum, card) => sum + areaOf(common(seen, card)), 0) / area);
}

/** The room a fit leaves a card: half the canvas's height down from its top at the least, since a
 * card that holds little when it opens grows as points are picked (M22.29). */
export function grownCard(card: LabelBox, height: number): LabelBox {
  return { ...card, bottom: Math.max(card.bottom, Math.min(card.top + height / 2, height)) };
}

/** The gap a fit leaves between the model's space and a card, in pixels. */
const CARD_GAP = 8;

/** The narrowest space a model is fitted into, in pixels: in less it would be a speck. */
export const LEAST_ROOM = 120;

/**
 * The part of `space` clear of every card in which the model is drawn largest: of the rectangles
 * no card meets, the one whose shorter side is the longest, then the one of the largest area. The
 * whole of `space` where no card meets it, or where the cards leave less than LEAST_ROOM of it.
 */
export function freeSpace(space: LabelBox, cards: readonly LabelBox[]): LabelBox {
  const inTheWay = cards
    .map((c) => ({ left: c.left - CARD_GAP, top: c.top - CARD_GAP, right: c.right + CARD_GAP, bottom: c.bottom + CARD_GAP }))
    .filter((c) => meets(c, space));
  const between = (low: number, high: number, at: number[]) => [low, ...at.filter((v) => v > low && v < high), high].sort((a, b) => a - b);
  const xs = between(space.left, space.right, inTheWay.flatMap((c) => [c.left, c.right]));
  const ys = between(space.top, space.bottom, inTheWay.flatMap((c) => [c.top, c.bottom]));
  const shorter = (box: LabelBox) => Math.min(box.right - box.left, box.bottom - box.top);
  let best: LabelBox | null = null;
  for (const [i, left] of xs.entries())
    for (const right of xs.slice(i + 1))
      for (const [j, top] of ys.entries())
        for (const bottom of ys.slice(j + 1)) {
          const box = { left, top, right, bottom };
          if (inTheWay.some((c) => meets(c, box))) continue;
          const [now, was] = [shorter(box), best === null ? -1 : shorter(best)];
          if (now > was || (now === was && best !== null && areaOf(box) > areaOf(best))) best = box;
        }
  return best !== null && shorter(best) >= LEAST_ROOM ? best : space;
}

/**
 * Whether the camera still stands where the viewer last framed the model by itself, which lets
 * the viewer frame it again when the results legend first appears (M25.7b follow-up) or a card
 * opens or closes (M22.29): a model framed on opening, before the legend took its place, is framed
 * again clear of it. Any camera the person chose (a drag, a zoom, a view, a fit, a saved view) is
 * never changed so. Where a card that opens hides the model as the person had it, the model is
 * moved clear of the card, and `own` keeps their camera until they move it again, so that closing
 * the card gives it back.
 */
export class AutoFraming<View = never> {
  private untouched = false;
  private kept: View | null = null;

  /** The viewer framed the model by itself. */
  framed(): void {
    this.untouched = true;
    this.kept = null;
  }

  /** The person moved the camera, or chose where it stands. */
  moved(): void {
    this.untouched = false;
    this.kept = null;
  }

  /** The viewer moved the model clear of a card; `own` is the camera the person had chosen. */
  movedClear(own: View): void {
    this.untouched = false;
    this.kept = own;
  }

  /** Whether a frame now would change no view the person chose. */
  get mayFrameAgain(): boolean {
    return this.untouched;
  }

  /** The person's own camera while the model stands clear of a card, or null. */
  get own(): View | null {
    return this.kept;
  }
}

/** The gap between a marker's dot and its label, in CSS pixels. */
const LABEL_GAP = 9;

/**
 * Where a marker's label starts from its dot, `x` pixels into a picture `picture` pixels wide: at
 * the right of the dot, or at its left where a label `label` pixels wide would be cut at the right
 * and is not at the left (a narrow screen, M22.23). A label that `hidden` says would lie under
 * something from `left` to `right`, such as the tool strip (M22.29), counts as cut there; where
 * both sides are hidden, the picture's edge alone decides.
 */
export function labelAside(x: number, label: number, picture: number, hidden: (left: number, right: number) => boolean = () => false): number {
  const left = -LABEL_GAP - label;
  const cut = x + LABEL_GAP + label > picture;
  const fits = x + left >= 0;
  if (!cut && !hidden(x + LABEL_GAP, x + LABEL_GAP + label)) return LABEL_GAP;
  if (fits && !hidden(x + left, x - LABEL_GAP)) return left;
  return cut && fits ? left : LABEL_GAP;
}
