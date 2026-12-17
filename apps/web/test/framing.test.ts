// SPDX-License-Identifier: AGPL-3.0-or-later
// The viewer keeps its camera across a switch of model only while the model keeps its size
// (M20.14, ADR-306): a preparation scaled from inches to millimetres is framed again.
import { describe, expect, it } from "vitest";
import { diagonalOf, keepsFraming, REFRAME_FACTOR } from "../src/viewer/framing";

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
