// SPDX-License-Identifier: AGPL-3.0-or-later
// Result components in a local system (M16.2, ADR-139): tensors and vectors built from known
// local components come back as those components.
import { describe, expect, it } from "vitest";
import { type Axes, frameAxes, localValues, type ResultFrame, rotateTensor, systemAxes, type Vector3 } from "../src";

/** A component that must be there; NaN fails any comparison if it is not. */
const n = (x: number | undefined): number => x ?? Number.NaN;

function axesOf(x: [number, number, number], xy: [number, number, number]): Axes {
  const axes = systemAxes({
    id: "cs-1",
    type: "cartesian",
    name: "Tube axes",
    origin: { x: null, y: null, z: null },
    xDirection: { x: x[0], y: x[1], z: x[2] },
    xyDirection: { x: xy[0], y: xy[1], z: xy[2] },
  });
  if (typeof axes === "string") throw new Error(axes);
  return axes;
}

/** A tube's axes: z along (1, 2, 2) / 3, so no global axis is radial, hoop or axial. */
const TUBE = axesOf([2, -2, 1], [2, 1, -2]);
const ORIGIN: Vector3 = [0.1, -0.2, 0.05];

/** The global tensor (file order) of a stress with principal values a, b, c along rows of q. */
function globalTensor(q: Axes, a: number, b: number, c: number): number[] {
  const s = [a, b, c];
  const t = (i: number, j: number) => s.reduce((sum, v, k) => sum + v * ((q[k] as Vector3)[i] ?? 0) * ((q[k] as Vector3)[j] ?? 0), 0);
  return [t(0, 0), t(1, 1), t(2, 2), t(0, 1), t(1, 2), t(2, 0)];
}

function at(radius: number, angle: number, height: number): Vector3 {
  const [x, y, z] = TUBE;
  return [0, 1, 2].map(
    (i) => n(ORIGIN[i]) + radius * (Math.cos(angle) * n(x[i]) + Math.sin(angle) * n(y[i])) + height * n(z[i]),
  ) as unknown as Vector3;
}

describe("result components in a local system", () => {
  it("rotates a tensor into a Cartesian system's axes", () => {
    const t = globalTensor(TUBE, 30e6, -12e6, 5e6);
    const local = rotateTensor(TUBE, t);
    for (const [k, v] of [30e6, -12e6, 5e6, 0, 0, 0].entries()) expect(local[k]).toBeCloseTo(v, 4);
  });

  it("finds Lamé's radial, hoop and axial stresses and the radial displacement about a tilted axis", () => {
    // A thick tube a = 20 mm, b = 40 mm under 10 MPa inside, open ends (Lamé).
    const a = 0.02;
    const b = 0.04;
    const p = 10e6;
    const k = (p * a * a) / (b * b - a * a);
    const frame: ResultFrame = { kind: "cylindrical", axes: TUBE, origin: ORIGIN };
    const points: Vector3[] = [];
    const stress: number[] = [];
    const displacement: number[] = [];
    const expected: number[][] = [];
    for (const [r, angle, h] of [
      [0.02, 0.3, 0.01],
      [0.031, 2.2, -0.04],
      [0.04, -1.4, 0.07],
      [0.025, Math.PI, 0],
    ] as const) {
      const pt = at(r, angle, h);
      points.push(pt);
      const q = frameAxes(frame, pt);
      const srr = k * (1 - (b * b) / (r * r));
      const stt = k * (1 + (b * b) / (r * r));
      stress.push(...globalTensor(q, srr, stt, 0));
      const ur = 1e-5 * r;
      displacement.push(...[0, 1, 2].map((i) => ur * n(q[0][i]) + 2e-6 * n(q[2][i])));
      expected.push([srr, stt, ur]);
    }
    const positions = Float32Array.from(points.flat());
    const s = localValues(Float32Array.from(stress), 6, positions, frame, 0.1);
    const u = localValues(Float32Array.from(displacement), 3, positions, frame, 0.1);
    for (const [v, [srr, stt, ur]] of expected.entries()) {
      // float32 values: about seven digits.
      expect(n(s[6 * v]) / 1e6).toBeCloseTo(n(srr) / 1e6, 4);
      expect(n(s[6 * v + 1]) / 1e6).toBeCloseTo(n(stt) / 1e6, 4);
      for (const c of [2, 3, 4, 5]) expect(Math.abs(n(s[6 * v + c]) / 1e6)).toBeLessThan(1e-4);
      expect(n(u[3 * v]) * 1e6).toBeCloseTo(n(ur) * 1e6, 3);
      expect(Math.abs(n(u[3 * v + 1])) * 1e6).toBeLessThan(1e-4);
      expect(n(u[3 * v + 2]) * 1e6).toBeCloseTo(2, 3);
    }
  });

  it("makes (r, θ, z) right-handed and takes the system's x as radial on the axis", () => {
    const frame: ResultFrame = { kind: "cylindrical", axes: TUBE, origin: ORIGIN };
    const [r, t, z] = frameAxes(frame, at(0.03, 0.7, 0.2));
    const rxt = [r[1] * t[2] - r[2] * t[1], r[2] * t[0] - r[0] * t[2], r[0] * t[1] - r[1] * t[0]];
    for (const [i, v] of rxt.entries()) expect(v).toBeCloseTo(n(z[i]), 12);
    expect(frameAxes(frame, at(0, 0, 0.3))[0]).toEqual(TUBE[0]);
  });

  it("leaves global components and scalar fields as they are", () => {
    const values = Float32Array.from([1, 2, 3]);
    expect(localValues(values, 3, values, { kind: "global" })).toBe(values);
    expect(localValues(values, 1, values, { kind: "cartesian", axes: TUBE })).toBe(values);
  });
});
