// SPDX-License-Identifier: AGPL-3.0-or-later
// The project page (M19.5b, SPEC 13.8, ADR-198): GET /api/projects/:id/page answers the project's
// owner only, with its geometries and simulations, a runs table (name, state, lane, duration,
// solver time used), the latest report of each run, the runs with a share link, and an activity
// log read from the records the server already keeps, newest first.
import { type ProjectPageResponse, type SimulationSpec, validateProjectPageResponse } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACTIVITY_SHOWN } from "../src/db/projects";

function call(method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await exports.default.fetch("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  });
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
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM share_links"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM views"),
    env.DB.prepare("DELETE FROM report_options"),
    env.DB.prepare("DELETE FROM simulation_meshes"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM job_logs"),
    env.DB.prepare("DELETE FROM jobs"),
    env.DB.prepare("DELETE FROM projects"),
  ]);
});

async function page(cookie: string, projectId: string): Promise<ProjectPageResponse> {
  const response = await call("GET", `/api/projects/${projectId}/page`, cookie);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const checked = validateProjectPageResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

async function newProject(cookie: string, name: string): Promise<string> {
  const response = await call("POST", "/api/projects", cookie, { name });
  expect(response.status).toBe(201);
  return ((await response.json()) as { project: { id: string } }).project.id;
}

/** A time `minutes` before a fixed moment, so the order of the log is known. */
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

interface RunPlan {
  /** The runs table's own status. */
  status: "solving" | "succeeded" | "failed";
  /** The solve job's status. */
  job: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "stopped_at_limit";
  queued: number;
  claimed: number | null;
  finished: number | null;
  /** Seconds the ledger counted, and a return of them. */
  used?: number;
  returned?: boolean;
  copiedFrom?: { exampleId: string; title: string };
}

/**
 * Writes a project's records straight into the database, in alice's space: one geometry, its
 * mesh and mesh job, a simulation on it and the runs planned, each with its solve job.
 */
async function records(projectId: string, plans: RunPlan[], name = "Bracket") {
  const geometryId = crypto.randomUUID();
  const meshId = crypto.randomUUID();
  const meshJobId = crypto.randomUUID();
  const simulationId = crypto.randomUUID();
  const spec: SimulationSpec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
  const s = aliceId;
  const statements = [
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, status, confirmed_unit, scaling, body_count, face_count, created_at)
       VALUES (?, ?, ?, ?, ?, 2048, 'ready', 'mm', 1, 1, 7, ?)`,
    ).bind(geometryId, s, s, projectId, `${name.toLowerCase()}.step`, at(1)),
    env.DB.prepare(
      `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, created_at, claimed_at, finished_at)
       VALUES (?, ?, ?, 'mesh', ?, 'succeeded', ?, ?, ?)`,
    ).bind(meshJobId, s, s, meshId, at(3), at(3), at(4)),
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status, job_id, created_at)
       VALUES (?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', ?, ?)`,
    ).bind(meshId, s, s, geometryId, meshJobId, at(3)),
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec, mesh_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'linear_static', 1, ?, ?, ?, ?)`,
    ).bind(simulationId, s, s, geometryId, projectId, `${name} load`, JSON.stringify(spec), meshId, at(2), at(2)),
  ];
  const runIds: string[] = [];
  const jobIds: string[] = [];
  for (const plan of plans) {
    const runId = crypto.randomUUID();
    const jobId = crypto.randomUUID();
    runIds.push(runId);
    jobIds.push(jobId);
    statements.push(
      env.DB.prepare(
        `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, machine_size, billed_seconds, created_at, claimed_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        jobId,
        s,
        s,
        plan.copiedFrom ? "noop" : "solve",
        runId,
        plan.job,
        plan.copiedFrom ? null : "small",
        plan.used ?? null,
        at(plan.queued),
        plan.claimed === null ? null : at(plan.claimed),
        plan.finished === null ? null : at(plan.finished),
      ),
      env.DB.prepare(
        `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, created_at, finished_at, copied_from)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        runId,
        s,
        s,
        simulationId,
        meshId,
        JSON.stringify(spec),
        plan.status,
        jobId,
        at(plan.queued),
        plan.finished === null ? null : at(plan.finished),
        plan.copiedFrom ? JSON.stringify(plan.copiedFrom) : null,
      ),
    );
    if (plan.used !== undefined) {
      statements.push(
        env.DB.prepare("INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id) VALUES (?, 'use', 'solve', ?, ?)").bind(
          s,
          plan.used,
          jobId,
        ),
      );
    }
    if (plan.returned) {
      statements.push(
        env.DB.prepare(
          "INSERT INTO ledger_entries (owner_id, kind, reason, seconds, job_id, actor) VALUES (?, 'return', 'Reclassified', ?, ?, ?)",
        ).bind(s, plan.used ?? 0, jobId, s),
      );
    }
  }
  await env.DB.batch(statements);
  return { geometryId, meshId, simulationId, runIds, jobIds };
}

/** A report job of a run, as the report route queues it. */
function report(runId: string, status: string, queued: number, finished: number | null, result: unknown = null) {
  return env.DB.prepare(
    `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, result, created_at, finished_at)
     VALUES (?, ?, ?, 'report', ?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), aliceId, aliceId, runId, status, result === null ? null : JSON.stringify(result), at(queued), finished === null ? null : at(finished));
}

describe("the project page", () => {
  it("lists the project's runs with their state, lane, duration and the solver time the ledger counted", async () => {
    const projectId = await newProject(alice, "Housing");
    const ids = await records(projectId, [
      { status: "succeeded", job: "succeeded", queued: 10, claimed: 11, finished: 12, used: 45 },
      { status: "failed", job: "failed", queued: 20, claimed: 21, finished: 22, used: 30 },
      { status: "failed", job: "failed", queued: 30, claimed: 31, finished: 33 },
      { status: "failed", job: "cancelled", queued: 40, claimed: null, finished: 41 },
      { status: "failed", job: "stopped_at_limit", queued: 50, claimed: 51, finished: 61, used: 600 },
      { status: "failed", job: "failed", queued: 60, claimed: 61, finished: 62, used: 50, returned: true },
      { status: "succeeded", job: "succeeded", queued: 70, claimed: null, finished: 70, copiedFrom: { exampleId: "plate-with-hole", title: "Plate with a hole" } },
      { status: "solving", job: "running", queued: 80, claimed: 81, finished: null },
    ]);
    const body = await page(alice, projectId);
    expect(body.project).toMatchObject({ id: projectId, name: "Housing" });
    expect(body.runs.map((run) => [run.number, run.status, run.durationSeconds, run.solverSeconds])).toEqual([
      [8, "solving", null, null],
      [7, "succeeded", null, null],
      [6, "failed", 60, 0],
      [5, "stopped", 600, 600],
      [4, "cancelled", null, 0],
      [3, "failed", 120, 0],
      [2, "failed", 60, 30],
      [1, "succeeded", 60, 45],
    ]);
    for (const run of body.runs) {
      expect(run).toMatchObject({ lane: "standard", simulationId: ids.simulationId, simulationName: "Bracket load" });
    }
    const [solving, copied] = body.runs;
    expect(solving).toMatchObject({ startedAt: at(81), finishedAt: null });
    expect(copied).toMatchObject({ copiedFrom: { exampleId: "plate-with-hole", title: "Plate with a hole" }, startedAt: null });
    expect(body.geometries).toEqual([
      { id: ids.geometryId, name: "bracket.step", status: "ready", sizeBytes: 2048, bodyCount: 1, faceCount: 7, createdAt: at(1) },
    ]);
    expect(body.simulations).toEqual([
      { id: ids.simulationId, name: "Bracket load", geometryId: ids.geometryId, analysis: "linear_static", runCount: 8, createdAt: at(2), updatedAt: at(2) },
    ]);
  });

  it("lists the latest report of each run and the runs shared by a link", async () => {
    const projectId = await newProject(alice, "Housing");
    const ids = await records(projectId, [
      { status: "succeeded", job: "succeeded", queued: 10, claimed: 11, finished: 12, used: 45 },
      { status: "succeeded", job: "succeeded", queued: 20, claimed: 21, finished: 22, used: 45 },
    ]);
    const [first, second] = ids.runIds;
    await env.DB.batch([
      report(first ?? "", "failed", 13, 14),
      report(first ?? "", "succeeded", 15, 16, { sizeBytes: 1000, pdfSizeBytes: 2000 }),
      report(second ?? "", "queued", 23, null),
      env.DB.prepare("INSERT INTO share_links (run_id, owner_id, space_id, token_hash, created_at) VALUES (?, ?, ?, 'h1', ?)").bind(
        first,
        aliceId,
        aliceId,
        at(17),
      ),
    ]);
    const body = await page(alice, projectId);
    expect(body.reports.map((r) => [r.runId, r.runNumber, r.status, r.sizeBytes, r.pdfSizeBytes])).toEqual([
      [second, 2, "queued", null, null],
      [first, 1, "succeeded", 1000, 2000],
    ]);
    expect(body.shareLinks).toEqual([
      { runId: first, simulationId: ids.simulationId, simulationName: "Bracket load", runNumber: 1, createdAt: at(17) },
    ]);
  });

  it("keeps an activity log of what the records say happened, newest first", async () => {
    const projectId = await newProject(alice, "Housing");
    await env.DB.prepare("UPDATE projects SET created_at = ? WHERE id = ?").bind(at(0), projectId).run();
    const ids = await records(projectId, [
      { status: "succeeded", job: "succeeded", queued: 10, claimed: 11, finished: 12, used: 45 },
      { status: "failed", job: "cancelled", queued: 20, claimed: null, finished: 21 },
      { status: "succeeded", job: "succeeded", queued: 25, claimed: null, finished: 25, copiedFrom: { exampleId: "plate-with-hole", title: "Plate" } },
      { status: "solving", job: "queued", queued: 30, claimed: null, finished: null },
    ]);
    const [first] = ids.runIds;
    await env.DB.batch([
      report(first ?? "", "succeeded", 13, 14, { sizeBytes: 10 }),
      env.DB.prepare("INSERT INTO share_links (run_id, owner_id, space_id, token_hash, created_at) VALUES (?, ?, ?, 'h2', ?)").bind(
        first,
        aliceId,
        aliceId,
        at(15),
      ),
    ]);
    const body = await page(alice, projectId);
    expect(body.activity.map((line) => [line.at, line.kind, line.label, line.status])).toEqual([
      [at(30), "run_started", "Bracket load, run 4", null],
      [at(25), "run_copied", "Bracket load, run 3", null],
      [at(21), "run_finished", "Bracket load, run 2", "cancelled"],
      [at(20), "run_started", "Bracket load, run 2", null],
      [at(15), "share_link_made", "Bracket load, run 1", null],
      [at(14), "report_finished", "Bracket load, run 1", "succeeded"],
      [at(13), "report_asked", "Bracket load, run 1", null],
      [at(12), "run_finished", "Bracket load, run 1", "succeeded"],
      [at(10), "run_started", "Bracket load, run 1", null],
      [at(4), "mesh_finished", "bracket.step", "succeeded"],
      [at(3), "mesh_started", "bracket.step", null],
      [at(2), "simulation_created", "Bracket load", null],
      [at(1), "geometry_uploaded", "bracket.step", null],
      [at(0), "project_created", "Housing", null],
    ]);
    expect(body.activity[0]).toMatchObject({ simulationId: ids.simulationId, runId: ids.runIds[3], geometryId: null });
    expect(body.activity.at(-4)).toMatchObject({ geometryId: ids.geometryId, simulationId: null, runId: null });
  });

  it("holds the newest lines of a long log only", async () => {
    const projectId = await newProject(alice, "Busy");
    await env.DB.prepare("UPDATE projects SET created_at = ? WHERE id = ?").bind(at(0), projectId).run();
    const plans: RunPlan[] = Array.from({ length: 110 }, (_, i) => ({
      status: "succeeded",
      job: "succeeded",
      queued: 10 + 2 * i,
      claimed: 10 + 2 * i,
      finished: 11 + 2 * i,
      used: 1,
    }));
    await records(projectId, plans);
    const body = await page(alice, projectId);
    expect(body.runs).toHaveLength(110);
    expect(body.activity).toHaveLength(ACTIVITY_SHOWN);
    expect(body.activity[0]).toMatchObject({ kind: "run_finished", label: "Bracket load, run 110" });
  });

  it("shows nothing of the user's other projects", async () => {
    const housing = await newProject(alice, "Housing");
    const other = await newProject(alice, "Other");
    await records(housing, [{ status: "succeeded", job: "succeeded", queued: 10, claimed: 11, finished: 12, used: 5 }]);
    await records(other, [{ status: "succeeded", job: "succeeded", queued: 10, claimed: 11, finished: 12, used: 5 }], "Shaft");
    const body = await page(alice, housing);
    expect(JSON.stringify(body)).not.toMatch(/Shaft|shaft/);
    const empty = await page(alice, await newProject(alice, "Empty"));
    expect(empty).toMatchObject({ geometries: [], simulations: [], runs: [], reports: [], shareLinks: [] });
    expect(empty.activity.map((line) => line.kind)).toEqual(["project_created"]);
  });

  it("answers the project's owner only, and a project in the trash too", async () => {
    const projectId = await newProject(alice, "Housing");
    await records(projectId, [{ status: "succeeded", job: "succeeded", queued: 10, claimed: 11, finished: 12, used: 5 }]);
    const refused = await call("GET", `/api/projects/${projectId}/page`, bob);
    expect(refused.status).toBe(404);
    expect(await refused.text()).not.toMatch(/Housing|Bracket/);
    expect((await call("GET", `/api/projects/${crypto.randomUUID()}/page`, alice)).status).toBe(404);
    expect((await call("GET", `/api/projects/${projectId}/page`, "")).status).toBe(401);
    expect((await call("POST", `/api/projects/${projectId}/trash`, alice)).status).toBe(200);
    const trashed = await page(alice, projectId);
    expect(trashed.project.deletedAt).not.toBeNull();
    expect(trashed.runs).toHaveLength(1);
  });
});
