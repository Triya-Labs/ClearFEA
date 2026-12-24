// SPDX-License-Identifier: AGPL-3.0-or-later
// Which symbols a setup's supports and loads are given, where they stand and which way they point
// (M22.22, ADR-401), on a block and on a cylinder with a bore. Every place and direction expected
// is worked by hand from the shape, against what the deck generator writes for the same item.

import { emptySimulationSpec, type Load, loadKinds, loadsTaken, type SimulationSpec, type Support, supportKinds, type Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import { type Glyph, type ItemSymbols, openItems, type SymbolTopology, symbolsOf, tinted } from "../src/viewer/symbols";
import { boxesOf, boxPatches, cylinderPatches, meshOfPatches } from "./massModels";

type Patches = Parameters<typeof meshOfPatches>[0];

/** A geometry of these patches, all of one body: each edge given joins the faces it names. */
function geometryOf(patches: Patches, types: Record<number, string>, edges: { tag: number; points: number[]; faces: number[] }[] = []) {
  const mesh: DisplayMesh = meshOfPatches(patches);
  const boxes = boxesOf(patches);
  const faces = patches.map(({ tag, positions, triangles }) => {
    let area = 0;
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => positions.slice(3 * (triangles[t + k] ?? 0), 3 * (triangles[t + k] ?? 0) + 3)) as [number[], number[], number[]];
      const [u, v] = [b.map((x, i) => x - (a[i] ?? 0)), c.map((x, i) => x - (a[i] ?? 0))] as [number[], number[]];
      const cross = [0, 1, 2].map((i) => (u[(i + 1) % 3] ?? 0) * (v[(i + 2) % 3] ?? 0) - (u[(i + 2) % 3] ?? 0) * (v[(i + 1) % 3] ?? 0));
      area += Math.hypot(...cross) / 2;
    }
    return { tag, type: types[tag] ?? "plane", bodies: [1], area, bbox: boxes.get(tag) } as unknown as Topology["faces"][number];
  });
  const topology: SymbolTopology = {
    faces: new Map(faces.map((f) => [f.tag, f])),
    edges: edges.map(({ points, ...edge }) => {
      const metres = points.map((c) => c / 1000);
      let length = 0;
      for (let k = 3; k < metres.length; k += 3) length += Math.hypot(...[0, 1, 2].map((i) => (metres[k + i] ?? 0) - (metres[k - 3 + i] ?? 0)));
      return { ...edge, points: metres, length, bbox: [0, 0, 0, 0, 0, 0] };
    }) as unknown as Topology["edges"],
  };
  return { mesh, topology };
}

/** 200 x 100 x 40 mm: faces 1 x-, 2 x+, 3 y-, 4 y+, 5 z-, 6 z+; edge 1 is the top of face 2, edge 2 joins faces 4 and 1. */
const BLOCK = geometryOf(boxPatches([0, 0, 0], [200, 100, 40], 1), {}, [
  { tag: 1, points: [200, 100, 0, 200, 100, 40], faces: [2, 4] },
  { tag: 2, points: [0, 100, 0, 0, 100, 40], faces: [1, 4] },
]);

/** A bore of radius 20 mm along z, 60 long (face 13, wound into its hole), and the shaft of the same size (face 3) apart from it. */
const bore = cylinderPatches(20, 60, 48).map((p) => ({
  ...p,
  tag: p.tag + 10,
  positions: p.positions.map((c, k) => (k % 3 === 0 ? c + 0.1 : c)),
}));
const ROUND = {
  shaft: geometryOf(cylinderPatches(20, 60, 48), { 3: "cylinder" }),
  bore: (() => {
    const wall = bore.filter((p) => p.tag === 13).map((p) => ({ ...p, triangles: p.triangles.flatMap((_, k, all) => (k % 3 === 0 ? [all[k] ?? 0, all[k + 2] ?? 0, all[k + 1] ?? 0] : [])) }));
    return geometryOf([...boxPatches([50, -50, 0], [150, 50, 60], 1), ...wall], { 13: "cylinder" });
  })(),
};

const q = (value: number, unit: string) => ({ value, unit });
const xyz = (x: number, y: number, z: number, unit: string) => ({ x: q(x, unit), y: q(y, unit), z: q(z, unit) });
const base = emptySimulationSpec("00000000-0000-4000-8000-000000000001", { bodies: [{ tag: 1 }] } as unknown as Topology);
const setup = (over: Partial<SimulationSpec>): SimulationSpec => ({ ...base, supports: [], loads: [], ...over });

const item = <T extends Support | Load>(rest: Omit<T, "id" | "name">, id = "item"): T => ({ id, name: "Item", ...rest }) as T;
const support = (rest: Record<string, unknown>) => item<Support>(rest as never);
const load = (rest: Record<string, unknown>) => item<Load>(rest as never);

function only(spec: SimulationSpec, on: { mesh: DisplayMesh; topology: SymbolTopology } = BLOCK): ItemSymbols {
  const items = symbolsOf(spec, on.topology, on.mesh);
  expect(items).toHaveLength(1);
  return items[0] as ItemSymbols;
}
const loaded = (rest: Record<string, unknown>, on = BLOCK, over: Partial<SimulationSpec> = {}) => only(setup({ loads: [load(rest)], ...over }), on);
const held = (rest: Record<string, unknown>, on = BLOCK) => only(setup({ supports: [support(rest)] }), on);

const near = (a: readonly number[], b: readonly number[], digits = 6) => {
  a.forEach((c, i) => {
    expect(c).toBeCloseTo(b[i] ?? Number.NaN, digits);
  });
};
const all = (glyphs: readonly Glyph[], shape: string) => {
  expect(glyphs.length).toBeGreaterThan(0);
  for (const glyph of glyphs) expect(glyph.shape).toBe(shape);
};

describe("a force", () => {
  it("is one arrow that pushes with its tip on the middle of a face it presses on", () => {
    const { glyphs, value, family } = loaded({ type: "force", faces: [4], ...xyz(0, -3, 0, "kN") });
    expect(glyphs).toHaveLength(1);
    const [arrow] = glyphs as [Glyph];
    expect(arrow).toMatchObject({ shape: "force", end: "tip", faces: [4] });
    near(arrow.at, [0.1, 0.1, 0.02], 2);
    near(arrow.along, [0, -1, 0]);
    expect([value, family]).toEqual(["3 kN", "load"]);
    // A component left empty is stored as 0 in the field's own unit (ADR-400): the label keeps the unit typed.
    const typed = { x: q(0, "N"), y: q(-3, "kN"), z: q(0, "N") };
    expect(loaded({ type: "force", faces: [4], ...typed }).value).toBe("3 kN");
  });

  it("pulls with its tail on the face, and slides along one it is level with", () => {
    expect(loaded({ type: "force", faces: [2], ...xyz(5, 0, 0, "N") }).glyphs[0]).toMatchObject({ end: "tail", along: [1, 0, 0] });
    const [shear] = loaded({ type: "force", faces: [4], ...xyz(0, 0, 5, "N") }).glyphs as [Glyph];
    expect(shear).toMatchObject({ end: "middle", along: [0, 0, 1] });
    near(shear.normal ?? [], [0, 1, 0]);
  });

  it("is along the axes of its coordinate system: x of a system turned a quarter turn is the global y", () => {
    const turned = { id: "cs", type: "cartesian", name: "Turned", origin: xyz(0, 0, 0, "mm"), xDirection: { x: 0, y: 1, z: 0 }, xyDirection: { x: -1, y: 0, z: 0 } } as const;
    const systems = { coordinateSystems: [turned] } as unknown as Partial<SimulationSpec>;
    near(loaded({ type: "force", faces: [4], coordinateSystem: "cs", ...xyz(7, 0, 0, "N") }, BLOCK, systems).glyphs[0]?.along ?? [], [0, 1, 0]);
    // A system that is gone gives no direction: a dot, not a guess.
    all(loaded({ type: "force", faces: [4], coordinateSystem: "gone", ...xyz(7, 0, 0, "N") }).glyphs, "dot");
  });

  it("on faces apart is an arrow on each, its value said to be in all; on faces that meet it is one", () => {
    const apart = loaded({ type: "force", faces: [1, 2], ...xyz(0, 0, 8, "N") });
    expect(apart.glyphs).toHaveLength(2);
    expect(apart.value).toBe("8 N in all");
    const joined = loaded({ type: "force", faces: [2, 4], ...xyz(0, 0, 8, "N") });
    expect(joined.glyphs).toHaveLength(1);
    expect(joined.value).toBe("8 N");
  });

  it("bears on the side of a bore it pushes on, and of a shaft on the side it comes from", () => {
    // The bore's axis is at x = 100 mm: a pull along +x presses its wall at x = 120.
    const [pin] = loaded({ type: "force", faces: [13], ...xyz(1, 0, 0, "kN") }, ROUND.bore).glyphs as [Glyph];
    near(pin.at, [0.12, 0, 0.03], 2);
    expect(pin.end).toBe("tip");
    // The shaft's is at x = 0: a push along +x meets it at x = -20.
    const [push] = loaded({ type: "force", faces: [3], ...xyz(1, 0, 0, "kN") }, ROUND.shaft).glyphs as [Glyph];
    near(push.at, [-0.02, 0, 0.03], 2);
  });

  it("along a bore's axis stands on the axis, in the opening, not on one side of the wall", () => {
    const [arrow] = loaded({ type: "force", faces: [13], ...xyz(0, 0, 1, "kN") }, ROUND.bore).glyphs as [Glyph];
    near(arrow.at, [0.1, 0, 0.03], 3);
  });

  it("on edges is a row of arrows along them with the edges drawn, and on a vertex one at it", () => {
    const edge = loaded({ type: "force", faces: [], edges: [1], ...xyz(0, -1, 0, "N") });
    all(edge.glyphs, "arrow");
    for (const { at } of edge.glyphs) near(at.slice(0, 2), [0.2, 0.1]);
    expect(edge.lines).toHaveLength(1);
    expect([...(edge.lines[0]?.points ?? [])].map((c) => Math.round(c * 1000))).toEqual([200, 100, 0, 200, 100, 40]);
    const vertex = loaded({ type: "force", faces: [], points: [xyz(200, 100, 40, "mm")], ...xyz(0, 0, 1, "N") });
    expect(vertex.glyphs).toHaveLength(1);
    near(vertex.glyphs[0]?.at ?? [], [0.2, 0.1, 0.04]);
    // The three faces that meet there: x+, y+ and z+.
    expect([...(vertex.glyphs[0]?.faces ?? [])].sort()).toEqual([2, 4, 6]);
  });

  it("without its components, or with none but zeros, is a dot where it acts and says so", () => {
    const unset = loaded({ type: "force", faces: [4], x: null, y: null, z: null });
    all(unset.glyphs, "dot");
    expect(unset.value).toBe("no value yet");
    all(loaded({ type: "force", faces: [4], ...xyz(0, 0, 0, "N") }).glyphs, "dot");
  });
});

describe("pressures", () => {
  it("push into the body where positive and away from it where negative, square to every face", () => {
    const pushed = loaded({ type: "pressure", faces: [2, 4], magnitude: q(4, "MPa") });
    all(pushed.glyphs, "arrow");
    for (const { along, normal, end, share } of pushed.glyphs) {
      near(along, (normal ?? []).map((c) => -c));
      expect([end, share]).toEqual(["tip", 1]);
    }
    expect(new Set(pushed.glyphs.flatMap((g) => g.faces))).toEqual(new Set([2, 4]));
    for (const { along, normal, end } of loaded({ type: "pressure", faces: [2], magnitude: q(-4, "MPa") }).glyphs) {
      near(along, normal ?? []);
      expect(end).toBe("tail");
    }
  });

  it("inside a bore push outwards, away from its axis", () => {
    for (const { at, along } of loaded({ type: "pressure", faces: [13], magnitude: q(1, "MPa") }, ROUND.bore).glyphs) {
      const [x, y] = [at[0] - 0.1, at[1]];
      expect(Math.hypot(x, y)).toBeCloseTo(0.02, 4);
      near(along, [x / 0.02, y / 0.02, 0], 3);
    }
  });

  it("of a fluid grow with the depth below its surface, and there are none above it", () => {
    // Water to y = 50 mm on the face x-, gravity down: arrows along +x below y = 50 only.
    const fluid = { type: "hydrostatic", faces: [1], fluidDensity: q(1000, "kg/m³"), gravity: xyz(0, -9.81, 0, "m/s²"), freeSurface: xyz(0, 50, 0, "mm") };
    const { glyphs } = loaded(fluid);
    all(glyphs, "arrow");
    for (const { at, along } of glyphs) {
      expect(at[1]).toBeLessThan(0.05);
      near(along, [1, 0, 0]);
    }
    const byDepth = [...glyphs].sort((a, b) => a.at[1] - b.at[1]);
    expect(byDepth[0]?.share).toBe(1);
    expect(byDepth.at(-1)?.share).toBeLessThan(1);
  });

  it("by a formula turn over where the formula changes sign, in its own units", () => {
    // Positive for x over 100 mm on the top face: down there, up on the other half.
    const { glyphs, value } = loaded({ type: "pressure_formula", faces: [4], formula: { expression: "x - 100", lengthUnit: "mm", unit: "MPa" } });
    expect(new Set(glyphs.map((g) => Math.sign(g.at[0] - 0.1) === -Math.sign(g.along[1])))).toEqual(new Set([true]));
    expect(new Set(glyphs.map((g) => g.along[1]))).toEqual(new Set([1, -1]));
    expect(value).toBe("x - 100 MPa");
    // While it is being typed it cannot be read, which is no reason to draw nothing or to fail.
    all(loaded({ type: "pressure_formula", faces: [4], formula: { expression: "x -", lengthUnit: "mm", unit: "MPa" } }).glyphs, "dot");
  });
});

describe("the other loads", () => {
  it("a bearing load is its force and a pressure on the half of the bore it pushes on, falling to the sides", () => {
    const { glyphs } = loaded({ type: "bearing", faces: [13], ...xyz(2, 0, 0, "kN") }, ROUND.bore);
    expect(glyphs.filter((g) => g.shape === "force")).toHaveLength(1);
    const field = glyphs.filter((g) => g.shape === "arrow");
    expect(field.length).toBeGreaterThan(1);
    for (const { at, along, share } of field) {
      expect(at[0]).toBeGreaterThan(0.1);
      const cosine = (at[0] - 0.1) / 0.02;
      expect(along[0]).toBeCloseTo(cosine, 3);
      expect(share).toBeLessThanOrEqual(1);
    }
    const sides = [...field].sort((a, b) => a.at[0] - b.at[0]);
    expect(sides[0]?.share).toBeLessThan(sides.at(-1)?.share ?? 0);
  });

  it("a remote load is drawn at its point: the force, the moment's turn about its own axis, and lines to the faces", () => {
    const { glyphs, lines, value } = loaded({ type: "remote", faces: [2], point: xyz(300, 50, 20, "mm"), force: xyz(0, -1, 0, "kN"), moment: xyz(2, 0, 0, "kN·m") });
    const named = Object.fromEntries(glyphs.map((g) => [g.shape, g]));
    near(named.force?.at ?? [], [0.3, 0.05, 0.02]);
    near(named.force?.along ?? [], [0, -1, 0]);
    near(named.turn?.along ?? [], [1, 0, 0]);
    // On its axis through the point, on the side away from the block.
    near(named.turn?.at.slice(1) ?? [], [0.05, 0.02]);
    expect(named.turn?.at[0]).toBeGreaterThan(0.3);
    expect(named.point).toBeDefined();
    const ends = [...(lines[0]?.points ?? [])];
    expect(ends.length).toBeGreaterThan(0);
    for (let k = 0; k < ends.length; k += 6) {
      near(ends.slice(k, k + 3), [0.3, 0.05, 0.02]);
      expect(ends[k + 3]).toBeCloseTo(0.2, 6);
    }
    expect(value).toBe("1 kN, 2 kN·m");
  });

  it("gravity and an acceleration point as entered and stand beside the model, apart from each other", () => {
    const both = symbolsOf(
      setup({ loads: [item<Load>({ type: "gravity", ...xyz(0, -9.81, 0, "m/s²") } as never, "g"), item<Load>({ type: "acceleration", ...xyz(0, -3, 0, "m/s²") } as never, "a")] }),
      BLOCK.topology,
      BLOCK.mesh,
    );
    const [g, a] = both.map((i) => i.glyphs[0]) as [Glyph, Glyph];
    near(g.along, [0, -1, 0]);
    near(a.along, [0, -1, 0]);
    for (const { at } of [g, a]) expect(at[0] < 0 || at[0] > 0.2).toBe(true);
    expect(Math.hypot(...g.at.map((c, i) => c - (a.at[i] ?? 0)))).toBeGreaterThan(0.2);
  });

  it("a rotation is its axis, through the point given, with a turn about it", () => {
    const { glyphs, lines } = loaded({ type: "centrifugal", angularVelocity: q(3000, "rpm"), axisPoint: xyz(100, 50, 0, "mm"), axisDirection: { x: 0, y: 0, z: 2 } });
    all(glyphs, "turn");
    near(glyphs[0]?.along ?? [], [0, 0, 1]);
    const line = [...(lines[0]?.points ?? [])];
    near([line[0] ?? 0, line[1] ?? 0, line[3] ?? 0, line[4] ?? 0], [0.1, 0.05, 0.1, 0.05]);
    // Past the model at both ends.
    expect(Math.min(line[2] ?? 0, line[5] ?? 0)).toBeLessThan(0);
    expect(Math.max(line[2] ?? 0, line[5] ?? 0)).toBeGreaterThan(0.04);
  });

  it("thermal loads have marks of their own, heat drawn into the body where it goes in", () => {
    const thermal = { analysis: "steady_thermal" } as const;
    const shapeOf = (rest: Record<string, unknown>) => {
      const drawn = loaded(rest, BLOCK, thermal);
      expect(drawn.family).toBe("heat");
      return drawn;
    };
    all(shapeOf({ type: "fixed_temperature", faces: [1], temperature: q(20, "°C") }).glyphs, "thermometer");
    all(shapeOf({ type: "convection", faces: [4], coefficient: q(10, "W/(m²·K)"), ambientTemperature: q(25, "°C") }).glyphs, "convection");
    all(shapeOf({ type: "radiation", faces: [4], emissivity: 0.9, ambientTemperature: q(25, "°C") }).glyphs, "radiation");
    all(shapeOf({ type: "insulated", faces: [4] }).glyphs, "insulated");
    const flux = shapeOf({ type: "heat_flux", faces: [4], flux: q(-100, "W/m²") });
    all(flux.glyphs, "heat");
    near(flux.glyphs[0]?.along ?? [], [0, 1, 0]);
    const made = shapeOf({ type: "heat_generation", bodies: [1], power: q(5, "W/m³") });
    all(made.glyphs, "burst");
    expect([...made.faces].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("supports", () => {
  it("stand on the face, away from the body", () => {
    for (const [type, shape] of [["fixed", "fixed"], ["frictionless", "roller"], ["symmetry", "symmetry"], ["elastic", "spring"]]) {
      const { glyphs, family } = held({ type, faces: [1], ...(type === "elastic" ? { stiffness: q(5, "N/mm³") } : {}) });
      all(glyphs, shape ?? "");
      expect(family).toBe("support");
      for (const { at, along } of glyphs) {
        expect(at[0]).toBeCloseTo(0, 6);
        near(along, [-1, 0, 0]);
      }
    }
  });

  it("a prescribed displacement marks each direction held, points along one that is moved and leaves a free one out", () => {
    const { glyphs, value } = held({ type: "displacement", faces: [2], x: q(0, "mm"), y: "free", z: q(-1, "mm") });
    const holds = glyphs.filter((g) => g.shape === "hold");
    const moves = glyphs.filter((g) => g.shape === "arrow");
    expect(holds.length).toBe(moves.length);
    for (const { along } of holds) near(along, [1, 0, 0]);
    for (const { along } of moves) near(along, [0, 0, -1]);
    expect(value).toBe("x 0, y free, z -1 mm");
  });

  it("a cylindrical support marks the directions it holds, about the face's own axis", () => {
    const { glyphs, value } = held({ type: "cylindrical", faces: [3], radial: "fixed", tangential: "free", axial: "fixed" }, ROUND.shaft);
    all(glyphs, "hold");
    const axial = glyphs.filter((g) => Math.abs(g.along[2]) > 0.99);
    const radial = glyphs.filter((g) => Math.abs(g.along[2]) < 0.01);
    expect(axial.length).toBe(radial.length);
    expect(axial.length + radial.length).toBe(glyphs.length);
    for (const { at, along } of radial) near(along, [at[0] / 0.02, at[1] / 0.02, 0], 3);
    expect(value).toBe("radial, axial held");
  });

  it("on edges stand along them, turned out between the faces that meet there", () => {
    const { glyphs, lines } = held({ type: "fixed", faces: [], edges: [1] });
    all(glyphs, "fixed");
    for (const { along } of glyphs) near(along, [Math.SQRT1_2, Math.SQRT1_2, 0], 4);
    expect(lines).toHaveLength(1);
  });
});

describe("what is drawn", () => {
  const push = (id: string, over: Record<string, unknown> = {}) => item<Load>({ type: "force", faces: [4], ...xyz(0, -1, 0, "N"), ...over } as never, id);
  const fixed = (id: string, over: Record<string, unknown> = {}) => item<Support>({ type: "fixed", faces: [1], ...over } as never, id);
  const ids = (spec: SimulationSpec) => symbolsOf(spec, BLOCK.topology, BLOCK.mesh).map((i) => i.id);

  it("is what the solver gets: no suppressed item, none the analysis does not take, none on nothing yet", () => {
    expect(ids(setup({ supports: [fixed("s1"), fixed("s2", { suppressed: true })], loads: [push("l1"), push("l2", { suppressed: true })] }))).toEqual(["s1", "l1"]);
    expect(ids(setup({ analysis: "steady_thermal", supports: [fixed("s1")], loads: [push("l1")] }))).toEqual([]);
    expect(ids(setup({ analysis: "modal", supports: [fixed("s1")], loads: [push("l1")] }))).toEqual(["s1"]);
    expect(ids(setup({ supports: [fixed("s1", { faces: [] })], loads: [push("l1", { faces: [] })] }))).toEqual([]);
    // A face the geometry does not have, from a setup on another one.
    expect(ids(setup({ loads: [push("l1", { faces: [99] })] }))).toEqual([]);
  });

  it("is spread over a face without crowding it: at least one mark a face, sixty an item at most", () => {
    const marks = (faces: number[]) => held({ type: "fixed", faces }).glyphs;
    expect(marks([1]).length).toBeGreaterThan(1);
    const everywhere = marks([1, 2, 3, 4, 5, 6]);
    expect(everywhere.length).toBeLessThanOrEqual(60);
    expect(new Set(everywhere.flatMap((g) => g.faces)).size).toBe(6);
    // Marks of one face keep apart: none within a third of the room it was given of another.
    const flat = marks([6]);
    flat.forEach((a, i) => {
      flat.slice(i + 1).forEach((b) => {
        expect(Math.hypot(...a.at.map((c, k) => c - (b.at[k] ?? 0)))).toBeGreaterThan(a.room / 3);
      });
    });
  });

  it("is the same every time for the same setup", () => {
    const spec = setup({ supports: [fixed("s1", { faces: [1, 3, 5] })], loads: [push("l1")] });
    expect(symbolsOf(spec, BLOCK.topology, { ...BLOCK.mesh })).toEqual(symbolsOf(spec, BLOCK.topology, BLOCK.mesh));
  });

  it("has a mark for every kind of support and load, also with nothing entered in it yet", () => {
    const none = { x: null, y: null, z: null };
    const blank = {
      ...none, faces: [1], edges: [1], bodies: [1], stiffness: null, magnitude: null, force: none, moment: none, point: none, gravity: none,
      freeSurface: none, axisPoint: none, axisDirection: none, formula: { expression: "", lengthUnit: "mm", unit: "MPa" }, fluidDensity: null,
      angularVelocity: null, change: null, temperature: null, flux: null, flow: null, power: null, coefficient: null, ambientTemperature: null,
      emissivity: null, radial: "free", tangential: "free", axial: "free",
    };
    const analyses = ["linear_static", "steady_thermal"] as const;
    for (const type of Object.keys(supportKinds)) expect([type, held({ ...blank, type }).glyphs.length > 0]).toEqual([type, true]);
    for (const type of Object.keys(loadKinds) as Load["type"][]) {
      const analysis = analyses.find((a) => loadsTaken(a).includes(type)) ?? "linear_static";
      const drawn = symbolsOf(setup({ analysis, loads: [load({ ...blank, type })] }), BLOCK.topology, BLOCK.mesh);
      // With no direction there is nothing to draw of a load on the whole model.
      expect([type, drawn.length]).toEqual([type, ["gravity", "acceleration", "centrifugal"].includes(type) ? 0 : 1]);
    }
  });
});

describe("the open row of the tree", () => {
  const spec = setup({ supports: [item<Support>({ type: "fixed", faces: [1] } as never, "s1")], loads: [load({ type: "force", faces: [4], ...xyz(0, 1, 0, "N") })] });

  it("brings one item forward, or its whole group, and nothing for any other row", () => {
    expect(openItems(spec, "s1")).toEqual(new Set(["s1"]));
    expect(openItems(spec, "loads")).toEqual(new Set(["item"]));
    expect(openItems(spec, "supports")).toEqual(new Set(["s1"]));
    expect(openItems(spec, "materials")).toBeNull();
    expect(openItems(setup({}), "loads")).toBeNull();
  });
});

it("tints a face by a share of the way to the colour laid over it", () => {
  expect(tinted("#000000", "#ff8000", 0.5)).toBe("#804000");
  expect(tinted("#123456", "#ffffff", 0)).toBe("#123456");
});
