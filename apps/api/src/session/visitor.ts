// SPDX-License-Identifier: AGPL-3.0-or-later
// The gate in front of the routes that serve the examples (M19.7a, SPEC 13.4 visitor mode item 4,
// 17.15 `visitorExamples`, 18.1; ADR-182). Where the server's capabilities serve examples to
// visitors, which they do by default, the routes need no session; where a server has switched
// visitor mode off, they need one, and a visitor gets the same refusal as on any signed-in route.
// Either way the routes read as the visitor (`VISITOR_ID` in db/policy.ts), which may read the
// system space and nothing else, so who passed the gate never changes what they can read.
//
// The routes answer GET and HEAD only: anything else is refused before the gate, whoever sends
// it. A visitor has no account to count requests by, so where the server has the request limit
// (`API_RATE_LIMIT`) a visitor's requests are counted by the address Cloudflare names.

import type { MiddlewareHandler } from "hono";
import { requestMeta, seamOf } from "../seam";
import { REQUESTS_PER_MINUTE, requireUser, type SessionEnv } from "./index";

/** What any method but GET and HEAD is told on the examples' routes. */
export const READ_ONLY_MESSAGE = "The examples are read-only: their routes answer GET and HEAD only. Sign in and copy an example to your projects to change it.";

export const VISITOR_RATE_LIMITED_MESSAGE = `More than ${REQUESTS_PER_MINUTE} requests came from your address in the last minute, the most the API answers a visitor. Wait a minute, then try again; if a page keeps doing this, reload it.`;

/** The methods the examples' routes answer; Hono answers a HEAD request with its GET route, without the body. */
const READS = new Set(["GET", "HEAD"]);

/** Refuses every method but GET and HEAD. */
export const readOnly: MiddlewareHandler = async (c, next) => {
  if (!READS.has(c.req.method)) return c.json({ error: READ_ONLY_MESSAGE }, 405, { Allow: "GET, HEAD" });
  await next();
};

/** Whether this server serves the examples to people who are not signed in (SPEC 17.15). */
export function servesVisitors(c: Parameters<MiddlewareHandler<SessionEnv>>[0]): boolean {
  return seamOf(c).ext.capabilities(c.env).visitorExamples;
}

/**
 * Lets a visitor through where the server serves visitors, and otherwise asks for a session
 * exactly as every signed-in route does (`requireUser`: a missing or expired one is 401, and an
 * account's standing is asked of the seam). Sets no user: the routes behind it read as the
 * visitor whoever is signed in.
 */
export const visitorOrUser: MiddlewareHandler<SessionEnv> = async (c, next) => {
  if (!servesVisitors(c)) return requireUser(c, next);
  const { ip } = requestMeta(c.req.raw);
  if (ip !== null && c.env.API_RATE_LIMIT !== undefined && !(await c.env.API_RATE_LIMIT.limit({ key: `visitor:${ip}` })).success) {
    return c.json({ error: VISITOR_RATE_LIMITED_MESSAGE }, 429, { "Retry-After": "60" });
  }
  await next();
};
