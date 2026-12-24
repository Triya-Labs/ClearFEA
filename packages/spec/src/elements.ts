// SPDX-License-Identifier: AGPL-3.0-or-later
// A mesh's elements in words (M22.26, ADR-408): what the Mesh panel, a run's record, a shared run
// and the model's information say of them, from the element types the mesh holds and not from its
// order alone, since a second-order mesh holds 20-node hexahedra where bodies were swept (M20.8a).

import type { ElementOrder, MeshQuality, RunMesh } from "./generated/simulation";

/** An element type as a mesh's quality record names it (MeshBody.element). */
export type MeshElementType = NonNullable<RunMesh["elementTypes"]>[number];

const KINDS: Record<MeshElementType, { shape: string; nodes: number; order: ElementOrder }> = {
  C3D20: { shape: "hexahedra", nodes: 20, order: 2 },
  C3D10: { shape: "tetrahedra", nodes: 10, order: 2 },
  C3D4: { shape: "tetrahedra", nodes: 4, order: 1 },
};

/** The types in the order they are said: hexahedra first. */
const SAID = Object.keys(KINDS) as MeshElementType[];

/** The element types of a mesh, from what its quality record says each body holds; one recorded
 * without bodies, as every mesh was before M20.8a, is tetrahedra of its order. */
export function meshElementTypes(mesh: { order: ElementOrder; quality?: Pick<MeshQuality, "bodies"> | null }): MeshElementType[] {
  return known(mesh.order, (mesh.quality?.bodies ?? []).map((body) => body.element));
}

/** The element types of the mesh a run was solved on. */
export function runElementTypes(mesh: Pick<RunMesh, "order" | "elementTypes">): MeshElementType[] {
  return known(mesh.order, mesh.elementTypes ?? []);
}

function known(order: ElementOrder, types: readonly MeshElementType[]): MeshElementType[] {
  const held = SAID.filter((type) => types.includes(type));
  return held.length > 0 ? held : [order === 1 ? "C3D4" : "C3D10"];
}

/** "quadratic hexahedra (20 nodes) and tetrahedra (10 nodes)". */
export function elementWords(types: readonly MeshElementType[]): string {
  const order = types.some((type) => KINDS[type].order === 2) ? "quadratic" : "linear";
  return `${order} ${types.map((type) => `${KINDS[type].shape} (${KINDS[type].nodes} nodes)`).join(" and ")}`;
}

/** The mesh's order with its elements, as the Mesh panel's row: "Second (20-node hexahedra)". */
export function orderWords(order: ElementOrder, types: readonly MeshElementType[]): string {
  return `${order === 1 ? "First" : "Second"} (${types.map((type) => `${KINDS[type].nodes}-node ${KINDS[type].shape}`).join(", ")})`;
}
