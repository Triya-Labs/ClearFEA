// SPDX-License-Identifier: AGPL-3.0-or-later
// What stands in a page's place when drawing it stopped on a fault (M22.25, ADR-406). React takes the
// whole page away then, which left an empty white window with no word. The screen is the sign-in
// screen's card on the canvas, as the page for an address that is not there: what happened, what is
// kept, and Reload as its one main button. A page file that is missing after a new version went live
// reloads the page by itself first, once (pageFile.ts).

import { Component, type ReactNode, useEffect } from "react";
import { WORKBENCH_PATH } from "../pages";
import "../session/signin.css";
import { Button } from "../ui";
import "../ui/ui.css";
import { Logo } from "./AppHeader";
import "./errorScreen.css";
import { PageFileMissing, reloadsFor } from "./pageFile";
import { useTheme } from "./theme";

export const FAULT_WORDS =
  "This page stopped because of a fault in ClearFEA. Reload it to go on. What was saved is kept, and a mesh or a run that has started goes on by itself.";
export const FAULT_AGAIN =
  "A change that was not saved has to be made again. If the page stops again after the reload, open your projects instead, and tell the site's administrator what you did and what stands under Details.";
export const MISSING_WORDS =
  "A file this page needs did not load. The connection may have dropped, or a new version of ClearFEA may have taken the place of the one you had open. Reload the page.";

const reloadPage = () => window.location.reload();

type Props = {
  children: ReactNode;
  /** Loads the page again; the browser's own reload unless a test gives another. */
  reload?: () => void;
};

export class ErrorScreen extends Component<Props, { fault: unknown; stopped: boolean; reloading: boolean }> {
  override state = { fault: null as unknown, stopped: false, reloading: false };

  static getDerivedStateFromError(fault: unknown) {
    return { fault, stopped: true };
  }

  override componentDidCatch(fault: unknown) {
    if (!(fault instanceof PageFileMissing) || !reloadsFor(fault)) return;
    this.setState({ reloading: true });
    (this.props.reload ?? reloadPage)();
  }

  override render() {
    if (!this.state.stopped) return this.props.children;
    if (this.state.reloading) return <div className="signin-page" />;
    return <Stopped fault={this.state.fault} reload={this.props.reload ?? reloadPage} />;
  }
}

function Stopped({ fault, reload }: { fault: unknown; reload: () => void }) {
  useTheme();
  // Nothing of the app is left to follow the browser's Back: the page it goes to is loaded anew.
  useEffect(() => {
    window.addEventListener("popstate", reload);
    return () => window.removeEventListener("popstate", reload);
  }, [reload]);
  const missing = fault instanceof PageFileMissing;
  return (
    <div className="signin-page">
      <main className="signin" aria-label="The page stopped">
        <div className="signin-form error-screen">
          <h1 className="signin-title">
            <Logo size={32} />
            ClearFEA
          </h1>
          <p className="form-problem" role="alert">
            {missing ? MISSING_WORDS : FAULT_WORDS}
          </p>
          {!missing && <p className="signin-hint">{FAULT_AGAIN}</p>}
          <Button kind="main" onClick={reload}>
            Reload the page
          </Button>
          <a className="ui-button ui-button-plain" href={WORKBENCH_PATH}>
            Go to your projects
          </a>
          <details className="error-details">
            <summary>Details</summary>
            <code>{fault instanceof Error ? `${fault.name}: ${fault.message}` : String(fault)}</code>
          </details>
        </div>
      </main>
    </div>
  );
}
