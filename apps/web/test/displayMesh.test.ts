// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  DisplayMeshError,
  faceAtTriangle,
  faceOutlines,
  parseDisplayMesh,
  triangleEdges,
} from "../src/viewer/displayMesh";
import { readFixture } from "./fixtures";

// Written by the worker's writer; worker/tests/test_display.py checks it byte for byte.
const fixture = () => readFixture("display-two-faces.bin");

/** The fixture with some bytes changed. */
function patched(edit: (view: DataView) => void, length?: number): ArrayBuffer {
  const source = new Uint8Array(fixture());
  const copy = new Uint8Array(length ?? source.length);
  copy.set(source.subarray(0, copy.length));
  edit(new DataView(copy.buffer));
  return copy.buffer;
}

describe("display mesh reader", () => {
  it("reads the worker's file: faces in tag order, each with its own vertices", () => {
    const mesh = parseDisplayMesh(fixture());
    expect(mesh.faces).toEqual([
      { tag: 3, firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 },
      { tag: 7, firstVertex: 3, vertexCount: 4, firstTriangle: 1, triangleCount: 2 },
    ]);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 3, 4, 5, 3, 5, 6]);
    expect(mesh.positions.length).toBe(21);
    // Metres, as written: the triangle sits at z = 0.02, the square's far corner at 0.1, 0.05.
    expect(mesh.positions[2]).toBeCloseTo(0.02, 7);
    expect(mesh.positions[15]).toBeCloseTo(0.1, 7);
    expect(mesh.positions[16]).toBeCloseTo(0.05, 7);
  });

  it("resolves a picked triangle to its face tag", () => {
    const mesh = parseDisplayMesh(fixture());
    expect(faceAtTriangle(mesh, 0)?.tag).toBe(3);
    expect(faceAtTriangle(mesh, 1)?.tag).toBe(7);
    expect(faceAtTriangle(mesh, 2)?.tag).toBe(7);
    expect(faceAtTriangle(mesh, 3)).toBeNull();
  });

  it("outlines each face along its own boundary, not its inner diagonals", () => {
    const outline = faceOutlines(parseDisplayMesh(fixture()));
    // Three edges for the triangle and four for the square; the square's diagonal is shared.
    expect(outline.length).toBe((3 + 4) * 2 * 3);
  });

  it("lists every element edge once per face, the shared diagonal included", () => {
    const edges = triangleEdges(parseDisplayMesh(fixture()));
    expect(edges.length).toBe((3 + 5) * 2 * 3);
  });

  it("refuses a file that is not a display mesh", () => {
    expect(() => parseDisplayMesh(patched((v) => v.setUint8(0, 0x58)))).toThrow(DisplayMeshError);
    expect(() => parseDisplayMesh(new ArrayBuffer(8))).toThrow(/shorter than its header/);
  });

  it("refuses a version it does not know, and says how to get a newer viewer", () => {
    expect(() => parseDisplayMesh(patched((v) => v.setUint32(4, 3, true)))).toThrow(
      /version 3.*Reload the page/,
    );
    // A version 2 file without its sides is damaged.
    expect(() => parseDisplayMesh(patched((v) => v.setUint32(4, 2, true)))).toThrow(/do not match its header/);
  });

  it("refuses a truncated file", () => {
    const short = fixture().byteLength - 4;
    expect(() => parseDisplayMesh(patched(() => {}, short))).toThrow(/do not match its header/);
  });

  it("refuses a face whose triangles use another face's vertices", () => {
    // Indices start after the 20-byte header and 7 vertices; point the first one at vertex 5.
    expect(() => parseDisplayMesh(patched((v) => v.setUint32(20 + 7 * 12, 5, true)))).toThrow(
      /face 3 uses vertices outside its own range/,
    );
  });
});

// The same two faces in version 2 (M20.56, ADR-314), the square marked as one quadrilateral: its
// triangles keep their outer sides and leave out the diagonal between them. Written by the
// worker's writer; worker/tests/test_display.py checks it byte for byte.
const quadFixture = () => readFixture("display-quad-sides.bin");

describe("display mesh reader, version 2", () => {
  it("reads which sides of each triangle are element edges", () => {
    const mesh = parseDisplayMesh(quadFixture());
    const plain = parseDisplayMesh(fixture());
    expect(mesh.faces).toEqual(plain.faces);
    expect(Array.from(mesh.indices)).toEqual(Array.from(plain.indices));
    expect(Array.from(mesh.positions)).toEqual(Array.from(plain.positions));
    expect(Array.from(mesh.sides ?? [])).toEqual([0b111, 0b011, 0b110]);
    expect(plain.sides).toBeUndefined();
  });

  it("draws a quadrilateral's four sides as element edges and not its diagonal", () => {
    const mesh = parseDisplayMesh(quadFixture());
    const edges = triangleEdges(mesh);
    // Three edges for the triangle and four for the square, where version 1 drew five.
    expect(edges.length).toBe((3 + 4) * 2 * 3);
    // The square's diagonal runs from (0, 0, 0) to (0.1, 0.05, 0): no segment joins them.
    const segments = Array.from({ length: edges.length / 6 }, (_, k) => Array.from(edges.subarray(k * 6, k * 6 + 6)));
    const diagonal = (s: number[]) =>
      s[2] === 0 && s[5] === 0 && Math.hypot((s[0] ?? 0) - (s[3] ?? 0), (s[1] ?? 0) - (s[4] ?? 0)) > 0.11;
    expect(segments.filter(diagonal)).toEqual([]);
    // The outlines, which never drew the diagonal, are the same as version 1's.
    expect(Array.from(faceOutlines(mesh))).toEqual(Array.from(faceOutlines(parseDisplayMesh(fixture()))));
  });

  it("keeps the sides when the faces drawn are a part of the file's", () => {
    const mesh = parseDisplayMesh(quadFixture());
    const square = mesh.faces.filter((face) => face.tag === 7);
    expect(triangleEdges({ ...mesh, faces: square }).length).toBe(4 * 2 * 3);
  });

  it("draws a side that one triangle leaves out and another of its face has", () => {
    const mesh = parseDisplayMesh(quadFixture());
    const sides = new Uint8Array([0b111, 0b011, 0b111]);
    expect(triangleEdges({ ...mesh, sides }).length).toBe((3 + 5) * 2 * 3);
  });

  it("refuses a file whose sides are cut off or name a side a triangle does not have", () => {
    const source = new Uint8Array(quadFixture());
    expect(() => parseDisplayMesh(source.slice(0, source.length - 1).buffer)).toThrow(/do not match its header/);
    const wrong = source.slice();
    wrong[wrong.length - 1] = 8;
    expect(() => parseDisplayMesh(wrong.buffer)).toThrow(/side that does not exist/);
  });
});
