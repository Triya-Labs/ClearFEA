// SPDX-License-Identifier: AGPL-3.0-or-later
// What the API keeps across the provider's redirect (M22.1b, ADR-323 readings 2 and 3, ADR-336).
// A sign-in through a provider leaves the site and comes back by a navigation the page did not
// make, which carries nothing the page added. Two things must cross it, and each is kept in a
// short-lived cookie of the API's own: HttpOnly, so no script of the page can read it; sent back
// only to the one path that reads it; signed with the sign-in module's secret and carrying its own
// end, so the API takes only what it wrote and only for ten minutes; and cleared by the answer
// that reads it. Neither ever travels through the address or the provider.
//
// - The bot-check's token (SPEC 17.15 `signIn.challenge`): sent by the sign-in screen with the
//   request that starts the sign-in, in the header `X-ClearFEA-Challenge`, kept for the provider's
//   callback and bound to that sign-in's `state`, which the sign-in module takes once; the
//   callback hands it to `checkSignUp` as `RequestMeta.challengeToken` when it makes an account.
// - A server's own words for a sign-in it refused (SPEC 17.14 rule 3): kept by the callback that
//   refused it, read once by the signed-out session's answer (`GET /api/session`), which is how
//   they reach the sign-in screen. Words in the address are never shown.

/** How long either is kept, in seconds: ten minutes, as long as the sign-in module keeps a sign-in's state. */
export const KEPT_SECONDS = 600;

/** The cookie of the bot-check's token, sent back only to the providers' callbacks. */
export const CHALLENGE_COOKIE = "clearfea.challenge";
export const CHALLENGE_PATH = "/api/auth/callback";

/** The cookie of a server's refusal words, sent back only to the session routes. */
export const REFUSAL_COOKIE = "clearfea.refusal";
export const REFUSAL_PATH = "/api/session";

/**
 * The longest token taken, in characters: the widely used bot-checks give tokens of up to 2,048.
 * A token is visible ASCII; anything else is not a token.
 */
export const MAX_TOKEN_LENGTH = 2048;
const TOKEN = /^[\x21-\x7e]+$/;

/**
 * The longest refusal carried, in bytes of UTF-8, so that the cookie stays well inside the 4 KiB
 * a browser keeps. Longer words are not carried: the screen then shows this repository's text for
 * the refusal's code, and the log says why.
 */
export const MAX_REFUSAL_BYTES = 2000;

/** The words the start of a sign-in is refused with when its token is not one. */
export const CHALLENGE_NOT_TAKEN = `The sign-in check's answer was not understood: a token is at most ${MAX_TOKEN_LENGTH} visible characters. Reload the page and sign in again.`;

const VERSION = "v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * The key of the seals: derived from the sign-in module's secret for this use alone, so that no
 * value the sign-in module signs with that secret (its own cookies) is ever a seal here, nor the
 * reverse, whatever either holds.
 */
async function sealKey(secret: string): Promise<CryptoKey> {
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const root = await crypto.subtle.importKey("raw", encoder.encode(secret), hmac, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", root, encoder.encode("clearfea kept cookies v1"));
  return crypto.subtle.importKey("raw", derived, hmac, false, ["sign"]);
}

async function sign(secret: string, message: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await sealKey(secret), encoder.encode(message))));
}

/**
 * A value only this API can have written: `v1.<end, Unix seconds>.<each field, base64url>.<HMAC>`,
 * the HMAC taken over the purpose too, so a value kept for one purpose is never read for another.
 */
export async function seal(secret: string, purpose: string, expiresAt: number, fields: string[]): Promise<string> {
  const body = [VERSION, String(expiresAt), ...fields.map((field) => base64url(encoder.encode(field)))].join(".");
  return `${body}.${await sign(secret, `${purpose}.${body}`)}`;
}

/** The fields of a sealed value, or null for one that is malformed, forged, of another purpose or past its end. */
export async function unseal(secret: string, purpose: string, value: string, count: number, now: number): Promise<string[] | null> {
  const parts = value.split(".");
  if (parts.length !== count + 3 || parts[0] !== VERSION) return null;
  const signature = parts.pop() as string;
  const wanted = encoder.encode(await sign(secret, `${purpose}.${parts.join(".")}`));
  const given = encoder.encode(signature);
  if (given.byteLength !== wanted.byteLength || !crypto.subtle.timingSafeEqual(given, wanted)) return null;
  const expiresAt = Number(parts[1]);
  if (!Number.isInteger(expiresAt) || expiresAt <= now) return null;
  const fields: string[] = [];
  for (const part of parts.slice(2)) {
    const bytes = fromBase64url(part);
    if (bytes === null) return null;
    try {
      fields.push(decoder.decode(bytes));
    } catch {
      return null;
    }
  }
  return fields;
}

/** Seconds since the epoch, as the cookies' ends are written. */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** One cookie of the API's own, as a `Set-Cookie` value; an empty value with no age clears it. */
function cookie(name: string, value: string, path: string, maxAge: number, secure: boolean): string {
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Whether a request reached the API over HTTPS, where its cookies are Secure (as `startSession` sets them). */
export function overHttps(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

/** The value of a cookie the request carries, or null. */
export function cookieOf(request: Request, name: string): string | null {
  for (const pair of (request.headers.get("Cookie") ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return null;
}

/** The token a start of a sign-in carries: absent, one to keep, or one that is not a token. */
export function challengeOf(header: string | null): { kind: "none" } | { kind: "token"; token: string } | { kind: "refused" } {
  const token = header?.trim() ?? "";
  if (token === "") return { kind: "none" };
  return token.length <= MAX_TOKEN_LENGTH && TOKEN.test(token) ? { kind: "token", token } : { kind: "refused" };
}

/**
 * The `Set-Cookie` of a start of a sign-in: the token kept for the callback of this sign-in alone
 * (`state`, which the provider sends back), or, with no token, any token kept before cleared, so
 * that a token never serves a sign-in it was not sent with.
 */
export async function keepChallenge(secret: string, state: string | null, token: string | null, secure: boolean, now = nowSeconds()): Promise<string> {
  if (token === null || state === null || state === "") return cookie(CHALLENGE_COOKIE, "", CHALLENGE_PATH, 0, secure);
  const value = await seal(secret, "challenge", now + KEPT_SECONDS, [state, token]);
  return cookie(CHALLENGE_COOKIE, value, CHALLENGE_PATH, KEPT_SECONDS, secure);
}

/**
 * What a provider's callback does with the kept token: `token` is the one kept for the sign-in it
 * ends, or null (none was kept, it was kept for another sign-in, it is past its end, or it is not
 * the API's own); `forget` says whether its answer clears the cookie. A token kept, in time, for
 * another sign-in (another `state`) is left for that sign-in's own callback, so that a callback
 * of an earlier sign-in, or a link to any callback, cannot take a sign-in's token away from it.
 */
export async function takeChallenge(secret: string, request: Request, now = nowSeconds()): Promise<{ token: string | null; forget: boolean }> {
  const value = cookieOf(request, CHALLENGE_COOKIE);
  if (value === null || value === "") return { token: null, forget: true };
  const fields = await unseal(secret, "challenge", value, 2, now);
  if (fields === null) return { token: null, forget: true };
  if (fields[0] !== new URL(request.url).searchParams.get("state")) return { token: null, forget: false };
  return { token: fields[1] ?? null, forget: true };
}

/** The `Set-Cookie` that clears the kept token: the callback of its own sign-in sends it, whatever its outcome. */
export function forgetChallenge(secure: boolean): string {
  return cookie(CHALLENGE_COOKIE, "", CHALLENGE_PATH, 0, secure);
}

/**
 * The `Set-Cookie` that keeps a server's refusal words for the signed-out session's answer, or
 * null when they are too long to carry.
 */
export async function keepRefusal(secret: string, words: string, secure: boolean, now = nowSeconds()): Promise<string | null> {
  if (encoder.encode(words).byteLength > MAX_REFUSAL_BYTES) return null;
  const value = await seal(secret, "refusal", now + KEPT_SECONDS, [words]);
  return cookie(REFUSAL_COOKIE, value, REFUSAL_PATH, KEPT_SECONDS, secure);
}

/** The refusal words a request carries, or null: none, not the API's own, or past their end. */
export async function takeRefusal(secret: string, request: Request, now = nowSeconds()): Promise<string | null> {
  const value = cookieOf(request, REFUSAL_COOKIE);
  if (value === null || value === "") return null;
  const fields = await unseal(secret, "refusal", value, 1, now);
  return fields?.[0] ?? null;
}

/** The `Set-Cookie` that clears kept refusal words, once read. */
export function forgetRefusal(secure: boolean): string {
  return cookie(REFUSAL_COOKIE, "", REFUSAL_PATH, 0, secure);
}
