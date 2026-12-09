// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for GET /api/capabilities (SPEC 17.15): what this server offers, read once at start and
// kept for the page's life. Shape: packages/spec/schemas/capabilities.schema.json. Nothing on
// screen follows it yet; the places that will (the sign-in screen, the title-bar meter, the load
// indicator, Publish, Feedback and the footer) arrive with M22.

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
