// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page's Examples and Verification tabs (M19.6b, SPEC 13.4, 19.6; ADR-195): a card per
// example, a row per check of each verification case, the empty and unreadable states, opening
// one read-only at /app/s/<id> and a case at its page (M21.6), a visitor's start page where the
// server serves visitors (ADR-173 reading 9), and Start from an example in the new-project dialog.
import type { Example, ExampleCheckResult, HomeResponse, ProjectView } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { cardLine, casesOf, examplesOf, solveTime } from "../src/home/Library";
import { FROM_AN_EXAMPLE } from "../src/home/NewProjectDialog";
import { pictureUrl } from "../src/home/pictures";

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

const T0 = "2026-12-10T12:00:00.000Z";

function check(name: string, expected: string, found: string, error: string, ok: boolean): ExampleCheckResult {
  return { name, expected, found, error, tolerance: "1 %", ok };
}

function example(id: string, title: string, over: Partial<Example> = {}): Example {
  return {
    id,
    kind: "example",
    title,
    summary: `What ${title} shows.`,
    analysis: "linear_static",
    fingerprint: "0".repeat(64),
    projectId: `p-${id}`,
    simulationId: `s-${id}`,
    runId: `r-${id}`,
    estimatedSeconds: 31,
    usedSeconds: 8,
    checks: [check("Reaction", "-30 kN", "-30 kN", "+0.00 %", true)],
    loadedAt: T0,
    lastFailure: null,
    ...over,
  };
}

const PLATE = example("plate-with-hole", "Plate with a hole", {
  summary: "A steel plate pulled at one end: the stress at the sides of the hole is about three times the stress away from it.",
});
const DISC = example("spinning-wheel", "Spinning wheel", { analysis: "modal", usedSeconds: null, estimatedSeconds: 125 });
const V10 = example("V-10", "Thick cylinder under pressure", {
  kind: "verification",
  checks: [
    check("STEP length unit detected", "mm", "mm", "", true),
    check("Reaction", "-30 kN", "-30 kN", "+0.00 %", true),
    check("Solver log has no unexpected warnings", "none", "none", "", true),
  ],
});
const V02 = example("V-02", "Cantilever with an end load", {
  kind: "verification",
  checks: [
    check("Tip deflection", "1.000 mm", "0.9921 mm", "-0.79 %", true),
    check("Root stress", "60.0 MPa", "63.5 MPa", "+5.83 %", false),
  ],
});
const V01 = example("V-01", "Bar in tension", {
  kind: "verification",
  checks: [check("Reaction balance", "0", "0", "", true)],
});

// The server's order, which is not the manifest's: the tab puts the tutorial plate first.
const ALL = [V10, DISC, PLATE, V02, V01];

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
  // Shown the first-run overlay already (M19.14a): no "start here" mark (test/firstRun.test.tsx has it).
  firstRunSeenAt: T0,
  signIn: "password",
  createdAt: T0,
};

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

const home: HomeResponse = { folders: [], projects: [project("p1", "My first project")], trashRetentionDays: 30 };

function capabilitiesWith(visitorExamples: boolean) {
  return {
    status: 200,
    body: {
      signIn: { providers: ["local"], challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples,
      publish: false,
      feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
      links: {},
      commits: { workbench: "development" },
    },
  };
}

type Reply = { status: number; body?: unknown };
type Routes = Record<string, Reply>;

/** Answers fetch calls by "METHOD /path"; anything else is a 404. A signed-in user unless a test says otherwise. */
function serve(listed: Routes) {
  const routes: Routes = {
    "GET /api/health": { status: 200, body: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": { status: 200, body: { user: alice } },
    "GET /api/session/options": { status: 200, body: { mode: "local", users: [] } },
    "GET /api/capabilities": capabilitiesWith(true),
    "GET /api/profile": { status: 200, body: { profile } },
    "GET /api/projects": { status: 200, body: home },
    "GET /api/examples": { status: 200, body: { examples: ALL } },
    "GET /api/usage": { status: 200, body: { usedTodaySeconds: 0, since: T0, quota: null } },
    "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
    "GET /api/storage": { status: 200, body: { storage: { usedBytes: 0, trashBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] } } },
    ...listed,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = new URL(String(input), "http://localhost");
    const reply = routes[`${method} ${url.pathname}`] ?? { status: 404, body: { error: `No route ${method} ${url.pathname}` } };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const signedOut = { status: 401, body: { error: "Sign in to continue." } };
const requested = (fetchMock: ReturnType<typeof serve>) => fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${new URL(String(url), "http://localhost").pathname}`);
const sentBody = (fetchMock: ReturnType<typeof serve>, key: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => `${init?.method ?? "GET"} ${String(url)}` === key)
    .map(([, init]) => (init?.body === undefined ? undefined : JSON.parse(String(init.body))));

const main = () => within(screen.getByRole("main"));
const details = () => within(screen.getByRole("complementary", { name: "Details" }));
const tab = (name: string) => main().getByRole("tab", { name });

async function onTab(name: "Examples" | "Verification") {
  render(<App />);
  fireEvent.click(await screen.findByRole("tab", { name }));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app");
  forgetCapabilities();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("what a card and a row say", () => {
  it("gives the analysis type and the solve time the stored run used, else its estimate", () => {
    expect(cardLine(PLATE)).toBe("Linear static · about 8 s to solve");
    expect(cardLine(DISC)).toBe("Modal · about 2.1 min to solve");
    expect(solveTime(example("x", "X", { usedSeconds: null, estimatedSeconds: null }))).toBeNull();
    expect(cardLine(example("x", "X", { usedSeconds: null, estimatedSeconds: null }))).toBe("Linear static");
  });

  it("lists the examples in the manifest's order, the tutorial plate first, and others after them", () => {
    const shaft = example("stepped-shaft", "Stepped shaft");
    expect(examplesOf({ kind: "ok", examples: [DISC, shaft, V01, PLATE] }).map((e) => e.id)).toEqual(["plate-with-hole", "stepped-shaft", "spinning-wheel"]);
  });

  it("lists the verification cases by their number, without the examples", () => {
    expect(casesOf({ kind: "ok", examples: ALL }).map((c) => c.id)).toEqual(["V-01", "V-02", "V-10"]);
    expect(casesOf({ kind: "loading" })).toEqual([]);
  });

  it("finds the committed picture of the tutorial plate beside its model, and none for an unknown example", () => {
    expect(pictureUrl("plate-with-hole")).toMatch(/plate-with-hole\/picture\.png/);
    expect(pictureUrl("no-such-example")).toBeNull();
  });
});

describe("the Examples tab", () => {
  it("shows a card per example with its picture, what it shows, its analysis type and how long it takes to solve", async () => {
    serve({});
    await onTab("Examples");
    const grid = within(await screen.findByRole("list", { name: "Examples, as a grid" }));
    const cards = grid.getAllByRole("button");
    expect(cards.map((c) => c.querySelector(".home-card-name")?.textContent)).toEqual(["Plate with a hole", "Spinning wheel"]);
    const plate = cards[0] as HTMLElement;
    expect(plate.textContent).toContain("about three times the stress away from it");
    expect(plate.textContent).toContain("Linear static · about 8 s to solve");
    expect(plate.querySelector("img")?.getAttribute("src")).toMatch(/plate-with-hole\/picture\.png/);
    // An example without a picture shows an icon in its place.
    expect((cards[1] as HTMLElement).querySelector("img")).toBeNull();
    expect((cards[1] as HTMLElement).querySelector(".home-card-icon")).not.toBeNull();
    // Verification cases are not examples.
    expect(grid.queryByText(/Bar in tension/)).toBeNull();
  });

  it("shows the chosen example's details, and opens it read-only from Open and from a double-click", async () => {
    serve({});
    await onTab("Examples");
    expect(details().getByText(/Choose an example to see what it shows/)).toBeTruthy();
    const plate = await screen.findByRole("button", { name: /^Plate with a hole/ });
    fireEvent.click(plate);
    expect(plate.getAttribute("aria-pressed")).toBe("true");
    const panel = within(screen.getByRole("region", { name: "Details of Plate with a hole" }));
    expect(panel.getByText("Linear static")).toBeTruthy();
    expect(panel.getByText("8 s when its result was stored")).toBeTruthy();
    expect(panel.getByText("About 31 s before a run")).toBeTruthy();
    fireEvent.click(panel.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/s/plate-with-hole"));

    cleanup();
    window.history.replaceState(null, "", "/app");
    await onTab("Examples");
    fireEvent.doubleClick(await screen.findByRole("button", { name: /^Spinning wheel/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/s/spinning-wheel"));
  });

  it("says when the server holds no examples, and when they cannot be read", async () => {
    serve({ "GET /api/examples": { status: 200, body: { examples: [V01] } } });
    await onTab("Examples");
    expect(await main().findByText("This site holds no examples yet.")).toBeTruthy();
    cleanup();
    serve({ "GET /api/examples": { status: 500, body: { error: "The database did not answer." } } });
    await onTab("Examples");
    expect((await main().findByRole("alert")).textContent).toBe("The examples could not be read. The database did not answer.");
  });
});

describe("the Verification tab", () => {
  it("shows a row per compared check of each case: its reference value, ClearFEA's result and the difference", async () => {
    serve({});
    await onTab("Verification");
    const table = await screen.findByRole("table", { name: "Verification cases" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Case",
      "Check",
      "Reference value",
      "ClearFEA's result",
      "Difference",
    ]);
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["Reaction balance", "0", "0", "–"],
      ["Tip deflection", "1.000 mm", "0.9921 mm", "-0.79 %"],
      ["Root stress", "60.0 MPa", "63.5 MPa", "+5.83 %"],
      ["Reaction", "-30 kN", "-30 kN", "+0.00 %"],
    ]);
    // V-10's checks of the platform (the unit read, a clean log) have no difference and are left
    // out; V-01 has nothing else, so its one check stays.
    expect(table.textContent).not.toContain("STEP length unit detected");
    // The case's name heads its rows, once.
    const names = within(table).getAllByRole("rowheader").map((h) => h.textContent);
    expect(names).toEqual(["V-01 Bar in tension", "V-02 Cantilever with an end load", "V-10 Thick cylinder under pressure"]);
  });

  it("shows the chosen case's checks in its details and opens it read-only", async () => {
    serve({});
    await onTab("Verification");
    fireEvent.click(await screen.findByRole("button", { name: /^V-02/ }));
    const panel = within(screen.getByRole("region", { name: "Details of Cantilever with an end load" }));
    expect(panel.getByText("2 compared with a reference, in the table")).toBeTruthy();
    // Its page comes first (M21.6); the workbench is beside it.
    expect(panel.getAllByRole("button").map((b) => b.textContent)).toEqual(["Case page", "Open in the workbench"]);
    fireEvent.click(panel.getByRole("button", { name: "Open in the workbench" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/s/V-02"));
  });

  it("opens the chosen case's page from its details and from a double-click (M21.6)", async () => {
    serve({});
    await onTab("Verification");
    fireEvent.click(await screen.findByRole("button", { name: /^V-02/ }));
    fireEvent.click(details().getByRole("button", { name: "Case page" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/verification/V-02"));
    cleanup();
    window.history.replaceState(null, "", "/app");
    await onTab("Verification");
    fireEvent.doubleClick(await screen.findByRole("button", { name: /^V-01/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/verification/V-01"));
  });

  it("says when the server holds no verification cases", async () => {
    serve({ "GET /api/examples": { status: 200, body: { examples: [PLATE] } } });
    await onTab("Verification");
    expect(await main().findByText("This site holds no verification cases yet.")).toBeTruthy();
  });
});

describe("a visitor at /app", () => {
  it("sees the Examples and Verification tabs and Sign in where the server serves visitors, and nothing of an account", async () => {
    const fetchMock = serve({ "GET /api/session": signedOut });
    render(<App />);
    const tabs = within(await screen.findByRole("tablist", { name: "Start page" }));
    expect(tabs.getAllByRole("tab").map((t) => [t.textContent, t.getAttribute("aria-selected")])).toEqual([
      ["Examples", "true"],
      ["Verification", "false"],
    ]);
    expect(await screen.findByRole("button", { name: /^Plate with a hole/ })).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Sign in" })).toBeTruthy();
    // The documentation needs no account either (M24.29).
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Docs" }).getAttribute("href")).toBe("/app/docs");
    expect(screen.queryByRole("navigation", { name: "Home sections" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Import a STEP file/ })).toBeNull();
    expect(requested(fetchMock)).not.toContain("GET /api/projects");

    fireEvent.click(tab("Verification"));
    expect(await screen.findByRole("table", { name: "Verification cases" })).toBeTruthy();
    fireEvent.doubleClick(screen.getByRole("button", { name: /^V-01/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/verification/V-01"));
  });

  it.each([
    ["allowlist", "Sign in to copy one to your projects"],
    ["waitlist", "Request access to copy one to your projects"],
    ["open", "Sign up to copy one to your projects"],
  ])("words the way in by who may get an account on a server whose access is %s (M22.1a)", async (access, words) => {
    const offered = capabilitiesWith(true);
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": { ...offered, body: { ...offered.body, access } } });
    render(<App />);
    const intro = await screen.findByRole("region", { name: "About these models" });
    await waitFor(() => expect(intro.textContent).toContain(words));
    // The title bar keeps Sign in, as people with an account sign in there too.
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("signs in from the title bar and can go back to the examples", async () => {
    serve({ "GET /api/session": signedOut });
    render(<App />);
    await screen.findByRole("button", { name: /^Plate with a hole/ });
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Back to the examples" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the examples" }));
    expect(await screen.findByRole("button", { name: /^Plate with a hole/ })).toBeTruthy();
  });

  it("gets the sign-in form at /app?sign-in, the landing page's Sign in, with the query taken out of the address", async () => {
    serve({ "GET /api/session": signedOut });
    window.history.replaceState(null, "", "/app?sign-in");
    render(<App />);
    expect(await screen.findByRole("button", { name: "Back to the examples" })).toBeTruthy();
    expect(screen.getByLabelText("Login")).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/app");
    expect(screen.queryByRole("tablist", { name: "Start page" })).toBeNull();
  });

  it("gets the sign-in screen as before where the server serves no visitors", async () => {
    const fetchMock = serve({ "GET /api/session": signedOut, "GET /api/capabilities": capabilitiesWith(false) });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("tablist", { name: "Start page" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
    expect(requested(fetchMock)).not.toContain("GET /api/examples");
  });
});

describe("Start from an example in the new-project dialog", () => {
  const dialog = () => within(screen.getByRole("dialog", { name: "New project" }));

  it("copies the chosen example under the title given and opens the copy", async () => {
    const copy = project("p9", "Plate study");
    const fetchMock = serve({
      "POST /api/projects/examples/spinning-wheel/copy": {
        status: 201,
        body: { project: copy, simulationId: "s9", runId: "r9" },
      },
      "GET /api/projects/p9": { status: 200, body: { project: copy } },
      "POST /api/projects/p9/opened": { status: 200, body: { project: copy } },
      "GET /api/geometries": { status: 200, body: { geometries: [] } },
      "GET /api/jobs": { status: 200, body: { jobs: [] } },
    });
    render(<App />);
    await screen.findByRole("button", { name: /^My first project/ });
    fireEvent.click(screen.getByRole("button", { name: /^Import a STEP file/ }));
    const group = within(dialog().getByRole("group", { name: "Starting point" }));
    const fromExample = group.getByRole("radio", { name: /Start from an example/ }) as HTMLInputElement;
    await waitFor(() => expect(fromExample.disabled).toBe(false));
    expect(group.getByText(FROM_AN_EXAMPLE)).toBeTruthy();
    fireEvent.click(fromExample);
    // The first example is chosen, and an untyped title follows the example.
    const choice = dialog().getByLabelText("Example") as HTMLSelectElement;
    expect(choice.value).toBe("plate-with-hole");
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("Plate with a hole");
    expect([...choice.options].map((o) => o.textContent)).toEqual(["Plate with a hole", "Spinning wheel"]);
    fireEvent.change(choice, { target: { value: "spinning-wheel" } });
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("Spinning wheel");
    // The copy keeps the example's units and starts without a description.
    expect((dialog().getByLabelText("Description") as HTMLTextAreaElement).disabled).toBe(true);
    expect((dialog().getByLabelText("Default unit system") as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(dialog().getByLabelText("Title"), { target: { value: "Plate study" } });
    fireEvent.change(choice, { target: { value: "plate-with-hole" } });
    // A typed title stays.
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("Plate study");
    fireEvent.change(choice, { target: { value: "spinning-wheel" } });
    fireEvent.click(dialog().getByRole("button", { name: "Create and open" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p9"));
    expect(sentBody(fetchMock, "POST /api/projects/examples/spinning-wheel/copy")).toEqual([{ name: "Plate study", folderId: null }]);
    expect(requested(fetchMock)).not.toContain("POST /api/projects");
  });

  it("goes back to a STEP file's fields when Import a STEP file is chosen again", async () => {
    serve({});
    render(<App />);
    await screen.findByRole("button", { name: /^My first project/ });
    fireEvent.click(screen.getByRole("button", { name: /^Import a STEP file/ }));
    const group = within(dialog().getByRole("group", { name: "Starting point" }));
    const fromExample = group.getByRole("radio", { name: /Start from an example/ }) as HTMLInputElement;
    await waitFor(() => expect(fromExample.disabled).toBe(false));
    fireEvent.click(fromExample);
    fireEvent.click(group.getByRole("radio", { name: /Import a STEP file/ }));
    expect(dialog().queryByLabelText("Example")).toBeNull();
    expect((dialog().getByLabelText("Description") as HTMLTextAreaElement).disabled).toBe(false);
  });
});
