// SPDX-License-Identifier: AGPL-3.0-or-later
// The model view's hints shown once (M25.7b, ADR-348 item 11, ADR-359): a tool's hint ("Click a
// face to select it", "Drag to the right…", "Click the model to probe…") is in view until the
// person has done what it says once in this browser. After that it is kept for a screen reader
// only, word for word, so nothing it says is lost to someone who cannot see the model.

import { useCallback, useState } from "react";

/** Where the browser keeps the hints that have done their work. */
export const HINTS_KEY = "clearfea.hints";

function stored(): Set<string> {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(HINTS_KEY) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * The hints seen, and the way to record one: `seen(key)` is true once `learnt(key)` was called
 * for it, here or in an earlier visit.
 */
export function useHints(): { seen: (key: string) => boolean; learnt: (key: string) => void } {
  const [done, setDone] = useState(stored);
  const learnt = useCallback((key: string) => {
    setDone((was) => {
      if (was.has(key)) return was;
      const next = new Set(was).add(key);
      try {
        window.localStorage.setItem(HINTS_KEY, JSON.stringify([...next]));
      } catch {
        // A browser that keeps nothing shows the hint again next time.
      }
      return next;
    });
  }, []);
  return { seen: (key: string) => done.has(key), learnt };
}
