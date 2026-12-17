// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for /api/admin (M10.3, ADR-097). Shapes: packages/spec/schemas/admin.schema.json.

import {
  type AdminJobLogResponse,
  type AdminJobResponse,
  type AdminJobsResponse,
  type AdminResponse,
  type AdminStorageResponse,
  type CostsResponse,
  type EventsResponse,
  type JobTriesResponse,
  type OverviewResponse,
  type SettingsResponse,
  validateAdminJobLogResponse,
  validateAdminJobResponse,
  validateAdminJobsResponse,
  validateAdminResponse,
  validateAdminStorageResponse,
  validateCostsResponse,
  validateEventsResponse,
  validateJobTriesResponse,
  validateOverviewResponse,
  validateSettingsResponse,
} from "@clearfea/spec";
import { type ApiResult, apiDownload, apiRequest, type Download } from "./request";

export function fetchAdmin(): Promise<ApiResult<AdminResponse>> {
  return apiRequest("GET", "/api/admin", validateAdminResponse);
}

// A reason (M19.9, ADR-186 item 5) is demanded by the allowlist changes, cancel and re-queue, and
// taken by the others; one that is only taken is left out of the body when none is given.

/** The body's `reason`, present only when one is given. */
const withReason = (reason: string | undefined) => (reason === undefined ? {} : { reason });

export function addAllowed(email: string, reason: string): Promise<ApiResult<AdminResponse>> {
  return apiRequest("POST", "/api/admin/allowed", validateAdminResponse, { email, reason });
}

export function removeAllowed(email: string, reason: string): Promise<ApiResult<AdminResponse>> {
  return apiRequest("DELETE", `/api/admin/allowed/${encodeURIComponent(email)}`, validateAdminResponse, { reason });
}

export function switchCloudSize(name: string, enabled: boolean, reason?: string): Promise<ApiResult<AdminResponse>> {
  return apiRequest("PUT", `/api/admin/machine-sizes/${encodeURIComponent(name)}`, validateAdminResponse, {
    enabled,
    ...withReason(reason),
  });
}

/** Gives a user whole seconds of solver time, with the reason it demands (M19.13b, ADR-191). */
export function grantTime(userId: string, seconds: number, reason: string): Promise<ApiResult<AdminResponse>> {
  return apiRequest("POST", `/api/admin/users/${encodeURIComponent(userId)}/grant`, validateAdminResponse, { seconds, reason });
}

/**
 * Sets another user's account to be deleted in the user's place (M24.13, ADR-299): the address it
 * signs in with typed again, and the reason, which is demanded.
 */
export function requestAccountDeletion(userId: string, confirm: string, reason: string): Promise<ApiResult<AdminResponse>> {
  return apiRequest("POST", `/api/admin/users/${encodeURIComponent(userId)}/deletion`, validateAdminResponse, { confirm, reason });
}

/** Takes back a deletion an admin asked for (M24.13, ADR-299), with the reason, which is demanded. */
export function cancelAccountDeletion(userId: string, reason: string): Promise<ApiResult<AdminResponse>> {
  return apiRequest("DELETE", `/api/admin/users/${encodeURIComponent(userId)}/deletion`, validateAdminResponse, { reason });
}

/** Each user's storage, measured now from their files (M19.13b, ADR-191). */
export function fetchAdminStorage(): Promise<ApiResult<AdminStorageResponse>> {
  return apiRequest("GET", "/api/admin/storage", validateAdminStorageResponse);
}

// The dashboard (M13.2, ADR-127): the Overview with pause and resume, every user's jobs with their
// tries, logs, cancel and re-queue, and the event log (M13.1).

export function fetchOverview(): Promise<ApiResult<OverviewResponse>> {
  return apiRequest("GET", "/api/admin/overview", validateOverviewResponse);
}

export function setQueuePaused(paused: boolean, reason?: string): Promise<ApiResult<OverviewResponse>> {
  return apiRequest("PUT", "/api/admin/queue-paused", validateOverviewResponse, { paused, ...withReason(reason) });
}

/** Query values of a list route, leaving out the ones not set. */
function query(values: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) if (value !== undefined && value !== "") params.set(name, value);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

export function fetchAdminJobs(filter: {
  status?: string;
  type?: string;
  user?: string;
  since?: string;
  before?: string;
  limit?: number;
}): Promise<ApiResult<AdminJobsResponse>> {
  const { limit, ...rest } = filter;
  return apiRequest(
    "GET",
    `/api/admin/jobs${query({ ...rest, limit: limit === undefined ? undefined : String(limit) })}`,
    validateAdminJobsResponse,
  );
}

export function fetchJobTries(jobId: string): Promise<ApiResult<JobTriesResponse>> {
  return apiRequest("GET", `/api/admin/stats/jobs${query({ job: jobId })}`, validateJobTriesResponse);
}

export function fetchAdminJobLog(jobId: string, after: number): Promise<ApiResult<AdminJobLogResponse>> {
  return apiRequest(
    "GET",
    `/api/admin/jobs/${encodeURIComponent(jobId)}/log?after=${after}`,
    validateAdminJobLogResponse,
  );
}

export function adminJobAction(jobId: string, action: "cancel" | "requeue" | "reclassify", reason: string): Promise<ApiResult<AdminJobResponse>> {
  return apiRequest("POST", `/api/admin/jobs/${encodeURIComponent(jobId)}/${action}`, validateAdminJobResponse, { reason });
}

export function fetchEvents(filter: {
  kind?: string;
  level?: string;
  user?: string;
  since?: string;
  before?: string;
  limit?: number;
}): Promise<ApiResult<EventsResponse>> {
  const { limit, ...rest } = filter;
  return apiRequest(
    "GET",
    `/api/admin/events${query({ ...rest, limit: limit === undefined ? undefined : String(limit) })}`,
    validateEventsResponse,
  );
}

// The Settings and Costs tabs (M13.3, ADR-128).

export function fetchSettings(): Promise<ApiResult<SettingsResponse>> {
  return apiRequest("GET", "/api/admin/settings", validateSettingsResponse);
}

/** Sets a setting's stored value (bytes, seconds, cents), not the value as shown. */
export function setSetting(name: string, value: number, reason?: string): Promise<ApiResult<SettingsResponse>> {
  return apiRequest("PUT", `/api/admin/settings/${encodeURIComponent(name)}`, validateSettingsResponse, {
    value,
    ...withReason(reason),
  });
}

export function fetchCosts(month: string): Promise<ApiResult<CostsResponse>> {
  return apiRequest("GET", `/api/admin/costs${query({ month })}`, validateCostsResponse);
}

// The export (M13.4, ADR-129): a table as CSV or Excel, or every table in one workbook, of the days
// from and to (YYYY-MM-DD, UTC, both included).

export type ExportFormat = "csv" | "xlsx";

export function downloadExport(
  table: string,
  format: ExportFormat,
  range: { from: string; to: string },
): Promise<ApiResult<Download>> {
  return apiDownload(
    `/api/admin/export/${encodeURIComponent(table)}.${format}${query(range)}`,
    `clearfea-${table}.${format}`,
  );
}
