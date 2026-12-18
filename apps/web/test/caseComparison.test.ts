// SPDX-License-Identifier: AGPL-3.0-or-later
// The comparison of a run of a copied verification case with the case's reference values (SPEC
// 19.6, M21.6, ADR-320): each kind of check read by the harness's rules and written as its table
// writes it, and the checks the web app bundles.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunView } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { type CaseCheck, type CaseChecks, caseChecks, readCaseChecks } from "../src/home/caseChecks";
import { compareRun, type FaceBox, fieldOf, filesWanted, nameFaces, pythonG, READ_QUANTITIES, type RunFiles, signedFixed } from "../src/setup/caseComparison";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import type { ResultField, ResultFields } from "../src/viewer/resultFields";

const PSI = 6894.757293168361;

/** Two faces: tag 1, a square of four vertices at x = 0; tag 2, a square of four at x = 1. */
function surface(): DisplayMesh {
  const positions = new Float32Array([
    0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1,
    // tag 2
    1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1,
  ]);
  return {
    positions,
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
    faces: [
      { tag: 1, firstVertex: 0, vertexCount: 4, firstTriangle: 0, triangleCount: 2 },
      { tag: 2, firstVertex: 4, vertexCount: 4, firstTriangle: 2, triangleCount: 2 },
    ],
  };
}

function field(kind: string, components: number, values: number[]): ResultField {
  return { kind, components, values: new Float32Array(values) };
}

function fields(entries: Record<string, ResultField>): ResultFields {
  const first = Object.values(entries)[0];
  return { vertexCount: first === undefined ? 0 : first.values.length / first.components, fields: new Map(Object.entries(entries)) };
}

const TOPOLOGY: FaceBox[] = [
  { tag: 1, bbox: [0, 0, 0, 0, 1, 1] },
  { tag: 2, bbox: [1, 0, 0, 1, 1, 1] },
];

function checks(list: CaseCheck[], faces: CaseChecks["faces"] = {}): CaseChecks {
  return {
    id: "V-99",
    title: "A case",
    faceSlack: 1e-5,
    boxSlack: 1e-6,
    faces: {
      start: { min: [0, 0, 0], max: [0, 1, 1] },
      end: { min: [1, 0, 0], max: [1, 1, 1] },
      ...faces,
    },
    checks: list,
  };
}

function files(values: ResultFields, more: Partial<RunFiles> = {}): RunFiles {
  return { surface: surface(), fields: new Map([[1, values]]), nodes: null, ...more };
}

const run = (result: unknown) => ({ result }) as Pick<RunView, "result">;

describe("numbers as the harness writes them", () => {
  it("writes a value with five significant digits as Python's .5g does", () => {
    const cases: [number, string][] = [
      [0.0643128, "0.064313"],
      [-0.0643128, "-0.064313"],
      [14.5, "14.5"],
      [99973.98, "99974"],
      [123456.7, "1.2346e+05"],
      [0.00012345, "0.00012345"],
      [0.000012345, "1.2345e-05"],
      [1e-7, "1e-07"],
      [-2.5e-12, "-2.5e-12"],
      [100000, "1e+05"],
      [99999.5, "1e+05"],
      [500, "500"],
      [-0.000145, "-0.000145"],
      [6e21, "6e+21"],
      [12345.65, "12346"],
      [0, "0"],
      [-0, "-0"],
      // Exactly halfway: Python rounds to the even digit, JavaScript's toFixed away from zero.
      [1234.25, "1234.2"],
      [1234.75, "1234.8"],
      [-1234.25, "-1234.2"],
      [123445, "1.2344e+05"],
    ];
    for (const [value, text] of cases) expect(pythonG(value), String(value)).toBe(text);
  });

  it("writes a difference always signed, as Python's +.2f and +.4f do", () => {
    expect(signedFixed(0, 2)).toBe("+0.00");
    expect(signedFixed(-0, 2)).toBe("-0.00");
    expect(signedFixed(-0.001, 2)).toBe("-0.00");
    expect(signedFixed(-0.001, 4)).toBe("-0.0010");
    expect(signedFixed(0.005, 2)).toBe("+0.01");
    expect(signedFixed(1.23456, 4)).toBe("+1.2346");
    expect(signedFixed(-12.3449, 2)).toBe("-12.34");
    expect(signedFixed(0.125, 2)).toBe("+0.12");
    expect(signedFixed(0.375, 2)).toBe("+0.38");
    expect(signedFixed(-0.125, 2)).toBe("-0.12");
    // Not halfway: 2.675 is a little under it as a double.
    expect(signedFixed(2.675, 2)).toBe("+2.67");
  });
});

describe("reading a check from a run", () => {
  it("takes the mean over the face's vertices inside the box, in the reference's unit", () => {
    // von Mises 100, 200, 300, 400 psi at tag 1's vertices; the box holds the two at z = 0 and z = 1 on y = 1.
    const values = fields({ vonMises: field("pressure", 1, [100, 200, 300, 400, 0, 0, 0, 0].map((v) => v * PSI)) });
    const list: CaseCheck[] = [
      { name: "Whole face", quantity: "vonMises", kind: "pressure", reference: 250 * PSI, unit: "psi", face: "start" },
      {
        name: "Top edge",
        quantity: "vonMises",
        kind: "pressure",
        reference: 200 * PSI,
        unit: "psi",
        face: "start",
        box: { min: [0, 1, 0], max: [0, 1, 1] },
      },
    ];
    const rows = compareRun(checks(list), TOPOLOGY, run({}), files(values));
    expect(rows).toEqual([
      { name: "Whole face", reference: "250 psi", found: "250 psi (4 vertices)", difference: "+0.00 %", problem: false },
      { name: "Top edge", reference: "200 psi", found: "250 psi (2 vertices)", difference: "+25.00 %", problem: false },
    ]);
  });

  it("reads displacement components, its size and radial part, stress components and principal stresses", () => {
    const u = [3, 4, 0, 3, 4, 0, 3, 4, 0, 3, 4, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0];
    const stress = Array.from({ length: 8 }, () => [1, 2, 3, 4, 5, 6]).flat();
    const principal = Array.from({ length: 8 }, () => [30, 20, 10]).flat();
    const values = fields({
      displacement: field("length", 3, u),
      stress: field("pressure", 6, stress),
      principalStress: field("pressure", 3, principal),
    });
    const list: CaseCheck[] = [
      { name: "u y", quantity: "displacement.y", kind: "length", reference: 4, unit: "m", face: "start" },
      { name: "|u|", quantity: "displacement", kind: "length", reference: 5, unit: "m", face: "start" },
      // At tag 2's vertices x = 1, y = 0 or 1: radial u = (ux x + uy y) / r.
      {
        name: "u radial at y = 0",
        quantity: "displacement.radial",
        kind: "length",
        reference: 1,
        unit: "mm",
        face: "end",
        box: { min: [1, 0, 0], max: [1, 0, 1] },
      },
      { name: "σyz", quantity: "stress.yz", kind: "pressure", reference: 5, unit: "Pa", face: "start" },
      { name: "σ3", quantity: "principal.3", kind: "pressure", reference: 10, unit: "Pa", face: "end" },
    ];
    const rows = compareRun(checks(list), TOPOLOGY, run({}), files(values));
    expect(rows.map((r) => [r.found, r.difference])).toEqual([
      ["4 m (4 vertices)", "+0.00 %"],
      ["5 m (4 vertices)", "+0.00 %"],
      ["1000 mm (2 vertices)", "+0.00 %"],
      ["5 Pa (4 vertices)", "+0.00 %"],
      ["10 Pa (4 vertices)", "+0.00 %"],
    ]);
  });

  it("reads a tensor and a vector in a cylindrical system's components about its axis", () => {
    // A uniform stress of σxx = 10 and σyy = 20 seen from an axis along z through the origin: at
    // (1, 0, z) radial is x (σrr = 10, σθθ = 20); at (1, 1, z) both are the mean, 15, and σrθ = 5.
    const stress = Array.from({ length: 8 }, () => [10, 20, 0, 0, 0, 0]).flat();
    const u = Array.from({ length: 8 }, () => [2, 0, 0]).flat();
    const values = fields({ stress: field("pressure", 6, stress), displacement: field("length", 3, u) });
    const cylinder = {
      kind: "cylindrical" as const,
      axes: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ] as const,
      origin: [0, 0, 0] as const,
    };
    const atY0 = { min: [1, 0, 0], max: [1, 0, 1] } as const;
    const atY1 = { min: [1, 1, 0], max: [1, 1, 1] } as const;
    const list: CaseCheck[] = [
      { name: "σrr", quantity: "stress.xx", kind: "pressure", reference: 10, unit: "Pa", face: "end", box: atY0, components: cylinder },
      { name: "σθθ", quantity: "stress.yy", kind: "pressure", reference: 20, unit: "Pa", face: "end", box: atY0, components: cylinder },
      { name: "σθθ at 45°", quantity: "stress.yy", kind: "pressure", reference: 15, unit: "Pa", face: "end", box: atY1, components: cylinder },
      { name: "σrθ at 45°", quantity: "stress.xy", kind: "pressure", reference: 5, unit: "Pa", face: "end", box: atY1, components: cylinder },
      { name: "u θ at 45°", quantity: "displacement.y", kind: "length", reference: -Math.SQRT2, unit: "m", face: "end", box: atY1, components: cylinder },
    ];
    const rows = compareRun(checks(list), TOPOLOGY, run({}), files(values));
    expect(rows.map((r) => r.found)).toEqual([
      "10 Pa (2 vertices)",
      "20 Pa (2 vertices)",
      "15 Pa (2 vertices)",
      "5 Pa (2 vertices)",
      "-1.4142 m (2 vertices)",
    ]);
    expect(fieldOf(list[0] as CaseCheck)).toBe("stress");
  });

  it("reads a support's reaction and moment, a load's heat flow and a mode's frequency from the summary", () => {
    const result = {
      reactions: [{ supportId: "fixed-1", force: [0, 2224.11, 0], moment: [0, 0, -10] }],
      heatFlows: [{ loadId: "flux-1", heat: 49.5 }],
      frequencies: [0.002, 101, 205],
    } as unknown as RunView["result"];
    const list: CaseCheck[] = [
      { name: "Clamp", quantity: "reaction.y", kind: "force", reference: 2224.111, unit: "lbf", support: "fixed-1" },
      { name: "Moment", quantity: "moment.z", kind: "moment", reference: -10, unit: "N·m", support: "fixed-1" },
      { name: "Heat in", quantity: "heatFlow", kind: "heatFlow", reference: 50, unit: "W", load: "flux-1" },
      { name: "Mode 2", quantity: "frequency", kind: "frequency", reference: 100, unit: "Hz", mode: 2 },
      { name: "Rigid mode", quantity: "frequency", kind: "frequency", reference: 0, unit: "Hz", mode: 1, relativeTo: 3 },
    ];
    const rows = compareRun(checks(list), TOPOLOGY, run(result), files(fields({})));
    expect(rows.map((r) => [r.reference, r.found, r.difference])).toEqual([
      ["500 lbf", "500 lbf (support fixed-1)", "-0.00 %"],
      ["-10 N·m", "-10 N·m (support fixed-1)", "+0.00 %"],
      ["50 W", "49.5 W (load flux-1)", "-1.00 %"],
      ["100 Hz", "101 Hz (mode 2)", "+1.0000 %"],
      ["0 Hz", "0.002 Hz (mode 1)", "+0.0010 % of mode 3"],
    ]);
  });

  it("reads the mesh nodes inside a box for a check inside the body", () => {
    const positions = new Float64Array([0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.6, 1, 1, 1]);
    const nodes = fields({ temperature: field("temperature", 1, [300, 310, 320, 400]) });
    const list: CaseCheck[] = [
      {
        name: "Middle",
        quantity: "temperature",
        kind: "temperature",
        reference: 315 + 0,
        unit: "°C",
        inside: true,
        box: { min: [0.4, 0.4, 0.4], max: [0.6, 0.6, 0.6] },
      },
    ];
    const read = files(fields({}), { nodes: { positions, fields: new Map([[1, nodes]]) } });
    expect(filesWanted(checks(list), run({}))).toEqual({ sets: [], nodeFields: [{ set: 1, field: "temperature" }] });
    const [row] = compareRun(checks(list), TOPOLOGY, run({}), read);
    expect(row?.found).toBe("41.85 °C (2 nodes inside)");
    expect(row?.reference).toBe("41.85 °C");
  });

  it("reads a load case's own values and summary in a run of load cases", () => {
    const one = fields({ displacement: field("length", 3, Array.from({ length: 8 }, () => [1, 0, 0]).flat()) });
    const two = fields({ displacement: field("length", 3, Array.from({ length: 8 }, () => [2, 0, 0]).flat()) });
    const result = {
      reactions: [{ supportId: "fixed", force: [-1, 0, 0] }],
      resultSets: [
        { id: "lc-1", name: "One", set: 1, result: { reactions: [{ supportId: "fixed", force: [-1, 0, 0] }] } },
        { id: "combo", name: "Twice", set: 2, result: { reactions: [{ supportId: "fixed", force: [-2, 0, 0] }] } },
      ],
    } as unknown as RunView["result"];
    const list: CaseCheck[] = [
      { name: "u in one", quantity: "displacement.x", kind: "length", reference: 1, unit: "m", face: "end", set: "lc-1" },
      { name: "u twice", quantity: "displacement.x", kind: "length", reference: 2, unit: "m", face: "end", set: "combo" },
      { name: "R twice", quantity: "reaction.x", kind: "force", reference: -2, unit: "N", support: "fixed", set: "combo" },
      { name: "Gone", quantity: "displacement.x", kind: "length", reference: 2, unit: "m", face: "end", set: "lc-9" },
    ];
    expect(filesWanted(checks(list), run(result))).toEqual({ sets: [1, 2], nodeFields: [] });
    const rows = compareRun(checks(list), TOPOLOGY, run(result), {
      surface: surface(),
      fields: new Map([
        [1, one],
        [2, two],
      ]),
      nodes: null,
    });
    expect(rows.map((r) => r.found)).toEqual([
      "1 m (4 vertices)",
      "2 m (4 vertices)",
      "-2 N (support fixed)",
      "This run has no result set lc-9, which the check reads: its load cases or combinations are not the case's.",
    ]);
    expect(rows[3]?.problem).toBe(true);
    expect(rows[3]?.difference).toBe("");
  });

  it("says why a check cannot be read, and still reads the others", () => {
    const values = fields({ displacement: field("length", 3, new Array(24).fill(0)) });
    const topology: FaceBox[] = [...TOPOLOGY, { tag: 3, bbox: [1, 0, 0, 1, 1, 1] }];
    const list: CaseCheck[] = [
      { name: "Stress", quantity: "vonMises", kind: "pressure", reference: 1, unit: "Pa", face: "start" },
      { name: "Twice", quantity: "displacement.x", kind: "length", reference: 1, unit: "m", face: "end" },
      { name: "Nowhere", quantity: "displacement.x", kind: "length", reference: 1, unit: "m", face: "gone" },
      { name: "Empty box", quantity: "displacement.x", kind: "length", reference: 1, unit: "m", face: "start", box: { min: [5, 5, 5], max: [6, 6, 6] } },
      { name: "No support", quantity: "reaction.x", kind: "force", reference: 1, unit: "N", support: "fixed-9" },
      { name: "Modes", quantity: "frequency", kind: "frequency", reference: 1, unit: "Hz", mode: 4 },
      { name: "Fine", quantity: "displacement.x", kind: "length", reference: 1, unit: "m", face: "start" },
    ];
    const rows = compareRun(checks(list, { gone: { min: [9, 9, 9], max: [9, 9, 9] } }), topology, run({}), files(values));
    expect(rows.map((r) => [r.problem, r.found])).toEqual([
      [true, "This run's result has no vonMises field, so vonMises cannot be read from it: its analysis or output requests are not the case's."],
      [true, "2 faces of this geometry are where the case's face end is, so the check cannot be read: the geometry or its preparation is not the case's."],
      [true, "No face of this geometry is where the case's face gone is, so the check cannot be read: the geometry or its preparation is not the case's."],
      [true, "No surface vertex of the face start lies in the check's box."],
      [true, "This run's result has no reaction at the support fixed-9, which the check reads."],
      [true, "This run found 0 modes; the check needs 4."],
      [false, "0 m (4 vertices)"],
    ]);
    expect(rows[6]?.difference).toBe("-100.00 %");
  });

  it("says a value that is not a number rather than show it against the reference", () => {
    // A radial component read on the axis, or a field the solver left empty, is NaN.
    const values = fields({ temperature: field("temperature", 1, Array.from({ length: 8 }, () => Number.NaN)) });
    const [row] = compareRun(
      checks([{ name: "T", quantity: "temperature", kind: "temperature", reference: 300, unit: "K", face: "start" }]),
      TOPOLOGY,
      run({}),
      files(values),
    );
    expect(row?.problem).toBe(true);
    expect(row?.found).toBe("This run's value for the check, read at 4 vertices, is not a number.");
  });

  it("names a face by its bounding box within the case's slack", () => {
    const named = nameFaces(checks([]), [
      { tag: 7, bbox: [0.000004, 0, 0, 0, 1, 1.000009] },
      { tag: 8, bbox: [1, 0, 0, 1, 1, 1.00002] },
    ]);
    expect(named.get("start")).toBe(7);
    expect(typeof named.get("end")).toBe("string");
  });
});

describe("the quantities the web app reads", () => {
  it("are the harness's, as case-checks.json lists them", () => {
    // A quantity the harness learns is written into the file; read it here before the file is.
    const file = JSON.parse(readFileSync(join(import.meta.dirname, "../../../verification/case-checks.json"), "utf8")) as { quantities: string[] };
    expect([...READ_QUANTITIES].sort()).toEqual([...file.quantities].sort());
  });

  it("refuse a quantity outside them rather than read it as the displacement", () => {
    const values = fields({ displacement: field("length", 3, Array.from({ length: 8 }, () => [0.007, 0, 0]).flat()) });
    const [row] = compareRun(
      checks([{ name: "Contact pressure", quantity: "contactPressure", kind: "pressure", reference: 5e6, unit: "MPa", face: "start" }]),
      TOPOLOGY,
      run({}),
      files(values),
    );
    expect(row?.problem).toBe(true);
    expect(row?.found).toMatch(/does not read contactPressure/);
  });
});

describe("the checks the web app holds", () => {
  it("reads every case's checks from the bundled file, and none for an example", async () => {
    const v24 = await caseChecks("V-24");
    expect(v24?.title).toBe("Bar stretched by a prescribed displacement");
    expect(v24?.checks[0]).toMatchObject({ name: "von Mises stress at the end (E ε)", quantity: "vonMises", unit: "ksi", face: "end" });
    expect(v24?.faces.end).toEqual({ min: [0.1016, 0, 0], max: [0.1016, 0.0127, 0.0127] });
    for (const id of ["A", "B", "V-01", "V-20", "V-30", "V-55"]) expect(await caseChecks(id), id).not.toBeNull();
    expect(await caseChecks("plate-with-hole")).toBeNull();
    expect(await caseChecks("constructor")).toBeNull();
  });

  it("refuses a file of another shape", () => {
    const good = {
      version: 1,
      boxSlack: 1e-6,
      cases: { "V-01": { title: "T", faceSlack: 1e-5, faces: {}, checks: [{ name: "n", quantity: "vonMises", kind: "pressure", reference: 1, unit: "Pa" }] } },
    };
    expect(readCaseChecks(good, "V-01")?.checks).toHaveLength(1);
    expect(readCaseChecks({ ...good, version: 2 }, "V-01")).toBeNull();
    expect(readCaseChecks(good, "V-02")).toBeNull();
    const badCheck = structuredClone(good);
    (badCheck.cases["V-01"].checks[0] as Record<string, unknown>).reference = "1";
    expect(readCaseChecks(badCheck, "V-01")).toBeNull();
  });
});
