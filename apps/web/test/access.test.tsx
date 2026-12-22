// SPDX-License-Identifier: AGPL-3.0-or-later
// Words by who may get an account (M22.1a, SPEC 17.15 `access`, ADR-323 reading 1): the sign-in
// screen, the visitor prompt and the landing page's way in, each rendered for every value of
// `access` with no provider, one and two, the capabilities answered as the server would. The
// expected words are written out here, so a change of them is a change of this file too.

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { LandingPage } from "../src/landing/LandingPage";
import { providerErrorMessage, providerStartRefused } from "../src/api/session";
import { type Access, accessLine, OPEN_DEFAULT_ACCESS } from "../src/session/access";
import { CHALLENGE_UNAVAILABLE, CHALLENGE_WAITING } from "../src/session/challenge";
import { SignIn } from "../src/session/SignIn";
import { SignInPrompt } from "../src/workbench/SignInPrompt";

type Reply = { status: number; json: unknown };

/** What this server offers (SPEC 17.15): the providers and the access a test names, the rest the open default. */
function offered(providers: string[], access: Access): Reply {
  return {
    status: 200,
    json: {
      signIn: { providers, challenge: null },
      access,
      quota: false,
      load: false,
      visitorExamples: true,
      publish: false,
      feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
      links: {},
      commits: { workbench: "development" },
    },
  };
}

function serve(routes: Record<string, Reply>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      const reply = routes[key];
      if (reply === undefined) throw new Error(`Unexpected request ${key}`);
      return new Response(JSON.stringify(reply.json), { status: reply.status });
    }),
  );
}

afterEach(() => {
  cleanup();
  forgetCapabilities();
  vi.unstubAllGlobals();
});

/** No provider, one, and two, as the capabilities list them. */
const PROVIDER_SETS = [
  { name: "no provider", providers: [] as string[], names: null },
  { name: "Google alone", providers: ["google"], names: "Google" },
  { name: "GitHub alone", providers: ["github"], names: "GitHub" },
  { name: "Google and GitHub", providers: ["google", "github"], names: "Google or GitHub" },
];

/** Reading 1's words for each kind of access, with the providers' names where a sentence names them. */
const WORDS: Record<
  Access,
  {
    line: (names: string | null) => string;
    button: (name: string) => string;
    prompt: string;
    promptButton: string;
    landingButton: string;
    accountTitle: string;
    accountNote: string;
  }
> = {
  allowlist: {
    line: (names) =>
      names === null
        ? "Sign in with the account whose address is on this site's list."
        : `Sign in with the ${names} account whose address is on this site's list.`,
    button: (name) => `Sign in with ${name}`,
    prompt: "Sign in to copy and run this model",
    promptButton: "Sign in",
    landingButton: "Sign in",
    accountTitle: "Sign in with an address this site knows",
    accountNote: "Not on the list yet? Ask the site's administrator to add your address.",
  },
  waitlist: {
    line: (names) =>
      names === null
        ? "New accounts start on a waiting list. Request access by signing in, and you will see where you stand."
        : `New accounts start on a waiting list. Request access with your ${names} account, and once you are signed in you will see where you stand.`,
    button: (name) => `Request access with ${name}`,
    prompt: "Request access to copy and run this model",
    promptButton: "Request access",
    landingButton: "Request access",
    accountTitle: "Request access, then wait to be let in",
    accountNote: "Asked already? Sign in to see where you stand.",
  },
  open: {
    line: (names) => (names === null ? "Sign in, or make an account." : `Sign in, or make an account, with ${names}.`),
    button: (name) => `Sign in with ${name}`,
    prompt: "Sign up to copy and run this model",
    promptButton: "Sign up",
    landingButton: "Sign up",
    accountTitle: "Make an account and start",
    accountNote: "Your account is made the first time you sign in.",
  },
};

const NAMES: Record<string, string> = { google: "Google", github: "GitHub" };

const CASES = (["allowlist", "waitlist", "open"] as const).flatMap((access) => PROVIDER_SETS.map((set) => ({ access, ...set })));

describe("the open default", () => {
  it("is the allowlist, whose words are reading 1's", () => {
    expect(OPEN_DEFAULT_ACCESS).toBe("allowlist");
    expect(WORDS.allowlist.line("Google")).toBe("Sign in with the Google account whose address is on this site's list.");
    expect(WORDS.allowlist.prompt).toBe("Sign in to copy and run this model");
  });
});

describe("the sign-in screen by access (M22.1a)", () => {
  it.each(CASES)("$access, $name", async ({ access, providers, names }) => {
    serve({ "GET /api/capabilities": offered(providers, access) });
    render(<SignIn onSignedIn={() => undefined} />);
    const main = await screen.findByRole("main", { name: "Sign in" });
    if (names === null) {
      // Nothing to press: the server has no provider, whoever it lets in.
      expect(await within(main).findByText(/no sign-in provider is set up\. Tell the site's administrator\./)).toBeTruthy();
      expect(within(main).queryAllByRole("button")).toEqual([]);
      return;
    }
    expect(await within(main).findByText(WORDS[access].line(names))).toBeTruthy();
    // One button for each provider, in the screen's order (M19.8), worded by the access.
    expect(within(main).getAllByRole("button").map((button) => button.textContent)).toEqual(
      providers.map((provider) => WORDS[access].button(NAMES[provider] as string)),
    );
    expect(main.textContent).not.toMatch(/closed beta|invit/i);
    // Plain words: no server and no operator (ADR-340).
    expect(main.textContent).not.toMatch(/server|operator/i);
  });

  it("keeps the local password form as it is, whatever the access", async () => {
    serve({ "GET /api/capabilities": offered(["local"], "waitlist") });
    render(<SignIn onSignedIn={() => undefined} />);
    expect(await screen.findByLabelText("Password")).toBeTruthy();
    expect(screen.queryByText(/waiting list/)).toBeNull();
  });
});

describe("the visitor prompt by access (M22.1a)", () => {
  it.each(CASES)("$access, $name", async ({ access, providers }) => {
    serve({ "GET /api/capabilities": offered(providers, access) });
    render(<SignInPrompt action="run" signedIn={false} onSignIn={() => undefined} onCopy={() => undefined} onClose={() => undefined} />);
    const dialog = await screen.findByRole("dialog", { name: WORDS[access].prompt });
    expect(within(dialog).getAllByRole("button").map((button) => button.textContent)).toEqual([WORDS[access].promptButton, "Keep looking"]);
  });

  it("tells a signed-in user the example is read-only, whatever the access", async () => {
    serve({ "GET /api/capabilities": offered(["google"], "waitlist") });
    render(<SignInPrompt action="run" signedIn onSignIn={() => undefined} onCopy={() => undefined} onClose={() => undefined} />);
    expect(await screen.findByRole("dialog", { name: "This example is read-only" })).toBeTruthy();
    expect(screen.queryByText(/Request access/)).toBeNull();
  });
});

describe("the landing page's way in by access (M22.1a)", () => {
  it.each(CASES)("$access, $name", async ({ access, providers, names }) => {
    serve({ "GET /api/session": { status: 401, json: { error: "You are not signed in." } }, "GET /api/capabilities": offered(providers, access) });
    render(<LandingPage />);
    // The line under the first button, as the sign-in screen's.
    expect(await screen.findByText(WORDS[access].line(names))).toBeTruthy();
    // The large buttons name the one provider as the sign-in screen does; otherwise the way in alone.
    const only = providers.length === 1 ? (NAMES[providers[0] as string] as string) : null;
    const large = only === null ? WORDS[access].landingButton : WORDS[access].button(only);
    const links = await screen.findAllByRole("link", { name: large });
    // The header's small one always says Sign in.
    const signIn = screen.getAllByRole("link", { name: "Sign in" });
    expect(large === "Sign in" ? links.length : links.length + signIn.length).toBe(3);
    for (const link of [...links, ...signIn]) expect(link.getAttribute("href")).toBe("/app?sign-in");
    const account = screen.getByRole("region", { name: WORDS[access].accountTitle });
    expect(within(account).getByText(WORDS[access].accountNote)).toBeTruthy();
    expect(
      within(account).getByText(names === null ? "Cloud-based, with nothing to install" : `Cloud-based, with nothing to install: all you need is your ${names} account`),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/closed beta|invit/i);
    expect(account.textContent).not.toMatch(/server|operator/i);
  });
});

describe("the sign-in screen's own words name no server and no operator (ADR-340)", () => {
  const providers = [null, "google", "github"] as const;
  const codes = ["SIGN_IN_REFUSED", "NOT_INVITED", "access_denied", "account_not_linked", "email_not_found", "state_mismatch", "<b>made up</b>"];

  it.each(codes)("the words for %s", (code) => {
    for (const provider of providers) expect(providerErrorMessage(code, provider)).not.toMatch(/server|operator/i);
  });

  it("the words for a start that failed, the check's words and every access line", () => {
    for (const provider of ["google", "github"] as const) {
      for (const status of [403, 500]) expect(providerStartRefused(status, "{}", provider)).not.toMatch(/server|operator/i);
    }
    expect(CHALLENGE_WAITING).not.toMatch(/server|operator/i);
    expect(CHALLENGE_UNAVAILABLE).not.toMatch(/server|operator/i);
    for (const access of ["allowlist", "waitlist", "open"] as const) {
      for (const names of [null, "Google", "Google or GitHub"]) expect(accessLine(access, names)).not.toMatch(/server|operator/i);
    }
  });

  it("shows a server's own refusal words as they came, whatever they say", () => {
    expect(providerErrorMessage("SIGN_IN_REFUSED", "google", "This server takes no new accounts today.")).toBe("This server takes no new accounts today.");
  });
});
