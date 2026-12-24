// SPDX-License-Identifier: AGPL-3.0-or-later
// A succeeded run's read-only share link (M8.7, ADR-083), in the run panel's Share fold, which the
// panel's foot opens (M25.7a). The owner makes a link, copies it while it is shown, and revokes it; only a hash
// of the link is stored, so an earlier link cannot be shown again, and making a new one stops it.

import type { ShareLinkView } from "@clearfea/spec";
import { useEffect, useRef, useState } from "react";
import { getShareLink, makeShareLink, revokeShareLink, shareUrl } from "../api/shareLinks";
import { Button, Notice } from "../ui";
import { useToast } from "../ui/Toasts";
import { heldProps, useHeld } from "../session/held";
import { localTime } from "../units/time";

type State =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "active"; share: ShareLinkView; url: string | null }
  | { kind: "failed"; problem: string };

export function ShareLink({
  runId,
  onSignedOut,
  onRead,
}: {
  runId: string;
  onSignedOut: (problem: string) => void;
  /** Called when whether the run has a link has been read and the buttons that follow from it are drawn. */
  onRead?: () => void;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let current = true;
    void getShareLink(runId).then((reply) => {
      if (!current) return;
      if (reply.kind === "signedOut") return onSignedOut(reply.problem);
      if (reply.kind === "error") return setState({ kind: "failed", problem: reply.problem });
      setState(reply.value === null ? { kind: "none" } : { kind: "active", share: reply.value, url: null });
    });
    return () => {
      current = false;
    };
  }, [runId, onSignedOut]);

  const read = state.kind !== "loading";
  const tellRead = useRef(onRead);
  tellRead.current = onRead;
  useEffect(() => {
    if (read) tellRead.current?.();
  }, [read]);

  async function make() {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    const reply = await makeShareLink(runId);
    setBusy(false);
    if (reply.kind === "signedOut") return onSignedOut(reply.problem);
    if (reply.kind === "error") return setProblem(reply.problem);
    setState({ kind: "active", share: reply.value.share, url: shareUrl(reply.value.token) });
  }

  async function revoke() {
    setBusy(true);
    setProblem(null);
    const reply = await revokeShareLink(runId);
    setBusy(false);
    if (reply.kind === "signedOut") return onSignedOut(reply.problem);
    if (reply.kind === "error") return setProblem(reply.problem);
    setState({ kind: "none" });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.show("Share link copied. Anyone with it can see this run's results until you revoke it.");
    } catch {
      setProblem("The browser did not allow copying. Select the link and copy it yourself.");
    }
  }

  return (
    <section className="run-share-part" aria-label="Share">
      {state.kind === "loading" && <p className="run-text">Checking for a share link…</p>}
      {state.kind === "failed" && (
        <Notice kind="error" role="alert">
          {state.problem}
        </Notice>
      )}
      {state.kind === "none" && (
        <>
          <p className="run-text">
            A read-only link shows this run's results to anyone who has it, without signing in. They cannot change
            anything or see the rest of your account.
          </p>
          <div className="run-buttons">
            <Button onClick={() => void make()} {...heldProps(held, busy)}>
              Make a read-only link
            </Button>
          </div>
        </>
      )}
      {state.kind === "active" && (
        <>
          {state.url !== null ? (
            <>
              <label className="run-share-link">
                <span>Read-only link</span>
                <input className="ui-input" type="text" readOnly value={state.url} onFocus={(event) => event.target.select()} />
              </label>
              <p className="run-text">
                Copy it now: it is shown only once. Anyone with it can see this run's results until you revoke it.
              </p>
            </>
          ) : (
            <p className="run-text">
              A read-only link made {localTime(state.share.createdAt)} is active. It is shown only when it is made; make a
              new link to copy one again, which stops this one.
            </p>
          )}
          <div className="run-buttons">
            {state.url !== null && (
              <Button kind="main" onClick={() => void copy(state.url as string)} disabled={busy}>
                {copied ? "Copied" : "Copy the link"}
              </Button>
            )}
            {state.url === null && (
              <Button onClick={() => void make()} {...heldProps(held, busy)}>
                Make a new link
              </Button>
            )}
            <Button onClick={() => void revoke()} {...heldProps(held, busy)}>
              Revoke the link
            </Button>
          </div>
        </>
      )}
      {problem !== null && (
        <Notice kind="error" role="alert">
          {problem}
        </Notice>
      )}
    </section>
  );
}
