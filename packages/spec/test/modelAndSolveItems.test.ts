// SPDX-License-Identifier: AGPL-3.0-or-later
// The Model and Solve items of M21.9 (ADR-312): suppressed items, output requests, a force's
// scope, the frequency range and the heat flow and perfectly insulated thermal conditions, as
// the setup checks them before a run.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  faceHeatConflicts,
  forceScope,
  frequencyRangeProblem,
  type Load,
  outputsOf,
  preRunProblems,
  type SimulationSpec,
  solvedSetup,
  validateSimulationSpec,
} from "../src";

const topology = {
  bodies: [{ tag: 1 }],
  faces: [{ tag: 1 }, { tag: 2 }, { tag: 3 }],
  edges: [{ tag: 1 }, { tag: 2 }],
};

function spec(): SimulationSpec {
  const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

const newton = (value: number) => ({ value, unit: "N" });
const mm = (value: number) => ({ value, unit: "mm" });

function force(scope: Partial<Extract<Load, { type: "force" }>>): Extract<Load, { type: "force" }> {
  return { id: "f", type: "force", name: "Point force", faces: [], x: newton(0), y: newton(-10), z: newton(0), ...scope };
}

function messages(s: SimulationSpec): string[] {
  return preRunProblems(s, topology).map((p) => p.message);
}

describe("suppressed supports and loads", () => {
  it("leaves them out of the solved setup and keeps the setup when none is", () => {
    const s = spec();
    expect(solvedSetup(s)).toBe(s);
    const held = { ...s, loads: s.loads.map((l) => ({ ...l, suppressed: true })) };
    expect(solvedSetup(held).loads).toEqual([]);
    expect(solvedSetup(held).supports).toEqual(s.supports);
  });

  it("asks nothing of a suppressed load, and a setup whose only load is suppressed for a load", () => {
    const s = spec();
    const empty = { ...s, loads: s.loads.map((l) => (l.type === "force" ? { ...l, faces: [], suppressed: true } : l)) };
    expect(messages(empty).some((m) => m.includes("has no faces"))).toBe(false);
    const none = { ...s, loads: s.loads.map((l) => ({ ...l, suppressed: true })) };
    expect(preRunProblems(none, topology).some((p) => p.item === "loads")).toBe(true);
  });
});

describe("output requests", () => {
  it("keeps every result without requests and the error estimate only with the stress", () => {
    expect(outputsOf({})).toEqual({ stress: true, strain: true, reactions: true, errorEstimate: true });
    expect(outputsOf({ outputRequests: { strain: false } })).toEqual({
      stress: true,
      strain: false,
      reactions: true,
      errorEstimate: true,
    });
    expect(outputsOf({ outputRequests: { stress: false, errorEstimate: true } }).errorEstimate).toBe(false);
  });
});

describe("a force on edges or vertices", () => {
  it("acts on vertices, else edges, else faces", () => {
    expect(forceScope(force({ faces: [1] }))).toBe("faces");
    expect(forceScope(force({ edges: [1] }))).toBe("edges");
    expect(forceScope(force({ points: [{ x: mm(0), y: mm(0), z: mm(0) }] }))).toBe("vertices");
  });

  function withForce(f: Load): SimulationSpec {
    const s = spec();
    return { ...s, loads: [f] };
  }

  it("is complete on its edges or vertices, without faces", () => {
    expect(messages(withForce(force({ edges: [1] })))).toEqual([]);
    expect(messages(withForce(force({ points: [{ x: mm(10), y: mm(0), z: mm(0) }] })))).toEqual([]);
  });

  it("asks for its edges or vertices, a whole position, and one kind of entity", () => {
    expect(messages(withForce(force({ edges: [] })))).toContain(
      'Load "Point force" has no edges. Select the edges it acts on and add them to it.',
    );
    expect(messages(withForce(force({ points: [{ x: mm(10), y: null, z: mm(0) }] })))).toContain(
      'Vertex 1 of load "Point force" has no complete position. Pick it again.',
    );
    expect(messages(withForce(force({ faces: [1], edges: [2] })))).toContain(
      'Load "Point force" acts on more than one kind of entity. A force acts on faces, edges or vertices; split it into one force for each.',
    );
  });
});

describe("the frequency range", () => {
  const hz = (value: number) => ({ value, unit: "Hz" });

  it("is none without one, and needs a bound, bounds of zero or more and a lower one below the upper", () => {
    expect(frequencyRangeProblem({})).toBeNull();
    expect(frequencyRangeProblem({ frequencyRange: { lower: hz(20), upper: hz(100) } })).toBeNull();
    expect(frequencyRangeProblem({ frequencyRange: { lower: null, upper: hz(100) } })).toBeNull();
    expect(frequencyRangeProblem({ frequencyRange: { lower: null, upper: null } })).toMatch(/no bounds/);
    expect(frequencyRangeProblem({ frequencyRange: { lower: hz(-1), upper: null } })).toMatch(/below zero/);
    expect(frequencyRangeProblem({ frequencyRange: { lower: null, upper: hz(0) } })).toMatch(/not above zero/);
    expect(frequencyRangeProblem({ frequencyRange: { lower: hz(50), upper: hz(50) } })).toMatch(/not below/);
  });
});

describe("heat flow and perfectly insulated faces", () => {
  const watts = (value: number) => ({ value, unit: "W" });
  const base = (loads: Load[]): SimulationSpec => ({ ...spec(), analysis: "steady_thermal", loads });

  it("refuses a perfectly insulated face that a thermal condition acts on or holds", () => {
    const sealed: Load = { id: "i", type: "insulated", name: "Sides", faces: [2, 3] };
    const flow: Load = { id: "q", type: "heat_flow", name: "Heater", faces: [3], flow: watts(5) };
    const held: Load = { id: "t", type: "fixed_temperature", name: "Cold", faces: [2], temperature: { value: 20, unit: "°C" } };
    expect(faceHeatConflicts(base([held, flow, sealed])).map((p) => p.message)).toEqual([
      'Perfectly insulated "Sides" names face 2, which fixed temperature "Cold" holds, so heat crosses it. Remove the face from one of them.',
      'Perfectly insulated "Sides" names face 3, which heat flow "Heater" acts on, so heat crosses it. Remove the face from one of them.',
    ]);
  });

  it("adds a heat flow to a heat flux on the same face", () => {
    const flux: Load = { id: "h", type: "heat_flux", name: "Sun", faces: [1], flux: { value: 1, unit: "kW/m²" } };
    const flow: Load = { id: "q", type: "heat_flow", name: "Heater", faces: [1], flow: watts(5) };
    expect(faceHeatConflicts(base([flux, flow]))).toEqual([]);
  });
});
