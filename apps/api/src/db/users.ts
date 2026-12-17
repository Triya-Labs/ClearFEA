// SPDX-License-Identifier: AGPL-3.0-or-later
// Users (docs/ARCHITECTURE.md section 4). `findCredentials` is the one function that
// looks a user up without knowing who is acting: it is how the login route finds out.
// Also the two facts about spaces that the rest of the data-access layer needs (M19.4a), and the
// admin role (M19.9, ADR-186): who is an admin, and the rule that makes the first one.

export interface User {
  id: string;
  login: string;
  name: string;
}

/**
 * A user, their email address (null for the seeded test users unless the seed gives one), role,
 * when their account's deletion was asked for (null unless it was, M24.4, ADR-278) and by which
 * admin (null when the user asked, M24.13, ADR-299).
 */
export type UserWithEmail = User & {
  email: string | null;
  role: Role;
  deletionRequestedAt: string | null;
  deletionRequestedBy: string | null;
};

/**
 * The system space (M19.4a, SPEC 14.2, ADR-174): the one space no user owns, which will hold the
 * examples and verification cases. Migration 0042 makes its row. The system account, the one
 * account that may write it, has the same id (ADR-174 item 5); its row is made with the loader
 * (M19.6a).
 */
export const SYSTEM_SPACE_ID = "00000000-0000-4000-8000-0000005957e3";

/**
 * The id of a user's personal space, which is the user's id (SPEC 14.2), so that files under
 * `owners/<id>/` stay where they are. The database makes the space with the user row (migration
 * 0042). The policy (`policy.ts`, M19.4b) is its one reader: it is the space a user acts in,
 * which every statement of the data-access layer takes from `scope`.
 */
export function personalSpaceId(userId: string): string {
  return userId;
}

/**
 * The user with this id, or null when there is none or their account has been deleted (M24.4,
 * ADR-278): a deleted account's row stays, nameless, for the jobs and ledger entries that name it,
 * and is nobody's to sign in to or act as.
 */
export async function getUser(db: D1Database, userId: string): Promise<UserWithEmail | null> {
  return db
    .prepare(
      "SELECT id, login, name, email, role, deletion_requested_at AS deletionRequestedAt, deletion_requested_by AS deletionRequestedBy FROM users WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(userId)
    .first<UserWithEmail>();
}

/** The user with this login and their password hash, for checking a sign-in. */
export async function findCredentials(
  db: D1Database,
  login: string,
): Promise<{ user: UserWithEmail; passwordHash: string | null } | null> {
  const row = await db
    .prepare(
      `SELECT id, login, name, email, role, deletion_requested_at AS deletionRequestedAt, deletion_requested_by AS deletionRequestedBy, password_hash
         FROM users WHERE login = ? AND deleted_at IS NULL`,
    )
    .bind(login)
    .first<UserWithEmail & { password_hash: string | null }>();
  if (row === null) return null;
  return {
    user: {
      id: row.id,
      login: row.login,
      name: row.name,
      email: row.email,
      role: row.role,
      deletionRequestedAt: row.deletionRequestedAt,
      deletionRequestedBy: row.deletionRequestedBy,
    },
    passwordHash: row.password_hash,
  };
}

/** A user's role (M19.9, SPEC 16.1 item 1, ADR-186): an admin reaches the dashboard, a user does not. */
export type Role = "user" | "admin";

/** True when the user holds the admin role. The role alone decides; ADMIN_EMAIL is not read here. */
export async function isAdmin(db: D1Database, userId: string): Promise<boolean> {
  const row = await db.prepare("SELECT role FROM users WHERE id = ?").bind(userId).first<{ role: Role }>();
  return row?.role === "admin";
}

/**
 * The first-admin rule (SPEC 16.1 item 1, ADR-186 item 3), asked at each sign-in that starts a
 * session, once the sign-in is allowed: the user becomes an admin when ADMIN_EMAIL is set, their
 * address is that address (trimmed, lower case), the address is one the sign-in can trust (a
 * Google sign-in's verified address, or a password account's own record) and no user holds the
 * role yet. The change and its audit event are one batch, and the change is one statement that
 * checks for an admin itself, so two sign-ins at once make one admin. Returns true when it made one.
 */
export async function makeFirstAdmin(
  db: D1Database,
  user: { id: string; email: string | null; trusted: boolean },
  adminEmail: string | undefined,
): Promise<boolean> {
  const wanted = adminEmail?.trim().toLowerCase() ?? "";
  if (wanted === "" || !user.trusted || user.email === null || user.email.trim().toLowerCase() !== wanted) return false;
  const [update] = await db.batch([
    db
      .prepare(
        `UPDATE users SET role = 'admin'
          WHERE id = ? AND role = 'user' AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')`,
      )
      .bind(user.id),
    // Written only when the statement before it changed the row (changes() is that statement's count).
    db
      .prepare(
        `INSERT INTO events (kind, level, user_id, message, detail)
         SELECT kind, level, user_id, message, detail FROM (SELECT ? AS kind, ? AS level, ? AS user_id, ? AS message, ? AS detail)
          WHERE changes() = 1`,
      )
      .bind(
        "admin_action",
        "info",
        user.id,
        `${wanted} became the first admin: it is the address ADMIN_EMAIL names, and no user held the admin role.`,
        JSON.stringify({ action: "first_admin", email: wanted }),
      ),
  ]);
  return (update?.meta.changes ?? 0) === 1;
}

