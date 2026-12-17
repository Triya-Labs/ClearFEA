// SPDX-License-Identifier: AGPL-3.0-or-later
// Reader for the display mesh file (display.bin), format in packages/spec/display-mesh.md. The
// worker writes it (worker/clearfea_worker/geometry/display.py); both sides are tested against
// packages/spec/fixtures/display-two-faces.bin (version 1) and display-quad-sides.bin (version 2,
// which says which triangle sides are element edges: M20.56, ADR-314). Here since M21.8 (ADR-310),
// so that the API reads a preparation's faces for the supports' checks before a run as the browser
// does; the viewer's helpers stay in apps/web/src/viewer/displayMesh.ts.

const MAGIC = "CFDM";
/** The versions this reader takes: 2 adds each triangle's sides after the face table. */
const VERSIONS = [1, 2];
const SIDES_VERSION = 2;
/** A triangle all three of whose sides are element edges. */
export const ALL_SIDES = 0b111;
const HEADER_BYTES = 20;
const FACE_BYTES = 20;

/** One face's run of vertices and triangles in the shared arrays. */
export type DisplayFace = {
  tag: number;
  firstVertex: number;
  vertexCount: number;
  firstTriangle: number;
  triangleCount: number;
};

export type DisplayMesh = {
  /** x, y, z per vertex, in metres. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  /** In ascending tag order; triangle runs follow each other without gaps. */
  faces: DisplayFace[];
  /**
   * Per triangle, which of its sides are element edges: bit k for the side from its vertex k to
   * vertex k + 1. Absent when every side is one (a version 1 file); a quadrilateral drawn as two
   * triangles leaves its diagonal out of both (version 2).
   */
  sides?: Uint8Array;
};

export class DisplayMeshError extends Error {}

const broken = (why: string) =>
  new DisplayMeshError(
    `The display mesh of this geometry is damaged (${why}). Upload the STEP file again; if it happens again, report it as a bug.`,
  );

/** Reads and checks a display.bin file. Throws DisplayMeshError with a user-facing message. */
export function parseDisplayMesh(buffer: ArrayBuffer): DisplayMesh {
  if (buffer.byteLength < HEADER_BYTES) throw broken("the file is shorter than its header");
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== MAGIC) throw broken("it does not start with CFDM");
  const version = view.getUint32(4, true);
  if (!VERSIONS.includes(version)) {
    throw new DisplayMeshError(
      `The display mesh is format version ${version}, but this viewer reads only versions ${VERSIONS.join(" and ")}. Reload the page to get the current viewer.`,
    );
  }
  const vertexCount = view.getUint32(8, true);
  const triangleCount = view.getUint32(12, true);
  const faceCount = view.getUint32(16, true);
  const positionsStart = HEADER_BYTES;
  const indicesStart = positionsStart + vertexCount * 12;
  const facesStart = indicesStart + triangleCount * 12;
  const sidesStart = facesStart + faceCount * FACE_BYTES;
  const sidesBytes = version === SIDES_VERSION ? triangleCount : 0;
  if (sidesStart + sidesBytes !== buffer.byteLength) {
    throw broken(`its ${buffer.byteLength} bytes do not match its header`);
  }

  // Copy the arrays so they do not depend on the input's alignment or byte order.
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < positions.length; i++) {
    positions[i] = view.getFloat32(positionsStart + i * 4, true);
  }
  const indices = new Uint32Array(triangleCount * 3);
  for (let i = 0; i < indices.length; i++) {
    indices[i] = view.getUint32(indicesStart + i * 4, true);
  }

  const faces: DisplayFace[] = [];
  let nextTriangle = 0;
  for (let k = 0; k < faceCount; k++) {
    const at = facesStart + k * FACE_BYTES;
    const face: DisplayFace = {
      tag: view.getInt32(at, true),
      firstVertex: view.getUint32(at + 4, true),
      vertexCount: view.getUint32(at + 8, true),
      firstTriangle: view.getUint32(at + 12, true),
      triangleCount: view.getUint32(at + 16, true),
    };
    const previous = faces[faces.length - 1];
    if (previous !== undefined && face.tag <= previous.tag) {
      throw broken("its faces are not in ascending tag order");
    }
    if (face.firstTriangle !== nextTriangle) throw broken(`face ${face.tag} leaves a gap`);
    nextTriangle += face.triangleCount;
    if (face.firstVertex + face.vertexCount > vertexCount || nextTriangle > triangleCount) {
      throw broken(`face ${face.tag} runs past the end of the arrays`);
    }
    const end = face.firstVertex + face.vertexCount;
    for (let i = face.firstTriangle * 3; i < nextTriangle * 3; i++) {
      const index = indices[i] ?? -1;
      if (index < face.firstVertex || index >= end) {
        throw broken(`face ${face.tag} uses vertices outside its own range`);
      }
    }
    faces.push(face);
  }
  if (nextTriangle !== triangleCount) throw broken("some triangles belong to no face");
  if (version !== SIDES_VERSION) return { positions, indices, faces };
  const sides = new Uint8Array(buffer.slice(sidesStart, sidesStart + sidesBytes));
  if (sides.some((bits) => bits > ALL_SIDES)) throw broken("it marks a triangle side that does not exist");
  return { positions, indices, faces, sides };
}
