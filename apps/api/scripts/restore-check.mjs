// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks a database restored from a nightly export (M24.8, ADR-280, docs/DEPLOYMENT.md section
// 7.8): every table the export holds has as many rows as the export's description says, no other
// table is there, the last migration applied is the export's, and SQLite's quick_check and
// foreign_key_check find nothing. Run from apps/api, after loading the export's .sql file into an
// empty database with `wrangler d1 execute <database> --file <day>.sql`:
//   node scripts/restore-check.mjs <day>.json <database> --remote
//   node scripts/restore-check.mjs <day>.json DB --local [--persist-to <folder>]
// Any further arguments go to wrangler as they are. With --remote, wrangler runs in an empty
// folder, so that it looks the database's name up in your Cloudflare account and never takes this
// folder's wrangler.jsonc, whose `clearfea` is a placeholder for local runs; it reads your account
// from CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID as wrangler always does. It prints one line a
// table and exits 1 when anything does not agree. It changes nothing in the database.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkStatements, compareRestore } from "./restoreCheck.mjs";

const API = fileURLToPath(new URL("..", import.meta.url));
const WRANGLER = join(API, "node_modules", ".bin", "wrangler");

try {
  const [manifestFile, database, ...rest] = process.argv.slice(2);
  if (!manifestFile || !database || !rest.some((a) => a === "--local" || a === "--remote")) {
    throw new Error(
      "Usage: node scripts/restore-check.mjs <the export's .json> <database> --remote|--local [wrangler's other options]",
    );
  }
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  if (manifest.format !== "clearfea-database-export" || manifest.version !== 1) {
    throw new Error(`${manifestFile} is not the description of a nightly export (format clearfea-database-export, version 1).`);
  }
  const statements = checkStatements(manifest);
  const remote = rest.includes("--remote");
  const cwd = remote ? mkdtempSync(join(tmpdir(), "restore-check-")) : API;
  const result = spawnSync(
    WRANGLER,
    ["d1", "execute", database, "--json", "--command", `${statements.join(";\n")};`, ...rest],
    { cwd, encoding: "utf8", maxBuffer: 64 * 2 ** 20 },
  );
  if (remote) rmSync(cwd, { recursive: true, force: true });
  if (result.status !== 0) throw new Error(`wrangler could not read ${database}:\n${result.stderr || result.stdout}`);
  // wrangler prints the answers of the statements as one JSON array, one entry a statement.
  const answers = JSON.parse(result.stdout.slice(result.stdout.indexOf("["))).map((entry) => entry.results ?? []);
  const { tables, problems } = compareRestore(manifest, answers);
  const width = Math.max(...tables.map((t) => t.name.length), 5);
  console.log(`Restored ${database} against the export of ${manifest.day} (commit ${manifest.commit}, ${manifest.lastMigration}):`);
  console.log(`${"table".padEnd(width)}  exported  found`);
  for (const t of tables) console.log(`${t.name.padEnd(width)}  ${String(t.exported).padStart(8)}  ${String(t.found ?? "-").padStart(5)}`);
  const rows = tables.reduce((sum, t) => sum + t.exported, 0);
  if (problems.length > 0) {
    console.error(`\n${problems.length} things do not agree:\n${problems.map((p) => `- ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`\nAll ${tables.length} tables and ${rows} rows agree; the last migration is the export's; quick_check ok; no row names a missing one.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
