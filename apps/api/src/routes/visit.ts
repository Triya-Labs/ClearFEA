// SPDX-License-Identifier: AGPL-3.0-or-later
// An example as a visitor opens it (M19.7a, SPEC 13.4 visitor mode items 1 and 4, 14.2, 17.15
// `visitorExamples`, 18.1; ADR-182): read-only routes for the records of one example of the
// system space, named by the example's id from the catalogue (GET /api/examples, M19.6a).
//
// GET /api/visit/:id/project                      the example's project (name, unit system)
// GET /api/visit/:id/geometry                     its geometry, and the viewer's two files of it
// GET /api/visit/:id/geometry/topology|display
// GET /api/visit/:id/simulation                   the stored run's simulation: its setup
// GET /api/visit/:id/simulation/views             its saved views ("Example" among them)
// GET /api/visit/:id/simulation/report-options    what its report prints
// GET /api/visit/:id/mesh                         the mesh the stored run was solved on
// GET /api/visit/:id/mesh/display
// GET /api/visit/:id/run                          the stored run, with its result
// GET /api/visit/:id/run/surface|fields|mesh|nodes  the viewer's result files
// GET /api/visit/:id/run/files/:name              its solver input and log (deck.inp, solver.log)
// GET /api/visit/:id/run/report                   its latest report, and the files of it
// GET /api/visit/:id/run/report/docx|pdf
//
// No path takes a record's id: each record is the one the catalogue's stored run leads to, so
// the routes reach the stored run's simulation only, never the older or failed runs that later
// loads leave in the same project. Every record is read as the visitor (`VISITOR_ID`), which the
// policy lets read the system space and nothing else (db/policy.ts), so a catalogue row that
// named anything outside it would answer as an example that does not exist, and every file key
// is built from a record read that way. Nothing here writes: the gate refuses every method but
// GET and HEAD, and the visitor's scope for writing is no space. Whether a session is needed is
// the server's `visitorExamples` capability (session/visitor.ts). The raw solver output is not
// served: the viewer's files are kept as long as the run, and a copy (M19.7c) is the way to more.

import { type Example, type GeometryResponse, type MeshResponse, type ProjectResponse, type RunReportResponse, type RunResponse, type SimulationResponse, validateExampleId, type ViewListResponse } from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { getExample } from "../db/examples";
import { type GeometryFile, getGeometry } from "../db/geometries";
import { getMesh } from "../db/meshes";
import { VISITOR_ID } from "../db/policy";
import { getProject } from "../db/projects";
import { latestReportJob, type ReportFormat, reportKey, reportView } from "../db/reports";
import { getRun, type Run, type RunFile } from "../db/runs";
import { getSimulation, type Simulation } from "../db/simulations";
import { geometryFileKey, meshFileKey, runFileKey } from "../db/storedFiles";
import { listViews } from "../db/views";
import type { SessionEnv } from "../session";
import { readOnly, visitorOrUser } from "../session/visitor";
import { view as geometryView } from "./geometries";
import { meshView } from "./meshes";
import { NOT_AN_EXAMPLE, projectView } from "./projects";
import { CONTENT_TYPES, reportFilename } from "./reports";
import { resultFiles, runView, TEXT_FILES } from "./runs";
import { reportOptionsView, view as simulationView } from "./simulations";

export const visit = new Hono<SessionEnv>();

// The method first, whoever asks; then the session, only where the server serves no visitors.
visit.use("*", readOnly, visitorOrUser);

type C = Context<SessionEnv>;

// The words for an example the server does not hold, shared with the copy route (routes/projects.ts).
export { NOT_AN_EXAMPLE };

const notAnExample = (c: C) => c.json({ error: NOT_AN_EXAMPLE }, 404);

const missing = (what: string) =>
  Response.json(
    { error: `The ${what} of this example is missing from this server's storage. Whoever runs the server can load the examples again.` },
    { status: 500 },
  );

/**
 * The example's stored run, read as the visitor, or the 404 of an example that does not exist.
 * A catalogue row whose run is not a succeeded run of the system space, with a result and of
 * the simulation the row names, answers the same.
 */
async function storedRun(c: C): Promise<{ example: Example; run: Run } | Response> {
  const id = c.req.param("id") ?? "";
  const example = validateExampleId(id).ok ? await getExample(c.env.DB, id) : null;
  const run = example === null ? null : await getRun(c.env.DB, VISITOR_ID, example.runId);
  if (example === null || run === null || run.status !== "succeeded" || run.result === null || run.simulationId !== example.simulationId) {
    return notAnExample(c);
  }
  return { example, run };
}

/** The stored run's simulation, read as the visitor. */
async function storedSimulation(c: C): Promise<{ run: Run; simulation: Simulation } | Response> {
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  const simulation = await getSimulation(c.env.DB, VISITOR_ID, stored.run.simulationId);
  return simulation === null ? notAnExample(c) : { run: stored.run, simulation };
}

visit.get("/:id/project", async (c) => {
  const stored = await storedSimulation(c);
  if (stored instanceof Response) return stored;
  // The simulation's own project (ADR-114): its name and unit system.
  const project = await getProject(c.env.DB, VISITOR_ID, stored.simulation.projectId);
  if (project === null) return notAnExample(c);
  return c.json({ project: projectView(project) } satisfies ProjectResponse);
});

/** The geometry the stored run was solved on. */
async function storedGeometry(c: C) {
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  const geometry = await getGeometry(c.env.DB, VISITOR_ID, stored.run.spec.geometryId);
  return geometry === null || geometry.status !== "ready" ? notAnExample(c) : geometry;
}

visit.get("/:id/geometry", async (c) => {
  const geometry = await storedGeometry(c);
  if (geometry instanceof Response) return geometry;
  return c.json({ geometry: geometryView(geometry) } satisfies GeometryResponse);
});

async function geometryFile(c: C, file: GeometryFile, contentType: string): Promise<Response> {
  const geometry = await storedGeometry(c);
  if (geometry instanceof Response) return geometry;
  const object = await c.env.FILES.get(geometryFileKey(geometry, file));
  if (object === null) return missing(`geometry's ${file}`);
  return new Response(object.body, { headers: { "Content-Type": contentType, "Content-Length": String(object.size) } });
}

visit.get("/:id/geometry/topology", (c) => geometryFile(c, "topology.json", "application/json"));
visit.get("/:id/geometry/display", (c) => geometryFile(c, "display.bin", "application/octet-stream"));

visit.get("/:id/simulation", async (c) => {
  const stored = await storedSimulation(c);
  if (stored instanceof Response) return stored;
  return c.json({ simulation: simulationView(stored.simulation) } satisfies SimulationResponse);
});

visit.get("/:id/simulation/views", async (c) => {
  const stored = await storedSimulation(c);
  if (stored instanceof Response) return stored;
  return c.json({ views: await listViews(c.env.DB, VISITOR_ID, stored.simulation.id) } satisfies ViewListResponse);
});

visit.get("/:id/simulation/report-options", async (c) => {
  const stored = await storedSimulation(c);
  if (stored instanceof Response) return stored;
  return c.json(await reportOptionsView(c.env.DB, VISITOR_ID, stored.simulation));
});

/** The mesh the stored run was solved on. */
async function storedMesh(c: C) {
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  const mesh = await getMesh(c.env.DB, VISITOR_ID, stored.run.meshId);
  return mesh === null || mesh.status !== "ready" ? notAnExample(c) : mesh;
}

visit.get("/:id/mesh", async (c) => {
  const mesh = await storedMesh(c);
  if (mesh instanceof Response) return mesh;
  return c.json({ mesh: meshView(mesh) } satisfies MeshResponse);
});

visit.get("/:id/mesh/display", async (c) => {
  const mesh = await storedMesh(c);
  if (mesh instanceof Response) return mesh;
  const object = await c.env.FILES.get(meshFileKey(mesh, "display.bin"));
  if (object === null) return missing("mesh's display file");
  return c.body(object.body, 200, { "Content-Type": "application/octet-stream", "Content-Length": String(object.size) });
});

visit.get("/:id/run", async (c) => {
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  return c.json({ run: runView(stored.run) } satisfies RunResponse);
});

/** The stored run's viewer files, as the owner's and the share link's routes serve them. */
async function resultFile(c: C, serve: (run: Run) => Promise<Response>): Promise<Response> {
  const stored = await storedRun(c);
  return stored instanceof Response ? stored : serve(stored.run);
}

visit.get("/:id/run/surface", (c) => resultFile(c, (run) => resultFiles.file(c.env.FILES, run, "surface.bin")));
visit.get("/:id/run/fields", (c) => resultFile(c, (run) => resultFiles.fields(c.env.FILES, run, c.req.query("set"))));
visit.get("/:id/run/mesh", (c) => resultFile(c, (run) => resultFiles.mesh(c.env.FILES, run)));
visit.get("/:id/run/nodes", (c) =>
  resultFile(c, (run) => resultFiles.nodes(c.env.FILES, run, c.req.query("field"), c.req.query("set"))),
);

/** The stored run's solver input or solver log as plain text, shown in the browser or with ?download=1 saved. */
visit.get("/:id/run/files/:name", async (c) => {
  const name = c.req.param("name") as RunFile;
  if (!TEXT_FILES.includes(name)) {
    return c.json({ error: "Only deck.inp and solver.log of an example's run can be viewed or downloaded." }, 404);
  }
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  const { run } = stored;
  if (!run.files.includes(name)) return c.json({ error: `This example's run has no ${name}.` }, 404);
  const object = await c.env.FILES.get(runFileKey(run, name));
  if (object === null) return missing(`run's ${name}`);
  const disposition = c.req.query("download") === "1" ? "attachment" : "inline";
  return c.body(object.body, 200, {
    // As the owner's route serves it: plain text that is never sniffed as HTML.
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Content-Disposition": `${disposition}; filename="clearfea-run-${run.id.slice(0, 8)}-${name}"`,
    "Content-Length": String(object.size),
  });
});

visit.get("/:id/run/report", async (c) => {
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  const job = await latestReportJob(c.env.DB, VISITOR_ID, stored.run.id);
  return c.json({ report: job === null ? null : reportView(job) } satisfies RunReportResponse);
});

visit.get("/:id/run/report/:format{docx|pdf}", async (c) => {
  const format = c.req.param("format") as ReportFormat;
  const stored = await storedRun(c);
  if (stored instanceof Response) return stored;
  const { run } = stored;
  const job = await latestReportJob(c.env.DB, VISITOR_ID, run.id);
  if (job === null || job.status !== "succeeded" || (format === "pdf" && reportView(job).pdfSizeBytes === null)) {
    return c.json({ error: `This example has no ${format === "pdf" ? "PDF" : "Word"} report on this server yet.` }, 404);
  }
  const object = await c.env.FILES.get(reportKey(run.spaceId, run.id, job.id, format));
  if (object === null) return missing("report");
  return c.body(object.body, 200, {
    "Content-Type": CONTENT_TYPES[format],
    "Content-Disposition": `attachment; filename="${reportFilename(job.params, run.id, format)}"`,
    "Content-Length": String(object.size),
    "X-Content-Type-Options": "nosniff",
  });
});
