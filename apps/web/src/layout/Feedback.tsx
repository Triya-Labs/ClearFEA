// SPDX-License-Identifier: AGPL-3.0-or-later
// The Feedback dialog (SPEC 13.3, Tools / Help, 17.15, 22.1; M22.6a, ADR-346, ADR-323 reading 9),
// over the workbench as the keyboard map is. The Tools tab's Feedback and the Help menu open it.
// One dialog for every site: the person types a note and sees beside it everything that goes with
// it, before it goes: the open project's and run's identifiers, the page's path, the browser's
// description of itself, the window's size and the workbench's commit. It is given two ids and
// nothing else of the workbench, so no name, model, setup or result can go.
//
// Where this site's capabilities name a route of its own, Send sends the note there and the site's
// answer is shown as plain text; a refusal is shown in the site's words (M22.4). Any other address,
// this repository's new-issue form by default, is opened in a new tab with the note filled in, and
// the workbench sends nothing itself.

import type { FeedbackNote, FeedbackResponse } from "@clearfea/spec";
import { MessageSquare, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { capabilities } from "../api/capabilities";
import { type FeedbackTarget, NOTE_LIMIT, addressWithNote, detailRows, feedbackDetails, feedbackTarget, sendFeedback } from "../api/feedback";
import { type Refusal, refusalOf } from "../api/request";
import { RefusalNote } from "../jobs/RefusalNote";

type Details = Omit<FeedbackNote, "note">;

type Read = { kind: "reading" } | { kind: "failed"; problem: string } | { kind: "read"; target: FeedbackTarget; details: Details };

/** Where an opened form is, in the dialog's words: the host of another site, or this one. */
function formPlace(target: Extract<FeedbackTarget, { kind: "open" }>): string {
  return target.host === null ? "a page of this site" : target.host;
}

/** Opens the form in a new tab, which gets no handle on this one. */
function openForm(address: string): void {
  window.open(address, "_blank", "noopener,noreferrer");
}

export function Feedback({ projectId, runId, onClose }: { projectId: string | null; runId: string | null; onClose: () => void }) {
  const titleId = useId();
  const noteId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [read, setRead] = useState<Read>({ kind: "reading" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<FeedbackResponse | null>(null);
  const [refusal, setRefusal] = useState<Refusal | undefined>(undefined);
  const [opened, setOpened] = useState<string | null>(null);

  // What goes with the note is read once, when the dialog opens, so that what is shown is what goes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids of the moment the dialog opened
  useEffect(() => {
    let current = true;
    void capabilities().then((result) => {
      if (!current) return;
      if (result.kind !== "ok") {
        return setRead({ kind: "failed", problem: "This site did not say where its feedback goes. Close this, and try again in a minute." });
      }
      const details = feedbackDetails({ projectId, runId, commit: result.value.commits.workbench });
      setRead({ kind: "read", target: feedbackTarget(result.value.feedback), details });
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    field.current?.focus();
  }, []);

  const target = read.kind === "read" ? read.target : null;
  const written = note.trim() !== "";
  // The address a form is opened at, made as the note is typed, so that Send can say when it is too long.
  const address = useMemo(
    () => (read.kind === "read" && read.target.kind === "open" && written ? addressWithNote(read.target, note, read.details) : null),
    [read, note, written],
  );
  const tooLong = target?.kind === "open" && written && address === null;

  async function send() {
    if (read.kind !== "read" || !written) return;
    if (read.target.kind === "open") {
      if (address === null) return;
      openForm(address);
      return setOpened(address);
    }
    if (read.target.kind !== "route") return;
    setBusy(true);
    setRefusal(undefined);
    const reply = await sendFeedback(read.target.path, note, read.details);
    setBusy(false);
    if (reply.kind !== "ok") return setRefusal(refusalOf(reply) ?? undefined);
    setAnswer(reply.value);
  }

  return (
    <div className="home-dialog-backdrop">
      <div
        className="pane home-dialog keymap feedback"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="keymap-head">
          <h2 id={titleId} className="home-dialog-title keymap-title">
            <MessageSquare size={18} aria-hidden="true" />
            Feedback
          </h2>
          <button type="button" className="keymap-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {answer !== null ? (
          <>
            <p className="feedback-answer" role="status">
              {answer.message}
            </p>
            <div className="home-dialog-actions">
              <button type="button" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <form
            className="feedback-form"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <label htmlFor={noteId} className="feedback-label">
              Your note
            </label>
            <textarea
              id={noteId}
              ref={field}
              className="feedback-note"
              rows={7}
              maxLength={NOTE_LIMIT}
              value={note}
              placeholder="What happened, what you expected, or what would help."
              onChange={(event) => {
                setNote(event.target.value);
                setOpened(null);
              }}
            />
            {read.kind === "reading" && (
              <p className="field-hint" role="status">
                Reading where this site's feedback goes…
              </p>
            )}
            {read.kind === "failed" && (
              <p className="form-problem" role="alert">
                {read.problem}
              </p>
            )}
            {read.kind === "read" && (
              <>
                <section aria-label="Sent with your note" className="feedback-details">
                  <h3 className="feedback-label">Sent with your note</h3>
                  <table className="keymap-table feedback-table">
                    <tbody>
                      {detailRows(read.details).map((row) => (
                        <tr key={row.label}>
                          <th scope="row" className="keymap-name">
                            {row.label}
                          </th>
                          <td className="feedback-value">{row.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="field-hint">
                    Nothing else goes with it: no name of a project or file, no geometry, setup or result.
                  </p>
                </section>
                {read.target.kind === "route" && (
                  <p className="field-hint">
                    Send gives this site your note and the lines above. If you are signed in, this site can tell which
                    account the note came from. Its answer is shown here.
                  </p>
                )}
                {read.target.kind === "open" && (
                  <p className="field-hint">
                    Open the form opens one on {formPlace(read.target)} in a new tab, filled in with your note and the lines
                    above. Nothing is sent from here: the note goes only when you submit that form
                    {read.target.host === "github.com" ? ", and an issue on GitHub can be read by anyone." : "."}
                  </p>
                )}
                {read.target.kind === "none" && (
                  <p className="form-problem" role="alert">
                    This site's feedback address is not one the workbench opens (an https:// address or a path of this
                    site), so the note cannot go from here. Tell the site's administrator.
                  </p>
                )}
              </>
            )}
            {tooLong && (
              <p className="form-problem" role="alert">
                The note is too long to be filled into the form's address. Shorten it, or send the rest in the form itself.
              </p>
            )}
            {opened !== null && (
              <p className="field-hint" role="status">
                The form opened in a new tab. If the browser did not open it,{" "}
                <a href={opened} target="_blank" rel="noopener noreferrer">
                  open the form
                </a>
                .
              </p>
            )}
            <RefusalNote refusal={refusal} />
            <div className="home-dialog-actions">
              <button type="button" onClick={onClose}>
                {opened === null ? "Cancel" : "Done"}
              </button>
              <button
                type="submit"
                className="visitor-prompt-go"
                disabled={busy || !written || tooLong || target === null || target.kind === "none"}
              >
                {busy ? "Sending…" : target?.kind === "open" ? "Open the form" : "Send"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
