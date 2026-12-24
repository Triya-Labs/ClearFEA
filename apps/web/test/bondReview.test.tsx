// SPDX-License-Identifier: AGPL-3.0-or-later
// The bond review list (SPEC 7.1 UX items 1 to 3; M20.13b, ADR-250): each column of a row (bodies,
// faces, area, gap or penetration, review mark, what the last run tied), each action (show, accept,
// remove, restore, the ticked ones together, Re-detect), the last run's Warnings (unmatched nodes, a
// face that followed in two bonds), the blue and pink faces of a shown pair, and Re-detect's job
// followed and written into the setup. Since M20.27 (ADR-255): which face a row says follows, Swap
// sides for one pair and for the ticked ones, Automatic, and the Error of a face set to follow twice.

import type { Bond, BondNodes, PrepareJobResponse, RunView, SimulationSpec, SimulationView, Topology, TopologyFace } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import { BondsPanel } from "../src/setup/BondPanels";
import {
  bondRows,
  bondSide,
  bondSummary,
  detectionTolerance,
  followingTwice,
  lastRunBonds,
  pinkFace,
  type RunBonds,
  redetectChanges,
  redetectText,
  rowsFollowingTwice,
  separationText,
  swappedFace,
  toleranceProblem,
  unmatchedWarning,
  coarserWarning,
} from "../src/setup/bonds";
import { setBondSides, setupStatus } from "../src/setup/spec";
import { type Redetect, useRedetect } from "../src/setup/useRedetect";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Three blocks: Base (body 1, faces 1 to 3), Lug (body 2, faces 4 to 6) and Cap (body 3, faces 7 to
// 9). Base's face 2 touches Lug's face 4; Lug's face 5 sits 0.05 mm off Cap's face 7; Lug's face 5
// presses 0.02 mm into Base's face 3. Metres.
const face = (tag: number, body: number): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 1e-4,
  centroid: [0, 0, 0],
  bbox: [0, 0, 0, 0.01, 0.01, 0],
  bodies: [body],
});

function topology(over: Partial<Topology> = {}): Topology {
  return {
    version: 1,
    size: 0.2,
    bbox: [0, 0, 0, 0.1, 0.1, 0.1],
    unit: { declared: null, detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    software: { gmsh: "4.13.1", occt: "7.8.1" },
    bodies: [
      { tag: 1, name: "Base", faces: [1, 2, 3], volume: 1e-4 },
      { tag: 2, name: "Lug", faces: [4, 5, 6], volume: 1e-4 },
      { tag: 3, name: "Cap", faces: [7, 8, 9], volume: 1e-4 },
    ],
    faces: [1, 2, 3].map((t) => face(t, 1)).concat([4, 5, 6].map((t) => face(t, 2)), [7, 8, 9].map((t) => face(t, 3))),
    bondTolerance: 0.0001,
    bonds: [
      { faces: [2, 4], bodies: [1, 2], area: 4e-4, gap: 0, overlap: 0 },
      { faces: [5, 7], bodies: [2, 3], area: 2e-4, gap: 5e-5, overlap: 0 },
      { faces: [3, 5], bodies: [1, 2], area: 1e-4, gap: 0, overlap: 2e-5 },
    ],
    ...over,
  };
}

const LABELS = new Map([
  [1, "Base"],
  [2, "Lug"],
  [3, "Cap"],
]);

function spec(over: Partial<SimulationSpec> = {}): SimulationSpec {
  return {
    version: 1,
    analysis: "linear_static",
    geometryId: "g1",
    bodies: [1, 2, 3].map((tag) => ({ tag, material: null })),
    materials: [],
    supports: [],
    loads: [],
    mesh: { size: null },
    ...over,
  };
}

const nodes = (faces: [number, number], slave: number, over: Partial<BondNodes> = {}): BondNodes => ({
  faces,
  slave,
  nodes: 80,
  tied: 80,
  held: 0,
  shared: 0,
  unmatched: 0,
  ...over,
});

function run(bonds: BondNodes[] | undefined, over: Partial<RunView> = {}): RunView {
  return {
    id: "r3",
    simulationId: "s1",
    number: 3,
    meshId: "m1",
    spec: spec({ bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: "p1", redetected: false } }),
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 100, elementCount: 50 },
    software: { clearfea: "0.0.0", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
    files: [],
    slot: { slotClass: "solve", host: null },
    estimate: null,
    stopLimit: null,
    usage: null,
    status: "succeeded",
    stage: null,
    progress: null,
    problem: null,
    failure: null,
    result: { nodes: 100, ...(bonds === undefined ? {} : { bonds }) },
    createdAt: "2026-12-13T10:00:00.000Z",
    finishedAt: "2026-12-13T10:01:00.000Z",
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
    ...over,
  } as RunView;
}

const mm = (metres: number) => `${Number((metres * 1000).toPrecision(4))} mm`;

describe("the review list's facts", () => {
  it("gives each pair its bodies, area and gap or penetration from the preparation's candidates", () => {
    const rows = bondRows(spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected" }, { faces: [3, 5], status: "removed" }] }), topology());
    expect(rows.map((r) => [r.key, r.bodies, r.status, r.area, r.gap, r.overlap])).toEqual([
      ["2-4", [1, 2], "accepted", 4e-4, 0, 0],
      ["5-7", [2, 3], "detected", 2e-4, 5e-5, 0],
      ["3-5", [1, 2], "removed", 1e-4, 0, 2e-5],
    ]);
    // A setup saved before M4.2 lists every candidate as detected.
    expect(bondRows(spec(), topology()).map((r) => r.status)).toEqual(["detected", "detected", "detected"]);
  });

  it("gives a re-detected setup's pairs their own facts, and the bodies from their faces", () => {
    const own = spec({
      bondDetection: { tolerance: { value: 0.5, unit: "mm" }, preparationId: "p1", redetected: true },
      bonds: [{ faces: [6, 9], status: "detected", area: 3e-4, gap: 4e-4, overlap: 0 }],
    });
    expect(bondRows(own, topology())).toEqual([
      { key: "6-9", faces: [6, 9], bodies: [2, 3], status: "detected", area: 3e-4, gap: 4e-4, overlap: 0, slave: null },
    ]);
    expect(detectionTolerance(own, topology())).toBeCloseTo(0.0005, 12);
    expect(detectionTolerance(spec(), topology())).toBe(0.0001);
  });

  it("says touching, a gap, a penetration, both, or how far apart for a pair found before penetrations were measured", () => {
    expect(separationText({ gap: 0, overlap: 0 }, mm)).toBe("touching");
    expect(separationText({ gap: 5e-5, overlap: 0 }, mm)).toBe("a gap of 0.05 mm");
    expect(separationText({ gap: 0, overlap: 2e-5 }, mm)).toBe("a penetration of 0.02 mm");
    expect(separationText({ gap: 5e-5, overlap: 2e-5 }, mm)).toBe("a gap of 0.05 mm and a penetration of 0.02 mm");
    expect(separationText({ gap: 1e-5, overlap: null }, mm)).toBe("up to 0.01 mm apart");
    expect(separationText({ gap: 0, overlap: null }, mm)).toBe("touching");
    expect(separationText({ gap: null, overlap: null }, mm)).toBe("");
  });

  it("sums the list up as the Connections node shows it (SPEC 7.1 UX item 1)", () => {
    const rows = (statuses: string[]) => statuses.map((status, k) => ({ ...bondRows(spec(), topology())[0], key: String(k), status }) as ReturnType<typeof bondRows>[number]);
    expect(bondSummary(rows(["accepted", "accepted"]), 0.0001, false, mm)).toBe("2 interfaces found within 0.1 mm, all bonded.");
    expect(bondSummary(rows(["accepted"]), 0.0001, false, mm)).toBe("1 interface found within 0.1 mm, bonded.");
    expect(bondSummary(rows(["detected", "removed", "accepted"]), 0.0005, true, mm)).toBe(
      "3 interfaces found within 0.5 mm by Re-detect, 2 bonded, 1 removed; 1 to review.",
    );
    expect(bondSummary(rows(["removed"]), 0.0001, false, mm)).toBe("1 interface found within 0.1 mm, none bonded.");
    expect(bondSummary([], 0.0001, false, mm)).toBe("No interfaces found within 0.1 mm.");
  });

  it("refuses a tolerance the API would refuse: none, zero, or from 1 % of the model's size", () => {
    const model = topology();
    expect(toleranceProblem(null, model, mm)).toBe("Enter the detection tolerance, for example 0.1 mm.");
    expect(toleranceProblem(0, model, mm)).toBe("The detection tolerance must be greater than zero.");
    expect(toleranceProblem(0.002, model, mm)).toMatch(/^The detection tolerance must be under 2 mm, 1% of the model's size/);
    expect(toleranceProblem(0.0019, model, mm)).toBeNull();
  });

  it("reads the last succeeded run on the setup's preparation, and no run on another", () => {
    const counted = run([nodes([2, 4], 4)]);
    const older = run([nodes([2, 4], 2)], { id: "r2" });
    const failed = run(undefined, { id: "r4", status: "failed" });
    expect(lastRunBonds([failed, counted, older], "p1")?.run.id).toBe("r3");
    expect(lastRunBonds([failed, counted], "p1")?.nodes.get("2-4")?.slave).toBe(4);
    // A run from before M20.13a has no counts; the one before it does not stand in for it.
    expect(lastRunBonds([run(undefined), counted], "p1")?.run.id).toBe("r3");
    expect(lastRunBonds([counted], "p2")).toBeNull();
    expect(lastRunBonds([], "p1")).toBeNull();
  });

  it("finds a face that followed in two bonds (SPEC 7.1 UX item 3)", () => {
    const twice = followingTwice(new Map([["5-7", nodes([5, 7], 5)], ["3-5", nodes([3, 5], 5)], ["2-4", nodes([2, 4], 4)]]));
    expect([...twice]).toEqual([[5, ["5-7", "3-5"]]]);
    expect(followingTwice(new Map([["2-4", nodes([2, 4], 4)]])).size).toBe(0);
  });

  it("warns of unmatched nodes, saying when that is expected", () => {
    const name = (tag: number) => `face ${tag}`;
    expect(unmatchedWarning(nodes([5, 7], 5), name)).toBeNull();
    expect(unmatchedWarning(nodes([5, 7], 5, { tied: 68, unmatched: 12 }), name)).toBe(
      "12 of 80 nodes of face 5 found no point of face 7 within the tolerance and were not tied. Where the two faces only partly overlap this is expected: the nodes past the other face's edge have nothing to follow. Otherwise the faces are farther apart than the tolerance there: Re-detect with a wider tolerance, or close the gap in the CAD model.",
    );
  });

  it("warns when the coarser face followed by the setup's choice, while the setup still chooses it (M20.27)", () => {
    const name = (tag: number) => `face ${tag}`;
    const against = nodes([5, 7], 7, { finer: 5 });
    expect(coarserWarning(against, { slave: 7 }, name)).toBe(
      "face 7 followed by your choice, though the mesh was finer on face 5, which the automatic rule would have made follow. With the coarser face following, the bond is softer than it should be and carries less heat: displacements beyond the bond, the heat through it and the stresses near it are less accurate. Press Automatic to give the side back to the rule, or refine the mesh on face 7 with a Face size on the Mesh tab and run again.",
    );
    // The chosen face was the rule's own; the bond was left to the rule; the setup has moved on.
    expect(coarserWarning(nodes([5, 7], 5, { finer: 5 }), { slave: 5 }, name)).toBeNull();
    expect(coarserWarning(nodes([5, 7], 5), { slave: null }, name)).toBeNull();
    expect(coarserWarning(against, { slave: null }, name)).toBeNull();
    expect(coarserWarning(against, { slave: 5 }, name)).toBeNull();
  });

  it("says what a Re-detect changed", () => {
    const before: Bond[] = [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected" }];
    const after: Bond[] = [{ faces: [2, 4], status: "accepted" }, { faces: [6, 9], status: "detected" }, { faces: [3, 5], status: "detected" }];
    const changes = redetectChanges(before, after);
    expect(changes).toEqual({ again: 1, added: 2, gone: 1 });
    expect(redetectText(3, changes)).toBe("3 pairs: 2 new; 1 found before, its review kept; 1 pair no longer found and taken off the list.");
    expect(redetectText(1, redetectChanges(before.slice(0, 1), before.slice(0, 1)))).toBe("1 pair: 1 found before, its review kept.");
    expect(redetectText(0, redetectChanges([], []))).toBe("0 pairs.");
  });

  it("draws the face that followed pink, or the pair's second face before a run", () => {
    const row = { key: "2-4", faces: [2, 4] as [number, number], slave: null };
    expect(pinkFace(row, null)).toBe(4);
    const counted: RunBonds = { run: run([]), nodes: new Map([["2-4", nodes([2, 4], 2)]]) };
    expect(pinkFace(row, counted)).toBe(2);
  });

  it("says which face follows: the user's choice, else the last run's, else nobody knows yet (M20.27)", () => {
    const row = { key: "2-4", faces: [2, 4] as [number, number], slave: null as number | null };
    const counted: RunBonds = { run: run([]), nodes: new Map([["2-4", nodes([2, 4], 2)]]) };
    expect(bondSide(row, null)).toBeNull();
    expect(bondSide(row, counted)).toEqual({ face: 2, by: "run" });
    // The choice wins over what the rule picked in the last run, and is the pink face.
    expect(bondSide({ ...row, slave: 4 }, counted)).toEqual({ face: 4, by: "choice" });
    expect(pinkFace({ ...row, slave: 4 }, counted)).toBe(4);
    expect(pinkFace({ ...row, slave: 2 }, null)).toBe(2);
    // A face that is not of the pair is no choice.
    expect(bondSide({ ...row, slave: 9 }, null)).toBeNull();
  });

  it("swaps to the other face than the pink one (M20.27)", () => {
    const row = { key: "2-4", faces: [2, 4] as [number, number], slave: null as number | null };
    const counted: RunBonds = { run: run([]), nodes: new Map([["2-4", nodes([2, 4], 2)]]) };
    // Before a run of a pair left to the rule: the pair's first face, named on the row afterwards.
    expect(swappedFace(row, null)).toBe(2);
    // After a run: the other face than the one the rule picked.
    expect(swappedFace(row, counted)).toBe(4);
    // A chosen pair: the other face, whatever the last run did.
    expect(swappedFace({ ...row, slave: 4 }, counted)).toBe(2);
    expect(swappedFace({ ...row, slave: 2 }, null)).toBe(4);
  });

  it("writes a pair's chosen face into the setup, and takes it out again for Automatic (M20.27)", () => {
    const before = spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected", area: 1e-4, gap: 0, overlap: 0 }] });
    const swapped = setBondSides(before, topology(), new Map([["5-7", 7]]));
    expect(swapped.bonds).toEqual([{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected", area: 1e-4, gap: 0, overlap: 0, slave: 7 }]);
    expect(setBondSides(swapped, topology(), new Map([["5-7", null]])).bonds).toEqual(before.bonds);
    // A face of another pair changes nothing; a setup saved before M4.2 gets its list first.
    expect(setBondSides(before, topology(), new Map([["5-7", 2]])).bonds).toEqual(before.bonds);
    expect(setBondSides(spec(), topology(), new Map([["2-4", 2]])).bonds).toEqual([
      { faces: [2, 4], status: "detected", slave: 2 },
      { faces: [5, 7], status: "detected" },
      { faces: [3, 5], status: "detected" },
    ]);
  });

  it("finds the rows whose chosen face follows in another tied bond too, the Error before a run (M20.27)", () => {
    const twice = spec({
      bonds: [
        { faces: [2, 4], status: "accepted", slave: 4 },
        { faces: [5, 7], status: "detected", slave: 5 },
        { faces: [3, 5], status: "accepted", slave: 5 },
      ],
    });
    expect([...rowsFollowingTwice(twice, topology())]).toEqual([["5-7", 5], ["3-5", 5]]);
    const status = setupStatus(twice, topology()).get("bonds");
    expect(status?.mark).toBe("error");
    expect(status?.notes[0]).toBe(
      'Face 5 of body "Lug" is set to follow the other face in 2 bonds (faces 5 and 7, faces 3 and 5). A face may follow one face only, since each of its nodes can be tied once. Under Connections, leave it following in one of these bonds: swap the sides of the others, set them back to Automatic, or remove them.',
    );
    // Removed, swapped or left to the rule: no Error.
    const thirds: Bond[] = [{ faces: [3, 5], status: "removed", slave: 5 }, { faces: [3, 5], status: "accepted", slave: 3 }, { faces: [3, 5], status: "accepted" }];
    for (const third of thirds) {
      const fixed = spec({ bonds: [...(twice.bonds ?? []).slice(0, 2), third] });
      expect(rowsFollowingTwice(fixed, topology()).size).toBe(0);
      expect(setupStatus(fixed, topology()).get("bonds")?.mark).not.toBe("error");
    }
  });
});

/** A Re-detect that does nothing, for the panel's own tests. */
function idle(over: Partial<Redetect> = {}): Redetect {
  return {
    ask: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    asking: false,
    busy: false,
    running: false,
    answer: null,
    problem: undefined,
    outcome: undefined,
    cancelled: false,
    ...over,
  };
}

function panel(
  props: Partial<Parameters<typeof BondsPanel>[0]> = {},
  mode: "simple" | "advanced" = "advanced",
) {
  const onChange = vi.fn();
  const onShow = vi.fn();
  const view = render(
    <ModeContext.Provider value={mode}>
      <BondsPanel
        spec={spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected" }, { faces: [3, 5], status: "detected" }] })}
        topology={topology()}
        labels={LABELS}
        status={undefined}
        selection={new Set()}
        onChange={onChange}
        onShow={onShow}
        {...props}
      />
    </ModeContext.Provider>,
  );
  return { onChange, onShow, view };
}

const list = () => within(screen.getByRole("list", { name: "Bonds found" }));
const row = (name: string) => within(list().getByRole("listitem", { name }));
/** A row's review status and its mark: the status itself, or a Warning's or an Error's over it. */
const marks = (item: Element | null | undefined) => [item?.getAttribute("data-status"), item?.getAttribute("data-mark")];
const bondsOf = (onChange: ReturnType<typeof vi.fn>) => (onChange.mock.calls.at(-1)?.[0] as SimulationSpec | undefined)?.bonds;

describe("the review list (SPEC 7.1 UX item 2)", () => {
  it("shows a row per pair with its bodies, faces, area, gap or penetration and review", () => {
    panel();
    expect(screen.getByRole("status", { name: "Interfaces" }).textContent).toBe("3 interfaces found within 0.1 mm, all bonded; 2 to review.");
    expect(list().getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual(["Base to Lug", "Lug to Cap", "Base to Lug"]);
    const [first, second, third] = list().getAllByRole("listitem") as HTMLElement[];
    expect(within(first as HTMLElement).getByText("Faces 2 and 4, 400 mm², touching. Accepted, tied.")).toBeTruthy();
    expect(within(second as HTMLElement).getByText("Faces 5 and 7, 200 mm², a gap of 0.05 mm. Detected, tied.")).toBeTruthy();
    expect(within(third as HTMLElement).getByText("Faces 3 and 5, 100 mm², a penetration of 0.02 mm. Detected, tied.")).toBeTruthy();
    // The review mark of each row.
    expect(marks((first as HTMLElement))).toEqual(["accepted", "accepted"]);
    expect(marks((second as HTMLElement))).toEqual(["detected", "detected"]);
  });

  it("shows a pair, and marks the shown one with its blue and pink faces", () => {
    const { onShow } = panel({ selection: new Set([5, 7]) });
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Show the bond Lug to Cap, faces 5 and 7" }));
    expect(onShow).toHaveBeenLastCalledWith([5, 7]);
    const shown = list().getByRole("listitem", { name: "Lug to Cap" });
    expect(shown.getAttribute("aria-current")).toBe("true");
    expect(within(shown).getByText(/Blue: face 5 of Lug\./).textContent).toBe("Blue: face 5 of Lug. Pink: face 7 of Cap.");
    // What to do about two faces that hide each other is behind the row's ? mark, word for word (M25.5).
    expect(within(shown).getByText(/The two faces lie on each other/).textContent).toMatch(
      /The two faces lie on each other: hide one of the bodies to see the other's face\.$/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show every tied bond" }));
    expect(onShow).toHaveBeenLastCalledWith([2, 4, 5, 7, 3, 5]);
  });

  it("accepts, removes and restores one pair", () => {
    const { onChange, view } = panel();
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Accept the bond Lug to Cap" }));
    expect(bondsOf(onChange)?.[1]).toEqual({ faces: [5, 7], status: "accepted" });
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Remove the bond Lug to Cap" }));
    expect(bondsOf(onChange)?.[1]).toEqual({ faces: [5, 7], status: "removed" });
    view.unmount();
    const removed = panel({ spec: spec({ bonds: [{ faces: [5, 7], status: "removed" }] }) });
    expect(row("Lug to Cap").getByText("Faces 5 and 7, 200 mm², a gap of 0.05 mm. Removed, not tied.")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Interfaces" }).textContent).toBe("1 interface found within 0.1 mm, none bonded.");
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Restore the bond Lug to Cap" }));
    expect(bondsOf(removed.onChange)).toEqual([{ faces: [5, 7], status: "accepted" }]);
  });

  it("has Select all and the bulk edit over the list, not under it (M22.36)", () => {
    panel();
    const list = screen.getByRole("list", { name: "Bonds found" });
    const over = screen.getByRole("group", { name: "Bulk edit" });
    expect(over.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("edits the ticked pairs together, and every one with Select all (bulk edit)", () => {
    const { onChange } = panel();
    const bulk = () => within(screen.getByRole("group", { name: "Bulk edit" }));
    expect(bulk().getByRole("button", { name: "Accept all 2 detected bonds" })).toBeTruthy();
    expect(bulk().queryByRole("button", { name: /selected$/ })).toBeNull();
    fireEvent.click(row("Lug to Cap").getByRole("checkbox", { name: "Select the bond Lug to Cap" }));
    const [, , third] = list().getAllByRole("listitem") as HTMLElement[];
    fireEvent.click(within(third as HTMLElement).getByRole("checkbox"));
    fireEvent.click(bulk().getByRole("button", { name: "Remove 2 selected" }));
    expect(bondsOf(onChange)).toEqual([
      { faces: [2, 4], status: "accepted" },
      { faces: [5, 7], status: "removed" },
      { faces: [3, 5], status: "removed" },
    ]);
    fireEvent.click(bulk().getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(bulk().getByRole("button", { name: "Accept 3 selected" }));
    expect(bondsOf(onChange)?.map((b) => b.status)).toEqual(["accepted", "accepted", "accepted"]);
    fireEvent.click(bulk().getByRole("checkbox", { name: "Select all" }));
    expect(bulk().queryByRole("button", { name: /selected$/ })).toBeNull();
    fireEvent.click(bulk().getByRole("button", { name: "Accept all 2 detected bonds" }));
    expect(bondsOf(onChange)?.map((b) => b.status)).toEqual(["accepted", "accepted", "accepted"]);
  });

  it("says what the last run tied, warns of unmatched nodes and of a face that followed twice", () => {
    const counted: RunBonds = {
      run: run([]),
      nodes: new Map([
        ["2-4", nodes([2, 4], 4, { nodes: 60, tied: 58, held: 2 })],
        ["5-7", nodes([5, 7], 5, { tied: 68, unmatched: 12 })],
        ["3-5", nodes([3, 5], 5, { tied: 70, shared: 10 })],
      ]),
    };
    panel({ lastRun: counted, selection: new Set([5, 7]) });
    expect(row("Lug to Cap").getByText(/^Run 3:/).textContent).toBe("Run 3: face 5 of Lug followed; 68 of 80 nodes tied, 12 unmatched.");
    const [first, , third] = list().getAllByRole("listitem") as HTMLElement[];
    expect(within(first as HTMLElement).getByText(/^Run 3:/).textContent).toBe("Run 3: face 4 of Lug followed; 58 of 60 nodes tied, 2 held by supports.");
    expect(within(third as HTMLElement).getByText(/^Run 3:/).textContent).toBe("Run 3: face 5 of Lug followed; 70 of 80 nodes tied, 10 tied by another bond.");
    // The Warning, on the row it is about, which carries the warning mark.
    const warning = row("Lug to Cap").getByRole("note", { name: "Warning for the bond Lug to Cap" });
    expect(warning.textContent).toMatch(/^Warning: 12 of 80 nodes of face 5 of Lug found no point of face 7 of Cap within the tolerance/);
    expect(marks(list().getByRole("listitem", { name: "Lug to Cap" }))).toEqual(["detected", "warn"]);
    expect(within(first as HTMLElement).queryByRole("note", { name: /^Warning/ })).toBeNull();
    // The shown pair's pink face is the one that followed.
    expect(row("Lug to Cap").getByText(/Blue:/).textContent).toBe(
      "Blue: face 7 of Cap. Pink: face 5 of Lug, whose nodes followed the blue face in the last run.",
    );
    expect(screen.getByRole("note", { name: "Warning for face 5 of Lug" }).textContent).toBe(
      "Warning: In Run 3, face 5 of Lug followed the other face in 2 bonds (Lug to Cap, Base to Lug). A node can follow one face only, so where those faces meet its nodes were tied by the first bond alone. Check the counts above; remove one of the bonds if the bodies should not all be joined there.",
    );
  });

  it("says when nothing touches, and when the geometry predates detection", () => {
    const { view } = panel({ spec: spec({ bonds: [] }), topology: topology({ bonds: [] }) });
    expect(screen.getByText(/No faces of different bodies touch within the tolerance/)).toBeTruthy();
    expect(screen.getByRole("status", { name: "Interfaces" }).textContent).toBe("No interfaces found within 0.1 mm.");
    expect(screen.queryByRole("list", { name: "Bonds found" })).toBeNull();
    view.unmount();
    panel({ spec: spec(), topology: topology({ bonds: undefined }), redetect: idle() });
    expect(screen.getByText(/imported before bonds were detected\. Upload the STEP file again, or Re-detect below/)).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Interfaces" })).toBeNull();
    expect(screen.getByRole("group", { name: "Re-detect" })).toBeTruthy();
  });
});

describe("Swap sides (SPEC 7.1 UX items 2 and 3; M20.27, ADR-255)", () => {
  const side = (name: string) => row(name).getByRole("note", { name: `Side of the bond ${name}` }).textContent;
  const counted: RunBonds = { run: run([]), nodes: new Map([["2-4", nodes([2, 4], 4)], ["5-7", nodes([5, 7], 5)]]) };

  it("says the finer mesh decides while no side is chosen, and which face that was in the last run", () => {
    const { view } = panel();
    expect(side("Lug to Cap")).toBe("Automatic: the face with the finer mesh follows, which the run decides on its mesh.");
    view.unmount();
    panel({ lastRun: counted });
    expect(side("Lug to Cap")).toBe("Automatic: the face with the finer mesh follows. In Run 3 that was face 5 of Lug.");
  });

  it("swaps one pair: the other face than the pink one follows, by the user's choice", () => {
    // Before a run the pink face is the pair's second, so the first follows after a swap.
    const first = panel();
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Swap the sides of the bond Lug to Cap" }));
    expect(bondsOf(first.onChange)).toEqual([
      { faces: [2, 4], status: "accepted" },
      { faces: [5, 7], status: "detected", slave: 5 },
      { faces: [3, 5], status: "detected" },
    ]);
    first.view.unmount();
    // After a run in which face 5 followed, face 7 does.
    const second = panel({ lastRun: counted });
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Swap the sides of the bond Lug to Cap" }));
    expect(bondsOf(second.onChange)?.[1]).toEqual({ faces: [5, 7], status: "detected", slave: 7 });
  });

  it("names a chosen side on its row, swaps it back and gives it back to the rule with Automatic", () => {
    const chosen = spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "accepted", slave: 7 }] });
    // The last run had face 5 follow; the row says what the setup says now.
    const { onChange } = panel({ spec: chosen, lastRun: counted, selection: new Set([5, 7]) });
    expect(side("Lug to Cap")).toBe("Face 7 of Cap follows face 5 of Lug, by your choice.");
    expect(row("Lug to Cap").getByText(/Blue: face 5 of Lug\./).textContent).toContain("Pink: face 7 of Cap, whose nodes follow the blue face by your choice.");
    expect(row("Lug to Cap").getByText(/^Run 3: face 5 of Lug followed/)).toBeTruthy();
    // A pair nobody swapped has no Automatic button.
    expect(row("Base to Lug").queryByRole("button", { name: /^Let the finer mesh choose/ })).toBeNull();
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Swap the sides of the bond Lug to Cap" }));
    expect(bondsOf(onChange)?.[1]).toEqual({ faces: [5, 7], status: "accepted", slave: 5 });
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Let the finer mesh choose the side of the bond Lug to Cap" }));
    expect(bondsOf(onChange)?.[1]).toEqual({ faces: [5, 7], status: "accepted" });
  });

  it("warns on the row when the last run tied the coarser face by the user's choice", () => {
    const chosen = spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "accepted", slave: 7 }] });
    const against: RunBonds = { run: run([]), nodes: new Map([["2-4", nodes([2, 4], 4)], ["5-7", nodes([5, 7], 7, { finer: 5 })]]) };
    const { view } = panel({ spec: chosen, lastRun: against });
    expect(row("Lug to Cap").getByRole("note", { name: "Warning for the side of the bond Lug to Cap" }).textContent).toBe(
      "Warning: In Run 3, face 7 of Cap followed by your choice, though the mesh was finer on face 5 of Lug, which the automatic rule would have made follow. With the coarser face following, the bond is softer than it should be and carries less heat: displacements beyond the bond, the heat through it and the stresses near it are less accurate. Press Automatic to give the side back to the rule, or refine the mesh on face 7 of Cap with a Face size on the Mesh tab and run again.",
    );
    expect(marks(row("Lug to Cap").getByRole("note", { name: /^Warning for the side/ }).closest("li"))).toEqual(["accepted", "warn"]);
    expect(row("Base to Lug").queryByRole("note", { name: /^Warning/ })).toBeNull();
    view.unmount();
    // Given back to the rule, the next run is not the one warned of.
    panel({ spec: spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "accepted" }] }), lastRun: against });
    expect(screen.queryByRole("note", { name: /^Warning for the side/ })).toBeNull();
  });

  it("swaps the ticked pairs together, leaving removed ones as they are (bulk edit)", () => {
    const mixed = spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected", slave: 5 }, { faces: [3, 5], status: "removed" }] });
    const { onChange } = panel({ spec: mixed });
    const bulk = () => within(screen.getByRole("group", { name: "Bulk edit" }));
    expect(bulk().queryByRole("button", { name: /^Swap sides of/ })).toBeNull();
    fireEvent.click(bulk().getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(bulk().getByRole("button", { name: "Swap sides of 2 selected" }));
    expect(bondsOf(onChange)).toEqual([
      { faces: [2, 4], status: "accepted", slave: 2 },
      { faces: [5, 7], status: "detected", slave: 7 },
      { faces: [3, 5], status: "removed" },
    ]);
    // A removed pair is not tied: it has no side to swap, alone or ticked.
    const [, , third] = list().getAllByRole("listitem") as HTMLElement[];
    expect(within(third as HTMLElement).queryByRole("button", { name: /^Swap the sides/ })).toBeNull();
    fireEvent.click(bulk().getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(within(third as HTMLElement).getByRole("checkbox"));
    expect((bulk().getByRole("button", { name: "Swap sides of 0 selected" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps Swap sides to Advanced mode; Simple mode still names a chosen side and can undo it", () => {
    const chosen = spec({ bonds: [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "accepted", slave: 7 }] });
    const { onChange } = panel({ spec: chosen }, "simple");
    expect(screen.queryByRole("button", { name: /^Swap/ })).toBeNull();
    expect(row("Base to Lug").queryByRole("note", { name: "Side of the bond Base to Lug" })).toBeNull();
    expect(side("Lug to Cap")).toBe("Face 7 of Cap follows face 5 of Lug, by your choice.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.queryByRole("button", { name: /^Swap sides of/ })).toBeNull();
    fireEvent.click(row("Lug to Cap").getByRole("button", { name: "Let the finer mesh choose the side of the bond Lug to Cap" }));
    expect(bondsOf(onChange)?.[1]).toEqual({ faces: [5, 7], status: "accepted" });
  });

  it("marks both rows of a face set to follow twice with the Error, and says how to clear it", () => {
    const twice = spec({
      bonds: [
        { faces: [2, 4], status: "accepted" },
        { faces: [5, 7], status: "accepted", slave: 5 },
        { faces: [3, 5], status: "detected", slave: 5 },
      ],
    });
    const { view } = panel({ spec: twice, status: setupStatus(twice, topology()).get("bonds") });
    const [first, second, third] = list().getAllByRole("listitem") as HTMLElement[];
    expect(marks((first as HTMLElement))).toEqual(["accepted", "accepted"]);
    expect(marks((second as HTMLElement))).toEqual(["accepted", "error"]);
    expect(marks((third as HTMLElement))).toEqual(["detected", "error"]);
    expect(within(second as HTMLElement).getByRole("note", { name: "Error for the bond Lug to Cap" }).textContent).toBe(
      "Error: Face 5 of Lug is set to follow here and in Base to Lug. A face may follow one face only, since each of its nodes can be tied once, so the run will not start. Swap the sides of one of these bonds, set it back to Automatic, or remove it.",
    );
    expect(within(third as HTMLElement).getByRole("note", { name: "Error for the bond Base to Lug" }).textContent).toContain("is set to follow here and in Lug to Cap.");
    // The panel's own notes carry the pre-run check's words, which the Run panel lists too.
    expect(within(screen.getByRole("list", { name: "What this item needs" })).getByText(/^Face 5 of body "Lug" is set to follow the other face in 2 bonds/)).toBeTruthy();
    view.unmount();
    // Swapped, the Error is gone.
    const fixed = spec({ bonds: [...(twice.bonds ?? []).slice(0, 2), { faces: [3, 5], status: "detected", slave: 3 }] });
    panel({ spec: fixed, status: setupStatus(fixed, topology()).get("bonds") });
    expect(screen.queryByRole("note", { name: /^Error for the bond/ })).toBeNull();
    expect(list().getAllByRole("listitem").some((item) => item.className.includes("bond-failed"))).toBe(false);
  });
});

describe("Re-detect in the panel", () => {
  const group = () => within(screen.getByRole("group", { name: "Re-detect" }));

  it("asks at the tolerance typed in Advanced mode, and refuses one the API would refuse", () => {
    const redetect = idle();
    panel({ redetect });
    const field = group().getByLabelText("Detection tolerance") as HTMLInputElement;
    expect(field.value).toBe("0.1");
    expect(group().getByText(/under 2 mm, 1% of the model's size/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "2" } });
    expect(group().getByRole("alert").textContent).toMatch(/^The detection tolerance must be under 2 mm/);
    expect(group().getByRole("button", { name: "Re-detect" })).toHaveProperty("disabled", true);
    fireEvent.change(field, { target: { value: "0.5" } });
    expect(group().queryByRole("alert")).toBeNull();
    fireEvent.click(group().getByRole("button", { name: "Re-detect" }));
    expect(redetect.ask).toHaveBeenCalledWith({ value: 0.5, unit: "mm" }, "0.5 mm", [
      { faces: [2, 4], status: "accepted" },
      { faces: [5, 7], status: "detected" },
      { faces: [3, 5], status: "detected" },
    ]);
  });

  it("asks at the tolerance the bonds were found at in Simple mode, with no field", () => {
    const redetect = idle();
    panel({ redetect, spec: spec() }, "simple");
    expect(group().queryByRole("textbox", { name: "Detection tolerance" })).toBeNull();
    expect(group().getByText("Finds the bonds again within 0.1 mm. Advanced mode chooses the tolerance.")).toBeTruthy();
    fireEvent.click(group().getByRole("button", { name: "Re-detect" }));
    expect(redetect.ask).toHaveBeenCalledWith({ value: 0.1, unit: "mm" }, "0.1 mm", expect.any(Array));
  });

  it("shows the job while it runs, a failure, and what it changed", () => {
    const running = idle({ busy: true, running: true, answer: { job: { status: "queued" }, wait: { status: "queued", queuePosition: 1, machineStarting: false } } as unknown as PrepareJobResponse });
    const { view } = panel({ redetect: running });
    expect(group().getByRole("button", { name: "Re-detecting…" })).toHaveProperty("disabled", true);
    // It waits, and says only that; its Cancel is beside it (M24.36).
    expect(group().getByText("Waiting to start, 1st in the queue.")).toBeTruthy();
    fireEvent.click(group().getByRole("button", { name: "Cancel" }));
    expect(running.cancel).toHaveBeenCalledTimes(1);
    view.unmount();
    const { view: started } = panel({ redetect: idle({ ...running, answer: { job: { status: "running" }, wait: { status: "running", machineStarting: false } } as unknown as PrepareJobResponse }) });
    expect(group().getByText("Finding the bonds within 0.1 mm…")).toBeTruthy();
    started.unmount();
    const { view: ended } = panel({ redetect: idle({ cancelled: true }) });
    expect(group().getByRole("status").textContent).toBe("Re-detect was cancelled. The bonds are as they were.");
    expect(group().queryByRole("alert")).toBeNull();
    ended.unmount();
    const { view: second } = panel({ redetect: idle({ problem: "Re-detect did not finish: the solver host stopped. The bonds are as they were." }) });
    expect(group().getByRole("alert").textContent).toBe("Re-detect did not finish: the solver host stopped. The bonds are as they were.");
    second.unmount();
    panel({ redetect: idle({ outcome: "Re-detect within 0.5 mm found 3 pairs: 1 new." }) });
    expect(group().getByRole("status", { name: "Re-detect found" }).textContent).toBe("Re-detect within 0.5 mm found 3 pairs: 1 new.");
  });

  it("is not offered where the setup cannot be changed", () => {
    panel({ redetect: null });
    expect(screen.queryByRole("group", { name: "Re-detect" })).toBeNull();
  });
});

describe("Re-detect's job (useRedetect)", () => {
  type Reply = { status: number; json: unknown };
  function serve(routes: Record<string, Reply | Reply[]>) {
    const calls: string[] = [];
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      calls.push(key);
      if (init?.body !== undefined) bodies.push(JSON.parse(String(init.body)));
      const route = routes[key];
      if (route === undefined) throw new Error(`Unexpected request ${key}`);
      const reply = Array.isArray(route) ? (route.length > 1 ? (route.shift() as Reply) : (route[0] as Reply)) : route;
      return new Response(JSON.stringify(reply.json), { status: reply.status });
    });
    vi.stubGlobal("fetch", fetchMock);
    return { calls, bodies };
  }
  const job = (status: string): PrepareJobResponse =>
    ({
      job: { id: "j9", type: "prepare", targetId: "g1", status, stage: null, failureCategory: null, failureCause: null, failureMessage: status === "failed" ? "The solver host stopped." : null, createdAt: "2026-12-13T10:00:00.000Z", claimedAt: null, finishedAt: null },
      preview: true,
      preparationId: null,
      result: null,
    }) as unknown as PrepareJobResponse;
  const found: SimulationView = {
    id: "s1",
    name: "Static structural",
    geometryId: "g1",
    preparationId: "p1",
    spec: spec({
      bondDetection: { tolerance: { value: 0.5, unit: "mm" }, preparationId: "p1", redetected: true },
      bonds: [
        { faces: [2, 4], status: "accepted", area: 4e-4, gap: 0, overlap: 0 },
        { faces: [6, 9], status: "detected", area: 3e-4, gap: 4e-4, overlap: 0 },
      ],
    }),
    createdAt: "2026-12-13T10:00:00.000Z",
    updatedAt: "2026-12-13T10:00:00.000Z",
  };

  it("stores the setup, queues the job, follows it and writes what it found once it succeeds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls, bodies } = serve({
      "POST /api/simulations/s1/bonds/detect": { status: 201, json: job("queued") },
      "GET /api/geometries/g1/prepare-jobs/j9": [
        { status: 200, json: job("running") },
        { status: 200, json: job("succeeded") },
      ],
      "PUT /api/simulations/s1/bonds/detection": { status: 200, json: { simulation: found } },
    });
    const store = vi.fn(async () => true);
    const onApplied = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useRedetect({ simulationId: "s1", geometryId: "g1", preparationId: "p1", onSignedOut: vi.fn(), store, onApplied }),
    );
    await act(() => result.current.ask({ value: 0.5, unit: "mm" }, "0.5 mm", [{ faces: [2, 4], status: "accepted" }, { faces: [5, 7], status: "detected" }]));
    expect(store).toHaveBeenCalledTimes(1);
    expect(bodies[0]).toEqual({ tolerance: { value: 0.5, unit: "mm" } });
    expect(result.current.running).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    await waitFor(() => expect(onApplied).toHaveBeenCalledWith(found));
    expect(bodies.at(-1)).toEqual({ jobId: "j9" });
    // Edits made while the job ran are stored before the bonds are written.
    expect(store).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(result.current.outcome).toBe(
        "Re-detect within 0.5 mm found 2 pairs: 1 new; 1 found before, its review kept; 1 pair no longer found and taken off the list.",
      ),
    );
    expect(calls.filter((c) => c.startsWith("PUT"))).toHaveLength(1);
    expect(result.current.busy).toBe(false);
  });

  it("writes nothing when the simulation moved to another preparation meanwhile", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = serve({
      "POST /api/simulations/s1/bonds/detect": { status: 201, json: job("queued") },
      "GET /api/geometries/g1/prepare-jobs/j9": { status: 200, json: job("succeeded") },
    });
    const onApplied = vi.fn();
    const { result, rerender } = renderHook((props: { preparationId: string }) =>
      useRedetect({ simulationId: "s1", geometryId: "g1", preparationId: props.preparationId, onSignedOut: vi.fn(), store: async () => true, onApplied }),
      { initialProps: { preparationId: "p1" } },
    );
    await act(() => result.current.ask({ value: 0.5, unit: "mm" }, "0.5 mm", []));
    rerender({ preparationId: "p2" });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await waitFor(() =>
      expect(result.current.problem).toBe("The simulation moved to another preparation while its bonds were found again. Re-detect them again."),
    );
    expect(onApplied).not.toHaveBeenCalled();
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  it("cancels the job, writes nothing and says no fault of it (M24.36)", async () => {
    const { calls } = serve({
      "POST /api/simulations/s1/bonds/detect": { status: 201, json: job("queued") },
      "POST /api/geometries/g1/prepare-jobs/j9/cancel": { status: 200, json: job("cancelled") },
    });
    const store = vi.fn(async () => true);
    const onApplied = vi.fn();
    const { result } = renderHook(() =>
      useRedetect({ simulationId: "s1", geometryId: "g1", preparationId: "p1", onSignedOut: vi.fn(), store, onApplied }),
    );
    await act(() => result.current.ask({ value: 0.5, unit: "mm" }, "0.5 mm", []));
    expect(result.current).toMatchObject({ running: true, cancelled: false });
    await act(() => result.current.cancel());
    expect(result.current).toMatchObject({ running: false, busy: false, cancelled: true, problem: undefined, outcome: undefined });
    expect(onApplied).not.toHaveBeenCalled();
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });

  it("does not write the bonds of a Re-detect that was cancelled and finished before its worker heard of it (M24.36)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const stopping = { ...job("running"), wait: { status: "running", queuePosition: null, machineStarting: false, retryAfter: 2, cancelling: true } };
    const { calls } = serve({
      "POST /api/simulations/s1/bonds/detect": { status: 201, json: job("queued") },
      "POST /api/geometries/g1/prepare-jobs/j9/cancel": { status: 200, json: stopping },
      "GET /api/geometries/g1/prepare-jobs/j9": { status: 200, json: job("succeeded") },
      "PUT /api/simulations/s1/bonds/detection": { status: 200, json: { simulation: found } },
    });
    const store = vi.fn(async () => true);
    const onApplied = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useRedetect({ simulationId: "s1", geometryId: "g1", preparationId: "p1", onSignedOut: vi.fn(), store, onApplied }),
    );
    await act(() => result.current.ask({ value: 0.5, unit: "mm" }, "0.5 mm", []));
    await act(() => result.current.cancel());
    expect(result.current).toMatchObject({ running: true, cancelled: false });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    await waitFor(() => expect(result.current).toMatchObject({ running: false, busy: false, cancelled: true }));
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
    expect(onApplied).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ problem: undefined, outcome: undefined });
  });

  it("says so when the job fails, when the API refuses, and when the setup cannot be stored", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    serve({
      "POST /api/simulations/s1/bonds/detect": { status: 201, json: job("queued") },
      "GET /api/geometries/g1/prepare-jobs/j9": { status: 200, json: job("failed") },
    });
    const store = vi.fn(async () => true);
    const { result } = renderHook(() =>
      useRedetect({ simulationId: "s1", geometryId: "g1", preparationId: "p1", onSignedOut: vi.fn(), store, onApplied: vi.fn() }),
    );
    await act(() => result.current.ask({ value: 0.5, unit: "mm" }, "0.5 mm", []));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await waitFor(() => expect(result.current.problem).toBe("Re-detect did not finish: The solver host stopped. The bonds are as they were."));

    serve({ "POST /api/simulations/s1/bonds/detect": { status: 400, json: { error: "The detection tolerance is too large for this model." } } });
    await act(() => result.current.ask({ value: 5, unit: "mm" }, "5 mm", []));
    expect(result.current.problem).toBe("The detection tolerance is too large for this model.");

    store.mockResolvedValueOnce(false);
    await act(() => result.current.ask({ value: 0.5, unit: "mm" }, "0.5 mm", []));
    expect(result.current.problem).toBe("The setup could not be stored, so the bonds were not found again. Fix what it says, then Re-detect.");
  });
});
