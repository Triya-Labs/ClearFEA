// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page of a visitor who is not signed in (ADR-173 reading 9, M19.6b, ADR-195): where the
// server serves visitors (capability `visitorExamples`, SPEC 17.15), /app shows the Examples and
// Verification tabs and Sign in, and nothing that needs an account: no projects, no New area, no
// usage. Opening an example goes to the read-only workbench at /app/s/<id> (M19.7b), a
// verification case to its page at /app/verification/<id> (M21.6), which opens it there in turn.
// Where the server serves no visitors, /app is the sign-in screen as before.

import { Moon, Sun } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DocsLink } from "../docs/DocsLink";
import { Logo } from "../layout/AppHeader";
import type { Theme } from "../layout/theme";
import { useAccess, wayIn } from "../session/access";
import { ExamplesTab, LibraryChoice, type LibraryTab, useLibrary, VerificationTab } from "./Library";
import "./home.css";
import "./screens.css";

const TABS: readonly { id: LibraryTab; name: string }[] = [
  { id: "examples", name: "Examples" },
  { id: "verification", name: "Verification" },
];

export function VisitorHome({
  theme,
  onTheme,
  openOn,
  onOpenExample,
  onOpenCase,
  onSignedOut,
  signIn,
  statusBar,
}: {
  theme: Theme;
  onTheme: (next: Theme) => void;
  /** The tab the page opens on: a case's page goes back to Verification (M21.6). */
  openOn?: "examples" | "verification";
  onOpenExample: (id: string) => void;
  /** Opens a verification case's page (M21.6). */
  onOpenCase: (id: string) => void;
  /** The server asked for a session after all: the sign-in screen then. */
  onSignedOut: (problem: string) => void;
  /** The title bar's Sign in. */
  signIn: ReactNode;
  statusBar: ReactNode;
}) {
  const [tab, setTab] = useState<LibraryTab>(openOn ?? "examples");
  const [chosen, setChosen] = useState<string | null>(null);
  const library = useLibrary(onSignedOut);
  // The way in follows who may get an account on this server (SPEC 17.15 `access`, M22.1a).
  const access = useAccess();

  return (
    <div className="home-shell home-shell-visitor screen">
      <header className="app-header">
        <div className="app-brand">
          <Logo />
          <span className="app-name">
            Clear<strong>FEA</strong>
          </span>
        </div>
        <div className="app-document">
          <span className="app-file">Examples and verification cases</span>
        </div>
        <div className="app-header-tools">
          <DocsLink />
          <button
            type="button"
            className="header-icon"
            title={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
            aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
            onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
          {signIn}
        </div>
      </header>

      <main className="home-main" aria-label={tab === "examples" ? "Examples" : "Verification"}>
        <section className="home-visitor-intro" aria-label="About these models">
          <p>
            Open any of these models without an account: its setup, mesh and stored results, read-only. {wayIn(access)} to
            copy one to your projects, change it and run it.
          </p>
        </section>
        <div className="home-tabs" role="tablist" aria-label="Start page">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`home-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="home-tab-panel"
              className="home-tab"
              onClick={() => {
                setTab(t.id);
                setChosen(null);
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
        <div className="home-tab-panel" id="home-tab-panel" role="tabpanel" aria-labelledby={`home-tab-${tab}`}>
          {tab === "examples" ? (
            <ExamplesTab library={library} selectedId={chosen} onSelect={setChosen} onOpen={onOpenExample} />
          ) : (
            <VerificationTab library={library} selectedId={chosen} onSelect={setChosen} onOpen={onOpenCase} />
          )}
        </div>
      </main>

      <aside className="pane home-info" aria-label="Details">
        <LibraryChoice library={library} tab={tab} chosen={chosen} onOpen={onOpenExample} onOpenCase={onOpenCase} />
      </aside>
      {statusBar}
    </div>
  );
}
