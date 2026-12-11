// SPDX-License-Identifier: AGPL-3.0-or-later
// The light or dark theme (UI redesign, ADR-094): kept in this browser only, as a convenience;
// the page works the same when the browser keeps nothing.
//
// The workbench is dark by default (SPEC 13.11; M19.12a, ADR-203). A theme already stored in a
// browser stands, whichever it is. The theme is stored only when the user chooses one, so a
// browser that has never chosen follows the default of the page it opens: dark in the workbench,
// light on the landing page, which is not the workbench.

import { useCallback, useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

export const THEME_KEY = "clearfea.theme";

/** The workbench's theme until the user chooses one (SPEC 13.11). */
export const DEFAULT_THEME: Theme = "dark";

/** The theme stored in this browser, or the default when none is (or the browser keeps nothing). */
export function storedTheme(fallback: Theme = DEFAULT_THEME): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : fallback;
  } catch {
    return fallback;
  }
}

/**
 * The theme of this browser and a function to choose another; it sets data-theme on <html>. A
 * page outside the workbench names its own default.
 */
export function useTheme(fallback: Theme = DEFAULT_THEME): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => storedTheme(fallback));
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
