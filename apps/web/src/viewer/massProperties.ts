// SPDX-License-Identifier: AGPL-3.0-or-later
// Mass properties of the bodies (SPEC 3.3; M20.10e, ADR-222): each body's volume, mass, centre of
// mass, box and moments of inertia, and the same for all bodies together.
//
// The volume of a body is the geometry kernel's own (topology.json), and so is its centre where the
// import gives one (its fingerprint, M20.2a). The box is the union of its faces' boxes, also from
// topology.json. Moments of inertia are not in topology.json: they are integrated here over the
// body's display surface (display.bin) by the divergence theorem, a tetrahedron from a reference
// point to every triangle, and then scaled by the kernel's volume over the surface's volume, which
// removes most of what the facets cut off a curved face. Everything is in SI units: metres,
// kilograms, kg·m². Bodies are taken as of one material each, of uniform density.

import type { DisplayMesh } from "./displayMesh";
import { facesTurn } from "./facets";

export type Vec3 = [number, number, number];

/** Second moments of a body about its centre, per unit density (m⁵), in the global axes. */
export type SecondMoments = { xx: number; yy: number; zz: number; xy: number; yz: number; zx: number };

/**
 * Moments of inertia about the centre of mass, in the global axes (kg·m²): Ixx = ∫(y² + z²) dm and
 * so on, and the products of inertia Pxy = ∫xy dm and so on, measured from the centre.
 */
export type Inertia = { ixx: number; iyy: number; izz: number; pxy: number; pyz: number; pzx: number };

/** What the display surface gives of one body: its volume, centre and second moments. */
export type SurfaceIntegrals = { volume: number; centre: Vec3; second: SecondMoments };

/** Why a body's surface gave no moments of inertia. */
export type SurfaceProblem = "open" | "inconsistent" | "volume";

/** A body as topology.json gives it: the values mass properties start from. */
export type BodyFacts = {
  tag: number;
  /** Cubic metres. */
  volume: number;
  faces: readonly number[];
  /** The kernel's centre of the body, when the import gives one. */
  centre: Vec3 | null;
};

/** A face's box as topology.json gives it: [xmin, ymin, zmin, xmax, ymax, zmax] in metres. */
export type FaceBox = { tag: number; bbox: readonly number[] };

export type Box = { lo: Vec3; hi: Vec3 };

export type BodyMass = {
  tag: number;
  volume: number;
  /** Kilograms; null without a density. */
  mass: number | null;
  /** Density used, kg/m³; null when the body has none. */
  density: number | null;
  centre: Vec3;
  /** Whether the centre is the kernel's (exact) or the display surface's. */
  centreFrom: "kernel" | "surface";
  box: Box | null;
  /** Null without a density, or when the surface gave none (problem says why). */
  inertia: Inertia | null;
  /** Per unit density, about the centre; null when the surface gave none. */
  second: SecondMoments | null;
  /**
   * The largest turn between neighbouring facets of the body's curved faces (radians; 0 when every
   * face is flat). The moments carry the facets' error, about `momentShortfall` of it.
   */
  facetTurn: number;
  problem: SurfaceProblem | null;
};

/** How far the surface's volume may lie from the kernel's before its moments are not trusted. */
export const VOLUME_TOLERANCE = 0.1;

/** The kernel's box of a body: the union of its faces' boxes, or null when none is known. */
export function boxOfFaces(faces: readonly number[], boxes: ReadonlyMap<number, readonly number[]>): Box | null {
  const lo: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  let any = false;
  for (const tag of faces) {
    const bbox = boxes.get(tag);
    if (bbox === undefined || bbox.length !== 6) continue;
    any = true;
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i] as number, bbox[i] as number);
      hi[i] = Math.max(hi[i] as number, bbox[i + 3] as number);
    }
  }
  return any ? { lo, hi } : null;
}

/** The union of boxes; null when none is given. */
export function unionOf(boxes: readonly (Box | null)[]): Box | null {
  let out: Box | null = null;
  for (const box of boxes) {
    if (box === null) continue;
    if (out === null) {
      out = { lo: [...box.lo], hi: [...box.hi] };
      continue;
    }
    for (let i = 0; i < 3; i++) {
      out.lo[i] = Math.min(out.lo[i] as number, box.lo[i] as number);
      out.hi[i] = Math.max(out.hi[i] as number, box.hi[i] as number);
    }
  }
  return out;
}

type Triangle = { face: number; a: number; b: number; c: number };

const AXES = [0, 1, 2] as const;
/** xx, yy, zz, xy, yz, zx. */
const PAIRS: readonly (readonly [0 | 1 | 2, 0 | 1 | 2])[] = [
  [0, 0],
  [1, 1],
  [2, 2],
  [0, 1],
  [1, 2],
  [2, 0],
];

/**
 * Integrates a body's closed display surface: the faces' triangles, each face turned so that all
 * of them face out of the body. Faces of a body share their boundary nodes (the display mesh is
 * one conforming surface mesh), so two faces that meet along an edge must run along it in
 * opposite directions; that fixes each face's turn relative to its neighbours. A body whose
 * surface has more than one piece (a hollow body) has the pieces' turns chosen so the volume
 * comes nearest to the kernel's. Returns a problem instead when the surface is not closed, a
 * face's own triangles disagree, or the volume lies further than VOLUME_TOLERANCE from the
 * kernel's.
 */
export function integrateSurface(
  mesh: DisplayMesh,
  faces: readonly number[],
  kernelVolume: number,
): SurfaceIntegrals | { problem: SurfaceProblem } {
  const runs = mesh.faces.filter((face) => faces.includes(face.tag));
  if (runs.length === 0) return { problem: "open" };
  // A reference point near the body keeps the sums small and the subtraction at the end exact.
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const run of runs) {
    for (let v = run.firstVertex; v < run.firstVertex + run.vertexCount; v++) {
      for (let i = 0; i < 3; i++) {
        const x = mesh.positions[v * 3 + i] as number;
        lo[i] = Math.min(lo[i] as number, x);
        hi[i] = Math.max(hi[i] as number, x);
      }
    }
  }
  const origin: Vec3 = [0, 1, 2].map((i) => ((lo[i] as number) + (hi[i] as number)) / 2) as Vec3;
  const extent = Math.hypot(...[0, 1, 2].map((i) => (hi[i] as number) - (lo[i] as number)));
  const step = Math.max(extent * 1e-7, 1e-15);

  // Nodes by position: a node on an edge has one copy in each face's run of vertices.
  const ids = new Map<string, number>();
  const nodeOf = (vertex: number): number => {
    const key = [0, 1, 2].map((i) => Math.round((mesh.positions[vertex * 3 + i] as number) / step)).join(",");
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
  const triangles: Triangle[] = [];
  /** For every edge on a face's boundary, the faces along it and whether each runs low to high. */
  const along = new Map<string, { face: number; up: boolean }[]>();
  for (const run of runs) {
    const own = new Map<string, boolean[]>();
    for (let t = run.firstTriangle; t < run.firstTriangle + run.triangleCount; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[t * 3 + k] as number) as Vec3;
      triangles.push({ face: run.tag, a, b, c });
      const nodes = [nodeOf(a), nodeOf(b), nodeOf(c)];
      for (let k = 0; k < 3; k++) {
        const from = nodes[k] as number;
        const to = nodes[(k + 1) % 3] as number;
        if (from === to) continue;
        const key = from < to ? `${from},${to}` : `${to},${from}`;
        own.set(key, [...(own.get(key) ?? []), from < to]);
      }
    }
    for (const [key, ups] of own) {
      if (ups.length === 1) {
        along.set(key, [...(along.get(key) ?? []), { face: run.tag, up: ups[0] as boolean }]);
      } else if (ups.length !== 2 || ups[0] === ups[1]) {
        return { problem: "inconsistent" };
      }
    }
  }
  // Turn the faces to agree with their neighbours, one connected piece at a time.
  const links = new Map<number, { other: number; same: boolean }[]>();
  for (const sides of along.values()) {
    if (sides.length !== 2) return { problem: "open" };
    const [p, q] = sides as [{ face: number; up: boolean }, { face: number; up: boolean }];
    if (p.face === q.face) continue;
    // Opposite directions along the edge: the two faces are turned alike.
    const same = p.up !== q.up;
    links.set(p.face, [...(links.get(p.face) ?? []), { other: q.face, same }]);
    links.set(q.face, [...(links.get(q.face) ?? []), { other: p.face, same }]);
  }
  const turn = new Map<number, number>();
  const pieceOf = new Map<number, number>();
  let pieces = 0;
  for (const run of runs) {
    if (turn.has(run.tag)) continue;
    turn.set(run.tag, 1);
    pieceOf.set(run.tag, pieces);
    const queue = [run.tag];
    while (queue.length > 0) {
      const face = queue.pop() as number;
      for (const link of links.get(face) ?? []) {
        const wanted = (turn.get(face) as number) * (link.same ? 1 : -1);
        const has = turn.get(link.other);
        if (has === undefined) {
          turn.set(link.other, wanted);
          pieceOf.set(link.other, pieces);
          queue.push(link.other);
        } else if (has !== wanted) {
          return { problem: "inconsistent" };
        }
      }
    }
    pieces += 1;
  }
  if (pieces > 12) return { problem: "open" };

  // Each piece's sums: volume, first moments, second moments, about the origin.
  const sums = Array.from({ length: pieces }, () => ({ v: 0, c: [0, 0, 0], s: [0, 0, 0, 0, 0, 0] }));
  const at = (vertex: number): Vec3 => [
    (mesh.positions[vertex * 3] as number) - origin[0],
    (mesh.positions[vertex * 3 + 1] as number) - origin[1],
    (mesh.positions[vertex * 3 + 2] as number) - origin[2],
  ];
  for (const triangle of triangles) {
    const sign = turn.get(triangle.face) as number;
    const sum = sums[pieceOf.get(triangle.face) as number] as (typeof sums)[number];
    const a = at(triangle.a);
    const b = at(triangle.b);
    const c = at(triangle.c);
    const det =
      a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const v = (sign * det) / 6;
    const total: Vec3 = [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]];
    sum.v += v;
    for (const i of AXES) sum.c[i] = (sum.c[i] as number) + (v * total[i]) / 4;
    // ∫ x_i x_j over the tetrahedron (origin, a, b, c) = V/20 (Σ p_i p_j + Σ p_i Σ p_j).
    PAIRS.forEach(([i, j], k) => {
      const products = a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + total[i] * total[j];
      sum.s[k] = (sum.s[k] as number) + (v / 20) * products;
    });
  }
  // A hollow body's inner surface counts against its outer one: choose the turns of the pieces
  // after the first whose volume comes nearest to the kernel's.
  let best: number[] | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 1 << pieces; mask++) {
    const signs = sums.map((_, k) => ((mask >> k) & 1 ? -1 : 1));
    const volume = sums.reduce((all, sum, k) => all + (signs[k] as number) * sum.v, 0);
    const gap = Math.abs(volume - kernelVolume);
    if (gap < bestGap) {
      bestGap = gap;
      best = signs;
    }
  }
  const signs = best ?? sums.map(() => 1);
  const add = (pick: (sum: (typeof sums)[number]) => number) =>
    sums.reduce((all, sum, k) => all + (signs[k] as number) * pick(sum), 0);
  const volume = add((sum) => sum.v);
  if (!(volume > 0) || Math.abs(volume - kernelVolume) > VOLUME_TOLERANCE * kernelVolume) return { problem: "volume" };
  const first = [0, 1, 2].map((i) => add((sum) => sum.c[i] as number)) as Vec3;
  const centre = first.map((m) => m / volume) as Vec3;
  const s = [0, 1, 2, 3, 4, 5].map((k) => add((sum) => sum.s[k] as number));
  // About the centre: subtract V c_i c_j (the parallel axis theorem).
  const second: SecondMoments = {
    xx: (s[0] as number) - volume * centre[0] * centre[0],
    yy: (s[1] as number) - volume * centre[1] * centre[1],
    zz: (s[2] as number) - volume * centre[2] * centre[2],
    xy: (s[3] as number) - volume * centre[0] * centre[1],
    yz: (s[4] as number) - volume * centre[1] * centre[2],
    zx: (s[5] as number) - volume * centre[2] * centre[0],
  };
  return { volume, centre: [centre[0] + origin[0], centre[1] + origin[1], centre[2] + origin[2]], second };
}

/** Moments of inertia from second moments about the centre and a density. */
export function inertiaOf(second: SecondMoments, density: number): Inertia {
  return {
    ixx: density * (second.yy + second.zz),
    iyy: density * (second.zz + second.xx),
    izz: density * (second.xx + second.yy),
    pxy: density * second.xy,
    pyz: density * second.yz,
    pzx: density * second.zx,
  };
}

/**
 * A body's mass properties. `density` is kg/m³, or null when its material gives none; `mesh` is
 * the display surface, or null when it is not loaded (then there are no moments of inertia).
 */
export function bodyMass(
  body: BodyFacts,
  boxes: ReadonlyMap<number, readonly number[]>,
  mesh: DisplayMesh | null,
  density: number | null,
): BodyMass {
  const surface = mesh === null ? null : integrateSurface(mesh, body.faces, body.volume);
  const integrals = surface !== null && "volume" in surface ? surface : null;
  // Scale the surface's second moments to the kernel's volume: the facets of a curved face lie
  // inside it, and the shortfall is close to uniform over the body.
  const second =
    integrals === null
      ? null
      : (Object.fromEntries(
          Object.entries(integrals.second).map(([key, value]) => [key, (value * body.volume) / integrals.volume]),
        ) as SecondMoments);
  const centre = body.centre ?? integrals?.centre ?? null;
  return {
    tag: body.tag,
    volume: body.volume,
    density,
    mass: density === null ? null : density * body.volume,
    centre: centre ?? boxCentre(boxOfFaces(body.faces, boxes)),
    centreFrom: body.centre !== null ? "kernel" : "surface",
    box: boxOfFaces(body.faces, boxes),
    second,
    inertia: second === null || density === null ? null : inertiaOf(second, density),
    problem: surface !== null && "problem" in surface ? surface.problem : null,
    facetTurn: mesh === null ? 0 : facesTurn(mesh, body.faces),
  };
}

/**
 * How far below the true moments of inertia those of a body drawn in facets turning by `turn`
 * radians can come out, as a fraction, after the scaling to the kernel's volume: θ² / 6. A
 * cylinder drawn in n facets is the polygon, whose moment about its axis is r² (2 + cos θ) / 6
 * per unit mass against the circle's r² / 2, short by (1 − cos θ) / 3 ≈ θ² / 6 with θ = 2π / n;
 * 2.0% at the import's usual 18 facets a turn, 2.5% at 16. Measured on the corpus's curved
 * bodies: up to 2.0% (ADR-222).
 */
export function momentShortfall(turn: number): number {
  return (1 - Math.cos(turn)) / 3;
}

function boxCentre(box: Box | null): Vec3 {
  if (box === null) return [0, 0, 0];
  return [0, 1, 2].map((i) => ((box.lo[i] as number) + (box.hi[i] as number)) / 2) as Vec3;
}

export type TotalMass = {
  volume: number;
  /** Null unless every body has a density. */
  mass: number | null;
  /** The centre of mass when every body has a density; otherwise the centre of the volume. */
  centre: Vec3;
  centreOf: "mass" | "volume";
  box: Box | null;
  /** About the total's centre; null unless every body has a density and moments. */
  inertia: Inertia | null;
  /** The largest facet turn of all the bodies (see BodyMass). */
  facetTurn: number;
};

/**
 * The bodies together: volumes and masses add, the centre is weighted by mass (by volume when a
 * body has no density), and each body's moments move to the common centre by the parallel axis
 * theorem.
 */
export function totalMass(bodies: readonly BodyMass[]): TotalMass {
  const volume = bodies.reduce((all, b) => all + b.volume, 0);
  const massKnown = bodies.length > 0 && bodies.every((b) => b.mass !== null);
  const weight = (b: BodyMass) => (massKnown ? (b.mass as number) : b.volume);
  const weightSum = bodies.reduce((all, b) => all + weight(b), 0);
  const centre = [0, 1, 2].map((i) =>
    weightSum > 0 ? bodies.reduce((all, b) => all + weight(b) * (b.centre[i] as number), 0) / weightSum : 0,
  ) as Vec3;
  let inertia: Inertia | null = null;
  if (massKnown && bodies.every((b) => b.inertia !== null)) {
    inertia = { ixx: 0, iyy: 0, izz: 0, pxy: 0, pyz: 0, pzx: 0 };
    for (const b of bodies) {
      const own = b.inertia as Inertia;
      const m = b.mass as number;
      const [dx, dy, dz] = [0, 1, 2].map((i) => (b.centre[i] as number) - (centre[i] as number)) as Vec3;
      inertia.ixx += own.ixx + m * (dy * dy + dz * dz);
      inertia.iyy += own.iyy + m * (dz * dz + dx * dx);
      inertia.izz += own.izz + m * (dx * dx + dy * dy);
      inertia.pxy += own.pxy + m * dx * dy;
      inertia.pyz += own.pyz + m * dy * dz;
      inertia.pzx += own.pzx + m * dz * dx;
    }
  }
  return {
    volume,
    mass: massKnown ? weightSum : null,
    centre,
    centreOf: massKnown ? "mass" : "volume",
    box: unionOf(bodies.map((b) => b.box)),
    inertia,
    facetTurn: bodies.reduce((most, b) => Math.max(most, b.facetTurn), 0),
  };
}
