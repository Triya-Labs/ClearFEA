// SPDX-License-Identifier: AGPL-3.0-or-later
// Migration 0058, a run's acknowledgement of its mesh's quality warnings (M20.9a, ADR-232): one
// column on runs, null for every run from before it, and its undo script takes it out again. Tried
// on a database filled as the workbench leaves one (spacesSeed.ts), so that every run row is kept as
// it was. The gate itself, at the API, is tried in runs.test.ts.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

const SCRIPTS = import.meta.glob("../scripts/0058-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function undo(): string[] {
  return (SCRIPTS["../scripts/0058-mesh-warnings-acknowledged-undo.sql"] ?? "")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

describe("migration 0058, a run's acknowledgement of its mesh's warnings (ADR-232)", () => {
  it("adds one column to runs, keeps every row, refuses any value but 1, and its undo script takes it out", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0058_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const { statements } = seedUsers(4);
    for (let start = 0; start < statements.length; start += 100) {
      await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
    }
    const columns = async () => (await db.prepare("PRAGMA table_info(runs)").all<{ name: string }>()).results.map((c) => c.name);
    const rows = async () => (await db.prepare("SELECT * FROM runs ORDER BY rowid").all<Row>()).results;
    const before = await columns();
    const rowsBefore = await rows();
    expect(rowsBefore.length).toBeGreaterThan(0);

    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...before, "mesh_warnings_acknowledged"]);
    const rowsAfter = await rows();
    // Every run from before reads as one whose user acknowledged nothing.
    expect(rowsAfter).toEqual(rowsBefore.map((row) => ({ ...row, mesh_warnings_acknowledged: null })));
    console.log(`| runs | ${rowsBefore.length} rows before | ${rowsAfter.length} rows after | 0 changed |`);
    const first = rowsBefore[0]?.id as string;
    await expect(db.prepare("UPDATE runs SET mesh_warnings_acknowledged = 0 WHERE id = ?").bind(first).run()).rejects.toThrow(/CHECK/);
    await db.prepare("UPDATE runs SET mesh_warnings_acknowledged = 1 WHERE id = ?").bind(first).run();
    await db.prepare("UPDATE runs SET mesh_warnings_acknowledged = NULL WHERE id = ?").bind(first).run();

    const statementsOfUndo = undo();
    expect(statementsOfUndo.length).toBe(2);
    await db.batch(statementsOfUndo.map((sql) => db.prepare(sql)));
    expect(await columns()).toEqual(before);
    expect(await rows()).toEqual(rowsBefore);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0058%'").all()).results).toEqual([]);
    // It applies again, to the same end.
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...before, "mesh_warnings_acknowledged"]);
  });
});
