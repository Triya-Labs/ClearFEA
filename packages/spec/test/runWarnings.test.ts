// SPDX-License-Identifier: AGPL-3.0-or-later
// The sanity ranges and unit pitfall guards before a run, and the list of Warnings the run is held
// to (M21.8, ADR-310).
import { describe, expect, it } from "vitest";
import rigidWords from "../fixtures/rigid-modes-words.json";
import fixture from "../fixtures/simulation-v1.json";
import {
  acknowledgedWords,
  type CheckTopology,
  type HeldCheck,
  type MeshQuality,
  rigidModesWords,
  runChecks,
  type SimulationSpec,
  sanityChecks,
  scaleSetup,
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

describe("the words of a modal run's rigid-body modes (SPEC 2.2.2, 11.1; M21.8)", () => {
  it("are the report's, case by case (the fixture both read)", () => {
    for (const { expected, found, text, differs } of rigidWords as { expected: number; found?: number; text: string; differs: boolean }[]) {
      expect(rigidModesWords(found === undefined ? { expected } : { expected, found })).toEqual({ text, differs });
    }
  });

  it("say no verdict", () => {
    for (const { text } of rigidWords) expect(text).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|safe|unsafe|ok|good|bad|acceptable|correct|wrong)\b/i);
  });
});
