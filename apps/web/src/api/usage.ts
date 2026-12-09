// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for /api/usage (M18.4, ADR-169). Shapes: packages/spec/schemas/usage.schema.json.

import { type UsageMeter, type UsageView, validateUsageMeter, validateUsageResponse } from "@clearfea/spec";
import { type ApiResult, apiRequest } from "./request";

/** The start of the browser's day, as the meter counts "today" from it. */
export function localMidnight(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** The title bar's meter: solver time used since `since` (the start of today) and the server's quota, if any. */
export async function fetchUsageMeter(since: Date = localMidnight()): Promise<ApiResult<UsageMeter>> {
  return apiRequest("GET", `/api/usage?since=${encodeURIComponent(since.toISOString())}`, validateUsageMeter);
}

/** The Usage page: the solver time used in all and every mesh and solve job, newest first. */
export async function fetchUsage(): Promise<ApiResult<UsageView>> {
  const result = await apiRequest("GET", "/api/usage/jobs", validateUsageResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.usage } : result;
}
