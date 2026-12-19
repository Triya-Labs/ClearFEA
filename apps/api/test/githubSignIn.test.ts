// SPDX-License-Identifier: AGPL-3.0-or-later
// GitHub sign-in beside Google (M19.8, ADR-192) through the API's own routes, with GitHub's token
// endpoint and API answered here as googleSignIn.test.ts answers Google's: the start, GitHub's
// callback, the primary address checked against the allowlist through `abuse.checkSignUp`, the
// refusals and their events, one account for one address through both providers (reading 13),
// and the first-admin rule.
import { validateCapabilities, validateSessionResponse } from "@clearfea/spec";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/buildWorker";
import type { Env } from "../src/env";
import { openDefaults } from "../src/extensions";
import { app } from "../src/index";
import { CHALLENGE_HEADER } from "../src/seam";
import { SIGNED_OUT_MESSAGE } from "../src/session";
import { githubUserInfo, primaryAddress } from "../src/session/github";

const ADMIN = "Admin.Person@Example.com";
const BOTH: Env = {
  ...env,
  AUTH_MODE: "google",
  BETTER_AUTH_SECRET: "test-better-auth-secret-0123456789abcdef0123456789",
  BETTER_AUTH_URL: "http://localhost",
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  GITHUB_CLIENT_ID: "test-github-client-id",
  GITHUB_CLIENT_SECRET: "test-github-client-secret",
  ADMIN_EMAIL: ADMIN,
};
const GITHUB_ONLY: Env = { ...BOTH, GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined };

type Jar = Map<string, string>;
type Server = typeof app;

function remember(jar: Jar, response: Response): void {
  for (const header of response.headers.getSetCookie()) {
    const [pair = ""] = header.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at);
    const value = pair.slice(at + 1);
    if (value === "" || /max-age=0/i.test(header)) jar.delete(name);
    else jar.set(name, value);
  }
}

function call(
  method: string,
  path: string,
  options: { jar?: Jar; json?: unknown; config?: Env; server?: Server; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { Origin: "http://localhost", ...options.headers };
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  if (options.jar && options.jar.size > 0) headers.Cookie = [...options.jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const request = new Request(`http://localhost${path}`, {
    method,
    headers,
    body: options.json === undefined ? undefined : JSON.stringify(options.json),
    redirect: "manual",
  });
  return Promise.resolve((options.server ?? app).fetch(request, options.config ?? BOTH));
}

/** The GitHub account GitHub's API answers for next: its profile and its address list. */
type GitHubAccount = { id: number; login: string; publicEmail?: string | null; emails: { email: string; primary: boolean; verified: boolean }[] };
let github: GitHubAccount;
/** The Google account Google's token endpoint answers for next. */
let google: { sub: string; email: string; verified: boolean };
/** Every request made to GitHub's API, with its headers. */
let githubCalls: { url: string; authorization: string | null }[] = [];
const realFetch = globalThis.fetch;

function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
  return `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}.signature`;
}

beforeAll(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://github.com/login/oauth/access_token")) {
      return Response.json({ access_token: `gh-token-${github.id}`, token_type: "bearer", scope: "user:email" });
    }
    if (url.startsWith("https://api.github.com/")) {
      const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
      githubCalls.push({ url, authorization: headers.get("Authorization") });
      if (headers.get("Authorization") !== `Bearer gh-token-${github.id}`) return Response.json({ message: "Bad credentials" }, { status: 401 });
      if (url === "https://api.github.com/user") {
        return Response.json({
          id: github.id,
          login: github.login,
          name: `GitHub ${github.login}`,
          email: github.publicEmail ?? null,
          avatar_url: `https://avatars.example/${github.id}`,
        });
      }
      if (url === "https://api.github.com/user/emails") return Response.json(github.emails);
      return Response.json({ message: "Not Found" }, { status: 404 });
    }
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return Response.json({
        access_token: "access",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid email profile",
        id_token: idToken({
          iss: "https://accounts.google.com",
          aud: BOTH.GOOGLE_CLIENT_ID,
          sub: google.sub,
          email: google.email,
          email_verified: google.verified,
          name: "Google Person",
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      });
    }
    return realFetch(input, init);
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

beforeEach(async () => {
  githubCalls = [];
  await env.DB.batch([
    env.DB.prepare("DELETE FROM allowed_emails"),
    env.DB.prepare("DELETE FROM events"),
    env.DB.prepare("DELETE FROM auth_sessions"),
    env.DB.prepare("DELETE FROM auth_accounts"),
    env.DB.prepare("DELETE FROM auth_verifications"),
    env.DB.prepare("DELETE FROM ledger_entries"),
    env.DB.prepare("DELETE FROM users"),
  ]);
});

async function invite(...emails: string[]): Promise<void> {
  await env.DB.batch(emails.map((email) => env.DB.prepare("INSERT INTO allowed_emails (email) VALUES (?)").bind(email.toLowerCase())));
}

/** A GitHub account whose primary address is `email`, verified unless said. */
function account(id: number, email: string, verified = true): GitHubAccount {
  return { id, login: `user${id}`, emails: [{ email, primary: true, verified }] };
}

/**
 * Signs in as a browser does with one provider: starts at the API (as the sign-in screen does,
 * with the error address naming the provider), the provider sends the code straight back, and the
 * callback is followed. Returns where the callback sent the browser.
 */
async function signIn(
  provider: "github" | "google",
  options: { jar?: Jar; server?: Server; config?: Env; challenge?: string } = {},
): Promise<{ location: URL; jar: Jar; start: URL }> {
  const jar = options.jar ?? new Map();
  const start = await call("POST", "/api/auth/sign-in/social", {
    jar,
    server: options.server,
    config: options.config,
    // The sign-in screen sends a bot-check's token with the start (M22.1b).
    ...(options.challenge !== undefined && { headers: { [CHALLENGE_HEADER]: options.challenge } }),
    json: { provider, callbackURL: "/app", errorCallbackURL: `/app?via=${provider}` },
  });
  expect(start.status, await start.clone().text()).toBe(200);
  remember(jar, start);
  const url = new URL(((await start.json()) as { url: string }).url);
  const state = url.searchParams.get("state") ?? "";
  const callback = await call("GET", `/api/auth/callback/${provider}?code=test-code&state=${encodeURIComponent(state)}`, {
    jar,
    server: options.server,
    config: options.config,
  });
  expect(callback.status, await callback.clone().text()).toBe(302);
  remember(jar, callback);
  return { location: new URL(callback.headers.get("Location") ?? "", "http://localhost"), jar, start: url };
}

async function withGitHub(who: GitHubAccount, options: { jar?: Jar; server?: Server; config?: Env; challenge?: string } = {}) {
  github = who;
  return signIn("github", options);
}

async function withGoogle(who: { sub: string; email: string; verified?: boolean }, options: { jar?: Jar; server?: Server; config?: Env } = {}) {
  google = { verified: true, ...who };
  return signIn("google", options);
}

async function sessionUser(jar: Jar, options: { server?: Server; config?: Env } = {}) {
  const response = await call("GET", "/api/session", { jar, ...options });
  if (response.status !== 200) return { status: response.status, user: null };
  const checked = validateSessionResponse(await response.json());
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return { status: 200, user: checked.value.user };
}

async function events() {
  const rows = await env.DB.prepare("SELECT kind, level, user_id, message, detail FROM events ORDER BY id").all<{
    kind: string;
    level: string;
    user_id: string | null;
    message: string;
    detail: string;
  }>();
  return rows.results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as Record<string, unknown> }));
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  return (await env.DB.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;
}

describe("GitHub sign-in", () => {
  it("starts at GitHub with this server's callback address and only the address scope", async () => {
    github = account(1, "someone@example.com");
    const start = await call("POST", "/api/auth/sign-in/social", { json: { provider: "github", callbackURL: "/app", errorCallbackURL: "/app?via=github" } });
    expect(start.status).toBe(200);
    const url = new URL(((await start.json()) as { url: string }).url);
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("test-github-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost/api/auth/callback/github");
    expect(url.searchParams.get("scope")).toBe("user:email");
  });

  it("lets an invited, verified primary address in, asking the seam with the provider's name", async () => {
    await invite("colleague@example.com");
    const asked: unknown[] = [];
    const recording = buildApp({
      ...openDefaults,
      abuse: {
        ...openDefaults.abuse,
        checkSignUp: async (given, user, meta) => {
          asked.push(user);
          return openDefaults.abuse.checkSignUp(given, user, meta);
        },
      },
    });
    const { location, jar } = await withGitHub(account(42, "Colleague@Example.com"), { server: recording });
    expect(location.pathname).toBe("/app");
    expect(location.searchParams.get("error")).toBeNull();
    const { user } = await sessionUser(jar, { server: recording });
    expect(user).toMatchObject({ login: "colleague@example.com", name: "GitHub user42", admin: false, standing: "active" });
    // Asked when the user is made and again when the session starts, with GitHub named.
    expect(asked).toEqual([
      { email: "colleague@example.com", emailVerified: true, provider: "github" },
      { email: "colleague@example.com", emailVerified: true, provider: "github" },
    ]);
    // The account is GitHub's own account number, which never changes; the token GitHub gave is
    // the only key the API read the account with.
    const accounts = await env.DB.prepare("SELECT provider_id, account_id FROM auth_accounts WHERE user_id = ?").bind(user?.id).all();
    expect(accounts.results).toEqual([{ provider_id: "github", account_id: "42" }]);
    expect(githubCalls.map((c) => [c.url, c.authorization])).toEqual([
      ["https://api.github.com/user", "Bearer gh-token-42"],
      ["https://api.github.com/user/emails", "Bearer gh-token-42"],
    ]);
    expect((await events()).map((e) => [e.kind, e.user_id, e.message, e.detail])).toEqual([
      ["sign_in", user?.id, "colleague@example.com signed in with GitHub.", { method: "github", email: "colleague@example.com" }],
    ]);
    // A returning sign-in reaches the same user.
    const again = await withGitHub(account(42, "colleague@example.com"));
    expect((await sessionUser(again.jar)).user?.id).toBe(user?.id);
  });

  it("reads only the primary address, never the profile's public one", async () => {
    await invite("public@example.com");
    const who: GitHubAccount = {
      id: 7,
      login: "user7",
      publicEmail: "public@example.com",
      emails: [
        { email: "public@example.com", primary: false, verified: true },
        { email: "primary@example.com", primary: true, verified: true },
      ],
    };
    const { location } = await withGitHub(who);
    expect(location.searchParams.get("error")).toBe("NOT_INVITED");
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(0);
    expect((await events()).map((e) => [e.kind, e.message])).toEqual([
      ["sign_in_refused", "A GitHub sign-in as primary@example.com was refused: it is not invited."],
    ]);
  });

  it("refuses an address that is not invited, with an event, and keeps no user", async () => {
    const { location, jar } = await withGitHub(account(8, "stranger@example.com"));
    expect(location.pathname).toBe("/app");
    // The error address keeps the provider the sign-in screen named, for its words.
    expect(location.searchParams.get("via")).toBe("github");
    expect(location.searchParams.get("error")).toBe("NOT_INVITED");
    expect(location.searchParams.get("error_description")).toContain("This GitHub account's address is not on this server's list of people who may sign in.");
    expect((await sessionUser(jar)).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(0);
    expect((await events()).map((e) => [e.kind, e.level, e.user_id, e.message, e.detail])).toEqual([
      [
        "sign_in_refused",
        "warning",
        null,
        "A GitHub sign-in as stranger@example.com was refused: it is not invited.",
        { method: "github", email: "stranger@example.com", reason: "not_invited" },
      ],
    ]);
  });

  it("carries the bot-check's token through GitHub's redirect to a server's own rule, and its refusal's words to the signed-out session, once (M22.1b)", async () => {
    // A server's own rule that wants a token from a new account's bot-check, and lets in the rest.
    const WORDS = "This test server could not tell that a person is signing up. Try again from the sign-in page.";
    const told: (string | null)[] = [];
    const checking = buildApp({
      ...openDefaults,
      abuse: {
        ...openDefaults.abuse,
        checkSignUp: async (_env, _user, meta) => {
          told.push(meta.challengeToken ?? null);
          return meta.challengeToken === "robot" ? { allow: false, status: 403, error: WORDS } : { allow: true };
        },
      },
    });
    const welcome = await withGitHub(account(21, "person@example.com"), { server: checking, challenge: "person" });
    expect(welcome.location.searchParams.get("error")).toBeNull();
    // Given to the check of the account it makes, not to the session's.
    expect(told).toEqual(["person", null]);
    expect((await sessionUser(welcome.jar, { server: checking })).user).toMatchObject({ login: "person@example.com" });

    told.length = 0;
    const robot = await withGitHub(account(22, "robot@example.com"), { server: checking, challenge: "robot" });
    expect(told).toEqual(["robot"]);
    expect(robot.location.searchParams.get("error")).toBe("SIGN_IN_REFUSED");
    expect(robot.location.searchParams.get("via")).toBe("github");
    const first = await call("GET", "/api/session", { jar: robot.jar, server: checking });
    expect([first.status, await first.json()]).toEqual([401, { error: SIGNED_OUT_MESSAGE, refusal: WORDS }]);
    remember(robot.jar, first);
    const second = await call("GET", "/api/session", { jar: robot.jar, server: checking });
    expect(await second.json()).toEqual({ error: SIGNED_OUT_MESSAGE });
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE email = 'robot@example.com'")).toBe(0);
  });

  it("refuses a primary address GitHub has not verified, even an invited one and the admin's, with an event", async () => {
    await invite("colleague@example.com");
    for (const [id, email] of [
      [9, "colleague@example.com"],
      [10, ADMIN],
    ] as const) {
      const { location } = await withGitHub(account(id, email, false));
      expect(location.searchParams.get("error")).toBe("NOT_INVITED");
    }
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(0);
    expect((await events()).map((e) => [e.message, e.detail])).toEqual([
      [
        "A GitHub sign-in as colleague@example.com was refused: GitHub has not verified the address.",
        { method: "github", email: "colleague@example.com", reason: "unverified" },
      ],
      [
        "A GitHub sign-in as admin.person@example.com was refused: GitHub has not verified the address.",
        { method: "github", email: "admin.person@example.com", reason: "unverified" },
      ],
    ]);
  });

  it("refuses an account whose address list names no primary address, with an event", async () => {
    const { location } = await withGitHub({ id: 11, login: "user11", publicEmail: "public@example.com", emails: [] });
    expect(location.searchParams.get("error")).toBe("email_not_found");
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(0);
    expect((await events()).map((e) => [e.kind, e.message, e.detail])).toEqual([
      ["sign_in_refused", "A GitHub sign-in was refused: GitHub gave no primary email address.", { method: "github", email: null, reason: "no_address" }],
    ]);
  });

  it("makes the first admin of ADMIN_EMAIL's verified GitHub address, and never of an unverified one", async () => {
    // Unverified, under a server's own rule that lets every address in: signed in, never the admin.
    const everyone = buildApp({ ...openDefaults, abuse: { ...openDefaults.abuse, checkSignUp: async () => ({ allow: true }) } });
    const unverified = await withGitHub(account(12, ADMIN, false), { server: everyone });
    expect(unverified.location.searchParams.get("error")).toBeNull();
    expect((await sessionUser(unverified.jar, { server: everyone })).user?.admin).toBe(false);
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")).toBe(0);

    await env.DB.batch([env.DB.prepare("DELETE FROM auth_sessions"), env.DB.prepare("DELETE FROM auth_accounts"), env.DB.prepare("DELETE FROM users")]);
    const verified = await withGitHub(account(13, "admin.person@example.com"));
    expect(verified.location.searchParams.get("error")).toBeNull();
    expect((await sessionUser(verified.jar)).user).toMatchObject({ login: "admin.person@example.com", admin: true });
    expect(await count("SELECT COUNT(*) AS n FROM events WHERE json_extract(detail, '$.action') = 'first_admin'")).toBe(1);
  });
});

describe("one address, one account, through Google and GitHub (reading 13)", () => {
  it("reaches the same user through the second provider when both verified the address, either way round", async () => {
    await invite("colleague@example.com", "other@example.com");
    const viaGoogle = await withGoogle({ sub: "g-colleague", email: "colleague@example.com" });
    const first = await sessionUser(viaGoogle.jar);
    const viaGitHub = await withGitHub(account(20, "Colleague@Example.com"));
    expect(viaGitHub.location.searchParams.get("error")).toBeNull();
    expect((await sessionUser(viaGitHub.jar)).user?.id).toBe(first.user?.id);

    const viaGitHubFirst = await withGitHub(account(21, "other@example.com"));
    const second = await sessionUser(viaGitHubFirst.jar);
    const thenGoogle = await withGoogle({ sub: "g-other", email: "other@example.com" });
    expect((await sessionUser(thenGoogle.jar)).user?.id).toBe(second.user?.id);

    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(2);
    const accounts = await env.DB.prepare("SELECT u.email, a.provider_id FROM auth_accounts a JOIN users u ON u.id = a.user_id ORDER BY u.email, a.provider_id").all();
    expect(accounts.results).toEqual([
      { email: "colleague@example.com", provider_id: "github" },
      { email: "colleague@example.com", provider_id: "google" },
      { email: "other@example.com", provider_id: "github" },
      { email: "other@example.com", provider_id: "google" },
    ]);
    const signIns = (await events()).filter((e) => e.kind === "sign_in").map((e) => e.message);
    expect(signIns).toEqual([
      "colleague@example.com signed in with Google.",
      "colleague@example.com signed in with GitHub.",
      "other@example.com signed in with GitHub.",
      "other@example.com signed in with Google.",
    ]);
  });

  it("does not join a GitHub account whose primary address GitHub has not verified, and records the refusal", async () => {
    // A server's own rule that admits unverified addresses: the join is still refused.
    const everyone = buildApp({ ...openDefaults, abuse: { ...openDefaults.abuse, checkSignUp: async () => ({ allow: true }) } });
    await invite("colleague@example.com");
    const viaGoogle = await withGoogle({ sub: "g-colleague", email: "colleague@example.com" }, { server: everyone });
    const owner = await sessionUser(viaGoogle.jar, { server: everyone });
    const { location, jar } = await withGitHub(account(22, "colleague@example.com", false), { server: everyone });
    expect(location.searchParams.get("error")).toBe("account_not_linked");
    expect((await sessionUser(jar, { server: everyone })).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'github'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(1);
    const refused = (await events()).filter((e) => e.kind === "sign_in_refused");
    expect(refused.map((e) => [e.user_id, e.message, e.detail])).toEqual([
      [
        owner.user?.id,
        "A GitHub sign-in as colleague@example.com was refused: the address is already a user's through another sign-in provider, and the two are joined only when both have verified it; GitHub has not.",
        { method: "github", email: "colleague@example.com", reason: "not_linked", verified: false },
      ],
    ]);
    // The owner still signs in with Google.
    const back = await withGoogle({ sub: "g-colleague", email: "colleague@example.com" }, { server: everyone });
    expect((await sessionUser(back.jar, { server: everyone })).user?.id).toBe(owner.user?.id);
  });

  it("does not join a verified address to a user whose own address the first provider did not verify", async () => {
    // Only a server's own rule can make such a user: Google's unverified address let in.
    const everyone = buildApp({ ...openDefaults, abuse: { ...openDefaults.abuse, checkSignUp: async () => ({ allow: true }) } });
    const viaGoogle = await withGoogle({ sub: "g-taken", email: "taken@example.com", verified: false }, { server: everyone });
    const squatter = await sessionUser(viaGoogle.jar, { server: everyone });
    expect(squatter.status).toBe(200);
    const { location, jar } = await withGitHub(account(23, "taken@example.com"), { server: everyone });
    expect(location.searchParams.get("error")).toBe("account_not_linked");
    expect((await sessionUser(jar, { server: everyone })).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'github'")).toBe(0);
    const refused = (await events()).filter((e) => e.kind === "sign_in_refused").map((e) => [e.user_id, e.message]);
    expect(refused).toEqual([
      [
        squatter.user?.id,
        "A GitHub sign-in as taken@example.com was refused: the address is already a user's through another sign-in provider, and the two are joined only when both have verified it; the user's own address is not verified.",
      ],
    ]);
  });

  it("keeps two GitHub accounts of different addresses apart, and checks a joined user's address at every sign-in", async () => {
    await invite("colleague@example.com", "second@example.com");
    const a = await withGitHub(account(24, "colleague@example.com"));
    const b = await withGitHub(account(25, "second@example.com"));
    expect((await sessionUser(a.jar)).user?.id).not.toBe((await sessionUser(b.jar)).user?.id);
    const joined = await withGoogle({ sub: "g-colleague", email: "colleague@example.com" });
    expect((await sessionUser(joined.jar)).status).toBe(200);
    // Taken off the list: refused through either provider, the user row kept.
    await env.DB.prepare("DELETE FROM allowed_emails WHERE email = 'colleague@example.com'").run();
    expect((await withGitHub(account(24, "colleague@example.com"))).location.searchParams.get("error")).toBe("NOT_INVITED");
    expect((await withGoogle({ sub: "g-colleague", email: "colleague@example.com" })).location.searchParams.get("error")).toBe("NOT_INVITED");
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE email = 'colleague@example.com'")).toBe(1);
  });
});

describe("which providers are on", () => {
  it("offers GitHub alone when only its client is set: capabilities, the start, and the password refusal", async () => {
    const capabilities = validateCapabilities(await (await call("GET", "/api/capabilities", { config: GITHUB_ONLY })).json());
    expect(capabilities.ok && capabilities.value.signIn.providers).toEqual(["github"]);
    const both = validateCapabilities(await (await call("GET", "/api/capabilities")).json());
    expect(both.ok && both.value.signIn.providers).toEqual(["google", "github"]);

    await invite("colleague@example.com");
    const { jar } = await withGitHub(account(30, "colleague@example.com"), { config: GITHUB_ONLY });
    expect((await sessionUser(jar, { config: GITHUB_ONLY })).status).toBe(200);
    const refusedGoogle = await call("POST", "/api/auth/sign-in/social", { config: GITHUB_ONLY, json: { provider: "google", callbackURL: "/app" } });
    expect(refusedGoogle.status).toBe(404);

    const password = await call("POST", "/api/session", { config: GITHUB_ONLY, json: { login: "alice", password: "alice-local" } });
    expect(password.status).toBe(403);
    expect(((await password.json()) as { error: string }).error).toBe(
      "Password sign-in is turned off on this site. Use Sign in with GitHub with the address you were invited with.",
    );
    const passwordBoth = await call("POST", "/api/session", { json: { login: "alice", password: "alice-local" } });
    expect(((await passwordBoth.json()) as { error: string }).error).toContain("Use Sign in with Google or Sign in with GitHub");
  });

  it("names half a client, or no client at all, as what is missing", async () => {
    const half = await call("GET", "/api/session", { config: { ...BOTH, GITHUB_CLIENT_SECRET: "" } });
    expect(half.status).toBe(503);
    expect(((await half.json()) as { error: string }).error).toContain("the API has no GITHUB_CLIENT_SECRET.");
    const none = await call("GET", "/api/session", { config: { ...GITHUB_ONLY, GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined } });
    expect(none.status).toBe(503);
    expect(((await none.json()) as { error: string }).error).toContain(
      "client for any provider (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)",
    );
  });
});

describe("reading a GitHub account", () => {
  it("takes the primary address and GitHub's verified flag for it, and nothing else", () => {
    expect(
      primaryAddress([
        { email: "a@example.com", primary: false, verified: true },
        { email: " B@Example.com ", primary: true, verified: false },
      ]),
    ).toEqual({ email: "B@Example.com", verified: false });
    expect(primaryAddress([{ email: "a@example.com", primary: false, verified: true }])).toBeNull();
    expect(primaryAddress([{ email: "a@example.com", primary: true, verified: "yes" }])).toEqual({ email: "a@example.com", verified: false });
    expect(primaryAddress({ message: "Not Found" })).toBeNull();
    expect(primaryAddress(null)).toBeNull();
  });

  it("answers null when GitHub refuses the profile, and no address when it refuses the address list", async () => {
    const refused = vi.fn(async () => Response.json({ message: "Bad credentials" }, { status: 401 }));
    expect(await githubUserInfo("token", refused)).toBeNull();
    const noList = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/user") ? Response.json({ id: 5, login: "five", name: null, avatar_url: null, email: "public@example.com" }) : Response.json({}, { status: 403 }),
    );
    expect(await githubUserInfo("token", noList as unknown as typeof fetch)).toEqual({
      user: { name: "five", email: undefined, image: undefined, emailVerified: false },
      data: { id: 5, login: "five", name: null, avatar_url: null, email: "public@example.com" },
    });
  });
});
