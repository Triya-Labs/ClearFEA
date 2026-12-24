// SPDX-License-Identifier: AGPL-3.0-or-later
// What a support or a load takes of the viewer's selection (M22.21, ADR-400): the picks made by
// hand, each once.
import type { Load, SimulationSpec, Support } from "@clearfea/spec";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  heldBy,
  holdsNothing,
  pickedEntities,
  picksAfter,
  scopedItemOf,
  type ShownSelection,
  type Taker,
  takenOf,
  usePicks,
  vertexPoint,
  verticesAt,
  waitsForButton,
  withPicks,
} from "../src/setup/picks";
import { addControl } from "../src/setup/meshControls";
import { addLocalSize, componentChanges, otherVector } from "../src/setup/spec";

const none: ReadonlySet<number> = new Set();
const fixed = (change: object = {}) => ({ id: "s", type: "fixed", name: "S", faces: [], ...change }) as Support;
const load = (type: string, change: object = {}) => ({ id: "l", type, name: "L", faces: [], x: null, y: null, z: null, ...change }) as unknown as Load;
const newton = (value: number) => ({ value, unit: "N" });

describe("the picks made by hand", () => {
  it("are what the gesture named, not what was selected before it", () => {
    // Faces 1 to 6 selected by opening a body; a click with Shift adds face 9.
    const body = new Set([1, 2, 3, 4, 5, 6]);
    const first = picksAfter(null, body, new Set([...body, 9]), [9]);
    expect([...first.tags]).toEqual([9]);
    // A second click keeps the first, as long as nothing else changed the selection.
    const second = picksAfter(first, first.shown, new Set([...first.shown, 10]), [10]);
    expect([...second.tags].sort((a, b) => a - b)).toEqual([9, 10]);
    // Clicked again, a face is let go.
    expect([...picksAfter(second, second.shown, new Set([...body, 10]), [9]).tags]).toEqual([10]);
  });

  it("are forgotten once the workbench selected something else, even the same faces", () => {
    const first = picksAfter(null, none, new Set([3]), [3]);
    expect([...picksAfter(first, new Set([3]), new Set([3, 7]), [7]).tags]).toEqual([7]);
  });

  it("are the whole selection for a gesture that names nothing in particular", () => {
    expect([...picksAfter(null, new Set([1]), new Set([2, 3])).tags]).toEqual([2, 3]);
  });

  it("go to one item only", () => {
    const { result, rerender } = renderHook((shown: ShownSelection) => usePicks(shown), {
      initialProps: { faces: none, edges: none, vertices: none, bodies: none },
    });
    const next = new Set([4, 2]);
    act(() => void result.current.picked("faces", next, [4, 2]));
    rerender({ faces: next, edges: none, vertices: none, bodies: none });
    expect(result.current.free("faces")).toEqual([2, 4]);
    expect(result.current.free("edges")).toEqual([]);
    result.current.used();
    expect(result.current.free("faces")).toEqual([]);
  });

  it("start a panel whose picks wait for a button together with what the user had shown, which nothing else takes", () => {
    const nothing: ShownSelection = { faces: none, edges: none, vertices: none, bodies: none };
    const { result, rerender } = renderHook((shown: ShownSelection) => usePicks(shown), { initialProps: nothing });
    // A body opened in the tree shows faces 1 to 3.
    const body = new Set([1, 2, 3]);
    result.current.pointAt("faces", body);
    rerender({ ...nothing, faces: body });
    expect(result.current.free("faces")).toEqual([]);
    expect(result.current.start("faces")).toEqual([1, 2, 3]);
    // Face 2 clicked away and face 9 clicked: the click alone is free.
    const next = new Set([1, 3]);
    result.current.picked("faces", next, [2]);
    rerender({ ...nothing, faces: next });
    const more = new Set([1, 3, 9]);
    result.current.picked("faces", more, [9]);
    rerender({ ...nothing, faces: more });
    expect(result.current.free("faces")).toEqual([9]);
    expect(result.current.start("faces")).toEqual([1, 3, 9]);
    // Another item shows its own faces: neither is left.
    rerender({ ...nothing, faces: new Set([1, 3, 9]) });
    expect(result.current.start("faces")).toEqual([]);
  });
});

describe("the items that take them", () => {
  it("take faces, edges or vertices by their kind", () => {
    expect(pickedEntities(fixed())).toEqual(["faces", "edges"]);
    expect(pickedEntities(fixed({ type: "frictionless" }))).toEqual(["faces"]);
    expect(pickedEntities(load("pressure"))).toEqual(["faces"]);
    expect(pickedEntities(load("force"))).toEqual(["faces"]);
    expect(pickedEntities(load("force", { edges: [] }))).toEqual(["edges"]);
    expect(pickedEntities(load("force", { points: [] }))).toEqual(["vertices"]);
    expect(pickedEntities({ id: "l", type: "line", name: "L", edges: [], x: null, y: null, z: null })).toEqual(["edges"]);
    expect(pickedEntities({ id: "l", type: "gravity", name: "L", x: null, y: null, z: null })).toEqual([]);
  });

  it("hold nothing until a face, an edge, a vertex or a saved selection scopes them", () => {
    expect(holdsNothing(fixed())).toBe(true);
    expect(holdsNothing(fixed({ edges: [3] }))).toBe(false);
    expect(holdsNothing(fixed({ selection: "sel-1" }))).toBe(false);
    expect(holdsNothing(load("force", { points: [{ x: null, y: null, z: null }] }))).toBe(false);
    // Gravity acts on every body: there is nothing to pick.
    expect(holdsNothing({ id: "l", type: "gravity", name: "L", x: null, y: null, z: null })).toBe(false);
  });

  it("are given them in order, vertices as points that lead back to them", () => {
    const spec = { supports: [fixed()], loads: [load("force", { points: [] })] } as unknown as SimulationSpec;
    expect(withPicks(spec, "s", "faces", new Set([7, 3]), []).supports[0]).toMatchObject({ faces: [3, 7] });
    const vertices = [
      { tag: 1, position: [0.1234567, 0, 0] },
      { tag: 2, position: [0, 0, 0.02] },
    ];
    const at = vertexPoint([0.1234567, 0, 0], "mm");
    expect(at.x).toEqual({ value: 123.457, unit: "mm" });
    const held = heldBy(withPicks(spec, "l", "vertices", [1], [at]).loads[0] as Load);
    expect(verticesAt(held.points, vertices, "mm")).toEqual([1]);
  });

  describe("of a mesh (M22.31)", () => {
    const start = {
      version: 1,
      analysis: "linear_static",
      geometryId: "g",
      bodies: [1, 2].map((tag) => ({ tag, material: null })),
      materials: [],
      supports: [],
      loads: [],
      mesh: { size: null },
    } as SimulationSpec;
    const itemOf = (added: { spec: SimulationSpec; id: string }) => scopedItemOf(added.spec, added.id) as Taker;

    it("take what their size, divisions or gap is of, and hold it", () => {
      const at = vertexPoint([0.01, 0, 0], "mm");
      for (const [added, entity] of [
        [addLocalSize(start, "faces", []), "faces"],
        [addLocalSize(start, "edges", []), "edges"],
        [addControl(start, "vertices", {}), "vertices"],
        [addControl(start, "divisions", {}), "edges"],
        [addControl(start, "gap", {}), "faces"],
      ] as const) {
        expect(pickedEntities(itemOf(added))).toEqual([entity]);
        expect(holdsNothing(itemOf(added))).toBe(true);
        expect(waitsForButton(itemOf(added))).toBe(false);
        const given = itemOf({ ...added, spec: withPicks(added.spec, added.id, entity, [7, 3], [at]) });
        expect(holdsNothing(given)).toBe(false);
        const held = heldBy(given);
        expect(entity === "vertices" ? held.points : held[entity]).toEqual(entity === "vertices" ? [at] : [3, 7]);
      }
    });

    it("take nothing where they act on bodies or a place; a region and one body's sweep wait for their buttons", () => {
      const items = [
        addLocalSize(start, "bodies", []),
        addControl(start, "method", { bodies: [1] }),
        addControl(start, "source", {}),
        addControl(start, "source", { bodies: [1] }),
        addControl(start, "sphere", {}),
      ].map(itemOf);
      expect(items.map(pickedEntities)).toEqual([[], [], [], [], []]);
      expect(items.map(holdsNothing)).toEqual([false, false, false, false, false]);
      expect(items.map(waitsForButton)).toEqual([false, false, false, true, true]);
    });

    it("keep a gap to two faces, the ones it has first", () => {
      const gap = itemOf(addControl(start, "gap", {}));
      expect(takenOf(gap, new Set([9, 4, 6]), new Set([9, 4, 6]), [])).toEqual([4, 6]);
      expect(takenOf(gap, new Set([4, 6, 2]), new Set([2]), [4, 6])).toEqual([4, 6]);
      expect(takenOf(gap, new Set([6, 2]), new Set([2]), [4, 6])).toEqual([2, 6]);
      const size = itemOf(addLocalSize(start, "faces", []));
      // Faces 1 and 2 were shown by the workbench: neither held nor picked.
      expect(takenOf(size, new Set([1, 2, 9, 5]), new Set([5]), [9])).toEqual([5, 9]);
    });
  });
});

describe("the empty components of a load (M22.21)", () => {
  const empty = { x: null, y: null, z: null };

  it("are 0 once another has a value, and one emptied then is 0 too", () => {
    expect(componentChanges(empty, "z", newton(-5), "N")).toEqual({ x: newton(0), y: newton(0), z: newton(-5) });
    expect(componentChanges({ x: { value: 2, unit: "kN" }, y: newton(0), z: newton(-5) }, "x", null, "N")).toEqual({ x: { value: 0, unit: "kN" } });
  });

  it("stay empty after a 0 typed alone, and when the only value is taken out", () => {
    expect(componentChanges(empty, "x", newton(0), "N")).toEqual({ x: newton(0) });
    expect(componentChanges({ x: newton(0), y: newton(0), z: newton(-5) }, "z", null, "N")).toEqual({ z: null });
  });

  it("are no 0 while they show a text that is no value", () => {
    expect(componentChanges(empty, "x", newton(100), "N", new Set(["y"]))).toEqual({ x: newton(100), z: newton(0) });
    const zero = { value: 0, unit: "N·mm" };
    expect(otherVector({ ...empty, x: newton(100) }, empty, "N·mm", new Set(["x"]))).toEqual({ x: null, y: zero, z: zero });
  });

  it("never replace a value entered", () => {
    expect(componentChanges({ x: newton(1), y: newton(2), z: null }, "z", newton(3), "N")).toEqual({ z: newton(3) });
  });

  it("give a remote load's other vector 0 while it has nothing", () => {
    const force = { x: newton(0), y: newton(0), z: newton(-5) };
    const zero = { value: 0, unit: "N·mm" };
    expect(otherVector(force, empty, "N·mm")).toEqual({ x: zero, y: zero, z: zero });
    expect(otherVector(force, { ...empty, x: { value: 0, unit: "N·m" } }, "N·mm")).toBeNull();
    expect(otherVector({ ...empty, x: newton(0) }, empty, "N·mm")).toBeNull();
  });
});
