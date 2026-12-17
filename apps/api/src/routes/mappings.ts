// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's mapping reports (M20.3d, SPEC 3.4 rules 3 to 5, 3.8 rule 6; ADR-228): a
// simulation's reports to newer preparations of its geometry, each read with its items (Matched,
// Ambiguous, Unmatched), accepted (the simulation moves, its setup re-mapped, every ambiguous item
// answered by a click) or kept (the simulation stays where it is). Mounted inside the simulations
// routes (/api/simulations), whose sign-in check covers these paths too. Shapes:
// packages/spec/schemas/simulation.schema.json.

import {
  type AcceptMappingRequest,
  type AcceptMappingResponse,
  checkSimulationSpec,
  type MappingItem,
  type MappingReportListResponse,
  type MappingReportResponse,
  type MappingReportView,
  type PreparationMapping,
  recipeScale,
  type Topology,
  validateAcceptMappingRequest,
  validatePreparationMapping,
  validateTopology,
} from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { readBody } from "../body";
import {
  acceptMappingReport,
  getMappingReport,
  keepMappingReport,
  listMappingReports,
  type MappingReport,
  storeReportItems,
} from "../db/mappings";
import { getPreparation, type PreparationFile } from "../db/preparations";
import { preparationFileKey } from "../db/storedFiles";
import { getSimulation, type Simulation } from "../db/simulations";
import { type Choices, choiceProblem, countItems, type Remapped, remap } from "../remap";
import type { SessionEnv } from "../session";
import { view as simulationView } from "./simulations";
import { refusesInTrash } from "./trash";

/**
 * Mounted inside the simulations routes (`routes/simulations.ts`), whose sign-in check covers
 * these paths too: a second check here would count every request twice against the request limit.
 */
export const mappings = new Hono<SessionEnv>();

const NOT_FOUND = "There is no simulation with that id in your account.";
const NO_REPORT = "This simulation has no mapping report with that id.";
const MISSING = "The mapping or the topology of the new preparation is missing from storage. Apply its recipe again.";

type Env = SessionEnv["Bindings"];

/** The report's mapping and the new preparation's topology, or null when either is missing or unreadable. */
async function mappingOf(env: Env, report: MappingReport): Promise<{ mapping: PreparationMapping; topology: Topology } | null> {
  // The new preparation's files, wherever they are stored (M20.3e).
  const geometry = { id: report.geometryId, spaceId: report.spaceId };
  const key = (file: PreparationFile) => preparationFileKey(geometry, { folder: report.toFolder, filesAt: report.toFilesAt }, file);
  const [mappingObject, topologyObject] = await Promise.all([
    env.FILES.get(key(report.mappingFile as PreparationFile)),
    env.FILES.get(key("topology.json")),
  ]);
  if (mappingObject === null || topologyObject === null) return null;
  const mapping = validatePreparationMapping(await mappingObject.json());
  const topology = validateTopology(await topologyObject.json());
  if (!mapping.ok || !topology.ok || mapping.value.fromPreparationId !== report.fromPreparationId) return null;
  return { mapping: mapping.value, topology: topology.value };
}

/**
 * The factor the report's new preparation scales the model by against the one it is mapped from
 * (M20.55, ADR-311): each one's scale steps multiplied, the new over the old; null when either
 * cannot be read.
 */
async function scaleOf(db: D1Database, userId: string, report: MappingReport): Promise<number | null> {
  const [from, to] = await Promise.all([getPreparation(db, userId, report.fromPreparationId), getPreparation(db, userId, report.toPreparationId)]);
  if (from === null || to === null) return null;
  return recipeScale(to.recipe) / recipeScale(from.recipe);
}

/**
 * The report's items: as stored when the report is closed, or worked out against the simulation's
 * setup as it is now when it is open and they were worked out against an earlier one (and stored).
 */
async function itemsOf(env: Env, userId: string, report: MappingReport, simulation: Simulation): Promise<MappingReport | null> {
  if (report.status !== "open" || (report.items !== null && report.basis === simulation.updatedAt)) return report;
  const read = await mappingOf(env, report);
  if (read === null) return null;
  const { items } = remap(simulation.spec, read.mapping, read.topology);
  await storeReportItems(env.DB, userId, report.id, items, simulation.updatedAt);
  return { ...report, items, basis: simulation.updatedAt };
}

function reportView(report: MappingReport, withItems: boolean): MappingReportView {
  const items: MappingItem[] = report.items ?? [];
  return {
    id: report.id,
    simulationId: report.simulationId,
    geometryId: report.geometryId,
    fromPreparationId: report.fromPreparationId,
    toPreparationId: report.toPreparationId,
    status: report.status,
    basis: report.basis,
    counts: countItems(items),
    items: withItems ? items : [],
    createdAt: report.createdAt,
    decidedAt: report.decidedAt,
  };
}

/** The simulation and one of its reports, or the answer for a missing one. */
async function found(
  c: Context<SessionEnv>,
): Promise<{ simulation: Simulation; report: MappingReport } | Response> {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id") ?? "");
  // Another user's simulation answers exactly like a missing one, so ids reveal nothing.
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const report = await getMappingReport(c.env.DB, c.var.userId, simulation.id, c.req.param("reportId") ?? "");
  if (report === null) return c.json({ error: NO_REPORT }, 404);
  return { simulation, report };
}

const CLOSED: Record<Exclude<MappingReport["status"], "open">, string> = {
  accepted: "This report was accepted already: the simulation is on its new preparation.",
  kept: "This report was closed: the simulation was kept on its preparation.",
  superseded: "This report no longer applies: the simulation moved to another preparation by another report.",
};

mappings.get("/:id/mappings", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const reports = await listMappingReports(c.env.DB, c.var.userId, simulation.id);
  const read = await Promise.all(reports.map(async (r) => (await itemsOf(c.env, c.var.userId, r, simulation)) ?? r));
  return c.json({ reports: read.map((r) => reportView(r, false)) } satisfies MappingReportListResponse);
});

mappings.get("/:id/mappings/:reportId", async (c) => {
  const both = await found(c);
  if (both instanceof Response) return both;
  const report = await itemsOf(c.env, c.var.userId, both.report, both.simulation);
  if (report === null) return c.json({ error: MISSING }, 500);
  return c.json({ report: reportView(report, true) } satisfies MappingReportResponse);
});

/**
 * Accepts the report (SPEC 3.8 rule 6): the setup re-mapped, with the user's choice for every
 * ambiguous item (SPEC 3.4 rule 3), is checked against the new preparation's topology and stored,
 * and the simulation moves to it. `basis` must be the simulation's time of change the user read the
 * report against, so a setup changed since is never moved unread.
 */
mappings.post("/:id/mappings/:reportId/accept", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateAcceptMappingRequest, "AcceptMappingRequest", "simulation.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const request: AcceptMappingRequest = body.value;
  const both = await found(c);
  if (both instanceof Response) return both;
  const { simulation, report } = both;
  if (report.status !== "open") return c.json({ error: CLOSED[report.status] }, 409);
  if (simulation.preparationId !== report.fromPreparationId) return c.json({ error: CLOSED.superseded }, 409);
  if (request.basis !== simulation.updatedAt) {
    return c.json({ error: "The setup changed after this report was read. Read the report again, then accept it." }, 409);
  }
  const choices: Choices = new Map(request.choices.map((choice) => [choice.key, choice.tag]));
  if (choices.size !== request.choices.length) return c.json({ error: "Each item takes one choice: an item's key is given twice." }, 400);
  const [read, scale] = await Promise.all([mappingOf(c.env, report), scaleOf(c.env.DB, c.var.userId, report)]);
  if (read === null || scale === null) return c.json({ error: MISSING }, 500);
  const asRead = remap(simulation.spec, read.mapping, read.topology);
  const problem = choiceProblem(asRead.items, choices);
  if (problem !== null) return c.json({ error: problem }, 400);
  // Across a scale step the setup's places and sizes are scaled with the model and what cannot be
  // scaled is kept and recorded for the run's check (ADR-311); the browser listed both before.
  const moved: Remapped = remap(simulation.spec, read.mapping, read.topology, choices, scale);
  const problems = checkSimulationSpec(moved.spec, read.topology);
  if (problems.length > 0) {
    return c.json({ error: `The re-mapped setup cannot be saved: ${problems.join(" ")} Keep the simulation where it is instead.` }, 409);
  }
  const accepted = await acceptMappingReport(c.env.DB, c.var.userId, report, { spec: moved.spec, items: moved.items, basis: request.basis });
  if (!accepted) return c.json({ error: "The simulation or the report changed meanwhile. Read the report again." }, 409);
  const [now, after] = await Promise.all([
    getSimulation(c.env.DB, c.var.userId, simulation.id),
    getMappingReport(c.env.DB, c.var.userId, simulation.id, report.id),
  ]);
  if (now === null || after === null) throw new Error("An accepted report's simulation disappeared.");
  return c.json({ report: reportView(after, true), simulation: simulationView(now) } satisfies AcceptMappingResponse);
});

/** Keeps the simulation on its preparation (SPEC 3.4 rule 5): the report is closed, nothing moves. */
mappings.post("/:id/mappings/:reportId/keep", refusesInTrash("simulation"), async (c) => {
  const both = await found(c);
  if (both instanceof Response) return both;
  const { simulation, report } = both;
  if (report.status !== "open") return c.json({ error: CLOSED[report.status] }, 409);
  if (!(await keepMappingReport(c.env.DB, c.var.userId, report))) {
    return c.json({ error: "The report changed meanwhile. Read it again." }, 409);
  }
  const after = await getMappingReport(c.env.DB, c.var.userId, simulation.id, report.id);
  if (after === null) throw new Error("A kept report disappeared.");
  return c.json({ report: reportView(after, true) } satisfies MappingReportResponse);
});
