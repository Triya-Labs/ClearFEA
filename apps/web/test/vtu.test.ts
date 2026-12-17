// SPDX-License-Identifier: AGPL-3.0-or-later
// The run's bundle for ParaView (SPEC 11.9; M21.11, ADR-307): the collection names a VTU per
// step (a static run's one, a modal run's one per mode with that mode's shape to warp by), the
// surface is a VTP with every surface field and each triangle's face, and the ZIP is read back
// by its central directory with a reader written here from the format's description.

import { describe, expect, it } from "vitest";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import { vtpParts } from "../src/viewer/resultExport";
import { parseResultFields, type ResultField, type ResultFields } from "../src/viewer/resultFields";
import { parseVolumeMesh, type VolumeMesh } from "../src/viewer/section";
import { bundleSteps, MODE_SHAPE, pvdText, readmeText, vtuBundle } from "../src/viewer/vtu";
import { readFixture } from "./fixtures";
import { readVtu } from "./readVtu";
import { twoFacesFields } from "./resultFiles";
import { boxMesh } from "./volumeBox";

/** Each stored file of a ZIP by its name, read from the central directory (APPNOTE 4.3.12). */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  expect(end).toBeGreaterThanOrEqual(0);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, Uint8Array>();
  for (let k = 0; k < count; k++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    expect(view.getUint16(at + 10, true)).toBe(0); // stored
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    files.set(name, bytes.subarray(data, data + size));
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

function fieldsFor(mesh: VolumeMesh, modes: number): ResultFields {
  const n = mesh.nodeCount;
  const field = (kind: string, components: number, scale: number): ResultField => ({
    kind,
    components,
    values: Float32Array.from({ length: n * components }, (_, i) => scale * (i + 1)),
  });
  if (modes > 0) return { vertexCount: n, fields: new Map(Array.from({ length: modes }, (_, k) => [`mode${k + 1}`, field("length", 3, k + 1)])) };
  return { vertexCount: n, fields: new Map([["displacement", field("length", 3, 1e-6)], ["vonMises", field("pressure", 1, 1e6)]]) };
}

const surface = { mesh: parseDisplayMesh(readFixture("display-two-faces.bin")), fields: parseResultFields(twoFacesFields()) };

describe("the bundle's steps", () => {
  const mesh = parseVolumeMesh(boxMesh(1, 2));

  it("gives a static run one step of every field and a modal run a step per mode", () => {
    const one = bundleSteps(fieldsFor(mesh, 0), null);
    expect(one.map((s) => [s.file, s.time, s.vectors])).toEqual([["step-1.vtu", 1, "displacement"]]);
    const modes = bundleSteps(fieldsFor(mesh, 3), [10, 20, 30]);
    expect(modes.map((s) => [s.file, s.time])).toEqual([
      ["mode-1.vtu", 1],
      ["mode-2.vtu", 2],
      ["mode-3.vtu", 3],
    ]);
    expect([...(modes[1]?.fields.fields.keys() ?? [])]).toEqual([MODE_SHAPE]);
    expect(modes[1]?.fields.fields.get(MODE_SHAPE)?.values[0]).toBe(2);
    expect(() => bundleSteps({ vertexCount: mesh.nodeCount, fields: new Map() }, [10])).toThrow(/mode shapes/);
  });

  it("writes the collection and the read-me", () => {
    const modes = bundleSteps(fieldsFor(mesh, 2), [12.5, 40]);
    expect(pvdText(modes)).toContain('<DataSet timestep="2" group="" part="0" file="mode-2.vtu"/>');
    const readme = readmeText("abcd1234", modes, [12.5, 40]);
    expect(readme).toContain("mode 2: 40 Hz");
    expect(readme).toContain("case.pvd");
    expect(readme).not.toMatch(/pass|fail|complian/i);
  });
});

describe("the surface file", () => {
  it("writes the surface's triangles, their faces and every surface field", async () => {
    const { head, arrays } = await readVtu(vtpParts(surface.mesh, surface.fields));
    expect(head).toContain('<Piece NumberOfPoints="7" NumberOfVerts="0" NumberOfLines="0" NumberOfStrips="0" NumberOfPolys="3">');
    expect(head).toContain('<PointData Vectors="displacement (m)">');
    expect(arrays.get("face")?.data.getInt32(0, true)).toBe(3);
    expect(arrays.get("face")?.data.getInt32(8, true)).toBe(7);
    expect(arrays.get("offsets")?.data.getInt32(8, true)).toBe(9);
    expect(arrays.get("connectivity")?.data.getInt32(4 * 8, true)).toBe(6);
    expect(arrays.get("Points")?.data.getFloat32(4 * 3, true)).toBeCloseTo(0.1, 6);
    expect(arrays.get("vonMises (Pa)")?.data.getFloat32(4 * 6, true)).toBeCloseTo(90e6, 0);
  });

  it("refuses surface values that do not match the surface", () => {
    expect(() => vtpParts(surface.mesh, { ...surface.fields, vertexCount: 3 })).toThrow(/Run the simulation again/);
  });
});

describe("the ZIP", () => {
  it("holds the collection, a VTU per mode, the surface and the read-me", async () => {
    const mesh = parseVolumeMesh(boxMesh(1, 2));
    const blob = await vtuBundle("abcd1234", mesh, fieldsFor(mesh, 2), surface, [12.5, 40], new Date("2026-12-17T10:00:00Z"));
    const files = unzip(new Uint8Array(await blob.arrayBuffer()));
    expect([...files.keys()]).toEqual(["case.pvd", "mode-1.vtu", "mode-2.vtu", "surface.vtp", "README.txt"]);
    const { head, arrays } = await readVtu([files.get("mode-2.vtu") as Uint8Array<ArrayBuffer>]);
    expect(head).toContain(`<PointData Vectors="${MODE_SHAPE}">`);
    expect(arrays.get(MODE_SHAPE)?.data.getFloat32(0, true)).toBe(2);
    expect(new TextDecoder().decode(files.get("case.pvd"))).toContain('file="mode-1.vtu"');
  });
});
