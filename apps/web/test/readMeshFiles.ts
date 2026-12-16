// SPDX-License-Identifier: AGPL-3.0-or-later
// Readers of the four mesh files the export writes (M20.10h, ADR-273), written for the tests from
// each format's own description, not from the writer: MSH 2.2 (Gmsh reference manual), legacy
// VTK 3.0 (VTK's file formats), UNV datasets 2411, 2412 and 2467 (I-DEAS universal file), and
// Nastran bulk data GRID*, CTETRA and CHEXA in small and large field. Each gives the nodes, every
// element with its format's type and its nodes in the file's order, and the groups.

export type Point = [number, number, number];

export type ReadElement = {
  id: number;
  /** The format's own element type: MSH's type number, VTK's cell type, UNV's FE descriptor, or
   * the Nastran card's name. */
  type: number | string;
  /** The group the element names itself: MSH's physical tag, UNV's physical property number, the
   * Nastran property number; VTK's body array. */
  group: number;
  nodes: number[];
};

export type ReadMesh = {
  nodes: Map<number, Point>;
  elements: ReadElement[];
  /** Named groups: MSH's physical names by dimension and tag, UNV's groups with their elements. */
  groups: { name: string; dimension?: number; tag?: number; elements?: number[] }[];
  /** Comment lines (BDF) or the title (VTK). */
  comments: string[];
};

function lines(text: string): string[] {
  expectEnding(text);
  return text.split("\n").slice(0, -1);
}

function expectEnding(text: string) {
  if (!text.endsWith("\n")) throw new Error("the file does not end with a new line");
}

function section(all: string[], name: string): string[] {
  const start = all.indexOf(`$${name}`);
  const end = all.indexOf(`$End${name}`);
  if (start < 0 || end < start) throw new Error(`no $${name} section`);
  return all.slice(start + 1, end);
}

/** MSH 2.2 ASCII: $MeshFormat, $PhysicalNames, $Nodes, $Elements. */
export function readMsh(text: string): ReadMesh {
  const all = lines(text);
  const format = section(all, "MeshFormat");
  if (format[0] !== "2.2 0 8") throw new Error(`MSH format line ${format[0]}`);
  const groups: ReadMesh["groups"] = [];
  const names = section(all, "PhysicalNames");
  for (const line of names.slice(1, 1 + Number(names[0]))) {
    const match = /^(\d+) (\d+) "([^"]*)"$/.exec(line);
    if (match === null) throw new Error(`physical name line ${line}`);
    groups.push({ dimension: Number(match[1]), tag: Number(match[2]), name: match[3] ?? "" });
  }
  const nodes = new Map<number, Point>();
  const nodeLines = section(all, "Nodes");
  if (nodeLines.length !== Number(nodeLines[0]) + 1) throw new Error("node count");
  for (const line of nodeLines.slice(1)) {
    const [id, x, y, z] = line.split(" ").map(Number);
    nodes.set(id ?? 0, [x ?? NaN, y ?? NaN, z ?? NaN]);
  }
  const elements: ReadElement[] = [];
  const elementLines = section(all, "Elements");
  if (elementLines.length !== Number(elementLines[0]) + 1) throw new Error("element count");
  for (const line of elementLines.slice(1)) {
    const v = line.split(" ").map(Number);
    const tags = v[2] ?? 0;
    elements.push({ id: v[0] ?? 0, type: v[1] ?? 0, group: v[3] ?? 0, nodes: v.slice(3 + tags) });
    if (v[4] !== v[3]) throw new Error("the elementary tag differs from the physical tag");
  }
  return { nodes, elements, groups, comments: [] };
}

/** Legacy VTK, ASCII, an unstructured grid with one integer cell array. */
export function readVtk(text: string): ReadMesh {
  const all = lines(text);
  if (all[0] !== "# vtk DataFile Version 3.0" || all[2] !== "ASCII" || all[3] !== "DATASET UNSTRUCTURED_GRID") {
    throw new Error("not a legacy ASCII unstructured grid");
  }
  let at = 4;
  const points = /^POINTS (\d+) double$/.exec(all[at++] ?? "");
  if (points === null) throw new Error("POINTS");
  const nodes = new Map<number, Point>();
  for (let k = 0; k < Number(points[1]); k++) {
    const [x, y, z] = (all[at++] ?? "").split(" ").map(Number);
    // VTK numbers points from 0; the other formats from 1.
    nodes.set(k + 1, [x ?? NaN, y ?? NaN, z ?? NaN]);
  }
  const cells = /^CELLS (\d+) (\d+)$/.exec(all[at++] ?? "");
  if (cells === null) throw new Error("CELLS");
  const count = Number(cells[1]);
  const elements: ReadElement[] = [];
  let size = 0;
  for (let k = 0; k < count; k++) {
    const v = (all[at++] ?? "").split(" ").map(Number);
    if (v.length !== (v[0] ?? 0) + 1) throw new Error("a cell's node count");
    size += v.length;
    elements.push({ id: k + 1, type: 0, group: 0, nodes: v.slice(1).map((n) => n + 1) });
  }
  if (size !== Number(cells[2])) throw new Error("CELLS size");
  if (all[at++] !== `CELL_TYPES ${count}`) throw new Error("CELL_TYPES");
  for (const element of elements) element.type = Number(all[at++]);
  if (all[at++] !== `CELL_DATA ${count}` || all[at++] !== "SCALARS body int 1" || all[at++] !== "LOOKUP_TABLE default") {
    throw new Error("CELL_DATA");
  }
  for (const element of elements) element.group = Number(all[at++]);
  if (at !== all.length) throw new Error("lines after the cell data");
  return { nodes, elements, groups: [], comments: [all[1] ?? ""] };
}

/** Fortran's D exponent as JavaScript reads it. */
const fortranNumber = (field: string) => Number(field.trim().replace("D", "E"));

/** UNV: datasets between "    -1" lines; 2411, 2412 and 2467 are read, others refused. */
export function readUnv(text: string): ReadMesh {
  const all = lines(text);
  const nodes = new Map<number, Point>();
  const elements: ReadElement[] = [];
  const groups: ReadMesh["groups"] = [];
  let at = 0;
  const ints = (line: string) => (line.match(/.{1,10}/g) ?? []).map((f) => Number(f.trim()));
  while (at < all.length) {
    if (all[at++] !== "    -1") throw new Error(`no delimiter at line ${at}`);
    const dataset = (all[at++] ?? "").trim();
    const body: string[] = [];
    while (at < all.length && all[at] !== "    -1") body.push(all[at++] ?? "");
    at++;
    if (dataset === "2411") {
      for (let k = 0; k < body.length; k += 2) {
        const [id] = ints(body[k] ?? "");
        const record = body[k + 1] ?? "";
        if (record.length !== 75) throw new Error("a 2411 coordinate record is not three fields of 25");
        const xyz = [0, 1, 2].map((i) => fortranNumber(record.slice(25 * i, 25 * i + 25)));
        nodes.set(id ?? 0, xyz as Point);
      }
    } else if (dataset === "2412") {
      let k = 0;
      while (k < body.length) {
        const [id, type, physical, material, , count] = ints(body[k++] ?? "");
        if (physical !== material) throw new Error("the physical and material property numbers differ");
        const list: number[] = [];
        while (list.length < (count ?? 0)) list.push(...ints(body[k++] ?? ""));
        elements.push({ id: id ?? 0, type: type ?? 0, group: physical ?? 0, nodes: list });
      }
    } else if (dataset === "2467") {
      let k = 0;
      while (k < body.length) {
        const record = ints(body[k++] ?? "");
        const name = body[k++] ?? "";
        const count = record[7] ?? 0;
        const members: number[] = [];
        while (members.length < count) {
          const v = ints(body[k++] ?? "");
          for (let i = 0; i + 3 < v.length; i += 4) {
            if (v[i] !== 8) throw new Error("a group entity that is not an element");
            members.push(v[i + 1] ?? 0);
          }
        }
        groups.push({ name, elements: members, tag: record[0] ?? 0 });
      }
    } else {
      throw new Error(`dataset ${dataset}`);
    }
  }
  return { nodes, elements, groups, comments: [] };
}

/** Nastran bulk data: GRID* in large field and CTETRA, CHEXA in small field, with continuations. */
export function readBdf(text: string): ReadMesh {
  const all = lines(text);
  const comments = all.filter((line) => line.startsWith("$")).map((line) => line.slice(1).trim());
  const cards = all.filter((line) => !line.startsWith("$"));
  if (cards[0] !== "BEGIN BULK" || cards.at(-1) !== "ENDDATA") throw new Error("BEGIN BULK ... ENDDATA");
  const nodes = new Map<number, Point>();
  const elements: ReadElement[] = [];
  const body = cards.slice(1, -1);
  let k = 0;
  // A small-field line is ten fields of 8 characters; a large-field line holds four of 16 between
  // the name and the continuation field.
  const smallFields = (line: string) => Array.from({ length: 8 }, (_, i) => line.slice(8 + 8 * i, 16 + 8 * i).trim()).filter((f) => f !== "");
  while (k < body.length) {
    const line = body[k++] ?? "";
    const name = line.slice(0, 8).trim();
    if (name === "GRID*") {
      const next = body[k++] ?? "";
      if (line.slice(72) !== "*" || !next.startsWith("*")) throw new Error("a GRID* card without its continuation");
      const f = (s: string, i: number) => s.slice(8 + 16 * i, 24 + 16 * i);
      if (f(line, 1).trim() !== "") throw new Error("a GRID* with a coordinate system");
      for (const field of [f(line, 2), f(line, 3), f(next, 0)]) if (field.length !== 16) throw new Error("a field that is not 16 wide");
      nodes.set(Number(f(line, 0)), [Number(f(line, 2)), Number(f(line, 3)), Number(f(next, 0))]);
    } else if (name === "CTETRA" || name === "CHEXA") {
      const fields = smallFields(line);
      let last = line;
      while (last.length > 72) {
        if (last.slice(72) !== "+") throw new Error("a continuation mark that is not +");
        last = body[k++] ?? "";
        if (!last.startsWith("+")) throw new Error("a continuation line that does not start with +");
        fields.push(...smallFields(last));
      }
      const v = fields.map(Number);
      elements.push({ id: v[0] ?? 0, type: name, group: v[1] ?? 0, nodes: v.slice(2) });
    } else {
      throw new Error(`card ${name}`);
    }
  }
  return { nodes, elements, groups: [], comments };
}
