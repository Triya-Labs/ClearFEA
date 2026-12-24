// SPDX-License-Identifier: AGPL-3.0-or-later
// A run's report as a Word file (M7.3, ADR-077) and a PDF printed from it (M7.4, ADR-078). Asking for one freezes everything it prints into a report
// job: the run's record, the simulation's saved report options, the user's company name and logo,
// the run's figures (drawn in the browser first, ADR-011), the standing statements and notes
// filled from the run (ADR-073) and, since M21.1 (ADR-286), the simulation's classification lines
// as the browser linearised them on the run, sent with the request, and, since M21.12 (ADR-305),
// the author's own text and the STEP file's hash. The report job reads the run's solver input and
// hashes its files itself (jobs/files.ts grants them). The worker lays them out and stores
// report.docx and report.pdf under the job.
// Shapes: packages/spec/schemas/report.schema.json.

import {
  authorTextOf,
  defaultReportOptions,
  defaultReportTitle,
  printsItemFigures,
  isUnitSystem,
  LINE_LOCATIONS,
  type ReportJobParams,
  type ReportLine,
  type RunReportResponse,
  validateReportRequest,
  runReportNotes,
  runReportStatements,
  type ReportPreparation,
} from "@clearfea/spec";
import { Hono } from "hono";
import { readBody } from "../body";
import { getGeometry, simulationGeometrySha256 } from "../db/geometries";
import { getMesh } from "../db/meshes";
import { preparationHistory } from "../db/preparations";
import { titleBlockNames } from "../db/profile";
import { getProject } from "../db/projects";
import { getBranding, getReportOptions, listFigures } from "../db/report";
import { latestReportJob, queueReport, type ReportFormat, reportKey, reportView } from "../db/reports";
import type { Run } from "../db/runs";
import { getRun } from "../db/runs";
import { getSimulation } from "../db/simulations";
import { jobWait } from "../jobs/wait";
import { launchesMachines, queueRefusal, refused } from "../jobs/limits";
import { requestMeta, seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";
import { projectUnitSystem } from "./projects";
import { runView } from "./runs";
import { refusesInTrash } from "./trash";

export const reports = new Hono<SessionEnv>();

reports.use("*", requireUser);

const NOT_FOUND = "There is no run with that id in your account.";

/** The report's unit system: the one saved in its options (ADR-076), else the project's. */
function reportUnitSystem(saved: string | undefined, projectSystem: string): string {
  return saved !== undefined && isUnitSystem(saved) ? saved : projectSystem;
}

/**
 * Everything the report job prints, frozen now so a later change to the setup cannot reach it.
 * `sent` is the classification lines the browser linearised on the run (ADR-286), or null when
 * the request sent none.
 */
async function reportParams(db: D1Database, userId: string, run: Run, sent: ReportLine[] | null): Promise<ReportJobParams | null> {
  const [simulation, geometry, mesh, branding, saved, figures] = await Promise.all([
    getSimulation(db, userId, run.simulationId),
    getGeometry(db, userId, run.spec.geometryId),
    getMesh(db, userId, run.meshId),
    getBranding(db, userId),
    getReportOptions(db, userId, run.simulationId),
    listFigures(db, userId, run.id),
  ]);
  if (simulation === null || geometry === null) return null;
  // The simulation's own project (ADR-114): its name and unit system.
  const project = await getProject(db, userId, simulation.projectId);
  if (project === null) return null;
  const projectSystem = projectUnitSystem(project);
  const options = saved?.options ?? defaultReportOptions(defaultReportTitle(project.name, simulation.name), projectSystem, await titleBlockNames(db, userId));
  const preparation = await meshPreparation(db, userId, run.spec.geometryId, mesh?.preparationId ?? null);
  const printed = new Set(options.sections);
  const lineIds = new Set((sent ?? []).map((l) => l.id));
  // Result plots are the figures of kind view the browser drew: of the saved views the options
  // pick or, where they pick none, of the run's main quantities (M25.9, ADR-356). Of kind line
  // are each printed line's graph and, with any line printed, where they are (M22.19, ADR-399).
  const shown = figures.filter((f) =>
    f.kind === "view"
      ? printed.has("results")
      : f.kind === "line"
        ? printed.has("linearisation") && (f.item === LINE_LOCATIONS ? lineIds.size > 0 : lineIds.has(f.item))
        : printsItemFigures(options.sections),
  );
  // The linearisation section prints the lines sent; without them, it names the setup's lines.
  const setupLines = simulation.spec.classificationLines ?? [];
  const lines = !printed.has("linearisation")
    ? {}
    : sent !== null
      ? { lines: sent }
      : setupLines.length > 0
        ? { unsentLines: setupLines.map((l) => l.name) }
        : {};
  return {
    runId: run.id,
    generatedAt: new Date().toISOString(),
    unitSystem: reportUnitSystem(options.unitSystem, projectSystem),
    sections: options.sections,
    titleBlock: options.titleBlock,
    authorText: authorTextOf(options),
    companyName: branding.companyName,
    logo: branding.logo,
    projectName: project.name,
    simulationName: simulation.name,
    // The STEP file's own hash goes into the appendix's run manifest (M21.12, ADR-305).
    geometry: {
      name: geometry.name,
      unit: geometry.confirmedUnit,
      sha256: geometry.sha256 !== null && /^[0-9a-f]{64}$/.test(geometry.sha256) ? geometry.sha256 : null,
    },
    run: printedRun(run),
    meshQuality: (mesh?.quality ?? null) as Record<string, unknown> | null,
    figures: shown.map((f, i) => ({
      file: `figure-${i}.png`,
      kind: f.kind,
      item: f.item,
      caption: f.caption,
      width: f.width,
      height: f.height,
    })),
    statements: runReportStatements(run),
    notes: runReportNotes(run.spec, run.result).map((n) => ({ id: n.id, title: n.title, text: n.text })),
    ...(preparation === null ? {} : { preparation }),
    ...lines,
  };
}

/**
 * The run as the report job is given it. The element types its mesh holds (M22.26) stay out: the
 * report reads them from the mesh's quality record, sent beside it, and a worker image from before
 * they were in a run's view refuses a job that names them.
 */
function printedRun(run: Run): Record<string, unknown> {
  const { mesh, ...view } = runView(run);
  const { elementTypes: _types, ...printed } = mesh;
  return { ...view, mesh: printed };
}

/**
 * The preparation the run's mesh was made from, as the mesh section's preparation notes name it
 * (SPEC 12.2, M20.9b): its number, its own name and the kinds of its steps; null for a mesh of no
 * preparation, or of one the user can no longer read.
 */
async function meshPreparation(
  db: D1Database,
  userId: string,
  geometryId: string,
  preparationId: string | null,
): Promise<ReportPreparation | null> {
  if (preparationId === null) return null;
  const { preparations } = await preparationHistory(db, userId, geometryId);
  const preparation = preparations.find((p) => p.id === preparationId);
  if (preparation === undefined) return null;
  const recipe = preparation.recipe as { steps?: { kind: string }[] } | null;
  return {
    number: preparation.number,
    name: preparation.name,
    steps: (recipe?.steps ?? []).map((step) => step.kind),
  };
}

reports.get("/:id/report", async (c) => {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  const job = await latestReportJob(c.env.DB, c.var.userId, run.id);
  const wait = await jobWait(c.env, c.var.userId, job?.id ?? null);
  return c.json({ report: job === null ? null : reportView(job), ...(wait && { wait }) } satisfies RunReportResponse);
});

/**
 * Whether the load cases and combinations a line was read on are the run's own, every one and each
 * once, as the report says of them, and the one its results are of among them (M22.19, ADR-399). A
 * line sent without them passes: its results are of the run, or of its first load case.
 */
function setsOfRun(line: ReportLine, run: Run): boolean {
  if (line.sets === undefined) return line.set === undefined;
  const sets = line.sets.map((s) => s.set);
  const own = new Set((run.result?.resultSets ?? []).map((s) => s.set));
  const among = line.set === undefined || sets.includes(line.set);
  return among && sets.length === own.size && new Set(sets).size === sets.length && sets.every((set) => own.has(set));
}

/**
 * Queues a report of a solved run, unless one is already being made. The body is optional: a
 * ReportRequest with the simulation's classification lines linearised in the browser (M21.1,
 * ADR-286), each a line of the simulation's setup, read on load cases the run has.
 */
reports.post("/:id/report", launchesMachines, refusesInTrash("run"), async (c) => {
  let sent: ReportLine[] | null = null;
  if (c.req.header("Content-Type") !== undefined) {
    const body = await readBody(c.req.raw, validateReportRequest, "ReportRequest", "report.schema.json");
    if ("error" in body) return c.json({ error: body.error }, 400);
    sent = body.value.lines;
  }
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (sent !== null) {
    const simulation = await getSimulation(c.env.DB, c.var.userId, run.simulationId);
    const known = new Set((simulation?.spec.classificationLines ?? []).map((l) => l.id));
    const unknown = sent.find((l) => !known.has(l.id));
    if (unknown !== undefined) {
      return c.json(
        { error: `"${unknown.name}" is not a classification line of this run's simulation now. Open the simulation again and make the report.` },
        409,
      );
    }
    const amiss = sent.find((l) => !setsOfRun(l, run));
    if (amiss !== undefined) {
      return c.json(
        { error: `"${amiss.name}" was not read on this run's load cases. Open the run's results again and make the report.` },
        409,
      );
    }
  }
  if (run.status !== "succeeded") {
    return c.json(
      { error: "A report is made from a solved run, and this run has not succeeded. Run the simulation and try again." },
      409,
    );
  }
  const latest = await latestReportJob(c.env.DB, c.var.userId, run.id);
  if (latest !== null && ["queued", "making"].includes(reportView(latest).status)) {
    return c.json({ error: "A report of this run is already being made. Wait for it to finish." }, 409);
  }
  const params = await reportParams(c.env.DB, c.var.userId, run, sent);
  if (params === null) return c.json({ error: "The run's simulation or geometry is no longer in your account." }, 409);
  const full = await queueRefusal(
    seamOf(c).ext,
    c.env,
    { userId: c.var.userId, type: "report", geometrySha256: await simulationGeometrySha256(c.env.DB, c.var.userId, run.simulationId) },
    requestMeta(c.req.raw),
  );
  if (full !== null) return refused(c, full);
  const job = await queueReport(c.env.DB, c.var.userId, run.id, params);
  if (job === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ report: reportView(job) } satisfies RunReportResponse, 202);
});

export const CONTENT_TYPES: Record<ReportFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

/** The latest report's DOCX or PDF once it has been made. */
reports.get("/:id/report/:format{docx|pdf}", async (c) => {
  const format = c.req.param("format") as ReportFormat;
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  const job = await latestReportJob(c.env.DB, c.var.userId, run.id);
  if (job === null || job.status !== "succeeded") {
    return c.json({ error: "This run has no finished report. Make the report under Report first." }, 404);
  }
  if (format === "pdf" && reportView(job).pdfSizeBytes === null) {
    return c.json({ error: "This report was made before reports had a PDF. Make the report again to get one." }, 404);
  }
  const object = await c.env.FILES.get(reportKey(run.spaceId, run.id, job.id, format));
  if (object === null) return c.json({ error: "The report is missing from storage. Make it again." }, 500);
  return c.body(object.body, 200, {
    "Content-Type": CONTENT_TYPES[format],
    "Content-Disposition": `attachment; filename="${reportFilename(job.params, run.id, format)}"`,
    "Content-Length": String(object.size),
    "X-Content-Type-Options": "nosniff",
  });
});

/** "CF-001 Block under pressure rev A.docx", from the title block, with only safe characters. */
export function reportFilename(
  params: Record<string, unknown> | null,
  runId: string,
  format: ReportFormat = "docx",
): string {
  const block = (params as Partial<ReportJobParams> | null)?.titleBlock;
  const parts = [block?.documentNumber, block?.title, block?.revision ? `rev ${block.revision}` : ""];
  const name = parts
    .filter((p): p is string => !!p)
    .join(" ")
    .replace(/[^A-Za-z0-9 ._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${name || `clearfea-report-${runId.slice(0, 8)}`}.${format}`;
}
