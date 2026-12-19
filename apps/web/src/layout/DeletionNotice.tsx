// SPDX-License-Identifier: AGPL-3.0-or-later
// The line under the title bar of an account set to be deleted (SPEC 14.5; M24.14, ADR-302): when
// the deletion is due, who asked for it (the user, or an admin of the server in their place,
// M24.13, ADR-299), what the account may still do, and the way to keep it, on the start page, the
// project page and the workbench alike, from the first page after sign-in. The session's user
// carries the deletion; the Profile page, where it is cancelled, has the whole story.

import type { AccountDeletion, SessionUser } from "@clearfea/spec";
import { CalendarClock } from "lucide-react";

export type PendingDeletion = NonNullable<SessionUser["deletion"]>;

/**
 * The session's deletion from the profile's (profile.schema.json), which the Profile page answers
 * with when the user asks for their account's deletion or cancels it: undefined for none.
 */
export function sessionDeletion(deletion: AccountDeletion | undefined): PendingDeletion | undefined {
  return deletion === undefined ? undefined : { deleteAfter: deletion.deleteAfter, requestedBy: deletion.requestedBy ?? "user" };
}

/** A time as the account's words give it: the day and the minute, in UTC, as the Profile page does. */
function utc(timestamp: string): string {
  return `${timestamp.slice(0, 16).replace("T", " ")} UTC`;
}

/** What the line says before its link to the Profile page. */
export function deletionNoticeText(deletion: PendingDeletion): string {
  const set =
    deletion.requestedBy === "admin"
      ? `The site's administrator set your account to be deleted after ${utc(deletion.deleteAfter)}.`
      : `Your account is set to be deleted after ${utc(deletion.deleteAfter)}, as you asked.`;
  return `${set} You can read your work but not change it. To keep your account, cancel the deletion on your`;
}

export function DeletionNotice({ deletion, onProfile }: { deletion: PendingDeletion; onProfile: () => void }) {
  return (
    <p className="account-notice" role="status" aria-label="Account set to be deleted">
      <CalendarClock size={15} aria-hidden="true" />
      <span>
        {deletionNoticeText(deletion)}{" "}
        <button type="button" className="link-button" onClick={onProfile}>
          Profile page
        </button>
        .
      </span>
    </p>
  );
}
