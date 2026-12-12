// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for a simulation's mapping reports (M20.3d, ADR-228; read by M20.10b's dialog): the
// reports to newer preparations of its geometry, one report with its items, and accepting one
// (the simulation moves, every ambiguous item answered) or keeping the simulation where it is.
// Shapes: packages/spec/schemas/simulation.schema.json.

import {
  type AcceptMappingRequest,
  type AcceptMappingResponse,
  type MappingReportListResponse,
  type MappingReportResponse,
  validateAcceptMappingResponse,
  validateMappingReportListResponse,
  validateMappingReportResponse,
} from "@clearfea/spec";
import { type ApiResult, apiRequest } from "./request";

const base = (simulationId: string) => `/api/simulations/${encodeURIComponent(simulationId)}/mappings`;

/** The simulation's reports, newest first, with their counts and without their items. */
export function listMappingReports(simulationId: string): Promise<ApiResult<MappingReportListResponse>> {
  return apiRequest("GET", base(simulationId), validateMappingReportListResponse);
}

/** One report with its items, worked out against the setup as it is now while it is open. */
export function readMappingReport(simulationId: string, reportId: string): Promise<ApiResult<MappingReportResponse>> {
  return apiRequest("GET", `${base(simulationId)}/${encodeURIComponent(reportId)}`, validateMappingReportResponse);
}

/** Accepts the report: the simulation moves to its new preparation with its tags re-mapped. */
export function acceptMappingReport(
  simulationId: string,
  reportId: string,
  request: AcceptMappingRequest,
): Promise<ApiResult<AcceptMappingResponse>> {
  return apiRequest("POST", `${base(simulationId)}/${encodeURIComponent(reportId)}/accept`, validateAcceptMappingResponse, request);
}

/** Keeps the simulation on its preparation (SPEC 3.4 rule 5): the report closes and nothing moves. */
export function keepMappingReport(simulationId: string, reportId: string): Promise<ApiResult<MappingReportResponse>> {
  return apiRequest("POST", `${base(simulationId)}/${encodeURIComponent(reportId)}/keep`, validateMappingReportResponse, {});
}
