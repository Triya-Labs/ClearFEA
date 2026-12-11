// SPDX-License-Identifier: AGPL-3.0-or-later
// Cut planes (M3.4, ADR-053): the section of a run's volume mesh by a plane, computed in the
// browser from the run's mesh.bin (packages/spec/volume-mesh.md). A 10-node tetrahedron is
// split into eight 4-node tetrahedra through its mid-edge nodes, so curved elements and the
// mid-edge nodes' values take part, and each small tetrahedron is cut by the plane. Every
// section vertex lies on an edge between two mesh nodes, so it is stored as those two nodes
// and how far along it is: any nodal field (and the deformed shape) is then drawn on the
// section by linear interpolation along that edge, without cutting again. Versions 1 to 3 of
// the file are read; a version 3 block of hexahedra is refused with a plain message until
// M20.7b cuts them (M20.4a, ADR-212).

const MAGIC = "CFVM";
const VERSION = 3;
/** Version 2 (ADR-105) adds two counts to version 1's header and the edges' segments at the end;
 * version 3 (M20.4a, ADR-212) has a header of its own, element blocks and interfaces. */
const HEADER_BYTES = { 1: 32, 2: 40, 3: 48 } as const;

/** The element types of a version 3 block, by type code (packages/spec/volume-mesh.md). */
const ELEMENT_TYPES: Record<number, { name: string; nodes: number; order: 1 | 2; tetrahedron: boolean; reserved?: true }> = {
  1: { name: "4-node tetrahedra", nodes: 4, order: 1, tetrahedron: true },
  2: { name: "10-node tetrahedra", nodes: 10, order: 2, tetrahedron: true },
  3: { name: "8-node hexahedra", nodes: 8, order: 1, tetrahedron: false },
  4: { name: "20-node hexahedra", nodes: 20, order: 2, tetrahedron: false },
  5: { name: "6-node wedges", nodes: 6, order: 1, tetrahedron: false, reserved: true },
  6: { name: "15-node wedges", nodes: 15, order: 2, tetrahedron: false, reserved: true },
};

/** The volume mesh as the cut needs it: nodes and element connectivity, 0-based. Tetrahedra
 * only: a version 3 file with a block of hexahedra is refused until M20.7b reads them. */
export type VolumeMesh = {
  order: 1 | 2;
  nodeCount: number;
  elementCount: number;
  /** x, y, z per node, in metres. */
  positions: Float64Array;
  /** 4 or 10 node indices per element, in Gmsh's node order. */
  elements: Uint32Array;
  /** Each body's run of elements, in ascending tag order (M3.6: hidden bodies are not cut). */
  bodies: { tag: number; firstElement: number; elementCount: number }[];
};

export class VolumeMeshError extends Error {}

const broken = (why: string) =>
  new VolumeMeshError(
    `The mesh file of this run is damaged (${why}). Run the simulation again; if it happens again, report it as a bug.`,
  );

/** Reads and checks a mesh.bin file of version 1, 2 or 3. Throws VolumeMeshError with a
 * user-facing message. */
export function parseVolumeMesh(buffer: ArrayBuffer): VolumeMesh {
  if (buffer.byteLength < HEADER_BYTES[1]) throw broken("the file is shorter than its header");
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== MAGIC) throw broken("it does not start with CFVM");
  const version = view.getUint32(4, true);
  if (version !== 1 && version !== 2 && version !== 3) {
    throw new VolumeMeshError(
      `The mesh file is format version ${version}, but this viewer reads only versions 1 to ${VERSION}. Reload the page to get the current viewer.`,
    );
  }
  const header = HEADER_BYTES[version];
  if (buffer.byteLength < header) throw broken("the file is shorter than its header");
  const order = view.getUint32(8, true);
  if (order !== 1 && order !== 2) throw broken(`its element order ${order} is not 1 or 2`);
  const npe = order === 1 ? 4 : 10;
  const nodeCount = view.getUint32(12, true);
  const elementCount = view.getUint32(16, true);
  // The counts after the elements; the faces' entries, the edges' segments (two or three nodes
  // each) and the interfaces are not needed for a cut, only counted.
  const u32 = (at: number) => view.getUint32(at, true);
  const v3 = version === 3;
  const indexCount = v3 ? u32(20) : elementCount * npe;
  const [bodyCount, faceCount, entryCount] = v3 ? [u32(24), u32(28), u32(32)] : [u32(20), u32(24), u32(28)];
  const edgeCount = v3 ? u32(36) : version === 2 ? u32(32) : 0;
  const segmentCount = v3 ? u32(40) : version === 2 ? u32(36) : 0;
  const interfaceCount = v3 ? u32(44) : 0;
  const elementsStart = header + nodeCount * 24;
  const bodyBytes = v3 ? 20 : 12;
  const expected =
    elementsStart +
    indexCount * 4 +
    bodyCount * bodyBytes +
    (faceCount + edgeCount + interfaceCount) * 12 +
    entryCount * 8 +
    segmentCount * (order + 1) * 4;
  if (expected !== buffer.byteLength) throw broken(`its ${buffer.byteLength} bytes do not match its header`);
  const bodies: VolumeMesh["bodies"] = [];
  const bodiesStart = elementsStart + indexCount * 4;
  let next = 0;
  for (let k = 0; k < bodyCount; k++) {
    const at = bodiesStart + k * bodyBytes;
    const tag = view.getInt32(at, true);
    const [firstElement, count] = v3 ? [u32(at + 12), u32(at + 16)] : [u32(at + 4), u32(at + 8)];
    if (v3) {
      const type = ELEMENT_TYPES[u32(at + 4)];
      if (type === undefined || type.reserved) throw broken(`body ${tag} holds an element type no mesh holds yet`);
      if (type.nodes !== u32(at + 8) || type.order !== order) throw broken(`body ${tag}'s block does not match its element type`);
      if (firstElement !== next) throw broken(`body ${tag}'s block is out of order`);
      if (!type.tetrahedron) {
        throw new VolumeMeshError(
          `Body ${tag} of this run's mesh is meshed with ${type.name}, which this viewer cannot yet cut, threshold or export.`,
        );
      }
      next += count;
    }
    if (firstElement + count > elementCount) throw broken(`body ${tag} runs past the last element`);
    bodies.push({ tag, firstElement, elementCount: count });
  }
  if (v3 && (next !== elementCount || indexCount !== elementCount * npe)) throw broken("its blocks do not cover its elements");
  // The header keeps positions on an 8-byte boundary, so the arrays are views, not copies,
  // on a little-endian machine (every browser ClearFEA supports).
  const positions = new Float64Array(buffer, header, nodeCount * 3);
  const elements = new Uint32Array(buffer, elementsStart, indexCount);
  for (let i = 0; i < elements.length; i++) {
    if ((elements[i] ?? 0) >= nodeCount) throw broken("an element uses a node that does not exist");
  }
  return { order, nodeCount, elementCount, positions, elements, bodies };
}

/** A cut plane: the points x with normal · x = offset; the side normal · x > offset is cut away. */
export type Plane = { normal: readonly [number, number, number]; offset: number };

/**
 * The section: vertex v lies on the mesh edge from node `from[v]` to node `to[v]`, a fraction
 * `t[v]` of the way along it, at `points[3v..3v+2]` on the undeformed mesh, and `triangles`
 * holds three vertex indices per triangle, counter-clockwise seen from the cut-away side.
 */
export type Section = {
  from: Uint32Array;
  to: Uint32Array;
  t: Float32Array;
  points: Float32Array;
  triangles: Uint32Array;
  /** Elements the plane passes through. */
  elementsCut: number;
};

/** The eight 4-node tetrahedra of a 10-node one, in Gmsh's node numbering: four at the
 * corners and four around the diagonal between mid-edge nodes 4 (edge 0-1) and 8 (edge 3-2). */
const SUB_TETS = [
  [0, 4, 6, 7],
  [4, 1, 5, 9],
  [6, 5, 2, 8],
  [7, 9, 8, 3],
  [4, 8, 5, 9],
  [4, 8, 9, 7],
  [4, 8, 7, 6],
  [4, 8, 6, 5],
] as const;
const LINEAR = [[0, 1, 2, 3]] as const;

/** A growable typed array. */
class Grow<T extends Uint32Array | Float32Array> {
  length = 0;
  data: T;
  private readonly make: (n: number) => T;
  constructor(data: T, make: (n: number) => T) {
    this.data = data;
    this.make = make;
  }
  push(value: number): void {
    if (this.length === this.data.length) {
      const bigger = this.make(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = value;
  }
  done(): T {
    return this.data.slice(0, this.length) as T;
  }
}

/** Cuts the mesh by the plane, leaving out the elements of hidden bodies (M3.6). */
export function cutMesh(mesh: VolumeMesh, plane: Plane, hiddenBodies: ReadonlySet<number> = new Set()): Section {
  const { positions, nodeCount } = mesh;
  const [nx, ny, nz] = plane.normal;
  const distance = new Float64Array(nodeCount);
  for (let n = 0; n < nodeCount; n++) {
    distance[n] = nx * (positions[3 * n] ?? 0) + ny * (positions[3 * n + 1] ?? 0) + nz * (positions[3 * n + 2] ?? 0) - plane.offset;
  }
  return slice(mesh, distance, () => plane.normal, hiddenBodies);
}

/**
 * The iso-surface of a nodal field at `level` (M17.3, ADR-143): where the field, linear between
 * the nodes of each small tetrahedron, takes that value, leaving out hidden bodies. Built as the
 * cut plane's section is, so values and the deformed shape are drawn on it the same way. Each
 * triangle faces the larger values.
 */
export function isoSurface(
  mesh: VolumeMesh,
  values: ArrayLike<number>,
  level: number,
  hiddenBodies: ReadonlySet<number> = new Set(),
): Section {
  const distance = new Float64Array(mesh.nodeCount);
  for (let n = 0; n < mesh.nodeCount; n++) distance[n] = (values[n] ?? 0) - level;
  const { positions } = mesh;
  // From a node with the smaller values to one with the larger: the side it faces. The two lie
  // on either side of the triangle's plane, or on it only when the triangle has no area.
  return slice(
    mesh,
    distance,
    (above, below) => [
      (positions[3 * above] ?? 0) - (positions[3 * below] ?? 0),
      (positions[3 * above + 1] ?? 0) - (positions[3 * below + 1] ?? 0),
      (positions[3 * above + 2] ?? 0) - (positions[3 * below + 2] ?? 0),
    ],
    hiddenBodies,
  );
}

/**
 * Cuts the mesh where `distance` (one per node) changes sign, a node at 0 counting as above.
 * Each triangle faces along `facing(above, below)`, given a node of its tetrahedron on each side.
 */
function slice(
  mesh: VolumeMesh,
  distance: Float64Array,
  facing: (above: number, below: number) => readonly [number, number, number],
  hiddenBodies: ReadonlySet<number>,
): Section {
  const { positions, elements, nodeCount } = mesh;
  const from = new Grow(new Uint32Array(1024), (n) => new Uint32Array(n));
  const to = new Grow(new Uint32Array(1024), (n) => new Uint32Array(n));
  const t = new Grow(new Float32Array(1024), (n) => new Float32Array(n));
  const points = new Grow(new Float32Array(3072), (n) => new Float32Array(n));
  const triangles = new Grow(new Uint32Array(3072), (n) => new Uint32Array(n));
  // One section vertex per cut mesh edge, shared by the triangles on both sides of it.
  const vertexOfEdge = new Map<number, number>();
  const vertex = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = lo * nodeCount + hi;
    let v = vertexOfEdge.get(key);
    if (v === undefined) {
      v = from.length;
      vertexOfEdge.set(key, v);
      const dl = distance[lo] ?? 0;
      const dh = distance[hi] ?? 0;
      const f = dl / (dl - dh);
      from.push(lo);
      to.push(hi);
      t.push(f);
      for (let i = 0; i < 3; i++) {
        const pl = positions[3 * lo + i] ?? 0;
        points.push(pl + f * ((positions[3 * hi + i] ?? 0) - pl));
      }
    }
    return v;
  };
  /** Adds a triangle, turned to face the cut-away side so the section is lit from there. */
  const triangle = (a: number, b: number, c: number, above: number, below: number): void => {
    const p = points.data;
    const [nx, ny, nz] = facing(above, below);
    const ux = (p[3 * b] ?? 0) - (p[3 * a] ?? 0);
    const uy = (p[3 * b + 1] ?? 0) - (p[3 * a + 1] ?? 0);
    const uz = (p[3 * b + 2] ?? 0) - (p[3 * a + 2] ?? 0);
    const vx = (p[3 * c] ?? 0) - (p[3 * a] ?? 0);
    const vy = (p[3 * c + 1] ?? 0) - (p[3 * a + 1] ?? 0);
    const vz = (p[3 * c + 2] ?? 0) - (p[3 * a + 2] ?? 0);
    const turn = nx * (uy * vz - uz * vy) + ny * (uz * vx - ux * vz) + nz * (ux * vy - uy * vx);
    // A plane through nodes leaves triangles of no area; they draw nothing.
    if (turn === 0) return;
    triangles.push(a);
    triangles.push(turn < 0 ? c : b);
    triangles.push(turn < 0 ? b : c);
  };

  const npe = mesh.order === 1 ? 4 : 10;
  const tets = mesh.order === 1 ? LINEAR : SUB_TETS;
  const above: number[] = [];
  const below: number[] = [];
  let elementsCut = 0;
  const hidden = new Uint8Array(mesh.elementCount);
  for (const body of mesh.bodies) {
    if (hiddenBodies.has(body.tag)) hidden.fill(1, body.firstElement, body.firstElement + body.elementCount);
  }
  for (let e = 0; e < mesh.elementCount; e++) {
    if (hidden[e] === 1) continue;
    const base = e * npe;
    // A node exactly on the plane counts as cut away, so every cut edge has one node on each side.
    let some = false;
    let all = true;
    for (let k = 0; k < npe; k++) {
      const up = (distance[elements[base + k] ?? 0] ?? 0) >= 0;
      some ||= up;
      all &&= up;
    }
    if (!some || all) continue;
    elementsCut++;
    for (const tet of tets) {
      above.length = 0;
      below.length = 0;
      for (const k of tet) {
        const node = elements[base + k] ?? 0;
        ((distance[node] ?? 0) >= 0 ? above : below).push(node);
      }
      if (above.length === 0 || below.length === 0) continue;
      if (above.length === 2) {
        const [a = 0, b = 0] = above;
        const [c = 0, d = 0] = below;
        // The four cut edges a-c, a-d, b-d, b-c go round the quadrilateral in order.
        const ac = vertex(a, c);
        const ad = vertex(a, d);
        const bd = vertex(b, d);
        const bc = vertex(b, c);
        triangle(ac, ad, bd, a, c);
        triangle(ac, bd, bc, a, c);
      } else {
        const [lone, others] = above.length === 1 ? [above[0] ?? 0, below] : [below[0] ?? 0, above];
        triangle(vertex(lone, others[0] ?? 0), vertex(lone, others[1] ?? 0), vertex(lone, others[2] ?? 0), above[0] ?? 0, below[0] ?? 0);
      }
    }
  }
  return {
    from: from.done(),
    to: to.done(),
    t: t.done(),
    points: points.done(),
    triangles: triangles.done(),
    elementsCut,
  };
}

/** One value per section vertex from one value per mesh node, interpolated along each cut edge. */
export function sectionValues(section: Section, nodeValues: Float32Array): Float32Array {
  const out = new Float32Array(section.t.length);
  for (let v = 0; v < out.length; v++) {
    const a = nodeValues[section.from[v] ?? 0] ?? 0;
    const b = nodeValues[section.to[v] ?? 0] ?? 0;
    out[v] = a + (section.t[v] ?? 0) * (b - a);
  }
  return out;
}

/** Section vertex positions, x + scale · u interpolated along each cut edge; without a
 * displacement (three values per node), the undeformed positions. */
export function sectionPositions(
  section: Section,
  positions: Float64Array,
  displacement: Float32Array | null,
  scale: number,
): Float32Array {
  const out = new Float32Array(section.t.length * 3);
  for (let v = 0; v < section.t.length; v++) {
    const a = section.from[v] ?? 0;
    const b = section.to[v] ?? 0;
    const f = section.t[v] ?? 0;
    for (let i = 0; i < 3; i++) {
      let pa = positions[3 * a + i] ?? 0;
      let pb = positions[3 * b + i] ?? 0;
      if (displacement !== null) {
        pa += scale * (displacement[3 * a + i] ?? 0);
        pb += scale * (displacement[3 * b + i] ?? 0);
      }
      out[3 * v + i] = pa + f * (pb - pa);
    }
  }
  return out;
}
