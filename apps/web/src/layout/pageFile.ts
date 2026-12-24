// SPDX-License-Identifier: AGPL-3.0-or-later
// A page whose code is a file of its own, read when the page is opened (M22.25, ADR-406). Every
// version of the app names its files anew, so a page of the version before asks for a file that is
// no longer there once a new version is live. Reloading the page then puts it right, so the error
// screen does that by itself, once: a file that is still missing after it is for the person to see.

/** The file a page needs did not load. */
export class PageFileMissing extends Error {
  constructor(
    /** Which page's file. */
    readonly page: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "PageFileMissing";
  }
}

const reloadedFor = (page: string) => `clearfea.reloaded.${page}`;

/** Reads the file of a page; one that does not load is a PageFileMissing. */
export async function pageFile<T>(page: string, read: () => Promise<T>): Promise<T> {
  let file: T;
  try {
    file = await read();
  } catch (cause) {
    throw new PageFileMissing(page, cause);
  }
  try {
    window.sessionStorage.removeItem(reloadedFor(page));
  } catch {
    // A browser that refuses storage has nothing to forget.
  }
  return file;
}

/**
 * Whether to reload the page by itself for this missing file, noted in the tab so that it is done once
 * until the file loads. Never without a connection, where the browser's own page would take this
 * one's place, nor where the browser keeps no note.
 */
export function reloadsFor(missing: PageFileMissing): boolean {
  if (navigator.onLine === false) return false;
  try {
    if (window.sessionStorage.getItem(reloadedFor(missing.page)) !== null) return false;
    window.sessionStorage.setItem(reloadedFor(missing.page), "1");
    return true;
  } catch {
    return false;
  }
}
