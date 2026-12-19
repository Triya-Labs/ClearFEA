// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for GET /api/capabilities (SPEC 17.15): what this server offers, read once at start and
// kept for the page's life. Shape: packages/spec/schemas/capabilities.schema.json. The places of
// M22 follow it: the sign-in screen, the visitor prompt, the title-bar meter, the load indicator
// and the footer, Publish on a run (M22.5b) and where Feedback's note goes (M22.6a).

import { type Capabilities, validateCapabilities } from "@clearfea/spec";
import { useEffect, useSyncExternalStore } from "react";
import { type ApiResult, apiRequest } from "./request";

let read: Promise<ApiResult<Capabilities>> | null = null;
/** The answer once it has come; null before it, and where the request failed. */
let answered: Capabilities | null = null;
const watchers = new Set<() => void>();

function settle(next: Capabilities | null): void {
  if (answered === next) return;
  answered = next;
  for (const watcher of watchers) watcher();
}

/**
 * What this server offers. The first call asks the API, without sign-in; every later call is
 * answered from that one request, so the page asks once however many places read it. A failed
 * request is kept too: a reload asks again.
 */
export function capabilities(): Promise<ApiResult<Capabilities>> {
  if (read === null) {
    const asked = apiRequest("GET", "/api/capabilities", validateCapabilities);
    read = asked;
    void asked.then((result) => {
      // An answer to a request that was forgotten meanwhile is not this page's.
      if (read === asked) settle(result.kind === "ok" ? result.value : null);
    });
  }
  return read;
}

/**
 * The capabilities as they stand now, without waiting: null until the API has answered, and where
 * it did not. What a capability turns on is off until then, so a place that reads this draws the
 * open default first (M22.5b).
 */
export function capabilitiesNow(): Capabilities | null {
  return answered;
}

function watch(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

/** The same for a component, which asks the API if nothing has yet and is drawn again when the answer comes. */
export function useCapabilities(): Capabilities | null {
  useEffect(() => {
    void capabilities();
  }, []);
  return useSyncExternalStore(watch, capabilitiesNow);
}

/** Forgets what was read, for tests. */
export function forgetCapabilities(): void {
  read = null;
  settle(null);
}
