// SPDX-License-Identifier: AGPL-3.0-or-later
// The footer (SPEC 17.15 `links` and `commits`, 18.6; M22.5a, ADR-323 reading 7, ADR-343): the
// status bar, which every page draws, ends with the links a server gives (Home, Status, Terms,
// Privacy, each only where given, in a new tab) and the running line: "ClearFEA" and the version
// (M22.41, ADR-427), with this repository's commit and a server's own, where given, in its tooltip
// and no commit on the line. With this repository's own answer, no links, the running line stands
// alone.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Capabilities } from "@clearfea/spec";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { REPOSITORY_URL } from "../src/landing/content";
import { commitText, FOOTER_LINKS, footerAddress, runningTitle, StatusBar, VERSION_SOURCE, type WorkbenchStatus } from "../src/layout/StatusBar";
import { VERSION } from "../src/version";

/** This repository's own answer: everything optional off. */
const OPEN: Capabilities = {
  signIn: { providers: ["local"], challenge: null },
  access: "allowlist",
  quota: false,
  load: false,
  visitorExamples: true,
  publish: false,
  feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
  links: {},
  commits: { workbench: "development" },
};

const HASH = "8fcd0591c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7";
const SERVER_HASH = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";

const ALL: Required<Capabilities["links"]> = {
  home: "https://fea.example.com/",
  status: "https://status.example.com/",
  terms: "/terms",
  privacy: "/privacy",
};

/** Serves the capabilities with these links and commits, and the health check; anything else is a test error. */
function serve(links: Capabilities["links"], commits: Capabilities["commits"], capabilitiesStatus = 200) {
  const fetched = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/capabilities") return new Response(JSON.stringify({ ...OPEN, links, commits }), { status: capabilitiesStatus });
    if (path === "/api/health") return new Response(JSON.stringify({ status: "ok", database: "ok", storage: "ok", commit: "development" }), { status: 200 });
    throw new Error(`Unexpected request ${path}`);
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

/** The running line, once the capabilities answered (its tooltip names the commits then). */
const running = async () => {
  const line = await screen.findByTestId("status-running");
  await waitFor(() => expect(line.getAttribute("title")).toContain(","));
  return line;
};

/** The footer's links as the screen shows them: word and address, in order. */
function shownLinks(): [string, string | null][] {
  const nav = screen.queryByRole("navigation", { name: "This site" });
  if (nav === null) return [];
  return within(nav)
    .getAllByRole("link")
    .map((link) => [link.textContent ?? "", link.getAttribute("href")]);
}

const WORKBENCH: WorkbenchStatus = {
  units: <span>mm, t, s</span>,
  selection: "Nothing selected",
  jobs: null,
  counts: { error: 0, warning: 0, info: 0 },
  onMessages: () => undefined,
  dockOpen: false,
};

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.unstubAllGlobals();
});

describe("the footer's links (SPEC 17.15 `links`)", () => {
  it("shows no link with the open default: the running line stands alone", async () => {
    serve({}, { workbench: "development" });
    render(<StatusBar />);
    expect((await running()).textContent).toBe(`ClearFEA ${VERSION}`);
    expect(shownLinks()).toEqual([]);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(within(screen.getByRole("contentinfo")).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([VERSION_SOURCE]);
  });

  it.each(FOOTER_LINKS.map(({ key, label }) => [key, label] as const))("shows %s alone, as %s, in a new tab", async (key, label) => {
    serve({ [key]: ALL[key] }, { workbench: "development" });
    render(<StatusBar />);
    await running();
    expect(shownLinks()).toEqual([[label, ALL[key]]]);
    const link = screen.getByRole("link", { name: label });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows all four in the order Home, Status, Terms, Privacy, before the running line", async () => {
    serve({ privacy: ALL.privacy, terms: ALL.terms, status: ALL.status, home: ALL.home }, { workbench: "development" });
    render(<StatusBar />);
    const line = await running();
    expect(shownLinks()).toEqual([
      ["Home", ALL.home],
      ["Status", ALL.status],
      ["Terms", ALL.terms],
      ["Privacy", ALL.privacy],
    ]);
    const nav = screen.getByRole("navigation", { name: "This site" });
    expect(nav.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows only an https address or a path on this site", async () => {
    serve({ home: "javascript:alert(1)", status: "http://status.example.com", terms: "//elsewhere.example/terms", privacy: "/privacy" }, { workbench: "development" });
    render(<StatusBar />);
    await running();
    expect(shownLinks()).toEqual([["Privacy", "/privacy"]]);
    expect(footerAddress("https://fea.example.com")).toBe("https://fea.example.com");
    expect(footerAddress(" /terms ")).toBe("/terms");
    for (const refused of [undefined, "", "terms", "mailto:a@example.com", "https://name@host.example/", "https://", "/\\elsewhere.example", "data:text/html,x"]) {
      expect(footerAddress(refused)).toBeNull();
    }
  });
});

describe("the running line (SPEC 17.15 `commits`, ADR-427)", () => {
  it("states the version of package.json, which every file that states the version holds", async () => {
    const own = JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")) as { version: string };
    expect(VERSION).toBe(own.version);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("shows the version and no commit, linked to the source at the version's tag, with the commit in its tooltip", async () => {
    serve({}, { workbench: HASH });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe(`ClearFEA ${VERSION}`);
    expect(line.textContent).not.toContain("8fcd059");
    const link = within(line).getByRole("link", { name: VERSION });
    expect(link.getAttribute("href")).toBe(`${REPOSITORY_URL}/tree/v${VERSION}`);
    expect(VERSION_SOURCE).toBe(`${REPOSITORY_URL}/tree/v${VERSION}`);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(line.getAttribute("title")).toBe(`ClearFEA ${VERSION}, commit 8fcd059`);
  });

  it("says in its tooltip that a working copy is not a commit", async () => {
    serve({}, { workbench: "development" });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe(`ClearFEA ${VERSION}`);
    expect(line.getAttribute("title")).toBe(`ClearFEA ${VERSION}, from a working copy (development), not from a commit`);
  });

  it("puts a server's own commit in the tooltip, not on the line", async () => {
    serve({}, { workbench: HASH, server: SERVER_HASH });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe(`ClearFEA ${VERSION}`);
    expect(screen.queryByText(/this site/)).toBeNull();
    expect(line.getAttribute("title")).toBe(`ClearFEA ${VERSION}, commit 8fcd059; this site's own code 0a1b2c3`);
  });

  it("gives a server's commit that is not a hash as it is, as text", () => {
    expect(runningTitle({ workbench: "development", server: "release 2026.12 <b>" })).toBe(
      `ClearFEA ${VERSION}, from a working copy (development), not from a commit; this site's own code release 2026.12 <b>`,
    );
    expect(runningTitle({ workbench: HASH, server: "  " })).toBe(`ClearFEA ${VERSION}, commit 8fcd059`);
  });

  it("cuts a hash to seven characters and leaves anything else as it is", () => {
    expect(commitText(HASH)).toBe("8fcd059");
    expect(commitText("abc1234")).toBe("abc1234");
    expect(commitText("development")).toBe("development");
    expect(commitText("v1.2.0")).toBe("v1.2.0");
  });

  it("shows the version alone, and no link, where the capabilities cannot be read", async () => {
    const fetched = serve({ home: ALL.home }, { workbench: HASH }, 500);
    render(<StatusBar />);
    await waitFor(() => expect(fetched.mock.calls.some(([path]) => String(path) === "/api/capabilities")).toBe(true));
    await screen.findByText("API connected");
    const line = screen.getByTestId("status-running");
    expect(line.textContent).toBe(`ClearFEA ${VERSION}`);
    expect(line.getAttribute("title")).toBe(`ClearFEA ${VERSION}`);
    expect(within(line).getByRole("link", { name: VERSION }).getAttribute("href")).toBe(VERSION_SOURCE);
    expect(shownLinks()).toEqual([]);
  });
});

describe("the footer on every page", () => {
  it("ends the workbench's status bar too, after the API's state", async () => {
    serve(ALL, { workbench: HASH, server: SERVER_HASH });
    render(<StatusBar workbench={WORKBENCH} />);
    const line = await running();
    expect(shownLinks().map(([label]) => label)).toEqual(["Home", "Status", "Terms", "Privacy"]);
    const bar = screen.getByRole("contentinfo");
    expect(bar.lastElementChild?.contains(line)).toBe(true);
    const health = screen.getByRole("status");
    expect(health.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("asks for the capabilities once, however many status bars a page draws", async () => {
    const fetched = serve({}, { workbench: HASH });
    render(
      <>
        <StatusBar />
        <StatusBar workbench={WORKBENCH} />
      </>,
    );
    await waitFor(() => expect(screen.getAllByTestId("status-running")).toHaveLength(2));
    expect(fetched.mock.calls.filter(([path]) => String(path) === "/api/capabilities")).toHaveLength(1);
  });
});
