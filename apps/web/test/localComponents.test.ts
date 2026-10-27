// SPDX-License-Identifier: AGPL-3.0-or-later
// Result components in one of the run's coordinate systems (M16.2, ADR-139): the names, the
// frame read from the run's spec, and the contour and cut values drawn in it.
import { type CoordinateSystem, emptySimulationSpec } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { contourOf, cutValuesOf, localOf, shapeOf } from "../src/layout/Viewer";
import { componentLabel, componentName, resultFrame, runChoice } from "../src/viewer/resultFields";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import type { Section } from "../src/viewer/section";

const mm = (value: number) => ({ value, unit: "mm" });

/** A system turned 90° about global z with its origin at x = 100 mm: its x axis is global y. */
const turned: CoordinateSystem = {
  id: "cs-1",
  type: "cartesian",
  name: "Tube",
  origin: { x: mm(100), y: mm(0), z: mm(0) },
  xDirection: { x: 0, y: 2, z: 0 },
  xyDirection: { x: -1, y: 0, z: 0 },
};

const spec = { ...emptySimulationSpec("g1", { bodies: [{ tag: 1 }], faces: [{ tag: 1 }] }), coordinateSystems: [turned] };
const units = { length: "mm", pressure: "MPa", strain: "µε" };

/** Two vertices 10 mm either side of the system's origin along global x, and their fields. */
const mesh: DisplayMesh = {
  positions: Float32Array.from([0.11, 0, 0, 0.09, 0, 0, 0.1, 0, 0.01]),
  indices: Uint32Array.from([0, 1, 2]),
  faces: [{ tag: 1, firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 }],
};
// Each vertex moves 1 µm outward from the system's z axis (global ±x), and the third along it.
const displacement = Float32Array.from([1e-6, 0, 0, -1e-6, 0, 0, 0, 0, 0]);
// σxx = 50 MPa, σyy = -20 MPa at every vertex: radial and hoop at the first two vertices.
const stress = Float32Array.from([50e6, -20e6, 0, 0, 0, 0, 50e6, -20e6, 0, 0, 0, 0, 50e6, -20e6, 0, 0, 0, 0]);
const results = {
  vertexCount: 3,
  fields: new Map([
    ["displacement", { kind: "length", components: 3, values: displacement }],
    ["stress", { kind: "pressure", components: 6, values: stress }],
  ]),
};

describe("result components in a coordinate system", () => {
  it("names components along a system's axes and about its z axis", () => {
    expect(componentName("stressXX", "cylindrical")).toBe("Normal stress σrr");
    expect(componentName("stressXY", "cylindrical")).toBe("Shear stress τrθ");
    expect(componentName("strainZX", "cylindrical")).toBe("Shear strain εzr (γzr / 2)");
    expect(componentName("displacementY", "cylindrical")).toBe("Displacement uθ");
    expect(componentName("heatFluxZ", "cylindrical")).toBe("Heat flux qz");
    expect(componentName("stressXX", "cartesian")).toBe("Normal stress σxx");
    expect(componentName("vonMises", "cylindrical")).toBe("Von Mises stress");
    expect(componentLabel("stressYY", { system: "cs-1", kind: "cylindrical" }, "Tube")).toBe(
      'Normal stress σθθ, cylindrical about "Tube"',
    );
    expect(componentLabel("stressYY", { system: "cs-1", kind: "cartesian" }, "Tube")).toBe('Normal stress σyy, along "Tube"');
    expect(componentLabel("principal1", { system: "cs-1", kind: "cartesian" }, "Tube")).toBe("Maximum principal stress σ1");
  });

  it("reads the system's axes and its origin in metres from the run's spec", () => {
    const found = resultFrame(spec, { system: "cs-1", kind: "cylindrical" });
    if (typeof found === "string") throw new Error(found);
    expect(found.name).toBe("Tube");
    if (found.frame.kind !== "cylindrical") throw new Error("not cylindrical");
    expect(found.frame.origin).toEqual([0.1, 0, 0]);
    expect(found.frame.axes[0][1]).toBeCloseTo(1, 12);
    expect(resultFrame(spec, null)).toEqual({ frame: { kind: "global" }, name: null });
    expect(resultFrame(spec, { system: "cs-9", kind: "cartesian" })).toContain("no such coordinate system");
  });

  it("shows a choice naming a system the run lacks in the global axes", () => {
    const run = { spec, result: null };
    const choice = { quantity: "stressXX" as const, deformation: "auto" as const, mode: 1 };
    const kept = { ...choice, components: { system: "cs-1", kind: "cartesian" as const } };
    expect(runChoice(run, kept)).toBe(kept);
    expect(runChoice(run, { ...choice, components: { system: "cs-2", kind: "cartesian" as const } }).components).toBeNull();
  });

  it("draws radial and hoop stress and radial displacement about the system's axis", () => {
    const shape = shapeOf(mesh, results, "undeformed");
    if (typeof shape === "string") throw new Error(shape);
    const local = localOf(spec, { system: "cs-1", kind: "cylindrical" });
    if (local === null || typeof local === "string") throw new Error(String(local));
    const radial = contourOf(shape, results, { quantity: "stressXX", units, local });
    const hoop = contourOf(shape, results, { quantity: "stressYY", units, local });
    const ur = contourOf(shape, results, { quantity: "displacementX", units, local });
    if (typeof radial === "string" || typeof hoop === "string" || typeof ur === "string") throw new Error("no contour");
    // On global x either side of the axis, radial is global x and hoop global y.
    expect(Array.from(radial.values.subarray(0, 2))).toEqual([50e6, 50e6]);
    expect(Array.from(hoop.values.subarray(0, 2))).toEqual([-20e6, -20e6]);
    for (const v of ur.values.subarray(0, 2)) expect(v * 1e6).toBeCloseTo(1, 6);
    expect(radial.label).toBe('Normal stress σrr, cylindrical about "Tube"');
    // Along the system's axes: its x axis is global y.
    const along = localOf(spec, { system: "cs-1", kind: "cartesian" });
    if (along === null || typeof along === "string") throw new Error(String(along));
    const xx = contourOf(shape, results, { quantity: "stressXX", units, local: along });
    if (typeof xx === "string") throw new Error(xx);
    expect(Array.from(xx.values)).toEqual([-20e6, -20e6, -20e6]);
    // Invariants stay as they are.
    const global = contourOf(shape, results, { quantity: "displacement", units, local });
    if (typeof global === "string") throw new Error(global);
    expect(global.label).toBe("Displacement magnitude");
  });

  it("turns the cut's node values into the same components", () => {
    const local = localOf(spec, { system: "cs-1", kind: "cartesian" });
    if (local === null || typeof local === "string") throw new Error(String(local));
    // One section vertex halfway along an edge between the first two nodes.
    const section: Section = {
      from: Uint32Array.from([0]),
      to: Uint32Array.from([1]),
      t: Float32Array.from([0.5]),
      points: Float32Array.from([0.1, 0, 0]),
      triangles: new Uint32Array(0),
      elementsCut: 1,
    };
    const field = { kind: "pressure", components: 6, values: stress.subarray(0, 12) };
    const cut = cutValuesOf(mesh, new Set(), {
      section,
      plane: { normal: [0, 0, 1], offset: 1 },
      field,
      quantity: "stressXX",
      local: { frame: local.frame, positions: Float64Array.from([0.11, 0, 0, 0.09, 0, 0]), size: 0.02 },
    });
    expect(cut === null ? null : Array.from(cut.values)).toEqual([-20e6]);
  });
});
