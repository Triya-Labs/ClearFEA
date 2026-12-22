// SPDX-License-Identifier: AGPL-3.0-or-later
// The light or dark theme (UI redesign, ADR-094): kept in this browser only, as a convenience;
// the page works the same when the browser keeps nothing.
//
// Every page opens light until a theme is chosen (SPEC 13.11; M25.11, ADR-392), whatever the
// device asks for: the device's own setting (`prefers-color-scheme`) is not read. A theme the
// user chose is stored, as M19.12a stored it (ADR-203), and stands on every page, the landing
// page and the workbench alike, whichever it is.

import { useCallback, useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

export const THEME_KEY = "clearfea.theme";

/** The theme of every page until the user chooses one. */
export const DEFAULT_THEME: Theme = "light";

/** The theme the user chose in this browser, or null when none is stored (or nothing is kept). */
export function chosenTheme(): Theme | null {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : null;
  } catch {
    return null;
  }
}

/** The theme this browser shows: the user's choice, else the default. */
export function storedTheme(): Theme {
  return chosenTheme() ?? DEFAULT_THEME;
}

/** The theme of this browser and a function to choose another; it sets data-theme on <html>. */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const choose = useCallback((next: Theme) => {
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // A browser that keeps nothing still shows the theme until the page is closed.
    }
  }, []);
  return [theme, choose];
}
