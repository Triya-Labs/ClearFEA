// SPDX-License-Identifier: AGPL-3.0-or-later
// The read-only workbench of an example (SPEC 13.4, visitor mode, M19.7b, ADR-190): the reader
// that sends an example's reads to its read-only routes and never sends a write, and the whole
// app at /app/s/<id>, where no panel sends a write and an edit, Generate, Run and Copy each open
// the prompt "Sign in to copy and run this model". A signed-in user's Copy to my projects copies
// the example and opens the copy on its results without a job (M19.7c).

import type { GeometryView, MeshView, ProjectView, RunView, SimulationSpec, SimulationView, SolveResult } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { runFileUrl } from "../src/api/runs";
import { reportFilePath } from "../src/api/reports";
import { pageOf } from "../src/pages";
import { exampleCopyPath, exampleOf, examplePath } from "../src/visit/address";
import { onRefusedWrite, readOnlyProblem, visitorFetch, visitorUrl } from "../src/visit/reader";
import { readFixture } from "./fixtures";
import { twoFacesFields } from "./resultFiles";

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
    cameraView() {
      return { position: [1, 1, 1], target: [0, 0, 0] };
    }
    setCamera() {}
    resetView() {}
    fitView() {}
    refitIfUntouched() {}
    setDisplayStyle() {}
    onCamera() {
      return () => {};
    }
    dispose() {}
  },
}));

const EXAMPLE = "plate-with-hole";
const display = readFixture("display-two-faces.bin");

const topology = {
  version: 1,
  size: 0.1136,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: { declared: "SI_UNIT(.MILLI.,.METRE.)", detectedUnit: "mm", readingFactor: 0.001, problem: null },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.9.0" },
  bodies: [{ tag: 1, faces: [3, 7], volume: 0.0001 }],
  faces: [3, 7].map((tag) => ({
    tag,
    type: tag === 3 ? "plane" : "cylinder",
    gmshType: tag === 3 ? "Plane" : "Cylinder",
    area: 0.005,
    centroid: [0.05, 0.025, 0],
    bbox: [0, 0, 0, 0.1, 0.05, 0],
    bodies: [1],
  })),
};

const geometry: GeometryView = {
  id: "sys-g1",
  name: "plate-with-hole.step",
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
  createdAt: "2026-12-10T12:00:00.000Z",
};

const spec: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "sys-g1",
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [
    { id: "material-1", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 },
  ],
  supports: [{ id: "fixed", type: "fixed", name: "Fixed end", faces: [3] }],
  loads: [{ id: "pull", type: "pressure", name: "Pull", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
  mesh: { size: { value: 5, unit: "mm" }, order: 2 },
  solver: "pastix",
};

const simulation: SimulationView = {
  id: "sys-s1",
  name: "Plate with a hole",
  geometryId: "sys-g1",
  spec,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
};

const project: ProjectView = {
  id: "sys-p1",
  name: "Plate with a hole",
  description: null,
  unitSystem: "metric-mm",
  folderId: null,
  deletedAt: null,
  lastOpenedAt: null,
  thumbnailAt: null,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
};

const mesh: MeshView = {
  id: "sys-m1",
  geometryId: "sys-g1",
  size: { value: 5, unit: "mm" },
  order: 2,
  local: [],
  status: "ready",
  problem: null,
  nodeCount: 7108,
  elementCount: 4000,
  quality: null,
  edgesKept: true,
  createdAt: "2026-12-10T12:00:00.000Z",
};

const result: SolveResult = {
  nodes: 7108,
  displacement: { max: { value: 1.2e-4, node: 17, position: [0.1, 0.05, 0.02] } },
  vonMises: { min: { value: 1.5e3, node: 3, position: [0, 0.05, 0] }, max: { value: 1.83e8, node: 40, position: [0, 0, 0] } },
  reactions: [{ supportId: "fixed", force: [-400, 0, 0] }],
  software: { calculix: "2.21" },
};

const estimate = {
  estimator: 1,
  nodes: 7108,
  memoryBytes: 95 * 2 ** 20,
  seconds: 31,
  extrapolated: false,
  sizes: [{ size: "small", cores: 2, memoryBytes: 8 * 2 ** 30, fits: true }],
  recommended: "small",
};

const run: RunView = {
  id: "sys-r1",
  simulationId: "sys-s1",
  number: 1,
  meshId: "sys-m1",
  spec,
  mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
  software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
  files: ["deck.inp", "solver.log", "surface.bin", "fields.bin", "nodes.bin"],
  slot: { slotClass: "solve", host: null },
  estimate,
  stopLimit: null,
  usage: { seconds: 10, counted: true },
  status: "succeeded",
  stage: null,
  progress: null,
  problem: null,
  failure: null,
  result,
  createdAt: "2026-12-10T12:00:00.000Z",
  finishedAt: "2026-12-10T12:01:00.000Z",
  rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
};

const exampleView = {
  id: "sys-v1",
  name: "Example",
  settings: {
    camera: { position: [0.15, 0.05, 0.4], target: [0.15, 0.05, 0.0025] },
    hiddenBodies: [],
    result: { quantity: "displacement", deformation: "auto", extremes: true, cut: null, legend: null },
  },
  updatedAt: "2026-12-10T12:00:00.000Z",
};

const reportOptions = {
  sections: ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"],
  views: [],
  titleBlock: { title: "Plate with a hole", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
  unitSystem: "metric-mm",
};

type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer; text?: string };

const visit = (path: string) => `GET /api/visit/${EXAMPLE}/${path}`;

/** The example's read-only routes (M19.7a) and the server's own state, for a visitor (no session). */
function visitorRoutes(signedIn = false): Record<string, Reply> {
  return {
    "GET /api/health": { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": signedIn
      ? { status: 200, json: { user: { id: "a", login: "alice", name: "Alice", admin: false, standing: "active" } } }
      : { status: 401, json: { error: "Sign in first." } },
    // The sign-in screen offers what the capabilities list (M19.8): here the local password form.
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
    [visit("project")]: { status: 200, json: { project } },
    [visit("geometry")]: { status: 200, json: { geometry } },
    [visit("geometry/topology")]: { status: 200, json: topology },
    [visit("geometry/display")]: { status: 200, bytes: display },
    [visit("simulation")]: { status: 200, json: { simulation } },
    [visit("simulation/views")]: { status: 200, json: { views: [exampleView] } },
    [visit("simulation/report-options")]: { status: 200, json: { options: reportOptions, saved: true, updatedAt: null } },
    [visit("mesh")]: { status: 200, json: { mesh } },
    [visit("mesh/display")]: { status: 200, bytes: display },
    [visit("run")]: { status: 200, json: { run } },
    [visit("run/surface")]: { status: 200, bytes: display },
    [visit("run/fields")]: { status: 200, bytes: twoFacesFields() },
    [visit("run/files/solver.log")]: { status: 200, text: " Job finished\n" },
    [visit("run/report")]: { status: 200, json: { report: null } },
  };
}

/** The copy's records, as the owner's routes answer them once Copy to my projects has made it (M19.7c). */
function copyRoutes(): Record<string, Reply> {
  const copiedSpec: SimulationSpec = { ...spec, geometryId: "u-g1" };
  const copied = {
    project: { ...project, id: "u-p1" },
    geometry: { ...geometry, id: "u-g1" },
    simulation: { ...simulation, id: "u-s1", geometryId: "u-g1", spec: copiedSpec },
    mesh: { ...mesh, id: "u-m1", geometryId: "u-g1" },
    run: {
      ...run,
      id: "u-r1",
      simulationId: "u-s1",
      meshId: "u-m1",
      spec: copiedSpec,
      usage: null,
      copiedFrom: { exampleId: EXAMPLE, title: "Plate with a hole" },
    },
  };
  return {
    [`POST ${exampleCopyPath(EXAMPLE)}`]: {
      status: 201,
      json: { project: copied.project, simulationId: "u-s1", runId: "u-r1" },
    },
    "GET /api/projects/u-p1": { status: 200, json: { project: copied.project } },
    "GET /api/projects/u-p1/jobs": { status: 200, json: { jobs: [] } },
    "GET /api/geometries?projectId=u-p1": { status: 200, json: { geometries: [copied.geometry] } },
    "GET /api/geometries/u-g1": { status: 200, json: { geometry: copied.geometry } },
    "GET /api/geometries/u-g1/topology": { status: 200, json: topology },
    "GET /api/geometries/u-g1/display": { status: 200, bytes: display },
    "GET /api/simulations?projectId=u-p1": { status: 200, json: { simulations: [copied.simulation] } },
    "GET /api/simulations/u-s1": { status: 200, json: { simulation: copied.simulation } },
    "GET /api/simulations/u-s1/views": { status: 200, json: { views: [{ ...exampleView, id: "u-v1" }] } },
    "GET /api/simulations/u-s1/report-options": { status: 200, json: { options: reportOptions, saved: true, updatedAt: null } },
    "GET /api/simulations/u-s1/mesh": { status: 200, json: { mesh: copied.mesh } },
    "GET /api/simulations/u-s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: copied.mesh }] } },
    "GET /api/simulations/u-s1/runs": { status: 200, json: { runs: [copied.run] } },
    "GET /api/meshes/u-m1/display": { status: 200, bytes: display },
    "GET /api/runs/u-r1": { status: 200, json: { run: copied.run } },
    "GET /api/runs/u-r1/surface": { status: 200, bytes: display },
    "GET /api/runs/u-r1/fields": { status: 200, bytes: twoFacesFields() },
    "GET /api/runs/u-r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
    "GET /api/runs/u-r1/report": { status: 200, json: { report: null } },
    "GET /api/runs/u-r1/figures": { status: 200, json: { figures: [] } },
    "GET /api/runs/u-r1/share": { status: 200, json: { share: null } },
    "POST /api/projects/u-p1/opened": { status: 200, json: { project: copied.project } },
  };
}

/**
 * Answers fetch by "METHOD /path". Anything else answers 404: the tests hold every request the
 * page sent to the paths a visitor's page may send, so an unexpected one fails there.
 */
function serve(routes: Record<string, Reply>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const reply = routes[key] ?? { status: 404, json: { error: `Not served in this test: ${key}` } };
    const body = reply.bytes ?? reply.text ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
    return new Response(body, { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Each request the page sent, as "METHOD /path". */
function sent(fetchMock: ReturnType<typeof serve>): string[] {
  return fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? "GET"} ${String(input)}`);
}

/**
 * The paths a visitor's page may send: the example's read-only routes and the server's own state,
 * its capabilities among it, whose `access` words the prompt (M22.1a).
 */
const VISITOR_PATHS = [
  /^GET \/api\/visit\/plate-with-hole\//,
  /^GET \/api\/session(\/options)?$/,
  /^GET \/api\/health$/,
  /^GET \/api\/capabilities$/,
];

const tree = () => within(screen.getByRole("navigation", { name: "Simulation tree" }));
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const banner = () => within(screen.getByRole("banner"));
const prompt = () => screen.queryByRole("dialog", { name: "Sign in to copy and run this model" });

function treeRow(label: string) {
  return tree().getByRole("button", { name: new RegExp(`^${label},`) });
}

async function openExample() {
  render(<App />);
  // It opens on the stored run's results.
  await screen.findByRole("navigation", { name: "Simulation tree" });
  await waitFor(() => expect(banner().getByRole("tab", { name: /^Results/ }).getAttribute("aria-selected")).toBe("true"));
  // The workspace is chosen before the run itself is read; once it is, the ribbon brings the
  // Results tab forward, which would undo a click on another tab made in between.
  const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
  await waitFor(() => expect(ribbon.getByRole("combobox", { name: "Quantity" })).toHaveProperty("disabled", false));
}

/** Closes the prompt when it is open. */
function closePrompt() {
  for (const open of screen.queryAllByRole("dialog")) {
    const keep = within(open).queryByRole("button", { name: "Keep looking" });
    // A ? mark's text and a table's editor are the panel's own dialogs (M25.5): Esc closes them.
    if (keep !== null) fireEvent.click(keep);
    else fireEvent.keyDown(open, { key: "Escape" });
  }
}

beforeEach(() => {
  window.history.replaceState(null, "", examplePath(EXAMPLE));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  forgetCapabilities();
});

describe("the example's address", () => {
  it("names the example at /app/s/<id>, and nothing else", () => {
    expect(exampleOf("/app/s/plate-with-hole")).toBe("plate-with-hole");
    expect(exampleOf("/app/s/plate%20one/")).toBe("plate one");
    expect(exampleOf("/app/s/%E0%A4%A")).toBeNull();
    expect(exampleOf("/app/p/plate-with-hole")).toBeNull();
    expect(exampleOf("/app/s/a/b")).toBeNull();
    expect(pageOf("/app/s/plate-with-hole")).toEqual({ kind: "example", id: "plate-with-hole" });
    expect(examplePath("plate one")).toBe("/app/s/plate%20one");
  });
});

describe("the read-only workbench's reader", () => {
  it("sends an owner's read of a record to the example's read-only route, in the owner's shape", async () => {
    const fetchMock = serve(visitorRoutes());
    const json = async (path: string) => (await visitorFetch(path)).json();
    expect(await json("/api/projects/anything")).toEqual({ project });
    expect(await json("/api/geometries?projectId=anything")).toEqual({ geometries: [geometry] });
    expect(await json("/api/simulations?projectId=anything")).toEqual({ simulations: [simulation] });
    expect(await json("/api/simulations/sys-s1/runs")).toEqual({ runs: [run] });
    expect(await json("/api/simulations/sys-s1/mesh")).toEqual({ mesh });
    expect(await json("/api/simulations/sys-s1/meshes")).toEqual({ meshes: [{ meshId: "mesh-1", mesh }] });
    expect(await json("/api/simulations/sys-s1/estimate?solver=pastix&analysis=linear_static")).toEqual({ estimate });
    expect(await json("/api/runs/sys-r1/log?after=0")).toEqual({ text: " Job finished\n", next: 1, more: false });
    expect(await json("/api/runs/sys-r1/log?after=1")).toEqual({ text: "", next: 1, more: false });
    expect((await visitorFetch("/api/runs/sys-r1/fields")).status).toBe(200);
    expect(sent(fetchMock).every((request) => VISITOR_PATHS.some((path) => path.test(request)))).toBe(true);
  });

  it("answers what an example has none of without a request", async () => {
    const fetchMock = serve({});
    const json = async (path: string) => (await visitorFetch(path)).json();
    expect(await json("/api/projects/sys-p1/jobs")).toEqual({ jobs: [] });
    expect(await json("/api/runs/sys-r1/figures")).toEqual({ figures: [] });
    expect(await json("/api/runs/sys-r1/share")).toEqual({ share: null });
    expect(await json("/api/report-branding")).toEqual({ branding: { companyName: "", logo: null } });
    expect(((await json("/api/materials")) as { custom: unknown[] }).custom).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never sends a write: it answers with the prompt's words and tells the workbench", async () => {
    // The words follow the server's `access` (M22.1a), read once with its capabilities.
    const fetchMock = serve({ "GET /api/capabilities": visitorRoutes()["GET /api/capabilities"] as Reply });
    const refused = vi.fn();
    const stop = onRefusedWrite(refused);
    for (const [method, path] of [
      ["PUT", "/api/simulations/sys-s1/spec"],
      ["POST", "/api/simulations/sys-s1/runs"],
      ["POST", "/api/simulations/sys-s1/mesh"],
      ["PATCH", "/api/projects/sys-p1"],
      ["DELETE", "/api/runs/sys-r1/share"],
      // Only the example shown is copied from its page.
      ["POST", "/api/projects/examples/another-example/copy"],
    ] as const) {
      const response = await visitorFetch(path, { method, body: "{}" });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "This example is read-only. Sign in to copy and run this model." });
    }
    stop();
    expect(refused).toHaveBeenCalledTimes(6);
    expect(sent(fetchMock)).toEqual(["GET /api/capabilities"]);
  });

  it("words a refused write by who may get an account on the server (M22.1a)", async () => {
    const offered = visitorRoutes()["GET /api/capabilities"] as Reply;
    serve({ "GET /api/capabilities": { status: 200, json: { ...(offered.json as object), access: "waitlist" } } });
    const response = await visitorFetch("/api/simulations/sys-s1/runs", { method: "POST", body: "{}" });
    expect(await response.json()).toEqual({ error: "This example is read-only. Request access to copy and run this model." });
    expect(readOnlyProblem("open")).toBe("This example is read-only. Sign up to copy and run this model.");
  });

  it("sends the copy of the example shown as it is (M19.7c), and tells the workbench nothing", async () => {
    const fetchMock = serve({ [`POST ${exampleCopyPath(EXAMPLE)}`]: { status: 201, json: {} } });
    const refused = vi.fn();
    const stop = onRefusedWrite(refused);
    expect((await visitorFetch(exampleCopyPath(EXAMPLE), { method: "POST", body: "{}" })).status).toBe(201);
    stop();
    expect(refused).not.toHaveBeenCalled();
    expect(sent(fetchMock)).toEqual(["POST /api/projects/examples/plate-with-hole/copy"]);
  });

  it("sends signing in and out as they are", async () => {
    const fetchMock = serve({
      "POST /api/session": { status: 200, json: { user: { id: "a" } } },
      "DELETE /api/session": { status: 204 },
    });
    expect((await visitorFetch("/api/session", { method: "POST", body: "{}" })).status).toBe(200);
    expect((await visitorFetch("/api/session", { method: "DELETE" })).status).toBe(204);
    expect(sent(fetchMock)).toEqual(["POST /api/session", "DELETE /api/session"]);
  });

  it("points a run's file and the report at the example's routes", () => {
    expect(runFileUrl("sys-r1", "deck.inp")).toBe(`/api/visit/${EXAMPLE}/run/files/deck.inp`);
    expect(runFileUrl("sys-r1", "solver.log", true)).toBe(`/api/visit/${EXAMPLE}/run/files/solver.log?download=1`);
    expect(reportFilePath("sys-r1", { id: "j1" }, "pdf")).toBe(`/api/visit/${EXAMPLE}/run/report/pdf`);
    expect(visitorUrl("/api/runs/sys-r1/figures")).toBe("/api/runs/sys-r1/figures");
  });

  it("changes nothing on any other page", async () => {
    window.history.replaceState(null, "", "/app/p/p1");
    const fetchMock = serve({ "PUT /api/simulations/s1/spec": { status: 200, json: {} } });
    expect((await visitorFetch("/api/simulations/s1/spec", { method: "PUT", body: "{}" })).status).toBe(200);
    expect(sent(fetchMock)).toEqual(["PUT /api/simulations/s1/spec"]);
    expect(runFileUrl("r1", "deck.inp")).toBe("/api/runs/r1/files/deck.inp");
  });
});

describe("the read-only workbench", () => {
  it("opens a visitor on the stored run's results, as the example's view shows them, with no prompt", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    expect(banner().getByText("Example, read-only")).toBeTruthy();
    expect(banner().getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(banner().getByRole("button", { name: "Copy to my projects" })).toBeTruthy();
    expect(banner().queryByRole("button", { name: "User menu" })).toBeNull();
    // The view "Example" asks for the displacement.
    // The legend's title and unit are two parts since M25.7b; read whole they say the same.
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Legend" }).querySelector(".viewer-legend-title")?.textContent).toBe(
        "Displacement magnitude (mm)",
      ),
    );
    expect(settings().getByLabelText("Run results").textContent).toContain("Von Mises stress, max");
    expect(prompt()).toBeNull();
    expect(sent(fetchMock).filter((request) => !VISITOR_PATHS.some((path) => path.test(request)))).toEqual([]);
  });

  it("sends no write from any panel: every field and button of every tree item opens the prompt or reads", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    const rows = tree()
      .getAllByRole("button")
      .map((row) => row.getAttribute("aria-label") ?? row.textContent ?? "")
      .filter((label) => label !== "");
    expect(rows.length).toBeGreaterThan(12);
    const panel = () => screen.getByRole("complementary", { name: "Settings" });
    const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 20)));
    let pressed = 0;
    for (const label of rows) {
      const row = tree().queryByRole("button", { name: label });
      if (row === null) continue;
      fireEvent.click(row);
      closePrompt();
      await settle();
      // Every field gets another value, as a person typing or choosing would. The prompt's
      // closing redraws the panel, so each field is found again by its place.
      for (let i = 0; i < 60; i++) {
        const field = [...panel().querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select, textarea")][i];
        if (field === undefined) break;
        if (field.disabled) continue;
        if (field instanceof HTMLSelectElement) {
          const other = [...field.options].find((option) => option.value !== field.value);
          if (other !== undefined) fireEvent.change(field, { target: { value: other.value } });
        } else if (field.type === "checkbox" || field.type === "radio") {
          fireEvent.click(field);
        } else if (field.type !== "file") {
          fireEvent.change(field, { target: { value: "7" } });
        }
        closePrompt();
        await settle();
      }
      // And every button is pressed, found again the same way.
      for (let i = 0; i < 60; i++) {
        const button = [...panel().querySelectorAll<HTMLButtonElement>("button")][i];
        if (button === undefined) break;
        if (button.disabled) continue;
        pressed += 1;
        await act(async () => {
          fireEvent.click(button);
        });
        closePrompt();
        await settle();
      }
    }
    expect(pressed).toBeGreaterThan(40);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    const writes = sent(fetchMock).filter((request) => !request.startsWith("GET "));
    expect(writes).toEqual([]);
    expect(sent(fetchMock).filter((request) => !VISITOR_PATHS.some((path) => path.test(request)))).toEqual([]);
  }, 120_000);

  it("opens the prompt on an edit, and shows the setup as it was once closed", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    fireEvent.click(treeRow("Steel"));
    fireEvent.change(settings().getByLabelText("Young's modulus"), { target: { value: "1" } });
    const dialog = await screen.findByRole("dialog", { name: "Sign in to copy and run this model" });
    expect(dialog.textContent).toContain("This example is read-only");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep looking" }));
    expect(prompt()).toBeNull();
    expect((settings().getByLabelText("Young's modulus") as HTMLInputElement).value).toBe("200");
    // Adding from the ribbon or a group's panel is an edit too.
    fireEvent.click(treeRow("Supports"));
    fireEvent.click(settings().getByRole("button", { name: "Add a fixed support" }));
    expect(await screen.findByRole("dialog", { name: "Sign in to copy and run this model" })).toBeTruthy();
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
  });

  it("opens the prompt on Generate, from the ribbon", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    fireEvent.click(treeRow("Mesh 1"));
    const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
    fireEvent.click(ribbon.getByRole("button", { name: "Generate" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in to copy and run this model" });
    expect(dialog.textContent).toContain("Generating a mesh needs a copy of this model of your own.");
    closePrompt();
    // The mesh's own button waits, as for an owner, while the mesh is made with its settings.
    expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", true);
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
  });

  it("greys Duplicate on the Tools tab with its reason, for a visitor and a signed-in user alike (M22.7)", async () => {
    for (const signedIn of [false, true]) {
      const fetchMock = serve(visitorRoutes(signedIn));
      await openExample();
      const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
      fireEvent.click(ribbon.getByRole("tab", { name: "Tools" }));
      const duplicate = ribbon.getByRole("button", { name: "Duplicate" });
      expect(duplicate).toHaveProperty("disabled", true);
      expect(duplicate.getAttribute("title")).toBe("An example is not duplicated: Copy to my projects makes a copy of your own.");
      fireEvent.click(duplicate);
      expect(prompt()).toBeNull();
      expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
      cleanup();
      window.history.replaceState(null, "", examplePath(EXAMPLE));
    }
  });

  it("goes to the start page's Examples from the Tools tab's Examples (M22.7)", async () => {
    serve(visitorRoutes());
    await openExample();
    const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
    fireEvent.click(ribbon.getByRole("tab", { name: "Tools" }));
    const examples = ribbon.getByRole("button", { name: "Examples" });
    expect(examples).toHaveProperty("disabled", false);
    fireEvent.click(examples);
    await waitFor(() => expect(window.location.pathname).toBe("/app"));
  });

  it("opens the prompt on Run, from the ribbon and the solver's panel", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    fireEvent.click(treeRow("Solver"));
    fireEvent.click(settings().getByRole("button", { name: /^Run( again)?$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in to copy and run this model" });
    expect(dialog.textContent).toContain("Running this model needs a copy of it of your own.");
    closePrompt();
    const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
    fireEvent.click(ribbon.getByRole("button", { name: "Run" }));
    expect(await screen.findByRole("dialog", { name: "Sign in to copy and run this model" })).toBeTruthy();
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
  });

  it("opens the prompt on Copy, and Sign in leads to the sign-in form and back", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    fireEvent.click(banner().getByRole("button", { name: "Copy to my projects" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in to copy and run this model" });
    expect(dialog.textContent).toContain("A copy is a private project of your own");
    // Escape closes it as Keep looking does.
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(prompt()).toBeNull();
    fireEvent.click(banner().getByRole("button", { name: "Copy to my projects" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByLabelText("Login")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the example" }));
    expect(await screen.findByText("Example, read-only")).toBeTruthy();
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
  });

  it("keeps the mode and the unit system chosen in the page", async () => {
    const fetchMock = serve(visitorRoutes());
    await openExample();
    fireEvent.click(treeRow("Solver"));
    // The switch is in the title bar since M25.8: a visitor, who has no user menu, has it beside Sign in.
    expect(settings().queryByRole("radio", { name: "Simple" })).toBeNull();
    fireEvent.click(banner().getByRole("button", { name: "Interface mode" }));
    const modes = within(screen.getByRole("menu", { name: "Interface mode" }));
    expect(modes.getByText("On this page only")).toBeTruthy();
    fireEvent.click(modes.getByRole("menuitemradio", { name: "Simple, on this page only" }));
    fireEvent.click(banner().getByRole("button", { name: "Interface mode" }));
    expect(
      within(screen.getByRole("menu", { name: "Interface mode" })).getByRole("menuitemradio", { name: "Simple, on this page only" }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.keyDown(screen.getByRole("menu", { name: "Interface mode" }), { key: "Escape" });
    fireEvent.change(screen.getByRole("combobox", { name: "Unit system" }), { target: { value: "si" } });
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Unit system" }) as HTMLSelectElement).value).toBe("si"));
    expect(prompt()).toBeNull();
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
  });

  it("tells a signed-in user the example is read-only, and offers the copy instead of sign-in", async () => {
    const fetchMock = serve(visitorRoutes(true));
    await openExample();
    expect(await banner().findByRole("button", { name: "User menu" })).toBeTruthy();
    expect(banner().queryByRole("button", { name: "Sign in" })).toBeNull();
    fireEvent.click(treeRow("Solver"));
    fireEvent.click(settings().getByRole("button", { name: /^Run( again)?$/ }));
    const dialog = await screen.findByRole("dialog", { name: "This example is read-only" });
    expect(within(dialog).queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(dialog.textContent).toContain("Copy it to your projects to change it and run it.");
    expect(within(dialog).getByRole("button", { name: "Copy to my projects" })).toBeTruthy();
    expect(sent(fetchMock).filter((request) => !request.startsWith("GET "))).toEqual([]);
    // A signed-in user reads the example through its read-only routes too.
    expect(sent(fetchMock).some((request) => request.startsWith("GET /api/simulations"))).toBe(false);
  });

  it("copies the example for a signed-in user and opens the copy on its results, without a job", async () => {
    const fetchMock = serve({ ...visitorRoutes(true), ...copyRoutes() });
    await openExample();
    fireEvent.click(await banner().findByRole("button", { name: "Copy to my projects" }));
    // The copy's own workbench, on the copied run's results as the example's view shows them.
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/u-p1"));
    await waitFor(() => expect(banner().queryByText("Example, read-only")).toBeNull());
    await waitFor(() => expect(banner().getByRole("tab", { name: /^Results/ }).getAttribute("aria-selected")).toBe("true"));
    // The legend's title and unit are two parts since M25.7b; read whole they say the same.
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Legend" }).querySelector(".viewer-legend-title")?.textContent).toBe(
        "Displacement magnitude (mm)",
      ),
    );
    expect(settings().getByLabelText("Run results").textContent).toContain("Von Mises stress, max");
    expect(settings().getByTestId("run-copied").textContent).toBe(
      "Copied from the example “Plate with a hole”. No solver ran for this copy, so it used no solver time.",
    );
    expect(settings().getByTestId("run-solve-time").textContent).toBe("None: the run was copied from an example, not solved.");
    expect(screen.getByRole("region", { name: "Jobs" }).textContent).toContain("No jobs in the last day.");
    // The copy was asked once, of the example shown; nothing was meshed or solved.
    const writes = sent(fetchMock).filter((request) => !request.startsWith("GET "));
    expect(writes.filter((request) => request.includes("/copy"))).toEqual(["POST /api/projects/examples/plate-with-hole/copy"]);
    expect(writes.filter((request) => /\/(runs|mesh|meshes|rerun)(\/|$)/.test(request))).toEqual([]);
    // After the copy the page reads the user's own records, never the example's routes.
    const afterCopy = sent(fetchMock).slice(sent(fetchMock).indexOf("POST /api/projects/examples/plate-with-hole/copy") + 1);
    expect(afterCopy.filter((request) => request.includes("/api/visit/"))).toEqual([]);
    expect(afterCopy).toContain("GET /api/simulations/u-s1/runs");
  });

  it("says why a copy was not made, and offers to try again", async () => {
    const fetchMock = serve({
      ...visitorRoutes(true),
      [`POST ${exampleCopyPath(EXAMPLE)}`]: { status: 403, json: { error: "Your account is not active yet." } },
    });
    await openExample();
    fireEvent.click(await banner().findByRole("button", { name: "Copy to my projects" }));
    const dialog = await screen.findByRole("dialog", { name: "This example is read-only" });
    expect(within(dialog).getByRole("alert").textContent).toBe("The copy was not made. Your account is not active yet.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(sent(fetchMock).filter((request) => request.startsWith("POST "))).toHaveLength(2));
    expect(window.location.pathname).toBe(examplePath(EXAMPLE));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Keep looking" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(banner().getByText("Example, read-only")).toBeTruthy();
  });

  it("asks a visitor to sign in where the server serves no visitors", async () => {
    serve({
      ...visitorRoutes(),
      [visit("project")]: { status: 401, json: { error: "Sign in first." } },
      [visit("geometry")]: { status: 401, json: { error: "Sign in first." } },
      [visit("simulation")]: { status: 401, json: { error: "Sign in first." } },
    });
    render(<App />);
    expect(await screen.findByLabelText("Login")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to the example" })).toBeTruthy();
  });

  it("says plainly when the address names no example", async () => {
    serve({
      ...visitorRoutes(),
      [visit("project")]: { status: 404, json: { error: "There is no example with this id on this site." } },
      [visit("geometry")]: { status: 404, json: { error: "There is no example with this id on this site." } },
      [visit("simulation")]: { status: 404, json: { error: "There is no example with this id on this site." } },
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "This example cannot be opened" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("There is no example with this id on this site.");
  });
});
