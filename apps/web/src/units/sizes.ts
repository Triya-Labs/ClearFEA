// SPDX-License-Identifier: AGPL-3.0-or-later
// Sizes of the geometry in the project's units (M20.10e): lengths, areas, volumes, masses, boxes
// and moments of inertia, from SI values, as Measure, Mass properties and the bodies' panels show
// them. Conversion goes through the units table (convert.ts) only.

import type { Box } from "../viewer/massProperties";
import { placeWithoutRoundOff } from "../viewer/roundOff";
import { fromSi } from "./convert";
import { useSystemUnit } from "./system";

/** Four significant digits, as the viewer's other panels show numbers. */
export const short = (value: number) => String(Number(value.toPrecision(4)));

export function useSizeUnits() {
  const length = useSystemUnit("length");
  const area = useSystemUnit("area");
  const mass = useSystemUnit("mass");
  const moment = useSystemUnit("massMoment");
  const lengthOf = (metres: number) => fromSi(metres, length, "length");
  return {
    length: (metres: number) => `${short(lengthOf(metres))} ${length}`,
    // A coordinate under a millionth of the model's or body's size, or without one of the point's own
    // largest, is round-off and shown as 0 (M22.33, ADR-417).
    point: (at: readonly number[], size = Math.max(...at.map(Math.abs))) =>
      `${placeWithoutRoundOff(at, size).map((v) => short(lengthOf(v))).join(", ")} ${length}`,
    area: (squareMetres: number) => `${short(fromSi(squareMetres, area, "area"))} ${area}`,
    // A volume in the cube of the length unit, as the import's preview and Selection information give it.
    volume: (cubicMetres: number) => `${short(cubicMetres * fromSi(1, length, "length") ** 3)} ${length}³`,
    mass: (kilograms: number) => `${short(fromSi(kilograms, mass, "mass"))} ${mass}`,
    moment: (kgm2: number) => `${short(fromSi(kgm2, moment, "massMoment"))} ${moment}`,
    box: (box: Box) =>
      `${[0, 1, 2].map((i) => short(lengthOf((box.hi[i] as number) - (box.lo[i] as number)))).join(" × ")} ${length}`,
    // The box's corners to four digits of its largest side: the kernel pads a box by a tolerance
    // (about 1e-7 m), which would otherwise show as "-0.0001 mm" on a corner at the origin.
    corners: (box: Box) => {
      const extent = Math.max(...[0, 1, 2].map((i) => Math.abs((box.hi[i] as number) - (box.lo[i] as number))));
      const step = extent > 0 ? 10 ** (Math.floor(Math.log10(extent)) - 3) : 0;
      const snap = (at: readonly number[]) =>
        `${at.map((v) => short(lengthOf(step > 0 ? Math.round(v / step) * step : v))).join(", ")} ${length}`;
      return `from ${snap(box.lo)} to ${snap(box.hi)}`;
    },
  };
}

export type SizeUnits = ReturnType<typeof useSizeUnits>;
