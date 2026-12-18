// SPDX-License-Identifier: AGPL-3.0-or-later
// A server's bot-check on the sign-in screen (SPEC 17.15 `signIn.challenge`, M22.1b, ADR-323
// reading 2, ADR-336). Where the server's capabilities name one, the sign-in screen, and no other
// page, loads the script at `widget` once and hands it an empty element to draw its check in. The
// provider buttons wait for the token the check gives, and the screen sends it with the request
// that starts the sign-in; the API keeps it for the provider's return.
//
// The contract between the screen and the script, which names no maker of a check (a server's
// script adapts its own):
//
// 1. The script, once run, sets `window.clearfeaChallenge` to a function.
// 2. The screen calls it once each time it shows the buttons, as
//    `clearfeaChallenge(element, siteKey, answer)`: `element` is an empty element in the screen
//    where the check is drawn, `siteKey` the capabilities' `siteKey`, as it came.
// 3. The script calls `answer(token)` with each token its check gives, a string as the API takes
//    it (at most 2,048 visible ASCII characters), and `answer(null)` when the last one expired or
//    the check could not be done. The buttons can be pressed only while the screen holds a token.
// 4. It may return a function, which the screen calls when it stops showing the check.
//
// A script that does not load, or does not set the function, leaves the buttons waiting and the
// screen says so. Nothing else of the page is given to the script.

import type { Capabilities } from "@clearfea/spec";
import { type RefObject, useEffect, useState } from "react";

/** What the capabilities name: the script's address and the key it is given, or null for no check. */
export type Challenge = Capabilities["signIn"]["challenge"];

/** The function a check's script provides (the contract above, item 1). */
export type ChallengeWidget = (element: HTMLElement, siteKey: string, answer: (token: string | null) => void) => (() => void) | undefined;

declare global {
  interface Window {
    clearfeaChallenge?: ChallengeWidget;
  }
}

/** Where the screen's check stands: none asked for, waiting for a token, holding one, or not loaded. */
export type ChallengeState = { kind: "none" } | { kind: "waiting" } | { kind: "token"; token: string } | { kind: "unavailable" };

/** The screen's words while the buttons wait for the check. */
export const CHALLENGE_WAITING = "The buttons wait for the check above.";

/** The screen's words when the check could not be loaded. */
export const CHALLENGE_UNAVAILABLE =
  "The check this server asks for before a sign-in did not load, so the buttons wait. Reload the page; if it happens again, tell whoever runs this server.";

/** The script loaded for each address, once a page. */
const loaded = new Map<string, Promise<ChallengeWidget | null>>();

/**
 * The address of the check's script, or null for one the screen will not load: only a web
 * address (https, or http on a server reached over http) or a path of this site.
 */
export function widgetAddress(widget: string): string | null {
  let url: URL;
  try {
    url = new URL(widget, window.location.href);
  } catch {
    return null;
  }
  if (url.protocol === "https:") return url.href;
  if (url.protocol === "http:" && window.location.protocol === "http:") return url.href;
  return null;
}

/** Loads the check's script, once a page, and answers its function, or null when it does not load or sets none. */
export function loadChallenge(widget: string): Promise<ChallengeWidget | null> {
  const address = widgetAddress(widget);
  if (address === null) return Promise.resolve(null);
  const ready = () => (typeof window.clearfeaChallenge === "function" ? window.clearfeaChallenge : null);
  let promise = loaded.get(address);
  if (promise === undefined) {
    promise = new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = address;
      script.async = true;
      script.addEventListener("load", () => resolve(ready()));
      script.addEventListener("error", () => resolve(null));
      document.head.append(script);
    });
    loaded.set(address, promise);
  }
  return promise;
}

/** Forgets the scripts loaded, for tests. */
export function forgetChallenges(): void {
  loaded.clear();
}

/** A token as the API takes it (session/kept.ts): at most 2,048 visible ASCII characters. */
function isToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 2048 && /^[\x21-\x7e]+$/.test(value);
}

/**
 * The check of the sign-in screen: with `challenge` null, none ("none", the open default);
 * otherwise its script is loaded and drawn in `element` once it is in the page, and the state
 * follows the tokens it gives.
 */
export function useChallenge(challenge: Challenge | undefined, element: RefObject<HTMLElement | null>): ChallengeState {
  const widget = challenge?.widget;
  const siteKey = challenge?.siteKey;
  const [state, setState] = useState<ChallengeState>(widget === undefined ? { kind: "none" } : { kind: "waiting" });
  useEffect(() => {
    if (widget === undefined || siteKey === undefined) {
      setState({ kind: "none" });
      return;
    }
    let current = true;
    let stop: (() => void) | undefined;
    setState({ kind: "waiting" });
    loadChallenge(widget).then((draw) => {
      const place = element.current;
      if (!current) return;
      if (draw === null || place === null) {
        setState({ kind: "unavailable" });
        return;
      }
      try {
        const answered = draw(place, siteKey, (token) => {
          if (current) setState(isToken(token) ? { kind: "token", token } : { kind: "waiting" });
        });
        stop = typeof answered === "function" ? answered : undefined;
      } catch {
        setState({ kind: "unavailable" });
      }
    });
    return () => {
      current = false;
      try {
        stop?.();
      } catch {
        // The script's own clean-up; nothing of the screen depends on it.
      }
    };
  }, [widget, siteKey, element]);
  // A check named since the last render (the capabilities have just answered) waits from that
  // render on: the state above catches up only after the page is drawn, and the buttons must not
  // be pressable for that frame.
  if (widget !== undefined && siteKey !== undefined && state.kind === "none") return { kind: "waiting" };
  return state;
}
