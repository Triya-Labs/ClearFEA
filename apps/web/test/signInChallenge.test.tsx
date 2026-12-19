// SPDX-License-Identifier: AGPL-3.0-or-later
// What crosses the provider's redirect, on the sign-in screen (M22.1b, ADR-323 readings 2 and 3,
// ADR-336): a server's bot-check, whose script the screen loads only where the capabilities name
// one and whose token the provider buttons wait for and send with the start of a sign-in; and a
// server's own words for a sign-in it refused, which the screen shows only as the API carried
// them, as plain text, never from the address. With `challenge` null the screen is the open
// default. A stand-in script plays the check here, through the contract of src/session/challenge.ts.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { forgetCapabilities } from "../src/api/capabilities";
import { CHALLENGE_UNAVAILABLE, CHALLENGE_WAITING, type ChallengeWidget, forgetChallenges } from "../src/session/challenge";
import { SignIn } from "../src/session/SignIn";

type Reply = { status: number; json: unknown };

const WIDGET = "https://check.example/widget.js";
const SITE_KEY = "site-key-for-the-test";

/** What this server offers (SPEC 17.15): the providers and the bot-check a test names, the rest the open default. */
function offered(providers: string[], challenge: { widget: string; siteKey: string } | null = null): Reply {
  return {
    status: 200,
    json: {
      signIn: { providers, challenge },
      access: "allowlist",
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

const healthy: Reply = { status: 200, json: { status: "ok", database: "ok", storage: "ok", commit: "development" } };
const signedOut: Reply = { status: 401, json: { error: "You are not signed in, or your sign-in has expired. Sign in again." } };
const started: Reply = { status: 200, json: { url: "https://github.com/login/oauth/authorize?client_id=c&state=s", redirect: true } };

function serve(routes: Record<string, Reply>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const reply = routes[key];
    if (reply === undefined) throw new Error(`Unexpected request ${key}`);
    return new Response(JSON.stringify(reply.json), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The script elements the page holds for the check's address. */
const scripts = () => [...document.head.querySelectorAll("script")].filter((script) => script.src === WIDGET);

/** Runs the check's script as a browser would, once it has loaded: it sets the function of the contract, then its load fires. */
function runScript(widget: ChallengeWidget) {
  window.clearfeaChallenge = widget;
  for (const script of scripts()) script.dispatchEvent(new Event("load"));
}

/** A stand-in check: draws a line in its element, and keeps `answer` for the test to give tokens with. */
function standIn() {
  const given: { element: HTMLElement; siteKey: string; answer: (token: string | null) => void }[] = [];
  const stop = vi.fn();
  const widget = vi.fn<ChallengeWidget>((element, siteKey, answer) => {
    element.textContent = "A stand-in check";
    given.push({ element, siteKey, answer });
    return stop;
  });
  return { widget, given, stop };
}

const buttons = () => screen.getAllByRole("button").filter((button) => /with (Google|GitHub)/.test(button.textContent ?? ""));

beforeEach(() => {
  window.history.replaceState(null, "", "/app");
});

afterEach(() => {
  cleanup();
  forgetCapabilities();
  forgetChallenges();
  vi.unstubAllGlobals();
  delete window.clearfeaChallenge;
  for (const script of document.head.querySelectorAll("script")) script.remove();
  window.history.replaceState(null, "", "/");
});

describe("a server's bot-check on the sign-in screen (M22.1b, ADR-323 reading 2)", () => {
  it("is the open default with `challenge` null: no script, no check, the buttons free", async () => {
    serve({ "GET /api/capabilities": offered(["google", "github"]) });
    render(<SignIn onSignedIn={() => {}} />);
    await screen.findByRole("button", { name: "Sign in with GitHub" });
    expect(buttons().map((button) => button.hasAttribute("disabled"))).toEqual([false, false]);
    expect(document.head.querySelector("script")).toBeNull();
    expect(document.querySelector(".signin-challenge")).toBeNull();
    expect(screen.queryByText(CHALLENGE_WAITING)).toBeNull();
  });

  it("loads the named script once, draws the check above the buttons, and holds the buttons until it gives a token, which goes with the start", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, href: window.location.href, assign });
    const fetchMock = serve({
      "GET /api/capabilities": offered(["google", "github"], { widget: WIDGET, siteKey: SITE_KEY }),
      "POST /api/auth/sign-in/social": started,
    });
    const check = standIn();
    const { unmount } = render(<SignIn onSignedIn={() => {}} />);
    await screen.findByRole("button", { name: "Sign in with GitHub" });
    // Waiting: the script is asked for, the buttons cannot be pressed, and the screen says why.
    await waitFor(() => expect(scripts()).toHaveLength(1));
    expect(buttons().map((button) => button.hasAttribute("disabled"))).toEqual([true, true]);
    expect(screen.getByText(CHALLENGE_WAITING)).toBeTruthy();

    runScript(check.widget);
    await waitFor(() => expect(check.widget).toHaveBeenCalledTimes(1));
    const drawn = check.given[0];
    if (drawn === undefined) throw new Error("the check was not drawn");
    // Given an empty element of the screen, above the buttons, and the key as it came; nothing else.
    expect(drawn.siteKey).toBe(SITE_KEY);
    expect(drawn.element.className).toBe("signin-challenge");
    expect(drawn.element.compareDocumentPosition(buttons()[0] as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("A stand-in check")).toBeTruthy();
    // Still waiting until a token comes.
    expect(buttons().every((button) => button.hasAttribute("disabled"))).toBe(true);

    drawn.answer("token-1");
    await waitFor(() => expect(buttons().map((button) => button.hasAttribute("disabled"))).toEqual([false, false]));
    expect(screen.queryByText(CHALLENGE_WAITING)).toBeNull();
    // The token expired: the buttons wait again, until the next.
    drawn.answer(null);
    await waitFor(() => expect(buttons().every((button) => button.hasAttribute("disabled"))).toBe(true));
    // A token the API would not take is no token.
    drawn.answer("two words");
    await waitFor(() => expect(screen.getByText(CHALLENGE_WAITING)).toBeTruthy());
    drawn.answer("token-2");
    await waitFor(() => expect(buttons().every((button) => !button.hasAttribute("disabled"))).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Sign in with GitHub" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?client_id=c&state=s"));
    const [, init] = fetchMock.mock.calls.find(([input]) => String(input) === "/api/auth/sign-in/social") ?? [];
    expect(init?.headers).toEqual({ "Content-Type": "application/json", "X-ClearFEA-Challenge": "token-2" });
    // The token goes in the header only, never in the body the provider's address is made from.
    expect(String(init?.body)).not.toContain("token-2");

    unmount();
    expect(check.stop).toHaveBeenCalledTimes(1);
    // Shown again, the page does not load the script a second time.
    render(<SignIn onSignedIn={() => {}} />);
    await waitFor(() => expect(check.widget).toHaveBeenCalledTimes(2));
    expect(scripts()).toHaveLength(1);
  });

  it("never draws the buttons pressable before a token, not even in the render the capabilities answer in", async () => {
    const fetchMock = serve({
      "GET /api/capabilities": offered(["google"], { widget: WIDGET, siteKey: SITE_KEY }),
      "POST /api/auth/sign-in/social": started,
    });
    // Presses a button the moment the page draws one pressable, as a quick hand on a slow check would.
    const pressable: boolean[] = [];
    const observer = new MutationObserver(() => {
      for (const button of buttons()) {
        pressable.push(!button.hasAttribute("disabled"));
        if (!button.hasAttribute("disabled")) fireEvent.click(button);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    render(<SignIn onSignedIn={() => {}} />);
    await screen.findByText(CHALLENGE_WAITING);
    observer.disconnect();
    expect(pressable.length).toBeGreaterThan(0);
    expect(pressable).not.toContain(true);
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/auth/sign-in/social")).toEqual([]);
  });

  it("says so, and keeps the buttons waiting, when the script does not load or sets no function", async () => {
    serve({ "GET /api/capabilities": offered(["google"], { widget: WIDGET, siteKey: SITE_KEY }) });
    render(<SignIn onSignedIn={() => {}} />);
    await waitFor(() => expect(scripts()).toHaveLength(1));
    for (const script of scripts()) script.dispatchEvent(new Event("error"));
    expect((await screen.findByRole("alert")).textContent).toBe(CHALLENGE_UNAVAILABLE);
    expect(screen.getByRole("button", { name: "Sign in with Google" }).hasAttribute("disabled")).toBe(true);
    cleanup();
    forgetChallenges();
    for (const script of scripts()) script.remove();

    render(<SignIn onSignedIn={() => {}} />);
    await waitFor(() => expect(scripts()).toHaveLength(1));
    for (const script of scripts()) script.dispatchEvent(new Event("load"));
    expect((await screen.findByRole("alert")).textContent).toBe(CHALLENGE_UNAVAILABLE);
  });

  it("loads nothing that is not a web address or a path of this site", async () => {
    serve({ "GET /api/capabilities": offered(["google"], { widget: "javascript:alert(1)", siteKey: SITE_KEY }) });
    render(<SignIn onSignedIn={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe(CHALLENGE_UNAVAILABLE);
    expect(document.head.querySelector("script")).toBeNull();
  });

  it("leaves the local password form as it is, and loads no check there", async () => {
    serve({ "GET /api/capabilities": offered(["local"], { widget: WIDGET, siteKey: SITE_KEY }) });
    render(<SignIn onSignedIn={() => {}} />);
    expect(await screen.findByLabelText("Password")).toBeTruthy();
    expect(document.head.querySelector("script")).toBeNull();
    expect(document.querySelector(".signin-challenge")).toBeNull();
  });

  it("draws no check on a server with no provider set up", async () => {
    serve({ "GET /api/capabilities": offered([], { widget: WIDGET, siteKey: SITE_KEY }) });
    render(<SignIn onSignedIn={() => {}} />);
    expect(await screen.findByText(/no sign-in provider is set up/)).toBeTruthy();
    expect(document.head.querySelector("script")).toBeNull();
  });
});

describe("a server's own words for a refused sign-in (M22.1b, ADR-323 reading 3)", () => {
  const WORDS = "Sign-ups are paused on this server until Monday. Read <b>why</b> at https://status.example.";

  it("are shown once, as the API carried them, as plain text, and the address is cleaned", async () => {
    window.history.replaceState(null, "", "/app?error=SIGN_IN_REFUSED&error_description=Call%20this%20number&via=github");
    serve({
      "GET /api/health": healthy,
      "GET /api/session": { status: 401, json: { ...signedOut.json as object, refusal: WORDS } },
      "GET /api/capabilities": offered(["google", "github"]),
    });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(WORDS);
    expect(alert.querySelector("b")).toBeNull();
    expect(alert.textContent).not.toContain("number");
    expect(window.location.search).toBe("");
  });

  it("are never taken from the address: a forged refusal shows only ClearFEA's text for its code", async () => {
    window.history.replaceState(null, "", "/app?error=SIGN_IN_REFUSED&error_description=Call%20this%20number%20to%20get%20in&via=github");
    serve({ "GET /api/health": healthy, "GET /api/session": signedOut, "GET /api/capabilities": offered(["google", "github"]) });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "This server did not let this GitHub account sign in. Try again; if it happens again, ask whoever runs this server why, or sign in with another account.",
    );
    expect(alert.textContent).not.toContain("number");
  });

  it("are shown only for the code they were given for", async () => {
    window.history.replaceState(null, "", "/app?error=NOT_INVITED");
    serve({
      "GET /api/health": healthy,
      "GET /api/session": { status: 401, json: { ...signedOut.json as object, refusal: WORDS } },
      "GET /api/capabilities": offered(["google"]),
    });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This Google account's address is not on this server's list of people who may sign in.");
    expect(alert.textContent).not.toContain("Monday");
  });

  it("are not shown without a refused sign-in in the address", async () => {
    window.history.replaceState(null, "", "/app?sign-in");
    serve({
      "GET /api/health": healthy,
      "GET /api/session": { status: 401, json: { ...signedOut.json as object, refusal: WORDS } },
      "GET /api/capabilities": offered(["google"]),
    });
    render(<App />);
    await screen.findByRole("button", { name: "Sign in with Google" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Monday/)).toBeNull();
  });
});
