// SPDX-License-Identifier: AGPL-3.0-or-later
// The nightly export of the database (M24.8, SPEC 17.7 rule 6, ADR-280): a database filled as the
// workbench leaves one (spacesSeed.ts) and a table of awkward values is exported on its trigger,
// the file is loaded into an empty database, and that database is the same: every object of the
// schema, every row of every table value for value and type for type, and the AUTOINCREMENT
// counters; and it exports to the same file byte for byte. Also: no statement over D1's limit, a
// row longer than that put back in pieces, an export larger than one part uploaded in parts, the
// exports past the setting's days removed and no others, a failed export leaving every earlier one,
// the trigger running the export alone, and migration 0059's undo script (and M23.5's 0064's, also
// a setting's row). Also: a text holding U+0000, rowids past 2^53 over more than one page of
// sizes, a table's rows read before those of the tables it names (so rows written during the
// export never leave one without its parent), and a table without a rowid refused.
import { applyD1Migrations, createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { type Extensions, buildWorker, openDefaults } from "../src/buildWorker";
import {
  DATABASE_EXPORT,
  EXPORT_PREFIX,
  type ExportManifest,
  STATEMENT_LIMIT,
  childrenFirst,
  exportDatabase,
  literal,
  pieces,
  textLiteral,
} from "../src/db/backups";
import type { Env } from "../src/env";
import handler from "../src/index";
import { checkStatements, compareRestore } from "../scripts/restoreCheck.mjs";
import { orphanLines, parentsFirst, restoreOrder, rowTable, rowsParentsFirst } from "../scripts/restoreOrder.mjs";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const CONFIG = import.meta.glob("../wrangler.jsonc", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** A script's statements: comment lines dropped, split at the semicolons (none of these scripts has one in a literal). */
function script(name: string): string[] {
  return (SCRIPTS[`../scripts/${name}`] ?? "")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

async function run(db: D1Database, statements: string[]): Promise<void> {
  for (let start = 0; start < statements.length; start += 100) {
    await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
  }
}

function through(number: string) {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (index < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return env.TEST_MIGRATIONS.slice(0, index + 1);
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const DAY = 86_400_000;
/** 2026-12-16 02:30 UTC, the trigger's time on a night of this task. */
const NIGHT = Date.UTC(2026, 11, 16, 2, 30);

/** Every object a database's schema holds but D1's and SQLite's own, by type and name. */
async function schemaOf(db: D1Database): Promise<Row[]> {
  return (
    await db
      .prepare(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      .all<Row>()
  ).results;
}

/**
 * Every row of every table, each value as `quote()` writes it, which tells an integer from a real
 * and a text from a blob, in rowid order; and the AUTOINCREMENT counters.
 */
async function contentsOf(db: D1Database): Promise<Record<string, string[]>> {
  const tables = (await schemaOf(db)).filter((row) => row.type === "table").map((row) => row.name as string);
  const contents: Record<string, string[]> = {};
  for (const table of tables) {
    const columns = (await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>()).results.map((c) => c.name);
    const select = `SELECT rowid AS r, ${columns.map((c) => `quote("${c}")`).join(" || ',' || ")} AS v FROM "${table}" ORDER BY rowid`;
    contents[table] = (await db.prepare(select).all<{ r: number; v: string }>()).results.map((row) => `${row.r}:${row.v}`);
  }
  contents.sqlite_sequence = (await db.prepare("SELECT name, seq FROM sqlite_sequence ORDER BY name").all<{ name: string; seq: number }>()).results.map(
    (row) => `${row.name}=${row.seq}`,
  );
  return contents;
}

/**
 * Drops every table, trigger and view of a database (their indexes go with the tables), leaving it
 * as empty as a new one: triggers and views first, then the tables, the last made first, so that a
 * table goes before those its foreign keys name.
 */
async function emptied(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare(
      "SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view', 'table') AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY type = 'table', rowid DESC",
    )
    .all<{ type: string; name: string }>();
  await db.batch([
    db.prepare("PRAGMA defer_foreign_keys = TRUE"),
    ...results.map((row) => db.prepare(`DROP ${row.type.toUpperCase()} "${row.name.replaceAll('"', '""')}"`)),
  ]);
  expect(await schemaOf(db)).toEqual([]);
}

/**
 * The statements of an SQL file, as a reader that knows SQL splits them: a semicolon ends one only
 * outside quotes, comments and a trigger's BEGIN ... END (in which a CASE has an END of its own).
 * The export writes the schema as the database holds it, comments and line breaks too, as D1's own
 * export does; `wrangler d1 execute --file` and D1's import split it so.
 */
function statementsOf(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let depth = 0;
  let words: string[] = [];
  let i = 0;
  const skipTo = (end: string, from: number) => {
    const at = sql.indexOf(end, from);
    return at === -1 ? sql.length : at + end.length;
  };
  while (i < sql.length) {
    const c = sql[i] ?? "";
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      for (;;) {
        j = skipTo(c, j);
        if (sql[j] === c) j += 1;
        else break;
      }
      i = j;
    } else if (c === "[") i = skipTo("]", i + 1);
    else if (c === "-" && sql[i + 1] === "-") i = skipTo("\n", i + 2);
    else if (c === "/" && sql[i + 1] === "*") i = skipTo("*/", i + 2);
    else if (/[A-Za-z_]/.test(c)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i, i + 64))?.[0] ?? c;
      if (words.length < 4) words.push(word.toUpperCase());
      const trigger = words[0] === "CREATE" && words.slice(1, 3).includes("TRIGGER");
      if (trigger && (word.toUpperCase() === "BEGIN" || word.toUpperCase() === "CASE")) depth += 1;
      if (trigger && word.toUpperCase() === "END") depth -= 1;
      i += word.length;
    } else if (c === ";" && depth === 0) {
      statements.push(sql.slice(start, i + 1).trim());
      start = i + 1;
      words = [];
      i += 1;
    } else i += 1;
  }
  if (sql.slice(start).trim() !== "") statements.push(sql.slice(start).trim());
  return statements;
}

/**
 * Loads an export one statement at a time, each its own transaction, as D1's import of a large
 * file commits more than once: the deferred foreign keys of the file's first line hold for none of
 * the rows (ADR-376). Rejects with the first statement's error.
 */
async function restoreOneByOne(db: D1Database, file: string): Promise<void> {
  for (const statement of statementsOf(file)) await db.prepare(statement).run();
}

/**
 * restore-order.mjs's scratch database on D1, which checks foreign keys as rows go in: the file's
 * statements are kept and run as one batch, one transaction with the keys deferred, before the
 * first read. (The script itself runs on Node's SQLite with the keys off.)
 */
function d1Scratch(db: D1Database) {
  let held: D1PreparedStatement[] = [db.prepare("PRAGMA defer_foreign_keys = TRUE")];
  const flush = async () => {
    if (held.length > 1) await db.batch(held);
    held = [db.prepare("PRAGMA defer_foreign_keys = TRUE")];
  };
  return {
    exec: async (sql: string) => {
      for (const statement of statementsOf(sql)) held.push(db.prepare(statement));
    },
    run: async (sql: string, params: unknown[]) => {
      held.push(db.prepare(sql).bind(...params));
    },
    all: async (sql: string, params: unknown[] = []) => {
      await flush();
      return (await db.prepare(sql).bind(...params).all<Record<string, unknown>>()).results;
    },
  };
}

/** An export put in order by restore-order.mjs's own steps, read in a scratch database emptied before and after. */
async function ordered(file: string, scratchDb: D1Database = env.DB) {
  await emptied(scratchDb);
  const out: string[] = [];
  const lines = file.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const result = await restoreOrder(lines, d1Scratch(scratchDb), (line: string) => void out.push(line));
  await emptied(scratchDb);
  return { ...result, text: out.length > 0 ? `${out.join("\n")}\n` : "" };
}

/** Loads an export into a database in one batch, as D1's import runs a file. */
async function restore(db: D1Database, file: string): Promise<void> {
  const statements = statementsOf(file);
  await db.batch(statements.map((sql) => db.prepare(sql)));
}

async function read(key: string): Promise<string> {
  const object = await env.FILES.get(key);
  if (object === null) throw new Error(`No ${key} in the file store.`);
  return object.text();
}

async function keys(): Promise<string[]> {
  return (await env.FILES.list({ prefix: EXPORT_PREFIX })).objects.map((o) => o.key).sort();
}

async function clearExports(): Promise<void> {
  const all = await keys();
  if (all.length > 0) await env.FILES.delete(all);
}

/** The Worker's environment with the source database as its own. */
const source = (): Env => ({ ...env, DB: env.MIGRATION_DB });

async function exportOnTrigger(at: number, bindings: Env = source(), worker = handler): Promise<void> {
  await worker.scheduled(createScheduledController({ scheduledTime: at, cron: DATABASE_EXPORT }), bindings);
}

/** Awkward values: quotes, both line breaks, U+0000, a backslash and "n" beside a real line break, every width of UTF-8, empty and absent. */
const AWKWARD_TEXTS = [
  "",
  "plain",
  "it's 'quoted' twice",
  "two\nlines",
  "carriage\r\nreturn and \r alone",
  "a backslash and n \\n beside a real\nbreak, and \\n_ too",
  "a backslash and r \\r beside a real\rreturn",
  "Ünïcödé, 中文, emoji 🔩🛠️, and a lone backslash \\",
  "-- not a comment; nor this ;",
  'double "quotes" stay',
  "tab\tstays",
  "a NUL \0 inside, \\0 written out beside it, and \0\n together",
  "\0",
];

/** A text over D1's statement limit, with every awkward character in it. */
const LONG_TEXT = `${"spec ".repeat(30_000)}\n${AWKWARD_TEXTS.join("\n").repeat(400)}\n${"🔩".repeat(20_000)}`;

// A whole export with its restore, or an upload of an export in parts, takes a second or two alone
// and several times that on a runner busy with the other test files: these tests check a result,
// not a speed, so they have a limit of their own instead of vitest's 5 s (10 s for a hook).
const WHOLE_EXPORT_MS = 30_000;

describe("the nightly export of the database (M24.8, ADR-280)", () => {
  const db = () => env.MIGRATION_DB;
  let file = "";
  let manifest: ExportManifest;

  beforeAll(async () => {
    // A database as the workbench leaves one: seeded before migration 0042, then migrated to today.
    await applyD1Migrations(db(), through("0049"));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    // A table of awkward values beside the workbench's own: a server may keep tables of its own in
    // the same database, and the export takes every table there is.
    await db()
      .prepare("CREATE TABLE awkward (id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT, n NUMERIC, r REAL, b BLOB, anything)")
      .run();
    const inserts = AWKWARD_TEXTS.map((text, i) => db().prepare("INSERT INTO awkward (t, n, r, anything) VALUES (?, ?, ?, ?)").bind(text, i, i + 0.1, text));
    await db().batch([
      ...inserts,
      db().prepare(
        "INSERT INTO awkward (t, n, r, b, anything) VALUES (NULL, 9007199254740991, 9e999, X'00ff10', -9e999), (NULL, -42, 1e-300, X'', 1.5), (NULL, 3.0, 3.0, NULL, 3), (NULL, NULL, -0.0, 2.0, 2.0), (NULL, 1e300, 1e20, X'ab', X'cd'), (NULL, 9223372036854775807, 0.1, 't', -9223372036854775808), (NULL, 0.30000000000000004, 123456789.123456789, 'NULL', 'tea')",
      ),
      db().prepare("INSERT INTO awkward (t) VALUES (?)").bind(LONG_TEXT),
      // A row removed, so that the AUTOINCREMENT counter is past the last id.
      db().prepare("INSERT INTO awkward (t) VALUES ('removed')"),
      db().prepare("DELETE FROM awkward WHERE t = 'removed'"),
      // Rowids on both sides of 2^53, which a JSON number rounds, over more than one query of sizes.
      db().prepare("CREATE TABLE big (id INTEGER PRIMARY KEY, v TEXT)"),
      db().prepare(
        "WITH RECURSIVE n(i) AS (SELECT 9007199254739992 UNION ALL SELECT i + 1 FROM n WHERE i < 9007199254742491) INSERT INTO big (id, v) SELECT i, 'row ' || i FROM n",
      ),
    ]);
    await clearExports();
    await exportOnTrigger(NIGHT);
    file = await read(`${EXPORT_PREFIX}${day(NIGHT)}.sql`);
    manifest = JSON.parse(await read(`${EXPORT_PREFIX}${day(NIGHT)}.json`)) as ExportManifest;
  }, WHOLE_EXPORT_MS);

  it("writes every table with its rows, each row on one line, no statement over D1's limit", async () => {
    const lines = file.split("\n");
    expect(lines.at(-1)).toBe("");
    lines.pop();
    expect(lines[0]).toBe("PRAGMA defer_foreign_keys=TRUE;");
    const encoder = new TextEncoder();
    const statements = statementsOf(file);
    for (const statement of statements) {
      expect(encoder.encode(statement).length).toBeLessThan(STATEMENT_LIMIT);
      if (/^(INSERT|DELETE|DROP)\b/.test(statement)) expect(statement).not.toContain("\n");
    }
    // The schema as the database holds it: the source's own text, statement for statement.
    for (const { sql } of await db().prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ sql: string }>().then((r) => r.results)) {
      expect(statements).toContain(`${sql};`);
    }
    const tables = (await schemaOf(db())).filter((row) => row.type === "table").map((row) => row.name);
    expect(manifest.tables.map((t) => t.name).sort()).toEqual(tables.sort());
    for (const { name, rows } of manifest.tables) {
      const counted = await db().prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first<{ n: number }>();
      expect(rows, name).toBe(counted?.n);
    }
    expect(manifest).toMatchObject({
      format: "clearfea-database-export",
      version: 1,
      file: `${day(NIGHT)}.sql`,
      day: day(NIGHT),
      commit: "development",
      lastMigration: env.TEST_MIGRATIONS.at(-1)?.name,
      bytes: encoder.encode(file).length,
      lines: lines.length,
    });
    expect(manifest.tables.find((t) => t.name === "runs")?.rows).toBeGreaterThan(0);
    expect(manifest.tables.find((t) => t.name === "big")?.rows).toBe(2500);
    // No raw U+0000 in the file: SQLite stops reading a statement at one.
    expect(file).not.toContain("\0");
    // The indexes and triggers come after every row, so that none of them fires on a row put back.
    const lastInsert = lines.length - 1 - [...lines].reverse().findIndex((line) => line.startsWith("INSERT INTO "));
    const firstRule = lines.findIndex((line) => /^CREATE (UNIQUE )?(INDEX|TRIGGER|VIEW)\b/.test(line));
    expect(firstRule).toBeGreaterThan(lastInsert);
    console.log(
      `Exported ${manifest.tables.length} tables, ${manifest.tables.reduce((n, t) => n + t.rows, 0)} rows, ${manifest.bytes} bytes in ${statements.length} statements.`,
    );
  });

  it("loads into an empty database as the same database, which exports to the same file", async () => {
    const target = env.DB;
    await emptied(target);
    await restore(target, file);
    expect(await schemaOf(target)).toEqual(await schemaOf(db()));
    const restored = await contentsOf(target);
    expect(restored).toEqual(await contentsOf(db()));
    expect(restored.awkward?.length).toBe(AWKWARD_TEXTS.length + 8);
    expect(restored.sqlite_sequence).toContain(`awkward=${AWKWARD_TEXTS.length + 9}`);
    // The long text came back whole, through its pieces, and the pieces' table is gone.
    const long = await target.prepare("SELECT t FROM awkward WHERE length(t) > 100000").first<{ t: string }>();
    expect(long?.t).toBe(LONG_TEXT);
    // quote() stops at a U+0000, so the texts holding one are compared byte for byte too.
    const withNul = "SELECT id, hex(t) AS t, hex(anything) AS a FROM awkward WHERE instr(t, char(0)) > 0 ORDER BY id";
    const nuls = (await db().prepare(withNul).all()).results;
    expect(nuls.length).toBe(3);
    expect((await target.prepare(withNul).all()).results).toEqual(nuls);
    expect((await target.prepare("SELECT CAST(MIN(id) AS TEXT) AS lo, CAST(MAX(id) AS TEXT) AS hi FROM big").first())).toEqual({
      lo: "9007199254739992",
      hi: "9007199254742491",
    });
    expect(await target.prepare("SELECT name FROM sqlite_master WHERE name LIKE '_clearfea%'").all()).toMatchObject({ results: [] });
    // What scripts/restore-check.mjs asks a restored database agrees with the export's description,
    // and a table short of a row does not.
    const answers: Record<string, unknown>[][] = [];
    for (const statement of checkStatements(manifest)) answers.push((await target.prepare(statement).all<Record<string, unknown>>()).results);
    expect(compareRestore(manifest, answers).problems).toEqual([]);
    const short = { ...manifest, tables: manifest.tables.map((t) => (t.name === "runs" ? { ...t, rows: t.rows + 1 } : t)) };
    expect(compareRestore(short, answers).problems).toEqual([expect.stringMatching(/^runs: \d+ rows in the export, \d+ in the database\.$/)]);
    expect(compareRestore({ ...manifest, lastMigration: "0001_init.sql" }, answers).problems).toEqual([
      `The last migration applied is ${env.TEST_MIGRATIONS.at(-1)?.name}, the export's is 0001_init.sql.`,
    ]);
    // The restored database is the same in every row the workbench reads: it exports to the same file.
    const again = await exportDatabase(target, env.FILES, new Date(NIGHT + DAY));
    expect(await read(again.key)).toBe(file);
    // The migrations know where it stands: nothing is left to apply.
    await applyD1Migrations(target, env.TEST_MIGRATIONS);
    expect(await schemaOf(target)).toEqual(await schemaOf(db()));
  }, WHOLE_EXPORT_MS);

  it("does not load one statement at a time as written, and does once restore-order.mjs has put its rows in order (ADR-376)", async () => {
    // As written, a table's rows come before those of the tables it names, and the one deferral of
    // the file's first line holds for a single transaction: loaded one transaction a statement, as
    // D1's import of a large file loads, the first row whose parent comes later is refused.
    const target = env.DB;
    await emptied(target);
    await expect(restoreOneByOne(target, file)).rejects.toThrow(/FOREIGN KEY constraint failed/);
    const { orphans, tables, moved, text } = await ordered(file);
    expect(orphans).toEqual([]);
    expect(moved).toBe(true);
    // Every row of the export, each once, in tables that come after the tables they name.
    expect(new Map(tables.map((t) => [t.name, t.rows]))).toEqual(new Map(manifest.tables.filter((t) => t.rows > 0).map((t) => [t.name, t.rows])));
    expect(text.split("\n").sort()).toEqual(file.split("\n").sort());
    const order = tables.map((t) => t.name);
    expect(order.indexOf("jobs")).toBeLessThan(order.indexOf("job_logs"));
    expect(order.indexOf("users")).toBeLessThan(order.indexOf("spaces"));
    await emptied(target);
    await restoreOneByOne(target, text);
    expect(await schemaOf(target)).toEqual(await schemaOf(db()));
    expect(await contentsOf(target)).toEqual(await contentsOf(db()));
    const answers: Record<string, unknown>[][] = [];
    for (const statement of checkStatements(manifest)) answers.push((await target.prepare(statement).all<Record<string, unknown>>()).results);
    expect(compareRestore(manifest, answers).problems).toEqual([]);
    // The same database: it exports to the export's own file, byte for byte.
    const again = await exportDatabase(target, env.FILES, new Date(NIGHT + 4 * DAY));
    expect(await read(again.key)).toBe(file);
    await env.FILES.delete([again.key, `${EXPORT_PREFIX}${day(NIGHT + 4 * DAY)}.json`]);
    // The workbench's tables never name each other in a loop, which no order could load.
    const names = (await schemaOf(db())).filter((row) => row.type === "table").map((row) => String(row.name));
    const parents = new Map<string, string[]>();
    for (const name of names) {
      parents.set(name, (await db().prepare(`PRAGMA foreign_key_list("${name}")`).all<{ table: string }>()).results.map((k) => k.table));
    }
    expect(parentsFirst(names, parents)).toHaveLength(names.length);
  }, WHOLE_EXPORT_MS);

  it("puts a table's rows that name rows of their own table after them, keeps long texts' pieces before their row, and names a row without its parent (ADR-376)", async () => {
    const long = (n: number) => `INSERT INTO "_clearfea_export_pieces" (id,part,piece) VALUES(${n},0,'piece ${n}');`;
    const file = [
      "PRAGMA defer_foreign_keys=TRUE;",
      'CREATE TABLE "tree" (id INTEGER PRIMARY KEY, up INTEGER REFERENCES "tree" (id), note TEXT);',
      'CREATE TABLE "lea""f" (id INTEGER PRIMARY KEY, tree INTEGER NOT NULL REFERENCES "tree" (id), t TEXT);',
      'CREATE TABLE "pair" (a INTEGER, b INTEGER, up_a INTEGER, up_b INTEGER, PRIMARY KEY (a, b), FOREIGN KEY (up_a, up_b) REFERENCES "pair" (a, b));',
      'CREATE TABLE "_clearfea_export_pieces" (id INTEGER NOT NULL, part INTEGER NOT NULL, piece TEXT NOT NULL, PRIMARY KEY (id, part));',
      long(1),
      'INSERT INTO "lea""f" (id,tree,t) VALUES(1,3,(SELECT piece FROM "_clearfea_export_pieces" WHERE id=1 AND part=0));',
      // A folder moved into one made after it, and into that one a third: the file's order is not the order they load in.
      'INSERT INTO "tree" (id,up,note) VALUES(1,3,\'moved\');',
      'INSERT INTO "tree" (id,up,note) VALUES(2,2,\'names itself\');',
      'INSERT INTO "tree" (id,up,note) VALUES(3,4,NULL);',
      'INSERT INTO "tree" (id,up,note) VALUES(4,NULL,NULL);',
      'INSERT INTO "pair" (rowid,a,b,up_a,up_b) VALUES(1,1,1,2,2);',
      'INSERT INTO "pair" (rowid,a,b,up_a,up_b) VALUES(2,2,2,NULL,NULL);',
      'DROP TABLE "_clearfea_export_pieces";',
      'CREATE INDEX "tree_up" ON "tree" (up);',
      "",
    ].join("\n");
    const target = env.DB;
    await emptied(target);
    await expect(restoreOneByOne(target, file)).rejects.toThrow(/FOREIGN KEY constraint failed/);
    const { orphans, tables, text } = await ordered(file);
    expect(orphans).toEqual([]);
    expect(tables).toEqual([
      { name: "tree", rows: 4 },
      { name: 'lea"f', rows: 1 },
      { name: "pair", rows: 2 },
    ]);
    const lines = text.split("\n");
    expect(lines.slice(4, 14)).toEqual([
      'CREATE TABLE "_clearfea_export_pieces" (id INTEGER NOT NULL, part INTEGER NOT NULL, piece TEXT NOT NULL, PRIMARY KEY (id, part));',
      'INSERT INTO "tree" (id,up,note) VALUES(4,NULL,NULL);',
      'INSERT INTO "tree" (id,up,note) VALUES(3,4,NULL);',
      'INSERT INTO "tree" (id,up,note) VALUES(1,3,\'moved\');',
      'INSERT INTO "tree" (id,up,note) VALUES(2,2,\'names itself\');',
      long(1),
      'INSERT INTO "lea""f" (id,tree,t) VALUES(1,3,(SELECT piece FROM "_clearfea_export_pieces" WHERE id=1 AND part=0));',
      'INSERT INTO "pair" (rowid,a,b,up_a,up_b) VALUES(2,2,2,NULL,NULL);',
      'INSERT INTO "pair" (rowid,a,b,up_a,up_b) VALUES(1,1,1,2,2);',
      'DROP TABLE "_clearfea_export_pieces";',
    ]);
    await emptied(target);
    await restoreOneByOne(target, text);
    expect((await target.prepare('SELECT t FROM "lea""f"').first<{ t: string }>())?.t).toBe("piece 1");
    expect((await target.prepare("SELECT COUNT(*) AS n FROM tree").first<{ n: number }>())?.n).toBe(4);
    await emptied(target);

    // A row whose parent the file does not hold (a deletion caught half made): the script's scratch
    // database, Node's SQLite with the keys off, reads it and foreign_key_check names the rows, a
    // line a table, and nothing is written. (A scratch database on D1 refuses such a file when its
    // batch commits, before that check.)
    expect(
      orphanLines([
        { table: "tree", rowid: 3, parent: "tree" },
        { table: 'lea"f', rowid: 1, parent: "tree" },
        { table: "tree", rowid: 9, parent: "tree" },
      ]),
    ).toEqual([
      "tree: 2 rows name rows of tree that the file does not hold (rowid 3, 9)",
      'lea"f: 1 row names a row of tree that the file does not hold (rowid 1)',
    ]);
    expect(rowTable('INSERT INTO "a""b" (x) VALUES(1);')).toBe('a"b');
    expect(rowTable("INSERT INTO sqlite_sequence (name,seq) VALUES('a',1);")).toBeNull();
    expect(() => parentsFirst(["a", "b", "c"], new Map([["a", ["b"]], ["b", ["a"]]]))).toThrow(/a, b name each other in a loop/);
    expect(() => rowsParentsFirst("tree", ["1", "2"], [["1", "2"], ["2", "1"]])).toThrow(/Rows 1, 2 of tree name each other in a loop/);
  });

  it("puts a row longer than one statement back from pieces of its long text", () => {
    const lines = statementsOf(file);
    const pieceLines = lines.filter((line) => line.startsWith('INSERT INTO "_clearfea_export_pieces"'));
    expect(pieceLines.length).toBe(pieces(LONG_TEXT).length);
    expect(pieceLines.length).toBeGreaterThan(2);
    expect(lines).toContain('DROP TABLE "_clearfea_export_pieces";');
    expect(pieces(LONG_TEXT).join("")).toBe(LONG_TEXT);
  });

  it("writes texts, numbers and bytes as SQL literals on one line", () => {
    expect(textLiteral("it's")).toBe("'it''s'");
    expect(textLiteral("a\nb")).toBe("replace('a\\nb','\\n',char(10))");
    // A text that holds the marker gets a longer one, so that it comes back unchanged.
    expect(textLiteral("\\n and\na")).toBe("replace('\\n and\\n_a','\\n_',char(10))");
    expect(textLiteral("a\r\nb")).toBe("replace(replace('a\\r\\nb','\\r',char(13)),'\\n',char(10))");
    expect(textLiteral("a\0b")).toBe("replace('a\\0b','\\0',char(0))");
    expect(textLiteral("\\0\0\n")).toBe("replace(replace('\\0\\0_\\n','\\0_',char(0)),'\\n',char(10))");
    // A value is read as a text after a "t", or as SQLite's quote() writes it.
    expect(literal("tit's", "t.c")).toBe("'it''s'");
    expect(literal("t", "t.c")).toBe("''");
    expect(literal("NULL", "t.c")).toBe("NULL");
    expect(literal("9.0e+999", "t.c")).toBe("9.0e+999");
    expect(literal("X'00FF'", "t.c")).toBe("X'00FF'");
    expect(() => literal(3, "t.c")).toThrow(/t\.c/);
    expect(() => literal("", "t.c")).toThrow(/t\.c/);
  });

  it("uploads an export larger than one part in parts", async () => {
    const big = "x".repeat(50_000);
    await db().batch(Array.from({ length: 240 }, () => db().prepare("INSERT INTO awkward (t) VALUES (?)").bind(big)));
    const partBytes = 5 * 2 ** 20;
    const summary = await exportDatabase(db(), env.FILES, new Date(NIGHT + 2 * DAY), { partBytes });
    expect(summary.bytes).toBeGreaterThan(2 * partBytes);
    const object = await env.FILES.get(summary.key);
    expect(object?.size).toBe(summary.bytes);
    await emptied(env.DB);
    await restore(env.DB, (await object?.text()) ?? "");
    expect(await contentsOf(env.DB)).toEqual(await contentsOf(db()));
    await db().prepare("DELETE FROM awkward WHERE t = ?").bind(big).run();
  }, WHOLE_EXPORT_MS);

  it("keeps the exports of the setting's days and removes older ones, and nothing else", async () => {
    await clearExports();
    const kept = [day(NIGHT - 29 * DAY), day(NIGHT - DAY)];
    const removed = [day(NIGHT - 30 * DAY), day(NIGHT - 400 * DAY)];
    for (const d of [...kept, ...removed]) {
      await env.FILES.put(`${EXPORT_PREFIX}${d}.sql`, "PRAGMA defer_foreign_keys=TRUE;\n");
      await env.FILES.put(`${EXPORT_PREFIX}${d}.json`, "{}");
    }
    await env.FILES.put(`${EXPORT_PREFIX}notes.txt`, "an operator's own file");
    await env.FILES.put("owners/someone/geometries/g/model.step", "not an export");
    await exportOnTrigger(NIGHT);
    expect(await keys()).toEqual(
      [...kept, day(NIGHT)].flatMap((d) => [`${EXPORT_PREFIX}${d}.json`, `${EXPORT_PREFIX}${d}.sql`]).concat(`${EXPORT_PREFIX}notes.txt`).sort(),
    );
    expect(await env.FILES.head("owners/someone/geometries/g/model.step")).not.toBeNull();
    // A shorter setting removes more at the next export.
    await db().prepare("UPDATE settings SET value = 2 WHERE name = 'database_export_days'").run();
    await exportOnTrigger(NIGHT);
    expect(await keys()).toEqual(
      [day(NIGHT - DAY), day(NIGHT)].flatMap((d) => [`${EXPORT_PREFIX}${d}.json`, `${EXPORT_PREFIX}${d}.sql`]).concat(`${EXPORT_PREFIX}notes.txt`).sort(),
    );
    await db().prepare("UPDATE settings SET value = 30 WHERE name = 'database_export_days'").run();
  });

  it("reads a table's rows before those of the tables it names, so rows written meanwhile never leave one without its parent", async () => {
    expect(childrenFirst(["a", "b", "c", "d"], new Map([["a", ["b"]], ["b", ["b", "c", "x"]], ["d", ["a"]]]))).toEqual(["d", "a", "b", "c"]);
    // In a loop of keys, the first table left goes next.
    expect(childrenFirst(["a", "b", "c"], new Map([["a", ["b"]], ["b", ["a"]]]))).toEqual(["c", "a", "b"]);
    // The parent's table is made before the child's, as a later migration makes a table that names
    // an older one; another request writes a parent and its child, and points the old child at the
    // new parent, while the export runs.
    await db().batch([
      db().prepare("CREATE TABLE parent_t (id INTEGER PRIMARY KEY)"),
      db().prepare("CREATE TABLE child_t (id INTEGER PRIMARY KEY, parent INTEGER NOT NULL REFERENCES parent_t (id))"),
      db().prepare("INSERT INTO parent_t (id) VALUES (1)"),
      db().prepare("INSERT INTO child_t (id, parent) VALUES (1, 1)"),
    ]);
    try {
      let written = false;
      const writeMeanwhile = () =>
        db().batch([
          db().prepare("INSERT INTO parent_t (id) VALUES (2)"),
          db().prepare("INSERT INTO child_t (id, parent) VALUES (2, 2)"),
          db().prepare("UPDATE child_t SET parent = 2 WHERE id = 1"),
        ]);
      // The export's database, which writes those rows right after either table's rows are read.
      const during = {
        prepare(sql: string) {
          const statement = db().prepare(sql);
          if (written || !/^SELECT .* FROM "(parent|child)_t" WHERE rowid >=/.test(sql)) return statement;
          return {
            bind: (...values: unknown[]) => ({
              raw: async () => {
                const rows = await statement.bind(...values).raw();
                written = true;
                await writeMeanwhile();
                return rows;
              },
            }),
          };
        },
      } as unknown as D1Database;
      const summary = await exportDatabase(during, env.FILES, new Date(NIGHT + 3 * DAY));
      expect(written).toBe(true);
      const text = await read(summary.key);
      const lines = text.split("\n");
      expect(lines.findIndex((line) => line.startsWith('INSERT INTO "child_t"'))).toBeLessThan(
        lines.findIndex((line) => line.startsWith('INSERT INTO "parent_t"')),
      );
      await emptied(env.DB);
      await restore(env.DB, text);
      expect((await env.DB.prepare("SELECT id, parent FROM child_t ORDER BY id").all()).results).toEqual([{ id: 1, parent: 1 }]);
      expect((await env.DB.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
    } finally {
      await db().batch([db().prepare("DROP TABLE child_t"), db().prepare("DROP TABLE parent_t")]);
    }
  });

  it("leaves every earlier export in place when it fails, and the trigger's run fails after a server's own task", async () => {
    await clearExports();
    await env.FILES.put(`${EXPORT_PREFIX}${day(NIGHT - DAY)}.sql`, "PRAGMA defer_foreign_keys=TRUE;\n");
    await expect(exportDatabase(db(), env.FILES, new Date(NIGHT), { queryBudget: 5 })).rejects.toThrow(/more than 5 queries/);
    expect(await keys()).toEqual([`${EXPORT_PREFIX}${day(NIGHT - DAY)}.sql`]);
    // A table without a rowid has nothing to page by: refused by name, as a virtual table is.
    await db().prepare("CREATE TABLE keyed (k TEXT PRIMARY KEY) WITHOUT ROWID").run();
    try {
      await expect(exportDatabase(db(), env.FILES, new Date(NIGHT))).rejects.toThrow(/keyed, a table without a rowid/);
    } finally {
      await db().prepare("DROP TABLE keyed").run();
    }
    expect(await keys()).toEqual([`${EXPORT_PREFIX}${day(NIGHT - DAY)}.sql`]);
    const ran: string[] = [];
    const ext: Extensions = {
      ...openDefaults,
      routes: { mount() {}, scheduled: [{ cron: DATABASE_EXPORT, run: async () => void ran.push("task") }] },
    };
    await db().prepare("DELETE FROM settings WHERE name = 'database_export_days'").run();
    try {
      await expect(exportOnTrigger(NIGHT, source(), buildWorker(ext))).rejects.toThrow(/database_export_days is missing/);
    } finally {
      await db().prepare("INSERT INTO settings (name, value) VALUES ('database_export_days', 30)").run();
    }
    expect(ran).toEqual(["task"]);
    expect(await keys()).toEqual([`${EXPORT_PREFIX}${day(NIGHT - DAY)}.sql`]);
  });

  it("runs on a trigger of its own, which runs nothing else, and the daily sweep exports nothing", async () => {
    expect(CONFIG["../wrangler.jsonc"]).toContain(`"${DATABASE_EXPORT}"`);
    await clearExports();
    // A job whose worker has been silent for an hour: the sweeps would fail it, the export leaves it.
    const job = await db().prepare("SELECT id FROM jobs WHERE status = 'running' LIMIT 1").first<{ id: string }>();
    expect(job).not.toBeNull();
    await db().prepare("UPDATE jobs SET heartbeat_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").bind(job?.id).run();
    await exportOnTrigger(NIGHT);
    expect((await db().prepare("SELECT status FROM jobs WHERE id = ?").bind(job?.id).first<{ status: string }>())?.status).toBe("running");
    expect(await keys()).toEqual([`${EXPORT_PREFIX}${day(NIGHT)}.json`, `${EXPORT_PREFIX}${day(NIGHT)}.sql`]);
    await clearExports();
    await handler.scheduled(createScheduledController({ scheduledTime: NIGHT, cron: "0 3 * * *" }), source());
    expect(await keys()).toEqual([]);
  });
});

describe("migration 0059, the days an export is kept (ADR-280)", () => {
  it("adds one setting of 30 days, and its undo script takes it out", async () => {
    const db = env.DB;
    await emptied(db);
    await applyD1Migrations(db, through("0058"));
    const settings = async () => (await db.prepare("SELECT name, value FROM settings ORDER BY name").all<Row>()).results;
    const before = await settings();
    await applyD1Migrations(db, through("0059"));
    expect(await settings()).toEqual([...before, { name: "database_export_days", value: 30 }].sort((a, b) => String(a.name).localeCompare(String(b.name))));
    const undo = script("0059-database-exports-undo.sql");
    expect(undo.length).toBe(2);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect(await settings()).toEqual(before);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0059%'").all()).results).toEqual([]);
    await applyD1Migrations(db, through("0059"));
    expect((await db.prepare("SELECT value FROM settings WHERE name = 'database_export_days'").first<{ value: number }>())?.value).toBe(30);
  });
});

// Migration 0064 is M23.5's (ADR-322), tried here beside 0059's with the same helpers: a setting's row.
describe("migration 0064, the days of notice before raw output is removed (ADR-322)", () => {
  it("adds one setting of 3 days, and its undo script takes it out", async () => {
    const db = env.DB;
    await emptied(db);
    await applyD1Migrations(db, through("0063"));
    const settings = async () => (await db.prepare("SELECT name, value FROM settings ORDER BY name").all<Row>()).results;
    const before = await settings();
    await applyD1Migrations(db, through("0064"));
    expect(await settings()).toEqual([...before, { name: "raw_output_notice_days", value: 3 }].sort((a, b) => String(a.name).localeCompare(String(b.name))));
    const undo = script("0064-raw-output-notice-undo.sql");
    expect(undo.length).toBe(2);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect(await settings()).toEqual(before);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0064%'").all()).results).toEqual([]);
    await applyD1Migrations(db, through("0064"));
    expect((await db.prepare("SELECT value FROM settings WHERE name = 'raw_output_notice_days'").first<{ value: number }>())?.value).toBe(3);
  });
});
