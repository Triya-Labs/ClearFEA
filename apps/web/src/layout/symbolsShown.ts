// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether the model view draws the symbols of supports and loads (M22.22, ADR-401): on until the
// person turns them off, and then as they left it in this browser.

import { useCallback, useState } from "react";

/** Where the browser keeps the choice: "off" once turned off, nothing while on. */
export const SYMBOLS_KEY = "clearfea.symbols";

function stored(): boolean {
  try {
    return window.localStorage.getItem(SYMBOLS_KEY) !== "off";
  } catch {
    return true;
  }
}

export function useSymbolsShown(): [shown: boolean, show: (on: boolean) => void] {
  const [shown, setShown] = useState(stored);
  const show = useCallback((on: boolean) => {
    setShown(on);
    try {
      if (on) window.localStorage.removeItem(SYMBOLS_KEY);
      else window.localStorage.setItem(SYMBOLS_KEY, "off");
    } catch {
      // A browser that keeps nothing shows them again next time.
    }
  }, []);
  return [shown, show];
}
