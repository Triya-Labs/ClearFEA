// SPDX-License-Identifier: AGPL-3.0-or-later
// The first-run experience (SPEC 13.9, M19.14a, ADR-197): a new user's start page opens on the
// Examples tab with the tutorial marked "start here"; Start here copies it and opens the copy with
// the guided overlay, whose steps open the geometry, the material, the support and the load, the
// simulation control, the user's own run in Results and the report. The overlay shows once: the
// profile records it, and a user who has seen it finds the start page as before.

import type {
  Example,
  GeometryView,
  HomeResponse,
  MeshView,
  ProjectView,
  RunView,
  SimulationSpec,
  SimulationView,
  SolveResult,
} from "@clearfea/spec";
import { loadKinds, supportKinds } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { type FirstRun, opensOnExamples } from "../src/home/HomePage";
import { START_HERE_TEXT } from "../src/home/Library";
import { TUTORIAL_ID } from "../src/home/pictures";
import { FirstRunOverlay } from "../src/workbench/FirstRunOverlay";
import {
  FIRST_RUN_STEPS,
  type FirstRunStep,
  nextStep,
  previousStep,
  stepAfterRun,
  stepCard,
  stepItem,
  stepLoad,
  tourRunOf,
  tourRunState,
} from "../src/workbench/firstRun";
import { readFixture } from "./fixtures";
import { twoFacesFields } from "./resultFiles";
import manifest from "../../../packages/spec/samples/manifest.json";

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
  id: "u-g1",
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
  createdAt: T0,
};

const spec: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "u-g1",
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [
    { id: "material-1", name: "Carbon steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 },
  ],
  supports: [{ id: "fixed", type: "fixed", name: "Fixed end", faces: [3] }],
  loads: [{ id: "pull", type: "pressure", name: "Pull", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
  mesh: { size: { value: 5, unit: "mm" }, order: 2 },
  solver: "pastix",
};

const simulation: SimulationView = { id: "u-s1", name: "Plate with a hole", geometryId: "u-g1", spec, createdAt: T0, updatedAt: T0 };

function project(id: string, name: string, over: Partial<ProjectView> = {}): ProjectView {
  return {
    id,
    name,
    description: null,
    unitSystem: "metric-mm",
    folderId: null,
    deletedAt: null,
    lastOpenedAt: null,
    thumbnailAt: null,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

const copiedProject = project("u-p1", "Plate with a hole");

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
  displacement: { max: { value: 1.2e-4, node: 17, position: [0.1, 0.05, 0.02] } },
  vonMises: { min: { value: 1.5e3, node: 3, position: [0, 0.05, 0] }, max: { value: 1.83e8, node: 40, position: [0, 0, 0] } },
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
  software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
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
  finishedAt: T0,
  rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
  copiedFrom: { exampleId: "plate-with-hole", title: "Plate with a hole" },
};

/** The user's own run, started from the tour. */
function ownRun(status: RunView["status"]): RunView {
  return {
    ...copiedRun,
    id: "u-r2",
    number: 2,
    usage: status === "succeeded" ? { seconds: 9, counted: true } : null,
    status,
    stage: status === "solving" ? "solving" : null,
    result: status === "succeeded" ? result : null,
    finishedAt: status === "solving" ? null : T0,
    copiedFrom: undefined,
  };
}

const reportOptions = {
  sections: ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"],
  views: [],
  titleBlock: { title: "Plate with a hole", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
  unitSystem: "metric-mm",
};

const PLATE: Example = {
  id: "plate-with-hole",
  kind: "example",
  title: "Plate with a hole",
  summary: "A steel plate pulled at one end.",
  analysis: "linear_static",
  fingerprint: "0".repeat(64),
  projectId: "sys-p1",
  simulationId: "sys-s1",
  runId: "sys-r1",
  estimatedSeconds: 31,
  usedSeconds: 8,
  checks: [{ name: "Reaction", expected: "-30 kN", found: "-30 kN", error: "+0.00 %", tolerance: "1 %", ok: true }],
  loadedAt: T0,
  lastFailure: null,
};
const SHAFT: Example = { ...PLATE, id: "stepped-shaft", title: "Stepped shaft", projectId: "sys-p2" };

const alice = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };

function profile(firstRunSeenAt: string | null) {
  return {
    id: "a",
    login: "alice",
    name: "Alice (test user)",
    email: null,
    picture: null,
    defaultUnitSystem: "metric-mm",
    titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
    interfaceMode: "advanced",
    firstRunSeenAt,
    signIn: "password",
    createdAt: T0,
  };
}

/** A new user's home: the first project made for them, never opened. */
const newHome: HomeResponse = { folders: [], projects: [project("p1", "My first project")], trashRetentionDays: 30 };

type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer; text?: string };
type Route = Reply | (() => Reply);

function routes(over: Record<string, Route> = {}): Record<string, Route> {
  return {
    "GET /api/health": { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": { status: 200, json: { user: alice } },
    "GET /api/profile": { status: 200, json: { profile: profile(null) } },
    "PATCH /api/profile": { status: 200, json: { profile: profile(T0) } },
    "GET /api/projects": { status: 200, json: newHome },
    "GET /api/examples": { status: 200, json: { examples: [SHAFT, PLATE] } },
    "GET /api/usage": { status: 200, json: { usedTodaySeconds: 0, since: T0, quota: null } },
    "GET /api/usage/jobs": { status: 200, json: { usage: { usedSeconds: 0, jobs: [] } } },
    "GET /api/storage": { status: 200, json: { storage: { usedBytes: 0, trashBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] } } },
    "POST /api/projects/examples/plate-with-hole/copy": { status: 201, json: { project: copiedProject, simulationId: "u-s1", runId: "u-r1" } },
    "GET /api/projects/u-p1": { status: 200, json: { project: copiedProject } },
    "POST /api/projects/u-p1/opened": { status: 200, json: { project: copiedProject } },
    "GET /api/projects/u-p1/jobs": { status: 200, json: { jobs: [] } },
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
    "GET /api/simulations/u-s1/runs": { status: 200, json: { runs: [copiedRun] } },
    "GET /api/meshes/u-m1/display": { status: 200, bytes: display },
    "GET /api/runs/u-r1": { status: 200, json: { run: copiedRun } },
    "GET /api/runs/u-r1/surface": { status: 200, bytes: display },
    "GET /api/runs/u-r1/fields": { status: 200, bytes: twoFacesFields() },
    "GET /api/runs/u-r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
    "GET /api/runs/u-r1/report": { status: 200, json: { report: null } },
    "GET /api/runs/u-r1/figures": { status: 200, json: { figures: [] } },
    "GET /api/runs/u-r1/share": { status: 200, json: { share: null } },
    "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
    "GET /api/runs/u-r2/surface": { status: 200, bytes: display },
    "GET /api/runs/u-r2/fields": { status: 200, bytes: twoFacesFields() },
    "GET /api/runs/u-r2/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
    "GET /api/runs/u-r2/report": { status: 200, json: { report: null } },
    "GET /api/runs/u-r2/figures": { status: 200, json: { figures: [] } },
    "GET /api/runs/u-r2/share": { status: 200, json: { share: null } },
    ...over,
  };
}

/** Answers fetch by "METHOD /path?query"; anything else answers 404. */
function serve(listed: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const route = listed[key];
    const reply = (typeof route === "function" ? route() : route) ?? { status: 404, json: { error: `Not served in this test: ${key}` } };
    const body = reply.bytes ?? reply.text ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
    return new Response(body, { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sent(fetchMock: ReturnType<typeof serve>): string[] {
  return fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? "GET"} ${String(input)}`);
}

/** The requests that would change something on the server and name a run or a report. */
function runOrReportWrites(fetchMock: ReturnType<typeof serve>): string[] {
  return sent(fetchMock).filter((request) => !request.startsWith("GET ") && /\/runs|\/report/.test(request));
}

function bodiesOf(fetchMock: ReturnType<typeof serve>, key: string): unknown[] {
  return fetchMock.mock.calls
    .filter(([input, init]) => `${init?.method ?? "GET"} ${String(input)}` === key)
    .map(([, init]) => (init?.body === undefined ? undefined : JSON.parse(String(init.body))));
}

const startTabs = () => within(screen.getByRole("tablist", { name: "Start page" }));
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const banner = () => within(screen.getByRole("banner"));
const overlay = () => within(screen.getByRole("dialog", { name: "Your first run" }));
const tree = () => within(screen.getByRole("navigation", { name: "Simulation tree" }));
const treeRow = (label: string) => tree().getByRole("button", { name: new RegExp(`^${label},`) });
const workspace = (name: string) => banner().getByRole("tab", { name: new RegExp(`^${name}`) });

beforeEach(() => {
  window.history.replaceState(null, "", "/app");
  forgetCapabilities();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the tour's steps", () => {
  it("are SPEC 13.9's six, in its order, and the tutorial is the manifest's plate with a hole", () => {
    expect(FIRST_RUN_STEPS).toEqual(["geometry", "material", "setup", "run", "result", "report"]);
    expect(TUTORIAL_ID).toBe("plate-with-hole");
    expect(TUTORIAL_ID).toBe(manifest.examples[0]?.id);
    expect(nextStep("geometry")).toBe("material");
    expect(nextStep("report")).toBeNull();
    expect(previousStep("geometry")).toBeNull();
    expect(previousStep("report")).toBe("result");
  });

  it("each opens the tree item it talks about", () => {
    const opened = FIRST_RUN_STEPS.map((step) => stepItem(step, spec));
    expect(opened).toEqual(["geometry", "material-1", "fixed", "control", "run", "report"]);
    expect(stepLoad(spec)).toBe("pull");
    // A setup without the item opens its group, and no load to show.
    const bare = { ...spec, materials: [], supports: [], loads: [] };
    expect(stepItem("material", bare)).toBe("materials");
    expect(stepItem("setup", bare)).toBe("supports");
    expect(stepLoad(bare)).toBeNull();
  });

  it("holds the Run step until a run is started, and the result's until it has finished", () => {
    const steps: FirstRunStep[] = ["geometry", "material", "setup", "report"];
    for (const step of steps) expect(stepCard(step, "none").waiting, step).toBeNull();
    expect(stepCard("run", "none").waiting).toBe("Press Run again on the right to go on.");
    expect(stepCard("run", "solving").waiting).toBeNull();
    expect(stepCard("result", "solving").waiting).toBe("The result opens when the run has finished.");
    expect(stepCard("result", "succeeded").waiting).toBeNull();
    expect(stepCard("result", "succeeded").text).toContain("three times");
    // A run that ended without results lets the user go on to the report all the same.
    expect(stepCard("result", "ended").waiting).toBeNull();
    expect(stepCard("result", "ended").text).toContain("ended without results");
  });

  it("leaves the Run step by itself once a run is started, and no other step", () => {
    expect(stepAfterRun("run", null, null)).toBe("run");
    expect(stepAfterRun("run", "r2", null)).toBe("result");
    expect(stepAfterRun("setup", "r2", null)).toBe("setup");
    expect(stepAfterRun("report", "r2", null)).toBe("report");
    // Back from the result to the Run step stays there for the same run; a new run moves on.
    expect(stepAfterRun("run", "r2", "r2")).toBe("run");
    expect(stepAfterRun("run", "r3", "r2")).toBe("result");
  });

  it("follows the run started during the tour, never the copied one", () => {
    const before = new Set(["u-r1"]);
    expect(tourRunOf([copiedRun], before)).toBeNull();
    expect(tourRunOf([ownRun("solving"), copiedRun], before)?.id).toBe("u-r2");
    expect(tourRunState(null)).toBe("none");
    expect(tourRunState(ownRun("solving"))).toBe("solving");
    expect(tourRunState(ownRun("succeeded"))).toBe("succeeded");
    expect(tourRunState(ownRun("failed"))).toBe("ended");
    expect(tourRunState(ownRun("cancelled"))).toBe("ended");
  });

  it("are written without a verdict or a money word", () => {
    const words = FIRST_RUN_STEPS.flatMap((step) =>
      (["none", "solving", "succeeded", "ended"] as const).map((run) => `${stepCard(step, run).title} ${stepCard(step, run).text}`),
    ).join(" ");
    expect(words).not.toMatch(/\b(pass|fail|compliant|credits?|wallet|balance|cost|price|rate|charge)\b/i);
  });
});

describe("the tour's card", () => {
  it("moves with Back and Next, holds Next while a step waits, and ends with Done or Close", () => {
    const onStep = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(<FirstRunOverlay step="geometry" card={stepCard("geometry", "none")} onStep={onStep} onClose={onClose} />);
    const card = overlay();
    expect(card.getByText("Your first run · step 1 of 6")).toBeTruthy();
    expect(card.getByRole("heading", { name: "Look at the geometry" })).toBeTruthy();
    expect(card.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(card.getByRole("button", { name: "Next" }));
    expect(onStep).toHaveBeenLastCalledWith("material");

    rerender(<FirstRunOverlay step="run" card={stepCard("run", "none")} onStep={onStep} onClose={onClose} />);
    expect(overlay().getByText("Your first run · step 4 of 6")).toBeTruthy();
    expect((overlay().getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    expect(overlay().getByRole("status").textContent).toBe("Press Run again on the right to go on.");
    fireEvent.click(overlay().getByRole("button", { name: "Back" }));
    expect(onStep).toHaveBeenLastCalledWith("setup");

    rerender(<FirstRunOverlay step="report" card={stepCard("report", "succeeded")} onStep={onStep} onClose={onClose} />);
    expect(overlay().queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(overlay().getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(overlay().getByRole("button", { name: "Close the tour" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("offers the load on the setup step", () => {
    const onShowLoad = vi.fn();
    render(<FirstRunOverlay step="setup" card={stepCard("setup", "none")} onStep={vi.fn()} onShowLoad={onShowLoad} onClose={vi.fn()} />);
    fireEvent.click(overlay().getByRole("button", { name: "Show the load" }));
    expect(onShowLoad).toHaveBeenCalledTimes(1);
  });
});

describe("who is a new user", () => {
  it("is one who has not seen the overlay and has never opened a project, on a server holding the tutorial", () => {
    const opened: HomeResponse = { ...newHome, projects: [project("p1", "My first project", { lastOpenedAt: T0 })] };
    const cases: [FirstRun, HomeResponse, boolean, boolean][] = [
      ["pending", newHome, true, true],
      ["pending", newHome, false, false],
      ["pending", opened, true, false],
      ["seen", newHome, true, false],
      ["unknown", newHome, true, false],
    ];
    for (const [firstRun, home, held, expected] of cases)
      expect(opensOnExamples(firstRun, home, held), `${firstRun} ${held}`).toBe(expected);
  });
});

describe("the start page of a new user", () => {
  it("opens on the Examples tab with the tutorial marked start here, and every other example as before", async () => {
    serve(routes());
    render(<App />);
    await waitFor(() => expect(startTabs().getByRole("tab", { name: "Examples" }).getAttribute("aria-selected")).toBe("true"));
    const grid = within(await screen.findByRole("list", { name: "Examples, as a grid" }));
    const plate = grid.getByRole("button", { name: /^Plate with a hole/ });
    expect(plate.textContent).toContain("Start here");
    const mark = within(screen.getByRole("region", { name: "Start here" }));
    expect(mark.getByText(START_HERE_TEXT)).toBeTruthy();
    expect(mark.getByRole("button", { name: "Start here" })).toBeTruthy();
    expect(mark.getByRole("button", { name: "No, thanks" })).toBeTruthy();
    // The tutorial comes first, marked; the other examples carry no mark.
    expect(grid.getAllByRole("button", { name: /^(Plate|Stepped)/ }).map((b) => b.querySelector(".home-card-name")?.textContent)).toEqual([
      "Plate with a holeStart here",
      "Stepped shaft",
    ]);
    // Opening the tutorial's card itself is read-only, as every other open of an example (13.4).
    fireEvent.doubleClick(plate);
    await waitFor(() => expect(window.location.pathname).toBe("/app/s/plate-with-hole"));
  });

  it("opens on the Projects tab, without a mark, once the user has seen the overlay", async () => {
    serve(routes({ "GET /api/profile": { status: 200, json: { profile: profile(T0) } } }));
    render(<App />);
    await screen.findByText("My first project");
    expect(startTabs().getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(startTabs().getByRole("tab", { name: "Examples" }));
    await screen.findByRole("list", { name: "Examples, as a grid" });
    expect(screen.queryByRole("region", { name: "Start here" })).toBeNull();
    expect(screen.queryByText("Start here")).toBeNull();
  });

  it("opens on the Projects tab on a server that holds no examples", async () => {
    serve(routes({ "GET /api/examples": { status: 200, json: { examples: [] } } }));
    render(<App />);
    await screen.findByText("My first project");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(startTabs().getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
  });

  it("opens on the Projects tab for a user who has opened a project, and keeps the mark on Examples", async () => {
    const opened: HomeResponse = { ...newHome, projects: [project("p1", "My first project", { lastOpenedAt: T0 })] };
    serve(routes({ "GET /api/projects": { status: 200, json: opened } }));
    render(<App />);
    await screen.findByText("My first project");
    expect(startTabs().getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(startTabs().getByRole("tab", { name: "Examples" }));
    expect(await screen.findByRole("region", { name: "Start here" })).toBeTruthy();
  });

  it("takes the mark away for good on No, thanks", async () => {
    const fetchMock = serve(routes());
    render(<App />);
    fireEvent.click(within(await screen.findByRole("region", { name: "Start here" })).getByRole("button", { name: "No, thanks" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Start here" })).toBeNull());
    expect(bodiesOf(fetchMock, "PATCH /api/profile")).toEqual([{ firstRunSeen: true }]);
    expect(sent(fetchMock).some((request) => request.includes("/copy"))).toBe(false);
  });

  it("says why the copy was not made, and keeps the mark", async () => {
    const fetchMock = serve(
      routes({ "POST /api/projects/examples/plate-with-hole/copy": { status: 403, json: { error: "Your account is not active yet." } } }),
    );
    render(<App />);
    const mark = within(await screen.findByRole("region", { name: "Start here" }));
    fireEvent.click(mark.getByRole("button", { name: "Start here" }));
    expect((await mark.findByRole("alert")).textContent).toBe("The copy was not made. Your account is not active yet.");
    expect(window.location.pathname).toBe("/app");
    expect(bodiesOf(fetchMock, "PATCH /api/profile")).toEqual([]);
  });
});

describe("the guided overlay", () => {
  /** Start here on a new user's start page, up to the copy's workbench with the overlay's first step. */
  async function startTour(over: Record<string, Route> = {}) {
    const fetchMock = serve(routes(over));
    render(<App />);
    fireEvent.click(within(await screen.findByRole("region", { name: "Start here" })).getByRole("button", { name: "Start here" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/u-p1"));
    await screen.findByRole("dialog", { name: "Your first run" });
    return fetchMock;
  }

  it("copies the tutorial, records that the overlay was shown, and opens the copy on its geometry", async () => {
    const fetchMock = await startTour();
    expect(sent(fetchMock).filter((request) => request.includes("/copy"))).toEqual(["POST /api/projects/examples/plate-with-hole/copy"]);
    expect(bodiesOf(fetchMock, "PATCH /api/profile")).toEqual([{ firstRunSeen: true }]);
    expect(overlay().getByRole("heading", { name: "Look at the geometry" })).toBeTruthy();
    // On the geometry in Prepare, not on the copied run's results.
    await waitFor(() => expect(workspace("Prepare").getAttribute("aria-selected")).toBe("true"));
    expect(treeRow("plate-with-hole.step").getAttribute("aria-current")).toBe("true");
  });

  it("opens the material, then the support and the load, then the simulation control", async () => {
    const fetchMock = await startTour();
    fireEvent.click(overlay().getByRole("button", { name: "Next" }));
    expect(overlay().getByRole("heading", { name: "Check the material" })).toBeTruthy();
    await waitFor(() => expect(settings().getByRole("region", { name: "Material" })).toBeTruthy());
    expect(settings().getByDisplayValue("Carbon steel")).toBeTruthy();
    await waitFor(() => expect(workspace("Model").getAttribute("aria-selected")).toBe("true"));

    fireEvent.click(overlay().getByRole("button", { name: "Next" }));
    expect(overlay().getByRole("heading", { name: "See the support and the load" })).toBeTruthy();
    await waitFor(() => expect(settings().getByRole("region", { name: supportKinds.fixed })).toBeTruthy());
    expect(settings().getByDisplayValue("Fixed end")).toBeTruthy();
    fireEvent.click(overlay().getByRole("button", { name: "Show the load" }));
    await waitFor(() => expect(settings().getByRole("region", { name: loadKinds.pressure })).toBeTruthy());
    expect(settings().getByDisplayValue("Pull")).toBeTruthy();

    fireEvent.click(overlay().getByRole("button", { name: "Next" }));
    expect(overlay().getByRole("heading", { name: "Press Run again" })).toBeTruthy();
    await waitFor(() => expect(workspace("Solve").getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByRole("region", { name: "Solver" })).toBeTruthy();
    expect((overlay().getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    // Back goes back, and opens that step's item again.
    fireEvent.click(overlay().getByRole("button", { name: "Back" }));
    await waitFor(() => expect(settings().getByDisplayValue("Fixed end")).toBeTruthy());
    // Stepping through the tour starts no run and makes no report on its own.
    expect(runOrReportWrites(fetchMock)).toEqual([]);
  });

  it("follows the user's own run to its result in Results, then opens the report, and Done ends it", async () => {
    let followed = ownRun("solving");
    const fetchMock = await startTour({
      "POST /api/simulations/u-s1/runs": { status: 201, json: { run: ownRun("solving") } },
      "GET /api/runs/u-r2": () => ({ status: 200, json: { run: followed } }),
    });
    for (let i = 0; i < 3; i += 1) fireEvent.click(overlay().getByRole("button", { name: "Next" }));
    const control = within(screen.getByRole("region", { name: "Solver" }));
    fireEvent.click(control.getByRole("button", { name: /^Run( again)?$/ }));
    // Pressing Run moves the tour to the result, which waits for the run.
    await waitFor(() => expect(overlay().getByRole("heading", { name: "Read the result" })).toBeTruthy());
    expect(overlay().getByRole("status").textContent).toBe("The result opens when the run has finished.");
    expect((overlay().getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    expect(bodiesOf(fetchMock, "POST /api/simulations/u-s1/runs")).toHaveLength(1);

    // The run finishes: its own result opens in Results, and the tour may go on.
    followed = ownRun("succeeded");
    await waitFor(() => expect(workspace("Results").getAttribute("aria-selected")).toBe("true"), { timeout: 5000 });
    await waitFor(() => expect((overlay().getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(false));
    expect(overlay().getByText(/highest at the sides of the hole/)).toBeTruthy();
    expect(treeRow("Run 2").getAttribute("aria-current")).toBe("true");

    // Back from the result stays on the Run step for the run already made; Next returns.
    fireEvent.click(overlay().getByRole("button", { name: "Back" }));
    expect(overlay().getByRole("heading", { name: "Press Run again" })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(overlay().getByRole("heading", { name: "Press Run again" })).toBeTruthy();
    fireEvent.click(overlay().getByRole("button", { name: "Next" }));
    expect(overlay().getByRole("heading", { name: "Read the result" })).toBeTruthy();

    fireEvent.click(overlay().getByRole("button", { name: "Next" }));
    expect(overlay().getByRole("heading", { name: "Make the report" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("region", { name: "Report" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Make the report" })).toBeTruthy();
    fireEvent.click(overlay().getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Your first run" })).toBeNull();
    // The overlay was recorded once, when it began; the one run is the user's, and no report was made.
    expect(bodiesOf(fetchMock, "PATCH /api/profile")).toEqual([{ firstRunSeen: true }]);
    expect(runOrReportWrites(fetchMock)).toEqual(["POST /api/simulations/u-s1/runs"]);
  }, 15_000);

  it("shows once: Close ends it, and the copy opens again without it", async () => {
    await startTour();
    fireEvent.click(overlay().getByRole("button", { name: "Close the tour" }));
    expect(screen.queryByRole("dialog", { name: "Your first run" })).toBeNull();
    // Home and back to the copy: no overlay, and no mark on the start page.
    fireEvent.click(banner().getByRole("button", { name: "Projects" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app"));
    fireEvent.click(await startTabs().findByRole("tab", { name: "Examples" }));
    await screen.findByRole("list", { name: "Examples, as a grid" });
    expect(screen.queryByRole("region", { name: "Start here" })).toBeNull();
  });
});
