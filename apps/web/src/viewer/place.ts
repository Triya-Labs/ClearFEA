// SPDX-License-Identifier: AGPL-3.0-or-later
// A place on the model that a finding of the geometry check names (M22.38, ADR-423): how much of
// the model round it the camera takes in, and from which side it is seen. The place can be a tenth
// of a millimetre on a part of a hundred, and on the far side of it.
//
// Pure: no React, no three.js. Lengths are metres.

import type { DisplayMesh, TopologyEdge } from "@clearfea/spec";
import { nearestOnSurface } from "./linearisation";

type Point3 = readonly [number, number, number];

/** A place the viewer turns to and marks: a point, the faces and edges there, and its label. */
export interface ViewerPlace {
  at: Point3;
  faces: readonly number[];
  edges: readonly number[];
  text: string;
}

/** The least and the most of the model's size that the sphere round a place takes in. */
const LEAST = 0.01;
const MOST = 0.1;

/** The radius round a place to look at: its edges, but never so near that nothing else is seen. */
export function placeRadius(place: ViewerPlace, edges: readonly Pick<TopologyEdge, "tag" | "points">[], size: number): number {
  const named = new Set(place.edges);
  let reach = 0;
  for (const edge of edges) {
    if (!named.has(edge.tag)) continue;
    for (let i = 0; i + 2 < edge.points.length; i += 3) {
      reach = Math.max(reach, Math.hypot(...place.at.map((v, axis) => (edge.points[i + axis] ?? 0) - v)));
    }
  }
  return Math.min(Math.max(reach, LEAST * size), MOST * size);
}

/** How squarely a face must look at the camera to be seen: the cosine of about 75 degrees. */
const SEEN = 0.25;

/**
 * The direction a place is looked at from. The one the camera has, `from`, where every face that
 * meets there is seen from it; else the middle of those faces' normals, so that the camera stands
 * outside the part and not in it. `from` too where the faces look away from each other, as the two
 * sides of a thin wall do, or none is drawn.
 */
export function placeDirection(
  place: ViewerPlace,
  edges: readonly Pick<TopologyEdge, "tag" | "faces">[],
  mesh: Pick<DisplayMesh, "positions" | "indices" | "faces">,
  from: Point3,
): Point3 {
  const named = new Set(place.edges);
  const tags = new Set([...place.faces, ...edges.filter((edge) => named.has(edge.tag)).flatMap((edge) => edge.faces)]);
  const normals = mesh.faces
    .filter((face) => tags.has(face.tag))
    .map((face) => {
      const indices = mesh.indices.subarray(3 * face.firstTriangle, 3 * (face.firstTriangle + face.triangleCount));
      return nearestOnSurface({ positions: mesh.positions, indices }, [...place.at])?.normal ?? null;
    })
    .filter((normal) => normal !== null);
  const length = Math.hypot(...from);
  if (normals.length === 0 || length === 0) return from;
  const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);
  if (normals.every((normal) => dot(normal, from) >= SEEN * length)) return from;
  const sum = [0, 1, 2].map((axis) => normals.reduce((total, normal) => total + (normal[axis] ?? 0), 0));
  const size = Math.hypot(...sum);
  return size < SEEN * normals.length ? from : ([0, 1, 2].map((axis) => (sum[axis] ?? 0) / size) as [number, number, number]);
}
