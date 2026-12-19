// SPDX-License-Identifier: AGPL-3.0-or-later
// Migration 0067, the event of a load of an example or verification case that did not meet its
// checks (M24.9, ADR-338): tried on a database filled as the workbench leaves one (spacesSeed.ts).
// It makes the event log again with 'example_not_stored' among the kinds, keeps every row with
// its id, every other table and the counter of ids, keeps the columns, keys and indexes, and its
// undo script takes it out again. The route that raises the event is tried in examples.test.ts.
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
  const indexes = await all<{ name: string; partial: number; unique: number; origin: string }>(db, "PRAGMA index_list(events)");
  return {
    columns: await all(db, "PRAGMA table_info(events)"),
    keys: await all(db, "PRAGMA foreign_key_list(events)"),
    indexes: await Promise.all(
      indexes
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(async (i) => ({
          name: i.name,
          unique: i.unique,
          partial: i.partial,
          origin: i.origin,
          columns: (await all<{ name: string }>(db, `PRAGMA index_info("${i.name}")`)).map((c) => c.name),
        })),
    ),
  };
}

describe("migration 0067, the event of a load that did not meet its checks (ADR-338)", () => {
  const db = () => env.MIGRATION_DB;
  let tablesBefore: string[];
  let othersBefore: Row[];
  let rowsBefore: Record<string, Row[]>;
  let shapeBefore: Row;
  let counterBefore = 0;
  const rowsOf = async (names: string[]) => {
    const rows: Record<string, Row[]> = {};
    for (const name of names) rows[name] = await all(db(), `SELECT * FROM ${name} ORDER BY rowid`);
    return rows;
  };
  const others = () => all(db(), `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${INTERNAL} AND tbl_name <> 'events' ORDER BY type, name`);
  const counter = async () => (await all<{ seq: number }>(db(), "SELECT seq FROM sqlite_sequence WHERE name = 'events'"))[0]?.seq ?? null;
  const raise = (kind: string) =>
    db().prepare("INSERT INTO events (kind, level, message) VALUES (?, 'warning', 'The example V-01 was loaded again.') RETURNING id").bind(kind).first<{ id: number }>();

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0049"));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    // Every migration before this one: 0066, which was merged after it, adds rows of settings.
    await applyD1Migrations(db(), through("0066"));
    // The newest event goes, so the counter is past the largest id the table still holds.
    await db().prepare("DELETE FROM events WHERE id = (SELECT MAX(id) FROM events)").run();
    counterBefore = (await counter()) ?? 0;
    tablesBefore = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map(
      (t) => t.name,
    );
    othersBefore = await others();
    rowsBefore = await rowsOf(tablesBefore);
    shapeBefore = await shape(db());
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0067:", JSON.stringify(counts), "event counter:", counterBefore);
    // Before the migration the database refuses the new kind.
    await expect(raise("example_not_stored")).rejects.toThrow(/CHECK constraint failed/);
    await applyD1Migrations(db(), through("0067"));
  });

  it("keeps every row of every table with its id, every other table, index and trigger, and the counter", async () => {
    expect((rowsBefore.events ?? []).length).toBeGreaterThan(1);
    const largest = Math.max(...(rowsBefore.events ?? []).map((row) => Number(row.id)));
    expect(counterBefore).toBeGreaterThan(largest);
    expect(await rowsOf(tablesBefore)).toEqual(rowsBefore);
    expect(await others()).toEqual(othersBefore);
    expect(await counter()).toBe(counterBefore);
    expect(await all(db(), "SELECT name FROM sqlite_sequence WHERE name LIKE 'events%'")).toEqual([{ name: "events" }]);
  });

  it("keeps the event log's columns in order, its keys and its three indexes", async () => {
    expect(await shape(db())).toEqual(shapeBefore);
    expect((shapeBefore.indexes as Row[]).map((i) => i.name)).toEqual(["events_at", "events_kind_at", "events_user_at"]);
    expect(await all(db(), "PRAGMA foreign_key_check(events)")).toEqual([]);
  });

  it("takes the new kind, with an id never given before, and still refuses a kind it does not know", async () => {
    const raised = await raise("example_not_stored");
    expect(raised?.id).toBe(counterBefore + 1);
    await expect(raise("example_stored")).rejects.toThrow(/CHECK constraint failed/);
    await db().prepare("DELETE FROM events WHERE kind = 'example_not_stored'").run();
  });

  it("is taken out by its undo script, which deletes the new kind's events only", async () => {
    await raise("example_not_stored");
    const counterAfter = (await counter()) ?? 0;
    await run(db(), script("0067-example-events-undo.sql"));
    expect(await shape(db())).toEqual(shapeBefore);
    expect(await all(db(), "SELECT * FROM events ORDER BY rowid")).toEqual(rowsBefore.events);
    expect(await others()).toEqual(othersBefore);
    expect(await counter()).toBe(counterAfter);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0067%'")).toEqual([]);
    await expect(raise("example_not_stored")).rejects.toThrow(/CHECK constraint failed/);
    // And the migration applies again.
    await applyD1Migrations(db(), through("0067"));
    expect((await raise("example_not_stored"))?.id).toBe(counterAfter + 1);
  });
});
