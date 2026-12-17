// SPDX-License-Identifier: AGPL-3.0-or-later
// The session layer (docs/ARCHITECTURE.md section 8, ADR-022). Routes only see
// `requireUser`, which puts the signed-in user's id in `c.var.userId`, and the
// start and end functions used by the login routes. Two ways in (M10.3, ADR-097):
// "local", the seeded password logins with a signed cookie, and "google", Better Auth
// sessions through the providers that are configured, Google and GitHub (providers.ts; the
// mode keeps its first name, ADR-192). AUTH_MODE picks one; the routes are the same.
// `requireUser` also asks the extension seam for the account's standing (M18.2, SPEC 17.14,
// ADR-166): a server's own rule may hold an account to reading, or shut it out.

import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { deletionHeldMessage, pendingDeletion } from "../db/accounts";
import { getUser } from "../db/users";
import type { Env } from "../env";
import { seamOf } from "../seam";
import { providerAuth, providerSettings } from "./providers";
import { STANDING_MESSAGE, standingOf } from "./standing";
import { issueToken, readToken } from "./token";
import { VERIFICATION_COOKIE, verificationUserId } from "./verification";

export { type AccountStanding, STANDING_MESSAGE, standingOf } from "./standing";

export type SessionVariables = { userId: string };
export type SessionEnv = { Bindings: Env; Variables: SessionVariables };

export const SESSION_COOKIE = "clearfea_session";
/** How long a sign-in lasts, in seconds. */
export const SESSION_LIFETIME = 7 * 24 * 60 * 60;

export const NO_SECRET_MESSAGE =
  "The API has no session secret configured. Add a SESSION_SECRET line to apps/api/.dev.vars (see .dev.vars.example) and restart the API.";
export const SIGNED_OUT_MESSAGE = "You are not signed in, or your sign-in has expired. Sign in again.";

export type AuthMode = "local" | "google";

/** The configured sign-in mode, or null for a value that is neither (the API then refuses). */
export function authMode(env: Env): AuthMode | null {
  const mode = env.AUTH_MODE?.trim() || "local";
  return mode === "local" || mode === "google" ? mode : null;
}

/**
 * Why sign-in cannot work as configured, or null when it can: an unknown AUTH_MODE, or a
 * missing secret for the mode in use.
 */
export function configurationProblem(env: Env): string | null {
  const mode = authMode(env);
  if (mode === null) {
    return `AUTH_MODE is "${env.AUTH_MODE}"; it must be "local" or "google". Fix the API's configuration and deploy again.`;
  }
  if (mode === "local") return env.SESSION_SECRET ? null : NO_SECRET_MESSAGE;
  const settings = providerSettings(env);
  if (settings.ok) return null;
  const missing = [...settings.missing, ...(settings.noProvider ? ["client for any provider (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)"] : [])];
  return `Sign-in through Google or GitHub is not set up: the API has no ${missing.join(", ")}. Add them to the server's secrets (docs/DEPLOYMENT.md section 5) and deploy again.`;
}

function now(): number {
  return Math.floor(Date.now() / 1000);
}

/** Signs the user in by setting the session cookie. */
export async function startSession(c: Context, secret: string, userId: string): Promise<void> {
  const token = await issueToken(secret, userId, now() + SESSION_LIFETIME);
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    // Browsers accept Secure cookies on http://localhost, but not every one does; set it whenever the API is reached over HTTPS.
    secure: new URL(c.req.url).protocol === "https:",
    maxAge: SESSION_LIFETIME,
  });
}

export function endSession(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  deleteCookie(c, VERIFICATION_COOKIE, { path: "/" });
}

/**
 * The signed-in user's id, or null. Call only when `configurationProblem` is null. A local
 * session does not check that the user still exists; a provider's session is a database row. In
 * either mode the verification account's own cookie also counts (ADR-104).
 */
export async function sessionUserId(c: Context<SessionEnv>): Promise<string | null> {
  const verification = await verificationUserId(c);
  if (verification !== null) return verification;
  if (authMode(c.env) === "google") {
    const found = await providerAuth(c.env, seamOf(c)).api.getSession({ headers: c.req.raw.headers });
    return found?.user.id ?? null;
  }
  const token = getCookie(c, SESSION_COOKIE);
  return token === undefined ? null : readToken(c.env.SESSION_SECRET ?? "", token, now());
}

/** Requests one user may make per minute on the live site (M11.3, ADR-112); its API_RATE_LIMIT binding holds it. */
export const REQUESTS_PER_MINUTE = 120;

export const RATE_LIMITED_MESSAGE = `Your account sent more than ${REQUESTS_PER_MINUTE} requests in the last minute, the most the API answers. Wait a minute, then try again; if a page keeps doing this, reload it.`;

/** The methods that only read; an account held to reading may send these to any of its routes. */
const READING = new Set(["GET", "HEAD"]);

/**
 * Refuses the request unless the session names a user who still exists (a wiped local
 * database leaves old cookies behind), then sets `c.var.userId`. Each user's requests are
 * counted by Workers rate limiting, and one over the limit is refused (M11.3, ADR-112).
 *
 * A deleted account's session names no user (`getUser`), so it is signed out (M24.4, ADR-278).
 *
 * Then the account's standing (M18.2, ADR-166): a banned account is refused everything, as if
 * it had no session. A waiting or suspended account may read (GET and HEAD); any other request
 * is refused with 403 and the server's words, except on the routes of the account itself
 * (`ownAccount`), where it may still edit its profile, export its data and delete its account.
 * An account set to be deleted (M24.4, ADR-278) is held the same way, with words that say when and
 * how to cancel, whatever its standing but banned. Signing out needs no session check and is
 * always possible.
 */
function userGate(ownAccount: boolean): MiddlewareHandler<SessionEnv> {
  return async (c, next) => {
    const problem = configurationProblem(c.env);
    if (problem !== null) return c.json({ error: problem }, 503);
    const userId = await sessionUserId(c);
    const user = userId === null ? null : await getUser(c.env.DB, userId);
    if (userId === null || user === null) {
      return c.json({ error: SIGNED_OUT_MESSAGE }, 401);
    }
    if (c.env.API_RATE_LIMIT !== undefined && !(await c.env.API_RATE_LIMIT.limit({ key: userId })).success) {
      return c.json({ error: RATE_LIMITED_MESSAGE }, 429, { "Retry-After": "60" });
    }
    const { standing, message } = await standingOf(seamOf(c).ext, c.env, userId);
    const held = standing === "waiting" || standing === "suspended";
    if (standing === "banned" || (held && !ownAccount && !READING.has(c.req.method))) {
      return c.json({ error: message ?? STANDING_MESSAGE.banned }, 403);
    }
    const deletion = pendingDeletion(user.deletionRequestedAt, user.deletionRequestedBy);
    if (deletion !== null && !ownAccount && !READING.has(c.req.method)) {
      return c.json({ error: deletionHeldMessage(deletion) }, 403);
    }
    c.set("userId", userId);
    await next();
  };
}

/** Every signed-in route but the account's own. */
export const requireUser = userGate(false);

/** The routes of the account itself (`/api/profile`), which a waiting or suspended account may still change. */
export const requireAccountHolder = userGate(true);
