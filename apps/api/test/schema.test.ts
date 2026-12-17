// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

async function columns(table: string): Promise<string[]> {
  const { results } = await env.DB.prepare(`PRAGMA table_info(${table})`).all<{
    name: string;
  }>();
  return results.map((row) => row.name);
}

describe("migration 0001", () => {
  it("creates users and projects", async () => {
    // password_hash is added by migration 0003; email to updated_at by 0022 (Google sign-in);
    // folder_id to thumbnail_at by 0029 (projects home); default_unit_system to title_block by
    // 0039 (profile page); space_id by 0042 (spaces, ADR-174); interface_mode by 0045 (Simple and
    // Advanced modes, ADR-183); role by 0047 (the admin role, ADR-186); a project's description by
    // 0048 (ADR-188); first_run_seen_at by 0049 (the first-run overlay, ADR-197); a project's
    // thumbnail_key by 0055 (files stored once, ADR-227); the three times of an account's deletion
    // by 0053 (M24.4, ADR-278), applied after 0058 on a database that had them; who asked for it
    // by 0062 (M24.13, ADR-299).
    expect(await columns("users")).toEqual([
      "id",
      "login",
      "name",
      "created_at",
      "password_hash",
      "email",
      "email_verified",
      "image",
      "updated_at",
      "default_unit_system",
      "picture_at",
      "title_block",
      "interface_mode",
      "role",
      "first_run_seen_at",
      "deletion_requested_at",
      "deleted_at",
      "purged_at",
      "deletion_requested_by",
    ]);
    expect(await columns("projects")).toEqual([
      "id",
      "owner_id",
      "name",
      "default_unit_system",
      "visibility",
      "created_at",
      "updated_at",
      "folder_id",
      "deleted_at",
      "last_opened_at",
      "thumbnail_at",
      "space_id",
      "description",
      "thumbnail_key",
    ]);
  });

  it("rejects a project whose owner does not exist", async () => {
    await env.DB.exec("PRAGMA foreign_keys = ON");
    const insert = env.DB.prepare(
      "INSERT INTO projects (id, owner_id, name) VALUES ('p1', 'nobody', 'Bracket')",
    );
    await expect(insert.run()).rejects.toThrow(/FOREIGN KEY/);
  });

  it("keeps the R2 binding usable", async () => {
    await env.FILES.put("probe.txt", "hello");
    const object = await env.FILES.get("probe.txt");
    expect(await object?.text()).toBe("hello");
  });
});
