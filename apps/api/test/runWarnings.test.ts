// SPDX-License-Identifier: AGPL-3.0-or-later
// The checks before a run at the API (M21.8, ADR-310): a setup whose supports leave a part free to
// move, or ask one point for two motions, is refused before any job is queued, and so is a bearing
// load its faces cannot carry (M22.34, ADR-418); every Warning before
// a run (the sanity ranges, the mesh's, the supports' modal Warnings) holds the run until its id is
// acknowledged, and the run records the words of those it had, which a re-run carries. Migration
// 0063, the column that records them, is tried on a database filled as the workbench leaves one.
import {
  type MeshResult,
  type RunView,
  type SimulationSpec,
  type Topology,
  type WorkerSoftware,
  type ClaimResponse,
  keepAsTyped,
  validateClaimResponse,
  validateReportJobParams,
  validateRunResponse,
  validateSimulationResponse,
  wordsFingerprint,
} from "@clearfea/spec";
import intersectionWords from "@clearfea/spec/fixtures/self-intersection-words.json";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { userProject } from "../src/db/projects";
import { repairSpaces } from "../src/db/spaces";
import { seedUsers } from "./spacesSeed";

type Row = Record<string, unknown>;
type Vector3 = [number, number, number];

const TOKEN = "test-worker-token";

function call(
  method: string,
  path: string,
  options: { json?: unknown; raw?: BodyInit; cookie?: string; token?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.raw,
  });
}

let alice = "";
let aliceId = "";

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  const response = await call("POST", "/api/session", { json: { login: "alice", password: "alice-local" } });
  expect(response.status).toBe(200);
  alice = (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  aliceId = (await env.DB.prepare("SELECT id FROM users WHERE login = 'alice'").first<{ id: string }>())?.id ?? "";
});

beforeEach(async () => {
  await env.DB.batch(
    ["job_logs", "runs", "simulations", "meshes", "geometries", "ledger_entries", "jobs"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
});

// A block 100 x 40 x 20 mm, its six faces tagged x low, x high, y low, y high, z low, z high.
const BOX: Vector3 = [0.1, 0.04, 0.02];

type Drawn = { points: Vector3[]; triangles: Vector3[] };

/** A flat face over a grid: corner o, sides u and v, n x n cells, two triangles each. */
function grid(o: Vector3, u: Vector3, v: Vector3, n = 4): Drawn {
  const points: Vector3[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) points.push([0, 1, 2].map((k) => (o[k] ?? 0) + ((u[k] ?? 0) * i) / n + ((v[k] ?? 0) * j) / n) as Vector3);
  }
  const triangles: Vector3[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      triangles.push([a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]);
    }
  }
  return { points, triangles };
}

const [A, B, C] = BOX;
const FACES = [
  grid([0, 0, 0], [0, 0, C], [0, B, 0]),
  grid([A, 0, 0], [0, B, 0], [0, 0, C]),
  grid([0, 0, 0], [A, 0, 0], [0, 0, C]),
  grid([0, B, 0], [0, 0, C], [A, 0, 0]),
  grid([0, 0, 0], [0, B, 0], [A, 0, 0]),
  grid([0, 0, C], [A, 0, 0], [0, B, 0]),
];

/** A bore of 8 mm radius through the block along z, its triangles turned into the hole, without the cells from `cut` on. */
function bore(cut = 24): Drawn {
  const [n, r] = [24, 0.008];
  const points = [0, C].flatMap((z) =>
    Array.from({ length: n }, (_, k): Vector3 => [A / 2 + r * Math.cos((2 * Math.PI * k) / n), B / 2 + r * Math.sin((2 * Math.PI * k) / n), z]),
  );
  const triangles = Array.from({ length: cut }, (_, k): Vector3[] => {
    const next = (k + 1) % n;
    return [
      [k, n + next, next],
      [k, n + k, n + next],
    ];
  }).flat();
  return { points, triangles };
}

/** The display.bin of the faces, tagged from 1, as the worker writes one (packages/spec/display-mesh.md). */
function displayFile(faces: readonly Drawn[] = FACES): ArrayBuffer {
  const vertices = faces.reduce((n, f) => n + f.points.length, 0);
  const triangles = faces.reduce((n, f) => n + f.triangles.length, 0);
  const buffer = new ArrayBuffer(20 + vertices * 12 + triangles * 12 + faces.length * 20);
  const view = new DataView(buffer);
  new Uint8Array(buffer, 0, 4).set([..."CFDM"].map((c) => c.charCodeAt(0)));
  view.setUint32(4, 1, true);
  view.setUint32(8, vertices, true);
  view.setUint32(12, triangles, true);
  view.setUint32(16, faces.length, true);
  let [vertex, triangle] = [0, 0];
  const indicesAt = 20 + vertices * 12;
  const facesAt = indicesAt + triangles * 12;
  faces.forEach((face, k) => {
    for (const [i, p] of face.points.entries()) {
      for (const [d, x] of p.entries()) view.setFloat32(20 + ((vertex + i) * 3 + d) * 4, x, true);
    }
    for (const [i, t] of face.triangles.entries()) {
      for (const [d, x] of t.entries()) view.setUint32(indicesAt + ((triangle + i) * 3 + d) * 4, vertex + x, true);
    }
    for (const [d, x] of [k + 1, vertex, face.points.length, triangle, face.triangles.length].entries()) view.setUint32(facesAt + k * 20 + d * 4, x, true);
    vertex += face.points.length;
    triangle += face.triangles.length;
  });
  return buffer;
}

const BLOCK: Topology = {
  version: 1,
  size: Math.hypot(A, B, C),
  bbox: [0, 0, 0, A, B, C],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.8.1" },
  bodies: [{ tag: 1, volume: A * B * C, faces: [1, 2, 3, 4, 5, 6] }],
  faces: FACES.map((face, k) => {
    const lo = [0, 1, 2].map((d) => Math.min(...face.points.map((p) => p[d] ?? 0)));
    const hi = [0, 1, 2].map((d) => Math.max(...face.points.map((p) => p[d] ?? 0)));
    const sides = [0, 1, 2].map((d) => (hi[d] ?? 0) - (lo[d] ?? 0)).filter((s) => s > 0);
    return {
      tag: k + 1,
      type: "plane" as const,
      gmshType: "Plane",
      area: (sides[0] ?? 0) * (sides[1] ?? 0),
      centroid: [0, 1, 2].map((d) => ((lo[d] ?? 0) + (hi[d] ?? 0)) / 2) as Vector3,
      bbox: [...lo, ...hi] as Topology["faces"][0]["bbox"],
      bodies: [1],
    };
  }),
};

const RESULT: MeshResult = {
  order: 2,
  nodes: 7108,
  elements: 4000,
  surfaceTriangles: 1720,
  quality: { shapeMin: 0.2, shapeMean: 0.7, shapeHistogram: [0, 0, 10, 90, 300, 600, 1000, 1200, 700, 100], jacobianMin: 0.9 },
  software: { gmsh: "4.15.2", occt: "7.8.1" },
};

/** Alice's ready geometry of the block, its display.bin (null: none stored). */
async function geometry(display: ArrayBuffer | null, topology: Topology = BLOCK): Promise<string> {
  const made = await userProject(env.DB, aliceId);
  if (made === null) throw new Error("The user's project was not made.");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'block.step', 100, 'ready', 'mm', 0.001, 'mm', 1, 1, 6)`,
  )
    .bind(id, aliceId, made.id)
    .run();
  await repairSpaces(env.DB);
  const folder = `owners/${aliceId}/geometries/${id}`;
  await env.FILES.put(`${folder}/topology.json`, JSON.stringify(topology));
  await env.FILES.put(`${folder}/model.step`, "ISO-10303-21;");
  if (display !== null) await env.FILES.put(`${folder}/display.bin`, display);
  return id;
}

/** Alice's meshed simulation of the block: the fixture's steel, held on face 1, 10 bar on faces 2 and 3, changed by `change`. */
async function meshed(
  change: (spec: SimulationSpec) => void = () => {},
  display: ArrayBuffer | null = displayFile(),
  result: MeshResult = RESULT,
  topology: Topology = BLOCK,
): Promise<string> {
  const geometryId = await geometry(display, topology);
  const spec = { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
  change(spec);
  const response = await call("POST", "/api/simulations", { json: { geometryId, name: "Static structural", spec }, cookie: alice });
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateSimulationResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  const id = body.value.simulation.id;
  expect((await call("POST", `/api/simulations/${id}/mesh`, { cookie: alice })).status).toBe(201);
  await runMesh(result);
  return id;
}

const WORKER: WorkerSoftware = { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2" };

async function claim(type: "mesh" | "solve" | "report"): Promise<ClaimResponse["job"]> {
  const response = await call("POST", "/internal/jobs/claim", { json: { workerId: "w1", jobTypes: [type], software: WORKER }, token: TOKEN });
  expect(response.status).toBe(200);
  const body = validateClaimResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.job;
}

/** Plays the worker: claims the mesh job, uploads its outputs, reports `result`. */
async function runMesh(result: MeshResult = RESULT): Promise<void> {
  const job = await claim("mesh");
  for (const name of ["mesh.bin", "display.bin"]) {
    const url = new URL(job.transfers.find((t) => t.name === name && t.direction === "upload")?.url ?? "");
    expect((await call("PUT", url.pathname + url.search, { raw: `${name} content`, token: TOKEN })).status).toBe(200);
  }
  const done = await call("POST", `/internal/jobs/${job.id}/complete`, {
    json: { workerId: "w1", metering: { billableMs: 2500 }, status: "succeeded", result },
    token: TOKEN,
  });
  expect(done.status).toBe(200);
}

function startRun(simulationId: string, json?: Record<string, unknown>): Promise<Response> {
  return call("POST", `/api/simulations/${simulationId}/runs`, json === undefined ? { cookie: alice } : { cookie: alice, json });
}

async function runOf(response: Response): Promise<RunView> {
  const body = validateRunResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.run;
}

async function readRun(runId: string): Promise<RunView> {
  const response = await call("GET", `/api/runs/${runId}`, { cookie: alice });
  expect(response.status).toBe(200);
  return runOf(response);
}

async function solveJobs(): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'solve'").first<{ n: number }>())?.n ?? -1;
}

const soft = (spec: SimulationSpec) => {
  const steel = spec.materials[0];
  if (steel !== undefined) steel.youngsModulus = { value: 100, unit: "MPa" };
};

const MODULUS =
  `Young's modulus of material "Structural steel" is 100 MPa, outside 1,000 to 1,000,000 MPa, where metals, ceramics and ` +
  "most plastics lie. If you meant 100 GPa, change its unit. If the material is this flexible, run with it as it is.";
// A Warning of the setup is named by its rule and the fingerprint of its words (ADR-310).
const MODULUS_ID = `sanity:steel:youngsModulus@${wordsFingerprint(MODULUS)}`;

describe("a Warning before a run (M21.8, ADR-310)", () => {
  it("holds the run until its id is acknowledged, lists each one, and the run records its words", async () => {
    const id = await meshed(soft);
    const held = await startRun(id);
    expect(held.status).toBe(409);
    const body = (await held.json()) as { error: string; warnings: { id: string; message: string }[] };
    expect(body.warnings).toEqual([{ id: MODULUS_ID, message: MODULUS }]);
    expect(body.error).toBe(`Read the Warning before this run and acknowledge it to run: ${MODULUS}`);
    expect(await solveJobs()).toBe(0);
    // An id it does not have acknowledges nothing, nor the rule's id for other words (a value
    // acknowledged before it changed); the mesh's own acknowledgement is not this one.
    const otherWords = `sanity:steel:youngsModulus@${wordsFingerprint(MODULUS.replace("100 MPa", "90 MPa"))}`;
    for (const json of [{ acknowledgeWarnings: ["sanity:steel:density"] }, { acknowledgeWarnings: ["sanity:steel:youngsModulus", otherWords] }, { acknowledgeMeshWarnings: true }]) {
      expect((await startRun(id, json)).status).toBe(409);
    }
    expect(await solveJobs()).toBe(0);
    const started = await startRun(id, { acknowledgeWarnings: [MODULUS_ID, "not-one-of-them"] });
    expect(started.status, await started.clone().text()).toBe(201);
    const run = await runOf(started);
    expect(run.acknowledgedWarnings).toEqual([MODULUS]);
    expect((await readRun(run.id)).acknowledgedWarnings).toEqual([MODULUS]);
    const row = await env.DB.prepare("SELECT warnings_acknowledged AS w FROM runs WHERE id = ?").bind(run.id).first<{ w: string }>();
    expect(JSON.parse(row?.w ?? "null")).toEqual([{ id: MODULUS_ID, message: MODULUS }]);
    // A re-run runs as its run ran: it carries the acknowledgement and is not asked again.
    await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status, await again.clone().text()).toBe(201);
    expect((await runOf(again)).acknowledgedWarnings).toEqual([MODULUS]);
  });

  it("starts a run with none without asking, and records none", async () => {
    const id = await meshed();
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    const run = await runOf(started);
    expect(run.acknowledgedWarnings).toBeUndefined();
    expect((await env.DB.prepare("SELECT warnings_acknowledged AS w FROM runs WHERE id = ?").bind(run.id).first<{ w: unknown }>())?.w).toBeNull();
  });

  it("asks again for the mesh's Warning on another mesh: its id is the mesh's", async () => {
    const thin: MeshResult = {
      ...RESULT,
      quality: { ...RESULT.quality, bodies: [{ tag: 1, element: "C3D10", elements: 4000, proximity: { code: "proximity_off", text: "Proximity capture off." } }] },
    };
    const warned = async () => {
      const id = await meshed(() => {}, displayFile(), thin);
      const held = await startRun(id);
      expect(held.status).toBe(409);
      const { warnings } = (await held.json()) as { warnings: { id: string; message: string }[] };
      expect(warnings.map((w) => w.id)).toEqual([expect.stringMatching(/^[0-9a-f-]{36}:proximity$/)]);
      expect(warnings[0]?.message).toMatch(/Body 1 was meshed without proximity capture/);
      return { id, warning: warnings[0]?.id ?? "" };
    };
    const first = await warned();
    const second = await warned();
    expect(second.warning).not.toBe(first.warning);
    expect((await startRun(second.id, { acknowledgeWarnings: [first.warning] })).status).toBe(409);
    expect((await startRun(second.id, { acknowledgeWarnings: [second.warning] })).status).toBe(201);
  });
});

describe("a size the mesh asks for under the model's tolerance (SPEC 3.2; M22.12, ADR-329)", () => {
  type Row = NonNullable<Topology["check"]>["checks"][number];
  /** A clean row of the geometry check, the tolerance row giving `tolerance` metres. */
  const row = (check: Row["check"], tolerance: number): Row => ({
    check,
    severity: check === "invalid_shape" || check === "open_sheet" ? "error" : check === "gaps" ? "info" : "warning",
    status: "checked",
    threshold: null,
    count: 0,
    blocks: false,
    value: check === "tolerance" ? tolerance : null,
    note: null,
    items: [],
  });
  /** The block whose file stores a tolerance of `tolerance` metres, its check otherwise clean. */
  const stored = (tolerance: number): Topology => ({
    ...BLOCK,
    check: {
      blocked: false,
      checks: [
        row("invalid_shape", tolerance),
        row("open_sheet", tolerance),
        row("small_edges", tolerance),
        row("small_faces", tolerance),
        row("tolerance", tolerance),
        row("interferences", tolerance),
        row("gaps", tolerance),
        row("validation_properties", tolerance),
      ],
    },
  });
  const fillets = (spec: SimulationSpec) => {
    spec.mesh.local = [{ id: "local-1", name: "Fillets", scope: "faces", tags: [2], size: { value: 0.2, unit: "mm" } }];
  };
  const WORDS =
    'The local size "Fillets", 0.2 mm, is smaller than the model\'s tolerance of 0.5 mm, the largest the model stores. ' +
    "An element smaller than the tolerance may not mesh the face it lies on, so the mesh can fail there or not follow the face. " +
    "Use 0.5 mm or more (a larger local size), or drop the small edges and faces it is meant for with the healing options " +
    "Fix small edges and Fix small faces (Check geometry, Re-import with options).";

  it("holds the run on the mesh made until it is acknowledged by the mesh's id, and the run records its words", async () => {
    const id = await meshed(fillets, displayFile(), RESULT, stored(5e-4));
    const held = await startRun(id);
    expect(held.status).toBe(409);
    const { warnings } = (await held.json()) as { warnings: { id: string; message: string }[] };
    expect(warnings).toEqual([{ id: expect.stringMatching(/^[0-9a-f-]{36}:tolerance$/), message: WORDS }]);
    expect(await solveJobs()).toBe(0);
    const started = await startRun(id, { acknowledgeWarnings: [warnings[0]?.id] });
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).acknowledgedWarnings).toEqual([WORDS]);
  });

  it("asks nothing where the model's tolerance is below every size the mesh asks for", async () => {
    const id = await meshed(fillets, displayFile(), RESULT, stored(1e-10));
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).acknowledgedWarnings).toBeUndefined();
  });
});

describe("a body that intersects itself (M22.39, ADR-424)", () => {
  type CheckRow = NonNullable<Topology["check"]>["checks"][number];
  const KINDS: CheckRow["check"][] = ["invalid_shape", "open_sheet", "small_edges", "small_faces", "tolerance", "interferences", "gaps", "validation_properties"];
  /** The block whose geometry check has these findings on its invalid shape's row. */
  const found = (row: Partial<CheckRow>): Topology => ({
    ...BLOCK,
    check: {
      blocked: false,
      checks: KINDS.map((check) => ({
        check,
        severity: check === "open_sheet" ? "error" : check === "gaps" ? "info" : "warning",
        status: "checked",
        threshold: null,
        count: 0,
        blocks: false,
        value: null,
        note: null,
        items: [],
        ...(check === "invalid_shape" ? row : {}),
      })) as NonNullable<Topology["check"]>["checks"],
    },
  });
  const item = (text: string): CheckRow["items"][number] => ({ bodies: [1], faces: [1, 2], edges: [], value: null, text });
  const PLACE = item("Body 1 intersects itself at faces 1 and 2, which touch or cross where they should not. Meshing may stop there, or give the body a wrong shape or volume there.");
  const WORDS = intersectionWords[0]?.text ?? "";

  it("holds the run until it is acknowledged, is kept with the run and its re-run, and goes to the report", async () => {
    const id = await meshed(() => {}, displayFile(), RESULT, found({ count: 1, asks: true, items: [PLACE] }));
    const held = await startRun(id);
    expect(held.status).toBe(409);
    const { warnings } = (await held.json()) as { warnings: { id: string; message: string }[] };
    expect(warnings).toEqual([{ id: expect.stringMatching(/^[0-9a-f-]{36}:intersects$/), message: WORDS }]);
    expect(await solveJobs()).toBe(0);
    const started = await startRun(id, { acknowledgeWarnings: [warnings[0]?.id] });
    expect(started.status, await started.clone().text()).toBe(201);
    const run = await runOf(started);
    expect(run.acknowledgedWarnings).toEqual([WORDS]);
    expect((await readRun(run.id)).acknowledgedWarnings).toEqual([WORDS]);
    // The report job is given the run's own words, whatever the geometry's check says by then.
    await env.DB.prepare("UPDATE runs SET status = 'succeeded', files = '[\"deck.inp\",\"solver.log\"]', result = ?")
      .bind(JSON.stringify({ nodes: 7108, software: { calculix: "2.21" } }))
      .run();
    const asked = await call("POST", `/api/runs/${run.id}/report`, { cookie: alice });
    expect(asked.status, await asked.clone().text()).toBe(202);
    const params = validateReportJobParams((await claim("report")).params);
    if (!params.ok) throw new Error(params.errors.join(" "));
    expect(params.value.sections).toContain("warnings");
    expect(params.value.run).toMatchObject({ acknowledgedWarnings: [WORDS] });
    const again = await call("POST", `/api/runs/${run.id}/rerun`, { cookie: alice });
    expect(again.status, await again.clone().text()).toBe(201);
    expect((await runOf(again)).acknowledgedWarnings).toEqual([WORDS]);
  });

  it("holds a run on a geometry imported before the check said where, and none on a clean one", async () => {
    const before = item("Body 1 intersects itself. Meshing it may fail or give a wrong volume; heal it, or repair it in your CAD system and upload it again.");
    const old = await startRun(await meshed(() => {}, displayFile(), RESULT, found({ severity: "error", blocks: true, count: 1, items: [before] })));
    expect(old.status).toBe(409);
    expect(((await old.json()) as { warnings: { message: string }[] }).warnings.map((w) => w.message)).toEqual([WORDS]);
    const clean = await startRun(await meshed(() => {}, displayFile(), RESULT, found({})));
    expect(clean.status, await clean.clone().text()).toBe(201);
  });
});

describe("a load on the face its support holds (M22.21, ADR-400)", () => {
  const newton = (value: number) => ({ value, unit: "N" });
  const onTheSupport = (spec: SimulationSpec) => {
    spec.supports = [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }];
    spec.loads = [{ id: "force-1", type: "force", name: "Force 1", faces: [1], x: newton(0), y: newton(0), z: newton(-100) }];
  };
  const WORDS =
    'Load "Force 1" acts only where fixed support "Fixed support 1" holds the part in every direction: all of it goes into the reactions, ' +
    "and it changes no displacement and no stress. Check which faces the load and the support are on.";

  it("holds the run until it is acknowledged, and the run records its words", async () => {
    const id = await meshed(onTheSupport);
    const held = await startRun(id);
    expect(held.status).toBe(409);
    const { warnings } = (await held.json()) as { warnings: { id: string; message: string }[] };
    expect(warnings).toEqual([{ id: `supports:held-load:force-1@${wordsFingerprint(WORDS)}`, message: WORDS }]);
    const started = await startRun(id, { acknowledgeWarnings: [warnings[0]?.id] });
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).acknowledgedWarnings).toEqual([WORDS]);
  });
});

describe("a value a scale of the model kept as typed (M20.55, ADR-311 item 6)", () => {
  const PULLED = { x: { value: 0.1, unit: "mm" }, y: "free", z: "free" } as const;
  const keptDisplacement = (spec: SimulationSpec) => {
    spec.supports.push({ id: "pulled", type: "displacement", name: "Pulled", faces: [2], ...PULLED } as SimulationSpec["supports"][number]);
    spec.scaledSetup = { kept: [{ key: "support:pulled:displacement", factor: 25.4, value: { ...PULLED } }] };
  };
  const WORDS =
    "Pulled: its displacement (x 0.1 mm, y free, z free) was typed before the model was scaled by 25.4, and is kept as typed. " +
    "Check that it is right for the scaled model: change it if it is not, or keep it as typed if it is.";
  const ID = `scaled:support:pulled:displacement:25.4@${wordsFingerprint(WORDS)}`;

  it("holds every run until it is acknowledged, while the value is the one carried", async () => {
    const id = await meshed(keptDisplacement);
    const held = await startRun(id);
    expect(held.status).toBe(409);
    const { warnings } = (await held.json()) as { warnings: { id: string; message: string }[] };
    expect(warnings).toEqual([{ id: ID, message: WORDS }]);
    const started = await startRun(id, { acknowledgeWarnings: [ID] });
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).acknowledgedWarnings).toEqual([WORDS]);
    // The next run asks again: an acknowledgement is a run's.
    await env.DB.prepare("UPDATE runs SET status = 'succeeded'").run();
    expect((await startRun(id)).status).toBe(409);
  });

  it("asks nothing once the value is changed", async () => {
    const id = await meshed(keptDisplacement);
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const spec = read.value.simulation.spec;
    const retyped = {
      ...spec,
      supports: spec.supports.map((s) => (s.id === "pulled" ? { ...s, x: { value: 2.54, unit: "mm" } } : s)),
    } as SimulationSpec;
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { json: retyped, cookie: alice });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).acknowledgedWarnings).toBeUndefined();
  });

  it("asks nothing once the value is kept as typed, and the value is the one carried", async () => {
    const id = await meshed(keptDisplacement);
    const read = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!read.ok) throw new Error(read.errors.join(" "));
    const kept = keepAsTyped(read.value.simulation.spec, "support:pulled:displacement");
    const saved = await call("PUT", `/api/simulations/${id}/spec`, { json: kept, cookie: alice });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
    expect((await runOf(started)).acknowledgedWarnings).toBeUndefined();
    const after = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!after.ok) throw new Error(after.errors.join(" "));
    expect(after.value.simulation.spec.scaledSetup).toBeUndefined();
    expect(after.value.simulation.spec.supports.find((s) => s.id === "pulled")).toMatchObject(PULLED);
  });
});

describe("the supports' check before a run (M21.8, ADR-310)", () => {
  const frictionless = (spec: SimulationSpec) => {
    spec.supports = [{ id: "frictionless-1", type: "frictionless", name: "Frictionless support 1", faces: [1] }];
  };

  it("refuses a setup whose supports leave the part free to move, before any job is queued, acknowledged or not", async () => {
    const id = await meshed(frictionless);
    for (const json of [undefined, { acknowledgeWarnings: ["supports:free:1"] }]) {
      const response = await startRun(id, json);
      expect(response.status).toBe(409);
      const { error } = (await response.json()) as { error: string };
      expect(error).toMatch(/^The setup is not ready to run\. The supports do not hold the part in place: it can still /);
    }
    expect(await solveJobs()).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM runs").first<{ n: number }>())?.n).toBe(0);
  });

  it("refuses two supports that ask one point for different motions", async () => {
    const id = await meshed((spec) => {
      spec.supports = [
        { id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] },
        { id: "displacement-1", type: "displacement", name: "Displacement 1", faces: [3], x: { value: 1, unit: "mm" }, y: "free", z: "free" },
      ] as SimulationSpec["supports"];
    });
    const response = await startRun(id);
    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: string };
    expect(error).toMatch(/meet at the point \(.+\) m and ask it to move in different ways\./);
    expect(await solveJobs()).toBe(0);
  });

  it("leaves the check to the deck generator where the faces cannot be read", async () => {
    const id = await meshed(frictionless, null);
    const started = await startRun(id);
    expect(started.status, await started.clone().text()).toBe(201);
  });
});

describe("a bearing load's faces before a run (M22.34, ADR-418)", () => {
  const holed = (hole: Drawn): Topology => {
    const [face] = BLOCK.faces;
    if (face === undefined) throw new Error("The block has faces.");
    return {
      ...BLOCK,
      bodies: [{ tag: 1, volume: A * B * C, faces: [1, 2, 3, 4, 5, 6, 7] }],
      faces: [...BLOCK.faces, { ...face, tag: 7, type: "cylinder", gmshType: "Cylinder", area: hole.triangles.length * 2e-5 }],
    };
  };
  const pinned =
    (x: number, z: number, more: (spec: SimulationSpec) => void = () => {}) =>
    (spec: SimulationSpec) => {
      const kN = (value: number) => ({ value, unit: "kN" });
      spec.loads = [{ id: "pin", type: "bearing", name: "Pin", faces: [7], x: kN(x), y: kN(0), z: kN(z) }];
      more(spec);
    };
  const drilled = (change: (spec: SimulationSpec) => void, hole = bore()) => meshed(change, displayFile([...FACES, hole]), RESULT, holed(hole));

  it("refuses a force along the bore's axis and one on a bore cut on the loaded side, by the load's name, and queues nothing", async () => {
    const along = await startRun(await drilled(pinned(0, 2)));
    expect(along.status).toBe(409);
    expect(((await along.json()) as { error: string }).error).toMatch(
      /^The setup is not ready to run\. Bearing load "Pin" acts along the axis of its faces, \(0, 0, -?1\)\. .* Use a Force on the same faces /,
    );
    const cut = await startRun(await drilled(pinned(2, 0), bore(20)));
    expect(cut.status).toBe(409);
    expect(((await cut.json()) as { error: string }).error).toMatch(/^The setup is not ready to run\. Bearing load "Pin" would also push sideways, by [\d.]+ kN \(/);
    expect(await solveJobs()).toBe(0);
  });

  it("says it beside what the setup still needs", async () => {
    const id = await drilled(
      pinned(0, 2, (spec) => {
        spec.supports = [];
      }),
    );
    const { error } = (await (await startRun(id)).json()) as { error: string };
    expect(error).toContain('Bearing load "Pin" acts along the axis');
    expect(error).toMatch(/support/);
  });

  it("runs a force at right angles to the axis, and one on a cut the force does not reach", async () => {
    for (const [x, hole] of [
      [2, bore()],
      [-2, bore(20)],
    ] as const) {
      const started = await startRun(await drilled(pinned(x, 0), hole));
      expect(started.status, await started.clone().text()).toBe(201);
    }
  });

  it("leaves the check to the deck generator where the faces cannot be read", async () => {
    const started = await startRun(await meshed(pinned(0, 2), null, RESULT, holed(bore())));
    expect(started.status, await started.clone().text()).toBe(201);
  });
});

describe("migration 0063, the Warnings a run's user acknowledged (M21.8, ADR-310)", () => {
  const SCRIPTS = import.meta.glob("../scripts/0063-*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const undo = () =>
    (SCRIPTS["../scripts/0063-warnings-acknowledged-undo.sql"] ?? "")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");

  it("adds one column to runs, keeps every row, takes only JSON, and its undo script takes it out", async () => {
    const db = env.MIGRATION_DB;
    const index = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0063_"));
    expect(index).toBeGreaterThan(0);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index));
    const { statements } = seedUsers(4);
    for (let start = 0; start < statements.length; start += 100) {
      await db.batch(statements.slice(start, start + 100).map((sql) => db.prepare(sql)));
    }
    const columns = async () => (await db.prepare("PRAGMA table_info(runs)").all<{ name: string }>()).results.map((c) => c.name);
    const rows = async () => (await db.prepare("SELECT * FROM runs ORDER BY rowid").all<Row>()).results;
    const before = await columns();
    const rowsBefore = await rows();
    expect(rowsBefore.length).toBeGreaterThan(0);

    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...before, "warnings_acknowledged"]);
    const rowsAfter = await rows();
    // Every run from before reads as one started with no Warning acknowledged.
    expect(rowsAfter).toEqual(rowsBefore.map((row) => ({ ...row, warnings_acknowledged: null })));
    console.log(`| runs | ${rowsBefore.length} rows before | ${rowsAfter.length} rows after | 0 changed |`);
    const first = rowsBefore[0]?.id as string;
    await expect(db.prepare("UPDATE runs SET warnings_acknowledged = 'not json' WHERE id = ?").bind(first).run()).rejects.toThrow(/CHECK/);
    await db.prepare(`UPDATE runs SET warnings_acknowledged = '[{"id":"a","message":"b"}]' WHERE id = ?`).bind(first).run();
    await db.prepare("UPDATE runs SET warnings_acknowledged = NULL WHERE id = ?").bind(first).run();

    const statementsOfUndo = undo();
    expect(statementsOfUndo.length).toBe(2);
    await db.batch(statementsOfUndo.map((sql) => db.prepare(sql)));
    expect(await columns()).toEqual(before);
    expect(await rows()).toEqual(rowsBefore);
    expect((await db.prepare("SELECT name FROM d1_migrations WHERE name LIKE '0063%'").all()).results).toEqual([]);
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, index + 1));
    expect(await columns()).toEqual([...before, "warnings_acknowledged"]);
  });
});
