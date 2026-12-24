// SPDX-License-Identifier: AGPL-3.0-or-later
// Which figures a report needs and how a support's or load's figure is framed (M7.2).

import type { ClassificationLine, Load, ReportOptions, RunView, SavedView, SimulationSpec, Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { facingDirection, faceNormals, itemCaption, itemFaces, linesView, loadArrows, planFigures } from "../src/report/figures";
import type { DisplayMesh } from "../src/viewer/displayMesh";

const spec = {
  supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
  loads: [
    { id: "pressure-1", type: "pressure", name: "Top", faces: [2], magnitude: { value: 1, unit: "MPa" } },
    { id: "gravity-1", type: "gravity", name: "Gravity 1", x: null, y: null, z: { value: -9.81, unit: "m/s²" } },
  ],
  analysis: "linear_static",
} as unknown as SimulationSpec;

const run = { spec, result: null } as unknown as Pick<RunView, "spec" | "result">;

const view = (id: string, name: string, result: SavedView["settings"]["result"]): SavedView => ({
  id,
  name,
  settings: { camera: { position: [1, 1, 1], target: [0, 0, 0] }, hiddenBodies: [], result },
  updatedAt: "2026-10-17T00:00:00.000Z",
});

const views = [
  view("v1", "Front", null),
  view("v2", "Iso", { quantity: "vonMises", deformation: "auto", extremes: true, cut: null }),
];

/** A vector to compare: rounded, and -0 read as 0. */
const near = (v: readonly number[] | undefined) => v?.map((x) => Number(x.toFixed(6)) + 0);

const options = (sections: ReportOptions["sections"], picked: string[]) => ({ sections, views: picked });

describe("planFigures", () => {
  it("lists each support, then each load, then the views picked in their order", () => {
    const planned = planFigures(run, options(["loadsSupports", "results"], ["v2", "v1", "deleted"]), views);
    expect(planned.map((f) => [f.kind, f.item, f.caption])).toEqual([
      ["support", "fixed-1", "Fixed support 1"],
      ["load", "pressure-1", "Top (pressure)"],
      ["load", "gravity-1", "Gravity 1"],
      ["view", "v2", 'Von Mises stress, view "Iso"'],
      ["view", "v1", 'Model, view "Front"'],
    ]);
  });

  it("follows the sections turned on", () => {
    expect(planFigures(run, options(["results"], ["v1"]), views).map((f) => f.item)).toEqual(["v1"]);
    expect(planFigures(run, options(["loadsSupports"], ["v1"]), views).map((f) => f.kind)).toEqual(["support", "load", "load"]);
    expect(planFigures(run, options(["project"], ["v1"]), views)).toEqual([]);
  });

  it("draws each support and load for the model in brief as for Loads and supports (M25.9)", () => {
    expect(planFigures(run, options(["model"], []), views).map((f) => f.kind)).toEqual(["support", "load", "load"]);
  });

  it("plans a plot of each main result of the run where no view is picked, and none beside picked views (M25.9)", () => {
    const extreme = { value: 1, node: 0, position: [0, 0, 0] };
    const solved = {
      spec,
      result: { nodes: 10, vonMises: { min: extreme, max: extreme }, displacement: { min: extreme, max: extreme } },
    } as unknown as Pick<RunView, "spec" | "result">;
    const planned = planFigures(solved, options(["results"], []), views);
    expect(planned.map((f) => [f.kind, f.item, f.caption])).toEqual([
      ["view", "auto-vonMises", "Von Mises stress"],
      ["view", "auto-displacement", "Displacement magnitude"],
    ]);
    expect(planned.every((f) => f.kind === "view" && f.automatic === true && f.view.settings.result?.extremes === true)).toBe(true);
    // A picked view is the author's choice of plots: nothing is drawn beside it.
    expect(planFigures(solved, options(["results"], ["v1"]), views).map((f) => f.item)).toEqual(["v1"]);
    // A run with no result, and a report without result plots, have none.
    expect(planFigures(run, options(["results"], []), views)).toEqual([]);
    expect(planFigures(solved, options(["keyResults"], []), views)).toEqual([]);
    const modal = {
      spec: { ...spec, analysis: "modal", loads: [] },
      result: { nodes: 10, frequencies: [10, 20, 30, 40] },
    } as unknown as Pick<RunView, "spec" | "result">;
    expect(planFigures(modal, options(["results"], []), views).map((f) => [f.item, f.caption])).toEqual([
      ["auto-mode-1", "Shape of mode 1"],
      ["auto-mode-2", "Shape of mode 2"],
      ["auto-mode-3", "Shape of mode 3"],
    ]);
    // A free body's first modes only move it: its report draws the three after them (M22.33).
    const frequencies = [-0.009, 0, 0.001, 0.002, 0.004, 0.007, 14630, 15210, 18800, 21000];
    const free = { ...modal, result: { nodes: 10, frequencies, rigidModes: { expected: 6, found: 6 } } } as unknown as typeof modal;
    expect(planFigures(free, options(["results"], []), views).map((f) => f.caption)).toEqual(["Shape of mode 7", "Shape of mode 8", "Shape of mode 9"]);
  });
});

describe("itemCaption", () => {
  it("adds the kind unless the name starts with it", () => {
    expect(itemCaption("Pressure 1", "Pressure")).toBe("Pressure 1");
    expect(itemCaption("Bolt holes", "Fixed support")).toBe("Bolt holes (fixed support)");
  });
});

/** A unit cube's top (z = 1, tag 2) and bottom (z = 0, tag 1) faces, each two counter-clockwise triangles seen from outside. */
const cube: DisplayMesh = {
  positions: new Float32Array([0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
  faces: [
    { tag: 1, firstVertex: 0, vertexCount: 4, firstTriangle: 0, triangleCount: 2 },
    { tag: 2, firstVertex: 4, vertexCount: 4, firstTriangle: 2, triangleCount: 2 },
  ],
};

const topology = {
  bbox: [0, 0, 0, 1, 1, 1],
  bodies: [{ tag: 1, volume: 1, faces: [1, 2] }],
  faces: [
    { tag: 1, type: "plane", gmshType: "Plane", area: 1, centroid: [0.5, 0.5, 0], bbox: [0, 0, 0, 1, 1, 0], bodies: [1] },
    { tag: 2, type: "plane", gmshType: "Plane", area: 1, centroid: [0.5, 0.5, 1], bbox: [0, 0, 1, 1, 1, 1], bodies: [1] },
  ],
} as unknown as Topology;

describe("framing a support or load", () => {
  const normals = faceNormals(cube);

  it("finds each face's outward normal times its area", () => {
    expect(near(normals.get(1))).toEqual([0, 0, -1]);
    expect(near(normals.get(2))).toEqual([0, 0, 1]);
  });

  it("looks at faces from their side, leaning towards the isometric direction", () => {
    // The bottom face is seen from below, 50° off its normal.
    const below = facingDirection([1], normals);
    expect(below[2]).toBeCloseTo(-Math.cos((50 * Math.PI) / 180), 6);
    expect(Math.hypot(...below)).toBeCloseTo(1, 6);
    // Opposite faces cancel: the isometric direction.
    const iso = facingDirection([1, 2], normals);
    const n = Math.hypot(1, 0.8, 1.2);
    expect(near(iso)).toEqual(near([1 / n, 0.8 / n, 1.2 / n]));
  });

  it("picks out a support's faces, or a heat generation's bodies, and nothing for gravity", () => {
    expect(itemFaces(spec.supports[0] as SimulationSpec["supports"][number], topology)).toEqual([1]);
    expect(itemFaces(spec.loads[1] as Load, topology)).toEqual([]);
    const heat = { id: "h", type: "heat_generation", name: "H", bodies: [1], power: null } as Load;
    expect(itemFaces(heat, topology)).toEqual([1, 2]);
  });

  it("points a pressure into its face, and out of it when negative", () => {
    const pressure = spec.loads[0] as Load;
    const [push] = loadArrows(pressure, topology, normals, 2, undefined);
    expect(near(push?.direction)).toEqual([0, 0, -1]);
    expect(near(push?.origin)).toEqual([0.5, 0.5, 1.6]);
    const suction = { ...pressure, magnitude: { value: -1, unit: "MPa" } } as Load;
    expect(near(loadArrows(suction, topology, normals, 2, undefined)[0]?.direction)).toEqual([0, 0, 1]);
  });

  it("points gravity along its acceleration and a force at its faces' centroid", () => {
    const [g] = loadArrows(spec.loads[1] as Load, topology, normals, 2, undefined);
    expect(near(g?.direction)).toEqual([0, 0, -1]);
    const force = { id: "f", type: "force", name: "F", faces: [2], x: { value: 1, unit: "kN" }, y: null, z: null } as Load;
    const [arrow] = loadArrows(force, topology, normals, 2, undefined);
    expect(near(arrow?.direction)).toEqual([1, 0, 0]);
    expect(near(arrow?.origin)).toEqual([-0.1, 0.5, 1]);
    expect(arrow?.length).toBeCloseTo(0.6, 12);
  });

  // The deck turns a load's components from its coordinate system into global axes
  // (worker/clearfea_worker/deck/coordinates.py): the arrow must point where the solved load does.
  describe("a load given in a coordinate system (M22.26)", () => {
    const at = { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } };
    const systems = [
      // x along global z and y along global x, so z is along global y.
      { id: "turned", name: "Turned", origin: at, xDirection: { x: 0, y: 0, z: 1 }, xyDirection: { x: 1, y: 0, z: 0 } },
      // 30 degrees round global z.
      { id: "tilted", name: "Tilted", origin: at, xDirection: { x: Math.sqrt(3), y: 1, z: 0 }, xyDirection: { x: 0, y: 1, z: 0 } },
      { id: "flat", name: "No y axis", origin: at, xDirection: { x: 1, y: 0, z: 0 }, xyDirection: { x: 2, y: 0, z: 0 } },
    ] as unknown as NonNullable<SimulationSpec["coordinateSystems"]>;
    const quantities = (unit: string, x: number | null, y: number | null, z: number | null) => {
      const of = (value: number | null) => (value === null ? null : { value, unit });
      return { x: of(x), y: of(y), z: of(z) };
    };
    const edged = { ...topology, edges: [{ tag: 7, length: 1, points: [0, 0, 1, 0.5, 0, 1, 1, 0, 1] }] } as unknown as Topology;
    const point = { x: { value: 500, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 2000, unit: "mm" } };
    const kinds: [string, (system: string | null, x: number | null, y: number | null, z: number | null) => unknown][] = [
      ["force", (coordinateSystem, ...c) => ({ type: "force", faces: [2], ...quantities("kN", ...c), coordinateSystem })],
      ["force on an edge", (coordinateSystem, ...c) => ({ type: "force", faces: [], edges: [7], ...quantities("kN", ...c), coordinateSystem })],
      ["bearing load", (coordinateSystem, ...c) => ({ type: "bearing", faces: [2], ...quantities("N", ...c), coordinateSystem })],
      ["line load", (coordinateSystem, ...c) => ({ type: "line", edges: [7], ...quantities("N/mm", ...c), coordinateSystem })],
      ["remote load", (coordinateSystem, ...c) => ({ type: "remote", faces: [2], point, force: quantities("N", ...c), moment: quantities("N·m", 0, 0, 0), coordinateSystem })],
      ["gravity", (coordinateSystem, ...c) => ({ type: "gravity", ...quantities("m/s²", ...c), coordinateSystem })],
      ["acceleration", (coordinateSystem, ...c) => ({ type: "acceleration", ...quantities("m/s²", ...c), coordinateSystem })],
    ];
    const arrows = (load: unknown) => loadArrows({ id: "l", name: "L", ...(load as object) } as unknown as Load, edged, normals, 2, systems);

    it.each(kinds)("points a %s along the system's axes", (_kind, make) => {
      expect(near(arrows(make("turned", 5, null, null))[0]?.direction)).toEqual([0, 0, 1]);
      expect(near(arrows(make("turned", null, -5, null))[0]?.direction)).toEqual([-1, 0, 0]);
      expect(near(arrows(make("turned", 0, 0, 5))[0]?.direction)).toEqual([0, 1, 0]);
      expect(near(arrows(make("tilted", 1, null, null))[0]?.direction)).toEqual(near([Math.sqrt(3) / 2, 0.5, 0]));
      // Without a system, or with null for one, the components are along the global axes.
      expect(near(arrows(make(null, 5, null, null))[0]?.direction)).toEqual([1, 0, 0]);
    });

    it.each(kinds)("draws no arrow for a %s whose system is gone or gives no axes", (_kind, make) => {
      expect(arrows(make("deleted", 5, null, null))).toEqual([]);
      expect(arrows(make("flat", 5, null, null))).toEqual([]);
    });

    it("keeps the point a force acts at in global coordinates", () => {
      const remote = arrows(kinds[4]?.[1]("turned", 5, null, null))[0];
      // The tip, 0.6 along the arrow from its origin, is the reference point.
      expect(near(remote?.origin)).toEqual([0.5, 0, 1.4]);
      const onVertex = arrows({ type: "force", faces: [], points: [point], ...quantities("N", 5, null, null), coordinateSystem: "turned" })[0];
      expect(near(onVertex?.origin)).toEqual([0.5, 0, 1.4]);
    });
  });
});

describe("the classification lines on the model (M22.19, ADR-399)", () => {
  const at = (x: number, z: number | null) => ({
    x: { value: x, unit: "mm" },
    y: { value: 0, unit: "mm" },
    z: z === null ? null : { value: z, unit: "mm" },
  });
  const line = (id: string, start: ClassificationLine["start"], end: ClassificationLine["end"]) =>
    ({ id, name: `Line ${id}`, start, end, samples: 47, method: "asme" }) as unknown as ClassificationLine;
  const lines = [line("a", at(0, 300), at(0, 310)), line("b", at(50, 300), at(50, null)), line("c", at(80, 300), at(80, 310))];

  it("plans one figure of every line with both ends while the linearisation tables are printed", () => {
    const planned = planFigures(run, options(["linearisation"], []), views, lines);
    expect(planned).toHaveLength(1);
    const [figure] = planned;
    if (figure?.kind !== "line") throw new Error("not a figure of lines");
    expect([figure.item, figure.caption]).toEqual(["auto-locations", "The classification lines on the model"]);
    expect(figure.lines.map((l) => [l.name, near(l.start), near(l.end)])).toEqual([
      ["Line a", [0, 0, 0.3], [0, 0, 0.31]],
      ["Line c", [0.08, 0, 0.3], [0.08, 0, 0.31]],
    ]);
    expect(planFigures(run, options(["linearisation"], []), views, lines.slice(0, 2)).map((f) => f.caption)).toEqual([
      "The classification line on the model",
    ]);
    // None while the tables are left out, with no whole line, or for a modal run (no stress).
    expect(planFigures(run, options(["model"], []), views, lines).some((f) => f.kind === "line")).toBe(false);
    expect(planFigures(run, options(["linearisation"], []), views, lines.slice(1, 2))).toEqual([]);
    const modal = { spec: { ...spec, analysis: "modal" }, result: null } as unknown as Pick<RunView, "spec" | "result">;
    expect(planFigures(modal, options(["linearisation"], []), views, lines)).toEqual([]);
  });

  it("looks from the side the lines end on, at them and a third of the model round them", () => {
    const drawn = [
      { name: "a", start: [0, 0, 0.3], end: [0, 0, 0.31] },
      { name: "c", start: [0.08, 0, 0.3], end: [0.08, 0, 0.31] },
    ] as const;
    const { from, box } = linesView(drawn, 0.6);
    expect(from[2]).toBeCloseTo(Math.cos((50 * Math.PI) / 180), 6);
    expect(near(box.min)).toEqual([-0.06, -0.1, 0.205]);
    expect(near(box.max)).toEqual([0.14, 0.1, 0.405]);
    // Lines longer than that part of the model are framed whole.
    expect(near(linesView([{ name: "long", start: [0, 0, 0], end: [0.5, 0, 0] }], 0.6).box.max)).toEqual([0.5, 0.1, 0.1]);
    // Lines that end on opposite sides are seen as the viewer first shows a model.
    const opposite = linesView([drawn[0], { name: "d", start: [0, 0, -0.3], end: [0, 0, -0.31] }], 0.6).from;
    expect(near(opposite)?.every((x) => x !== 0)).toBe(true);
    expect(Math.hypot(...opposite)).toBeCloseTo(1, 9);
  });
});
