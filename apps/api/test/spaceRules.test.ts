// SPDX-License-Identifier: AGPL-3.0-or-later
// The rules of spaces at the database (M19.4b, SPEC 14.2 and 17.7, ADR-177): migration 0043 and
// the repair the scheduled tick runs (src/db/spaces.ts). The migration is tried alone on a
// database that migration 0042 has left with records of earlier code in it, which have no space:
// it must give each its owner's space, change no other row and no column, and add its indexes
// and rules and nothing else. Then what holds from the migration on: a record placed in a record
// of another space is refused, a record without a space still passes (earlier code must run on
// this database after a rollback) and is repaired within a tick, a job without a space is not
// handed to a worker, and the undo script takes the migration out again.
//
// Only the migrations up to 0043 are applied here, and only what migration 0043 itself changes
// is compared: a later migration, or a server's own tables in the same database, does not fail
// these checks.
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations, createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import handler from "../src/index";
import { claimQueuedJob, getClaimedJob, jobForAdmin, waitingJobs } from "../src/db/jobs";
import { repairSpaces, SPACED_BY_0042 as SPACE_OWNED_TABLES } from "../src/db/spaces";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The statements of a script without triggers: comment lines dropped, split at the semicolons. */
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

/** The indexes and triggers on the space-owned tables, by name, as the database describes them. */
async function rulesOf(db: D1Database): Promise<Map<string, string>> {
  const tables = SPACE_OWNED_TABLES.map((table) => `'${table}'`).join(", ");
  const found = await all<{ type: string; name: string; sql: string | null }>(
    db,
    `SELECT type, name, sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name IN (${tables}) AND name NOT LIKE 'sqlite_%'`,
  );
  return new Map(found.map((object) => [`${object.type} ${object.name}`, object.sql ?? ""]));
}

async function columnsOf(db: D1Database): Promise<Record<string, Row[]>> {
  const columns: Record<string, Row[]> = {};
  for (const table of SPACE_OWNED_TABLES) columns[table] = await all(db, `PRAGMA table_info(${table})`);
  return columns;
}

async function rowsOf(db: D1Database): Promise<Record<string, Row[]>> {
  const rows: Record<string, Row[]> = {};
  for (const table of SPACE_OWNED_TABLES) rows[table] = await all(db, `SELECT * FROM ${table} ORDER BY rowid`);
  return rows;
}

async function withoutASpace(db: D1Database): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of SPACE_OWNED_TABLES) {
    const [row] = await all<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${table} WHERE space_id IS NULL`);
    if (row !== undefined && row.n > 0) counts[table] = row.n;
  }
  return counts;
}

const withoutSpace = (rows: Row[]): Row[] => rows.map(({ space_id: _space, ...row }) => row);

/** The space-owned tables that migration 0042 gave no index starting with the space. */
const NEW_INDEXES = ["simulation_meshes", "views", "report_options", "report_figures"].map((table) => `index ${table}_without_space`);
const NEW_TRIGGERS = ["folders_parent", "projects_folder", "geometries_project", "simulations_geometry"].flatMap((rule) => [
  `trigger ${rule}_space_insert`,
  `trigger ${rule}_space_update`,
]);

describe("migration 0043, the rules of spaces (ADR-177)", () => {
  const db = () => env.MIGRATION_DB;
  let rulesBefore: Map<string, string>;
  let columnsBefore: Record<string, Row[]>;
  let rowsBefore: Record<string, Row[]>;
  let afterMigration: Record<string, Row[]>;

  const refused = async (message: RegExp, sql: string, ...values: unknown[]) => {
    await expect(
      db()
        .prepare(sql)
        .bind(...values)
        .run(),
      sql,
    ).rejects.toThrow(message);
  };
  const done = async (sql: string, ...values: unknown[]) => {
    const result = await db()
      .prepare(sql)
      .bind(...values)
      .run();
    expect(result.meta.changes, sql).toBe(1);
  };

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0042"));
    // Two users whose records have their spaces, as migration 0042 and the code after it leave
    // them, and two whose records are written as code from before it writes them: without one.
    const kept = seedUsers(2, "kept");
    await run(db(), kept.statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await run(db(), seedUsers(2, "old").statements);
    expect(Object.keys(await withoutASpace(db())).sort()).toEqual([...SPACE_OWNED_TABLES].sort());
    rulesBefore = await rulesOf(db());
    columnsBefore = await columnsOf(db());
    rowsBefore = await rowsOf(db());

    await applyD1Migrations(db(), through("0043"));
    afterMigration = await rowsOf(db());
  });

  it("gives every record without a space its owner's personal space, and changes nothing else in any row", async () => {
    expect(await withoutASpace(db())).toEqual({});
    for (const table of SPACE_OWNED_TABLES) {
      const before = rowsBefore[table] ?? [];
      const after = afterMigration[table] ?? [];
      expect(before.length, table).toBeGreaterThan(0);
      expect(withoutSpace(after), table).toEqual(withoutSpace(before));
      for (const [i, row] of before.entries()) expect(after[i]?.space_id, table).toBe(row.space_id ?? row.owner_id);
      // Every space named is one that exists: the owner's personal space.
      expect(await all(db(), `SELECT COUNT(*) AS n FROM ${table} WHERE space_id NOT IN (SELECT id FROM spaces)`), table).toEqual([{ n: 0 }]);
    }
  });

  it("changes no column and no earlier index or rule, and adds its four indexes and eight rules", async () => {
    expect(await columnsOf(db())).toEqual(columnsBefore);
    const rules = await rulesOf(db());
    for (const [name, sql] of rulesBefore) expect(rules.get(name), name).toBe(sql);
    const added = [...rules.keys()].filter((name) => !rulesBefore.has(name)).sort();
    expect(added).toEqual([...NEW_INDEXES, ...NEW_TRIGGERS].sort());
    // Each new index holds only the records without a space: none on a healthy database.
    for (const name of NEW_INDEXES) expect(rules.get(name), name).toMatch(/\(owner_id\) WHERE space_id IS NULL$/);
  });

  it("lets the repair find the records without a space by an index on every table, and find none", async () => {
    for (const table of SPACE_OWNED_TABLES) {
      const sql = `UPDATE ${table} SET space_id = owner_id WHERE space_id IS NULL`;
      const plan = (await all<{ detail: string }>(db(), `EXPLAIN QUERY PLAN ${sql}`)).map((step) => step.detail).join(" ");
      // Never a read through the whole table: a search of migration 0042's index on the space,
      // or a read of this migration's index, which holds only the records without a space.
      if (NEW_INDEXES.includes(`index ${table}_without_space`)) expect(plan, table).toContain(`USING INDEX ${table}_without_space`);
      else expect(plan, table).toMatch(new RegExp(`^SEARCH ${table} USING (COVERING )?INDEX \\w+ \\(space_id=\\?\\)`));
    }
    expect(await repairSpaces(db())).toBe(0);
    expect(await rowsOf(db())).toEqual(afterMigration);
  });

  describe("from the migration on", () => {
    // ra and rb: two users, each with a personal space. Every record below names ra as its owner,
    // so migration 0029's rules of one owner are met and only the space differs.
    const spec = JSON.stringify(fixture);
    const folder = "INSERT INTO folders (id, owner_id, space_id, name, parent_id) VALUES (?, 'ra', ?, 'Folder', ?)";
    const project = "INSERT INTO projects (id, owner_id, space_id, name, folder_id) VALUES (?, 'ra', ?, 'Project', ?)";
    const geometry = "INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes) VALUES (?, 'ra', ?, ?, 'part.step', 100)";
    const simulation = `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
                        VALUES (?, 'ra', ?, ?, ?, 'Simulation', 'linear_static', 1, ?)`;

    beforeAll(async () => {
      await run(db(), [
        "INSERT INTO users (id, login, name) VALUES ('ra', 'ra', 'User ra'), ('rb', 'rb', 'User rb')",
        // In ra's space: a folder, a project in it and a geometry of the project.
        "INSERT INTO folders (id, owner_id, space_id, name) VALUES ('f-a', 'ra', 'ra', 'Folder')",
        "INSERT INTO projects (id, owner_id, space_id, name, folder_id) VALUES ('p-a', 'ra', 'ra', 'Project', 'f-a')",
        "INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes) VALUES ('g-a', 'ra', 'ra', 'p-a', 'part.step', 100)",
        // In rb's space, at the top: a folder, a project and a geometry of that project.
        "INSERT INTO folders (id, owner_id, space_id, name) VALUES ('f-b', 'ra', 'rb', 'Folder')",
        "INSERT INTO projects (id, owner_id, space_id, name) VALUES ('p-b', 'ra', 'rb', 'Project')",
        "INSERT INTO geometries (id, owner_id, space_id, project_id, name, size_bytes) VALUES ('g-b', 'ra', 'rb', 'p-b', 'part.step', 100)",
      ]);
      expect(await all(db(), "SELECT id FROM spaces WHERE id IN ('ra', 'rb') ORDER BY id")).toEqual([{ id: "ra" }, { id: "rb" }]);
    });

    it("refuses a folder in a folder of another space, when it is made, moved or given another space", async () => {
      await refused(/folder parent must be a folder of the same space/, folder, "f-1", "rb", "f-a");
      await done(folder, "f-1", "ra", "f-a");
      await refused(/folder parent must be a folder of the same space/, "UPDATE folders SET parent_id = 'f-b' WHERE id = 'f-1'");
      await refused(/folder parent must be a folder of the same space/, "UPDATE folders SET space_id = 'rb' WHERE id = 'f-1'");
      await done("UPDATE folders SET name = 'Renamed' WHERE id = 'f-1'");
      await done("UPDATE folders SET parent_id = NULL WHERE id = 'f-1'");
    });

    it("refuses a project in a folder of another space, when it is made, moved or given another space", async () => {
      await refused(/project folder must be a folder of the same space/, project, "p-1", "rb", "f-a");
      await done(project, "p-1", "ra", "f-a");
      await refused(/project folder must be a folder of the same space/, "UPDATE projects SET folder_id = 'f-b' WHERE id = 'p-1'");
      await refused(/project folder must be a folder of the same space/, "UPDATE projects SET space_id = 'rb' WHERE id = 'p-1'");
      await done("UPDATE projects SET name = 'Renamed' WHERE id = 'p-1'");
      await done("UPDATE projects SET folder_id = NULL WHERE id = 'p-1'");
    });

    it("refuses a geometry in a project of another space, when it is made, moved or given another space", async () => {
      await refused(/geometry must belong to a project of the same space/, geometry, "g-1", "rb", "p-a");
      await done(geometry, "g-1", "ra", "p-a");
      await refused(/geometry must belong to a project of the same space/, "UPDATE geometries SET project_id = 'p-b' WHERE id = 'g-1'");
      await refused(/geometry must belong to a project of the same space/, "UPDATE geometries SET space_id = 'rb' WHERE id = 'g-1'");
      await done("UPDATE geometries SET name = 'renamed.step' WHERE id = 'g-1'");
    });

    it("refuses a simulation on a geometry of another space, when it is made, moved or given another space", async () => {
      await refused(/simulation must belong to the space of its geometry/, simulation, "s-1", "rb", "g-a", "p-a", spec);
      await done(simulation, "s-1", "ra", "g-a", "p-a", spec);
      await refused(/simulation must belong to the space of its geometry/, "UPDATE simulations SET geometry_id = 'g-b', project_id = 'p-b' WHERE id = 's-1'");
      await refused(/simulation must belong to the space of its geometry/, "UPDATE simulations SET space_id = 'rb' WHERE id = 's-1'");
      await done("UPDATE simulations SET name = 'Renamed' WHERE id = 's-1'");
    });

    it("still takes a record without a space, as earlier code writes one, and the repair gives it its owner's", async () => {
      // What code from before migration 0042 runs after a rollback: the same inserts, no space.
      await done(folder, "f-old", null, "f-a");
      await done(project, "p-old", null, "f-a");
      await done(geometry, "g-old", null, "p-old");
      await done(simulation, "s-old", null, "g-old", "p-old", spec);
      // And in a place that itself has no space yet.
      await done(folder, "f-older", null, "f-old");
      expect(await withoutASpace(db())).toEqual({ folders: 2, projects: 1, geometries: 1, simulations: 1 });

      expect(await repairSpaces(db())).toBe(5);
      expect(await withoutASpace(db())).toEqual({});
      expect(await all(db(), "SELECT DISTINCT space_id FROM folders WHERE id IN ('f-old', 'f-older')")).toEqual([{ space_id: "ra" }]);
      expect(await all(db(), "SELECT space_id FROM simulations WHERE id = 's-old'")).toEqual([{ space_id: "ra" }]);
      // A second run finds nothing to do.
      expect(await repairSpaces(db())).toBe(0);
    });

    it("hands no job without a space to a worker before the repair has given it one", async () => {
      // The claim reads each job's lane, a column of migration 0069 (M23.2a, ADR-368), which this
      // database, stopped at 0043, lacks: it is added for the claim and taken out again, so the
      // undo script below finds the columns 0043 left. So is the hosts' slot table, a column of
      // migration 0065 (M23.1a), which the idle-capacity rule reads (M24.23, ADR-382).
      await db().prepare("ALTER TABLE jobs ADD COLUMN lane TEXT").run();
      await db().prepare("ALTER TABLE hosts ADD COLUMN slots TEXT").run();
      try {
        await claimsOnlyRepairedJobs();
      } finally {
        await db().prepare("ALTER TABLE hosts DROP COLUMN slots").run();
        await db().prepare("ALTER TABLE jobs DROP COLUMN lane").run();
      }
    });

    async function claimsOnlyRepairedJobs(): Promise<void> {
      await done("INSERT INTO jobs (id, owner_id, type) VALUES ('j-old', 'ra', 'noop')");
      await done("INSERT INTO jobs (id, owner_id, space_id, type) VALUES ('j-new', 'ra', 'ra', 'noop')");
      const waiting = async () => (await waitingJobs(db(), ["noop"])).map((job) => job.id).filter((id) => id.startsWith("j-"));
      expect(await waiting()).toEqual(["j-new"]);
      expect(await claimQueuedJob(db(), "w-1", "j-old")).toBeNull();
      expect(await all(db(), "SELECT status, claimed_by FROM jobs WHERE id = 'j-old'")).toEqual([{ status: "queued", claimed_by: null }]);

      expect(await repairSpaces(db())).toBe(1);
      expect((await waiting()).sort()).toEqual(["j-new", "j-old"]);
      const claimed = await claimQueuedJob(db(), "w-1", "j-old");
      expect(claimed?.spaceId).toBe("ra");
    }

    it("gives a job that earlier code queued and a worker already holds its space before the worker's report is read", async () => {
      // Earlier code ran for a while (a rollback): it queued a solve and its run without a
      // space, and a worker took the job. The newer code is live again and the tick has not run.
      await run(db(), [
        "INSERT INTO jobs (id, owner_id, type, target_id, status, claimed_by) VALUES ('j-held', 'ra', 'noop', 'r-held', 'running', 'w-2')",
        "INSERT INTO jobs (id, owner_id, type, status, claimed_by) VALUES ('j-admin', 'ra', 'noop', 'running', 'w-3')",
      ]);
      expect(await withoutASpace(db())).toEqual({ jobs: 2 });
      const held = await getClaimedJob(db(), "w-2", "j-held");
      expect(held?.spaceId).toBe("ra");
      // One repair gave every such record its space: the admin's read finds its job repaired.
      expect(await withoutASpace(db())).toEqual({});
      expect((await jobForAdmin(db(), "j-admin"))?.spaceId).toBe("ra");
      expect(await getClaimedJob(db(), "w-9", "j-held")).toBeNull();
    });
  });

  it("is taken out by its undo script, which leaves every row as it is, and migration 0042's undo then runs", async () => {
    const before = await rowsOf(db());
    await run(db(), script("0043-space-rules-undo.sql"));
    expect(await rulesOf(db())).toEqual(rulesBefore);
    expect(await columnsOf(db())).toEqual(columnsBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0043%'")).toEqual([]);
    expect(await rowsOf(db())).toEqual(before);

    // It applies again, to the same end.
    await applyD1Migrations(db(), through("0043"));
    expect([...(await rulesOf(db())).keys()].filter((name) => !rulesBefore.has(name)).sort()).toEqual([...NEW_INDEXES, ...NEW_TRIGGERS].sort());
    expect(await rowsOf(db())).toEqual(before);

    // A database that goes back for good to code from before spaces: this undo, then 0042's.
    await run(db(), script("0043-space-rules-undo.sql"));
    await run(db(), script("0042-spaces-undo.sql"));
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name LIKE '0042%' OR name LIKE '0043%'")).toEqual([]);
    expect(await all(db(), "SELECT name FROM pragma_table_info('projects') WHERE name = 'space_id'")).toEqual([]);
  });
});

describe("the scheduled tick", () => {
  it("gives a record that earlier code made its owner's space, each minute, and goes on to its sweeps", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES ('tick-user', 'tick-user', 'Tick')"),
      env.DB.prepare("INSERT INTO projects (id, owner_id, name) VALUES ('tick-project', 'tick-user', 'Made by earlier code')"),
      env.DB.prepare("INSERT INTO jobs (id, owner_id, type) VALUES ('tick-job', 'tick-user', 'noop')"),
    ]);
    await handler.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: "* * * * *" }), env);
    expect(await env.DB.prepare("SELECT space_id FROM projects WHERE id = 'tick-project'").first()).toEqual({ space_id: "tick-user" });
    expect(await env.DB.prepare("SELECT space_id FROM jobs WHERE id = 'tick-job'").first()).toEqual({ space_id: "tick-user" });
  });
});
