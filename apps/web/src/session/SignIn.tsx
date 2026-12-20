// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SessionUser } from "@clearfea/spec";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { capabilities } from "../api/capabilities";
import {
  providerErrorMessage,
  providerOfAddress,
  SIGN_IN_PROVIDERS,
  type SignInProvider,
  signIn,
  startProviderSignIn,
} from "../api/session";
import { Logo } from "../layout/AppHeader";
import { ServerWords } from "./ServerWords";
import { type Access, accessLine, providerButton } from "./access";
import { CHALLENGE_UNAVAILABLE, CHALLENGE_WAITING, type Challenge, useChallenge } from "./challenge";
import { Button } from "../ui";
import "../home/screens.css";
import "./signin.css";

/**
 * What the screen offers: still asking, the local password form, or a button per provider, worded
 * by who may get an account on this server (SPEC 17.15 `access`, M22.1a), behind the server's
 * bot-check where it names one (`signIn.challenge`, M22.1b).
 */
type Offer =
  | { kind: "checking" }
  | { kind: "password" }
  | { kind: "providers"; providers: SignInProvider[]; access: Access; challenge: Challenge };

/** The provider buttons in the order the screen shows them. */
const BUTTON_ORDER: SignInProvider[] = ["google", "github"];

/**
 * The refused or failed sign-in the provider's callback reported in the address (`?error=`,
 * with `?via=` naming the provider), taken out of the address so a reload does not show it again.
 * `refused` is a server's own words for it, which the API carried (M22.1b); the address's own
 * words (`error_description`) are never read.
 */
function takeSignInError(refused: string | undefined): string | undefined {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("error");
  if (code === null) return undefined;
  const provider = providerOfAddress(url.searchParams.get("via"));
  url.searchParams.delete("error");
  url.searchParams.delete("error_description");
  url.searchParams.delete("via");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return providerErrorMessage(code, provider, refused);
}

/** "Google", "GitHub" or "Google or GitHub", for the screen's sentences. */
function names(providers: SignInProvider[]): string {
  return providers.map((provider) => SIGN_IN_PROVIDERS[provider].name).join(" or ");
}

/**
 * The sign-in screen. On a live site (M10.3, ADR-097) it is a button for each provider the
 * server's capabilities list (SPEC 17.15 `signIn.providers`: Google, GitHub or both, M19.8), with
 * a line and buttons worded by the server's `access` (M22.1a, ADR-323 reading 1), and, where the
 * server names one, its bot-check above the buttons, which wait for its token (M22.1b); locally it
 * is the form for the seeded test users (ADR-022).
 */
export function SignIn({
  onSignedIn,
  notice,
  refused,
  onBack,
  backTo = "the example",
}: {
  onSignedIn: (user: SessionUser) => void;
  /** Given on an example's page (M19.7b) and a visitor's start page (M19.6b): goes back, still signed out. */
  onBack?: () => void;
  /** Where Back goes, as its words say it: the example, or the examples of a visitor's start page. */
  backTo?: string;
  notice?: string;
  /** A server's own words for the sign-in it refused, as the API gave them (M22.1b); shown as plain text. */
  refused?: string;
}) {
  const [offer, setOffer] = useState<Offer>({ kind: "checking" });
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | undefined>(() => takeSignInError(refused) ?? notice);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<SignInProvider | null>(null);
  const checkPlace = useRef<HTMLDivElement>(null);
  const check = useChallenge(offer.kind === "providers" && offer.providers.length > 0 ? offer.challenge : null, checkPlace);

  useEffect(() => {
    let current = true;
    capabilities().then((result) => {
      if (!current) return;
      if (result.kind !== "ok") {
        setOffer({ kind: "password" });
        setProblem((was) => was ?? result.problem);
        return;
      }
      const listed = result.value.signIn.providers;
      if (listed.includes("local")) setOffer({ kind: "password" });
      else
        setOffer({
          kind: "providers",
          providers: BUTTON_ORDER.filter((provider) => listed.includes(provider)),
          access: result.value.access,
          challenge: result.value.signIn.challenge,
        });
    });
    return () => {
      current = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await signIn(login.trim(), password);
    setBusy(false);
    if (result.kind === "ok") onSignedIn(result.value);
    else setProblem(result.problem);
  }

  async function start(provider: SignInProvider) {
    if (check.kind === "waiting" || check.kind === "unavailable") return;
    setOpening(provider);
    setProblem(undefined);
    const result = await startProviderSignIn(provider, check.kind === "token" ? check.token : undefined);
    // On success the browser is already leaving for the provider.
    if (result.kind !== "ok") {
      setOpening(null);
      setProblem(result.problem);
    }
  }

  const heading = (
    <>
      <h1 className="signin-title">
        <Logo size={32} />
        ClearFEA
      </h1>
      <p className="signin-tagline">Open finite element analysis on CalculiX</p>
    </>
  );
  const back = onBack && (
    <Button kind="quiet" className="signin-back" onClick={onBack}>
      Back to {backTo}
    </Button>
  );
  // A server's own words for the sign-in it refused, a banned account's among them, are the API's
  // (M22.1b): an address in them is drawn as a link, as in a standing's words (M22.2, ADR-339
  // item 6; ADR-323 reading 5). Every other text here is plain.
  const serverWords = refused !== undefined && refused.trim() !== "" && problem === refused;
  const shownProblem = problem && (
    <p className="form-problem" role="alert">
      {serverWords ? <ServerWords words={problem} /> : problem}
    </p>
  );

  if (offer.kind === "providers") {
    const { providers, access } = offer;
    return (
      <main className="signin" aria-label="Sign in">
        <div className="signin-form">
          {heading}
          {providers.length === 0 ? (
            <p className="signin-beta">
              This site offers no way to sign in yet: no sign-in provider is set up. Tell the site's administrator.
            </p>
          ) : (
            <p className="signin-beta">{accessLine(access, names(providers))}</p>
          )}
          {shownProblem}
          {offer.challenge !== null && providers.length > 0 && (
            <>
              <div className={check.kind === "unavailable" ? "signin-challenge unavailable" : "signin-challenge"} ref={checkPlace} />
              {check.kind === "waiting" && <p className="signin-hint">{CHALLENGE_WAITING}</p>}
              {check.kind === "unavailable" && (
                <p className="form-problem" role="alert">
                  {CHALLENGE_UNAVAILABLE}
                </p>
              )}
            </>
          )}
          {providers.map((provider) => (
            <button
              key={provider}
              type="button"
              className={`${provider}-button`}
              onClick={() => start(provider)}
              disabled={opening !== null || check.kind === "waiting" || check.kind === "unavailable"}
            >
              {provider === "google" ? <GoogleMark /> : <GitHubMark />}
              {opening === provider ? `Opening ${SIGN_IN_PROVIDERS[provider].name}…` : providerButton(access, SIGN_IN_PROVIDERS[provider].name)}
            </button>
          ))}
          {providers.length > 0 && (
            <p className="signin-hint">
              {`ClearFEA reads only your name and email address from ${names(providers)}, to know who you are.`}
            </p>
          )}
          {back}
        </div>
      </main>
    );
  }

  return (
    <main className="signin" aria-label="Sign in">
      <form className="signin-form" onSubmit={submit}>
        {heading}
        <label className="screen-field">
          <span>Login</span>
          <input
            className="ui-input"
            name="login"
            autoComplete="username"
            value={login}
            onChange={(event) => setLogin(event.target.value)}
            required
          />
        </label>
        <label className="screen-field">
          <span>Password</span>
          <input
            className="ui-input"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {shownProblem}
        <Button kind="main" type="submit" disabled={busy || offer.kind === "checking"}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <p className="signin-hint">
          Local test users are listed in <code>apps/api/seed/test-users.sql</code>.
        </p>
        {back}
      </form>
    </main>
  );
}

/** GitHub's mark (Primer Octicons' `mark-github`, MIT), as GitHub's logo guidelines allow on a sign-in button. */
function GitHubMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  );
}

/** Google's "G", as Google's sign-in branding guidelines ask buttons to show it. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
