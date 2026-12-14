// SPDX-License-Identifier: AGPL-3.0-or-later
// The mesh's quality views (M20.9c, ADR-245) against a mesh summary of known values: the quality
// file the worker's writer commits as a fixture (four elements: one within every limit, one
// warned on both aspect rows, one failed on its Jacobian ratio that also warns on skewness, and a
// hexahedron warned on its largest angle), the per-metric table, the histograms' bins, the worst
// elements, the colours, and the elements a view draws on a cube of known area.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bodiesOfElements, elementSphere, elementSurface, keptElements } from "../src/viewer/meshElements";
import {
  binElements,
  elementStatus,
  firstWorstMetric,
  GATE_PALETTE,
  gateCoordinates,
  gateElements,
  gateWords,
  MeshQualityError,
  metricCoordinates,
  metricRows,
  metricText,
  parseMeshQuality,
  percentText,
  rowElements,
  worstElements,
} from "../src/viewer/meshQuality";
import { colourChoices, QUALITY_VIEW, qualityDrawing } from "../src/viewer/qualityView";
import { parseVolumeMesh } from "../src/viewer/section";
import { faceNeighbours } from "../src/viewer/threshold";
import { SUMMARY } from "./meshSummary";
import { boxMesh } from "./volumeBox";

const FIXTURE = resolve(__dirname, "../../../packages/spec/fixtures/mesh-quality-v1.bin");

function fixture(): ArrayBuffer {
  const bytes = readFileSync(FIXTURE);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe("each element's quality file (M20.9c)", () => {
  const quality = parseMeshQuality(fixture(), 4);

  it("reads the worker's fixture: four elements, their gate rows and their values", () => {
    expect(quality.count).toBe(4);
    expect([0, 1, 2, 3].map((e) => elementStatus(quality, e))).toEqual([0, 1, 2, 1]);
    expect(rowElements(quality, "aspect_warn")).toEqual([1]);
    expect(rowElements(quality, "aspect_hard")).toEqual([1]);
    expect(rowElements(quality, "jacobian_fail")).toEqual([2]);
    expect(rowElements(quality, "skewness_warn")).toEqual([2]);
    expect(rowElements(quality, "max_angle_warn")).toEqual([3]);
    expect(rowElements(quality, "volume_fail")).toEqual([]);
    expect([...(quality.values.get("aspect") ?? [])].map((v) => Number(v.toPrecision(3)))).toEqual([1.5, 31, 2, 1.2]);
    expect(quality.values.get("jacobian")?.[2]).toBeCloseTo(0.01, 6);
    expect(Number.isNaN(quality.values.get("skewness")?.[3])).toBe(true);
  });

  it("takes the failed, warned and outside elements as the gate counts them", () => {
    expect(gateElements(quality, "failed")).toEqual([2]);
    expect(gateElements(quality, "warned")).toEqual([1, 3]);
    expect(gateElements(quality, "outside")).toEqual([1, 2, 3]);
    // The counts are the summary's own.
    expect(gateElements(quality, "failed").length).toBe(SUMMARY.gate?.failedElements);
    expect(gateElements(quality, "warned").length).toBe(SUMMARY.gate?.warnedElements);
  });

  it("refuses a damaged file, another mesh's file and a later version, with what to do", () => {
    expect(() => parseMeshQuality(fixture(), 5)).toThrow(/4 elements and the mesh 5.*Generate the mesh again/);
    expect(() => parseMeshQuality(fixture().slice(0, 40))).toThrow(MeshQualityError);
    const later = fixture();
    new DataView(later).setUint32(4, 2, true);
    expect(() => parseMeshQuality(later)).toThrow(/version 2.*Reload the page/);
  });

  it("writes the per-metric table with each shape's share outside the limits", () => {
    const shapes = ["tetrahedron", "tetrahedron", "tetrahedron", "hexahedron"] as const;
    const rows = metricRows(SUMMARY, { quality, shapes });
    const row = (name: string, shape: string) => rows.find((r) => r.metric.metric === name && r.metric.shape === shape);
    expect(row("jacobian", "tetrahedron")?.failed).toBeCloseTo(100 / 3);
    expect(row("jacobian", "tetrahedron")?.warned).toBe(0);
    expect(row("jacobian", "hexahedron")?.failed).toBe(0);
    // Both aspect rows hold element 1: it is counted once.
    expect(row("aspect", "tetrahedron")?.warned).toBeCloseTo(100 / 3);
    expect(row("aspect", "tetrahedron")?.failed).toBeNull();
    expect(row("max_angle", "hexahedron")?.warned).toBe(100);
    expect(row("volume", "tetrahedron")?.failed).toBe(0);
    // Without the file, the gate's counts cover every shape: no share for a mesh of two shapes.
    expect(metricRows(SUMMARY, null).every((r) => r.warned === null && r.failed === null)).toBe(true);
    // For a mesh of one shape the gate's counts give it.
    const tets = { ...SUMMARY, metrics: SUMMARY.metrics?.filter((m) => m.shape === "tetrahedron") };
    expect(metricRows(tets, null).find((r) => r.metric.metric === "aspect")?.warned).toBeCloseTo(100 / 3);
    expect([0, 0.004, 0.25, 33.333].map(percentText)).toEqual(["0 %", "< 0.01 %", "0.25 %", "33 %"]);
    expect(percentText(null)).toBe("–");
  });

  it("isolates the elements of a histogram's bin, the first and last bins taking what lies outside the range", () => {
    const shapes = ["tetrahedron", "tetrahedron", "tetrahedron", "hexahedron"] as const;
    const jacobian = SUMMARY.metrics?.[0];
    if (jacobian === undefined) throw new Error("no metric");
    expect(binElements(quality, shapes, jacobian, 0)).toEqual([2]);
    expect(binElements(quality, shapes, jacobian, 9)).toEqual([0, 1]);
    // The hexahedron's value is in bin 8 of [0, 1], but it is not a tetrahedron.
    expect(binElements(quality, shapes, jacobian, 8)).toEqual([]);
    const aspect = { metric: "aspect" as const, shape: "tetrahedron" as const, range: [1, 4] as [number, number] };
    expect(binElements(quality, shapes, aspect, 9)).toEqual([1]);
    expect(binElements(quality, shapes, aspect, 1)).toEqual([0]);
    // The counts are the summary's histogram where the range is the summary's.
    const counts = Array.from({ length: 10 }, (_, k) => binElements(quality, shapes, jacobian, k).length);
    expect(counts).toEqual(jacobian.histogram);
  });

  it("lists a metric's worst elements across shapes, worst first, and the metric to start on", () => {
    expect(worstElements(SUMMARY, "jacobian").map((w) => [w.element, w.shape])).toEqual([
      [2, "tetrahedron"],
      [3, "hexahedron"],
      [1, "tetrahedron"],
      [0, "tetrahedron"],
    ]);
    // Larger is worse for the aspect ratio.
    expect(worstElements(SUMMARY, "aspect").map((w) => w.element)).toEqual([1, 2, 0]);
    expect(worstElements(SUMMARY, "skewness")).toEqual([]);
    // The first metric of the summary with an element outside one of its limits.
    expect(firstWorstMetric(SUMMARY)).toBe("jacobian");
    expect(firstWorstMetric({ metrics: SUMMARY.metrics, gate: undefined })).toBe("jacobian");
    expect(firstWorstMetric({ metrics: SUMMARY.metrics?.slice(2), gate: SUMMARY.gate })).toBe("aspect");
    expect(colourChoices(SUMMARY)).toEqual(["jacobian", "aspect", "max_angle", "volume"]);
  });

  it("writes values in the project's units: angles in degrees, volumes in the cube of the length unit", () => {
    expect(metricText("jacobian", 0.012345, "mm")).toBe("0.0123");
    expect(metricText("max_angle", 165, "mm")).toBe("165.0°");
    expect(metricText("volume", 1e-9, "mm")).toBe("1 mm³");
    expect(metricText("volume", 2e-6, "m")).toBe("0.000002 m³");
    expect(metricText("skewness", Number.NaN, "mm")).toBe("not a number");
  });

  it("colours elements by the gate's rows or by a metric, red the worse end either way", () => {
    expect([...gateCoordinates(quality)]).toEqual([0, 0.5, 1, 0.5]);
    expect(GATE_PALETTE).toHaveLength(3);
    const jacobian = metricCoordinates(quality, "jacobian", [0, 1]);
    // Higher is better: 1.0 is blue (0), 0.01 nearly red.
    expect(jacobian[0]).toBeCloseTo(0);
    expect(jacobian[2]).toBeCloseTo(0.99);
    const aspect = metricCoordinates(quality, "aspect", [1, 31]);
    expect(aspect[1]).toBeCloseTo(1);
    expect(aspect[0]).toBeCloseTo(0.5 / 30);
    // No skewness for a hexahedron: not drawn by it.
    expect(Number.isNaN(metricCoordinates(quality, "skewness", [0, 1])[3])).toBe(true);
  });

  it("says how the mesh is graded without a verdict word", () => {
    expect(gateWords(SUMMARY.gate).text).toBe("1 element outside the limits that block a run: the mesh cannot be solved.");
    // A warned mesh: with its element count, the share and whether a run asks (M20.35, ADR-265);
    // without it, as a badge reads, the count alone.
    const warned = (n: number) => ({ verdict: "warn" as const, failedElements: 0, warnedElements: n, rules: [] });
    const one = (n: number) => ({ elementCount: 21_000, bodies: [{ tag: 1, element: "C3D10" as const, elements: 21_000, warnedElements: n }] });
    expect(gateWords(warned(2)).text).toBe("2 elements outside the warning limits.");
    expect(gateWords(warned(2), { elementCount: null, bodies: undefined }).text).toBe("2 elements outside the warning limits.");
    expect(gateWords(warned(2), one(2)).text).toBe(
      "2 elements outside the warning limits, 0.0095 % of the mesh. A run starts without asking: it asks above 0.2 % of the mesh or 5 % of one body.",
    );
    expect(gateWords(warned(42), one(42)).text).toBe(
      "42 elements outside the warning limits, 0.2 % of the mesh. A run starts without asking: it asks above 0.2 % of the mesh or 5 % of one body.",
    );
    expect(gateWords(warned(43), one(43)).text).toBe("43 elements outside the warning limits, 0.205 % of the mesh. A run asks you to acknowledge them.");
    expect(gateWords(warned(76), one(76)).text).toBe("76 elements outside the warning limits, 0.36 % of the mesh. A run asks you to acknowledge them.");
    // One small body warned through and through, under the mesh's share (M20.36, ADR-266): named.
    const assembly = (pad: number) => ({
      elementCount: 24_221,
      bodies: [
        { tag: 1, element: "C3D10" as const, elements: 24_179, warnedElements: 0 },
        { tag: 2, element: "C3D10" as const, elements: 42, warnedElements: pad },
      ],
      labels: new Map([
        [1, "Block"],
        [2, "Pad"],
      ]),
    });
    expect(gateWords(warned(42), assembly(42)).text).toBe(
      '42 elements outside the warning limits, 0.17 % of the mesh. Body "Pad" has 42 of its 42 elements outside a warning limit (100 %), more than 5 % of the body. A run asks you to acknowledge them.',
    );
    expect(gateWords(warned(2), assembly(2)).text).toBe(
      "2 elements outside the warning limits, 0.0083 % of the mesh. A run starts without asking: it asks above 0.2 % of the mesh or 5 % of one body.",
    );
    // A mesh of two bodies made before each body's warned elements were counted is held.
    const before = { elementCount: 24_221, bodies: assembly(2).bodies.map(({ warnedElements: _, ...b }) => b) };
    expect(gateWords(warned(2), before).text).toBe(
      "2 elements outside the warning limits, 0.0083 % of the mesh. The mesh was made before ClearFEA counted warned elements body by body, and whether one of its bodies has more than 5 % of its elements warned cannot be told until the mesh is generated again. A run asks you to acknowledge them.",
    );
    expect(gateWords({ verdict: "pass", failedElements: 0, warnedElements: 0, rules: [] })).toEqual({
      level: "clear",
      text: "No element outside the mesh quality limits.",
    });
    expect(gateWords(undefined).level).toBe("unknown");
    for (const words of [SUMMARY.gate, undefined].map((gate) => gateWords(gate))) expect(words.text).not.toMatch(/\b(PASS|FAIL|WARN|compliant)\b/);
  });
});

describe("the elements a quality view draws (M20.9c)", () => {
  const mesh = parseVolumeMesh(boxMesh(2, 2, true));
  const neighbours = faceNeighbours(mesh);

  /** The area of a surface's triangles. */
  function area(surface: { positions: Float32Array; indices: Uint32Array }): number {
    let total = 0;
    const at = (v: number) => [0, 1, 2].map((i) => surface.positions[3 * v + i] ?? 0);
    for (let k = 0; k < surface.indices.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => at(surface.indices[k + i] ?? 0));
      const [ux = 0, uy = 0, uz = 0] = [0, 1, 2].map((i) => (b?.[i] ?? 0) - (a?.[i] ?? 0));
      const [vx = 0, vy = 0, vz = 0] = [0, 1, 2].map((i) => (c?.[i] ?? 0) - (a?.[i] ?? 0));
      total += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    return total;
  }

  it("draws the outside of every element kept: a unit cube's six faces", () => {
    const surface = elementSurface(mesh, neighbours, keptElements(mesh, {}));
    expect(surface.kept).toBe(48);
    expect(area(surface)).toBeCloseTo(6, 9);
    // Each triangle's vertices belong to one element, so the element is one colour.
    for (let k = 0; k < surface.indices.length; k += 3) {
      const owners = new Set([0, 1, 2].map((i) => surface.elementOf[surface.indices[k + i] ?? 0]));
      expect(owners.size).toBe(1);
    }
    expect(surface.lines.length % 6).toBe(0);
  });

  it("keeps whole elements on the near side of the cut plane, and none of a hidden body", () => {
    const half = keptElements(mesh, { plane: { normal: [0, 0, 1], offset: 0.5 } });
    // Body 1 is the lower half: its elements' middles are below z = 0.5.
    expect(half.reduce((n, k) => n + k, 0)).toBe(24);
    const lower = elementSurface(mesh, neighbours, half);
    expect(area(lower)).toBeCloseTo(4, 9);
    const hidden = keptElements(mesh, { hiddenBodies: new Set([1]) });
    expect(hidden.reduce((n, k) => n + k, 0)).toBe(24);
    expect(bodiesOfElements(mesh, [0, 47])).toEqual([1, 2]);
    const one = elementSphere(mesh, 0);
    expect(one.radius).toBeGreaterThan(0);
  });

  it("draws a view's elements only, whole, coloured as its colour says, not clipped by the cut", () => {
    // A quality file for this mesh: element 0 failed (its Jacobian row), every other one clear.
    const count = mesh.elementCount;
    const rows = new Uint16Array(count);
    rows[0] = 1;
    const quality = { count, rows, values: new Map([["jacobian" as const, new Float32Array(count).fill(1)]]) };
    const drawing = qualityDrawing(mesh, quality, neighbours, SUMMARY, { ...QUALITY_VIEW, show: { label: "Failed elements", elements: [0] } }, {
      plane: null,
      hiddenBodies: new Set(),
    });
    expect(drawing.drawn).toBe(1);
    expect(drawing.shown).toBe(1);
    expect(drawing.legend).toEqual({ kind: "gate" });
    expect(drawing.overlay?.whole).toBe(true);
    expect(drawing.overlay?.palette).toEqual(GATE_PALETTE);
    // A single tetrahedron of the 1/8 cube: four faces drawn, red throughout.
    expect(new Set(drawing.overlay?.coordinates)).toEqual(new Set([1]));
    const byMetric = qualityDrawing(mesh, quality, neighbours, SUMMARY, { ...QUALITY_VIEW, colour: "jacobian" }, { plane: null, hiddenBodies: new Set() });
    expect(byMetric.legend).toEqual({ kind: "metric", metric: "jacobian", low: 0, high: 1, higherBetter: true });
    expect(byMetric.drawn).toBe(48);
    // Nothing kept draws nothing.
    const none = qualityDrawing(mesh, quality, neighbours, SUMMARY, { ...QUALITY_VIEW, show: { label: "None", elements: [] } }, {
      plane: null,
      hiddenBodies: new Set(),
    });
    expect(none.overlay).toBeNull();
  });
});
