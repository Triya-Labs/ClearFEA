// SPDX-License-Identifier: AGPL-3.0-or-later
// Saved selections (SPEC 3.3, 3.1; M20.10d, ADR-231): an item scoped by one holds its tags, the
// CAD file's NS_ names become imported ones, and deleting one changes no load.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  cadSelections,
  checkSimulationSpec,
  emptySimulationSpec,
  nextSelectionId,
  type Load,
  type SavedSelection,
  type SimulationSpec,
  scopingOf,
  selectionProblems,
  selectionUsers,
  specReferences,
  type Support,
  validateSimulationSpec,
  withCadSelections,
  withoutSelection,
  withSelections,
} from "../src";

const TOPOLOGY = {
  bodies: [{ tag: 1 }],
  faces: [{ tag: 1 }, { tag: 2 }, { tag: 3 }, { tag: 4 }, { tag: 5 }],
  edges: [{ tag: 7 }, { tag: 8 }],
};

const bolts: SavedSelection = { id: "selection-1", name: "Bolt holes", entity: "faces", tags: [5, 3], origin: "manual" };
const tips: SavedSelection = { id: "selection-2", name: "tips", entity: "edges", tags: [8], origin: "imported" };

function spec(): SimulationSpec {
  const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return {
    ...checked.value,
    selections: [bolts, tips],
    supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
    loads: [{ id: "pressure-1", type: "pressure", name: "Pressure 1", selection: "selection-1", faces: [], magnitude: { value: 1, unit: "MPa" } }],
    mesh: {
      size: { value: 5, unit: "mm" },
      local: [{ id: "local-1", name: "Edges", scope: "edges", selection: "selection-2", tags: [7], size: { value: 1, unit: "mm" } }],
    },
  } as SimulationSpec;
}

describe("a load scoped by a saved selection", () => {
  it("is valid against the schema", () => {
    expect(validateSimulationSpec(spec()).ok).toBe(true);
  });

  it("holds the selection's tags, in order, as its own faces, so the deck reads them as before", () => {
    const scoped = withSelections(spec());
    expect(scoped.loads[0]).toMatchObject({ selection: "selection-1", faces: [3, 5] });
    expect(scoped.mesh.local?.[0]).toMatchObject({ selection: "selection-2", tags: [8] });
    // An item picked in the viewer is left alone.
    expect(scoped.supports[0]).toEqual(spec().supports[0]);
    expect(checkSimulationSpec(scoped, TOPOLOGY)).toEqual([]);
  });

  it("follows its selection when the selection changes", () => {
    const changed = { ...spec(), selections: [{ ...bolts, tags: [2] }, tips] };
    expect(withSelections(changed).loads[0]).toMatchObject({ faces: [2] });
  });

  it("names its selection and lists among its users", () => {
    const scoped = withSelections(spec());
    expect(scopingOf(scoped, scoped.loads[0] as Load)?.name).toBe("Bolt holes");
    expect(scopingOf(scoped, scoped.supports[0] as Support)).toBeNull();
    expect(selectionUsers(scoped, "selection-1").map((item) => item.id)).toEqual(["pressure-1"]);
    expect(selectionUsers(scoped, "selection-2").map((item) => item.id)).toEqual(["local-1"]);
  });

  it("keeps the tags it held when its selection is deleted, and is picked in the viewer from then on", () => {
    const left = withoutSelection(withSelections(spec()), "selection-1");
    expect(left.selections?.map((s) => s.id)).toEqual(["selection-2"]);
    expect(left.loads[0]).toEqual({ id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [3, 5], magnitude: { value: 1, unit: "MPa" } });
    expect(checkSimulationSpec(left, TOPOLOGY)).toEqual([]);
  });

  it("is refused when it names a selection the setup lacks or one of what it does not take", () => {
    const missing = { ...spec(), selections: [tips] };
    expect(checkSimulationSpec(missing, TOPOLOGY).join(" ")).toMatch(/scoped by saved selection "selection-1", which the setup does not have/);
    const wrong = { ...spec(), loads: [{ ...spec().loads[0], selection: "selection-2" }] } as SimulationSpec;
    expect(selectionProblems(wrong).map((p) => p.message)).toEqual([
      '"Pressure 1" is scoped by saved selection "tips", which holds edges: "Pressure 1" takes faces.',
    ]);
    // A wrong one is left as it is by withSelections: the check says what is wrong.
    expect(withSelections(wrong).loads[0]).toEqual(wrong.loads[0]);
  });

  it("puts the selection's tags among the setup's references, so they are fingerprinted", () => {
    const refs = specReferences({ ...spec(), selections: [bolts, tips, { id: "selection-3", name: "B", entity: "bodies", tags: [2], origin: "manual" }] });
    expect(refs.faces).toEqual(expect.arrayContaining([3, 5]));
    expect(refs.edges).toEqual(expect.arrayContaining([8]));
    expect(refs.bodies).toEqual(expect.arrayContaining([2]));
  });
});

describe("a saved selection's own checks", () => {
  it("refuses a tag listed twice, one the geometry lacks, and edges on a geometry without them", () => {
    const own = { ...spec(), selections: [{ ...bolts, tags: [3, 3, 9] }, tips] };
    expect(selectionProblems(own, TOPOLOGY).map((p) => p.message)).toEqual([
      'Saved selection "Bolt holes" lists face 3 more than once.',
      'Saved selection "Bolt holes" holds face 9, which the geometry does not have.',
    ]);
    const old = { bodies: TOPOLOGY.bodies, faces: TOPOLOGY.faces };
    expect(selectionProblems(spec(), old).map((p) => p.item)).toEqual(["selection-2"]);
  });

  it("gives a new one an id free among every id of the setup", () => {
    expect(nextSelectionId(spec())).toBe("selection-3");
    expect(nextSelectionId({ ...spec(), selections: [] })).toBe("selection-1");
  });

  it("refuses two selections with one id", () => {
    const twice = { ...spec(), selections: [bolts, { ...tips, id: "selection-1" }] };
    expect(checkSimulationSpec(twice).join(" ")).toMatch(/selection-1/);
  });
});

describe("NS_ names of the CAD file (SPEC 3.1)", () => {
  const named = {
    ...TOPOLOGY,
    bodies: [{ tag: 1 }, { tag: 2 }],
    namedSelections: [
      { name: "fixed", entity: "faces" as const, tags: [4, 1] as [number, ...number[]] },
      { name: "pin", entity: "bodies" as const, tags: [2] as [number, ...number[]] },
    ],
  };

  it("become imported saved selections of a new simulation", () => {
    const empty = emptySimulationSpec("g1", named);
    expect(empty.selections).toEqual([
      { id: "selection-1", name: "fixed", entity: "faces", tags: [1, 4], origin: "imported" },
      { id: "selection-2", name: "pin", entity: "bodies", tags: [2], origin: "imported" },
    ]);
    expect(validateSimulationSpec(empty).ok).toBe(true);
    expect(checkSimulationSpec(empty, named)).toEqual([]);
  });

  it("give none when the file names none, and the setup has no selections field", () => {
    expect(emptySimulationSpec("g1", TOPOLOGY).selections).toBeUndefined();
  });

  it("are added again only where the setup lacks one of that name and entity", () => {
    const empty = emptySimulationSpec("g1", named);
    expect(cadSelections(empty, named)).toEqual([]);
    const renamed = { ...empty, selections: [empty.selections?.[1] as SavedSelection] };
    const { spec: again, added } = withCadSelections(renamed, named);
    expect(added).toEqual([{ id: "selection-1", name: "fixed", entity: "faces", tags: [1, 4], origin: "imported" }]);
    expect(again.selections?.map((s) => s.name)).toEqual(["pin", "fixed"]);
  });

  it("are added once when a name is longer than a saved selection's 100 characters", () => {
    const long = "x".repeat(130);
    const topology = { ...named, namedSelections: [{ name: long, entity: "faces" as const, tags: [1] as [number, ...number[]] }] };
    const first = withCadSelections(emptySimulationSpec("g1", TOPOLOGY), topology);
    expect(first.added.map((s) => s.name)).toEqual([long.slice(0, 100)]);
    expect(withCadSelections(first.spec, topology).added).toHaveLength(0);
  });
});
