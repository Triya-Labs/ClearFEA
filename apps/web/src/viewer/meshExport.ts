// SPDX-License-Identifier: AGPL-3.0-or-later
// Mesh export (SPEC 13.3, Mesh / Export: MSH, VTK, UNV and BDF; M20.10h, ADR-273): a ready mesh
// written as a file another program reads, in the browser from the mesh's own mesh.bin
// (packages/spec/volume-mesh.md), as the run export writes its VTK file (ADR-057). A mesh file is
// not solver input: the deck is still written only by the deck generator.
//
// Every format numbers the nodes as the deck does (index + 1) and the volume elements in the
// mesh's order from 1; the surface elements that carry the faces (MSH and UNV) are numbered after
// them. Coordinates are written in the length unit asked for, converted with its factor from
// units.json. Each format's own node order is listed below against mesh.bin's, which is Gmsh's.
// Pure: the writers yield the file in chunks of lines, so a large mesh can be written while the
// page still redraws.

import { HEX_FACES, hexMid, type VolumeMesh } from "./section";

export type MeshFormat = "msh" | "vtk" | "unv" | "bdf";

/** The formats in the order the export offers them, with what each holds. */
export const MESH_FORMATS: readonly { format: MeshFormat; label: string; detail: string }[] = [
  { format: "msh", label: "MSH", detail: "Gmsh's mesh file, version 2.2. Bodies and faces as named physical groups." },
  { format: "vtk", label: "VTK", detail: "Legacy VTK file, for ParaView. The volume elements, each with its body." },
  { format: "unv", label: "UNV", detail: "I-DEAS universal file, for Salome and Code_Aster. Bodies and faces as named groups." },
  { format: "bdf", label: "BDF", detail: "Nastran bulk data. Nodes and volume elements, a property number per body." },
];

export class MeshExportError extends Error {}

/** What a writer is told besides the mesh. */
export type ExportOptions = {
  /** The length unit's symbol, as units.json writes it. */
  unit: string;
  /** The unit's factor to metres, from units.json: a coordinate is written as metres / factor. */
  factor: number;
  /** Each body's label by its tag (bodyLabels); a body without one is "Body <tag>". */
  bodyNames: ReadonlyMap<number, string>;
  /** One line naming the mesh, for the file's title or comment. */
  title: string;
};

/** Lines per chunk a writer yields. */
const CHUNK = 20_000;

// ---------------------------------------------------------------------------------------------
// Elements and their faces, in mesh.bin's (Gmsh's) node order.

/** A volume element's shape by its node count. Linear hexahedra are refused by the reader. */
type Shape = "tet4" | "tet10" | "hex20";
const SHAPES: Readonly<Record<number, Shape>> = { 4: "tet4", 10: "tet10", 20: "hex20" };

/** A surface element's shape: a face of a volume element. */
type FaceShape = "tri3" | "tri6" | "quad8";

function shapeOf(nodes: number): Shape {
  const shape = SHAPES[nodes];
  if (shape === undefined) throw new MeshExportError(`An element of this mesh has ${nodes} nodes, which the export does not write.`);
  return shape;
}

/** A tetrahedron's local faces by their corners (volume-mesh.md) and the corner opposite each. */
const TET_FACES = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 2, 3],
  [1, 2, 3],
] as const;
const TET_OPPOSITE = [3, 2, 1, 0] as const;

/** The mid-edge node of a 10-node tetrahedron between two corners, in Gmsh's numbering. */
function tetMid(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo === 0) return hi === 1 ? 4 : hi === 2 ? 6 : 7;
  if (lo === 1) return hi === 2 ? 5 : 9;
  return 8;
}

/** A surface element: its shape and its nodes (0-based mesh nodes) in Gmsh's order. */
type SurfaceElement = { shape: FaceShape; nodes: number[] };

/**
 * The element face `local` of `element` as a surface element facing out of the element: corners,
 * then for a quadratic face its mid-edge nodes in Gmsh's order (the triangle's (0,1), (1,2),
 * (2,0); the quadrangle's (0,1), (1,2), (2,3), (3,0)). A hexahedron's faces are listed facing out
 * already; a tetrahedron's are turned away from the corner opposite.
 */
function faceOf(mesh: VolumeMesh, element: number, local: number): SurfaceElement {
  const base = mesh.start[element] ?? 0;
  const count = (mesh.start[element + 1] ?? 0) - base;
  const node = (k: number) => mesh.elements[base + k] ?? 0;
  const shape = shapeOf(count);
  if (shape === "hex20") {
    const corners = HEX_FACES[local];
    if (corners === undefined) throw new MeshExportError(`A face of element ${element + 1} names a face a hexahedron does not have.`);
    const mids = corners.map((a, i) => hexMid(a, corners[(i + 1) % 4] ?? 0));
    return { shape: "quad8", nodes: [...corners, ...mids].map(node) };
  }
  const listed = TET_FACES[local];
  const opposite = TET_OPPOSITE[local];
  if (listed === undefined || opposite === undefined) {
    throw new MeshExportError(`A face of element ${element + 1} names a face a tetrahedron does not have.`);
  }
  const corners: number[] = [...listed];
  // Facing out: the face's normal by the right-hand rule points away from the opposite corner.
  const p = (k: number) => [0, 1, 2].map((i) => mesh.positions[3 * node(k) + i] ?? 0);
  const [a, b, c, d] = [p(corners[0] ?? 0), p(corners[1] ?? 0), p(corners[2] ?? 0), p(opposite)];
  const u = [0, 1, 2].map((i) => (b?.[i] ?? 0) - (a?.[i] ?? 0));
  const v = [0, 1, 2].map((i) => (c?.[i] ?? 0) - (a?.[i] ?? 0));
  const w = [0, 1, 2].map((i) => (d?.[i] ?? 0) - (a?.[i] ?? 0));
  const n = [
    (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
    (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
    (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
  ];
  if ((n[0] ?? 0) * (w[0] ?? 0) + (n[1] ?? 0) * (w[1] ?? 0) + (n[2] ?? 0) * (w[2] ?? 0) > 0) {
    corners.reverse();
  }
  if (shape === "tet4") return { shape: "tri3", nodes: corners.map(node) };
  const mids = corners.map((x, i) => tetMid(x, corners[(i + 1) % 3] ?? 0));
  return { shape: "tri6", nodes: [...corners, ...mids].map(node) };
}

/**
 * Each face tag's surface elements, in ascending tag order. A face two bodies share (Share
 * topology meshes it once, with the elements of both sides listing it) is written once, from the
 * first element that lists it.
 */
export function faceGroups(mesh: VolumeMesh): { tag: number; elements: SurfaceElement[] }[] {
  if (mesh.faces === undefined) throw new MeshExportError("This mesh's file lists no faces, so its faces cannot be written.");
  return mesh.faces.map(({ tag, entries }) => {
    const seen = new Set<string>();
    const elements: SurfaceElement[] = [];
    for (let k = 0; k + 1 < entries.length; k += 2) {
      const element = entries[k] ?? 0;
      if (element >= mesh.elementCount) throw new MeshExportError(`Face ${tag} lists an element this mesh does not have.`);
      const face = faceOf(mesh, element, entries[k + 1] ?? 0);
      const key = face.nodes
        .slice(0, face.shape === "quad8" ? 4 : 3)
        .sort((x, y) => x - y)
        .join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      elements.push(face);
    }
    return { tag, elements };
  }).filter((face) => face.elements.length > 0);
}

/** Each element's shape and nodes in Gmsh's order, with the tag of its body. */
function* volumeElements(mesh: VolumeMesh): Generator<{ body: number; shape: Shape; nodes: Uint32Array }> {
  for (const body of mesh.bodies) {
    for (let e = body.firstElement; e < body.firstElement + body.elementCount; e++) {
      const base = mesh.start[e] ?? 0;
      const end = mesh.start[e + 1] ?? 0;
      yield { body: body.tag, shape: shapeOf(end - base), nodes: mesh.elements.subarray(base, end) };
    }
  }
}

/** Element shapes present, for the export's summary line: "10-node tetrahedra and 20-node hexahedra". */
export function elementKinds(mesh: VolumeMesh): string {
  const names: Record<Shape, string> = { tet4: "4-node tetrahedra", tet10: "10-node tetrahedra", hex20: "20-node hexahedra" };
  const kinds = new Set<Shape>();
  for (const body of mesh.bodies) {
    if (body.elementCount === 0) continue;
    const base = mesh.start[body.firstElement] ?? 0;
    kinds.add(shapeOf((mesh.start[body.firstElement + 1] ?? 0) - base));
  }
  return [...kinds].map((k) => names[k]).join(" and ");
}

// ---------------------------------------------------------------------------------------------
// Numbers and names.

/** A coordinate in the unit asked for, to fifteen significant digits, in the shortest form. */
function coordinate(metres: number, factor: number): number {
  return Number((metres / factor).toPrecision(15));
}

const plain = (value: number) => String(value);

/** Fortran's D25.16 (UNV): seventeen significant digits and a two-digit exponent, right-aligned. */
export function fortranD(value: number): string {
  const [mantissa, exponent] = value.toExponential(16).split("e");
  const e = Number(exponent);
  const digits = String(Math.abs(e)).padStart(2, "0");
  return `${mantissa}D${e < 0 ? "-" : "+"}${digits}`.padStart(25);
}

/** A real number in a 16-character large field of a Nastran card: ten significant digits. */
export function nastranReal(value: number): string {
  // A coordinate below 1e-99 would need a three-digit exponent that does not fit: it is zero.
  const v = Math.abs(value) < 1e-99 ? 0 : value;
  const [mantissa, exponent] = v.toExponential(9).split("e");
  const e = Number(exponent);
  return `${mantissa}E${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`.padStart(16);
}

/** A name on one line, without the quotes a format uses around it. */
function oneLine(name: string): string {
  return name.replace(/[\r\n\t]+/g, " ").replace(/"/g, "'").trim();
}

const bodyName = (options: ExportOptions, tag: number) => oneLine(options.bodyNames.get(tag) ?? `Body ${tag}`);
const faceName = (tag: number) => `Face ${tag}`;

/** Joins lines into chunks of CHUNK lines. */
function* chunked(lines: Iterable<string>): Generator<string> {
  let buffer: string[] = [];
  for (const line of lines) {
    buffer.push(line);
    if (buffer.length >= CHUNK) {
      yield `${buffer.join("\n")}\n`;
      buffer = [];
    }
  }
  if (buffer.length > 0) yield `${buffer.join("\n")}\n`;
}

function* nodeLines(mesh: VolumeMesh, options: ExportOptions, line: (id: number, x: number, y: number, z: number) => string) {
  for (let n = 0; n < mesh.nodeCount; n++) {
    const at = 3 * n;
    yield line(
      n + 1,
      coordinate(mesh.positions[at] ?? 0, options.factor),
      coordinate(mesh.positions[at + 1] ?? 0, options.factor),
      coordinate(mesh.positions[at + 2] ?? 0, options.factor),
    );
  }
}

/** Puts an element's Gmsh-ordered nodes in another order: `map[k]` is the Gmsh node at place k. */
function reorder(nodes: ArrayLike<number>, map: readonly number[]): number[] {
  return map.map((k) => (nodes[k] ?? 0) + 1);
}

// ---------------------------------------------------------------------------------------------
// MSH 2.2 (Gmsh reference manual, "Legacy formats", MSH file format version 2): Gmsh's own node
// order, so no element is reordered.

export const MSH_TYPE: Readonly<Record<Shape | FaceShape, number>> = { tet4: 4, tet10: 11, hex20: 17, tri3: 2, tri6: 9, quad8: 16 };

function* mshLines(mesh: VolumeMesh, options: ExportOptions): Generator<string> {
  const faces = faceGroups(mesh);
  const surfaceCount = faces.reduce((sum, f) => sum + f.elements.length, 0);
  yield "$MeshFormat";
  yield "2.2 0 8";
  yield "$EndMeshFormat";
  yield "$PhysicalNames";
  yield String(mesh.bodies.length + faces.length);
  for (const body of mesh.bodies) yield `3 ${body.tag} "${bodyName(options, body.tag)}"`;
  for (const face of faces) yield `2 ${face.tag} "${faceName(face.tag)}"`;
  yield "$EndPhysicalNames";
  yield "$Nodes";
  yield String(mesh.nodeCount);
  yield* nodeLines(mesh, options, (id, x, y, z) => `${id} ${plain(x)} ${plain(y)} ${plain(z)}`);
  yield "$EndNodes";
  yield "$Elements";
  yield String(mesh.elementCount + surfaceCount);
  let id = 0;
  // Each element: its number, type, two tags (the physical group and the elementary entity, both
  // the body's or the face's tag), then its nodes.
  for (const element of volumeElements(mesh)) {
    id++;
    yield `${id} ${MSH_TYPE[element.shape]} 2 ${element.body} ${element.body} ${Array.from(element.nodes, (n) => n + 1).join(" ")}`;
  }
  for (const face of faces) {
    for (const element of face.elements) {
      id++;
      yield `${id} ${MSH_TYPE[element.shape]} 2 ${face.tag} ${face.tag} ${element.nodes.map((n) => n + 1).join(" ")}`;
    }
  }
  yield "$EndElements";
}

// ---------------------------------------------------------------------------------------------
// Legacy VTK (VTK's "File Formats" document, version 3.0, ASCII): the volume elements, each with
// its body as cell data. VTK's quadratic tetrahedron swaps Gmsh's last two mid-edge nodes and its
// quadratic hexahedron lists them bottom, top, then upright (ADR-057, ADR-220).

export const VTK_TYPE: Readonly<Record<Shape, number>> = { tet4: 10, tet10: 24, hex20: 25 };
export const VTK_ORDER: Readonly<Record<Shape, readonly number[]>> = {
  tet4: [0, 1, 2, 3],
  tet10: [0, 1, 2, 3, 4, 5, 6, 7, 9, 8],
  hex20: [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 9, 16, 18, 19, 17, 10, 12, 14, 15],
};

function* vtkLines(mesh: VolumeMesh, options: ExportOptions): Generator<string> {
  let size = 0;
  for (const body of mesh.bodies) {
    for (let e = body.firstElement; e < body.firstElement + body.elementCount; e++) {
      size += 1 + ((mesh.start[e + 1] ?? 0) - (mesh.start[e] ?? 0));
    }
  }
  yield "# vtk DataFile Version 3.0";
  // The title is one line of at most 256 characters.
  yield oneLine(`${options.title}; lengths in ${options.unit}`).slice(0, 255);
  yield "ASCII";
  yield "DATASET UNSTRUCTURED_GRID";
  yield `POINTS ${mesh.nodeCount} double`;
  yield* nodeLines(mesh, options, (_, x, y, z) => `${plain(x)} ${plain(y)} ${plain(z)}`);
  yield `CELLS ${mesh.elementCount} ${size}`;
  for (const element of volumeElements(mesh)) {
    // VTK numbers points from 0.
    yield `${element.nodes.length} ${reorder(element.nodes, VTK_ORDER[element.shape])
      .map((n) => n - 1)
      .join(" ")}`;
  }
  yield `CELL_TYPES ${mesh.elementCount}`;
  for (const element of volumeElements(mesh)) yield String(VTK_TYPE[element.shape]);
  yield `CELL_DATA ${mesh.elementCount}`;
  yield "SCALARS body int 1";
  yield "LOOKUP_TABLE default";
  for (const element of volumeElements(mesh)) yield String(element.body);
}

// ---------------------------------------------------------------------------------------------
// UNV (I-DEAS universal file): datasets 2411 (nodes, double precision), 2412 (elements) and 2467
// (groups). Its quadratic elements go round each edge corner, middle, corner; FE descriptor ids
// 111 and 118 (tetrahedra), 116 (parabolic brick), 91, 92 and 95 (thin shell triangles and the
// parabolic quadrilateral) for the faces.

export const UNV_TYPE: Readonly<Record<Shape | FaceShape, number>> = { tet4: 111, tet10: 118, hex20: 116, tri3: 91, tri6: 92, quad8: 95 };
export const UNV_ORDER: Readonly<Record<Shape | FaceShape, readonly number[]>> = {
  tet4: [0, 1, 2, 3],
  tet10: [0, 4, 1, 5, 2, 6, 7, 9, 8, 3],
  hex20: [0, 8, 1, 11, 2, 13, 3, 9, 10, 12, 14, 15, 4, 16, 5, 18, 6, 19, 7, 17],
  tri3: [0, 1, 2],
  tri6: [0, 3, 1, 4, 2, 5],
  quad8: [0, 4, 1, 5, 2, 6, 3, 7],
};

const i10 = (...values: number[]) => values.map((v) => String(v).padStart(10)).join("");
const DELIMITER = "    -1";

function* unvLines(mesh: VolumeMesh, options: ExportOptions): Generator<string> {
  const faces = faceGroups(mesh);
  yield DELIMITER;
  yield "  2411";
  for (const line of nodeLines(mesh, options, (id, x, y, z) => `${i10(id, 1, 1, 11)}\n${fortranD(x)}${fortranD(y)}${fortranD(z)}`)) {
    yield line;
  }
  yield DELIMITER;
  yield DELIMITER;
  yield "  2412";
  // Record 1: label, FE descriptor, physical and material property numbers (the body's or the
  // face's tag), colour, node count; record 2 on: the nodes, eight to a line.
  const element = (id: number, shape: Shape | FaceShape, tag: number, nodes: number[]) => {
    const lines = [i10(id, UNV_TYPE[shape], tag, tag, 7, nodes.length)];
    for (let k = 0; k < nodes.length; k += 8) lines.push(i10(...nodes.slice(k, k + 8)));
    return lines.join("\n");
  };
  let id = 0;
  const bodyElements = new Map<number, number[]>();
  for (const e of volumeElements(mesh)) {
    id++;
    yield element(id, e.shape, e.body, reorder(e.nodes, UNV_ORDER[e.shape]));
    const list = bodyElements.get(e.body) ?? [];
    list.push(id);
    bodyElements.set(e.body, list);
  }
  const faceElements = new Map<number, number[]>();
  for (const face of faces) {
    const list: number[] = [];
    for (const e of face.elements) {
      id++;
      yield element(id, e.shape, face.tag, reorder(e.nodes, UNV_ORDER[e.shape]));
      list.push(id);
    }
    faceElements.set(face.tag, list);
  }
  yield DELIMITER;
  yield DELIMITER;
  yield "  2467";
  // Record 1: group number, six empty set numbers, entity count; record 2: the name (40
  // characters at most); then the entities two to a line: type code 8 (an element), its label,
  // and two zeros.
  let group = 0;
  const groupOf = function* (name: string, labels: readonly number[]) {
    group++;
    yield i10(group, 0, 0, 0, 0, 0, 0, labels.length);
    yield name.slice(0, 40);
    for (let k = 0; k < labels.length; k += 2) {
      yield labels
        .slice(k, k + 2)
        .map((label) => i10(8, label, 0, 0))
        .join("");
    }
  };
  for (const body of mesh.bodies) yield* groupOf(bodyName(options, body.tag), bodyElements.get(body.tag) ?? []);
  for (const face of faces) yield* groupOf(faceName(face.tag), faceElements.get(face.tag) ?? []);
  yield DELIMITER;
}

// ---------------------------------------------------------------------------------------------
// BDF (Nastran bulk data): GRID* cards in large field for the coordinates, CTETRA and CHEXA in
// small field with the body's tag as the property number. Nastran's quadratic elements list their
// mid-edge nodes as the CalculiX deck's 10-node tetrahedron does, and the 20-node hexahedron's
// bottom, upright, then top (MSC Nastran Quick Reference, CTETRA and CHEXA).

export const BDF_CARD: Readonly<Record<Shape, string>> = { tet4: "CTETRA", tet10: "CTETRA", hex20: "CHEXA" };
export const BDF_ORDER: Readonly<Record<Shape, readonly number[]>> = {
  tet4: [0, 1, 2, 3],
  tet10: [0, 1, 2, 3, 4, 5, 6, 7, 9, 8],
  hex20: [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 9, 10, 12, 14, 15, 16, 18, 19, 17],
};

const small = (value: string | number) => String(value).padStart(8);

/** A small-field card: its name, then its fields eight to a line, continued with "+". */
export function smallFieldCard(name: string, fields: readonly (string | number)[]): string {
  const lines: string[] = [];
  let line = name.padEnd(8);
  let used = 0;
  for (const field of fields) {
    if (used === 8) {
      lines.push(`${line}+`);
      line = "+".padEnd(8);
      used = 0;
    }
    line += small(field);
    used++;
  }
  lines.push(line);
  return lines.join("\n");
}

function* bdfLines(mesh: VolumeMesh, options: ExportOptions): Generator<string> {
  yield `$ ${oneLine(options.title)}`;
  yield `$ Lengths in ${options.unit}. Nodes are numbered as in the solver deck.`;
  yield "$ A property number (PID) for each body:";
  for (const body of mesh.bodies) yield `$   PID ${body.tag}: ${bodyName(options, body.tag)}`;
  yield "BEGIN BULK";
  yield* nodeLines(mesh, options, (id, x, y, z) => {
    const first = `${"GRID*".padEnd(8)}${String(id).padStart(16)}${"".padStart(16)}${nastranReal(x)}${nastranReal(y)}*`;
    return `${first}\n${"*".padEnd(8)}${nastranReal(z)}`;
  });
  let id = 0;
  for (const element of volumeElements(mesh)) {
    id++;
    yield smallFieldCard(BDF_CARD[element.shape], [id, element.body, ...reorder(element.nodes, BDF_ORDER[element.shape])]);
  }
  yield "ENDDATA";
}

// ---------------------------------------------------------------------------------------------

const WRITERS: Readonly<Record<MeshFormat, (mesh: VolumeMesh, options: ExportOptions) => Generator<string>>> = {
  msh: mshLines,
  vtk: vtkLines,
  unv: unvLines,
  bdf: bdfLines,
};

/** The file of a mesh in a format, as chunks of text. */
export function meshFileChunks(mesh: VolumeMesh, format: MeshFormat, options: ExportOptions): Generator<string> {
  return chunked(WRITERS[format](mesh, options));
}

/** The whole file as one string, for tests and small meshes. */
export function meshFile(mesh: VolumeMesh, format: MeshFormat, options: ExportOptions): string {
  return [...meshFileChunks(mesh, format, options)].join("");
}

/** The file's name: the mesh's name and the unit, kept to letters, digits and dashes. */
export function meshFileName(name: string, unit: string, format: MeshFormat): string {
  const stem = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
  return `${stem === "" ? "mesh" : stem}-${unit.replace(/[^A-Za-z0-9]+/g, "")}.${format}`;
}
