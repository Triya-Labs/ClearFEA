// SPDX-License-Identifier: AGPL-3.0-or-later
// The page any address outside the app's pages opens (a mistyped or shortened link): the sign-in
// screen's card on the canvas (M25.10a), with the way to the projects as its one main button.

import { WORKBENCH_PATH } from "../pages";
import "../session/signin.css";
import "../ui/ui.css";
import { Logo } from "./AppHeader";
import { useTheme } from "./theme";

export function NotFoundPage() {
  // The page follows the device's theme, or the one the person chose, as every page does (ADR-348 item 9).
  useTheme();
  return (
    <div className="signin-page">
      <main className="signin" aria-label="Page not found">
        <div className="signin-form">
          <h1 className="signin-title">
            <Logo size={32} />
            ClearFEA
          </h1>
          <p className="form-problem" role="alert">
            There is no page at this address. Check the link you followed, or open the workbench.
          </p>
          <a className="ui-button ui-button-main" href={WORKBENCH_PATH}>
            Go to your projects
          </a>
        </div>
      </main>
    </div>
  );
}
