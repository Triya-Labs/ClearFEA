// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page at /app (M19.5a, SPEC 13.4, 13.8, 3.7; ADR-188): the New area, the three tabs,
// the Usage area and the new-project dialog.
import type { HomeResponse, ProjectView, UsageJob } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { NO_EXAMPLES_YET } from "../src/home/NewProjectDialog";
import { localMonthStart, usedSince } from "../src/home/usage";
import { ToastProvider } from "../src/ui/Toasts";
import { localDay } from "../src/units/time";
import { drag } from "./drops";

const T0 = "2026-10-14T12:00:00.000Z";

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

function home(): HomeResponse {
  return {
    folders: [],
    projects: [
      project("p1", "My first project", { lastOpenedAt: "2026-10-20T08:00:00.000Z" }),
      project("p2", "Gate valve", { description: "Body of the 2 in gate valve.\nBolted bonnet.", unitSystem: "us-in" }),
    ],
    trashRetentionDays: 30,
  };
}

function job(id: string, seconds: number, finishedAt: Date | null): UsageJob {
  return {
    id,
    type: "solve",
    lane: "standard",
    status: finishedAt === null ? "running" : "succeeded",
    queuedAt: (finishedAt ?? new Date()).toISOString(),
    finishedAt: finishedAt === null ? null : finishedAt.toISOString(),
    measuredSeconds: finishedAt === null ? null : seconds,
    seconds: finishedAt === null ? 0 : seconds,
    notCounted: finishedAt === null ? "in_progress" : null,
    run: { id: `r-${id}`, simulationId: "s1", simulationName: "Static" },
    mesh: null,
  };
}

const now = new Date();
const JOBS = [
  job("j1", 90, now),
  job("j2", 45, new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 5)),
  job("j3", 600, new Date(now.getFullYear(), now.getMonth() - 1, 15)),
  job("j4", 0, null),
];

const profile = {
  id: "a",
  login: "alice",
  name: "Alice (test user)",
  email: null,
  picture: null,
  defaultUnitSystem: "us-in",
  titleBlock: { preparedBy: "", checkedBy: "", approvedBy: "" },
  interfaceMode: "advanced",
  // Shown the first-run overlay already (M19.14a), so the start page opens on Projects.
  firstRunSeenAt: T0,
  signIn: "password",
  createdAt: T0,
};

type Reply = { status: number; body?: unknown };
type Routes = Record<string, Reply>;

const alice = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };

/**
 * Answers fetch calls by "METHOD /path?query", or by "METHOD /path" when the query is not listed
 * (the meter's route carries the browser's midnight). Anything else is a 404.
 */
function serve(listed: Routes) {
  const routes: Routes = {
    "GET /api/health": { status: 200, body: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": { status: 200, body: { user: alice } },
    "GET /api/profile": { status: 200, body: { profile } },
    "GET /api/projects": { status: 200, body: home() },
    "GET /api/examples": { status: 200, body: { examples: [] } },
    "GET /api/usage": { status: 200, body: { usedTodaySeconds: 75, since: now.toISOString(), quota: null } },
    "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 735, jobs: JOBS } } },
    "GET /api/storage": {
      status: 200,
      body: { storage: { usedBytes: 5 * 1024 * 1024, trashBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] } },
    },
    ...listed,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = new URL(String(input), "http://localhost");
    const route = routes[`${method} ${url.pathname}${url.search}`] ?? routes[`${method} ${url.pathname}`];
    const reply = route ?? { status: 404, body: { error: `No route ${method} ${url.pathname}` } };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The workbench's own requests for project p, which has no geometry. */
function workbench(p: ProjectView): Routes {
  return {
    [`GET /api/projects/${p.id}`]: { status: 200, body: { project: p } },
    [`POST /api/projects/${p.id}/opened`]: { status: 200, body: { project: p } },
    [`GET /api/geometries?projectId=${p.id}`]: { status: 200, body: { geometries: [] } },
    "GET /api/jobs": { status: 200, body: { jobs: [] } },
  };
}

const sent = (fetchMock: ReturnType<typeof serve>, key: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => `${init?.method ?? "GET"} ${String(url)}` === key)
    .map(([, init]) => (init?.body === undefined ? undefined : JSON.parse(String(init.body))));

const main = () => within(screen.getByRole("main"));
const sections = () => within(screen.getByRole("navigation", { name: "Home sections" }));
const dialog = () => within(screen.getByRole("dialog", { name: "New project" }));
const loaded = () => screen.findByRole("button", { name: /^My first project/ });

beforeEach(() => {
  window.history.replaceState(null, "", "/app");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the Usage area's month", () => {
  it("adds up the seconds of the jobs that finished since the start of the browser's month", () => {
    expect(localMonthStart(new Date(2026, 11, 10, 15, 30))).toEqual(new Date(2026, 11, 1));
    expect(usedSince(JOBS, localMonthStart(now))).toBe(135);
    expect(usedSince(JOBS, new Date(0))).toBe(735);
    expect(usedSince([], localMonthStart(now))).toBe(0);
  });
});

describe("the start page", () => {
  it("shows the New area with its two working cards and no planned one (M25.10a, ADR-348 item 5)", async () => {
    serve({});
    render(<App />);
    await loaded();
    const area = within(main().getByRole("region", { name: "New" }));
    const cards = area.getAllByRole("button");
    expect(cards.map((card) => card.querySelector(".home-start-name")?.childNodes[0]?.textContent)).toEqual([
      "Import a STEP file",
      "Start from an example",
    ]);
    expect(area.queryByText("Create in Triya Solid")).toBeNull();
    expect(area.queryByText("planned")).toBeNull();
    expect((cards[0] as HTMLButtonElement).disabled).toBe(false);
    expect((cards[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it("links the documentation in a tab of its own (M24.29)", async () => {
    serve({});
    render(<App />);
    await loaded();
    const link = within(screen.getByRole("banner")).getByRole("link", { name: "Docs" });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/app/docs", "_blank"]);
  });

  it("shows solver time used today and this month and storage used, and opens the Usage page", async () => {
    serve({});
    render(<App />);
    await loaded();
    expect((await screen.findByTestId("usage-today")).textContent).toBe("1:15");
    // 90 s finished now and 45 s just after the month began; 600 s of last month and a running job count nothing here.
    expect(screen.getByTestId("usage-month").textContent).toBe("2:15");
    expect(screen.getByTestId("usage-storage").textContent).toBe("5 MiB");
    expect(sections().getByRole("heading", { name: "Usage" })).toBeTruthy();
    fireEvent.click(sections().getByRole("button", { name: "Open the Usage page" }));
    expect(await screen.findByRole("region", { name: "Usage" })).toBeTruthy();
  });

  it("shows the storage limit and no notice while under it with nothing going soon", async () => {
    serve({});
    render(<App />);
    await loaded();
    expect((await screen.findByTestId("usage-storage-limit")).textContent).toBe("2 GiB");
    expect(screen.queryByTestId("usage-over-limit")).toBeNull();
    expect(screen.queryByTestId("usage-raw-going")).toBeNull();
  });

  it("says when the user is over the storage limit and when raw output goes soon (M23.5, ADR-322)", async () => {
    const day = 86_400_000;
    const keptUntil = (days: number) => new Date(now.getTime() + days * day).toISOString();
    const run = (id: string, kept: string | null, pinned = false) => ({
      id,
      simulationId: "s",
      simulationName: "Static",
      startedAt: T0,
      bytes: 1024,
      pinned,
      keptUntil: kept,
    });
    serve({
      "GET /api/storage": {
        status: 200,
        body: {
          storage: {
            usedBytes: 4 * 1024 ** 3,
            trashBytes: 1024 ** 3,
            freeBytes: 2 * 1024 ** 3,
            retentionDays: 14,
            noticeDays: 3,
            parts: [],
            runs: [run("r3", keptUntil(10)), run("r2", keptUntil(2)), run("r1", keptUntil(1)), run("r0", null, true)],
          },
        },
      },
    });
    render(<App />);
    await loaded();
    // What is in the trash does not count against the limit.
    expect((await screen.findByTestId("usage-storage")).textContent).toBe("3 GiB");
    expect(screen.getByTestId("usage-over-limit").textContent).toBe(
      "Over the storage limit: new uploads and runs are refused until you free space.",
    );
    expect(screen.getByTestId("usage-raw-going").textContent).toBe(
      `Raw solver output of 2 runs is removed after ${localDay(keptUntil(1))} unless pinned.`,
    );
  });

  it("says the user is at the storage limit when what counts equals it, which is refused as over it is", async () => {
    serve({
      "GET /api/storage": {
        status: 200,
        body: {
          storage: { usedBytes: 3 * 1024 ** 3, trashBytes: 1024 ** 3, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] },
        },
      },
    });
    render(<App />);
    await loaded();
    expect((await screen.findByTestId("usage-storage")).textContent).toBe("2 GiB");
    expect(screen.getByTestId("usage-over-limit").textContent).toBe(
      "At the storage limit: new uploads and runs are refused until you free space.",
    );
    expect(screen.queryByTestId("usage-raw-going")).toBeNull();
  });

  it("says what to do when the usage cannot be read", async () => {
    serve({ "GET /api/storage": { status: 500, body: { error: "Storage is not reachable." } } });
    render(<App />);
    await loaded();
    expect(await sections().findByText(/Your usage could not be read just now/)).toBeTruthy();
  });

  it("has Projects, Examples and Verification tabs; the last two say the server holds none yet", async () => {
    serve({});
    render(<App />);
    await loaded();
    const tabs = within(main().getByRole("tablist", { name: "Start page" }));
    expect(tabs.getAllByRole("tab").map((t) => [t.textContent, t.getAttribute("aria-selected")])).toEqual([
      ["Projects", "true"],
      ["Examples", "false"],
      ["Verification", "false"],
    ]);
    expect(sections().getByRole("button", { name: "Recent" }).getAttribute("aria-current")).toBe("page");

    fireEvent.click(tabs.getByRole("tab", { name: "Examples" }));
    expect(tabs.getByRole("tab", { name: "Examples" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("main", { name: "Examples" })).toBeTruthy();
    expect(main().getByRole("tabpanel").textContent).toContain("This site holds no examples yet.");
    expect(main().queryByRole("button", { name: "New project" })).toBeNull();
    // The side bar's sections belong to the Projects tab.
    expect(sections().getByRole("button", { name: "Recent" }).getAttribute("aria-current")).toBeNull();

    fireEvent.click(tabs.getByRole("tab", { name: "Verification" }));
    expect(main().getByRole("tabpanel").textContent).toContain("This site holds no verification cases yet.");
    expect(main().getByRole("tabpanel").textContent).toContain("what it compares with reference values");

    // A section of the side bar goes back to the Projects tab.
    fireEvent.click(sections().getByRole("button", { name: "My projects" }));
    expect(tabs.getByRole("tab", { name: "Projects" }).getAttribute("aria-selected")).toBe("true");
    expect(main().getByRole("heading", { name: "My projects" })).toBeTruthy();
  });

  it("goes to the Examples tab from Start from an example", async () => {
    serve({});
    render(<App />);
    await loaded();
    fireEvent.click(main().getByRole("button", { name: /^Start from an example/ }));
    expect(main().getByRole("tab", { name: "Examples" }).getAttribute("aria-selected")).toBe("true");
    expect(main().getByText("This site holds no examples yet.")).toBeTruthy();
  });

  it("shows a project's description in its details", async () => {
    serve({});
    render(<App />);
    await loaded();
    fireEvent.click(sections().getByRole("button", { name: "My projects" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Gate valve/ }));
    const details = within(screen.getByRole("complementary", { name: "Details" }));
    expect(details.getByText("Description").nextElementSibling?.textContent).toBe("Body of the 2 in gate valve.\nBolted bonnet.");
  });
});

describe("the new-project dialog", () => {
  it("asks for title, description, default unit system and starting point, and makes and opens the project", async () => {
    const made = project("p9", "Valve body", { description: "Cast body", unitSystem: "si" });
    const fetchMock = serve({ "POST /api/projects": { status: 201, body: { project: made } }, ...workbench(made) });
    render(<App />);
    await loaded();
    fireEvent.click(main().getByRole("button", { name: /^Import a STEP file/ }));
    expect(dialog().getByRole("heading", { name: "New project" })).toBeTruthy();
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("New project");
    // The profile's unit system is offered first, once it is read.
    await waitFor(() => expect((dialog().getByLabelText("Default unit system") as HTMLSelectElement).value).toBe("us-in"));
    const group = within(dialog().getByRole("group", { name: "Starting point" }));
    expect((group.getByRole("radio", { name: /Import a STEP file/ }) as HTMLInputElement).checked).toBe(true);
    const example = group.getByRole("radio", { name: /Start from an example/ }) as HTMLInputElement;
    expect(example.disabled).toBe(true);
    expect(group.getByText(NO_EXAMPLES_YET)).toBeTruthy();
    expect(dialog().getByText("In My projects. Every project is private to you.")).toBeTruthy();

    fireEvent.change(dialog().getByLabelText("Title"), { target: { value: "Valve body" } });
    fireEvent.change(dialog().getByLabelText("Description"), { target: { value: "  Cast body  " } });
    fireEvent.change(dialog().getByLabelText("Default unit system"), { target: { value: "si" } });
    fireEvent.click(dialog().getByRole("button", { name: "Create and open" }));
    expect(await screen.findByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
    expect(window.location.pathname).toBe("/app/p/p9");
    expect(sent(fetchMock, "POST /api/projects")).toEqual([{ name: "Valve body", folderId: null, description: "Cast body", unitSystem: "si" }]);
  });

  it("starts a project from a STEP file dropped anywhere on the page, and uploads it as the project opens (M22.24)", async () => {
    const made = project("p9", "Pump support", { unitSystem: "us-in" });
    const fetchMock = serve({
      "POST /api/projects": { status: 201, body: { project: made } },
      ...workbench(made),
      "POST /api/geometries?name=Pump%20support.step&projectId=p9": { status: 500, body: { error: "Out of room." } },
    });
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
    await loaded();
    drag([new File(["solid"], "Pump support.stl")]);
    expect(screen.getByText("Pump support.stl is not a STEP file. Drop a .step or .stp file, which every CAD program can export.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    const file = new File(["ISO-10303-21;"], "Pump support.step");
    drag([file], true);
    expect(screen.getByText("Drop the STEP file to start a project from it")).toBeTruthy();
    drag([file]);
    // The dialog says what will be uploaded and takes the project's title from the file's name.
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("Pump support");
    expect(dialog().getByText("Pump support.step is uploaded as the project opens.")).toBeTruthy();
    await waitFor(() => expect((dialog().getByLabelText("Default unit system") as HTMLSelectElement).value).toBe("us-in"));
    fireEvent.click(dialog().getByRole("button", { name: "Create and open" }));
    expect(await screen.findByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
    const uploads = () => fetchMock.mock.calls.filter(([url, init]) => init?.method === "POST" && String(url).startsWith("/api/geometries?"));
    await waitFor(() => expect(uploads()).toHaveLength(1));
    expect(uploads()[0]?.[1]?.body).toBe(file);
  });

  it("forgets a dropped file once its dialog is cancelled (M22.24)", async () => {
    serve({});
    render(<App />);
    await loaded();
    drag([new File(["ISO-10303-21;"], "Pump support.step")]);
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    fireEvent.click(main().getByRole("button", { name: "New project" }));
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("New project");
    expect(dialog().queryByText(/is uploaded as the project opens/)).toBeNull();
  });

  it("sends the profile's unit system when it is kept, and no description when none is given", async () => {
    const made = project("p9", "New project", { unitSystem: "us-in" });
    const fetchMock = serve({ "POST /api/projects": { status: 201, body: { project: made } }, ...workbench(made) });
    render(<App />);
    await loaded();
    fireEvent.click(main().getByRole("button", { name: "New project" }));
    await waitFor(() => expect((dialog().getByLabelText("Default unit system") as HTMLSelectElement).value).toBe("us-in"));
    fireEvent.click(dialog().getByRole("button", { name: "Create and open" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p9"));
    expect(sent(fetchMock, "POST /api/projects")).toEqual([{ name: "New project", folderId: null, unitSystem: "us-in" }]);
  });

  it("closes on Cancel and on Escape, and cannot be sent without a title", async () => {
    const fetchMock = serve({});
    render(<App />);
    await loaded();
    fireEvent.click(main().getByRole("button", { name: "New project" }));
    fireEvent.change(dialog().getByLabelText("Title"), { target: { value: "   " } });
    expect((dialog().getByRole("button", { name: "Create and open" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(main().getByRole("button", { name: /^Import a STEP file/ }));
    fireEvent.keyDown(dialog().getByLabelText("Title"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent(fetchMock, "POST /api/projects")).toEqual([]);
  });

  it("keeps Tab inside the dialog, which is modal", async () => {
    serve({});
    render(<App />);
    await loaded();
    fireEvent.click(main().getByRole("button", { name: "New project" }));
    const title = dialog().getByLabelText("Title");
    const create = dialog().getByRole("button", { name: "Create and open" });
    create.focus();
    fireEvent.keyDown(create, { key: "Tab" });
    expect(document.activeElement).toBe(title);
    fireEvent.keyDown(title, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(create);
  });

  it("shows the server's refusal in the dialog and stays open", async () => {
    serve({ "POST /api/projects": { status: 400, body: { error: "'cgs' is not a unit system. Use one of: metric-mm, si, us-in." } } });
    render(<App />);
    await loaded();
    fireEvent.click(main().getByRole("button", { name: "New project" }));
    fireEvent.click(dialog().getByRole("button", { name: "Create and open" }));
    expect((await dialog().findByRole("alert")).textContent).toBe("'cgs' is not a unit system. Use one of: metric-mm, si, us-in.");
    expect(window.location.pathname).toBe("/app");
  });

  it("opens from the app menu's New project, as the workbench asks for it", async () => {
    const p = project("p1", "My first project");
    serve(workbench(p));
    window.history.replaceState(null, "", "/app/p/p1");
    render(<App />);
    expect(await screen.findByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "App menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New project" }));
    expect(await screen.findByRole("dialog", { name: "New project" })).toBeTruthy();
    expect(window.location.pathname).toBe("/app");
  });
});
