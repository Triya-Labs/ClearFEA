// SPDX-License-Identifier: AGPL-3.0-or-later
// Model info (SPEC 13.3, Tools / Model; M19.12d, ADR-208): what the open model is made of, read
// from what the workbench already holds: the geometry's bodies and faces (topology.json), the
// nodes and elements of the mesh runs use (the mesh's own record), the analysis type and the
// project's unit system. Nothing here is worked out afresh: the counts are those the import and
// the mesh job reported.

import {
  analysisKinds,
  chosenMeshId,
  elementWords,
  meshElementTypes,
  type MeshView,
  namedMeshes,
  type SimulationSpec,
  type Topology,
} from "@clearfea/spec";
import { bodiesLeftOut, meshIsCurrent } from "./spec";

/** One line of Model info: what it counts, its value, and a note under it when one is needed. */
export type ModelInfoRow = { name: string; value: string; note?: string };

export const MODEL_INFO_NAMES = {
  bodies: "Bodies",
  faces: "Faces",
  mesh: "Mesh in use",
  nodes: "Nodes",
  elements: "Elements",
  analysis: "Analysis type",
  units: "Unit system",
} as const;

const count = (n: number) => n.toLocaleString("en-US");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Why the mesh in use has no counts to give, or null when it has them. */
function meshMissing(spec: SimulationSpec, mesh: MeshView | null): string | null {
  if (mesh === null || mesh.status === "cancelled") return "No mesh yet: generate the mesh to count its nodes and elements.";
  if (!meshIsCurrent(spec, mesh)) return "The mesh settings changed after the mesh was made: generate the mesh again to count it.";
  if (mesh.status === "meshing") return "The mesh is being made.";
  if (mesh.status === "failed") return "Meshing failed, so there is no mesh to count.";
  if (mesh.nodeCount === null || mesh.elementCount === null) return "The mesh's counts were not recorded.";
  return null;
}

/**
 * The lines of Model info for an open setup: bodies and faces of its geometry (a body left out of
 * the mesh and the solve is counted, and said), nodes and elements of the mesh runs use (`mesh`,
 * the latest mesh made for the setup's chosen mesh, or null before one), the analysis type and
 * the unit system's name.
 */
export function modelInfo({
  topology,
  spec,
  mesh,
  unitSystem,
}: {
  topology: Pick<Topology, "bodies" | "faces">;
  spec: SimulationSpec;
  mesh: MeshView | null;
  unitSystem: string;
}): ModelInfoRow[] {
  const leftOut = spec.bodies.filter((b) => bodiesLeftOut(spec).has(b.tag)).length;
  const named = namedMeshes(spec);
  const chosen = named.find((m) => m.id === chosenMeshId(spec));
  const missing = meshMissing(spec, mesh);
  const counted = missing === null && mesh !== null;
  return [
    {
      name: MODEL_INFO_NAMES.bodies,
      value: count(topology.bodies.length),
      ...(leftOut > 0 ? { note: `${count(leftOut)} suppressed: left out of the mesh and the solve.` } : {}),
    },
    { name: MODEL_INFO_NAMES.faces, value: count(topology.faces.length) },
    {
      name: MODEL_INFO_NAMES.mesh,
      value: chosen?.name ?? "Mesh",
      ...(named.length > 1 ? { note: `The one runs use, of ${named.length} meshes.` } : {}),
    },
    {
      name: MODEL_INFO_NAMES.nodes,
      value: counted ? count(mesh.nodeCount ?? 0) : "None",
      ...(missing === null ? {} : { note: missing }),
    },
    {
      name: MODEL_INFO_NAMES.elements,
      value: counted ? count(mesh.elementCount ?? 0) : "None",
      ...(counted ? { note: capital(elementWords(meshElementTypes(mesh))) } : {}),
    },
    { name: MODEL_INFO_NAMES.analysis, value: analysisKinds[spec.analysis] },
    { name: MODEL_INFO_NAMES.units, value: unitSystem },
  ];
}
