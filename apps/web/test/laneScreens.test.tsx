// SPDX-License-Identifier: AGPL-3.0-or-later
// The lanes on screen (M23.2b, ADR-375): the Solver panel's lane rows, a waiting run's lane, place
// and expected start, a solving run's steps, and the job strip's words for a queued run.

import type { JobWait, ProjectJob, RunLanes, RunView } from "@clearfea/spec";
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LaneRows, laneHint, laneTime, NO_SLOT_START, noSlotWords, startWords, stepsWords, WaitingRows } from "../src/setup/lanes";
import { cappedByLane } from "../src/setup/RunPanel";
import { runStatus } from "../src/setup/spec";
import { jobState } from "../src/workbench/JobStrip";
import { drawRunPanel, RUN_PANEL_STATES, serveRunPanel } from "./runPanelStates";

const GiB = 1024 ** 3;

const LIMITS: RunLanes["limits"] = [
  { lane: "standard", admitSeconds: 300, stopSeconds: 450, memoryBytes: 14 * GiB, dofs: 590_000, elements: 140_000 },
  { lane: "quick", admitSeconds: 60, stopSeconds: 120, memoryBytes: 6 * GiB, dofs: 190_000, elements: 45_000 },
];

const lanes = (over: Partial<RunLanes> = {}): RunLanes => ({ lane: "quick", refusal: null, expectedStartSeconds: 0, limits: LIMITS, ...over });

afterEach(cleanup);

describe("the words of the lanes (M23.2b)", () => {
  it("writes a lane's times, a start and a run's steps", () => {
    expect(laneTime(60)).toBe("1 min");
    expect(laneTime(450)).toBe("7 min 30 s");
    expect(laneTime(45)).toBe("45 s");
    expect(laneTime(7200)).toBe("2 h");
    expect(startWords(0)).toBe("now");
    expect(startWords(30)).toBe("in less than a minute");
    expect(startWords(170)).toBe("in about 3 minutes");
    expect(stepsWords({ startedAt: null, elapsedMs: 1000, cancelling: false, stepsDone: 1, steps: 3 })).toBe("1 of 3 steps");
    expect(stepsWords({ startedAt: null, elapsedMs: 1000, cancelling: false, stepsDone: 5, steps: 3 })).toBe("3 of 3 steps");
    expect(stepsWords({ startedAt: null, elapsedMs: 1000, cancelling: false, stepsDone: null, steps: null })).toBeNull();
    expect(stepsWords({ startedAt: null, elapsedMs: 1000, cancelling: false })).toBeNull();
    expect(stepsWords(null)).toBeNull();
  });

  it("gives each lane's limits and the size of model that fits it behind the Lane row's ? mark, the quick lane first", () => {
    expect(laneHint(lanes())).toBe(
      "The quick lane takes runs estimated at up to 1 min and stops them at 2 min; a model like this one may have about 190,000 degrees of freedom in it with this analysis and solver, about 45,000 elements. " +
        "The standard lane takes runs estimated at up to 5 min and stops them at 7 min 30 s; a model like this one may have about 590,000 degrees of freedom in it with this analysis and solver, about 140,000 elements. " +
        "A run goes in the first lane its estimated time and memory fit.",
    );
    const none = laneHint(lanes({ limits: [{ ...LIMITS[1], dofs: 0, elements: 0 } as RunLanes["limits"][number]] }));
    expect(none).toContain("no model like this one fits it with this analysis and solver");
  });

  it("says when the lane's stop time is the run's stop limit", () => {
    expect(cappedByLane(50, 3, 120)).toBe(true); // 150 s own, 120 s lane
    expect(cappedByLane(30, 3, 120)).toBe(false); // 90 s own
    expect(cappedByLane(50, 3, null)).toBe(false);
  });
});

describe("the Solver panel's lane rows (M23.2b)", () => {
  it("names the lane and when a run would start", () => {
    const view = render(<LaneRows lanes={lanes({ expectedStartSeconds: 170 })} />);
    expect(view.getByTestId("estimate-lane").textContent).toBe("Quick");
    expect(view.getByTestId("estimate-start").textContent).toBe("in about 3 minutes");
  });

  it("names the standard lane, and starts now with nothing ahead", () => {
    const view = render(<LaneRows lanes={lanes({ lane: "standard", expectedStartSeconds: 0 })} />);
    expect(view.getByTestId("estimate-lane").textContent).toBe("Standard");
    expect(view.getByTestId("estimate-start").textContent).toBe("now");
  });

  it("says None over the standard lane, with no start", () => {
    const view = render(<LaneRows lanes={lanes({ lane: null, refusal: "The run is estimated at about 9 min.", expectedStartSeconds: null })} />);
    expect(view.getByTestId("estimate-lane").textContent).toBe("None: over the standard lane");
    expect(view.queryByTestId("estimate-start")).toBeNull();
  });

  it("draws nothing for a server from before the lanes", () => {
    const view = render(<LaneRows lanes={null} />);
    expect(view.container.textContent).toBe("");
  });
});

describe("a run's view while it waits and solves (M23.2b)", () => {
  beforeEach(serveRunPanel);
  afterEach(() => vi.unstubAllGlobals());

  const base = RUN_PANEL_STATES[0] as (typeof RUN_PANEL_STATES)[number];
  const solving = (over: Partial<RunView>): RunView => ({
    ...base.run,
    status: "solving",
    result: null,
    finishedAt: null,
    stage: "queued",
    progress: { startedAt: null, elapsedMs: null, cancelling: false },
    ...over,
  });
  const wait = (over: Partial<JobWait> = {}): JobWait => ({
    status: "queued",
    queuePosition: 2,
    machineStarting: false,
    retryAfter: 10,
    lane: "quick",
    expectedStartSeconds: 95,
    ...over,
  });

  it("gives a queued run's lane, its place in the queue and when it is expected to start", () => {
    const view = drawRunPanel({ ...base, run: solving({}) }, { wait: wait() });
    const job = within(view.getByRole("region", { name: "Running job" }));
    expect(job.getByRole("status", { name: "Run stage" }).textContent).toBe("Waiting for the solver…");
    expect(job.getByTestId("run-lane").textContent).toBe("Quick");
    expect(job.getByTestId("run-queue-place").textContent).toBe("2nd");
    expect(job.getByTestId("run-expected-start").textContent).toBe("in about 2 minutes");
    expect(job.queryByTestId("run-elapsed")).toBeNull();
  });

  it("says a queued run starts now when nothing is ahead, and leaves out what the server does not give", () => {
    const view = drawRunPanel({ ...base, run: solving({ slot: { slotClass: "solve", host: null } }) }, { wait: wait({ lane: undefined, queuePosition: null, expectedStartSeconds: undefined }) });
    const job = within(view.getByRole("region", { name: "Running job" }));
    expect(job.queryByTestId("run-lane")).toBeNull();
    expect(job.queryByTestId("run-queue-place")).toBeNull();
    expect(job.queryByTestId("run-expected-start")).toBeNull();
    const now = drawRunPanel({ ...base, run: solving({}) }, { wait: wait({ expectedStartSeconds: 0, lane: "standard" }) });
    expect(within(now.getAllByRole("region", { name: "Running job" })[1] as HTMLElement).getByTestId("run-expected-start").textContent).toBe("now");
  });

  it("gives a solving run of several steps the steps finished beside its time, and a run of one step none", () => {
    const several = drawRunPanel(
      {
        ...base,
        run: solving({
          stage: "solving",
          slot: { slotClass: "standard", host: null },
          progress: { startedAt: "2026-12-20T10:00:00.000Z", elapsedMs: 65_000, cancelling: false, stepsDone: 1, steps: 3 },
        }),
      },
      { wait: wait({ status: "running", queuePosition: null, expectedStartSeconds: undefined, lane: "standard" }) },
    );
    const job = within(several.getByRole("region", { name: "Running job" }));
    expect(job.getByTestId("run-lane").textContent).toBe("Standard");
    expect(job.getByTestId("run-steps").textContent).toBe("1 of 3 steps");
    expect(job.getByTestId("run-elapsed").textContent).toMatch(/^1:05 of about /);
    expect(job.queryByTestId("run-queue-place")).toBeNull();
    cleanup();
    const one = drawRunPanel({
      ...base,
      run: solving({ stage: "solving", progress: { startedAt: "2026-12-20T10:00:00.000Z", elapsedMs: 5_000, cancelling: false, stepsDone: null, steps: null } }),
    });
    expect(within(one.getByRole("region", { name: "Running job" })).queryByTestId("run-steps")).toBeNull();
  });

  it("says a run no solver has taken is waiting, and one the solver has is being solved", () => {
    expect(runStatus(solving({})).notes).toEqual(["The run is waiting for the solver."]);
    expect(runStatus(solving({ progress: { startedAt: "2026-12-20T10:00:00.000Z", elapsedMs: 3_000, cancelling: false } })).notes).toEqual([
      "The simulation is being solved.",
    ]);
  });

  it("says a queued run no solver slot holds is waiting for a machine with enough memory, with no start time (M24.24)", () => {
    const run = solving({ estimate: { ...(base.run.estimate as NonNullable<RunView["estimate"]>), memoryBytes: 7 * GiB } });
    const view = drawRunPanel({ ...base, run }, { wait: wait({ lane: "standard", expectedStartSeconds: undefined, noSlotHolds: true }) });
    const job = within(view.getByRole("region", { name: "Running job" }));
    const stage = job.getByRole("status", { name: "Run stage" });
    expect(stage.textContent).toBe(
      "Waiting for the solver: no machine now taking work has a solver slot that holds this run's estimated peak memory of 7 GiB. " +
        "The run may wait until a machine with enough memory takes work; it can be cancelled.",
    );
    expect(stage.getAttribute("data-kind")).toBe("warn");
    expect(job.getByTestId("run-lane").textContent).toBe("Standard");
    expect(job.getByTestId("run-queue-place").textContent).toBe("2nd");
    expect(job.getByTestId("run-expected-start").textContent).toBe(NO_SLOT_START);
    expect(job.getByRole("button", { name: "Cancel the run" })).toBeTruthy();
  });

  it("keeps no start time it cannot keep even when a server sends one beside the word, and says nothing of it while cancelling", () => {
    const view = render(<WaitingRows run={{ slot: { slotClass: "solve", host: null } }} wait={wait({ noSlotHolds: true, expectedStartSeconds: 0 })} />);
    expect(view.getByTestId("run-expected-start").textContent).toBe(NO_SLOT_START);
    cleanup();
    const cancelling = drawRunPanel(
      { ...base, run: solving({ progress: { startedAt: null, elapsedMs: null, cancelling: true } }) },
      { wait: wait({ noSlotHolds: true, expectedStartSeconds: undefined }) },
    );
    const job = within(cancelling.getByRole("region", { name: "Running job" }));
    expect(job.getByRole("status", { name: "Run stage" }).textContent).toMatch(/^Cancelling/);
    expect(job.queryByTestId("run-expected-start")).toBeNull();
  });

  it("words a run without a memory estimate without a figure", () => {
    expect(noSlotWords(null)).toBe(
      "Waiting for the solver: no machine now taking work has a solver slot that holds the memory this run is estimated to need. " +
        "The run may wait until a machine with enough memory takes work; it can be cancelled.",
    );
  });

  it("draws the waiting rows from the wait alone", () => {
    const view = render(<WaitingRows run={{ slot: { slotClass: "solve", host: null } }} wait={wait({ queuePosition: 11 })} />);
    expect(view.getByTestId("run-queue-place").textContent).toBe("11th");
    expect(view.getByTestId("run-lane").textContent).toBe("Quick");
  });
});

describe("the job strip's words for a queued run (M23.2b)", () => {
  const job = (over: Partial<ProjectJob>): ProjectJob => ({
    id: "j1",
    type: "solve",
    status: "queued",
    stage: null,
    label: "Static structural, run 1",
    geometryId: "g1",
    simulationId: "s1",
    runId: "r1",
    failureMessage: null,
    createdAt: "2026-12-20T10:00:00.000Z",
    finishedAt: null,
    ...over,
  });

  it("names a run's lane, its place and its expected start", () => {
    expect(jobState(job({ wait: { status: "queued", queuePosition: 2, machineStarting: false, retryAfter: 10, lane: "quick", expectedStartSeconds: 170 } }))).toBe(
      "quick lane, 2nd in the queue, starts in about 3 minutes",
    );
    expect(jobState(job({ wait: { status: "queued", queuePosition: 1, machineStarting: false, retryAfter: 5, lane: "standard", expectedStartSeconds: 0 } }))).toBe(
      "standard lane, 1st in the queue, starts now",
    );
  });

  it("says that no slot has enough memory for a run no solver slot holds, and gives no start (M24.24)", () => {
    expect(jobState(job({ wait: { status: "queued", queuePosition: 1, machineStarting: false, retryAfter: 5, lane: "standard", noSlotHolds: true } }))).toBe(
      "standard lane, 1st in the queue, no slot has enough memory",
    );
  });

  it("keeps the words of a server from before the lanes, and of a job that is not a run", () => {
    expect(jobState(job({ wait: { status: "queued", queuePosition: 2, machineStarting: false, retryAfter: 10 } }))).toBe("2nd in the queue");
    expect(jobState(job({ type: "mesh", wait: { status: "queued", queuePosition: 3, machineStarting: false, retryAfter: 10, lane: "light" } }))).toBe("3rd in the queue");
    expect(jobState(job({ wait: { status: "queued", queuePosition: 2, machineStarting: true, retryAfter: 15, lane: "quick" } }))).toBe("waiting for a machine");
    expect(jobState(job({}))).toBe("queued");
    // Asked to stop, whatever its stage says, until its worker has stopped (M24.36).
    expect(jobState(job({ type: "mesh", status: "running", stage: "meshing", wait: { status: "running", queuePosition: null, machineStarting: false, retryAfter: 2, cancelling: true } }))).toBe("cancelling");
  });
});
