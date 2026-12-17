// SPDX-License-Identifier: AGPL-3.0-or-later
// The safety factor tool (SPEC 11.5; M21.11, ADR-307): each theory's stress ratio by hand, the
// outputs and their caps, the limits from the run's own materials, and the default settings
// giving the stored safety factor value for value.

import type { SimulationSpec } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { type ResultFields, SAFETY_FACTOR_CAP } from "../src/viewer/resultFields";
import {
  bodyLimits,
  DEFAULT_SAFETY,
  isStoredSafety,
  nodeSafety,
  outputOf,
  pointLimits,
  safetyCap,
  safetyField,
  safetyLabel,
  safetySettings,
  stressRatio,
  surfaceSafety,
} from "../src/viewer/safety";
import { parseVolumeMesh } from "../src/viewer/section";
import { boxMesh } from "./volumeBox";

const MPa = 1e6;

const SPEC = {
  bodies: [
    { tag: 1, material: "steel" },
    { tag: 2, material: "alu" },
  ],
  materials: [
    {
      id: "steel",
      name: "Steel",
      yieldStrength: { value: 250, unit: "MPa" },
      tensileStrength: { value: 400, unit: "MPa" },
    },
    { id: "alu", name: "Aluminium", yieldStrength: { value: 160, unit: "MPa" }, tensileStrength: null },
  ],
} as unknown as Pick<SimulationSpec, "bodies" | "materials">;

/** Fields of points with the given stresses: von Mises and principal stresses (Pa). */
function fields(points: { vm: number; s: [number, number, number] }[]): ResultFields {
  return {
    vertexCount: points.length,
    fields: new Map([
      ["vonMises", { kind: "pressure", components: 1, values: Float32Array.from(points.map((p) => p.vm)) }],
      ["principalStress", { kind: "pressure", components: 3, values: Float32Array.from(points.flatMap((p) => p.s)) }],
    ]),
  };
}

describe("each theory's stress ratio", () => {
  // A plane state σ1 = 100, σ2 = 0, σ3 = -60 MPa: von Mises sqrt(100² + 100·60 + 60²) = 140 MPa.
  const [s1, s3] = [100 * MPa, -60 * MPa];
  const vm = Math.sqrt(100 ** 2 + 100 * 60 + 60 ** 2) * MPa;
  const S = 200 * MPa;

  it("von Mises is the von Mises stress over the limit", () => {
    expect(stressRatio("vonMises", vm, s1, s3, S, S)).toBeCloseTo(vm / S, 12);
  });

  it("Tresca is σ1 − σ3 over the limit, the maximum shear over half of it", () => {
    expect(stressRatio("tresca", vm, s1, s3, S, S)).toBeCloseTo(160 / 200, 12);
  });

  it("maximum principal stress counts a tension only", () => {
    expect(stressRatio("maxPrincipal", vm, s1, s3, S, S)).toBeCloseTo(0.5, 12);
    expect(stressRatio("maxPrincipal", 50 * MPa, -10 * MPa, -50 * MPa, S, S)).toBe(0);
  });

  it("Mohr-Coulomb adds the tension over the tensile limit and the compression over the compressive", () => {
    expect(stressRatio("mohrCoulomb", vm, s1, s3, S, 600 * MPa)).toBeCloseTo(100 / 200 + 60 / 600, 12);
    // Both tensions: the compressive term is left out; both compressions: the tensile term.
    expect(stressRatio("mohrCoulomb", 0, 100 * MPa, 20 * MPa, S, 600 * MPa)).toBeCloseTo(0.5, 12);
    expect(stressRatio("mohrCoulomb", 0, -20 * MPa, -300 * MPa, S, 600 * MPa)).toBeCloseTo(0.5, 12);
  });
});

describe("the outputs", () => {
  it("are the factor, the margin and the ratio, the first two capped", () => {
    expect(outputOf("factor", 0.5)).toBe(2);
    expect(outputOf("margin", 0.5)).toBe(1);
    expect(outputOf("ratio", 0.5)).toBe(0.5);
    expect(outputOf("factor", 0)).toBe(SAFETY_FACTOR_CAP);
    expect(outputOf("margin", 1e-9)).toBe(SAFETY_FACTOR_CAP - 1);
    expect(outputOf("ratio", 3)).toBe(3);
    expect([safetyCap({ ...DEFAULT_SAFETY }), safetyCap({ ...DEFAULT_SAFETY, output: "margin" }), safetyCap({ ...DEFAULT_SAFETY, output: "ratio" })]).toEqual([15, 14, null]);
  });

  it("names the theory and limit in the legend's title", () => {
    expect(safetyLabel({ theory: "tresca", limit: "ultimate", output: "margin" })).toBe("Safety margin (Tresca (maximum shear), ultimate strength)");
  });
});

describe("the settings", () => {
  it("are the stored safety factor by default", () => {
    expect(isStoredSafety(null)).toBe(true);
    expect(isStoredSafety(DEFAULT_SAFETY)).toBe(true);
    expect(isStoredSafety({ ...DEFAULT_SAFETY, output: "ratio" })).toBe(false);
  });

  it("drop what the tool does not know", () => {
    const odd = { theory: "rankine", limit: "yield", output: "factor", tension: -3 } as never;
    expect(safetySettings(odd)).toEqual({ ...DEFAULT_SAFETY, tension: null, compression: null });
  });
});

describe("the limits", () => {
  it("come from each body's material, in pascals", () => {
    const limits = bodyLimits(SPEC, DEFAULT_SAFETY);
    expect(limits).toEqual(
      new Map([
        [1, { tension: 250 * MPa, compression: 250 * MPa }],
        [2, { tension: 160 * MPa, compression: 160 * MPa }],
      ]),
    );
  });

  it("say which material lacks the limit chosen", () => {
    expect(bodyLimits(SPEC, { ...DEFAULT_SAFETY, limit: "ultimate" })).toBe(
      "Aluminium has no ultimate tensile strength in this run's setup. Choose another limit, or enter it under Materials and run again.",
    );
  });

  it("take a typed limit for every body, and Mohr-Coulomb's compressive one", () => {
    expect(bodyLimits(SPEC, { ...DEFAULT_SAFETY, limit: "custom" })).toBe("Type the limit, a stress above zero.");
    const typed = bodyLimits(SPEC, { theory: "mohrCoulomb", limit: "custom", output: "factor", tension: 50 * MPa, compression: 300 * MPa });
    expect(typed).toEqual(
      new Map([
        [1, { tension: 50 * MPa, compression: 300 * MPa }],
        [2, { tension: 50 * MPa, compression: 300 * MPa }],
      ]),
    );
  });

  it("give a point of two bodies the weaker", () => {
    const limits = bodyLimits(SPEC, DEFAULT_SAFETY) as Map<number, { tension: number; compression: number }>;
    const at = pointLimits(3, (p) => [[1], [1, 2], []][p] ?? [], limits);
    // A point of no body takes the largest limit, so it draws no false hot spot.
    expect([...at.tension]).toEqual([250 * MPa, 160 * MPa, 250 * MPa]);
  });
});

describe("the field", () => {
  const points = fields([
    { vm: 125 * MPa, s: [125 * MPa, 0, 0] },
    { vm: 50 * MPa, s: [0, -10 * MPa, -50 * MPa] },
    { vm: 0, s: [0, 0, 0] },
  ]);
  const limits = { tension: Float64Array.of(250 * MPa, 250 * MPa, 250 * MPa), compression: Float64Array.of(250 * MPa, 250 * MPa, 250 * MPa) };

  it("with the default settings is the stored safety factor's rule: yield over von Mises, at most 15", () => {
    const field = safetyField(points, limits, DEFAULT_SAFETY);
    expect(typeof field).not.toBe("string");
    if (typeof field === "string") return;
    expect([...field.values]).toEqual([2, 5, 15]);
    expect(field.kind).toBe("ratio");
  });

  it("by maximum principal stress leaves a compression at the cap", () => {
    const field = safetyField(points, limits, { theory: "maxPrincipal", limit: "yield", output: "ratio" });
    if (typeof field === "string") throw new Error(field);
    expect([...field.values]).toEqual([0.5, 0, 0]);
  });

  it("needs the principal stresses", () => {
    const old: ResultFields = { vertexCount: 1, fields: new Map([["vonMises", { kind: "pressure", components: 1, values: Float32Array.of(1) }]]) };
    expect(safetyField(old, limits, DEFAULT_SAFETY)).toMatch(/before ClearFEA kept principal stresses/);
  });
});

describe("the tool's field on the surface and at every node", () => {
  // A unit cube of 2 × 2 × 2 cells, body 1 below z = 0.5 and body 2 above, sharing the nodes of
  // the middle plane; every node at 50 MPa von Mises and principal stresses (50, 0, 0) MPa.
  const mesh = parseVolumeMesh(boxMesh(2, 1, true));
  const stress = (components: number, values: number[]) => ({ kind: "pressure", components, values: Float32Array.from(values) });
  const n = mesh.nodeCount;
  const fields = new Map([
    ["vonMises", stress(1, new Array(n).fill(50e6))],
    ["principalStress", stress(3, Array.from({ length: 3 * n }, (_, i) => (i % 3 === 0 ? 50e6 : 0)))],
  ]);
  const limits = new Map([
    [1, { tension: 100e6, compression: 100e6 }],
    [2, { tension: 200e6, compression: 200e6 }],
  ]);

  it("gives a node the weaker limit of the bodies whose elements hold it", () => {
    const field = nodeSafety(mesh, fields, limits, DEFAULT_SAFETY);
    if (typeof field === "string") throw new Error(field);
    for (let node = 0; node < n; node++) {
      const z = mesh.positions[3 * node + 2] ?? 0;
      expect(field.values[node]).toBeCloseTo(z > 0.5 + 1e-9 ? 4 : 2, 6);
    }
  });

  it("gives a surface vertex the weaker limit of its face's bodies", () => {
    const results = { vertexCount: 3, fields: new Map([["vonMises", stress(1, [50e6, 50e6, 50e6])], ["principalStress", stress(3, [50e6, 0, 0, 50e6, 0, 0, 50e6, 0, 0])]]) };
    const faces = [
      { tag: 5, firstVertex: 0, vertexCount: 2 },
      { tag: 6, firstVertex: 2, vertexCount: 1 },
    ];
    const drawn = surfaceSafety(results, faces, (tag) => (tag === 5 ? [1, 2] : [2]), limits, { ...DEFAULT_SAFETY, output: "ratio" });
    if (typeof drawn === "string") throw new Error(drawn);
    expect([...(drawn.fields.get("safetyFactor")?.values ?? [])]).toEqual([0.5, 0.5, 0.25]);
    expect(drawn.fields.get("vonMises")).toBe(results.fields.get("vonMises"));
  });
});
