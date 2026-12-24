// SPDX-License-Identifier: AGPL-3.0-or-later
// The setup flow in the whole app (M1.5): start a simulation on a ready geometry, add a
// material, a fixed support and a pressure from the tree, and see each edit saved.

import { ToastProvider } from "../src/ui/Toasts";
import {
  type CoordinateSystem,
  type GeometryView,
  type IsotropicMaterial,
  type MeshQuality,
  type MeshView,
  type ProjectJob,
  estimatorTable,
  FREQUENCY_RANGE_NOT_COVERED,
  ITERATIVE_ACCURACY_NOTE,
  materialLibrary,
  largestModel,
  solidBlock,
  solverLimitProblem,
  type ProjectView,
  type RunEstimate,
  type RunKind,
  type RunProgress,
  type RunView,
  runChecks,
  scaleSetup,
  sizingParams,
  type SimulationSpec,
  type SimulationView,
  type Solver,
  type SolveResult,
  withFingerprints,
  wordsFingerprint,
} from "@clearfea/spec";
import { helpText, rowLines, rowValue, tableColumns, tableRow, tile } from "./rows";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { App } from "../src/App";
import { ROADMAP_PLANNED_URL } from "../src/landing/content";
import { resultUnits } from "../src/setup/displayUnits";
import { forgetKeywordReads } from "../src/setup/KeywordStrip";
import { failureText } from "../src/setup/RunPanel";
import { RunsPanel } from "../src/setup/RunsPanel";
import { MODAL_NO_STRESS } from "../src/viewer/classificationLines";
import type { ModelViewEvents } from "../src/viewer/ModelView";
import { boredFaces, encodeDisplay } from "./displayFile";
import { readFixture } from "./fixtures";
import { encodeFields, twoFacesFields } from "./resultFiles";

// jsdom has no WebGL: a stand-in scene lets the test pick faces and see the selection.
const scene = vi.hoisted(() => ({
  events: [] as ModelViewEvents[],
  selections: [] as number[][],
  edges: [] as string[],
  // Each setEdges call (M2.8): the geometry edge tags drawn, or null for none.
  geometryEdges: [] as (number[] | null)[],
  edgeSelections: [] as number[][],
  // Each setPickMode call (M19.11a), the body selections and the vertices drawn.
  modes: [] as string[],
  bodySelections: [] as number[][],
  vertices: [] as (number[] | null)[],
  // Each setFaceColours call's selected faces drawn in a colour of their own (M20.13b).
  selectedColours: [] as [number, string][][],
  // Each setArrows call (M16.1): the directions drawn.
  arrows: [] as number[][][],
  // Each setHiddenFaces call (M19.11d): the faces hidden.
  hidden: [] as number[][],
  // Each setSeeThroughFaces call (M22.8): the faces drawn see-through.
  seeThrough: [] as number[][],
  // Each setSymbols call (M22.22): the supports and loads drawn, and those brought forward.
  symbols: [] as { items: string[]; open: string[] | null }[],
  // Each setDisplayStyle call (M22.8): the render mode the rest is drawn in.
  styles: [] as string[],
  // Each setMarkers call: the kind and the point of each marker. Each lookAt call (M22.38).
  markers: [] as [string, number[]][][],
  looks: [] as number[],
}));

vi.mock("../src/viewer/ModelView", () => ({
  ModelView: class {
    constructor(_host: HTMLElement, events: ModelViewEvents) {
      scene.events.push(events);
    }
    setMesh(_mesh: unknown, edges = "outlines") {
      scene.edges.push(edges);
    }
    setSplitPlane() {}
    setSelection(tags: ReadonlySet<number>) {
      scene.selections.push([...tags].sort((a, b) => a - b));
    }
    setEdges(edges: { tag: number }[] | null) {
      scene.geometryEdges.push(edges === null ? null : edges.map((e) => e.tag));
    }
    setEdgeSelection(tags: ReadonlySet<number>) {
      scene.edgeSelections.push([...tags].sort((a, b) => a - b));
    }
    setPickMode(mode: string) {
      scene.modes.push(mode);
    }
    setBodies() {}
    setBodySelection(tags: ReadonlySet<number>) {
      scene.bodySelections.push([...tags].sort((a, b) => a - b));
    }
    setVertices(vertices: { tag: number }[] | null) {
      scene.vertices.push(vertices === null ? null : vertices.map((v) => v.tag));
    }
    setVertexSelection() {}
    setMeasureLine() {}
    setFaceColours(_colours: unknown, selected: ReadonlyMap<number, string> = new Map()) {
      scene.selectedColours.push([...selected]);
    }
    setBoxSelect() {}
    cancelBox() {
      return false;
    }
    showHover() {}
    setMarkers(markers: readonly { kind: string; position?: readonly number[] }[]) {
      scene.markers.push(markers.map((m) => [m.kind, [...(m.position ?? [])]]));
    }
    lookAt(_centre: unknown, radius: number) {
      scene.looks.push(radius);
    }
    setPathLine() {}
    setClassificationLines() {}
    setPointPicking() {}
    setArrows(arrows: { direction: number[] }[]) {
      scene.arrows.push(arrows.map((a) => a.direction));
    }
    setBands() {}
    setBandColours() {}
    setOverlays() {}
    setCut() {}
    setSwing() {}
    setHiddenFaces(tags: ReadonlySet<number>) {
      scene.hidden.push([...tags].sort((a, b) => a - b));
    }
    setSymbols(items: readonly { id: string }[], open: ReadonlySet<string> | null) {
      scene.symbols.push({ items: items.map((item) => item.id), open: open === null ? null : [...open] });
    }
    setSeeThroughFaces(tags: ReadonlySet<number>) {
      scene.seeThrough.push([...tags].sort((a, b) => a - b));
    }
    cameraView() {
      return { position: [1, 1, 1], target: [0, 0, 0] };
    }
    setCamera() {}
    resetView() {}
    fitView() {}
    refitIfUntouched() {}
    cardsChanged() {}
    setDisplayStyle(style: string) {
      scene.styles.push(style);
    }
    onCamera() {
      return () => {};
    }
    dispose() {}
  },
}));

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
  edges: [5, 6].map((tag) => ({
    tag,
    length: 0.1,
    bbox: [0, 0, 0, 0.1, 0, 0],
    faces: [3, 7],
    points: [0, 0, 0, 0.1, 0, 0],
  })),
};

function geometry(overrides: Partial<GeometryView> = {}): GeometryView {
  return {
    id: "g1",
    name: "bracket.step",
    sizeBytes: 1000,
    status: "ready",
    problem: null,
    declaredUnit: "SI_UNIT(.MILLI.,.METRE.)",
    detectedUnit: "mm",
    unitProblem: null,
    readingFactor: 0.001,
    scaling: 1,
    confirmedUnit: "mm",
    unitLocked: false,
    bodyCount: 1,
    faceCount: 2,
    size: 0.1136,
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    createdAt: "2026-10-14T12:00:00.000Z",
    ...overrides,
  };
}

const emptySpec: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "g1",
  bodies: [{ tag: 1, material: null }],
  materials: [],
  supports: [],
  loads: [],
  mesh: { size: null },
};

function simulation(spec: SimulationSpec = emptySpec): SimulationView {
  return {
    id: "s1",
    name: "Static structural",
    geometryId: "g1",
    spec,
    createdAt: "2026-10-15T12:00:00.000Z",
    updatedAt: "2026-10-15T12:00:00.000Z",
  };
}

type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer };
type Route = Reply | ((init?: RequestInit) => Reply | Promise<Reply>);

/** Answers fetch calls by "METHOD /path"; anything not listed is a test error. */
function serve(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const route = routes[key];
    if (route === undefined) throw new Error(`Unexpected request ${key}`);
    const reply = typeof route === "function" ? await route(init) : route;
    const body = reply.bytes ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
    return new Response(body, { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const GiB = 2 ** 30;

/** About how many degrees of freedom of a solid block a solver holds, as the Solver row's ? mark says it (M24.34). */
const blockDofs = (solver: Solver, kind: RunKind = { analysis: "linear_static" }) =>
  largestModel(solidBlock(solver, 2, kind), solver, kind, { memoryBytes: estimatorTable.limitMemoryBytes }).dofs.toLocaleString("en-US");

/** An estimate for the test mesh's 7,108 nodes, in the API's shape. */
const ESTIMATE: RunEstimate = {
  estimator: 1,
  nodes: 7108,
  memoryBytes: 95 * 2 ** 20,
  seconds: 3,
  extrapolated: false,
  sizes: [
    { size: "small", cores: 2, memoryBytes: 8 * GiB, fits: true },
    { size: "medium", cores: 4, memoryBytes: 16 * GiB, fits: true },
  ],
  recommended: "small",
};

/**
 * The open project, /app/p/p1 (M14.3). Its thumbnail is newer than the test geometry, so the
 * workbench does not draw another.
 */
function project(over: Partial<ProjectView> = {}): ProjectView {
  return {
    id: "p1",
    name: "My project",
    description: null,
    unitSystem: "metric-mm",
    folderId: null,
    deletedAt: null,
    lastOpenedAt: "2026-10-20T08:00:00.000Z",
    thumbnailAt: "2026-10-20T08:00:00.000Z",
    createdAt: "2026-10-14T12:00:00.000Z",
    updatedAt: "2026-10-14T12:00:00.000Z",
    ...over,
  };
}

/** The routes of a signed-in user with one ready geometry and the given simulations. */
function routes(simulations: SimulationView[], extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    "GET /api/health": { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": { status: 200, json: { user: { id: "a", login: "alice", name: "Alice", admin: false, standing: "active" } } },
    "GET /api/jobs": { status: 200, json: { jobs: [] } },
    "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry()] } },
    "GET /api/geometries/g1/display": { status: 200, bytes: display },
    "GET /api/geometries/g1/topology": { status: 200, json: topology },
    "GET /api/simulations?projectId=p1": { status: 200, json: { simulations } },
    ...(simulations[0] && { "GET /api/simulations/s1": { status: 200, json: { simulation: simulations[0] } } }),
    "GET /api/projects/p1/jobs": { status: 200, json: { jobs: [] } },
    "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: null }] } },
    "GET /api/simulations/s1/runs": { status: 200, json: { runs: [] } },
    "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": { status: 200, json: { estimate: ESTIMATE } },
    "GET /api/projects/p1": { status: 200, json: { project: project() } },
    "POST /api/projects/p1/opened": { status: 200, json: { project: project() } },
    "GET /api/materials": { status: 200, json: { library: materialLibrary.materials, custom: [] } },
    ...extra,
  };
}

/** Records every spec the app saves and answers as the API would. */
function saves() {
  const sent: SimulationSpec[] = [];
  const route = (init?: RequestInit): Reply => {
    const spec = JSON.parse(String(init?.body)) as SimulationSpec;
    sent.push(spec);
    return { status: 200, json: { simulation: simulation(spec) } };
  };
  return { sent, route };
}

const tree = () => within(screen.getByRole("navigation", { name: "Simulation tree" }));
// The save state and the unit system sit in the header since the UI redesign (ADR-094).
const header = () => within(screen.getByRole("banner"));
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const pane = () => screen.getByRole("complementary", { name: "Settings" });

// The Simple/Advanced switch is in the title bar's user menu since M25.8 (ADR-348 item 8): the
// person's own mode and, while a simulation is open, that simulation's. These open the menu,
// read or press a choice, and close it again.
function inModeMenu<T>(read: (menu: ReturnType<typeof within>) => T): T {
  if (screen.queryByRole("menu", { name: "User menu" }) === null) fireEvent.click(screen.getByRole("button", { name: "User menu" }));
  const menu = screen.getByRole("menu", { name: "User menu" });
  const value = read(within(menu));
  if (screen.queryByRole("menu", { name: "User menu" }) !== null) fireEvent.keyDown(menu, { key: "Escape" });
  return value;
}
/** The simulation's own choice as the menu marks it: "Use my default (Simple)", or "Advanced, for this simulation only". */
const ownMode = (): string | null =>
  inModeMenu((menu) => {
    const own = menu.queryAllByRole("menuitemradio", { checked: true }).map((item: HTMLElement) => item.getAttribute("aria-label") ?? "");
    return own.find((name: string) => !name.endsWith(", my default")) ?? null;
  });
/** The mode the workbench is drawn in: the simulation's own, else the person's. */
const modeShown = (): string =>
  inModeMenu((menu) => {
    const marked = menu.queryAllByRole("menuitemradio", { checked: true }).map((item: HTMLElement) => item.getAttribute("aria-label") ?? "");
    const own = marked.find((name: string) => name.endsWith(", for this simulation only"));
    return (own ?? marked.find((name: string) => name.endsWith(", my default")) ?? "").split(",")[0] ?? "";
  });
/** Chooses the open simulation's own mode. */
const chooseMode = (name: "Simple" | "Advanced") =>
  inModeMenu((menu) => fireEvent.click(menu.getByRole("menuitemradio", { name: `${name}, for this simulation only` })));

/**
 * A list of the Details grid, by its row's name (M25.5): the choices that were radio buttons
 * (analysis type, where the temperatures come from, what the viewer picks) are lists now.
 */
const list = (label: string) => within(screen.getByRole("complementary", { name: "Settings" })).getByLabelText(label) as HTMLSelectElement;
const chosen = (label: string) => list(label).selectedOptions[0]?.textContent;
function choose(label: string, option: string) {
  const field = list(label);
  const value = [...field.options].find((o) => o.textContent === option)?.value;
  expect(value, `${label} offers ${option}`).toBeDefined();
  fireEvent.change(field, { target: { value } });
}
/** Unfolds a group of the open panel that starts folded (Thermal, Against temperature, Solve). */
function unfold(title: string) {
  const toggle = within(screen.getByRole("complementary", { name: "Settings" })).getByRole("button", { name: new RegExp(`^${title}`) });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

/**
 * The dialog Run opens while Warnings stand (M25.6, ADR-348 item 6): ticks its one box and presses
 * "Accept and run". Returns the dialog for a test that reads it first.
 */
async function acceptAtRun(read?: (dialog: ReturnType<typeof settings>) => void) {
  const dialog = within(await screen.findByRole("dialog", { name: /^Run with \d+ warnings?$/ }));
  read?.(dialog);
  const accept = dialog.getByRole("button", { name: "Accept and run" });
  expect(accept).toHaveProperty("disabled", true);
  fireEvent.click(dialog.getByRole("checkbox"));
  fireEvent.click(accept);
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Run with/ })).toBeNull());
}

/** The words behind the Solver panel's Warnings row's ? mark for the mesh gate, line by line. */
function meshQualityLines(): string[] {
  const hint = settings().getByTestId("mesh-quality-hint");
  return [...hint.children].map((line) => line.textContent ?? "");
}

/**
 * Presses Enter in the open panel, as a user does after typing (M19.12b): in its first field, or
 * on the Save of its unsaved changes when it has no field to type in.
 */
function pressEnter() {
  const panel = screen.getByRole("complementary", { name: "Settings" });
  const field = panel.querySelector<HTMLElement>(
    // A panel of the Details grid is a card (M25.5); the panels not yet moved keep their own class.
    // A field of a form (the geometry's unit, with its own Confirm) and a slider are not the panel's to save (M25.4).
    ':is(.setup-panel, .ui-card) :is(input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]), select):not(form *)',
  );
  if (field !== null) fireEvent.keyDown(field, { key: "Enter" });
  else {
    const save = within(panel).queryByRole("button", { name: "Save" });
    if (save !== null) fireEvent.click(save);
  }
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app/p/p1");
  scene.events.length = 0;
  scene.selections.length = 0;
  scene.edges.length = 0;
  scene.arrows.length = 0;
  scene.hidden.length = 0;
  scene.seeThrough.length = 0;
  scene.symbols.length = 0;
  scene.styles.length = 0;
  scene.markers.length = 0;
  scene.looks.length = 0;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // What the browser keeps of the runs queued in a test (M22.6b) is not the next test's.
  window.localStorage.removeItem("clearfea.notifications.a");
});

describe("setup tree", () => {
  it("starts a setup on a ready geometry and then shows its unit as locked", async () => {
    const fetchMock = serve(
      routes([], {
        "POST /api/simulations": { status: 201, json: { simulation: simulation() } },
        "GET /api/geometries/g1": { status: 200, json: { geometry: geometry({ unitLocked: true }) } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Start setup" }));
    expect(await screen.findByRole("button", { name: "Materials, incomplete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Supports, incomplete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Loads, incomplete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "bracket.step, complete" })).toBeTruthy();
    expect(await screen.findByText(/is locked, because a simulation uses this geometry/)).toBeTruthy();
    const create = fetchMock.mock.calls.find(([url, init]) => init?.method === "POST" && url === "/api/simulations");
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ geometryId: "g1", name: "Static structural" });
    // The setup's first choice opens, in place of the panel that was open (M22.31).
    expect(settings().getByLabelText("Analysis type")).toHaveProperty("value", "linear_static");
  });

  it("opens the analysis type in place of a Prepare panel once the setup is started (M22.31)", async () => {
    serve(routes([], { "POST /api/simulations": { status: 201, json: { simulation: simulation() } } }));
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Ribbon" })).getByRole("button", { name: "Check geometry" }));
    expect(await screen.findByRole("region", { name: "Check geometry" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start setup" }));
    expect(await settings().findByLabelText("Analysis type")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Check geometry" })).toBeNull();
  });

  // The answer to Start setup, given only when the test says so, as a server far away gives it.
  function heldStart(created: SimulationView = simulation()) {
    let answer = () => {};
    const asked = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const route = async (): Promise<Reply> => {
      await asked;
      return { status: 201, json: { simulation: created } };
    };
    return { route, answer: () => answer() };
  }
  const shownWorkspace = () =>
    within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { selected: true }).textContent;
  const toWorkspace = (name: string) =>
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: new RegExp(`^${name}`) }));

  it.each(["Prepare", "Solve"])("leaves a person who pressed %s before the setup was started in that workspace (M22.40)", async (workspace) => {
    const { route, answer } = heldStart();
    serve(routes([], { "POST /api/simulations": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Start setup" }));
    toWorkspace(workspace);
    expect(tree().queryByRole("button", { name: "Materials, incomplete" })).toBeNull();
    answer();
    // The setup opens in the tree, and what the person looks at stays.
    expect(await tree().findByRole("button", { name: "Materials, incomplete" })).toBeTruthy();
    expect(shownWorkspace()).toBe(workspace);
    expect(settings().queryByLabelText("Analysis type")).toBeNull();
    expect(settings().getByRole("region", { name: "Geometry" })).toBeTruthy();
  });

  it("leaves a panel opened before the setup was started open (M22.40)", async () => {
    const { route, answer } = heldStart();
    serve(routes([], { "POST /api/simulations": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Start setup" }));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Ribbon" })).getByRole("button", { name: "Check geometry" }));
    expect(await screen.findByRole("region", { name: "Check geometry" })).toBeTruthy();
    answer();
    expect(await tree().findByRole("button", { name: "Materials, incomplete" })).toBeTruthy();
    expect(shownWorkspace()).toBe("Prepare");
    expect(screen.getByRole("region", { name: "Check geometry" })).toBeTruthy();
    expect(settings().queryByLabelText("Analysis type")).toBeNull();
  });

  it("asks for the unit before setup can start", async () => {
    serve({
      ...routes([]),
      "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ status: "unconfirmed", confirmedUnit: null })] } },
    });
    render(<App />);
    expect(await screen.findByText("Confirm the geometry's length unit to start the setup.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start setup" })).toBeNull();
  });

  it("adds a material, saves its values and marks it complete", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Materials, incomplete" }));
    expect(settings().getByText("Add a material.")).toBeTruthy();
    fireEvent.click(settings().getByRole("button", { name: "Add an empty material" }));
    expect(tree().getByRole("button", { name: "Material 1, incomplete" })).toBeTruthy();
    expect(settings().getByRole("checkbox", { name: "Body 1" })).toHaveProperty("checked", true);

    // The project's system (millimetres, newtons, megapascals) gives the unit offered first.
    expect(settings().getByLabelText("Young's modulus unit")).toHaveProperty("value", "MPa");
    fireEvent.change(settings().getByLabelText("Young's modulus"), { target: { value: "200000" } });
    fireEvent.change(settings().getByLabelText("Poisson's ratio"), { target: { value: "0.3" } });
    expect(await screen.findByRole("button", { name: "Material 1, complete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Materials, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.materials[0]?.poissonsRatio).toBe(0.3));
    expect(sent.at(-1)?.materials).toEqual([
      {
        id: "material-1",
        name: "Material 1",
        model: "isotropic_elastic",
        youngsModulus: { value: 200000, unit: "MPa" },
        poissonsRatio: 0.3,
        density: null,
        thermalExpansion: null,
        yieldStrength: null,
      },
    ]);
    expect(sent.at(-1)?.bodies).toEqual([{ tag: 1, material: "material-1" }]);
    expect(await header().findByLabelText("All changes saved.")).toBeTruthy();
  });

  it("keeps an out-of-range Poisson's ratio out of the spec and says why", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Materials, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add an empty material" }));
    fireEvent.change(settings().getByLabelText("Poisson's ratio"), { target: { value: "0.7" } });
    expect(settings().getByText("Enter a value above -1 and below 0.5.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Young's modulus"), { target: { value: "-5" } });
    expect(settings().getByText("Enter a value greater than 0.")).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    expect(sent.at(-1)?.materials[0]).toMatchObject({ youngsModulus: null, poissonsRatio: null });
  });

  it("adds a library material with its values as published and its source (M2.9)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Materials, incomplete" }));
    const library = within(await settings().findByRole("region", { name: "Material library" }));
    // The library's search finds a material by its designation and takes the first it finds (M22.24).
    expect(library.getAllByRole("option")).toHaveLength(materialLibrary.materials.length);
    fireEvent.change(library.getByRole("combobox", { name: "Search materials" }), { target: { value: "6061" } });
    expect(library.getAllByRole("option").map((o) => o.textContent)).toEqual(["Aluminium alloy 6061"]);
    // Shown in the project's units (MPa), with the value as the source prints it.
    const values = within(library.getByLabelText("Values of Aluminium alloy 6061"));
    expect(values.getByText("68260 MPa (given as 9900 ksi)")).toBeTruthy();
    expect(values.getByText("0.33")).toBeTruthy();
    expect(values.getByText("Not given; enter it for a temperature change.")).toBeTruthy();
    // Ftu of the same column as Fty (M21.10, ADR-275).
    expect(values.getByText("289.6 MPa (given as 42 ksi)")).toBeTruthy();
    expect(values.getByText(/^MIL-HDBK-5G \(1 November 1994\), Table 3\.6\.2\.0\(b1\), page 3-244/)).toBeTruthy();

    fireEvent.click(library.getByRole("button", { name: "Add this material" }));
    expect(await tree().findByRole("button", { name: "Aluminium alloy 6061, complete" })).toBeTruthy();
    const original = materialLibrary.materials.find((m) => m.id === "lib-al-6061");
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.materials).toEqual([{ ...original, id: "material-1" }]));
    expect(sent.at(-1)?.bodies).toEqual([{ tag: 1, material: "material-1" }]);
    expect(settings().getByLabelText("Young's modulus unit")).toHaveProperty("value", "ksi");
    expect(settings().getByText(/^Values from MIL-HDBK-5G/)).toBeTruthy();

    // A changed value no longer matches the source, so the source is dropped; a new name is not a new value.
    fireEvent.change(settings().getByLabelText("Name"), { target: { value: "Bracket 6061" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.materials[0]?.name).toBe("Bracket 6061"));
    expect(sent.at(-1)?.materials[0]?.source).toBe(original?.source);
    fireEvent.change(settings().getByLabelText("Poisson's ratio"), { target: { value: "0.34" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.materials[0]?.poissonsRatio).toBe(0.34));
    expect(sent.at(-1)?.materials[0]).not.toHaveProperty("source");
    expect(settings().queryByText(/^Values from/)).toBeNull();
  });

  it("saves a material to the user's materials, offers it first, and deletes it (M2.9)", async () => {
    const steel: IsotropicMaterial = {
      id: "steel",
      name: "Bracket steel",
      model: "isotropic_elastic",
      youngsModulus: { value: 205, unit: "GPa" },
      poissonsRatio: 0.29,
      density: null,
      thermalExpansion: null,
    };
    const posted: unknown[] = [];
    const fetchMock = serve(
      routes([simulation({ ...emptySpec, materials: [steel], bodies: [{ tag: 1, material: "steel" }] })], {
        "POST /api/materials": (init) => {
          posted.push(JSON.parse(String(init?.body)));
          return { status: 201, json: { material: { ...steel, id: "c1" } } };
        },
        "DELETE /api/materials/c1": { status: 204 },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Bracket steel, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Save to my materials" }));
    expect(await settings().findByText('Saved "Bracket steel" to your materials. You can add it to any simulation.')).toBeTruthy();
    expect(posted).toEqual([{ material: steel }]);

    fireEvent.click(tree().getByRole("button", { name: "Materials, complete" }));
    const library = within(settings().getByRole("region", { name: "Material library" }));
    expect(library.getByRole("option", { selected: true }).textContent).toBe("Bracket steel");
    expect(library.getByRole("group", { name: "Your materials" })).toBeTruthy();
    expect(within(library.getByLabelText("Values of Bracket steel")).getByText("205000 MPa (given as 205 GPa)")).toBeTruthy();
    fireEvent.click(library.getByRole("button", { name: "Delete from your materials" }));
    expect(
      await library.findByText('Deleted "Bracket steel" from your materials. Simulations that use it keep their copy.'),
    ).toBeTruthy();
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/materials/c1" && init?.method === "DELETE")).toBe(true);
    expect(library.queryByRole("group", { name: "Your materials" })).toBeNull();
    // The simulation's own copy stays.
    expect(tree().getByRole("button", { name: "Bracket steel, complete" })).toBeTruthy();
  });

  it("offers saving only once the modulus and Poisson's ratio are entered (M2.9)", async () => {
    const { route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Materials, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add an empty material" }));
    expect(settings().getByRole("button", { name: "Save to my materials" })).toHaveProperty("disabled", true);
    expect(settings().getByText("Enter Young's modulus and Poisson's ratio to save it to your materials.")).toBeTruthy();
  });

  it("lists the bodies of an assembly by part name and assigns each its material (M4.1)", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 0.0001 },
        { tag: 2, faces: [7], volume: 0.0001 },
      ],
      faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
    };
    const steel = { ...materialLibrary.materials[0], id: "steel" } as IsotropicMaterial;
    const aluminium = { ...materialLibrary.materials[1], id: "aluminium" } as IsotropicMaterial;
    const spec: SimulationSpec = {
      ...emptySpec,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: null },
      ],
      materials: [steel, aluminium],
    };
    const { sent, route } = saves();
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "PUT /api/simulations/s1/spec": route,
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Geometry, incomplete" }));
    expect(tree().getByRole("button", { name: "Base plate, complete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Body 2, incomplete" })).toBeTruthy();
    expect(settings().getByText("Pick a material for Body 2.")).toBeTruthy();
    expect(settings().getByLabelText("Material of Base plate")).toHaveProperty("value", "steel");

    fireEvent.change(settings().getByLabelText("Material of Body 2"), { target: { value: "aluminium" } });
    expect(tree().getByRole("button", { name: "Geometry, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.bodies).toEqual([
        { tag: 1, material: "steel" },
        { tag: 2, material: "aluminium" },
      ]),
    );

    // Opening a body selects its faces in the viewer and shows its name from the file.
    fireEvent.click(tree().getByRole("button", { name: "Base plate, complete" }));
    expect(scene.selections.at(-1)).toEqual([3]);
    expect(settings().getByRole("heading", { name: "Base plate" })).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Material"), { target: { value: "" } });
    expect(tree().getByRole("button", { name: "Base plate, incomplete" })).toBeTruthy();

    // The material panel names the bodies the same way.
    fireEvent.click(tree().getByRole("button", { name: `${aluminium.name}, complete` }));
    expect(settings().getByRole("checkbox", { name: /^Body 2/ })).toHaveProperty("checked", true);
    expect(settings().getByRole("checkbox", { name: /^Base plate/ })).toHaveProperty("checked", false);
  });

  it("renames and colours a body, and shows its volume, mass, centre and box (M20.10e)", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 6e-5, fingerprint: { centre: [0.05, 0.03, 0.005], size: 6e-5, type: "solid", neighbours: [] } },
        { tag: 2, faces: [7], volume: 8e-6 },
      ],
      faces: topology.faces.map((face) => ({
        ...face,
        bodies: [face.tag === 3 ? 1 : 2],
        // The kernel pads a box by about 1e-7 m; the corners are shown without it.
        bbox: face.tag === 3 ? [-1e-7, -1e-7, -1e-7, 0.1000001, 0.0600001, 0.0100001] : [0, 0, 0.01, 0.02, 0.02, 0.03],
      })),
    };
    // Steel of 7850 kg/m³: the plate of 6e-5 m³ is 0.471 kg.
    const steel = { ...materialLibrary.materials[0], id: "steel", density: { value: 7850, unit: "kg/m³" } } as IsotropicMaterial;
    const spec: SimulationSpec = {
      ...emptySpec,
      bodies: [
        { tag: 1, material: "steel" },
        { tag: 2, material: null },
      ],
      materials: [steel],
    };
    const { sent, route } = saves();
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "PUT /api/simulations/s1/spec": route,
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Geometry, incomplete" }));
    // The list gives each body's volume and mass.
    const rows = within(settings().getByRole("table")).getAllByRole("row").map((row) => row.textContent);
    expect(rows[1]).toContain("60000 mm³");
    expect(rows[1]).toContain("0.471 kg");
    expect(rows[2]).toContain("8000 mm³");
    expect(rows[2]).toContain("Pick a material");

    fireEvent.click(tree().getByRole("button", { name: "Base plate, complete" }));
    const sizes = within(settings().getByLabelText("Sizes of the body"));
    expect(sizes.getByText("0.471 kg")).toBeTruthy();
    expect(sizes.getByText("50, 30, 5 mm")).toBeTruthy();
    expect(sizes.getByText("100 × 60 × 10 mm, from 0, 0, 0 mm to 100, 60, 10 mm")).toBeTruthy();

    // F2 puts the name ready to type over; the new name is the body's everywhere.
    fireEvent.keyDown(window, { key: "F2" });
    const name = settings().getByLabelText("Name") as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(name));
    fireEvent.change(name, { target: { value: "Floor plate" } });
    fireEvent.change(settings().getByLabelText("Colour in the viewer"), { target: { value: "#1C7ED6" } });
    expect(tree().getByRole("button", { name: "Floor plate, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.bodies).toEqual([
        { tag: 1, material: "steel", name: "Floor plate", colour: "#1c7ed6" },
        { tag: 2, material: null },
      ]),
    );
    // An empty name, and back to grey, go back to the file's.
    fireEvent.change(settings().getByLabelText("Name"), { target: { value: "" } });
    fireEvent.click(settings().getByRole("button", { name: "Back to grey" }));
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.bodies).toEqual([
        { tag: 1, material: "steel" },
        { tag: 2, material: null },
      ]),
    );
    expect(tree().getByRole("button", { name: "Base plate, complete" })).toBeTruthy();
  });

  it("lists the bonds between touching bodies, shows them in the viewer and saves each review (M4.2)", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 0.0001 },
        { tag: 2, name: "Lug", faces: [7], volume: 0.0001 },
      ],
      faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
      bondTolerance: 0.00001,
      bonds: [{ faces: [3, 7], bodies: [1, 2], area: 0.0004, gap: 0 }],
    };
    const spec: SimulationSpec = {
      ...emptySpec,
      bodies: [
        { tag: 1, material: null },
        { tag: 2, material: null },
      ],
      bonds: [{ faces: [3, 7], status: "detected" }],
    };
    const { sent, route } = saves();
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "PUT /api/simulations/s1/spec": route,
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Connections, incomplete" }));
    // Opening Bonds selects the faces of every tied bond.
    expect(scene.selections.at(-1)).toEqual([3, 7]);
    expect(settings().getByRole("status", { name: "Interfaces" }).textContent).toBe("1 interface found within 0.01 mm, bonded; 1 to review.");
    const bond = () => within(settings().getByRole("listitem", { name: "Base plate to Lug" }));
    expect(bond().getByText("Faces 3 and 7, 400 mm², touching. Detected, tied.")).toBeTruthy();

    fireEvent.click(settings().getByRole("button", { name: "Accept the bond Base plate to Lug" }));
    expect(tree().getByRole("button", { name: "Connections, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.bonds).toEqual([{ faces: [3, 7], status: "accepted" }]));

    fireEvent.click(settings().getByRole("button", { name: "Remove the bond Base plate to Lug" }));
    expect(bond().getByText("Faces 3 and 7, 400 mm², touching. Removed, not tied.")).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.bonds).toEqual([{ faces: [3, 7], status: "removed" }]));
    expect(settings().getByRole("button", { name: "Show every tied bond" })).toHaveProperty("disabled", true);

    fireEvent.click(settings().getByRole("button", { name: "Restore the bond Base plate to Lug" }));
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.bonds).toEqual([{ faces: [3, 7], status: "accepted" }]));

    // Showing a bond selects its two faces.
    fireEvent.click(tree().getByRole("button", { name: "Base plate, incomplete" }));
    expect(scene.selections.at(-1)).toEqual([3]);
    fireEvent.click(tree().getByRole("button", { name: "Connections, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Show the bond Base plate to Lug, faces 3 and 7" }));
    expect(scene.selections.at(-1)).toEqual([3, 7]);
  });

  it("re-detects the bonds, draws a shown bond's following face pink and warns of a run's unmatched nodes (M20.13b)", async () => {
    // Two bodies on preparation prep-2, their faces 3 and 7 found touching within 0.1 mm.
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 0.0001 },
        { tag: 2, name: "Lug", faces: [7], volume: 0.0001 },
      ],
      faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
      bondTolerance: 0.0001,
      bonds: [{ faces: [3, 7], bodies: [1, 2], area: 0.0004, gap: 0, overlap: 0 }],
    };
    const spec: SimulationSpec = {
      ...emptySpec,
      bodies: [
        { tag: 1, material: null },
        { tag: 2, material: null },
      ],
      bonds: [{ faces: [3, 7], status: "accepted" }],
    };
    const counted = run({
      status: "succeeded",
      stage: null,
      spec: { ...supported, solver: "pastix", bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: "prep-2", redetected: false } },
      result: { nodes: 7108, software: { calculix: "2.21" }, bonds: [{ faces: [3, 7], slave: 7, nodes: 80, tied: 68, held: 0, shared: 0, unmatched: 12 }] },
      finishedAt: "2026-10-15T12:05:00.000Z",
    });
    const redetected: SimulationSpec = {
      ...spec,
      bondDetection: { tolerance: { value: 0.5, unit: "mm" }, preparationId: "prep-2", redetected: true },
      bonds: [{ faces: [3, 7], status: "accepted", area: 0.0005, gap: 0.0003, overlap: 0 }],
    };
    const job = (status: string) => ({
      job: { id: "j9", type: "prepare", targetId: "g1", status, stage: null, failureCategory: null, failureCause: null, failureMessage: null, createdAt: "2026-10-15T12:00:00.000Z", claimedAt: null, finishedAt: null },
      preview: true,
      preparationId: null,
      result: null,
    });
    const asked: unknown[] = [];
    serve(
      routes([{ ...simulation(spec), preparationId: "prep-2" }], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "GET /api/geometries/g1/preparations/prep-2/topology": { status: 200, json: assembly },
        "GET /api/geometries/g1/preparations/prep-2/display": { status: 200, bytes: display },
        "GET /api/geometries/g1/preparations": { status: 200, json: { preparations: [], currentPreparationId: "prep-2" } },
        "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [counted] } },
        "POST /api/simulations/s1/bonds/detect": (init) => {
          asked.push(JSON.parse(String(init?.body)));
          return { status: 201, json: job("queued") };
        },
        "GET /api/geometries/g1/prepare-jobs/j9": { status: 200, json: job("succeeded") },
        "PUT /api/simulations/s1/bonds/detection": (init) => {
          asked.push(JSON.parse(String(init?.body)));
          return { status: 200, json: { simulation: { ...simulation(redetected), preparationId: "prep-2" } } };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Connections, / }));
    const bond = () => within(settings().getByRole("listitem", { name: "Base plate to Lug" }));
    // The run's Warning, on the row, in the Messages pane, and as the orange outline of Connections.
    expect((await bond().findByRole("note", { name: "Warning for the bond Base plate to Lug" })).textContent).toMatch(
      /^Warning: 12 of 80 nodes of face 7 of Lug found no point of face 3 of Base plate within the tolerance/,
    );
    expect(bond().getByText(/^Run 1:/).textContent).toBe("Run 1: face 7 of Lug followed; 68 of 80 nodes tied, 12 unmatched.");
    const status = within(screen.getByRole("contentinfo", { name: "Status" }));
    await waitFor(() => expect(status.getByRole("button", { name: /^Messages: / }).getAttribute("aria-label")).toMatch(/1 warning|warnings/));
    const connections = tree().getByRole("button", { name: /^Connections, / });
    expect(connections.classList.contains("tree-row-warned")).toBe(true);
    fireEvent.click(status.getByRole("button", { name: /^Messages: / }));
    const dock = within(screen.getByRole("region", { name: "Dock" }));
    expect(dock.getByText(/^Bond Base plate to Lug: 12 of 80 nodes of face 7 of Lug/)).toBeTruthy();

    // Showing the bond draws face 7, which followed in the run, pink beside the selection's blue.
    fireEvent.click(bond().getByRole("button", { name: "Show the bond Base plate to Lug, faces 3 and 7" }));
    expect(scene.selections.at(-1)).toEqual([3, 7]);
    await waitFor(() => expect(scene.selectedColours.at(-1)).toEqual([[7, "#e64980"]]));
    fireEvent.click(tree().getByRole("button", { name: /^Base plate/ }));
    await waitFor(() => expect(scene.selectedColours.at(-1)).toEqual([]));
    fireEvent.click(tree().getByRole("button", { name: /^Connections, / }));

    // Re-detect at 0.5 mm: the job is queued with the tolerance, followed, and its pairs written.
    const group = within(settings().getByRole("group", { name: "Re-detect" }));
    fireEvent.change(group.getByLabelText("Detection tolerance"), { target: { value: "0.5" } });
    fireEvent.click(group.getByRole("button", { name: "Re-detect" }));
    await waitFor(() => expect(asked[0]).toEqual({ tolerance: { value: 0.5, unit: "mm" } }), { timeout: 5000 });
    await waitFor(() => expect(asked[1]).toEqual({ jobId: "j9" }), { timeout: 5000 });
    await waitFor(() =>
      expect(settings().getByRole("status", { name: "Re-detect found" }).textContent).toBe(
        "Re-detect within 0.5 mm found 1 pair: 1 found before, its review kept.",
      ),
    );
    expect(settings().getByRole("status", { name: "Interfaces" }).textContent).toBe("1 interface found within 0.5 mm by Re-detect, bonded.");
    expect(bond().getByText("Faces 3 and 7, 500 mm², a gap of 0.3 mm. Accepted, tied.")).toBeTruthy();
  });

  it("swaps a bond's sides, saves the chosen face and stops the run while one face follows twice (M20.27)", async () => {
    // A base plate (face 3) with a lug (face 7) and a cap (face 9) on it: two bonds on face 3.
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 0.0001 },
        { tag: 2, name: "Lug", faces: [7], volume: 0.0001 },
        { tag: 3, name: "Cap", faces: [9], volume: 0.0001 },
      ],
      faces: [
        ...topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
        { ...(topology.faces[0] as (typeof topology.faces)[number]), tag: 9, bodies: [3] },
      ],
      bondTolerance: 0.0001,
      bonds: [
        { faces: [3, 7], bodies: [1, 2], area: 0.0004, gap: 0, overlap: 0 },
        { faces: [3, 9], bodies: [1, 3], area: 0.0002, gap: 0, overlap: 0 },
      ],
    };
    const spec: SimulationSpec = {
      ...emptySpec,
      bodies: [1, 2, 3].map((tag) => ({ tag, material: null })),
      bonds: [
        { faces: [3, 7], status: "accepted" },
        { faces: [3, 9], status: "accepted" },
      ],
    };
    const { sent, route } = saves();
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 3 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "PUT /api/simulations/s1/spec": route,
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Connections, complete" }));
    const bond = (name: string) => within(settings().getByRole("listitem", { name }));
    expect(bond("Base plate to Lug").getByRole("note", { name: "Side of the bond Base plate to Lug" }).textContent).toBe(
      "Automatic: the face with the finer mesh follows, which the run decides on its mesh.",
    );

    // One swap: the plate's face follows the lug's, by the user's choice, and the setup stores it.
    fireEvent.click(bond("Base plate to Lug").getByRole("button", { name: "Swap the sides of the bond Base plate to Lug" }));
    expect(bond("Base plate to Lug").getByRole("note", { name: "Side of the bond Base plate to Lug" }).textContent).toBe(
      "Face 3 of Base plate follows face 7 of Lug, by your choice.",
    );
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.bonds).toEqual([
        { faces: [3, 7], status: "accepted", slave: 3 },
        { faces: [3, 9], status: "accepted" },
      ]),
    );
    expect(tree().getByRole("button", { name: "Connections, complete" })).toBeTruthy();

    // The same face set to follow in the second bond too: the Error, on both rows and on Connections.
    fireEvent.click(bond("Base plate to Cap").getByRole("button", { name: "Swap the sides of the bond Base plate to Cap" }));
    expect(tree().getByRole("button", { name: "Connections, has a problem" })).toBeTruthy();
    expect(bond("Base plate to Cap").getByRole("note", { name: "Error for the bond Base plate to Cap" }).textContent).toMatch(
      /^Error: Face 3 of Base plate is set to follow here and in Base plate to Lug\./,
    );
    expect(bond("Base plate to Lug").getByRole("note", { name: "Error for the bond Base plate to Lug" })).toBeTruthy();
    expect(within(settings().getByRole("list", { name: "What this item needs" })).getByText(/^Face 3 of body "Base plate" is set to follow the other face in 2 bonds \(faces 3 and 7, faces 3 and 9\)/)).toBeTruthy();
    // The setup is stored as the user left it; the run is what waits.
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.bonds?.map((b) => b.slave)).toEqual([3, 3]));

    // Back to Automatic on one of the two clears it.
    fireEvent.click(bond("Base plate to Cap").getByRole("button", { name: "Let the finer mesh choose the side of the bond Base plate to Cap" }));
    expect(tree().getByRole("button", { name: "Connections, complete" })).toBeTruthy();
    expect(settings().queryByRole("note", { name: /^Error for the bond/ })).toBeNull();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.bonds).toEqual([
        { faces: [3, 7], status: "accepted", slave: 3 },
        { faces: [3, 9], status: "accepted" },
      ]),
    );
  });

  it("warns on the row and in Messages when a run tied the coarser face by the user's choice (M20.27)", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 0.0001 },
        { tag: 2, name: "Lug", faces: [7], volume: 0.0001 },
      ],
      faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
      bondTolerance: 0.0001,
      bonds: [{ faces: [3, 7], bodies: [1, 2], area: 0.0004, gap: 0, overlap: 0 }],
    };
    const spec: SimulationSpec = {
      ...emptySpec,
      bodies: [
        { tag: 1, material: null },
        { tag: 2, material: null },
      ],
      bonds: [{ faces: [3, 7], status: "accepted", slave: 3 }],
    };
    // The run tied face 3 as the setup says; its mesh was finer on face 7, which the result names.
    const against = run({
      status: "succeeded",
      stage: null,
      spec: { ...supported, solver: "pastix", bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: "prep-2", redetected: false } },
      result: { nodes: 7108, software: { calculix: "2.21" }, bonds: [{ faces: [3, 7], slave: 3, nodes: 40, tied: 40, held: 0, shared: 0, unmatched: 0, finer: 7 }] },
      finishedAt: "2026-10-15T12:05:00.000Z",
    });
    serve(
      routes([{ ...simulation(spec), preparationId: "prep-2" }], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "GET /api/geometries/g1/preparations/prep-2/topology": { status: 200, json: assembly },
        "GET /api/geometries/g1/preparations/prep-2/display": { status: 200, bytes: display },
        "GET /api/geometries/g1/preparations": { status: 200, json: { preparations: [], currentPreparationId: "prep-2" } },
        "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [against] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Connections, / }));
    const bond = () => within(settings().getByRole("listitem", { name: "Base plate to Lug" }));
    expect((await bond().findByRole("note", { name: "Warning for the side of the bond Base plate to Lug" })).textContent).toMatch(
      /^Warning: In Run 1, face 3 of Base plate followed by your choice, though the mesh was finer on face 7 of Lug, which the automatic rule would have made follow\./,
    );
    const status = within(screen.getByRole("contentinfo", { name: "Status" }));
    await waitFor(() => expect(status.getByRole("button", { name: /^Messages: / }).getAttribute("aria-label")).toMatch(/1 warning|warnings/));
    expect(tree().getByRole("button", { name: /^Connections, / }).classList.contains("tree-row-warned")).toBe(true);
    fireEvent.click(status.getByRole("button", { name: /^Messages: / }));
    const dock = within(screen.getByRole("region", { name: "Dock" }));
    expect(dock.getByText(/^Bond Base plate to Lug: face 3 of Base plate followed by your choice, though the mesh was finer on face 7 of Lug/)).toBeTruthy();
  });

  it("lists a face set to follow twice among what stops the run (M20.27)", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, name: "Base plate", faces: [3], volume: 0.0001 },
        { tag: 2, name: "Lug", faces: [7], volume: 0.0001 },
        { tag: 3, name: "Cap", faces: [9], volume: 0.0001 },
      ],
      faces: [
        ...topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
        { ...(topology.faces[0] as (typeof topology.faces)[number]), tag: 9, bodies: [3] },
      ],
      bondTolerance: 0.0001,
      bonds: [
        { faces: [3, 7], bodies: [1, 2], area: 0.0004, gap: 0, overlap: 0 },
        { faces: [3, 9], bodies: [1, 3], area: 0.0002, gap: 0, overlap: 0 },
      ],
    };
    const twice: SimulationSpec = {
      ...supported,
      bodies: [1, 2, 3].map((tag) => ({ tag, material: supported.bodies[0]?.material ?? null })),
      bonds: [
        { faces: [3, 7], status: "accepted", slave: 3 },
        { faces: [3, 9], status: "accepted", slave: 3 },
      ],
    };
    serve(
      routes([simulation(twice)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 3 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const list = within(await settings().findByLabelText("Before running"));
    const message =
      'Face 3 of body "Base plate" is set to follow the other face in 2 bonds (faces 3 and 7, faces 3 and 9). A face may follow one face only, since each of its nodes can be tied once. Under Connections, leave it following in one of these bonds: swap the sides of the others, set them back to Automatic, or remove them.';
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toContain(message);
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    // The message is the door to the list where it is cleared.
    fireEvent.click(list.getByRole("button", { name: message }));
    expect(settings().getByRole("region", { name: "Connections" })).toBeTruthy();
  });

  it("has no Connections item for a single body, and says when a geometry predates bond detection", async () => {
    serve(routes([simulation()]));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Materials, incomplete" })).toBeTruthy();
    expect(tree().queryByRole("button", { name: /^Connections/ })).toBeNull();
    cleanup();

    const older = {
      ...topology,
      bodies: [
        { tag: 1, faces: [3], volume: 0.0001 },
        { tag: 2, faces: [7], volume: 0.0001 },
      ],
    };
    const spec: SimulationSpec = { ...emptySpec, bodies: [{ tag: 1, material: null }, { tag: 2, material: null }] };
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: older },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Connections, complete" }));
    expect(settings().getByText(/imported before bonds were detected. Upload the STEP file again/)).toBeTruthy();
  });

  it("gives a new support the faces selected in the viewer, and shows an item's faces when opened", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a fixed support" }));
    expect(tree().getByRole("button", { name: "Fixed support 1, complete" })).toBeTruthy();
    expect(settings().getByText("Faces 3.")).toBeTruthy();

    // The support has taken face 3, so a new pressure has no faces until face 7 is clicked (M22.21).
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a pressure" }));
    expect(tree().getByRole("button", { name: "Pressure 1, incomplete" })).toBeTruthy();
    expect(scene.selections.at(-1)).toEqual([]);
    expect(settings().getByText("Click the faces")).toBeTruthy();
    act(() => scene.events[0]?.onPick(7));
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Magnitude"), { target: { value: "2.5" } });
    expect(tree().getByRole("button", { name: "Pressure 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ magnitude: { value: 2.5, unit: "MPa" } }));
    expect(sent.at(-1)?.loads[0]).toMatchObject({ faces: [7] });
    expect(sent.at(-1)?.supports).toEqual([{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [3] }]);

    // Opening the support again selects its faces in the viewer.
    fireEvent.click(tree().getByRole("button", { name: "Fixed support 1, complete" }));
    expect(scene.selections.at(-1)).toEqual([3]);
  });

  it("holds edges with a fixed support picked in edge mode (ADR-105)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a fixed support" }));
    expect(tree().getByRole("button", { name: "Fixed support 1, incomplete" }).getAttribute("title")).toBe(
      "Pick the faces or edges to fix.",
    );
    // Picking edges draws the geometry's edges and a click picks one instead of a face.
    choose("Viewer picks", "Edges");
    expect(scene.geometryEdges.at(-1)).toEqual([5, 6]);
    expect(await screen.findByText(/Click an edge to select it/)).toBeTruthy();
    expect(settings().getByText("Click the edges")).toBeTruthy();
    act(() => scene.events[0]?.onPick(6));
    expect(scene.edgeSelections.at(-1)).toEqual([6]);
    expect(tree().getByRole("button", { name: "Fixed support 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.supports).toEqual([{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [], edges: [6] }]),
    );

    // Back to faces, the viewer picks faces again; reopening the support picks its edges.
    choose("Viewer picks", "Faces");
    expect(scene.geometryEdges.at(-1)).toBeNull();
    fireEvent.click(tree().getByRole("button", { name: "bracket.step, complete" }));
    fireEvent.click(tree().getByRole("button", { name: "Fixed support 1, complete" }));
    expect(scene.geometryEdges.at(-1)).toEqual([5, 6]);
    expect(scene.edgeSelections.at(-1)).toEqual([6]);
  });

  it("picks with the selection filter chosen, and gives a panel that takes faces its faces (M19.11a)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    const status = () => within(screen.getByRole("contentinfo", { name: "Status" }));
    const filters = () => within(screen.getByRole("group", { name: "Selection filter" }));
    const pressed = () =>
      filters()
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-pressed") === "true")
        .map((button) => button.textContent);
    // With nothing open that takes a selection, every filter applies: Ctrl+E picks edges.
    expect(pressed()).toEqual(["Face"]);
    fireEvent.keyDown(window, { key: "e", code: "KeyE", ctrlKey: true });
    expect(scene.modes.at(-1)).toBe("edges");
    expect(scene.geometryEdges.at(-1)).toEqual([5, 6]);
    act(() => scene.events[0]?.onPick(6));
    expect(scene.edgeSelections.at(-1)).toEqual([6]);
    // Key 1 picks bodies; the status bar counts each kind.
    fireEvent.keyDown(window, { key: "1", code: "Digit1" });
    act(() => scene.events[0]?.onPick(1));
    expect(scene.bodySelections.at(-1)).toEqual([1]);
    expect(status().getByTestId("status-selection").textContent).toBe("Selected: 1 body and 1 edge");

    // A pressure takes faces only: faces are in force by themselves, and a click gives it a face.
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a pressure" }));
    expect(pressed()).toEqual(["Face"]);
    expect(scene.modes.at(-1)).toBe("faces");
    expect((filters().getByRole("button", { name: "Edge" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => scene.events[0]?.onPick(7));
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ faces: [7] }));

    // A fixed support takes faces or edges: its own choice and the filter are one.
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a fixed support" }));
    expect(chosen("Viewer picks")).toBe("Faces");
    fireEvent.keyDown(window, { key: "e", code: "KeyE", ctrlKey: true });
    expect(chosen("Viewer picks")).toBe("Edges");
    expect(pressed()).toEqual(["Edge"]);
    choose("Viewer picks", "Faces");
    expect(pressed()).toEqual(["Face"]);
    expect((filters().getByRole("button", { name: "Body" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds a prescribed displacement and a frictionless support (M2.2)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a prescribed displacement" }));
    // Every component starts free, which holds nothing.
    expect(tree().getByRole("button", { name: "Prescribed displacement 1, incomplete" })).toBeTruthy();
    expect(settings().getByText("Give at least one component a value; every one is free.")).toBeTruthy();
    fireEvent.click(settings().getByLabelText("z free"));
    expect(settings().getByText("Enter the z displacement or set it free.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("z displacement"), { target: { value: "0.5" } });
    expect(tree().getByRole("button", { name: "Prescribed displacement 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.supports).toEqual([
        {
          id: "displacement-1",
          type: "displacement",
          name: "Prescribed displacement 1",
          faces: [3],
          x: "free",
          y: "free",
          z: { value: 0.5, unit: "mm" },
        },
      ]),
    );

    fireEvent.click(tree().getByRole("button", { name: "Supports, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a frictionless support" }));
    act(() => scene.events[0]?.onPick(3));
    expect(settings().getByRole("region", { name: "Frictionless support" })).toBeTruthy();
    expect(settings().getByText(/slide in its plane/)).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.supports[1]).toEqual({
        id: "frictionless-1",
        type: "frictionless",
        name: "Frictionless support 1",
        faces: [3],
      }),
    );
  });

  it("adds an elastic support with a foundation stiffness (M2.6)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add an elastic support" }));
    expect(settings().getByRole("region", { name: "Elastic support" })).toBeTruthy();
    expect(settings().getByText(/does not stop the faces sliding/)).toBeTruthy();
    expect(tree().getByRole("button", { name: "Elastic support 1, incomplete" })).toBeTruthy();
    expect(settings().getByText("Enter the foundation stiffness.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Foundation stiffness"), { target: { value: "20" } });
    expect(tree().getByRole("button", { name: "Elastic support 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.supports).toEqual([
        {
          id: "elastic-1",
          type: "elastic",
          name: "Elastic support 1",
          faces: [3],
          stiffness: { value: 20, unit: "N/mm³" },
        },
      ]),
    );
  });

  it("adds a cylindrical support that holds the radial direction, and asks for one held direction (M21.2)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(7));
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a cylindrical support" }));
    expect(settings().getByRole("region", { name: "Cylindrical support" })).toBeTruthy();
    expect(settings().getByText(/The axis is found from the mesh/)).toBeTruthy();
    const direction = (name: string) => settings().getByLabelText(name) as HTMLSelectElement;
    expect(["Radial", "Tangential", "Axial"].map((name) => direction(name).value)).toEqual(["fixed", "free", "free"]);
    expect(tree().getByRole("button", { name: "Cylindrical support 1, complete" })).toBeTruthy();
    fireEvent.change(direction("Radial"), { target: { value: "free" } });
    expect(tree().getByRole("button", { name: "Cylindrical support 1, incomplete" })).toBeTruthy();
    expect(settings().getByText("Fix at least one direction; the radial, tangential and axial are all free.")).toBeTruthy();
    fireEvent.change(direction("Axial"), { target: { value: "fixed" } });
    expect(tree().getByRole("button", { name: "Cylindrical support 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.supports).toEqual([
        {
          id: "cylindrical-1",
          type: "cylindrical",
          name: "Cylindrical support 1",
          faces: [7],
          radial: "free",
          tangential: "free",
          axial: "fixed",
        },
      ]),
    );
  });

  it("adds a temperature change and asks the material for its thermal expansion (M2.7)", async () => {
    const { sent, route } = saves();
    const spec: SimulationSpec = {
      ...emptySpec,
      materials: [
        {
          id: "steel",
          name: "Steel",
          model: "isotropic_elastic",
          youngsModulus: { value: 200, unit: "GPa" },
          poissonsRatio: 0.3,
        },
      ],
      bodies: [{ tag: 1, material: "steel" }],
    };
    serve(routes([simulation(spec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a temperature change" }));
    expect(settings().getByRole("region", { name: "Temperature change" })).toBeTruthy();
    expect(settings().queryByText("Faces")).toBeNull();
    expect(settings().getByText("Enter the temperature change (negative for cooling).")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Change"), { target: { value: "-30" } });
    expect(tree().getByRole("button", { name: "Temperature change 1, complete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Steel, incomplete" })).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: "Steel, incomplete" }));
    expect(settings().getByText("Enter the thermal expansion; the temperature change needs it.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Thermal expansion"), { target: { value: "12e-6" } });
    expect(tree().getByRole("button", { name: "Steel, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.materials[0]?.thermalExpansion).toEqual({ value: 12e-6, unit: "1/°C" }),
    );
    expect(sent.at(-1)?.loads).toEqual([
      { id: "temperature-1", type: "temperature", name: "Temperature change 1", change: { value: -30, unit: "°C" } },
    ]);
  });

  it("adds a force, gravity and a rotational velocity, and asks the material for a density (M2.3)", async () => {
    const { sent, route } = saves();
    const spec: SimulationSpec = {
      ...emptySpec,
      materials: [
        {
          id: "steel",
          name: "Steel",
          model: "isotropic_elastic",
          youngsModulus: { value: 200, unit: "GPa" },
          poissonsRatio: 0.3,
        },
      ],
      bodies: [{ tag: 1, material: "steel" }],
    };
    serve(routes([simulation(spec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a force" }));
    expect(settings().getByRole("region", { name: "Force" })).toBeTruthy();
    // One note for the whole force; once y has a value the empty components are 0 (M22.21).
    expect(settings().getByText("Enter the force: at least one component.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("y"), { target: { value: "-2" } });
    expect(settings().getByLabelText("x")).toMatchObject({ value: "", placeholder: "0" });
    expect(settings().queryByText(/^Enter the/)).toBeNull();
    expect(tree().getByRole("button", { name: "Force 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads).toEqual([
        {
          id: "force-1",
          type: "force",
          name: "Force 1",
          faces: [3],
          x: { value: 0, unit: "N" },
          y: { value: -2, unit: "N" },
          z: { value: 0, unit: "N" },
        },
      ]),
    );

    // Gravity has no faces, and makes the material ask for its density.
    fireEvent.click(tree().getByRole("button", { name: "Loads, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add gravity" }));
    expect(settings().getByRole("region", { name: "Gravity" })).toBeTruthy();
    expect(settings().queryByText("Faces")).toBeNull();
    for (const [axis, value] of [["x", "0"], ["y", "0"], ["z", "-9.81"]]) {
      fireEvent.change(settings().getByLabelText(axis as string), { target: { value } });
    }
    expect(tree().getByRole("button", { name: "Gravity 1, complete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Steel, incomplete" })).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: "Steel, incomplete" }));
    expect(settings().getByText("Enter the density; gravity, an acceleration and a rotational velocity need it.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Density"), { target: { value: "7850" } });
    expect(tree().getByRole("button", { name: "Steel, complete" })).toBeTruthy();

    fireEvent.click(tree().getByRole("button", { name: "Loads, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a rotational velocity" }));
    expect(tree().getByRole("button", { name: "Rotational velocity 1, incomplete" })).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Angular velocity"), { target: { value: "100" } });
    const fields = settings().getAllByLabelText(/^[xyz]$/);
    // Point x, y, z, then direction x, y, z.
    for (const [k, value] of ["0", "0", "0", "0", "0", "1"].entries()) {
      fireEvent.change(fields[k] as HTMLElement, { target: { value } });
    }
    expect(tree().getByRole("button", { name: "Rotational velocity 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads[2]).toEqual({
        id: "centrifugal-1",
        type: "centrifugal",
        name: "Rotational velocity 1",
        angularVelocity: { value: 100, unit: "rpm" },
        axisPoint: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
        axisDirection: { x: 0, y: 0, z: 1 },
      }),
    );
    expect(sent.at(-1)?.loads[1]).toMatchObject({ z: { value: -9.81, unit: "m/s²" } });
    expect(sent.at(-1)?.materials[0]?.density).toEqual({ value: 7850, unit: "kg/m³" });
  });

  it("adds a remote force and moment on the selected faces (M2.4)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(emptySpec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a remote force and moment" }));
    expect(settings().getByRole("region", { name: "Remote load" })).toBeTruthy();
    expect(settings().getByText("Enter the reference point.")).toBeTruthy();
    expect(settings().getByText("Enter the force or the moment: at least one component.")).toBeTruthy();
    const fields = settings().getAllByLabelText(/^[xyz]$/);
    // Point x, y, z, then force x, y, z, then moment x, y, z.
    for (const [k, value] of ["0", "0", "250", "0", "-500", "0", "1000", "0", "0"].entries()) {
      fireEvent.change(fields[k] as HTMLElement, { target: { value } });
    }
    expect(tree().getByRole("button", { name: "Remote load 1, complete" })).toBeTruthy();
    const mm = (value: number) => ({ value, unit: "mm" });
    const n = (value: number) => ({ value, unit: "N" });
    const nmm = (value: number) => ({ value, unit: "N·mm" });
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads).toEqual([
        {
          id: "remote-1",
          type: "remote",
          name: "Remote load 1",
          faces: [3],
          point: { x: mm(0), y: mm(0), z: mm(250) },
          force: { x: n(0), y: n(-500), z: n(0) },
          moment: { x: nmm(1000), y: nmm(0), z: nmm(0) },
        },
      ]),
    );
  });

  it("takes a remote load's reference point from a face, which is then not the next support's (M22.35)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(emptySpec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a remote force and moment" }));
    // The load's own face stays selected beside the one clicked for the point, which alone counts.
    expect(settings().getByRole("button", { name: "Centre of face 3" })).toBeTruthy();
    act(() => scene.events[0]?.onPick(7));
    fireEvent.click(settings().getByRole("button", { name: "Centre of face 7" }));
    expect(settings().queryByText("Enter the reference point.")).toBeNull();
    pressEnter();
    const mm = (value: number) => ({ value, unit: "mm" });
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ faces: [3], point: { x: mm(50), y: mm(25), z: mm(0) } }));
    fireEvent.click(tree().getByRole("button", { name: "Supports, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a fixed support" }));
    expect(settings().getByText("Click the faces")).toBeTruthy();
  });

  it("adds a coordinate system and gives a force its axes (M16.1)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(emptySpec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    fireEvent.click(tree().getByRole("button", { name: "Coordinate systems, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a coordinate system" }));
    expect(settings().getByRole("region", { name: "Coordinate system" })).toBeTruthy();
    // It starts as the global axes at the origin; x is turned to (3, 4, 0), the x-y plane to hold global z.
    const directions = settings().getAllByLabelText(/^[xyz]$/).slice(3);
    for (const [k, value] of ["3", "4", "0", "0", "0", "1"].entries()) {
      fireEvent.change(directions[k] as HTMLElement, { target: { value } });
    }
    const axes = within(settings().getByLabelText("Axes in global components"));
    // A table of the three axes' components since M25.5, where it was a line of text for each.
    const axis = (name: string) => [...(axes.getByRole("row", { name: new RegExp(`^${name}`) }) as HTMLTableRowElement).cells].slice(1).map((c) => c.textContent);
    expect(axis("x axis")).toEqual(["0.6", "0.8", "0"]);
    expect(axis("y axis")).toEqual(["0", "0", "1"]);
    expect(axis("z axis")).toEqual(["0.8", "-0.6", "0"]);
    expect(tree().getByRole("button", { name: "Coordinate system 1, complete" })).toBeTruthy();
    // The viewer draws the system's axes while it is open.
    await waitFor(() => expect(scene.arrows.at(-1)?.[0]?.map((c) => Number(c.toFixed(6)))).toEqual([0.6, 0.8, 0]));
    // A direction along x gives no y axis.
    fireEvent.change(directions[3] as HTMLElement, { target: { value: "6" } });
    fireEvent.change(directions[4] as HTMLElement, { target: { value: "8" } });
    fireEvent.change(directions[5] as HTMLElement, { target: { value: "0" } });
    expect(settings().getByText(/the direction in the x-y plane is along the x direction/)).toBeTruthy();
    fireEvent.change(directions[5] as HTMLElement, { target: { value: "1" } });

    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a force" }));
    fireEvent.change(settings().getByLabelText("Axes"), { target: { value: "cs-1" } });
    expect(settings().getByText("Force (the system's axes)")).toBeTruthy();
    for (const [k, value] of ["100", "0", "0"].entries()) {
      fireEvent.change(settings().getAllByLabelText(/^[xyz]$/)[k] as HTMLElement, { target: { value } });
    }
    const n = (value: number) => ({ value, unit: "N" });
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads).toEqual([
        { id: "force-1", type: "force", name: "Force 1", faces: [3], x: n(100), y: n(0), z: n(0), coordinateSystem: "cs-1" },
      ]),
    );
    const mm = (value: number) => ({ value, unit: "mm" });
    expect(sent.at(-1)?.coordinateSystems).toEqual([
      {
        id: "cs-1",
        type: "cartesian",
        name: "Coordinate system 1",
        origin: { x: mm(0), y: mm(0), z: mm(0) },
        xDirection: { x: 3, y: 4, z: 0 },
        xyDirection: { x: 6, y: 8, z: 1 },
      },
    ]);
    // A system in use cannot be deleted until no item is given in it.
    fireEvent.click(tree().getByRole("button", { name: "Coordinate system 1, complete" }));
    expect(settings().getByText(/Used by Force 1/)).toBeTruthy();
    expect(settings().queryByRole("button", { name: "Delete coordinate system" })).toBeNull();
  });

  it("adds a hydrostatic pressure on the selected faces (M2.5)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(emptySpec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Loads, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add a hydrostatic pressure" }));
    expect(settings().getByRole("region", { name: "Hydrostatic pressure" })).toBeTruthy();
    expect(settings().getByText("Enter the fluid density.")).toBeTruthy();
    expect(settings().getByText("Enter the gravity (0 for none).")).toBeTruthy();
    expect(settings().getByText("Enter a point on the free surface.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Fluid density"), { target: { value: "1000" } });
    const fields = settings().getAllByLabelText(/^[xyz]$/);
    // Gravity x, y, z, then the free-surface point x, y, z.
    for (const [k, value] of ["0", "0", "-9.81", "0", "0", "800"].entries()) {
      fireEvent.change(fields[k] as HTMLElement, { target: { value } });
    }
    expect(tree().getByRole("button", { name: "Hydrostatic pressure 1, complete" })).toBeTruthy();
    const mm = (value: number) => ({ value, unit: "mm" });
    const ms2 = (value: number) => ({ value, unit: "m/s²" });
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads).toEqual([
        {
          id: "hydrostatic-1",
          type: "hydrostatic",
          name: "Hydrostatic pressure 1",
          faces: [3],
          fluidDensity: { value: 1000, unit: "kg/m³" },
          gravity: { x: ms2(0), y: ms2(0), z: ms2(-9.81) },
          freeSurface: { x: mm(0), y: mm(0), z: mm(800) },
        },
      ]),
    );
  });

  it("deletes an item and opens its group", async () => {
    const { sent, route } = saves();
    const spec: SimulationSpec = {
      ...emptySpec,
      supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
    };
    serve(routes([simulation(spec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Base, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Delete support" }));
    expect(tree().queryByRole("button", { name: /^Base/ })).toBeNull();
    expect(settings().getByRole("button", { name: "Add a fixed support" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.supports).toEqual([]));
  });

  it("shows the API's reason when a save is refused", async () => {
    serve(
      routes([simulation()], {
        "PUT /api/simulations/s1/spec": { status: 400, json: { error: "The setup cannot be saved: something." } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Materials, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add an empty material" }));
    expect(await header().findByLabelText("Not saved: The setup cannot be saved: something.")).toBeTruthy();
  });
});

function mesh(overrides: Partial<MeshView> = {}): MeshView {
  return {
    id: "m1",
    geometryId: "g1",
    size: { value: 5, unit: "mm" },
    order: 2,
    local: [],
    status: "ready",
    problem: null,
    nodeCount: 7108,
    elementCount: 4000,
    quality: null,
    edgesKept: true,
    createdAt: "2026-10-15T12:00:00.000Z",
    ...overrides,
  };
}

const meshed: SimulationSpec = { ...emptySpec, mesh: { size: { value: 5, unit: "mm" } } };

describe("mesh", () => {
  it("asks for a size, then meshes with the saved size", async () => {
    const { sent, route } = saves();
    const fetchMock = serve(
      routes([simulation()], {
        "PUT /api/simulations/s1/spec": route,
        "POST /api/simulations/s1/mesh": { status: 201, json: { mesh: mesh({ status: "meshing", nodeCount: null, elementCount: null }) } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    expect(settings().getByText("Enter a global mesh size.")).toBeTruthy();
    const generate = settings().getByRole("button", { name: "Generate mesh" });
    expect(generate).toHaveProperty("disabled", true);

    // The geometry's own unit is offered first.
    expect(settings().getByLabelText("Global size unit")).toHaveProperty("value", "mm");
    fireEvent.change(settings().getByLabelText("Global size"), { target: { value: "5" } });
    expect(settings().getByText("Generate the mesh.")).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.mesh).toEqual({ size: { value: 5, unit: "mm" } }));
    await waitFor(() => expect(generate).toHaveProperty("disabled", false));
    fireEvent.click(generate);
    expect(await settings().findByText("Meshing with a size of 5 mm…")).toBeTruthy();
    expect(tree().getByRole("button", { name: "Mesh 1, incomplete" }).getAttribute("title")).toBe("The mesh is being made.");
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/simulations/s1/mesh" && init?.method === "POST")).toBe(true);
  });

  it("says that a mesh waits, that it is meshed or that it is being cancelled, one at a time, and cancels it (M24.36)", async () => {
    const making = mesh({ id: "m2", status: "meshing", nodeCount: null, elementCount: null });
    const WAITING = { status: "queued", queuePosition: 2, machineStarting: false, retryAfter: 1 };
    const cancelled = "You cancelled the mesh after 13 s. The time it used counts as solver time used. Generate it again when you need it.";
    let listed: unknown = { meshId: "mesh-1", mesh: null };
    const posted: string[] = [];
    serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": () => ({ status: 200, json: { meshes: [listed] } }),
        "POST /api/simulations/s1/mesh": () => {
          listed = { meshId: "mesh-1", mesh: making, wait: WAITING };
          return { status: 201, json: { mesh: making, wait: WAITING } };
        },
        "POST /api/meshes/m2/cancel": () => {
          posted.push("cancel");
          const wait = { status: "running", queuePosition: null, machineStarting: false, retryAfter: 1, cancelling: true };
          listed = { meshId: "mesh-1", mesh: making, wait };
          return { status: 200, json: { mesh: making, wait } };
        },
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
      // One mesh, no run yet: nothing says that runs use it.
      expect(settings().queryByText(/used by runs|for runs/i)).toBeNull();
      expect(settings().queryByRole("button", { name: "Cancel the mesh" })).toBeNull();
      fireEvent.click(await settings().findByRole("button", { name: "Generate mesh" }));

      // It waits: no word of meshing, on the panel or in the tree.
      expect(await settings().findByText("Waiting to start, 2nd in the queue.")).toBeTruthy();
      expect(settings().queryByText(/Meshing|being made/)).toBeNull();
      const title = () => tree().getByRole("button", { name: "Mesh 1, incomplete" }).getAttribute("title");
      expect(title()).toBe("The mesh is not started yet. Waiting to start, 2nd in the queue.");
      const cancel = () => settings().getByRole("button", { name: "Cancel the mesh" });
      // In the pane's foot, the one part of a long panel that stays in view.
      expect(cancel().closest(".ui-pane-foot")).not.toBeNull();
      expect(cancel().getAttribute("title")).toBe("Cancelled before it starts, the mesh counts no solver time.");
      expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", true);

      // A worker has it.
      listed = { meshId: "mesh-1", mesh: making, wait: { status: "running", queuePosition: null, machineStarting: false, retryAfter: 1 } };
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(settings().getByText("Meshing with a size of 5 mm…")).toBeTruthy();
      expect(settings().queryByText(/Waiting/)).toBeNull();
      expect(title()).toBe("The mesh is being made.");
      expect(cancel().getAttribute("title")).toBe("Cancelled, the time the mesh has used counts as solver time used.");

      // Cancelled: it is being stopped, then it has ended with what it counted.
      fireEvent.click(cancel());
      expect(await settings().findByText("Cancelling: it stops within a few seconds…")).toBeTruthy();
      expect(settings().queryByText(/Meshing with/)).toBeNull();
      expect(title()).toBe("The mesh is being cancelled.");
      expect(cancel()).toHaveProperty("disabled", true);
      listed = { meshId: "mesh-1", mesh: { ...making, status: "cancelled", problem: cancelled } };
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(settings().getByText(cancelled).closest(".ui-notice")?.getAttribute("data-kind")).toBe("info");
      expect(title()).toBe("Generate the mesh.");
      expect(settings().queryByRole("button", { name: "Cancel the mesh" })).toBeNull();
      expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", false);
      expect(posted).toEqual(["cancel"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows why a cancel was refused, and says of a mesh with other settings that it can be cancelled (M24.36)", async () => {
    const making = mesh({ id: "m2", size: { value: 4, unit: "mm" }, status: "meshing", nodeCount: null, elementCount: null });
    const wait = { status: "running", queuePosition: null, machineStarting: false, retryAfter: 1 };
    const refused = "The mesh is no longer being made, so there is nothing to cancel.";
    serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: making, wait }] } },
        "POST /api/meshes/m2/cancel": { status: 409, json: { error: refused } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    expect(
      await settings().findByText("The mesh settings changed after this mesh was started. Wait for it to finish or cancel it, then generate the mesh again."),
    ).toBeTruthy();
    fireEvent.click(settings().getByRole("button", { name: "Cancel the mesh" }));
    expect((await settings().findByRole("alert")).textContent).toContain(refused);
  });

  it("adds local sizes on faces, edges and bodies, and sets the element order (M2.8)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(meshed)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events[0]?.onPick(7));
    fireEvent.click(tree().getByRole("button", { name: "Mesh 1, incomplete" }));
    fireEvent.change(settings().getByLabelText("Element order"), { target: { value: "1" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.mesh.order).toBe(1));

    // On faces: the selected face, then a size.
    fireEvent.click(settings().getByRole("button", { name: "Add a local size on faces", hidden: true }));
    expect(tree().getByRole("button", { name: "Local size 1, incomplete" }).getAttribute("title")).toBe("Enter the local size.");
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Size"), { target: { value: "1" } });
    expect(tree().getByRole("button", { name: "Local size 1, complete" })).toBeTruthy();

    // A local size larger than the global size is refused by name.
    fireEvent.change(settings().getByLabelText("Size"), { target: { value: "8" } });
    expect(settings().getByText(/^The local size is larger than the global size/)).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Size"), { target: { value: "1" } });

    // On edges: the viewer draws the geometry's edges and a click picks one.
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    fireEvent.click(settings().getByRole("button", { name: "Add a local size on edges", hidden: true }));
    expect(scene.geometryEdges.at(-1)).toEqual([5, 6]);
    expect(await screen.findByText(/Click an edge to select it/)).toBeTruthy();
    act(() => scene.events[0]?.onPick(6));
    expect(scene.edgeSelections.at(-1)).toEqual([6]);
    expect(screen.getByText(/1 edge selected/)).toBeTruthy();
    fireEvent.click(settings().getByRole("button", { name: "Pick the selected edge" }));
    fireEvent.change(settings().getByLabelText("Size"), { target: { value: "0.5" } });

    // On bodies: a single-body geometry's body, shown by its faces.
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    fireEvent.click(settings().getByRole("button", { name: "Add a local size on bodies", hidden: true }));
    expect(scene.geometryEdges.at(-1)).toBeNull();
    expect(scene.selections.at(-1)).toEqual([3, 7]);
    expect(settings().getByRole("checkbox", { name: "Body 1" })).toHaveProperty("checked", true);
    fireEvent.change(settings().getByLabelText("Size"), { target: { value: "2" } });

    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.mesh.local).toEqual([
        { id: "local-1", name: "Local size 1", scope: "faces", tags: [7], size: { value: 1, unit: "mm" } },
        { id: "local-2", name: "Local size 2", scope: "edges", tags: [6], size: { value: 0.5, unit: "mm" } },
        { id: "local-3", name: "Local size 3", scope: "bodies", tags: [1], size: { value: 2, unit: "mm" } },
      ]),
    );
    expect(sent.at(-1)?.mesh).toMatchObject({ size: { value: 5, unit: "mm" }, order: 1 });

    // Deleting a local size opens the Mesh panel.
    fireEvent.click(settings().getByRole("button", { name: "Delete local size" }));
    expect(settings().getByRole("heading", { name: "Mesh 1" })).toBeTruthy();
    expect(tree().queryByRole("button", { name: /Local size 3/ })).toBeNull();
  });

  it("shows the quality summary of a ready mesh (M2.8)", async () => {
    const quality: MeshQuality = {
      shapeMin: 0.183,
      shapeMean: 0.742,
      shapeHistogram: [0, 2, 10, 50, 200, 600, 1100, 1300, 600, 138],
      jacobianMin: 0.912,
    };
    serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality }) }] } },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, complete" }));
    const summary = await settings().findByRole("region", { name: "Mesh quality", hidden: true });
    expect(within(summary).getByText("0.183")).toBeTruthy();
    expect(within(summary).getByText("0.742")).toBeTruthy();
    expect(within(summary).getByText("0.912")).toBeTruthy();
    expect(within(summary).getByTitle("0.6 to 0.7: 1,100 elements")).toBeTruthy();
  });

  it("draws a ready mesh with its element edges and counts while the Mesh item is open", async () => {
    const fetchMock = serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, complete" }));
    expect(settings().getByText("4,000")).toBeTruthy();
    expect(settings().getByText("7,108")).toBeTruthy();
    expect(await screen.findByText("Mesh: 4,000 elements, 7,108 nodes")).toBeTruthy();
    // The scene is given the mesh in an effect, which can run just after the text appears.
    await waitFor(() => expect(scene.edges.at(-1)).toBe("elements"));
    expect(fetchMock.mock.calls.some(([path]) => path === "/api/meshes/m1/display")).toBe(true);
    expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", true);

    // Back on the geometry the viewer draws the faces again.
    fireEvent.click(tree().getByRole("button", { name: "bracket.step, complete" }));
    await waitFor(() => expect(scene.edges.at(-1)).toBe("outlines"));
    expect(screen.queryByText(/^Mesh: /)).toBeNull();
  });

  it("asks for a new mesh once the size changes, and shows why meshing failed", async () => {
    const stale = { ...emptySpec, mesh: { size: { value: 4, unit: "mm" } } };
    serve(routes([simulation(stale)], { "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } } }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    expect(await settings().findByText("The mesh settings changed after the mesh was made. Generate the mesh again.")).toBeTruthy();
    cleanup();

    const problem = "Enter a mesh size of at least 0.656 mm.";
    serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ status: "failed", problem }) }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, has a problem" }));
    expect(settings().getAllByText(problem)).toHaveLength(1);
    expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", false);
  });
});

describe("named meshes (M15.2)", () => {
  it("adds a second mesh, names it, gives it a size and makes runs use it", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(meshed)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add mesh" }));
    // The new mesh starts from the size of the one runs use.
    expect(settings().getByRole("heading", { name: "Mesh 2" })).toBeTruthy();
    expect(settings().getByText("Runs use another mesh of this simulation.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Name"), { target: { value: "Fine" } });
    fireEvent.change(settings().getByLabelText("Global size"), { target: { value: "2" } });
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.meshes).toEqual([
        { id: "mesh-1", name: "Mesh 1", size: { value: 5, unit: "mm" } },
        { id: "mesh-2", name: "Fine", size: { value: 2, unit: "mm" }, local: [] },
      ]),
    );
    // Runs still use the first mesh, which the spec copies as its mesh.
    expect(sent.at(-1)?.mesh).toEqual({ id: "mesh-1", name: "Mesh 1", size: { value: 5, unit: "mm" } });
    expect(tree().getByRole("button", { name: "Mesh 1 (for runs), incomplete" })).toBeTruthy();

    fireEvent.click(settings().getByRole("button", { name: "Use this mesh for runs" }));
    expect(settings().getByText("Runs use this mesh.")).toBeTruthy();
    expect(tree().getByRole("button", { name: "Fine (for runs), incomplete" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.mesh).toMatchObject({ id: "mesh-2", name: "Fine", size: { value: 2, unit: "mm" } }));

    // Deleting a mesh leaves the other, which runs then use, and the list collapses again.
    fireEvent.click(settings().getByRole("button", { name: "Delete mesh" }));
    expect(settings().getByRole("heading", { name: "Mesh" })).toBeTruthy();
    expect(settings().queryByRole("button", { name: "Delete mesh" })).toBeNull();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.meshes).toBeUndefined());
    expect(sent.at(-1)?.mesh).toEqual({ size: { value: 5, unit: "mm" } });
  });

  it("generates and draws a mesh runs do not use", async () => {
    const twoMeshes: SimulationSpec = {
      ...emptySpec,
      mesh: { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" } },
      meshes: [
        { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" } },
        { id: "mesh-2", name: "Fine", size: { value: 4, unit: "mm" } },
      ],
    };
    const requested: unknown[] = [];
    serve(
      routes([simulation(twoMeshes)], {
        "GET /api/simulations/s1/meshes": {
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }, { meshId: "mesh-2", mesh: null }] },
        },
        "POST /api/simulations/s1/mesh": (init) => {
          requested.push(JSON.parse(String(init?.body)));
          return { status: 201, json: { mesh: mesh({ id: "m2", size: { value: 4, unit: "mm" }, elementCount: 9000 }) } };
        },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
        "GET /api/meshes/m2/display": { status: 200, bytes: display },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Fine, incomplete" }));
    // The tree item opens before the meshes list has answered; wait for it.
    expect(await tree().findByRole("button", { name: "Coarse (for runs), complete" })).toBeTruthy();
    expect(screen.queryByText(/^Mesh: /)).toBeNull();
    fireEvent.click(settings().getByRole("button", { name: "Generate mesh" }));
    expect(await settings().findByText("9,000")).toBeTruthy();
    expect(requested).toEqual([{ meshId: "mesh-2" }]);
    expect(await screen.findByText("Mesh: 9,000 elements, 7,108 nodes")).toBeTruthy();
    expect(tree().getByRole("button", { name: "Fine, complete" })).toBeTruthy();

    // The Meshes panel lists both, with the one runs use.
    fireEvent.click(tree().getByRole("button", { name: "Mesh, complete" }));
    expect(settings().getByText("for runs; 4,000 elements")).toBeTruthy();
    expect(settings().getByText("9,000 elements")).toBeTruthy();
  });
});

describe("mesh reuse (M2.10)", () => {
  it("says when generating picked up a mesh made earlier with the same settings", async () => {
    serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ id: "m0", size: { value: 4, unit: "mm" } }) }] } },
        "POST /api/simulations/s1/mesh": { status: 200, json: { mesh: mesh(), reused: true } },
        "GET /api/meshes/m0/display": { status: 200, bytes: display },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    expect(settings().queryByText(/^Reused the mesh/)).toBeNull();
    // The mesh loads after the tree item opens; wait for its button (it was a race).
    fireEvent.click(await settings().findByRole("button", { name: "Generate mesh" }));
    expect(
      await settings().findByText("Reused the mesh made earlier with these settings. Nothing was meshed or counted again."),
    ).toBeTruthy();
    expect(tree().getByRole("button", { name: "Mesh 1, complete" })).toBeTruthy();
    expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", true);
  });

  it("does not say so for a new mesh", async () => {
    serve(
      routes([simulation(meshed)], {
        "POST /api/simulations/s1/mesh": {
          status: 201,
          json: { mesh: mesh({ status: "meshing", nodeCount: null, elementCount: null }), reused: false },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Generate mesh" }));
    expect(await settings().findByText("Meshing with a size of 5 mm…")).toBeTruthy();
    expect(settings().queryByText(/meshed or counted again|not made or counted twice/)).toBeNull();
  });
});

// A refused job's words and when to try again (SPEC 13.8, 17.14 rule 3; M22.4, ADR-327): the
// API's words as they come, the time it gives on the person's own clock, and the button left
// pressable, for Run and Generate as the workbench sends them. Only the clock is held still, at a
// moment of the clock the tests run on, so the words hold in any time zone.
describe("a refused Run or Generate (M22.4)", () => {
  const NOW = new Date(2026, 11, 18, 13, 52, 30);
  const AT = new Date(2026, 11, 18, 14, 5);
  const at = AT.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  // A server's own words, naming a time of their own and holding what looks like markup: shown as
  // they come, never read for a time.
  const WORDS = "This server starts one run every 15 minutes for each account (18:00 UTC is the next). <i>Wait</i> a little.";
  // This repository's own daily limit, which gives no time but in its words.
  const DAILY = "You have started 20 runs today, the most one account may start in a day. Runs can be started again after midnight UTC.";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The refusal's words in the open panel: exactly as sent, as the panel's alert. */
  async function refusalShown(words: string) {
    const shown = await settings().findByText(words);
    expect(shown.getAttribute("role")).toBe("alert");
    expect(shown.textContent).toBe(words);
    expect(shown.querySelector("i")).toBeNull();
  }

  function runRefused(reply: Reply) {
    const asked: unknown[] = [];
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "POST /api/simulations/s1/runs": (init) => {
          asked.push(init?.body);
          return reply;
        },
      }),
    );
    return asked;
  }

  it("Run with a time ahead: the words, then the time on the person's clock and in minutes, and Run stays pressable", async () => {
    const asked = runRefused({ status: 429, json: { error: WORDS, retryAt: AT.toISOString() } });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await refusalShown(WORDS);
    expect(settings().getByTestId("refusal-retry").textContent).toBe(`Try again from ${at} (your time), in 13 minutes.`);
    // Nothing is held back for the time: the API decides again.
    const again = settings().getByRole("button", { name: "Run" });
    expect(again).toHaveProperty("disabled", false);
    fireEvent.click(again);
    await waitFor(() => expect(asked).toHaveLength(2));
  });

  it("Run without a time: the words alone", async () => {
    runRefused({ status: 429, json: { error: DAILY } });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await refusalShown(DAILY);
    expect(settings().queryByTestId("refusal-retry")).toBeNull();
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", false);
  });

  it("Generate with a time passed: the words, and that the time has come; Generate stays pressable", async () => {
    vi.setSystemTime(new Date(2026, 11, 18, 14, 20));
    serve(
      routes([simulation(meshed)], {
        "POST /api/simulations/s1/mesh": { status: 403, json: { error: WORDS, retryAt: AT.toISOString() } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Generate mesh" }));
    await refusalShown(WORDS);
    expect(settings().getByTestId("refusal-retry").textContent).toBe(`Try again now: the time it gave, ${at} (your time), has come.`);
    expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", false);
  });

  it("Generate with a time ahead: the time, kept to the mesh it was asked for", async () => {
    serve(
      routes([simulation(meshed)], {
        "POST /api/simulations/s1/mesh": { status: 429, json: { error: WORDS, retryAt: AT.toISOString() } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Generate mesh" }));
    await refusalShown(WORDS);
    expect(settings().getByTestId("refusal-retry").textContent).toBe(`Try again from ${at} (your time), in 13 minutes.`);
  });
});

function run(overrides: Partial<RunView> = {}): RunView {
  return {
    id: "r1",
    simulationId: "s1",
    number: 1,
    meshId: "m1",
    // Runs made since ADR-063 always name their solver.
    spec: { ...supported, solver: "pastix" },
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
    software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
    files: [],
    slot: { slotClass: "solve", host: null },
    estimate: null,
    stopLimit: null,
    usage: null,
    status: "solving",
    stage: "queued",
    progress: { startedAt: null, elapsedMs: null, cancelling: false },
    problem: null,
    failure: null,
    result: null,
    createdAt: "2026-10-15T12:00:00.000Z",
    finishedAt: null,
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
    ...overrides,
  };
}

/** A setup with nothing missing, so only the mesh decides whether it can run. */
const supported: SimulationSpec = {
  ...meshed,
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [
    {
      id: "material-1",
      name: "Steel",
      model: "isotropic_elastic",
      youngsModulus: { value: 200, unit: "GPa" },
      poissonsRatio: 0.3,
    },
  ],
  supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
  loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
};

/** Routes of a setup whose run has succeeded, with its result files; ``beforeM32`` leaves out
 * what runs solved before M3.2 lack (reaction moments, load totals, the balance check). */
function finishedRun(beforeM32 = false, spec: SimulationSpec = supported): Record<string, Route> {
  const full: SolveResult = {
    nodes: 7108,
    displacement: { max: { value: 1.2e-4, node: 17, position: [0.1, 0.05, 0.02] } },
    vonMises: {
      min: { value: 1.5e3, node: 3, position: [0, 0.05, 0] },
      max: { value: 2.4e8, node: 40, position: [0, 0, 0] },
    },
    reactions: [{ supportId: "fixed-1", force: [0, 0, -400], moment: [2, -1.5, 0], point: [0, 0.05, 0.01] }],
    loads: [{ loadId: "pressure-1", force: [0, 0, 400.0001], moment: [20, -40, 0] }],
    balance: {
      appliedForce: [0, 0, 400.0001],
      appliedMoment: [20, -40, 0],
      reactionForce: [0, 0, -400],
      reactionMoment: [-20, 40.00001, 0],
      forceScale: 400.0001,
      momentScale: 48,
      forceRatio: 2.5e-7,
      momentRatio: 2.1e-7,
    },
    safetyFactor: { min: { value: 250e6 / 2.4e8, node: 40, position: [0, 0, 0] } },
    software: { calculix: "2.21" },
  };
  const { loads: _loads, balance: _balance, safetyFactor: _safetyFactor, ...older } = full;
  const result: SolveResult = beforeM32
    ? { ...older, reactions: (full.reactions ?? []).map(({ supportId, force }) => ({ supportId, force })) }
    : full;
  return {
    "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
    "GET /api/simulations/s1/runs": {
      status: 200,
      json: {
        runs: [
          run({
            spec,
            status: "succeeded",
            stage: null,
            result: { ...result, threads: 2 },
            usage: { seconds: 13, counted: true, threads: 2 },
            finishedAt: "2026-10-15T12:01:00.000Z",
          }),
        ],
      },
    },
    "GET /api/runs/r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
    "GET /api/runs/r1/log?after=1": { status: 200, json: { text: "", next: 1, more: false } },
    "GET /api/runs/r1/surface": { status: 200, bytes: display },
    "GET /api/runs/r1/fields": { status: 200, bytes: twoFacesFields({ safety: !beforeM32 }) },
    "GET /api/runs/r1/share": { status: 200, json: { share: null } },
  };
}

describe("many runs (M15.3)", () => {
  it("lists every run with what it changed and its largest values, and opens each in its own panel", async () => {
    const finished = finishedRun();
    const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
    const first = listed.runs[0] as RunView;
    const second = run({
      id: "r2",
      number: 2,
      meshId: "m2",
      spec: { ...first.spec, mesh: { size: { value: 2, unit: "mm" } }, solver: "pastix" },
      mesh: { size: { value: 2, unit: "mm" }, order: 2, nodeCount: 50_000, elementCount: 31_000 },
      status: "failed",
      stage: null,
      progress: null,
      problem: "The solver ran out of memory.",
      createdAt: "2026-10-16T12:00:00.000Z",
      finishedAt: "2026-10-16T12:01:00.000Z",
    });
    serve(
      routes([simulation(supported)], {
        ...finished,
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [second, first] } },
        "GET /api/runs/r2/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    // The runs sit under Runs, oldest first; the group's mark is the latest run's.
    fireEvent.click(await screen.findByRole("button", { name: "Runs, has a problem" }));
    expect(tree().getByRole("button", { name: "Run 1, complete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Run 2, has a problem" })).toBeTruthy();
    const list = within(settings().getByRole("region", { name: "Runs" }));
    const changes = within(list.getByRole("list", { name: "Run 2 changes" }));
    expect(changes.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Mesh: size 5 mm, now 2 mm; 4,000 elements, now 31,000",
      // Run 1 names no solver, so it was solved with SPOOLES (ADR-063).
      "Solver: SPOOLES, now PaStiX",
    ]);
    expect(rowLines(list.getByRole("group", { name: "Run 1 largest values" }))).toContain("Largest von Mises stress: 240 MPa");
    expect(list.queryByLabelText("Run 2 largest values")).toBeNull();
    expect(list.queryByText(/pass|fail(?!ed)|complian/i)).toBeNull();
    // Each run says how it ended beside its name, with the tree's mark (M22.20).
    const items = [...(list.getByRole("button", { name: "Run 2" }).closest("ol") as HTMLElement).children];
    expect(items.map((item) => item.querySelector(".runs-item-head")?.textContent)).toEqual(["Run 2failed", "Run 1succeeded"]);
    expect(items.map((item) => item.querySelector(".mark")?.className)).toEqual(["mark mark-error", "mark mark-complete"]);
    // What the list is for is behind its ? mark, and Solver, the way to run again, at the card's foot.
    expect(helpText("Runs", settings().getByRole("region", { name: "Runs" }))).toBe(
      "Each run keeps the setup it solved. Change anything and run again from Solver to compare.",
    );
    expect(list.getByRole("button", { name: "Solver" }).closest(".ui-pane-foot")).not.toBeNull();

    fireEvent.click(list.getByRole("button", { name: "Run 2" }));
    expect(await settings().findByRole("heading", { name: "Run 2" })).toBeTruthy();
    expect(settings().getByText("The solver ran out of memory.")).toBeTruthy();
    expect(tree().getByRole("button", { name: "Run 2, has a problem" }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(tree().getByRole("button", { name: "Run 1, complete" }));
    expect(await settings().findByRole("heading", { name: "Run 1" })).toBeTruthy();
    expect(await screen.findByLabelText("Legend")).toBeTruthy();
  });

  it("says that earlier runs are left out of a full list, and not of one whose first run was deleted (M22.18, M22.20)", () => {
    const listed = (numbers: number[]) => {
      const runs = numbers.map((number) => run({ id: `r${number}`, number }));
      const { unmount } = render(<RunsPanel runs={runs} units={resultUnits("metric-mm", {})} preparation={() => undefined} onOpen={() => {}} onControl={() => {}} />);
      const note = screen.queryByText(/latest runs are listed/)?.textContent ?? null;
      unmount();
      return note;
    };
    const latest = Array.from({ length: 20 }, (_, k) => 21 - k);
    expect(listed(latest)).toBe("The 20 latest runs are listed.");
    expect(listed([3, 2])).toBeNull();
    expect(listed(latest.map((number) => number - 1))).toBeNull();
  });
});

describe("run", () => {
  it("lists what stops the setup from running, and each line opens its item", async () => {
    const incomplete: SimulationSpec = {
      ...supported,
      materials: [],
      bodies: [{ tag: 1, material: null }],
      loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [], magnitude: null }],
    };
    serve(routes([simulation(incomplete)], { "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } } }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const list = within(await settings().findByLabelText("Before running"));
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "There is no material. Add a material under Materials.",
      'Load "Top" has no faces. Select the faces it acts on and add them to it.',
      'Load "Top" has no pressure value. Enter it.',
    ]);
    fireEvent.click(list.getByRole("button", { name: 'Load "Top" has no pressure value. Enter it.' }));
    expect(settings().getByRole("region", { name: "Pressure" })).toBeTruthy();
  });

  it("waits for a current mesh, then solves and shows the solver log", async () => {
    serve(routes([simulation(supported)]));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    expect(settings().getByText("There is no mesh. Generate it under Mesh.")).toBeTruthy();
    cleanup();

    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "CalculiX Version 2.21\n", next: 1, more: false } },
        "GET /api/runs/r1/log?after=1": { status: 200, json: { text: "", next: 1, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    // The estimate for the mesh: memory and time, with no machine size to pick (M18.4).
    const estimate = within(await settings().findByRole("region", { name: "Estimate" }));
    expect(estimate.getByText("About 95 MiB at its peak.")).toBeTruthy();
    expect(estimate.getByTestId("estimate-solver-time").textContent).toBe("about 3 s");
    expect(settings().queryByRole("combobox", { name: "Machine size" })).toBeNull();
    // The default stop limit: three times the estimate, but never under a minute (M8.3, M24.34).
    expect((settings().getByRole("textbox", { name: "Stop limit" }) as HTMLInputElement).value).toBe("3");
    expect(settings().getByTestId("stop-limit-hint").textContent).toBe(
      "The run is stopped if it is still solving after 1:00, and the time it used counts as solver time used.",
    );
    fireEvent.click(button);
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    expect(await settings().findByText("CalculiX Version 2.21")).toBeTruthy();
    expect(within(settings().getByLabelText("Run record")).getByText("Counted when the run has finished.")).toBeTruthy();
    // The new run opened in its own panel (M15.3); the control waits for it to finish.
    expect(settings().getByRole("heading", { name: "Run 1" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Run 1, incomplete" }).getAttribute("title")).toBe(
      "The run is waiting for the solver.",
    );
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    expect(settings().getByRole("button", { name: "Run again" })).toHaveProperty("disabled", true);
    expect(settings().getByText("A run of this simulation is solving. Run again once it has finished.")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3 });
  });

  // Notifications (SPEC 13.8, 10.6; M22.6b): the person is asked about the browser's own
  // notifications when their first run is queued, never when the page loads, and the run is
  // watched from then under the project's and the simulation's names.
  it("asks about browser notifications once Run has queued a run, not when the page opens", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    vi.stubGlobal("Notification", { permission: "default", requestPermission });
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    // The page is open and ready to run: the bell is there, and nothing has been asked.
    expect(header().getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    expect(window.localStorage.getItem("clearfea.notifications.a")).toBeNull();
    fireEvent.click(button);
    const card = within(await screen.findByRole("dialog", { name: "Browser notifications" }));
    expect(requestPermission).not.toHaveBeenCalled();
    fireEvent.click(card.getByRole("button", { name: "Allow browser notifications" }));
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
    const kept = JSON.parse(window.localStorage.getItem("clearfea.notifications.a") ?? "{}") as { asked: boolean; watching: unknown[] };
    expect(kept.asked).toBe(true);
    expect(kept.watching).toEqual([
      {
        runId: "r1",
        projectId: "p1",
        projectName: project().name,
        simulationId: "s1",
        simulationName: simulation().name,
        number: 1,
        queuedAt: expect.any(String),
      },
    ]);
  });

  // The mesh's quality gate (M20.9a, SPEC 4.3, 4.11, 10.5 row 11): a mesh with more than 0.2 percent
  // of its elements warned runs once its warnings are acknowledged, and the run asks the API with
  // the acknowledgement; one at or below the share runs without (M20.35, ADR-265); a failed one
  // never. The mesh of these tests has 4,000 elements, so the share is 8 of them. Its one body
  // counts the same warned elements, as the mesh job writes since M20.36 (ADR-266).
  function gated(
    verdict: "pass" | "warn" | "fail",
    warned = 10,
    bodies: NonNullable<MeshView["quality"]>["bodies"] = [{ tag: 1, element: "C3D10", elements: 4000, warnedElements: warned }],
  ): MeshView["quality"] {
    return {
      shapeMin: 0.2,
      shapeMean: 0.7,
      shapeHistogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      jacobianMin: 0.9,
      bodies,
      gate: {
        verdict,
        failedElements: verdict === "fail" ? 2 : 0,
        warnedElements: warned,
        rules: [
          { id: "jacobian_fail", level: "fail", unit: "elements", label: "Jacobian ratio 0 or less, or below 0.025", count: verdict === "fail" ? 2 : 0 },
          { id: "skewness_warn", level: "warn", unit: "elements", label: "Skewness above 0.9 (tetrahedra)", count: warned },
          { id: "aspect_warn", level: "warn", unit: "elements", label: "Aspect ratio above 10", count: 0 },
        ],
      },
    };
  }

  it("runs on a mesh with more than 0.2 percent of its elements warned once its warnings are acknowledged (M20.9a, M20.35)", async () => {
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: gated("warn") }) }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    // Since M25.6 the gate's words are behind the Warnings row's ? mark, and Run asks for them.
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    expect(meshQualityLines()).toEqual([
      "The mesh's quality gate warns about 10 of its 4,000 elements (0.25 %):",
      "Skewness above 0.9 (tetrahedra): 10 elements",
      "That is more than 0.2 % of the mesh, so Run asks you to accept them.",
    ]);
    expect(settings().getByTestId("run-errors").textContent).toBe("0");
    expect(settings().queryByLabelText("Before running")).toBeNull();
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    // Cancel runs nothing; the dialog asks again at the next Run.
    fireEvent.click(button);
    const first = within(await screen.findByRole("dialog", { name: "Run with 1 warning" }));
    fireEvent.click(first.getByRole("button", { name: "Cancel" }));
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST")).toBe(false);
    fireEvent.click(button);
    await acceptAtRun((dialog) => {
      expect(dialog.getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual([
        "The mesh's quality gate warns about 10 of its 4,000 elements, 0.25 %, which is more than 0.2 % (Skewness above 0.9 (tetrahedra): 10 elements). Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
      ]);
      expect(dialog.getByRole("checkbox", { name: "I have read these warnings and run on this mesh anyway. The run records it." })).toBeTruthy();
    });
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3, acknowledgeMeshWarnings: true });
  });

  for (const [warned, share] of [
    [8, "0.2 %"],
    [1, "0.025 %"],
  ] as const) {
    it(`runs without a tick on a mesh with ${warned} of 4,000 elements warned, and still lists them above Run (M20.35)`, async () => {
      const fetchMock = serve(
        routes([simulation(supported)], {
          "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: gated("warn", warned) }) }] } },
          "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
          "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        }),
      );
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
      // The warned rows are still behind the Warnings row's ? mark, with the share of the mesh they are.
      const elements = warned === 1 ? "element" : "elements";
      await waitFor(() => expect(meshQualityLines()).toEqual([
        `The mesh's quality gate warns about ${warned} of its 4,000 elements (${share}):`,
        `Skewness above 0.9 (tetrahedra): ${warned} ${elements}`,
        "That is not more than 0.2 % of the mesh, so Run does not ask you to accept them. The run's report counts these elements, and the Quality tab shows where they are.",
      ]));
      // Nothing to accept, nothing before running, no message, and the mesh's row is not framed: its badge says it.
      expect(settings().getByTestId("run-warnings").textContent).toBe("0");
      expect(settings().queryByLabelText("Before running")).toBeNull();
      const status = within(screen.getByRole("contentinfo", { name: "Status" }));
      expect(status.getByRole("button", { name: /^Messages/ }).getAttribute("aria-label")).not.toMatch(/warning/);
      expect(tree().getByRole("button", { name: /^Mesh 1, / }).classList.contains("tree-row-warned")).toBe(false);
      // Run starts at once, and asks the API with no acknowledgement.
      const button = settings().getByRole("button", { name: "Run" });
      await waitFor(() => expect(button).toHaveProperty("disabled", false));
      fireEvent.click(button);
      expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
      const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3 });
    });
  }

  // One body warned through and through while the mesh is under its share (M20.36, ADR-266): a thin
  // pad of 100 elements with 8 warned on a block of 3,900 with none is 0.2 % of the mesh and 8 % of
  // the pad, so the run waits for the tick and the words name the pad.
  const padded: NonNullable<MeshView["quality"]>["bodies"] = [
    { tag: 1, element: "C3D10", elements: 3900, warnedElements: 0 },
    { tag: 2, element: "C3D10", elements: 100, warnedElements: 8 },
  ];

  it("holds a run on a mesh under the share when one body has more than 5 percent of its elements warned (M20.36)", async () => {
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: gated("warn", 8, padded) }) }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    expect(meshQualityLines()).toEqual([
      "The mesh's quality gate warns about 8 of its 4,000 elements (0.2 %):",
      "Skewness above 0.9 (tetrahedra): 8 elements",
      "Body 2 has 8 of its 100 elements outside a warning limit (8 %), more than 5 % of the body, so Run asks you to accept them.",
    ]);
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await acceptAtRun((dialog) =>
      expect(dialog.getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual([
        "The mesh's quality gate warns about 8 of its 4,000 elements, 0.2 % (Skewness above 0.9 (tetrahedra): 8 elements). Body 2 has 8 of its 100 elements outside a warning limit (8 %), more than 5 % of the body. Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.",
      ]),
    );
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3, acknowledgeMeshWarnings: true });
  });

  it("runs without a tick on an assembly whose bodies are each at 5 percent or less, and names the body with the most (M20.36)", async () => {
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": {
          status: 200,
          json: {
            meshes: [
              {
                meshId: "mesh-1",
                mesh: mesh({
                  quality: gated("warn", 6, [
                    { tag: 1, element: "C3D10", elements: 3900, warnedElements: 1 },
                    { tag: 2, element: "C3D10", elements: 100, warnedElements: 5 },
                  ]),
                }),
              },
            ],
          },
        },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() =>
      expect(meshQualityLines()).toContain(
        "That is not more than 0.2 % of the mesh, and no body has more than 5 % of its elements warned (the most, body 2: 5 of its 100, 5 %), so Run does not ask you to accept them. The run's report counts these elements, and the Quality tab shows where they are.",
      ),
    );
    expect(settings().getByTestId("run-warnings").textContent).toBe("0");
    expect(settings().queryByLabelText("Before running")).toBeNull();
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3 });
  });

  it("holds a run on an assembly meshed before bodies were counted, and says why (M20.36)", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": {
          status: 200,
          json: {
            meshes: [
              {
                meshId: "mesh-1",
                mesh: mesh({
                  quality: gated("warn", 2, [
                    { tag: 1, element: "C3D10", elements: 3900 },
                    { tag: 2, element: "C3D10", elements: 100 },
                  ]),
                }),
              },
            ],
          },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() =>
      expect(meshQualityLines()).toContain(
        "The mesh was made before ClearFEA counted warned elements body by body, and whether one of its bodies has more than 5 % of its elements warned cannot be told until the mesh is generated again, so Run asks you to accept them.",
      ),
    );
    expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run");
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    expect(await screen.findByRole("dialog", { name: "Run with 1 warning" })).toBeTruthy();
  });

  it("says a swept mesh is of 20-node hexahedra, in its panel and in the record of its run (M22.26)", async () => {
    const swept = mesh({ quality: gated("pass", 0, [{ tag: 1, element: "C3D20", elements: 4000 }]) });
    const solved = run({ status: "succeeded", stage: null, finishedAt: "2026-10-15T12:01:00.000Z" });
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: swept }] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [{ ...solved, mesh: { ...solved.mesh, elementTypes: ["C3D20"] } }] } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Mesh 1/ }));
    expect(await settings().findByText("Second (20-node hexahedra)")).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: /^Run 1, / }));
    const record = within(await settings().findByLabelText("Run record"));
    expect(record.getByText("5 mm, quadratic hexahedra (20 nodes); 4,000 elements, 7,108 nodes")).toBeTruthy();
  });

  it("never runs on a failed mesh, and names the rows that failed (M20.9a)", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: gated("fail") }) }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const list = within(await settings().findByLabelText("Before running"));
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "The mesh fails its quality gate, so it cannot be solved (Jacobian ratio 0 or less, or below 0.025: 2 elements). Refine the mesh where these are, with a smaller size there or a smaller global size, and mesh again.",
    ]);
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    expect(settings().getByTestId("run-errors").textContent).toBe("1");
    expect(settings().queryByTestId("mesh-quality-hint")).toBeNull();
    // An Error blocks without the dialog: the ribbon's Run is greyed too (M25.6).
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: /^Solve/ }));
    expect(within(screen.getByRole("toolbar", { name: "Ribbon" })).getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Bodies meshed without proximity capture (M20.29, ADR-254; M20.25's record on the body): the
  // user is told above the Run button and in Messages, in both modes, and nothing waits for it.
  function withProximity(code: "proximity_off" | "narrow_gaps_left_out"): MeshView["quality"] {
    return {
      shapeMin: 0.2,
      shapeMean: 0.7,
      shapeHistogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      jacobianMin: 0.9,
      gate: { verdict: "pass", failedElements: 0, warnedElements: 0, rules: [] },
      bodies: [{ tag: 1, element: "C3D10", elements: 4000, proximity: { code, text: "Proximity capture off: sized across the whole faces around its 12 narrow gaps." } }],
    };
  }
  const THIN_WALLS =
    "To keep the mesh under its limit of elements, Body 1 was meshed without proximity capture, the setting that puts elements across thin walls " +
    "and narrow gaps. Its thin walls may have only one element across them, and with one element across a wall the results there can be well off, " +
    "most of all where the wall bends. To refine a wall, add a Face size on its faces on the Mesh tab (half the wall's thickness gives about two " +
    "elements across) and generate the mesh again. The Statistics tab at the bottom of the screen gives the reason for each body.";

  for (const mode of ["advanced", "simple"] as const) {
    it(`warns of bodies meshed without proximity capture above Run and in Messages, and runs once it is ticked, in ${mode} mode (M20.29, M21.8)`, async () => {
      const fetchMock = serve(
        routes([simulation(supported)], {
          "GET /api/profile": {
            status: 200,
            json: {
              profile: {
                id: "a",
                login: "alice",
                name: "Alice",
                email: null,
                picture: null,
                defaultUnitSystem: "metric-mm",
                titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
                firstRunSeenAt: "2026-10-14T12:00:00.000Z",
                signIn: "password",
                createdAt: "2026-10-14T12:00:00.000Z",
                interfaceMode: mode,
              },
            },
          },
          "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: withProximity("proximity_off") }) }] } },
          "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
          "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        }),
      );
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
      await waitFor(() => expect(modeShown()).toBe(mode === "simple" ? "Simple" : "Advanced"));
      // Counted on the Warnings row; it is not the quality gate's, and Run asks for it (M21.8, ADR-310; M25.6).
      await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
      expect(settings().queryByTestId("mesh-quality-hint")).toBeNull();
      expect(settings().queryByLabelText("Before running")).toBeNull();
      // In Messages as a Warning of the pre-run checks, and the mesh's row carries the orange outline.
      const status = within(screen.getByRole("contentinfo", { name: "Status" }));
      await waitFor(() => expect(status.getByRole("button", { name: /^Messages: / }).getAttribute("aria-label")).toBe("Messages: 1 warning"));
      expect(tree().getByRole("button", { name: /^Mesh 1, / }).classList.contains("tree-row-warned")).toBe(true);
      fireEvent.click(status.getByRole("button", { name: /^Messages: / }));
      const row = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" })).getAllByRole("row")[1] as HTMLElement;
      expect(row.textContent).toBe(`Warnings${THIN_WALLS}Pre-run checkGo to object`);
      // Run asks in the dialog, then asks the API with the Warning's id.
      const button = settings().getByRole("button", { name: "Run" });
      expect(button).toHaveProperty("disabled", false);
      fireEvent.click(button);
      await acceptAtRun((dialog) => {
        expect(dialog.getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual([THIN_WALLS]);
        expect(dialog.getByRole("checkbox", { name: "I have read this Warning and run anyway. The run records it." })).toBeTruthy();
      });
      expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
      const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3, acknowledgeWarnings: ["m1:proximity"] });
    });
  }

  // The dialog at Run (M25.6, ADR-348 item 6): the exit of its task. What is sent is what the
  // boxes under Solver sent before it, byte for byte.
  const posts = (fetchMock: ReturnType<typeof serve>) =>
    fetchMock.mock.calls.filter(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST").map(([, init]) => String(init?.body));
  const failedRun = () =>
    run({
      status: "failed",
      stage: null,
      problem: "Body 1 has no material. Assign a material to it.",
      failure: { category: "user_fault", cause: "setup_invalid" },
      usage: { seconds: 3, counted: true },
      finishedAt: "2026-10-15T12:01:00.000Z",
    });

  it("sends, for the mesh gate, a Warning of the mesh and one of the setup together, the acknowledgements the boxes sent (M25.6)", async () => {
    const soft: SimulationSpec = {
      ...supported,
      materials: supported.materials.map((m) => ({ ...m, youngsModulus: { value: 200, unit: "MPa" } })),
    };
    const quality = { ...gated("warn"), bodies: withProximity("proximity_off")?.bodies } as MeshQuality;
    const fetchMock = serve(
      routes([simulation(soft)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality }) }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("3 to accept at Run"));
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Run with 3 warnings" }));
    const words = dialog.getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent ?? "");
    expect(words).toEqual([
      expect.stringMatching(/^Young's modulus of material "Steel" is 200 MPa, outside /),
      THIN_WALLS,
      expect.stringMatching(/^The mesh's quality gate warns about 10 of its 4,000 elements, 0\.25 %/),
    ]);
    // Without the tick nothing is sent: the button is greyed, and pressing it does nothing.
    const accept = dialog.getByRole("button", { name: "Accept and run" });
    expect(accept).toHaveProperty("disabled", true);
    fireEvent.click(accept);
    expect(posts(fetchMock)).toEqual([]);
    fireEvent.click(dialog.getByRole("checkbox", { name: "I have read these Warnings and run anyway. The run records them." }));
    fireEvent.click(accept);
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    // The ids are runChecks' own, in its order, each setup Warning's carrying its words' fingerprint.
    const sanity = runChecks({ spec: soft, topology, held: null, mesh: null, length: (m) => `${m} m` }).filter((c) => c.id.startsWith("sanity:"));
    expect(sanity.map((c) => c.message)).toEqual([words[0]]);
    expect(sanity[0]?.id.endsWith(`@${wordsFingerprint(words[0] ?? "")}`)).toBe(true);
    expect(posts(fetchMock)).toEqual([
      JSON.stringify({ stopMultiplier: 3, acknowledgeMeshWarnings: true, acknowledgeWarnings: [sanity[0]?.id, "m1:proximity"] }),
    ]);
  });

  it("runs nothing on Cancel, Esc or a press beside the dialog, and asks no more for Warnings it was given (M25.6)", async () => {
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: withProximity("proximity_off") }) }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: failedRun() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Run with 1 warning" })).getByRole("button", { name: "Cancel" }));
    fireEvent.click(button);
    fireEvent.keyDown(await screen.findByRole("dialog", { name: "Run with 1 warning" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posts(fetchMock)).toEqual([]);
    // The ribbon's Run asks the same.
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: /^Solve/ }));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Ribbon" })).getByRole("button", { name: "Run" }));
    await acceptAtRun();
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    // Accepted for the Warnings as they are, Run again asks nothing and sends the same.
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    expect(settings().getByTestId("run-warnings").textContent).toBe("1 accepted");
    fireEvent.click(settings().getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(fetchMock)).toEqual([
      JSON.stringify({ stopMultiplier: 3, acknowledgeWarnings: ["m1:proximity"] }),
      JSON.stringify({ stopMultiplier: 3, acknowledgeWarnings: ["m1:proximity"] }),
    ]);
  });

  it("asks again when a Warning is added and when a Warning's words change (M25.6)", async () => {
    const { route } = saves();
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: withProximity("proximity_off") }) }] } },
        "PUT /api/simulations/s1/spec": route,
        "POST /api/simulations/s1/runs": { status: 201, json: { run: failedRun() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const run1 = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(run1).toHaveProperty("disabled", false));
    fireEvent.click(run1);
    await acceptAtRun();
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    // A Warning added: Young's modulus typed as 0.2 GPa.
    const modulus = async (value: string) => {
      fireEvent.click(tree().getByRole("button", { name: /^Steel,/ }));
      fireEvent.change(await settings().findByLabelText("Young's modulus"), { target: { value } });
      fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    };
    await modulus("0.2");
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("2 to accept at Run"));
    fireEvent.click(settings().getByRole("button", { name: "Run again" }));
    await acceptAtRun((dialog) =>
      expect(dialog.getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual([
        expect.stringMatching(/^Young's modulus of material "Steel" is 0\.2 GPa, outside /),
        THIN_WALLS,
      ]),
    );
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(2));
    // Its words changed: 0.3 GPa.
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    expect(settings().getByTestId("run-warnings").textContent).toBe("2 accepted");
    await modulus("0.3");
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("2 to accept at Run"));
    fireEvent.click(settings().getByRole("button", { name: "Run again" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Run with 2 warnings" }));
    expect(dialog.getAllByRole("listitem")[0]?.textContent).toMatch(/^Young's modulus of material "Steel" is 0\.3 GPa, outside /);
    expect(posts(fetchMock)).toHaveLength(2);
  });

  // A setup whose displacement a scale kept as typed: one Warning with Keep as typed.
  const pulled: SimulationSpec = (() => {
    const base = {
      ...supported,
      supports: [
        ...supported.supports,
        { id: "moved", type: "displacement", name: "Pulled", faces: [7], x: { value: 0.2, unit: "mm" }, y: "free", z: "free" },
      ],
    } as unknown as SimulationSpec;
    const scaled = scaleSetup(base, 2).spec;
    return { ...scaled, mesh: supported.mesh };
  })();

  it("closes when Keep as typed ends its last Warning, and does not open by itself for a later one (M25.6, second read)", async () => {
    const { route } = saves();
    const fetchMock = serve(
      routes([simulation(pulled)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "PUT /api/simulations/s1/spec": route,
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Run with 1 warning" }));
    // Keyboard: the Warnings have the keys first, and a screen reader hears them with the note,
    // before the box (the second read of M25.6). Tab reaches the list's buttons, then the box.
    const list = dialog.getByRole("list", { name: "Read this Warning before the run:" });
    expect(document.activeElement).toBe(list);
    const described = (screen.getByRole("dialog", { name: "Run with 1 warning" }).getAttribute("aria-describedby") ?? "").split(" ");
    expect(described).toContain(list.id);
    expect(described.map((id) => document.getElementById(id)?.textContent ?? "").join(" ")).toContain("The setup can be solved.");
    fireEvent.keyDown(list, { key: "Tab", shiftKey: true });
    expect(document.activeElement, "Shift+Tab from the list goes round to the dialog's last control").toBe(dialog.getByRole("button", { name: "Cancel" }));
    fireEvent.click(dialog.getByRole("button", { name: "Keep as typed" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Run with/ })).toBeNull());
    expect(posts(fetchMock)).toEqual([]);
    // Later, without pressing Run, a Warning appears: Young's modulus typed as 0.2 GPa.
    fireEvent.click(tree().getByRole("button", { name: /^Steel,/ }));
    fireEvent.change(await settings().findByLabelText("Young's modulus"), { target: { value: "0.2" } });
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    expect(screen.queryByRole("dialog", { name: /^Run with/ }), "no Run was pressed").toBeNull();
  });

  it("asks again, unticked, for the Warnings left when one is kept as typed in the dialog (M25.6)", async () => {
    const { route } = saves();
    const soft: SimulationSpec = { ...pulled, materials: pulled.materials.map((m) => ({ ...m, youngsModulus: { value: 200, unit: "MPa" } })) };
    const fetchMock = serve(
      routes([simulation(soft)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "PUT /api/simulations/s1/spec": route,
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("2 to accept at Run"));
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    let dialog = within(await screen.findByRole("dialog", { name: "Run with 2 warnings" }));
    fireEvent.click(dialog.getByRole("checkbox"));
    fireEvent.click(dialog.getByRole("button", { name: "Keep as typed" }));
    dialog = within(await screen.findByRole("dialog", { name: "Run with 1 warning" }));
    expect((dialog.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(dialog.getByRole("button", { name: "Accept and run" })).toHaveProperty("disabled", true);
    fireEvent.click(dialog.getByRole("checkbox"));
    fireEvent.click(dialog.getByRole("button", { name: "Accept and run" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    const body = JSON.parse(posts(fetchMock)[0] ?? "{}");
    expect(body.acknowledgeMeshWarnings).toBeUndefined();
    expect(body.acknowledgeWarnings).toHaveLength(1);
    expect(String(body.acknowledgeWarnings[0])).toMatch(/^sanity:/);
  });

  it("opens from the command search's Run and sends nothing until accepted (M25.6)", async () => {
    const fetchMock = serve(
      routes([simulation(pulled)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
    const field = within(screen.getByRole("dialog", { name: "Search commands" })).getByRole("combobox", { name: "Search commands" });
    fireEvent.change(field, { target: { value: "run" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const dialog = within(await screen.findByRole("dialog", { name: "Run with 1 warning" }));
    expect(posts(fetchMock)).toEqual([]);
    // Esc in the dialog closes only it.
    fireEvent.keyDown(dialog.getByRole("checkbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posts(fetchMock)).toEqual([]);
  });

  it("stops a run whose supports leave the part free to move, and lists a Warning of a value out of range (M21.8)", async () => {
    // Frictionless on the flat face alone holds it along its normal only: the part can still slide.
    const sliding: SimulationSpec = {
      ...supported,
      materials: supported.materials.map((m) => ({ ...m, youngsModulus: { value: 200, unit: "MPa" } })),
      supports: [{ id: "frictionless-1", type: "frictionless", name: "Base", faces: [3] }],
    };
    serve(
      routes([simulation(sliding)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const before = within(await settings().findByLabelText("Before running"));
    await waitFor(() =>
      expect(before.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
        expect.stringMatching(/^The supports do not hold the part in place: it can still slide along x, slide along y and turn about the z axis\. /),
      ]),
    );
    expect(settings().getByTestId("run-errors").textContent).toBe("1");
    expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run");
    // The supports stop it without the dialog, whatever the Warnings (M25.6).
    const button = settings().getByRole("button", { name: "Run" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists the same checks in Messages from Solve's Check model, with what stops a run above them, and queues nothing (M21.9)", async () => {
    const sliding: SimulationSpec = {
      ...supported,
      materials: supported.materials.map((m) => ({ ...m, youngsModulus: { value: 200, unit: "MPa" } })),
      supports: [{ id: "frictionless-1", type: "frictionless", name: "Base", faces: [3] }],
    };
    const fetchMock = serve(
      routes([simulation(sliding)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: /^Solver,/ });
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: /^Solve/ }));
    const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
    // The supports' check reads the display mesh, which arrives after the setup.
    await waitFor(() => expect(screen.getByRole("button", { name: /^Messages: / }).getAttribute("aria-label")).toBe("Messages: 1 error, 1 warning"));
    fireEvent.click(within(ribbon.getByRole("group", { name: "Check commands" })).getByRole("button", { name: "Check model" }));
    const pane = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("tabpanel"));
    expect(pane.getByRole("status").textContent).toBe("Checked before a run: one thing stops it, listed below. Read the Warning too.");
    const rows = within(pane.getByRole("table", { name: "Messages" })).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^ErrorsThe supports do not hold the part in place: .*Pre-run checkGo to object$/),
      expect.stringMatching(/^WarningsYoung's modulus of material "Steel" is 200 MPa, outside .*Pre-run checkGo to object$/),
    ]);
    // An error in the Solver panel, in Messages and on the tree alike (M22.34).
    expect(tree().getByRole("button", { name: /^Supports/ }).getAttribute("aria-label")).toBe("Supports, has a problem");
    // Nothing was queued and no run was asked for.
    expect(fetchMock.mock.calls.some(([path, init]) => init?.method === "POST" && String(path).includes("/runs"))).toBe(false);
  });

  it("stops a run on a bearing load its faces cannot carry, on the load, in Messages and at Run, until the force is changed (M22.34)", async () => {
    const kN = (value: number) => ({ value, unit: "kN" });
    const pinned = (z: number): SimulationSpec => ({
      ...supported,
      loads: [{ id: "pin", type: "bearing", name: "Pin", faces: [7], x: kN(z === 0 ? 2 : 0), y: kN(0), z: kN(z) }],
    });
    // A preparation of its own: the check keeps each one's display mesh once read, and the first's is the shared fixture.
    const files = {
      "GET /api/geometries/g1/preparations/prep-bored/topology": { status: 200, json: topology },
      "GET /api/geometries/g1/preparations/prep-bored/display": { status: 200, bytes: encodeDisplay(boredFaces()) },
      "GET /api/geometries/g1/preparations": { status: 200, json: { preparations: [], currentPreparationId: "prep-bored" } },
      "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
      "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
    };
    serve(routes([{ ...simulation(pinned(-2)), preparationId: "prep-bored" }], files));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const words = /^Bearing load "Pin" acts along the axis of its faces, \(0, 0, -?1\)\. .* Use a Force on the same faces or on the shoulder that takes it, or enter a force at right angles to the axis\.$/;
    const before = within(await settings().findByLabelText("Before running"));
    await waitFor(() => expect(before.getAllByRole("listitem").map((item) => item.textContent)).toEqual([expect.stringMatching(words)]));
    expect(settings().getByTestId("run-errors").textContent).toBe("1");
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    // Red on the load and on its group, an error in Messages, which opens the load; its panel says why.
    const row = (name: RegExp) => tree().getByRole("button", { name }).getAttribute("aria-label");
    expect(row(/^Loads/)).toMatch(/, has a problem$/);
    const count = within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", { name: /^Messages: / });
    expect(count.getAttribute("aria-label")).toBe("Messages: 1 error");
    fireEvent.click(count);
    const message = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" })).getAllByRole("row")[1] as HTMLElement;
    expect(message.textContent).toMatch(/^ErrorsBearing load "Pin" acts along the axis/);
    fireEvent.click(within(message).getByRole("button", { name: "Go to object" }));
    expect(await settings().findByText(words)).toBeTruthy();
    expect(row(/^Pin/)).toBe("Pin, has a problem");
    cleanup();

    serve(routes([{ ...simulation(pinned(0)), preparationId: "prep-bored" }], files));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    expect(await settings().findByRole("button", { name: "Run" })).toHaveProperty("disabled", false);
    expect(settings().queryByLabelText("Before running")).toBeNull();
    expect(tree().getByRole("button", { name: /^Loads/ }).getAttribute("aria-label")).toBe("Loads, complete");
  });

  it("opens the mesh from the Warning (M20.29)", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: withProximity("proximity_off") }) }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    fireEvent.click(await settings().findByRole("button", { name: "Run" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Run with 1 warning" })).getByRole("button", { name: "Go to the mesh" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await settings().findByRole("button", { name: "Generate mesh" })).toBeTruthy();
  });

  it("does not warn for a body that only lost its narrowest gaps, or for a mesh the settings have moved on from (M20.29)", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ quality: withProximity("narrow_gaps_left_out") }) }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    expect(await settings().findByRole("button", { name: "Run" })).toHaveProperty("disabled", false);
    expect(settings().getByTestId("run-warnings").textContent).toBe("0");
    cleanup();

    // A mesh made at another size is not the one a run would use: the run is stopped until the
    // mesh is made again, and the old mesh's Warning is not shown.
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": {
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ size: { value: 9, unit: "mm" }, quality: withProximity("proximity_off") }) }] },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    expect(within(await settings().findByLabelText("Before running")).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "The mesh settings changed after the mesh was made. Generate the mesh again.",
    ]);
    expect(settings().getByTestId("run-warnings").textContent).toBe("0");
  });

  it("runs with the stop limit the user sets, and refuses one out of range (M8.3)", async () => {
    const slow: RunEstimate = { ...ESTIMATE, seconds: 112 };
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": { status: 200, json: { estimate: slow } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await settings().findByRole("region", { name: "Estimate" });
    const limit = settings().getByRole("textbox", { name: "Stop limit" });
    const hint = settings().getByTestId("stop-limit-hint");
    expect(hint.textContent).toBe("The run is stopped if it is still solving after 5:36, and the time it used counts as solver time used.");
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.change(limit, { target: { value: "25" } });
    // Out of range, the row says what to enter in its own reason line (M25.6).
    expect(settings().getByText("Enter a multiplier from 0.25 to 20.")).toBeTruthy();
    expect(settings().getByTestId("stops-after").textContent).toBe("–");
    expect(button).toHaveProperty("disabled", true);
    fireEvent.change(limit, { target: { value: "1.5" } });
    expect(settings().queryByText("Enter a multiplier from 0.25 to 20.")).toBeNull();
    expect(hint.textContent).toBe("The run is stopped if it is still solving after 2:48, and the time it used counts as solver time used.");
    expect(button).toHaveProperty("disabled", false);
    fireEvent.click(button);
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 1.5 });
  });

  it("reads a decimal comma in the stop limit, and refuses one that could mark thousands (M24.38)", async () => {
    const slow: RunEstimate = { ...ESTIMATE, seconds: 112 };
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": { status: 200, json: { estimate: slow } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await settings().findByRole("region", { name: "Estimate" });
    const limit = settings().getByRole("textbox", { name: "Stop limit" }) as HTMLInputElement;
    // Not the browser's number box, which drops a comma in English and makes 1,5 into 15.
    expect(limit.type).toBe("text");
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.change(limit, { target: { value: "1,250" } });
    expect(
      settings().getByText("1,250 can be read two ways. Type 1250 if the comma marks thousands, or 1.250 if it marks decimals."),
    ).toBeTruthy();
    expect(button).toHaveProperty("disabled", true);
    fireEvent.change(limit, { target: { value: "1,5" } });
    expect(settings().getByText("= 1.5")).toBeTruthy();
    expect(settings().getByTestId("stops-after").textContent).toBe("2 min 48 s");
    fireEvent.blur(limit);
    expect(limit.value).toBe("1.5");
    fireEvent.click(button);
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 1.5 });
  });

  it("shows the lane a run would go in, when it would start and the lane's stop (M23.2b)", async () => {
    const slow: RunEstimate = { ...ESTIMATE, seconds: 50 };
    const limits = [
      { lane: "quick", admitSeconds: 60, stopSeconds: 120, memoryBytes: 6 * GiB, dofs: 190_000, elements: 45_000 },
      { lane: "standard", admitSeconds: 300, stopSeconds: 450, memoryBytes: 14 * GiB, dofs: 590_000, elements: 140_000 },
    ];
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": {
          status: 200,
          json: { estimate: slow, lanes: { lane: "quick", refusal: null, expectedStartSeconds: 170, limits } },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const estimate = within(await settings().findByRole("region", { name: "Estimate" }));
    expect(estimate.getByTestId("estimate-lane").textContent).toBe("Quick");
    expect(estimate.getByTestId("estimate-start").textContent).toBe("in about 3 minutes");
    // 3 × 50 s is over the quick lane's 2 min: the lane's stop is the run's.
    expect(estimate.getByTestId("stops-after").textContent).toBe("2 min · the quick lane's stop");
    expect(settings().getByTestId("stop-limit-hint").textContent).toBe(
      "The run is stopped if it is still solving after 2:00, the stop time of its lane; the time it used then does not count.",
    );
    const limit = settings().getByRole("textbox", { name: "Stop limit" });
    fireEvent.change(limit, { target: { value: "2" } });
    expect(estimate.getByTestId("stops-after").textContent).toBe("1 min 40 s");
    await waitFor(() => expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", false));
  });

  it("refuses a run over the standard lane before it is queued, in the API's words (M23.2b, SPEC 10.5 row 12)", async () => {
    const refusal =
      "The run is estimated at about 9 min of solving, over the standard lane's 5 min by about 4 min. A model like this one may have about 590,000 degrees of freedom in the standard lane for this analysis with PaStiX, about 140,000 10-node elements; it has 1,065,000, in 250,000. Make the mesh coarser, or choose another equation solver.";
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ nodeCount: 355_000 }) }] } },
        "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": {
          status: 200,
          json: {
            estimate: { ...ESTIMATE, seconds: 540 },
            lanes: {
              lane: null,
              refusal,
              expectedStartSeconds: null,
              limits: [{ lane: "standard", admitSeconds: 300, stopSeconds: 450, memoryBytes: 14 * GiB, dofs: 590_000, elements: 140_000 }],
            },
          },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const estimate = within(await settings().findByRole("region", { name: "Estimate" }));
    expect(estimate.getByTestId("estimate-lane").textContent).toBe("None: over the standard lane");
    // The model is over the solver's own ceiling too: the lane's size is the one this server takes (M24.34).
    expect(settings().queryByText(/PaStiX takes up to about/)).toBeNull();
    expect(estimate.queryByTestId("estimate-start")).toBeNull();
    // The API's words, then the coarser mesh that fits, with its button (M24.39).
    await waitFor(() => {
      const items = within(settings().getByLabelText("Before running")).getAllByRole("listitem");
      expect(items.map((item) => item.querySelector(".ui-notice-text button")?.textContent)).toEqual([refusal]);
    });
    expect(settings().getByRole("button", { name: /^Use a global size of [\d.]+ mm$/ })).toBeTruthy();
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST")).toBe(false);
  });

  it("shows a run stopped at its limit, and its limit in the record (M8.3)", async () => {
    const problem =
      "The run reached its stop limit of 30 s (0.5 × the estimated time) and was stopped after 35 s. The time it used counts as solver time used. If it needs longer, raise the stop limit and run it again; a coarser mesh or a faster solver also shortens it.";
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                status: "stopped",
                stage: null,
                progress: null,
                problem,
                stopLimit: { multiplier: 0.5, seconds: 30 },
                usage: { seconds: 35, counted: true },
                files: ["deck.inp", "solver.log"],
                finishedAt: "2026-10-17T07:00:35.000Z",
                acknowledgedWarnings: ["Body 1 was meshed without proximity capture."],
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, incomplete" }));
    const record = within(await settings().findByLabelText("Run record"));
    expect(tree().getByRole("button", { name: "Run 1, incomplete" }).getAttribute("title")).toBe(problem);
    expect(record.getByText("30 s")).toBeTruthy();
    expect(record.getByText("(0.5 × the estimated time)")).toBeTruthy();
    expect(record.getByTestId("run-solve-time").textContent).toBe("35 s");
    // The deck's units and the Warnings acknowledged when it started (M21.8, ADR-310).
    expect(record.getByTestId("run-deck-units").textContent).toBe("SI (m, kg, s, N, Pa)");
    expect(within(record.getByTestId("run-acknowledged")).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Body 1 was meshed without proximity capture.",
    ]);
  });

  it("runs on the recommended size without naming one, and says when no size has enough memory (M18.4)", async () => {
    const tight: RunEstimate = {
      ...ESTIMATE,
      memoryBytes: 20 * GiB,
      sizes: ESTIMATE.sizes.map((s) => ({ ...s, fits: false })),
      recommended: null,
    };
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": { status: 200, json: { estimate: tight } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const estimate = within(await settings().findByRole("region", { name: "Estimate" }));
    expect(settings().queryByRole("combobox", { name: "Machine size" })).toBeNull();
    expect(
      estimate.getByText(
        "By the estimate no solver slot has enough memory for this mesh, so the run may stop for lack of memory, and the time it used then counts. A coarser mesh, or linear elements, needs less.",
      ),
    ).toBeTruthy();
    const button = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3 });
  });

  it("shows a solving run's time against the estimate, and cancels it (M8.2)", async () => {
    const running = run({
      slot: { slotClass: "solve", host: null },
      estimate: ESTIMATE,
      stopLimit: { multiplier: 3, seconds: 90 },
      stage: "solving",
      progress: { startedAt: "2026-10-17T07:00:00.000Z", elapsedMs: 65_400, cancelling: false },
    });
    const cancelling = run({ ...running, progress: { ...(running.progress as RunProgress), cancelling: true } });
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [running] } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        "POST /api/runs/r1/cancel": { status: 200, json: { run: cancelling } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, incomplete" }));
    const job = within(await settings().findByRole("region", { name: "Running job" }));
    expect(job.getByRole("status", { name: "Run stage" }).textContent).toBe("Solver: solving…");
    expect(job.getByTestId("run-elapsed").textContent).toBe("1:05 of about 3 s estimated");
    expect(job.queryByTestId("run-cost-so-far")).toBeNull();
    expect(job.getByTestId("run-stop-limit").textContent).toBe("1:30 (3 × the estimate)");
    expect(job.getByText(/the time the run has used counts as solver time used\. It carries on if you close the browser\./)).toBeTruthy();
    fireEvent.click(job.getByRole("button", { name: "Cancel the run" }));
    expect(await job.findByText(/^Cancelling: the solver stops/)).toBeTruthy();
    expect(job.getByRole("button", { name: "Cancel the run" })).toHaveProperty("disabled", true);
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/runs/r1/cancel" && init?.method === "POST")).toBe(true);
  });

  it("says a run waiting for the solver counts nothing if cancelled, and shows a cancelled run (M8.2)", async () => {
    const problem = "You cancelled the run before the solver started, so no solver time was counted. Run it again for results.";
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [run()] } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        "POST /api/runs/r1/cancel": {
          status: 200,
          json: {
            run: run({
              status: "cancelled",
              stage: null,
              progress: null,
              problem,
              usage: { seconds: 0, counted: false },
              finishedAt: "2026-10-17T07:00:01.000Z",
            }),
          },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, incomplete" }));
    const job = within(await settings().findByRole("region", { name: "Running job" }));
    expect(job.queryByTestId("run-elapsed")).toBeNull();
    expect(job.getByText(/Cancelled before the solver starts, the run counts no solver time\./)).toBeTruthy();
    fireEvent.click(job.getByRole("button", { name: "Cancel the run" }));
    await waitFor(() => expect(settings().queryByRole("region", { name: "Running job" })).toBeNull());
    expect(tree().getByRole("button", { name: "Run 1, incomplete" }).getAttribute("title")).toBe(problem);
    expect(
      within(settings().getByLabelText("Run record")).getByText("None: the run was cancelled before the solver started."),
    ).toBeTruthy();
    // A run that ended without results opens on its record (M25.7a).
    expect(settings().getByRole("button", { name: "Run record" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    expect(settings().getByRole("button", { name: "Run again" })).toHaveProperty("disabled", false);
  });

  it("chooses the solver, PaStiX first, saves it and estimates for it, warning about the iterative ones", async () => {
    const { sent, route } = saves();
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "PUT /api/simulations/s1/spec": route,
        "GET /api/simulations/s1/estimate?solver=iterative_cholesky&analysis=linear_static": {
          status: 200,
          json: { estimate: { ...ESTIMATE, solver: "iterative_cholesky" } },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const solver = (await settings().findByRole("combobox", { name: "Equation solver" })) as HTMLSelectElement;
    expect(solver.value).toBe("pastix");
    expect([...solver.options].map((o) => o.value)).toEqual(["pastix", "spooles", "iterative_cholesky", "iterative_scaling"]);
    // The list names each solver and its kind; each one's limit is behind the row's ? mark (M25.6).
    expect(solver.options[0]?.text).toBe("PaStiX (direct)");
    expect(settings().getByTestId("solver-limits").querySelector('[data-solver-limit="pastix"]')?.textContent).toBe(
      `PaStiX (direct, fastest), up to about ${blockDofs("pastix")} degrees of freedom`,
    );
    // With the elements such a block has, and how a run is judged (M24.34, ADR-398).
    expect(settings().getByTestId("solver-limits").textContent).toContain(
      "The sizes are for a solid block of 10-node elements on a 17 GB machine: with PaStiX, about 150,000 elements. A run is accepted by the memory and time its own mesh's degrees of freedom need with the solver and the analysis, so a thin-walled part may have more. A node has 3 degrees of freedom.",
    );
    expect(settings().queryByText(/Iterative solvers stop at a fixed relative residual/)).toBeNull();
    fireEvent.change(solver, { target: { value: "iterative_cholesky" } });
    expect(settings().getByText(ITERATIVE_ACCURACY_NOTE)).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.solver).toBe("iterative_cholesky"));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([path]) => path === "/api/simulations/s1/estimate?solver=iterative_cholesky&analysis=linear_static")).toBe(
        true,
      ),
    );
  });

  it("refuses a model of more degrees of freedom than the solver takes before running (M24.34)", async () => {
    const nodes = estimatorTable.analyses.linear_static.pastix.fittedNodes[1] + 1;
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ nodeCount: nodes }) }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const { elementCount } = mesh();
    const problem = solverLimitProblem("pastix", { order: 2, elements: elementCount ?? 0, nodes }) ?? "none";
    expect(await settings().findByText(problem)).toBeTruthy();
    expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
  });

  it("offers the fineness that fits beside a mesh too large to run, and sets it in the Mesh panel (M24.39)", async () => {
    const nodes = estimatorTable.analyses.linear_static.pastix.fittedNodes[1] + 1;
    const large = { nodeCount: nodes, elementCount: Math.round(nodes / 1.45) };
    const spec: SimulationSpec = { ...supported, mesh: { size: null, order: 2, sizing: { preset: "mechanical", fineness: 5 } } };
    const { sent, route } = saves();
    serve(
      routes([simulation(spec)], {
        "PUT /api/simulations/s1/spec": route,
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
        "GET /api/jobs/room": { status: 200, json: { room: { seconds: 300, memoryBytes: estimatorTable.limitMemoryBytes, threads: "standard" } } },
        "GET /api/simulations/s1/meshes": {
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ ...large, size: null, sizing: sizingParams({ preset: "mechanical", fineness: 5 }) }) }] },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const problem = solverLimitProblem("pastix", { order: 2, elements: large.elementCount, nodes }) ?? "none";
    const words = await settings().findByText(problem);
    const note = words.closest<HTMLElement>("[role=note]");
    if (note === null) throw new Error("no note");
    const said = note.querySelector(".ui-notice-text")?.textContent ?? "";
    expect(said).toMatch(/Fineness \d would give about [\d,]+ elements, which should fit\.$/);
    const fits = /Fineness (\d) would give about ([\d,]+) elements, which should fit\.$/.exec(said);
    expect(Number(fits?.[1])).toBeLessThan(5);
    fireEvent.click(within(note).getByRole("button", { name: `Use fineness ${fits?.[1]}` }));
    // The Mesh panel, with the fineness set: Generate is the next step there.
    expect((await settings().findByLabelText("Fineness")) as HTMLInputElement).toHaveProperty("value", fits?.[1]);
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.mesh.sizing).toEqual({ preset: "mechanical", fineness: Number(fits?.[1]) }));
  });

  it("names the solver in the run record: SPOOLES for runs made before the choice", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: { runs: [run({ spec: supported, status: "failed", stage: null, problem: "x", finishedAt: "2026-10-15T12:01:00.000Z" })] },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, has a problem" }));
    const record = within(settings().getByLabelText("Run record"));
    expect(record.getByText("SPOOLES")).toBeTruthy();
    // A run that ended without a result reported no thread count, so the record has no line for it.
    expect(record.queryByTestId("run-record-threads")).toBeNull();
    // A new run would use PaStiX, so the setup counts as changed: a notice above the record (M25.7a).
    expect(settings().getByRole("note", { name: "Setup changed" }).textContent).toMatch(/The setup has changed/);
  });

  it("shows a finished run's figures in display units, with numbers only", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    // The viewer shows the results: von Mises on the exaggerated deformed shape by default.
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Von Mises stress (MPa)");
    expect(legend.textContent).toContain("Deformed shape, scale ×5");
    // The quantity list is grouped: displacement, then stresses, then strains (M3.1), then the
    // safety factor (M3.5).
    const quantity = settings().getByLabelText("Quantity");
    expect([...quantity.querySelectorAll("optgroup")].map((g) => g.label)).toEqual([
      "Displacement",
      "Stress",
      "Strain",
      "Safety factor",
    ]);
    expect([...quantity.querySelectorAll("optgroup[label=Stress] option")].map((o) => o.textContent)).toEqual([
      "Von Mises stress",
      "Maximum principal stress σ1",
      "Middle principal stress σ2",
      "Minimum principal stress σ3",
      "Normal stress σxx",
      "Normal stress σyy",
      "Normal stress σzz",
      "Shear stress τxy",
      "Shear stress τyz",
      "Shear stress τzx",
    ]);
    expect(quantity.querySelectorAll("optgroup[label=Strain] option")).toHaveLength(6);
    fireEvent.change(quantity, { target: { value: "displacement" } });
    fireEvent.change(settings().getByLabelText("Shape"), { target: { value: "undeformed" } });
    expect(legend.textContent).toContain("Displacement magnitude (mm)");
    expect(legend.textContent).toContain("Undeformed shape");
    const results = settings().getByLabelText("Run results");
    const figures = within(results);
    // The answers as tiles, the value with its unit and where it is under it (M25.7a).
    expect(tile("Displacement, max", results)).toMatchObject({ value: "0.12 mm", place: "at (100, 50, 20) mm" });
    expect(tile("Von Mises stress, max", results).value).toBe("240 MPa");
    expect(rowValue("Von Mises stress, min", results)).toBe("0.0015 MPa");
    // The smallest safety factor against yield, a number without a unit (M3.5), and its contour.
    expect(tile("Safety factor, min", results).value).toBe("1.04");
    fireEvent.change(quantity, { target: { value: "safetyFactor" } });
    await waitFor(() => expect(legend.textContent).toContain("Safety factor against yield"));
    expect(legend.textContent).not.toContain("Safety factor against yield (");
    // The reactions and the loads' totals as a table of Fx, Fy and Fz (M25.7a).
    expect(tableColumns(figures.getByRole("table", { name: "Reactions and loads" }))).toEqual(["Fx(N)", "Fy(N)", "Fz(N)"]);
    expect(tableRow("Base", results)).toEqual(["0", "0", "-400"]);
    // Moments in N·mm about the support's faces' centre, behind the row's ? mark; the load's total; the balance (M3.2).
    expect(helpText("Reaction, Base", results)).toMatch(/moment \(2000, -1500, 0\) N·mm about the faces' centre at \(0, 50, 10\) mm/);
    expect(tableRow("Applied, Top", results)).toEqual(["0", "0", "400"]);
    expect(rowValue("Out of balance", results)).toBe("force 0.000025 % of 400 N, moment 0.000021 % of 48000 N·mm");
    expect(within(settings().getByLabelText("Run record")).getByTestId("run-solve-time").textContent).toBe("13 s");
    // The threads the solver ran on, as the job reported them (L3, read-only; M23.5b).
    expect(within(settings().getByLabelText("Run record")).getByTestId("run-record-threads").textContent).toBe("2");
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    expect(settings().getByRole("button", { name: "Run again" })).toHaveProperty("disabled", false);
  });

  it("shows the solver's round-off as 0 in the reactions, their moments and the smallest stress (M22.26)", async () => {
    const finished = finishedRun();
    const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
    const first = listed.runs[0] as RunView;
    const vonMises = first.result?.vonMises as NonNullable<SolveResult["vonMises"]>;
    first.result = {
      ...(first.result as SolveResult),
      vonMises: { ...vonMises, min: { ...vonMises.min, value: 1.701e-3 } },
      // A reaction of -1.7e-44 N against 400 N is none; one of 0.001 N is a figure of the run.
      reactions: [{ supportId: "fixed-1", force: [-1.682e-44, 0.001, -400], moment: [2, -3e-9, 0], point: [0, 0.05, 0.01] }],
    };
    serve(routes([simulation(supported)], finished));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Run 1, / }));
    const results = await settings().findByLabelText("Run results");
    expect(tableRow("Base", results)).toEqual(["0", "0.001", "-400"]);
    expect(helpText("Reaction, Base", results)).toContain("moment (2000, 0, 0) N·mm");
    expect(helpText("Out of balance", results)).toContain("smaller than one millionth of the scales below are shown as 0");
    expect(rowValue("Von Mises stress, min", results)).toBe("0 MPa");
    // What the run holds there is still said, behind the row's ? mark.
    expect(helpText("Von Mises stress, min", results)).toContain("The run holds 1.701e-9 MPa there");
    expect(results.textContent).not.toMatch(/e-44/);
  });

  it("shows a run solved since M21.7 its stresses at the integration points, Tresca, equivalent strain and error estimate", async () => {
    const finished = finishedRun();
    const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
    const first = listed.runs[0] as RunView;
    const at = (value: number) => ({ value, element: 12, point: 3, body: 1, position: [0, 0, 0.001] as [number, number, number] });
    const result: SolveResult = {
      ...(first.result as SolveResult),
      tresca: { max: { value: 2.6e8, node: 40, position: [0, 0, 0] } },
      equivalentStrain: { max: { value: 1.2e-3, node: 40, position: [0, 0, 0] } },
      stressError: { max: { value: 0.18, node: 41, position: [0.01, 0, 0] }, atPeak: 0.12 },
      // The nodal largest von Mises stress, 240 MPa, is 20 % above the largest at the points.
      integrationPoints: {
        points: 16_000,
        vonMises: at(2e8),
        tresca: at(2.2e8),
        principal1: at(2.1e8),
        principal3: at(-3e7),
        difference: 0.2,
        warned: true,
      },
    };
    serve(
      routes([simulation(supported)], {
        ...finished,
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [{ ...first, result }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    // The legend says its stresses are nodal-averaged, gives the largest at the integration points
    // beside the nodal one, and warns on their difference (SPEC 11.1).
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Nodal-averaged: extrapolated from the integration points");
    expect(legend.textContent).toContain("Largest in the model: 200 MPa at the integration points, 240 MPa at the nodes (+20.0 %)");
    expect(legend.textContent).toContain("Warning: more than 10 % apart; refine the mesh where the stress peaks");
    const results = settings().getByLabelText("Run results");
    // The largest at the integration points is behind the von Mises tile's ? mark, and under the
    // error estimate's tile (M25.7a).
    expect(tile("Von Mises stress, max", results).hint).toMatch(
      /^200 MPa at the integration points, at \(0, 0, 1\) mm; the nodal largest is \+20\.0 % from it$/,
    );
    expect(rowValue("Tresca, max", results)).toBe("260 MPa");
    expect(helpText("Tresca, max", results)).toBe("at (0, 0, 0) mm");
    expect(rowValue("Equivalent strain, max", results)).toMatch(/^0\.0012 /);
    expect(tile("Error estimate at peak", results)).toEqual({
      value: "12 %",
      place: "200 MPa at the integration points",
      hint: "12 % at the largest von Mises stressCalculiX's estimate, from how much the stress changes across the elements there; the largest, 18 % at (10, 0, 0) mm, is where the stress is small or changes sign",
    });
    // The warning's first sentence stays in view; the whole is behind its ? mark (M25.7a).
    const warning = settings().getByRole("note", { name: "Integration-point warning" });
    expect(warning.textContent?.startsWith(
      "Warning. The largest nodal von Mises stress is 20.0 % above the largest at the integration points, more than 10 %. Help on Integration-point warning",
    )).toBe(true);
    expect(helpText("Integration-point warning")).toBe(
      "The largest nodal von Mises stress is 20.0 % above the largest at the integration points, more than 10 %. The nodal value is extrapolated from points inside the elements, so the two differ where the stress changes steeply: at a concentration, but also where it changes evenly through a few elements, as in bending through a thin wall, where the nodal value is the better one. Refine the mesh where the stress peaks (for a swept body, more elements through the thickness) and run again: a peak that holds is converged, one that keeps rising is a singularity (a sharp corner, or a load or support on an edge or a point), not a stress to rely on.",
    );
    // The quantities it adds: Tresca and maximum shear with the stresses, the equivalent strain
    // with the strains, the error estimate on its own; no mechanical or thermal strain, since its
    // static step had no temperatures.
    const quantity = settings().getByLabelText("Quantity");
    expect([...quantity.querySelectorAll("optgroup")].map((g) => g.label)).toEqual([
      "Displacement",
      "Stress",
      "Strain",
      "Safety factor",
      "Error estimate",
    ]);
    const stresses = [...quantity.querySelectorAll("optgroup[label=Stress] option")].map((o) => o.textContent);
    expect(stresses.slice(0, 3)).toEqual(["Von Mises stress", "Tresca stress (stress intensity)", "Maximum shear stress"]);
    expect([...quantity.querySelectorAll("optgroup[label=Strain] option")].map((o) => o.textContent).at(-1)).toBe(
      "Equivalent strain (von Mises, ν′ = 0.5)",
    );
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
  });

  it("tells a run solved since M21.15 whose elements agree round its peak why it does not warn", async () => {
    const finished = finishedRun();
    const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
    const first = listed.runs[0] as RunView;
    const at = (value: number) => ({ value, element: 12, point: 3, body: 1, position: [0, 0, 0.001] as [number, number, number] });
    const result: SolveResult = {
      ...(first.result as SolveResult),
      // Bending through two 20-node hexahedra: the nodal largest, 240 MPa, is 26.8 % above the
      // largest at the points, and the elements agree round it (ADR-315).
      integrationPoints: {
        points: 16_000,
        vonMises: at(1.893e8),
        tresca: at(1.893e8),
        principal1: at(1.893e8),
        principal3: at(-3e7),
        difference: 0.268,
        warned: false,
        spread: 0.0004,
      },
    };
    serve(
      routes([simulation(supported)], {
        ...finished,
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [{ ...first, result }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("More than 10 % apart, but the elements round the peak agree within 0.0 %");
    expect(legend.textContent).not.toContain("Warning");
    expect(tile("Von Mises stress, max", settings().getByLabelText("Run results")).hint).toMatch(
      /; the nodal largest is \+26\.8 % from it, and the elements round it agree there to within 0\.0 %The largest nodal von Mises stress/,
    );
    expect(settings().queryByRole("note", { name: "Integration-point warning" })).toBeNull();
    expect(settings().getByRole("note", { name: "Integration-point note" }).textContent).toMatch(
      /^The largest nodal von Mises stress is 26\.8 % above the largest at the integration points, but the elements round the peak agree there to within 0\.0 %/,
    );
  });

  it("asks to run again for reaction moments and the balance on a run solved before them", async () => {
    serve(routes([simulation(supported)], finishedRun(true)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const results = await settings().findByLabelText("Run results");
    const figures = within(results);
    expect(tableRow("Base", results)).toEqual(["0", "0", "-400"]);
    expect(figures.queryByText(/about the faces/)).toBeNull();
    expect(figures.getByText("Run again to see reaction moments and the balance of loads and reactions.")).toBeTruthy();
    // Nor has it a safety factor (M3.5).
    expect(tile("Safety factor, min", results)).toMatchObject({
      value: "None",
      hint: "None: it needs a yield strength for every material. Enter them under Materials and run again.",
    });
  });

  it("shows no safety factor on a run whose setup leaves the stress out (M22.24)", async () => {
    const finished = finishedRun();
    const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
    const first = listed.runs[0] as RunView;
    const { vonMises: _vonMises, safetyFactor: _safetyFactor, ...rest } = first.result as SolveResult;
    serve(
      routes([simulation({ ...supported, outputRequests: { stress: false, errorEstimate: false } })], {
        ...finished,
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [{ ...first, result: rest }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const results = await settings().findByLabelText("Run results");
    expect(tile("Displacement, max", results).value).not.toBe("");
    // Its materials may well have a yield strength: asking for one would send the user the wrong way.
    expect(within(results).queryByRole("group", { name: "Safety factor, min" })).toBeNull();
    expect(within(results).queryByRole("group", { name: "Von Mises stress, max" })).toBeNull();
  });

  it("notes that stresses near bonded faces are less accurate on a run that tied bonds (M4.5)", async () => {
    const tied: SimulationSpec = { ...supported, bonds: [{ faces: [3, 7], status: "accepted" }] };
    serve(routes([simulation(supported)], finishedRun(false, tied)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const note = await settings().findByRole("note", { name: "Stresses near bonded faces" });
    expect(note.textContent).toMatch(/^Stresses near bonded faces\. The bodies of this model are meshed separately/);
    expect(note.textContent).toContain("13% below to 12% above the exact value with 10-node elements");
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
  });

  it("leaves the note out when every bond was removed or there were none", async () => {
    const removed: SimulationSpec = { ...supported, bonds: [{ faces: [3, 7], status: "removed" }] };
    serve(routes([simulation(supported)], finishedRun(false, removed)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    await settings().findByLabelText("Run results");
    expect(settings().queryByRole("note", { name: "Stresses near bonded faces" })).toBeNull();
  });

  it("notes in the results that a bond's coarser face followed by the setup's choice, when the run's result says so (M20.27)", async () => {
    const chosen: SimulationSpec = { ...supported, bonds: [{ faces: [3, 7], status: "accepted", slave: 3 }] };
    const counts = { faces: [3, 7] as [number, number], slave: 3, nodes: 40, tied: 40, held: 0, shared: 0, unmatched: 0 };
    const withBonds = (finer: number | undefined): Record<string, Route> => {
      const finished = finishedRun(false, chosen);
      const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
      const only = listed.runs[0] as RunView;
      const bonds = [finer === undefined ? counts : { ...counts, finer }];
      return { ...finished, "GET /api/simulations/s1/runs": { status: 200, json: { runs: [{ ...only, result: { ...only.result, bonds } }] } } };
    };
    // The mesh was finer on face 7, and face 3 followed: both notes on bonds, the standing one first.
    serve(routes([simulation(supported)], withBonds(7)));
    const first = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const note = await settings().findByRole("note", { name: "A bond tied with its coarser face following" });
    expect(note.textContent).toContain("the far end moved 0.4% to 8.5% too far");
    expect(settings().getByRole("note", { name: "Stresses near bonded faces" })).toBeTruthy();
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    first.unmount();
    // The two faces were meshed alike, so the result names no finer face: the standing note only.
    serve(routes([simulation(supported)], withBonds(undefined)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    await settings().findByRole("note", { name: "Stresses near bonded faces" });
    expect(settings().queryByRole("note", { name: "A bond tied with its coarser face following" })).toBeNull();
  });

  it("shows the run record with its versions and links to view and download the deck and log", async () => {
    // The run was solved before the support was renamed: its record says the setup differs.
    const before: SimulationSpec = { ...supported, supports: supported.supports.map((s) => ({ ...s, name: "Old base" })) };
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                spec: before,
                status: "failed",
                stage: null,
                problem: "CalculiX stopped on the deck.",
                failure: { category: "platform_fault", cause: "solver_error" },
                files: ["deck.inp", "solver.log"],
                slot: { slotClass: "solve", host: "host-1" },
                usage: { seconds: 3, counted: false },
                finishedAt: "2026-10-15T12:01:00.000Z",
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, has a problem" }));
    const record = within(settings().getByLabelText("Run record"));
    expect(settings().getByRole("note", { name: "Setup changed" }).textContent).toMatch(/The setup has changed since this run/);
    expect(record.getByText("Oct 15, 2026, 12:00:00 PM UTC")).toBeTruthy();
    expect(record.getByText("Oct 15, 2026, 12:01:00 PM UTC")).toBeTruthy();
    expect(record.getByText("5 mm, quadratic tetrahedra (10 nodes); 4,000 elements, 7,108 nodes")).toBeTruthy();
    expect(record.getByText("0.0.0+d9d394b")).toBeTruthy();
    expect(record.getByText("2.21")).toBeTruthy();
    expect(record.getByText("with OpenCASCADE 7.9.0")).toBeTruthy();
    // The slot is in the record's details (M25.7a); the host is a developer's figure (ADR-357 item 8, M25.6).
    fireEvent.click(settings().getByRole("button", { name: "Details" }));
    expect(within(screen.getByRole("dialog", { name: "Run 1 details" })).getByTestId("run-slot").textContent).toBe("solve lane");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(record.getByTestId("run-solve-time").textContent).toBe(
      "3 s, not counted: the run stopped because of a fault in ClearFEA.",
    );
    expect(record.getByTestId("run-failure").textContent).toBe(
      "A fault in ClearFEA: the solver stopped on its input. No solver time is counted.",
    );
    expect(record.getByRole("link", { name: "View deck.inp" }).getAttribute("href")).toBe("/api/runs/r1/files/deck.inp");
    expect(record.getByRole("link", { name: "View solver.log" }).getAttribute("href")).toBe(
      "/api/runs/r1/files/solver.log",
    );
    expect(record.getAllByRole("link", { name: "Download" }).map((link) => link.getAttribute("href"))).toEqual([
      "/api/runs/r1/files/deck.inp?download=1",
      "/api/runs/r1/files/solver.log?download=1",
    ]);
  });

  it("says when a run has no deck or log, and that versions are unknown for older runs", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                status: "failed",
                stage: null,
                problem: "Add a support.",
                software: { clearfea: null, deckFormat: null, calculix: null, gmsh: null, occt: null },
                usage: null,
                finishedAt: "2026-10-15T12:01:00.000Z",
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, has a problem" }));
    const record = within(settings().getByLabelText("Run record"));
    expect(settings().queryByText(/The setup has changed/)).toBeNull();
    expect(record.getAllByText("None: the run stopped before the solver started.")).toHaveLength(2);
    expect(record.getAllByText("not recorded")).toHaveLength(4);
    expect(record.getByText("Not measured: the run was made before metering.")).toBeTruthy();
    fireEvent.click(settings().getByRole("button", { name: "Details" }));
    const details = within(screen.getByRole("dialog", { name: "Run 1 details" }));
    expect(details.getByTestId("run-slot").textContent).toBe("solve lane");
    expect(details.queryByText(/credit|per hour/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(record.queryByText(/credit|per hour/)).toBeNull();
    expect(record.queryByRole("link")).toBeNull();
  });

  it("shows why a run failed", async () => {
    const problem = "Body 1 has no material. Assign a material to it.";
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                status: "failed",
                stage: null,
                problem,
                failure: { category: "user_fault", cause: "setup_invalid" },
                usage: { seconds: 3, counted: true },
                finishedAt: "2026-10-15T12:01:00.000Z",
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, has a problem" }));
    expect(settings().getAllByText(problem)).toHaveLength(1);
    // The failure classification (M8.4): who is at fault, the cause and whether its time counts.
    expect(settings().getByTestId("run-failure").textContent).toBe(
      "Your setup or choice: the setup cannot be solved. The time it used counts.",
    );
  });

  it("shows a failure the administrator reclassified, with their reason and the time returned (M19.13a, ADR-189)", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                status: "failed",
                stage: null,
                problem: "The model is not held.",
                failure: {
                  category: "platform_fault",
                  cause: "singular_matrix",
                  reclassified: { at: "2026-10-15T13:00:00.000Z", reason: "The host lost its disk during the solve." },
                },
                usage: { seconds: 42, counted: false },
                finishedAt: "2026-10-15T12:01:00.000Z",
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, has a problem" }));
    const record = within(settings().getByLabelText("Run record"));
    expect(record.getByTestId("run-failure").textContent).toBe(
      "A fault in ClearFEA: part of the model is free to move. The administrator reclassified it, so the time it used is returned and no solver time is counted. Their reason: The host lost its disk during the solve.",
    );
    expect(record.getByTestId("run-solve-time").textContent).toBe(
      "42 s, returned: the administrator reclassified the failure as a fault in ClearFEA.",
    );
  });

  it("names a cause it has no words for by its code, and shows no failure for a cancelled run", async () => {
    expect(failureText({ category: "platform_fault", cause: "something_new" })).toBe(
      "A fault in ClearFEA: something_new. No solver time is counted.",
    );
    expect(failureText({ category: "platform_fault", cause: "worker_lost" })).toBe(
      "A fault in ClearFEA: the machine stopped responding. No solver time is counted.",
    );
    // A run that met its slot's cap on disk, and one stopped for the machine's disk (M24.16).
    expect(failureText({ category: "user_fault", cause: "scratch_full" })).toBe(
      "Your setup or choice: the run needed more disk space than this site gives one job. Use a coarser mesh, " +
        "fewer output requests, or fewer load cases or modes. The time it used counts.",
    );
    expect(failureText({ category: "platform_fault", cause: "host_disk_low" })).toBe(
      "A fault in ClearFEA: the solver machine's disk ran short. No solver time is counted.",
    );
    // An element type the deck or the result reader cannot take (ADR-216, M20.7b).
    expect(failureText({ category: "platform_fault", cause: "unsupported_elements" })).toBe(
      "A fault in ClearFEA: this site cannot yet solve or read the mesh's element types. No solver time is counted.",
    );
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [run({ status: "cancelled", stage: null, problem: "You cancelled the run.", finishedAt: "2026-10-15T12:01:00.000Z" })],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Run 1, / }));
    await settings().findByLabelText("Run record");
    expect(settings().queryByTestId("run-failure")).toBeNull();
  });
});

describe("unit system", () => {
  // In the status bar since M19.2c (SPEC 13.1).
  const status = () => within(screen.getByRole("contentinfo", { name: "Status" }));
  const unitSystem = () => status().getByLabelText("Unit system") as HTMLSelectElement;

  function patches() {
    const sent: unknown[] = [];
    const route = (init?: RequestInit): Reply => {
      const body = JSON.parse(String(init?.body)) as { unitSystem: string };
      sent.push(body);
      return { status: 200, json: { project: project({ unitSystem: body.unitSystem }) } };
    };
    return { sent, route };
  }

  it("offers the system's unit in an empty field and follows a change; a typed value keeps its unit", async () => {
    const { sent, route } = patches();
    const unloaded: SimulationSpec = {
      ...supported,
      loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [7], magnitude: null }],
    };
    serve(routes([simulation(unloaded)], { "PATCH /api/projects/p1": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Top, incomplete" }));
    await waitFor(() => expect(unitSystem().value).toBe("metric-mm"));
    expect(settings().getByLabelText("Magnitude unit")).toHaveProperty("value", "MPa");

    fireEvent.change(unitSystem(), { target: { value: "us-in" } });
    expect(settings().getByLabelText("Magnitude unit")).toHaveProperty("value", "psi");
    pressEnter();
    await waitFor(() => expect(sent).toEqual([{ unitSystem: "us-in" }]));

    // The material's modulus was entered in GPa and stays so; nothing is converted.
    fireEvent.click(tree().getByRole("button", { name: "Steel, complete" }));
    expect(settings().getByLabelText("Young's modulus unit")).toHaveProperty("value", "GPa");
    expect(settings().getByLabelText("Young's modulus")).toHaveProperty("value", "200");
  });

  it("shows result figures and the legend in the chosen system without running again", async () => {
    const { route } = patches();
    const fetchMock = serve(routes([simulation(supported)], { ...finishedRun(), "PATCH /api/projects/p1": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Von Mises stress (MPa)");

    fireEvent.change(unitSystem(), { target: { value: "us-in" } });
    expect(legend.textContent).toContain("Von Mises stress (psi)");
    const results = settings().getByLabelText("Run results");
    // 1.2e-4 m = 0.004724 in; 2.4e8 Pa = 34810 psi; 400 N = 89.92 lbf (to four figures).
    expect(tile("Displacement, max", results)).toMatchObject({ value: "0.004724 in", place: "at (3.937, 1.969, 0.7874) in" });
    expect(tile("Von Mises stress, max", results).value).toBe("34810 psi");
    expect(tableRow("Base", results)).toEqual(["0", "0", "-89.92"]);
    expect(tableColumns(within(results).getByRole("table", { name: "Reactions and loads" }))[2]).toBe("Fz(lbf)");

    fireEvent.change(unitSystem(), { target: { value: "si" } });
    expect(legend.textContent).toContain("Von Mises stress (Pa)");
    expect(tile("Von Mises stress, max", results).value).toBe("240000000 Pa");
    expect(tile("Displacement, max", results).value).toBe("0.00012 m");
    // Opening the project records it for Recent; nothing else is sent.
    expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "POST" && !String(url).endsWith("/opened"))).toBe(false);
  });

  it("shows results in units picked in the result view, kept for the user and put back on request", async () => {
    window.localStorage.clear();
    const fetchMock = serve(routes([simulation(supported)], finishedRun()));
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    // The units are a folded group under the results (M25.7a).
    unfold("Units shown");
    const stress = settings().getByLabelText("Stress") as HTMLSelectElement;
    expect(stress.value).toBe("");
    expect(within(stress).getByRole("option", { name: "As the unit system (MPa)" })).toBeTruthy();

    // 2.4e8 Pa = 34.81 ksi; 1.2e-4 m = 0.012 cm; 400 N = 0.4 kN.
    fireEvent.change(stress, { target: { value: "ksi" } });
    fireEvent.change(settings().getByLabelText("Length"), { target: { value: "cm" } });
    fireEvent.change(settings().getByLabelText("Force"), { target: { value: "kN" } });
    expect(legend.textContent).toContain("Von Mises stress (ksi)");
    const results = settings().getByLabelText("Run results");
    expect(tile("Von Mises stress, max", results).value).toBe("34.81 ksi");
    expect(tile("Displacement, max", results).value).toBe("0.012 cm");
    expect(tableRow("Base", results)).toEqual(["0", "0", "-0.4"]);
    expect(tableColumns(within(results).getByRole("table", { name: "Reactions and loads" }))[2]).toBe("Fz(kN)");
    // The unit system still sets the units offered first for input; it stays as it was.
    expect(unitSystem().value).toBe("metric-mm");
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => (init?.method === "POST" && !String(url).endsWith("/opened")) || init?.method === "PATCH",
      ),
    ).toBe(false);

    // Kept in this browser for the user: still there after the page is opened again.
    unmount();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    expect((await screen.findByLabelText("Legend")).textContent).toContain("Von Mises stress (ksi)");
    unfold("Units shown");
    expect((settings().getByLabelText("Stress") as HTMLSelectElement).value).toBe("ksi");

    fireEvent.click(settings().getByRole("button", { name: "Show all in the unit system" }));
    expect(screen.getByLabelText("Legend").textContent).toContain("Von Mises stress (MPa)");
    expect(tile("Displacement, max", settings().getByLabelText("Run results")).value).toBe("0.12 mm");
    expect(settings().queryByRole("button", { name: "Show all in the unit system" })).toBeNull();
    window.localStorage.clear();
  });

  it("offers the export of a succeeded run, the node files only when the run kept its node values", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    // Export is a folded group whose note is behind its ? mark (M25.7a).
    await settings().findByLabelText("Run results");
    unfold("Export");
    const exports = within(await settings().findByRole("region", { name: "Export" }));
    // This run has no nodes.bin (solved before M3.4): only the reactions can be exported.
    expect(exports.getByRole("button", { name: "Results at every node (CSV)" })).toHaveProperty("disabled", true);
    expect(exports.getByRole("button", { name: "Mesh and results (VTK)" })).toHaveProperty("disabled", true);
    expect(exports.getByRole("button", { name: "Reactions and loads (CSV)" })).toHaveProperty("disabled", false);
    expect(helpText("Export", pane())).toMatch(/Run again to export the results at every node/);
  });

  it("shows strain in microstrain when picked", async () => {
    window.localStorage.clear();
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    fireEvent.change(settings().getByLabelText("Quantity"), { target: { value: "strainXX" } });
    const legend = await screen.findByLabelText("Legend");
    await waitFor(() => expect(legend.textContent).toContain("(mm/mm)"));
    fireEvent.change(settings().getByLabelText("Strain"), { target: { value: "µε" } });
    expect(legend.textContent).toContain("(µε)");
    window.localStorage.clear();
  });

  it("shows a component along or cylindrical about a coordinate system of the run (M16.2)", async () => {
    const tube: CoordinateSystem = {
      id: "cs-1",
      type: "cartesian",
      name: "Tube axis",
      origin: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
      xDirection: { x: 1, y: 0, z: 0 },
      xyDirection: { x: 0, y: 1, z: 0 },
    };
    const spec = { ...supported, coordinateSystems: [tube] };
    serve(routes([simulation(spec)], finishedRun(false, spec)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    // Von Mises stress is the same in every system: no choice of components.
    expect(settings().queryByLabelText("Components")).toBeNull();
    fireEvent.change(settings().getByLabelText("Quantity"), { target: { value: "stressXX" } });
    const components = settings().getByLabelText("Components") as HTMLSelectElement;
    expect(Array.from(components.options, (o) => o.text)).toEqual([
      "Global axes",
      "Along Tube axis",
      "Cylindrical about Tube axis's z axis",
    ]);
    fireEvent.change(components, { target: { value: "cylindrical:cs-1" } });
    await waitFor(() => expect(legend.textContent).toContain('Normal stress σrr, cylindrical about "Tube axis"'));
    const quantity = settings().getByLabelText("Quantity") as HTMLSelectElement;
    expect(quantity.selectedOptions[0]?.text).toBe("Normal stress σrr");
    fireEvent.change(settings().getByLabelText("Components"), { target: { value: "global" } });
    await waitFor(() => expect(legend.textContent).toContain("Normal stress σxx ("));
  });

  it("ignores a stored unit that is not one of the kind's", async () => {
    window.localStorage.setItem("clearfea.resultUnits.a", JSON.stringify({ pressure: "lbf", length: "in" }));
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    expect((await screen.findByLabelText("Legend")).textContent).toContain("Von Mises stress (MPa)");
    expect((settings().getByLabelText("Length") as HTMLSelectElement).value).toBe("in");
    window.localStorage.clear();
  });

  it("puts the system back and says why when the API refuses the change", async () => {
    serve(
      routes([simulation()], {
        "PATCH /api/projects/p1": { status: 400, json: { error: "'us-in' is not a unit system." } },
      }),
    );
    render(<App />);
    await waitFor(() => expect(unitSystem().value).toBe("metric-mm"));
    fireEvent.change(unitSystem(), { target: { value: "us-in" } });
    expect(await status().findByText("The unit system was not changed: 'us-in' is not a unit system.")).toBeTruthy();
    expect(unitSystem().value).toBe("metric-mm");
  });

  it("keeps a system chosen before the project has loaded, and the reason it was refused", async () => {
    let loadProject: (reply: Reply) => void = () => {};
    const loading = new Promise<Reply>((resolve) => {
      loadProject = resolve;
    });
    serve(
      routes([simulation()], {
        "GET /api/projects/p1": () => loading,
        "PATCH /api/projects/p1": { status: 400, json: { error: "'us-in' is not a unit system." } },
      }),
    );
    render(<App />);
    fireEvent.change(await waitFor(() => unitSystem()), { target: { value: "us-in" } });
    const refused = "The unit system was not changed: 'us-in' is not a unit system.";
    expect(await status().findByText(refused)).toBeTruthy();
    loadProject({ status: 200, json: { project: project({ unitSystem: "si" }) } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(status().getByText(refused)).toBeTruthy();
    expect(unitSystem().value).toBe("metric-mm");
  });
});

describe("share link (M8.7)", () => {
  const TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";

  it("makes a read-only link to a succeeded run, shows it once to copy, and revokes it", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const fetchMock = serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "POST /api/runs/r1/share": { status: 201, json: { share: { createdAt: "2026-10-17T06:30:00.000Z" }, token: TOKEN } },
        "DELETE /api/runs/r1/share": { status: 200, json: { share: null } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    // The panel's foot opens the Share group (M25.7a).
    fireEvent.click(await settings().findByRole("button", { name: "Share this run" }));
    const share = within(await settings().findByRole("region", { name: "Share" }));
    fireEvent.click(await share.findByRole("button", { name: "Make a read-only link" }));
    const link = (await share.findByLabelText("Read-only link")) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/share/${TOKEN}`);
    expect(share.getByText(/it is shown only once/)).toBeTruthy();
    fireEvent.click(share.getByRole("button", { name: "Copy the link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link.value));
    expect(await share.findByRole("button", { name: "Copied" })).toBeTruthy();

    fireEvent.click(share.getByRole("button", { name: "Revoke the link" }));
    expect(await share.findByRole("button", { name: "Make a read-only link" })).toBeTruthy();
    expect(share.queryByLabelText("Read-only link")).toBeNull();
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/runs/r1/share" && init?.method === "DELETE")).toBe(true);
  });

  it("says when a link made earlier is active, without showing it, and offers a new one", async () => {
    serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "GET /api/runs/r1/share": { status: 200, json: { share: { createdAt: "2026-10-17T06:30:00.000Z" } } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    // The panel's foot opens the Share group (M25.7a).
    fireEvent.click(await settings().findByRole("button", { name: "Share this run" }));
    const share = within(await settings().findByRole("region", { name: "Share" }));
    expect(await share.findByText(/A read-only link made Oct 17, 2026, 6:30 AM is active/)).toBeTruthy();
    expect(share.queryByLabelText("Read-only link")).toBeNull();
    expect(share.getByRole("button", { name: "Make a new link" })).toBeTruthy();
    expect(share.getByRole("button", { name: "Revoke the link" })).toBeTruthy();
  });

  it("brings the Share group into view again once its buttons are drawn, and not when the fold is opened by hand (M22.33)", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const foot = await settings().findByRole("button", { name: "Share this run" });
    const seen: boolean[] = [];
    // What each scroll had to show: whether the group's button was drawn by then.
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.matches(".run-share-fold")) seen.push(this.textContent?.includes("Make a read-only link") === true);
    };
    fireEvent.click(foot);
    // Two scrolls, in either order: the fold's on the next frame and the one once the link is read.
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(seen.at(-1)).toBe(true);
    fireEvent.click(settings().getByRole("button", { name: "Share", expanded: true }));
    fireEvent.click(settings().getByRole("button", { name: "Share", expanded: false }));
    await within(await settings().findByRole("region", { name: "Share" })).findByRole("button", { name: "Make a read-only link" });
    expect(seen).toHaveLength(2);
  });

  it("is not offered while a run solves", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [run()] } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, incomplete" }));
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    expect(settings().queryByRole("region", { name: "Share" })).toBeNull();
  });
});

describe("raw solver output (M8.6)", () => {
  /** The finished run of finishedRun() with raw output stored and the given state of it. */
  function rawRun(rawOutput: Partial<RunView["rawOutput"]>): RunView {
    const routes_ = finishedRun();
    const listed = routes_["GET /api/simulations/s1/runs"] as { status: number; json: { runs: RunView[] } };
    const [first] = listed.json.runs;
    if (first === undefined) throw new Error("finishedRun() has no run.");
    return {
      ...first,
      files: ["deck.inp", "solver.log", "results.frd", "results.dat", "surface.bin", "fields.bin", "nodes.bin"],
      rawOutput: { ...first.rawOutput, keptUntil: "2026-11-14T12:01:00.000Z", ...rawOutput },
    };
  }

  it("offers the files to download, says how long they are kept, and pins the run", async () => {
    const kept = rawRun({});
    const fetchMock = serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [kept] } },
        "PUT /api/runs/r1/pin": (init) => {
          const pinned = (JSON.parse(String(init?.body)) as { pinned: boolean }).pinned;
          return {
            status: 200,
            json: { run: { ...kept, rawOutput: { ...kept.rawOutput, pinned, keptUntil: pinned ? null : kept.rawOutput.keptUntil } } },
          };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    await settings().findByLabelText("Run results");
    unfold("Raw solver output");
    const raw = within(await settings().findByRole("region", { name: "Raw solver output" }));
    expect(raw.getByTestId("raw-output-state").textContent).toContain("Kept until Nov 14, 2026");
    expect(raw.getByRole("link", { name: "Download results.frd" }).getAttribute("href")).toBe(
      "/api/runs/r1/files/results.frd?download=1",
    );
    expect(raw.getByRole("link", { name: "Download results.dat" })).toBeTruthy();
    // All of the run's solver files in one ZIP (M21.11).
    expect(raw.getByRole("link", { name: "Download all solver files (ZIP)" }).getAttribute("href")).toBe("/api/runs/r1/bundle");
    fireEvent.click(raw.getByRole("button", { name: "Pin to keep" }));
    expect(await raw.findByText("Pinned: kept until you unpin the run.")).toBeTruthy();
    const pinCall = fetchMock.mock.calls.find(([path]) => path === "/api/runs/r1/pin");
    expect(JSON.parse(String(pinCall?.[1]?.body))).toEqual({ pinned: true });
    fireEvent.click(raw.getByRole("button", { name: "Unpin" }));
    expect(await raw.findByText(/Kept until Nov 14, 2026/)).toBeTruthy();
  });

  it("says when the output was removed and runs the run's own setup again", async () => {
    const removed = rawRun({ keptUntil: null, removedAt: "2026-11-15T03:00:00.000Z" });
    const again = run({ id: "r2", rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: "r1" } });
    const fetchMock = serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [removed] } },
        "POST /api/runs/r1/rerun": { status: 201, json: { run: again } },
        "GET /api/runs/r2/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    await settings().findByLabelText("Run results");
    unfold("Raw solver output");
    const raw = within(await settings().findByRole("region", { name: "Raw solver output" }));
    expect(raw.getByTestId("raw-output-state").textContent).toContain("Removed on Nov 15, 2026");
    expect(raw.queryByRole("link", { name: /Download results/ })).toBeNull();
    expect(raw.queryByRole("button", { name: "Pin to keep" })).toBeNull();
    fireEvent.click(raw.getByRole("button", { name: "Run this setup again" }));
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([path, init]) => path === "/api/runs/r1/rerun" && init?.method === "POST")).toBe(true);
  });

  it("is not shown while a run solves", async () => {
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [run()] } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, incomplete" }));
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    expect(settings().queryByRole("region", { name: "Raw solver output" })).toBeNull();
  });
});

// Findings 1, 2 and 20 of the launch check: a load that took faces nobody clicked, a second item
// added by Enter, and warnings that stayed until zeros were typed.
describe("what a new support or load takes from the viewer (M22.21, ADR-400)", () => {
  const ribbon = () => within(screen.getByRole("toolbar", { name: "Ribbon" }));
  const click = (tag: number) => act(() => scene.events[0]?.onPick(tag));
  const row = (name: RegExp) => tree().getByRole("button", { name });
  /** The Model workspace of a simulation, its viewer drawn. */
  async function model(spec: SimulationSpec = emptySpec) {
    const { sent, route } = saves();
    serve(routes([simulation(spec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    fireEvent.click(row(/^Supports,/));
    return sent;
  }
  const command = (tab: string, name: string) => {
    fireEvent.click(ribbon().getByRole("tab", { name: tab }));
    const button = ribbon().getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
  };

  it("never takes the faces that opening a body selected", async () => {
    await model();
    fireEvent.click(row(/^Body 1,/));
    expect(scene.selections.at(-1)).toEqual([3, 7]);
    fireEvent.click(row(/^Supports,/));
    command("Supports", "Fixed");
    expect(row(/^Fixed support 1,/).getAttribute("aria-label")).toContain("incomplete");
    // What was selected is let go, so the next click is the support's.
    expect(scene.selections.at(-1)).toEqual([]);
    expect(settings().getByText("Click the faces")).toBeTruthy();
    click(7);
    expect(settings().getByText("Faces 7.")).toBeTruthy();
  });

  it("gives a load only the face clicked since the support took its own", async () => {
    const sent = await model();
    click(3);
    command("Supports", "Fixed");
    // The support is open and shows face 3; pressed now, Force takes nothing.
    command("Loads", "Force");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    click(7);
    // A second force: face 7 is the first one's.
    command("Loads", "Pressure");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    fireEvent.click(row(/^Fixed support 1,/));
    // With the support's face shown, a click adds face 7 to the selection, and the load takes it alone.
    click(7);
    expect(scene.selections.at(-1)).toEqual([3, 7]);
    expect(settings().getByText("Faces 3.")).toBeTruthy();
    command("Loads", "Force");
    expect(scene.selections.at(-1)).toEqual([7]);
    await waitFor(() => expect(sent.at(-1)?.loads.map((l) => ("faces" in l ? l.faces : null))).toEqual([[7], [], [7]]));
    expect(sent.at(-1)?.supports).toMatchObject([{ faces: [3] }]);
  });

  it("puts each click into an open item that holds nothing, until it is saved", async () => {
    const sent = await model();
    command("Supports", "Fixed");
    expect(settings().queryByRole("button", { name: /^Pick/ })).toBeNull();
    click(3);
    click(7);
    expect(settings().getByText("Faces 3, 7.")).toBeTruthy();
    // A second click takes the face out again.
    click(3);
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.supports).toMatchObject([{ faces: [7] }]));
    // Saved, its scope is changed with Pick.
    click(3);
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    fireEvent.click(settings().getByRole("button", { name: "Pick the 2 selected faces" }));
    expect(settings().getByText("Faces 3, 7.")).toBeTruthy();
    // Emptied, it takes clicks again, and nothing stays selected.
    fireEvent.click(settings().getByRole("button", { name: "Remove all faces" }));
    expect(scene.selections.at(-1)).toEqual([]);
    click(3);
    click(7);
    expect(settings().getByText("Faces 3, 7.")).toBeTruthy();
    // Discarded, the stored faces are back, in the panel and in the viewer.
    fireEvent.keyDown(pane(), { key: "Escape" });
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    expect(scene.selections.at(-1)).toEqual([7]);
  });

  it("takes edges and vertices the same way, and a support the edges picked before it", async () => {
    const sent = await model();
    fireEvent.keyDown(window, { key: "e", code: "KeyE", ctrlKey: true });
    click(6);
    command("Supports", "Fixed");
    expect(settings().getByText("Edges 6.")).toBeTruthy();
    // Edges are still picked: the force acts on edges, and its own filter is in force.
    command("Loads", "Force");
    expect(settings().getByLabelText("Acts on")).toHaveProperty("value", "edges");
    expect(settings().getByText("Click the edges")).toBeTruthy();
    expect(scene.modes.at(-1)).toBe("edges");
    click(5);
    expect(settings().getByText("Edges 5.")).toBeTruthy();
    choose("Acts on", "Vertices");
    expect(settings().getByText("Click the vertices")).toBeTruthy();
    expect(scene.modes.at(-1)).toBe("vertices");
    const vertex = scene.vertices.at(-1)?.[0] ?? 0;
    click(vertex);
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ type: "force", faces: [], points: [{ x: { unit: "mm" } }] }));
    expect(sent.at(-1)?.supports).toMatchObject([{ faces: [], edges: [6] }]);
  });

  it("does not take what is being measured", async () => {
    await model();
    command("Supports", "Fixed");
    const workspaces = within(screen.getByRole("tablist", { name: "Workspaces" }));
    fireEvent.click(workspaces.getByRole("tab", { name: /^Prepare/ }));
    command("Geometry", "Measure");
    fireEvent.click(workspaces.getByRole("tab", { name: /^Model/ }));
    fireEvent.click(row(/^Fixed support 1,/));
    expect(screen.getByRole("region", { name: "Measure" })).toBeTruthy();
    click(3);
    expect(settings().getByRole("button", { name: "Pick the selected face" })).toBeTruthy();
    // Nor does the next item, once the Measure panel is closed: its picks were never picks for an item.
    fireEvent.click(workspaces.getByRole("tab", { name: /^Prepare/ }));
    command("Geometry", "Measure");
    expect(screen.queryByRole("region", { name: "Measure" })).toBeNull();
    fireEvent.click(workspaces.getByRole("tab", { name: /^Model/ }));
    command("Loads", "Pressure");
    expect(settings().getByText("Click the faces")).toBeTruthy();
  });

  it("moves the keys from the ribbon to the panel, so that Enter saves and adds nothing", async () => {
    const sent = await model();
    click(3);
    command("Supports", "Fixed");
    expect(document.activeElement).toBe(pane());
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.supports).toHaveLength(1));
    // A command that opens nothing leaves the keys where they are.
    const tab = ribbon().getByRole("tab", { name: "Loads" });
    tab.focus();
    fireEvent.click(tab);
    expect(document.activeElement).toBe(tab);
  });

  it("moves them from the list of a folded group too, and from a ribbon folded to its tabs", async () => {
    // Fixed, pressed where the list or the tab it stands in closes with the press.
    const pressed = (from: ParentNode) => {
      const fixed = Array.from(from.querySelectorAll<HTMLElement>("button")).find((b) => b.textContent === "Fixed");
      if (fixed === undefined) throw new Error("no Fixed command");
      fixed.focus();
      fireEvent.click(fixed);
    };
    await model();
    fireEvent.keyDown(window, { key: "F1", code: "F1", ctrlKey: true });
    fireEvent.click(ribbon().getByRole("tab", { name: "Supports" }));
    pressed(screen.getByRole("toolbar", { name: "Ribbon" }));
    expect(ribbon().queryByRole("button", { name: "Fixed" })).toBeNull();
    expect(document.activeElement).toBe(pane());
    cleanup();

    // A window so narrow that the tab's groups are drawn folded.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
    try {
      await model();
      fireEvent.click(ribbon().getByRole("tab", { name: "Supports" }));
      fireEvent.click(ribbon().getByRole("button", { name: /^Structural/ }));
      pressed(screen.getByRole("dialog", { name: "Structural commands" }));
      expect(screen.queryByRole("dialog", { name: "Structural commands" })).toBeNull();
      expect(row(/^Fixed support 1,/)).toBeTruthy();
      expect(document.activeElement).toBe(pane());
    } finally {
      width.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("asks at Run about a load on the support's own face", async () => {
    const newton = (value: number) => ({ value, unit: "N" });
    await model({
      ...emptySpec,
      supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [3] }],
      loads: [{ id: "force-1", type: "force", name: "Force 1", faces: [3], x: newton(0), y: newton(0), z: newton(-100) }],
    });
    fireEvent.click(row(/^Solver,/));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    fireEvent.click(screen.getByRole("button", { name: /^Messages: / }));
    expect(screen.getByText(/^Load "Force 1" acts only where fixed support "Fixed support 1" holds the part in every direction/)).toBeTruthy();
  });

  it("counts the empty components of a force as 0 once one has a value, and stores them", async () => {
    const sent = await model();
    click(3);
    command("Loads", "Force");
    expect(settings().getByText("Enter the force: at least one component.")).toBeTruthy();
    // A 0 alone may be the first of three: nothing is filled in yet.
    fireEvent.change(settings().getByLabelText("x"), { target: { value: "0" } });
    expect(settings().getByText("Enter the y and z components (0 for none).")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("z"), { target: { value: "-100" } });
    expect(row(/^Force 1,/).getAttribute("aria-label")).toContain(", complete");
    expect(settings().getByLabelText("y")).toMatchObject({ value: "", placeholder: "0" });
    expect(settings().getByText("100 N")).toBeTruthy();
    fireEvent.keyDown(settings().getByLabelText("z"), { key: "Enter" });
    const newton = (value: number) => ({ value, unit: "N" });
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ x: newton(0), y: newton(0), z: newton(-100) }));
    // Emptied again, the only value given, the force asks for it.
    fireEvent.change(settings().getByLabelText("z"), { target: { value: "" } });
    expect(settings().getByText("Enter the z component (0 for none).")).toBeTruthy();
  });

  it("never takes a text it refuses for an empty component, whichever is typed first", async () => {
    const sent = await model();
    click(3);
    command("Loads", "Force");
    const type = (axis: string, text: string) => {
      const field = settings().getByLabelText(axis);
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: text } });
    };
    // Key by key: "1,25" is 1.25, until the digit that makes it 1250 or 1.25 (M24.35), which the field refuses.
    type("x", "100");
    for (const text of ["1", "1,", "1,2", "1,25", "1,250"]) fireEvent.change(settings().getByLabelText("y"), { target: { value: text } });
    expect(settings().getByLabelText("y").getAttribute("aria-invalid")).toBe("true");
    expect(row(/^Force 1,/).getAttribute("aria-label")).toContain("incomplete");
    // Another component entered since leaves it as it is, and so does coming back to the field.
    type("x", "200");
    type("y", "1,260");
    type("z", "abc");
    expect(settings().getByText("Enter the y and z components (0 for none).")).toBeTruthy();
    fireEvent.click(row(/^Supports,/));
    const newton = (value: number) => ({ value, unit: "N" });
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ x: newton(200), y: null, z: null }));
    // Opened again its fields are empty, and a value in one of them makes the other 0.
    fireEvent.click(row(/^Force 1,/));
    type("y", "12.5");
    expect(row(/^Force 1,/).getAttribute("aria-label")).toContain(", complete");
    fireEvent.keyDown(settings().getByLabelText("y"), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ x: newton(200), y: newton(12.5), z: newton(0) }));
  });

  it("asks for a remote load's moment that was refused, before or after the force", async () => {
    const sent = await model();
    click(3);
    command("Loads", "Remote force and moment");
    const field = (at: number) => settings().getAllByLabelText(/^[xyz]$/)[at] as HTMLElement;
    // The first three are the point, then the force, then the moment.
    fireEvent.change(field(6), { target: { value: "1,250" } });
    fireEvent.change(field(5), { target: { value: "-50" } });
    fireEvent.click(row(/^Supports,/));
    const newton = (value: number) => ({ value, unit: "N" });
    const zero = { value: 0, unit: "N·mm" };
    const force = { x: newton(0), y: newton(0), z: newton(-50) };
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ force, moment: { x: null, y: zero, z: zero } }));
    // A second one, its moment typed after the force had made it 0.
    command("Loads", "Remote force and moment");
    fireEvent.change(field(5), { target: { value: "-50" } });
    fireEvent.change(field(6), { target: { value: "1" } });
    fireEvent.change(field(6), { target: { value: "1,250" } });
    fireEvent.click(row(/^Supports,/));
    await waitFor(() => expect(sent.at(-1)?.loads[1]).toMatchObject({ force, moment: { x: null, y: zero, z: zero } }));
  });

  it("gives a remote load entered as a force alone a moment of 0", async () => {
    const sent = await model();
    click(3);
    command("Loads", "Remote force and moment");
    expect(settings().getByText("Enter the force or the moment: at least one component.")).toBeTruthy();
    const fields = settings().getAllByLabelText(/^[xyz]$/);
    fireEvent.change(fields[5] as HTMLElement, { target: { value: "-50" } });
    // A point has no such default: each of its coordinates is entered.
    expect(settings().getByText("Enter the reference point.")).toBeTruthy();
    fireEvent.keyDown(fields[5] as HTMLElement, { key: "Enter" });
    const zero = { value: 0, unit: "N·mm" };
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ force: { x: { value: 0 }, z: { value: -50 } }, moment: { x: zero, y: zero, z: zero } }));
  });
});

describe("a pick belongs to the tool it was made for (M22.31, ADR-415)", () => {
  const ribbon = () => within(screen.getByRole("toolbar", { name: "Ribbon" }));
  const click = (tag: number) => act(() => scene.events[0]?.onPick(tag));
  const row = (name: RegExp) => tree().getByRole("button", { name });
  const command = (workspace: string, tab: string, name: string) => {
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: new RegExp(`^${workspace}`) }));
    fireEvent.click(ribbon().getByRole("tab", { name: tab }));
    fireEvent.click(ribbon().getByRole("button", { name }));
  };
  const step = (name: string) => within(screen.getByRole("region", { name }));
  const pressed = (button: HTMLElement) => !(button as HTMLButtonElement).disabled;
  /** The workbench with this setup open, on a model of two bodies where a test asks for one. */
  async function workbench(spec: SimulationSpec = emptySpec, model: object = topology, extra: Record<string, Route> = {}) {
    const { sent, route } = saves();
    serve(routes([simulation(spec)], { "GET /api/geometries/g1/topology": { status: 200, json: model }, "PUT /api/simulations/s1/spec": route, ...extra }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Supports,/ }));
    await waitFor(() => expect(scene.events[0]).toBeDefined());
    return sent;
  }
  // What a Prepare step needs of the model it is added to.
  const print = (x: number) => ({ centre: [x, 0.025, 0.005], size: 1e-5, type: "solid", neighbours: [] });
  const prepared = {
    ...topology,
    bodies: topology.bodies.map((body) => ({ ...body, fingerprint: print(0.05) })),
    faces: topology.faces.map((face) => ({ ...face, fingerprint: { ...print(face.tag / 100), type: "plane" } })),
  };
  const twoBodies = {
    ...prepared,
    bodies: [
      { tag: 1, faces: [3], volume: 0.0001, fingerprint: print(0.02) },
      { tag: 2, faces: [7], volume: 0.0001, fingerprint: print(0.07) },
    ],
    faces: prepared.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
  };
  const twoBodySpec: SimulationSpec = { ...emptySpec, bodies: [1, 2].map((tag) => ({ tag, material: null })) };

  it("gives a face size each face clicked, and none of them to the load added next", async () => {
    const sent = await workbench();
    command("Prepare", "Mesh", "Face size");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    expect(settings().queryByRole("button", { name: /^Pick/ })).toBeNull();
    click(3);
    click(7);
    expect(settings().getByText("Faces 3, 7.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Size"), { target: { value: "0.8" } });
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.mesh.local).toMatchObject([{ scope: "faces", tags: [3, 7] }]));
    command("Model", "Loads", "Pressure");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    expect(scene.selections.at(-1)).toEqual([]);
    click(7);
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.loads).toMatchObject([{ type: "pressure", faces: [7] }]));
    expect(sent.at(-1)?.mesh.local).toMatchObject([{ tags: [3, 7] }]);
  });

  it("gives a new size none of an open load's or support's faces, but a face picked by hand before it", async () => {
    const sent = await workbench();
    command("Model", "Loads", "Pressure");
    click(3);
    command("Prepare", "Mesh", "Face size");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    expect(scene.selections.at(-1)).toEqual([]);
    // Left empty, it takes nothing of what the tree shows next; a face clicked there is for the next size.
    fireEvent.click(row(/^Pressure 1,/));
    expect(scene.selections.at(-1)).toEqual([3]);
    click(7);
    command("Prepare", "Mesh", "Face size");
    expect(settings().getByText("Faces 7.")).toBeTruthy();
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.mesh.local?.map((l) => l.tags)).toEqual([[], [7]]));
    expect(sent.at(-1)?.loads).toMatchObject([{ faces: [3] }]);
  });

  it("does the same for sizes and divisions on edges, sizes on vertices and a gap's two faces", async () => {
    const sent = await workbench();
    command("Prepare", "Mesh", "Edge size");
    expect(settings().getByText("Click the edges")).toBeTruthy();
    click(6);
    command("Prepare", "Mesh", "Edge divisions");
    expect(settings().getByText("Click the edges")).toBeTruthy();
    click(5);
    command("Prepare", "Mesh", "Vertex size");
    expect(settings().getByText("Click the vertices")).toBeTruthy();
    click(scene.vertices.at(-1)?.[0] ?? 0);
    command("Prepare", "Mesh", "Gap refinement");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    click(7);
    click(3);
    expect(settings().getByText("Faces 3, 7.")).toBeTruthy();
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.mesh.gaps).toMatchObject([{ faces: [3, 7] }]));
    expect(sent.at(-1)?.mesh.local).toMatchObject([
      { scope: "edges", tags: [6] },
      { scope: "vertices", tags: [], points: [{ x: { unit: "mm" } }] },
    ]);
    expect(sent.at(-1)?.mesh.divisions).toMatchObject([{ tags: [5] }]);
    // Discarded, a change of a stored gap is taken back in the viewer too.
    fireEvent.click(settings().getByRole("button", { name: "Remove all faces" }));
    expect(scene.selections.at(-1)).toEqual([]);
    fireEvent.keyDown(pane(), { key: "Escape" });
    expect(scene.selections.at(-1)).toEqual([3, 7]);
  });

  it("keeps the faces picked for Defeature from the support added next", async () => {
    const sent = await workbench(emptySpec, prepared);
    command("Prepare", "Geometry", "Defeature");
    fireEvent.change(step("Defeature").getByLabelText("Remove"), { target: { value: "faces" } });
    click(3);
    click(7);
    fireEvent.click(step("Defeature").getByRole("button", { name: "Use the selected faces" }));
    command("Model", "Supports", "Fixed");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    expect(scene.selections.at(-1)).toEqual([]);
    click(7);
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.supports).toMatchObject([{ faces: [7] }]));
  });

  it("offers Defeature no face an open item holds, but those picked by hand before it", async () => {
    await workbench({ ...emptySpec, supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [3] }] }, prepared);
    fireEvent.click(row(/^Fixed support 1,/));
    expect(scene.selections.at(-1)).toEqual([3]);
    command("Prepare", "Geometry", "Defeature");
    expect(scene.selections.at(-1)).toEqual([]);
    fireEvent.change(step("Defeature").getByLabelText("Remove"), { target: { value: "faces" } });
    expect(pressed(step("Defeature").getByRole("button", { name: "Use the selected faces" }))).toBe(false);
    // Left with nothing picked, a face clicked while the support is open is free for the step.
    fireEvent.click(row(/^Fixed support 1,/));
    click(7);
    command("Prepare", "Geometry", "Defeature");
    expect(scene.selections.at(-1)).toEqual([7]);
    fireEvent.change(step("Defeature").getByLabelText("Remove"), { target: { value: "faces" } });
    expect(pressed(step("Defeature").getByRole("button", { name: "Use the selected faces" }))).toBe(true);
    // Another step does not take it from this one.
    command("Prepare", "Geometry", "Split by plane");
    expect(scene.selections.at(-1)).toEqual([]);
  });

  it("starts Suppress body with a body opened in the tree, and not with the body of a support's face", async () => {
    await workbench({ ...twoBodySpec, supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [3] }] }, twoBodies);
    fireEvent.click(row(/^Fixed support 1,/));
    command("Prepare", "Geometry", "Suppress body");
    expect(step("Suppress body").getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([false, false]);
    fireEvent.click(row(/^Body 2,/));
    command("Prepare", "Geometry", "Suppress body");
    expect(step("Suppress body").getByRole("checkbox", { name: "Body 2" })).toHaveProperty("checked", true);
    expect(step("Suppress body").getByRole("checkbox", { name: "Body 1" })).toHaveProperty("checked", false);
    // The body shown there is the step's: a support added next takes none of its faces.
    command("Model", "Supports", "Fixed");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    // Asked for on a body's own row, the step ticks that body and the viewer draws it selected.
    fireEvent.contextMenu(row(/^Body 1,/), { clientX: 60, clientY: 200 });
    fireEvent.click(screen.getByRole("menuitem", { name: /^Suppress body/ }));
    expect(step("Suppress body").getByRole("checkbox", { name: "Body 1" })).toHaveProperty("checked", true);
    expect(scene.bodySelections.at(-1)).toEqual([1]);
  });

  it("gives a method the bodies picked or shown, and a region their centre, never another item's", async () => {
    const sent = await workbench({ ...twoBodySpec, supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [3] }] }, twoBodies);
    fireEvent.click(row(/^Fixed support 1,/));
    command("Prepare", "Mesh", "Method per body");
    fireEvent.click(row(/^Body 2,/));
    command("Prepare", "Mesh", "Method per body");
    fireEvent.click(row(/^Fixed support 1,/));
    command("Prepare", "Mesh", "Sphere of influence");
    expect(pressed(settings().getByRole("button", { name: "Centre on the selection" }))).toBe(false);
    // Picked for the region's centre, a face is not the next load's.
    click(7);
    fireEvent.click(settings().getByRole("button", { name: "Centre on the selection" }));
    command("Model", "Loads", "Pressure");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    await waitFor(() => expect(sent.at(-1)?.mesh.regions).toMatchObject([{ centre: { x: { value: 50 }, y: { value: 25 }, z: { value: 0 } } }]));
    expect(sent.at(-1)?.mesh.bodyMethods?.map((m) => m.tags)).toEqual([[], [2]]);
  });

  it("gives what was saved as a selection to no load, and to a step opened from it", async () => {
    await workbench();
    click(3);
    fireEvent.keyDown(window, { key: "n", code: "KeyN" });
    expect(row(/^Selection 1/)).toBeTruthy();
    command("Model", "Loads", "Pressure");
    expect(settings().getByText("Click the faces")).toBeTruthy();
    fireEvent.click(row(/^Selection 1/));
    expect(scene.selections.at(-1)).toEqual([3]);
    command("Prepare", "Geometry", "Defeature");
    expect(scene.selections.at(-1)).toEqual([3]);
  });

  it("asks for the estimate again once a change of the load cases is stored", async () => {
    const newton = (value: number) => ({ value, unit: "N" });
    const force = (n: number) => ({ id: `force-${n}`, type: "force" as const, name: `Force ${n}`, faces: [7], x: newton(0), y: newton(0), z: newton(-100 * n) });
    const cased: SimulationSpec = {
      ...emptySpec,
      loads: [force(1), force(2)],
      mesh: { size: { value: 5, unit: "mm" } },
      loadCases: [{ id: "case-1", name: "Load case 1", loads: ["force-1", "force-2"] }],
    };
    let asked = 0;
    const sent = await workbench(cased, topology, {
      "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
      "GET /api/simulations/s1/estimate?solver=pastix&analysis=linear_static": () => {
        asked += 1;
        return { status: 200, json: { estimate: { ...ESTIMATE, seconds: asked === 1 ? 14 : 17 } } };
      },
    });
    await waitFor(() => expect(asked).toBe(1));
    fireEvent.click(row(/^Load cases/));
    fireEvent.click(settings().getByRole("button", { name: /^Add( a)? load case/ }));
    // Not before it is stored: the server estimates the setup it holds.
    expect(asked).toBe(1);
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.loadCases).toHaveLength(2));
    await waitFor(() => expect(asked).toBe(2));
    // A change that keeps their number asks nothing.
    fireEvent.click(row(/^Force 1,/));
    fireEvent.change(settings().getByLabelText("z"), { target: { value: "-150" } });
    fireEvent.keyDown(pane(), { key: "Enter" });
    await waitFor(() => expect(sent.at(-1)?.loads[0]).toMatchObject({ z: newton(-150) }));
    expect(asked).toBe(2);
  });
});

describe("steady-state thermal analysis (M5.1)", () => {
  /** A thermal setup with nothing missing but its fixed temperature. */
  const thermalSpec: SimulationSpec = {
    ...meshed,
    analysis: "steady_thermal",
    bodies: [{ tag: 1, material: "steel" }],
    materials: [
      {
        id: "steel",
        name: "Steel",
        model: "isotropic_elastic",
        youngsModulus: null,
        poissonsRatio: null,
        thermalConductivity: { value: 45, unit: "W/(m·K)" },
      },
    ],
  };

  const heated: SimulationSpec = {
    ...thermalSpec,
    loads: [
      { id: "fixed_temperature-1", type: "fixed_temperature", name: "Hot", faces: [3], temperature: { value: 100, unit: "°C" } },
      { id: "fixed_temperature-2", type: "fixed_temperature", name: "Cold", faces: [7], temperature: { value: 20, unit: "°C" } },
    ],
  };

  /** Routes of a succeeded thermal run: temperatures from 20 °C to 100 °C and, unless solved
   * before M5.3, a heat flux of 4 kW/m² along -x, 25 W in through the hot face and out
   * through the cold one. */
  function thermalRun(beforeHeatFlux = false): Record<string, Route> {
    const result: SolveResult = {
      nodes: 7108,
      temperature: {
        min: { value: 293.15, node: 3, position: [0.1, 0.05, 0] },
        max: { value: 373.15, node: 40, position: [0, 0, 0] },
      },
      ...(beforeHeatFlux
        ? {}
        : {
            heatFlux: { max: { value: 4000, node: 12, position: [0.05, 0, 0] } },
            heatFlows: [
              { loadId: "fixed_temperature-1", heat: 25 },
              { loadId: "fixed_temperature-2", heat: -24.9999 },
            ],
            heatBalance: { heatIn: 25, heatOut: 24.9999, scale: 25, ratio: 4e-6 },
          }),
      software: { calculix: "2.21" },
    };
    const fields = encodeFields(7, [
      { name: "temperature", kind: "temperature", components: 1, values: Array.from({ length: 7 }, (_, v) => 293.15 + (80 * v) / 6) },
      ...(beforeHeatFlux
        ? []
        : [{ name: "heatFlux", kind: "heatFlux", components: 3, values: Array.from({ length: 21 }, (_, k) => (k % 3 === 0 ? -4000 : 0)) }]),
    ]);
    return {
      "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
      "GET /api/simulations/s1/runs": {
        status: 200,
        json: {
          runs: [
            run({
              spec: heated,
              status: "succeeded",
              stage: null,
              result,
              files: ["deck.inp", "solver.log", "nodes.bin"],
              usage: { seconds: 3, counted: true },
              finishedAt: "2026-10-15T12:01:00.000Z",
            }),
          ],
        },
      },
      "GET /api/runs/r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
      "GET /api/runs/r1/log?after=1": { status: 200, json: { text: "", next: 1, more: false } },
      "GET /api/runs/r1/surface": { status: 200, bytes: display },
      "GET /api/runs/r1/fields": { status: 200, bytes: fields },
    };
  }

  it("switches the analysis type and marks what no longer belongs until it is deleted", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(supported)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    // The simulation's rows (M15.1, in SPEC 2.1's order since M19.15): the analysis settings, then its geometry with the bodies.
    const analysis = await screen.findByRole("button", { name: "Analysis settings, complete" });
    // The tree's rows, not its Find in tree button (M19.12a).
    const rows = [...tree().getAllByRole("button")].filter((b) => b.classList.contains("tree-row")).map((b) => b.getAttribute("aria-label"));
    expect(rows.slice(0, 7)).toEqual([
      "Geometries",
      "bracket.step, complete",
      "Simulations",
      "Static structural, incomplete",
      "Analysis settings, complete",
      "Geometry, complete",
      "Body 1, complete",
    ]);
    fireEvent.click(analysis);
    expect(chosen("Analysis type")).toBe("Linear static");
    expect(
      settings().getByText(
        "Steady-state heat conduction: temperatures from fixed temperatures, heat fluxes, convection and radiation on faces and heat generated in bodies; faces with none of them are insulated.",
      ),
    ).toBeTruthy();

    choose("Analysis type", "Steady-state thermal");
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.analysis).toBe("steady_thermal"));
    // Only the analysis changed; the support and the pressure stay, marked as having no effect.
    // Saved with the fingerprints of the tags it names (M20.3d).
    expect({ ...sent.at(-1), analysis: "linear_static" }).toEqual(withFingerprints(supported, topology));
    expect(tree().getByRole("button", { name: "Base, has a problem" }).getAttribute("title")).toBe(
      'Fixed support "Base" has no effect in a steady-state thermal analysis. Delete it, or set the analysis type to linear static.',
    );
    expect(tree().getByRole("button", { name: "Top, has a problem" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Steel, incomplete" }).getAttribute("title")).toBe(
      "Enter the thermal conductivity; a steady-state thermal analysis needs it.",
    );

    // Once its supports are deleted, a thermal setup has no Supports group.
    fireEvent.click(tree().getByRole("button", { name: "Base, has a problem" }));
    fireEvent.click(settings().getByRole("button", { name: "Delete support" }));
    expect(tree().queryByRole("button", { name: /^Supports,/ })).toBeNull();
    fireEvent.click(tree().getByRole("button", { name: "Analysis settings, complete" }));
    choose("Analysis type", "Linear static");
    expect(tree().getByRole("button", { name: "Supports, incomplete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Top, complete" })).toBeTruthy();
  });

  it("offers only thermal loads, a fixed temperature on the selected faces, and asks the material for its conductivity", async () => {
    const { sent, route } = saves();
    const unset: SimulationSpec = {
      ...thermalSpec,
      materials: [{ ...thermalSpec.materials[0], thermalConductivity: null } as SimulationSpec["materials"][number]],
    };
    serve(routes([simulation(unset)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    expect(tree().queryByRole("button", { name: /^Supports,/ })).toBeNull();
    expect(tree().getByRole("button", { name: "Thermal conditions, incomplete" }).getAttribute("title")).toBe(
      "Add a fixed temperature, convection or radiation.",
    );

    act(() => scene.events[0]?.onPick(3));
    fireEvent.click(tree().getByRole("button", { name: "Thermal conditions, incomplete" }));
    expect(
      settings().getByText(
        "Select faces in the viewer first to give a new fixed temperature, heat flux, convection or radiation those faces. Heat generation acts on the bodies you tick. Every body needs a fixed temperature, convection or radiation.",
      ),
    ).toBeTruthy();
    expect(within(settings().getByRole("group", { name: "Add" })).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Add a fixed temperature",
      "Add a heat flux",
      "Add a heat flow",
      "Add convection",
      "Add radiation",
      "Add heat generation",
      "Add perfectly insulated faces",
    ]);
    fireEvent.click(settings().getByRole("button", { name: "Add a fixed temperature" }));
    expect(tree().getByRole("button", { name: "Fixed temperature 1, incomplete" })).toBeTruthy();
    expect(settings().getByRole("region", { name: "Fixed temperature" })).toBeTruthy();
    expect(
      settings().getByText(
        "Holds every node of the faces at this temperature. Faces with no thermal load are insulated: no heat crosses them.",
      ),
    ).toBeTruthy();
    expect(settings().getByText("Enter the temperature.")).toBeTruthy();
    expect(settings().getByLabelText("Temperature unit")).toHaveProperty("value", "°C");
    fireEvent.change(settings().getByLabelText("Temperature"), { target: { value: "-40" } });
    expect(tree().getByRole("button", { name: "Fixed temperature 1, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads).toEqual([
        {
          id: "fixed_temperature-1",
          type: "fixed_temperature",
          name: "Fixed temperature 1",
          faces: [3],
          temperature: { value: -40, unit: "°C" },
        },
      ]),
    );

    // The material needs its thermal conductivity, not Young's modulus or Poisson's ratio.
    fireEvent.click(tree().getByRole("button", { name: "Steel, incomplete" }));
    expect(settings().getByText("Enter the thermal conductivity; a steady-state thermal analysis needs it.")).toBeTruthy();
    expect(settings().queryByText("Enter Young's modulus.")).toBeNull();
    expect(
      settings().getByText("For example 45 W/(m·K) for carbon steel. Needed for a steady-state thermal and a thermal stress analysis."),
    ).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Thermal conductivity"), { target: { value: "45" } });
    expect(tree().getByRole("button", { name: "Steel, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.materials[0]?.thermalConductivity).toEqual({ value: 45, unit: "W/(m·°C)" }),
    );
  });

  it("gives the conductivity as a table against temperature in place of its value (M5.5)", async () => {
    const { sent, route } = saves();
    const unset: SimulationSpec = {
      ...thermalSpec,
      materials: [{ ...thermalSpec.materials[0], thermalConductivity: null } as SimulationSpec["materials"][number]],
    };
    serve(routes([simulation(unset)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    fireEvent.click(tree().getByRole("button", { name: "Steel, incomplete" }));
    // The tables are a folded group of the material's panel, and a table's editor a dialog (M25.5).
    unfold("Against temperature");
    fireEvent.click(settings().getByRole("button", { name: "Vary thermal conductivity with temperature" }));
    const table = within(screen.getByRole("dialog", { name: "Thermal conductivity against temperature" }));
    expect(table.getByLabelText("Thermal conductivity table temperature unit")).toHaveProperty("value", "°C");
    expect(table.getByLabelText("Thermal conductivity table unit")).toHaveProperty("value", "W/(m·°C)");
    // Two empty rows to start with; the material lists what the table still needs.
    expect(settings().getAllByText("The thermal conductivity table: row 1 is not complete. Fill it in, or delete the row.")).toHaveLength(1);
    fireEvent.change(table.getByLabelText("Row 1 temperature"), { target: { value: "20" } });
    fireEvent.change(table.getByLabelText("Row 1 Thermal conductivity"), { target: { value: "50" } });
    fireEvent.change(table.getByLabelText("Row 2 temperature"), { target: { value: "400" } });
    fireEvent.change(table.getByLabelText("Row 2 Thermal conductivity"), { target: { value: "38" } });
    expect(tree().getByRole("button", { name: "Steel, complete" })).toBeTruthy();
    fireEvent.click(table.getByRole("button", { name: "Add a row" }));
    expect(tree().getByRole("button", { name: "Steel, incomplete" })).toBeTruthy();
    fireEvent.click(table.getByRole("button", { name: "Remove row 3" }));
    expect(tree().getByRole("button", { name: "Steel, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.materials[0]?.thermalConductivityTable).toEqual({
        temperatureUnit: "°C",
        unit: "W/(m·°C)",
        rows: [
          { temperature: 20, value: 50 },
          { temperature: 400, value: 38 },
        ],
      }),
    );
    fireEvent.click(table.getByRole("button", { name: "Remove the table" }));
    expect(tree().getByRole("button", { name: "Steel, incomplete" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.materials[0]?.thermalConductivityTable).toBeNull());
  });

  it("pastes a table's rows from a spreadsheet, says when they do not rise and draws them (M21.10)", async () => {
    const { sent, route } = saves();
    const unset: SimulationSpec = {
      ...thermalSpec,
      materials: [{ ...thermalSpec.materials[0], thermalConductivity: null } as SimulationSpec["materials"][number]],
    };
    serve(routes([simulation(unset)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    fireEvent.click(tree().getByRole("button", { name: "Steel, incomplete" }));
    // The tables are a folded group of the material's panel, and a table's editor a dialog (M25.5).
    unfold("Against temperature");
    fireEvent.click(settings().getByRole("button", { name: "Vary thermal conductivity with temperature" }));
    const table = within(screen.getByRole("dialog", { name: "Thermal conductivity against temperature" }));
    expect(table.getByText("The graph shows once two rows are filled in, in rising temperature.")).toBeTruthy();
    // Three rows copied from a spreadsheet with their heading, pasted into the first temperature cell.
    const text = "T\tk\r\n20\t50\r\n200\t44\r\n400\t38\r\n";
    fireEvent.paste(table.getByLabelText("Row 1 temperature"), { clipboardData: { getData: () => text } });
    expect(table.getByText("Pasted 3 rows. Check the units above each column.")).toBeTruthy();
    expect(table.getByLabelText("Row 3 temperature")).toHaveProperty("value", "400");
    expect(table.getByLabelText("Row 3 Thermal conductivity")).toHaveProperty("value", "38");
    expect(tree().getByRole("button", { name: "Steel, complete" })).toBeTruthy();
    const graph = table.getByRole("img", { name: /^Graph of Thermal conductivity against temperature/ });
    expect(graph.getAttribute("aria-label")).toBe(
      "Graph of Thermal conductivity against temperature: 3 rows from 20 to 400 °C, values from 38 to 50 W/(m·°C).",
    );
    expect(graph.querySelectorAll(".model-graph-dot")).toHaveLength(3);
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.materials[0]?.thermalConductivityTable?.rows).toEqual([
        { temperature: 20, value: 50 },
        { temperature: 200, value: 44 },
        { temperature: 400, value: 38 },
      ]),
    );
    // A row out of order is named at once, and the graph waits for it.
    fireEvent.change(table.getByLabelText("Row 3 temperature"), { target: { value: "150" } });
    expect(table.getByText("Row 3 is not hotter than row 2. List the rows in rising temperature.")).toBeTruthy();
    expect(table.queryByRole("img")).toBeNull();
    // Text that cannot be laid in says why and changes nothing.
    fireEvent.paste(table.getByLabelText("Row 1 Thermal conductivity"), { clipboardData: { getData: () => "20\t50\n200\t44" } });
    expect(table.getByText(/^Two columns were pasted into the value column/)).toBeTruthy();
    expect(table.getByLabelText("Row 1 Thermal conductivity")).toHaveProperty("value", "50");
  });

  it("keeps a material's tensile strength, which the deck does not use (M21.10)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation()], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Materials, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add an empty material" }));
    fireEvent.change(settings().getByLabelText("Tensile strength"), { target: { value: "410" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.materials[0]?.tensileStrength).toEqual({ value: 410, unit: "MPa" }));
  });

  it("sets up convection and radiation on the selected faces and heat generation in the bodies (M5.2)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(thermalSpec)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByText(/Click a face to select it/);

    act(() => scene.events[0]?.onPick(7));
    fireEvent.click(tree().getByRole("button", { name: "Thermal conditions, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add convection" }));
    expect(settings().getByRole("region", { name: "Convection" })).toBeTruthy();
    expect(settings().getByText("Enter the convection coefficient.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Convection coefficient"), { target: { value: "25" } });
    fireEvent.change(settings().getByLabelText("Ambient temperature"), { target: { value: "20" } });
    expect(tree().getByRole("button", { name: "Convection 1, complete" })).toBeTruthy();
    // Convection sets the temperature, so the setup needs no fixed temperature.
    expect(tree().getByRole("button", { name: "Thermal conditions, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads).toEqual([
        {
          id: "convection-1",
          type: "convection",
          name: "Convection 1",
          faces: [7],
          coefficient: { value: 25, unit: "W/(m²·°C)" },
          ambientTemperature: { value: 20, unit: "°C" },
        },
      ]),
    );

    fireEvent.click(tree().getByRole("button", { name: "Thermal conditions, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add radiation" }));
    act(() => scene.events[0]?.onPick(7));
    fireEvent.change(settings().getByLabelText("Emissivity"), { target: { value: "1.5" } });
    expect(settings().getByText("Enter a value above 0 and at most 1.")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Emissivity"), { target: { value: "1" } });
    fireEvent.change(settings().getByLabelText("Ambient temperature"), { target: { value: "20" } });
    // The same face as the convection: radiation and convection may share a face.
    expect(tree().getByRole("button", { name: "Radiation 1, complete" })).toBeTruthy();

    fireEvent.click(tree().getByRole("button", { name: "Thermal conditions, complete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add heat generation" }));
    expect(settings().getByRole("checkbox", { name: "Body 1" })).toHaveProperty("checked", true);
    expect(settings().getByLabelText("Heat per volume unit")).toHaveProperty("value", "W/m³");
    fireEvent.change(settings().getByLabelText("Heat per volume"), { target: { value: "5000" } });
    expect(tree().getByRole("button", { name: "Heat generation 1, complete" })).toBeTruthy();
    fireEvent.click(settings().getByRole("checkbox", { name: "Body 1" }));
    expect(tree().getByRole("button", { name: "Heat generation 1, incomplete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.loads.slice(1)).toEqual([
        {
          id: "radiation-1",
          type: "radiation",
          name: "Radiation 1",
          faces: [7],
          emissivity: 1,
          ambientTemperature: { value: 20, unit: "°C" },
        },
        { id: "heat_generation-1", type: "heat_generation", name: "Heat generation 1", bodies: [], power: { value: 5000, unit: "W/m³" } },
      ]),
    );
  });

  /** A thermal stress setup (M5.4): heated's temperatures on steel with every value, a fixed
   * support on face 7, stress-free at 20 °C. */
  const stressed: SimulationSpec = {
    ...heated,
    analysis: "thermal_stress",
    stressFreeTemperature: { value: 20, unit: "°C" },
    materials: [
      {
        ...thermalSpec.materials[0],
        youngsModulus: { value: 200, unit: "GPa" },
        poissonsRatio: 0.3,
        thermalExpansion: { value: 12, unit: "µm/(m·K)" },
      } as SimulationSpec["materials"][number],
    ],
    supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [7] }],
  };

  it("sets up a thermal stress analysis with its stress-free temperature (M5.4)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation({ ...stressed, stressFreeTemperature: null })], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Analysis settings, incomplete" }));
    expect(chosen("Analysis type")).toBe("Thermal stress");
    expect(settings().getByText("Enter the stress-free temperature.")).toBeTruthy();
    // Supports and both kinds of load are offered; a uniform temperature change is not.
    expect(tree().getByRole("button", { name: "Base, complete" })).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Stress-free temperature"), { target: { value: "20" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.stressFreeTemperature).toEqual({ value: 20, unit: "°C" }));
    expect(tree().getByRole("button", { name: "Analysis settings, complete" })).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: /^Loads,/ }));
    const adds = within(settings().getByRole("region", { name: "Loads" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(adds).toContain("Add a pressure");
    expect(adds).toContain("Add a fixed temperature");
    expect(adds).not.toContain("Add a temperature change");
  });

  it("gives a thermal stress analysis's temperatures by a formula (M21.14, ADR-293)", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(stressed)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Analysis settings, complete" }));
    expect(chosen("Temperatures")).toBe("Solved by the thermal step");
    expect(settings().queryByLabelText("Temperature formula T(x, y, z)")).toBeNull();

    // Chosen, the formula starts empty, in the project's units, and the item asks for it.
    choose("Temperatures", "Given by a formula");
    expect(tree().getByRole("button", { name: "Analysis settings, incomplete" })).toBeTruthy();
    expect(settings().getByText("Enter the temperature formula.")).toBeTruthy();
    expect(settings().getByLabelText("Unit of x, y and z")).toHaveProperty("value", "mm");
    expect(settings().getByLabelText("Unit of T")).toHaveProperty("value", "°C");
    // The thermal loads have no effect now, and none is offered.
    expect(tree().getByRole("button", { name: "Hot, has a problem" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Cold, has a problem" })).toBeTruthy();

    // What does not read is said under the field, in the deck generator's words.
    const field = settings().getByLabelText("Temperature formula T(x, y, z)");
    fireEvent.change(field, { target: { value: "20 + 2x" } });
    expect(settings().getAllByText(/Expected an operator before "x" at character 7\. Write \* for a product\./).length).toBeGreaterThan(0);
    expect(tree().getByRole("button", { name: "Analysis settings, has a problem" })).toBeTruthy();
    fireEvent.change(field, { target: { value: "20 + 0.1 * sqrt(x^2 + y^2)" } });
    fireEvent.change(settings().getByLabelText("Unit of T"), { target: { value: "°F" } });
    expect(tree().getByRole("button", { name: "Analysis settings, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() =>
      expect(sent.at(-1)?.temperatureField).toEqual({
        type: "formula",
        formula: { expression: "20 + 0.1 * sqrt(x^2 + y^2)", lengthUnit: "mm", unit: "°F" },
      }),
    );
    fireEvent.click(tree().getByRole("button", { name: /^Loads,/ }));
    const adds = within(settings().getByRole("region", { name: "Loads" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(adds).toContain("Add a pressure");
    expect(adds).not.toContain("Add a fixed temperature");

    // Back to the thermal step: no field, the loads count again, and the formula comes back
    // while the panel is open.
    fireEvent.click(tree().getByRole("button", { name: "Analysis settings, complete" }));
    choose("Temperatures", "Solved by the thermal step");
    expect(tree().getByRole("button", { name: "Hot, complete" })).toBeTruthy();
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.temperatureField).toBeNull());
    choose("Temperatures", "Given by a formula");
    expect(settings().getByLabelText("Temperature formula T(x, y, z)")).toHaveProperty("value", "20 + 0.1 * sqrt(x^2 + y^2)");
  });

  it("shows a thermal stress run's stresses and temperatures together (M5.4)", async () => {
    window.localStorage.clear();
    const result: SolveResult = {
      nodes: 7108,
      displacement: { max: { value: 2e-5, node: 4, position: [0.1, 0.05, 0.02] } },
      vonMises: {
        min: { value: 1e6, node: 3, position: [0.1, 0.05, 0] },
        max: { value: 150e6, node: 40, position: [0, 0, 0] },
      },
      reactions: [{ supportId: "fixed-1", force: [0, 0, 0], moment: [0, 0, 0], point: [0.1, 0.025, 0.01] }],
      loads: [],
      temperature: {
        min: { value: 293.15, node: 3, position: [0.1, 0.05, 0] },
        max: { value: 373.15, node: 40, position: [0, 0, 0] },
      },
      heatFlux: { max: { value: 4000, node: 12, position: [0.05, 0, 0] } },
      heatFlows: [
        { loadId: "fixed_temperature-1", heat: 25 },
        { loadId: "fixed_temperature-2", heat: -25 },
      ],
      heatBalance: { heatIn: 25, heatOut: 25, scale: 25, ratio: 0 },
      software: { calculix: "2.21" },
    };
    const fields = encodeFields(7, [
      { name: "displacement", kind: "length", components: 3, values: Array.from({ length: 21 }, (_, k) => (k % 3 === 0 ? 1e-5 : 0)) },
      { name: "vonMises", kind: "pressure", components: 1, values: Array.from({ length: 7 }, (_, v) => 1e6 + v * 1e6) },
      { name: "temperature", kind: "temperature", components: 1, values: Array.from({ length: 7 }, (_, v) => 293.15 + (80 * v) / 6) },
    ]);
    const routes_ = thermalRun();
    const runs = routes_["GET /api/simulations/s1/runs"] as { status: number; json: { runs: RunView[] } };
    const [first] = runs.json.runs;
    if (!first) throw new Error("no run");
    routes_["GET /api/simulations/s1/runs"] = { status: 200, json: { runs: [{ ...first, spec: stressed, result }] } };
    routes_["GET /api/runs/r1/fields"] = { status: 200, bytes: fields };
    serve(routes([simulation(stressed)], routes_));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Von Mises stress");
    // The temperature is one of the quantities, drawn on the deformed shape.
    const quantity = settings().getByLabelText("Quantity") as HTMLSelectElement;
    expect([...quantity.querySelectorAll("optgroup")].map((g) => g.label)).toContain("Temperature");
    fireEvent.change(quantity, { target: { value: "temperature" } });
    expect(legend.textContent).toContain("Temperature (°C)");
    expect(settings().getByLabelText("Shape")).toBeTruthy();
    expect(tile("Von Mises stress, max", settings().getByLabelText("Run results"))).toMatchObject({ value: "150 MPa", place: "at (0, 0, 0) mm" });
    const thermal = settings().getByLabelText("Thermal results");
    expect(tile("Temperature, max", thermal)).toMatchObject({ value: "100 °C", place: "at (0, 0, 0) mm" });
    expect(tableRow("Heat flow, Hot", thermal)).toEqual(["25 W in"]);
    unfold("Export");
    const exports = within(settings().getByRole("region", { name: "Export" }));
    expect(exports.getByRole("button", { name: "Reactions and loads (CSV)" })).toBeTruthy();
    expect(exports.getByRole("button", { name: "Heat flows (CSV)" })).toBeTruthy();
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    window.localStorage.clear();
  });

  it("shows a run whose temperatures a formula gave, without heat flux or heat flows (M21.14)", async () => {
    window.localStorage.clear();
    const byFormula: SimulationSpec = {
      ...stressed,
      loads: [],
      temperatureField: { type: "formula", formula: { expression: "20 + 0.4 * x", lengthUnit: "mm", unit: "°C" } },
    };
    const result: SolveResult = {
      nodes: 7108,
      displacement: { max: { value: 2e-5, node: 4, position: [0.1, 0.05, 0.02] } },
      vonMises: {
        min: { value: 1e6, node: 3, position: [0.1, 0.05, 0] },
        max: { value: 150e6, node: 40, position: [0, 0, 0] },
      },
      reactions: [{ supportId: "fixed-1", force: [0, 0, 0], moment: [0, 0, 0], point: [0.1, 0.025, 0.01] }],
      loads: [],
      temperature: {
        min: { value: 293.15, node: 3, position: [0, 0.05, 0] },
        max: { value: 333.15, node: 40, position: [0.1, 0, 0] },
      },
      software: { calculix: "2.21" },
    };
    const fields = encodeFields(7, [
      { name: "displacement", kind: "length", components: 3, values: Array.from({ length: 21 }, (_, k) => (k % 3 === 0 ? 1e-5 : 0)) },
      { name: "vonMises", kind: "pressure", components: 1, values: Array.from({ length: 7 }, (_, v) => 1e6 + v * 1e6) },
      { name: "temperature", kind: "temperature", components: 1, values: Array.from({ length: 7 }, (_, v) => 293.15 + (40 * v) / 6) },
    ]);
    const routes_ = thermalRun();
    const runs = routes_["GET /api/simulations/s1/runs"] as { status: number; json: { runs: RunView[] } };
    const [first] = runs.json.runs;
    if (!first) throw new Error("no run");
    routes_["GET /api/simulations/s1/runs"] = { status: 200, json: { runs: [{ ...first, spec: byFormula, result }] } };
    routes_["GET /api/runs/r1/fields"] = { status: 200, bytes: fields };
    serve(routes([simulation(byFormula)], routes_));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    await screen.findByLabelText("Legend");
    const quantity = settings().getByLabelText("Quantity") as HTMLSelectElement;
    const values = [...quantity.options].map((o) => o.value);
    expect(values).toContain("temperature");
    expect(values.filter((v) => v.startsWith("heatFlux"))).toEqual([]);
    const thermal = settings().getByLabelText("Thermal results");
    expect(tile("Temperature, max", thermal)).toMatchObject({ value: "60 °C", place: "at (100, 0, 0) mm" });
    // The formula in the row, the rest of the sentence behind its ? mark (M25.7a).
    expect(`${rowValue("Temperatures", thermal)} ${helpText("Temperatures", thermal)}`).toBe(
      "Given by the formula T(x, y, z) = 20 + 0.4 * x (°C; x, y and z in mm, global axes); no heat is solved, so there are no heat flows.",
    );
    unfold("Export");
    const exports = within(settings().getByRole("region", { name: "Export" }));
    expect(exports.getByRole("button", { name: "Reactions and loads (CSV)" })).toBeTruthy();
    expect(exports.queryByRole("button", { name: "Heat flows (CSV)" })).toBeNull();
    window.localStorage.clear();
  });

  it("shows a thermal run's highest and lowest temperature and draws the temperature alone", async () => {
    window.localStorage.clear();
    serve(routes([simulation(heated)], thermalRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Temperature (°C)");
    expect(legend.textContent).not.toContain("Deformed");
    expect(legend.textContent).not.toContain("Undeformed");
    // The bands run from 20 °C to 100 °C: the offset is applied, not just the factor.
    expect(legend.textContent).toContain("91.11 to 100");
    expect(legend.textContent).toContain("20 to 28.89");

    const quantity = settings().getByLabelText("Quantity") as HTMLSelectElement;
    expect(quantity.value).toBe("temperature");
    expect([...quantity.options].map((o) => o.textContent)).toEqual([
      "Temperature",
      "Heat flux magnitude",
      "Heat flux qx",
      "Heat flux qy",
      "Heat flux qz",
    ]);
    expect([...quantity.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Temperature", "Heat flux"]);
    expect(settings().queryByLabelText("Shape")).toBeNull();

    const results = settings().getByLabelText("Run results");
    const figures = within(results);
    expect(tile("Temperature, max", results)).toMatchObject({ value: "100 °C", place: "at (0, 0, 0) mm" });
    expect(tile("Temperature, min", results)).toMatchObject({ value: "20 °C", place: "at (100, 50, 0) mm" });
    expect(figures.queryByText(/displacement|von Mises|Reaction|Applied|safety factor/i)).toBeNull();

    // The units shown are the length, the temperature, the heat flux and the heat flow (M5.3);
    // kelvin and fahrenheit convert with their offsets.
    unfold("Units shown");
    const units = within(settings().getByRole("group", { name: "Units shown" }));
    expect(units.getAllByRole("combobox").map((c) => c.closest(".ui-row")?.querySelector(".ui-row-name")?.textContent)).toEqual([
      "Length",
      "Temperature",
      "Heat flux",
      "Heat flow",
    ]);
    fireEvent.change(settings().getByLabelText("Temperature"), { target: { value: "K" } });
    expect(legend.textContent).toContain("Temperature (K)");
    expect(tile("Temperature, max", results).value).toBe("373.1 K");
    fireEvent.change(settings().getByLabelText("Temperature"), { target: { value: "°F" } });
    expect(tile("Temperature, min", results).value).toBe("68 °F");

    // The node values and the VTK file can be exported; there are no reactions to export.
    unfold("Export");
    const exports = within(settings().getByRole("region", { name: "Export" }));
    expect(exports.getByRole("button", { name: "Results at every node (CSV)" })).toHaveProperty("disabled", false);
    expect(exports.getByRole("button", { name: "Mesh and results (VTK)" })).toHaveProperty("disabled", false);
    expect(exports.queryByRole("button", { name: "Reactions and loads (CSV)" })).toBeNull();
    expect(exports.getByRole("button", { name: "Heat flows (CSV)" })).toHaveProperty("disabled", false);
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    window.localStorage.clear();
  });

  it("shows a thermal run's heat flux, each load's heat flow and the heat balance (M5.3)", async () => {
    window.localStorage.clear();
    serve(routes([simulation(heated)], thermalRun()));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const legend = await screen.findByLabelText("Legend");
    const results = settings().getByLabelText("Run results");
    expect(tile("Heat flux, max", results)).toMatchObject({ value: "4000 W/m²", place: "at (50, 0, 0) mm" });
    expect(tableRow("Heat flow, Hot", results)).toEqual(["25 W in"]);
    expect(tableRow("Heat flow, Cold", results)).toEqual(["25 W out"]);
    expect(rowValue("Heat balance", results)).toBe("in 25 W, out 25 W");
    expect(rowValue("Out of balance", results)).toBe("0.0004 % of 25 W");

    // Heat flux along x, drawn in kW/m², and heat flows in BTU/h, without a rerun.
    fireEvent.change(settings().getByLabelText("Quantity"), { target: { value: "heatFluxX" } });
    expect(legend.textContent).toContain("Heat flux qx (W/m²)");
    unfold("Units shown");
    fireEvent.change(settings().getByLabelText("Heat flux"), { target: { value: "kW/m²" } });
    expect(legend.textContent).toContain("Heat flux qx (kW/m²)");
    expect(tile("Heat flux, max", results)).toMatchObject({ value: "4 kW/m²", place: "at (50, 0, 0) mm" });
    fireEvent.change(settings().getByLabelText("Heat flow"), { target: { value: "BTU/h" } });
    expect(tableRow("Heat flow, Hot", results)).toEqual(["85.3 BTU/h in"]);
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    window.localStorage.clear();
  });

  it("asks for a rerun to see heat flux on a thermal run solved before M5.3", async () => {
    window.localStorage.clear();
    serve(routes([simulation(heated)], thermalRun(true)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    await screen.findByLabelText("Legend");
    expect(rowValue("Heat flows", settings().getByLabelText("Run results"))).toBe(
      "Run again to see the heat flux, each load's heat flow and the heat balance.",
    );
    fireEvent.change(settings().getByLabelText("Quantity"), { target: { value: "heatFlux" } });
    expect(await screen.findByText(/solved before ClearFEA kept heat fluxes/)).toBeTruthy();
    unfold("Export");
    const exports = within(settings().getByRole("region", { name: "Export" }));
    expect(exports.getByRole("button", { name: "Heat flows (CSV)" })).toHaveProperty("disabled", true);
    window.localStorage.clear();
  });
});

describe("modal analysis (M6.1)", () => {
  /** The supported setup as a modal analysis: the density entered and the pressure deleted. */
  const modalSpec: SimulationSpec = {
    ...supported,
    analysis: "modal",
    modes: 4,
    loads: [],
    materials: [{ ...(supported.materials[0] as SimulationSpec["materials"][0]), density: { value: 7850, unit: "kg/m³" } }],
  };

  it("switches to a modal analysis with ten modes, marks the loads and asks the material for its density", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(supported)], { "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Analysis settings, complete" }));
    choose("Analysis type", "Modal");
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.analysis).toBe("modal"));
    expect(sent.at(-1)?.modes).toBe(10);
    // PaStiX, which the setup named, is not for a modal analysis: it names none, and SPOOLES solves it (M22.28).
    expect(sent.at(-1)).not.toHaveProperty("solver");
    expect((settings().getByLabelText("Number of modes") as HTMLInputElement).value).toBe("10");
    // The pressure stays, marked as having no effect; the support still holds the body.
    expect(tree().getByRole("button", { name: "Top, has a problem" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Base, complete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Steel, incomplete" }).getAttribute("title")).toBe(
      "Enter the density; a modal analysis needs it for the mass.",
    );

    // Once its loads are deleted, a modal setup has no Loads group.
    fireEvent.click(tree().getByRole("button", { name: "Top, has a problem" }));
    fireEvent.click(settings().getByRole("button", { name: "Delete pressure" }));
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.loads).toEqual([]));
    expect(tree().queryByRole("button", { name: /^Loads,/ })).toBeNull();
  });

  it("chooses SPOOLES for a modal analysis with no error to answer, and PaStiX again after it (M22.28)", async () => {
    const { sent, route } = saves();
    const estimates = ["steady_thermal", "linear_static"].map((analysis): [string, Route] => [
      `GET /api/simulations/s1/estimate?solver=pastix&analysis=${analysis}`,
      { status: 200, json: { estimate: ESTIMATE } },
    ]);
    serve(
      routes([simulation({ ...modalSpec, analysis: "linear_static", solver: "pastix" })], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/estimate?solver=spooles&analysis=modal&modes=4": { status: 200, json: { estimate: { ...ESTIMATE, solver: "spooles" } } },
        ...Object.fromEntries(estimates),
        "PUT /api/simulations/s1/spec": route,
      }),
    );
    render(<App />);
    const solver = async () => {
      fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
      return (await settings().findByRole("combobox", { name: "Equation solver" })) as HTMLSelectElement;
    };
    const analysis = (type: string) => {
      fireEvent.click(tree().getByRole("button", { name: /^Analysis settings,/ }));
      choose("Analysis type", type);
    };
    await screen.findByRole("button", { name: /^Solver,/ });
    analysis("Modal");
    expect((await solver()).value).toBe("spooles");
    expect(settings().getByTestId("run-errors").textContent).toBe("0");
    expect(settings().queryByText(/PaStiX is not used for modal analysis/)).toBeNull();
    await waitFor(() => expect(sent.at(-1)?.analysis).toBe("modal"));
    expect(sent.at(-1)).not.toHaveProperty("solver");

    analysis("Steady-state thermal");
    expect((await solver()).value).toBe("pastix");
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ analysis: "steady_thermal", solver: "pastix" }));

    // SPOOLES picked by hand stays, through a modal analysis and back.
    analysis("Linear static");
    fireEvent.change(await solver(), { target: { value: "spooles" } });
    analysis("Modal");
    expect((await solver()).value).toBe("spooles");
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ analysis: "modal", solver: "spooles" }));
  });

  /** A server that holds the one simulation, as the app saves and renames it; `refused` answers every rename with an error. */
  function named(name: string, refused = false) {
    let held = { ...simulation({ ...modalSpec, analysis: "linear_static", solver: "pastix" }), name };
    const names: string[] = [];
    const answer = (): Reply => ({ status: 200, json: { simulation: held } });
    serve(
      routes([held], {
        "GET /api/simulations/s1": answer,
        "PUT /api/simulations/s1/spec": (init) => {
          held = { ...held, spec: JSON.parse(String(init?.body)) as SimulationSpec };
          return answer();
        },
        "PATCH /api/simulations/s1": (init) => {
          names.push((JSON.parse(String(init?.body)) as { name: string }).name);
          if (refused) return { status: 500, json: { error: "The name could not be stored." } };
          held = { ...held, name: names.at(-1) ?? "" };
          return answer();
        },
      }),
    );
    render(<App />);
    return { names, rename: (to: string) => (held = { ...held, name: to }) };
  }
  const analysisNow = async (type: string) => {
    fireEvent.click(await tree().findByRole("button", { name: /^Analysis settings,/ }));
    choose("Analysis type", type);
    pressEnter();
  };
  const row = (name: string) => tree().findByRole("button", { name: new RegExp(`^${name}, `) });

  it("calls a simulation nobody named by its analysis type, and follows it (M22.28)", async () => {
    const { names } = named("Static structural");
    for (const [type, name] of [
      ["Modal", "Modal"],
      ["Steady-state thermal", "Steady-state thermal"],
      ["Thermal stress", "Thermal stress"],
      ["Linear static", "Static structural"],
    ] as const) {
      await screen.findByRole("navigation", { name: "Simulation tree" });
      await analysisNow(type);
      expect(await row(name)).toBeTruthy();
      await waitFor(() => expect(names.at(-1)).toBe(name));
    }
    expect(names).toHaveLength(4);
    // The project's list of simulations says the type too, without a reload.
    await analysisNow("Modal");
    expect(await row("Modal")).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: "Simulations" }));
    expect(settings().getByRole("region", { name: "Simulations" }).textContent).toContain("Modal");
    expect(settings().getByRole("region", { name: "Simulations" }).textContent).not.toContain("Linear static");
  });

  it("leaves a name the user gave alone, one given in another tab too (M22.28)", async () => {
    const { names } = named("Bracket, first mode");
    await screen.findByRole("navigation", { name: "Simulation tree" });
    await analysisNow("Modal");
    expect(await row("Bracket, first mode")).toBeTruthy();
    cleanup();

    const other = named("Static structural");
    await screen.findByRole("navigation", { name: "Simulation tree" });
    other.rename("Pump base");
    await analysisNow("Modal");
    expect(await row("Pump base")).toBeTruthy();
    expect([...names, ...other.names]).toEqual([]);
  });

  it("shows the name it has where the new one could not be stored (M22.28)", async () => {
    const { names } = named("Static structural", true);
    await screen.findByRole("navigation", { name: "Simulation tree" });
    await analysisNow("Modal");
    await waitFor(() => expect(names).toEqual(["Modal"]));
    expect(await row("Static structural")).toBeTruthy();
  });

  it("estimates a modal run for its modes with SPOOLES and its modal limit (M6.3)", async () => {
    const spooles: SimulationSpec = { ...modalSpec, solver: "spooles" };
    const modal = { analysis: "modal", modes: 4 } as const;
    const fetchMock = serve(
      routes([simulation(spooles)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/estimate?solver=spooles&analysis=modal&modes=4": {
          status: 200,
          json: { estimate: { ...ESTIMATE, solver: "spooles", ...modal } },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const solver = (await settings().findByRole("combobox", { name: "Equation solver" })) as HTMLSelectElement;
    expect([...solver.options].map((o) => o.text)).toEqual(["PaStiX (direct)", "SPOOLES (direct)", "Iterative Cholesky (iterative)", "Iterative scaling (iterative)"]);
    expect([...settings().getByTestId("solver-limits").querySelectorAll("[data-solver-limit]")].map((o) => o.textContent)).toEqual([
      "PaStiX (direct, fastest), not for modal analysis",
      `SPOOLES (direct), up to about ${blockDofs("spooles", modal)} degrees of freedom`,
      "Iterative Cholesky (iterative, least memory, less exact), not for modal analysis",
      "Iterative scaling (iterative, least memory, less exact), not for modal analysis",
    ]);
    expect(settings().getByText(/on a 17 GB machine with 4 modes: with SPOOLES, about/)).toBeTruthy();
    expect(await settings().findByText(/and 4 modes from the/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([path]) => path === "/api/simulations/s1/estimate?solver=spooles&analysis=modal&modes=4")).toBe(true);
  });

  it("says where a modal run's frequency range may hold more modes than it found (M21.9)", async () => {
    window.localStorage.clear();
    const shown = async (frequencyRangeCovered: boolean | undefined) => {
      const result: SolveResult = { nodes: 7108, frequencies: [64.8335, 129.526], frequencyRangeCovered, software: { calculix: "2.21" } };
      const spec = { ...modalSpec, solver: "spooles" as const, frequencyRange: { lower: { value: 50, unit: "Hz" }, upper: null } };
      serve(
        routes([simulation(modalSpec)], {
          "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
          "GET /api/simulations/s1/runs": {
            status: 200,
            json: {
              runs: [
                run({
                  spec,
                  status: "succeeded",
                  stage: null,
                  result,
                  files: ["deck.inp", "solver.log"],
                  usage: { seconds: 3, counted: true },
                  finishedAt: "2026-10-16T12:01:00.000Z",
                }),
              ],
            },
          },
          "GET /api/runs/r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
          "GET /api/runs/r1/log?after=1": { status: 200, json: { text: "", next: 1, more: false } },
        }),
      );
      const view = render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
      await screen.findByRole("table", { name: "Natural frequencies" });
      const note = screen.queryByTestId("frequency-range-not-covered");
      const out = note === null ? null : { text: note.textContent, warning: note.closest('[data-kind="warn"]') !== null };
      view.unmount();
      return out;
    };
    expect(await shown(false)).toEqual({ text: FREQUENCY_RANGE_NOT_COVERED, warning: true });
    expect(await shown(true)).toBeNull();
    expect(await shown(undefined)).toBeNull();
  });

  it("compares a modal run's rigid-body modes with those its supports leave, as a Warning where they differ (M21.8)", async () => {
    window.localStorage.clear();
    const shown = async (rigidModes: NonNullable<SolveResult["rigidModes"]>) => {
      const result: SolveResult = { nodes: 7108, frequencies: [-0.0021, 0.0008, 64.8335, 129.526], rigidModes, software: { calculix: "2.21" } };
      serve(
        routes([simulation(modalSpec)], {
          "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
          "GET /api/simulations/s1/runs": {
            status: 200,
            json: {
              runs: [
                run({
                  spec: { ...modalSpec, solver: "spooles" },
                  status: "succeeded",
                  stage: null,
                  result,
                  files: ["deck.inp", "solver.log"],
                  usage: { seconds: 3, counted: true },
                  finishedAt: "2026-10-16T12:01:00.000Z",
                }),
              ],
            },
          },
          "GET /api/runs/r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
          "GET /api/runs/r1/log?after=1": { status: 200, json: { text: "", next: 1, more: false } },
        }),
      );
      const view = render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
      const note = await screen.findByTestId("rigid-modes");
      // A Warning where they differ; else a row, whose name says the sentence's start (M25.7a).
      const warning = note.closest('[data-kind="warn"]') !== null;
      const out = { text: warning ? note.textContent : `Rigid-body modes: ${note.textContent}`, warning };
      view.unmount();
      return out;
    };
    expect(await shown({ expected: 2, found: 2 })).toEqual({
      text: "Rigid-body modes: 2 modes found at or near zero, the 2 the supports leave free.",
      warning: false,
    });
    const differ = await shown({ expected: 0, found: 2 });
    expect(differ.warning).toBe(true);
    expect(differ.text).toMatch(/^Rigid-body modes: 2 modes found at or near zero .*, where the supports leave no motion free\. A part of the model moves/);
  });

  it("opens a free body's run on the first mode that deforms it and names the ones before it rigid body (M22.33)", async () => {
    window.localStorage.clear();
    const frequencies = [-0.0021, 0, 0.0008, 0.001, 0.002, 0.004, 14632.4, 15210];
    const result: SolveResult = { nodes: 7108, frequencies, rigidModes: { expected: 6, found: 6 }, software: { calculix: "2.21" } };
    const free: SimulationSpec = { ...modalSpec, supports: [], modes: 8 };
    serve(
      routes([simulation(free)], {
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: { runs: [run({ spec: { ...free, solver: "spooles" }, status: "succeeded", stage: null, result, finishedAt: "2026-10-16T12:01:00.000Z" })] },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const table = within(await screen.findByLabelText("Natural frequencies"));
    const mode = (n: number) => table.getByRole("radio", { name: `Show mode ${n}` }) as HTMLInputElement;
    expect(mode(7).checked).toBe(true);
    expect(mode(6).closest("tr")?.cells[0]?.textContent).toBe("6 rigid body");
    expect(mode(7).closest("tr")?.cells[0]?.textContent).toBe("7");
    // A rigid-body mode can still be looked at.
    fireEvent.click(mode(1));
    expect(mode(1).checked).toBe(true);
    window.localStorage.clear();
  });

  it("shows a modal run's natural frequencies in display units and notes its rigid-body modes", async () => {
    window.localStorage.clear();
    const result: SolveResult = { nodes: 7108, frequencies: [-0.0021, 0.0008, 64.8335, 129.526], software: { calculix: "2.21" } };
    serve(
      routes([simulation(modalSpec)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                spec: { ...modalSpec, solver: "spooles" },
                status: "succeeded",
                stage: null,
                result,
                files: ["deck.inp", "solver.log"],
                usage: { seconds: 3, counted: true },
                finishedAt: "2026-10-16T12:01:00.000Z",
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: " Job finished\n", next: 1, more: false } },
        "GET /api/runs/r1/log?after=1": { status: 200, json: { text: "", next: 1, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    const frequencies = within(await screen.findByLabelText("Natural frequencies"));
    // A table (M6.2): each row's mode, frequency and a choice of the mode shape drawn.
    const frequencyOf = (mode: number) =>
      frequencies.getByRole("radio", { name: `Show mode ${mode}` }).closest("tr")?.cells[1]?.textContent;
    expect(frequencies.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Mode", "Frequency (Hz)", "Shown"]);
    expect(frequencyOf(3)).toBe("64.83");
    expect(frequencyOf(4)).toBe("129.5");
    expect(rowValue("Rigid-body modes", pane())).toContain("rigid-body modes");
    // The first mode is shown; a row picks another.
    expect((frequencies.getByRole("radio", { name: "Show mode 1" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(frequencies.getByRole("radio", { name: "Show mode 3" }));
    expect((frequencies.getByRole("radio", { name: "Show mode 3" }) as HTMLInputElement).checked).toBe(true);
    // Its shape is drawn exaggerated or undeformed, never at a true scale, and can swing.
    // The ribbon holds the same choices, so the panel's are folded (M25.7a).
    unfold("Show on the model");
    const shapes = within(settings().getByRole("group", { name: "Show on the model" }));
    const shape = shapes.getByLabelText("Shape") as HTMLSelectElement;
    expect([...shape.options].map((o) => o.value)).toEqual(["auto", "undeformed"]);
    const animate = shapes.getByLabelText("Animate") as HTMLInputElement;
    expect(animate.checked).toBe(false);
    fireEvent.click(animate);
    expect(animate.checked).toBe(true);
    fireEvent.change(shape, { target: { value: "undeformed" } });
    expect(animate.disabled).toBe(true);
    // No other quantity to draw, no static figures, and of the exports the ParaView bundle alone,
    // a step per mode (M21.11).
    expect(settings().queryByLabelText("Quantity")).toBeNull();
    unfold("Export");
    const exports = within(settings().getByRole("region", { name: "Export" }));
    expect(exports.getAllByRole("button").map((b) => b.textContent)).toEqual(["Steps and surface for ParaView (ZIP)"]);
    expect(settings().queryByText(/von Mises|Reaction/)).toBeNull();
    unfold("Units shown");
    const units = within(settings().getByRole("group", { name: "Units shown" }));
    expect(units.getAllByRole("combobox").map((c) => c.closest(".ui-row")?.querySelector(".ui-row-name")?.textContent)).toEqual(["Frequency"]);
    fireEvent.change(settings().getByLabelText("Frequency"), { target: { value: "cpm" } });
    expect(frequencyOf(3)).toBe("3890");
    expect(frequencies.getByRole("columnheader", { name: "Frequency (cpm)" })).toBeTruthy();
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    window.localStorage.clear();
  });
});

describe("report options (M7.1)", () => {
  const defaults = {
    sections: ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"],
    views: [],
    titleBlock: { title: "Static structural", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
    unitSystem: "metric-mm",
  };
  const view = (id: string, name: string, result: unknown) => ({
    id,
    name,
    settings: { camera: { position: [1, 1, 1], target: [0, 0, 0] }, hiddenBodies: [], result },
    updatedAt: "2026-10-17T00:00:00.000Z",
  });
  /** Unfolds a group of the Report panel (M25.9): Revisions, Report text, Company, Figures. */
  const unfold = (title: string) => fireEvent.click(settings().getByRole("button", { name: new RegExp(`^${title}`), expanded: false }));
  const views = [
    view("v1", "Front", null),
    view("v2", "Iso stress", { quantity: "vonMises", deformation: "auto", extremes: true, cut: null }),
  ];

  it("sets sections, views, the title block, the unit system and the company name, and saves them", async () => {
    const sentOptions: unknown[] = [];
    const sentBranding: unknown[] = [];
    serve(
      routes([simulation()], {
        "GET /api/simulations/s1/report-options": { status: 200, json: { options: defaults, saved: false, updatedAt: null } },
        "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
        "GET /api/simulations/s1/views": { status: 200, json: { views } },
        "PUT /api/simulations/s1/report-options": (init) => {
          const options = JSON.parse(String(init?.body));
          sentOptions.push(options);
          return { status: 200, json: { options, saved: true, updatedAt: "2026-10-17T01:00:00.000Z" } };
        },
        "PUT /api/report-branding": (init) => {
          const body = JSON.parse(String(init?.body)) as { companyName: string };
          sentBranding.push(body);
          return { status: 200, json: { branding: { companyName: body.companyName, logo: null } } };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Report, incomplete" }));
    expect(((await settings().findByLabelText("Report title")) as HTMLInputElement).value).toBe("Static structural");
    expect(settings().getByText("A report is made from a solved run. Its options can be set now.")).toBeTruthy();
    const save = settings().getByRole("button", { name: "Save report options" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(settings().getByRole("checkbox", { name: "Run warnings" }));
    fireEvent.click(await settings().findByRole("checkbox", { name: "Iso stress" }));
    fireEvent.click(settings().getByRole("checkbox", { name: "Front (geometry)" }));
    // The row names the picked views in the order picked, which is the order they print in.
    expect(settings().getByText("Iso stress, Front")).toBeTruthy();
    fireEvent.change(settings().getByLabelText("Document number"), { target: { value: "CF-001" } });
    // The report prints in its own system (M7.6), starting as the project's.
    const reportUnits = settings().getByLabelText("Report unit system") as HTMLSelectElement;
    expect(reportUnits.value).toBe("metric-mm");
    fireEvent.change(reportUnits, { target: { value: "us-in" } });
    unfold("Company");
    fireEvent.change(settings().getByLabelText("Company name"), { target: { value: "Acme Engineering" } });
    expect(settings().getByText("Unsaved changes. Enter saves them, Esc discards them.")).toBeTruthy();
    fireEvent.click(save);

    expect(await settings().findByText("Report options saved.")).toBeTruthy();
    expect(sentOptions).toEqual([
      {
        sections: defaults.sections.filter((s) => s !== "warnings"),
        views: ["v2", "v1"],
        titleBlock: { ...defaults.titleBlock, documentNumber: "CF-001" },
        unitSystem: "us-in",
        // Options saved before M21.12 hold no author text; the panel sends it empty.
        authorText: { revisions: [], scope: "", assumptions: "", codes: [], conclusion: "" },
      },
    ]);
    expect(sentBranding).toEqual([{ companyName: "Acme Engineering" }]);
    expect(save.disabled).toBe(true);
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
    // Figures (M7.2) are drawn from a solved run.
    unfold("Figures");
    // The group and its one row are both named Figures (a row is a group of its own since M25.5).
    expect(within(settings().getAllByRole("group", { name: "Figures" })[0] as HTMLElement).getByText("None yet")).toBeTruthy();
    expect(settings().getByText("Run the simulation to make the report. It is made from the latest solved run.")).toBeTruthy();
  });

  it("lists the sections in printing order, moves them and saves the author's text (M21.12)", async () => {
    const sentOptions: { sections: string[]; authorText: Record<string, unknown> }[] = [];
    serve(
      routes([simulation()], {
        "GET /api/simulations/s1/report-options": { status: 200, json: { options: defaults, saved: true, updatedAt: null } },
        "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
        "GET /api/simulations/s1/views": { status: 200, json: { views: [] } },
        "PUT /api/simulations/s1/report-options": (init) => {
          const options = JSON.parse(String(init?.body));
          sentOptions.push(options);
          return { status: 200, json: { options, saved: true, updatedAt: "2026-12-17T01:00:00.000Z" } };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Report, incomplete" }));
    await settings().findByLabelText("Report title");
    const listed = () =>
      within(settings().getByRole("list", { name: "Sections" }))
        .getAllByRole("checkbox")
        .map((box) => [box.closest("li")?.textContent, (box as HTMLInputElement).checked]);
    // Options saved before M21.12 keep their order; each new section is listed where SPEC 12.2
    // puts it, after the ticked sections before it, and is not ticked.
    // The two sections of M25.9 fall in place the same way, and print only once ticked.
    expect(listed().slice(0, 8)).toEqual([
      ["Key results", false],
      ["Project and revision", true],
      ["Revisions and sign-off", false],
      ["Scope and objective", false],
      ["Assumptions", false],
      ["Codes and standards referenced", false],
      ["Model in brief, with a picture of each support and load", false],
      ["Geometry and units", true],
    ]);
    const up = (name: string) => settings().getByRole("button", { name: `Move ${name} up` }) as HTMLButtonElement;
    const down = (name: string) => settings().getByRole("button", { name: `Move ${name} down` }) as HTMLButtonElement;
    // Only a ticked section moves, and not past either end.
    expect(up("Project and revision").disabled).toBe(true);
    expect(up("Scope and objective").disabled).toBe(true);
    expect(down("Run warnings").disabled).toBe(true);
    fireEvent.click(down("Project and revision"));
    fireEvent.click(settings().getByRole("checkbox", { name: "Scope and objective" }));
    fireEvent.click(settings().getByRole("checkbox", { name: "Codes and standards referenced" }));
    fireEvent.click(settings().getByRole("checkbox", { name: "Run warnings" }));
    fireEvent.click(up("Mesh statistics"));
    // The author's text: a revision row, the scope's prompts, a code (an empty one is not sent).
    unfold("Revisions");
    unfold("Report text");
    fireEvent.click(settings().getByRole("button", { name: "Add a revision" }));
    const row = within(settings().getByRole("group", { name: "Row 1" }));
    fireEvent.change(row.getByLabelText("Revision"), { target: { value: "A" } });
    fireEvent.change(row.getByLabelText("Description"), { target: { value: "First issue" } });
    fireEvent.click(settings().getByRole("button", { name: "Insert the prompts" }));
    const scope = settings().getByRole("textbox", { name: "Scope and objective" }) as HTMLTextAreaElement;
    expect(scope.value.split("\n")[0]).toBe("Part or assembly analysed:");
    // The prompts are not added where they would take the scope past the limit the save holds.
    const prompts = settings().getByRole("button", { name: "Insert the prompts" }) as HTMLButtonElement;
    const prompted = scope.value;
    fireEvent.change(scope, { target: { value: "x".repeat(3900) } });
    expect(prompts.disabled).toBe(true);
    fireEvent.change(scope, { target: { value: prompted } });
    expect(prompts.disabled).toBe(false);
    fireEvent.click(settings().getByRole("button", { name: "Add a code or standard" }));
    fireEvent.change(settings().getByLabelText("Code 1"), { target: { value: "EN 13445-3" } });
    fireEvent.click(settings().getByRole("button", { name: "Add a code or standard" }));
    fireEvent.change(settings().getByRole("textbox", { name: "Conclusion" }), { target: { value: "Line one.\nLine two." } });
    fireEvent.click(settings().getByRole("button", { name: "Save report options" }));
    expect(await settings().findByText("Report options saved.")).toBeTruthy();
    expect(sentOptions).toHaveLength(1);
    expect(sentOptions[0]?.sections).toEqual([
      "geometry",
      "project",
      "scope",
      "codes",
      "mesh",
      "materials",
      "loadsSupports",
      "solver",
      "results",
      "reactions",
      "extremes",
    ]);
    expect(sentOptions[0]?.authorText).toEqual({
      revisions: [{ revision: "A", date: "", description: "First issue", preparedBy: "", checkedBy: "", approvedBy: "" }],
      scope: scope.value,
      assumptions: "",
      codes: ["EN 13445-3"],
      conclusion: "Line one.\nLine two.",
    });
    expect(settings().queryByText(/pass|fail|complian/i)).toBeNull();
  });

  it("lists the figures stored for the latest solved run and asks for saved options before drawing (M7.2)", async () => {
    const figure = {
      kind: "support",
      item: "fixed-1",
      caption: "Base (fixed support)",
      position: 0,
      width: 1600,
      height: 1000,
      sizeBytes: 52000,
      createdAt: "2026-10-17T02:00:00.000Z",
    };
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: { runs: [run({ status: "succeeded", stage: null, finishedAt: "2026-10-17T01:00:00.000Z" })] },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        "GET /api/simulations/s1/report-options": { status: 200, json: { options: defaults, saved: true, updatedAt: null } },
        "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
        "GET /api/simulations/s1/views": { status: 200, json: { views } },
        "GET /api/runs/r1/figures": { status: 200, json: { figures: [figure] } },
        "GET /api/runs/r1/report": { status: 200, json: { report: null } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Report, complete" }));
    await settings().findByLabelText("Report title");
    unfold("Figures");
    const figures = within(await settings().findByRole("list", { name: "Figures" }));
    const image = figures.getByRole("img", { name: "Base (fixed support)" }) as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("/api/runs/r1/figures/support/fixed-1?v=2026-10-17T02%3A00%3A00.000Z");
    expect(figures.getByText("Base (fixed support)")).toBeTruthy();
    const draw = settings().getByRole("button", { name: "Draw the figures again" }) as HTMLButtonElement;
    expect(draw.disabled).toBe(false);
    fireEvent.click(settings().getByRole("checkbox", { name: "Run warnings" }));
    expect(draw.disabled).toBe(true);
    expect(settings().getByText("Save the report options first: the figures follow the saved ones.")).toBeTruthy();
  });

  it("makes the report of the latest solved run and offers its Word file and PDF for download (M7.3, M7.4)", async () => {
    const report = (status: string, extra: Record<string, unknown> = {}) => ({
      report: {
        id: "rep1",
        status,
        problem: null,
        sizeBytes: null,
        pdfSizeBytes: null,
        createdAt: "2026-10-17T04:00:00.000Z",
        finishedAt: null,
        ...extra,
      },
    });
    let checks = 0;
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: { runs: [run({ status: "succeeded", stage: null, finishedAt: "2026-10-17T01:00:00.000Z" })] },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        // Sections without figures, so the report is asked for without drawing any.
        "GET /api/simulations/s1/report-options": {
          status: 200,
          json: { options: { ...defaults, sections: ["project", "extremes"] }, saved: true, updatedAt: null },
        },
        "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
        "GET /api/simulations/s1/views": { status: 200, json: { views } },
        "GET /api/runs/r1/figures": { status: 200, json: { figures: [] } },
        "GET /api/runs/r1/report": () => {
          checks += 1;
          if (checks === 1) return { status: 200, json: { report: null } };
          return {
            status: 200,
            json: report("succeeded", { sizeBytes: 245000, pdfSizeBytes: 142000, finishedAt: "2026-10-17T04:00:03.000Z" }),
          };
        },
        "POST /api/runs/r1/report": { status: 202, json: report("queued") },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Report, complete" }));
    const make = (await settings().findByRole("button", { name: "Make the report" })) as HTMLButtonElement;
    await waitFor(() => expect(make.disabled).toBe(false));
    // The report's state opens the panel and names the run it is made of (M22.26).
    expect(settings().getAllByRole("heading", { level: 3 })[0]?.textContent).toBe("Word and PDF report");
    expect(settings().getByText(`Run 1, solved Oct 17, 2026, 1:00 AM`)).toBeTruthy();
    expect(settings().getByText("No report made of this run yet.")).toBeTruthy();
    expect(settings().queryByRole("note", { name: "Setup changed" })).toBeNull();
    const shown = vi.fn();
    Element.prototype.scrollIntoView = shown;
    fireEvent.click(make);
    // What is happening comes into view as the button is pressed, and the files once they are made.
    expect(shown).toHaveBeenCalledTimes(1);
    expect(await settings().findByText("The report is waiting for the worker…")).toBeTruthy();
    expect(make.disabled).toBe(true);
    const link = (await settings().findByRole("link", { name: "Download the Word report" }, { timeout: 4000 })) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/runs/r1/report/docx?v=rep1");
    const pdf = settings().getByRole("link", { name: "Download the PDF report" }) as HTMLAnchorElement;
    expect(pdf.getAttribute("href")).toBe("/api/runs/r1/report/pdf?v=rep1");
    expect(settings().getByText(/\(245 kB\)/)).toBeTruthy();
    expect(settings().getByText(/\(142 kB\)/)).toBeTruthy();
    expect(make.disabled).toBe(false);
    // Brought into view in an effect, which a busy machine runs after the links are found.
    await waitFor(() => expect(shown).toHaveBeenCalledTimes(2));
    expect((shown.mock.contexts[1] as HTMLElement).contains(link)).toBe(true);
    expect(fetchMock.mock.calls.filter(([path]) => String(path).includes("/figures/")).length).toBe(0);
  });

  it("saves the changed options and makes the report of them with one button, where the panel's foot is covered (M22.33)", async () => {
    const calls: string[] = [];
    let refuse = true;
    serve(
      routes([simulation(supported)], {
        ...reportRoutes([solvedRun()]),
        "GET /api/simulations/s1/report-options": {
          status: 200,
          json: { options: { ...defaults, sections: ["project", "extremes"] }, saved: true, updatedAt: null },
        },
        "PUT /api/simulations/s1/report-options": (init) => {
          const options = JSON.parse(String(init?.body));
          calls.push(`saved ${options.titleBlock.title}`);
          if (refuse) return { status: 400, json: { error: "The title is too long." } };
          return { status: 200, json: { options, saved: true, updatedAt: "2026-10-17T01:00:00.000Z" } };
        },
        "POST /api/runs/r1/report": () => {
          calls.push("report asked for");
          return {
            status: 202,
            json: { report: { id: "rep1", status: "queued", problem: null, sizeBytes: null, pdfSizeBytes: null, createdAt: "2026-10-17T04:00:00.000Z", finishedAt: null } },
          };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Report, / }));
    const make = (await settings().findByRole("button", { name: "Make the report" })) as HTMLButtonElement;
    await waitFor(() => expect(make.disabled).toBe(false));
    // Nothing to save: the panel has its one main button, in the foot.
    expect(settings().queryByRole("button", { name: "Save and make the report" })).toBeNull();
    fireEvent.change(settings().getByLabelText("Report title"), { target: { value: "Bracket check" } });
    const both = () => settings().getByRole("button", { name: "Save and make the report" });
    // Options that were not stored make no report, and the reason is said.
    fireEvent.click(both());
    expect(await settings().findByText(/The title is too long\./)).toBeTruthy();
    expect(calls).toEqual(["saved Bracket check"]);
    refuse = false;
    fireEvent.click(both());
    expect(await settings().findByText("The report is waiting for the worker…")).toBeTruthy();
    expect(calls).toEqual(["saved Bracket check", "saved Bracket check", "report asked for"]);
    expect(settings().queryByRole("button", { name: "Save and make the report" })).toBeNull();
  });

  /** The Report panel's routes for a simulation with these runs. */
  const reportRoutes = (runs: RunView[]) => ({
    "GET /api/simulations/s1/runs": { status: 200, json: { runs } },
    "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
    "GET /api/simulations/s1/report-options": { status: 200, json: { options: defaults, saved: true, updatedAt: null } },
    "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
    "GET /api/simulations/s1/views": { status: 200, json: { views: [] } },
    "GET /api/runs/r1/figures": { status: 200, json: { figures: [] } },
    "DELETE /api/runs/r1/figures": { status: 200, json: { figures: [] } },
    "GET /api/runs/r1/report": { status: 200, json: { report: null } },
  });
  const solvedRun = (over: Partial<RunView> = {}) =>
    run({ status: "succeeded", stage: null, finishedAt: "2026-10-17T01:00:00.000Z", ...over });

  it("says when the setup has changed since the run the report is made of (M22.26)", async () => {
    const thicker = { ...supported, loads: [{ ...supported.loads[0], magnitude: { value: 2, unit: "MPa" } }] } as SimulationSpec;
    serve(routes([simulation(thicker)], reportRoutes([solvedRun({ number: 4 })])));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Report, / }));
    expect(await settings().findByText(`Run 4, solved Oct 17, 2026, 1:00 AM`)).toBeTruthy();
    const note = settings().getByRole("note", { name: "Setup changed" });
    expect(note.textContent).toContain("Setup changed since this run");
    expect(note.textContent).toContain("run again for the current setup");
  });

  it("says why there is no report to make of a run without results (M22.26)", async () => {
    serve(routes([simulation(supported)], reportRoutes([run({ number: 2, status: "failed", stage: null, problem: "It did not solve." }), solvedRun()])));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Report, / }));
    expect(
      await settings().findByText(
        "Run 2 ended without results, and a report is made of a solved run. Open one from Runs in the tree, or run the simulation again.",
      ),
    ).toBeTruthy();
    expect((settings().getByRole("button", { name: "Make the report" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says beside the report, not in a folded group, that its figures could not be drawn (M22.26)", async () => {
    serve(routes([simulation(supported)], reportRoutes([solvedRun()])));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Report, / }));
    const make = (await settings().findByRole("button", { name: "Make the report" })) as HTMLButtonElement;
    await waitFor(() => expect(make.disabled).toBe(false));
    fireEvent.click(make);
    // This test's viewer draws no figure: the drawing breaks off, and the panel says so and lets go.
    const problem = await settings().findByText(/figures? (were not|could not be) drawn/i);
    const group = settings().getByRole("button", { name: "Word and PDF report" }).closest(".ui-group");
    expect(group?.contains(problem)).toBe(true);
    await waitFor(() => expect(make.disabled).toBe(false));
  });

  it("sends the setup's classification lines with the request, each read on the run (M21.1)", async () => {
    const line = {
      id: "line-1",
      name: "Nozzle wall",
      start: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
      end: { x: { value: 10, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
      samples: 47,
      method: "asme",
      coordinateSystem: null,
      membrane: "PL",
      bending: "Q",
      peak: null,
      allowable: { value: 138, unit: "MPa" },
      yieldStrength: null,
    } as const;
    let sent: unknown = null;
    const fetchMock = serve(
      routes([simulation({ ...supported, classificationLines: [line] })], {
        // A modal run: the line is sent with the reason it has no stress to linearise.
        "GET /api/simulations/s1/runs": {
          status: 200,
          json: {
            runs: [
              run({
                status: "succeeded",
                stage: null,
                finishedAt: "2026-10-17T01:00:00.000Z",
                spec: { ...supported, solver: "pastix", analysis: "modal" },
              }),
            ],
          },
        },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        "GET /api/simulations/s1/report-options": {
          status: 200,
          json: { options: { ...defaults, sections: ["project", "linearisation"] }, saved: true, updatedAt: null },
        },
        "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
        "GET /api/simulations/s1/views": { status: 200, json: { views } },
        "GET /api/runs/r1/figures": { status: 200, json: { figures: [] } },
        "DELETE /api/runs/r1/figures": { status: 200, json: { figures: [] } },
        "GET /api/runs/r1/report": { status: 200, json: { report: null } },
        "POST /api/runs/r1/report": (init) => {
          sent = JSON.parse(String(init?.body));
          return {
            status: 202,
            json: { report: { id: "rep1", status: "queued", problem: null, sizeBytes: null, pdfSizeBytes: null, createdAt: "2026-10-17T04:00:00.000Z", finishedAt: null } },
          };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Report, / }));
    const make = (await settings().findByRole("button", { name: "Make the report" })) as HTMLButtonElement;
    await waitFor(() => expect(make.disabled).toBe(false));
    fireEvent.click(make);
    expect(await settings().findByText("The report is waiting for the worker…")).toBeTruthy();
    expect(sent).toMatchObject({
      lines: [{ id: "line-1", name: "Nozzle wall", allowable: 138e6, start: [0, 0, 0], end: [0.01, 0, 0], problem: MODAL_NO_STRESS }],
    });
    // The graphs of an earlier report are cleared first; a modal run asks for no mesh or stress.
    const paths = fetchMock.mock.calls.map(([path, init]) => `${init?.method ?? "GET"} ${String(path)}`);
    expect(paths).toContain("DELETE /api/runs/r1/figures");
    expect(paths.some((p) => p.includes("/api/runs/r1/mesh") || p.includes("/nodes"))).toBe(false);
  });

  it("uploads a logo, shows it with its size, and removes it", async () => {
    const logo = { contentType: "image/png", sizeBytes: 900, width: 320, height: 80, updatedAt: "2026-10-17T01:00:00.000Z" };
    const fetchMock = serve(
      routes([simulation()], {
        "GET /api/simulations/s1/report-options": { status: 200, json: { options: defaults, saved: false, updatedAt: null } },
        "GET /api/report-branding": { status: 200, json: { branding: { companyName: "Acme", logo: null } } },
        "GET /api/simulations/s1/views": { status: 200, json: { views: [] } },
        "POST /api/report-branding/logo": { status: 200, json: { branding: { companyName: "Acme", logo } } },
        "DELETE /api/report-branding/logo": { status: 200, json: { branding: { companyName: "Acme", logo: null } } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Report, incomplete" }));
    // No saved view: the report draws its plots by itself, and the ? mark says how to pick views.
    expect(await settings().findByText("Drawn automatically")).toBeTruthy();
    unfold("Company");
    expect(settings().getByText("No logo")).toBeTruthy();
    expect(settings().getByText("A PNG or JPEG of at most 1 MB.")).toBeTruthy();
    const file = new File([new Uint8Array([0x89, 0x50])], "logo.png", { type: "image/png" });
    fireEvent.change(settings().getByLabelText("Upload a logo"), { target: { files: [file] } });
    expect(await settings().findByText("Logo uploaded.")).toBeTruthy();
    expect(settings().getByText("PNG, 320 × 80 pixels")).toBeTruthy();
    expect((settings().getByRole("img", { name: "Your logo" }) as HTMLImageElement).getAttribute("src")).toBe(
      "/api/report-branding/logo?v=2026-10-17T01%3A00%3A00.000Z",
    );
    const upload = fetchMock.mock.calls.find(([path]) => String(path) === "/api/report-branding/logo");
    expect(upload?.[1]?.body).toBe(file);
    fireEvent.click(settings().getByRole("button", { name: "Remove the logo" }));
    expect(await settings().findByText("Logo removed.")).toBeTruthy();
    expect(settings().queryByRole("img", { name: "Your logo" })).toBeNull();
  });
});

describe("project tree (M15.1)", () => {
  const second = (over: Partial<SimulationView> = {}): SimulationView => ({
    ...simulation(),
    id: "s2",
    name: "Bolt load",
    geometryId: "g2",
    spec: { ...emptySpec, geometryId: "g2" },
    createdAt: "2026-10-16T12:00:00.000Z",
    ...over,
  });
  const housing = geometry({ id: "g2", name: "housing.step", createdAt: "2026-10-16T12:00:00.000Z" });
  const plate = geometry({ id: "g3", name: "plate.step", createdAt: "2026-10-17T12:00:00.000Z" });

  function twoOfEach(extra: Record<string, Route> = {}): Record<string, Route> {
    return {
      ...routes([simulation()], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [plate, housing, geometry()] } },
        "GET /api/simulations?projectId=p1": { status: 200, json: { simulations: [second(), simulation()] } },
        "GET /api/simulations/s2": { status: 200, json: { simulation: second() } },
        "GET /api/simulations/s2/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: null }] } },
        "GET /api/simulations/s2/runs": { status: 200, json: { runs: [] } },
        "GET /api/geometries/g2/display": { status: 200, bytes: display },
        "GET /api/geometries/g2/topology": { status: 200, json: topology },
        "GET /api/geometries/g3/display": { status: 200, bytes: display },
        "GET /api/geometries/g3/topology": { status: 200, json: topology },
      }),
      ...extra,
    };
  }

  it("lists the project's geometries and simulations, opens the newest and switches between them", async () => {
    serve(twoOfEach());
    render(<App />);
    // The newest simulation opens with its own geometry.
    expect(await screen.findByRole("button", { name: "Geometry, incomplete" })).toBeTruthy();
    // The tree's card is named for what it is (M25.8); the project's name is the title bar's.
    expect(tree().getByRole("heading", { name: "Model tree" })).toBeTruthy();
    expect(header().getByText("My project")).toBeTruthy();
    // The tree's rows, not its Find in tree button (M19.12a).
    const names = [...tree().getAllByRole("button")].filter((b) => b.classList.contains("tree-row")).map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 8)).toEqual([
      "Geometries",
      "plate.step, complete",
      "housing.step, complete",
      "bracket.step, complete",
      "Simulations",
      "Bolt load, incomplete",
      "Analysis settings, complete",
      "Geometry, incomplete",
    ]);
    expect(tree().getByRole("button", { name: "Static structural" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "housing.step, complete" }).getAttribute("aria-current")).toBe("true");

    // Another simulation opens with its geometry, and its row shows its marks.
    fireEvent.click(tree().getByRole("button", { name: "Static structural" }));
    expect(await tree().findByRole("button", { name: "Static structural, incomplete" })).toBeTruthy();
    expect(tree().getByRole("button", { name: "Bolt load" })).toBeTruthy();
    expect(within(settings().getByRole("region", { name: "Simulation" })).getByText("bracket.step")).toBeTruthy();

    // A geometry without a simulation offers to start one on it.
    fireEvent.click(tree().getByRole("button", { name: "plate.step, complete" }));
    expect(await tree().findByRole("button", { name: "Start setup" })).toBeTruthy();
    expect(tree().getByText(/Starts a simulation on plate\.step/)).toBeTruthy();
    expect(tree().getByRole("button", { name: "plate.step, complete" }).getAttribute("aria-current")).toBe("true");
  });

  it("keeps the simulation a person opened while another geometry's setup was being started, and its edits (M22.40)", async () => {
    const created = second({ id: "s3", name: "Static structural", geometryId: "g3", spec: { ...emptySpec, geometryId: "g3" } });
    let answer = () => {};
    const asked = new Promise<void>((resolve) => {
      answer = resolve;
    });
    serve(
      twoOfEach({
        "POST /api/simulations": async () => {
          await asked;
          return { status: 201, json: { simulation: created } };
        },
        "GET /api/simulations/s3": { status: 200, json: { simulation: created } },
        "GET /api/simulations/s3/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: null }] } },
        "GET /api/simulations/s3/runs": { status: 200, json: { runs: [] } },
      }),
    );
    render(<App />);
    expect(await screen.findByRole("button", { name: "Bolt load, incomplete" })).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: "plate.step, complete" }));
    fireEvent.click(await tree().findByRole("button", { name: "Start setup" }));
    fireEvent.click(tree().getByRole("button", { name: "Bolt load" }));
    fireEvent.click(await tree().findByRole("button", { name: "Materials, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Add an empty material" }));
    expect(await tree().findByRole("button", { name: /^Material 1, / })).toBeTruthy();
    answer();
    // The new simulation is listed; the one the person works in stays open with what was added to it.
    await waitFor(() => expect(tree().getAllByRole("button", { name: "Static structural" })).toHaveLength(2));
    expect(tree().getByRole("button", { name: /^Bolt load, / })).toBeTruthy();
    expect(tree().getByRole("button", { name: /^Material 1, / })).toBeTruthy();
    expect(settings().getByRole("region", { name: "Material" })).toBeTruthy();
    // Its geometry opens it, with its unit locked by it.
    fireEvent.click(tree().getByRole("button", { name: "plate.step, complete" }));
    expect(await tree().findByRole("button", { name: "Static structural, incomplete" })).toBeTruthy();
    expect(tree().queryByRole("button", { name: "Start setup" })).toBeNull();
    expect(await screen.findByText(/is locked, because a simulation uses this geometry/)).toBeTruthy();
  });

  it("starts another simulation on a geometry of the project and renames it", async () => {
    const created = second({ id: "s3", name: "Simulation 3", geometryId: "g3", spec: { ...emptySpec, geometryId: "g3" } });
    const fetchMock = serve(
      twoOfEach({
        // The geometry picked is asked for its check first (M22.38).
        "GET /api/geometries/g3/preparations": { status: 200, json: { preparations: [], currentPreparationId: null } },
        "GET /api/geometries/g3/topology": { status: 200, json: topology },
        "POST /api/simulations": { status: 201, json: { simulation: created } },
        "GET /api/simulations/s3": { status: 200, json: { simulation: created } },
        "GET /api/simulations/s3/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: null }] } },
        "GET /api/simulations/s3/runs": { status: 200, json: { runs: [] } },
        "PATCH /api/simulations/s3": (init) => ({
          status: 200,
          json: { simulation: { ...created, name: (JSON.parse(String(init?.body)) as { name: string }).name } },
        }),
      }),
    );
    render(<App />);
    // The tree's headings come before the project's lists answer; wait for both lists.
    expect(await screen.findByRole("button", { name: "plate.step, complete" })).toBeTruthy();
    expect(await tree().findByRole("button", { name: "Bolt load, incomplete" })).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: "Simulations" }));
    const panel = within(settings().getByRole("region", { name: "Simulations" }));
    expect(panel.getByLabelText("Name")).toHaveProperty("value", "Simulation 3");
    // Offered on the geometry shown first.
    expect(panel.getByLabelText("Geometry")).toHaveProperty("value", "g2");
    fireEvent.change(panel.getByLabelText("Geometry"), { target: { value: "g3" } });
    fireEvent.click(panel.getByRole("button", { name: "Create simulation" }));
    expect(await tree().findByRole("button", { name: "Simulation 3, incomplete" })).toBeTruthy();
    const create = fetchMock.mock.calls.find(([url, init]) => init?.method === "POST" && url === "/api/simulations");
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ geometryId: "g3", name: "Simulation 3" });

    const simulationPanel = within(settings().getByRole("region", { name: "Simulation" }));
    expect(simulationPanel.getByText("plate.step")).toBeTruthy();
    fireEvent.change(simulationPanel.getByLabelText("Name"), { target: { value: "Thermal check" } });
    fireEvent.click(simulationPanel.getByRole("button", { name: "Rename" }));
    expect(await tree().findByRole("button", { name: "Thermal check, incomplete" })).toBeTruthy();
  });

  it("shows the project's jobs in the strip and opens what a job works on", async () => {
    const job = (over: Partial<ProjectJob>): ProjectJob => ({
      id: "j1",
      type: "solve",
      status: "queued",
      stage: null,
      label: "Static structural, run 1",
      geometryId: "g1",
      simulationId: "s1",
      runId: "r1",
      failureMessage: null,
      createdAt: "2026-10-27T06:00:00.000Z",
      finishedAt: null,
      ...over,
    });
    serve(
      twoOfEach({
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [run({ stage: "queued" })] } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
        "GET /api/projects/p1/jobs": {
          status: 200,
          json: {
            jobs: [
              job({ wait: { status: "queued", queuePosition: 2, machineStarting: false, retryAfter: 10 } }),
              job({ id: "j2", type: "mesh", status: "running", stage: "meshing", label: "housing.step", simulationId: null, runId: null, geometryId: "g2" }),
              job({ id: "j3", type: "import", status: "failed", label: "plate.step", simulationId: null, runId: null, geometryId: "g3", finishedAt: "2026-10-27T06:01:00.000Z", failureMessage: "The file is not a STEP file." }),
            ],
          },
        },
      }),
    );
    render(<App />);
    const strip = within(await screen.findByRole("region", { name: "Jobs" }));
    expect(await strip.findByRole("button", { name: "Run, Static structural, run 1: 2nd in the queue" })).toBeTruthy();
    expect(strip.getByRole("button", { name: "Mesh, housing.step: meshing" })).toBeTruthy();
    expect(strip.getByRole("button", { name: "Import, plate.step: failed" }).getAttribute("title")).toBe("The file is not a STEP file.");
    // The strip can answer before the project's lists do: a job opens what those lists hold, so wait for both.
    expect(await screen.findByRole("button", { name: "plate.step, complete" })).toBeTruthy();
    expect(await tree().findByRole("button", { name: "Bolt load, incomplete" })).toBeTruthy();
    fireEvent.click(strip.getByRole("button", { name: "Run, Static structural, run 1: 2nd in the queue" }));
    expect(await tree().findByRole("button", { name: "Static structural, incomplete" })).toBeTruthy();
    const opened = await tree().findByRole("button", { name: "Run 1, incomplete" });
    await waitFor(() => expect(opened.getAttribute("aria-current")).toBe("true"));
    expect(settings().getByRole("heading", { name: "Run 1" })).toBeTruthy();
  });
});

describe("workspaces (M19.2a)", () => {
  const switcher = () => within(screen.getByRole("tablist", { name: "Workspaces" }));
  /** The workspace shown, as the switcher and the ribbon both say it. */
  const shown = () => {
    const name = switcher().getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
    expect(screen.getByRole("toolbar", { name: "Ribbon" }).getAttribute("data-workspace")).toBe(name?.toLowerCase());
    return name;
  };
  const ribbonTab = () =>
    within(screen.getByRole("toolbar", { name: "Ribbon" }))
      .getAllByRole("tab")
      .find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
  const go = (name: string) => fireEvent.click(switcher().getByRole("tab", { name: new RegExp(`^${name}`) }));
  const key = (digit: string) => fireEvent.keyDown(window, { key: digit, ctrlKey: true });

  const reportRoutes: Record<string, Route> = {
    "GET /api/simulations/s1/report-options": {
      status: 200,
      json: {
        options: {
          sections: ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"],
          views: [],
          titleBlock: { title: "Static structural", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
          unitSystem: "metric-mm",
        },
        saved: false,
        updatedAt: null,
      },
    },
    "GET /api/report-branding": { status: 200, json: { branding: { companyName: "", logo: null } } },
    "GET /api/simulations/s1/views": { status: 200, json: { views: [] } },
    "GET /api/runs/r1/report": { status: 200, json: { report: null } },
    "GET /api/runs/r1/figures": { status: 200, json: { figures: [] } },
  };

  it("shows the four workspaces in the title bar, Prepare first, each with its tabs and the Tools tab", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    expect(header().getByRole("tablist", { name: "Workspaces" })).toBeTruthy();
    expect(switcher().getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Prepare", "Model", "Solve", "Results"]);
    expect(shown()).toBe("Prepare");
    const tabs = () => within(screen.getByRole("toolbar", { name: "Ribbon" })).getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs()).toEqual(["Geometry", "Mesh", "Tools"]);
    go("Model");
    expect(shown()).toBe("Model");
    expect(tabs()).toEqual(["Materials", "Connections", "Supports", "Loads", "Analysis", "Tools"]);
    go("Solve");
    expect(tabs()).toEqual(["Solve", "Tools"]);
    go("Results");
    expect(tabs()).toEqual(["Results", "Report", "Tools"]);
    // Ctrl+1 to Ctrl+4 open them in the same order; another key or the digit alone does nothing.
    for (const [digit, name] of [["2", "Model"], ["4", "Results"], ["1", "Prepare"], ["3", "Solve"]] as const) {
      key(digit);
      expect(shown()).toBe(name);
    }
    key("5");
    fireEvent.keyDown(window, { key: "1" });
    fireEvent.keyDown(window, { key: "1", ctrlKey: true, shiftKey: true });
    expect(shown()).toBe("Solve");
  });

  it("moves to the workspace and tab of each kind of tree node that is opened", async () => {
    serve(routes([simulation(supported)], { ...finishedRun(), ...reportRoutes, "GET /api/meshes/m1/display": { status: 200, bytes: display } }));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    const nodes: readonly (readonly [node: string, workspace: string, tab: string])[] = [
      ["bracket.step, complete", "Prepare", "Geometry"],
      ["Geometry, complete", "Prepare", "Geometry"],
      ["Body 1, complete", "Prepare", "Geometry"],
      ["Coordinate systems, complete", "Prepare", "Geometry"],
      ["Mesh, complete", "Prepare", "Mesh"],
      ["Mesh 1, complete", "Prepare", "Mesh"],
      ["Analysis settings, complete", "Model", "Analysis"],
      ["Materials, complete", "Model", "Materials"],
      ["Steel, complete", "Model", "Materials"],
      ["Supports, complete", "Model", "Supports"],
      ["Base, complete", "Model", "Supports"],
      ["Loads, complete", "Model", "Loads"],
      ["Top, complete", "Model", "Loads"],
      ["Solver, complete", "Solve", "Solve"],
      ["Runs, complete", "Solve", "Solve"],
      ["Run 1, complete", "Results", "Results"],
      ["Report, complete", "Results", "Report"],
    ];
    for (const [node, workspace, tab] of nodes) {
      // From a workspace that is not the node's, so that opening it is what moves.
      go(workspace === "Solve" ? "Results" : "Solve");
      fireEvent.click(tree().getByRole("button", { name: node }));
      expect(shown(), node).toBe(workspace);
      expect(ribbonTab(), node).toBe(tab);
    }
    // A simulation's own row spans all four and leaves the workspace as it is.
    go("Model");
    fireEvent.click(tree().getByRole("button", { name: "Static structural, complete" }));
    expect(shown()).toBe("Model");
  });

  it("leaves the simulation byte for byte the same when the workspace changes", async () => {
    /** The body of the save an edit of the element order makes, after `before` was done. */
    async function saved(before: () => void): Promise<{ bodies: string[]; early: number }> {
      const bodies: string[] = [];
      serve(
        routes([simulation(supported)], {
          ...finishedRun(),
          "GET /api/meshes/m1/display": { status: 200, bytes: display },
          "PUT /api/simulations/s1/spec": (init) => {
            bodies.push(String(init?.body));
            return { status: 200, json: { simulation: simulation(JSON.parse(String(init?.body)) as SimulationSpec) } };
          },
        }),
      );
      render(<App />);
      await screen.findByRole("button", { name: "Run 1, complete" });
      before();
      // Nothing was sent by the changes of workspace: the setup did not change.
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
      const early = bodies.length;
      fireEvent.click(tree().getByRole("button", { name: "Mesh 1, complete" }));
      fireEvent.change(settings().getByLabelText("Element order"), { target: { value: "1" } });
      fireEvent.keyDown(settings().getByLabelText("Element order"), { key: "Enter" });
      await waitFor(() => expect(bodies).toHaveLength(1));
      cleanup();
      vi.unstubAllGlobals();
      return { bodies, early };
    }
    const still = await saved(() => {});
    const moved = await saved(() => {
      for (const name of ["Model", "Solve", "Results", "Prepare", "Results"]) {
        go(name);
        expect(shown()).toBe(name);
      }
      for (const digit of ["1", "2", "3", "4", "2"]) key(digit);
      expect(shown()).toBe("Model");
    });
    expect(moved.early).toBe(0);
    expect(moved.bodies).toEqual(still.bodies);
    expect(JSON.parse(moved.bodies[0] ?? "")).toEqual(withFingerprints({ ...supported, mesh: { ...supported.mesh, order: 1 } }, topology));
  });

  it("carries on each workspace the worst mark of its tree nodes", async () => {
    // Nothing is set up: every workspace has something missing, and says what in its tooltip.
    serve(routes([simulation()]));
    render(<App />);
    await screen.findByRole("button", { name: "Mesh 1, incomplete" });
    expect(switcher().getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Prepare, incomplete",
      "Model, incomplete",
      "Solve, incomplete",
      "Results, incomplete",
    ]);
    expect(switcher().getByRole("tab", { name: "Prepare, incomplete" }).getAttribute("title")).toContain(
      tree().getByRole("button", { name: "Mesh 1, incomplete" }).getAttribute("title") ?? "no note",
    );
    expect(switcher().getByRole("tab", { name: "Model, incomplete" }).getAttribute("title")).toContain(
      tree().getByRole("button", { name: "Materials, incomplete" }).getAttribute("title") ?? "no note",
    );
    cleanup();

    // A complete setup with a solved run: every node of the tree is complete, and so is every workspace.
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    expect(tree().queryByRole("button", { name: /, (incomplete|has a problem)$/ })).toBeNull();
    await waitFor(() =>
      expect(switcher().getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual([
        "Prepare, complete",
        "Model, complete",
        "Solve, complete",
        "Results, complete",
      ]),
    );
    cleanup();

    // A mesh that failed is a problem of Prepare alone; Solve waits for it, and Model is complete.
    serve(
      routes([simulation(supported)], {
        "GET /api/simulations/s1/meshes": {
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ status: "failed", problem: "The mesher stopped.", nodeCount: null, elementCount: null }) }] },
        },
      }),
    );
    render(<App />);
    const failed = await screen.findByRole("button", { name: "Mesh 1, has a problem" });
    expect(switcher().getByRole("tab", { name: "Prepare, has a problem" }).getAttribute("title")).toContain(failed.getAttribute("title") ?? "no note");
    expect(switcher().getByRole("tab", { name: "Model, complete" })).toBeTruthy();
    expect(switcher().getByRole("tab", { name: "Solve, incomplete" })).toBeTruthy();
  });

  it("offers Model when a mesh is ready and stays in Prepare until the offer is taken", async () => {
    serve(
      routes([simulation(meshed)], {
        "POST /api/simulations/s1/mesh": { status: 201, json: { mesh: mesh() } },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    expect(screen.queryByRole("button", { name: /^Go to / })).toBeNull();
    fireEvent.click(await settings().findByRole("button", { name: "Generate mesh" }));
    const offer = within((await screen.findByText("The mesh is ready.")).closest('[role="status"]') as HTMLElement);
    expect(shown()).toBe("Prepare");
    // The mesh is drawn where it was made, and the offer can be turned down.
    expect(await screen.findByText("Mesh: 4,000 elements, 7,108 nodes")).toBeTruthy();
    fireEvent.click(offer.getByRole("button", { name: "Go to Model" }));
    expect(shown()).toBe("Model");
    expect(screen.queryByText("The mesh is ready.")).toBeNull();
  });

  it("takes the offer of a finished mesh away once another mesh is asked for (M24.36)", async () => {
    const wait = { status: "queued", queuePosition: 1, machineStarting: false, retryAfter: 5 };
    const twoMeshes: SimulationSpec = {
      ...emptySpec,
      mesh: { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" } },
      meshes: [
        { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" } },
        { id: "mesh-2", name: "Fine", size: { value: 4, unit: "mm" } },
      ],
    };
    serve(
      routes([simulation(twoMeshes)], {
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: null }, { meshId: "mesh-2", mesh: null }] } },
        "POST /api/simulations/s1/mesh": (init) =>
          String(init?.body).includes("mesh-1")
            ? { status: 201, json: { mesh: mesh() } }
            : { status: 201, json: { mesh: mesh({ id: "m2", size: { value: 4, unit: "mm" }, status: "meshing", nodeCount: null, elementCount: null }), wait } },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Coarse (for runs), incomplete" }));
    fireEvent.click(await settings().findByRole("button", { name: "Generate mesh" }));
    expect(await screen.findByText('The mesh "Coarse" is ready.')).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: "Fine, incomplete" }));
    fireEvent.click(settings().getByRole("button", { name: "Generate mesh" }));
    expect(await settings().findByText("Waiting to start, 1st in the queue.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/is ready\.$/)).toBeNull());
    expect(screen.queryByRole("button", { name: "Go to Model" })).toBeNull();
    // The Meshes panel says of each mesh the same as its own.
    fireEvent.click(tree().getByRole("button", { name: /^Mesh, / }));
    expect(settings().getByText("for runs; 4,000 elements")).toBeTruthy();
    expect(settings().getByText("waiting to start, 1st in the queue")).toBeTruthy();
  });

  it("offers Results when a run finishes, and draws its results only there", async () => {
    const finished = finishedRun();
    const solved = (finished["GET /api/simulations/s1/runs"] as { json: { runs: RunView[] } }).json.runs[0];
    serve(
      routes([simulation(supported)], {
        ...finished,
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1": { status: 200, json: { run: solved } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    expect(shown()).toBe("Solve");
    const start = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(start).toHaveProperty("disabled", false));
    fireEvent.click(start);
    // The run is watched in Solve, in its own panel.
    expect(await settings().findByRole("heading", { name: "Run 1" })).toBeTruthy();
    expect(shown()).toBe("Solve");
    expect(screen.queryByText("Run 1 has finished.")).toBeNull();

    // The next check finds it solved: Results is offered, and nothing moves by itself.
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    const offer = within((await screen.findByText("Run 1 has finished.")).closest('[role="status"]') as HTMLElement);
    expect(await tree().findByRole("button", { name: "Run 1, complete" })).toBeTruthy();
    expect(shown()).toBe("Solve");
    expect(screen.queryByLabelText("Legend")).toBeNull();

    // Turned down, the offer goes and the workspace stays; the switcher still leads to the results.
    fireEvent.click(offer.getByRole("button", { name: "Close the offer" }));
    expect(screen.queryByText("Run 1 has finished.")).toBeNull();
    expect(shown()).toBe("Solve");
    go("Results");
    expect((await screen.findByLabelText("Legend")).textContent).toContain("Von Mises stress (MPa)");
    // Back in another workspace the model is drawn again, with the run still open.
    go("Model");
    await waitFor(() => expect(screen.queryByLabelText("Legend")).toBeNull());
    expect(settings().getByRole("heading", { name: "Run 1" })).toBeTruthy();
  });

  it("takes the offer of a finished run to Results with that run's results", async () => {
    const finished = finishedRun();
    const solved = (finished["GET /api/simulations/s1/runs"] as { json: { runs: RunView[] } }).json.runs[0];
    serve(
      routes([simulation(supported)], {
        ...finished,
        "GET /api/simulations/s1/runs": { status: 200, json: { runs: [] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1": { status: 200, json: { run: solved } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    const start = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(start).toHaveProperty("disabled", false));
    fireEvent.click(start);
    await settings().findByRole("heading", { name: "Run 1" });
    // Somewhere else when it finishes: the offer comes there too.
    fireEvent.click(tree().getByRole("button", { name: "Steel, complete" }));
    expect(shown()).toBe("Model");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    const offer = within((await screen.findByText("Run 1 has finished.")).closest('[role="status"]') as HTMLElement);
    expect(shown()).toBe("Model");
    fireEvent.click(offer.getByRole("button", { name: "Go to Results" }));
    expect(shown()).toBe("Results");
    expect(ribbonTab()).toBe("Results");
    expect(settings().getByRole("heading", { name: "Run 1" })).toBeTruthy();
    expect((await screen.findByLabelText("Legend")).textContent).toContain("Von Mises stress (MPa)");
    expect(screen.queryByText("Run 1 has finished.")).toBeNull();
  });
});

describe("the layout of SPEC 13.1 (M19.2c)", () => {
  const status = () => within(screen.getByRole("contentinfo", { name: "Status" }));
  const ribbon = () => within(screen.getByRole("toolbar", { name: "Ribbon" }));
  const dock = () => within(screen.getByRole("region", { name: "Dock" }));
  const switcherShown = () =>
    within(screen.getByRole("tablist", { name: "Workspaces" }))
      .getAllByRole("tab")
      .find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;

  it("draws the title bar's menus, the dock folded to its tabs and the status bar's parts", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    // Title bar: the app menu, the project's name, the switcher, help and the user menu.
    for (const name of ["App menu", "Help", "User menu"]) {
      expect(header().getByRole("button", { name }).getAttribute("aria-haspopup")).toBe("menu");
    }
    expect(header().getByText("My project")).toBeTruthy();
    expect(header().getByRole("tablist", { name: "Workspaces" })).toBeTruthy();
    // The unit system moved to the status bar, and the user's links left it for the user menu.
    expect(header().queryByLabelText("Unit system")).toBeNull();
    expect(status().getByLabelText("Unit system")).toBeTruthy();
    for (const gone of ["Profile", "Usage", "Admin", "Sign out"]) expect(status().queryByRole("button", { name: gone })).toBeNull();
    expect(status().getByTestId("status-selection").textContent).toBe("Nothing selected");
    expect(status().getByRole("region", { name: "Jobs" })).toBeTruthy();
    expect(status().getByRole("button", { name: /^Messages: / })).toBeTruthy();
    // The engine versions left the status bar (M25.8, ADR-348 item 12): they stay in the run's record.
    expect(status().queryByTestId("status-engines")).toBeNull();
    expect(status().queryByText(/CalculiX/)).toBeNull();
    // The dock starts folded and draws nothing; the status bar's button opens it, with a tab for
    // what has content: the messages, the open run's log and the mesh's two tabs.
    expect(screen.queryByRole("region", { name: "Dock" })).toBeNull();
    expect(status().getByRole("button", { name: /^Messages: / }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(status().getByRole("button", { name: /^Messages: / }));
    expect(dock().getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Messages", "Log", "Statistics", "Quality"]);
    expect(dock().getByRole("tabpanel")).toBeTruthy();
    fireEvent.click(status().getByRole("button", { name: /^Messages: / }));
    expect(screen.queryByRole("region", { name: "Dock" })).toBeNull();
  });

  it("says in the status bar what the viewer has selected", async () => {
    serve(routes([simulation()]));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    expect(status().getByTestId("status-selection").textContent).toBe("Nothing selected");
    act(() => scene.events[0]?.onPick(3));
    expect(status().getByTestId("status-selection").textContent).toBe("Selected: 1 face");
    act(() => scene.events[0]?.onPick(7));
    expect(status().getByTestId("status-selection").textContent).toBe("Selected: 2 faces");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(status().getByTestId("status-selection").textContent).toBe("Nothing selected");
  });

  it("folds the ribbon to its tabs with Ctrl+F1, shows a tab's commands for a moment, and unfolds it again", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    expect(ribbon().getByRole("tabpanel")).toBeTruthy();
    fireEvent.keyDown(window, { key: "F1", ctrlKey: true });
    expect(ribbon().queryByRole("tabpanel")).toBeNull();
    expect(ribbon().getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Geometry", "Mesh", "Tools"]);
    expect(ribbon().getByRole("button", { name: "Collapse the ribbon" }).getAttribute("aria-pressed")).toBe("true");
    // A click on a tab shows its commands over the viewer; Escape folds them away.
    fireEvent.click(ribbon().getByRole("tab", { name: "Mesh" }));
    expect(ribbon().getByRole("tabpanel").className).toContain("ribbon-panel-peek");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(ribbon().queryByRole("tabpanel")).toBeNull();
    // Using a command folds them away too.
    fireEvent.click(ribbon().getByRole("tab", { name: "Mesh" }));
    fireEvent.click(ribbon().getByRole("button", { name: "Settings" }));
    expect(ribbon().queryByRole("tabpanel")).toBeNull();
    // A press outside the ribbon too.
    fireEvent.click(ribbon().getByRole("tab", { name: "Mesh" }));
    fireEvent.mouseDown(screen.getByRole("navigation", { name: "Simulation tree" }));
    expect(ribbon().queryByRole("tabpanel")).toBeNull();
    // Ctrl+F1 again, or the button, unfolds it.
    fireEvent.keyDown(window, { key: "F1", ctrlKey: true });
    expect(ribbon().getByRole("tabpanel").className).not.toContain("ribbon-panel-peek");
    fireEvent.click(ribbon().getByRole("button", { name: "Collapse the ribbon" }));
    expect(ribbon().queryByRole("tabpanel")).toBeNull();
    fireEvent.click(ribbon().getByRole("button", { name: "Collapse the ribbon" }));
    expect(ribbon().getByRole("tabpanel")).toBeTruthy();
    // F1 alone does nothing to it.
    fireEvent.keyDown(window, { key: "F1" });
    expect(ribbon().getByRole("tabpanel")).toBeTruthy();
  });

  it("gives the viewer the whole screen with F11 or its button, and brings the rest back with F11 or Escape", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    const { container } = render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    const shell = () => container.querySelector(".shell") as HTMLElement;
    const full = () => screen.getByRole("button", { name: "Full screen" });
    expect(shell().className).not.toContain("shell-viewer-full");
    fireEvent.keyDown(window, { key: "F11" });
    expect(shell().className).toContain("shell-viewer-full");
    expect(full().getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "F11" });
    expect(shell().className).not.toContain("shell-viewer-full");
    fireEvent.click(full());
    expect(shell().className).toContain("shell-viewer-full");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(shell().className).not.toContain("shell-viewer-full");
    expect(full().getAttribute("aria-pressed")).toBe("false");
  });

  it("generates the mesh with g, cuts the model with x and renames with F2, and fires no key while a field is typed in (M19.12a)", async () => {
    const { sent, route } = saves();
    const fetchMock = serve(
      routes([simulation()], {
        "PUT /api/simulations/s1/spec": route,
        "POST /api/simulations/s1/mesh": { status: 201, json: { mesh: mesh({ status: "meshing", nodeCount: null, elementCount: null }) } },
      }),
    );
    const { container } = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Mesh 1, incomplete" }));
    const meshPosts = () => fetchMock.mock.calls.filter(([path, init]) => path === "/api/simulations/s1/mesh" && init?.method === "POST").length;
    // g does nothing while Generate cannot be used.
    fireEvent.keyDown(window, { key: "g", code: "KeyG" });
    expect(meshPosts()).toBe(0);
    const size = settings().getByLabelText("Global size");
    fireEvent.change(size, { target: { value: "5" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.mesh).toEqual({ size: { value: 5, unit: "mm" } }));
    await waitFor(() => expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", false));
    expect(switcherShown()).toBe("Prepare");

    // In a field the keys are the field's: no command, workspace, fold or full screen.
    for (const press of [
      { key: "g", code: "KeyG" },
      { key: "x", code: "KeyX" },
      { key: "2", code: "Digit2", ctrlKey: true },
      { key: "F1", code: "F1", ctrlKey: true },
      { key: "F11", code: "F11" },
      { key: "F3", code: "F3" },
    ]) {
      expect(fireEvent.keyDown(size, press), press.key).toBe(true);
    }
    expect(meshPosts()).toBe(0);
    expect(screen.queryByLabelText("Cut plane", { selector: "section" })).toBeNull();
    expect(switcherShown()).toBe("Prepare");
    expect(ribbon().getByRole("tabpanel")).toBeTruthy();
    expect((container.querySelector(".shell") as HTMLElement).className).not.toContain("shell-viewer-full");
    expect(screen.queryByRole("textbox", { name: "Find in tree" })).toBeNull();

    // Outside a field, x cuts the model and takes the cut away, as Section view does.
    fireEvent.keyDown(window, { key: "x", code: "KeyX" });
    expect(screen.getByLabelText("Cut plane", { selector: "section" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "x", code: "KeyX" });
    expect(screen.queryByLabelText("Cut plane", { selector: "section" })).toBeNull();
    // g generates the mesh, as Generate does.
    expect(fireEvent.keyDown(window, { key: "g", code: "KeyG" })).toBe(false);
    await waitFor(() => expect(meshPosts()).toBe(1));
    // F2 gives the keys to the name of the item open, its text selected.
    fireEvent.keyDown(window, { key: "F2", code: "F2" });
    const name = settings().getByLabelText("Name") as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, name.value.length]);
    // F3 opens the tree's find field.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(window, { key: "F3", code: "F3" });
    await waitFor(() => expect(document.activeElement).toBe(tree().getByRole("textbox", { name: "Find in tree" })));
  });

  it("opens the keyboard map from the Tools tab and the Help menu, and no key of the workbench fires behind it (M19.12a)", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    fireEvent.click(ribbon().getByRole("tab", { name: "Tools" }));
    fireEvent.click(ribbon().getByRole("button", { name: "Keyboard map" }));
    const map = screen.getByRole("dialog", { name: "Keyboard map" });
    expect(within(map).getByRole("rowheader", { name: "Generate" })).toBeTruthy();
    // Behind the open map Ctrl+2 moves nowhere.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "2", code: "Digit2", ctrlKey: true });
    expect(switcherShown()).toBe("Prepare");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Keyboard map" })).toBeNull();
    fireEvent.click(header().getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Keyboard map" }));
    expect(screen.getByRole("dialog", { name: "Keyboard map" })).toBeTruthy();
  });

  it("opens Model info from the Tools tab: the model's bodies, faces, nodes and elements, its analysis type and units (M19.12d)", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    fireEvent.click(ribbon().getByRole("tab", { name: "Tools" }));
    fireEvent.click(ribbon().getByRole("button", { name: "Model info" }));
    const info = within(screen.getByRole("dialog", { name: "Model info" }));
    const value = (name: string) => info.getByRole("rowheader", { name }).nextElementSibling?.firstElementChild?.textContent;
    // The fixture's topology: one body of two faces; its mesh: 7108 nodes and 4000 ten-node elements.
    expect(["Bodies", "Faces", "Mesh in use", "Nodes", "Elements", "Analysis type", "Unit system"].map(value)).toEqual([
      "1",
      "2",
      "Mesh 1",
      "7,108",
      "4,000",
      "Linear static",
      "Metric (mm, N, MPa)",
    ]);
    // Behind it no key of the workbench fires; Esc shuts it.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "2", code: "Digit2", ctrlKey: true });
    expect(switcherShown()).toBe("Prepare");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Model info" })).toBeNull();
  });

  it("lists the pre-run checks in Messages with counts and filters, and Go to object opens the node a message names", async () => {
    serve(routes([simulation()]));
    render(<App />);
    await screen.findByRole("button", { name: "Materials, incomplete" });
    const count = status().getByRole("button", { name: /^Messages: / });
    await waitFor(() => expect(count.getAttribute("aria-label")).toBe("Messages: 4 warnings"));
    // Each node a warning points at carries the orange outline (SPEC 13.6, M19.12d), and only those.
    const outlined = () =>
      tree()
        .getAllByRole("button")
        .filter((row) => row.classList.contains("tree-row-warned"))
        .map((row) => row.querySelector(".tree-label")?.textContent);
    expect(outlined()).toEqual(["Mesh 1", "Materials", "Supports", "Loads"]);
    fireEvent.click(count);
    const pane = within(dock().getByRole("tabpanel"));
    const rows = () => within(pane.getByRole("table", { name: "Messages" })).getAllByRole("row").slice(1);
    expect(rows().map((row) => row.textContent)).toEqual([
      "WarningsThere is no material. Add a material under Materials.Pre-run checkGo to object",
      "WarningsThere is no support, so the part is free to move. Add a support under Supports.Pre-run checkGo to object",
      "WarningsThere is no load, so every result would be zero. Add a load under Loads, or give a prescribed displacement a value other than zero.Pre-run checkGo to object",
      "WarningsThere is no global mesh size. Enter one under Mesh.Pre-run checkGo to object",
    ]);
    expect(pane.getAllByRole("button", { name: /^(Errors|Warnings|Info) \d+$/ }).map((b) => b.textContent)).toEqual(["Errors 0", "Warnings 4", "Info 0"]);
    // A kind filtered out leaves its rows out until it is pressed again.
    fireEvent.click(pane.getByRole("button", { name: "Warnings 4" }));
    expect(pane.queryByRole("table", { name: "Messages" })).toBeNull();
    expect(pane.getByText("Every message is filtered out. Press a kind above to show it again.")).toBeTruthy();
    fireEvent.click(pane.getByRole("button", { name: "Warnings 4" }));
    expect(rows()).toHaveLength(4);
    // Go to object opens the node, in its workspace.
    const support = rows()[1] as HTMLElement;
    expect(within(support).getByRole("button", { name: "Go to object" }).getAttribute("title")).toBe("Open Supports");
    fireEvent.click(within(support).getByRole("button", { name: "Go to object" }));
    expect(await settings().findByRole("heading", { name: "Supports" })).toBeTruthy();
    expect(switcherShown()).toBe("Model");
    expect(tree().getByRole("button", { name: /^Supports/ }).getAttribute("aria-current")).toBe("true");
    // The dock folds away again.
    fireEvent.click(dock().getByRole("button", { name: "Hide the dock" }));
    expect(screen.queryByRole("region", { name: "Dock" })).toBeNull();
  });

  it("lists a job that failed as an error, and Go to object opens what it worked on", async () => {
    const failed: ProjectJob = {
      id: "j1",
      type: "solve",
      status: "failed",
      stage: null,
      label: "Static structural, run 1",
      geometryId: "g1",
      simulationId: "s1",
      runId: "r1",
      failureMessage: "The solver ran out of memory.",
      createdAt: "2026-10-27T06:00:00.000Z",
      finishedAt: "2026-10-27T06:01:00.000Z",
    };
    serve(routes([simulation(supported)], { ...finishedRun(), "GET /api/projects/p1/jobs": { status: 200, json: { jobs: [failed] } } }));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    const count = status().getByRole("button", { name: /^Messages: / });
    await waitFor(() => expect(count.getAttribute("aria-label")).toBe("Messages: 1 error"));
    // What was there when the project opened does not pop.
    expect(screen.queryByRole("status", { name: "New messages" })).toBeNull();
    fireEvent.click(count);
    const row = within(dock().getByRole("table", { name: "Messages" })).getAllByRole("row")[1] as HTMLElement;
    expect(row.textContent).toBe('ErrorsRun "Static structural, run 1" failed. The solver ran out of memory.RunGo to object');
    fireEvent.click(within(row).getByRole("button", { name: "Go to object" }));
    // A run whose job failed has no results to read: it opens in Solve.
    expect(await settings().findByRole("heading", { name: "Run 1" })).toBeTruthy();
    expect(switcherShown()).toBe("Solve");
  });

  it("shows the open run's solver log in the dock's Log", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    fireEvent.click(status().getByRole("button", { name: /^Messages: / }));
    fireEvent.click(await dock().findByRole("tab", { name: "Log" }));
    const pane = within(dock().getByRole("tabpanel"));
    expect(pane.getByText("Run 1 solver log")).toBeTruthy();
    await waitFor(() => expect(pane.getByText("Job finished")).toBeTruthy());
    // The dock's own button folds it.
    fireEvent.click(dock().getByRole("button", { name: "Hide the dock" }));
    expect(screen.queryByRole("region", { name: "Dock" })).toBeNull();
  });

  it("draws no Log tab before any run: a dock tab is drawn when it has content", async () => {
    serve(routes([simulation()]));
    render(<App />);
    await screen.findByRole("button", { name: "Materials, incomplete" });
    fireEvent.click(status().getByRole("button", { name: /^Messages: / }));
    expect(dock().getAllByRole("tab").map((tab) => tab.textContent?.replace(/\d+$/, ""))).toEqual(["Messages"]);
    expect(dock().queryByRole("tab", { name: "Log" })).toBeNull();
  });

  it("lists start page, new, open and the recent projects in the app menu, and opens what is chosen", async () => {
    const other = project({ id: "p2", name: "Pump housing", lastOpenedAt: "2026-10-21T08:00:00.000Z" });
    serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "GET /api/projects": { status: 200, json: { projects: [project(), other], folders: [], trashRetentionDays: 30 } },
        "GET /api/projects/p2": { status: 200, json: { project: other } },
        "POST /api/projects/p2/opened": { status: 200, json: { project: other } },
        "GET /api/geometries?projectId=p2": { status: 200, json: { geometries: [] } },
        "GET /api/simulations?projectId=p2": { status: 200, json: { simulations: [] } },
        "GET /api/projects/p2/jobs": { status: 200, json: { jobs: [] } },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    fireEvent.click(header().getByRole("button", { name: "App menu" }));
    const menu = within(screen.getByRole("menu", { name: "App menu" }));
    expect(await menu.findByRole("menuitem", { name: "Pump housing" })).toBeTruthy();
    expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Start page", "New project", "Open", "Project page", "Pump housing", "My project"]);
    expect(menu.getByRole("menuitem", { name: "My project" }).getAttribute("aria-current")).toBe("page");
    // The first item has the focus; the arrows move it and Escape closes the menu.
    expect(document.activeElement?.textContent).toBe("Start page");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("New project");
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "App menu" })).toBeNull();
    expect(document.activeElement).toBe(header().getByRole("button", { name: "App menu" }));
    // A recent project opens in the workbench.
    fireEvent.click(header().getByRole("button", { name: "App menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pump housing" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p2"));
  });

  it("goes to the start page's new-project dialog from New project (M19.5a)", async () => {
    serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "GET /api/projects": { status: 200, json: { projects: [project()], folders: [], trashRetentionDays: 30 } },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    fireEvent.click(header().getByRole("button", { name: "App menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New project" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app"));
    const dialog = within(await screen.findByRole("dialog", { name: "New project" }));
    expect((dialog.getByLabelText("Title") as HTMLInputElement).value).toBe("New project");
  });

  it("offers the Tools tab's help commands in the help menu, each of them built", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    const open = vi.fn();
    vi.stubGlobal("open", open);
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    fireEvent.click(header().getByRole("button", { name: "Help" }));
    const menu = within(screen.getByRole("menu", { name: "Help" }));
    expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["User guide", "Keyboard map", "Feedback", "Known limitations", "Roadmap", "About ClearFEA"]);
    // Feedback is built since M22.6a: the same entry as the Tools tab's, with its tooltip.
    const feedback = menu.getByRole("menuitem", { name: "Feedback" });
    expect(feedback.getAttribute("aria-disabled")).toBeNull();
    expect(feedback.getAttribute("title")).toBe(
      "Write a note about ClearFEA. The project and run identifiers and the browser details go with it, never the model",
    );
    // The keyboard map is built since M19.12a.
    expect(menu.getByRole("menuitem", { name: "Keyboard map" }).getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(menu.getByRole("menuitem", { name: "User guide" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "Help" })).toBeNull();
    // The About box (M24.5): opened from the same menu, it names the licence and the software it runs on.
    fireEvent.click(header().getByRole("button", { name: "Help" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Help" })).getByRole("menuitem", { name: "About ClearFEA" }));
    const about = within(await screen.findByRole("dialog", { name: "About ClearFEA" }));
    expect(about.getAllByText("AGPL-3.0-or-later", { exact: false }).length).toBeGreaterThan(0);
    expect(about.getAllByText("CalculiX CrunchiX").length).toBeGreaterThan(0);
    fireEvent.click(about.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "About ClearFEA" })).toBeNull();
  });

  it("opens Feedback from the help menu with the ids of the project and the run shown, and nothing of the model (M22.6a)", async () => {
    const capabilities = {
      signIn: { providers: ["local"], challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
      links: {},
      commits: { workbench: "development" },
    };
    forgetCapabilities();
    serve(routes([simulation(supported)], { ...finishedRun(), "GET /api/capabilities": { status: 200, json: capabilities } }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Run 1, complete" }));
    fireEvent.click(header().getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Feedback" }));
    const dialog = within(screen.getByRole("dialog", { name: "Feedback" }));
    const sent = within(await dialog.findByRole("region", { name: "Sent with your note" }));
    const rows = sent.getAllByRole("row").map((row) => [row.querySelector("th")?.textContent, row.querySelector("td")?.textContent]);
    expect(rows.map(([label]) => label)).toEqual(["Project identifier", "Run identifier", "Page", "Browser", "Window size", "ClearFEA commit"]);
    expect(rows[0]?.[1]).toBe(project().id);
    expect(rows[2]?.[1]).toBe(window.location.pathname);
    // No name the workbench holds is in the dialog: not the project's, the file's or the simulation's.
    const text = screen.getByRole("dialog", { name: "Feedback" }).textContent ?? "";
    for (const name of [project().name, simulation(supported).name]) expect(text).not.toContain(name);
    forgetCapabilities();
  });
});

describe("Simple and Advanced modes (M19.2d)", () => {
  const PROFILE = {
    id: "a",
    login: "alice",
    name: "Alice",
    email: null,
    picture: null,
    defaultUnitSystem: "metric-mm",
    titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
    firstRunSeenAt: "2026-10-14T12:00:00.000Z",
    signIn: "password",
    createdAt: "2026-10-14T12:00:00.000Z",
  };
  const profileRoute = (interfaceMode: "simple" | "advanced"): Record<string, Route> => ({
    "GET /api/profile": { status: 200, json: { profile: { ...PROFILE, interfaceMode } } },
  });
  /** Answers PUT /mode as the API does, recording each mode sent. */
  const modes = (spec: SimulationSpec) => {
    const sent: unknown[] = [];
    const route = (init?: RequestInit): Reply => {
      const { mode } = JSON.parse(String(init?.body)) as { mode: unknown };
      sent.push(mode);
      return { status: 200, json: { simulation: { ...simulation(spec), mode } } };
    };
    return { sent, route };
  };
  const ribbon = () => within(screen.getByRole("toolbar", { name: "Ribbon" }));
  const go = (name: string) =>
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: new RegExp(`^${name}`) }));
  const tab = (name: string) => fireEvent.click(ribbon().getByRole("tab", { name }));

  it("opens a simulation saved before the modes unchanged, in the user's mode, and saves nothing", async () => {
    const fetchMock = serve(routes([simulation(supported)], profileRoute("advanced")));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    expect(await settings().findByRole("combobox", { name: "Equation solver" })).toBeTruthy();
    expect(modeShown()).toBe("Advanced");
    expect(ownMode()).toBe("Use my default (Advanced)");
    // The switch left the head of the settings panel.
    expect(settings().queryByRole("group", { name: "Interface mode" })).toBeNull();
    // Opening it writes nothing: no setup and no mode.
    expect(fetchMock.mock.calls.filter(([, init]) => (init?.method ?? "GET") !== "GET" && init?.method !== "POST")).toEqual([]);
  });

  it("trims the ribbon, the panels and the help menu to L1 in Simple mode, without greyed commands", async () => {
    serve(routes([simulation(supported)], profileRoute("simple")));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    // The solver is chosen automatically at L1 (SPEC 10.1).
    expect(settings().queryByRole("combobox", { name: "Equation solver" })).toBeNull();
    expect(settings().getByRole("button", { name: "Run" })).toBeTruthy();
    go("Model");
    tab("Supports");
    expect(ribbon().getByRole("button", { name: "Fixed" })).toBeTruthy();
    expect(ribbon().queryByRole("button", { name: "Elastic support" })).toBeNull();
    // Symmetry is an L1 support (SPEC 8.1; M21.9).
    expect(ribbon().getByRole("button", { name: "Symmetry" })).toBeTruthy();
    tab("Loads");
    expect(ribbon().getByRole("button", { name: "Force" })).toBeTruthy();
    expect(ribbon().queryByRole("button", { name: "Remote force and moment" })).toBeNull();
    expect(ribbon().queryByRole("group", { name: "Cases commands" })).toBeNull();
    go("Solve");
    expect(ribbon().queryByRole("group", { name: "Solver commands" })).toBeNull();
    // Check model is L1 (SPEC 13.3), built since M21.9.
    expect(within(ribbon().getByRole("group", { name: "Check commands" })).getByRole("button", { name: "Check model" })).toBeTruthy();
    // The Loads group's panel offers the L1 loads only.
    fireEvent.click(tree().getByRole("button", { name: /^Loads,/ }));
    await settings().findByRole("region", { name: "Loads" });
    const adds = within(settings().getByRole("group", { name: "Add" })).getAllByRole("button").map((b) => b.textContent);
    expect(adds).toEqual(["Add a pressure", "Add a force", "Add gravity", "Add a temperature change"]);
    // The mesh shows its element order without the choice.
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    const mesh = within(await settings().findByRole("region", { name: "Mesh" }));
    expect(mesh.queryByRole("combobox", { name: "Element order" })).toBeNull();
    expect(mesh.getByText("Second order (10-node tetrahedra)")).toBeTruthy();
    // Every help command is built since M22.6a, so Simple mode's menu has all three.
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    const help = within(screen.getByRole("menu", { name: "Help" }));
    expect(help.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["User guide", "Keyboard map", "Feedback", "Known limitations", "Roadmap", "About ClearFEA"]);
  });

  it("switches one simulation to Advanced and back to the user's mode, saving the mode and never the setup", async () => {
    const { sent, route } = modes(supported);
    const fetchMock = serve(routes([simulation(supported)], { ...profileRoute("simple"), "PUT /api/simulations/s1/mode": route }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    chooseMode("Advanced");
    expect(await settings().findByRole("combobox", { name: "Equation solver" })).toBeTruthy();
    expect(sent).toEqual(["advanced"]);
    expect(ownMode()).toBe("Advanced, for this simulation only");
    go("Model");
    tab("Supports");
    expect(ribbon().getByRole("button", { name: "Elastic support" })).toBeTruthy();
    tab("Loads");
    expect(ribbon().getByRole("button", { name: "Remote force and moment" })).toBeTruthy();
    tab("Supports");
    inModeMenu((menu) => fireEvent.click(menu.getByRole("menuitemradio", { name: "Use my default (Simple)" })));
    pressEnter();
    await waitFor(() => expect(settings().queryByRole("combobox", { name: "Equation solver" })).toBeNull());
    expect(sent).toEqual(["advanced", null]);
    expect(ribbon().queryByRole("button", { name: "Elastic support" })).toBeNull();
    expect(fetchMock.mock.calls.some(([path]) => path === "/api/simulations/s1/spec")).toBe(false);
  });

  it("shows the chosen mode at once and goes back to the one before when the save is refused", async () => {
    let answer: (value: { status: number; json: unknown }) => void = () => {};
    const route = () => new Promise<{ status: number; json: unknown }>((resolve) => (answer = resolve));
    serve(routes([simulation(supported)], { ...profileRoute("simple"), "PUT /api/simulations/s1/mode": route }));
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    chooseMode("Advanced");
    // Marked before the server answers, as a radio button is.
    await waitFor(() => expect(modeShown()).toBe("Advanced"));
    answer({ status: 500, json: { error: "The database is not answering." } });
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    // The menu has closed by then, so the refusal is said in a toast.
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    expect(settings().queryByRole("combobox", { name: "Equation solver" })).toBeNull();
  });

  it("badges a node whose L2 setting is changed in Simple mode, and drops the badge when it is set back", async () => {
    const { route: modeRoute } = modes(supported);
    const { sent, route } = saves();
    serve(
      routes([simulation(supported)], {
        ...profileRoute("simple"),
        "PUT /api/simulations/s1/mode": modeRoute,
        "PUT /api/simulations/s1/spec": route,
        "GET /api/simulations/s1/estimate?solver=spooles&analysis=linear_static": { status: 200, json: { estimate: ESTIMATE } },
      }),
    );
    render(<App />);
    const control = () => tree().getByRole("button", { name: /^Solver,/ });
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    expect(control().getAttribute("aria-label")).not.toContain("advanced settings changed");
    expect(settings().queryByRole("note", { name: "Advanced settings changed" })).toBeNull();
    // An L2 setting is changed in Advanced mode...
    chooseMode("Advanced");
    const solver = (await settings().findByRole("combobox", { name: "Equation solver" })) as HTMLSelectElement;
    fireEvent.change(solver, { target: { value: "spooles" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.solver).toBe("spooles"));
    // ...and Advanced mode draws no badge, since every setting is in view.
    expect(control().getAttribute("aria-label")).not.toContain("advanced settings changed");
    // Back in Simple mode the node carries it, and its panel says what differs.
    chooseMode("Simple");
    await waitFor(() => expect(control().getAttribute("aria-label")).toContain("advanced settings changed"));
    expect(control().getAttribute("title")).toContain("Equation solver: SPOOLES.");
    expect(settings().getByRole("note", { name: "Advanced settings changed" }).textContent).toContain("Equation solver: SPOOLES.");
    // Set back to its default, the badge goes.
    chooseMode("Advanced");
    fireEvent.change(await settings().findByRole("combobox", { name: "Equation solver" }), { target: { value: "pastix" } });
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.solver).toBe("pastix"));
    chooseMode("Simple");
    await waitFor(() => expect(settings().queryByRole("combobox", { name: "Equation solver" })).toBeNull());
    expect(control().getAttribute("aria-label")).not.toContain("advanced settings changed");
    expect(settings().queryByRole("note", { name: "Advanced settings changed" })).toBeNull();
  });

  it("badges an Advanced support and a first-order mesh in Simple mode, and leaves their panels open to read", async () => {
    const spec: SimulationSpec = {
      ...supported,
      mesh: { ...supported.mesh, order: 1 },
      supports: [...supported.supports, { id: "elastic-1", type: "elastic", name: "Ground", faces: [4], stiffness: { value: 1, unit: "N/mm³" } }],
    };
    serve(routes([simulation(spec)], profileRoute("simple")));
    render(<App />);
    const ground = await screen.findByRole("button", { name: /^Ground,/ });
    expect(ground.getAttribute("aria-label")).toContain("advanced settings changed");
    expect(tree().getByRole("button", { name: /^Base,/ }).getAttribute("aria-label")).not.toContain("advanced settings changed");
    expect(tree().getByRole("button", { name: /^Mesh 1,/ }).getAttribute("aria-label")).toContain("advanced settings changed");
    fireEvent.click(ground);
    expect((await settings().findByRole("note", { name: "Advanced settings changed" })).textContent).toContain("Elastic support is an Advanced support.");
    expect(within(settings().getByRole("region", { name: "Elastic support" })).getByLabelText("Foundation stiffness")).toBeTruthy();
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    expect(within(await settings().findByRole("region", { name: "Mesh" })).getByText("First order (4-node tetrahedra)")).toBeTruthy();
    expect(settings().getByRole("note", { name: "Advanced settings changed" }).textContent).toContain("Element order: Linear.");
  });
});

describe("hidden bodies (M19.11d)", () => {
  it("stay hidden across a workspace change, and are still meshed and solved", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, faces: [3, 4], volume: 0.0001 },
        { tag: 2, faces: [7, 8], volume: 0.0001 },
      ],
      // Faces 4 and 8 are free, and the load is on 8: a body held on every face, or a load on a
      // held face, asks for a tick before the run (M22.21).
      faces: [...topology.faces, ...topology.faces.map((face) => ({ ...face, tag: face.tag + 1 }))].map((face) => ({
        ...face,
        bodies: [face.tag <= 4 ? 1 : 2],
      })),
    };
    // Both bodies held, so the run's checks pass.
    const spec: SimulationSpec = {
      ...supported,
      bodies: [
        { tag: 1, material: "material-1" },
        { tag: 2, material: "material-1" },
      ],
      supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3, 7] }],
      loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [8], magnitude: { value: 1, unit: "MPa" } }],
    };
    const meshRequests: unknown[] = [];
    const runRequests: unknown[] = [];
    const specSaves: unknown[] = [];
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        // A mesh made at an earlier size, so Generate asks again.
        "GET /api/simulations/s1/meshes": () => ({
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: meshRequests.length === 0 ? mesh({ id: "m0", size: { value: 4, unit: "mm" } }) : mesh() }] },
        }),
        "GET /api/meshes/m0/display": { status: 200, bytes: display },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
        "PUT /api/simulations/s1/spec": (init) => {
          specSaves.push(JSON.parse(String(init?.body)));
          return { status: 200, json: { simulation: simulation(spec) } };
        },
        "POST /api/simulations/s1/mesh": (init) => {
          meshRequests.push(init?.body === undefined ? null : JSON.parse(String(init.body)));
          return { status: 200, json: { mesh: mesh(), reused: true } };
        },
        "POST /api/simulations/s1/runs": (init) => {
          runRequests.push(init?.body === undefined ? null : JSON.parse(String(init.body)));
          return { status: 201, json: { run: run() } };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Geometry,/ }));
    await screen.findByText(/Click a face/);
    // Body 2 is picked with the body filter and hidden with F9.
    fireEvent.keyDown(window, { key: "b", code: "KeyB", ctrlKey: true });
    act(() => scene.events.at(-1)?.onPick(2));
    fireEvent.keyDown(window, { key: "F9", code: "F9" });
    expect(scene.hidden.at(-1)).toEqual([7, 8]);
    expect(screen.getByRole("button", { name: "Bodies (1 of 2)" })).toBeTruthy();
    const switcher = within(screen.getByRole("tablist", { name: "Workspaces" }));
    for (const digit of ["2", "3", "4", "1"]) {
      fireEvent.keyDown(window, { key: digit, ctrlKey: true });
      expect(scene.hidden.at(-1)).toEqual([7, 8]);
      expect(screen.getByRole("button", { name: "Bodies (1 of 2)" })).toBeTruthy();
    }
    expect(switcher.getByRole("tab", { name: /^Prepare/ }).getAttribute("aria-selected")).toBe("true");

    // The mesh and the run are asked for as they would be with every body shown, and hiding
    // saved nothing to the setup.
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    fireEvent.click(await settings().findByRole("button", { name: "Generate mesh" }));
    await waitFor(() => expect(meshRequests).toEqual([{ meshId: "mesh-1" }]));
    expect(scene.hidden.at(-1)).toEqual([7, 8]);
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    const start = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(start).toHaveProperty("disabled", false));
    fireEvent.click(start);
    await settings().findByRole("heading", { name: "Run 1" });
    expect(runRequests).toHaveLength(1);
    expect(JSON.stringify(runRequests)).not.toMatch(/hidden|bod/i);
    expect(specSaves).toEqual([]);
    expect(scene.hidden.at(-1)).toEqual([7, 8]);
  });
});

describe("the symbols of supports and loads (M22.22)", () => {
  it("stand on the model in Model and Solve, not in Prepare, and a press on one's label opens it", async () => {
    const spec: SimulationSpec = {
      ...supported,
      supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
      loads: [{ id: "pressure-1", type: "pressure", name: "Oil", faces: [7], magnitude: { value: 4, unit: "MPa" } }],
    };
    serve(routes([simulation(spec)]));
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    const to = (name: string) => fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: new RegExp(`^${name}`) }));
    to("Model");
    await waitFor(() => expect(scene.symbols.at(-1)?.items).toEqual(["fixed-1", "pressure-1"]));
    act(() => scene.events.at(-1)?.onSymbol?.("pressure-1"));
    expect(settings().getByRole("heading", { level: 2, name: "Oil" })).toBeTruthy();
    await waitFor(() => expect(scene.symbols.at(-1)?.open).toEqual(["pressure-1"]));
    to("Prepare");
    await waitFor(() => expect(scene.symbols.at(-1)?.items).toEqual([]));
    to("Solve");
    await waitFor(() => expect(scene.symbols.at(-1)?.items).toEqual(["fixed-1", "pressure-1"]));
  });
});

describe("a body's own see-through (M22.8)", () => {
  it("stays across a workspace change and F6, and is still meshed and solved", async () => {
    const assembly = {
      ...topology,
      bodies: [
        { tag: 1, faces: [3, 4], volume: 0.0001 },
        { tag: 2, faces: [7, 8], volume: 0.0001 },
      ],
      // Faces 4 and 8 are free, and the load is on 8: a body held on every face, or a load on a
      // held face, asks for a tick before the run (M22.21).
      faces: [...topology.faces, ...topology.faces.map((face) => ({ ...face, tag: face.tag + 1 }))].map((face) => ({
        ...face,
        bodies: [face.tag <= 4 ? 1 : 2],
      })),
    };
    const spec: SimulationSpec = {
      ...supported,
      bodies: [
        { tag: 1, material: "material-1" },
        { tag: 2, material: "material-1" },
      ],
      supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3, 7] }],
      loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [8], magnitude: { value: 1, unit: "MPa" } }],
    };
    const meshRequests: unknown[] = [];
    const runRequests: unknown[] = [];
    const specSaves: unknown[] = [];
    serve(
      routes([simulation(spec)], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry({ bodyCount: 2 })] } },
        "GET /api/geometries/g1/topology": { status: 200, json: assembly },
        "GET /api/simulations/s1/meshes": () => ({
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: meshRequests.length === 0 ? mesh({ id: "m0", size: { value: 4, unit: "mm" } }) : mesh() }] },
        }),
        "GET /api/meshes/m0/display": { status: 200, bytes: display },
        "GET /api/meshes/m1/display": { status: 200, bytes: display },
        "PUT /api/simulations/s1/spec": (init) => {
          specSaves.push(JSON.parse(String(init?.body)));
          return { status: 200, json: { simulation: simulation(spec) } };
        },
        "POST /api/simulations/s1/mesh": (init) => {
          meshRequests.push(init?.body === undefined ? null : JSON.parse(String(init.body)));
          return { status: 200, json: { mesh: mesh(), reused: true } };
        },
        "POST /api/simulations/s1/runs": (init) => {
          runRequests.push(init?.body === undefined ? null : JSON.parse(String(init.body)));
          return { status: 201, json: { run: run() } };
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Geometry,/ }));
    await screen.findByText(/Click a face/);
    // Body 2 is made see-through from its row of the Bodies list.
    // The viewer's own Bodies tool, beside the tree's Bodies group.
    const tool = screen.getAllByRole("button", { name: "Bodies" }).find((button) => button.hasAttribute("aria-pressed"));
    if (tool === undefined) throw new Error("No Bodies tool in the viewer.");
    fireEvent.click(tool);
    const clear = () => screen.getByRole("button", { name: "Draw Body 2 see-through" });
    fireEvent.click(clear());
    await waitFor(() => expect(scene.seeThrough.at(-1)).toEqual([7, 8]));
    const switcher = within(screen.getByRole("tablist", { name: "Workspaces" }));
    for (const digit of ["2", "3", "4", "1"]) {
      fireEvent.keyDown(window, { key: digit, ctrlKey: true });
      expect(scene.seeThrough.at(-1)).toEqual([7, 8]);
      expect(clear().getAttribute("aria-pressed")).toBe("true");
      // Nothing is hidden by it.
      expect(scene.hidden.at(-1) ?? []).toEqual([]);
    }
    expect(switcher.getByRole("tab", { name: /^Prepare/ }).getAttribute("aria-selected")).toBe("true");
    // F6 moves the rest through the render modes; the body stays see-through.
    fireEvent.keyDown(window, { key: "F6", code: "F6" });
    expect(scene.styles.at(-1)).toBe("shaded");
    expect(scene.seeThrough.at(-1)).toEqual([7, 8]);

    // The mesh and the run are asked for as they would be with every body solid, and the
    // see-through body saved nothing to the setup.
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    fireEvent.click(await settings().findByRole("button", { name: "Generate mesh" }));
    await waitFor(() => expect(meshRequests).toEqual([{ meshId: "mesh-1" }]));
    expect(scene.seeThrough.at(-1)).toEqual([7, 8]);
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    const start = settings().getByRole("button", { name: "Run" });
    await waitFor(() => expect(start).toHaveProperty("disabled", false));
    fireEvent.click(start);
    await settings().findByRole("heading", { name: "Run 1" });
    expect(runRequests).toHaveLength(1);
    expect(JSON.stringify(runRequests)).not.toMatch(/see|through|clear|transparen|bod/i);
    expect(JSON.stringify(meshRequests)).not.toMatch(/see|through|clear|transparen|bod/i);
    expect(specSaves).toEqual([]);
    expect(scene.seeThrough.at(-1)).toEqual([7, 8]);
  });
});

describe("command search (M19.10)", () => {
  const switcher = () => within(screen.getByRole("tablist", { name: "Workspaces" }));
  /** The workspace shown, as the switcher and the ribbon both say it. */
  const shown = () => {
    const name = switcher().getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
    expect(screen.getByRole("toolbar", { name: "Ribbon" }).getAttribute("data-workspace")).toBe(name?.toLowerCase());
    return name;
  };
  const ribbon = () => within(screen.getByRole("toolbar", { name: "Ribbon" }));
  const ribbonTab = () => ribbon().getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
  const go = (name: string) => fireEvent.click(switcher().getByRole("tab", { name: new RegExp(`^${name}`) }));
  const search = () => screen.queryByRole("dialog", { name: "Search commands" });
  const field = () => within(search() as HTMLElement).getByRole("combobox", { name: "Search commands" });
  /** Ctrl+K, the words, and Enter on the first command found. */
  const find = (words: string) => {
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
    fireEvent.change(field(), { target: { value: words } });
    fireEvent.keyDown(field(), { key: "Enter" });
  };

  it("opens on Ctrl+K and from the title bar, never while a field is typed in, and closes on Esc", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    expect(search()).toBeNull();
    expect(fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true })).toBe(false);
    expect(search()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(search()).toBeNull();
    // The search in the title bar, beside the workspace switcher.
    fireEvent.click(header().getByRole("button", { name: /Search commands/ }));
    expect(search()).not.toBeNull();
    fireEvent.keyDown(field(), { key: "Escape" });
    // In a field the keys are the field's (ADR-203).
    fireEvent.click(tree().getByRole("button", { name: "Mesh 1, complete" }));
    const size = settings().getByLabelText("Global size", { exact: true });
    expect(fireEvent.keyDown(size, { key: "k", code: "KeyK", ctrlKey: true })).toBe(true);
    expect(search()).toBeNull();
  });

  it("finds a command of another workspace, moves there with its tab forward and starts it", async () => {
    const { sent, route } = saves();
    serve(routes([simulation(supported)], { ...finishedRun(), "PUT /api/simulations/s1/spec": route }));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    act(() => scene.events[0]?.onPick(7));
    go("Solve");
    // "Fixed" is the support's name and "support" a word of its tooltip.
    find("fixed support");
    expect(search()).toBeNull();
    expect(shown()).toBe("Model");
    expect(ribbonTab()).toBe("Supports");
    // Started as the ribbon's Fixed does: a new fixed support on the face selected, open.
    expect(tree().getByRole("button", { name: /^Fixed support 2,/ })).toBeTruthy();
    expect(within(settings().getByRole("region", { name: "Fixed support" })).getByText("Faces 7.")).toBeTruthy();
    // The command is marked where it stands on the ribbon.
    expect(ribbon().getByRole("button", { name: "Fixed" }).classList.contains("ribbon-found")).toBe(true);
    pressEnter();
    await waitFor(() => expect(sent.at(-1)?.supports.map((support) => support.faces)).toEqual([[3], [7]]));

    // A command of Prepare from Model: Generate's key is G, and the search starts it too.
    find("generate mesh");
    expect(shown()).toBe("Prepare");
    expect(ribbonTab()).toBe("Mesh");
  });

  it("gives a list of the results the keys, and opens the roadmap for a planned command without moving or starting it", async () => {
    serve(routes([simulation(supported)], finishedRun()));
    render(<App />);
    await screen.findByRole("button", { name: "Run 1, complete" });
    // The run is shown with its results once it is opened.
    fireEvent.click(tree().getByRole("button", { name: "Run 1, complete" }));
    await waitFor(() => expect(shown()).toBe("Results"));
    go("Prepare");
    find("quantity");
    expect(shown()).toBe("Results");
    expect(ribbonTab()).toBe("Results");
    expect(document.activeElement?.tagName).toBe("SELECT");
    expect(screen.getByRole("toolbar", { name: "Ribbon" }).contains(document.activeElement)).toBe(true);

    // A planned command, which no ribbon draws, opens the roadmap's planned commands in a new
    // tab, moves nowhere and starts nothing (M24.11).
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    const before = tree().getAllByRole("button").length;
    find("iges");
    expect(opened).toHaveBeenCalledWith(ROADMAP_PLANNED_URL, "_blank", "noopener,noreferrer");
    expect(shown()).toBe("Results");
    expect(tree().getAllByRole("button")).toHaveLength(before);
    opened.mockRestore();
  });

  it("searches in Simple mode only what the Simple ribbon shows", async () => {
    serve(
      routes([simulation(supported)], {
        ...finishedRun(),
        "GET /api/profile": {
          status: 200,
          json: {
            profile: {
              id: "a",
              login: "alice",
              name: "Alice",
              email: null,
              picture: null,
              defaultUnitSystem: "metric-mm",
              titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
              firstRunSeenAt: "2026-10-14T12:00:00.000Z",
              signIn: "password",
              createdAt: "2026-10-14T12:00:00.000Z",
              interfaceMode: "simple",
            },
          },
        },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    fireEvent.click(settings().getByRole("heading", { name: "Solver" }));
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
    const dialog = within(search() as HTMLElement);
    // The L1 supports are found by the word of their tooltips, the L2 elastic and cylindrical
    // supports and the greyed symmetry and remote displacement are not.
    fireEvent.change(field(), { target: { value: "support" } });
    const found = dialog.getAllByRole("option").map((option) => option.getAttribute("data-command"));
    expect(found).toEqual(expect.arrayContaining(["supports.fixed", "supports.frictionless"]));
    for (const id of ["supports.elastic", "supports.cylindrical", "supports.symmetry", "supports.remote"]) {
      expect(found).not.toContain(id);
    }
    fireEvent.change(field(), { target: { value: "elastic" } });
    expect(dialog.queryAllByRole("option")).toHaveLength(0);
    expect(dialog.getByText(/in Simple mode/)).toBeTruthy();
  });
});

describe("the geometry check in the workbench (M20.10a)", () => {
  const ribbon = () => within(screen.getByRole("toolbar", { name: "Ribbon" }));
  const dock = () => within(screen.getByRole("region", { name: "Dock" }));
  const row = (check: string, items: { bodies?: number[]; faces?: number[]; edges?: number[]; text: string }[] = []) => ({
    check,
    severity: check === "invalid_shape" || check === "open_sheet" ? "error" : check === "gaps" ? "info" : "warning",
    status: "checked",
    threshold: null,
    count: items.length,
    blocks: (check === "invalid_shape" || check === "open_sheet") && items.length > 0,
    value: check === "tolerance" ? 1e-7 : null,
    note: null,
    items: items.map((item) => ({ bodies: [], faces: [], edges: [], value: null, ...item })),
  });
  const checked = (invalid: boolean) => ({
    ...topology,
    healing: {
      options: { fixDegenerated: false, fixSmallEdges: false, fixSmallFaces: false, sewFaces: false, makeSolids: false },
      before: { bodies: 1, faces: 2, edges: 2 },
      after: { bodies: 1, faces: 2, edges: 2 },
    },
    check: {
      blocked: invalid,
      checks: [
        row("invalid_shape", invalid ? [{ bodies: [1], faces: [7], text: "Body 1 fails OpenCASCADE's validity check." }] : []),
        row("open_sheet"),
        row("small_edges", [{ edges: [6], text: "Edge 6 is shorter than the small-edge length." }]),
        row("small_faces"),
        row("tolerance"),
        row("interferences"),
        row("gaps"),
        row("validation_properties"),
      ],
    },
    smallFeatures: [{ kind: "short_edge", tag: 6, value: 0.0001, threshold: 0.0004, hint: "Collapse it or accept it." }],
  });

  it("stops Start setup on an error, opens Check geometry from the ribbon and shows what a finding names", async () => {
    serve(routes([], { "GET /api/geometries/g1/topology": { status: 200, json: checked(true) } }));
    render(<App />);
    const start = (await screen.findByRole("button", { name: "Start setup" })) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect(tree().getByRole("alert").textContent).toMatch(/found an error \(invalid shape\)/);
    expect(tree().getByRole("button", { name: "bracket.step, has a problem" })).toBeTruthy();
    fireEvent.click(ribbon().getByRole("button", { name: "Check geometry" }));
    const panel = within(await screen.findByRole("region", { name: "Check geometry" }));
    fireEvent.click(panel.getAllByRole("button", { name: "Show" })[0] as HTMLElement);
    // The face the finding names alone, not every face of the body it is about (M22.38).
    expect(scene.selections.at(-1)).toEqual([7]);
    fireEvent.click(panel.getAllByRole("button", { name: "Show" })[1] as HTMLElement);
    expect(scene.edgeSelections.at(-1)).toEqual([6]);
    // The same findings are the dock's Issues, a tab drawn because there are some (M25.8).
    fireEvent.click(within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", { name: /^Messages: / }));
    fireEvent.click(dock().getByRole("tab", { name: "Issues, 2" }));
    expect(dock().getByRole("table", { name: "Issues" }).textContent).toMatch(/Body 1 fails OpenCASCADE's validity check/);
    // Heal opens Re-import with options with its options on.
    fireEvent.click(panel.getByRole("button", { name: "Heal" }));
    const reimport = within(await screen.findByRole("region", { name: "Re-import with options" }));
    expect((reimport.getByRole("checkbox", { name: /Fix degenerated/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("asks at Start setup about a part that intersects itself, shows the place, and starts once it is accepted (M22.38)", async () => {
    const WORDS = "Body 1 intersects itself at edge 6, which touches or crosses where it should not.";
    const asks = {
      ...checked(false),
      check: {
        blocked: false,
        checks: checked(false).check.checks.map((r) =>
          r.check === "invalid_shape"
            ? { ...row("invalid_shape", [{ bodies: [1], edges: [6], text: WORDS }]), severity: "warning", blocks: false, asks: true, items: [{ bodies: [1], faces: [], edges: [6], value: null, point: [0.01, 0.02, 0.005], text: WORDS }] }
            : r,
        ),
      },
    };
    const created: unknown[] = [];
    serve(
      routes([], {
        "GET /api/geometries/g1/topology": { status: 200, json: asks },
        "GET /api/geometries/g1": { status: 200, json: { geometry: geometry({ unitLocked: true }) } },
        "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
        "POST /api/simulations": (init) => {
          created.push(JSON.parse(String(init?.body)));
          return { status: 201, json: { simulation: simulation() } };
        },
      }),
    );
    render(<App />);
    const start = (await screen.findByRole("button", { name: "Start setup" })) as HTMLButtonElement;
    await waitFor(() => expect(tree().getByRole("status").textContent).toMatch(/found that the part intersects itself/));
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    const dialog = within(await screen.findByRole("dialog", { name: "This part intersects itself" }));
    // Show closes the question, opens Check geometry and marks the place, with nothing created.
    fireEvent.click(dialog.getByRole("button", { name: "Show" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("region", { name: "Check geometry" })).toBeTruthy();
    await waitFor(() => expect(scene.edgeSelections.at(-1)).toEqual([6]));
    expect(scene.selections.at(-1)).toEqual([]);
    expect(scene.markers.at(-1)).toEqual([["fault", [0.01, 0.02, 0.005]]]);
    expect(scene.looks).toHaveLength(1);
    expect(created).toEqual([]);
    // The mark goes with the panel it was shown from.
    fireEvent.click(tree().getByRole("button", { name: /^bracket.step/ }));
    await waitFor(() => expect(scene.markers.at(-1)).toEqual([]));
    fireEvent.click(start);
    const again = within(await screen.findByRole("dialog", { name: "This part intersects itself" }));
    fireEvent.click(again.getByRole("checkbox"));
    fireEvent.click(again.getByRole("button", { name: "Go on with this part" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  /** The check of a part that intersects itself at one place, as the import writes it since M22.38. */
  const intersecting = () => {
    const text = "Body 1 intersects itself at edge 6, which touches or crosses where it should not.";
    const items = [{ bodies: [1], faces: [], edges: [6], value: null, point: [0.01, 0.02, 0.005], text }];
    const checks = checked(false).check.checks.map((r) =>
      r.check === "invalid_shape" ? { ...row("invalid_shape", [{ bodies: [1], edges: [6], text }]), severity: "warning", blocks: false, asks: true, items } : r,
    );
    return { ...checked(false), check: { blocked: false, checks } };
  };

  it("says in Messages and in the tree that the part intersects itself, over a simulation nobody was asked about (M22.38)", async () => {
    // As one made through the API, or one that came with a copied project.
    serve(
      routes([simulation()], {
        "GET /api/geometries/g1/topology": { status: 200, json: intersecting() },
        "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Messages: .*warning/ }));
    const messages = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" }));
    const line = messages.getByRole("row", { name: /found that the part intersects itself/ });
    expect(line.textContent).toMatch(/not joined in the mesh, so displacements and stresses can be wrong/);
    expect(tree().getByRole("button", { name: /^bracket.step/ }).closest(".tree-row")?.className).toMatch(/warned/);
  });

  it("asks at Run about a part that intersects itself, whatever was asked at the start, and says it once in Messages (M22.39)", async () => {
    const fetchMock = serve(
      routes([simulation(supported)], {
        "GET /api/geometries/g1/topology": { status: 200, json: intersecting() },
        "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: mesh() }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    const sent = () => fetchMock.mock.calls.filter(([url, init]) => url === "/api/simulations/s1/runs" && init?.method === "POST").map(([, init]) => init?.body);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    // The geometry check's own line, and not the run's beside it.
    fireEvent.click(within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", { name: /^Messages: / }));
    const messages = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" }));
    expect(messages.getAllByRole("row", { name: /intersects itself/ })).toHaveLength(1);
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Run with 1 warning" }));
    expect(dialog.getByRole("listitem").textContent).toMatch(/^Body 1.* intersects itself: .*results can be wrong everywhere, not only near the place/);
    // Its way to the place is Check geometry.
    fireEvent.click(dialog.getByRole("button", { name: "Go to Check geometry" }));
    expect(await screen.findByRole("region", { name: "Check geometry" })).toBeTruthy();
    expect(sent()).toEqual([]);
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    await acceptAtRun();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()).toEqual([JSON.stringify({ stopMultiplier: 3, acknowledgeWarnings: ["m1:intersects"] })]);
  });

  it("marks a place on the geometry it was shown on, and on no other (M22.38)", async () => {
    const plate = geometry({ id: "g3", name: "plate.step", createdAt: "2026-10-17T12:00:00.000Z" });
    serve(
      routes([], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry(), plate] } },
        "GET /api/geometries/g1/topology": { status: 200, json: intersecting() },
        "GET /api/geometries/g3/display": { status: 200, bytes: display },
        "GET /api/geometries/g3/topology": { status: 200, json: checked(false) },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(tree().getByRole("button", { name: /^bracket.step/ }));
    fireEvent.click(ribbon().getByRole("button", { name: "Check geometry" }));
    const panel = within(await screen.findByRole("region", { name: "Check geometry" }));
    fireEvent.click((await panel.findAllByRole("button", { name: "Show" }))[0] as HTMLElement);
    await waitFor(() => expect(scene.markers.at(-1)).toEqual([["fault", [0.01, 0.02, 0.005]]]));
    const looks = scene.looks.length;
    fireEvent.click(tree().getByRole("button", { name: /^plate.step/ }));
    await waitFor(() => expect(scene.markers.at(-1)).toEqual([]));
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(ribbon().getByRole("button", { name: "Check geometry" }));
    const clean = await screen.findByRole("region", { name: "Check geometry" });
    await waitFor(() => expect(clean.textContent).not.toMatch(/intersects itself/));
    expect(scene.markers.at(-1)).toEqual([]);
    expect(scene.looks).toHaveLength(looks);
  });

  it("creates no simulation on a geometry whose check could not be read, and says so (M22.38)", async () => {
    const plate = geometry({ id: "g3", name: "plate.step", createdAt: "2026-10-17T12:00:00.000Z" });
    const created: unknown[] = [];
    serve(
      routes([], {
        "GET /api/geometries?projectId=p1": { status: 200, json: { geometries: [geometry(), plate] } },
        "GET /api/geometries/g1/topology": { status: 200, json: checked(false) },
        "GET /api/geometries/g3/preparations": { status: 200, json: { preparations: [], currentPreparationId: null } },
        "GET /api/geometries/g3/topology": { status: 503, json: { error: "unavailable" } },
        "POST /api/simulations": (init) => {
          created.push(JSON.parse(String(init?.body)));
          return { status: 201, json: { simulation: { ...simulation(), geometryId: "g3" } } };
        },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(tree().getByRole("button", { name: /^Simulations/ }));
    const panel = within(await screen.findByRole("region", { name: "Simulations" }));
    fireEvent.change(panel.getByRole("combobox"), { target: { value: "g3" } });
    fireEvent.change(panel.getByRole("textbox"), { target: { value: "Second" } });
    fireEvent.click(panel.getByRole("button", { name: /Create/ }));
    expect(await panel.findByText(/check could not be read from the server/)).toBeTruthy();
    expect(created).toEqual([]);
  });

  it("notes faces left out at import in Check geometry and in Messages, and lets a setup start (M20.38)", async () => {
    const NOTE =
      "1 face of the file belongs to no solid: open surface beside the solids, left out of the model at import. ClearFEA analyses solids only; if it should be part of a solid, close it into one in your CAD system and upload the file again.";
    const noted = {
      ...checked(false),
      check: {
        blocked: false,
        checks: checked(false).check.checks.map((r) => (r.check === "open_sheet" ? { ...row("open_sheet"), note: NOTE } : r)),
      },
    };
    serve(routes([], { "GET /api/geometries/g1/topology": { status: 200, json: noted } }));
    render(<App />);
    const start = (await screen.findByRole("button", { name: "Start setup" })) as HTMLButtonElement;
    expect(start.disabled).toBe(false);
    // In Messages as an info message of the geometry check, which outlines no tree row.
    const status = within(screen.getByRole("contentinfo", { name: "Status" }));
    await waitFor(() => expect(status.getByRole("button", { name: /^Messages: / }).getAttribute("aria-label")).toBe("Messages: 1 info"));
    fireEvent.click(status.getByRole("button", { name: /^Messages: / }));
    const messages = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" }));
    const line = messages.getAllByRole("row")[1] as HTMLElement;
    expect(line.textContent).toBe(`Info${NOTE}Geometry checkGo to object`);
    // Go to object opens Check geometry, whose open sheet's row says the same.
    fireEvent.click(within(line).getByRole("button", { name: "Go to object" }));
    const panel = await screen.findByRole("region", { name: "Check geometry" });
    expect(panel.querySelector('[data-check-detail="open_sheet"]')?.textContent).toBe(NOTE);
    expect(within(panel).queryByRole("button", { name: "Leave the loose faces out" })).toBeNull();
  });

  it("opens Leave loose faces out from the open sheet's row while the model as imported is current (M20.22)", async () => {
    const loose = {
      ...checked(false),
      check: {
        blocked: true,
        checks: checked(false).check.checks.map((r) => (r.check === "open_sheet" ? row("open_sheet", [{ text: "1 face of the file belongs to no solid." }]) : r)),
      },
    };
    serve(routes([], { "GET /api/geometries/g1/topology": { status: 200, json: loose } }));
    render(<App />);
    const start = (await screen.findByRole("button", { name: "Start setup" })) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.click(ribbon().getByRole("button", { name: "Check geometry" }));
    const panel = within(await screen.findByRole("region", { name: "Check geometry" }));
    fireEvent.click(panel.getByRole("button", { name: "Leave the loose faces out" }));
    expect(await screen.findByRole("region", { name: "Leave loose faces out" })).toBeTruthy();
  });

  it("lets a setup start on the current preparation that leaves the loose faces out, and starts it there (M20.22)", async () => {
    const loose = {
      ...checked(false),
      check: {
        blocked: true,
        checks: checked(false).check.checks.map((r) => (r.check === "open_sheet" ? row("open_sheet", [{ text: "1 face of the file belongs to no solid." }]) : r)),
      },
    };
    const prep = (id: string, number: number, current: boolean, recipe: unknown) => ({
      id,
      geometryId: "g1",
      number,
      recipe,
      jobId: `j-${id}`,
      current,
      bodyCount: 1,
      faceCount: 2,
      size: 0.15,
      bbox: [0, 0, 0, 0.14, 0.05, 0.01],
      createdAt: "2026-12-12T10:00:00.000Z",
    });
    const list = {
      preparations: [prep("prep-1", 1, false, null), prep("prep-2", 2, true, { version: 1, steps: [{ id: "leave-loose-faces-1", kind: "leave_loose_faces" }] })],
      currentPreparationId: "prep-2",
    };
    const created: unknown[] = [];
    serve(
      routes([], {
        "GET /api/geometries/g1/topology": { status: 200, json: loose },
        "GET /api/geometries/g1/preparations": { status: 200, json: list },
        "GET /api/geometries/g1/preparations/prep-2/topology": { status: 200, json: checked(false) },
        "GET /api/geometries/g1/preparations/prep-2/display": { status: 200, bytes: display },
        "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
        "GET /api/geometries/g1": { status: 200, json: { geometry: geometry({ unitLocked: true }) } },
        "POST /api/simulations": (init) => {
          created.push(JSON.parse(String(init?.body)));
          return { status: 201, json: { simulation: { ...simulation(), preparationId: "prep-2" } } };
        },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(ribbon().getByRole("button", { name: "Check geometry" }));
    const panel = within(await screen.findByRole("region", { name: "Check geometry" }));
    // Start setup can also be pressed before any check has been read, so the test first waits for
    // the panel's line, which appears once the current preparation's own check is read.
    await waitFor(() => expect(panel.getByRole("status").textContent).toMatch(/set up on Preparation 2 · Leave loose faces out, the current preparation/));
    // The model as imported blocks; the current preparation, once read, does not.
    expect((tree().getByRole("button", { name: "Start setup" }) as HTMLButtonElement).disabled).toBe(false);
    // The import's row is a note now: no block and no second Leave the loose faces out.
    expect(panel.getByText(/loose faces? (is|are) left out by Preparation 2 · Leave loose faces out, the current preparation/)).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Leave the loose faces out" })).toBeNull();
    fireEvent.click(tree().getByRole("button", { name: "Start setup" }));
    await waitFor(() => expect(created).toEqual([{ geometryId: "g1", name: "Static structural", preparationId: "prep-2" }]));
  });

  it("builds Leave loose faces out on the current preparation while no simulation is open, and names the rows it checks (M20.22)", async () => {
    const loose = {
      ...checked(false),
      check: {
        blocked: true,
        checks: checked(false).check.checks.map((r) => (r.check === "open_sheet" ? row("open_sheet", [{ text: "1 face of the file belongs to no solid." }]) : r)),
      },
    };
    const prep = (id: string, number: number, current: boolean, recipe: unknown) => ({
      id, geometryId: "g1", number, recipe, jobId: `j-${id}`, current, bodyCount: 1, faceCount: 2, size: 0.15,
      bbox: [0, 0, 0, 0.14, 0.05, 0.01], createdAt: "2026-12-12T10:00:00.000Z",
    });
    const suppress = { id: "suppress-1", kind: "suppress_body", bodies: [{ tag: 1, fingerprint: { centre: [0, 0, 0], size: 1, type: "solid" } }] };
    const list = {
      preparations: [prep("prep-1", 1, false, null), prep("prep-2", 2, true, { version: 1, steps: [suppress] })],
      currentPreparationId: "prep-2",
    };
    serve(
      routes([], {
        "GET /api/geometries/g1/topology": { status: 200, json: loose },
        "GET /api/geometries/g1/preparations": { status: 200, json: list },
        "GET /api/geometries/g1/preparations/prep-2/topology": { status: 200, json: loose },
        "GET /api/geometries/g1/preparations/prep-2/display": { status: 200, bytes: display },
        "GET /api/geometries/g1": { status: 200, json: { geometry: geometry({ unitLocked: true }) } },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(ribbon().getByRole("button", { name: "Check geometry" }));
    const panel = within(await screen.findByRole("region", { name: "Check geometry" }));
    await waitFor(() => expect(panel.getByRole("status").textContent).toMatch(/set up on Preparation 2/));
    expect(panel.getByRole("status").textContent).toBe(
      "New simulations are set up on Preparation 2 · Suppress body, the current preparation. Its check found an error (open sheet or free edges), which stops a simulation. The rows below check Preparation 1 · As imported.",
    );
    fireEvent.click(panel.getByRole("button", { name: "Leave the loose faces out" }));
    const leave = within(await screen.findByRole("region", { name: "Leave loose faces out" }));
    // Built on the current preparation, so its suppressed body stays suppressed.
    expect(rowValue("Added to", await screen.findByRole("region", { name: "Leave loose faces out" }))).toBe("Preparation 2 · Suppress body");
    expect(leave.getByText(/^Added to Prep/).textContent).toBe("Added to Preparation 2 · Suppress body.");
  });

  it("builds Split by plane, Imprint and Suppress body on the current preparation while no simulation is open, keeping its steps (M20.24)", async () => {
    // The viewer shows the model as imported (one body, before fingerprints); the current
    // preparation 2 has suppressed a third body and has two left, which the steps name.
    const prep = (id: string, number: number, current: boolean, recipe: unknown) => ({
      id, geometryId: "g1", number, recipe, jobId: `j-${id}`, current, bodyCount: 2, faceCount: 4, size: 0.15,
      bbox: [0, 0, 0, 0.14, 0.05, 0.01], createdAt: "2026-12-12T10:00:00.000Z",
    });
    const print = (x: number) => ({ centre: [x, 0.025, 0.005], size: 1e-5, type: "solid", neighbours: [] });
    const suppress = { id: "suppress-body-1", kind: "suppress_body", bodies: [{ tag: 3, fingerprint: print(0.12) }] };
    const list = {
      preparations: [prep("prep-1", 1, false, null), prep("prep-2", 2, true, { version: 1, steps: [suppress] })],
      currentPreparationId: "prep-2",
    };
    const current = {
      ...checked(false),
      bodies: [
        { tag: 1, name: "Plate", faces: [3], volume: 1e-5, fingerprint: print(0.02) },
        { tag: 2, name: "Lug", faces: [7], volume: 1e-5, fingerprint: print(0.07) },
      ],
      faces: checked(false).faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
    };
    const applied: unknown[] = [];
    // The current preparation's own topology is answered only once Split by plane is open, as on a
    // busy machine, where it is read after the panel has opened.
    let answerTopology = () => {};
    const answered = new Promise<void>((answer) => {
      answerTopology = answer;
    });
    serve(
      routes([], {
        "GET /api/geometries/g1/topology": { status: 200, json: checked(false) },
        "GET /api/geometries/g1/preparations": { status: 200, json: list },
        "GET /api/geometries/g1/preparations/prep-2/topology": async () => {
          await answered;
          return { status: 200, json: current };
        },
        "GET /api/geometries/g1": { status: 200, json: { geometry: geometry({ unitLocked: true }) } },
        "POST /api/geometries/g1/preparations": (init) => {
          applied.push(JSON.parse(String(init?.body)));
          return { status: 503, json: { error: "Not in this test." } };
        },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    const onCurrent = /^Added to Preparation 2 · Suppress body, the current preparation, which new simulations are set up on\. The viewer shows Preparation 1 · As imported/;
    // A step's panel starts afresh once the current preparation's topology is read (its key names the
    // preparation and whether it is read), so the test finds a panel again at each look: one kept
    // from before that read is a panel the app has since taken out.
    const panel = (name: string) => within(screen.getByRole("region", { name }));

    fireEvent.click(ribbon().getByRole("button", { name: "Split by plane" }));
    await screen.findByRole("region", { name: "Split by plane" });
    expect(panel("Split by plane").queryByText(onCurrent)).toBeNull();
    answerTopology();
    await waitFor(() => expect(panel("Split by plane").getByText(onCurrent).textContent).toMatch(/, so choose the body here by name\.$/));
    const split = panel("Split by plane");
    expect(within(split.getByLabelText("Body")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a body", "Plate", "Lug"]);

    fireEvent.click(ribbon().getByRole("button", { name: "Imprint" }));
    await waitFor(() => expect(panel("Imprint").getByText(onCurrent)).toBeTruthy());

    fireEvent.click(ribbon().getByRole("button", { name: "Suppress body" }));
    await waitFor(() => expect(panel("Suppress body").getByText(onCurrent).textContent).toMatch(/, so choose the bodies here by name\.$/));
    const hide = panel("Suppress body");
    // Nothing picked in the viewer is taken: its tags are another model's.
    expect((hide.getByRole("button", { name: "Use the selected body" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(hide.getByRole("checkbox", { name: "Lug" }));
    fireEvent.click(hide.getByRole("button", { name: "Apply" }));
    // The step already made is kept, and the new one is added after it.
    await waitFor(() => expect(applied).toHaveLength(1));
    const steps = (applied[0] as { recipe: { steps: { kind: string; bodies: { fingerprint: unknown }[] }[] } }).recipe.steps;
    expect(steps.map((step) => step.kind)).toEqual(["suppress_body", "suppress_body"]);
    expect(steps[0]).toEqual(suppress);
    expect(steps[1]?.bodies.map((b) => b.fingerprint)).toEqual([expect.objectContaining({ centre: [0.07, 0.025, 0.005] })]);
  });

  it("opens the preparation just made while no simulation is open, so that the viewer shows it (M22.31)", async () => {
    const prep = (id: string, number: number, current: boolean, recipe: unknown) => ({
      id, geometryId: "g1", number, recipe, jobId: `j-${id}`, current, bodyCount: 1, faceCount: 2, size: 0.1136,
      bbox: [0, 0, 0, 0.1, 0.05, 0.02], createdAt: "2026-12-12T10:00:00.000Z",
    });
    const print = (x: number) => ({ centre: [x, 0.025, 0.005], size: 1e-5, type: "solid", neighbours: [] });
    const two = {
      ...checked(false),
      bodies: [
        { tag: 1, faces: [3], volume: 1e-5, fingerprint: print(0.02) },
        { tag: 2, faces: [7], volume: 1e-5, fingerprint: print(0.07) },
      ],
      faces: checked(false).faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
    };
    let made: { recipe: unknown } | null = null;
    const fetchMock = serve(
      routes([], {
        "GET /api/geometries/g1/topology": { status: 200, json: two },
        "GET /api/geometries/g1/preparations": () => ({
          status: 200,
          json:
            made === null
              ? { preparations: [prep("prep-1", 1, true, null)], currentPreparationId: "prep-1" }
              : { preparations: [prep("prep-1", 1, false, null), prep("prep-2", 2, true, made.recipe)], currentPreparationId: "prep-2" },
        }),
        "GET /api/geometries/g1/preparations/prep-2/topology": { status: 200, json: { ...two, bodies: [two.bodies[0]] } },
        "GET /api/geometries/g1/preparations/prep-2/display": { status: 200, bytes: display },
        "GET /api/geometries/g1": { status: 200, json: { geometry: geometry({ unitLocked: true }) } },
        "POST /api/geometries/g1/preparations": (init) => {
          made = JSON.parse(String(init?.body)) as { recipe: unknown };
          const job = {
            id: "j9", type: "prepare", targetId: "g1", status: "succeeded", stage: null, failureCategory: null, failureCause: null,
            failureMessage: null, createdAt: "2026-12-12T10:00:00.000Z", claimedAt: null, finishedAt: null,
          };
          return { status: 202, json: { job, preview: false, result: null, preparationId: "prep-2" } };
        },
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Start setup" });
    fireEvent.click(ribbon().getByRole("button", { name: "Suppress body" }));
    const suppress = within(await screen.findByRole("region", { name: "Suppress body" }));
    fireEvent.click(suppress.getByRole("checkbox", { name: "Body 2" }));
    fireEvent.click(suppress.getByRole("button", { name: "Apply" }));
    const opened = within(await screen.findByRole("region", { name: "Preparation" }));
    expect(opened.getByText("Preparation 2 · Suppress body")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Suppress body" })).toBeNull();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/geometries/g1/preparations/prep-2/display")).toBe(true));
  });

  it("lists the small features and lets a clean geometry start its setup", async () => {
    serve(routes([], { "GET /api/geometries/g1/topology": { status: 200, json: checked(false) } }));
    render(<App />);
    const start = (await screen.findByRole("button", { name: "Start setup" })) as HTMLButtonElement;
    expect(start.disabled).toBe(false);
    fireEvent.click(ribbon().getByRole("button", { name: "Small features" }));
    const panel = within(await screen.findByRole("region", { name: "Small features" }));
    fireEvent.click(panel.getByRole("button", { name: "Short edge 6" }));
    expect(scene.edgeSelections.at(-1)).toEqual([6]);
    expect(panel.getByText("Collapse it or accept it.")).toBeTruthy();
  });
});

describe("preparations in the workbench (M20.10b)", () => {
  // A simulation set up on preparation 2, whose faces carry other numbers than the import's.
  const onPrep2 = { ...simulation(), preparationId: "prep-2" };
  const prep2 = (list: Route) =>
    routes([onPrep2], {
      "GET /api/geometries/g1/preparations/prep-2/topology": { status: 200, json: topology },
      "GET /api/geometries/g1/preparations/prep-2/display": { status: 200, bytes: display },
      "GET /api/geometries/g1/preparations": list,
      "GET /api/simulations/s1/mappings": { status: 200, json: { reports: [] } },
    });
  const read = (fetchMock: ReturnType<typeof serve>, key: string) =>
    fetchMock.mock.calls.some(([input, init]) => `${init?.method ?? "GET"} ${String(input)}` === key);

  it("draws a simulation's own preparation while the list of preparations is still being read", async () => {
    // The list never answers: the viewer must not fall back on the import's faces meanwhile.
    const fetchMock = serve(prep2(() => new Promise<Reply>(() => {})));
    render(<App />);
    await waitFor(() => expect(read(fetchMock, "GET /api/geometries/g1/preparations/prep-2/display")).toBe(true));
    expect(read(fetchMock, "GET /api/geometries/g1/preparations/prep-2/topology")).toBe(true);
  });

  it("gives a face clicked on another preparation to no support: its number is another face's (M22.31)", async () => {
    const prep = (id: string, number: number, current: boolean) => ({
      id, geometryId: "g1", number, recipe: null, jobId: `j-${id}`, current, bodyCount: 1, faceCount: 2, size: 0.1136,
      bbox: [0, 0, 0, 0.1, 0.05, 0.02], createdAt: "2026-12-12T10:00:00.000Z",
    });
    const list = { preparations: [prep("prep-1", 1, false), prep("prep-2", 2, true)], currentPreparationId: "prep-2" };
    serve({
      ...prep2({ status: 200, json: list }),
      "GET /api/geometries/g1/preparations/prep-1/display": { status: 200, bytes: display },
      "GET /api/geometries/g1/preparations/prep-1/topology": { status: 200, json: topology },
    });
    render(<App />);
    await screen.findByText(/Click a face to select it/);
    const drawn = scene.geometryEdges.length;
    fireEvent.click(await screen.findByRole("button", { name: /^Preparation 1/ }));
    // The viewer draws preparation 1, whose picks count from then on.
    await waitFor(() => expect(scene.geometryEdges.length).toBeGreaterThan(drawn));
    await screen.findByText(/Click a face to select it/);
    act(() => scene.events.at(-1)?.onPick(3));
    expect(scene.selections.at(-1)).toEqual([3]);
    const ribbon = within(screen.getByRole("toolbar", { name: "Ribbon" }));
    fireEvent.click(within(screen.getByRole("tablist", { name: "Workspaces" })).getByRole("tab", { name: /^Model/ }));
    fireEvent.click(ribbon.getByRole("tab", { name: "Supports" }));
    fireEvent.click(ribbon.getByRole("button", { name: "Fixed" }));
    expect(settings().getByText("Click the faces")).toBeTruthy();
    expect(tree().getByRole("button", { name: /^Fixed support 1,/ }).getAttribute("aria-label")).toContain("incomplete");
  });

  it("draws a simulation's own preparation when the list of preparations cannot be read", async () => {
    const fetchMock = serve(prep2({ status: 500, json: { error: "The database is not answering." } }));
    render(<App />);
    await waitFor(() => expect(read(fetchMock, "GET /api/geometries/g1/preparations/prep-2/display")).toBe(true));
  });
});

describe("what stopped a mesh (SPEC 4.5, M20.9d)", () => {
  it("stores the selection of what stopped it when the failure arrives with nothing else unsaved", async () => {
    const { sent, route } = saves();
    let failed = false;
    const job = (over: Partial<ProjectJob>): ProjectJob => ({
      id: "j1",
      type: "mesh",
      status: "running",
      stage: "meshing",
      label: "bracket.step",
      geometryId: "g1",
      simulationId: null,
      runId: null,
      meshId: "m1",
      failureMessage: null,
      createdAt: "2026-10-27T06:00:00.000Z",
      finishedAt: null,
      ...over,
    });
    const stopped = job({
      status: "failed",
      stage: null,
      failureMessage: "Body 1 would get about 3,300 elements.",
      finishedAt: "2026-10-27T06:01:00.000Z",
      failureEvidence: { situation: "size", bodies: [1], faces: [3, 7], edges: [], actions: ["local_size", "mesh_size"] },
    });
    serve(
      routes([simulation(meshed)], {
        "PUT /api/simulations/s1/spec": route,
        "GET /api/simulations/s1/meshes": () => {
          const was = failed;
          failed = true;
          const made = was
            ? mesh({ status: "failed", problem: "Body 1 would get about 3,300 elements.", nodeCount: null, elementCount: null })
            : mesh({ status: "meshing", nodeCount: null, elementCount: null });
          return { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: made }] } };
        },
        "GET /api/projects/p1/jobs": () => ({ status: 200, json: { jobs: [failed ? stopped : job({})] } }),
      }),
    );
    render(<App />);
    expect(await screen.findByRole("button", { name: /^Mesh 1/ })).toBeTruthy();
    // The job's message pops once the mesh has failed, and its selection is stored with no Enter.
    await waitFor(() => expect(sent.at(-1)?.selections?.map((s) => [s.name, s.entity, s.tags])).toEqual([["Mesh stopped here", "faces", [3, 7]]]), {
      timeout: 10_000,
    });
    expect(header().queryByText(/Unsaved/)).toBeNull();
  }, 20_000);

  it("shows a stopped mesh that names a body as that body selected, with the body filter", async () => {
    const stopped: ProjectJob = {
      id: "j1",
      type: "mesh",
      status: "failed",
      stage: null,
      label: "bracket.step",
      geometryId: "g1",
      simulationId: null,
      runId: null,
      meshId: "m1",
      failureMessage: "Body 1 would get about 1,200,000 elements.",
      createdAt: "2026-10-27T06:00:00.000Z",
      finishedAt: "2026-10-27T06:01:00.000Z",
      failureEvidence: { situation: "size", bodies: [1], faces: [], edges: [], actions: ["mesh_size"] },
    };
    serve(
      routes([simulation(meshed)], {
        "GET /api/simulations/s1/meshes": () => ({
          status: 200,
          json: { meshes: [{ meshId: "mesh-1", mesh: mesh({ status: "failed", problem: stopped.failureMessage, nodeCount: null, elementCount: null }) }] },
        }),
        "GET /api/projects/p1/jobs": () => ({ status: 200, json: { jobs: [stopped] } }),
      }),
    );
    render(<App />);
    expect(await screen.findByRole("button", { name: /^Mesh 1/ })).toBeTruthy();
    // The dock is folded until the status bar's button opens it (M25.8).
    fireEvent.click(await within(screen.getByRole("contentinfo", { name: "Status" })).findByRole("button", { name: /^Messages: / }));
    const row = (await screen.findByText(/^Cannot be meshed at the size asked: Body 1/)).closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Show" }));
    await waitFor(() => expect(scene.bodySelections.at(-1)).toEqual([1]));
    const filters = within(screen.getByRole("group", { name: "Selection filter" }));
    expect(filters.getByRole("button", { name: "Body" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(screen.getByRole("contentinfo", { name: "Status" })).getByTestId("status-selection").textContent).toBe("Selected: 1 body");
  }, 20_000);
});

describe("sizes under the model's tolerance (SPEC 3.2; M22.12, ADR-329)", () => {
  const ORDER = ["invalid_shape", "open_sheet", "small_edges", "small_faces", "tolerance", "interferences", "gaps", "validation_properties"];
  /** The test's topology with a check whose tolerance row stores `tolerance` metres. */
  const stored = (tolerance: number) => ({
    ...topology,
    healing: {
      options: { fixDegenerated: false, fixSmallEdges: false, fixSmallFaces: false, sewFaces: false, makeSolids: false },
      before: { bodies: 1, faces: 2, edges: 2 },
      after: { bodies: 1, faces: 2, edges: 2 },
    },
    check: {
      blocked: false,
      checks: ORDER.map((check) => ({
        check,
        severity: check === "invalid_shape" || check === "open_sheet" ? "error" : check === "gaps" ? "info" : "warning",
        status: "checked",
        threshold: null,
        count: 0,
        blocks: false,
        value: check === "tolerance" ? tolerance : null,
        note: null,
        items: [],
      })),
    },
  });
  const fillets: SimulationSpec = {
    ...supported,
    mesh: { ...supported.mesh, local: [{ id: "local-1", name: "Fillets", scope: "faces", tags: [3], size: { value: 0.02, unit: "mm" } }] },
  };
  const made = mesh({ local: [{ scope: "faces", tags: [3], size: { value: 0.02, unit: "mm" } }] });
  const WORDS =
    'The local size "Fillets", 0.02 mm, is smaller than the model\'s tolerance of 0.05 mm, the largest the model stores. ' +
    "An element smaller than the tolerance may not mesh the face it lies on, so the mesh can fail there or not follow the face. " +
    "Use 0.05 mm or more (a larger local size), or drop the small edges and faces it is meant for with the healing options " +
    "Fix small edges and Fix small faces (Check geometry, Re-import with options).";
  const meshNote = () => settings().queryByRole("note", { name: "Sizes under the model's tolerance" });

  it("warns in the Mesh panel before Generate", async () => {
    serve(routes([simulation(fillets)], { "GET /api/geometries/g1/topology": { status: 200, json: stored(5e-5) } }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Mesh 1,/ }));
    await waitFor(() => expect(meshNote()?.textContent).toBe(`Warning: ${WORDS}`));
    expect(settings().getByRole("button", { name: "Generate mesh" })).toHaveProperty("disabled", false);
    // Before Generate there is no mesh for a run to ask about: Messages lists only that it is to be made.
    fireEvent.click(within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", { name: /^Messages: / }));
    const rows = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" })).getAllByRole("row");
    expect(rows.slice(1).map((r) => r.textContent)).toEqual(["WarningsThere is no mesh. Generate it under Mesh.Pre-run checkGo to object"]);
  });

  it("warns on the mesh made, above Run and in Messages, and runs once it is ticked, with the mesh's id", async () => {
    const fetchMock = serve(
      routes([simulation(fillets)], {
        "GET /api/geometries/g1/topology": { status: 200, json: stored(5e-5) },
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: made }] } },
        "POST /api/simulations/s1/runs": { status: 201, json: { run: run() } },
        "GET /api/runs/r1/log?after=0": { status: 200, json: { text: "", next: 0, more: false } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Mesh 1,/ }));
    await waitFor(() => expect(meshNote()?.textContent).toBe(`Warning: ${WORDS}`));
    expect(settings().getByRole("status", { name: "Latest mesh" })).toBeTruthy();
    // In Messages as a Warning of the pre-run checks, on the mesh's row.
    const status = within(screen.getByRole("contentinfo", { name: "Status" }));
    await waitFor(() => expect(status.getByRole("button", { name: /^Messages: / }).getAttribute("aria-label")).toBe("Messages: 1 warning"));
    expect(tree().getByRole("button", { name: /^Mesh 1, / }).classList.contains("tree-row-warned")).toBe(true);
    fireEvent.click(status.getByRole("button", { name: /^Messages: / }));
    const row = within(within(screen.getByRole("region", { name: "Dock" })).getByRole("table", { name: "Messages" })).getAllByRole("row")[1] as HTMLElement;
    expect(row.textContent).toBe(`Warnings${WORDS}Pre-run checkGo to object`);
    // Counted under Solver; Run asks for it in the dialog and then names it (M25.6).
    fireEvent.click(tree().getByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByTestId("run-warnings").textContent).toBe("1 to accept at Run"));
    fireEvent.click(settings().getByRole("button", { name: "Run" }));
    await acceptAtRun((dialog) => expect(dialog.getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual([WORDS]));
    expect(await settings().findByText("Waiting for the solver…")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([path, init]) => path === "/api/simulations/s1/runs" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ stopMultiplier: 3, acknowledgeWarnings: ["m1:tolerance"] });
  });

  it("says nothing where the model's tolerance is below every size, as in this repository's files", async () => {
    serve(
      routes([simulation(fillets)], {
        "GET /api/geometries/g1/topology": { status: 200, json: stored(1e-10) },
        "GET /api/simulations/s1/meshes": { status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: made }] } },
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Solver,/ }));
    await waitFor(() => expect(settings().getByRole("button", { name: "Run" })).toHaveProperty("disabled", false));
    expect(settings().getByTestId("run-warnings").textContent).toBe("0");
    fireEvent.click(tree().getByRole("button", { name: /^Mesh 1,/ }));
    expect(await settings().findByRole("status", { name: "Latest mesh" })).toBeTruthy();
    expect(meshNote()).toBeNull();
  });
});

describe("the keyword preview (M22.10)", () => {
  const DECK = [
    "** ClearFEA solver input, deck format 7. Generated from the simulation's",
    "** setup and mesh; do not edit. Units: SI (m, kg, s, N, Pa).",
    "*HEADING",
    "ClearFEA linear static analysis",
    '** Fixed support fixed-1 "Base", faces 3',
    "*NSET, NSET=S1",
    "1, 3, 4",
    "*NSET, NSET=RALL",
    "1, 3, 4",
    '** Material material-1 "Steel"',
    "*MATERIAL, NAME=M1",
    "*ELASTIC",
    "200000000000.0, 0.3",
    "*SOLID SECTION, ELSET=B1, MATERIAL=M1",
    '** Pressure pressure-1 "Top", faces 7: 1.0 MPa = 1000000.0 Pa',
    "*STEP",
    "*STATIC, SOLVER=PASTIX",
    "*BOUNDARY",
    "S1, 1, 3",
    "*END STEP",
    "",
  ].join("\n");
  // A setup that names its solver, so that a run of it is the setup as it stands (sameSpec).
  const solved: SimulationSpec = { ...supported, solver: "pastix" };
  const strip = () => within(screen.getByRole("region", { name: "Solver input of the item" }));
  /** Routes of a finished run with its solver input, on the setup `ran`. */
  const ranOn = (ran: SimulationSpec, deck = DECK): Record<string, Route> => {
    const finished = finishedRun(false, ran);
    const listed = (finished["GET /api/simulations/s1/runs"] as Reply).json as { runs: RunView[] };
    return {
      ...finished,
      "GET /api/simulations/s1/runs": {
        status: 200,
        json: { runs: listed.runs.map((r) => ({ ...r, files: ["deck.inp", "solver.log"] })) },
      },
      "GET /api/runs/r1/files/deck.inp": { status: 200, bytes: new TextEncoder().encode(deck).buffer as ArrayBuffer },
    };
  };
  const unfold = () => fireEvent.click(strip().getByRole("button", { name: "Solver input" }));

  beforeEach(() => {
    forgetKeywordReads();
    window.localStorage.removeItem("clearfea.keywords.open");
  });

  it("shows the lines the selected item wrote, read from the latest run's solver input, and keeps the strip open across items", async () => {
    serve(routes([simulation(solved)], ranOn(solved)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Base,/ }));
    // Folded until opened; nothing is read while it is.
    expect(strip().getByRole("button", { name: "Solver input" }).getAttribute("aria-expanded")).toBe("false");
    unfold();
    const code = await strip().findByRole("group", { name: "Solver input of Base" });
    expect([...code.querySelectorAll(".ui-code-line")].map((l) => l.textContent)).toEqual([
      '** Fixed support fixed-1 "Base", faces 3',
      "*NSET, NSET=S1",
      "1, 3, 4",
      "⋮",
      "*BOUNDARY",
      "S1, 1, 3",
    ]);
    expect(rowValue("From", screen.getByRole("region", { name: "Solver input of the item" }))).toContain("Run 1");
    expect(strip().getByRole("link", { name: "Open the whole solver input" }).getAttribute("href")).toBe("/api/runs/r1/files/deck.inp");
    expect(strip().queryByRole("note", { name: "Setup changed" })).toBeNull();
    // Another item: the strip stays open, and the file is not read again.
    fireEvent.click(tree().getByRole("button", { name: /^Top,/ }));
    const top = await strip().findByRole("group", { name: "Solver input of Top" });
    expect(top.textContent).toContain('** Pressure pressure-1 "Top", faces 7: 1.0 MPa = 1000000.0 Pa');
    expect((fetch as unknown as { mock: { calls: [unknown][] } }).mock.calls.filter(([url]) => String(url).endsWith("deck.inp"))).toHaveLength(1);
  });

  it("says that the setup changed since the run it reads, and that an item added since has no lines", async () => {
    const before: SimulationSpec = { ...solved, loads: [] };
    serve(routes([simulation(solved)], ranOn(before, DECK.replace(/\*\* Pressure.*\n/, ""))));
    window.localStorage.setItem("clearfea.keywords.open", "1");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Top,/ }));
    expect(await strip().findByText("Top was added after Run 1, so its solver input has no lines for it. Run again to see them.")).toBeTruthy();
    expect(strip().getByRole("note", { name: "Setup changed" }).textContent).toContain("Setup changed since Run 1");
  });

  it("says before any run that the keywords show after the first, and that an unmarked item cannot be picked out", async () => {
    serve(routes([simulation(supported)]));
    window.localStorage.setItem("clearfea.keywords.open", "1");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Base,/ }));
    expect(strip().getByText("The keywords show here after the first run.")).toBeTruthy();
    cleanup();
    serve(routes([simulation(solved)], ranOn(solved)));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Analysis settings,/ }));
    expect(
      await strip().findByText("The solver input does not mark the lines of Analysis settings, so they cannot be picked out here."),
    ).toBeTruthy();
    expect(strip().getByRole("link", { name: "Open the whole solver input" })).toBeTruthy();
  });

  it("shows no strip in Simple mode", async () => {
    serve(
      routes([simulation(solved)], {
        ...ranOn(solved),
        "GET /api/profile": {
          status: 200,
          json: {
            profile: {
              id: "a",
              login: "alice",
              name: "Alice",
              email: null,
              picture: null,
              defaultUnitSystem: "metric-mm",
              titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
              firstRunSeenAt: "2026-10-14T12:00:00.000Z",
              signIn: "password",
              createdAt: "2026-10-14T12:00:00.000Z",
              interfaceMode: "simple",
            },
          },
        },
      }),
    );
    window.localStorage.setItem("clearfea.keywords.open", "1");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Base,/ }));
    await waitFor(() => expect(modeShown()).toBe("Simple"));
    expect(screen.queryByRole("region", { name: "Solver input of the item" })).toBeNull();
    expect(screen.queryByText(/Solver input of/)).toBeNull();
  });
});
