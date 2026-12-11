// SPDX-License-Identifier: AGPL-3.0-or-later
// The threshold filter (M17.3): neighbours across faces and the outside of the elements kept.

import { describe, expect, it } from "vitest";
import { parseVolumeMesh, type VolumeMesh } from "../src/viewer/section";
import { elementValues, faceNeighbours, thresholdSurface, type ThresholdSurface } from "../src/viewer/threshold";
import { boxMesh } from "./volumeBox";

/** Area of the surface's triangles, and whether each faces away from `inside`. */
function areaAndFacing(mesh: VolumeMesh, surface: ThresholdSurface, inside: readonly number[]): { area: number; outward: boolean } {
  const at = (v: number) => [0, 1, 2].map((i) => mesh.positions[3 * (surface.nodes[v] ?? 0) + i] ?? 0);
  let area = 0;
  let outward = true;
  for (let k = 0; k < surface.triangles.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map((i) => at(surface.triangles[k + i] ?? 0));
    const u = [0, 1, 2].map((i) => (b?.[i] ?? 0) - (a?.[i] ?? 0));
    const v = [0, 1, 2].map((i) => (c?.[i] ?? 0) - (a?.[i] ?? 0));
    const n = [
      (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
      (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
      (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
    ];
    area += Math.hypot(...n) / 2;
    const centre = [0, 1, 2].map((i) => ((a?.[i] ?? 0) + (b?.[i] ?? 0) + (c?.[i] ?? 0)) / 3 - (inside[i] ?? 0));
    outward &&= n.reduce((sum, x, i) => sum + x * (centre[i] ?? 0), 0) > 0;
  }
  return { area, outward };
}

describe("threshold filter (M17.3)", () => {
  it("pairs every inner face with the element across it", () => {
    for (const order of [1, 2] as const) {
      const mesh = parseVolumeMesh(boxMesh(2, order));
      const { first, across } = faceNeighbours(mesh);
      expect([...first.subarray(0, 3)]).toEqual([0, 4, 8]);
      // Each side of the cube is four cells of two triangles.
      expect(across.filter((e) => e === -1)).toHaveLength(6 * 8);
      across.forEach((other, i) => {
        if (other >= 0) expect([...across.subarray(4 * other, 4 * other + 4)]).toContain(Math.floor(i / 4));
      });
    }
  });

  it("draws the outside of the elements whose corner mean is in the range, facing out", () => {
    for (const order of [1, 2] as const) {
      const mesh = parseVolumeMesh(boxMesh(2, order));
      const x = new Float32Array(mesh.nodeCount);
      for (let n = 0; n < mesh.nodeCount; n++) x[n] = mesh.positions[3 * n] ?? 0;
      const means = elementValues(mesh, x);
      // x from 0 to 0.5 keeps the half-cube x < 0.5: its outside is 1 + 1 + 4 × 0.5.
      const half = thresholdSurface(mesh, faceNeighbours(mesh), means, 0, 0.5);
      expect(half.elementsKept).toBe(24);
      expect(half.elementsShown).toBe(48);
      const got = areaAndFacing(mesh, half, [0.25, 0.5, 0.5]);
      expect(got.area).toBeCloseTo(4, 10);
      expect(got.outward).toBe(true);
      expect(thresholdSurface(mesh, faceNeighbours(mesh), means, 2, 3).triangles).toHaveLength(0);
    }
  });

  it("leaves hidden bodies out", () => {
    const mesh = parseVolumeMesh(boxMesh(2, 2, true));
    const x = new Float32Array(mesh.nodeCount);
    const kept = thresholdSurface(mesh, faceNeighbours(mesh), elementValues(mesh, x), -1, 1, new Set([2]));
    expect(kept.elementsShown).toBe(24);
    expect(kept.elementsKept).toBe(24);
    // The lower half of the cube: 1 + 1 + 4 × 0.5.
    expect(areaAndFacing(mesh, kept, [0.5, 0.5, 0.25]).area).toBeCloseTo(4, 10);
  });
});
