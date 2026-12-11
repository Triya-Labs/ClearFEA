// SPDX-License-Identifier: AGPL-3.0-or-later
// Volume mesh version 3 (M20.4a, ADR-212) beside the version 2 files that stored runs hold: the
// committed files of packages/spec/fixtures (worker/tests/test_volume_mesh.py writes the same
// bytes). volume-mesh-v2.bin is a stored run's mesh of two touching blocks, written before
// M20.4a; volume-mesh-v3.bin is the same mesh as version 3; volume-mesh-v3-hex.bin holds a
// block of 20-node hexahedra, which the viewer refuses until M20.7b.

import { describe, expect, it } from "vitest";
import type { ResultField, ResultFields } from "../src/viewer/resultFields";
import { nodeCsv, vtuParts } from "../src/viewer/resultExport";
import { cutMesh, parseVolumeMesh, type VolumeMesh, VolumeMeshError } from "../src/viewer/section";
import { elementValues, faceNeighbours, thresholdSurface } from "../src/viewer/threshold";
import { readFixture } from "./fixtures";

const SI = {
  length: "m",
  pressure: "Pa",
  force: "N",
  moment: "N·m",
  strain: "m/m",
  temperature: "K",
  heatFlux: "W/m²",
  heatFlow: "W",
  ratio: "1",
} as const;

/** Displacement and von Mises stress made from each node's position, so a cut and a threshold
 * have values that vary through the model. */
function fieldsFor(mesh: VolumeMesh): ResultFields {
  const n = mesh.nodeCount;
  const p = mesh.positions;
  const displacement = Float32Array.from({ length: 3 * n }, (_, i) => 1e-3 * (p[i] ?? 0));
  const vonMises = Float32Array.from({ length: n }, (_, k) => 1e6 * ((p[3 * k] ?? 0) + 2 * (p[3 * k + 2] ?? 0)));
  const fields = new Map<string, ResultField>([
    ["displacement", { kind: "length", components: 3, values: displacement }],
    ["vonMises", { kind: "pressure", components: 1, values: vonMises }],
  ]);
  return { vertexCount: n, fields };
}

/** The bounding box of the mesh's nodes. */
function bounds(mesh: VolumeMesh): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < mesh.nodeCount; k++) {
    for (let i = 0; i < 3; i++) {
      const x = mesh.positions[3 * k + i] ?? 0;
      lo[i] = Math.min(lo[i] ?? 0, x);
      hi[i] = Math.max(hi[i] ?? 0, x);
    }
  }
  return { lo, hi };
}

function sectionArea(points: Float32Array, triangles: Uint32Array): number {
  let area = 0;
  for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map((i) => triangles[k + i] ?? 0) as [number, number, number];
    const u = [0, 1, 2].map((i) => (points[3 * b + i] ?? 0) - (points[3 * a + i] ?? 0));
    const v = [0, 1, 2].map((i) => (points[3 * c + i] ?? 0) - (points[3 * a + i] ?? 0));
    area +=
      Math.hypot(
        (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
        (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
        (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
      ) / 2;
  }
  return area;
}

async function text(parts: BlobPart[]): Promise<string> {
  return new Blob(parts).text();
}

describe("a stored run's version 2 mesh and the same mesh as version 3", () => {
  const v2 = parseVolumeMesh(readFixture("volume-mesh-v2.bin"));
  const v3 = parseVolumeMesh(readFixture("volume-mesh-v3.bin"));

  it("opens both, with the same nodes, elements and bodies", () => {
    expect([v2.order, v2.nodeCount, v2.elementCount]).toEqual([2, 656, 292]);
    expect(v2.bodies).toEqual([
      { tag: 1, firstElement: 0, elementCount: 168 },
      { tag: 2, firstElement: 168, elementCount: 124 },
    ]);
    expect([v3.order, v3.nodeCount, v3.elementCount]).toEqual([2, 656, 292]);
    expect(v3.bodies).toEqual(v2.bodies);
    expect([...v3.positions]).toEqual([...v2.positions]);
    expect([...v3.elements]).toEqual([...v2.elements]);
  });

  it("cuts both alike, across the whole cross-section", () => {
    const { lo, hi } = bounds(v2);
    // Through both blocks, along the longest side, off any node layer.
    const axis = [0, 1, 2].reduce((best, i) => ((hi[i] ?? 0) - (lo[i] ?? 0) > (hi[best] ?? 0) - (lo[best] ?? 0) ? i : best), 0);
    const normal = [0, 0, 0] as [number, number, number];
    normal[axis] = 1;
    const plane = { normal, offset: (lo[axis] ?? 0) + 0.37 * ((hi[axis] ?? 0) - (lo[axis] ?? 0)) };
    const [old, now] = [cutMesh(v2, plane), cutMesh(v3, plane)];
    expect(now.elementsCut).toBeGreaterThan(0);
    expect(now).toEqual(old);
    // The blocks are boxes: the section is the rectangle of the two other sides.
    const sides = [0, 1, 2].filter((i) => i !== axis).map((i) => (hi[i] ?? 0) - (lo[i] ?? 0));
    expect(sectionArea(now.points, now.triangles)).toBeCloseTo((sides[0] ?? 0) * (sides[1] ?? 0), 9);
  });

  it("thresholds both alike", () => {
    const field = fieldsFor(v2).fields.get("vonMises")?.values ?? new Float32Array();
    const surfaces = [v2, v3].map((mesh) => {
      const values = elementValues(mesh, field);
      return thresholdSurface(mesh, faceNeighbours(mesh), values, 0, 2e4);
    });
    expect(surfaces[1]?.elementsKept).toBeGreaterThan(0);
    expect(surfaces[1]).toEqual(surfaces[0]);
  });

  it("exports both alike, a row per node and a cell per element", async () => {
    const nodes = fieldsFor(v2);
    expect(nodeCsv(v3, nodes, SI)).toEqual(nodeCsv(v2, nodes, SI));
    const [old, now] = await Promise.all([text(vtuParts(v2, nodes)), text(vtuParts(v3, nodes))]);
    expect(now).toBe(old);
    expect(now).toContain('NumberOfPoints="656" NumberOfCells="292"');
  });
});

describe("refusals", () => {
  it("refuses a mesh with hexahedra with a plain message until the viewer reads them", () => {
    const hex = readFixture("volume-mesh-v3-hex.bin");
    expect(() => parseVolumeMesh(hex)).toThrow(VolumeMeshError);
    expect(() => parseVolumeMesh(hex)).toThrow(
      "Body 1 of this run's mesh is meshed with 20-node hexahedra, which this viewer cannot yet cut, threshold or export.",
    );
  });

  it("refuses a damaged version 3 file and says what to do", () => {
    const good = readFixture("volume-mesh-v3.bin");
    expect(() => parseVolumeMesh(good.slice(0, good.byteLength - 4))).toThrow(/do not match its header.*Run the simulation again/);
    const view = new DataView(good);
    const blocks = 48 + view.getUint32(12, true) * 24 + view.getUint32(20, true) * 4;
    for (const [at, value, why] of [
      [blocks + 4, 5, /an element type no mesh holds yet/],
      [blocks + 4, 9, /an element type no mesh holds yet/],
      [blocks + 8, 4, /does not match its element type/],
      [blocks + 20 + 12, 167, /out of order/],
    ] as const) {
      const damaged = good.slice(0);
      new DataView(damaged).setUint32(at, value, true);
      expect(() => parseVolumeMesh(damaged)).toThrow(why);
    }
  });
});
