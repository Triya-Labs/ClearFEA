// SPDX-License-Identifier: AGPL-3.0-or-later
// What a run's view says gave it its stop limit (M23.2a, ADR-368): the lane's stop time where the
// lane brought the run's own multiple of the estimate down, the 12-hour ceiling, the shortest a run
// may have (M24.34, ADR-398), or the multiple.
import { stopLimitSeconds } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { limitWords, stopLimitHint, stopLimitReason } from "../src/setup/RunPanel";

const estimate = (seconds: number) => ({ seconds }) as never;

describe("the reason beside a run's stop limit", () => {
  it("names the lane's stop time where the lane capped the run's own multiple", () => {
    const run = { stopLimit: { multiplier: 3, seconds: 120 }, estimate: estimate(50), slot: { slotClass: "quick" as const, host: null } };
    expect(stopLimitReason(run, "the estimate")).toBe("the quick lane's stop time");
  });

  it("names the multiple where it is the run's own", () => {
    const run = { stopLimit: { multiplier: 3, seconds: 90 }, estimate: estimate(30), slot: { slotClass: "quick" as const, host: null } };
    expect(stopLimitReason(run, "the estimate")).toBe("3 × the estimate");
  });

  it("names the shortest a run may have where that is the limit, not a multiple that would give less (M24.34)", () => {
    const run = { stopLimit: { multiplier: 3, seconds: 60 }, estimate: estimate(12), slot: { slotClass: "quick" as const, host: null } };
    expect(stopLimitReason(run, "the estimate")).toBe("the shortest a run may have");
    // A run from before it keeps the limit it had.
    expect(stopLimitReason({ ...run, stopLimit: { multiplier: 3, seconds: 36 } }, "the estimate")).toBe("3 × the estimate");
  });

  it("keeps the old words for a run from before the lanes", () => {
    const run = { stopLimit: { multiplier: 3, seconds: 90 }, estimate: estimate(30), slot: { slotClass: "solve" as const, host: null } };
    expect(stopLimitReason(run, "the estimated time")).toBe("3 × the estimated time");
    expect(stopLimitReason({ ...run, stopLimit: { multiplier: 20, seconds: 43_200 } }, "the estimate")).toBe("the 12-hour ceiling");
  });
});

describe("the stop limit's words before a run", () => {
  it("names the lane's stop time where the lane brings the run's own multiple down, and says it does not count", () => {
    expect(stopLimitHint(50, 3, 120)).toBe(
      "The run is stopped if it is still solving after 2:00, the stop time of its lane; the time it used then does not count.",
    );
    expect(stopLimitHint(40, 3, 120)).toBe(
      "The run is stopped if it is still solving after 2:00, the stop time of its lane; the time it used then does not count.",
    );
  });

  it("keeps the old words where the run's own limit is lower, or there is no lane", () => {
    expect(stopLimitHint(20, 3, 120)).toBe("The run is stopped if it is still solving after 1:00, and the time it used counts as solver time used.");
    expect(stopLimitHint(50, 3, null)).toBe("The run is stopped if it is still solving after 2:30, and the time it used counts as solver time used.");
    expect(stopLimitHint(null, 3, 120)).toContain("this many times the estimated time, never sooner than 1 min");
  });

  it("gives a run of a few seconds a minute (M24.34, ADR-398)", () => {
    expect(stopLimitHint(12, 3, 120)).toContain("after 1:00, and the time it used counts");
    expect(limitWords(stopLimitSeconds(12, 3))).toBe("1 min");
  });
});
