// SPDX-License-Identifier: AGPL-3.0-or-later
// The dialog (M25.2, ADR-348 items 2 and 6): a question that must be answered before the work
// goes on, drawn over the workbench. The keys stay inside it while it is open (Tab goes round its
// own controls), Esc and a press beside it close it, and the control that opened it gets the keys
// back. It is marked `aria-modal`, so no key of the keyboard map fires behind it and the settings
// panel's Enter and Esc leave it alone (ADR-203, ADR-204).

import { type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import "./ui.css";

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/** What Tab stops at in the dialog, in order; a value's unit list and ? mark have keys of their own (M22.32). */
const stopsOf = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.tabIndex >= 0);

export function Dialog({
  title,
  icon,
  tone = "plain",
  note,
  details,
  size = "normal",
  onClose,
  foot,
  children,
}: {
  title: string;
  /** A small picture before the title. */
  icon?: ReactNode;
  /** What the dialog is about: a question, a Warning to accept, or something that cannot be undone. */
  tone?: "plain" | "warn" | "error";
  /** One or two sentences under the title. */
  note?: ReactNode;
  /**
   * The id of an element in the dialog whose words a screen reader says with the note when the
   * dialog opens, such as a list to read before it is answered.
   */
  details?: string;
  size?: "normal" | "wide";
  /** Esc, a press beside the dialog, and its own Cancel. */
  onClose: () => void;
  /** Its buttons, the main one last. A control marked `data-autofocus` gets the keys first. */
  foot?: ReactNode;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const noteId = useId();

  // The keys come in when it opens and go back where they were when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const own = box.current;
    if (own !== null) {
      (own.querySelector<HTMLElement>("[data-autofocus]") ?? stopsOf(own)[0] ?? own.querySelector<HTMLElement>(FOCUSABLE) ?? own).focus();
    }
    return () => before?.focus?.();
  }, []);

  return createPortal(
    <div
      className="ui-dialog-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={box}
        className="ui-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={[note === undefined ? undefined : noteId, details].filter((id) => id !== undefined).join(" ") || undefined}
        data-tone={tone}
        data-size={size}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
            return;
          }
          if (event.key !== "Tab") return;
          // Tab goes round the dialog's own controls.
          const all = stopsOf(event.currentTarget);
          const first = all[0];
          const last = all[all.length - 1];
          if (first === undefined || last === undefined) {
            event.preventDefault();
            return;
          }
          const at = document.activeElement;
          // Where the keys are on something Tab does not reach (the dialog itself, or a list
          // that opens with them), Shift+Tab goes to its last control.
          if (event.shiftKey && (at === first || !all.includes(at as HTMLElement))) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && at === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="ui-dialog-head">
          {icon !== undefined && (
            <span className="ui-dialog-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <h2 id={titleId} className="ui-dialog-title">
            {title}
          </h2>
        </div>
        {note !== undefined && (
          <p id={noteId} className="ui-dialog-note">
            {note}
          </p>
        )}
        <div className="ui-dialog-body">{children}</div>
        {foot !== undefined && <div className="ui-dialog-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** An entry of a dialog's list: a Warning to accept, a file to keep. */
export function DialogItem({ children }: { children: ReactNode }) {
  return <div className="ui-dialog-item">{children}</div>;
}
