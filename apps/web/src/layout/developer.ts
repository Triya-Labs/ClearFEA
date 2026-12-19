// SPDX-License-Identifier: AGPL-3.0-or-later
// What exists for developers only (M25.8, ADR-348 item 12, ADR-357): the Worker check panel with
// its no-op job is not drawn for a person using a site. A developer asks for it with `?developer`
// at the end of the page's address (for example http://localhost:5173/app?developer). The tab
// remembers it (session storage), so it holds while the app moves between its pages, and a new
// tab opens without it. It shows nothing a signed-in person could not ask the API for: the no-op
// job is theirs.

const KEY = "clearfea.developer";

/** Whether this tab was opened, now or earlier, with `?developer` in the page's address. */
export function developerView(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).has("developer")) {
      window.sessionStorage.setItem(KEY, "1");
      return true;
    }
    return window.sessionStorage.getItem(KEY) === "1";
  } catch {
    // A browser that refuses storage: the address alone decides.
    return new URLSearchParams(window.location.search).has("developer");
  }
}
