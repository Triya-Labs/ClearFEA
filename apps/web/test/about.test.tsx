// SPDX-License-Identifier: AGPL-3.0-or-later
// The About box and the Help menu's two pages (SPEC 18.6; M24.5, ADR-370). The licences it lists
// are held to the files that pin what the image, the browser and the API run, so that a version
// bump or a new runtime dependency fails here until `src/layout/licences.ts` names it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Capabilities } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { LIMITATIONS_CHAPTER, LIMITATIONS_PATH } from "../src/docs/address";
import { REPOSITORY_URL } from "../src/landing/content";
import { About, NO_ENGINES } from "../src/layout/About";
import { LICENCE_PLACES, LICENCES } from "../src/layout/licences";
import { VERSION } from "../src/version";

const ROOT = join(__dirname, "../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** Each package of `worker/uv.lock` with its version and the names its runtime dependencies give. */
function uvLock(): Map<string, { version: string; dependencies: string[] }> {
  const packages = new Map<string, { version: string; dependencies: string[] }>();
  for (const block of read("worker/uv.lock").split(/^\[\[package\]\]$/m).slice(1)) {
    const name = /^name = "([^"]+)"$/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"$/m.exec(block)?.[1];
    if (name === undefined || version === undefined) continue;
    // The table's own `dependencies = [...]`, not those of its dev groups or optional extras.
    const own = /^dependencies = \[\n([\s\S]*?)^\]$/m.exec(block.split(/^\[package\./m)[0] ?? "")?.[1] ?? "";
    packages.set(name, { version, dependencies: [...own.matchAll(/\{ name = "([^"]+)"/g)].map((m) => m[1] as string) });
  }
  return packages;
}

/** What the worker image installs from uv.lock: the project's runtime dependencies and theirs. */
function imagePackages(): Set<string> {
  const lock = uvLock();
  const found = new Set<string>();
  const visit = (name: string) => {
    if (found.has(name)) return;
    found.add(name);
    for (const next of lock.get(name)?.dependencies ?? []) visit(next);
  };
  for (const name of lock.get("clearfea-worker")?.dependencies ?? []) visit(name);
  return found;
}

/** The runtime dependencies of the browser's and the API's packages, but the workspace's own. */
function npmDependencies(): Map<string, string> {
  const found = new Map<string, string>();
  for (const path of ["apps/web/package.json", "apps/api/package.json", "packages/spec/package.json"]) {
    const { dependencies } = JSON.parse(read(path)) as { dependencies: Record<string, string> };
    for (const [name, version] of Object.entries(dependencies)) if (!version.startsWith("workspace:")) found.set(name, version);
  }
  return found;
}

describe("the licences the About box lists (M24.5)", () => {
  it("names every Python package the worker image installs, at its locked version", () => {
    const lock = uvLock();
    const listed = LICENCES.flatMap((entry) => (entry.python === undefined ? [] : [entry]));
    expect(new Set(listed.map((entry) => entry.python))).toEqual(imagePackages());
    for (const entry of listed) expect(entry.version, entry.name).toBe(lock.get(entry.python as string)?.version);
  });

  it("names every runtime dependency of the web app, the API and the shared package, at its pinned version", () => {
    const pinned = npmDependencies();
    const listed = LICENCES.flatMap((entry) => (entry.npm === undefined ? [] : [entry]));
    // React DOM is React's own other half, one row with React, at the same version.
    expect(pinned.get("react-dom")).toBe(pinned.get("react"));
    pinned.delete("react-dom");
    expect(new Set(listed.map((entry) => entry.npm))).toEqual(new Set(pinned.keys()));
    for (const entry of listed) expect(entry.version, entry.name).toBe(pinned.get(entry.npm as string));
  });

  it("states the solver build's versions and commits as worker/ccx/build.sh pins them", () => {
    const build = read("worker/ccx/build.sh");
    const version = (name: string) => LICENCES.find((entry) => entry.name === name)?.version;
    expect(build).toContain(`CCX_SOURCE_VERSION=${version("CalculiX CrunchiX")}-1`);
    const commit = (variable: string) => new RegExp(`^${variable}=([0-9a-f]+)$`, "m").exec(build)?.[1]?.slice(0, 7);
    expect(version("PaStiX4CalculiX")).toBe(`commit ${commit("PASTIX_COMMIT")}`);
    expect(version("PaRSEC")).toBe(`commit ${commit("PARSEC_COMMIT")}`);
    // The engine's kernel is the OpenCASCADE release its bindings are built on (8.0.1 of 8.0.1.1.0).
    const ocp = uvLock().get("cadquery-ocp-novtk")?.version ?? "";
    expect(version("Open CASCADE Technology")).toBe(ocp.split(".").slice(0, 3).join("."));
    expect(read("worker/Dockerfile")).toContain(`python${version("Python")}`);
    expect(read("worker/tests/fixtures/mesh0-fold-in.json")).toContain(version("The mesh0 meshing engine")?.replace("commit ", "") ?? "?");
  });

  it("gives every row a licence and an https source, in one of the three places, once", () => {
    for (const entry of LICENCES) {
      expect(entry.licence.trim(), entry.name).not.toBe("");
      expect(new URL(entry.source).protocol, entry.name).toBe("https:");
      expect(LICENCE_PLACES.map((p) => p.place)).toContain(entry.place);
    }
    expect(new Set(LICENCES.map((entry) => entry.name)).size).toBe(LICENCES.length);
    // SPEC 18.6 names these four beside this repository's own.
    for (const named of ["CalculiX CrunchiX", "Gmsh", "Open CASCADE Technology", "MMG"]) expect(LICENCES.map((e) => e.name)).toContain(named);
  });
});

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

const HASH = "8fcd0591c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7";

function serve(commits: Capabilities["commits"], status = 200) {
  const fetched = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/capabilities") return new Response(JSON.stringify({ ...OPEN, commits }), { status });
    throw new Error(`Unexpected request ${path}`);
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.unstubAllGlobals();
});

describe("the About box (M24.5)", () => {
  it("states ClearFEA's licence, the version and the commit running with its source, the engines a run recorded, and every licence", async () => {
    serve({ workbench: HASH, server: "abcdef0123456789" });
    const closed = vi.fn();
    render(<About engines="CalculiX 2.21 · Gmsh 4.15.2" onClose={closed} />);
    const dialog = screen.getByRole("dialog", { name: "About ClearFEA" });
    const licence = within(dialog).getByRole("link", { name: /GNU Affero General Public License, version 3 or later/ });
    expect(licence.getAttribute("href")).toBe(`${REPOSITORY_URL}/blob/main/LICENSE`);
    const running = await within(dialog).findByRole("link", { name: "commit 8fcd059" });
    expect(running.getAttribute("href")).toBe(`${REPOSITORY_URL}/tree/${HASH}`);
    expect(dialog.textContent).toContain(`ClearFEA ${VERSION}, commit 8fcd059, and this site's own code abcdef0`);
    expect(dialog.textContent).toContain("CalculiX 2.21 · Gmsh 4.15.2");
    for (const { title } of LICENCE_PLACES) {
      const group = within(dialog).getByRole("group", { name: title });
      expect(within(group).getAllByRole("row").length).toBe(LICENCES.filter((e) => LICENCE_PLACES.find((p) => p.title === title)?.place === e.place).length + 1);
    }
    for (const entry of LICENCES) {
      const row = within(dialog).getByRole("rowheader", { name: new RegExp(`^${entry.name.replace(/[()+.]/g, "\\$&")}`) }).closest("tr") as HTMLElement;
      expect(row.textContent).toContain(entry.licence);
      expect(within(row).getByRole("link").getAttribute("href")).toBe(entry.source);
    }
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("says where the engines' versions are when no run recorded them, and a working copy's commit unlinked", async () => {
    serve({ workbench: "development" });
    render(<About engines={null} onClose={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "About ClearFEA" });
    expect(dialog.textContent).toContain(NO_ENGINES);
    await waitFor(() => expect(dialog.textContent).toContain(`ClearFEA ${VERSION}, from a working copy (development)`));
    expect(within(dialog).queryByRole("link", { name: /development/ })).toBeNull();
  });

  it("gives the version and says the commit is not known when the site does not answer, and still lists the licences", async () => {
    serve({ workbench: HASH }, 503);
    render(<About engines={null} onClose={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "About ClearFEA" });
    await waitFor(() => expect(dialog.textContent).toContain(`ClearFEA ${VERSION}. The commit is not known: this site did not answer.`));
    expect(within(dialog).getByRole("rowheader", { name: /^Gmsh/ })).toBeTruthy();
  });

  it("closes on Esc", () => {
    serve({ workbench: HASH });
    const closed = vi.fn();
    render(<About engines={null} onClose={closed} />);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "About ClearFEA" }), { key: "Escape" });
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("the known limitations page from Help (M24.5)", () => {
  it("is the docs page's chapter drawn from docs/LIMITATIONS.md (M24.29)", () => {
    expect(LIMITATIONS_PATH).toBe(`/app/docs/${LIMITATIONS_CHAPTER}`);
  });
});
