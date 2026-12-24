// SPDX-License-Identifier: AGPL-3.0-or-later
// The Usage, Profile and Admin pages' addresses (M22.25, ADR-406). Each is drawn over the page it is
// opened on, which stays as it was beneath it, and has an address of its own, so the browser's Back
// goes to that page and a reload opens the same one again. The history entry keeps the address of the
// page beneath; an address typed in, or opened in another tab, has none and lies over the start page.
// Kept apart from pages.ts, as visit/address.ts is, so that the API's plumbing can ask it.

export type Sheet = "usage" | "profile" | "admin";

const SHEET = /^\/app\/(usage|profile|admin)\/?$/;

/** The address of the Usage, Profile or Admin page. */
export function sheetPath(sheet: Sheet): string {
  return `/app/${sheet}`;
}

/** Which of these pages an address names, or null for any other. */
export function sheetOf(pathname: string): Sheet | null {
  return (SHEET.exec(pathname)?.[1] as Sheet | undefined) ?? null;
}

/** What the history entry says of the page beneath, or null. */
function kept(): string | null {
  const state: unknown = window.history.state;
  const over = typeof state === "object" && state !== null && "over" in state ? state.over : null;
  return typeof over === "string" && sheetOf(over) === null ? over : null;
}

/** The address of the page drawn: the one beneath an open sheet, and every other page's own. */
export function pathBeneath(): string {
  return sheetOf(window.location.pathname) === null ? window.location.pathname : (kept() ?? "/app");
}

/**
 * Puts a sheet's address in the address bar. Over a page it is a step forward, so Back returns to the
 * page; from one sheet to another it takes the first one's place, so Back still does.
 */
export function goToSheet(sheet: Sheet): void {
  const now = sheetOf(window.location.pathname);
  if (now === sheet) return;
  if (now === null) window.history.pushState({ over: window.location.pathname }, "", sheetPath(sheet));
  else window.history.replaceState(window.history.state, "", sheetPath(sheet));
}

/**
 * Leaves a sheet for the page beneath: back over the step that opened it, or, for one opened at its
 * address, to the start page in its place.
 */
export function leaveSheet(): void {
  if (sheetOf(window.location.pathname) === null) return;
  if (kept() !== null) window.history.back();
  else window.history.replaceState(null, "", pathBeneath());
}
