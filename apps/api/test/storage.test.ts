// SPDX-License-Identifier: AGPL-3.0-or-later
// Storage per user (M8.6, ADR-086): what is kept, by kind, against the storage limit; pins;
// the daily sweep that removes raw solver output past its retention period and, since M18.4,
// charges nothing (ADR-169); and a rerun of a run's frozen setup that regenerates it. Since M23.5
// (SPEC 15.6, ADR-322): what is in the trash, apart; the days of notice; and a run or a STEP upload
// refused while what is outside the trash is at or over the limit, in words that say how much.
import {
  countedBytes,
  restoreLimitWords,
  type SimulationSpec,
  storageLimitWords,
  validateRunResponse,
  validateStorageResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { createScheduledController } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { storageKind, sweepStorage } from "../src/db/storage";
import handler from "../src/index";
import { storageRefusal } from "../src/jobs/limits";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { userProject } from "../src/db/projects";
import { repairSpaces } from "../src/db/spaces";
import { VERIFICATION_USER_ID } from "../src/session/verification";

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
  const row = await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>();
  aliceId = row?.id ?? "";
});

let simulationId = "";
let geometryId = "";
let meshId = "";

const RESULT = { nodes: 100, software: { calculix: "2.21" } };
const RUN_FILES = ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"];
const DAY = 86_400_000;

/** Alice's run of the fixture's setup, ended `ageDays` days ago, with its job and stored files. */
async function runRow(ageDays: number, status: "succeeded" | "solving" = "succeeded"): Promise<string> {
  const id = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const done = status !== "solving";
  const finished = new Date(Date.now() - ageDays * DAY).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO jobs (id, owner_id, type, target_id, status, machine_size)
       VALUES (?, ?, 'solve', ?, ?, 'small')`,
    ).bind(jobId, aliceId, id, done ? status : "running"),
    env.DB.prepare(
      `INSERT INTO runs (id, owner_id, simulation_id, mesh_id, spec, status, job_id, files, result, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      aliceId,
      simulationId,
      meshId,
      JSON.stringify({ ...fixture, geometryId }),
      status,
      jobId,
      done ? JSON.stringify(RUN_FILES) : null,
      done ? JSON.stringify(RESULT) : null,
      finished,
      done ? finished : null,
    ),
  ]);
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  if (done) {
    for (const name of RUN_FILES) {
      await env.FILES.put(`owners/${aliceId}/runs/${id}/${name}`, name.startsWith("results.") ? "x".repeat(1000) : "y");
    }
  }
  return id;
}

async function setting(name: string, value: number): Promise<void> {
  await env.DB.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
}

async function storageOf(cookie: string) {
  const response = await call("GET", "/api/storage", cookie);
  expect(response.status).toBe(200);
  const checked = validateStorageResponse(await response.json());
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.storage;
}

async function runOf(id: string) {
  const response = await call("GET", `/api/runs/${id}`, alice);
  expect(response.status).toBe(200);
  const checked = validateRunResponse(await response.json());
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.run;
}

const GIB = 2 ** 30;

beforeEach(async () => {
  const listed = await env.FILES.list();
  if (listed.objects.length > 0) await env.FILES.delete(listed.objects.map((o) => o.key));
  await env.DB.batch([
    // A geometry and its first preparation name each other once an upload made them (M23.5's tests).
    env.DB.prepare("PRAGMA defer_foreign_keys = TRUE"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM preparations"),
    env.DB.prepare("DELETE FROM jobs"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("UPDATE settings SET value = 5368709120 WHERE name = 'storage_free_bytes'"),
    env.DB.prepare("UPDATE settings SET value = 30 WHERE name = 'raw_output_retention_days'"),
    env.DB.prepare("UPDATE settings SET value = 3 WHERE name = 'raw_output_notice_days'"),
  ]);
  geometryId = crypto.randomUUID();
  simulationId = crypto.randomUUID();
  meshId = crypto.randomUUID();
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
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, geometry_id, size, element_order, status, node_count, element_count)
       VALUES (?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40)`,
    ).bind(meshId, aliceId, geometryId),
  ]);
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/model.step`, "s".repeat(100));
  await env.FILES.put(`owners/${aliceId}/meshes/${meshId}/mesh.bin`, "m".repeat(50));
  await env.FILES.put(`owners/${aliceId}/report/logo`, "l".repeat(7));
});

describe("storageKind", () => {
  it("sorts every key the API writes", () => {
    expect(storageKind("geometries/g/model.step")).toBe("geometry");
    expect(storageKind("meshes/m/mesh.bin")).toBe("mesh");
    expect(storageKind("runs/r/results.frd")).toBe("rawOutput");
    expect(storageKind("runs/r/results.dat")).toBe("rawOutput");
    expect(storageKind("runs/r/nodes.bin")).toBe("results");
    expect(storageKind("runs/r/deck.inp")).toBe("results");
    expect(storageKind("runs/r/figures/load-1.png")).toBe("report");
    expect(storageKind("runs/r/reports/j.docx")).toBe("report");
    expect(storageKind("report/logo")).toBe("report");
  });
});

describe("GET /api/storage", () => {
  it("adds up the user's files by kind and lists the runs holding raw output", async () => {
    const run = await runRow(1);
    const storage = await storageOf(alice);
    expect(storage.freeBytes).toBe(5 * GIB);
    expect(storage.retentionDays).toBe(30);
    expect(storage.parts).toEqual([
      { kind: "geometry", bytes: 100, files: 1 },
      { kind: "mesh", bytes: 50, files: 1 },
      { kind: "results", bytes: 5, files: 5 },
      { kind: "rawOutput", bytes: 2000, files: 2 },
      { kind: "report", bytes: 7, files: 1 },
    ]);
    expect(storage.usedBytes).toBe(2162);
    expect(storage.runs).toHaveLength(1);
    expect(storage.runs[0]).toMatchObject({ id: run, simulationName: "Bracket", bytes: 2000, pinned: false });
    const finished = (await runOf(run)).finishedAt ?? "";
    expect(storage.runs[0]?.keptUntil).toBe(new Date(Date.parse(finished) + 30 * DAY).toISOString());
  });

  it("shows another user none of alice's files or runs", async () => {
    await runRow(1);
    const storage = await storageOf(bob);
    expect(storage.usedBytes).toBe(0);
    expect(storage.runs).toEqual([]);
  });

  it("needs a signed-in user", async () => {
    const response = await exports.default.fetch("http://localhost/api/storage");
    expect(response.status).toBe(401);
  });
});

describe("pinning a run", () => {
  it("keeps the raw output with no end date, and unpinning brings the date back", async () => {
    const run = await runRow(1);
    expect((await runOf(run)).rawOutput).toMatchObject({ pinned: false, removedAt: null, rerunOf: null });
    expect((await runOf(run)).rawOutput.keptUntil).not.toBeNull();
    const pinned = await call("PUT", `/api/runs/${run}/pin`, alice, { pinned: true });
    expect(pinned.status).toBe(200);
    expect((await runOf(run)).rawOutput).toMatchObject({ pinned: true, keptUntil: null });
    expect((await storageOf(alice)).runs[0]).toMatchObject({ pinned: true, keptUntil: null });
    await call("PUT", `/api/runs/${run}/pin`, alice, { pinned: false });
    expect((await runOf(run)).rawOutput.pinned).toBe(false);
  });

  it("answers another user's run like a missing one", async () => {
    const run = await runRow(1);
    const response = await call("PUT", `/api/runs/${run}/pin`, bob, { pinned: true });
    expect(response.status).toBe(404);
    expect((await runOf(run)).rawOutput.pinned).toBe(false);
  });

  it("refuses a body that is not a PinRunRequest", async () => {
    const run = await runRow(1);
    expect((await call("PUT", `/api/runs/${run}/pin`, alice, { pinned: "yes" })).status).toBe(400);
  });
});

describe("the storage sweep", () => {
  it("removes raw output past the retention period unless the run is pinned, and keeps everything else", async () => {
    const old = await runRow(31);
    const pinned = await runRow(40);
    const recent = await runRow(29);
    await call("PUT", `/api/runs/${pinned}/pin`, alice, { pinned: true });
    const summary = await sweepStorage(env.DB, env.FILES, new Date());
    expect(summary.removed).toBe(1);
    for (const name of RUN_FILES) {
      const kept = await env.FILES.head(`owners/${aliceId}/runs/${old}/${name}`);
      expect(kept === null).toBe(name.startsWith("results."));
      expect(await env.FILES.head(`owners/${aliceId}/runs/${pinned}/${name}`)).not.toBeNull();
      expect(await env.FILES.head(`owners/${aliceId}/runs/${recent}/${name}`)).not.toBeNull();
    }
    const removed = await runOf(old);
    expect(removed.rawOutput.removedAt).not.toBeNull();
    expect(removed.rawOutput.keptUntil).toBeNull();
    // The results the viewer and a share link draw are kept.
    expect((await call("GET", `/api/runs/${old}/fields`, alice)).status).toBe(200);
    const download = await call("GET", `/api/runs/${old}/files/results.frd`, alice);
    expect(download.status).toBe(410);
    expect(((await download.json()) as { error: string }).error).toContain("Run it again to regenerate it");
    // A removed run cannot be pinned.
    expect((await call("PUT", `/api/runs/${old}/pin`, alice, { pinned: true })).status).toBe(409);
    expect((await storageOf(alice)).runs.map((r) => r.id).sort()).toEqual([pinned, recent].sort());
    // Running the sweep again removes nothing more.
    expect((await sweepStorage(env.DB, env.FILES, new Date())).removed).toBe(0);
  });

  it("writes nothing to the ledger, however much is stored (SPEC 15.6, ADR-169)", async () => {
    await runRow(1);
    // 2162 bytes stored against a 162-byte allowance: shown above it, never charged.
    await setting("storage_free_bytes", 162);
    expect(await sweepStorage(env.DB, env.FILES, new Date("2026-10-17T03:00:00Z"))).not.toHaveProperty("charged");
    expect((await storageOf(alice)).usedBytes).toBeGreaterThan(162);
    const entries = await env.DB.prepare("SELECT COUNT(*) AS n FROM ledger_entries").first<{ n: number }>();
    expect(entries?.n).toBe(0);
  });

  it("runs from the scheduled handler", async () => {
    const old = await runRow(31);
    const controller = createScheduledController({ scheduledTime: Date.now(), cron: "0 3 * * *" });
    await handler.scheduled(controller, env);
    expect((await runOf(old)).rawOutput.removedAt).not.toBeNull();
  });
});

describe("raw output download", () => {
  it("downloads results.frd and results.dat as files while they are kept", async () => {
    const run = await runRow(1);
    const response = await call("GET", `/api/runs/${run}/files/results.frd`, alice);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
    expect((await response.arrayBuffer()).byteLength).toBe(1000);
    expect((await call("GET", `/api/runs/${run}/files/results.dat`, bob)).status).toBe(404);
  });
});

describe("POST /api/runs/:id/rerun", () => {
  it("solves the run's frozen setup again on the same mesh as a new run", async () => {
    const old = await runRow(31);
    await sweepStorage(env.DB, env.FILES, new Date());
    // The simulation's setup changed since; the rerun still uses the run's own.
    await env.DB.prepare("UPDATE simulations SET spec = json_set(spec, '$.solver', 'spooles') WHERE id = ?")
      .bind(simulationId)
      .run();
    const response = await call("POST", `/api/runs/${old}/rerun`, alice);
    expect(response.status).toBe(201);
    const checked = validateRunResponse(await response.json());
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    const run = checked.value.run;
    expect(run.id).not.toBe(old);
    expect(run.status).toBe("solving");
    expect(run.meshId).toBe(meshId);
    expect(run.simulationId).toBe(simulationId);
    expect(run.spec).toEqual((await runOf(old)).spec);
    expect(run.rawOutput.rerunOf).toBe(old);
    // On the size the run was solved on, which the interface does not show.
    const size = await env.DB.prepare("SELECT machine_size FROM jobs WHERE target_id = ?").bind(run.id).first<{ machine_size: string }>();
    expect(size?.machine_size).toBe("small");
    // The old run predates the stop limit, so the rerun takes the default (M8.3).
    expect(run.stopLimit?.multiplier).toBe(3);
    const job = await env.DB.prepare("SELECT type, status, params FROM jobs WHERE target_id = ?")
      .bind(run.id)
      .first<{ type: string; status: string; params: string }>();
    expect(job).toMatchObject({ type: "solve", status: "queued" });
    expect(JSON.parse(job?.params ?? "{}").meshId).toBe(meshId);
    // While it solves, another rerun is refused.
    expect((await call("POST", `/api/runs/${old}/rerun`, alice)).status).toBe(409);
  });

  it("answers another user's run like a missing one", async () => {
    const old = await runRow(31);
    expect((await call("POST", `/api/runs/${old}/rerun`, bob)).status).toBe(404);
  });

  it("refuses a run that is still solving", async () => {
    const run = await runRow(0, "solving");
    expect((await call("POST", `/api/runs/${run}/rerun`, alice)).status).toBe(409);
  });

  it("is never refused for the solver time already used (SPEC 15.7 item 4)", async () => {
    const old = await runRow(31);
    await env.DB.prepare("INSERT INTO ledger_entries (owner_id, kind, reason, seconds, actor) VALUES (?, 'grant', 'test', 1, 'test')")
      .bind(aliceId)
      .run();
    expect((await call("POST", `/api/runs/${old}/rerun`, alice)).status).toBe(201);
  });
});

/** A project of alice's in the trash (unless `trash` is false), holding a geometry with a STEP file of `bytes` bytes. */
async function trashedProject(bytes: number, trash = true): Promise<string> {
  const projectId = crypto.randomUUID();
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO projects (id, owner_id, space_id, name) VALUES (?, ?, ?, 'Old work')").bind(projectId, aliceId, aliceId),
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
         confirmed_unit, scaling, body_count, face_count)
       VALUES (?, ?, ?, ?, 'old.step', ?, 'ready', 'mm', 0.001, 'mm', 1, 1, 6)`,
    ).bind(id, aliceId, aliceId, projectId, bytes),
  ]);
  await env.FILES.put(`owners/${aliceId}/geometries/${id}/model.step`, "o".repeat(bytes));
  if (trash) expect((await call("POST", `/api/projects/${projectId}/trash`, alice)).status).toBe(200);
  return projectId;
}

/** Uploads a small STEP file as alice, into her project outside the trash. */
function upload(): Promise<Response> {
  const body = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
  return exports.default.fetch("http://localhost/api/geometries?name=new.step", {
    method: "POST",
    headers: { Cookie: alice, "Content-Type": "application/octet-stream", "Content-Length": String(body.length) },
    body,
  });
}

async function errorOf(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

describe("the storage limit (SPEC 15.6, M23.5, ADR-322)", () => {
  it("gives what is in the trash apart, and the days of notice", async () => {
    await runRow(1);
    const before = await storageOf(alice);
    expect(before).toMatchObject({ usedBytes: 2162, trashBytes: 0, noticeDays: 3 });
    await trashedProject(500);
    const after = await storageOf(alice);
    // The trashed project's STEP file is stored and in the trash; nothing else moved.
    expect(after).toMatchObject({ usedBytes: 2662, trashBytes: 500 });
    // A project in the trash takes its geometries, meshes and runs with it, and they count there.
    const project = await userProject(env.DB, aliceId);
    expect((await call("POST", `/api/projects/${project?.id}/trash`, alice)).status).toBe(200);
    // All but the report logo, which belongs to no project.
    expect(await storageOf(alice)).toMatchObject({ usedBytes: 2662, trashBytes: 2655 });
    await setting("raw_output_notice_days", 10);
    expect((await storageOf(alice)).noticeDays).toBe(10);
  });

  it("counts a file a duplicate outside the trash names, though the record whose folder holds it is in the trash", async () => {
    const original = await trashedProject(700, false);
    const base = (await storageOf(alice)).usedBytes;
    expect((await call("POST", `/api/projects/${original}/duplicate`, alice)).status).toBe(201);
    // The copy names the original's STEP file (stored once, ADR-227), counted for each record.
    expect(await storageOf(alice)).toMatchObject({ usedBytes: base + 700, trashBytes: 0 });
    expect((await call("POST", `/api/projects/${original}/trash`, alice)).status).toBe(200);
    // The original's name for it is in the trash; the copy's is not, and still counts.
    expect(await storageOf(alice)).toMatchObject({ usedBytes: base + 700, trashBytes: 700 });
  });

  it("refuses a rerun at the limit and over it, saying what is stored and the limit, and takes it under the limit", async () => {
    const old = await runRow(31);
    const used = (await storageOf(alice)).usedBytes;
    await setting("storage_free_bytes", used);
    let response = await call("POST", `/api/runs/${old}/rerun`, alice);
    expect([response.status, await errorOf(response)]).toEqual([403, storageLimitWords(used, used)]);
    expect(storageLimitWords(used, used)).toBe(
      "You store 2.11 KiB outside the trash, at the 2.11 KiB each account may store, so new uploads and runs are refused until you free space. Move projects you no longer need to the trash: what is in the trash does not count, and it is removed for good at the end of its time there. The Usage page lists what you store.",
    );
    await setting("storage_free_bytes", used - 100);
    response = await call("POST", `/api/runs/${old}/rerun`, alice);
    expect(response.status).toBe(403);
    expect(await errorOf(response)).toContain("over the 2.01 KiB each account may store");
    // No run, no job: nothing was queued.
    const runs = await env.DB.prepare("SELECT COUNT(*) AS n FROM runs").first<{ n: number }>();
    expect(runs?.n).toBe(1);
    await setting("storage_free_bytes", used + 1);
    expect((await call("POST", `/api/runs/${old}/rerun`, alice)).status).toBe(201);
  });

  it("does not count the trash: a project moved there lets the user run again at once", async () => {
    const old = await runRow(31);
    await trashedProject(5000);
    const storage = await storageOf(alice);
    // Over the limit with the trashed project, under it without.
    await setting("storage_free_bytes", storage.usedBytes - 1000);
    expect((await call("POST", `/api/runs/${old}/rerun`, alice)).status).toBe(201);
    // And with what is outside the trash over it, the trash does not help.
    await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
    await setting("storage_free_bytes", storage.usedBytes - storage.trashBytes - 1);
    const response = await call("POST", `/api/runs/${old}/rerun`, alice);
    expect(response.status).toBe(403);
    expect(await errorOf(response)).toContain(`You store 2.11 KiB outside the trash, over the`);
  });

  it("refuses a STEP upload over the limit before the file is stored, and takes it under", async () => {
    await setting("storage_free_bytes", 0);
    const geometries = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM geometries").first<{ n: number }>())?.n;
    const files = async () => (await env.FILES.list({ prefix: `owners/${aliceId}/geometries/` })).objects.length;
    const [rows, stored] = [await geometries(), await files()];
    const refused = await upload();
    expect(refused.status).toBe(403);
    expect(await errorOf(refused)).toBe(storageLimitWords(157, 0));
    expect([await geometries(), await files()]).toEqual([rows, stored]);
    await setting("storage_free_bytes", 158);
    expect((await upload()).status).toBe(201);
  });

  it("refuses nothing else: a user over the limit still reads, pins and trashes", async () => {
    const run = await runRow(1);
    await setting("storage_free_bytes", 0);
    expect((await call("GET", `/api/runs/${run}`, alice)).status).toBe(200);
    expect((await call("PUT", `/api/runs/${run}/pin`, alice, { pinned: true })).status).toBe(200);
    expect((await call("PUT", `/api/runs/${run}/pin`, alice, { pinned: false })).status).toBe(200);
    const project = await userProject(env.DB, aliceId);
    expect((await call("POST", `/api/projects/${project?.id}/trash`, alice)).status).toBe(200);
  });

  it("holds no token account to it: the live checks' and the examples loader's", async () => {
    await setting("storage_free_bytes", 0);
    expect(await storageRefusal(env, VERIFICATION_USER_ID)).toBeNull();
    expect(await storageRefusal(env, SYSTEM_ACCOUNT_ID)).toBeNull();
    expect(await storageRefusal(env, aliceId)).toEqual({ status: 403, error: storageLimitWords(157, 0) });
    // Another user's files are not counted for alice, nor alice's for bob.
    await setting("storage_free_bytes", 1);
    const bobId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'bob'").first<{ id: string }>())?.id ?? "";
    expect(await storageRefusal(env, bobId)).toBeNull();
  });
});

/** A PNG header of the given size and `padding` bytes after it, which the API never reads. */
function png(width: number, height: number, padding = 0): Uint8Array {
  const bytes = new Uint8Array(33 + padding);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function put(path: string, bytes: Uint8Array): Promise<Response> {
  return exports.default.fetch(`http://localhost${path}`, {
    method: "PUT",
    headers: { Cookie: alice, "Content-Type": "application/octet-stream", "Content-Length": String(bytes.byteLength) },
    body: bytes,
  });
}

describe("the storage limit holds what comes back from the trash and every upload (ADR-322 items 3 and 8)", () => {
  it("refuses a project's restore at or over the limit, in words that say so, and takes it under", async () => {
    // Work moved to the trash, three times over, each nearly the limit.
    const projects = [await trashedProject(9_000), await trashedProject(9_000), await trashedProject(9_000)];
    const counted = countedBytes(await storageOf(alice));
    const limit = counted + 5_000;
    await setting("storage_free_bytes", limit);
    // The first comes back: what counts was under the limit.
    expect((await call("POST", `/api/projects/${projects[0]}/restore`, alice)).status).toBe(200);
    // The second does not: what counts is now over it.
    const now = countedBytes(await storageOf(alice));
    expect(now).toBe(counted + 9_000);
    const response = await call("POST", `/api/projects/${projects[1]}/restore`, alice);
    expect([response.status, await errorOf(response)]).toEqual([403, restoreLimitWords(now, limit)]);
    const row = await env.DB.prepare("SELECT deleted_at FROM projects WHERE id = ?").bind(projects[1]).first<{ deleted_at: string | null }>();
    expect(row?.deleted_at).not.toBeNull();
    // Freeing space lets it come back.
    expect((await call("POST", `/api/projects/${projects[0]}/trash`, alice)).status).toBe(200);
    expect((await call("POST", `/api/projects/${projects[1]}/restore`, alice)).status).toBe(200);
    // A project outside the trash is answered as before, at any storage.
    await setting("storage_free_bytes", 0);
    expect((await call("POST", `/api/projects/${projects[1]}/restore`, alice)).status).toBe(200);
  });

  it("refuses a folder's restore over the limit", async () => {
    const made = await call("POST", "/api/folders", alice, { name: "Old work" });
    expect(made.status).toBe(201);
    const { folder } = (await made.json()) as { folder: { id: string } };
    const project = await trashedProject(500, false);
    expect((await call("PATCH", `/api/projects/${project}`, alice, { folderId: folder.id })).status).toBe(200);
    expect((await call("POST", `/api/folders/${folder.id}/trash`, alice)).status).toBe(200);
    await setting("storage_free_bytes", 0);
    const response = await call("POST", `/api/folders/${folder.id}/restore`, alice);
    expect(response.status).toBe(403);
    expect(await errorOf(response)).toContain("so nothing can be taken out of the trash until you free space");
    await setting("storage_free_bytes", 5 * GIB);
    expect((await call("POST", `/api/folders/${folder.id}/restore`, alice)).status).toBe(200);
  });

  it("refuses a report figure and a project's thumbnail over the limit, before the body is read, and takes them under", async () => {
    const run = await runRow(1);
    const saved = await call("POST", `/api/simulations/${simulationId}/views`, alice, {
      name: "Iso",
      settings: { camera: { position: [0.3, 0.2, 0.4], target: [0, 0, 0] }, hiddenBodies: [], result: null },
    });
    expect(saved.status).toBe(201);
    const { view } = (await saved.json()) as { view: { id: string } };
    const project = await userProject(env.DB, aliceId);
    const figure = `/api/runs/${run}/figures/view/${view.id}?caption=Iso&position=0`;
    const thumbnail = `/api/projects/${project?.id}/thumbnail`;
    await setting("storage_free_bytes", 0);
    const before = (await env.FILES.list({ prefix: `owners/${aliceId}/` })).objects.length;
    for (const path of [figure, thumbnail]) {
      const response = await put(path, png(10, 10, 1_000));
      expect(response.status, path).toBe(403);
      expect(await errorOf(response)).toContain("new uploads and runs are refused until you free space");
    }
    expect((await env.FILES.list({ prefix: `owners/${aliceId}/` })).objects.length).toBe(before);
    await setting("storage_free_bytes", 5 * GIB);
    expect((await put(figure, png(10, 10))).status).toBe(200);
    expect((await put(thumbnail, png(10, 10))).status).toBe(200);
  });
});
