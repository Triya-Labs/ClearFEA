// SPDX-License-Identifier: AGPL-3.0-or-later
// The selection filter's rules (M19.11a, ADR-199): its keys, which filters apply, the one in
// force, what an open panel takes, and the vertices found where the edges end.
import { emptySimulationSpec, type SimulationSpec } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import {
  ALL_FILTERS,
  filterInForce,
  filterOfKey,
  filtersThatApply,
  isSelectAll,
  isSelectionInformation,
  type KeyPress,
  SELECTION_FILTERS,
  takesOf,
} from "../src/commands/selection";
import { nearestPoint, verticesOf } from "../src/viewer/vertices";

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("the selection filter's keys (SPEC 13.10)", () => {
  it("lists the four filters of SPEC 3.3 in order, each with its Ctrl key and number", () => {
    expect(SELECTION_FILTERS.map((f) => [f.name, f.shortcut, f.digit])).toEqual([
      ["Body", "Ctrl+B", "1"],
      ["Face", "Ctrl+F", "2"],
      ["Edge", "Ctrl+E", "3"],
      ["Vertex", "Ctrl+P", "4"],
    ]);
  });

  it("chooses a filter with Ctrl+B, Ctrl+F, Ctrl+E and Ctrl+P, in either case", () => {
    expect(filterOfKey(press("b", { ctrlKey: true }))).toBe("bodies");
    expect(filterOfKey(press("f", { ctrlKey: true }))).toBe("faces");
    expect(filterOfKey(press("E", { ctrlKey: true }))).toBe("edges");
    expect(filterOfKey(press("p", { ctrlKey: true }))).toBe("vertices");
    expect(filterOfKey(press("a", { ctrlKey: true }))).toBeNull();
  });

  it("chooses a filter with 1 to 4 on the number row, never on the number pad (the views')", () => {
    expect(["1", "2", "3", "4"].map((key) => filterOfKey(press(key)))).toEqual(ALL_FILTERS);
    expect(filterOfKey(press("1", { code: "Numpad1" }))).toBeNull();
    expect(filterOfKey(press("5"))).toBeNull();
  });

  it("leaves Ctrl+1 to Ctrl+4 to the workspaces and other modifiers to the browser", () => {
    expect(filterOfKey(press("1", { ctrlKey: true }))).toBeNull();
    expect(filterOfKey(press("b", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(filterOfKey(press("b", { metaKey: true }))).toBeNull();
    expect(filterOfKey(press("2", { altKey: true }))).toBeNull();
    expect(filterOfKey(press("b"))).toBeNull();
  });

  it("knows Ctrl+A (select all) and I (selection information)", () => {
    expect(isSelectAll(press("a", { ctrlKey: true }))).toBe(true);
    expect(isSelectAll(press("a"))).toBe(false);
    expect(isSelectAll(press("a", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSelectionInformation(press("i"))).toBe(true);
    expect(isSelectionInformation(press("I", { shiftKey: true }))).toBe(true);
    expect(isSelectionInformation(press("i", { ctrlKey: true }))).toBe(false);
  });
});

describe("which filters apply", () => {
  const geometry = { results: false, mesh: false, edges: true };

  it("on the geometry, all four when the open panel takes nothing in particular", () => {
    expect(filtersThatApply(null, geometry)).toEqual(["bodies", "faces", "edges", "vertices"]);
  });

  it("without the geometry's edges (an import before M2.8), bodies and faces", () => {
    expect(filtersThatApply(null, { ...geometry, edges: false })).toEqual(["bodies", "faces"]);
  });

  it("on a mesh, bodies and faces: the edges drawn are the elements'", () => {
    expect(filtersThatApply(null, { ...geometry, mesh: true })).toEqual(["bodies", "faces"]);
  });

  it("on results, none: results are looked at, not picked", () => {
    expect(filtersThatApply(null, { ...geometry, results: true })).toEqual([]);
  });

  it("only what the open panel takes", () => {
    expect(filtersThatApply(["faces"], geometry)).toEqual(["faces"]);
    expect(filtersThatApply(["faces", "edges"], geometry)).toEqual(["faces", "edges"]);
    expect(filtersThatApply(["edges"], { ...geometry, edges: false })).toEqual([]);
  });

  it("keeps the filter chosen when it applies, else the first that does, and is chosen by itself when only one applies", () => {
    expect(filterInForce("edges", ["bodies", "faces", "edges", "vertices"])).toBe("edges");
    expect(filterInForce("edges", ["faces"])).toBe("faces");
    expect(filterInForce("bodies", ["faces", "edges"])).toBe("faces");
    expect(filterInForce("faces", ["edges"])).toBe("edges");
    expect(filterInForce("faces", [])).toBeNull();
  });
});

describe("what an open panel takes", () => {
  const empty = emptySimulationSpec("g1", { bodies: [{ tag: 1 }], faces: [] });
  const spec: SimulationSpec = {
    ...empty,
    supports: [
      { id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [3] },
      { id: "frictionless-1", type: "frictionless", name: "Frictionless support 1", faces: [] },
    ],
    loads: [
      { id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [7], magnitude: { value: 1, unit: "MPa" } },
      { id: "gravity-1", type: "gravity", name: "Gravity 1", acceleration: { value: 9.81, unit: "m/s²" }, direction: [0, 0, -1] },
    ],
    mesh: {
      ...empty.mesh,
      local: [
        { id: "local-1", name: "Local size 1", scope: "faces", tags: [], size: { value: 1, unit: "mm" } },
        { id: "local-2", name: "Local size 2", scope: "edges", tags: [], size: { value: 1, unit: "mm" } },
        { id: "local-3", name: "Local size 3", scope: "bodies", tags: [], size: { value: 1, unit: "mm" } },
      ],
    },
  } as SimulationSpec;

  it("faces or edges for a fixed support (ADR-105), faces for any other support and a load on faces", () => {
    expect(takesOf(spec, "fixed-1")).toEqual(["faces", "edges"]);
    expect(takesOf(spec, "frictionless-1")).toEqual(["faces"]);
    expect(takesOf(spec, "pressure-1")).toEqual(["faces"]);
    expect(takesOf(spec, "bonds")).toEqual(["faces"]);
  });

  it("what a local size sizes; its bodies are ticked in its list and shown as faces", () => {
    expect(takesOf(spec, "local-1")).toEqual(["faces"]);
    expect(takesOf(spec, "local-2")).toEqual(["edges"]);
    expect(takesOf(spec, "local-3")).toEqual(["faces"]);
  });

  it("nothing in particular for an item that takes no faces, or with no setup", () => {
    expect(takesOf(spec, "gravity-1")).toBeNull();
    expect(takesOf(spec, "materials")).toBeNull();
    expect(takesOf(null, "fixed-1")).toBeNull();
  });
});

describe("vertices where the edges end (ADR-199)", () => {
  // Three edges of a rectangle's corner and a full circle: the corner's three ends meet at one
  // point, and the circle has one vertex where its polyline starts and ends.
  const edges = [
    { tag: 6, points: [0.1, 0, 0, 0.1, 0.05, 0] },
    { tag: 5, points: [0, 0, 0, 0.05, 0, 0, 0.1, 0, 0] },
    { tag: 9, points: [0.1, 0, 0, 0.1, 0, 0.02] },
    { tag: 8, points: [0.06, 0.025, 0, 0.05, 0.035, 0, 0.04, 0.025, 0, 0.06, 0.025, 0] },
  ];

  it("takes each end once, numbered in the order of the edges that reach them", () => {
    const vertices = verticesOf(edges);
    expect(vertices.map((v) => [v.tag, v.position, v.edges])).toEqual([
      [1, [0, 0, 0], [5]],
      [2, [0.1, 0, 0], [5, 6, 9]],
      [3, [0.1, 0.05, 0], [6]],
      [4, [0.06, 0.025, 0], [8]],
      [5, [0.1, 0, 0.02], [9]],
    ]);
  });

  it("joins ends a rounding apart and keeps ends a feature apart", () => {
    const close = verticesOf([
      { tag: 1, points: [0, 0, 0, 0.1, 0, 0] },
      { tag: 2, points: [0.1 + 1e-12, 0, 0, 0.1, 0.1, 0] },
      { tag: 3, points: [0.1, 0.1 + 1e-4, 0, 0, 0.1, 0] },
    ]);
    expect(close.map((v) => v.edges)).toEqual([[1], [1, 2], [2], [3], [3]]);
  });

  it("finds none without edges", () => {
    expect(verticesOf([])).toEqual([]);
  });
});

describe("the vertex nearest the pointer", () => {
  const points = [
    { tag: 1, position: [0, 0, 0] },
    { tag: 2, position: [10, 0, 0] },
    { tag: 3, position: [12, 0, 5] },
  ];
  // The screen is the x and y of the point; z is its distance from the camera.
  const project = (p: readonly number[]) => ({ x: p[0] ?? 0, y: p[1] ?? 0, depth: p[2] ?? 0 });

  it("picks the nearest on screen within the reach given, and none beyond it", () => {
    expect(nearestPoint(points, [1, 1], 10, project, () => false)).toBe(1);
    expect(nearestPoint(points, [9, 0], 10, project, () => false)).toBe(2);
    expect(nearestPoint(points, [50, 50], 10, project, () => false)).toBeNull();
  });

  it("passes over a vertex behind the surface for the next nearest", () => {
    expect(nearestPoint(points, [10, 0], 10, project, (depth) => depth < 1)).toBe(3);
  });

  it("passes over a vertex behind the camera", () => {
    expect(nearestPoint(points, [5, 0], 10, (p) => ((p[0] ?? 0) === 0 ? null : project(p)), () => false)).toBe(2);
  });
});
