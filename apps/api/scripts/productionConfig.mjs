// SPDX-License-Identifier: AGPL-3.0-or-later
// The production Worker's configuration (M10.1, ADR-095 item 1), derived from wrangler.jsonc so
// the code, compatibility date, bindings and cron triggers are the ones every test runs against.
// Kept free of I/O so the API tests can check it; scripts/production-config.mjs writes it out.

// The domain and the Worker's name are inputs (M18.5, SPEC 17.12): the code names no live site. The deploy reads them from repository variables; a copy of this repository gives its own.

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCOUNT = /^[0-9a-f]{32}$/;
/** A host name in lower case: labels of letters, digits and inner hyphens, joined by dots. */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Cloudflare's rule for a Worker's name: letters, digits and inner hyphens, at most 63. */
const WORKER = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** A commit or version label another build adds to /api/health: no spaces, at most 64 characters. */
const LABEL = /^[0-9A-Za-z._+-]{1,64}$/;

/**
 * The production configuration: the base configuration with its development-only keys removed,
 * the production D1 database, the built web app served as static assets on the same origin, and
 * the deployed commit for /api/health, and the account and bucket that job files' presigned R2
 * URLs name (M10.5, ADR-098), served by the Worker named `workerName` at `domain` (M18.5).
 *
 * The worker image's tag (M12.5, ADR-110), when given, names the archive the solver host loads.
 * A server commit, when a caller's own build gives one, is reported by /api/health beside this
 * repository's commit (M18.5).
 *
 * @param {Record<string, unknown>} base wrangler.jsonc as written
 * @param {{ domain: string | undefined, workerName: string | undefined, databaseId: string | undefined, accountId: string | undefined, commit: string | undefined, workerImage?: string | undefined, serverCommit?: string | undefined }} production
 * @returns {Record<string, unknown>}
 */
export function productionConfig(base, { domain, workerName, databaseId, accountId, commit, workerImage, serverCommit }) {
  const host = domain?.trim().toLowerCase() ?? "";
  if (!DOMAIN.test(host)) {
    throw new Error(
      `CLEARFEA_DOMAIN must be the site's domain on its own, without https:// or a path, like clearfea.triyalabs.com${host === "" ? "" : `, got ${host}`}. ` +
        "Set it to the custom domain the Worker is to serve (docs/DEPLOYMENT.md section 5).",
    );
  }
  const name = workerName?.trim() ?? "";
  if (!WORKER.test(name)) {
    throw new Error(
      `CLEARFEA_WORKER_NAME must be the Worker's name in the Cloudflare account, lower-case letters, digits and hyphens, like clearfea${name === "" ? "" : `, got ${name}`}. ` +
        "A new name deploys a new Worker (docs/DEPLOYMENT.md section 5).",
    );
  }
  const id = databaseId?.trim().toLowerCase() ?? "";
  if (!ID.test(id)) {
    throw new Error(
      "CLOUDFLARE_D1_DATABASE_ID must be the production database's id, like 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f. " +
        "Copy it from Cloudflare, D1, clearfea (docs/DEPLOYMENT.md section 1.4).",
    );
  }
  const account = accountId?.trim().toLowerCase() ?? "";
  if (!ACCOUNT.test(account)) {
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID must be the Cloudflare account id, 32 letters and digits. " +
        "Copy it from the Cloudflare dashboard (docs/DEPLOYMENT.md section 1.5).",
    );
  }
  if (!commit?.trim()) {
    throw new Error("No commit to deploy: set CLEARFEA_COMMIT to the git commit being deployed.");
  }
  const image = workerImage?.trim() ?? "";
  if (image !== "" && !/^src-[0-9a-f]{20}$/.test(image)) {
    throw new Error(
      `CLEARFEA_WORKER_IMAGE must be a worker image tag such as src-0123456789abcdef0123 (infra/vps/worker-archive.sh tag), got ${image}.`,
    );
  }
  const server = serverCommit?.trim() ?? "";
  if (server !== "" && !LABEL.test(server)) {
    throw new Error(
      `CLEARFEA_SERVER_COMMIT must be a commit or version label without spaces, at most 64 characters, got ${server}.`,
    );
  }
  const databases = /** @type {Record<string, unknown>[]} */ (base.d1_databases ?? []);
  if (databases.length !== 1) {
    throw new Error(`wrangler.jsonc should bind one D1 database, not ${databases.length}.`);
  }
  const buckets = /** @type {{ binding?: string, bucket_name?: string }[]} */ (base.r2_buckets ?? []);
  const files = buckets.find((b) => b.binding === "FILES");
  if (buckets.length !== 1 || !files?.bucket_name) {
    throw new Error("wrangler.jsonc should bind one R2 bucket, as FILES.");
  }

  // $schema points into node_modules relative to wrangler.jsonc; dev only applies to wrangler dev.
  const { $schema, dev, ...shared } = base;
  return {
    ...shared,
    name,
    // The site is reached at its domain only, not at *.workers.dev or preview addresses.
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: host, custom_domain: true }],
    // The built web app (pnpm --filter @clearfea/web build). Paths the API answers reach the
    // Worker first; every other path that is not a file gets index.html, which picks the page.
    assets: {
      directory: "../web/dist",
      not_found_handling: "single-page-application",
      run_worker_first: ["/api/*", "/internal/*"],
    },
    d1_databases: [{ ...databases[0], database_id: id }],
    // Variables in this file replace the Worker's variables at each deploy; secrets are kept.
    // The live site signs in with Google only (M10.3, ADR-097); Google returns to this address.
    // Jobs run on the always-on solver VPS, whose compute manager checks in (M12.7, ADR-106,
    // ADR-120): runs are offered only the sizes switched on, the wallet shows usage only, and
    // new jobs are refused while the host is silent. The AWS launcher stays off.
    // Job files' presigned URLs name the account and bucket (M10.5, ADR-098).
    vars: {
      CLEARFEA_COMMIT: commit.trim(),
      AUTH_MODE: "google",
      BETTER_AUTH_URL: `https://${host}`,
      MACHINES: "vps",
      R2_ACCOUNT_ID: account,
      R2_BUCKET: files.bucket_name,
      // The solver host loads the image of this tag (M12.5, ADR-110).
      ...(image === "" ? {} : { WORKER_IMAGE_TAG: image }),
      // A caller's own build adds its commit for /api/health (M18.5).
      ...(server === "" ? {} : { CLEARFEA_SERVER_COMMIT: server }),
    },
    observability: { enabled: true },
    // Each signed-in user's requests to /api (M11.3, ADR-112): REQUESTS_PER_MINUTE in
    // src/session/index.ts. Production only: the development build of the web app asks twice
    // for much of what it loads, and the browser tests reload pages quickly. Counted per
    // Cloudflare location, so a limit, not an exact count.
    ratelimits: [{ name: "API_RATE_LIMIT", namespace_id: "1001", simple: { limit: 120, period: 60 } }],
  };
}
