// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for GET /api/capabilities (SPEC 17.15): what this server offers, read once at start and
// kept for the page's life. Shape: packages/spec/schemas/capabilities.schema.json. The places of
// M22 follow it: the sign-in screen, the visitor prompt, the title-bar meter, the load indicator
// and the footer; Publish and Feedback arrive with M22.5b and M22.6a.

import { type Capabilities, validateCapabilities } from "@clearfea/spec";
import { type ApiResult, apiRequest } from "./request";

let read: Promise<ApiResult<Capabilities>> | null = null;

/**
 * What this server offers. The first call asks the API, without sign-in; every later call is
 * answered from that one request, so the page asks once however many places read it. A failed
 * request is kept too: a reload asks again.
 */
export function capabilities(): Promise<ApiResult<Capabilities>> {
  read ??= apiRequest("GET", "/api/capabilities", validateCapabilities);
  return read;
}

/** Forgets what was read, for tests. */
export function forgetCapabilities(): void {
  read = null;
}
