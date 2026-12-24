// SPDX-License-Identifier: AGPL-3.0-or-later
// Stress linearisation (SPEC 11.4, M21.1, ADR-286). SPEC 19.5's check for the tool: a classification
// line through a Lamé cylinder's wall gives the exact average hoop stress as its membrane, and its
// bending and peak match the closed-form distribution, in both linearisation methods, with the odd
// point rule enforced, on 10-node tetrahedra and on 20-node hexahedra, within 1 % on the membrane
// and the membrane plus bending. Here the wall is meshed by hand (body 1 hexahedra, body 2
// tetrahedra, both curved to the cylinder) and every node carries Lamé's exact stress, so what is
// tried is the sampling, the frame and the linearisation; the solved cylinder (V-01 and V-33) is
// the measurement in the pull request and `bench/linearisation-check.ts`.
//
// Lamé: an open tube of inner radius 40 mm and outer 60 mm under 10 MPa inside has
//   σr = A − B/r², σθ = A + B/r², σz = 0, with A = 8 MPa and B = 28,800 MPa·mm².
// Through the wall (x = r − 40 mm, t = 20 mm):
//   membrane:  σθm = A + B (1/ri − 1/ro)/t = 20 MPa (= p ri / t), σrm = −4 MPa;
//   bending:   σθb = (6/t²) B [ln(ro/ri) − rm (1/ri − 1/ro)] = −4.8391 MPa at the outside, and
//              σrb = +4.8391 MPa there (EN 13445-3 only; ASME VIII-2 gives σr no bending).

import { rotateTensor } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LINE_SAMPLES,
  type HoopSystem,
  LINE_ROWS,
  type LineFrame,
  lineCurves,
  lineEnds,
  lineFrame,
  lineRatios,
  lineWarnings,
  linearise,
  type Linearisation,
  membraneAndBending,
  nearestOnSurface,
  principalValues,
  RATIO_FOOTNOTE,
  rayToSurface,
  sampleCountProblem,
  sampleLine,
  type Tensor6,
  trescaOf,
  vonMisesOf,
} from "../src/viewer/linearisation";
import { PathError, type Point3 } from "../src/viewer/path";
import { parseVolumeMesh, type VolumeMesh } from "../src/viewer/section";
import { mixedMesh } from "./mixedBox";

const MPA = 1e6;
const RI = 0.04;
const RO = 0.06;
const T = RO - RI;
const A = 8 * MPA;
const B = 2.88e4; // Pa·m²: 28,800 MPa·mm²
const MEMBRANE_HOOP = 20 * MPA;
const MEMBRANE_RADIAL = -4 * MPA;
const BENDING_HOOP = ((6 * B) / (T * T)) * (Math.log(RO / RI) - ((RI + RO) / 2) * (1 / RI - 1 / RO));

/** A quarter of the tube's wall, 10 mm long: body 1, from 0 to 45°, of 20-node hexahedra; body 2,
 * from 45° to 90°, of 10-node tetrahedra; `through` elements through the wall, every node on the
 * cylinder where the straight build puts it. */
function quarterWall(through: number, round: number): VolumeMesh {
  const place = ([u, v, w]: [number, number, number]): [number, number, number] => {
    const r = RI + T * u;
    const theta = (v * Math.PI) / 4;
    return [r * Math.cos(theta), r * Math.sin(theta), 0.01 * w];
  };
  return parseVolumeMesh(
    mixedMesh({
      hex: { divisions: [through, round, 2], size: [1, 1, 1] },
      tet: { divisions: [through, round, 2], size: [1, 1, 1], origin: [0, 1, 0] },
      place,
    }),
  );
}

/** Lamé's stress at every node, in global axes, six to a node, as float32 as nodes.bin holds it. */
function lameStress(mesh: VolumeMesh): Float32Array {
  const out = new Float32Array(6 * mesh.nodeCount);
  for (let n = 0; n < mesh.nodeCount; n++) {
    const x = mesh.positions[3 * n] ?? 0;
    const y = mesh.positions[3 * n + 1] ?? 0;
    const r2 = x * x + y * y;
    const sr = A - B / r2;
    const st = A + B / r2;
    const c = x / Math.sqrt(r2);
    const s = y / Math.sqrt(r2);
    out.set([sr * c * c + st * s * s, sr * s * s + st * c * c, 0, (sr - st) * s * c, 0, 0], 6 * n);
  }
  return out;
}

const AXIS: HoopSystem = {
  name: "Tube axis",
  axes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  origin: [0, 0, 0],
};

const radialLine = (degrees: number, z = 0.005): [Point3, Point3] => {
  const c = Math.cos((degrees * Math.PI) / 180);
  const s = Math.sin((degrees * Math.PI) / 180);
  return [
    [RI * c, RI * s, z],
    [RO * c, RO * s, z],
  ];
};

function lameLine(mesh: VolumeMesh, degrees: number, method: "asme" | "en", count = DEFAULT_LINE_SAMPLES): Linearisation {
  const [start, end] = radialLine(degrees);
  const frame = lineFrame(start, end, AXIS, [RO, RO, 0.01], 0.1);
  if (typeof frame === "string") throw new Error(frame);
  const { samples } = sampleLine(mesh, start, end, count);
  const lin = linearise(samples, lameStress(mesh), frame, method, mesh.bodies);
  if (typeof lin === "string") throw new Error(lin);
  return lin;
}

const near = (value: number, reference: number, share: number) => {
  expect(Math.abs(value - reference)).toBeLessThanOrEqual(share * Math.abs(reference));
};

describe("the odd-point rule (SPEC 11.4)", () => {
  it("takes 47 points unless changed, and only an odd number from 3 to 999", () => {
    expect(DEFAULT_LINE_SAMPLES).toBe(47);
    expect(sampleCountProblem(47)).toBeNull();
    expect(sampleCountProblem(3)).toBeNull();
    expect(sampleCountProblem(999)).toBeNull();
    expect(sampleCountProblem(48)).toBe("Take an odd number of points along the line, so that one lies at its middle: 47 or 49, not 48.");
    expect(sampleCountProblem(1)).toMatch(/odd number of points along the line, 3 to 999/);
    expect(sampleCountProblem(1001)).toMatch(/3 to 999/);
    expect(sampleCountProblem(4.5)).toMatch(/3 to 999/);
    expect(sampleCountProblem(null)).toMatch(/^Enter/);
  });

  it("refuses to sample a line at an even number of points", () => {
    const mesh = quarterWall(2, 4);
    const [start, end] = radialLine(15);
    expect(() => sampleLine(mesh, start, end, 46)).toThrow(PathError);
    expect(() => sampleLine(mesh, start, end, 46)).toThrow(/45 or 47, not 46/);
  });
});

describe("equivalent stresses from each tensor", () => {
  it("are von Mises and Tresca of uniaxial, shear and hydrostatic stress", () => {
    const uniaxial: Tensor6 = [100, 0, 0, 0, 0, 0];
    expect(vonMisesOf(uniaxial)).toBeCloseTo(100, 12);
    expect(trescaOf(uniaxial)).toBeCloseTo(100, 12);
    const shear: Tensor6 = [0, 0, 0, 50, 0, 0];
    expect(vonMisesOf(shear)).toBeCloseTo(50 * Math.sqrt(3), 12);
    expect(trescaOf(shear)).toBeCloseTo(100, 12);
    const hydrostatic: Tensor6 = [-7, -7, -7, 0, 0, 0];
    expect(vonMisesOf(hydrostatic)).toBeCloseTo(0, 12);
    expect(trescaOf(hydrostatic)).toBeCloseTo(0, 12);
  });

  it("finds the principal stresses of a tensor turned to any axes", () => {
    const principal: Tensor6 = [120, -30, 45, 0, 0, 0];
    const c = Math.cos(0.7);
    const s = Math.sin(0.7);
    const q = [
      [c, s, 0],
      [-s * 0.6, c * 0.6, 0.8],
      [s * 0.8, -c * 0.8, 0.6],
    ] as const;
    const turned = rotateTensor(q, principal) as Tensor6;
    const [s1, s2, s3] = principalValues(turned);
    expect(s1).toBeCloseTo(120, 9);
    expect(s2).toBeCloseTo(45, 9);
    expect(s3).toBeCloseTo(-30, 9);
    expect(trescaOf(turned)).toBeCloseTo(150, 9);
    expect(vonMisesOf(turned)).toBeCloseTo(vonMisesOf(principal), 9);
  });
});

describe("membrane and bending by the discrete forms of SPEC 11.4", () => {
  // A stress linear through the wall, σ = a + b x in every component: the membrane is its average
  // exactly; the trapezoid rule's bending is b t/2 (1 + 4/(n − 1)²·(1/2)), here 0.09 % over at 47.
  const count = 47;
  const total = new Float64Array(6 * count);
  const a = [10, 20, 30, 4, 5, 6];
  const b = [100, -200, 50, 10, -20, 30];
  for (let k = 0; k < count; k++) {
    const x = (T * k) / (count - 1);
    for (let c = 0; c < 6; c++) total[6 * k + c] = (a[c] ?? 0) + (b[c] ?? 0) * x;
  }

  it("gives every component bending in the EN method, and the membrane exactly", () => {
    const { membrane, bending } = membraneAndBending(total, count, T, "en");
    for (let c = 0; c < 6; c++) {
      expect(membrane[c]).toBeCloseTo((a[c] ?? 0) + ((b[c] ?? 0) * T) / 2, 10);
      const exact = ((b[c] ?? 0) * T) / 2;
      expect(Math.abs((bending[c] ?? 0) - exact)).toBeLessThanOrEqual((2 / (count - 1) ** 2) * Math.abs(exact) * 1.0001);
    }
  });

  it("gives bending to the hoop and meridional normal stresses only in the ASME method", () => {
    const { membrane, bending } = membraneAndBending(total, count, T, "asme");
    expect(membrane).toEqual(membraneAndBending(total, count, T, "en").membrane);
    expect([bending[0], bending[3], bending[4], bending[5]]).toEqual([0, 0, 0, 0]);
    expect(bending[1]).not.toBe(0);
    expect(bending[2]).not.toBe(0);
  });
});

describe("a line through a Lamé cylinder's wall (SPEC 19.5)", () => {
  for (const [body, degrees] of [
    ["20-node hexahedra", 15],
    ["10-node tetrahedra", 70],
  ] as const) {
    for (const through of [2, 4]) {
      it(`gives Lamé's membrane, bending and peak on ${body}, ${through} through the wall, in both methods`, () => {
        const mesh = quarterWall(through, 4);
        const en = lameLine(mesh, degrees, "en");
        const asme = lameLine(mesh, degrees, "asme");
        // The line lies in one body: hexahedra at 15°, tetrahedra at 70°.
        expect(en.bodies).toEqual([degrees < 45 ? 1 : 2]);
        near(en.thickness, T, 0.01);
        const share = through === 2 ? 0.01 : 0.002;
        for (const lin of [en, asme]) {
          // x radial, y hoop, z axial.
          near(lin.membrane[1], MEMBRANE_HOOP, share);
          expect(Math.abs(lin.membrane[0] - MEMBRANE_RADIAL)).toBeLessThanOrEqual(share * MEMBRANE_HOOP);
          near(lin.bending[1], BENDING_HOOP, share);
          near(lin.rows.membraneBendingStart.tensor[1], MEMBRANE_HOOP - BENDING_HOOP, share);
          near(lin.rows.membraneBendingEnd.tensor[1], MEMBRANE_HOOP + BENDING_HOOP, share);
          // The total at the surfaces is Lamé's; the peak is what the linear part leaves.
          near(lin.rows.totalStart.tensor[1], A + B / (RI * RI), share);
          near(lin.rows.totalEnd.tensor[1], A + B / (RO * RO), share);
          const peakStart = A + B / (RI * RI) - (MEMBRANE_HOOP - BENDING_HOOP);
          const peakEnd = A + B / (RO * RO) - (MEMBRANE_HOOP + BENDING_HOOP);
          expect(Math.abs(lin.rows.peakStart.tensor[1] - peakStart)).toBeLessThanOrEqual(share * MEMBRANE_HOOP);
          expect(Math.abs(lin.rows.peakEnd.tensor[1] - peakEnd)).toBeLessThanOrEqual(share * MEMBRANE_HOOP);
          // No shear and no axial stress in Lamé's open tube, in the line's frame.
          for (const c of [2, 3, 4, 5]) expect(Math.abs(lin.membrane[c] ?? 0)).toBeLessThan(1e-3 * MEMBRANE_HOOP);
        }
        // The radial stress: bending in EN 13445-3 only.
        expect(Math.abs(en.bending[0] + BENDING_HOOP)).toBeLessThanOrEqual(share * MEMBRANE_HOOP);
        expect(asme.bending[0]).toBe(0);
        expect(asme.rows.membraneBendingStart.tensor[0]).toBe(asme.membrane[0]);
        // Equivalent stresses come from each tensor: the membrane's von Mises is that of its tensor.
        expect(en.rows.membrane.vonMises).toBeCloseTo(vonMisesOf(en.membrane), 6);
        near(en.rows.membrane.tresca, MEMBRANE_HOOP - MEMBRANE_RADIAL, share);
        // Every row of the table is there.
        expect(Object.keys(en.rows).sort()).toEqual([...LINE_ROWS].sort());
      });
    }
  }

  it("gives the total at the middle sample and curves along the line", () => {
    const mesh = quarterWall(4, 4);
    const lin = lameLine(mesh, 15, "en");
    const middle = (RI + RO) / 2;
    near(lin.rows.totalMiddle.tensor[1], A + B / (middle * middle), 0.002);
    const curves = lineCurves(lin, "yy");
    expect(curves.total.length).toBe(47);
    expect(curves.membrane.every((v) => v === lin.membrane[1])).toBe(true);
    expect(curves.membraneBending[0]).toBeCloseTo(lin.rows.membraneBendingStart.tensor[1], 6);
    expect(curves.membraneBending[46]).toBeCloseTo(lin.rows.membraneBendingEnd.tensor[1], 6);
    const vm = lineCurves(lin, "vonMises");
    expect(vm.membrane[0]).toBeCloseTo(lin.rows.membrane.vonMises, 6);
  });

  it("refuses a line that leaves the model", () => {
    const mesh = quarterWall(2, 4);
    const [start] = radialLine(15);
    const end: Point3 = [0.08 * Math.cos(Math.PI / 12), 0.08 * Math.sin(Math.PI / 12), 0.005];
    const frame = lineFrame(start, end, AXIS, [RO, RO, 0.01], 0.1) as LineFrame;
    const { samples } = sampleLine(mesh, start, end, 47);
    const lin = linearise(samples, lameStress(mesh), frame, "en", mesh.bodies);
    expect(lin).toMatch(/^The line leaves the model: \d+ of its 47 points lie outside it/);
  });
});

describe("a line that ends on a face bonded to another body (M22.19, ADR-399)", () => {
  // Two blocks side by side along x, 10 mm each, with nodes of their own on the face between them,
  // as the bodies of a bond have: body 1 (hexahedra) carries σyy = 100 + 2 (x/mm) MPa and body 2
  // (tetrahedra) σyy = −40 MPa, so a value read in the wrong body shows.
  const mesh = parseVolumeMesh(
    mixedMesh({
      hex: { divisions: [2, 2, 2], size: [0.01, 0.01, 0.01] },
      tet: { divisions: [2, 2, 2], size: [0.01, 0.01, 0.01], origin: [0.01, 0, 0] },
    }),
  );
  const [first, second] = mesh.bodies;
  if (first === undefined || second === undefined) throw new Error("two bodies");
  const inSecond = new Set(mesh.elements.subarray(mesh.start[second.firstElement] ?? 0));
  const stress = new Float32Array(6 * mesh.nodeCount);
  for (let n = 0; n < mesh.nodeCount; n++) stress[6 * n + 1] = inSecond.has(n) ? -40 * MPA : (100 + 2000 * (mesh.positions[3 * n] ?? 0)) * MPA;
  const read = (from: Point3, to: Point3, count = 47) => {
    const frame = lineFrame(from, to, null, [0.02, 0.01, 0.01], 0.025);
    if (typeof frame === "string") throw new Error(frame);
    const { samples, moved } = sampleLine(mesh, from, to, count);
    const lin = linearise(samples, stress, frame, "asme", mesh.bodies);
    if (typeof lin === "string") throw new Error(lin);
    return { lin, moved };
  };
  const [y, z] = [0.0031, 0.0042];
  // σyy is σy or σz of the line's frame: the one of the two that is not zero.
  const hoop = (row: Linearisation["rows"]["membrane"]) => row.tensor[1] + row.tensor[2];

  it.each([
    ["ending on it", [0, y, z], [0.01, y, z], 1],
    ["starting on it", [0.01, y, z], [0, y, z], -1],
  ] as const)("reads the wall's own body to the end, %s", (_, from, to, sign) => {
    for (const count of [3, 47, 101]) {
      const { lin, moved } = read(from, to, count);
      expect(lin.bodies).toEqual([1]);
      expect(moved).toEqual([0, 0]);
      expect(lineWarnings(lin, null, String).filter((w) => w.code === "bodies")).toEqual([]);
      near(hoop(lin.rows.membrane), 110 * MPA, 1e-6);
      near(hoop(lin.rows.totalStart), (sign > 0 ? 100 : 120) * MPA, 1e-6);
      near(hoop(lin.rows.totalEnd), (sign > 0 ? 120 : 100) * MPA, 1e-6);
      near(hoop(lin.rows.bendingEnd), sign * 10 * (1 + 2 / (count - 1) ** 2) * MPA, 1e-6);
    }
  });

  it("reads the second body's own values for a line through it from the same face", () => {
    const { lin } = read([0.01, y, z], [0.02, y, z]);
    expect(lin.bodies).toEqual([2]);
    near(hoop(lin.rows.totalStart), -40 * MPA, 1e-6);
    near(hoop(lin.rows.membrane), -40 * MPA, 1e-6);
  });

  it("moves an end just past the face back onto the wall it runs through", () => {
    const { lin, moved } = read([0, y, z], [0.0101, y, z]);
    expect(lin.bodies).toEqual([1]);
    // To within the hair outside an element that still counts as in it.
    expect(moved[1]).toBeCloseTo(0.0001, 5);
    near(hoop(lin.rows.totalEnd), 120 * MPA, 1e-4);
  });

  it("reads both bodies of a line that ends on the far side of a thin lining, at any number of points", () => {
    // 50 mm of wall and 1 mm of lining: the lining is less than a step of the line at 47 points.
    const lined = parseVolumeMesh(
      mixedMesh({
        hex: { divisions: [4, 2, 2], size: [0.05, 0.05, 0.05] },
        tet: { divisions: [1, 2, 2], size: [0.001, 0.05, 0.05], origin: [0.05, 0, 0] },
      }),
    );
    for (const count of [11, 47, 101]) {
      const { samples, moved } = sampleLine(lined, [0, 0.0131, 0.0142], [0.051, 0.0131, 0.0142], count);
      expect(moved).toEqual([0, 0]);
      expect(samples.length).toBeCloseTo(0.051, 9);
      const lin = linearise(samples, new Float32Array(6 * lined.nodeCount), { axes: AXIS.axes, kind: "automatic" }, "asme", lined.bodies);
      if (typeof lin === "string") throw new Error(lin);
      expect(lin.bodies).toEqual([1, 2]);
    }
  });

  it.each([
    [101, 11],
    [101, 30],
    [101, 57],
    [999, 57],
  ])("reads the wall under a pad on a curved bond, whose facets are not the wall's own (%i points, %i°)", (count, degrees) => {
    // A nozzle's wall (body 2, r 24 to 30 mm) under a pad (body 1, r 30 to 36 mm) of a finer mesh:
    // near the end some points lie in the pad's elements, or between the two bodies' facets.
    const place = ([u, v, w]: [number, number, number]): [number, number, number] => {
      const r = 0.024 + 0.012 * u;
      return [r * Math.cos((v * Math.PI) / 2), r * Math.sin((v * Math.PI) / 2), 0.01 * w];
    };
    const nozzle = parseVolumeMesh(
      mixedMesh({ hex: { divisions: [1, 6, 1], size: [0.5, 1, 1], origin: [0.5, 0, 0] }, tet: { divisions: [1, 4, 1], size: [0.5, 1, 1] }, place }),
    );
    const [pad] = nozzle.bodies;
    const inPad = new Set(nozzle.elements.subarray(0, nozzle.start[pad?.elementCount ?? 0]));
    const values = Float32Array.from({ length: 6 * nozzle.nodeCount }, (_, i) => (i % 6 === 2 ? (inPad.has((i - 2) / 6) ? -40 : 100) * MPA : 0));
    const at = (r: number): Point3 => [r * Math.cos((degrees * Math.PI) / 180), r * Math.sin((degrees * Math.PI) / 180), 0.0042];
    const { samples, moved } = sampleLine(nozzle, at(0.024), at(0.03), count);
    const lin = linearise(samples, values, { axes: AXIS.axes, kind: "automatic" }, "en", nozzle.bodies);
    if (typeof lin === "string") throw new Error(lin);
    expect(lin.bodies).toEqual([2]);
    expect(moved[1]).toBeLessThan(0.05 * 0.006);
    for (const row of ["membrane", "membraneBendingEnd", "totalEnd"] as const) near(lin.rows[row].tensor[2], 100 * MPA, 1e-6);
  });

  it("still reads both bodies of a line through the two, and says so", () => {
    const { lin } = read([0, y, z], [0.02, y, z]);
    expect(lin.bodies).toEqual([1, 2]);
    expect(lineWarnings(lin, null, (tag) => `Body ${tag}`).map((w) => w.code)).toContain("bodies");
  });
});

describe("the line's frame", () => {
  it("about a coordinate system: x along the line, y hoop at its middle, z = x × y", () => {
    const [start, end] = radialLine(30);
    const frame = lineFrame(start, end, AXIS, [1, 1, 1], 1) as LineFrame;
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const [x, y, z] = frame.axes;
    expect(x[0]).toBeCloseTo(c, 12);
    expect(x[1]).toBeCloseTo(s, 12);
    expect(y[0]).toBeCloseTo(-s, 12);
    expect(y[1]).toBeCloseTo(c, 12);
    expect(z[2]).toBeCloseTo(1, 12);
    expect(frame.kind).toBe("system");
  });

  it("says when the system gives no hoop direction across the line", () => {
    expect(lineFrame([0, 0, 0], [0, 0, 1], AXIS, [1, 1, 1], 1)).toMatch(/middle lies on the axis of coordinate system "Tube axis"/);
    expect(lineFrame([1, -0.01, 0], [1, 0.01, 0], AXIS, [1, 1, 1], 1)).toMatch(/runs round the axis/);
    expect(lineFrame([1, 0, 0], [1, 0, 0], null, [1, 1, 1], 1)).toMatch(/two ends are at one place/);
  });

  it("automatic: z the global axis most square to the line, a tie to the model's longest extent", () => {
    // Along X in a tube along Z (longest): z = Z, y = Z × X = Y.
    const tube = lineFrame([0.04, 0, 0.2], [0.06, 0, 0.2], null, [0.12, 0.12, 0.3], 0.35) as LineFrame;
    expect(tube.kind).toBe("automatic");
    expect(tube.axes[2]).toEqual([0, 0, 1]);
    expect(tube.axes[1]).toEqual([0, 1, 0]);
    // The same line in a vessel standing up along Y: z = Y.
    const vessel = lineFrame([0.04, 0, 0.2], [0.06, 0, 0.2], null, [0.12, 0.5, 0.12], 0.5) as LineFrame;
    expect(vessel.axes[2]).toEqual([0, 1, 0]);
    // At 45° in the XY plane, Z is the one axis square to it.
    const slanted = lineFrame([0, 0, 0], [1, 1, 0], null, [1, 5, 1], 5) as LineFrame;
    expect(slanted.axes[2]).toEqual([0, 0, 1]);
  });

  it("makes the tables the same whichever frame for the equivalent stresses in the EN method", () => {
    const mesh = quarterWall(2, 4);
    const [start, end] = radialLine(15);
    const { samples } = sampleLine(mesh, start, end, 47);
    const stress = lameStress(mesh);
    const about = linearise(samples, stress, lineFrame(start, end, AXIS, [RO, RO, 0.01], 0.1) as LineFrame, "en", mesh.bodies) as Linearisation;
    const automatic = linearise(samples, stress, lineFrame(start, end, null, [RO, RO, 0.01], 0.1) as LineFrame, "en", mesh.bodies) as Linearisation;
    for (const row of LINE_ROWS) {
      expect(automatic.rows[row].vonMises).toBeCloseTo(about.rows[row].vonMises, 0);
      expect(automatic.rows[row].tresca).toBeCloseTo(about.rows[row].tresca, 0);
    }
  });
});

describe("categories and reference limits: ratios, never a verdict", () => {
  const mesh = quarterWall(2, 4);
  const asme = lameLine(mesh, 15, "asme");
  const en = lameLine(mesh, 15, "en");

  it("gives none without an allowable stress, and none for the peak", () => {
    expect(lineRatios(asme, { membrane: "Pm", bending: "Pb", peak: "F", allowable: null, yieldStrength: null })).toEqual([]);
    const ratios = lineRatios(asme, { membrane: null, bending: null, peak: "F", allowable: 100 * MPA, yieldStrength: null });
    expect(ratios).toEqual([]);
  });

  it("reads Pm against S, PL against 1.5S and Pm + Pb against 1.5S with von Mises in the ASME method", () => {
    const s = 138 * MPA;
    const [m, mb] = lineRatios(asme, { membrane: "Pm", bending: "Pb", peak: null, allowable: s, yieldStrength: null });
    expect(m).toMatchObject({ category: "Pm", stress: "membrane", limit: "S", limitValue: s });
    expect(m?.ratio).toBeCloseTo(asme.rows.membrane.vonMises / s, 12);
    expect(mb).toMatchObject({ category: "Pm + Pb", limit: "1.5S", limitValue: 1.5 * s, stress: "membraneBendingStart" });
    expect(mb?.value).toBeCloseTo(Math.max(asme.rows.membraneBendingStart.vonMises, asme.rows.membraneBendingEnd.vonMises), 6);
    const [local] = lineRatios(asme, { membrane: "PL", bending: null, peak: null, allowable: s, yieldStrength: null });
    expect(local).toMatchObject({ category: "PL", limit: "1.5S", limitValue: 1.5 * s });
  });

  it("reads PL + Pb + Q against SPS = max(3S, 2Sy), or 3S without Sy", () => {
    const s = 100 * MPA;
    const [, high] = lineRatios(asme, { membrane: "PL", bending: "Q", peak: null, allowable: s, yieldStrength: 200 * MPA });
    expect(high).toMatchObject({ category: "PL + Pb + Q", limit: "SPS = max(3S, 2Sy)", limitValue: 400 * MPA });
    const [, low] = lineRatios(asme, { membrane: "PL", bending: "Q", peak: null, allowable: s, yieldStrength: 120 * MPA });
    expect(low?.limitValue).toBe(300 * MPA);
    const [, none] = lineRatios(asme, { membrane: "PL", bending: "Q", peak: null, allowable: s, yieldStrength: null });
    expect(none).toMatchObject({ limit: "SPS = 3S", limitValue: 300 * MPA });
  });

  it("reads f, 1.5f and 3f with Tresca in the EN method", () => {
    const f = 150 * MPA;
    const [m, mb] = lineRatios(en, { membrane: "Pm", bending: "Q", peak: "F", allowable: f, yieldStrength: 999 * MPA });
    expect(m).toMatchObject({ limit: "f", limitValue: f });
    expect(m?.ratio).toBeCloseTo(en.rows.membrane.tresca / f, 12);
    expect(mb).toMatchObject({ category: "Pm + Pb + Q", limit: "3f", limitValue: 3 * f });
  });

  it("words its footnote as the specification does, with no verdict", () => {
    expect(RATIO_FOOTNOTE).toBe("Reference limits entered by the user; classification is the engineer's responsibility.");
    const words = JSON.stringify(lineRatios(asme, { membrane: "Pm", bending: "Pb", peak: "F", allowable: MPA, yieldStrength: MPA }));
    expect(words).not.toMatch(/pass|fail|compliant|acceptable|ok\b/i);
  });
});

describe("the warnings of SPEC 11.4", () => {
  const mesh = quarterWall(4, 4);

  it("says nothing of a line square through a Lamé wall", () => {
    const lin = lameLine(mesh, 15, "asme");
    expect(lineWarnings(lin, { angles: [0, 0.5], gaps: [0, 0] }, String)).toEqual([]);
  });

  it("warns of a line far from square to a surface, or off it", () => {
    const lin = lameLine(mesh, 15, "asme");
    const warnings = lineWarnings(lin, { angles: [14.6, 2], gaps: [0, 0.001] }, String);
    expect(warnings.map((w) => w.code)).toEqual(["notNormal", "notOnSurface"]);
    expect(warnings[0]?.text).toMatch(/^The line is 15° from square to the surface at its start/);
    expect(warnings[1]?.text).toMatch(/^The line's end is off the model's surface by 5 % of the line's length/);
  });

  it("warns of a line through two bodies", () => {
    // From the hexahedra's 40° across 45° into the tetrahedra: a chord of the wall.
    const start: Point3 = [0.05 * Math.cos((40 * Math.PI) / 180), 0.05 * Math.sin((40 * Math.PI) / 180), 0.005];
    const end: Point3 = [0.05 * Math.cos((50 * Math.PI) / 180), 0.05 * Math.sin((50 * Math.PI) / 180), 0.005];
    const frame = lineFrame(start, end, null, [RO, RO, 0.01], 0.1) as LineFrame;
    const lin = linearise(sampleLine(mesh, start, end, 47).samples, lameStress(mesh), frame, "en", mesh.bodies) as Linearisation;
    expect(lin.bodies).toEqual([1, 2]);
    const warnings = lineWarnings(lin, null, (tag) => `body ${tag}`);
    expect(warnings.find((w) => w.code === "bodies")?.text).toMatch(/crosses from one body to another \(body 1, body 2\)/);
  });

  it("warns of a through-thickness stress that peaks inside the wall", () => {
    const lin = lameLine(mesh, 15, "en");
    // σx bulging by 5 MPa at the middle of the line, turning back by some 3 MPa near the outside.
    const n = lin.distance.length;
    const bulged: Linearisation = { ...lin, total: lin.total.map((v, i) => (i % 6 === 0 ? v + 5 * MPA * Math.sin((Math.PI * Math.floor(i / 6)) / (n - 1)) : v)) };
    const [warning] = lineWarnings(bulged, null, String);
    expect(warning?.code).toBe("throughThickness");
    expect(warning?.text).toMatch(/^The through-thickness stress σx is not monotonic along the line/);
    // Lamé's own σx rises steadily from −p to 0.
    expect(lineWarnings(lin, null, String)).toEqual([]);
  });

  it("warns of a line read at too few points for its bending, from 19 down", () => {
    for (const [count, high] of [
      [3, "50"],
      [11, "2"],
      [19, "0.62"],
    ] as const) {
      const codes = lineWarnings(lameLine(mesh, 15, "asme", count), null, String);
      expect(codes.map((w) => w.code)).toEqual(["fewPoints"]);
      expect(codes[0]?.text).toContain(`read at ${count} points`);
      expect(codes[0]?.text).toContain(`bending ${high} % high`);
    }
    for (const count of [21, 47]) expect(lineWarnings(lameLine(mesh, 15, "asme", count), null, String)).toEqual([]);
  });

  it("warns of significant shear, and in the ASME method that the frame then matters", () => {
    const lin = lameLine(mesh, 15, "asme");
    const sheared: Linearisation = { ...lin, total: lin.total.map((v, i) => (i % 6 === 3 ? 5 * MPA : v)) };
    const [warning] = lineWarnings(sheared, null, String);
    expect(warning?.code).toBe("shear");
    expect(warning?.text).toMatch(/^The shear stress τxy reaches \d+ % of the largest von Mises stress/);
    expect(warning?.text).toMatch(/check that y and z are the hoop and meridional directions/);
  });
});

describe("the model's surface", () => {
  // Two triangles making the square z = 0, 0 ≤ x, y ≤ 1, and its copy at z = 2.
  const surface = {
    positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 2, 1, 0, 2, 1, 1, 2, 0, 1, 2],
    indices: [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6],
  };

  it("finds the nearest point, its normal and how far it is", () => {
    const found = nearestOnSurface(surface, [0.25, 0.5, 0.3]);
    expect(found?.point).toEqual([0.25, 0.5, 0]);
    expect(found?.distance).toBeCloseTo(0.3, 12);
    expect(Math.abs(found?.normal[2] ?? 0)).toBeCloseTo(1, 12);
    expect(nearestOnSurface(surface, [2, 2, 0])?.point).toEqual([1, 1, 0]);
  });

  it("finds where a ray meets it beyond a distance", () => {
    expect(rayToSurface(surface, [0.5, 0.5, 0], [0, 0, 1], 1e-9)).toBeCloseTo(2, 12);
    expect(rayToSurface(surface, [0.5, 0.5, 0], [0, 0, -1], 1e-9)).toBeNull();
    expect(rayToSurface(surface, [3, 3, -1], [0, 0, 1], 0)).toBeNull();
  });

  it("measures a line's angle to the surface at its ends", () => {
    const square = lineEnds(surface, [0.5, 0.5, 0], [0.5, 0.5, 2]);
    expect(square.angles[0]).toBeCloseTo(0, 6);
    expect(square.gaps).toEqual([0, 0]);
    const slanted = lineEnds(surface, [0.5, 0.5, 0], [0.5, 0.5 + 2 * Math.tan(Math.PI / 6), 2]);
    expect(slanted.angles[0]).toBeCloseTo(30, 6);
  });
});
