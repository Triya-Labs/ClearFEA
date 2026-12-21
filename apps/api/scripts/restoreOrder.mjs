// SPDX-License-Identifier: AGPL-3.0-or-later
// How restore-order.mjs puts a nightly export's rows in an order a database can load them in one
// statement after another (ADR-376, docs/DEPLOYMENT.md section 7.8). Kept free of I/O so the API
// tests can run it against a database of their own.
//
// The export reads, and writes, a table's rows before those of the tables its foreign keys name
// (`childrenFirst` in src/db/backups.ts): it is read while the site serves, and that order is what
// keeps every row's parent in the file. It defers the foreign keys once, at its top, which holds
// for one transaction only; D1's import of a large file commits more than once, and then refuses
// the first commit that holds a child without its parent ("FOREIGN KEY constraint failed"). So the
// file is loaded into a scratch database with its keys unchecked, every row is checked to have its
// parent in the file, and the same lines are written again with each row after the rows it names.

/** The table the export holds long texts in while it puts their rows back (src/db/backups.ts). */
const PIECES = '"_clearfea_export_pieces"';
/** The scratch database's table of the file's row lines, one row of it for each row of the file. */
const LINES = '"_clearfea_restore_lines"';

/** A name in double quotes, as SQLite reads a name. */
const quoted = (name) => `"${name.replaceAll('"', '""')}"`;

const ROW = /^INSERT INTO "((?:[^"]|"")+)" \(/;

/**
 * The table a line of an export writes a row of, or null when the line is not a row's.
 *
 * @param {string} line
 * @returns {string | null}
 */
export function rowTable(line) {
  const name = ROW.exec(line)?.[1];
  return name === undefined ? null : name.replaceAll('""', '"');
}

/** @param {string} line */
const piecesLine = (line) => line.startsWith(`INSERT INTO ${PIECES} `) || line.startsWith(`CREATE TABLE ${PIECES} `);

/**
 * The order tables' rows load in: a table after every table its foreign keys name, otherwise in
 * `names`' order. A table that names itself is not held back by that key (its rows are put in order
 * among themselves, `rowsParentsFirst`); tables whose keys name each other in a loop cannot be put
 * in order, and are named in the error.
 *
 * @param {string[]} names
 * @param {ReadonlyMap<string, readonly string[]>} parents
 * @returns {string[]}
 */
export function parentsFirst(names, parents) {
  const known = new Set(names);
  const placed = new Set();
  const order = [];
  const ready = (name) => (parents.get(name) ?? []).every((parent) => parent === name || !known.has(parent) || placed.has(parent));
  while (order.length < names.length) {
    const next = names.find((name) => !placed.has(name) && ready(name));
    if (next === undefined) {
      const left = names.filter((name) => !placed.has(name));
      throw new Error(
        `The foreign keys of ${left.join(", ")} name each other in a loop, so their rows cannot be put in an order that loads one statement at a time.`,
      );
    }
    placed.add(next);
    order.push(next);
  }
  return order;
}

/**
 * The order of a table's rows whose foreign keys name rows of the same table: a row after the rows
 * it names, otherwise in `rows`' order. A row that names itself is put back as it is; rows that name
 * each other in a loop cannot be, and are named in the error.
 *
 * @param {string} table
 * @param {string[]} rows rowids, in the file's order
 * @param {[string, string][]} edges [child, parent] rowids
 * @returns {string[]}
 */
export function rowsParentsFirst(table, rows, edges) {
  const parentsOf = new Map();
  for (const [child, parent] of edges) {
    if (child === parent) continue;
    const list = parentsOf.get(child) ?? [];
    list.push(parent);
    parentsOf.set(child, list);
  }
  const position = new Map(rows.map((row, i) => [row, i]));
  const done = new Set();
  const order = [];
  for (const start of rows) {
    if (done.has(start)) continue;
    // Depth first from each row in the file's order, its parents first; `open` is the path being followed.
    const open = new Set();
    const stack = [{ row: start, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top === undefined) break;
      if (top.next === 0) open.add(top.row);
      const parents = (parentsOf.get(top.row) ?? []).filter((p) => position.has(p)).sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
      const parent = parents[top.next];
      if (parent === undefined) {
        stack.pop();
        open.delete(top.row);
        done.add(top.row);
        order.push(top.row);
        continue;
      }
      top.next += 1;
      if (done.has(parent)) continue;
      if (open.has(parent)) {
        throw new Error(`Rows ${[...open].join(", ")} of ${table} name each other in a loop, so they cannot be put back one statement at a time.`);
      }
      stack.push({ row: parent, next: 0 });
    }
  }
  return order;
}

/**
 * What SQLite's foreign_key_check found, a line a table: its rows that name a row the file does
 * not hold, and the tables they name.
 *
 * @param {{ table: string, rowid: unknown, parent: string }[]} found
 * @returns {string[]}
 */
export function orphanLines(found) {
  const byTable = new Map();
  for (const { table, rowid, parent } of found) {
    const entry = byTable.get(table) ?? { rows: [], parents: new Set() };
    entry.rows.push(String(rowid));
    entry.parents.add(parent);
    byTable.set(table, entry);
  }
  return [...byTable].map(
    ([table, { rows, parents }]) =>
      `${table}: ${rows.length} ${rows.length === 1 ? "row names a row" : "rows name rows"} of ${[...parents].join(", ")} that the file does not hold (rowid ${rows.slice(0, 5).join(", ")}${rows.length > 5 ? ", ..." : ""})`,
  );
}

/**
 * @typedef {object} Scratch A scratch database, empty, whose foreign keys are not checked as rows go in.
 * @property {(sql: string) => Promise<void>} exec runs one or more statements, as an SQL file holds them
 * @property {(sql: string, params: unknown[]) => Promise<void>} run runs one statement with its values
 * @property {(sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>} all reads rows
 */

/**
 * @typedef {object} Ordered
 * @property {string[]} orphans one line a table whose rows name a row the file does not hold; nothing is written when there are any
 * @property {{ name: string, rows: number }[]} tables the tables in the order their rows are written
 * @property {boolean} moved whether any row line was written elsewhere than the file had it
 */

/**
 * Reads an export's lines into `scratch`, then, unless a row names a row the file does not hold,
 * writes the same lines through `write`: the file's lines up to its first row, the long texts'
 * table if a row uses it, every table's rows after the rows they name (each row after the pieces of
 * its long texts, as the file has them), then the file's lines after its last row. A row's line is
 * the line as the file has it, so the restored rows are the export's rows.
 *
 * @param {AsyncIterable<string> | Iterable<string>} lines the export's lines, without their line breaks
 * @param {Scratch} scratch
 * @param {(line: string) => Promise<void> | void} write
 * @returns {Promise<Ordered>}
 */
export async function restoreOrder(lines, scratch, write) {
  /** @type {string[]} */
  const head = [];
  /** @type {string[]} */
  const tail = [];
  /** @type {string[]} */
  let pending = [];
  let piecesTable = null;
  let part = "head";
  let group = 0;
  const fileOrder = [];
  for await (const line of lines) {
    const table = rowTable(line);
    if (part === "head" && (table !== null || piecesLine(line))) {
      await scratch.exec(head.join("\n"));
      await scratch.exec(`CREATE TABLE ${LINES} (grp INTEGER PRIMARY KEY, tbl TEXT NOT NULL, row INTEGER NOT NULL, text TEXT NOT NULL)`);
      part = "rows";
    }
    if (part === "head") {
      head.push(line);
    } else if (part === "rows" && piecesLine(line)) {
      await scratch.exec(line);
      if (line.startsWith("CREATE TABLE")) piecesTable = line;
      else pending.push(line);
    } else if (part === "rows" && table !== null) {
      await scratch.exec(line);
      group += 1;
      // The row's rowid, as the scratch database gave it, beside its line: right after its INSERT,
      // before any other, so that last_insert_rowid() is the row's.
      await scratch.run(`INSERT INTO ${LINES} (grp, tbl, row, text) VALUES (?, ?, last_insert_rowid(), ?)`, [
        group,
        table,
        [...pending, line].join("\n"),
      ]);
      pending = [];
      if (fileOrder.at(-1) !== table) fileOrder.push(table);
    } else {
      part = "tail";
      tail.push(line);
    }
  }
  if (part === "head") {
    // A file without a row: nothing to put in order.
    await scratch.exec(head.join("\n"));
  } else if (tail.length > 0) {
    // The long texts' table dropped, the AUTOINCREMENT counters, the indexes, triggers and views:
    // loaded too, so that the file is read whole once before anything is written.
    await scratch.exec(tail.join("\n"));
  }
  if (pending.length > 0) throw new Error("The export ends with pieces of a long text and no row that uses them: the file is cut short.");

  const found = /** @type {{ table: string, rowid: unknown, parent: string }[]} */ (await scratch.all("PRAGMA foreign_key_check"));
  const orphans = orphanLines(found);
  if (orphans.length > 0) return { orphans, tables: [], moved: false };

  const names = (await scratch.all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid"))
    .map((row) => String(row.name))
    .filter((name) => !name.startsWith("sqlite_") && !name.startsWith("_cf_") && quoted(name) !== LINES);
  /** @type {Map<string, { table: string, from: string, to: string | null, id: number }[]>} */
  const keys = new Map();
  for (const name of names) {
    const list = await scratch.all(`PRAGMA foreign_key_list(${quoted(name)})`);
    keys.set(
      name,
      list.map((key) => ({ table: String(key.table), from: String(key.from), to: key.to == null ? null : String(key.to), id: Number(key.id) })),
    );
  }
  const order = parentsFirst(
    names,
    new Map([...keys].map(([name, list]) => [name, list.map((key) => key.table)])),
  );
  const loaded = order.filter((name) => fileOrder.includes(name));
  let moved = loaded.join("\n") !== fileOrder.join("\n");

  for (const line of head) await write(line);
  if (piecesTable !== null) await write(piecesTable);
  const tables = [];
  for (const name of loaded) {
    const own = (keys.get(name) ?? []).filter((key) => key.table === name);
    let count = 0;
    if (own.length === 0) {
      // Pages of lines in the file's order, so that a large table is never held whole.
      let after = 0;
      for (;;) {
        const page = await scratch.all(`SELECT grp, text FROM ${LINES} WHERE tbl = ? AND grp > ? ORDER BY grp LIMIT 500`, [name, after]);
        for (const row of page) await write(String(row.text));
        count += page.length;
        const last = page.at(-1);
        if (page.length < 500 || last === undefined) break;
        after = Number(last.grp);
      }
    } else {
      const rows = await scratch.all(`SELECT CAST(row AS TEXT) AS row, text FROM ${LINES} WHERE tbl = ? ORDER BY grp`, [name]);
      const edges = [];
      for (const pairs of await selfEdges(scratch, name, own)) edges.push(...pairs);
      const inOrder = rowsParentsFirst(
        name,
        rows.map((row) => String(row.row)),
        edges,
      );
      const text = new Map(rows.map((row) => [String(row.row), String(row.text)]));
      if (inOrder.some((row, i) => row !== String(rows[i]?.row))) moved = true;
      for (const row of inOrder) await write(text.get(row) ?? "");
      count = rows.length;
    }
    tables.push({ name, rows: count });
  }
  for (const line of tail) await write(line);
  return { orphans: [], tables, moved };
}

/**
 * The [child, parent] rowids of a table's rows that name rows of the same table, a list for each
 * such key (a key of several columns is one entry of foreign_key_list for each column).
 *
 * @param {Scratch} scratch
 * @param {string} name
 * @param {{ from: string, to: string | null, id: number }[]} own
 * @returns {Promise<[string, string][][]>}
 */
async function selfEdges(scratch, name, own) {
  const primary = (await scratch.all(`PRAGMA table_info(${quoted(name)})`))
    .filter((column) => Number(column.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((column) => String(column.name));
  const byKey = new Map();
  for (const key of own) byKey.set(key.id, [...(byKey.get(key.id) ?? []), key]);
  const out = [];
  for (const columns of byKey.values()) {
    const on = columns
      .map((key, i) => `p.${quoted(key.to ?? primary[i] ?? "rowid")} = c.${quoted(key.from)}`)
      .join(" AND ");
    const pairs = await scratch.all(
      `SELECT CAST(c.rowid AS TEXT) AS child, CAST(p.rowid AS TEXT) AS parent FROM ${quoted(name)} c JOIN ${quoted(name)} p ON ${on}`,
    );
    out.push(pairs.map((pair) => /** @type {[string, string]} */ ([String(pair.child), String(pair.parent)])));
  }
  return out;
}
