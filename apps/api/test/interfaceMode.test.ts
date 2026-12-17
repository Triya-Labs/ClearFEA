// SPDX-License-Identifier: AGPL-3.0-or-later
// Simple and Advanced modes (M19.2d, SPEC 0.6 and 13.2 rule 5, ADR-183): the user's own mode on
// the profile, a simulation's override on its record and outside its spec, and migration 0045,
// which adds the two columns and nothing else.
import {
  type SimulationView,
  validateProfileResponse,
  validateSimulationListResponse,
  validateSimulationResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { userProject } from "../src/db/projects";
import { repairSpaces } from "../src/db/spaces";

function call(method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await exports.default.fetch("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function json<T>(response: Response, status: number, validate: (v: unknown) => { ok: true; value: T } | { ok: false; errors: string[] }): Promise<T> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  const checked = validate(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

let alice = "";
let bob = "";
let aliceId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("UPDATE users SET interface_mode = NULL"),
  ]);
});

/**
 * A simulation of Alice's as code from before M19.2d left it: written without the new column,
 * at a time of change in the past so that a later change of it would show.
 */
async function oldSimulation(): Promise<string> {
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const projectId = made.id;
  const [geometryId, simulationId] = [crypto.randomUUID(), crypto.randomUUID()];
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, confirmed_unit, scaling, body_count, face_count)
       VALUES (?, ?, ?, 'bracket.step', 100, 'ready', 'mm', 1, 1, 3)`,
    ).bind(geometryId, aliceId, projectId),
    env.DB.prepare(
      `INSERT INTO simulations (id, owner_id, geometry_id, project_id, name, analysis_type, spec_version, spec, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Static 1', 'linear_static', 1, ?, '2026-11-01T08:00:00.000Z', '2026-11-01T08:00:00.000Z')`,
    ).bind(simulationId, aliceId, geometryId, projectId, JSON.stringify({ ...fixture, geometryId })),
  ]);
  await repairSpaces(env.DB);
  return simulationId;
}

const simulationOf = async (cookie: string, id: string): Promise<SimulationView> =>
  (await json(await call("GET", `/api/simulations/${id}`, cookie), 200, validateSimulationResponse)).simulation;

describe("the user's interface mode (M19.2d)", () => {
  it("is advanced until the user chooses, and a change of it is the user's alone", async () => {
    const before = (await json(await call("GET", "/api/profile", alice), 200, validateProfileResponse)).profile;
    expect(before.interfaceMode).toBe("advanced");

    const changed = (await json(await call("PATCH", "/api/profile", alice, { interfaceMode: "simple" }), 200, validateProfileResponse)).profile;
    expect(changed.interfaceMode).toBe("simple");
    // A change of another field leaves it.
    const renamed = (await json(await call("PATCH", "/api/profile", alice, { name: "Alice" }), 200, validateProfileResponse)).profile;
    expect(renamed.interfaceMode).toBe("simple");
    expect((await json(await call("GET", "/api/profile", bob), 200, validateProfileResponse)).profile.interfaceMode).toBe("advanced");

    expect((await json(await call("PATCH", "/api/profile", alice, { interfaceMode: "advanced" }), 200, validateProfileResponse)).profile.interfaceMode).toBe("advanced");
  });

  it("refuses a mode that is neither simple nor advanced", async () => {
    expect((await call("PATCH", "/api/profile", alice, { interfaceMode: "expert" })).status).toBe(400);
    expect((await call("PATCH", "/api/profile", alice, { interfaceMode: null })).status).toBe(400);
    // The database refuses one too, whatever writes it.
    await expect(env.DB.prepare("UPDATE users SET interface_mode = 'expert' WHERE id = ?").bind(aliceId).run()).rejects.toThrow(/CHECK/);
  });
});

describe("a simulation's interface mode (M19.2d)", () => {
  it("opens a simulation saved before M19.2d unchanged, following its owner's mode", async () => {
    const id = await oldSimulation();
    const opened = await simulationOf(alice, id);
    expect(opened.mode).toBeNull();
    expect(opened.spec).toEqual({ ...fixture, geometryId: opened.geometryId });
    expect(opened.updatedAt).toBe("2026-11-01T08:00:00.000Z");
    const listed = await json(await call("GET", `/api/simulations?geometryId=${opened.geometryId}`, alice), 200, validateSimulationListResponse);
    expect(listed.simulations.map((s) => s.mode)).toEqual([null]);
  });

  it("sets and clears the override without touching the spec or the time of the last change", async () => {
    const id = await oldSimulation();
    const before = await simulationOf(alice, id);
    const simple = (await json(await call("PUT", `/api/simulations/${id}/mode`, alice, { mode: "simple" }), 200, validateSimulationResponse)).simulation;
    expect(simple.mode).toBe("simple");
    expect(simple.spec).toEqual(before.spec);
    expect(simple.updatedAt).toBe(before.updatedAt);
    expect((await simulationOf(alice, id)).mode).toBe("simple");

    const advanced = (await json(await call("PUT", `/api/simulations/${id}/mode`, alice, { mode: "advanced" }), 200, validateSimulationResponse)).simulation;
    expect(advanced.mode).toBe("advanced");
    const cleared = (await json(await call("PUT", `/api/simulations/${id}/mode`, alice, { mode: null }), 200, validateSimulationResponse)).simulation;
    expect(cleared.mode).toBeNull();
    expect(cleared).toEqual(before);
    // The spec stored is byte for byte what it was.
    const row = await env.DB.prepare("SELECT spec FROM simulations WHERE id = ?").bind(id).first<{ spec: string }>();
    expect(row?.spec).toBe(JSON.stringify({ ...fixture, geometryId: before.geometryId }));
  });

  it("is the owner's to change: another user sees no such simulation", async () => {
    const id = await oldSimulation();
    expect((await call("PUT", `/api/simulations/${id}/mode`, bob, { mode: "simple" })).status).toBe(404);
    expect((await simulationOf(alice, id)).mode).toBeNull();
    expect((await call("PUT", `/api/simulations/${id}/mode`, "", { mode: "simple" })).status).toBe(401);
  });

  it("refuses a mode that is not simple, advanced or null, and a simulation in the trash", async () => {
    const id = await oldSimulation();
    expect((await call("PUT", `/api/simulations/${id}/mode`, alice, { mode: "expert" })).status).toBe(400);
    expect((await call("PUT", `/api/simulations/${id}/mode`, alice, {})).status).toBe(400);
    const made = await userProject(env.DB, aliceId);
    if (made === null) throw new Error("The user's project was not made.");
    const projectId = made.id;
    await env.DB.prepare("UPDATE projects SET deleted_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").bind(projectId).run();
    try {
      expect((await call("PUT", `/api/simulations/${id}/mode`, alice, { mode: "simple" })).status).toBe(409);
    } finally {
      await env.DB.prepare("UPDATE projects SET deleted_at = NULL WHERE id = ?").bind(projectId).run();
    }
  });
});

describe("migration 0045", () => {
  const SCRIPTS = import.meta.glob("../scripts/0045-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  /** The workbench's own tables, indexes and triggers: a server's own objects in the same database are not this check's. */
  const OWN = new Set(
    env.TEST_MIGRATIONS.flatMap((m) => m.queries.join("\n").match(/CREATE (?:TABLE|INDEX|UNIQUE INDEX|TRIGGER) (?:IF NOT EXISTS )?(\w+)/g) ?? []).map(
      (statement) => statement.split(/\s+/).at(-1) ?? "",
    ),
  );

  it("adds the two columns only, keeps every row, and its undo script takes them out again", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0045_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const schema = async () =>
      (await db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all<{ type: string; name: string; sql: string | null }>()).results.filter(
        (object) => OWN.has(object.name),
      );
    const columns = async (table: string) => (await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()).results.map((c) => c.name);
    const before = await schema();
    const [users, simulations] = [await columns("users"), await columns("simulations")];
    await db.prepare("INSERT INTO users (id, login, name) VALUES ('u-0045', 'u-0045', 'Before')").run();

    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    const changed = (await schema()).filter((object) => !before.some((old) => JSON.stringify(old) === JSON.stringify(object)));
    expect(changed.map((object) => `${object.type} ${object.name}`).sort()).toEqual(["table simulations", "table users"]);
    expect(await columns("users")).toEqual([...users, "interface_mode"]);
    expect(await columns("simulations")).toEqual([...simulations, "interface_mode"]);
    // A row from before reads NULL, which the code takes as before.
    expect(await db.prepare("SELECT name, interface_mode FROM users WHERE id = 'u-0045'").first()).toEqual({ name: "Before", interface_mode: null });

    const undo = (SCRIPTS["../scripts/0045-interface-mode-undo.sql"] ?? "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    expect(undo.length).toBe(3);
    await db.batch(undo.map((sql) => db.prepare(sql)));
    expect(await schema()).toEqual(before);
    expect(await db.prepare("SELECT name FROM users WHERE id = 'u-0045'").first()).toEqual({ name: "Before" });
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0045%'").all()).results).toEqual([]);
    // It applies again, to the same end.
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns("users")).toEqual([...users, "interface_mode"]);
  });
});
