// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for GET /api/examples (M19.6a, ADR-181): what the server's system space holds, each
// example and verification case with its stored run. The start page's Examples and Verification
// tabs read it (M19.6b); a visitor reads it without signing in where the server serves visitors
// (M19.7a, ADR-182). Shape: packages/spec/schemas/examples.schema.json.

import { type Example, validateExampleListResponse } from "@clearfea/spec";
import { type ApiResult, apiRequest } from "./request";

/** Every example and verification case the server holds a stored run for. */
export async function fetchExamples(): Promise<ApiResult<Example[]>> {
  const result = await apiRequest("GET", "/api/examples", validateExampleListResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.examples } : result;
}
