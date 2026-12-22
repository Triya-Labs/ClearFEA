// SPDX-License-Identifier: AGPL-3.0-or-later
// Load cases and combinations (SPEC 9.1; M21.4, ADR-317) as the setup checks them before a run:
// the deck generator's refusals in its own words (fixtures/load-cases.json, which the worker's
// test_deck.py holds the deck to), the result sets a run has, the estimate per load case and the
// Warning for a prescribed displacement in a combination whose factors do not add up to 1.
import { describe, expect, it } from "vitest";
import shared from "../fixtures/load-cases.json";
import {
  type CheckTopology,
  combinationWords,
  estimateMesh,
  estimatorTable,
  factorSum,
  loadCaseProblems,
  powerLaw,
  preRunProblems,
  resultOfSet,
  resultSetId,
  resultSetNames,
  resultSetOf,
  runChecks,
  shownSet,
  type SolveResult,
  runSteps,
  type SimulationSpec,
  solvedSetup,
  specRunKind,
  simulationSpecProblems,
  validateSimulationSpec,
} from "../src";

const topology: CheckTopology = {
  bodies: [{ tag: 1 }],
  faces: [1, 2, 3, 4].map((tag) => ({ tag, bodies: [1], area: 1e-4 })),
  size: 0.02,
};

function setup(change: Partial<SimulationSpec> = {}): SimulationSpec {
  const checked = validateSimulationSpec({ ...JSON.parse(JSON.stringify(shared.setup)), ...change });
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

const messages = (s: SimulationSpec) => preRunProblems(s, topology).map((p) => p.message);

describe("the load cases a run can solve", () => {
  it("lets the snapshot's setup run", () => {
    expect(loadCaseProblems(setup(), false)).toEqual([]);
    expect(messages(setup()).filter((m) => m.includes("load case") || m.includes("ombination"))).toEqual([]);
  });

  it.each(shared.refusals.map((r) => [r.name, r] as const))("refuses %s in the deck generator's words", (_, refusal) => {
    const s = setup({ loadCases: refusal.loadCases, combinations: refusal.combinations } as Partial<SimulationSpec>);
    const found = messages(s).filter((m) => m.includes(refusal.message));
    expect(found).toHaveLength(1);
  });

  it("solves a load case of no load where a prescribed displacement moves the faces", () => {
    const s = setup({ loadCases: [...(setup().loadCases ?? []), { id: "lc-0", name: "Moved", loads: [] }] });
    expect(loadCaseProblems(s, false).map((p) => p.item)).toEqual(["lc-0"]);
    expect(loadCaseProblems(s, true)).toEqual([]);
  });

  it("leaves a suppressed load out of its load cases, so that a case of it alone has no load", () => {
    const base = setup();
    const s = { ...base, loads: base.loads.map((l) => (l.id === "pressure-1" ? { ...l, suppressed: true } : l)) };
    expect(solvedSetup(s).loadCases?.[0]?.loads).toEqual([]);
    expect(solvedSetup(s).loadCases?.[1]).toEqual(base.loadCases?.[1]);
    expect(messages(s)).toContain('Load case "Pressure" has no load, so every result of it would be zero. Add loads to it, or delete it.');
  });

  it("asks a load case's and a combination's id to be unique among the setup's items", () => {
    const base = setup();
    const s = setup({ combinations: [{ ...(base.combinations?.[0] ?? { terms: [] }), id: "pressure-1", name: "Twin" }] });
    expect(simulationSpecProblems(s).map((p) => p.message)).toContain(
      'The id "pressure-1" of combination "Twin" is used by another item; ids must be unique.',
    );
  });

  it("reads no load case in another analysis", () => {
    const s = setup({ analysis: "modal", modes: 4, loads: [], solver: "spooles" });
    expect(loadCaseProblems(s, false)).toEqual([]);
    expect(resultSetNames(s)).toEqual([]);
    expect(specRunKind(s)).toEqual({ analysis: "modal", modes: 4 });
  });
});

describe("a run of load cases", () => {
  it("has a result set for each load case and then each combination", () => {
    expect(resultSetNames(setup())).toEqual([
      { set: 1, kind: "loadCase", id: "lc-1", name: "Pressure" },
      { set: 2, kind: "loadCase", id: "lc-2", name: "Bolt and spin" },
      { set: 3, kind: "loadCase", id: "lc-3", name: "Weight" },
      { set: 4, kind: "combination", id: "co-1", name: "Ultimate" },
      { set: 5, kind: "combination", id: "co-2", name: "Lift" },
    ]);
    expect(resultSetNames(setup({ loadCases: [], combinations: [] }))).toEqual([]);
  });

  it("is estimated at one solve per load case and somewhat more than the memory of one", () => {
    const kind = specRunKind(setup());
    expect(kind).toEqual({ analysis: "linear_static", loadCases: 3 });
    expect(runSteps(kind)).toBe(3);
    const one = estimateMesh(50_000, 2, "pastix");
    const three = estimateMesh(50_000, 2, "pastix", kind);
    // The peak over several steps is above one step's (M23.3d, ADR-387), whatever their number.
    const model = estimatorTable.analyses.linear_static.pastix;
    const more = model.loadCasesMemoryShare ?? 0;
    expect(more).toBeGreaterThan(1);
    expect(three.memoryBytes / one.memoryBytes).toBeCloseTo(more, 1);
    expect(estimateMesh(50_000, 2, "pastix", { ...kind, loadCases: 10 }).memoryBytes).toBe(three.memoryBytes);
    // The job's own start and end, the law's constant, once; the part that grows three times
    // (ADR-379).
    const law = estimatorTable.analyses.linear_static.pastix.jobSecondsByOrder.order2;
    const part = powerLaw(law, 50_000) - law.constant;
    expect(three.seconds).toBe(Math.ceil(law.constant + 3 * part));
    expect(three.seconds).toBeLessThan(3 * one.seconds - 2 * law.constant + 1);
    const tiny = estimateMesh(500, 2, "pastix", { analysis: "linear_static", loadCases: 30 });
    expect(tiny.seconds).toBeLessThan(2 * estimateMesh(500, 2, "pastix").seconds);
    expect(specRunKind(setup({ loadCases: [{ id: "lc", name: "All", loads: setup().loads.map((l) => l.id) }], combinations: [] }))).toEqual({
      analysis: "linear_static",
    });
  });
});

describe("a prescribed displacement in a combination", () => {
  const moved = (factors: number[]): SimulationSpec => {
    const base = setup();
    return {
      ...base,
      supports: [
        ...base.supports,
        { id: "lift", type: "displacement", name: "Lift", faces: [4], x: "free", y: "free", z: { value: 0.1, unit: "mm" } },
      ],
      combinations: [
        {
          id: "co-1",
          name: "Ultimate",
          terms: factors.map((factor, k) => ({ loadCase: `lc-${k + 1}`, factor })),
        },
      ],
    };
  };
  const warned = (s: SimulationSpec) => runChecks({ spec: s, topology, held: null, mesh: null }).filter((c) => c.id.startsWith("loadcases:"));

  it("is a Warning where the factors do not add up to 1, which it acts that many times", () => {
    expect(factorSum({ terms: [{ factor: 1.35 }, { factor: 1.5 }] })).toBeCloseTo(2.85);
    const [check] = warned(moved([1.35, 1.5]));
    expect(check).toMatchObject({ item: "co-1", severity: "warning" });
    expect(check?.message).toBe(
      'The factors of combination "Ultimate" add up to 2.85, and prescribed displacement "Lift" acts in every load case, so in the combination it moves its faces 2.85 times as far as it says. Check that this is meant, or make the factors add up to 1.',
    );
  });

  it("says nothing where they do, or where nothing moves", () => {
    expect(warned(moved([0.4, 0.6]))).toEqual([]);
    expect(warned({ ...moved([2]), supports: setup().supports })).toEqual([]);
  });
});

describe("a bearing load in a combination", () => {
  // A bearing load pushes only on the half of its faces its force points to, so it is not linear in
  // its force's sign, and two of them on the same faces do not add up to the bearing of their sum.
  const bearing = (id: string, name: string, x: number, y: number) => ({
    id,
    type: "bearing" as const,
    name,
    faces: [2],
    x: { value: x, unit: "kN" },
    y: { value: y, unit: "kN" },
    z: { value: 0, unit: "kN" },
  });
  const pinned = (factors: number[], second = bearing("pin-y", "Pin sideways", 0, 3)): SimulationSpec => {
    const base = setup();
    return {
      ...base,
      loads: [...base.loads, bearing("pin-x", "Pin load", 3, 0), second],
      loadCases: [
        ...(base.loadCases ?? []),
        { id: "lc-4", name: "Pin", loads: ["pin-x"] },
        { id: "lc-5", name: "Pin sideways", loads: ["pin-y"] },
      ],
      combinations: [{ id: "co-1", name: "Reversed", terms: factors.map((factor, k) => ({ loadCase: `lc-${k + 4}`, factor })) }],
    };
  };
  const warned = (s: SimulationSpec) => runChecks({ spec: s, topology, held: null, mesh: null }).filter((c) => c.id.startsWith("loadcases:"));

  it("is a Warning when a negative factor takes it, since it would pull on the pin's side", () => {
    const [check] = warned(pinned([-1]));
    expect(check).toMatchObject({ item: "co-1", severity: "warning" });
    expect(check?.id).toMatch(/^loadcases:co-1:bearing-reversed@/);
    expect(check?.message).toContain('takes load case "Pin" with the factor -1, and its bearing load "Pin load" pushes only on the half of its faces');
  });

  it("is a Warning when a combination adds two on the same faces", () => {
    expect(warned(pinned([1, 1])).map((c) => c.id.split("@")[0])).toEqual(["loadcases:co-1:bearing-sum"]);
    expect(warned(pinned([1, 1]))[0]?.message).toContain('adds bearing loads "Pin load" and "Pin sideways" on the same faces');
  });

  it("says nothing for positive factors on one bearing, a zero factor, or bearings on other faces", () => {
    expect(warned(pinned([1.5]))).toEqual([]);
    expect(warned(pinned([2, 0]))).toEqual([]);
    expect(warned(pinned([1, 1], { ...bearing("pin-y", "Other pin", 0, 3), faces: [3] }))).toEqual([]);
    expect(warned({ ...pinned([-1]), loads: setup().loads.concat(bearing("pin-x", "Pin load", 3, 0)), combinations: [] })).toEqual([]);
  });

  it("says nothing for a suppressed bearing load", () => {
    const s = pinned([-1]);
    expect(warned({ ...s, loads: s.loads.map((l) => (l.id === "pin-x" ? { ...l, suppressed: true } : l)) })).toEqual([]);
  });
});

describe("a run's result sets", () => {
  const one = (value: number): SolveResult => ({ nodes: 4, displacement: { max: { value, node: 1, position: [0, 0, 0] } }, software: { calculix: "2.21" } });
  const sets: NonNullable<SolveResult["resultSets"]> = [
    { set: 1, kind: "loadCase", id: "lc-1", name: "Pressure", result: one(1) },
    { set: 2, kind: "loadCase", id: "lc-2", name: "Weight", result: one(2) },
    { set: 3, kind: "combination", id: "co-1", name: "Ultimate", result: one(4.35) },
  ];
  const result: SolveResult = { ...one(1), resultSets: sets };

  it("shows a set's own summary with the run's list of sets beside it", () => {
    expect(resultOfSet(result, 3)).toEqual({ ...one(4.35), resultSets: sets });
    expect(resultOfSet(result, 1)).toBe(result);
    expect(resultOfSet(result, undefined)).toBe(result);
    // A set the run does not have shows the first.
    expect(resultOfSet(result, 4)).toBe(result);
    expect(resultOfSet(one(1), 2)).toEqual(one(1));
  });

  it("keeps a choice of set the run has, and the first otherwise", () => {
    expect([shownSet(result, 2), shownSet(result, 4), shownSet(result, 0), shownSet(result, 1.5), shownSet(result, undefined)]).toEqual([2, 1, 1, 1, 1]);
    expect(shownSet(one(1), 2)).toBeUndefined();
    expect(shownSet(null, 2)).toBeUndefined();
  });

  it("names a set in a saved view by its id, and finds it again", () => {
    expect([resultSetId(result, 1), resultSetId(result, 2), resultSetId(result, 3), resultSetId(result, undefined)]).toEqual([
      undefined,
      "lc-2",
      "co-1",
      undefined,
    ]);
    expect([resultSetOf(result, "co-1"), resultSetOf(result, "lc-1"), resultSetOf(result, "gone"), resultSetOf(result, undefined)]).toEqual([
      3,
      1,
      undefined,
      undefined,
    ]);
    expect(resultSetOf(one(1), "co-1")).toBeUndefined();
  });

  it("words a combination with its load cases' names", () => {
    const cases = [
      { id: "lc-1", name: "Pressure" },
      { id: "lc-2", name: "Weight" },
    ];
    expect(combinationWords({ terms: [{ loadCase: "lc-1", factor: 1.35 }, { loadCase: "lc-2", factor: 1.5 }] }, cases)).toBe("1.35 × Pressure + 1.5 × Weight");
    expect(combinationWords({ terms: [{ loadCase: "lc-2", factor: -1 }, { loadCase: "lc-1", factor: -0.5 }] }, cases)).toBe("−1 × Weight − 0.5 × Pressure");
  });
});
