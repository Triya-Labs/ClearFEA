// SPDX-License-Identifier: AGPL-3.0-or-later
// The legend's log scale and continuous colours (SPEC 11.2; M21.11, ADR-307). A log scale places
// each value by its logarithm between ends above zero, its band edges each the same multiple of
// the one below; where the values drawn reach zero, it starts at the smallest value above zero,
// at most six decades below the largest. Continuous colours sample the colour map finely and the
// legend's swatches run through them. Display only: the values are the run's own.

import { describe, expect, it } from "vitest";
import { contourOf, coordinateOf, legendOf, markersOf, shapeOf } from "../src/layout/Viewer";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import {
  bandColours,
  CONTINUOUS_COLOURS,
  LOG_DECADES,
  legendSettings,
  logCoordinate,
  logEdges,
  logEnds,
} from "../src/viewer/resultFields";

const units = { length: "mm", pressure: "MPa", strain: "mm/mm", ratio: "1" };

/** One triangle a face, as many vertices as values, with the von Mises stress given. */
function contour(values: number[], legend: Parameters<typeof legendSettings>[0]) {
  const n = values.length;
  const mesh: DisplayMesh = {
    positions: Float32Array.from({ length: 3 * n }, (_, i) => (i % 3 === 0 ? i / 3 : 0) * 0.01),
    indices: Uint32Array.from([0, 1, 2]),
    faces: [{ tag: 1, firstVertex: 0, vertexCount: n, firstTriangle: 0, triangleCount: 1 }],
  };
  const results = {
    vertexCount: n,
    fields: new Map([
      ["displacement", { kind: "length", components: 3, values: new Float32Array(3 * n) }],
      ["vonMises", { kind: "pressure", components: 1, values: Float32Array.from(values) }],
    ]),
  };
  const shape = shapeOf(mesh, results, "undeformed");
  if (typeof shape === "string") throw new Error(shape);
  const drawn = contourOf(shape, results, { quantity: "vonMises", units, legend });
  if (typeof drawn === "string") throw new Error(drawn);
  return drawn;
}

describe("a log scale", () => {
  it("places values by their logarithm and keeps the settings only when chosen", () => {
    expect(logCoordinate(10, 1, 1000)).toBeCloseTo(1 / 3, 12);
    expect(logCoordinate(0, 1, 1000)).toBe(0);
    expect(logCoordinate(5000, 1, 1000)).toBe(1);
    expect(logEdges(1, 1000, 3).map((e) => Number(e.toPrecision(12)))).toEqual([1, 10, 100, 1000]);
    expect(logEnds(1, 1000, null)).toEqual({ min: 1, max: 1000 });
    expect(logEnds(0, 1000, 0.5)).toEqual({ min: 0.5, max: 1000 });
    expect(logEnds(0, 1000, 1e-9)).toEqual({ min: 1000 / 10 ** LOG_DECADES, max: 1000 });
    expect(logEnds(-5, 0, null)).toBeNull();
    expect(legendSettings({ bands: 9, colourMap: "rainbow", range: null, scale: "linear", continuous: false })).toEqual({
      bands: 9,
      colourMap: "rainbow",
      range: null,
    });
    expect(legendSettings({ bands: 9, colourMap: "rainbow", range: null, scale: "log", continuous: true })).toMatchObject({ scale: "log", continuous: true });
  });

  it("writes the legend's bands at equal ratios, each vertex placed by its logarithm", () => {
    const drawn = contour([1e6, 10e6, 100e6, 1000e6], { bands: 3, colourMap: "rainbow", range: null, scale: "log" });
    expect(drawn.logScale).toBe(true);
    expect(drawn.edges.map((e) => Number(e.toPrecision(6)))).toEqual([1, 10, 100, 1000]);
    expect([...drawn.coordinates].map((c) => Number(c.toFixed(6)))).toEqual([0, 0.333333, 0.666667, 1]);
    expect(coordinateOf(drawn, 10e6)).toBeCloseTo(1 / 3, 6);
    const legend = legendOf(drawn);
    expect(legend.rows.map((r) => r.text)).toEqual(["100 to 1000", "10 to 100", "1 to 10"]);
    expect(legend.notes).toContain("Log scale");
  });

  it("starts at the smallest value above zero where the values reach zero, and says so", () => {
    const drawn = contour([0, 2e6, 20e6, 200e6], { bands: 2, colourMap: "rainbow", range: null, scale: "log" });
    expect(drawn.span).toEqual({ min: 2e6, max: 200e6 });
    expect(drawn.coordinates[0]).toBe(0);
    expect(legendOf(drawn).notes).toContain("Log scale from 2 MPa; values at or below it take the lowest colour");
  });

  it("stays linear and says why when no value is above zero", () => {
    const drawn = contour([-3e6, -2e6, -1e6, 0], { bands: 3, colourMap: "rainbow", range: null, scale: "log" });
    expect(drawn.logScale).toBe(false);
    expect(drawn.edges).toEqual([-3, -2, -1, 0]);
    expect(legendOf(drawn).notes).toContain("A log scale needs values above zero: drawn on a linear scale");
  });
});

describe("continuous colours", () => {
  it("samples the colour map finely and runs each legend row's swatch through its colours", () => {
    const drawn = contour([0, 10e6, 20e6, 40e6], { bands: 4, colourMap: "viridis", range: null, continuous: true });
    expect(drawn.colours).toEqual(bandColours("viridis", CONTINUOUS_COLOURS));
    const legend = legendOf(drawn);
    expect(legend.rows).toHaveLength(4);
    // The top row runs from the colour three quarters up to the largest value's.
    expect(legend.rows[0]?.gradient?.[0]).toBe(drawn.colours[Math.round(0.75 * (CONTINUOUS_COLOURS - 1))]);
    expect(legend.rows[0]?.gradient?.at(-1)).toBe(drawn.colours.at(-1));
    expect(legend.rows[3]?.gradient?.[0]).toBe(drawn.colours[0]);
    // Bands keep one colour a row and no gradient.
    const banded = legendOf(contour([0, 10e6, 20e6, 40e6], { bands: 4, colourMap: "viridis", range: null }));
    expect(banded.rows.every((r) => r.gradient === undefined)).toBe(true);
    expect(banded.rows.map((r) => r.colour)).toEqual([...bandColours("viridis", 4)].reverse());
  });
});

describe("round-off on the model and its legend (M22.26)", () => {
  const settings = { bands: 2, colourMap: "rainbow", range: null } as const;

  it("shows a smallest value under a millionth of the largest as 0, and leaves a real one", () => {
    const drawn = contour([1.701e-3, 100e6, 180e6], settings);
    expect(markersOf(drawn, [0], true).map((m) => m.text)).toEqual(["Max 180 MPa", "Min 0 MPa", "1: 0 MPa"]);
    expect(legendOf(drawn).rows.map((r) => r.text)).toEqual(["120 to 180", "60 to 120", "0 to 60"]);
    const real = contour([1.8e3, 100e6, 180e6], settings);
    expect(markersOf(real, [], true)[1]?.text).toBe("Min 0.0018 MPa");
  });

  it("leaves a log scale's values and a fixed range as they are", () => {
    const log = contour([1.701e-3, 100e6, 180e6], { ...settings, scale: "log" });
    expect(markersOf(log, [], true)[1]?.text).toBe("Min 1.701e-9 MPa");
    const fixed = contour([1.701e-3, 100e6, 180e6], { ...settings, range: { min: 1, max: 100e6 } });
    expect(legendOf(fixed).rows.at(-1)?.text).toMatch(/^0\.000001 to /);
  });
});
