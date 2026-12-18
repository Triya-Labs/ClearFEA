// SPDX-License-Identifier: AGPL-3.0-or-later
// Load cases and combinations in the browser (SPEC 9.1; M21.4, ADR-317): the setup's edits, the
// marks the checks before a run put on them, the tree's row under Loads, the panel, and the choice
// of result set a run of load cases offers in the Run panel, the viewer's choice and a saved view.
import { emptySimulationSpec, type RunView, type SimulationSpec, type SolveResult, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { advancedChanges, ModeContext } from "../src/commands/modes";
import { placeOf } from "../src/commands/workspaces";
import { SimulationTree } from "../src/layout/SimulationTree";
import { LoadCasesPanel } from "../src/setup/LoadCasesPanel";
import { resultSetNote, ResultSetField } from "../src/setup/RunPanel";
import { setSuffix } from "../src/setup/RunExport";
import {
  addCombination,
  addFixedSupport,
  addLoad,
  addLoadCase,
  addMaterial,
  addPressure,
  removeItem,
  setAnalysis,
  setupStatus,
  showsLoadCases,
  withoutLoadCases,
} from "../src/setup/spec";
import { runChoice, runOfSet } from "../src/viewer/resultFields";

afterEach(cleanup);

const oneBody = { bodies: [{ tag: 1, name: "", faces: [1, 2, 3, 4, 5, 6] }], surfaces: [] } as unknown as Topology;

/** A linear static setup with a material, a fixed support, a pressure and a force. */
function setup(): SimulationSpec {
  let spec = emptySimulationSpec("g1", oneBody);
  spec = addMaterial(spec).spec;
  spec = addFixedSupport(spec, [1]).spec;
  spec = addPressure(spec, [2]).spec;
  return addLoad(spec, "force", [3]).spec;
}

/** The setup with two load cases, the pressure in the first and the force in the second, and a combination of both. */
function withCases(): SimulationSpec {
  let spec = addLoadCase(setup()).spec;
  spec = addLoadCase(spec).spec;
  const [first, second] = spec.loadCases ?? [];
  if (first === undefined || second === undefined) throw new Error("no load cases");
  const [pressure, force] = spec.loads;
  spec = {
    ...spec,
    loadCases: [
      { ...first, loads: [pressure?.id ?? ""] },
      { ...second, loads: [force?.id ?? ""] },
    ],
  };
  return addCombination(spec).spec;
}

describe("the setup's load cases", () => {
  it("gives the first load case every load, a later one none, and a combination every load case at 1", () => {
    const spec = setup();
    const first = addLoadCase(spec);
    expect(first.id).toBe("lc-1");
    expect(first.spec.loadCases).toEqual([{ id: "lc-1", name: "Load case 1", loads: spec.loads.map((l) => l.id) }]);
    const second = addLoadCase(first.spec);
    expect(second.spec.loadCases?.[1]).toEqual({ id: "lc-2", name: "Load case 2", loads: [] });
    const combined = addCombination(second.spec);
    expect(combined.spec.combinations).toEqual([
      {
        id: "co-1",
        name: "Combination 1",
        terms: [
          { loadCase: "lc-1", factor: 1 },
          { loadCase: "lc-2", factor: 1 },
        ],
      },
    ]);
  });

  it("marks what a run refuses on the load case, the combination or the load, and the node with the worst", () => {
    const spec = addLoadCase(addLoadCase(setup()).spec).spec;
    const status = setupStatus(spec);
    expect(status.get("lc-1")?.mark).toBe("complete");
    expect(status.get("lc-2")).toEqual({
      mark: "error",
      notes: ['Load case "Load case 2" has no load, so every result of it would be zero. Add loads to it, or delete it.'],
    });
    expect(status.get("loadCases")?.mark).toBe("error");
    // A load in no load case is marked on its own row.
    const moved = { ...spec, loadCases: [{ id: "lc-1", name: "Pressure", loads: [spec.loads[0]?.id ?? ""] }] };
    const force = spec.loads[1];
    expect(setupStatus(moved).get(force?.id ?? "")?.notes).toContain(
      `Load "${force?.name}" is in no load case, so it would have no effect. Add it to a load case, or suppress it.`,
    );
    expect(setupStatus(withCases()).get("loadCases")?.mark).toBe("complete");
    // Another analysis solves every load together and reads no load case.
    expect(setupStatus(setAnalysis(spec, "thermal_stress")).get("lc-2")?.mark).toBe("complete");
  });

  it("takes a deleted load out of its load cases, and a deleted load case out of its combinations", () => {
    const spec = withCases();
    const force = spec.loads[1]?.id ?? "";
    expect(removeItem(spec, force).loadCases?.[1]?.loads).toEqual([]);
    const gone = removeItem(spec, "lc-1");
    expect(gone.loadCases?.map((c) => c.id)).toEqual(["lc-2"]);
    expect(gone.combinations?.[0]?.terms).toEqual([{ loadCase: "lc-2", factor: 1 }]);
    expect(withoutLoadCases(spec)).toEqual(setup());
  });

  it("shows the node under Loads in a linear static analysis that has load cases, in the Model workspace", () => {
    expect(showsLoadCases(setup())).toBe(false);
    expect(showsLoadCases(withCases())).toBe(true);
    expect(showsLoadCases(setAnalysis(withCases(), "modal"))).toBe(false);
    expect(placeOf("loadCases", withCases(), false)).toEqual({ workspace: "model", tab: "Loads" });
    expect(advancedChanges(withCases()).get("loadCases")).toEqual(["2 load cases and 1 combination."]);
    expect(advancedChanges(setup()).has("loadCases")).toBe(false);
  });

  it("draws the row after the loads in the tree", () => {
    const spec = withCases();
    render(
      <SimulationTree
        projectName="Project"
        geometries={[]}
        geometry={null}
        simulations={[{ id: "s1", name: "Bracket", geometryId: "g1" } as never]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology: oneBody }}
        statuses={setupStatus(spec)}
        selected="simulation"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
      />,
    );
    const loads = screen.getByRole("button", { name: /^Loads,/ }).closest("li") as HTMLElement;
    const labels = within(loads)
      .getAllByRole("button")
      .map((row) => row.querySelector(".tree-label")?.textContent);
    expect(labels).toEqual(["Loads", "Pressure 1", "Force 1", "Load cases and combinations"]);
  });
});

/** The panel, holding its setup as the app does. */
function Panel({ start, onSpec }: { start: SimulationSpec; onSpec?: (spec: SimulationSpec) => void }) {
  const [spec, setSpec] = useState(start);
  return (
    <LoadCasesPanel
      spec={spec}
      statuses={setupStatus(spec)}
      onChange={(next) => {
        setSpec(next);
        onSpec?.(next);
      }}
      onOpen={() => {}}
    />
  );
}

describe("the Load cases and combinations panel", () => {
  it("adds load cases, ticks loads in them and names the loads in none", () => {
    let last = setup();
    render(<Panel start={setup()} onSpec={(s) => (last = s)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add load case" }));
    fireEvent.click(screen.getByRole("button", { name: "Add load case" }));
    expect(last.loadCases?.map((c) => c.loads.length)).toEqual([2, 0]);
    const second = screen.getByRole("group", { name: "Load case Load case 2" });
    expect(within(second).getByRole("list", { name: "What this item needs" }).textContent).toContain("has no load");
    // Move the force to the second load case.
    fireEvent.click(within(second).getByRole("checkbox", { name: "Force 1" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Load case Load case 1" })).getByRole("checkbox", { name: "Force 1" }));
    expect(last.loadCases?.map((c) => c.loads)).toEqual([[last.loads[0]?.id], [last.loads[1]?.id]]);
    expect(screen.queryByText(/In no load case/)).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Load case Load case 2" })).getByRole("checkbox", { name: "Force 1" }));
    expect(screen.getByText(/In no load case/).textContent).toContain("Force 1");
  });

  it("combines the load cases with the factors typed, and leaves out one whose field is emptied", () => {
    let last = setup();
    const start = { ...withCases(), combinations: [] };
    render(<Panel start={start} onSpec={(s) => (last = s)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add combination" }));
    const combination = screen.getByRole("group", { name: "Combination Combination 1" });
    fireEvent.change(within(combination).getByLabelText("Factor on Load case 1"), { target: { value: "1.35" } });
    fireEvent.change(within(combination).getByLabelText("Factor on Load case 2"), { target: { value: "-1.5" } });
    expect(last.combinations?.[0]?.terms).toEqual([
      { loadCase: "lc-1", factor: 1.35 },
      { loadCase: "lc-2", factor: -1.5 },
    ]);
    expect(within(combination).getByText(/^Combination 1 = /).textContent).toBe("Combination 1 = 1.35 × Load case 1 − 1.5 × Load case 2");
    fireEvent.change(within(combination).getByLabelText("Factor on Load case 1"), { target: { value: "" } });
    expect(last.combinations?.[0]?.terms).toEqual([{ loadCase: "lc-2", factor: -1.5 }]);
    fireEvent.click(screen.getByRole("button", { name: "Delete every load case and combination" }));
    expect(last.loadCases).toBeUndefined();
    expect(last.combinations).toBeUndefined();
  });

  it("shows them but changes nothing in Simple mode", () => {
    render(
      <ModeContext.Provider value="simple">
        <Panel start={withCases()} />
      </ModeContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: "Add load case" })).toBeNull();
    expect((screen.getAllByRole("checkbox")[0] as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/an Advanced setting/)).toBeTruthy();
  });
});

describe("a run's result sets in the browser", () => {
  const one = (value: number, errorEstimate = true): SolveResult => ({
    nodes: 4,
    displacement: { max: { value, node: 1, position: [0, 0, 0] } },
    vonMises: { min: { value: 0, node: 1, position: [0, 0, 0] }, max: { value: 10 * value, node: 2, position: [0, 0, 0] } },
    tresca: { max: { value: 10 * value, node: 2, position: [0, 0, 0] } },
    ...(errorEstimate ? { stressError: { max: { value: 1, node: 1, position: [0, 0, 0] }, atPeak: 1 } } : {}),
    software: { calculix: "2.21" },
  });
  const sets: NonNullable<SolveResult["resultSets"]> = [
    { set: 1, kind: "loadCase", id: "lc-1", name: "Load case 1", result: one(1) },
    { set: 2, kind: "loadCase", id: "lc-2", name: "Load case 2", result: one(2) },
    { set: 3, kind: "combination", id: "co-1", name: "Combination 1", result: one(3, false) },
  ];
  const run = { id: "r1", status: "succeeded", spec: withCases(), result: { ...one(1), resultSets: sets } } as unknown as RunView;

  it("shows the set chosen, the first when the run has no such set", () => {
    expect(runOfSet(run, 3).result?.displacement?.max.value).toBe(3);
    expect(runOfSet(run, 3).result?.resultSets).toBe(sets);
    expect(runOfSet(run, 9).result).toBe(run.result);
    const choice = { quantity: "stressError" as const, deformation: "auto" as const, mode: 1, animate: false };
    // A combination has no error estimate, so its choice falls back to von Mises.
    expect(runChoice(runOfSet(run, 3), { ...choice, set: 3 })).toMatchObject({ set: 3, quantity: "vonMises" });
    expect(runChoice(runOfSet(run, 7), { ...choice, set: 7 })).toMatchObject({ set: 1, quantity: "stressError" });
    expect(runChoice({ ...run, result: one(1) }, { ...choice, set: 2 })).not.toHaveProperty("set");
  });

  it("offers every load case and combination, and says what the one shown is", () => {
    const picked: number[] = [];
    render(<ResultSetField result={run.result as SolveResult} set={2} onChange={(set) => picked.push(set)} />);
    const list = screen.getByLabelText("Result set") as HTMLSelectElement;
    expect([...list.options].map((o) => o.textContent)).toEqual(["Load case: Load case 1", "Load case: Load case 2", "Combination: Combination 1"]);
    expect(list.value).toBe("2");
    fireEvent.change(list, { target: { value: "3" } });
    expect(picked).toEqual([3]);
    expect(resultSetNote(run, run.result as SolveResult, 2)).toBe(
      'Load case "Load case 2": Force 1, solved as a static step of its own on the same supports.',
    );
    expect(resultSetNote(run, run.result as SolveResult, 3)).toBe(
      'Combination "Combination 1" = 1 × Load case 1 + 1 × Load case 2: worked out by ClearFEA from the load cases\' results after the solve, value by value, so it has no error estimate.',
    );
    expect(setSuffix(run.result as SolveResult, 3)).toBe("-combination-1");
    expect(setSuffix(one(1), 3)).toBe("");
    cleanup();
    render(<ResultSetField result={one(1)} set={undefined} onChange={() => {}} />);
    expect(screen.queryByLabelText("Result set")).toBeNull();
  });
});
