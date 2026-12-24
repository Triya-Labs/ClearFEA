// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks the unit module against the shared fixture that the Python worker also runs, and the
// reading of typed units (M19.12c, ADR-206) against values worked by hand from the units'
// definitions, never from the factors of packages/spec/units.json.
import { unitsTable } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/unit-conversions.json";
import { describe, expect, it } from "vitest";
import { fromSi, toSi, UnitError } from "../src/units/convert";
import { readNumber, readQuantity, spelling, unitNamed } from "../src/units/parse";

const tolerance = fixture.relativeTolerance;

function expectClose(got: number, want: number) {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(tolerance * Math.max(Math.abs(got), Math.abs(want)));
}

describe("unit conversion against the shared fixture", () => {
  it.each(fixture.conversions)("$value $unit ($kind) to SI", ({ kind, value, unit, si }) => {
    expectClose(toSi(value, unit, kind), si);
  });

  it.each(fixture.conversions)("$value $unit ($kind) from SI", ({ kind, value, unit, si }) => {
    expectClose(fromSi(si, unit, kind), value);
  });

  it.each(fixture.errors)("refuses: $reason", ({ kind, unit }) => {
    expect(() => toSi(1, unit, kind)).toThrow(UnitError);
  });
});

// The definitions the hand values are worked from (each exact by international agreement).
const IN = 0.0254; // international inch, m
const FT = 12 * IN; // international foot, m
const LB = 0.45359237; // avoirdupois pound, kg
const G0 = 9.80665; // standard gravity, m/s²
const LBF = LB * G0; // pound-force, N
const BTU = 1055.05585262; // International Table British thermal unit, J
const H = 3600; // hour, s
const DF = 5 / 9; // a degree Fahrenheit as a temperature difference, K

/** Each unit of the table: its kind, and 1 of it in SI (with the offset of a temperature scale). */
const BY_HAND: { kind: string; unit: string; si: number; offset?: number }[] = [
  { kind: "length", unit: "m", si: 1 },
  { kind: "length", unit: "cm", si: 1e-2 },
  { kind: "length", unit: "mm", si: 1e-3 },
  { kind: "length", unit: "in", si: IN },
  { kind: "length", unit: "ft", si: FT },
  { kind: "area", unit: "m²", si: 1 },
  { kind: "area", unit: "cm²", si: 1e-4 },
  { kind: "area", unit: "mm²", si: 1e-6 },
  { kind: "area", unit: "in²", si: IN * IN },
  { kind: "area", unit: "ft²", si: FT * FT },
  { kind: "force", unit: "N", si: 1 },
  { kind: "force", unit: "kN", si: 1e3 },
  { kind: "force", unit: "MN", si: 1e6 },
  { kind: "force", unit: "lbf", si: LBF },
  { kind: "force", unit: "kip", si: 1000 * LBF },
  { kind: "moment", unit: "N·m", si: 1 },
  { kind: "moment", unit: "N·mm", si: 1e-3 },
  { kind: "moment", unit: "kN·m", si: 1e3 },
  { kind: "moment", unit: "lbf·in", si: LBF * IN },
  { kind: "moment", unit: "lbf·ft", si: LBF * FT },
  { kind: "moment", unit: "kip·in", si: 1000 * LBF * IN },
  // A line load's force per length (M21.3, ADR-296).
  { kind: "forcePerLength", unit: "N/m", si: 1 },
  { kind: "forcePerLength", unit: "N/mm", si: 1e3 },
  { kind: "forcePerLength", unit: "kN/m", si: 1e3 },
  { kind: "forcePerLength", unit: "lbf/in", si: LBF / IN },
  { kind: "forcePerLength", unit: "lbf/ft", si: LBF / FT },
  { kind: "pressure", unit: "Pa", si: 1 },
  { kind: "pressure", unit: "kPa", si: 1e3 },
  { kind: "pressure", unit: "MPa", si: 1e6 },
  { kind: "pressure", unit: "GPa", si: 1e9 },
  { kind: "pressure", unit: "bar", si: 1e5 },
  { kind: "pressure", unit: "psi", si: LBF / (IN * IN) },
  { kind: "pressure", unit: "ksi", si: (1000 * LBF) / (IN * IN) },
  { kind: "density", unit: "kg/m³", si: 1 },
  { kind: "density", unit: "g/cm³", si: 1e-3 / 1e-6 },
  { kind: "density", unit: "t/mm³", si: 1e3 / 1e-9 },
  { kind: "density", unit: "lb/in³", si: LB / IN ** 3 },
  { kind: "density", unit: "lb/ft³", si: LB / FT ** 3 },
  { kind: "mass", unit: "kg", si: 1 },
  { kind: "mass", unit: "t", si: 1e3 },
  { kind: "mass", unit: "lb", si: LB },
  { kind: "massMoment", unit: "kg·m²", si: 1 },
  { kind: "massMoment", unit: "kg·mm²", si: 1e-6 },
  { kind: "massMoment", unit: "t·mm²", si: 1e3 * 1e-6 },
  { kind: "massMoment", unit: "lb·in²", si: LB * IN ** 2 },
  { kind: "massMoment", unit: "lb·ft²", si: LB * FT ** 2 },
  { kind: "acceleration", unit: "m/s²", si: 1 },
  { kind: "acceleration", unit: "mm/s²", si: 1e-3 },
  { kind: "acceleration", unit: "g", si: G0 },
  { kind: "acceleration", unit: "in/s²", si: IN },
  { kind: "acceleration", unit: "ft/s²", si: FT },
  { kind: "angularVelocity", unit: "rad/s", si: 1 },
  { kind: "angularVelocity", unit: "rpm", si: (2 * Math.PI) / 60 },
  { kind: "angularVelocity", unit: "°/s", si: Math.PI / 180 },
  { kind: "foundationStiffness", unit: "N/m³", si: 1 },
  { kind: "foundationStiffness", unit: "MN/m³", si: 1e6 },
  { kind: "foundationStiffness", unit: "N/mm³", si: 1e9 },
  { kind: "foundationStiffness", unit: "lbf/in³", si: LBF / IN ** 3 },
  { kind: "temperature", unit: "K", si: 1 },
  { kind: "temperature", unit: "°C", si: 1, offset: 273.15 },
  { kind: "temperature", unit: "°F", si: DF, offset: 273.15 - 32 * DF },
  { kind: "temperatureDifference", unit: "K", si: 1 },
  { kind: "temperatureDifference", unit: "°C", si: 1 },
  { kind: "temperatureDifference", unit: "°F", si: DF },
  { kind: "thermalExpansion", unit: "1/K", si: 1 },
  { kind: "thermalExpansion", unit: "1/°C", si: 1 },
  { kind: "thermalExpansion", unit: "1/°F", si: 1 / DF },
  { kind: "thermalExpansion", unit: "µm/(m·K)", si: 1e-6 },
  { kind: "thermalExpansion", unit: "µin/(in·°F)", si: 1e-6 / DF },
  { kind: "thermalConductivity", unit: "W/(m·K)", si: 1 },
  { kind: "thermalConductivity", unit: "W/(m·°C)", si: 1 },
  { kind: "thermalConductivity", unit: "W/(mm·K)", si: 1e3 },
  { kind: "thermalConductivity", unit: "BTU/(h·ft·°F)", si: BTU / (H * FT * DF) },
  { kind: "thermalConductivity", unit: "BTU·in/(h·ft²·°F)", si: (BTU * IN) / (H * FT * FT * DF) },
  { kind: "heatFlux", unit: "W/m²", si: 1 },
  { kind: "heatFlux", unit: "kW/m²", si: 1e3 },
  { kind: "heatFlux", unit: "W/mm²", si: 1e6 },
  { kind: "heatFlux", unit: "BTU/(h·ft²)", si: BTU / (H * FT * FT) },
  { kind: "heatTransferCoefficient", unit: "W/(m²·K)", si: 1 },
  { kind: "heatTransferCoefficient", unit: "W/(m²·°C)", si: 1 },
  { kind: "heatTransferCoefficient", unit: "W/(mm²·K)", si: 1e6 },
  { kind: "heatTransferCoefficient", unit: "BTU/(h·ft²·°F)", si: BTU / (H * FT * FT * DF) },
  { kind: "heatGeneration", unit: "W/m³", si: 1 },
  { kind: "heatGeneration", unit: "kW/m³", si: 1e3 },
  { kind: "heatGeneration", unit: "W/mm³", si: 1e9 },
  { kind: "heatGeneration", unit: "BTU/(h·ft³)", si: BTU / (H * FT ** 3) },
  { kind: "heatFlow", unit: "W", si: 1 },
  { kind: "heatFlow", unit: "kW", si: 1e3 },
  { kind: "heatFlow", unit: "BTU/h", si: BTU / H },
  { kind: "strain", unit: "m/m", si: 1 },
  { kind: "strain", unit: "mm/mm", si: 1 },
  { kind: "strain", unit: "in/in", si: 1 },
  { kind: "strain", unit: "µε", si: 1e-6 },
  { kind: "strain", unit: "%", si: 1e-2 },
  { kind: "frequency", unit: "Hz", si: 1 },
  { kind: "frequency", unit: "kHz", si: 1e3 },
  { kind: "frequency", unit: "cpm", si: 1 / 60 },
  { kind: "ratio", unit: "1", si: 1 },
  { kind: "fraction", unit: "1", si: 1 },
  { kind: "fraction", unit: "%", si: 0.01 },
];

/** The SI unit of a kind, as the table names it. */
const siOf = (kind: string) => unitsTable.kinds[kind]?.si as string;

/** The value a reading holds, or a failure naming what it held instead. */
function readValue(text: string, kind: string, unit: string): number {
  const reading = readQuantity(text, kind, unit);
  if (reading.kind !== "value") throw new Error(`"${text}" in a ${unit} field read as ${JSON.stringify(reading)}`);
  return reading.value;
}

describe("typed units, against values worked by hand (M19.12c)", () => {
  it("has a hand value for every unit of the table, and no other", () => {
    const table = Object.entries(unitsTable.kinds).flatMap(([kind, entry]) => Object.keys(entry.units).map((u) => `${kind} ${u}`));
    expect(BY_HAND.map(({ kind, unit }) => `${kind} ${unit}`).sort()).toEqual(table.sort());
  });

  // The ratio's unit, "1", is digits alone and is never typed (a ratio is typed as a bare number).
  const TYPED = BY_HAND.filter(({ unit }) => unit !== "1");

  it.each(TYPED)("2.5 $unit typed in the SI field of $kind", ({ kind, unit, si, offset = 0 }) => {
    expectClose(readValue(`2.5 ${unit}`, kind, siOf(kind)), 2.5 * si + offset);
  });

  // A kind whose SI unit is "1" (the error estimate's fraction, M21.7) has no SI value to type.
  const BACK = TYPED.filter(({ kind }) => siOf(kind) !== "1");

  it.each(BACK)("the SI value of 2.5 $unit typed in a $unit field of $kind", ({ kind, unit, si, offset = 0 }) => {
    expectClose(readValue(`${2.5 * si + offset} ${siOf(kind)}`, kind, unit), 2.5);
  });

  it("converts between two units neither of which is SI", () => {
    expectClose(readValue("25 mm", "length", "in"), 25e-3 / IN);
    expectClose(readValue("3 ksi", "pressure", "MPa"), (3000 * LBF) / (IN * IN) / 1e6);
    expectClose(readValue("68 °F", "temperature", "°C"), 20);
    expectClose(readValue("-40 °C", "temperature", "°F"), -40);
    expectClose(readValue("1 ft²", "area", "in²"), 144);
    expectClose(readValue("0.284 lb/in³", "density", "kg/m³"), (0.284 * LB) / IN ** 3);
  });

  it("leaves a bare number in the field's own unit", () => {
    for (const { kind, unit } of BY_HAND) {
      expect(readQuantity("25", kind, unit)).toEqual({ kind: "value", value: 25, typed: null, text: "25" });
      expect(readQuantity("-2.1e5", kind, unit)).toMatchObject({ kind: "value", value: -2.1e5, typed: null });
    }
  });

  it("keeps the number typed, unconverted, when the unit typed is the field's own", () => {
    expect(readQuantity("25 mm", "length", "mm")).toEqual({ kind: "value", value: 25, typed: "mm", text: "25" });
    expect(readQuantity("0.1mm", "length", "mm")).toEqual({ kind: "value", value: 0.1, typed: "mm", text: "0.1" });
  });

  it("shows and stores a converted value to the fewest digits that hold its SI value", () => {
    expect(readQuantity("68 °F", "temperature", "°C")).toEqual({ kind: "value", value: 20, typed: "°F", text: "20" });
    expect(readQuantity("-40 C", "temperature", "°F")).toEqual({ kind: "value", value: -40, typed: "°C", text: "-40" });
    expect(readQuantity("800 mm²", "area", "in²")).toMatchObject({ text: "1.24000248000496" });
    expect(readQuantity("25 mm", "length", "m")).toEqual({ kind: "value", value: 0.025, typed: "mm", text: "0.025" });
    expect(readQuantity("1 in", "length", "mm")).toEqual({ kind: "value", value: 25.4, typed: "in", text: "25.4" });
    const ksi = readQuantity("3 ksi", "pressure", "MPa");
    expect(ksi).toMatchObject({ kind: "value", typed: "ksi", text: "20.684271879505" });
    if (ksi.kind === "value") expect(ksi.value).toBe(20.684271879505);
  });

  it("refuses a unit of another quantity, naming its kind and the field's units", () => {
    expect(readQuantity("25 mm", "pressure", "MPa")).toEqual({
      kind: "problem",
      problem: "mm is a unit of length, not of pressure. Use Pa, kPa, MPa, GPa, bar, psi or ksi.",
    });
    expect(readQuantity("100 N", "length", "mm")).toEqual({
      kind: "problem",
      problem: "N is a unit of force, not of length. Use m, cm, mm, in or ft.",
    });
    expect(readQuantity("20 °C", "length", "mm")).toMatchObject({ kind: "problem", problem: expect.stringContaining("unit of temperature") });
    expect(readQuantity("5 kN·m", "force", "N")).toMatchObject({ kind: "problem", problem: expect.stringContaining("unit of moment") });
    expect(readQuantity("2 g", "density", "kg/m³")).toMatchObject({ kind: "problem", problem: expect.stringContaining("unit of acceleration") });
  });

  it("refuses a unit it does not know, and keeps letter case", () => {
    expect(readQuantity("3 furlong", "length", "m")).toEqual({
      kind: "problem",
      problem: "furlong is not a unit of length. Use m, cm, mm, in or ft.",
    });
    // mPa would be a thousandth of a pascal, MPa a million: case is never guessed.
    expect(readQuantity("3 mpa", "pressure", "MPa")).toMatchObject({ kind: "problem" });
    expect(readQuantity("3 mPa", "pressure", "MPa")).toMatchObject({ kind: "problem" });
    expect(readQuantity("25 MM", "length", "mm")).toMatchObject({ kind: "problem" });
  });

  it("refuses text that is not a number, and an exponent still being typed", () => {
    for (const text of ["mm", "abc", "2.1e", "2.1e-", "Infinity"]) {
      expect(readQuantity(text, "length", "mm")).toEqual({
        kind: "problem",
        problem: "Enter a number, for example 210 or 2.1e5, or a number with its unit, for example 25 mm.",
      });
    }
    expect(readQuantity("1e400 mm", "length", "mm")).toMatchObject({ kind: "problem" });
    expect(readQuantity("1.2.3 mm", "length", "mm")).toMatchObject({ kind: "problem" });
  });

  it("refuses a value that overflows once converted", () => {
    expect(readQuantity("1e306 ft", "length", "mm")).toEqual({
      kind: "problem",
      problem: "1e306 ft is too large to hold once converted to mm. Enter a smaller value.",
    });
    expect(readQuantity("1e308 GPa", "pressure", "Pa")).toMatchObject({ kind: "problem" });
  });

  it("never reads a sign or digits alone as a unit, nor a bare slash as degrees", () => {
    expect(readQuantity("5 1", "ratio", "1")).toMatchObject({ kind: "problem" });
    expect(readQuantity("12-1/K", "thermalExpansion", "1/K")).toMatchObject({ kind: "problem" });
    expect(readQuantity("12 1/K", "thermalExpansion", "1/°C")).toMatchObject({ kind: "value", value: 12 });
    // 1/s is not a unit of the table: "/s" must not quietly mean °/s, 57 times smaller than rad/s.
    expect(unitNamed("/s", "angularVelocity")).toBeUndefined();
    expect(unitNamed("deg/s", "angularVelocity")).toBe("°/s");
  });

  it("shows a number typed in the field's own unit as typed, as it is stored", () => {
    const reading = readQuantity("1.2345678901234567 mm", "length", "mm");
    expect(reading).toMatchObject({ kind: "value", value: 1.2345678901234567, text: "1.2345678901234567" });
  });

  it("reads empty text as no value", () => {
    expect(readQuantity("  ", "length", "mm")).toEqual({ kind: "empty" });
  });

  it("takes the table's units in plain keyboard letters", () => {
    const spelt: [string, string, string][] = [
      ["length", "mm", "mm"],
      ["area", "mm2", "mm²"],
      ["area", "in^2", "in²"],
      ["density", "kg/m3", "kg/m³"],
      ["density", "lb/in^3", "lb/in³"],
      ["moment", "N.m", "N·m"],
      ["moment", "N*mm", "N·mm"],
      ["moment", "lbf-in", "lbf·in"],
      ["moment", "kNm", "kN·m"],
      ["temperature", "degC", "°C"],
      ["temperature", "C", "°C"],
      ["temperature", "deg F", "°F"],
      ["temperatureDifference", "F", "°F"],
      ["angularVelocity", "deg/s", "°/s"],
      ["thermalExpansion", "um/(m*K)", "µm/(m·K)"],
      ["thermalExpansion", "1/degF", "1/°F"],
      ["thermalConductivity", "W/(m.K)", "W/(m·K)"],
      ["thermalConductivity", "BTU/(h*ft*F)", "BTU/(h·ft·°F)"],
      ["heatTransferCoefficient", "W/(m2.K)", "W/(m²·K)"],
      ["heatGeneration", "W/mm3", "W/mm³"],
      ["strain", "ue", "µε"],
      ["strain", "με", "µε"],
      ["acceleration", "m/s2", "m/s²"],
    ];
    for (const [kind, typed, unit] of spelt) expect(unitNamed(typed, kind), `${typed} (${kind})`).toBe(unit);
    expectClose(readValue("7850 kg/m3", "density", "t/mm³"), 7850e-12);
    expectClose(readValue("20 degC", "temperature", "K"), 293.15);
  });

  it("spells no two units of one kind alike, so plain letters never name the wrong unit", () => {
    for (const [kind, entry] of Object.entries(unitsTable.kinds)) {
      const spelt = Object.keys(entry.units).map(spelling);
      expect(new Set(spelt).size, kind).toBe(spelt.length);
    }
  });
});

/** The problem a text is refused with, or a failure naming what it was read as. */
function problemOf(reading: ReturnType<typeof readNumber>): string {
  if (reading.kind !== "problem") throw new Error(`Read as ${JSON.stringify(reading)}`);
  return reading.problem;
}

describe("a comma in a number (M24.35, ADR-402)", () => {
  // Each text beside the value it stands for, written out by hand.
  const DECIMAL: [string, number, string][] = [
    ["12,5", 12.5, "12.5"],
    ["1,25", 1.25, "1.25"],
    ["-12,5", -12.5, "-12.5"],
    ["+0,5", 0.5, "+0.5"],
    ["7,85123", 7.85123, "7.85123"],
    ["2,1e5", 210000, "2.1e5"],
    [" 12,5 ", 12.5, "12.5"],
    // Three digits follow, but no number has its thousands written so.
    ["0,125", 0.125, "0.125"],
    ["-0,001", -0.001, "-0.001"],
    ["1250,125", 1250.125, "1250.125"],
    [",5", 0.5, "0.5"],
    [",125", 0.125, "0.125"],
    // Still being typed.
    ["12,", 12, "12"],
  ];

  it.each(DECIMAL)("reads %s, where the comma can only be the decimal mark", (text, value, shows) => {
    expect(readQuantity(text, "pressure", "MPa")).toEqual({ kind: "value", value, typed: null, text: shows });
    expect(readNumber(text)).toEqual({ kind: "value", value, typed: null, text: shows });
  });

  it("reads it before a unit too, and converts the value as one typed with a point", () => {
    expect(readQuantity("12,5 MPa", "pressure", "MPa")).toEqual({ kind: "value", value: 12.5, typed: "MPa", text: "12.5" });
    expect(readQuantity("12,5MPa", "pressure", "MPa")).toEqual({ kind: "value", value: 12.5, typed: "MPa", text: "12.5" });
    expect(readQuantity("0,2 in", "length", "mm")).toEqual({ kind: "value", value: 5.08, typed: "in", text: "5.08" });
    expect(readQuantity("1,2e-5 1/K", "thermalExpansion", "1/°C")).toEqual({ kind: "value", value: 1.2e-5, typed: "1/K", text: "0.000012" });
    for (const { kind, unit } of BY_HAND.filter((u) => u.unit !== "1")) {
      expect(readQuantity(`2,5 ${unit}`, kind, siOf(kind)), `${kind} ${unit}`).toEqual(readQuantity(`2.5 ${unit}`, kind, siOf(kind)));
    }
  });

  // One to three digits, a comma, three digits: 1250 or 1.25, a thousand times apart.
  const TWO_WAYS: [string, string, string, number][] = [
    ["1,250", "1250", "1.250", 1.25],
    ["12,500", "12500", "12.500", 12.5],
    ["100,000", "100000", "100.000", 100],
    ["-1,250", "-1250", "-1.250", -1.25],
    // The unit and the exponent stay: 1250 for 1,250 kPa would be 1250 MPa in this field.
    ["1,250 kPa", "1250 kPa", "1.250 kPa", 0.00125],
    ["1,250kPa", "1250kPa", "1.250kPa", 0.00125],
    ["1,250e3", "1250e3", "1.250e3", 1250],
  ];

  it.each(TWO_WAYS)("refuses %s, which can be read two ways, and says what to type for each", (text, thousands, decimals, value) => {
    const problem = `${text} can be read two ways. Type ${thousands} if the comma marks thousands, or ${decimals} if it marks decimals.`;
    expect(problemOf(readQuantity(text, "pressure", "MPa"))).toBe(problem);
    expect(problemOf(readNumber(text))).toBe(problem);
    // What it says to type is read as what it says it is.
    expect(readQuantity(thousands, "pressure", "MPa")).toMatchObject({ kind: "value", value: 1000 * value });
    expect(readQuantity(decimals, "pressure", "MPa")).toMatchObject({ kind: "value", value });
  });

  // Marks that can only be between thousands: English, India's lakhs, and points as in German.
  const MARKED: [string, string][] = [
    ["1,250,000", "1250000"],
    ["29,000,000 psi", "29000000 psi"],
    ["1,250.5e3", "1250.5e3"],
    ["1,250.5", "1250.5"],
    ["-1,250.50", "-1250.50"],
    ["12,50,000", "1250000"],
    ["1,25,000.5", "125000.5"],
    ["1.250,5", "1250.5"],
    ["1.250.000", "1250000"],
    ["1.250.000,75", "1250000.75"],
  ];

  it.each(MARKED)("refuses %s with the number to type without its marks", (text, plain) => {
    const problem = `Leave out the marks between thousands: type ${plain}.`;
    expect(problemOf(readQuantity(text, "pressure", "MPa"))).toBe(problem);
    expect(problemOf(readNumber(text))).toBe(problem);
  });

  it("asks for a number, and names no unit, where the marks make none", () => {
    const quantity = "Enter a number, for example 210 or 2.1e5, or a number with its unit, for example 25 MPa.";
    for (const text of ["1,2,3", "10,20,30", "1,250,00", "12,5.3", "12.5,3", "1.2.3", "1,,5", "1 250", "1 250,5", "1 250 MPa", "1'250", "2.1e5,5", ",", "-,"]) {
      expect(problemOf(readNumber(text)), text).toBe("Enter a number, for example 210 or 2.1e5.");
      if (/^-?\d/.test(text)) expect(problemOf(readQuantity(text, "pressure", "MPa")), text).toBe(quantity);
    }
  });

  it("shows 1.250 as the 1.25 it is read as, which many who write 12,5 mean as 1250", () => {
    for (const [text, value, shows] of [["1.250", 1.25, "1.25"], ["25.000", 25, "25"], ["-1.500", -1.5, "-1.5"], ["100.000", 100, "100"]] as const) {
      expect(readNumber(text)).toEqual({ kind: "value", value, typed: null, text: shows });
      expect(readQuantity(text, "force", "N")).toEqual({ kind: "value", value, typed: null, text: shows });
      expect(readQuantity(`${text} N`, "force", "N")).toEqual({ kind: "value", value, typed: "N", text: shows });
    }
    // Nobody writes a thousand so.
    for (const text of ["0.250", "1250.500", "1.25", "1.2500", "2.375"]) expect(readNumber(text)).toMatchObject({ text });
  });

  it("changes nothing for a number without a comma", () => {
    for (const text of ["1250", "1.255", "-0.5", ".5", "5.", "2.1e5", "1e-3", " 7 "]) {
      expect(readNumber(text), text).toEqual({ kind: "value", value: Number(text), typed: null, text });
      expect(readQuantity(text, "length", "mm"), text).toEqual({ kind: "value", value: Number(text), typed: null, text });
    }
  });

  it("reads no number that is written with marks between its thousands, in any language, as another number", () => {
    // Written by the browser's own number formats, not by this project: each is read as itself or refused.
    const numbers = [0.125, 0.5, 1.25, 12.5, 999, 999.125, 1000, 1000.5, 1250, 1250.125, 12500, 125000, 125000.25, 1e6, 1250000, 12500000.5, 2.9e7, 1.25e9];
    const misread: string[] = [];
    for (const locale of ["en-US", "en-IN", "de-DE", "fr-FR", "es-ES", "pt-BR", "pl-PL", "de-CH", "sv-SE", "hi-IN"]) {
      for (const digits of [0, 1, 2, 3, 4]) {
        for (const n of numbers) {
          const written = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: 4, useGrouping: true }).format(n);
          const reading = readNumber(written);
          if (reading.kind === "value" && reading.value !== n) misread.push(written);
        }
      }
    }
    // A point is always the decimal mark (ADR-402 item 4): 1.250 is one and a quarter, as it always was.
    expect([...new Set(misread)].filter((text) => !/^\d{1,3}\.\d{3}$/.test(text))).toEqual([]);
    expect(misread).toContain("1.250");
  });
});
