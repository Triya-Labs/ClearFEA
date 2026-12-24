// SPDX-License-Identifier: AGPL-3.0-or-later
// An account held to reading (SPEC 17.14, 17.15, 14.5; M22.2, ADR-339, ADR-323 readings 4 and 5):
// a waiting, a suspended and a set-to-be-deleted account each show their line under the title bar,
// land where reading 4 says, and find every control that writes greyed with the line's words as
// its reason; the tour is offered only once the account is active; an address in a server's words
// is a link and nothing else is markup; an active account's pages are unchanged. The fixtures are
// the first-run test's: a new user's start page, the tutorial example and its copy's workbench.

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
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { apiRequest } from "../src/api/request";
import { stateOf, WRITING_COMMANDS } from "../src/commands/held";
import { COMMANDS } from "../src/commands/registry";
import { ServerWords, wordParts } from "../src/session/ServerWords";
import { HeldContext, heldOf, heldRefusal, holdWrites, STANDING_WORDS } from "../src/session/held";
import { ToastProvider } from "../src/ui/Toasts";
import { SignInPrompt } from "../src/workbench/SignInPrompt";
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

const startTabs = () => within(screen.getByRole("tablist", { name: "Start page" }));
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const banner = () => within(screen.getByRole("banner"));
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

const WAITING_WORDS =
  "You are number 12 on the list. See https://example.org/waiting?who=me, or /waitlist. <b>Nothing</b> [here](https://example.org/x) is markup.";
const SUSPENDED_WORDS = "This account is suspended while a report is looked into.";
const DELETION_WORDS =
  "Your account is set to be deleted after 2027-01-15 10:00 UTC, as you asked. You can read your work but not change it. To keep your account, cancel the deletion on your Profile page.";

/** The session of an account held to reading. */
function held(over: Record<string, unknown>, also: Record<string, Route> = {}): Record<string, Route> {
  return routes({ "GET /api/session": { status: 200, json: { user: { ...alice, ...over } } }, ...also });
}
const waiting = (also: Record<string, Route> = {}) => held({ standing: "waiting", standingMessage: WAITING_WORDS }, also);
const suspended = (also: Record<string, Route> = {}) => held({ standing: "suspended", standingMessage: SUSPENDED_WORDS }, also);
const toBeDeleted = (also: Record<string, Route> = {}) =>
  held({ deletion: { deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "user" } }, also);
/** A user who has seen the tour, so the start page opens as it does for anyone at work. */
const seen: Record<string, Route> = { "GET /api/profile": { status: 200, json: { profile: profile(T0) } } };

const writes = (fetchMock: ReturnType<typeof serve>) => sent(fetchMock).filter((request) => !request.startsWith("GET "));
const greyed = (element: Element) => (element as HTMLButtonElement).disabled;
const main = () => within(screen.getByRole("main"));
const details = () => within(screen.getByRole("complementary", { name: "Details" }));
const ribbonTab = (name: string) => within(document.querySelector(".ribbon-tabs") as HTMLElement).getByRole("tab", { name });
const ribbon = () => within(document.getElementById("ribbon-panel") as HTMLElement);
/** The fieldset that greys a whole panel for a held account, around this element. */
const heldFields = (element: Element) => element.closest<HTMLFieldSetElement>("fieldset.held-fields");

describe("a server's words (ADR-323 reading 5)", () => {
  it("draw an https address and a path of this site as links, and nothing else", () => {
    expect(wordParts(WAITING_WORDS)).toEqual([
      { kind: "text", text: "You are number 12 on the list. See " },
      { kind: "link", href: "https://example.org/waiting?who=me" },
      { kind: "text", text: ", or " },
      { kind: "link", href: "/waitlist" },
      { kind: "text", text: ". <b>Nothing</b> [here](" },
      { kind: "link", href: "https://example.org/x" },
      { kind: "text", text: ") is markup." },
    ]);
  });

  it("never make a link of another scheme, of another site written as a path, or of a slash inside a word", () => {
    for (const words of [
      "Go to http://example.org/now",
      "javascript:alert(1) and data:text/html,x",
      "Open //evil.example/x or /\\evil.example/x",
      "This and/or that; 3/4 done; a / b",
      "mailto:someone@example.org",
      "blob:https://example.org/1 and http://example.org/?to=https://example.org/x",
      "https://ex\u0430mple.org/x and /app\u2215x and /x\\y",
      "https://example.org@evil.example/x and https://example.org:pw@evil.example",
    ]) {
      expect(wordParts(words)).toEqual([{ kind: "text", text: words }]);
    }
    // The sentence's own punctuation is not part of an address.
    expect(wordParts("See /status.")).toEqual([{ kind: "text", text: "See " }, { kind: "link", href: "/status" }, { kind: "text", text: "." }]);
  });

  it("open another site's address in a new tab and this site's in place", () => {
    render(
      <p>
        <ServerWords words={WAITING_WORDS} />
      </p>,
    );
    const links = screen.getAllByRole("link");
    expect(links.map((a) => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel"), a.textContent])).toEqual([
      ["https://example.org/waiting?who=me", "_blank", "noopener noreferrer", "https://example.org/waiting?who=me"],
      ["/waitlist", null, null, "/waitlist"],
      ["https://example.org/x", "_blank", "noopener noreferrer", "https://example.org/x"],
    ]);
    expect(document.querySelector("b")).toBeNull();
  });
});

describe("who is held to reading", () => {
  it("names no server and no operator in this repository's own words (ADR-339 item 8)", () => {
    for (const words of Object.values(STANDING_WORDS)) expect(words).not.toMatch(/server|operator/i);
    const admin = heldOf({ ...user, deletion: { deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "admin" } });
    expect(admin?.reason).toMatch(/^The site's administrator set your account to be deleted/);
    expect(admin?.reason).not.toMatch(/server|operator/i);
  });

  const user = { ...alice, standing: "active" as const };
  it("is nobody active and not set to be deleted, and no visitor", () => {
    expect(heldOf(user)).toBeNull();
    expect(heldOf(null)).toBeNull();
  });

  it("is a waiting or suspended account, with the server's words or this repository's own", () => {
    expect(heldOf({ ...user, standing: "waiting", standingMessage: WAITING_WORDS })).toEqual({ kind: "waiting", reason: WAITING_WORDS });
    expect(heldOf({ ...user, standing: "waiting" })).toEqual({ kind: "waiting", reason: STANDING_WORDS.waiting });
    expect(heldOf({ ...user, standing: "suspended", standingMessage: "  " })).toEqual({ kind: "suspended", reason: STANDING_WORDS.suspended });
    expect(STANDING_WORDS.waiting).toMatch(/open the examples/);
    expect(STANDING_WORDS.suspended).toMatch(/read your work but not change it/);
  });

  it("is an account set to be deleted, with its line's words; a standing's words come first", () => {
    const deletion = { deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "user" as const };
    expect(heldOf({ ...user, deletion })).toEqual({ kind: "deletion", reason: DELETION_WORDS });
    expect(heldOf({ ...user, standing: "suspended", standingMessage: SUSPENDED_WORDS, deletion })?.reason).toBe(SUSPENDED_WORDS);
  });

  it("has every write but its own account's answered in the page, with the reason, and never sent", async () => {
    const fetchMock = serve({});
    holdWrites(SUSPENDED_WORDS);
    try {
      expect(heldRefusal("GET", "/api/projects")).toBeNull();
      expect(heldRefusal("PATCH", "/api/profile")).toBeNull();
      expect(heldRefusal("DELETE", "/api/profile/deletion")).toBeNull();
      expect(heldRefusal("DELETE", "/api/session")).toBeNull();
      expect(heldRefusal("POST", "/api/profiles")).toBe(SUSPENDED_WORDS);
      expect(await apiRequest("POST", "/api/projects", null, { name: "x" })).toEqual({ kind: "error", problem: SUSPENDED_WORDS });
      expect(await apiRequest("PUT", "/api/simulations/s1", null, {})).toEqual({ kind: "error", problem: SUSPENDED_WORDS });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      holdWrites(null);
    }
    expect(heldRefusal("POST", "/api/projects")).toBeNull();
  });
});

describe("the line under the title bar of a held account", () => {
  it("says a waiting account's words from the server, an address a link and nothing else markup, on the Examples tab", async () => {
    const fetchMock = serve(waiting(seen));
    render(<App />);
    const line = await screen.findByRole("status", { name: "Account waiting for access" });
    expect(line.textContent).toBe(WAITING_WORDS);
    expect(line.previousElementSibling?.matches("header.app-header")).toBe(true);
    expect(within(line).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "https://example.org/waiting?who=me",
      "/waitlist",
      "https://example.org/x",
    ]);
    expect(line.querySelector("b")).toBeNull();
    // A waiting account has no work yet: it lands on the examples, though it has seen the tour (reading 4).
    expect(startTabs().getByRole("tab", { name: "Examples" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("list", { name: "Examples, as a grid" })).toBeTruthy();
    expect(writes(fetchMock)).toEqual([]);
  });

  it("says this repository's words where the server gives none", async () => {
    serve(held({ standing: "waiting" }, seen));
    render(<App />);
    expect((await screen.findByRole("status", { name: "Account waiting for access" })).textContent).toBe(STANDING_WORDS.waiting);
    cleanup();
    serve(held({ standing: "suspended" }, seen));
    render(<App />);
    expect((await screen.findByRole("status", { name: "Account suspended" })).textContent).toBe(STANDING_WORDS.suspended);
  });

  it("leaves a suspended account, and one set to be deleted, where they would land anyway", async () => {
    serve(suspended(seen));
    render(<App />);
    expect((await screen.findByRole("status", { name: "Account suspended" })).textContent).toBe(SUSPENDED_WORDS);
    expect(startTabs().getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
    cleanup();
    serve(toBeDeleted(seen));
    render(<App />);
    expect((await screen.findByRole("status", { name: "Account set to be deleted" })).textContent).toBe(DELETION_WORDS);
    expect(startTabs().getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
  });

  it("stands above the deletion's line where both are due, in the one row under the title bar", async () => {
    serve(held({ standing: "suspended", standingMessage: SUSPENDED_WORDS, deletion: { deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "user" } }, seen));
    render(<App />);
    const line = await screen.findByRole("status", { name: "Account suspended" });
    const row = line.parentElement as HTMLElement;
    expect(row.matches(".account-notices")).toBe(true);
    expect(row.previousElementSibling?.matches("header.app-header")).toBe(true);
    expect([...row.children].map((child) => child.getAttribute("aria-label"))).toEqual(["Account suspended", "Account set to be deleted"]);
  });

  it("is not there for an active account, whose start page is as before", async () => {
    serve(routes(seen));
    render(<App />);
    await screen.findByRole("button", { name: "New project" });
    expect(screen.queryByRole("status", { name: /^Account/ })).toBeNull();
    expect(startTabs().getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
    for (const name of ["New project", "New folder", /^Import a STEP file/, /^Start from an example/]) {
      const button = main().getByRole("button", { name });
      expect(greyed(button)).toBe(false);
      expect(button.getAttribute("title")).toBeNull();
    }
    expect(document.querySelector("fieldset.held-fields")).toBeNull();
  });
});

describe("the start page of a held account", () => {
  /** Every control of the start page that would change something, greyed with the reason. */
  async function startPageGreyed(reason: string) {
    for (const name of [/^Import a STEP file/, /^Start from an example/]) {
      const card = await screen.findByRole("button", { name });
      expect(greyed(card)).toBe(true);
      expect(card.getAttribute("title")).toBe(reason);
    }
    fireEvent.click(startTabs().getByRole("tab", { name: "Projects" }));
    for (const name of ["New project", "New folder"]) {
      const button = await main().findByRole("button", { name });
      expect(greyed(button)).toBe(true);
      expect(button.getAttribute("title")).toBe(reason);
    }
    fireEvent.click(await main().findByRole("button", { name: /^My first project/ }));
    for (const name of ["Rename", "Duplicate", "Move to trash", "Move"]) {
      const button = details().getByRole("button", { name });
      expect(greyed(button)).toBe(true);
      expect(button.getAttribute("title")).toBe(reason);
    }
    expect(greyed(details().getByLabelText("Move to"))).toBe(true);
    // Reading stays: the project opens, and its page.
    expect(greyed(details().getByRole("button", { name: "Open project" }))).toBe(false);
    expect(greyed(details().getByRole("button", { name: "Project page" }))).toBe(false);
  }

  it("greys New, Import, Start from an example, New folder, Rename, Duplicate and the trash for a waiting account", async () => {
    const fetchMock = serve(waiting(seen));
    render(<App />);
    await startPageGreyed(WAITING_WORDS);
    expect(writes(fetchMock)).toEqual([]);
  });

  it("greys them for a suspended account and for one set to be deleted, with that line's words", async () => {
    serve(suspended(seen));
    render(<App />);
    await startPageGreyed(SUSPENDED_WORDS);
    cleanup();
    const fetchMock = serve(toBeDeleted(seen));
    render(<App />);
    await startPageGreyed(DELETION_WORDS);
    expect(writes(fetchMock)).toEqual([]);
  });

  it("holds the tour until the account is active: Start here is greyed with the reason, and nothing is copied or recorded", async () => {
    // A new user (the tour not seen) who is still waiting.
    const fetchMock = serve(waiting());
    render(<App />);
    const mark = within(await screen.findByRole("region", { name: "Start here" }));
    const start = mark.getByRole("button", { name: "Start here" });
    expect(greyed(start)).toBe(true);
    expect(start.getAttribute("title")).toBe(WAITING_WORDS);
    fireEvent.click(start);
    expect(screen.queryByRole("dialog", { name: "Your first run" })).toBeNull();
    expect(window.location.pathname).toBe("/app");
    expect(writes(fetchMock)).toEqual([]);
    cleanup();

    // Once active the same user is offered the tour.
    serve(routes());
    render(<App />);
    const offered = within(await screen.findByRole("region", { name: "Start here" })).getByRole("button", { name: "Start here" });
    expect(greyed(offered)).toBe(false);
    expect(offered.getAttribute("title")).toBeNull();
  });

  it("does not open the new-project dialog a command of the workbench asked for", async () => {
    window.history.replaceState(null, "", "/app/p/u-p1");
    serve(suspended(seen));
    render(<App />);
    await screen.findByRole("navigation", { name: "Simulation tree" });
    fireEvent.click(banner().getByRole("button", { name: "App menu" }));
    const item = await screen.findByRole("menuitem", { name: "New project" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.getAttribute("title")).toBe(SUSPENDED_WORDS);
  });
});

describe("the workbench of a held account", () => {
  async function openWorkbench(listed: Record<string, Route>, toasts = false) {
    window.history.replaceState(null, "", "/app/p/u-p1");
    const fetchMock = serve(listed);
    render(toasts ? <ToastProvider><App /></ToastProvider> : <App />);
    await screen.findByRole("navigation", { name: "Simulation tree" });
    await waitFor(() => expect(treeRow("Solver")).toBeTruthy());
    return fetchMock;
  }

  /** A ribbon command of a tab of a workspace. */
  async function ribbonCommand(space: string, tab: string, name: string | RegExp) {
    fireEvent.click(workspace(space));
    await waitFor(() => expect(workspace(space).getAttribute("aria-selected")).toBe("true"));
    fireEvent.click(ribbonTab(tab));
    return ribbon().getByRole("button", { name });
  }

  it("shows the line and greys Generate, Run and what adds to the setup, with the line's words", async () => {
    const fetchMock = await openWorkbench(suspended(seen));
    const line = screen.getByRole("status", { name: "Account suspended" });
    expect(line.previousElementSibling?.matches("header.app-header")).toBe(true);
    expect(line.nextElementSibling?.matches(".ribbon")).toBe(true);
    for (const [space, tab, name] of [
      ["Prepare", "Mesh", "Generate"],
      ["Prepare", "Mesh", "Body size"],
      ["Prepare", "Geometry", "Saved selection"],
      ["Model", "Materials", "New material"],
      ["Model", "Supports", "Fixed"],
      ["Model", "Loads", "Pressure"],
      ["Solve", "Solve", "Run"],
    ] as const) {
      const button = await ribbonCommand(space, tab, name);
      expect(greyed(button), `${tab} / ${name}`).toBe(true);
      expect(button.getAttribute("title"), `${tab} / ${name}`).toBe(SUSPENDED_WORDS);
    }
    // What only opens a panel or shows something is as it was.
    expect(greyed(await ribbonCommand("Prepare", "Mesh", "Settings"))).toBe(false);
    expect(greyed(await ribbonCommand("Prepare", "Geometry", "Measure"))).toBe(false);
    // Opening the project is not recorded, and nothing else is sent to change anything.
    expect(writes(fetchMock)).toEqual([]);
  });

  it("greys a setup edit: the material's and the solver's panels whole and Add mesh, with the reason", async () => {
    const fetchMock = await openWorkbench(suspended(seen));
    fireEvent.click(treeRow("Carbon steel"));
    const name = await waitFor(() => settings().getByDisplayValue("Carbon steel"));
    const fields = heldFields(name);
    expect(fields?.disabled).toBe(true);
    expect(fields?.getAttribute("title")).toBe(SUSPENDED_WORDS);
    fireEvent.click(treeRow("Solver"));
    const run = await waitFor(() => settings().getByRole("button", { name: /^Run( again)?$/ }));
    expect(heldFields(run)?.disabled).toBe(true);
    expect(heldFields(run)?.getAttribute("title")).toBe(SUSPENDED_WORDS);
    fireEvent.click(treeRow("Mesh"));
    // The list of meshes is read; its one control that writes is greyed by itself.
    const add = await waitFor(() => settings().getByRole("button", { name: "Add mesh" }));
    expect(greyed(add)).toBe(true);
    expect(add.getAttribute("title")).toBe(SUSPENDED_WORDS);
    expect(writes(fetchMock)).toEqual([]);
  });

  it("greys a preparation step: Split by plane's panel whole, with the reason", async () => {
    const fetchMock = await openWorkbench(toBeDeleted(seen));
    fireEvent.click(await ribbonCommand("Prepare", "Geometry", "Split by plane"));
    const panel = await waitFor(() => settings().getByRole("region", { name: "Split by plane" }));
    expect(heldFields(panel)?.disabled).toBe(true);
    expect(heldFields(panel)?.getAttribute("title")).toBe(DELETION_WORDS);
    expect(writes(fetchMock)).toEqual([]);
  });

  it("leaves a finished run to be read, and greys what would start, share or keep something", async () => {
    await openWorkbench(suspended(seen));
    fireEvent.click(workspace("Results"));
    fireEvent.click(await waitFor(() => treeRow("Run 1")));
    const results = await waitFor(() => settings().getByLabelText("Run results"));
    // The run's own panel is not greyed whole: its results are read.
    expect(heldFields(results)).toBeNull();
    // The panel's foot opens its Share fold (M25.7a), where making a link is greyed.
    fireEvent.click(settings().getByRole("button", { name: "Share this run" }));
    const share = await settings().findByRole("button", { name: "Make a read-only link" });
    expect(greyed(share)).toBe(true);
    expect(share.getAttribute("title")).toBe(SUSPENDED_WORDS);
  });

  it("greys Duplicate on the Tools tab with the line's words, and leaves Examples to go to the start page (M22.7)", async () => {
    const fetchMock = await openWorkbench(suspended(seen));
    const duplicate = await ribbonCommand("Model", "Tools", "Duplicate");
    expect(greyed(duplicate)).toBe(true);
    expect(duplicate.getAttribute("title")).toBe(SUSPENDED_WORDS);
    fireEvent.click(duplicate);
    const examples = await ribbonCommand("Model", "Tools", "Examples");
    expect(greyed(examples)).toBe(false);
    fireEvent.click(examples);
    await waitFor(() => expect(startTabs().getByRole("tab", { name: "Examples" }).getAttribute("aria-selected")).toBe("true"));
    expect(window.location.pathname).toBe("/app");
    expect(writes(fetchMock)).toEqual([]);
  });

  it("duplicates the open project for an active account and opens the copy (M22.7)", async () => {
    const copy = project("u-p2", "Plate with a hole (copy)");
    const fetchMock = await openWorkbench(routes({ ...seen, "POST /api/projects/u-p1/duplicate": { status: 201, json: { project: copy } } }));
    const duplicate = await ribbonCommand("Solve", "Tools", "Duplicate");
    expect(greyed(duplicate)).toBe(false);
    expect(duplicate.getAttribute("title")).toBe("Copy this project, its geometries and setups but not its meshes, runs or reports, and open the copy");
    fireEvent.click(duplicate);
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/u-p2"));
    expect(writes(fetchMock).filter((request) => request.includes("duplicate"))).toEqual(["POST /api/projects/u-p1/duplicate"]);
  });

  it("says why the project was not duplicated, and stays on it (M22.7)", async () => {
    await openWorkbench(routes({ ...seen, "POST /api/projects/u-p1/duplicate": { status: 403, json: { error: "Your storage is full." } } }), true);
    fireEvent.click(await ribbonCommand("Model", "Tools", "Duplicate"));
    expect(await screen.findByText(/The project was not duplicated: Your storage is full\./)).toBeTruthy();
    expect(window.location.pathname).toBe("/app/p/u-p1");
  });

  it("is unchanged for an active account: nothing carries a reason, and opening the project is recorded", async () => {
    const fetchMock = await openWorkbench(routes(seen));
    expect(screen.queryByRole("status", { name: /^Account/ })).toBeNull();
    const generate = await ribbonCommand("Prepare", "Mesh", "Generate");
    expect(generate.getAttribute("title")).not.toBe(SUSPENDED_WORDS);
    expect(greyed(await ribbonCommand("Model", "Supports", "Fixed"))).toBe(false);
    fireEvent.click(treeRow("Carbon steel"));
    const name = await waitFor(() => settings().getByDisplayValue("Carbon steel"));
    expect(heldFields(name)).toBeNull();
    expect(writes(fetchMock)).toContain("POST /api/projects/u-p1/opened");
  });
});

describe("the commands of a held account", () => {
  it("grey every command that adds to the setup or starts something, with the reason, and no other", () => {
    for (const entry of COMMANDS) {
      if (entry.needs !== "workbench") continue;
      const own = { ...(entry.state?.({ held: null, selected: "", open: true, analysis: "linear_static", generate: { disabled: null }, solve: { disabled: null }, quality: { unavailable: null }, meshExport: { unavailable: null }, duplicate: { unavailable: null }, units: {} } as never) ?? {}) };
      const now = stateOf(entry, { held: SUSPENDED_WORDS, selected: "", open: true, analysis: "linear_static", generate: { disabled: null }, solve: { disabled: null }, quality: { unavailable: null }, meshExport: { unavailable: null }, duplicate: { unavailable: null }, units: {} } as never);
      if (WRITING_COMMANDS.has(entry.id) && !(own.hidden ?? false)) {
        expect(entry.kind, entry.id).toBe("action");
        expect(now, entry.id).toMatchObject({ disabled: true, tooltip: SUSPENDED_WORDS });
      } else {
        expect(now, entry.id).toEqual(own);
      }
    }
  });

  it("name only commands the registry holds", () => {
    const ids = new Set(COMMANDS.map((entry) => entry.id));
    expect([...WRITING_COMMANDS].filter((id) => !ids.has(id))).toEqual([]);
  });

  it("hold every command that adds a support, a load, a mesh control or a material", () => {
    const adds = COMMANDS.filter((entry) => entry.kind === "action" && /^(supports|loads)\.(?!cases$)|^mesh\.size\.|^materials\.new$/.test(entry.id)).map((entry) => entry.id);
    expect(adds.filter((id) => !WRITING_COMMANDS.has(id))).toEqual([]);
  });
});

describe("the copy of an example, for a held account", () => {
  it("is greyed in the read-only workbench's prompt, with the reason", () => {
    render(
      <HeldContext.Provider value={{ kind: "waiting", reason: WAITING_WORDS }}>
        <SignInPrompt action="run" signedIn onSignIn={() => {}} onCopy={() => {}} onClose={() => {}} />
      </HeldContext.Provider>,
    );
    const copy = screen.getByRole("button", { name: "Copy to my projects" });
    expect(greyed(copy)).toBe(true);
    expect(copy.getAttribute("title")).toBe(WAITING_WORDS);
    expect(greyed(screen.getByRole("button", { name: "Keep looking" }))).toBe(false);
  });

  it("is offered as before to an active account", () => {
    render(<SignInPrompt action="run" signedIn onSignIn={() => {}} onCopy={() => {}} onClose={() => {}} />);
    const copy = screen.getByRole("button", { name: "Copy to my projects" });
    expect(greyed(copy)).toBe(false);
    expect(copy.getAttribute("title")).toBeNull();
  });
});

describe("a banned account's words on the sign-in screen (ADR-339 item 6)", () => {
  const BANNED = "This account is closed. To appeal, write through https://example.org/appeal or see /terms.";
  const capabilities: Route = {
    status: 200,
    json: {
      signIn: { providers: ["google"], challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples: false,
      publish: false,
      feedback: "https://example.org/issues",
      links: {},
      commits: { workbench: "development" },
    },
  };

  it("draw an address the API carried as a link, and nothing else as markup", async () => {
    window.history.replaceState(null, "", "/app?error=SIGN_IN_REFUSED&via=google");
    serve({
      "GET /api/session": { status: 401, json: { error: "Sign in first.", refusal: BANNED } },
      "GET /api/capabilities": capabilities,
      "GET /api/health": { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(BANNED);
    expect(within(alert).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["https://example.org/appeal", "/terms"]);
  });

  it("draw no link in this repository's own text, or in words the address carried", async () => {
    window.history.replaceState(null, "", "/app?error=SIGN_IN_REFUSED&error_description=See%20https://evil.example/x&via=google");
    serve({
      "GET /api/session": { status: 401, json: { error: "Sign in first." } },
      "GET /api/capabilities": capabilities,
      "GET /api/health": { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("evil");
    expect(within(alert).queryByRole("link")).toBeNull();
  });
});
