// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the labels of points close together are written (M22.19, ADR-399): the viewer's markers
// and a report figure's take the same places.

import { describe, expect, it } from "vitest";
import { type LabelBox, movedClear, placeLabel } from "../src/viewer/labels";

const label = (placed: readonly LabelBox[], y = 100) => placeLabel(placed, 50, y, 80, 20, 24, 8, 4);

describe("a label beside its point", () => {
  it("stands above the point, then below it and further down, then further up", () => {
    const placed: LabelBox[] = [];
    for (let k = 0; k < 8; k++) placed.push(label(placed));
    expect(placed.map((b) => b.top)).toEqual([76, 108, 132, 156, 180, 52, 28, 4]);
    expect(placed[0]).toEqual({ left: 50, top: 76, right: 130, bottom: 96 });
    // With every place taken it stands where the first does, not lost far away.
    expect(label(placed).top).toBe(76);
  });

  it("moves only for a label it would cover", () => {
    const beside: LabelBox = { left: 200, top: 70, right: 300, bottom: 100 };
    const touching: LabelBox = { left: 50, top: 96, right: 130, bottom: 106 };
    expect(label([beside, touching]).top).toBe(76);
  });

  it("keeps the names in the order of their points, taken from the top down", () => {
    const placed: LabelBox[] = [];
    for (const y of [100, 104, 109, 115]) placed.push(label(placed, y));
    const tops = placed.map((b) => b.top);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size).toBe(4);
  });
});

// The tools at the right of the viewer in a 1280 x 720 window (644 x 530): the view cube with the
// home button beside it, and the strip under it (M22.37).
describe("a label moved clear of what stands over the viewer", () => {
  const box = (left: number, top: number, right: number, bottom: number): LabelBox => ({ left, top, right, bottom });
  const [CUBE, HOME, STRIP] = [box(582, 4, 634, 56), box(562, 26, 584, 48), box(590, 76, 632, 336)];
  const over = [CUBE, HOME, STRIP];
  const clear = (label: LabelBox) => movedClear(label, over, 644, 530);

  it("stays where nothing covers it", () => {
    expect(clear(box(400, 100, 500, 120))).toEqual(box(400, 100, 500, 120));
  });

  it("goes the shortest way that leaves it whole in the picture", () => {
    // Beside the strip: 14 pixels to the left, where up and down are further and the right is cut.
    expect(clear(box(500, 200, 600, 220))).toEqual(box(486, 200, 586, 220));
    // Low on the strip: down past its end is nearer.
    expect(clear(box(540, 325, 640, 345))).toEqual(box(540, 340, 640, 360));
  });

  it("goes past all of them, not from under one to under the next", () => {
    const moved = clear(box(540, 30, 640, 50));
    expect(moved).toEqual(box(458, 30, 558, 50));
  });

  it("is nowhere where every way leaves the picture", () => {
    expect(movedClear(box(10, 10, 100, 30), [box(0, 0, 200, 100)], 200, 100)).toBeNull();
  });
});
