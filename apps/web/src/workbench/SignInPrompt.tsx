// SPDX-License-Identifier: AGPL-3.0-or-later
// The prompt of the read-only workbench (SPEC 13.4, visitor mode item 2, M19.7b, ADR-190):
// anything that would change an example or queue a job (an edit, Generate, Run, Copy) opens it
// instead. Its heading follows who may get an account on this server (17.15 `access`, M22.1a,
// ADR-323 reading 1): "Sign in to copy and run this model" on the open default, "Request access
// to …" from a waiting list, "Sign up to …" where anyone may make an account. A signed-in user is
// told the example is read-only and offered Copy to my projects (13.4 item 3, M19.7c), which the
// title bar's button does at once; the prompt also says why a copy was not made.

import { Lock } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useAccess, visitorPrompt, wayIn } from "../session/access";
import { heldProps, useHeld } from "../session/held";

/** What the person tried: an edit of the setup, Generate (a mesh), Run, or Copy. */
export type PromptAction = "edit" | "generate" | "run" | "copy";

/** The line under the heading, by what the person tried. */
export const PROMPT_LINES: Record<PromptAction, string> = {
  edit: "This example is read-only: its setup, mesh and results can be looked at, not changed.",
  generate: "Generating a mesh needs a copy of this model of your own.",
  run: "Running this model needs a copy of it of your own.",
  copy: "A copy is a private project of your own with this example's results, ready to change and run.",
};

/** What a signed-in user is told (M19.7c): the example stays as it is; a copy of their own can change. */
export const READ_ONLY_HEADING = "This example is read-only";
export const COPY_OFFER = "Copy it to your projects to change it and run it.";

export function SignInPrompt({
  action,
  signedIn,
  onSignIn,
  onCopy,
  copying = false,
  copyProblem,
  onClose,
}: {
  action: PromptAction;
  /** A signed-in user has nothing to sign in to, and is offered the copy instead. */
  signedIn: boolean;
  onSignIn: () => void;
  /** Copies the example into the signed-in user's projects. */
  onCopy: () => void;
  /** While the copy is being made. */
  copying?: boolean;
  /** Why the last copy was not made. */
  copyProblem?: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const access = useAccess();
  // An account held to reading (M22.2) cannot copy the example: greyed, with the reason.
  const held = useHeld();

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
          {signedIn ? READ_ONLY_HEADING : visitorPrompt(access)}
        </h2>
        <p className="visitor-prompt-line">{PROMPT_LINES[action]}</p>
        {signedIn && action !== "copy" && <p className="visitor-prompt-line">{COPY_OFFER}</p>}
        {signedIn && copyProblem !== undefined && (
          <p className="form-problem" role="alert">
            The copy was not made. {copyProblem}
          </p>
        )}
        <div className="home-dialog-actions">
          {signedIn ? (
            <>
              <button ref={first} type="button" className="visitor-prompt-go" onClick={onCopy} {...heldProps(held, copying)}>
                {copying ? "Copying…" : copyProblem === undefined ? "Copy to my projects" : "Try again"}
              </button>
              <button type="button" onClick={onClose}>
                Keep looking
              </button>
            </>
          ) : (
            <>
              <button ref={first} type="button" className="visitor-prompt-go" onClick={onSignIn}>
                {wayIn(access)}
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
