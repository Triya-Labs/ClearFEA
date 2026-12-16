// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-only share links of runs (M8.7, ADR-083). Functions used on behalf of a user take the
// user's id and scope their statements to the space the policy gives (db/policy.ts, M19.4b).
// resolveShareLink is the one lookup without a user id: the link's token is the credential, and
// it answers only the run the token was made for and the link's owner, as whom the caller
// then reads the run through the same scoped functions. Only the token's hash is stored.

import type { ShareLinkView } from "@clearfea/spec";
import { scope } from "./policy";

/** The form of a token: 32 random bytes in base64url without padding. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A new random token. */
export function newShareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** The stored form of a token: its SHA-256 in lower-case hex. */
export async function hashShareToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The run's active share link, or null when it has none or the run is not the user's. */
export async function getShareLink(db: D1Database, userId: string, runId: string): Promise<ShareLinkView | null> {
  const row = await db
    .prepare("SELECT created_at FROM share_links WHERE run_id = ? AND space_id = ?")
    .bind(runId, scope(userId, "read"))
    .first<{ created_at: string }>();
  return row === null ? null : { createdAt: row.created_at };
}

/**
 * Makes a share link for one of the user's succeeded runs with the token's hash, replacing the
 * run's earlier link, which stops working. The insert checks the run's owner and status in the
 * same statement; returns null when it is not the user's succeeded run.
 */
export async function createShareLink(
  db: D1Database,
  userId: string,
  runId: string,
  token: string,
): Promise<ShareLinkView | null> {
  const hash = await hashShareToken(token);
  const space = scope(userId, "write");
  const result = await db
    .prepare(
      `INSERT INTO share_links (run_id, owner_id, space_id, token_hash)
       SELECT id, owner_id, ?, ? FROM runs WHERE id = ? AND space_id = ? AND status = 'succeeded'
       ON CONFLICT (run_id) DO UPDATE SET token_hash = excluded.token_hash,
                                          created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                                    WHERE share_links.space_id = excluded.space_id`,
    )
    .bind(space, hash, runId, space)
    .run();
  if (result.meta.changes !== 1) return null;
  return getShareLink(db, userId, runId);
}

/** Revokes the run's share link, if it has one; returns whether one was revoked. */
export async function revokeShareLink(db: D1Database, userId: string, runId: string): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM share_links WHERE run_id = ? AND space_id = ?")
    .bind(runId, scope(userId, "write"))
    .run();
  return result.meta.changes > 0;
}

/**
 * The run an active link's token opens and the link's owner, or null for a revoked, replaced or
 * unknown token, or one of an account set to be deleted. No user acts here, so no space is
 * compared: the token is the credential. The caller reads the run as the link's owner, through
 * the policy like any read of theirs. A link
 * takes its owner from its run (`createShareLink`), so that is the user who made the run, who
 * is also the one who shared it for as long as every space has one member.
 */
export async function resolveShareLink(
  db: D1Database,
  token: string,
): Promise<{ ownerId: string; runId: string } | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  // A link of an account set to be deleted, or deleted, opens nothing (M24.4, ADR-278); one whose
  // deletion is cancelled opens its run again.
  const row = await db
    .prepare(
      `SELECT l.owner_id, l.run_id FROM share_links l JOIN users u ON u.id = l.owner_id
        WHERE l.token_hash = ? AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL`,
    )
    .bind(await hashShareToken(token))
    .first<{ owner_id: string; run_id: string }>();
  return row === null ? null : { ownerId: row.owner_id, runId: row.run_id };
}
