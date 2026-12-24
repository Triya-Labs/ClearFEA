// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the labels of points close together are written (M22.19, ADR-399): the viewer's markers
// and a report figure's take the same places.

import { describe, expect, it } from "vitest";
import { type LabelBox, placeLabel } from "../src/viewer/labels";

const label = (placed: readonly LabelBox[], y = 100) => placeLabel(placed, 50, y, 80, 20, 24, 8, 4);

describe("a label beside its point", () => {
  it("stands above the point, then below it, then a label further out each way", () => {
    const placed: LabelBox[] = [];
    for (let k = 0; k < 8; k++) placed.push(label(placed));
    expect(placed.map((b) => b.top)).toEqual([76, 108, 52, 132, 28, 156, 4, 180]);
    expect(placed[0]).toEqual({ left: 50, top: 76, right: 130, bottom: 96 });
    // With every place taken it stands where the first does, not lost far away.
    expect(label(placed).top).toBe(76);
  });

  it("moves only for a label it would cover", () => {
    const beside: LabelBox = { left: 200, top: 70, right: 300, bottom: 100 };
    const touching: LabelBox = { left: 50, top: 96, right: 130, bottom: 106 };
    expect(label([beside, touching]).top).toBe(76);
  });
});
