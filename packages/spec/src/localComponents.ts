// SPDX-License-Identifier: AGPL-3.0-or-later
// Result components in a local coordinate system (M16.2, ADR-116, ADR-139). Physics-critical.
// The run's fields hold vectors (displacement, heat flux) and symmetric tensors (stress,
// strain) in global components; this turns them into the components along a Cartesian
// system's axes, or along the radial, hoop and axial directions of a cylindrical system about
// a Cartesian system's z axis through its origin. Display only: no stored value changes, and
// invariants (von Mises, principal stresses, magnitudes) are the same in every system.

import { type Axes, cross, type Vector3 } from "./coordinates";

/** The components a result is shown in: global, or along a system's axes or about its z axis. */
export type ResultFrame =
  | { kind: "global" }
  | { kind: "cartesian"; axes: Axes }
  | { kind: "cylindrical"; axes: Axes; origin: Vector3 };

/**
 * A point closer to a cylindrical system's axis than this fraction of the model's size has no
 * radial direction of its own; it takes the system's x axis as radial, as CalculiX's and most
 * post-processors' cylindrical systems do on the axis.
 */
export const ON_AXIS = 1e-9;

/**
 * The three unit directions of the frame at point `p` (metres), as rows: the system's x, y and
 * z axes for a Cartesian frame; radial, hoop and axial for a cylindrical one, with the hoop
 * direction z × r so that (r, θ, z) is right-handed.
 */
export function frameAxes(frame: ResultFrame, p: Vector3, size = 1): Axes {
  if (frame.kind === "global") {
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  }
  if (frame.kind === "cartesian") return frame.axes;
  const z = frame.axes[2];
  const d: Vector3 = [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]];
  const along = d[0] * z[0] + d[1] * z[1] + d[2] * z[2];
  const r: Vector3 = [d[0] - along * z[0], d[1] - along * z[1], d[2] - along * z[2]];
  const length = Math.hypot(...r);
  const radial: Vector3 = length > ON_AXIS * size ? [r[0] / length, r[1] / length, r[2] / length] : frame.axes[0];
  return [radial, cross(z, radial), z];
}

/** Components of the global vector `v` along the rows of `q`. */
export function rotateVector(q: Axes, v: Vector3): Vector3 {
  return [
    q[0][0] * v[0] + q[0][1] * v[1] + q[0][2] * v[2],
    q[1][0] * v[0] + q[1][1] * v[1] + q[1][2] * v[2],
    q[2][0] * v[0] + q[2][1] * v[1] + q[2][2] * v[2],
  ];
}

/** Symmetric tensor component order of the result files: xx, yy, zz, xy, yz, zx (CalculiX's). */
const PAIRS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
  [2, 2],
  [0, 1],
  [1, 2],
  [2, 0],
];

/**
 * The symmetric tensor `t` (six components in the result files' order) in the frame whose unit
 * directions are the rows of `q`: t'ij = qi · t · qj. Tensor shear components stay tensor
 * components (a strain's half γ).
 */
export function rotateTensor(q: Axes, t: readonly number[]): [number, number, number, number, number, number] {
  const [xx, yy, zz, xy, yz, zx] = t as [number, number, number, number, number, number];
  const m = [
    [xx, xy, zx],
    [xy, yy, yz],
    [zx, yz, zz],
  ] as const;
  const out = PAIRS.map(([i, j]) => {
    const a = q[i] as Vector3;
    const b = q[j] as Vector3;
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const row = m[k] as readonly [number, number, number];
      sum += (a[k] ?? 0) * (row[0] * b[0] + row[1] * b[1] + row[2] * b[2]);
    }
    return sum;
  });
  return out as [number, number, number, number, number, number];
}

/**
 * The values of a vector (3 components) or symmetric tensor (6) field, one set per point, in
 * `frame`: `positions` are the points' undeformed coordinates in metres, three per point, and
 * `size` the model's size, for telling a point on a cylindrical system's axis. Other component
 * counts are returned unchanged.
 */
export function localValues(
  values: Float32Array,
  components: number,
  positions: ArrayLike<number>,
  frame: ResultFrame,
  size = 1,
): Float32Array {
  if (frame.kind === "global" || (components !== 3 && components !== 6)) return values;
  const out = new Float32Array(values.length);
  const count = values.length / components;
  for (let v = 0; v < count; v++) {
    const q = frameAxes(frame, [positions[3 * v] ?? 0, positions[3 * v + 1] ?? 0, positions[3 * v + 2] ?? 0], size);
    const at = v * components;
    if (components === 3) {
      const r = rotateVector(q, [values[at] ?? 0, values[at + 1] ?? 0, values[at + 2] ?? 0]);
      out.set(r, at);
    } else {
      out.set(rotateTensor(q, Array.from(values.subarray(at, at + 6))), at);
    }
  }
  return out;
}
