// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes a nightly export again with every row after the rows it names, so that a database loads
// it one statement after another (ADR-376, docs/DEPLOYMENT.md section 7.8). The export writes a
// table's rows before those of the tables it names and defers the foreign keys for one transaction,
// which D1's import of a large file does not keep to: loaded as it is, such a file stops with
// "FOREIGN KEY constraint failed". Every export a release since M24.8 wrote is read the same way.
//
//   node scripts/restore-order.mjs <day>.sql <out>.sql
//
// It loads the file into a scratch SQLite database (Node's own, Node 22.13 or later) in a temporary
// folder, with its foreign keys unchecked, and runs SQLite's foreign_key_check: a row that names a
// row the file does not hold stops it, naming the tables (exit 3), and nothing is written. Else it
// writes <out>.sql, the same lines in the new order, which loads with `wrangler d1 execute --file`
// and is checked with restore-check.mjs against the export's own .json. It needs no install and
// changes no database; the scratch folder is removed at the end.

import { once } from "node:events";
import { createReadStream, createWriteStream, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { restoreOrder } from "./restoreOrder.mjs";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: node scripts/restore-order.mjs <the export's .sql> <the file to write>");
  process.exit(1);
}
if (resolve(input) === resolve(output)) {
  console.error("Write the new file beside the export, not over it: name another file.");
  process.exit(1);
}
if (!existsSync(input)) {
  console.error(`There is no file ${input}.`);
  process.exit(1);
}

/** @type {typeof import("node:sqlite")} */
let sqlite;
try {
  // Node prints a warning that its SQLite is experimental; it is the same SQLite D1 runs.
  process.removeAllListeners("warning");
  sqlite = await import("node:sqlite");
} catch {
  console.error(`This needs Node.js 22.13 or later, which has SQLite built in; this is Node.js ${process.versions.node}.`);
  process.exit(1);
}

const folder = mkdtempSync(join(tmpdir(), "restore-order-"));
const partial = `${output}.partial`;
let code = 0;
try {
  const db = new sqlite.DatabaseSync(join(folder, "scratch.sqlite"));
  db.exec("PRAGMA foreign_keys = OFF; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
  const prepared = new Map();
  const statement = (sql) => {
    let s = prepared.get(sql);
    if (s === undefined) {
      s = db.prepare(sql);
      prepared.set(sql, s);
    }
    return s;
  };
  const scratch = {
    exec: async (sql) => db.exec(sql),
    run: async (sql, params) => {
      statement(sql).run(...params);
    },
    all: async (sql, params = []) => statement(sql).all(...params),
  };
  const out = createWriteStream(partial, { encoding: "utf8" });
  const write = async (line) => {
    if (!out.write(`${line}\n`)) await once(out, "drain");
  };
  const started = Date.now();
  const lines = createInterface({ input: createReadStream(input, { encoding: "utf8" }), crlfDelay: Number.POSITIVE_INFINITY });
  const result = await restoreOrder(lines, scratch, write);
  out.end();
  await once(out, "finish");
  db.close();
  if (result.orphans.length > 0) {
    rmSync(partial, { force: true });
    console.error(
      `${input} holds rows that name a row it does not hold, so no database can load it as it is:\n${result.orphans.map((line) => `- ${line}`).join("\n")}\nIt was read while one of those rows was being deleted. Use the export of the night before.`,
    );
    code = 3;
  } else {
    rmSync(output, { force: true });
    renameSync(partial, output);
    const rows = result.tables.reduce((sum, t) => sum + t.rows, 0);
    console.log(
      `Wrote ${output}: ${result.tables.length} tables, ${rows} rows, every row after the rows it names (${result.moved ? "rows moved" : "already in that order"}), in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
    );
    console.log(`Load it into an empty database with wrangler d1 execute --file ${output}, then check it with restore-check.mjs and the export's .json.`);
  }
} catch (error) {
  rmSync(partial, { force: true });
  console.error(error instanceof Error ? error.message : error);
  code = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
process.exit(code);
