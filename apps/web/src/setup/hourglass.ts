// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for a line load on edges of a body of 20-node hexahedra with reduced integration
// (M21.3, ADR-296).
//
// Loaded on a line, C3D20R elements can deform in hourglass patterns that carry no stress, and a
// body one element across in two directions can solve to displacements of no meaning, which
// nothing else stops. The deck writes the Warning as a comment and the run's log and report
// carry it (`worker/clearfea_worker/deck/elements.py`, `line_load_hourglass`, the same words);
// here it is shown where the user decides to run: above the Run button and in Messages, with a way
// to the mesh, whose settings are its cures. It stops nothing.

import type { MeshQuality, SimulationSpec, Topology } from "@clearfea/spec";

/** The Warning's words for one line load and one body, as the deck writes them. */
export function lineLoadHourglass(load: string, body: string): string {
  return (
    `Line load "${load}" acts on edges of ${body}, which is meshed with 20-node hexahedra with ` +
    "reduced integration (C3D20R). Loaded on a line, they can deform in hourglass patterns " +
    "that carry no stress, and where the body is one element across in two directions the " +
    "results can be meaningless. Set Elements through the thickness to 2 or more, set " +
    "Integration of hexahedra to Full (C3D20), or mesh that body with tetrahedra."
  );
}

export type HourglassWarning = {
  /** The line load's id: its tree row. */
  load: string;
  /** The body by tag. */
  body: number;
  text: string;
};

/**
 * A Warning for each line load and each body of 20-node hexahedra its edges bound (the edges'
 * faces' bodies), unless the setup writes hexahedra with full integration: in the setup's load
 * order, bodies by tag.
 */
export function hourglassWarnings(
  spec: SimulationSpec,
  topology: Topology,
  quality: MeshQuality | null | undefined,
  label: (tag: number) => string,
): HourglassWarning[] {
  if (spec.mesh.integration === "full") return [];
  const hexahedral = new Set((quality?.bodies ?? []).filter((b) => b.element === "C3D20").map((b) => b.tag));
  if (hexahedral.size === 0) return [];
  const faceBodies = new Map(topology.faces.map((f) => [f.tag, f.bodies ?? []]));
  const edgeFaces = new Map((topology.edges ?? []).map((e) => [e.tag, e.faces ?? []]));
  const out: HourglassWarning[] = [];
  for (const load of spec.loads) {
    if (load.type !== "line") continue;
    const bodies = new Set<number>();
    for (const edge of load.edges) {
      for (const face of edgeFaces.get(edge) ?? []) {
        for (const body of faceBodies.get(face) ?? []) if (hexahedral.has(body)) bodies.add(body);
      }
    }
    for (const body of [...bodies].sort((a, b) => a - b)) {
      out.push({ load: load.id, body, text: lineLoadHourglass(load.name, label(body)) });
    }
  }
  return out;
}
