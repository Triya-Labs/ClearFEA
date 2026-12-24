// SPDX-License-Identifier: AGPL-3.0-or-later
// The sanity ranges and unit pitfall guards before a run, and the list of Warnings the run is held
// to (M21.8, ADR-310).
import { describe, expect, it } from "vitest";
import rigidWords from "../fixtures/rigid-modes-words.json";
import intersectionWords from "../fixtures/self-intersection-words.json";
import fixture from "../fixtures/simulation-v1.json";
import {
  acknowledgedWords,
  type CheckTopology,
  type HeldCheck,
  heldFaceChecks,
  type MeshQuality,
  rigidBodyModes,
  rigidModesWords,
  runChecks,
  type SimulationSpec,
  sanityChecks,
  scaleSetup,
  selfIntersectionWarning,
  shortNumber,
  unacknowledged,
  validateSimulationSpec,
  wordsFingerprint,
} from "../src";

// A 100 × 40 × 20 mm block: face 1 at x = 0, faces 2 and 3 its top and an end, 0.002 m² and 0.0008 m².
const topology: CheckTopology = {
  bodies: [{ tag: 1 }],
  faces: [
    { tag: 1, bodies: [1], area: 0.0008, bbox: [0, 0, 0, 0, 0.04, 0.02] },
    { tag: 2, bodies: [1], area: 0.004, bbox: [0, 0, 0.02, 0.1, 0.04, 0.02] },
    { tag: 3, bodies: [1], area: 0.0008, bbox: [0.1, 0, 0, 0.1, 0.04, 0.02] },
  ],
  size: Math.hypot(0.1, 0.04, 0.02),
};

function spec(): SimulationSpec {
  const checked = validateSimulationSpec(JSON.parse(JSON.stringify(fixture)));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

type Material = SimulationSpec["materials"][0];
const withMaterial = (s: SimulationSpec, change: Partial<Material>): SimulationSpec => ({
  ...s,
  materials: [{ ...(s.materials[0] as Material), ...change }],
});
const ids = (s: SimulationSpec) => sanityChecks(s, topology).map((c) => c.id);
const words = (s: SimulationSpec) => sanityChecks(s, topology).map((c) => c.message);

describe("sanity ranges on material values (SPEC 6.4)", () => {
  it("finds nothing out of range in the shared fixture", () => {
    expect(sanityChecks(spec(), topology)).toEqual([]);
  });

  it("warns of Young's modulus outside 1,000 to 1,000,000 MPa and names the unit it may have meant", () => {
    expect(words(withMaterial(spec(), { youngsModulus: { value: 200, unit: "MPa" } }))).toEqual([
      'Young\'s modulus of material "Structural steel" is 200 MPa, outside 1,000 to 1,000,000 MPa, where metals, ceramics and most plastics lie. If you meant 200 GPa, change its unit. If the material is this flexible, run with it as it is.',
    ]);
    expect(words(withMaterial(spec(), { youngsModulus: { value: 200000, unit: "GPa" } }))[0]).toContain("If you meant 200,000 MPa, change its unit. If the material is this stiff");
    // Rubber: no unit brings 5 MPa inside, so none is named; the Warning still asks.
    expect(words(withMaterial(spec(), { youngsModulus: { value: 0.005, unit: "GPa" } }))[0]).toBe(
      'Young\'s modulus of material "Structural steel" is 0.005 GPa, outside 1 to 1,000 GPa, where metals, ceramics and most plastics lie. If the material is this flexible, run with it as it is.',
    );
  });

  it("guards the density against the tonne per cubic millimetre pitfall where the analysis reads it", () => {
    const modal = { ...withMaterial(spec(), { density: { value: 7.85e-9, unit: "kg/m³" } }), analysis: "modal" as const, loads: [], modes: 6 };
    expect(words(modal)).toEqual([
      'The density of material "Structural steel" is 7.85e-9 kg/m³, outside 10 to 30,000 kg/m³, where solids lie. If you meant 7.85e-9 t/mm³, change its unit.',
    ]);
    expect(words({ ...modal, materials: [{ ...(modal.materials[0] as Material), density: { value: 7850, unit: "t/mm³" } }] })[0]).toContain(
      "If you meant 7,850 kg/m³, change its unit.",
    );
    // A linear static analysis without gravity or a centrifugal load does not read it.
    expect(ids(withMaterial(spec(), { density: { value: 7.85e-9, unit: "kg/m³" } }))).toEqual([]);
  });

  it("warns of thermal expansion outside 0.1 to 100 µm/(m·K) where temperatures act, and takes zero as meant", () => {
    const heated = (alpha: number, unit: string): SimulationSpec => ({
      ...withMaterial(spec(), { thermalExpansion: { value: alpha, unit } }),
      loads: [...spec().loads, { id: "t", type: "temperature", name: "Heat", change: { value: 50, unit: "K" } }],
    });
    expect(words(heated(12, "1/K"))).toEqual([
      'The thermal expansion of material "Structural steel" is 12 1/K, outside 1e-7 to 1e-4 1/K either way, where solids lie. If you meant 12 µm/(m·K), change its unit.',
    ]);
    expect(ids(heated(-1.2e-6, "1/K"))).toEqual([]);
    expect(ids(heated(0, "1/K"))).toEqual([]);
    expect(ids(withMaterial(spec(), { thermalExpansion: { value: 12, unit: "1/K" } }))).toEqual([]);
  });

  it("reads a table's rows where the analysis reads the table", () => {
    const table = {
      ...withMaterial(spec(), {
        youngsModulusTable: {
          temperatureUnit: "°C",
          unit: "GPa",
          rows: [
            { temperature: 20, value: 200 },
            { temperature: 400, value: 0.17 },
          ],
        },
        thermalConductivity: { value: 50, unit: "W/(m·K)" },
        thermalExpansion: { value: 12, unit: "µm/(m·K)" },
      }),
      analysis: "thermal_stress" as const,
    };
    expect(words(table)[0]).toBe(
      'The Young\'s modulus table of material "Structural steel" gives 0.17 GPa in row 2, outside 1 to 1,000 GPa, where metals, ceramics and most plastics lie. If the material is this flexible, run with it as it is.',
    );
  });

  it("warns of a tensile strength below the yield strength (ADR-275)", () => {
    const s = withMaterial(spec(), { yieldStrength: { value: 350, unit: "MPa" }, tensileStrength: { value: 300, unit: "MPa" } });
    expect(words(s)).toEqual([
      'The tensile strength of material "Structural steel" (300 MPa) is below its yield strength (350 MPa). A material\'s tensile strength is at or above its yield strength: check the two values.',
    ]);
    expect(ids(withMaterial(spec(), { yieldStrength: { value: 350, unit: "MPa" }, tensileStrength: { value: 0.45, unit: "GPa" } }))).toEqual([]);
  });

  it("checks only materials a body uses", () => {
    const s = spec();
    const spare = { ...(s.materials[0] as Material), id: "spare", name: "Spare", youngsModulus: { value: 1, unit: "Pa" } };
    expect(ids({ ...s, materials: [...s.materials, spare] })).toEqual([]);
  });
});

describe("load magnitudes and unit pitfalls (SPEC 9.3, 6.5)", () => {
  const yielding = withMaterial(spec(), { yieldStrength: { value: 250, unit: "MPa" } });

  it("warns of a pressure above the yield strength, or without one above a hundredth of the modulus", () => {
    const high = { ...yielding, loads: [{ ...(yielding.loads[0] as SimulationSpec["loads"][0]), magnitude: { value: 300, unit: "MPa" } }] } as SimulationSpec;
    expect(sanityChecks(high, topology)).toEqual([
      {
        item: "pressure-1",
        id: "sanity:pressure-1:magnitude",
        severity: "warning",
        message:
          'Load "Pressure 1" is a pressure of 300 MPa, above the yield strength of material "Structural steel" (250 MPa). A linear analysis does not follow a material past it: check the value and its unit.',
      },
    ]);
    const noYield = { ...high, materials: spec().materials, loads: [{ ...(high.loads[0] as SimulationSpec["loads"][0]), magnitude: { value: 3, unit: "GPa" } }] } as SimulationSpec;
    expect(words(noYield)[0]).toContain('above a hundredth of Young\'s modulus of material "Structural steel" (2 GPa), which makes strains of a percent or more.');
    expect(ids({ ...high, loads: [{ ...(high.loads[0] as SimulationSpec["loads"][0]), magnitude: { value: 10, unit: "MPa" } }] } as SimulationSpec)).toEqual([]);
  });

  it("warns of a force whose mean stress over its faces is above the yield strength", () => {
    const force = (value: number, unit: string): SimulationSpec => ({
      ...yielding,
      loads: [{ id: "f", type: "force", name: "Pull", faces: [3], x: { value, unit }, y: null, z: null }],
    });
    expect(words(force(250, "kN"))).toEqual([
      'Load "Pull" is a force of 250 kN on faces of 800 mm² in all, a mean stress of 313 MPa, above the yield strength of material "Structural steel" (250 MPa). Check the value and its unit.',
    ]);
    expect(ids(force(100, "kN"))).toEqual([]);
  });

  it("warns of gravity typed in m/s² that was meant in mm/s², and the other way", () => {
    const gravity = (value: number, unit: string): SimulationSpec => ({
      ...withMaterial(spec(), { density: { value: 7850, unit: "kg/m³" } }),
      loads: [{ id: "g", type: "gravity", name: "Weight", x: null, y: null, z: { value: -value, unit } }],
    });
    expect(words(gravity(9810, "m/s²"))).toEqual([
      'Load "Weight" is an acceleration of 9,810 m/s², 1,000 times standard gravity, outside a hundredth to 500 times it. If you meant 9,810 mm/s², change the components\' unit.',
    ]);
    expect(words(gravity(9.81, "mm/s²"))[0]).toContain("If you meant 9.81 m/s², change the components' unit.");
    expect(ids(gravity(9.81, "m/s²"))).toEqual([]);
    expect(ids(gravity(9810, "mm/s²"))).toEqual([]);
  });

  it("holds an acceleration to gravity's range, and checks no suppressed load (M21.9)", () => {
    const frame = (value: number, unit: string, suppressed?: true): SimulationSpec => ({
      ...withMaterial(spec(), { density: { value: 7850, unit: "kg/m³" } }),
      loads: [{ id: "a", type: "acceleration", name: "Frame", x: { value, unit }, y: null, z: null, ...(suppressed ? { suppressed } : {}) }],
    });
    expect(words(frame(9810, "m/s²"))).toEqual([
      'Load "Frame" is an acceleration of 9,810 m/s², 1,000 times standard gravity, outside a hundredth to 500 times it. If you meant 9,810 mm/s², change the components\' unit.',
    ]);
    expect(ids(frame(150, "g"))).toEqual([]);
    expect(ids(frame(9810, "m/s²", true))).toEqual([]);
  });

  it("warns of a centrifugal load whose thin-ring stress at the model's edge is above the yield strength, naming rpm", () => {
    const spin = (value: number, unit: string): SimulationSpec => ({
      ...withMaterial(yielding, { density: { value: 7850, unit: "kg/m³" } }),
      loads: [
        {
          id: "w",
          type: "centrifugal",
          name: "Spin",
          angularVelocity: { value, unit },
          axisPoint: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
          axisDirection: { x: 0, y: 0, z: 1 },
        },
      ],
    });
    const fast = words(spin(3000, "rad/s"));
    expect(fast).toHaveLength(1);
    expect(fast[0]).toMatch(/^Load "Spin" turns the model at 3,000 rad\/s, which 108 mm from its axis gives material "Structural steel" a stress of the order of /);
    expect(fast[0]).toContain("If you meant 3,000 rpm, change its unit.");
    expect(ids(spin(3000, "rpm"))).toEqual([]);
    // Too fast typed in rpm: no slower unit (°/s) is offered, which would always pass.
    const rpm = words(spin(60000, "rpm"));
    expect(rpm).toHaveLength(1);
    expect(rpm[0]).not.toContain("If you meant");
  });

  it("takes a turned part's radius from its edges, not its faces' boxes, and holds each material to its own limit", () => {
    // A disc of radius 150 mm about z: its boxes' corners stand 212 mm out, its rim 150 mm.
    const rim = Array.from({ length: 65 }, (_, k) => [0.15 * Math.cos((k * Math.PI) / 32), 0.15 * Math.sin((k * Math.PI) / 32), 0]).flat();
    const disc: CheckTopology = {
      bodies: [{ tag: 1 }, { tag: 2 }],
      faces: [
        { tag: 1, bodies: [1], area: 0.0707, bbox: [-0.15, -0.15, 0, 0.15, 0.15, 0] },
        { tag: 2, bodies: [2], area: 0.0707, bbox: [-0.15, -0.15, 0.01, 0.15, 0.15, 0.01] },
      ],
      edges: [{ tag: 1, faces: [1], points: rim }],
      size: 0.43,
    };
    const steel = { ...(spec().materials[0] as Material), id: "steel", name: "Steel", density: { value: 7850, unit: "kg/m³" }, yieldStrength: { value: 250, unit: "MPa" } };
    const plastic = { ...steel, id: "plastic", name: "Plastic", density: { value: 1200, unit: "kg/m³" }, yieldStrength: { value: 30, unit: "MPa" } };
    const turned = (rpm: number, materials: Material[]): SimulationSpec => ({
      ...spec(),
      materials,
      bodies: [
        { ...(spec().bodies[0] as SimulationSpec["bodies"][0]), tag: 1, material: materials[0]?.id ?? "" },
        { ...(spec().bodies[0] as SimulationSpec["bodies"][0]), tag: 2, material: materials.at(-1)?.id ?? "" },
      ],
      loads: [
        {
          id: "w",
          type: "centrifugal",
          name: "Spin",
          angularVelocity: { value: rpm, unit: "rpm" },
          axisPoint: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
          axisDirection: { x: 0, y: 0, z: 1 },
        },
      ],
    });
    const spinWords = (s: SimulationSpec) => sanityChecks(s, disc).filter((c) => c.id.endsWith(":speed")).map((c) => c.message);
    // 9,000 rpm: ρω²r² of steel at 150 mm is 157 MPa, under 250 MPa (at 212 mm it would be 314 MPa).
    expect(spinWords(turned(9000, [steel]))).toEqual([]);
    expect(spinWords(turned(12000, [steel]))[0]).toMatch(/at 12,000 rpm, which 150 mm from its axis gives material "Steel" a stress of the order of 2\d\d MPa/);
    // Steel and a plastic: 157 MPa in the steel is not held to the plastic's 30 MPa; the plastic's 24 MPa is under it.
    expect(spinWords(turned(9000, [steel, plastic]))).toEqual([]);
    // At 11,000 rpm the steel's 234 MPa is under its 250 MPa, the plastic's 35.8 MPa over its 30 MPa.
    expect(spinWords(turned(11000, [steel, plastic]))[0]).toContain('gives material "Plastic" a stress of the order of 35.8 MPa');
  });

  it("guards the film coefficient and says radiation in °C is converted to kelvin", () => {
    const thermal = (load: SimulationSpec["loads"][0]): SimulationSpec => ({
      ...withMaterial(spec(), { thermalConductivity: { value: 50, unit: "W/(m·K)" } }),
      analysis: "steady_thermal",
      supports: [],
      loads: [load],
    });
    expect(
      words(
        thermal({ id: "c", type: "convection", name: "Air", faces: [2], coefficient: { value: 25, unit: "W/(mm²·K)" }, ambientTemperature: { value: 20, unit: "°C" } }),
      ),
    ).toEqual([
      'Load "Air" has a film coefficient of 25 W/(mm²·K), outside 1e-6 to 0.1 W/(mm²·K), from still air to condensing steam. If you meant 25 W/(m²·K), change its unit.',
    ]);
    const radiation = sanityChecks(
      thermal({ id: "r", type: "radiation", name: "Sky", faces: [2], emissivity: 0.8, ambientTemperature: { value: 25, unit: "°C" } }),
      topology,
    );
    expect(radiation).toEqual([
      {
        item: "r",
        id: "sanity:r:kelvin",
        severity: "info",
        message: 'Load "Sky" has its ambient temperature in °C: 25 °C is written to the solver as 298 K, since radiation needs absolute temperatures.',
      },
    ]);
  });

  it("warns of a prescribed displacement larger than a tenth of the model", () => {
    const s: SimulationSpec = {
      ...spec(),
      supports: [{ id: "d", type: "displacement", name: "Pull", faces: [3], x: { value: 5, unit: "m" }, y: "free", z: "free" }],
    };
    expect(words(s)).toEqual([
      'Prescribed displacement "Pull" moves its faces 5 m along x, more than a tenth of the model\'s size (110 mm across). A linear analysis is for small displacements: check the value and its unit. If you meant 5 mm, change its unit.',
    ]);
  });

  it("writes numbers to three digits", () => {
    expect([1000000, 0.005, 7.85e-9, 2.1e14, 313.0001, -9810].map(shortNumber)).toEqual(["1,000,000", "0.005", "7.85e-9", "2.1e14", "313", "-9,810"]);
  });
});

describe("the Warnings a run is held to (SPEC 1.4, M21.8)", () => {
  const quality = {
    gate: { verdict: "pass", rows: [] },
    bodies: [{ tag: 1, element: "C3D10", elements: 400, proximity: { code: "proximity_off", text: "" } }],
  } as unknown as MeshQuality;
  const held: HeldCheck = {
    messages: [
      { item: "supports", severity: "error", id: "supports:free:1", message: "free" },
      { item: "supports", severity: "warning", id: "modal:free:1", message: "rigid" },
      { item: "s", severity: "info", id: "supports:tied:s", message: "tied" },
    ],
    rigidModes: 3,
  };
  const s = withMaterial(spec(), { youngsModulus: { value: 200, unit: "MPa" } });

  // A Warning of the setup carries its words' fingerprint; the mesh's carry the mesh's id.
  const ids = (checks: readonly { id: string }[]) => checks.map((c) => c.id.replace(/@[0-9a-f]{8}$/, "@…"));

  it("lists the supports' Warnings and notes, the sanity ranges, then the mesh's, leaving the errors to the pre-run list", () => {
    const checks = runChecks({ spec: s, topology, held, mesh: { id: "m1", quality } });
    expect(checks.map((c) => [c.severity, ids([c])[0]])).toEqual([
      ["warning", "modal:free:1@…"],
      ["info", "supports:tied:s@…"],
      ["warning", "sanity:steel:youngsModulus@…"],
      ["warning", "m1:proximity"],
    ]);
    expect(ids(runChecks({ spec: s, topology, held: null, mesh: null }))).toEqual(["sanity:steel:youngsModulus@…"]);
  });

  it("holds the run until every Warning is acknowledged by its id, and records their words", () => {
    const checks = runChecks({ spec: s, topology, held, mesh: { id: "m1", quality } });
    const [free, modulus] = [checks[0]?.id ?? "", checks[2]?.id ?? ""];
    expect(ids(unacknowledged(checks, undefined))).toEqual(["modal:free:1@…", "sanity:steel:youngsModulus@…", "m1:proximity"]);
    expect(unacknowledged(checks, [free, "m1:proximity"]).map((c) => c.id)).toEqual([modulus]);
    // An acknowledgement of another mesh's Warning is not this mesh's.
    expect(unacknowledged(checks, [free, modulus, "m0:proximity"]).map((c) => c.id)).toEqual(["m1:proximity"]);
    expect(acknowledgedWords(checks)).toHaveLength(3);
  });

  it("asks again for a Warning whose words changed: an acknowledgement names the words it was given for", () => {
    const before = runChecks({ spec: s, topology, held: null, mesh: null });
    const after = runChecks({ spec: withMaterial(spec(), { youngsModulus: { value: 200, unit: "Pa" } }), topology, held: null, mesh: null });
    expect(before[0]?.id).toBe(`sanity:steel:youngsModulus@${wordsFingerprint(before[0]?.message ?? "")}`);
    expect(after[0]?.id).not.toBe(before[0]?.id);
    expect(unacknowledged(after, [before[0]?.id ?? ""]).map((c) => c.id)).toContain(after[0]?.id);
    // The same in the browser and the server: FNV-1a of the words' code units.
    expect(wordsFingerprint("")).toBe("811c9dc5");
    expect(wordsFingerprint("a")).toBe("e40c292c");
  });

  it("asks about no value a scale kept of a suppressed support (M20.55 with M21.9)", () => {
    const pulled: SimulationSpec = {
      ...spec(),
      supports: [
        { id: "fixed", type: "fixed", name: "Clamp", faces: [1] },
        { id: "pulled", type: "displacement", name: "Pulled", faces: [3], x: { value: 0.2, unit: "mm" }, y: "free", z: "free" },
      ],
    };
    const scaled = scaleSetup(pulled, 25.4).spec;
    expect(ids(runChecks({ spec: scaled, topology, held: null, mesh: null }))).toEqual(["scaled:support:pulled:displacement:25.4@…"]);
    const suppressed = { ...scaled, supports: scaled.supports.map((x) => (x.id === "pulled" ? { ...x, suppressed: true } : x)) } as SimulationSpec;
    expect(ids(runChecks({ spec: suppressed, topology, held: null, mesh: null }))).toEqual([]);
  });

  it("says no verdict", () => {
    const all = [
      ...words(withMaterial(spec(), { youngsModulus: { value: 200, unit: "MPa" }, yieldStrength: { value: 350, unit: "MPa" }, tensileStrength: { value: 300, unit: "MPa" } })),
    ];
    for (const text of all) expect(text).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|safe|unsafe|ok|good|bad|acceptable)\b/i);
  });
});

describe("a body that intersects itself (M22.39, ADR-424)", () => {
  const RISK = "Meshing may stop there, or give the body a wrong shape or volume there.";
  const finding = (body: number, where = "at faces 3 and 7, which touch or cross where they should not.") => ({
    bodies: [body],
    value: null,
    text: `Body ${body} intersects itself ${where} ${RISK}`,
  });
  const invalid = { bodies: [1], value: null, text: "Body 1 fails OpenCASCADE's validity check (BRepCheck: invalid 1 face). Meshing it may fail or give a wrong volume." };
  const fold = { bodies: [1], value: null, text: "Body 1 folds back on itself: faces 3 and 4 lie on each other." };
  type Item = { bodies: number[]; value: null; text: string };
  /** The model with these findings on the invalid shape's row, which asks or, as an import of before M22.38 wrote it, does not say. */
  const checked = (items: Item[], asks?: boolean): CheckTopology => ({
    ...topology,
    check: { checks: [{ check: "invalid_shape", value: null, items, ...(asks === undefined ? {} : { asks }) }, { check: "gaps", value: null, items: [] }] },
  });
  const mesh = { id: "m1", quality: null };
  const warned = (t: CheckTopology, m: typeof mesh | null = mesh) => runChecks({ spec: spec(), topology: t, held: null, mesh: m });

  it("says what the fault is, that what touches is not joined, and that results can be wrong everywhere", () => {
    const labels = ["Body 1", "Body 1 (Ring)", "Body 3 (Pin)"];
    const [one, two, unnamed] = intersectionWords;
    expect(selfIntersectionWarning(checked([finding(1), finding(1, "at edge 9")], true), () => labels[0] ?? "")).toBe(one?.text);
    expect(selfIntersectionWarning(checked([finding(3), finding(1)], true), (tag) => labels[tag === 1 ? 1 : 2] ?? "")).toBe(two?.text);
    // A body of the file the healed model has no tag for is of the part.
    const untagged = { bodies: [], value: null, text: `Body 2 of the file intersects itself at one place: parts of it cross where they should not. ${RISK}` };
    expect(selfIntersectionWarning(checked([untagged], true), (tag) => `Body ${tag}`)).toBe(unnamed?.text);
    for (const { text } of intersectionWords) expect(text).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|safe|unsafe|ok|good|bad|acceptable)\b/i);
  });

  it("holds a run on the mesh until it is acknowledged, leads to Check geometry, and is recorded in its words", () => {
    const checks = warned(checked([finding(1)], true));
    expect(checks).toEqual([{ item: "check", id: "m1:intersects", severity: "warning", message: intersectionWords[0]?.text }]);
    expect(unacknowledged(checks, ["m0:intersects"])).toEqual(checks);
    expect(unacknowledged(checks, ["m1:intersects"])).toEqual([]);
    expect(acknowledgedWords(checks)).toEqual([intersectionWords[0]?.text]);
    // What touches is not joined in a mesh: with none to run on there is nothing to accept yet.
    expect(warned(checked([finding(1)], true), null)).toEqual([]);
  });

  it("reads a geometry imported before the check said where, whose row does not say that it asks", () => {
    const before = { bodies: [1], value: null, text: "Body 1 intersects itself. Meshing it may fail or give a wrong volume; heal it, or repair it in your CAD system and upload it again." };
    expect(warned(checked([before])).map((c) => c.message)).toEqual([intersectionWords[0]?.text]);
  });

  it("is of no other fault of shape, and is said beside one that blocks a simulation in the workbench", () => {
    expect(warned(checked([]))).toEqual([]);
    expect(warned(checked([invalid, fold]))).toEqual([]);
    expect(warned(checked([invalid, fold, finding(1)])).map((c) => c.id)).toEqual(["m1:intersects"]);
    expect(warned({ ...topology, check: null })).toEqual([]);
  });
});

describe("a load where a support holds the part, and a body held on every face (M22.21, ADR-400)", () => {
  // The block with its edges: 11 between faces 1 and 2, 12 between 2 and 3, 13 on face 3 alone.
  const block: CheckTopology = {
    ...topology,
    edges: [
      { tag: 11, faces: [1, 2], points: [0, 0, 0.02, 0, 0.04, 0.02] },
      { tag: 12, faces: [2, 3], points: [0.1, 0, 0.02, 0.1, 0.04, 0.02] },
      { tag: 13, faces: [3], points: [0.1, 0.04, 0, 0.1, 0, 0] },
    ],
  };
  const newton = (value: number) => ({ value, unit: "N" });
  const vector = { x: newton(0), y: newton(0), z: newton(-1000) };
  const clamp = (faces: number[], edges?: number[]) => ({ id: "fixed-1", type: "fixed" as const, name: "Fixed support 1", faces, ...(edges && { edges }) });
  const force = (change: object) => ({ id: "force-1", type: "force" as const, name: "Force 1", faces: [], ...vector, ...change });
  const pressure = (faces: number[]) => ({ id: "pressure-1", type: "pressure" as const, name: "Pressure 1", faces, magnitude: { value: 1, unit: "MPa" } });
  const setup = (supports: SimulationSpec["supports"], loads: SimulationSpec["loads"], change: Partial<SimulationSpec> = {}) => ({ ...spec(), supports, loads, ...change });
  const found = (s: SimulationSpec) => heldFaceChecks(s, block).map((c) => [c.severity, c.item, c.message]);

  it("says nothing of loads and supports on faces of their own", () => {
    expect(found(spec())).toEqual([]);
    expect(found(setup([clamp([1])], [force({ faces: [3] }), pressure([2])]))).toEqual([]);
  });

  it("warns of a load on the support's own face, which changes no result", () => {
    expect(found(setup([clamp([1])], [force({ faces: [1] })]))).toEqual([
      [
        "warning",
        "force-1",
        'Load "Force 1" acts only where fixed support "Fixed support 1" holds the part in every direction: all of it goes into the reactions, and it changes no displacement and no stress. Check which faces the load and the support are on.',
      ],
    ]);
    // The same of a pressure, and where two supports hold its faces between them.
    const held: SimulationSpec["supports"] = [clamp([1]), { id: "displacement-1", type: "displacement", name: "Pushed end", faces: [3], x: { value: 1, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } }];
    expect(found(setup(held, [pressure([1, 3])]))[0]?.[2]).toContain('only where fixed support "Fixed support 1" and prescribed displacement "Pushed end" hold the part');
  });

  it("warns of the share of a total force that a held face takes, by area", () => {
    // Faces 1 and 3 have the same area: half of the force is on the held one.
    expect(found(setup([clamp([1])], [force({ faces: [1, 3] })]))).toEqual([
      [
        "warning",
        "force-1",
        'Load "Force 1": fixed support "Fixed support 1" holds 1 of the 2 faces it acts on in every direction. 50 % of the force, the share of that face by area, goes into the reactions and does not load the part. Take that face out of the load, unless this is meant.',
      ],
    ]);
  });

  it("notes a pressure of which some faces are held, which the others feel in full", () => {
    expect(found(setup([clamp([1])], [pressure([1, 2, 3])]))).toEqual([
      [
        "info",
        "pressure-1",
        'Load "Pressure 1": fixed support "Fixed support 1" holds 1 of the 3 faces it acts on in every direction. What acts there goes into the reactions and changes no displacement and no stress.',
      ],
    ]);
  });

  it("reads the edges and vertices of a held face as held, and an edge held by itself", () => {
    expect(found(setup([clamp([1])], [force({ edges: [11] })]))[0]?.[2]).toContain("Check which edges the load and the support are on.");
    expect(found(setup([clamp([1])], [force({ edges: [11, 12] })]))[0]?.[2]).toContain("holds 1 of the 2 edges it acts on in every direction. The share of the load there goes into the reactions");
    expect(found(setup([clamp([], [13])], [force({ edges: [13] })]))).toHaveLength(1);
    expect(found(setup([clamp([1])], [force({ edges: [12, 13] })]))).toEqual([]);
    const at = (x: number, y: number, z: number) => ({ x: { value: x, unit: "mm" }, y: { value: y, unit: "mm" }, z: { value: z, unit: "mm" } });
    expect(found(setup([clamp([1])], [force({ points: [at(0, 0, 20)] })]))[0]?.[2]).toContain("Check which vertices");
    expect(found(setup([clamp([1])], [force({ points: [at(100, 0, 20)] })]))).toEqual([]);
  });

  it("leaves out supports that leave a direction of the load free, and what is suppressed", () => {
    const partly: SimulationSpec["supports"][] = [
      [{ id: "s", type: "frictionless", name: "S", faces: [1] }],
      [{ id: "s", type: "elastic", name: "S", faces: [1], stiffness: { value: 1, unit: "N/mm³" } }],
      [{ id: "s", type: "displacement", name: "S", faces: [1], x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: "free" }],
      [{ id: "s", type: "cylindrical", name: "S", faces: [1], radial: "fixed", tangential: "free", axial: "fixed" }],
      [{ ...clamp([1]), suppressed: true }],
    ];
    for (const supports of partly) expect(found(setup(supports, [force({ faces: [1] })]))).toEqual([]);
    expect(found(setup([clamp([1])], [{ ...force({ faces: [1] }), suppressed: true }]))).toEqual([]);
    const all: SimulationSpec["supports"] = [{ id: "s", type: "cylindrical", name: "S", faces: [1], radial: "fixed", tangential: "fixed", axial: "fixed" }];
    expect(found(setup(all, [force({ faces: [1] })]))).toHaveLength(1);
  });

  describe("held only in the direction the load acts in (M22.30, ADR-414)", () => {
    // The block's faces with the edges that give their directions: 1 and 3 at right angles to x, 2 to
    // y, 4 a bore along z, 5 inclined by 30 degrees about y.
    const [c30, s30] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    const circle = (z: number) => Array.from({ length: 9 }, (_, k) => [0.05 + 0.01 * Math.cos((k * Math.PI) / 4), 0.02 + 0.01 * Math.sin((k * Math.PI) / 4), z]).flat();
    const edged: CheckTopology = {
      ...block,
      faces: [
        { tag: 1, type: "plane", bodies: [1], area: 8e-4 },
        { tag: 2, type: "plane", bodies: [1], area: 2e-3 },
        { tag: 3, type: "plane", bodies: [1], area: 8e-4 },
        { tag: 4, type: "cylinder", bodies: [1], area: 6e-4 },
        { tag: 5, type: "plane", bodies: [1], area: 8e-4 },
      ],
      edges: [
        { tag: 11, faces: [1, 2], points: [0, 0, 0, 0, 0, 0.02] },
        { tag: 12, faces: [2, 3], points: [0.1, 0, 0, 0.1, 0, 0.02] },
        { tag: 14, faces: [1], points: [0, 0.04, 0, 0, 0.04, 0.02] },
        { tag: 15, faces: [3], points: [0.1, 0.04, 0, 0.1, 0.04, 0.02] },
        { tag: 16, faces: [4], points: circle(0) },
        { tag: 17, faces: [4], points: circle(0.02) },
        { tag: 18, faces: [4], points: [0.06, 0.02, 0, 0.06, 0.02, 0.02] },
        { tag: 19, faces: [5], points: [0, 0, 0.02, 0, 0.04, 0.02] },
        { tag: 20, faces: [5], points: [0.02 * c30, 0, 0.02 + 0.02 * s30, 0.02 * c30, 0.04, 0.02 + 0.02 * s30] },
      ],
    };
    const zero = { value: 0, unit: "mm" };
    type Supports = SimulationSpec["supports"];
    type OneLoad = SimulationSpec["loads"][0];
    const says = (supports: Supports, load: OneLoad, change: Partial<SimulationSpec> = {}) => heldFaceChecks(setup(supports, [load], change), edged).map((c) => [c.severity, c.message]);
    const symmetry = (faces: number[], id = "s"): Supports[0] => ({ id, type: "symmetry", name: id.toUpperCase(), faces });
    const moved = (faces: number[], change: object, id = "s"): Supports[0] => ({ id, type: "displacement", name: id.toUpperCase(), faces, x: "free", y: "free", z: "free", ...change });
    const bore = (change: object): Supports[0] => ({ id: "s", type: "cylindrical", name: "S", faces: [4], radial: "fixed", tangential: "free", axial: "free", ...change });
    const bearing: OneLoad = { id: "b", type: "bearing", name: "Pin", faces: [4], x: newton(500), y: newton(0), z: newton(0) };
    const along = (x: number, y: number, z: number, change: object = { faces: [1] }) => force({ x: newton(x), y: newton(y), z: newton(z), ...change });
    const whole = (load: string, supports: string, many = "faces") =>
      `Load "${load}" acts only where ${supports} the part in the direction of the load: all of it goes into the reactions, and it changes no displacement and no stress. Check which ${many} the load and the support are on, and which directions the support holds.`;

    it("warns of a pressure on a face held along its normal", () => {
      expect(says([symmetry([1])], pressure([1]))).toEqual([["warning", whole("Pressure 1", 'symmetry "S" holds')]]);
      expect(says([{ ...symmetry([5]), type: "frictionless" } as Supports[0]], pressure([5]))).toEqual([["warning", whole("Pressure 1", 'frictionless support "S" holds')]]);
      const hydrostatic: OneLoad = { ...pressure([2]), type: "hydrostatic", fluidDensity: { value: 1000, unit: "kg/m³" }, gravity: { x: zero, y: zero, z: zero }, freeSurface: { x: zero, y: zero, z: zero } } as unknown as OneLoad;
      expect(says([symmetry([2])], hydrostatic)[0]?.[1]).toBe(whole("Pressure 1", 'symmetry "S" holds'));
      // Held by a displacement: the face's edges say where its normal points.
      expect(says([moved([1], { x: zero })], pressure([1]))).toEqual([["warning", whole("Pressure 1", 'prescribed displacement "S" holds')]]);
      expect(says([moved([1], { y: zero, z: zero })], pressure([1]))).toEqual([]);
    });

    it("reads the normal of an inclined face", () => {
      const at = (x: number, y: number, z: number) => ({ x, y, z });
      // z' is the normal of face 5.
      const coordinateSystems: SimulationSpec["coordinateSystems"] = [
        { id: "slope", name: "Slope", type: "cartesian", origin: at(0, 0, 0) as never, xDirection: at(c30, 0, s30), xyDirection: at(0, 1, 0) },
      ];
      const system = { coordinateSystem: "slope" };
      expect(says([moved([5], { z: zero, ...system })], pressure([5]), { coordinateSystems })).toEqual([["warning", whole("Pressure 1", 'prescribed displacement "S" holds')]]);
      expect(says([moved([5], { x: zero, z: zero })], pressure([5]))).toHaveLength(1);
      expect(says([moved([5], { z: zero })], pressure([5]))).toEqual([]);
      expect(says([symmetry([5])], along(0, 0, 1000, { faces: [5], ...system }), { coordinateSystems })).toEqual([["warning", whole("Force 1", 'symmetry "S" holds')]]);
      expect(says([symmetry([5])], along(-500, 0, 866.025, { faces: [5] }))).toHaveLength(1);
      expect(says([symmetry([5])], along(0, 0, 1000, { faces: [5] }))).toEqual([]);
      expect(says([symmetry([5]), moved([5], { y: zero }, "b")], along(0, 0, 1000, { faces: [5] }))).toEqual([]);
      expect(says([symmetry([5]), moved([5], { x: zero, y: zero }, "b")], along(0, 0, 1000, { faces: [5] }))[0]?.[1]).toContain("in every direction");
    });

    it("reads the axis of a bore: a displacement across it, a cylindrical support along it or round it", () => {
      const trace = (load: string, supports: string) => whole(load, supports).replace("changes no displacement and no stress", "has a negligible effect on the displacements and the stresses");
      expect(says([moved([4], { x: zero, y: zero })], bearing)).toEqual([["warning", trace("Pin", 'prescribed displacement "S" holds')]]);
      expect(says([moved([4], { x: zero, y: zero })], pressure([4]))).toEqual([["warning", trace("Pressure 1", 'prescribed displacement "S" holds')]]);
      expect(says([moved([4], { x: zero })], pressure([4]))).toEqual([]);
      expect(says([moved([4], { x: zero, z: zero })], bearing)).toEqual([]);
      const pushed = (x: number, z: number) => along(x, 0, z, { faces: [4] });
      const held = [["warning", whole("Force 1", 'cylindrical support "S" holds')]];
      expect(says([bore({ axial: "fixed" })], pushed(0, 1000))).toEqual(held);
      expect(says([bore({ axial: "fixed" })], pushed(1000, 0))).toEqual([]);
      expect(says([bore({ tangential: "fixed" })], pushed(1000, 0))).toEqual(held);
      expect(says([bore({ tangential: "fixed" })], pushed(1000, 1))).toEqual([]);
      expect(says([bore({ radial: "free", tangential: "fixed" })], pushed(1000, 0))).toEqual([]);
      expect(says([bore({ tangential: "fixed" }), moved([4], { z: zero }, "b")], pushed(1000, 500))[0]?.[1]).toContain("in every direction");
    });

    it("notes a pressure of which one face alone is held so", () => {
      expect(says([symmetry([2])], pressure([1, 2]))).toEqual([
        ["info", 'Load "Pressure 1": symmetry "S" holds 1 of the 2 faces it acts on in the direction of the load. What acts there goes into the reactions and changes no displacement and no stress.'],
      ]);
    });

    it("warns of a bearing load or a pressure on a bore held radially, and not of a force on it", () => {
      const radially = (load: string) =>
        `Load "${load}" acts only where cylindrical support "S" holds the part in the radial direction, the only one this load acts in: all of it goes into the reactions, and it has a negligible effect on the displacements and the stresses. Check which faces the load and the support are on, and which directions the support holds.`;
      expect(says([bore({})], bearing)).toEqual([["warning", radially("Pin")]]);
      expect(says([bore({})], pressure([4]))).toEqual([["warning", radially("Pressure 1")]]);
      expect(says([bore({})], along(500, 0, 0, { faces: [4] }))).toEqual([]);
      expect(says([bore({ radial: "free", axial: "fixed" })], bearing)).toEqual([]);
    });

    it("says of a bore of two half faces, one of them held, that a bearing load presses on one side only", () => {
      const halves: CheckTopology = { ...edged, faces: [...edged.faces, { tag: 6, type: "cylinder", bodies: [1], area: 6e-4 }] };
      const both = { ...bearing, faces: [4, 6] } as OneLoad;
      const words = (held: string, where: string) =>
        `Load "Pin": ${held} holds 1 of the 2 faces it acts on ${where}. What the force presses on that face goes into the reactions and does not load the part. A bearing load presses only on the side its force points to: check whether that is the side held.`;
      const said = (support: Supports[0]) => heldFaceChecks(setup([support], [both]), halves).map((c) => [c.severity, c.message]);
      expect(said(bore({}))).toEqual([["warning", words('cylindrical support "S"', "in the radial direction, the only one this load acts in")]]);
      expect(said(clamp([4]))).toEqual([["warning", words('fixed support "Fixed support 1"', "in every direction")]]);
    });

    it("warns of a force or a line load along a direction held, and not of one with a part across it", () => {
      const held = [moved([1], { z: zero })];
      expect(says(held, along(0, 0, -1000))).toEqual([["warning", whole("Force 1", 'prescribed displacement "S" holds')]]);
      expect(says(held, along(1, 0, -1000))).toEqual([]);
      expect(says(held, along(0, 0, 0))).toEqual([]);
      expect(says([symmetry([1])], along(1000, 0, 0))).toEqual([["warning", whole("Force 1", 'symmetry "S" holds')]]);
      expect(says([symmetry([1])], along(1000, 0, 20))).toEqual([]);
      expect(says([symmetry([1])], along(1000, 0, 0, { faces: [1, 3] }))).toEqual([
        [
          "warning",
          'Load "Force 1": symmetry "S" holds 1 of the 2 faces it acts on in the direction of the load. 50 % of the force, the share of that face by area, goes into the reactions and does not load the part. Take that face out of the load, unless this is meant.',
        ],
      ]);
      const line: OneLoad = { id: "l", type: "line", name: "Seam", edges: [11], x: { value: 5, unit: "N/mm" }, y: { value: 0, unit: "N/mm" }, z: { value: 0, unit: "N/mm" } };
      expect(says([symmetry([1])], line)).toEqual([["warning", whole("Seam", 'symmetry "S" holds', "edges")]]);
    });

    it("reads the directions of the load and the support each in its own coordinate system", () => {
      const at = (x: number, y: number, z: number) => ({ x, y, z });
      const turned = { id: "cs", name: "Turned", type: "cartesian" as const, origin: { x: zero, y: zero, z: zero } };
      // x' is 30 degrees from x towards y.
      const coordinateSystems: SimulationSpec["coordinateSystems"] = [{ ...turned, xDirection: at(Math.sqrt(3), 1, 0), xyDirection: at(0, 1, 0) }];
      const held = [moved([1], { x: zero, coordinateSystem: "cs" })];
      const warned = [["warning", whole("Force 1", 'prescribed displacement "S" holds')]];
      expect(says(held, along(866.025, 500, 0), { coordinateSystems })).toEqual(warned);
      expect(says(held, along(1000, 0, 0, { faces: [1], coordinateSystem: "cs" }), { coordinateSystems })).toEqual(warned);
      expect(says(held, along(1000, 0, 0), { coordinateSystems })).toEqual([]);
      expect(says([moved([1], { x: zero })], along(1000, 0, 0, { faces: [1], coordinateSystem: "cs" }), { coordinateSystems })).toEqual([]);
      // Face 1's normal is in the plane of x' and y', and along neither.
      expect(says([moved([1], { x: zero, y: zero, coordinateSystem: "cs" })], pressure([1]), { coordinateSystems })).toHaveLength(1);
      expect(says(held, pressure([1]), { coordinateSystems })).toEqual([]);
      // A system that is gone, or whose axes are not entered, gives no direction.
      expect(says(held, along(1000, 0, 0, { faces: [1], coordinateSystem: "cs" }))).toEqual([]);
    });

    it("adds up what several supports hold at a face, an edge or a vertex", () => {
      const every = (supports: string, many = "faces") =>
        `Load "Force 1" acts only where ${supports} the part in every direction: all of it goes into the reactions, and it changes no displacement and no stress. Check which ${many} the load and the support are on.`;
      const two = [moved([1], { x: zero, y: zero }, "a"), moved([1], { z: zero }, "b")];
      expect(says(two, along(1, 2, 3))).toEqual([["warning", every('prescribed displacement "A" and prescribed displacement "B" hold')]]);
      expect(says([symmetry([1]), moved([1], { y: zero, z: zero }, "b")], along(1, 2, 3))).toEqual([["warning", every('symmetry "S" and prescribed displacement "B" hold')]]);
      // The one that holds the load's direction alone is named alone.
      expect(says([symmetry([1], "a"), moved([1], { y: zero }, "b")], along(0, 5, 0))).toEqual([["warning", whole("Force 1", 'prescribed displacement "B" holds')]]);
      expect(says([symmetry([1], "a"), moved([1], { y: zero }, "b")], along(5, 5, 0))).toEqual([["warning", whole("Force 1", 'symmetry "A" and prescribed displacement "B" hold')]]);
      // Edge 11 is on faces 1 and 2, and its ends are vertices of both.
      const planes = [symmetry([1], "a"), symmetry([2], "b")];
      expect(says(planes, along(3, 4, 0, { edges: [11] }))).toEqual([["warning", whole("Force 1", 'symmetry "A" and symmetry "B" hold', "edges")]]);
      expect(says(planes, along(3, 4, 1, { edges: [11] }))).toEqual([]);
      const corner = { points: [{ x: zero, y: zero, z: { value: 20, unit: "mm" } }] };
      expect(says(planes, along(3, 4, 0, corner))).toEqual([["warning", whole("Force 1", 'symmetry "A" and symmetry "B" hold', "vertices")]]);
      expect(says([...planes, moved([1], { z: zero }, "c")], along(3, 4, 5, corner))[0]?.[1]).toContain("in every direction");
    });

    it("says nothing of a topology without a face's edges but of what needs no normal, and no verdict", () => {
      expect(found(setup([moved([1], { x: zero })], [pressure([1])]))).toEqual([]);
      expect(found(setup([symmetry([1])], [along(1000, 0, 0)]))).toEqual([]);
      expect(found(setup([symmetry([1])], [pressure([1])]))).toHaveLength(1);
      for (const [, text] of [...says([bore({})], bearing), ...says([symmetry([1])], pressure([1, 2]))]) {
        expect(text).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|safe|unsafe|ok|good|bad|acceptable)\b/i);
      }
    });
  });

  it("warns of a body held on every face, by one support or by several between them", () => {
    expect(found(setup([clamp([1, 2, 3])], []))).toEqual([
      [
        "warning",
        "fixed-1",
        'Fixed support "Fixed support 1" holds every face of Body 1 in every direction, so its whole surface is held and no load on its faces changes its displacements or its stresses. Take out the faces that should be free to move, unless this is meant.',
      ],
    ]);
    const two = [clamp([1, 2]), { ...clamp([3]), id: "fixed-2", name: "Fixed support 2" }];
    expect(found(setup(two, []))[0]).toEqual(["warning", "fixed-2", expect.stringContaining('Fixed support "Fixed support 1" and fixed support "Fixed support 2" hold every face of Body 1')]);
    // A modal analysis takes no loads; its supports hold the body all the same.
    expect(found(setup([clamp([1, 2, 3])], [], { analysis: "modal", modes: 6 }))[0]?.[2]).toContain("only its inside vibrates");
    // A thermal analysis takes no supports.
    expect(found(setup([clamp([1, 2, 3])], [], { analysis: "steady_thermal" }))).toEqual([]);
  });

  it("holds the run until acknowledged, and asks again once the load is on other faces", () => {
    const run = (s: SimulationSpec) => runChecks({ spec: s, topology: block, held: null, mesh: null });
    const [first] = unacknowledged(run(setup([clamp([1])], [force({ faces: [1] })])), []);
    expect(first?.id).toMatch(/^supports:held-load:force-1@[0-9a-f]{8}$/);
    expect(unacknowledged(run(setup([clamp([1])], [force({ faces: [1, 3] })])), [first?.id ?? ""])).toHaveLength(1);
  });
});

describe("the words of a modal run's rigid-body modes (SPEC 2.2.2, 11.1; M21.8)", () => {
  it("are the report's, case by case (the fixture both read)", () => {
    for (const { expected, found, text, differs } of rigidWords as { expected: number; found?: number; text: string; differs: boolean }[]) {
      expect(rigidModesWords(found === undefined ? { expected } : { expected, found })).toEqual({ text, differs });
    }
  });

  it("say no verdict", () => {
    for (const { text } of rigidWords) expect(text).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|safe|unsafe|ok|good|bad|acceptable|correct|wrong)\b/i);
  });

  it("counts the modes to pass over before the first that deforms the part (M22.33, ADR-417)", () => {
    const frequencies = [-0.009, 0, 0.001, 0.002, 0.004, 0.007, 14630, 15210];
    expect(rigidBodyModes({ frequencies, rigidModes: { expected: 6, found: 6 } })).toBe(6);
    // What the run found counts, not what the supports leave.
    expect(rigidBodyModes({ frequencies, rigidModes: { expected: 6, found: 5 } })).toBe(5);
    expect(rigidBodyModes({ frequencies: [64.8, 129.5], rigidModes: { expected: 0, found: 0 } })).toBe(0);
    // Not known: no mode above them solved, a run from before they were counted, no modal result.
    expect(rigidBodyModes({ frequencies: frequencies.slice(0, 6), rigidModes: { expected: 6 } })).toBe(0);
    expect(rigidBodyModes({ frequencies: frequencies.slice(0, 6), rigidModes: { expected: 6, found: 6 } })).toBe(0);
    expect(rigidBodyModes({ frequencies })).toBe(0);
    expect(rigidBodyModes({})).toBe(0);
    expect(rigidBodyModes(null)).toBe(0);
  });
});
