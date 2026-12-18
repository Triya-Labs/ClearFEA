// SPDX-License-Identifier: AGPL-3.0-or-later
// CSV and VTK export of a run's results (M3.8, ADR-057), built in the browser from the files the
// run already keeps: mesh.bin (packages/spec/volume-mesh.md), nodes.bin (every field at every
// mesh node, packages/spec/result-fields.md) and the run's summary. Nothing is computed here
// that the viewer does not already show: the values are the stored ones, converted for the CSV
// with units.json (convert.ts) into the units the result is shown in, and written to the VTK
// file in SI as stored. Numbers only. A mesh may mix tetrahedra and 20-node hexahedra, body by
// body; the VTK file writes each as VTK's cell of that kind (M20.7b, ADR-220).

import type { SimulationSpec, SolveResult } from "@clearfea/spec";
import { fromSi } from "../units/convert";
import { LINE_COLUMN_LABELS, LINE_COLUMNS, LINE_ROW_LABELS, LINE_ROWS, type Linearisation, METHOD_NAMES, SAMPLING_NOTE, columnOf } from "./linearisation";
import type { DisplayMesh } from "./displayMesh";
import type { PathSamples } from "./path";
import type { ResultFields } from "./resultFields";
import type { VolumeMesh } from "./section";
import type { XyAxis } from "./xyPlot";

/** The units an export writes, one per kind (the Run panel's result units, ADR-056); the error
 * estimate's `fraction` is written as a plain fraction when left out (M21.11). */
export type ExportUnits = Readonly<
  Record<"length" | "pressure" | "force" | "moment" | "strain" | "temperature" | "heatFlux" | "heatFlow" | "ratio", string> & {
    fraction?: string;
  }
>;

/** A column group of the node CSV: one fields.bin field, its components' column names. */
type CsvField = { name: string; kind: keyof ExportUnits; columns: readonly string[] };

const TENSOR = ["xx", "yy", "zz", "xy", "yz", "zx"] as const;

/** The node CSV's result columns, in fields.bin's order; a field the run lacks is left out. */
const CSV_FIELDS: readonly CsvField[] = [
  { name: "displacement", kind: "length", columns: ["ux", "uy", "uz"] },
  { name: "vonMises", kind: "pressure", columns: ["von Mises stress"] },
  { name: "stress", kind: "pressure", columns: TENSOR.map((c) => `stress ${c}`) },
  { name: "principalStress", kind: "pressure", columns: ["principal stress 1", "principal stress 2", "principal stress 3"] },
  // Tensor shear components (half the engineering shear strain), as stored (ADR-050).
  { name: "strain", kind: "strain", columns: TENSOR.map((c) => (c[0] === c[1] ? `strain ${c}` : `strain ${c} (tensor)`)) },
  { name: "safetyFactor", kind: "ratio", columns: ["safety factor"] },
  // The fields M21.7 keeps (ADR-303), written since M21.11 (ADR-307): a run solved before has
  // none of them, so it has none of these columns.
  { name: "tresca", kind: "pressure", columns: ["Tresca stress"] },
  { name: "maxShear", kind: "pressure", columns: ["maximum shear stress"] },
  { name: "equivalentStrain", kind: "strain", columns: ["equivalent strain"] },
  { name: "stressError", kind: "fraction", columns: ["error estimate"] },
  {
    name: "mechanicalStrain",
    kind: "strain",
    columns: TENSOR.map((c) => (c[0] === c[1] ? `mechanical strain ${c}` : `mechanical strain ${c} (tensor)`)),
  },
  {
    name: "thermalStrain",
    kind: "strain",
    columns: TENSOR.map((c) => (c[0] === c[1] ? `thermal strain ${c}` : `thermal strain ${c} (tensor)`)),
  },
  // The fields of a steady-state thermal run (M5.1, M5.3); the temperature is absolute,
  // converted with its offset.
  { name: "temperature", kind: "temperature", columns: ["temperature"] },
  { name: "heatFlux", kind: "heatFlux", columns: ["heat flux qx", "heat flux qy", "heat flux qz"] },
];

/** A column name with its unit in brackets; a ratio has none. */
function header(name: string, unit: string): string {
  return unit === "1" ? name : `${name} (${unit})`;
}

/** A float32 result value to seven significant figures, which is all it holds. */
function value(x: number): string {
  return String(Number(x.toPrecision(7)));
}

/** A float64 position to ten significant figures. */
function position(x: number): string {
  return String(Number(x.toPrecision(10)));
}

/** A CSV field, quoted when it holds a comma, quote or line break. */
function cell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Byte order mark, so spreadsheet programs read the units (µε, N·m) as UTF-8. */
const BOM = "﻿";

/** Rows per chunk of the node CSV, so a large model never becomes one huge string. */
const ROWS_PER_CHUNK = 20_000;

/**
 * The results at every node of the mesh as CSV chunks: the CalculiX node number (as in the
 * deck), the undeformed position, then every field of the run, in `units`. A generator, so the
 * caller can let the page breathe between chunks of a large model. Throws when the node values
 * and the mesh disagree on the node count.
 */
export function* nodeCsvChunks(mesh: VolumeMesh, nodes: ResultFields, units: ExportUnits): Generator<string> {
  if (nodes.vertexCount !== mesh.nodeCount) {
    throw new Error(
      `The run's node values cover ${nodes.vertexCount} nodes but its mesh has ${mesh.nodeCount}. Run the simulation again; if it happens again, report it as a bug.`,
    );
  }
  const present = CSV_FIELDS.flatMap((f) => {
    const field = nodes.fields.get(f.name);
    return field !== undefined && field.components === f.columns.length ? [{ ...f, field }] : [];
  });
  const columns = [
    "node",
    ...["x", "y", "z"].map((c) => header(c, units.length)),
    ...present.flatMap((f) => f.columns.map((c) => header(c, units[f.kind] ?? "1"))),
  ];
  yield `${BOM}${columns.map(cell).join(",")}\r\n`;
  const { positions } = mesh;
  let rows: string[] = [];
  for (let n = 0; n < mesh.nodeCount; n++) {
    const row = [String(n + 1)];
    for (let c = 0; c < 3; c++) row.push(position(fromSi(positions[3 * n + c] ?? 0, units.length, "length")));
    for (const { kind, field } of present) {
      const unit = units[kind] ?? "1";
      for (let c = 0; c < field.components; c++) {
        row.push(value(fromSi(field.values[n * field.components + c] ?? 0, unit, kind)));
      }
    }
    rows.push(row.join(","));
    if (rows.length === ROWS_PER_CHUNK) {
      yield `${rows.join("\r\n")}\r\n`;
      rows = [];
    }
  }
  if (rows.length > 0) yield `${rows.join("\r\n")}\r\n`;
}

/** The node CSV as one list of chunks (nodeCsvChunks). */
export function nodeCsv(mesh: VolumeMesh, nodes: ResultFields, units: ExportUnits): string[] {
  return [...nodeCsvChunks(mesh, nodes, units)];
}

/**
 * Each support's reaction and each load's total from the run's summary (ADR-051), as one CSV: a
 * row per support, then a row per load, named as in the run's own frozen setup. Each moment is
 * about the point in its row: a support's faces' area centroid, the origin for a load. Runs
 * solved before M3.2 have no reaction moments or load totals, so those cells are empty.
 */
export function reactionsCsv(result: SolveResult, spec: SimulationSpec, units: ExportUnits): string {
  const supportName = new Map(spec.supports.map((s) => [s.id, s.name]));
  const loadName = new Map(spec.loads.map((l) => [l.id, l.name]));
  const f = (v: number) => position(fromSi(v, units.force, "force"));
  const m = (v: number) => position(fromSi(v, units.moment, "moment"));
  const l = (v: number) => position(fromSi(v, units.length, "length"));
  const columns = [
    "item",
    "name",
    ...["Fx", "Fy", "Fz"].map((c) => header(c, units.force)),
    ...["Mx", "My", "Mz"].map((c) => header(c, units.moment)),
    ...["moment point x", "moment point y", "moment point z"].map((c) => header(c, units.length)),
  ];
  const rows = [columns];
  // A steady-state thermal run has no reactions (M5.1).
  for (const r of result.reactions ?? []) {
    rows.push([
      "reaction",
      supportName.get(r.supportId) ?? r.supportId,
      ...r.force.map(f),
      ...(r.moment?.map(m) ?? ["", "", ""]),
      ...(r.moment && r.point ? r.point.map(l) : ["", "", ""]),
    ]);
  }
  for (const load of result.loads ?? []) {
    rows.push(["applied load", loadName.get(load.loadId) ?? load.loadId, ...load.force.map(f), ...load.moment.map(m), ...[0, 0, 0].map(l)]);
  }
  return `${BOM}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/**
 * Each thermal load's heat flow from a steady-state thermal run's summary (M5.3), as one CSV: a
 * row per load, named as in the run's own frozen setup, positive into the body and negative out
 * of it, then the heat in, the heat out and the out-of-balance fraction of the heat balance.
 */
export function heatFlowsCsv(result: SolveResult, spec: SimulationSpec, units: ExportUnits): string {
  const loadName = new Map(spec.loads.map((l) => [l.id, l.name]));
  const w = (v: number) => position(fromSi(v, units.heatFlow, "heatFlow"));
  const rows = [["item", "name", header("heat into the body", units.heatFlow)]];
  for (const flow of result.heatFlows ?? []) {
    rows.push(["heat flow", loadName.get(flow.loadId) ?? flow.loadId, w(flow.heat)]);
  }
  const balance = result.heatBalance;
  if (balance) {
    rows.push(["heat in", "all loads", w(balance.heatIn)]);
    rows.push(["heat out", "all loads", w(-balance.heatOut)]);
    rows.push(["out of balance (fraction)", `of ${w(balance.scale)} ${units.heatFlow}`, position(balance.ratio)]);
  }
  return `${BOM}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/**
 * A path plot's samples as CSV (M21.5, ADR-285): each sample's distance along the path and its
 * undeformed position in `lengthUnit`, then the quantity plotted in its display unit. A sample
 * outside the model has an empty value.
 */
export function pathCsv(
  samples: Pick<PathSamples, "count" | "distance" | "positions">,
  values: Float64Array,
  quantity: { label: string; kind: string; unit: string },
  lengthUnit: string,
): string {
  const length = (x: number) => position(fromSi(x, lengthUnit, "length"));
  const rows = [
    [...["distance", "x", "y", "z"].map((c) => header(c, lengthUnit)), header(quantity.label, quantity.unit)],
  ];
  for (let k = 0; k < samples.count; k++) {
    const v = values[k] ?? Number.NaN;
    rows.push([
      length(samples.distance[k] ?? 0),
      ...[0, 1, 2].map((c) => length(samples.positions[3 * k + c] ?? 0)),
      Number.isNaN(v) ? "" : value(fromSi(v, quantity.unit, quantity.kind)),
    ]);
  }
  return `${BOM}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/**
 * A linearised classification line as CSV (SPEC 11.4; M21.1, ADR-286): the line, its method and
 * frame, then its table (membrane, bending, membrane plus bending, peak and total, six components
 * in the line's frame with von Mises and Tresca), then the total stress at each sample with the
 * sample's distance and undeformed position. Lengths in `lengthUnit`, stresses in `stressUnit`.
 */
export function lineCsv(name: string, lin: Linearisation, lengthUnit: string, stressUnit: string): string {
  const length = (x: number) => position(fromSi(x, lengthUnit, "length"));
  const stress = (x: number) => value(fromSi(x, stressUnit, "pressure"));
  const axis = (a: readonly number[]) => a.map((c) => String(Number(c.toFixed(6))));
  const rows: string[][] = [
    ["Classification line", name],
    ["Method", METHOD_NAMES[lin.method]],
    ["Sampling", `${lin.distance.length} points. ${SAMPLING_NOTE}`],
    [header("Thickness", lengthUnit), length(lin.thickness)],
    ["Frame x (through the wall)", ...axis(lin.frame.axes[0])],
    ["Frame y (hoop)", ...axis(lin.frame.axes[1])],
    ["Frame z (meridional)", ...axis(lin.frame.axes[2])],
    [],
    ["Stress", ...LINE_COLUMNS.map((c) => header(LINE_COLUMN_LABELS[c], stressUnit))],
    ...LINE_ROWS.map((row) => [LINE_ROW_LABELS[row], ...LINE_COLUMNS.map((c) => stress(columnOf(lin.rows[row].tensor, c)))]),
    [],
    [
      ...["distance", "x", "y", "z"].map((c) => header(c, lengthUnit)),
      ...LINE_COLUMNS.map((c) => header(`total ${LINE_COLUMN_LABELS[c]}`, stressUnit)),
    ],
  ];
  const count = lin.distance.length;
  for (let k = 0; k < count; k++) {
    const share = count > 1 ? k / (count - 1) : 0;
    const at = [0, 1, 2].map((c) => (lin.start[c] ?? 0) + share * ((lin.end[c] ?? 0) - (lin.start[c] ?? 0)));
    const tensor = [0, 1, 2, 3, 4, 5].map((c) => lin.total[6 * k + c] ?? 0) as unknown as Parameters<typeof columnOf>[0];
    rows.push([length(lin.distance[k] ?? 0), ...at.map(length), ...LINE_COLUMNS.map((c) => stress(columnOf(tensor, c)))]);
  }
  return `${BOM}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/**
 * An XY plot as CSV (SPEC 11.3; M21.5, ADR-319): a row for each point of its axis, a result set's
 * number, kind and name or a mode's number and natural frequency in `frequencyUnit`, then each
 * curve's value in its display unit, already converted; empty where a curve has no value there.
 */
export function xyCsv(
  axis: XyAxis,
  curves: readonly { label: string; unit: string; values: readonly (number | null)[] }[],
  frequencyUnit: string,
): string {
  const first = axis.kind === "sets" ? ["set", "kind", "name"] : ["mode", header("frequency", frequencyUnit)];
  const rows = [[...first, ...curves.map((c) => header(c.label, c.unit))]];
  axis.points.forEach((point, k) => {
    const lead =
      axis.kind === "sets"
        ? [String(point.key), point.kind === "combination" ? "combination" : "load case", point.name]
        : [String(point.key), value(fromSi(point.frequency ?? 0, frequencyUnit, "frequency"))];
    rows.push([...lead, ...curves.map((c) => (c.values[k] == null ? "" : value(c.values[k] as number)))]);
  });
  return `${BOM}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** VTK cell types (VTK's vtkCellType.h), by nodes per element: VTK_TETRA,
 * VTK_QUADRATIC_TETRA and VTK_QUADRATIC_HEXAHEDRON. */
const VTK_CELL_TYPE: Readonly<Record<number, number>> = { 4: 10, 10: 24, 20: 25 };

/**
 * For each VTK node position of a 10-node tetrahedron, the mesh.bin (Gmsh) local node there.
 * VTK lists the mid-edge nodes of edges (0,1), (1,2), (2,0), (0,3), (1,3), (2,3); Gmsh lists
 * (0,1), (1,2), (2,0), (3,0), (3,2), (3,1), so the last two swap. Corners are the same.
 */
export const VTK_NODE_ORDER: Readonly<Record<1 | 2, readonly number[]>> = {
  1: [0, 1, 2, 3],
  2: [0, 1, 2, 3, 4, 5, 6, 7, 9, 8],
};

/**
 * The same for a 20-node hexahedron (VTK_QUADRATIC_HEXAHEDRON). Corners are the same; VTK lists
 * the mid-edge nodes of edges (0,1), (1,2), (2,3), (3,0), then (4,5), (5,6), (6,7), (7,4), then
 * (0,4), (1,5), (2,6), (3,7), where Gmsh lists (0,1), (0,3), (0,4), (1,2), (1,5), (2,3), (2,6),
 * (3,7), (4,5), (4,7), (5,6), (6,7) as nodes 8 to 19.
 */
export const VTK_HEX_NODE_ORDER: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 9, 16, 18, 19, 17, 10, 12, 14, 15];

/** The VTK node order of an element with `nodes` nodes. */
const vtkOrder = (nodes: number) => (nodes === 20 ? VTK_HEX_NODE_ORDER : nodes === 10 ? VTK_NODE_ORDER[2] : VTK_NODE_ORDER[1]);

/** The VTK array name of a fields.bin field: its name and its SI unit. */
const VTK_UNITS: Record<string, string> = { length: "m", pressure: "Pa", strain: "m/m", temperature: "K", heatFlux: "W/m^2" };

/** VTK names the six components of a symmetric tensor XX, YY, ZZ, XY, YZ, XZ, CalculiX's order. */
const COMPONENT_NAMES: Record<string, readonly string[]> = {
  displacement: ["X", "Y", "Z"],
  heatFlux: ["X", "Y", "Z"],
  stress: ["XX", "YY", "ZZ", "XY", "YZ", "XZ"],
  strain: ["XX", "YY", "ZZ", "XY", "YZ", "XZ"],
  principalStress: ["1", "2", "3"],
};

type Block = { bytes: ArrayBufferView; xml: (offset: number) => string };

const xmlText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** A field's VTK array name: its name, with its SI unit where its kind has one. */
function arrayName(name: string, kind: string): string {
  const unit = VTK_UNITS[kind];
  return unit === undefined ? name : `${name} (${unit})`;
}

/** The point data arrays of `fields`, each named with its SI unit and its components named. */
function pointBlocksOf(fields: ResultFields, array: ArrayXml): Block[] {
  return [...fields.fields].map(([name, field]) => {
    const names = COMPONENT_NAMES[name];
    const extra =
      names !== undefined && names.length === field.components ? names.map((n, k) => ` ComponentName${k}="${n}"`).join("") : "";
    return { bytes: field.values, xml: array("Float32", arrayName(name, field.kind), field.components, extra) };
  });
}

type ArrayXml = (type: string, name: string | null, components: number, extra?: string) => (offset: number) => string;

const appendedArray: ArrayXml = (type, name, components, extra = "") => (offset) =>
  `<DataArray type="${type}"${name === null ? "" : ` Name="${xmlText(name)}"`}${
    components > 1 ? ` NumberOfComponents="${components}"` : ""
  }${extra} format="appended" offset="${offset}"/>`;

/** The appended data's blocks in order, each preceded by its byte count as a little-endian
 * UInt64, after the file's head and before its end. */
function appendedParts(head: string, blocks: readonly Block[]): BlobPart[] {
  const parts: BlobPart[] = [head];
  for (const b of blocks) {
    const size = new DataView(new ArrayBuffer(8));
    size.setBigUint64(0, BigInt(b.bytes.byteLength), true);
    parts.push(size.buffer, b.bytes as ArrayBufferView<ArrayBuffer>);
  }
  parts.push("\n</AppendedData>\n</VTKFile>\n");
  return parts;
}

/**
 * The mesh and every field at its nodes as a VTK XML unstructured grid (.vtu) with raw appended
 * data, in SI as stored: undeformed node positions in metres, the fields as point data named
 * with their SI unit (warp by `displacement` to see the deformed shape), and each element's body
 * tag as cell data. Blob parts, so a large model is never copied into one string. `vectors`
 * names the field ParaView offers to warp by (M21.11: a modal run's step its mode's shape).
 */
export function vtuParts(mesh: VolumeMesh, nodes: ResultFields, vectors = "displacement"): BlobPart[] {
  if (nodes.vertexCount !== mesh.nodeCount) {
    throw new Error(
      `The run's node values cover ${nodes.vertexCount} nodes but its mesh has ${mesh.nodeCount}. Run the simulation again; if it happens again, report it as a bug.`,
    );
  }
  const { elementCount, start } = mesh;
  const connectivity = new Int32Array(mesh.elements.length);
  const offsets = new Int32Array(elementCount);
  const types = new Uint8Array(elementCount);
  for (let e = 0; e < elementCount; e++) {
    const base = start[e] ?? 0;
    const end = start[e + 1] ?? 0;
    const map = vtkOrder(end - base);
    for (let k = 0; k < end - base; k++) connectivity[base + k] = mesh.elements[base + (map[k] ?? 0)] ?? 0;
    offsets[e] = end;
    types[e] = VTK_CELL_TYPE[end - base] ?? 0;
  }
  const body = new Int32Array(elementCount);
  for (const b of mesh.bodies) body.fill(b.tag, b.firstElement, b.firstElement + b.elementCount);

  const array = appendedArray;
  const pointBlocks = pointBlocksOf(nodes, array);
  const cellBlocks: Block[] = [{ bytes: body, xml: array("Int32", "body", 1) }];
  const pointsBlock: Block = { bytes: mesh.positions, xml: array("Float64", "Points", 3) };
  const cellsBlocks: Block[] = [
    { bytes: connectivity, xml: array("Int32", "connectivity", 1) },
    { bytes: offsets, xml: array("Int32", "offsets", 1) },
    { bytes: types, xml: array("UInt8", "types", 1) },
  ];

  // Raw appended data: each array is preceded by its byte count as a little-endian UInt64.
  let offset = 0;
  const placed = (blocks: Block[]) =>
    blocks.map((b) => {
      const xml = b.xml(offset);
      offset += 8 + b.bytes.byteLength;
      return xml;
    });
  const pointXml = placed(pointBlocks);
  const cellXml = placed(cellBlocks);
  const [pointsXml] = placed([pointsBlock]);
  const cellsXml = placed(cellsBlocks);
  const warp = nodes.fields.get(vectors);
  const vectorsXml = warp?.components === 3 ? ` Vectors="${xmlText(arrayName(vectors, warp.kind))}"` : "";
  const head = [
    '<?xml version="1.0"?>',
    '<VTKFile type="UnstructuredGrid" version="1.0" byte_order="LittleEndian" header_type="UInt64">',
    "<UnstructuredGrid>",
    `<Piece NumberOfPoints="${mesh.nodeCount}" NumberOfCells="${elementCount}">`,
    `<PointData${vectorsXml}>`,
    ...pointXml,
    "</PointData>",
    '<CellData Scalars="body">',
    ...cellXml,
    "</CellData>",
    "<Points>",
    pointsXml,
    "</Points>",
    "<Cells>",
    ...cellsXml,
    "</Cells>",
    "</Piece>",
    "</UnstructuredGrid>",
    '<AppendedData encoding="raw">',
    "_",
  ].join("\n");
  return appendedParts(head, [...pointBlocks, ...cellBlocks, pointsBlock, ...cellsBlocks]);
}

/**
 * The run's outer surface as the viewer draws it (surface.bin) with every field at its vertices
 * (fields.bin) as a VTK XML polygonal data file (.vtp; SPEC 11.9, M21.11, ADR-307), in SI as
 * stored: undeformed positions in metres, the fields as point data named with their SI unit, and
 * each triangle's face tag as cell data.
 */
export function vtpParts(surface: DisplayMesh, fields: ResultFields, vectors = "displacement"): BlobPart[] {
  const pointCount = surface.positions.length / 3;
  if (fields.vertexCount !== pointCount) {
    throw new Error(
      `The run's surface values cover ${fields.vertexCount} points but its surface has ${pointCount}. Run the simulation again; if it happens again, report it as a bug.`,
    );
  }
  const triangles = surface.indices.length / 3;
  const connectivity = Int32Array.from(surface.indices);
  const offsets = Int32Array.from({ length: triangles }, (_, t) => 3 * (t + 1));
  const face = new Int32Array(triangles);
  for (const f of surface.faces) face.fill(f.tag, f.firstTriangle, f.firstTriangle + f.triangleCount);
  const pointBlocks = pointBlocksOf(fields, appendedArray);
  const cellBlocks: Block[] = [{ bytes: face, xml: appendedArray("Int32", "face", 1) }];
  const pointsBlock: Block = { bytes: surface.positions, xml: appendedArray("Float32", "Points", 3) };
  const polysBlocks: Block[] = [
    { bytes: connectivity, xml: appendedArray("Int32", "connectivity", 1) },
    { bytes: offsets, xml: appendedArray("Int32", "offsets", 1) },
  ];
  let offset = 0;
  const placed = (blocks: Block[]) =>
    blocks.map((b) => {
      const xml = b.xml(offset);
      offset += 8 + b.bytes.byteLength;
      return xml;
    });
  const pointXml = placed(pointBlocks);
  const cellXml = placed(cellBlocks);
  const [pointsXml] = placed([pointsBlock]);
  const polysXml = placed(polysBlocks);
  const warp = fields.fields.get(vectors);
  const vectorsXml = warp?.components === 3 ? ` Vectors="${xmlText(arrayName(vectors, warp.kind))}"` : "";
  const head = [
    '<?xml version="1.0"?>',
    '<VTKFile type="PolyData" version="1.0" byte_order="LittleEndian" header_type="UInt64">',
    "<PolyData>",
    `<Piece NumberOfPoints="${pointCount}" NumberOfVerts="0" NumberOfLines="0" NumberOfStrips="0" NumberOfPolys="${triangles}">`,
    `<PointData${vectorsXml}>`,
    ...pointXml,
    "</PointData>",
    '<CellData Scalars="face">',
    ...cellXml,
    "</CellData>",
    "<Points>",
    pointsXml,
    "</Points>",
    "<Polys>",
    ...polysXml,
    "</Polys>",
    "</Piece>",
    "</PolyData>",
    '<AppendedData encoding="raw">',
    "_",
  ].join("\n");
  return appendedParts(head, [...pointBlocks, ...cellBlocks, pointsBlock, ...polysBlocks]);
}
