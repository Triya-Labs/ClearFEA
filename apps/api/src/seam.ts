// SPDX-License-Identifier: AGPL-3.0-or-later
// How this repository's code reaches the extension seam (SPEC 17.14, ADR-166). `buildApp` puts
// the extensions it was built with on every request (`c.var.ext`); a call site takes them from
// there with `seamOf`, and the scheduled handler makes the same pair from its own arguments. The
// interfaces themselves, and the open defaults, are in ./extensions.

import type { Context } from "hono";
import type { Extensions, RequestMeta } from "./extensions";

/** What `buildApp` sets on every request. */
export type SeamVariables = { ext: Extensions };

/** The extensions a request or a scheduled tick runs with, and where work after the answer goes. */
export interface Seam {
  ext: Extensions;
  /**
   * Hands on work that may finish after the answer has gone. Null where there is no execution
   * context (`app.request` in tests): the work is then awaited where it is started.
   */
  waitUntil: ((work: Promise<unknown>) => void) | null;
}

/** The seam of the request being answered. */
export function seamOf(c: Context): Seam {
  const ext = c.get("ext") as Extensions | undefined;
  if (ext === undefined) {
    throw new Error("This route was reached without the extensions. Mount it through buildApp (src/buildWorker.ts).");
  }
  let waitUntil: Seam["waitUntil"] = null;
  try {
    const context = c.executionCtx;
    waitUntil = (work) => context.waitUntil(work);
  } catch {
    // No execution context.
  }
  return { ext, waitUntil };
}

/**
 * The header in which a sign-in screen's bot-check widget sends its token (SPEC 17.15,
 * `signIn.challenge`), with the request that starts a sign-in; the API keeps it for the
 * provider's callback (session/kept.ts, M22.1b, ADR-336).
 */
export const CHALLENGE_HEADER = "X-ClearFEA-Challenge";

const NOBODY: RequestMeta = { ip: null, country: null, userAgent: null };

/**
 * Who is asking, as the request says: the address and country Cloudflare adds in front of the
 * Worker, the browser's own name for itself and a bot-check token if one was sent. Every field
 * is null where the request does not say (locally, and in tests), and all of them without a
 * request. Read from the request, so never trusted for anything that counts.
 *
 * `challengeToken`, where given, is the token in place of the header: at a provider's callback,
 * a navigation that carries no header of the page's making, it is the token the API kept from the
 * start of that sign-in, or null for none (M22.1b, ADR-323 reading 2). Without it the header is
 * read, as on every other request.
 */
export function requestMeta(request: Request | null | undefined, challengeToken?: string | null): RequestMeta {
  if (request == null) return challengeToken == null ? NOBODY : { ...NOBODY, challengeToken };
  const header = (name: string) => request.headers.get(name)?.trim() || null;
  const cf = (request as { cf?: { country?: unknown } }).cf;
  const country = typeof cf?.country === "string" && cf.country !== "" ? cf.country : header("CF-IPCountry");
  const token = challengeToken === undefined ? header(CHALLENGE_HEADER) : challengeToken;
  return {
    ip: header("CF-Connecting-IP"),
    country,
    userAgent: header("User-Agent"),
    ...(token !== null && { challengeToken: token }),
  };
}

/**
 * Runs one of the seam's hooks after the fact (SPEC 17.14 rule 2): in `waitUntil` where there is
 * one, and with whatever it throws caught and logged here, so a hook can neither hold back the
 * answer nor undo what it is told about.
 */
export async function notify(seam: Seam, hook: string, call: () => Promise<void>): Promise<void> {
  const work = (async () => call())().catch((error) => {
    console.error(`The ${hook} hook of the extension seam threw; what it was told about stays as recorded.`, error);
  });
  if (seam.waitUntil === null) await work;
  else seam.waitUntil(work);
}
