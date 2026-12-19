// SPDX-License-Identifier: AGPL-3.0-or-later
// Sign in, check who is signed in, sign out (ADR-022). Shapes: packages/spec/schemas/session.schema.json.
// In "google" mode (M10.3, ADR-097) people sign in through Better Auth at /api/auth, with Google
// or GitHub (M19.8, ADR-192), and the password route here refuses; checking and ending the session work the same in both modes.
// Each way a session starts here asks the extension seam for the account's standing (M18.2,
// SPEC 17.14, ADR-166): a banned account gets no session, and the session view carries the
// standing of the others. A password or Google sign-in also asks the first-admin rule (M19.9,
// ADR-186): `admin` in the session view is the user's role, never ADMIN_EMAIL itself. The
// signed-out answer of `GET /api/session` carries, once, a server's own words for a sign-in it
// refused, which the provider's callback kept for it (M22.1b, ADR-323 reading 3).

import {
  type SessionResponse,
  type SessionUser,
  type SignedOutResponse,
  type SignInOptions,
  validateLoginRequest,
} from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { readBody } from "../body";
import { pendingDeletion } from "../db/accounts";
import { recordEvent } from "../db/events";
import { findCredentials, getUser, makeFirstAdmin, type UserWithEmail } from "../db/users";
import { seamOf } from "../seam";
import {
  type AccountStanding,
  authMode,
  configurationProblem,
  endSession,
  type SessionEnv,
  SIGNED_OUT_MESSAGE,
  sessionUserId,
  standingOf,
  startSession,
} from "../session";
import { cookieOf, forgetRefusal, overHttps, REFUSAL_COOKIE, takeRefusal } from "../session/kept";
import { configuredProviders, PROVIDER_NAMES, providerAuth, providerSettings } from "../session/providers";
import { verifyPassword } from "../session/password";
import {
  ensureSystemUser,
  ensureVerificationUser,
  MAX_FAILURES_PER_HOUR,
  recentFailures,
  recordFailure,
  startVerificationSession,
  TOKEN_ACCOUNTS,
  type TokenAccount,
  tokenMatches,
  VERIFICATION_COOKIE,
  verificationToken,
} from "../session/verification";

export const session = new Hono<SessionEnv>();

/** The password route's refusal on a site that signs in through providers, naming the buttons it shows (M19.8). */
export function passwordOffMessage(env: SessionEnv["Bindings"]): string {
  const buttons = configuredProviders(env).map((provider) => `Sign in with ${PROVIDER_NAMES[provider]}`);
  return `Password sign-in is turned off on this site. Use ${buttons.length === 0 ? "the sign-in buttons" : buttons.join(" or ")} with the address you were invited with.`;
}

// Checked against when the login is unknown, so a wrong login takes as long as a wrong password.
const DUMMY_HASH =
  "pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

/**
 * The session view of an account that may have a session; a banned one is refused before this. An
 * account set to be deleted carries when and who asked (M24.14, ADR-302), which the workbench says
 * under its title bar.
 */
function sessionUser(user: UserWithEmail, account: AccountStanding): SessionUser {
  if (account.standing === "banned") throw new Error("A banned account has no session to show.");
  const deletion = pendingDeletion(user.deletionRequestedAt, user.deletionRequestedBy);
  return {
    id: user.id,
    login: user.login,
    name: user.name,
    admin: user.role === "admin",
    standing: account.standing,
    ...(account.message !== null && { standingMessage: account.message }),
    ...(deletion !== null && { deletion: { deleteAfter: deletion.deleteAfter, requestedBy: deletion.requestedBy } }),
  };
}

session.get("/options", (c) => {
  return c.json({ signIn: authMode(c.env) === "google" ? "google" : "password" } satisfies SignInOptions);
});

session.post("/", async (c) => {
  const problem = configurationProblem(c.env);
  if (problem !== null) return c.json({ error: problem }, 503);
  if (authMode(c.env) === "google") return c.json({ error: passwordOffMessage(c.env) }, 403);
  const body = await readBody(c.req.raw, validateLoginRequest, "LoginRequest", "session.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);

  const { login, password } = body.value;
  const found = await findCredentials(c.env.DB, login);
  const matches = await verifyPassword(password, found?.passwordHash ?? DUMMY_HASH);
  if (found === null || found.passwordHash === null || !matches) {
    // The login typed is not recorded when it names nobody: it may be a password typed in the wrong box.
    await recordEvent(c.env.DB, {
      kind: "sign_in_refused",
      level: "warning",
      userId: found?.user.id ?? null,
      message: found === null ? "A password sign-in with an unknown login was refused." : `A password sign-in as ${found.user.login} was refused: wrong password.`,
      detail: { method: "password", reason: found === null ? "unknown_login" : "wrong_password" },
    });
    return c.json({ error: "The login or password is wrong. Check both and try again." }, 401);
  }
  const account = await standingOf(seamOf(c).ext, c.env, found.user.id);
  if (account.standing === "banned") {
    await recordEvent(c.env.DB, {
      kind: "sign_in_refused",
      level: "warning",
      userId: found.user.id,
      message: `A password sign-in as ${found.user.login} was refused: the account is banned.`,
      detail: { method: "password", reason: "banned" },
    });
    return c.json({ error: account.message }, 403);
  }
  await startSession(c, c.env.SESSION_SECRET ?? "", found.user.id);
  await recordEvent(c.env.DB, {
    kind: "sign_in",
    level: "info",
    userId: found.user.id,
    message: `${found.user.login} signed in with a password.`,
    detail: { method: "password" },
  });
  // A password account's address is the server's own record (the seed or the operator's), so it is
  // trusted as a verified address is.
  const madeAdmin = await makeFirstAdmin(c.env.DB, { id: found.user.id, email: found.user.email, trusted: true }, c.env.ADMIN_EMAIL);
  const user = madeAdmin ? { ...found.user, role: "admin" as const } : found.user;
  return c.json({ user: sessionUser(user, account) } satisfies SessionResponse);
});

// The live checks' sign-in (M10.9, ADR-104): `Authorization: Bearer <VERIFY_TOKEN>` signs in the one
// verification account. Answers 404, as if the route did not exist, unless the token is configured.
// With `?account=system` the same token signs in the system account instead, the examples loader's
// (M19.6a, ADR-174 item 5, ADR-181); no other account can be asked for.
const TOKEN_ACCOUNT_WORDS: Record<TokenAccount, { name: string; purpose: string }> = {
  verification: { name: "verification account", purpose: "live checks" },
  system: { name: "system account", purpose: "examples loader" },
};

/**
 * The answer of a token sign-in that failed on the server's side, most likely a database that
 * did not take a write just then (M20.21, ADR-240): one of the API's own bodies, never a bare 500,
 * and the error's class and message in the log, so the operator sees what happened.
 */
export const TOKEN_SIGN_IN_FAILED_MESSAGE =
  "The sign-in could not be completed just now: the server failed while signing in, most likely because its database was busy. Nothing was signed in. Try again in a minute.";

session.post("/verification", async (c) => {
  const wanted = verificationToken(c.env);
  if (wanted === null) return c.json({ error: "Not found." }, 404);
  try {
    return await tokenSignIn(c, wanted);
  } catch (error) {
    const name = error instanceof Error ? error.name : typeof error;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`A token sign-in failed on the server's side (${name}): ${message}`);
    return c.json({ error: TOKEN_SIGN_IN_FAILED_MESSAGE }, 503, { "Retry-After": "60" });
  }
});

/**
 * The token sign-in once the token is configured. The session's cookie is set last, after the
 * sign-in's event is written, so a sign-in that fails part way leaves no session behind.
 */
async function tokenSignIn(c: Context<SessionEnv>, wanted: string): Promise<Response> {
  const asked = c.req.query("account") ?? "verification";
  if (!Object.hasOwn(TOKEN_ACCOUNTS, asked)) {
    return c.json({ error: "The verification token signs in account=verification (the default) or account=system, nothing else." }, 400);
  }
  const which = asked as TokenAccount;
  const userId = TOKEN_ACCOUNTS[which];
  const words = TOKEN_ACCOUNT_WORDS[which];
  if ((await recentFailures(c.env.DB)) >= MAX_FAILURES_PER_HOUR) {
    return c.json({ error: "Too many wrong verification tokens in the last hour. Try again later." }, 429);
  }
  const given = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "")?.[1]?.trim() ?? "";
  if (!(await tokenMatches(given, wanted))) {
    await recordFailure(c.env.DB);
    await recordEvent(c.env.DB, {
      kind: "sign_in_refused",
      level: "warning",
      message: "A sign-in with a wrong verification token was refused.",
      detail: { method: "verification_token", reason: "wrong_token" },
    });
    return c.json({ error: "The verification token is wrong." }, 401);
  }
  await (which === "system" ? ensureSystemUser(c.env.DB) : ensureVerificationUser(c.env.DB));
  const account = await standingOf(seamOf(c).ext, c.env, userId);
  if (account.standing === "banned") {
    await recordEvent(c.env.DB, {
      kind: "sign_in_refused",
      level: "warning",
      userId,
      message: `A sign-in of the ${words.name} was refused: the account is banned.`,
      detail: { method: "verification_token", reason: "banned" },
    });
    return c.json({ error: account.message }, 403);
  }
  const user = await getUser(c.env.DB, userId);
  if (user === null) return c.json({ error: `The ${words.name} could not be created.` }, 500);
  await recordEvent(c.env.DB, {
    kind: "sign_in",
    level: "info",
    userId: user.id,
    message: `The ${words.name} signed in with its token (${words.purpose}).`,
    detail: { method: "verification_token" },
  });
  await startVerificationSession(c, wanted, userId);
  return c.json({ user: sessionUser(user, account) } satisfies SessionResponse);
}

/**
 * The words of a sign-in a server's own rule refused, which the provider's callback kept for this
 * answer (M22.1b, session/kept.ts), or null. Read once: the answer clears the cookie whatever it
 * says, and only the signed-out answer gives the words.
 */
async function keptRefusal(c: Context<SessionEnv>): Promise<string | null> {
  if (cookieOf(c.req.raw, REFUSAL_COOKIE) === null) return null;
  c.header("Set-Cookie", forgetRefusal(overHttps(c.req.raw)), { append: true });
  const settings = providerSettings(c.env);
  return authMode(c.env) === "google" && settings.ok ? takeRefusal(settings.secret, c.req.raw) : null;
}

session.get("/", async (c) => {
  const problem = configurationProblem(c.env);
  if (problem !== null) return c.json({ error: problem }, 503);
  const refusal = await keptRefusal(c);
  const userId = await sessionUserId(c);
  const user = userId === null ? null : await getUser(c.env.DB, userId);
  if (user === null) {
    return c.json({ error: SIGNED_OUT_MESSAGE, ...(refusal !== null && { refusal }) } satisfies SignedOutResponse, 401);
  }
  // An account banned since it signed in is told so in place of its session, as on every other route.
  const account = await standingOf(seamOf(c).ext, c.env, user.id);
  if (account.standing === "banned") return c.json({ error: account.message }, 403);
  return c.json({ user: sessionUser(user, account) } satisfies SessionResponse);
});

session.delete("/", async (c) => {
  if (authMode(c.env) === "google" && configurationProblem(c.env) === null) {
    // Ends the session row and clears Better Auth's cookies.
    const ended = await providerAuth(c.env, seamOf(c)).api.signOut({ headers: c.req.raw.headers, asResponse: true });
    const headers = new Headers();
    for (const cookie of ended.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", `${VERIFICATION_COOKIE}=; Path=/; Max-Age=0`);
    return new Response(null, { status: 204, headers });
  }
  endSession(c);
  return c.body(null, 204);
});
