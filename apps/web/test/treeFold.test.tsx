// SPDX-License-Identifier: AGPL-3.0-or-later
// The folding of the tree (M22.36, ADR-421): every row with rows under it folds, by its arrow and
// by the arrow keys; a long list of bodies stands in a folder that starts folded, so that an
// assembly's whole tree fits the smallest window; the browser remembers what was folded, project by
// project; and what is folded away still shows the row that is open, the rows Find finds and the
// marks of what needs the user.
import { emptySimulationSpec, type GeometryView, type SimulationSpec, type SimulationView, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SimulationTree, TREE_ROOM, treeCardHeight } from "../src/layout/SimulationTree";
import { LONG_LIST, PROJECTS_KEPT, TREE_KEY } from "../src/layout/treeFold";
import { addFixedSupport, addLocalSize, addMaterial, addPressure, setupStatus } from "../src/setup/spec";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

/** An assembly of so many bodies with two faces each, named as a CAD file names them. */
const assembly = (count: number): Topology =>
  ({
    bodies: Array.from({ length: count }, (_, k) => ({ tag: k + 1, name: `Bolt (${k + 1})`, faces: [2 * k + 1, 2 * k + 2] })),
    surfaces: [],
  }) as unknown as Topology;

function setup(topology: Topology): SimulationSpec {
  let spec = emptySimulationSpec("g1", topology);
  spec = addMaterial(spec).spec;
  spec = addFixedSupport(spec, [1]).spec;
  spec = addPressure(spec, [2]).spec;
  return addLocalSize(spec, "faces", [2]).spec;
}

const simulation = { id: "s1", name: "Bracket", geometryId: "g1" } as unknown as SimulationView;
const geometry = { id: "g1", name: "assembly.step", status: "ready", problem: null } as unknown as GeometryView;

type Props = Parameters<typeof SimulationTree>[0];

function Tree({ bodies = 35, ...over }: { bodies?: number } & Partial<Props>) {
  const topology = assembly(bodies);
  const spec = setup(topology);
  return (
    <SimulationTree
      projectId="p1"
      projectName="Project"
      geometries={[geometry]}
      geometry={geometry}
      simulations={[simulation]}
      openSimulationId="s1"
      setup={{ kind: "open", id: "s1", spec, topology, preparationId: null }}
      statuses={setupStatus(spec)}
      selected="simulation"
      onSelect={() => {}}
      onPickGeometry={() => {}}
      onPickSimulation={() => {}}
      onStart={() => {}}
      starting={false}
      bodyLabels={new Map(topology.bodies.map((b) => [b.tag, b.name ?? ""]))}
      {...over}
    />
  );
}

const rows = () => [...document.querySelectorAll<HTMLElement>(".tree-row")];
const labels = () => rows().map((row) => row.querySelector(".tree-label")?.textContent ?? "");
const bolts = () => labels().filter((label) => label.startsWith("Bolt"));
const row = (label: string) => {
  const found = rows().find((r) => r.querySelector(".tree-label")?.textContent === label);
  if (found === undefined) throw new Error(`no row is called ${label}`);
  return found;
};
const arrow = (label: string) => screen.getByRole("button", { name: `Items under ${label}` });
const folded = (label: string) => arrow(label).getAttribute("aria-expanded") === "false";

describe("a long list of bodies (M22.36)", () => {
  it("lists a few bodies under Geometry as they are, with no folder", () => {
    render(<Tree bodies={LONG_LIST} />);
    expect(bolts()).toHaveLength(LONG_LIST);
    expect(labels()).not.toContain("Bodies");
  });

  it("puts the bodies of an assembly in a folder that starts folded, with their number and their worst mark", () => {
    render(<Tree />);
    expect(bolts()).toEqual([]);
    expect(row("Bodies").getAttribute("aria-label")).toBe("Bodies (35), complete");
    expect(row("Bodies").getAttribute("aria-expanded")).toBe("false");
    for (const name of ["Coordinate systems", "Mesh", "Materials", "Supports", "Fixed support 1", "Loads", "Pressure 1", "Runs", "Report"]) {
      expect(labels(), name).toContain(name);
    }
    // The whole tree of an assembly stands at 1280 by 720 without a scroll bar.
    expect(treeCardHeight(rows().length)).toBeLessThanOrEqual(TREE_ROOM);
    fireEvent.click(row("Bodies"));
    expect(bolts()).toHaveLength(35);
    expect(row("Bodies").getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(row("Bodies"));
    expect(bolts()).toEqual([]);
  });

  it("gives the folder the mark of a body that needs something", () => {
    const topology = assembly(35);
    const statuses = new Map([...setupStatus(setup(topology)), ["body:9", { mark: "incomplete" as const, notes: ["Not held."] }]]);
    render(<Tree statuses={statuses} />);
    expect(row("Bodies").getAttribute("aria-label")).toBe("Bodies (35), incomplete");
    expect(row("Bodies").getAttribute("title")).toBe("Not held.");
  });

  it("folds a long list of suppressed bodies in a folder of its own, without a mark", () => {
    const suppressed = Array.from({ length: 32 }, (_, k) => ({ item: `suppressed:step-1:${k}`, label: `Washer (${k})` }));
    render(<Tree bodies={3} suppressed={suppressed} />);
    expect(bolts()).toHaveLength(3);
    expect(row("Suppressed").getAttribute("aria-label")).toBe("Suppressed (32)");
    expect(labels().filter((label) => label.startsWith("Washer"))).toEqual([]);
    fireEvent.click(arrow("Suppressed"));
    expect(labels().filter((label) => label.startsWith("Washer"))).toHaveLength(32);
  });

  it("keeps the whole name of a row in its tip, before its notes", () => {
    render(<Tree statuses={new Map([["mesh-1", { mark: "incomplete", notes: ["Enter the size."] }]])} />);
    expect(row("Mesh 1").querySelector(".tree-label")?.getAttribute("title")).toBe("Mesh 1\nEnter the size.");
  });
});

describe("folding a row (M22.36)", () => {
  it("cuts a long name before the number it ends in, which tells one bolt from the next", () => {
    render(<Tree bodies={3} />);
    const label = row("Bolt (2)").querySelector(".tree-label") as HTMLElement;
    expect(label.querySelector(".tree-label-name")?.textContent).toBe("Bolt");
    expect(label.querySelector(".tree-label-number")?.textContent).toBe(" (2)");
    expect(row("Bolt (2)").textContent).toContain("Bolt (2)");
    expect(row("Analysis settings").querySelector(".tree-label-number")).toBeNull();
  });

  it("has an arrow on every row with rows under it and on no other, out of Tab's way", () => {
    render(<Tree />);
    const names = [...document.querySelectorAll(".tree-fold")].map((b) => b.getAttribute("aria-label")?.replace("Items under ", ""));
    expect(names).toEqual(["Geometries", "Simulations", "Bracket", "Geometry", "Bodies", "Mesh", "Mesh 1", "Materials", "Supports", "Loads"]);
    for (const b of document.querySelectorAll<HTMLElement>(".tree-fold")) expect(b.tabIndex).toBe(-1);
  });

  it("folds by the arrow without opening the row's panel", () => {
    const onSelect = vi.fn();
    render(<Tree onSelect={onSelect} />);
    fireEvent.click(arrow("Loads"));
    expect(labels()).not.toContain("Pressure 1");
    expect(folded("Loads")).toBe(true);
    fireEvent.click(arrow("Loads"));
    expect(labels()).toContain("Pressure 1");
    expect(onSelect).not.toHaveBeenCalled();
    // The row itself opens its panel, and folds nothing.
    fireEvent.click(row("Loads"));
    expect(onSelect).toHaveBeenCalledWith("loads");
    expect(folded("Loads")).toBe(false);
  });

  it("folds with the left arrow key and unfolds with the right one, on the row in hand", () => {
    render(<Tree />);
    fireEvent.keyDown(row("Loads"), { key: "ArrowRight" });
    expect(folded("Loads")).toBe(false);
    fireEvent.keyDown(row("Loads"), { key: "ArrowLeft" });
    expect(folded("Loads")).toBe(true);
    // A key held with it is a browser's or a system's own.
    fireEvent.keyDown(row("Loads"), { key: "ArrowRight", altKey: true });
    expect(folded("Loads")).toBe(true);
    fireEvent.keyDown(row("Loads"), { key: "ArrowRight" });
    expect(folded("Loads")).toBe(false);
    // A row with nothing under it has nothing to fold.
    fireEvent.keyDown(row("Report"), { key: "ArrowLeft" });
    expect(window.localStorage.getItem(TREE_KEY)).toBe(JSON.stringify([["p1", { loads: false }]]));
  });

  it("keeps in view the row that is open, and nothing else, with nothing to fold on the way", () => {
    const view = render(<Tree selected="body:7" />);
    expect(bolts()).toEqual(["Bolt (7)"]);
    fireEvent.click(arrow("Simulations"));
    expect(labels()).toEqual(["Geometries", "assembly.step", "Simulations", "Bracket", "Geometry", "Bodies", "Bolt (7)"]);
    expect([...document.querySelectorAll(".tree-fold")]).toHaveLength(2);
    view.rerender(<Tree selected="simulations" />);
    expect(labels()).toEqual(["Geometries", "assembly.step", "Simulations"]);
  });

  it("shows the rows Find finds in a folded one while the find field is open, and passes over the folder", () => {
    render(<Tree findAsked={1} />);
    const field = screen.getByRole("textbox", { name: "Find in tree" });
    fireEvent.change(field, { target: { value: "bolt (1" } });
    expect(bolts()).toHaveLength(11);
    expect(screen.getByText(/^11 found/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "bodies" } });
    expect(screen.getByText("Nothing found")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(bolts()).toEqual([]);
  });

  it("carries the orange outline and the outdated mark of what it hides, and gives them back", () => {
    render(<Tree warned={new Set(["pressure-1", "body:4"])} outdated={new Map([["mesh-1", "Made on another preparation."]])} />);
    expect(row("Bodies").dataset.warned).toBe("");
    expect(row("Loads").dataset.warned).toBeUndefined();
    expect(row("Mesh").dataset.outdated).toBeUndefined();
    fireEvent.click(arrow("Loads"));
    fireEvent.click(arrow("Mesh"));
    expect(row("Loads").dataset.warned).toBe("");
    expect(row("Mesh").dataset.outdated).toBe("");
    expect(row("Mesh").getAttribute("title")).toContain("Made on another preparation.");
    fireEvent.click(arrow("Bodies"));
    expect(row("Bodies").dataset.warned).toBeUndefined();
    expect(row("Bolt (4)").dataset.warned).toBe("");
  });
});

describe("what the browser remembers (M22.36)", () => {
  it("opens a project's tree as it was left, and another project's as it starts", () => {
    const first = render(<Tree />);
    fireEvent.click(arrow("Bodies"));
    fireEvent.click(arrow("Loads"));
    first.unmount();
    const again = render(<Tree />);
    expect(bolts()).toHaveLength(35);
    expect(folded("Loads")).toBe(true);
    again.rerender(<Tree projectId="p2" />);
    expect(bolts()).toEqual([]);
    expect(folded("Loads")).toBe(false);
    again.rerender(<Tree projectId="p1" />);
    expect(bolts()).toHaveLength(35);
  });

  it("starts afresh from anything else under its key, and from a browser that keeps nothing", () => {
    for (const text of ["{", "3", '[["p1", {"loads": "yes"}], 4, ["p1"]]']) {
      window.localStorage.setItem(TREE_KEY, text);
      render(<Tree />);
      expect(folded("Loads"), text).toBe(false);
      cleanup();
    }
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    render(<Tree />);
    fireEvent.click(arrow("Loads"));
    expect(folded("Loads")).toBe(true);
    vi.restoreAllMocks();
  });

  it("keeps the projects changed last, so that it does not grow without end", () => {
    const old = Array.from({ length: PROJECTS_KEPT }, (_, k) => [`old-${k}`, { loads: true }]);
    window.localStorage.setItem(TREE_KEY, JSON.stringify(old));
    render(<Tree />);
    fireEvent.click(arrow("Loads"));
    const kept = JSON.parse(window.localStorage.getItem(TREE_KEY) ?? "[]") as [string, unknown][];
    expect(kept).toHaveLength(PROJECTS_KEPT);
    expect(kept.at(-1)).toEqual(["p1", { loads: true }]);
    expect(kept[0]?.[0]).toBe("old-1");
  });
});
