// SPDX-License-Identifier: AGPL-3.0-or-later
// What the server offers (SPEC 17.15, M18.2): read from GET /api/capabilities once, without
// sign-in, however many places ask.
import type { Capabilities } from "@clearfea/spec";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilities, forgetCapabilities } from "../src/api/capabilities";

/** This repository's own answer: everything optional off. */
const OPEN: Capabilities = {
  signIn: { providers: ["local"], challenge: null },
  access: "allowlist",
  quota: false,
  load: false,
  visitorExamples: true,
  publish: false,
  feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
  links: {},
  commits: { workbench: "development" },
};

function serve(status: number, json: unknown) {
  const fetched = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(json), { status }));
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

afterEach(() => {
  forgetCapabilities();
  vi.unstubAllGlobals();
});

describe("capabilities", () => {
  it("asks the API once and answers every reader from that request", async () => {
    const fetched = serve(200, OPEN);
    const [first, second] = await Promise.all([capabilities(), capabilities()]);
    expect(first).toEqual({ kind: "ok", value: OPEN });
    expect(second).toBe(first);
    expect(await capabilities()).toBe(first);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(String(fetched.mock.calls[0]?.[0])).toBe("/api/capabilities");
    expect(fetched.mock.calls[0]?.[1]?.method).toBe("GET");
  });

  it("takes what a server adds: a second commit, links, a bot check", async () => {
    const more: Capabilities = {
      ...OPEN,
      signIn: { providers: ["google", "github"], challenge: { widget: "example", siteKey: "key" } },
      access: "waitlist",
      quota: true,
      links: { status: "https://status.example" },
      commits: { workbench: "abc1234", server: "def5678" },
    };
    serve(200, more);
    expect(await capabilities()).toEqual({ kind: "ok", value: more });
  });

  it("refuses an answer in another shape, and says so", async () => {
    serve(200, { ...OPEN, quota: "plenty" });
    const result = await capabilities();
    expect(result.kind).toBe("error");
    expect(result.kind === "error" && result.problem).toContain("The API answered in an unexpected shape");
  });
});
