// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's profile (M15.4, ADR-137): their name and picture, the unit system their
// new projects start with, their Google sign-in sessions, and every record kept about them for
// the data download. Every query is the user's own.

import { type DefaultTitleBlock, validateDefaultTitleBlock } from "@clearfea/spec";

export interface ProfileRow {
  id: string;
  login: string;
  name: string;
  email: string | null;
  defaultUnitSystem: string | null;
  pictureAt: string | null;
  titleBlock: DefaultTitleBlock;
  createdAt: string;
}

export const NO_NAMES: DefaultTitleBlock = { preparedBy: "", checkedBy: "", approvedBy: "" };

/** The stored title block names, or none when the column is empty or no longer reads. */
function titleBlockOf(text: string | null): DefaultTitleBlock {
  if (text === null) return NO_NAMES;
  try {
    const checked = validateDefaultTitleBlock(JSON.parse(text));
    return checked.ok ? checked.value : NO_NAMES;
  } catch {
    return NO_NAMES;
  }
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function pictureKey(ownerId: string): string {
  return `owners/${ownerId}/profile/picture`;
}

export async function getProfile(db: D1Database, userId: string): Promise<ProfileRow | null> {
  const row = await db
    .prepare(
      `SELECT id, login, name, email, default_unit_system AS defaultUnitSystem, picture_at AS pictureAt,
              title_block AS titleBlock, created_at AS createdAt
         FROM users WHERE id = ?`,
    )
    .bind(userId)
    .first<Omit<ProfileRow, "titleBlock"> & { titleBlock: string | null }>();
  return row === null ? null : { ...row, titleBlock: titleBlockOf(row.titleBlock) };
}

/** The names the user's new report title blocks start with. */
export async function titleBlockNames(db: D1Database, userId: string): Promise<DefaultTitleBlock> {
  const row = await db.prepare("SELECT title_block FROM users WHERE id = ?").bind(userId).first<{ title_block: string | null }>();
  return titleBlockOf(row?.title_block ?? null);
}

/**
 * Changes the user's name, the unit system of their new projects or the names of their new
 * report title blocks; a field left out stays.
 */
export async function changeProfile(
  db: D1Database,
  userId: string,
  change: { name?: string; defaultUnitSystem?: string; titleBlock?: DefaultTitleBlock },
): Promise<void> {
  await db
    .prepare(
      `UPDATE users SET name = COALESCE(?, name), default_unit_system = COALESCE(?, default_unit_system),
              title_block = COALESCE(?, title_block), updated_at = ${NOW}
        WHERE id = ?`,
    )
    .bind(
      change.name ?? null,
      change.defaultUnitSystem ?? null,
      change.titleBlock === undefined ? null : JSON.stringify(change.titleBlock),
      userId,
    )
    .run();
}

/** Records that the user stored a picture now, or removed it (null). */
export async function setPicture(db: D1Database, userId: string, stored: boolean): Promise<void> {
  await db
    .prepare(`UPDATE users SET picture_at = ${stored ? NOW : "NULL"}, updated_at = ${NOW} WHERE id = ?`)
    .bind(userId)
    .run();
}

export interface SessionRow {
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  userAgent: string | null;
}

/** The user's Google sign-in sessions that have not expired, newest first. */
export async function listSessions(db: D1Database, userId: string): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, created_at AS createdAt, updated_at AS updatedAt, expires_at AS expiresAt, user_agent AS userAgent
         FROM auth_sessions WHERE user_id = ? AND expires_at > ?
        ORDER BY updated_at DESC, id`,
    )
    .bind(userId, new Date().toISOString())
    .all<SessionRow>();
  return results;
}

/** Ends every session of the user but `keep`; returns how many were ended. */
export async function endOtherSessions(db: D1Database, userId: string, keep: string): Promise<number> {
  const result = await db.prepare("DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?").bind(userId, keep).run();
  return result.meta.changes;
}

/** Text columns that hold JSON, written out as values rather than strings. */
function parsed(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (typeof value === "string" && (value.startsWith("{") || value.startsWith("["))) {
        try {
          return [key, JSON.parse(value)];
        } catch {
          return [key, value];
        }
      }
      return [key, value];
    }),
  );
}

/**
 * A table's rows of the user, whole. The space column of migration 0042 is left out: nothing
 * reads it before M19.4b, which decides what the export shows of it (ADR-174 item 10).
 */
async function ownRows(db: D1Database, table: string, userId: string, order: string): Promise<Record<string, unknown>[]> {
  const { results } = await db
    .prepare(`SELECT * FROM ${table} WHERE owner_id = ? ORDER BY ${order}`)
    .bind(userId)
    .all<Record<string, unknown>>();
  return results.map(({ space_id: _space, ...row }) => parsed(row));
}

/** Every record ClearFEA keeps about the user, table by table, for the data download. */
export async function exportRecords(db: D1Database, userId: string) {
  const [folders, projects, geometries, simulations, meshes, runs, ledger] = await Promise.all([
    ownRows(db, "folders", userId, "created_at, id"),
    ownRows(db, "projects", userId, "created_at, id"),
    ownRows(db, "geometries", userId, "created_at, id"),
    ownRows(db, "simulations", userId, "created_at, id"),
    ownRows(db, "meshes", userId, "created_at, id"),
    ownRows(db, "runs", userId, "created_at, id"),
    ownRows(db, "ledger_entries", userId, "seq"),
  ]);
  return { folders, projects, geometries, simulations, meshes, runs, ledger };
}

/** Every stored file of the user, by its key under their folder, with its size. */
export async function listFiles(files: R2Bucket, userId: string): Promise<{ key: string; bytes: number }[]> {
  const prefix = `owners/${userId}/`;
  const listed: { key: string; bytes: number }[] = [];
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix, cursor, limit: 1000 });
    for (const object of page.objects) listed.push({ key: object.key.slice(prefix.length), bytes: object.size });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return listed;
}
