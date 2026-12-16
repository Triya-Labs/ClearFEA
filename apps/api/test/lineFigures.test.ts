// SPDX-License-Identifier: AGPL-3.0-or-later
// Migration 0060, the graph of a classification line among a run's report figures (M21.1,
// ADR-286): tried on a database filled as the workbench leaves one (spacesSeed.ts). It makes the
// table again with 'line' among the kinds, keeps every row and every other table as it was, keeps
// the columns, keys and the index of figures without a space, and its undo script takes it out
// again. The routes that store and print a line's graph are tried in reportFigures.test.ts and
// reports.test.ts.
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

function through(number: string): typeof env.TEST_MIGRATIONS {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (index < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return env.TEST_MIGRATIONS.slice(0, index + 1);
}

const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";

/** The table's shape as SQLite reports it: columns, foreign keys, indexes (by their columns). */
async function shape(db: D1Database): Promise<Row> {
  const indexes = await all<{ name: string; partial: number; unique: number; origin: string }>(db, "PRAGMA index_list(report_figures)");
  return {
    columns: await all(db, "PRAGMA table_info(report_figures)"),
    keys: await all(db, "PRAGMA foreign_key_list(report_figures)"),
    indexes: await Promise.all(
      indexes
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(async (i) => ({
          name: i.name.startsWith("sqlite_autoindex") ? "(primary key)" : i.name,
          unique: i.unique,
          partial: i.partial,
          origin: i.origin,
          columns: (await all<{ name: string }>(db, `PRAGMA index_info("${i.name}")`)).map((c) => c.name),
        })),
    ),
  };
}

describe("migration 0060, a classification line's graph among the report figures (ADR-286)", () => {
  const db = () => env.MIGRATION_DB;
  let tablesBefore: string[];
  let othersBefore: Row[];
  let rowsBefore: Record<string, Row[]>;
  let shapeBefore: Row;
  const rowsOf = async (names: string[]) => {
    const rows: Record<string, Row[]> = {};
    for (const name of names) rows[name] = await all(db(), `SELECT * FROM ${name} ORDER BY rowid`);
    return rows;
  };
  const others = () => all(db(), `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${INTERNAL} AND tbl_name <> 'report_figures' ORDER BY type, name`);
  const figures = () => all(db(), "SELECT * FROM report_figures ORDER BY run_id, kind, item");
  const aFigure = async () => (await all<Row>(db(), "SELECT * FROM report_figures LIMIT 1"))[0] ?? {};
  const insertLine = async () => {
    const one = await aFigure();
    await db()
      .prepare(
        `INSERT INTO report_figures (run_id, owner_id, kind, item, caption, position, width, height, size_bytes, space_id)
         VALUES (?, ?, 'line', 'line-1', 'Linearised von Mises along "Wall"', 9, 1600, 800, 33, ?)`,
      )
      .bind(one.run_id, one.owner_id, one.space_id)
      .run();
  };

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0049"));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), through("0059"));
    tablesBefore = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map(
      (t) => t.name,
    );
    othersBefore = await others();
    rowsBefore = await rowsOf(tablesBefore);
    shapeBefore = await shape(db());
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0060:", JSON.stringify(counts));
    // Before the migration the database refuses a line's figure.
    await expect(insertLine()).rejects.toThrow(/CHECK constraint failed/);
    await applyD1Migrations(db(), through("0060"));
  });

  it("keeps every row of every table, and every other table, index and trigger as it was", async () => {
    expect((rowsBefore.report_figures ?? []).length).toBeGreaterThan(3);
    expect(await rowsOf(tablesBefore)).toEqual(rowsBefore);
    expect(await others()).toEqual(othersBefore);
  });

  it("keeps the figures' columns in order, their keys and the index of figures without a space", async () => {
    const now = await shape(db());
    expect(now).toEqual(shapeBefore);
    expect((now.indexes as Row[]).map((i) => i.name)).toEqual(["report_figures_without_space", "(primary key)"]);
    expect(await all(db(), "PRAGMA foreign_key_check(report_figures)")).toEqual([]);
  });

  it("takes a line's figure and still refuses a kind it does not know", async () => {
    await insertLine();
    expect(await all(db(), "SELECT kind, item FROM report_figures WHERE kind = 'line'")).toEqual([{ kind: "line", item: "line-1" }]);
    const one = await aFigure();
    await expect(
      db()
        .prepare(
          `INSERT INTO report_figures (run_id, owner_id, kind, item, caption, position, width, height, size_bytes)
           VALUES (?, ?, 'mesh', 'x', 'x', 0, 1, 1, 1)`,
        )
        .bind(one.run_id, one.owner_id)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/);
  });

  it("is taken out by its undo script, which deletes the lines' figures only", async () => {
    await run(db(), script("0060-line-figures-undo.sql"));
    expect(await shape(db())).toEqual(shapeBefore);
    expect(await figures()).toEqual((rowsBefore.report_figures ?? []).slice().sort(byKey));
    expect(await others()).toEqual(othersBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0060%'")).toEqual([]);
    await expect(insertLine()).rejects.toThrow(/CHECK constraint failed/);
    // And the migration applies again.
    await applyD1Migrations(db(), through("0060"));
    await insertLine();
    expect(await all(db(), "SELECT COUNT(*) AS n FROM report_figures WHERE kind = 'line'")).toEqual([{ n: 1 }]);
  });
});

function byKey(a: Row, b: Row): number {
  const key = (r: Row) => `${String(r.run_id)}\u0000${String(r.kind)}\u0000${String(r.item)}`;
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
}
