// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes a display mesh file (packages/spec/display-mesh.md, version 1) for tests whose faces the
// shared fixture does not hold, and a bored block's: a flat face and a bore, which the check of a
// bearing load reads (M22.34).

export type DrawnFace = { tag: number; points: readonly (readonly [number, number, number])[]; triangles: readonly (readonly [number, number, number])[] };

export function encodeDisplay(faces: readonly DrawnFace[]): ArrayBuffer {
  const vertices = faces.reduce((n, f) => n + f.points.length, 0);
  const triangles = faces.reduce((n, f) => n + f.triangles.length, 0);
  const indicesAt = 20 + vertices * 12;
  const facesAt = indicesAt + triangles * 12;
  const buffer = new ArrayBuffer(facesAt + faces.length * 20);
  const view = new DataView(buffer);
  new Uint8Array(buffer, 0, 4).set([..."CFDM"].map((c) => c.charCodeAt(0)));
  for (const [k, x] of [1, vertices, triangles, faces.length].entries()) view.setUint32(4 + 4 * k, x, true);
  let [vertex, triangle] = [0, 0];
  for (const [k, face] of faces.entries()) {
    for (const [i, x] of face.points.flat().entries()) view.setFloat32(20 + (vertex * 3 + i) * 4, x, true);
    for (const [i, x] of face.triangles.flat().entries()) view.setUint32(indicesAt + (triangle * 3 + i) * 4, vertex + x, true);
    for (const [i, x] of [face.tag, vertex, face.points.length, triangle, face.triangles.length].entries()) view.setUint32(facesAt + k * 20 + i * 4, x, true);
    vertex += face.points.length;
    triangle += face.triangles.length;
  }
  return buffer;
}

/** The Setup tests' block: its flat face 3 and, as face 7, a bore of 10 mm radius along z in 24 facets, the last `cut` of them missing. */
export function boredFaces(cut = 0): DrawnFace[] {
  const [n, r] = [24, 0.01];
  const round = [0, 0.02].flatMap((z) =>
    Array.from({ length: n }, (_, k) => [0.05 + r * Math.cos((2 * Math.PI * k) / n), 0.025 + r * Math.sin((2 * Math.PI * k) / n), z] as const),
  );
  return [
    {
      tag: 3,
      points: [
        [0, 0, 0],
        [0.1, 0, 0],
        [0.1, 0.05, 0],
        [0, 0.05, 0],
      ],
      triangles: [
        [0, 2, 1],
        [0, 3, 2],
      ],
    },
    {
      tag: 7,
      points: round,
      triangles: Array.from({ length: n - cut }, (_, k) => {
        const next = (k + 1) % n;
        // Turned out of the body, which is into the hole.
        return [[k, n + next, next] as const, [k, n + k, n + next] as const];
      }).flat(),
    },
  ];
}
