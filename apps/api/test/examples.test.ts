// SPDX-License-Identifier: AGPL-3.0-or-later
// The examples a server holds in its system space (M19.6a, SPEC 13.4, ADR-181): the system
// account's sign-in with the verification token, the list of what the system space holds, the
// loader's report that makes a run an example's stored run, a failed load that keeps the stored
// run it had, and that no signed-in user, the admin included, can change what was loaded.
//
// The records of the system space are written here as the loader leaves them (a project, a
// geometry, a mesh, a simulation and succeeded runs with their solve jobs); the loader itself makes
// them through the ordinary routes (verification/harness/examples.py, run by make e2e's stack).
import {
  type ExampleCheckResult,
  type ExampleLoadRequest,
  type SimulationSpec,
  validateExampleListResponse,
  validateExampleLoadResponse,
  validateSessionResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { queueRefusal } from "../src/jobs/limits";
import { app } from "../src/index";
import { createJob } from "../src/db/jobs";
import { SYSTEM_SPACE_ID } from "../src/db/users";
import { NO_META, OPEN } from "./seam";

const TOKEN = "test-verify-token-0123456789abcdef0123456789abcdef";
const CONFIG: Env = { ...env, VERIFY_TOKEN: TOKEN };
const FINGERPRINT = "a".repeat(64);
const CHANGED = "b".repeat(64);

function call(
  method: string,
  path: string,
  options: { json?: unknown; cookie?: string; token?: string; config?: Env } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`;
  const body = options.json !== undefined ? JSON.stringify(options.json) : undefined;
  return Promise.resolve(app.fetch(new Request(`http://localhost${path}`, { method, headers, body }), options.config ?? CONFIG));
}

function cookieOf(response: Response, name: string): string {
  return (response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "").split(";")[0] ?? "";
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return cookieOf(response, "clearfea_session");
}

async function signInSystem(): Promise<string> {
  const response = await call("POST", "/api/session/verification?account=system", { token: TOKEN });
  expect(response.status).toBe(200);
  return cookieOf(response, "clearfea_verification");
}

const passed = (name: string): ExampleCheckResult => ({ name, expected: "60 MPa", found: "60.2 MPa", error: "+0.3 %", tolerance: "1 %", ok: true });
const failed = (name: string): ExampleCheckResult => ({ ...passed(name), found: "71 MPa", error: "+18 %", ok: false });

function load(runId: string, checks: ExampleCheckResult[], fingerprint = FINGERPRINT): ExampleLoadRequest {
  return {
    kind: "example",
    title: "Plate with a hole",
    summary: "A plate pulled at one end.",
    fingerprint,
    runId,
    checks: checks as ExampleLoadRequest["checks"],
  };
}

interface Records {
  projectId: string;
  simulationId: string;
  runIds: string[];
  solvingRunId: string;
}

/** A project, geometry, mesh and simulation of the space, with succeeded runs and one still solving. */
async function recordsOf(ownerId: string, spaceId: string, runs: number): Promise<Records> {
  const projectId = crypto.randomUUID();
  const geometryId = crypto.randomUUID();
  const meshId = crypto.randomUUID();
  const simulationId = crypto.randomUUID();
  const spec = JSON.stringify({ ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId });
  const statements = [
    env.DB.prepare("INSERT INTO projects (id, owner_id, space_id, name) VALUES (?, ?, ?, 'Plate with a hole')").bind(projectId, ownerId, spaceId),
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count)
       VALUES (?, ?, ?, ?, 'plate-with-hole.step', 100, 'ready', 'mm', 0.001, 'mm', 1, 1, 7)`,
    ).bind(geometryId, ownerId, spaceId, projectId),
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status, node_count, element_count)
       VALUES (?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40)`,
    ).bind(meshId, ownerId, spaceId, geometryId),
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec, mesh_id)
       VALUES (?, ?, ?, ?, ?, 'Plate with a hole', 'linear_static', 1, ?, ?)`,
    ).bind(simulationId, ownerId, spaceId, geometryId, projectId, spec, meshId),
  ];
  const runIds: string[] = [];
  for (let i = 0; i <= runs; i += 1) {
    const runId = crypto.randomUUID();
    const jobId = crypto.randomUUID();
    const done = i < runs;
    statements.push(
      env.DB.prepare(
        `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params, machine_size, billed_seconds)
         VALUES (?, ?, ?, 'solve', ?, ?, '{}', 'standard', ?)`,
      ).bind(jobId, ownerId, spaceId, runId, done ? "succeeded" : "running", done ? 12 + i : null),
      env.DB.prepare(
        `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, estimate)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(runId, ownerId, spaceId, simulationId, meshId, spec, done ? "succeeded" : "solving", jobId, JSON.stringify({ seconds: 20 + i })),
    );
    runIds.push(runId);
  }
  await env.DB.batch(statements);
  const solvingRunId = runIds.pop() ?? "";
  return { projectId, simulationId, runIds, solvingRunId };
}

/** Every row of the system space's records, and the examples' table. */
async function systemSnapshot(): Promise<string> {
  const rows: Record<string, unknown[]> = {};
  for (const table of ["projects", "geometries", "meshes", "simulations", "runs", "jobs", "views"]) {
    rows[table] = (await env.DB.prepare(`SELECT * FROM ${table} WHERE space_id = ? ORDER BY rowid`).bind(SYSTEM_SPACE_ID).all()).results;
  }
  rows.examples = (await env.DB.prepare("SELECT * FROM examples ORDER BY id").all()).results;
  return JSON.stringify(rows);
}

async function listed(cookie: string) {
  const response = await call("GET", "/api/examples", { cookie });
  expect(response.status).toBe(200);
  const body = validateExampleListResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.examples;
}

async function report(cookie: string, id: string, body: ExampleLoadRequest) {
  const response = await call("POST", `/api/examples/${id}/loads`, { cookie, json: body });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const parsed = validateExampleLoadResponse(JSON.parse(text));
  if (!parsed.ok) throw new Error(parsed.errors.join(" "));
  return parsed.value;
}

let alice = "";
let bob = "";
let aliceId = "";
let system = "";
let examples: Records;
let alices: Records;

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
  system = await signInSystem();
  examples = await recordsOf(SYSTEM_ACCOUNT_ID, SYSTEM_SPACE_ID, 3);
  alices = await recordsOf(aliceId, aliceId, 1);
});

describe("the system account's sign-in", () => {
  it("is the verification token asking for the system account, which acts in the system space", async () => {
    const response = await call("POST", "/api/session/verification?account=system", { token: TOKEN });
    expect(response.status).toBe(200);
    const body = validateSessionResponse(await response.json());
    if (!body.ok) throw new Error(body.errors.join(" "));
    expect(body.value.user).toEqual({ id: SYSTEM_ACCOUNT_ID, login: "system", name: "Examples (system account)", admin: false, standing: "active" });
    // Its row has the system space's id, so it got no personal space: it acts in the system space.
    expect(await env.DB.prepare("SELECT id, kind, owner_id FROM spaces WHERE id = ?").bind(SYSTEM_ACCOUNT_ID).first()).toEqual({
      id: SYSTEM_SPACE_ID,
      kind: "system",
      owner_id: null,
    });
    const made = await call("POST", "/api/projects", { cookie: cookieOf(response, "clearfea_verification"), json: { name: "An example" } });
    expect(made.status).toBe(201);
    const { project } = (await made.json()) as { project: { id: string } };
    expect(await env.DB.prepare("SELECT owner_id, space_id FROM projects WHERE id = ?").bind(project.id).first()).toEqual({
      owner_id: SYSTEM_ACCOUNT_ID,
      space_id: SYSTEM_SPACE_ID,
    });
    await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(project.id).run();
  });

  it("signs in nobody without the token, with a wrong one, or for any other account", async () => {
    const without = { ...CONFIG, VERIFY_TOKEN: undefined };
    expect((await call("POST", "/api/session/verification?account=system", { token: TOKEN, config: without })).status).toBe(404);
    const wrong = await call("POST", "/api/session/verification?account=system", { token: `${TOKEN}x` });
    expect(wrong.status).toBe(401);
    expect(cookieOf(wrong, "clearfea_verification")).toBe("");
    for (const account of ["alice", "admin", "toString", "__proto__"]) {
      const other = await call("POST", `/api/session/verification?account=${account}`, { token: TOKEN });
      expect(other.status, account).toBe(400);
      expect(cookieOf(other, "clearfea_verification"), account).toBe("");
    }
    await env.DB.prepare("DELETE FROM verification_failures").run();
  });

  it("has no password and no address, so no other sign-in reaches it", async () => {
    expect(await env.DB.prepare("SELECT email, password_hash FROM users WHERE id = ?").bind(SYSTEM_ACCOUNT_ID).first()).toEqual({
      email: null,
      password_hash: null,
    });
    expect((await call("POST", "/api/session", { json: { login: "system", password: "system-local" } })).status).toBe(401);
  });

  it("is not held to the daily run count, as the verification account is not", async () => {
    await env.DB.prepare("UPDATE settings SET value = 0 WHERE name = 'runs_per_user_per_day'").run();
    try {
      expect(await queueRefusal(OPEN.ext, env, { userId: SYSTEM_ACCOUNT_ID, type: "solve" }, NO_META)).toBeNull();
      expect((await queueRefusal(OPEN.ext, env, { userId: aliceId, type: "solve" }, NO_META))?.status).toBe(429);
    } finally {
      await env.DB.prepare("UPDATE settings SET value = 30 WHERE name = 'runs_per_user_per_day'").run();
    }
  });
});

describe("the examples' list and the loader's report", () => {
  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM examples").run();
  });

  it("makes a run whose checks are all met the example's stored run, which the list names", async () => {
    expect(await listed(alice)).toEqual([]);
    const answer = await report(system, "plate-with-hole", load(examples.runIds[0] ?? "", [passed("Stress at the pulled end")]));
    expect(answer.stored).toBe(true);
    const [example] = await listed(alice);
    expect(example).toMatchObject({
      id: "plate-with-hole",
      kind: "example",
      title: "Plate with a hole",
      summary: "A plate pulled at one end.",
      analysis: "linear_static",
      fingerprint: FINGERPRINT,
      projectId: examples.projectId,
      simulationId: examples.simulationId,
      runId: examples.runIds[0],
      estimatedSeconds: 20,
      usedSeconds: 12,
      checks: [passed("Stress at the pulled end")],
      lastFailure: null,
    });
    expect(answer.example).toEqual(example);
    // Every signed-in user reads the same list, the system account too.
    expect(await listed(bob)).toEqual([example]);
    expect(await listed(system)).toEqual([example]);
  });

  it("keeps the stored run when a later load fails its checks, and shows the failure beside it", async () => {
    await report(system, "plate-with-hole", load(examples.runIds[0] ?? "", [passed("Peak stress")]));
    const before = (await listed(alice))[0];
    const checks = [passed("Reaction"), failed("Peak stress")];
    const answer = await report(system, "plate-with-hole", load(examples.runIds[1] ?? "", checks, CHANGED));
    expect(answer.stored).toBe(false);
    const [after] = await listed(alice);
    expect(after).toEqual({ ...before, lastFailure: { at: expect.any(String), fingerprint: CHANGED, runId: examples.runIds[1], checks } });
    expect(answer.example).toEqual(after);

    // A later load that meets its checks replaces the stored run and clears the failure.
    const fixed = await report(system, "plate-with-hole", load(examples.runIds[2] ?? "", [passed("Peak stress")], CHANGED));
    expect(fixed.stored).toBe(true);
    expect(fixed.example).toMatchObject({ runId: examples.runIds[2], fingerprint: CHANGED, usedSeconds: 14, estimatedSeconds: 22, lastFailure: null });
  });

  it("stores nothing for a first load that fails its checks", async () => {
    const answer = await report(system, "bracket", load(examples.runIds[0] ?? "", [failed("Peak stress")]));
    expect(answer).toEqual({ stored: false, example: null });
    expect(await listed(alice)).toEqual([]);
  });

  it("raises an event for each load that does not meet its checks, and none for one that does (M24.9)", async () => {
    const raised = async () =>
      (
        await env.DB.prepare("SELECT kind, level, user_id, job_id, message, detail FROM events WHERE kind = 'example_not_stored' ORDER BY id").all<{
          kind: string;
          level: string;
          user_id: string;
          job_id: string;
          message: string;
          detail: string;
        }>()
      ).results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as unknown }));
    await env.DB.prepare("DELETE FROM events WHERE kind = 'example_not_stored'").run();
    const jobOf = async (runId: string) =>
      (await env.DB.prepare("SELECT job_id FROM runs WHERE id = ?").bind(runId).first<{ job_id: string }>())?.job_id;
    const [first, second, third] = examples.runIds;

    // A first load that fails: nothing stored, and the event says so.
    await report(system, "plate-with-hole", load(first ?? "", [passed("Reaction"), failed("Peak stress")]));
    // A load that meets its checks raises nothing.
    await report(system, "plate-with-hole", load(second ?? "", [passed("Reaction"), passed("Peak stress")]));
    // A later one that fails keeps that stored run, and says which.
    const checks = [passed("Reaction"), failed("Peak stress"), failed("Hole edge")];
    await report(system, "plate-with-hole", { ...load(third ?? "", checks, CHANGED), kind: "verification" });

    expect(await raised()).toEqual([
      {
        kind: "example_not_stored",
        level: "warning",
        user_id: SYSTEM_ACCOUNT_ID,
        job_id: await jobOf(first ?? ""),
        message: `The example plate-with-hole was loaded again and did not meet 1 of its 2 checks (run ${first}); it had no stored run, so nothing is stored for it.`,
        detail: { example: "plate-with-hole", kind: "example", runId: first, storedRunId: null, fingerprint: FINGERPRINT, unmet: ["Peak stress"] },
      },
      {
        kind: "example_not_stored",
        level: "warning",
        user_id: SYSTEM_ACCOUNT_ID,
        job_id: await jobOf(third ?? ""),
        message: `The verification case plate-with-hole was loaded again and did not meet 2 of its 3 checks (run ${third}); its stored run ${second} stays.`,
        detail: {
          example: "plate-with-hole",
          kind: "verification",
          runId: third,
          storedRunId: second,
          fingerprint: CHANGED,
          unmet: ["Peak stress", "Hole edge"],
        },
      },
    ]);
    // The admin's event log lists them under their kind.
    const admin = await call("GET", "/api/admin/events?kind=example_not_stored", { cookie: alice });
    expect(admin.status).toBe(200);
    expect(((await admin.json()) as { events: unknown[] }).events).toHaveLength(2);
    // A report the route refuses raises nothing.
    await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: load(alices.runIds[0] ?? "", [failed("x")]) });
    expect(await raised()).toHaveLength(2);
  });

  it("takes only a succeeded run of the system space", async () => {
    const theirs = await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: load(alices.runIds[0] ?? "", [passed("x")]) });
    const nobodys = await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: load(crypto.randomUUID(), [passed("x")]) });
    expect(theirs.status).toBe(404);
    expect(nobodys.status).toBe(404);
    const solving = await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: load(examples.solvingRunId, [passed("x")]) });
    expect(solving.status).toBe(409);
    expect(await solving.text()).toContain("only a run that succeeded");
    // The same refusals for a load that fails its checks: nothing is kept.
    await report(system, "plate-with-hole", load(examples.runIds[0] ?? "", [passed("x")]));
    const failedTheirs = await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: load(alices.runIds[0] ?? "", [failed("x")]) });
    expect(failedTheirs.status).toBe(404);
    expect((await listed(alice))[0]?.lastFailure).toBeNull();
  });

  it("refuses an id or a body that is not an example's", async () => {
    const run = examples.runIds[0] ?? "";
    expect((await call("POST", "/api/examples/no%20spaces/loads", { cookie: system, json: load(run, [passed("x")]) })).status).toBe(400);
    expect((await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: { ...load(run, [passed("x")]), checks: [] } })).status).toBe(400);
    expect((await call("POST", "/api/examples/plate-with-hole/loads", { cookie: system, json: { ...load(run, [passed("x")]), fingerprint: "x" } })).status).toBe(400);
    expect(await listed(alice)).toEqual([]);
  });
});

describe("what was loaded", () => {
  beforeAll(async () => {
    await env.DB.prepare("DELETE FROM examples").run();
    await report(system, "plate-with-hole", load(examples.runIds[0] ?? "", [passed("Stress at the pulled end")]));
  });

  it("cannot be changed by a signed-in user, the admin included", async () => {
    const before = await systemSnapshot();
    const unknown = await call("POST", "/api/no-such-route", { cookie: bob, json: {} });
    for (const cookie of [alice, bob]) {
      // The report route answers as if it did not exist.
      const response = await call("POST", "/api/examples/plate-with-hole/loads", { cookie, json: load(alices.runIds[0] ?? "", [passed("x")]) });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(await unknown.clone().text());
      // The example's records answer as records of nobody's.
      const writes: Array<[string, string, unknown]> = [
        ["PATCH", `/api/projects/${examples.projectId}`, { name: "Mine now" }],
        ["POST", `/api/projects/${examples.projectId}/trash`, undefined],
        ["POST", `/api/simulations/${examples.simulationId}/runs`, {}],
        ["POST", `/api/simulations/${examples.simulationId}/views`, { name: "Mine", settings: { camera: { position: [1, 1, 1], target: [0, 0, 0] }, hiddenBodies: [], result: null } }],
        ["POST", `/api/runs/${examples.runIds[0]}/share`, {}],
      ];
      for (const [method, path, json] of writes) {
        const answer = await call(method, path, { cookie, json });
        expect(answer.status, `${method} ${path}`).toBe(404);
      }
    }
    expect(unknown.status).toBe(404);
    // Without a session the list is read, as visitors read it where the server serves them
    // (M19.7a, ADR-181 item 4; isolation.test.ts and extensions.test.ts for the capability off),
    // and the loads route still asks for a sign-in.
    expect((await call("GET", "/api/examples")).status).toBe(200);
    expect((await call("POST", "/api/examples/plate-with-hole/loads", { json: {} })).status).toBe(401);
    expect(await systemSnapshot()).toBe(before);
  });
});

describe("migration 0044", () => {
  const SCRIPTS = import.meta.glob("../scripts/0044-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  it("adds the examples' table only, and its undo script takes it out again", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0044_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const schema = async () =>
      (await db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations' ORDER BY name").all()).results;
    const before = await schema();
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    const added = (await schema()).filter((object) => !before.some((old) => JSON.stringify(old) === JSON.stringify(object)));
    expect(added.map((object) => `${object.type} ${object.name}`)).toEqual(["table examples"]);

    const undo = (SCRIPTS["../scripts/0044-examples-undo.sql"] ?? "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    expect(undo.length).toBe(2);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect(await schema()).toEqual(before);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0044%'").all()).results).toEqual([]);
    // It applies again, to the same end.
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect((await schema()).length).toBe(before.length + 1);
  });

  it("refuses a kind that is neither an example nor a verification case", async () => {
    const job = await createJob(env.DB, SYSTEM_ACCOUNT_ID, "noop");
    expect(job.spaceId).toBe(SYSTEM_SPACE_ID);
    await expect(
      env.DB.prepare(
        `INSERT INTO examples (id, kind, title, summary, analysis, fingerprint, project_id, simulation_id, run_id, checks)
         VALUES ('x', 'tutorial', 't', 's', 'linear_static', 'f', ?, ?, ?, '[]')`,
      )
        .bind(examples.projectId, examples.simulationId, examples.runIds[0])
        .run(),
    ).rejects.toThrow(/CHECK/);
  });
});
