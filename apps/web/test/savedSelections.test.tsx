// SPDX-License-Identifier: AGPL-3.0-or-later
// Saved selections in the workbench (SPEC 3.3, 3.1, 2.1, 13.3; M20.10d, ADR-231): the panel's
// columns (name, count, area or length or volume, Manual or Imported), one selection's panel, a
// load scoped by a saved selection, and what Saved selection (N) saves.

import { emptySimulationSpec, type Load, type SavedSelection, type SimulationSpec, type Topology } from "@clearfea/spec";
import { rowValue } from "./rows";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cadNamesText, ORIGIN_NAMES, SavedSelectionPanel, SavedSelectionsPanel } from "../src/geometry/SelectionPanels";
import { entityOfFilter, selectionSize, selectionToSave } from "../src/geometry/selections";
import { LoadPanel } from "../src/setup/ItemPanels";
import { addSelection, sameSpec, scopeItem, setupStatus } from "../src/setup/spec";

afterEach(cleanup);

// A plate 100 x 50 x 10 mm: one body, its six faces and three of its edges, and two NS_ names.
const TOPOLOGY = {
  bodies: [{ tag: 1, name: "Plate", volume: 5e-5 }],
  faces: [
    { tag: 1, area: 5e-3, gmshType: "Plane" },
    { tag: 2, area: 5e-3, gmshType: "Plane" },
    { tag: 3, area: 1e-3, gmshType: "Plane" },
    { tag: 4, area: 1e-3, gmshType: "Plane" },
    { tag: 5, area: 5e-4, gmshType: "Plane" },
    { tag: 6, area: 5e-4, gmshType: "Plane" },
  ],
  edges: [
    { tag: 1, length: 0.1 },
    { tag: 2, length: 0.05 },
    { tag: 3, length: 0.01 },
  ],
  namedSelections: [
    { name: "fixed", entity: "faces", tags: [3] },
    { name: "plate", entity: "bodies", tags: [1] },
  ],
} as unknown as Topology;

const ends: SavedSelection = { id: "selection-1", name: "Ends", entity: "faces", tags: [3, 4], origin: "manual" };
const rim: SavedSelection = { id: "selection-2", name: "rim", entity: "edges", tags: [1, 2], origin: "manual" };
const plate: SavedSelection = { id: "selection-3", name: "plate", entity: "bodies", tags: [1], origin: "imported" };

function spec(extra: Partial<SimulationSpec> = {}): SimulationSpec {
  return { ...emptySimulationSpec("g1", TOPOLOGY), selections: [ends, rim, plate], ...extra } as SimulationSpec;
}

const pressure: Load = { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [5], magnitude: { value: 1, unit: "MPa" } };

describe("the Saved selections panel's columns (SPEC 3.3)", () => {
  const show = (s: SimulationSpec, toSave: { entity: SavedSelection["entity"]; tags: number[] } | null = null) => {
    const onSave = vi.fn();
    const onFromCad = vi.fn();
    const onOpen = vi.fn();
    render(<SavedSelectionsPanel spec={s} topology={TOPOLOGY} status={undefined} toSave={toSave} onSave={onSave} onFromCad={onFromCad} onOpen={onOpen} />);
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    return { onSave, onFromCad, onOpen, rows: rows.map((row) => [...row.querySelectorAll("th, td")].map((c) => c.textContent)) };
  };

  it("has the columns name, what it holds, area or length or volume, and type", () => {
    const { rows } = show(spec());
    expect(rows[0]).toEqual(["Name", "Holds", "Area, length or volume", "Type"]);
  });

  it("gives each selection's name and count", () => {
    const { rows } = show(spec());
    expect(rows.slice(1).map((r) => [r[0], r[1]])).toEqual([
      ["Ends", "2 faces"],
      ["rim", "2 edges"],
      ["plate", "1 body"],
    ]);
  });

  it("gives the total area of faces, the length of edges and the volume of bodies, in the project's units", () => {
    const { rows } = show(spec());
    expect(rows.slice(1).map((r) => r[2])).toEqual(["2000 mm²", "150 mm", "50000 mm³"]);
    expect(selectionSize(ends, TOPOLOGY)).toEqual({ count: 2, kind: "area", total: 2e-3, missing: [] });
    expect(selectionSize({ entity: "faces", tags: [3, 9] }, TOPOLOGY)).toMatchObject({ count: 1, missing: [9] });
    expect(selectionSize({ entity: "faces", tags: [9] }, TOPOLOGY).total).toBeNull();
  });

  it("says Manual for one saved by hand and Imported for one from the CAD file's NS_ names", () => {
    const { rows } = show(spec());
    expect(rows.slice(1).map((r) => r[3])).toEqual(["Manual", "Manual", "Imported"]);
    expect(ORIGIN_NAMES).toEqual({ manual: "Manual", imported: "Imported" });
  });

  it("opens a selection from its row", () => {
    const { onOpen } = show(spec());
    fireEvent.click(screen.getByRole("button", { name: "rim" }));
    expect(onOpen).toHaveBeenCalledWith("selection-2");
  });

  it("saves what the viewer has selected, and is greyed with nothing selected", () => {
    const { onSave } = show(spec(), { entity: "faces", tags: [1, 2, 6] });
    fireEvent.click(screen.getByRole("button", { name: "Save the 3 faces selected" }));
    expect(onSave).toHaveBeenCalledOnce();
    cleanup();
    show(spec());
    expect((screen.getByRole("button", { name: "Save the selection" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers From CAD names only while a name of the file is not a saved selection", () => {
    show(spec({ selections: [ends] }));
    expect((screen.getByRole("button", { name: /From CAD names/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/2 selections with NS_; none is a saved selection yet/)).toBeTruthy();
    cleanup();
    show(spec({ selections: [ends, plate, { ...plate, id: "selection-4", name: "fixed", entity: "faces", tags: [3] }] }));
    expect((screen.getByRole("button", { name: /From CAD names/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(cadNamesText({ namedSelections: undefined }, spec())).toMatch(/imported before NS_ names were read/);
    expect(cadNamesText({ namedSelections: [] }, spec())).toMatch(/names no body or face/);
  });
});

describe("one saved selection's panel", () => {
  const show = (s: SimulationSpec, selection: SavedSelection, picked: number[] = []) => {
    const onChange = vi.fn();
    const onShow = vi.fn();
    const onOpen = vi.fn();
    render(
      <SavedSelectionPanel
        spec={s}
        selection={selection}
        topology={TOPOLOGY}
        status={undefined}
        picked={new Set(picked)}
        onChange={onChange}
        onShow={onShow}
        onOpen={onOpen}
      />,
    );
    return { onChange, onShow, onOpen };
  };

  it("reads what it holds, its length and its type", () => {
    show(spec(), rim);
    const readout = document.querySelector<HTMLElement>('[aria-label="What it holds"]') as HTMLElement;
    expect(within(readout).getByText("2 edges")).toBeTruthy();
    expect(rowValue("Length", readout)).toBe("150 mm");
    // What kind of selection it is stands with its name, under Definition.
    expect(rowValue("Type")).toBe("Manual");
  });

  it("takes the viewer's selection in place of what it holds, and changes the load it scopes", () => {
    const scoped = spec({ loads: [scopeItem(spec(), { ...pressure, selection: "selection-1" }, "selection-1")] });
    const { onChange } = show(scoped, ends, [5, 6]);
    expect(rowValue("Scopes")).toMatch(/Pressure 1/);
    fireEvent.click(screen.getByRole("button", { name: "Use the 2 selected faces" }));
    const next = onChange.mock.calls[0]?.[0] as SimulationSpec;
    expect(next.selections?.[0]?.tags).toEqual([5, 6]);
    expect(next.loads[0]).toMatchObject({ selection: "selection-1", faces: [5, 6] });
  });

  it("is deleted leaving the load it scoped on the faces it held", () => {
    const scoped = spec({ loads: [scopeItem(spec(), pressure, "selection-1")] });
    const { onChange } = show(scoped, ends);
    fireEvent.click(screen.getByRole("button", { name: "Delete saved selection" }));
    const next = onChange.mock.calls[0]?.[0] as SimulationSpec;
    expect(next.selections?.map((s) => s.id)).toEqual(["selection-2", "selection-3"]);
    expect(next.loads[0]).toEqual({ ...pressure, faces: [3, 4] });
  });

  it("says an imported one came from the CAD file's name", () => {
    show(spec(), plate);
    expect(screen.getByText(/Made from the name NS_plate in the CAD file/)).toBeTruthy();
  });
});

describe("a load scoped by a saved selection (SPEC 3.3: used as scoping everywhere)", () => {
  const show = (s: SimulationSpec, load: Load) => {
    const onChange = vi.fn();
    render(<LoadPanel spec={s} load={load} status={undefined} selection={new Set([1])} onChange={onChange} />);
    return onChange;
  };

  it("offers the saved selections of faces, and none of edges or bodies, as the pressure's faces", () => {
    show(spec({ loads: [pressure] }), pressure);
    const choice = screen.getByLabelText("Faces from") as HTMLSelectElement;
    expect([...choice.options].map((o) => o.textContent)).toEqual(["Picked in the viewer", "Ends"]);
    expect(choice.value).toBe("");
  });

  it("takes the selection's faces when it is chosen, and the viewer's buttons go", () => {
    const onChange = show(spec({ loads: [pressure] }), pressure);
    fireEvent.change(screen.getByLabelText("Faces from"), { target: { value: "selection-1" } });
    const next = onChange.mock.calls[0]?.[0] as SimulationSpec;
    expect(next.loads[0]).toMatchObject({ selection: "selection-1", faces: [3, 4] });
    cleanup();
    show(next, next.loads[0] as Load);
    expect((screen.getByLabelText("Faces from") as HTMLSelectElement).value).toBe("selection-1");
    expect(screen.queryByRole("button", { name: /Use the selected face/ })).toBeNull();
  });

  it("goes back to faces picked in the viewer, keeping the faces it held", () => {
    const scoped = scopeItem(spec(), pressure, "selection-1");
    const onChange = show(spec({ loads: [scoped] }), scoped);
    fireEvent.change(screen.getByLabelText("Faces from"), { target: { value: "" } });
    const next = onChange.mock.calls[0]?.[0] as SimulationSpec;
    expect(next.loads[0]).toEqual({ ...pressure, faces: [3, 4] });
  });

  it("shows no choice in a setup without saved selections", () => {
    show({ ...spec({ loads: [pressure] }), selections: [] }, pressure);
    expect(screen.queryByLabelText("Faces from")).toBeNull();
  });

  it("is a change of the setup that a run notices only through the faces", () => {
    const unbonded = { topology: undefined, preparationId: null };
    const scoped = spec({ loads: [scopeItem(spec(), pressure, "selection-1")] });
    const picked = spec({ loads: [{ ...pressure, faces: [3, 4] }] });
    expect(sameSpec(scoped, { ...picked, selections: [] }, unbonded)).toBe(true);
    expect(sameSpec(scoped, spec({ loads: [pressure] }), unbonded)).toBe(false);
  });
});

describe("Saved selection (N)", () => {
  const none = { bodies: new Set<number>(), faces: new Set<number>(), edges: new Set<number>(), vertices: new Set<number>() };

  it("saves the selection of the filter chosen, or the first that holds anything", () => {
    expect(selectionToSave("faces", { ...none, faces: new Set([4, 2]) })).toEqual({ entity: "faces", tags: [2, 4] });
    expect(selectionToSave("edges", { ...none, faces: new Set([4]), edges: new Set([1]) })).toEqual({ entity: "edges", tags: [1] });
    expect(selectionToSave("vertices", { ...none, bodies: new Set([1]), vertices: new Set([3]) })).toEqual({ entity: "bodies", tags: [1] });
    expect(selectionToSave("faces", none)).toBeNull();
    expect(entityOfFilter("vertices")).toBeNull();
  });

  it("names a new one Selection N, by hand, and the tree marks it until it holds something", () => {
    const { spec: next, id } = addSelection(spec(), "faces", [2, 1, 2]);
    expect(next.selections?.at(-1)).toEqual({ id, name: "Selection 1", entity: "faces", tags: [1, 2], origin: "manual" });
    const empty = addSelection(spec(), "edges", []);
    expect(JSON.stringify(setupStatus(empty.spec, TOPOLOGY).get(empty.id))).toMatch(/Pick the edges it holds/);
  });
});
