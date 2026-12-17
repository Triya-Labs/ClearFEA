// SPDX-License-Identifier: AGPL-3.0-or-later
// Statistics per face and per body (SPEC 11.3; M21.11, ADR-307). A body's integral takes the
// element's own interpolation and 27 Gauss points: a quadratic field on straight-sided 20-node
// hexahedra and 10-node tetrahedra integrates exactly, and on curved elements whose nodes a
// quadratic map has moved, the volume is the integral of that map's Jacobian, a cubic, which
// both rules take exactly. A face's integral is over the triangles as drawn, the value linear
// on each, so a linear field integrates exactly.

import { describe, expect, it } from "vitest";
import { bodyStatistics, surfaceStatistics } from "../src/viewer/integrals";
import { parseVolumeMesh, type VolumeMesh } from "../src/viewer/section";
import { type MixedOptions, mixedMesh } from "./mixedBox";
import { boxMesh } from "./volumeBox";

type Vec = [number, number, number];

const MIXED: MixedOptions = {
  hex: { divisions: [2, 2, 2], size: [1, 1, 1] },
  tet: { divisions: [2, 2, 2], size: [1, 1, 1], origin: [1, 0, 0] },
};

const nodeAt = (mesh: VolumeMesh, n: number): Vec => [mesh.positions[3 * n] ?? 0, mesh.positions[3 * n + 1] ?? 0, mesh.positions[3 * n + 2] ?? 0];

const nodeField = (mesh: VolumeMesh, f: (p: Vec) => number) => Float64Array.from({ length: mesh.nodeCount }, (_, n) => f(nodeAt(mesh, n)));

/** A complete quadratic in x, y, z. */
const quadratic = ([x, y, z]: Vec) => 1 + 2 * x - y + 3 * z + x * x - 2 * y * z + 0.5 * z * z + x * y;

describe("statistics over a body", () => {
  const mesh = parseVolumeMesh(mixedMesh(MIXED));

  it("integrates a quadratic field exactly on hexahedra and tetrahedra", () => {
    const values = nodeField(mesh, quadratic);
    // Over [0, 1]³: 1 + 1 - 1/2 + 3/2 + 1/3 - 1/2 + 1/6 + 1/4 = 3.25.
    const hex = bodyStatistics(mesh, 1, values);
    expect(hex?.size).toBeCloseTo(1, 12);
    expect(hex?.integral).toBeCloseTo(3.25, 12);
    expect(hex?.mean).toBeCloseTo(3.25, 12);
    // Over [1, 2] × [0, 1]²: 1 + 3 - 1/2 + 3/2 + 7/3 - 1/2 + 1/6 + 3/4 = 7.75.
    const tet = bodyStatistics(mesh, 2, values);
    expect(tet?.size).toBeCloseTo(1, 12);
    expect(tet?.integral).toBeCloseTo(7.75, 12);
  });

  it("gives the range over the body's own nodes, with where each end is", () => {
    const values = nodeField(mesh, ([x, y, z]) => x + 10 * y - z);
    const hex = bodyStatistics(mesh, 1, values);
    expect(hex?.min.value).toBeCloseTo(-1, 12);
    expect(hex?.min.position).toEqual([0, 0, 1]);
    expect(hex?.max.value).toBeCloseTo(11, 12);
    expect(hex?.max.position).toEqual([1, 1, 0]);
    // 3 × 3 × 3 corners and 54 mid-edge nodes.
    expect(hex?.points).toBe(81);
    const tet = bodyStatistics(mesh, 2, values);
    expect(tet?.max.value).toBeCloseTo(12, 12);
    expect(tet?.max.position).toEqual([2, 1, 0]);
  });

  it("takes the volume of curved elements as their map gives it", () => {
    // φ moves every node, mid-edge nodes onto the curves, so each element's map is φ: the volume
    // is the integral of det Dφ = 1 - 0.0048 x² - 0.016 y z + 0.00096 x y².
    const phi = ([x, y, z]: Vec): Vec => [x + 0.1 * y * y, y + 0.08 * z * x, z + 0.06 * x * y];
    const curved = parseVolumeMesh(mixedMesh({ ...MIXED, place: phi }));
    const ones = new Float64Array(curved.nodeCount).fill(1);
    expect(bodyStatistics(curved, 1, ones)?.size).toBeCloseTo(1 - 0.0048 / 3 - 0.004 + 0.00096 / 6, 12);
    expect(bodyStatistics(curved, 2, ones)?.size).toBeCloseTo(1 - (0.0048 * 7) / 3 - 0.004 + (0.00096 * 1.5) / 3, 12);
    expect(bodyStatistics(curved, 2, ones)?.integral).toBeCloseTo(bodyStatistics(curved, 2, ones)?.size ?? 0, 14);
  });

  it("integrates first-order tetrahedra and each body of a split box", () => {
    const linear = parseVolumeMesh(boxMesh(4, 1, true));
    const values = nodeField(linear, ([x, y, z]) => 2 * x + y - 4 * z);
    // Body 1 is z below one half: ∫ (2x + y - 4z) = 1/2 (1 + 1/2) - 4 · 1/8 = 0.25.
    const lower = bodyStatistics(linear, 1, values);
    expect(lower?.size).toBeCloseTo(0.5, 12);
    expect(lower?.integral).toBeCloseTo(0.25, 12);
    // Body 2, z from one half to one: 0.75 - 4 · 3/8 = -0.75.
    expect(bodyStatistics(linear, 2, values)?.integral).toBeCloseTo(-0.75, 12);
  });

  it("gives nothing for a body the mesh does not have", () => {
    expect(bodyStatistics(mesh, 9, new Float64Array(mesh.nodeCount))).toBeNull();
  });
});

describe("statistics over a face", () => {
  // A 2 × 1 rectangle in the plane z = 3, as four triangles round a middle vertex.
  const positions = new Float32Array([0, 0, 3, 2, 0, 3, 2, 1, 3, 0, 1, 3, 1, 0.5, 3]);
  const indices = new Uint32Array([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);
  const values = Float64Array.from({ length: 5 }, (_, v) => 3 * (positions[3 * v] ?? 0) - (positions[3 * v + 1] ?? 0) + 1);

  it("integrates a linear field exactly over the triangles", () => {
    const stats = surfaceStatistics(positions, indices, 0, 4, values);
    // ∫ (3x - y + 1) over [0, 2] × [0, 1] = 6 - 1 + 2 = 7.
    expect(stats?.size).toBeCloseTo(2, 6);
    expect(stats?.integral).toBeCloseTo(7, 6);
    expect(stats?.mean).toBeCloseTo(3.5, 6);
    expect(stats?.min).toEqual({ value: 0, position: [0, 1, 3] });
    expect(stats?.max).toEqual({ value: 7, position: [2, 0, 3] });
    expect(stats?.points).toBe(5);
  });

  it("takes only the face's own triangles", () => {
    const half = surfaceStatistics(positions, indices, 1, 1, values);
    expect(half?.size).toBeCloseTo(0.5, 6);
    expect(half?.points).toBe(3);
    expect(surfaceStatistics(positions, indices, 0, 0, values)).toBeNull();
  });
});
