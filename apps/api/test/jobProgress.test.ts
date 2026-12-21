// SPDX-License-Identifier: AGPL-3.0-or-later
// A run's progress from the solver's status file (M23.2c, SPEC 10.6, 17.5; ADR-374): migration 0070
// tried on a database filled as the workbench leaves one, and taken out again by its undo script.
// What the heartbeat records and the run and job views show is tried in runs.test.ts.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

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

function index(number: string): number {
  const at = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (at < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return at;
}

const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";
const ADDED = ["progress_steps", "progress_steps_done"];

describe("migration 0070, a run's progress (ADR-374)", () => {
  const db = () => env.MIGRATION_DB;
  let tables: string[];
  let columnsBefore: Record<string, string[]>;
  let rowsBefore: Record<string, Row[]>;
  let schemaBefore: Row[];
  const columnsOf = async (table: string) => (await all<{ name: string }>(db(), `PRAGMA table_info(${table})`)).map((c) => c.name);
  const rowsOf = async (columns: Record<string, string[]>) => {
    const rows: Record<string, Row[]> = {};
    for (const [table, names] of Object.entries(columns)) {
      rows[table] = await all(db(), `SELECT ${names.map((n) => `"${n}"`).join(", ")} FROM ${table} ORDER BY rowid`);
    }
    return rows;
  };
  const schema = () => all(db(), `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${INTERNAL} AND tbl_name <> 'jobs' ORDER BY type, name`);

  beforeAll(async () => {
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0049") + 1));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0070")));
    tables = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map((t) => t.name);
    columnsBefore = {};
    for (const table of tables) columnsBefore[table] = await columnsOf(table);
    rowsBefore = await rowsOf(columnsBefore);
    schemaBefore = await schema();
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0070:", JSON.stringify(counts));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0070") + 1));
  });

  it("adds the two columns at the end of jobs, and nothing else", async () => {
    for (const table of tables) {
      expect(await columnsOf(table), table).toEqual([...(columnsBefore[table] ?? []), ...(table === "jobs" ? ADDED : [])]);
    }
    expect(await schema()).toEqual(schemaBefore);
  });

  it("keeps every row, with no progress on any job", async () => {
    expect((rowsBefore.jobs ?? []).length).toBeGreaterThan(0);
    expect(await rowsOf(columnsBefore)).toEqual(rowsBefore);
    expect(await all(db(), "SELECT COUNT(*) AS n FROM jobs WHERE progress_steps IS NOT NULL OR progress_steps_done IS NOT NULL")).toEqual([{ n: 0 }]);
  });

  it("holds a job's steps to two or more, and the steps finished to no more than them", async () => {
    const one = (await all<Row>(db(), "SELECT id FROM jobs LIMIT 1"))[0]?.id;
    const set = (steps: number, done: number) =>
      db().prepare("UPDATE jobs SET progress_steps = ?, progress_steps_done = ? WHERE id = ?").bind(steps, done, one).run();
    await expect(set(1, 0)).rejects.toThrow(/CHECK constraint failed/);
    await expect(set(3, 4)).rejects.toThrow(/CHECK constraint failed/);
    await expect(set(3, -1)).rejects.toThrow(/CHECK constraint failed/);
    await set(3, 3);
    await db().prepare("UPDATE jobs SET progress_steps = NULL, progress_steps_done = NULL WHERE id = ?").bind(one).run();
  });

  it("is taken out by its undo script, and applies again", async () => {
    await run(db(), script("0070-job-progress-undo.sql"));
    for (const table of tables) expect(await columnsOf(table), table).toEqual(columnsBefore[table]);
    expect(await rowsOf(columnsBefore)).toEqual(rowsBefore);
    expect(await schema()).toEqual(schemaBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0070%'")).toEqual([]);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS.slice(0, index("0070") + 1));
    expect(await columnsOf("jobs")).toEqual([...(columnsBefore.jobs ?? []), ...ADDED]);
  });
});
