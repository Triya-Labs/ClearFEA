// SPDX-License-Identifier: AGPL-3.0-or-later
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Better Auth and what it brings with it are some 480 modules, which the test runtime otherwise
// fetches and runs one by one for every test file: 4 of the 6 seconds a file took before its first
// test (M20.31, ADR-257). Vite bundles them once, ahead of the run, with the conditions the runtime
// itself resolves by, and the tests load that bundle. Every `better-auth` path the API imports for
// more than its types is named here, so that no module of the library is loaded twice, once in
// the bundle and once beside it; test/testRuntime.test.ts fails on an import that is not.
const BUNDLED_AHEAD = ["better-auth", "better-auth/api"];

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // An empty database for migration tests that load data between migrations (M14.1).
        d1Databases: { MIGRATION_DB: "migration-test" },
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          // The seed folder is read like a migrations folder: one entry per file, split into statements.
          TEST_SEED: await readD1Migrations("./seed"),
          WORKER_TOKEN: "test-worker-token",
          SESSION_SECRET: "test-session-secret",
          // The seeded alice is the admin (M10.3); the sign-in mode stays local.
          ADMIN_EMAIL: "alice@clearfea.test",
        },
      },
    })),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
    // The web app's limit too. These tests check answers, not speed: one that sends a hundred
    // requests takes 1 to 3 seconds alone and up to five times that on a runner busy with the
    // other suites, over vitest's own 5 seconds (M24.31, ADR-393).
    testTimeout: 20_000,
    // Node's own modules stay imports, for the runtime to give, as they are without the bundle.
    deps: { optimizer: { ssr: { enabled: true, include: BUNDLED_AHEAD, rolldownOptions: { external: [/^node:/] } } } },
  },
});
