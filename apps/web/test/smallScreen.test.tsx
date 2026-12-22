// SPDX-License-Identifier: AGPL-3.0-or-later
// Sign-in and what follows it on a phone (M25.16, ADR-395, SPEC 13.11): a short note stands in the
// place of every page laid out for a larger screen, with the account's own lines above it and the
// user menu's pages over it; a verification case's page and a visitor's start page are drawn as they
// are; Open it anyway opens the page and the note does not come back; a larger screen never sees it.
// The styles that fit these pages to a phone change nothing from 1024 px. jsdom lays nothing out:
// that they fit 390 px is held by E-14, in a browser.

import type { SessionUser } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { SMALL_SCREEN_TITLE, smallScreenWords } from "../src/layout/SmallScreenPage";
import { onPhone } from "../src/layout/smallScreen";

const T0 = "2026-12-22T12:00:00.000Z";
const DELETE_AFTER = "2027-01-21T09:30:00.000Z";
const active: SessionUser = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };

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

/** Answers the reads of these pages for this person, or for a visitor; anything else is a 404. */
function serve(user: SessionUser | null) {
  const routes: Record<string, { status: number; body: unknown }> = {
    "GET /api/health": { status: 200, body: { status: "ok", database: "ok", storage: "ok", commit: "development" } },
    "GET /api/session": user === null ? { status: 401, body: { error: "Sign in to continue." } } : { status: 200, body: { user } },
    "GET /api/capabilities": {
      status: 200,
      body: {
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
    },
    "GET /api/profile": {
      status: 200,
      body: { profile: user?.deletion === undefined ? profile : { ...profile, deletion: { requestedAt: T0, deleteAfter: DELETE_AFTER } } },
    },
    "GET /api/profile/sessions": { status: 200, body: { listed: false, sessions: [] } },
    "GET /api/report-branding": { status: 200, body: { branding: { companyName: "", logo: null } } },
    "GET /api/projects": { status: 200, body: { folders: [], projects: [], trashRetentionDays: 30 } },
    "GET /api/examples": { status: 200, body: { examples: [] } },
    "GET /api/usage": { status: 200, body: { usedTodaySeconds: 0, since: T0, quota: null } },
    "GET /api/usage/jobs": { status: 200, body: { usage: { usedSeconds: 0, jobs: [] } } },
    "GET /api/storage": {
      status: 200,
      body: { storage: { usedBytes: 0, trashBytes: 0, freeBytes: 2 * 1024 ** 3, retentionDays: 14, noticeDays: 3, parts: [], runs: [] } },
    },
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const reply = routes[`${init?.method ?? "GET"} ${url.pathname}`] ?? { status: 404, body: { error: "No such route." } };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return () => fetchMock.mock.calls.map(([input]) => new URL(String(input), "http://localhost").pathname);
}

/** Gives the page this screen, in CSS pixels, as a phone (or a laptop) has it. */
function onScreen(width: number, height: number) {
  vi.stubGlobal("screen", { width, height });
}

const note = () => screen.queryByRole("heading", { name: SMALL_SCREEN_TITLE });

beforeEach(() => {
  forgetCapabilities();
  window.history.replaceState(null, "", "/app");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("which screens are a phone's", () => {
  it("goes by the screen's shorter side, however the phone is held", () => {
    for (const [width, height] of [[390, 844], [844, 390], [320, 568], [480, 1040]] as const) expect(onPhone({ width, height }), `${width} by ${height}`).toBe(true);
    // The smallest tablets, an unfolded phone, a laptop, and a laptop's screen at twice its size.
    for (const [width, height] of [[600, 960], [744, 1133], [674, 841], [1366, 768], [960, 540]] as const) expect(onPhone({ width, height }), `${width} by ${height}`).toBe(false);
  });

  it("does not take a browser that gives no size for a phone", () => {
    expect(onPhone({ width: 0, height: 0 })).toBe(false);
  });
});

describe("the note in the workbench's place on a phone", () => {
  it("stands on the start page after sign-in, which reads no project behind it", async () => {
    onScreen(390, 844);
    const read = serve(active);
    render(<App />);
    expect(await screen.findByRole("heading", { name: SMALL_SCREEN_TITLE })).toBeTruthy();
    expect(screen.getByText(smallScreenWords(true))).toBeTruthy();
    expect(screen.queryByRole("status", { name: /^Account/ })).toBeNull();
    expect(read()).not.toContain("/api/projects");
  });

  it.each(["/app/p/p1", "/app/p/p1/page", "/app/s/plate-with-hole"])("stands at %s", async (path) => {
    onScreen(390, 844);
    window.history.replaceState(null, "", path);
    serve(active);
    render(<App />);
    expect(await screen.findByRole("heading", { name: SMALL_SCREEN_TITLE })).toBeTruthy();
  });

  it("tells a visitor at an example the same, without an account to sign in with, beside Sign in", async () => {
    onScreen(390, 844);
    window.history.replaceState(null, "", "/app/s/plate-with-hole");
    serve(null);
    render(<App />);
    expect(await screen.findByText(smallScreenWords(false))).toBeTruthy();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("main", { name: "Sign in" })).toBeTruthy();
  });

  it("leaves a case's page and a visitor's start page as they are", async () => {
    onScreen(390, 844);
    window.history.replaceState(null, "", "/app/verification/V-24");
    serve(active);
    render(<App />);
    expect(await screen.findByRole("main", { name: "Verification case" })).toBeTruthy();
    expect(note()).toBeNull();
    cleanup();
    window.history.replaceState(null, "", "/app");
    serve(null);
    render(<App />);
    expect(await screen.findByRole("tablist", { name: "Start page" })).toBeTruthy();
    expect(note()).toBeNull();
  });

  it("has what a held account is told above it, a server's address as a link", async () => {
    onScreen(390, 844);
    serve({ ...active, standing: "waiting", standingMessage: "You are on the waiting list. Where you stand: /waitlist" });
    render(<App />);
    const line = await screen.findByRole("status", { name: "Account waiting for access" });
    expect(within(line).getByRole("link", { name: "/waitlist" })).toBeTruthy();
    expect(line.compareDocumentPosition(note() as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens the Profile page, where a deletion is cancelled, over it from the deletion's line", async () => {
    onScreen(390, 844);
    serve({ ...active, deletion: { deleteAfter: DELETE_AFTER, requestedBy: "user" } });
    render(<App />);
    const line = await screen.findByRole("status", { name: "Account set to be deleted" });
    fireEvent.click(within(line).getByRole("button", { name: "Profile page" }));
    expect(await screen.findByRole("button", { name: "Cancel the deletion" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(note()).toBeTruthy();
  });

  it("opens the page anyway when asked, and does not come back", async () => {
    onScreen(390, 844);
    serve(active);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open it anyway" }));
    expect(await screen.findByRole("tablist", { name: "Start page" })).toBeTruthy();
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(note()).toBeNull();
  });

  it("goes when a folding phone is opened, and stays away when it is closed over the workbench", async () => {
    onScreen(412, 960);
    serve(active);
    render(<App />);
    await screen.findByRole("heading", { name: SMALL_SCREEN_TITLE });
    onScreen(720, 840);
    act(() => void window.dispatchEvent(new Event("resize")));
    await waitFor(() => expect(note()).toBeNull());
    onScreen(412, 960);
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(note()).toBeNull();
  });

  it("is never on a larger screen, however narrow the window", async () => {
    onScreen(1440, 900);
    vi.stubGlobal("innerWidth", 390);
    serve(active);
    render(<App />);
    expect(await screen.findByRole("tablist", { name: "Start page" })).toBeTruthy();
    expect(note()).toBeNull();
  });
});

describe("the styles of the pages that read on a phone", () => {
  const css = (path: string) => readFileSync(join(__dirname, "../src", path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  /** The widest window each media query of a file reaches, with the selectors inside it, and what stands outside. */
  function parts(text: string) {
    const [outside, ...queries] = text.split(/^@media /m);
    return {
      outside: (outside as string).trim(),
      queries: queries.map((query) => ({
        width: Number(/^\(max-width: (\d+)px\) \{$/m.exec(query)?.[1]),
        selectors: [...query.matchAll(/^ {2}([^\s{}][^{}]*?)\s*\{$/gm)].flatMap((m) => (m[1] as string).split(/,\s*\n/)),
      })),
    };
  }

  it("change nothing from 1024 px, the frame's smallest width, and nothing on another page", () => {
    const phone = parts(css("layout/phone.css"));
    expect(phone.outside, "a rule outside a media query").toBe("");
    const signIn = parts(css("session/signin.css"));
    // The sign-in screen's own size on a desktop is the one it has had since M25.10a.
    expect(signIn.outside).toMatch(/\.signin-page \{[^}]*height: 100vh;\s*min-width: 1024px;\s*min-height: 600px;/);
    expect(signIn.outside).toMatch(/\.signin-form \{[^}]*width: 360px;/);
    for (const [file, page] of [
      [phone, /^\s*(\.project-shell)?\.phone-page\b/],
      [signIn, /^\s*\.signin(-|\b)/],
    ] as const) {
      expect(file.queries.length).toBeGreaterThan(1);
      for (const { width, selectors } of file.queries) {
        expect(width).toBeLessThan(1024);
        expect(selectors.length).toBeGreaterThan(0);
        expect(selectors.filter((selector) => !page.test(selector))).toEqual([]);
      }
    }
  });
});
