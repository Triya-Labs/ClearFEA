// SPDX-License-Identifier: AGPL-3.0-or-later
// The examples a server holds in its system space (M19.6a, SPEC 13.4, ADR-181). Shapes:
// packages/spec/schemas/examples.schema.json.
//
// GET  /api/examples             what the system space holds: each definition's stored run
// POST /api/examples/:id/loads   the loader's report of one load (the system account only)
//
// The loader (verification/harness/examples.py) signs in as the system account with the server's
// verification token and makes the example's records through the ordinary routes, which put them
// in the system space because that is the space the policy gives that account. Here it says which
// run is the stored run. Every other signed-in user, the admin included, is answered as if the
// write route did not exist: the policy lets no one else write the system space (SPEC 14.2). The
// list names the records and the definitions' own words; the records themselves are read through
// the policy, which today refuses them to every user (the routes for visitors are M19.7a's).

import {
  type ExampleListResponse,
  type ExampleLoadResponse,
  validateExampleId,
  validateExampleLoadRequest,
} from "@clearfea/spec";
import { Hono } from "hono";
import { readBody } from "../body";
import { getExample, keepFailedLoad, listExamples, storeExampleRun } from "../db/examples";
import { can } from "../db/policy";
import { getRun } from "../db/runs";
import { SYSTEM_SPACE_ID } from "../db/users";
import { requireUser, type SessionEnv } from "../session";

export const examples = new Hono<SessionEnv>();

examples.use("*", requireUser);

examples.get("/", async (c) => {
  return c.json({ examples: await listExamples(c.env.DB) } satisfies ExampleListResponse);
});

examples.post("/:id/loads", async (c) => {
  // Only the one writer of the system space; to anyone else the route does not exist.
  if (!can({ id: c.var.userId }, "write", { spaceId: SYSTEM_SPACE_ID })) return c.notFound();
  const id = c.req.param("id");
  if (!validateExampleId(id).ok) {
    return c.json({ error: "An example's id is letters, digits and hyphens, at most 64, such as plate-with-hole or V-01." }, 400);
  }
  const body = await readBody(c.req.raw, validateExampleLoadRequest, "ExampleLoadRequest", "examples.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const load = body.value;
  const run = await getRun(c.env.DB, c.var.userId, load.runId);
  if (run === null) return c.json({ error: `There is no run ${load.runId} in the system space.` }, 404);
  if (run.status !== "succeeded") {
    return c.json({ error: `Run ${load.runId} is ${run.status}; only a run that succeeded can be an example's stored run.` }, 409);
  }
  if (load.checks.every((check) => check.ok)) {
    const stored = await storeExampleRun(c.env.DB, c.var.userId, { id, ...load });
    if (!stored) return c.json({ error: `Run ${load.runId} could not be stored: it has no project in the system space.` }, 409);
    return c.json({ stored: true, example: await getExample(c.env.DB, id) } satisfies ExampleLoadResponse);
  }
  // A load whose checks are not all met keeps the stored run it had (SPEC 13.4); the failure is
  // kept beside it, where the list shows it.
  await keepFailedLoad(c.env.DB, c.var.userId, { id, fingerprint: load.fingerprint, runId: load.runId, checks: load.checks });
  return c.json({ stored: false, example: await getExample(c.env.DB, id) } satisfies ExampleLoadResponse);
});
