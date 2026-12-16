// SPDX-License-Identifier: AGPL-3.0-or-later
// Lets Node run the measurements straight from the TypeScript sources, whose relative imports
// leave out the ".ts" (or the folder's "/index.ts") that Vite adds, and import JSON without an
// import attribute: `node --import ./bench/ts-paths.mjs --experimental-strip-types`.

import { readFile } from "node:fs/promises";
import { register } from "node:module";
import { isMainThread } from "node:worker_threads";

if (isMainThread) register(import.meta.url);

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
    throw error;
  }
}

export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".json")) {
    return { format: "module", source: `export default ${await readFile(new URL(url), "utf8")};`, shortCircuit: true };
  }
  return next(url, context);
}
