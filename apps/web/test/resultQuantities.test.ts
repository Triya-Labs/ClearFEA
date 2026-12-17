// SPDX-License-Identifier: AGPL-3.0-or-later
// The result quantities of M21.7 (SPEC 11.1, 2.2.1, 2.2.4; ADR-303): which runs offer them, and
// what a contour says about itself: "nodal-averaged", the largest stresses at the integration
// points beside the nodal ones, and the warning on their difference.
import { emptySimulationSpec, type SolveResult, staticTemperatures } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { contourOf, legendOf, shapeOf } from "../src/layout/Viewer";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import {
  POINT_DIFFERENCE_LIMIT,
  pointAgreement,
  pointNotes,
  pointWarning,
  QUANTITIES,
  type Quantity,
  runQuantities,
  SPREAD_LIMIT,
  signedPercent,
  spreadWords,
} from "../src/viewer/resultFields";

const spec = emptySimulationSpec("g1", { bodies: [{ tag: 1 }], faces: [{ tag: 1 }] });
const units = { length: "mm", pressure: "MPa", strain: "µε", fraction: "%" };
const mpa = (value: number) => `${value / 1e6} MPa`;

const at = (value: number) => ({ value, element: 4, point: 2, body: 1, position: [0, 0, 0] as [number, number, number] });

/** A summary of a run solved since M21.7: the nodal largest von Mises stress 4 % above the
 * largest at the integration points. */
const summary: SolveResult = {
  nodes: 3,
  vonMises: { min: { value: 1e6, node: 0, position: [0, 0, 0] }, max: { value: 104e6, node: 1, position: [0, 0, 0] } },
  tresca: { max: { value: 110e6, node: 1, position: [0, 0, 0] } },
  equivalentStrain: { max: { value: 5e-4, node: 1, position: [0, 0, 0] } },
  stressError: { max: { value: 0.07, node: 2, position: [0, 0, 0] }, atPeak: 0.03 },
  integrationPoints: {
    points: 12,
    vonMises: at(100e6),
    tresca: at(106e6),
    principal1: at(90e6),
    principal3: at(-20e6),
    difference: 0.04,
    warned: false,
  },
  software: { calculix: "2.21" },
};

const SINCE_M21_7: Quantity[] = ["tresca", "maxShear", "equivalentStrain", "stressError"];
const strains = (Object.keys(QUANTITIES) as Quantity[]).filter((q) => /^(mechanical|thermal)Strain/.test(q));

describe("the quantities of M21.7 a run offers", () => {
  it("offers Tresca, maximum shear, equivalent strain and the error estimate only to a run that kept them", () => {
    const before = runQuantities({ spec, result: { ...summary, tresca: undefined } });
    const since = runQuantities({ spec, result: summary });
    for (const q of SINCE_M21_7) {
      expect(before).not.toContain(q);
      expect(since).toContain(q);
    }
    // A linear static run without a temperature load has no mechanical or thermal strain.
    expect(staticTemperatures(spec)).toBe(false);
    for (const q of strains) expect(since).not.toContain(q);
  });

  it("offers the mechanical and thermal strain where the static step had temperatures", () => {
    const change = { id: "t-1", type: "temperature" as const, name: "Heat", change: { value: 100, unit: "K" } };
    const heated = { ...spec, loads: [change] };
    const thermalStress = { ...spec, analysis: "thermal_stress" as const };
    expect(staticTemperatures(heated)).toBe(true);
    expect(staticTemperatures(thermalStress)).toBe(true);
    expect(staticTemperatures({ ...spec, analysis: "modal" as const })).toBe(false);
    for (const run of [heated, thermalStress]) {
      const offered = runQuantities({ spec: run, result: summary });
      expect(offered.filter((q) => strains.includes(q))).toEqual(strains);
      // Solved before M21.7: not offered, it has none.
      expect(runQuantities({ spec: run, result: { ...summary, tresca: undefined } })).not.toContain("thermalStrainXX");
    }
    expect(strains).toHaveLength(12);
    expect(QUANTITIES.thermalStrainXX).toMatchObject({ field: "thermalStrain", components: 6, component: 0, kind: "strain" });
    expect(QUANTITIES.mechanicalStrainZX).toMatchObject({ field: "mechanicalStrain", components: 6, component: 5 });
  });

  it("draws the error estimate as a fraction, not averaged, and the stresses and strains averaged", () => {
    expect(QUANTITIES.stressError).toMatchObject({ kind: "fraction", field: "stressError", components: 1 });
    expect(QUANTITIES.stressError.averaged).toBeUndefined();
    for (const q of ["vonMises", "tresca", "maxShear", "principal1", "stressXY", "strainXX", "equivalentStrain", "safetyFactor"] as const) {
      expect(QUANTITIES[q].averaged).toBe(true);
    }
    expect(QUANTITIES.displacement.averaged).toBeUndefined();
  });
});

describe("what a contour says about the integration points (SPEC 11.1)", () => {
  it("gives the largest von Mises stress at the points beside the nodal one, with their difference", () => {
    expect(pointNotes("vonMises", summary, mpa)).toEqual([
      "Largest in the model: 100 MPa at the integration points, 104 MPa at the nodes (+4.0 %)",
    ]);
    expect(pointNotes("tresca", summary, mpa)).toEqual(["Largest in the model: 106 MPa at the integration points, 110 MPa at the nodes"]);
    // The maximum shear stress is half the Tresca stress.
    expect(pointNotes("maxShear", summary, mpa)).toEqual(["Largest in the model: 53 MPa at the integration points, 55 MPa at the nodes"]);
    expect(pointNotes("principal1", summary, mpa)).toEqual(["Largest in the model: 90 MPa at the integration points"]);
    expect(pointNotes("principal3", summary, mpa)).toEqual(["Smallest in the model: -20 MPa at the integration points"]);
    expect(pointNotes("stressXX", summary, mpa)).toEqual([]);
    expect(pointNotes("vonMises", { ...summary, integrationPoints: undefined }, mpa)).toEqual([]);
    expect(pointWarning(summary)).toBeNull();
  });

  it("warns when the two differ by more than 10 %, either way", () => {
    const above = { ...summary, integrationPoints: { ...(summary.integrationPoints as NonNullable<SolveResult["integrationPoints"]>), difference: 0.125, warned: true } };
    const below = { ...above, integrationPoints: { ...above.integrationPoints, difference: -0.25 } };
    expect(POINT_DIFFERENCE_LIMIT).toBe(0.1);
    expect(pointNotes("vonMises", above, mpa)).toEqual([
      "Largest in the model: 100 MPa at the integration points, 104 MPa at the nodes (+12.5 %)",
      "Warning: more than 10 % apart; refine the mesh where the stress peaks",
    ]);
    expect(pointWarning(above)).toMatch(/^The largest nodal von Mises stress is 12\.5 % above the largest at the integration points, more than 10 %\. The nodal value is extrapolated from points inside the elements/);
    expect(pointWarning(above)).toContain("as in bending through a thin wall, where the nodal value is the better one");
    expect(pointWarning(below)).toMatch(/is 25\.0 % below the largest/);
    // The worker decides: a difference over the limit that it did not warn on stays quiet.
    expect(pointWarning({ ...summary, integrationPoints: { ...above.integrationPoints, warned: false } })).toBeNull();
    expect(signedPercent(0)).toBe("0.0 %");
    expect(signedPercent(-0.00001)).toBe("0.0 %");
    expect(signedPercent(-0.031)).toBe("-3.1 %");
  });

  it("names the elements' disagreement round the peak on a run solved since M21.15 (ADR-315)", () => {
    const points = summary.integrationPoints as NonNullable<SolveResult["integrationPoints"]>;
    // Past 10 % and the elements round the peak disagree by more than 5 %: the warning says so.
    const coarse = { ...summary, integrationPoints: { ...points, difference: 0.134, spread: 0.0996, warned: true } };
    expect(SPREAD_LIMIT).toBe(0.05);
    expect(pointNotes("vonMises", coarse, mpa)).toEqual([
      "Largest in the model: 100 MPa at the integration points, 104 MPa at the nodes (+13.4 %)",
      "Warning: more than 10 % apart and the elements round the peak disagree by 10.0 %; refine the mesh where the stress peaks",
    ]);
    expect(pointWarning(coarse)).toMatch(
      /^The largest nodal von Mises stress is 13\.4 % above the largest at the integration points, more than 10 %, and the elements round the peak disagree there by up to 10\.0 %, more than 5 %: /,
    );
    expect(pointWarning(coarse)).toContain(
      "so the mesh is too coarse for the stress where it peaks, the stress there is singular, or two materials meet there and the stress jumps between them",
    );
    expect(pointWarning(coarse)).not.toContain("where the nodal value is the better one");
    expect(pointAgreement(coarse)).toBeNull();
    // Past 10 % but the elements agree (exact bending through two 20-node hexahedra): no
    // warning, a note instead.
    const bending = { ...summary, integrationPoints: { ...points, difference: 0.268, spread: 0.00004, warned: false } };
    expect(pointWarning(bending)).toBeNull();
    expect(pointNotes("vonMises", bending, mpa)).toEqual([
      "Largest in the model: 100 MPa at the integration points, 104 MPa at the nodes (+26.8 %)",
      "More than 10 % apart, but the elements round the peak agree within 0.0 %",
    ]);
    expect(pointAgreement(bending)).toBe(
      "The largest nodal von Mises stress is 26.8 % above the largest at the integration points, but the elements round the peak agree there to within 0.0 %: the difference comes from how deep inside the elements the points lie, as in bending through a few elements, and the nodal value is the better of the two. Elements that agree do not show that the mesh is fine enough for the peak: where it matters, refine the mesh there and check that the peak holds.",
    );
    // Within 10 %, or below round-off (not warned, the spread over the line), no note.
    expect(pointAgreement({ ...summary, integrationPoints: { ...points, spread: 0.001 } })).toBeNull();
    expect(pointAgreement({ ...bending, integrationPoints: { ...bending.integrationPoints, spread: 0.2 } })).toBeNull();
    // Solved before M21.15: no spread, the words of before.
    expect(pointAgreement({ ...bending, integrationPoints: { ...points, difference: 0.268 } })).toBeNull();
    expect(spreadWords(0.004)).toBe("agree there to within 0.4 %");
    expect(spreadWords(0.05)).toBe("agree there to within 5.0 %");
    expect(spreadWords(0.126)).toBe("disagree there by up to 12.6 %");
  });

  it("labels a stress contour nodal-averaged in its legend, with the points' line, and not the displacement", () => {
    const mesh: DisplayMesh = {
      positions: Float32Array.from([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      faces: [{ tag: 1, firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 }],
    };
    const results = {
      vertexCount: 3,
      fields: new Map([
        ["displacement", { kind: "length", components: 3, values: new Float32Array(9) }],
        ["vonMises", { kind: "pressure", components: 1, values: Float32Array.from([1e6, 50e6, 104e6]) }],
        ["stressError", { kind: "fraction", components: 1, values: Float32Array.from([0, 0.07, 0.03]) }],
      ]),
    };
    const shape = shapeOf(mesh, results, "undeformed");
    if (typeof shape === "string") throw new Error(shape);
    const stress = contourOf(shape, results, { quantity: "vonMises", units, result: summary });
    if (typeof stress === "string") throw new Error(stress);
    expect(legendOf(stress).notes).toEqual([
      "Nodal-averaged: extrapolated from the integration points",
      "Largest in the model: 100 MPa at the integration points, 104 MPa at the nodes (+4.0 %)",
      "Undeformed shape",
    ]);
    // Without the run's summary (a figure of a run solved before M21.7) the label stays.
    const alone = contourOf(shape, results, { quantity: "vonMises", units });
    if (typeof alone === "string") throw new Error(alone);
    expect(alone.about).toEqual(["Nodal-averaged: extrapolated from the integration points"]);
    const error = contourOf(shape, results, { quantity: "stressError", units, result: summary });
    if (typeof error === "string") throw new Error(error);
    expect(error.about).toEqual([]);
    expect(legendOf(error).title).toBe("Error estimate (%)");
    expect(error.edges.at(-1)).toBeCloseTo(7, 5);
    const moved = contourOf(shape, results, { quantity: "displacement", units, result: summary });
    if (typeof moved === "string") throw new Error(moved);
    expect(moved.about).toEqual([]);
  });

  it("says a run solved before M21.7 has none of its fields", () => {
    const mesh: DisplayMesh = {
      positions: Float32Array.from([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      faces: [{ tag: 1, firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 }],
    };
    const results = { vertexCount: 3, fields: new Map([["displacement", { kind: "length", components: 3, values: new Float32Array(9) }]]) };
    const shape = shapeOf(mesh, results, "undeformed");
    if (typeof shape === "string") throw new Error(shape);
    expect(contourOf(shape, results, { quantity: "tresca", units })).toBe(
      "This run was solved before ClearFEA kept the Tresca and maximum shear stress, the equivalent strain and the error estimate, so it has none of them. Run the simulation again to see them.",
    );
    expect(contourOf(shape, results, { quantity: "thermalStrainXX", units })).toMatch(/^This run has no mechanical or thermal strain\./);
  });
});
