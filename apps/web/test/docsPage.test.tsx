// SPDX-License-Identifier: AGPL-3.0-or-later
// The docs page as a reader uses it (SPEC 18.6; M24.29, ADR-391): the chapters at the side, a
// chapter's words, pictures and sections, the links between chapters drawn without loading the page
// again, the search and its keys, the lists drawn from the repository's own records, and an address
// with no chapter. It asks the server for nothing.

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../../../packages/spec/samples/manifest.json";
import checks from "../../../verification/case-checks.json";
import { PARTS } from "../src/docs/book";
import { DocsPage } from "../src/docs/DocsPage";
import { caseRows } from "../src/docs/Library";
import { caseSummary } from "../src/home/caseTexts";

function open(address: string) {
  window.history.replaceState(null, "", address);
  return render(<DocsPage />);
}

const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const chapters = () => within(screen.getByRole("navigation", { name: "Chapters" }));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  // No session, no capabilities: the page is the same for a visitor and on any server.
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the docs page", () => {
  it("opens on its introduction with every part and chapter listed", () => {
    open("/app/docs");
    expect(title()).toBe("ClearFEA documentation");
    expect(chapters().getByRole("link", { name: "Introduction" }).getAttribute("aria-current")).toBe("page");
    for (const part of PARTS) expect(chapters().getByRole("heading", { name: part.name })).toBeTruthy();
    const contents = within(screen.getByRole("region", { name: "Contents" }));
    expect(contents.getByRole("link", { name: /Mesh$/ }).getAttribute("href")).toBe("/app/docs/mesh");
    expect(document.title).toBe("ClearFEA documentation");
  });

  it("draws a chapter with its sections, its pictures with their size, and its neighbours", () => {
    open("/app/docs/mesh");
    expect(title()).toContain("Mesh");
    expect(document.title).toBe("Mesh · ClearFEA documentation");
    expect(screen.getByRole("heading", { level: 2, name: "Local sizes" }).id).toBe("local-sizes");
    const picture = screen.getByRole("img", { name: "The tutorial's mesh, refined around the hole" });
    expect(Number(picture.getAttribute("width"))).toBeGreaterThan(600);
    expect(Number(picture.getAttribute("height"))).toBeGreaterThan(300);
    const sections = within(screen.getByRole("complementary", { name: "On this page" }));
    expect(sections.getByRole("link", { name: "Mesh export" }).getAttribute("href")).toBe("#mesh-export");
    const neighbours = within(screen.getByRole("navigation", { name: "Previous and next chapter" }));
    expect(neighbours.getByRole("link", { name: /Preparations/ }).getAttribute("href")).toBe("/app/docs/preparations");
    expect(neighbours.getByRole("link", { name: /Analysis types/ }).getAttribute("href")).toBe("/app/docs/analysis-types");
  });

  it("goes to another chapter and back without loading the page again", async () => {
    open("/app/docs/loads");
    fireEvent.click(chapters().getByRole("link", { name: /Supports/ }));
    expect(window.location.pathname).toBe("/app/docs/supports");
    expect(title()).toContain("Supports");
    window.history.back();
    await waitFor(() => expect(title()).toContain("Loads"));
    // A click with a key held is the browser's: a new tab, a new window or a download.
    const link = chapters().getByRole("link", { name: /Supports/ });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link, { ctrlKey: true });
    expect(title()).toContain("Loads");
  });

  it("opens at the section its address names, and follows a link to a section of another chapter", () => {
    open("/app/docs/solve#stop-limit");
    const scrolled = vi.mocked(Element.prototype.scrollIntoView);
    expect((scrolled.mock.contexts[0] as Element | undefined)?.id).toBe("stop-limit");
    cleanup();
    open("/app/docs/loads");
    fireEvent.click(screen.getAllByRole("link", { name: "Thermal stress" })[0] as HTMLElement);
    expect(window.location.pathname + window.location.hash).toBe("/app/docs/analysis-types#thermal-stress");
  });

  it("finds a section with the keyboard alone", () => {
    open("/app/docs");
    fireEvent.keyDown(document.body, { key: "/" });
    const box = screen.getByRole("combobox", { name: "Search the documentation" });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "share topology" } });
    const found = within(screen.getByRole("listbox", { name: "Sections found" })).getAllByRole("option");
    expect(found[0]?.textContent).toContain("Share topology");
    expect(found[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(window.location.pathname + window.location.hash).toBe("/app/docs/preparations#share-topology");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.change(box, { target: { value: "zebra" } });
    expect(screen.getByRole("listbox").textContent).toBe("No section has all of these words.");
  });

  it("lists every example, every verification case and every command from the repository's records", async () => {
    open("/app/docs/examples");
    const cards = within(screen.getByRole("list", { name: "Examples" })).getAllByRole("listitem");
    expect(cards).toHaveLength(manifest.examples.length);
    expect(within(cards[0] as HTMLElement).getByRole("link").getAttribute("href")).toBe(`/app/s/${manifest.examples[0]?.id}`);
    cleanup();
    open("/app/docs/verification");
    const table = await screen.findByRole("table", { name: "Verification cases" });
    expect(within(table).getAllByRole("row")).toHaveLength(Object.keys(checks.cases).length + 1);
    expect(within(table).getByRole("link", { name: "V-01" }).getAttribute("href")).toBe("/app/verification/V-01");
    expect(within(table).getByText(caseSummary("V-01") ?? "no summary")).toBeTruthy();
    cleanup();
    open("/app/docs/command-reference");
    expect(screen.getByRole("heading", { level: 2, name: "Prepare: Mesh" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mesh: Repair" }).getAttribute("href")).toBe("/app/docs/mesh#repair");
  });

  it("puts the verification cases first, then the acceptance cases", () => {
    const held = { title: "t", checks: [1, 2] };
    expect(caseRows({ cases: { A: held, "V-01": held, "V-02": held } }).map((row) => row.id)).toEqual(["V-01", "V-02", "A"]);
  });

  it("holds the known limitations and says so where there is no such chapter", () => {
    open("/app/docs/known-limitations");
    expect(title()).toMatch(/Known limitations$/);
    cleanup();
    open("/app/docs/no-such-chapter");
    expect(title()).toBe("There is no such chapter");
    expect(chapters().getByRole("link", { name: "Introduction" })).toBeTruthy();
  });

  it("changes the theme for the page", () => {
    open("/app/docs");
    const button = () => screen.getByRole("button", { name: /^(Light|Dark) theme$/ });
    const before = button().getAttribute("aria-label");
    fireEvent.click(button());
    expect(button().getAttribute("aria-label")).not.toBe(before);
    fireEvent.click(button());
    expect(button().getAttribute("aria-label")).toBe(before);
  });

  it("hides and shows the chapters on a narrow screen", () => {
    open("/app/docs");
    const button = screen.getByRole("button", { name: "Show the chapters" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Hide the chapters" }).getAttribute("aria-expanded")).toBe("true");
  });
});
