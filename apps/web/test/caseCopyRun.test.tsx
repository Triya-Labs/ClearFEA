// SPDX-License-Identifier: AGPL-3.0-or-later
// Copy and run a verification case, and compare (SPEC 19.6 "Copy and run", "Compare"; M21.6,
// ADR-320): Copy to my projects on a case's page copies the case through the copy route and opens
// the copy on its stored run, whose Run panel compares it with the case's reference values; a run
// of the user's own is compared the same way; a visitor is asked to sign in; a refused copy says
// why; a copied example shows no comparison. The checks are a case of the test's own, whose faces
// are the fixture's two (the arithmetic is caseComparison.test.ts's, and a real case's numbers are
// E-19's).

import type { Example, GeometryView, MeshView, ProjectView, RunView, SimulationSpec, SimulationView, SolveResult } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import type { CaseChecks } from "../src/home/caseChecks";
import { casePath, projectPath } from "../src/pages";
import { exampleCopyPath } from "../src/visit/address";
import { readFixture } from "./fixtures";
import { encodeFields, twoFacesFields } from "./resultFiles";
import { unfold } from "./rows";

// jsdom has no WebGL: a stand-in scene, as in the other tests of the whole app.
vi.mock("../src/viewer/ModelView", () => ({
  ModelView: class {
    setMesh() {}
    setSelection() {}
    setEdges() {}
    setPickMode() {}
    setBodies() {}
    setBodySelection() {}
    setVertices() {}
    setVertexSelection() {}
    setMeasureLine() {}
    setFaceColours() {}
    setBoxSelect() {}
    cancelBox() {
      return false;
    }
    showHover() {}
    setEdgeSelection() {}
    setMarkers() {}
    setPathLine() {}
    setClassificationLines() {}
    setPointPicking() {}
    setArrows() {}
    setBands() {}
    setBandColours() {}
    setOverlays() {}
    setCut() {}
    setSwing() {}
    setHiddenFaces() {}
    setSeeThroughFaces() {}
    setSymbols() {}
    cameraView() {
      return { position: [1, 1, 1], target: [0, 0, 0] };
    }
    setCamera() {}
    resetView() {}
    fitView() {}
    refitIfUntouched() {}
    cardsChanged() {}
    setDisplayStyle() {}
    onCamera() {
      return () => {};
    }
    dispose() {}
  },
}));

// A case of the test's own: its faces are the fixture's two, face 3 at z = 20 mm (vertices 0 to 2)
// and face 7 at z = 0 (vertices 3 to 6).
/** The copy route's answer for a case the server no longer holds (`NOT_AN_EXAMPLE`). */
const NOT_HELD = "There is no example with that id on this site. The Examples tab of the start page lists the ones it holds.";

const CASE = "V-77";
const V77: CaseChecks = {
  id: CASE,
  title: "Plate pulled at its end",
  faceSlack: 1e-5,
  boxSlack: 1e-6,
  faces: {
    top: { min: [0, 0, 0.02], max: [0.1, 0.05, 0.02] },
    bottom: { min: [0, 0, 0], max: [0.1, 0.05, 0] },
  },
  checks: [
    { name: "von Mises stress on the top", quantity: "vonMises", kind: "pressure", reference: 15e6, unit: "MPa", face: "top" },
    { name: "Pull of the bottom", quantity: "displacement.x", kind: "length", reference: 5e-4, unit: "mm", face: "bottom" },
    { name: "Reaction at the fixed end", quantity: "reaction.x", kind: "force", reference: -400, unit: "N", support: "fixed" },
  ],
};

vi.mock("../src/home/caseChecks", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/home/caseChecks")>();
  return { ...real, caseChecks: async (id: string) => (id === CASE ? V77 : null) };
});

const T0 = "2026-12-10T12:00:00.000Z";
const display = readFixture("display-two-faces.bin");

const topology = {
  version: 1,
  size: 0.1136,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", readingFactor: 0.001, problem: null },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.9.0" },
  bodies: [{ tag: 1, faces: [3, 7], volume: 0.0001 }],
  faces: [
    { tag: 3, type: "plane", gmshType: "Plane", area: 0.005, centroid: [0.05, 0.025, 0.02], bbox: [0, 0, 0.02, 0.1, 0.05, 0.02], bodies: [1] },
    { tag: 7, type: "plane", gmshType: "Plane", area: 0.005, centroid: [0.05, 0.025, 0], bbox: [0, 0, 0, 0.1, 0.05, 0], bodies: [1] },
  ],
};

const geometry: GeometryView = {
  id: "u-g1",
  name: "plate.step",
  sizeBytes: 1000,
  status: "ready",
  problem: null,
  declaredUnit: "SI_UNIT(.MILLI.,.METRE.)",
  detectedUnit: "mm",
  unitProblem: null,
  readingFactor: 0.001,
  scaling: 1,
  confirmedUnit: "mm",
  unitLocked: true,
  bodyCount: 1,
  faceCount: 2,
  size: 0.1136,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  createdAt: T0,
};

const spec: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "u-g1",
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [{ id: "material-1", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 }],
  supports: [{ id: "fixed", type: "fixed", name: "Fixed end", faces: [3] }],
  loads: [{ id: "pull", type: "pressure", name: "Pull", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
  mesh: { size: { value: 5, unit: "mm" }, order: 2 },
  solver: "pastix",
};

const simulation: SimulationView = { id: "u-s1", name: "Plate pulled at its end", geometryId: "u-g1", spec, createdAt: T0, updatedAt: T0 };

const project: ProjectView = {
  id: "u-p1",
  name: "Plate pulled at its end",
  description: null,
  unitSystem: "metric-mm",
  folderId: null,
  deletedAt: null,
  lastOpenedAt: null,
  thumbnailAt: null,
  createdAt: T0,
  updatedAt: T0,
};

const mesh: MeshView = {
  id: "u-m1",
  geometryId: "u-g1",
  size: { value: 5, unit: "mm" },
  order: 2,
  local: [],
  status: "ready",
  problem: null,
  nodeCount: 7108,
  elementCount: 4000,
  quality: null,
  edgesKept: true,
  createdAt: T0,
};

const result: SolveResult = {
  nodes: 7108,
  displacement: { max: { value: 6e-4, node: 17, position: [0.1, 0.05, 0.02] } },
  vonMises: { min: { value: 0, node: 3, position: [0, 0.05, 0] }, max: { value: 9e7, node: 40, position: [0, 0, 0] } },
  reactions: [{ supportId: "fixed", force: [-400, 0, 0] }],
  software: { calculix: "2.21" },
};

const copiedRun: RunView = {
  id: "u-r1",
  simulationId: "u-s1",
  number: 1,
  meshId: "u-m1",
  spec,
  mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
  software: { clearfea: "0.0.0+d9d394b", deckFormat: 7, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
  files: ["deck.inp", "solver.log", "surface.bin", "fields.bin", "nodes.bin"],
  slot: { slotClass: "solve", host: null },
  estimate: null,
  stopLimit: null,
  usage: null,
  status: "succeeded",
  stage: null,
  progress: null,
  problem: null,
  failure: null,
  result,
  createdAt: T0,
  finishedAt: "2026-12-10T12:01:00.000Z",
  rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
  copiedFrom: { exampleId: CASE, title: "Plate pulled at its end" },
};

/** The user's own run of the copy: twice the displacement, the same stress, a reaction of -410 N. */
const ownRun: RunView = {
  ...copiedRun,
  id: "u-r2",
  number: 2,
  usage: { seconds: 4, counted: true },
  copiedFrom: null,
  result: { ...result, reactions: [{ supportId: "fixed", force: [-410, 0, 0] }] },
  createdAt: "2026-12-11T09:00:00.000Z",
  finishedAt: "2026-12-11T09:00:20.000Z",
};

/** Fields of the user's run: the fixture's, its displacement doubled. */
function ownFields(): ArrayBuffer {
  const each = (row: (v: number) => number[]) => Array.from({ length: 7 }, (_, v) => row(v)).flat();
  return encodeFields(7, [
    { name: "displacement", kind: "length", components: 3, values: each((v) => [v * 2e-4, 0, 0]) },
    { name: "vonMises", kind: "pressure", components: 1, values: each((v) => [v * 15e6]) },
  ]);
}

const exampleRow: Example = {
  id: CASE,
  kind: "verification",
  title: "Plate pulled at its end",
  summary: "Checks fixed support, pressure against reference values.",
  analysis: "linear_static",
  fingerprint: "0".repeat(64),
  projectId: "sys-p1",
  simulationId: "sys-s1",
  runId: "sys-r1",
  estimatedSeconds: 4,
  usedSeconds: 3,
  checks: [
    { name: "von Mises stress on the top", expected: "15 MPa", found: "15 MPa (3 vertices)", error: "+0.00 %", tolerance: "1 %", ok: true },
    { name: "Pull of the bottom", expected: "0.5 mm", found: "0.45 mm (4 vertices)", error: "-10.00 %", tolerance: "20 %", ok: true },
    { name: "Reaction at the fixed end", expected: "-400 N", found: "-400 N (support fixed)", error: "+0.00 %", tolerance: "1 %", ok: true },
  ],
  loadedAt: T0,
  lastFailure: null,
};

const profile = {
  id: "a",
  login: "alice",
  name: "Alice (test user)",
  email: null,
  picture: null,
  defaultUnitSystem: "metric-mm",
  titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
  interfaceMode: "advanced",
  firstRunSeenAt: T0,
  signIn: "password",
  createdAt: T0,
};

type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer; text?: string };

const alice = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };

function routes(runs: RunView[], signedIn = true): Record<string, Reply> {
  const reportOptions = {
    sections: ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"],
    views: [],
    titleBlock: { title: "Plate", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
    unitSystem: "metric-mm",
  };
  const own: Record<string, Reply> = {};
  for (const run of runs) {
    own[`GET /api/runs/${run.id}`] = { status: 200, json: { run } };
    own[`GET /api/runs/${run.id}/surface`] = { status: 200, bytes: display };
    own[`GET /api/runs/${run.id}/fields`] = { status: 200, bytes: run.copiedFrom == null ? ownFields() : twoFacesFields() };
    own[`GET /api/runs/${run.id}/log?after=0`] = { status: 200, json: { text: " Job finished\n", next: 1, more: false } };
    own[`GET /api/runs/${run.id}/report`] = { status: 200, json: { report: null } };
    own[`GET /api/runs/${run.id}/figures`] = { status: 200, json: { figures: [] } };
    own[`GET /api/runs/${run.id}/share`] = { status: 200, json: { share: null } };
  }
  return {
    "GET /api/health": { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": signedIn ? { status: 200, json: { user: alice } } : { status: 401, json: { error: "Sign in first." } },
    "GET /api/session/options": { status: 200, json: { mode: "local", users: [] } },
    "GET /api/capabilities": {
      status: 200,
      json: {
        signIn: { providers: ["local"], challenge: null },
        access: "allowlist",
        quota: false,
        load: false,
        visitorExamples: true,
        publish: false,
        feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
        links: {},
        commits: { workbench: "development" },
      },
    },
    "GET /api/profile": { status: 200, json: { profile } },
    "GET /api/usage": { status: 200, json: { usedTodaySeconds: 0, since: T0, quota: null } },
    "GET /api/examples": { status: 200, json: { examples: [exampleRow] } },
    [`GET /api/visit/${CASE}/run`]: { status: 200, json: { run: { ...copiedRun, id: "sys-r1", copiedFrom: null } } },
    [`POST ${exampleCopyPath(CASE)}`]: { status: 201, json: { project, simulationId: "u-s1", runId: "u-r1" } },
    "GET /api/projects/u-p1": { status: 200, json: { project } },
    "GET /api/projects/u-p1/jobs": { status: 200, json: { jobs: [] } },
    "POST /api/projects/u-p1/opened": { status: 200, json: { project } },
    "GET /api/geometries?projectId=u-p1": { status: 200, json: { geometries: [geometry] } },
    "GET /api/geometries/u-g1": { status: 200, json: { geometry } },
    "GET /api/geometries/u-g1/topology": { status: 200, json: topology },
    "GET /api/geometries/u-g1/display": { status: 200, bytes: display },
    "GET /api/simulations?projectId=u-p1": { status: 200, json: { simulations: [simulation] } },
    "GET /api/simulations/u-s1": { status: 200, json: { simulation } },
    "GET /api/simulations/u-s1/views": { status: 200, json: { views: [] } },
    "GET /api/simulations/u-s1/report-options": { status: 200, json: { options: reportOptions, saved: true, updatedAt: null } },
    "GET /api/simulations/u-s1/mesh": { status: 200, json: { mesh } },
    "GET /api/simulations/u-s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh }] } },
    "GET /api/simulations/u-s1/runs": { status: 200, json: { runs } },
    "GET /api/meshes/u-m1": { status: 200, json: { mesh } },
    "GET /api/meshes/u-m1/display": { status: 200, bytes: display },
    ...own,
  };
}

function serve(served: Record<string, Reply>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const reply = served[key] ?? { status: 404, json: { error: `Not served in this test: ${key}` } };
    const body = reply.bytes ?? reply.text ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
    return new Response(body, { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const sent = (fetchMock: ReturnType<typeof serve>) => fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? "GET"} ${String(input)}`);
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));

/**
 * The comparison table: its column heads, then each check as its name (the row group's head) and
 * its cells, the reference value, the run's value and the difference.
 */
async function comparisonRows(name = `Compared with the reference of ${CASE}`): Promise<(string | null)[][]> {
  // The comparison is a fold of the run's panel (M25.7a): opened as a user opens it.
  await waitFor(() => unfold("Compared with the case", screen.getByRole("complementary", { name: "Settings" })), { timeout: 5000 });
  const table = await settings().findByRole("table", { name }, { timeout: 5000 });
  const heads = within(table)
    .getAllByRole("columnheader")
    .map((cell) => cell.textContent);
  const checks = [...table.querySelectorAll("tbody")].map((group) => [...group.querySelectorAll("th, td")].map((cell) => cell.textContent));
  return [heads, ...checks];
}

beforeEach(() => {
  forgetCapabilities();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("copy and run a verification case", () => {
  it("copies the case from its page and opens the copy on its stored run, compared with the reference values", async () => {
    const fetchMock = serve(routes([copiedRun]));
    window.history.replaceState(null, "", casePath(CASE));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy to my projects" }));
    await waitFor(() => expect(window.location.pathname).toBe(projectPath("u-p1")));

    expect(await comparisonRows()).toEqual([
      ["Reference value", "Stored run", "Difference"],
      ["von Mises stress on the top", "15 MPa", "15 MPa (3 vertices)", "+0.00 %"],
      ["Pull of the bottom", "0.5 mm", "0.45 mm (4 vertices)", "-10.00 %"],
      ["Reaction at the fixed end", "-400 N", "-400 N (support fixed)", "+0.00 %"],
    ]);
    // The copied run's values are the case page's for the stored run, check by check.
    expect(exampleRow.checks.map((c) => [c.name, c.expected, c.found, c.error])).toEqual(
      (await comparisonRows()).slice(1).map(([name, reference, found, difference]) => [name, reference, found, difference]),
    );
    const panel = settings().getByRole("region", { name: `Compared with the reference of ${CASE}` });
    expect(panel.textContent).toContain("This is the case's stored run, copied with it on the case's mesh");

    // The copy was asked once, of the case; nothing was meshed or solved.
    const writes = sent(fetchMock).filter((request) => !request.startsWith("GET "));
    expect(writes.filter((request) => request.includes("/copy"))).toEqual([`POST /api/projects/examples/${CASE}/copy`]);
    expect(writes.filter((request) => /\/(runs|mesh|meshes|rerun)(\/|$)/.test(request))).toEqual([]);

    // Run it yourself goes to where the simulation is run.
    fireEvent.click(within(panel).getByRole("button", { name: "Run it yourself" }));
    expect(await settings().findByRole("button", { name: "Run again" })).toBeTruthy();
  });

  it("compares the user's own run of the copy, and opens the case's page from it", async () => {
    serve(routes([ownRun, copiedRun]));
    window.history.replaceState(null, "", projectPath("u-p1"));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Run 2,/ }));
    expect(await comparisonRows()).toEqual([
      ["Reference value", "This run", "Difference"],
      ["von Mises stress on the top", "15 MPa", "15 MPa (3 vertices)", "+0.00 %"],
      ["Pull of the bottom", "0.5 mm", "0.9 mm (4 vertices)", "+80.00 %"],
      ["Reaction at the fixed end", "-400 N", "-410 N (support fixed)", "+2.50 %"],
    ]);
    const panel = settings().getByRole("region", { name: `Compared with the reference of ${CASE}` });
    expect(within(panel).queryByRole("button", { name: "Run it yourself" })).toBeNull();
    // Numbers only, never a verdict (SPEC 1.6).
    expect(panel.textContent).not.toMatch(/\b(pass|passed|fail|failed|ok|good|bad|acceptable|compliant)\b/i);
    fireEvent.click(within(panel).getByRole("button", { name: "The case's page" }));
    await waitFor(() => expect(window.location.pathname).toBe(casePath(CASE)));
  });

  it("shows no comparison for a copied example", async () => {
    const example = { ...copiedRun, copiedFrom: { exampleId: "plate-with-hole", title: "Plate with a hole" } };
    serve(routes([example]));
    window.history.replaceState(null, "", projectPath("u-p1"));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Run 1,/ }));
    expect(await settings().findByTestId("run-copied")).toBeTruthy();
    await new Promise((done) => setTimeout(done, 50));
    expect(settings().queryByRole("region", { name: /^Compared with the reference/ })).toBeNull();
  });

  it("asks a visitor to sign in to copy the case", async () => {
    const fetchMock = serve(routes([copiedRun], false));
    window.history.replaceState(null, "", casePath(CASE));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to copy and run it" }));
    expect(await screen.findByRole("button", { name: /^Sign in/ })).toBeTruthy();
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
  });

  it("says why a copy was not made, and stays on the case's page", async () => {
    serve({ ...routes([copiedRun]), [`POST ${exampleCopyPath(CASE)}`]: { status: 404, json: { error: NOT_HELD } } });
    window.history.replaceState(null, "", casePath(CASE));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy to my projects" }));
    expect((await screen.findByRole("alert")).textContent).toBe(`The copy was not made. ${NOT_HELD}`);
    expect(window.location.pathname).toBe(casePath(CASE));
  });
});
