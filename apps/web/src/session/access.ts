// SPDX-License-Identifier: AGPL-3.0-or-later
// Words by who may get an account (SPEC 17.15 `access`, M22.1a, ADR-323 reading 1). The sign-in
// screen, the visitor prompt (13.4 item 2), a case's page, a visitor's start page and the landing
// page say what the server's `access` means, all from here:
//
// - `allowlist`, the open default (14.1): only the addresses the server's operator added may sign
//   in, so the screen asks for the account whose address is on the list, and the prompt says
//   "Sign in to copy and run this model", as before;
// - `waitlist`: people are let in from a waiting list, so the buttons ask for access and the line
//   says that the account waits and is told where it stands once signed in;
// - `open`: anyone may make an account at their first sign-in.
//
// The words never name a server or keep a rule of one: a server's own words for a refusal or a
// standing are shown where they come (M22.1b, M22.2).

import type { Capabilities } from "@clearfea/spec";
import { useEffect, useState } from "react";
import { capabilities } from "../api/capabilities";

/** Who may get an account on this server (SPEC 17.15 `access`). */
export type Access = Capabilities["access"];

/** The open default (SPEC 17.15): what the words say until the capabilities answer, and where they do not. */
export const OPEN_DEFAULT_ACCESS: Access = "allowlist";

/** The kinds of access, in the order the specification lists them. */
export const ACCESS_KINDS: readonly Access[] = ["allowlist", "waitlist", "open"];

/** This server's `access`, read once a page with the rest of its capabilities; the open default when they cannot be read. */
export async function readAccess(): Promise<Access> {
  const result = await capabilities();
  return result.kind === "ok" ? result.value.access : OPEN_DEFAULT_ACCESS;
}

/** This server's `access` for a component: the open default until the capabilities answer. */
export function useAccess(): Access {
  const [access, setAccess] = useState<Access>(OPEN_DEFAULT_ACCESS);
  useEffect(() => {
    let current = true;
    readAccess().then((value) => {
      if (current) setAccess(value);
    });
    return () => {
      current = false;
    };
  }, []);
  return access;
}

/**
 * The way in, as the start of a sentence: "Sign in" where the operator lists who may, "Request
 * access" where people wait to be let in, "Sign up" where anyone may make an account.
 */
export function wayIn(access: Access): string {
  return access === "waitlist" ? "Request access" : access === "open" ? "Sign up" : "Sign in";
}

/** The visitor prompt's heading (SPEC 13.4 item 2): what a visitor does to copy and run an example. */
export function visitorPrompt(access: Access): string {
  return `${wayIn(access)} to copy and run this model`;
}

/** What a provider's button says: "Request access with GitHub" from a waiting list, "Sign in with GitHub" otherwise. */
export function providerButton(access: Access, provider: string): string {
  return `${access === "waitlist" ? "Request access" : "Sign in"} with ${provider}`;
}

/**
 * The line above the sign-in buttons, and under the landing page's: what signing in means on this
 * server. `providers` is the providers' names as the sentence reads them ("Google", "Google or
 * GitHub"), or null where the server lists none by name (a local password form, or not known).
 */
export function accessLine(access: Access, providers: string | null): string {
  switch (access) {
    case "waitlist":
      return providers === null
        ? "This server lets people in from a waiting list. Request access by signing in, and ClearFEA tells you where you stand."
        : `This server lets people in from a waiting list. Request access with your ${providers} account, and once you are signed in ClearFEA tells you where you stand.`;
    case "open":
      return providers === null ? "Sign in, or make an account." : `Sign in, or make an account, with ${providers}.`;
    default:
      return providers === null
        ? "Sign in with the account whose address this server's operator added."
        : `Sign in with the ${providers} account whose address this server's operator added.`;
  }
}
