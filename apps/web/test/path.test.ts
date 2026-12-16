// SPDX-License-Identifier: AGPL-3.0-or-later
// Plot over path (SPEC 11.3, M21.5, ADR-285). SPEC 19.5's check for the tool: values along a path
// equal probes at the same points, exactly. A probe shows a node's own value, so a path whose
// samples fall on nodes must give those nodes' values, whatever they are; here every node has a
// value of its own drawn from a fixed seed. Between nodes, a sample takes the element's own
// quadratic interpolation: a quadratic field on straight-sided 10-node tetrahedra and 20-node
// hexahedra comes back exactly, and on curved elements (nodes moved by a quadratic map) the
// point found is the one the element's map takes there.

import { describe, expect, it } from "vitest";
import {
  DEFAULT_SAMPLES,
  MAX_SAMPLES,
  PathError,
  type Point3,
  pathExtremes,
  pathLength,
  pathPositions,
  pathValues,
  pointName,
  samplePath,
  shapeFunctions,
  valueAt,
} from "../src/viewer/path";
import { pathCsv } from "../src/viewer/resultExport";
import { parseVolumeMesh, type VolumeMesh } from "../src/viewer/section";
import { type MixedOptions, mixedMesh } from "./mixedBox";
import { boxMesh } from "./volumeBox";

type Vec = [number, number, number];

/** A unit cube of 2 × 2 × 2 20-node hexahedra (body 1) and beside it, from x = 1 to 2, a unit
 * cube of 2 × 2 × 2 cubes of six 10-node tetrahedra (body 2), each body with nodes of its own. */
const MIXED: MixedOptions = {
  hex: { divisions: [2, 2, 2], size: [1, 1, 1] },
  tet: { divisions: [2, 2, 2], size: [1, 1, 1], origin: [1, 0, 0] },
};

const nodeAt = (mesh: VolumeMesh, n: number): Vec => [mesh.positions[3 * n] ?? 0, mesh.positions[3 * n + 1] ?? 0, mesh.positions[3 * n + 2] ?? 0];

function nodeField(mesh: VolumeMesh, f: (p: Vec) => number): Float32Array {
  return Float32Array.from({ length: mesh.nodeCount }, (_, n) => f(nodeAt(mesh, n)));
}

/** Numbers from a fixed seed, in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** A complete quadratic in x, y, z. */
const quadratic = ([x, y, z]: readonly number[]) =>
  1 + 2 * (x ?? 0) - (y ?? 0) + 3 * (z ?? 0) + (x ?? 0) ** 2 - 2 * (y ?? 0) * (z ?? 0) + 0.5 * (z ?? 0) ** 2 + (x ?? 0) * (y ?? 0);

/** The nodes no other node shares a place with (the two bodies' nodes meet at x = 1). */
function lonelyNodes(mesh: VolumeMesh): number[] {
  const seen = new Map<string, number>();
  for (let n = 0; n < mesh.nodeCount; n++) {
    const key = nodeAt(mesh, n).join(",");
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return Array.from({ length: mesh.nodeCount }, (_, n) => n).filter((n) => seen.get(nodeAt(mesh, n).join(",")) === 1);
}

describe("values along a path equal probes at the same points (SPEC 19.5)", () => {
  const mesh = parseVolumeMesh(mixedMesh(MIXED));
  const random = seeded(7);
  // Every node a value of its own, so only the node itself can give it.
  const values = Float32Array.from({ length: mesh.nodeCount }, () => 1000 * (random() - 0.5));
  const nodes = lonelyNodes(mesh);

  it("gives each node's own value at a sample on it, on hexahedra and tetrahedra alike", () => {
    expect(nodes.length).toBeGreaterThan(100);
    let compared = 0;
    for (let k = 0; k + 1 < nodes.length; k += 3) {
      const a = nodes[k] ?? 0;
      const b = nodes[(k * 7 + 11) % nodes.length] ?? 0;
      if (a === b) continue;
      // Two samples: the path's ends, each on a node, as two probes are.
      const samples = samplePath(mesh, [nodeAt(mesh, a), nodeAt(mesh, b)], 2);
      const along = pathValues(samples, values);
      expect(along[0]).toBe(values[a]);
      expect(along[1]).toBe(values[b]);
      compared += 2;
    }
    expect(compared).toBeGreaterThan(100);
  });

  it("gives every node's value where evenly spaced samples fall on the nodes of a line of the mesh", () => {
    // Along y = 0.5, z = 0.5 through both bodies: nodes every 0.25 in the hexahedra, and the
    // tetrahedra's corners and mid-edge nodes every 0.25 too where the cubes' edges run along x.
    const samples = samplePath(mesh, [[0, 0.5, 0.5], [0.75, 0.5, 0.5]], 4);
    const along = pathValues(samples, values);
    for (let k = 0; k < 4; k++) {
      const p: Vec = [0.25 * k, 0.5, 0.5];
      const node = nodes.find((n) => nodeAt(mesh, n).every((c, i) => c === p[i]));
      expect(node).toBeDefined();
      expect(along[k]).toBe(values[node ?? 0]);
    }
  });

  it("takes a point given as a probe's float32 copy of a node as that node", () => {
    const node = nodes[17] ?? 0;
    const other = nodes[60] ?? 0;
    const asProbe = (n: number): Point3 => nodeAt(mesh, n).map((c) => Math.fround(c + 1e-9)) as Vec;
    const samples = samplePath(mesh, [asProbe(node), asProbe(other)], 5);
    expect(samples.points[0]).toEqual(nodeAt(mesh, node));
    expect(samples.points[1]).toEqual(nodeAt(mesh, other));
    const along = pathValues(samples, values);
    expect(along[0]).toBe(values[node]);
    expect(along[4]).toBe(values[other]);
    // The point's own place in the mesh gives the same.
    const corner = samples.corners[0];
    expect(corner).not.toBeNull();
    expect(valueAt(corner ?? { element: 0, body: 0, nodes: [], weights: [] }, values)).toBe(values[node]);
  });

  it("leaves a point a visible distance from a node where it was given", () => {
    const node = nodes[17] ?? 0;
    const off: Vec = nodeAt(mesh, node).map((c, i) => (i === 0 ? c + 1e-4 : c)) as Vec;
    const samples = samplePath(mesh, [off, [0.5, 0.5, 0.5]], 2);
    expect(samples.points[0]).toEqual(off);
  });
});

describe("between nodes, the element's own interpolation", () => {
  it("gives a quadratic field exactly on straight-sided hexahedra and tetrahedra", () => {
    const mesh = parseVolumeMesh(mixedMesh(MIXED));
    const values = nodeField(mesh, quadratic);
    const samples = samplePath(mesh, [[0.03, 0.07, 0.11], [1.97, 0.93, 0.89]], 57);
    expect(samples.outside).toBe(0);
    const along = pathValues(samples, values);
    for (let k = 0; k < samples.count; k++) {
      const p = [0, 1, 2].map((c) => samples.positions[3 * k + c] ?? 0);
      // The node values are float32; the interpolation of them is held to their rounding.
      expect(Math.abs((along[k] ?? 0) - quadratic(p))).toBeLessThan(2e-6 * 10);
    }
    // A sample in the hexahedra and one in the tetrahedra.
    const bodies = new Set([...samples.element].map((e) => (e < 8 ? 1 : 2)));
    expect(bodies).toEqual(new Set([1, 2]));
  });

  it("is not the small tetrahedra's straight interpolation, which misses a quadratic between nodes", () => {
    // The centre of a straight 10-node tetrahedron's small tetrahedron lies between nodes; there
    // x² read straight across it is off by a share of the element's size squared.
    const mesh = parseVolumeMesh(boxMesh(1, 2));
    const values = nodeField(mesh, ([x]) => x * x);
    const samples = samplePath(mesh, [[0.31, 0.12, 0.05], [0.69, 0.88, 0.95]], 9);
    const along = pathValues(samples, values);
    for (let k = 0; k < samples.count; k++) {
      const x = samples.positions[3 * k] ?? 0;
      expect(along[k]).toBeCloseTo(x * x, 6);
    }
  });

  it("finds the point a curved element's map takes there", () => {
    // Every node moved by a quadratic map, mid-edge nodes onto the curves: each element's map is
    // then that map exactly, so the point φ(q) of an element is the straight point q of it, and
    // a field quadratic in the straight coordinates comes back exactly there.
    const phi = ([x, y, z]: Vec): Vec => [x + 0.1 * y * y, y + 0.08 * z * x, z + 0.06 * x * y];
    const straight = parseVolumeMesh(mixedMesh(MIXED));
    const curved = parseVolumeMesh(mixedMesh({ ...MIXED, place: phi }));
    const values = nodeField(straight, quadratic);
    const random = seeded(3);
    for (let trial = 0; trial < 40; trial++) {
      const q: Vec = [0.02 + 1.96 * random(), 0.02 + 0.96 * random(), 0.02 + 0.96 * random()];
      const samples = samplePath(curved, [phi(q), phi([1, 0.5, 0.5])], 2);
      expect(samples.element[0]).toBeGreaterThanOrEqual(0);
      expect(Math.abs((pathValues(samples, values)[0] ?? 0) - quadratic(q))).toBeLessThan(2e-5);
    }
  });

  it("reads linear tetrahedra linearly", () => {
    const mesh = parseVolumeMesh(boxMesh(2, 1));
    const values = nodeField(mesh, ([x, y, z]) => 3 * x - 2 * y + z + 4);
    const samples = samplePath(mesh, [[0.1, 0.2, 0.3], [0.9, 0.7, 0.6]], 11);
    pathValues(samples, values).forEach((v, k) => {
      const [x = 0, y = 0, z = 0] = [0, 1, 2].map((c) => samples.positions[3 * k + c] ?? 0);
      expect(v).toBeCloseTo(3 * x - 2 * y + z + 4, 5);
    });
  });
});

describe("the samples", () => {
  const mesh = parseVolumeMesh(mixedMesh(MIXED));

  it("are evenly spaced along a polyline, from its first point to its last", () => {
    const points: Point3[] = [
      [0.1, 0.1, 0.1],
      [0.1, 0.9, 0.1],
      [1.9, 0.9, 0.1],
    ];
    expect(pathLength(points)).toBeCloseTo(0.8 + 1.8, 12);
    const samples = samplePath(mesh, points, 27);
    expect(samples.length).toBeCloseTo(2.6, 12);
    expect(samples.at).toEqual([0, expect.closeTo(0.8, 12), expect.closeTo(2.6, 12)]);
    expect([...samples.positions.slice(0, 3)]).toEqual([0.1, 0.1, 0.1]);
    expect([...samples.positions.slice(-3)]).toEqual([1.9, 0.9, 0.1]);
    for (let k = 0; k < 27; k++) expect(samples.distance[k]).toBeCloseTo((2.6 * k) / 26, 12);
    // The eighth sample (2.6 · 8 / 26 = 0.8 along) is the corner of the polyline.
    expect([0, 1, 2].map((c) => samples.positions[3 * 8 + c])).toEqual([0.1, expect.closeTo(0.9, 12), 0.1]);
    expect(samples.outside).toBe(0);
  });

  it("have no value outside the model", () => {
    const samples = samplePath(mesh, [[-1, 0.5, 0.5], [3, 0.5, 0.5]], 41);
    const along = pathValues(samples, nodeField(mesh, quadratic));
    // x = -1 + 0.1 k: below 0 for k < 10, above 2 for k > 30; on the model's faces at k = 10 and 30.
    expect(samples.outside).toBe(20);
    expect([...along].map(Number.isNaN)).toEqual(Array.from({ length: 41 }, (_, k) => k < 10 || k > 30));
    expect(samples.corners).toEqual([null, null]);
    expect(pathExtremes(along)).toEqual({ min: 10, max: 30 });
  });

  it("are moved by the displacement drawn, inside the model only", () => {
    const samples = samplePath(mesh, [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5]], 3);
    const u = new Float32Array(3 * mesh.nodeCount);
    for (let n = 0; n < mesh.nodeCount; n++) u.set([0.001, -0.002, 0.003], 3 * n);
    const moved = pathPositions(samples, u, 10);
    expect([...moved.slice(0, 3)]).toEqual([-0.5, 0.5, 0.5].map(Math.fround));
    expect([...moved.slice(3)].map((v) => Number(v.toFixed(6)))).toEqual([0.01, 0.48, 0.53, 0.51, 0.48, 0.53]);
  });

  it("are refused with what to do when the path cannot be sampled", () => {
    expect(() => samplePath(mesh, [[0, 0, 0]], 5)).toThrow(new PathError("A path needs two points or more."));
    expect(() => samplePath(mesh, [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5]], 5)).toThrow(
      "The path's points are all at one place. Move one of them.",
    );
    expect(() => samplePath(mesh, [[0, 0, 0], [1, 1, 1]], 1)).toThrow("Take 2 to 10,000 points along the path.");
    expect(() => samplePath(mesh, [[0, 0, 0], [1, 1, 1]], MAX_SAMPLES + 1)).toThrow(PathError);
    expect(() => samplePath(mesh, [[0, 0, 0], [1, 1, 1]], 2.5)).toThrow(PathError);
    expect(DEFAULT_SAMPLES).toBe(101);
  });

  it("names the path's points A, B, ... Z, then A2", () => {
    expect([0, 1, 25, 26, 27].map(pointName)).toEqual(["A", "B", "Z", "A2", "B2"]);
  });
});

describe("shape functions", () => {
  for (const npe of [4, 10, 20] as const) {
    it(`of the ${npe}-node element are 1 at their own node and 0 at the others, and their derivatives are theirs`, () => {
      const corners: Vec[] =
        npe === 20
          ? [
              [-1, -1, -1],
              [1, -1, -1],
              [1, 1, -1],
              [-1, 1, -1],
              [-1, -1, 1],
              [1, -1, 1],
              [1, 1, 1],
              [-1, 1, 1],
            ]
          : [
              [0, 0, 0],
              [1, 0, 0],
              [0, 1, 0],
              [0, 0, 1],
            ];
      const edges =
        npe === 20
          ? [[0, 1], [0, 3], [0, 4], [1, 2], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 7], [5, 6], [6, 7]]
          : npe === 10
            ? [[0, 1], [1, 2], [2, 0], [3, 0], [3, 2], [3, 1]]
            : [];
      const natural: Vec[] = [
        ...corners,
        ...edges.map(([a = 0, b = 0]) => [0, 1, 2].map((c) => ((corners[a]?.[c] ?? 0) + (corners[b]?.[c] ?? 0)) / 2) as Vec),
      ];
      const n = new Float64Array(20);
      natural.forEach((xi, i) => {
        shapeFunctions(npe, xi, n);
        for (let j = 0; j < npe; j++) expect((n[j] ?? 0) + 0).toBe(i === j ? 1 : 0);
      });
      // At an inner point: they add up to 1, and each derivative is its difference quotient.
      const xi: Vec = npe === 20 ? [0.3, -0.2, 0.45] : [0.2, 0.15, 0.3];
      const d = new Float64Array(60);
      shapeFunctions(npe, xi, n, d);
      expect([...n.slice(0, npe)].reduce((a, b) => a + b, 0)).toBeCloseTo(1, 14);
      const h = 1e-6;
      const up = new Float64Array(20);
      const down = new Float64Array(20);
      for (let c = 0; c < 3; c++) {
        shapeFunctions(npe, xi.map((v, k) => (k === c ? v + h : v)) as Vec, up);
        shapeFunctions(npe, xi.map((v, k) => (k === c ? v - h : v)) as Vec, down);
        for (let j = 0; j < npe; j++) expect(d[3 * j + c]).toBeCloseTo(((up[j] ?? 0) - (down[j] ?? 0)) / (2 * h), 8);
      }
    });
  }
});

describe("the path's CSV file", () => {
  it("gives each sample's distance and position in the length unit shown and the value in its unit, empty outside", () => {
    const mesh = parseVolumeMesh(mixedMesh(MIXED));
    const samples = samplePath(mesh, [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5]], 3);
    const values = nodeField(mesh, () => 2.5e6);
    const csv = pathCsv(samples, pathValues(samples, values), { label: "Von Mises stress", kind: "pressure", unit: "MPa" }, "mm");
    expect(csv).toBe(
      "﻿distance (mm),x (mm),y (mm),z (mm),Von Mises stress (MPa)\r\n" +
        "0,-500,500,500,\r\n" +
        "500,0,500,500,2.5\r\n" +
        "1000,500,500,500,2.5\r\n",
    );
  });

  it("quotes a quantity's name with a comma and writes a ratio without a unit", () => {
    const mesh = parseVolumeMesh(mixedMesh(MIXED));
    const samples = samplePath(mesh, [[0.5, 0.5, 0.5], [0.6, 0.5, 0.5]], 2);
    const values = nodeField(mesh, () => 3);
    const csv = pathCsv(samples, pathValues(samples, values), { label: 'Normal stress σrr, cylindrical about "Bore"', kind: "pressure", unit: "Pa" }, "m");
    expect(csv.split("\r\n")[0]).toBe('﻿distance (m),x (m),y (m),z (m),"Normal stress σrr, cylindrical about ""Bore"" (Pa)"');
    const ratio = pathCsv(samples, pathValues(samples, values), { label: "Safety factor against yield", kind: "ratio", unit: "1" }, "m");
    expect(ratio.split("\r\n")[0]?.endsWith(",Safety factor against yield")).toBe(true);
  });
});
