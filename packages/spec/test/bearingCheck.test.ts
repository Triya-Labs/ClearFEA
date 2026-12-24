// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether each bearing load can be carried by its faces, said before a run (M22.34, ADR-418), held
// to what the deck generator does with the same loads (fixtures/bearing-checks.json, which
// worker/tests/test_bearing_check_fixture.py writes): a load that runs is never refused here.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/bearing-checks.json";
import { AXIAL_HELD, bearingChecks, type DisplayMesh, emptySimulationSpec, type HeldTopology, SIDEWAYS_HELD, type SimulationSpec } from "../src";

type Drawn = { tag: number; points: [number, number, number][]; triangles: [number, number, number][] };
type Load = { faces: number[]; force: [number, number, number]; axial: number; outcome: string; sideways: number };
type Part = { name: string; faces: Drawn[]; edges: number[][]; loads: Load[] };
const cases = fixture.cases as unknown as Part[];

const part = (name: string): Part => {
  const found = cases.find((c) => c.name === name);
  if (found === undefined) throw new Error(`The fixture has no part called ${name}.`);
  return found;
};

/** The part's faces as parseDisplayMesh gives them. */
function displayOf(faces: readonly Drawn[]): DisplayMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const runs: DisplayMesh["faces"] = [];
  for (const face of [...faces].sort((a, b) => a.tag - b.tag)) {
    const firstVertex = positions.length / 3;
    const firstTriangle = indices.length / 3;
    positions.push(...face.points.flat());
    indices.push(...face.triangles.flat().map((k) => k + firstVertex));
    runs.push({ tag: face.tag, firstVertex, vertexCount: face.points.length, firstTriangle, triangleCount: face.triangles.length });
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), faces: runs };
}

function topologyOf({ faces, edges }: Pick<Part, "faces" | "edges">, type = "cylinder"): HeldTopology {
  return {
    bodies: [{ tag: 1 }],
    faces: faces.map(({ tag }) => ({ tag, type, bodies: [1] })),
    edges: edges.map((on, k) => ({ tag: k + 1, faces: on })),
  };
}

type Bearing = Extract<SimulationSpec["loads"][number], { type: "bearing" }>;
const pin = (faces: number[], [x, y, z]: readonly (number | null)[], more: Partial<Bearing> = {}, unit = "N"): Bearing => {
  const q = (value: number | null | undefined) => (value === null || value === undefined ? null : { value, unit });
  return { id: "pin", type: "bearing", name: "Pin", faces, x: q(x), y: q(y), z: q(z), ...more };
};
const setup = (loads: SimulationSpec["loads"], more: Partial<SimulationSpec> = {}): SimulationSpec => ({
  ...emptySimulationSpec("g", { bodies: [{ tag: 1 }], faces: [] }),
  loads,
  ...more,
});
const check = (of: Part, load: Bearing, more: Partial<SimulationSpec> = {}) => bearingChecks(setup([load], more), topologyOf(of), displayOf(of.faces));
const words = (of: Part, load: Bearing, more: Partial<SimulationSpec> = {}) => check(of, load, more)[0]?.message ?? null;

describe("the check held to the deck generator (fixtures/bearing-checks.json)", () => {
  const TOLD: Record<string, RegExp> = {
    axial: /along the axis of its faces/,
    none: /on none of the (bore|shaft)/,
    sideways: /would also push sideways/,
    two_cylinders: /do not lie on one cylinder/,
  };
  for (const of of cases) {
    it(`refuses no load that runs, and says why the others are refused: ${of.name}`, () => {
      const [display, topology] = [displayOf(of.faces), topologyOf(of)];
      for (const load of of.loads) {
        const said = bearingChecks(setup([pin(load.faces, load.force)]), topology, display);
        const at = `${load.outcome} faces ${load.faces} force ${load.force}`;
        if (load.outcome === "runs") {
          expect(said, at).toEqual([]);
          continue;
        }
        // Between the generator's limit and the wider one here the generator tells it, after Run.
        if ((load.outcome === "axial" && load.axial < AXIAL_HELD) || (load.outcome === "sideways" && load.sideways < SIDEWAYS_HELD)) continue;
        expect(said, at).toHaveLength(1);
        expect(said[0], at).toMatchObject({ item: "pin", severity: "error", id: "loads:bearing:pin" });
        expect(said[0]?.message, at).toMatch(TOLD[load.outcome] as RegExp);
        // How far it pushes across the force is the generator's figure, to the display mesh's facets.
        if (load.outcome === "sideways") {
          const share = Number(/\(([\d.,e]+) % of the force\)/.exec(said[0]?.message ?? "")?.[1]?.replace(",", "")) / 100;
          expect(Math.abs(share - load.sideways), at).toBeLessThan(0.02 * Math.max(load.sideways, 0.1));
        }
      }
    });
  }

  it("is held to loads that run and to loads refused for every reason", () => {
    const outcomes = cases.flatMap((c) => c.loads.map((l) => l.outcome));
    expect([...new Set(outcomes)].sort()).toEqual(["axial", "none", "runs", "sideways", "two_cylinders"]);
    expect(outcomes.filter((o) => o === "runs").length).toBeGreaterThan(40);
  });
});

describe("what the check says of a bearing load that cannot be carried", () => {
  const whole = part("a whole ring");
  it("names the load and offers a Force for a force along the axis", () => {
    expect(words(whole, pin([1], [0, 0, -2], {}, "kN"))).toBe(
      'Bearing load "Pin" acts along the axis of its faces, (0, 0, 1). A bearing\'s pressure is at right angles to the axis, so it cannot carry this force. ' +
        "Use a Force on the same faces or on the shoulder that takes it, or enter a force at right angles to the axis.",
    );
  });

  it("gives the axial part in the unit it was entered in", () => {
    expect(words(whole, pin([1], [3, 0, 4], {}, "kN"))).toBe(
      'Bearing load "Pin" has a part of 4 kN along the axis of its faces, (0, 0, 1). A bearing\'s pressure is at right angles to the axis, so it cannot carry that part. ' +
        "Enter here only the force at right angles to the axis, and the axial part as a Force on the same faces or on the shoulder that takes it.",
    );
  });

  it("offers a Force where a notch cuts the faces", () => {
    expect(words(part("a bore with a notch"), pin([1], [1000, 0, 0]))).toMatch(
      /^Bearing load "Pin" would also push sideways, by [\d.]+ N \([\d.]+ % of the force\), because its faces do not reach evenly round the side the force pushes on: a notch, a slot or a hole cuts them, or a part of the bore is missing\. Use a Force on the same faces, which acts in the direction entered whatever their shape, or check the force's direction\.$/,
    );
  });

  it("names the rest of the bore where the load is on one of its two faces", () => {
    const halves = part("a bore in two faces");
    expect(words(halves, pin([1], [1000, 0, 0]))).toMatch(/because it is on a part of the bore only\. Add face 7, the rest of the bore\.$/);
    expect(words(halves, pin([1, 7], [1000, 0, 0]))).toBeNull();
    // The force points to the face the load is not on.
    expect([90, 270].map((a) => words(halves, pin([1], [Math.round(Math.cos((a * Math.PI) / 180)) * 1000, Math.sin((a * Math.PI) / 180) * 1000, 0])))).toContain(
      'Bearing load "Pin" points away from the face it is on, so it pushes on none of the bore. Add face 7, the rest of the bore, or reverse the force.',
    );
  });

  it("says a shaft is pushed on the side its force points away from", () => {
    const half = part("half a bore off every axis");
    const none = half.loads.find((l) => l.outcome === "none" && l.faces[0] === 2);
    expect(words(half, pin([2], none?.force ?? []))).toBe(
      'Bearing load "Pin" points towards the face it is on, and a shaft is pushed on the side its force points away from, so it pushes on none of the shaft. ' +
        "Reverse the force, or pick the faces on the other side.",
    );
  });

  it("tells a bore and a shaft of one size apart, and two cylinders", () => {
    expect(words(whole, pin([1, 2], [1000, 0, 0]))).toBe(
      'Bearing load "Pin": faces 1 and 2 do not lie on one cylinder, so they have no common axis for a bearing. ' +
        "Give each bore or shaft a bearing load of its own, or use a Force on all of these faces.",
    );
    // A pin's face in the bore it fits: the same cylinder, the body on its other side.
    const [bore] = whole.faces;
    if (bore === undefined) throw new Error("The ring has no bore.");
    const fitted: Drawn = { ...bore, tag: 3, triangles: bore.triangles.map(([a, b, c]) => [a, c, b]) };
    expect(words({ ...whole, faces: [bore, fitted] }, pin([1, 3], [1000, 0, 0]))).toBe(
      'Bearing load "Pin" is on a bore (face 1) and on a shaft (face 3) at once, which the force would push on opposite sides. Keep the faces of one of them.',
    );
  });

  it("refuses a flat face and a force of zero, as the generator does", () => {
    const flat = topologyOf(whole, "plane");
    expect(bearingChecks(setup([pin([1], [1000, 0, 0])]), flat, displayOf(whole.faces))[0]?.message).toBe(
      'Bearing load "Pin" is on face 1, which is flat, and a bearing\'s pressure needs the cylindrical faces of a bore or shaft. Use a Force on flat faces.',
    );
    expect(words(whole, pin([1], [0, 0, 0]))).toBe('Bearing load "Pin" is zero. Enter the force the bearing carries.');
  });

  it("reads the force in the load's own coordinate system", () => {
    const system = {
      id: "cs-1",
      type: "cartesian" as const,
      name: "Turned",
      origin: { x: { value: 0, unit: "m" }, y: { value: 0, unit: "m" }, z: { value: 0, unit: "m" } },
      xDirection: { x: 0, y: 0, z: 1 },
      xyDirection: { x: 1, y: 0, z: 0 },
    };
    const turned = { coordinateSystem: "cs-1" };
    // The system's x is the bore's axis, its y at right angles to it.
    expect(words(whole, pin([1], [1000, 0, 0], turned), { coordinateSystems: [system] })).toMatch(/acts along the axis/);
    expect(words(whole, pin([1], [0, 1000, 0], turned), { coordinateSystems: [system] })).toBeNull();
  });
});

describe("what the check leaves to the deck generator", () => {
  const whole = part("a whole ring");
  const along = pin([1], [0, 0, 1000]);
  it("says nothing while the load is not complete, or cannot be read", () => {
    expect(check(whole, pin([1], [0, null, 1000]))).toEqual([]);
    expect(check(whole, pin([], [0, 0, 1000]))).toEqual([]);
    expect(check(whole, pin([1], [0, 0, 1000], {}, "furlong"))).toEqual([]);
    expect(check(whole, { ...along, coordinateSystem: "gone" })).toEqual([]);
    // A face the display mesh does not hold, and no display mesh at all.
    expect(check(whole, pin([99], [0, 0, 1000]))).toEqual([]);
    expect(bearingChecks(setup([along]), topologyOf(whole), null)).toEqual([]);
  });

  it("reads a CAD cylinder whose edges the file writes a little off it, and leaves one farther off", () => {
    // The points of one end moved out by a share of the radius, as a loosely written edge is drawn.
    const loose = (share: number): Part => ({
      ...whole,
      faces: whole.faces.map((f) => {
        const end = Math.min(...f.points.map((p) => p[2]));
        return { ...f, points: f.points.map(([x, y, z]) => (z === end ? [x * (1 + share), y * (1 + share), z] : [x, y, z])) };
      }),
    });
    expect(words(loose(1e-3), along)).toMatch(/acts along the axis/);
    expect(check(loose(1e-3), pin([1], [1000, 0, 0]))).toEqual([]);
    expect(check(loose(0.05), along)).toEqual([]);
    // A free-form face is held to the points' own precision.
    expect(bearingChecks(setup([along]), topologyOf(whole, "bspline"), displayOf(loose(1e-3).faces))).toEqual([]);
    expect(bearingChecks(setup([along]), topologyOf(whole, "bspline"), displayOf(whole.faces))).toHaveLength(1);
  });

  it("does not judge a face two bodies share, whose side the triangles do not say", () => {
    const shared = { ...topologyOf(part("half a bore")), faces: [{ tag: 1, type: "cylinder", bodies: [1, 2] }] };
    const half = part("half a bore");
    expect(bearingChecks(setup([pin([1], [1000, 0, 0])]), shared, displayOf(half.faces))).toEqual([]);
    // Its axis is known all the same.
    expect(bearingChecks(setup([along]), shared, displayOf(half.faces))).toHaveLength(1);
  });

  it("says nothing of a suppressed load, nor in an analysis without loads", () => {
    expect(check(whole, { ...along, suppressed: true })).toEqual([]);
    expect(check(whole, along, { analysis: "modal" })).toEqual([]);
    expect(check(whole, along, { analysis: "steady_thermal" })).toEqual([]);
    expect(check(whole, along, { analysis: "thermal_stress" })).toHaveLength(1);
  });

  it("says one thing for each load that needs it", () => {
    const loads = [along, pin([1], [1000, 0, 0], { id: "good" }), { ...along, id: "second", name: "Second" }];
    expect(bearingChecks(setup(loads), topologyOf(whole), displayOf(whole.faces)).map((m) => m.item)).toEqual(["pin", "second"]);
  });
});
