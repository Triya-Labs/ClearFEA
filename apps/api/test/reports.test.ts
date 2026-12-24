// SPDX-License-Identifier: AGPL-3.0-or-later
// A run's Word report (M7.3, ADR-077): queued as a report job with everything it prints frozen
// in its params, made by the worker, downloaded by its owner.
import {
  type ClaimResponse,
  type ReportJobParams,
  type RunReport,
  type SimulationSpec,
  validateClaimResponse,
  validateReportJobParams,
  validateRunReportResponse,
  validateRunResponse,
  presetSections,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reportFilename } from "../src/routes/reports";
import { userProject } from "../src/db/projects";
import { firstPreparationStatements } from "../src/db/preparations";
import { repairSpaces } from "../src/db/spaces";

const TOKEN = "test-worker-token";

function call(
  method: string,
  path: string,
  options: { json?: unknown; raw?: string; cookie?: string; token?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.raw !== undefined) headers["Content-Length"] = String(options.raw.length);
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.raw,
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

let alice = "";
let bob = "";
let aliceId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  const row = await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>();
  aliceId = row?.id ?? "";
});

let simulationId = "";
let geometryId = "";
let runId = "";

const RESULT = { nodes: 100, software: { calculix: "2.21" } };

/** Alice's run of the fixture's setup, in the given state, with its job and mesh. */
async function runRow(status: "succeeded" | "solving"): Promise<string> {
  const id = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const meshId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO jobs (id, owner_id, type, target_id, status) VALUES (?, ?, 'solve', ?, ?)`).bind(
      jobId,
      aliceId,
      id,
      status === "succeeded" ? "succeeded" : "running",
    ),
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, geometry_id, size, element_order, status, node_count, element_count, quality)
       VALUES (?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40,
               '{"shapeMin":0.3,"shapeMean":0.8,"shapeHistogram":[0,0,0,1,2,3,4,10,10,10],"jacobianMin":0.9}')`,
    ).bind(meshId, aliceId, geometryId),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, simulation_id, mesh_id, spec, status, job_id, files, result)
       VALUES (?, ?, ?, ?, ?, ?, ?, '["deck.inp","solver.log"]', ?)`,
    ).bind(
      id,
      aliceId,
      simulationId,
      meshId,
      JSON.stringify({ ...fixture, geometryId }),
      status,
      jobId,
      status === "succeeded" ? JSON.stringify(RESULT) : null,
    ),
  ]);
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  return id;
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM report_figures"),
    env.DB.prepare("DELETE FROM report_options"),
    env.DB.prepare("DELETE FROM report_branding"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM jobs"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM geometries"),
  ]);
  geometryId = crypto.randomUUID();
  simulationId = crypto.randomUUID();
  const spec: SimulationSpec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const projectId = made.id;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count)
       VALUES (?, ?, ?, 'block.step', 100, 'ready', 'mm', 0.001, 'mm', 1, 1, 6)`,
    ).bind(geometryId, aliceId, projectId),
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
       VALUES (?, ?, ?, ?, 'Bracket', 'linear_static', 1, ?)`,
    ).bind(simulationId, aliceId, geometryId, projectId, JSON.stringify(spec)),
  ]);
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  runId = await runRow("succeeded");
});

async function report(response: Response): Promise<RunReport | null> {
  const checked = validateRunReportResponse(await response.json());
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.report;
}

/** Stores a figure row for the run, as the browser's capture does (M7.2). */
async function figureRow(kind: "support" | "load" | "view" | "line", item: string, position: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO report_figures (run_id, owner_id, kind, item, caption, position, width, height, size_bytes)
     VALUES (?, ?, ?, ?, ?, ?, 1600, 1000, 10)`,
  )
    .bind(runId, aliceId, kind, item, `${kind} ${item}`, position)
    .run();
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
}

async function claimReport(): Promise<ClaimResponse["job"]> {
  const response = await call("POST", "/internal/jobs/claim", {
    json: { workerId: "w1", jobTypes: ["report"] },
    token: TOKEN,
  });
  expect(response.status).toBe(200);
  const body = validateClaimResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

function transferPath(job: ClaimResponse["job"], name: string, direction: string): string {
  const url = job.transfers.find((t) => t.name === name && t.direction === direction)?.url;
  if (url === undefined) throw new Error(`no ${direction} for ${name}`);
  const parsed = new URL(url);
  return parsed.pathname + parsed.search;
}

async function complete(jobId: string, body: Record<string, unknown>): Promise<void> {
  const done = await call("POST", `/internal/jobs/${jobId}/complete`, {
    json: { workerId: "w1", metering: { billableMs: 900 }, ...body },
    token: TOKEN,
  });
  expect(done.status).toBe(200);
}

describe("a run's report", () => {
  it("is none until one is asked for", async () => {
    expect(await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }))).toBeNull();
  });

  it("is queued with everything it prints frozen in its job", async () => {
    await figureRow("support", "s1", 0);
    await figureRow("load", "l1", 1);
    const response = await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    expect(response.status).toBe(202);
    const queued = await report(response);
    expect(queued?.status).toBe("queued");
    const job = await claimReport();
    expect(job.type).toBe("report");
    expect(job.targetId).toBe(runId);
    const checked = validateReportJobParams(job.params);
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    const params: ReportJobParams = checked.value;
    expect(params.runId).toBe(runId);
    // Nothing saved for the report yet: it is the Summary (M25.9), whose model in brief prints
    // the picture of each support and load.
    expect(params.sections).toEqual(presetSections("summary"));
    expect(params.titleBlock.title).toBe("My first project: Bracket");
    expect(params.unitSystem).toBe("metric-mm"); // the project's, units.json's default
    expect(params.geometry).toEqual({ name: "block.step", unit: "mm", sha256: null });
    // Nothing written for the report yet: the author's text is empty (M21.12).
    expect(params.authorText).toEqual({ revisions: [], scope: "", assumptions: "", codes: [], conclusion: "" });
    expect(params.meshQuality).toMatchObject({ shapeMin: 0.3 });
    expect(params.logo).toBeNull();
    // A run on the model as imported names no folder: a worker from before M20.3d takes the job.
    expect(job.params).not.toHaveProperty("preparationFolder");
    expect(params.figures.map((f) => [f.file, f.kind, f.item])).toEqual([
      ["figure-0.png", "support", "s1"],
      ["figure-1.png", "load", "l1"],
    ]);
    expect(params.statements.map((s) => s.id)).toEqual(["toolPositioning", "softwareVersions", "verificationLink"]);
    expect(job.transfers.map((t) => `${t.direction} ${t.name}`)).toEqual([
      "download topology.json",
      "download solver.log",
      "download deck.inp",
      "download mesh.bin",
      "download figure-0.png",
      "download figure-1.png",
      "upload report.docx",
      "upload report.pdf",
    ]);
  });

  it("hands its job the run's files to read and hash, raw output only while it is kept (M21.12)", async () => {
    const sha256 = "ab".repeat(32);
    const run = await env.DB.prepare("SELECT space_id AS s, mesh_id AS m FROM runs WHERE id = ?").bind(runId).first<{ s: string; m: string }>();
    const space = run?.s ?? "";
    await env.DB.batch([
      env.DB.prepare("UPDATE runs SET files = ? WHERE id = ?").bind(
        JSON.stringify(["deck.inp", "solver.log", "results.frd", "results.dat"]),
        runId,
      ),
      env.DB.prepare("UPDATE geometries SET sha256 = ? WHERE id = ?").bind(sha256, geometryId),
    ]);
    const files: Record<string, string> = {
      [`owners/${space}/runs/${runId}/deck.inp`]: "*NODE\n",
      [`owners/${space}/runs/${runId}/results.frd`]: "frd",
      [`owners/${space}/runs/${runId}/results.dat`]: "dat",
      [`owners/${space}/meshes/${run?.m}/mesh.bin`]: "mesh",
    };
    for (const [key, body] of Object.entries(files)) await env.FILES.put(key, body);
    const saved = {
      ...(await (await call("GET", `/api/simulations/${simulationId}/report-options`, { cookie: alice })).json<{ options: object }>()).options,
      authorText: {
        revisions: [{ revision: "A", date: "2026-12-17", description: "First issue", preparedBy: "A. Engineer", checkedBy: "", approvedBy: "" }],
        scope: "Check the bracket under its working load.",
        assumptions: "",
        codes: ["EN 1993-1-1"],
        conclusion: "",
      },
    };
    expect((await call("PUT", `/api/simulations/${simulationId}/report-options`, { json: saved, cookie: alice })).status).toBe(200);
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    const job = await claimReport();
    const checked = validateReportJobParams(job.params);
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    expect(checked.value.geometry.sha256).toBe(sha256);
    expect(checked.value.authorText).toEqual(saved.authorText);
    const downloads = job.transfers.filter((t) => t.direction === "download").map((t) => t.name);
    expect(downloads).toEqual(["topology.json", "solver.log", "deck.inp", "results.dat", "results.frd", "mesh.bin"]);
    for (const [name, body] of [
      ["deck.inp", "*NODE\n"],
      ["results.frd", "frd"],
      ["results.dat", "dat"],
      ["mesh.bin", "mesh"],
    ] as const) {
      const got = await call("GET", transferPath(job, name, "download"), { token: TOKEN });
      expect(got.status).toBe(200);
      expect(new TextDecoder().decode(await got.arrayBuffer())).toBe(body);
    }
    // Once the sweep has taken the raw output, the job is given the solver input and the mesh alone.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM jobs WHERE type = 'report'"),
      env.DB.prepare("UPDATE runs SET raw_removed_at = '2026-11-01T02:00:00.000Z' WHERE id = ?").bind(runId),
    ]);
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    const later = await claimReport();
    expect(later.transfers.filter((t) => t.direction === "download").map((t) => t.name)).toEqual([
      "topology.json",
      "solver.log",
      "deck.inp",
      "mesh.bin",
    ]);
  });

  it("names the mesh's preparation and carries what automatic repair did (M20.9b)", async () => {
    // A first preparation for the geometry, named by its user, and the run's mesh made on it with repair.
    const space = (await env.DB.prepare("SELECT space_id AS s FROM geometries WHERE id = ?").bind(geometryId).first<{ s: string }>())?.s ?? "";
    await env.DB.batch(firstPreparationStatements(env.DB, geometryId, space));
    const preparation = await env.DB.prepare("SELECT id FROM preparations WHERE geometry_id = ?").bind(geometryId).first<{ id: string }>();
    const record = { mode: "automatic", outcome: "nothing_to_repair", tetrahedra: 40, before: 0, after: 0, notes: [] };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO preparation_names (preparation_id, owner_id, space_id, name) VALUES (?, ?, ?, 'As drawn')").bind(
        preparation?.id,
        aliceId,
        space,
      ),
      env.DB.prepare("UPDATE meshes SET preparation_id = ?, quality = json_set(quality, '$.repair', json(?))").bind(
        preparation?.id,
        JSON.stringify(record),
      ),
    ]);
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    const job = await claimReport();
    const checked = validateReportJobParams(job.params);
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    expect(checked.value.preparation).toEqual({ number: 1, name: "As drawn", steps: [] });
    expect((checked.value.run as { mesh: { repair?: unknown } }).mesh.repair).toEqual(record);
    expect((checked.value.meshQuality as { repair?: unknown }).repair).toEqual(record);
    // The run's own record says the same.
    const run = (await (await call("GET", `/api/runs/${runId}`, { cookie: alice })).json()) as { run: { mesh: { repair?: unknown } } };
    expect(run.run.mesh.repair).toEqual(record);
  });

  it("names the element types of the run's mesh in the run, once each, and not in the report job (M22.26)", async () => {
    const mesh = async () => {
      const answer = await call("GET", `/api/runs/${runId}`, { cookie: alice });
      const checked = validateRunResponse(await answer.json());
      if (!checked.ok) throw new Error(checked.errors.join(" "));
      return checked.value.run.mesh;
    };
    // A mesh recorded without bodies names none: it is all tetrahedra of its order.
    expect(await mesh()).not.toHaveProperty("elementTypes");
    const bodies = [
      { tag: 1, element: "C3D20", elements: 20, nodes: 60 },
      { tag: 2, element: "C3D10", elements: 10, nodes: 30 },
      { tag: 3, element: "C3D20", elements: 10, nodes: 10 },
    ];
    await env.DB.prepare("UPDATE meshes SET quality = json_set(quality, '$.bodies', json(?))").bind(JSON.stringify(bodies)).run();
    expect([...((await mesh()).elementTypes ?? [])].sort()).toEqual(["C3D10", "C3D20"]);
    // The report reads them from the quality record: a worker from before the field refuses it.
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    const checked = validateReportJobParams((await claimReport()).params);
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    expect((checked.value.run as { mesh: object }).mesh).not.toHaveProperty("elementTypes");
    expect((checked.value.meshQuality as { bodies?: unknown }).bodies).toEqual(bodies);
  });

  it("names no preparation for a mesh of none", async () => {
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    expect((await claimReport()).params).not.toHaveProperty("preparation");
  });

  it("carries the note on a bond whose coarser face followed by the setup's choice, read from the run's result (M20.27)", async () => {
    const noteIds = async (): Promise<string[]> => {
      expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
      const job = await claimReport();
      const checked = validateReportJobParams(job.params);
      if (!checked.ok) throw new Error(checked.errors.join(" "));
      await complete(job.id, { status: "failed", failureCategory: "platform_fault", failureCause: "internal_error" });
      return checked.value.notes.map((n) => n.id);
    };
    const tied = { faces: [3, 9], nodes: 8, tied: 8, held: 0, shared: 0, unmatched: 0, slave: 3 };
    const store = (bond: Record<string, unknown>) =>
      env.DB.prepare("UPDATE runs SET spec = json_set(spec, '$.bonds', json(?)), result = json_set(result, '$.bonds', json(?)) WHERE id = ?")
        .bind(JSON.stringify([{ faces: [3, 9], status: "accepted", slave: 3 }]), JSON.stringify([bond]), runId)
        .run();
    // Face 3 followed by choice and the result names face 9 as the finer: both notes on bonds.
    await store({ ...tied, finer: 9 });
    expect(await noteIds()).toEqual(["tiedInterfaces", "coarserFaceFollowed"]);
    // The two faces were meshed alike, so the result names no finer face: the standing note only.
    await store(tied);
    expect(await noteIds()).toEqual(["tiedInterfaces"]);
  });

  it("prints the saved options, unit system and branding, without figures of sections left out", async () => {
    await figureRow("support", "s1", 0);
    await figureRow("view", "v1", 1);
    await env.DB.prepare("INSERT INTO report_options (simulation_id, owner_id, options) VALUES (?, ?, ?)")
      .bind(
        simulationId,
        aliceId,
        JSON.stringify({
          sections: ["project", "results"],
          views: [],
          titleBlock: { title: "T", documentNumber: "D-1", revision: "B", preparedBy: "", checkedBy: "", approvedBy: "" },
          unitSystem: "us-in",
        }),
      )
      .run();
    // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
    await repairSpaces(env.DB);
    await env.DB.prepare(
      `INSERT INTO report_branding (owner_id, company_name, logo_type, logo_bytes, logo_width, logo_height, logo_updated_at)
       VALUES (?, 'Acme', 'image/png', 10, 40, 20, '2026-10-17T00:00:00.000Z')`,
    )
      .bind(aliceId)
      .run();
    // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
    await repairSpaces(env.DB);
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    const job = await claimReport();
    const params = job.params as unknown as ReportJobParams;
    expect(params.sections).toEqual(["project", "results"]);
    expect(params.unitSystem).toBe("us-in");
    expect(params.companyName).toBe("Acme");
    expect(params.logo).toMatchObject({ width: 40, height: 20 });
    expect(params.figures.map((f) => f.item)).toEqual(["v1"]);
    expect(job.transfers.map((t) => t.name)).toContain("logo");
  });

  describe("with the simulation's classification lines (M21.1)", () => {
    const at = (x: number) => ({ x: { value: x, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } });
    const setupLine = {
      id: "line-1",
      name: "Shell wall",
      start: at(0),
      end: at(10),
      samples: 47,
      method: "asme" as const,
      coordinateSystem: null,
      membrane: "PL" as const,
      bending: "Q" as const,
      peak: null,
      allowable: { value: 138, unit: "MPa" },
      yieldStrength: null,
    };
    /** The line as the browser sends it, read on the run. */
    const sentLine = {
      id: "line-1",
      name: "Shell wall",
      method: "asme",
      samples: 47,
      start: [0, 0, 0],
      end: [0.01, 0, 0],
      system: null,
      membrane: "PL",
      bending: "Q",
      peak: null,
      allowable: 138e6,
      yieldStrength: null,
      problem: null,
      axes: [
        [1, 0, 0],
        [0, 0, -1],
        [0, 1, 0],
      ],
      thickness: 0.01,
      rows: [
        "membrane",
        "bendingStart",
        "bendingEnd",
        "membraneBendingStart",
        "membraneBendingEnd",
        "peakStart",
        "peakEnd",
        "totalStart",
        "totalMiddle",
        "totalEnd",
      ].map((row) => ({ row, values: [0, 0, 1e8, 0, 0, 0, 1e8, 1e8] })),
      ratios: [{ category: "PL", limit: "1.5S", value: 1e8, limitValue: 2.07e8, ratio: 0.483 }],
      warnings: [],
    };

    beforeEach(async () => {
      const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId, classificationLines: [setupLine] };
      await env.DB.prepare("UPDATE simulations SET spec = ? WHERE id = ?").bind(JSON.stringify(spec), simulationId).run();
    });

    async function params(): Promise<ReportJobParams> {
      const job = await claimReport();
      const checked = validateReportJobParams(job.params);
      if (!checked.ok) throw new Error(checked.errors.join(" "));
      return checked.value;
    }

    it("prints the lines the browser read on the run, with their graphs", async () => {
      await figureRow("line", "line-1", 0);
      const response = await call("POST", `/api/runs/${runId}/report`, { cookie: alice, json: { lines: [sentLine] } });
      expect(response.status).toBe(202);
      const printed = await params();
      expect(printed.sections).toContain("linearisation");
      expect(printed.lines).toEqual([sentLine]);
      expect(printed).not.toHaveProperty("unsentLines");
      expect(printed.figures.map((f) => [f.kind, f.item])).toEqual([["line", "line-1"]]);
    });

    it("prints a line read on the run's load cases, with where the lines are, and no other run's (M22.19)", async () => {
      await figureRow("line", "auto-locations", 0);
      const sets = [
        { set: 1, membrane: 1e8, membraneBendingStart: 1e8, membraneBendingEnd: 1e8, ratios: [], problem: null },
        { set: 2, problem: "The run's stresses could not be read." },
      ];
      const ask = (line: object) => call("POST", `/api/runs/${runId}/report`, { cookie: alice, json: { lines: [line] } });
      const refusal = {
        error: '"Shell wall" was not read on this run\'s load cases. Open the run\'s results again and make the report.',
      };
      // The run has one result: a line read on load cases is another run's.
      const other = await ask({ ...sentLine, set: 1, sets });
      expect(other.status).toBe(409);
      expect(await other.json()).toEqual(refusal);
      const row = await env.DB.prepare("SELECT result FROM runs WHERE id = ?").bind(runId).first<{ result: string }>();
      const result = JSON.parse(row?.result ?? "{}") as Record<string, unknown>;
      const resultSets = [
        { set: 1, kind: "loadCase", id: "lc-1", name: "Dead", result },
        { set: 2, kind: "loadCase", id: "lc-2", name: "Wind", result },
      ];
      await env.DB.prepare("UPDATE runs SET result = ? WHERE id = ?")
        .bind(JSON.stringify({ ...result, resultSets }), runId)
        .run();
      // One of them twice, a third the run does not have, tables of one the line was not read on, or
      // the one of the two alone, which the report would print as every load case of the run.
      for (const wrong of [{ sets: [sets[0], sets[0]] }, { sets: [...sets, { set: 3, problem: "x" }] }, { set: 2, sets: [sets[0]] }, { set: 1, sets: [sets[0]] }]) {
        expect((await ask({ ...sentLine, ...wrong })).status).toBe(409);
      }
      expect((await ask({ ...sentLine, set: 1, sets })).status).toBe(202);
      const printed = await params();
      expect(printed.lines).toEqual([{ ...sentLine, set: 1, sets }]);
      expect(printed.figures.map((f) => [f.kind, f.item])).toEqual([["line", "auto-locations"]]);
    });

    it("names the setup's lines when the request sends none, as the examples loader's does", async () => {
      await figureRow("line", "line-1", 0);
      await figureRow("line", "auto-locations", 1);
      expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
      const printed = await params();
      expect(printed.unsentLines).toEqual(["Shell wall"]);
      expect(printed).not.toHaveProperty("lines");
      // A graph of a line not sent, or where the lines were, is never printed: it may be from an
      // earlier report.
      expect(printed.figures).toEqual([]);
    });

    it("prints neither while the options leave the section out", async () => {
      await figureRow("line", "line-1", 0);
      await env.DB.prepare("INSERT INTO report_options (simulation_id, owner_id, options) VALUES (?, ?, ?)")
        .bind(
          simulationId,
          aliceId,
          JSON.stringify({
            sections: ["project"],
            views: [],
            titleBlock: { title: "T", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
            unitSystem: "metric-mm",
          }),
        )
        .run();
      await repairSpaces(env.DB);
      expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice, json: { lines: [sentLine] } })).status).toBe(202);
      const printed = await params();
      expect(printed).not.toHaveProperty("lines");
      expect(printed).not.toHaveProperty("unsentLines");
      expect(printed.figures).toEqual([]);
    });

    it("refuses a body that is not a ReportRequest, and a line the setup does not have", async () => {
      const bad = await call("POST", `/api/runs/${runId}/report`, { cookie: alice, json: { lines: [{ id: "line-1" }] } });
      expect(bad.status).toBe(400);
      const stranger = await call("POST", `/api/runs/${runId}/report`, {
        cookie: alice,
        json: { lines: [{ ...sentLine, id: "line-9", name: "Old line" }] },
      });
      expect(stranger.status).toBe(409);
      expect(await stranger.json()).toEqual({
        error: '"Old line" is not a classification line of this run\'s simulation now. Open the simulation again and make the report.',
      });
      expect(await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }))).toBeNull();
    });
  });

  it("is made by the worker and downloaded by its owner only, as a Word file and a PDF", async () => {
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const job = await claimReport();
    const making = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(making?.status).toBe("queued");
    expect((await call("GET", `/api/runs/${runId}/report/docx`, { cookie: alice })).status).toBe(404);
    expect((await call("GET", `/api/runs/${runId}/report/pdf`, { cookie: alice })).status).toBe(404);
    const put = await call("PUT", transferPath(job, "report.docx", "upload"), { raw: "docx bytes", token: TOKEN });
    expect(put.status).toBe(200);
    const putPdf = await call("PUT", transferPath(job, "report.pdf", "upload"), { raw: "%PDF bytes", token: TOKEN });
    expect(putPdf.status).toBe(200);
    await complete(job.id, { status: "succeeded", result: { sizeBytes: 10, pdfSizeBytes: 10, figures: 0 } });
    const made = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(made).toMatchObject({ id: job.id, status: "succeeded", sizeBytes: 10, pdfSizeBytes: 10, problem: null });
    const download = await call("GET", `/api/runs/${runId}/report/docx`, { cookie: alice });
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(download.headers.get("Content-Disposition")).toBe('attachment; filename="My first project Bracket.docx"');
    expect(new TextDecoder().decode(await download.arrayBuffer())).toBe("docx bytes");
    const pdf = await call("GET", `/api/runs/${runId}/report/pdf`, { cookie: alice });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdf.headers.get("Content-Disposition")).toBe('attachment; filename="My first project Bracket.pdf"');
    expect(new TextDecoder().decode(await pdf.arrayBuffer())).toBe("%PDF bytes");
    expect((await call("GET", `/api/runs/${runId}/report/docx`, { cookie: bob })).status).toBe(404);
    expect((await call("GET", `/api/runs/${runId}/report/pdf`, { cookie: bob })).status).toBe(404);
    expect((await call("GET", `/api/runs/${runId}/report/odt`, { cookie: alice })).status).toBe(404);
    expect((await call("GET", `/api/runs/${runId}/report`, { cookie: bob })).status).toBe(404);
    // Each report is kept under its own job; a new one can be asked for once one has finished.
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
  });

  it("says a report made before M7.4 has no PDF and how to get one", async () => {
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const job = await claimReport();
    await env.DB.prepare("UPDATE jobs SET status = 'succeeded', result = ? WHERE id = ?")
      .bind(JSON.stringify({ sizeBytes: 10, figures: 0 }), job.id)
      .run();
    const made = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(made).toMatchObject({ status: "succeeded", sizeBytes: 10, pdfSizeBytes: null });
    const pdf = await call("GET", `/api/runs/${runId}/report/pdf`, { cookie: alice });
    expect(pdf.status).toBe(404);
    expect(await pdf.json()).toEqual({
      error: "This report was made before reports had a PDF. Make the report again to get one.",
    });
  });

  it("says what went wrong when the job did not store its files", async () => {
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const job = await claimReport();
    await call("PUT", transferPath(job, "report.docx", "upload"), { raw: "docx bytes", token: TOKEN });
    await complete(job.id, { status: "succeeded", result: { sizeBytes: 10, pdfSizeBytes: 10, figures: 0 } });
    const failed = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(failed?.status).toBe("failed");
    expect(failed?.problem).toContain("fault in ClearFEA, not in your run (outputs_missing)");
  });

  it("says so when the report was stopped at this site's time limit (M24.17)", async () => {
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const job = await claimReport();
    await env.DB.prepare("UPDATE jobs SET claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-601 seconds') WHERE id = ?").bind(job.id).run();
    const beat = await call("POST", `/internal/jobs/${job.id}/heartbeat`, { json: { workerId: "w1", stage: "printing the PDF" }, token: TOKEN });
    expect(await beat.json()).toEqual({ action: "stop" });
    await complete(job.id, { status: "stopped" });
    const failed = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(failed).toMatchObject({
      status: "failed",
      problem:
        "The report reached this site's time limit for a report (10 min 0 s) and was stopped, so no report was made. " +
        "Make it again with fewer figures; if it is stopped again, report it.",
    });
    // A failure the job calls its owner's without the limit is still told as ClearFEA's.
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const other = await claimReport();
    await complete(other.id, { status: "failed", failureCategory: "user_fault", failureCause: "time_limit", failureMessage: "The job's own words." });
    const told = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(told?.problem).toContain("fault in ClearFEA, not in your run (time_limit)");
  });

  it("gives the compute manager's words when the report met its slot's cap on disk (M24.16)", async () => {
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const job = await claimReport();
    const words =
      "The job needed more disk space than its slot holds (12.0 GiB), so it could not be finished. " +
      "A report reads its run's results: run the simulation with a coarser mesh or fewer load cases or modes, and make the report of that run.";
    await complete(job.id, { status: "failed", failureCategory: "user_fault", failureCause: "scratch_full", failureMessage: words });
    const failed = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(failed).toMatchObject({ status: "failed", problem: words });
    // The same cause as ClearFEA's fault keeps ClearFEA's words.
    await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    const other = await claimReport();
    await complete(other.id, { status: "failed", failureCategory: "platform_fault", failureCause: "scratch_full", failureMessage: words });
    const told = await report(await call("GET", `/api/runs/${runId}/report`, { cookie: alice }));
    expect(told?.problem).toContain("fault in ClearFEA, not in your run (scratch_full)");
  });

  it("is refused while one is being made, for a run that has not succeeded, and for another user", async () => {
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: alice })).status).toBe(202);
    const again = await call("POST", `/api/runs/${runId}/report`, { cookie: alice });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "A report of this run is already being made. Wait for it to finish." });
    const solving = await runRow("solving");
    expect((await call("POST", `/api/runs/${solving}/report`, { cookie: alice })).status).toBe(409);
    expect((await call("POST", `/api/runs/${runId}/report`, { cookie: bob })).status).toBe(404);
  });
});

describe("the report's file name", () => {
  it("comes from the title block with only safe characters", () => {
    const params = {
      titleBlock: { title: 'Bracket "A"/1', documentNumber: "CF-001", revision: "B" },
    } as unknown as Record<string, unknown>;
    expect(reportFilename(params, "abcdef123")).toBe("CF-001 Bracket A 1 rev B.docx");
    expect(reportFilename(null, "abcdef123")).toBe("clearfea-report-abcdef12.docx");
    expect(reportFilename(params, "abcdef123", "pdf")).toBe("CF-001 Bracket A 1 rev B.pdf");
  });
});
