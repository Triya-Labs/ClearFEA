// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's profile (M15.4, ADR-137): their name and picture, the unit system their
// new projects start with, the interface mode their simulations open in (M19.2d), when they were
// shown the first-run overlay (M19.14a), their Google sign-in sessions, and every record kept about them for
// the data download. Every query is the user's own: the user's row and sessions by their id, the
// records of their personal space through the policy (db/policy.ts, M19.4b), and their ledger
// entries by their id (the usage ledger is the account's, ADR-174 item 3).

import { type DefaultTitleBlock, type InterfaceMode, validateDefaultTitleBlock } from "@clearfea/spec";
import { scope } from "./policy";
import { type StoredNamedFile, storedNamedFiles } from "./storedFiles";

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
  /** When the account's deletion was asked for; null unless it was (migration 0053, ADR-278). */
  deletionRequestedAt: string | null;
  /** The admin who asked for it in the user's place; null when the user asked (migration 0062, ADR-299). */
  deletionRequestedBy: string | null;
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
              created_at AS createdAt, deletion_requested_at AS deletionRequestedAt, deletion_requested_by AS deletionRequestedBy
         FROM users WHERE id = ? AND deleted_at IS NULL`,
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
        WHERE id = ? AND deleted_at IS NULL`,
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
    .prepare(`UPDATE users SET picture_at = ${stored ? NOW : "NULL"}, updated_at = ${NOW} WHERE id = ? AND deleted_at IS NULL`)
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
 * The space-owned tables the data download holds, each with the order of its rows: every one but
 * the jobs, which are the server's record of the work done, not a record the user made (M24.4,
 * ADR-278). A share link's token hash is left out: the token is the credential, and the user can
 * make a new link.
 */
const EXPORTED = {
  folders: "SELECT * FROM folders WHERE space_id = ? ORDER BY created_at, id",
  projects: "SELECT * FROM projects WHERE space_id = ? ORDER BY created_at, id",
  geometries: "SELECT * FROM geometries WHERE space_id = ? ORDER BY created_at, id",
  preparations: "SELECT * FROM preparations WHERE space_id = ? ORDER BY geometry_id, number",
  preparationNames: "SELECT * FROM preparation_names WHERE space_id = ? ORDER BY preparation_id",
  mappingReports: "SELECT * FROM mapping_reports WHERE space_id = ? ORDER BY created_at, id",
  simulations: "SELECT * FROM simulations WHERE space_id = ? ORDER BY created_at, id",
  simulationMeshes: "SELECT * FROM simulation_meshes WHERE space_id = ? ORDER BY simulation_id, mesh_key",
  meshes: "SELECT * FROM meshes WHERE space_id = ? ORDER BY created_at, id",
  runs: "SELECT * FROM runs WHERE space_id = ? ORDER BY created_at, id",
  materials: "SELECT * FROM materials WHERE space_id = ? ORDER BY created_at, id",
  views: "SELECT * FROM views WHERE space_id = ? ORDER BY created_at, id",
  reportOptions: "SELECT * FROM report_options WHERE space_id = ? ORDER BY simulation_id",
  reportBranding: "SELECT * FROM report_branding WHERE space_id = ? ORDER BY owner_id",
  reportFigures: "SELECT * FROM report_figures WHERE space_id = ? ORDER BY run_id, position, kind, item",
  shareLinks: "SELECT run_id, owner_id, created_at, space_id FROM share_links WHERE space_id = ? ORDER BY created_at, run_id",
} as const;

/**
 * A table's rows of the user's space, whole but for the space column: the download is of one
 * space, the user's personal one, whose id is the user's own, so the column would repeat that id
 * on every row (ADR-177 item 6).
 */
async function spaceRows(db: D1Database, table: keyof typeof EXPORTED, userId: string): Promise<Record<string, unknown>[]> {
  const { results } = await db.prepare(EXPORTED[table]).bind(scope(userId, "read")).all<Record<string, unknown>>();
  // Where a record's files are stored is the server's, and may be another space's folder (M20.3e).
  return results.map(({ space_id: _space, step_key: _step, files_at: _at, thumbnail_key: _thumbnail, ...row }) => parsed(row));
}

/** The user's ledger entries, whole: the usage ledger is counted per account, not per space. */
async function ledgerRows(db: D1Database, userId: string): Promise<Record<string, unknown>[]> {
  const { results } = await db
    .prepare("SELECT * FROM ledger_entries WHERE owner_id = ? ORDER BY seq")
    .bind(userId)
    .all<Record<string, unknown>>();
  return results.map(parsed);
}

type ExportedTables = { [table in keyof typeof EXPORTED]: Record<string, unknown>[] };

/** Every record ClearFEA keeps about the user, table by table, for the data download. */
export async function exportRecords(db: D1Database, userId: string): Promise<ExportedTables & { ledger: Record<string, unknown>[] }> {
  const tables = Object.keys(EXPORTED) as (keyof typeof EXPORTED)[];
  const [ledger, ...rows] = await Promise.all([ledgerRows(db, userId), ...tables.map((table) => spaceRows(db, table, userId))]);
  return { ...(Object.fromEntries(tables.map((table, i) => [table, rows[i] ?? []])) as ExportedTables), ledger };
}

/**
 * Every stored file the records of the space the user acts in name, by its key under the space's
 * folder (the key it would have there when a record names another's, M20.3e), with its size, and
 * the key it is stored under, for the archive to read it by (M24.4, ADR-278).
 */
export async function listFiles(db: D1Database, files: R2Bucket, userId: string): Promise<StoredNamedFile[]> {
  return storedNamedFiles(db, files, userId);
}
