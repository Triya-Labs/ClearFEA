// SPDX-License-Identifier: AGPL-3.0-or-later
// Reader for the display mesh file (display.bin), format in packages/spec/display-mesh.md. The
// reader itself is in @clearfea/spec since M21.8 (ADR-310), which the API shares; the viewer's
// helpers are here.

import { ALL_SIDES, type DisplayFace, type DisplayMesh } from "@clearfea/spec";

export { type DisplayFace, type DisplayMesh, DisplayMeshError, parseDisplayMesh } from "@clearfea/spec";

/** The face that owns a triangle, found by its triangle range; null if out of range. */
export function faceAtTriangle(mesh: DisplayMesh, triangle: number): DisplayFace | null {
  let low = 0;
  let high = mesh.faces.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const face = mesh.faces[middle];
    if (face === undefined) return null;
    if (triangle < face.firstTriangle) high = middle - 1;
    else if (triangle >= face.firstTriangle + face.triangleCount) low = middle + 1;
    else return face;
  }
  return null;
}

/**
 * The outline of every face: each triangle edge that only one triangle of its face uses.
 * Returned as line segments (two x, y, z points each), ready for a three.js LineSegments.
 */
export function faceOutlines(mesh: DisplayMesh): Float32Array {
  const { positions, indices } = mesh;
  const segments: number[] = [];
  for (const face of mesh.faces) {
    const uses = new Map<number, number>();
    const span = face.vertexCount;
    const key = (a: number, b: number) => (a < b ? a * span + b : b * span + a);
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      for (let e = 0; e < 3; e++) {
        const a = (indices[t * 3 + e] ?? 0) - face.firstVertex;
        const b = (indices[t * 3 + ((e + 1) % 3)] ?? 0) - face.firstVertex;
        const k = key(a, b);
        uses.set(k, (uses.get(k) ?? 0) + 1);
      }
    }
    for (const [k, count] of uses) {
      if (count !== 1) continue;
      for (const local of [Math.floor(k / span), k % span]) {
        const v = (face.firstVertex + local) * 3;
        segments.push(positions[v] ?? 0, positions[v + 1] ?? 0, positions[v + 2] ?? 0);
      }
    }
  }
  return new Float32Array(segments);
}

/**
 * Every triangle side that is an element edge, once per face: the element edges of an analysis
 * mesh's surface. A side the file marks as inside an element face (a quadrilateral's diagonal,
 * M20.56) is left out unless another triangle of the face has it as an edge. Returned as line
 * segments, like faceOutlines.
 */
export function triangleEdges(mesh: DisplayMesh): Float32Array {
  const { positions, indices, sides } = mesh;
  const segments: number[] = [];
  for (const face of mesh.faces) {
    const seen = new Set<number>();
    const span = face.vertexCount;
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      const own = sides?.[t] ?? ALL_SIDES;
      for (let e = 0; e < 3; e++) {
        if ((own & (1 << e)) === 0) continue;
        const a = indices[t * 3 + e] ?? 0;
        const b = indices[t * 3 + ((e + 1) % 3)] ?? 0;
        const la = a - face.firstVertex;
        const lb = b - face.firstVertex;
        const k = la < lb ? la * span + lb : lb * span + la;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const v of [a * 3, b * 3]) {
          segments.push(positions[v] ?? 0, positions[v + 1] ?? 0, positions[v + 2] ?? 0);
        }
      }
    }
  }
  return new Float32Array(segments);
}
