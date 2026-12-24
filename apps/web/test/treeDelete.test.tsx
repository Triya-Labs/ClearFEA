// SPDX-License-Identifier: AGPL-3.0-or-later
// Deleting from the tree (M22.18, ADR-397): what a right click offers on each kind of row and what
// it gives as the reason where nothing can be deleted now; the menu at the pointer and at the row
// for the keyboard; the browser's own menu shut everywhere; and, in the whole app, an item of the
// setup, a generated mesh, a mesh with its settings and a run deleted, refused and left alone.
// Suppress body on a body's row (M22.36, ADR-421): offered there, and its step opened on the body.
import {
  emptySimulationSpec,
  type GeometryView,
  type MeshView,
  namedMeshes,
  type ProjectView,
  type RunView,
  type SimulationSpec,
  type SimulationView,
  type SolveResult,
  type Topology,
} from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { type EndedRun, noticesKey, readNotices } from "../src/jobs/runNotices";
import { turnOffBrowserMenu } from "../src/layout/browserMenu";
import { SimulationTree } from "../src/layout/SimulationTree";
import { questionOf } from "../src/layout/TreeDelete";
import { LAST_BODY, MESH_IN_HAND, NO_MESH_YET, RUN_IN_HAND, treeCommands } from "../src/layout/treeMenu";
import { addControl, type MeshControlAdd } from "../src/setup/meshControls";
import {
  addCoordinateSystem,
  addFixedSupport,
  addLoad,
  addLoadCase,
  addLocalSize,
  addMaterial,
  addNamedMesh,
  addSelection,
  setupStatus,
  updateLoad,
} from "../src/setup/spec";
import { ToastProvider } from "../src/ui/Toasts";
import { readFixture } from "./fixtures";
import { twoFacesFields } from "./resultFiles";

// jsdom has no WebGL: a stand-in scene that takes every call.
vi.mock("../src/viewer/ModelView", () => ({
  ModelView: class {
    constructor() {
      const known: Record<string, unknown> = {
        cameraView: () => ({ position: [1, 1, 1], target: [0, 0, 0] }),
        onCamera: () => () => {},
        cancelBox: () => false,
      };
      // biome-ignore lint/correctness/noConstructorReturn: the stand-in answers whatever the viewer calls.
      return new Proxy(this, { get: (_target, name) => known[String(name)] ?? (() => undefined) });
    }
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const T0 = "2026-12-10T12:00:00.000Z";
const solidTopology = {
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
} as unknown as Topology;

/** A setup with one of each thing that can be deleted. */
function everything(): { spec: SimulationSpec; ids: Record<string, string> } {
  const ids: Record<string, string> = {};
  let spec = emptySimulationSpec("u-g1", solidTopology);
  const add = (name: string, made: { spec: SimulationSpec; id: string }) => {
    spec = made.spec;
    ids[name] = made.id;
  };
  add("material", addMaterial(spec));
  add("support", addFixedSupport(spec, [3]));
  add("force", addLoad(spec, "force", [7]));
  add("local", addLocalSize(spec, "faces", [7]));
  for (const kind of ["divisions", "sphere", "box", "gap", "method"] satisfies MeshControlAdd[]) {
    add(kind, addControl(spec, kind, { bodies: [1] }));
  }
  add("system", addCoordinateSystem(spec, "mm"));
  add("selection", addSelection(spec, "faces", [3]));
  return { spec, ids };
}

const meshView = (over: Partial<MeshView> = {}): MeshView =>
  ({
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
    ...over,
  }) as MeshView;

const about = (over: Partial<Parameters<typeof treeCommands>[1]> = {}) => ({
  spec: null,
  runs: [],
  meshes: new Map<string, MeshView>(),
  requesting: null,
  held: null,
  ...over,
});
const offered = (id: string, over: Partial<Parameters<typeof treeCommands>[1]>) => treeCommands(id, about(over)).map((c) => [c.label, c.reason]);

describe("what a right click offers on a row (M22.18)", () => {
  it("is the panel's own Delete, for every item of the setup", () => {
    const { spec, ids } = everything();
    const label = (name: string) => offered(ids[name] ?? "", { spec });
    expect(label("material")).toEqual([["Delete material", null]]);
    expect(label("support")).toEqual([["Delete support", null]]);
    expect(label("force")).toEqual([["Delete force", null]]);
    expect(label("local")).toEqual([["Delete local size", null]]);
    expect(label("divisions")).toEqual([["Delete edge divisions", null]]);
    expect(label("sphere")).toEqual([["Delete sphere", null]]);
    expect(label("box")).toEqual([["Delete box", null]]);
    expect(label("gap")).toEqual([["Delete gap refinement", null]]);
    expect(label("method")).toEqual([["Delete mesh method", null]]);
    expect(label("system")).toEqual([["Delete coordinate system", null]]);
    expect(label("selection")).toEqual([["Delete saved selection", null]]);
    // Each takes its own item out, and nothing else.
    for (const [name, id] of Object.entries(ids)) {
      const [command] = treeCommands(id, about({ spec }));
      if (command?.action.kind !== "setup") throw new Error(`${name} is not an item of the setup.`);
      const left = command.action.without(spec);
      expect(treeCommands(id, about({ spec: left })), name).toEqual([]);
      for (const [other, otherId] of Object.entries(ids)) {
        if (other !== name) expect(treeCommands(otherId, about({ spec: left })), `${other} after ${name}`).toHaveLength(1);
      }
    }
  });

  it("is nothing on a group, a suppressed body, the geometry and a row that is not there", () => {
    const { spec } = everything();
    for (const id of ["analysis", "bodies", "bodies:list", "bodies:suppressed", "suppressed:x:1", "coordinates", "selections", "meshes", "materials", "supports", "loads", "loadCases", "control", "outputs", "runs", "report", "geometry", "u-g1", "nothing"]) {
      expect(treeCommands(id, about({ spec })), id).toEqual([]);
    }
    expect(treeCommands("material-1", about())).toEqual([]);
  });

  it("is Suppress body on a body, with the reason on the only one (M22.36)", () => {
    const one = everything().spec;
    expect(offered("body:1", { spec: one })).toEqual([["Suppress body", LAST_BODY]]);
    const two = { ...one, bodies: [...one.bodies, { tag: 2, material: null }] };
    expect(offered("body:2", { spec: two })).toEqual([["Suppress body", null]]);
    expect(treeCommands("body:2", about({ spec: two }))[0]?.action).toEqual({ kind: "suppress", body: 2 });
    expect(offered("body:2", { spec: two, held: "Reading only." })).toEqual([["Suppress body", "Reading only."]]);
    // A body the setup does not hold, as one suppressed already.
    expect(offered("body:3", { spec: two })).toEqual([]);
  });

  it("is every load case and combination, once there are any", () => {
    const { spec } = addLoadCase(everything().spec);
    expect(offered("loadCases", { spec })).toEqual([["Delete every load case and combination", null]]);
  });

  it("keeps a coordinate system that items are given in, and names them as its panel does", () => {
    const { spec, ids } = everything();
    const load = spec.loads[0];
    if (load?.type !== "force") throw new Error("No force.");
    const used = updateLoad(spec, { ...load, coordinateSystem: ids.system });
    expect(offered(ids.system ?? "", { spec: used })).toEqual([
      ["Delete coordinate system", "Used by Force 1. Set their axes to global or another system to delete it."],
    ]);
  });

  it("is a mesh's generated mesh, and the mesh with its settings where another is left", () => {
    const { spec } = everything();
    const id = namedMeshes(spec)[0]?.id ?? "";
    expect(offered(id, { spec })).toEqual([["Delete generated mesh", NO_MESH_YET]]);
    const has = (over: Partial<MeshView>) => new Map([[id, meshView(over)]]);
    expect(offered(id, { spec, meshes: has({}) })).toEqual([["Delete generated mesh", null]]);
    expect(offered(id, { spec, meshes: has({ status: "failed" }) })).toEqual([["Delete failed mesh", null]]);
    expect(offered(id, { spec, meshes: has({ status: "cancelled" }) })).toEqual([["Delete cancelled mesh", null]]);
    const two = addNamedMesh(spec);
    expect(offered(id, { spec: two.spec, meshes: has({}) })).toEqual([["Delete generated mesh", null], ["Delete mesh and its settings", null]]);
    expect(offered(two.id, { spec: two.spec, meshes: has({}) })).toEqual([["Delete generated mesh", NO_MESH_YET], ["Delete mesh and its settings", null]]);
    // While it is asked for or made, neither.
    for (const over of [{ meshes: has({ status: "meshing" }) }, { requesting: id }]) {
      expect(offered(id, { spec: two.spec, ...over })).toEqual([["Delete generated mesh", MESH_IN_HAND], ["Delete mesh and its settings", MESH_IN_HAND]]);
    }
  });

  it("is a run that has ended, and the reason while it solves", () => {
    const run = (status: RunView["status"]) => [{ id: "u-r1", number: 1, status } as RunView];
    for (const status of ["succeeded", "failed", "stopped", "cancelled"] as const) {
      expect(offered("u-r1", { runs: run(status) }), status).toEqual([["Delete run", null]]);
    }
    expect(offered("u-r1", { runs: run("solving") })).toEqual([["Delete run", RUN_IN_HAND]]);
  });

  it("is greyed throughout for an account held to reading, with the account's own words", () => {
    const { spec, ids } = everything();
    expect(offered(ids.force ?? "", { spec, held: "Reading only." })).toEqual([["Delete force", "Reading only."]]);
    expect(offered("u-r1", { runs: [{ id: "u-r1", status: "solving" } as RunView], held: "Reading only." })).toEqual([["Delete run", "Reading only."]]);
  });
});

describe("the question before a deletion that cannot be undone", () => {
  const named = { id: "mesh-1", name: "Fine", size: { value: 5, unit: "mm" as const }, local: [] };
  const run = (id: string, meshId = "u-m1") => ({ id, number: 2, meshId }) as RunView;

  it("says of a run what goes, what stays and that its time stays counted", () => {
    const asked = questionOf({ kind: "run", run: run("u-r1") }, []);
    expect(asked.title).toBe("Delete Run 2?");
    expect(asked.note).toBe("Its results, its files and its report are deleted. This cannot be undone.");
    expect(asked.lines).toEqual([
      "A link that shares the run stops working.",
      "The setup and its meshes stay, and so do the other runs, with their numbers.",
      "The solver time the run used stays counted.",
    ]);
  });

  it("says of a mesh whether its settings go, and what the runs solved on it keep", () => {
    const mesh = meshView();
    const ask = (over: object, runs: RunView[]) => questionOf({ kind: "mesh", named, mesh, settings: false, ...over }, runs);
    expect(ask({}, [])).toEqual({
      title: "Delete the generated mesh of Fine?",
      note: "Its settings stay, so it can be generated again. This cannot be undone.",
      lines: ["The solver time the mesh used stays counted."],
      button: "Delete mesh",
    });
    expect(ask({}, [run("a"), run("b", "u-m2")]).lines[0]).toBe("The run solved on it keeps its results.");
    expect(ask({}, [run("a"), run("b")]).lines[0]).toBe("The 2 runs solved on it keep their results.");
    expect(ask({ settings: true }, []).title).toBe("Delete Fine and its settings?");
    expect(ask({ mesh: meshView({ status: "failed" }) }, [])).toMatchObject({ title: "Delete the failed mesh of Fine?", lines: [] });
    expect(ask({ mesh: meshView({ status: "cancelled" }) }, [])).toMatchObject({
      title: "Delete the cancelled mesh of Fine?",
      lines: ["The solver time the mesh used stays counted."],
    });
  });
});

describe("the browser's own menu (M22.18)", () => {
  /** Sends a right click at an element; true when the browser would open its menu. */
  const browserMenu = (at: Element, over: Record<string, unknown> = {}) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    for (const [name, value] of Object.entries(over)) Object.defineProperty(event, name, { value });
    return at.dispatchEvent(event);
  };

  it("opens nowhere, a text field and a link and what stops the event included, until it is let", () => {
    render(
      <div>
        <p>Words</p>
        <input aria-label="Name" />
        <a href="/app/docs">Docs</a>
        <button type="button" onContextMenu={(event) => event.stopPropagation()}>
          Stops it
        </button>
      </div>,
    );
    const all = () => [screen.getByText("Words"), screen.getByLabelText("Name"), screen.getByText("Docs"), screen.getByText("Stops it"), document.body];
    for (const at of all()) expect(browserMenu(at), at.outerHTML).toBe(true);
    const letIt = turnOffBrowserMenu(window);
    for (const at of all()) expect(browserMenu(at), at.outerHTML).toBe(false);
    expect(browserMenu(document.body, { pointerType: "mouse" })).toBe(false);
    letIt();
    for (const at of all()) expect(browserMenu(at), at.outerHTML).toBe(true);
  });

  it("leaves a long press on a touch screen to the device", () => {
    const letIt = turnOffBrowserMenu(window);
    expect(browserMenu(document.body, { pointerType: "touch" })).toBe(true);
    letIt();
  });
});

describe("the menu of a tree's row (M22.18)", () => {
  const spec = everything().spec;
  const draw = (menuOf?: Parameters<typeof SimulationTree>[0]["menuOf"]) =>
    render(
      <SimulationTree
        projectName="Plate"
        geometries={[]}
        geometry={null}
        simulations={[{ id: "u-s1", name: "Plate", geometryId: "u-g1" } as unknown as SimulationView]}
        openSimulationId="u-s1"
        setup={{ kind: "open", id: "u-s1", spec, topology: solidTopology, preparationId: null }}
        statuses={setupStatus(spec)}
        selected="simulation"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
        menuOf={menuOf}
      />,
    );
  const rowOf = (name: RegExp) => screen.getByRole("button", { name });

  it("opens at the pointer on the row clicked, which is marked until it closes, and opens no panel", () => {
    const deleted: string[] = [];
    draw((id) => [{ label: "Delete", onSelect: () => deleted.push(id) }]);
    const row = rowOf(/^Force 1/);
    fireEvent.contextMenu(row, { clientX: 120, clientY: 300 });
    const menu = screen.getByRole("menu", { name: "Force 1" });
    expect(menu.style.left).toBe("120px");
    expect(menu.style.top).toBe("300px");
    expect(row.dataset.menu).toBe("");
    expect(row.getAttribute("aria-current")).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(deleted).toEqual(["force-1"]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(row.dataset.menu).toBeUndefined();
  });

  it("opens under the row for the keyboard's menu key, whose click has no place", () => {
    draw(() => [{ label: "Delete", onSelect: () => {} }]);
    const row = rowOf(/^Force 1/);
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue({ left: 30, bottom: 220 } as DOMRect);
    fireEvent.contextMenu(row, { clientX: 0, clientY: 0 });
    const menu = screen.getByRole("menu", { name: "Force 1" });
    expect([menu.style.left, menu.style.top]).toEqual(["54px", "220px"]);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(document.activeElement).toBe(row);
  });

  it("opens nothing on a row that offers nothing", () => {
    draw(() => []);
    fireEvent.contextMenu(rowOf(/^Loads/), { clientX: 10, clientY: 10 });
    expect(screen.queryByRole("menu")).toBeNull();
    cleanup();
    draw();
    fireEvent.contextMenu(rowOf(/^Force 1/), { clientX: 10, clientY: 10 });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

/* ---- In the whole app ---- */

const display = readFixture("display-two-faces.bin");
const geometry = {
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
} as GeometryView;

const plate: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "u-g1",
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [{ id: "material-1", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 }],
  supports: [{ id: "fixed-1", type: "fixed", name: "Held end", faces: [3] }],
  loads: [{ id: "pressure-1", type: "pressure", name: "Pull", faces: [7], magnitude: { value: 1, unit: "MPa" } }],
  mesh: { size: { value: 5, unit: "mm" }, order: 2 },
  solver: "pastix",
};

const project: ProjectView = {
  id: "u-p1",
  name: "Plate",
  description: null,
  unitSystem: "metric-mm",
  folderId: null,
  deletedAt: null,
  lastOpenedAt: T0,
  thumbnailAt: T0,
  createdAt: T0,
  updatedAt: T0,
};

const result: SolveResult = {
  nodes: 7108,
  displacement: { max: { value: 1.2e-4, node: 17, position: [0.1, 0.05, 0.02] } },
  vonMises: { min: { value: 1.5e3, node: 3, position: [0, 0.05, 0] }, max: { value: 1.83e8, node: 40, position: [0, 0, 0] } },
  reactions: [{ supportId: "fixed-1", force: [-400, 0, 0] }],
  software: { calculix: "2.21" },
};

function solved(number: number, over: Partial<RunView> = {}): RunView {
  const createdAt = `2026-12-10T12:0${number}:00.000Z`;
  return {
    id: `u-r${number}`,
    simulationId: "u-s1",
    number,
    meshId: "u-m1",
    spec: plate,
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
    createdAt,
    finishedAt: createdAt,
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
    ...over,
  };
}

const alice = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };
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

type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer };

/** The plate cut into three bodies, for Suppress body, which names each by its fingerprint. */
const threeBodies = {
  ...solidTopology,
  bodies: [1, 2, 3].map((tag) => ({
    tag,
    name: ["Plate", "Bolt", "Nut"][tag - 1],
    faces: tag === 1 ? [3, 7] : [],
    volume: 0.0001 / tag,
    fingerprint: { type: "solid", size: 0.0001 / tag, centre: [0.01 * tag, 0, 0], neighbours: [] },
  })),
} as unknown as Topology;
const ofThree: SimulationSpec = { ...plate, bodies: [1, 2, 3].map((tag) => ({ tag, material: "material-1" })) };

/** A server that holds one project and changes it as the API does; `refuse` answers a deletion instead. */
function serveProject(start: { spec?: SimulationSpec; topology?: Topology; runs?: RunView[]; user?: object; refuse?: Record<string, Reply> } = {}) {
  const held = {
    spec: start.spec ?? plate,
    runs: start.runs ?? [solved(2), solved(1)],
    meshes: new Map<string, MeshView>([["mesh-1", meshView()]]),
  };
  const writes: string[] = [];
  const view = (): SimulationView => ({ id: "u-s1", name: "Static", geometryId: "u-g1", spec: held.spec, createdAt: T0, updatedAt: T0 });
  const answer = (method: string, path: string, body: string): Reply => {
    const key = `${method} ${path}`;
    const refused = start.refuse?.[key];
    if (refused !== undefined) return refused;
    const run = /^DELETE \/api\/runs\/([^/]+)$/.exec(key);
    if (run !== null) {
      held.runs = held.runs.filter((r) => r.id !== run[1]);
      return { status: 204 };
    }
    const mesh = /^DELETE \/api\/simulations\/u-s1\/meshes\/([^/]+)$/.exec(key);
    if (mesh !== null) return held.meshes.delete(mesh[1] ?? "") ? { status: 204 } : { status: 404, json: { error: "No mesh." } };
    if (/^GET \/api\/runs\/[^/]+\/surface$/.test(key) || /\/display$/.test(path)) return { status: 200, bytes: display };
    if (/^GET \/api\/runs\/[^/]+\/fields$/.test(key)) return { status: 200, bytes: twoFacesFields() };
    if (/^GET \/api\/runs\/[^/]+\/log\?/.test(key)) return { status: 200, json: { text: " Job finished\n", next: 1, more: false } };
    if (/^GET \/api\/runs\/[^/]+\/report$/.test(key)) return { status: 200, json: { report: null } };
    if (/^GET \/api\/runs\/[^/]+\/figures$/.test(key)) return { status: 200, json: { figures: [] } };
    if (/^GET \/api\/runs\/[^/]+\/share$/.test(key)) return { status: 200, json: { share: null } };
    switch (key) {
      case "GET /api/health":
        return { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } };
      case "GET /api/session":
        return { status: 200, json: { user: start.user ?? alice } };
      case "GET /api/profile":
        return { status: 200, json: { profile } };
      case "GET /api/projects/u-p1":
      case "POST /api/projects/u-p1/opened":
        return { status: 200, json: { project } };
      case "GET /api/projects/u-p1/jobs":
        return { status: 200, json: { jobs: [] } };
      case "GET /api/geometries?projectId=u-p1":
        return { status: 200, json: { geometries: [geometry] } };
      case "GET /api/geometries/u-g1":
        return { status: 200, json: { geometry } };
      case "GET /api/geometries/u-g1/topology":
        return { status: 200, json: start.topology ?? solidTopology };
      case "GET /api/simulations?projectId=u-p1":
        return { status: 200, json: { simulations: [view()] } };
      case "GET /api/simulations/u-s1":
        return { status: 200, json: { simulation: view() } };
      case "PUT /api/simulations/u-s1/spec":
        held.spec = JSON.parse(body) as SimulationSpec;
        return { status: 200, json: { simulation: view() } };
      case "GET /api/simulations/u-s1/meshes":
        return { status: 200, json: { meshes: namedMeshes(held.spec).map((m) => ({ meshId: m.id, mesh: held.meshes.get(m.id) ?? null })) } };
      case "GET /api/simulations/u-s1/runs":
        return { status: 200, json: { runs: held.runs } };
      case "GET /api/usage":
        return { status: 200, json: { usedTodaySeconds: 0, since: T0, quota: null } };
      default:
        return { status: 404, json: { error: `Not served in this test: ${key}` } };
    }
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET" && !String(input).endsWith("/opened")) writes.push(`${method} ${String(input)}`);
      const reply = answer(method, String(input), String(init?.body));
      return new Response(reply.bytes ?? (reply.json === undefined ? null : JSON.stringify(reply.json)), { status: reply.status });
    }),
  );
  return { held, writes };
}

const tree = () => within(screen.getByRole("navigation", { name: "Simulation tree" }));
const row = (name: string) => tree().getByRole("button", { name: new RegExp(`^${name}[ ,]`) });
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const rightClick = (name: string) => fireEvent.contextMenu(row(name), { clientX: 60, clientY: 200 });
const command = (name: string) => screen.getByRole("menuitem", { name });

async function openProject() {
  render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  );
  await waitFor(() => row("Run 1"));
}

describe("deleting from the tree in the workbench (M22.18)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/p/u-p1");
    forgetCapabilities();
  });

  it("takes a load, a support and a material out of the setup and stores each at once, without a question", async () => {
    const server = serveProject();
    await openProject();
    rightClick("Pull");
    fireEvent.click(command("Delete pressure"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tree().queryByRole("button", { name: /^Pull/ })).toBeNull();
    await waitFor(() => expect(server.held.spec.loads).toEqual([]));
    rightClick("Held end");
    fireEvent.click(command("Delete support"));
    await waitFor(() => expect(server.held.spec.supports).toEqual([]));
    rightClick("Steel");
    fireEvent.click(command("Delete material"));
    await waitFor(() => expect(server.held.spec.materials).toEqual([]));
    expect(server.held.spec.bodies).toMatchObject([{ tag: 1, material: null }]);
    expect(server.writes).toEqual(Array(3).fill("PUT /api/simulations/u-s1/spec"));
  });

  it("opens Suppress body on the body right-clicked, ticks another beside it, and stores nothing (M22.36)", async () => {
    const server = serveProject({ spec: ofThree, topology: threeBodies });
    await openProject();
    const ticked = () => settings().getAllByRole<HTMLInputElement>("checkbox").filter((box) => box.checked).map((box) => box.closest("label")?.textContent);
    rightClick("Bolt");
    fireEvent.click(command("Suppress body"));
    await settings().findByRole("heading", { name: "Suppress body" });
    expect(ticked()).toEqual(["Bolt"]);
    // A second one while the step is open joins it; one asked for again after it was unticked is ticked again.
    rightClick("Nut");
    fireEvent.click(command("Suppress body"));
    expect(ticked()).toEqual(["Bolt", "Nut"]);
    fireEvent.click(settings().getByRole("checkbox", { name: "Nut" }));
    expect(ticked()).toEqual(["Bolt"]);
    rightClick("Nut");
    fireEvent.click(command("Suppress body"));
    expect(ticked()).toEqual(["Bolt", "Nut"]);
    // The body's own panel has the same command, and starts the step afresh.
    fireEvent.click(row("Plate"));
    fireEvent.click(settings().getByRole("button", { name: "Suppress body" }));
    expect(ticked()).toEqual(["Plate"]);
    expect(server.writes).toEqual([]);
  });

  it("has no Suppress body in the panel of the only body", async () => {
    serveProject();
    await openProject();
    fireEvent.click(row("Body 1"));
    expect(settings().getByRole("button", { name: "All bodies" })).toBeTruthy();
    expect(settings().queryByRole("button", { name: "Suppress body" })).toBeNull();
  });

  it("opens the group when the item whose panel is open is deleted, as the panel's own Delete does", async () => {
    serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    expect(row("Pull").getAttribute("aria-current")).toBe("true");
    rightClick("Pull");
    fireEvent.click(command("Delete pressure"));
    expect(row("Loads").getAttribute("aria-current")).toBe("true");
  });

  it("deletes a generated mesh once it is confirmed: the mesh's row and settings stay, marked incomplete, and nothing of the setup is sent", async () => {
    const server = serveProject();
    await openProject();
    await waitFor(() => expect(row("Mesh 1").getAttribute("aria-label")).toBe("Mesh 1, complete"));
    rightClick("Mesh 1");
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(command("Delete generated mesh"));
    const dialog = screen.getByRole("dialog", { name: "Delete the generated mesh of Mesh 1?" });
    expect(dialog.textContent).toContain("The 2 runs solved on it keep their results.");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(server.writes).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete mesh" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual(["DELETE /api/simulations/u-s1/meshes/mesh-1"]);
    expect(row("Mesh 1").getAttribute("aria-label")).toBe("Mesh 1, incomplete");
    // With none left there is nothing to delete, and the menu says so.
    rightClick("Mesh 1");
    expect(command("Delete generated mesh").getAttribute("aria-description")).toBe(NO_MESH_YET);
  });

  it("deletes nothing on Cancel and on Esc, and gives the keys back to the row", async () => {
    const server = serveProject();
    await openProject();
    for (const leave of [
      () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
      () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }),
    ]) {
      rightClick("Run 1");
      fireEvent.click(command("Delete run"));
      leave();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(row("Run 1"));
    }
    expect(server.writes).toEqual([]);
  });

  it("deletes a mesh with its settings from the tree and from its panel alike: the generated mesh first, then the setup", async () => {
    const two = addNamedMesh(plate).spec;
    for (const from of ["tree", "panel"]) {
      const server = serveProject({ spec: two });
      await openProject();
      if (from === "tree") {
        rightClick("Mesh 1");
        fireEvent.click(command("Delete mesh and its settings"));
      } else {
        fireEvent.click(row("Mesh 1"));
        fireEvent.click(settings().getByRole("button", { name: "Delete mesh" }));
      }
      const dialog = screen.getByRole("dialog", { name: "Delete Mesh 1 and its settings?" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete mesh" }));
      await waitFor(() => expect(namedMeshes(server.held.spec).map((m) => m.name)).toEqual(["Mesh 2"]));
      expect(server.writes.slice(0, 2)).toEqual(["DELETE /api/simulations/u-s1/meshes/mesh-1", "PUT /api/simulations/u-s1/spec"]);
      expect(tree().queryByRole("button", { name: /^Mesh 1/ })).toBeNull();
      if (from === "panel") expect(tree().getByRole("button", { name: /^Mesh,/ }).getAttribute("aria-current")).toBe("true");
      // Mesh 2 has nothing generated: its settings are now the last, so it only says so.
      rightClick("Mesh 2");
      expect(screen.getAllByRole("menuitem")).toHaveLength(1);
      cleanup();
    }
  });

  it("keeps the settings when the server refuses the mesh, and says why in the dialog", async () => {
    const refusal = "The mesh is still being made. Wait for it to finish or cancel it, then delete it.";
    const server = serveProject({
      spec: addNamedMesh(plate).spec,
      refuse: { "DELETE /api/simulations/u-s1/meshes/mesh-1": { status: 409, json: { error: refusal } } },
    });
    await openProject();
    rightClick("Mesh 1");
    fireEvent.click(command("Delete mesh and its settings"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete mesh" }));
    expect((await screen.findByRole("alert")).textContent).toBe(refusal);
    expect(namedMeshes(server.held.spec)).toHaveLength(2);
    expect(server.writes).toEqual(["DELETE /api/simulations/u-s1/meshes/mesh-1"]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(row("Mesh 1")).toBeTruthy();
  });

  it("deletes a run once it is confirmed, lists the others by their own numbers, and forgets it in the bell", async () => {
    const ended = (id: string): EndedRun => ({
      runId: id,
      projectId: "u-p1",
      projectName: "Plate",
      simulationId: "u-s1",
      simulationName: "Static",
      number: 1,
      queuedAt: new Date().toISOString(),
      status: "succeeded",
      endedAt: new Date().toISOString(),
      seen: true,
      told: true,
    });
    window.localStorage.setItem(noticesKey("a"), JSON.stringify({ asked: true, watching: [], ended: [ended("u-r1"), ended("u-r2")] }));
    const server = serveProject();
    await openProject();
    rightClick("Run 1");
    fireEvent.click(command("Delete run"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Run 1?" })).getByRole("button", { name: "Delete run" }));
    await waitFor(() => expect(tree().queryByRole("button", { name: /^Run 1/ })).toBeNull());
    expect(row("Run 2")).toBeTruthy();
    expect(server.writes).toEqual(["DELETE /api/runs/u-r1"]);
    expect(readNotices("a").ended.map((e) => e.runId)).toEqual(["u-r2"]);
  });

  it("gives the panel of a deleted run over to the list of the others", async () => {
    serveProject();
    await openProject();
    fireEvent.click(row("Run 1"));
    expect(row("Run 1").getAttribute("aria-current")).toBe("true");
    rightClick("Run 1");
    fireEvent.click(command("Delete run"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete run" }));
    await waitFor(() => expect(row("Runs").getAttribute("aria-current")).toBe("true"));
    // The last run can go too: the simulation is as before its first.
    rightClick("Run 2");
    fireEvent.click(command("Delete run"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete run" }));
    await waitFor(() => expect(tree().queryByRole("button", { name: /^Run \d/ })).toBeNull());
  });

  it("lists an older run that takes a deleted one's place, as the server's list has it", async () => {
    const server = serveProject({ runs: [solved(3), solved(2)] });
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
    await waitFor(() => row("Run 3"));
    // The list is cut to the latest: the server has one more, which the page has not seen.
    server.held.runs = [solved(3), solved(2), solved(1)];
    rightClick("Run 2");
    fireEvent.click(command("Delete run"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete run" }));
    await waitFor(() => row("Run 1"));
    expect(tree().queryByRole("button", { name: /^Run 2/ })).toBeNull();
  });

  it("offers nothing on a group and shows a held account its reason, sending nothing", async () => {
    const words = "This account is suspended while a report is looked into.";
    const server = serveProject({ user: { ...alice, standing: "suspended", standingMessage: words } });
    await openProject();
    rightClick("Loads");
    expect(screen.queryByRole("menu")).toBeNull();
    for (const [name, label] of [["Pull", "Delete pressure"], ["Run 1", "Delete run"], ["Mesh 1", "Delete generated mesh"]] as const) {
      rightClick(name);
      expect(command(label).getAttribute("aria-description")).toBe(words);
      fireEvent.click(command(label));
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.writes).toEqual([]);
  });
});
