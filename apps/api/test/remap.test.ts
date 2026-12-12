// SPDX-License-Identifier: AGPL-3.0-or-later
// The setup re-mapped onto a new preparation keeps each assignment's total, or asks (SPEC 3.4
// rule 3; M20.3d, ADR-228): a load named on part of what was joined into one face would cover the
// whole face, and a force that loses part of what it was on would put its whole total on the rest.
// Both are ambiguous items, never moved without a click. The plate case is the fixture of SPEC
// 19.5 (packages/spec/fixtures/remapping-plate.json): its split taken back joins the top pieces 5
// (50 x 100 mm) and 10 (150 x 100 mm) into face 6 (200 x 100 mm) again.
import type { PreparationMapping, SimulationSpec, Topology } from "@clearfea/spec";
import plateCase from "@clearfea/spec/fixtures/remapping-plate.json";
import { describe, expect, it } from "vitest";
import { choiceProblem, remap } from "../src/remap";

const PLATE = plateCase as unknown as { import: Topology; split: Topology; "merge-mapping": PreparationMapping };

function setup(bodies: number[], loads: unknown[], supports: unknown[] = []): SimulationSpec {
  return {
    version: 1,
    analysis: "linear_static",
    geometryId: "00000000-0000-4000-8000-000000000001",
    bodies: bodies.map((tag) => ({ tag, material: "steel" })),
    materials: [
      { id: "steel", name: "Steel", model: "isotropic_elastic", youngsModulus: { value: 200, unit: "GPa" }, poissonsRatio: 0.3 },
    ],
    supports,
    loads,
    mesh: { size: { value: 5, unit: "mm" } },
  } as unknown as SimulationSpec;
}

const facesOf = (spec: SimulationSpec, id: string) => (spec.loads.find((l) => l.id === id) as { faces: number[] }).faces;
const area = (topology: Topology, tags: number[]) => tags.reduce((sum, t) => sum + (topology.faces.find((f) => f.tag === t)?.area ?? 0), 0);

describe("a face joined with others", () => {
  const pressure = (faces: number[]) => [{ id: "p", type: "pressure", name: "Pressure", faces, magnitude: { value: 1, unit: "MPa" } }];

  it("is ambiguous when the assignment does not name every face joined: the whole face would carry 4 times the force", () => {
    const { items, spec } = remap(setup([1, 2], pressure([5])), PLATE["merge-mapping"], PLATE.import);
    const [item] = items.filter((i) => i.kind === "load");
    expect(item).toMatchObject({ key: "load:p:face:5", status: "ambiguous", by: null, tags: [], candidates: [6] });
    expect(item?.note).toContain("face 10");
    // Not chosen, it is left out; chosen, it is put on the joined face, by the user's click.
    expect(facesOf(spec, "p")).toEqual([]);
    expect(choiceProblem(items, new Map())).toContain("load:p:face:5");
    const chosen = remap(setup([1, 2], pressure([5])), PLATE["merge-mapping"], PLATE.import, new Map([["load:p:face:5", 6]]));
    expect(facesOf(chosen.spec, "p")).toEqual([6]);
    expect(area(PLATE.import, [6]) / area(PLATE.split, [5])).toBeCloseTo(4, 9);
  });

  it("is matched when the assignment names every face joined: it covers the same area", () => {
    const { items, spec } = remap(setup([1, 2], pressure([5, 10])), PLATE["merge-mapping"], PLATE.import);
    expect(items.filter((i) => i.kind === "load").map((i) => [i.status, i.by, i.tags])).toEqual([
      ["matched", "merged", [6]],
      ["matched", "merged", [6]],
    ]);
    expect(facesOf(spec, "p")).toEqual([6]);
    expect(area(PLATE.import, [6])).toBeCloseTo(area(PLATE.split, [5, 10]), 12);
  });
});

describe("an assignment that loses part of what it was on", () => {
  // Two blocks; block 2 and its top face 12 are suppressed in the new preparation, block 1 and its
  // top face 6 stay where they were.
  const mapping: PreparationMapping = {
    version: 1,
    fromPreparationId: "00000000-0000-4000-8000-000000000002",
    bodies: [
      { tag: 1, status: "matched", by: "tag", tags: [1], candidates: [] },
      { tag: 2, status: "unmatched", by: null, tags: [], candidates: [] },
    ],
    faces: [
      { tag: 6, status: "matched", by: "tag", tags: [6], candidates: [] },
      { tag: 11, status: "matched", by: "tag", tags: [11], candidates: [] },
      { tag: 12, status: "unmatched", by: null, tags: [], candidates: [] },
    ],
    edges: [],
  };
  const topology = { bodies: [{ tag: 1, volume: 1e-4, faces: [6, 11] }], faces: [6, 11].map((tag) => ({ tag, area: 1e-3, bodies: [1] })), edges: [] } as unknown as Topology;
  const force = [{ id: "f", type: "force", name: "Force on both tops", faces: [6, 12], x: null, y: null, z: { value: -1000, unit: "N" } }];

  it("asks before the rest carries its whole total: each lost reference is ambiguous with nothing to choose", () => {
    const { items, spec } = remap(setup([1, 2], force), mapping, topology);
    const lost = items.find((i) => i.key === "load:f:face:12");
    expect(lost).toMatchObject({ status: "ambiguous", candidates: [], tags: [] });
    expect(lost?.note).toContain("Face 12 is not in the new preparation");
    expect(items.find((i) => i.key === "load:f:face:6")).toMatchObject({ status: "matched", tags: [6] });
    // Accepting needs the click: leaving it out (null) is the only answer, and a tag is refused.
    expect(choiceProblem(items, new Map())).toContain("load:f:face:12");
    expect(choiceProblem(items, new Map([["load:f:face:12", 6]]))).toContain("not one of");
    expect(choiceProblem(items, new Map([["load:f:face:12", null]]))).toBeNull();
    expect(facesOf(spec, "f")).toEqual([6]);
  });

  it("is left without its references when it keeps none of them: missing input", () => {
    const { items, spec } = remap(setup([1, 2], [{ ...force[0], faces: [12] }]), mapping, topology);
    expect(items.find((i) => i.key === "load:f:face:12")).toMatchObject({ status: "unmatched" });
    expect(choiceProblem(items, new Map())).toBeNull();
    expect(facesOf(spec, "f")).toEqual([]);
  });

  it("says of a saved selection that what it scopes would cover the rest of it, not that it carried a load (M20.10b)", () => {
    const tops = { id: "selection-1", name: "Tops", entity: "faces", tags: [6, 12], origin: "manual" };
    const { items } = remap({ ...setup([1, 2], []), selections: [tops] } as unknown as SimulationSpec, mapping, topology);
    const lost = items.find((i) => i.key === "selection:selection-1:face:12");
    expect(lost).toMatchObject({ status: "ambiguous", candidates: [] });
    expect(lost?.note).toContain("the rest of this selection keeps its faces: what it scopes would cover the rest only");
    expect(lost?.note).not.toContain("carried");
  });

  it("holds for a body's own reference too: the suppressed body is unmatched, not a choice", () => {
    const { items } = remap(setup([1, 2], []), mapping, topology);
    expect(items.find((i) => i.key === "body:2")).toMatchObject({ status: "unmatched" });
  });
});

describe("a saved selection (M20.10d, ADR-231)", () => {
  const ends = { id: "selection-1", name: "Tops", entity: "faces", tags: [5, 10], origin: "manual" };
  const scopedPressure = [{ id: "p", type: "pressure", name: "Pressure", selection: "selection-1", faces: [5, 10], magnitude: { value: 1, unit: "MPa" } }];

  it("is an item of the report under an assignment's rules, and the load it scopes follows it without an item of its own", () => {
    const { items, spec } = remap({ ...setup([1, 2], scopedPressure), selections: [ends] } as unknown as SimulationSpec, PLATE["merge-mapping"], PLATE.import);
    expect(items.filter((i) => i.kind === "selection").map((i) => [i.key, i.status, i.tags])).toEqual([
      ["selection:selection-1:face:5", "matched", [6]],
      ["selection:selection-1:face:10", "matched", [6]],
    ]);
    expect(items.filter((i) => i.kind === "load")).toEqual([]);
    expect(spec.selections?.[0]).toMatchObject({ id: "selection-1", tags: [6] });
    expect(spec.loads[0]).toMatchObject({ selection: "selection-1", faces: [6] });
  });

  it("asks when it held only part of a joined face, and the load it scopes waits on the same click", () => {
    const part = { ...ends, tags: [5] };
    const load = [{ ...scopedPressure[0], faces: [5] }];
    const { items, spec } = remap({ ...setup([1, 2], load), selections: [part] } as unknown as SimulationSpec, PLATE["merge-mapping"], PLATE.import);
    expect(items.map((i) => i.key).filter((k) => k.startsWith("selection") || k.startsWith("load"))).toEqual(["selection:selection-1:face:5"]);
    expect(items.find((i) => i.kind === "selection")).toMatchObject({ status: "ambiguous", candidates: [6] });
    expect(facesOf(spec, "p")).toEqual([]);
    const chosen = remap({ ...setup([1, 2], load), selections: [part] } as unknown as SimulationSpec, PLATE["merge-mapping"], PLATE.import, new Map([["selection:selection-1:face:5", 6]]));
    expect(facesOf(chosen.spec, "p")).toEqual([6]);
  });
});

// A method per body follows its bodies (M20.10f, ADR-237; the condition M20.8a left): a body tag
// that names another body in the new preparation must never move the choice there.
describe("a method per body", () => {
  const preparation = "00000000-0000-4000-8000-000000000003";
  // Body 1 became body 2 and body 2 became body 1 (the new preparation numbers them the other way
  // round); body 3 was cut into bodies 3 and 4; body 4 was suppressed. Face 7 (body 1's end) is face 17.
  const mapping: PreparationMapping = {
    version: 1,
    fromPreparationId: preparation,
    bodies: [
      { tag: 1, status: "matched", by: "fingerprint", tags: [2], candidates: [] },
      { tag: 2, status: "matched", by: "fingerprint", tags: [1], candidates: [] },
      { tag: 3, status: "matched", by: "pieces", tags: [3, 4], candidates: [] },
      { tag: 4, status: "unmatched", by: null, tags: [], candidates: [] },
    ],
    faces: [
      { tag: 7, status: "matched", by: "fingerprint", tags: [17], candidates: [] },
      { tag: 8, status: "matched", by: "pieces", tags: [18, 19], candidates: [] },
    ],
    edges: [],
  };
  const topology = {
    bodies: [1, 2, 3, 4].map((tag) => ({ tag, volume: 1e-4, faces: [] })),
    faces: [17, 18, 19].map((tag) => ({ tag, area: 1e-3, bodies: [2] })),
    edges: [],
  } as unknown as Topology;
  const withMethods = (bodyMethods: unknown[]) =>
    ({ ...setup([1, 2, 3, 4], []), mesh: { size: { value: 5, unit: "mm" }, bodyMethods } }) as unknown as SimulationSpec;

  it("goes to the bodies the matcher found, not to the bodies with the old numbers", () => {
    const { spec } = remap(
      withMethods([
        { id: "m1", name: "Swept", tags: [1], method: "swept", source: 7, target: null },
        { id: "m2", name: "Tetrahedra", tags: [2], method: "tetrahedra" },
      ]),
      mapping,
      topology,
    );
    expect(spec.mesh.bodyMethods).toEqual([
      { id: "m1", name: "Swept", tags: [2], method: "swept", source: 17, target: null },
      { id: "m2", name: "Tetrahedra", tags: [1], method: "tetrahedra" },
    ]);
  });

  it("holds on every piece of a body cut in two, and leaves out a body that is gone", () => {
    const { spec } = remap(withMethods([{ id: "m", name: "Pieces", tags: [3, 4], method: "tetrahedra" }]), mapping, topology);
    expect(spec.mesh.bodyMethods?.[0]?.tags).toEqual([3, 4]);
    const gone = remap(withMethods([{ id: "m", name: "Gone", tags: [4], method: "swept" }]), mapping, topology);
    expect(gone.spec.mesh.bodyMethods?.[0]?.tags).toEqual([]);
  });

  it("gives a picked end back to the sweep analysis when it no longer names one face of one body", () => {
    const cut = remap(withMethods([{ id: "m", name: "Cut", tags: [3], method: "swept", source: 7, target: null }]), mapping, topology);
    expect(cut.spec.mesh.bodyMethods?.[0]).toMatchObject({ tags: [3, 4], source: null });
    const split = remap(withMethods([{ id: "m", name: "Split end", tags: [1], method: "swept", source: 8 }]), mapping, topology);
    expect(split.spec.mesh.bodyMethods?.[0]).toMatchObject({ tags: [2], source: null });
  });
});
