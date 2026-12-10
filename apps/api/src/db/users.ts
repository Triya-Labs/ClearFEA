// SPDX-License-Identifier: AGPL-3.0-or-later
// Users (docs/ARCHITECTURE.md section 4). `findCredentials` is the one function that
// looks a user up without knowing who is acting: it is how the login route finds out.
// Also the two facts about spaces that the rest of the data-access layer needs (M19.4a).

export interface User {
  id: string;
  login: string;
  name: string;
}

/** A user and their email address (null for the seeded test users unless the seed gives one). */
export type UserWithEmail = User & { email: string | null };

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
 * 0042). Every statement that inserts a space-owned record writes this as its `space_id` until
 * M19.4b passes the space the user is acting in; nothing reads the column before then.
 */
export function personalSpaceId(userId: string): string {
  return userId;
}

export async function getUser(db: D1Database, userId: string): Promise<UserWithEmail | null> {
  return db
    .prepare("SELECT id, login, name, email FROM users WHERE id = ?")
    .bind(userId)
    .first<UserWithEmail>();
}

/** The user with this login and their password hash, for checking a sign-in. */
export async function findCredentials(
  db: D1Database,
  login: string,
): Promise<{ user: UserWithEmail; passwordHash: string | null } | null> {
  const row = await db
    .prepare("SELECT id, login, name, email, password_hash FROM users WHERE login = ?")
    .bind(login)
    .first<UserWithEmail & { password_hash: string | null }>();
  if (row === null) return null;
  return {
    user: { id: row.id, login: row.login, name: row.name, email: row.email },
    passwordHash: row.password_hash,
  };
}
