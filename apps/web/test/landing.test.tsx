// SPDX-License-Identifier: AGPL-3.0-or-later
// The landing page at / (M10.4): its way in to the workbench, read from the capabilities (M22.1a;
// each kind of access is in access.test.tsx), and its verification numbers, which must be the
// ones on the verification results page.

/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { VERIFICATION_ROWS, VERIFICATION_SUMMARY } from "../src/landing/content";
import { LandingPage } from "../src/landing/LandingPage";

type Reply = { status: number; json: unknown };

function serve(routes: Record<string, Reply>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      const reply = routes[key];
      if (reply === undefined) throw new Error(`Unexpected request ${key}`);
      return new Response(JSON.stringify(reply.json), { status: reply.status });
    }),
  );
}

/** What this server offers (SPEC 17.15): the providers and the access a test names, the rest the open default. */
function offered(providers: string[], access = "allowlist"): Reply {
  return {
    status: 200,
    json: {
      signIn: { providers, challenge: null },
      access,
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
      links: {},
      commits: { workbench: "development" },
    },
  };
}

const google = offered(["google"]);
const signedOut = { status: 401, json: { error: "You are not signed in." } };
const signedIn = { status: 200, json: { user: { id: "u1", login: "alice", name: "Alice", admin: false, standing: "active" } } };

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.unstubAllGlobals();
});

describe("the landing page", () => {
  it("sends a signed-out visitor to the workbench's Google sign-in", async () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": google });
    render(<LandingPage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Cloud-based finite element analysis, built in the open");
    const signIns = await screen.findAllByRole("link", { name: "Sign in with Google" });
    expect(signIns.length).toBe(2);
    for (const link of [...signIns, screen.getByRole("link", { name: "Sign in" })]) {
      expect(link.getAttribute("href")).toBe("/app?sign-in");
    }
  });

  it("says just Sign in where the workbench signs in with a password", async () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": offered(["local"]) });
    render(<LandingPage />);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Sign in" }).length).toBe(3));
    expect(screen.queryByRole("link", { name: "Sign in with Google" })).toBeNull();
  });

  it("reads the way in from the capabilities, not from the session's options", async () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": offered(["github"]) });
    render(<LandingPage />);
    await screen.findAllByRole("link", { name: "Sign in with GitHub" });
    const asked = vi.mocked(fetch).mock.calls.map(([path]) => String(path));
    expect(asked).toContain("/api/capabilities");
    expect(asked).not.toContain("/api/session/options");
  });

  it("offers a signed-in visitor the workbench instead", async () => {
    serve({ "GET /api/session": signedIn, "GET /api/capabilities": google });
    render(<LandingPage />);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Open the workbench" }).length).toBe(3));
    expect(screen.queryByRole("link", { name: "Sign in with Google" })).toBeNull();
    expect(screen.queryByText("Not on the list yet? Ask the site's administrator to add your address.")).toBeNull();
  });

  it("keeps the open default's words when the capabilities cannot be read", async () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": { status: 500, json: { error: "Down." } } });
    render(<LandingPage />);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Sign in" }).length).toBe(3));
    expect(screen.getByText("Sign in with the account whose address is on this site's list.")).toBeTruthy();
  });

  it("states no verdict, only numbers", () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": google });
    const { container } = render(<LandingPage />);
    expect(container.textContent).not.toMatch(/\b(PASS|FAIL|passed|failed|compliant)\b/i);
  });
});

describe("what ClearFEA is called", () => {
  // ClearFEA is described as a cloud-based finite element analysis application, never as one "in
  // your browser", which reads as a program that solves on the visitor's own machine (M25.14).
  const inTheBrowser = /\b(in|inside) (your|the|a|one)( web)? browser\b|\bbrowser(-| )(based|tab|application)\b/i;

  it("is cloud-based on the landing page", () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": google });
    const { container } = render(<LandingPage />);
    expect(container.textContent).toContain("A cloud-based FEA workbench for structural and thermal analysis of 3D solid models, solved with CalculiX.");
    expect(container.textContent).not.toMatch(inTheBrowser);
  });

  it("is cloud-based in the tab's title and the page's description", () => {
    const html = readFileSync(join(import.meta.dirname, "../index.html"), "utf8");
    const head = new DOMParser().parseFromString(html, "text/html");
    expect(head.title).toBe("ClearFEA: cloud-based finite element analysis");
    const description = head.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    expect(description).toContain("cloud-based finite element analysis");
    expect(description).not.toMatch(inTheBrowser);
  });
});

describe("the landing page's pictures", () => {
  const folder = join(import.meta.dirname, "../public/landing");

  /** The width and height a WebP file gives in its header, the extended one Chromium writes: each less one, in three bytes. */
  function sizeOf(file: string): { width: number; height: number } {
    const bytes = readFileSync(join(folder, file));
    expect(bytes.toString("latin1", 8, 16), `${file} is a WebP file with an extended header`).toBe("WEBPVP8X");
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }

  it("are the files e2e/frontPagePictures.e2e.ts writes, at the size the page gives, and no other", () => {
    serve({ "GET /api/session": signedOut, "GET /api/capabilities": google });
    const { container } = render(<LandingPage />);
    const shown = [...container.querySelectorAll<HTMLImageElement>("img.landing-shot")];
    const names = shown.map((image) => (image.getAttribute("src") ?? "").replace(/^\/landing\//, ""));
    expect([...names].sort()).toEqual(readdirSync(folder).sort());
    const script = readFileSync(join(import.meta.dirname, "../e2e/frontPagePictures.e2e.ts"), "utf8");
    for (const image of shown) {
      const name = (image.getAttribute("src") ?? "").replace(/^\/landing\//, "");
      expect(sizeOf(name), name).toEqual({ width: Number(image.getAttribute("width")), height: Number(image.getAttribute("height")) });
      expect(script).toContain(`writeWebp(page, "${name.replace(/\.webp$/, "")}")`);
    }
  });
});

describe("the landing page's verification numbers", () => {
  const page = readFileSync(join(import.meta.dirname, "../../../docs/VERIFICATION_RESULTS.md"), "utf8");

  it("are the totals of the verification results page", () => {
    const s = VERIFICATION_SUMMARY;
    expect(page).toContain(`${s.cases} cases, ${s.checksWithin} of ${s.checks} checks within tolerance`);
    expect(page).toContain(`${s.acceptanceCases} cases, ${s.acceptanceChecksWithin} of ${s.acceptanceChecks} checks within tolerance`);
    // The repository's front page counts the same cases (M22.24).
    const readme = readFileSync(join(import.meta.dirname, "../../../README.md"), "utf8");
    expect(readme).toContain(`A verification suite of ${s.cases} cases`);
  });

  it.each(VERIFICATION_ROWS)("$caseName: $label is the results page's row", (row) => {
    const section = page.split(`### ${row.caseName}\n`)[1]?.split("\n### ")[0];
    expect(section, `docs/VERIFICATION_RESULTS.md has no section for ${row.caseName}`).toBeDefined();
    const line = section?.split("\n").find((text) => text.startsWith(`| ${row.check} |`));
    expect(line, `${row.caseName} has no check "${row.check}"`).toBeDefined();
    const cells = line?.split(" | ").map((cell) => cell.replace(/^\| /, "").trim()) ?? [];
    expect(cells[1]).toBe(row.reference);
    expect(cells[2]?.startsWith(`${row.clearfea} (`)).toBe(true);
    expect(cells[3]).toBe(row.error);
    expect(cells[5]).toBe("yes |");
  });
});
