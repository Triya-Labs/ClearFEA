// SPDX-License-Identifier: AGPL-3.0-or-later
// Hexahedra in the browser's results tools (M20.7b, ADR-220): reading a mesh.bin that mixes
// 20-node hexahedra with 10-node tetrahedra, cutting it, iso-surfaces, the threshold and the VTK
// file, on hand-built meshes (test/mixedBox.ts) against values worked by hand.

import { describe, expect, it } from "vitest";
import { vtuParts } from "../src/viewer/resultExport";
import type { ResultField, ResultFields } from "../src/viewer/resultFields";
import {
  cutMesh,
  HEX_SUB_TETS,
  hexSubTets,
  isoSurface,
  parseVolumeMesh,
  type Section,
  sectionValues,
  type VolumeMesh,
  VolumeMeshError,
} from "../src/viewer/section";
import { elementValues, faceNeighbours, type ThresholdSurface, thresholdSurface } from "../src/viewer/threshold";
import { readFixture } from "./fixtures";
import { type MixedOptions, mixedMesh } from "./mixedBox";
import { readVtu } from "./readVtu";

type Vec = [number, number, number];

/** A unit cube of 2 × 2 × 2 hexahedra (body 1), and beside it, from x = 1 to 2, a unit cube of
 * 2 × 2 × 2 cubes of six tetrahedra each (body 2). */
const MIXED: MixedOptions = {
  hex: { divisions: [2, 2, 2], size: [1, 1, 1] },
  tet: { divisions: [2, 2, 2], size: [1, 1, 1], origin: [1, 0, 0] },
};

/** A shuffle of 0 to n - 1 from a fixed seed, so each run tries the same numberings. */
function shuffled(seed: number): (n: number) => number[] {
  return (n) => {
    let state = seed;
    const order = Array.from({ length: n }, (_, k) => k);
    for (let k = n - 1; k > 0; k--) {
      state = (state * 1103515245 + 12345) % 2147483648;
      const j = state % (k + 1);
      [order[k], order[j]] = [order[j] ?? 0, order[k] ?? 0];
    }
    return order;
  };
}

const sub = (a: readonly number[], b: readonly number[]): Vec => [0, 1, 2].map((i) => (a[i] ?? 0) - (b[i] ?? 0)) as Vec;
const cross = (u: Vec, v: Vec): Vec => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const dot = (u: readonly number[], v: readonly number[]) => (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0) + (u[2] ?? 0) * (v[2] ?? 0);

/** Total area of a section's triangles, whether each faces along `normal`, and the edges only one
 * triangle has (a section with no gap has them on the model's outside only). */
function measure(section: Section, normal: readonly number[]): { area: number; facing: boolean; open: [number, number][] } {
  const p = section.points;
  const at = (v: number) => [p[3 * v] ?? 0, p[3 * v + 1] ?? 0, p[3 * v + 2] ?? 0];
  let area = 0;
  let facing = true;
  const edges = new Map<string, number>();
  for (let k = 0; k < section.triangles.length; k += 3) {
    const [a = 0, b = 0, c = 0] = [0, 1, 2].map((i) => section.triangles[k + i] ?? 0);
    const n = cross(sub(at(b), at(a)), sub(at(c), at(a)));
    area += Math.hypot(...n) / 2;
    facing &&= dot(n, normal) > 0;
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = `${Math.min(x, y)},${Math.max(x, y)}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  const open = [...edges].filter(([, n]) => n === 1).map(([key]) => key.split(",").map(Number) as [number, number]);
  return { area, facing, open: open.map(([a, b]) => [a, b]) };
}

/** Whether a point lies on the outside of the box from `lo` to `hi`. */
const onBoxOutside = (q: readonly number[], lo: Vec, hi: Vec) =>
  ([0, 1, 2] as const).some((i) => Math.abs((q[i] ?? 0) - lo[i]) < 1e-9 || Math.abs((q[i] ?? 0) - hi[i]) < 1e-9);

function nodeField(mesh: VolumeMesh, f: (x: number, y: number, z: number) => number): Float32Array {
  const values = new Float32Array(mesh.nodeCount);
  const p = mesh.positions;
  for (let n = 0; n < mesh.nodeCount; n++) values[n] = f(p[3 * n] ?? 0, p[3 * n + 1] ?? 0, p[3 * n + 2] ?? 0);
  return values;
}

describe("reading a mesh that mixes hexahedra and tetrahedra", () => {
  it("reads each body's elements with its own number of nodes", () => {
    const mesh = parseVolumeMesh(mixedMesh(MIXED));
    expect([mesh.order, mesh.elementCount]).toEqual([2, 8 + 48]);
    expect(mesh.bodies).toEqual([
      { tag: 1, firstElement: 0, elementCount: 8 },
      { tag: 2, firstElement: 8, elementCount: 48 },
    ]);
    expect(mesh.start).toHaveLength(57);
    expect([mesh.start[1], mesh.start[8], mesh.start[9], mesh.start[56]]).toEqual([20, 160, 170, 640]);
    expect(mesh.elements).toHaveLength(640);
  });

  it("reads the format's own file of a hexahedron beside a tetrahedron", () => {
    const mesh = parseVolumeMesh(readFixture("volume-mesh-v3-hex.bin"));
    expect([...mesh.start]).toEqual([0, 20, 30]);
    expect(mesh.bodies.map((b) => b.tag)).toEqual([1, 2]);
    // The hexahedron is the unit cube: a cut across it is the unit square.
    const section = cutMesh(mesh, { normal: [0, 0, 1], offset: 0.3 }, new Set([2]));
    expect(measure(section, [0, 0, 1]).area).toBeCloseTo(1, 12);
  });

  it("refuses 8-node hexahedra, which the result reader refuses too", () => {
    // One 8-node hexahedron on the unit cube, order 1.
    const buffer = new ArrayBuffer(48 + 8 * 24 + 8 * 4 + 20);
    const view = new DataView(buffer);
    for (let i = 0; i < 4; i++) view.setUint8(i, "CFVM".charCodeAt(i));
    for (const [i, v] of [3, 1, 8, 1, 8, 1, 0, 0, 0, 0, 0].entries()) view.setUint32(4 + 4 * i, v, true);
    for (const [i, v] of [1, 3, 8, 0, 1].entries()) view.setUint32(48 + 8 * 24 + 32 + 4 * i, v, true);
    for (let k = 0; k < 8; k++) view.setUint32(48 + 8 * 24 + 4 * k, k, true);
    expect(() => parseVolumeMesh(buffer)).toThrow(VolumeMeshError);
    expect(() => parseVolumeMesh(buffer)).toThrow(
      "Body 1 of this run's mesh is meshed with 8-node hexahedra, which this viewer cannot cut, threshold or export.",
    );
  });
});

describe("a 20-node hexahedron's sub-cells", () => {
  /** The unit cube's hexahedron, its nodes numbered by `order`, taken through `map`. */
  function element(order: number[], map: (p: Vec) => Vec) {
    const mesh = parseVolumeMesh(mixedMesh({ hex: { divisions: [1, 1, 1], size: [1, 1, 1] }, renumber: () => order, place: map }));
    const out = new Uint8Array(4 * HEX_SUB_TETS);
    const count = hexSubTets(mesh.elements, 0, out);
    const node = (s: number, i: number) => mesh.elements[out[4 * s + i] ?? 0] ?? 0;
    const at = (n: number) => [mesh.positions[3 * n] ?? 0, mesh.positions[3 * n + 1] ?? 0, mesh.positions[3 * n + 2] ?? 0];
    const volumes = Array.from({ length: count }, (_, s) => {
      const [a, b, c, d] = [0, 1, 2, 3].map((i) => at(node(s, i)));
      return Math.abs(dot(sub(b ?? [], a ?? []), cross(sub(c ?? [], a ?? []), sub(d ?? [], a ?? [])))) / 6;
    });
    return { count, volumes };
  }

  it("fills the element: 22 sub-cells, the 8 at the corners an eighth of a corner's cube each, whatever the numbering", () => {
    // A parallelepiped: the unit cube through a linear map, so the volume is the map's determinant.
    const shear = (p: Vec): Vec => [2 * p[0] + 0.3 * p[1], 1.5 * p[1] + 0.2 * p[2], 0.8 * p[2] + 0.1 * p[0]];
    const determinant = 2 * 1.5 * 0.8 + 0.3 * 0.2 * 0.1;
    for (let seed = 1; seed <= 300; seed++) {
      const { count, volumes } = element(shuffled(seed)(20), shear);
      expect(count).toBe(22);
      expect(volumes.every((v) => v > 1e-3 * determinant)).toBe(true);
      // Each corner tetrahedron spans half of three edges: (1/2)³ / 6 of the element.
      for (const v of volumes.slice(0, 8)) expect(v).toBeCloseTo(determinant / 48, 12);
      expect(volumes.reduce((s, v) => s + v, 0)).toBeCloseTo(determinant, 12);
    }
  });

  it("splits a face as the element across it does, so the two meet without a gap", () => {
    // Two hexahedra sharing the face x = 1, under many numberings: the triangles the left one's
    // sub-cells put on that face are the right one's, and cover it.
    for (let seed = 1; seed <= 100; seed++) {
      const mesh = parseVolumeMesh(mixedMesh({ hex: { divisions: [2, 1, 1], size: [2, 1, 1] }, renumber: shuffled(seed) }));
      const faces = [0, 1].map((e) => {
        const out = new Uint8Array(4 * HEX_SUB_TETS);
        const base = mesh.start[e] ?? 0;
        const count = hexSubTets(mesh.elements, base, out);
        const found = new Set<string>();
        for (let s = 0; s < count; s++) {
          const nodes = [0, 1, 2, 3].map((i) => mesh.elements[base + (out[4 * s + i] ?? 0)] ?? 0);
          const middle = nodes.filter((n) => Math.abs((mesh.positions[3 * n] ?? 0) - 1) < 1e-12);
          if (middle.length === 3) found.add(middle.sort((p, q) => p - q).join(","));
        }
        return found;
      });
      expect([...(faces[0] ?? [])].sort()).toEqual([...(faces[1] ?? [])].sort());
      // Four corner triangles and the middle quadrilateral in two.
      expect(faces[0]?.size).toBe(6);
    }
  });
});

describe("cutting a mixed mesh", () => {
  it("covers the cross-section of either body or both, facing the cut-away side, with no gap inside", () => {
    for (const seed of [0, 7, 42]) {
      const mesh = parseVolumeMesh(mixedMesh({ ...MIXED, ...(seed === 0 ? {} : { renumber: shuffled(seed) }) }));
      const cases: [Vec, number, number][] = [
        // Through the hexahedra only, through the tetrahedra only, and along both.
        [[1, 0, 0], 0.3, 1],
        [[1, 0, 0], 1.37, 1],
        [[0, 1, 0], 0.37, 2],
        [[0, 0, -1], -0.61, 2],
      ];
      for (const [normal, offset, area] of cases) {
        const section = cutMesh(mesh, { normal, offset });
        const got = measure(section, normal);
        expect(got.area).toBeCloseTo(area, 10);
        expect(got.facing).toBe(true);
        // An edge with a triangle on one side only lies on a body's outside.
        const p = section.points;
        for (const [a, b] of got.open) {
          const [qa, qb] = [a, b].map((v) => [p[3 * v] ?? 0, p[3 * v + 1] ?? 0, p[3 * v + 2] ?? 0]);
          const inHex = (qa?.[0] ?? 0) <= 1 + 1e-9 && (qb?.[0] ?? 0) <= 1 + 1e-9;
          const [lo, hi]: [Vec, Vec] = inHex ? [[0, 0, 0], [1, 1, 1]] : [[1, 0, 0], [2, 1, 1]];
          expect(onBoxOutside(qa ?? [], lo, hi) && onBoxOutside(qb ?? [], lo, hi)).toBe(true);
        }
      }
    }
  });

  it("counts the hexahedra the plane passes through and leaves a hidden body out", () => {
    const mesh = parseVolumeMesh(mixedMesh(MIXED));
    // x = 0.3 passes through the four hexahedra of the first layer; y = 0.37 through four
    // hexahedra and 24 tetrahedra (four cubes of six).
    expect(cutMesh(mesh, { normal: [1, 0, 0], offset: 0.3 }).elementsCut).toBe(4);
    expect(cutMesh(mesh, { normal: [0, 1, 0], offset: 0.37 }).elementsCut).toBe(4 + 24);
    const hexOnly = cutMesh(mesh, { normal: [0, 1, 0], offset: 0.37 }, new Set([2]));
    expect(hexOnly.elementsCut).toBe(4);
    expect(measure(hexOnly, [0, 1, 0]).area).toBeCloseTo(1, 10);
  });

  it("draws a linear field exactly on the hexahedra and uses their mid-edge nodes' own values", () => {
    const mesh = parseVolumeMesh(mixedMesh({ ...MIXED, renumber: shuffled(3) }));
    const field = (x: number, y: number, z: number) => 1 + 2 * x - 3 * y + 0.5 * z;
    const values = nodeField(mesh, field);
    const section = cutMesh(mesh, { normal: [0, 0, 1], offset: 0.3 });
    const drawn = sectionValues(section, values);
    for (let v = 0; v < drawn.length; v++) {
      const [x, y, z] = [0, 1, 2].map((i) => section.points[3 * v + i] ?? 0) as Vec;
      expect(drawn[v]).toBeCloseTo(field(x, y, z), 5);
    }
    // A value only one mid-edge node of a hexahedron carries (node 10, on its edge from corner
    // 0 up to corner 4) shows on the section through it, at that node.
    const bump = new Float32Array(mesh.nodeCount);
    const middle = mesh.elements[(mesh.start[3] ?? 0) + 10] ?? 0;
    bump[middle] = 1;
    const through = cutMesh(mesh, { normal: [0, 0, 1], offset: mesh.positions[3 * middle + 2] ?? 0 });
    expect(Math.max(...sectionValues(through, bump))).toBeCloseTo(1, 6);
  });

  it("follows a curved model through its mid-edge nodes: the quarter tube's ring", () => {
    // A quarter of a tube, bore a = 50 mm, outside b = 80 mm, hexahedra up to z = 30 mm and
    // tetrahedra above, every node on its circle. A layer of nodes is cut into the ring between
    // two polygons, each of 2n chords of the quarter circle (n elements round it, a corner
    // and a mid-edge node on each): area n · sin(π / 4n) · (b² - a²).
    const [a, b] = [0.05, 0.08];
    const tube = (p: Vec): Vec => [(a + p[0]) * Math.cos(p[1]), (a + p[0]) * Math.sin(p[1]), p[2]];
    const mesh = parseVolumeMesh(
      mixedMesh({
        hex: { divisions: [4, 8, 3], size: [b - a, Math.PI / 2, 0.03] },
        tet: { divisions: [5, 12, 4], size: [b - a, Math.PI / 2, 0.03], origin: [0, 0, 0.03] },
        place: tube,
        renumber: shuffled(11),
      }),
    );
    const ring = (n: number) => n * Math.sin(Math.PI / (4 * n)) * (b * b - a * a);
    const layer = (z: number) => {
      // A node's own height, so the plane passes exactly through the layer.
      let best = 0;
      for (let k = 0; k < mesh.nodeCount; k++) {
        if (Math.abs((mesh.positions[3 * k + 2] ?? 0) - z) < Math.abs((mesh.positions[3 * best + 2] ?? 0) - z)) best = k;
      }
      return mesh.positions[3 * best + 2] ?? 0;
    };
    for (const [z, n] of [
      [0.01, 8],
      [0.02, 8],
      [0.045, 12],
    ] as const) {
      const got = measure(cutMesh(mesh, { normal: [0, 0, 1], offset: layer(z) }), [0, 0, 1]);
      // Section points are single precision, as the viewer draws them: within 1e-7 of the area.
      expect(Math.abs(got.area / ring(n) - 1)).toBeLessThan(1e-7);
      expect(got.facing).toBe(true);
    }
    // Between layers of hexahedra: every vertex lies on the plane and inside the ring.
    const between = cutMesh(mesh, { normal: [0, 0, 1], offset: 0.013 });
    for (let v = 0; v < between.t.length; v++) {
      const r = Math.hypot(between.points[3 * v] ?? 0, between.points[3 * v + 1] ?? 0);
      expect(r).toBeGreaterThan(a * Math.cos(Math.PI / 32) - 1e-7);
      expect(r).toBeLessThan(b + 1e-7);
      expect(between.points[3 * v + 2]).toBeCloseTo(0.013, 7);
    }
  });
});

describe("iso-surfaces through hexahedra", () => {
  it("finds where a linear field takes a value in either body, facing the larger values", () => {
    const mesh = parseVolumeMesh(mixedMesh({ ...MIXED, renumber: shuffled(5) }));
    const values = nodeField(mesh, (x, y) => x + 0.5 * y);
    // x + y / 2 = 0.7 crosses the hexahedra's cube in a rectangle √1.25 by 1; at 1.6 the
    // tetrahedra's.
    for (const level of [0.7, 1.6]) {
      const iso = isoSurface(mesh, values, level);
      const got = measure(iso, [1, 0.5, 0]);
      expect(got.area).toBeCloseTo(Math.sqrt(1.25), 5);
      expect(got.facing).toBe(true);
      for (let v = 0; v < iso.t.length; v++) {
        expect((iso.points[3 * v] ?? 0) + 0.5 * (iso.points[3 * v + 1] ?? 0)).toBeCloseTo(level, 6);
      }
    }
  });
});

describe("the threshold on hexahedra", () => {
  function area(mesh: VolumeMesh, surface: ThresholdSurface, inside: readonly number[]) {
    const at = (v: number) => [0, 1, 2].map((i) => mesh.positions[3 * (surface.nodes[v] ?? 0) + i] ?? 0);
    let total = 0;
    let outward = true;
    for (let k = 0; k < surface.triangles.length; k += 3) {
      const [a = [], b = [], c = []] = [0, 1, 2].map((i) => at(surface.triangles[k + i] ?? 0));
      const n = cross(sub(b, a), sub(c, a));
      total += Math.hypot(...n) / 2;
      const centre = [0, 1, 2].map((i) => ((a[i] ?? 0) + (b[i] ?? 0) + (c[i] ?? 0)) / 3 - (inside[i] ?? 0));
      outward &&= dot(n, centre) > 0;
    }
    return { total, outward };
  }

  it("pairs each inner face of the hexahedra with the element across it", () => {
    const mesh = parseVolumeMesh(mixedMesh({ ...MIXED, renumber: shuffled(9) }));
    const { first, across } = faceNeighbours(mesh);
    expect([first[1], first[8], first[9], first[56]]).toEqual([6, 48, 52, 48 + 192]);
    // Outside: each of the hexahedra's cube sides is four faces; each of the tetrahedra's is
    // four squares of two triangles. The bodies have nodes of their own, so none meet.
    expect(across.filter((e) => e === -1)).toHaveLength(6 * 4 + 6 * 8);
    for (let e = 0; e < 8; e++) {
      for (let f = 0; f < 6; f++) {
        const other = across[6 * e + f] ?? -1;
        if (other >= 0) {
          expect(other).toBeLessThan(8);
          expect([...across.subarray(6 * other, 6 * other + 6)]).toContain(e);
        }
      }
    }
  });

  it("keeps hexahedra by their eight corners' mean and draws their outside, six triangles a face, facing out", () => {
    const mesh = parseVolumeMesh(mixedMesh({ ...MIXED, renumber: shuffled(13) }));
    const means = elementValues(mesh, nodeField(mesh, (x) => x));
    // The first layer of hexahedra has corners at x = 0 and 0.5.
    expect([means[0], means[1]]).toEqual([0.25, 0.75]);
    const neighbours = faceNeighbours(mesh);
    const half = thresholdSurface(mesh, neighbours, means, 0, 0.5);
    expect([half.elementsKept, half.elementsShown]).toEqual([4, 56]);
    // The slab x from 0 to 0.5: four faces of each of its four elements are outside.
    expect(half.triangles).toHaveLength(4 * 4 * 6 * 3);
    const slab = area(mesh, half, [0.25, 0.5, 0.5]);
    expect(slab.total).toBeCloseTo(1 + 1 + 4 * 0.5, 12);
    expect(slab.outward).toBe(true);
    // Both bodies whole: two unit cubes with faces of their own at x = 1.
    expect(area(mesh, thresholdSurface(mesh, neighbours, means, 0, 2), [1, 0.5, 0.5]).total).toBeCloseTo(12, 12);
    expect(thresholdSurface(mesh, neighbours, means, 0, 2, new Set([2])).elementsShown).toBe(8);
  });
});

describe("the VTK file of a mixed mesh", () => {
  function fields(mesh: VolumeMesh): ResultFields {
    const n = mesh.nodeCount;
    const make = (kind: string, components: number, scale: number): ResultField => ({
      kind,
      components,
      values: Float32Array.from({ length: n * components }, (_, i) => scale * (i + 1)),
    });
    return {
      vertexCount: n,
      fields: new Map([
        ["displacement", make("length", 3, 1e-6)],
        ["vonMises", make("pressure", 1, 1e6)],
      ]),
    };
  }

  it("writes the hexahedra as VTK's quadratic hexahedra, mid-edge nodes on VTK's edges, read back", async () => {
    const mesh = parseVolumeMesh(mixedMesh({ ...MIXED, renumber: shuffled(17) }));
    const { head, arrays } = await readVtu(vtuParts(mesh, fields(mesh)));
    expect(head).toContain(`<Piece NumberOfPoints="${mesh.nodeCount}" NumberOfCells="56">`);
    const types = arrays.get("types")?.data;
    const offsets = arrays.get("offsets")?.data;
    const connectivity = arrays.get("connectivity")?.data;
    const body = arrays.get("body")?.data;
    if (types === undefined || offsets === undefined || connectivity === undefined || body === undefined) throw new Error("arrays missing");
    expect(Array.from({ length: 56 }, (_, e) => types.getUint8(e))).toEqual([...Array(8).fill(25), ...Array(48).fill(24)]);
    expect([0, 7, 8, 55].map((e) => offsets.getInt32(4 * e, true))).toEqual([20, 160, 170, 640]);
    expect(connectivity.byteLength).toBe(640 * 4);
    expect([0, 7, 8, 55].map((e) => body.getInt32(4 * e, true))).toEqual([1, 1, 2, 2]);
    // VTK_QUADRATIC_HEXAHEDRON: corners 0 to 3 round the bottom and 4 to 7 above them, then the
    // mid-edge nodes of (0,1), (1,2), (2,3), (3,0), (4,5), (5,6), (6,7), (7,4), (0,4), (1,5),
    // (2,6), (3,7) (VTK's vtkQuadraticHexahedron).
    const vtkEdges = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 4],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ] as const;
    const p = mesh.positions;
    for (let e = 0; e < 8; e++) {
      const node = (k: number) => connectivity.getInt32((20 * e + k) * 4, true);
      const at = (k: number) => [0, 1, 2].map((c) => p[3 * node(k) + c] ?? 0);
      vtkEdges.forEach(([a, b], k) => {
        const middle = [0, 1, 2].map((c) => ((at(a)[c] ?? 0) + (at(b)[c] ?? 0)) / 2);
        expect(at(8 + k)).toEqual(middle);
      });
      // Corners as in mesh.bin, so the cell keeps its positive volume: corner 4 above corner 0,
      // and 0, 1, 3 turning counter-clockwise seen from above.
      for (let k = 0; k < 8; k++) expect(node(k)).toBe(mesh.elements[20 * e + k]);
      expect(dot(cross(sub(at(1), at(0)), sub(at(3), at(0))), sub(at(4), at(0)))).toBeGreaterThan(0);
    }
  });
});
