// SPDX-License-Identifier: AGPL-3.0-or-later
// Lets Node run the measurements and scripts/report-lines.ts straight from the TypeScript sources,
// whose relative imports leave out the ".ts" (or the folder's "/index.ts") that Vite adds, and
// import JSON without an import attribute: `node --import ./bench/ts-paths.mjs
// --experimental-strip-types`. The examples loader runs report-lines.ts where only Python's
// dependencies are installed (M22.27, ADR-409), so what `pnpm install` would link is found here
// too: the shared package by its place in the repository, and in place of its schema validator one
// that finds everything valid. The package checks its own committed tables with it as it loads,
// which `make test` does with the real one; report-lines.ts checks nothing else, and the API
// validates what the loader sends.

import { readFile } from "node:fs/promises";
import { register } from "node:module";
import { isMainThread } from "node:worker_threads";

if (isMainThread) register(import.meta.url);

const NOT_INSTALLED = {
  "@clearfea/spec": new URL("../../../packages/spec/src/index.ts", import.meta.url).href,
  "@cfworker/json-schema": "data:text/javascript,export class Validator { validate() { return { valid: true, errors: [] }; } }",
};

export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts")) {
      for (const ending of [".ts", "/index.ts"]) {
        try {
          return await next(`${specifier}${ending}`, context);
        } catch {
          // the next ending, then the first error
        }
      }
    }
    if (error.code === "ERR_MODULE_NOT_FOUND" && specifier in NOT_INSTALLED) return next(NOT_INSTALLED[specifier], context);
    throw error;
  }
}

export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".json")) {
    return { format: "module", source: `export default ${await readFile(new URL(url), "utf8")};`, shortCircuit: true };
  }
  return next(url, context);
}
