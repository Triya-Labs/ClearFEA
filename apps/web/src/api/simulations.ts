// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for /api/simulations. Shapes: packages/spec/schemas/simulation.schema.json.

import {
  type InterfaceMode,
  type PrepareJobResponse,
  type Quantity,
  type SimulationSpec,
  type SimulationView,
  validatePrepareJobResponse,
  validateSimulationListResponse,
  validateSimulationResponse,
} from "@clearfea/spec";
import { type ApiResult, apiRequest } from "./request";

/** The signed-in user's simulations of a geometry, newest first. */
export async function listSimulations(geometryId: string): Promise<ApiResult<SimulationView[]>> {
  const path = `/api/simulations?geometryId=${encodeURIComponent(geometryId)}`;
  const result = await apiRequest("GET", path, validateSimulationListResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulations } : result;
}

/** The signed-in user's simulations of a project, newest first (M15.1). */
export async function listProjectSimulations(projectId: string): Promise<ApiResult<SimulationView[]>> {
  const path = `/api/simulations?projectId=${encodeURIComponent(projectId)}`;
  const result = await apiRequest("GET", path, validateSimulationListResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulations } : result;
}

export async function getSimulation(id: string): Promise<ApiResult<SimulationView>> {
  const result = await apiRequest("GET", `/api/simulations/${encodeURIComponent(id)}`, validateSimulationResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulation } : result;
}

/** Renames a simulation (M15.1). */
export async function renameSimulation(id: string, name: string): Promise<ApiResult<SimulationView>> {
  const path = `/api/simulations/${encodeURIComponent(id)}`;
  const result = await apiRequest("PATCH", path, validateSimulationResponse, { name });
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulation } : result;
}

/**
 * Creates a simulation with an empty spec. From then on the geometry's unit is locked. It is set up
 * on `preparationId`, a preparation of the geometry (M20.22, ADR-243), or on its first without one.
 */
export async function createSimulation(
  geometryId: string,
  name: string,
  preparationId?: string,
): Promise<ApiResult<SimulationView>> {
  const body = preparationId === undefined ? { geometryId, name } : { geometryId, name, preparationId };
  const result = await apiRequest("POST", "/api/simulations", validateSimulationResponse, body);
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulation } : result;
}

/**
 * Replaces the simulation's whole spec. `from` names the versions of the stored setup the edit
 * started from (`setupVersion`): with any other stored by now nothing is replaced, and the answer
 * is `changed` (M24.37, ADR-407). `keepalive` lets the request outlive the page, for the changes
 * still unsaved when the user leaves it (M19.12b).
 */
export async function saveSimulationSpec(
  id: string,
  spec: SimulationSpec,
  from: readonly string[],
  keepalive = false,
): Promise<ApiResult<SimulationView>> {
  const path = `/api/simulations/${encodeURIComponent(id)}/spec`;
  const headers = { "If-Match": from.map((version) => `"${version}"`).join(", ") };
  const result = await apiRequest("PUT", path, validateSimulationResponse, spec, { headers, ...(keepalive && { keepalive }) });
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulation } : result;
}

/**
 * Sets the interface mode the simulation opens in, or null to follow the user's (M19.2d,
 * ADR-183). It is not part of the spec: nothing of the setup changes.
 */
export async function saveSimulationMode(id: string, mode: InterfaceMode | null): Promise<ApiResult<SimulationView>> {
  const path = `/api/simulations/${encodeURIComponent(id)}/mode`;
  const result = await apiRequest("PUT", path, validateSimulationResponse, { mode });
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulation } : result;
}

/**
 * Re-detect (SPEC 7.1, M20.13a, ADR-249): queues the prepare job that finds the bonds of the
 * simulation's preparation again within `tolerance`. Nothing changes until `applyBondDetection`.
 */
export function detectBonds(id: string, tolerance: Quantity): Promise<ApiResult<PrepareJobResponse>> {
  const path = `/api/simulations/${encodeURIComponent(id)}/bonds/detect`;
  return apiRequest("POST", path, validatePrepareJobResponse, { tolerance });
}

/** Writes the bonds a succeeded Re-detect job found into the setup; answers the simulation as stored. */
export async function applyBondDetection(id: string, jobId: string): Promise<ApiResult<SimulationView>> {
  const path = `/api/simulations/${encodeURIComponent(id)}/bonds/detection`;
  const result = await apiRequest("PUT", path, validateSimulationResponse, { jobId });
  return result.kind === "ok" ? { kind: "ok", value: result.value.simulation } : result;
}
