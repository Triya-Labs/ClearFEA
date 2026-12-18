// SPDX-License-Identifier: AGPL-3.0-or-later
// A refusal's own words and when to try again (SPEC 13.8, 17.14 rule 3; M22.4, ADR-327): the API's
// words are shown as they come, never parsed or changed, and a refusal that gives a time to try
// again (`retryAt`) shows it on the person's own clock and as the time left, kept current while it
// is shown. The open default gives no time: this repository's own limits say theirs in words.
// Times are built on the clock the tests run on, so the words hold in any time zone.

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBinary, apiRequest, refusalOf } from "../src/api/request";
import { clockWords, nextChange, RefusalNote, retryWords, timeLeftWords } from "../src/jobs/RefusalNote";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** A moment on the clock the tests run on: 18 December 2026 at `h`:`m`:`s`, or another day. */
const local = (h: number, m: number, s = 0, day = 18) => new Date(2026, 11, day, h, m, s);
const hhmm = (at: Date) => at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

describe("the time left, in words", () => {
  it("is never less than it is", () => {
    expect(timeLeftWords(1)).toBe("less than a minute");
    expect(timeLeftWords(MINUTE)).toBe("less than a minute");
    expect(timeLeftWords(MINUTE + 1)).toBe("2 minutes");
    expect(timeLeftWords(12 * MINUTE)).toBe("12 minutes");
    expect(timeLeftWords(12.5 * MINUTE)).toBe("13 minutes");
    expect(timeLeftWords(59 * MINUTE)).toBe("59 minutes");
  });

  it("counts hours and minutes past an hour, and days and hours past a day", () => {
    expect(timeLeftWords(HOUR)).toBe("1 hour");
    expect(timeLeftWords(HOUR + MINUTE)).toBe("1 hour and 1 minute");
    expect(timeLeftWords(2 * HOUR + 5 * MINUTE)).toBe("2 hours and 5 minutes");
    expect(timeLeftWords(24 * HOUR)).toBe("1 day");
    expect(timeLeftWords(24 * HOUR + 1)).toBe("1 day and 1 hour");
    expect(timeLeftWords(3 * 24 * HOUR + 2 * HOUR)).toBe("3 days and 2 hours");
  });
});

describe("the time to try again, on the person's own clock", () => {
  it("is the time alone on the same day, rounded up to the minute so that it is never early", () => {
    const now = local(13, 52, 30);
    expect(clockWords(local(14, 5), now)).toBe(hhmm(local(14, 5)));
    expect(clockWords(local(14, 5, 20), now)).toBe(hhmm(local(14, 6)));
  });

  it("names tomorrow, yesterday or the date on another day", () => {
    const now = local(23, 50);
    expect(clockWords(local(0, 5, 0, 19), now)).toBe(`${hhmm(local(0, 5, 0, 19))} tomorrow`);
    expect(clockWords(local(23, 40, 0, 17), now)).toBe(`${hhmm(local(23, 40, 0, 17))} yesterday`);
    const later = local(9, 0, 0, 21);
    expect(clockWords(later, now)).toBe(`${hhmm(later)} on ${later.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}`);
  });
});

describe("when to try again, in words", () => {
  const retryAt = local(14, 5).toISOString();

  it("with a time ahead: the time and how long until it", () => {
    expect(retryWords(retryAt, local(13, 53).getTime())).toEqual({
      text: `Try again from ${hhmm(local(14, 5))} (your time), in 12 minutes.`,
      come: false,
    });
    expect(retryWords(local(0, 5, 0, 19).toISOString(), local(14, 3).getTime())?.text).toBe(
      `Try again from ${hhmm(local(0, 5, 0, 19))} tomorrow (your time), in 10 hours and 2 minutes.`,
    );
  });

  it("with a time passed: that it has come", () => {
    for (const now of [local(14, 5), local(14, 30)]) {
      expect(retryWords(retryAt, now.getTime())).toEqual({
        text: `Try again now: the time it gave, ${hhmm(local(14, 5))} (your time), has come.`,
        come: true,
      });
    }
  });

  it("says nothing of a time no date can be made of", () => {
    expect(retryWords("soon", local(14, 0).getTime())).toBeNull();
    expect(nextChange("soon", local(14, 0).getTime())).toBeNull();
  });

  it("changes at each minute before the time, and no more once it has come", () => {
    expect(nextChange(retryAt, local(13, 52, 30).getTime())).toBe(30_000);
    expect(nextChange(retryAt, local(13, 53).getTime())).toBe(MINUTE);
    expect(nextChange(retryAt, local(14, 4, 59).getTime())).toBe(1000);
    expect(nextChange(retryAt, local(14, 5).getTime())).toBeNull();
  });
});

describe("the refusal as a panel shows it (M22.4)", () => {
  // Words a server's own rule might give, which name a time of their own: shown as they come,
  // markup and all, and never read for a time.
  const WORDS = "Your daily allowance is used up. More returns at 18:00 UTC; <b>see your plan</b>.";

  it("without a time: the words alone, as an alert", () => {
    render(<RefusalNote refusal={{ problem: WORDS }} />);
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
    expect(screen.getByRole("alert").querySelector("b")).toBeNull();
    expect(screen.queryByTestId("refusal-retry")).toBeNull();
  });

  it("draws nothing for no refusal, or for one without words", () => {
    const { container, rerender } = render(<RefusalNote refusal={undefined} />);
    expect(container.textContent).toBe("");
    rerender(<RefusalNote refusal={{ problem: "" }} />);
    expect(container.textContent).toBe("");
  });

  it("with a time ahead: the words unchanged, then the time, kept current until it has come", () => {
    vi.useFakeTimers();
    vi.setSystemTime(local(13, 52, 30));
    render(<RefusalNote refusal={{ problem: WORDS, retryAt: local(14, 5).toISOString() }} />);
    const at = hhmm(local(14, 5));
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
    const line = screen.getByTestId("refusal-retry");
    // Not announced each minute: the words are the alert, the time's line is not.
    expect(line.getAttribute("role")).toBeNull();
    expect(line.textContent).toBe(`Try again from ${at} (your time), in 13 minutes.`);
    act(() => vi.advanceTimersByTime(30_000));
    expect(line.textContent).toBe(`Try again from ${at} (your time), in 12 minutes.`);
    act(() => vi.advanceTimersByTime(11 * MINUTE));
    expect(line.textContent).toBe(`Try again from ${at} (your time), in less than a minute.`);
    act(() => vi.advanceTimersByTime(MINUTE));
    expect(line.textContent).toBe(`Try again now: the time it gave, ${at} (your time), has come.`);
    expect(line.dataset.come).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
  });

  it("with a time passed: that it has come, at once", () => {
    vi.useFakeTimers();
    vi.setSystemTime(local(14, 20));
    render(<RefusalNote refusal={{ problem: WORDS, retryAt: local(14, 5).toISOString() }} />);
    expect(screen.getByTestId("refusal-retry").textContent).toBe(`Try again now: the time it gave, ${hhmm(local(14, 5))} (your time), has come.`);
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
  });

  it("shows a new refusal's time in place of the last one's", () => {
    vi.useFakeTimers();
    vi.setSystemTime(local(14, 0));
    const { rerender } = render(<RefusalNote refusal={{ problem: WORDS, retryAt: local(14, 5).toISOString() }} />);
    expect(screen.getByTestId("refusal-retry").textContent).toMatch(/in 5 minutes\.$/);
    vi.setSystemTime(local(14, 10));
    rerender(<RefusalNote refusal={{ problem: "The queue is busy.", retryAt: local(14, 40).toISOString() }} />);
    expect(screen.getByRole("alert").textContent).toBe("The queue is busy.");
    expect(screen.getByTestId("refusal-retry").textContent).toBe(`Try again from ${hhmm(local(14, 40))} (your time), in 30 minutes.`);
    rerender(<RefusalNote refusal={{ problem: "The queue is full." }} />);
    expect(screen.queryByTestId("refusal-retry")).toBeNull();
  });
});

describe("a refusal as the API answers it (request.ts)", () => {
  function answer(status: number, body: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );
  }

  it("keeps the time to try again with the words", async () => {
    answer(429, { error: WORDS_429, retryAt: "2026-12-18T14:05:00.000Z" });
    const result = await apiRequest("POST", "/api/simulations/s1/runs", null);
    expect(result).toEqual({ kind: "error", problem: WORDS_429, retryAt: "2026-12-18T14:05:00.000Z" });
    expect(refusalOf(result)).toEqual({ problem: WORDS_429, retryAt: "2026-12-18T14:05:00.000Z" });
  });

  it("keeps the words alone where the answer gives no time, or one no date can be made of", async () => {
    answer(429, { error: WORDS_429 });
    expect(refusalOf(await apiRequest("POST", "/api/simulations/s1/mesh", null))).toEqual({ problem: WORDS_429 });
    answer(403, { error: WORDS_429, retryAt: "after lunch" });
    expect(await apiRequest("POST", "/api/simulations/s1/mesh", null)).toEqual({ kind: "error", problem: WORDS_429 });
    answer(503, { error: WORDS_429, retryAt: "2026-12-18T14:05:00.000Z" });
    expect(await apiBinary("/api/runs/r1/surface")).toEqual({ kind: "error", problem: WORDS_429, retryAt: "2026-12-18T14:05:00.000Z" });
  });

  it("is no refusal once the answer is ok, and a sign-in asked for keeps no time", async () => {
    answer(200, {});
    expect(refusalOf(await apiRequest("POST", "/api/simulations/s1/runs", null))).toBeNull();
    answer(401, { error: "Sign in again.", retryAt: "2026-12-18T14:05:00.000Z" });
    expect(await apiRequest("POST", "/api/simulations/s1/runs", null)).toEqual({ kind: "signedOut", problem: "Sign in again." });
  });
});

const WORDS_429 = "You already have 2 runs waiting to start, the most one account may queue.";
