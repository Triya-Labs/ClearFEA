// SPDX-License-Identifier: AGPL-3.0-or-later
// A mesh belongs to a preparation (M20.4b, SPEC 3.8 rule 5, 4.8; ADR-210 reading 7, ADR-223).
// Migration 0051 is tried on a database filled as the workbench leaves one (spacesSeed.ts) and
// migrated through 0050, with records of earlier code beside it that have no space: every mesh of
// a geometry with a first preparation must be given that preparation, nothing else may change,
// and the undo script takes it out again. Then the rule the database holds from the migration on.
//
// Only the migrations up to 0051 are applied to this database, and only what the workbench's own
// migrations make is compared: a later migration, or a server's own tables in the same database,
// does not fail these checks.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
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

/** The tables, indexes and triggers the workbench's own migrations up to 0051 make, so that a server's own are left out. */
const WORKBENCH_OBJECTS: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  const made = /\bCREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)/gi;
  const renamed = /\bRENAME\s+TO\s+["`[]?(\w+)/gi;
  for (const [path, text] of Object.entries(MIGRATIONS)) {
    if ((path.split("/").pop() ?? "") > "0051_~") continue;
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

const ADDED = ["index meshes_preparation_id", "trigger meshes_preparation_insert", "trigger meshes_preparation_update"];

/** A mesh row's columns but the new one. */
const withoutPreparation = (rows: Row[]) => rows.map(({ preparation_id: _p, ...row }) => row);

describe("migration 0051, a mesh belongs to a preparation (ADR-223)", () => {
  const db = () => env.MIGRATION_DB;
  let rowsBefore: Map<string, Row[]>;
  let schemaBefore: Awaited<ReturnType<typeof schemaOf>>;
  let rowsAfter: Map<string, Row[]>;

  const refused = async (sql: string, ...values: unknown[]) => {
    await expect(
      db()
        .prepare(sql)
        .bind(...values)
        .run(),
      sql,
    ).rejects.toThrow(/mesh must be made from a preparation of its own geometry/);
  };
  const first = async (geometryId: string) =>
    (await all<{ id: string }>(db(), "SELECT id FROM preparations WHERE geometry_id = ? AND number = 1", geometryId))[0]?.id ?? "";

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0049"));
    // Six users as the workbench leaves them, in their spaces, and two whose records earlier code
    // wrote without a space; then migration 0050 gives the first preparations.
    await run(db(), seedUsers(6).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await run(db(), seedUsers(2, "old").statements);
    await applyD1Migrations(db(), through("0050"));
    rowsBefore = await everyRow(db());
    schemaBefore = await schemaOf(db());
    await applyD1Migrations(db(), through("0051"));
    rowsAfter = await everyRow(db());
    const count = (rows: Map<string, Row[]>) => (rows.get("meshes") ?? []).length;
    const linked = (rowsAfter.get("meshes") ?? []).filter((m) => m.preparation_id !== null).length;
    // The rows before and after, for the pull request.
    console.log(`| meshes | ${count(rowsBefore)} rows before | ${count(rowsAfter)} rows after | ${linked} given a preparation |`);
  });

  it("is tried on meshes of every status, some of them without a space", () => {
    const meshes = rowsBefore.get("meshes") ?? [];
    expect(new Set(meshes.map((m) => m.status))).toEqual(new Set(["ready", "failed", "meshing"]));
    expect(meshes.some((m) => m.space_id === null)).toBe(true);
    expect(meshes.some((m) => m.space_id !== null)).toBe(true);
  });

  it("gives every mesh its geometry's first preparation where the geometry has one, and no other", () => {
    const preparations = rowsAfter.get("preparations") ?? [];
    let linked = 0;
    for (const mesh of rowsAfter.get("meshes") ?? []) {
      const own = preparations.find((p) => p.geometry_id === mesh.geometry_id && p.number === 1);
      expect(mesh.preparation_id, String(mesh.id)).toBe(own?.id ?? null);
      if (own !== undefined) {
        linked += 1;
        expect(own.space_id, String(mesh.id)).toBe(mesh.space_id);
      }
    }
    // Four meshes of each of the five users with work; earlier code's geometries have no first
    // preparation yet, so their meshes have none.
    expect(linked).toBe(20);
    for (const mesh of rowsAfter.get("meshes") ?? []) if (mesh.space_id === null) expect(mesh.preparation_id).toBeNull();
  });

  it("changes no other row, and in a mesh only its new column", () => {
    expect([...rowsAfter.keys()].sort()).toEqual([...rowsBefore.keys()].sort());
    for (const [table, before] of rowsBefore) {
      const after = rowsAfter.get(table) ?? [];
      expect(table === "meshes" ? withoutPreparation(after) : after, table).toEqual(before);
    }
  });

  it("changes no earlier column, index or rule, and adds one column, one index and two rules", async () => {
    const after = await schemaOf(db());
    for (const [name, sql] of schemaBefore.objects) {
      // SQLite keeps an added column in the table's own text.
      const kept = name === "table meshes" ? `${sql.slice(0, -1)}, preparation_id TEXT REFERENCES preparations (id) ON DELETE SET NULL)` : sql;
      expect(after.objects.get(name), name).toBe(kept);
    }
    expect([...after.objects.keys()].filter((name) => !schemaBefore.objects.has(name)).sort()).toEqual([...ADDED].sort());
    for (const [table, columns] of schemaBefore.columns) {
      const now = after.columns.get(table) ?? [];
      if (table === "meshes") {
        expect(now.slice(0, columns.length)).toEqual(columns);
        expect(now.slice(columns.length)).toMatchObject([{ name: "preparation_id", type: "TEXT", notnull: 0, dflt_value: null }]);
      } else expect(now, table).toEqual(columns);
    }
  });

  describe("from the migration on", () => {
    it("refuses a mesh made from a preparation of another geometry, when it is made or changed", async () => {
      await refused(
        `INSERT INTO meshes (id, owner_id, space_id, geometry_id, preparation_id, size, element_order, status)
         VALUES ('x1', 'u01', 'u01', 'u01-g1', ?, '{"value":5,"unit":"mm"}', 2, 'meshing')`,
        await first("u01-g4"),
      );
      await refused("UPDATE meshes SET preparation_id = ? WHERE id = 'u01-m1'", await first("u01-g4"));
      // Another user's preparation is another geometry's too, and a preparation that is not one.
      await refused("UPDATE meshes SET preparation_id = ? WHERE id = 'u01-m1'", await first("u02-g1"));
      await refused("UPDATE meshes SET preparation_id = 'nobody' WHERE id = 'u01-m1'");
    });

    it("still takes a mesh without a preparation, as earlier code writes one", async () => {
      const result = await db()
        .prepare(
          `INSERT INTO meshes (id, owner_id, space_id, geometry_id, size, element_order, status)
           VALUES ('u01-late', 'u01', 'u01', 'u01-g1', '{"value":5,"unit":"mm"}', 2, 'meshing')`,
        )
        .run();
      expect(result.meta.changes).toBe(1);
      expect(await all(db(), "SELECT preparation_id FROM meshes WHERE id = 'u01-late'")).toEqual([{ preparation_id: null }]);
      await db().prepare("DELETE FROM meshes WHERE id = 'u01-late'").run();
    });

    it("lets a preparation go while meshes were made from it, which then have none", async () => {
      // An unused first preparation goes when its geometry is imported again at another unit
      // (db/preparations.ts); one used by a simulation never goes. Here the database's own action.
      const geometry = "u01-g4";
      const preparation = await first(geometry);
      await db().prepare("UPDATE simulations SET preparation_id = NULL WHERE preparation_id = ?").bind(preparation).run();
      await db().prepare("DELETE FROM preparations WHERE id = ?").bind(preparation).run();
      expect(await all(db(), "SELECT preparation_id FROM meshes WHERE geometry_id = ?", geometry)).toEqual([{ preparation_id: null }]);
    });
  });

  it("is taken out by its undo script, which leaves every other row as it is", async () => {
    const rows = await everyRow(db());
    await run(db(), script("0051-mesh-preparations-undo.sql"));
    const schema = await schemaOf(db());
    expect([...schema.objects.keys()].sort()).toEqual([...schemaBefore.objects.keys()].sort());
    for (const [name, sql] of schemaBefore.objects) expect(schema.objects.get(name), name).toBe(sql);
    expect(schema.columns).toEqual(schemaBefore.columns);
    const after = await everyRow(db());
    expect([...after.keys()].sort()).toEqual([...rows.keys()].sort());
    for (const [table, kept] of after) {
      const was = rows.get(table) ?? [];
      expect(kept, table).toEqual(table === "meshes" ? withoutPreparation(was) : was);
    }
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0051_mesh_preparations.sql'")).toEqual([]);
  });
});
