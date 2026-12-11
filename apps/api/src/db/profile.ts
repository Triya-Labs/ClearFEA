// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's profile (M15.4, ADR-137): their name and picture, the unit system their
// new projects start with, the interface mode their simulations open in (M19.2d), when they were
// shown the first-run overlay (M19.14a), their Google sign-in sessions, and every record kept about them for
// the data download. Every query is the user's own: the user's row and sessions by their id, the
// records of their personal space through the policy (db/policy.ts, M19.4b), and their ledger
// entries by their id (the usage ledger is the account's, ADR-174 item 3).

import { type DefaultTitleBlock, type InterfaceMode, validateDefaultTitleBlock } from "@clearfea/spec";
import { scope } from "./policy";

export interface ProfileRow {
  id: string;
  login: string;
  name: string;
  email: string | null;
  defaultUnitSystem: string | null;
  pictureAt: string | null;
  titleBlock: DefaultTitleBlock;
  /** The mode the user's simulations open in; null until they choose (migration 0045, ADR-183). */
  interfaceMode: InterfaceMode | null;
  /** When the user was shown the first-run overlay, or chose not to follow it; null until then (migration 0049, ADR-197). */
  firstRunSeenAt: string | null;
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

/** Where a user's profile picture is stored: under the user's id, since it is the user's and no space's (ADR-174 item 3). */
export function pictureKey(userId: string): string {
  return `owners/${userId}/profile/picture`;
}

export async function getProfile(db: D1Database, userId: string): Promise<ProfileRow | null> {
  const row = await db
    .prepare(
      `SELECT id, login, name, email, default_unit_system AS defaultUnitSystem, picture_at AS pictureAt,
              title_block AS titleBlock, interface_mode AS interfaceMode, first_run_seen_at AS firstRunSeenAt,
              created_at AS createdAt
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
 * Changes the user's name, the unit system of their new projects, the names of their new report
 * title blocks or the mode their simulations open in, or records that they were shown the
 * first-run overlay; a field left out stays. The first-run overlay keeps the first time it was
 * recorded, and nothing takes it back (ADR-197).
 */
export async function changeProfile(
  db: D1Database,
  userId: string,
  change: {
    name?: string;
    defaultUnitSystem?: string;
    titleBlock?: DefaultTitleBlock;
    interfaceMode?: InterfaceMode;
    firstRunSeen?: true;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE users SET name = COALESCE(?, name), default_unit_system = COALESCE(?, default_unit_system),
              title_block = COALESCE(?, title_block), interface_mode = COALESCE(?, interface_mode),
              first_run_seen_at = COALESCE(first_run_seen_at, CASE WHEN ? THEN ${NOW} END), updated_at = ${NOW}
        WHERE id = ?`,
    )
    .bind(
      change.name ?? null,
      change.defaultUnitSystem ?? null,
      change.titleBlock === undefined ? null : JSON.stringify(change.titleBlock),
      change.interfaceMode ?? null,
      change.firstRunSeen === true ? 1 : 0,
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

/** The space-owned tables the data download holds, each with the order of its rows. */
const EXPORTED = {
  folders: "SELECT * FROM folders WHERE space_id = ? ORDER BY created_at, id",
  projects: "SELECT * FROM projects WHERE space_id = ? ORDER BY created_at, id",
  geometries: "SELECT * FROM geometries WHERE space_id = ? ORDER BY created_at, id",
  simulations: "SELECT * FROM simulations WHERE space_id = ? ORDER BY created_at, id",
  meshes: "SELECT * FROM meshes WHERE space_id = ? ORDER BY created_at, id",
  runs: "SELECT * FROM runs WHERE space_id = ? ORDER BY created_at, id",
} as const;

/**
 * A table's rows of the user's space, whole but for the space column: the download is of one
 * space, the user's personal one, whose id is the user's own, so the column would repeat that id
 * on every row (ADR-177 item 6).
 */
async function spaceRows(db: D1Database, table: keyof typeof EXPORTED, userId: string): Promise<Record<string, unknown>[]> {
  const { results } = await db.prepare(EXPORTED[table]).bind(scope(userId, "read")).all<Record<string, unknown>>();
  return results.map(({ space_id: _space, ...row }) => parsed(row));
}

/** The user's ledger entries, whole: the usage ledger is counted per account, not per space. */
async function ledgerRows(db: D1Database, userId: string): Promise<Record<string, unknown>[]> {
  const { results } = await db
    .prepare("SELECT * FROM ledger_entries WHERE owner_id = ? ORDER BY seq")
    .bind(userId)
    .all<Record<string, unknown>>();
  return results.map(parsed);
}

/** Every record ClearFEA keeps about the user, table by table, for the data download. */
export async function exportRecords(db: D1Database, userId: string) {
  const [folders, projects, geometries, simulations, meshes, runs, ledger] = await Promise.all([
    spaceRows(db, "folders", userId),
    spaceRows(db, "projects", userId),
    spaceRows(db, "geometries", userId),
    spaceRows(db, "simulations", userId),
    spaceRows(db, "meshes", userId),
    spaceRows(db, "runs", userId),
    ledgerRows(db, userId),
  ]);
  return { folders, projects, geometries, simulations, meshes, runs, ledger };
}

/** Every stored file of the space the user acts in, by its key under the space's folder, with its size. */
export async function listFiles(files: R2Bucket, userId: string): Promise<{ key: string; bytes: number }[]> {
  const prefix = `owners/${scope(userId, "read")}/`;
  const listed: { key: string; bytes: number }[] = [];
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix, cursor, limit: 1000 });
    for (const object of page.objects) listed.push({ key: object.key.slice(prefix.length), bytes: object.size });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return listed;
}
