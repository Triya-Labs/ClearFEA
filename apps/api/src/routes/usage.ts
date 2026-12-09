// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's solver time (M18.4, SPEC 15.4 and 15.5, ADR-169): the title bar's meter
// and the Usage page. Shapes: packages/spec/schemas/usage.schema.json.

import type { UsageMeter, UsageResponse } from "@clearfea/spec";
import { Hono } from "hono";
import { usageOf, usedSince } from "../billing/ledger";
import { seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";

export const usage = new Hono<SessionEnv>();

usage.use("*", requireUser);

/**
 * The start of the day `since` names, or of the current UTC day without it. `since` is the
 * browser's own midnight as an ISO 8601 time, so "today" is the user's day; anything that is not
 * a time within the last two days is refused.
 */
function dayStart(since: string | undefined, now: Date): string | null {
  if (since === undefined) return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const at = Date.parse(since);
  if (Number.isNaN(at) || at > now.getTime() || now.getTime() - at > 2 * 86_400_000) return null;
  return new Date(at).toISOString();
}

/** The meter: solver time used today, and what a server's quota says (null without one). */
usage.get("/", async (c) => {
  const since = dayStart(c.req.query("since"), new Date());
  if (since === null) {
    return c.json({ error: "since must be the start of your day as an ISO 8601 time, within the last two days." }, 400);
  }
  const [usedTodaySeconds, quota] = await Promise.all([
    usedSince(c.env.DB, c.var.userId, since),
    seamOf(c).ext.entitlements.usage(c.env, c.var.userId),
  ]);
  return c.json({ usedTodaySeconds, since, quota } satisfies UsageMeter);
});

/** The Usage page: every mesh and solve job with its lane and the seconds it counted. */
usage.get("/jobs", async (c) => {
  return c.json({ usage: await usageOf(c.env.DB, c.var.userId) } satisfies UsageResponse);
});
