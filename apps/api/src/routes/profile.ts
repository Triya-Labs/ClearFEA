// SPDX-License-Identifier: AGPL-3.0-or-later
// The profile page's routes (M15.4, ADR-137): the signed-in user's name and picture, the unit
// system their new projects start with, the interface mode their simulations open in (M19.2d),
// whether they were shown the first-run overlay (M19.14a), their sign-in sessions, a download of
// their data, as records alone or with every file they own (M24.4), and the deletion of their
// account with its grace period (M24.4, SPEC 14.5, ADR-278).
// Shapes: packages/spec/schemas/profile.schema.json.

import {
  type DataExport,
  isUnitSystem,
  type ProfileResponse,
  type SignInSessionListResponse,
  type SignOutOthersResponse,
  unitsTable,
  type UserProfile,
  validateAccountDeletionRequest,
  validateProfileChange,
} from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { readBody } from "../body";
import { cancelDeletion, pendingDeletion, requestDeletion } from "../db/accounts";
import { tellDeletionsAfter } from "../deletionNotices";
import {
  changeProfile,
  endOtherSessions,
  exportRecords,
  getProfile,
  listFiles,
  listSessions,
  type ProfileRow,
  pictureKey,
  setPicture,
} from "../db/profile";
import type { StoredNamedFile } from "../db/storedFiles";
import { archiveEntries, archiveLayout } from "../export/archive";
import { zipStream } from "@clearfea/spec";
import { imageInfo } from "../logo";
import { authMode, requireAccountHolder, type SessionEnv } from "../session";
import { providerAuth } from "../session/providers";
import { TOKEN_ACCOUNTS } from "../session/verification";
import { seamOf } from "../seam";

export const profile = new Hono<SessionEnv>();

// A waiting or suspended account may still read and edit its profile and export its data (M18.2, ADR-166).
profile.use("*", requireAccountHolder);

/** Largest picture accepted; it is shown a few dozen pixels wide. */
export const MAX_PICTURE_BYTES = 1000 * 1000;

function profileView(row: ProfileRow, env: SessionEnv["Bindings"]): UserProfile {
  const deletion = pendingDeletion(row.deletionRequestedAt, row.deletionRequestedBy);
  return {
    id: row.id,
    login: row.login,
    name: row.name,
    email: row.email,
    picture: row.pictureAt,
    titleBlock: row.titleBlock,
    // Advanced until the user chooses, so nothing they saw before M19.2d goes (ADR-183).
    interfaceMode: row.interfaceMode ?? "advanced",
    firstRunSeenAt: row.firstRunSeenAt,
    defaultUnitSystem:
      row.defaultUnitSystem !== null && isUnitSystem(row.defaultUnitSystem) ? row.defaultUnitSystem : unitsTable.defaultSystem,
    signIn: authMode(env) === "google" ? "google" : "password",
    createdAt: row.createdAt,
    ...(deletion !== null && { deletion }),
  };
}

async function answer(c: Context<SessionEnv>) {
  const row = await getProfile(c.env.DB, c.var.userId);
  if (row === null) throw new Error("A signed-in user has no row.");
  return c.json({ profile: profileView(row, c.env) } satisfies ProfileResponse);
}

profile.get("/", (c) => answer(c));

profile.patch("/", async (c) => {
  const body = await readBody(c.req.raw, validateProfileChange, "ProfileChange", "profile.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const name = body.value.name?.trim();
  if (name === "") return c.json({ error: "Your name cannot be empty. Type it and save it again." }, 400);
  const { defaultUnitSystem } = body.value;
  if (defaultUnitSystem !== undefined && !isUnitSystem(defaultUnitSystem)) {
    const known = Object.keys(unitsTable.systems).join(", ");
    return c.json({ error: `'${defaultUnitSystem}' is not a unit system. Use one of: ${known}.` }, 400);
  }
  const titleBlock = body.value.titleBlock && {
    preparedBy: body.value.titleBlock.preparedBy.trim(),
    checkedBy: body.value.titleBlock.checkedBy.trim(),
    approvedBy: body.value.titleBlock.approvedBy.trim(),
  };
  await changeProfile(c.env.DB, c.var.userId, {
    name,
    defaultUnitSystem,
    titleBlock,
    interfaceMode: body.value.interfaceMode,
    firstRunSeen: body.value.firstRunSeen,
  });
  return answer(c);
});

profile.put("/picture", async (c) => {
  // Sent as raw bytes like a logo: a cross-site HTML form cannot send this type without the
  // browser asking first.
  if ((c.req.header("Content-Type") ?? "").split(";")[0]?.trim() !== "application/octet-stream") {
    return c.json({ error: "Send the picture as the request body with Content-Type: application/octet-stream." }, 415);
  }
  const tooLarge = `The picture is larger than ${MAX_PICTURE_BYTES / 1e6} MB. Save it smaller (a few hundred pixels wide is plenty) and upload it again.`;
  const declared = Number(c.req.header("Content-Length") ?? Number.NaN);
  if (declared > MAX_PICTURE_BYTES) return c.json({ error: tooLarge }, 413);
  const content = new Uint8Array(await c.req.arrayBuffer());
  if (content.byteLength > MAX_PICTURE_BYTES) return c.json({ error: tooLarge }, 413);
  const info = imageInfo(content);
  if (info === null) {
    return c.json({ error: "The picture must be a PNG or JPEG image. Save it in one of those formats and upload it again." }, 400);
  }
  await c.env.FILES.put(pictureKey(c.var.userId), content, { httpMetadata: { contentType: info.contentType } });
  await setPicture(c.env.DB, c.var.userId, true);
  return answer(c);
});

profile.get("/picture", async (c) => {
  const object = await c.env.FILES.get(pictureKey(c.var.userId));
  if (object === null) return c.json({ error: "You have not uploaded a picture." }, 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "Content-Length": String(object.size),
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

profile.delete("/picture", async (c) => {
  await c.env.FILES.delete(pictureKey(c.var.userId));
  await setPicture(c.env.DB, c.var.userId, false);
  return answer(c);
});

/** The id of the Google session that asked, or null with password sign-in. */
async function currentSessionId(c: Context<SessionEnv>): Promise<string | null> {
  if (authMode(c.env) !== "google") return null;
  const found = await providerAuth(c.env, seamOf(c)).api.getSession({ headers: c.req.raw.headers });
  return found?.session.id ?? null;
}

profile.get("/sessions", async (c) => {
  // Password sign-in (the local test users) keeps no session rows: its cookie is signed, not stored.
  if (authMode(c.env) !== "google") {
    return c.json({ listed: false, sessions: [] } satisfies SignInSessionListResponse);
  }
  const current = await currentSessionId(c);
  const rows = await listSessions(c.env.DB, c.var.userId);
  return c.json({
    listed: true,
    sessions: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      lastActiveAt: row.updatedAt,
      expiresAt: row.expiresAt,
      browser: row.userAgent,
      current: row.id === current,
    })),
  } satisfies SignInSessionListResponse);
});

profile.post("/sessions/sign-out-others", async (c) => {
  // Password sign-in keeps no session rows, so there are none to end.
  const current = await currentSessionId(c);
  if (current === null) return c.json({ ended: 0 } satisfies SignOutOthersResponse);
  const ended = await endOtherSessions(c.env.DB, c.var.userId, current);
  return c.json({ ended } satisfies SignOutOthersResponse);
});

/** Every record ClearFEA keeps about the user, and the files those records name with where each is stored. */
async function exported(c: Context<SessionEnv>): Promise<{ records: DataExport; stored: StoredNamedFile[] }> {
  const row = await getProfile(c.env.DB, c.var.userId);
  if (row === null) throw new Error("A signed-in user has no row.");
  const [records, stored] = await Promise.all([exportRecords(c.env.DB, c.var.userId), listFiles(c.env.DB, c.env.FILES, c.var.userId)]);
  return {
    records: {
      format: 2,
      exportedAt: new Date().toISOString(),
      profile: profileView(row, c.env),
      ...records,
      // Where a file is stored may be another space's folder (M20.3e): only its key below the user's own is shown.
      files: stored.map(({ key, bytes }) => ({ key, bytes })),
    },
    stored,
  };
}

profile.get("/export", async (c) => {
  const { records } = await exported(c);
  const day = records.exportedAt.slice(0, 10);
  return new Response(JSON.stringify(records, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="clearfea-data-${day}.json"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/**
 * Everything the user owns as one ZIP archive (SPEC 14.5, M24.4, ADR-278): records.json, the records
 * download above, and every file those records name, in a folder per project, read from the file
 * store and sent as the archive is written (export/archive.ts, packages/spec/src/zip.ts). An account held to
 * reading, or set to be deleted, may download it.
 */
profile.get("/export/archive", async (c) => {
  const { records, stored } = await exported(c);
  const top = `clearfea-data-${records.exportedAt.slice(0, 10)}`;
  const layout = archiveLayout(records, stored);
  return new Response(zipStream(archiveEntries(c.env.FILES, top, layout, new Date(records.exportedAt))), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${top}.zip"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/** The server's own accounts, which its token signs in and which are nobody's to delete (ADR-104, ADR-181). */
const TOKEN_ACCOUNT_IDS: readonly string[] = Object.values(TOKEN_ACCOUNTS);

/** The address an account signs in with, as it is asked to type it again; a local test user's login. */
function signInName(row: ProfileRow): string {
  return row.email ?? row.login;
}

/**
 * Sets the account to be deleted once 30 days have passed (SPEC 14.5, M24.4, ADR-278), when the
 * body gives the address the user signs in with again; asking again changes nothing. Until then the
 * account is held to reading and may cancel (below); then the daily sweep deletes it
 * (db/accounts.ts). A server's own records are told after the answer (`onAccountDeletion`, M24.12,
 * ADR-288). Answers with the profile, which carries the pending deletion.
 */
profile.post("/deletion", async (c) => {
  const body = await readBody(c.req.raw, validateAccountDeletionRequest, "AccountDeletionRequest", "profile.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  if (TOKEN_ACCOUNT_IDS.includes(c.var.userId)) {
    return c.json({ error: "This account is the server's own, signed in by its token, and cannot be deleted. Nothing was changed." }, 403);
  }
  const row = await getProfile(c.env.DB, c.var.userId);
  if (row === null) throw new Error("A signed-in user has no row.");
  const name = signInName(row);
  if (body.value.confirm.trim().toLowerCase() !== name.trim().toLowerCase()) {
    return c.json(
      { error: `To delete your account, type ${name}, the ${row.email === null ? "login" : "address"} you sign in with, exactly as shown. Nothing was changed.` },
      400,
    );
  }
  if ((await requestDeletion(c.env.DB, c.var.userId)) === null) throw new Error("A signed-in user's account is being deleted.");
  await tellDeletionsAfter(c.env, seamOf(c), new Date(), c.var.userId);
  return answer(c);
});

/**
 * Takes back the deletion the user asked for, while the 30 days have not passed (M24.4, ADR-278),
 * and tells a server's own records after the answer (M24.12, ADR-288).
 */
profile.delete("/deletion", async (c) => {
  if (!(await cancelDeletion(c.env.DB, c.var.userId))) {
    return c.json({ error: "Your account is not set to be deleted, so there is nothing to cancel." }, 409);
  }
  await tellDeletionsAfter(c.env, seamOf(c), new Date(), c.var.userId);
  return answer(c);
});
