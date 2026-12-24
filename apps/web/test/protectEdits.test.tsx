// SPDX-License-Identifier: AGPL-3.0-or-later
// Edits that are not lost (M24.37, ADR-407), in the whole app: an item deleted from its panel or
// from the tree comes back with Undo, and a mesh deleted after a question has none; a save from a
// setup that another tab changed is refused, and the setup reloaded; and what was being changed as
// the sign-in ended, the page was left or another simulation was opened is put back.
import {
  type GeometryView,
  namedMeshes,
  type ProjectView,
  setupVersion,
  type SimulationSpec,
  type SimulationView,
  storedSetup,
  type Topology,
} from "@clearfea/spec";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { addCoordinateSystem, addLoadCase, addLocalSize, addNamedMesh, addSelection, deleteNamedMesh, deleteSelection, removeItem, setAnalysis, withoutLoadCases } from "../src/setup/spec";
import { deletedBy } from "../src/setup/undoDelete";
import { hasUnsaved, KEPT_TEXT, keepUnsaved, readUnsaved } from "../src/setup/unsaved";
import { LEFT_CHANGED, NOT_PUT_BACK, PUT_BACK, useSimulation } from "../src/setup/useSimulation";
import { ACTION_TOAST_MS, ToastProvider } from "../src/ui/Toasts";
import { readFixture } from "./fixtures";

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
} as unknown as Topology;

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

const person = (id: string) => ({ id, login: id, name: `${id} (test user)`, admin: false, standing: "active" });
const profile = {
  id: "alice",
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
const offered = {
  signIn: { providers: ["local"], challenge: null },
  access: "allowlist",
  quota: false,
  load: false,
  visitorExamples: false,
  publish: false,
  feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
  links: {},
  commits: { workbench: "development" },
};

const CHANGED = "This setup was changed in another tab.";
const ENDED = "Your sign-in has ended. Sign in again.";
type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer };

/** A server with one project of two simulations, that holds a save to the version it starts from as the API does. */
function serveProject(first: SimulationSpec = plate) {
  const stored = (spec: SimulationSpec) => storedSetup(spec, topology);
  const server = {
    user: "alice" as string | null,
    specs: new Map([
      ["u-s1", stored(first)],
      ["u-s2", stored(plate)],
    ]),
    /** What a save is answered with instead, if anything. */
    refuse: null as Reply | null,
    /** Whether a simulation cannot be read. */
    down: false,
    /** What a save waits for before it is stored and answered. */
    hold: null as Promise<void> | null,
    writes: [] as string[],
    load: (id = "u-s1") => server.specs.get(id)?.loads[0] as { name: string; magnitude: { value: number } } | undefined,
    /** Another tab's save. */
    elsewhere: (change: (spec: SimulationSpec) => SimulationSpec, id = "u-s1") => {
      server.specs.set(id, stored(change(server.specs.get(id) as SimulationSpec)));
    },
  };
  const names: Record<string, string> = { "u-s1": "Static", "u-s2": "Second" };
  const view = (id: string): SimulationView => ({ id, name: names[id] ?? "", geometryId: "u-g1", spec: server.specs.get(id) as SimulationSpec, createdAt: T0, updatedAt: T0 });
  const answer = (method: string, path: string, init?: RequestInit): Reply => {
    const key = `${method} ${path}`;
    if (key === "GET /api/capabilities") return { status: 200, json: offered };
    if (key === "POST /api/session") {
      server.user = (JSON.parse(String(init?.body)) as { login: string }).login;
      return { status: 200, json: { user: person(server.user) } };
    }
    if (key === "DELETE /api/session") {
      server.user = null;
      return { status: 204 };
    }
    if (server.user === null) return { status: 401, json: { error: ENDED } };
    if (/\/display$/.test(path)) return { status: 200, bytes: display };
    const [, id = "", rest = ""] = /^\/api\/simulations\/([^/?]+)(\/.*)?$/.exec(path) ?? [];
    if (server.specs.has(id)) {
      if (method === "GET" && rest === "" && server.down) return { status: 503, json: { error: "The server is busy." } };
      if (method === "GET" && rest === "") return { status: 200, json: { simulation: view(id) } };
      if (method === "GET" && rest === "/meshes") {
        return { status: 200, json: { meshes: namedMeshes(view(id).spec).map((m) => ({ meshId: m.id, mesh: null })) } };
      }
      if (method === "GET" && rest === "/runs") return { status: 200, json: { runs: [] } };
      if (method === "PUT" && rest === "/spec") {
        if (server.refuse !== null) return server.refuse;
        const from = [...(new Headers(init?.headers).get("If-Match") ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
        const sent = stored(JSON.parse(String(init?.body)) as SimulationSpec);
        const now = setupVersion(view(id).spec, null);
        if (!from.includes(now) && setupVersion(sent, null) !== now) return { status: 412, json: { error: CHANGED } };
        server.specs.set(id, sent);
        return { status: 200, json: { simulation: view(id) } };
      }
    }
    switch (key) {
      case "GET /api/health":
        return { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } };
      case "GET /api/session":
        return { status: 200, json: { user: person(server.user) } };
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
        return { status: 200, json: topology };
      case "GET /api/simulations?projectId=u-p1":
        return { status: 200, json: { simulations: [view("u-s1"), view("u-s2")] } };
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
      if (method !== "GET" && !String(input).endsWith("/opened")) server.writes.push(`${method} ${String(input)}`);
      if (method === "PUT" && server.hold !== null) await server.hold;
      const reply = answer(method, String(input), init);
      return new Response(reply.bytes ?? (reply.json === undefined ? null : JSON.stringify(reply.json)), { status: reply.status });
    }),
  );
  return server;
}

const tree = () => within(screen.getByRole("navigation", { name: "Simulation tree" }));
const row = (name: string) => tree().getByRole("button", { name: new RegExp(`^${name}[ ,]`) });
const gone = (name: string) => expect(tree().queryByRole("button", { name: new RegExp(`^${name}[ ,]`) })).toBeNull();
const settings = () => within(screen.getByRole("complementary", { name: "Settings" }));
const magnitude = () => settings().getByLabelText<HTMLInputElement>("Magnitude");
const type = (value: string) => fireEvent.change(magnitude(), { target: { value } });
const press = (name: string) => fireEvent.click(settings().getByRole("button", { name }));
const undo = () => screen.queryByRole("button", { name: "Undo" });
const deleteFromTree = (name: string, command: string) => {
  fireEvent.contextMenu(row(name), { clientX: 60, clientY: 200 });
  fireEvent.click(screen.getByRole("menuitem", { name: command }));
};
const PUT = "PUT /api/simulations/u-s1/spec";

async function openProject() {
  render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  );
  await waitFor(() => row("Pull"));
}

/** Signs in on the form that shows, as this person. */
async function signInAs(login: string) {
  const page = await screen.findByRole("main", { name: "Sign in" });
  await waitFor(() => expect(within(page).getByRole<HTMLButtonElement>("button", { name: "Sign in" }).disabled).toBe(false));
  fireEvent.change(within(page).getByLabelText("Login"), { target: { value: login } });
  fireEvent.change(within(page).getByLabelText("Password"), { target: { value: "x" } });
  fireEvent.click(within(page).getByRole("button", { name: "Sign in" }));
  await waitFor(() => row("Pull"));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app/p/u-p1");
  forgetCapabilities();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("what an edit deleted (M24.37)", () => {
  it("is named for every item a Delete takes out, with the row that opens it again", () => {
    const local = addLocalSize(plate, "faces", [7]);
    const system = addCoordinateSystem(plate, "mm");
    const selection = addSelection(plate, "faces", [3]);
    const mesh = addNamedMesh(local.spec);
    const cases = addLoadCase(addLoadCase(plate).spec);
    const [firstCase] = cases.spec.loadCases ?? [];
    const own = namedMeshes(mesh.spec)[0]?.id ?? "";
    for (const [before, after, expected] of [
      [plate, removeItem(plate, "material-1"), { item: "material-1", name: "Steel" }],
      [plate, removeItem(plate, "fixed-1"), { item: "fixed-1", name: "Held end" }],
      [plate, removeItem(plate, "pressure-1"), { item: "pressure-1", name: "Pull" }],
      [local.spec, removeItem(local.spec, local.id), { item: local.id, name: "Local size 1" }],
      [system.spec, removeItem(system.spec, system.id), { item: system.id }],
      [selection.spec, deleteSelection(selection.spec, selection.id), { item: selection.id, name: "Selection 1" }],
      // A mesh by its own name, not that of a size that went with it.
      [mesh.spec, deleteNamedMesh(mesh.spec, own), { item: own, name: "Mesh 1" }],
      [cases.spec, removeItem(cases.spec, firstCase?.id ?? ""), { item: "loadCases", name: firstCase?.name }],
      [cases.spec, withoutLoadCases(cases.spec), { item: "loadCases", name: "Load cases and combinations" }],
    ] as const) {
      expect(deletedBy(before, after)).toMatchObject(expected);
    }
  });

  it("is nothing for an edit that adds, changes or renames", () => {
    expect(deletedBy(plate, plate)).toBeNull();
    expect(deletedBy(plate, addNamedMesh(plate).spec)).toBeNull();
    expect(deletedBy(plate, setAnalysis(plate, "modal"))).toBeNull();
    expect(deletedBy(plate, { ...plate, loads: plate.loads.map((l) => ({ ...l, name: "Push" })) })).toBeNull();
  });
});

describe("Undo after a deletion (M24.37)", () => {
  it("puts back a load deleted in its panel, opens it again and stores it", async () => {
    const server = serveProject();
    await openProject();
    const before = server.specs.get("u-s1");
    fireEvent.click(row("Pull"));
    press("Delete pressure");
    gone("Pull");
    await waitFor(() => expect(server.load()).toBeUndefined());
    expect(screen.getByText("Deleted Pull.").closest("[role=status]")).toBeTruthy();
    fireEvent.click(undo() as HTMLElement);
    expect(row("Pull").getAttribute("aria-current")).toBe("true");
    expect(undo()).toBeNull();
    await waitFor(() => expect(server.specs.get("u-s1")).toEqual(before));
    expect(magnitude().value).toBe("1");
    // The viewer shows what it holds again, as when it is opened from the tree.
    expect(screen.getByTestId("status-selection").textContent).toBe("Selected: 1 face");
  });

  it("puts back a material deleted in the tree, with the bodies that used it", async () => {
    const server = serveProject();
    await openProject();
    deleteFromTree("Steel", "Delete material");
    await waitFor(() => expect(server.specs.get("u-s1")?.bodies).toMatchObject([{ tag: 1, material: null }]));
    fireEvent.click(undo() as HTMLElement);
    await waitFor(() => expect(server.specs.get("u-s1")?.bodies).toMatchObject([{ tag: 1, material: "material-1" }]));
    expect(row("Steel").getAttribute("aria-current")).toBe("true");
  });

  it("is stored after a deletion that has had no answer yet, and a run waits for it", async () => {
    const server = serveProject();
    const nobody = () => {};
    const { result } = renderHook(() => useSimulation(geometry, "u-s1", nobody, false, "alice"));
    await waitFor(() => expect(result.current.setup.kind).toBe("open"));
    const before = server.specs.get("u-s1") as SimulationSpec;
    let answer = () => {};
    server.hold = new Promise((done) => {
      answer = done;
    });
    act(() => result.current.edit(removeItem(before, "pressure-1")));
    act(() => void result.current.commit());
    act(() => result.current.edit(before));
    let stored: Promise<boolean> | undefined;
    act(() => {
      stored = result.current.commit();
    });
    answer();
    // Generate and Run go on once this is true: what is stored by then is what is shown.
    await act(async () => expect(await stored).toBe(true));
    expect(server.writes).toEqual([PUT, PUT]);
    expect(server.specs.get("u-s1")).toEqual(before);
    expect(result.current.save.kind).toBe("saved");
  });

  it("is of the last deletion alone, and goes with the next change of the setup", async () => {
    const server = serveProject();
    await openProject();
    deleteFromTree("Held end", "Delete support");
    deleteFromTree("Steel", "Delete material");
    expect(screen.queryByText("Deleted Held end.")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    await waitFor(() => expect(server.specs.get("u-s1")?.materials).toEqual([]));
    // The other changes made since would go with it, so it is no longer offered.
    fireEvent.click(row("Pull"));
    expect(undo()).toBeTruthy();
    type("2");
    await waitFor(() => expect(undo()).toBeNull());
  });

  it("goes by itself after a while, but not while the pointer is on it", async () => {
    serveProject();
    await openProject();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    deleteFromTree("Pull", "Delete pressure");
    const note = undo()?.closest(".toast") as HTMLElement;
    fireEvent.mouseEnter(note);
    act(() => vi.advanceTimersByTime(ACTION_TOAST_MS * 2));
    expect(undo()).toBeTruthy();
    fireEvent.mouseLeave(note);
    act(() => vi.advanceTimersByTime(ACTION_TOAST_MS - 1000));
    expect(undo()).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(undo()).toBeNull();
  });

  it("is for a mesh's settings that nothing was generated from, which are deleted without a question", async () => {
    const server = serveProject(addNamedMesh(plate).spec);
    await openProject();
    deleteFromTree("Mesh 2", "Delete mesh and its settings");
    await waitFor(() => expect(namedMeshes(server.specs.get("u-s1") as SimulationSpec)).toHaveLength(1));
    fireEvent.click(undo() as HTMLElement);
    await waitFor(() => expect(namedMeshes(server.specs.get("u-s1") as SimulationSpec).map((m) => m.name)).toEqual(["Mesh 1", "Mesh 2"]));
    expect(row("Mesh 2").getAttribute("aria-current")).toBe("true");
  });
});

describe("a setup changed in another tab (M24.37)", () => {
  const renamed = (spec: SimulationSpec): SimulationSpec => ({ ...spec, loads: spec.loads.map((l) => ({ ...l, name: "Push" })) });

  it("refuses the save with the server's words, stores nothing more, and shows the setup as it is once reloaded", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    server.elsewhere(renamed);
    type("7");
    press("Save");
    expect((await settings().findByRole("alert")).textContent).toBe(CHANGED);
    expect(settings().queryByRole("button", { name: "Save" })).toBeNull();
    expect(server.load()).toMatchObject({ name: "Push", magnitude: { value: 1 } });
    // Moving to another node, which stores, sends nothing now.
    fireEvent.click(row("Held end"));
    expect(server.writes).toEqual([PUT]);
    fireEvent.click(row("Pull"));
    press("Reload the setup");
    await waitFor(() => row("Push"));
    expect(settings().queryByRole("alert")).toBeNull();
    expect(row("Push").getAttribute("aria-current")).toBe("true");
    await waitFor(() => expect(magnitude().value).toBe("1"));
    // Made again, the change is taken.
    type("7");
    press("Save");
    await waitFor(() => expect(server.load()).toMatchObject({ name: "Push", magnitude: { value: 7 } }));
    expect(server.writes).toEqual([PUT, PUT]);
  });

  it("keeps the change on screen, and the button, where the setup cannot be read again", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    server.elsewhere(renamed);
    type("7");
    press("Save");
    await settings().findByRole("alert");
    server.down = true;
    press("Reload the setup");
    expect(await screen.findByText("The server is busy.")).toBeTruthy();
    expect(magnitude().value).toBe("7");
    server.down = false;
    press("Reload the setup");
    await waitFor(() => row("Push"));
    await waitFor(() => expect(magnitude().value).toBe("1"));
  });

  it("says nothing of a refused text when the setup is reloaded: its field's value is the other tab's now (M24.35)", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    server.elsewhere((spec) => ({ ...renamed(spec), loads: renamed(spec).loads.map((l) => ({ ...l, magnitude: { value: 5, unit: "MPa" } }) as typeof l) }));
    type("7");
    press("Save");
    await settings().findByRole("alert");
    type("1,250");
    expect(magnitude().getAttribute("aria-invalid")).toBe("true");
    press("Reload the setup");
    await waitFor(() => expect(magnitude().value).toBe("5"));
    // From then on a refused text says so again, and its notice is the only one.
    type("1,250");
    fireEvent.click(row("Held end"));
    expect(await screen.findByText(/^“1,250” in Magnitude was not saved\. .* Magnitude is still 5 MPa\.$/)).toBeTruthy();
    expect(screen.getAllByText(/was not saved/)).toHaveLength(1);
  });

  it("opens the group where the item whose panel was open is gone", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    server.elsewhere((spec) => removeItem(spec, "pressure-1"));
    type("7");
    press("Save");
    await settings().findByRole("alert");
    // Esc in the panel does as the button does: there is one way on.
    fireEvent.keyDown(magnitude(), { key: "Escape" });
    await waitFor(() => expect(row("Loads").getAttribute("aria-current")).toBe("true"));
    gone("Pull");
  });

  it("does not take a tab's own saves for another's, nor one whose answer was lost", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    for (const [value, lost] of [["2", false], ["3", true], ["4", false], ["5", false]] as const) {
      type(value);
      if (lost) {
        // The server stores it, and the connection breaks before its answer.
        server.elsewhere((spec) => ({ ...spec, loads: spec.loads.map((l) => ({ ...l, magnitude: { value: 3, unit: "MPa" } }) as typeof l) }));
        server.refuse = { status: 503, json: { error: "The server is busy." } };
      }
      press("Save");
      if (lost) {
        await settings().findByText("Not saved");
        server.refuse = null;
      } else await waitFor(() => expect(server.load()?.magnitude.value).toBe(Number(value)));
    }
    expect(settings().queryByRole("alert")).toBeNull();
  });

  it("says so where the change was left with its simulation", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    server.elsewhere(renamed);
    type("7");
    // Straight to another simulation, which stores what is left without waiting.
    fireEvent.click(tree().getByRole("button", { name: /^Second/ }));
    expect(await screen.findByText(LEFT_CHANGED)).toBeTruthy();
    expect(server.load()?.magnitude.value).toBe(1);
    expect(window.sessionStorage.length).toBe(0);
  });
});

describe("changes the server does not hold (M24.37)", () => {
  /** Types a change whose save is answered that the sign-in has ended. */
  async function endSignInWhileTyping(server: ReturnType<typeof serveProject>, value = "7") {
    fireEvent.click(row("Pull"));
    type(value);
    server.user = null;
    press("Save");
    const page = await screen.findByRole("main", { name: "Sign in" });
    expect(page.textContent).toContain(`${ENDED} ${KEPT_TEXT}`);
  }

  it("are back in the setup after signing in again, unsaved, and are stored by Save", async () => {
    const server = serveProject();
    await openProject();
    await endSignInWhileTyping(server);
    expect(server.load()?.magnitude.value).toBe(1);
    await signInAs("alice");
    expect(await screen.findByText(PUT_BACK)).toBeTruthy();
    expect(server.load()?.magnitude.value).toBe(1);
    fireEvent.click(row("Pull"));
    expect(magnitude().value).toBe("7");
    await waitFor(() => expect(server.load()?.magnitude.value).toBe(7));
    expect(window.sessionStorage.length).toBe(0);
  });

  it("are left alone by another person who signs in in the same tab, and wait for whose they are", async () => {
    const server = serveProject();
    await openProject();
    await endSignInWhileTyping(server);
    await signInAs("bob");
    fireEvent.click(row("Pull"));
    expect(magnitude().value).toBe("1");
    expect(screen.queryByText(PUT_BACK)).toBeNull();
    expect(readUnsaved("alice", "u-s1")?.spec.loads[0]).toMatchObject({ magnitude: { value: 7 } });
  });

  it("are not put over a setup that another tab changed meanwhile, which is said", async () => {
    const server = serveProject();
    await openProject();
    await endSignInWhileTyping(server);
    server.elsewhere((spec) => ({ ...spec, supports: spec.supports.map((s) => ({ ...s, name: "Clamp" })) }));
    await signInAs("alice");
    expect(await screen.findByText(NOT_PUT_BACK)).toBeTruthy();
    fireEvent.click(row("Pull"));
    expect(magnitude().value).toBe("1");
    expect(row("Clamp")).toBeTruthy();
  });

  it("open their own simulation first, though another is newer", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(tree().getByRole("button", { name: /^Second/ }));
    await waitFor(() => row("Pull"));
    await endSignInWhileTyping(server);
    await signInAs("alice");
    expect(await screen.findByText(PUT_BACK)).toBeTruthy();
    fireEvent.click(row("Pull"));
    await waitFor(() => expect(server.load("u-s2")?.magnitude.value).toBe(7));
    expect(server.load("u-s1")?.magnitude.value).toBe(1);
  });

  it("are sent as the page is left, and forgotten once the server holds them", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    type("9");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(readUnsaved("alice", "u-s1")?.spec.loads[0]).toMatchObject({ magnitude: { value: 9 } });
    await waitFor(() => expect(server.load()?.magnitude.value).toBe(9));
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it("are kept over a page left and opened again where the server cannot be reached", async () => {
    const server = serveProject();
    server.refuse = { status: 503, json: { error: "The server is busy." } };
    await openProject();
    fireEvent.click(row("Pull"));
    type("9");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    cleanup();
    await waitFor(() => expect(server.writes.length).toBeGreaterThan(0));
    server.refuse = null;
    await openProject();
    expect(await screen.findByText(PUT_BACK)).toBeTruthy();
    fireEvent.click(row("Pull"));
    expect(magnitude().value).toBe("9");
    await waitFor(() => expect(server.load()?.magnitude.value).toBe(9));
  });

  it("are not put back once the person has taken them back, though the save sent as the page was left had no answer", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    type("9");
    server.refuse = { status: 503, json: { error: "The server is busy." } };
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    // The browser shows the page again as it was (Back), and another value is saved.
    server.refuse = null;
    type("5");
    press("Save");
    await waitFor(() => expect(server.load()?.magnitude.value).toBe(5));
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it("are not what a run solves once discarded, though the save sent as the setup was left arrives late", async () => {
    const server = serveProject();
    const nobody = () => {};
    const first = server.specs.get("u-s1") as SimulationSpec;
    const spec = { ...plate, loads: plate.loads.map((l) => ({ ...l, name: "Pull harder" })) } as SimulationSpec;
    keepUnsaved("alice", "u-s1", { spec, version: setupVersion(storedSetup(spec, topology), null), from: [setupVersion(first, null)] });
    const { result } = renderHook(() => useSimulation(geometry, "u-s1", nobody, false, "alice"));
    await waitFor(() => expect(result.current.setup).toMatchObject({ kind: "open", spec: { loads: [{ name: "Pull harder" }] } }));
    server.elsewhere(() => spec);
    act(() => result.current.discard());
    // Run stores the setup shown before it asks for a run of the one stored.
    await act(async () => expect(await result.current.commit()).toBe(true));
    expect(server.load()?.name).toBe("Pull");
  });

  it("are kept too where the checks before a save refuse them, and are not sent", async () => {
    const server = serveProject();
    const nobody = () => {};
    const open = () => renderHook(() => useSimulation(geometry, "u-s1", nobody, false, "alice"));
    // An item without a name, which the browser refuses before it sends the setup.
    const unnamed = { ...plate, loads: plate.loads.map((l) => ({ ...l, name: "" })) } as SimulationSpec;
    const left = open();
    await waitFor(() => expect(left.result.current.setup.kind).toBe("open"));
    act(() => left.result.current.edit(unnamed));
    expect(left.result.current.save.kind).toBe("invalid");
    left.unmount();
    const back = open();
    await waitFor(() => expect(back.result.current.setup).toMatchObject({ kind: "open", spec: { loads: [{ name: "" }] } }));
    expect(back.result.current.save.kind).toBe("invalid");
    expect(server.writes).toEqual([]);
    // Discard gives the setup as it is stored, and nothing is kept of the changes.
    act(() => back.result.current.discard());
    expect(back.result.current.setup).toMatchObject({ spec: { loads: [{ name: "Pull" }] } });
    expect(back.result.current.save.kind).toBe("saved");
    back.unmount();
    expect(window.sessionStorage.length).toBe(0);
  });

  it("are dropped without a word when the save sent as the page was left arrived after all", async () => {
    const server = serveProject();
    const spec = { ...plate, loads: plate.loads.map((l) => ({ ...l, name: "Pull harder" })) } as SimulationSpec;
    const from = [setupVersion(server.specs.get("u-s1") as SimulationSpec, null)];
    keepUnsaved("alice", "u-s1", { spec, version: setupVersion(storedSetup(spec, topology), null), from });
    server.elsewhere(() => spec);
    const view = { id: "u-s1", spec: server.specs.get("u-s1") } as SimulationView;
    expect(hasUnsaved("alice", view)).toBe(false);
    await openProject();
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
    expect(screen.queryByText(PUT_BACK)).toBeNull();
    expect(screen.queryByText(NOT_PUT_BACK)).toBeNull();
  });

  it("are stored first when the person signs out", async () => {
    const server = serveProject();
    await openProject();
    fireEvent.click(row("Pull"));
    type("7");
    fireEvent.click(screen.getByRole("button", { name: "User menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    const page = await screen.findByRole("main", { name: "Sign in" });
    expect(server.load()?.magnitude.value).toBe(7);
    expect(server.writes).toEqual([PUT, "DELETE /api/session"]);
    expect(page.textContent).not.toContain(KEPT_TEXT);
    expect(window.sessionStorage.length).toBe(0);
  });
});
