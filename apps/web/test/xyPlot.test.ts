// SPDX-License-Identifier: AGPL-3.0-or-later
// The XY plot (SPEC 11.3; M21.5, ADR-319). SPEC 19.5's row for path and XY plots asks that their
// values equal the probes at the same points, exactly: a curve's point at a probe is the value
// the result view's contour gives that vertex for that set or mode, a face's statistic is the
// Statistics panel's over that face, and a reaction is the set's own summary's, as the Run panel
// lists it. The axis is the run's result sets in the setup's order, or its modes.

import { emptySimulationSpec, type ResultFrame, type RunView, type SolveResult } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import { surfaceStatistics } from "../src/viewer/integrals";
import { xyCsv } from "../src/viewer/resultExport";
import { frameValues, modeResults, parseResultFields, quantityValues } from "../src/viewer/resultFields";
import {
  addProblem,
  curveKind,
  curveLabel,
  curveScale,
  curveUnit,
  curveValue,
  fieldsWanted,
  niceTicks,
  MAX_CURVES,
  NO_AXIS,
  shownValue,
  surfaceValues,
  type XyCurve,
  type XySource,
  xyAxisOf,
} from "../src/viewer/xyPlot";
import { readFixture } from "./fixtures";
import { encodeFields, twoFacesFields } from "./resultFiles";

const mesh = parseDisplayMesh(readFixture("display-two-faces.bin"));
const surface = { positions: mesh.positions, indices: mesh.indices, faces: mesh.faces };
const UNITS = { length: "mm", pressure: "MPa", force: "kN", moment: "N·m", strain: "mm/mm", ratio: "1", frequency: "Hz" };

const spec = {
  ...emptySimulationSpec("g1", {
    bodies: [{ tag: 1, faces: [3, 7], volume: 1e-4 }],
    faces: [3, 7].map((tag) => ({ tag, type: "plane", gmshType: "Plane", area: 0.005, centroid: [0, 0, 0], bbox: [0, 0, 0, 0, 0, 0], bodies: [1] })),
  } as never),
  supports: [{ id: "clamp", type: "fixed", name: "Fixed support 1", faces: [3] }],
} as RunView["spec"];

const summary = (force: [number, number, number], moment?: [number, number, number]): SolveResult =>
  ({ nodes: 7, reactions: [{ supportId: "clamp", force, ...(moment ? { moment, point: [0, 0, 0] } : {}) }], software: { calculix: "2.21" } }) as SolveResult;

/** A run of two load cases and a combination of 1.35 and 1.5 of them. */
const setsRun: Pick<RunView, "spec" | "result"> = {
  spec,
  result: {
    ...summary([0, 0, 800]),
    resultSets: [
      { set: 1, kind: "loadCase", id: "weight", name: "Weight", result: summary([0, 0, 800], [1, 2, 2]) },
      { set: 2, kind: "loadCase", id: "wind", name: "Wind", result: summary([2000, 0, 0]) },
      { set: 3, kind: "combination", id: "ultimate", name: "Ultimate", result: summary([3000, 0, 1080]) },
    ],
  },
};

const curve = (source: XySource, quantity: XyCurve["quantity"] = "vonMises", id = 1): XyCurve => ({
  id,
  source,
  quantity: source.kind === "reaction" ? null : quantity,
  components: null,
  quantityLabel: quantity === null ? "" : "Von Mises stress",
});

describe("the axis", () => {
  it("is a run's result sets, load cases then combinations, in the setup's order", () => {
    const axis = xyAxisOf(setsRun);
    expect(axis).toEqual({
      kind: "sets",
      points: [
        { key: 1, name: "Weight", kind: "loadCase" },
        { key: 2, name: "Wind", kind: "loadCase" },
        { key: 3, name: "Ultimate", kind: "combination" },
      ],
    });
  });

  it("is a modal run's modes, numbered from 1 with their frequencies", () => {
    const axis = xyAxisOf({ spec: { ...spec, analysis: "modal", modes: 3 }, result: { nodes: 7, frequencies: [10, 25.5, 40] } as SolveResult });
    expect(axis).toEqual({
      kind: "modes",
      points: [
        { key: 1, name: "1", frequency: 10 },
        { key: 2, name: "2", frequency: 25.5 },
        { key: 3, name: "3", frequency: 40 },
      ],
    });
  });

  it("is none for a run with one result: a static run without load cases, a thermal run, no result", () => {
    expect(xyAxisOf({ spec, result: summary([0, 0, 1]) })).toBe(NO_AXIS);
    expect(xyAxisOf({ spec: { ...spec, analysis: "steady_thermal" }, result: { nodes: 7 } as SolveResult })).toBe(NO_AXIS);
    expect(xyAxisOf({ spec, result: null })).toBe(NO_AXIS);
    expect(NO_AXIS).not.toMatch(/pass|fail|complian/i);
  });
});

describe("a curve's values", () => {
  const fields = parseResultFields(twoFacesFields());

  it("at a probe is the contour's value at that vertex, exactly", () => {
    const values = surfaceValues(fields, "vonMises", null, mesh.positions, 1);
    const contour = quantityValues(fields.fields.get("vonMises") as never, null);
    expect(values).toEqual(contour);
    for (let v = 0; v < 7; v++) {
      expect(curveValue(curve({ kind: "probe", vertex: v, position: [0, 0, 0] }), values, null, surface)).toEqual({ value: contour[v] });
    }
  });

  it("in a coordinate system is the contour's in that system, and none where the set has no such field", () => {
    const frame: ResultFrame = { kind: "cartesian", axes: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]] };
    const values = surfaceValues(fields, "stressXX", { frame }, mesh.positions, 0.2);
    expect(values).toEqual(frameValues(fields.fields.get("stress") as never, 0, mesh.positions, frame, 0.2));
    expect(surfaceValues(fields, "temperature", null, mesh.positions, 1)).toBeNull();
    expect(curveValue(curve({ kind: "probe", vertex: 2, position: [0, 0, 0] }), null, null, surface)).toBeNull();
  });

  it("over a face is the Statistics panel's figure over that face", () => {
    const values = surfaceValues(fields, "vonMises", null, mesh.positions, 1) as Float32Array;
    for (const face of mesh.faces) {
      const stats = surfaceStatistics(mesh.positions, mesh.indices, face.firstTriangle, face.triangleCount, values);
      expect(stats).not.toBeNull();
      const at = (statistic: "max" | "min" | "mean" | "integral") => curveValue(curve({ kind: "face", face: face.tag, statistic }), values, null, surface);
      expect(at("max")).toEqual({ value: stats?.max.value });
      expect(at("min")).toEqual({ value: stats?.min.value });
      expect(at("mean")).toEqual({ value: stats?.mean });
      expect(at("integral")).toEqual({ value: stats?.mean, area: stats?.size });
    }
    expect(curveValue(curve({ kind: "face", face: 99, statistic: "max" }), values, null, surface)).toBeNull();
  });

  it("of a reaction is the set's own: each component, the sizes of force and moment", () => {
    const sets = setsRun.result?.resultSets ?? [];
    const of = (part: "fx" | "fy" | "fz" | "f" | "mx" | "m", set: number) =>
      curveValue(curve({ kind: "reaction", support: "clamp", part }), null, sets[set - 1]?.result ?? null, surface)?.value;
    expect([1, 2, 3].map((s) => of("fx", s))).toEqual([0, 2000, 3000]);
    expect([1, 2, 3].map((s) => of("fz", s))).toEqual([800, 0, 1080]);
    expect(of("f", 3)).toBeCloseTo(Math.hypot(3000, 1080), 9);
    expect(of("mx", 1)).toBe(1);
    expect(of("m", 1)).toBe(3);
    // A run solved before M3.2 kept no moment; a support with no reaction has none.
    expect(of("mx", 2)).toBeUndefined();
    expect(curveValue(curve({ kind: "reaction", support: "other", part: "fx" }), null, sets[0]?.result ?? null, surface)).toBeNull();
  });

  it("of a modal run is each mode's shape at the probe, as the mode shape view draws it", () => {
    const shapes = parseResultFields(
      encodeFields(7, [
        { name: "mode1", kind: "ratio", components: 3, values: Array.from({ length: 21 }, (_, i) => (i % 3 === 2 ? Math.floor(i / 3) / 6 : 0)) },
        { name: "mode2", kind: "ratio", components: 3, values: Array.from({ length: 21 }, (_, i) => (i % 3 === 1 ? (Math.floor(i / 3) - 6) / 6 : 0)) },
      ]),
    );
    const probe = curve({ kind: "probe", vertex: 0, position: [0, 0, 0] }, "modeShape");
    const at = (mode: number) => {
      const fields = modeResults(shapes, mode);
      if (typeof fields === "string") throw new Error(fields);
      return curveValue(probe, surfaceValues(fields, "modeShape", null, mesh.positions, 1), null, surface)?.value;
    };
    expect([at(1), at(2)]).toEqual([0, 1]);
  });
});

describe("units, names and what may share a plot", () => {
  it("shows values in the result units, an integral in the unit times the length unit squared, as the Statistics panel does", () => {
    const stress = curve({ kind: "face", face: 3, statistic: "max" });
    expect(curveUnit(stress, UNITS, "mm")).toBe("MPa");
    expect(shownValue(stress, { value: 90e6 }, UNITS, "mm")).toBeCloseTo(90, 9);
    const integral = curve({ kind: "face", face: 3, statistic: "integral" });
    expect(curveKind(integral)).toBe("pressure·area");
    expect(curveUnit(integral, UNITS, "mm")).toBe("MPa·mm²");
    // A mean of 40 MPa over 0.005 m² = 5000 mm²: 200,000 MPa·mm².
    expect(shownValue(integral, { value: 40e6, area: 0.005 }, UNITS, "mm")).toBeCloseTo(200_000, 6);
    const force = curve({ kind: "reaction", support: "clamp", part: "fz" });
    expect(curveUnit(force, UNITS, "mm")).toBe("kN");
    expect(shownValue(force, { value: 1080 }, UNITS, "mm")).toBeCloseTo(1.08, 12);
    expect(curveUnit(curve({ kind: "reaction", support: "clamp", part: "m" }), UNITS, "mm")).toBe("N·m");
    const mode = curve({ kind: "probe", vertex: 0, position: [0, 0, 0] }, "modeShape");
    expect(curveUnit(mode, UNITS, "mm")).toBe("1");
    expect(curveUnit(curve({ kind: "face", face: 3, statistic: "integral" }, "modeShape"), UNITS, "mm")).toBe("mm²");
  });

  it("names each curve by what it reads and where", () => {
    const name = (id: string) => (id === "clamp" ? "Fixed support 1" : id);
    expect(curveLabel(curve({ kind: "probe", vertex: 3, position: [0.04, 0.02, 0.01] }), name, "mm")).toBe("Von Mises stress at (40, 20, 10) mm");
    expect(curveLabel(curve({ kind: "face", face: 7, statistic: "max" }), name, "mm")).toBe("Von Mises stress, largest on face 7");
    expect(curveLabel(curve({ kind: "face", face: 7, statistic: "mean" }), name, "mm")).toBe("Von Mises stress, mean over face 7");
    expect(curveLabel(curve({ kind: "face", face: 7, statistic: "integral" }), name, "mm")).toBe("Von Mises stress, integral over face 7");
    expect(curveLabel(curve({ kind: "reaction", support: "clamp", part: "fx" }), name, "mm")).toBe("Fixed support 1, reaction force x");
    expect(curveLabel(curve({ kind: "reaction", support: "clamp", part: "m" }), name, "mm")).toBe("Fixed support 1, reaction moment magnitude");
    // What the mesher left of a coordinate that should be 0 (M22.33).
    expect(curveLabel(curve({ kind: "probe", vertex: 3, position: [0.04, 4.4e-17, 0] }), name, "mm")).toBe("Von Mises stress at (40, 0, 0) mm");
  });

  it("tells round-off in a reaction by the forces of the balance, and in any other curve by its largest value (M22.33)", () => {
    const balance = (force: number, moment: number) => ({ balance: { forceScale: force, momentScale: moment } }) as unknown as SolveResult;
    const fx = curve({ kind: "reaction", support: "clamp", part: "fx" });
    // The support takes nothing along x: 1e-14 kN is round-off of a load of 2 kN.
    expect(curveScale(fx, [1e-14, -3e-15], [balance(800, 1), balance(2000, 40)], UNITS)).toBeCloseTo(2, 12);
    expect(curveScale(curve({ kind: "reaction", support: "clamp", part: "mx" }), [1e-12], [balance(800, 40)], UNITS)).toBeCloseTo(40, 9);
    // A run from before the balance was kept, or a set without a result, leaves the curve's own values.
    expect(curveScale(fx, [1.5, null, -3], [null, summary([0, 0, 0])], UNITS)).toBe(3);
    expect(curveScale(curve({ kind: "face", face: 3, statistic: "max" }), [90, undefined, -20], [balance(2000, 40)], UNITS)).toBe(90);
  });

  it("keeps one value axis: a curve of another kind, the same curve twice or a ninth curve is refused", () => {
    const probe = curve({ kind: "probe", vertex: 1, position: [0, 0, 0] });
    expect(addProblem([], probe)).toBeNull();
    expect(addProblem([probe], probe)).toBe("The plot has this curve already.");
    expect(addProblem([probe], curve({ kind: "face", face: 3, statistic: "max" }))).toBeNull();
    expect(addProblem([probe], curve({ kind: "reaction", support: "clamp", part: "fx" }))).toBe(
      "Curves on one plot share one value axis: this plot shows stresses, and this curve forces. Remove the plot's curves to plot it.",
    );
    expect(addProblem([probe], curve({ kind: "face", face: 3, statistic: "integral" }))).toContain("integrals of stresses over an area");
    const full = Array.from({ length: MAX_CURVES }, (_, k) => curve({ kind: "probe", vertex: k, position: [0, 0, 0] }, "vonMises", k + 1));
    expect(addProblem(full, curve({ kind: "probe", vertex: 99, position: [0, 0, 0] }))).toBe("A plot holds 8 curves at most. Remove one to add another.");
  });

  it("reads each result set's file only for the fields its curves at probes and over faces need", () => {
    expect(
      fieldsWanted([
        curve({ kind: "probe", vertex: 1, position: [0, 0, 0] }, "stressXX"),
        curve({ kind: "face", face: 3, statistic: "max" }, "vonMises"),
        curve({ kind: "probe", vertex: 2, position: [0, 0, 0] }, "stressYY"),
        curve({ kind: "reaction", support: "clamp", part: "fx" }),
      ]),
    ).toEqual(["stress", "vonMises"]);
  });
});

describe("the CSV file", () => {
  it("writes a row per result set with its kind and name, then each curve in its unit; empty where it has no value", () => {
    const axis = xyAxisOf(setsRun);
    if (typeof axis === "string") throw new Error(axis);
    const csv = xyCsv(
      axis,
      [
        { label: "Fixed support 1, reaction force x", unit: "N", values: [0, 2000, 3000] },
        { label: "Von Mises stress at (40, 20, 10) mm", unit: "MPa", values: [12.3456789, null, 1.5] },
      ],
      "Hz",
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      'set,kind,name,"Fixed support 1, reaction force x (N)","Von Mises stress at (40, 20, 10) mm (MPa)"',
      "1,load case,Weight,0,12.34568",
      "2,load case,Wind,2000,",
      "3,combination,Ultimate,3000,1.5",
      "",
    ]);
  });

  it("writes a row per mode with its frequency in the unit shown", () => {
    const axis = xyAxisOf({ spec: { ...spec, analysis: "modal", modes: 2 }, result: { nodes: 7, frequencies: [10, 1500] } as SolveResult });
    if (typeof axis === "string") throw new Error(axis);
    const csv = xyCsv(axis, [{ label: "Mode shape, relative displacement at (0, 0, 0) mm", unit: "1", values: [0.5, 1] }], "kHz");
    expect(csv.slice(1).split("\r\n")).toEqual([
      'mode,frequency (kHz),"Mode shape, relative displacement at (0, 0, 0) mm"',
      "1,0.01,0.5",
      "2,1.5,1",
      "",
    ]);
  });

  it("rounds the value axis's ticks, round-off about zero counted as zero", () => {
    // A reaction of round-off beside 3,000 N: the axis starts at 0, not a step below it.
    expect(niceTicks(-1.152e-5, 3000)).toEqual([0, 1000, 2000, 3000]);
    expect(niceTicks(7.387, 24.84)).toEqual([5, 10, 15, 20, 25]);
    expect(niceTicks(-0.5, 1)).toEqual([-0.5, 0, 0.5, 1]);
    expect(niceTicks(0.1, 0.3)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3]);
    // One value: a step either side of it.
    expect(niceTicks(800, 800)).toEqual([700, 750, 800, 850, 900]);
    expect(niceTicks(0, 0)).toEqual([-1, -0.5, 0, 0.5, 1]);
  });
});
