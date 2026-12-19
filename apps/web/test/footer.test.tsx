// SPDX-License-Identifier: AGPL-3.0-or-later
// The footer (SPEC 17.15 `links` and `commits`, 18.6; M22.5a, ADR-323 reading 7, ADR-343): the
// status bar, which every page draws, ends with the links a server gives (Home, Status, Terms,
// Privacy, each only where given, in a new tab) and the running line: "ClearFEA" and this
// repository's commit, linked to that commit, and the server's own commit beside it where given,
// unlinked. With this repository's own answer, no links and the commit of the build, the running
// line stands alone.

import type { Capabilities } from "@clearfea/spec";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { REPOSITORY_URL } from "../src/landing/content";
import { commitText, FOOTER_LINKS, footerAddress, StatusBar, type WorkbenchStatus } from "../src/layout/StatusBar";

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

/** The running line, once the capabilities answered. */
const running = () => screen.findByTestId("status-running");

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
    expect((await running()).textContent).toBe("ClearFEA development");
    expect(shownLinks()).toEqual([]);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(within(screen.getByRole("contentinfo")).queryAllByRole("link")).toEqual([]);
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

describe("the running line (SPEC 17.15 `commits`)", () => {
  it("shows the commit `development` without a link", async () => {
    serve({}, { workbench: "development" });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe("ClearFEA development");
    expect(within(line).queryByRole("link")).toBeNull();
  });

  it("links this repository's commit to that commit, cut to seven characters", async () => {
    serve({}, { workbench: HASH });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe("ClearFEA 8fcd059");
    const link = within(line).getByRole("link", { name: "8fcd059" });
    expect(link.getAttribute("href")).toBe(`${REPOSITORY_URL}/commit/${HASH}`);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows a server's own commit beside it, unlinked", async () => {
    serve({}, { workbench: HASH, server: SERVER_HASH });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe("ClearFEA 8fcd059this site 0a1b2c3");
    expect(within(line).getAllByRole("link")).toHaveLength(1);
    expect(within(line).getByText("this site 0a1b2c3").closest("a")).toBeNull();
  });

  it("shows a server's commit that is not a hash as it is, and never links it", async () => {
    serve({}, { workbench: "development", server: "release 2026.12 <b>" });
    render(<StatusBar />);
    const line = await running();
    expect(line.textContent).toBe("ClearFEA developmentthis site release 2026.12 <b>");
    expect(within(line).queryByRole("link")).toBeNull();
    expect(line.querySelector("b")).toBeNull();
  });

  it("links nothing that is not a hash", () => {
    expect(commitText(HASH)).toBe("8fcd059");
    expect(commitText("abc1234")).toBe("abc1234");
    expect(commitText("development")).toBe("development");
    expect(commitText("v1.2.0")).toBe("v1.2.0");
  });

  it("draws nothing where the capabilities cannot be read", async () => {
    const fetched = serve({ home: ALL.home }, { workbench: HASH }, 500);
    render(<StatusBar />);
    await waitFor(() => expect(fetched.mock.calls.some(([path]) => String(path) === "/api/capabilities")).toBe(true));
    await screen.findByText("API connected");
    expect(screen.queryByTestId("status-running")).toBeNull();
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
