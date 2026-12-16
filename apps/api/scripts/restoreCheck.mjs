// SPDX-License-Identifier: AGPL-3.0-or-later
// What restore-check.mjs asks a restored database, and how it compares the answers with the
// description of the nightly export the database was restored from (M24.8, ADR-280,
// docs/DEPLOYMENT.md section 7.8). Kept free of I/O so the API tests can check it.

/** Tables D1 and SQLite keep for themselves. */
const OWN = (name) => !name.startsWith("_cf_") && !name.startsWith("sqlite_");

/** A name in double quotes, as SQLite reads a name. */
const quoted = (name) => `"${name.replaceAll('"', '""')}"`;

/**
 * The statements to run on the restored database, in order: each table's rows by name, the tables
 * there are, the last migration applied, and SQLite's own two checks.
 *
 * @param {{ tables: { name: string, rows: number }[] }} manifest the export's description
 * @returns {string[]}
 */
export function checkStatements(manifest) {
  return [
    ...manifest.tables.map(({ name }) => `SELECT COUNT(*) AS n FROM ${quoted(name)}`),
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    manifest.tables.some((t) => t.name === "d1_migrations")
      ? 'SELECT name FROM "d1_migrations" ORDER BY id DESC LIMIT 1'
      : "SELECT NULL AS name",
    "PRAGMA quick_check",
    "PRAGMA foreign_key_check",
  ];
}

/**
 * The comparison: one line per table (rows in the export, rows found), and what does not agree.
 * `answers` are the result rows of `checkStatements(manifest)`, statement by statement.
 *
 * @param {{ tables: { name: string, rows: number }[], lastMigration: string | null }} manifest
 * @param {Record<string, unknown>[][]} answers
 * @returns {{ tables: { name: string, exported: number, found: number | null }[], problems: string[] }}
 */
export function compareRestore(manifest, answers) {
  const problems = [];
  const count = manifest.tables.length;
  if (answers.length !== count + 4) {
    throw new Error(`Expected ${count + 4} answers from the database, got ${answers.length}.`);
  }
  const tables = manifest.tables.map(({ name, rows }, i) => {
    const found = Number(answers[i]?.[0]?.n ?? Number.NaN);
    if (found !== rows) problems.push(`${name}: ${rows} rows in the export, ${Number.isNaN(found) ? "none read" : found} in the database.`);
    return { name, exported: rows, found: Number.isNaN(found) ? null : found };
  });
  const present = (answers[count] ?? []).map((row) => String(row.name)).filter(OWN);
  const exported = new Set(manifest.tables.map((t) => t.name));
  for (const name of present) if (!exported.has(name)) problems.push(`${name}: a table the export does not hold.`);
  const last = answers[count + 1]?.[0]?.name ?? null;
  if (last !== manifest.lastMigration) {
    problems.push(`The last migration applied is ${last ?? "none"}, the export's is ${manifest.lastMigration ?? "none"}.`);
  }
  const quick = (answers[count + 2] ?? []).map((row) => Object.values(row)[0]);
  if (quick.length !== 1 || quick[0] !== "ok") problems.push(`SQLite's quick_check found: ${quick.join("; ")}.`);
  const keys = answers[count + 3] ?? [];
  if (keys.length > 0) {
    const shown = keys.slice(0, 5).map((row) => `${row.table} row ${row.rowid} names a missing row of ${row.parent}`);
    problems.push(`${keys.length} rows name a row that is not there: ${shown.join("; ")}${keys.length > 5 ? "; ..." : ""}.`);
  }
  return { tables, problems };
}
