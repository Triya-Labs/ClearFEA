// SPDX-License-Identifier: AGPL-3.0-or-later
// What a server's own records are told of an account's deletion (M24.12, ADR-288; migration 0061).
//
// Each change of an account's deletion writes a notice into `deletion_notices` in the same batch as
// the change (db/accounts.ts), so a notice exists exactly when its change was made, once, however
// often a request or a sweep is repeated. `tellDeletions` (src/deletionNotices.ts) hands each to
// the seam's `UsageHooks.onAccountDeletion`, oldest first, and deletes it once the hook has
// returned; a notice the hook threw on waits and is handed on again by a later scheduled tick.
//
// The statements here are the server's own: no user acts, no space-owned table is named, and each
// acts on notices alone.

/** A change of an account's deletion, as the seam tells it (extensions.ts `AccountDeletion`). */
export type DeletionMoment = "requested" | "cancelled" | "deleted" | "purged";

/** A notice as stored. */
export interface DeletionNotice {
  id: number;
  userId: string;
  moment: DeletionMoment;
  at: string;
  email: string | null;
  tries: number;
}

const COLUMNS = "id, user_id AS userId, moment, at, email, tries";

/**
 * The start of a statement that writes a notice of `moment` for the users row its SELECT reads,
 * dated by the parameter `at` names (such as `?2`): `INSERT ... SELECT id, '<moment>', <at>,
 * <email>, <at> FROM users`. The caller adds the WHERE under which its own change is made, in the
 * same batch and before it, so the notice is written exactly when the change is. `email` is the
 * column read for a 'deleted' notice, `NULL` for the others.
 */
export function noticeInsert(moment: DeletionMoment, at: `?${number}`, email: "email" | "NULL" = "NULL"): string {
  return `INSERT INTO deletion_notices (user_id, moment, at, email, next_try_at)
          SELECT id, '${moment}', ${at}, ${email}, ${at} FROM users`;
}

/**
 * The notices that may be handed on at `now`, oldest first, at most `limit`: those whose time has
 * come, but for one behind an earlier notice of the same account whose time has not (it waits for
 * that one). With `userId`, that account's alone.
 */
export async function dueNotices(db: D1Database, now: string, limit: number, userId?: string): Promise<DeletionNotice[]> {
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS} FROM deletion_notices notice
        WHERE next_try_at <= ?1 AND (?2 IS NULL OR user_id = ?2)
          AND NOT EXISTS (SELECT 1 FROM deletion_notices earlier
                           WHERE earlier.user_id = notice.user_id AND earlier.id < notice.id AND earlier.next_try_at > ?1)
        ORDER BY id LIMIT ?3`,
    )
    .bind(now, userId ?? null, limit)
    .all<DeletionNotice>();
  return results;
}

/**
 * Claims a notice for one call of the hook, until `until`: only while its time has come at `now`
 * and no earlier notice of its account is left, so that two deliveries at once (a request and a
 * tick, or two ticks) never both hand it on. Returns the notice as claimed, or null when another
 * delivery has it or it is gone.
 */
export async function claimNotice(db: D1Database, id: number, now: string, until: string): Promise<DeletionNotice | null> {
  return db
    .prepare(
      `UPDATE deletion_notices SET next_try_at = ?3
        WHERE id = ?1 AND next_try_at <= ?2
          AND NOT EXISTS (SELECT 1 FROM deletion_notices earlier WHERE earlier.user_id = deletion_notices.user_id AND earlier.id < deletion_notices.id)
        RETURNING ${COLUMNS}`,
    )
    .bind(id, now, until)
    .first<DeletionNotice>();
}

/** The hook has taken the notice claimed until `until`: it goes, and its address with it. */
export async function noticeTaken(db: D1Database, id: number, until: string): Promise<void> {
  await db.prepare("DELETE FROM deletion_notices WHERE id = ? AND next_try_at = ?").bind(id, until).run();
}

/** The hook threw on the notice claimed until `until`: one more try counted, and the next at `retryAt`. */
export async function noticeRefused(db: D1Database, id: number, until: string, retryAt: string): Promise<void> {
  await db
    .prepare("UPDATE deletion_notices SET tries = tries + 1, next_try_at = ? WHERE id = ? AND next_try_at = ?")
    .bind(retryAt, id, until)
    .run();
}

/**
 * Takes the address off every 'deleted' notice whose deletion began at `cutoff` or before, so that a
 * hook that has not taken it by then is told the change without it. Returns how many it took off.
 */
export async function forgetNoticeAddresses(db: D1Database, cutoff: string): Promise<number> {
  const result = await db
    .prepare("UPDATE deletion_notices SET email = NULL WHERE email IS NOT NULL AND at <= ?")
    .bind(cutoff)
    .run();
  return result.meta.changes;
}
