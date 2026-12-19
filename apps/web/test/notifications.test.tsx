// SPDX-License-Identifier: AGPL-3.0-or-later
// Notifications when a run ends (SPEC 13.8, 10.6, 13.1; M22.6b, ADR-323 reading 10, ADR-351).
// While a page of the workbench is open, a run of the signed-in person's that finishes, fails or
// is stopped at its limit is told in the app (the bell's count and list, and a toast) and, where
// the person allowed it, by the browser. Held here: the permission is asked once, at the first
// queued run and never on load; a run's end is told once with two tabs open; a run the person
// cancelled is not told; the bell's count of runs not seen is kept across a reload.

import { validateRunResponse } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunEnd } from "../src/api/runs";
import {
  change,
  type EndedRun,
  endRun,
  forgetNotices,
  KEPT_DAYS,
  noticesKey,
  readNotices,
  unseenCount,
  type WatchedRun,
  watchRun,
} from "../src/jobs/runNotices";
import { runQueued, startRunWatch, WATCH_LOCK } from "../src/jobs/runWatch";
import { POLL_FIRST_MS, POLL_MAX_MS } from "../src/jobs/usePolling";
import {
  ASK_WORDS,
  BROWSER_WORDS,
  END_WORDS,
  endSentence,
  endedWhen,
  Notifications,
  runName,
  useRunTelling,
} from "../src/layout/Notifications";
import { ToastProvider } from "../src/ui/Toasts";

const USER = "u1";

function watched(over: Partial<WatchedRun> = {}): WatchedRun {
  return {
    runId: "r1",
    projectId: "p1",
    projectName: "Bracket study",
    simulationId: "s1",
    simulationName: "Static, 5 kN",
    number: 3,
    queuedAt: new Date().toISOString(),
    ...over,
  };
}

/** A stand-in for the browser's Notification: its permission, what was asked and what was shown. */
function browser(permission: NotificationPermission | null) {
  const shown: { title: string; options?: NotificationOptions; instance: { onclick: (() => void) | null; close: () => void } }[] = [];
  const requestPermission = vi.fn(async () => {
    Fake.permission = "granted";
    return Fake.permission;
  });
  class Fake {
    static permission: NotificationPermission = permission ?? "default";
    static requestPermission = requestPermission;
    onclick: (() => void) | null = null;
    close = vi.fn();
    constructor(title: string, options?: NotificationOptions) {
      shown.push({ title, options, instance: this });
    }
  }
  if (permission === null) vi.stubGlobal("Notification", undefined);
  else vi.stubGlobal("Notification", Fake);
  return { shown, requestPermission };
}

/** The API's answers about runs, by run id, as the watch reads them. */
function api(states: Record<string, RunEnd>) {
  return vi.fn(async (runId: string): Promise<RunEnd> => states[runId] ?? { kind: "gone" });
}

const SOLVING: RunEnd = { kind: "solving" };
const ended = (status: "succeeded" | "failed" | "stopped" | "cancelled", finishedAt = new Date().toISOString()): RunEnd => ({
  kind: "ended",
  status,
  finishedAt,
});

/** Lets one check of the watch happen and finish. */
async function tick(ms = POLL_MAX_MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // The person is looking elsewhere unless a test says otherwise.
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("the watch of the person's runs", () => {
  it("asks nothing while no run is watched, and asks for a run once one is queued", async () => {
    const read = api({ r1: SOLVING });
    const stop = startRunWatch(USER, { onEnded: vi.fn(), read });
    await tick(5 * POLL_MAX_MS);
    expect(read).not.toHaveBeenCalled();
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    expect(read).toHaveBeenCalledWith("r1");
    stop();
  });

  it.each(["succeeded", "failed", "stopped"] as const)("tells a run that %s, once, and lists it not seen", async (status) => {
    const states: Record<string, RunEnd> = { r1: SOLVING };
    const onEnded = vi.fn();
    const stop = startRunWatch(USER, { onEnded, read: api(states) });
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    expect(onEnded).not.toHaveBeenCalled();
    states.r1 = ended(status, "2026-12-19T10:00:00.000Z");
    vi.setSystemTime(new Date("2026-12-19T10:00:05.000Z"));
    await tick();
    await tick();
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onEnded.mock.calls[0]?.[0]).toMatchObject({ runId: "r1", status, endedAt: "2026-12-19T10:00:00.000Z", seen: false, told: true });
    const now = readNotices(USER);
    expect(now.watching).toEqual([]);
    expect(now.ended.map((e) => e.runId)).toEqual(["r1"]);
    expect(unseenCount(now)).toBe(1);
    stop();
  });

  it("does not tell a run the person cancelled, and no longer watches it", async () => {
    const states: Record<string, RunEnd> = { r1: SOLVING };
    const onEnded = vi.fn();
    const read = api(states);
    const stop = startRunWatch(USER, { onEnded, read });
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    states.r1 = ended("cancelled");
    await tick();
    expect(onEnded).not.toHaveBeenCalled();
    expect(readNotices(USER)).toEqual({ watching: [], ended: [], asked: false });
    // Nothing is asked about it again.
    read.mockClear();
    await tick(5 * POLL_MAX_MS);
    expect(read).not.toHaveBeenCalled();
    stop();
  });

  it("drops a run that is gone without a word, and keeps one the API could not answer about", async () => {
    const states: Record<string, RunEnd> = { r1: { kind: "gone" }, r2: { kind: "unknown" } };
    const onEnded = vi.fn();
    const stop = startRunWatch(USER, { onEnded, read: api(states) });
    runQueued(USER, watched());
    runQueued(USER, watched({ runId: "r2" }));
    await tick();
    expect(onEnded).not.toHaveBeenCalled();
    expect(readNotices(USER).watching.map((w) => w.runId)).toEqual(["r2"]);
    stop();
  });

  it("tells a run's end once with two tabs open", async () => {
    const states: Record<string, RunEnd> = { r1: SOLVING };
    const first = vi.fn();
    const second = vi.fn();
    const stops = [startRunWatch(USER, { onEnded: first, read: api(states) }), startRunWatch(USER, { onEnded: second, read: api(states) })];
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    states.r1 = ended("succeeded");
    await tick();
    await tick();
    expect(first.mock.calls.length + second.mock.calls.length).toBe(1);
    expect(readNotices(USER).ended).toHaveLength(1);
    for (const stop of stops) stop();
  });

  it("makes the step that decides which tab tells under a lock where the browser has one", async () => {
    const request = vi.fn(async (_name: string, step: () => unknown) => step());
    vi.stubGlobal("navigator", { locks: { request } });
    const onEnded = vi.fn();
    const stop = startRunWatch(USER, { onEnded, read: api({ r1: ended("failed") }) });
    runQueued(USER, watched());
    await tick();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe(WATCH_LOCK);
    expect(onEnded).toHaveBeenCalledTimes(1);
    stop();
  });

  it("lists a run that ended while no page was open without telling it", async () => {
    // Queued on an earlier visit; this page opens after it ended.
    watchRun(USER, watched());
    const onEnded = vi.fn();
    const stop = startRunWatch(USER, { onEnded, read: api({ r1: ended("succeeded") }) });
    await tick();
    expect(onEnded).not.toHaveBeenCalled();
    expect(readNotices(USER).ended).toMatchObject([{ runId: "r1", seen: false, told: false }]);
    stop();
  });

  it("lets a tab that saw the run solving tell it, when a tab opened later listed it first", async () => {
    const states: Record<string, RunEnd> = { r1: SOLVING };
    const early = vi.fn();
    const stopEarly = startRunWatch(USER, { onEnded: early, read: api(states) });
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    states.r1 = ended("succeeded");
    // A tab opened now finds the run ended and lists it; it never saw it solving.
    expect(endRun(USER, "r1", "succeeded", new Date().toISOString(), false)).toBeNull();
    await tick();
    expect(early).toHaveBeenCalledTimes(1);
    expect(readNotices(USER).ended).toMatchObject([{ runId: "r1", told: true }]);
    stopEarly();
  });

  it("tells a run that ended before the first check after it was queued here", async () => {
    const onEnded = vi.fn();
    const stop = startRunWatch(USER, { onEnded, read: api({ r1: ended("succeeded") }) });
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    expect(onEnded).toHaveBeenCalledTimes(1);
    stop();
  });

  it("goes on while the tab is hidden", async () => {
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const states: Record<string, RunEnd> = { r1: SOLVING };
    const onEnded = vi.fn();
    const stop = startRunWatch(USER, { onEnded, read: api(states) });
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    states.r1 = ended("stopped");
    await tick();
    expect(onEnded).toHaveBeenCalledTimes(1);
    stop();
    hidden.mockRestore();
  });

  it("stops asking and says so when nobody is signed in any more", async () => {
    const onSignedOut = vi.fn();
    const stop = startRunWatch(USER, { onEnded: vi.fn(), onSignedOut, read: api({ r1: { kind: "signedOut" } }) });
    runQueued(USER, watched());
    await tick(POLL_FIRST_MS);
    expect(onSignedOut).toHaveBeenCalled();
    expect(readNotices(USER).watching).toHaveLength(1);
    stop();
  });
});

describe("what the browser keeps", () => {
  it(`keeps an ended run for ${KEPT_DAYS} days and no longer`, () => {
    const at = Date.parse("2026-12-10T08:00:00.000Z");
    vi.setSystemTime(at);
    watchRun(USER, watched());
    endRun(USER, "r1", "succeeded", new Date(at).toISOString(), true);
    expect(readNotices(USER, at + KEPT_DAYS * 86_400_000).ended).toHaveLength(1);
    expect(readNotices(USER, at + KEPT_DAYS * 86_400_000 + 1).ended).toHaveLength(0);
  });

  it("keeps each person's record apart, and reads anything else stored there as empty", () => {
    watchRun(USER, watched());
    expect(readNotices("u2")).toEqual({ watching: [], ended: [], asked: false });
    window.localStorage.setItem(noticesKey("u2"), "not a record");
    expect(readNotices("u2")).toEqual({ watching: [], ended: [], asked: false });
    window.localStorage.setItem(noticesKey("u2"), JSON.stringify({ watching: [{ runId: 7 }], ended: "x", asked: "yes" }));
    expect(readNotices("u2")).toEqual({ watching: [], ended: [], asked: false });
  });

  it("is removed when the person signs out", () => {
    watchRun(USER, watched());
    forgetNotices(USER);
    expect(window.localStorage.getItem(noticesKey(USER))).toBeNull();
  });

  it("holds nothing of the model, the setup or a result", () => {
    watchRun(USER, watched());
    endRun(USER, "r1", "failed", new Date().toISOString(), true);
    const stored = JSON.parse(window.localStorage.getItem(noticesKey(USER)) ?? "{}") as { ended: Record<string, unknown>[] };
    expect(Object.keys(stored.ended[0] ?? {}).sort()).toEqual(
      ["endedAt", "number", "projectId", "projectName", "queuedAt", "runId", "seen", "simulationId", "simulationName", "status", "told"].sort(),
    );
  });
});

/** An ended run in the record, as the watch leaves it. */
function listed(over: Partial<EndedRun> = {}): EndedRun {
  const entry: EndedRun = { ...watched(), status: "succeeded", endedAt: new Date().toISOString(), seen: false, told: true, ...over };
  change(USER, (was) => ({ ...was, ended: [entry, ...was.ended] }));
  return entry;
}

const bell = () => screen.getByRole("button", { name: /^Notifications/ });

describe("the bell", () => {
  it("shows no count and an empty list while no run has ended", () => {
    browser("granted");
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    expect(bell().getAttribute("aria-label")).toBe("Notifications");
    expect(screen.queryByTestId("notifications-count")).toBeNull();
    fireEvent.click(bell());
    const list = within(screen.getByRole("dialog", { name: "Notifications" }));
    expect(list.getByText(`Runs that ended in the last ${KEPT_DAYS} days`)).toBeTruthy();
    expect(
      list.getByText("None yet. A run you start in this browser is listed here when it finishes, fails or is stopped at its stop limit."),
    ).toBeTruthy();
  });

  it("counts the runs not seen, keeps the count across a reload, and drops it once the list is opened", () => {
    browser("granted");
    listed();
    listed({ runId: "r2", number: 4, status: "failed" });
    const first = render(<Notifications userId={USER} onOpen={vi.fn()} />);
    expect(screen.getByTestId("notifications-count").textContent).toBe("2");
    expect(bell().getAttribute("aria-label")).toBe("Notifications, 2 not seen");
    // A reload: the page is drawn again from what the browser kept.
    first.unmount();
    const second = render(<Notifications userId={USER} onOpen={vi.fn()} />);
    expect(screen.getByTestId("notifications-count").textContent).toBe("2");
    fireEvent.click(bell());
    expect(screen.queryByTestId("notifications-count")).toBeNull();
    // Both stay marked New while the list is open, and listed after it.
    expect(within(screen.getByRole("dialog", { name: "Notifications" })).getAllByText("New")).toHaveLength(2);
    second.unmount();
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    expect(screen.queryByTestId("notifications-count")).toBeNull();
    fireEvent.click(bell());
    const list = within(screen.getByRole("dialog", { name: "Notifications" }));
    expect(list.getAllByRole("listitem")).toHaveLength(2);
    expect(list.queryByText("New")).toBeNull();
  });

  it("counts a run another tab found ended, without a reload", () => {
    browser("granted");
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    expect(screen.queryByTestId("notifications-count")).toBeNull();
    act(() => {
      // Another tab writes the record; this one is told by the browser's storage event.
      const entry: EndedRun = { ...watched(), status: "succeeded", endedAt: new Date().toISOString(), seen: false, told: true };
      window.localStorage.setItem(noticesKey(USER), JSON.stringify({ watching: [], ended: [entry], asked: false }));
      window.dispatchEvent(new StorageEvent("storage", { key: noticesKey(USER) }));
    });
    expect(screen.getByTestId("notifications-count").textContent).toBe("1");
  });

  it("lists each run by its number, its simulation, how it ended, its project and when, newest first", () => {
    browser("granted");
    vi.setSystemTime(new Date(2026, 11, 19, 15, 0));
    listed({ endedAt: new Date(2026, 11, 18, 9, 5).toISOString() });
    listed({ runId: "r2", number: 4, status: "stopped", endedAt: new Date(2026, 11, 19, 14, 32).toISOString() });
    listed({ runId: "r3", number: null, simulationName: "", projectName: "", status: "failed", endedAt: new Date(2026, 11, 19, 14, 40).toISOString() });
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    fireEvent.click(bell());
    const rows = within(screen.getByRole("dialog", { name: "Notifications" })).getAllByRole("listitem");
    const time = (h: number, m: number) => new Date(2026, 11, 19, h, m).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const day = new Date(2026, 11, 18).toLocaleDateString([], { day: "numeric", month: "short" });
    expect(rows.map((row) => row.textContent?.replace(/New$/, ""))).toEqual([
      `A run failed${time(14, 40)}`,
      `Run 4 of “Static, 5 kN” was stopped at its stop limitBracket study · ${time(14, 32)}`,
      `Run 3 of “Static, 5 kN” finishedBracket study · ${day}, ${time(9, 5)}`,
    ]);
  });

  it("opens a listed run and closes the list", () => {
    browser("granted");
    const entry = listed();
    const onOpen = vi.fn();
    render(<Notifications userId={USER} onOpen={onOpen} />);
    fireEvent.click(bell());
    fireEvent.click(screen.getByRole("button", { name: /Run 3 of/ }));
    expect(onOpen).toHaveBeenCalledWith({ ...entry, seen: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape and gives the focus back to the bell, and on a press elsewhere", () => {
    browser("granted");
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    fireEvent.click(bell());
    screen.getByRole("button", { name: "Close the notifications" }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(bell());
    fireEvent.click(bell());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["granted", "denied"] as const)("says how the browser's own notifications stand when they are %s", (permission) => {
    browser(permission);
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    fireEvent.click(bell());
    expect(screen.getByText(BROWSER_WORDS[permission])).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow browser notifications" })).toBeNull();
  });

  it("says so in a browser that has no notifications", () => {
    browser(null);
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    fireEvent.click(bell());
    expect(screen.getByText(BROWSER_WORDS.none)).toBeTruthy();
  });

  it("offers the browser's notifications from the list while they are neither allowed nor blocked", async () => {
    const { requestPermission } = browser("default");
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    fireEvent.click(bell());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Allow browser notifications" }));
    });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByText(BROWSER_WORDS.granted)).toBeTruthy();
  });
});

describe("the permission", () => {
  it("is not asked when a page loads, whatever the browser keeps", async () => {
    const { requestPermission } = browser("default");
    watchRun(USER, watched());
    listed({ runId: "r0" });
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    await tick(POLL_FIRST_MS);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    expect(readNotices(USER).asked).toBe(false);
  });

  it("is asked at the first queued run, by the browser only after the person's press, and once", async () => {
    const { requestPermission } = browser("default");
    const first = render(<Notifications userId={USER} onOpen={vi.fn()} />);
    act(() => runQueued(USER, watched()));
    const card = within(screen.getByRole("dialog", { name: "Browser notifications" }));
    expect(card.getByText(ASK_WORDS)).toBeTruthy();
    // The browser's own question waits for the press.
    expect(requestPermission).not.toHaveBeenCalled();
    // A press elsewhere does not answer for the person.
    fireEvent.mouseDown(document.body);
    expect(screen.getByRole("dialog", { name: "Browser notifications" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(card.getByRole("button", { name: "Allow browser notifications" }));
    });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    // A second run, and one after a reload: not asked again.
    act(() => runQueued(USER, watched({ runId: "r2" })));
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    first.unmount();
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    act(() => runQueued(USER, watched({ runId: "r3" })));
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("is asked once also when the person says Not now, and the browser is then never asked", () => {
    const { requestPermission } = browser("default");
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    act(() => runQueued(USER, watched()));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    // Escape closes it the same way.
    act(() => {
      window.localStorage.clear();
      runQueued(USER, watched({ runId: "r9" }));
    });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    act(() => runQueued(USER, watched({ runId: "r2" })));
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it.each(["granted", "denied", null] as const)("is not asked where the browser's answer is already %s", (permission) => {
    browser(permission);
    render(<Notifications userId={USER} onOpen={vi.fn()} />);
    act(() => runQueued(USER, watched()));
    expect(screen.queryByRole("dialog", { name: "Browser notifications" })).toBeNull();
  });
});

/** One open tab of the app: the watch and what it tells, with the page's toasts. */
function Tab({ onOpen = () => {} }: { onOpen?: (run: EndedRun) => void }) {
  useRunTelling(USER, onOpen);
  return null;
}

function openTabs(count: number, onOpen?: (run: EndedRun) => void) {
  // Each tab asks the API by fetch, as the app does.
  const states: Record<string, unknown> = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const id = String(input).replace("/api/runs/", "");
      const run = states[id];
      return run === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ run }), { status: 200 });
    }),
  );
  for (let i = 0; i < count; i++) {
    render(
      <ToastProvider>
        <Tab onOpen={onOpen} />
      </ToastProvider>,
    );
  }
  return states;
}

/** A run as GET /api/runs/:id answers it, with the fields the watch reads. */
function apiRun(status: string, finishedAt: string | null = null) {
  return {
    id: "r1",
    simulationId: "s1",
    number: 3,
    meshId: "m1",
    spec: {
      version: 1,
      analysis: "linear_static",
      geometryId: "g1",
      bodies: [{ tag: 1, material: null }],
      materials: [],
      supports: [],
      loads: [],
      mesh: { size: { value: 5, unit: "mm" } },
    },
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 10, elementCount: 4 },
    software: { clearfea: "0.0.0", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
    files: [],
    slot: { slotClass: "solve", host: null },
    estimate: null,
    stopLimit: null,
    usage: null,
    status,
    stage: null,
    progress: status === "solving" ? { startedAt: null, elapsedMs: null, cancelling: false } : null,
    problem: null,
    failure: null,
    result: null,
    createdAt: "2026-12-19T09:00:00.000Z",
    finishedAt,
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
  };
}

describe("telling a run's end", () => {
  it("reads the API's own answer about a run", () => {
    expect(validateRunResponse({ run: apiRun("solving") }).ok).toBe(true);
    expect(validateRunResponse({ run: apiRun("stopped", "2026-12-19T10:00:00.000Z") }).ok).toBe(true);
  });

  it("is done once with two tabs open: one toast, one browser notification, one entry in the bell", async () => {
    const { shown } = browser("granted");
    const states = openTabs(2);
    states.r1 = apiRun("solving");
    act(() => runQueued(USER, watched()));
    await tick(POLL_FIRST_MS);
    expect(shown).toHaveLength(0);
    states.r1 = apiRun("succeeded", "2026-12-19T10:00:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    expect(screen.getAllByText("Run 3 of “Static, 5 kN” finished.")).toHaveLength(1);
    expect(shown.map((s) => [s.title, s.options?.body, s.options?.tag])).toEqual([["Run 3 of “Static, 5 kN” finished.", "Bracket study", "r1"]]);
    expect(readNotices(USER).ended).toHaveLength(1);
    expect(unseenCount(readNotices(USER))).toBe(1);
  });

  it.each(["default", "denied", null] as const)("is done in the page alone where the browser's answer is %s", async (permission) => {
    const { shown } = browser(permission);
    const states = openTabs(1);
    states.r1 = apiRun("solving");
    act(() => runQueued(USER, watched()));
    await tick(POLL_FIRST_MS);
    states.r1 = apiRun("failed", "2026-12-19T10:00:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    const toast = screen.getByText("Run 3 of “Static, 5 kN” failed.");
    // A run that did not finish stays on screen until it is closed.
    expect(toast.closest('[role="alert"]')).not.toBeNull();
    expect(shown).toHaveLength(0);
  });

  it("leaves the browser out while the person is looking at this page", async () => {
    const { shown } = browser("granted");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const states = openTabs(1);
    states.r1 = apiRun("solving");
    act(() => runQueued(USER, watched()));
    await tick(POLL_FIRST_MS);
    states.r1 = apiRun("succeeded", "2026-12-19T10:00:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    expect(screen.getByText("Run 3 of “Static, 5 kN” finished.")).toBeTruthy();
    expect(shown).toHaveLength(0);
  });

  it("lists the run as seen, with no toast, while the person is looking at its own project", async () => {
    const { shown } = browser("granted");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    window.history.replaceState(null, "", "/app/p/p1");
    const states = openTabs(1);
    states.r1 = apiRun("solving");
    act(() => runQueued(USER, watched()));
    await tick(POLL_FIRST_MS);
    states.r1 = apiRun("succeeded", "2026-12-19T10:00:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    expect(screen.queryByText(/Run 3 of/)).toBeNull();
    expect(shown).toHaveLength(0);
    expect(readNotices(USER).ended).toMatchObject([{ runId: "r1", seen: true, told: true }]);
    window.history.replaceState(null, "", "/");
    // On another project's page it is told as anywhere.
    window.history.replaceState(null, "", "/app/p/p2");
    states.r2 = apiRun("solving");
    act(() => runQueued(USER, watched({ runId: "r2" })));
    await tick(POLL_FIRST_MS);
    states.r2 = apiRun("succeeded", "2026-12-19T10:05:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    expect(screen.getByText("Run 3 of “Static, 5 kN” finished.")).toBeTruthy();
    expect(unseenCount(readNotices(USER))).toBe(1);
    window.history.replaceState(null, "", "/");
  });

  it("says nothing of a run the person cancelled", async () => {
    const { shown } = browser("granted");
    const states = openTabs(2);
    states.r1 = apiRun("solving");
    act(() => runQueued(USER, watched()));
    await tick(POLL_FIRST_MS);
    states.r1 = apiRun("cancelled", "2026-12-19T10:00:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    expect(screen.queryByText(/Run 3 of/)).toBeNull();
    expect(shown).toHaveLength(0);
    expect(readNotices(USER)).toEqual({ watching: [], ended: [], asked: false });
  });

  it("opens the run from the browser's notification", async () => {
    const { shown } = browser("granted");
    const onOpen = vi.fn();
    const states = openTabs(1, onOpen);
    states.r1 = apiRun("solving");
    act(() => runQueued(USER, watched()));
    await tick(POLL_FIRST_MS);
    states.r1 = apiRun("stopped", "2026-12-19T10:00:00.000Z");
    await tick(2 * POLL_FIRST_MS);
    expect(shown[0]?.title).toBe("Run 3 of “Static, 5 kN” was stopped at its stop limit.");
    shown[0]?.instance.onclick?.();
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ runId: "r1", projectId: "p1", simulationId: "s1", status: "stopped" }));
  });
});

describe("the words", () => {
  it("name a run by its number and its simulation, and say how it ended", () => {
    expect(runName({ number: 2, simulationName: "Lift" })).toBe("Run 2 of “Lift”");
    expect(runName({ number: null, simulationName: "Lift" })).toBe("A run of “Lift”");
    expect(runName({ number: 2, simulationName: "" })).toBe("Run 2");
    expect(END_WORDS).toEqual({ succeeded: "finished", failed: "failed", stopped: "was stopped at its stop limit" });
    expect(endSentence({ ...watched(), status: "failed", endedAt: "", seen: false, told: true })).toBe("Run 3 of “Static, 5 kN” failed.");
  });

  it("give the time alone for today and the day with it otherwise", () => {
    const now = new Date(2026, 11, 19, 15, 0);
    const today = new Date(2026, 11, 19, 9, 5);
    const before = new Date(2026, 11, 14, 9, 5);
    const time = today.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(endedWhen(today.toISOString(), now)).toBe(time);
    expect(endedWhen(before.toISOString(), now)).toBe(`${before.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`);
  });

  it("never say server or operator", () => {
    for (const words of [ASK_WORDS, ...Object.values(BROWSER_WORDS), ...Object.values(END_WORDS)]) {
      expect(words).not.toMatch(/server|operator/i);
    }
  });
});
