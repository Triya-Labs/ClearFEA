// SPDX-License-Identifier: AGPL-3.0-or-later
// The load indicator (SPEC 13.1, 17.15 `load`; M22.3, ADR-323 reading 6, ADR-330): how busy the
// solver is, from one read of GET /api/load, as a mark beside the title bar's meter and as a line
// beside Run, with the wait per lane where the server gives one. With the capability off, this
// repository's own default, nothing is asked and nothing is drawn. The read is made only while the
// page is in view, and never sooner than the server keeps an answer.

import type { Capabilities, LoadResponse, SimulationSpec } from "@clearfea/spec";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { currentLoad, forgetLoad, keptSeconds, LOAD_EVERY_MS, subscribeLoad } from "../src/api/load";
import { AppHeader } from "../src/layout/AppHeader";
import { LOAD_LABELS, LOAD_WORDS, loadSentence, waitWords, waitsSentence } from "../src/layout/LoadIndicator";
import { SimulationControlPanel } from "../src/setup/RunPanel";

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

const STATES = ["idle", "busy", "full", "offline"] as const;

/** Lets the reads in flight finish: each is a few promises and a body read. */
async function settled(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((done) => setTimeout(done, 0));
}

/**
 * Serves the capabilities, with `load` on or off, and GET /api/load with `answer` and the
 * `max-age` given; anything else is a test error.
 */
function serve(load: boolean, answer: () => Response | LoadResponse = () => ({ state: "idle", waitSeconds: {} }), maxAge = 5) {
  const fetched = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/capabilities") return new Response(JSON.stringify({ ...OPEN, load }), { status: 200 });
    if (path === "/api/load") {
      const reply = answer();
      return reply instanceof Response
        ? reply
        : new Response(JSON.stringify(reply), { status: 200, headers: { "Cache-Control": `public, max-age=${maxAge}` } });
    }
    throw new Error(`Unexpected request ${path}`);
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

/** How many times GET /api/load was asked. */
const loadReads = (fetched: ReturnType<typeof serve>) => fetched.mock.calls.filter(([path]) => String(path) === "/api/load").length;

let hidden = false;

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
});

afterEach(() => {
  cleanup();
  forgetLoad();
  forgetCapabilities();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as { visibilityState?: unknown }).visibilityState;
});

function setHidden(next: boolean) {
  hidden = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("the words", () => {
  it("say each wait, rounded up and never less than it is", () => {
    expect(waitWords(0)).toBe("none");
    expect(waitWords(1)).toBe("less than a minute");
    expect(waitWords(60)).toBe("less than a minute");
    expect(waitWords(61)).toBe("about 2 minutes");
    expect(waitWords(240)).toBe("about 4 minutes");
    expect(waitWords(3600)).toBe("about 1 hour");
    expect(waitWords(3600 + 25 * 60)).toBe("about 1 hour and 25 minutes");
  });

  it("say what each state means, and the waits only where the server gives them", () => {
    for (const state of STATES) {
      const load: LoadResponse = { state, waitSeconds: {} };
      expect(waitsSentence(load)).toBeNull();
      expect(loadSentence(load)).toBe(`${LOAD_LABELS[state]}. ${LOAD_WORDS[state]}`);
    }
    expect(loadSentence({ state: "busy", waitSeconds: { standard: 240, light: 20 } })).toBe(
      "Solver busy. Work is waiting or running, so a new job may wait before it starts. Wait to start: about 4 minutes for standard runs; less than a minute for imports, meshes and other jobs.",
    );
    expect(waitsSentence({ state: "busy", waitSeconds: { light: 0 } })).toBe("Wait to start: none for imports, meshes and other jobs.");
    expect(waitsSentence({ state: "full", waitSeconds: { standard: 5400 } })).toBe("Wait to start: about 1 hour and 30 minutes for standard runs.");
  });

  it("read how long the server keeps an answer", () => {
    expect(keptSeconds("public, max-age=5")).toBe(5);
    expect(keptSeconds("max-age=60, public")).toBe(60);
    expect(keptSeconds("public, s-maxage=30")).toBe(0);
    expect(keptSeconds(null)).toBe(0);
  });
});

describe("the read of GET /api/load", () => {
  it("asks nothing where the capability is off", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const fetched = serve(false);
    const stop = subscribeLoad(() => {});
    await settled();
    vi.advanceTimersByTime(5 * LOAD_EVERY_MS);
    await settled();
    expect(fetched.mock.calls.map(([path]) => String(path))).toEqual(["/api/capabilities"]);
    expect(currentLoad()).toBeNull();
    stop();
  });

  it("asks once for every place that shows it, then every 30 s while the page is in view", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    let answer: LoadResponse = { state: "busy", waitSeconds: { standard: 120 } };
    const fetched = serve(true, () => answer);
    const heard = vi.fn();
    const stops = [subscribeLoad(heard), subscribeLoad(() => {})];
    await settled();
    expect(loadReads(fetched)).toBe(1);
    expect(currentLoad()).toEqual(answer);
    expect(heard).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(LOAD_EVERY_MS - 1);
    await settled();
    expect(loadReads(fetched)).toBe(1);
    answer = { state: "idle", waitSeconds: {} };
    vi.advanceTimersByTime(1);
    await settled();
    expect(loadReads(fetched)).toBe(2);
    expect(currentLoad()).toEqual(answer);
    expect(heard).toHaveBeenCalledTimes(2);

    // The same answer again is not news.
    vi.advanceTimersByTime(LOAD_EVERY_MS);
    await settled();
    expect(loadReads(fetched)).toBe(3);
    expect(heard).toHaveBeenCalledTimes(2);
    for (const stop of stops) stop();
  });

  it("never asks sooner than the server keeps an answer", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const fetched = serve(true, undefined, 60);
    const stop = subscribeLoad(() => {});
    await settled();
    expect(loadReads(fetched)).toBe(1);
    // A second place that opens within the minute, and the 30 s read, ask nothing.
    const second = subscribeLoad(() => {});
    vi.advanceTimersByTime(LOAD_EVERY_MS);
    await settled();
    expect(loadReads(fetched)).toBe(1);
    vi.advanceTimersByTime(LOAD_EVERY_MS);
    await settled();
    expect(loadReads(fetched)).toBe(2);
    second();
    stop();
  });

  it("asks a place that opens after the answer's time at once", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const fetched = serve(true);
    const stop = subscribeLoad(() => {});
    await settled();
    vi.advanceTimersByTime(4_000);
    const early = subscribeLoad(() => {});
    await settled();
    expect(loadReads(fetched)).toBe(1);
    vi.advanceTimersByTime(1_000);
    const late = subscribeLoad(() => {});
    await settled();
    expect(loadReads(fetched)).toBe(2);
    for (const each of [early, late, stop]) each();
  });

  it("asks nothing while the page is hidden, and at once when it is shown again", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const fetched = serve(true);
    const stop = subscribeLoad(() => {});
    await settled();
    setHidden(true);
    vi.advanceTimersByTime(4 * LOAD_EVERY_MS);
    await settled();
    expect(loadReads(fetched)).toBe(1);
    setHidden(false);
    await settled();
    expect(loadReads(fetched)).toBe(2);
    stop();
  });

  it("starts hidden without asking, and asks once shown", async () => {
    const fetched = serve(true);
    hidden = true;
    const stop = subscribeLoad(() => {});
    await settled();
    expect(loadReads(fetched)).toBe(0);
    setHidden(false);
    await settled();
    expect(loadReads(fetched)).toBe(1);
    stop();
  });

  it("draws nothing for an answer that failed or came in another shape", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    let reply: () => Response | LoadResponse = () => ({ state: "busy", waitSeconds: {} });
    const fetched = serve(true, () => reply());
    const stop = subscribeLoad(() => {});
    await settled();
    expect(currentLoad()?.state).toBe("busy");
    reply = () => new Response(JSON.stringify({ error: "down" }), { status: 503 });
    vi.advanceTimersByTime(LOAD_EVERY_MS);
    await settled();
    expect(currentLoad()).toBeNull();
    reply = () => new Response(JSON.stringify({ state: "jammed", waitSeconds: {} }), { status: 200 });
    vi.advanceTimersByTime(LOAD_EVERY_MS);
    await settled();
    expect(currentLoad()).toBeNull();
    expect(loadReads(fetched)).toBe(3);
    stop();
  });

  it("stops when nothing shows it, and the next place asks afresh", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const fetched = serve(true);
    const stop = subscribeLoad(() => {});
    await settled();
    stop();
    expect(currentLoad()).toBeNull();
    vi.advanceTimersByTime(4 * LOAD_EVERY_MS);
    await settled();
    expect(loadReads(fetched)).toBe(1);
    const again = subscribeLoad(() => {});
    await settled();
    expect(loadReads(fetched)).toBe(2);
    again();
  });
});

const noop = () => {};

/** The title bar as the workbench draws it for a signed-in person, with the meter or without (a visitor). */
function header(meter = true) {
  return render(
    <AppHeader
      project="Bracket"
      onHome={noop}
      setup={{ kind: "none" }}
      save={{ kind: "saved" }}
      appMenu={<span>menu</span>}
      meter={meter ? <span data-testid="meter-stand-in">Today 0:00</span> : undefined}
      theme="light"
      onTheme={noop}
      treeShown
      settingsShown
      onToggleTree={noop}
      onToggleSettings={noop}
    />,
  );
}

/** The Solver panel, with Run; `showLoad` false as the workbench draws it for a visitor. */
function solverPanel(showLoad?: boolean) {
  return render(
    <SimulationControlPanel
      currentSpec={
        {
          version: 1,
          analysis: "linear_static",
          geometryId: "g1",
          materials: [],
          bodies: [],
          supports: [],
          loads: [],
          mesh: { size: { value: 5, unit: "mm" } },
        } as unknown as SimulationSpec
      }
      meshName="Mesh 1"
      hasRun={false}
      solving={false}
      blockers={[]}
      onOpen={noop}
      estimate={{ kind: "none" }}
      solver="pastix"
      meshOrder={2}
      onSolverChange={noop}
      requesting={false}
      onRun={noop}
      showLoad={showLoad}
    />,
  );
}

const ANSWERS: Array<[string, LoadResponse]> = STATES.flatMap((state) => [
  [`${state}, without waits`, { state, waitSeconds: {} }] as [string, LoadResponse],
  [`${state}, with a wait per lane`, { state, waitSeconds: { quick: 40, standard: 240, light: 30 } }] as [string, LoadResponse],
]);

describe("beside the title bar's meter", () => {
  for (const [name, answer] of ANSWERS) {
    it(`shows ${name}`, async () => {
      serve(true, () => answer);
      header();
      const mark = await screen.findByTestId("load-indicator");
      expect(mark.className).toContain(`load-${answer.state}`);
      expect(mark.getAttribute("title")).toBe(loadSentence(answer));
      // The state's word is drawn, and the whole sentence is what a screen reader hears.
      expect(mark.querySelector(".load-indicator-label")?.textContent).toBe(LOAD_LABELS[answer.state]);
      expect(mark.querySelector(".visually-hidden")?.textContent).toBe(loadSentence(answer));
      expect(mark.textContent).toContain(waitsSentence(answer) ?? LOAD_WORDS[answer.state]);
      // Beside the meter: the next thing in the title bar's tools.
      expect(mark.nextElementSibling).toBe(screen.getByTestId("meter-stand-in"));
    });
  }

  it("asks nothing and draws nothing with the capability off", async () => {
    const fetched = serve(false);
    header();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    await settled();
    expect(loadReads(fetched)).toBe(0);
    expect(screen.queryByTestId("load-indicator")).toBeNull();
  });

  it("is not drawn where the meter is not, as for a visitor", async () => {
    const fetched = serve(true);
    header(false);
    await settled();
    expect(fetched).not.toHaveBeenCalled();
    expect(screen.queryByTestId("load-indicator")).toBeNull();
  });
});

describe("beside Run", () => {
  for (const [name, answer] of ANSWERS) {
    it(`shows ${name}`, async () => {
      serve(true, () => answer);
      solverPanel();
      const line = await screen.findByTestId("load-line");
      expect(line.className).toContain(`load-${answer.state}`);
      expect(line.textContent).toContain(`${LOAD_LABELS[answer.state]}. ${LOAD_WORDS[answer.state]}`);
      const waits = line.querySelector(".load-waits");
      if (Object.keys(answer.waitSeconds).length === 0) expect(waits).toBeNull();
      else expect(waits?.textContent).toBe("Wait to start: less than a minute for quick runs; about 4 minutes for standard runs; less than a minute for imports, meshes and other jobs.");
      // In the panel's foot, the last line above Run (M25.6: Run is at the pane's foot).
      expect(line.nextElementSibling).toBeNull();
      expect(line.parentElement?.nextElementSibling?.contains(screen.getByRole("button", { name: "Run" }))).toBe(true);
    });
  }

  it("asks nothing and draws nothing with the capability off", async () => {
    const fetched = serve(false);
    solverPanel();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    await settled();
    expect(loadReads(fetched)).toBe(0);
    expect(screen.queryByTestId("load-line")).toBeNull();
  });

  it("is not drawn for a visitor, and asks nothing", async () => {
    const fetched = serve(true);
    solverPanel(false);
    expect(screen.getByRole("button", { name: "Run" })).toBeTruthy();
    await settled();
    expect(fetched).not.toHaveBeenCalled();
    expect(screen.queryByTestId("load-line")).toBeNull();
  });

  it("reads one answer for both places", async () => {
    const fetched = serve(true, () => ({ state: "busy", waitSeconds: { standard: 90 } }));
    header();
    solverPanel();
    const line = await screen.findByTestId("load-line");
    await screen.findByTestId("load-indicator");
    expect(within(line).getByText("Solver busy.")).toBeTruthy();
    expect(loadReads(fetched)).toBe(1);
  });
});
