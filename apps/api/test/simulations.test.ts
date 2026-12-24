// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type SimulationSpec,
  type SimulationView,
  setupVersion,
  type Topology,
  type TopologyFace,
  validateGeometryResponse,
  validateSimulationListResponse,
  validateSimulationResponse,
  withFingerprints,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { userProject } from "../src/db/projects";
import { getSimulation, saveSpec } from "../src/db/simulations";
import { repairSpaces } from "../src/db/spaces";
import { SETUP_CHANGED } from "../src/routes/simulations";


/** The first item of a list, which the fixture always has. */
function first<T>(items: T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("The fixture has no such item.");
  return item;
}

function call(
  method: string,
  path: string,
  options: { json?: unknown; cookie?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", { json: { login, password } });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

const face = (tag: number): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 0.001,
  centroid: [0, 0, 0],
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  bodies: [1],
});

const TOPOLOGY: Topology = {
  version: 1,
  size: 0.113,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", problem: null, readingFactor: 0.001 },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.8.1" },
  bodies: [{ tag: 1, volume: 1e-4, faces: [1, 2, 3] }],
  faces: [face(1), face(2), face(3)],
};

let alice = "";
let bob = "";
let aliceId = "";
let bobId = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
  const users = await env.DB.prepare("SELECT id, login FROM users").all<{ id: string; login: string }>();
  aliceId = users.results.find((u) => u.login === "alice")?.id ?? "";
  bobId = users.results.find((u) => u.login === "bob")?.id ?? "";
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM meshes"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM jobs"),
  ]);
});

/** A geometry as a finished import leaves it, with its topology.json stored. */
async function geometryRow(
  ownerId: string,
  status = "ready",
  topology: Topology | null = TOPOLOGY,
): Promise<string> {
  const made = await userProject(env.DB, ownerId);
  if (made === null) throw new Error("The user's project was not made.");
  const projectId = made.id;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, detected_unit, reading_factor,
       confirmed_unit, scaling, body_count, face_count)
     VALUES (?, ?, ?, 'bracket.step', 100, ?, 'mm', 0.001, ?, 1, 1, 3)`,
  )
    .bind(id, ownerId, projectId, status, status === "ready" ? "mm" : null)
    .run();
  // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
  await repairSpaces(env.DB);
  if (topology !== null) {
    await env.FILES.put(`owners/${ownerId}/geometries/${id}/topology.json`, JSON.stringify(topology));
  }
  return id;
}

function specFor(geometryId: string): SimulationSpec {
  return { ...(JSON.parse(JSON.stringify(fixture)) as SimulationSpec), geometryId };
}

async function create(body: unknown, cookie = alice): Promise<Response> {
  return call("POST", "/api/simulations", { json: body, cookie });
}

async function created(body: unknown, cookie = alice): Promise<SimulationView> {
  const response = await create(body, cookie);
  expect(response.status).toBe(201);
  const checked = validateSimulationResponse(await response.json());
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.simulation;
}

async function errorOf(response: Response): Promise<string> {
  return (await response.json<{ error: string }>()).error;
}

describe("creating a simulation", () => {
  it("needs a signed-in user", async () => {
    expect((await create({ geometryId: "g", name: "Static" }, "")).status).toBe(401);
  });

  it("starts empty, with every body of the geometry listed", async () => {
    const geometryId = await geometryRow(aliceId);
    const simulation = await created({ geometryId, name: "Static 1" });
    expect(simulation).toMatchObject({ name: "Static 1", geometryId });
    const empty: SimulationSpec = {
      version: 1,
      analysis: "linear_static",
      geometryId,
      bodies: [{ tag: 1, material: null }],
      materials: [],
      supports: [],
      loads: [],
      // Fineness 5, Mechanical and the Automatic method (SPEC 4.1; M20.10f, ADR-237), with
      // Automatic repair now that the Mesh tab shows it (M20.9c, ADR-245).
      mesh: {
        size: null,
        order: 2,
        local: [],
        sizing: { preset: "mechanical", fineness: 5 },
        method: "automatic",
        repair: { mode: "automatic" },
      },
      solver: "pastix",
    };
    // Stored with the fingerprints of the tags it names, from the geometry's topology (M20.3d).
    expect(simulation.spec).toEqual(withFingerprints(empty, TOPOLOGY));
  });

  it("accepts a complete spec, stored as typed with the fingerprints of its tags", async () => {
    const geometryId = await geometryRow(aliceId);
    const simulation = await created({ geometryId, name: "Static 1", spec: specFor(geometryId) });
    expect(simulation.spec).toEqual(withFingerprints(specFor(geometryId), TOPOLOGY));
    expect(simulation.spec.fingerprints?.faces.length).toBeGreaterThan(0);
    const row = await env.DB.prepare("SELECT analysis_type, spec_version FROM simulations").first();
    expect(row).toEqual({ analysis_type: "linear_static", spec_version: 1 });
  });

  it("needs a geometry whose unit is confirmed", async () => {
    const geometryId = await geometryRow(aliceId, "unconfirmed");
    const response = await create({ geometryId, name: "Static 1" });
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatch(/Confirm the geometry's length unit/);
  });

  it("refuses a spec for another geometry, or one that does not fit the geometry", async () => {
    const geometryId = await geometryRow(aliceId);
    const other = await create({ geometryId, name: "S", spec: specFor("another") });
    expect(other.status).toBe(400);
    const spec = specFor(geometryId);
    spec.supports[0] = { ...first(spec.supports), faces: [42] };
    const unknownFace = await create({ geometryId, name: "S", spec });
    expect(unknownFace.status).toBe(400);
    expect(await errorOf(unknownFace)).toMatch(/uses face 42, which the geometry does not have/);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM simulations").first<{ n: number }>())?.n).toBe(0);
  });

  it("says so when the topology cannot be read", async () => {
    const geometryId = await geometryRow(aliceId, "ready", null);
    const response = await create({ geometryId, name: "S" });
    expect(response.status).toBe(500);
    expect(await errorOf(response)).toMatch(/Upload the file again/);
  });
});

describe("saving the spec", () => {
  async function save(id: string, spec: unknown, cookie = alice): Promise<Response> {
    return call("PUT", `/api/simulations/${id}/spec`, { json: spec, cookie });
  }

  it("replaces the spec and keeps the simulation on its geometry", async () => {
    const geometryId = await geometryRow(aliceId);
    const simulation = await created({ geometryId, name: "Static 1" });
    const response = await save(simulation.id, specFor(geometryId));
    expect(response.status).toBe(200);
    const fetched = validateSimulationResponse(
      await (await call("GET", `/api/simulations/${simulation.id}`, { cookie: alice })).json(),
    );
    expect(fetched.ok && fetched.value.simulation.spec).toEqual(withFingerprints(specFor(geometryId), TOPOLOGY));

    const moved = await save(simulation.id, specFor(await geometryRow(aliceId)));
    expect(moved.status).toBe(400);
    expect(await errorOf(moved)).toMatch(/stays on the geometry it was created on/);
  });

  it("refuses a malformed spec or a unit of the wrong kind", async () => {
    const geometryId = await geometryRow(aliceId);
    const simulation = await created({ geometryId, name: "Static 1" });
    const malformed = await save(simulation.id, { ...specFor(geometryId), version: 2 });
    expect(malformed.status).toBe(400);
    expect(await errorOf(malformed)).toMatch(/not a valid SimulationSpec/);
    const spec = specFor(geometryId);
    spec.mesh.size = { value: 5, unit: "bar" };
    const wrongKind = await save(simulation.id, spec);
    expect(wrongKind.status).toBe(400);
    expect(await errorOf(wrongKind)).toMatch(/"bar", which is not a length unit/);
  });
});

describe("the geometry's unit", () => {
  async function setUnit(id: string, unit: string): Promise<Response> {
    return call("POST", `/api/geometries/${id}/unit`, { json: { unit }, cookie: alice });
  }

  it("is locked once a simulation uses the geometry", async () => {
    const geometryId = await geometryRow(aliceId);
    const before = validateGeometryResponse(
      await (await call("GET", `/api/geometries/${geometryId}`, { cookie: alice })).json(),
    );
    expect(before.ok && before.value.geometry.unitLocked).toBe(false);
    await created({ geometryId, name: "Static 1" });

    const changed = await setUnit(geometryId, "in");
    expect(changed.status).toBe(409);
    expect(await errorOf(changed)).toMatch(/used by a simulation or has been prepared, so its unit stays mm/);
    const same = await setUnit(geometryId, "mm");
    expect(same.status).toBe(200);
    const after = validateGeometryResponse(await same.json());
    expect(after.ok && after.value.geometry).toMatchObject({ unitLocked: true, confirmedUnit: "mm" });
    const jobs = await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>();
    expect(jobs?.n).toBe(0);
  });

  it("refuses to delete a geometry a simulation uses", async () => {
    const geometryId = await geometryRow(aliceId);
    await created({ geometryId, name: "Static 1" });
    await expect(
      env.DB.prepare("DELETE FROM geometries WHERE id = ?").bind(geometryId).run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("simulation isolation", () => {
  it("does not show one user's simulation to another", async () => {
    const geometryId = await geometryRow(aliceId);
    const simulation = await created({ geometryId, name: "Static 1" });
    expect((await call("GET", `/api/simulations/${simulation.id}`, { cookie: bob })).status).toBe(404);
    const put = await call("PUT", `/api/simulations/${simulation.id}/spec`, {
      json: specFor(geometryId),
      cookie: bob,
    });
    expect(put.status).toBe(404);
    const list = validateSimulationListResponse(
      await (await call("GET", "/api/simulations", { cookie: bob })).json(),
    );
    expect(list.ok && list.value.simulations).toEqual([]);
  });

  it("does not let a user build on another user's geometry", async () => {
    const geometryId = await geometryRow(bobId);
    const response = await create({ geometryId, name: "Static 1" });
    expect(response.status).toBe(404);
  });

  it("lists the user's simulations, optionally for one geometry", async () => {
    const first = await geometryRow(aliceId);
    const second = await geometryRow(aliceId);
    await created({ geometryId: first, name: "A" });
    await created({ geometryId: second, name: "B" });
    const all = validateSimulationListResponse(
      await (await call("GET", "/api/simulations", { cookie: alice })).json(),
    );
    expect(all.ok && all.value.simulations.map((s) => s.name).sort()).toEqual(["A", "B"]);
    const one = validateSimulationListResponse(
      await (await call("GET", `/api/simulations?geometryId=${first}`, { cookie: alice })).json(),
    );
    expect(one.ok && one.value.simulations.map((s) => s.name)).toEqual(["A"]);
  });
});

describe("saving the spec from a version of it (M24.37, ADR-407)", () => {
  const versionOf = (simulation: SimulationView) => setupVersion(simulation.spec, simulation.preparationId);

  async function save(id: string, spec: unknown, from: string | undefined, cookie = alice): Promise<Response> {
    return call("PUT", `/api/simulations/${id}/spec`, { json: spec, cookie, headers: from === undefined ? {} : { "If-Match": from } });
  }

  async function read(id: string): Promise<SimulationView> {
    const checked = validateSimulationResponse(await (await call("GET", `/api/simulations/${id}`, { cookie: alice })).json());
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    return checked.value.simulation;
  }

  async function taken(response: Response): Promise<SimulationView> {
    expect(response.status, await response.clone().text()).toBe(200);
    const checked = validateSimulationResponse(await response.json());
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    return checked.value.simulation;
  }

  const sized = (geometryId: string, mm: number): SimulationSpec => {
    const spec = specFor(geometryId);
    return { ...spec, mesh: { ...spec.mesh, size: { value: mm, unit: "mm" } } };
  };

  it("takes a save from the stored version, and refuses one from an older version without changing anything", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1", spec: specFor(geometryId) });
    // Two tabs opened it as it is; the first saves.
    const start = `"${versionOf(opened)}"`;
    const first = await taken(await save(opened.id, sized(geometryId, 4), start));
    expect(first.spec.mesh.size).toEqual({ value: 4, unit: "mm" });
    const before = await env.DB.prepare("SELECT * FROM simulations WHERE id = ?").bind(opened.id).first();

    const refused = await save(opened.id, sized(geometryId, 9), start);
    expect(refused.status).toBe(412);
    expect(await errorOf(refused)).toBe(SETUP_CHANGED);
    expect(SETUP_CHANGED).toContain("Reload the setup");
    expect(await env.DB.prepare("SELECT * FROM simulations WHERE id = ?").bind(opened.id).first()).toEqual(before);

    // Reloaded, the second tab's change is taken.
    const again = await taken(await save(opened.id, sized(geometryId, 9), `"${versionOf(await read(opened.id))}"`));
    expect(again.spec.mesh.size).toEqual({ value: 9, unit: "mm" });
  });

  it("replaces whatever is stored without the header, or with *, as scripts send it", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    for (const [mm, from] of [[4, undefined], [5, undefined], [6, "*"]] as const) {
      expect((await taken(await save(opened.id, sized(geometryId, mm), from))).spec.mesh.size?.value).toBe(mm);
    }
  });

  it("takes any of the versions named, since a tab may not have heard whether its last save arrived", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    const start = versionOf(opened);
    // The answer to this one is never read; the tab works out its version by itself.
    await save(opened.id, sized(geometryId, 4), `"${start}"`);
    const sent = setupVersion(withFingerprints(sized(geometryId, 4), TOPOLOGY), opened.preparationId);
    expect(versionOf(await read(opened.id))).toBe(sent);
    await taken(await save(opened.id, sized(geometryId, 5), `"${start}", "${sent}"`));
    // The same where it did not arrive.
    const lost = setupVersion(withFingerprints(sized(geometryId, 7), TOPOLOGY), opened.preparationId);
    const now = versionOf(await read(opened.id));
    await taken(await save(opened.id, sized(geometryId, 8), `"${now}", W/"${lost}"`));
  });

  it("takes a setup that is stored already, whatever version it is said to start from", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    const start = `"${versionOf(opened)}"`;
    await taken(await save(opened.id, sized(geometryId, 4), start));
    // Sent again after its answer was lost, by a tab that knows the first version alone.
    expect((await taken(await save(opened.id, sized(geometryId, 4), start))).spec.mesh.size?.value).toBe(4);
  });

  it("keeps the version over a rename and a change of the simulation's mode, which are no part of the setup", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    expect((await call("PATCH", `/api/simulations/${opened.id}`, { json: { name: "Pull test" }, cookie: alice })).status).toBe(200);
    expect((await call("PUT", `/api/simulations/${opened.id}/mode`, { json: { mode: "simple" }, cookie: alice })).status).toBe(200);
    await taken(await save(opened.id, sized(geometryId, 4), `"${versionOf(opened)}"`));
  });

  it("says that the setup changed before it judges the setup sent, whose faces may be another preparation's", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    await taken(await save(opened.id, sized(geometryId, 4), undefined));
    const spec = sized(geometryId, 9);
    spec.supports[0] = { ...first(spec.supports), faces: [42] };
    expect((await save(opened.id, spec, `"${versionOf(opened)}"`)).status).toBe(412);
    expect((await save(opened.id, spec, `"${versionOf(await read(opened.id))}"`)).status).toBe(400);
  });

  it("takes one of two saves sent at once from the same version, and stores that one whole", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    const start = `"${versionOf(opened)}"`;
    const answers = await Promise.all([3, 4, 5, 6].map((mm) => save(opened.id, sized(geometryId, mm), start)));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 412, 412, 412]);
    const kept = answers.findIndex((a) => a.status === 200);
    expect((await read(opened.id)).spec.mesh.size?.value).toBe([3, 4, 5, 6][kept]);
  });

  it("takes both of a tab's own saves sent at once, and the later one stands", async () => {
    // Enter's save is under way as the page is left, whose save names it: whichever the API reads first.
    const geometryId = await geometryRow(aliceId);
    for (let k = 0; k < 20; k++) {
      const opened = await created({ geometryId, name: `Static ${k}` });
      const start = versionOf(opened);
      const sent = setupVersion(withFingerprints(sized(geometryId, 4), TOPOLOGY), opened.preparationId);
      const [, later] = await Promise.all([
        save(opened.id, sized(geometryId, 4), `"${start}"`),
        save(opened.id, sized(geometryId, 5), `"${start}", "${sent}"`),
      ]);
      expect(later?.status).toBe(200);
      expect((await read(opened.id)).spec.mesh.size?.value).toBe(5);
    }
  });

  it("writes only over the setup and the preparation that were read, in the statement itself", async () => {
    const geometryId = await geometryRow(aliceId);
    const opened = await created({ geometryId, name: "Static 1" });
    const old = await getSimulation(env.DB, aliceId, opened.id);
    if (old === null) throw new Error("The simulation was not read.");
    const saved = await saveSpec(env.DB, aliceId, opened.id, sized(geometryId, 4), old);
    expect(saved).toMatchObject({ spec: { mesh: { size: { value: 4 } } } });
    expect(await saveSpec(env.DB, aliceId, opened.id, sized(geometryId, 9), old)).toBe("changed");
    if (saved === null || saved === "changed") throw new Error("The setup was not saved.");
    expect(await saveSpec(env.DB, aliceId, opened.id, sized(geometryId, 9), { ...saved, preparationId: "another" })).toBe("changed");
    expect((await read(opened.id)).spec.mesh.size?.value).toBe(4);
    // Another person's save, or one of a simulation that is not there, says neither.
    expect(await saveSpec(env.DB, bobId, opened.id, sized(geometryId, 9), saved)).toBeNull();
    expect((await save(opened.id, sized(geometryId, 9), `"${versionOf(opened)}"`, bob)).status).toBe(404);
  });
});

describe("saved selections (M20.10d, ADR-231)", () => {
  it("starts a simulation with the CAD file's NS_ names as imported saved selections", async () => {
    const named: Topology = { ...TOPOLOGY, namedSelections: [{ name: "fixed", entity: "faces", tags: [3, 1] }] };
    const geometryId = await geometryRow(aliceId, "ready", named);
    const simulation = await created({ geometryId, name: "Static 1" });
    expect(simulation.spec.selections).toEqual([{ id: "selection-1", name: "fixed", entity: "faces", tags: [1, 3], origin: "imported" }]);
  });

  it("writes a saved selection's faces into the load it scopes on every save, and refuses a selection the setup lacks", async () => {
    const geometryId = await geometryRow(aliceId);
    const simulation = await created({ geometryId, name: "Static 1" });
    const spec = specFor(geometryId);
    const load = first(spec.loads);
    const scoped = {
      ...spec,
      selections: [{ id: "selection-1", name: "Ends", entity: "faces", tags: [3, 2], origin: "manual" }],
      loads: [{ ...load, selection: "selection-1", faces: [1] }, ...spec.loads.slice(1)],
    };
    const response = await call("PUT", `/api/simulations/${simulation.id}/spec`, { json: scoped, cookie: alice });
    expect(response.status).toBe(200);
    const saved = await call("GET", `/api/simulations/${simulation.id}`, { cookie: alice });
    const checked = validateSimulationResponse(await saved.json());
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    expect(first(checked.value.simulation.spec.loads)).toMatchObject({ selection: "selection-1", faces: [2, 3] });

    const missing = { ...scoped, selections: [] };
    const refused = await call("PUT", `/api/simulations/${simulation.id}/spec`, { json: missing, cookie: alice });
    expect(refused.status).toBe(400);
    expect(await errorOf(refused)).toMatch(/scoped by saved selection "selection-1", which the setup does not have/);
  });
});
