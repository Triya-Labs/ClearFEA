// SPDX-License-Identifier: AGPL-3.0-or-later
// Which page a path opens. One origin serves every page and the API (ADR-095): the landing page
// at /, the projects home at /app (M14.3), a project's workbench at /app/p/<id> and read-only
// share links at /share/<token>, and an example opened read-only at /app/s/<id> (M19.7b).

import { shareTokenOf } from "./api/shareLinks";
import { exampleOf } from "./visit/address";

export const WORKBENCH_PATH = "/app";

/**
 * The query that opens /app on the sign-in form (M19.6b, ADR-195): where the server serves its
 * examples to visitors, /app shows a visitor the Examples and Verification tabs, so a link that
 * means "sign in" (the landing page's) asks for the form itself.
 */
export const SIGN_IN_QUERY = "sign-in";
export const SIGN_IN_PATH = `${WORKBENCH_PATH}?${SIGN_IN_QUERY}`;

export type Page =
  | { kind: "home" }
  | { kind: "project"; id: string }
  | { kind: "example"; id: string }
  | { kind: "shared"; token: string }
  | { kind: "landing" }
  | { kind: "missing" };

const PROJECT = /^\/app\/p\/([^/]+)\/?$/;

/** The workbench of one project. */
export function projectPath(id: string): string {
  return `${WORKBENCH_PATH}/p/${encodeURIComponent(id)}`;
}

export function pageOf(pathname: string): Page {
  const token = shareTokenOf(pathname);
  if (token !== null) return { kind: "shared", token };
  if (pathname === "/") return { kind: "landing" };
  if (pathname === WORKBENCH_PATH || pathname === `${WORKBENCH_PATH}/`) return { kind: "home" };
  const example = exampleOf(pathname);
  if (example !== null) return { kind: "example", id: example };
  const project = PROJECT.exec(pathname)?.[1];
  if (project !== undefined) {
    try {
      return { kind: "project", id: decodeURIComponent(project) };
    } catch {
      return { kind: "missing" };
    }
  }
  return { kind: "missing" };
}
