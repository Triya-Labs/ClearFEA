// SPDX-License-Identifier: AGPL-3.0-or-later
// Spaces, the first of two steps (M19.4a, SPEC 14.2 and 17.7, ADR-174). Migration 0042 is applied
// to a database filled as the workbench leaves one (spacesSeed.ts): every row must come through
// as it was, every space-owned record must be in its owner's personal space, and every stored
// file must be found under its record's space. Then what holds from the migration on: a new user
// gets a personal space with the user row, every insert of the data-access layer writes the
// space, the repair gives a space to records that older code made, and the undo script leaves
// the database as migration 0041 left it.
import type { ReportJobParams, SimulationSpec } from "@clearfea/spec";
import { defaultReportOptions } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { duplicateFolder } from "../src/db/duplicate";
import { createGeometry, geometryKey } from "../src/db/geometries";
import { createJob } from "../src/db/jobs";
import { saveMaterial } from "../src/db/materials";
import { createMesh, linkMesh, meshKey } from "../src/db/meshes";
import { exportRecords, pictureKey } from "../src/db/profile";
import { createFolder, createProject, userProject } from "../src/db/projects";
import { thumbnailFileKey } from "../src/db/storedFiles";
import { figureKey, logoKey, saveCompanyName, saveFigure, saveLogo, saveReportOptions } from "../src/db/report";
import { queueReport, reportKey } from "../src/db/reports";
import { createRun, type RunFile, runKey } from "../src/db/runs";
import { createShareLink, newShareToken } from "../src/db/shareLinks";
import { createSimulation } from "../src/db/simulations";
import { personalSpaceId, SYSTEM_SPACE_ID } from "../src/db/users";
import { saveView } from "../src/db/views";
import { ensureVerificationUser, VERIFICATION_USER_ID } from "../src/session/verification";
import { type Seed, seedUsers, type StoredFile } from "./spacesSeed";

/** The tables whose records belong to a space (ADR-174 item 2). */
const SPACE_OWNED = [
  "projects",
  "folders",
  "geometries",
  "simulations",
  "meshes",
  "simulation_meshes",
  "runs",
  "materials",
  "views",
  "report_options",
  "report_branding",
  "report_figures",
  "share_links",
  "jobs",
];

type Row = Record<string, unknown>;

/** The statements of an SQL file without triggers: comment lines dropped, split at the semicolons. */
function statementsOf(sql: string): string[] {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true });
const script = (name: string): string[] => {
  const text = SCRIPTS[`../scripts/${name}`];
  if (text === undefined) throw new Error(`apps/api/scripts/${name} is missing.`);
  return statementsOf(text);
};

async function all<T = Row>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...values).all<T>()).results;
}

/** Runs statements in batches, in order. */
async function run(db: D1Database, statements: string[]): Promise<void> {
  for (let start = 0; start < statements.length; start += 100) {
    await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
  }
}

/** What the database keeps for itself and for its migrations: not made by any migration. */
const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";

const MIGRATIONS = import.meta.glob("../migrations/*.sql", { query: "?raw", import: "default", eager: true });

/**
 * The names of the tables, indexes and triggers that the workbench's own migrations make. A server
 * that builds on the workbench may keep tables of its own in the same database, made by migrations
 * of its own; the checks below compare the workbench's own tables and leave a server's own tables
 * out, so that the suite passes on such a server and still fails on any change to the workbench's.
 */
const WORKBENCH_OBJECTS: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  const made = /\bCREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)/gi;
  const renamed = /\bRENAME\s+TO\s+["`[]?(\w+)/gi;
  for (const text of Object.values(MIGRATIONS)) {
    const sql = text.replace(/--.*$/gm, "");
    for (const match of [...sql.matchAll(made), ...sql.matchAll(renamed)]) names.add((match[1] ?? "").toLowerCase());
  }
  return names;
})();

const isWorkbench = (name: unknown): boolean => WORKBENCH_OBJECTS.has(String(name).toLowerCase());

async function tables(db: D1Database): Promise<string[]> {
  const found = await all<{ name: string }>(db, `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`);
  return found.map((t) => t.name).filter(isWorkbench);
}

/** Every row of every table of the workbench, whole, in the order the rows were stored. */
async function everyRow(db: D1Database): Promise<Map<string, Row[]>> {
  const rows = new Map<string, Row[]>();
  for (const table of await tables(db)) rows.set(table, await all(db, `SELECT * FROM ${table} ORDER BY rowid`));
  return rows;
}

/** Every table, index and trigger of the workbench as the database describes it, and each table's columns. */
async function schemaOf(db: D1Database) {
  const objects = (await all(db, `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${INTERNAL} ORDER BY type, name`)).filter((o) =>
    isWorkbench(o.name),
  );
  const columns = new Map<string, Row[]>();
  for (const table of await tables(db)) columns.set(table, await all(db, `PRAGMA table_info(${table})`));
  return { objects, columns };
}

/**
 * A server's own tables, as a server that builds on the workbench may keep them in the same
 * database: one made before migration 0042 (with rows that name a user), one after it.
 */
const SERVER_BEFORE = [
  "CREATE TABLE server_notes (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, note TEXT NOT NULL)",
  "CREATE INDEX server_notes_user ON server_notes (user_id)",
  "INSERT INTO server_notes (user_id, note) VALUES ('u01', 'first'), ('u02', 'second')",
];
const SERVER_AFTER = ["CREATE TABLE server_log (at TEXT NOT NULL, entry TEXT NOT NULL)", "CREATE INDEX server_log_at ON server_log (at)"];
const SERVER_OBJECTS = ["index server_log_at", "index server_notes_user", "table server_log", "table server_notes"];

/**
 * The migrations up to and including 0042. The checks below try migration 0042 alone: a later
 * migration of the workbench, or a server's own migrations after it, may change the schema without
 * failing them.
 */
function through0042(migrations: typeof env.TEST_MIGRATIONS): typeof env.TEST_MIGRATIONS {
  const index = migrations.findIndex((m) => m.name.startsWith("0042_"));
  if (index < 1) throw new Error("Migration 0042 is missing from apps/api/migrations.");
  return migrations.slice(0, index + 1);
}

const withoutSpace = (rows: Row[]): Row[] => rows.map(({ space_id: _space, ...row }) => row);

describe("migration 0042, spaces (ADR-174)", () => {
  const db = () => env.MIGRATION_DB;
  let seed: Seed;
  let rowsBefore: Map<string, Row[]>;
  let schemaBefore: Awaited<ReturnType<typeof schemaOf>>;
  let keysBefore: string[];

  async function storedKeys(): Promise<string[]> {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await env.FILES.list({ prefix: "owners/", cursor, limit: 1000 });
      keys.push(...page.objects.map((object) => object.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor !== undefined);
    return keys.sort();
  }

  beforeAll(async () => {
    const migrations = through0042(env.TEST_MIGRATIONS);
    await applyD1Migrations(db(), migrations.slice(0, -1));
    // Six users: five with work of every kind, three of them signed in with Google, and one with
    // an account and nothing else.
    seed = seedUsers(6);
    await run(db(), [
      ...seed.statements,
      // What a server holds beside its users: the verification account, the allowlist, a host.
      `INSERT INTO users (id, login, name) VALUES ('${VERIFICATION_USER_ID}', 'verification', 'Verification account (live checks)')`,
      "INSERT INTO allowed_emails (email) VALUES ('colleague@example.test')",
      "INSERT INTO hosts (name, first_seen_at, last_seen_at) VALUES ('solver-1', '2026-11-01T00:00:00.000Z', '2026-11-22T00:00:00.000Z')",
      // A server's own table and index, made by a migration of its own before 0042.
      ...SERVER_BEFORE,
    ]);
    for (const file of seed.files) await env.FILES.put(file.key, file.key);
    rowsBefore = await everyRow(db());
    schemaBefore = await schemaOf(db());
    keysBefore = await storedKeys();
    await applyD1Migrations(db(), migrations);
    // And another, made by a migration of the server's own after 0042.
    await run(db(), SERVER_AFTER);
  });

  it("is tried on a database with rows in every table that names an owner", () => {
    for (const table of [...SPACE_OWNED, "ledger_entries", "retired_storage_charges", "job_logs", "job_stats", "events", "auth_sessions"]) {
      expect(rowsBefore.get(table)?.length, table).toBeGreaterThan(0);
    }
    expect(rowsBefore.get("users")).toHaveLength(7);
    expect(new Set(rowsBefore.get("jobs")?.map((job) => job.status))).toEqual(
      new Set(["queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"]),
    );
    expect(keysBefore).toHaveLength(seed.files.length);
    expect(keysBefore.length).toBeGreaterThan(150);
  });

  it("is tried alone, whatever migrations come after it", async () => {
    const tried = through0042(env.TEST_MIGRATIONS);
    expect(tried.at(-1)?.name).toMatch(/^0042_/);
    // A later migration that changes the workbench's tables is not applied by these checks.
    const later = { name: "0043_a_later_change.sql", queries: ["ALTER TABLE projects ADD COLUMN later TEXT", "CREATE TABLE later_records (id TEXT)"] };
    expect(through0042([...env.TEST_MIGRATIONS, later])).toEqual(tried);
    const applied = await all<{ name: string }>(db(), "SELECT name FROM d1_migrations ORDER BY id");
    expect(applied.map((m) => m.name)).toEqual(tried.map((m) => m.name));
  });

  it("is tried beside a server's own tables, and leaves only those out of the comparison", async () => {
    const present = await all<{ type: string; name: string }>(db(), `SELECT type, name FROM sqlite_master WHERE ${INTERNAL} ORDER BY name`);
    const server = present.filter((o) => !isWorkbench(o.name)).map((o) => `${o.type} ${o.name}`);
    // The server's tables and indexes are in the database while the checks below run, and the
    // comparison leaves them out (where this suite runs on a server, that server's own as well).
    expect(server).toEqual(expect.arrayContaining(SERVER_OBJECTS));
    // Every table, index and trigger of the workbench is one its migrations make, so none is left
    // out: the spaces table, its indexes and trigger, and every table from before.
    for (const name of ["users", "projects", "jobs", "ledger_entries", "spaces", "spaces_owner_id", "users_personal_space"]) {
      expect(isWorkbench(name), name).toBe(true);
    }
    expect(present.filter((o) => isWorkbench(o.name)).length).toBeGreaterThan(70);
    for (const object of SERVER_OBJECTS) {
      const name = object.split(" ")[1];
      expect(isWorkbench(name), name).toBe(false);
      expect(rowsBefore.has(String(name)), name).toBe(false);
      expect(schemaBefore.objects.some((o) => o.name === name), name).toBe(false);
    }
    expect(await all(db(), "SELECT COUNT(*) AS n FROM server_notes")).toEqual([{ n: 2 }]);
  });

  it("keeps every table and every row as it was, and adds only the space column and the spaces table", async () => {
    const rowsAfter = await everyRow(db());
    expect([...rowsAfter.keys()]).toEqual([...rowsBefore.keys(), "spaces"].sort());
    for (const [table, before] of rowsBefore) {
      const after = rowsAfter.get(table) ?? [];
      expect(after.length, `${table}: rows`).toBe(before.length);
      const owned = SPACE_OWNED.includes(table);
      for (const [i, row] of after.entries()) {
        expect("space_id" in row, `${table}: has the column`).toBe(owned);
        const { space_id: _space, ...rest } = row;
        expect(rest, `${table} row ${i}`).toEqual(before[i]);
      }
    }
  });

  it("adds the column last, with a reference to the space, and changes no other column", async () => {
    const after = await schemaOf(db());
    for (const [table, before] of schemaBefore.columns) {
      const columns = after.columns.get(table) ?? [];
      if (!SPACE_OWNED.includes(table)) {
        expect(columns, table).toEqual(before);
        continue;
      }
      expect(columns.slice(0, -1), table).toEqual(before);
      expect(columns.at(-1), table).toMatchObject({ name: "space_id", type: "TEXT", notnull: 0, dflt_value: null, pk: 0 });
      expect(await all(db(), `PRAGMA foreign_key_list(${table})`), table).toContainEqual(
        expect.objectContaining({ table: "spaces", from: "space_id", to: "id" }),
      );
    }
    // Nothing that was there is gone: every index and trigger from before, as it was.
    for (const object of schemaBefore.objects.filter((o) => o.type !== "table")) {
      expect(after.objects, String(object.name)).toContainEqual(object);
    }
    const added = after.objects.filter((o) => !schemaBefore.objects.some((b) => b.name === o.name)).map((o) => `${o.type} ${o.name}`);
    expect(added.sort()).toEqual([
      "index folders_space_parent",
      "index geometries_space_id",
      "index jobs_space_id",
      "index materials_space_name",
      "index meshes_space_id",
      "index meshes_space_settings_hash",
      "index projects_space_folder",
      "index projects_space_id",
      "index report_branding_space_id",
      "index runs_space_id",
      "index share_links_space_id",
      "index simulations_space_id",
      "index spaces_one_system",
      "index spaces_owner_id",
      "table spaces",
      "trigger users_personal_space",
    ]);
  });

  it("gives every user one personal space, with the user's id, and makes the one system space", async () => {
    const users = await all<{ id: string; created_at: string }>(db(), "SELECT id, created_at FROM users ORDER BY id");
    const spaces = await all(db(), "SELECT id, kind, owner_id, created_at FROM spaces WHERE kind = 'personal' ORDER BY id");
    expect(spaces).toEqual(users.map((user) => ({ id: user.id, kind: "personal", owner_id: user.id, created_at: user.created_at })));
    expect(await all(db(), "SELECT id, kind, owner_id FROM spaces WHERE kind <> 'personal'")).toEqual([
      { id: SYSTEM_SPACE_ID, kind: "system", owner_id: null },
    ]);
    for (const user of users) expect(personalSpaceId(user.id)).toBe(user.id);
  });

  it("puts every space-owned record in its owner's personal space", async () => {
    for (const table of SPACE_OWNED) {
      const rows = await all<{ owner_id: string; space_id: string | null; kind: string | null; space_owner: string | null }>(
        db(),
        `SELECT t.owner_id, t.space_id, s.kind, s.owner_id AS space_owner FROM ${table} t LEFT JOIN spaces s ON s.id = t.space_id`,
      );
      expect(rows.length, table).toBe(rowsBefore.get(table)?.length);
      for (const row of rows) {
        expect(row, table).toEqual({ owner_id: row.owner_id, space_id: row.owner_id, kind: "personal", space_owner: row.owner_id });
      }
    }
  });

  /** The key of a seeded file as the key functions give it for the space of its record. */
  async function keyBySpace(file: StoredFile): Promise<string> {
    const space = async (sql: string, ...values: unknown[]) =>
      (await db().prepare(sql).bind(...values).first<{ space_id: string | null }>())?.space_id ?? "no-space";
    switch (file.of) {
      case "user":
        return pictureKey(file.userId);
      case "project":
        // A thumbnail stored before M20.3e, at thumbnail.png in its project's folder.
        return thumbnailFileKey({ id: file.id, spaceId: await space("SELECT space_id FROM projects WHERE id = ?", file.id), thumbnailAt: "stored", thumbnailKey: null }) ?? "";
      case "geometry":
        return geometryKey(await space("SELECT space_id FROM geometries WHERE id = ?", file.id), file.id, file.file);
      case "mesh":
        return meshKey(await space("SELECT space_id FROM meshes WHERE id = ?", file.id), file.id, file.file);
      case "run":
        return runKey(await space("SELECT space_id FROM runs WHERE id = ?", file.id), file.id, file.file as RunFile);
      case "report":
        return reportKey(await space("SELECT space_id FROM jobs WHERE id = ?", file.id), file.runId, file.id, file.format);
      case "figure":
        return figureKey(
          await space("SELECT space_id FROM report_figures WHERE run_id = ? AND kind = ? AND item = ?", file.runId, file.kind, file.item),
          file.runId,
          file.kind,
          file.item,
        );
      case "logo":
        return logoKey(await space("SELECT space_id FROM report_branding WHERE owner_id = ?", file.ownerId));
    }
  }

  it("finds every stored file under its record's space, where it was", async () => {
    expect(await storedKeys()).toEqual(keysBefore);
    for (const file of seed.files) {
      const key = await keyBySpace(file);
      expect(key).toBe(file.key);
      expect(await env.FILES.head(key), key).not.toBeNull();
    }
  });

  it("makes a new user's personal space with the user row, and removes it with the user", async () => {
    await db().prepare("INSERT INTO users (id, login, name) VALUES ('new-user', 'new-user', 'New user')").run();
    expect(await all(db(), "SELECT id, kind, owner_id FROM spaces WHERE owner_id = 'new-user'")).toEqual([
      { id: "new-user", kind: "personal", owner_id: "new-user" },
    ]);
    // Writing the row again (the seed does, to reset its users) makes no second space.
    await db().prepare("INSERT INTO users (id, login, name) VALUES ('new-user', 'new-user', 'New') ON CONFLICT (id) DO UPDATE SET name = excluded.name").run();
    expect(await all(db(), "SELECT id FROM spaces WHERE owner_id = 'new-user'")).toHaveLength(1);
    await db().prepare("DELETE FROM users WHERE id = 'new-user'").run();
    expect(await all(db(), "SELECT id FROM spaces WHERE id = 'new-user'")).toEqual([]);
  });

  it("gives the system account no personal space: its space is the system space", async () => {
    await db().prepare("INSERT INTO users (id, login, name) VALUES (?, 'system', 'Examples (system account)')").bind(SYSTEM_SPACE_ID).run();
    expect(await all(db(), "SELECT id, kind, owner_id FROM spaces WHERE id = ? OR owner_id = ?", SYSTEM_SPACE_ID, SYSTEM_SPACE_ID)).toEqual([
      { id: SYSTEM_SPACE_ID, kind: "system", owner_id: null },
    ]);
    // A record it makes is in the system space, and its files are under the space's id.
    await db()
      .prepare("INSERT INTO projects (id, owner_id, space_id, name) VALUES ('example-1', ?1, ?1, 'Plate with a hole')")
      .bind(SYSTEM_SPACE_ID)
      .run();
    expect(await all(db(), "SELECT s.kind FROM projects p JOIN spaces s ON s.id = p.space_id WHERE p.id = 'example-1'")).toEqual([{ kind: "system" }]);
    expect(thumbnailFileKey({ id: "example-1", spaceId: SYSTEM_SPACE_ID, thumbnailAt: "stored", thumbnailKey: null })).toBe(
      `owners/${SYSTEM_SPACE_ID}/projects/example-1/thumbnail.png`,
    );
    // Removing the account removes its records and leaves the space.
    await db().prepare("DELETE FROM users WHERE id = ?").bind(SYSTEM_SPACE_ID).run();
    expect(await all(db(), "SELECT id FROM spaces WHERE id = ?", SYSTEM_SPACE_ID)).toHaveLength(1);
    expect(await all(db(), "SELECT id FROM projects WHERE id = 'example-1'")).toEqual([]);
  });

  it("refuses a space or a record that breaks the rules of the table", async () => {
    const refused = (pattern: RegExp, sql: string, ...values: unknown[]) =>
      expect(db().prepare(sql).bind(...values).run(), sql).rejects.toThrow(pattern);
    // A second system space; a personal space under another id; a system space with an owner.
    await refused(/UNIQUE/, "INSERT INTO spaces (id, kind, owner_id) VALUES ('another-system', 'system', NULL)");
    await refused(/CHECK/, "INSERT INTO spaces (id, kind, owner_id) VALUES ('second-space', 'personal', 'u01')");
    await refused(/CHECK/, "INSERT INTO spaces (id, kind, owner_id) VALUES ('ownerless', 'personal', NULL)");
    await refused(/CHECK/, "INSERT INTO spaces (id, kind, owner_id) VALUES ('owned-system', 'system', 'u01')");
    await refused(/UNIQUE/, "INSERT INTO spaces (id, kind, owner_id) VALUES ('u01', 'personal', 'u01')");
    // A space of a user who does not exist; a record in a space that does not exist.
    await refused(/FOREIGN KEY/, "INSERT INTO spaces (id, kind, owner_id) VALUES ('nobody', 'personal', 'nobody')");
    await refused(/FOREIGN KEY/, "INSERT INTO projects (id, owner_id, space_id, name) VALUES ('stray', 'u01', 'no-such-space', 'Stray')");
    await refused(/FOREIGN KEY/, "UPDATE jobs SET space_id = 'no-such-space' WHERE owner_id = 'u01'");
    // A space that holds records cannot be removed, nor the system space's place taken.
    await refused(/FOREIGN KEY/, "DELETE FROM spaces WHERE id = 'u01'");
    expect(await all(db(), "SELECT COUNT(*) AS n FROM spaces")).toEqual([{ n: 8 }]);
  });

  it("repairs records that code from before the migration made, and changes nothing else", async () => {
    // Two more users whose records are written as the earlier code writes them: without a space.
    const late = seedUsers(2, "late");
    await run(db(), late.statements);
    const withoutASpace = async () => {
      const counts: Record<string, number> = {};
      for (const table of SPACE_OWNED) {
        const [row] = await all<{ n: number }>(db(), `SELECT COUNT(*) AS n FROM ${table} WHERE space_id IS NULL`);
        if (row !== undefined && row.n > 0) counts[table] = row.n;
      }
      return counts;
    };
    // The users still got their personal spaces; their records have none.
    expect(await all(db(), "SELECT id FROM spaces WHERE id LIKE 'late%' ORDER BY id")).toEqual([{ id: "late01" }, { id: "late02" }]);
    expect(Object.keys(await withoutASpace()).sort()).toEqual([...SPACE_OWNED].sort());
    const before = await everyRow(db());

    await run(db(), script("0042-spaces-repair.sql"));
    expect(await withoutASpace()).toEqual({});
    const after = await everyRow(db());
    for (const [table, rows] of before) {
      expect(withoutSpace(after.get(table) ?? []), table).toEqual(withoutSpace(rows));
      // A record that had a space keeps it; one that had none has its owner's.
      for (const [i, row] of rows.entries()) {
        if ("space_id" in row) expect(after.get(table)?.[i]?.space_id, table).toBe(row.space_id ?? row.owner_id);
      }
    }
    // A second run finds nothing to do.
    for (const sql of script("0042-spaces-repair.sql")) expect((await db().prepare(sql).run()).meta.changes, sql).toBe(0);
  });

  it("is taken out by the undo script, which leaves the database as migration 0041 left it", async () => {
    const before = await everyRow(db());
    await run(db(), script("0042-spaces-undo.sql"));

    expect(await schemaOf(db())).toEqual(schemaBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0042%'")).toEqual([]);
    const after = await everyRow(db());
    expect([...after.keys()]).toEqual([...rowsBefore.keys()]);
    for (const [table, rows] of after) expect(rows, table).toEqual(withoutSpace(before.get(table) ?? []));
    // The rows the migration found are still as they were before it.
    for (const [table, rows] of rowsBefore) expect(after.get(table)?.slice(0, rows.length), table).toEqual(rows);

    // And the migration applies again, to the same end.
    await applyD1Migrations(db(), through0042(env.TEST_MIGRATIONS));
    for (const table of SPACE_OWNED) {
      expect(await all(db(), `SELECT COUNT(*) AS n FROM ${table} WHERE space_id IS NOT owner_id`), table).toEqual([{ n: 0 }]);
    }
    expect(await all(db(), "SELECT COUNT(*) AS n FROM spaces")).toEqual([{ n: 10 }]);
  });
});

describe("spaces from the migration on", () => {
  const ALICE = "00000000-0000-4000-8000-00000000a11c";
  const BOB = "00000000-0000-4000-8000-000000000b0b";
  const db = () => env.DB;

  beforeAll(async () => {
    await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  });

  it("gives the seeded users and the verification account their personal spaces", async () => {
    await ensureVerificationUser(db());
    await ensureVerificationUser(db());
    expect(await all(db(), "SELECT id, kind, owner_id FROM spaces ORDER BY id")).toEqual([
      { id: BOB, kind: "personal", owner_id: BOB },
      { id: ALICE, kind: "personal", owner_id: ALICE },
      { id: VERIFICATION_USER_ID, kind: "personal", owner_id: VERIFICATION_USER_ID },
      { id: SYSTEM_SPACE_ID, kind: "system", owner_id: null },
    ]);
  });

  it("writes the space in every statement of the API that inserts a space-owned record", () => {
    const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true });
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const inserts = new RegExp(`INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO\\s+(${SPACE_OWNED.join("|")})\\s*\\(([^)]*)\\)`, "gi");
    const found: string[] = [];
    const missing: string[] = [];
    for (const [path, text] of Object.entries(sources)) {
      for (const match of text.matchAll(inserts)) {
        const columns = (match[2] ?? "").split(",").map((column) => column.trim());
        found.push(`${path}: ${match[1]}`);
        if (columns[0] !== "space_id" && !columns.includes("space_id")) missing.push(`${path}: ${match[1]}`);
      }
      // An insert without a column list would not say which columns it writes.
      expect(text, path).not.toMatch(new RegExp(`INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO\\s+(${SPACE_OWNED.join("|")})\\s+(?:VALUES|SELECT|DEFAULT)`, "i"));
      expect(text, path).not.toMatch(new RegExp(`REPLACE\\s+INTO\\s+(${SPACE_OWNED.join("|")})\\b`, "i"));
    }
    expect(missing).toEqual([]);
    // 24 since M19.4a, and nine more for the copy of an example (M19.7c, db/duplicate.ts copyExample).
    expect(found).toHaveLength(33);
    expect(new Set(found.map((entry) => entry.split(": ")[1]))).toEqual(new Set(SPACE_OWNED));
  });

  it("puts every record the data-access layer makes in its maker's personal space", async () => {
    const spec = (geometryId: string): SimulationSpec => ({ ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId });
    // Alice: a folder, a project in it, a geometry, a simulation, a mesh, a run and all that hangs off them.
    const folder = await createFolder(db(), ALICE, { id: crypto.randomUUID(), name: "Vessels", parentId: null });
    const project = await createProject(db(), ALICE, { id: crypto.randomUUID(), name: "Nozzle", folderId: folder?.id ?? null });
    if (folder === null || project === null) throw new Error("The folder or the project was not made.");
    const { geometry } = await createGeometry(db(), ALICE, {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "nozzle.step",
      sizeBytes: 1,
      sha256: "0".repeat(64),
    });
    await db().prepare("UPDATE geometries SET status = 'ready', scaling = 1 WHERE id = ?").bind(geometry.id).run();
    const simulation = await createSimulation(db(), ALICE, { id: crypto.randomUUID(), name: "Pressure", spec: spec(geometry.id) });
    if (simulation === null) throw new Error("The simulation was not made.");
    const { mesh } = await createMesh(db(), ALICE, {
      geometryId: geometry.id,
      preparationId: simulation.preparationId,
      preparationFolder: null,
      scaling: 1,
      size: { value: 5, unit: "mm" },
      order: 2,
      local: [],
      simulationId: simulation.id,
      hash: "hash-1",
      key: "mesh-1",
    });
    await db().prepare("UPDATE meshes SET status = 'ready' WHERE id = ?").bind(mesh.id).run();
    expect(await linkMesh(db(), ALICE, simulation.id, mesh.id, "mesh-2")).toBe(true);
    const made = await createRun(db(), ALICE, {
      simulationId: simulation.id,
      meshId: mesh.id,
      spec: spec(geometry.id),
      machine: { size: "medium", cores: 4, memoryLimitBytes: 1e9 },
      estimate: {} as never,
      stopLimit: { multiplier: 3, seconds: 600 },
    });
    if (made === null) throw new Error("The run was not made.");
    await db().prepare("UPDATE runs SET status = 'succeeded' WHERE id = ?").bind(made.run.id).run();
    expect(await saveMaterial(db(), ALICE, { id: "", name: "Steel" } as never)).not.toBeNull();
    const view = await saveView(db(), ALICE, simulation.id, "Front", {} as never);
    expect(await saveReportOptions(db(), ALICE, simulation.id, defaultReportOptions("Pressure", "si-mm"))).not.toBeNull();
    await saveLogo(db(), ALICE, { contentType: "image/png", sizeBytes: 33, width: 120, height: 40 });
    expect(
      await saveFigure(db(), ALICE, made.run.id, { kind: "view", item: view?.view.id ?? "", caption: "Front", position: 0, width: 800, height: 600, sizeBytes: 33 }),
    ).not.toBeNull();
    expect(await createShareLink(db(), ALICE, made.run.id, newShareToken())).not.toBeNull();
    await queueReport(db(), ALICE, made.run.id, {} as ReportJobParams);
    await createJob(db(), ALICE, "noop");
    // A duplicate of the folder copies the project, its geometry, simulation, view and report options.
    expect(typeof (await duplicateFolder(db(), env.FILES, ALICE, folder.id, {}))).toBe("object");
    // Bob: the first project made on first use, and a company name without a logo.
    await userProject(db(), BOB);
    await saveCompanyName(db(), BOB, "Bob's works");

    for (const table of SPACE_OWNED) {
      const rows = await all<{ owner_id: string; space_id: string | null }>(db(), `SELECT owner_id, space_id FROM ${table}`);
      expect(rows.length, table).toBeGreaterThan(0);
      for (const row of rows) expect(row.space_id, table).toBe(personalSpaceId(row.owner_id));
    }
    // The duplicate doubled what it copies; both users hold records.
    for (const [table, count] of [
      ["folders", 2],
      ["geometries", 2],
      ["simulations", 2],
      ["views", 2],
      ["report_options", 2],
      ["report_branding", 2],
      ["projects", 3],
      ["simulation_meshes", 2],
      ["jobs", 5],
    ] as const) {
      expect(await all(db(), `SELECT COUNT(*) AS n FROM ${table}`), table).toEqual([{ n: count }]);
    }
  });

  it("leaves the space out of the data export until the reads are switched", async () => {
    const exported = await exportRecords(db(), ALICE);
    const rows = Object.values(exported).flat();
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) expect(Object.keys(row)).not.toContain("space_id");
  });
});
