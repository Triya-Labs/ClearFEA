// SPDX-License-Identifier: AGPL-3.0-or-later
// The fingerprints a setup stores beside its tags (SPEC 3.4 rule 1; M20.3d, ADR-228). Every body,
// face and edge a SimulationSpec names gets its fingerprint (centre, size, type) from the topology
// of the simulation's preparation, so that a reference says what it is as well as which it is.
// Tags stay the references within a preparation; the fingerprints are what the matcher reads
// when the model changes. Used by the web app where a setup is edited and by the API where it is
// saved, so both hold the same table.

import type { EntityFingerprint, SimulationSpec, SpecFingerprints } from "./generated";
import { loadEdges, namedMeshes, supportEdges } from "./simulation";

type Point = readonly number[];
interface Printed {
  centre: Point;
  size: number;
  type: string;
}

/** What withFingerprints reads of a topology.json: each entity's fingerprint, and a face's own centroid, area and type. */
export interface FingerprintTopology {
  bodies: readonly { tag: number; fingerprint?: Printed }[];
  faces: readonly { tag: number; gmshType?: string; area?: number; centroid?: Point; fingerprint?: Printed }[];
  edges?: readonly { tag: number; fingerprint?: Printed }[];
}

/** The tags a setup names: its bodies, faces and edges, each sorted. */
export interface SpecReferences {
  bodies: number[];
  faces: number[];
  edges: number[];
}

/** Every body, face and edge tag the setup names, in any assignment, bond, mesh control or saved selection. */
export function specReferences(spec: SimulationSpec): SpecReferences {
  const bodies = new Set<number>(spec.bodies.map((b) => b.tag));
  const faces = new Set<number>();
  const edges = new Set<number>();
  for (const support of spec.supports) {
    for (const tag of support.faces) faces.add(tag);
    for (const tag of supportEdges(support)) edges.add(tag);
  }
  for (const load of spec.loads) {
    if ("faces" in load) for (const tag of load.faces) faces.add(tag);
    if ("bodies" in load) for (const tag of load.bodies) bodies.add(tag);
    for (const tag of loadEdges(load)) edges.add(tag);
  }
  for (const bond of spec.bonds ?? []) for (const tag of bond.faces) faces.add(tag);
  // Saved selections (M20.10d, ADR-231) are re-mapped as assignments are.
  // A selection of elements (M20.9c) names its mesh's elements, which no preparation re-maps.
  for (const selection of spec.selections ?? []) {
    if (selection.entity === "elements") continue;
    const into = selection.entity === "faces" ? faces : selection.entity === "edges" ? edges : bodies;
    for (const tag of selection.tags) into.add(tag);
  }
  for (const mesh of namedMeshes(spec)) {
    for (const local of mesh.local ?? []) {
      const into = local.scope === "faces" ? faces : local.scope === "edges" ? edges : local.scope === "bodies" ? bodies : null;
      for (const tag of into === null ? [] : local.tags) into?.add(tag);
    }
    for (const division of mesh.divisions ?? []) for (const tag of division.tags) edges.add(tag);
    for (const gap of mesh.gaps ?? []) for (const tag of gap.faces) faces.add(tag);
  }
  const sorted = (tags: Set<number>) => [...tags].sort((a, b) => a - b);
  return { bodies: sorted(bodies), faces: sorted(faces), edges: sorted(edges) };
}

function entry(tag: number, printed: Printed | undefined): EntityFingerprint[] {
  if (printed === undefined || printed.centre.length !== 3) return [];
  return [{ tag, centre: [printed.centre[0] ?? 0, printed.centre[1] ?? 0, printed.centre[2] ?? 0], size: printed.size, type: printed.type }];
}

/**
 * The fingerprint of every tag the setup names, from the topology of its preparation. A face of a
 * geometry imported before the engine has none in its topology and is fingerprinted from its
 * centroid, area and Gmsh type; a body or edge of one is left out, as is a tag the topology lacks.
 */
export function fingerprintsOf(spec: SimulationSpec, topology: FingerprintTopology): SpecFingerprints {
  const refs = specReferences(spec);
  const bodies = new Map(topology.bodies.map((b) => [b.tag, b.fingerprint]));
  const faces = new Map(
    topology.faces.map((f) => [
      f.tag,
      f.fingerprint ??
        (f.centroid !== undefined && f.area !== undefined && f.gmshType !== undefined
          ? { centre: f.centroid, size: f.area, type: f.gmshType }
          : undefined),
    ]),
  );
  const edges = new Map((topology.edges ?? []).map((e) => [e.tag, e.fingerprint]));
  return {
    bodies: refs.bodies.flatMap((tag) => entry(tag, bodies.get(tag))),
    faces: refs.faces.flatMap((tag) => entry(tag, faces.get(tag))),
    edges: refs.edges.flatMap((tag) => entry(tag, edges.get(tag))),
  };
}

/** The setup with the fingerprints of the tags it names (SPEC 3.4 rule 1), in place of any it had. */
export function withFingerprints(spec: SimulationSpec, topology: FingerprintTopology): SimulationSpec {
  return { ...spec, fingerprints: fingerprintsOf(spec, topology) };
}
