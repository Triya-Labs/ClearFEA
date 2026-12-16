// SPDX-License-Identifier: AGPL-3.0-or-later
// Account deletion and the archive at their edges (M24.4, ADR-278, found by the pull request's
// second reading): a deleted account's jobs keep nothing of its work, a file stored in another space's folder is dated by the
// download, an upload made while an account's project is purged never names that project's file, a
// profile write that passed the gate does not land on the nameless row, and the address is taken
// out only of the events about the account.
import { validateGeometryResponse, validateProjectResponse } from "@clearfea/spec";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { beginDeletion, DELETED_NAME, DELETION_GRACE_DAYS, purgeDeletedAccounts } from "../src/db/accounts";
import { changeProfile } from "../src/db/profile";

const DAY_MS = 86_400_000;

function call(method: string, path: string, cookie: string, body?: unknown, raw?: string | Uint8Array): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (raw !== undefined) headers["Content-Type"] = "application/octet-stream";
  return exports.default.fetch(`http://localhost${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
}
async function cookieOf(login: string, password: string): Promise<string> {
  const response = await call("POST", "/api/session", "", { login, password });
  expect(response.status, await response.clone().text()).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
async function newUser(login: string, email: string): Promise<{ id: string; cookie: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id, login, name, email, password_hash) SELECT ?, ?, ?, ?, password_hash FROM users WHERE login = 'bob'")
    .bind(id, login, `User ${login}`, email)
    .run();
  return { id, cookie: await cookieOf(login, "bob-local") };
}
async function newProject(cookie: string, name: string): Promise<string> {
  const response = await call("POST", "/api/projects", cookie, { name, folderId: null });
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateProjectResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  return body.value.project.id;
}
function step(marker: string): string {
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${marker}'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`;
}
async function upload(cookie: string, projectId: string, content: string): Promise<string> {
  const response = await call("POST", `/api/geometries?name=part.step&projectId=${projectId}`, cookie, undefined, content);
  expect(response.status, await response.clone().text()).toBe(201);
  const body = validateGeometryResponse(await response.json());
  if (!body.ok) throw new Error(body.errors.join(" "));
  await env.DB.prepare("UPDATE jobs SET status = 'succeeded' WHERE target_id = ?").bind(body.value.geometry.id).run();
  return body.value.geometry.id;
}
async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 300));
}

/** Names and DOS times from the central directory. */
function centralTimes(zip: Uint8Array): Map<string, Date> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out = new Map<string, Date>();
  for (let i = 0; i < count; i++) {
    const time = v.getUint16(p + 12, true);
    const date = v.getUint16(p + 14, true);
    const n = v.getUint16(p + 28, true);
    const x = v.getUint16(p + 30, true);
    const c = v.getUint16(p + 32, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + n));
    out.set(
      name,
      new Date(Date.UTC((date >> 9) + 1980, ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2)),
    );
    p += 46 + n + x + c;
  }
  return out;
}

let bob = "";
beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  bob = await cookieOf("bob", "bob-local");
});

describe("a deleted account's jobs", () => {
  it("keeps nothing of the work on the jobs table", async () => {
    const ivy = await newUser("ivy", "ivy.person@example.test");
    const projectId = await newProject(ivy.cookie, "Acme valve housing");
    const geometryId = await upload(ivy.cookie, projectId, step("ivy's valve"));
    const params = {
      titleBlock: { preparedBy: "Ivy Person", checkedBy: "Jack Colleague", approvedBy: "Kim Boss" },
      companyName: "Acme Valves Ltd",
      projectName: "Acme valve housing",
      run: { spec: { loads: [{ name: "Bolt preload on flange F-12" }] } },
    };
    await env.DB.prepare(
      "INSERT INTO jobs (id, owner_id, space_id, type, target_id, status, params, result, failure_message) VALUES (?, ?, ?, 'report', ?, 'succeeded', ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), ivy.id, ivy.id, geometryId, JSON.stringify(params), JSON.stringify({ title: "Acme valve housing" }), null)
      .run();
    await call("POST", "/api/profile/deletion", ivy.cookie, { confirm: "ivy.person@example.test" });
    const later = Date.now() + (DELETION_GRACE_DAYS + 1) * DAY_MS;
    const summary = await purgeDeletedAccounts(env.DB, env.FILES, new Date(later));
    expect(summary.purged).toBeGreaterThanOrEqual(1);
    const user = await env.DB.prepare("SELECT purged_at FROM users WHERE id = ?").bind(ivy.id).first<{ purged_at: string | null }>();
    expect(user?.purged_at).not.toBeNull();
    const kept = (await env.DB.prepare("SELECT type, params, result FROM jobs WHERE owner_id = ? ORDER BY type").bind(ivy.id).all()).results;
    const all = JSON.stringify(kept);
    for (const words of ["Jack Colleague", "Acme Valves Ltd", "Acme valve housing", "F-12"]) expect(all).not.toContain(words);
    expect(kept.map((job) => job.type)).toEqual(["import", "report"]);
  });
});

describe("a STEP file matched to another space's, in the archive", () => {
  it("dates it by the download", { timeout: 30_000 }, async () => {
    const lena = await newUser("lena", "lena@example.test");
    const content = step("a part both have");
    const lenasProject = await newProject(lena.cookie, "Lena's");
    await upload(lena.cookie, lenasProject, content);
    const first = (await env.FILES.list({ prefix: `owners/${lena.id}/geometries/` })).objects.find((o) => o.key.endsWith("model.step"));
    if (first === undefined) throw new Error("no file");
    // Bob uploads the same file a few seconds later: his geometry names lena's file.
    await new Promise((r) => setTimeout(r, 5000));
    const bobsProject = await newProject(bob, "Bob, the same part");
    const bobsGeometry = await upload(bob, bobsProject, content);
    await settle();
    const row = await env.DB.prepare("SELECT step_key, created_at FROM geometries WHERE id = ?").bind(bobsGeometry).first<{ step_key: string; created_at: string }>();
    expect(row?.step_key).toBe(first.key);
    const zip = new Uint8Array(await (await call("GET", "/api/profile/export/archive", bob)).arrayBuffer());
    const times = centralTimes(zip);
    const entry = [...times.entries()].find(([name]) => name.includes(`(${bobsGeometry.slice(0, 8)})/model.step`));
    if (entry === undefined) throw new Error("no model.step in bob's archive");
    // Dated by the download, never by when lena stored it.
    expect(entry[1].getTime()).toBeGreaterThanOrEqual(Date.parse(row?.created_at ?? "") - 2000);
  });
});

describe("an upload matched while an account's project is purged", () => {
  it("never names a file the purge then deletes", async () => {
    const mia = await newUser("mia", "mia@example.test");
    const content = step("mia's part, matched mid-purge");
    const projectId = await newProject(mia.cookie, "Mia's");
    const geometryId = await upload(mia.cookie, projectId, content);
    const miaKey = `owners/${mia.id}/geometries/${geometryId}/model.step`;
    expect(await env.FILES.head(miaKey)).not.toBeNull();
    await call("POST", "/api/profile/deletion", mia.cookie, { confirm: "mia@example.test" });
    const later = Date.now() + (DELETION_GRACE_DAYS + 1) * DAY_MS;
    const bobsProject = await newProject(bob, "Bob, mid-purge");
    let bobsGeometry = "";
    // The purge's bucket: just before it deletes mia's STEP file (its names already read), bob uploads the same file.
    const files = new Proxy(env.FILES, {
      get(target, property) {
        if (property === "delete") {
          return async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            if (bobsGeometry === "" && list.includes(miaKey)) bobsGeometry = await upload(bob, bobsProject, content);
            return target.delete(keys);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as R2Bucket;
    await purgeDeletedAccounts(env.DB, files, new Date(later));
    await settle();
    expect(bobsGeometry).not.toBe("");
    const row = await env.DB.prepare("SELECT step_key FROM geometries WHERE id = ?").bind(bobsGeometry).first<{ step_key: string | null }>();
    const named = row?.step_key ?? `owners/${(await env.DB.prepare("SELECT id FROM users WHERE login='bob'").first<{ id: string }>())?.id}/geometries/${bobsGeometry}/model.step`;
    const stored = await env.FILES.head(named);
    // Bob's upload names no file of the account being deleted: it keeps its own, which is stored.
    expect(row?.step_key).toBeNull();
    expect(stored).not.toBeNull();
    expect(await env.FILES.head(miaKey)).toBeNull();
  });
});

describe("a profile write that passed the hold before the sweep", () => {
  it("leaves the row nameless", async () => {
    const nora = await newUser("nora", "nora@example.test");
    await call("POST", "/api/profile/deletion", nora.cookie, { confirm: "nora@example.test" });
    const later = Date.now() + (DELETION_GRACE_DAYS + 1) * DAY_MS;
    const cutoff = new Date(later - DELETION_GRACE_DAYS * DAY_MS).toISOString();
    expect(await beginDeletion(env.DB, nora.id, cutoff, new Date(later).toISOString())).toBe(true);
    await changeProfile(env.DB, nora.id, { name: "Nora Person", titleBlock: { preparedBy: "Nora Person", checkedBy: "", approvedBy: "" } });
    const row = await env.DB.prepare("SELECT name, title_block, deleted_at FROM users WHERE id = ?").bind(nora.id).first();
    expect(row).toMatchObject({ name: DELETED_NAME, title_block: null });
  });
});

describe("another person's address that ends with the deleted one", () => {
  it("leaves joann's sign-in event as it was when ann is deleted", async () => {
    const ann = await newUser("ann", "ann@example.test");
    const joann = await newUser("joann", "joann@example.test");
    await env.DB.prepare("INSERT INTO events (kind, level, user_id, message, detail) VALUES ('sign_in', 'info', ?, 'joann@example.test signed in with Google.', ?)")
      .bind(joann.id, JSON.stringify({ method: "google", email: "joann@example.test" }))
      .run();
    await call("POST", "/api/profile/deletion", ann.cookie, { confirm: "ann@example.test" });
    await purgeDeletedAccounts(env.DB, env.FILES, new Date(Date.now() + (DELETION_GRACE_DAYS + 1) * DAY_MS));
    const row = await env.DB.prepare("SELECT message, detail FROM events WHERE user_id = ? AND kind = 'sign_in' AND message LIKE '%Google%'").bind(joann.id).first();
    expect(row).toEqual({
      message: "joann@example.test signed in with Google.",
      detail: JSON.stringify({ method: "google", email: "joann@example.test" }),
    });
  });
});
