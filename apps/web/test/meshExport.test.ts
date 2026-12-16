// SPDX-License-Identifier: AGPL-3.0-or-later
// Mesh export (M20.10h, ADR-273): each format written for a mixed mesh of 20-node hexahedra and
// 10-node tetrahedra and read back by the readers written for the test (readMeshFiles.ts). Each
// element read back is held to the node order its format documents, written here from the
// formats' descriptions and not from the writer: its corners are the mesh element's corners and
// each mid-edge node is the mesh's node between the two corners the format names. The committed
// files of packages/spec/fixtures/mesh-export/ are the export of volume-mesh-v3-hex.bin, which
// worker/tests/test_mesh_export_files.py has Gmsh read; CLEARFEA_WRITE_FIXTURES=1 writes them.

/// <reference types="node" />
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  elementKinds,
  type ExportOptions,
  faceGroups,
  fortranD,
  MeshExportError,
  type MeshFormat,
  meshFile,
  meshFileChunks,
  meshFileName,
  nastranReal,
  smallFieldCard,
} from "../src/viewer/meshExport";
import { parseVolumeMesh, type VolumeMesh } from "../src/viewer/section";
import { readFixture } from "./fixtures";
import { mixedMesh } from "./mixedBox";
import { type ReadElement, type ReadMesh, readBdf, readMsh, readUnv, readVtk } from "./readMeshFiles";

const METRES: ExportOptions = { unit: "m", factor: 1, bodyNames: new Map([[1, "Block"], [2, "Cap"]]), title: "Mixed fixture" };
const MILLIMETRES: ExportOptions = { ...METRES, unit: "mm", factor: 0.001 };

// ---------------------------------------------------------------------------------------------
// The formats' node orders, from their own descriptions. `corners[k]` is the place in the file's
// list of the element's corner k (corners in Gmsh's order: the four of a tetrahedron, the bottom
// four of a hexahedron then the four above them); `mids` gives a place and the two corners whose
// edge's middle node is there.

type Layout = { corners: number[]; mids: [number, number, number][] };
const plainCorners = (n: number) => Array.from({ length: n }, (_, k) => k);

/** Gmsh (mesh.bin): the 10-node tetrahedron's edges (0,1), (1,2), (2,0), (3,0), (3,2), (3,1); the
 * 20-node hexahedron's mid-edge node 8 + k on edge k of volume-mesh.md's list. */
const GMSH_TET: Layout = { corners: plainCorners(4), mids: [[4, 0, 1], [5, 1, 2], [6, 2, 0], [7, 3, 0], [8, 3, 2], [9, 3, 1]] };
const HEX_EDGE_LIST = [
  [0, 1],
  [0, 3],
  [0, 4],
  [1, 2],
  [1, 5],
  [2, 3],
  [2, 6],
  [3, 7],
  [4, 5],
  [4, 7],
  [5, 6],
  [6, 7],
] as const;
const GMSH_HEX: Layout = { corners: plainCorners(8), mids: HEX_EDGE_LIST.map(([a, b], k) => [8 + k, a, b]) };
const GMSH_TRI: Layout = { corners: plainCorners(3), mids: [[3, 0, 1], [4, 1, 2], [5, 2, 0]] };
const GMSH_QUAD: Layout = { corners: plainCorners(4), mids: [[4, 0, 1], [5, 1, 2], [6, 2, 3], [7, 3, 0]] };

/** VTK's quadratic tetrahedron: edges (0,1), (1,2), (2,0), (0,3), (1,3), (2,3); its quadratic
 * hexahedron: the bottom's four edges, the top's, then the four upright ones. */
const VTK_TET: Layout = { corners: plainCorners(4), mids: [[4, 0, 1], [5, 1, 2], [6, 2, 0], [7, 0, 3], [8, 1, 3], [9, 2, 3]] };
const VTK_HEX: Layout = {
  corners: plainCorners(8),
  mids: [[8, 0, 1], [9, 1, 2], [10, 2, 3], [11, 3, 0], [12, 4, 5], [13, 5, 6], [14, 6, 7], [15, 7, 4], [16, 0, 4], [17, 1, 5], [18, 2, 6], [19, 3, 7]],
};
/** Nastran's CTETRA as VTK's; its CHEXA lists the bottom's edges, the upright ones, then the top's. */
const NASTRAN_HEX: Layout = {
  corners: plainCorners(8),
  mids: [[8, 0, 1], [9, 1, 2], [10, 2, 3], [11, 3, 0], [12, 0, 4], [13, 1, 5], [14, 2, 6], [15, 3, 7], [16, 4, 5], [17, 5, 6], [18, 6, 7], [19, 7, 4]],
};
/** I-DEAS goes round corner, middle, corner; the tetrahedron's base, then its three upright edges
 * and the apex; the brick's bottom ring, its four upright edges, then the top ring. */
const UNV_TET: Layout = { corners: [0, 2, 4, 9], mids: [[1, 0, 1], [3, 1, 2], [5, 2, 0], [6, 0, 3], [7, 1, 3], [8, 2, 3]] };
const UNV_HEX: Layout = {
  corners: [0, 2, 4, 6, 12, 14, 16, 18],
  mids: [[1, 0, 1], [3, 1, 2], [5, 2, 3], [7, 3, 0], [8, 0, 4], [9, 1, 5], [10, 2, 6], [11, 3, 7], [13, 4, 5], [15, 5, 6], [17, 6, 7], [19, 7, 4]],
};
const UNV_TRI: Layout = { corners: [0, 2, 4], mids: [[1, 0, 1], [3, 1, 2], [5, 2, 0]] };
const UNV_QUAD: Layout = { corners: [0, 2, 4, 6], mids: [[1, 0, 1], [3, 1, 2], [5, 2, 3], [7, 3, 0]] };

/** Each format's volume element types by node count, with their layouts. */
const VOLUME_TYPES: Record<MeshFormat, Record<number, { type: number | string; layout: Layout }>> = {
  msh: { 4: { type: 4, layout: { corners: plainCorners(4), mids: [] } }, 10: { type: 11, layout: GMSH_TET }, 20: { type: 17, layout: GMSH_HEX } },
  vtk: { 4: { type: 10, layout: { corners: plainCorners(4), mids: [] } }, 10: { type: 24, layout: VTK_TET }, 20: { type: 25, layout: VTK_HEX } },
  unv: { 4: { type: 111, layout: { corners: plainCorners(4), mids: [] } }, 10: { type: 118, layout: UNV_TET }, 20: { type: 116, layout: UNV_HEX } },
  bdf: { 4: { type: "CTETRA", layout: { corners: plainCorners(4), mids: [] } }, 10: { type: "CTETRA", layout: VTK_TET }, 20: { type: "CHEXA", layout: NASTRAN_HEX } },
};
const SURFACE_TYPES: Partial<Record<MeshFormat, Record<number, { type: number; layout: Layout }>>> = {
  msh: { 3: { type: 2, layout: { corners: plainCorners(3), mids: [] } }, 6: { type: 9, layout: GMSH_TRI }, 8: { type: 16, layout: GMSH_QUAD } },
  unv: { 3: { type: 91, layout: { corners: plainCorners(3), mids: [] } }, 6: { type: 92, layout: UNV_TRI }, 8: { type: 95, layout: UNV_QUAD } },
};

const READERS: Record<MeshFormat, (text: string) => ReadMesh> = { msh: readMsh, vtk: readVtk, unv: readUnv, bdf: readBdf };

/** The mesh element's nodes (1-based, Gmsh's order). */
function meshNodes(mesh: VolumeMesh, element: number): number[] {
  return Array.from(mesh.elements.subarray(mesh.start[element] ?? 0, mesh.start[element + 1] ?? 0), (n) => n + 1);
}

/** Holds an element read back to the mesh's element in Gmsh's order, through the format's layout. */
function expectLaidOut(read: number[], gmsh: number[], layout: Layout, gmshLayout: Layout) {
  expect(read).toHaveLength(gmsh.length);
  layout.corners.forEach((place, k) => expect(read[place], `corner ${k}`).toBe(gmsh[gmshLayout.corners[k] ?? -1]));
  const gmshMid = (a: number, b: number) => {
    const found = gmshLayout.mids.find(([, p, q]) => (p === a && q === b) || (p === b && q === a));
    if (found === undefined) throw new Error(`no Gmsh edge ${a}-${b}`);
    return gmsh[found[0]];
  };
  for (const [place, a, b] of layout.mids) expect(read[place], `middle of ${a}-${b}`).toBe(gmshMid(a, b));
}

const gmshLayoutOf = (nodes: number) => (nodes === 20 ? GMSH_HEX : nodes === 10 ? GMSH_TET : { corners: plainCorners(4), mids: [] });

/** Everything a file read back must hold of the mesh. */
function expectWholeMesh(format: MeshFormat, mesh: VolumeMesh, options: ExportOptions, read: ReadMesh) {
  // Nodes: every one, numbered as in the deck, in the unit asked for.
  expect(read.nodes.size).toBe(mesh.nodeCount);
  for (let n = 0; n < mesh.nodeCount; n++) {
    const p = read.nodes.get(n + 1);
    expect(p, `node ${n + 1}`).toBeDefined();
    for (let i = 0; i < 3; i++) {
      const want = (mesh.positions[3 * n + i] ?? 0) / options.factor;
      // BDF's large field holds ten significant digits; the others fifteen or more.
      const digits = format === "bdf" ? 5e-10 : 1e-14;
      expect(Math.abs((p?.[i] ?? NaN) - want)).toBeLessThanOrEqual(digits * Math.max(1, Math.abs(want)));
    }
  }
  // Volume elements: numbered from 1 in the mesh's order, each with its body and its nodes in the
  // format's order.
  const volumes = read.elements.slice(0, mesh.elementCount);
  for (const body of mesh.bodies) {
    for (let e = body.firstElement; e < body.firstElement + body.elementCount; e++) {
      const element = volumes[e] as ReadElement;
      const gmsh = meshNodes(mesh, e);
      const kind = VOLUME_TYPES[format][gmsh.length];
      expect(element.id).toBe(e + 1);
      expect(element.type).toBe(kind?.type);
      expect(element.group).toBe(body.tag);
      expectLaidOut(element.nodes, gmsh, kind?.layout as Layout, gmshLayoutOf(gmsh.length));
    }
  }
}

/** The surface elements read back: each face's, outward, numbered after the volume elements. */
function expectFaces(format: "msh" | "unv", mesh: VolumeMesh, read: ReadMesh) {
  const surfaces = read.elements.slice(mesh.elementCount);
  const faces = faceGroups(mesh);
  expect(surfaces).toHaveLength(faces.reduce((sum, f) => sum + f.elements.length, 0));
  let k = 0;
  for (const face of faces) {
    for (let i = 0; i < face.elements.length; i++, k++) {
      const element = surfaces[k] as ReadElement;
      const kind = SURFACE_TYPES[format]?.[element.nodes.length];
      expect(element.id).toBe(mesh.elementCount + k + 1);
      expect(element.type).toBe(kind?.type);
      expect(element.group).toBe(face.tag);
      const layout = kind?.layout as Layout;
      const corners = layout.corners.map((place) => element.nodes[place] ?? 0);
      // The corners are those of an element face the mesh lists on this face tag ...
      const owner = ownerOf(mesh, face.tag, corners);
      expect(owner, `face ${face.tag} element ${element.id}`).not.toBeNull();
      const gmsh = meshNodes(mesh, owner ?? 0);
      // ... each mid-edge node is the owner's node between the two corners the format names ...
      for (const [place, a, b] of layout.mids) {
        const [p, q] = [corners[a] ?? 0, corners[b] ?? 0];
        const pk = gmsh.indexOf(p);
        const qk = gmsh.indexOf(q);
        const edge = gmshLayoutOf(gmsh.length).mids.find(([, x, y]) => (x === pk && y === qk) || (x === qk && y === pk));
        expect(element.nodes[place]).toBe(gmsh[edge?.[0] ?? -1]);
      }
      // ... and the face looks away from its element.
      const at = (node: number) => read.nodes.get(node) ?? [NaN, NaN, NaN];
      const [a, b, c] = corners.slice(0, 3).map(at) as [number[], number[], number[]];
      const u = a.map((_, i) => (b[i] ?? 0) - (a[i] ?? 0));
      const v = a.map((_, i) => (c[i] ?? 0) - (a[i] ?? 0));
      const normal = [(u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0), (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0), (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0)];
      const centre = [0, 1, 2].map((i) => gmsh.slice(0, gmsh.length === 20 ? 8 : 4).reduce((s, n) => s + (at(n)[i] ?? 0), 0) / (gmsh.length === 20 ? 8 : 4));
      const out = [0, 1, 2].map((i) => (a[i] ?? 0) - (centre[i] ?? 0));
      expect(normal[0]! * out[0]! + normal[1]! * out[1]! + normal[2]! * out[2]!).toBeGreaterThan(0);
    }
  }
}

/** The element the mesh lists on a face tag whose face has these corners (1-based), or null. */
function ownerOf(mesh: VolumeMesh, tag: number, corners: number[]): number | null {
  const entries = mesh.faces?.find((f) => f.tag === tag)?.entries ?? new Uint32Array();
  const want = [...corners].sort((x, y) => x - y).join(",");
  for (let k = 0; k < entries.length; k += 2) {
    const element = entries[k] ?? 0;
    const nodes = meshNodes(mesh, element);
    const hex = nodes.length === 20;
    const faceCorners = hex
      ? [[0, 3, 2, 1], [0, 1, 5, 4], [0, 4, 7, 3], [1, 2, 6, 5], [2, 3, 7, 6], [4, 5, 6, 7]]
      : [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];
    const local = faceCorners[entries[k + 1] ?? 0] ?? [];
    if (local.map((i) => nodes[i] ?? 0).sort((x, y) => x - y).join(",") === want) return element;
  }
  return null;
}

const FORMATS: MeshFormat[] = ["msh", "vtk", "unv", "bdf"];

describe("each format, written for the mixed fixture and read back", () => {
  const mesh = parseVolumeMesh(readFixture("volume-mesh-v3-hex.bin"));

  it("is the fixture the tests think it is: a 20-node hexahedron and a 10-node tetrahedron, four faces", () => {
    expect(mesh.bodies.map((b) => b.elementCount)).toEqual([1, 1]);
    expect(elementKinds(mesh)).toBe("20-node hexahedra and 10-node tetrahedra");
    expect(mesh.faces?.map((f) => f.tag)).toEqual([1, 2, 3, 4]);
  });

  for (const format of FORMATS) {
    it(`${format}: nodes, elements in its order, bodies${format === "msh" || format === "unv" ? " and faces" : ""}`, () => {
      for (const options of [METRES, MILLIMETRES]) {
        const read = READERS[format](meshFile(mesh, format, options));
        expectWholeMesh(format, mesh, options, read);
        if (format === "msh" || format === "unv") expectFaces(format, mesh, read);
        else expect(read.elements).toHaveLength(mesh.elementCount);
      }
    });
  }

  it("names the bodies and the faces in MSH's physical names and UNV's groups", () => {
    const msh = readMsh(meshFile(mesh, "msh", METRES));
    expect(msh.groups).toEqual([
      { dimension: 3, tag: 1, name: "Block" },
      { dimension: 3, tag: 2, name: "Cap" },
      { dimension: 2, tag: 1, name: "Face 1" },
      { dimension: 2, tag: 2, name: "Face 2" },
      { dimension: 2, tag: 3, name: "Face 3" },
      { dimension: 2, tag: 4, name: "Face 4" },
    ]);
    const unv = readUnv(meshFile(mesh, "unv", METRES));
    expect(unv.groups.map((g) => [g.name, g.elements])).toEqual([
      ["Block", [1]],
      ["Cap", [2]],
      ["Face 1", [3]],
      ["Face 2", [4]],
      ["Face 3", [5]],
      ["Face 4", [6, 7, 8]],
    ]);
  });

  it("says the unit and each body's property number in BDF's comments, and the unit in VTK's title", () => {
    expect(readBdf(meshFile(mesh, "bdf", MILLIMETRES)).comments).toEqual([
      "Mixed fixture",
      "Lengths in mm. Nodes are numbered as in the solver deck.",
      "A property number (PID) for each body:",
      "PID 1: Block",
      "PID 2: Cap",
    ]);
    expect(readVtk(meshFile(mesh, "vtk", MILLIMETRES)).comments).toEqual(["Mixed fixture; lengths in mm"]);
  });

  it("calls a body without a name by its tag", () => {
    const options = { ...METRES, bodyNames: new Map([[2, "Cap"]]) };
    expect(readMsh(meshFile(mesh, "msh", options)).groups[0]).toEqual({ dimension: 3, tag: 1, name: "Body 1" });
  });

  it("writes the committed files of packages/spec/fixtures/mesh-export (Gmsh reads them in the worker's tests)", () => {
    const folder = join(import.meta.dirname, "../../../packages/spec/fixtures/mesh-export");
    for (const format of FORMATS) {
      const file = join(folder, `hex-mixed.${format}`);
      const now = meshFile(mesh, format, METRES);
      if (process.env.CLEARFEA_WRITE_FIXTURES === "1") {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, now);
      }
      expect(existsSync(file), `${file} is missing`).toBe(true);
      expect(now).toBe(readFileSync(file, "utf8"));
    }
  });
});

describe("a larger mixed mesh and the tetrahedral fixture", () => {
  it("writes a box of 60 hexahedra beside one of 144 tetrahedra in every format, in inches", () => {
    const mesh = parseVolumeMesh(mixedMesh({ hex: { divisions: [5, 4, 3], size: [0.05, 0.04, 0.03] }, tet: { divisions: [3, 2, 4], size: [0.03, 0.02, 0.04], origin: [0.06, 0, 0] } }));
    expect(mesh.elementCount).toBe(60 + 144);
    const options = { ...METRES, unit: "in", factor: 0.0254 };
    for (const format of FORMATS) {
      const read = READERS[format](meshFile(mesh, format, options));
      expectWholeMesh(format, mesh, options, read);
      expect(read.elements).toHaveLength(mesh.elementCount);
    }
  });

  it("writes each of the twelve faces of the two-block tetrahedral fixture once, outward", () => {
    const mesh = parseVolumeMesh(readFixture("volume-mesh-v3.bin"));
    expect(elementKinds(mesh)).toBe("10-node tetrahedra");
    for (const format of ["msh", "unv"] as const) {
      const read = READERS[format](meshFile(mesh, format, METRES));
      expectWholeMesh(format, mesh, METRES, read);
      expectFaces(format, mesh, read);
    }
    const faces = faceGroups(mesh);
    expect(faces.map((f) => f.tag)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(faces.map((f) => f.elements.length)).toEqual(mesh.faces?.map((f) => f.entries.length / 2));
  });

  it("reads a version 2 mesh and a linear one", () => {
    const v2 = parseVolumeMesh(readFixture("volume-mesh-v2.bin"));
    const read = readMsh(meshFile(v2, "msh", METRES));
    expectWholeMesh("msh", v2, METRES, read);
    expectFaces("msh", v2, read);
    // A linear mesh: its 4-node tetrahedra and 3-node faces.
    const linear: VolumeMesh = {
      order: 1,
      nodeCount: 4,
      elementCount: 1,
      positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      elements: new Uint32Array([0, 1, 2, 3]),
      start: new Uint32Array([0, 4]),
      bodies: [{ tag: 3, firstElement: 0, elementCount: 1 }],
      faces: [{ tag: 9, entries: new Uint32Array([0, 0, 0, 3]) }],
    };
    for (const format of FORMATS) {
      const back = READERS[format](meshFile(linear, format, METRES));
      expectWholeMesh(format, linear, METRES, back);
      if (format === "msh" || format === "unv") expectFaces(format, linear, back);
    }
  });
});

describe("faces", () => {
  it("writes a face two bodies share once, though the elements of both sides list it", () => {
    // Two tetrahedra on either side of the triangle 0-1-2, sharing its nodes (Share topology).
    const shared: VolumeMesh = {
      order: 1,
      nodeCount: 5,
      elementCount: 2,
      positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1]),
      elements: new Uint32Array([0, 1, 2, 3, 0, 2, 1, 4]),
      start: new Uint32Array([0, 4, 8]),
      bodies: [
        { tag: 1, firstElement: 0, elementCount: 1 },
        { tag: 2, firstElement: 1, elementCount: 1 },
      ],
      faces: [{ tag: 5, entries: new Uint32Array([0, 0, 1, 0]) }],
    };
    const groups = faceGroups(shared);
    expect(groups.map((g) => g.elements.length)).toEqual([1]);
    // Outward from the first element, the one that lists it first: away from node 3.
    expect(groups[0]?.elements[0]?.nodes).toEqual([2, 1, 0]);
  });

  it("leaves out a face with no element faces, and refuses a mesh built without its faces for MSH and UNV only", () => {
    const mesh = parseVolumeMesh(readFixture("volume-mesh-v3-hex.bin"));
    const fewer = { ...mesh, faces: [...(mesh.faces ?? []), { tag: 7, entries: new Uint32Array() }] };
    expect(faceGroups(fewer).map((f) => f.tag)).toEqual([1, 2, 3, 4]);
    const { faces: _, ...none } = mesh;
    expect(() => meshFile(none, "msh", METRES)).toThrow(MeshExportError);
    expect(() => meshFile(none, "unv", METRES)).toThrow(MeshExportError);
    expect(() => meshFile(none, "vtk", METRES)).not.toThrow();
    expect(() => meshFile(none, "bdf", METRES)).not.toThrow();
  });

  it("refuses a face entry naming an element the mesh does not have", () => {
    const mesh = parseVolumeMesh(readFixture("volume-mesh-v3-hex.bin"));
    const wrong = { ...mesh, faces: [{ tag: 1, entries: new Uint32Array([9, 0]) }] };
    expect(() => faceGroups(wrong)).toThrow("Face 1 lists an element this mesh does not have.");
  });
});

describe("numbers, cards and names", () => {
  it("writes Fortran's D25.16 for UNV", () => {
    expect(fortranD(0)).toBe("   0.0000000000000000D+00");
    expect(fortranD(-0.0015)).toBe("  -1.5000000000000000D-03");
    expect(fortranD(123456.789)).toBe("   1.2345678900000000D+05");
    expect(fortranD(1e-120)).toBe("  9.9999999999999998D-121");
    for (const v of [0, -0.0015, 123456.789, Math.PI, -1e10]) {
      expect(fortranD(v)).toHaveLength(25);
      expect(Number(fortranD(v).replace("D", "E"))).toBe(v);
    }
  });

  it("writes Nastran's large-field reals in 16 characters, ten significant digits", () => {
    expect(nastranReal(0)).toBe(" 0.000000000E+00");
    expect(nastranReal(-0.0015)).toBe("-1.500000000E-03");
    expect(nastranReal(25.4)).toBe(" 2.540000000E+01");
    expect(nastranReal(-1e-120)).toBe(" 0.000000000E+00");
    for (const v of [0, -0.0015, 25.4, -Math.PI * 1000, 1e-20]) expect(nastranReal(v)).toHaveLength(16);
  });

  it("continues a small-field card after eight fields", () => {
    const card = smallFieldCard("CTETRA", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const [first, second] = card.split("\n");
    expect(first).toHaveLength(73);
    expect(first?.endsWith("+")).toBe(true);
    expect(second).toBe(`+${" ".repeat(7)}${["9", "10", "11", "12"].map((s) => s.padStart(8)).join("")}`);
    expect(smallFieldCard("CTETRA", [1, 2, 3, 4, 5, 6])).not.toContain("\n");
  });

  it("names the file by the mesh and the unit", () => {
    expect(meshFileName("Mesh 1", "mm", "msh")).toBe("mesh-1-mm.msh");
    expect(meshFileName("Fine (hex) · bracket", "in", "bdf")).toBe("fine-hex-bracket-in.bdf");
    expect(meshFileName("···", "m", "unv")).toBe("mesh-m.unv");
  });

  it("writes a large mesh in chunks that each end a line, the same file as one string", () => {
    const mesh = parseVolumeMesh(mixedMesh({ hex: { divisions: [20, 20, 12], size: [1, 1, 1] } }));
    expect(mesh.nodeCount).toBeGreaterThan(20_000);
    for (const format of FORMATS) {
      const chunks = [...meshFileChunks(mesh, format, METRES)];
      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) expect(chunk.endsWith("\n")).toBe(true);
      expect(chunks.join("")).toBe(meshFile(mesh, format, METRES));
    }
  });
});
