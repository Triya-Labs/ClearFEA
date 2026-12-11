// SPDX-License-Identifier: AGPL-3.0-or-later
// Preparations (M20.3a, SPEC 3.8 rule 1, 14.2, 17.7; ADR-210 reading 7, ADR-211). Migration 0050 is
// tried on a database filled as the workbench leaves one (spacesSeed.ts, the data migration 0042
// was tried on), with records of earlier code beside it that have no space: every geometry with a
// stored import result must get one first preparation made from that result, every simulation must
// point at its geometry's, and nothing else may change; the undo script takes it out again. Then
// what holds from the migration on, through the API: the import's outcome makes, replaces and
// removes a geometry's first preparation; a new simulation, a duplicate and the scheduled tick
// each leave every simulation set up on a preparation of its own geometry; and the database
// refuses a preparation of another space, a simulation on another geometry's preparation and any
// change to a preparation.
//
// Only the migrations up to 0050 are applied to the database of the migration's checks, and only
// what the migration itself makes is compared: a later migration, or a server's own tables in the
// same database, does not fail them.
import type { ClaimResponse, ImportResult } from "@clearfea/spec";
import { validateClaimResponse } from "@clearfea/spec";
import { applyD1Migrations, createScheduledController } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import handler from "../src/index";
import { duplicateProject } from "../src/db/duplicate";
import { VISITOR_ID } from "../src/db/policy";
import { getPreparation, listPreparations, repairPreparations } from "../src/db/preparations";
import { getSimulation } from "../src/db/simulations";
import { repairSpaces } from "../src/db/spaces";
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

/** The tables, indexes and triggers the workbench's own migrations up to 0050 make, so that a server's own are left out. */
const WORKBENCH_OBJECTS: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  const made = /\bCREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)/gi;
  const renamed = /\bRENAME\s+TO\s+["`[]?(\w+)/gi;
  for (const [path, text] of Object.entries(MIGRATIONS)) {
    if ((path.split("/").pop() ?? "") > "0050_~") continue;
    const sql = text.replace(/--.*$/gm, "");
    for (const match of [...sql.matchAll(made), ...sql.matchAll(renamed)]) names.add((match[1] ?? "").toLowerCase());
  }
  return names;
})();

async function tables(db: D1Database): Promise<string[]> {
  const found = await all<{ name: string }>(db, `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`);
  return found.map((t) => t.name).filter((name) => WORKBENCH_OBJECTS.has(name.toLowerCase()));
}

/** Every row of every table of the workbench, whole, in the order the rows were stored. */
async function everyRow(db: D1Database): Promise<Map<string, Row[]>> {
  const rows = new Map<string, Row[]>();
  for (const table of await tables(db)) rows.set(table, await all(db, `SELECT * FROM ${table} ORDER BY rowid`));
  return rows;
}

/** Every table, index and trigger of the workbench by type and name, with its SQL, and each table's columns. */
async function schemaOf(db: D1Database): Promise<{ objects: Map<string, string>; columns: Map<string, Row[]> }> {
  const found = await all<{ type: string; name: string; sql: string | null }>(db, `SELECT type, name, sql FROM sqlite_master WHERE ${INTERNAL}`);
  const objects = new Map(found.filter((o) => WORKBENCH_OBJECTS.has(o.name.toLowerCase())).map((o) => [`${o.type} ${o.name}`, o.sql ?? ""]));
  const columns = new Map<string, Row[]>();
  for (const table of await tables(db)) columns.set(table, await all(db, `PRAGMA table_info(${table})`));
  return { objects, columns };
}

/** Each table's number of rows, for the table in the pull request. */
async function counts(db: D1Database): Promise<Record<string, number>> {
  const counted: Record<string, number> = {};
  for (const table of await tables(db)) counted[table] = (await all<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0;
  return counted;
}

/** A geometry's import statuses in which it holds a stored import result. */
const IMPORTED = ["needs_unit", "unconfirmed", "ready"];

/**
 * The simulations that are not set up on a preparation of their own geometry and space, with the
 * reason: what must be empty from the migration on, but for simulations earlier code made, which
 * have no preparation until the tick.
 */
async function offTheirGeometry(db: D1Database): Promise<Row[]> {
  return all(
    db,
    `SELECT s.id, s.preparation_id, CASE
              WHEN s.preparation_id IS NULL THEN 'none'
              WHEN p.id IS NULL THEN 'missing'
              WHEN p.geometry_id <> s.geometry_id THEN 'another geometry'
              WHEN p.space_id IS NOT s.space_id THEN 'another space'
              ELSE 'ok' END AS why
       FROM simulations s LEFT JOIN preparations p ON p.id = s.preparation_id
      WHERE s.preparation_id IS NULL OR p.id IS NULL OR p.geometry_id <> s.geometry_id OR p.space_id IS NOT s.space_id
      ORDER BY s.id`,
  );
}

const ADDED = [
  "table preparations",
  "index preparations_geometry_number",
  "index preparations_space_id",
  "index simulations_preparation_id",
  "trigger preparations_geometry_space",
  "trigger preparations_never_change",
  "trigger simulations_preparation_insert",
  "trigger simulations_preparation_update",
];

describe("migration 0050, preparations (ADR-211)", () => {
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
    // Six users as the workbench leaves them, in their spaces: five with work of every kind and
    // one with an account and nothing else; and two whose records earlier code wrote without a space.
    await run(db(), seedUsers(6).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await run(db(), seedUsers(2, "old").statements);
    rowsBefore = await everyRow(db());
    schemaBefore = await schemaOf(db());
    countsBefore = await counts(db());
    await applyD1Migrations(db(), through("0050"));
    rowsAfter = await everyRow(db());
    countsAfter = await counts(db());
    // The row counts before and after, for the pull request.
    console.log(
      ["| Table | Rows before | Rows after |", "| --- | ---: | ---: |"]
        .concat(Object.keys(countsAfter).map((table) => `| ${table} | ${countsBefore[table] ?? "(none)"} | ${countsAfter[table]} |`))
        .join("\n"),
    );
  });

  it("is tried on geometries in every import state, with simulations, some of them without a space", () => {
    const geometries = rowsBefore.get("geometries") ?? [];
    expect(new Set(geometries.map((g) => g.status))).toEqual(new Set(["ready", "failed", "unconfirmed", "importing"]));
    expect(geometries.some((g) => g.space_id === null)).toBe(true);
    expect((rowsBefore.get("simulations") ?? []).length).toBeGreaterThan(10);
    expect(rowsBefore.has("preparations")).toBe(false);
  });

  it("makes one first preparation, from its stored import result, for every geometry in a space that has one", async () => {
    const preparations = rowsAfter.get("preparations") ?? [];
    const jobs = new Map((rowsBefore.get("jobs") ?? []).map((job) => [job.id, job]));
    const simulations = rowsBefore.get("simulations") ?? [];
    let made = 0;
    for (const geometry of rowsBefore.get("geometries") ?? []) {
      const own = preparations.filter((p) => p.geometry_id === geometry.id);
      const used = simulations.some((s) => s.geometry_id === geometry.id);
      const imported = geometry.space_id !== null && (IMPORTED.includes(String(geometry.status)) || used);
      if (!imported) {
        expect(own, `${geometry.id} ${geometry.status}`).toEqual([]);
        continue;
      }
      made += 1;
      expect(own, String(geometry.id)).toEqual([
        {
          id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
          owner_id: geometry.owner_id,
          space_id: geometry.space_id,
          geometry_id: geometry.id,
          number: 1,
          recipe: null,
          job_id: geometry.import_job_id,
          body_count: geometry.body_count,
          face_count: geometry.face_count,
          size: geometry.size,
          bbox: geometry.bbox,
          created_at: jobs.get(geometry.import_job_id)?.finished_at ?? geometry.updated_at,
        },
      ]);
    }
    // Four of each of the five users with work (ready, waiting for its unit, in the trash, a copy);
    // none for a failed or importing geometry, and none yet for earlier code's.
    expect(made).toBe(20);
    expect(preparations).toHaveLength(made);
    expect(new Set(preparations.map((p) => p.id)).size).toBe(made);
  });

  it("points every simulation in a space at its geometry's first preparation", async () => {
    const preparations = rowsAfter.get("preparations") ?? [];
    for (const simulation of rowsAfter.get("simulations") ?? []) {
      const first = preparations.find((p) => p.geometry_id === simulation.geometry_id && p.number === 1);
      if (simulation.space_id === null) expect(simulation.preparation_id, String(simulation.id)).toBeNull();
      else expect(simulation.preparation_id, String(simulation.id)).toBe(first?.id);
    }
    const left = await offTheirGeometry(db());
    expect(left.length).toBeGreaterThan(0);
    for (const row of left) expect(row.why, String(row.id)).toBe("none");
    const spaceless = (rowsAfter.get("simulations") ?? []).filter((s) => s.space_id === null).map((s) => s.id);
    expect(left.map((row) => row.id).sort()).toEqual(spaceless.sort());
  });

  it("changes no other row, and in a simulation only its new column", () => {
    expect([...rowsAfter.keys()].sort()).toEqual([...rowsBefore.keys(), "preparations"].sort());
    for (const [table, before] of rowsBefore) {
      const after = rowsAfter.get(table) ?? [];
      if (table === "simulations") expect(after.map(({ preparation_id: _p, ...row }) => row), table).toEqual(before);
      else expect(after, table).toEqual(before);
    }
    for (const table of Object.keys(countsBefore)) expect(countsAfter[table], table).toBe(countsBefore[table]);
    expect(countsAfter.preparations).toBe(20);
  });

  it("changes no earlier column, index or rule, and adds its table, three indexes and four rules", async () => {
    const after = await schemaOf(db());
    for (const [name, sql] of schemaBefore.objects) {
      // SQLite keeps an added column in the table's own text.
      const kept = name === "table simulations" ? `${sql.slice(0, -1)}, preparation_id TEXT REFERENCES preparations (id))` : sql;
      expect(after.objects.get(name), name).toBe(kept);
    }
    expect([...after.objects.keys()].filter((name) => !schemaBefore.objects.has(name)).sort()).toEqual([...ADDED].sort());
    for (const [table, columns] of schemaBefore.columns) {
      const now = after.columns.get(table) ?? [];
      if (table === "simulations") {
        expect(now.slice(0, columns.length)).toEqual(columns);
        expect(now.slice(columns.length)).toMatchObject([{ name: "preparation_id", type: "TEXT", notnull: 0, dflt_value: null }]);
      } else expect(now, table).toEqual(columns);
    }
  });

  describe("from the migration on", () => {
    // Two geometries of one user, each with a first preparation: u01's ready g1 and g4.
    const g1 = "u01-g1";
    const g4 = "u01-g4";
    const first = async (geometryId: string) =>
      (await all<{ id: string }>(db(), "SELECT id FROM preparations WHERE geometry_id = ? AND number = 1", geometryId))[0]?.id ?? "";

    it("refuses a preparation of another space than its geometry's, and a second one numbered as another", async () => {
      await refused(
        /preparation must belong to the space of its geometry/,
        "INSERT INTO preparations (id, owner_id, space_id, geometry_id, number) VALUES ('x1', 'u02', 'u02', ?, 2)",
        g1,
      );
      await refused(/UNIQUE constraint failed/, "INSERT INTO preparations (id, owner_id, space_id, geometry_id, number) VALUES ('x2', 'u01', 'u01', ?, 1)", g1);
      await refused(/CHECK constraint failed/, "INSERT INTO preparations (id, owner_id, space_id, geometry_id, number) VALUES ('x3', 'u01', 'u01', ?, 0)", g1);
      await refused(/preparation must belong to the space of its geometry/, "INSERT INTO preparations (id, owner_id, space_id, geometry_id, number) VALUES ('x4', 'u01', NULL, ?, 2)", g1);
    });

    it("refuses any change to a preparation", async () => {
      for (const change of ["number = 2", "recipe = '{}'", "space_id = 'u02'", "geometry_id = 'u01-g4'", "body_count = 2"]) {
        await refused(/a preparation never changes/, `UPDATE preparations SET ${change} WHERE id = ?`, await first(g1));
      }
    });

    it("refuses a simulation set up on a preparation of another geometry, when it is made or changed", async () => {
      await refused(
        /simulation must use a preparation of its own geometry/,
        `INSERT INTO simulations (id, owner_id, space_id, project_id, geometry_id, preparation_id, name, analysis_type, spec_version, spec)
         VALUES ('x5', 'u01', 'u01', 'u01-p1', ?, ?, 'Wrong', 'linear_static', 1, '{}')`,
        g1,
        await first(g4),
      );
      await refused(/simulation must use a preparation of its own geometry/, "UPDATE simulations SET preparation_id = ? WHERE id = 'u01-s1'", await first(g4));
      // Another user's preparation is another geometry's too.
      await refused(/simulation must use a preparation of its own geometry/, "UPDATE simulations SET preparation_id = ? WHERE id = 'u01-s1'", await first("u02-g1"));
      await refused(/simulation must use a preparation of its own geometry/, "UPDATE simulations SET preparation_id = 'nobody' WHERE id = 'u01-s1'");
    });

    it("still takes a simulation without a preparation, as earlier code writes one, and the tick's repair gives it its geometry's first", async () => {
      const result = await db()
        .prepare(
          `INSERT INTO simulations (id, owner_id, space_id, project_id, geometry_id, name, analysis_type, spec_version, spec)
           VALUES ('u01-late', 'u01', 'u01', 'u01-p3', ?, 'Late', 'linear_static', 1, '{}')`,
        )
        .bind(g4)
        .run();
      expect(result.meta.changes).toBe(1);
      // First the space of earlier code's records, then their preparations; again, it finds nothing.
      expect(await repairSpaces(db())).toBeGreaterThan(0);
      const repaired = await repairPreparations(db());
      expect(repaired).toBe((rowsAfter.get("simulations") ?? []).filter((s) => s.space_id === null).length + 1);
      expect(await offTheirGeometry(db())).toEqual([]);
      expect(await all(db(), "SELECT preparation_id FROM simulations WHERE id = 'u01-late'")).toEqual([{ preparation_id: await first(g4) }]);
      expect(await repairPreparations(db())).toBe(0);
      // Earlier code's geometries got a first preparation only where a simulation needed one.
      const old = await all<{ status: string; n: number }>(
        db(),
        `SELECT g.status, (SELECT COUNT(*) FROM preparations p WHERE p.geometry_id = g.id) AS n FROM geometries g WHERE g.owner_id = 'old01' ORDER BY g.id`,
      );
      expect(old).toEqual([
        { status: "ready", n: 1 },
        { status: "failed", n: 0 },
        { status: "unconfirmed", n: 0 },
        { status: "ready", n: 1 },
        { status: "ready", n: 1 },
        { status: "importing", n: 0 },
      ]);
    });

    it("lets the repair find the simulations without a preparation by the migration's index", async () => {
      const plan = await all<{ detail: string }>(db(), "EXPLAIN QUERY PLAN SELECT geometry_id FROM simulations WHERE preparation_id IS NULL");
      expect(plan.map((step) => step.detail).join(" ")).toContain("simulations_preparation_id");
    });
  });

  it("is taken out by its undo script, which leaves every other row as it is", async () => {
    const rows = await everyRow(db());
    await run(db(), script("0050-preparations-undo.sql"));
    const schema = await schemaOf(db());
    expect([...schema.objects.keys()].sort()).toEqual([...schemaBefore.objects.keys()].sort());
    for (const [name, sql] of schemaBefore.objects) expect(schema.objects.get(name), name).toBe(sql);
    expect(schema.columns).toEqual(schemaBefore.columns);
    const after = await everyRow(db());
    expect([...after.keys()].sort()).toEqual([...rows.keys()].filter((t) => t !== "preparations").sort());
    for (const [table, kept] of after) {
      const was = rows.get(table) ?? [];
      expect(kept, table).toEqual(table === "simulations" ? was.map(({ preparation_id: _p, ...row }) => row) : was);
    }
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0050_preparations.sql'")).toEqual([]);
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

function importResult(bodies: number, faces: number, scaling = 1, detectedUnit: string | null = "mm"): ImportResult {
  return {
    unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit, problem: null, readingFactor: 0.001 },
    scaling,
    bodies,
    faces,
    size: 0.113 * scaling,
    bbox: [0, 0, 0, 0.1 * scaling, 0.05 * scaling, 0.02 * scaling],
    displayTriangles: 1200,
  };
}

/** A topology file of the result's bodies and faces, as the worker writes it. */
function topology(result: ImportResult): string {
  const faces = Array.from({ length: result.faces }, (_, i) => ({
    tag: i + 1,
    type: "plane",
    gmshType: "Plane",
    area: 0.001,
    centroid: [0, 0, 0],
    bbox: result.bbox,
    bodies: [1 + (i % result.bodies)],
  }));
  const bodies = Array.from({ length: result.bodies }, (_, b) => ({
    tag: b + 1,
    volume: 1e-4,
    faces: faces.filter((face) => face.bodies[0] === b + 1).map((face) => face.tag),
  }));
  return JSON.stringify({ version: 1, size: result.size, bbox: result.bbox, unit: result.unit, scaling: result.scaling, software: { gmsh: "4.15.2", occt: "7.8.1" }, bodies, faces });
}

async function claimImport(): Promise<ClaimResponse["job"]> {
  const body = validateClaimResponse(await json(await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: ["import"] }, token: TOKEN })));
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

/** Plays the worker: claims the queued import and reports it succeeded with this result, or failed. */
async function finishImport(result: ImportResult | "failed"): Promise<string> {
  const job = await claimImport();
  if (result !== "failed") {
    for (const name of ["topology.json", "display.bin"]) {
      const url = new URL(job.transfers.find((t) => t.name === name)?.url ?? "");
      const put = await call("PUT", url.pathname + url.search, { raw: name === "topology.json" ? topology(result) : "display", type: "application/octet-stream", token: TOKEN });
      expect(put.status).toBe(200);
    }
  }
  const outcome =
    result === "failed"
      ? { status: "failed", failureCategory: "user_fault", failureCause: "no_solids", failureMessage: "The file contains no solid bodies." }
      : { status: "succeeded", result };
  await json(await call("POST", `/internal/jobs/${job.id}/complete`, { json: { workerId: "w1", metering: { billableMs: 2500 }, ...outcome }, token: TOKEN }));
  return job.id;
}

const preparationsOf = async (geometryId: string) =>
  all<Row>(env.DB, "SELECT id, owner_id, space_id, number, recipe, job_id, body_count, face_count, size, bbox FROM preparations WHERE geometry_id = ? ORDER BY number", geometryId);

describe("a geometry's first preparation, from the migration on", () => {
  let alice = "";
  let bob = "";
  let aliceId = "";
  let bobId = "";

  beforeAll(async () => {
    await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
    alice = await signIn("alice", "alice-local");
    bob = await signIn("bob", "bob-local");
    const id = async (login: string) => (await env.DB.prepare("SELECT id FROM users WHERE login = ?").bind(login).first<{ id: string }>())?.id ?? "";
    aliceId = await id("alice");
    bobId = await id("bob");
  });

  async function upload(): Promise<string> {
    const answer = await json<{ geometry: { id: string } }>(
      await call("POST", "/api/geometries?name=bracket.step", { raw: STEP, type: "application/octet-stream", cookie: alice }),
      201,
    );
    return answer.geometry.id;
  }

  const setUnit = (id: string, unit: string) => call("POST", `/api/geometries/${id}/unit`, { json: { unit }, cookie: alice });

  async function simulate(geometryId: string, cookie = alice): Promise<Response> {
    return call("POST", "/api/simulations", { json: { geometryId, name: "Static" }, cookie });
  }

  it("is made by the import's outcome from its result, numbered 1, with the import job and no recipe of its own", async () => {
    const geometryId = await upload();
    expect(await preparationsOf(geometryId)).toEqual([]);
    const jobId = await finishImport(importResult(2, 9));
    expect(await preparationsOf(geometryId)).toEqual([
      {
        id: expect.any(String),
        owner_id: aliceId,
        space_id: aliceId,
        number: 1,
        recipe: null,
        job_id: jobId,
        body_count: 2,
        face_count: 9,
        size: 0.113,
        bbox: "[0,0,0,0.1,0.05,0.02]",
      },
    ]);
  });

  it("follows the geometry's import again at another unit, until a simulation uses it, and goes when that import fails", async () => {
    const geometryId = await upload();
    await finishImport(importResult(1, 6));
    const [byFirst] = await preparationsOf(geometryId);
    // Another unit: the file is imported again; the model as imported, and its first preparation, are replaced.
    expect((await setUnit(geometryId, "in")).status).toBe(200);
    const again = await finishImport(importResult(1, 6, 25.4));
    const [bySecond] = await preparationsOf(geometryId);
    expect(bySecond).toMatchObject({ number: 1, job_id: again, size: 0.113 * 25.4 });
    expect(bySecond?.id).not.toBe(byFirst?.id);
    expect(await preparationsOf(geometryId)).toHaveLength(1);
    // A failed import leaves the geometry without a model, and without a first preparation.
    expect((await setUnit(geometryId, "mm")).status).toBe(200);
    await finishImport("failed");
    expect(await preparationsOf(geometryId)).toEqual([]);
  });

  it("is the one a new simulation is set up on, and stays while a simulation uses it", async () => {
    const geometryId = await upload();
    await finishImport(importResult(1, 7));
    expect((await setUnit(geometryId, "mm")).status).toBe(200);
    const [prepared] = await preparationsOf(geometryId);
    const { simulation } = await json<{ simulation: { id: string } }>(await simulate(geometryId), 201);
    expect((await getSimulation(env.DB, aliceId, simulation.id))?.preparationId).toBe(prepared?.id);
    // The simulation's answer is as it was: nothing a user sees changes.
    const answer = await json<{ simulation: Record<string, unknown> }>(await call("GET", `/api/simulations/${simulation.id}`, { cookie: alice }));
    expect(JSON.stringify(answer)).not.toContain(String(prepared?.id));
    // The unit is locked now, and the first preparation with it.
    expect((await setUnit(geometryId, "in")).status).toBe(409);
    expect(await preparationsOf(geometryId)).toEqual([prepared]);
  });

  it("is made for a new simulation on a geometry that earlier code imported, which has none", async () => {
    const geometryId = await upload();
    await finishImport(importResult(1, 5));
    expect((await setUnit(geometryId, "mm")).status).toBe(200);
    // As code from before migration 0050 leaves it: imported, with no preparation.
    await env.DB.prepare("DELETE FROM preparations WHERE geometry_id = ?").bind(geometryId).run();
    const { simulation } = await json<{ simulation: { id: string } }>(await simulate(geometryId), 201);
    const [made] = await preparationsOf(geometryId);
    expect(made).toMatchObject({ number: 1, face_count: 5 });
    expect((await getSimulation(env.DB, aliceId, simulation.id))?.preparationId).toBe(made?.id);
  });

  it("is read by the user of its space alone, through the policy", async () => {
    const geometryId = await upload();
    await finishImport(importResult(1, 4));
    const [own] = await preparationsOf(geometryId);
    const id = String(own?.id);
    expect((await getPreparation(env.DB, aliceId, id))?.geometryId).toBe(geometryId);
    expect((await listPreparations(env.DB, aliceId, geometryId)).map((p) => p.id)).toEqual([id]);
    for (const reader of [bobId, VISITOR_ID]) {
      expect(await getPreparation(env.DB, reader, id), reader).toBeNull();
      expect(await listPreparations(env.DB, reader, geometryId), reader).toEqual([]);
    }
    // Nor can bob set a simulation of his up on alice's geometry, or its preparation.
    expect((await simulate(geometryId, bob)).status).toBe(404);
  });

  it("is copied with its geometry by a duplicate, and the copy's simulations are set up on the copies", async () => {
    const geometryId = await upload();
    await finishImport(importResult(3, 11));
    expect((await setUnit(geometryId, "mm")).status).toBe(200);
    const { simulation } = await json<{ simulation: { id: string } }>(await simulate(geometryId), 201);
    const source = await getSimulation(env.DB, aliceId, simulation.id);
    const copy = await duplicateProject(env.DB, env.FILES, aliceId, source?.projectId ?? "", { name: "Copy" });
    if (typeof copy === "string") throw new Error(copy);
    const copied = await all<{ id: string; geometry_id: string; preparation_id: string }>(
      env.DB,
      "SELECT id, geometry_id, preparation_id FROM simulations WHERE project_id = ?",
      copy.id,
    );
    expect(copied.length).toBeGreaterThan(0);
    for (const row of copied) {
      const [own] = await preparationsOf(row.geometry_id);
      expect(row.preparation_id).toBe(own?.id);
      expect(own?.id).not.toBe(source?.preparationId);
    }
    // The copy keeps what each preparation holds, and names no job, as the copied geometry names no import job.
    const copies = (await Promise.all(copied.map((row) => preparationsOf(row.geometry_id)))).flat();
    expect(copies).toContainEqual(expect.objectContaining({ number: 1, recipe: null, job_id: null, body_count: 3, face_count: 11 }));
    for (const row of copied) expect(await all(env.DB, "SELECT import_job_id FROM geometries WHERE id = ?", row.geometry_id)).toEqual([{ import_job_id: null }]);
  });

  it("is given on the scheduled tick to a simulation that earlier code made without one", async () => {
    const geometryId = await upload();
    await finishImport(importResult(1, 3));
    expect((await setUnit(geometryId, "mm")).status).toBe(200);
    const projectId = (await all<{ project_id: string }>(env.DB, "SELECT project_id FROM geometries WHERE id = ?", geometryId))[0]?.project_id;
    await env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, project_id, geometry_id, name, analysis_type, spec_version, spec)
       VALUES ('earlier', ?, ?, ?, 'Earlier', 'linear_static', 1, '{}')`,
    )
      .bind(aliceId, projectId, geometryId)
      .run();
    await handler.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: "* * * * *" }), env);
    const [own] = await preparationsOf(geometryId);
    expect(await all(env.DB, "SELECT space_id, preparation_id FROM simulations WHERE id = 'earlier'")).toEqual([{ space_id: aliceId, preparation_id: own?.id }]);
  });

  it("leaves every simulation set up on a preparation of its own geometry, in its own space", async () => {
    const simulations = await all<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM simulations");
    expect(simulations[0]?.n).toBeGreaterThan(3);
    expect(await offTheirGeometry(env.DB)).toEqual([]);
  });
});
