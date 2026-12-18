// SPDX-License-Identifier: AGPL-3.0-or-later
// Expand selection (M19.11c, ADR-201) on a filleted block whose faces are counted by hand
// (filletedBlock.ts): the tangent chain round its sides and fillets, which is Extend to limits
// (M22.9), its limit, the faces of the same area, and (M20.10d) the fillets of the same radius;
// and (M22.9, ADR-335) Extend to adjacent one step at a time, and Flood blends on it and on the
// blend block, whose two fillets in a row and split bulge are counted by hand the same way.
import { describe, expect, it } from "vitest";
import {
  blendsOf,
  DEFAULT_TANGENT_LIMIT,
  type ExpandFace,
  extendToAdjacent,
  floodBlends,
  jointsOf,
  SAME_RADIUS_TOLERANCE,
  sameArea,
  sameRadius,
  tangentChain,
  tangentLimitOf,
} from "../src/viewer/expand";
import { BLEND_BLOCK_FACES, blendBlockMesh, FILLETED_BLOCK_FACES as FACES, filletedBlockMesh, meshOf } from "./filletedBlock";

const sorted = (tags: Iterable<number>) => [...tags].sort((a, b) => a - b);
const SIDES_AND_FILLETS = [3, 4, 5, 6, 7, 8, 9, 10];

describe("where faces meet (bends and straight edges)", () => {
  const bends = jointsOf(filletedBlockMesh());

  it("finds which faces meet along an edge, and only those", () => {
    // Each side meets the top, the bottom and the fillet at each end; each fillet the top, the
    // bottom and the side at each end; the top and bottom meet all eight but not each other.
    expect(sorted(bends.get(3)?.keys() ?? [])).toEqual([1, 2, 7, 10]);
    expect(sorted(bends.get(8)?.keys() ?? [])).toEqual([1, 2, 4, 5]);
    expect(sorted(bends.get(2)?.keys() ?? [])).toEqual(SIDES_AND_FILLETS);
    expect(bends.get(1)?.has(2)).toBe(false);
  });

  it("measures a square edge at 90° and a fillet's tangent edge at half a step of its drawing", () => {
    expect(bends.get(3)?.get(2)?.bend).toBeCloseTo(90, 4);
    expect(bends.get(7)?.get(1)?.bend).toBeCloseTo(90, 4);
    // The fillet is drawn in steps of 22.5°: its first step leaves the side at 11.25° (to the
    // float32 precision of a display mesh).
    expect(bends.get(3)?.get(7)?.bend).toBeCloseTo(11.25, 4);
    expect(bends.get(8)?.get(5)?.bend).toBeCloseTo(11.25, 4);
    // The same either way round.
    expect(bends.get(7)?.get(3)).toEqual(bends.get(3)?.get(7));
  });

  it("measures the same whichever way a face's triangles are wound", () => {
    const flipped = jointsOf(filletedBlockMesh([2, 4, 8]));
    for (const [face, row] of bends) {
      for (const [other, joint] of row) {
        expect(flipped.get(face)?.get(other)?.bend).toBeCloseTo(joint.bend, 9);
        expect(flipped.get(face)?.get(other)?.straight).toBe(joint.straight);
      }
    }
  });

  it("tells a straight edge from a curved one (M22.9)", () => {
    // A fillet meets the sides along vertical lines, its rails, and the top along a quarter circle.
    expect(bends.get(3)?.get(7)?.straight).toBe(true);
    expect(bends.get(8)?.get(4)?.straight).toBe(true);
    expect(bends.get(7)?.get(2)?.straight).toBe(false);
    expect(bends.get(8)?.get(1)?.straight).toBe(false);
    // A side meets the top along a line.
    expect(bends.get(3)?.get(2)?.straight).toBe(true);
  });
});

describe("the tangent chain, which is Extend to limits", () => {
  const bends = jointsOf(filletedBlockMesh());

  it("runs from a side round every side and fillet, and not over the square edges to the top or bottom", () => {
    expect(sorted(tangentChain([3], bends, DEFAULT_TANGENT_LIMIT, FACES))).toEqual(SIDES_AND_FILLETS);
    // From a fillet it is the same eight faces.
    expect(sorted(tangentChain([8], bends, DEFAULT_TANGENT_LIMIT, FACES))).toEqual(SIDES_AND_FILLETS);
  });

  it("leaves the top alone, since every edge of it is square", () => {
    expect(sorted(tangentChain([2], bends, DEFAULT_TANGENT_LIMIT, FACES))).toEqual([2]);
    expect(sorted(tangentChain([1, 2], bends, DEFAULT_TANGENT_LIMIT, FACES))).toEqual([1, 2]);
  });

  it("follows its limit: below the fillets' 11.25° it stays put, past 90° it takes the whole block", () => {
    expect(sorted(tangentChain([3], bends, 10, FACES))).toEqual([3]);
    expect(sorted(tangentChain([3], bends, 12, FACES))).toEqual(SIDES_AND_FILLETS);
    expect(sorted(tangentChain([3], bends, 89, FACES))).toEqual(SIDES_AND_FILLETS);
    expect(sorted(tangentChain([2], bends, 91, FACES))).toEqual([1, 2, ...SIDES_AND_FILLETS]);
  });

  it("goes round hidden faces, not through them, and keeps a selected face that is hidden", () => {
    // Fillets 8 and 9 hidden: from side 3 the chain reaches 7, 4 one way and 10, 6 the other.
    const shown = (tag: number) => tag !== 8 && tag !== 9;
    expect(sorted(tangentChain([3], bends, DEFAULT_TANGENT_LIMIT, FACES, shown))).toEqual([3, 4, 6, 7, 10]);
    // From hidden fillet 8, selected: on to 4, 7, 3, 10, 6 one way and 5 the other, where 9 stops it.
    expect(sorted(tangentChain([8], bends, DEFAULT_TANGENT_LIMIT, FACES, shown))).toEqual([3, 4, 5, 6, 7, 8, 10]);
  });

  it("stays on the body it starts on, where two bodies' faces meet flush", () => {
    // Two squares side by side in one plane, of two bodies, sharing their edge x = 1.
    const square = (tag: number, x0: number) => ({
      tag,
      positions: [x0, 0, 0, x0 + 1, 0, 0, x0 + 1, 1, 0, x0, 1, 0],
      triangles: [0, 1, 2, 0, 2, 3],
    });
    const flush = jointsOf(meshOf([square(1, 0), square(2, 1)]));
    expect(flush.get(1)?.get(2)?.bend).toBeCloseTo(0, 9);
    const faces = new Map<number, ExpandFace>([
      [1, { tag: 1, area: 1, bodies: [1] }],
      [2, { tag: 2, area: 1, bodies: [2] }],
    ]);
    expect(sorted(tangentChain([1], flush, DEFAULT_TANGENT_LIMIT, faces))).toEqual([1]);
    // A face both bodies share belongs to both.
    faces.set(2, { tag: 2, area: 1, bodies: [2, 1] });
    expect(sorted(tangentChain([1], flush, DEFAULT_TANGENT_LIMIT, faces))).toEqual([1, 2]);
  });
});

describe("Extend to adjacent (M22.9)", () => {
  const joints = jointsOf(filletedBlockMesh());
  const step = (from: Iterable<number>, limit = DEFAULT_TANGENT_LIMIT, shown?: (tag: number) => boolean) =>
    sorted(extendToAdjacent(from, joints, limit, FACES, shown));

  it("adds one ring at a time round the block, and four steps from a side are the whole chain", () => {
    // Side 3 meets fillets 7 and 10 at its ends (11.25°): one step.
    const one = step([3]);
    expect(one).toEqual([3, 7, 10]);
    // Then the sides beyond them, 4 and 6.
    const two = step(one);
    expect(two).toEqual([3, 4, 6, 7, 10]);
    // Then the fillets beyond those, 8 and 9.
    const three = step(two);
    expect(three).toEqual([3, 4, 6, 7, 8, 9, 10]);
    // Then side 5, opposite 3: every side and fillet, the tangent chain from 3.
    const four = step(three);
    expect(four).toEqual(SIDES_AND_FILLETS);
    expect(four).toEqual(sorted(tangentChain([3], joints, DEFAULT_TANGENT_LIMIT, FACES)));
    expect(step(four)).toEqual(four);
  });

  it("takes from a fillet the two sides it rounds, and nothing over a square edge", () => {
    expect(step([8])).toEqual([4, 5, 8]);
    expect(step([2])).toEqual([2]);
    expect(step([1, 2])).toEqual([1, 2]);
  });

  it("follows the angle limit: below 11.25° nothing, past 90° every face the top meets", () => {
    expect(step([3], 10)).toEqual([3]);
    expect(step([2], 91)).toEqual([2, ...SIDES_AND_FILLETS]);
    // The bottom does not meet the top, so a step from the top leaves it out.
    expect(step([2], 91)).not.toContain(1);
  });

  it("leaves out hidden faces, keeps a selected face that is hidden, and steps from it", () => {
    const shown = (tag: number) => tag !== 7;
    expect(step([3], DEFAULT_TANGENT_LIMIT, shown)).toEqual([3, 10]);
    expect(step([7], DEFAULT_TANGENT_LIMIT, shown)).toEqual([3, 4, 7]);
  });
});

describe("Flood blends (M22.9)", () => {
  const joints = jointsOf(filletedBlockMesh());
  const flood = (from: Iterable<number>, limit = DEFAULT_TANGENT_LIMIT, shown?: (tag: number) => boolean) =>
    sorted(floodBlends(from, joints, limit, FACES, shown) ?? []);

  it("tells the four fillets as the block's blends, and none of its flat faces", () => {
    // Each fillet meets the two sides it rounds along its straight rails, at 11.25° as drawn.
    expect(sorted(blendsOf(joints, DEFAULT_TANGENT_LIMIT, FACES))).toEqual([7, 8, 9, 10]);
    // Below 11.25° no fillet meets anything smoothly.
    expect(sorted(blendsOf(joints, 10, FACES))).toEqual([]);
  });

  it("takes from the top the four fillets it meets, though at a square edge", () => {
    expect(flood([2])).toEqual([2, 7, 8, 9, 10]);
    expect(flood([1, 3])).toEqual([1, 3, 7, 8, 9, 10]);
  });

  it("takes from a side the two fillets at its ends, and does not cross a flat face to another", () => {
    expect(flood([3])).toEqual([3, 7, 10]);
    // No fillet of the block meets another: from one, there is nothing to add.
    expect(flood([7])).toEqual([7]);
  });

  it("leaves out hidden fillets, and tells no blend below the fillets' 11.25°", () => {
    expect(flood([2], DEFAULT_TANGENT_LIMIT, (tag) => tag !== 8)).toEqual([2, 7, 9, 10]);
    expect(flood([2], 10)).toEqual([2]);
  });

  it("finds nothing to tell blends by on a geometry that records no radius", () => {
    const before = new Map([...FACES].map(([tag, { radius: _, ...face }]) => [tag, face]));
    expect(floodBlends([2], joints, DEFAULT_TANGENT_LIMIT, before)).toBeNull();
  });

  describe("on the blend block: two fillets in a row, and a bulge that is no fillet", () => {
    const blocks = jointsOf(blendBlockMesh());
    const from = (selected: Iterable<number>, faces = BLEND_BLOCK_FACES, limit = DEFAULT_TANGENT_LIMIT) =>
      sorted(floodBlends(selected, blocks, limit, faces) ?? []);

    it("tells the two fillets as blends, and not the split bulge", () => {
      expect(sorted(blendsOf(blocks, DEFAULT_TANGENT_LIMIT, BLEND_BLOCK_FACES))).toEqual([4, 5]);
    });

    it("takes the fillet joined to the selection and the fillet joined to that one", () => {
      // From side 3: fillet 4 at its end, then fillet 5 beyond it, and not side 6 beyond 5.
      expect(from([3])).toEqual([3, 4, 5]);
      expect(from([6])).toEqual([4, 5, 6]);
      expect(from([4])).toEqual([4, 5]);
      // The top meets both at a square edge.
      expect(from([2])).toEqual([2, 4, 5]);
    });

    it("never takes the bulge, which meets the sides at a corner and is one cylinder past its splits", () => {
      expect(from([8])).toEqual([8]);
      expect(from([10])).toEqual([10]);
      // The other ways do take it: one step from side 10 is nothing (51° and 90°), and from 8
      // the tangent chain runs along the whole bulge.
      expect(sorted(extendToAdjacent([10], blocks, DEFAULT_TANGENT_LIMIT, BLEND_BLOCK_FACES))).toEqual([10]);
      expect(sorted(tangentChain([8], blocks, DEFAULT_TANGENT_LIMIT, BLEND_BLOCK_FACES))).toEqual([7, 8, 9]);
      // Extend to adjacent from 3, one step at a time: 4, then 5, then 6, then nothing more.
      expect(sorted(extendToAdjacent([3], blocks, DEFAULT_TANGENT_LIMIT, BLEND_BLOCK_FACES))).toEqual([3, 4]);
      expect(sorted(tangentChain([3], blocks, DEFAULT_TANGENT_LIMIT, BLEND_BLOCK_FACES))).toEqual([3, 4, 5, 6]);
    });

    it("counts a smooth neighbour of another radius, a cylinder's rails alone, and a torus's every edge", () => {
      // Were the bulge's middle piece of another radius than its neighbours, it would meet two
      // faces smoothly that are not itself, and be a blend.
      const apart = new Map(BLEND_BLOCK_FACES);
      apart.set(8, { ...(BLEND_BLOCK_FACES.get(8) as ExpandFace), radius: 0.03 });
      expect(sorted(blendsOf(blocks, DEFAULT_TANGENT_LIMIT, apart))).toEqual([4, 5, 8]);
      // At 91° the bulge's end pieces meet the sides and the caps within the limit, but as a
      // cylinder they count only the side, met along a line: the caps meet them along arcs.
      expect(sorted(blendsOf(blocks, 91, BLEND_BLOCK_FACES))).toEqual([4, 5]);
      // Drawn as a torus, a piece counts every edge.
      const torus = new Map(BLEND_BLOCK_FACES);
      torus.set(7, { ...(BLEND_BLOCK_FACES.get(7) as ExpandFace), type: "other", gmshType: "Torus" });
      expect(sorted(blendsOf(blocks, 91, torus))).toEqual([4, 5, 7]);
    });
  });
});

describe("faces of the same area", () => {
  it("takes the three fillets of radius 5 mm and not the one of 8 mm", () => {
    expect(sorted(sameArea([7], FACES))).toEqual([7, 9, 10]);
    expect(sorted(sameArea([8], FACES))).toEqual([8]);
  });

  it("takes the bottom with the top, and no side with another, since every side differs", () => {
    expect(sorted(sameArea([2], FACES))).toEqual([1, 2]);
    for (const side of [3, 4, 5, 6]) expect(sorted(sameArea([side], FACES))).toEqual([side]);
  });

  it("matches each face selected, and leaves out hidden faces", () => {
    expect(sorted(sameArea([2, 7], FACES))).toEqual([1, 2, 7, 9, 10]);
    expect(sorted(sameArea([7], FACES, (tag) => tag !== 10))).toEqual([7, 9]);
  });

  it("counts areas within a thousandth of each other as the same", () => {
    const faces = new Map<number, ExpandFace>([
      [1, { tag: 1, area: 1, bodies: [1] }],
      [2, { tag: 2, area: 1.0009, bodies: [1] }],
      [3, { tag: 3, area: 1.0011, bodies: [2] }],
    ]);
    expect(sorted(sameArea([1], faces))).toEqual([1, 2]);
  });
});

describe("fillets of the same radius (M20.10d)", () => {
  it("takes the three fillets of radius 5 mm from one of them, and not the one of 8 mm", () => {
    expect(sorted(sameRadius([7], FACES) ?? [])).toEqual([7, 9, 10]);
    expect(sorted(sameRadius([9], FACES) ?? [])).toEqual([7, 9, 10]);
  });

  it("takes the 8 mm fillet alone, since no other face has its radius", () => {
    expect(sorted(sameRadius([8], FACES) ?? [])).toEqual([8]);
  });

  it("matches each face selected that has a radius, and keeps the flat faces selected as they are", () => {
    expect(sorted(sameRadius([3, 8, 10], FACES) ?? [])).toEqual([3, 7, 8, 9, 10]);
  });

  it("finds nothing to compare with when no face selected has a radius", () => {
    expect(sameRadius([1, 3], FACES)).toBeNull();
    // A geometry imported before the engine records no radius at all.
    const before = new Map([...FACES].map(([tag, { radius: _, ...face }]) => [tag, face]));
    expect(sameRadius([7], before)).toBeNull();
  });

  it("leaves out hidden faces, and counts radii within a thousandth of each other as the same", () => {
    expect(sorted(sameRadius([7], FACES, (tag) => tag !== 9) ?? [])).toEqual([7, 10]);
    const r = 5e-3;
    const close = new Map<number, ExpandFace>([
      [1, { tag: 1, area: 1, bodies: [1], radius: r }],
      [2, { tag: 2, area: 1, bodies: [2], radius: r * (1 + 0.9 * SAME_RADIUS_TOLERANCE) }],
      [3, { tag: 3, area: 1, bodies: [3], radius: r * (1 + 1.1 * SAME_RADIUS_TOLERANCE) }],
    ]);
    // On any body, as same area is.
    expect(sorted(sameRadius([1], close) ?? [])).toEqual([1, 2]);
  });
});

describe("the limit as typed", () => {
  it("takes a number of degrees from 0 to 90 and refuses anything else", () => {
    expect(tangentLimitOf("20")).toBe(20);
    expect(tangentLimitOf(" 7.5 ")).toBe(7.5);
    expect(tangentLimitOf("0")).toBe(0);
    expect(tangentLimitOf("90")).toBe(90);
    for (const text of ["", "-1", "91", "ten", "1e400"]) expect(tangentLimitOf(text)).toBeNull();
  });
});
