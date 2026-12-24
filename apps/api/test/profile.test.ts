// SPDX-License-Identifier: AGPL-3.0-or-later
// The profile page's API (M15.4, ADR-137): name, picture, the unit system new projects start
// with, the sign-in sessions of the local test users, and the download of a user's own data.
import {
  type UserProfile,
  validateDataExport,
  validateProfileResponse,
  validateProjectResponse,
  validateReportOptionsResponse,
  validateSignInSessionListResponse,
  validateSignOutOthersResponse,
} from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { repairSpaces } from "../src/db/spaces";

function call(method: string, path: string, cookie: string, body?: unknown): Promise<Response> {
  const bytes = body instanceof Uint8Array;
  return exports.default.fetch(`http://localhost${path}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body === undefined ? {} : { "Content-Type": bytes ? "application/octet-stream" : "application/json" }),
    },
    body: body === undefined ? undefined : bytes ? body : JSON.stringify(body),
  });
}

async function signIn(login: string, password: string): Promise<string> {
  const response = await exports.default.fetch("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  });
  expect(response.status).toBe(200);
  return (response.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function json<T>(response: Response, status: number, validate: (v: unknown) => { ok: true; value: T } | { ok: false; errors: string[] }): Promise<T> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  const checked = validate(JSON.parse(text));
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return checked.value;
}

async function errorOf(response: Response, status: number): Promise<string> {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return (JSON.parse(text) as { error: string }).error;
}

async function profileOf(cookie: string): Promise<UserProfile> {
  return (await json(await call("GET", "/api/profile", cookie), 200, validateProfileResponse)).profile;
}

/** A PNG header that is enough for the image check: the signature and an IHDR of this size. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

let alice = "";
let bob = "";

beforeAll(async () => {
  const statements = env.TEST_SEED.flatMap((file) => file.queries);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  alice = await signIn("alice", "alice-local");
  bob = await signIn("bob", "bob-local");
});

beforeEach(async () => {
  const listed = await env.FILES.list();
  if (listed.objects.length > 0) await env.FILES.delete(listed.objects.map((o) => o.key));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM report_options"),
    env.DB.prepare("DELETE FROM simulations"),
    env.DB.prepare("DELETE FROM geometries"),
    env.DB.prepare("DELETE FROM projects"),
    env.DB.prepare("UPDATE users SET default_unit_system = NULL, picture_at = NULL, title_block = NULL"),
  ]);
});

describe("the profile (M15.4)", () => {
  it("shows the signed-in user and changes their name and the unit system of their new projects", async () => {
    const before = await profileOf(alice);
    expect(before).toMatchObject({ login: "alice", picture: null, defaultUnitSystem: "metric-mm", signIn: "password" });

    const changed = (await json(await call("PATCH", "/api/profile", alice, { name: "  Alice Analyst  ", defaultUnitSystem: "us-in" }), 200, validateProfileResponse)).profile;
    expect(changed).toMatchObject({ name: "Alice Analyst", defaultUnitSystem: "us-in" });
    // A field left out stays.
    expect((await json(await call("PATCH", "/api/profile", alice, { defaultUnitSystem: "si" }), 200, validateProfileResponse)).profile.name).toBe("Alice Analyst");

    const created = await json(await call("POST", "/api/projects", alice, { name: "Bracket", folderId: null }), 201, validateProjectResponse);
    expect(created.project.unitSystem).toBe("si");
    // Bob's profile and projects are his own.
    expect((await profileOf(bob)).defaultUnitSystem).toBe("metric-mm");
    const his = await json(await call("POST", "/api/projects", bob, { name: "Pump", folderId: null }), 201, validateProjectResponse);
    expect(his.project.unitSystem).toBe("metric-mm");
  });

  it("starts a new report's title block with the names the profile gives", async () => {
    const names = { preparedBy: " A. Analyst ", checkedBy: "C. Checker", approvedBy: "" };
    const changed = (await json(await call("PATCH", "/api/profile", alice, { titleBlock: names }), 200, validateProfileResponse)).profile;
    expect(changed.titleBlock).toEqual({ preparedBy: "A. Analyst", checkedBy: "C. Checker", approvedBy: "" });

    const project = (await json(await call("POST", "/api/projects", alice, { name: "Bracket", folderId: null }), 201, validateProjectResponse)).project;
    const aliceId = (await profileOf(alice)).id;
    const [geometryId, simulationId] = [crypto.randomUUID(), crypto.randomUUID()];
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO geometries (id, owner_id, project_id, name, size_bytes, status, confirmed_unit, scaling, body_count, face_count)
         VALUES (?, ?, ?, 'bracket.step', 100, 'ready', 'mm', 1, 1, 3)`,
      ).bind(geometryId, aliceId, project.id),
      env.DB.prepare(
        `INSERT INTO simulations (id, owner_id, geometry_id, project_id, name, analysis_type, spec_version, spec)
         VALUES (?, ?, ?, ?, 'Static 1', 'linear_static', 1, ?)`,
      ).bind(simulationId, aliceId, geometryId, project.id, JSON.stringify(fixture)),
    ]);
    // The rows above are written as code from before migration 0042 wrote them; the API's own repair gives each its owner's space.
    await repairSpaces(env.DB);
    const options = await json(await call("GET", `/api/simulations/${simulationId}/report-options`, alice), 200, validateReportOptionsResponse);
    expect(options.options.titleBlock).toMatchObject({ title: "Bracket: Static 1", preparedBy: "A. Analyst", checkedBy: "C. Checker", approvedBy: "" });
    expect((await profileOf(bob)).titleBlock).toEqual({ preparedBy: "", checkedBy: "", approvedBy: "" });
  });

  it("refuses an empty name, an unknown unit system and an empty change", async () => {
    expect(await errorOf(await call("PATCH", "/api/profile", alice, { name: "   " }), 400)).toMatch(/cannot be empty/);
    expect(await errorOf(await call("PATCH", "/api/profile", alice, { defaultUnitSystem: "imperial" }), 400)).toMatch(
      /'imperial' is not a unit system\. Use one of: metric-mm, si, us-in\./,
    );
    expect((await call("PATCH", "/api/profile", alice, {})).status).toBe(400);
  });

  it("stores, serves and removes a PNG or JPEG picture, and refuses anything else", async () => {
    expect((await call("GET", "/api/profile/picture", alice)).status).toBe(404);
    const stored = (await json(await call("PUT", "/api/profile/picture", alice, png(64, 64)), 200, validateProfileResponse)).profile;
    expect(stored.picture).not.toBeNull();
    const served = await call("GET", "/api/profile/picture", alice);
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png(64, 64));
    expect((await call("GET", "/api/profile/picture", bob)).status).toBe(404);

    expect(await errorOf(await call("PUT", "/api/profile/picture", alice, new TextEncoder().encode("<svg/>")), 400)).toMatch(/PNG or JPEG/);
    expect(await errorOf(await call("PUT", "/api/profile/picture", alice, new Uint8Array(1_000_001)), 413)).toMatch(/larger than 1 MB/);

    const removed = (await json(await call("DELETE", "/api/profile/picture", alice), 200, validateProfileResponse)).profile;
    expect(removed.picture).toBeNull();
    expect((await call("GET", "/api/profile/picture", alice)).status).toBe(404);
  });

  it("lists no sessions for the local test sign-in, whose cookies are not stored", async () => {
    const listed = await json(await call("GET", "/api/profile/sessions", alice), 200, validateSignInSessionListResponse);
    expect(listed).toEqual({ listed: false, sessions: [] });
    const ended = await json(await call("POST", "/api/profile/sessions/sign-out-others", alice), 200, validateSignOutOthersResponse);
    expect(ended.ended).toBe(0);
  });

  it("downloads the user's own records and the names of their files, and nobody else's", async () => {
    await call("POST", "/api/projects", alice, { name: "Alice's bracket", folderId: null });
    await call("POST", "/api/projects", bob, { name: "Bob's pump", folderId: null });
    await call("PUT", "/api/profile/picture", alice, png(8, 8));

    const response = await call("GET", "/api/profile/export", alice);
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment; filename="clearfea-data-\d{4}-\d{2}-\d{2}\.json"$/);
    const exported = await json(response, 200, validateDataExport);
    expect(exported.profile.login).toBe("alice");
    expect(exported.projects.map((p) => (p as { name: string }).name)).toEqual(["Alice's bracket"]);
    expect(exported.files).toEqual([{ key: "profile/picture", bytes: 33 }]);
    expect(JSON.stringify(exported)).not.toContain("Bob's pump");
    expect(JSON.stringify(exported)).not.toContain("password_hash");
  });
});
