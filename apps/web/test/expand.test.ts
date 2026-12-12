// SPDX-License-Identifier: AGPL-3.0-or-later
// Expand selection (M19.11c, ADR-201) on a filleted block whose faces are counted by hand
// (filletedBlock.ts): the tangent chain round its sides and fillets, its limit, the faces of the
// same area, and (M20.10d) the fillets of the same radius.
import { describe, expect, it } from "vitest";
import {
  bendsOf,
  DEFAULT_TANGENT_LIMIT,
  type ExpandFace,
  SAME_RADIUS_TOLERANCE,
  sameArea,
  sameRadius,
  tangentChain,
  tangentLimitOf,
} from "../src/viewer/expand";
import { FILLETED_BLOCK_FACES as FACES, filletedBlockMesh, meshOf } from "./filletedBlock";

const sorted = (tags: Iterable<number>) => [...tags].sort((a, b) => a - b);
const SIDES_AND_FILLETS = [3, 4, 5, 6, 7, 8, 9, 10];

describe("bends between faces", () => {
  const bends = bendsOf(filletedBlockMesh());

  it("finds which faces meet along an edge, and only those", () => {
    // Each side meets the top, the bottom and the fillet at each end; each fillet the top, the
    // bottom and the side at each end; the top and bottom meet all eight but not each other.
    expect(sorted(bends.get(3)?.keys() ?? [])).toEqual([1, 2, 7, 10]);
    expect(sorted(bends.get(8)?.keys() ?? [])).toEqual([1, 2, 4, 5]);
    expect(sorted(bends.get(2)?.keys() ?? [])).toEqual(SIDES_AND_FILLETS);
    expect(bends.get(1)?.has(2)).toBe(false);
  });

  it("measures a square edge at 90° and a fillet's tangent edge at half a step of its drawing", () => {
    expect(bends.get(3)?.get(2)).toBeCloseTo(90, 4);
    expect(bends.get(7)?.get(1)).toBeCloseTo(90, 4);
    // The fillet is drawn in steps of 22.5°: its first step leaves the side at 11.25° (to the
    // float32 precision of a display mesh).
    expect(bends.get(3)?.get(7)).toBeCloseTo(11.25, 4);
    expect(bends.get(8)?.get(5)).toBeCloseTo(11.25, 4);
    // The same either way round.
    expect(bends.get(7)?.get(3)).toBe(bends.get(3)?.get(7));
  });

  it("measures the same whichever way a face's triangles are wound", () => {
    const flipped = bendsOf(filletedBlockMesh([2, 4, 8]));
    for (const [face, row] of bends) {
      for (const [other, bend] of row) expect(flipped.get(face)?.get(other)).toBeCloseTo(bend, 9);
    }
  });
});

describe("the tangent chain", () => {
  const bends = bendsOf(filletedBlockMesh());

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
    const flush = bendsOf(meshOf([square(1, 0), square(2, 1)]));
    expect(flush.get(1)?.get(2)).toBeCloseTo(0, 9);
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
