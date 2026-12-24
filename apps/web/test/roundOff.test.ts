// SPDX-License-Identifier: AGPL-3.0-or-later
// Round-off shown as 0 (M22.26, ADR-408): the rule, held to the report's own share.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { placeWithoutRoundOff, ROUND_OFF_SHARE, rangeScale, withoutRoundOff } from "../src/viewer/roundOff";

describe("round-off as it is shown", () => {
  it("shows a value under a millionth of its scale as 0, and any other as it is", () => {
    // The stepped shaft's reaction along its axis, against 785 N, and its smallest stress.
    expect(withoutRoundOff(-1.682e-44, 785)).toBe(0);
    expect(withoutRoundOff(1.701e-3, 183.3e6)).toBe(0);
    expect(withoutRoundOff(-9.9e-7, 1)).toBe(0);
    expect(withoutRoundOff(1.1e-6, 1)).toBe(1.1e-6);
    expect(withoutRoundOff(-125700, 125700)).toBe(-125700);
  });

  it("changes nothing where the scale is not known, or is zero", () => {
    expect(withoutRoundOff(1e-20, undefined)).toBe(1e-20);
    expect(withoutRoundOff(1e-20, 0)).toBe(1e-20);
  });

  it("takes a range's scale from its larger end, whatever the sign", () => {
    expect(rangeScale({ min: -5, max: 2 })).toBe(5);
    expect(rangeScale({ min: 0, max: 2 })).toBe(2);
  });

  it("shows a coordinate that should be 0 as 0, against the model's size (M22.33)", () => {
    // The largest stress of a bar 200 mm long, on its axis: the mesher left 4.4e-17 m of y.
    expect(placeWithoutRoundOff([0.1, 4.4e-17, -2e-17], 0.2)).toEqual([0.1, 0, 0]);
    // A micrometre is a place, on a model of up to a metre.
    expect(placeWithoutRoundOff([1.1e-6, 0, 1], 1)).toEqual([1.1e-6, 0, 1]);
    expect(placeWithoutRoundOff([4.4e-17, 0, 0], undefined)).toEqual([4.4e-17, 0, 0]);
  });

  it("is the report's own rule (ADR-079)", () => {
    const report = readFileSync(join(import.meta.dirname, "../../../worker/clearfea_worker/report/content.py"), "utf8");
    expect(Number(/^NOISE_SHARE = (\S+)$/m.exec(report)?.[1])).toBe(ROUND_OFF_SHARE);
  });
});
