// SPDX-License-Identifier: AGPL-3.0-or-later
// Files stored once (M20.3e, SPEC 17.6, 14.3; ADR-210 reading 12, ADR-227). The exit test of
// M20.3e: two uploads of one file store one object; a copy of an example stores no file (also
// test/exampleCopy.test.ts); removing one record keeps the file the other names. And what the
// rest rests on: a record's files are reached only through the record (test/isolation.test.ts,
// "files stored once"), the SQL a copy names its original's files with says what the functions
// say, raw output goes only when no run that keeps it names it, and a user's storage counts what
// their records name, by keys of their own folder.
import { type SimulationSpec, validateGeometryResponse, validateProjectResponse, validateStorageResponse } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { getJob } from "../src/db/jobs";
import { repairPreparations } from "../src/db/preparations";
import { repairSpaces } from "../src/db/spaces";
import { sweepStorage } from "../src/db/storage";
import {
  geometryFileKey,
  meshFileKey,
  NAMED_SQL,
  namedFiles,
  preparationFolderKey,
  runFileKey,
  thumbnailFileKey,
} from "../src/db/storedFiles";
import { jobFiles } from "../src/jobs/files";
import { seedUsers } from "./spacesSeed";

function call(method: string, path: string, cookie: string, body?: unknown, raw?: string): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", "", { login, password });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

let alice = "";
let bob = "";
let aliceId = "";
let bobId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  const id = async (login: string) => (await env.DB.prepare("SELECT id FROM users WHERE login = ?").bind(login).first<{ id: string }>())?.id ?? "";
  aliceId = await id("alice");
  bobId = await id("bob");
});

/** A STEP file of the test's own, whose content (and so its hash) is given by the marker. */
function step(marker: string): string {
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${marker}'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`;
}

async function newProject(cookie: string, name: string): Promise<string> {
  const response = await call("POST", "/api/projects", cookie, { name, folderId: null });
  expect(response.status).toBe(201);
  const body = validateProjectResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.project.id;
}

/** Uploads a STEP file into the project, then ends its import job, as a worker would have. */
async function upload(cookie: string, projectId: string, content: string): Promise<string> {
  const response = await call("POST", `/api/geometries?name=part.step&projectId=${projectId}`, cookie, undefined, content);
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateGeometryResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ?").bind(body.value.geometry.id).run();
  return body.value.geometry.id;
}

async function geometryRow(id: string) {
  return env.DB.prepare("SELECT id, space_id, sha256, step_key, files_at FROM geometries WHERE id = ?").bind(id).first<{
    id: string;
    space_id: string;
    sha256: string;
    step_key: string | null;
    files_at: string | null;
  }>();
}

/** Every stored object whose content is the text, by its key. */
async function objectsHolding(text: string): Promise<string[]> {
  const found: string[] = [];
  for (const object of (await env.FILES.list({ prefix: "owners/" })).objects) {
    if ((await (await env.FILES.get(object.key))?.text()) === text) found.push(object.key);
  }
  return found;
}

/** Waits until no object but those named holds the text: the copy of a matched upload goes after the answer. */
async function onlyObjectsHolding(text: string, keys: string[]): Promise<void> {
  for (let tries = 0; tries < 50; tries += 1) {
    if (JSON.stringify(await objectsHolding(text)) === JSON.stringify(keys)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(await objectsHolding(text)).toEqual(keys);
}

/** Puts a project in the trash and makes it old enough for the sweep to purge it. */
async function purge(cookie: string, projectId: string): Promise<void> {
  expect((await call("POST", `/api/projects/${projectId}/trash`, cookie)).status).toBe(200);
  await env.DB.prepare("UPDATE projects SET deleted_at = ? WHERE id = ?").bind(new Date(Date.now() - 400 * 86_400_000).toISOString(), projectId).run();
  expect((await sweepStorage(env.DB, env.FILES, new Date())).purgedProjects).toBe(1);
}

describe("two uploads of one file", () => {
  it("store one object, which the second geometry names and its import job reads", async () => {
    const content = step("two uploads");
    const first = await upload(alice, await newProject(alice, "First"), content);
    const second = await upload(bob, await newProject(bob, "Second"), content);
    const [a, b] = [await geometryRow(first), await geometryRow(second)];
    expect(a?.sha256).toBe(b?.sha256);
    expect(a?.step_key).toBeNull();
    expect(b?.step_key).toBe(`owners/${aliceId}/geometries/${first}/model.step`);
    await onlyObjectsHolding(content, [`owners/${aliceId}/geometries/${first}/model.step`]);
    // Bob's import job reads the one object; what it writes stays in his own folder.
    const geometry = await env.DB.prepare("SELECT import_job_id FROM geometries WHERE id = ?").bind(second).first<{ import_job_id: string }>();
    const job = await getJob(env.DB, bobId, geometry?.import_job_id ?? "");
    if (job === null) throw new Error("no import job");
    const files = await jobFiles(env.DB, job);
    expect(files.find((f) => f.name === "model.step")?.key).toBe(`owners/${aliceId}/geometries/${first}/model.step`);
    for (const file of files.filter((f) => f.direction === "upload")) expect(file.key.startsWith(`owners/${bobId}/geometries/${second}/`)).toBe(true);
    // A third upload names the same object, however the second named it.
    const third = await upload(alice, await newProject(alice, "Third"), content);
    expect((await geometryRow(third))?.step_key).toBe(`owners/${aliceId}/geometries/${first}/model.step`);
    await onlyObjectsHolding(content, [`owners/${aliceId}/geometries/${first}/model.step`]);
    // Another file is stored on its own.
    const other = await upload(bob, await newProject(bob, "Other"), step("another file"));
    expect((await geometryRow(other))?.step_key).toBeNull();
  });

  it("answer the uploader alike, whether or not the server held the file (second read of M20.3e)", async () => {
    const content = step("answered alike");
    const answer = async (cookie: string) => {
      const project = await newProject(cookie, "Alike");
      const response = await call("POST", `/api/geometries?name=part.step&projectId=${project}`, cookie, undefined, content);
      expect(response.status).toBe(201);
      const { geometry } = (await response.json()) as { geometry: Record<string, unknown> };
      return { keys: Object.keys(geometry).sort(), geometry };
    };
    const held = await answer(alice);
    const matched = await answer(bob);
    expect(matched.keys).toEqual(held.keys);
    expect(JSON.stringify(matched.geometry)).not.toContain(aliceId);
    expect(JSON.stringify(matched.geometry)).not.toMatch(/owners\/|step_key|stepKey|filesAt/);
  });

  it("names no file of a project in the trash, which may soon lose its files", async () => {
    const content = step("in the trash");
    const project = await newProject(alice, "Trashed");
    const first = await upload(alice, project, content);
    expect((await call("POST", `/api/projects/${project}/trash`, alice)).status).toBe(200);
    const second = await upload(bob, await newProject(bob, "Fresh"), content);
    expect((await geometryRow(second))?.step_key).toBeNull();
    expect((await objectsHolding(content)).sort()).toEqual(
      [`owners/${aliceId}/geometries/${first}/model.step`, `owners/${bobId}/geometries/${second}/model.step`].sort(),
    );
  });
});

describe("removing one record", () => {
  it("keeps the file another record names, and the last record takes it", async () => {
    const content = step("kept for bob");
    const aliceProject = await newProject(alice, "Alice's");
    const first = await upload(alice, aliceProject, content);
    await env.FILES.put(`owners/${aliceId}/geometries/${first}/topology.json`, "alice's topology");
    const bobProject = await newProject(bob, "Bob's");
    const second = await upload(bob, bobProject, content);
    const key = `owners/${aliceId}/geometries/${first}/model.step`;
    await purge(alice, aliceProject);
    expect(await geometryRow(first)).toBeNull();
    // Alice's geometry is gone with what only it named; the STEP file bob's names stays.
    expect((await env.FILES.list({ prefix: `owners/${aliceId}/geometries/${first}/` })).objects.map((o) => o.key)).toEqual([key]);
    expect(await (await env.FILES.get(key))?.text()).toBe(content);
    // It counts for bob now, and no longer for alice; neither sees where it is stored.
    expect((await namedFiles(env.DB, env.FILES, bobId)).map((f) => f.key)).toContain(`geometries/${second}/model.step`);
    expect((await namedFiles(env.DB, env.FILES, aliceId)).some((f) => f.key.includes(first))).toBe(false);
    // Bob's purge takes it.
    await purge(bob, bobProject);
    expect(await env.FILES.head(key)).toBeNull();
    expect(await objectsHolding(content)).toEqual([]);
  });

  it("of a duplicate's original keeps the files the duplicate names, and the duplicate's own purge removes them", async () => {
    const original = await newProject(alice, "Bracket");
    const geometryId = await upload(alice, original, step("duplicated"));
    const own = `owners/${aliceId}/geometries/${geometryId}/`;
    await env.FILES.put(`${own}topology.json`, "bracket topology");
    await env.FILES.put(`${own}display.bin`, "bracket display");
    await env.FILES.put(`${own}preparations/job-1/model.brep`, "a preparation of the original's");
    // A simulation uses the geometry, so its files never change again and a duplicate names them.
    const spec: SimulationSpec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
    await env.DB.batch([
      env.DB.prepare("UPDATE geometries SET status = 'ready', confirmed_unit = 'mm', scaling = 0.001 WHERE id = ?").bind(geometryId),
      env.DB.prepare(
        `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
         VALUES (?, ?, ?, ?, ?, 'Static', 'linear_static', 1, ?)`,
      ).bind(crypto.randomUUID(), aliceId, aliceId, geometryId, original, JSON.stringify(spec)),
    ]);
    const duplicated = await call("POST", `/api/projects/${original}/duplicate`, alice);
    expect(duplicated.status).toBe(201);
    const copyProject = (await duplicated.json<{ project: { id: string } }>()).project.id;
    const copy = await env.DB.prepare("SELECT id FROM geometries WHERE project_id = ?").bind(copyProject).first<{ id: string }>();
    const copyId = copy?.id ?? "";
    expect(await geometryRow(copyId)).toMatchObject({ step_key: `${own}model.step`, files_at: own });
    expect((await env.FILES.list({ prefix: `owners/${aliceId}/geometries/${copyId}/` })).objects).toEqual([]);

    await purge(alice, original);
    // The files directly in the original's folder stay, as the copy names them; its preparation's go.
    expect((await env.FILES.list({ prefix: own })).objects.map((o) => o.key).sort()).toEqual(
      ["display.bin", "model.step", "topology.json"].map((name) => `${own}${name}`),
    );
    expect(await (await call("GET", `/api/geometries/${copyId}/topology`, alice)).text()).toBe("bracket topology");
    // Her storage counts them for the copy, by the copy's own keys, though no record of hers holds them now.
    const counted = new Map((await namedFiles(env.DB, env.FILES, aliceId)).map((file) => [file.key, file.bytes]));
    expect(counted.get(`geometries/${copyId}/topology.json`)).toBe("bracket topology".length);
    expect(counted.get(`geometries/${copyId}/model.step`)).toBe(step("duplicated").length);
    expect(counted.has(`geometries/${geometryId}/topology.json`)).toBe(false);
    await purge(alice, copyProject);
    expect((await env.FILES.list({ prefix: own })).objects).toEqual([]);
  });

  it("of a geometry that can still be imported again leaves a duplicate its own import result", async () => {
    const original = await newProject(alice, "Unused");
    const geometryId = await upload(alice, original, step("not used yet"));
    const own = `owners/${aliceId}/geometries/${geometryId}/`;
    await env.FILES.put(`${own}topology.json`, "unused topology");
    await env.FILES.put(`${own}display.bin`, "unused display");
    await env.DB.prepare("UPDATE geometries SET status = 'unconfirmed' WHERE id = ?").bind(geometryId).run();
    const duplicated = await call("POST", `/api/projects/${original}/duplicate`, alice);
    expect(duplicated.status).toBe(201);
    const copyProject = (await duplicated.json<{ project: { id: string } }>()).project.id;
    const copy = await env.DB.prepare("SELECT id FROM geometries WHERE project_id = ?").bind(copyProject).first<{ id: string }>();
    const copyId = copy?.id ?? "";
    // Only the STEP file, which never changes, is named; an import at another unit would write the other two again.
    expect(await geometryRow(copyId)).toMatchObject({ step_key: `${own}model.step`, files_at: null });
    expect((await env.FILES.list({ prefix: `owners/${aliceId}/geometries/${copyId}/` })).objects.map((o) => o.key).sort()).toEqual(
      ["display.bin", "topology.json"].map((name) => `owners/${aliceId}/geometries/${copyId}/${name}`),
    );
    await purge(alice, original);
    expect((await env.FILES.list({ prefix: own })).objects.map((o) => o.key)).toEqual([`${own}model.step`]);
    await purge(alice, copyProject);
    expect((await env.FILES.list({ prefix: own })).objects).toEqual([]);
  });
});

describe("raw solver output that two runs name", () => {
  it("goes only when neither run keeps it", async () => {
    const project = await newProject(alice, "Raw");
    const geometryId = await upload(alice, project, step("raw output"));
    const ids = { simulation: crypto.randomUUID(), mesh: crypto.randomUUID(), original: crypto.randomUUID(), copy: crypto.randomUUID() };
    const spec: SimulationSpec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
    const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const folder = `owners/${aliceId}/runs/${ids.original}/`;
    const run = (id: string, filesAt: string | null, finished: string) => {
      const job = crypto.randomUUID();
      return [
        env.DB.prepare("INSERT INTO jobs (id, owner_id, type, target_id, status) VALUES (?, ?, 'noop', ?, 'succeeded')").bind(job, aliceId, id),
        env.DB.prepare(
          `INSERT INTO runs (id, owner_id, simulation_id, mesh_id, spec, status, job_id, files, finished_at, files_at)
           VALUES (?, ?, ?, ?, ?, 'succeeded', ?, '["deck.inp","results.frd","results.dat"]', ?, ?)`,
        ).bind(id, aliceId, ids.simulation, ids.mesh, JSON.stringify(spec), job, finished, filesAt),
      ];
    };
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO simulations (id, owner_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
         VALUES (?, ?, ?, ?, 'Static', 'linear_static', 1, ?)`,
      ).bind(ids.simulation, aliceId, geometryId, project, JSON.stringify(spec)),
      env.DB.prepare(
        `INSERT INTO meshes (id, owner_id, geometry_id, size, element_order, status) VALUES (?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready')`,
      ).bind(ids.mesh, aliceId, geometryId),
      ...run(ids.original, null, old),
      ...run(ids.copy, folder, new Date().toISOString()),
    ]);
    await repairSpaces(env.DB);
    for (const name of ["deck.inp", "results.frd", "results.dat"]) await env.FILES.put(`${folder}${name}`, name);
    // The original's retention has passed; the copy still keeps the output, which stays.
    await sweepStorage(env.DB, env.FILES, new Date());
    const removed = async (id: string) => (await env.DB.prepare("SELECT raw_removed_at FROM runs WHERE id = ?").bind(id).first<{ raw_removed_at: string | null }>())?.raw_removed_at;
    expect(await removed(ids.original)).not.toBeNull();
    expect(await removed(ids.copy)).toBeNull();
    expect(await env.FILES.head(`${folder}results.frd`)).not.toBeNull();
    // Each user's storage counts the output only for the run that keeps it.
    const named = (await namedFiles(env.DB, env.FILES, aliceId)).map((f) => f.key);
    expect(named).toContain(`runs/${ids.copy}/results.frd`);
    expect(named).not.toContain(`runs/${ids.original}/results.frd`);
    expect(named).toContain(`runs/${ids.original}/deck.inp`);
    // Once the copy's retention has passed too, it goes; the solver input stays.
    await env.DB.prepare("UPDATE runs SET finished_at = ? WHERE id = ?").bind(old, ids.copy).run();
    await sweepStorage(env.DB, env.FILES, new Date());
    expect(await removed(ids.copy)).not.toBeNull();
    expect(await env.FILES.head(`${folder}results.frd`)).toBeNull();
    expect(await env.FILES.head(`${folder}results.dat`)).toBeNull();
    expect(await env.FILES.head(`${folder}deck.inp`)).not.toBeNull();
  });
});

/**
 * A run in one project and a copy of it, in another, that names its folder, each with a simulation
 * of its own; the files in the original's folder are written. Returns the ids and the folder.
 */
async function runAndCopy(marker: string, original: { finished: string; pinned: number }, copy: { finished: string; pinned: number }) {
  const projects = { original: await newProject(alice, `${marker} original`), copy: await newProject(alice, `${marker} copy`) };
  const geometries = { original: await upload(alice, projects.original, step(`${marker} original`)), copy: await upload(alice, projects.copy, step(`${marker} copy`)) };
  const ids = { original: crypto.randomUUID(), copy: crypto.randomUUID(), mesh: crypto.randomUUID() };
  const folder = `owners/${aliceId}/runs/${ids.original}/`;
  const spec = (geometryId: string): SimulationSpec => ({ ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId });
  const statements = [
    env.DB.prepare(
      `INSERT INTO meshes (id, owner_id, geometry_id, size, element_order, status) VALUES (?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready')`,
    ).bind(ids.mesh, aliceId, geometries.original),
  ];
  for (const [which, given] of [["original", original], ["copy", copy]] as const) {
    const simulation = crypto.randomUUID();
    const job = crypto.randomUUID();
    statements.push(
      env.DB.prepare(
        `INSERT INTO simulations (id, owner_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
         VALUES (?, ?, ?, ?, 'Static', 'linear_static', 1, ?)`,
      ).bind(simulation, aliceId, geometries[which], projects[which], JSON.stringify(spec(geometries[which]))),
      env.DB.prepare("INSERT INTO jobs (id, owner_id, type, target_id, status) VALUES (?, ?, 'noop', ?, 'succeeded')").bind(job, aliceId, ids[which]),
      env.DB.prepare(
        `INSERT INTO runs (id, owner_id, simulation_id, mesh_id, spec, status, job_id, files, finished_at, files_at, pinned)
         VALUES (?, ?, ?, ?, ?, 'succeeded', ?, '["deck.inp","results.frd","results.dat"]', ?, ?, ?)`,
      ).bind(ids[which], aliceId, simulation, ids.mesh, JSON.stringify(spec(geometries[which])), job, given.finished, which === "copy" ? folder : null, given.pinned),
    );
  }
  await env.DB.batch(statements);
  await repairSpaces(env.DB);
  for (const name of ["deck.inp", "results.frd", "results.dat"]) await env.FILES.put(`${folder}${name}`, name);
  return { projects, ids, folder };
}

describe("a copy's run, purged", () => {
  const old = () => new Date(Date.now() - 400 * 86_400_000).toISOString();
  const now = () => new Date().toISOString();

  it("takes the original's raw output with it when it alone kept it (second read of M20.3e)", async () => {
    // The copy is pinned, so the sweep marks only the original's output removed, and the copy keeps it.
    const { projects, folder } = await runAndCopy("pinned copy", { finished: old(), pinned: 0 }, { finished: now(), pinned: 1 });
    await sweepStorage(env.DB, env.FILES, new Date());
    expect(await env.FILES.head(`${folder}results.frd`)).not.toBeNull();
    await purge(alice, projects.copy);
    // Nobody keeps it now: it goes, and the original's own solver input stays.
    expect(await env.FILES.head(`${folder}results.frd`)).toBeNull();
    expect(await env.FILES.head(`${folder}results.dat`)).toBeNull();
    expect(await env.FILES.head(`${folder}deck.inp`)).not.toBeNull();
  });

  it("leaves raw output the original still keeps", async () => {
    const { projects, ids, folder } = await runAndCopy("kept original", { finished: now(), pinned: 1 }, { finished: now(), pinned: 1 });
    await purge(alice, projects.copy);
    for (const name of ["deck.inp", "results.frd", "results.dat"]) expect(await env.FILES.head(`${folder}${name}`), name).not.toBeNull();
    expect((await namedFiles(env.DB, env.FILES, aliceId)).map((f) => f.key)).toContain(`runs/${ids.original}/results.frd`);
  });
});

describe("the names a copy writes", () => {
  it("are, in SQL, what the key functions give for the same row", async () => {
    const rows: Array<{ table: string; sql: string; row: Record<string, string | null>; expected: string | null }> = [];
    const g = { id: "g-1", space_id: "s-1", step_key: null, files_at: null };
    const gNamed = { id: "g-2", space_id: "s-1", step_key: "owners/s-2/geometries/g-9/model.step", files_at: "owners/s-2/geometries/g-9/" };
    for (const row of [g, gNamed]) {
      const files = { id: row.id, spaceId: row.space_id, stepKey: row.step_key, filesAt: row.files_at };
      rows.push({ table: "g", sql: NAMED_SQL.step("t"), row, expected: geometryFileKey(files, "model.step") });
      rows.push({ table: "g", sql: `${NAMED_SQL.geometry("t")} || 'topology.json'`, row, expected: geometryFileKey(files, "topology.json") });
    }
    for (const row of [
      { id: "p-1", space_id: "s-1", geometry_id: "g-1", folder: "preparations/j-1", files_at: null },
      { id: "p-2", space_id: "s-1", geometry_id: "g-1", folder: "preparations/j-1", files_at: "owners/s-2/geometries/g-9/preparations/j-0/" },
      { id: "p-3", space_id: "s-1", geometry_id: "g-1", folder: null, files_at: null },
    ]) {
      rows.push({
        table: "p",
        sql: NAMED_SQL.preparation("t"),
        row,
        expected: row.folder === null ? null : preparationFolderKey({ id: row.geometry_id, spaceId: row.space_id }, { folder: row.folder, filesAt: row.files_at }),
      });
    }
    for (const row of [
      { id: "m-1", space_id: "s-1", files_at: null },
      { id: "m-2", space_id: "s-1", files_at: "owners/s-2/meshes/m-9/" },
    ]) {
      rows.push({ table: "m", sql: `${NAMED_SQL.mesh("t")} || 'mesh.bin'`, row, expected: meshFileKey({ id: row.id, spaceId: row.space_id, filesAt: row.files_at }, "mesh.bin") });
      rows.push({ table: "r", sql: `${NAMED_SQL.run("t")} || 'fields.bin'`, row, expected: runFileKey({ id: row.id, spaceId: row.space_id, filesAt: row.files_at }, "fields.bin") });
    }
    for (const row of [
      { id: "pr-1", space_id: "s-1", thumbnail_at: null, thumbnail_key: null },
      { id: "pr-2", space_id: "s-1", thumbnail_at: "2026-12-12T00:00:00.000Z", thumbnail_key: null },
      { id: "pr-3", space_id: "s-1", thumbnail_at: "2026-12-12T00:00:00.000Z", thumbnail_key: "owners/s-2/projects/pr-9/thumbnail-x.png" },
    ]) {
      rows.push({
        table: "pr",
        sql: NAMED_SQL.thumbnail("t"),
        row,
        expected: thumbnailFileKey({ id: row.id, spaceId: row.space_id, thumbnailAt: row.thumbnail_at, thumbnailKey: row.thumbnail_key }),
      });
    }
    for (const { sql, row, expected } of rows) {
      const columns = Object.keys(row);
      const select = `SELECT ${sql} AS named FROM (SELECT ${columns.map((c, i) => `?${i + 1} AS ${c}`).join(", ")}) t`;
      const found = await env.DB.prepare(select).bind(...columns.map((c) => row[c] ?? null)).first<{ named: string | null }>();
      expect(found?.named ?? null, `${sql} ${JSON.stringify(row)}`).toBe(expected);
    }
  });
});

describe("a user's storage", () => {
  it("is what their records name, shown by keys of their own folder only", async () => {
    const content = step("counted twice");
    const first = await upload(alice, await newProject(alice, "Counted"), content);
    const second = await upload(bob, await newProject(bob, "Counted too"), content);
    const storage = async (cookie: string) => {
      const body = validateStorageResponse(await (await call("GET", "/api/storage", cookie)).json());
      if (!body.ok) throw new Error(body.errors.join(" "));
      return body.value.storage;
    };
    const geometryBytes = (answer: Awaited<ReturnType<typeof storage>>) => answer.parts.find((part) => part.kind === "geometry")?.bytes ?? 0;
    // The file counts for each user whose record names it, as their own copy would have.
    expect(geometryBytes(await storage(bob))).toBeGreaterThanOrEqual(content.length);
    const bobs = await namedFiles(env.DB, env.FILES, bobId);
    expect(bobs.find((f) => f.key === `geometries/${second}/model.step`)?.bytes).toBe(content.length);
    for (const file of bobs) expect(file.key.startsWith("owners/") || file.key.includes(aliceId), file.key).toBe(false);
    expect((await namedFiles(env.DB, env.FILES, aliceId)).find((f) => f.key === `geometries/${first}/model.step`)?.bytes).toBe(content.length);
    // The data download lists the same, and no record's storage columns.
    const exported = await call("GET", "/api/profile/export", bob);
    expect(exported.status).toBe(200);
    const text = await exported.text();
    expect(text).toContain(`geometries/${second}/model.step`);
    expect(text).not.toContain(aliceId);
    expect(text).not.toMatch(/step_key|files_at|thumbnail_key/);
  });
});

// Migration 0055 on a database filled as the workbench leaves one (spacesSeed.ts), on the second
// database binding, which no route uses. Only the workbench's own tables are compared, so a
// server's own tables in the same database do not fail it.

type Row = Record<string, unknown>;
const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The statements of an SQL file: comment lines dropped, split at the semicolons. */
function script(name: string): string[] {
  const text = SCRIPTS[`../scripts/${name}`];
  if (text === undefined) throw new Error(`apps/api/scripts/${name} is missing.`);
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

async function all(db: D1Database, sql: string): Promise<Row[]> {
  return (await db.prepare(sql).all<Row>()).results;
}

/** The migrations up to and including the one whose name starts with `number`. */
function through(number: string): typeof env.TEST_MIGRATIONS {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (index < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return env.TEST_MIGRATIONS.slice(0, index + 1);
}

const TOUCHED = ["geometries", "preparations", "meshes", "runs", "projects"];

/** The tables the migration changes: their SQL, columns, indexes and rows. */
async function snapshot(db: D1Database): Promise<Record<string, unknown>> {
  const found: Record<string, unknown> = {};
  for (const table of TOUCHED) {
    found[`${table} sql`] = await all(db, `SELECT type, name, sql FROM sqlite_master WHERE tbl_name = '${table}' ORDER BY type, name`);
    found[`${table} columns`] = await all(db, `PRAGMA table_info(${table})`);
    found[`${table} rows`] = await all(db, `SELECT * FROM ${table} ORDER BY rowid`);
  }
  return found;
}

describe("migration 0055 (ADR-227)", () => {
  const db = () => env.MIGRATION_DB;
  let before: Record<string, unknown>;

  beforeAll(async () => {
    // Seeded before migration 0050, which gives the seeded geometries their first preparations.
    await applyD1Migrations(db(), through("0049"));
    const statements = seedUsers(4).statements;
    for (let start = 0; start < statements.length; start += 100) {
      await db().batch(statements.slice(start, start + 100).map((sql) => db().prepare(sql)));
    }
    for (const sql of script("0042-spaces-repair.sql")) await db().prepare(sql).run();
    await applyD1Migrations(db(), through("0052"));
    // The scheduled tick gives the seeded simulations their geometries' first preparations.
    await repairPreparations(db());
    // Every migration before this one, whose state the undo script must give back.
    await applyD1Migrations(
      db(),
      env.TEST_MIGRATIONS.filter((m) => m.name < "0055_"),
    );
    before = await snapshot(db());
    await applyD1Migrations(db(), through("0055"));
  });

  it("adds six empty columns and changes no row", async () => {
    const after = await snapshot(db());
    for (const table of TOUCHED) {
      const added = table === "geometries" ? ["step_key", "files_at"] : table === "projects" ? ["thumbnail_key"] : ["files_at"];
      const rows = after[`${table} rows`] as Row[];
      expect(rows.length, table).toBeGreaterThan(0);
      for (const row of rows) for (const column of added) expect(row[column], `${table}.${column}`).toBeNull();
      expect(rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => !added.includes(name)))), table).toEqual(before[`${table} rows`]);
    }
  });

  it("is not taken out while a record names another's files, and nothing changes", async () => {
    const named = await snapshot(db());
    await db().prepare("UPDATE runs SET files_at = 'owners/x/runs/y/' WHERE rowid = (SELECT MIN(rowid) FROM runs)").run();
    const held = await snapshot(db());
    await expect(db().batch(script("0055-files-stored-once-undo.sql").map((sql) => db().prepare(sql)))).rejects.toThrow(/CHECK constraint failed/);
    expect(await snapshot(db())).toEqual(held);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0055_files_stored_once.sql'")).toHaveLength(1);
    await db().prepare("UPDATE runs SET files_at = NULL").run();
    expect(await snapshot(db())).toEqual(named);
  });

  it("is taken out by its undo script otherwise, leaving the tables as the migrations before it left them", async () => {
    await db().batch(script("0055-files-stored-once-undo.sql").map((sql) => db().prepare(sql)));
    expect(await snapshot(db())).toEqual(before);
    expect(await all(db(), "SELECT name FROM sqlite_master WHERE name = 'undo_0055_check'")).toEqual([]);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0055_files_stored_once.sql'")).toEqual([]);
  });
});
