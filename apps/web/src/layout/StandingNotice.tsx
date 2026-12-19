// SPDX-License-Identifier: AGPL-3.0-or-later
// The line under the title bar of an account whose standing holds it to reading (SPEC 17.15, the
// banner for a waiting or suspended account; 17.14 `Entitlements.standing` and its `message`;
// M22.2, ADR-339): on the start page, a project's page, a case's page and the workbench alike,
// from the first page after sign-in, where M24.14's line for an account set to be deleted sits.
// It says the server's own words, with an address in them drawn as a link and nothing else
// formatted (ADR-323 reading 5), or this repository's where the server gives none.

import type { SessionUser } from "@clearfea/spec";
import { CircleSlash, Hourglass } from "lucide-react";
import type { ReactNode } from "react";
import { ServerWords } from "../session/ServerWords";
import { type HeldStanding, standingWords } from "../session/held";

/** What the line is called, for a reader that names it. */
export const STANDING_LABELS: Record<HeldStanding, string> = {
  waiting: "Account waiting for access",
  suspended: "Account suspended",
};

export function StandingNotice({ user }: { user: Pick<SessionUser, "standing" | "standingMessage"> }) {
  const words = standingWords(user);
  if (words === null || user.standing === "active") return null;
  const Icon = user.standing === "waiting" ? Hourglass : CircleSlash;
  return (
    <p className="account-notice" role="status" aria-label={STANDING_LABELS[user.standing]}>
      <Icon size={15} aria-hidden="true" />
      <span className="account-notice-words">
        <ServerWords words={words} />
      </span>
    </p>
  );
}

/** The lines of an account, one under the other in the one row the pages keep for them. */
export function AccountNotices({ children }: { children: ReactNode }) {
  return <div className="account-notices">{children}</div>;
}
