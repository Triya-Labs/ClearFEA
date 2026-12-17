// SPDX-License-Identifier: AGPL-3.0-or-later
// An account set to be deleted, as the workbench meets it at sign-in (M24.14, SPEC 14.5, ADR-302):
// the session's user carries when the deletion is due and who asked for it, the user or an admin in
// their place (M24.13, ADR-299), from the sign-in on and until it is cancelled, so that the
// workbench can say so under its title bar; and no first project is made for such an account by
// its first read, nor for one whose deletion the sweep has begun, while an account that has
// projects reads them as before.
import { type SessionUser, validateProfileResponse, validateProjectResponse, validateSessionResponse } from "@clearfea/spec";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { FIRST_PROJECT_NAME, userProject } from "../src/db/projects";
import { NO_PROJECT_WHILE_DELETING } from "../src/routes/projects";

function call(method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie !== "") headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return exports.default.fetch(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function signIn(login: string, password: string): Promise<{ cookie: string; user: SessionUser }> {
  const response = await call("POST", "/api/session", "", { login, password });
  const user = await userFrom(response);
  return { cookie: (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "", user };
}

async function userFrom(response: Response): Promise<SessionUser> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const checked = validateSessionResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.user;
}

const sessionOf = async (cookie: string) => userFrom(await call("GET", "/api/session", cookie));

/** A local test user of the test's own, who signs in with bob's password. */
async function newUser(login: string, email: string): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id, login, name, email, password_hash) SELECT ?, ?, ?, ?, password_hash FROM users WHERE login = 'bob'",
  )
    .bind(id, login, `User ${login}`, email)
    .run();
  return { id, cookie: (await signIn(login, "bob-local")).cookie };
}

async function deleteAfterOf(response: Response): Promise<string> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const checked = validateProfileResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  const deletion = checked.value.profile.deletion;
  if (deletion === undefined) throw new Error("The profile says no deletion.");
  return deletion.deleteAfter;
}

async function projectsOf(userId: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT name FROM projects WHERE owner_id = ? ORDER BY created_at, id").bind(userId).all<{ name: string }>();
  return results.map((row) => row.name);
}

let alice = "";

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  // alice is the admin: ADMIN_EMAIL names her (vitest.config.ts) and she is the first to sign in.
  alice = (await signIn("alice", "alice-local")).cookie;
});

describe("the session of an account set to be deleted", () => {
  it("says when and that the user asked, from the sign-in on, until it is cancelled", async () => {
    const carol = await newUser("carol", "carol.person@example.test");
    expect((await sessionOf(carol.cookie)).deletion).toBeUndefined();

    const deleteAfter = await deleteAfterOf(await call("POST", "/api/profile/deletion", carol.cookie, { confirm: "carol.person@example.test" }));
    expect((await sessionOf(carol.cookie)).deletion).toEqual({ deleteAfter, requestedBy: "user" });
    // A new sign-in is told the same, in the answer that signs it in.
    expect((await signIn("carol", "bob-local")).user.deletion).toEqual({ deleteAfter, requestedBy: "user" });

    expect((await call("DELETE", "/api/profile/deletion", carol.cookie)).status).toBe(200);
    const after = await sessionOf(carol.cookie);
    expect(after.deletion).toBeUndefined();
    expect(Object.keys(after)).not.toContain("deletion");
  });

  it("says an admin asked when an admin did, and the user's when they ask themselves", async () => {
    const dan = await newUser("dan", "dan.person@example.test");
    const asked = await call("POST", `/api/admin/users/${dan.id}/deletion`, alice, { confirm: "dan.person@example.test", reason: "Written request, checked by reply." });
    expect(asked.status, await asked.clone().text()).toBe(200);
    const byAdmin = (await sessionOf(dan.cookie)).deletion;
    expect(byAdmin?.requestedBy).toBe("admin");
    expect(Date.parse(byAdmin?.deleteAfter ?? "") - Date.now()).toBeGreaterThan(29 * 86_400_000);

    // Asking themselves makes it theirs, with the same date (ADR-299 item 3).
    const own = await deleteAfterOf(await call("POST", "/api/profile/deletion", dan.cookie, { confirm: "dan.person@example.test" }));
    expect(own).toBe(byAdmin?.deleteAfter);
    expect((await sessionOf(dan.cookie)).deletion).toEqual({ deleteAfter: own, requestedBy: "user" });
  });
});

describe("the first project of an account set to be deleted", () => {
  it("is not made by its reads, and is made once the deletion is cancelled", async () => {
    const erin = await newUser("erin", "erin.person@example.test");
    await deleteAfterOf(await call("POST", "/api/profile/deletion", erin.cookie, { confirm: "erin.person@example.test" }));

    const home = await call("GET", "/api/projects", erin.cookie);
    expect(home.status, await home.clone().text()).toBe(200);
    expect(((await home.json()) as { projects: unknown[] }).projects).toEqual([]);
    const oldest = await call("GET", "/api/project", erin.cookie);
    expect(oldest.status).toBe(404);
    expect(((await oldest.json()) as { error: string }).error).toBe(NO_PROJECT_WHILE_DELETING);
    expect(await projectsOf(erin.id)).toEqual([]);

    expect((await call("DELETE", "/api/profile/deletion", erin.cookie)).status).toBe(200);
    expect((await call("GET", "/api/projects", erin.cookie)).status).toBe(200);
    expect(await projectsOf(erin.id)).toEqual([FIRST_PROJECT_NAME]);
  });

  it("leaves an account that has projects reading them as before", async () => {
    const frank = await newUser("frank", "frank.person@example.test");
    expect((await call("GET", "/api/projects", frank.cookie)).status).toBe(200);
    expect(await projectsOf(frank.id)).toEqual([FIRST_PROJECT_NAME]);
    await deleteAfterOf(await call("POST", "/api/profile/deletion", frank.cookie, { confirm: "frank.person@example.test" }));

    const oldest = await call("GET", "/api/project", frank.cookie);
    const text = await oldest.text();
    expect(oldest.status, text).toBe(200);
    const checked = validateProjectResponse(JSON.parse(text));
    if (!checked.ok) throw new Error(checked.errors.join(" "));
    expect(checked.value.project.name).toBe(FIRST_PROJECT_NAME);
    expect(await projectsOf(frank.id)).toEqual([FIRST_PROJECT_NAME]);
  });

  it("is not made when the only project is in the trash", async () => {
    const gina = await newUser("gina", "gina.person@example.test");
    expect((await call("GET", "/api/projects", gina.cookie)).status).toBe(200);
    await env.DB.prepare("UPDATE projects SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE owner_id = ?").bind(gina.id).run();
    await deleteAfterOf(await call("POST", "/api/profile/deletion", gina.cookie, { confirm: "gina.person@example.test" }));
    expect((await call("GET", "/api/projects", gina.cookie)).status).toBe(200);
    expect(await projectsOf(gina.id)).toEqual([FIRST_PROJECT_NAME]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE owner_id = ? AND deleted_at IS NULL").bind(gina.id).first("n"))).toBe(0);
  });

  it("is not made in the statement that would make it once the deletion is asked for or begun", async () => {
    // As a read that passed the sign-in gate before the change, which the gate no longer sees.
    const asked = await newUser("hal", "hal.person@example.test");
    await env.DB.prepare("UPDATE users SET deletion_requested_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").bind(asked.id).run();
    expect(await userProject(env.DB, asked.id)).toBeNull();
    const begun = await newUser("ivy", "ivy.person@example.test");
    await env.DB.prepare(
      "UPDATE users SET deletion_requested_at = '2026-11-01T00:00:00.000Z', deleted_at = '2026-12-01T00:00:00.000Z', email = NULL WHERE id = ?",
    )
      .bind(begun.id)
      .run();
    expect(await userProject(env.DB, begun.id)).toBeNull();
    expect(await projectsOf(asked.id)).toEqual([]);
    expect(await projectsOf(begun.id)).toEqual([]);

    // An account not set to be deleted gets its first project, as before.
    const kept = await newUser("jo", "jo.person@example.test");
    expect((await userProject(env.DB, kept.id))?.name).toBe(FIRST_PROJECT_NAME);
  });
});
