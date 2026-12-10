// SPDX-License-Identifier: AGPL-3.0-or-later
// Sign-in through Google and GitHub (M10.3, ADR-095 item 3, ADR-097; GitHub M19.8, ADR-192):
// Better Auth inside the API at /api/auth, with D1 as its database. A provider is on when its
// client id and secret are both set (`configuredProviders`). Who may sign in is asked of the
// extension seam (M18.2, SPEC 17.14, ADR-166): `abuse.checkSignUp` when the user is created and
// again whenever a session is created, with the provider's verified address and the provider's
// name, and `entitlements.standing` at each session. With the open defaults that is the rule as
// before: a sign-in is refused unless the account's verified address is the one ADMIN_EMAIL
// names or on the allowlist. A user's first sign-in creates their ClearFEA user row, with their
// address as login, and tells the seam's `onUserCreated` hook. Each sign-in and each refusal is
// an event (M13.1, ADR-125). Each session started asks the first-admin rule with the user's
// verified address (M19.9, ADR-186).
//
// One address is one account, whichever provider it comes from (SPEC 14.1, reading 13): a
// sign-in through a second provider joins the user who already has that address only when both
// providers have verified it, the new one in its answer and the first one on the user row
// (`ACCOUNT_LINKING`). Otherwise Better Auth refuses with `account_not_linked`, which
// `answerAuth` records as a refusal.

import { betterAuth } from "better-auth";
import type { GithubProfile } from "better-auth/social-providers";
import { APIError } from "better-auth/api";
import { recordEvent } from "../db/events";
import { makeFirstAdmin } from "../db/users";
import type { Env } from "../env";
import type { Verdict } from "../extensions";
import { notify, requestMeta, type Seam } from "../seam";
import { githubUserInfo } from "./github";
import { STANDING_MESSAGE, standingOf } from "./standing";

/** The providers this repository can sign people in with, in the order the sign-in screen shows them. */
export const PROVIDERS = ["google", "github"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Each provider's name as people read it. */
export const PROVIDER_NAMES: Record<Provider, string> = { google: "Google", github: "GitHub" };

/** Each provider's client settings, by the names a server sets them under. */
const CLIENT_SETTINGS: Record<Provider, { id: keyof Env; secret: keyof Env }> = {
  google: { id: "GOOGLE_CLIENT_ID", secret: "GOOGLE_CLIENT_SECRET" },
  github: { id: "GITHUB_CLIENT_ID", secret: "GITHUB_CLIENT_SECRET" },
};

export function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && (PROVIDERS as readonly string[]).includes(value);
}

/** The code Better Auth appends to the error address (`?error=NOT_INVITED`) for a refused address. */
export const NOT_INVITED = "NOT_INVITED";

/** The open default's words for an address that is not invited, or that the provider has not verified. */
export function notInvitedMessage(provider: Provider): string {
  return provider === "github"
    ? "This GitHub account is not invited to the ClearFEA closed beta. Ask the person who invited you to add this exact address (the primary email address of your GitHub account, which GitHub must have verified), or sign in with the account they invited."
    : "This Google account is not invited to the ClearFEA closed beta. Ask the person who invited you to add this exact address, or sign in with the account they invited.";
}

export const NOT_INVITED_MESSAGE = notInvitedMessage("google");

/**
 * The code for a sign-in that a server's own rule refused in words of its own (M18.2): Better
 * Auth sends the code as `?error=` and the words as `error_description`.
 */
export const SIGN_IN_REFUSED = "SIGN_IN_REFUSED";

/** How long a provider's sign-in lasts, in seconds; the same week as a local sign-in. */
const SESSION_LIFETIME = 7 * 24 * 60 * 60;

/** A value of the configuration, or undefined when it is unset or blank. */
function setting(env: Env, name: keyof Env): string | undefined {
  const value = env[name];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** The providers whose client id and secret are both set, in `PROVIDERS` order: the ones that are on. */
export function configuredProviders(env: Env): Provider[] {
  return PROVIDERS.filter((provider) => setting(env, CLIENT_SETTINGS[provider].id) && setting(env, CLIENT_SETTINGS[provider].secret));
}

export type ProviderSettings =
  | { ok: true; secret: string; baseURL: string; clients: Partial<Record<Provider, { clientId: string; clientSecret: string }>> }
  | { ok: false; missing: string[]; noProvider: boolean };

/**
 * The settings sign-in through the providers needs, or what is missing: Better Auth's secret
 * and address, always; the other half of a provider's client given only in part (a half-set
 * provider is a mistake to name, not a provider to leave off); and, when no provider is on at
 * all, one of the two clients (`noProvider`).
 */
export function providerSettings(env: Env): ProviderSettings {
  const missing: string[] = [];
  for (const name of ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL"] as const) if (setting(env, name) === undefined) missing.push(name);
  const clients: Partial<Record<Provider, { clientId: string; clientSecret: string }>> = {};
  for (const provider of PROVIDERS) {
    const names = CLIENT_SETTINGS[provider];
    const clientId = setting(env, names.id);
    const clientSecret = setting(env, names.secret);
    if (clientId !== undefined && clientSecret !== undefined) clients[provider] = { clientId, clientSecret };
    else if (clientId !== undefined) missing.push(names.secret);
    else if (clientSecret !== undefined) missing.push(names.id);
  }
  const noProvider = Object.keys(clients).length === 0 && !missing.some((name) => name.endsWith("_CLIENT_ID") || name.endsWith("_CLIENT_SECRET"));
  if (missing.length > 0 || noProvider) return { ok: false, missing, noProvider };
  return { ok: true, secret: setting(env, "BETTER_AUTH_SECRET") as string, baseURL: setting(env, "BETTER_AUTH_URL") as string, clients };
}

/**
 * Which provider a Better Auth request is for: the provider's callback (`/callback/:id`) or the
 * start of a sign-in (`provider` in the body). Null when the request names neither.
 */
function providerOf(context: unknown): Provider | null {
  const { params, body } = (context ?? {}) as { params?: { id?: unknown }; body?: { provider?: unknown } };
  if (isProvider(params?.id)) return params.id;
  if (isProvider(body?.provider)) return body.provider;
  return null;
}

/** "A Google sign-in", "A GitHub sign-in", or "A sign-in" when the provider is not known. */
function aSignIn(provider: Provider | null): string {
  return provider === null ? "A sign-in" : `A ${PROVIDER_NAMES[provider]} sign-in`;
}

/**
 * Records a refused sign-in, then refuses it in the refusal's own words (SPEC 17.14 rule 3). The
 * open default's words keep the code and the event they had before the seam; any other words
 * are a server's own rule.
 */
async function refuseAndRecord(
  db: D1Database,
  provider: Provider | null,
  email: string | null,
  verified: boolean,
  userId: string | null,
  error: string,
  reason?: "banned",
): Promise<never> {
  const ours = PROVIDERS.some((one) => error === notInvitedMessage(one));
  const unverified = `${provider === null ? "the provider" : PROVIDER_NAMES[provider]} has not verified the address`;
  const why = reason === "banned" ? "the account is banned" : !ours ? "this server's own rule refused it" : verified ? "it is not invited" : unverified;
  await recordEvent(db, {
    kind: "sign_in_refused",
    level: "warning",
    userId,
    message: `${aSignIn(provider)} as ${email ?? "an account without an address"} was refused: ${why}.`,
    detail: { method: provider ?? "unknown", email, reason: reason ?? (!ours ? "refused" : verified ? "not_invited" : "unverified") },
  });
  throw new APIError("FORBIDDEN", { code: ours ? NOT_INVITED : SIGN_IN_REFUSED, message: error });
}

/**
 * When a second provider's account meets a user of the same address, Better Auth joins the two
 * only when the new provider verified the address (no provider is trusted without it) and the
 * user row's address is verified too (`requireLocalEmailVerified`); never across two different
 * addresses. Spelled out here, so a change of Better Auth's defaults cannot change the rule.
 */
const ACCOUNT_LINKING = {
  enabled: true,
  disableImplicitLinking: false,
  trustedProviders: [],
  requireLocalEmailVerified: true,
  allowDifferentEmails: false,
  updateUserInfoOnLink: false,
};

/** The account the provider answered with in this request, kept to name it in a refusal Better Auth makes itself. */
type Seen = { provider: Provider; email: string | null; verified: boolean };

/** Better Auth for one request, with the seam it runs with, and what the provider said in it. */
function configure(env: Env, seam: Seam) {
  const settings = providerSettings(env);
  if (!settings.ok) throw new Error(`Sign-in through a provider is missing ${settings.missing.join(", ") || "a provider's client"}.`);
  const db = env.DB;
  const { ext } = seam;
  let seen: Seen | null = null;
  const { google, github } = settings.clients;
  const auth = betterAuth({
    appName: "ClearFEA",
    baseURL: settings.baseURL,
    basePath: "/api/auth",
    secret: settings.secret,
    database: db,
    telemetry: { enabled: false },
    emailAndPassword: { enabled: false },
    socialProviders: {
      ...(google && {
        google: {
          clientId: google.clientId,
          clientSecret: google.clientSecret,
          prompt: "select_account" as const,
          mapProfileToUser: (profile: { email?: string; email_verified?: boolean }) => {
            seen = { provider: "google", email: profile.email ?? null, verified: profile.email_verified === true };
            return {};
          },
        },
      }),
      ...(github && {
        github: {
          clientId: github.clientId,
          clientSecret: github.clientSecret,
          prompt: "select_account" as const,
          // Only the address list is needed beyond the public profile (github.ts).
          disableDefaultScope: true,
          scope: ["user:email"],
          getUserInfo: async (token: { accessToken?: string }) => {
            const info = await githubUserInfo(token.accessToken ?? "");
            if (info === null) return null;
            seen = { provider: "github", email: info.user.email ?? null, verified: info.user.emailVerified };
            // GitHub's whole profile, of which github.ts types only the fields it reads.
            return { user: info.user, data: info.data as unknown as GithubProfile };
          },
        },
      }),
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
      accountLinking: ACCOUNT_LINKING,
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
          // The hook is given the request Better Auth is answering, the provider's redirect back
          // to the site; `requestMeta` answers nulls should a version of it give none.
          before: async (user, context) => {
            const provider = providerOf(context);
            const verdict = await ext.abuse.checkSignUp(
              env,
              { email: user.email, emailVerified: user.emailVerified, provider: provider ?? "unknown" },
              requestMeta(context?.request),
            );
            if (!verdict.allow) await refuseAndRecord(db, provider, user.email, user.emailVerified, null, verdict.error);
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
          // account's standing, where a banned account gets no session. The address asked about
          // is the user row's, whichever provider signed in.
          before: async (session, context) => {
            const provider = providerOf(context);
            const row = await db
              .prepare("SELECT email, email_verified FROM users WHERE id = ?")
              .bind(session.userId)
              .first<{ email: string | null; email_verified: number }>();
            const verified = row?.email_verified === 1;
            const userId = row === null ? null : session.userId;
            const verdict =
              row?.email == null
                ? ({ allow: false, status: 403, error: notInvitedMessage(provider ?? "google") } satisfies Verdict)
                : await ext.abuse.checkSignUp(
                    env,
                    { email: row.email, emailVerified: verified, provider: provider ?? "unknown" },
                    requestMeta(context?.request),
                  );
            if (!verdict.allow) await refuseAndRecord(db, provider, row?.email ?? null, verified, userId, verdict.error);
            const { standing, message } = await standingOf(ext, env, session.userId);
            if (standing === "banned") {
              await refuseAndRecord(db, provider, row?.email ?? null, verified, userId, message ?? STANDING_MESSAGE.banned, "banned");
            }
          },
          after: async (session, context) => {
            const provider = providerOf(context);
            const row = await db
              .prepare("SELECT email, email_verified FROM users WHERE id = ?")
              .bind(session.userId)
              .first<{ email: string | null; email_verified: number }>();
            await recordEvent(db, {
              kind: "sign_in",
              level: "info",
              userId: session.userId,
              message: `${row?.email ?? "A user"} signed in${provider === null ? "" : ` with ${PROVIDER_NAMES[provider]}`}.`,
              detail: { method: provider ?? "unknown", email: row?.email ?? null },
            });
            // Only a verified address can make the first admin, whatever a server's own rule lets
            // sign in: the user row's, which the provider that made the row verified (a second
            // provider joins a row only when its address is verified, ACCOUNT_LINKING).
            await makeFirstAdmin(db, { id: session.userId, email: row?.email ?? null, trusted: row?.email_verified === 1 }, env.ADMIN_EMAIL);
          },
        },
      },
    },
  });
  return { auth, seen: (): Seen | null => seen };
}

/**
 * Better Auth for one request, with the seam the request runs with. Call only when
 * `providerSettings(env)` is ok.
 */
export function providerAuth(env: Env, seam: Seam) {
  return configure(env, seam).auth;
}

/** The refusals Better Auth makes itself on a provider's callback, with the words of their event. */
const CALLBACK_REFUSALS: Record<string, { reason: string; why: (provider: Provider, verified: boolean | null) => string }> = {
  account_not_linked: {
    reason: "not_linked",
    why: (provider, verified) =>
      `the address is already a user's through another sign-in provider, and the two are joined only when both have verified it; ${
        verified === false ? `${PROVIDER_NAMES[provider]} has not` : "the user's own address is not verified"
      }`,
  },
  email_not_found: { reason: "no_address", why: (provider) => `${PROVIDER_NAMES[provider]} gave no primary email address` },
};

/**
 * Answers a request to Better Auth's routes (`/api/auth/*`). A refusal Better Auth makes itself
 * on a provider's callback, which none of the hooks above sees, is recorded as a refused sign-in
 * with the address the provider gave: an address that is a user's through another provider and
 * not verified by both, and an account that gave no address.
 */
export async function answerAuth(env: Env, seam: Seam, request: Request): Promise<Response> {
  const { auth, seen } = configure(env, seam);
  const response = await auth.handler(request);
  const callback = /^\/api\/auth\/callback\/([a-z]+)$/.exec(new URL(request.url).pathname)?.[1];
  const location = response.headers.get("Location");
  if (response.status !== 302 || !isProvider(callback) || location === null) return response;
  const code = new URL(location, "http://callback.invalid").searchParams.get("error") ?? "";
  const refusal = Object.hasOwn(CALLBACK_REFUSALS, code) ? CALLBACK_REFUSALS[code] : undefined;
  if (refusal === undefined) return response;
  const said = seen();
  const email = said?.email?.trim().toLowerCase() || null;
  const user =
    email === null ? null : await env.DB.prepare("SELECT id FROM users WHERE lower(email) = ?").bind(email).first<{ id: string }>();
  await recordEvent(env.DB, {
    kind: "sign_in_refused",
    level: "warning",
    userId: user?.id ?? null,
    message: `${aSignIn(callback)}${email === null ? "" : ` as ${email}`} was refused: ${refusal.why(callback, said?.verified ?? null)}.`,
    detail: { method: callback, email, reason: refusal.reason, ...(email !== null && said !== null && { verified: said.verified }) },
  });
  return response;
}
