// SPDX-License-Identifier: AGPL-3.0-or-later
// The prompt of the read-only workbench (SPEC 13.4, visitor mode item 2, M19.7b, ADR-190):
// anything that would change an example or queue a job (an edit, Generate, Run, Copy) opens it
// instead. Its words are 13.4's default; a server's own wording from its capabilities (17.15) is
// M22.2's. A signed-in user is told the example is read-only; Copy to my projects is M19.7c's.

import { Lock } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { SIGN_IN_PROMPT } from "../visit/reader";

/** What the person tried: an edit of the setup, Generate (a mesh), Run, or Copy. */
export type PromptAction = "edit" | "generate" | "run" | "copy";

/** The line under the heading, by what the person tried. */
export const PROMPT_LINES: Record<PromptAction, string> = {
  edit: "This example is read-only: its setup, mesh and results can be looked at, not changed.",
  generate: "Generating a mesh needs a copy of this model of your own.",
  run: "Running this model needs a copy of it of your own.",
  copy: "A copy is a private project of your own with this example's results, ready to change and run.",
};

/** What a signed-in user is told until Copy to my projects is built (M19.7c). */
export const READ_ONLY_HEADING = "This example is read-only";
export const COPY_NOT_YET = "Copying an example to your projects is not available yet.";

export function SignInPrompt({
  action,
  signedIn,
  onSignIn,
  onClose,
}: {
  action: PromptAction;
  /** A signed-in user has nothing to sign in to. */
  signedIn: boolean;
  onSignIn: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    first.current?.focus();
  }, []);

  return (
    <div className="home-dialog-backdrop">
      <div
        className="pane home-dialog visitor-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={box}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
            return;
          }
          // The prompt is modal: Tab and Shift+Tab go round its own buttons.
          if (event.key !== "Tab" || box.current === null) return;
          const buttons = [...box.current.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.disabled);
          const head = buttons[0];
          const tail = buttons[buttons.length - 1];
          if (head === undefined || tail === undefined) return;
          if (event.shiftKey && document.activeElement === head) {
            event.preventDefault();
            tail.focus();
          } else if (!event.shiftKey && document.activeElement === tail) {
            event.preventDefault();
            head.focus();
          }
        }}
      >
        <h2 id={titleId} className="home-dialog-title visitor-prompt-title">
          <Lock size={18} aria-hidden="true" />
          {signedIn ? READ_ONLY_HEADING : SIGN_IN_PROMPT}
        </h2>
        <p className="visitor-prompt-line">{PROMPT_LINES[action]}</p>
        {signedIn && <p className="visitor-prompt-line">{COPY_NOT_YET}</p>}
        <div className="home-dialog-actions">
          {signedIn ? (
            <button ref={first} type="button" className="visitor-prompt-go" onClick={onClose}>
              Keep looking
            </button>
          ) : (
            <>
              <button ref={first} type="button" className="visitor-prompt-go" onClick={onSignIn}>
                Sign in
              </button>
              <button type="button" onClick={onClose}>
                Keep looking
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
