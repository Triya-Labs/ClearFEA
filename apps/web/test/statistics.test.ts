// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import { statisticsOf } from "../src/viewer/statistics";

// Two unit squares side by side in the x-y plane, faces 1 (body 1) and 2 (body 2), each of two
// triangles; the value at a vertex is its x coordinate.
const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0]);
const mesh: DisplayMesh = {
  positions,
  indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
  faces: [
    { tag: 1, firstVertex: 0, vertexCount: 4, firstTriangle: 0, triangleCount: 2 },
    { tag: 2, firstVertex: 4, vertexCount: 4, firstTriangle: 2, triangleCount: 2 },
  ],
};
const values = new Float32Array([0, 1, 1, 0, 1, 2, 2, 1]);
const bodyOfFace = new Map([
  [1, 1],
  [2, 2],
]);

describe("statistics of the quantity drawn (M17.1)", () => {
  it("gives the extremes with where they are, the area-weighted mean and each body's range", () => {
    const stats = statisticsOf({ mesh, positions, values, kept: null, bodyOfFace, section: null });
    expect(stats?.min).toEqual({ value: 0, position: [0, 0, 0], body: 1, onSection: false });
    expect(stats?.max).toEqual({ value: 2, position: [2, 0, 0], body: 2, onSection: false });
    // x varies linearly over each square: the mean over both is 1.
    expect(stats?.mean).toBeCloseTo(1, 12);
    expect(stats?.points).toBe(8);
    expect(stats?.bodies).toEqual([
      { body: 1, min: 0, max: 1 },
      { body: 2, min: 1, max: 2 },
    ]);
  });

  it("covers only the vertices left drawn, and lists no bodies for one", () => {
    const kept = new Uint8Array([0, 0, 0, 0, 1, 1, 1, 1]);
    const stats = statisticsOf({ mesh, positions, values, kept, bodyOfFace, section: null });
    expect(stats?.min.value).toBe(1);
    expect(stats?.mean).toBeCloseTo(1.5, 12);
    expect(stats?.points).toBe(4);
    expect(stats?.bodies).toEqual([]);
  });

  it("takes in the section, which holds an extreme it ties", () => {
    const section = { points: new Float32Array([0, 0, 1, 2, 0, 1, 0, 2, 1]), triangles: new Uint32Array([0, 1, 2]), values: new Float32Array([-1, 2, 0]) };
    const stats = statisticsOf({ mesh, positions, values, kept: null, bodyOfFace, section });
    expect(stats?.min).toEqual({ value: -1, position: [0, 0, 1], body: null, onSection: true });
    expect(stats?.max).toEqual({ value: 2, position: [2, 0, 1], body: null, onSection: true });
    expect(stats?.points).toBe(11);
    // Squares: area 2, mean 1; the section: area 2, mean 1/3.
    expect(stats?.mean).toBeCloseTo((2 * 1 + 2 * (1 / 3)) / 4, 6);
  });

  it("is null when nothing is drawn", () => {
    expect(statisticsOf({ mesh, positions, values, kept: new Uint8Array(8), bodyOfFace, section: null })).toBeNull();
  });
});
