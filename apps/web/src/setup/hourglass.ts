// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for a line load on edges of a body of 20-node hexahedra with reduced integration
// (M21.3, ADR-296), and for a force on its edges or vertices (M21.9, ADR-312).
//
// Loaded on a line, C3D20R elements can deform in hourglass patterns that carry no stress, and a
// body one element across in two directions can solve to displacements of no meaning, which
// nothing else stops. The deck writes the Warning as a comment and the run's log and report
// carry it (`worker/clearfea_worker/deck/elements.py`, `line_load_hourglass`, the same words);
// here it is shown where the user decides to run: above the Run button and in Messages, with a way
// to the mesh, whose settings are its cures. It stops nothing.

import { type AxisPoint, type MeshQuality, type SimulationSpec, solvedSetup, type Topology } from "@clearfea/spec";
import { toSi } from "../units/convert";

/** The Warning's words for one line load and one body, as the deck writes them; for a force on
 * edges or vertices (M21.9) with `kind` "Force" and `where` the one it acts on. */
export function lineLoadHourglass(
  load: string,
  body: string,
  kind: "Line load" | "Force" = "Line load",
  where: "edges" | "vertices" = "edges",
): string {
  const loaded = where === "vertices" ? "Loaded at a point" : "Loaded on a line";
  return (
    `${kind} "${load}" acts on ${where} of ${body}, which is meshed with 20-node hexahedra with ` +
    `reduced integration (C3D20R). ${loaded}, they can deform in hourglass patterns ` +
    "that carry no stress, and where the body is one element across in two directions the " +
    "results can be meaningless. Set Elements through the thickness to 2 or more, set " +
    "Integration of hexahedra to Full (C3D20), or mesh that body with tetrahedra."
  );
}

export type HourglassWarning = {
  /** The load's id: its tree row. */
  load: string;
  /** The body by tag. */
  body: number;
  text: string;
};

/**
 * A Warning for each line load, or force on edges or vertices, and each body of 20-node
 * hexahedra its edges bound (the edges' faces' bodies; a vertex's, the edges that end at it),
 * unless the setup writes hexahedra with full integration: in the setup's load order, bodies by
 * tag, suppressed loads left out.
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
  for (const load of solvedSetup(spec).loads) {
    let edges: readonly number[];
    let kind: "Line load" | "Force" = "Line load";
    let where: "edges" | "vertices" = "edges";
    if (load.type === "line") edges = load.edges;
    else if (load.type === "force" && load.points !== undefined) {
      [edges, kind, where] = [vertexEdges(load.points, topology), "Force", "vertices"];
    } else if (load.type === "force" && load.edges !== undefined) [edges, kind] = [load.edges, "Force"];
    else continue;
    const bodies = new Set<number>();
    for (const edge of edges) {
      for (const face of edgeFaces.get(edge) ?? []) {
        for (const body of faceBodies.get(face) ?? []) if (hexahedral.has(body)) bodies.add(body);
      }
    }
    for (const body of [...bodies].sort((a, b) => a - b)) {
      out.push({ load: load.id, body, text: lineLoadHourglass(load.name, label(body), kind, where) });
    }
  }
  return out;
}

/** The edges of the topology that end at one of the points (M21.9): their first or last polyline
 * point within 1e-6 of the model's size of it, as the run's report finds them. */
function vertexEdges(points: readonly AxisPoint[], topology: Topology): number[] {
  const tolerance = 1e-6 * (topology.size || 1);
  const at: [number, number, number][] = [];
  for (const p of points) {
    if (p.x === null || p.y === null || p.z === null) continue;
    at.push([toSi(p.x.value, p.x.unit, "length"), toSi(p.y.value, p.y.unit, "length"), toSi(p.z.value, p.z.unit, "length")]);
  }
  const out: number[] = [];
  for (const edge of topology.edges ?? []) {
    const p = edge.points;
    const n = p.length;
    const ends: [number, number, number][] = [
      [p[0], p[1], p[2]],
      [p[n - 3] ?? 0, p[n - 2] ?? 0, p[n - 1] ?? 0],
    ];
    if (ends.some((end) => at.some((point) => Math.hypot(end[0] - point[0], end[1] - point[1], end[2] - point[2]) <= tolerance))) {
      out.push(edge.tag);
    }
  }
  return out;
}
