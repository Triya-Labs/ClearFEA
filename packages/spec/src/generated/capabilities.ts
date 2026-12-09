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
   * Show the Publish command on a run; the route behind it is the server's own.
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

export const validateCapabilities = validator<Capabilities>(schema);
