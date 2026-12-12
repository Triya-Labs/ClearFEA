// SPDX-License-Identifier: AGPL-3.0-or-later
// Migration 0057, a preparation's own name (M20.10b, ADR-210 reading 2, ADR-233): tried on a
// database filled as the workbench leaves one (spacesSeed.ts). It adds the names and changes no
// row; its rules refuse a name of another space than its preparation's and any change but the
// name; a preparation removed takes its name with it; the undo script takes it out again. The
// routes that read and write names are tried in prepareJobs.test.ts.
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

describe("migration 0057, preparation names (ADR-233)", () => {
  const db = () => env.MIGRATION_DB;
  let tablesBefore: string[];
  let objectsBefore: Row[];
  let rowsBefore: Record<string, Row[]>;
  const rowsOf = async (names: string[]) => {
    const rows: Record<string, Row[]> = {};
    for (const name of names) rows[name] = await all(db(), `SELECT * FROM ${name} ORDER BY rowid`);
    return rows;
  };

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0049"));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), through("0056"));
    tablesBefore = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map(
      (t) => t.name,
    );
    objectsBefore = await all(db(), `SELECT type, name, sql FROM sqlite_master WHERE ${INTERNAL} ORDER BY type, name`);
    rowsBefore = await rowsOf(tablesBefore);
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0057:", JSON.stringify(counts));
    await applyD1Migrations(db(), through("0057"));
  });

  it("adds the names and changes no row of any other table", async () => {
    expect((rowsBefore.preparations ?? []).length).toBeGreaterThan(1);
    expect(await rowsOf(tablesBefore)).toEqual(rowsBefore);
    expect(await all(db(), "SELECT COUNT(*) AS n FROM preparation_names")).toEqual([{ n: 0 }]);
  });

  it("keeps a name in its preparation's space, changes only the name, and loses it with its preparation", async () => {
    const [first, second] = await all<{ id: string; space_id: string; owner_id: string; geometry_id: string }>(
      db(),
      "SELECT p.id, p.space_id, p.owner_id, p.geometry_id FROM preparations p ORDER BY p.space_id, p.rowid",
    );
    if (first === undefined || second === undefined) throw new Error("The seed has fewer than two preparations.");
    const name = (preparation: string, space: string, text: string) =>
      db()
        .prepare("INSERT INTO preparation_names (preparation_id, owner_id, space_id, name) VALUES (?, ?, ?, ?)")
        .bind(preparation, first.owner_id, space, text)
        .run();
    const other = (await all<{ id: string }>(db(), "SELECT id FROM spaces WHERE id <> ? LIMIT 1", first.space_id))[0]?.id;
    await expect(name(first.id, other ?? "nowhere", "Elsewhere")).rejects.toThrow(/preparation's space/);
    await expect(name(first.id, first.space_id, "   ")).rejects.toThrow(/CHECK constraint/);
    await name(first.id, first.space_id, "Halved");
    await expect(name(first.id, first.space_id, "Twice")).rejects.toThrow(/UNIQUE|PRIMARY KEY/);
    await db().prepare("UPDATE preparation_names SET name = 'Halved again' WHERE preparation_id = ?").bind(first.id).run();
    expect(await all(db(), "SELECT name FROM preparation_names")).toEqual([{ name: "Halved again" }]);
    await expect(db().prepare("UPDATE preparation_names SET space_id = ? WHERE preparation_id = ?").bind(other, first.id).run()).rejects.toThrow(
      /only a preparation's name changes/,
    );
    await expect(db().prepare("UPDATE preparation_names SET preparation_id = ? WHERE preparation_id = ?").bind(second.id, first.id).run()).rejects.toThrow(
      /only a preparation's name changes/,
    );
    // A preparation removed (a first one no simulation uses, when its geometry is imported again,
    // ADR-211) takes its name with it.
    await db()
      .prepare(
        `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, folder)
         VALUES ('gone', ?1, ?2, ?3, 99, '{"version":1,"steps":[]}', 'preparations/gone')`,
      )
      .bind(first.owner_id, first.space_id, first.geometry_id)
      .run();
    await name("gone", first.space_id, "Short-lived");
    await db().prepare("DELETE FROM preparations WHERE id = 'gone'").run();
    expect(await all(db(), "SELECT preparation_id FROM preparation_names")).toEqual([{ preparation_id: first.id }]);
  });

  it("is taken out by its undo script", async () => {
    await run(db(), script("0057-preparation-names-undo.sql"));
    expect(await all(db(), `SELECT type, name, sql FROM sqlite_master WHERE ${INTERNAL} ORDER BY type, name`)).toEqual(objectsBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0057_preparation_names.sql'")).toEqual([]);
  });
});
