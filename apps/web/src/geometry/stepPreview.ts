// SPDX-License-Identifier: AGPL-3.0-or-later
// The STEP preview's pure part (M16.3, ADR-117, ADR-140): what the browser's own OpenCASCADE
// (occt-import-js, run in stepWorker.ts) made of a file, turned into a picture the viewer draws
// and the facts the upload screen shows, or the reason the file is refused before upload. The
// server's import stays the authority for faces, the unit and the mesh: nothing here is stored.

import { toSi } from "../units/convert";
import type { DisplayFace, DisplayMesh } from "../viewer/displayMesh";

/** What occt-import-js's ReadStepFile returns, as far as the preview reads it. */
export type OcctResult = {
  success: boolean;
  meshes?: {
    attributes: { position: { array: ArrayLike<number> } };
    index: { array: ArrayLike<number> };
    brep_faces: { first: number; last: number }[];
  }[];
};

/** The preview of a file the browser could read. Lengths in metres, volume in m³. */
export type StepPreview = {
  mesh: DisplayMesh;
  bodies: number;
  faces: number;
  /** lo x, y, z then hi x, y, z, as the server's GeometryView.bbox. */
  bbox: [number, number, number, number, number, number];
  volume: number;
  /** The length unit the file's header names (a units.json symbol), "none", "several" or "unitless". */
  unit: string;
};

/** The most a file may be: the API's limit (apps/api/src/routes/geometries.ts, MAX_STEP_BYTES). */
export const MAX_STEP_BYTES = 100 * 1000 * 1000;

/** True when the text starts as an ISO 10303-21 file, as the API checks (looksLikeStep). */
export function looksLikeStep(text: string): boolean {
  return text.replace(/^[﻿ \t\r\n]+/, "").startsWith("ISO-10303-21");
}

const SI_PREFIX: Record<string, string> = { "": "m", CENTI: "cm", MILLI: "mm" };
/**
 * Names exporters give a conversion-based length unit, upper case, by the units table's symbol: the
 * import job's list (worker/clearfea_worker/geometry/step_units.py, M20.48, ADR-287).
 */
const NAMES: Record<string, readonly string[]> = {
  m: ["METRE", "METRES", "METER", "METERS", "M"],
  cm: ["CENTIMETRE", "CENTIMETRES", "CENTIMETER", "CENTIMETERS", "CM"],
  mm: ["MILLIMETRE", "MILLIMETRES", "MILLIMETER", "MILLIMETERS", "MM"],
  in: ["INCH", "INCHES", "IN"],
  ft: ["FOOT", "FEET", "FT"],
};
const NAMED: Record<string, string> = Object.fromEntries(
  Object.entries(NAMES).flatMap(([symbol, names]) => names.map((name) => [name, symbol])),
);
/** The representation items that are a file's bodies: solids and surface models. */
const BODY_ITEMS = new Set([
  "MANIFOLD_SOLID_BREP",
  "BREP_WITH_VOIDS",
  "FACETED_BREP",
  "SHELL_BASED_SURFACE_MODEL",
  "FACE_BASED_SURFACE_MODEL",
]);
const STATEMENT = /#(\d+)\s*=\s*([^;]*);/g;
const CONTEXT_UNITS = /GLOBAL_UNIT_ASSIGNED_CONTEXT\s*\(\s*\(([^)]*)\)/;
/** A representation context (a body's representation names one), not a curve's parameter space. */
const A_CONTEXT = /(?<![A-Za-z0-9_])(?:GEOMETRIC_)?REPRESENTATION_CONTEXT\s*\(/;

/** The entities a right-hand side names, outside its strings ('Context #1' names none). */
function namedIn(rhs: string): number[] {
  return [...rhs.replace(/'(?:[^']|'')*'/g, "''").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
}

/** Entities of one file by id, each found once when first asked for (a file of many contexts asks
 * for the same few unit entities again and again); undefined when the file has none. */
function entities(text: string): (id: number) => string | undefined {
  const found = new Map<number, string | undefined>();
  return (id) => {
    if (!found.has(id)) found.set(id, new RegExp(`(?<![0-9])#${id}\\s*=\\s*([^;]*);`).exec(text)?.[1]);
    return found.get(id);
  };
}

/** Metres per unit of a units table symbol; undefined for one the table lacks. */
function tableMetres(symbol: string): number | undefined {
  try {
    return toSi(1, symbol, "length");
  } catch {
    return undefined;
  }
}

/**
 * The length unit an entity is, by the table's symbol or as the file writes it; undefined when it is
 * none. A named unit is known by its symbol only where its factor, read from an SI unit as
 * OpenCASCADE reads it, is the table's: the import job's rule (step_units._length_unit).
 */
function lengthUnit(rhs: string | undefined, entity: (id: number) => string | undefined): string | undefined {
  if (rhs === undefined || !rhs.includes("LENGTH_UNIT")) return undefined;
  const si = /SI_UNIT\s*\(\s*(?:\$|\.(\w+)\.)\s*,\s*\.METRE\.\s*\)/.exec(rhs);
  if (si) return SI_PREFIX[si[1] ?? ""] ?? `${si[1]} metre`;
  const conversion = /CONVERSION_BASED_UNIT\s*\(\s*'([^']*)'\s*,\s*#(\d+)/.exec(rhs);
  if (!conversion) return undefined;
  const name = conversion[1] ?? "";
  const symbol = NAMED[name.trim().toUpperCase()];
  const measure = /LENGTH_MEASURE\s*\(\s*([-+0-9.Ee]+)\s*\)\s*,\s*#(\d+)/.exec(entity(Number(conversion[2])) ?? "");
  const base = measure ? entity(Number(measure[2])) : undefined;
  const baseSi = base?.includes("LENGTH_UNIT") ? /SI_UNIT\s*\(\s*(?:\$|\.(\w+)\.)\s*,\s*\.METRE\.\s*\)/.exec(base) : null;
  const baseSymbol = baseSi ? SI_PREFIX[baseSi[1] ?? ""] : undefined;
  const metres = measure && baseSymbol ? Number(measure[1]) * (tableMetres(baseSymbol) ?? Number.NaN) : Number.NaN;
  const table = symbol === undefined ? undefined : tableMetres(symbol);
  return symbol !== undefined && table !== undefined && Math.abs(metres - table) <= 1e-9 * table ? symbol : `'${name}'`;
}

/** How a file's statements use its contexts: its bodies, its 3D contexts of no length unit, and
 * the entities named by each statement that names a context. */
type ContextUse = { bodies: Set<number>; unitless: Set<number>; users: number[][] };

function contextUse(text: string, contexts: Map<number, string[]>): ContextUse {
  const bodies = new Set<number>();
  // Contexts of no length unit: what a representation in one holds is read in a unit of the
  // reader's choosing, so no other context tells its unit (step_units._bodies_and_unitless).
  const unitless = new Set<number>();
  const statements: [number, string][] = [];
  for (const match of text.matchAll(STATEMENT)) {
    const id = Number(match[1]);
    const rhs = match[2] ?? "";
    statements.push([id, rhs]);
    const kind = /^\s*\(?\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(rhs)?.[1] ?? "";
    if (BODY_ITEMS.has(kind)) bodies.add(id);
    const bare = rhs.replace(/'(?:[^']|'')*'/g, "''");
    if (!contexts.has(id) && A_CONTEXT.test(bare) && !rhs.includes("PARAMETRIC_REPRESENTATION_CONTEXT")) unitless.add(id);
  }
  const users: number[][] = [];
  for (const [id, rhs] of statements) {
    if (contexts.has(id) || unitless.has(id)) continue;
    const refs = namedIn(rhs);
    if (refs.some((r) => contexts.has(r) || unitless.has(r))) users.push(refs);
  }
  return { bodies, unitless, users };
}

/**
 * Whether a body's representation names a context of no length unit: both kernels read it in a unit
 * of their own, whatever the file's other contexts declare, and the import refuses the file (M20.49,
 * ADR-290; step_units.bodies_without_unit).
 */
function bodiesWithoutUnit({ bodies, unitless, users }: ContextUse): boolean {
  return users.some((refs) => refs.some((r) => bodies.has(r)) && refs.some((r) => unitless.has(r)));
}

/**
 * The units of the contexts the bodies' representations name; where none does, of the contexts any
 * entity names; empty where no entity names one. The import job's rule (`_units_that_matter`):
 * OpenCASCADE reads each representation's items in its own context's unit.
 */
function unitsThatMatter({ bodies, unitless, users }: ContextUse, contexts: Map<number, string[]>): Set<string> {
  const blind = (refs: number[][]) => refs.some((r) => r.some((c) => unitless.has(c)));
  const unitsOf = (refs: number[][]) =>
    new Set(refs.flatMap((r) => r.filter((c) => contexts.has(c)).flatMap((c) => contexts.get(c) ?? [])));
  const ofBodies = users.filter((refs) => refs.some((r) => bodies.has(r)));
  if (blind(ofBodies)) return new Set();
  const units = unitsOf(ofBodies);
  if (units.size > 0) return units;
  return blind(users) ? new Set() : unitsOf(users);
}

/**
 * The length unit the file names, read the way the import job reads it
 * (worker/clearfea_worker/geometry/step_units.py) but more simply: the length units its geometric
 * contexts name, an SI metre with its prefix or a named conversion-based unit (the millimetre, the
 * inch and the others by their common names), and where they differ those of the contexts the
 * bodies use (M20.48, ADR-287); a file whose contexts name none, every length unit entity in it.
 * One unit gives its symbol, none "none", different ones "several"; a unit the table lacks gives
 * its STEP text; bodies in a context of no length unit beside one that declares a unit, which the
 * import refuses, "unitless" (M20.49, ADR-290). For the preview only: the import job's reading is
 * the one the geometry keeps.
 */
export function headerUnit(text: string): string {
  const contexts = new Map<number, string[]>();
  const entity = entities(text);
  // Statements that may be a 3D context: those of no length unit are looked for only where one is.
  const mayBeContexts: number[] = [];
  for (const match of text.matchAll(STATEMENT)) {
    const rhs = match[2] ?? "";
    if (rhs.includes("REPRESENTATION_CONTEXT") && !rhs.includes("PARAMETRIC_REPRESENTATION_CONTEXT")) {
      mayBeContexts.push(Number(match[1]));
    }
    const list = CONTEXT_UNITS.exec(rhs);
    if (!list) continue;
    const units = namedIn(list[1] ?? "")
      .map((ref) => lengthUnit(entity(ref), entity))
      .filter((unit): unit is string => unit !== undefined);
    if (units.length > 0) contexts.set(Number(match[1]), units);
  }
  let found = new Set([...contexts.values()].flat());
  if (contexts.size === 0) {
    for (const match of text.matchAll(STATEMENT)) {
      const unit = lengthUnit(match[2], entity);
      if (unit !== undefined) found.add(unit);
    }
  } else if (found.size > 1 || mayBeContexts.some((id) => !contexts.has(id))) {
    const use = contextUse(text, contexts);
    if (bodiesWithoutUnit(use)) return "unitless";
    if (found.size > 1) {
      const matter = unitsThatMatter(use, contexts);
      if (matter.size > 0) found = matter;
    }
  }
  if (found.size === 0) return "none";
  return found.size === 1 ? ([...found][0] as string) : "several";
}

/** Signed volume of the closed triangles' surface (divergence theorem), in the positions' units cubed. */
function enclosedVolume(positions: ArrayLike<number>, index: ArrayLike<number>): number {
  let six = 0;
  const p = (k: number, c: number) => positions[3 * (index[k] ?? 0) + c] ?? 0;
  for (let t = 0; t + 2 < index.length; t += 3) {
    const [ax, ay, az] = [p(t, 0), p(t, 1), p(t, 2)];
    const [bx, by, bz] = [p(t + 1, 0), p(t + 1, 1), p(t + 1, 2)];
    const [cx, cy, cz] = [p(t + 2, 0), p(t + 2, 1), p(t + 2, 2)];
    six += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return six / 6;
}

/**
 * The preview of what occt-import-js read, with positions already in metres (ReadStepFile with
 * linearUnit "meter"), or the reason the file is refused before upload: OpenCASCADE could not
 * read it, or it holds no solid with faces. Each of occt-import-js's meshes is one body; each of
 * its b-rep faces becomes a face of the picture, numbered from 1 in the browser's own order,
 * which need not be the server's (M16.4).
 */
export function previewOf(result: OcctResult, unit: string): StepPreview | string {
  if (!result.success) {
    return "This STEP file could not be read: OpenCASCADE found no geometry it understands in it. Export the part from your CAD system again as STEP (AP214 or AP242) and upload that file.";
  }
  const meshes = (result.meshes ?? []).filter((m) => m.index.array.length >= 3 && m.brep_faces.length > 0);
  if (meshes.length === 0) {
    return "This STEP file holds no solid: it has no faces to mesh. Export the solid bodies of the part, not only curves, points or an empty assembly.";
  }
  let vertexCount = 0;
  let triangleCount = 0;
  for (const m of meshes) {
    vertexCount += m.attributes.position.array.length / 3;
    triangleCount += m.index.array.length / 3;
  }
  const positions = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(triangleCount * 3);
  const faces: DisplayFace[] = [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  let vertexBase = 0;
  let triangleBase = 0;
  for (const m of meshes) {
    const p = m.attributes.position.array;
    const index = m.index.array;
    for (let i = 0; i < p.length; i++) {
      const v = p[i] ?? 0;
      positions[3 * vertexBase + i] = v;
      lo[i % 3] = Math.min(lo[i % 3] ?? v, v);
      hi[i % 3] = Math.max(hi[i % 3] ?? v, v);
    }
    // Faces in b-rep order; occt-import-js writes each face's triangles, and their vertices, together.
    for (const face of m.brep_faces) {
      let first = Infinity;
      let last = -Infinity;
      for (let t = face.first; t <= face.last; t++) {
        for (let c = 0; c < 3; c++) {
          const v = index[3 * t + c] ?? 0;
          first = Math.min(first, v);
          last = Math.max(last, v);
        }
      }
      faces.push({
        tag: faces.length + 1,
        firstVertex: vertexBase + first,
        vertexCount: last - first + 1,
        firstTriangle: triangleBase + face.first,
        triangleCount: face.last - face.first + 1,
      });
    }
    for (let i = 0; i < index.length; i++) indices[3 * triangleBase + i] = vertexBase + (index[i] ?? 0);
    volume += Math.abs(enclosedVolume(p, index));
    vertexBase += p.length / 3;
    triangleBase += index.length / 3;
  }
  return {
    mesh: { positions, indices, faces },
    bodies: meshes.length,
    faces: faces.length,
    bbox: [lo[0] ?? 0, lo[1] ?? 0, lo[2] ?? 0, hi[0] ?? 0, hi[1] ?? 0, hi[2] ?? 0],
    volume,
    unit,
  };
}
