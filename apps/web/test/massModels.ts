// SPDX-License-Identifier: AGPL-3.0-or-later
// Bodies for the mass properties and measure tests (M20.10e), drawn as the import's display mesh
// draws them: each face its own run of vertices and triangles, a node on an edge the same point in
// every face it bounds. Every value the tests expect is worked by hand in their comments.

import type { DisplayMesh } from "../src/viewer/displayMesh";
import { meshOf } from "./filletedBlock";

const MM = 1e-3;

type Patch = { tag: number; positions: number[]; triangles: number[] };

/**
 * The six faces of a box from lo to hi (mm), tagged from `first` in the order x-, x+, y-, y+, z-,
 * z+, each two triangles wound out of the box. `inward` winds them into it (a cavity's walls).
 */
export function boxPatches(lo: readonly number[], hi: readonly number[], first: number, inward = false): Patch[] {
  const [x0, y0, z0] = lo as [number, number, number];
  const [x1, y1, z1] = hi as [number, number, number];
  // Corners counter-clockwise seen from outside.
  const quads: number[][][] = [
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
    [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
  ];
  return quads.map((corners, k) => ({
    tag: first + k,
    positions: corners.flatMap((c) => c.map((v) => v * MM)),
    triangles: inward ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3],
  }));
}

/** One mesh of several bodies' patches, faces in tag order. */
export function meshOfPatches(patches: readonly Patch[], flipped: readonly number[] = []): DisplayMesh {
  return meshOf([...patches].sort((a, b) => a.tag - b.tag), flipped);
}

/** Every face's box as topology.json gives it, in metres, from the patches. */
export function boxesOf(patches: readonly Patch[]): Map<number, number[]> {
  return new Map(
    patches.map((patch) => {
      const lo = [0, 1, 2].map((i) => Math.min(...patch.positions.filter((_, k) => k % 3 === i)));
      const hi = [0, 1, 2].map((i) => Math.max(...patch.positions.filter((_, k) => k % 3 === i)));
      return [patch.tag, [...lo, ...hi]];
    }),
  );
}

/**
 * A cylinder of radius r and height h (mm) on the z axis from z = 0, its side in `steps` facets:
 * face 1 the bottom, 2 the top, 3 the side.
 */
export function cylinderPatches(r: number, h: number, steps: number): Patch[] {
  const ring = Array.from({ length: steps }, (_, k) => {
    const angle = (2 * Math.PI * k) / steps;
    return [r * Math.cos(angle) * MM, r * Math.sin(angle) * MM];
  });
  const cap = (tag: number, z: number): Patch => {
    const positions = [0, 0, z * MM, ...ring.flatMap(([x, y]) => [x as number, y as number, z * MM])];
    const triangles: number[] = [];
    for (let k = 0; k < steps; k++) {
      const a = 1 + k;
      const b = 1 + ((k + 1) % steps);
      triangles.push(...(z === 0 ? [0, b, a] : [0, a, b]));
    }
    return { tag, positions, triangles };
  };
  const positions = ring.flatMap(([x, y]) => [x as number, y as number, 0, x as number, y as number, h * MM]);
  const triangles: number[] = [];
  for (let k = 0; k < steps; k++) {
    const a = 2 * k;
    const b = 2 * ((k + 1) % steps);
    triangles.push(a, b, b + 1, a, b + 1, a + 1);
  }
  return [cap(1, 0), cap(2, h), { tag: 3, positions, triangles }];
}
