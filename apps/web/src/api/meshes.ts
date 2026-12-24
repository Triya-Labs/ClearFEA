// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for a simulation's mesh and /api/meshes (M1.6). Shapes: simulation.schema.json.

import {
  type JobWait,
  type MeshView,
  validateMeshResponse,
  validateSimulationMeshesResponse,
  validateSimulationMeshResponse,
} from "@clearfea/spec";
import { type Followed, readWait } from "./jobs";
import { type ApiResult, apiBinary, apiRequest } from "./request";

/** The simulation's latest mesh, or null before one was requested. */
export async function getSimulationMesh(simulationId: string): Promise<ApiResult<MeshView | null>> {
  const path = `/api/simulations/${encodeURIComponent(simulationId)}/mesh`;
  const result = await apiRequest("GET", path, validateSimulationMeshResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.mesh } : result;
}

/** The simulation's latest mesh and, while it is being made, how its mesh job is getting on (M11.2). */
export async function followSimulationMesh(simulationId: string): Promise<ApiResult<Followed<MeshView | null>>> {
  const path = `/api/simulations/${encodeURIComponent(simulationId)}/mesh`;
  const result = await apiRequest("GET", path, validateSimulationMeshResponse);
  return result.kind === "ok" ? { kind: "ok", value: { value: result.value.mesh, wait: readWait(result.value.wait) } } : result;
}

/** Each named mesh of the saved setup with its latest mesh, and how a mesh being made is getting on (M15.2). */
export interface NamedMeshState {
  meshId: string;
  mesh: MeshView | null;
  wait: JobWait | null;
}

export async function listSimulationMeshes(simulationId: string): Promise<ApiResult<NamedMeshState[]>> {
  const path = `/api/simulations/${encodeURIComponent(simulationId)}/meshes`;
  const result = await apiRequest("GET", path, validateSimulationMeshesResponse);
  if (result.kind !== "ok") return result;
  return {
    kind: "ok",
    value: result.value.meshes.map((m) => ({ meshId: m.meshId, mesh: m.mesh, wait: readWait(m.wait) })),
  };
}

/**
 * Meshes the simulation's geometry with the settings of one named mesh of its saved spec (M15.2;
 * without one, the mesh a run uses). reused is true when a mesh with the same settings already
 * existed and became the named mesh's mesh (M2.10); wait is how the job of a mesh being made is
 * getting on (M24.36).
 */
export async function requestMesh(simulationId: string, meshId?: string): Promise<ApiResult<{ mesh: MeshView; reused: boolean; wait: JobWait | null }>> {
  const path = `/api/simulations/${encodeURIComponent(simulationId)}/mesh`;
  const result = await apiRequest("POST", path, validateMeshResponse, meshId === undefined ? undefined : { meshId });
  if (result.kind !== "ok") return result;
  return { kind: "ok", value: { mesh: result.value.mesh, reused: result.value.reused === true, wait: readWait(result.value.wait) } };
}

/**
 * Cancels a mesh that is being made (M24.36, ADR-404): one still queued ends at once; one a worker
 * has is asked to stop, and its wait then says so until it has.
 */
export async function cancelMesh(id: string): Promise<ApiResult<Followed<MeshView>>> {
  const result = await apiRequest("POST", `/api/meshes/${encodeURIComponent(id)}/cancel`, validateMeshResponse);
  return result.kind === "ok" ? { kind: "ok", value: { value: result.value.mesh, wait: readWait(result.value.wait) } } : result;
}

/** Deletes what was generated for a named mesh; its settings stay in the setup (M22.18, ADR-397). */
export function deleteGeneratedMesh(simulationId: string, meshId: string): Promise<ApiResult<undefined>> {
  return apiRequest("DELETE", `/api/simulations/${encodeURIComponent(simulationId)}/meshes/${encodeURIComponent(meshId)}`, null);
}

/** The mesh's surface in the display mesh format (packages/spec/display-mesh.md), unparsed. */
export function fetchMeshDisplay(meshId: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/meshes/${encodeURIComponent(meshId)}/display`);
}

/**
 * The preparation a mesh was made from, whose tags its surface carries (M20.4b; read by the viewer
 * since M20.10b): null for a mesh made before preparations, read as the model as imported.
 */
export async function meshPreparation(meshId: string): Promise<ApiResult<string | null>> {
  const result = await apiRequest("GET", `/api/meshes/${encodeURIComponent(meshId)}`, validateMeshResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.mesh.preparationId ?? null } : result;
}

/** The mesh itself (packages/spec/volume-mesh.md), unparsed, for the quality views (M20.9c). */
export function fetchMeshVolume(meshId: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/meshes/${encodeURIComponent(meshId)}/volume`);
}

/** Each element's quality (packages/spec/mesh-quality.md), unparsed (M20.9c). */
export function fetchMeshQuality(meshId: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/meshes/${encodeURIComponent(meshId)}/quality`);
}
