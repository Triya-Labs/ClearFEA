// SPDX-License-Identifier: AGPL-3.0-or-later
// Telling a server's own records of each change of an account's deletion (M24.12, SPEC 17.14
// rule 7, ADR-288).
//
// db/accounts.ts writes a notice in the same batch as each change: asked for, cancelled, begun,
// finished. `tellDeletions` hands the notices to the seam's `UsageHooks.onAccountDeletion`, oldest
// first, each claimed before the call so that two deliveries at once never both make it, and
// deletes each once the hook has returned. It runs after the request that asked or cancelled
// (in `waitUntil`), and on every scheduled tick, the daily one right after the sweep that begins
// and finishes deletions. A hook that throws changes nothing of the deletion, which is recorded
// already: the throw is logged and the notice waits 2, 4, 8 ... minutes, at most a day, for a
// later tick to hand it on again, and the account's later notices wait behind it. With the open
// default, which does nothing, every notice is deleted as soon as it is written.
//
// A 'deleted' notice carries the address the account signed in with, which the same batch takes off
// the user's row. It is the one copy the workbench keeps, and only for the hook: 20 hours after the
// deletion began it is taken off the notice too, so that the nightly export of the database (02:30
// UTC, ADR-280), half an hour before the daily sweep that begins deletions, never holds it; and the
// export takes it off every notice written before it in any case (buildWorker.ts `nightlyExport`),
// should no tick have run in between.

import { deleteAfter } from "./db/accounts";
import { claimNotice, type DeletionNotice, dueNotices, forgetNoticeAddresses, noticeRefused, noticeTaken } from "./db/deletionNotices";
import type { Env } from "./env";
import type { AccountDeletion } from "./extensions";
import type { Seam } from "./seam";

/** How long one call of the hook holds its notice: as long as any invocation of the Worker may live after it (a cron trigger's 15 minutes). */
export const NOTICE_CLAIM_MINUTES = 15;

/** How long a 'deleted' notice that no hook has taken keeps the address (ADR-288 item 5). */
export const NOTICE_ADDRESS_HOURS = 20;

/** The longest wait before a notice the hook threw on is handed on again: a day. */
export const NOTICE_RETRY_MAX_MINUTES = 1440;

/** The most notices one delivery hands on; the next tick takes the rest. */
export const NOTICES_PER_DELIVERY = 50;

const MINUTE_MS = 60_000;

/** The wait after the hook threw on a notice for the `tries`-th time: 2, 4, 8 ... minutes, at most a day. */
export function retryWaitMinutes(tries: number): number {
  return Math.min(2 ** Math.min(Math.max(tries, 1), 11), NOTICE_RETRY_MAX_MINUTES);
}

/** What the hook is told of a stored notice. */
export function deletionOf(notice: DeletionNotice): AccountDeletion {
  const { userId, at } = notice;
  switch (notice.moment) {
    case "requested":
      return { moment: "requested", userId, at, deleteAfter: deleteAfter(at) };
    case "cancelled":
      return { moment: "cancelled", userId, at };
    case "deleted":
      return { moment: "deleted", userId, at, email: notice.email };
    case "purged":
      return { moment: "purged", userId, at };
  }
}

export interface NoticeSummary {
  /** Notices the hook took, now deleted. */
  taken: number;
  /** Notices the hook threw on, left for a later tick. */
  refused: number;
}

/**
 * Hands on the notices due at `at` (with `userId`, that account's alone) to the hook, as the module
 * says. Throws only on a failure of the database; a notice it was handling then waits for the end of
 * its claim and is handed on again, so a hook may be told a change twice, never none.
 */
export async function tellDeletions(env: Env, seam: Seam, at: Date, userId?: string): Promise<NoticeSummary> {
  const now = at.toISOString();
  const forgotten = await forgetNoticeAddresses(env.DB, new Date(at.getTime() - NOTICE_ADDRESS_HOURS * 60 * MINUTE_MS).toISOString());
  if (forgotten > 0) {
    console.log(`Took the address off ${forgotten} account deletion notices that the onAccountDeletion hook had not taken in ${NOTICE_ADDRESS_HOURS} hours.`);
  }
  const summary: NoticeSummary = { taken: 0, refused: 0 };
  // An account whose notice was not handed on in this delivery: its later notices wait behind it.
  const held = new Set<string>();
  for (const due of await dueNotices(env.DB, now, NOTICES_PER_DELIVERY, userId)) {
    if (held.has(due.userId)) continue;
    // From the moment of the claim, not the tick's scheduled time: a tick that started late, or
    // reached the notices after a long sweep, would otherwise hold a claim shorter than its life.
    const until = new Date(Math.max(at.getTime(), Date.now()) + NOTICE_CLAIM_MINUTES * MINUTE_MS).toISOString();
    const notice = await claimNotice(env.DB, due.id, now, until);
    if (notice === null) {
      held.add(due.userId);
      continue;
    }
    try {
      await seam.ext.hooks.onAccountDeletion(env, deletionOf(notice));
    } catch (error) {
      const tries = notice.tries + 1;
      const retryAt = new Date(at.getTime() + retryWaitMinutes(tries) * MINUTE_MS).toISOString();
      console.error(
        `The onAccountDeletion hook of the extension seam threw on the "${notice.moment}" notice of account ${notice.userId} (try ${tries}); the deletion stays as recorded and the notice is handed on again from ${retryAt}.`,
        error,
      );
      await noticeRefused(env.DB, notice.id, until, retryAt);
      held.add(notice.userId);
      summary.refused += 1;
      continue;
    }
    await noticeTaken(env.DB, notice.id, until);
    summary.taken += 1;
  }
  return summary;
}

/**
 * `tellDeletions` after the fact, as the seam runs its hooks (SPEC 17.14 rule 2): in `waitUntil`
 * where there is one, with a failure logged, never thrown, so it neither holds back the answer
 * or the tick nor undoes the change it tells of.
 */
export async function tellDeletionsAfter(env: Env, seam: Seam, at: Date, userId?: string): Promise<void> {
  const work = tellDeletions(env, seam, at, userId).catch((error) => {
    console.error("Handing on account deletion notices failed; they wait for the next scheduled tick.", error);
  });
  if (seam.waitUntil === null) await work;
  else seam.waitUntil(work);
}
