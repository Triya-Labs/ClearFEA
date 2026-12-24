// SPDX-License-Identifier: AGPL-3.0-or-later
// The address of an example opened read-only (SPEC 13.4, visitor mode, M19.7b): /app/s/<id>,
// where <id> is the example's id in the server's catalogue (`GET /api/examples`). Kept apart
// from pages.ts so that the API's plumbing can ask which example the page shows without
// importing the pages.

import { pathBeneath } from "../sheets";

const EXAMPLE = /^\/app\/s\/([^/]+)\/?$/;

/** The address of one example in the read-only workbench. */
export function examplePath(id: string): string {
  return `/app/s/${encodeURIComponent(id)}`;
}

/**
 * The route that copies an example into the signed-in user's projects (M19.7c, ADR-184): the one
 * write the read-only workbench sends, and only for the example it shows.
 */
export function exampleCopyPath(id: string): string {
  return `/api/projects/examples/${encodeURIComponent(id)}/copy`;
}

/** The example an address names, or null when it names none (or cannot be decoded). */
export function exampleOf(pathname: string): string | null {
  const id = EXAMPLE.exec(pathname)?.[1];
  if (id === undefined) return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return null;
  }
}

/** The example the page shows now, beneath the Usage or Profile page too, or null on every other page. */
export function visitedExample(): string | null {
  return typeof window === "undefined" ? null : exampleOf(pathBeneath());
}
