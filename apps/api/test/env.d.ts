// SPDX-License-Identifier: AGPL-3.0-or-later
// Types for the test runtime: the main module's exports and the migrations
// and seed bindings and the migration test database added in vitest.config.ts.
import type { D1Migration } from "cloudflare:test";
import type { Env } from "../src/env";

declare global {
  // Vite's glob import, which the test runner resolves when it builds a test file (billing.test.ts
  // reads the source files with it); typed here, since this package does not depend on Vite.
  interface ImportMeta {
    glob(pattern: string, options: { query: "?raw"; import: "default"; eager: true }): Record<string, string>;
  }
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("../src/index");
    }
    interface Env extends ProjectEnv {
      TEST_MIGRATIONS: D1Migration[];
      TEST_SEED: D1Migration[];
      MIGRATION_DB: D1Database;
    }
  }
}

type ProjectEnv = Env;
