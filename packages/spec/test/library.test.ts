// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { checkMaterialLibrary, materialLibrary, type Quantity, unitsTable } from "../src";

/** The SI value of a quantity, from the units table's factor (none of these kinds has an offset). */
function si(quantity: Quantity, kind: string): number {
  const factor = unitsTable.kinds[kind]?.units[quantity.unit]?.factor;
  if (factor === undefined) throw new Error(`${quantity.unit} is not a ${kind} unit`);
  return quantity.value * factor;
}

describe("the material library", () => {
  it("holds 20 to 30 materials, as DECISIONS.md asks", () => {
    expect(materialLibrary.materials.length).toBeGreaterThanOrEqual(20);
    expect(materialLibrary.materials.length).toBeLessThanOrEqual(30);
  });

  it("gives every material a table or an equation of a cited reference", () => {
    const references = materialLibrary.references.map((reference) => reference.id);
    for (const material of materialLibrary.materials) {
      expect(references.some((id) => material.source?.startsWith(id)), material.name).toBe(true);
      expect(material.source, material.name).toMatch(/Table [0-9.]+(\(\w+\))?|Eq\. \(?[0-9.]+[a-z]?\)?/);
      // Every reference the source names is one the file cites.
      for (const id of ["FHWA-HIF-16-002", "NIST TN 1907", "NIST TN 1681", "MIL-HDBK-5G"]) {
        if (material.source?.includes(id)) expect(references, material.name).toContain(id);
      }
    }
  });

  // A unit or decimal slip in the file shows up as a value outside the range of engineering metals.
  it("has values within the range of engineering metals once converted to SI", () => {
    for (const material of materialLibrary.materials) {
      const name = material.name;
      expect(material.youngsModulus && si(material.youngsModulus, "pressure"), name).toBeGreaterThan(40e9);
      expect(material.youngsModulus && si(material.youngsModulus, "pressure"), name).toBeLessThan(250e9);
      expect(material.poissonsRatio, name).toBeGreaterThanOrEqual(0.25);
      expect(material.poissonsRatio, name).toBeLessThanOrEqual(0.36);
      expect(material.density && si(material.density, "density"), name).toBeGreaterThan(1500);
      expect(material.density && si(material.density, "density"), name).toBeLessThan(9000);
      // Fty of the weakest library product (356.0-T6 castings, 16 ksi) to 17-4PH H1075 (125 ksi)
      // and Inconel 718 (145 ksi); every library material has one (ADR-054).
      expect(material.yieldStrength && si(material.yieldStrength, "pressure"), name).toBeGreaterThan(100e6);
      expect(material.yieldStrength && si(material.yieldStrength, "pressure"), name).toBeLessThan(1100e6);
      // Ftu of the same column (ADR-275): from 356.0-T6 castings (25 ksi) to Inconel 718 (180 ksi), and
      // never below the yield strength beside it.
      expect(material.tensileStrength && si(material.tensileStrength, "pressure"), name).toBeGreaterThan(150e6);
      expect(material.tensileStrength && si(material.tensileStrength, "pressure"), name).toBeLessThan(1300e6);
      if (material.tensileStrength && material.yieldStrength) {
        expect(si(material.tensileStrength, "pressure"), name).toBeGreaterThan(si(material.yieldStrength, "pressure"));
      }
      if (material.thermalConductivity) {
        expect(si(material.thermalConductivity, "thermalConductivity"), name).toBeGreaterThan(5);
        expect(si(material.thermalConductivity, "thermalConductivity"), name).toBeLessThan(400);
      }
      if (material.thermalExpansion) {
        expect(si(material.thermalExpansion, "thermalExpansion"), name).toBeGreaterThan(5e-6);
        expect(si(material.thermalExpansion, "thermalExpansion"), name).toBeLessThan(30e-6);
      }
    }
  });

  // The structural steel's tables (ADR-275) are computed from the equations its source names: the
  // single values are the tables' own rows, and the rows follow the equations at a few temperatures.
  it("computes the structural steel's tables from NIST's equations", () => {
    const steel = materialLibrary.materials.find((m) => m.id === "lib-steel-structural");
    if (!steel) throw new Error("no structural steel");
    expect(steel).toMatchObject({
      youngsModulus: { value: 206, unit: "GPa" },
      poissonsRatio: 0.3,
      density: { value: 7850, unit: "kg/m³" },
      yieldStrength: { value: 50, unit: "ksi" },
      tensileStrength: { value: 65, unit: "ksi" },
    });
    const rows = (table: { rows: { temperature: number | null; value: number | null }[] } | null | undefined) =>
      new Map((table?.rows ?? []).map((row) => [row.temperature, row.value]));
    // NIST TN 1907 Eq. (4.1): E = E0 exp(-(dT/639)^3.768 / 2 - (dT/1650) / 2), dT = T - 20 °C.
    const e = (t: number) => 206 * Math.exp(-0.5 * ((t - 20) / 639) ** 3.768 - 0.5 * ((t - 20) / 1650));
    const youngs = rows(steel.youngsModulusTable);
    expect(youngs.get(20)).toBe(steel.youngsModulus?.value);
    for (const t of [100, 400, 700]) expect(youngs.get(t)).toBeCloseTo(e(t), 1);
    expect(steel.youngsModulusTable?.unit).toBe("GPa");
    // NIST TN 1681 Eq. 5.2a, strain from 20 °C over (T - 20): 1.2e-5 + 0.4e-8 (T + 20) per °C.
    const expansion = rows(steel.thermalExpansionTable);
    expect(steel.thermalExpansionTable?.referenceTemperature).toEqual({ value: 20, unit: "°C" });
    expect(expansion.get(100)).toBe(steel.thermalExpansion?.value);
    // In µm/(m·K), per kelvin as per °C, so that the cells read 12.48 and not 0.00001248.
    expect(steel.thermalExpansionTable?.unit).toBe("µm/(m·K)");
    for (const t of [100, 400, 750]) expect(expansion.get(t)).toBeCloseTo((1.2e-5 + 0.4e-8 * (t + 20)) * 1e6, 6);
    // NIST TN 1681 Eq. 5.7a: 54 - 3.33e-2 T W/(m·°C), to 800 °C.
    const conductivity = rows(steel.thermalConductivityTable);
    expect(conductivity.get(20)).toBe(steel.thermalConductivity?.value);
    for (const t of [20, 400, 800]) expect(conductivity.get(t)).toBeCloseTo(54 - 3.33e-2 * t, 2);
  });

  it("holds every library table to the rules a run holds it to", () => {
    const [first] = materialLibrary.materials;
    if (first === undefined) throw new Error("empty library");
    const table = { temperatureUnit: "°C", unit: "GPa", rows: [{ temperature: 100, value: 200 }, { temperature: 20, value: 206 }] };
    expect(() => checkMaterialLibrary({ ...materialLibrary, materials: [{ ...first, youngsModulusTable: table }] }, "test")).toThrow(
      `test: The Young's modulus table of "${first.name}": row 2 is not hotter than row 1. List the rows in rising temperature.`,
    );
  });

  it("keeps the source's printed values and units", () => {
    const al6061 = materialLibrary.materials.find((m) => m.id === "lib-al-6061");
    expect(al6061).toMatchObject({
      youngsModulus: { value: 9900, unit: "ksi" },
      poissonsRatio: 0.33,
      density: { value: 0.098, unit: "lb/in³" },
      thermalExpansion: null,
      yieldStrength: { value: 35, unit: "ksi" },
      tensileStrength: { value: 42, unit: "ksi" },
    });
    expect(si(al6061?.youngsModulus ?? { value: 0, unit: "ksi" }, "pressure")).toBeCloseTo(68.258e9, -6);
    const al7050 = materialLibrary.materials.find((m) => m.id === "lib-al-7050");
    expect(al7050?.thermalExpansion).toEqual({ value: 12.8, unit: "µin/(in·°F)" });
    // K as printed, Btu/[(hr)(ft²)(F)/ft] at 77 F: 91 of them are 157.5 W/(m·K).
    expect(al7050?.thermalConductivity).toEqual({ value: 91, unit: "BTU/(h·ft·°F)" });
    expect(si(al7050?.thermalConductivity ?? { value: 0, unit: "W/(m·K)" }, "thermalConductivity")).toBeCloseTo(157.5, 1);
  });

  it("refuses a library material without a source or with a unit of the wrong kind", () => {
    const [first] = materialLibrary.materials;
    if (first === undefined) throw new Error("empty library");
    const { source: _source, ...unsourced } = first;
    const raw = { ...materialLibrary, materials: [unsourced, { ...first, id: "lib-x", name: "X", density: { value: 1, unit: "ksi" } }] };
    expect(() => checkMaterialLibrary(raw, "test")).toThrow(
      `test: "${first.name}" needs a source; The density of material "X" is given in "ksi", which is not a density unit.`,
    );
  });
});
