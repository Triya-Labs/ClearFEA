// SPDX-License-Identifier: AGPL-3.0-or-later
// Times in the reader's own zone (M22.33, ADR-417).
import { afterEach, describe, expect, it } from "vitest";
import { localDay, localTime, localTimeExact } from "../src/units/time";

const zone = process.env.TZ;
afterEach(() => {
  process.env.TZ = zone;
});

/** What the browser's own formatter puts between a time and AM or PM is a narrow space in some versions. */
const plain = (text: string) => text.replace(/\u202f/g, " ");

describe("a time as the workbench shows it", () => {
  it("is in the reader's zone, to the minute, and to the second with the zone's name in a record", () => {
    process.env.TZ = "Asia/Kolkata";
    expect(plain(localTime("2026-12-24T12:00:05.000Z"))).toBe("Dec 24, 2026, 5:30 PM");
    expect(plain(localTimeExact("2026-12-24T12:00:05.000Z"))).toBe("Dec 24, 2026, 5:30:05 PM GMT+5:30");
    process.env.TZ = "America/New_York";
    expect(plain(localTime("2026-12-24T12:00:05.000Z"))).toBe("Dec 24, 2026, 7:00 AM");
    expect(plain(localTimeExact("2026-12-24T12:00:05.000Z"))).toBe("Dec 24, 2026, 7:00:05 AM EST");
  });

  it("falls on the reader's own day", () => {
    process.env.TZ = "Asia/Kolkata";
    expect(localDay("2026-12-24T20:00:00.000Z")).toBe("Dec 25, 2026");
    process.env.TZ = "America/New_York";
    expect(localDay("2026-12-25T03:00:00.000Z")).toBe("Dec 24, 2026");
  });
});
