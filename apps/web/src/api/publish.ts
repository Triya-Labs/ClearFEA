// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for Publish on a run (SPEC 14.4, 17.15; M22.5b, ADR-344). Where the capabilities say
// `publish`, the site itself provides `POST /api/x/publish`, among its own routes (SPEC 17.14):
// the workbench sends the run's id and nothing else, and makes nothing public itself. The answer
// is the site's words and, if it wishes, the address of its own page. Shapes: PublishRequest and
// PublishResponse of capabilities.schema.json.

import { type PublishRequest, type PublishResponse, validatePublishResponse } from "@clearfea/spec";
import { type ApiResult, apiRequest } from "./request";

export const PUBLISH_PATH = "/api/x/publish";

/** Sends the run's id to the site's own route. A refusal comes back in the site's words. */
export function publishRun(runId: string): Promise<ApiResult<PublishResponse>> {
  const body: PublishRequest = { runId };
  return apiRequest("POST", PUBLISH_PATH, validatePublishResponse, body);
}

/**
 * The address an answer gives, as the workbench opens it, or null for one it does not open: an
 * `https://` address or a path of this same site, as for a footer link (ADR-343), and nothing
 * else (no script, no other scheme, no name before the host).
 */
export function publishAddress(url: string | undefined): string | null {
  if (url === undefined) return null;
  const trimmed = url.trim();
  if (/^https:\/\/[^\s/@]+(\/\S*)?$/.test(trimmed)) return trimmed;
  if (/^\/(?![/\\])\S*$/.test(trimmed)) return trimmed;
  return null;
}
