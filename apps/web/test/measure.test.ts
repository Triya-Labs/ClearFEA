// SPDX-License-Identifier: AGPL-3.0-or-later
// Measure (SPEC 3.3; M20.10e, ADR-222) on a model whose distances and angles are worked by hand.

import { describe, expect, it } from "vitest";
import {
  angleBetween,
  circleOf,
  closestOf,
  type MeasureModel,
  measureOf,
  nearestOfSegments,
  nearestOnTriangle,
  radiusOfEdge,
} from "../src/viewer/measure";
import { faceSag, polylineSag } from "../src/viewer/facets";
import { boxPatches, cylinderPatches, meshOfPatches } from "./massModels";

const MM = 1e-3;

// The plate 100 x 60 x 10 mm from the origin (body 1, faces 1 to 6: x = 0, x = 100, y = 0,
// y = 60, z = 0, z = 10) and a 20 mm block on it at x 0..20, y 0..20, z 10..30 (body 2, faces
// 7 to 12 in the same order).
const patches = [...boxPatches([0, 0, 0], [100, 60, 10], 1), ...boxPatches([0, 0, 10], [20, 20, 30], 7)];
const AREAS = [600, 600, 1000, 1000, 6000, 6000, 400, 400, 400, 400, 400, 400];
const mm = (...values: number[]) => values.map((v) => v * MM);
/** A circle of radius 10 mm round (50, 30) at z = 10, in 32 steps, closed. */
const circle = Array.from({ length: 33 }, (_, k) => {
  const angle = (2 * Math.PI * k) / 32;
  return mm(50 + 10 * Math.cos(angle), 30 + 10 * Math.sin(angle), 10);
}).flat();
const MODEL: MeasureModel = {
  mesh: meshOfPatches(patches),
  faces: new Map(
    AREAS.map((area, k) => [k + 1, { tag: k + 1, type: "plane", area: area * MM * MM, bodies: [k < 6 ? 1 : 2] }]),
  ),
  edges: [
    { tag: 1, length: 0.1, points: mm(0, 0, 10, 50, 0, 10, 100, 0, 10) },
    { tag: 2, length: 0.01, points: mm(0, 60, 0, 0, 60, 10) },
    { tag: 3, length: 2 * Math.PI * 0.01, points: circle },
  ],
  bodies: new Map([
    [1, { tag: 1, volume: 6e-5, faces: [1, 2, 3, 4, 5, 6] }],
    [2, { tag: 2, volume: 8e-6, faces: [7, 8, 9, 10, 11, 12] }],
  ]),
  vertices: [
    { tag: 1, position: mm(0, 0, 0) },
    { tag: 2, position: mm(100, 60, 10) },
    { tag: 3, position: mm(50, 30, 50) },
  ],
};

const two = (measurement: ReturnType<typeof measureOf>) => {
  if (measurement.kind !== "two") throw new Error(`expected two entities, got ${measurement.kind}`);
  return measurement;
};

describe("one entity", () => {
  it("gives a face's area and whether it is flat", () => {
    const m = measureOf([{ kind: "face", tag: 6 }], MODEL);
    expect(m).toEqual({ kind: "one", sizes: { kind: "face", tag: 6, area: 6000 * MM * MM, radius: null, flat: true } });
  });

  it("gives an edge's length, and a circle's radius from its points", () => {
    const line = measureOf([{ kind: "edge", tag: 1 }], MODEL);
    expect(line.kind === "one" && line.sizes).toEqual({ kind: "edge", tag: 1, length: 0.1, radius: null, straight: true });
    const round = measureOf([{ kind: "edge", tag: 3 }], MODEL);
    expect(round.kind === "one" && round.sizes.kind === "edge" && round.sizes.radius).toBeCloseTo(0.01, 9);
    expect(round.kind === "one" && round.sizes.kind === "edge" && round.sizes.straight).toBe(false);
  });

  it("gives a cylinder's radius as the kernel gives it", () => {
    const cylinder = cylinderPatches(10, 40, 16);
    const model: MeasureModel = {
      ...MODEL,
      mesh: meshOfPatches(cylinder),
      faces: new Map([[3, { tag: 3, type: "cylinder", area: 2 * Math.PI * 10 * 40 * MM * MM, radius: 0.01, bodies: [1] }]]),
    };
    const m = measureOf([{ kind: "face", tag: 3 }], model);
    expect(m.kind === "one" && m.sizes).toEqual({ kind: "face", tag: 3, area: 2 * Math.PI * 400 * MM * MM, radius: 0.01, flat: false });
  });

  it("gives a vertex's position and a body's volume", () => {
    expect(measureOf([{ kind: "vertex", tag: 2 }], MODEL)).toEqual({
      kind: "one",
      sizes: { kind: "vertex", tag: 2, position: mm(100, 60, 10) },
    });
    expect(measureOf([{ kind: "body", tag: 2 }], MODEL)).toEqual({ kind: "one", sizes: { kind: "body", tag: 2, volume: 8e-6 } });
  });

  it("says nothing for none and how many for more than two", () => {
    expect(measureOf([], MODEL)).toEqual({ kind: "nothing" });
    expect(measureOf([1, 2, 3].map((tag) => ({ kind: "face", tag }) as const), MODEL)).toEqual({ kind: "tooMany", count: 3 });
  });
});

describe("two entities", () => {
  it("measures between parallel faces: the plate's bottom and the block's top are 30 mm apart at 0°", () => {
    const m = two(measureOf([{ kind: "face", tag: 5 }, { kind: "face", tag: 12 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(30, 4);
    expect(m.delta.map((v) => v / MM)).toEqual([0, 0, 30].map((v) => expect.closeTo(v, 4)));
    expect(m.angle).toBeCloseTo(0, 6);
  });

  it("measures between faces that do not face each other", () => {
    // The plate's end x = 100 (y 0..60, z 0..10) and the block's side x = 20 (y 0..20,
    // z 10..30): they share y 0..20 and meet in z at 10, so the gap is 100 - 20 = 80 mm.
    const m = two(measureOf([{ kind: "face", tag: 2 }, { kind: "face", tag: 8 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(80, 4);
    expect(m.angle).toBeCloseTo(0, 6);
  });

  it("gives 0 and 90° for faces that meet at a square edge", () => {
    const m = two(measureOf([{ kind: "face", tag: 2 }, { kind: "face", tag: 6 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(0, 4);
    expect(m.angle).toBeCloseTo(90, 6);
  });

  it("measures a line against a plane: parallel 20 mm below, and square to it", () => {
    // Edge 1 runs along x at y = 0, z = 10; the block's top is z = 30 over x 0..20, y 0..20.
    const along = two(measureOf([{ kind: "edge", tag: 1 }, { kind: "face", tag: 12 }], MODEL));
    expect(along.closest.distance / MM).toBeCloseTo(20, 4);
    expect(along.angle).toBeCloseTo(0, 6);
    // Edge 2 stands along z at x = 0, y = 60, from z 0 to 10; it ends on the plate's top.
    const square = two(measureOf([{ kind: "edge", tag: 2 }, { kind: "face", tag: 6 }], MODEL));
    expect(square.closest.distance / MM).toBeCloseTo(0, 4);
    expect(square.angle).toBeCloseTo(90, 6);
  });

  it("measures between two vertices: √(100² + 60² + 10²) = 117.047 mm", () => {
    const m = two(measureOf([{ kind: "vertex", tag: 1 }, { kind: "vertex", tag: 2 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(Math.sqrt(10000 + 3600 + 100), 4);
    expect(m.delta.map((v) => v / MM)).toEqual([100, 60, 10].map((v) => expect.closeTo(v, 4)));
    expect(m.angle).toBeNull();
  });

  it("measures a vertex to a face's nearest corner: √(30² + 10² + 20²) = 37.417 mm", () => {
    // The vertex (50, 30, 50) is beyond the block's top face (x, y 0..20 at z = 30) in x and y,
    // so its nearest point is the corner (20, 20, 30).
    const m = two(measureOf([{ kind: "vertex", tag: 3 }, { kind: "face", tag: 12 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(Math.sqrt(900 + 100 + 400), 4);
    expect(m.closest.to.map((v) => v / MM)).toEqual([20, 20, 30].map((v) => expect.closeTo(v, 4)));
  });

  it("gives 0 between bodies that touch, and no angle between bodies", () => {
    const m = two(measureOf([{ kind: "body", tag: 1 }, { kind: "body", tag: 2 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(0, 4);
    expect(m.angle).toBeNull();
  });

  it("gives no angle to a curved edge", () => {
    // The circle lies on the plate's top, 10 mm round (50, 30): it touches face 6 everywhere,
    // and its nearest point to face 2 (x = 100) is (60, 30, 10), 40 mm away.
    const m = two(measureOf([{ kind: "edge", tag: 3 }, { kind: "face", tag: 2 }], MODEL));
    expect(m.closest.distance / MM).toBeCloseTo(40, 4);
    expect(m.angle).toBeNull();
  });
});

describe("the nearest points", () => {
  it("finds the nearest point of a triangle in each of its regions", () => {
    const a: [number, number, number] = [0, 0, 0];
    const b: [number, number, number] = [1, 0, 0];
    const c: [number, number, number] = [0, 1, 0];
    const round = (p: number[]) => p.map((v) => Number(v.toFixed(12)));
    expect(round(nearestOnTriangle([0.2, 0.2, 5], a, b, c))).toEqual([0.2, 0.2, 0]);
    expect(nearestOnTriangle([-1, -1, 0], a, b, c)).toEqual([0, 0, 0]);
    expect(nearestOnTriangle([2, -1, 0], a, b, c)).toEqual([1, 0, 0]);
    expect(nearestOnTriangle([0.5, -2, 1], a, b, c)).toEqual([0.5, 0, 0]);
    expect(round(nearestOnTriangle([1, 1, 0], a, b, c))).toEqual([0.5, 0.5, 0]);
  });

  it("finds the nearest points of two skew segments", () => {
    // Along x at z = 0, and along y at z = 1 crossing over x = 0.3: 1 apart.
    const [p, q] = nearestOfSegments([0, 0, 0], [1, 0, 0], [0.3, -1, 1], [0.3, 1, 1]);
    expect(p).toEqual([0.3, 0, 0]);
    expect(q).toEqual([0.3, 0, 1]);
  });

  it("finds the least distance between many triangles quickly", () => {
    // Two faceted cylinders of radius 10 mm, side by side 25 mm apart: 5 mm between them less
    // the facets' sag, which is 0 where a facet's corner points straight at the other.
    const one = cylinderPatches(10, 40, 256);
    type P = [number, number, number];
    const triangles = (shift: number) =>
      one.flatMap((patch) => {
        const out: [P, P, P][] = [];
        for (let t = 0; t < patch.triangles.length; t += 3) {
          const corner = (k: number): P => {
            const v = patch.triangles[t + k] as number;
            return [(patch.positions[v * 3] as number) + shift, patch.positions[v * 3 + 1] as number, patch.positions[v * 3 + 2] as number];
          };
          out.push([corner(0), corner(1), corner(2)]);
        }
        return out;
      });
    const started = performance.now();
    const closest = closestOf(
      { points: [], segments: [], triangles: triangles(0) },
      { points: [], segments: [], triangles: triangles(0.025) },
    );
    expect(closest?.distance).toBeCloseTo(0.005, 9);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("gives the angle between planes, between lines, and between a line and a plane", () => {
    const tilted: [number, number, number] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0];
    expect(angleBetween({ kind: "normal", vector: [1, 0, 0] }, { kind: "normal", vector: tilted })).toBeCloseTo(30, 9);
    expect(angleBetween({ kind: "line", vector: [-1, 0, 0] }, { kind: "line", vector: tilted })).toBeCloseTo(30, 9);
    expect(angleBetween({ kind: "line", vector: [1, 0, 0] }, { kind: "normal", vector: tilted })).toBeCloseTo(60, 9);
  });

  it("gives a circular edge's centre and the direction square to it", () => {
    const found = circleOf(circle);
    expect(found?.centre.map((v) => v / MM)).toEqual([expect.closeTo(50, 6), expect.closeTo(30, 6), expect.closeTo(10, 6)]);
    expect(found?.normal.map(Math.abs)).toEqual([expect.closeTo(0, 9), expect.closeTo(0, 9), expect.closeTo(1, 9)]);
    expect(found?.radius).toBeCloseTo(0.01, 9);
  });

  it("refuses a radius to points off a circle", () => {
    expect(radiusOfEdge([0, 0, 0, 1, 0, 0, 2, 0.5, 0, 3, 3, 0])).toBeNull();
  });
});

describe("how far the facets can put a measurement off", () => {
  // The wall of V-01: radii 40 and 60 mm, 20 mm thick, drawn as the import draws it, in about 18
  // facets to a full turn. A chord of a circle of radius r over the angle 2π/n stands
  // r (1 - cos(π/n)) inside it: 40 (1 - cos 10°) = 0.6077 mm and 60 (1 - cos 10°) = 0.9115 mm.
  // The inner face's corners are turned half a facet, as an import may draw them: each then points
  // at the middle of an outer facet.
  const side = (r: number, tag: number, turn: number) => {
    const patch = cylinderPatches(r, 100, 18)[2] as { tag: number; positions: number[]; triangles: number[] };
    const positions = patch.positions.map((v, k, all) => {
      const at = k - (k % 3);
      const [x, y] = [all[at] as number, all[at + 1] as number];
      return k % 3 === 0 ? x * Math.cos(turn) - y * Math.sin(turn) : k % 3 === 1 ? x * Math.sin(turn) + y * Math.cos(turn) : v;
    });
    return { ...patch, positions, tag };
  };
  const wall: MeasureModel = {
    mesh: meshOfPatches([side(40, 1, Math.PI / 18), side(60, 2, 0)]),
    faces: new Map([
      [1, { tag: 1, type: "cylinder", area: 2 * Math.PI * 40 * 100 * MM * MM, radius: 0.04, bodies: [1] }],
      [2, { tag: 2, type: "cylinder", area: 2 * Math.PI * 60 * 100 * MM * MM, radius: 0.06, bodies: [1] }],
    ]),
    edges: [],
    bodies: new Map(),
    vertices: [],
  };
  const sag = (r: number) => r * (1 - Math.cos(Math.PI / 18));

  it("gives a faceted cylinder's sag from its facets", () => {
    expect(faceSag(wall.mesh, 1) / MM).toBeCloseTo(sag(40), 5);
    expect(faceSag(wall.mesh, 2) / MM).toBeCloseTo(sag(60), 5);
    // A flat face has none.
    expect(faceSag(MODEL.mesh, 6)).toBe(0);
  });

  it("says how far the wall's thickness can be off, and the true 20 mm is within it", () => {
    const m = two(measureOf([{ kind: "face", tag: 1 }, { kind: "face", tag: 2 }], wall));
    // Drawn, the middle of an outer facet stands 0.91 mm inside the true face, on the ray of an
    // inner corner: 60 cos 10° - 40 = 19.09 mm, 4.6% short of 20, as V-01 measured.
    expect(m.closest.distance / MM).toBeCloseTo(60 * Math.cos(Math.PI / 18) - 40, 4);
    expect(m.sag / MM).toBeCloseTo(sag(40) + sag(60), 5);
    expect(Math.abs(m.closest.distance / MM - 20)).toBeLessThanOrEqual(m.sag / MM);
  });

  it("gives an arc's sag from its points, and none for flat or straight things", () => {
    // The circle of radius 10 mm in 32 steps: 10 (1 - cos(π/32)) = 0.04815 mm.
    expect(polylineSag(circle) / MM).toBeCloseTo(10 * (1 - Math.cos(Math.PI / 32)), 9);
    expect(polylineSag(mm(0, 0, 10, 50, 0, 10, 100, 0, 10))).toBe(0);
    expect(two(measureOf([{ kind: "face", tag: 6 }, { kind: "face", tag: 11 }], MODEL)).sag).toBe(0);
    expect(two(measureOf([{ kind: "edge", tag: 3 }, { kind: "vertex", tag: 3 }], MODEL)).sag / MM).toBeCloseTo(
      10 * (1 - Math.cos(Math.PI / 32)),
      9,
    );
  });
});
