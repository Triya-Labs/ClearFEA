// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for a simulation's runs and /api/runs (M1.8), a run's result files (M1.9) and its
// solver input and log (M1.10), the estimate before a run (M2.12), and its mesh and values at
// every node for cut planes (M3.4) and export (M3.8); the estimate is for a solver (ADR-063)
// and an analysis, with a modal run's modes (M6.3); a run's pin and a rerun of its frozen setup
// that regenerates removed raw output (M8.6). Shapes: simulation.schema.json.

import {
  type RunEstimate,
  type RunLanes,
  type RunRoom,
  type RunFileName,
  type RunKind,
  STATIC_RUN,
  type RunLogResponse,
  type RunView,
  type Solver,
  validateEstimateResponse,
  validateRunRoomResponse,
  validateRunListResponse,
  validateRunLogResponse,
  validateRunResponse,
} from "@clearfea/spec";
import { type Followed, readWait } from "./jobs";
import { visitorUrl } from "../visit/reader";
import { type ApiResult, apiBinary, apiRequest } from "./request";

/** The simulation's runs, newest first. */
export async function listRuns(simulationId: string): Promise<ApiResult<RunView[]>> {
  const path = `/api/simulations/${encodeURIComponent(simulationId)}/runs`;
  const result = await apiRequest("GET", path, validateRunListResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.runs } : result;
}

/**
 * Solves the simulation's saved setup on its current mesh, on the machine size named or, without
 * one, on the recommended size, with the stop limit's multiplier or the default one (M8.3), and,
 * on a mesh whose quality gate warns, with its warnings acknowledged (M20.9a), and with the ids of
 * the Warnings before the run its user acknowledged (M21.8).
 */
export async function startRun(
  simulationId: string,
  machineSize?: string,
  stopMultiplier?: number,
  acknowledgeMeshWarnings = false,
  acknowledgeWarnings: readonly string[] = [],
): Promise<ApiResult<RunView>> {
  const path = `/api/simulations/${encodeURIComponent(simulationId)}/runs`;
  const body =
    machineSize === undefined && stopMultiplier === undefined && !acknowledgeMeshWarnings && acknowledgeWarnings.length === 0
      ? undefined
      : {
          ...(machineSize === undefined ? {} : { machineSize }),
          ...(stopMultiplier === undefined ? {} : { stopMultiplier }),
          // The user has read the warned rows of the mesh's quality gate (M20.9a).
          ...(acknowledgeMeshWarnings ? { acknowledgeMeshWarnings: true as const } : {}),
          // And the Warnings before the run, by their ids (M21.8, ADR-310).
          ...(acknowledgeWarnings.length === 0 ? {} : { acknowledgeWarnings: [...acknowledgeWarnings] }),
        };
  const result = await apiRequest("POST", path, validateRunResponse, body);
  return result.kind === "ok" ? { kind: "ok", value: result.value.run } : result;
}

/** Deletes a run that has ended, with its results, files and report (M22.18, ADR-397). */
export function deleteRun(runId: string): Promise<ApiResult<undefined>> {
  return apiRequest("DELETE", `/api/runs/${encodeURIComponent(runId)}`, null);
}

/**
 * Memory and time estimated for solving on the current mesh, per machine size, and the stop time
 * of the lane a run of it would go in (SPEC 10.6; M23.2a, ADR-368): null without a lane, or from a
 * server from before the lanes; and the lanes themselves, for the Solver panel's rows (M23.2b).
 */
export async function getEstimate(
  simulationId: string,
  solver: Solver,
  kind: RunKind = STATIC_RUN,
): Promise<ApiResult<{ estimate: RunEstimate; laneStop: number | null; lanes: RunLanes | null }>> {
  const modes = kind.analysis === "modal" && kind.modes != null ? `&modes=${kind.modes}` : "";
  const path =
    `/api/simulations/${encodeURIComponent(simulationId)}/estimate?solver=${encodeURIComponent(solver)}` +
    `&analysis=${encodeURIComponent(kind.analysis)}${modes}`;
  const result = await apiRequest("GET", path, validateEstimateResponse);
  if (result.kind !== "ok") return result;
  const lanes = result.value.lanes;
  const laneStop = lanes?.limits.find((limit) => limit.lane === lanes.lane)?.stopSeconds ?? null;
  return { kind: "ok", value: { estimate: result.value.estimate, laneStop, lanes: lanes ?? null } };
}

/** What the largest run this server takes now may use (M24.39, ADR-412), whatever its mesh. */
export async function getRunRoom(): Promise<ApiResult<RunRoom>> {
  const result = await apiRequest("GET", "/api/jobs/room", validateRunRoomResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.room } : result;
}

/** The run and, while it solves, how its solve job is getting on (M11.2). */
export async function followRun(runId: string): Promise<ApiResult<Followed<RunView>>> {
  const result = await apiRequest("GET", `/api/runs/${encodeURIComponent(runId)}`, validateRunResponse);
  return result.kind === "ok" ? { kind: "ok", value: { value: result.value.run, wait: readWait(result.value.wait) } } : result;
}

/**
 * Cancels a solving run (M8.2): one still waiting ends at once; one the solver is on stops
 * within a few seconds, and the time it used is charged. Answers the run as it is now.
 */
export async function cancelRun(runId: string): Promise<ApiResult<RunView>> {
  const result = await apiRequest("POST", `/api/runs/${encodeURIComponent(runId)}/cancel`, validateRunResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.run } : result;
}

/** The solver log written after chunk `after`. */
export function getRunLog(runId: string, after: number): Promise<ApiResult<RunLogResponse>> {
  return apiRequest("GET", `/api/runs/${encodeURIComponent(runId)}/log?after=${after}`, validateRunLogResponse);
}

/** The run's mesh surface in the display mesh format (packages/spec/display-mesh.md), unparsed. */
export function fetchRunSurface(runId: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/runs/${encodeURIComponent(runId)}/surface`);
}

/** ``?set=k`` for a result set after the first of a run of load cases (M21.4, ADR-317), else nothing. */
function setQuery(set: number | undefined, joiner: "?" | "&"): string {
  return set !== undefined && set > 1 ? `${joiner}set=${set}` : "";
}

/** The run's result values per surface vertex (packages/spec/result-fields.md), unparsed: of
 * result set ``set`` of a run of load cases, the first when left out. */
export function fetchRunFields(runId: string, set?: number): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/runs/${encodeURIComponent(runId)}/fields${setQuery(set, "?")}`);
}

/** The volume mesh the run was solved on (packages/spec/volume-mesh.md), unparsed, for cut
 * planes (M3.4). */
export function fetchRunMesh(runId: string): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/runs/${encodeURIComponent(runId)}/mesh`);
}

/** One result field at every node of the run's mesh, as a result-fields file
 * (packages/spec/result-fields.md) with that field alone, unparsed, for cut planes (M3.4); of
 * result set ``set`` when given (M21.4). */
export function fetchRunNodeField(runId: string, field: string, set?: number): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/runs/${encodeURIComponent(runId)}/nodes?field=${encodeURIComponent(field)}${setQuery(set, "&")}`);
}

/** Every result field at every node of the run's mesh (packages/spec/result-fields.md),
 * unparsed, for CSV and VTK export (M3.8). */
export function fetchRunNodes(runId: string, set?: number): Promise<ApiResult<ArrayBuffer>> {
  return apiBinary(`/api/runs/${encodeURIComponent(runId)}/nodes${setQuery(set, "?")}`);
}

/**
 * Where the browser shows one of a run's text files (deck.inp, solver.log), or with `download`
 * saves it; the raw solver output (results.frd, results.dat) is always saved. Plain links, so
 * the browser streams large files itself.
 */
export function runFileUrl(runId: string, name: RunFileName, download = false): string {
  const path = `/api/runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(name)}`;
  return visitorUrl(download ? `${path}?download=1` : path);
}

/** Where the browser saves all of a run's solver files as one ZIP: its input, log and raw
 * output while kept (M21.11, ADR-307). A plain link, so the browser streams it itself. */
export function runBundleUrl(runId: string): string {
  return `/api/runs/${encodeURIComponent(runId)}/bundle`;
}

/** Pins the run so its raw solver output is kept, or unpins it (M8.6, ADR-086). */
export async function pinRun(runId: string, pinned: boolean): Promise<ApiResult<RunView>> {
  const path = `/api/runs/${encodeURIComponent(runId)}/pin`;
  const result = await apiRequest("PUT", path, validateRunResponse, { pinned });
  return result.kind === "ok" ? { kind: "ok", value: result.value.run } : result;
}

/** Solves the run's frozen setup again on its mesh, as a new run (M8.6, ADR-086). */
export async function rerunRun(runId: string): Promise<ApiResult<RunView>> {
  const result = await apiRequest("POST", `/api/runs/${encodeURIComponent(runId)}/rerun`, validateRunResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.run } : result;
}

/** How a run stands for the watch that tells its end (M22.6b): its status once the API answers it. */
export type RunEnd =
  | { kind: "solving" }
  | { kind: "ended"; status: "succeeded" | "failed" | "stopped" | "cancelled"; finishedAt: string | null }
  /** The API has no such run for this person any more (404). */
  | { kind: "gone" }
  | { kind: "signedOut" }
  /** No answer, or one that says nothing of the run: ask again later. */
  | { kind: "unknown" };

/**
 * Asks how one run stands, for the run watch. It tells a run that is gone (404) from an API that
 * did not answer, which `ApiResult` does not, so that a deleted run is not asked for again.
 */
export async function runEnd(runId: string): Promise<RunEnd> {
  let response: Response;
  try {
    response = await fetch(`/api/runs/${encodeURIComponent(runId)}`, { credentials: "same-origin", redirect: "manual" });
  } catch {
    return { kind: "unknown" };
  }
  if (response.status === 401) return { kind: "signedOut" };
  if (response.status === 404) return { kind: "gone" };
  if (!response.ok) return { kind: "unknown" };
  const answer = validateRunResponse(await response.json().catch(() => undefined));
  if (!answer.ok) return { kind: "unknown" };
  const { status, finishedAt } = answer.value.run;
  return status === "solving" ? { kind: "solving" } : { kind: "ended", status, finishedAt };
}
