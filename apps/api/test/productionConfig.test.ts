// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { productionConfig } from "../scripts/productionConfig.mjs";

const BASE = {
  $schema: "./node_modules/wrangler/config-schema.json",
  name: "clearfea-api",
  main: "src/index.ts",
  compatibility_date: "2026-10-01",
  compatibility_flags: ["nodejs_als"],
  dev: { port: 8787 },
  d1_databases: [
    {
      binding: "DB",
      database_name: "clearfea",
      database_id: "00000000-0000-0000-0000-000000000000",
      migrations_dir: "migrations",
    },
  ],
  triggers: { crons: ["0 3 * * *"] },
  r2_buckets: [{ binding: "FILES", bucket_name: "clearfea-files" }],
};
const ID = "1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
// Inputs a copy of this repository might give; no live site is named here (M18.5).
const SITE = { domain: "fea.example.org", workerName: "fea-site" };
const INPUTS = { ...SITE, databaseId: ID, accountId: ACCOUNT, commit: "abc1234" };

describe("productionConfig", () => {
  const config = productionConfig(BASE, INPUTS);

  it("serves the site and the API from one Worker, named as given, on the given domain only", () => {
    expect(config.name).toBe("fea-site");
    expect(config.routes).toEqual([{ pattern: "fea.example.org", custom_domain: true }]);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.assets).toEqual({
      directory: "../web/dist",
      not_found_handling: "single-page-application",
      run_worker_first: ["/api/*", "/internal/*"],
    });
  });

  it("limits each user's requests on the live site only (M11.3)", () => {
    expect(config.ratelimits).toEqual([
      { name: "API_RATE_LIMIT", namespace_id: "1001", simple: { limit: 120, period: 60 } },
    ]);
    expect(BASE).not.toHaveProperty("ratelimits");
  });

  it("keeps the code, compatibility date, bindings and cron triggers the tests run against", () => {
    expect(config.main).toBe(BASE.main);
    expect(config.compatibility_date).toBe(BASE.compatibility_date);
    expect(config.compatibility_flags).toEqual(BASE.compatibility_flags);
    expect(config.triggers).toEqual(BASE.triggers);
    expect(config.r2_buckets).toEqual(BASE.r2_buckets);
    expect(config.d1_databases).toEqual([{ ...BASE.d1_databases[0], database_id: ID }]);
    expect(config).not.toHaveProperty("dev");
    expect(config).not.toHaveProperty("$schema");
  });

  it("reports the deployed commit, signs in with Google only, runs jobs on the solver VPS (M12.7) and names the account and bucket presigned URLs use", () => {
    expect(config.vars).toEqual({
      CLEARFEA_COMMIT: "abc1234",
      AUTH_MODE: "google",
      BETTER_AUTH_URL: "https://fea.example.org",
      MACHINES: "vps",
      R2_ACCOUNT_ID: ACCOUNT,
      R2_BUCKET: "clearfea-files",
    });
  });

  it("refuses a missing or malformed account id", () => {
    for (const accountId of [undefined, "", "my-account"]) {
      expect(() => productionConfig(BASE, { ...INPUTS, accountId })).toThrow(/section 1\.5/);
    }
  });

  it("refuses a missing or malformed database id", () => {
    expect(() => productionConfig(BASE, { ...INPUTS, databaseId: undefined })).toThrow(
      /CLOUDFLARE_D1_DATABASE_ID/,
    );
    expect(() => productionConfig(BASE, { ...INPUTS, databaseId: "clearfea" })).toThrow(/section 1\.4/);
  });

  it("refuses to deploy without a commit", () => {
    expect(() => productionConfig(BASE, { ...INPUTS, commit: " " })).toThrow(/CLEARFEA_COMMIT/);
  });

  it("names the worker image the solver host loads when the deploy gives one (M12.5)", () => {
    const tag = "src-0123456789abcdef0123";
    const withImage = productionConfig(BASE, { ...INPUTS, workerImage: tag });
    expect(withImage.vars).toMatchObject({ WORKER_IMAGE_TAG: tag });
    expect(config.vars).not.toHaveProperty("WORKER_IMAGE_TAG");
    expect(() =>
      productionConfig(BASE, { ...INPUTS, workerImage: "latest" }),
    ).toThrow(/CLEARFEA_WORKER_IMAGE/);
  });

  it("takes the domain as given, trimmed and in lower case, and refuses anything but a domain", () => {
    const upper = productionConfig(BASE, { ...INPUTS, domain: " FEA.Example.ORG " });
    expect(upper.routes).toEqual([{ pattern: "fea.example.org", custom_domain: true }]);
    for (const domain of [undefined, "", "https://fea.example.org", "fea.example.org/app", "localhost", "fea..example.org", "-fea.example.org"]) {
      expect(() => productionConfig(BASE, { ...INPUTS, domain }), String(domain)).toThrow(/CLEARFEA_DOMAIN/);
    }
  });

  it("refuses a missing or malformed Worker name", () => {
    for (const workerName of [undefined, "", "Fea-Site", "fea_site", "-fea", "fea-", "a".repeat(64)]) {
      expect(() => productionConfig(BASE, { ...INPUTS, workerName }), String(workerName)).toThrow(/CLEARFEA_WORKER_NAME/);
    }
    expect(productionConfig(BASE, { ...INPUTS, workerName: "a".repeat(63) }).name).toBe("a".repeat(63));
  });

  it("names the live site only as an example in its messages (M18.5)", () => {
    expect(() => productionConfig(BASE, { ...INPUTS, domain: undefined })).toThrow(/like [a-z.]+\. /);
    expect(() => productionConfig(BASE, { ...INPUTS, workerName: undefined })).toThrow(/like [a-z-]+\. /);
  });

  it("adds the commit a server's own build gives, for /api/health, and nothing without one", () => {
    expect(config.vars).not.toHaveProperty("CLEARFEA_SERVER_COMMIT");
    const withServer = productionConfig(BASE, { ...INPUTS, serverCommit: " def5678 " });
    expect(withServer.vars).toMatchObject({ CLEARFEA_COMMIT: "abc1234", CLEARFEA_SERVER_COMMIT: "def5678" });
    expect(productionConfig(BASE, { ...INPUTS, serverCommit: "  " }).vars).not.toHaveProperty("CLEARFEA_SERVER_COMMIT");
    expect(() => productionConfig(BASE, { ...INPUTS, serverCommit: "two words" })).toThrow(/CLEARFEA_SERVER_COMMIT/);
  });
});
