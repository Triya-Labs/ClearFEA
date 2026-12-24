// SPDX-License-Identifier: AGPL-3.0-or-later
// Split by plane, Imprint and Suppress body (M20.10c; SPEC 3.3, 3.8 rules 2 to 4, 13.3, 13.6), and
// since M20.14 Split by plane's faces and Scale (SPEC 3.3, 3.1's Scale from the units line): the
// step each panel builds on the preparation the viewer draws, the refusals said before a job is
// queued, each panel's preview and apply through M20.3c's routes, the plane the viewer is given,
// and a suppressed body's row with the suppressed mark, which no mesh or run holds.

import { emptySimulationSpec, type PreparationView, type SimulationSpec, type BoundingBox, type PrepRecipe, type RecipeTarget, type Topology, type TopologyBody, type TopologyFace } from "@clearfea/spec";
import { helpText, rowValue } from "./rows";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import { placeOf } from "../src/commands/workspaces";
import {
  bodyBox,
  canPrepare,
  faceSplitProblem,
  faceSplitStep,
  IMPRINT_TOLERANCE,
  fixInterferencesProblem,
  fixInterferencesStep,
  imprintProblem,
  imprintStep,
  NO_FINGERPRINTS,
  nextStepId,
  planeCrosses,
  planeOf,
  preparationWithSteps,
  recipeWith,
  recipeWithout,
  SCALE_LIMIT,
  scaledBy,
  scaleProblem,
  scaleStep,
  splitProblem,
  splitStep,
  suppressedBodies,
  suppressedLabel,
  suppressedItem,
  suppressedOf,
  type SuppressedBody,
  suppressProblem,
  suppressStep,
  carriedAcrossScale,
  lengthText,
  unitFactor,
} from "../src/geometry/prepSteps";
import { FixInterferencesPanel, ImprintPanel, LeaveLooseFacesPanel, ScalePanel, SplitPanel, SuppressedBodyPanel, SuppressPanel } from "../src/geometry/StepPanels";
import { toSi } from "../src/units/convert";
import { SimulationTree } from "../src/layout/SimulationTree";
import { SUPPRESSED_NOTE } from "../src/setup/spec";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Two blocks side by side, touching over x = 100 mm: a 100 × 50 × 10 mm plate (body 1, faces 1 to
// 6) and a 40 × 50 × 10 mm block (body 2, faces 7 to 12). Metres, as topology.json holds them.
const PLATE: BoundingBox = [0, 0, 0, 0.1, 0.05, 0.01];
const BLOCK: BoundingBox = [0.1, 0, 0, 0.14, 0.05, 0.01];
const face = (tag: number, body: number, bbox: BoundingBox): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 1e-4,
  centroid: [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2],
  bbox,
  bodies: [body],
});
const facesOf = (first: number, body: number, box: BoundingBox) => [0, 1, 2, 3, 4, 5].map((k) => face(first + k, body, box));

function topology(over: Partial<Topology> = {}): Topology {
  return {
    version: 1,
    size: Math.hypot(0.14, 0.05, 0.01),
    bbox: [0, 0, 0, 0.14, 0.05, 0.01],
    unit: { declared: null, detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    software: { gmsh: "4.13.1", occt: "7.8.1" },
    bodies: [
      {
        tag: 1,
        name: "plate",
        volume: 5e-5,
        faces: [1, 2, 3, 4, 5, 6],
        fingerprint: { centre: [0.05, 0.025, 0.005], size: 5e-5, type: "solid", neighbours: [2] },
      },
      {
        tag: 2,
        name: "block",
        volume: 2e-5,
        faces: [7, 8, 9, 10, 11, 12],
        fingerprint: { centre: [0.12, 0.025, 0.005], size: 2e-5, type: "solid", neighbours: [1] },
      },
    ],
    faces: [...facesOf(1, 1, PLATE), ...facesOf(7, 2, BLOCK)],
    edges: [],
    ...over,
  };
}

const PLATE_BODY = topology().bodies[0] as TopologyBody;
const PLATE_TARGET: RecipeTarget = { tag: 1, fingerprint: { centre: [0.05, 0.025, 0.005], size: 5e-5, type: "solid" } };
const BLOCK_TARGET: RecipeTarget = { tag: 2, fingerprint: { centre: [0.12, 0.025, 0.005], size: 2e-5, type: "solid" } };

function preparation(id: string, number: number, recipe: PrepRecipe | null, current = false): PreparationView {
  return {
    id,
    geometryId: "g1",
    number,
    recipe,
    jobId: `j-${id}`,
    current,
    bodyCount: 2,
    faceCount: 12,
    size: 0.15,
    bbox: [0, 0, 0, 0.14, 0.05, 0.01],
    createdAt: "2026-12-12T10:00:00.000Z",
  };
}

const FIRST = preparation("p1", 1, null, true);
const label = (tag: number) => (tag === 1 ? "plate" : `body ${tag}`);

describe("the step a panel adds (SPEC 3.8 rules 2 and 3)", () => {
  it("is added last to the recipe of the preparation it is chosen on, with an id of its own", () => {
    const suppress = { kind: "suppress_body" as const, bodies: [BLOCK_TARGET] as [RecipeTarget] };
    expect(recipeWith(FIRST, suppress)).toEqual({ version: 1, steps: [{ id: "suppress-body-1", ...suppress }] });
    const healed = preparation("p2", 2, { version: 1, steps: [{ id: "import-healing", kind: "heal", fixDegenerated: true, fixSmallEdges: false, fixSmallFaces: false, sewFaces: false, makeSolids: false }, { id: "suppress-body-1", ...suppress }] });
    const next = recipeWith(healed, { kind: "imprint", bodies: [], tolerance: IMPRINT_TOLERANCE });
    expect(next.steps.map((s) => s.id)).toEqual(["import-healing", "suppress-body-1", "imprint-1"]);
    expect(nextStepId(next.steps, "suppress_body")).toBe("suppress-body-2");
  });

  it("names its bodies by fingerprint in metres, with the tag as a hint", () => {
    const step = suppressStep([2], topology());
    expect(step).toEqual({ kind: "suppress_body", bodies: [BLOCK_TARGET] });
  });

  it("is refused on a geometry imported before the engine, which has no fingerprints", () => {
    const old = topology({ bodies: topology().bodies.map(({ fingerprint: _, ...body }) => body) });
    expect(canPrepare(old)).toBe(false);
    expect(suppressProblem([2], old)).toBe(NO_FINGERPRINTS);
    expect(imprintProblem([], IMPRINT_TOLERANCE, old)).toBe(NO_FINGERPRINTS);
    expect(splitProblem({ body: 1, point: [0.05, 0, 0], normal: [1, 0, 0], keep: "both" }, old, label)).toBe(NO_FINGERPRINTS);
    expect(suppressStep([2], old)).toBeNull();
  });
});

describe("Split by plane (SPEC 3.3: position and normal, keep one or both sides)", () => {
  const choice = { body: 1, point: [0.05, 0.025, 0.005], normal: [1, 0, 0], keep: "both" as const };

  it("cuts the body's box only where the plane leaves some of it on each side", () => {
    const box = bodyBox(topology(), PLATE_BODY);
    expect(box).toEqual(PLATE);
    expect(planeCrosses(PLATE, [0.05, 0, 0], [1, 0, 0])).toBe(true);
    // On the plate's end face, and past it: nothing on one side.
    expect(planeCrosses(PLATE, [0.1, 0, 0], [1, 0, 0])).toBe(false);
    expect(planeCrosses(PLATE, [0.12, 0, 0], [1, 0, 0])).toBe(false);
    // A sloping plane through a corner region still cuts: x + y = 0.02 m.
    expect(planeCrosses(PLATE, [0.01, 0.01, 0], [1, 1, 0])).toBe(true);
  });

  it("says what is missing or wrong before anything is queued", () => {
    const t = topology();
    expect(splitProblem({ ...choice, body: null }, t, label)).toBe("Choose the body to split.");
    expect(splitProblem({ ...choice, point: [0.05, null, 0.005] }, t, label)).toBe("Enter the plane's position: x, y and z.");
    expect(splitProblem({ ...choice, normal: [0, 0, 0] }, t, label)).toMatch(/^Enter a normal that is not zero/);
    expect(splitProblem({ ...choice, point: [0.12, 0.025, 0.005] }, t, label)).toBe(
      "The plane does not cut plate: move its position inside the body.",
    );
    expect(splitProblem(choice, t, label)).toBeNull();
  });

  it("makes the split step with the plane in metres and the side kept", () => {
    expect(splitStep({ ...choice, keep: "positive" }, topology())).toEqual({
      kind: "split",
      body: PLATE_TARGET,
      point: [0.05, 0.025, 0.005],
      normal: [1, 0, 0],
      keep: "positive",
    });
    expect(splitStep({ ...choice, normal: [0, 0, 0] }, topology())).toBeNull();
  });

  it("gives the viewer the plane's unit normal and its distance from the origin", () => {
    expect(planeOf([0.05, 0.025, 0.005], [2, 0, 0])).toEqual({ normal: [1, 0, 0], offset: 0.05 });
    const sloped = planeOf([0.01, 0.01, 0], [1, 1, 0]);
    expect(sloped?.normal[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(sloped?.offset).toBeCloseTo(0.02 * Math.SQRT1_2, 12);
    expect(planeOf([0, 0, 0], [0, 0, 0])).toBeNull();
  });
});

// Face 5 is the plate's top (z = 10 mm), face 11 the block's.
const TOP: BoundingBox = [0, 0, 0.01, 0.1, 0.05, 0.01];
const withTops = (over: Partial<Topology> = {}): Topology => {
  const t = topology(over);
  const faces = t.faces.map((f): TopologyFace =>
    f.tag === 5 ? { ...f, bbox: TOP, fingerprint: { centre: [0.05, 0.025, 0.01], size: 5e-3, type: "Plane", neighbours: [1, 2, 3, 4] } } : f,
  );
  return { ...t, faces };
};
const TOP_TARGET: RecipeTarget = { tag: 5, fingerprint: { centre: [0.05, 0.025, 0.01], size: 5e-3, type: "Plane" } };

describe("Split by plane's faces (SPEC 3.3 face split for load patches; M20.14)", () => {
  const choice = { faces: [5], point: [0.03, 0.025, 0.01], normal: [1, 0, 0] };

  it("says what is missing or wrong before anything is queued, as the worker refuses it", () => {
    const t = withTops();
    expect(faceSplitProblem({ ...choice, faces: [] }, t, label)).toMatch(/^Select the faces to split in the viewer/);
    // A face without a fingerprint cannot be named.
    expect(faceSplitProblem({ ...choice, faces: [6] }, t, label)).toBe(NO_FINGERPRINTS);
    expect(faceSplitProblem({ ...choice, point: [0.03, null, 0.01] }, t, label)).toBe("Enter the plane's position: x, y and z.");
    expect(faceSplitProblem({ ...choice, normal: [0, 0, 0] }, t, label)).toMatch(/^Enter a normal that is not zero/);
    // Past the face, along its edge, and in its own plane: nothing on one side.
    for (const plane of [
      { point: [0.12, 0, 0], normal: [1, 0, 0] },
      { point: [0.1, 0, 0], normal: [1, 0, 0] },
      { point: [0, 0, 0.01], normal: [0, 0, 1] },
    ]) {
      expect(faceSplitProblem({ ...choice, ...plane }, t, label)).toBe(
        "The plane does not cut Face 5 in two: move it so that it passes through the face, not along its edge or in its plane, or leave the face out.",
      );
    }
    expect(faceSplitProblem(choice, t, label)).toBeNull();
  });

  it("refuses a face of two bodies or of a body that shares faces (an earlier share-topology step)", () => {
    const shared = withTops();
    const sharing = { ...shared, faces: shared.faces.map((f) => (f.tag === 2 ? { ...f, bodies: [1, 2] } : f)) };
    expect(faceSplitProblem(choice, sharing, label)).toMatch(/^plate shares a face with body 2 \(share topology, an earlier step\), and splitting its faces would divide/);
    const both = { ...sharing, faces: sharing.faces.map((f) => (f.tag === 5 ? { ...f, bodies: [1, 2] } : f)) };
    expect(faceSplitProblem(choice, both, label)).toMatch(/^Face 5 is a face of plate and body 2 \(share topology, an earlier step\)/);
  });

  it("makes the face split step with the faces by fingerprint and the plane in metres", () => {
    expect(faceSplitStep(choice, withTops())).toEqual({ kind: "face_split", faces: [TOP_TARGET], point: [0.03, 0.025, 0.01], normal: [1, 0, 0] });
    expect(faceSplitStep({ ...choice, faces: [] }, withTops())).toBeNull();
  });
});

describe("Scale (SPEC 3.3 Transform: scale; 3.1's Scale from the units line; M20.14)", () => {
  it("takes a factor between 1/1000 and 1000 other than 1", () => {
    const t = topology();
    expect(scaleProblem(null, t)).toMatch(/^Enter the factor, greater than 0/);
    expect(scaleProblem(0, t)).toMatch(/^Enter the factor, greater than 0/);
    expect(scaleProblem(-2, t)).toMatch(/^Enter the factor, greater than 0/);
    expect(scaleProblem(1, t)).toBe("A scale of 1 changes nothing: enter the factor the model is to be scaled by.");
    expect(scaleProblem(2000, t)).toMatch(/^A scale of 2000 is out of range: the factor is between 1\/1000 and 1000/);
    expect(scaleProblem(0.0005, t)).toMatch(/^A scale of 0.0005 is out of range/);
    expect(scaleProblem(SCALE_LIMIT, t)).toBeNull();
    expect(scaleProblem(1 / SCALE_LIMIT, t)).toBeNull();
    expect(scaleStep(2, t)).toEqual({ kind: "scale", factor: 2 });
    expect(scaleStep(1, t)).toBeNull();
  });

  it("says what a report across a scale does to each of the setup's values, as the API's accept does it (M20.55)", () => {
    const empty = emptySimulationSpec("g1", topology());
    expect(carriedAcrossScale({ ...empty, mesh: { ...empty.mesh, size: null } }, 25.4)).toEqual({ places: [], sizes: [], kept: [] });
    const q = (value: number) => ({ value, unit: "mm" });
    const point = { x: q(0), y: q(0), z: q(100) };
    const spec = {
      ...empty,
      supports: [
        { id: "fixed-1", type: "fixed", name: "Clamp", faces: [1] },
        { id: "displacement-1", type: "displacement", name: "Pulled end", faces: [2], x: q(0.1), y: null, z: null },
      ],
      loads: [
        { id: "force-1", type: "force", name: "Push", faces: [3], x: null, y: null, z: { value: -10, unit: "N" } },
        { id: "remote-1", type: "remote", name: "Arm", faces: [4], point, force: point, moment: point },
        { id: "water", type: "hydrostatic", name: "Water", faces: [5], fluidDensity: { value: 1000, unit: "kg/m³" }, gravity: point, freeSurface: { x: null, y: null, z: { value: 4, unit: "in" } } },
        { id: "spin", type: "centrifugal", name: "Spin", angularVelocity: { value: 100, unit: "rad/s" }, axisPoint: point, axisDirection: { x: 0, y: 0, z: 1 } },
        { id: "formula-1", type: "pressure_formula", name: "Depth", faces: [6], formula: { expression: "1000*9.81*(0.4-z)", lengthUnit: "m", unit: "Pa" } },
      ],
      coordinateSystems: [{ id: "cs-1", type: "cartesian", name: "Hub", origin: point, xDirection: { x: 1, y: 0, z: 0 }, xyDirection: { x: 0, y: 1, z: 0 } }],
      mesh: {
        ...empty.mesh,
        size: q(5),
        local: [{ id: "local-1", name: "Fillet", scope: "faces", tags: [1], size: q(1) }],
        regions: [{ id: "region-1", name: "Hot spot", shape: "sphere", centre: point, radius: q(5), size: q(1) }],
      },
    } as unknown as SimulationSpec;
    expect(carriedAcrossScale(spec, 1 / 25.4)).toEqual({
      places: [
        "Arm: its point, (0, 0, 100) mm becomes (0, 0, 3.93701) mm",
        "Water: the point on its free surface, (not entered, not entered, 4 in) becomes (not entered, not entered, 0.15748 in)",
        "Spin: the point on its axis, (0, 0, 100) mm becomes (0, 0, 3.93701) mm",
        "Hub: its origin, (0, 0, 100) mm becomes (0, 0, 3.93701) mm",
        "Hot spot: its centre, (0, 0, 100) mm becomes (0, 0, 3.93701) mm",
        "Hot spot: its radius, 5 mm becomes 0.19685 mm",
      ],
      sizes: [
        "Mesh 1: its element size, 5 mm becomes 0.19685 mm",
        "Fillet: its element size, 1 mm becomes 0.0393701 mm",
        "Hot spot: its element size, 1 mm becomes 0.0393701 mm",
      ],
      kept: ["Pulled end: its displacement, x 0.1 mm", "Depth: its formula in x, y and z, 1000*9.81*(0.4-z), with x, y and z in m"],
    });
    expect(carriedAcrossScale(spec, 1)).toEqual({ places: [], sizes: [], kept: [] });
  });

  it("writes a length and a point as the report shows them", () => {
    expect(lengthText({ value: 12.7, unit: "mm" })).toBe("12.7 mm");
    expect(lengthText({ value: 3.937007874015748, unit: "mm" })).toBe("3.93701 mm");
    expect(lengthText({ x: { value: 254, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 12.7, unit: "mm" } })).toBe("(254, 0, 12.7) mm");
    expect(lengthText({ x: { value: 254, unit: "mm" }, y: { value: 1, unit: "in" }, z: null })).toBe("(254 mm, 1 in, not entered)");
  });

  it("finds the factor from the unit the file was drawn in, from the units table, every pair within the limits", () => {
    const metres = (unit: string) => toSi(1, unit, "length");
    expect(unitFactor("mm", "in", metres)).toBeCloseTo(25.4, 12);
    expect(unitFactor("in", "mm", metres)).toBeCloseTo(1 / 25.4, 12);
    expect(unitFactor("mm", "m", metres)).toBeCloseTo(1000, 9);
    const units = ["m", "cm", "mm", "in", "ft"];
    for (const a of units) for (const b of units) if (a !== b) expect(scaleProblem(unitFactor(a, b, metres), topology())).toBeNull();
  });

  it("multiplies the factors of the earlier scale steps", () => {
    expect(scaledBy(FIRST)).toBe(1);
    const twice = preparation("p3", 3, { version: 1, steps: [{ id: "scale-1", kind: "scale", factor: 2 }, { id: "scale-2", kind: "scale", factor: 25.4 }] });
    expect(scaledBy(twice)).toBeCloseTo(50.8, 12);
  });
});

describe("Imprint (SPEC 3.3: tolerance 0.1 mm unless set, n interfaces found)", () => {
  it("imprints every body when none is chosen, at 0.1 mm", () => {
    expect(IMPRINT_TOLERANCE).toBe(1e-4);
    expect(imprintStep([], IMPRINT_TOLERANCE, topology())).toEqual({ kind: "imprint", bodies: [], tolerance: 1e-4 });
    expect(imprintStep([1, 2], 5e-5, topology())).toEqual({ kind: "imprint", bodies: [PLATE_TARGET, BLOCK_TARGET], tolerance: 5e-5 });
  });

  it("refuses one body, no tolerance, and a tolerance of 1 % of the model's size or more, as the worker does", () => {
    const t = topology();
    expect(imprintProblem([], 1e-4, topology({ bodies: [PLATE_BODY] }))).toBe("Imprint needs two bodies or more that touch; this model has one.");
    expect(imprintProblem([1], 1e-4, t)).toMatch(/^Choose two bodies or more/);
    expect(imprintProblem([], null, t)).toMatch(/^Enter a tolerance greater than 0/);
    // The model is 149.3 mm across: 1.49 mm is 1 % of it.
    expect(imprintProblem([], 0.0015, t)).toMatch(/^The tolerance is too large/);
    expect(imprintProblem([], 0.0014, t)).toBeNull();
  });
});

/** A check whose interferences row lists these pairs (SPEC 3.2), as the import writes it. */
function overlapping(...pairs: number[][]): Topology["check"] {
  const items = pairs.map((bodies) => ({ text: `Bodies ${bodies.join(" and ")} overlap.`, bodies, faces: [], edges: [], value: 2e-7 }));
  const row = { check: "interferences", severity: "warning", status: "checked", threshold: null, count: items.length, blocks: false, value: null, note: null, items };
  return { blocked: false, checks: [row] } as unknown as Topology["check"];
}

describe("Fix interferences (SPEC 3.2: the smaller subtracted from the larger; M22.13)", () => {
  it("fixes every pair the check found when no body is chosen, and names the bodies chosen by fingerprint", () => {
    const t = topology({ check: overlapping([1, 2]) });
    expect(fixInterferencesProblem([], t)).toBeNull();
    expect(fixInterferencesStep([], t)).toEqual({ kind: "fix_interferences", bodies: [] });
    expect(fixInterferencesStep([2, 1], t)).toEqual({ kind: "fix_interferences", bodies: [PLATE_TARGET, BLOCK_TARGET] });
  });

  it("refuses one body, a model of one body, and bodies the check found no overlap between, as the worker does", () => {
    const t = topology({ check: overlapping([1, 2]) });
    expect(fixInterferencesProblem([1], t)).toMatch(/^Choose two bodies or more/);
    expect(fixInterferencesProblem([], topology({ bodies: [PLATE_BODY], check: overlapping() }))).toBe(
      "Fix interferences needs two bodies or more that overlap; this model has one.",
    );
    expect(fixInterferencesProblem([], topology({ check: overlapping() }))).toMatch(/^No two bodies overlap: the geometry check lists no interference/);
    const three = topology({ bodies: [...topology().bodies, { ...PLATE_BODY, tag: 3, fingerprint: { centre: [0.2, 0, 0], size: 1e-6, type: "solid", neighbours: [] } }], check: overlapping([1, 2]) });
    expect(fixInterferencesProblem([1, 3], three)).toMatch(/^No two of the bodies chosen overlap/);
    expect(fixInterferencesStep([1, 3], three)).toBeNull();
    // A topology from before the check: the worker decides.
    expect(fixInterferencesProblem([], topology())).toBeNull();
  });

  it("refuses a body of a pair that shares a face with another (share topology, an earlier step)", () => {
    const shared = topology({ check: overlapping([1, 2]), faces: [...facesOf(1, 1, PLATE), { ...face(7, 2, BLOCK), bodies: [1, 2] }, ...facesOf(8, 2, BLOCK).slice(0, 5)] });
    expect(fixInterferencesProblem([], shared, label)).toMatch(/^plate shares a face with body 2 \(share topology, an earlier step\)\. Fixing interferences would give it faces of its own again/);
  });
});

describe("Suppress body (SPEC 3.3: left out of mesh and solve)", () => {
  it("needs a body, and keeps at least one", () => {
    expect(suppressProblem([], topology())).toBe("Choose the bodies to suppress.");
    expect(suppressProblem([1, 2], topology())).toBe("Keep at least one body: suppressing every body leaves nothing to mesh.");
    expect(suppressProblem([2], topology())).toBeNull();
  });

  it("lists a preparation's suppressed bodies with the preparation each was chosen on", () => {
    const heal = { id: "import-healing", kind: "heal" as const, fixDegenerated: false, fixSmallEdges: true, fixSmallFaces: false, sewFaces: false, makeSolids: false };
    // The server carried the import's healing into the stored recipe: the step was chosen on the first.
    const second = preparation("p2", 2, { version: 1, steps: [heal, { id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] });
    const list = [FIRST, second];
    expect(preparationWithSteps([heal], list)?.id).toBe("p1");
    expect(suppressedBodies(second, list)).toEqual([
      { item: "suppressed:suppress-body-1:2", stepId: "suppress-body-1", tag: 2, volume: 2e-5, from: "p1" },
    ]);
    expect(suppressedBodies(FIRST, list)).toEqual([]);
    expect(suppressedOf(suppressedItem("suppress-body-1", 2))).toEqual({ stepId: "suppress-body-1", tag: 2 });
    expect(suppressedOf("body:2")).toBeNull();
    expect(placeOf("suppressed:suppress-body-1:2", null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
    for (const item of ["split", "imprint", "suppress", "scale"]) expect(placeOf(item, null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
  });

  it("names a suppressed body with the preparation it was suppressed from, apart from the kept body numbered afresh (M20.28)", () => {
    // E-16: the plate split into bodies 1 and 2 (Preparation 2), body 1 suppressed; the kept half is
    // body 1 of Preparation 3, so the struck row says where its own number is from.
    const split = preparation("p2", 2, { version: 1, steps: [{ id: "split-1", kind: "split", body: PLATE_TARGET, point: [0.02, 0, 0], normal: [1, 0, 0], keep: "both" }] });
    expect(suppressedLabel("Body 1", split)).toBe("Body 1 of Preparation 2");
    expect(suppressedLabel("Lug", { ...split, name: "  Halves " })).toBe("Lug of Halves");
    expect(suppressedLabel("Body 1", { ...split, name: "  " })).toBe("Body 1 of Preparation 2");
    // The preparation is not listed: its name alone.
    expect(suppressedLabel("Body 1", null)).toBe("Body 1");
  });

  it("brings a body back with a recipe that keeps it, dropping a step that suppressed nothing else", () => {
    const both = preparation("p3", 3, {
      version: 1,
      steps: [
        { id: "split-1", kind: "split", body: PLATE_TARGET, point: [0.05, 0, 0], normal: [1, 0, 0], keep: "both" },
        { id: "suppress-body-1", kind: "suppress_body", bodies: [PLATE_TARGET, BLOCK_TARGET] },
      ],
    });
    expect(recipeWithout(both, "suppress-body-1", 1).steps[1]).toEqual({ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] });
    const one = preparation("p2", 2, { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] });
    expect(recipeWithout(one, "suppress-body-1", 2)).toEqual({ version: 1, steps: [] });
  });
});

// --- The panels, through the prepare routes of M20.3c ---------------------------------------------

const job = (preview: boolean, result: unknown, preparationId: string | null = null) => ({
  job: {
    id: preview ? "jp" : "ja",
    type: "prepare",
    targetId: "g1",
    status: "succeeded",
    stage: null,
    failureCategory: null,
    failureCause: null,
    failureMessage: null,
    createdAt: "2026-12-12T10:00:00.000Z",
    claimedAt: null,
    finishedAt: null,
  },
  preview,
  result,
  preparationId,
});

const outcome = (preview: boolean, step: Record<string, unknown>, after: { bodies: number; faces: number; edges: number }) => ({
  preview,
  scaling: 1,
  ...after,
  size: 0.15,
  bbox: [0, 0, 0, 0.14, 0.05, 0.01],
  ...(preview ? {} : { displayTriangles: 40 }),
  steps: [
    {
      status: "applied",
      message: "",
      before: { bodies: 2, faces: 12, edges: 24 },
      after,
      volumeBefore: 7e-5,
      volumeAfter: 7e-5,
      ...step,
    },
  ],
});

/** Answers the prepare routes; the preview and apply answers are given per test. */
function stubRoutes(preview: unknown, applied: unknown) {
  const requests: { key: string; body: unknown }[] = [];
  const appliedRecipe = () => {
    const applied = requests.find((r) => r.key === "POST /api/geometries/g1/preparations");
    return (applied?.body as { recipe: PrepRecipe } | undefined)?.recipe ?? null;
  };
  const routes: Record<string, () => unknown> = {
    "POST /api/geometries/g1/preparations/preview": () => preview,
    "POST /api/geometries/g1/preparations": () => applied,
    "GET /api/geometries/g1/preparations": () => ({
      preparations: requests.some((r) => r.key === "POST /api/geometries/g1/preparations")
        ? [{ ...FIRST, current: false }, preparation("p2", 2, appliedRecipe(), true)]
        : [FIRST],
      currentPreparationId: null,
    }),
    "GET /api/geometries/g1/preparations/p2/topology": () => topology(),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      requests.push({ key, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      const route = routes[key];
      if (route === undefined) throw new Error(`Unexpected request ${key}`);
      return new Response(JSON.stringify(route()), { status: key.startsWith("POST") ? 201 : 200 });
    }),
  );
  return requests;
}

const panelProps = (over: Record<string, unknown> = {}) => ({
  geometryId: "g1",
  topology: topology(),
  base: FIRST,
  labels: new Map([
    [1, "plate"],
    [2, "block"],
  ]),
  picked: [] as number[],
  onShow: vi.fn(),
  onSignedOut: () => {},
  onMade: vi.fn(),
  onCurrentChange: () => {},
  ...over,
});

describe("a step's job, cancelled (M24.36)", () => {
  it("says that it waits, cancels it, says so without a fault, and can be previewed again", async () => {
    const words = "You cancelled it before it finished. Nothing was changed.";
    const queued = { ...job(true, null), wait: { status: "queued", queuePosition: 2, machineStarting: false, retryAfter: 10 } };
    const posted: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${String(input)}`;
        posted.push(key);
        const answers: Record<string, unknown> = {
          "POST /api/geometries/g1/preparations/preview": { ...queued, job: { ...queued.job, status: "queued" } },
          "POST /api/geometries/g1/prepare-jobs/jp/cancel": { ...job(true, null), job: { ...queued.job, status: "cancelled", failureMessage: words } },
        };
        if (answers[key] === undefined) throw new Error(`Unexpected request ${key}`);
        return new Response(JSON.stringify(answers[key]), { status: 200 });
      }),
    );
    render(<ImprintPanel {...panelProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByText("Waiting to start, 2nd in the queue.")).toBeTruthy();
    expect(screen.queryByText(/Previewing/)).toBeNull();
    expect(screen.getByRole("button", { name: "Apply" })).toHaveProperty("disabled", true);
    // In the pane's foot, the one part of a long panel that stays in view.
    expect(screen.getByRole("button", { name: "Cancel" }).closest(".ui-pane-foot")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((await screen.findByText(words)).closest(".ui-notice")?.getAttribute("data-kind")).toBe("info");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(posted).toEqual(["POST /api/geometries/g1/preparations/preview", "POST /api/geometries/g1/prepare-jobs/jp/cancel"]);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByText("Waiting to start, 2nd in the queue.")).toBeTruthy();
    expect(screen.queryByText(words)).toBeNull();
  });
});

describe("the step panels (SPEC 3.8 rule 4: preview with before and after counts, then apply)", () => {
  it("Split by plane: draws the plane, previews the counts and what goes, and applies a new preparation", async () => {
    const removed = { bodies: [1], faces: [1, 2, 3, 4, 5, 6], edges: [] };
    const requests = stubRoutes(
      job(true, outcome(true, { id: "split-1", kind: "split", removed }, { bodies: 3, faces: 18, edges: 36 })),
      job(false, outcome(false, { id: "split-1", kind: "split", removed }, { bodies: 3, faces: 18, edges: 36 }), "p2"),
    );
    const props = panelProps({ picked: [1] });
    const onPlane = vi.fn();
    render(<SplitPanel {...props} onPlane={onPlane} />);
    // The selected body is chosen, and the plane goes through its centre along x.
    expect((screen.getByLabelText("Body") as HTMLSelectElement).value).toBe("1");
    expect(onPlane).toHaveBeenLastCalledWith({ normal: [1, 0, 0], offset: expect.closeTo(0.05, 12) });
    fireEvent.change(screen.getByLabelText("Normal"), { target: { value: "y" } });
    expect(onPlane).toHaveBeenLastCalledWith({ normal: [0, 1, 0], offset: expect.closeTo(0.025, 12) });
    fireEvent.change(screen.getByLabelText("Keep"), { target: { value: "negative" } });

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Before2 bodies, 12 faces, 24 edgesAfter3 bodies, 18 faces, 36 edges/);
    expect(rowValue("Would take away or replace", preview)).toBe("1 body, 6 faces, 0 edgesShow");
    fireEvent.click(within(preview).getByRole("button", { name: "Show" }));
    expect(props.onShow).toHaveBeenCalledWith(removed);
    const sent = requests.find((r) => r.key.endsWith("/preview"))?.body as { recipe: PrepRecipe };
    expect(sent.recipe.steps).toHaveLength(1);
    expect(sent.recipe.steps[0]).toMatchObject({ id: "split-1", kind: "split", body: PLATE_TARGET, normal: [0, 1, 0], keep: "negative" });
    const point = (sent.recipe.steps[0] as { point: number[] }).point;
    for (const [k, value] of [0.05, 0.025, 0.005].entries()) expect(point[k]).toBeCloseTo(value, 12);

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const made = await screen.findByRole("region", { name: "New preparation" });
    await within(made).findByText("Preparation 2 · Split by plane");
    // What the step did goes with its preparation, for the mapping report that opens in its place (M20.28).
    expect(props.onMade).toHaveBeenCalledWith("p2", {
      preparationId: "p2",
      result: expect.objectContaining({ bodies: 3, faces: 18, edges: 36 }),
      imported: { bodies: 2, faces: 12, edges: 0 },
      before: expect.objectContaining({ id: "p1", number: 1 }),
      // What each body is called, for the volume each changed (M20.53).
      labels: props.labels,
    });
    expect(within(made).getByRole("button", { name: "Go back to Preparation 1 · As imported" })).toBeTruthy();
  });

  it("Split by plane: waits for a body and says when the plane misses it", () => {
    render(<SplitPanel {...panelProps()} onPlane={() => {}} />);
    expect(screen.getByText("Choose the body to split.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Split by plane's faces: takes the selected faces, the plane through their middle, and previews the face split (M20.14)", async () => {
    const removed = { bodies: [], faces: [5], edges: [] };
    const requests = stubRoutes(
      job(true, outcome(true, { id: "face-split-1", kind: "face_split", removed }, { bodies: 2, faces: 13, edges: 27 })),
      null,
    );
    const props = panelProps({ topology: withTops(), picked: [1], pickedFaces: [5] });
    const onPlane = vi.fn();
    render(<SplitPanel {...props} onPlane={onPlane} />);
    fireEvent.change(screen.getByLabelText("Split"), { target: { value: "faces" } });
    expect(screen.queryByLabelText("Body")).toBeNull();
    expect(screen.queryByLabelText("Keep")).toBeNull();
    expect(screen.getByText(/^Select the faces to split in the viewer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the selected faces" }));
    // The plane goes through the middle of the face's box, along x.
    expect(onPlane).toHaveBeenLastCalledWith({ normal: [1, 0, 0], offset: expect.closeTo(0.05, 12) });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/After2 bodies, 13 faces, 27 edges/);
    const sent = requests.find((r) => r.key.endsWith("/preview"))?.body as { recipe: PrepRecipe };
    expect(sent.recipe.steps[0]).toMatchObject({ id: "face-split-1", kind: "face_split", faces: [TOP_TARGET], normal: [1, 0, 0] });
  });

  it("Split by plane in Simple mode splits bodies only: face split is L2", () => {
    render(
      <ModeContext.Provider value="simple">
        <SplitPanel {...panelProps({ pickedFaces: [5] })} onPlane={() => {}} />
      </ModeContext.Provider>,
    );
    expect(screen.queryByLabelText("Split")).toBeNull();
    expect(screen.getByLabelText("Body")).toBeTruthy();
  });

  it("Scale: from the unit the model was drawn in or a factor, with its warning, previewed as a scale step (M20.14)", async () => {
    const requests = stubRoutes(
      job(true, outcome(true, { id: "scale-1", kind: "scale", removed: { bodies: [], faces: [], edges: [] }, volumeAfter: 7e-5 * 25.4 ** 3 }, { bodies: 2, faces: 12, edges: 24 })),
      null,
    );
    render(<ScalePanel {...panelProps()} readIn="mm" />);
    expect(screen.getByRole("note", { name: "Scaling can invalidate the setup" }).textContent).toMatch(
      /the places and sizes you typed on the model are scaled with it .*displacements and formulas in x, y and z are kept as typed/,
    );
    expect(screen.getByText(/Model units: mm \(as the file was read\)\. The model is 140 × 50 × 10 mm now\./)).toBeTruthy();
    // From the unit: the first other unit of the table, then inches.
    fireEvent.change(screen.getByLabelText("Drawn in"), { target: { value: "in" } });
    expect(screen.getByText(/From mm to in: every length is multiplied by 25\.4\./)).toBeTruthy();
    expect(screen.getByText(/Scaled, the model is 3556 × 1270 × 254 mm\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    // The volume's change as the factor cubed, not a percentage of millions.
    expect(preview.textContent).toMatch(/after, 16387 times as much, the factor cubed/);
    expect(preview.textContent).not.toMatch(/%/);
    const sent = requests.find((r) => r.key.endsWith("/preview"))?.body as { recipe: PrepRecipe };
    expect(sent.recipe.steps).toHaveLength(1);
    expect(sent.recipe.steps[0]).toMatchObject({ id: "scale-1", kind: "scale" });
    expect((sent.recipe.steps[0] as { factor: number }).factor).toBeCloseTo(25.4, 12);
    // A factor typed in, refused out of range.
    fireEvent.change(screen.getByLabelText("Scale by"), { target: { value: "factor" } });
    expect(screen.getByText(/^Enter the factor, greater than 0/)).toBeTruthy();
  });

  it("Scale without a confirmed unit takes a factor only", () => {
    render(<ScalePanel {...panelProps()} readIn={null} />);
    expect(screen.queryByLabelText("Drawn in")).toBeNull();
    expect(screen.getByLabelText("Factor")).toBeTruthy();
    expect(screen.getByText(/^Enter the factor, greater than 0/)).toBeTruthy();
  });

  it("Imprint in Simple mode: every body at 0.1 mm, and the interfaces found", async () => {
    const requests = stubRoutes(
      job(true, outcome(true, { id: "imprint-1", kind: "imprint", interfaces: 2, removed: { bodies: [], faces: [2, 7], edges: [] } }, { bodies: 2, faces: 14, edges: 30 })),
      null,
    );
    render(
      <ModeContext.Provider value="simple">
        <ImprintPanel {...panelProps()} />
      </ModeContext.Provider>,
    );
    expect(screen.queryByLabelText("Tolerance")).toBeNull();
    expect(screen.getByText(/Every body is imprinted on the bodies it touches, within 0\.1 mm\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Interfaces found2/);
    expect(requests.find((r) => r.key.endsWith("/preview"))?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "imprint-1", kind: "imprint", bodies: [], tolerance: 1e-4 }] },
    });
  });

  it("Imprint in Advanced mode: chooses the bodies and the tolerance", () => {
    render(<ImprintPanel {...panelProps({ picked: [1] })} />);
    expect(screen.getByLabelText("Tolerance")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "plate" }));
    expect(screen.getByText(/^Choose two bodies or more/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "block" }));
    expect(screen.queryByText(/^Choose two bodies or more/)).toBeNull();
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Fix interferences in Simple mode: every pair, previewed with each overlap and each body's volume before and after, unmarked (M22.13)", async () => {
    const step = {
      id: "fix-interferences-1",
      kind: "fix_interferences",
      removed: { bodies: [1, 2], faces: [6, 7, 8, 9, 10], edges: [] },
      volumeBefore: 7e-5,
      volumeAfter: 6.6e-5,
      interfaces: 5,
      overlaps: [{ larger: 1, smaller: 2, volume: 4e-6 }],
      bodyVolumes: [
        { body: 1, volumeBefore: 5e-5, volumeAfter: 4.6e-5 },
        { body: 2, volumeBefore: 2e-5, volumeAfter: 2e-5 },
      ],
    };
    const requests = stubRoutes(job(true, outcome(true, step, { bodies: 2, faces: 21, edges: 44 })), null);
    render(
      <ModeContext.Provider value="simple">
        <FixInterferencesPanel {...panelProps({ topology: topology({ check: overlapping([1, 2]) }) })} />
      </ModeContext.Provider>,
    );
    // No bodies to tick: the row only says what the step takes.
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Every pair of bodies that overlap is fixed.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Overlapsblock fills 4000 mm³ of plate, the larger: it would be taken from plate/);
    expect(preview.textContent).toMatch(/Faces imprinted5, where the bodies meet face to face and are bonded/);
    expect(preview.textContent).toMatch(/Volume of plate50000 mm³ before, 46000 mm³ after, -8\u00a0%/);
    expect(preview.textContent).toMatch(/Volume of block20000 mm³ before, 20000 mm³ after, 0\u00a0%/);
    // A body giving up 8 % of itself to the other is the fix, not a feature taken by mistake.
    expect(within(preview).queryByRole("note", { name: "Large change of volume" })).toBeNull();
    expect(preview.querySelector('.ui-notice[data-kind="warn"]')).toBeNull();
    expect(requests.find((r) => r.key.endsWith("/preview"))?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "fix-interferences-1", kind: "fix_interferences", bodies: [] }] },
    });
  });

  it("Fix interferences in Advanced mode: starts from the two bodies picked, and refuses one", () => {
    render(<FixInterferencesPanel {...panelProps({ picked: [1, 2], topology: topology({ check: overlapping([1, 2]) }) })} />);
    expect((screen.getByRole("checkbox", { name: "plate" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "block" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "block" }));
    expect(screen.getByText(/^Choose two bodies or more/)).toBeTruthy();
  });

  it("Suppress body: takes the selected body, refuses all of them, and applies", async () => {
    const removed = { bodies: [2], faces: [7, 8, 9, 10, 11, 12], edges: [] };
    const requests = stubRoutes(null, job(false, outcome(false, { id: "suppress-body-1", kind: "suppress_body", removed, volumeAfter: 5e-5 }, { bodies: 1, faces: 6, edges: 12 }), "p2"));
    const props = panelProps({ picked: [2] });
    render(<SuppressPanel {...props} />);
    expect((screen.getByRole("checkbox", { name: "block" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "plate" }));
    expect(screen.getByText("Keep at least one body: suppressing every body leaves nothing to mesh.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "plate" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const applied = await screen.findByRole("region", { name: "Applied" });
    // The volume a suppressed body takes away, in the project's units.
    expect(applied.textContent).toMatch(/Volume70000 mm³ before, 50000 mm³ after/);
    await screen.findByText("Preparation 2 · Suppress body");
    expect(requests.find((r) => r.key === "POST /api/geometries/g1/preparations")?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] },
    });
  });

  it("Suppress body of an assembly: All and None, how many are ticked, and the selected bodies (M22.36)", () => {
    const one = topology();
    const bodies = Array.from({ length: 35 }, (_, k) => ({ ...(one.bodies[1] as Topology["bodies"][number]), tag: k + 1 }));
    const labels = new Map(bodies.map((b) => [b.tag, `Bolt ${b.tag}`]));
    render(<SuppressPanel {...panelProps({ topology: { ...one, bodies }, labels, picked: [3, 4] })} />);
    const list = within(screen.getByRole("group", { name: "Bodies to suppress" }));
    const ticked = () => list.getAllByRole<HTMLInputElement>("checkbox").filter((box) => box.checked).length;
    expect(ticked()).toBe(2);
    expect(rowValue("Bodies to suppress")).toBe("2 of 35");
    fireEvent.click(list.getByRole("button", { name: "All: Bodies to suppress" }));
    expect(ticked()).toBe(35);
    expect(screen.getByText("Keep at least one body: suppressing every body leaves nothing to mesh.")).toBeTruthy();
    fireEvent.click(list.getByRole("checkbox", { name: "Bolt 1" }));
    expect(rowValue("Bodies to suppress")).toBe("34 of 35");
    expect(screen.queryByText(/^Keep at least one body/)).toBeNull();
    fireEvent.click(list.getByRole("button", { name: "None: Bodies to suppress" }));
    expect(ticked()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Use the 2 selected bodies" }));
    expect(rowValue("Bodies to suppress")).toBe("2 of 35");
  });

  // A refused step (SPEC 13.8, 17.14 rule 3; M22.4, ADR-327): the API's words as they come, the
  // time it gives to try again on the person's own clock, and Preview and Apply left pressable.
  it("a refused Apply shows the API's words and when to try again, and Apply stays pressable (M22.4)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 18, 13, 55));
    const at = new Date(2026, 11, 18, 14, 5);
    const words = "This server's own rule holds new preparations for a while. <b>Wait</b>.";
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${String(input)}`;
        asked.push(key);
        if (key === "GET /api/geometries/g1/preparations") return Response.json({ preparations: [FIRST], currentPreparationId: null });
        if (key === "POST /api/geometries/g1/preparations") return Response.json({ error: words, retryAt: at.toISOString() }, { status: 429 });
        throw new Error(`Unexpected request ${key}`);
      }),
    );
    try {
      render(<SuppressPanel {...panelProps({ picked: [2] })} />);
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(words);
      expect(alert.querySelector("b")).toBeNull();
      expect(screen.getByTestId("refusal-retry").textContent).toBe(
        `Try again from ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (your time), in 10 minutes.`,
      );
      expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(false);
      expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false);
      expect(asked.filter((key) => key === "POST /api/geometries/g1/preparations")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Leave loose faces out: previews the faces it leaves out, the model unchanged, and applies a new preparation (M20.22)", async () => {
    const step = { id: "leave-loose-faces-1", kind: "leave_loose_faces", removed: { bodies: [], faces: [], edges: [] }, leftOut: 3 };
    const after = { bodies: 2, faces: 12, edges: 24 };
    const requests = stubRoutes(job(true, outcome(true, step, after)), job(false, outcome(false, step, after), "p2"));
    const props = panelProps();
    render(<LeaveLooseFacesPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const previewed = await screen.findByRole("region", { name: "Preview" });
    expect(previewed.textContent).toMatch(/Before2 bodies, 12 faces, 24 edgesAfter2 bodies, 12 faces, 24 edges/);
    expect(previewed.textContent).toMatch(/Loose faces left out3 faces of the file in no solid/);
    // Nothing of the model goes, so nothing is offered to show.
    expect(within(previewed).queryByRole("button", { name: "Show" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Preparation 2 · Leave loose faces out");
    expect(requests.find((r) => r.key === "POST /api/geometries/g1/preparations")?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "leave-loose-faces-1", kind: "leave_loose_faces" }] },
    });
    expect(props.onMade).toHaveBeenCalledWith("p2", expect.objectContaining({ preparationId: "p2" }));
    expect(screen.getByText(/New simulations are set up on the current preparation/)).toBeTruthy();
  });

  it("Leave loose faces out: offers nothing more on a preparation that already leaves them out", () => {
    stubRoutes(null, null);
    const base = preparation("p2", 2, { version: 1, steps: [{ id: "leave-loose-faces-1", kind: "leave_loose_faces" }] }, true);
    render(<LeaveLooseFacesPanel {...panelProps({ base })} />);
    expect(screen.getByText("This preparation already leaves the loose faces out.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a suppressed body's panel brings it back as a new preparation without its step", async () => {
    const second = preparation("p2", 2, { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] }, true);
    const requests = stubRoutes(null, job(false, outcome(false, { id: "heal", kind: "heal", removed: { bodies: [], faces: [], edges: [] } }, { bodies: 2, faces: 12, edges: 24 }), "p2"));
    const body = suppressedBodies(second, [FIRST, second])[0] as SuppressedBody;
    render(
      <SuppressedBodyPanel
        {...panelProps({ topology: topology({ bodies: [PLATE_BODY] }) })}
        body={body}
        label="block"
        preparation={second}
      />,
    );
    expect(helpText("Suppressed body")).toContain(SUPPRESSED_NOTE);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("region", { name: "New preparation" });
    expect(requests.find((r) => r.key === "POST /api/geometries/g1/preparations")?.body).toEqual({ recipe: { version: 1, steps: [] } });
  });
});

describe("the suppressed mark (SPEC 13.6, M19.12d fed by Suppress body)", () => {
  it("lists a suppressed body after the bodies, struck through, and in no mesh or run of the setup", () => {
    // The setup on the preparation that suppressed the block: its topology holds the plate alone,
    // so the setup, its mesh and its runs name no other body.
    const onPlate = topology({ bodies: [PLATE_BODY], faces: facesOf(1, 1, PLATE) });
    const spec = emptySimulationSpec("g1", onPlate);
    expect(spec.bodies.map((b) => b.tag)).toEqual([1]);
    render(
      <SimulationTree
        projectName="P"
        geometries={[]}
        geometry={null}
        simulations={[{ id: "s1", projectId: "pr", geometryId: "g1", name: "Static", updatedAt: "2026-12-12T10:00:00.000Z", createdAt: "2026-12-12T10:00:00.000Z" } as never]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology: onPlate } as never}
        statuses={new Map()}
        selected="bodies"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
        bodyLabels={new Map([[1, "plate"]])}
        suppressed={[{ item: "suppressed:suppress-body-1:2", label: "block" }]}
      />,
    );
    const row = screen.getByRole("button", { name: /^block, suppressed/ });
    expect(row.className).toContain("tree-row-suppressed");
    expect(row.getAttribute("title")).toBe(SUPPRESSED_NOTE);
  });
});
