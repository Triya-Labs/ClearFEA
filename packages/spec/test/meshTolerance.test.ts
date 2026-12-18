// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning where a mesh asks for elements smaller than the model's tolerance (SPEC 3.2; M22.12,
// ADR-329): which sizes the settings ask for, the tolerance of a scaled preparation, the words, and
// its place among the mesh's Warnings before a run.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  askedSizes,
  type CheckTopology,
  type MeshSettings,
  millimetres,
  modelTolerance,
  runChecks,
  type SimulationSpec,
  sizesUnderTolerance,
  toleranceWarning,
  validateSimulationSpec,
} from "../src";

const DIAGONAL = Math.hypot(0.1, 0.04, 0.02);

/** A 100 × 40 × 20 mm block whose file stores a tolerance of `tolerance` metres; edge 7 is 20 mm long, edge 8 100 mm. */
function block(tolerance: number | null, changes?: CheckTopology["changes"]): CheckTopology {
  return {
    bodies: [{ tag: 1 }],
    faces: [{ tag: 2, bodies: [1], area: 0.004, bbox: [0, 0, 0.02, 0.1, 0.04, 0.02] }],
    edges: [
      { tag: 7, length: 0.02 },
      { tag: 8, length: 0.1 },
    ],
    size: DIAGONAL,
    check: { checks: [{ check: "small_edges", value: null, items: [] }, { check: "tolerance", value: tolerance, items: [] }] },
    ...(changes === undefined ? {} : { changes }),
  };
}

const mm = (value: number) => ({ value, unit: "mm" });

/** Fineness 5, Mechanical: the largest element 3.389 mm on the block, its minimum a twentieth of it, 0.1695 mm. */
function settings(change: Partial<MeshSettings> = {}): MeshSettings {
  return { size: null, order: 2, sizing: { preset: "mechanical", fineness: 5 }, ...change };
}

const local = (size: number, name = "Fillets") => ({ id: `local-${name}`, name, scope: "faces" as const, tags: [2], size: mm(size) });

describe("the model's tolerance", () => {
  it("is the tolerance row's value, or nothing where the geometry has no check or the row no value", () => {
    expect(modelTolerance(block(5e-5))).toBe(5e-5);
    expect(modelTolerance(block(null))).toBeNull();
    expect(modelTolerance({ size: 1 })).toBeNull();
    expect(modelTolerance(block(0))).toBeNull();
  });

  it("is scaled with the model by each scale step the preparation records, and by nothing else", () => {
    // The check reads the file as the import did, so the stored value is the file's (remapping-scale.json).
    const scaled = block(5e-5, [
      { step: "scale-1", factor: 0.5 },
      { step: "defeature-2" },
      { step: "scale-3", factor: 4 },
    ]);
    expect(modelTolerance(scaled)).toBeCloseTo(1e-4, 18);
  });
});

describe("the sizes a mesh's settings ask for (prep/sizing.py's global_sizes)", () => {
  it("are the maximum fineness gives and the preset's minimum, worked by hand", () => {
    const [maximum, minimum] = askedSizes(settings(), block(5e-5));
    // 6.6 % at 1 to 1.2 % at 10, evenly on a log scale: 3.0938 % at 5.
    expect(maximum?.size).toBeCloseTo(DIAGONAL * Math.exp(Math.log(0.066) + (4 / 9) * Math.log(0.012 / 0.066)), 15);
    expect(maximum?.size).toBeCloseTo(3.3891e-3, 7);
    expect(maximum?.what).toBe("the largest element fineness 5 gives");
    // A twentieth, by 2^(1 - 2 × 0.5) = 1 at fineness 5, by 1 for Mechanical.
    expect(minimum?.size).toBeCloseTo((maximum?.size ?? 0) / 20, 15);
    expect(minimum?.what).toBe("the Mechanical preset's minimum size");
  });

  it("scale the minimum with fineness and the preset, unless the maximum is entered", () => {
    const fine = askedSizes(settings({ sizing: { preset: "mechanical", fineness: 10 } }), block(5e-5));
    // 1.2 % of the diagonal, 1.3145 mm; its minimum a twentieth by 2^(1 - 2) = 0.5: 0.03286 mm.
    expect(fine[0]?.size).toBeCloseTo(0.012 * DIAGONAL, 15);
    expect(fine[1]?.size).toBeCloseTo(((0.012 * DIAGONAL) / 20) * 0.5, 15);
    const nonlinear = askedSizes(settings({ sizing: { preset: "nonlinear", fineness: 10 } }), block(5e-5));
    expect(nonlinear[1]?.size).toBeCloseTo(((0.012 * DIAGONAL) / 20) * 0.5 * 0.5, 15);
    expect(nonlinear[1]?.what).toBe("the Nonlinear preset's minimum size");
    // An entered maximum has no fineness to scale the minimum with.
    const entered = askedSizes(settings({ size: mm(2), sizing: { preset: "mechanical", fineness: 10 } }), block(5e-5));
    expect(entered.map((s) => [s.what, s.size])).toEqual([
      ["the global size", 0.002],
      ["the Mechanical preset's minimum size", 0.0001],
    ]);
    // The Custom preset's minimum is the one entered.
    const custom = askedSizes(settings({ sizing: { preset: "custom", fineness: 5, minSize: mm(0.04) } }), block(5e-5));
    expect(custom[1]).toEqual({ item: "mesh", what: "the minimum size", size: 0.00004, change: "a larger minimum size" });
  });

  it("are the global size alone, and the local sizes, for a mesh without the sizing set", () => {
    const sizes = askedSizes({ size: mm(10), order: 2, local: [local(0.5)] }, block(5e-5));
    expect(sizes.map((s) => [s.item, s.what, s.size])).toEqual([
      ["mesh", "the global size", 0.01],
      ["local-Fillets", 'the local size "Fillets"', 0.0005],
    ]);
  });

  it("are each complete local size and region, and the shortest element of each edge division", () => {
    const sizes = askedSizes(
      settings({
        local: [local(0.5), { id: "unpicked", name: "Not picked", scope: "edges", tags: [], size: mm(0.01) }, { id: "empty", name: "No size", scope: "faces", tags: [2], size: null }],
        regions: [
          { id: "tip", name: "Tip", shape: "sphere", centre: { x: mm(0), y: mm(0), z: mm(0) }, radius: mm(5), size: mm(0.2) },
          { id: "unsized", name: "Unsized", shape: "sphere", centre: { x: mm(0), y: mm(0), z: mm(0) }, radius: mm(5), size: null },
        ],
        // 500 along each of a 20 mm and a 100 mm edge: 0.04 mm along the first.
        divisions: [
          { id: "rim", name: "Rim", tags: [8, 7], count: 500 },
          { id: "uncounted", name: "No count", tags: [7], count: null },
        ],
      }),
      block(5e-5),
    );
    expect(sizes.slice(2).map((s) => [s.item, s.size, s.edge])).toEqual([
      ["local-Fillets", 0.0005, undefined],
      ["tip", 0.0002, undefined],
      ["rim", 0.00004, 7],
    ]);
  });
});

describe("the sizes under the model's tolerance", () => {
  it("names a local size below a stored tolerance of 0.05 mm", () => {
    const found = sizesUnderTolerance(settings({ local: [local(0.02)] }), block(5e-5));
    expect(found?.tolerance).toBe(5e-5);
    expect(found?.sizes.map((s) => s.what)).toEqual(['the local size "Fillets"']);
  });

  it("finds none where the tolerance is a usual one, where a size equals it, or where none is stored", () => {
    // 1e-7 mm, as the STEP files of this repository store.
    expect(sizesUnderTolerance(settings({ local: [local(0.02)] }), block(1e-10))).toBeNull();
    expect(sizesUnderTolerance(settings({ local: [local(0.05)] }), block(5e-5))).toBeNull();
    expect(sizesUnderTolerance(settings({ local: [local(0.02)] }), block(null))).toBeNull();
    expect(toleranceWarning(settings({ local: [local(0.02)] }), block(1e-10), millimetres)).toBeNull();
  });

  it("compares with the tolerance of the scaled model", () => {
    // Halved: 0.025 mm, above 0.02 and below 0.03.
    const halved = block(5e-5, [{ step: "scale-1", factor: 0.5 }]);
    expect(sizesUnderTolerance(settings({ local: [local(0.02)] }), halved)?.tolerance).toBe(2.5e-5);
    expect(sizesUnderTolerance(settings({ local: [local(0.03)] }), halved)).toBeNull();
  });

  it("names the preset's minimum at a fine setting on a model of a large tolerance", () => {
    // Fineness 10: a minimum of 0.03286 mm, under 0.05 mm; fineness 9 gives 0.04562 mm, under too; 8, 0.06334 mm.
    expect(sizesUnderTolerance(settings({ sizing: { preset: "mechanical", fineness: 10 } }), block(5e-5))?.sizes.map((s) => s.what)).toEqual([
      "the Mechanical preset's minimum size",
    ]);
    expect(sizesUnderTolerance(settings({ sizing: { preset: "mechanical", fineness: 8 } }), block(5e-5))).toBeNull();
  });
});

describe("the Warning's words", () => {
  it("name one size, both values and what to do", () => {
    expect(toleranceWarning(settings({ local: [local(0.02)] }), block(5e-5), millimetres)).toBe(
      'The local size "Fillets", 0.02 mm, is smaller than the model\'s tolerance of 0.05 mm, the largest the model stores. ' +
        "An element smaller than the tolerance may not mesh the face it lies on, so the mesh can fail there or not follow the face. " +
        "Use 0.05 mm or more (a larger local size), or drop the small edges and faces it is meant for with the healing options " +
        "Fix small edges and Fix small faces (Check geometry, Re-import with options).",
    );
  });

  it("name each size of several, the edge an edge division's is along, and each change once", () => {
    const text = toleranceWarning(
      settings({
        sizing: { preset: "mechanical", fineness: 10 },
        local: [local(0.02), local(0.01, "Holes")],
        divisions: [{ id: "rim", name: "Rim", tags: [7], count: 1000 }],
      }),
      block(5e-5),
      millimetres,
    );
    expect(text).toBe(
      "4 sizes this mesh asks for are smaller than the model's tolerance of 0.05 mm, the largest the model stores: " +
        "the Mechanical preset's minimum size, 0.03286 mm; the local size \"Fillets\", 0.02 mm; the local size \"Holes\", 0.01 mm; " +
        'and the element length of the edge divisions "Rim", 0.02 mm along edge 7. ' +
        "An element smaller than the tolerance may not mesh the face it lies on, so the mesh can fail there or not follow the face. " +
        "Use 0.05 mm or more for each (a lower fineness, or the Custom preset with a larger minimum size; a larger local size; fewer divisions), " +
        "or drop the small edges and faces they are meant for with the healing options Fix small edges and Fix small faces (Check geometry, Re-import with options).",
    );
  });

  it("name five sizes and count the rest", () => {
    const sizes = [1, 2, 3, 4, 5, 6, 7].map((k) => local(0.001 * k, `L${k}`));
    const text = toleranceWarning(settings({ local: sizes }), block(5e-5), millimetres) ?? "";
    expect(text).toContain('7 sizes this mesh asks for are smaller than the model\'s tolerance of 0.05 mm, the largest the model stores: the local size "L1", 0.001 mm;');
    expect(text).toContain('the local size "L5", 0.005 mm; and 2 more. ');
    expect(text).not.toContain('"L6"');
  });
});

describe("among the mesh's Warnings before a run (ADR-310)", () => {
  function spec(mesh: MeshSettings): SimulationSpec {
    const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    return { ...checked.value, mesh };
  }

  it("is a Warning of the mesh a run would use, with the mesh's id, and none without a mesh", () => {
    const s = spec(settings({ local: [local(0.02)] }));
    const checks = runChecks({ spec: s, topology: block(5e-5), held: null, mesh: { id: "mesh-1", quality: null } });
    const tolerance = checks.filter((c) => c.id === "mesh-1:tolerance");
    expect(tolerance).toEqual([{ item: "mesh", id: "mesh-1:tolerance", severity: "warning", message: toleranceWarning(s.mesh, block(5e-5), millimetres) }]);
    expect(runChecks({ spec: s, topology: block(5e-5), held: null, mesh: null }).some((c) => c.id.endsWith(":tolerance"))).toBe(false);
    expect(runChecks({ spec: s, topology: block(1e-10), held: null, mesh: { id: "mesh-1", quality: null } }).some((c) => c.id.endsWith(":tolerance"))).toBe(false);
  });

  it("writes its lengths in the unit it is given", () => {
    const s = spec(settings({ local: [local(0.02)] }));
    const inches = (metres: number) => `${Number((metres / 0.0254).toPrecision(4))} in`;
    const [warning] = runChecks({ spec: s, topology: block(5e-5), held: null, mesh: { id: "m", quality: null }, length: inches }).filter((c) => c.id === "m:tolerance");
    expect(warning?.message).toContain('The local size "Fillets", 0.0007874 in, is smaller than the model\'s tolerance of 0.001969 in,');
  });
});
