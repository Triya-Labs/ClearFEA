// SPDX-License-Identifier: AGPL-3.0-or-later
// An account held to reading (SPEC 17.14 `Entitlements.standing`, 17.15, 14.5; M22.2, ADR-339,
// ADR-323 readings 4 and 5): one whose standing on this server is waiting or suspended, or one set
// to be deleted (M24.14). The API lets such an account read its work, change its profile, download
// its data and sign out, and refuses everything else (M18.2, M24.2). This module is the one place
// the screens ask whether the account is held and why:
//
// - `heldOf` reads it from the session's user, with the words every greyed control gives as its
//   reason: the server's own for a standing, this repository's where the server gives none, and
//   the deletion line's for an account set to be deleted.
// - `HeldContext` hands it to every page, so a control that would change something is greyed with
//   those words instead of being sent and refused.
// - `holdWrites` tells the request layer (`api/request.ts`), which then answers any request that
//   is not a read, and not the account's own (profile, session), in the page with the same words:
//   a control this module's readers missed still sends nothing.

import type { SessionUser } from "@clearfea/spec";
import { createContext, useContext } from "react";
import { deletionNoticeText } from "../layout/DeletionNotice";

/** A standing that holds an account to reading. A banned account has no session (17.14). */
export type HeldStanding = Exclude<SessionUser["standing"], "active">;

/**
 * What an account that is not active is told where the server gives no words of its own (ADR-323
 * reading 5): a waiting account has no work yet and can open the examples; a suspended one can
 * read its work.
 */
export const STANDING_WORDS: Record<HeldStanding, string> = {
  waiting:
    "Your account is on the waiting list. Until it is let in you can open the examples and read them, but not copy one, start a project or run anything.",
  suspended: "Your account is suspended. You can read your work but not change it or start anything. Ask the site's administrator why.",
};

/** Why an account is held to reading, and the words that say so. */
export type Held = {
  kind: HeldStanding | "deletion";
  /** The reason every control that would write gives, as plain text: the line's words. */
  reason: string;
};

/** The words of a standing: the server's own, or this repository's where it gives none. */
export function standingWords(user: Pick<SessionUser, "standing" | "standingMessage">): string | null {
  if (user.standing === "active") return null;
  const own = user.standingMessage?.trim() ?? "";
  return own === "" ? STANDING_WORDS[user.standing] : own;
}

/**
 * Whether the account is held to reading, and why; null for an active account that is not set to
 * be deleted, and for a visitor. A standing comes first: its line is the first under the title bar.
 */
export function heldOf(user: SessionUser | null): Held | null {
  if (user === null) return null;
  const words = standingWords(user);
  if (words !== null && user.standing !== "active") return { kind: user.standing, reason: words };
  if (user.deletion !== undefined) return { kind: "deletion", reason: `${deletionNoticeText(user.deletion)} Profile page.` };
  return null;
}

/** The account's hold on the page drawn; null where nothing is held. */
export const HeldContext = createContext<Held | null>(null);

/** The reason a control that would change something is greyed with, or null where it may be used. */
export function useHeld(): string | null {
  return useContext(HeldContext)?.reason ?? null;
}

/** What kind of hold the page is drawn under, or null: a waiting account lands on the examples. */
export function useHeldKind(): Held["kind"] | null {
  return useContext(HeldContext)?.kind ?? null;
}

/** What a control that writes adds to its own state: greyed for a held account, with the reason. */
export function heldProps(held: string | null, disabled = false, title?: string): { disabled: boolean; title: string | undefined } {
  return { disabled: disabled || held !== null, title: held ?? title };
}

let refusing: string | null = null;

/** Sets the words the request layer refuses a held account's writes with; null lets them through. */
export function holdWrites(reason: string | null): void {
  refusing = reason;
}

/** The account's own routes, which the API serves a held account whatever the method (M18.2). */
const OWN_ACCOUNT = [/^\/api\/profile(\/|\?|$)/, /^\/api\/session(\/|\?|$)/, /^\/api\/auth\//];

/**
 * The words a request of a held account is refused with before it is sent, or null when it goes
 * out: a read, and anything of the account's own.
 */
export function heldRefusal(method: string, path: string): string | null {
  if (refusing === null) return null;
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD") return null;
  return OWN_ACCOUNT.some((own) => own.test(path)) ? null : refusing;
}
