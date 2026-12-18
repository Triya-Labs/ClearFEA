// SPDX-License-Identifier: AGPL-3.0-or-later
// The storage limit and the notice before raw solver output goes (SPEC 15.6, 14.3; M23.5, ADR-322).
import { describe, expect, it } from "vitest";
import {
  countedBytes,
  FREE_SPACE_WORDS,
  keptUntilDay,
  overLimitLine,
  overStorageLimit,
  rawOutputGoingSoon,
  rawOutputNoticeWords,
  restoreLimitWords,
  type StorageRun,
  sizeText,
  storageLimitWords,
} from "../src";

const GiB = 1024 ** 3;
const now = new Date("2026-12-18T12:00:00.000Z");

function run(id: string, keptUntil: string | null, pinned = false): StorageRun {
  return { id, simulationId: "s", simulationName: "Static", startedAt: "2026-12-01T00:00:00.000Z", bytes: 10, pinned, keptUntil };
}

describe("sizeText", () => {
  it("writes whole bytes below a KiB and three significant figures in binary units above", () => {
    expect(sizeText(0)).toBe("0 bytes");
    expect(sizeText(1)).toBe("1 byte");
    expect(sizeText(1023)).toBe("1,023 bytes");
    expect(sizeText(1024)).toBe("1 KiB");
    expect(sizeText(5 * 1024 * 1024)).toBe("5 MiB");
    expect(sizeText(2 * GiB)).toBe("2 GiB");
    expect(sizeText(1.2345 * GiB)).toBe("1.23 GiB");
  });
});

describe("the storage limit", () => {
  it("counts what the records name less what is in the trash, never below zero", () => {
    expect(countedBytes({ usedBytes: 3 * GiB, trashBytes: GiB })).toBe(2 * GiB);
    expect(countedBytes({ usedBytes: 10, trashBytes: 20 })).toBe(0);
  });

  it("holds a user at or over the limit, so that a limit of 0 refuses every upload and run", () => {
    expect(overStorageLimit({ usedBytes: 2 * GiB - 1, trashBytes: 0, freeBytes: 2 * GiB })).toBe(false);
    expect(overStorageLimit({ usedBytes: 2 * GiB, trashBytes: 0, freeBytes: 2 * GiB })).toBe(true);
    expect(overStorageLimit({ usedBytes: 3 * GiB, trashBytes: GiB, freeBytes: 2 * GiB })).toBe(true);
    expect(overStorageLimit({ usedBytes: 3 * GiB, trashBytes: GiB + 1, freeBytes: 2 * GiB })).toBe(false);
    expect(overStorageLimit({ usedBytes: 0, trashBytes: 0, freeBytes: 0 })).toBe(true);
  });

  it("says what the user stores, the limit, what is refused and what to do", () => {
    expect(storageLimitWords(3 * GiB, 2 * GiB)).toBe(
      `You store 3 GiB outside the trash, over the 2 GiB each account may store, so new uploads and runs are refused until you free space. ${FREE_SPACE_WORDS} The Usage page lists what you store.`,
    );
    expect(storageLimitWords(2 * GiB, 2 * GiB)).toContain("at the 2 GiB each account may store");
    expect(overLimitLine(3 * GiB, 2 * GiB)).toBe(
      `Over the storage limit by 1 GiB: new uploads and runs are refused until you free space. ${FREE_SPACE_WORDS}`,
    );
    expect(overLimitLine(2 * GiB, 2 * GiB)).toMatch(/^At the storage limit: /);
    expect(restoreLimitWords(3 * GiB, 2 * GiB)).toBe(
      "You store 3 GiB outside the trash, over the 2 GiB each account may store, so nothing can be taken out of the trash until you free space. Move other projects you no longer need to the trash first, then restore this one. The Usage page lists what you store.",
    );
  });
});

describe("the notice before raw output goes", () => {
  it("lists unpinned runs kept until within the notice days, past ones too, the soonest first", () => {
    const runs = [
      run("late", "2026-12-25T00:00:00.000Z"),
      run("pinned", null, true),
      run("edge", "2026-12-21T12:00:00.000Z"),
      run("past", "2026-12-17T00:00:00.000Z"),
      run("soon", "2026-12-19T00:00:00.000Z"),
    ];
    expect(rawOutputGoingSoon(runs, 3, now).map((r) => r.id)).toEqual(["past", "soon", "edge"]);
    expect(rawOutputGoingSoon(runs, 1, now).map((r) => r.id)).toEqual(["past", "soon"]);
    expect(rawOutputGoingSoon(runs, 0, now).map((r) => r.id)).toEqual(["past"]);
    expect(rawOutputGoingSoon([], 3, now)).toEqual([]);
  });

  it("says how many runs, the first day and how to keep them; nothing when none goes", () => {
    expect(keptUntilDay("2026-12-19T00:00:00.000Z")).toBe("2026-12-19 UTC");
    expect(rawOutputNoticeWords([run("a", "2026-12-19T00:00:00.000Z")])).toBe(
      "The raw solver output (.frd, .dat) of 1 run is removed after 2026-12-19 UTC, unless you pin the run. Everything else of a run is kept.",
    );
    expect(rawOutputNoticeWords([run("a", "2026-12-19T00:00:00.000Z"), run("b", "2026-12-20T00:00:00.000Z")])).toBe(
      "The raw solver output (.frd, .dat) of 2 runs is removed soon, the first after 2026-12-19 UTC, unless you pin them. Everything else of a run is kept.",
    );
    expect(rawOutputNoticeWords([])).toBeNull();
  });
});
