// SPDX-License-Identifier: AGPL-3.0-or-later
// Publish on a run (SPEC 14.4, 17.15 `publish`; M22.5b, ADR-323 reading 8, ADR-344). Where the
// site's capabilities say `publish`, a Publish command stands after Share link in Results / Export
// and a succeeded run's panel has a Publish section: pressing it sends the run's id, and nothing
// else, to the route the site itself provides (`POST /api/x/publish`), shows the answer's words as
// plain text and opens the address it gives, if any, in a new tab. A refusal is shown in the
// site's words. With this repository's own answer, `publish` off, there is no command, no section
// and no request: the screens are the open default.

import type { Capabilities, RunView } from "@clearfea/spec";
import { validatePublishRequest } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PUBLISH_OWN_RUNS } from "../src/App";
import { capabilities, capabilitiesNow, forgetCapabilities } from "../src/api/capabilities";
import { PUBLISH_PATH, publishAddress } from "../src/api/publish";
import { COMMANDS, command, commandsNow, entriesOf } from "../src/commands/registry";
import { choiceOf, searchCommands } from "../src/commands/search";
import type { WorkbenchContext } from "../src/commands/types";
import { WRITING_COMMANDS } from "../src/commands/held";
import { HeldContext } from "../src/session/held";
import { resultUnits } from "../src/setup/displayUnits";
import { Publish } from "../src/setup/Publish";
import { RunPanel } from "../src/setup/RunPanel";
import { runStatus } from "../src/setup/spec";
import { Shell, STATIC_RUN } from "./ribbonStates";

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

/** A site's own words, found nowhere in this repository. */
const SITE_WORDS = "Your run is ready to be published.\nThe next page shows what will be public and asks you to confirm.";
const SITE_REFUSAL = "This site publishes one run a day for an account.";

type Sent = { method: string; path: string; body: unknown };

/**
 * Answers the capabilities with `publish` as given, a run's share link (none), and Publish's
 * route with `publishAnswer`; every request is noted, and any other is a test error.
 */
function serve(publish: boolean, publishAnswer: () => Response = () => new Response(JSON.stringify({ message: SITE_WORDS }), { status: 200 })) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      sent.push({ method, path, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      if (path === "/api/capabilities") return new Response(JSON.stringify({ ...OPEN, publish }), { status: 200 });
      if (/^\/api\/runs\/[^/]+\/share$/.test(path)) return new Response(JSON.stringify({ share: null }), { status: 200 });
      if (path === PUBLISH_PATH && method === "POST") return publishAnswer();
      throw new Error(`Unexpected request ${method} ${path}`);
    }),
  );
  return sent;
}

/** Reads the capabilities as a page does at its start, and waits for the answer. */
async function read(): Promise<void> {
  await act(async () => {
    await capabilities();
  });
}

const opened = () => vi.mocked(window.open).mock.calls;

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SUCCEEDED: RunView = STATIC_RUN.run;
const nothing = () => {};

function panel(run: RunView, publish: boolean | undefined) {
  return (
    <RunPanel
      status={runStatus(run)}
      run={run}
      currentSpec={run.spec}
      frozen={{ topology: undefined, preparationId: null }}
      log=""
      units={resultUnits("metric-mm", {})}
      unitChoice={{}}
      onUnitChange={nothing}
      onUnitReset={nothing}
      requesting={false}
      onCancel={nothing}
      onRerun={nothing}
      onRunChanged={nothing}
      choice={STATIC_RUN.choice}
      onChoiceChange={nothing}
      publish={publish}
    />
  );
}

// Share and Publish are in the run panel's Share fold, folded until opened (M25.7a): found whether
// the fold is open or not.
const publishSection = () => screen.queryByRole("region", { name: "Publish", hidden: true });
const exportGroup = (ribbon: HTMLElement) => within(ribbon).getByRole("group", { name: "Export commands" });
const names = (group: HTMLElement) => within(group).getAllByRole("button").map((button) => button.textContent);

function resultsRibbon(shown: Partial<WorkbenchContext> = {}) {
  const view = render(<Shell workspace="results" shown={{ selected: "run", ...shown }} result={STATIC_RUN} />);
  return within(view.container).getByRole("toolbar", { name: "Ribbon" });
}

describe("with publish off, the open default", () => {
  it("the registry is the catalogue itself, and holds no Publish", async () => {
    serve(false);
    await read();
    expect(capabilitiesNow()?.publish).toBe(false);
    expect(commandsNow()).toBe(COMMANDS);
    expect(COMMANDS.some((entry) => entry.id === "results.publish" || entry.name === "Publish")).toBe(false);
    expect(entriesOf("results", "Results", "Export").map((entry) => entry.name)).toEqual(["CSV", "VTK", "Share link"]);
  });

  it("is the catalogue before the capabilities answer, and where they cannot be read", async () => {
    expect(commandsNow()).toBe(COMMANDS);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 500 })),
    );
    await read();
    expect(capabilitiesNow()).toBeNull();
    expect(commandsNow()).toBe(COMMANDS);
  });

  it("the ribbon draws no Publish and the search finds none", async () => {
    serve(false);
    await read();
    expect(names(exportGroup(resultsRibbon()))).toEqual(["Nodes CSV", "Reactions CSV", "VTK", "Share link"]);
    expect(searchCommands("publish", "advanced")).toEqual([]);
    expect(searchCommands("", "advanced").map((hit) => hit.entry.id)).toEqual(COMMANDS.map((entry) => entry.id));
  });

  it("a succeeded run's panel has no Publish section and asks the site nothing of it", async () => {
    const sent = serve(false);
    render(panel(SUCCEEDED, false));
    expect(await screen.findByRole("region", { name: "Share", hidden: true })).toBeTruthy();
    expect(publishSection()).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish", hidden: true })).toBeNull();
    // Left out, the panel is the same: the open default needs no word from whoever draws it.
    cleanup();
    render(panel(SUCCEEDED, undefined));
    expect(publishSection()).toBeNull();
    expect(sent.some(({ path }) => path === PUBLISH_PATH)).toBe(false);
  });
});

describe("with publish on, the command", () => {
  it("stands after Share link in Results / Export, at level 1, and opens the run's panel", async () => {
    serve(true);
    await read();
    expect(entriesOf("results", "Results", "Export").map((entry) => entry.name)).toEqual(["CSV", "VTK", "Share link", "Publish"]);
    // Everything else is where it was: the catalogue with one entry added.
    expect(commandsNow().filter((entry) => entry.id !== "results.publish")).toEqual(COMMANDS);
    const entry = command("results.publish");
    expect([entry.kind, entry.level, entry.workspace, entry.tab, entry.group, entry.shortcut]).toEqual(["action", 1, "results", "Results", "Export", null]);
    const onOpen = vi.fn();
    const ribbon = resultsRibbon({ onOpen });
    expect(names(exportGroup(ribbon))).toEqual(["Nodes CSV", "Reactions CSV", "VTK", "Share link", "Publish"]);
    const button = within(ribbon).getByRole("button", { name: "Publish" });
    expect(button.getAttribute("title")).toContain("this site");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith("run");
  });

  it("is drawn once the capabilities answer, on a ribbon that was drawn before them", async () => {
    serve(true);
    const ribbon = resultsRibbon();
    expect(within(ribbon).queryByRole("button", { name: "Publish" })).toBeNull();
    await read();
    // The workbench draws its ribbon again when the answer comes (useCapabilities in App).
    cleanup();
    expect(within(resultsRibbon()).getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("is shown in Simple mode too, and found by the search, which starts it as its button does", async () => {
    serve(true);
    await read();
    expect(searchCommands("publish", "simple").map((hit) => hit.entry.id)).toEqual(["results.publish"]);
    const hits = searchCommands("publish", "advanced");
    expect(hits[0]?.entry.id).toBe("results.publish");
    const onOpen = vi.fn();
    const context = { open: true, selected: "geometry", hasResults: true, onOpen } as unknown as WorkbenchContext;
    const choice = choiceOf(command("results.publish"), "model", context, null);
    expect([choice.workspace, choice.tab, choice.reason]).toEqual(["results", "Results", null]);
    choice.start?.();
    expect(onOpen).toHaveBeenCalledWith("run");
  });

  it("is greyed with the reason on an example's read-only page, whose run is not the person's own", async () => {
    serve(true);
    await read();
    const button = within(resultsRibbon({ publishUnavailable: PUBLISH_OWN_RUNS })).getByRole("button", { name: "Publish" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("title")).toBe(PUBLISH_OWN_RUNS);
  });

  it("only opens a panel, so a held account's ribbon leaves it as Share link is; the panel greys the button", async () => {
    serve(true);
    await read();
    expect(WRITING_COMMANDS.has("results.publish")).toBe(false);
    expect(WRITING_COMMANDS.has("results.share")).toBe(false);
  });
});

describe("with publish on, the run's panel", () => {
  it("has Publish on a succeeded run only", async () => {
    serve(true);
    render(panel(SUCCEEDED, true));
    // The panel's foot opens the Share fold, which holds Publish after the share link (M25.7a).
    fireEvent.click(await screen.findByRole("button", { name: "Share this run" }));
    const section = await screen.findByRole("region", { name: "Publish" });
    expect(within(section).getByRole("button", { name: "Publish" })).toBeTruthy();
    expect(section.textContent).toContain("Only the run's identifier is sent");
    // After the share link, before the raw output.
    const order = screen.getAllByRole("heading", { level: 3, hidden: true }).map((heading) => heading.textContent);
    expect(order.indexOf("Publish")).toBe(order.indexOf("Share") + 1);
    for (const status of ["solving", "failed", "cancelled"] as const) {
      cleanup();
      render(panel({ ...SUCCEEDED, status, result: null }, true));
      expect(publishSection(), status).toBeNull();
    }
    // A run recorded as succeeded without a result record has nothing to publish either.
    cleanup();
    render(panel({ ...SUCCEEDED, result: null }, true));
    expect(publishSection()).toBeNull();
  });

  it("sends the run's id and nothing else, once per press, and only when pressed", async () => {
    const sent = serve(true);
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    const published = () => sent.filter(({ path }) => path === PUBLISH_PATH);
    expect(published()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await screen.findByRole("status");
    expect(published()).toEqual([{ method: "POST", path: "/api/x/publish", body: { runId: SUCCEEDED.id } }]);
    expect(validatePublishRequest(published()[0]?.body).ok).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(published()).toHaveLength(2));
  });

  it("shows the answer's words as they come, as text, and opens nothing where it gives no address", async () => {
    serve(true);
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const words = await screen.findByRole("status");
    expect(words.textContent).toBe(SITE_WORDS);
    expect(opened()).toEqual([]);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws markup and an address in the words as the letters they are", async () => {
    const tricky = 'See <a href="https://elsewhere.example/">this</a> <img src=x onerror=alert(1)> https://elsewhere.example/page';
    serve(true, () => new Response(JSON.stringify({ message: tricky }), { status: 200 }));
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const words = await screen.findByRole("status");
    expect(words.textContent).toBe(tricky);
    expect(words.children).toHaveLength(0);
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    expect(opened()).toEqual([]);
  });

  it.each([
    ["a path of this site", "/published/next?run=r1"],
    ["an https address", "https://library.example.com/confirm/abc"],
  ])("opens the address the answer gives in a new tab, with no handle on this one, and links it: %s", async (_name, url) => {
    serve(true, () => new Response(JSON.stringify({ message: SITE_WORDS, url }), { status: 200 }));
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect((await screen.findByRole("status")).textContent).toBe(SITE_WORDS);
    expect(opened()).toEqual([[url, "_blank", "noopener,noreferrer"]]);
    // The same address as a link, for a browser that stopped the new tab.
    const link = screen.getByRole("link", { name: "open this site's page" });
    expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual([url, "_blank", "noopener noreferrer"]);
  });

  it.each([
    "javascript:alert(1)",
    "http://library.example.com/confirm",
    "//elsewhere.example/confirm",
    "https://library.example.com@elsewhere.example/",
    "data:text/html,<p>x</p>",
    "mailto:someone@example.com",
    "/\\elsewhere.example",
    "confirm/abc",
    "https://library.example.com/a b",
    "https://\\/library.example.com@elsewhere.example/",
    "https://\\/elsewhere.example/confirm",
    "https://library.example.com\\@elsewhere.example/",
    "https://library.example.com:99999/",
    "https://%",
  ])("does not open or link an address that is neither https nor a path of this site: %s", async (url) => {
    expect(publishAddress(url)).toBeNull();
    serve(true, () => new Response(JSON.stringify({ message: SITE_WORDS, url }), { status: 200 }));
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect((await screen.findByRole("status")).textContent).toBe(SITE_WORDS);
    expect(opened()).toEqual([]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a refusal in the site's own words, opens nothing, and stays pressable", async () => {
    serve(true, () => new Response(JSON.stringify({ error: SITE_REFUSAL }), { status: 403 }));
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    const button = screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement;
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe(SITE_REFUSAL);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByTestId("refusal-retry")).toBeNull();
    expect(opened()).toEqual([]);
    expect(button.disabled).toBe(false);
  });

  it("shows when to try again where the refusal gives a time", async () => {
    const retryAt = new Date(Date.now() + 90 * 60_000).toISOString();
    serve(true, () => new Response(JSON.stringify({ error: SITE_REFUSAL, retryAt }), { status: 429 }));
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect((await screen.findByRole("alert")).textContent).toBe(SITE_REFUSAL);
    expect(screen.getByTestId("refusal-retry").textContent).toMatch(/^Try again from .* \(your time\), in 1 hour and 30 minutes\.$/);
  });

  it("an answer that is not the route's shape is not shown as the site's words", async () => {
    serve(true, () => new Response(JSON.stringify({ message: "", url: "/next", html: "<b>x</b>" }), { status: 200 }));
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(opened()).toEqual([]);
  });

  it("a refusal clears the answer before it, and an answer the refusal before it", async () => {
    let refuse = false;
    serve(true, () =>
      refuse
        ? new Response(JSON.stringify({ error: SITE_REFUSAL }), { status: 403 })
        : new Response(JSON.stringify({ message: SITE_WORDS, url: "/next" }), { status: 200 }),
    );
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<Publish runId={SUCCEEDED.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await screen.findByRole("status");
    refuse = true;
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    refuse = false;
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await screen.findByRole("status");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells the page when the session has ended", async () => {
    serve(true, () => new Response(JSON.stringify({ error: "Sign in to continue." }), { status: 401 }));
    const onSignedOut = vi.fn();
    render(<Publish runId={SUCCEEDED.id} onSignedOut={onSignedOut} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledWith("Sign in to continue."));
  });

  it("is greyed for an account held to reading, with the reason, and sends nothing", async () => {
    const sent = serve(true);
    const reason = "Your account is on the waiting list. Until it is let in, you can open the examples and the verification cases and read them.";
    render(
      <HeldContext.Provider value={{ kind: "waiting", reason }}>
        <Publish runId={SUCCEEDED.id} />
      </HeldContext.Provider>,
    );
    const button = screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe(reason);
    fireEvent.click(button);
    expect(sent.some(({ path }) => path === PUBLISH_PATH)).toBe(false);
  });
});

describe("Publish's own words", () => {
  it("say this site, never a server or an operator", () => {
    const texts = [command("results.publish").tooltip ?? "", PUBLISH_OWN_RUNS];
    render(<Publish runId="r1" />);
    texts.push(document.body.textContent ?? "");
    for (const text of texts) {
      expect(text).not.toMatch(/\bserver|operator/i);
    }
    expect(texts.join(" ")).toContain("this site");
  });
});
