// SPDX-License-Identifier: AGPL-3.0-or-later
// How the tests load Better Auth (M20.31, ADR-257): vitest.config.ts has Vite bundle the library
// once, ahead of the run. A path of the library imported beside that bundle would load its modules
// a second time, as other objects (another `APIError` class, another request state), so every
// path the API or its tests import for more than types must be one the bundle is built from.
import { expect, it } from "vitest";

const SOURCES = {
  ...import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true }),
};
const CONFIG = import.meta.glob("../vitest.config.ts", { query: "?raw", import: "default", eager: true })["../vitest.config.ts"] ?? "";

/** The module paths a source file imports for their values: `import type` lines are left out.
 * A path is read wherever `from "path"` ends a statement, whatever stands between the statement's
 * first word and it (names over several lines, a comment with a quote or a semicolon in it); the
 * statement is the last `import` or `export` that begins a line before it. */
function valueImports(text: string): string[] {
  const found: string[] = [];
  const starts = [...text.matchAll(/^[ \t]*(?:import|export)\b[ \t]*(type\b(?![ \t]*(?:,|from\b)))?/gm)];
  for (const match of text.matchAll(/\bfrom\s*["']([^"'\n]+)["']/g)) {
    const start = starts.filter((candidate) => candidate.index < match.index).at(-1);
    if (start && start[1] === undefined) found.push(match[1] ?? "");
  }
  for (const match of text.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) found.push(match[1] ?? "");
  for (const match of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) found.push(match[1] ?? "");
  return found;
}

it("reads value imports and leaves type imports out", () => {
  const text = [
    'import { betterAuth } from "better-auth";',
    'import type { GithubProfile } from "better-auth/social-providers";',
    'import {\n  APIError,\n} from "better-auth/api";',
    'export { x } from "better-auth/cookies";',
    'const late = await import("better-auth/plugins");',
    'import "better-auth/node";',
    "import {\n  bearer, // the server's own; kept\n} from \"better-auth/oauth2\";",
    'import type {\n  A,\n} from "better-auth/types";',
  ].join("\n");
  expect(valueImports(text).sort()).toEqual(["better-auth", "better-auth/api", "better-auth/cookies", "better-auth/node", "better-auth/oauth2", "better-auth/plugins"]);
});

it("bundles ahead every path of Better Auth that the API and its tests import", () => {
  const list = /const BUNDLED_AHEAD = \[([^\]]*)\]/.exec(CONFIG)?.[1];
  expect(list, "vitest.config.ts no longer has its BUNDLED_AHEAD list").toBeDefined();
  const bundled = [...(list ?? "").matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  const imported = new Set<string>();
  for (const text of Object.values(SOURCES)) {
    for (const path of valueImports(text)) if (path === "better-auth" || path.startsWith("better-auth/") || path.startsWith("@better-auth/")) imported.add(path);
  }
  expect(imported.has("better-auth")).toBe(true);
  // Add a new path to BUNDLED_AHEAD in vitest.config.ts; one no longer imported comes out of it.
  expect([...imported].sort()).toEqual([...bundled].sort());
});
