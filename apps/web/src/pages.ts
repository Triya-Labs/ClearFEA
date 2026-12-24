// SPDX-License-Identifier: AGPL-3.0-or-later
// Which page a path opens. One origin serves every page and the API (ADR-095): the landing page
// at /, the projects home at /app (M14.3), a project's workbench at /app/p/<id>, its project page
// at /app/p/<id>/page (M19.5b), read-only share links at /share/<token>, an example opened
// read-only at /app/s/<id> (M19.7b), and a verification case's page at /app/verification/<id>
// (M21.6). The documentation is at /app/docs, each chapter under it (M24.29, docs/address.ts). The
// Usage, Profile and Admin pages are at /app/usage, /app/profile and /app/admin (M22.25, sheets.ts).

import { shareTokenOf } from "./api/shareLinks";
import { docsChapterOf } from "./docs/address";
import { type Sheet, sheetOf } from "./sheets";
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
  | { kind: "projectPage"; id: string }
  | { kind: "example"; id: string }
  | { kind: "case"; id: string }
  /** The Usage, Profile or Admin page, over the page `pathBeneath` names. */
  | { kind: "sheet"; sheet: Sheet }
  | { kind: "docs"; chapter: string }
  | { kind: "shared"; token: string }
  | { kind: "landing" }
  | { kind: "missing" };

const PROJECT = /^\/app\/p\/([^/]+)\/?$/;
const PROJECT_PAGE = /^\/app\/p\/([^/]+)\/page\/?$/;
const CASE = /^\/app\/verification\/([^/]+)\/?$/;

/** The workbench of one project. */
export function projectPath(id: string): string {
  return `${WORKBENCH_PATH}/p/${encodeURIComponent(id)}`;
}

/** The project page of one project (SPEC 13.8, M19.5b): what it holds and what happened to it. */
export function projectPagePath(id: string): string {
  return `${projectPath(id)}/page`;
}

/**
 * A verification case's page (SPEC 19.6, M21.6): what it checks, where its reference values come
 * from, ClearFEA's result and the case on finer meshes. <id> is the case's id, such as V-01 or A.
 */
export function casePath(id: string): string {
  return `${WORKBENCH_PATH}/verification/${encodeURIComponent(id)}`;
}

/** The project id a path names, decoded, or null when it cannot be. */
function decoded(id: string): string | null {
  try {
    return decodeURIComponent(id);
  } catch {
    return null;
  }
}

export function pageOf(pathname: string): Page {
  const token = shareTokenOf(pathname);
  if (token !== null) return { kind: "shared", token };
  if (pathname === "/") return { kind: "landing" };
  if (pathname === WORKBENCH_PATH || pathname === `${WORKBENCH_PATH}/`) return { kind: "home" };
  const sheet = sheetOf(pathname);
  if (sheet !== null) return { kind: "sheet", sheet };
  const chapter = docsChapterOf(pathname);
  if (chapter !== null) return { kind: "docs", chapter };
  const example = exampleOf(pathname);
  if (example !== null) return { kind: "example", id: example };
  const verification = CASE.exec(pathname)?.[1];
  if (verification !== undefined) {
    const id = decoded(verification);
    return id === null ? { kind: "missing" } : { kind: "case", id };
  }
  const project = PROJECT.exec(pathname)?.[1];
  if (project !== undefined) {
    const id = decoded(project);
    return id === null ? { kind: "missing" } : { kind: "project", id };
  }
  const projectPage = PROJECT_PAGE.exec(pathname)?.[1];
  if (projectPage !== undefined) {
    const id = decoded(projectPage);
    return id === null ? { kind: "missing" } : { kind: "projectPage", id };
  }
  return { kind: "missing" };
}

/** The pages the workbench's `App` draws (`main.tsx`): the projects home, a project's workbench and
 * page, an example read-only, a verification case's page and the pages over them; the landing page, the documentation, a share
 * link and a missing page are drawn by their own. */
export function drawnByApp(page: Page): boolean {
  return (
    page.kind === "home" ||
    page.kind === "project" ||
    page.kind === "projectPage" ||
    page.kind === "example" ||
    page.kind === "case" ||
    page.kind === "sheet"
  );
}
