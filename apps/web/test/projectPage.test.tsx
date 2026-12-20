// SPDX-License-Identifier: AGPL-3.0-or-later
// The project page at /app/p/<id>/page (M19.5b, SPEC 13.8, ADR-198): reached from the start page
// and the app menu; its geometries, simulations, runs table, reports, share links and activity log.
import type { HomeResponse, ProjectActivity, ProjectPageResponse, ProjectPageRun, ProjectView } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { activityText, durationText, RUN_STATES, solverTimeText } from "../src/project/ProjectPage";

const T0 = "2026-12-01T10:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();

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

const housing = project("p2", "Pump housing", { description: "Cast housing of the 2 in pump.\nBolted cover." });

function home(): HomeResponse {
  return { folders: [], projects: [project("p1", "My first project"), housing], trashRetentionDays: 30 };
}

function run(number: number, over: Partial<ProjectPageRun>): ProjectPageRun {
  return {
    id: `r${number}`,
    simulationId: "s1",
    simulationName: "Bolt load",
    number,
    status: "succeeded",
    lane: "standard",
    queuedAt: at(10 * number),
    startedAt: at(10 * number + 1),
    finishedAt: at(10 * number + 2),
    durationSeconds: 75,
    solverSeconds: 75,
    copiedFrom: null,
    ...over,
  };
}

const RUNS: ProjectPageRun[] = [
  run(7, { status: "solving", finishedAt: null, durationSeconds: null, solverSeconds: null }),
  run(6, { status: "stopped", durationSeconds: 600, solverSeconds: 600 }),
  run(5, { status: "cancelled", startedAt: null, durationSeconds: null, solverSeconds: 0 }),
  run(4, { status: "failed", durationSeconds: 3725, solverSeconds: 0 }),
  run(3, { status: "failed", durationSeconds: 40, solverSeconds: 40 }),
  run(2, { startedAt: null, durationSeconds: null, solverSeconds: null, copiedFrom: { exampleId: "plate-with-hole", title: "Plate with a hole" } }),
  run(1, {}),
];

function line(minutes: number, kind: ProjectActivity["kind"], label: string, status: ProjectActivity["status"] = null): ProjectActivity {
  return { at: at(minutes), kind, label, status, geometryId: null, simulationId: null, runId: null };
}

function pageOf(over: Partial<ProjectPageResponse> = {}): ProjectPageResponse {
  return {
    project: housing,
    geometries: [{ id: "g1", name: "housing.step", status: "ready", sizeBytes: 2048, bodyCount: 1, faceCount: 42, createdAt: at(1) }],
    simulations: [
      { id: "s1", name: "Bolt load", geometryId: "g1", analysis: "linear_static", runCount: 7, createdAt: at(2), updatedAt: at(3) },
    ],
    runs: RUNS,
    reports: [
      {
        id: "rep1",
        runId: "r1",
        simulationId: "s1",
        simulationName: "Bolt load",
        runNumber: 1,
        status: "succeeded",
        sizeBytes: 1000,
        pdfSizeBytes: 2000,
        createdAt: at(13),
        finishedAt: at(14),
      },
      {
        id: "rep3",
        runId: "r3",
        simulationId: "s1",
        simulationName: "Bolt load",
        runNumber: 3,
        status: "making",
        sizeBytes: null,
        pdfSizeBytes: null,
        createdAt: at(33),
        finishedAt: null,
      },
    ],
    shareLinks: [{ runId: "r1", simulationId: "s1", simulationName: "Bolt load", runNumber: 1, createdAt: at(15) }],
    activity: [
      line(15, "share_link_made", "Bolt load, run 1"),
      line(12, "run_finished", "Bolt load, run 1", "succeeded"),
      line(10, "run_started", "Bolt load, run 1"),
      line(1, "geometry_uploaded", "housing.step"),
      line(0, "project_created", "Pump housing"),
    ],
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
  signIn: "password",
  createdAt: T0,
};

type Reply = { status: number; body?: unknown };

function serve(listed: Record<string, Reply>) {
  const routes: Record<string, Reply> = {
    "GET /api/health": { status: 200, body: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": { status: 200, body: { user: alice } },
    "GET /api/profile": { status: 200, body: { profile } },
    "GET /api/projects": { status: 200, body: home() },
    "GET /api/examples": { status: 200, body: { examples: [] } },
    "GET /api/usage": { status: 200, body: { usedTodaySeconds: 0, since: T0, quota: null } },
    "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
    "GET /api/storage": {
      status: 200,
      body: { storage: { usedBytes: 0, trashBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] } },
    },
    "GET /api/projects/p2/page": { status: 200, body: pageOf() },
    // The workbench of p2, which has no geometry.
    "GET /api/projects/p2": { status: 200, body: { project: housing } },
    "POST /api/projects/p2/opened": { status: 200, body: { project: housing } },
    "GET /api/geometries?projectId=p2": { status: 200, body: { geometries: [] } },
    "GET /api/simulations?projectId=p2": { status: 200, body: { simulations: [] } },
    "GET /api/projects/p2/jobs": { status: 200, body: { jobs: [] } },
    "GET /api/jobs": { status: 200, body: { jobs: [] } },
    ...listed,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = new URL(String(input), "http://localhost");
    const reply = routes[`${method} ${url.pathname}${url.search}`] ??
      routes[`${method} ${url.pathname}`] ?? { status: 404, body: { error: `No route ${method} ${url.pathname}` } };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const main = () => within(screen.getByRole("main", { name: "Project page" }));
const table = (name: string) => within(main().getByRole("table", { name }));
const rows = (name: string) =>
  table(name)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

beforeEach(() => {
  window.history.replaceState(null, "", "/app/p/p2/page");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the project page's words", () => {
  it("writes a run's duration on a clock and its solver time in seconds, as the Usage page does", () => {
    expect(RUNS.map((r) => [RUN_STATES[r.status], durationText(r), solverTimeText(r)])).toEqual([
      ["Solving", "", "Not counted yet"],
      ["Stopped at its limit", "10:00", "600 s"],
      ["Cancelled", "", "0 s"],
      ["Failed", "1:02:05", "0 s"],
      ["Failed", "0:40", "40 s"],
      ["Finished", "", "None, copied"],
      ["Finished", "1:15", "75 s"],
    ]);
  });

  it("writes every kind of activity line in plain words", () => {
    const words = (kind: ProjectActivity["kind"], label: string, status: ProjectActivity["status"] = null) =>
      activityText(line(0, kind, label, status));
    expect([
      words("project_created", "Pump housing"),
      words("geometry_uploaded", "housing.step"),
      words("simulation_created", "Bolt load"),
      words("mesh_started", "housing.step"),
      words("mesh_finished", "housing.step", "succeeded"),
      words("mesh_finished", "housing.step", "failed"),
      words("run_started", "Bolt load, run 1"),
      words("run_finished", "Bolt load, run 1", "succeeded"),
      words("run_finished", "Bolt load, run 2", "stopped"),
      words("run_finished", "Bolt load, run 3", "cancelled"),
      words("run_copied", "Bolt load, run 4"),
      words("report_asked", "Bolt load, run 1"),
      words("report_finished", "Bolt load, run 1", "succeeded"),
      words("report_finished", "Bolt load, run 1", "failed"),
      words("share_link_made", "Bolt load, run 1"),
    ]).toEqual([
      "Project Pump housing made",
      "Geometry housing.step uploaded",
      "Simulation Bolt load made",
      "Mesh of housing.step started",
      "Mesh of housing.step made",
      "Mesh of housing.step failed",
      "Bolt load, run 1 queued",
      "Bolt load, run 1 finished",
      "Bolt load, run 2 was stopped at its limit",
      "Bolt load, run 3 was cancelled",
      "Bolt load, run 4 copied from an example, not solved",
      "Report of Bolt load, run 1 asked for",
      "Report of Bolt load, run 1 made",
      "Report of Bolt load, run 1 failed",
      "Share link made for Bolt load, run 1",
    ]);
  });
});

describe("the project page", () => {
  it("shows the project, its geometries and simulations, and a runs table with each run's state, lane, duration and solver time", async () => {
    serve({});
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Pump housing", level: 1 })).toBeTruthy();
    expect(main().getByText(/Cast housing of the 2 in pump/)).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByText("Project page: Pump housing")).toBeTruthy();
    expect(rows("Geometries")).toEqual([["housing.step", "Ready", "1", "42", expect.any(String)]]);
    expect(rows("Simulations")).toEqual([["Bolt load", "Linear static", "housing.step", "7", expect.any(String)]]);
    const runs = rows("Runs").map(([name, state, lane, , duration, used]) => [name, state, lane, duration, used]);
    expect(runs).toEqual([
      ["Bolt load, run 7", "Solving", "Standard", "", "Not counted yet"],
      ["Bolt load, run 6", "Stopped at its limit", "Standard", "10:00", "600 s"],
      ["Bolt load, run 5", "Cancelled", "Standard", "", "0 s"],
      ["Bolt load, run 4", "Failed", "Standard", "1:02:05", "0 s"],
      ["Bolt load, run 3", "Failed", "Standard", "0:40", "40 s"],
      ["Bolt load, run 2", "Finished · copied from Plate with a hole", "Standard", "", "None, copied"],
      ["Bolt load, run 1", "Finished", "Standard", "1:15", "75 s"],
    ]);
    // 600 + 40 + 75 seconds counted in all.
    const facts = within(main().getByRole("region", { name: "About the project" }));
    expect(facts.getByText("715 s")).toBeTruthy();
    // Only a finished run has results to open.
    expect(table("Runs").getAllByRole("button", { name: /^Open the results of/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Open the results of Bolt load, run 2",
      "Open the results of Bolt load, run 1",
    ]);
  });

  it("lists the latest report of each run with its downloads, the shared runs and the activity log", async () => {
    serve({});
    render(<App />);
    await screen.findByRole("heading", { name: "Pump housing", level: 1 });
    expect(rows("Reports").map(([run, state, , download]) => [run, state, download])).toEqual([
      ["Bolt load, run 1", "Made", "WordPDF"],
      ["Bolt load, run 3", "Being made", ""],
    ]);
    const word = table("Reports").getByRole("link", { name: "Word" });
    expect(word.getAttribute("href")).toBe("/api/runs/r1/report/docx?v=rep1");
    expect(table("Reports").getByRole("link", { name: "PDF" }).getAttribute("href")).toBe("/api/runs/r1/report/pdf?v=rep1");
    expect(rows("Share links").map(([run]) => run)).toEqual(["Bolt load, run 1"]);
    const activity = within(main().getByRole("list", { name: "Activity" }));
    expect(activity.getAllByRole("listitem").map((item) => item.querySelector("span")?.textContent)).toEqual([
      "Share link made for Bolt load, run 1",
      "Bolt load, run 1 finished",
      "Bolt load, run 1 queued",
      "Geometry housing.step uploaded",
      "Project Pump housing made",
    ]);
  });

  it("opens the workbench, a run's results and the start page", async () => {
    serve({});
    render(<App />);
    await screen.findByRole("heading", { name: "Pump housing", level: 1 });
    fireEvent.click(table("Runs").getByRole("button", { name: "Open the results of Bolt load, run 1" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p2"));
    expect(await screen.findByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
    window.history.replaceState(null, "", "/app/p/p2/page");
    cleanup();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open in the workbench" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p2"));
    cleanup();
    window.history.replaceState(null, "", "/app/p/p2/page");
    render(<App />);
    await screen.findByRole("heading", { name: "Pump housing", level: 1 });
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Start page" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app"));
  });

  it("says what each empty section needs", async () => {
    serve({
      "GET /api/projects/p2/page": {
        status: 200,
        body: pageOf({ geometries: [], simulations: [], runs: [], reports: [], shareLinks: [], activity: [line(0, "project_created", "Pump housing")] }),
      },
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Pump housing", level: 1 });
    for (const text of ["No geometry yet.", "No simulation yet.", "No run yet.", "No report yet.", "No run is shared."]) {
      expect(main().getByText(text)).toBeTruthy();
    }
    expect(main().queryByRole("table")).toBeNull();
  });

  it("keeps the workbench closed for a project in the trash", async () => {
    serve({
      "GET /api/projects/p2/page": { status: 200, body: pageOf({ project: { ...housing, deletedAt: at(100) } }) },
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Pump housing", level: 1 });
    expect((main().getByRole("button", { name: "Open in the workbench" }) as HTMLButtonElement).disabled).toBe(true);
    expect(main().getByRole("status").textContent).toMatch(/in the trash/);
    expect(table("Runs").queryAllByRole("button")).toEqual([]);
  });

  it("says why a project cannot be shown, and goes back to the start page", async () => {
    serve({ "GET /api/projects/p2/page": { status: 404, body: { error: "There is no project with that id in your account." } } });
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toBe("There is no project with that id in your account.");
    fireEvent.click(main().getByRole("button", { name: "Go to the start page" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app"));
  });
});

describe("the project page of an account set to be deleted (M24.14)", () => {
  it("says so under its title bar, and opens the Profile page from it", async () => {
    serve({
      "GET /api/session": { status: 200, body: { user: { ...alice, deletion: { deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "admin" } } } },
      "GET /api/report-branding": { status: 200, body: { branding: { companyName: "", logo: null } } },
      "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Pump housing", level: 1 })).toBeTruthy();
    const line = screen.getByRole("status", { name: "Account set to be deleted" });
    expect(line.textContent).toMatch(/^The site's administrator set your account to be deleted after 2027-01-15 10:00 UTC\. /);
    expect(line.previousElementSibling?.matches("header.app-header")).toBe(true);
    fireEvent.click(within(line).getByRole("button", { name: "Profile page" }));
    expect(await screen.findByRole("region", { name: "Profile" })).toBeTruthy();
  });
});

describe("the ways to the project page", () => {
  it("is offered in a project's details on the start page", async () => {
    window.history.replaceState(null, "", "/app");
    serve({});
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Pump housing/ }));
    const details = within(await screen.findByRole("region", { name: "Details of Pump housing" }));
    fireEvent.click(details.getByRole("button", { name: "Project page" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p2/page"));
    expect(await screen.findByRole("heading", { name: "Pump housing", level: 1 })).toBeTruthy();
  });

  it("is an item of the workbench's app menu", async () => {
    window.history.replaceState(null, "", "/app/p/p2");
    serve({});
    render(<App />);
    expect(await screen.findByRole("navigation", { name: "Simulation tree" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "App menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Project page" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/p/p2/page"));
    expect(await screen.findByRole("heading", { name: "Pump housing", level: 1 })).toBeTruthy();
  });
});
