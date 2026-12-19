// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/capabilities.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/capabilities.schema.json";
import { validator } from "../validate";

/**
 * Body of GET /api/capabilities: what this server offers, for the web app (SPEC 17.15). Read once at start; needs no sign-in. A server's `capabilities(env)` of the extension seam (SPEC 17.14) answers it; this repository's own answer has everything optional off.
 */
export interface Capabilities {
  signIn: {
    /**
     * The sign-in buttons to show.
     */
    providers: ("google" | "github" | "local")[];
    /**
     * A bot-check widget for the sign-in screen, whose token comes back as `RequestMeta.challengeToken`; null for none.
     */
    challenge: null | {
      widget: string;
      siteKey: string;
    };
  };
  /**
   * Who may get an account, which sets the wording of the visitor prompt and the sign-in screen.
   */
  access: "allowlist" | "waitlist" | "open";
  /**
   * The server rations solver time: the title bar shows time left, from `Entitlements.usage`.
   */
  quota: boolean;
  /**
   * Show the load indicator beside Run, from `Scheduler.load`.
   */
  load: boolean;
  /**
   * Serve the examples and verification cases to visitors who are not signed in.
   */
  visitorExamples: boolean;
  /**
   * Show the Publish command on a finished run (SPEC 14.4; M22.5b). The route behind it is the server's own, mounted through the extension seam's `routes`: `POST /api/x/publish`, asked with PublishRequest and answered with PublishResponse, or refused as any route refuses (ErrorResponse of jobs.schema.json: its words, and `retryAt` where it gives a time). This repository mounts no such route and answers false.
   */
  publish: boolean;
  /**
   * Where the Feedback command sends its note: an address to open.
   */
  feedback: string;
  /**
   * Footer links a server wants shown.
   */
  links: {
    home?: string;
    status?: string;
    terms?: string;
    privacy?: string;
  };
  /**
   * The footer's "running" line: this repository's commit, and a second one if the server adds its own.
   */
  commits: {
    workbench: string;
    server?: string;
  };
}
/**
 * Body of POST /api/x/publish, the route a server whose capabilities say `publish` provides (SPEC 14.4, 17.14, 17.15; M22.5b): the run the signed-in person pressed Publish on, and nothing else of it. The workbench sends no name, setup, model or result; whose run it is, and whether it may be published, is the route's to check.
 *
 * This interface was referenced by `Capabilities`'s JSON-Schema
 * via the `definition` "PublishRequest".
 */
export interface PublishRequest {
  /**
   * The run's id, as GET /api/runs/:id names it.
   */
  runId: string;
}
/**
 * A 2xx answer of POST /api/x/publish: the server's words, which the run's panel shows as plain text, and, if it wishes, an address the workbench opens in a new tab, where the server's own page takes over (what is shared, under which terms, confirming).
 *
 * This interface was referenced by `Capabilities`'s JSON-Schema
 * via the `definition` "PublishResponse".
 */
export interface PublishResponse {
  /**
   * What the server did or asks next, in plain words. Shown as text: nothing in it is drawn as markup or as a link.
   */
  message: string;
  /**
   * An address to open in a new tab: one starting with https://, or a path of this same site starting with /. Any other is not opened and not shown.
   */
  url?: string;
}

export const validateCapabilities = validator<Capabilities>(schema);
export const validatePublishRequest = validator<PublishRequest>(schema, "PublishRequest");
export const validatePublishResponse = validator<PublishResponse>(schema, "PublishResponse");
