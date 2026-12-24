// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for /api/geometries. Shapes: packages/spec/schemas/geometry.schema.json.

import {
  type GeometryResponse,
  type GeometryView,
  type HealingOptions,
  type Topology,
  validateGeometryListResponse,
  validateGeometryResponse,
  validateTopology,
} from "@clearfea/spec";
import { type Followed, readWait } from "./jobs";
import { type ApiResult, apiBinary, apiRequest, apiUpload } from "./request";

/** The user's geometries, newest first; with a project id, those of that project only (M14.3). */
export async function listGeometries(projectId?: string): Promise<ApiResult<GeometryView[]>> {
  const path = projectId === undefined ? "/api/geometries" : `/api/geometries?projectId=${encodeURIComponent(projectId)}`;
  const result = await apiRequest("GET", path, validateGeometryListResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.geometries } : result;
}

export async function getGeometry(id: string): Promise<ApiResult<GeometryView>> {
  const path = `/api/geometries/${encodeURIComponent(id)}`;
  const result = await apiRequest("GET", path, validateGeometryResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.geometry } : result;
}

/** What an answer about one geometry says: the geometry and, while it imports, how its import job is getting on. */
function followed(result: ApiResult<GeometryResponse>): ApiResult<Followed<GeometryView>> {
  return result.kind === "ok" ? { kind: "ok", value: { value: result.value.geometry, wait: readWait(result.value.wait) } } : result;
}

/** The geometry as it is now, for a screen that follows its import (M11.2). */
export async function followGeometry(id: string): Promise<ApiResult<Followed<GeometryView>>> {
  return followed(await apiRequest("GET", `/api/geometries/${encodeURIComponent(id)}`, validateGeometryResponse));
}

/**
 * Cancels the import of a file (M24.36, ADR-404): one still queued ends at once; one a worker has
 * is asked to stop, and its wait then says so until it has.
 */
export async function cancelImport(id: string): Promise<ApiResult<Followed<GeometryView>>> {
  return followed(await apiRequest("POST", `/api/geometries/${encodeURIComponent(id)}/cancel`, validateGeometryResponse));
}

/**
 * Uploads a STEP file into the project, or without one into the user's oldest project, with the
 * healing options to switch on for its import (SPEC 3.1, M20.2b; all off when left out).
 */
export async function uploadGeometry(file: File, projectId?: string, healing?: HealingOptions): Promise<ApiResult<Followed<GeometryView>>> {
  const into = projectId === undefined ? "" : `&projectId=${encodeURIComponent(projectId)}`;
  const on = healing === undefined ? [] : Object.entries(healing).filter(([, value]) => value).map(([name]) => name);
  const heal = on.length === 0 ? "" : `&healing=${on.join(",")}`;
  const path = `/api/geometries?name=${encodeURIComponent(file.name)}${into}${heal}`;
  return followed(await apiUpload(path, validateGeometryResponse, file));
}

export async function confirmUnit(id: string, unit: string): Promise<ApiResult<Followed<GeometryView>>> {
  const path = `/api/geometries/${encodeURIComponent(id)}/unit`;
  return followed(await apiRequest("POST", path, validateGeometryResponse, { unit }));
}

/** The display mesh file (packages/spec/display-mesh.md), unparsed. */
export function fetchDisplayMesh(id: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/geometries/${encodeURIComponent(id)}/display`);
}

export function fetchTopology(id: string): Promise<ApiResult<Topology>> {
  return apiRequest("GET", `/api/geometries/${encodeURIComponent(id)}/topology`, validateTopology);
}
