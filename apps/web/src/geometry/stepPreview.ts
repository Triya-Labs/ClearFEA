// SPDX-License-Identifier: AGPL-3.0-or-later
// The STEP preview's pure part (M16.3, ADR-117, ADR-140): what the browser's own OpenCASCADE
// (occt-import-js, run in stepWorker.ts) made of a file, turned into a picture the viewer draws
// and the facts the upload screen shows, or the reason the file is refused before upload. The
// server's import stays the authority for faces, the unit and the mesh: nothing here is stored.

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
  /** The length unit the file's header names (a units.json symbol), "none" or "several". */
  unit: string;
};

/** The most a file may be: the API's limit (apps/api/src/routes/geometries.ts, MAX_STEP_BYTES). */
export const MAX_STEP_BYTES = 100 * 1000 * 1000;

/** True when the text starts as an ISO 10303-21 file, as the API checks (looksLikeStep). */
export function looksLikeStep(text: string): boolean {
  return text.replace(/^[﻿ \t\r\n]+/, "").startsWith("ISO-10303-21");
}

const SI_PREFIX: Record<string, string> = { "": "m", CENTI: "cm", MILLI: "mm" };
const NAMED: Record<string, string> = { INCH: "in", INCHES: "in", FOOT: "ft", FEET: "ft" };

/**
 * The length unit the file names, read the way the import job reads it
 * (worker/clearfea_worker/geometry/step_units.py) but more simply: every length unit entity in
 * the file, an SI metre with its prefix or a named conversion-based unit. One unit gives its
 * symbol, none "none", different ones "several"; a unit the table lacks gives its STEP text. For
 * the preview only: the import job's reading is the one the geometry keeps.
 */
export function headerUnit(text: string): string {
  const found = new Set<string>();
  for (const match of text.matchAll(/#\d+\s*=\s*\(([^;]*LENGTH_UNIT[^;]*)\)\s*;/g)) {
    const entity = match[1] ?? "";
    const si = /SI_UNIT\(\s*(?:\$|\.(\w+)\.)\s*,\s*\.METRE\.\s*\)/.exec(entity);
    const named = /CONVERSION_BASED_UNIT\(\s*'([^']*)'/.exec(entity);
    if (si) found.add(SI_PREFIX[si[1] ?? ""] ?? `${si[1]} metre`);
    else if (named) found.add(NAMED[(named[1] ?? "").trim().toUpperCase()] ?? `'${named[1]}'`);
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
