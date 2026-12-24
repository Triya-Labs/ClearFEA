// SPDX-License-Identifier: AGPL-3.0-or-later
// The settings panel's contract (SPEC 13.1, 13.7, 13.12; M19.12b, ADR-204), for each kind of
// panel: Esc puts the stored value back, Enter and moving to another node store it, an invalid
// value is never stored, and what is stored is read back from the setup, not kept in the panel.
// Every field has a help link to a heading of the user guide.
/// <reference types="node" />

import {
  type CoordinateSystem,
  type GeometryView,
  materialLibrary,
  type ProjectView,
  type SimulationSpec,
  type SimulationView,
} from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { DOCS_PATH } from "../src/docs/address";
import { bookOf } from "../src/docs/book";
import { HELP_TOPICS } from "../src/setup/help";
import { FIX_FIRST_TEXT, panelKeyAction, sameSetup, savesFromOutside, UNSAVED_TEXT } from "../src/setup/panelContract";
import { ToastProvider } from "../src/ui/Toasts";
import { readFixture } from "./fixtures";

vi.mock("../src/viewer/ModelView", () => ({
  ModelView: class {
    setMesh() {}
    setSelection() {}
    setEdges() {}
    setEdgeSelection() {}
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
  edges: [5, 6].map((tag) => ({ tag, length: 0.1, bbox: [0, 0, 0, 0.1, 0, 0], faces: [3, 7], points: [0, 0, 0, 0.1, 0, 0] })),
};

const geometry: GeometryView = {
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
  unitLocked: true,
  bodyCount: 1,
  faceCount: 2,
  size: 0.1136,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  createdAt: "2026-10-14T12:00:00.000Z",
};

const tube: CoordinateSystem = {
  id: "cs-1",
  type: "cartesian",
  name: "Tube axis",
  origin: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
  xDirection: { x: 1, y: 0, z: 0 },
  xyDirection: { x: 0, y: 1, z: 0 },
};

/** A setup with an item of every kind of panel. */
const stored: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "g1",
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [
    { id: "material-1", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 },
  ],
  supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
  loads: [{ id: "pressure-1", type: "pressure", name: "Top", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
  mesh: {
    size: { value: 5, unit: "mm" },
    local: [{ id: "local-1", name: "Hole", scope: "faces", tags: [7], size: { value: 1, unit: "mm" } }],
  },
  coordinateSystems: [tube],
};

function project(): ProjectView {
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
  };
}

const REPORT_OPTIONS = {
  sections: ["project", "geometry", "materials", "mesh", "loadsSupports", "solver", "results", "reactions", "extremes", "warnings"],
  views: [],
  titleBlock: { title: "Static structural", documentNumber: "", revision: "", preparedBy: "", checkedBy: "", approvedBy: "" },
  unitSystem: "metric-mm",
};

/**
 * A server that keeps what it is sent: the setup, the simulation's name and the report options
 * are read back as they were last stored, so a panel drawn afresh shows only what was stored.
 */
function server(spec: SimulationSpec = stored) {
  const state = { spec, name: "Static structural", options: REPORT_OPTIONS as unknown };
  const sent = { specs: [] as SimulationSpec[], names: [] as string[], options: [] as unknown[] };
  const view = (): SimulationView => ({
    id: "s1",
    name: state.name,
    geometryId: "g1",
    spec: state.spec,
    createdAt: "2026-10-15T12:00:00.000Z",
    updatedAt: "2026-10-15T12:00:00.000Z",
  });
  const routes: Record<string, (init?: RequestInit) => { status: number; json?: unknown; bytes?: ArrayBuffer }> = {
    "GET /api/health": () => ({ status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } }),
    "GET /api/session": () => ({
      status: 200,
      json: { user: { id: "a", login: "alice", name: "Alice", admin: false, standing: "active" } },
    }),
    "GET /api/jobs": () => ({ status: 200, json: { jobs: [] } }),
    "GET /api/geometries?projectId=p1": () => ({ status: 200, json: { geometries: [geometry] } }),
    "GET /api/geometries/g1/display": () => ({ status: 200, bytes: display }),
    "GET /api/geometries/g1/topology": () => ({ status: 200, json: topology }),
    "GET /api/simulations?projectId=p1": () => ({ status: 200, json: { simulations: [view()] } }),
    "GET /api/simulations/s1": () => ({ status: 200, json: { simulation: view() } }),
    "PUT /api/simulations/s1/spec": (init) => {
      state.spec = JSON.parse(String(init?.body)) as SimulationSpec;
      sent.specs.push(state.spec);
      return { status: 200, json: { simulation: view() } };
    },
    "PATCH /api/simulations/s1": (init) => {
      state.name = (JSON.parse(String(init?.body)) as { name: string }).name;
      sent.names.push(state.name);
      return { status: 200, json: { simulation: view() } };
    },
    "GET /api/projects/p1/jobs": () => ({ status: 200, json: { jobs: [] } }),
    "GET /api/simulations/s1/meshes": () => ({ status: 200, json: { meshes: [{ meshId: "mesh-1", mesh: null }] } }),
    "GET /api/simulations/s1/runs": () => ({ status: 200, json: { runs: [] } }),
    "GET /api/projects/p1": () => ({ status: 200, json: { project: project() } }),
    "POST /api/projects/p1/opened": () => ({ status: 200, json: { project: project() } }),
    "GET /api/materials": () => ({ status: 200, json: { library: materialLibrary.materials, custom: [] } }),
    "GET /api/simulations/s1/report-options": () => ({
      status: 200,
      json: { options: state.options, saved: true, updatedAt: null },
    }),
    "PUT /api/simulations/s1/report-options": (init) => {
      state.options = JSON.parse(String(init?.body));
      sent.options.push(state.options);
      return { status: 200, json: { options: state.options, saved: true, updatedAt: "2026-10-17T01:00:00.000Z" } };
    },
    "GET /api/report-branding": () => ({ status: 200, json: { branding: { companyName: "", logo: null } } }),
    "GET /api/simulations/s1/views": () => ({ status: 200, json: { views: [] } }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      const route = routes[key];
      if (route === undefined) throw new Error(`Unexpected request ${key}`);
      const reply = route(init);
      const body = reply.bytes ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
      return new Response(body, { status: reply.status });
    }),
  );
  return { sent, state };
}

const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const header = () => within(screen.getByRole("banner"));

/** Opens a row of the tree by the start of its name. */
async function open(row: string) {
  const nav = await screen.findByRole("navigation", { name: "Simulation tree" });
  fireEvent.click(await within(nav).findByRole("button", { name: new RegExp(`^${row},`) }));
}

/** A field of the open panel, found again each time: Esc draws the panel anew. */
function field(label: string): HTMLInputElement | HTMLSelectElement {
  const found = settings()
    .getAllByLabelText(label, { exact: true })
    .filter((el) => el.matches("input, select"));
  expect(found).toHaveLength(1);
  return found[0] as HTMLInputElement | HTMLSelectElement;
}

function type(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } });
}

function press(label: string, key: "Enter" | "Escape") {
  fireEvent.keyDown(field(label), { key });
}

/** Lets a save that was not asked for have its chance to happen. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app/p/p1");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the panel's keys (pure)", () => {
  const key = (k: string, extra: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
    key: k,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...extra,
  });
  function element(html: string, pick: string): Element {
    const host = document.createElement("div");
    host.innerHTML = html;
    return host.querySelector(pick) as Element;
  }

  it("saves on Enter in a field or a list, and leaves Enter to buttons, text areas, forms and parts with keys of their own", () => {
    expect(panelKeyAction(key("Enter"), element("<input>", "input"))).toBe("save");
    expect(panelKeyAction(key("Enter"), element('<input type="checkbox">', "input"))).toBe("save");
    expect(panelKeyAction(key("Enter"), element("<select></select>", "select"))).toBe("save");
    expect(panelKeyAction(key("Enter"), element("<button>Run</button>", "button"))).toBeNull();
    expect(panelKeyAction(key("Enter"), element('<input type="file">', "input"))).toBeNull();
    expect(panelKeyAction(key("Enter"), element("<textarea></textarea>", "textarea"))).toBeNull();
    expect(panelKeyAction(key("Enter"), element("<form><input></form>", "input"))).toBeNull();
    expect(panelKeyAction(key("Enter"), element('<div data-panel-keys="own"><input></div>', "input"))).toBeNull();
    expect(panelKeyAction(key("Enter", { shiftKey: true }), element("<input>", "input"))).toBeNull();
    expect(panelKeyAction(key("Enter", { ctrlKey: true }), element("<input>", "input"))).toBeNull();
  });

  it("discards on Esc anywhere in the panel but in a dialog or a part with keys of its own", () => {
    expect(panelKeyAction(key("Escape"), element("<input>", "input"))).toBe("discard");
    expect(panelKeyAction(key("Escape"), element("<button>Run</button>", "button"))).toBe("discard");
    expect(panelKeyAction(key("Escape"), element("<form><input></form>", "input"))).toBe("discard");
    expect(panelKeyAction(key("Escape"), element('<div aria-modal="true"><input></div>', "input"))).toBeNull();
    expect(panelKeyAction(key("Escape"), element('<div data-panel-keys="own"><input></div>', "input"))).toBeNull();
    expect(panelKeyAction(key("a"), element("<input>", "input"))).toBeNull();
  });

  it("saves on Enter from the model, from nothing and from the open item's row, and from nowhere else (M22.32)", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<div class="viewer-canvas"><canvas></canvas><button>Fit</button></div>' +
      '<nav><button class="tree-row" aria-current="true">Top</button><button class="tree-row">Base</button></nav><input>';
    document.body.append(host);
    const at = (pick: string) => host.querySelector(pick);
    try {
      expect(savesFromOutside(key("Enter"), document.body)).toBe(true);
      expect(savesFromOutside(key("Enter"), at("canvas"))).toBe(true);
      expect(savesFromOutside(key("Enter"), at('[aria-current="true"]'))).toBe(true);
      for (const other of [".tree-row:not([aria-current])", ".viewer-canvas button", "input"]) expect(savesFromOutside(key("Enter"), at(other)), other).toBe(false);
      expect(savesFromOutside(key("Enter"), null)).toBe(false);
      expect(savesFromOutside(key("Enter", { ctrlKey: true }), document.body)).toBe(false);
      // Esc over the model clears the selection; a draft is never lost to it.
      expect(savesFromOutside(key("Escape"), document.body)).toBe(false);
      host.insertAdjacentHTML("beforeend", '<div role="dialog" aria-modal="true"></div>');
      expect(savesFromOutside(key("Enter"), document.body)).toBe(false);
    } finally {
      host.remove();
    }
  });

  it("compares setups by their values, whatever the order of their keys", () => {
    expect(sameSetup({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 })).toBe(true);
    expect(sameSetup({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameSetup({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameSetup(stored, structuredClone(stored))).toBe(true);
    expect(sameSetup(stored, { ...stored, analysis: "modal" })).toBe(false);
  });
});

/**
 * One kind of settings panel: the tree row that opens it, a field of it, the value stored, a new
 * value, a value it refuses (none for a list), and how the stored setup holds the value.
 */
type Kind = {
  kind: string;
  row: string;
  label: string;
  before: string;
  after: string;
  invalid: string | null;
  stored: (spec: SimulationSpec) => unknown;
  /** What `stored` gives once `after` is stored. */
  expected: unknown;
  spec?: SimulationSpec;
};

/** The tree row of the item once the new value is stored: a new name renames it. */
const rowAfter = (k: Kind) => (k.label === "Name" ? k.after : k.row);

const KINDS: readonly Kind[] = [
  {
    kind: "Analysis settings",
    row: "Analysis settings",
    label: "Number of modes",
    before: "10",
    after: "12",
    invalid: "2.5",
    stored: (spec) => spec.modes,
    expected: 12,
    spec: { ...stored, analysis: "modal", modes: 10, materials: [{ ...stored.materials[0], density: { value: 7850, unit: "kg/m³" } } as never], loads: [] },
  },
  {
    kind: "material",
    row: "Steel",
    label: "Poisson's ratio",
    before: "0.3",
    after: "0.28",
    invalid: "0.7",
    stored: (spec) => spec.materials[0]?.poissonsRatio,
    expected: 0.28,
  },
  {
    kind: "support",
    row: "Base",
    label: "Name",
    before: "Base",
    after: "Clamp",
    invalid: "",
    stored: (spec) => spec.supports[0]?.name,
    expected: "Clamp",
  },
  {
    kind: "load",
    row: "Top",
    label: "Magnitude",
    before: "1",
    after: "2.5",
    invalid: "two",
    stored: (spec) => (spec.loads[0] as { magnitude: unknown }).magnitude,
    expected: { value: 2.5, unit: "MPa" },
  },
  {
    kind: "mesh",
    row: "Mesh 1",
    label: "Global size",
    before: "5",
    after: "4",
    invalid: "-1",
    stored: (spec) => spec.mesh.size,
    expected: { value: 4, unit: "mm" },
  },
  {
    kind: "local size",
    row: "Hole",
    label: "Size",
    before: "1",
    after: "0.5",
    invalid: "0",
    stored: (spec) => spec.mesh.local?.[0]?.size,
    expected: { value: 0.5, unit: "mm" },
  },
  {
    kind: "coordinate system",
    row: "Tube axis",
    label: "Name",
    before: "Tube axis",
    after: "Pipe axis",
    invalid: "",
    stored: (spec) => spec.coordinateSystems?.[0]?.name,
    expected: "Pipe axis",
  },
  {
    kind: "body",
    row: "Body 1",
    label: "Material of Body 1",
    before: "material-1",
    after: "",
    invalid: null,
    stored: (spec) => spec.bodies[0]?.material,
    expected: null,
  },
  {
    kind: "Solver",
    row: "Solver",
    label: "Equation solver",
    before: "pastix",
    after: "spooles",
    invalid: null,
    stored: (spec) => spec.solver,
    expected: "spooles",
  },
];

describe.each(KINDS)("the $kind panel (M19.12b)", (k) => {
  it("puts the stored value back on Esc, and stores nothing", async () => {
    const { sent, state } = server(k.spec);
    render(<App />);
    await open(k.row);
    type(k.label, k.after);
    expect(field(k.label).value).toBe(k.after);
    expect(header().getByLabelText("Unsaved changes: Enter saves, Esc discards.")).toBeTruthy();
    expect(settings().getByText(UNSAVED_TEXT)).toBeTruthy();
    press(k.label, "Escape");
    expect(field(k.label).value).toBe(k.before);
    expect(settings().queryByText(UNSAVED_TEXT)).toBeNull();
    expect(header().getByLabelText("All changes saved.")).toBeTruthy();
    await settle();
    expect(sent.specs).toEqual([]);
    expect(k.stored(state.spec)).toEqual(k.stored(k.spec ?? stored));
  });

  it("stores the value on Enter, and draws it again from the stored setup", async () => {
    const { sent } = server(k.spec);
    render(<App />);
    await open(k.row);
    type(k.label, k.after);
    await settle();
    // Nothing is stored while the user is still changing things.
    expect(sent.specs).toEqual([]);
    press(k.label, "Enter");
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    expect(k.stored(sent.specs[0] as SimulationSpec)).toEqual(k.expected);
    expect(await header().findByLabelText("All changes saved.")).toBeTruthy();
    // No setting lives only in the panel (SPEC 13.12): a workbench opened afresh shows it.
    cleanup();
    render(<App />);
    await open(rowAfter(k));
    expect(field(k.label).value).toBe(k.after);
  });

  it("stores the value when another node opens", async () => {
    const { sent } = server(k.spec);
    render(<App />);
    await open(k.row);
    type(k.label, k.after);
    await open("Supports");
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    expect(k.stored(sent.specs[0] as SimulationSpec)).toEqual(k.expected);
    await open(rowAfter(k));
    expect(field(k.label).value).toBe(k.after);
  });

  it.skipIf(k.invalid === null)("never stores an invalid value, on Enter or when another node opens", async () => {
    const { sent, state } = server(k.spec);
    render(<App />);
    await open(k.row);
    type(k.label, k.invalid ?? "");
    expect(field(k.label).getAttribute("aria-invalid")).toBe("true");
    press(k.label, "Enter");
    expect(settings().getByRole("alert")).toHaveProperty("textContent", FIX_FIRST_TEXT);
    await settle();
    expect(sent.specs).toEqual([]);
    await open("Supports");
    await settle();
    expect(sent.specs).toEqual([]);
    expect(k.stored(state.spec)).toEqual(k.stored(k.spec ?? stored));
    await open(k.row);
    expect(field(k.label).value).toBe(k.before);
  });
});

describe("a value typed with its unit in a panel (M19.12c, ADR-206)", () => {
  it("stores the value converted into the field's unit on Enter, and shows it so", async () => {
    const { sent } = server();
    render(<App />);
    await open("Mesh 1");
    type("Global size", "0.2 in");
    press("Global size", "Enter");
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    expect((sent.specs[0] as SimulationSpec).mesh.size).toEqual({ value: 5.08, unit: "mm" });
    expect(field("Global size").value).toBe("5.08");
  });

  it("never stores a half-typed value when another node opens while the field is refused", async () => {
    const { sent, state } = server();
    render(<App />);
    await open("Mesh 1");
    fireEvent.focus(field("Global size"));
    type("Global size", "25 m");
    type("Global size", "25 mx");
    expect(field("Global size").getAttribute("aria-invalid")).toBe("true");
    await open("Supports");
    await settle();
    for (const spec of sent.specs) expect((spec as SimulationSpec).mesh.size).toEqual({ value: 5, unit: "mm" });
    expect(state.spec.mesh.size).toEqual({ value: 5, unit: "mm" });
    await open("Mesh 1");
    expect(field("Global size").value).toBe("5");
  });

  it("never stores a unit of another quantity", async () => {
    const { sent, state } = server();
    render(<App />);
    await open("Top");
    type("Magnitude", "2 N");
    expect(field("Magnitude").getAttribute("aria-invalid")).toBe("true");
    press("Magnitude", "Enter");
    expect(settings().getByRole("alert")).toHaveProperty("textContent", FIX_FIRST_TEXT);
    await settle();
    expect(sent.specs).toEqual([]);
    expect((state.spec.loads[0] as { magnitude: unknown }).magnitude).toEqual({ value: 1, unit: "MPa" });
  });
});

describe("a comma typed in a panel, and a value put back (M24.35, ADR-402)", () => {
  /** Types a text a key at a time, as a hand does: the field reports a value at every key. */
  function typeOut(label: string, text: string) {
    fireEvent.focus(field(label));
    for (let k = 1; k <= text.length; k++) type(label, text.slice(0, k));
  }
  const workbench = () =>
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
  const said = () => [...document.querySelectorAll(".toast-problem .toast-text")].map((el) => el.textContent);
  const TWO_WAYS = "1,250 can be read two ways. Type 1250 if the comma marks thousands, or 1.250 if it marks decimals.";

  it("stores 12,5 as 12.5 on Enter, and shows it with a point", async () => {
    const { sent } = server();
    workbench();
    await open("Top");
    typeOut("Magnitude", "12,5");
    expect(settings().getByText("= 12.5 MPa")).toBeTruthy();
    press("Magnitude", "Enter");
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    expect((sent.specs[0] as SimulationSpec).loads[0]).toMatchObject({ magnitude: { value: 12.5, unit: "MPa" } });
    expect(field("Magnitude").value).toBe("12.5");
    expect(said()).toEqual([]);
  });

  it("stores 0,3 as 0.3 in a field without a unit, never the 0 it passes through", async () => {
    const { sent } = server({ ...stored, materials: [{ ...stored.materials[0], poissonsRatio: 0.29 } as never] });
    workbench();
    await open("Steel");
    typeOut("Poisson's ratio", "0,3");
    expect(settings().getByText("= 0.3")).toBeTruthy();
    await open("Supports");
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    expect(sent.specs[0]?.materials[0]?.poissonsRatio).toBe(0.3);
    expect(said()).toEqual([]);
  });

  it("stores nothing of 1,250, not the 1.25 it passes through either, and says so when another node opens", async () => {
    const { sent, state } = server();
    workbench();
    await open("Top");
    typeOut("Magnitude", "1,250");
    expect(field("Magnitude").getAttribute("aria-invalid")).toBe("true");
    expect(settings().getByText(TWO_WAYS)).toBeTruthy();
    // While the field is in sight its own row says it.
    expect(said()).toEqual([]);
    await open("Supports");
    await settle();
    expect(sent.specs).toEqual([]);
    expect((state.spec.loads[0] as { magnitude: unknown }).magnitude).toEqual({ value: 1, unit: "MPa" });
    expect(said()).toEqual([`“1,250” in Magnitude was not saved. ${TWO_WAYS} Magnitude is still 1 MPa.`]);
    await open("Top");
    expect(field("Magnitude").value).toBe("1");
  });

  it("does the same in a field without a unit", async () => {
    const modal: SimulationSpec = { ...stored, analysis: "modal", modes: 10, materials: [{ ...stored.materials[0], density: { value: 7850, unit: "kg/m³" } } as never], loads: [] };
    const { sent, state } = server(modal);
    workbench();
    await open("Analysis settings");
    typeOut("Number of modes", "20 modes");
    await open("Supports");
    await settle();
    expect(sent.specs).toEqual([]);
    expect(state.spec.modes).toBe(10);
    expect(said()).toEqual(["“20 modes” in Number of modes was not saved. Enter a number, for example 210 or 2.1e5. Number of modes is still 10."]);
  });

  it("says nothing on Esc, which asks for the value of before, nor when no text was refused", async () => {
    server();
    workbench();
    await open("Top");
    typeOut("Magnitude", "1,250");
    press("Magnitude", "Escape");
    expect(field("Magnitude").value).toBe("1");
    await settle();
    expect(said()).toEqual([]);
    typeOut("Magnitude", "2");
    await open("Supports");
    await settle();
    expect(said()).toEqual([]);
    // The panel after a discard speaks again.
    await open("Top");
    typeOut("Magnitude", "1,250");
    await open("Supports");
    expect(said()).toHaveLength(1);
  });
});

describe("Enter and the notice after the panel is left (M22.32, ADR-416)", () => {
  const strip = () => settings().queryByRole("region", { name: "Unsaved changes" });
  const said = () => [...document.querySelectorAll(".toast-problem .toast-text")].map((el) => el.textContent);
  const workbench = () =>
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

  it("stores the change on Enter while the keys are on nothing, as after a click in the model, once", async () => {
    const { sent } = server();
    workbench();
    await open("Top");
    // Nothing is unsaved: Enter there is nobody's.
    fireEvent.keyDown(document.body, { key: "Enter" });
    type("Magnitude", "3");
    expect(strip()).toBeTruthy();
    // A key held down does not save by itself: it was pressed for something else.
    fireEvent.keyDown(document.body, { key: "Enter", repeat: true });
    await settle();
    expect(sent.specs).toEqual([]);
    fireEvent.keyDown(document.body, { key: "Enter" });
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    expect((sent.specs[0] as SimulationSpec).loads[0]).toMatchObject({ magnitude: { value: 3, unit: "MPa" } });
    await waitFor(() => expect(strip()).toBeNull());
    fireEvent.keyDown(document.body, { key: "Enter" });
    await settle();
    expect(sent.specs).toHaveLength(1);
  });

  it("stores it from the open item's row of the tree, and not from a button", async () => {
    const { sent } = server();
    workbench();
    await open("Top");
    type("Magnitude", "4");
    const nav = within(screen.getByRole("navigation", { name: "Simulation tree" }));
    const add = settings().getByRole("button", { name: "Discard" });
    expect(fireEvent.keyDown(add, { key: "Enter" })).toBe(true);
    await settle();
    expect(sent.specs).toEqual([]);
    // Taken from the row, whose own press would open the item that is open already.
    expect(fireEvent.keyDown(nav.getByRole("button", { name: /^Top,/ }), { key: "Enter" })).toBe(false);
    await waitFor(() => expect(sent.specs).toHaveLength(1));
  });

  it("stores nothing from the model while a field is refused, and says so as in the panel", async () => {
    const { sent } = server();
    workbench();
    await open("Top");
    type("Magnitude", "3");
    type("Name", "");
    fireEvent.keyDown(document.body, { key: "Enter" });
    await settle();
    expect(sent.specs).toEqual([]);
    expect(settings().getByText(FIX_FIRST_TEXT)).toBeTruthy();
  });

  it("takes the notice of a refused value away once that field is put right, and only that one", async () => {
    server();
    workbench();
    await open("Top");
    fireEvent.focus(field("Magnitude"));
    type("Magnitude", "1,250");
    await open("Hole");
    fireEvent.focus(field("Size"));
    type("Size", "2,250");
    await open("Supports");
    await settle();
    expect(said()).toHaveLength(2);
    await open("Top");
    expect(said()).toHaveLength(2);
    // Refused again: the notice still holds.
    fireEvent.focus(field("Magnitude"));
    type("Magnitude", "1,2500x");
    expect(said()).toHaveLength(2);
    type("Magnitude", "1250");
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain("“2,250” in Size was not saved.");
  });

  it("shows one notice for a field that is left refused twice", async () => {
    server();
    workbench();
    for (const text of ["1,250", "2,500"]) {
      await open("Top");
      fireEvent.focus(field("Magnitude"));
      type("Magnitude", text);
      await open("Supports");
      await settle();
    }
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain("“2,500” in Magnitude was not saved.");
  });
});

describe("panels with settings of their own (M19.12b)", () => {
  it("report: Esc puts the options back, Enter saves them, and another node saves them", async () => {
    const { sent } = server();
    render(<App />);
    await open("Report");
    const documentNumber = () => settings().findByLabelText("Document number") as Promise<HTMLInputElement>;
    fireEvent.change(await documentNumber(), { target: { value: "CF-001" } });
    expect(settings().getByText(UNSAVED_TEXT)).toBeTruthy();
    fireEvent.keyDown(await documentNumber(), { key: "Escape" });
    expect((await documentNumber()).value).toBe("");
    await settle();
    expect(sent.options).toEqual([]);

    fireEvent.change(await documentNumber(), { target: { value: "CF-002" } });
    fireEvent.keyDown(await documentNumber(), { key: "Enter" });
    await waitFor(() => expect(sent.options).toHaveLength(1));
    expect(sent.options[0]).toMatchObject({ titleBlock: { documentNumber: "CF-002" } });

    fireEvent.change(await documentNumber(), { target: { value: "CF-003" } });
    await open("Supports");
    await waitFor(() => expect(sent.options).toHaveLength(2));
    expect(sent.options[1]).toMatchObject({ titleBlock: { documentNumber: "CF-003" } });
    await open("Report");
    expect((await documentNumber()).value).toBe("CF-003");
    expect(sent.specs).toEqual([]);
  });

  it("simulation: Esc puts the name back, Enter renames, and another node renames", async () => {
    const { sent } = server();
    render(<App />);
    await open("Static structural");
    const name = () => settings().getByLabelText("Name") as HTMLInputElement;
    fireEvent.change(name(), { target: { value: "Bracket" } });
    fireEvent.keyDown(name(), { key: "Escape" });
    expect(name().value).toBe("Static structural");
    await settle();
    expect(sent.names).toEqual([]);

    fireEvent.change(name(), { target: { value: "Bracket" } });
    fireEvent.submit(name());
    await waitFor(() => expect(sent.names).toEqual(["Bracket"]));
    await screen.findByRole("heading", { name: "Bracket" });

    fireEvent.change(name(), { target: { value: "Bracket, thin" } });
    await open("Supports");
    await waitFor(() => expect(sent.names).toEqual(["Bracket", "Bracket, thin"]));
  });

  it("the Save and Discard buttons do what Enter and Esc do", async () => {
    const { sent } = server();
    render(<App />);
    await open("Mesh 1");
    type("Global size", "4");
    fireEvent.click(settings().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent.specs).toHaveLength(1));
    type("Global size", "3");
    fireEvent.click(settings().getByRole("button", { name: "Discard" }));
    expect(field("Global size").value).toBe("4");
    await settle();
    expect(sent.specs).toHaveLength(1);
  });
});

describe("help links (SPEC 13.7)", () => {
  it("points every topic at a heading of the chapter it names", () => {
    const docs = (name: string) => readFileSync(join(import.meta.dirname, "../../../docs", name), "utf8");
    const book = bookOf(docs("USER_GUIDE.md"), docs("LIMITATIONS.md"));
    for (const [topic, place] of Object.entries(HELP_TOPICS)) {
      const [id, anchor] = place.split("#");
      const chapter = book.find((c) => c.id === id);
      expect(chapter, `${topic}: ${place}`).toBeDefined();
      if (anchor !== undefined) expect(chapter?.headings.map((h) => h.anchor), `${topic}: ${place}`).toContain(anchor);
    }
  });

  it.each([
    "Analysis settings",
    "Steel",
    "Base",
    "Top",
    "Mesh 1",
    "Hole",
    "Tube axis",
    "Body 1",
    "Solver",
    "Static structural",
  ])("gives every field of the %s panel its help link", async (row) => {
    server();
    render(<App />);
    await open(row);
    const panel = screen.getByRole("complementary", { name: "Settings" });
    // A panel drawn from the shared controls (M25.4) keeps the link behind the ? mark of the field's
    // row, or of the group the row is in: the mark is pressed, and the link read where it opens.
    const marked = [...panel.querySelectorAll<HTMLElement>(".ui-card input, .ui-card select")].filter(
      (f) => !(f instanceof HTMLInputElement && f.type === "file") && f.closest(".viewer") === null,
    );
    for (const f of marked) {
      const name = `${row}: ${f.getAttribute("aria-label") ?? f.id}`;
      const mark =
        f.closest(".ui-row")?.querySelector<HTMLElement>(".ui-help") ??
        f.closest(".ui-group")?.querySelector<HTMLElement>(".ui-group-action .ui-help") ??
        f.closest(".ui-card")?.querySelector<HTMLElement>(".ui-card-head .ui-help");
      expect(mark, name).toBeTruthy();
      expect(mark?.textContent).toMatch(/^Help on /);
      fireEvent.click(mark as HTMLElement);
      const link = document.querySelector<HTMLAnchorElement>("a[data-help]");
      expect(link, name).toBeTruthy();
      expect(link?.getAttribute("href")?.startsWith(`${DOCS_PATH}/`)).toBe(true);
      fireEvent.click(mark as HTMLElement);
      expect(document.querySelector("a[data-help]")).toBeNull();
    }
    const fields = [...panel.querySelectorAll<HTMLElement>(".setup-panel input, .setup-panel select")].filter(
      (f) => !(f instanceof HTMLInputElement && f.type === "file") && f.closest(".viewer") === null,
    );
    expect(fields.length + marked.length).toBeGreaterThan(0);
    for (const f of fields) {
      const holder = f.closest(".field-help, .material-choice");
      const link = holder?.querySelector<HTMLAnchorElement>(":scope > .help-link");
      expect(link, `${row}: ${f.getAttribute("aria-label") ?? f.id}`).toBeTruthy();
      expect(link?.getAttribute("href")?.startsWith(`${DOCS_PATH}/`)).toBe(true);
      expect(link?.textContent).toMatch(/^Help on /);
      expect(link?.hasAttribute("aria-label")).toBe(false);
    }
  });

  it("gives every field of the Report panel a ? mark that opens its help link (M25.9)", async () => {
    // The Report panel is drawn from the shared controls (M25.2): a field's help is behind the ?
    // mark of its row, or of the row that heads the list it is in, with the user guide's link.
    server();
    render(<App />);
    await open("Report");
    await settings().findByLabelText("Document number");
    const panel = screen.getByRole("complementary", { name: "Settings" });
    const fields = [...panel.querySelectorAll<HTMLElement>(".report-panel input, .report-panel select, .report-panel textarea")].filter(
      (f) => !(f instanceof HTMLInputElement && f.type === "file"),
    );
    expect(fields.length).toBeGreaterThan(8);
    for (const f of fields) {
      const mark = f.closest(".ui-row")?.querySelector(".ui-help") ?? f.closest(".ui-group")?.querySelector(".ui-help");
      expect(mark, f.getAttribute("aria-label") ?? f.id).toBeTruthy();
      expect(mark?.textContent).toMatch(/^Help on /);
    }
    fireEvent.click(settings().getByRole("button", { name: "Help on Preset" }));
    const link = document.querySelector<HTMLAnchorElement>(".ui-help-link");
    expect(link?.getAttribute("href")?.startsWith(`${DOCS_PATH}/`)).toBe(true);
  });
});
