// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for /api/session (ADR-022) and the start of sign-in with Google (M10.3, ADR-097) or
// GitHub (M19.8, ADR-192), with a server's bot-check token where it asks for one (M22.1b).
// Shapes: packages/spec/schemas/session.schema.json.

import { type SessionUser, validateSessionResponse } from "@clearfea/spec";
import { WORKBENCH_PATH } from "../pages";
import { examplePath, visitedExample } from "../visit/address";
import { type ApiResult, apiRequest } from "./request";

/**
 * Who is signed in. Signed out, the answer may carry a server's own words for a sign-in it has
 * just refused (`refusal`, M22.1b, ADR-323 reading 3), which the API gives once.
 */
export async function fetchSession(): Promise<ApiResult<SessionUser>> {
  const result = await apiRequest("GET", "/api/session", validateSessionResponse);
  return result.kind === "ok" ? { kind: "ok", value: result.value.user } : result;
}

export async function signIn(login: string, password: string): Promise<ApiResult<SessionUser>> {
  const result = await apiRequest("POST", "/api/session", validateSessionResponse, {
    login,
    password,
  });
  return result.kind === "ok" ? { kind: "ok", value: result.value.user } : result;
}

export function signOut(): Promise<ApiResult<undefined>> {
  return apiRequest<undefined>("DELETE", "/api/session", null);
}

/** The providers the sign-in screen has a button for (SPEC 17.15 `signIn.providers`, M19.8). */
export type SignInProvider = "google" | "github";

/** Each provider's name as people read it, and where its sign-in page is. */
export const SIGN_IN_PROVIDERS: Record<SignInProvider, { name: string; start: string }> = {
  google: { name: "Google", start: "https://accounts.google.com/" },
  github: { name: "GitHub", start: "https://github.com/login/oauth/authorize" },
};

/** The provider an error address names (`?via=`), or null for an address without one. */
export function providerOfAddress(value: string | null): SignInProvider | null {
  return value === "google" || value === "github" ? value : null;
}

/**
 * The header the token of a server's bot-check goes in, with the request that starts a sign-in
 * (SPEC 17.15 `signIn.challenge`); the API keeps it for the provider's return (M22.1b).
 */
export const CHALLENGE_HEADER = "X-ClearFEA-Challenge";

/**
 * Starts sign-in with a provider: the API answers with the provider's address, and the browser
 * goes there. The provider sends it back to the workbench, signed in, or with `?error=<code>`
 * when refused; the error address also names the provider (`?via=`), so the screen can say
 * which account was refused. From an example opened read-only (M19.7b) it comes back to that
 * example, whichever provider signed in. `challengeToken` is the token of the server's
 * bot-check, where it asks for one (M22.1b), sent as it came.
 */
export async function startProviderSignIn(provider: SignInProvider, challengeToken?: string): Promise<ApiResult<undefined>> {
  const example = visitedExample();
  const back = example === null ? WORKBENCH_PATH : examplePath(example);
  let response: Response;
  try {
    response = await fetch("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(challengeToken !== undefined && { [CHALLENGE_HEADER]: challengeToken }) },
      credentials: "same-origin",
      body: JSON.stringify({ provider, callbackURL: back, errorCallbackURL: `${WORKBENCH_PATH}?via=${provider}` }),
    });
  } catch {
    return { kind: "error", problem: "ClearFEA's server did not answer. Check your internet connection and try again in a minute." };
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) return { kind: "error", problem: providerStartRefused(response.status, text, provider) };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const start = validateProviderStart(body, provider);
  if (!start.ok) return { kind: "error", problem: `The sign-in answer was not understood: ${start.errors.join(" ")}` };
  window.location.assign(start.value.url);
  return { kind: "ok", value: undefined };
}

/**
 * Why the start of a provider's sign-in was refused, from the answer's status and text. Better
 * Auth answers JSON with a code, for example when the browser did not say which site the request
 * came from; anything else (such as Cloudflare's "error code: 1010") is shown as it came,
 * shortened, so the person can pass it on.
 */
export function providerStartRefused(status: number, text: string, provider: SignInProvider = "google"): string {
  let code = "";
  let message = "";
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: an HTML or plain-text page, shown as text.
  }
  if (typeof parsed === "object" && parsed !== null) {
    const fields = parsed as { code?: unknown; message?: unknown; error?: unknown };
    code = typeof fields.code === "string" ? fields.code : "";
    message = typeof fields.message === "string" ? fields.message : typeof fields.error === "string" ? fields.error : "";
  } else {
    message = String(parsed).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  }
  if (code === "MISSING_OR_NULL_ORIGIN" || code === "INVALID_ORIGIN") {
    return `Your browser did not say that this sign-in came from ${window.location.origin}, so it was refused (HTTP ${status}, ${code}). Open ${window.location.origin}/app by typing it in the address bar, or try a private window with extensions turned off.`;
  }
  const detail = [code, message].filter((part) => part !== "").join(": ");
  return `${SIGN_IN_PROVIDERS[provider].name} sign-in could not start: the server answered HTTP ${status}${detail ? ` (${detail})` : ""}. Try again in a minute; if it keeps happening, send this message to whoever runs this server.`;
}

/** Better Auth's own answer, not a ClearFEA shape: only the address to go to is read, and it must be the provider's. */
function validateProviderStart(value: unknown, provider: SignInProvider) {
  const url = (value as { url?: unknown } | null)?.url;
  const { name, start } = SIGN_IN_PROVIDERS[provider];
  return typeof url === "string" && url.startsWith(start)
    ? { ok: true as const, value: { url } }
    : { ok: false as const, errors: [`The answer has no ${name} sign-in address.`] };
}

/**
 * What a refused or failed sign-in means, from the `error` code the provider or the API put in
 * the address, and the provider the address names (Google when it names none, as before M19.8).
 * `NOT_INVITED` is the open default's refusal, the allowlist's (SPEC 14.1): the address is not on
 * this server's list (ADR-323 reading 1). `SIGN_IN_REFUSED` is a server's own rule (SPEC 17.14
 * rule 3): its own words where the API carried them (`refusal`, M22.1b, ADR-323 reading 3), as
 * they came, else this repository's. Words in the address are never shown: a link anyone made can
 * bring up only this repository's text for its code.
 */
export function providerErrorMessage(code: string, provider: SignInProvider | null = null, refusal?: string): string {
  const name = SIGN_IN_PROVIDERS[provider ?? "google"].name;
  switch (code) {
    case "SIGN_IN_REFUSED":
      return refusal !== undefined && refusal.trim() !== ""
        ? refusal
        : `This server did not let this ${name} account sign in. Try again; if it happens again, ask whoever runs this server why, or sign in with another account.`;
    case "NOT_INVITED":
      return provider === "github"
        ? "This GitHub account's address is not on this server's list of people who may sign in. Only the account's primary email address counts, and GitHub must have verified it. Ask whoever runs this server to add that exact address, or sign in with an account whose address is on the list."
        : `This ${name} account's address is not on this server's list of people who may sign in. Ask whoever runs this server to add that exact address, or sign in with an account whose address is on the list.`;
    case "access_denied":
      return `${name} sign-in was cancelled. Sign in again when you are ready.`;
    case "account_not_linked":
      return `This address already has a ClearFEA account through another sign-in provider, and the two are joined only when both have verified the address, which ${name} or the first provider has not. Sign in the way you did before, or verify the address with ${name} and try again.`;
    case "email_not_found":
      return `${name} did not give ClearFEA an email address for this account. Add and verify a primary email address with ${name}, then sign in again.`;
    default: {
      // The code comes from the address bar, so only a plain code is repeated back.
      const shown = /^[A-Za-z0-9_]{1,40}$/.test(code) ? ` (${code})` : "";
      return `${name} sign-in did not finish${shown}. Try again; if it keeps happening, tell whoever runs this server.`;
    }
  }
}
