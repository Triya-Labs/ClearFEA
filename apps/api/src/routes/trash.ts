// SPDX-License-Identifier: AGPL-3.0-or-later
// A project in the trash takes no new work until it is restored (ADR-133): no simulation, setup,
// mesh, run, report, view, figure or share link is made or changed in it. Reading stays open, and
// so do cancelling a run, pinning its files and revoking its link, which only take work away.

import type { MiddlewareHandler } from "hono";
import { inTrash, type TrashScope } from "../db/projects";
import type { SessionEnv } from "../session";

export const IN_TRASH = "The project is in the trash. Restore it from the trash on your home page, then try again.";

/**
 * Refuses the request with 409 when the item named by the route's `:id` is in a project in the
 * trash. An id the user does not own passes, so the route answers it as not found.
 */
export function refusesInTrash(scope: TrashScope): MiddlewareHandler<SessionEnv> {
  return async (c, next) => {
    if (await inTrash(c.env.DB, c.var.userId, scope, c.req.param("id") ?? "")) return c.json({ error: IN_TRASH }, 409);
    await next();
  };
}
