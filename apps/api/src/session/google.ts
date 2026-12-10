// SPDX-License-Identifier: AGPL-3.0-or-later
// Google sign-in for the live closed beta (M10.3, ADR-095 item 3, ADR-097): Better Auth inside the
// API at /api/auth, with D1 as its database and Google as its one provider. Who may sign in is
// asked of the extension seam (M18.2, SPEC 17.14, ADR-166): `abuse.checkSignUp` when the user is
// created and again whenever a session is created, and `entitlements.standing` at each session.
// With the open defaults that is the rule as before: a sign-in is refused unless the account's
// verified address is the one ADMIN_EMAIL names or on the allowlist. A user's first sign-in
// creates their ClearFEA user row, with their address as login, and
// tells the seam's `onUserCreated` hook. Each sign-in and each refusal is an event (M13.1, ADR-125).
// Each session started asks the first-admin rule with the user's verified address (M19.9, ADR-186).

import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { recordEvent } from "../db/events";
import { makeFirstAdmin } from "../db/users";
import type { Env } from "../env";
import type { Verdict } from "../extensions";
import { notify, requestMeta, type Seam } from "../seam";
import { STANDING_MESSAGE, standingOf } from "./standing";

/** The code Better Auth appends to the error address (`?error=NOT_INVITED`) for a refused address. */
export const NOT_INVITED = "NOT_INVITED";

export const NOT_INVITED_MESSAGE =
  "This Google account is not invited to the ClearFEA closed beta. Ask the person who invited you to add this exact address, or sign in with the account they invited.";

/**
 * The code for a sign-in that a server's own rule refused in words of its own (M18.2): Better
 * Auth sends the code as `?error=` and the words as `error_description`.
 */
export const SIGN_IN_REFUSED = "SIGN_IN_REFUSED";

/** How long a Google sign-in lasts, in seconds; the same week as a local sign-in. */
const SESSION_LIFETIME = 7 * 24 * 60 * 60;

/** The settings Google sign-in needs, or the names of the missing ones. */
export function googleSettings(
  env: Env,
): { ok: true; secret: string; baseURL: string; clientId: string; clientSecret: string } | { ok: false; missing: string[] } {
  const wanted = {
    BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: env.BETTER_AUTH_URL,
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
  };
  const missing = Object.entries(wanted)
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    secret: wanted.BETTER_AUTH_SECRET as string,
    baseURL: wanted.BETTER_AUTH_URL as string,
    clientId: wanted.GOOGLE_CLIENT_ID as string,
    clientSecret: wanted.GOOGLE_CLIENT_SECRET as string,
  };
}

/** A refusal in the seam's shape, in this repository's own words for an address that is not invited. */
const NOT_INVITED_REFUSAL = { allow: false, status: 403, error: NOT_INVITED_MESSAGE } as const satisfies Verdict;

/**
 * Records a refused Google sign-in, then refuses it in the refusal's own words (SPEC 17.14 rule
 * 3). The open default's words keep the code and the event they had before the seam; any other
 * words are a server's own rule.
 */
async function refuseAndRecord(
  db: D1Database,
  email: string | null,
  verified: boolean,
  userId: string | null,
  error: string,
  reason?: "banned",
): Promise<never> {
  const ours = error === NOT_INVITED_MESSAGE;
  const why = reason === "banned" ? "the account is banned" : !ours ? "this server's own rule refused it" : verified ? "it is not invited" : "Google has not verified the address";
  await recordEvent(db, {
    kind: "sign_in_refused",
    level: "warning",
    userId,
    message: `A Google sign-in as ${email ?? "an account without an address"} was refused: ${why}.`,
    detail: { method: "google", email, reason: reason ?? (!ours ? "refused" : verified ? "not_invited" : "unverified") },
  });
  throw new APIError("FORBIDDEN", { code: ours ? NOT_INVITED : SIGN_IN_REFUSED, message: error });
}

/**
 * Better Auth for one request, with the seam the request runs with. Call only when
 * `googleSettings(env)` is ok.
 */
export function googleAuth(env: Env, seam: Seam) {
  const settings = googleSettings(env);
  if (!settings.ok) throw new Error(`Google sign-in is missing ${settings.missing.join(", ")}.`);
  const db = env.DB;
  const { ext } = seam;
  return betterAuth({
    appName: "ClearFEA",
    baseURL: settings.baseURL,
    basePath: "/api/auth",
    secret: settings.secret,
    database: db,
    telemetry: { enabled: false },
    emailAndPassword: { enabled: false },
    socialProviders: {
      google: {
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
        prompt: "select_account",
      },
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
      additionalFields: { login: { type: "string", required: false, input: false } },
    },
    session: {
      modelName: "auth_sessions",
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
      expiresIn: SESSION_LIFETIME,
    },
    account: {
      modelName: "auth_accounts",
      fields: {
        userId: "user_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    verification: {
      modelName: "auth_verifications",
      fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
    },
    advanced: {
      cookiePrefix: "clearfea",
      // ClearFEA's user ids are UUIDs (migration 0001).
      database: { generateId: "uuid" },
    },
    databaseHooks: {
      user: {
        create: {
          // The hook is given the request Better Auth is answering, Google's redirect back to the
          // site; `requestMeta` answers nulls should a version of it give none.
          before: async (user, context) => {
            const verdict = await ext.abuse.checkSignUp(
              env,
              { email: user.email, emailVerified: user.emailVerified, provider: "google" },
              requestMeta(context?.request),
            );
            if (!verdict.allow) await refuseAndRecord(db, user.email, user.emailVerified, null, verdict.error);
            return { data: { ...user, login: user.email.trim().toLowerCase() } };
          },
          after: async (user) => {
            await notify(seam, "onUserCreated", () => ext.hooks.onUserCreated(env, user.id));
          },
        },
      },
      session: {
        create: {
          // The address is asked about again at every sign-in, as the allowlist was before the
          // seam, so an address taken off the list cannot start a new session; then the
          // account's standing, where a banned account gets no session.
          before: async (session, context) => {
            const row = await db
              .prepare("SELECT email, email_verified FROM users WHERE id = ?")
              .bind(session.userId)
              .first<{ email: string | null; email_verified: number }>();
            const verified = row?.email_verified === 1;
            const userId = row === null ? null : session.userId;
            const verdict =
              row?.email == null
                ? NOT_INVITED_REFUSAL
                : await ext.abuse.checkSignUp(env, { email: row.email, emailVerified: verified, provider: "google" }, requestMeta(context?.request));
            if (!verdict.allow) await refuseAndRecord(db, row?.email ?? null, verified, userId, verdict.error);
            const { standing, message } = await standingOf(ext, env, session.userId);
            if (standing === "banned") {
              await refuseAndRecord(db, row?.email ?? null, verified, userId, message ?? STANDING_MESSAGE.banned, "banned");
            }
          },
          after: async (session) => {
            const row = await db
              .prepare("SELECT email, email_verified FROM users WHERE id = ?")
              .bind(session.userId)
              .first<{ email: string | null; email_verified: number }>();
            await recordEvent(db, {
              kind: "sign_in",
              level: "info",
              userId: session.userId,
              message: `${row?.email ?? "A user"} signed in with Google.`,
              detail: { method: "google", email: row?.email ?? null },
            });
            // Only an address Google has verified can make the first admin, whatever a server's own
            // rule lets sign in.
            await makeFirstAdmin(db, { id: session.userId, email: row?.email ?? null, trusted: row?.email_verified === 1 }, env.ADMIN_EMAIL);
          },
        },
      },
    },
  });
}
