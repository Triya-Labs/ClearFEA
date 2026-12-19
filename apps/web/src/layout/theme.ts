// SPDX-License-Identifier: AGPL-3.0-or-later
// The light or dark theme (UI redesign, ADR-094): kept in this browser only, as a convenience;
// the page works the same when the browser keeps nothing.
//
// The theme follows the device (SPEC 13.11; M25.2, ADR-348 item 9): a browser that has stored no
// theme shows the one its device asks for (`prefers-color-scheme`) and follows a change of it,
// in the workbench and on the landing page alike. A theme the user chose is stored, as M19.12a
// stored it (ADR-203), and stands, whichever it is and whatever the device asks for. Where a
// browser cannot say what its device asks for, the page's own default shows: dark in the
// workbench, light on the landing page.

import { useCallback, useEffect, useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

export const THEME_KEY = "clearfea.theme";

/** The workbench's theme where neither the user nor the device says one. */
export const DEFAULT_THEME: Theme = "dark";

/** What a device that asks for the dark theme matches. */
const DEVICE_DARK = "(prefers-color-scheme: dark)";

/** The theme the user chose in this browser, or null when none is stored (or nothing is kept). */
export function chosenTheme(): Theme | null {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : null;
  } catch {
    return null;
  }
}

/** The device's own list of what it asks for, or null in a browser that has none. */
function deviceQuery(): MediaQueryList | null {
  try {
    return typeof window.matchMedia === "function" ? window.matchMedia(DEVICE_DARK) : null;
  } catch {
    return null;
  }
}

/** The theme the device asks for, or null where the browser cannot say. */
export function deviceTheme(): Theme | null {
  const query = deviceQuery();
  // A browser that knows the question answers it for "dark" or for "light"; one that does not
  // know it matches neither, and says nothing.
  if (query === null || query.media === "not all") return null;
  return query.matches ? "dark" : "light";
}

/** The theme this browser shows: the user's choice, else the device's, else the fallback. */
export function storedTheme(fallback: Theme = DEFAULT_THEME): Theme {
  return chosenTheme() ?? deviceTheme() ?? fallback;
}

/**
 * The theme of this browser and a function to choose another; it sets data-theme on <html>.
 * Until the user chooses, the theme is the device's and changes when the device's does. A page
 * outside the workbench names its own default for a browser that cannot say what its device asks.
 */
export function useTheme(fallback: Theme = DEFAULT_THEME): [Theme, (next: Theme) => void] {
  const [chosen, setChosen] = useState<Theme | null>(chosenTheme);
  const [device, setDevice] = useState<Theme | null>(deviceTheme);
  const theme = chosen ?? device ?? fallback;
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    // A stored choice stands: the device is no longer listened to.
    if (chosen !== null) return;
    const query = deviceQuery();
    if (query === null) return;
    const follow = () => setDevice(deviceTheme());
    // The device may have changed between the first read and this effect.
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [chosen]);
  const choose = useCallback((next: Theme) => {
    setChosen(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // A browser that keeps nothing still shows the theme until the page is closed.
    }
  }, []);
  return [theme, choose];
}
