// SPDX-License-Identifier: AGPL-3.0-or-later
// Re-mapping between preparations (M20.3d, SPEC 3.4 rules 1 to 6, 3.8 rule 6; ADR-228). Migration
// 0056 is tried on a database filled as the workbench leaves one: it adds the mapping reports and
// changes no row; its rules refuse a report across spaces, geometries or to the same preparation;
// the undo script takes it out again. Then, through the API, with the topologies and mappings of
// the preparation cases of SPEC 19.5 (packages/spec/fixtures/remapping-*.json, which the worker's
// tests hold equal to the matcher's and the engine's): a 200 x 100 x 10 mm plate split at
// x = 50 mm, and the split taken back, which joins its faces again; two touching blocks whose base
// is split. A new preparation opens a report for every simulation on a preparation it mapped from;
// the report carries every load, support, bond and mesh control as its items say; an ambiguous item
// is never moved without a click; accepting moves the simulation and keeping does not; the old
// preparation stays; a simulation saved before this task opens unchanged.
import {
  type AcceptMappingResponse,
  type BoundingBox,
  type ClaimResponse,
  type ImportResult,
  type MappingItem,
  type MappingReportListResponse,
  type MappingReportResponse,
  type PreparationMapping,
  type SimulationSpec,
  type SimulationView,
  type Topology,
  validateAcceptMappingResponse,
  validateClaimResponse,
  validateMappingReportListResponse,
  validateMappingReportResponse,
} from "@clearfea/spec";
import blocksCase from "@clearfea/spec/fixtures/remapping-blocks.json";
import defeatureCase from "@clearfea/spec/fixtures/remapping-defeature.json";
import faceSplitCase from "@clearfea/spec/fixtures/remapping-face-split.json";
import scaleCase from "@clearfea/spec/fixtures/remapping-scale.json";
import fixInterferencesCase from "@clearfea/spec/fixtures/remapping-fix-interferences.json";
import mergeFacesCase from "@clearfea/spec/fixtures/remapping-merge-faces.json";
import plateCase from "@clearfea/spec/fixtures/remapping-plate.json";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { jobFiles } from "../src/jobs/files";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;

interface Case {
  import: Topology;
  split: Topology;
  "split-mapping": PreparationMapping;
  "merge-mapping": PreparationMapping;
}
const PLATE = plateCase as unknown as Case;
const BLOCKS = blocksCase as unknown as Case;

/** A case of M20.10i: the import, the preparation a step made of it, and the mapping each way. */
interface ChangedCase {
  import: Topology;
  prepared: Topology;
  forward: PreparationMapping;
  back: PreparationMapping;
}
const DEFEATURE = defeatureCase as unknown as ChangedCase;
const MERGE_FACES = mergeFacesCase as unknown as ChangedCase;
const FACE_SPLIT = faceSplitCase as unknown as ChangedCase;
const SCALE = scaleCase as unknown as ChangedCase;
const FIX_INTERFERENCES = fixInterferencesCase as unknown as ChangedCase;
/** The scale step the scale case's preparation was made by (`SCALE.prepared.changes`). */
const SCALE_STEP = { id: "scale-1", kind: "scale", factor: 2 };

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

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

function through(number: string): typeof env.TEST_MIGRATIONS {
  const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith(`${number}_`));
  if (index < 1) throw new Error(`Migration ${number} is missing from apps/api/migrations.`);
  return env.TEST_MIGRATIONS.slice(0, index + 1);
}

const INTERNAL = "name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'";

describe("migration 0056, mapping reports (ADR-228)", () => {
  const db = () => env.MIGRATION_DB;
  let tablesBefore: string[];
  let objectsBefore: Row[];
  const rowsOf = async (names: string[]) => {
    const rows: Record<string, Row[]> = {};
    for (const name of names) rows[name] = await all(db(), `SELECT * FROM ${name} ORDER BY rowid`);
    return rows;
  };
  let rowsBefore: Record<string, Row[]>;

  beforeAll(async () => {
    await applyD1Migrations(db(), through("0049"));
    await run(db(), seedUsers(4).statements);
    await run(db(), script("0042-spaces-repair.sql"));
    await applyD1Migrations(db(), through("0055"));
    tablesBefore = (await all<{ name: string }>(db(), `SELECT name FROM sqlite_master WHERE type = 'table' AND ${INTERNAL} ORDER BY name`)).map(
      (t) => t.name,
    );
    objectsBefore = await all(db(), `SELECT type, name, sql FROM sqlite_master WHERE ${INTERNAL} ORDER BY type, name`);
    rowsBefore = await rowsOf(tablesBefore);
    const counts = Object.fromEntries(Object.entries(rowsBefore).map(([name, rows]) => [name, rows.length]));
    console.log("Rows before migration 0056:", JSON.stringify(counts));
    await applyD1Migrations(db(), through("0056"));
  });

  it("adds the reports and changes no row of any other table", async () => {
    expect(await rowsOf(tablesBefore)).toEqual(rowsBefore);
    expect(await all(db(), "SELECT COUNT(*) AS n FROM mapping_reports")).toEqual([{ n: 0 }]);
    expect(await all(db(), "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("refuses a report across spaces or geometries, to the same preparation, and any change of what it names", async () => {
    const [sim] = await all<{ id: string; owner_id: string; space_id: string; geometry_id: string; preparation_id: string }>(
      db(),
      "SELECT id, owner_id, space_id, geometry_id, preparation_id FROM simulations WHERE preparation_id IS NOT NULL LIMIT 1",
    );
    if (sim === undefined) throw new Error("The seed made no simulation.");
    const other = await db()
      .prepare("SELECT id FROM preparations WHERE geometry_id <> ? AND space_id = ? LIMIT 1")
      .bind(sim.geometry_id, sim.space_id)
      .first<{ id: string }>();
    // A second preparation of the same geometry, as a prepare job makes one.
    const second = crypto.randomUUID();
    await db()
      .prepare(
        `INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, folder, body_count, face_count)
         VALUES (?, ?, ?, ?, 2, '{"version":1,"steps":[]}', NULL, 'preparations/x', 1, 6)`,
      )
      .bind(second, sim.owner_id, sim.space_id, sim.geometry_id)
      .run();
    const insert = (from: string, to: string, space = sim.space_id) =>
      db()
        .prepare(
          `INSERT INTO mapping_reports (id, owner_id, space_id, simulation_id, geometry_id, from_preparation_id, to_preparation_id, mapping_file)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'mapping-0.json')`,
        )
        .bind(crypto.randomUUID(), sim.owner_id, space, sim.id, sim.geometry_id, from, to)
        .run();
    await expect(insert(sim.preparation_id, sim.preparation_id)).rejects.toThrow(/between two of its preparations/);
    if (other !== null) await expect(insert(sim.preparation_id, other.id)).rejects.toThrow(/between two of its preparations/);
    const elsewhere = await db().prepare("SELECT id FROM spaces WHERE id <> ? LIMIT 1").bind(sim.space_id).first<{ id: string }>();
    if (elsewhere !== null) await expect(insert(sim.preparation_id, second, elsewhere.id)).rejects.toThrow(/between two of its preparations/);
    await insert(sim.preparation_id, second);
    await expect(insert(sim.preparation_id, second)).rejects.toThrow(/UNIQUE/);
    await expect(db().prepare("UPDATE mapping_reports SET to_preparation_id = ?").bind(sim.preparation_id).run()).rejects.toThrow(
      /only a mapping report's status/,
    );
    await db().prepare("UPDATE mapping_reports SET status = 'kept', decided_at = 'now'").run();
    expect(await all(db(), "SELECT status FROM mapping_reports")).toEqual([{ status: "kept" }]);
    // Removing the simulation removes its reports.
    await db().prepare("DELETE FROM preparations WHERE id = ?").bind(second).run();
    expect(await all(db(), "SELECT COUNT(*) AS n FROM mapping_reports")).toEqual([{ n: 0 }]);
  });

  it("is taken out by its undo script, which takes the fingerprints out of every setup", async () => {
    // A setup saved since carries fingerprints, which the code before this migration refuses.
    const sims = await all(db(), "SELECT id, spec FROM simulations ORDER BY id");
    expect(sims.length).toBeGreaterThan(1);
    const first = sims[0] as { id: string; spec: string };
    const printed = { ...JSON.parse(first.spec), fingerprints: { bodies: [], faces: [{ tag: 1, centre: [0, 0, 0], size: 1, type: "plane" }], edges: [] } };
    await db().prepare("UPDATE simulations SET spec = ? WHERE id = ?").bind(JSON.stringify(printed), first.id).run();
    await run(db(), script("0056-mapping-reports-undo.sql"));
    expect(await all(db(), `SELECT type, name, sql FROM sqlite_master WHERE ${INTERNAL} ORDER BY type, name`)).toEqual(objectsBefore);
    expect(await all(db(), "SELECT name FROM d1_migrations WHERE name = '0056_mapping_reports.sql'")).toEqual([]);
    const after = (await all(db(), "SELECT id, spec FROM simulations ORDER BY id")) as { id: string; spec: string }[];
    expect(after.map((r) => r.id)).toEqual(sims.map((r) => r.id));
    expect(after.filter((r) => JSON.parse(r.spec).fingerprints !== undefined)).toEqual([]);
    // Every other setup is as it was, byte for byte; the one with fingerprints is as before them.
    expect(after.slice(1)).toEqual(sims.slice(1));
    expect(JSON.parse(after[0]?.spec ?? "{}")).toEqual(JSON.parse(first.spec));
  });
});

// From here on: the test database with every migration, through the API.

const TOKEN = "test-worker-token";
const STEP = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";

function call(
  method: string,
  path: string,
  options: { json?: unknown; raw?: BodyInit; type?: string; cookie?: string; token?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.type) headers["Content-Type"] = options.type;
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.raw,
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function json<T>(response: Response, status = 200): Promise<T> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as T;
}

function checked<T>(validate: (value: unknown) => { ok: true; value: T } | { ok: false; errors: string[] }, body: unknown): T {
  const result = validate(body);
  if (!result.ok) throw new Error(result.errors.join(" "));
  return result.value;
}

async function claim(type: "import" | "prepare"): Promise<ClaimResponse["job"]> {
  const body = checked(validateClaimResponse, await json(await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: [type] }, token: TOKEN })));
  if (body.job === null) throw new Error(`No ${type} job was queued.`);
  return body.job;
}

const pathOf = (url: string) => {
  const at = new URL(url);
  return at.pathname + at.search;
};

async function put(url: string, content: string): Promise<void> {
  expect((await call("PUT", pathOf(url), { raw: content, type: "application/octet-stream", token: TOKEN })).status).toBe(200);
}

function counted(mapping: PreparationMapping) {
  const count = (rows: PreparationMapping["bodies"]) => ({
    matched: rows.filter((r) => r.status === "matched").length,
    ambiguous: rows.filter((r) => r.status === "ambiguous").length,
    unmatched: rows.filter((r) => r.status === "unmatched").length,
  });
  return { fromPreparationId: mapping.fromPreparationId, bodies: count(mapping.bodies), faces: count(mapping.faces), edges: count(mapping.edges) };
}

const summary = (topology: Topology) => ({
  scaling: 1,
  bodies: topology.bodies.length,
  faces: topology.faces.length,
  size: topology.size,
  bbox: [0, 0, 0, 0.2, 0.1, 0.02] as BoundingBox,
});

describe("mapping reports, through the API", () => {
  let alice = "";

  beforeAll(async () => {
    await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
    alice = await signIn("alice", "alice-local");
  });

  /** One of alice's geometries, imported with this topology and its unit confirmed. */
  async function imported(topology: Topology, projectId?: string): Promise<string> {
    const into = projectId === undefined ? "" : `&projectId=${projectId}`;
    const uploaded = await json<{ geometry: { id: string } }>(
      await call("POST", `/api/geometries?name=part.step${into}`, { raw: STEP, type: "application/octet-stream", cookie: alice }),
      201,
    );
    const job = await claim("import");
    for (const transfer of job.transfers) {
      if (transfer.direction === "upload") await put(transfer.url, transfer.name === "topology.json" ? JSON.stringify(topology) : "display");
    }
    const result: ImportResult = {
      unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
      ...summary(topology),
      displayTriangles: 1200,
    };
    await json(await call("POST", `/internal/jobs/${job.id}/complete`, { json: { workerId: "w1", metering: { billableMs: 100 }, status: "succeeded", result }, token: TOKEN }));
    await json(await call("POST", `/api/geometries/${uploaded.geometry.id}/unit`, { json: { unit: "mm" }, cookie: alice }));
    return uploaded.geometry.id;
  }

  /**
   * Applies a recipe and plays the worker through it: the new preparation's topology is `topology`,
   * and the mapping from each source is `mappingFrom(source topology)`, as the matcher wrote it.
   * Returns the new preparation's id and the job's sources.
   */
  async function prepared(
    geometryId: string,
    topology: Topology,
    mappingFrom: (source: Topology) => PreparationMapping,
    steps: unknown[] = [],
  ): Promise<{ preparationId: string; sources: string[] }> {
    const queued = await json<{ job: { id: string } }>(
      await call("POST", `/api/geometries/${geometryId}/preparations`, { json: { recipe: { version: 1, steps } }, cookie: alice }),
      201,
    );
    const job = await claim("prepare");
    expect(job.id).toBe(queued.job.id);
    const sources = (job.params as { sources: { preparationId: string }[] }).sources.map((s) => s.preparationId);
    const mappings: PreparationMapping[] = [];
    for (const [index, source] of sources.entries()) {
      // The job reads each source's own topology.
      const download = job.transfers.find((t) => t.name === `source-${index}.json` && t.direction === "download");
      const read = await json<Topology>(await call("GET", pathOf(download?.url ?? ""), { token: TOKEN }));
      mappings.push({ ...mappingFrom(read), fromPreparationId: source });
    }
    for (const transfer of job.transfers.filter((t) => t.direction === "upload")) {
      const index = /^mapping-(\d+)\.json$/.exec(transfer.name)?.[1];
      await put(transfer.url, index !== undefined ? JSON.stringify(mappings[Number(index)]) : transfer.name === "topology.json" ? JSON.stringify(topology) : "x");
    }
    const result = { preview: false, ...summary(topology), edges: topology.edges?.length ?? 0, displayTriangles: 900, steps: [], mappings: mappings.map(counted) };
    await json(await call("POST", `/internal/jobs/${job.id}/complete`, { json: { workerId: "w1", metering: { billableMs: 100 }, status: "succeeded", result }, token: TOKEN }));
    const done = await json<{ preparationId: string }>(await call("GET", `/api/geometries/${geometryId}/prepare-jobs/${job.id}`, { cookie: alice }));
    return { preparationId: done.preparationId, sources };
  }

  /** The mapping between a changed case's two topologies, whichever way the source is. */
  const changedOf = (c: ChangedCase) => (source: Topology) => (JSON.stringify(source) === JSON.stringify(c.import) ? c.forward : c.back);

  /** The mapping between two of a case's topologies, whichever way the source is. */
  const mappingOf = (c: Case) => (source: Topology) =>
    JSON.stringify(source) === JSON.stringify(c.import) ? c["split-mapping"] : c["merge-mapping"];

  async function simulation(geometryId: string, spec: SimulationSpec, name = "Static"): Promise<SimulationView> {
    return (await json<{ simulation: SimulationView }>(await call("POST", "/api/simulations", { json: { geometryId, name, spec }, cookie: alice }), 201)).simulation;
  }

  const getSimulation = async (id: string) => (await json<{ simulation: SimulationView }>(await call("GET", `/api/simulations/${id}`, { cookie: alice }))).simulation;
  const reports = async (id: string) =>
    checked<MappingReportListResponse>(validateMappingReportListResponse, await json(await call("GET", `/api/simulations/${id}/mappings`, { cookie: alice }))).reports;
  const report = async (id: string, reportId: string) =>
    checked<MappingReportResponse>(validateMappingReportResponse, await json(await call("GET", `/api/simulations/${id}/mappings/${reportId}`, { cookie: alice }))).report;
  const accept = (id: string, reportId: string, body: unknown) => call("POST", `/api/simulations/${id}/mappings/${reportId}/accept`, { json: body, cookie: alice });
  const keep = (id: string, reportId: string) => call("POST", `/api/simulations/${id}/mappings/${reportId}/keep`, { cookie: alice });
  const item = (items: MappingItem[], key: string) => {
    const found = items.find((i) => i.key === key);
    if (found === undefined) throw new Error(`No item ${key} in ${items.map((i) => i.key).join(", ")}`);
    return found;
  };

  const mm = (value: number) => ({ value, unit: "mm" });
  const CORNER = { x: mm(0), y: mm(0), z: mm(0) };

  /**
   * The plate's setup on its first preparation: fixed at the end x = 0 (face 1), a pressure on the
   * top (face 6) and a force on the side y = 0 (face 3), both crossed by the cut at x = 50 mm; a
   * local size on the top, 10 divisions on the bottom edge y = 0 (edge 9), a gap control across the
   * two sides (faces 3 and 4) and a local size at the corner (0, 0, 0).
   */
  function plateSpec(geometryId: string): SimulationSpec {
    return {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [{ tag: 1, material: "steel" }],
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
      loads: [
        { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [6], magnitude: { value: 10, unit: "bar" } },
        { id: "force-1", type: "force", name: "Force 1", faces: [3], x: null, y: null, z: { value: -1000, unit: "N" } },
      ],
      mesh: {
        size: { value: 5, unit: "mm" },
        order: 2,
        local: [
          { id: "local-1", name: "Top", scope: "faces", tags: [6], size: { value: 2, unit: "mm" } },
          { id: "local-2", name: "Corner", scope: "vertices", tags: [], points: [CORNER], size: { value: 1, unit: "mm" } },
        ],
        divisions: [{ id: "divisions-1", name: "Bottom edge", tags: [9], count: 10 }],
        gaps: [{ id: "gap-1", name: "Across", faces: [3, 4], cellsAcross: 3 }],
      },
    } as SimulationSpec;
  }

  it("opens a report for every simulation on a preparation the new one was mapped from, and moves none", async () => {
    const geometryId = await imported(PLATE.import);
    const sim = await simulation(geometryId, plateSpec(geometryId));
    // Every assignment is stored with its fingerprint, from the first preparation's topology.
    expect(sim.spec.fingerprints?.faces.map((f) => f.tag)).toEqual([1, 3, 4, 6]);
    const [edge] = sim.spec.fingerprints?.edges ?? [];
    expect(edge?.tag).toBe(9);
    expect(edge?.size).toBeCloseTo(0.2, 12);
    for (const [i, value] of (edge?.centre ?? []).entries()) expect(value).toBeCloseTo([0.1, 0, 0][i] ?? Number.NaN, 12);
    const first = sim.preparationId;
    expect(first).toEqual(expect.any(String));

    const { preparationId: second, sources } = await prepared(geometryId, PLATE.split, mappingOf(PLATE));
    expect(sources).toEqual([first]);
    // Nothing moved, and the setup is as it was.
    expect(await getSimulation(sim.id)).toEqual(sim);
    const [open, ...others] = await reports(sim.id);
    expect(others).toEqual([]);
    expect(open).toMatchObject({ fromPreparationId: first, toPreparationId: second, status: "open", items: [], basis: sim.updatedAt });

    const read = await report(sim.id, open?.id ?? "");
    expect(read.counts).toEqual({ matched: 7, ambiguous: 2, unmatched: 0 });
    const tags = (key: string) => [item(read.items, key).status, item(read.items, key).by, item(read.items, key).tags];
    // The body became two; the end x = 0 stayed; each face the plane crossed became two pieces.
    expect(tags("body:1")).toEqual(["matched", "pieces", [1, 2]]);
    expect(tags("support:fixed-1:face:1")).toEqual(["matched", "tag", [1]]);
    expect(tags("load:pressure-1:face:6")).toEqual(["matched", "pieces", [5, 10]]);
    expect(tags("load:force-1:face:3")).toEqual(["matched", "pieces", [2, 7]]);
    expect(tags("localSize:mesh/local-1:face:6")).toEqual(["matched", "pieces", [5, 10]]);
    expect(tags("divisions:mesh/divisions-1:edge:9")).toEqual(["matched", "pieces", [5, 13]]);
    expect(tags("localSize:mesh/local-2:vertex:0")).toEqual(["matched", "position", []]);
    // A gap control holds one face on each side: of the two pieces, the user picks one.
    expect(item(read.items, "gap:mesh/gap-1:face:3")).toMatchObject({ status: "ambiguous", candidates: [2, 7] });
    expect(item(read.items, "gap:mesh/gap-1:face:4")).toMatchObject({ status: "ambiguous", candidates: [4, 12] });
  });

  it("never moves an ambiguous item without a click, moves the simulation on acceptance, and keeps the old preparation", async () => {
    const geometryId = await imported(PLATE.import);
    const sim = await simulation(geometryId, plateSpec(geometryId));
    const { preparationId: second } = await prepared(geometryId, PLATE.split, mappingOf(PLATE));
    const [open] = await reports(sim.id);
    const id = open?.id ?? "";
    const basis = (await report(sim.id, id)).basis;

    // Without a choice for each ambiguous item, nothing moves.
    const unanswered = await accept(sim.id, id, { basis, choices: [] });
    expect(unanswered.status).toBe(400);
    expect(await unanswered.text()).toContain("gap:mesh/gap-1:face:3");
    const notACandidate = await accept(sim.id, id, { basis, choices: [{ key: "gap:mesh/gap-1:face:3", tag: 9 }, { key: "gap:mesh/gap-1:face:4", tag: null }] });
    expect([notACandidate.status, await notACandidate.text()]).toEqual([400, expect.stringContaining("choose one of 2, 7")]);
    const notAmbiguous = await accept(sim.id, id, { basis, choices: [{ key: "support:fixed-1:face:1", tag: 1 }] });
    expect(notAmbiguous.status).toBe(400);
    // A setup changed since the report was read is not moved unread.
    const stale = await accept(sim.id, id, { basis: "2000-01-01T00:00:00.000Z", choices: [] });
    expect(stale.status).toBe(409);
    expect(await getSimulation(sim.id)).toEqual(sim);

    const choices = [
      { key: "gap:mesh/gap-1:face:3", tag: 2 },
      { key: "gap:mesh/gap-1:face:4", tag: null },
    ];
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, id, { basis, choices })));
    expect(moved.report).toMatchObject({ status: "accepted", decidedAt: expect.any(String) });
    expect(moved.simulation.preparationId).toBe(second);
    const spec = moved.simulation.spec;
    // Both pieces of the body take its material; every load and control is on every piece.
    expect(spec.bodies).toEqual([
      { tag: 1, material: "steel" },
      { tag: 2, material: "steel" },
    ]);
    expect(spec.supports).toEqual([{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }]);
    expect(spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([
      [5, 10],
      [2, 7],
    ]);
    // The force is a total spread over its faces by area, so the two pieces carry the same 1000 N.
    expect(spec.loads[1]).toMatchObject({ type: "force", z: { value: -1000, unit: "N" } });
    expect(spec.mesh.local?.map((l) => l.tags)).toEqual([[5, 10], []]);
    expect(spec.mesh.local?.[1]?.points).toEqual([CORNER]);
    expect(spec.mesh.divisions?.[0]?.tags).toEqual([5, 13]);
    expect(spec.mesh.gaps?.[0]?.faces).toEqual([2]);
    expect(spec.fingerprints?.faces.map((f) => f.tag)).toEqual([1, 2, 5, 7, 10]);
    // The old preparation stays, and the simulation's setup is now checked against the new one:
    // face 12 exists only there.
    const history = await json<{ preparations: { id: string }[] }>(await call("GET", `/api/geometries/${geometryId}/preparations`, { cookie: alice }));
    expect(history.preparations.map((p) => p.id)).toEqual([sim.preparationId, second]);
    const onTwelve = { ...spec, supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1, 12] }] };
    expect((await call("PUT", `/api/simulations/${sim.id}/spec`, { json: onTwelve, cookie: alice })).status).toBe(200);
    const again = await accept(sim.id, id, { basis, choices });
    expect([again.status, await again.text()]).toEqual([409, expect.stringContaining("accepted already")]);
  });

  it("joins the pieces again when the split is taken back (a merge of faces)", async () => {
    const geometryId = await imported(PLATE.import);
    const sim = await simulation(geometryId, { ...plateSpec(geometryId), mesh: { ...plateSpec(geometryId).mesh, gaps: [] } });
    await prepared(geometryId, PLATE.split, mappingOf(PLATE));
    const [toSplit] = await reports(sim.id);
    const onSplit = checked<AcceptMappingResponse>(
      validateAcceptMappingResponse,
      await json(await accept(sim.id, toSplit?.id ?? "", { basis: (await report(sim.id, toSplit?.id ?? "")).basis, choices: [] })),
    );
    // A recipe without the split: the plate as imported, mapped from the split preparation the
    // simulation is on and from the first.
    const { preparationId: third, sources } = await prepared(geometryId, PLATE.import, mappingOf(PLATE));
    expect(sources).toEqual([sim.preparationId, onSplit.simulation.preparationId]);
    const open = (await reports(sim.id)).filter((r) => r.status === "open");
    expect(open.map((r) => [r.fromPreparationId, r.toPreparationId])).toEqual([[onSplit.simulation.preparationId, third]]);
    const read = await report(sim.id, open[0]?.id ?? "");
    expect(read.counts.ambiguous).toBe(0);
    expect(item(read.items, "load:pressure-1:face:5")).toMatchObject({ status: "matched", by: "merged", tags: [6] });
    expect(item(read.items, "body:2")).toMatchObject({ status: "matched", by: "merged", tags: [1] });
    const back = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    const spec = back.simulation.spec;
    expect(back.simulation.preparationId).toBe(third);
    // The setup is the one it started from, on the plate's own tags.
    expect(spec.bodies).toEqual([{ tag: 1, material: "steel" }]);
    expect(spec.supports[0]?.faces).toEqual([1]);
    expect(spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([[6], [3]]);
    expect(spec.mesh.local?.[0]?.tags).toEqual([6]);
    expect(spec.mesh.divisions?.[0]?.tags).toEqual([9]);
  });

  it("carries a load on the face a hole was cut from to the face filled in, and back (defeature, M20.10i)", async () => {
    const geometryId = await imported(DEFEATURE.import);
    // The 40 x 20 x 10 mm block: fixed at x = 0 (face 1), a pressure on the top it has the hole
    // in (face 3), a local size on the hole's wall (face 7).
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [{ tag: 1, material: "steel" }],
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
      loads: [{ id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [3], magnitude: { value: 10, unit: "bar" } }],
      mesh: { size: { value: 2, unit: "mm" }, order: 2, local: [{ id: "local-1", name: "Hole", scope: "faces", tags: [7], size: { value: 0.5, unit: "mm" } }] },
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    const { preparationId: second } = await prepared(geometryId, DEFEATURE.prepared, changedOf(DEFEATURE));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    expect(read.counts).toEqual({ matched: 3, ambiguous: 0, unmatched: 1 });
    expect(item(read.items, "body:1")).toMatchObject({ status: "matched", tags: [1] });
    expect(item(read.items, "support:fixed-1:face:1")).toMatchObject({ status: "matched", by: "tag", tags: [1] });
    expect(item(read.items, "load:pressure-1:face:3")).toMatchObject({ status: "matched", by: "fingerprint", tags: [5] });
    expect(item(read.items, "localSize:mesh/local-1:face:7")).toMatchObject({ status: "unmatched", tags: [] });
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    expect(moved.simulation.preparationId).toBe(second);
    expect(moved.simulation.spec.bodies).toEqual([{ tag: 1, material: "steel" }]);
    expect(moved.simulation.spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([[5]]);
    expect(moved.simulation.spec.mesh.local?.[0]?.tags).toEqual([]);

    // The step taken out again: the pressure goes back to the face with the hole.
    const { preparationId: third } = await prepared(geometryId, DEFEATURE.import, changedOf(DEFEATURE));
    const back = (await reports(sim.id)).filter((r) => r.status === "open");
    const again = await report(sim.id, back[0]?.id ?? "");
    expect(again.counts.unmatched).toBe(0);
    const returned = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, again.id, { basis: again.basis, choices: [] })));
    expect(returned.simulation.preparationId).toBe(third);
    expect(returned.simulation.spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([[3]]);
  });

  it("puts a load on a face split by a plane on both its pieces, as the report says, and joins them again (face split, M20.14)", async () => {
    const geometryId = await imported(FACE_SPLIT.import);
    // The 200 x 100 x 10 mm plate: fixed at x = 0 (face 1), a pressure and a force on the top
    // (face 6), which the step splits at x = 50 mm into a 50 mm and a 150 mm patch.
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [{ tag: 1, material: "steel" }],
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
      loads: [
        { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [6], magnitude: { value: 10, unit: "bar" } },
        { id: "force-1", type: "force", name: "Force 1", faces: [6], x: null, y: null, z: { value: -1000, unit: "N" } },
      ],
      mesh: { size: { value: 10, unit: "mm" }, order: 2 },
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    const { preparationId: second } = await prepared(geometryId, FACE_SPLIT.prepared, changedOf(FACE_SPLIT));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    expect(read.counts).toEqual({ matched: 4, ambiguous: 0, unmatched: 0 });
    expect(item(read.items, "support:fixed-1:face:1")).toMatchObject({ status: "matched", by: "tag", tags: [1] });
    expect(item(read.items, "load:pressure-1:face:6")).toMatchObject({ status: "matched", by: "pieces", tags: [6, 7] });
    expect(item(read.items, "load:force-1:face:6")).toMatchObject({ status: "matched", by: "pieces", tags: [6, 7] });
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    expect(moved.simulation.preparationId).toBe(second);
    // A pressure is an amount per area and the force a total spread by area: each piece carries its share.
    expect(moved.simulation.spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([
      [6, 7],
      [6, 7],
    ]);

    // The split taken out again: the two pieces are the top again.
    await prepared(geometryId, FACE_SPLIT.import, changedOf(FACE_SPLIT));
    const back = (await reports(sim.id)).filter((r) => r.status === "open");
    const again = await report(sim.id, back[0]?.id ?? "");
    expect(again.counts).toEqual({ matched: 6, ambiguous: 0, unmatched: 0 });
    const returned = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, again.id, { basis: again.basis, choices: [] })));
    expect(returned.simulation.spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([[6], [6]]);
  });

  it("lists every assignment of a model scaled by 2 as matched, by its scale record, and keeps the setup's faces (scale, M20.14)", async () => {
    const geometryId = await imported(SCALE.import);
    // Two bonded blocks, 50 and 30 mm long: fixed at x = 0 (face 1), a force on the first's top
    // (face 6), a pressure on the second's (face 12), a local size on the second's side (face 9).
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: "steel" },
      ],
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
      loads: [
        { id: "force-1", type: "force", name: "Force 1", faces: [6], x: null, y: null, z: { value: -1000, unit: "N" } },
        { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [12], magnitude: { value: 10, unit: "bar" } },
      ],
      mesh: { size: { value: 5, unit: "mm" }, order: 2, local: [{ id: "local-1", name: "Side", scope: "faces", tags: [9], size: { value: 2, unit: "mm" } }] },
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    // Every entity of the scaled model is where none of the model before it was: the topology's
    // record of the factor is what the matcher followed, and the API stores it as written.
    expect(SCALE.prepared.changes).toEqual([{ step: "scale-1", factor: 2 }]);
    const { preparationId: second } = await prepared(geometryId, SCALE.prepared, changedOf(SCALE), [SCALE_STEP]);
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    expect(read.counts).toEqual({ matched: 6, ambiguous: 0, unmatched: 0 });
    for (const key of ["body:1", "body:2", "support:fixed-1:face:1", "load:force-1:face:6", "load:pressure-1:face:12", "localSize:mesh/local-1:face:9"]) {
      expect(item(read.items, key)).toMatchObject({ status: "matched", by: "tag" });
    }
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    expect(moved.simulation.preparationId).toBe(second);
    expect(moved.simulation.spec.supports.map((s) => ("faces" in s ? s.faces : []))).toEqual([[1]]);
    expect(moved.simulation.spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([[6], [12]]);
    // A size on the model follows it (M20.55, ADR-311; ADR-306 item 6 had kept its number).
    expect(moved.simulation.spec.mesh).toMatchObject({ size: { value: 10, unit: "mm" } });
    expect(moved.simulation.spec.mesh.local?.[0]).toMatchObject({ tags: [9], size: { value: 4, unit: "mm" } });

    // The scale taken out again: every entity is found again.
    await prepared(geometryId, SCALE.import, changedOf(SCALE));
    const back = (await reports(sim.id)).filter((r) => r.status === "open");
    const again = await report(sim.id, back[0]?.id ?? "");
    expect(again.counts).toEqual({ matched: 6, ambiguous: 0, unmatched: 0 });
  });

  it("scales the setup's places and sizes with a model scaled by 2, keeps and records a displacement and a formula, and gives them back (M20.55)", async () => {
    const geometryId = await imported(SCALE.import);
    // The two bonded blocks of the scale case, set up with a value of each kind a scale meets: a
    // remote load's point at the far end, a free surface, a coordinate system's origin, mesh sizes
    // (places and sizes, scaled), a displacement and a pressure by formula in z (kept).
    const at = (x: number, y: number, z: number) => ({ x: mm(x), y: mm(y), z: mm(z) });
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: "steel" },
      ],
      supports: [
        { id: "fixed-1", type: "fixed", name: "Clamp", faces: [1] },
        { id: "moved-1", type: "displacement", name: "Pulled end", faces: [8], x: mm(0.1), y: "free", z: "free" },
      ],
      loads: [
        { id: "remote-1", type: "remote", name: "Arm", faces: [6], point: at(80, 10, 10), force: { x: null, y: null, z: { value: -100, unit: "N" } }, moment: { x: null, y: null, z: null } },
        { id: "water-1", type: "hydrostatic", name: "Water", faces: [4], fluidDensity: { value: 1000, unit: "kg/m³" }, gravity: { x: null, y: null, z: { value: -1, unit: "g" } }, freeSurface: { x: null, y: null, z: mm(20) } },
        { id: "depth-1", type: "pressure_formula", name: "Depth", faces: [12], formula: { expression: "1e5 * (0.02 - z)", lengthUnit: "m", unit: "Pa" } },
      ],
      coordinateSystems: [{ id: "cs-1", type: "cartesian", name: "End", origin: at(80, 10, 10), xDirection: { x: 1, y: 0, z: 0 }, xyDirection: { x: 0, y: 1, z: 0 } }],
      mesh: { size: mm(5), order: 2, local: [{ id: "local-1", name: "Side", scope: "faces", tags: [9], size: mm(2) }] },
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    const { preparationId: second } = await prepared(geometryId, SCALE.prepared, changedOf(SCALE), [SCALE_STEP]);
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    // The report's items are the references, as before: the values are listed by the browser.
    expect(read.counts).toEqual({ matched: 8, ambiguous: 0, unmatched: 0 });
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    expect(moved.simulation.preparationId).toBe(second);
    const now = moved.simulation.spec;
    const load = (id: string) => now.loads.find((l) => l.id === id) as unknown as Record<string, unknown>;
    expect(load("remote-1")).toMatchObject({ faces: [6], point: at(160, 20, 20), force: { z: { value: -100, unit: "N" } } });
    expect(load("water-1")).toMatchObject({ freeSurface: { x: null, y: null, z: mm(40) }, fluidDensity: { value: 1000, unit: "kg/m³" } });
    expect(now.coordinateSystems?.[0]?.origin).toEqual(at(160, 20, 20));
    expect(now.mesh).toMatchObject({ size: mm(10), local: [{ tags: [9], size: mm(4) }] });
    // Kept as typed, and recorded for the run's acknowledgement.
    expect(now.supports[1]).toMatchObject({ x: mm(0.1) });
    expect(load("depth-1")).toMatchObject({ formula: { expression: "1e5 * (0.02 - z)", lengthUnit: "m", unit: "Pa" } });
    expect(now.scaledSetup).toEqual({
      kept: [
        { key: "support:moved-1:displacement", factor: 2, value: { x: mm(0.1), y: "free", z: "free" } },
        { key: "load:depth-1:formula", factor: 2, value: { expression: "1e5 * (0.02 - z)", lengthUnit: "m", unit: "Pa" } },
      ],
    });
    // Stored so: read again, the setup is the same.
    expect((await getSimulation(sim.id)).spec.scaledSetup).toEqual(now.scaledSetup);

    // The scale taken out again: every value is as typed, and nothing is left to check.
    await prepared(geometryId, SCALE.import, changedOf(SCALE));
    const back = (await reports(sim.id)).filter((r) => r.status === "open");
    const again = await report(sim.id, back[0]?.id ?? "");
    const returned = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, again.id, { basis: again.basis, choices: [] })));
    const home = returned.simulation.spec;
    expect(home.scaledSetup).toBeUndefined();
    expect(home.loads.find((l) => l.id === "remote-1")).toMatchObject({ point: at(80, 10, 10) });
    expect(home.coordinateSystems?.[0]?.origin).toEqual(at(80, 10, 10));
    expect(home.mesh).toMatchObject({ size: mm(5), local: [{ size: mm(2) }] });
  });

  it("keeps a load on the faces beside merged strips, asks about one on a merged sliver and leaves one on a removed strip unmatched (merge faces, M20.10i)", async () => {
    const geometryId = await imported(MERGE_FACES.import);
    // The corpus's block with three strips: a pressure on the top right (face 4), a force on the
    // 4 micron sliver of the nose (face 8) and one on the 2 micron step (face 5).
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [{ tag: 1, material: "steel" }],
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
      loads: [
        { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [4], magnitude: { value: 10, unit: "bar" } },
        { id: "force-1", type: "force", name: "Force 1", faces: [8], x: { value: 10, unit: "N" }, y: null, z: null },
        { id: "force-2", type: "force", name: "Force 2", faces: [5], x: null, y: null, z: { value: -10, unit: "N" } },
      ],
      mesh: { size: { value: 3, unit: "mm" }, order: 2 },
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    await prepared(geometryId, MERGE_FACES.prepared, changedOf(MERGE_FACES));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    expect(item(read.items, "load:pressure-1:face:4")).toMatchObject({ status: "matched", by: "fingerprint", tags: [3] });
    // The sliver was joined with the nose face the force does not name: a total force would
    // spread over both, so the user chooses (M20.3d's rule).
    expect(item(read.items, "load:force-1:face:8")).toMatchObject({ status: "ambiguous", candidates: [6] });
    expect(item(read.items, "load:force-2:face:5")).toMatchObject({ status: "unmatched", tags: [] });
    expect(read.counts).toEqual({ matched: 3, ambiguous: 1, unmatched: 1 });
  });

  it("keeps a setup on the larger of two crossing blocks on every face the fix did not touch, its top by the step's record (fix interferences, M22.13)", async () => {
    const geometryId = await imported(FIX_INTERFERENCES.import);
    // E-17's two blocks: the larger (body 1, 40 x 20 x 10 mm) fixed on its bottom (face 5), a
    // pressure on its top (face 6), which the fix cuts a hole in where the smaller stands, and a
    // force on its side at y = 0 (face 3); a force on the smaller's top (face 12).
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: "steel" },
      ],
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [5] }],
      loads: [
        { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [6], magnitude: { value: 10, unit: "bar" } },
        { id: "force-1", type: "force", name: "Force 1", faces: [3], x: null, y: { value: 100, unit: "N" }, z: null },
        { id: "force-2", type: "force", name: "Force 2", faces: [12], x: null, y: null, z: { value: -100, unit: "N" } },
      ],
      mesh: { size: { value: 3, unit: "mm" }, order: 2 },
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    const { preparationId: second } = await prepared(geometryId, FIX_INTERFERENCES.prepared, changedOf(FIX_INTERFERENCES));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    expect(read.counts).toEqual({ matched: 6, ambiguous: 0, unmatched: 0 });
    expect(item(read.items, "body:1")).toMatchObject({ status: "matched", tags: [1] });
    expect(item(read.items, "body:2")).toMatchObject({ status: "matched", tags: [2] });
    expect(item(read.items, "support:fixed-1:face:5")).toMatchObject({ status: "matched", tags: [3] });
    expect(item(read.items, "load:pressure-1:face:6")).toMatchObject({ status: "matched", by: "fingerprint", tags: [5] });
    expect(item(read.items, "load:force-1:face:3")).toMatchObject({ status: "matched", tags: [2] });
    expect(item(read.items, "load:force-2:face:12")).toMatchObject({ status: "matched", tags: [21] });
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    expect(moved.simulation.preparationId).toBe(second);
    expect(moved.simulation.spec.supports.map((s) => ("faces" in s ? s.faces : []))).toEqual([[3]]);
    expect(moved.simulation.spec.loads.map((l) => ("faces" in l ? l.faces : []))).toEqual([[5], [2], [21]]);
  });

  it("keeps a simulation where it is when asked, and supersedes the other reports of one that moves", async () => {
    const geometryId = await imported(PLATE.import);
    const kept = await simulation(geometryId, plateSpec(geometryId), "Kept");
    const moving = await simulation(geometryId, { ...plateSpec(geometryId), mesh: { ...plateSpec(geometryId).mesh, gaps: [] } }, "Moving");
    const { preparationId: second } = await prepared(geometryId, PLATE.split, mappingOf(PLATE));
    const { preparationId: third } = await prepared(geometryId, PLATE.import, mappingOf(PLATE));

    const [toThird, toSecond] = await reports(kept.id);
    expect([toThird?.toPreparationId, toSecond?.toPreparationId]).toEqual([third, second]);
    const closed = checked<MappingReportResponse>(validateMappingReportResponse, await json(await keep(kept.id, toSecond?.id ?? ""))).report;
    expect(closed.status).toBe("kept");
    expect(await getSimulation(kept.id)).toEqual(kept);
    expect((await keep(kept.id, toSecond?.id ?? "")).status).toBe(409);

    // Moving to the second supersedes its report to the third (from the first), and opens the
    // third's own mapping from the second, which its prepare job made since the second was current.
    const [, second2] = await reports(moving.id);
    await json(await accept(moving.id, second2?.id ?? "", { basis: (await report(moving.id, second2?.id ?? "")).basis, choices: [] }));
    const after = await reports(moving.id);
    expect(after.map((r) => [r.status, r.fromPreparationId === moving.preparationId ? "first" : "second", r.toPreparationId === third ? "third" : "second"])).toEqual(
      expect.arrayContaining([
        ["accepted", "first", "second"],
        ["superseded", "first", "third"],
        ["open", "second", "third"],
      ]),
    );
    expect(after).toHaveLength(3);
  });

  it("opens a simulation saved before this task unchanged, and re-maps it from its preparation's topology", async () => {
    const geometryId = await imported(PLATE.import);
    const made = await simulation(geometryId, plateSpec(geometryId));
    // As code from before M20.3d stored it: no fingerprints.
    const { fingerprints: _, ...old } = made.spec;
    await env.DB.prepare("UPDATE simulations SET spec = ? WHERE id = ?").bind(JSON.stringify(old), made.id).run();
    const opened = await getSimulation(made.id);
    expect(opened.spec).toEqual(old);
    expect(JSON.stringify(opened.spec)).toBe(JSON.stringify(old));

    await prepared(geometryId, PLATE.split, mappingOf(PLATE));
    const [open] = await reports(made.id);
    const read = await report(made.id, open?.id ?? "");
    expect(item(read.items, "load:pressure-1:face:6").tags).toEqual([5, 10]);
    expect(await getSimulation(made.id)).toEqual(opened);
  });

  it("carries a bond's review to the bond its faces became, and leaves a new contact detected", async () => {
    const geometryId = await imported(BLOCKS.import);
    const [bond] = BLOCKS.import.bonds ?? [];
    if (bond === undefined) throw new Error("The blocks touch.");
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: "steel" },
      ],
      supports: [],
      loads: [],
      bonds: [{ faces: bond.faces, status: "removed" }],
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    await prepared(geometryId, BLOCKS.split, mappingOf(BLOCKS));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    const reviewed = item(read.items, `bond:${bond.faces[0]}-${bond.faces[1]}`);
    expect(reviewed).toMatchObject({ kind: "bond", status: "matched" });
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    const images = BLOCKS["split-mapping"].faces.filter((r) => (bond.faces as number[]).includes(r.tag)).flatMap((r) => r.tags);
    const key = (faces: number[]) => [...faces].sort((a, b) => a - b).join("-");
    const byFaces = new Map(moved.simulation.spec.bonds?.map((b) => [key(b.faces), b.status]));
    // The bond the user removed stays removed; the contact the split made is detected, so it is tied.
    expect(byFaces.get(key(images))).toBe("removed");
    expect([...byFaces.values()].sort()).toEqual(["detected", "removed"]);
  });

  it("carries the side the user chose for a bond to the bond its faces became (M20.27)", async () => {
    const geometryId = await imported(BLOCKS.import);
    const [bond] = BLOCKS.import.bonds ?? [];
    if (bond === undefined) throw new Error("The blocks touch.");
    const [follows] = bond.faces;
    const spec = {
      ...(fixture as unknown as SimulationSpec),
      geometryId,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: "steel" },
      ],
      supports: [],
      loads: [],
      // Not reviewed, but swapped: the chosen side makes it an item of the report all the same.
      bonds: [{ faces: bond.faces, status: "detected", slave: follows }],
    } as SimulationSpec;
    const sim = await simulation(geometryId, spec);
    await prepared(geometryId, BLOCKS.split, mappingOf(BLOCKS));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    const image = BLOCKS["split-mapping"].faces.find((r) => r.tag === follows)?.tags ?? [];
    expect(image).toHaveLength(1);
    const swapped = item(read.items, `bond:${bond.faces[0]}-${bond.faces[1]}`);
    expect(swapped).toMatchObject({ kind: "bond", status: "matched" });
    expect(swapped.note).toContain(`Kept as detected, face ${image[0]} following by your choice, on the bond between faces`);
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: [] })));
    const sides = (moved.simulation.spec.bonds ?? []).map((b) => b.slave);
    // The bond the swapped one became keeps its side, on the new preparation's own tag; the
    // contact the split made is left to the finer-side rule.
    expect(sides.filter((side) => side !== undefined)).toEqual(image);
    expect(sides).toHaveLength(2);
    const kept = moved.simulation.spec.bonds?.find((b) => b.slave !== undefined);
    expect(kept?.faces).toContain(image[0]);
  });

  it("reads a duplicated project's preparations where their original stored them (M20.3e): a save, a recipe's sources, a report and a share link", async () => {
    // A project of its own, so its copy holds this geometry and simulation alone.
    const project = await json<{ project: { id: string } }>(await call("POST", "/api/projects", { json: { name: "Copied plate", folderId: null }, cookie: alice }), 201);
    const geometryId = await imported(PLATE.import, project.project.id);
    // The original's simulation moves onto the split, a recipe's preparation.
    const sim = await simulation(geometryId, plateSpec(geometryId));
    const { preparationId: split } = await prepared(geometryId, PLATE.split, mappingOf(PLATE));
    const [open] = await reports(sim.id);
    const read = await report(sim.id, open?.id ?? "");
    const ambiguous = read.items.filter((i) => i.status === "ambiguous").map((i) => ({ key: i.key, tag: i.candidates[0] ?? null }));
    const moved = checked<AcceptMappingResponse>(validateAcceptMappingResponse, await json(await accept(sim.id, read.id, { basis: read.basis, choices: ambiguous })));
    expect(moved.simulation.preparationId).toBe(split);

    // A copy of the project names the original's files and writes none of its own.
    const owner = await env.DB.prepare("SELECT project_id AS p, owner_id AS o FROM simulations WHERE id = ?").bind(sim.id).first<{ p: string; o: string }>();
    const copied = await json<{ project: { id: string } }>(await call("POST", `/api/projects/${owner?.p}/duplicate`, { cookie: alice }), 201);
    const copyGeometry = (await env.DB.prepare("SELECT id FROM geometries WHERE project_id = ?").bind(copied.project.id).first<{ id: string }>())?.id ?? "";
    const copyPreparation = await env.DB.prepare("SELECT id, folder, files_at FROM preparations WHERE geometry_id = ? AND number = 2")
      .bind(copyGeometry)
      .first<{ id: string; folder: string; files_at: string }>();
    const original = `owners/${owner?.o}/geometries/${geometryId}/${copyPreparation?.folder}/`;
    expect(copyPreparation?.files_at).toBe(original);
    expect((await env.FILES.list({ prefix: `owners/${owner?.o}/geometries/${copyGeometry}/` })).objects).toEqual([]);
    const copySim = (await env.DB.prepare("SELECT id FROM simulations WHERE project_id = ?").bind(copied.project.id).first<{ id: string }>())?.id ?? "";
    const copyView = await getSimulation(copySim);
    expect(copyView.preparationId).toBe(copyPreparation?.id);

    // Saving the copy's setup checks it against the split's topology, read from the original's folder.
    const saved = await call("PUT", `/api/simulations/${copySim}/spec`, { json: { ...copyView.spec, geometryId: copyGeometry }, cookie: alice });
    expect(saved.status, await saved.clone().text()).toBe(200);

    // A recipe applied in the copy reads each source's topology where it is stored: the split's
    // from the original's folder (prepared() fails on a source it cannot read).
    const again = await prepared(copyGeometry, PLATE.import, mappingOf(PLATE));
    expect(again.sources).toContain(copyPreparation?.id);
    const [copyReport] = await reports(copySim);
    expect(copyReport).toMatchObject({ fromPreparationId: copyPreparation?.id, toPreparationId: again.preparationId });
    expect((await report(copySim, copyReport?.id ?? "")).items.length).toBeGreaterThan(0);

    // A run of the copy's simulation on a mesh of the split: its report job and its share link read
    // the split's topology from the original's folder.
    const [meshId, jobId, runId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const spec = JSON.stringify((await getSimulation(copySim)).spec);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO meshes (id, owner_id, space_id, geometry_id, preparation_id, size, element_order, status, node_count, element_count)
         VALUES (?, ?, ?, ?, ?, '{"value":5,"unit":"mm"}', 2, 'ready', 100, 40)`,
      ).bind(meshId, owner?.o, owner?.o, copyGeometry, copyPreparation?.id),
      env.DB.prepare(
        `INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params, machine_size, billed_seconds)
         VALUES (?, ?, ?, 'solve', ?, 'succeeded', '{}', 'standard', 12)`,
      ).bind(jobId, owner?.o, owner?.o, runId),
      env.DB.prepare(
        `INSERT INTO runs (id, owner_id, space_id, simulation_id, mesh_id, spec, status, job_id, files, result, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, 'succeeded', ?, '[]', '{}', '2026-12-12T00:00:00Z')`,
      ).bind(runId, owner?.o, owner?.o, copySim, meshId, spec, jobId),
    ]);
    const reportJob = { id: "j", type: "report", targetId: runId, spaceId: owner?.o, params: { run: { spec: { geometryId: copyGeometry }, files: [] }, figures: [], logo: null } };
    const [topologyFile] = await jobFiles(env.DB, reportJob as unknown as Parameters<typeof jobFiles>[1]);
    expect(topologyFile).toMatchObject({ name: "topology.json", direction: "download", key: `${original}topology.json` });
    const token = (await json<{ token: string }>(await call("POST", `/api/runs/${runId}/share`, { cookie: alice }), 201)).token;
    expect(await (await call("GET", `/api/shared/${token}/topology`)).json()).toEqual(PLATE.split);
    // The model as imported is still read from the geometry's own files (the copy names the original's).
    expect((await jobFiles(env.DB, { ...reportJob, targetId: "no-such-run" } as unknown as Parameters<typeof jobFiles>[1]))[0]).toMatchObject({
      key: `owners/${owner?.o}/geometries/${geometryId}/topology.json`,
    });
  });
});
