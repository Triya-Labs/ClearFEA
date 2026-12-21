// SPDX-License-Identifier: AGPL-3.0-or-later
// The nightly export of the database to the file store (M24.8, SPEC 17.7 rule 6, 17.10, ADR-280).
// D1 keeps 30 days of Time Travel of its own; beside it, the Worker writes the whole database once
// a night as one SQL file, `database-exports/<day>.sql`, with a small description of it,
// `database-exports/<day>.json`, and removes the exports older than `database_export_days`.
// A restore puts the file's rows in the order they load in (`apps/api/scripts/restore-order.mjs`,
// ADR-376: the rows are written children first, below, and the deferred foreign keys of the file's
// first line hold for one transaction, while D1's import of a large file commits more than once),
// loads that into an empty database (`wrangler d1 execute --file`, docs/DEPLOYMENT.md section 7.8),
// and `apps/api/scripts/restore-check.mjs` compares the restored tables with the description.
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
 * Rows whose sizes one query reads, and the bytes one query of rows may read: the rows are read
 * in pages cut from those sizes, so that no page is far over PAGE_BYTES however its rows differ (D1
 * refuses a result over 50 MB, the Worker has 128 MB, and a row may hold 2 MB).
 */
const SIZE_ROWS = 1000;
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
 * A marker for a character that `text` does not hold: `\n`, then `\n_`, `\n__` and so on. Such a
 * marker begins with the only backslash it has, so no two of it can overlap, nor one with the text
 * around it, and replacing it back finds exactly the characters it stood for.
 */
function markerFor(text: string, letter: "n" | "r" | "0"): string {
  let marker = `\\${letter}`;
  while (text.includes(marker)) marker += "_";
  return marker;
}

/**
 * The characters a literal cannot hold as they are, in the order they are written as markers: line
 * breaks, which would break the one line a statement has, and U+0000, at which SQLite stops
 * reading a statement (a text may hold one: a description is any string).
 */
const MARKED: readonly { char: string; letter: "n" | "r" | "0"; code: number }[] = [
  { char: "\n", letter: "n", code: 10 },
  { char: "\r", letter: "r", code: 13 },
  { char: "\0", letter: "0", code: 0 },
];

/**
 * A text as an SQL literal on one line: quotes doubled, and line breaks and U+0000 written as
 * markers that `replace()` turns back into them (D1's own export does the same for line breaks
 * with fixed markers, which a text holding a backslash and an "n" would come back changed by).
 */
export function textLiteral(text: string): string {
  let body = text.replaceAll("'", "''");
  const markers: { marker: string; code: number }[] = [];
  for (const { char, letter, code } of MARKED) {
    if (!body.includes(char)) continue;
    const marker = markerFor(body, letter);
    body = body.replaceAll(char, marker);
    markers.push({ marker, code });
  }
  let literal = `'${body}'`;
  // Put back in the reverse order, the last marker written innermost: each is then the only one
  // of its kind left when it is replaced.
  for (const { marker, code } of markers.reverse()) literal = `replace(${literal},'${marker}',char(${code}))`;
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

/** What a character costs in a literal, counted generously: a quote as two bytes, a marked one as a long marker. */
function literalBytes(char: string): number {
  if (char === "'") return 2;
  if (char === "\n" || char === "\r" || char === "\0") return 16;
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

/**
 * The order the tables' rows are read in: a table before every table its foreign keys name, as far
 * as the keys allow (in a loop of keys, the first table left in `names`' order goes next), and
 * otherwise in `names`' order. The export is read while the site serves, one page after another,
 * not as one snapshot: a row whose parent is read after it had that parent when it was read, so
 * rows added or pointed elsewhere meanwhile never leave a row without its parent in the file; only
 * a parent deleted between the two reads can. The rows are written in this order too, so the file
 * loads as it is only in one transaction; `scripts/restore-order.mjs` writes it again parents first
 * for a load that commits more than once (ADR-376).
 */
export function childrenFirst(names: string[], parents: ReadonlyMap<string, readonly string[]>): string[] {
  const known = new Set(names);
  const edges = names.map((child) => ({
    child,
    parents: [...new Set(parents.get(child) ?? [])].filter((parent) => parent !== child && known.has(parent)),
  }));
  const placed = new Set<string>();
  const order: string[] = [];
  while (order.length < names.length) {
    const waiting = (name: string) => edges.some((edge) => !placed.has(edge.child) && edge.parents.includes(name));
    const next = names.find((name) => !placed.has(name) && !waiting(name)) ?? names.find((name) => !placed.has(name));
    if (next === undefined) break;
    placed.add(next);
    order.push(next);
  }
  return order;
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
  // A virtual table has no rows of its own to write, and a table without a rowid none to page by.
  queries.take();
  const { results: kinds } = await db.prepare("PRAGMA table_list").all<{ schema: string; name: string; type: string; wr: number }>();
  for (const kind of kinds) {
    if (kind.schema !== "main" || !ownTable(kind.name)) continue;
    if (kind.type === "virtual") throw new Error(`The database export cannot write the virtual table ${kind.name}.`);
    if (kind.wr === 1) throw new Error(`The database export cannot write ${kind.name}, a table without a rowid.`);
  }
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
    const shapes = new Map<string, { info: { name: string; type: string; pk: number }[]; parents: string[] }>();
    for (const table of tables) {
      queries.take();
      const { results: info } = await db
        .prepare(`PRAGMA table_info(${quotedName(table.name)})`)
        .all<{ name: string; type: string; pk: number }>();
      queries.take();
      const { results: keys } = await db.prepare(`PRAGMA foreign_key_list(${quotedName(table.name)})`).all<{ table: string }>();
      shapes.set(table.name, { info, parents: keys.map((key) => key.table) });
    }
    const order = childrenFirst(
      tables.map((table) => table.name),
      new Map([...shapes].map(([name, shape]) => [name, shape.parents])),
    );
    for (const name of order) {
      const info = shapes.get(name)?.info ?? [];
      const table = quotedName(name);
      const columns = [...(rowidAliased(info) ? [] : [ROWID]), ...info.map((column) => column.name)];
      const values = columns.map((column) => (column === ROWID ? `quote(${ROWID})` : selected(quotedName(column))));
      // Rowids go to and from D1 as text: as JSON numbers, those past 2^53 would round.
      const size = info.map((column) => `COALESCE(length(CAST(${quotedName(column.name)} AS BLOB)), 0)`).join(" + ");
      const firstSizes = `SELECT CAST(${ROWID} AS TEXT), ${size} FROM ${table} ORDER BY ${ROWID} LIMIT ${SIZE_ROWS}`;
      const nextSizes = `SELECT CAST(${ROWID} AS TEXT), ${size} FROM ${table} WHERE ${ROWID} > CAST(? AS INTEGER) ORDER BY ${ROWID} LIMIT ${SIZE_ROWS}`;
      const select = `SELECT ${values.join(", ")} FROM ${table} WHERE ${ROWID} >= CAST(? AS INTEGER) AND ${ROWID} <= CAST(? AS INTEGER) ORDER BY ${ROWID}`;
      let after: string | null = null;
      let count = 0;
      for (;;) {
        queries.take();
        const sizes: [string, number][] =
          after === null
            ? await db.prepare(firstSizes).raw<[string, number]>()
            : await db.prepare(nextSizes).bind(after).raw<[string, number]>();
        // Pages of rows from first to last of a run of sizes that fits in PAGE_BYTES, one row at least.
        for (let start = 0; start < sizes.length; ) {
          let end = start;
          let bytes = sizes[start]?.[1] ?? 0;
          while (end + 1 < sizes.length && bytes + (sizes[end + 1]?.[1] ?? 0) <= PAGE_BYTES) {
            end += 1;
            bytes += sizes[end]?.[1] ?? 0;
          }
          queries.take();
          const page = await db.prepare(select).bind(sizes[start]?.[0], sizes[end]?.[0]).raw<unknown[]>();
          for (const raw of page) {
            for (const statement of rows.row(name, columns, raw)) await writer.line(statement);
          }
          count += page.length;
          start = end + 1;
        }
        const last = sizes.at(-1);
        if (sizes.length < SIZE_ROWS || last === undefined) break;
        after = last[0];
      }
      counted.push({ name, rows: count });
      if (name === "d1_migrations") {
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
