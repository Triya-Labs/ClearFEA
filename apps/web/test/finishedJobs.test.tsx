// SPDX-License-Identifier: AGPL-3.0-or-later
// A finished job is on screen soon after it finished (M24.33, ADR-396): the hooks behind the
// geometry panel, the Prepare panels, the Mesh and Solver panels and the job strip, each against
// an API whose job goes on for a while and then ends; and how many requests one window makes.

import type { GeometryView, JobView, JobWait, MeshView, PrepRecipe, ProjectJob, RunView } from "@clearfea/spec";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePrepareJob } from "../src/geometry/PrepareJob";
import { GeometryPanel } from "../src/geometry/GeometryPanel";
import { runQueued, startRunWatch, WATCH_MAX_MS } from "../src/jobs/runWatch";
import { POLL_JOB_MAX_MS } from "../src/jobs/usePolling";
import { useMesh } from "../src/setup/useMesh";
import { useRun } from "../src/setup/useRun";
import { useProjectJobs } from "../src/workbench/JobStrip";

/** When the job ends, in ms after the start of the test. */
let ends = Number.POSITIVE_INFINITY;
const START = Date.parse("2026-12-22T12:00:00.000Z");
const since = () => Date.now() - START;
const done = () => since() >= ends;

const WAIT: JobWait = { status: "running", queuePosition: null, machineStarting: false, retryAfter: 2 };
const signedOut = () => {};

const geometry = (): GeometryView => ({
  id: "g1",
  name: "bracket.step",
  sizeBytes: 1000,
  status: done() ? "unconfirmed" : "importing",
  problem: null,
  declaredUnit: "SI_UNIT(.MILLI.,.METRE.)",
  detectedUnit: "mm",
  unitProblem: null,
  readingFactor: 0.001,
  scaling: 1,
  confirmedUnit: null,
  unitLocked: false,
  bodyCount: 1,
  faceCount: 7,
  size: 0.1136,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  createdAt: "2026-12-22T12:00:00.000Z",
});

const mesh = (): MeshView => ({
  id: "m1",
  geometryId: "g1",
  size: { value: 5, unit: "mm" },
  order: 2,
  local: [],
  status: done() ? "ready" : "meshing",
  problem: null,
  nodeCount: done() ? 7108 : null,
  elementCount: done() ? 4000 : null,
  quality: null,
  edgesKept: true,
  createdAt: "2026-12-22T12:00:00.000Z",
});

const run = (): RunView => ({
  id: "r1",
  simulationId: "s1",
  number: 1,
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
  mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
  software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
  files: [],
  slot: { slotClass: "solve", host: null },
  estimate: null,
  stopLimit: null,
  usage: null,
  status: done() ? "failed" : "solving",
  stage: done() ? null : "solving",
  progress: { startedAt: null, elapsedMs: null, cancelling: false },
  problem: done() ? "The solver stopped." : null,
  failure: null,
  result: null,
  createdAt: "2026-12-22T12:00:00.000Z",
  finishedAt: done() ? new Date(START + ends).toISOString() : null,
  rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
});

const prepareJob = (): JobView => ({
  id: "j1",
  type: "prepare",
  targetId: "g1",
  status: done() ? "succeeded" : "running",
  stage: null,
  failureCategory: null,
  failureCause: null,
  failureMessage: null,
  createdAt: "2026-12-22T12:00:00.000Z",
  claimedAt: "2026-12-22T12:00:00.000Z",
  finishedAt: done() ? new Date(START + ends).toISOString() : null,
});

const projectJob = (): ProjectJob => ({
  id: "j2",
  type: "solve",
  status: done() ? "succeeded" : "running",
  stage: done() ? null : "solving",
  label: "Static, Run 1",
  geometryId: "g1",
  simulationId: "s1",
  runId: "r1",
  failureMessage: null,
  createdAt: "2026-12-22T12:00:00.000Z",
  finishedAt: done() ? new Date(START + ends).toISOString() : null,
  ...(done() ? {} : { wait: WAIT }),
});

const wait = () => (done() ? {} : { wait: WAIT });
const prepareAnswer = () => ({ job: prepareJob(), preview: true, result: null, preparationId: null, ...wait() });

const ROUTES: Record<string, () => unknown> = {
  "GET /api/geometries": () => ({ geometries: [geometry()] }),
  "GET /api/geometries/g1": () => ({ geometry: geometry(), ...wait() }),
  "POST /api/geometries/g1/preparations/preview": prepareAnswer,
  "GET /api/geometries/g1/prepare-jobs/j1": prepareAnswer,
  "GET /api/simulations/s1/meshes": () => ({ meshes: [{ meshId: "mesh-1", mesh: mesh(), ...wait() }] }),
  "GET /api/simulations/s1/runs": () => ({ runs: [run()] }),
  "GET /api/runs/r1": () => ({ run: run(), ...wait() }),
  "GET /api/projects/p1/jobs": () => ({ jobs: [projectJob()] }),
};

/** A run queued in this browser, as the run watch lists it. */
const watched = (runId: string) => ({
  runId,
  projectId: "p1",
  projectName: "Bracket study",
  simulationId: "s1",
  simulationName: "Static",
  number: 1,
  queuedAt: new Date().toISOString(),
});

/** Stops the run watch a test started, also when the test failed, so that it tells no later test's run. */
let stopWatch = () => {};

/** Every request made, by "METHOD /path", with when it was made. */
let requests: { key: string; at: number }[] = [];

beforeEach(() => {
  ends = Number.POSITIVE_INFINITY;
  requests = [];
  window.localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      requests.push({ key, at: since() });
      const log = /^GET \/api\/runs\/r1\/log\?after=(\d+)$/.exec(key);
      const body = log !== null ? { text: "", next: Number(log[1]), more: false } : ROUTES[key]?.();
      if (body === undefined) throw new Error(`Unexpected request ${key}`);
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
});

afterEach(() => {
  stopWatch();
  stopWatch = () => {};
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.localStorage.clear();
});

/** Lets `ms` pass, a tenth of a second at a time, since React draws what a check found only after each `act`. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 100) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(100, left))));
}

/** How long after the job's end the screen first shows it, to a tenth of a second. */
async function lateness(shown: () => boolean): Promise<number> {
  await pass(ends - 100 - since());
  expect(shown()).toBe(false);
  while (!shown() && since() < ends + 60_000) await pass(100);
  return since() - ends;
}

// Ends all through the first minute: with the back-off as it was, which came to 30 s between two
// checks, the later ones were shown up to 29 s late.
describe.each([5_000, 13_000, 33_000, 65_000])("a job that finishes after %i ms (M24.33, ADR-396)", (end) => {
  beforeEach(() => {
    ends = end;
  });

  it("shows a finished import within 5 s", async () => {
    render(<GeometryPanel onSignedOut={signedOut} />);
    expect(await lateness(() => screen.queryByText("Confirm the unit") !== null)).toBeLessThanOrEqual(POLL_JOB_MAX_MS);
  });

  it("shows a finished preparation within 5 s", async () => {
    const { result } = renderHook(() => usePrepareJob("g1", { onSignedOut: signedOut, imported: { bodies: 1, faces: 6, edges: 12 } }));
    await act(async () => result.current.ask({ version: 1, steps: [] } as unknown as PrepRecipe, true));
    expect(await lateness(() => !result.current.running)).toBeLessThanOrEqual(POLL_JOB_MAX_MS);
  });

  it("shows a finished mesh within 5 s", async () => {
    const { result } = renderHook(() => useMesh("s1", signedOut));
    expect(await lateness(() => result.current.meshes.get("mesh-1")?.status === "ready")).toBeLessThanOrEqual(POLL_JOB_MAX_MS);
  });

  it("shows a finished run within 5 s", async () => {
    const { result } = renderHook(() => useRun("s1", signedOut));
    expect(await lateness(() => result.current.run?.status === "failed")).toBeLessThanOrEqual(POLL_JOB_MAX_MS);
  });

  it("shows it finished in the job strip within 5 s", async () => {
    const { result } = renderHook(() => useProjectJobs("p1", "", signedOut));
    expect(await lateness(() => result.current.jobs?.[0]?.status === "succeeded")).toBeLessThanOrEqual(POLL_JOB_MAX_MS);
  });

  it("tells a run's end from the run watch within 10 s, also in a hidden tab", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const onEnded = vi.fn();
    stopWatch = startRunWatch("u1", { onEnded });
    act(() => runQueued("u1", watched("r1")));
    expect(await lateness(() => onEnded.mock.calls.length > 0)).toBeLessThanOrEqual(WATCH_MAX_MS);
  });
});

describe("what following a run asks of the server (M24.33, ADR-396)", () => {
  it("is at most half of the 120 requests a minute a server may allow a person, for one window", async () => {
    renderHook(() => useRun("s1", signedOut));
    renderHook(() => useProjectJobs("p1", "", signedOut));
    stopWatch = startRunWatch("u1", { onEnded: () => {} });
    act(() => runQueued("u1", watched("r1")));
    await pass(60_000);
    const from = requests.length;
    await pass(60_000);
    // The run and its log 12 times each, the job strip 12 and the watch 6.
    expect(requests.length - from).toBe(42);
  });

  it("does not grow with the number of runs watched", async () => {
    const read = vi.fn(async () => ({ kind: "solving" }) as const);
    stopWatch = startRunWatch("u1", { onEnded: () => {}, read });
    act(() => {
      for (const runId of ["r1", "r2", "r3"]) runQueued("u1", watched(runId));
    });
    await pass(60_000);
    read.mockClear();
    await pass(60_000);
    expect(read.mock.calls.length).toBeLessThanOrEqual(6);
  });
});
