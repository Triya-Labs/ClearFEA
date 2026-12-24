// SPDX-License-Identifier: AGPL-3.0-or-later
// The error screen (M22.25, ADR-406; launch check, item 13): a fault in drawing a page shows what
// happened and Reload in the page's place; a page file that did not load reloads the page by itself,
// once; and main.tsx draws every page inside it.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lazy, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorScreen, FAULT_AGAIN, FAULT_WORDS, MISSING_WORDS } from "../src/layout/ErrorScreen";
import { pageFile } from "../src/layout/pageFile";

const reload = vi.fn();

function Broken(): never {
  throw new TypeError("Cannot read properties of undefined (reading 'faces')");
}

/** A page whose file is read as `read` says, as main.tsx reads the documentation's. */
function openPage(read: () => Promise<{ Docs: () => React.ReactNode }>) {
  const Page = lazy(async () => ({ default: (await pageFile("docs", read)).Docs }));
  return render(
    <ErrorScreen reload={reload}>
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    </ErrorScreen>,
  );
}
const gone = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/DocsPage-1a2b.js"));

beforeEach(() => {
  reload.mockClear();
  window.sessionStorage.clear();
  // React writes every fault it catches to the console.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a fault in drawing a page", () => {
  it("shows what happened, what is kept and Reload in the page's place", () => {
    render(
      <ErrorScreen reload={reload}>
        <Broken />
      </ErrorScreen>,
    );
    expect(screen.getByRole("alert").textContent).toBe(FAULT_WORDS);
    expect(screen.getByText(FAULT_AGAIN)).toBeTruthy();
    expect(screen.getByText("TypeError: Cannot read properties of undefined (reading 'faces')")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to your projects" }).getAttribute("href")).toBe("/app");
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("loads the page the browser goes back to, since nothing of the app is left to draw it", () => {
    render(
      <ErrorScreen reload={reload}>
        <Broken />
      </ErrorScreen>,
    );
    fireEvent.popState(window);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("draws the page itself while there is none", () => {
    render(<ErrorScreen reload={reload}>The page</ErrorScreen>);
    expect(screen.getByText("The page")).toBeTruthy();
  });

  it("stands around every page of the app", () => {
    const main = readFileSync(join(import.meta.dirname, "../src/main.tsx"), "utf8");
    const drawn = main.slice(main.indexOf("<StrictMode>"), main.indexOf("</StrictMode>"));
    const inside = drawn.slice(drawn.indexOf("<ErrorScreen>"), drawn.indexOf("</ErrorScreen>"));
    const pages = /<(LandingPage|App|SharedRunPage|DocsPage|NotFoundPage)\b/g;
    expect(inside.match(pages)).toHaveLength(5);
    expect(drawn.match(pages)).toHaveLength(5);
    // A page read from a file of its own is read by pageFile, which the error screen knows.
    expect(main.match(/\bimport\(/g)).toHaveLength(1);
    expect(main).toContain('pageFile("docs", () => import("./docs/DocsPage"))');
  });
});

describe("a page file that is missing", () => {
  it("reloads the page by itself once, and then says so", async () => {
    openPage(gone);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    // The page as it is after the reload, its file still missing.
    cleanup();
    openPage(gone);
    expect((await screen.findByRole("alert")).textContent).toBe(MISSING_WORDS);
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads by itself again after the file has loaded in between", async () => {
    openPage(gone);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    cleanup();
    openPage(async () => ({ Docs: () => "The documentation" }));
    expect(await screen.findByText("The documentation")).toBeTruthy();
    cleanup();
    openPage(gone);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it("does not reload without a connection, where the browser would show its own page", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    openPage(gone);
    expect((await screen.findByRole("alert")).textContent).toBe(MISSING_WORDS);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload where the browser keeps no note of it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    openPage(gone);
    expect((await screen.findByRole("alert")).textContent).toBe(MISSING_WORDS);
    expect(reload).not.toHaveBeenCalled();
  });
});
