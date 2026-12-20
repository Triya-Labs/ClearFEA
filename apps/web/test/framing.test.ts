// SPDX-License-Identifier: AGPL-3.0-or-later
// The viewer keeps its camera across a switch of model only while the model keeps its size
// (M20.14, ADR-306): a preparation scaled from inches to millimetres is framed again.
import { describe, expect, it } from "vitest";
import { AutoFraming, clearOfCover, diagonalOf, keepsFraming, MOST_COVERED, REFRAME_FACTOR } from "../src/viewer/framing";

/** The eight corners of a box from the origin to (x, y, z). */
function box(x: number, y: number, z: number): Float32Array {
  const corners: number[] = [];
  for (const a of [0, x]) for (const b of [0, y]) for (const c of [0, z]) corners.push(a, b, c);
  return new Float32Array(corners);
}

describe("the viewer's framing when its model is replaced", () => {
  it("measures the diagonal of the box round the points", () => {
    expect(diagonalOf(box(0.04, 0.02, 0.01))).toBeCloseTo(Math.hypot(0.04, 0.02, 0.01), 7);
    expect(diagonalOf(new Float32Array())).toBe(0);
  });

  it("keeps the camera for a model of about the same size: a split, a mesh, its results", () => {
    const block = box(0.04, 0.02, 0.01);
    expect(keepsFraming(block, block)).toBe(true);
    expect(keepsFraming(block, box(0.04, 0.02, 0.012))).toBe(true);
    expect(keepsFraming(block, box(0.04 * REFRAME_FACTOR, 0.02 * REFRAME_FACTOR, 0.01 * REFRAME_FACTOR))).toBe(true);
  });

  it("frames again a model scaled by more than the factor either way, and the first model", () => {
    const block = box(0.04, 0.02, 0.01);
    expect(keepsFraming(block, box(0.04 * 25.4, 0.02 * 25.4, 0.01 * 25.4))).toBe(false);
    expect(keepsFraming(block, box(0.04 / 25.4, 0.02 / 25.4, 0.01 / 25.4))).toBe(false);
    expect(keepsFraming(block, box(0.04 * 2.5, 0.02 * 2.5, 0.01 * 2.5))).toBe(false);
    expect(keepsFraming(null, block)).toBe(false);
    expect(keepsFraming(new Float32Array(3), block)).toBe(false);
  });
});

// Fit and reset view frame the model clear of the results legend (M25.7b follow-up): the legend
// over the canvas's left and the tool strip over its right are taken space.
describe("framing clear of the cards at the sides", () => {
  const vertical = (45 * Math.PI) / 360;

  /** Where the framed sphere's silhouette reaches across the canvas, in pixels from its left. */
  function across(width: number, height: number, left: number, right: number): [number, number] {
    const aspect = width / height;
    const { half, aside } = clearOfCover(vertical, aspect, { left, right }, width);
    const middle = width / 2 + aside * width;
    const reach = (Math.tan(half) / (Math.tan(vertical) * aspect)) * (width / 2);
    return [middle - reach, middle + reach];
  }

  it("frames as before while nothing covers the canvas", () => {
    expect(clearOfCover(vertical, 1.2, { left: 0, right: 0 }, 644)).toEqual({ half: vertical, aside: 0 });
    expect(clearOfCover(vertical, 1.2, { left: -5, right: 0 }, 644)).toEqual({ half: vertical, aside: 0 });
    expect(clearOfCover(vertical, 1.2, { left: 240, right: 60 }, 0)).toEqual({ half: vertical, aside: 0 });
  });

  it("puts the whole model between the legend and the tool strip, in the middle of the free width", () => {
    // The model view between the frame's cards at 1280 x 720 and 1920 x 1080.
    for (const [width, height] of [
      [644, 530],
      [1252, 890],
    ] as const) {
      const [left, right] = across(width, height, 229, 68);
      expect(left).toBeGreaterThanOrEqual(229 - 1e-9);
      expect(right).toBeLessThanOrEqual(width - 68 + 1e-9);
      expect((left + right) / 2).toBeCloseTo((229 + width - 68) / 2, 9);
    }
  });

  it("keeps the height's fit where the free width is still the wider", () => {
    const { half } = clearOfCover(vertical, 2560 / 900, { left: 229, right: 68 }, 2560);
    expect(half).toBe(vertical);
  });

  it("never gives the cards more than their share of the width", () => {
    const { half, aside } = clearOfCover(vertical, 1, { left: 900, right: 300 }, 1000);
    expect(aside).toBeCloseTo((MOST_COVERED * 0.75 - MOST_COVERED * 0.25) / 2, 12);
    expect(half).toBeCloseTo(Math.atan(Math.tan(vertical) * (1 - MOST_COVERED)), 12);
  });
});

// When the legend first appears, the viewer frames the model again only if the camera stands
// where the viewer last framed it by itself (M25.7b follow-up).
describe("framing again when the legend appears", () => {
  it("frames again a model the viewer framed by itself and nobody moved since", () => {
    const framing = new AutoFraming();
    expect(framing.mayFrameAgain).toBe(false);
    framing.framed();
    expect(framing.mayFrameAgain).toBe(true);
  });

  it("never changes a view the person chose after the viewer's own frame", () => {
    const framing = new AutoFraming();
    framing.framed();
    framing.moved();
    expect(framing.mayFrameAgain).toBe(false);
  });
});
