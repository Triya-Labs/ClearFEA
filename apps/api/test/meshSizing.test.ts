// SPDX-License-Identifier: AGPL-3.0-or-later
// Migration 0054, the sizing set a mesh was made with (M20.4c, ADR-226): one column on meshes, null
// for every mesh made before it, and its undo script takes it out again. Tried on a database filled
// as the workbench leaves one (spacesSeed.ts), so that every mesh row is kept as it was.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

const SCRIPTS = import.meta.glob("../scripts/0054-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function undo(): string[] {
  return (SCRIPTS["../scripts/0054-mesh-sizing-set-undo.sql"] ?? "")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

describe("migration 0054, the sizing set of a mesh (ADR-226)", () => {
  it("adds one column to meshes, keeps every row, and its undo script takes it out again", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0054_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const { statements } = seedUsers(4);
    for (let start = 0; start < statements.length; start += 100) {
      await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
    }
    const columns = async () => (await db.prepare("PRAGMA table_info(meshes)").all<{ name: string }>()).results.map((c) => c.name);
    const rows = async () => (await db.prepare("SELECT * FROM meshes ORDER BY rowid").all<Row>()).results;
    const before = await columns();
    const rowsBefore = await rows();
    expect(rowsBefore.length).toBeGreaterThan(0);

    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...before, "sizing_set"]);
    const rowsAfter = await rows();
    // Every mesh from before reads as made without the sizing set.
    expect(rowsAfter).toEqual(rowsBefore.map((row) => ({ ...row, sizing_set: null })));
    console.log(`| meshes | ${rowsBefore.length} rows before | ${rowsAfter.length} rows after | 0 changed |`);

    const statementsOfUndo = undo();
    expect(statementsOfUndo.length).toBe(2);
    await db.batch(statementsOfUndo.map((sql) => db.prepare(sql)));
    expect(await columns()).toEqual(before);
    expect(await rows()).toEqual(rowsBefore);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0054%'").all()).results).toEqual([]);
    // It applies again, to the same end.
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...before, "sizing_set"]);
  });
});
