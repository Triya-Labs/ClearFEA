// SPDX-License-Identifier: AGPL-3.0-or-later
// Account deletion with a grace period (M24.4, SPEC 14.5, ADR-278; migration 0053).
//
// A user asks for their account to be deleted from their profile (`requestDeletion`) and may take
// it back (`cancelDeletion`) for 30 days. Meanwhile the account is held to reading, as a waiting or
// suspended one is (session/index.ts): it may open its work, download its data and change its
// profile, and its share links answer nobody (db/shareLinks.ts).
//
// Once the 30 days are over, the daily sweep (`purgeDeletedAccounts`) begins the deletion in one
// batch that cannot be cancelled: the person's address is taken out of the event log, the user's
// row is written over (name, login, address, picture, settings, role), their sign-in sessions and
// linked sign-in accounts go, and the jobs they queued are ended. The row stays, nameless, so that
// the jobs and ledger entries the account made keep the owner they name: they are the record of the
// solver time used, which the trash's purge keeps too (db/trash.ts). Then every project of the
// account's space is purged as the trash purges one, with its files, a file another record names
// staying for that record (db/storedFiles.ts); then the space's other rows, the logs of the
// account's jobs and every file left in the space's own folder that no other record names. The
// sweep marks the account purged only when all of that is done, so a sweep stopped in between, or
// a project whose job still runs, leaves it to the next.
//
// Each of those changes (asked for, cancelled, begun, finished) writes a notice for a server's own
// records in the same batch as the change itself (M24.12, ADR-288, db/deletionNotices.ts), which
// src/deletionNotices.ts then hands to the seam's `onAccountDeletion`.
//
// An admin may ask for the deletion of someone else's account in the user's place, for a person
// who asked the server's operator and cannot sign in to ask themselves (M24.13, ADR-299): the same
// `requestDeletion`, with the admin's id kept in `deletion_requested_by` (migration 0062) and the
// audit event written in the same batch. It is the same deletion from there: the 30 days, the hold,
// the notices and the sweep. Its user may cancel it as their own; an admin may cancel it too, and
// never a deletion its user asked for (`cancelDeletion`).
//
// Every statement here but the user's own requests is the server's own: no user acts, so the
// policy is not asked, and each acts on one account's personal space, whose id is the user's
// (db/users.ts personalSpaceId).

import { noticeInsert } from "./deletionNotices";
import { eventStatement, type NewEvent } from "./events";
import { endAccountJobsStatements } from "./jobs";
import { removeUnnamed } from "./storedFiles";
import { purgeProject } from "./trash";
import { personalSpaceId } from "./users";

/** How long a user may cancel the deletion they asked for (SPEC 14.5). */
export const DELETION_GRACE_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * Who asked for an account's deletion (M24.13, ADR-299): its user, from their Profile page, or an
 * admin, from the dashboard's Users tab, in the user's place.
 */
export type DeletionAsker = "user" | "admin";

/** What an account whose deletion was asked for is told, and where its deletion stands. */
export interface PendingDeletion {
  /** When it was asked for. */
  requestedAt: string;
  /** When the grace period ends; the first daily sweep after it deletes the account. */
  deleteAfter: string;
  /** Who asked. */
  requestedBy: DeletionAsker;
}

/** The end of the grace period of a deletion asked for at `requestedAt`. */
export function deleteAfter(requestedAt: string): string {
  return new Date(new Date(requestedAt).getTime() + DELETION_GRACE_DAYS * DAY_MS).toISOString();
}

/**
 * The pending deletion of a row's `deletion_requested_at` and `deletion_requested_by` (the admin's
 * id, or null when the user asked), or null when none was asked for.
 */
export function pendingDeletion(requestedAt: string | null, requestedBy: string | null = null): PendingDeletion | null {
  return requestedAt === null
    ? null
    : { requestedAt, deleteAfter: deleteAfter(requestedAt), requestedBy: requestedBy === null ? "user" : "admin" };
}

/** A time as the account's words give it: the day and the minute, in UTC. */
export function deletionTime(at: string): string {
  return `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`;
}

/** What a request of an account set to be deleted is refused with, but on its own routes. */
export function deletionHeldMessage(deletion: PendingDeletion): string {
  const set =
    deletion.requestedBy === "admin"
      ? `The site's administrator set your account to be deleted after ${deletionTime(deletion.deleteAfter)}`
      : `Your account is set to be deleted after ${deletionTime(deletion.deleteAfter)}`;
  return `${set}, so you can open and read your work but not change it or start anything. You can still download your data, edit your profile and sign out. To keep your account, cancel the deletion on your Profile page.`;
}

/**
 * An admin's asking for the deletion of another user's account, or taking back a deletion an admin
 * asked for (M24.13, ADR-299): the admin, and the audit event the change writes in its own batch,
 * under the change's own condition.
 */
export interface AdminAsking {
  adminId: string;
  audit: NewEvent;
}

/**
 * The condition under which an admin (?3) may set the account (?1) to be deleted: it is not theirs,
 * it is not deleted, no deletion is asked for yet, and should it be an admin's, another admin
 * stays who is not set to be deleted either, so that an admin's request never leaves the server
 * without one (two admins asking for each other's deletion at once: the second finds none). The
 * user's own request is not held to it (ADR-278 item 9): the last admin may still ask for their own
 * deletion, and the first-admin rule (ADR-186) then makes the next. Unqualified names are the outer
 * `users` row's.
 */
const ADMIN_FIRST_ASKING = `id = ?1 AND id <> ?3 AND deleted_at IS NULL AND deletion_requested_at IS NULL
  AND (role <> 'admin' OR EXISTS (SELECT 1 FROM users other
        WHERE other.role = 'admin' AND other.id <> ?1 AND other.deleted_at IS NULL AND other.deletion_requested_at IS NULL))`;

/**
 * Sets the user's account to be deleted once the grace period is over, from `now`; asking again
 * keeps the first time. A first asking writes its 'requested' notice in the same batch (ADR-288);
 * asking again writes none. Returns the pending deletion, or null when the account's deletion has
 * already begun (or there is no such account).
 *
 * The user's own asking makes the deletion theirs (`deletion_requested_by` null), one an admin asked
 * for included, which no admin may then take back. With `admin`, an admin asks in the user's place
 * (M24.13, ADR-299): only a first asking under `ADMIN_FIRST_ASKING` writes anything (the notice,
 * the audit event and the row, with the admin's id), and a deletion already asked for, by whoever,
 * is left as it is and returned; null then also when the rule refused it (the admin's own account,
 * or the last admin's).
 */
export async function requestDeletion(
  db: D1Database,
  userId: string,
  now = new Date().toISOString(),
  admin?: AdminAsking,
): Promise<PendingDeletion | null> {
  if (admin !== undefined) return requestDeletionAsAdmin(db, userId, now, admin);
  const [, asked] = await db.batch<{ requestedAt: string; requestedBy: string | null }>([
    db
      .prepare(`${noticeInsert("requested", "?2")} WHERE id = ?1 AND deleted_at IS NULL AND deletion_requested_at IS NULL`)
      .bind(userId, now),
    db
      .prepare(
        `UPDATE users SET deletion_requested_at = COALESCE(deletion_requested_at, ?2), deletion_requested_by = NULL, updated_at = ?2
          WHERE id = ?1 AND deleted_at IS NULL
          RETURNING deletion_requested_at AS requestedAt, deletion_requested_by AS requestedBy`,
      )
      .bind(userId, now),
  ]);
  const row = asked?.results[0];
  return row === undefined ? null : pendingDeletion(row.requestedAt, row.requestedBy);
}

async function requestDeletionAsAdmin(db: D1Database, userId: string, now: string, admin: AdminAsking): Promise<PendingDeletion | null> {
  const [, , asked] = await db.batch<{ requestedAt: string; requestedBy: string | null }>([
    db.prepare(`${noticeInsert("requested", "?2")} WHERE ${ADMIN_FIRST_ASKING}`).bind(userId, now, admin.adminId),
    // The audit event, written only when the notice just before it was: under the same condition.
    eventStatement(db, admin.audit, { afterAChange: true }),
    db
      .prepare(
        `UPDATE users SET deletion_requested_at = ?2, deletion_requested_by = ?3, updated_at = ?2
          WHERE ${ADMIN_FIRST_ASKING}
          RETURNING deletion_requested_at AS requestedAt, deletion_requested_by AS requestedBy`,
      )
      .bind(userId, now, admin.adminId),
  ]);
  const row = asked?.results[0];
  if (row !== undefined) return pendingDeletion(row.requestedAt, row.requestedBy);
  const standing = await db
    .prepare("SELECT deletion_requested_at AS requestedAt, deletion_requested_by AS requestedBy FROM users WHERE id = ? AND deleted_at IS NULL")
    .bind(userId)
    .first<{ requestedAt: string | null; requestedBy: string | null }>();
  return standing === null ? null : pendingDeletion(standing.requestedAt, standing.requestedBy);
}

/**
 * Takes back the deletion asked for, while it has not begun, at `now`, writing its 'cancelled'
 * notice in the same batch (ADR-288). Returns false when there was none to take back, or the sweep
 * has begun it; then no notice is written. The user takes back any deletion of their account; with
 * `admin`, an admin takes back only one an admin asked for (M24.13, ADR-299), with its audit event
 * in the same batch, and false also when the user asked for it themselves.
 */
export async function cancelDeletion(
  db: D1Database,
  userId: string,
  now = new Date().toISOString(),
  admin?: AdminAsking,
): Promise<boolean> {
  const pending = `id = ?1 AND deleted_at IS NULL AND deletion_requested_at IS NOT NULL${
    admin === undefined ? "" : " AND deletion_requested_by IS NOT NULL"
  }`;
  const statements = [
    db.prepare(`${noticeInsert("cancelled", "?2")} WHERE ${pending}`).bind(userId, now),
    // The audit event, written only when the notice just before it was: under the same condition.
    ...(admin === undefined ? [] : [eventStatement(db, admin.audit, { afterAChange: true })]),
    db
      .prepare(`UPDATE users SET deletion_requested_at = NULL, deletion_requested_by = NULL, updated_at = ?2 WHERE ${pending}`)
      .bind(userId, now),
  ];
  const results = await db.batch(statements);
  return results.at(-1)?.meta.changes === 1;
}

/** An account as an admin's asking for its deletion, or taking it back, reads it (M24.13, ADR-299). */
export interface DeletionTarget {
  id: string;
  login: string;
  email: string | null;
  role: "user" | "admin";
  /** The deletion asked for, or null. */
  deletion: PendingDeletion | null;
  /** When the sweep began the deletion, or null. */
  deletedAt: string | null;
}

/** The account with this id, deleted or not, for the admin's asking; null when there is none. */
export async function deletionTarget(db: D1Database, userId: string): Promise<DeletionTarget | null> {
  const row = await db
    .prepare(
      `SELECT id, login, email, role, deletion_requested_at AS requestedAt, deletion_requested_by AS requestedBy, deleted_at AS deletedAt
         FROM users WHERE id = ?`,
    )
    .bind(userId)
    .first<Omit<DeletionTarget, "deletion"> & { requestedAt: string | null; requestedBy: string | null }>();
  if (row === null) return null;
  const { requestedAt, requestedBy, ...account } = row;
  return { ...account, deletion: pendingDeletion(requestedAt, requestedBy) };
}

/** What the person's address in the event log is written as once their account is deleted. */
export const DELETED_ADDRESS = "a deleted account";

/** What a deleted account's row is named. */
export const DELETED_NAME = "Deleted account";

/**
 * Begins the deletion of an account whose grace period ended at `cutoff` or before, in one batch,
 * every statement of which acts only while that holds (?1 the user, ?3 the cutoff): the person's
 * address is taken out of the messages and details of the events about them, as written and in lower
 * case (the allowlist's events write it so), and their login out of their own events; the 'deleted'
 * notice for a server's own records is written with the address, read just before the row loses it
 * (ADR-288); the row is written over and marked, their sessions and linked sign-in accounts go and
 * their jobs end. Returns true when it began it; false when the user cancelled meanwhile or another
 * sweep began it first, and then nothing is written.
 */
export async function beginDeletion(db: D1Database, userId: string, cutoff: string, now: string): Promise<boolean> {
  const due = "EXISTS (SELECT 1 FROM users WHERE id = ?1 AND deleted_at IS NULL AND deletion_requested_at <= ?3)";
  const forget = (name: string, where: string) =>
    db
      .prepare(
        `UPDATE events
            SET message = replace(message, ${name}, ?2), detail = replace(detail, ${name}, ?2)
          WHERE ${due} AND ${where} AND ${name} IS NOT NULL AND ${name} <> ''
            AND (instr(message, ${name}) > 0 OR instr(COALESCE(detail, ''), ${name}) > 0)`,
      )
      .bind(userId, DELETED_ADDRESS, cutoff);
  const begun = "EXISTS (SELECT 1 FROM users WHERE id = ?1 AND deleted_at IS NOT NULL)";
  // The events about the account: its own, and those whose particulars name it (an admin's grant,
  // cancel or re-queue by its id, an invitation, a removal or a refused sign-in by its address). Not
  // every event, since the address may be the end of another person's (ann@ in joann@).
  const about = `(user_id = ?1 OR CASE WHEN json_valid(detail) THEN
      json_extract(detail, '$.user') = ?1 OR json_extract(detail, '$.owner') = ?1
      OR lower(json_extract(detail, '$.email')) = (SELECT lower(email) FROM users WHERE id = ?1) ELSE 0 END)`;
  const [, , , , marked] = await db.batch([
    // The address wherever an event about the account names it (an admin's event names whom it
    // acted on), and the login in the account's own events only, since a short one may be part of
    // other words.
    forget("(SELECT email FROM users WHERE id = ?1)", about),
    forget("(SELECT lower(email) FROM users WHERE id = ?1)", about),
    forget("(SELECT login FROM users WHERE id = ?1)", "user_id = ?1"),
    // The notice, with the address as the row holds it until the next statement (M24.12, ADR-288).
    db
      .prepare(`${noticeInsert("deleted", "?3", "email")} WHERE id = ?1 AND deleted_at IS NULL AND deletion_requested_at <= ?2`)
      .bind(userId, cutoff, now),
    db
      .prepare(
        `UPDATE users
            SET deleted_at = ?4, updated_at = ?4, name = ?2, login = 'deleted:' || id, email = NULL, email_verified = 0,
                image = NULL, password_hash = NULL, default_unit_system = NULL, picture_at = NULL, title_block = NULL,
                interface_mode = NULL, first_run_seen_at = NULL, role = 'user'
          WHERE id = ?1 AND deleted_at IS NULL AND deletion_requested_at <= ?3`,
      )
      .bind(userId, DELETED_NAME, cutoff, now),
    db.prepare(`DELETE FROM auth_sessions WHERE user_id = ?1 AND ${begun}`).bind(userId),
    db.prepare(`DELETE FROM auth_accounts WHERE user_id = ?1 AND ${begun}`).bind(userId),
    ...endAccountJobsStatements(db, userId),
  ]);
  return (marked?.meta.changes ?? 0) === 1;
}

/**
 * The rest of an account's space once its projects are gone, children before what they point at,
 * each only while the account's deletion has begun: what a project's purge removes with it (left
 * here should a record have no project), the folders (their nesting first undone, so that none
 * points at another), the materials, the report's company name and logo record, and the log text of
 * the jobs the account queued, which may quote its models; the jobs themselves stay.
 */
function spaceRowsStatements(db: D1Database, userId: string): D1PreparedStatement[] {
  const space = personalSpaceId(userId);
  const begun = "EXISTS (SELECT 1 FROM users WHERE id = ?2 AND deleted_at IS NOT NULL)";
  const run = (sql: string) => db.prepare(`${sql} AND ${begun}`).bind(space, userId);
  return [
    run("DELETE FROM share_links WHERE space_id = ?1"),
    run("DELETE FROM report_figures WHERE space_id = ?1"),
    run("DELETE FROM views WHERE space_id = ?1"),
    run("DELETE FROM report_options WHERE space_id = ?1"),
    run("DELETE FROM simulation_meshes WHERE space_id = ?1"),
    run("DELETE FROM mapping_reports WHERE space_id = ?1"),
    run("DELETE FROM preparation_names WHERE space_id = ?1"),
    run("DELETE FROM runs WHERE space_id = ?1"),
    run("DELETE FROM simulations WHERE space_id = ?1"),
    run("DELETE FROM meshes WHERE space_id = ?1"),
    run("DELETE FROM preparations WHERE space_id = ?1"),
    run("DELETE FROM geometries WHERE space_id = ?1"),
    run("DELETE FROM projects WHERE space_id = ?1"),
    run("UPDATE folders SET parent_id = NULL WHERE space_id = ?1"),
    run("DELETE FROM folders WHERE space_id = ?1"),
    run("DELETE FROM materials WHERE space_id = ?1"),
    run("DELETE FROM report_branding WHERE space_id = ?1"),
    run("DELETE FROM job_logs WHERE job_id IN (SELECT id FROM jobs WHERE owner_id = ?2)"),
    // What a job row holds of the work (a run's setup, a report's title block, company and project
    // names, a recipe, the worker's summary and the failure's words, which may name a body) goes
    // too; the row keeps its type, times, machine and solver time. And the failure's words in the
    // event log.
    run(
      `UPDATE events SET detail = json_remove(detail, '$.failureMessage')
        WHERE job_id IN (SELECT id FROM jobs WHERE owner_id = ?2)
          AND CASE WHEN json_valid(detail) THEN json_type(detail, '$.failureMessage') IS NOT NULL ELSE 0 END`,
    ),
    run(
      `UPDATE jobs SET params = NULL, result = NULL, failure_message = NULL
        WHERE owner_id = ?2 AND status NOT IN ('queued', 'claimed', 'running')
          AND (params IS NOT NULL OR result IS NOT NULL OR failure_message IS NOT NULL)`,
    ),
  ];
}

/**
 * Carries on the deletion of an account that has begun at `deletedAt`: its projects, the rest of
 * its space, its files, then the mark that it is done, at `now`. Returns true once it is done;
 * false while a project waits for a job, to be tried again by the next sweep.
 */
export async function purgeAccount(
  db: D1Database,
  files: R2Bucket,
  userId: string,
  deletedAt: string,
  now: string,
): Promise<boolean> {
  const space = personalSpaceId(userId);
  const { results: projects } = await db
    .prepare("SELECT id FROM projects WHERE space_id = ? ORDER BY created_at, id")
    .bind(space)
    .all<{ id: string }>();
  let waiting = 0;
  for (const project of projects) {
    if (!(await purgeProject(db, files, space, project.id, { accountDeletedBy: deletedAt }))) waiting += 1;
  }
  if (waiting > 0) return false;
  // A job of the account's that has not ended (one with no record in a project) is waited for too,
  // so that what its row holds of the work is cleared once it has ended.
  const active = await db
    .prepare("SELECT 1 FROM jobs WHERE owner_id = ? AND status IN ('queued', 'claimed', 'running') LIMIT 1")
    .bind(userId)
    .first();
  if (active !== null) return false;
  await db.batch(spaceRowsStatements(db, userId));
  // Every file left in the space's own folder that no other space's record names: the picture,
  // the logo, the files of a record that had no project.
  await removeUnnamed(files, db, `owners/${space}/`, null);
  // Done, with its 'purged' notice for a server's own records (M24.12, ADR-288).
  const finishing = "id = ?1 AND deleted_at IS NOT NULL AND purged_at IS NULL";
  const [, done] = await db.batch([
    db.prepare(`${noticeInsert("purged", "?2")} WHERE ${finishing}`).bind(userId, now),
    db.prepare(`UPDATE users SET purged_at = ?2 WHERE ${finishing}`).bind(userId, now),
  ]);
  return done?.meta.changes === 1;
}

export interface AccountPurgeSummary {
  /** Accounts whose deletion began on this sweep. */
  begun: number;
  /** Accounts whose deletion was finished on this sweep. */
  purged: number;
  /** Accounts whose deletion has begun and waits for a job of theirs to end. */
  waiting: number;
}

/**
 * The daily sweep's part (buildWorker.ts): begins the deletion of every account whose grace period
 * ended by `now`, then carries on every deletion begun and not finished, those just begun included.
 */
export async function purgeDeletedAccounts(db: D1Database, files: R2Bucket, now: Date): Promise<AccountPurgeSummary> {
  const stamp = now.toISOString();
  const cutoff = new Date(now.getTime() - DELETION_GRACE_DAYS * DAY_MS).toISOString();
  const { results: due } = await db
    .prepare(
      `SELECT id FROM users
        WHERE deletion_requested_at IS NOT NULL AND purged_at IS NULL AND deleted_at IS NULL AND deletion_requested_at <= ?
        ORDER BY deletion_requested_at, id`,
    )
    .bind(cutoff)
    .all<{ id: string }>();
  let begun = 0;
  for (const account of due) if (await beginDeletion(db, account.id, cutoff, stamp)) begun += 1;
  const { results: going } = await db
    .prepare(
      `SELECT id, deleted_at AS deletedAt FROM users
        WHERE deletion_requested_at IS NOT NULL AND purged_at IS NULL AND deleted_at IS NOT NULL
        ORDER BY deleted_at, id`,
    )
    .all<{ id: string; deletedAt: string }>();
  let purged = 0;
  let waiting = 0;
  for (const account of going) {
    if (await purgeAccount(db, files, account.id, account.deletedAt, stamp)) purged += 1;
    else waiting += 1;
  }
  return { begun, purged, waiting };
}
