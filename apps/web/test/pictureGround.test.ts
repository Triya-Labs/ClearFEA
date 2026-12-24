// SPDX-License-Identifier: AGPL-3.0-or-later
// The flat light ground of a project's picture stored before M22.24 is taken off when it is shown,
// so the card draws the theme's own behind the model (item 34 of the launch check).
import { describe, expect, it } from "vitest";
import { clearOldGround, OLD_GROUND } from "../src/home/pictureGround";

const ground = [...OLD_GROUND, 255];
const steel = [150, 156, 162, 255];
const picture = (...pixels: number[][]) => ({ data: new Uint8ClampedArray(pixels.flat()), width: 3, height: pixels.length / 3 });

describe("a project's picture", () => {
  it("loses its old flat ground, in the model's holes too, and keeps the model as it is", () => {
    const old = picture(ground, steel, ground, steel, ground, steel, ground, steel, ground);
    expect(clearOldGround(old)).toBe(true);
    const alpha = [...old.data].filter((_, i) => i % 4 === 3);
    expect(alpha).toEqual([0, 255, 0, 255, 0, 255, 0, 255, 0]);
    expect([...old.data.slice(4, 8)]).toEqual(steel);
  });

  it("is left as it is when it was stored with a clear ground, or fills its corners", () => {
    const clear = [0, 0, 0, 0];
    for (const now of [picture(clear, steel, clear, clear, ground, clear), picture(ground, ground, steel, ground, ground, ground)]) {
      const before = [...now.data];
      expect(clearOldGround(now)).toBe(false);
      expect([...now.data]).toEqual(before);
    }
  });
});
