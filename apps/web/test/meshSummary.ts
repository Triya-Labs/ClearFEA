// SPDX-License-Identifier: AGPL-3.0-or-later
// A mesh summary of known values (M20.9c, ADR-245): the one the mesh job would write for the
// quality file the worker's writer commits as packages/spec/fixtures/mesh-quality-v1.bin (four
// elements: one within every limit, one warned on both aspect rows, one failed on its Jacobian
// ratio that also warns on skewness, and a hexahedron warned on its largest angle).

import type { MeshQuality } from "@clearfea/spec";

const histogram = (...bins: number[]) => bins as [number, number, number, number, number, number, number, number, number, number];
const metric = (over: Partial<NonNullable<MeshQuality["metrics"]>[number]> & Pick<NonNullable<MeshQuality["metrics"]>[number], "metric" | "shape" | "count">) => ({
  min: 0,
  max: 1,
  mean: 0.5,
  std: 0.1,
  tail: 0,
  range: [0, 1] as [number, number],
  histogram: histogram(0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  worst: [],
  ...over,
});

/** The fixture's summary as the mesh job would write it. */
export const SUMMARY: MeshQuality = {
  shapeMin: 0.01,
  shapeMean: 0.5,
  shapeHistogram: histogram(1, 0, 0, 0, 0, 1, 0, 0, 0, 1),
  jacobianMin: 0.01,
  gate: {
    verdict: "fail",
    failedElements: 1,
    warnedElements: 2,
    rules: [
      { id: "jacobian_fail", level: "fail", unit: "elements", label: "Jacobian ratio at or below 0.025", count: 1 },
      { id: "duplicate_nodes", level: "fail", unit: "nodes", label: "Duplicate nodes", count: 0 },
      { id: "aspect_warn", level: "warn", unit: "elements", label: "Aspect ratio above 10", count: 1 },
      { id: "aspect_hard", level: "warn", unit: "elements", label: "Aspect ratio above 30", count: 1 },
      { id: "skewness_warn", level: "warn", unit: "elements", label: "Skewness above 0.9", count: 1 },
      { id: "max_angle_warn", level: "warn", unit: "elements", label: "Largest angle above the limit", count: 1 },
    ],
  },
  metrics: [
    metric({
      metric: "jacobian",
      shape: "tetrahedron",
      count: 3,
      min: 0.01,
      max: 1,
      range: [0, 1],
      histogram: histogram(1, 0, 0, 0, 0, 0, 0, 0, 0, 2),
      worst: [
        { element: 2, body: 1, value: 0.01 },
        { element: 1, body: 1, value: 0.9 },
        { element: 0, body: 1, value: 1 },
      ],
    }),
    metric({ metric: "jacobian", shape: "hexahedron", count: 1, min: 0.8, max: 0.8, worst: [{ element: 3, body: 2, value: 0.8 }] }),
    metric({
      metric: "aspect",
      shape: "tetrahedron",
      count: 3,
      min: 1.5,
      max: 31,
      range: [1, 31],
      histogram: histogram(2, 0, 0, 0, 0, 0, 0, 0, 0, 1),
      worst: [
        { element: 1, body: 1, value: 31 },
        { element: 2, body: 1, value: 2 },
        { element: 0, body: 1, value: 1.5 },
      ],
    }),
    metric({ metric: "max_angle", shape: "hexahedron", count: 1, min: 165, max: 165, range: [90, 180], worst: [{ element: 3, body: 2, value: 165 }] }),
    metric({ metric: "volume", shape: "tetrahedron", count: 3, min: 1e-9, max: 2e-9, range: [0, 2e-9] }),
  ],
};

