// SPDX-License-Identifier: AGPL-3.0-or-later
// The states a run's panel is drawn in for the record of what it shows (M25.7a, ADR-348 item 11):
// a static run with everything a run of today keeps, a steady thermal run, a thermal stress run,
// a modal run, a run of load cases on an iterative solver and a run copied from an example. Each
// carries every figure, note and record its kind of run can have, so that the record holds every
// value and sentence the panel drew before it was rebuilt.

import type { RunView, SimulationSpec, SolveResult } from "@clearfea/spec";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { resultUnits } from "../src/setup/displayUnits";
import { type ResultChoice, RunPanel } from "../src/setup/RunPanel";
import { runStatus } from "../src/setup/spec";

const at = (value: number, node: number, position: [number, number, number]) => ({ value, node, position });
const point = (value: number, position: [number, number, number]) => ({ value, element: 12, point: 3, body: 1, position });

function spec(analysis: SimulationSpec["analysis"], more: Partial<SimulationSpec> = {}): SimulationSpec {
  return {
    version: 1,
    analysis,
    geometryId: "g1",
    bodies: [
      { tag: 1, material: "m1" },
      { tag: 2, material: "m1" },
    ],
    materials: [],
    supports: [{ id: "s-1", type: "fixed", name: "Base", faces: [3] } as never, { id: "s-2", type: "fixed", name: "Rim", faces: [], edges: [7] } as never],
    loads: [
      { id: "l-1", type: "force", name: "Top", faces: [5] } as never,
      { id: "l-2", type: "heat_flux", name: "Heater", faces: [6] } as never,
    ],
    mesh: { size: { value: 5, unit: "mm" }, order: 2, local: [] },
    solver: "pastix",
    bonds: [{ id: "b-1", status: "detected" } as never],
    ...more,
  };
}

const STRUCTURAL: SolveResult = {
  nodes: 7108,
  displacement: { max: at(1.2e-4, 17, [0.1, 0.05, 0.02]) },
  vonMises: { min: at(1.5e3, 3, [0, 0.05, 0]), max: at(2.4e8, 40, [0.1497, 0.055, 0.0023]) },
  tresca: { max: at(2.6e8, 40, [0, 0, 0]) },
  equivalentStrain: { max: at(1.2e-3, 40, [0, 0, 0]) },
  stressError: { max: at(0.18, 41, [0.01, 0, 0]), atPeak: 0.12 },
  integrationPoints: {
    points: 16_000,
    vonMises: point(2e8, [0, 0, 0.001]),
    tresca: point(2.2e8, [0, 0, 0.001]),
    principal1: point(2.1e8, [0, 0, 0.001]),
    principal3: point(-3e7, [0, 0, 0.001]),
    difference: 0.2,
    warned: true,
    spread: 0.31,
  },
  safetyFactor: { min: at(1.04, 40, [0.1497, 0.055, 0.0023]) },
  reactions: [
    { supportId: "s-1", force: [0, 0, -400], moment: [2, -1.5, 0], point: [0, 0.05, 0.01] },
    { supportId: "s-2", force: [12.5, 0, -0.25] },
  ],
  loads: [{ loadId: "l-1", force: [-12.5, 0, 400.25], moment: [0, 0, 0] }],
  balance: {
    appliedForce: [-12.5, 0, 400.25],
    appliedMoment: [-2, 1.5, 0],
    reactionForce: [12.5, 0, -400.25],
    reactionMoment: [2, -1.5, 0],
    forceScale: 400,
    momentScale: 48,
    forceRatio: 2.5e-7,
    momentRatio: 2.1e-7,
  },
  extremes: [
    { quantity: "displacement", min: at(0, 0, [0, 0, 0]), max: at(1.2e-4, 17, [0.1, 0.05, 0.02]) },
    { quantity: "vonMises", min: at(1.5e3, 3, [0, 0.05, 0]), max: at(2.4e8, 40, [0.1497, 0.055, 0.0023]) },
    { quantity: "safetyFactor", min: at(1.04, 40, [0.1497, 0.055, 0.0023]), max: at(15, 3, [0, 0.05, 0]) },
  ],
  bodies: [
    { body: 1, volume: 2e-6, mass: 0.0157, centre: [0.01, 0.005, 0.005] },
    { body: 2, volume: 1e-6 },
  ],
  software: { calculix: "2.21" },
};

const THERMAL: SolveResult = {
  nodes: 7108,
  temperature: { min: at(293.15, 3, [0.1, 0.05, 0]), max: at(373.15, 40, [0, 0, 0]) },
  heatFlux: { max: at(4000, 12, [0.05, 0, 0]) },
  heatFlows: [
    { loadId: "l-2", heat: 25 },
    { loadId: "l-3", heat: -24.9999 },
  ],
  heatBalance: { heatIn: 25, heatOut: 24.9999, scale: 25, ratio: 4e-6 },
  // PaStiX crashed and SPOOLES solved it again (ADR-108).
  solver: "spooles",
  bodies: [{ body: 1, volume: 3e-6, mass: 0.02, centre: [0.02, 0.01, 0.005] }],
  software: { calculix: "2.21" },
};

const MODAL: SolveResult = {
  nodes: 7108,
  frequencies: [-0.0021, 0.0008, 64.8335, 129.526],
  frequencyRangeCovered: false,
  rigidModes: { expected: 6, found: 2 },
  bodies: [{ body: 1, volume: 2e-6, mass: 0.0157, centre: [0.01, 0.005, 0.005] }],
  software: { calculix: "2.21" },
};

function run(analysis: SimulationSpec["analysis"], result: SolveResult, more: Partial<RunView> = {}): RunView {
  return {
    id: "r1aa2bb3cc",
    simulationId: "s1",
    number: 2,
    meshId: "m1",
    spec: spec(analysis),
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4102 },
    software: { clearfea: "0.0.0+d9d394b", deckFormat: 7, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
    files: ["nodes.bin", "deck.inp", "solver.log", "results.frd", "results.dat"],
    slot: { slotClass: "solve", host: "host-1" },
    estimate: {
      estimator: 9,
      nodes: 7108,
      memoryBytes: 512 * 1024 * 1024,
      seconds: 14,
      extrapolated: false,
      sizes: [],
      recommended: null,
    },
    stopLimit: { multiplier: 3, seconds: 42 },
    usage: { seconds: 13, counted: true, peakMemoryBytes: 400 * 1024 * 1024 } as RunView["usage"],
    status: "succeeded",
    stage: null,
    progress: { startedAt: null, elapsedMs: null, cancelling: false },
    problem: null,
    failure: null,
    result,
    createdAt: "2026-10-15T12:00:00.000Z",
    finishedAt: "2026-10-15T12:01:00.000Z",
    rawOutput: { pinned: false, keptUntil: "2026-10-29T12:01:00.000Z", removedAt: null, rerunOf: null },
    acknowledgedWarnings: ["The mesh has 3 elements whose shape is warned of."],
    ...more,
  };
}

const LOAD_CASES_SPEC = spec("linear_static", {
  solver: "iterative_cholesky",
  loadCases: [
    { id: "c-1", name: "Pressure", loads: ["l-1"] } as never,
    { id: "c-2", name: "Wind", loads: [] } as never,
  ],
  combinations: [{ id: "k-1", name: "Ultimate", terms: [{ loadCase: "c-1", factor: 1.35 }] } as never],
});

export type RunPanelState = { name: string; run: RunView; choice: ResultChoice };

const CHOICE: ResultChoice = { quantity: "vonMises", deformation: "auto", mode: 1, animate: false };

/** The six states of the record, in its order. */
export const RUN_PANEL_STATES: readonly RunPanelState[] = [
  { name: "static", run: run("linear_static", STRUCTURAL), choice: CHOICE },
  {
    name: "steady thermal",
    run: run("steady_thermal", THERMAL, { spec: spec("steady_thermal", { loads: [...spec("steady_thermal").loads, { id: "l-3", type: "convection", name: "Air", faces: [8] } as never] }) }),
    choice: { ...CHOICE, quantity: "temperature", deformation: "undeformed" },
  },
  {
    name: "thermal stress",
    run: run("thermal_stress", { ...STRUCTURAL, ...THERMAL, solver: undefined, heatFlows: [THERMAL.heatFlows?.[0] as never] }),
    choice: CHOICE,
  },
  { name: "modal", run: run("modal", MODAL), choice: { ...CHOICE, quantity: "modeShape" as never } },
  {
    name: "load cases",
    run: run("linear_static", {
      ...STRUCTURAL,
      solver: "iterative_cholesky",
      resultSets: [
        { set: 1, kind: "loadCase", id: "c-1", name: "Pressure", result: STRUCTURAL },
        { set: 2, kind: "loadCase", id: "c-2", name: "Wind", result: STRUCTURAL },
        { set: 3, kind: "combination", id: "k-1", name: "Ultimate", result: { ...STRUCTURAL, stressError: undefined } },
      ],
    }, { spec: LOAD_CASES_SPEC }),
    choice: { ...CHOICE, set: 3 },
  },
  {
    name: "copied example",
    run: run("linear_static", { ...STRUCTURAL, integrationPoints: { ...(STRUCTURAL.integrationPoints as NonNullable<SolveResult["integrationPoints"]>), difference: 0.025, warned: false } }, {
      copiedFrom: { exampleId: "plate-with-hole", title: "Plate with a hole" },
      usage: null,
      estimate: null,
      stopLimit: null,
      slot: { slotClass: "solve", host: null },
      acknowledgedWarnings: undefined,
    }),
    choice: CHOICE,
  },
];

const nothing = () => {};

/**
 * Answers what a run's panel asks of the API by itself: its share link (none). Any other request
 * is a test error.
 */
export function serveRunPanel(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (/^\/api\/runs\/[^/]+\/share$/.test(path)) return new Response(JSON.stringify({ share: null }), { status: 200 });
      throw new Error(`Unexpected request ${path}`);
    }),
  );
}

/** Draws a state's run panel as the workbench does, with the metric (mm) units. */
export function drawRunPanel(state: RunPanelState, more: Record<string, unknown> = {}) {
  return render(
    <RunPanel
      status={runStatus(state.run)}
      run={state.run}
      currentSpec={state.run.spec}
      frozen={{ topology: undefined, preparationId: null }}
      log="CalculiX 2.21 finished."
      units={resultUnits("metric-mm", {})}
      unitChoice={{}}
      onUnitChange={nothing}
      onUnitReset={nothing}
      requesting={false}
      onCancel={nothing}
      onRerun={nothing}
      onRunChanged={nothing}
      choice={state.choice}
      onChoiceChange={nothing}
      bodyLabels={new Map([[1, "Plate"]])}
      {...more}
    />,
  );
}
