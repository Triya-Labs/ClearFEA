// SPDX-License-Identifier: AGPL-3.0-or-later
// Where a server's machines are told about waiting work (SPEC 17.14, `ComputeProvisioner.ensure`;
// M18.3, ADR-167): after a request that queued a job, and on the per-minute tick. The open
// default starts nothing, except that with MACHINES=cloud it runs the parked AWS launcher
// (ADR-100, ADR-106 item 4).

import { queueDemand } from "../db/jobs";
import type { Env } from "../env";
import type { Seam } from "../seam";

/** Tells the provisioner the seam was built with how much work waits in each lane, at `at`. */
export async function provision(env: Env, seam: Seam, at: Date = new Date()): Promise<void> {
  await seam.ext.provisioner.ensure(env, await queueDemand(env.DB, at), at);
}
