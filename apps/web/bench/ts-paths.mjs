// SPDX-License-Identifier: AGPL-3.0-or-later
// Lets Node run the measurements straight from the TypeScript sources, whose relative imports
// leave out the ".ts" that Vite adds: `node --import ./bench/ts-paths.mjs --experimental-strip-types`.

import { register } from "node:module";
import { isMainThread } from "node:worker_threads";

if (isMainThread) register(import.meta.url);

export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts")) return next(`${specifier}.ts`, context);
    throw error;
  }
}
