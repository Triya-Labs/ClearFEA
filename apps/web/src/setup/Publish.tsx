// SPDX-License-Identifier: AGPL-3.0-or-later
// Publish on a succeeded run (SPEC 14.4, 17.15; M22.5b, ADR-344), in the run panel's Share fold
// after the share link (M25.7a), and only where this site's capabilities say `publish`. The
// workbench has no public library and makes nothing public: pressing Publish sends the run's id to the route the site
// itself provides, shows the site's answer as plain text and opens the address it gives, if any,
// in a new tab, where the site's own page takes over. A refusal is shown in the site's words, with
// the time to try again where it gives one (M22.4).

import type { PublishResponse } from "@clearfea/spec";
import { useState } from "react";
import { publishAddress, publishRun } from "../api/publish";
import { type Refusal, refusalOf } from "../api/request";
import { RefusalNote } from "../jobs/RefusalNote";
import { heldProps, useHeld } from "../session/held";
import { Button } from "../ui";

/** Opens the site's page in a new tab, which gets no handle on this one. */
function openPage(address: string): void {
  window.open(address, "_blank", "noopener,noreferrer");
}

export function Publish({ runId, onSignedOut }: { runId: string; onSignedOut?: (problem: string) => void }) {
  // An account held to reading (M22.2) sends nothing: the button is greyed, with the reason.
  const held = useHeld();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<PublishResponse | null>(null);
  const [refusal, setRefusal] = useState<Refusal | undefined>(undefined);

  async function publish() {
    setBusy(true);
    setAnswer(null);
    setRefusal(undefined);
    const reply = await publishRun(runId);
    setBusy(false);
    if (reply.kind === "signedOut") {
      if (onSignedOut !== undefined) return onSignedOut(reply.problem);
      return setRefusal({ problem: reply.problem });
    }
    if (reply.kind === "error") return setRefusal(refusalOf(reply) ?? undefined);
    setAnswer(reply.value);
    const address = publishAddress(reply.value.url);
    if (address !== null) openPage(address);
  }

  const address = answer === null ? null : publishAddress(answer.url);
  return (
    <section className="run-share-part" aria-label="Publish">
      <h3 className="run-share-heading">Publish</h3>
      <p className="run-text">
        Publish asks this site to make this run public. Only the run's identifier is sent, since this site already
        holds the run. What is published, and under which terms, is this site's to say: its answer is shown here, and
        its own page, if it has one, opens in a new tab.
      </p>
      <div className="run-buttons">
        <Button onClick={() => void publish()} {...heldProps(held, busy)}>
          {busy ? "Publishing…" : "Publish"}
        </Button>
      </div>
      {answer !== null && (
        <p className="run-text run-publish-answer" role="status">
          {answer.message}
        </p>
      )}
      {address !== null && (
        <p className="run-text">
          This site's page opened in a new tab. If the browser did not open it,{" "}
          <a href={address} target="_blank" rel="noopener noreferrer">
            open this site's page
          </a>
          .
        </p>
      )}
      <div className="publish-refusal">
        <RefusalNote refusal={refusal} />
      </div>
    </section>
  );
}
