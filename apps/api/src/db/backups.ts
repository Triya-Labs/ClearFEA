// SPDX-License-Identifier: AGPL-3.0-or-later
// The nightly export of the database to the file store (M24.8, SPEC 17.7 rule 6, 17.10, ADR-280).
// D1 keeps 30 days of Time Travel of its own; beside it, the Worker writes the whole database once
// a night as one SQL file, `database-exports/<day>.sql`, with a small description of it,
// `database-exports/<day>.json`, and removes the exports older than `database_export_days`.
// A restore loads the file into an empty database (`wrangler d1 execute --file`, docs/DEPLOYMENT.md
// section 7.8); `apps/api/scripts/restore-check.mjs` compares the restored tables with the
// description.
//
// The file is in the shape of D1's own export (`wrangler d1 export`), so that D1's import takes it:
// foreign keys deferred, then the tables as the schema holds them, then their rows, then the
// indexes, triggers and views, which so fire on none of the rows put back. A row's statement is one line and
// under D1's limit of 100,000 bytes a statement: a row longer than that has its long text put back
// in pieces, held in a table of the file's own that the file drops again. Every value but a text
// is written as SQLite's `quote()` writes it, exactly (`selected()`).
//
// The export reads every table of every space by the name the schema gives it: the server's own
// work, like the sweeps, run only from the scheduled handler.

/**
 * The cron trigger of the nightly export (wrangler.jsonc; buildWorker.ts runs the export on it and
 * nothing else): a trigger of its own, so that the export has an invocation's queries and time to
 * itself, half an hour before the daily sweep removes what the trash and the retention periods let go.
 */
export const DATABASE_EXPORT = "30 2 * * *";

/** Where the exports are kept in the file store; nothing else is written under it. */
export const EXPORT_PREFIX = "database-exports/";

/** The row of `settings` that says how many days an export is kept. */
export const EXPORT_DAYS = "database_export_days";

/** What an export's description holds. Its `format` names this file, for a reader that finds one later. */
export interface ExportManifest {
  format: "clearfea-database-export";
  version: 1;
  /** The export's file, beside this description. */
  file: string;
  /** UTC day the export is of, as in its key. */
  day: string;
  startedAt: string;
  finishedAt: string;
  /** The commit of the Worker that wrote it (`CLEARFEA_COMMIT`), or "development". */
  commit: string;
  /** The last migration applied to the database (`d1_migrations`), or null where none is recorded. */
  lastMigration: string | null;
  bytes: number;
  /** Lines of the file: a row's statements are one line each, a table's or trigger's as the schema holds it. */
  lines: number;
  /** Every table put back, in the file's order, with its rows. */
  tables: { name: string; rows: number }[];
}

/** What a night's export did, for the log. */
export interface ExportSummary {
  key: string;
  bytes: number;
  tables: number;
  rows: number;
  /** Earlier exports removed for their age. */
  removed: number;
}

/** D1's limit on one statement (docs: D1 limits, "Maximum SQL statement length"). */
export const STATEMENT_LIMIT = 100_000;
/** What the file keeps a statement under, a margin below D1's limit. */
const STATEMENT_BYTES = 90_000;
/** Longest piece of a long text put back in pieces, as written (quotes doubled, line breaks marked). */
const PIECE_BYTES = 45_000;
/** A text shorter than this stays in its row's statement when the row is put back in pieces. */
const PIECE_FROM_BYTES = 256;
/** The table the file holds long texts in while it puts their rows back; dropped before the file ends. */
const PIECES = '"_clearfea_export_pieces"';
/**
 * Rows read in a table's first query, and at most in any one; between, as many as make about
 * PAGE_BYTES. The first is small because a D1 row may hold up to 2 MB and the Worker has 128 MB.
 */
const FIRST_PAGE_ROWS = 10;
const MAX_PAGE_ROWS = 1000;
const PAGE_BYTES = 4 * 2 ** 20;
/**
 * Queries one export may make. D1 allows 1,000 per invocation of a Worker; the export runs on a
 * trigger of its own, and keeps a margin for the rest of that invocation.
 */
const QUERY_BUDGET = 950;
/** Bytes of each part of a multipart upload but the last (R2 asks the same size of every part, at least 5 MiB). */
export const PART_BYTES = 8 * 2 ** 20;

const encoder = new TextEncoder();

/** A name in double quotes, as SQLite reads a name. */
function quotedName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/**
 * A marker for a line break that `text` does not hold: `\n`, then `\n_`, `\n__` and so on. Such a
 * marker begins with the only backslash it has, so no two of it can overlap, nor one with the text
 * around it, and replacing it back finds exactly the breaks it stood for.
 */
function markerFor(text: string, letter: "n" | "r"): string {
  let marker = `\\${letter}`;
  while (text.includes(marker)) marker += "_";
  return marker;
}

/**
 * A text as an SQL literal on one line: quotes doubled, and line breaks written as markers that
 * `replace()` turns back into them (D1's own export does the same with fixed markers, which a
 * text holding a backslash and an "n" would come back changed by).
 */
export function textLiteral(text: string): string {
  let body = text.replaceAll("'", "''");
  let lineFeed: string | null = null;
  let carriageReturn: string | null = null;
  if (body.includes("\n")) {
    lineFeed = markerFor(body, "n");
    body = body.replaceAll("\n", lineFeed);
  }
  if (body.includes("\r")) {
    carriageReturn = markerFor(body, "r");
    body = body.replaceAll("\r", carriageReturn);
  }
  let literal = `'${body}'`;
  // The carriage returns are put back first, inside: the line feeds' marker is then the only one left.
  if (carriageReturn !== null) literal = `replace(${literal},'${carriageReturn}',char(13))`;
  if (lineFeed !== null) literal = `replace(${literal},'${lineFeed}',char(10))`;
  return literal;
}

/**
 * How the export reads a column: a text as itself after a "t", any other value as SQLite's own
 * `quote()` writes it, which never begins with a "t". `quote()` is exact where JSON, in which D1
 * hands values to the Worker, is not: integers past 2^53, infinite reals (JSON has none), a real
 * with no fraction (a column without a type keeps it a real), and bytes. A text is quoted here
 * instead, so that its line breaks are written on one line.
 */
export function selected(column: string): string {
  return `CASE typeof(${column}) WHEN 'text' THEN 't' || ${column} ELSE quote(${column}) END`;
}

/** A value read as `selected()` reads it, as an SQL literal. */
export function literal(value: unknown, where: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`The database export read a value it cannot write, in ${where}: ${String(value)}.`);
  }
  return value.startsWith("t") ? textLiteral(value.slice(1)) : value;
}

/** UTF-8 bytes of a code point. */
function utf8Bytes(codePoint: number): number {
  return codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
}

/** What a character costs in a literal, counted generously: a quote as two bytes, a line break as a long marker. */
function literalBytes(char: string): number {
  if (char === "'") return 2;
  if (char === "\n" || char === "\r") return 16;
  return utf8Bytes(char.codePointAt(0) ?? 0);
}

/**
 * A long text cut into pieces whose literals each stay under about PIECE_BYTES, half of what a
 * statement may hold, so that a piece is short enough even in a text full of markers.
 */
export function pieces(text: string): string[] {
  const cost = literalBytes;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of text) {
    const c = cost(char);
    if (bytes + c > PIECE_BYTES && current !== "") {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += char;
    bytes += c;
  }
  if (current !== "" || out.length === 0) out.push(current);
  return out;
}

/** The statements of one row: its INSERT, after those that hold its long texts when it needs them. */
export class RowWriter {
  private piecesUsed = 0;
  /** Whether a statement so far has made the pieces table. */
  get usedPieces(): boolean {
    return this.piecesUsed > 0;
  }

  /** A row's values as `selected()` reads them. */
  row(table: string, columns: string[], values: unknown[]): string[] {
    const where = (i: number) => `${table}.${columns[i]}`;
    const literals = values.map((value, i) => literal(value, where(i)));
    const head = `INSERT INTO ${quotedName(table)} (${columns.map((c) => (c === ROWID ? c : quotedName(c))).join(",")}) VALUES(`;
    const statement = `${head}${literals.join(",")});`;
    // A UTF-16 unit is at most 3 bytes of UTF-8, so a statement this short is short enough.
    if (statement.length * 3 <= STATEMENT_BYTES || encoder.encode(statement).length <= STATEMENT_BYTES) return [statement];
    const before: string[] = [];
    for (const [i, value] of values.entries()) {
      if (typeof value !== "string" || !value.startsWith("t") || encoder.encode(literals[i] ?? "").length < PIECE_FROM_BYTES) continue;
      if (!this.usedPieces) {
        before.push(`CREATE TABLE ${PIECES} (id INTEGER NOT NULL, part INTEGER NOT NULL, piece TEXT NOT NULL, PRIMARY KEY (id, part));`);
      }
      this.piecesUsed += 1;
      const id = this.piecesUsed;
      const parts = pieces(value.slice(1));
      for (const [part, piece] of parts.entries()) {
        before.push(`INSERT INTO ${PIECES} (id,part,piece) VALUES(${id},${part},${textLiteral(piece)});`);
      }
      literals[i] = parts.map((_, part) => `(SELECT piece FROM ${PIECES} WHERE id=${id} AND part=${part})`).join("||");
    }
    const split = `${head}${literals.join(",")});`;
    for (const line of before) {
      if (encoder.encode(line).length > STATEMENT_BYTES) throw new Error(`A piece of a row of ${table} is longer than a statement may be.`);
    }
    if (encoder.encode(split).length > STATEMENT_BYTES) {
      throw new Error(`A row of ${table} is longer than D1 can take in one statement even with its texts in pieces.`);
    }
    return [...before, split];
  }

  /** What ends the rows: the pieces table dropped, if a row made it. */
  end(): string[] {
    return this.usedPieces ? [`DROP TABLE ${PIECES};`] : [];
  }
}

/**
 * Writes lines to one object of the file store: one put when they fit in a part, else a multipart
 * upload of equal parts, completed only at the end, so that a failed export leaves no file.
 */
class ObjectWriter {
  private upload: R2MultipartUpload | null = null;
  private readonly uploaded: R2UploadedPart[] = [];
  private part: Uint8Array;
  private filled = 0;
  bytes = 0;
  lines = 0;

  constructor(
    private readonly files: R2Bucket,
    private readonly key: string,
    private readonly partBytes: number,
  ) {
    this.part = new Uint8Array(partBytes);
  }

  async line(text: string): Promise<void> {
    const data = encoder.encode(`${text}\n`);
    this.bytes += data.length;
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) this.lines += 1;
    this.lines += 1;
    let at = 0;
    while (at < data.length) {
      const taken = Math.min(data.length - at, this.partBytes - this.filled);
      this.part.set(data.subarray(at, at + taken), this.filled);
      this.filled += taken;
      at += taken;
      if (this.filled === this.partBytes) await this.sendPart();
    }
  }

  private async sendPart(): Promise<void> {
    this.upload ??= await this.files.createMultipartUpload(this.key, { httpMetadata: { contentType: "application/sql; charset=utf-8" } });
    this.uploaded.push(await this.upload.uploadPart(this.uploaded.length + 1, this.part.subarray(0, this.filled)));
    this.part = new Uint8Array(this.partBytes);
    this.filled = 0;
  }

  async finish(): Promise<void> {
    if (this.upload === null) {
      await this.files.put(this.key, this.part.subarray(0, this.filled), { httpMetadata: { contentType: "application/sql; charset=utf-8" } });
      return;
    }
    if (this.filled > 0) await this.sendPart();
    await this.upload.complete(this.uploaded);
  }

  async abort(): Promise<void> {
    if (this.upload === null) return;
    try {
      await this.upload.abort();
    } catch (error) {
      console.error("Abandoning the database export's unfinished upload failed; R2 removes it after a week.", error);
    }
  }
}

interface SchemaRow {
  type: string;
  name: string;
  tbl_name: string;
  sql: string;
}

/** The rowid, written first for a table in which no column is its alias. */
const ROWID = "rowid";

/**
 * Whether a column is the table's rowid (SQLite: a sole primary key declared INTEGER), so that the
 * rowid is written as that column. Every other table's rowid is written beside its columns, so
 * that each row keeps it: queries order rows of equal times by it.
 */
function rowidAliased(info: { type: string; pk: number }[]): boolean {
  const keys = info.filter((column) => column.pk > 0);
  return keys.length === 1 && keys[0]?.type.toUpperCase() === "INTEGER";
}

/** Tables D1 keeps for itself, and SQLite's own, are not the database's to export. */
function ownTable(name: string): boolean {
  return !name.startsWith("_cf_") && !name.startsWith("sqlite_");
}

/** Counts the export's queries, and stops it before D1's limit for one invocation stops it unclearly. */
class Queries {
  used = 0;
  constructor(private readonly budget: number) {}
  take(): void {
    this.used += 1;
    if (this.used > this.budget) {
      throw new Error(
        `The database export needs more than ${this.budget} queries, more than one night's run may make. Export the database with wrangler d1 export instead (docs/DEPLOYMENT.md section 7.8), and move to a larger store (SPEC 17.7 rule 7).`,
      );
    }
  }
}

/** The UTC day of a moment, as in an export's key. */
export function exportDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

const EXPORT_KEY = /^database-exports\/(\d{4}-\d{2}-\d{2})\.(sql|json)$/;

/** Days an export is kept (the setting), read before anything is written so that a missing row stops it early. */
async function exportDays(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT value FROM settings WHERE name = ?").bind(EXPORT_DAYS).first<{ value: number }>();
  if (row === null) throw new Error(`The setting ${EXPORT_DAYS} is missing; apply the migrations.`);
  return row.value;
}

/**
 * Writes the whole database to `database-exports/<day>.sql` and its description beside it, then
 * removes the exports older than the setting's days. A second export on the same day replaces the
 * first. Throws, leaving every earlier export in place, when it cannot finish.
 */
export async function exportDatabase(
  db: D1Database,
  files: R2Bucket,
  at: Date,
  options: { commit?: string; partBytes?: number; queryBudget?: number } = {},
): Promise<ExportSummary> {
  const startedAt = new Date().toISOString();
  const queries = new Queries(options.queryBudget ?? QUERY_BUDGET);
  queries.take();
  const days = await exportDays(db);
  const day = exportDay(at);
  const key = `${EXPORT_PREFIX}${day}.sql`;
  queries.take();
  const { results: schema } = await db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid")
    .all<SchemaRow>();
  const tables = schema.filter((row) => row.type === "table" && ownTable(row.name));
  const virtual = tables.find((row) => /^CREATE\s+VIRTUAL\s+TABLE/i.test(row.sql));
  if (virtual !== undefined) throw new Error(`The database export cannot write the virtual table ${virtual.name}.`);
  const hasSequence = schema.some((row) => row.type === "table" && row.name === "sqlite_sequence");
  const rest = ["index", "trigger", "view"].flatMap((type) =>
    schema.filter((row) => row.type === type && ownTable(row.tbl_name) && ownTable(row.name)),
  );

  const writer = new ObjectWriter(files, key, options.partBytes ?? PART_BYTES);
  const rows = new RowWriter();
  const counted: { name: string; rows: number }[] = [];
  let lastMigration: string | null = null;
  try {
    await writer.line("PRAGMA defer_foreign_keys=TRUE;");
    // Every table before any row: a foreign key may name a table made later (a column added by a
    // later migration), and SQLite looks for the table it names at each row, deferred or not.
    for (const table of tables) await writer.line(`${table.sql};`);
    for (const table of tables) {
      queries.take();
      const { results: info } = await db
        .prepare(`PRAGMA table_info(${quotedName(table.name)})`)
        .all<{ name: string; type: string; pk: number }>();
      const aliased = rowidAliased(info);
      const columns = [...(aliased ? [] : [ROWID]), ...info.map((column) => column.name)];
      const values = columns.map((column) => (column === ROWID ? `quote(${ROWID})` : selected(quotedName(column))));
      const select = `SELECT ${ROWID}, ${values.join(", ")} FROM ${quotedName(table.name)} WHERE ${ROWID} > ? ORDER BY ${ROWID} LIMIT ?`;
      // Below every rowid SQLite gives (they are 64-bit integers); compared exactly with an integer.
      let after = -1e19;
      let pageRows = FIRST_PAGE_ROWS;
      let count = 0;
      for (;;) {
        queries.take();
        const page = await db.prepare(select).bind(after, pageRows).raw<unknown[]>();
        let pageBytes = 0;
        for (const raw of page) {
          after = raw[0] as number;
          for (const statement of rows.row(table.name, columns, raw.slice(1))) {
            pageBytes += statement.length;
            await writer.line(statement);
          }
        }
        count += page.length;
        if (page.length < pageRows) break;
        pageRows = Math.max(1, Math.min(MAX_PAGE_ROWS, Math.floor((PAGE_BYTES * page.length) / Math.max(pageBytes, 1))));
      }
      counted.push({ name: table.name, rows: count });
      if (table.name === "d1_migrations") {
        queries.take();
        const last = await db.prepare('SELECT name FROM "d1_migrations" ORDER BY id DESC LIMIT 1').first<{ name: string }>();
        lastMigration = last?.name ?? null;
      }
    }
    for (const line of rows.end()) await writer.line(line);
    if (hasSequence) {
      // Each AUTOINCREMENT table's counter, so that an id once given is not given again.
      await writer.line("DELETE FROM sqlite_sequence;");
      queries.take();
      const { results: sequences } = await db
        .prepare(`SELECT ${selected("name")} AS name, ${selected("seq")} AS seq FROM sqlite_sequence ORDER BY rowid`)
        .all<{ name: string; seq: string }>();
      for (const { name, seq } of sequences) {
        await writer.line(`INSERT INTO sqlite_sequence (name,seq) VALUES(${literal(name, "sqlite_sequence.name")},${literal(seq, "sqlite_sequence.seq")});`);
      }
    }
    for (const row of rest) await writer.line(`${row.sql};`);
    await writer.finish();
  } catch (error) {
    await writer.abort();
    throw error;
  }

  const manifest: ExportManifest = {
    format: "clearfea-database-export",
    version: 1,
    file: key.slice(EXPORT_PREFIX.length),
    day,
    startedAt,
    finishedAt: new Date().toISOString(),
    commit: options.commit || "development",
    lastMigration,
    bytes: writer.bytes,
    lines: writer.lines,
    tables: counted,
  };
  await files.put(`${EXPORT_PREFIX}${day}.json`, `${JSON.stringify(manifest, null, 2)}\n`, {
    httpMetadata: { contentType: "application/json" },
  });
  const removed = await removeOldExports(files, at, days);
  return { key, bytes: writer.bytes, tables: counted.length, rows: counted.reduce((sum, t) => sum + t.rows, 0), removed };
}

/**
 * Removes the exports (both files) of days more than `days` before `at`'s day. Only keys of the
 * exports' own shape are touched; anything else under the prefix stays.
 */
export async function removeOldExports(files: R2Bucket, at: Date, days: number): Promise<number> {
  const oldest = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) - days * 86_400_000);
  const first = exportDay(oldest);
  const old: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix: EXPORT_PREFIX, cursor, limit: 1000 });
    for (const object of page.objects) {
      const day = EXPORT_KEY.exec(object.key)?.[1];
      if (day !== undefined && day <= first) old.push(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  for (let i = 0; i < old.length; i += 1000) await files.delete(old.slice(i, i + 1000));
  return old.filter((name) => name.endsWith(".sql")).length;
}
