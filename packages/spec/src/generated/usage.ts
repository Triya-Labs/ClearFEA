// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/usage.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/usage.schema.json";
import { validator } from "../validate";

/**
 * Which way a ledger entry counts (ADR-168): use is a mesh or solve job's solver time; return is time given back for a job whose failure was reclassified; grant is time given by an admin or a server's own rule.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "LedgerKind".
 */
export type LedgerKind = "use" | "return" | "grant";
/**
 * The lane a job ran in (SPEC 10.4; M23.2a, ADR-368): a solve job in the quick or the standard lane by its estimate (one queued before M23.2a in the standard lane), a mesh job in the light lane.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageLane".
 */
export type UsageLane = "quick" | "standard" | "light";

/**
 * Wire shapes of the usage routes (M18.4, SPEC 15, ADR-169; docs/ARCHITECTURE.md sections 4 and 6). Usage is in whole seconds of solver time. Each message is a definition under $defs.
 */
export interface Usage {
  [k: string]: unknown;
}
/**
 * The run a solve job solved.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageRun".
 */
export interface UsageRun {
  id: string;
  simulationId: string;
  simulationName: string;
}
/**
 * The mesh a mesh job made. A mesh belongs to a geometry and may serve several simulations (ADR-047), so it is named by its geometry. Counts are null when meshing failed.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageMesh".
 */
export interface UsageMesh {
  id: string;
  geometryName: string;
  elements: number | null;
  nodes: number | null;
}
/**
 * One mesh or solve job of the user's, as the Usage page lists it (SPEC 15.4). seconds is the solver time it counted (its use less any return), 0 when it counted nothing; measuredSeconds is the time it held its slot, rounded up to whole seconds, whether or not it counted (null while it runs and for jobs from before metering). notCounted says why nothing was counted, and is null when seconds is above 0: in_progress (still waiting or running), platform_fault (a fault in ClearFEA, SPEC 10.7), cancelled_before_start (cancelled before a worker took it), returned (given back after a reclassified failure), zero (counted, and measured as 0 s) or not_measured (from before metering).
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageJob".
 */
export interface UsageJob {
  id: string;
  type: "mesh" | "solve";
  lane: UsageLane;
  status: "queued" | "claimed" | "running" | "succeeded" | "failed" | "cancelled" | "stopped_at_limit";
  queuedAt: string;
  finishedAt: string | null;
  measuredSeconds: number | null;
  seconds: number;
  notCounted:
    ("in_progress" | "platform_fault" | "cancelled_before_start" | "returned" | "zero" | "not_measured") | null;
  run: UsageRun | null;
  mesh: UsageMesh | null;
}
/**
 * The signed-in user's Usage page: the solver time they used in all, and every mesh and solve job, newest first.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageView".
 */
export interface UsageView {
  usedSeconds: number;
  jobs: UsageJob[];
}
/**
 * What a server's quota says (SPEC 15.5, Entitlements.usage): the allowance, what was used of it and when the next block of time returns (null when none is due).
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageQuota".
 */
export interface UsageQuota {
  allowanceSeconds: number;
  usedSeconds: number;
  nextReturnAt: string | null;
}
/**
 * Answer to GET /api/usage: what the title bar's meter shows (SPEC 15.4, 15.5). usedTodaySeconds is the solver time used since the start of the day the request names (since), or of the UTC day; quota is what the server's Entitlements.usage answers, null on a server without a quota.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageMeter".
 */
export interface UsageMeter {
  usedTodaySeconds: number;
  /**
   * The start of the day counted, ISO 8601.
   */
  since: string;
  quota: UsageQuota | null;
}
/**
 * Answer to GET /api/usage/jobs: the Usage page.
 *
 * This interface was referenced by `Usage`'s JSON-Schema
 * via the `definition` "UsageResponse".
 */
export interface UsageResponse {
  usage: UsageView;
}

export const LedgerKindValues = ["use", "return", "grant"] as const satisfies readonly LedgerKind[];
export const validateLedgerKind = validator<LedgerKind>(schema, "LedgerKind");
export const UsageLaneValues = ["quick", "standard", "light"] as const satisfies readonly UsageLane[];
export const validateUsageLane = validator<UsageLane>(schema, "UsageLane");
export const validateUsageRun = validator<UsageRun>(schema, "UsageRun");
export const validateUsageMesh = validator<UsageMesh>(schema, "UsageMesh");
export const validateUsageJob = validator<UsageJob>(schema, "UsageJob");
export const validateUsageView = validator<UsageView>(schema, "UsageView");
export const validateUsageQuota = validator<UsageQuota>(schema, "UsageQuota");
export const validateUsageMeter = validator<UsageMeter>(schema, "UsageMeter");
export const validateUsageResponse = validator<UsageResponse>(schema, "UsageResponse");
