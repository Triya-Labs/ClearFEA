// SPDX-License-Identifier: AGPL-3.0-or-later
// An account's deletion asked for by an admin in its user's place (M24.13, SPEC 14.5, 16.1 item 2,
// ADR-299; migration 0062), for a person who asked the server's operator and cannot sign in. The
// admin alone reaches it, with a reason and the account's address typed again; it is the user's own
// deletion from there: the same 30 days held to reading, the same notice to a server's own records
// (`onAccountDeletion`, ADR-288), one audit event, and the same sweep, which takes the address out of
// the admin's event too. Asking again changes nothing. The user may cancel it as their own; an
// admin may cancel one an admin asked for, never one the user asked for. Neither the admin's own
// account, the server's own accounts nor the last admin is deleted this way. And the migration's
// undo script.
import { type AdminResponse, type AdminUser, type UserProfile, validateAdminResponse, validateProfileResponse } from "@clearfea/spec";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/buildWorker";
import { DELETED_ADDRESS, DELETED_NAME, DELETION_GRACE_DAYS, purgeDeletedAccounts, requestDeletion } from "../src/db/accounts";
import { adminActionEvent } from "../src/db/events";
import { SYSTEM_ACCOUNT_ID } from "../src/db/policy";
import { type AccountDeletion, type Extensions, openDefaults } from "../src/extensions";
import { REASON_WANTED } from "../src/routes/admin";
import { VERIFICATION_USER_ID } from "../src/session/verification";

const DAY_MS = 86_400_000;

const SCRIPTS = import.meta.glob("../scripts/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function script(name: string): string[] {
  const text = SCRIPTS[`../scripts/${name}`];
  if (text === undefined) throw new Error(`apps/api/scripts/${name} is missing.`);
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

/** What a server's own records were told, through an app built with a recording hook. */
const told: AccountDeletion[] = [];
const ext: Extensions = {
  ...openDefaults,
  hooks: {
    ...openDefaults.hooks,
    async onAccountDeletion(_env, deletion) {
      told.push(deletion);
    },
  },
};
const built = buildApp(ext);

/** A request with no execution context, so that the hook runs before the answer. */
function call(method: string, path: string, cookie = "", body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie !== "") headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return Promise.resolve(
    built.fetch(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env),
  );
}

async function cookieOf(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", "", { login, password });
  expect(response.status, await response.clone().text()).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

interface Person {
  id: string;
  email: string | null;
  cookie: string;
}

/** A local test user of the test's own, who signs in with bob's password. */
async function newUser(login: string, email: string | null, role: "user" | "admin" = "user"): Promise<Person> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id, login, name, email, role, password_hash) SELECT ?, ?, ?, ?, ?, password_hash FROM users WHERE login = 'bob'",
  )
    .bind(id, login, `User ${login}`, email, role)
    .run();
  return { id, email, cookie: await cookieOf(login, "bob-local") };
}

async function errorOf(response: Response, status: number): Promise<string> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return (JSON.parse(text) as { error: string }).error;
}

async function adminView(response: Response): Promise<AdminResponse> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const checked = validateAdminResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

function userIn(view: AdminResponse, id: string): AdminUser {
  const user = view.users.find((entry) => entry.id === id);
  if (user === undefined) throw new Error(`The Users tab lists no ${id}.`);
  return user;
}

async function profileOf(person: Person): Promise<UserProfile> {
  const response = await call("GET", "/api/profile", person.cookie);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const checked = validateProfileResponse(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value.profile;
}

const ask = (admin: string, person: { id: string }, body: unknown) => call("POST", `/api/admin/users/${person.id}/deletion`, admin, body);
const takeBack = (admin: string, person: { id: string }, body: unknown) => call("DELETE", `/api/admin/users/${person.id}/deletion`, admin, body);

interface UserState {
  deletion_requested_at: string | null;
  deletion_requested_by: string | null;
  deleted_at: string | null;
}

async function stateOf(id: string): Promise<UserState> {
  const row = await env.DB.prepare("SELECT deletion_requested_at, deletion_requested_by, deleted_at FROM users WHERE id = ?").bind(id).first<UserState>();
  if (row === null) throw new Error(`No user ${id}.`);
  return row;
}

interface AuditEvent {
  user_id: string;
  message: string;
  detail: Record<string, unknown>;
}

async function deletionEvents(id: string): Promise<AuditEvent[]> {
  const { results } = await env.DB.prepare(
    `SELECT user_id, message, detail FROM events
      WHERE kind = 'admin_action' AND json_extract(detail, '$.action') IN ('account_deletion', 'account_deletion_cancel')
        AND json_extract(detail, '$.user') = ? ORDER BY id`,
  )
    .bind(id)
    .all<{ user_id: string; message: string; detail: string }>();
  return results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as Record<string, unknown> }));
}

const toldAbout = (id: string) => told.filter((deletion) => deletion.userId === id);

let alice = "";
let aliceId = "";
let bob = "";

beforeAll(async () => {
  await env.DB.batch(env.TEST_SEED.flatMap((file) => file.queries).map((sql) => env.DB.prepare(sql)));
  // alice is the admin: ADMIN_EMAIL names her (vitest.config.ts) and she is the first to sign in.
  alice = await cookieOf("alice", "alice-local");
  bob = await cookieOf("bob", "bob-local");
  aliceId = (await env.DB.prepare("SELECT id, role FROM users WHERE login = 'alice'").first<{ id: string; role: string }>())?.id ?? "";
  expect(await env.DB.prepare("SELECT role FROM users WHERE id = ?").bind(aliceId).first("role")).toBe("admin");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("an admin asks for another user's account to be deleted", () => {
  it("is answered to nobody but an admin: a user and a visitor are refused, and nothing changes", async () => {
    const carol = await newUser("carol", "carol@example.test");
    const body = { confirm: "carol@example.test", reason: "Asked by email." };
    expect(await errorOf(await ask(bob, carol, body), 404)).toBe("There is no such page.");
    expect((await ask("", carol, body)).status).toBe(401);
    expect(await errorOf(await takeBack(bob, carol, { reason: "Asked by email." }), 404)).toBe("There is no such page.");
    expect((await takeBack("", carol, { reason: "Asked by email." })).status).toBe(401);
    expect(await stateOf(carol.id)).toEqual({ deletion_requested_at: null, deletion_requested_by: null, deleted_at: null });
    expect(toldAbout(carol.id)).toEqual([]);
    expect(await deletionEvents(carol.id)).toEqual([]);
  });

  it("demands a reason and the account's address typed again, and changes nothing without them", async () => {
    const dan = await newUser("dan", "Dan.Person@Example.test");
    expect(await errorOf(await ask(alice, dan, { confirm: "dan.person@example.test" }), 400)).toBe(REASON_WANTED);
    expect(await errorOf(await ask(alice, dan, { confirm: "dan.person@example.test", reason: "   " }), 400)).toBe(REASON_WANTED);
    expect(await errorOf(await ask(alice, dan, { reason: "Asked by email." }), 400)).toContain("Type the address the account signs in with");
    const wrong = await errorOf(await ask(alice, dan, { confirm: "dan@example.test", reason: "Asked by email." }), 400);
    expect(wrong).toContain("type Dan.Person@Example.test, the address it signs in with");
    expect(wrong).toContain("Nothing was changed.");
    expect(await stateOf(dan.id)).toEqual({ deletion_requested_at: null, deletion_requested_by: null, deleted_at: null });
    expect(toldAbout(dan.id)).toEqual([]);
    expect(await deletionEvents(dan.id)).toEqual([]);
  });

  it("sets the user's own deletion: the same 30 days, held to reading, the same notice, and one audit event", async () => {
    // The user's own request, for the shape a server's own records are told.
    const erin = await newUser("erin", "erin@example.test");
    const own = await call("POST", "/api/profile/deletion", erin.cookie, { confirm: "erin@example.test" });
    expect(own.status, await own.clone().text()).toBe(200);
    const [ownNotice] = toldAbout(erin.id);

    const fay = await newUser("fay", "Fay@Example.test");
    const before = Date.now();
    const view = await adminView(await ask(alice, fay, { confirm: " fay@example.test ", reason: "Written request of 2026-12-15." }));
    const deletion = userIn(view, fay.id).deletion;
    if (deletion === undefined) throw new Error("The Users tab shows no deletion.");
    expect(deletion).toEqual({ requestedAt: expect.any(String), deleteAfter: expect.any(String), requestedBy: "admin", deletedAt: null });
    expect(Date.parse(deletion.requestedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(deletion.deleteAfter) - Date.parse(deletion.requestedAt)).toBe(DELETION_GRACE_DAYS * DAY_MS);
    expect(await stateOf(fay.id)).toEqual({ deletion_requested_at: deletion.requestedAt, deletion_requested_by: aliceId, deleted_at: null });

    // The same notice as the user's own, with the same keys, told once.
    expect(toldAbout(fay.id)).toEqual([{ moment: "requested", userId: fay.id, at: deletion.requestedAt, deleteAfter: deletion.deleteAfter }]);
    expect(Object.keys(toldAbout(fay.id)[0] ?? {}).sort()).toEqual(Object.keys(ownNotice ?? {}).sort());

    // The account is held to reading, with words that say an admin asked, and may cancel.
    const profile = await profileOf(fay);
    expect(profile.deletion).toEqual({ requestedAt: deletion.requestedAt, deleteAfter: deletion.deleteAfter, requestedBy: "admin" });
    expect((await profileOf(erin)).deletion?.requestedBy).toBe("user");
    const held = await errorOf(await call("POST", "/api/projects", fay.cookie, { name: "New", folderId: null }), 403);
    expect(held).toContain("The site's administrator set your account to be deleted after");
    expect(held).toContain("cancel the deletion on your Profile page");
    expect((await call("GET", "/api/projects", fay.cookie)).status).toBe(200);

    // One audit event, by the admin, with the reason, naming the account by id and address.
    const events = await deletionEvents(fay.id);
    expect(events).toEqual([
      {
        user_id: aliceId,
        message: expect.stringContaining("Set the account of Fay@Example.test to be deleted after"),
        detail: { action: "account_deletion", user: fay.id, deleteAfter: deletion.deleteAfter, reason: "Written request of 2026-12-15." },
      },
    ]);
  });

  it("changes nothing when asked again, by the admin or the user: one notice, one event, the first time kept", async () => {
    const gus = await newUser("gus", "gus@example.test");
    const first = userIn(await adminView(await ask(alice, gus, { confirm: "gus@example.test", reason: "By letter." })), gus.id).deletion;
    const again = userIn(await adminView(await ask(alice, gus, { confirm: "gus@example.test", reason: "By letter, again." })), gus.id).deletion;
    expect(again).toEqual(first);
    expect(toldAbout(gus.id)).toHaveLength(1);
    expect(await deletionEvents(gus.id)).toHaveLength(1);
    expect((await stateOf(gus.id)).deletion_requested_by).toBe(aliceId);
  });

  it("is refused for the admin's own account, the server's own accounts, an unknown one, and changes nothing", async () => {
    const own = await errorOf(await ask(alice, { id: aliceId }, { confirm: "alice@clearfea.test", reason: "Leaving." }), 403);
    expect(own).toContain("This is your own account. Ask for its deletion on your Profile page");
    expect(await stateOf(aliceId)).toMatchObject({ deletion_requested_at: null });
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'verification', 'Verification') ON CONFLICT (id) DO NOTHING").bind(VERIFICATION_USER_ID),
      env.DB.prepare("INSERT INTO users (id, login, name) VALUES (?, 'system', 'System') ON CONFLICT (id) DO NOTHING").bind(SYSTEM_ACCOUNT_ID),
    ]);
    for (const id of [VERIFICATION_USER_ID, SYSTEM_ACCOUNT_ID]) {
      expect(await errorOf(await ask(alice, { id }, { confirm: id === SYSTEM_ACCOUNT_ID ? "system" : "verification", reason: "Tidy." }), 403)).toContain(
        "the server's own",
      );
      expect(await stateOf(id)).toMatchObject({ deletion_requested_at: null });
    }
    expect(await errorOf(await ask(alice, { id: "no-such-user" }, { confirm: "x@example.test", reason: "Tidy." }), 404)).toBe(
      "There is no such user. Reload the Users tab and try again.",
    );
    expect(told.filter((deletion) => [aliceId, VERIFICATION_USER_ID, SYSTEM_ACCOUNT_ID].includes(deletion.userId))).toEqual([]);
  });

  it("may set another admin's account to be deleted, but never leaves the server without an admin", async () => {
    const hal = await newUser("hal", "hal@example.test", "admin");
    const halAdmin = hal.cookie;
    const ida = await newUser("ida", "ida@example.test", "admin");
    // Another admin stays (alice, and hal): ida's deletion is asked for.
    expect(userIn(await adminView(await ask(alice, ida, { confirm: "ida@example.test", reason: "Left the team." })), ida.id).deletion?.requestedBy).toBe(
      "admin",
    );
    // Two admins at once asking for each other's deletion: the statement of the second finds no
    // other admin who is not set to be deleted, and writes nothing. (The gate holds a held admin
    // back from the route itself; this is the race past it.)
    await env.DB.prepare("UPDATE users SET deletion_requested_at = ? WHERE id = ?").bind(new Date().toISOString(), aliceId).run();
    const audit = adminActionEvent(aliceId, "Set the account of hal@example.test to be deleted.", { action: "account_deletion", user: hal.id }, { reason: "Race." });
    expect(await requestDeletion(env.DB, hal.id, new Date().toISOString(), { adminId: aliceId, audit })).toBeNull();
    expect(await stateOf(hal.id)).toEqual({ deletion_requested_at: null, deletion_requested_by: null, deleted_at: null });
    expect(await deletionEvents(hal.id)).toEqual([]);
    expect(toldAbout(hal.id)).toEqual([]);
    await env.DB.prepare("UPDATE users SET deletion_requested_at = NULL WHERE id = ?").bind(aliceId).run();
    // With alice an admin again, hal is asked for, and hal cannot ask for alice's in turn: a held
    // admin may read the dashboard and act on nothing.
    await adminView(await ask(alice, hal, { confirm: "hal@example.test", reason: "Left the team." }));
    expect(await errorOf(await ask(halAdmin, { id: aliceId }, { confirm: "alice@clearfea.test", reason: "Back at you." }), 403)).toContain(
      "The site's administrator set your account to be deleted after",
    );
    expect((await call("GET", "/api/admin", halAdmin)).status).toBe(200);
  });
});

describe("taking it back", () => {
  it("is the user's, from their Profile page, as for their own request, with the same notice", async () => {
    const jo = await newUser("jo", "jo@example.test");
    await adminView(await ask(alice, jo, { confirm: "jo@example.test", reason: "By phone." }));
    const cancelled = await call("DELETE", "/api/profile/deletion", jo.cookie);
    expect(cancelled.status, await cancelled.clone().text()).toBe(200);
    expect(await stateOf(jo.id)).toEqual({ deletion_requested_at: null, deletion_requested_by: null, deleted_at: null });
    expect(toldAbout(jo.id).map((deletion) => deletion.moment)).toEqual(["requested", "cancelled"]);
    expect((await call("POST", "/api/projects", jo.cookie, { name: "Kept", folderId: null })).status).toBe(201);
  });

  it("is an admin's for a deletion an admin asked for, with a reason and an audit event", async () => {
    const kim = await newUser("kim", "kim@example.test");
    await adminView(await ask(alice, kim, { confirm: "kim@example.test", reason: "By phone." }));
    expect(await errorOf(await takeBack(alice, kim, {}), 400)).toBe(REASON_WANTED);
    expect((await stateOf(kim.id)).deletion_requested_at).not.toBeNull();
    const view = await adminView(await takeBack(alice, kim, { reason: "Wrong account." }));
    expect(userIn(view, kim.id).deletion).toBeUndefined();
    expect(await stateOf(kim.id)).toEqual({ deletion_requested_at: null, deletion_requested_by: null, deleted_at: null });
    expect(toldAbout(kim.id).map((deletion) => deletion.moment)).toEqual(["requested", "cancelled"]);
    expect((await deletionEvents(kim.id)).map((event) => [event.user_id, event.detail])).toEqual([
      [aliceId, expect.objectContaining({ action: "account_deletion" })],
      [aliceId, { action: "account_deletion_cancel", user: kim.id, reason: "Wrong account." }],
    ]);
    expect((await profileOf(kim)).deletion).toBeUndefined();
    // Nothing left to take back.
    expect(await errorOf(await takeBack(alice, kim, { reason: "Again." }), 409)).toBe("This account is not set to be deleted, so there is nothing to cancel.");
    expect(toldAbout(kim.id)).toHaveLength(2);
  });

  it("is never an admin's for a deletion the user asked for themselves", async () => {
    const lee = await newUser("lee", "lee@example.test");
    expect((await call("POST", "/api/profile/deletion", lee.cookie, { confirm: "lee@example.test" })).status).toBe(200);
    const refused = await errorOf(await takeBack(alice, lee, { reason: "Changed their mind?" }), 403);
    expect(refused).toBe("The user asked for this deletion themselves, so only they can cancel it, from their Profile page. Nothing was changed.");
    expect(await stateOf(lee.id)).toMatchObject({ deletion_requested_by: null, deleted_at: null });
    expect((await stateOf(lee.id)).deletion_requested_at).not.toBeNull();
    expect(toldAbout(lee.id).map((deletion) => deletion.moment)).toEqual(["requested"]);
    expect(await deletionEvents(lee.id)).toEqual([]);
  });

  it("becomes the user's alone when the user asks too: the time kept, and no admin may take it back", async () => {
    const max = await newUser("max", "max@example.test");
    const asked = userIn(await adminView(await ask(alice, max, { confirm: "max@example.test", reason: "By letter." })), max.id).deletion;
    const own = await call("POST", "/api/profile/deletion", max.cookie, { confirm: "max@example.test" });
    expect(own.status, await own.clone().text()).toBe(200);
    expect(await stateOf(max.id)).toEqual({ deletion_requested_at: asked?.requestedAt, deletion_requested_by: null, deleted_at: null });
    expect((await profileOf(max)).deletion?.requestedBy).toBe("user");
    expect((await takeBack(alice, max, { reason: "Wrong account." })).status).toBe(403);
    expect(toldAbout(max.id).map((deletion) => deletion.moment)).toEqual(["requested"]);
  });
});

describe("the daily sweep", () => {
  it("deletes the account as if its user had asked, takes the address out of the admin's event, and nothing more can be asked", async () => {
    const ned = await newUser("ned", "Ned.Person@Example.test");
    await adminView(await ask(alice, ned, { confirm: "ned.person@example.test", reason: "Written request from Ned.Person@Example.test." }));
    const requestedAt = (await stateOf(ned.id)).deletion_requested_at ?? "";
    // Not before the 30 days.
    await purgeDeletedAccounts(env.DB, env.FILES, new Date(Date.parse(requestedAt) + (DELETION_GRACE_DAYS - 1) * DAY_MS));
    expect((await stateOf(ned.id)).deleted_at).toBeNull();
    const day = new Date(Date.parse(requestedAt) + DELETION_GRACE_DAYS * DAY_MS + 1000);
    await purgeDeletedAccounts(env.DB, env.FILES, day);
    const row = await env.DB.prepare("SELECT name, email, deleted_at, purged_at FROM users WHERE id = ?").bind(ned.id).first();
    expect(row).toEqual({ name: DELETED_NAME, email: null, deleted_at: day.toISOString(), purged_at: day.toISOString() });
    // The address is gone from the admin's event, its message and its reason alike.
    const [event] = await deletionEvents(ned.id);
    expect(JSON.stringify(event).toLowerCase()).not.toContain("ned.person@example.test");
    expect(event?.message).toContain(`Set the account of ${DELETED_ADDRESS} to be deleted after`);
    expect(event?.detail.reason).toBe(`Written request from ${DELETED_ADDRESS}.`);
    // A deletion begun is no one's to ask for or take back.
    const view = await adminView(await call("GET", "/api/admin", alice));
    expect(userIn(view, ned.id).deletion).toEqual({
      requestedAt,
      deleteAfter: expect.any(String),
      requestedBy: "admin",
      deletedAt: day.toISOString(),
    });
    expect(await errorOf(await takeBack(alice, ned, { reason: "Too late?" }), 409)).toContain("cannot be asked for or taken back any more");
    expect(await errorOf(await ask(alice, ned, { confirm: "x", reason: "Again." }), 409)).toContain("cannot be asked for or taken back any more");
  });

  it("takes the address out of the admin's reasons in whatever case the admin typed it", async () => {
    // The sign-in library stores an address in lower case; the admin types it as the person wrote it.
    const pat = await newUser("pat", "pat.person@example.test");
    await adminView(await ask(alice, pat, { confirm: "pat.person@example.test", reason: "By letter from Pat.Person@Example.test." }));
    await adminView(await takeBack(alice, pat, { reason: "PAT.PERSON@EXAMPLE.TEST wrote again: not yet." }));
    await adminView(await ask(alice, pat, { confirm: "pat.person@example.test", reason: "Pat.Person@example.TEST wrote a third time." }));
    const requestedAt = (await stateOf(pat.id)).deletion_requested_at ?? "";
    await purgeDeletedAccounts(env.DB, env.FILES, new Date(Date.parse(requestedAt) + DELETION_GRACE_DAYS * DAY_MS + 1000));
    const events = await deletionEvents(pat.id);
    expect(events).toHaveLength(3);
    for (const event of events) expect(JSON.stringify(event).toLowerCase()).not.toContain("pat.person@example.test");
    expect(events.map((event) => event.detail.reason)).toEqual([
      `By letter from ${DELETED_ADDRESS}.`,
      `${DELETED_ADDRESS} wrote again: not yet.`,
      `${DELETED_ADDRESS} wrote a third time.`,
    ]);
  });
});

describe("migration 0062", () => {
  it("is taken out by its undo script, and comes back", async () => {
    const columns = async () =>
      (await env.DB.prepare("SELECT name FROM pragma_table_info('users')").all<{ name: string }>()).results.map((row) => row.name);
    expect(await columns()).toContain("deletion_requested_by");
    for (const sql of script("0062-deletion-requested-by-undo.sql")) await env.DB.prepare(sql).run();
    expect(await columns()).not.toContain("deletion_requested_by");
    expect(await columns()).toContain("deletion_requested_at");
    const applied = (await env.DB.prepare("SELECT name FROM d1_migrations").all<{ name: string }>()).results.map((row) => row.name);
    expect(applied).not.toContain("0062_deletion_requested_by.sql");
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await columns()).toContain("deletion_requested_by");
  });
});
