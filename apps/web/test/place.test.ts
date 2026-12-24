// SPDX-License-Identifier: AGPL-3.0-or-later
// The place a finding of the geometry check names, as the camera takes it (M22.38, ADR-423).

import { describe, expect, it } from "vitest";
import { placeDirection, placeRadius, type ViewerPlace } from "../src/viewer/place";

const place = (more: Partial<ViewerPlace> = {}): ViewerPlace => ({ at: [0, 0, 0], faces: [], edges: [], text: "Here", ...more });
const edge = (tag: number, points: number[], faces: number[] = []) => ({ tag, points: new Float32Array(points), faces }) as never;

describe("how much of the model round a place is taken in", () => {
  it("is the place's own edges, between a hundredth and a tenth of the model's size", () => {
    const edges = [edge(1, [0, 0, 0, 0.0001, 0, 0]), edge(2, [0, 0, 0, 0.005, 0, 0]), edge(3, [0, 0, 0, 0.08, 0, 0])];
    // An edge a tenth of a millimetre long on a part of 0.1 m would fill the screen with one face.
    expect(placeRadius(place({ edges: [1] }), edges, 0.1)).toBeCloseTo(0.001, 12);
    expect(placeRadius(place({ edges: [1, 2] }), edges, 0.1)).toBeCloseTo(0.005, 9);
    expect(placeRadius(place({ edges: [3] }), edges, 0.1)).toBeCloseTo(0.01, 12);
    expect(placeRadius(place(), edges, 0.1)).toBeCloseTo(0.001, 12);
  });
});

describe("the side a place is looked at from", () => {
  // Two square faces that share the edge along y at the origin: face 1 faces +z, face 2 faces -x.
  const mesh = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, -1, 0, 0, -1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
    faces: [
      { tag: 1, firstTriangle: 0, triangleCount: 2 },
      { tag: 2, firstTriangle: 2, triangleCount: 2 },
    ],
  } as never;
  const edges = [edge(5, [0, 0, 0, 0, 1, 0], [1, 2])];
  const at = place({ at: [0, 0.5, 0], edges: [5] });

  it("stays where the camera is while every face there is seen from it", () => {
    expect(placeDirection(at, edges, mesh, [-1, 0, 1])).toEqual([-1, 0, 1]);
    expect(placeDirection(place({ at: [0, 0.5, 0], faces: [1] }), edges, mesh, [3, 0, 3])).toEqual([3, 0, 3]);
  });

  it("turns to between the faces where one of them is hidden", () => {
    const turned = placeDirection(at, edges, mesh, [1, 0, -1]);
    expect(turned[0]).toBeCloseTo(-Math.SQRT1_2, 9);
    expect(turned[1]).toBeCloseTo(0, 9);
    expect(turned[2]).toBeCloseTo(Math.SQRT1_2, 9);
  });

  it("stays where nothing there is drawn, or the faces look away from each other", () => {
    expect(placeDirection(place(), edges, mesh, [1, 2, 3])).toEqual([1, 2, 3]);
    const wall = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 1, 0, 0]),
      indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
      faces: [
        { tag: 1, firstTriangle: 0, triangleCount: 1 },
        { tag: 2, firstTriangle: 1, triangleCount: 1 },
      ],
    } as never;
    expect(placeDirection(place({ faces: [1, 2] }), [], wall, [0, 1, -1])).toEqual([0, 1, -1]);
  });
});
