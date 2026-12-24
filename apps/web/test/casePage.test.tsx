// SPDX-License-Identifier: AGPL-3.0-or-later
// A verification case's page (M21.6, SPEC 19.6 "A case's page", ADR-301): what the case checks and
// where its reference values come from (its reference.md, as the repository holds it), ClearFEA's
// result and the difference on the server's stored run, the convergence table, the stored run's
// versions and date; for a visitor where the server serves them and for anyone signed in; nothing
// written; back to the Verification tab and on to the read-only workbench.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Example, RunView, SimulationSpec } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { meshLine, versionsOf } from "../src/home/CasePage";
import { caseFolder, caseSummary, caseText, pageText } from "../src/home/caseTexts";
import { casePath, drawnByApp, pageOf } from "../src/pages";

const ROOT = join(__dirname, "../../..");
/** Verdict words (SPEC 1.6 item 4), as words.test.ts reads them. */
const VERDICTS = /\b(pass|passes|passed|passing|fail|fails|failed|failing|compliant|compliance|non-compliant|acceptable|unacceptable|approved|rejected|ok|okay|good|bad)\b/gi;
const T0 = "2026-12-10T12:00:00.000Z";

const alice = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };

const V01: Example = {
  id: "V-01",
  kind: "verification",
  title: "Thick cylinder, internal pressure",
  summary: "Checks fixed support, pressure, mixed input units against reference values.",
  analysis: "linear_static",
  fingerprint: "0".repeat(64),
  projectId: "sys-p1",
  simulationId: "sys-s1",
  runId: "sys-r1",
  estimatedSeconds: 14,
  usedSeconds: 9,
  checks: [
    { name: "STEP length unit detected", expected: "mm", found: "mm", error: "", tolerance: "equal", ok: true },
    {
      name: "Hoop-dominated von Mises stress at the bore",
      expected: "32.187 MPa",
      found: "31.817 MPa (312 vertices)",
      error: "-1.15 %",
      tolerance: "3 %",
      ok: true,
    },
    { name: "Radial displacement of the bore", expected: "0.0058 mm", found: "0.0057975 mm (312 vertices)", error: "-0.04 %", tolerance: "1 %", ok: true },
  ],
  loadedAt: "2026-12-12T08:00:00.000Z",
  lastFailure: null,
};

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

const PLATE: Example = { ...V01, id: "plate-with-hole", kind: "example", title: "Plate with a hole" };

const spec: SimulationSpec = {
  version: 1,
  analysis: "linear_static",
  geometryId: "sys-g1",
  bodies: [{ tag: 1, material: "material-1" }],
  materials: [{ id: "material-1", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 }],
  supports: [{ id: "fixed", type: "fixed", name: "Fixed end", faces: [3] }],
  loads: [{ id: "pressure", type: "pressure", name: "Pressure", faces: [7], magnitude: { value: 100, unit: "bar" } }],
  mesh: { size: { value: 1, unit: "cm" }, order: 2 },
  solver: "pastix",
};

const run: RunView = {
  id: "sys-r1",
  simulationId: "sys-s1",
  number: 1,
  meshId: "sys-m1",
  spec,
  mesh: { size: { value: 1, unit: "cm" }, order: 2, nodeCount: 18_320, elementCount: 11_045 },
  software: { clearfea: "0.0.0+d9d394b", deckFormat: 5, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
  files: ["deck.inp", "solver.log", "surface.bin", "fields.bin", "nodes.bin"],
  slot: { slotClass: "solve", host: null },
  estimate: null,
  stopLimit: null,
  usage: { seconds: 9, counted: true },
  status: "succeeded",
  stage: null,
  progress: null,
  problem: null,
  failure: null,
  result: {
    nodes: 18_320,
    displacement: { max: { value: 1e-5, node: 1, position: [0, 0, 0] } },
    vonMises: { min: { value: 1e7, node: 2, position: [0, 0, 0] }, max: { value: 3.3e7, node: 3, position: [0, 0, 0] } },
    reactions: [{ supportId: "fixed", force: [0, 0, 0] }],
    software: { calculix: "2.21" },
  },
  createdAt: "2026-12-11T09:00:00.000Z",
  finishedAt: "2026-12-11T09:00:30.000Z",
  rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
};

type Reply = { status: number; body?: unknown };

function capabilities(visitorExamples: boolean): Reply {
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

/** Answers fetch by "METHOD /path"; anything else is a 404. A signed-in user unless a test says otherwise. */
function serve(listed: Record<string, Reply>) {
  const routes: Record<string, Reply> = {
    "GET /api/health": { status: 200, body: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": { status: 200, body: { user: alice } },
    "GET /api/session/options": { status: 200, body: { mode: "local", users: [] } },
    "GET /api/capabilities": capabilities(true),
    "GET /api/profile": { status: 200, body: { profile } },
    "GET /api/projects": { status: 200, body: { folders: [], projects: [], trashRetentionDays: 30 } },
    "GET /api/usage": { status: 200, body: { usedTodaySeconds: 0, since: T0, quota: null } },
    "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
    "GET /api/storage": { status: 200, body: { storage: { usedBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, parts: [], runs: [] } } },
    "GET /api/examples": { status: 200, body: { examples: [PLATE, V01] } },
    "GET /api/visit/V-01/run": { status: 200, body: { run } },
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
const requested = (fetchMock: ReturnType<typeof serve>) =>
  fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${new URL(String(url), "http://localhost").pathname}`);

function open(id = "V-01") {
  window.history.replaceState(null, "", casePath(id));
  render(<App />);
}

/** Every case folder of the repository: its id from case.yaml and its folder. */
function caseFolders(): { id: string; folder: string; root: string }[] {
  return ["cases", "acceptance"].flatMap((root) =>
    readdirSync(join(ROOT, "verification", root), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const yaml = readFileSync(join(ROOT, "verification", root, d.name, "case.yaml"), "utf8");
        const id = /^id:\s*(\S+)/m.exec(yaml)?.[1] ?? "";
        return { id, folder: d.name, root };
      }),
  );
}

beforeEach(() => {
  forgetCapabilities();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the address of a case's page", () => {
  it("is /app/verification/<id>, read back by the pages", () => {
    expect(casePath("V-01")).toBe("/app/verification/V-01");
    expect(pageOf("/app/verification/V-01")).toEqual({ kind: "case", id: "V-01" });
    expect(pageOf("/app/verification/A/")).toEqual({ kind: "case", id: "A" });
    expect(pageOf("/app/verification/%E0%A4%A")).toEqual({ kind: "missing" });
    expect(pageOf("/app/verification")).toEqual({ kind: "missing" });
  });

  it("is drawn by the workbench's App when the address is opened directly", () => {
    expect(drawnByApp(pageOf(casePath("V-01")))).toBe(true);
    expect(drawnByApp(pageOf(casePath("A")))).toBe(true);
    for (const path of ["/app", "/app/s/V-01", "/app/p/p1", "/app/p/p1/page"]) expect(drawnByApp(pageOf(path)), path).toBe(true);
    for (const path of ["/", "/share/abc", "/app/verification", "/nowhere"]) expect(drawnByApp(pageOf(path)), path).toBe(false);
  });
});

describe("the write-ups the web app carries", () => {
  it("has one for every verification case and both acceptance cases, found by the case's id", async () => {
    const folders = caseFolders();
    expect(folders.length).toBeGreaterThan(50);
    expect(folders.filter((f) => f.root === "acceptance").map((f) => f.id)).toEqual(["A", "B"]);
    for (const { id, folder } of folders) {
      expect(caseFolder(id), id).toBe(folder);
      const text = await caseText(id);
      expect(text, id).toBe(readFileSync(join(ROOT, "verification", folder.startsWith("V-") ? "cases" : "acceptance", folder, "reference.md"), "utf8"));
    }
    expect(caseFolder("V-99")).toBeNull();
    expect(await caseText("V-99")).toBeNull();
  });

  it("each says what is checked, where the references come from and has a convergence table", async () => {
    for (const { id } of caseFolders()) {
      const text = (await caseText(id)) ?? "";
      expect(text, id).toMatch(/^## Model$/m);
      expect(text, id).toMatch(/^## (Closed form|Reference|Why the full tube's values hold)$/m);
      expect(text, id).toMatch(/^## Convergence$/m);
      expect(text, id).toMatch(/^\| Nodes \|/m);
      expect(text, id).toMatch(/^\| Elements \|/m);
    }
  });

  it("leaves out the file's own heading and each table's row that grades the other checks", () => {
    const text = [
      "# V-01 Thick cylinder: reference values",
      "",
      "## Model",
      "",
      "|  | Mesh 1 |",
      "| --- | --- |",
      "| Nodes | 10 |",
      "| Other rows of the case | pass |",
    ].join("\n");
    expect(pageText(text)).toBe(["", "## Model", "", "|  | Mesh 1 |", "| --- | --- |", "| Nodes | 10 |"].join("\n"));
  });
});

describe("what the page says of the stored run", () => {
  it("names its mesh and the versions that made it", () => {
    expect(meshLine(run)).toBe("1 cm, 11,045 elements, 18,320 nodes");
    expect(meshLine({ ...run, mesh: { ...run.mesh, size: null, nodeCount: null } })).toBe("11,045 elements, nodes not recorded");
    expect(versionsOf(run)).toEqual([
      { name: "ClearFEA", version: "0.0.0+d9d394b" },
      { name: "CalculiX", version: "2.21" },
      { name: "Gmsh", version: "4.15.2" },
      { name: "OpenCASCADE", version: "7.9.0" },
    ]);
    expect(versionsOf({ ...run, software: { ...run.software, occt: null, gmsh: null } }).map((v) => v.name)).toEqual(["ClearFEA", "CalculiX"]);
  });
});

describe("the page on a phone's screen (M25.13)", () => {
  // jsdom lays nothing out: that the page fits 390 px is held by E-19, in a browser.
  const css = readFileSync(join(__dirname, "../src/home/case.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("changes nothing from 1024 px, the frame's smallest width, and nothing on another page", () => {
    const parts = css.split(/^@media /m);
    expect(parts[0]?.trim(), "a rule outside a media query").toBe("");
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts.slice(1)) {
      const width = /^\(max-width: (\d+)px\) \{$/m.exec(part)?.[1];
      expect(Number(width), part.slice(0, 40)).toBeLessThan(1024);
      const selectors = [...part.matchAll(/^ {2}([^\s{}][^{}]*?)\s*\{$/gm)].flatMap((m) => (m[1] as string).split(/,\s*\n/));
      expect(selectors.length).toBeGreaterThan(0);
      expect(selectors.filter((selector) => !/^\s*(\.project-shell)?\.case-page\b/.test(selector))).toEqual([]);
    }
  });
});

describe("a case's page", () => {
  it("gives the case's checks with ClearFEA's result, the stored run's facts and the case's write-up", async () => {
    const fetchMock = serve({});
    open();
    const main = within(await screen.findByRole("main", { name: "Verification case" }));
    expect(await main.findByRole("heading", { level: 1, name: "V-01 Thick cylinder, internal pressure" })).toBeTruthy();
    // What the case is, in the words of its card (M25.12), and the browser tab named after it.
    expect(main.getByText(caseSummary("V-01") ?? "")).toBeTruthy();
    // The tab is named in an effect, which a busy machine runs after the heading is found.
    await waitFor(() => expect(document.title).toBe("V-01 Thick cylinder, internal pressure - ClearFEA"));

    const table = main.getByRole("table", { name: "ClearFEA's result" });
    const rows = within(table)
      .getAllByRole("row")
      .map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["Check", "Reference value", "ClearFEA's result", "Difference"],
      ["Hoop-dominated von Mises stress at the bore", "32.187 MPa", "31.817 MPa (312 vertices)", "-1.15 %"],
      ["Radial displacement of the bore", "0.0058 mm", "0.0057975 mm (312 vertices)", "-0.04 %"],
    ]);

    // The stored run's date, mesh and versions (SPEC 19.6 "Kept current").
    await waitFor(() => expect(main.getByText("1 cm, 11,045 elements, 18,320 nodes")).toBeTruthy());
    const pairs = [...main.getByLabelText("The stored run").querySelectorAll("div")].map((d) => [
      d.querySelector("dt")?.textContent,
      d.querySelector("dd")?.textContent,
    ]);
    expect(pairs.map(([name]) => name)).toEqual(["Analysis", "Last run", "Mesh", "Solver time", "ClearFEA", "CalculiX", "Gmsh", "OpenCASCADE"]);
    expect(pairs.find(([name]) => name === "Last run")?.[1]).toBe(new Date(run.finishedAt ?? "").toLocaleDateString(undefined, { dateStyle: "medium" }));
    expect(pairs.find(([name]) => name === "CalculiX")?.[1]).toBe("2.21");

    // The write-up: what is checked, the closed form, and the convergence table.
    expect(await main.findByRole("heading", { level: 2, name: "Model" })).toBeTruthy();
    expect(main.getByRole("heading", { level: 2, name: "Closed form" })).toBeTruthy();
    expect(main.getByRole("heading", { level: 2, name: "Convergence" })).toBeTruthy();
    expect(main.queryByText(/reference values$/)).toBeNull(); // the file's own heading is left out
    const convergence = main.getAllByRole("table").find((t) => t.textContent?.includes("Elements"));
    expect(convergence).toBeTruthy();
    expect(convergence?.textContent).not.toMatch(/Other rows of the case/);

    // Numbers, never a verdict (SPEC 1.6 item 4; the words of words.test.ts).
    expect(screen.getByRole("main", { name: "Verification case" }).textContent?.match(VERDICTS) ?? []).toEqual([]);

    // Nothing is written.
    expect(requested(fetchMock).filter((r) => !r.startsWith("GET "))).toEqual([]);
  });

  it("opens the case read-only in the workbench and goes back to the start page's Verification tab", async () => {
    serve({});
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Open in the workbench" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app/s/V-01"));
    cleanup();

    serve({});
    open();
    fireEvent.click(await screen.findByRole("button", { name: "All verification cases" }));
    await waitFor(() => expect(window.location.pathname).toBe("/app"));
    const tab = await screen.findByRole("tab", { name: "Verification" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
  });

  it("opens for a visitor where the server serves visitors, with Sign in in the title bar", async () => {
    const fetchMock = serve({ "GET /api/session": signedOut });
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "V-01 Thick cylinder, internal pressure" })).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Sign in" })).toBeTruthy();
    // The stored run is asked for by an effect of the render that drew the heading, which can run
    // after the heading is found.
    await waitFor(() => expect(requested(fetchMock)).toContain("GET /api/visit/V-01/run"));
    expect(requested(fetchMock)).not.toContain("GET /api/projects");
  });

  it.each([
    ["allowlist", "Sign in to copy and run it", "Sign in to copy it."],
    ["waitlist", "Request access to copy and run it", "Request access to copy it."],
    ["open", "Sign up to copy and run it", "Sign up to copy it."],
  ])("words a visitor's way in by who may get an account on a server whose access is %s (M22.1a)", async (access, button, line) => {
    const offered = capabilities(true);
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": { ...offered, body: { ...(offered.body as object), access } } });
    open();
    const about = await screen.findByRole("region", { name: "About the case" });
    expect(await within(about).findByRole("button", { name: button })).toBeTruthy();
    expect(about.textContent).toContain(line);
  });

  it("asks a visitor to sign in where the server serves no visitors", async () => {
    serve({ "GET /api/session": signedOut, "GET /api/examples": signedOut, "GET /api/capabilities": capabilities(false) });
    open();
    expect(await screen.findByRole("button", { name: "Back to the verification case" })).toBeTruthy();
    expect(screen.queryByRole("main", { name: "Verification case" })).toBeNull();
  });

  it("says when the server holds no such case, and an example's id is not a case", async () => {
    serve({});
    open("V-99");
    expect(await screen.findByText(/This site holds no verification case V-99\./)).toBeTruthy();
    cleanup();
    serve({});
    open("plate-with-hole");
    expect(await screen.findByText(/This site holds no verification case plate-with-hole\./)).toBeTruthy();
  });

  it("still gives the result when the stored run's record cannot be read", async () => {
    serve({ "GET /api/visit/V-01/run": { status: 500, body: { error: "The run could not be read." } } });
    open();
    expect(await screen.findByText(/The stored run's mesh and versions could not be read\. The run could not be read\./)).toBeTruthy();
    expect(screen.getByRole("table", { name: "ClearFEA's result" })).toBeTruthy();
  });

  it("greys Copy to my projects for an account held to reading, with its line's words (M22.2, ADR-339)", async () => {
    const words = "You are on the waiting list. See /waitlist for your place.";
    serve({ "GET /api/session": { status: 200, body: { user: { ...alice, standing: "waiting", standingMessage: words } } } });
    open();
    const line = await screen.findByRole("status", { name: "Account waiting for access" });
    expect(line.textContent).toBe(words);
    expect(within(line).getByRole("link").getAttribute("href")).toBe("/waitlist");
    const copy = await screen.findByRole("button", { name: "Copy to my projects" });
    expect((copy as HTMLButtonElement).disabled).toBe(true);
    expect(copy.getAttribute("title")).toBe(words);
    // The case is still read: it opens in the workbench.
    expect((screen.getByRole("button", { name: "Open in the workbench" }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();

    serve({});
    open();
    const offered = await screen.findByRole("button", { name: "Copy to my projects" });
    expect((offered as HTMLButtonElement).disabled).toBe(false);
    expect(offered.getAttribute("title")).toBeNull();
  });

  it("carries the line under the title bar of an account set to be deleted (M24.14, ADR-302)", async () => {
    const deletion = { deleteAfter: "2027-01-15T10:00:00.000Z", requestedBy: "user" };
    serve({ "GET /api/session": { status: 200, body: { user: { ...alice, deletion } } } });
    open();
    const line = await screen.findByRole("status", { name: "Account set to be deleted" });
    expect(line.textContent).toMatch(/^Your account is set to be deleted after 2027-01-15 10:00 UTC, as you asked\. You can read your work but not change it\./);
    cleanup();

    serve({});
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "V-01 Thick cylinder, internal pressure" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Account set to be deleted" })).toBeNull();
  });
});
