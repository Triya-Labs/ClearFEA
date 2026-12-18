// SPDX-License-Identifier: AGPL-3.0-or-later
// Prepare jobs and the preparations history (M20.3c, SPEC 3.8 rules 4 and 8, 17.4, 10.7; ADR-224).
// Migration 0052 is tried on a database filled as the workbench leaves one (spacesSeed.ts), with
// jobs of every other type and state, their logs and tries, and events that name them: the jobs
// table is rebuilt with `prepare` among its types and every row of every table must stay as it
// was; the undo script takes it out again. Then, through the API: previewing and applying a
// recipe each queue a prepare job that draws no solver time; an applied recipe makes a new
// preparation with its own files, numbered after the others and made current; any preparation can
// be made current again; a recipe is refused by name before anything is queued; and each route
// answers only the geometry's owner.
//
// Only the migrations before 0052 are applied to the database of the migration's checks before
// the snapshot, and only the workbench's own tables are compared: a later migration, or a
// server's own tables in the same database, does not fail them.
import type { ClaimResponse, HealingOptions, ImportResult, PreparationListResponse, PrepareJobResponse, PrepareResult } from "@clearfea/spec";
import { validateClaimResponse, validatePreparationListResponse, validatePrepareJobResponse } from "@clearfea/spec";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { duplicateProject } from "../src/db/duplicate";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const MIGRATIONS = import.meta.glob("../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The statements of an SQL file without triggers: comment lines dropped, split at the semicolons. */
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

async function all<T = Row>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...values).all<T>()).results;
}

async function run(db: D1Database, statements: string[]): Promise<void> {
  for (let start = 0; start < statements.length; start += 100) {
    await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
  }
}

/** The migrations up to and including the one whose name starts with `number`. */
function through(number: string): typeof env.TEST_MIGRATIONS {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (index < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return env.TEST_MIGRATIONS.slice(0, index + 1);
}

/** What the database keeps for itself and for its migrations. */
const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";

/** The tables, indexes and triggers the workbench's own migrations up to 0052 make, so that a server's own are left out. */
const WORKBENCH_OBJECTS: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  const made = /\bCREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)/gi;
  const renamed = /\bRENAME\s+TO\s+["`[]?(\w+)/gi;
  for (const [path, text] of Object.entries(MIGRATIONS)) {
    if ((path.split("/").pop() ?? "") > "0052_~") continue;
    const sql = text.replace(/--.*$/gm, "");
    for (const match of [...sql.matchAll(made), ...sql.matchAll(renamed)]) names.add((match[1] ?? "").toLowerCase());
  }
  return names;
})();

async function tables(db: D1Database): Promise<string[]> {
  const found = await all<{ name: string }>(db, `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`);
  return found.map((t) => t.name).filter((name) => WORKBENCH_OBJECTS.has(name.toLowerCase()));
}

/** Every row of every table of the workbench, whole, in the order of its key. */
async function everyRow(db: D1Database): Promise<Map<string, Row[]>> {
  const rows = new Map<string, Row[]>();
  // The jobs table is rebuilt, so its rows are compared in the order of their ids, not of storage.
  for (const table of await tables(db)) rows.set(table, await all(db, `SELECT * FROM ${table} ORDER BY ${table === "jobs" ? "id" : "rowid"}`));
  return rows;
}

/** Every table, index and trigger of the workbench by type and name, with its SQL, and each table's columns and foreign keys. */
async function schemaOf(db: D1Database): Promise<{ objects: Map<string, string>; columns: Map<string, Row[]>; keys: Map<string, Row[]> }> {
  const found = await all<{ type: string; name: string; sql: string | null }>(db, `SELECT type, name, sql FROM sqlite_master WHERE ${INTERNAL}`);
  const objects = new Map(found.filter((o) => WORKBENCH_OBJECTS.has(o.name.toLowerCase())).map((o) => [`${o.type} ${o.name}`, o.sql ?? ""]));
  const columns = new Map<string, Row[]>();
  const keys = new Map<string, Row[]>();
  for (const table of await tables(db)) {
    columns.set(table, await all(db, `PRAGMA table_info(${table})`));
    keys.set(table, await all(db, `PRAGMA foreign_key_list(${table})`));
  }
  return { objects, columns, keys };
}

/** Each table's number of rows, for the table in the pull request. */
async function counts(db: D1Database): Promise<Record<string, number>> {
  const counted: Record<string, number> = {};
  for (const table of await tables(db)) counted[table] = (await all<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0;
  return counted;
}

/** Leaves out the named columns of each row. */
const without = (rows: Row[], ...names: string[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => !names.includes(name))));

/** The columns the migration adds, by table. */
const NEW_COLUMNS: Record<string, string> = { geometries: "current_preparation_id", preparations: "folder" };

const ADDED = ["index preparations_job_id", "trigger geometries_current_preparation", "trigger preparations_never_replaced"];

describe("migration 0052, prepare jobs (ADR-224)", () => {
  const db = () => env.MIGRATION_DB;
  let rowsBefore: Map<string, Row[]>;
  let schemaBefore: Awaited<ReturnType<typeof schemaOf>>;
  let countsBefore: Record<string, number>;
  let countsAfter: Record<string, number>;
  let rowsAfter: Map<string, Row[]>;

  const refused = async (message: RegExp, sql: string, ...values: unknown[]) => {
    await expect(
      db()
        .prepare(sql)
        .bind(...values)
        .run(),
      sql,
    ).rejects.toThrow(message);
  };

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0049"));
    // Six users as the workbench leaves them, in their spaces, and two whose records earlier code
    // wrote without a space; then every migration before this one, which gives them preparations.
    await run(db(), seedUsers(6).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await run(db(), seedUsers(2, "old").statements);
    await applyD1Migrations(
      db(),
      env.TEST_MIGRATIONS.filter((m) => m.name < "0052_"),
    );
    rowsBefore = await everyRow(db());
    schemaBefore = await schemaOf(db());
    countsBefore = await counts(db());
    await applyD1Migrations(db(), through("0052"));
    rowsAfter = await everyRow(db());
    countsAfter = await counts(db());
    // The row counts before and after, for the pull request.
    console.log(
      ["| Table | Rows before | Rows after |", "| --- | ---: | ---: |"]
        .concat(Object.keys(countsAfter).map((table) => `| ${table} | ${countsBefore[table] ?? "(none)"} | ${countsAfter[table]} |`))
        .join("\n"),
    );
  });

  it("is tried on jobs of every other type and state, with their logs, tries and events, some without a space", () => {
    const jobs = rowsBefore.get("jobs") ?? [];
    expect(new Set(jobs.map((j) => j.type))).toEqual(new Set(["noop", "import", "mesh", "solve", "report"]));
    expect(new Set(jobs.map((j) => j.status))).toEqual(new Set(["queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"]));
    expect(jobs.some((j) => j.space_id === null)).toBe(true);
    expect((rowsBefore.get("job_logs") ?? []).length).toBeGreaterThan(0);
    expect((rowsBefore.get("job_stats") ?? []).length).toBeGreaterThan(0);
    expect((rowsBefore.get("events") ?? []).some((e) => e.job_id !== null)).toBe(true);
    expect((rowsBefore.get("ledger_entries") ?? []).some((e) => e.job_id !== null)).toBe(true);
    expect((rowsBefore.get("preparations") ?? []).length).toBeGreaterThan(0);
  });

  it("changes no row: every job, log, try and event that names a job is kept exactly, and the new columns are empty", () => {
    expect([...rowsAfter.keys()].sort()).toEqual([...rowsBefore.keys()].sort());
    for (const [table, before] of rowsBefore) {
      const after = rowsAfter.get(table) ?? [];
      const added = NEW_COLUMNS[table];
      if (added === undefined) {
        expect(after, table).toEqual(before);
        continue;
      }
      expect(without(after, added), table).toEqual(before);
      for (const row of after) expect(row[added], `${table} ${row.id}`).toBeNull();
    }
    for (const table of Object.keys(countsBefore)) expect(countsAfter[table], table).toBe(countsBefore[table]);
  });

  it("rebuilds the jobs table with the same columns, keys and indexes, prepare among its types, and adds two columns, an index and two rules", async () => {
    const after = await schemaOf(db());
    for (const [name, sql] of schemaBefore.objects) {
      if (name === "table jobs") continue;
      const added = NEW_COLUMNS[name.replace(/^table /, "")];
      // SQLite keeps an added column in the table's own text.
      const kept = added === undefined ? sql : `${sql.slice(0, -1)}, ${added} TEXT)`;
      expect(after.objects.get(name), name).toBe(kept);
    }
    expect([...after.objects.keys()].filter((name) => !schemaBefore.objects.has(name)).sort()).toEqual([...ADDED].sort());
    expect(schemaBefore.objects.get("table jobs")).not.toContain("'prepare'");
    expect(after.objects.get("table jobs")).toContain("'prepare'");
    for (const [table, columns] of schemaBefore.columns) {
      const now = after.columns.get(table) ?? [];
      const added = NEW_COLUMNS[table];
      if (added === undefined) expect(now, table).toEqual(columns);
      else {
        expect(now.slice(0, columns.length), table).toEqual(columns);
        expect(now.slice(columns.length), table).toMatchObject([{ name: added, type: "TEXT", notnull: 0, dflt_value: null }]);
      }
    }
    // Every foreign key, the jobs table's own and every other table's on it, as it was.
    expect(after.keys).toEqual(schemaBefore.keys);
    expect(await all(db(), "PRAGMA foreign_key_check")).toEqual([]);
  });

  describe("from the migration on", () => {
    // u01's ready geometry g1 and its first preparation; u02's geometry g1.
    const g1 = "u01-g1";
    const first = async (geometryId: string) =>
      (await all<{ id: string }>(db(), "SELECT id FROM preparations WHERE geometry_id = ? AND number = 1", geometryId))[0]?.id ?? "";

    it("takes a prepare job and still refuses a type it does not know", async () => {
      await db()
        .prepare("INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params) VALUES ('u01-prep', 'u01', 'u01', 'prepare', ?, 'succeeded', '{}')")
        .bind(g1)
        .run();
      await refused(/CHECK constraint failed/, "INSERT INTO jobs (id, owner_id, space_id, type) VALUES ('u01-x', 'u01', 'u01', 'heal')");
    });

    it("refuses a preparation that reuses another's id or number, even through INSERT OR REPLACE", async () => {
      const id = await first(g1);
      await refused(
        /a preparation is never written over/,
        "INSERT OR REPLACE INTO preparations (id, owner_id, space_id, geometry_id, number) VALUES (?, 'u01', 'u01', ?, 1)",
        id,
        g1,
      );
      await refused(/a preparation is never written over/, "INSERT INTO preparations (id, owner_id, space_id, geometry_id, number) VALUES ('x2', 'u01', 'u01', ?, 1)", g1);
      await db()
        .prepare(
          "INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, folder) VALUES ('u01-p2', 'u01', 'u01', ?, 2, '{\"version\":1,\"steps\":[]}', 'u01-prep', 'preparations/u01-prep')",
        )
        .bind(g1)
        .run();
    });

    it("holds a geometry's current preparation to one of its own that a recipe made", async () => {
      await refused(/current preparation must be one of its own/, "UPDATE geometries SET current_preparation_id = ? WHERE id = ?", await first(g1), g1);
      await refused(/current preparation must be one of its own/, "UPDATE geometries SET current_preparation_id = 'u01-p2' WHERE id = 'u02-g1'");
      await refused(/current preparation must be one of its own/, "UPDATE geometries SET current_preparation_id = 'nobody' WHERE id = ?", g1);
      const made = await db().prepare("UPDATE geometries SET current_preparation_id = 'u01-p2' WHERE id = ?").bind(g1).run();
      expect(made.meta.changes).toBe(1);
      expect(await all(db(), "PRAGMA foreign_key_check")).toEqual([]);
    });
  });

  it("is taken out by its undo script, with every prepare job and preparation a recipe made, leaving every other row as it was", async () => {
    await run(db(), script("0052-prepare-jobs-undo.sql"));
    const schema = await schemaOf(db());
    expect([...schema.objects.keys()].sort()).toEqual([...schemaBefore.objects.keys()].sort());
    for (const [name, sql] of schemaBefore.objects) if (name !== "table jobs") expect(schema.objects.get(name), name).toBe(sql);
    expect(schema.columns).toEqual(schemaBefore.columns);
    expect(schema.keys).toEqual(schemaBefore.keys);
    expect(schema.objects.get("table jobs")).not.toContain("'prepare'");
    const after = await everyRow(db());
    expect([...after.keys()].sort()).toEqual([...rowsBefore.keys()].sort());
    for (const [table, kept] of after) expect(kept, table).toEqual(rowsBefore.get(table));
    expect(await all(db(), "PRAGMA foreign_key_check")).toEqual([]);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0052_prepare_jobs.sql'")).toEqual([]);
  });
});

// From here on: the test database with every migration, through the API.

const TOKEN = "test-worker-token";
const STEP = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";

function call(
  method: string,
  path: string,
  options: { json?: unknown; raw?: BodyInit; type?: string; cookie?: string; token?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.type) headers["Content-Type"] = options.type;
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

async function json<T>(response: Response, status = 200): Promise<T> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as T;
}

function importResult(bodies: number, faces: number): ImportResult {
  return {
    unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    bodies,
    faces,
    size: 0.113,
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    displayTriangles: 1200,
  };
}

/** A topology file of the result's bodies and faces, as the worker writes it, with the healing options the import took. */
function topology(result: ImportResult, healing: HealingOptions | null): string {
  const faces = Array.from({ length: result.faces }, (_, i) => ({
    tag: i + 1,
    type: "plane",
    gmshType: "Plane",
    area: 0.001,
    centroid: [0, 0, 0],
    bbox: result.bbox,
    bodies: [1],
  }));
  const bodies = [{ tag: 1, volume: 1e-4, faces: faces.map((face) => face.tag) }];
  return JSON.stringify({
    version: 1,
    size: result.size,
    bbox: result.bbox,
    unit: result.unit,
    scaling: result.scaling,
    software: { gmsh: "4.15.2", occt: "7.8.1" },
    bodies,
    faces,
    ...(healing !== null && { healing: { options: healing } }),
  });
}

async function claim(type: "import" | "prepare"): Promise<ClaimResponse["job"]> {
  const body = validateClaimResponse(await json(await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: [type] }, token: TOKEN })));
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

async function put(url: string, content: string): Promise<void> {
  const at = new URL(url);
  const answer = await call("PUT", at.pathname + at.search, { raw: content, type: "application/octet-stream", token: TOKEN });
  expect(answer.status).toBe(200);
}

/** Plays the worker: claims the queued import and reports it succeeded. */
async function finishImport(result: ImportResult, healing: HealingOptions | null = null): Promise<string> {
  const job = await claim("import");
  for (const transfer of job.transfers) {
    if (transfer.direction === "upload") await put(transfer.url, transfer.name === "topology.json" ? topology(result, healing) : "display");
  }
  await json(await call("POST", `/internal/jobs/${job.id}/complete`, { json: { workerId: "w1", metering: { billableMs: 2500 }, status: "succeeded", result }, token: TOKEN }));
  return job.id;
}

function prepareResult(preview: boolean, bodies = 2, faces = 12): PrepareResult {
  return {
    preview,
    scaling: 1,
    bodies,
    faces,
    edges: 24,
    size: 0.113,
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    ...(!preview && { displayTriangles: 900 }),
    steps: [],
  };
}

/** The step that leaves the file's loose faces out (M20.22, ADR-243). */
const LEAVE_LOOSE_STEP = { id: "leave-loose-faces-1", kind: "leave_loose_faces" };

/** What the worker uploads for an applied recipe, by file. */
const PREPARED: Record<string, string> = { "topology.json": '{"prepared":true}', "display.bin": "prepared display", "model.brep": "DBRep_DrawableShape" };

/** Plays the worker: claims the queued prepare job, uploads what it is given to upload and reports the outcome. */
async function finishPrepare(outcome: Record<string, unknown>): Promise<ClaimResponse["job"]> {
  const job = await claim("prepare");
  for (const transfer of job.transfers) if (transfer.direction === "upload") await put(transfer.url, PREPARED[transfer.name] ?? "");
  await json(await call("POST", `/internal/jobs/${job.id}/complete`, { json: { workerId: "w1", metering: { billableMs: 4200 }, ...outcome }, token: TOKEN }));
  return job;
}

/** A recipe that splits the one body in two at the middle (SPEC 3.3). */
const SPLIT = {
  version: 1,
  steps: [
    {
      id: "split-1",
      kind: "split",
      body: { tag: 1, fingerprint: { centre: [0.05, 0.025, 0.01], size: 1e-4, type: "solid" } },
      point: [0.05, 0, 0],
      normal: [1, 0, 0],
      keep: "both",
    },
  ],
};

const jobCount = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>())?.n ?? 0;

function list(body: unknown): PreparationListResponse {
  const checked = validatePreparationListResponse(body);
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

function answer(body: unknown): PrepareJobResponse {
  const checked = validatePrepareJobResponse(body);
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

describe("prepare jobs and the preparations history, through the API", () => {
  let alice = "";
  let bob = "";
  let aliceId = "";

  beforeAll(async () => {
    await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
    alice = await signIn("alice", "alice-local");
    bob = await signIn("bob", "bob-local");
    aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
  });

  /** One of alice's geometries, imported (with these healing options) and its unit confirmed. */
  async function ready(healing: HealingOptions | null = null, projectId?: string): Promise<string> {
    const into = projectId === undefined ? "" : `&projectId=${projectId}`;
    const uploaded = await json<{ geometry: { id: string } }>(
      await call("POST", `/api/geometries?name=bracket.step${into}`, { raw: STEP, type: "application/octet-stream", cookie: alice }),
      201,
    );
    await finishImport(importResult(1, 6), healing);
    const confirmed = await json<{ geometry: { status: string } }>(await call("POST", `/api/geometries/${uploaded.geometry.id}/unit`, { json: { unit: "mm" }, cookie: alice }));
    expect(confirmed.geometry.status).toBe("ready");
    return uploaded.geometry.id;
  }

  const preview = (geometryId: string, recipe: unknown = SPLIT, cookie = alice) =>
    call("POST", `/api/geometries/${geometryId}/preparations/preview`, { json: { recipe }, cookie });
  const apply = (geometryId: string, recipe: unknown = SPLIT, cookie = alice) => call("POST", `/api/geometries/${geometryId}/preparations`, { json: { recipe }, cookie });
  const history = async (geometryId: string, cookie = alice) => list(await json(await call("GET", `/api/geometries/${geometryId}/preparations`, { cookie })));
  const ledgerOf = (jobId: string) => env.DB.prepare("SELECT * FROM ledger_entries WHERE job_id = ?").bind(jobId).all();

  /** Applies the recipe and plays the worker through it: the preparation it made. */
  async function applied(geometryId: string, recipe: unknown = SPLIT, bodies = 2): Promise<string> {
    const queued = answer(await json(await apply(geometryId, recipe), 201));
    await finishPrepare({ status: "succeeded", result: prepareResult(false, bodies) });
    const done = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${queued.job.id}`, { cookie: alice })));
    expect(done.preparationId).not.toBeNull();
    return done.preparationId ?? "";
  }

  it("previews a recipe as a prepare job in the light lane, which reads the uploaded file, writes nothing and draws no solver time", async () => {
    const geometryId = await ready();
    const queued = answer(await json(await preview(geometryId), 201));
    expect(queued).toMatchObject({ preview: true, result: null, preparationId: null, job: { type: "prepare", status: "queued" } });
    const row = await env.DB.prepare("SELECT type, target_id, params, machine_size FROM jobs WHERE id = ?").bind(queued.job.id).first<Row>();
    expect(row).toEqual({ type: "prepare", target_id: geometryId, params: JSON.stringify({ confirmedUnit: "mm", recipe: SPLIT, preview: true }), machine_size: null });

    const job = await claim("prepare");
    expect(job.id).toBe(queued.job.id);
    expect(job.params).toEqual({ confirmedUnit: "mm", recipe: SPLIT, preview: true });
    // The file, and the import's own topology.json, which says how the import read it (M20.26).
    expect(job.transfers.map((t) => [t.name, t.direction])).toEqual([
      ["model.step", "download"],
      ["import.json", "download"],
    ]);
    const imported = new URL(job.transfers.find((t) => t.name === "import.json")?.url ?? "");
    const read = await json<{ faces: unknown[] }>(await call("GET", imported.pathname + imported.search, { token: TOKEN }));
    expect(read.faces).toHaveLength(6);
    await json(
      await call("POST", `/internal/jobs/${job.id}/complete`, {
        json: { workerId: "w1", metering: { billableMs: 4200 }, status: "succeeded", result: prepareResult(true) },
        token: TOKEN,
      }),
    );

    const done = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${job.id}`, { cookie: alice })));
    expect(done).toMatchObject({ preview: true, preparationId: null, result: prepareResult(true), job: { status: "succeeded" } });
    expect((await history(geometryId)).preparations.map((p) => p.number)).toEqual([1]);
    expect((await ledgerOf(job.id)).results).toEqual([]);
    expect(await env.DB.prepare("SELECT billed_seconds FROM jobs WHERE id = ?").bind(job.id).first()).toEqual({ billed_seconds: null });
  });

  it("applies a recipe: a preparation numbered after the others, with its recipe and its own files, made current; no solver time is drawn", async () => {
    const geometryId = await ready();
    const before = await history(geometryId);
    expect(before.preparations).toHaveLength(1);
    expect(before.currentPreparationId).toBe(before.preparations[0]?.id);

    const queued = answer(await json(await apply(geometryId), 201));
    expect(queued).toMatchObject({ preview: false, preparationId: null });
    const job = await finishPrepare({ status: "succeeded", result: prepareResult(false) });
    // It maps the first preparation, which the geometry's new simulations are set up on, to the new one (M20.3d).
    expect(job.params).toMatchObject({ sources: [{ preparationId: before.preparations[0]?.id, folder: null }] });
    expect(job.transfers.map((t) => [t.name, t.direction])).toEqual([
      ["model.step", "download"],
      ["import.json", "download"],
      ["source-0.json", "download"],
      ["topology.json", "upload"],
      ["display.bin", "upload"],
      ["model.brep", "upload"],
      ["mapping-0.json", "upload"],
    ]);
    const done = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${job.id}`, { cookie: alice })));
    expect(done.job.status).toBe("succeeded");
    expect((await ledgerOf(job.id)).results).toEqual([]);

    const after = await history(geometryId);
    const [firstOne, second] = after.preparations;
    expect(after.currentPreparationId).toBe(second?.id);
    expect(done.preparationId).toBe(second?.id);
    expect(firstOne).toMatchObject({ number: 1, recipe: null, current: false, bodyCount: 1, faceCount: 6 });
    expect(second).toMatchObject({ number: 2, recipe: SPLIT, jobId: job.id, current: true, bodyCount: 2, faceCount: 12, size: 0.113, bbox: [0, 0, 0, 0.1, 0.05, 0.02] });
    // Its files are its own, below its geometry's; the first preparation's are the geometry's.
    for (const name of ["topology.json", "display.bin", "model.brep"]) {
      const stored = await env.FILES.get(`owners/${aliceId}/geometries/${geometryId}/preparations/${job.id}/${name}`);
      expect(await stored?.text(), name).toBe(PREPARED[name]);
    }
    const own = await call("GET", `/api/geometries/${geometryId}/preparations/${second?.id}/topology`, { cookie: alice });
    expect([own.status, await own.text()]).toEqual([200, PREPARED["topology.json"]]);
    const display = await call("GET", `/api/geometries/${geometryId}/preparations/${second?.id}/display`, { cookie: alice });
    expect([display.status, await display.text()]).toEqual([200, PREPARED["display.bin"]]);
    const imported = await call("GET", `/api/geometries/${geometryId}/preparations/${firstOne?.id}/topology`, { cookie: alice });
    expect(JSON.parse(await imported.text())).toMatchObject({ faces: expect.any(Array) });

    // Once prepared, the geometry's unit stays: its preparations were made at it.
    const unit = await call("POST", `/api/geometries/${geometryId}/unit`, { json: { unit: "in" }, cookie: alice });
    expect(unit.status).toBe(409);
    expect(await unit.text()).toContain("has been prepared");
  });

  it("sets a new simulation up on the preparation of its geometry it names, or on the first without one (M20.22, ADR-243)", async () => {
    const geometryId = await ready();
    const second = await applied(geometryId, { version: 1, steps: [LEAVE_LOOSE_STEP] }, 1);
    const listed = await history(geometryId);
    const made = listed.preparations.find((p) => p.id === second);
    expect(made?.recipe).toEqual({ version: 1, steps: [LEAVE_LOOSE_STEP] });
    // The worker's topology of the preparation: the model as imported, its loose faces left out.
    await env.FILES.put(`owners/${aliceId}/geometries/${geometryId}/preparations/${made?.jobId}/topology.json`, topology(importResult(1, 6), null));
    const create = (body: Record<string, unknown>, cookie = alice) =>
      call("POST", "/api/simulations", { json: { geometryId, name: "Static", ...body }, cookie });
    const on = await json<{ simulation: { id: string; preparationId: string | null; spec: { bodies: unknown[] } } }>(await create({ preparationId: second }), 201);
    expect(on.simulation.preparationId).toBe(second);
    expect(on.simulation.spec.bodies).toHaveLength(1);
    const stored = await env.DB.prepare("SELECT preparation_id FROM simulations WHERE id = ?").bind(on.simulation.id).first();
    expect(stored).toEqual({ preparation_id: second });
    const plain = await json<{ simulation: { preparationId: string | null } }>(await create({}), 201);
    expect(plain.simulation.preparationId).toBe(listed.preparations[0]?.id);

    // Another geometry's preparation, a missing one, and another user naming this one: nothing is made.
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM simulations").first<{ n: number }>();
    const other = await ready();
    const othersFirst = (await history(other)).preparations[0]?.id;
    expect((await json<{ error: string }>(await create({ preparationId: othersFirst }), 400)).error).toContain("no preparation with that id");
    expect((await create({ preparationId: "nobody" })).status).toBe(400);
    expect((await create({ preparationId: second }, bob)).status).toBe(404);
    expect((await create({ preparationId: 7 })).status).toBe(400);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM simulations").first<{ n: number }>()).toEqual(before);
  });

  it("makes any preparation current again, the first by naming none, and moves no simulation", async () => {
    const geometryId = await ready();
    const simulation = await json<{ simulation: { id: string } }>(await call("POST", "/api/simulations", { json: { geometryId, name: "Static" }, cookie: alice }), 201);
    const set = async () => (await env.DB.prepare("SELECT preparation_id FROM simulations WHERE id = ?").bind(simulation.simulation.id).first<{ preparation_id: string }>())?.preparation_id;
    const setUp = await set();
    const second = await applied(geometryId);
    const third = await applied(geometryId, { version: 1, steps: [] }, 1);
    const listed = await history(geometryId);
    expect(listed.preparations.map((p) => [p.number, p.current])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect(listed.preparations[2]?.recipe).toEqual({ version: 1, steps: [] });

    const makeCurrent = (preparationId: unknown, cookie = alice) => call("PUT", `/api/geometries/${geometryId}/preparations/current`, { json: { preparationId }, cookie });
    const firstId = listed.preparations[0]?.id ?? "";
    let now = list(await json(await makeCurrent(firstId)));
    expect(now.currentPreparationId).toBe(firstId);
    expect(await env.DB.prepare("SELECT current_preparation_id FROM geometries WHERE id = ?").bind(geometryId).first()).toEqual({ current_preparation_id: null });
    now = list(await json(await makeCurrent(second)));
    expect([now.currentPreparationId, now.preparations.filter((p) => p.current).map((p) => p.id)]).toEqual([second, [second]]);
    expect(third).not.toBe(second);
    expect(await set()).toBe(setUp);

    // Another geometry's preparation, a missing one and a body that is not a MakeCurrentRequest.
    const other = await ready();
    const othersFirst = (await history(other)).preparations[0]?.id;
    expect((await makeCurrent(othersFirst)).status).toBe(404);
    expect((await makeCurrent("nobody")).status).toBe(404);
    expect((await makeCurrent(7)).status).toBe(400);
    expect((await history(geometryId)).currentPreparationId).toBe(second);
  });

  it("answers the geometry's owner only: another user's geometry is a missing one, and nothing is queued", async () => {
    const geometryId = await ready();
    const prepared = await applied(geometryId);
    const queued = answer(await json(await preview(geometryId), 201));
    const jobs = await jobCount();
    const missing = [
      await call("GET", `/api/geometries/${geometryId}/preparations`, { cookie: bob }),
      await preview(geometryId, SPLIT, bob),
      await apply(geometryId, SPLIT, bob),
      await call("PUT", `/api/geometries/${geometryId}/preparations/current`, { json: { preparationId: prepared }, cookie: bob }),
      await call("GET", `/api/geometries/${geometryId}/preparations/${prepared}/topology`, { cookie: bob }),
      await call("GET", `/api/geometries/${geometryId}/preparations/${prepared}/display`, { cookie: bob }),
      await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${queued.job.id}`, { cookie: bob }),
    ];
    for (const response of missing) expect(response.status, response.url).toBe(404);
    expect(await jobCount()).toBe(jobs);
    expect((await call("GET", `/api/geometries/${geometryId}/preparations`)).status).toBe(401);
    expect((await history(geometryId)).currentPreparationId).toBe(prepared);
    // Bob's own geometry's id does not open alice's job either.
    expect((await call("GET", `/api/geometries/nobody/prepare-jobs/${queued.job.id}`, { cookie: alice })).status).toBe(404);
    await finishPrepare({ status: "succeeded", result: prepareResult(true) });
  });

  it("refuses a recipe the worker would refuse, by name, and a geometry not ready to prepare, queueing nothing", async () => {
    const geometryId = await ready();
    const jobs = await jobCount();
    const step = SPLIT.steps[0];
    const cases: Array<[unknown, RegExp]> = [
      [{ version: 2, steps: [] }, /version/i],
      [{ version: 1, steps: [], extra: true }, /extra/],
      [{ version: 1, steps: [{ id: "a", kind: "wrap" }] }, /wrap/],
      [{ version: 1, steps: [{ id: "a", kind: "scale", factor: 0 }] }, /^Step 1 \(scale\): .*factor/],
      [{ version: 1, steps: [{ id: "a", kind: "face_split", faces: [], point: [0, 0, 0], normal: [1, 0, 0] }] }, /^Step 1 \(face_split\): .*faces/],
      [{ version: 1, steps: [{ id: "a", kind: "face_split", faces: [{ tag: 1, fingerprint: { centre: [0, 0, 0], size: 1, type: "Plane" } }], point: [0, 0, 0], normal: [0, 0, 0] }] }, /normal must be a direction/],
      [{ version: 1, steps: [{ id: "a", kind: "defeature", feature: "faces", maxSize: null, bodies: [], faces: [] }] }, /^Step 1 \(defeature\): a defeature of faces lists the faces it removes/],
      [{ version: 1, steps: [{ id: "a", kind: "defeature", feature: "holes", maxSize: null, bodies: [], faces: [] }] }, /largest hole's diameter/],
      [{ version: 1, steps: [{ id: "a", kind: "merge_faces", groups: [], maxWidth: 1e-6 }] }, /^Step 1 \(merge_faces\): .*groups/],
      [{ version: 1, steps: [{ id: "a", kind: "collapse_edges", maxLength: 0 }] }, /^Step 1 \(collapse_edges\): .*maxLength/],
      [{ version: 1, steps: [step, { ...step }] }, /split-1/],
      [{ version: 1, steps: [step, { id: "h", kind: "heal", fixDegenerated: true, fixSmallEdges: false, fixSmallFaces: false, sewFaces: false, makeSolids: false }] }, /heal step comes first/i],
      [{ version: 1, steps: [{ ...step, normal: [0, 0, 0] }] }, /normal/],
      [{ version: 1, steps: [{ ...step, keep: "left" }] }, /Step 1/],
      [{ version: 1, steps: Array.from({ length: 101 }, (_, i) => ({ ...step, id: `s${i}` })) }, /100/],
      [{ version: 1, steps: [LEAVE_LOOSE_STEP, { ...LEAVE_LOOSE_STEP, id: "again" }] }, /left out once \(Step 2 is a second\)/],
      [{ version: 1, steps: [{ ...LEAVE_LOOSE_STEP, faces: [] }] }, /^Step 1 \(leave_loose_faces\): .*faces/],
      [{ version: 1, steps: [{ id: "a", kind: "fix_interferences" }] }, /^Step 1 \(fix_interferences\): .*bodies/],
      [{ version: 1, steps: [{ id: "a", kind: "fix_interferences", bodies: [], tolerance: 1e-4 }] }, /^Step 1 \(fix_interferences\): .*tolerance/],
    ];
    for (const [recipe, message] of cases) {
      const response = await preview(geometryId, recipe);
      const body = await json<{ error: string }>(response, 400);
      expect(body.error, JSON.stringify(recipe).slice(0, 80)).toMatch(message);
    }
    // An unknown field of a step is named with that step's own kind, not every kind's fields.
    const extra = await json<{ error: string }>(await preview(geometryId, { version: 1, steps: [{ ...step, colour: "red" }] }), 400);
    expect(extra.error).toMatch(/^Step 1 \(split\): .*colour/);
    expect(extra.error).not.toMatch(/fixDegenerated|bodies|tolerance/);
    // JSON's 1e999 reads as an infinity, which no field takes.
    const infinite = JSON.stringify({ recipe: SPLIT }).replace('"point":[0.05,0,0]', '"point":[1e999,0,0]');
    expect(infinite).toContain("1e999");
    const far = await json<{ error: string }>(await call("POST", `/api/geometries/${geometryId}/preparations/preview`, { raw: infinite, type: "application/json", cookie: alice }), 400);
    expect(far.error).toBe("Step 1 (split): point[0] must be a finite number.");
    // The body: JSON only, the recipe only, and not too large.
    expect((await call("POST", `/api/geometries/${geometryId}/preparations`, { raw: "{}", type: "text/plain", cookie: alice })).status).toBe(400);
    expect((await call("POST", `/api/geometries/${geometryId}/preparations`, { raw: "{", type: "application/json", cookie: alice })).status).toBe(400);
    expect((await call("POST", `/api/geometries/${geometryId}/preparations`, { json: { recipe: SPLIT, preview: false }, cookie: alice })).status).toBe(400);
    const large = JSON.stringify({ recipe: { version: 1, steps: [{ ...step, id: "x".repeat(300 * 1024) }] } });
    expect((await call("POST", `/api/geometries/${geometryId}/preparations`, { raw: large, type: "application/json", cookie: alice })).status).toBe(413);
    // A geometry whose import has not finished, or whose unit is not confirmed yet.
    const uploaded = await json<{ geometry: { id: string } }>(await call("POST", "/api/geometries?name=late.step", { raw: STEP, type: "application/octet-stream", cookie: alice }), 201);
    const importing = await json<{ error: string }>(await apply(uploaded.geometry.id), 409);
    expect(importing.error).toContain("still being imported");
    const all = jobs + 1;
    await finishImport(importResult(1, 6));
    const unconfirmed = await json<{ error: string }>(await apply(uploaded.geometry.id), 409);
    expect(unconfirmed.error).toContain("Confirm the geometry's length unit");
    expect(await jobCount()).toBe(all);
  });

  it("queues the defeature, merge faces and collapse edges steps as the worker reads them (M20.10i)", async () => {
    const geometryId = await ready();
    const face = { tag: 7, fingerprint: { centre: [0.03, 0.01, 0.005], size: 1.2e-4, type: "Cylinder" } };
    const recipe = {
      version: 1,
      steps: [
        { id: "defeature-1", kind: "defeature", feature: "holes", maxSize: 0.005, bodies: [], faces: [face] },
        { id: "defeature-2", kind: "defeature", feature: "faces", maxSize: null, bodies: [], faces: [face] },
        { id: "merge-faces-1", kind: "merge_faces", maxWidth: 5e-6 },
        { id: "collapse-edges-1", kind: "collapse_edges", maxLength: 5e-6 },
      ],
    };
    const queued = answer(await json(await preview(geometryId, recipe), 201));
    const row = await env.DB.prepare("SELECT params FROM jobs WHERE id = ?").bind(queued.job.id).first<{ params: string }>();
    expect(JSON.parse(row?.params ?? "null").recipe).toEqual(recipe);
    await finishPrepare({ status: "succeeded", result: prepareResult(true) });
  });

  it("queues a fix of interferences as the worker reads it, and keeps the overlaps and volumes its outcome states (M22.13)", async () => {
    const geometryId = await ready();
    const body = { tag: 2, fingerprint: { centre: [0.02, 0.01, 0.014], size: 2e-6, type: "solid" } };
    const recipe = { version: 1, steps: [{ id: "fix-interferences-1", kind: "fix_interferences", bodies: [] }, { id: "fix-interferences-2", kind: "fix_interferences", bodies: [body] }] };
    const queued = answer(await json(await preview(geometryId, recipe), 201));
    const row = await env.DB.prepare("SELECT params FROM jobs WHERE id = ?").bind(queued.job.id).first<{ params: string }>();
    expect(JSON.parse(row?.params ?? "null").recipe).toEqual(recipe);
    // E-17's blocks: the larger, 8000 mm^3, gives up the 200 mm^3 the smaller fills.
    const step = {
      id: "fix-interferences-1",
      kind: "fix_interferences",
      status: "applied",
      message: "",
      before: { bodies: 2, faces: 12, edges: 24 },
      after: { bodies: 2, faces: 21, edges: 44 },
      removed: { bodies: [1, 2], faces: [6, 7, 8, 9, 10], edges: [] },
      volumeBefore: 1e-5,
      volumeAfter: 9.8e-6,
      interfaces: 5,
      overlaps: [{ larger: 1, smaller: 2, volume: 2e-7 }],
      bodyVolumes: [
        { body: 1, volumeBefore: 8e-6, volumeAfter: 7.8e-6 },
        { body: 2, volumeBefore: 2e-6, volumeAfter: 2e-6 },
      ],
    };
    const result = { ...prepareResult(true), steps: [step] };
    await finishPrepare({ status: "succeeded", result });
    const done = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${queued.job.id}`, { cookie: alice })));
    expect(done.job.status).toBe("succeeded");
    expect((done.result as PrepareResult | null)?.steps[0]).toEqual(step);
  });

  it("carries the import's healing options into a recipe that has no heal step, and leaves one that has its own", async () => {
    const healing = { fixDegenerated: false, fixSmallEdges: false, fixSmallFaces: false, sewFaces: true, makeSolids: true };
    const geometryId = await ready(healing);
    const carried = answer(await json(await preview(geometryId), 201));
    const params = async (jobId: string) => JSON.parse((await env.DB.prepare("SELECT params FROM jobs WHERE id = ?").bind(jobId).first<{ params: string }>())?.params ?? "null");
    expect((await params(carried.job.id)).recipe).toEqual({ version: 1, steps: [{ id: "import-healing", kind: "heal", ...healing }, ...SPLIT.steps] });
    await finishPrepare({ status: "succeeded", result: prepareResult(true) });

    const own = { version: 1, steps: [{ id: "heal", kind: "heal", ...healing, sewFaces: false }, ...SPLIT.steps] };
    const kept = answer(await json(await preview(geometryId, own), 201));
    expect((await params(kept.job.id)).recipe).toEqual(own);
    await finishPrepare({ status: "succeeded", result: prepareResult(true) });
    // An import that took no healing adds nothing.
    const plain = await ready({ ...healing, sewFaces: false, makeSolids: false });
    const none = answer(await json(await preview(plain), 201));
    expect((await params(none.job.id)).recipe).toEqual(SPLIT);
    await finishPrepare({ status: "succeeded", result: prepareResult(true) });
  });

  it("tells the owner what stopped a prepare job, in the worker's words or ClearFEA's own, and makes no preparation", async () => {
    const geometryId = await ready();
    const outcomes: Array<[Record<string, unknown>, RegExp]> = [
      [{ status: "failed", failureCategory: "user_fault", failureCause: "step_failed", failureMessage: "Step 1 (split): the plane does not cut the body." }, /the plane does not cut the body/],
      [{ status: "failed", failureCategory: "platform_fault", failureCause: "handover_mismatch", failureMessage: "internal words" }, /fault in ClearFEA, not in your recipe \(handover_mismatch\)/],
      // An applied recipe's job that answers as a preview: its result is not what was asked.
      [{ status: "succeeded", result: prepareResult(true) }, /fault in ClearFEA, not in your recipe \(invalid_result\)/],
    ];
    for (const [outcome, message] of outcomes) {
      const queued = answer(await json(await apply(geometryId), 201));
      await finishPrepare(outcome);
      const done = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${queued.job.id}`, { cookie: alice })));
      expect(done.job.status).toBe("failed");
      expect(done.job.failureMessage).toMatch(message);
      expect(done.preparationId).toBeNull();
      expect((await ledgerOf(queued.job.id)).results).toEqual([]);
    }
    expect((await history(geometryId)).preparations).toHaveLength(1);
    // A prepare job an admin stopped is not a run: its owner is told so in words of its own.
    const stopped = answer(await json(await preview(geometryId), 201));
    await env.DB.prepare("UPDATE jobs SET status = 'cancelled', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").bind(stopped.job.id).run();
    const told = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${stopped.job.id}`, { cookie: alice })));
    expect(told.job.failureMessage).toBe(
      "Preparing was stopped before it finished, so nothing was made from the recipe. Apply it again; if it is stopped again, report it.",
    );
  });

  it("makes nothing when the geometry was imported again at another unit after the recipe was queued", async () => {
    const geometryId = await ready();
    const queued = answer(await json(await apply(geometryId), 201));
    expect((await call("POST", `/api/geometries/${geometryId}/unit`, { json: { unit: "in" }, cookie: alice })).status).toBe(200);
    await finishPrepare({ status: "succeeded", result: prepareResult(false) });
    const done = answer(await json(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${queued.job.id}`, { cookie: alice })));
    expect([done.job.status, done.preparationId]).toEqual(["succeeded", null]);
    await finishImport({ ...importResult(1, 6), scaling: 25.4 });
    expect((await history(geometryId)).preparations.map((p) => p.number)).toEqual([1]);
  });

  it("copies a geometry's preparations with their files and its current one when its project is duplicated", async () => {
    const project = await json<{ project: { id: string } }>(await call("POST", "/api/projects", { json: { name: "Prepared" }, cookie: alice }), 201);
    const projectId = project.project.id;
    const geometryId = await ready(null, projectId);
    const prepared = await applied(geometryId);
    const copy = await duplicateProject(env.DB, env.FILES, aliceId, projectId, { name: "Copy" });
    if (typeof copy !== "object" || !("id" in copy)) throw new Error(JSON.stringify(copy));
    const copied = await env.DB.prepare("SELECT id, current_preparation_id FROM geometries WHERE project_id = ?").bind(copy.id).all<{ id: string; current_preparation_id: string }>();
    expect(copied.results).toHaveLength(1);
    const twin = copied.results[0];
    expect(twin?.current_preparation_id).not.toBeNull();
    const theirs = await history(twin?.id ?? "");
    const ours = await history(geometryId);
    expect(theirs.preparations.map((p) => [p.number, p.recipe, p.current])).toEqual(ours.preparations.map((p) => [p.number, p.recipe, p.current]));
    expect(theirs.currentPreparationId).not.toBe(prepared);
    const file = await call("GET", `/api/geometries/${twin?.id}/preparations/${theirs.currentPreparationId}/topology`, { cookie: alice });
    expect([file.status, await file.text()]).toEqual([200, PREPARED["topology.json"]]);
  });

  // ADR-210 reading 2 (M20.10b, ADR-233): F2 renames a preparation; the name is kept beside it.
  const rename = (geometryId: string, preparationId: string, name: unknown, cookie = alice) =>
    call("PUT", `/api/geometries/${geometryId}/preparations/${preparationId}/name`, { json: { name }, cookie });

  it("names a preparation, and calls it by its number again when the name is taken away; the preparation itself never changes", async () => {
    const geometryId = await ready();
    const prepared = await applied(geometryId);
    const before = await env.DB.prepare("SELECT * FROM preparations WHERE id = ?").bind(prepared).first<Row>();
    const named = list(await json(await rename(geometryId, prepared, "  Halved for the bolt  ")));
    expect(named.preparations.map((p) => [p.number, p.name ?? null])).toEqual([
      [1, null],
      [2, "Halved for the bolt"],
    ]);
    expect((await history(geometryId)).preparations[1]?.name).toBe("Halved for the bolt");
    // The first preparation takes a name too.
    const first = named.preparations[0]?.id ?? "";
    expect(list(await json(await rename(geometryId, first, "As the supplier sent it"))).preparations[0]?.name).toBe("As the supplier sent it");
    expect(list(await json(await rename(geometryId, prepared, "Halved"))).preparations[1]?.name).toBe("Halved");
    expect(await env.DB.prepare("SELECT * FROM preparations WHERE id = ?").bind(prepared).first<Row>()).toEqual(before);
    const cleared = list(await json(await rename(geometryId, prepared, null)));
    expect(cleared.preparations.map((p) => p.name ?? null)).toEqual(["As the supplier sent it", null]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM preparation_names WHERE preparation_id = ?").bind(prepared).first()).toEqual({ n: 0 });
  });

  it("refuses a blank or long name, a preparation of another geometry, and another user's geometry, changing nothing", async () => {
    const geometryId = await ready();
    const prepared = await applied(geometryId);
    const other = await ready();
    expect((await rename(geometryId, prepared, "   ")).status).toBe(400);
    expect((await rename(geometryId, prepared, "x".repeat(101))).status).toBe(400);
    expect((await rename(geometryId, prepared, 7)).status).toBe(400);
    expect((await rename(other, prepared, "Elsewhere")).status).toBe(404);
    expect((await rename(geometryId, prepared, "Bob's", bob)).status).toBe(404);
    expect((await history(geometryId)).preparations.map((p) => p.name ?? null)).toEqual([null, null]);
  });

  it("copies a preparation's name with it when its project is duplicated", async () => {
    const project = await json<{ project: { id: string } }>(await call("POST", "/api/projects", { json: { name: "Named" }, cookie: alice }), 201);
    const geometryId = await ready(null, project.project.id);
    const prepared = await applied(geometryId);
    await json(await rename(geometryId, prepared, "Halved"));
    const copy = await duplicateProject(env.DB, env.FILES, aliceId, project.project.id, { name: "Copy" });
    if (typeof copy !== "object" || !("id" in copy)) throw new Error(JSON.stringify(copy));
    const twin = await env.DB.prepare("SELECT id FROM geometries WHERE project_id = ?").bind(copy.id).first<{ id: string }>();
    const theirs = await history(twin?.id ?? "");
    expect(theirs.preparations.map((p) => [p.number, p.name ?? null])).toEqual([
      [1, null],
      [2, "Halved"],
    ]);
    expect(theirs.preparations[1]?.id).not.toBe(prepared);
  });
});
