// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for bodies meshed without proximity capture (M20.29, ADR-254): which bodies it
// names, its words, where it shows (above the Run button and in Messages), and, since M21.8
// (ADR-310), that a run waits for its tick as for every Warning before a run. The workbench's own
// path is in Setup.test.tsx ("warns of bodies meshed without proximity capture").

import { emptySimulationSpec, type MeshQuality, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messagesOf, warnedRows } from "../src/layout/messages";
import { type RunWarning, SimulationControlPanel } from "../src/setup/RunPanel";
import { bodiesWithoutProximity, thinWallWarning } from "../src/setup/thinWalls";

afterEach(cleanup);

const off = { code: "proximity_off" as const, text: "Proximity capture off: …" };
const narrow = { code: "narrow_gaps_left_out" as const, text: "Proximity capture left out 3 narrow gaps …" };
const QUALITY = {
  shapeMin: 0.2,
  shapeMean: 0.7,
  shapeHistogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
  jacobianMin: 0.9,
  bodies: [
    { tag: 1, element: "C3D10", elements: 400 },
    { tag: 2, element: "C3D10", elements: 300, proximity: off },
    { tag: 3, element: "C3D10", elements: 200, proximity: narrow },
    { tag: 4, element: "C3D10", elements: 100, proximity: off },
  ],
} as unknown as MeshQuality;

const AFTER =
  " thin walls may have only one element across them, and with one element across a wall the results there can be well off, " +
  "most of all where the wall bends. To refine a wall, add a Face size on its faces on the Mesh tab (half the wall's thickness " +
  "gives about two elements across) and generate the mesh again. The Statistics tab at the bottom of the screen gives the reason for each body.";
const ONE =
  "To keep the mesh under its limit of elements, Duct wall was meshed without proximity capture, the setting that puts elements " +
  `across thin walls and narrow gaps. Its${AFTER}`;

describe("the bodies meshed without proximity capture", () => {
  it("are those whose record says proximity capture was off, not those that only lost their narrowest gaps", () => {
    expect(bodiesWithoutProximity(QUALITY)).toEqual([2, 4]);
  });

  it("are none for a mesh without the record: one made before M20.25, one of the old path, none at all", () => {
    expect(bodiesWithoutProximity({ ...QUALITY, bodies: [{ tag: 1, element: "C3D10", elements: 400 }] } as unknown as MeshQuality)).toEqual([]);
    expect(bodiesWithoutProximity({ ...QUALITY, bodies: undefined } as unknown as MeshQuality)).toEqual([]);
    expect(bodiesWithoutProximity(null)).toEqual([]);
    expect(bodiesWithoutProximity(undefined)).toEqual([]);
  });
});

describe("the Warning's words", () => {
  it("name one body, say what was done, what it may mean and what to do", () => {
    expect(thinWallWarning(["Duct wall"])).toBe(ONE);
  });

  it("name two and three bodies in a list", () => {
    expect(thinWallWarning(["Duct wall", "Body 4"])).toBe(
      "To keep the mesh under its limit of elements, Duct wall and Body 4 were meshed without proximity capture, the setting that puts elements " +
        `across thin walls and narrow gaps. Their${AFTER}`,
    );
    expect(thinWallWarning(["A", "B", "C"])).toMatch(/^To keep the mesh under its limit of elements, A, B and C were meshed /);
  });

  it("name five bodies and count the rest", () => {
    const names = [1, 2, 3, 4, 5, 6].map((n) => `Body ${n}`);
    expect(thinWallWarning(names)).toMatch(/elements, Body 1, Body 2, Body 3, Body 4, Body 5 and 1 more body were meshed /);
    expect(thinWallWarning([...names, "Body 7", "Body 8"])).toMatch(/elements, Body 1, Body 2, Body 3, Body 4, Body 5 and 3 more bodies were meshed /);
  });

  it("are absent when no body is named", () => {
    expect(thinWallWarning([])).toBeNull();
  });

  it("carry no verdict on the model", () => {
    expect(thinWallWarning(["Duct wall", "Body 4"])).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|unsafe|safe)\b/i);
  });
});

describe("above the Run button", () => {
  const TOPOLOGY = {
    version: 1,
    size: 0.2,
    bbox: [0, 0, 0, 0.2, 0.1, 0.1],
    bodies: [{ tag: 1, volume: 1e-3, faces: [1, 2, 3, 4, 5, 6] }],
    faces: [1, 2, 3, 4, 5, 6].map((tag) => ({ tag, area: 0.01, bodies: [1] })),
    edges: [{ tag: 1, length: 0.1, faces: [1, 2] }],
  } as unknown as Topology;
  const WARNING: RunWarning = { id: "m1:proximity", text: ONE, item: "mesh" };
  const panel = (
    warnings: readonly RunWarning[] | undefined,
    onOpen = vi.fn(),
    onRun = vi.fn(),
    acknowledged = false,
    onAcknowledge = vi.fn(),
  ) =>
    render(
      <SimulationControlPanel
        currentSpec={{ ...emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY), mesh: { size: { value: 10, unit: "mm" }, order: 2, local: [] } }}
        meshName="Mesh 1"
        hasRun={false}
        solving={false}
        blockers={[]}
        warnings={warnings}
        warningsAcknowledged={acknowledged}
        onAcknowledgeWarnings={onAcknowledge}
        onOpen={onOpen}
        estimate={{ kind: "loading" }}
        meshElements={900}
        solver="pastix"
        meshOrder={2}
        onSolverChange={vi.fn()}
        requesting={false}
        onRun={onRun}
      />,
    );

  it("shows the Warning with a way to the mesh, and the Run button waits for its tick (M21.8)", () => {
    const onOpen = vi.fn();
    const onRun = vi.fn();
    const onAcknowledge = vi.fn();
    panel([WARNING], onOpen, onRun, false, onAcknowledge);
    const warnings = within(screen.getByRole("region", { name: "Warnings" }));
    expect(warnings.getByText("Read this Warning before the run:")).toBeTruthy();
    expect(warnings.getAllByRole("listitem").map((item) => item.textContent)).toEqual([`${ONE} Open the mesh`]);
    const run = screen.getByRole("button", { name: "Run" });
    expect(run).toHaveProperty("disabled", true);
    const tick = warnings.getByRole("checkbox", { name: "I have read this Warning and run anyway. The run records it." });
    fireEvent.click(tick);
    expect(onAcknowledge).toHaveBeenCalledWith(true);
    fireEvent.click(warnings.getByRole("button", { name: "Open the mesh" }));
    expect(onOpen).toHaveBeenCalledWith("mesh");
    cleanup();
    // Ticked, Run starts it.
    panel([WARNING], onOpen, onRun, true);
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", true);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it("lists a note apart, which asks for no tick", () => {
    const onRun = vi.fn();
    panel([{ ...WARNING, id: "n1", severity: "info", text: "A note.", item: "supports" }], vi.fn(), onRun);
    expect(screen.queryByRole("region", { name: "Warnings" })).toBeNull();
    const notes = within(screen.getByRole("region", { name: "Notes before the run" }));
    expect(notes.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["A note. Open the supports"]);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it("shows no Warnings section without one", () => {
    panel([]);
    expect(screen.queryByRole("region", { name: "Warnings" })).toBeNull();
    cleanup();
    panel(undefined);
    expect(screen.queryByRole("region", { name: "Warnings" })).toBeNull();
  });
});

describe("in Messages", () => {
  const objectOf = (item: string) => (item === "mesh" ? "Mesh 1" : item);

  it("is a Warning of the pre-run checks whose Go to object opens the mesh, and its row is outlined", () => {
    const messages = messagesOf({
      blockers: [],
      statuses: new Map(),
      jobs: [],
      objectOf,
      checks: [{ id: "m1:proximity", text: ONE, item: "mesh" }],
    });
    expect(messages).toEqual([
      { id: "pre-run:m1:proximity", severity: "warning", text: ONE, source: "Pre-run check", target: { kind: "item", item: "mesh" }, object: "Mesh 1" },
    ]);
    expect([...warnedRows(messages, "mesh-1")]).toEqual(["mesh-1"]);
  });

  it("comes after what stops the run and before the last run's Warnings", () => {
    const messages = messagesOf({
      blockers: [{ message: "There is no material. Add a material under Materials.", item: "materials" }],
      statuses: new Map(),
      jobs: [],
      objectOf,
      checks: [{ id: "m1:proximity", text: ONE, item: "mesh" }],
      runWarnings: [{ id: "r1:b", text: "Bond A to B: 2 of 9 nodes …", item: "bonds" }],
    });
    expect(messages.map((m) => m.source)).toEqual(["Pre-run check", "Pre-run check", "Run"]);
    expect(messages.map((m) => m.id)).toEqual(["check:materials:There is no material. Add a material under Materials.", "pre-run:m1:proximity", "run:r1:b"]);
  });

  it("pops again for a new mesh, whose id is part of the message's", () => {
    const of = (meshId: string) =>
      messagesOf({ blockers: [], statuses: new Map(), jobs: [], objectOf, checks: [{ id: `${meshId}:proximity`, text: ONE, item: "mesh" }] });
    expect(of("m1")[0]?.id).not.toBe(of("m2")[0]?.id);
  });
});
