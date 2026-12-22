// SPDX-License-Identifier: AGPL-3.0-or-later
// What a phone shows in the workbench's place (M25.16, ADR-395; SPEC 13.11): the start page of a
// signed-in person, a project, its page and an example are laid out for a laptop or a desktop, so a
// person who signs in on a phone is told so in a short note, with the way to open the page all the
// same. The title bar keeps the bell, the theme and the user menu (Profile, Usage, Sign out), and
// the account's own lines stand under it, so that what a waiting, a suspended or a set-to-be-deleted
// account is told, and the way to keep it, can be read there.

import { Monitor, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../ui";
import { Logo } from "./AppHeader";
import type { Theme } from "./theme";
import "../project/project.css";
import "../home/screens.css";
import "./phone.css";

/** The note's heading and its words. The width is the user guide's (chapter 1, Requirements). */
export const SMALL_SCREEN_TITLE = "The workbench needs a larger screen";
export function smallScreenWords(signedIn: boolean): string {
  const there = signedIn ? "Open this address there and sign in with the same account." : "Open this address there.";
  return `It is laid out for a laptop or desktop computer, in a window at least 1280 pixels wide. ${there}`;
}

export function SmallScreenPage({
  signedIn,
  onOpen,
  theme,
  onTheme,
  userMenu,
  notice,
  statusBar,
  overlays,
}: {
  signedIn: boolean;
  /** Opens the page the note stands for, laid out for a larger screen. */
  onOpen: () => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** The bell and the user menu, or a visitor's Sign in. */
  userMenu: ReactNode;
  /** The lines of an account held to reading or set to be deleted. */
  notice?: ReactNode;
  statusBar: ReactNode;
  /** The Usage, admin and Profile pages, drawn over the note. */
  overlays?: ReactNode;
}) {
  return (
    <div className="project-shell screen phone-page">
      <header className="app-header">
        <div className="app-brand">
          <Logo />
          <span className="app-name">
            Clear<strong>FEA</strong>
          </span>
        </div>
        <div className="app-document" />
        <div className="app-header-tools">
          <button
            type="button"
            className="header-icon"
            title={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
            aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
            onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
          {userMenu}
        </div>
      </header>
      {notice}
      <main className="project-main" aria-label="A larger screen is needed">
        <section className="project-section screen-card small-screen-note">
          <h1 className="screen-card-title">
            <Monitor size={18} aria-hidden="true" />
            {SMALL_SCREEN_TITLE}
          </h1>
          <p>{smallScreenWords(signedIn)}</p>
          <Button onClick={onOpen}>Open it anyway</Button>
        </section>
      </main>
      {statusBar}
      {overlays}
    </div>
  );
}
