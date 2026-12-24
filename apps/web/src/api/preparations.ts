// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for a geometry's preparations (M20.3c, ADR-224): preview and apply a prep recipe, follow
// or cancel the prepare job, list the preparations and make one current, name one (M20.10b, ADR-233), and
// read a preparation's own topology and display mesh. Shapes:
// packages/spec/schemas/prep-recipe.schema.json and jobs.schema.json.

import {
  type PreparationListResponse,
  type PrepareJobResponse,
  type PrepareResult,
  type PrepRecipe,
  type Topology,
  validatePreparationListResponse,
  validatePrepareJobResponse,
  validatePrepareResult,
  validateTopology,
} from "@clearfea/spec";
import { type ApiResult, apiBinary, apiRequest } from "./request";

const base = (geometryId: string) => `/api/geometries/${encodeURIComponent(geometryId)}`;

/** Queues a prepare job for the recipe: a preview, or an applied recipe that makes a preparation. */
export function prepare(geometryId: string, recipe: PrepRecipe, preview: boolean): Promise<ApiResult<PrepareJobResponse>> {
  const path = `${base(geometryId)}/preparations${preview ? "/preview" : ""}`;
  return apiRequest("POST", path, validatePrepareJobResponse, { recipe });
}

export function followPrepareJob(geometryId: string, jobId: string): Promise<ApiResult<PrepareJobResponse>> {
  return apiRequest("GET", `${base(geometryId)}/prepare-jobs/${encodeURIComponent(jobId)}`, validatePrepareJobResponse);
}

/**
 * Cancels a prepare job (M24.36, ADR-404): one still queued ends at once; one a worker has is asked
 * to stop, and its wait then says so until it has.
 */
export function cancelPrepareJob(geometryId: string, jobId: string): Promise<ApiResult<PrepareJobResponse>> {
  return apiRequest("POST", `${base(geometryId)}/prepare-jobs/${encodeURIComponent(jobId)}/cancel`, validatePrepareJobResponse);
}

export function listPreparations(geometryId: string): Promise<ApiResult<PreparationListResponse>> {
  return apiRequest("GET", `${base(geometryId)}/preparations`, validatePreparationListResponse);
}

export function makeCurrent(geometryId: string, preparationId: string): Promise<ApiResult<PreparationListResponse>> {
  return apiRequest("PUT", `${base(geometryId)}/preparations/current`, validatePreparationListResponse, { preparationId });
}

/** Names the preparation, or with null calls it by its number and last step again (ADR-210 reading 2). */
export function namePreparation(geometryId: string, preparationId: string, name: string | null): Promise<ApiResult<PreparationListResponse>> {
  const path = `${base(geometryId)}/preparations/${encodeURIComponent(preparationId)}/name`;
  return apiRequest("PUT", path, validatePreparationListResponse, { name });
}

/** A preparation's display mesh (packages/spec/display-mesh.md), unparsed: the geometry's own for a first preparation. */
export function fetchPreparationDisplay(geometryId: string, preparationId: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`${base(geometryId)}/preparations/${encodeURIComponent(preparationId)}/display`);
}

export function fetchPreparationTopology(geometryId: string, preparationId: string): Promise<ApiResult<Topology>> {
  return apiRequest("GET", `${base(geometryId)}/preparations/${encodeURIComponent(preparationId)}/topology`, validateTopology);
}

/** A succeeded prepare job's result, checked against its schema; null when it has none yet. */
export function prepareResultOf(answer: PrepareJobResponse): PrepareResult | null {
  if (answer.result === null) return null;
  const valid = validatePrepareResult(answer.result);
  return valid.ok ? valid.value : null;
}
