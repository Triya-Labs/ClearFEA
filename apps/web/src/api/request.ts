// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared plumbing for calls to the API: JSON in and out, the API's own error text,
// and a distinct outcome for "not signed in" so the app can show the sign-in form. On an
// example's page every request goes through the read-only workbench's reader (M19.7b). A refusal
// keeps the time it gives to try again (`retryAt`, M22.4), which the screens show beside its words.
// "Not signed in" keeps a server's own words for a sign-in it refused, which only the answer of
// `GET /api/session` carries (M22.1b), for the sign-in screen.

import { validateErrorResponse, validateSignedOutResponse, type Validation } from "@clearfea/spec";
import { heldRefusal } from "../session/held";
import { visitorFetch } from "../visit/reader";

export type ApiResult<T> =
  | { kind: "ok"; value: T }
  /** `refusal`: a server's own words for a sign-in it just refused, as the API gave them once (M22.1b). */
  | { kind: "signedOut"; problem: string; refusal?: string }
  /** `changed`: what the request would have replaced is no longer what it started from (HTTP 412, M24.37). */
  | { kind: "error"; problem: string; retryAt?: string; changed?: true };

/**
 * A request the API refused or could not answer, as a screen shows it: the API's own words, never
 * parsed or changed, and when trying again can work (UTC, ISO 8601) where the answer gives a time
 * (SPEC 13.8, 17.14 rule 3; M22.4).
 */
export interface Refusal {
  problem: string;
  retryAt?: string;
}

/** The refusal of a result that is not ok, or null for one that is. */
export function refusalOf(result: ApiResult<unknown>): Refusal | null {
  if (result.kind === "ok") return null;
  return result.kind === "error" && result.retryAt !== undefined
    ? { problem: result.problem, retryAt: result.retryAt }
    : { problem: result.problem };
}

// On the live site there is nothing for the user to start (M10.3); locally the API is `pnpm dev`.
const unreachable = import.meta.env.DEV
  ? "The API did not answer. Start it with `pnpm --filter @clearfea/api dev` and try again."
  : "ClearFEA's server did not answer. Check your internet connection and try again in a minute.";

/**
 * The live site is behind Cloudflare Access (ADR-111). Once its sign-in expires, Access answers
 * every request with a redirect to its own sign-in page. The API never redirects, so requests do
 * not follow redirects, and one that comes back is that expired sign-in.
 */
export const accessExpired =
  "Your Cloudflare Access sign-in for this site has expired. Reload the page to sign in again; your work is saved.";

export function isAccessRedirect(response: Response): boolean {
  return response.type === "opaqueredirect";
}

/**
 * The result of an answer that is not ok: the API's own words, or ours where it gave none, and the
 * time it gives to try again (M22.4), kept only where it is a time a date can be made of.
 */
function failure(
  response: Response,
  json: unknown,
): Exclude<ApiResult<never>, { kind: "ok" }> {
  const error = validateErrorResponse(json);
  const problem = error.ok ? error.value.error : `${unreachable} (HTTP ${response.status})`;
  if (response.status === 401) {
    const signedOut = validateSignedOutResponse(json);
    const refusal = signedOut.ok ? signedOut.value.refusal : undefined;
    return refusal === undefined ? { kind: "signedOut", problem } : { kind: "signedOut", problem, refusal };
  }
  if (response.status === 412) return { kind: "error", problem, changed: true };
  const retryAt = error.ok ? error.value.retryAt : undefined;
  return retryAt !== undefined && Number.isFinite(Date.parse(retryAt)) ? { kind: "error", problem, retryAt } : { kind: "error", problem };
}

export function apiRequest<T>(
  method: string,
  path: string,
  validate: ((value: unknown) => Validation<T>) | null,
  body?: unknown,
  options?: { keepalive?: boolean; headers?: Record<string, string> },
): Promise<ApiResult<T>> {
  return send(path, validate, {
    method,
    ...options,
    headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...options?.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * A request to a route of the site's own that is no part of a person's work (Feedback's note,
 * M22.6a): sent as it is, so neither the hold on an account held to reading (M22.2) nor an
 * example's read-only page (M19.7b), which both answer a write in the page, stops it. Whom the
 * route answers is the site's to say. It sends to a path under `/api/x/` and to no other.
 */
export function siteRequest<T>(method: string, path: string, validate: ((value: unknown) => Validation<T>) | null, body: unknown): Promise<ApiResult<T>> {
  // Only a server's own routes: a request to one of this repository's never goes round the two.
  if (!path.startsWith("/api/x/")) return Promise.resolve({ kind: "error", problem: `${path} is not a route of this site's own.` });
  return send(path, validate, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, true);
}

/** Sends a file as the raw request body, as the upload routes expect. */
export function apiUpload<T>(
  path: string,
  validate: (value: unknown) => Validation<T>,
  file: Blob,
  method = "POST",
): Promise<ApiResult<T>> {
  return send(path, validate, {
    method,
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
}

async function send<T>(
  path: string,
  validate: ((value: unknown) => Validation<T>) | null,
  init: RequestInit,
  /** Whether it goes as it is (`siteRequest`). */
  asItIs = false,
): Promise<ApiResult<T>> {
  // An account held to reading (M22.2): what is not a read, and not the account's own, is answered
  // here with the reason its controls are greyed with, and never sent.
  const held = asItIs ? null : heldRefusal(init.method ?? "GET", path);
  if (held !== null) return { kind: "error", problem: held };
  let response: Response;
  try {
    response = await (asItIs ? fetch : visitorFetch)(path, { ...init, credentials: "same-origin", redirect: "manual" });
  } catch {
    return { kind: "error", problem: unreachable };
  }
  if (isAccessRedirect(response)) return { kind: "error", problem: accessExpired };
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) return failure(response, json);
  if (validate === null) return { kind: "ok", value: undefined as T };
  const checked = validate(json);
  if (!checked.ok) {
    return {
      kind: "error",
      problem: `The API answered in an unexpected shape: ${checked.errors.join(" ")}`,
    };
  }
  return { kind: "ok", value: checked.value };
}

/** Fetches a binary file, such as a display mesh. Errors come back as the API's JSON text. */
export async function apiBinary(path: string): Promise<ApiResult<ArrayBuffer>> {
  let response: Response;
  try {
    response = await visitorFetch(path, { credentials: "same-origin", redirect: "manual" });
  } catch {
    return { kind: "error", problem: unreachable };
  }
  if (isAccessRedirect(response)) return { kind: "error", problem: accessExpired };
  if (!response.ok) return failure(response, await response.json().catch(() => undefined));
  return { kind: "ok", value: await response.arrayBuffer() };
}

/** A file the API sends as an attachment, with the name it gives in Content-Disposition. */
export interface Download {
  blob: Blob;
  name: string;
}

/** The file name of a Content-Disposition header, or the fallback. */
export function attachmentName(header: string | null, fallback: string): string {
  const match = header === null ? null : /filename="([^"]+)"/.exec(header);
  return match?.[1] ?? fallback;
}

/** Fetches a file to save, such as the admin's exports (M13.4). Errors come back as the API's JSON text. */
export async function apiDownload(path: string, fallbackName: string): Promise<ApiResult<Download>> {
  let response: Response;
  try {
    response = await visitorFetch(path, { credentials: "same-origin", redirect: "manual" });
  } catch {
    return { kind: "error", problem: unreachable };
  }
  if (isAccessRedirect(response)) return { kind: "error", problem: accessExpired };
  if (!response.ok) return failure(response, await response.json().catch(() => undefined));
  const name = attachmentName(response.headers.get("Content-Disposition"), fallbackName);
  return { kind: "ok", value: { blob: await response.blob(), name } };
}
