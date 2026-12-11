// SPDX-License-Identifier: AGPL-3.0-or-later
// Vertices of a geometry for the viewer (M19.11a, ADR-199). topology.json lists bodies, faces and
// edges but no vertices, so the viewer finds them where the edges' polylines end: the ends of
// every edge, with the ends that meet at one point taken once. A closed edge (a full circle)
// has one vertex, where its polyline starts and ends. Vertices are numbered from 1 in the order
// of the edges that reach them; the numbers are the viewer's own and nothing stores them.

/** An edge as the viewer reads it from topology.json: its tag and its polyline. */
export type EdgeEnds = { tag: number; points: readonly number[] };

export type Vertex = {
  tag: number;
  /** Its position in metres. */
  position: [number, number, number];
  /** The edges that end at it, ascending. */
  edges: number[];
};

/**
 * The vertices where the edges end. Ends closer than `tolerance` (metres) are one vertex; the
 * default is a millionth of the edges' extent, well below any feature a mesh can resolve.
 */
export function verticesOf(edges: readonly EdgeEnds[], tolerance?: number): Vertex[] {
  const ends: { edge: number; at: [number, number, number] }[] = [];
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const edge of [...edges].sort((a, b) => a.tag - b.tag)) {
    const count = Math.floor(edge.points.length / 3);
    if (count === 0) continue;
    for (const k of count === 1 ? [0] : [0, count - 1]) {
      const at: [number, number, number] = [edge.points[k * 3] ?? 0, edge.points[k * 3 + 1] ?? 0, edge.points[k * 3 + 2] ?? 0];
      ends.push({ edge: edge.tag, at });
      at.forEach((x, i) => {
        lo[i] = Math.min(lo[i] ?? x, x);
        hi[i] = Math.max(hi[i] ?? x, x);
      });
    }
  }
  const extent = ends.length === 0 ? 0 : Math.hypot((hi[0] ?? 0) - (lo[0] ?? 0), (hi[1] ?? 0) - (lo[1] ?? 0), (hi[2] ?? 0) - (lo[2] ?? 0));
  const within = tolerance ?? Math.max(extent * 1e-6, 1e-12);
  const vertices: Vertex[] = [];
  // Ends are matched through a grid of cells one tolerance wide, so a large model stays quick.
  const cells = new Map<string, Vertex[]>();
  const cellOf = (at: readonly number[]) => at.map((x) => Math.floor(x / within));
  for (const end of ends) {
    const [cx, cy, cz] = cellOf(end.at);
    let found: Vertex | undefined;
    for (let dx = -1; dx <= 1 && found === undefined; dx++) {
      for (let dy = -1; dy <= 1 && found === undefined; dy++) {
        for (let dz = -1; dz <= 1 && found === undefined; dz++) {
          found = cells
            .get(`${(cx ?? 0) + dx},${(cy ?? 0) + dy},${(cz ?? 0) + dz}`)
            ?.find((v) => Math.hypot(v.position[0] - end.at[0], v.position[1] - end.at[1], v.position[2] - end.at[2]) <= within);
        }
      }
    }
    if (found === undefined) {
      found = { tag: vertices.length + 1, position: end.at, edges: [] };
      vertices.push(found);
      const key = `${cx},${cy},${cz}`;
      cells.set(key, [...(cells.get(key) ?? []), found]);
    }
    if (!found.edges.includes(end.edge)) found.edges.push(end.edge);
  }
  for (const vertex of vertices) vertex.edges.sort((a, b) => a - b);
  return vertices;
}

/**
 * The tag of the point nearest the pointer on screen, within `slop` pixels, or null. `project`
 * maps a world point to screen pixels and its distance from the camera, or null when it is behind
 * the camera; `hidden` says whether a point at that distance is behind the model's surface.
 */
export function nearestPoint(
  points: readonly { tag: number; position: readonly number[] }[],
  pointer: readonly [number, number],
  slop: number,
  project: (point: readonly number[]) => { x: number; y: number; depth: number } | null,
  hidden: (depth: number) => boolean,
): number | null {
  let best: number | null = null;
  let bestDistance = slop;
  for (const point of points) {
    const at = project(point.position);
    if (at === null) continue;
    const distance = Math.hypot(pointer[0] - at.x, pointer[1] - at.y);
    if (distance >= bestDistance || hidden(at.depth)) continue;
    best = point.tag;
    bestDistance = distance;
  }
  return best;
}
