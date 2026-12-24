// SPDX-License-Identifier: AGPL-3.0-or-later
// The Usage, Profile and Admin pages' addresses (M22.25, ADR-406): Back leaves one for the page
// beneath, which is as it was; a reload opens the same two again; an address typed in lies over the
// start page; and what the browser's tab says on each page (layout/tabTitle.ts).

import type { SessionUser } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { pathBeneath, sheetOf, sheetPath } from "../src/sheets";
import { visitedExample } from "../src/visit/address";

const T0 = "2026-12-24T08:00:00.000Z";
const alice: SessionUser = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };
const project = (id: string, name: string) => ({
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
});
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

/** Answers the reads of these pages; `session` is asked at every request, so a test can end it. */
function serve(session: () => SessionUser | null) {
  const listed: Record<string, unknown> = {
    "GET /api/health": { status: "ok", database: "ok", storage: "ok", commit: "development" },
    "GET /api/capabilities": {
      signIn: { providers: ["local"], challenge: null },
      access: "allowlist",
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
      links: {},
      commits: { workbench: "development" },
    },
    "GET /api/profile": { profile },
    "GET /api/profile/sessions": { listed: false, sessions: [] },
    "GET /api/report-branding": { branding: { companyName: "", logo: null } },
    "GET /api/projects": { folders: [], projects: [], trashRetentionDays: 30 },
    "GET /api/projects/p1": { project: project("p1", "Bracket") },
    "POST /api/projects/p1/opened": { project: project("p1", "Bracket") },
    "GET /api/geometries": { geometries: [] },
    "GET /api/simulations": { simulations: [] },
    "GET /api/projects/p1/jobs": { jobs: [] },
    "GET /api/examples": { examples: [] },
    "GET /api/usage": { usedTodaySeconds: 0, since: T0, quota: null },
    "GET /api/usage/jobs": { usage: { usedSeconds: 0, jobs: [] } },
    "GET /api/storage": {
      storage: { usedBytes: 0, trashBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] },
    },
  };
  const reply = (key: string): [number, unknown] => {
    const user = session();
    if (key === "GET /api/session") return user === null ? [401, { error: "Sign in to continue." }] : [200, { user }];
    if (key === "DELETE /api/session") return [204, null];
    if (key === "POST /api/session") return [200, { user: alice }];
    if (user === null && key.startsWith("GET /api/usage")) return [401, { error: "Your session has ended. Sign in again." }];
    return key in listed ? [200, listed[key]] : [404, { error: "No such route." }];
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const [status, body] = reply(`${init?.method ?? "GET"} ${new URL(String(input), "http://localhost").pathname}`);
      return new Response(body === null ? null : JSON.stringify(body), { status });
    }),
  );
}

const at = () => window.location.pathname;
const usage = () => screen.findByRole("region", { name: "Usage" });
const tree = () => screen.findByRole("navigation", { name: "Simulation tree" });
const workspaceTab = (name: string) => within(screen.getByRole("banner")).getByRole("tab", { name: new RegExp(`^${name}`) });
async function choose(item: string) {
  fireEvent.click(await screen.findByRole("button", { name: "User menu" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
/** The browser's Back, seen through: jsdom goes back in a task of its own, as a browser does. */
async function back() {
  const gone = new Promise((done) => window.addEventListener("popstate", done, { once: true }));
  await act(async () => {
    window.history.back();
    await gone;
  });
}

beforeEach(() => {
  document.title = "ClearFEA: cloud-based finite element analysis";
  window.history.pushState(null, "", "/app");
  window.history.pushState(null, "", "/app/p/p1");
  serve(() => alice);
});

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the addresses of the pages over a page", () => {
  it("are three, and the page beneath is the one the history entry keeps", () => {
    expect(sheetOf(sheetPath("usage"))).toBe("usage");
    expect(sheetOf("/app/profile/")).toBe("profile");
    expect(sheetOf("/app/admin")).toBe("admin");
    expect(sheetOf("/app/usages")).toBeNull();
    window.history.replaceState({ over: "/app/s/plate-with-hole" }, "", "/app/usage");
    expect(pathBeneath()).toBe("/app/s/plate-with-hole");
    // The example beneath is still read through its read-only routes.
    expect(visitedExample()).toBe("plate-with-hole");
    window.history.replaceState(null, "", "/app/usage");
    expect(pathBeneath()).toBe("/app");
    window.history.replaceState({ over: "/app/p/p1" }, "", "/app/p/p2");
    expect(pathBeneath()).toBe("/app/p/p2");
  });
});

describe("the browser's Back and a reload (launch check, item 18)", () => {
  it("leaves the Usage page for the project, as it was left", async () => {
    render(<App />);
    await tree();
    fireEvent.click(workspaceTab("Model"));
    await choose("Usage");
    await usage();
    expect(at()).toBe("/app/usage");
    await back();
    expect(at()).toBe("/app/p/p1");
    expect(screen.queryByRole("region", { name: "Usage" })).toBeNull();
    expect(workspaceTab("Model").getAttribute("aria-selected")).toBe("true");
    // The next step back is the start page, as before the Usage page was opened.
    await back();
    expect(await screen.findByRole("navigation", { name: "Home sections" })).toBeTruthy();
  });

  it("opens the same page over the same project after a reload", async () => {
    render(<App />);
    await tree();
    await choose("Profile");
    expect(at()).toBe("/app/profile");
    // A reload keeps the address and the history entry, and draws the app anew.
    cleanup();
    render(<App />);
    expect(await screen.findByRole("region", { name: "Profile" })).toBeTruthy();
    await tree();
    await back();
    expect(at()).toBe("/app/p/p1");
    expect(screen.queryByRole("region", { name: "Profile" })).toBeNull();
  });

  it("goes from one to the other in one step, and Close is that step back", async () => {
    render(<App />);
    await tree();
    await choose("Usage");
    await usage();
    await choose("Profile");
    expect(at()).toBe("/app/profile");
    const page = await screen.findByRole("region", { name: "Profile" });
    const steps = window.history.length;
    fireEvent.click(within(page).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Profile" })).toBeNull();
    await waitFor(() => expect(at()).toBe("/app/p/p1"));
    expect(window.history.length).toBe(steps);
    await tree();
  });

  it("lies over the start page when its address is typed in, and Close goes there", async () => {
    window.history.replaceState(null, "", "/app/usage");
    render(<App />);
    fireEvent.click(within(await usage()).getByRole("button", { name: "Close" }));
    expect(at()).toBe("/app");
    expect(screen.getByRole("navigation", { name: "Home sections" })).toBeTruthy();
  });

  it("asks for the sign-in first where nobody is signed in, and then opens the page asked for", async () => {
    let user: SessionUser | null = null;
    serve(() => user);
    window.history.replaceState(null, "", "/app/usage");
    render(<App />);
    expect(await screen.findByRole("main", { name: "Sign in" })).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Login"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "alice-local" } });
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Sign in" });
    await waitFor(() => expect(button.disabled).toBe(false));
    user = alice;
    fireEvent.click(button);
    expect(await usage()).toBeTruthy();
  });

  it("leaves the page beneath to the next sign-in after Sign out", async () => {
    render(<App />);
    await tree();
    await choose("Usage");
    await usage();
    await choose("Sign out");
    expect(await screen.findByRole("main", { name: "Sign in" })).toBeTruthy();
    await waitFor(() => expect(at()).toBe("/app/p/p1"));
  });

  it("has no Admin page for someone who is no admin", async () => {
    window.history.replaceState(null, "", "/app/admin");
    render(<App />);
    expect(await screen.findByRole("main", { name: "Page not found" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Admin" })).toBeNull();
  });
});

describe("the browser's tab (launch check, item 30)", () => {
  it("names the open project, the page over it, and the project again", async () => {
    render(<App />);
    await waitFor(() => expect(document.title).toBe("Bracket - ClearFEA"));
    await choose("Usage");
    await usage();
    expect(document.title).toBe("Usage - ClearFEA");
    await back();
    expect(document.title).toBe("Bracket - ClearFEA");
    await back();
    expect(document.title).toBe("ClearFEA: cloud-based finite element analysis");
  });

  it("keeps the name of the page over the project while the project is still being read", async () => {
    window.history.replaceState({ over: "/app/p/p1" }, "", "/app/usage");
    render(<App />);
    await usage();
    await screen.findByText("Bracket");
    expect(document.title).toBe("Usage - ClearFEA");
  });
});
